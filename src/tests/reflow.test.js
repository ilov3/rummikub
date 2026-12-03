import {computeMoveResult} from '../rummikub/moves.js';
import {getPreviewPlan} from '../rummikub/boardUtil.js';
import {extractUnits} from '../rummikub/reflow.js';
import {buildTileObj, isSequenceValid} from '../rummikub/util.js';
import {
    BOARD_COLS,
    BOARD_GRID_ID,
    COLOR,
    HAND_GRID_ID,
} from '../rummikub/constants.js';

const R = (v, variant = 0) => buildTileObj(v, COLOR.red, variant);
const B = (v, color, variant = 0) => buildTileObj(v, color, variant);
const Blue = (v, variant = 0) => buildTileObj(v, COLOR.blue, variant);

const ctx = {currentPlayer: '0', phase: 'play'};

const boardPos = (tile, row, col, tmp = false) => ({id: tile, row, col, gridId: BOARD_GRID_ID, playerID: null, tmp});
const handPos = (tile, row, col, playerID = '0', tmp = false) => ({id: tile, row, col, gridId: HAND_GRID_ID, playerID, tmp});

function makeG(entries) {
    const tilePositions = {};
    for (const pos of entries) tilePositions[pos.id] = pos;
    return {tilePositions};
}

function deepFreeze(obj) {
    for (const value of Object.values(obj)) {
        if (value && typeof value === 'object') deepFreeze(value);
    }
    return Object.freeze(obj);
}

function applyPatch(tilePositions, patch) {
    const merged = {...tilePositions};
    for (const [id, pos] of Object.entries(patch)) merged[id] = pos;
    return merged;
}

// Every valid contiguous span of the merged board must still be intact: the tiles
// of `unitIds` must form one contiguous span (in order) and, when it grew, the
// whole span must be a valid sequence.
function expectUnitIntact(tilePositions, unitIds, row) {
    const byCol = [];
    for (const [id, pos] of Object.entries(tilePositions)) {
        if (!pos || pos.gridId !== BOARD_GRID_ID || pos.row !== row) continue;
        byCol[pos.col] = String(id);
    }
    const cols = unitIds.map((id) => byCol.indexOf(String(id)));
    expect(cols.some((c) => c < 0)).toBe(false);
    for (let i = 1; i < cols.length; i++) expect(cols[i]).toBe(cols[i - 1] + 1);
    let lo = cols[0];
    while (lo > 0 && byCol[lo - 1] != null) lo--;
    let hi = cols[cols.length - 1];
    while (hi < BOARD_COLS - 1 && byCol[hi + 1] != null) hi++;
    const span = byCol.slice(lo, hi + 1).filter(Boolean);
    if (span.length > unitIds.length) expect(isSequenceValid(span)).toBe(true);
}

describe('extractUnits', () => {
    test('groups contiguous tiles into maximal spans, left to right', () => {
        const row = Array(BOARD_COLS).fill(null);
        row[0] = 'a';
        row[1] = 'b';
        row[4] = 'c';
        row[6] = 'd';
        row[7] = 'e';
        row[8] = 'f';
        const cells = [row];
        expect(extractUnits(cells, 0)).toEqual([
            {ids: ['a', 'b'], start: 0, end: 1},
            {ids: ['c'], start: 4, end: 4},
            {ids: ['d', 'e', 'f'], start: 6, end: 8},
        ]);
    });

    test('an empty row has no units', () => {
        expect(extractUnits([Array(BOARD_COLS).fill(null)], 0)).toEqual([]);
    });
});

describe('reflow: protected melds stay intact', () => {
    test('drops in free board space keep the exact legacy patch', () => {
        const unit = [Blue(5), Blue(6), Blue(7)];
        const G = makeG([
            boardPos(unit[0], 0, 5),
            boardPos(unit[1], 0, 6),
            boardPos(unit[2], 0, 7),
            handPos(Blue(4), 0, 0),
        ]);
        const patch = computeMoveResult(G, ctx, '0', Blue(4), 10, 0, BOARD_GRID_ID, [Blue(4)]);
        // legacy: no tile at/after col 10 -> only the dropped tile moves
        expect(patch).toEqual({
            [String(Blue(4))]: {id: Blue(4), row: 0, col: 10, gridId: BOARD_GRID_ID, tmp: true, playerID: null},
        });
    });

    test('dropping a tile that legally extends a run merges it at the drop', () => {
        const unit = [Blue(5), Blue(6), Blue(7)];
        const G = makeG([
            boardPos(unit[0], 0, 5),
            boardPos(unit[1], 0, 6),
            boardPos(unit[2], 0, 7),
            handPos(Blue(4), 0, 0),
        ]);
        const patch = computeMoveResult(G, ctx, '0', Blue(4), 5, 0, BOARD_GRID_ID, [Blue(4)]);
        expect(patch).toEqual({
            [String(Blue(4))]: {id: Blue(4), row: 0, col: 5, gridId: BOARD_GRID_ID, tmp: true, playerID: null},
            [String(Blue(5))]: {id: Blue(5), row: 0, col: 6, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(Blue(6))]: {id: Blue(6), row: 0, col: 7, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(Blue(7))]: {id: Blue(7), row: 0, col: 8, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
        });
        expectUnitIntact(applyPatch(G.tilePositions, patch), unit, 0);
    });

    test('dropping a tile right after a run keeps the contiguous valid extension', () => {
        const unit = [Blue(5), Blue(6), Blue(7)];
        const G = makeG([
            boardPos(unit[0], 0, 5),
            boardPos(unit[1], 0, 6),
            boardPos(unit[2], 0, 7),
            handPos(Blue(8), 0, 0),
        ]);
        const patch = computeMoveResult(G, ctx, '0', Blue(8), 8, 0, BOARD_GRID_ID, [Blue(8)]);
        // legacy already produces a valid span, so nothing else moves
        expect(patch).toEqual({
            [String(Blue(8))]: {id: Blue(8), row: 0, col: 8, gridId: BOARD_GRID_ID, tmp: true, playerID: null},
        });
    });

    test('a multi-tile block inserted into a run shifts only the run tail', () => {
        const unit = [Blue(5), Blue(6), Blue(7)];
        const block = [Blue(3), Blue(4)];
        const G = makeG([
            boardPos(unit[0], 0, 5),
            boardPos(unit[1], 0, 6),
            boardPos(unit[2], 0, 7),
            handPos(block[0], 0, 0),
            handPos(block[1], 0, 1),
        ]);
        const patch = computeMoveResult(G, ctx, '0', block[0], 5, 0, BOARD_GRID_ID, block);
        expect(patch).toEqual({
            [String(block[0])]: {id: block[0], row: 0, col: 5, gridId: BOARD_GRID_ID, tmp: true, playerID: null},
            [String(block[1])]: {id: block[1], row: 0, col: 6, gridId: BOARD_GRID_ID, tmp: true, playerID: null},
            [String(unit[0])]: {id: unit[0], row: 0, col: 7, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(unit[1])]: {id: unit[1], row: 0, col: 8, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(unit[2])]: {id: unit[2], row: 0, col: 9, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
        });
    });

    test('inserting into a group extends it with the fewest moved tiles', () => {
        const group = [R(5), B(5, COLOR.blue), B(5, COLOR.black)];
        const dropped = B(5, COLOR.orange);
        const G = makeG([
            boardPos(group[0], 0, 0),
            boardPos(group[1], 0, 1),
            boardPos(group[2], 0, 2),
            handPos(dropped, 0, 0),
        ]);
        // A group's tile order is irrelevant, so appending the 4th colour right after
        // the group (2 cells from the drop) moves only the dropped tile; inserting at
        // the drop would shift two group tiles.
        const patch = computeMoveResult(G, ctx, '0', dropped, 1, 0, BOARD_GRID_ID, [dropped]);
        expect(patch).toEqual({
            [String(dropped)]: {id: dropped, row: 0, col: 3, gridId: BOARD_GRID_ID, tmp: true, playerID: null},
        });
        expectUnitIntact(applyPatch(G.tilePositions, patch), [...group, dropped], 0);
    });

    test('merges into the meld under the drop, not a distant one in the same row', () => {
        const near = [Blue(5), Blue(6), Blue(7)];
        const far = [Blue(1), Blue(2), Blue(3)];
        const G = makeG([
            boardPos(far[0], 0, 0),
            boardPos(far[1], 0, 1),
            boardPos(far[2], 0, 2),
            boardPos(near[0], 0, 25),
            boardPos(near[1], 0, 26),
            boardPos(near[2], 0, 27),
            handPos(Blue(4), 0, 0),
        ]);
        const patch = computeMoveResult(G, ctx, '0', Blue(4), 26, 0, BOARD_GRID_ID, [Blue(4)]);
        // the near run extends to 4-5-6-7; the distant 1-2-3 is untouched
        expect(patch).toEqual({
            [String(Blue(4))]: {id: Blue(4), row: 0, col: 25, gridId: BOARD_GRID_ID, tmp: true, playerID: null},
            [String(near[0])]: {id: near[0], row: 0, col: 26, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(near[1])]: {id: near[1], row: 0, col: 27, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(near[2])]: {id: near[2], row: 0, col: 28, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
        });
        expect(patch[String(far[0])]).toBeUndefined();
    });

    test('merges into a run with a joker', () => {
        const joker = buildTileObj(14, COLOR.red); // RedJoker
        const unit = [Blue(5), Blue(6), joker, Blue(8)];
        const G = makeG([
            boardPos(unit[0], 0, 5),
            boardPos(unit[1], 0, 6),
            boardPos(unit[2], 0, 7),
            boardPos(unit[3], 0, 8),
            handPos(Blue(4), 0, 0),
        ]);
        const patch = computeMoveResult(G, ctx, '0', Blue(4), 5, 0, BOARD_GRID_ID, [Blue(4)]);
        expect(patch).toEqual({
            [String(Blue(4))]: {id: Blue(4), row: 0, col: 5, gridId: BOARD_GRID_ID, tmp: true, playerID: null},
            [String(unit[0])]: {id: unit[0], row: 0, col: 6, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(unit[1])]: {id: unit[1], row: 0, col: 7, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(unit[2])]: {id: unit[2], row: 0, col: 8, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(unit[3])]: {id: unit[3], row: 0, col: 9, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
        });
    });

    test('merges into a run that wraps 13 -> 1', () => {
        const unit = [Blue(11), Blue(12), Blue(13), Blue(1)];
        const G = makeG([
            boardPos(unit[0], 0, 10),
            boardPos(unit[1], 0, 11),
            boardPos(unit[2], 0, 12),
            boardPos(unit[3], 0, 13),
            handPos(Blue(10), 0, 0),
        ]);
        const patch = computeMoveResult(G, ctx, '0', Blue(10), 10, 0, BOARD_GRID_ID, [Blue(10)]);
        expect(patch).toEqual({
            [String(Blue(10))]: {id: Blue(10), row: 0, col: 10, gridId: BOARD_GRID_ID, tmp: true, playerID: null},
            [String(unit[0])]: {id: unit[0], row: 0, col: 11, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(unit[1])]: {id: unit[1], row: 0, col: 12, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(unit[2])]: {id: unit[2], row: 0, col: 13, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(unit[3])]: {id: unit[3], row: 0, col: 14, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
        });
    });

    test('a block dragged from another row vacates its origin cells', () => {
        const source = [Blue(1), Blue(2), Blue(3)];
        const target = [Blue(5), Blue(6), Blue(7)];
        const G = makeG([
            boardPos(source[0], 0, 0),
            boardPos(source[1], 0, 1),
            boardPos(source[2], 0, 2),
            boardPos(target[0], 0, 10),
            boardPos(target[1], 0, 11),
            boardPos(target[2], 0, 12),
        ]);
        const block = [source[0], source[1]];
        const patch = computeMoveResult(G, ctx, '0', block[0], 11, 0, BOARD_GRID_ID, block);
        expect(patch).toEqual({
            [String(block[0])]: {id: block[0], row: 0, col: 11, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(block[1])]: {id: block[1], row: 0, col: 12, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            // the target run moves left (less total movement than pushing it right)
            [String(target[0])]: {id: target[0], row: 0, col: 7, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(target[1])]: {id: target[1], row: 0, col: 8, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(target[2])]: {id: target[2], row: 0, col: 9, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
        });
        // the run tile left behind stays where it was; the moved tiles' old cells are free
        expect(patch[String(source[2])]).toBeUndefined();
    });

    test('re-dragging a whole run in its own row moves the other run as a unit', () => {
        // Both directions are valid here; moving the other run left is less total
        // movement than pushing it right past the dropped run.
        const dragged = [Blue(1), Blue(2), Blue(3)];
        const other = [Blue(5), Blue(6), Blue(7)];
        const G = makeG([
            boardPos(dragged[0], 0, 0),
            boardPos(dragged[1], 0, 1),
            boardPos(dragged[2], 0, 2),
            boardPos(other[0], 0, 5),
            boardPos(other[1], 0, 6),
            boardPos(other[2], 0, 7),
        ]);
        const patch = computeMoveResult(G, ctx, '0', dragged[0], 6, 0, BOARD_GRID_ID, dragged);
        expect(patch).toEqual({
            [String(dragged[0])]: {id: dragged[0], row: 0, col: 6, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(dragged[1])]: {id: dragged[1], row: 0, col: 7, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(dragged[2])]: {id: dragged[2], row: 0, col: 8, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            // moved left, clear of the dropped block (with a 1-cell gap)
            [String(other[0])]: {id: other[0], row: 0, col: 2, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(other[1])]: {id: other[1], row: 0, col: 3, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(other[2])]: {id: other[2], row: 0, col: 4, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
        });
    });

    test('a full-row block lifts several melds to a free row', () => {
        const first = [Blue(5), Blue(6), Blue(7)];
        const second = [Blue(10), Blue(11), Blue(12)];
        const block = Array.from({length: BOARD_COLS}, (_, i) => 5000 + i * 256);
        const entries = [
            boardPos(first[0], 0, 5),
            boardPos(first[1], 0, 6),
            boardPos(first[2], 0, 7),
            boardPos(second[0], 0, 10),
            boardPos(second[1], 0, 11),
            boardPos(second[2], 0, 12),
        ];
        for (const id of block) entries.push(handPos(id, 0, 0));
        const G = makeG(entries);
        const patch = computeMoveResult(G, ctx, '0', block[0], 0, 0, BOARD_GRID_ID, block);
        expect(patch).not.toBeNull();
        for (let i = 0; i < BOARD_COLS; i++) {
            expect(patch[String(block[i])]).toMatchObject({row: 0, col: i, gridId: BOARD_GRID_ID});
        }
        expect(patch[String(first[0])]).toMatchObject({row: 1, col: 5});
        expect(patch[String(second[0])]).toMatchObject({row: 1, col: 10});
        expect(patch[String(second[2])]).toMatchObject({row: 1, col: 12});
    });

    test('string ids in selectedTiles behave like numbers', () => {
        const unit = [Blue(5), Blue(6), Blue(7)];
        const block = [Blue(3), Blue(4)];
        const G = makeG([
            boardPos(unit[0], 0, 5),
            boardPos(unit[1], 0, 6),
            boardPos(unit[2], 0, 7),
            handPos(block[0], 0, 0),
            handPos(block[1], 0, 1),
        ]);
        const selection = [String(block[0]), block[1]];
        const patch = computeMoveResult(G, ctx, '0', String(block[0]), 5, 0, BOARD_GRID_ID, selection);
        expect(patch[String(block[0])]).toMatchObject({row: 0, col: 5});
        expect(patch[String(block[1])]).toMatchObject({row: 0, col: 6});
        expect(patch[String(unit[0])]).toMatchObject({row: 0, col: 7});
    });

    test('a non-mergeable tile displaces the whole meld, never interleaving it', () => {
        const unit = [B(1, COLOR.blue), B(2, COLOR.blue), B(3, COLOR.blue)];
        const G = makeG([
            boardPos(unit[0], 0, 0),
            boardPos(unit[1], 0, 1),
            boardPos(unit[2], 0, 2),
            handPos(R(1), 0, 0),
        ]);
        const patch = computeMoveResult(G, ctx, '0', R(1), 1, 0, BOARD_GRID_ID, [R(1)]);
        expect(patch).toEqual({
            [String(R(1))]: {id: R(1), row: 0, col: 1, gridId: BOARD_GRID_ID, tmp: true, playerID: null},
            [String(unit[0])]: {id: unit[0], row: 0, col: 3, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(unit[1])]: {id: unit[1], row: 0, col: 4, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(unit[2])]: {id: unit[2], row: 0, col: 5, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
        });
        const merged = applyPatch(G.tilePositions, patch);
        expectUnitIntact(merged, unit, 0);
        // col 2 stays empty: red 1 and the blue run are separate spans
        expect(merged[String(unit[0])].col).toBe(3);
    });

    test('a meld moves left into free space when pushing it right would overflow', () => {
        const unit = [Blue(5), Blue(6), Blue(7)];
        const dragged = R(9);
        const entries = [
            boardPos(unit[0], 0, 10),
            boardPos(unit[1], 0, 11),
            boardPos(unit[2], 0, 12),
            handPos(dragged, 0, 0),
        ];
        let junkId = 9100;
        for (let col = 14; col < BOARD_COLS; col++) entries.push(boardPos(junkId++, 0, col));
        const G = makeG(entries);
        const patch = computeMoveResult(G, ctx, '0', dragged, 11, 0, BOARD_GRID_ID, [dragged]);
        expect(patch[String(dragged)]).toMatchObject({row: 0, col: 11});
        expect(patch[String(unit[0])]).toMatchObject({row: 0, col: 7});
        expect(patch[String(unit[1])]).toMatchObject({row: 0, col: 8});
        expect(patch[String(unit[2])]).toMatchObject({row: 0, col: 9});
        // the dirty span after the gap must not be touched or relocated
        expect(patch[String(9100)]).toBeUndefined();
    });

    test('a meld with no horizontal room is lifted into the nearest free row', () => {
        const left = [B(1, COLOR.blue), B(2, COLOR.blue), B(3, COLOR.blue)];
        const right = [Blue(5), Blue(6), Blue(7)];
        const dragged = R(9); // cannot merge with either run
        const G = makeG([
            boardPos(left[0], 0, 25),
            boardPos(left[1], 0, 26),
            boardPos(left[2], 0, 27),
            boardPos(right[0], 0, 29),
            boardPos(right[1], 0, 30),
            boardPos(right[2], 0, 31),
            handPos(dragged, 0, 0),
        ]);
        const patch = computeMoveResult(G, ctx, '0', dragged, 30, 0, BOARD_GRID_ID, [dragged]);
        expect(patch).toEqual({
            [String(dragged)]: {id: dragged, row: 0, col: 30, gridId: BOARD_GRID_ID, tmp: true, playerID: null},
            [String(right[0])]: {id: right[0], row: 1, col: 29, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(right[1])]: {id: right[1], row: 1, col: 30, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
            [String(right[2])]: {id: right[2], row: 1, col: 31, gridId: BOARD_GRID_ID, tmp: false, playerID: null},
        });
        const merged = applyPatch(G.tilePositions, patch);
        expectUnitIntact(merged, left, 0);
        expectUnitIntact(merged, right, 1);
    });

    test('fills a legal gap near the drop instead of moving the meld', () => {
        // 1-2-3 [gap] 5-6-7: dropping the 4 anywhere around the gap completes
        // 1..7, which moves fewer tiles than relocating the 5-6-7 run.
        const left = [B(1, COLOR.blue), B(2, COLOR.blue), B(3, COLOR.blue)];
        const right = [Blue(5), Blue(6), Blue(7)];
        const G = makeG([
            boardPos(left[0], 0, 25),
            boardPos(left[1], 0, 26),
            boardPos(left[2], 0, 27),
            boardPos(right[0], 0, 29),
            boardPos(right[1], 0, 30),
            boardPos(right[2], 0, 31),
            handPos(Blue(4), 0, 0),
        ]);
        const patch = computeMoveResult(G, ctx, '0', Blue(4), 30, 0, BOARD_GRID_ID, [Blue(4)]);
        expect(patch).toEqual({
            [String(Blue(4))]: {id: Blue(4), row: 0, col: 28, gridId: BOARD_GRID_ID, tmp: true, playerID: null},
        });
    });

    test('rejects the drop when no row offers a free span for the meld', () => {
        const unit = [Blue(5), Blue(6), Blue(7)];
        const entries = [
            boardPos(unit[0], 0, 0),
            boardPos(unit[1], 0, 1),
            boardPos(unit[2], 0, 2),
            handPos(Blue(4), 0, 0),
        ];
        let junkId = 9000;
        // col 3 is the only empty cell of the destination row
        for (let col = 4; col < BOARD_COLS; col++) entries.push(boardPos(junkId++, 0, col));
        for (let row = 1; row < 10; row++) {
            for (let col = 0; col < BOARD_COLS; col++) entries.push(boardPos(junkId++, row, col));
        }
        const G = makeG(entries);
        expect(computeMoveResult(G, ctx, '0', Blue(4), 3, 0, BOARD_GRID_ID, [Blue(4)])).toBeNull();
    });

    test('the plan is pure and the result is in bounds and collision free', () => {
        const unit = [Blue(5), Blue(6), Blue(7)];
        const G = deepFreeze(makeG([
            boardPos(unit[0], 0, 5),
            boardPos(unit[1], 0, 6),
            boardPos(unit[2], 0, 7),
            handPos(R(1), 0, 0),
        ]));
        const before = JSON.stringify(G);
        const patch = computeMoveResult(G, ctx, '0', R(1), 6, 0, BOARD_GRID_ID, [R(1)]);
        expect(patch).not.toBeNull();
        expect(JSON.stringify(G)).toBe(before);

        const cells = new Set();
        for (const pos of Object.values(applyPatch(G.tilePositions, patch))) {
            if (!pos) continue;
            expect(pos.col).toBeGreaterThanOrEqual(0);
            expect(pos.col).toBeLessThan(BOARD_COLS);
            const key = `${pos.row}|${pos.col}`;
            expect(cells.has(key)).toBe(false);
            cells.add(key);
        }
        expectUnitIntact(applyPatch(G.tilePositions, patch), unit, 0);
    });

    test('hand layouts keep the legacy per-tile shift', () => {
        const G = makeG([handPos(R(1), 0, 0), handPos(R(2), 0, 1), handPos(R(3), 0, 2)]);
        const patch = computeMoveResult(G, ctx, '0', R(1), 1, 0, HAND_GRID_ID, [R(1)]);
        expect(patch).toEqual({
            [String(R(1))]: {id: R(1), row: 0, col: 1, gridId: HAND_GRID_ID, tmp: false, playerID: '0'},
            [String(R(2))]: {id: R(2), row: 0, col: 2, gridId: HAND_GRID_ID, tmp: false, playerID: '0'},
            [String(R(3))]: {id: R(3), row: 0, col: 3, gridId: HAND_GRID_ID, tmp: false, playerID: '0'},
        });
    });

    test('getPreviewPlan reports the stationary tiles that will move', () => {
        const unit = [B(1, COLOR.blue), B(2, COLOR.blue), B(3, COLOR.blue)];
        const G = makeG([
            boardPos(unit[0], 0, 0),
            boardPos(unit[1], 0, 1),
            boardPos(unit[2], 0, 2),
            handPos(R(1), 0, 0),
        ]);
        const hover = {col: 1, row: 0, gridId: BOARD_GRID_ID, dragId: R(1)};
        const plan = getPreviewPlan(G, ctx, '0', hover, [R(1)]);
        expect(plan.patch[String(R(1))]).toMatchObject({row: 0, col: 1});
        expect(plan.movedIds.sort()).toEqual(unit.map(String).sort());
    });

    test('stays fast on a dense board (no exponential candidate blow-up)', () => {
        const G = {tilePositions: {}};
        let unique = 0;
        for (let row = 0; row < 10; row++) {
            for (let run = 0; run < 8; run++) {
                for (let i = 0; i < 3; i++) {
                    // same value/color bits => a valid run; extra high bits keep ids unique
                    const id = Blue(i + 1) + (++unique) * 256;
                    G.tilePositions[id] = boardPos(id, row, run * 4 + i);
                }
            }
        }
        const dragged = R(1);
        G.tilePositions[dragged] = handPos(dragged, 0, 0);
        const started = Date.now();
        computeMoveResult(G, ctx, '0', dragged, 1, 0, BOARD_GRID_ID, [dragged]);
        // measured ~0.7 ms locally; a generous bound still catches a blow-up
        expect(Date.now() - started).toBeLessThan(100);
    });

    test('REACT_APP_REFLOW=false reproduces the legacy interleaving', () => {
        const unit = [B(1, COLOR.blue), B(2, COLOR.blue), B(3, COLOR.blue)];
        const G = makeG([
            boardPos(unit[0], 0, 0),
            boardPos(unit[1], 0, 1),
            boardPos(unit[2], 0, 2),
            handPos(R(1), 0, 0),
        ]);
        const previous = process.env.REACT_APP_REFLOW;
        process.env.REACT_APP_REFLOW = 'false';
        try {
            let legacyMoves;
            jest.isolateModules(() => {
                legacyMoves = require('../rummikub/moves.js');
            });
            const patch = legacyMoves.computeMoveResult(G, ctx, '0', R(1), 1, 0, BOARD_GRID_ID, [R(1)]);
            expect(patch[String(unit[1])]).toMatchObject({row: 0, col: 2});
            expect(patch[String(unit[2])]).toMatchObject({row: 0, col: 3});
        } finally {
            if (previous === undefined) delete process.env.REACT_APP_REFLOW;
            else process.env.REACT_APP_REFLOW = previous;
        }
    });
});

describe('reflow: randomized property check', () => {
    const unit = [Blue(5), Blue(6), Blue(7)];

    for (let seed = 0; seed < 20; seed++) {
        test(`drop ${seed}: in bounds, no collisions, unit intact`, () => {
            // deterministic pseudo-random row: the run plus a couple of loose tiles
            const loose = [];
            for (let i = 0; i < 4; i++) {
                loose.push({id: 100 + seed * 10 + i, col: (seed * 7 + i * 11) % BOARD_COLS});
            }
            const dragged = R(seed % 13 + 1, seed % 2);
            const entries = [
                boardPos(unit[0], 0, 10),
                boardPos(unit[1], 0, 11),
                boardPos(unit[2], 0, 12),
                handPos(dragged, 0, 0),
            ];
            const used = new Set([10, 11, 12]);
            for (const tile of loose) {
                // keep the loose tiles away from the unit so it stays an isolated span
                if (tile.col >= 8 && tile.col <= 14) continue;
                if (used.has(tile.col)) continue;
                used.add(tile.col);
                entries.push(boardPos(tile.id, 0, tile.col));
            }
            const G = makeG(entries);
            const dropCol = seed % BOARD_COLS;
            const patch = computeMoveResult(G, ctx, '0', dragged, dropCol, 0, BOARD_GRID_ID, [dragged]);
            if (patch === null) return; // rejection is a valid outcome
            const merged = applyPatch(G.tilePositions, patch);
            const cells = new Set();
            for (const pos of Object.values(merged)) {
                if (!pos || pos.gridId !== BOARD_GRID_ID) continue;
                expect(pos.row).toBeGreaterThanOrEqual(0);
                expect(pos.col).toBeGreaterThanOrEqual(0);
                expect(pos.col).toBeLessThan(BOARD_COLS);
                const key = `${pos.row}|${pos.col}`;
                expect(cells.has(key)).toBe(false);
                cells.add(key);
            }
            expectUnitIntact(merged, unit, 0);
        });
    }
});
