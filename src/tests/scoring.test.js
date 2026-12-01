import {
    countPoints,
    findWinner,
    getHandsTilesGrid,
    buildGridsFromTilePositions,
    getPlayerHandTiles,
    findTileAtPosition,
    buildTileObj,
    RedJoker,
} from '../rummikub/util.js';
import {
    BOARD_COLS, BOARD_GRID_ID, BOARD_ROWS, COLOR, HAND_COLS, HAND_GRID_ID,
} from '../rummikub/constants.js';

const R = (v, variant = 0) => buildTileObj(v, COLOR.red, variant);
const B = (v, color, variant = 0) => buildTileObj(v, color, variant);

function handPos(tile, row, col, playerID) {
    return {id: tile, row, col, gridId: HAND_GRID_ID, playerID};
}

function boardPos(tile, row, col) {
    return {id: tile, row, col, gridId: BOARD_GRID_ID, playerID: null};
}

describe('countPoints', () => {
    test('loser pays the sum of their hand, joker counts 30', () => {
        const hands = [
            [[R(2), R(3), null], [R(5), RedJoker, null]],
            [[null, null, null], [null, null, null]],
        ];
        expect(countPoints(hands, 1)).toEqual({0: -40, 1: 40});
    });

    test('with three players the winner gets every loser total', () => {
        const hands = [
            [[R(5), null, null], [null, null, null]],
            [[null, null, null], [null, null, null]],
            [[R(10), null, null], [R(5), null, null]],
        ];
        expect(countPoints(hands, 1)).toEqual({0: -5, 1: 20, 2: -15});
    });

    test('empty losing hands score zero', () => {
        const hands = [
            [[null, null, null], [null, null, null]],
            [[null, null, null], [null, null, null]],
        ];
        const points = countPoints(hands, 0);
        // playerPoints * -1 yields -0 for empty hands
        expect(Math.abs(points[0])).toEqual(0);
        expect(Math.abs(points[1])).toEqual(0);
    });
});

describe('findWinner', () => {
    test('fewest points on hand wins', () => {
        const hands = [
            [[null, null, null], [null, null, null]],
            [[R(1), R(2), R(3)], [null, null, null]],
        ];
        expect(findWinner(hands)).toEqual(0);
    });

    test('jokers weigh 30', () => {
        const hands = [
            [[RedJoker, null, null], [null, null, null]],
            [[R(1), R(2), R(3)], [null, null, null]],
        ];
        expect(findWinner(hands)).toEqual(1);
    });

    test('ties go to the earlier player', () => {
        const hands = [
            [[R(5), null, null], [null, null, null]],
            [[R(2), R(3), null], [null, null, null]],
        ];
        expect(findWinner(hands)).toEqual(0);
    });
});

describe('getHandsTilesGrid', () => {
    const G = {
        tilePositions: {
            [R(1)]: handPos(R(1), 0, 0, '0'),
            [R(2)]: handPos(R(2), 0, 1, '0'),
            [R(3)]: handPos(R(3), 1, 0, '1'),
            [R(4)]: boardPos(R(4), 0, 0),
        },
    };

    test('fills per-player grids, board tiles are ignored', () => {
        const hands = getHandsTilesGrid(G, 2);
        expect(hands[0][0][0]).toEqual(String(R(1)));
        expect(hands[0][0][1]).toEqual(String(R(2)));
        expect(hands[0][0][2]).toBeNull();
        expect(hands[1][1][0]).toEqual(String(R(3)));
        expect(hands[1][0][0]).toBeNull();
    });
});

describe('buildGridsFromTilePositions', () => {
    test('board and hands land on the right grids', () => {
        const tilePositions = {
            [R(1)]: boardPos(R(1), 0, 0),
            [R(2)]: boardPos(R(2), 1, 3),
            [R(3)]: handPos(R(3), 0, 0, '0'),
            [R(4)]: handPos(R(4), 0, 1, '1'),
        };
        const {board, hands} = buildGridsFromTilePositions(tilePositions, 2);
        expect(board[0][0]).toEqual(String(R(1)));
        expect(board[1][3]).toEqual(String(R(2)));
        expect(hands[0][0][0]).toEqual(String(R(3)));
        expect(hands[1][0][1]).toEqual(String(R(4)));
        expect(board[0][1]).toBeNull();
    });

    test('out-of-bounds tiles are ignored', () => {
        const tilePositions = {
            [R(1)]: {...boardPos(R(1), 0, 0), row: BOARD_ROWS, col: 0},
            [R(2)]: {...boardPos(R(2), 0, 0), col: BOARD_COLS},
            [R(3)]: {...handPos(R(3), 0, 0, '0'), row: 5},
        };
        const {board, hands} = buildGridsFromTilePositions(tilePositions, 2);
        expect(board[0][0]).toBeNull();
        expect(hands[0][0][0]).toBeNull();
    });
});

describe('getPlayerHandTiles', () => {
    const G = {
        tilePositions: {
            [R(1)]: handPos(R(1), 0, 0, '0'),
            [R(2)]: handPos(R(2), 0, 1, '0'),
            [R(3)]: handPos(R(3), 0, 0, '1'),
            [R(4)]: boardPos(R(4), 0, 0),
        },
    };

    test('returns only the given player hand tiles', () => {
        expect(getPlayerHandTiles(G, '0')).toEqual([String(R(1)), String(R(2))]);
        expect(getPlayerHandTiles(G, '1')).toEqual([String(R(3))]);
    });
});

describe('findTileAtPosition', () => {
    const G = {
        tilePositions: {
            [R(1)]: handPos(R(1), 0, 0, '0'),
            [R(2)]: handPos(R(2), 0, 0, '1'),
            [R(3)]: boardPos(R(3), 0, 0),
        },
    };

    test('finds a hand tile by player and coordinates', () => {
        const found = findTileAtPosition(G, HAND_GRID_ID, '0', 0, 0);
        expect(found).toEqual({tileId: String(R(1)), position: G.tilePositions[R(1)]});
    });

    test('board tiles belong to no player (playerID null)', () => {
        const found = findTileAtPosition(G, BOARD_GRID_ID, null, 0, 0);
        expect(found).toEqual({tileId: String(R(3)), position: G.tilePositions[R(3)]});
    });

    test('same coordinates of another player are not returned', () => {
        expect(findTileAtPosition(G, HAND_GRID_ID, '1', 0, 0).tileId).toEqual(String(R(2)));
        expect(findTileAtPosition(G, HAND_GRID_ID, '0', 0, 0).tileId).toEqual(String(R(1)));
        expect(findTileAtPosition(G, HAND_GRID_ID, '2', 0, 0)).toBeNull();
    });

    test('missing coordinates return null', () => {
        expect(findTileAtPosition(G, HAND_GRID_ID, '0', 1, 1)).toBeNull();
    });
});
