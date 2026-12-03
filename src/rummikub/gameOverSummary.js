import _ from "lodash";
import {getTileValue, isJoker} from "./util";

// Points a single tile costs its owner at the end of the game (jokers are 30).
export function tilePoints(tile) {
    return isJoker(tile) ? 30 : getTileValue(tile)
}

// Rows for the game-over dialog: every scored player with their points and the
// tiles still left in their rack, sorted by points (best first). The winner is
// flagged so the dialog can highlight them, and `remainingPoints` is the sum
// the leftover tiles are worth (0 when the winner went out; a full-circle
// winner is the player with the fewest points and can still hold tiles).
export function buildGameOverSummary(gameover, hands) {
    const points = (gameover && gameover.points) || {}
    const winner = gameover && gameover.winner != null ? parseInt(gameover.winner, 10) : null
    return Object.keys(points)
        .map((index) => parseInt(index, 10))
        .sort((a, b) => (points[b] || 0) - (points[a] || 0))
        .map((index) => {
            const rack = hands && hands[index] ? hands[index] : []
            const tiles = _.flatten(rack)
                .filter((tile) => tile !== null && tile !== undefined && tile !== '')
                .map((tile) => Number(tile))
            return {
                index,
                isWinner: index === winner,
                points: points[index],
                tiles,
                remainingPoints: tiles.reduce((sum, tile) => sum + tilePoints(tile), 0),
            }
        })
}
