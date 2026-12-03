import GridSlot from "./GridSlot";
import React from "react";
import {Tile, TilePreview} from "./Tile.jsx";
import {useDraggedTile} from "./DragContext";
import {getMovingIds} from "../moves";

// Cell sizes come from theme.css (--cell-w / --cell-h) so the grid, the tiles
// and the drag-layer ghosts all share one sizing model.
const Centered = function ({cols, children}) {
    return <div
        style={{
            "width": `calc(${cols} * var(--cell-w))`,
            "margin": `0 auto`,
        }}
    >{children}</div>
}

const Grid = function ({cols, rows, children}) {
    return <div
        className='grid-container'
        style={{
            "gridTemplateColumns": `repeat(${cols}, var(--cell-w))`,
            "gridTemplateRows": `repeat(${rows}, var(--cell-h))`,
        }}>{children}</div>
}

const GridContainer = function ({
                                     tiles2dArray,
                                     rows,
                                     cols,
                                     canDnD,
                                     gridId,
                                     validTiles,
                                     highlightTiles,
                                     selectedTiles,
                                     moveTiles,
                                     onTileDragEnd,
                                     onLongPressMouseUp,
                                     handleLongPress,
                                     handleTileSelection,
                                     setHoverPosition,
                                     newlyAdded,
                                     remoteMovingIds,
                                     shiftedIds,
                                     dropInvalid
                                 }) {
    // tiles2dArray is the render source: the live drag preview while hovering a
    // drop target, otherwise the real positions. dragOrigin is the cell where
    // the drag started (a snapshot from DragContext, not live G).
    const draggedTile = useDraggedTile();
    const draggedTileId = draggedTile ? draggedTile.id : null;
    const dragOrigin = draggedTile ? draggedTile.origin : null;

    // Tiles the current preview rearranges (whole melds that shift or jump rows).
    // Highlighted at their destination so the player sees what will move.
    const shiftedSet = new Set((shiftedIds || []).map(String));

    const tileProps = (tile) => ({
        tile,
        canDnD,
        isSelected: tile && selectedTiles.includes(tile),
        isValid: tile && highlightTiles ? validTiles.includes(tile) : undefined,
        willMove: !!tile && shiftedSet.has(String(tile)),
        onTileDragEnd,
        handleTileSelection,
        handleLongPress,
        onLongPressMouseUp,
        selectedTiles,
        newlyAdded,
    });

    // The tiles that will move with the drag (the whole selection when the
    // grabbed tile is part of one), matching moveTiles' own rule. Remote players'
    // in-flight drags are ghosted the same way, without being draggable.
    const movingIds = draggedTileId
        ? getMovingIds(draggedTileId, selectedTiles).map(String)
        : [];
    const movingSet = new Set([...movingIds, ...(remoteMovingIds || []).map(String)]);

    let gridItems = []
    let key = 0
    for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
            let tile = tiles2dArray[y] && tiles2dArray[y][x]
            const isOrigin = dragOrigin
                && dragOrigin.gridId === gridId && dragOrigin.row === y && dragOrigin.col === x;

            // Always render an array of keyed tiles so React matches tile nodes
            // by id across renders (a tile moving cells must not remount the
            // active drag source).
            let gridItem;
            if (isOrigin) {
                // The dragged tile stays mounted in its origin cell (hidden when
                // the preview puts another tile there), or the drag could break
                // when its node unmounts mid-drag.
                const children = [<Tile
                    key={draggedTileId}
                    {...tileProps(draggedTileId)}
                    hidden={!tile || String(tile) !== String(draggedTileId)}
                />];
                if (tile && String(tile) !== String(draggedTileId)) {
                    if (movingSet.has(String(tile))) {
                        // Another moving tile landing here: a ghost too.
                        children.push(<TilePreview key={tile} tile={tile} isDragging/>);
                    } else {
                        children.push(<Tile key={tile} {...tileProps(tile)} />);
                    }
                }
                gridItem = children;
            } else if (tile) {
                if (movingSet.has(String(tile))) {
                    // Destination cell of a moving tile: a non-draggable ghost.
                    gridItem = [<TilePreview key={tile} tile={tile} isDragging/>];
                } else {
                    gridItem = [<Tile key={tile} {...tileProps(tile)} />];
                }
            } else {
                gridItem = [];
            }

            let gridSlot = <GridSlot
                tile={tile}
                col={x}
                row={y}
                key={key}
                moveTiles={moveTiles}
                gridId={gridId}
                canDnD={canDnD}
                selectedTiles={selectedTiles}
                gridItem={gridItem}
                setHoverPosition={setHoverPosition}
                dropInvalid={dropInvalid}
            />
            gridItems.push(gridSlot)
            key++
        }
    }
    return (
        <Centered cols={cols}>
            <Grid cols={cols} rows={rows}>{gridItems}</Grid>
        </Centered>
    )
}


export default GridContainer
