import {SolverBot} from '../rummikub/ai/SolverBot.js';
import {buildTileObj} from '../rummikub/util.js';
import {HAND_GRID_ID, BOARD_GRID_ID, COLOR} from '../rummikub/constants.js';
import {computeMoveResult} from '../rummikub/moves.js';

const R = (v, variant = 0) => buildTileObj(v, COLOR.red, variant);

// Pacing is configured through game.ai.pacing (see Game.js) so unit tests that build
// the bot without a game never touch a real timer.
const PACING = {thinkMs: [400, 600], stepMs: [200, 300], maxTotalMs: 5000};

function makeBot({pacing = PACING, seed = 'pacing-test'} = {}) {
    const bot = new SolverBot({enumerate: () => [], seed, game: {ai: {pacing}}});
    bot.sleeps = [];
    bot.sleep = async (ms) => {
        bot.sleeps.push(ms);
    };
    return bot;
}

// A board that forces the solver into a coordinated multi-move turn (the same shape
// as the atomic-replay test): red 1-4 / red 5-8 on the board, the duplicate red 6 in
// the bot's hand.
function makePlanState() {
    const tilePositions = {};
    [R(1), R(2), R(3), R(4)].forEach((t, i) => {
        tilePositions[t] = {id: t, row: 0, col: i, gridId: BOARD_GRID_ID, playerID: null};
    });
    [R(5), R(6), R(7), R(8)].forEach((t, i) => {
        tilePositions[t] = {id: t, row: 1, col: i, gridId: BOARD_GRID_ID, playerID: null};
    });
    tilePositions[R(6, 1)] = {id: R(6, 1), row: 0, col: 0, gridId: HAND_GRID_ID, playerID: '1'};
    return {
        _stateID: 0,
        G: {
            timePerTurn: 60000,
            tilesPool: [buildTileObj(9, COLOR.blue, 0)],
            tilePositions,
            prevTilePositions: tilePositions,
            firstMoveDone: [true, true],
            gameStateStack: [], redoMoveStack: [], lastCircle: [], recentlyDrawnTiles: [],
            botSeats: ['1'],
        },
        ctx: {currentPlayer: '1', phase: 'play', gameover: undefined, numPlayers: 2, turn: 1},
    };
}

// Apply a returned action the way the real move handlers would.
function applyAction(state, action) {
    const {payload} = action;
    if (payload.type === 'moveTiles') {
        const [col, row, gridId, tileIdObj, selected] = payload.args;
        const patch = computeMoveResult(
            state.G, state.ctx, payload.playerID, tileIdObj.id, col, row, gridId, selected,
        );
        expect(patch).not.toBeNull();
        Object.assign(state.G.tilePositions, patch);
    } else {
        state.ctx.turn += 1;
        state.ctx.currentPlayer = state.ctx.currentPlayer === '1' ? '0' : '1';
    }
    state._stateID += 1;
}

describe('SolverBot pacing', () => {
    test('no pauses at all without a pacing config (unit-test default)', async () => {
        const bot = new SolverBot({enumerate: () => []});
        bot.sleeps = [];
        bot.sleep = async (ms) => {
            bot.sleeps.push(ms);
        };
        const state = makePlanState();
        const {action} = await bot.play(state, '1');
        expect(action.payload.playerID).toBe('1');
        expect(bot.sleeps).toHaveLength(0);
    });

    test('pauses once before planning and once before every queued step', async () => {
        const bot = makeBot();
        const state = makePlanState();

        const first = (await bot.play(state, '1')).action;
        expect(bot.sleeps).toHaveLength(1);
        expect(bot.sleeps[0]).toBeGreaterThanOrEqual(PACING.thinkMs[0]);
        expect(bot.sleeps[0]).toBeLessThanOrEqual(PACING.thinkMs[1]);
        expect(bot.pending.length).toBeGreaterThan(0);

        applyAction(state, first);
        const queued = bot.pending.length;
        for (let i = 0; i < queued; i++) {
            const before = bot.sleeps.length;
            const {action} = await bot.play(state, '1');
            // Exactly one step pause per replayed action, in the step range.
            expect(bot.sleeps).toHaveLength(before + 1);
            const ms = bot.sleeps[bot.sleeps.length - 1];
            expect(ms).toBeGreaterThanOrEqual(PACING.stepMs[0]);
            expect(ms).toBeLessThanOrEqual(PACING.stepMs[1]);
            applyAction(state, action);
        }
        expect(bot.pending.length).toBe(0);
    });

    test('a dropped step is re-sent without a new pause, and the plan continues', async () => {
        const bot = makeBot();
        const state = makePlanState();
        const first = (await bot.play(state, '1')).action;
        const pausesAfterFirst = bot.sleeps.length;

        // The human reorders their own hand while the bot's step is in flight: the
        // master rejects the bot's dispatch as stale, so the step never landed.
        state._stateID += 1;
        const retried = (await bot.play(state, '1')).action;
        expect(retried).toEqual(first);
        expect(bot.sleeps).toHaveLength(pausesAfterFirst);

        applyAction(state, retried);
        const next = (await bot.play(state, '1')).action;
        expect(next).not.toEqual(first);
    });

    test('a human hand move does not make a landed step look dropped', async () => {
        const bot = makeBot();
        const state = makePlanState();
        // A tile in the human's own hand, rearranged during the bot's turn.
        state.G.tilePositions[R(13)] = {id: R(13), row: 0, col: 3, gridId: HAND_GRID_ID, playerID: '0'};

        const first = (await bot.play(state, '1')).action;
        state._stateID += 1;
        state.G.tilePositions[R(13)] = {...state.G.tilePositions[R(13)], col: 5};
        applyAction(state, first);

        const next = (await bot.play(state, '1')).action;
        expect(next.payload.playerID).toBe('1');
        expect(next).not.toEqual(first);
    });

    test('a turn change abandons the queued plan', async () => {
        const bot = makeBot();
        const state = makePlanState();
        await bot.play(state, '1');
        expect(bot.pending.length).toBeGreaterThan(0);

        state.ctx.currentPlayer = '0';
        state._stateID += 1;
        const {action} = await bot.play(state, '1');
        expect(action.payload.playerID).toBeNull(); // harmless no-op
        expect(bot.pending).toHaveLength(0);
        expect(bot.unconfirmed).toBeNull();
    });

    test('a stale state capture is answered with a no-op instead of a doomed dispatch', async () => {
        const bot = makeBot();
        const state = makePlanState();
        state._stateID = 7;
        await bot.play(state, '1');

        state._stateID = 5;
        const {action} = await bot.play(state, '1');
        expect(action.payload.playerID).toBeNull();
    });

    test('the per-turn pacing budget clamps the pause', async () => {
        const bot = makeBot();
        bot.pacingSpent = PACING.maxTotalMs - 40;
        await bot.pause('step');
        expect(bot.sleeps).toHaveLength(1);
        expect(bot.sleeps[0]).toBeLessThanOrEqual(40);
    });

    test('stops planning and makes a legal give-up move when steps never land', async () => {
        const bot = makeBot();
        const state = makePlanState();
        const handTile = R(6, 1);
        const plan = {
            kind: 'rearrange',
            actions: [
                {move: 'moveTiles', args: [0, 2, BOARD_GRID_ID, {id: handTile}, [handTile]]},
                {move: 'endTurn', args: []},
            ],
            points: 0,
        };
        let plannerCalls = 0;
        bot.planner = async () => {
            plannerCalls++;
            return plan;
        };

        let action = null;
        for (let i = 0; i < 40; i++) {
            action = (await bot.play(state, '1')).action;
            if (action.payload.type === 'drawTile' || action.payload.type === 'endTurn') break;
        }
        // A never-applied plan must end in a legal turn-ending move, and the bot must
        // stop re-planning instead of retrying forever.
        expect(['drawTile', 'endTurn']).toContain(action.payload.type);
        expect(plannerCalls).toBeLessThanOrEqual(4);
    });
});
