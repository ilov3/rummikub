import {buildRemoteDragView} from '../rummikub/presence/remoteDragView.js';
import {BOARD_GRID_ID, HAND_GRID_ID} from '../rummikub/constants.js';

const tilePositions = {
    14: {id: 14, gridId: BOARD_GRID_ID, row: 0, col: 0, playerID: null},
    30: {id: 30, gridId: BOARD_GRID_ID, row: 0, col: 1, playerID: null},
    74: {id: 74, gridId: HAND_GRID_ID, row: 0, col: 0, playerID: '1'},
};

describe('buildRemoteDragView', () => {
    test('merges a remote board patch and ghosts only the dragged tiles', () => {
        const remotes = [{
            playerID: '1',
            updatedAt: 10,
            drag: {
                ids: ['14', '74'],
                patch: {
                    14: {gridId: BOARD_GRID_ID, row: 2, col: 4},
                    30: {gridId: BOARD_GRID_ID, row: 2, col: 5}, // shifted neighbour
                    74: {gridId: BOARD_GRID_ID, row: 2, col: 6},
                },
            },
        }];
        const {positions, ghostIds, shiftedIds} = buildRemoteDragView(tilePositions, remotes);

        expect(positions[14]).toMatchObject({gridId: BOARD_GRID_ID, row: 2, col: 4});
        expect(positions[30]).toMatchObject({row: 2, col: 5});
        expect(positions[74]).toMatchObject({gridId: BOARD_GRID_ID, row: 2, col: 6});
        // Only the tiles the sender is dragging are ghosts; shifted tiles render normally.
        expect([...ghostIds].sort()).toEqual(['14', '74']);
        // The neighbour the sender's reflow moves is highlighted, not ghosted.
        expect([...shiftedIds]).toEqual(['30']);
        // The input is not mutated.
        expect(tilePositions[14]).toMatchObject({row: 0, col: 0});
    });

    test('ignores hand-grid placements (a rack stays private)', () => {
        const remotes = [{
            playerID: '1',
            updatedAt: 10,
            drag: {ids: ['74'], patch: {74: {gridId: HAND_GRID_ID, row: 1, col: 3}}},
        }];
        const {positions, ghostIds, shiftedIds} = buildRemoteDragView(tilePositions, remotes);
        expect(positions[74]).toMatchObject({gridId: HAND_GRID_ID, row: 0, col: 0});
        expect([...ghostIds]).toEqual([]);
        expect([...shiftedIds]).toEqual([]);
    });

    test('never conjures tiles that do not exist locally', () => {
        const remotes = [{
            playerID: '1',
            updatedAt: 10,
            drag: {ids: ['999'], patch: {999: {gridId: BOARD_GRID_ID, row: 3, col: 3}}},
        }];
        const {positions, ghostIds, shiftedIds} = buildRemoteDragView(tilePositions, remotes);
        expect(positions[999]).toBeUndefined();
        expect(ghostIds.size).toBe(0);
        expect(shiftedIds.size).toBe(0);
    });

    test('applies several remotes in updatedAt order and skips empty ones', () => {
        const remotes = [
            {playerID: '1', updatedAt: 20, drag: {ids: ['14'], patch: {14: {gridId: BOARD_GRID_ID, row: 1, col: 1}}}},
            {playerID: '2', updatedAt: 10, drag: {ids: ['30'], patch: {30: {gridId: BOARD_GRID_ID, row: 0, col: 3}}}},
            {playerID: '3', updatedAt: 5, drag: null},
        ];
        const {positions, ghostIds, shiftedIds} = buildRemoteDragView(tilePositions, remotes);
        expect(positions[14]).toMatchObject({row: 1, col: 1});
        expect(positions[30]).toMatchObject({row: 0, col: 3});
        expect([...ghostIds].sort()).toEqual(['14', '30']);
        expect(shiftedIds.size).toBe(0);
    });

    test('handles no remotes by returning the positions untouched', () => {
        const {positions, ghostIds, shiftedIds} = buildRemoteDragView(tilePositions, []);
        expect(positions).toEqual(tilePositions);
        expect(ghostIds.size).toBe(0);
        expect(shiftedIds.size).toBe(0);
    });
});
