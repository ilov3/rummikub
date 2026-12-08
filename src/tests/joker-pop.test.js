import {computeMoveResult} from '../rummikub/moves.js';
import {getPreviewPlan} from '../rummikub/boardUtil.js';
import {buildTileObj, RedJoker, BlackJoker} from '../rummikub/util.js';
import {BOARD_COLS, BOARD_GRID_ID, COLOR, HAND_GRID_ID} from '../rummikub/constants.js';
import {Client} from 'boardgame.io/client';
import {Local} from 'boardgame.io/multiplayer';
import {Rummikub} from '../rummikub/Game.js';

const R = (v, variant = 0) => buildTileObj(v, COLOR.red, variant);
const Bl = (v, variant = 0) => buildTileObj(v, COLOR.blue, variant);
const Blk = (v, variant = 0) => buildTileObj(v, COLOR.black, variant);
const O = (v, variant = 0) => buildTileObj(v, COLOR.orange, variant);

const ctx = {currentPlayer: '0', phase: 'play'};

const boardPos = (tile, row, col, tmp = false) => ({id: tile, row, col, gridId: BOARD_GRID_ID, playerID: null, tmp});
const handPos = (tile, row, col, playerID = '0', tmp = false) => ({id: tile, row, col, gridId: HAND_GRID_ID, playerID, tmp});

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

describe('joker pop-out on hover', () => {
    test('hovering a tile over a mid-run joker pops it out and closes the run', () => {
        // [B5, J, B7] cols 5-7 (the joker stands for 6); dropping B6 on the joker's
        // cell replaces it: the run stays 5-6-7 and the joker pops to the nearest
        // free cell with clearance (col 3 — three cells away, tie goes to the left).
        const G = makeG([
            boardPos(Bl(5), 0, 5),
            boardPos(RedJoker, 0, 6),
            boardPos(Bl(7), 0, 7),
            handPos(Bl(6), 0, 0),
        ]);
        const patch = computeMoveResult(G, ctx, '0', Bl(6), 6, 0, BOARD_GRID_ID, [Bl(6)]);
        expect(patch).toEqual({
            [String(Bl(6))]: {id: Bl(6), row: 0, col: 6, gridId: BOARD_GRID_ID, tmp: true, playerID: null},
            [String(RedJoker)]: {id: RedJoker, row: 0, col: 3, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
        });
        // the run tiles around the joker do not move
        expect(patch[String(Bl(5))]).toBeUndefined();
        expect(patch[String(Bl(7))]).toBeUndefined();
    });

    test('an end-of-run joker pops even though the legacy push would keep the run intact', () => {
        // [B5, B6, J] cols 5-7 (the joker stands for 7). The legacy push would
        // extend the run to 5-6-7-J(8) — valid, so legacy-first would early-return
        // and never pop. Hovering B7 on the joker must still pop it.
        const G = makeG([
            boardPos(Bl(5), 0, 5),
            boardPos(Bl(6), 0, 6),
            boardPos(RedJoker, 0, 7),
            handPos(Bl(7), 0, 0),
        ]);
        const patch = computeMoveResult(G, ctx, '0', Bl(7), 7, 0, BOARD_GRID_ID, [Bl(7)]);
        expect(patch).toEqual({
            [String(Bl(7))]: {id: Bl(7), row: 0, col: 7, gridId: BOARD_GRID_ID, tmp: true, playerID: null},
            [String(RedJoker)]: {id: RedJoker, row: 0, col: 9, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
        });
    });

    test('a group joker pops when the matching colour is dropped on it', () => {
        // [R4, J, B4] cols 5-7; the joker stands for a 4 of some colour. Dropping
        // the orange 4 on it completes a 3-colour group and frees the joker.
        const G = makeG([
            boardPos(R(4), 0, 5),
            boardPos(RedJoker, 0, 6),
            boardPos(Bl(4), 0, 7),
            handPos(O(4), 0, 0),
        ]);
        const patch = computeMoveResult(G, ctx, '0', O(4), 6, 0, BOARD_GRID_ID, [O(4)]);
        expect(patch).toEqual({
            [String(O(4))]: {id: O(4), row: 0, col: 6, gridId: BOARD_GRID_ID, tmp: true, playerID: null},
            [String(RedJoker)]: {id: RedJoker, row: 0, col: 3, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
        });
    });

    test('the pop wins over a keep-joker merge when both are valid', () => {
        // [J, R4, R5] cols 5-7 (the joker stands for 3) and the legacy push would
        // keep the run intact as [R3, J(2), R4, R5]. Dropping R3 on the joker's
        // cell: the pop gives 3-4-5 and frees the joker; the keep-joker merge would
        // instead give J(2)-3-4-5. Rank -1 makes the pop deterministic.
        const G = makeG([
            boardPos(RedJoker, 0, 5),
            boardPos(R(4), 0, 6),
            boardPos(R(5), 0, 7),
            handPos(R(3), 0, 0),
        ]);
        const patch = computeMoveResult(G, ctx, '0', R(3), 5, 0, BOARD_GRID_ID, [R(3)]);
        expect(patch[String(R(3))]).toMatchObject({row: 0, col: 5, tmp: true});
        // the joker is out of the combination (popped to col 3, the nearest free
        // cell with clearance), not merged in as the 2
        expect(patch[String(RedJoker)]).toMatchObject({row: 0, col: 3});
        expect(patch[String(R(4))]).toBeUndefined();
        expect(patch[String(R(5))]).toBeUndefined();
    });

    test('a tile that does not fit the joker cell keeps the merge behaviour', () => {
        // [J, R4, R5] cols 5-7; dropping R6 on the joker's cell cannot pop (the
        // closed span 6-4-5 is no run), so the merge appends R6 after the run
        // keeping the joker as the 3.
        const G = makeG([
            boardPos(RedJoker, 0, 5),
            boardPos(R(4), 0, 6),
            boardPos(R(5), 0, 7),
            handPos(R(6), 0, 0),
        ]);
        const patch = computeMoveResult(G, ctx, '0', R(6), 5, 0, BOARD_GRID_ID, [R(6)]);
        expect(patch).toEqual({
            [String(R(6))]: {id: R(6), row: 0, col: 8, gridId: BOARD_GRID_ID, tmp: true, playerID: null},
        });
        expect(patch[String(RedJoker)]).toBeUndefined();
    });

    test('a full row pops the joker into the nearest free row', () => {
        // Row 0 is packed so no cell keeps the 1-cell clearance; the popped joker
        // falls back to row 1 at the column nearest the joker.
        const entries = [
            boardPos(Bl(1), 0, 0), boardPos(Bl(2), 0, 1), boardPos(Bl(3), 0, 2),
            boardPos(Bl(5), 0, 5), boardPos(RedJoker, 0, 6), boardPos(Bl(7), 0, 7),
            boardPos(Bl(9), 0, 9), boardPos(Bl(10), 0, 10), boardPos(Bl(11), 0, 11),
            boardPos(R(13), 0, 13), boardPos(Bl(13), 0, 14), boardPos(O(13), 0, 15),
            boardPos(R(2), 0, 17), boardPos(Blk(2), 0, 18), boardPos(O(2), 0, 19),
            boardPos(R(5), 0, 21), boardPos(Blk(5), 0, 22), boardPos(O(5), 0, 23),
            boardPos(R(8), 0, 24), boardPos(Blk(8), 0, 25), boardPos(O(8), 0, 26),
            boardPos(R(12), 0, 28), boardPos(Blk(12), 0, 29), boardPos(O(12), 0, 30),
            handPos(Bl(6), 0, 0),
        ];
        const G = makeG(entries);
        const patch = computeMoveResult(G, ctx, '0', Bl(6), 6, 0, BOARD_GRID_ID, [Bl(6)]);
        expect(patch[String(Bl(6))]).toMatchObject({row: 0, col: 6, tmp: true});
        expect(patch[String(RedJoker)]).toMatchObject({row: 1, col: 6});
    });

    test('only the hovered joker of a two-joker run pops', () => {
        // [B5, J, J, B8] cols 5-8 (the jokers stand for 6 and 7). Hovering B6 over
        // the first joker pops it; the second joker and B8 stay in the closed run.
        const G = makeG([
            boardPos(Bl(5), 0, 5),
            boardPos(RedJoker, 0, 6),
            boardPos(BlackJoker, 0, 7),
            boardPos(Bl(8), 0, 8),
            handPos(Bl(6), 0, 0),
        ]);
        const patch = computeMoveResult(G, ctx, '0', Bl(6), 6, 0, BOARD_GRID_ID, [Bl(6)]);
        expect(patch[String(Bl(6))]).toMatchObject({row: 0, col: 6, tmp: true});
        expect(patch[String(RedJoker)]).toMatchObject({row: 0, col: 3});
        expect(patch[String(BlackJoker)]).toBeUndefined();
        expect(patch[String(Bl(8))]).toBeUndefined();
    });

    test('a multi-tile block replaces a joker and shifts the run tail', () => {
        // [J, B7, B8] cols 5-7 (the joker stands for the 6); the block [B5, B6]
        // dropped over the joker takes its cell and the one after it; the run
        // closes up as 5-6-7-8 and the joker pops out.
        const G = makeG([
            boardPos(RedJoker, 0, 5),
            boardPos(Bl(7), 0, 6),
            boardPos(Bl(8), 0, 7),
            handPos(Bl(5), 0, 0),
            handPos(Bl(6), 0, 1),
        ]);
        const patch = computeMoveResult(G, ctx, '0', Bl(5), 5, 0, BOARD_GRID_ID, [Bl(5), Bl(6)]);
        expect(patch).toEqual({
            [String(Bl(5))]: {id: Bl(5), row: 0, col: 5, gridId: BOARD_GRID_ID, tmp: true, playerID: null},
            [String(Bl(6))]: {id: Bl(6), row: 0, col: 6, gridId: BOARD_GRID_ID, tmp: true, playerID: null},
            [String(Bl(7))]: {id: Bl(7), row: 0, col: 7, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(Bl(8))]: {id: Bl(8), row: 0, col: 8, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(RedJoker)]: {id: RedJoker, row: 0, col: 3, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
        });
    });

    test('a block dropped past the joker snaps onto the run and pops it', () => {
        // [B5, B6, J] cols 5-7 (the joker is the last tile, at col 7); the block
        // [B7, B8] is dropped over cols 6-7, so the drop span covers the joker's
        // cell. The block's first tile takes the joker's cell (col 7) and the run
        // closes up as 5-6-7-8.
        const G = makeG([
            boardPos(Bl(5), 0, 5),
            boardPos(Bl(6), 0, 6),
            boardPos(RedJoker, 0, 7),
            handPos(Bl(7), 0, 0),
            handPos(Bl(8), 0, 1),
        ]);
        const patch = computeMoveResult(G, ctx, '0', Bl(7), 6, 0, BOARD_GRID_ID, [Bl(7), Bl(8)]);
        expect(patch[String(Bl(7))]).toMatchObject({row: 0, col: 7, tmp: true});
        expect(patch[String(Bl(8))]).toMatchObject({row: 0, col: 8, tmp: true});
        // The closed run occupies cols 5-8, so the nearest free cell with clearance
        // right of the joker's column is 10 (col 4 lost its clearance to the run);
        // col 3 is four cells away and loses.
        expect(patch[String(RedJoker)]).toMatchObject({row: 0, col: 10});
        expect(patch[String(Bl(5))]).toBeUndefined();
        expect(patch[String(Bl(6))]).toBeUndefined();
    });

    test('a wrap run pops its joker (12-J-1 becomes 12-13-1)', () => {
        // [B12, J, B1] cols 10-12 (the joker stands for 13); dropping B13 on the
        // joker's cell closes the wrap run and pops the joker out.
        const G = makeG([
            boardPos(Bl(12), 0, 10),
            boardPos(RedJoker, 0, 11),
            boardPos(Bl(1), 0, 12),
            handPos(Bl(13), 0, 0),
        ]);
        const patch = computeMoveResult(G, ctx, '0', Bl(13), 11, 0, BOARD_GRID_ID, [Bl(13)]);
        expect(patch[String(Bl(13))]).toMatchObject({row: 0, col: 11, tmp: true});
        expect(patch[String(RedJoker)]).toMatchObject({row: 0, col: 8});
    });

    test('hovering a non-joker cell of a joker run does not pop the joker', () => {
        // The gate is the joker's cell: dropping B6 on B5's cell (col 5) must not
        // pop the joker at col 6 — the drop span does not cover it.
        const G = makeG([
            boardPos(Bl(5), 0, 5),
            boardPos(RedJoker, 0, 6),
            boardPos(Bl(7), 0, 7),
            handPos(Bl(6), 0, 0),
        ]);
        const patch = computeMoveResult(G, ctx, '0', Bl(6), 5, 0, BOARD_GRID_ID, [Bl(6)]);
        expect(patch[String(RedJoker)]).toBeUndefined();
    });

    test('getPreviewPlan highlights the popped joker as a shifting tile', () => {
        const G = makeG([
            boardPos(Bl(5), 0, 5),
            boardPos(RedJoker, 0, 6),
            boardPos(Bl(7), 0, 7),
            handPos(Bl(6), 0, 0),
        ]);
        const hover = {col: 6, row: 0, gridId: BOARD_GRID_ID, dragId: Bl(6)};
        const plan = getPreviewPlan(G, ctx, '0', hover, [Bl(6)]);
        expect(plan.patch[String(Bl(6))]).toMatchObject({row: 0, col: 6});
        expect(plan.patch[String(RedJoker)]).toMatchObject({row: 0, col: 3});
        // the popped joker is the stationary tile the preview moves
        expect(plan.movedIds).toEqual([String(RedJoker)]);
    });

    test('the plan is pure: repeated hovers compute the same patch, G untouched', () => {
        const G = deepFreeze(makeG([
            boardPos(Bl(5), 0, 5),
            boardPos(RedJoker, 0, 6),
            boardPos(Bl(7), 0, 7),
            handPos(Bl(6), 0, 0),
        ]));
        const before = JSON.stringify(G);
        const patch1 = computeMoveResult(G, ctx, '0', Bl(6), 6, 0, BOARD_GRID_ID, [Bl(6)]);
        const patch2 = computeMoveResult(G, ctx, '0', Bl(6), 6, 0, BOARD_GRID_ID, [Bl(6)]);
        expect(JSON.stringify(G)).toBe(before);
        expect(patch2).toEqual(patch1);
        // in bounds and collision free
        const cells = new Set();
        for (const pos of Object.values({...G.tilePositions, ...patch1})) {
            if (!pos) continue;
            expect(pos.col).toBeGreaterThanOrEqual(0);
            expect(pos.col).toBeLessThan(BOARD_COLS);
            const key = `${pos.row}|${pos.col}`;
            expect(cells.has(key)).toBe(false);
            cells.add(key);
        }
    });

    test('REACT_APP_REFLOW=false keeps the legacy push (no pop)', () => {
        const G = makeG([
            boardPos(Bl(5), 0, 5),
            boardPos(RedJoker, 0, 6),
            boardPos(Bl(7), 0, 7),
            handPos(Bl(6), 0, 0),
        ]);
        const previous = process.env.REACT_APP_REFLOW;
        process.env.REACT_APP_REFLOW = 'false';
        try {
            let legacyMoves;
            jest.isolateModules(() => {
                legacyMoves = require('../rummikub/moves.js');
            });
            const patch = legacyMoves.computeMoveResult(G, ctx, '0', Bl(6), 6, 0, BOARD_GRID_ID, [Bl(6)]);
            // legacy: the block lands on the joker's cell and pushes it right
            expect(patch[String(Bl(6))]).toMatchObject({row: 0, col: 6});
            expect(patch[String(RedJoker)]).toMatchObject({row: 0, col: 7});
            expect(patch[String(Bl(7))]).toMatchObject({row: 0, col: 8});
        } finally {
            if (previous === undefined) delete process.env.REACT_APP_REFLOW;
            else process.env.REACT_APP_REFLOW = previous;
        }
    });
});

describe('joker pop-out through the real game', () => {
    function handTiles(G, playerID) {
        return Object.entries(G.tilePositions)
            .filter(([_, pos]) => pos && pos.gridId === HAND_GRID_ID && pos.playerID === playerID)
            .map(([id]) => Number(id));
    }

    function makeGame(tilePositions, pool, firstMoveDone) {
        return {
            ...Rummikub,
            setup: function () {
                return {
                    timePerTurn: 60000,
                    tilesPool: pool,
                    tilePositions,
                    prevTilePositions: tilePositions,
                    firstMoveDone,
                    gameStateStack: [],
                    redoMoveStack: [],
                    lastCircle: [],
                    recentlyDrawnTiles: [],
                };
            },
        };
    }

    function makeClients(game) {
        const spec = {game, multiplayer: Local()};
        const client0 = Client({...spec, playerID: '0'});
        const client1 = Client({...spec, playerID: '1'});
        client0.start();
        client1.start();
        // endPhase force-ends the current player's turn before the phase
        // transition, so both players must end it for the turn to land back on
        // player 0 (same harness as moves-integration.test.js).
        client0.events.endPhase();
        client1.events.endPhase();
        return {client0};
    }

    function popBoard() {
        return {
            [Bl(5)]: boardPos(Bl(5), 0, 5, false),
            [RedJoker]: boardPos(RedJoker, 0, 6, false),
            [Bl(7)]: boardPos(Bl(7), 0, 7, false),
            [Bl(9)]: boardPos(Bl(9), 0, 12, false),
            [Bl(10)]: boardPos(Bl(10), 0, 13, false),
            [Bl(11)]: boardPos(Bl(11), 0, 14, false),
            // both players keep a spare tile besides the ones played, so the
            // empty-hand game over never fires during the turn sequence
            [Bl(6)]: handPos(Bl(6), 0, 0, '0'),
            [O(9)]: handPos(O(9), 0, 1, '0'),
            [Blk(4)]: handPos(Blk(4), 0, 0, '1'),
        };
    }

    test('the freed joker can be dragged into another combination the same turn', () => {
        // Board: [B5, J, B7] cols 5-7 (the joker stands for 6) and [B9, B10, B11]
        // cols 12-14; hand: B6 + a spare. Pop B6 onto the joker: the run closes up
        // to B5-B6-B7 (valid) and the joker lands free at col 3. Drag the freed
        // joker onto the 9-10-11 run (it becomes the 12): every span is a valid
        // combination, so endTurn accepts the whole turn.
        const {client0} = makeClients(makeGame(popBoard(), [Blk(1), Blk(2), Blk(3)], [true, true]));
        client0.moves.moveTiles(6, 0, BOARD_GRID_ID, {id: Bl(6)}, [Bl(6)]);
        let {G, ctx} = client0.getState();
        expect(G.tilePositions[Bl(6)]).toMatchObject({row: 0, col: 6, tmp: true});
        expect(G.tilePositions[RedJoker]).toMatchObject({row: 0, col: 3, tmp: false});

        // drag the freed joker onto the 9-10-11 run (it becomes the 12)
        client0.moves.moveTiles(15, 0, BOARD_GRID_ID, {id: RedJoker}, [RedJoker]);
        ({G} = client0.getState());
        expect(G.tilePositions[RedJoker]).toMatchObject({row: 0, col: 15});

        client0.moves.endTurn();
        ({G, ctx} = client0.getState());
        expect(G.firstMoveDone[0]).toBe(true);
        expect(ctx.currentPlayer).toEqual('1');
        // the placement was accepted (frozen) — an invalid move would have rolled it back
        expect(G.tilePositions[Bl(6)].tmp).toBe(false);
        expect(G.tilePositions[RedJoker]).toMatchObject({row: 0, col: 15});
    });

    test('not reusing the popped joker rolls it back into its combination', () => {
        // Same board; pop B6 onto the joker but end the turn without fixing the
        // board: the closed run is only two tiles (not a combination) and the
        // joker sits alone, so the move is invalid and endTurn draws — rolling
        // everything back, the joker returns to its cell and B6 to the hand.
        const {client0} = makeClients(makeGame(popBoard(), [Blk(1), Blk(2)], [true, true]));
        client0.moves.moveTiles(6, 0, BOARD_GRID_ID, {id: Bl(6)}, [Bl(6)]);
        let {G, ctx} = client0.getState();
        expect(G.tilePositions[RedJoker]).toMatchObject({row: 0, col: 3});

        client0.moves.endTurn();
        ({G, ctx} = client0.getState());
        // rollback: the joker is back in the combination, B6 back in the hand
        expect(G.tilePositions[RedJoker]).toMatchObject({row: 0, col: 6});
        expect(G.tilePositions[Bl(5)]).toMatchObject({row: 0, col: 5});
        expect(G.tilePositions[Bl(7)]).toMatchObject({row: 0, col: 7});
        expect(handTiles(G, '0')).toEqual(expect.arrayContaining([Bl(6), Blk(2), Blk(1)]));
        expect(ctx.currentPlayer).toEqual('1');
    });
});