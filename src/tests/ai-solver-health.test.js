import {checkSolver, resetSolverCheck} from '../rummikub/ai/solverHealth.js';

jest.setTimeout(30000);

describe('checkSolver', () => {
    beforeEach(() => resetSolverCheck());

    test('reports ok with the real HiGHS solver', async () => {
        const result = await checkSolver();
        expect(result).toEqual({ok: true});
    });

    test('reports the reason when the solver throws (e.g. wasm not served)', async () => {
        const result = await checkSolver(async () => {
            throw new Error('WebAssembly.instantiate(): expected magic word 00 61 73 6d');
        });
        expect(result.ok).toBe(false);
        expect(result.error).toContain('expected magic word');
    });

    test('reports failure when the solver answers with a non-optimal status', async () => {
        const result = await checkSolver(async () => ({Status: 'Infeasible'}));
        expect(result.ok).toBe(false);
        expect(result.error).toContain('Infeasible');
    });

    test('reports failure when the solver answers a different problem', async () => {
        const result = await checkSolver(async () => ({Status: 'Optimal', ObjectiveValue: 7}));
        expect(result.ok).toBe(false);
        expect(result.error).toContain('unexpected solver answer');
    });

    test('probes only once (the result is cached for the session)', async () => {
        const solve = jest.fn(async () => ({Status: 'Optimal', ObjectiveValue: 3}));
        const first = await checkSolver(solve);
        const second = await checkSolver(solve);
        expect(first).toEqual({ok: true});
        expect(second).toBe(first);
        expect(solve).toHaveBeenCalledTimes(1);
    });
});
