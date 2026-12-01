import {BOARD_COLS, BOARD_GRID_ID, BOARD_ROWS, HAND_COLS, HAND_GRID_ID, HAND_ROWS} from "./constants.js";
import _ from "lodash";
import {
    isBoardHasNewTiles,
    isFirstMoveValid,
    isFirstMove,
    isMoveValid,
    freezeTmpTiles, isBoardValid,
} from "./moveValidation.js";
import {
    countPoints,
    findWinner,
    getSecTs,
    getGameState,
    getTileReadableName, getHandsTilesGrid
} from "./util.js";
import {original} from "immer"
import {current} from 'immer';

import {pushTilesToGrid} from "./orderTiles.js";

import {INVALID_MOVE} from 'boardgame.io/dist/cjs/core.js';


function drawTile({G, ctx, playerID, events}, doRollback = true) {
    if (playerID !== ctx.currentPlayer) return INVALID_MOVE
    if (doRollback) {
        rollbackChanges(G, ctx.currentPlayer, ctx)
    }
    let tiles = []
    let firstMoveDone = G.firstMoveDone[ctx.currentPlayer]
    for (let i = 0; i < (firstMoveDone ? 2 : 1); i++) {
        let tile = G.tilesPool.pop()
        if (!tile) {
            break
        } else {
            tiles.push(tile)
        }
    }
    console.log(`tiles pool: ${current(G.tilesPool)}`)
    console.log(`last circle ${current(G.lastCircle)}`)
    if (!G.tilesPool.length) {
        G.lastCircle.push(ctx.currentPlayer)
    }

    pushTilesToGrid(tiles, HAND_ROWS, HAND_COLS, G, {
        gridId: HAND_GRID_ID,
        playerID: ctx.currentPlayer
    }, ctx)
    G.recentlyDrawnTiles = tiles
    events.endTurn()
}


// Board tiles have playerID null, so only the hand grid filters by player
function isTileOnGrid(pos, gridId, playerID) {
    return pos && pos.gridId === gridId && (gridId !== HAND_GRID_ID || pos.playerID === playerID)
}

// New positions for the tiles of one row that would be pushed right by `by`
// columns at startCol. Returns null if any tile would be pushed past the last
// column of the grid. Pure: never mutates its input.
// tilePositions may hold null entries; skipSet holds string tile ids.
function rowShiftChanges(tilePositions, gridId, playerID, row, startCol, by, skipSet) {
    const maxCol = gridId === HAND_GRID_ID ? HAND_COLS : BOARD_COLS;
    const changes = {};
    for (const [tileId, pos] of Object.entries(tilePositions)) {
        if (skipSet.has(tileId)) continue;
        if (isTileOnGrid(pos, gridId, playerID) && pos.row === row && pos.col >= startCol) {
            if (pos.col + by >= maxCol) return null;
            changes[tileId] = {...pos, col: pos.col + by};
        }
    }
    return changes;
}


function placementFlags(G, ctx, playerID, tileId, destGridId) {
    const currPos = G.tilePositions[tileId]
    if (!currPos) return null
    const fromHandToBoard = currPos.gridId === HAND_GRID_ID && destGridId === BOARD_GRID_ID
    const fromHandToHand = currPos.gridId === HAND_GRID_ID && destGridId === HAND_GRID_ID
    const fromBoardToBoard = currPos.gridId === BOARD_GRID_ID && destGridId === BOARD_GRID_ID
    const fromBoardToHand = currPos.gridId === BOARD_GRID_ID && destGridId === HAND_GRID_ID && currPos.tmp

    if (fromHandToBoard) {
        if (playerID !== ctx.currentPlayer || ctx.phase === 'playersJoin') return null
        return {tmp: true, playerID: null}
    } else if (fromHandToHand) {
        return {tmp: false, playerID: currPos.playerID}
    } else if (fromBoardToBoard) {
        if (playerID !== ctx.currentPlayer) return null
        return {tmp: currPos.tmp, playerID: currPos.playerID}
    } else if (fromBoardToHand) {
        if (playerID !== ctx.currentPlayer) return null
        return {tmp: false, playerID: playerID}
    }
    return null
}

// Computes the result of placing a dragged block on the grid. Pure: never
// mutates its input. Returns a patch with only the changed positions
// (shifted tiles and the moved tiles), or null if the move is invalid.
function computeMoveResult(G, ctx, playerID, tileId, col, row, destGridId, selectedTiles) {
    const tilePositions = G.tilePositions

    // selectedTiles and tilePositions keys mix string/number ids, so
    // normalize to strings for membership checks
    const movingIds = selectedTiles.length > 0 && selectedTiles.some(id => String(id) === String(tileId))
        ? selectedTiles
        : [tileId]
    const movingKeySet = new Set(movingIds.map(String))

    // Reject placements outside the destination grid
    const maxRow = destGridId === HAND_GRID_ID ? HAND_ROWS : BOARD_ROWS
    const maxCol = destGridId === HAND_GRID_ID ? HAND_COLS : BOARD_COLS
    if (row < 0 || row >= maxRow || col < 0 || col + movingIds.length > maxCol) return null

    // Reject the whole move if any tile cannot be placed
    const flagsByTile = {}
    for (const id of movingIds) {
        const flags = placementFlags(G, ctx, playerID, id, destGridId)
        if (flags === null) return null
        flagsByTile[id] = flags
    }

    const patch = {}

    // If the block's landing spot is occupied by another tile, shift the row
    // right once by the block length (not once per tile)
    const occupied = Object.entries(tilePositions).some(([id, pos]) =>
        !movingKeySet.has(id) &&
        isTileOnGrid(pos, destGridId, playerID) &&
        pos.row === row && pos.col >= col && pos.col < col + movingIds.length)
    if (occupied) {
        const changes = rowShiftChanges(tilePositions, destGridId, playerID, row, col, movingIds.length, movingKeySet)
        if (changes === null) return null
        Object.assign(patch, changes)
    }

    movingIds.forEach(function (id, index) {
        patch[String(id)] = {id: id, col: col + index, row: row, gridId: destGridId, ...flagsByTile[id]}
    })
    return patch
}

function moveTiles({G, ctx, playerID}, col, row, destGridId, tileIdObj, selectedTiles) {
    if (ctx.currentPlayer === playerID) {
        G.gameStateStack.push(getGameState(G))
    }
    console.debug('MOVE TILE:', col, row, destGridId, tileIdObj, selectedTiles)
    const patch = computeMoveResult(G, ctx, playerID, tileIdObj.id, col, row, destGridId, selectedTiles)
    if (patch === null) return INVALID_MOVE
    for (const [id, pos] of Object.entries(patch)) {
        console.debug("INSERT TILE:", getTileReadableName(id), pos.row, pos.col, pos.gridId, selectedTiles)
        G.tilePositions[id] = pos
    }
}

function endTurn({G, ctx, playerID, events}) {
    if (ctx.currentPlayer !== playerID) {
        console.log('>>>>> invalid move endTurn')
        return INVALID_MOVE
    }
    console.debug('END TURN CALLED', ctx.currentPlayer)
    if (isBoardHasNewTiles(G)) {
        console.debug('BOARD IS DIRTY')
        validatePlayerMove(G, ctx, playerID, events)
    } else {
        console.debug('BOARD IS CLEAN')
        drawTile({G, ctx, playerID, events}, !isBoardValid(G))
    }
}

function rollbackChanges(G, player, ctx) {
    let tilesToReturnBack = []
    for (const [tile, tilePos] of Object.entries(G.tilePositions)) {
        if (tilePos.gridId === BOARD_GRID_ID) {
            if (tilePos.tmp) {
                tilesToReturnBack.push(tile)
                G.tilePositions[tile] = null
            } else {
                G.tilePositions[tile] = G.prevTilePositions[tile]
            }
        }
    }
    pushTilesToGrid(tilesToReturnBack, HAND_ROWS, HAND_COLS, G, {gridId: HAND_GRID_ID, playerID: player}, ctx)
    freezeTmpTiles(G)
}

function undo({G, ctx, playerID}) {
    if (ctx.currentPlayer !== playerID) return INVALID_MOVE
    let currPlayer = playerID
    let lastGameState = G.gameStateStack.pop()
    if (!lastGameState) {
        console.log('No moves to undo')
        return INVALID_MOVE
    }
    let currentState = getGameState(G)
    G.redoMoveStack.push(currentState)
    for (const [key, value] of Object.entries(lastGameState.tilePositions)) {
        if (value.gridId === BOARD_GRID_ID || (value.gridId === HAND_GRID_ID && value.playerID === currPlayer)) {
            G.tilePositions[value.id] = original(value)
        }
    }
    for (const [key, value] of Object.entries(lastGameState.prevTilePositions)) {
        if (value.gridId === BOARD_GRID_ID || (value.gridId === HAND_GRID_ID && value.playerID === currPlayer)) {
            G.prevTilePositions[value.id] = original(value)
        }
    }
    console.log('undo done')
}

function redo({G, ctx, playerID}) {
    if (ctx.currentPlayer !== playerID) return INVALID_MOVE
    let currPlayer = playerID
    let nextGameState = G.redoMoveStack.pop()
    if (!nextGameState) {
        console.log('No moves to redo')
        return INVALID_MOVE
    }
    for (const [key, value] of Object.entries(nextGameState.tilePositions)) {
        if (value.gridId === BOARD_GRID_ID || (value.gridId === HAND_GRID_ID && value.playerID === currPlayer)) {
            G.tilePositions[value.id] = value
        }
    }
    for (const [key, value] of Object.entries(nextGameState.prevTilePositions)) {
        if (value.gridId === BOARD_GRID_ID || (value.gridId === HAND_GRID_ID && value.playerID === currPlayer)) {
            G.prevTilePositions[value.id] = value
        }
    }
    console.log('redo done')
}

function validatePlayerMove(G, ctx, playerID, events) {
    let player = ctx.currentPlayer
    console.debug('VALIDATE PLAYER MOVE', player)
    let moveValid = false
    if (isFirstMove(G, ctx)) {
        console.debug("FIRST MOVE")
        moveValid = isFirstMoveValid(G, ctx)
    } else {
        console.debug("NOT FIRST MOVE")
        moveValid = isMoveValid(G, ctx)
    }
    if (moveValid) {
        console.debug('MOVE VALID')
        G.firstMoveDone[player] = true
        freezeTmpTiles(G)
        events.endTurn()
    } else {
        console.debug('MOVE INVALID')
        drawTile({G, ctx, playerID, events})
    }
}

function onPlayPhaseBegin({G, ctx}) {
    console.log('PLAY PHASE BEGIN', new Date())
    G.timerExpireAt = getSecTs() + G.timePerTurn
    return G
}

function onTurnBegin({G, ctx}) {
    console.log('ON TURN BEGIN', new Date())
    G.timerExpireAt = getSecTs() + G.timePerTurn
    G.gameStateStack = []
    G.redoMoveStack = []
    if (G.lastCircle.length) {
        G.lastCircle.push(ctx.currentPlayer)
    }
    G.prevTilePositions = original(G.tilePositions)
    return G
}

function onTurnEnd({G, ctx, events}) {
    console.log('ON TURN END', new Date())
    G.timerExpireAt = null
    checkGameOver(G, ctx, events)
}

function checkGameOver(G, ctx, events) {
    let hands = getHandsTilesGrid(G, ctx.numPlayers)
    if (G.lastCircle.length >= ctx.numPlayers) {
        let winner = findWinner(hands)
        let points = countPoints(hands, winner)
        events.endGame({winner: winner.toString(), points: points})
    }

    let flattened = _.flatten(hands[ctx.currentPlayer])
    let tilesLeft = _.some(flattened, Boolean)
    if (!tilesLeft && isBoardValid(G)) {
        let points = countPoints(hands, ctx.currentPlayer)
        events.endGame({winner: ctx.currentPlayer, points: points})
    }
    return G
}

export {
    endTurn,
    moveTiles,
    computeMoveResult,
    validatePlayerMove,
    onTurnBegin,
    onTurnEnd,
    onPlayPhaseBegin,
    drawTile,
    undo,
    redo,
    checkGameOver
}