import {SolverBot} from '../rummikub/ai/SolverBot.js';
import {buildTileObj} from '../rummikub/util.js';
import {HAND_GRID_ID, BOARD_GRID_ID, COLOR} from '../rummikub/constants.js';

const R = (v, variant = 0) => buildTileObj(v, COLOR.red, variant);

function makeState(handTiles, currentPlayer, firstMoveDone, phase = 'play') {
    const tilePositions = {};
    handTiles.forEach((t, i) => {
        tilePositions[t] = {id: t, row: 0, col: i, gridId: HAND_GRID_ID, playerID: currentPlayer};
    });
    const G = {
        timePerTurn: 60000,
        tilesPool: [buildTileObj(9, COLOR.blue, 0)],
        tilePositions,
        prevTilePositions: tilePositions,
        firstMoveDone,
        gameStateStack: [],
        redoMoveStack: [],
        lastCircle: [],
        recentlyDrawnTiles: [],
        botSeats: ['1'],
    };
    const ctx = {currentPlayer, phase, gameover: undefined, numPlayers: 2};
    return {G, ctx};
}

// SolverBot is the only AI: every turn is planned by the ILP solver, and a solver
// failure must still produce a legal move (never a stall).
describe('SolverBot', () => {
    test('returns the first move of the optimal plan as a MAKE_MOVE action', async () => {
        const bot = new SolverBot({enumerate: () => []});
        // A 33-point run -> the bot's opening move lays it.
        const state = makeState([R(10, 1), R(11, 1), R(12, 1)], '1', [false, false]);
        const {action} = await bot.play(state, '1');
        expect(action).toBeDefined();
        expect(action.type).toBe('MAKE_MOVE');
        expect(action.payload.type).toBe('moveTiles');
        expect(action.payload.playerID).toBe('1');
        expect(Array.isArray(action.payload.args)).toBe(true);
    });

    test('returns a guaranteed no-op move when it is not the bot\'s turn', async () => {
        const bot = new SolverBot({enumerate: () => []});
        // Current player is '0', so the bot ('1') has no action. It must return some
        // action (LocalMaster reads .payload) that the master REJECTS (null playerID
        // is never active), so it can never end another player's turn or loop.
        const state = makeState([R(10, 1), R(11, 1), R(12, 1)], '0', [false, false]);
        const {action} = await bot.play(state, '1');
        expect(action.type).toBe('MAKE_MOVE');
        expect(action.payload.type).toBe('moveTiles');
        expect(action.payload.args[3].id).toBeNull(); // null tile id -> rejected no-op
        expect(action.payload.playerID).toBeNull(); // null playerID -> master drops it
    });

    test('replays a multi-move plan atomically (queued without re-planning)', async () => {
        const bot = new SolverBot({enumerate: () => []});
        // Board: red 1,2,3,4 + red 5,6,7,8 in a second row; hand: the duplicate 6' that
        // can only be played by breaking a run. The solver's answer is a coordinated
        // multi-move, so the bot must queue the rest of it.
        const tilePositions = {};
        [R(1), R(2), R(3), R(4)].forEach((t, i) => {
            tilePositions[t] = {id: t, row: 0, col: i, gridId: BOARD_GRID_ID, playerID: null};
        });
        [R(5), R(6), R(7), R(8)].forEach((t, i) => {
            tilePositions[t] = {id: t, row: 1, col: i, gridId: BOARD_GRID_ID, playerID: null};
        });
        tilePositions[R(6, 1)] = {id: R(6, 1), row: 0, col: 0, gridId: HAND_GRID_ID, playerID: '1'};
        const state = {
            G: {
                timePerTurn: 60000,
                tilesPool: [buildTileObj(9, COLOR.blue, 0)],
                tilePositions,
                prevTilePositions: tilePositions,
                firstMoveDone: [true, true],
                gameStateStack: [], redoMoveStack: [], lastCircle: [], recentlyDrawnTiles: [],
                botSeats: ['1'],
            },
            ctx: {currentPlayer: '1', phase: 'play', gameover: undefined, numPlayers: 2},
        };

        const first = (await bot.play(state, '1')).action;
        expect(first.payload.playerID).toBe('1');
        // The plan is a multi-move: the bot holds the remaining actions and replays them
        // from its queue without consulting the planner.
        expect(bot.pending.length).toBeGreaterThan(0);
        const queued = bot.pending.length;
        for (let i = 0; i < queued; i++) {
            const {action} = await bot.play(state, '1');
            expect(action.type).toBe('MAKE_MOVE');
            expect(action.payload.playerID).toBe('1');
        }
        expect(bot.pending.length).toBe(0);
    });

    test('falls back to drawing when the solver cannot produce a move', async () => {
        const bot = new SolverBot({enumerate: () => []});
        bot.planner = async () => null; // simulate an unavailable/broken solver
        const state = makeState([R(10, 1), R(11, 1), R(12, 1)], '1', [true, true]);
        const {action} = await bot.play(state, '1');
        // A legal move that ends the turn, so a broken solver can never stall the game.
        expect(action.type).toBe('MAKE_MOVE');
        expect(action.payload.playerID).toBe('1');
        expect(action.payload.type).toBe('drawTile');
    });
});
