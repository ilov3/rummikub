import {Stage} from 'boardgame.io/dist/cjs/core.js';
import {getTiles} from './util.js'
import {drawTile, endTurn, moveTiles, onPlayPhaseBegin, onTurnBegin, onTurnEnd, redo, undo} from "./moves.js";
import {GAME_NAME, HAND_COLS, HAND_GRID_ID, HAND_ROWS, TILES_TO_DRAW} from "./constants.js";
import {orderByColorVal, orderByValColor} from "./orderTiles.js";
import {normalizeBotSeats} from "./botSeats.js";


const Rummikub = {
    name: GAME_NAME,
    setup: function ({ctx, random}, setupData) {
        console.debug('GAME SETUP CALLED. CTX:', ctx)
        let pool = random.Shuffle(getTiles())
        let firstMoveDone = []
        let tilePositions = {}
        // Bot seats are carried in G (not ctx, which boardgame.io rebuilds). They
        // must be valid player ids; default to none so existing matches are unchanged.
        // Descriptive only — the bot host authorizes through the seat's credentials.
        let botSeats = normalizeBotSeats(setupData && setupData.botSeats, ctx.numPlayers)

        for (let p = 0; p < ctx.numPlayers; p++) {
            let tilesToDraw = TILES_TO_DRAW
            for (let row = 0; row < HAND_ROWS; row++) {
                for (let col = 0; col < HAND_COLS; col++) {
                    if (tilesToDraw > 0) {
                        let tile = pool.pop()
                        tilePositions[tile] = {
                            id: tile,
                            col: col,
                            row: row,
                            gridId: HAND_GRID_ID,
                            playerID: p.toString()
                        }
                        tilesToDraw--
                    }
                }
            }
            firstMoveDone.push(false)
        }
        return {
            timePerTurn: (setupData ? setupData.timePerTurn : 10) * 1000,
            timerExpireAt: null,
            tilesPool: pool,
            tilePositions: tilePositions,
            prevTilePositions: tilePositions,
            firstMoveDone: firstMoveDone,
            gameStateStack: [],
            redoMoveStack: [],
            lastCircle: [],
            recentlyDrawnTiles: [],
            botSeats: botSeats,
        }
    },
    // boardgame.io's Local transport only instantiates bots when the game exposes an
    // `ai` section, so this hook must exist. The bot itself does not use it: the AI is
    // the ILP solver (see ai/SolverBot.js), which plans a whole turn at once.
    //
    // `pacing` makes the bot's multi-move turns look human: it pauses before planning
    // ("think") and between the steps of a queued plan (ranges in ms, randomised;
    // maxTotalMs caps the pauses of one turn). A step pause is drawn uniformly from
    // stepMs — [750, 1000] = a 500 ms base plus 250–500 ms of jitter, so consecutive
    // moves never land at the same interval (pause() draws lo + random()*(hi-lo)).
    // SolverBot reads this from the game object the Local transport passes to bot
    // constructors — the online bot host passes the same game object, so both bot
    // paths are paced; unit tests build the bot without a game, so they run without
    // timers.
    ai: {
        enumerate: () => [],
        pacing: {thinkMs: [500, 1000], stepMs: [750, 1000], maxTotalMs: 6000},
    },
    // Validated by the lobby at match creation (a returned string becomes a 400).
    // Only one AI seat is supported; the web UI reserves the last seat for it.
    validateSetupData: function (setupData, numPlayers) {
        const seats = setupData && setupData.botSeats;
        if (seats === undefined || seats === null) return undefined;
        if (!Array.isArray(seats)) return 'setupData.botSeats must be an array of player ids';
        if (seats.length > 1) return 'only one AI seat is supported';
        for (const raw of seats) {
            const n = Number(raw);
            if (!Number.isInteger(n) || n < 0 || n >= numPlayers) {
                return `invalid AI seat "${raw}" for ${numPlayers} players`;
            }
        }
        return undefined;
    },
    phases: {
        playersJoin: {
            start: true,
            moves: {
                orderByColorVal,
                orderByValColor,
                moveTiles,
                undo,
                redo,
            },
            next: 'play'
        },
        play: {
            onBegin: onPlayPhaseBegin,
        }
    },
    moves: {
        drawTile,
        orderByColorVal,
        orderByValColor,
        moveTiles,
        endTurn,
        undo,
        redo,
        clearRecentlyDrawnTiles: ({G, ctx}) => {
            G.recentlyDrawnTiles = []
        }
    },
    turn: {
        // All players stay "active" so a waiting player can reorder their own hand
        // (hand-to-hand moves + the 789/777 sort) between turns. Board moves are
        // still gated on ctx.currentPlayer inside the move handlers. The bot only
        // acts on its own turn because SolverBot returns a rejected action
        // off-turn (null playerID), which the local master drops without looping.
        activePlayers: {all: Stage.NULL},
        onBegin: onTurnBegin,
        onEnd: onTurnEnd,
    },
    minPlayers: 2,
    maxPlayers: 4,
};
export {Rummikub}

