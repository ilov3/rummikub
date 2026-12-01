// Regression: the UI passes string tile ids in selectedTiles (grid arrays
// hold strings from `for..in` over tilePositions), while tilePositions keys
// are also strings. Membership checks must be type-tolerant or no-op drops
// corrupt the row.
import {Client} from 'boardgame.io/client';
import {Local} from 'boardgame.io/multiplayer';
import {Rummikub} from '../rummikub/Game.js';
import {buildTileObj} from '../rummikub/util.js';
import {COLOR, HAND_GRID_ID} from '../rummikub/constants.js';

const R = (v, variant = 0) => buildTileObj(v, COLOR.red, variant);

function handPos(tile, row, col, playerID) {
    return {id: tile, row, col, gridId: HAND_GRID_ID, playerID};
}

function makeGame(tilePositions) {
    return {
        ...Rummikub,
        setup: function () {
            return {
                timePerTurn: 60000,
                tilesPool: [],
                tilePositions,
                prevTilePositions: tilePositions,
                firstMoveDone: [true, true],
                gameStateStack: [],
                redoMoveStack: [],
                lastCircle: [],
                recentlyDrawnTiles: [],
            };
        },
    };
}

test('no-op drop of a string-id selection does not corrupt the row (UI type)', () => {
    const t = {};
    t[R(1)] = handPos(R(1), 0, 0, '0');
    t[R(2)] = handPos(R(2), 0, 1, '0');
    t[R(3)] = handPos(R(3), 0, 2, '0');
    t[R(4)] = handPos(R(4), 0, 0, '1');
    const game = makeGame(t);
    const client0 = Client({game, multiplayer: Local(), playerID: '0'});
    client0.start();
    client0.events.endPhase();

    // UI-style: string ids, as produced by buildGridsFromTilePositions
    const s = (n) => String(n);
    client0.moves.moveTiles(0, 0, HAND_GRID_ID, {id: s(R(1))}, [s(R(1)), s(R(2))]);
    const {G} = client0.getState();
    expect(G.tilePositions[R(1)]).toMatchObject({row: 0, col: 0});
    expect(G.tilePositions[R(2)]).toMatchObject({row: 0, col: 1});
    expect(G.tilePositions[R(3)]).toMatchObject({row: 0, col: 2});
});
