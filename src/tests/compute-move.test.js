import {computeMoveResult} from '../rummikub/moves.js';
import {getPreviewPositions} from '../rummikub/boardUtil.js';
import {buildTileObj} from '../rummikub/util.js';
import {BOARD_COLS, BOARD_GRID_ID, COLOR, HAND_COLS, HAND_GRID_ID, HAND_ROWS} from '../rummikub/constants.js';

const R = (v, variant = 0) => buildTileObj(v, COLOR.red, variant);
const B = (v, color, variant = 0) => buildTileObj(v, color, variant);

const ctx = {currentPlayer: '0', phase: 'play'};

function handPos(tile, row, col, playerID = '0', tmp = false) {
    return {id: tile, row, col, gridId: HAND_GRID_ID, playerID, tmp};
}

function boardPos(tile, row, col, tmp = false) {
    return {id: tile, row, col, gridId: BOARD_GRID_ID, playerID: null, tmp};
}

function makeG(entries) {
    const tilePositions = {};
    for (const pos of entries) tilePositions[pos.id] = pos;
    return {tilePositions};
}

function deepFreeze(obj) {
    for (const value of Object.values(obj)) {
        if (value && typeof value === 'object') deepFreeze(value);
    }
    return Object.freeze(obj);
}

describe('computeMoveResult', () => {
    test('hand to board places the block with tmp flags', () => {
        const G = makeG([handPos(R(1), 0, 0), handPos(R(2), 0, 1)]);
        const patch = computeMoveResult(G, ctx, '0', R(1), 0, 0, BOARD_GRID_ID, [R(1), R(2)]);
        expect(patch).toEqual({
            [String(R(1))]: {id: R(1), row: 0, col: 0, gridId: BOARD_GRID_ID, tmp: true, playerID: null},
            [String(R(2))]: {id: R(2), row: 0, col: 1, gridId: BOARD_GRID_ID, tmp: true, playerID: null},
        });
    });

    test('inserting into an occupied hand cell shifts the row right', () => {
        const G = makeG([handPos(R(1), 0, 0), handPos(R(2), 0, 1), handPos(R(3), 0, 2)]);
        const patch = computeMoveResult(G, ctx, '0', R(1), 1, 0, HAND_GRID_ID, [R(1)]);
        expect(patch).toEqual({
            [String(R(1))]: {id: R(1), row: 0, col: 1, gridId: HAND_GRID_ID, tmp: false, playerID: '0'},
            [String(R(2))]: {id: R(2), row: 0, col: 2, gridId: HAND_GRID_ID, tmp: false, playerID: '0'},
            [String(R(3))]: {id: R(3), row: 0, col: 3, gridId: HAND_GRID_ID, tmp: false, playerID: '0'},
        });
    });

    test('filling a gap does not shift anything', () => {
        const G = makeG([handPos(R(1), 0, 0), handPos(R(2), 0, 1), handPos(R(4), 0, 3)]);
        const patch = computeMoveResult(G, ctx, '0', R(4), 2, 0, HAND_GRID_ID, [R(4)]);
        expect(patch).toEqual({
            [String(R(4))]: {id: R(4), row: 0, col: 2, gridId: HAND_GRID_ID, tmp: false, playerID: '0'},
        });
    });

    test('no-op drop only re-asserts the moving tiles', () => {
        const G = makeG([handPos(R(1), 0, 0), handPos(R(2), 0, 1)]);
        const patch = computeMoveResult(G, ctx, '0', R(1), 0, 0, HAND_GRID_ID, [R(1)]);
        expect(Object.keys(patch)).toEqual([String(R(1))]);
        expect(patch[String(R(1))]).toEqual(G.tilePositions[R(1)]);
    });

    test('inserting into a full row is rejected', () => {
        const entries = [];
        for (let col = 0; col < HAND_COLS; col++) {
            const id = R(col % 13 + 1, col % 2);
            entries.push(handPos(id, 0, col));
        }
        const G = makeG(entries);
        expect(computeMoveResult(G, ctx, '0', B(13, COLOR.blue), 0, 0, HAND_GRID_ID, [B(13, COLOR.blue)])).toBeNull();
    });

    test('hand to board is rejected for a non-current player', () => {
        const G = makeG([handPos(R(1), 0, 0, '0')]);
        expect(computeMoveResult(G, {currentPlayer: '1', phase: 'play'}, '0', R(1), 0, 0, BOARD_GRID_ID, [R(1)])).toBeNull();
    });

    test('hand to board is rejected in the playersJoin phase', () => {
        const G = makeG([handPos(R(1), 0, 0, '0')]);
        expect(computeMoveResult(G, {currentPlayer: '0', phase: 'playersJoin'}, '0', R(1), 0, 0, BOARD_GRID_ID, [R(1)])).toBeNull();
    });

    test('board to hand is rejected unless the tile is tmp', () => {
        const G = makeG([boardPos(R(1), 0, 0, false)]);
        expect(computeMoveResult(G, ctx, '0', R(1), 0, 0, HAND_GRID_ID, [R(1)])).toBeNull();

        const G2 = makeG([boardPos(R(1), 0, 0, true)]);
        expect(computeMoveResult(G2, ctx, '0', R(1), 0, 0, HAND_GRID_ID, [R(1)])).toEqual({
            [String(R(1))]: {id: R(1), row: 0, col: 0, gridId: HAND_GRID_ID, tmp: false, playerID: '0'},
        });
    });

    test('board to board is rejected for a non-current player', () => {
        const G = makeG([boardPos(R(1), 0, 0, true)]);
        expect(computeMoveResult(G, {currentPlayer: '1', phase: 'play'}, '0', R(1), 1, 0, BOARD_GRID_ID, [R(1)])).toBeNull();
    });

    test('a tile without a position (null entry) is rejected', () => {
        const G = {tilePositions: {[String(R(1))]: null}};
        expect(computeMoveResult(G, ctx, '0', R(1), 0, 0, BOARD_GRID_ID, [R(1)])).toBeNull();
    });

    test('string ids (as used by the UI) behave like numbers', () => {
        const G = makeG([handPos(R(1), 0, 0), handPos(R(2), 0, 1), handPos(R(3), 0, 2)]);
        const s = (n) => String(n);
        const patch = computeMoveResult(G, ctx, '0', s(R(1)), 1, 0, HAND_GRID_ID, [s(R(1))] );
        expect(patch).toEqual({
            [s(R(1))]: {id: s(R(1)), row: 0, col: 1, gridId: HAND_GRID_ID, tmp: false, playerID: '0'},
            [s(R(2))]: {id: R(2), row: 0, col: 2, gridId: HAND_GRID_ID, tmp: false, playerID: '0'},
            [s(R(3))]: {id: R(3), row: 0, col: 3, gridId: HAND_GRID_ID, tmp: false, playerID: '0'},
        });
    });

    test('a block dragged left over its own tiles with other tiles in between', () => {
        const G = makeG([
            handPos(R(1), 0, 3), handPos(R(2), 0, 4), handPos(R(3), 0, 5),
            handPos(R(10), 0, 1), handPos(R(11), 0, 2),
        ]);
        const patch = computeMoveResult(G, ctx, '0', R(1), 0, 0, HAND_GRID_ID, [R(1), R(2), R(3)]);
        expect(patch).toEqual({
            [String(R(1))]: {id: R(1), row: 0, col: 0, gridId: HAND_GRID_ID, tmp: false, playerID: '0'},
            [String(R(2))]: {id: R(2), row: 0, col: 1, gridId: HAND_GRID_ID, tmp: false, playerID: '0'},
            [String(R(3))]: {id: R(3), row: 0, col: 2, gridId: HAND_GRID_ID, tmp: false, playerID: '0'},
            [String(R(10))]: {id: R(10), row: 0, col: 4, gridId: HAND_GRID_ID, tmp: false, playerID: '0'},
            [String(R(11))]: {id: R(11), row: 0, col: 5, gridId: HAND_GRID_ID, tmp: false, playerID: '0'},
        });
    });

    test('inserting into the board shifts the row (board tiles have null playerID)', () => {
        const G = makeG([
            boardPos(B(1, COLOR.blue), 0, 0),
            boardPos(B(2, COLOR.blue), 0, 1),
            boardPos(B(3, COLOR.blue), 0, 2),
            handPos(R(1), 0, 0),
        ]);
        const patch = computeMoveResult(G, ctx, '0', R(1), 1, 0, BOARD_GRID_ID, [R(1)]);
        expect(patch).toEqual({
            [String(R(1))]: {id: R(1), row: 0, col: 1, gridId: BOARD_GRID_ID, tmp: true, playerID: null},
            [String(B(2, COLOR.blue))]: {id: B(2, COLOR.blue), row: 0, col: 2, gridId: BOARD_GRID_ID, playerID: null, tmp: false},
            [String(B(3, COLOR.blue))]: {id: B(3, COLOR.blue), row: 0, col: 3, gridId: BOARD_GRID_ID, playerID: null, tmp: false},
        });
    });

    test('dropping a block past the last column is rejected', () => {
        const G = makeG([handPos(R(1), 0, 0), handPos(R(2), 0, 1)]);
        expect(computeMoveResult(G, ctx, '0', R(1), HAND_COLS - 1, 0, HAND_GRID_ID, [R(1), R(2)])).toBeNull();
    });

    test('dropping a block past the last board column is rejected', () => {
        const G = makeG([handPos(R(1), 0, 0), handPos(R(2), 0, 1)]);
        expect(computeMoveResult(G, ctx, '0', R(1), BOARD_COLS - 1, 0, BOARD_GRID_ID, [R(1), R(2)])).toBeNull();
    });

    test('out-of-bounds row or negative column is rejected', () => {
        const G = makeG([handPos(R(1), 0, 0)]);
        expect(computeMoveResult(G, ctx, '0', R(1), 0, HAND_ROWS, HAND_GRID_ID, [R(1)])).toBeNull();
        expect(computeMoveResult(G, ctx, '0', R(1), -1, 0, HAND_GRID_ID, [R(1)])).toBeNull();
    });

    test('is pure: never mutates a frozen input', () => {
        const G = deepFreeze(makeG([
            handPos(R(1), 0, 0), handPos(R(2), 0, 1), handPos(R(3), 0, 2),
            boardPos(R(10), 0, 0),
        ]));
        const before = JSON.stringify(G);
        expect(() =>
            computeMoveResult(G, ctx, '0', R(1), 1, 0, HAND_GRID_ID, [R(1)]
        )).not.toThrow();
        expect(JSON.stringify(G)).toEqual(before);
    });
});

describe('getPreviewPositions', () => {
    const G = makeG([handPos(R(1), 0, 0), handPos(R(2), 0, 1), handPos(R(3), 0, 2)]);

    test('no hover returns the original reference', () => {
        expect(getPreviewPositions(G, ctx, '0', {}, [])).toBe(G.tilePositions);
    });

    test('hover without dragId (legacy shape) returns the original reference', () => {
        expect(getPreviewPositions(G, ctx, '0', {col: 0, row: 0, gridId: HAND_GRID_ID}, [])).toBe(G.tilePositions);
    });

    test('invalid hover returns the original reference', () => {
        const hover = {col: 0, row: 0, gridId: BOARD_GRID_ID, dragId: R(1)};
        expect(getPreviewPositions(G, {currentPlayer: '1', phase: 'play'}, '0', hover, [R(1)])).toBe(G.tilePositions);
    });

    test('hovering a tile with a null position returns the original reference', () => {
        const G2 = {tilePositions: {[String(R(1))]: null}};
        const hover = {col: 0, row: 0, gridId: BOARD_GRID_ID, dragId: R(1)};
        expect(getPreviewPositions(G2, ctx, '0', hover, [R(1)])).toBe(G2.tilePositions);
    });

    test('a valid hover returns the shifted positions without touching the original', () => {
        const hover = {col: 0, row: 0, gridId: HAND_GRID_ID, dragId: R(3)};
        const before = JSON.stringify(G);
        const preview = getPreviewPositions(G, ctx, '0', hover, [R(3)]);
        expect(preview).not.toBe(G.tilePositions);
        expect(preview[R(3)]).toMatchObject({row: 0, col: 0});
        expect(preview[R(1)]).toMatchObject({row: 0, col: 1});
        expect(preview[R(2)]).toMatchObject({row: 0, col: 2});
        expect(JSON.stringify(G)).toEqual(before);
    });
});
