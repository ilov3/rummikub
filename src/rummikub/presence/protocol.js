import {BOARD_COLS, BOARD_ROWS, HAND_COLS, HAND_ROWS} from '../constants.js';

// Presence protocol shared by the socket.io server (authoritative) and the client.
// Presence is an ephemeral side channel: nothing here ever touches G/ctx or the
// boardgame.io action log, so undo/redo, prevTilePositions and the bot's plan replay
// are unaffected.

export const PRESENCE_NS = '/presence';

export const EVENTS = {
    join: 'presence:join',
    leave: 'presence:leave',
    cursor: 'presence:cursor',
    drag: 'presence:drag',
    state: 'presence:state',
};

export const CURSOR_MIN_INTERVAL_MS = 50;   // ~20 Hz per socket
export const DRAG_MIN_INTERVAL_MS = 40;
export const CURSOR_TTL_MS = 5000;          // hide a cursor nobody refreshed
export const DRAG_TTL_MS = 4000;            // clear a drag nobody refreshed
export const SWEEP_INTERVAL_MS = 2000;

export const MAX_DRAG_IDS = 32;
// A reflow patch contains the dragged block plus every tile of the melds it
// rearranges (cascades and row lifts can legitimately exceed 64 entries).
export const MAX_DRAG_PATCH = 128;
export const MAX_NAME_LENGTH = 24;
export const MAX_ID_LENGTH = 64;

const TILE_ID_RE = /^\d{1,8}$/;

export const isTileId = (id) => TILE_ID_RE.test(String(id));

// Cursor positions travel as fractions of the board grid rect: the whole board scales
// with --cell-w, so fractions are viewport-independent. Anything outside the board is
// "no cursor" (null), which also keeps the protocol free of stale off-board pointers.
export function normalizeCursorPoint(clientX, clientY, rect) {
    if (!rect || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
    const {left, top, width, height} = rect;
    if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
    if (!(width > 0) || !(height > 0)) return null;
    const x = (clientX - left) / width;
    const y = (clientY - top) / height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return {x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000};
}

export function sanitizeCursor(point) {
    if (point == null) return null;
    const x = Number(point.x);
    const y = Number(point.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return {x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000};
}

const gridBounds = (gridId) => (gridId === 'h'
    ? {rows: HAND_ROWS, cols: HAND_COLS}
    : {rows: BOARD_ROWS, cols: BOARD_COLS});

// A drag payload is the sender's own preview patch (the exact computeMoveResult
// output, reduced to cell coordinates) plus the ids it is moving. Receivers merge it
// into their render positions, so they see exactly what the sender sees.
export function sanitizeDragPayload(drag) {
    if (drag == null) return null;
    const ids = Array.isArray(drag.ids)
        ? drag.ids.map(String).filter(isTileId).slice(0, MAX_DRAG_IDS)
        : [];
    const patch = {};
    let count = 0;
    if (drag.patch && typeof drag.patch === 'object') {
        for (const [id, pos] of Object.entries(drag.patch)) {
            if (count >= MAX_DRAG_PATCH) break;
            if (!isTileId(id) || !pos) continue;
            const gridId = pos.gridId;
            if (gridId !== 'b' && gridId !== 'h') continue;
            const row = Number(pos.row);
            const col = Number(pos.col);
            const {rows, cols} = gridBounds(gridId);
            if (!Number.isInteger(row) || !Number.isInteger(col)) continue;
            if (row < 0 || row >= rows || col < 0 || col >= cols) continue;
            patch[String(id)] = {gridId, row, col};
            count++;
        }
    }
    if (ids.length === 0 && Object.keys(patch).length === 0) return null;
    return {ids, patch};
}

export function sanitizeJoin(payload) {
    if (!payload || typeof payload !== 'object') return null;
    const matchID = typeof payload.matchID === 'string' ? payload.matchID.slice(0, MAX_ID_LENGTH) : null;
    const playerID = payload.playerID == null ? null : String(payload.playerID).slice(0, MAX_ID_LENGTH);
    if (!matchID || playerID === null) return null;
    const name = (typeof payload.name === 'string' ? payload.name : '').slice(0, MAX_NAME_LENGTH) || `Player ${playerID}`;
    const clientId = typeof payload.clientId === 'string' ? payload.clientId.slice(0, MAX_ID_LENGTH) : '';
    return {matchID, playerID, name, clientId};
}

// Tiny per-socket throttle with an injectable clock (tests drive it directly).
export function makeRateLimiter(minIntervalMs, now = Date.now) {
    let last = -Infinity;
    return {
        allow() {
            const t = now();
            if (t - last < minIntervalMs) return false;
            last = t;
            return true;
        },
        reset() {
            last = -Infinity;
        },
    };
}
