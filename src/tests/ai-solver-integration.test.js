import {planTurnOptimal} from '../rummikub/ai/solverPlan.js';
import {buildTileObj, RedJoker, BlackJoker} from '../rummikub/util.js';
import {COLOR} from '../rummikub/constants.js';
import {computeMoveResult} from '../rummikub/moves.js';
import {isBoardValid} from '../rummikub/moveValidation.js';

const R = (v, variant = 0) => buildTileObj(v, COLOR.red, variant);
const B = (v, variant = 0) => buildTileObj(v, COLOR.black, variant);
const O = (v, variant = 0) => buildTileObj(v, COLOR.orange, variant);
const K = (v, variant = 0) => buildTileObj(v, COLOR.blue, variant);

function makeG(boardTiles, handTiles, firstDone, pool) {
    const tilePositions = {};
    boardTiles.forEach((id, i) => { tilePositions[id] = {id, col: i, row: 0, gridId: 'b', playerID: null, tmp: false}; });
    handTiles.forEach((id, i) => { tilePositions[id] = {id, col: i, row: 0, gridId: 'h', playerID: '1'}; });
    return {tilePositions, firstMoveDone: [false, firstDone], tilesPool: pool || []};
}

// Build a board laid out across several rows (used to fill the board).
function makeGMulti(rows, handTiles, firstDone) {
    const tilePositions = {};
    rows.forEach((row, r) => row.forEach((id, i) => {
        tilePositions[id] = {id, col: i, row: r, gridId: 'b', playerID: null, tmp: false};
    }));
    handTiles.forEach((id, i) => { tilePositions[id] = {id, col: i, row: 0, gridId: 'h', playerID: '1'}; });
    return {tilePositions, prevTilePositions: tilePositions, firstMoveDone: [false, firstDone], tilesPool: []};
}

// Apply a plan's moveTiles actions to G and report whether the resulting board is valid.
function applyPlan(G, plan) {
    for (const a of plan.actions) {
        if (a.move !== 'moveTiles') continue;
        const [col, row, grid, idObj, tiles] = a.args;
        const patch = computeMoveResult(G, ctx, '1', idObj.id, col, row, grid, tiles);
        if (patch === null) return false;
        for (const [id, pos] of Object.entries(patch)) G.tilePositions[id] = pos;
    }
    return isBoardValid(G);
}

const ctx = {gameover: undefined, phase: 'play', currentPlayer: '1', numPlayers: 2};

// The WASM module loads on first use; give the suite a comfortable timeout.
jest.setTimeout(30000);

describe('planTurnOptimal (end-to-end with HiGHS)', () => {
    test('first move places the most tiles that clear the threshold', async () => {
        const G = makeG([], [R(1), R(2), R(3), R(10), R(11), R(12), R(13)], false);
        const plan = await planTurnOptimal(G, ctx, '1');
        expect(plan.kind).toBe('rearrange');
        const moves = plan.actions.filter((a) => a.move === 'moveTiles');
        expect(moves).toHaveLength(2);
        expect(moves.map((m) => m.args[4])).toContainEqual([R(1), R(2), R(3)]);
        expect(moves.map((m) => m.args[4])).toContainEqual([R(10), R(11), R(12), R(13)]);
        expect(plan.actions[plan.actions.length - 1]).toEqual({move: 'endTurn', args: []});
    });

    test('first move plays the "1 after 13" wrap run', async () => {
        const G = makeG([], [R(11), R(12), R(13), R(1)], false);
        const plan = await planTurnOptimal(G, ctx, '1');
        expect(plan.kind).toBe('rearrange');
        const moves = plan.actions.filter((a) => a.move === 'moveTiles');
        expect(moves).toHaveLength(1);
        expect(moves[0].args[4]).toEqual([R(11), R(12), R(13), R(1)]);
    });

    test('normal turn arranges a board that already contains a wrap run', async () => {
        // Board holds the wrap [12,13,1]; the bot extends it in place with 11.
        const G = makeG([R(12), R(13), R(1)], [R(11)], true);
        const plan = await planTurnOptimal(G, ctx, '1');
        expect(plan.kind).toBe('rearrange');
        const moves = plan.actions.filter((a) => a.move === 'moveTiles');
        expect(moves).toHaveLength(1);
        // in-place left extension: only the 11 is placed, at the start of the row
        expect(moves[0].args).toEqual([0, 0, 'b', {id: R(11)}, [R(11)]]);
    });

    test('draws when the first move cannot reach the threshold', async () => {
        const G = makeG([], [R(1), R(2), R(3)], false, [R(9)]);
        const plan = await planTurnOptimal(G, ctx, '1');
        expect(plan.kind).toBe('draw');
        expect(plan.actions).toEqual([{move: 'drawTile', args: []}]);
    });

    test('draws when no hand tile can be placed on a normal turn', async () => {
        const G = makeG([R(4), R(5), R(6)], [R(9), R(10)], true, [R(9)]);
        const plan = await planTurnOptimal(G, ctx, '1');
        expect(plan.kind).toBe('draw');
    });

    test('returns null (fallback) off-turn', async () => {
        const G = makeG([], [R(1), R(2), R(3)], false);
        const plan = await planTurnOptimal(G, {...ctx, currentPlayer: '0'}, '1');
        expect(plan).toBeNull();
    });

    test('uses a hand joker to complete a group', async () => {
        // Board holds a 3-colour group of 7s; a hand joker completes the 4th colour.
        const G = makeG([R(7), B(7), O(7)], [RedJoker], true);
        const plan = await planTurnOptimal(G, ctx, '1');
        expect(plan.kind).toBe('rearrange');
        const moves = plan.actions.filter((a) => a.move === 'moveTiles');
        expect(moves.length).toBe(1);
        // in-place right extension: only the joker is placed, after the group
        expect(moves[0].args).toEqual([3, 0, 'b', {id: RedJoker}, [RedJoker]]);
    });

    test('rearranges freely on a full board and frees the joker', async () => {
        // Every row already holds a meld, so there is no empty row to pack into. The
        // 4-group uses a joker; the hand has O(4) (completes the group without the
        // joker) plus R(8),R(9) (a run that reuses the freed joker). The optimal solve
        // can only be realized if the board itself is rearranged.
        const rows = [
            [R(4), B(4), RedJoker],
            [R(1), R(2), R(3)],
            [B(1), B(2), B(3)],
            [O(1), O(2), O(3)],
            [R(5), R(6), R(7)],
            [B(5), B(6), B(7)],
            [O(5), O(6), O(7)],
            [R(10), R(11), R(12)],
            [B(10), B(11), B(12)],
        ];
        const hand = [O(4), R(8), R(9)];
        const G = makeGMulti(rows, hand, true);
        const plan = await planTurnOptimal(G, ctx, '1');
        // Previously realizeMove bailed out here (no empty rows) -> null -> heuristic
        // fallback that kept the joker and laid a single 4 instead of the optimal run.
        expect(plan).not.toBeNull();
        expect(plan.kind).toBe('rearrange');
        const placed = plan.actions.filter((a) => a.move === 'moveTiles').flatMap((a) => a.args[4]);
        // All three hand tiles are shed, and the joker (a board tile) is relocated.
        expect(placed).toEqual(expect.arrayContaining([O(4), R(8), R(9), RedJoker]));
        // The realized moves must leave a fully valid board.
        expect(applyPlan(G, plan)).toBe(true);
    });

    test('breaks a run to complete a group from the hand (2345 + 5,5 -> 555)', async () => {
        // The board holds the red run 2-3-4-5 and the hand the two remaining 5s. The
        // only way to shed them is to break the run: 2-3-4 stays, and 5 joins the two
        // hand 5s into the group 555. (Reported from a real game.)
        const G = makeGMulti([[R(2), R(3), R(4), R(5)]], [B(5), O(5), K(1)], true);
        const plan = await planTurnOptimal(G, ctx, '1');
        expect(plan.kind).toBe('rearrange');
        const placed = plan.actions.filter((a) => a.move === 'moveTiles').flatMap((a) => a.args[4]);
        expect(placed).toEqual(expect.arrayContaining([R(5), B(5), O(5)]));
        // The group is laid out as one meld.
        expect(plan.actions.some((a) => a.move === 'moveTiles'
            && a.args[4].length === 3
            && a.args[4].includes(B(5)) && a.args[4].includes(O(5)) && a.args[4].includes(R(5)))).toBe(true);
        // 2-3-4 is left in place and the board is valid.
        expect(plan.actions.some((a) => a.move === 'moveTiles' && a.args[4].includes(R(2)))).toBe(false);
        expect(applyPlan(G, plan)).toBe(true);
    });

    test('breaks two runs to complete a group from the hand (3456 + 3456 + 6 -> 666)', async () => {
        // Two different-colour 3-4-5-6 runs; the hand holds the third 6. The 6s of both
        // runs join the hand 6 into the group 666, leaving 345 | 345. (Reported from a
        // real game.)
        const G = makeGMulti(
            [[R(3), R(4), R(5), R(6)], [B(3), B(4), B(5), B(6)]],
            [O(6)],
            true,
        );
        const plan = await planTurnOptimal(G, ctx, '1');
        expect(plan.kind).toBe('rearrange');
        const placed = plan.actions.filter((a) => a.move === 'moveTiles').flatMap((a) => a.args[4]);
        expect(placed).toEqual(expect.arrayContaining([R(6), B(6), O(6)]));
        expect(plan.actions.some((a) => a.move === 'moveTiles'
            && a.args[4].length === 3
            && a.args[4].includes(R(6)) && a.args[4].includes(B(6)) && a.args[4].includes(O(6)))).toBe(true);
        expect(applyPlan(G, plan)).toBe(true);
    });
});
