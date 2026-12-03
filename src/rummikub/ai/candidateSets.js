import {buildTileObj, RedJoker, isJoker, getTileValue, getTileColor, isSequenceValid, countSeqScore} from "../util.js";

// Tile-type model shared by the ILP solver and the layout realizer.
//
// A "tile type" is what the MILP reasons about: colour × value identity (the two
// physical variants of a number tile are interchangeable), plus a single joker type
// (both joker tiles are interchangeable). Type indices:
//   number tile (colour c, value v) -> c * NUMBERS + (v - 1)   (0 .. 51)
//   joker                         -> JOKER_TYPE                (52)

export const NUMBERS = 13;
export const COLOURS = 4;
export const JOKERS = 2;
export const REPEATS = 2;
export const MIN_LEN = 3;
export const MAX_RUN_LEN = 2 * MIN_LEN - 1; // 5 (longer runs split into valid sub-runs)
export const JOKER_TYPE = NUMBERS * COLOURS; // 52

export function typeIndex(colour, value) {
    return colour * NUMBERS + (value - 1);
}

export function colourOfType(t) {
    return Math.floor(t / NUMBERS);
}

export function valueOfType(t) {
    return (t % NUMBERS) + 1;
}

// JS tile id -> type index (the identity colour bijection is fine: colours are opaque).
export function jsTileType(tile) {
    if (isJoker(tile)) return JOKER_TYPE;
    return typeIndex(getTileColor(tile), getTileValue(tile));
}

// Representative JS tile id for a type, used only to run the game's own validator.
function repId(type) {
    if (type === JOKER_TYPE) return RedJoker;
    return buildTileObj(valueOfType(type), colourOfType(type), 0);
}

// Canonical key of a type multiset (order-insensitive) for deduplication.
export function typeKey(types) {
    return [...types].sort((a, b) => a - b).join(',');
}

// All k-element subsets of arr, as arrays (in the caller's iteration order).
function combinations(arr, k) {
    const result = [];
    function rec(start, cur) {
        if (cur.length === k) { result.push(cur.slice()); return; }
        for (let i = start; i < arr.length; i++) {
            cur.push(arr[i]);
            rec(i + 1, cur);
            cur.pop();
        }
    }
    rec(0, []);
    return result;
}

// Validate an ordered token list against the game's own rules. Returns the sequence
// score (>0) when valid, else null. Never throws (the joker-freeze code has sharp edges).
function validate(tokens) {
    try {
        return isSequenceValid(tokens) ? countSeqScore(tokens) : null;
    } catch (e) {
        return null;
    }
}

let CACHE = null;

// Enumerate every candidate meld once and cache it. Each candidate is
//   { types: number[] (type indices in valid order), value: number (countSeqScore) }.
// Completeness: normal runs (len 3..5), wrap runs [s..13,1] (s in 1..12), groups
// (len 3..4), all with 0/1/2 jokers substituted, filtered through isSequenceValid.
export function enumerateAllCandidateSets() {
    if (CACHE) return CACHE;
    // Validation runs the game's own `countSeqScore`, which logs per-tile debug lines
    // (and is recursive on joker layouts). Silence it for the one-time enumeration.
    const savedDebug = console.debug;
    console.debug = () => {};
    try {
        return enumerateUncached();
    } finally {
        console.debug = savedDebug;
    }
}

function enumerateUncached() {
    const seen = new Set();
    const out = [];
    const add = (types, tokens) => {
        const key = typeKey(types);
        if (seen.has(key)) return;
        const value = validate(tokens);
        if (value === null) return;
        seen.add(key);
        out.push({types, value});
    };

    // Runs (normal + wrap) per colour.
    for (let c = 0; c < COLOURS; c++) {
        const spans = [];
        for (let s = 1; s <= NUMBERS; s++) {
            for (let L = MIN_LEN; L <= MAX_RUN_LEN && s + L - 1 <= NUMBERS; L++) {
                const span = [];
                for (let v = s; v <= s + L - 1; v++) span.push(typeIndex(c, v));
                spans.push(span);
            }
        }
        for (let s = 1; s <= 12; s++) {
            const span = [];
            for (let v = s; v <= NUMBERS; v++) span.push(typeIndex(c, v));
            span.push(typeIndex(c, 1)); // wrap: "1" placed after "13"
            spans.push(span);
        }

        for (const span of spans) {
            add(span, span.map(repId)); // no joker
            for (let p = 0; p < span.length; p++) {
                const t1 = span.slice(); t1[p] = JOKER_TYPE;
                add(t1, t1.map(repId));
            }
            for (let p = 0; p < span.length; p++) {
                for (let q = p + 1; q < span.length; q++) {
                    const t2 = span.slice(); t2[p] = JOKER_TYPE; t2[q] = JOKER_TYPE;
                    add(t2, t2.map(repId));
                }
            }
        }
    }

    // Groups (sets) per value.
    const allColours = [0, 1, 2, 3];
    for (let v = 1; v <= NUMBERS; v++) {
        for (let size = MIN_LEN; size <= 4; size++) {
            for (let realCount = 1; realCount <= size; realCount++) {
                const need = size - realCount;
                if (need > JOKERS) continue;
                for (const subset of combinations(allColours, realCount)) {
                    subset.sort((a, b) => a - b);
                    const types = subset.map((c) => typeIndex(c, v));
                    const tokens = types.map(repId);
                    for (let j = 0; j < need; j++) { types.push(JOKER_TYPE); tokens.push(RedJoker); }
                    add(types, tokens);
                }
            }
        }
    }

    CACHE = out;
    return out;
}