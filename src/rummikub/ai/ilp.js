import {NUMBERS, JOKER_TYPE, REPEATS} from "./candidateSets.js";

const TYPE_COUNT = JOKER_TYPE + 1; // 53

// A CPLEX LP term: {c: coefficient (nonzero integer), n: variable name}.
function termStr({c, n}, first) {
    const sign = c < 0 ? '-' : '+';
    const abs = Math.abs(c);
    const coeff = abs === 1 ? '' : `${abs} `;
    if (first) {
        return c < 0 ? `-${coeff}${n}` : `${coeff}${n}`;
    }
    return `${sign} ${coeff}${n}`;
}

function expr(terms) {
    if (terms.length === 0) return '0';
    return terms.map((t, i) => termStr(t, i === 0)).join(' ');
}

// Build the CPLEX LP text for the Rummikub set-cover problem.
//
//   table : array[53] of counts of each tile type on the board.
//   rack  : array[53] of counts of each tile type in the player's hand.
//   candidates : array of {types: number[] (ordered type indices), value: number}.
//   opts  : { mode: 'tile'|'value'|'initial', minInitialValue: number }.
//
// Returns the LP text string.
export function buildLp(table, rack, candidates, opts) {
    const n = candidates.length;
    const initial = opts.mode === 'initial';

    // Inverse index: for each tile type, the [(setIndex, coefficient), ...] entries.
    const byType = new Map();
    candidates.forEach((c, i) => {
        const counts = new Map();
        for (const t of c.types) counts.set(t, (counts.get(t) || 0) + 1);
        for (const [t, cnt] of counts) {
            if (!byType.has(t)) byType.set(t, []);
            byType.get(t).push([i, cnt]);
        }
    });

    const lines = [];

    // Objective. BIG keeps the hand-tile (or value) term strictly dominant, so the
    // secondary "reuse" rewards below only break ties and never change how many tiles
    // are played.
    const BIG = 1000;
    const obj = [];
    if (opts.mode === 'value') {
        for (let t = 0; t < TYPE_COUNT; t++) {
            const v = t === JOKER_TYPE ? 0 : (t % NUMBERS) + 1;
            if (v > 0) obj.push({c: BIG * v, n: `y_${t}`});
        }
    } else {
        for (let t = 0; t < TYPE_COUNT; t++) {
            if (initial && t === JOKER_TYPE) continue; // opening meld disregards jokers
            obj.push({c: BIG, n: `y_${t}`});
        }
    }
    // Secondary: prefer candidate melds that already lie on the board (opts.reuse[i]).
    // Among equal tile-count solutions this keeps the board layout stable instead of
    // scattering every meld into a fresh partition.
    if (opts.reuse) {
        for (let i = 0; i < n; i++) {
            if (opts.reuse[i]) obj.push({c: opts.reuse[i], n: `x_${i}`});
        }
    }
    lines.push('Maximize');
    lines.push(` obj: ${expr(obj)}`);

    lines.push('Subject To');

    // Coverage: selected sets must equal table + moved tiles, per type.
    for (let t = 0; t < TYPE_COUNT; t++) {
        const terms = [];
        for (const [i, cnt] of (byType.get(t) || [])) {
            terms.push({c: cnt, n: `x_${i}`});
        }
        terms.push({c: -1, n: `y_${t}`});
        const rhs = initial ? 0 : (table[t] || 0);
        lines.push(` c_${t}: ${expr(terms)} = ${rhs}`);
    }

    // Opening meld minimum score.
    if (initial) {
        const terms = [];
        candidates.forEach((c, i) => {
            if (c.value > 0) terms.push({c: c.value, n: `x_${i}`});
        });
        lines.push(` init: ${expr(terms)} >= ${opts.minInitialValue}`);
    }

    // Bounds.
    lines.push('Bounds');
    for (let i = 0; i < n; i++) lines.push(` 0 <= x_${i} <= ${REPEATS}`);
    for (let t = 0; t < TYPE_COUNT; t++) lines.push(` 0 <= y_${t} <= ${rack[t] || 0}`);

    // Integrality.
    lines.push('General');
    const names = [];
    for (let i = 0; i < n; i++) names.push(`x_${i}`);
    for (let t = 0; t < TYPE_COUNT; t++) names.push(`y_${t}`);
    lines.push(` ${names.join(' ')}`);

    lines.push('End');
    return lines.join('\n');
}

// Parse a HiGHS one-shot result into {selectedSets, movedTypes}.
//   selectedSets: candidate objects (repeated `x_i` times).
//   movedTypes : type indices of tiles moved from the rack (repeated `y_t` times).
// Returns null when the solve was not optimal (infeasible / error).
export function parseSolution(result, candidates, opts) {
    if (!result || result.Status !== 'Optimal') return null;
    const selectedSets = [];
    candidates.forEach((c, i) => {
        const col = result.Columns[`x_${i}`];
        const v = col ? Math.round(col.Primal) : 0;
        for (let k = 0; k < v; k++) selectedSets.push(c);
    });
    const movedTypes = [];
    for (let t = 0; t < TYPE_COUNT; t++) {
        const col = result.Columns[`y_${t}`];
        const v = col ? Math.round(col.Primal) : 0;
        for (let k = 0; k < v; k++) movedTypes.push(t);
    }
    return {selectedSets, movedTypes};
}
