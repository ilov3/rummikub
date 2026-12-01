import {pushTilesToGrid} from '../rummikub/orderTiles.js';
import {buildTileObj} from '../rummikub/util.js';
import {COLOR, HAND_GRID_ID} from '../rummikub/constants.js';

const R = (v, variant = 0) => buildTileObj(v, COLOR.red, variant);

const FLAGS = {gridId: HAND_GRID_ID, playerID: '0'};
const ctx = {};

function makeG(preexisting = []) {
    const tilePositions = {};
    for (const pos of preexisting) tilePositions[pos.id] = pos;
    return {tilePositions};
}

function handPos(tile, row, col, playerID = '0') {
    return {id: tile, row, col, gridId: HAND_GRID_ID, playerID};
}

describe('pushTilesToGrid', () => {
    test('fills empty slots row by row starting at (0,0)', () => {
        const G = makeG();
        pushTilesToGrid([R(1), R(2), R(3), R(4)], 2, 3, G, FLAGS, ctx);
        expect(G.tilePositions[R(1)]).toMatchObject({row: 0, col: 0, ...FLAGS});
        expect(G.tilePositions[R(2)]).toMatchObject({row: 0, col: 1});
        expect(G.tilePositions[R(3)]).toMatchObject({row: 0, col: 2});
        expect(G.tilePositions[R(4)]).toMatchObject({row: 1, col: 0});
    });

    test('occupied slots of the same player are skipped', () => {
        const G = makeG([handPos(R(9), 0, 0)]);
        pushTilesToGrid([R(1)], 2, 3, G, FLAGS, ctx);
        expect(G.tilePositions[R(1)]).toMatchObject({row: 0, col: 1});
        expect(G.tilePositions[R(9)]).toMatchObject({row: 0, col: 0});
    });

    test('another players tile does not block a slot', () => {
        const G = makeG([handPos(R(9), 0, 0, '1')]);
        pushTilesToGrid([R(1)], 2, 3, G, FLAGS, ctx);
        expect(G.tilePositions[R(1)]).toMatchObject({row: 0, col: 0});
    });

    test('a tile from another grid does not block a slot', () => {
        const G = makeG([{id: R(9), row: 0, col: 0, gridId: 'b', playerID: null}]);
        pushTilesToGrid([R(1)], 2, 3, G, FLAGS, ctx);
        expect(G.tilePositions[R(1)]).toMatchObject({row: 0, col: 0});
    });

    test('override places tiles even on occupied slots', () => {
        const G = makeG([handPos(R(9), 0, 0)]);
        pushTilesToGrid([R(1)], 2, 3, G, FLAGS, ctx, true);
        expect(G.tilePositions[R(1)]).toMatchObject({row: 0, col: 0});
    });

    test('excess tiles are dropped when the grid is full', () => {
        const G = makeG();
        const tiles = [R(1), R(2), R(3), R(4), R(5)];
        pushTilesToGrid(tiles, 2, 2, G, FLAGS, ctx);
        expect(Object.keys(G.tilePositions).length).toEqual(4);
        expect(G.tilePositions[R(5)]).toBeUndefined();
    });

    test('an empty tile list changes nothing', () => {
        const G = makeG();
        pushTilesToGrid([], 2, 3, G, FLAGS, ctx);
        expect(Object.keys(G.tilePositions).length).toEqual(0);
    });
});
