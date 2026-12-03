import {
    CURSOR_MIN_INTERVAL_MS,
    DRAG_MIN_INTERVAL_MS,
    EVENTS,
    PRESENCE_NS,
    SWEEP_INTERVAL_MS,
    makeRateLimiter,
    sanitizeCursor,
    sanitizeDragPayload,
    sanitizeJoin,
} from './protocol.js';
import {createPresenceState, getPeers, reducePresence, sweepStale} from './presenceState.js';

// Live cursors + remote drag previews for multiplayer matches.
//
// Rides on the socket.io server boardgame.io already created (koa-socket-2 stores the
// raw server on `app._io`), as a separate `/presence` namespace with one room per
// matchID. Presence never goes through G/moves: no _stateID churn, no log entries,
// no undo/prevTilePositions side effects, and no interference with the bot's plan
// replay. Every handler is defensive — a presence failure must never take the game
// down; the worst case is "no cursors".
//
// Note: joining a room requires only the matchID (no credentials), so anyone who
// knows a match id can see cursors and inject ghost overlays. Payloads are validated,
// size-capped and rate-limited; wiring credentials through the lobby is a possible
// follow-up.
export function attachPresence(server) {
    let nsp;
    try {
        // koa-socket-2 exposes the raw socket.io Server as app._io (app.context.io is
        // its wrapper, whose default-namespace socket is the same server).
        const io = server?.app?._io ?? server?.app?.context?.io?.socket;
        if (!io || typeof io.of !== 'function') {
            console.warn('[presence] socket.io server not found (app._io); live cursors disabled');
            return {enabled: false};
        }
        nsp = io.of(PRESENCE_NS);
    } catch (e) {
        console.warn('[presence] could not attach; live cursors disabled', e);
        return {enabled: false};
    }

    // matchID -> {state, sockets: Set<socketId>}
    const rooms = new Map();

    const roomFor = (matchID) => {
        let room = rooms.get(matchID);
        if (!room) {
            room = {state: createPresenceState(), sockets: new Set()};
            rooms.set(matchID, room);
        }
        return room;
    };

    const relay = (socket, matchID, out) => {
        for (const {event, payload} of out) {
            // Never echo the sender's own events back to them.
            socket.to(matchID).emit(event, payload);
        }
    };

    const broadcast = (matchID, out) => {
        for (const {event, payload} of out) nsp.to(matchID).emit(event, payload);
    };

    const leave = (socket) => {
        const presence = socket.data.presence;
        if (!presence || !presence.matchID) return;
        const {matchID} = presence;
        const room = rooms.get(matchID);
        if (room) {
            room.sockets.delete(socket.id);
            const {out} = reducePresence(room.state, {type: 'leave', socketId: socket.id});
            broadcast(matchID, out);
            if (room.sockets.size === 0) rooms.delete(matchID);
        }
        socket.leave(matchID);
        presence.matchID = null;
    };

    nsp.on('connection', (socket) => {
        socket.data.presence = {
            matchID: null,
            playerID: null,
            cursorLimiter: makeRateLimiter(CURSOR_MIN_INTERVAL_MS),
            dragLimiter: makeRateLimiter(DRAG_MIN_INTERVAL_MS),
        };

        socket.on(EVENTS.join, (raw) => {
            try {
                const join = sanitizeJoin(raw);
                if (!join) return;
                if (socket.data.presence.matchID && socket.data.presence.matchID !== join.matchID) {
                    leave(socket);
                }
                const room = roomFor(join.matchID);
                room.sockets.add(socket.id);
                socket.join(join.matchID);
                socket.data.presence.matchID = join.matchID;
                socket.data.presence.playerID = join.playerID;

                const {out} = reducePresence(room.state, {
                    type: 'join',
                    socketId: socket.id,
                    clientId: join.clientId,
                    playerID: join.playerID,
                    name: join.name,
                });
                // Full snapshot first, then tell the room about the new peer.
                socket.emit(EVENTS.state, {
                    peers: getPeers(room.state, {excludePlayerID: join.playerID}),
                });
                relay(socket, join.matchID, out);
            } catch (e) {
                console.warn('[presence] join failed', e);
            }
        });

        socket.on(EVENTS.cursor, (raw) => {
            try {
                const presence = socket.data.presence;
                if (!presence.matchID) return;
                const room = rooms.get(presence.matchID);
                if (!room) return;
                const point = raw == null ? null : sanitizeCursor(raw);
                // Hiding a cursor is never throttled (a dropped null would leave a
                // ghost cursor on the other boards).
                if (point !== null && !presence.cursorLimiter.allow()) return;
                const {out} = reducePresence(room.state, {
                    type: 'cursor',
                    socketId: socket.id,
                    point,
                });
                relay(socket, presence.matchID, out);
            } catch (e) {
                console.warn('[presence] cursor failed', e);
            }
        });

        socket.on(EVENTS.drag, (raw) => {
            try {
                const presence = socket.data.presence;
                if (!presence.matchID) return;
                const room = rooms.get(presence.matchID);
                if (!room) return;
                const drag = sanitizeDragPayload(raw);
                // Ending a drag is never throttled (a dropped null would leave a ghost
                // on the other boards until the TTL sweep).
                if (drag !== null && !presence.dragLimiter.allow()) return;
                const {out} = reducePresence(room.state, {
                    type: 'drag',
                    socketId: socket.id,
                    drag,
                });
                relay(socket, presence.matchID, out);
            } catch (e) {
                console.warn('[presence] drag failed', e);
            }
        });

        socket.on(EVENTS.leave, () => {
            try {
                leave(socket);
            } catch (e) {
                console.warn('[presence] leave failed', e);
            }
        });

        socket.on('disconnect', () => {
            try {
                leave(socket);
            } catch (e) {
                console.warn('[presence] disconnect cleanup failed', e);
            }
        });
    });

    // Expire cursors/drags nobody refreshed (closed tab, crashed browser, hidden tab).
    const sweeper = setInterval(() => {
        try {
            const now = Date.now();
            for (const [matchID, room] of rooms) {
                const {out} = sweepStale(room.state, now);
                if (out.length > 0) broadcast(matchID, out);
            }
        } catch (e) {
            console.warn('[presence] sweep failed', e);
        }
    }, SWEEP_INTERVAL_MS);
    if (typeof sweeper.unref === 'function') sweeper.unref();

    return {enabled: true, nsp, rooms, stop: () => clearInterval(sweeper)};
}
