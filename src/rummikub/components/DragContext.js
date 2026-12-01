import {createContext, useContext} from "react";

// {id, origin} of the tile currently being dragged, or null.
// id: string tile id (null when nothing is dragged).
// origin: the cell {gridId, row, col} where the drag STARTED — a snapshot,
// because the live G can change mid-drag (turn timeout, opponent updates)
// and the dragged tile's node must stay anchored in its original cell.
const DragContext = createContext(null);

function useDraggedTile() {
    return useContext(DragContext);
}

export default DragContext;
export {useDraggedTile};
