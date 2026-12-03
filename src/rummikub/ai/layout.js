import {BOARD_ROWS, BOARD_COLS, BOARD_GRID_ID} from "../constants.js";

// Board occupancy derived from G.tilePositions (board grid only). Returns
// BOARD_ROWS rows of BOARD_COLS cells; each cell is a numeric tile id or null.
// Shared by the solver (tie-break against the current layout) and the realiser.
export function getBoardRows(G) {
    const rows = Array.from({length: BOARD_ROWS}, () => Array(BOARD_COLS).fill(null));
    for (const tileId in G.tilePositions) {
        const pos = G.tilePositions[tileId];
        if (pos && pos.gridId === BOARD_GRID_ID && pos.row < BOARD_ROWS && pos.col < BOARD_COLS) {
            rows[pos.row][pos.col] = Number(tileId);
        }
    }
    return rows;
}
