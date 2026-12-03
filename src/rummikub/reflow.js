import {
    BOARD_COLS,
    BOARD_GRID_ID,
    BOARD_ROWS,
    HAND_COLS,
    HAND_GRID_ID,
    HAND_ROWS,
    REFLOW_ENABLED,
} from "./constants.js";
import {isSequenceValidQuiet} from "./util.js";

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
        tilePositions, flagsByTile, protectedUnits,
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
        verticalMoves: relocations.length,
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

    // `work` is only read by findVerticalSlot, which scans rows other than the
    // destination row: the pre-shift cells it still holds for this row are
    // therefore never consulted for a slot.
    const work = cloneCells(cells);
    const relocations = [];
    // Next unit may merge into the extended span when that is valid (0), or must
    // stay one empty cell clear of it (1). finalizeLayout validates the merge.
    let cur = mergedEnd + 1 + gapAfterMerged;
    for (const other of extractUnits(cells, destRow)) {
        if (other.end <= unit.end) continue;
        const row = destRow;
        const start = Math.max(other.start, cur);
        const len = other.ids.length;
        if (start + len > BOARD_COLS) {
            const slot = findVerticalSlot(work, destRow, len, other.start);
            if (!slot) return null;
            for (let col = other.start; col <= other.end; col++) work[destRow][col] = null;
            for (let i = 0; i < len; i++) work[slot.row][slot.col + i] = other.ids[i];
            for (let i = 0; i < len; i++) placements.set(other.ids[i], {row: slot.row, col: slot.col + i});
            relocations.push({unit: other, row: slot.row, col: slot.col});
            continue;
        }
        for (let i = 0; i < len; i++) {
            const newCol = start + i;
            if (newCol !== tilePositions[other.ids[i]].col) {
                placements.set(other.ids[i], {row, col: newCol});
            }
        }
        cur = start + len + 1;
    }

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
    // See buildMergeLayout: findVerticalSlot never looks at the destination row,
    // so its stale pre-shift cells in `work` are irrelevant.
    const work = cloneCells(cells);

    // Minimum start for the first unit after the block: 0 empty cells (adjacent,
    // only accepted when the span validates) or 1 empty cell (kept apart).
    let cur = blockStart + blockLen + gapAfterBlock;
    for (const unit of extractUnits(cells, destRow)) {
        if (unit.end < blockStart) continue; // before the block: untouched
        const len = unit.ids.length;
        const start = Math.max(unit.start, cur);
        if (start + len > BOARD_COLS) {
            const slot = findVerticalSlot(work, destRow, len, unit.start);
            if (!slot) return null;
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
        cur = start + len + 1;
    }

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
    const {blockIds, dropCol, mergeUnits} = params;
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

    if (base.legacyPatch && legacyKeepsUnitsIntact(base.tilePositions, base.legacyPatch, base.row, protectedUnits)) {
        return legacyPlan;
    }

    // Only melds the block is dropped on/near are merge targets; anything else
    // in the row must not pull the block across the board.
    const dropEnd = base.col + base.movingIds.length - 1;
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
    };
    const best = searchBestLayout(params);
    if (!best) return null;
    return planFromPatch(best.patch, base.movingKeySet);
}

export {
    computeMovePlan,
    getMovingIds,
    placementFlags,
    rowShiftChanges,
    extractUnits,
};
