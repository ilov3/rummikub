import {Client} from 'boardgame.io/client';
import {Local} from 'boardgame.io/multiplayer';
import {Rummikub} from '../rummikub/Game.js';
import {buildTileObj} from '../rummikub/util.js';
import {getPreviewPositions} from '../rummikub/boardUtil.js';
import {BOARD_GRID_ID, COLOR, HAND_COLS, HAND_GRID_ID} from '../rummikub/constants.js';

const R = (v, variant = 0) => buildTileObj(v, COLOR.red, variant);
const Bl = (v, variant = 0) => buildTileObj(v, COLOR.blue, variant);

function handPos(tile, row, col, playerID) {
    return {id: tile, row, col, gridId: HAND_GRID_ID, playerID};
}

function boardPos(tile, row, col, tmp) {
    return {id: tile, row, col, gridId: BOARD_GRID_ID, playerID: null, tmp};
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
    client0.events.endPhase();
    client1.events.endPhase();
    return {client0, client1};
}

function handTiles(G, playerID) {
    return Object.entries(G.tilePositions)
        .filter(([_, pos]) => pos && pos.gridId === HAND_GRID_ID && pos.playerID === playerID)
        .map(([id]) => Number(id));
}

function boardTiles(G) {
    return Object.entries(G.tilePositions)
        .filter(([_, pos]) => pos && pos.gridId === BOARD_GRID_ID)
        .map(([id, pos]) => ({id: Number(id), row: pos.row, col: pos.col, tmp: !!pos.tmp}));
}

// p0 hand: R(1..3) cols 0-2, R(10..12) cols 3-5; p1 hand: R(4..6) cols 0-2
function baseHands() {
    const t = {};
    t[R(1)] = handPos(R(1), 0, 0, '0');
    t[R(2)] = handPos(R(2), 0, 1, '0');
    t[R(3)] = handPos(R(3), 0, 2, '0');
    t[R(10, 1)] = handPos(R(10, 1), 0, 3, '0');
    t[R(11, 1)] = handPos(R(11, 1), 0, 4, '0');
    t[R(12, 1)] = handPos(R(12, 1), 0, 5, '0');
    t[R(4)] = handPos(R(4), 0, 0, '1');
    t[R(5)] = handPos(R(5), 0, 1, '1');
    t[R(6)] = handPos(R(6), 0, 2, '1');
    return t;
}

describe('drawTile', () => {
    test('draws one tile before the first meld', () => {
        const {client0} = makeClients(makeGame(baseHands(), [Bl(1), Bl(2)], [false, false]));
        client0.moves.drawTile();
        const {G, ctx} = client0.getState();
        expect(G.recentlyDrawnTiles).toEqual([Bl(2)]);
        expect(handTiles(G, '0').length).toEqual(7);
        expect(ctx.currentPlayer).toEqual('1');
    });

    test('draws two tiles after the first meld (rule deviation)', () => {
        const {client0} = makeClients(makeGame(baseHands(), [Bl(1), Bl(2), Bl(3), Bl(4)], [true, true]));
        client0.moves.drawTile();
        const {G} = client0.getState();
        expect(G.recentlyDrawnTiles).toEqual([Bl(4), Bl(3)]);
        expect(handTiles(G, '0').length).toEqual(8);
    });

    test('empty pool adds the player to lastCircle', () => {
        const {client0} = makeClients(makeGame(baseHands(), [], [true, true]));
        client0.moves.drawTile();
        const {G} = client0.getState();
        // onTurnBegin adds the next player to lastCircle while it is non-empty
        expect(G.lastCircle).toEqual(['0', '1']);
        expect(handTiles(G, '0').length).toEqual(6);
    });

    test('unvalidated (tmp) board tiles are returned to the hand', () => {
        const t = baseHands();
        t[R(10, 1)] = boardPos(R(10, 1), 0, 0, true);
        t[R(11, 1)] = boardPos(R(11, 1), 0, 1, true);
        t[R(12, 1)] = boardPos(R(12, 1), 0, 2, true);
        const {client0} = makeClients(makeGame(t, [Bl(9)], [false, false]));
        client0.moves.drawTile();
        const {G} = client0.getState();
        expect(boardTiles(G)).toEqual([]);
        expect(handTiles(G, '0')).toEqual(
            expect.arrayContaining([R(1), R(2), R(3), R(10, 1), R(11, 1), R(12, 1), Bl(9)]));
        expect(handTiles(G, '0').length).toEqual(7);
        expect(G.recentlyDrawnTiles).toEqual([Bl(9)]);
    });
});

describe('endTurn', () => {
    test('valid first move: meld is frozen, firstMoveDone set, turn passes', () => {
        const {client0} = makeClients(makeGame(baseHands(), [Bl(1)], [false, false]));
        client0.moves.moveTiles(0, 0, BOARD_GRID_ID, {id: R(10, 1)}, [R(10, 1), R(11, 1), R(12, 1)]);
        client0.moves.endTurn();
        const {G, ctx} = client0.getState();
        expect(G.firstMoveDone[0]).toBe(true);
        expect(boardTiles(G)).toEqual([
            {id: R(10, 1), row: 0, col: 0, tmp: false},
            {id: R(11, 1), row: 0, col: 1, tmp: false},
            {id: R(12, 1), row: 0, col: 2, tmp: false},
        ]);
        expect(handTiles(G, '0')).toEqual(expect.arrayContaining([R(1), R(2), R(3)]));
        expect(ctx.currentPlayer).toEqual('1');
    });

    test('first move below the 30 score limit rolls back and draws', () => {
        const {client0} = makeClients(makeGame(baseHands(), [Bl(9)], [false, false]));
        client0.moves.moveTiles(0, 0, BOARD_GRID_ID, {id: R(1)}, [R(1), R(2), R(3)]);
        client0.moves.endTurn();
        const {G, ctx} = client0.getState();
        expect(G.firstMoveDone[0]).toBe(false);
        expect(boardTiles(G)).toEqual([]);
        // 6 hand tiles roll back, 1 is drawn
        expect(handTiles(G, '0').length).toEqual(7);
        expect(G.recentlyDrawnTiles).toEqual([Bl(9)]);
        expect(ctx.currentPlayer).toEqual('1');
    });

    test('hand to board is rejected while in the playersJoin phase', () => {
        const spec = {game: makeGame(baseHands(), [Bl(1)], [false, false]), multiplayer: Local()};
        const client0 = Client({...spec, playerID: '0'});
        client0.start();
        client0.moves.moveTiles(0, 0, BOARD_GRID_ID, {id: R(10, 1)}, [R(10, 1), R(11, 1), R(12, 1)]);
        const {G} = client0.getState();
        expect(boardTiles(G)).toEqual([]);
        expect(handTiles(G, '0').length).toEqual(6);
    });
});

describe('undo / redo', () => {
    function setup() {
        const t = {};
        t[R(1)] = handPos(R(1), 0, 0, '0');
        t[R(2)] = handPos(R(2), 0, 1, '0');
        t[R(3)] = handPos(R(3), 0, 2, '0');
        t[R(4)] = handPos(R(4), 0, 0, '1');
        t[R(5)] = handPos(R(5), 0, 1, '1');
        t[R(6)] = handPos(R(6), 0, 2, '1');
        return makeClients(makeGame(t, [], [true, true]));
    }

    test('undo restores the previous hand layout, redo re-applies it', () => {
        const {client0} = setup();
        client0.moves.moveTiles(5, 0, HAND_GRID_ID, {id: R(1)}, [R(1)]);
        expect(client0.getState().G.tilePositions[R(1)]).toMatchObject({row: 0, col: 5});

        client0.moves.undo();
        expect(client0.getState().G.tilePositions[R(1)]).toMatchObject({row: 0, col: 0});
        expect(client0.getState().G.tilePositions[R(2)]).toMatchObject({row: 0, col: 1});

        client0.moves.redo();
        expect(client0.getState().G.tilePositions[R(1)]).toMatchObject({row: 0, col: 5});
    });

    test('undo does not touch the opponent hand', () => {
        const {client0} = setup();
        client0.moves.moveTiles(5, 0, HAND_GRID_ID, {id: R(1)}, [R(1)]);
        client0.moves.undo();
        const {G} = client0.getState();
        expect(G.tilePositions[R(4)]).toMatchObject({playerID: '1', row: 0, col: 0});
        expect(G.tilePositions[R(5)]).toMatchObject({playerID: '1', row: 0, col: 1});
    });
});

describe('inserting into an occupied hand cell shifts the row right (WIP feature)', () => {
    function setup() {
        const t = {};
        t[R(1)] = handPos(R(1), 0, 0, '0');
        t[R(2)] = handPos(R(2), 0, 1, '0');
        t[R(3)] = handPos(R(3), 0, 2, '0');
        t[R(13)] = handPos(R(13), 0, 3, '0');
        t[R(4)] = handPos(R(4), 0, 0, '1');
        t[R(5)] = handPos(R(5), 0, 1, '1');
        t[R(6)] = handPos(R(6), 0, 2, '1');
        return makeClients(makeGame(t, [], [true, true]));
    }

    test('inserting at the start of the row pushes everything right', () => {
        const {client0} = setup();
        client0.moves.moveTiles(0, 0, HAND_GRID_ID, {id: R(13)}, [R(13)]);
        const {G} = client0.getState();
        expect(G.tilePositions[R(13)]).toMatchObject({row: 0, col: 0});
        expect(G.tilePositions[R(1)]).toMatchObject({row: 0, col: 1});
        expect(G.tilePositions[R(2)]).toMatchObject({row: 0, col: 2});
        expect(G.tilePositions[R(3)]).toMatchObject({row: 0, col: 3});
        // the opponent's hand sits in the same cells and must be untouched
        expect(G.tilePositions[R(4)]).toMatchObject({playerID: '1', row: 0, col: 0});
        expect(G.tilePositions[R(5)]).toMatchObject({playerID: '1', row: 0, col: 1});
    });

    test('inserting in the middle pushes only the right part', () => {
        const {client0} = setup();
        client0.moves.moveTiles(1, 0, HAND_GRID_ID, {id: R(13)}, [R(13)]);
        const {G} = client0.getState();
        expect(G.tilePositions[R(1)]).toMatchObject({row: 0, col: 0});
        expect(G.tilePositions[R(13)]).toMatchObject({row: 0, col: 1});
        expect(G.tilePositions[R(2)]).toMatchObject({row: 0, col: 2});
        expect(G.tilePositions[R(3)]).toMatchObject({row: 0, col: 3});
    });

    test('filling a gap does not shift anything', () => {
        const t = {};
        t[R(1)] = handPos(R(1), 0, 0, '0');
        t[R(2)] = handPos(R(2), 0, 1, '0');
        t[R(3)] = handPos(R(3), 0, 2, '0');
        t[R(13)] = handPos(R(13), 0, 4, '0');
        // p1 needs a non-empty hand, otherwise checkGameOver ends the game
        t[R(4)] = handPos(R(4), 0, 0, '1');
        const {client0} = makeClients(makeGame(t, [], [true, true]));
        client0.moves.moveTiles(3, 0, HAND_GRID_ID, {id: R(13)}, [R(13)]);
        const {G} = client0.getState();
        expect(G.tilePositions[R(13)]).toMatchObject({row: 0, col: 3});
        expect(G.tilePositions[R(1)]).toMatchObject({row: 0, col: 0});
    });

    test('inserting into a row whose last column is occupied shifts only the colliding tiles', () => {
        const t = {};
        t[R(1)] = handPos(R(1), 0, 0, '0');
        t[R(2)] = handPos(R(2), 0, 1, '0');
        t[R(3)] = handPos(R(3), 0, 2, '0');
        t[R(9)] = handPos(R(9), 0, HAND_COLS - 1, '0');
        t[R(13)] = handPos(R(13), 1, 0, '0');
        t[R(4)] = handPos(R(4), 0, 0, '1');
        const {client0} = makeClients(makeGame(t, [], [true, true]));
        client0.moves.moveTiles(2, 0, HAND_GRID_ID, {id: R(13)}, [R(13)]);
        const {G} = client0.getState();
        expect(G.tilePositions[R(13)]).toMatchObject({row: 0, col: 2});
        expect(G.tilePositions[R(3)]).toMatchObject({row: 0, col: 3});
        // the tile in the last column stays put
        expect(G.tilePositions[R(9)]).toMatchObject({row: 0, col: HAND_COLS - 1});
        expect(G.tilePositions[R(1)]).toMatchObject({row: 0, col: 0});
        // the opponent's hand sits in the same cells and must be untouched
        expect(G.tilePositions[R(4)]).toMatchObject({playerID: '1', row: 0, col: 0});
    });

    test('dropping a multi-tile selection pushes only the colliding tiles right', () => {
        const t = {};
        t[R(1)] = handPos(R(1), 0, 0, '0');
        t[R(2)] = handPos(R(2), 0, 1, '0');
        t[R(3)] = handPos(R(3), 0, 2, '0');
        t[R(5)] = handPos(R(5), 0, 4, '0');
        t[R(6)] = handPos(R(6), 0, 5, '0');
        t[R(7)] = handPos(R(7), 0, 6, '0');
        t[R(8)] = handPos(R(8), 0, 7, '0');
        // p1 needs a non-empty hand, otherwise checkGameOver ends the game
        t[R(4)] = handPos(R(4), 0, 0, '1');
        const {client0} = makeClients(makeGame(t, [], [true, true]));
        client0.moves.moveTiles(0, 0, HAND_GRID_ID, {id: R(5)}, [R(5), R(6), R(7)]);
        const {G} = client0.getState();
        expect(G.tilePositions[R(5)]).toMatchObject({row: 0, col: 0});
        expect(G.tilePositions[R(6)]).toMatchObject({row: 0, col: 1});
        expect(G.tilePositions[R(7)]).toMatchObject({row: 0, col: 2});
        expect(G.tilePositions[R(1)]).toMatchObject({row: 0, col: 3});
        expect(G.tilePositions[R(2)]).toMatchObject({row: 0, col: 4});
        expect(G.tilePositions[R(3)]).toMatchObject({row: 0, col: 5});
        // R(8) sits in free gap space beyond the pushed tiles and stays put;
        // the gap is where R(7) used to sit
        expect(G.tilePositions[R(8)]).toMatchObject({row: 0, col: 7});
    });

    test('dropping a selection onto its own position is a no-op', () => {
        const t = {};
        t[R(1)] = handPos(R(1), 0, 0, '0');
        t[R(2)] = handPos(R(2), 0, 1, '0');
        t[R(3)] = handPos(R(3), 0, 2, '0');
        t[R(4)] = handPos(R(4), 0, 0, '1');
        const {client0} = makeClients(makeGame(t, [], [true, true]));
        client0.moves.moveTiles(0, 0, HAND_GRID_ID, {id: R(1)}, [R(1), R(2)]);
        const {G} = client0.getState();
        expect(G.tilePositions[R(1)]).toMatchObject({row: 0, col: 0});
        expect(G.tilePositions[R(2)]).toMatchObject({row: 0, col: 1});
        expect(G.tilePositions[R(3)]).toMatchObject({row: 0, col: 2});
    });

    test('inserting into a full row is rejected', () => {
        const t = {};
        for (let col = 0; col < HAND_COLS; col++) {
            const id = R(col % 13 + 1, col % 2);
            t[id] = handPos(id, 0, col, '0');
        }
        t[Bl(13, 0)] = handPos(Bl(13, 0), 1, 0, '1');
        const {client0} = makeClients(makeGame(t, [], [true, true]));
        client0.moves.moveTiles(0, 0, HAND_GRID_ID, {id: Bl(13, 0)}, [Bl(13, 0)]);
        const {G} = client0.getState();
        expect(G.tilePositions[Bl(13, 0)]).toMatchObject({row: 1, col: 0});
    });

    test('inserting into a board meld moves the whole meld even though board tiles have no playerID', () => {
        // Reflow: the blue 1-2-3 run is a protected unit, so the server move must
        // not interleave the red 1 into it (see src/tests/reflow.test.js).
        const boardPos = (tile, row, col) => ({id: tile, row, col, gridId: BOARD_GRID_ID, playerID: null, tmp: false});
        const t = {};
        t[Bl(1)] = boardPos(Bl(1), 0, 0);
        t[Bl(2)] = boardPos(Bl(2), 0, 1);
        t[Bl(3)] = boardPos(Bl(3), 0, 2);
        t[R(1)] = handPos(R(1), 0, 0, '0');
        t[R(4)] = handPos(R(4), 0, 0, '1');
        const {client0} = makeClients(makeGame(t, [], [true, true]));
        client0.moves.moveTiles(1, 0, BOARD_GRID_ID, {id: R(1)}, [R(1)]);
        const {G} = client0.getState();
        expect(G.tilePositions[R(1)]).toMatchObject({row: 0, col: 1, tmp: true});
        expect(G.tilePositions[Bl(1)]).toMatchObject({row: 0, col: 3});
        expect(G.tilePositions[Bl(2)]).toMatchObject({row: 0, col: 4});
        expect(G.tilePositions[Bl(3)]).toMatchObject({row: 0, col: 5});
    });

    test('no-op drop with string ids (as produced by the UI) does not corrupt the row', () => {
        const t = {};
        t[R(1)] = handPos(R(1), 0, 0, '0');
        t[R(2)] = handPos(R(2), 0, 1, '0');
        t[R(3)] = handPos(R(3), 0, 2, '0');
        t[R(4)] = handPos(R(4), 0, 0, '1');
        const {client0} = makeClients(makeGame(t, [], [true, true]));
        // buildGridsFromTilePositions and the selection logic pass string ids
        const s = (n) => String(n);
        client0.moves.moveTiles(0, 0, HAND_GRID_ID, {id: s(R(1))}, [s(R(1)), s(R(2))]);
        const {G} = client0.getState();
        expect(G.tilePositions[R(1)]).toMatchObject({row: 0, col: 0});
        expect(G.tilePositions[R(2)]).toMatchObject({row: 0, col: 1});
        expect(G.tilePositions[R(3)]).toMatchObject({row: 0, col: 2});
    });

    test('inserting into row 0 does not touch row 1', () => {
        const t = {};
        t[R(1)] = handPos(R(1), 0, 0, '0');
        t[R(2)] = handPos(R(2), 0, 1, '0');
        t[R(3)] = handPos(R(3), 1, 0, '0');
        t[R(13)] = handPos(R(13), 1, 1, '0');
        t[R(4)] = handPos(R(4), 1, 2, '1');
        const {client0} = makeClients(makeGame(t, [], [true, true]));
        client0.moves.moveTiles(0, 0, HAND_GRID_ID, {id: R(13)}, [R(13)]);
        const {G} = client0.getState();
        expect(G.tilePositions[R(13)]).toMatchObject({row: 0, col: 0});
        expect(G.tilePositions[R(1)]).toMatchObject({row: 0, col: 1});
        expect(G.tilePositions[R(2)]).toMatchObject({row: 0, col: 2});
        expect(G.tilePositions[R(3)]).toMatchObject({row: 1, col: 0});
    });

    test('drag preview (client) matches the authoritative post-move layout (server)', () => {
        const t = {};
        t[R(1)] = handPos(R(1), 0, 0, '0');
        t[R(2)] = handPos(R(2), 0, 1, '0');
        t[R(3)] = handPos(R(3), 0, 2, '0');
        t[R(9)] = handPos(R(9), 0, HAND_COLS - 1, '0');
        t[R(13)] = handPos(R(13), 1, 0, '0');
        t[R(4)] = handPos(R(4), 0, 0, '1');
        const {client0} = makeClients(makeGame(t, [], [true, true]));
        const {G: G0, ctx} = client0.getState();
        const preview = getPreviewPositions(G0, ctx, '0',
            {col: 2, row: 0, gridId: HAND_GRID_ID, dragId: R(13)}, [R(13)]);
        client0.moves.moveTiles(2, 0, HAND_GRID_ID, {id: R(13)}, [R(13)]);
        const {G} = client0.getState();
        expect(G.tilePositions).toEqual(preview);
    });
});

describe('malformed and unauthorized moves are rejected safely', () => {
    function setup() {
        const t = {};
        t[R(1)] = handPos(R(1), 0, 0, '0');
        t[R(2)] = handPos(R(2), 0, 1, '0');
        t[R(4)] = handPos(R(4), 0, 0, '1');
        t[R(5)] = handPos(R(5), 0, 1, '1');
        return makeClients(makeGame(t, [Bl(1)], [true, true]));
    }

    async function safeMove(fn) {
        try {
            const result = fn();
            if (result && typeof result.then === 'function') await result;
        } catch (e) {
            return e;
        }
        return null;
    }

    test('missing selectedTiles does not throw or corrupt state', async () => {
        const {client0} = setup();
        expect(await safeMove(() => client0.moves.moveTiles(0, 0, HAND_GRID_ID, {id: R(1)}))).toBeNull();
        const {G} = client0.getState();
        expect(G.tilePositions[R(1)]).toMatchObject({row: 0, col: 0});
    });

    test('missing tile id is rejected without corrupting state', async () => {
        const {client0} = setup();
        expect(await safeMove(() => client0.moves.moveTiles(0, 0, HAND_GRID_ID, null))).toBeNull();
        const {G} = client0.getState();
        expect(G.tilePositions[R(1)]).toMatchObject({row: 0, col: 0});
    });

    test("a player cannot move another player's hand tile", () => {
        const {client0} = setup();
        client0.moves.moveTiles(1, 0, HAND_GRID_ID, {id: R(4)}, [R(4)]);
        const {G} = client0.getState();
        expect(G.tilePositions[R(4)]).toMatchObject({playerID: '1', row: 0, col: 0});
        expect(G.tilePositions[R(5)]).toMatchObject({playerID: '1', row: 0, col: 1});
        expect(G.tilePositions[R(1)]).toMatchObject({playerID: '0', row: 0, col: 0});
    });
});

