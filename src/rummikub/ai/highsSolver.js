// Thin wrapper around the HiGHS WebAssembly MILP solver (`highs` npm package).
//
// Uses a static import so the module resolves in Node, Jest (via the CJS build) and
// Vite (via the ESM build + `new URL(..., import.meta.url)` wasm asset). The WASM
// itself is only instantiated on the first solve (Emscripten loads it lazily).

import createHighs from 'highs';

let highsPromise = null;

export function loadHighs() {
    if (!highsPromise) {
        highsPromise = Promise.resolve(createHighs()).catch((e) => {
            highsPromise = null;
            throw e;
        });
    }
    return highsPromise;
}

// Solve a CPLEX LP text model. Returns the HiGHS one-shot result object
// (see highs-js docs: { Status, ObjectiveValue, Columns: { name: { Primal } } }).
export async function solveLp(lpText) {
    const highs = await loadHighs();
    return highs.solve(lpText, {output_flag: false});
}
