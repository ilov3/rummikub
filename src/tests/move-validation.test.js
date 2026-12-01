import {
    extractSeqs,
    isBoardValid,
    isMoveValid,
    isFirstMove,
    isFirstMoveValid,
    freezeTmpTiles,
    isBoardHasNewTiles,
} from '../rummikub/moveValidation.js';
import {buildTileObj} from '../rummikub/util.js';
import {BOARD_GRID_ID, COLOR, HAND_GRID_ID} from '../rummikub/constants.js';

// FIRST_MOVE_SCORE_LIMIT comes from .env via setupEnv.js: 30
const ctx = {currentPlayer: '0'};

function handTile(tile, row, col, playerID = '0', tmp = false) {
    return {id: tile, row, col, gridId: HAND_GRID_ID, playerID, tmp};
}

function boardTile(tile, row, col, tmp = false) {
    return {id: tile, row, col, gridId: BOARD_GRID_ID, playerID: null, tmp};
}

function makeG(entries, firstMoveDone = [false, false]) {
    const tilePositions = {};
    for (const pos of entries) tilePositions[pos.id] = pos;
    return {tilePositions, firstMoveDone};
}

const R = (v, variant = 0) => buildTileObj(v, COLOR.red, variant);
const B = (v, color, variant = 0) => buildTileObj(v, color, variant);

describe('extractSeqs', () => {
    test('empty board has no sequences', () => {
        expect(extractSeqs(makeG([]))).toEqual([]);
    });

    test('extracts a single run in column order', () => {
        const g = makeG([boardTile(R(1), 0, 0), boardTile(R(2), 0, 1), boardTile(R(3), 0, 2)]);
        expect(extractSeqs(g)).toEqual([[String(R(1)), String(R(2)), String(R(3))]]);
    });

    test('a column gap splits one row into two sequences', () => {
        const g = makeG([boardTile(R(1), 0, 0), boardTile(R(2), 0, 1), boardTile(R(4), 0, 3)]);
        expect(extractSeqs(g)).toEqual([[String(R(1)), String(R(2))], [String(R(4))]]);
    });

    test('several melds on one row are kept separate', () => {
        const g = makeG([
            boardTile(R(1), 0, 0), boardTile(R(2), 0, 1), boardTile(R(3), 0, 2),
            boardTile(B(5, COLOR.red), 0, 4), boardTile(B(5, COLOR.blue), 0, 5), boardTile(B(5, COLOR.orange), 0, 6),
        ]);
        expect(extractSeqs(g)).toEqual([
            [String(R(1)), String(R(2)), String(R(3))],
            [String(B(5, COLOR.red)), String(B(5, COLOR.blue)), String(B(5, COLOR.orange))],
        ]);
    });

    test('rows are independent sequences', () => {
        const g = makeG([
            boardTile(R(1), 0, 0), boardTile(R(2), 0, 1), boardTile(R(3), 0, 2),
            boardTile(R(4), 1, 0), boardTile(R(5), 1, 1), boardTile(R(6), 1, 2),
        ]);
        expect(extractSeqs(g)).toEqual([
            [String(R(1)), String(R(2)), String(R(3))],
            [String(R(4)), String(R(5)), String(R(6))],
        ]);
    });

    test('tiles outside the board grid are ignored', () => {
        const g = makeG([handTile(R(1), 0, 0), handTile(R(2), 0, 1)]);
        expect(extractSeqs(g)).toEqual([]);
    });
});

describe('isBoardValid', () => {
    test('empty board is valid', () => {
        expect(isBoardValid(makeG([]))).toBe(true);
    });

    test('valid run and valid group are accepted', () => {
        const g = makeG([
            boardTile(R(1), 0, 0), boardTile(R(2), 0, 1), boardTile(R(3), 0, 2),
            boardTile(B(7, COLOR.red), 1, 0), boardTile(B(7, COLOR.blue), 1, 1), boardTile(B(7, COLOR.orange), 1, 2),
        ]);
        expect(isBoardValid(g)).toBe(true);
    });

    test('broken run is invalid', () => {
        const g = makeG([boardTile(R(1), 0, 0), boardTile(R(2), 0, 1), boardTile(R(4), 0, 2)]);
        expect(isBoardValid(g)).toBe(false);
    });

    test('fewer than three tiles in a row is invalid', () => {
        const g = makeG([boardTile(R(5), 0, 0), boardTile(R(6), 0, 1)]);
        expect(isBoardValid(g)).toBe(false);
    });

    test('"1" after "13" is not a valid run', () => {
        const g = makeG([boardTile(R(13), 0, 0), boardTile(R(1), 0, 1)]);
        expect(isBoardValid(g)).toBe(false);
    });
});

describe('isMoveValid', () => {
    test('a valid new meld next to an old one is accepted', () => {
        const g = makeG([
            boardTile(R(1), 0, 0), boardTile(R(2), 0, 1), boardTile(R(3), 0, 2),
            boardTile(R(4), 1, 0, true), boardTile(R(5), 1, 1, true), boardTile(R(6), 1, 2, true),
        ]);
        expect(isMoveValid(g, ctx)).toBe(true);
    });

    test('a tmp tile extending an old run is accepted', () => {
        const g = makeG([
            boardTile(R(1), 0, 0), boardTile(R(2), 0, 1), boardTile(R(3), 0, 2, true),
        ]);
        expect(isMoveValid(g, ctx)).toBe(true);
    });

    test('a move without new tiles is rejected', () => {
        const g = makeG([boardTile(R(1), 0, 0), boardTile(R(2), 0, 1), boardTile(R(3), 0, 2)]);
        expect(isMoveValid(g, ctx)).toBe(false);
    });

    test('new tiles forming an invalid meld are rejected', () => {
        const g = makeG([
            boardTile(R(1), 0, 0), boardTile(R(2), 0, 1), boardTile(R(3), 0, 2),
            boardTile(R(5), 1, 0, true), boardTile(R(7), 1, 1, true),
        ]);
        expect(isMoveValid(g, ctx)).toBe(false);
    });

    test('every row on the board must be valid, old rows included', () => {
        const g = makeG([
            boardTile(R(1), 0, 0), boardTile(R(2), 0, 1),
            boardTile(R(4), 1, 0, true), boardTile(R(5), 1, 1, true), boardTile(R(6), 1, 2, true),
        ]);
        expect(isMoveValid(g, ctx)).toBe(false);
    });
});

describe('isFirstMove', () => {
    test('true until the player has melded', () => {
        expect(isFirstMove(makeG([], [false, false]), ctx)).toBe(true);
    });

    test('false after the first meld', () => {
        expect(isFirstMove(makeG([], [true, false]), ctx)).toBe(false);
    });
});

describe('isFirstMoveValid (score limit 30)', () => {
    test('a new meld scoring at least 30 passes', () => {
        const g = makeG([
            boardTile(R(10), 0, 0, true), boardTile(R(11), 0, 1, true), boardTile(R(12), 0, 2, true),
        ]);
        expect(isFirstMoveValid(g, ctx)).toBe(true);
    });

    test('a new meld scoring below 30 fails', () => {
        const g = makeG([
            boardTile(R(1), 0, 0, true), boardTile(R(2), 0, 1, true), boardTile(R(3), 0, 2, true),
        ]);
        expect(isFirstMoveValid(g, ctx)).toBe(false);
    });

    test('scores of several new melds add up', () => {
        const g = makeG([
            boardTile(R(1), 0, 0, true), boardTile(R(2), 0, 1, true), boardTile(R(3), 0, 2, true),
            boardTile(R(10), 1, 0, true), boardTile(R(11), 1, 1, true), boardTile(R(12), 1, 2, true),
        ]);
        // 6 + 33 = 39 >= 30
        expect(isFirstMoveValid(g, ctx)).toBe(true);
    });

    test('a first move may not mix old and new tiles in one meld', () => {
        const g = makeG([
            boardTile(R(1), 0, 0), boardTile(R(2), 0, 1), boardTile(R(3), 0, 2, true),
        ]);
        expect(isFirstMoveValid(g, ctx)).toBe(false);
    });

    test('an invalid new meld fails even if the score is high', () => {
        const g = makeG([
            boardTile(R(10), 0, 0, true), boardTile(R(11), 0, 1, true), boardTile(R(13), 0, 2, true),
        ]);
        expect(isFirstMoveValid(g, ctx)).toBe(false);
    });
});

describe('isBoardHasNewTiles', () => {
    test('true when a tmp tile is on the board', () => {
        const g = makeG([boardTile(R(1), 0, 0, true)]);
        expect(isBoardHasNewTiles(g)).toBe(true);
    });

    test('false when all board tiles are frozen', () => {
        const g = makeG([boardTile(R(1), 0, 0, false)]);
        expect(isBoardHasNewTiles(g)).toBe(false);
    });

    test('false for an empty board', () => {
        expect(isBoardHasNewTiles(makeG([]))).toBe(false);
    });
});

describe('freezeTmpTiles', () => {
    test('clears the tmp flag on board tiles', () => {
        const g = makeG([
            boardTile(R(1), 0, 0, true),
            boardTile(R(2), 1, 0, false),
            handTile(R(3), 0, 0, '0', true),
        ]);
        freezeTmpTiles(g);
        expect(g.tilePositions[R(1)].tmp).toBe(false);
        expect(g.tilePositions[R(2)].tmp).toBe(false);
        expect(g.tilePositions[R(3)].tmp).toBe(false);
    });
});
