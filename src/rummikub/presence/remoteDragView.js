import {BOARD_GRID_ID} from '../constants.js';

// Merge the drag previews other players are broadcasting into this client's render
// positions. A remote drag carries the sender's own computeMoveResult patch (cell
// coordinates), so the result is exactly what the sender sees even if this client's G
// is one update behind.
//
// Only board placements are rendered: a drag inside a player's own rack is private.
// ghostIds are the tiles that should be drawn as non-interactive ghosts — the dragged
// ids only, not the neighbours that shift to make room (matching the sender, where
// only the moving tiles are ghosted). shiftedIds are those neighbours: the stationary
// tiles the reflow rearranges, highlighted at their destination like our own preview.
export function buildRemoteDragView(tilePositions, remotes) {
    const positions = {...tilePositions};
    const ghostIds = new Set();
    const shiftedIds = new Set();
    if (!remotes || remotes.length === 0) return {positions, ghostIds, shiftedIds};

    const ordered = remotes
        .filter((remote) => remote && remote.drag)
        .sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));

    for (const remote of ordered) {
        const ids = Array.isArray(remote.drag.ids) ? remote.drag.ids : [];
        const dragged = new Set(ids.map(String));
        const patch = remote.drag.patch || {};
        for (const [id, pos] of Object.entries(patch)) {
            if (!pos || pos.gridId !== BOARD_GRID_ID) continue;
            // Only tiles that exist for us can be previewed: a stale/forged patch must
            // never conjure a phantom tile onto the board.
            if (!tilePositions[id]) continue;
            positions[id] = {
                id: Number.isNaN(Number(id)) ? id : Number(id),
                gridId: pos.gridId,
                row: pos.row,
                col: pos.col,
                playerID: null,
                tmp: true,
            };
            // Everything else in the patch is a stationary tile the sender's reflow
            // moves. It is best-effort: a truncated patch simply highlights less.
            if (!dragged.has(id)) shiftedIds.add(String(id));
        }
        for (const id of ids) {
            const key = String(id);
            const pos = positions[key];
            if (pos && pos.gridId === BOARD_GRID_ID) ghostIds.add(key);
        }
    }
    return {positions, ghostIds, shiftedIds};
}
