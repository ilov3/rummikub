import React, {useCallback, useState} from 'react';
import {useEffect} from "react";
import {FontAwesomeIcon} from "@fortawesome/react-fontawesome";
import {faSmileBeam} from "@fortawesome/free-solid-svg-icons";
import {getTileValue, isJoker, getTileColor} from "../util";
import {useDrag} from 'react-dnd';
import {getEmptyImage} from "react-dnd-html5-backend";
import useLongPress from "../hooks/useLongPress";
import {COLORS} from "../constants";


// Visual state is driven by CSS classes (see theme.css) rather than inline
// styles: inline styles would outrank the theme, and a state change must
// never move the tile box (the drag source rect depends on it).
function tileClassNames(isSelected, isDragging, isValid, newlyAdded, willMove) {
    let cls = 'tile tile-clickable';
    if (isSelected) cls += ' is-selected';
    if (isValid === true) cls += ' is-valid';
    else if (isValid === false) cls += ' is-invalid';
    if (newlyAdded) cls += ' is-new';
    if (willMove) cls += ' is-shifting';
    if (isDragging) cls += ' is-ghost';
    return cls;
}

function TilePreview({tile, isSelected, isDragging, isValid, newlyAdded, willMove}) {
    if (!tile) return null
    let val = isJoker(tile) ? <FontAwesomeIcon icon={faSmileBeam}/> : getTileValue(tile)
    // Jokers are physical tiles too (one red, one black), so they use their own
    // color class instead of a shared gold joker style — that keeps the two
    // jokers distinguishable on the board and in the rack.
    return (
        <div className={tileClassNames(isSelected, isDragging, isValid, newlyAdded, willMove)}>
            <div className={"tile-text tile-" + COLORS[getTileColor(tile)]}>{val}</div>
        </div>
    )
}

export function Tile({
                         tile,
                         canDnD,
                         isSelected,
                         isValid,
                         handleTileSelection,
                         onTileDragEnd,
                         handleLongPress,
                         onLongPressMouseUp,
                         selectedTiles,
                         newlyAdded,
                         willMove,
                         hidden
                     }) {
    const longPressTimeout = 250
    const [longPressTriggered, setLongPress] = useState(false)
    const [{isDragging}, drag, preview] = useDrag(function () {
        return {
            type: 'tile',
            item: function (monitor) {
                return {id: tile};
            },
            end: function (draggedItem, monitor) {
                let didDrop = monitor.didDrop()
                if (didDrop) {
                    onTileDragEnd()
                }
            },
            canDrag: () => {
                return canDnD
            },
            collect: monitor => ({
                isDragging: monitor.getItem()?.id === tile,
            }),
        }
    }, [canDnD, selectedTiles])
    useEffect(() => {
        preview(getEmptyImage(), {captureDraggingState: true});
    }, [preview]);

    const onLongPress = (e) => {
        if (e.altKey || e.optionKey) {
            handleLongPress(tile, longPressTimeout)
        }
    };

    const onClick = useCallback((e) => {
        if (longPressTriggered) {
            console.log('CLEARING AFTER LONGPRESS')
            setLongPress(false)
            return
        }
        if (!(e.altKey || e.optionKey)) {
            handleTileSelection(tile, e.shiftKey, e.ctrlKey || e.metaKey)
        }
    }, [longPressTriggered, handleTileSelection])

    function onMouseUp() {
        onLongPressMouseUp()
    }

    const defaultOptions = {
        shouldPreventDefault: false,
        delay: longPressTimeout,
    };
    const longPressEvent = useLongPress(onLongPress, onMouseUp, longPressTriggered, setLongPress, defaultOptions);

    return <div
        onClick={onClick}
        {...longPressEvent}
        ref={drag}
        id={tile}
        style={hidden ? {visibility: 'hidden', position: 'absolute'} : undefined}>
        <TilePreview
            tile={tile}
            isSelected={isSelected}
            isDragging={isDragging}
            isValid={isValid}
            willMove={willMove}
            newlyAdded={newlyAdded?.includes(parseInt(tile))}
        />
    </div>
}


export default Tile
export {TilePreview}