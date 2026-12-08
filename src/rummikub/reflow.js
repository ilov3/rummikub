import {
    BOARD_COLS,
    BOARD_GRID_ID,
    BOARD_ROWS,
    HAND_COLS,
    HAND_GRID_ID,
    HAND_ROWS,
    REFLOW_ENABLED,
} from "./constants.js";
import {isSequenceValidQuiet, isJoker} from "./util.js";

// ---------------------------------------------------------------------------
// Drag planner: the single pure source of truth for `moveTiles`, the live drag
// preview and the multiplayer presence preview.
//
// The legacy planner (`computeLegacyPatch`) pushes every tile of the landing row
// at or after the drop column one by one (`rowShiftChanges`). That is fine for
// hand layouts and free board space, but on the board it can interleave the
// dragged block into a valid meld and turn it into garbage. This module keeps
// the legacy result whenever no *protected unit* (a contiguous span that is a
// valid sequence) is harmed, and otherwise rearranges whole units:
//
//   * merge     — insert the block at any offset of a protected unit (only the
//                 spans `isSequenceValid` accepts); the unit's tail shifts by
//                 the block length,
//   * displace  — put the block where it was dropped and move colliding units
//                 as whole units (left/right, or up/down into a free span),
//                 never splitting/reordering/interleaving them.
//
// A third candidate, the joker pop-out, fires when the dragged block hovers over
// a joker INSIDE a protected unit: the block's first tile takes the joker's cell,
// the combination closes up around it (the merged span must stay valid), and the
// joker is relocated to the nearest free cell with the standard 1-cell clearance
// (same row first) so the player can drag it into another combination this turn.
// It outranks merge/displace, and it also breaks the legacy early-return when the
// legacy push would keep the combination intact — the intact legacy plan stays
// the fallback, so nothing that works today is ever rejected.
//
// Every candidate is validated against the game's own `isSequenceValid`; when
// nothing fits the drop is rejected (`null`), exactly like an overflowing push.
// ---------------------------------------------------------------------------

// Displacement candidates keep the block within this many cells of the drop.
// Merges are only considered with a meld under/next to the drop (so a drop can
// never teleport to an unrelated meld elsewhere in the row), but inside that
// meld the block may snap to any valid offset.
const SNAP_WINDOW = 2;

// Rules checks go through the game's oracle. Tile ids are numeric (encoded tile
// values); board cells carry them as object-key strings, so normalize before
// asking the oracle — its bitwise decoding otherwise relies on string coercion.
function validIds(ids) {
    return isSequenceValidQuiet(ids.map((id) => Number(id)));
}

// Board tiles have playerID null, so only the hand grid filters by player.
function isTileOnGrid(pos, gridId, playerID) {
    return pos && pos.gridId === gridId && (gridId !== HAND_GRID_ID || pos.playerID === playerID);
}

// Dynamic shift of one row: a block landing at [startCol, startCol + by) pushes
// each stationary tile of the row (col >= startCol, excluding skipSet) right by
// the minimal amount needed to avoid colliding with the block or a tile pushed
// before it. A tile sitting in free gap space never moves; relative tile order
// is preserved. Returns null if any pushed tile would be pushed past the last
// column of the grid. Pure: never mutates its input.
// tilePositions may hold null entries; skipSet holds string tile ids.
function rowShiftChanges(tilePositions, gridId, playerID, row, startCol, by, skipSet) {
    const maxCol = gridId === HAND_GRID_ID ? HAND_COLS : BOARD_COLS;
    const blockEnd = startCol + by;
    const changes = {};
    const tiles = Object.entries(tilePositions)
        .filter(([id, pos]) =>
            !skipSet.has(id) &&
            isTileOnGrid(pos, gridId, playerID) &&
            pos.row === row && pos.col >= startCol)
        .sort((a, b) => a[1].col - b[1].col);
    let minAllowed = blockEnd;
    for (const [tileId, pos] of tiles) {
        const newCol = pos.col < minAllowed ? minAllowed : pos.col;
        if (newCol >= maxCol) return null;
        minAllowed = newCol + 1;
        if (newCol !== pos.col) {
            changes[tileId] = {...pos, col: newCol};
        }
    }
    return changes;
}

function placementFlags(G, ctx, playerID, tileId, destGridId) {
    const currPos = G.tilePositions[tileId]
    if (!currPos) return null
    const fromHandToBoard = currPos.gridId === HAND_GRID_ID && destGridId === BOARD_GRID_ID
    const fromHandToHand = currPos.gridId === HAND_GRID_ID && destGridId === HAND_GRID_ID
    const fromBoardToBoard = currPos.gridId === BOARD_GRID_ID && destGridId === BOARD_GRID_ID
    const fromBoardToHand = currPos.gridId === BOARD_GRID_ID && destGridId === HAND_GRID_ID && currPos.tmp

    if (fromHandToBoard) {
        if (playerID !== ctx.currentPlayer || ctx.phase === 'playersJoin') return null
        return {tmp: true, playerID: null}
    } else if (fromHandToHand) {
        // only the tile's owner may rearrange their own hand
        if (currPos.playerID !== playerID) return null
        return {tmp: false, playerID: currPos.playerID}
    } else if (fromBoardToBoard) {
        if (playerID !== ctx.currentPlayer) return null
        return {tmp: currPos.tmp, playerID: currPos.playerID}
    } else if (fromBoardToHand) {
        if (playerID !== ctx.currentPlayer) return null
        return {tmp: false, playerID: playerID}
    }
    return null
}

// The tiles that move with a drag: the whole selection when the grabbed tile is
// part of it, otherwise just the grabbed tile. Deduped because the same id sent
// twice must not reserve two columns. Shared by the planner, the drag render and
// the multiplayer drag broadcast so all three agree on what is moving.
function getMovingIds(tileId, selectedTiles) {
    const selected = Array.isArray(selectedTiles) ? selectedTiles : [];
    const movingIds = selected.length > 0 && selected.some(id => String(id) === String(tileId))
        ? selected
        : [tileId];
    const seen = new Set();
    return movingIds.filter(id => {
        const key = String(id);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

// ---------------------------------------------------------------------------
// Shared validation of the client-supplied placement + the legacy patch.
// ---------------------------------------------------------------------------

function analyzePlacement(G, ctx, playerID, tileId, col, row, destGridId, selectedTiles) {
    // Normalize client-supplied args: a malformed client must not be able to
    // crash the game or land tiles on invalid cells.
    col = Number(col);
    row = Number(row);
    if (!Number.isInteger(col) || !Number.isInteger(row) || tileId == null) return null;
    const tilePositions = G.tilePositions
    if (!tilePositions) return null

    // selectedTiles and tilePositions keys mix string/number ids, so
    // normalize to strings for membership checks
    const movingIds = getMovingIds(tileId, selectedTiles)
    const movingKeySet = new Set(movingIds.map(String))

    // Reject placements outside the destination grid
    const maxRow = destGridId === HAND_GRID_ID ? HAND_ROWS : BOARD_ROWS
    const maxCol = destGridId === HAND_GRID_ID ? HAND_COLS : BOARD_COLS
    if (row < 0 || row >= maxRow || col < 0 || col + movingIds.length > maxCol) return null

    // Reject the whole move if any tile cannot be placed
    const flagsByTile = {}
    for (const id of movingIds) {
        const flags = placementFlags(G, ctx, playerID, id, destGridId)
        if (flags === null) return null
        flagsByTile[id] = flags
    }

    // Dynamic shift: tiles of the destination row that collide with the block's
    // landing range are pushed right minimally. Always computed — a drop into
    // free space yields no changes.
    const changes = rowShiftChanges(tilePositions, destGridId, playerID, row, col, movingIds.length, movingKeySet)

    let legacyPatch = null
    if (changes !== null) {
        legacyPatch = {}
        Object.assign(legacyPatch, changes)
        movingIds.forEach(function (id, index) {
            legacyPatch[String(id)] = {id: id, col: col + index, row: row, gridId: destGridId, ...flagsByTile[id]}
        })
    }
    return {tilePositions, movingIds, movingKeySet, flagsByTile, col, row, destGridId, legacyPatch}
}

// ---------------------------------------------------------------------------
// Board row model: units are maximal contiguous spans of stationary tiles.
// ---------------------------------------------------------------------------

function buildBoardCells(tilePositions, skipSet) {
    const cells = Array.from({length: BOARD_ROWS}, () => Array(BOARD_COLS).fill(null));
    for (const [tileId, pos] of Object.entries(tilePositions)) {
        if (!pos || pos.gridId !== BOARD_GRID_ID) continue;
        if (skipSet.has(String(tileId))) continue;
        if (!Number.isInteger(pos.row) || !Number.isInteger(pos.col)) continue;
        if (pos.row < 0 || pos.row >= BOARD_ROWS || pos.col < 0 || pos.col >= BOARD_COLS) continue;
        cells[pos.row][pos.col] = String(tileId);
    }
    return cells;
}

// Maximal contiguous occupied spans of one row, left to right.
function extractUnits(cells, row) {
    const units = [];
    let current = null;
    for (let col = 0; col < BOARD_COLS; col++) {
        const id = cells[row][col];
        if (id !== null && id !== undefined) {
            if (!current) current = {ids: [], start: col, end: col};
            current.ids.push(String(id));
            current.end = col;
        } else if (current) {
            units.push(current);
            current = null;
        }
    }
    if (current) units.push(current);
    return units;
}

function cloneCells(cells) {
    return cells.map((row) => row.slice());
}

// A free span of `len` cells at (row, col) with a 1-cell clearance on each side,
// so a moved unit can never merge into an adjacent span. The board edge needs no
// clearance.
function segmentFits(rowCells, col, len) {
    if (col < 0 || col + len > BOARD_COLS) return false;
    for (let i = 0; i < len; i++) if (rowCells[col + i] !== null) return false;
    if (col > 0 && rowCells[col - 1] !== null) return false;
    if (col + len < BOARD_COLS && rowCells[col + len] !== null) return false;
    return true;
}

// Nearest free span for a unit lifted out of `excludeRow`: row distance first
// (outwards from the origin), then the column closest to where it came from.
// `work` is mutated by the caller for successive relocations.
function findVerticalSlot(work, excludeRow, len, nearCol) {
    const rows = [];
    for (let row = 0; row < BOARD_ROWS; row++) {
        if (row !== excludeRow) rows.push(row);
    }
    rows.sort((a, b) => Math.abs(a - excludeRow) - Math.abs(b - excludeRow) || a - b);
    for (const row of rows) {
        let best = -1;
        for (let col = 0; col + len <= BOARD_COLS; col++) {
            if (!segmentFits(work[row], col, len)) continue;
            if (best < 0 || Math.abs(col - nearCol) < Math.abs(best - nearCol)
                || (Math.abs(col - nearCol) === Math.abs(best - nearCol) && col < best)) {
                best = col;
            }
        }
        if (best >= 0) return {row, col: best};
    }
    return null;
}

// Where a popped joker lands: the nearest free single cell with the standard
// 1-cell clearance on both sides (a lone tile with clearance is a standalone span
// and can never merge into a neighbour), same row first; ties go to the smaller
// column. Falls back to the nearest free span of another row (findVerticalSlot).
function findJokerSlot(work, destRow, nearCol) {
    let best = -1;
    for (let col = 0; col < BOARD_COLS; col++) {
        if (!segmentFits(work[destRow], col, 1)) continue;
        if (best < 0 || Math.abs(col - nearCol) < Math.abs(best - nearCol)
            || (Math.abs(col - nearCol) === Math.abs(best - nearCol) && col < best)) {
            best = col;
        }
    }
    if (best >= 0) return {row: destRow, col: best};
    return findVerticalSlot(work, destRow, 1, nearCol);
}

// Push the protected units right of `cutoff` out of the way of the block and the
// span it extends: each keeps its order and starts no earlier than `cur`,
// cascading with a 1-cell gap; a unit that no longer fits the row is relocated to
// the nearest free span. Returns false when a unit cannot be relocated.
// `work` tracks every moved cell — the joker-pop slot search reads the
// destination row (findVerticalSlot does not), so same-row shifts are rewritten
// there too; merge/displace never read work[destRow], so that rewrite is a no-op
// for them.
function cascadeRightOf(params, cutoff, cur) {
    const {cells, destRow, tilePositions, placements, relocations, work} = params;
    for (const unit of extractUnits(cells, destRow)) {
        if (unit.end < cutoff) continue; // at or left of the block: untouched
        const len = unit.ids.length;
        const start = Math.max(unit.start, cur);
        if (start + len > BOARD_COLS) {
            const slot = findVerticalSlot(work, destRow, len, unit.start);
            if (!slot) return false;
            for (let col = unit.start; col <= unit.end; col++) work[destRow][col] = null;
            for (let i = 0; i < len; i++) work[slot.row][slot.col + i] = unit.ids[i];
            for (let i = 0; i < len; i++) placements.set(unit.ids[i], {row: slot.row, col: slot.col + i});
            relocations.push({unit, row: slot.row, col: slot.col});
            continue;
        }
        for (let i = 0; i < len; i++) {
            const newCol = start + i;
            if (newCol !== tilePositions[unit.ids[i]].col) {
                placements.set(unit.ids[i], {row: destRow, col: newCol});
            }
        }
        for (let col = unit.start; col <= unit.end; col++) work[destRow][col] = null;
        for (let i = 0; i < len; i++) work[destRow][start + i] = unit.ids[i];
        cur = start + len + 1;
    }
    return true;
}

// Jokers of the destination row's protected units whose cell the dragged block
// hovers over: the pop-out fires exactly when the drop span covers a joker cell,
// so the preview pops the joker only while the player hovers it.
function collectJokerHits(protectedUnits, dropCol, dropEnd) {
    const hits = [];
    for (const unit of protectedUnits) {
        for (let i = 0; i < unit.ids.length; i++) {
            if (!isJoker(Number(unit.ids[i]))) continue;
            const col = unit.start + i;
            if (col >= dropCol && col <= dropEnd) hits.push({unit, jokerIdx: i});
        }
    }
    return hits;
}

// The maximal contiguous span around `unit` in `rowCells`, or null when the
// unit's tiles are not in the same order / not contiguous any more.
function unitSpan(rowCells, unit) {
    const cols = [];
    for (const id of unit.ids) {
        const col = rowCells.indexOf(id);
        if (col < 0) return null;
        cols.push(col);
    }
    for (let i = 1; i < cols.length; i++) {
        if (cols[i] !== cols[i - 1] + 1) return null;
    }
    const start = cols[0];
    const end = cols[cols.length - 1];
    let lo = start;
    while (lo > 0 && rowCells[lo - 1] !== null) lo--;
    let hi = end;
    while (hi < BOARD_COLS - 1 && rowCells[hi + 1] !== null) hi++;
    const span = rowCells.slice(lo, hi + 1);
    const offset = start - lo;
    for (let i = 0; i < unit.ids.length; i++) {
        if (span[offset + i] !== unit.ids[i]) return null;
    }
    return span;
}

// A protected unit is intact when its ids still form the same contiguous run
// and, if the run now touches extra tiles (the dropped block), the whole
// resulting span is a valid sequence.
function unitIntact(rowCells, unit) {
    const span = unitSpan(rowCells, unit);
    if (span === null) return false;
    if (span.length === unit.ids.length) return true;
    return validIds(span);
}

// Row contents after the legacy patch: every board tile at its post-move cell.
function rowCellsAfterPatch(tilePositions, patch, row) {
    const cells = Array(BOARD_COLS).fill(null);
    for (const [tileId, pos] of Object.entries(tilePositions)) {
        if (!pos || pos.gridId !== BOARD_GRID_ID) continue;
        const after = patch[tileId] || pos;
        if (!after || after.gridId !== BOARD_GRID_ID || after.row !== row) continue;
        if (after.col >= 0 && after.col < BOARD_COLS) cells[after.col] = String(tileId);
    }
    for (const [tileId, pos] of Object.entries(patch)) {
        if (!pos || pos.gridId !== BOARD_GRID_ID || pos.row !== row) continue;
        if (pos.col >= 0 && pos.col < BOARD_COLS) cells[pos.col] = String(tileId);
    }
    return cells;
}

function legacyKeepsUnitsIntact(tilePositions, patch, row, protectedUnits) {
    const cells = rowCellsAfterPatch(tilePositions, patch, row);
    for (const unit of protectedUnits) {
        if (!unitIntact(cells, unit)) return false;
    }
    return true;
}

// ---------------------------------------------------------------------------
// Candidate layouts. Both builders return `null` when the placement cannot be
// realised; the caller scores and picks the best.
// ---------------------------------------------------------------------------

// Apply `placements` (Map id -> {row, col}) and the block to the stationary
// grid, then validate collisions and the protected-unit invariant.
function finalizeLayout(params) {
    const {
        cells, destRow, blockIds, blockStart, placements, relocations, rank,
        tilePositions, flagsByTile, protectedUnits, eject,
    } = params;

    const final = cloneCells(cells);
    for (const [id, target] of placements) {
        const orig = tilePositions[id];
        if (!orig) return null;
        if (orig.gridId === BOARD_GRID_ID && orig.row >= 0 && orig.row < BOARD_ROWS
            && orig.col >= 0 && orig.col < BOARD_COLS) {
            if (final[orig.row][orig.col] === id) final[orig.row][orig.col] = null;
        }
        if (target.row < 0 || target.row >= BOARD_ROWS || target.col < 0 || target.col >= BOARD_COLS) return null;
    }
    for (const [id, target] of placements) {
        if (final[target.row][target.col] !== null) return null;
        final[target.row][target.col] = id;
    }
    for (let i = 0; i < blockIds.length; i++) {
        const col = blockStart + i;
        if (col < 0 || col >= BOARD_COLS) return null;
        if (final[destRow][col] !== null) return null;
        final[destRow][col] = String(blockIds[i]);
    }

    // Units lifted into another row are validated there (they must stay one
    // unbroken span; clearance keeps them apart from the target row's tiles).
    const relocatedIds = new Set();
    for (const relocation of relocations) {
        for (const id of relocation.unit.ids) relocatedIds.add(id);
    }
    // A popped joker deliberately breaks its old combination apart; the builder
    // validated the merged span, so the unit's intactness is not checked here.
    if (eject) {
        for (const id of eject.unitIds) relocatedIds.add(id);
    }
    for (const unit of protectedUnits) {
        if (unit.ids.some((id) => relocatedIds.has(id))) continue;
        if (!unitIntact(final[destRow], unit)) return null;
    }
    for (const relocation of relocations) {
        const {unit, row, col} = relocation;
        if (!unit.ids.every((id, i) => final[row][col + i] === id)) return null;
        // segmentFits guarantees a 1-cell clearance on both sides, so a lifted
        // unit (valid or dirty) can never merge into the target row's tiles.
        // Encode that here so relaxing the clearance cannot silently break it.
        if (col > 0 && final[row][col - 1] !== null) return null;
        if (col + unit.ids.length < BOARD_COLS && final[row][col + unit.ids.length] !== null) return null;
    }
    // The popped joker must stay a standalone span: the same 1-cell clearance as
    // a relocated unit (findJokerSlot guarantees it; encode it here too). The
    // target cell's emptiness is already enforced by the placements loop.
    if (eject) {
        const {row, col} = eject;
        if (row < 0 || row >= BOARD_ROWS || col < 0 || col >= BOARD_COLS) return null;
        if (col > 0 && final[row][col - 1] !== null) return null;
        if (col + 1 < BOARD_COLS && final[row][col + 1] !== null) return null;
    }

    let distance = 0;
    for (const [id, target] of placements) {
        const orig = tilePositions[id];
        distance += Math.abs(target.row - orig.row) + Math.abs(target.col - orig.col);
    }

    const patch = {};
    for (const [id, target] of placements) {
        patch[id] = {...tilePositions[id], row: target.row, col: target.col};
    }
    for (let i = 0; i < blockIds.length; i++) {
        const id = blockIds[i];
        patch[String(id)] = {
            id,
            col: blockStart + i,
            row: destRow,
            gridId: BOARD_GRID_ID,
            ...flagsByTile[id],
        };
    }
    return {
        patch,
        rank,
        blockStart,
        // A popped joker counts as a vertical move only when it jumps rows
        // (existing relocations always target another row, so this term never
        // changes the scores of merge/displace candidates).
        verticalMoves: relocations.length + (eject && eject.row !== destRow ? 1 : 0),
        distance,
    };
}

function buildMergeLayout(params, unit, offset, gapAfterMerged) {
    const {cells, destRow, blockIds, tilePositions, flagsByTile, protectedUnits} = params;
    const blockLen = blockIds.length;
    const mergedIds = [
        ...unit.ids.slice(0, offset),
        ...blockIds.map(String),
        ...unit.ids.slice(offset),
    ];
    if (!validIds(mergedIds)) return null;

    const blockStart = unit.start + offset;
    const mergedEnd = unit.end + blockLen;
    if (mergedEnd >= BOARD_COLS) return null;

    const placements = new Map();
    for (let i = 0; i < unit.ids.length; i++) {
        const newCol = i < offset ? unit.start + i : unit.start + i + blockLen;
        if (newCol !== tilePositions[unit.ids[i]].col) {
            placements.set(unit.ids[i], {row: destRow, col: newCol});
        }
    }

    const work = cloneCells(cells);
    const relocations = [];
    // Next unit may merge into the extended span when that is valid (0), or must
    // stay one empty cell clear of it (1). finalizeLayout validates the merge.
    if (!cascadeRightOf({cells, destRow, tilePositions, placements, relocations, work},
        unit.end + 1, mergedEnd + 1 + gapAfterMerged)) return null;

    return finalizeLayout({
        cells, destRow, blockIds, blockStart, placements, relocations, rank: 0,
        tilePositions, flagsByTile, protectedUnits,
    });
}

function buildDisplaceLayout(params, blockStart, gapAfterBlock) {
    const {cells, destRow, blockIds, tilePositions, flagsByTile, protectedUnits} = params;
    const blockLen = blockIds.length;
    const placements = new Map();
    const relocations = [];
    const work = cloneCells(cells);

    // Minimum start for the first unit after the block: 0 empty cells (adjacent,
    // only accepted when the span validates) or 1 empty cell (kept apart).
    if (!cascadeRightOf({cells, destRow, tilePositions, placements, relocations, work},
        blockStart, blockStart + blockLen + gapAfterBlock)) return null;

    return finalizeLayout({
        cells, destRow, blockIds, blockStart, placements, relocations, rank: 1,
        tilePositions, flagsByTile, protectedUnits,
    });
}

// Pull the single unit the block overlaps to the left of the block, into free
// space that already exists before it (minimal-movement alternative to pushing
// it right). Only valid when nothing else is in the way.
function buildDisplaceLeftLayout(params, blockStart, gapBeforeBlock) {
    const {cells, destRow, blockIds, tilePositions, flagsByTile, protectedUnits} = params;
    const blockLen = blockIds.length;
    const units = extractUnits(cells, destRow);
    const overlaps = units.filter((unit) => unit.start < blockStart + blockLen && unit.end >= blockStart);
    if (overlaps.length !== 1) return null;
    const unit = overlaps[0];
    const len = unit.ids.length;
    const newStart = blockStart - len - gapBeforeBlock;
    if (newStart < 0) return null;
    const index = units.indexOf(unit);
    const previous = index > 0 ? units[index - 1] : null;
    if (previous && previous.end > newStart - 2) return null; // keep a 1-cell gap

    const placements = new Map();
    for (let i = 0; i < len; i++) {
        const newCol = newStart + i;
        if (newCol !== tilePositions[unit.ids[i]].col) {
            placements.set(unit.ids[i], {row: destRow, col: newCol});
        }
    }
    return finalizeLayout({
        cells, destRow, blockIds, blockStart, placements, relocations: [], rank: 1,
        tilePositions, flagsByTile, protectedUnits,
    });
}

// Pop a joker out of the combination the block hovers over: the block's first tile
// takes the joker's cell (blockStart = the joker's column, so a longer block snaps
// right from there), the combination closes up around it and must stay a valid
// sequence, and the joker is relocated to the nearest free cell with 1-cell
// clearance — same row first, then another row — so the player can drag it into
// another combination this turn. Rank -1: when it validates it always wins over a
// merge/displace, because hovering the joker is the player's intent to free it.
function buildJokerPopLayout(params, unit, jokerIdx, gapAfterMerged) {
    const {cells, destRow, blockIds, tilePositions, flagsByTile, protectedUnits} = params;
    const blockLen = blockIds.length;
    const jokerId = unit.ids[jokerIdx];
    const jokerCol = unit.start + jokerIdx;
    const mergedIds = [
        ...unit.ids.slice(0, jokerIdx),
        ...blockIds.map(String),
        ...unit.ids.slice(jokerIdx + 1),
    ];
    if (!validIds(mergedIds)) return null;

    const blockStart = jokerCol;
    const mergedEnd = unit.end + blockLen - 1;
    if (mergedEnd >= BOARD_COLS) return null;

    const placements = new Map();
    // Tiles after the joker shift right by blockLen - 1 (the block replaced one
    // tile); tiles before it keep their columns.
    for (let i = jokerIdx + 1; i < unit.ids.length; i++) {
        const newCol = unit.start + i + blockLen - 1;
        if (newCol !== tilePositions[unit.ids[i]].col) {
            placements.set(unit.ids[i], {row: destRow, col: newCol});
        }
    }

    // Track the post-layout cells so the joker slot search sees the merged span,
    // the shifted tail and the cascaded followers (finalizeLayout re-validates).
    const work = cloneCells(cells);
    for (let col = unit.start; col <= unit.end; col++) work[destRow][col] = null;
    for (let i = 0; i < mergedIds.length; i++) work[destRow][unit.start + i] = mergedIds[i];

    const relocations = [];
    // Next unit may merge into the extended span when that is valid (0), or must
    // stay one empty cell clear of it (1), exactly like buildMergeLayout.
    if (!cascadeRightOf({cells, destRow, tilePositions, placements, relocations, work},
        unit.end + 1, mergedEnd + 1 + gapAfterMerged)) return null;

    const slot = findJokerSlot(work, destRow, jokerCol);
    if (!slot) return null;
    placements.set(jokerId, {row: slot.row, col: slot.col});

    return finalizeLayout({
        cells, destRow, blockIds, blockStart, placements, relocations, rank: -1,
        tilePositions, flagsByTile, protectedUnits,
        eject: {id: jokerId, unitIds: unit.ids, row: slot.row, col: slot.col},
    });
}

// ---------------------------------------------------------------------------
// Search + selection
// ---------------------------------------------------------------------------

function betterThan(candidate, best) {
    if (!best) return true;
    const a = candidate.score;
    const b = best.score;
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return a[i] < b[i];
    }
    return false;
}

function patchSignature(patch) {
    return Object.keys(patch).sort()
        .map((id) => `${id}:${patch[id].row}:${patch[id].col}`)
        .join('|');
}

function searchBestLayout(params) {
    const {blockIds, dropCol, mergeUnits, jokerHits} = params;
    const blockLen = blockIds.length;
    const seen = new Set();
    let best = null;

    const consider = (layout) => {
        if (!layout) return;
        const signature = patchSignature(layout.patch);
        if (seen.has(signature)) return;
        seen.add(signature);
        const movedTiles = Object.keys(layout.patch).length;
        const blockDistance = Math.abs(layout.blockStart - dropCol);
        // Prefer:
        //   1. a merge into the meld under the drop (it builds a new valid
        //      combination) over a displacement,
        //   2. a block that landed within the ±2-column snap window,
        //   3. as few moved tiles as possible, then avoid lifting melds to another
        //      row, then keep the block on the drop cell and move tiles less.
        const score = [
            layout.rank,
            blockDistance <= SNAP_WINDOW ? 0 : 1,
            movedTiles,
            layout.verticalMoves,
            blockDistance,
            layout.distance,
            layout.blockStart,
        ];
        const candidate = {...layout, score};
        if (betterThan(candidate, best)) best = candidate;
    };

    // Joker pop-out: hovering a valid tile over a joker inside a combination pops
    // the joker out of it. Rank -1 makes it win whenever it validates, so the
    // pop is the player's intent on a joker hover (see buildJokerPopLayout).
    for (const hit of jokerHits) {
        consider(buildJokerPopLayout(params, hit.unit, hit.jokerIdx, 0));
        consider(buildJokerPopLayout(params, hit.unit, hit.jokerIdx, 1));
    }

    // Merge only with the meld(s) the player is dropping on/near; inside it, try
    // every valid insertion offset (the block may snap along the meld, e.g. to
    // append at the far end of a long run).
    for (const unit of mergeUnits) {
        for (let offset = 0; offset <= unit.ids.length; offset++) {
            consider(buildMergeLayout(params, unit, offset, 0));
            consider(buildMergeLayout(params, unit, offset, 1));
        }
    }

    // Displacements keep the block within the snap window around the drop cell.
    const first = Math.max(0, dropCol - SNAP_WINDOW);
    const last = Math.min(BOARD_COLS - blockLen, dropCol + SNAP_WINDOW);
    for (let blockStart = first; blockStart <= last; blockStart++) {
        consider(buildDisplaceLayout(params, blockStart, 0));
        consider(buildDisplaceLayout(params, blockStart, 1));
        consider(buildDisplaceLeftLayout(params, blockStart, 0));
        consider(buildDisplaceLeftLayout(params, blockStart, 1));
    }
    return best;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

// Pure: computes the drag plan for a placement. Returns
//   {patch, movedIds}  on success (patch = only the changed positions),
//   null               when the placement is invalid.
// `movedIds` are the stationary tiles the preview/heuristic moves (not the
// dragged block), used for the live "this combination will move" highlight.
function planFromPatch(patch, movingKeySet) {
    if (!patch) return null;
    return {
        patch,
        movedIds: Object.keys(patch).filter((id) => !movingKeySet.has(id)),
    };
}

function computeMovePlan(G, ctx, playerID, tileId, col, row, destGridId, selectedTiles) {
    const base = analyzePlacement(G, ctx, playerID, tileId, col, row, destGridId, selectedTiles);
    if (base === null) return null;

    const legacyPlan = planFromPatch(base.legacyPatch, base.movingKeySet);

    // Hand layouts and the kill switch keep the exact legacy behaviour.
    if (!REFLOW_ENABLED || base.destGridId !== BOARD_GRID_ID) return legacyPlan;

    const cells = buildBoardCells(base.tilePositions, base.movingKeySet);
    const protectedUnits = extractUnits(cells, base.row).filter((unit) => validIds(unit.ids));
    if (protectedUnits.length === 0) return legacyPlan;

    const dropEnd = base.col + base.movingIds.length - 1;
    const legacyIntact = base.legacyPatch !== null
        && legacyKeepsUnitsIntact(base.tilePositions, base.legacyPatch, base.row, protectedUnits);

    // Joker pop-out: hovering a valid tile over a joker inside a combination pops
    // the joker out even when the legacy push would keep the combination intact
    // (e.g. an end-of-run joker the push would simply extend). The intact legacy
    // plan stays the fallback below, so nothing that works today is rejected.
    const jokerHits = collectJokerHits(protectedUnits, base.col, dropEnd);
    if (legacyIntact && jokerHits.length === 0) return legacyPlan;

    // Only melds the block is dropped on/near are merge targets; anything else
    // in the row must not pull the block across the board.
    const mergeUnits = protectedUnits.filter((unit) =>
        unit.start <= dropEnd + SNAP_WINDOW && unit.end >= base.col - SNAP_WINDOW);

    const params = {
        cells,
        destRow: base.row,
        blockIds: base.movingIds,
        dropCol: base.col,
        tilePositions: base.tilePositions,
        flagsByTile: base.flagsByTile,
        protectedUnits,
        mergeUnits,
        jokerHits,
    };
    const best = searchBestLayout(params);
    if (best) return planFromPatch(best.patch, base.movingKeySet);
    return legacyIntact ? legacyPlan : null;
}

export {
    computeMovePlan,
    getMovingIds,
    placementFlags,
    rowShiftChanges,
    extractUnits,
};
