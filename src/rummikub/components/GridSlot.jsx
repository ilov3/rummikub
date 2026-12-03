import {useDrop} from 'react-dnd';

const GridSlot = ({
                      tile,
                      col,
                      row,
                      moveTiles,
                      gridId,
                      canDnD,
                      selectedTiles,
                      gridItem,
                      setHoverPosition,
                      dropInvalid,
                  }) => {
    const [{isOver}, drop] = useDrop(() => ({
        accept: 'tile',
        drop: (tileIdObj) => {
            console.debug(`DROP ACTION: ${gridId}::${col}::${row}`, selectedTiles, Date.now());
            moveTiles(col, row, gridId, tileIdObj, selectedTiles);
            setHoverPosition(prev => (prev.gridId ? {} : prev));
        },
        hover: (item, monitor) => {
            if (!monitor.canDrop()) {
                setHoverPosition(prev => (prev.gridId ? {} : prev));
                return;
            }
            // bail out when nothing changed to avoid re-rendering on every mouse move
            setHoverPosition(prev =>
                prev.gridId === gridId && prev.row === row && prev.col === col && prev.dragId === item.id
                    ? prev
                    : {col, row, gridId, dragId: item.id});
        },
        canDrop: () => canDnD,
        collect: (monitor) => ({isOver: monitor.isOver()}),
    }), [col, row, gridId, canDnD, moveTiles, selectedTiles]);

    const dropClass = canDnD && isOver
        ? (dropInvalid ? ' is-drop-invalid' : (!tile ? ' is-drop-target' : ''))
        : '';

    return (<div
        ref={drop}
        className={`grid-item${dropClass}`}>
        {gridItem}
    </div>);
};


export default GridSlot
