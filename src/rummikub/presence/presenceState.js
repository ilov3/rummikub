import {CURSOR_TTL_MS, DRAG_TTL_MS} from './protocol.js';

// Authoritative presence state for one match room. Pure (no sockets): the server
// feeds it events and relays whatever it reports, so the same code is unit-testable.
//
// Shape:
//   bySocket: Map<socketId, {socketId, clientId, playerID, name, cursor, drag, cursorAt, dragAt}>
//   index:    Map<playerID, Set<socketId>>   (several tabs may share a playerID)
// Timestamps are server time: a client clock is never trusted for the TTLs.

export function createPresenceState() {
    return {bySocket: new Map(), index: new Map()};
}

function addToIndex(state, playerID, socketId) {
    let sockets = state.index.get(playerID);
    if (!sockets) {
        sockets = new Set();
        state.index.set(playerID, sockets);
    }
    sockets.add(socketId);
}

function removeFromIndex(state, playerID, socketId) {
    const sockets = state.index.get(playerID);
    if (!sockets) return;
    sockets.delete(socketId);
    if (sockets.size === 0) state.index.delete(playerID);
}

function removeEntry(state, socketId) {
    const entry = state.bySocket.get(socketId);
    if (!entry) return null;
    state.bySocket.delete(socketId);
    removeFromIndex(state, entry.playerID, socketId);
    return entry;
}

// Apply one event and report what should be relayed to the other sockets of the room.
// out entries are {event, payload} where event is a presence:* relay event.
export function reducePresence(state, event, now = Date.now()) {
    const out = [];
    const entry = state.bySocket.get(event.socketId);
    switch (event.type) {
        case 'join': {
            if (entry) removeEntry(state, event.socketId);
            // A reconnect can arrive on a new socket before the old one disconnects:
            // replace the previous socket of the same tab so no ghost entry survives.
            if (event.clientId) {
                for (const [sid, other] of [...state.bySocket]) {
                    if (other.clientId === event.clientId) removeEntry(state, sid);
                }
            }
            state.bySocket.set(event.socketId, {
                socketId: event.socketId,
                clientId: event.clientId || '',
                playerID: event.playerID,
                name: event.name,
                cursor: null,
                drag: null,
                cursorAt: 0,
                dragAt: 0,
            });
            addToIndex(state, event.playerID, event.socketId);
            // Announce the player only once, not per extra tab.
            if (state.index.get(event.playerID).size === 1) {
                out.push({event: 'presence:join', payload: {playerID: event.playerID, name: event.name}});
            }
            return {out};
        }
        case 'leave': {
            const removed = removeEntry(state, event.socketId);
            if (removed && !state.index.has(removed.playerID)) {
                out.push({event: 'presence:leave', payload: {playerID: removed.playerID}});
            }
            return {out};
        }
        case 'cursor': {
            if (!entry) return {out};
            entry.cursor = event.point || null;
            entry.cursorAt = now;
            out.push({
                event: 'presence:cursor',
                payload: {
                    playerID: entry.playerID,
                    x: entry.cursor ? entry.cursor.x : null,
                    y: entry.cursor ? entry.cursor.y : null,
                },
            });
            return {out};
        }
        case 'drag': {
            if (!entry) return {out};
            entry.drag = event.drag || null;
            entry.dragAt = now;
            out.push({event: 'presence:drag', payload: {playerID: entry.playerID, drag: entry.drag}});
            return {out};
        }
        default:
            return {out};
    }
}

// Expire anything a client stopped refreshing (tab closed mid-drag, hidden tab,
// crashed browser): a drag older than DRAG_TTL_MS and a cursor older than
// CURSOR_TTL_MS are cleared and reported as null so receivers drop them.
export function sweepStale(state, now = Date.now()) {
    const out = [];
    for (const entry of state.bySocket.values()) {
        if (entry.drag && now - entry.dragAt > DRAG_TTL_MS) {
            entry.drag = null;
            entry.dragAt = 0;
            out.push({event: 'presence:drag', payload: {playerID: entry.playerID, drag: null}});
        }
        if (entry.cursor && now - entry.cursorAt > CURSOR_TTL_MS) {
            entry.cursor = null;
            entry.cursorAt = 0;
            out.push({event: 'presence:cursor', payload: {playerID: entry.playerID, x: null, y: null}});
        }
    }
    return {out};
}

// Snapshot for a joining socket. Several tabs of one player collapse into the most
// recently active entry so receivers never draw two cursors for the same nickname.
export function getPeers(state, {excludePlayerID} = {}) {
    const byPlayer = new Map();
    for (const entry of state.bySocket.values()) {
        if (excludePlayerID !== undefined && String(entry.playerID) === String(excludePlayerID)) continue;
        const updatedAt = Math.max(entry.cursorAt, entry.dragAt);
        const prev = byPlayer.get(entry.playerID);
        if (!prev || updatedAt >= prev.updatedAt) {
            byPlayer.set(entry.playerID, {
                playerID: entry.playerID,
                name: entry.name,
                cursor: entry.cursor,
                drag: entry.drag,
                updatedAt,
            });
        }
    }
    return [...byPlayer.values()];
}
