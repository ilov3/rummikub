import {
    createPresenceState,
    getPeers,
    reducePresence,
    sweepStale,
} from '../rummikub/presence/presenceState.js';
import {CURSOR_TTL_MS, DRAG_TTL_MS} from '../rummikub/presence/protocol.js';

const join = (state, socketId, playerID, extra = {}, now = 1000) => reducePresence(state, {
    type: 'join', socketId, playerID, name: `P${playerID}`, clientId: `c-${socketId}`, ...extra,
}, now);

describe('presence state', () => {
    test('a join adds the peer and announces it', () => {
        const state = createPresenceState();
        const {out} = join(state, 's1', '0');
        expect(out).toEqual([{event: 'presence:join', payload: {playerID: '0', name: 'P0'}}]);
        expect(getPeers(state)).toEqual([
            {playerID: '0', name: 'P0', cursor: null, drag: null, updatedAt: 0},
        ]);
    });

    test('cursor and drag updates are stamped with server time and relayed', () => {
        const state = createPresenceState();
        join(state, 's1', '0');
        const cursor = reducePresence(state, {type: 'cursor', socketId: 's1', point: {x: 0.5, y: 0.25}}, 2000);
        expect(cursor.out).toEqual([{
            event: 'presence:cursor', payload: {playerID: '0', x: 0.5, y: 0.25},
        }]);
        const drag = reducePresence(state, {
            type: 'drag', socketId: 's1', drag: {ids: ['14'], patch: {14: {gridId: 'b', row: 1, col: 2}}},
        }, 2100);
        expect(drag.out[0].event).toBe('presence:drag');
        const peers = getPeers(state);
        expect(peers[0].cursor).toEqual({x: 0.5, y: 0.25});
        expect(peers[0].drag.ids).toEqual(['14']);
        expect(peers[0].updatedAt).toBe(2100);
    });

    test('a player with two tabs is only removed when the last socket leaves', () => {
        const state = createPresenceState();
        join(state, 's1', '0');
        const second = join(state, 's2', '0');
        expect(second.out).toEqual([]); // no duplicate join announcement
        const firstLeave = reducePresence(state, {type: 'leave', socketId: 's1'}, 2000);
        expect(firstLeave.out).toEqual([]);
        expect(getPeers(state)).toHaveLength(1);
        const lastLeave = reducePresence(state, {type: 'leave', socketId: 's2'}, 2100);
        expect(lastLeave.out).toEqual([{event: 'presence:leave', payload: {playerID: '0'}}]);
        expect(getPeers(state)).toHaveLength(0);
    });

    test('a reconnect with the same clientId replaces the old socket', () => {
        const state = createPresenceState();
        join(state, 'old', '0', {clientId: 'tab-1'});
        const {out} = join(state, 'new', '0', {clientId: 'tab-1'});
        // The player is announced again (harmless: receivers upsert), but there is
        // still exactly one presence entry for them.
        expect(out).toEqual([{event: 'presence:join', payload: {playerID: '0', name: 'P0'}}]);
        expect(getPeers(state)).toHaveLength(1);
        expect(state.bySocket.has('old')).toBe(false);
        expect(state.bySocket.has('new')).toBe(true);
    });

    test('sweepStale expires stale drags and cursors', () => {
        const state = createPresenceState();
        join(state, 's1', '0');
        reducePresence(state, {type: 'cursor', socketId: 's1', point: {x: 0.2, y: 0.2}}, 1000);
        reducePresence(state, {type: 'drag', socketId: 's1', drag: {ids: ['1'], patch: {}}}, 1000);

        const early = sweepStale(state, 1000 + DRAG_TTL_MS);
        expect(early.out).toEqual([]); // exactly at the TTL: not yet stale

        const late = sweepStale(state, 1000 + CURSOR_TTL_MS + 1);
        const events = late.out.map((o) => o.event).sort();
        expect(events).toEqual(['presence:cursor', 'presence:drag']);
        expect(late.out.every((o) => o.payload.drag === null || o.payload.x === null)).toBe(true);
        const peer = getPeers(state)[0];
        expect(peer.cursor).toBeNull();
        expect(peer.drag).toBeNull();
    });

    test('getPeers excludes the requesting player and collapses tabs', () => {
        const state = createPresenceState();
        join(state, 's0', '0');
        join(state, 's1', '1');
        join(state, 's1b', '1');
        reducePresence(state, {type: 'cursor', socketId: 's1', point: {x: 0.1, y: 0.1}}, 1500);
        reducePresence(state, {type: 'cursor', socketId: 's1b', point: {x: 0.9, y: 0.9}}, 1600);

        expect(getPeers(state, {excludePlayerID: '0'})).toHaveLength(1);
        const peers = getPeers(state, {excludePlayerID: '0'});
        // The most recently active tab wins.
        expect(peers[0].cursor).toEqual({x: 0.9, y: 0.9});
    });

    test('unknown sockets are ignored', () => {
        const state = createPresenceState();
        expect(reducePresence(state, {type: 'cursor', socketId: 'ghost', point: {x: 0, y: 0}}).out).toEqual([]);
        expect(reducePresence(state, {type: 'leave', socketId: 'ghost'}).out).toEqual([]);
        expect(getPeers(state)).toEqual([]);
    });
});
