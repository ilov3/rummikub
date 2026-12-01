import {handleTileSelection, handleLongPress} from '../rummikub/boardUtil.js';
import {buildTileObj} from '../rummikub/util.js';
import {COLOR, HAND_GRID_ID} from '../rummikub/constants.js';

const R = (v, variant = 0) => buildTileObj(v, COLOR.red, variant);

function makeG(entries) {
    const tilePositions = {};
    for (const pos of entries) tilePositions[pos.id] = pos;
    return {tilePositions};
}

function handPos(tile, row, col, playerID = '0') {
    return {id: tile, row, col, gridId: HAND_GRID_ID, playerID};
}

// Minimal stand-in for the React state pair (state, setState)
function makeStore(initial) {
    let state = initial;
    const setState = (arg) => {
        state = typeof arg === 'function' ? arg(state) : arg;
    };
    return {state: () => state, setState};
}

describe('handleTileSelection', () => {
    const G = makeG([
        handPos(R(1), 0, 0),
        handPos(R(2), 0, 1),
        handPos(R(3), 0, 2),
        handPos(R(4), 0, 4),
        handPos(R(5), 1, 0),
        handPos(R(6), 2, 0),
        handPos(R(9), 1, 1),
        handPos(R(7), 0, 0, '1'),
        {id: R(8), row: 0, col: 0, gridId: 'b', playerID: null},
    ]);
    const emptyState = () => ({selectedTiles: [], lastSelectedTileId: null});

    test('plain click selects a single tile', () => {
        const store = makeStore(emptyState());
        handleTileSelection(G, store.state(), store.setState, '0', R(1), false, false);
        expect(store.state()).toEqual({selectedTiles: [R(1)], lastSelectedTileId: R(1)});
    });

    test('ctrl click adds and removes tiles', () => {
        const store = makeStore(emptyState());
        handleTileSelection(G, store.state(), store.setState, '0', R(1), false, false);
        handleTileSelection(G, store.state(), store.setState, '0', R(2), false, true);
        expect(store.state().selectedTiles).toEqual([R(1), R(2)]);
        handleTileSelection(G, store.state(), store.setState, '0', R(2), false, true);
        expect(store.state().selectedTiles).toEqual([R(1)]);
    });

    test('shift click selects the row range between two tiles', () => {
        const store = makeStore(emptyState());
        handleTileSelection(G, store.state(), store.setState, '0', R(1), false, false);
        handleTileSelection(G, store.state(), store.setState, '0', R(3), true, false);
        expect(store.state().selectedTiles).toEqual([String(R(1)), String(R(2)), String(R(3))]);
        expect(store.state().lastSelectedTileId).toBeNull();
    });

    test('shift click row range keeps tiles across empty columns', () => {
        const store = makeStore(emptyState());
        handleTileSelection(G, store.state(), store.setState, '0', R(1), false, false);
        handleTileSelection(G, store.state(), store.setState, '0', R(4), true, false);
        // R(4) is at col 4, R(1) at col 0: everything between, gaps included, is selected
        expect(store.state().selectedTiles).toEqual([String(R(1)), String(R(2)), String(R(3)), String(R(4))]);
    });

    test('shift click selects the column range between two tiles', () => {
        const store = makeStore(emptyState());
        handleTileSelection(G, store.state(), store.setState, '0', R(1), false, false);
        handleTileSelection(G, store.state(), store.setState, '0', R(6), true, false);
        expect(store.state().selectedTiles).toEqual([String(R(1)), String(R(5)), String(R(6))]);
    });

    test('shift click on a diagonal is cancelled', () => {
        const store = makeStore(emptyState());
        handleTileSelection(G, store.state(), store.setState, '0', R(1), false, false);
        const before = store.state();
        handleTileSelection(G, before, store.setState, '0', R(9), true, false);
        expect(store.state()).toEqual(before);
    });

    test('shift click across grids is cancelled', () => {
        const store = makeStore(emptyState());
        handleTileSelection(G, store.state(), store.setState, '0', R(1), false, false);
        const before = store.state();
        handleTileSelection(G, before, store.setState, '0', R(8), true, false);
        expect(store.state()).toEqual(before);
    });
});

describe('handleLongPress', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    test('auto-selects a valid run until the row ends', () => {
        const G = makeG([
            handPos(R(1), 0, 0),
            handPos(R(2), 0, 1),
            handPos(R(3), 0, 2),
            handPos(R(4), 0, 3),
        ]);
        const store = makeStore({selectedTiles: []});
        const longPressTimeoutId = {current: null};
        handleLongPress(G, '0', store.setState, longPressTimeoutId, R(1));
        expect(store.state().selectedTiles).toEqual([R(1)]);
        jest.advanceTimersByTime(200);
        // the pressed tile is numeric, tiles found via Object.entries are string ids
        expect(store.state().selectedTiles).toEqual([R(1), String(R(2))]);
        jest.advanceTimersByTime(200);
        expect(store.state().selectedTiles).toEqual([R(1), String(R(2)), String(R(3))]);
        jest.advanceTimersByTime(200);
        expect(store.state().selectedTiles).toEqual([R(1), String(R(2)), String(R(3)), String(R(4))]);
        // no more tiles: further time does not change the selection
        jest.advanceTimersByTime(1000);
        expect(store.state().selectedTiles).toEqual([R(1), String(R(2)), String(R(3)), String(R(4))]);
    });

    test('stops before an invalid sequence', () => {
        const G = makeG([
            handPos(R(1), 0, 0),
            handPos(R(2), 0, 1),
            handPos(R(4), 0, 2),
        ]);
        const store = makeStore({selectedTiles: []});
        const longPressTimeoutId = {current: null};
        handleLongPress(G, '0', store.setState, longPressTimeoutId, R(1));
        jest.advanceTimersByTime(200);
        expect(store.state().selectedTiles).toEqual([R(1), String(R(2))]);
        jest.advanceTimersByTime(200);
        // 1,2,4 is not a run: R(4) is rejected
        expect(store.state().selectedTiles).toEqual([R(1), String(R(2))]);
        jest.advanceTimersByTime(1000);
        expect(store.state().selectedTiles).toEqual([R(1), String(R(2))]);
    });

    test('stops at a gap in the row', () => {
        const G = makeG([
            handPos(R(1), 0, 0),
            handPos(R(2), 0, 1),
            handPos(R(3), 0, 3),
        ]);
        const store = makeStore({selectedTiles: []});
        const longPressTimeoutId = {current: null};
        handleLongPress(G, '0', store.setState, longPressTimeoutId, R(1));
        jest.advanceTimersByTime(200);
        expect(store.state().selectedTiles).toEqual([R(1), String(R(2))]);
        // R(3) is at col 3, after a gap: not reachable
        jest.advanceTimersByTime(1000);
        expect(store.state().selectedTiles).toEqual([R(1), String(R(2))]);
    });
});
