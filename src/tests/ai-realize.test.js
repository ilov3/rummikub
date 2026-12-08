import {realizeMove} from '../rummikub/ai/realize.js';
import {computeMoveResult} from '../rummikub/moves.js';
import {buildTileObj, isSequenceValid, RedJoker} from '../rummikub/util.js';
import {typeIndex, JOKER_TYPE} from '../rummikub/ai/candidateSets.js';
import {COLOR, BOARD_GRID_ID, BOARD_COLS, BOARD_ROWS} from '../rummikub/constants.js';

const R = (v, variant = 0) => buildTileObj(v, COLOR.red, variant);
const B = (v, variant = 0) => buildTileObj(v, COLOR.black, variant);
const Bl = (v, variant = 0) => buildTileObj(v, COLOR.blue, variant);
const O = (v, variant = 0) => buildTileObj(v, COLOR.orange, variant);

function makeG(boardTiles, handTiles) {
    const tilePositions = {};
    boardTiles.forEach((id, i) => { tilePositions[id] = {id, col: i, row: 0, gridId: 'b', playerID: null, tmp: false}; });
    handTiles.forEach((id, i) => { tilePositions[id] = {id, col: i, row: 0, gridId: 'h', playerID: '1'}; });
    return {tilePositions};
}

// Board placed at explicit (row, col) positions.
function makeGAt(placements, handTiles) {
    const tilePositions = {};
    for (const [row, col, id] of placements) {
        tilePositions[id] = {id, col, row, gridId: 'b', playerID: null, tmp: false};
    }
    handTiles.forEach((id, i) => { tilePositions[id] = {id, col: i, row: 0, gridId: 'h', playerID: '1'}; });
    return {tilePositions};
}

// Apply the plan's moveTiles actions the way the server does (moves.computeMoveResult)
// and report whether every block left on the board is a valid sequence.
function boardAfter(G, actions) {
    const grid = Array.from({length: BOARD_ROWS}, () => Array(BOARD_COLS).fill(null));
    const g = {tilePositions: JSON.parse(JSON.stringify(G.tilePositions))};
    const ctx = {currentPlayer: '1', phase: 'play', gameover: undefined, numPlayers: 2};
    for (const a of actions) {
        const [col, row, destGridId, idObj, tiles] = a.args;
        const patch = computeMoveResult(g, ctx, '1', idObj.id, col, row, destGridId, tiles);
        if (patch === null) return null; // the game would reject the move
        for (const [id, pos] of Object.entries(patch)) g.tilePositions[id] = pos;
    }
    for (const [id, pos] of Object.entries(g.tilePositions)) {
        if (pos.gridId === BOARD_GRID_ID) grid[pos.row][pos.col] = Number(id);
    }
    for (const cells of grid) {
        const ids = [];
        for (const cell of cells) {
            if (cell === null) {
                if (ids.length && !isSequenceValid(ids)) return false;
                ids.length = 0;
            } else {
                ids.push(cell);
            }
        }
        if (ids.length && !isSequenceValid(ids)) return false;
    }
    return true;
}

describe('realizeMove', () => {
    test('lays a single new meld on the first empty row', () => {
        const G = makeG([], [R(1), R(2), R(3)]);
        const {actions} = realizeMove(G, '1', [{types: [0, 1, 2]}]);
        expect(actions).toHaveLength(1);
        expect(actions[0]).toMatchObject({move: 'moveTiles'});
        expect(actions[0].args).toEqual([0, 0, 'b', {id: R(1)}, [R(1), R(2), R(3)]]);
    });

    test('keeps an intact board meld and lays a new meld on the next row', () => {
        const G = makeG([R(1), R(2), R(3)], [R(4), R(5), R(6)]);
        const {actions} = realizeMove(G, '1', [{types: [0, 1, 2]}, {types: [3, 4, 5]}]);
        expect(actions).toHaveLength(1);
        expect(actions[0].args).toEqual([0, 1, 'b', {id: R(4)}, [R(4), R(5), R(6)]]);
    });

    test('extends a wrap run in place (12,13,1 + 11)', () => {
        const G = makeG([R(12), R(13), R(1)], [R(11)]);
        // ordered types for the wrap run [11,12,13,1]
        const types = [10, 11, 12, 0]; // typeIndex(0,11)=10, (0,12)=11, (0,13)=12, (0,1)=0
        const {actions} = realizeMove(G, '1', [{types}]);
        expect(actions).toHaveLength(1);
        // left extension inserts 11 at col 0 and shifts the run right
        expect(actions[0].args).toEqual([0, 0, 'b', {id: R(11)}, [R(11)]]);
    });

    test('extends a run in place on the right (4,5,6 + 7)', () => {
        const G = makeG([R(4), R(5), R(6)], [R(7)]);
        const {actions} = realizeMove(G, '1', [{types: [3, 4, 5, 6]}]);
        expect(actions).toHaveLength(1);
        expect(actions[0].args).toEqual([3, 0, 'b', {id: R(7)}, [R(7)]]);
    });

    test('does not use board tiles on the first move', () => {
        const G = makeG([R(1), R(2), R(3)], [R(1, 1), R(2, 1), R(3, 1)]);
        // hand has the second variant of red 1,2,3; board has the first variant.
        // With useBoard:false the move must place the hand variants, not the board's.
        const {actions} = realizeMove(G, '1', [{types: [0, 1, 2]}], {useBoard: false});
        expect(actions).toHaveLength(1);
        expect(actions[0].args[4]).toEqual([R(1, 1), R(2, 1), R(3, 1)]);
    });

    test('never lays out a board that the game would reject (gap-closing shift)', () => {
        // Row 0 holds a 4-colour 13-group (cols 0-3), a 1-cell gap, then a 10-group
        // (cols 5-7). The solve breaks the 13-group: three 13s move elsewhere first,
        // leaving a single 13 at col 2. The last set is the hand 13s plus that 13 —
        // realising it as a LEFT insert at col 2 shifts the lone 13 to col 4, which
        // used to close the gap and merge the group into the 10-group
        // ([13,13,13,10,10,10] — invalid, so endTurn would have cost a 2-tile draw).
        const board = [
            [0, 0, Bl(13, 0)], [0, 1, R(13, 1)], [0, 2, O(13)], [0, 3, B(13, 1)],
            [0, 5, R(10, 1)], [0, 6, B(10, 1)], [0, 7, Bl(10)],
        ];
        const G = makeGAt(board, [R(13), Bl(13, 1)]);
        // typeIndex(colour, 13) = colour * 13 + 12
        const T = (colour) => colour * 13 + 12;
        const result = realizeMove(G, '1', [
            {types: [T(COLOR.blue), T(COLOR.red), T(COLOR.black)]}, // vacate 3 of the 13s
            {types: [T(COLOR.red), T(COLOR.blue), T(COLOR.orange)]}, // the hand 13s + the last 13
        ]);
        if (result !== null) {
            // Either the layout is realised validly ...
            expect(boardAfter(G, result.actions)).toBe(true);
        }
    });

    test('left insert before a joker-headed run drops in the free space, not on the joker', () => {
        // Board: [J, R6, R7] cols 3-5 (the joker stands for 5). The solve melds
        // the hand R4 with the board run as [R4, J, R6, R7] — a LEFT insert would
        // drop R4 ON the joker's cell, where the reflow planner pops the joker out
        // of the run and strands it: the bot's queued plan assumes the run only
        // shifts right, and a stranded joker makes endTurn invalid. The guard drops
        // the extra in the free cell immediately left of the run instead — the same
        // final layout, and the drop span never touches the joker cell.
        const G = makeGAt([[0, 3, RedJoker], [0, 4, R(6)], [0, 5, R(7)]], [R(4)]);
        // typeIndex(0,4)=3, JOKER, typeIndex(0,6)=5, typeIndex(0,7)=6
        const {actions} = realizeMove(G, '1', [{types: [typeIndex(COLOR.red, 4), JOKER_TYPE, typeIndex(COLOR.red, 6), typeIndex(COLOR.red, 7)]}]);
        expect(actions).toHaveLength(1);
        // R4 lands at col 2 (left of the run's start), NOT at col 3 (the joker's cell)
        expect(actions[0].args).toEqual([2, 0, 'b', {id: R(4)}, [R(4)]]);
        expect(boardAfter(G, actions)).toBe(true);
    });

    test('left insert with no free space left of a joker-headed run rearranges the whole meld', () => {
        // Board: [J, R6, R7] at the left edge (cols 0-2). The guarded left insert
        // would need the free cell at col -1 — impossible — so the meld is
        // rearranged whole into a free run instead (safe: no drop near the joker).
        const G = makeGAt([[0, 0, RedJoker], [0, 1, R(6)], [0, 2, R(7)]], [R(4)]);
        const {actions} = realizeMove(G, '1', [{types: [typeIndex(COLOR.red, 4), JOKER_TYPE, typeIndex(COLOR.red, 6), typeIndex(COLOR.red, 7)]}]);
        expect(actions).toHaveLength(1);
        expect(actions[0].args).toEqual([0, 0, 'b', {id: R(4)}, [R(4), RedJoker, R(6), R(7)]]);
        expect(boardAfter(G, actions)).toBe(true);
    });
});