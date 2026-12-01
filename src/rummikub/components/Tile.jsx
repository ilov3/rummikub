import React, {useCallback, useState} from 'react';
import {useEffect} from "react";
import {FontAwesomeIcon} from "@fortawesome/react-fontawesome";
import {faSmileBeam} from "@fortawesome/free-solid-svg-icons";
import {getTileValue, isJoker, getTileColor} from "../util";
import {useDrag} from 'react-dnd';
import {getEmptyImage} from "react-dnd-html5-backend";
import useLongPress from "../hooks/useLongPress";
import {COLORS, TILE_WIDTH} from "../constants";


function getAbsolutePosition(relativePosition) {
    return {
        x: relativePosition.x * window.innerWidth,
        y: relativePosition.y * window.innerHeight,
    };
}

// Visual state is driven by CSS classes (see theme.css) rather than inline
// styles: inline styles would outrank the theme, and a state change must
// never move the tile box (the drag source rect depends on it).
function tileClassNames(isSelected, isDragging, isValid, newlyAdded) {
    let cls = 'tile tile-clickable';
    if (isSelected) cls += ' is-selected';
    if (isValid === true) cls += ' is-valid';
    else if (isValid === false) cls += ' is-invalid';
    if (newlyAdded) cls += ' is-new';
    if (isDragging) cls += ' is-ghost';
    return cls;
}

function TilePreview({tile, isSelected, isDragging, isValid, position, boardGriBoundingBox, index, newlyAdded}) {
    if (!tile) return null
    let val = isJoker(tile) ? <FontAwesomeIcon icon={faSmileBeam}/> : getTileValue(tile)
    return (
        <div className={tileClassNames(isSelected, isDragging, isValid, newlyAdded)}>
            <div className={"tile-text " + (isJoker(tile) ? "tile-joker" : "tile-" + COLORS[getTileColor(tile)])}>{val}</div>
        </div>
    )
}

function getTileWidth() {
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
    return (TILE_WIDTH * viewportWidth) / 100;
}

function getTileStyle(selected, isDragging, isValid, position, index, newlyAdded) {
    let backgroundColor = ''
    let border = ''
    let borderColor = ''
    if (isValid === true) {
        backgroundColor = 'rgba(159,255,113,0.68)'
    } else if (isValid === false) {
        backgroundColor = 'rgba(255,174,174,0.88)'
    }

    if (selected) {
        backgroundColor = '#c0c0c0'
        border = '2px solid'
        borderColor = '#6416ff'
    }

    if (newlyAdded === true) {
        backgroundColor = 'rgba(255,199,78,0.88)'
    }

    let result = {
        backgroundColor: backgroundColor,
        opacity: isDragging ? 0.5 : 1,
        fontSize: 25,
        fontWeight: 'bold',
        cursor: 'move',
        border: border,
        borderColor: borderColor,
    }
    if (position) {
        let absPos = getAbsolutePosition(position)
        result.position = 'absolute'
        result.left = absPos.x + index * getTileWidth()
        result.top = absPos.y
    }

    return result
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
            newlyAdded={newlyAdded?.includes(parseInt(tile))}
        />
    </div>
}


export default Tile
export {TilePreview}