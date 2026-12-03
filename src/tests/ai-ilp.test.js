import {buildLp, parseSolution} from '../rummikub/ai/ilp.js';
import {typeIndex} from '../rummikub/ai/candidateSets.js';

const empty = () => new Array(53).fill(0);

describe('buildLp', () => {
    test('produces a well-formed maximize MIP', () => {
        const cands = [{types: [typeIndex(0, 1), typeIndex(0, 2), typeIndex(0, 3)], value: 6}];
        const table = empty();
        const rack = empty();
        rack[typeIndex(0, 1)] = rack[typeIndex(0, 2)] = rack[typeIndex(0, 3)] = 1;
        const lp = buildLp(table, rack, cands, {mode: 'tile'});
        expect(lp).toContain('Maximize');
        expect(lp).toContain('Subject To');
        expect(lp).toContain('Bounds');
        expect(lp).toContain('General');
        expect(lp).toContain('End');
        // coverage of red-1 (type 0): x_0 - y_0 = 0
        expect(lp).toContain('c_0: x_0 - y_0 = 0');
        // bound for the y variable follows the rack count
        expect(lp).toContain('0 <= y_0 <= 1');
    });

    test('initial mode ignores the table and adds a minimum-score constraint', () => {
        const cands = [{types: [typeIndex(0, 10), typeIndex(0, 11), typeIndex(0, 12)], value: 33}];
        const table = empty();
        table[typeIndex(0, 5)] = 1; // a board tile the solver must ignore on first move
        const rack = empty();
        rack[typeIndex(0, 10)] = rack[typeIndex(0, 11)] = rack[typeIndex(0, 12)] = 1;
        const lp = buildLp(table, rack, cands, {mode: 'initial', minInitialValue: 30});
        expect(lp).toContain('init: 33 x_0 >= 30');
        // the ignored board tile's coverage RHS is 0 (type 5 is index 4)
        expect(lp).toContain('c_4: -y_4 = 0');
    });
});

describe('parseSolution', () => {
    test('extracts selected sets and moved tiles', () => {
        const cands = [{types: [1, 2, 3], value: 6}, {types: [4, 5, 6], value: 15}];
        const result = {
            Status: 'Optimal',
            ObjectiveValue: 3,
            Columns: {
                x_0: {Primal: 1}, x_1: {Primal: 0},
                y_1: {Primal: 1}, y_2: {Primal: 1}, y_3: {Primal: 1},
            },
        };
        const sol = parseSolution(result, cands, {mode: 'tile'});
        expect(sol.selectedSets).toEqual([cands[0]]);
        expect(sol.movedTypes).toEqual([1, 2, 3]);
    });

    test('honours a set selected twice (repeats)', () => {
        const cands = [{types: [1, 2, 3], value: 6}];
        const result = {Status: 'Optimal', Columns: {x_0: {Primal: 2}}};
        const sol = parseSolution(result, cands, {mode: 'tile'});
        expect(sol.selectedSets).toEqual([cands[0], cands[0]]);
    });

    test('returns null when the solve is not optimal', () => {
        expect(parseSolution({Status: 'Infeasible'}, [], {mode: 'tile'})).toBeNull();
    });
});
