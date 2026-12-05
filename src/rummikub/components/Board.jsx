import React, {useState, useCallback, useRef, useEffect, useLayoutEffect, useMemo} from "react";
import GridContainer from "./GridContainer";
import {DndProvider, useDragLayer} from 'react-dnd'
import {HTML5Backend} from 'react-dnd-html5-backend'
import {
    HAND_GRID_ID, BOARD_GRID_ID, BOARD_ROWS, BOARD_COLS, HAND_ROWS, HAND_COLS
} from "../constants";
import Sidebar from "./Sidebar";
import {extractSeqs, isBoardHasNewTiles, isBoardValid} from "../moveValidation";
import {buildGridsFromTilePositions, getHandsTilesGrid, isSequenceValid} from "../util";
import TileDragLayer from "./TileDragLayer";
import GameOverModal from "./GameOverModal";
import {handleTileSelection, handleLongPress, getPreviewPlan} from "../boardUtil";
import DragContext from "./DragContext";
import _ from "lodash";
import {getMovingIds} from "../moves";
import {usePresence} from "../presence/usePresence";
import {buildRemoteDragView} from "../presence/remoteDragView";
import PresenceLayer from "./PresenceLayer";
import {serverNow} from "../serverClock";
import {useGameSounds} from "../sound/useGameSounds";
import {soundEngine} from "../sound/soundEngine";

// Drag-start `pick` (DragTracker below) and cell-change `move` ticks share one
// throttle clock: only one drag is active app-wide at a time, and the first
// hover right after pickup must not double-cue with the pick (the pointer is
// already over a drop target when the drag begins). Module-level on purpose —
// both cues live in different components of this file.
const dragCueState = {lastAt: -Infinity};
const DRAG_TICK_MIN_GAP_MS = 90;

// Must be rendered inside the DndProvider. Tracks the dragged tile (published
// via DragContext so grids can keep its node mounted) and clears the hover
// preview when the drag ends or the cursor leaves all drop targets.
const DragTracker = function ({G, clearHover, children}) {
    const {item, isDragging, overAny} = useDragLayer((monitor) => ({
        item: monitor.getItem(),
        isDragging: monitor.isDragging(),
        overAny: monitor.getTargetIds().length > 0,
    }));
    const draggedTileId = isDragging && item ? String(item.id) : null;

    // Snapshot the origin cell on the first render of the drag. The live G can
    // change mid-drag (turn timeout, opponent update, resync), so the anchor
    // must stay in the cell where the drag began rather than tracking G.
    const dragOrigin = useRef(null);
    const dragInfo = useMemo(() => {
        if (!draggedTileId) {
            dragOrigin.current = null;
            return null;
        }
        if (!dragOrigin.current) {
            const pos = G.tilePositions[draggedTileId];
            dragOrigin.current = pos ? {gridId: pos.gridId, row: pos.row, col: pos.col} : null;
        }
        return {id: draggedTileId, origin: dragOrigin.current};
    }, [draggedTileId, G]);

    // useLayoutEffect so the preview clears before the browser paints the
    // frame where isDragging just became false (no one-frame flash).
    const wasDragging = useRef(false);
    useLayoutEffect(() => {
        if (!wasDragging.current && isDragging) {
            // Wooden lift-tick when a drag begins (client-side UI cue, like the
            // invalid-drop thud — not a state transition). Stamps the shared
            // throttle so the first hover tick doesn't double-cue.
            soundEngine.play('pick');
            dragCueState.lastAt = performance.now();
        }
        if (isDragging && !overAny) clearHover();
        if (wasDragging.current && !isDragging) clearHover();
        wasDragging.current = isDragging;
    }, [isDragging, overAny, clearHover]);

    return (
        <DragContext.Provider value={dragInfo}>
            {children}
        </DragContext.Provider>
    );
}

// `_stateID` is boardgame.io's top-level state counter (a sibling of G/ctx on
// the state object) — the Client spreads it onto the board; the sound layer
// uses it to detect socket resyncs.
const RummikubBoard = function ({G, ctx, moves, playerID, matchData, matchID, events, onPlayAgain, _stateID, presenceEnabled = true, serverClock = true}) {
    console.log('RENDER BOARD')
    const [recentlyDrawnTiles, setRecentlyDrawnTiles] = useState([]);

    // Practice runs the game engine in this browser, so its deadlines use the
    // local clock; online matches use the server-aligned clock (a skew would
    // otherwise show the wrong countdown and end turns early).
    const clockNow = serverClock ? serverNow : Date.now;

    useEffect(() => {
        if (playerID === '0' && ctx.phase === 'playersJoin' && _.every(matchData, (item) => item.name)) {
            console.log('ALL PLAYERS JOINED', new Date())
            events.endPhase()
        }
    }, [matchData])

    useEffect(() => {
        if (G.recentlyDrawnTiles?.length) {
            setRecentlyDrawnTiles(G.recentlyDrawnTiles);

            const timeout = setTimeout(() => {
                setRecentlyDrawnTiles([]);
                moves.clearRecentlyDrawnTiles({G, ctx});
            }, 800);

            return () => clearTimeout(timeout);
        }
    }, [G.recentlyDrawnTiles]);

    const [state, setState] = useState({selectedTiles: [], lastSelectedTileId: null})
    const [showInvalidTiles, setShowInvalidTiles] = useState(false);
    const [validTiles, setValidTiles] = useState([])
    const [hoverPosition, setHoverPosition] = useState({})
    let longPressTimeoutId = useRef(null)

    // SFX: placements/melds/draws/turn/game-over cues from state diffs (see
    // sound/soundEvents.js). The invalid-drop cue is wired in the drop handler
    // below, where the preview rejection is known.
    useGameSounds({G, ctx, playerID, _stateID})
    // Mirrors the latest preview plan and hover for the drop handler, so the
    // invalid cue fires under exactly the condition as the red drop tint
    // (`dropInvalid` below: an active hover + a rejected plan). Without the
    // hover guard a drop could land with no active hover (e.g. the turn flips
    // to you mid-drag and hover was cleared) and thud on an accepted move.
    // Layout effect (not passive): react-dnd dispatches `drop` from a native
    // listener, so the refs must already be current before the browser can run
    // the next event — a fast hover+release must not read the previous cell.
    const previewPlanRef = useRef(null)
    const hoverRef = useRef({})

    const moveTilesUseCb = useCallback((col, row, destGridId, tileIdObj, selectedTiles) => {
        const hover = hoverRef.current
        if (hover.gridId != null && hover.dragId != null && previewPlanRef.current === null) {
            soundEngine.play('invalid')
        }
        moves.moveTiles(col, row, destGridId, tileIdObj, selectedTiles)
    }, [moves])
    const handleTileSelectionCb = useCallback((tileId, shiftKey, ctrlKey) => {
        console.log(state)
        handleTileSelection(G, state, setState, playerID, tileId, shiftKey, ctrlKey)
    }, [G, playerID, state])
    const handleLongPressCb = useCallback((tileId, timeout) => {
        handleLongPress(G, playerID, setState, longPressTimeoutId, tileId, timeout)
    }, [G, playerID, longPressTimeoutId])
    const setHoverPositionCb = useCallback((pos) => {
        setHoverPosition(pos)
    }, [])
    const clearHover = useCallback(() => {
        setHoverPosition(prev => (prev.gridId ? {} : prev))
    }, [])

    const onTileDragEnd = useCallback(() => {
        setState({selectedTiles: [], lastSelectedTileId: null})
    }, [])

    const onLongPressMouseUp = useCallback(() => {
        console.debug('LONG PRESS MOUSE UP REGISTERED')
        if (longPressTimeoutId.current) {
            clearTimeout(longPressTimeoutId.current)
        }
    }, [longPressTimeoutId])

    function onBoardClick(e) {
        // closest() also works when the click lands on a sub-element of the
        // tile (e.g. the joker icon's <svg>), which has no usable className.
        const isTileClick = !!e.target.closest?.('.tile');

        if (!isTileClick) {
            setState(prev => {
                if (prev.selectedTiles.length === 0 && prev.lastSelectedTileId === null) {
                    return prev; // no state change, avoid re-render
                }
                return {selectedTiles: [], lastSelectedTileId: null};
            });
        }
    }

    function onOrderByColorClicked(e) {
        moves.orderByColorVal();
    }

    function drawTile(e) {
        moves.drawTile(!isBoardValid(G))
    }

    function onOrderByValColor(e) {
        moves.orderByValColor()
    }

    function endTurn(e) {
        let seqs = extractSeqs(G)
        let _validTiles = []
        for (const seq of seqs) {
            if (isSequenceValid(seq)) {
                for (const tile of seq) {
                    _validTiles.push(tile)
                }
            }
        }
        setValidTiles(_validTiles)
        setShowInvalidTiles(true)
        setTimeout(() => {
            setShowInvalidTiles(false)
            moves.endTurn()
        }, 600)
    }

    function onTimeout() {
        console.log('TURN TIME OUT!', new Date())
        endTurn()
    }

    const checkTimerExpired = useCallback((timerId) => {
        if (ctx.gameover) {
            clearInterval(timerId)
        }
        if (G.timerExpireAt) {
            const secondsLeft = G.timerExpireAt - clockNow();
            if (secondsLeft <= 0 && playerID === ctx.currentPlayer) {
                onTimeout()
            }
        }
    }, [G.timerExpireAt, ctx.currentPlayer, ctx.gameover, G.tilePositions, clockNow])


    const endBut = (<button disabled={!(ctx.currentPlayer === playerID) || ctx.gameover}
                            className={'rummikub-button end'}
                            onClick={() => {
                                endTurn()
                            }}>End
    </button>)

    const drawBut = (<button
        disabled={!(ctx.currentPlayer === playerID && G.tilesPool.length) || ctx.gameover || ctx.phase === 'playersJoin'}
        title={'Take a tile and skip the turn'}
        className={'rummikub-button draw'}
        onClick={() => {
            drawTile()
        }}>Draw
    </button>)
    const undoBut = (<button disabled={!G.gameStateStack.length || ctx.gameover || ctx.currentPlayer !== playerID}
                             className={'rummikub-button undo'}
                             title={'Undo last action'}
                             onClick={() => {
                                 moves.undo()
                             }}>Undo
    </button>)

    const redoBut = (<button disabled={!G.redoMoveStack.length || ctx.gameover || ctx.currentPlayer !== playerID}
                             className={'rummikub-button redo'}
                             title={'Redo last action'}
                             onClick={() => {
                                 moves.redo()
                             }}>Redo
    </button>)
    // While a drag hovers over a drop target, render the exact post-drop
    // layout so the player sees where tiles will shift before dropping. The
    // plan also names the stationary tiles that will move, so the UI can
    // highlight the combinations the board is rearranging.
    const previewPlan = useMemo(
        () => getPreviewPlan(G, ctx, playerID, hoverPosition, state.selectedTiles),
        [G, ctx, playerID, hoverPosition, state.selectedTiles])
    const previewPatch = previewPlan ? previewPlan.patch : null
    const localShiftedIds = previewPlan ? previewPlan.movedIds : []
    useLayoutEffect(() => {
        previewPlanRef.current = previewPlan
        hoverRef.current = hoverPosition
    }, [previewPlan, hoverPosition])

    // Wooden tick when an active drag crosses into a new grid cell (the
    // "sliding a tile over the table" cue). Hover state only changes on cell
    // boundaries (GridSlot bails on same-cell hovers), and the shared throttle
    // with the drag-start `pick` keeps fast drags from machine-gunning — the
    // first hover right after pickup is suppressed by the pick's stamp.
    const lastTickCellRef = useRef(null)
    useEffect(() => {
        const cell = hoverPosition.dragId != null && hoverPosition.gridId != null
            ? `${hoverPosition.gridId}:${hoverPosition.row}:${hoverPosition.col}`
            : null
        if (cell === null) {
            lastTickCellRef.current = null
            return
        }
        if (cell === lastTickCellRef.current) return
        lastTickCellRef.current = cell
        const now = performance.now()
        if (now - dragCueState.lastAt < DRAG_TICK_MIN_GAP_MS) return
        dragCueState.lastAt = now
        soundEngine.play('move', {volume: 0.9})
    }, [hoverPosition])

    // Live presence: other players' cursors and the drag previews they broadcast.
    // Practice passes presenceEnabled={false} (no socket at all).
    const boardFrameRef = useRef(null)
    const playerName = useMemo(() => {
        const me = (matchData || []).find((p) => String(p.id) === String(playerID))
        return me && me.name ? me.name : `Player ${playerID}`
    }, [matchData, playerID])
    const {remoteDrags, api: presenceApi} = usePresence({
        enabled: presenceEnabled && !!matchID,
        matchID,
        playerID,
        name: playerName,
    })
    const remoteView = useMemo(
        () => buildRemoteDragView(G.tilePositions, remoteDrags),
        [G.tilePositions, remoteDrags])
    const remoteMovingIds = useMemo(() => [...remoteView.ghostIds], [remoteView])
    // Tiles another player's drag will rearrange (their patch minus their dragged
    // ids), highlighted like our own preview.
    const shiftedIds = useMemo(
        () => [...new Set([...localShiftedIds.map(String), ...remoteView.shiftedIds])],
        [localShiftedIds, remoteView])
    // An invalid hover gets a red tint instead of silently rendering nothing.
    const dropInvalid = hoverPosition.gridId != null && hoverPosition.dragId != null && previewPlan === null

    // What we broadcast about our own drag: the ids that move and the patch they land
    // on (hand-grid cells are dropped by the receiver — a rack stays private).
    const localDrag = useMemo(() => {
        if (!previewPatch || !hoverPosition || hoverPosition.dragId == null) return null
        const patch = {}
        for (const [id, pos] of Object.entries(previewPatch)) {
            if (pos) patch[id] = {gridId: pos.gridId, row: pos.row, col: pos.col}
        }
        return {ids: getMovingIds(hoverPosition.dragId, state.selectedTiles).map(String), patch}
    }, [previewPatch, hoverPosition, state.selectedTiles])

    // Remote drags first, the local preview last: only the current player can drag
    // board tiles, so the two can never really overlap.
    const renderPositions = useMemo(() => {
        const base = remoteView.positions
        return previewPatch ? {...base, ...previewPatch} : base
    }, [remoteView, previewPatch])
    const {
        board,
        hands
    } = buildGridsFromTilePositions(renderPositions, ctx.numPlayers);

    // The game-over summary must show the real racks, not this client's drag
    // preview or a remote ghost, so it reads G directly (same source as the
    // server's checkGameOver scoring).
    const finalHands = useMemo(
        () => (ctx.gameover ? getHandsTilesGrid(G, ctx.numPlayers) : null),
        [ctx.gameover, G.tilePositions, ctx.numPlayers])

    const boardGrid = (<div className="board-frame" ref={boardFrameRef}>
        <GridContainer
            rows={BOARD_ROWS}
            cols={BOARD_COLS}
            tiles2dArray={board}
            gridId={BOARD_GRID_ID}
            canDnD={ctx.currentPlayer === playerID && !ctx.gameover}
            moveTiles={moveTilesUseCb}
            highlightTiles={showInvalidTiles}
            validTiles={validTiles}
            selectedTiles={state.selectedTiles}
            onTileDragEnd={onTileDragEnd}
            handleTileSelection={handleTileSelectionCb}
            handleLongPress={handleLongPressCb}
            onLongPressMouseUp={onLongPressMouseUp}
            setHoverPosition={setHoverPositionCb}
            remoteMovingIds={remoteMovingIds}
            shiftedIds={shiftedIds}
            dropInvalid={dropInvalid}
        />
        {presenceEnabled && matchID &&
            <PresenceLayer containerRef={boardFrameRef} api={presenceApi} localDrag={localDrag}/>}
    </div>)

    const handGrid = (
        <div className="rack-frame">
        <GridContainer rows={HAND_ROWS}
                       cols={HAND_COLS}
                       tiles2dArray={hands[playerID]}
                       gridId={HAND_GRID_ID}
                       canDnD={!ctx.gameover}
                       highlightTiles={false}
                       moveTiles={moveTilesUseCb}
                       selectedTiles={state.selectedTiles}
                       onTileDragEnd={onTileDragEnd}
                       handleTileSelection={handleTileSelectionCb}
                       handleLongPress={handleLongPressCb}
                       onLongPressMouseUp={onLongPressMouseUp}
                       setHoverPosition={setHoverPositionCb}
                       newlyAdded={recentlyDrawnTiles}
                       dropInvalid={dropInvalid}
        />
        </div>
    )

    const sidebar = (
        <Sidebar
            currentPlayer={ctx.currentPlayer}
            playerID={playerID}
            matchData={matchData || []}
            gameover={ctx.gameover}
            timePerTurn={G.timePerTurn}
            timerExpireAt={G.timerExpireAt}
            onTimeout={checkTimerExpired}
            hands={hands}
            tilesOnPool={G.tilesPool.length}
            botSeats={G.botSeats}
            clockNow={clockNow}
        />
    )

    // The draw/end toggle describes THIS player's pending move, so the board's tmp
    // tiles only count while it is this player's turn: the opponent's hand-to-board
    // moves must not flip an inactive player's (disabled) Draw button into End.
    const hasMyNewTiles = ctx.currentPlayer === playerID && isBoardHasNewTiles(G)
    let drawOrEnd
    if (G.tilesPool.length > 0 && !hasMyNewTiles) {
        drawOrEnd = drawBut
    } else {
        drawOrEnd = endBut
    }

    return <DndProvider backend={HTML5Backend}>
        <DragTracker G={G} clearHover={clearHover}>
        <div className={'container-float board-container'}
             style={{
                 // Single source of truth for the grid dimensions: the presence
                 // overlay (height = cell-h * --board-rows) and the --cell-w caps
                 // are derived from these in theme.css, so changing BOARD_ROWS /
                 // BOARD_COLS / HAND_ROWS here can never leave them stale.
                 '--board-cols': `${BOARD_COLS}`,
                 '--board-rows': `${BOARD_ROWS}`,
                 '--rows-total': `${BOARD_ROWS + HAND_ROWS}`,
             }}>
            {ctx.gameover &&
                <GameOverModal
                    gameover={ctx.gameover}
                    matchId={matchID}
                    playerID={playerID}
                    matchData={matchData}
                    hands={finalHands}
                    onPlayAgain={onPlayAgain}
                />}

            {sidebar}
            <div className="board" onClick={onBoardClick}>
                {boardGrid}
                <div className={'hand-buttons'}>
                    {handGrid}
                    <div className="controls-wrapper">
                        <button disabled={ctx.gameover}
                                title={'Order by runs'}
                                className={'rummikub-button sort'} onClick={() => {
                            onOrderByColorClicked()
                        }}>789
                        </button>
                        <button disabled={ctx.gameover}
                                title={'Order by sets'}
                                className={'rummikub-button sort'} onClick={() => {
                            onOrderByValColor()
                        }}>777
                        </button>
                        {drawOrEnd}
                        {undoBut}
                        {redoBut}
                    </div>
                </div>
            </div>
            <TileDragLayer
                G={G}
                playerID={playerID}
                selectedTiles={state.selectedTiles}
            />
        </div>
        </DragTracker>
    </DndProvider>
}

export default RummikubBoard