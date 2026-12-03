import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {io} from 'socket.io-client';
import {IO_SOCKET_ADDR} from '../constants.js';
import {
    CURSOR_MIN_INTERVAL_MS,
    EVENTS,
    PRESENCE_NS,
    makeRateLimiter,
} from './protocol.js';

// Client side of the presence channel (live cursors + remote drag previews).
//
// Ephemeral by design: it never dispatches game actions, so G/_stateID/undo and the
// bot's plan replay are untouched. Everything is fail-safe — without a socket the
// game simply runs without cursors.
//
// The hook returns:
//   remoteDrags — [{playerID, drag, updatedAt}] that have a drag in progress. Board
//                 re-renders only when this changes (cell-granular, rare).
//   api         — {publishCursor, publishDrag, subscribeCursors}; cursors are pushed
//                 to subscribers so PresenceLayer can move DOM nodes without
//                 re-rendering the board at 20 Hz.

const newClientId = () => {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

const sameDrags = (a, b) => {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        if (String(a[i].playerID) !== String(b[i].playerID)) return false;
        if (JSON.stringify(a[i].drag) !== JSON.stringify(b[i].drag)) return false;
    }
    return true;
};

export function usePresence({enabled, matchID, playerID, name}) {
    const [remoteDrags, setRemoteDrags] = useState([]);
    const peersRef = useRef(new Map());
    const cursorSubsRef = useRef(new Set());
    const socketRef = useRef(null);
    const clientIdRef = useRef(null);
    const lastCursorRef = useRef(undefined);
    const lastDragRef = useRef(undefined);
    const cursorLimiterRef = useRef(makeRateLimiter(CURSOR_MIN_INTERVAL_MS));

    if (clientIdRef.current === null) clientIdRef.current = newClientId();

    const publishSnapshot = useCallback(() => {
        const peers = [...peersRef.current.values()];
        for (const cb of cursorSubsRef.current) cb(peers);
    }, []);

    const refreshDrags = useCallback(() => {
        const drags = [];
        for (const peer of peersRef.current.values()) {
            if (peer.drag) {
                drags.push({playerID: peer.playerID, drag: peer.drag, updatedAt: peer.updatedAt || 0});
            }
        }
        setRemoteDrags((prev) => (sameDrags(prev, drags) ? prev : drags));
    }, []);

    useEffect(() => {
        if (!enabled || !matchID) return;
        peersRef.current = new Map();
        setRemoteDrags([]);
        lastCursorRef.current = undefined;
        lastDragRef.current = undefined;

        let socket;
        try {
            socket = io(`${IO_SOCKET_ADDR}${PRESENCE_NS}`, {autoConnect: true});
        } catch (e) {
            console.warn('[presence] could not open the presence socket', e);
            return;
        }
        socketRef.current = socket;

        const join = () => socket.emit(EVENTS.join, {
            matchID,
            playerID,
            name,
            clientId: clientIdRef.current,
        });
        const upsert = (pid, patch) => {
            const key = String(pid);
            const prev = peersRef.current.get(key) || {
                playerID: key, name: '', cursor: null, drag: null, updatedAt: 0,
            };
            peersRef.current.set(key, {...prev, ...patch});
        };

        socket.on('connect', join);
        socket.on(EVENTS.state, ({peers}) => {
            peersRef.current = new Map((peers || []).map((p) => [String(p.playerID), {...p}]));
            refreshDrags();
            publishSnapshot();
        });
        socket.on(EVENTS.join, ({playerID: pid, name: peerName}) => {
            upsert(pid, {name: peerName});
            publishSnapshot();
        });
        socket.on(EVENTS.leave, ({playerID: pid}) => {
            peersRef.current.delete(String(pid));
            refreshDrags();
            publishSnapshot();
        });
        socket.on(EVENTS.cursor, ({playerID: pid, x, y}) => {
            upsert(pid, {cursor: x == null || y == null ? null : {x, y}, updatedAt: Date.now()});
            publishSnapshot();
        });
        socket.on(EVENTS.drag, ({playerID: pid, drag}) => {
            upsert(pid, {drag: drag || null, updatedAt: Date.now()});
            refreshDrags();
        });
        // The socket may already be connected if it connected before the listeners
        // were attached (socket.io connects asynchronously, but be safe).
        if (socket.connected) join();

        return () => {
            try {
                socket.emit(EVENTS.leave, {});
            } catch (e) {
                // the socket is going away; nothing to do
            }
            socket.removeAllListeners();
            socket.close();
            if (socketRef.current === socket) socketRef.current = null;
            peersRef.current = new Map();
            lastCursorRef.current = undefined;
            lastDragRef.current = undefined;
            setRemoteDrags([]);
        };
    }, [enabled, matchID, playerID, name, refreshDrags, publishSnapshot]);

    const api = useMemo(() => ({
        publishCursor(point) {
            const payload = point || null;
            const key = payload ? `${payload.x},${payload.y}` : 'null';
            if (key === lastCursorRef.current) return;
            lastCursorRef.current = key;
            // Hiding the cursor is never throttled: a dropped "null" would leave a
            // ghost cursor on the other boards.
            if (payload !== null && !cursorLimiterRef.current.allow()) return;
            socketRef.current?.emit(EVENTS.cursor, payload);
        },
        publishDrag(drag) {
            // Drag updates are already cell-granular (GridSlot only publishes on a
            // hover change), so dedupe is enough; the server also rate-limits.
            const payload = drag || null;
            const key = payload ? JSON.stringify(payload) : 'null';
            if (key === lastDragRef.current) return;
            lastDragRef.current = key;
            socketRef.current?.emit(EVENTS.drag, payload);
        },
        subscribeCursors(cb) {
            cursorSubsRef.current.add(cb);
            cb([...peersRef.current.values()]);
            return () => {
                cursorSubsRef.current.delete(cb);
            };
        },
    }), []);

    return {remoteDrags, api};
}

export default usePresence;
