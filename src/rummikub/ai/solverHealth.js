import {solveLp} from './highsSolver.js';

// Liveness probe for the ILP solver.
//
// The solver is HiGHS compiled to WebAssembly and it is loaded lazily by the bot.
// Deployment can break it in ways that are invisible until the bot's first turn — most
// notably a dev server that pre-bundles `highs` without copying `highs.wasm` (see
// vite.config.js), where the wasm URL resolves to index.html and every solve throws
// `WebAssembly.instantiate(): expected magic word`. This probe solves a trivial model
// so the UI can tell the player the AI is unavailable *before* they start a game,
// instead of letting the bot draw every turn.
//
// The result is cached for the session: success is stable, and a failed wasm load is
// not worth re-fetching on every render. `resetSolverCheck` exists for tests.

// Trivial bounded integer program: maximize x subject to x <= 3. A working solver
// returns Status "Optimal" with objective 3.
const PROBE_LP = [
    'Maximize',
    ' obj: x',
    'Subject To',
    ' c1: x <= 3',
    'Bounds',
    ' x >= 0',
    'General',
    ' x',
    'End',
].join('\n');
const PROBE_ANSWER = 3;

let probe = null;

function messageOf(e) {
    if (!e) return 'unknown error';
    return String((e && e.message) || e);
}

// Resolve to {ok: true} when the solver can run a model end to end, or
// {ok: false, error} with a readable reason when it cannot. `solve` is injectable so
// tests can simulate a broken solver without a browser.
export function checkSolver(solve = solveLp) {
    if (!probe) {
        probe = Promise.resolve()
            .then(() => solve(PROBE_LP))
            .then((result) => {
                if (!result || result.Status !== 'Optimal') {
                    throw new Error(`unexpected solver status: ${result && result.Status}`);
                }
                if (Math.round(result.ObjectiveValue) !== PROBE_ANSWER) {
                    throw new Error(`unexpected solver answer: ${result.ObjectiveValue}`);
                }
                return {ok: true};
            })
            .catch((e) => {
                // Worth surfacing once: it means the AI cannot play at all, and the
                // trace is what identifies a broken wasm asset.
                console.error('AI: solver availability probe failed', messageOf(e));
                return {ok: false, error: messageOf(e)};
            });
    }
    return probe;
}

// Forget the cached probe (tests, or a manual retry after a transient failure).
export function resetSolverCheck() {
    probe = null;
}
