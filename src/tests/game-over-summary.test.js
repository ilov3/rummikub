import {buildGameOverSummary, tilePoints} from "../rummikub/gameOverSummary";
import {buildTileObj, BlackJoker, RedJoker} from "../rummikub/util";
import {COLOR, HAND_COLS, HAND_ROWS} from "../rummikub/constants";

const emptyRack = () => Array.from({length: HAND_ROWS}, () => Array(HAND_COLS).fill(null))

function rackOf(tiles) {
    const rack = emptyRack()
    tiles.forEach((tile, index) => {
        rack[0][index] = String(tile)
    })
    return rack
}

test('tilePoints counts jokers as 30 and face value otherwise', () => {
    expect(tilePoints(buildTileObj(7, COLOR.blue, 0))).toBe(7)
    expect(tilePoints(RedJoker)).toBe(30)
    expect(tilePoints(BlackJoker)).toBe(30)
})

test('buildGameOverSummary lists winners first with points and leftover tiles', () => {
    const winnerTile = buildTileObj(11, COLOR.blue, 0)
    const loserTiles = [buildTileObj(13, COLOR.red, 0), RedJoker]
    const hands = [rackOf([]), rackOf(loserTiles)]
    const gameover = {winner: '0', points: {0: 43, 1: -43}}

    const summary = buildGameOverSummary(gameover, hands)

    expect(summary.map((row) => row.index)).toEqual([0, 1])
    expect(summary[0]).toEqual({
        index: 0,
        isWinner: true,
        points: 43,
        tiles: [],
        remainingPoints: 0,
    })
    expect(summary[1].isWinner).toBe(false)
    expect(summary[1].points).toBe(-43)
    expect(summary[1].tiles).toEqual(loserTiles)
    expect(summary[1].remainingPoints).toBe(43)
    expect(summary[1].tiles).not.toContain(winnerTile)
})

test('buildGameOverSummary tolerates string keys, a missing rack and a full-circle win', () => {
    // boardgame.io serialises G/ctx.gameover, so points keys arrive as strings.
    const gameover = {winner: '1', points: {'0': -5, '1': 21, '2': -16}}
    const hands = [rackOf([buildTileObj(5, COLOR.black, 0)]), rackOf([])]

    const summary = buildGameOverSummary(gameover, hands)

    expect(summary.map((row) => row.index)).toEqual([1, 0, 2])
    expect(summary[0].isWinner).toBe(true)
    expect(summary[0].tiles).toEqual([])
    expect(summary[1].tiles).toHaveLength(1)
    // Player 2 has no rack in `hands` (left the table): still listed, no tiles.
    expect(summary[2].tiles).toEqual([])
    expect(summary[2].remainingPoints).toBe(0)
})
