import {BOARD_GRID_ID, BOARD_COLS, BOARD_ROWS, HAND_GRID_ID} from "../constants.js";
import {isSequenceValidQuiet, isJoker} from "../util.js";
import {getBoardRows} from "./layout.js";
import {getBoardSequences} from "./sequences.js";
import {jsTileType} from "./candidateSets.js";

// Turn the ILP's selected candidate melds (type multisets) into a concrete sequence
// of moveTiles actions that realise a valid board.
//
// The selected melds collectively cover the whole table plus the newly moved hand
// tiles (the solver's equality constraint guarantees this). We assign concrete
// physical tile ids (board tiles first, then hand tiles — except on the first move,
// where the solver ignored the table so only hand tiles may be used), and then
// realise each meld with the least churn:
//
//   * intact     — already a contiguous board sequence: leave in place.
//   * extension  — a board sequence plus extra *hand* tiles on one side: place just
//                  the extras adjacent to the sequence (left inserts shift the run
//                  right, matching moveTiles semantics).
//   * otherwise  — rearrange the whole meld into ANY free run on the board (not just
//                  fully-empty rows). This is what lets the solver's optimal repartition
//                  fit even when every row already has tiles: the board is rearranged
//                  freely so all selected combos can be laid out.
//
// Every placement is simulated exactly as moveTiles would apply it (including the
// row shift) and rejected if the row block it lands in would stop being a valid
// sequence: a left insert closes the 1-cell gap after the run, which can merge it
// into the next meld of the row. The finished layout is checked against the game's
// own `isSequenceValid` before it is returned, so an unrealisable solve falls back
// instead of ending the turn on an invalid board (which the game punishes by drawing).
//
// Returns {actions: [{move, args}, ...]} or null when the layout cannot be realised
// (caller falls back to the heuristic planner).

function buildPools(G, playerID) {
    const boardPool = new Map();
    const handPool = new Map();
    const boardIds = new Set();
    for (const [tileId, pos] of Object.entries(G.tilePositions)) {
        if (!pos) continue;
        const id = Number(tileId);
        const type = jsTileType(id);
        if (pos.gridId === BOARD_GRID_ID) {
            boardIds.add(id);
            if (!boardPool.has(type)) boardPool.set(type, []);
            boardPool.get(type).push(id);
        } else if (pos.gridId === HAND_GRID_ID && pos.playerID === String(playerID)) {
            if (!handPool.has(type)) handPool.set(type, []);
            handPool.get(type).push(id);
        }
    }
    return {boardPool, handPool, boardIds};
}

// True if `meldIds` (a multiset) matches a contiguous segment of a current board row.
function isIntact(meldIds, seqs) {
    const mSet = new Set(meldIds);
    for (const M of seqs) {
        if (M.tiles.length < meldIds.length) continue;
        for (let i = 0; i + meldIds.length <= M.tiles.length; i++) {
            let ok = true;
            for (let k = 0; k < meldIds.length; k++) {
                if (!mSet.has(Number(M.tiles[i + k]))) { ok = false; break; }
            }
            if (ok) return true;
        }
    }
    return false;
}

function rangeEmpty(grid, row, startCol, endCol) {
    for (let c = startCol; c <= endCol; c++) {
        if (grid[row][c] !== null) return false;
    }
    return true;
}

// Simulate moves.rowShiftChanges on the simulated grid: insert `by` free cells at
// `startCol`, pushing every tile at col >= startCol right by the minimal amount while
// preserving order. Returns false if any tile would be pushed past the last column.
function insertGapAndShift(grid, row, startCol, by) {
    const cells = grid[row];
    const cols = [];
    for (let c = startCol; c < BOARD_COLS; c++) if (cells[c] !== null) cols.push(c);
    let minAllowed = startCol + by;
    const newCols = [];
    for (const c of cols) {
        const nc = c < minAllowed ? minAllowed : c;
        if (nc >= BOARD_COLS) return false;
        minAllowed = nc + 1;
        newCols.push(nc);
    }
    for (let i = cols.length - 1; i >= 0; i--) {
        const from = cols[i], to = newCols[i];
        if (to !== from) { cells[to] = cells[from]; cells[from] = null; }
    }
    return true;
}

// Remove a tile (by id) from the simulated grid (no-op when it is not on the board).
function removeTile(grid, id) {
    const target = Number(id);
    for (let r = 0; r < BOARD_ROWS; r++) {
        const row = grid[r];
        for (let c = 0; c < BOARD_COLS; c++) {
            if (row[c] === target) { row[c] = null; return; }
        }
    }
}

// A run of `len` empty cells at (row, col) with a 1-cell clearance on each side, so
// the placed meld can never merge into an adjacent sequence. The last column has no
// right clearance requirement (edge of the board).
function segmentFits(grid, row, col, len) {
    if (col < 0 || col + len > BOARD_COLS) return false;
    for (let i = 0; i < len; i++) if (grid[row][col + i] !== null) return false;
    if (col > 0 && grid[row][col - 1] !== null) return false;
    if (col + len < BOARD_COLS && grid[row][col + len] !== null) return false;
    return true;
}

// The contiguous block of a grid row that contains `col` (the ids, left to right).
function blockAt(cells, col) {
    let start = col;
    while (start > 0 && cells[start - 1] !== null) start--;
    let end = col;
    while (end + 1 < cells.length && cells[end + 1] !== null) end++;
    const ids = [];
    for (let c = start; c <= end; c++) ids.push(cells[c]);
    return ids;
}

// isSequenceValid logs per-tile debug output (and recurses on joker layouts); the
// layout search validates speculatively many times, so silence it like the candidate
// enumeration does.
function validBlock(ids) {
    return isSequenceValidQuiet(ids);
}

// Apply `place` to grid row `rowIndex` and keep it only if the block the placement
// touches is still a valid sequence. `place` returns false when the placement is
// impossible (e.g. a shift would fall off the board). Rejecting a candidate rolls the
// whole row back — including any shift it caused — so the caller can try the next one.
function tryPlaceRow(grid, rowIndex, col, place) {
    const backup = grid[rowIndex].slice();
    if (place() && validBlock(blockAt(grid[rowIndex], col))) return true;
    grid[rowIndex] = backup;
    return false;
}

// Place a whole meld (already in sequence order) into a free run anywhere on the
// board. First pass appends on rows that still have their cursor free (keeps the
// classic "one meld after another" layout); second pass falls back to any free run
// with clearance, so a fully occupied board can still be rearranged. `rowFill`
// persists across melds so blocks never overlap. Returns {row, col} or null.
function placeInFreeRun(grid, meld, rowFill) {
    const len = meld.length;
    const placeAt = (row, col) => {
        for (let k = 0; k < len; k++) grid[row][col + k] = Number(meld[k]);
        return true;
    };
    for (let r = 0; r < BOARD_ROWS; r++) {
        const start = rowFill[r] || 0;
        if (segmentFits(grid, r, start, len) && tryPlaceRow(grid, r, start, () => placeAt(r, start))) {
            rowFill[r] = start + len + 1; // reserve a 1-cell gap after the block
            return {row: r, col: start};
        }
    }
    for (let r = 0; r < BOARD_ROWS; r++) {
        for (let c = 0; c + len <= BOARD_COLS; c++) {
            if (segmentFits(grid, r, c, len) && tryPlaceRow(grid, r, c, () => placeAt(r, c))) {
                rowFill[r] = Math.max(rowFill[r] || 0, c + len + 1);
                return {row: r, col: c};
            }
        }
    }
    return null;
}

// Try to realise `meld` as a single-sided extension of an existing board sequence,
// moving only the extra hand tiles. Returns the actions (and mutates `grid`) or null.
function tryExtend(meld, seqs, boardIds, grid) {
    for (const M of seqs) {
        const Mt = M.tiles.map(Number);
        if (Mt.length >= meld.length) continue; // needs at least one extra tile
        outer:
        for (let i = 0; i + Mt.length <= meld.length; i++) {
            for (let k = 0; k < Mt.length; k++) {
                if (Mt[k] !== meld[i + k]) continue outer;
            }
            const left = meld.slice(0, i);
            const right = meld.slice(i + Mt.length);
            // Both-side extensions are rare and interact through the shift; defer them
            // to a full rearrangement.
            if (left.length > 0 && right.length > 0) continue;
            // Extras must be new (hand) tiles, otherwise this is a rearrange.
            if ([...left, ...right].some((id) => boardIds.has(Number(id)))) continue;

            if (left.length > 0) {
                // A left insert before a joker-headed sequence would drop the extras
                // ON the joker's cell: the reflow planner then re-plans around the
                // joker (pop/merge rescue) instead of the plain right shift the bot
                // simulated, so the queued plan can diverge and strand the joker —
                // an invalid endTurn costs the bot a two-tile draw. Drop the extras
                // in the free space immediately left of the sequence instead: no
                // shift, the same final layout, and the drop span never touches the
                // joker cell. When that space is not free with clearance, fall
                // through to the whole-meld rearrangement (free span, safe).
                // Invariant: realize never emits a drop covering a joker cell of a
                // protected unit.
                if (isJoker(Number(M.tiles[0]))) {
                    const dropCol = M.startCol - left.length;
                    const free = dropCol >= 0
                        && rangeEmpty(grid, M.row, dropCol, M.startCol - 1)
                        && (dropCol === 0 || grid[M.row][dropCol - 1] === null);
                    if (!free) continue;
                    const placed = tryPlaceRow(grid, M.row, dropCol, () => {
                        for (let k = 0; k < left.length; k++) grid[M.row][dropCol + k] = Number(left[k]);
                        return true;
                    });
                    if (!placed) continue;
                    return [{move: 'moveTiles', args: [dropCol, M.row, BOARD_GRID_ID, {id: left[0]}, left]}];
                }
                // Insert before M: moveTiles shifts M (and anything after it) right.
                const placed = tryPlaceRow(grid, M.row, M.startCol, () => {
                    if (!insertGapAndShift(grid, M.row, M.startCol, left.length)) return false;
                    for (let k = 0; k < left.length; k++) grid[M.row][M.startCol + k] = Number(left[k]);
                    return true;
                });
                if (!placed) continue;
                return [{move: 'moveTiles', args: [M.startCol, M.row, BOARD_GRID_ID, {id: left[0]}, left]}];
            }
            if (right.length > 0) {
                // Append after M. Require a gap (or the grid edge) after the block so
                // the extended run doesn't merge into a following sequence.
                const col = M.endCol + 1;
                if (col + right.length > BOARD_COLS) continue;
                const placed = tryPlaceRow(grid, M.row, col, () => {
                    if (!rangeEmpty(grid, M.row, col, col + right.length - 1)) return false;
                    if (col + right.length < BOARD_COLS && grid[M.row][col + right.length] !== null) return false;
                    for (let k = 0; k < right.length; k++) grid[M.row][col + k] = Number(right[k]);
                    return true;
                });
                if (!placed) continue;
                return [{move: 'moveTiles', args: [col, M.row, BOARD_GRID_ID, {id: right[0]}, right]}];
            }
        }
    }
    return null;
}

export function realizeMove(G, playerID, selectedSets, opts = {}) {
    const useBoard = opts.useBoard !== false;
    const {boardPool, handPool, boardIds} = buildPools(G, playerID);
    const grid = getBoardRows(G);

    // Assign physical ids, preserving each meld's valid tile order.
    const physicalSets = [];
    for (const set of selectedSets) {
        const phys = [];
        for (const type of set.types) {
            let pool = useBoard ? boardPool.get(type) : null;
            if (pool && pool.length) { phys.push(pool.pop()); continue; }
            pool = handPool.get(type);
            if (pool && pool.length) { phys.push(pool.pop()); continue; }
            return null; // inconsistent solve (shouldn't happen)
        }
        physicalSets.push(phys);
    }

    const actions = [];
    const rowFill = {};
    for (const meld of physicalSets) {
        const seqs = getBoardSequences(grid);
        if (isIntact(meld, seqs)) continue; // untouched: stays in place
        const extension = tryExtend(meld, seqs, boardIds, grid);
        if (extension) {
            actions.push(...extension);
            continue;
        }

        // Rearrange the whole meld into a free run. Vacate its board tiles first so
        // the search sees the cells the move is about to free.
        for (const id of meld) removeTile(grid, id);
        const seg = placeInFreeRun(grid, meld, rowFill);
        if (!seg) return null; // no room anywhere -> fallback
        actions.push({move: 'moveTiles', args: [seg.col, seg.row, BOARD_GRID_ID, {id: meld[0]}, meld]});
    }
    // Belt and braces: never hand the bot a layout the game would reject (an invalid
    // board at endTurn costs the player a two-tile draw). The per-placement checks
    // above should already guarantee this.
    for (const cells of grid) {
        let block = [];
        for (const cell of cells) {
            if (cell === null) {
                if (block.length > 0 && !validBlock(block)) return null;
                block = [];
            } else {
                block.push(cell);
            }
        }
        if (block.length > 0 && !validBlock(block)) return null;
    }
    return {actions};
}
