import {
    makeRateLimiter,
    normalizeCursorPoint,
    sanitizeCursor,
    sanitizeDragPayload,
    sanitizeJoin,
} from '../rummikub/presence/protocol.js';
import {BOARD_COLS, BOARD_ROWS} from '../rummikub/constants.js';

describe('presence protocol', () => {
    test('normalizeCursorPoint maps a pointer to fractions of the board rect', () => {
        const rect = {left: 100, top: 50, width: 400, height: 200};
        expect(normalizeCursorPoint(100, 50, rect)).toEqual({x: 0, y: 0});
        expect(normalizeCursorPoint(500, 250, rect)).toEqual({x: 1, y: 1});
        expect(normalizeCursorPoint(300, 150, rect)).toEqual({x: 0.5, y: 0.5});
        // rounded to 3 decimals
        expect(normalizeCursorPoint(103, 51, rect)).toEqual({x: 0.008, y: 0.005});
    });

    test('normalizeCursorPoint returns null outside the board or for bad input', () => {
        const rect = {left: 100, top: 50, width: 400, height: 200};
        expect(normalizeCursorPoint(99, 150, rect)).toBeNull();
        expect(normalizeCursorPoint(300, 251, rect)).toBeNull();
        expect(normalizeCursorPoint(NaN, 150, rect)).toBeNull();
        expect(normalizeCursorPoint(300, 150, {left: 0, top: 0, width: 0, height: 0})).toBeNull();
        expect(normalizeCursorPoint(300, 150, null)).toBeNull();
    });

    test('sanitizeCursor accepts only finite in-range fractions', () => {
        expect(sanitizeCursor({x: 0.25, y: 0.75})).toEqual({x: 0.25, y: 0.75});
        expect(sanitizeCursor({x: -0.1, y: 0.5})).toBeNull();
        expect(sanitizeCursor({x: 1.5, y: 0.5})).toBeNull();
        expect(sanitizeCursor({x: 'nope', y: 0.5})).toBeNull();
        expect(sanitizeCursor(null)).toBeNull();
    });

    test('sanitizeDragPayload keeps well-formed cell positions only', () => {
        const drag = {
            ids: ['14', 30],
            patch: {
                14: {gridId: 'b', row: 2, col: 3},
                30: {gridId: 'h', row: 0, col: 1},
                nope: {gridId: 'b', row: 0, col: 0},
                40: {gridId: 'x', row: 0, col: 0},
                41: {gridId: 'b', row: BOARD_ROWS, col: 0},
                42: {gridId: 'b', row: 0, col: BOARD_COLS},
            },
        };
        expect(sanitizeDragPayload(drag)).toEqual({
            ids: ['14', '30'],
            patch: {
                14: {gridId: 'b', row: 2, col: 3},
                30: {gridId: 'h', row: 0, col: 1},
            },
        });
    });

    test('sanitizeDragPayload caps the payload size and handles null', () => {
        const ids = Array.from({length: 50}, (_, i) => String(i));
        const patch = {};
        for (let i = 0; i < 200; i++) patch[i] = {gridId: 'b', row: 0, col: 0};
        const clean = sanitizeDragPayload({ids, patch});
        expect(clean.ids).toHaveLength(32);
        expect(Object.keys(clean.patch)).toHaveLength(128);
        expect(sanitizeDragPayload(null)).toBeNull();
        expect(sanitizeDragPayload({ids: [], patch: {}})).toBeNull();
        expect(sanitizeDragPayload({ids: ['bad!'], patch: {}})).toBeNull();
    });

    test('sanitizeJoin requires a match id and normalises the rest', () => {
        expect(sanitizeJoin({matchID: 'm1', playerID: 0, name: 'Bob'})).toEqual({
            matchID: 'm1', playerID: '0', name: 'Bob', clientId: '',
        });
        expect(sanitizeJoin({matchID: 'm1', playerID: '1', name: ''}).name).toBe('Player 1');
        expect(sanitizeJoin({matchID: '', playerID: '1'})).toBeNull();
        expect(sanitizeJoin({playerID: '1'})).toBeNull();
        expect(sanitizeJoin(null)).toBeNull();
    });

    test('makeRateLimiter throttles bursts on an injected clock', () => {
        let now = 1000;
        const limiter = makeRateLimiter(50, () => now);
        expect(limiter.allow()).toBe(true);
        expect(limiter.allow()).toBe(false);
        now += 20;
        expect(limiter.allow()).toBe(false);
        now += 40;
        expect(limiter.allow()).toBe(true);
        limiter.reset();
        expect(limiter.allow()).toBe(true);
    });
});
