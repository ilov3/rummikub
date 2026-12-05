// Deep CJS path (like Game.js/moves.js): `boardgame.io/ai` is a directory import that
// Node's ESM resolver rejects, and the same SolverBot runs in the browser and in the
// Node bot host.
import {Bot} from 'boardgame.io/dist/cjs/ai.js';
import {planTurnOptimal} from './solverPlan.js';
import {computeMoveResult} from '../moves.js';

// The Rummikub AI: boardgame.io bot that plays the exact optimal move found by the
// ILP solver (HiGHS WASM, see solverPlan.js). There is no cheaper heuristic planner —
// the solver is the only planner, so a solver failure is logged loudly rather than
// silently degrading the bot's strength.
//
// An optimal turn is a coordinated multi-move (break-and-rebuild) that leaves the
// board INVALID between its moveTiles steps, so the whole plan must execute
// atomically: a fresh re-plan mid-plan would not know how to complete the break. The
// bot therefore queues the rest of the plan on the instance and replays it without
// re-planning until it is done. The Local master keeps one bot instance per seat, so
// this state persists across play() calls.
//
// PACING (practice mode): the Local master replays one action per state update, so a
// plan would otherwise land ~100ms apart and look like tiles teleporting. When
// game.ai.pacing is configured the bot pauses before planning ("thinking") and
// between the steps of a queued plan. Because those pauses keep play() in flight,
// they widen the window in which the human's own hand moves (allowed off-turn) make
// the master reject a queued step as stale — a rejected step is silently LOST, and
// the rest of the atomic plan would then be applied to a board missing a step. So
// every returned action is remembered together with the tile patch it must produce
// and is re-sent if that patch is not visible on the next call (see
// expectedEffect/effectVisible). Unit tests construct the bot without a game, which
// leaves pacing off and keeps the suite free of timers.

// Mirrors Game.js's ai.pacing (same ranges and budget) for callers that pass a
// game object without a full pacing config.
const DEFAULT_PACING = {thinkMs: [500, 1000], stepMs: [750, 1000], maxTotalMs: 15000};

// Re-sends of one dropped step before the plan is abandoned.
const MAX_STEP_RETRIES = 3;
// Abandoned plans per turn before the bot only makes the legal give-up move.
const MAX_PLAN_FAILURES = 3;

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Convert a planner action {move, args} into a credentialed MAKE_MOVE action
// (identical shape to boardgame.io's makeMove).
const toMoveAction = (a, playerID) => ({
    type: 'MAKE_MOVE',
    payload: {type: a.move, args: a.args, playerID, credentials: undefined},
});

// An action the master always REJECTS: playerID null is never in activePlayers, and a
// null tile id makes moveTiles return INVALID_MOVE anyway. Used when the bot is asked
// to play on somebody else's turn (with turn.activePlayers = {all: Stage.NULL} the
// local master fires the bot on the human's turn too). A rejected action leaves the
// state untouched, so it can never end another player's turn or loop forever.
const rejectedAction = () => toMoveAction(
    {move: 'moveTiles', args: [0, 0, 'b', {id: null}, []]},
    null,
);

// The effect an action must have in the next state, or null when the action cannot
// apply to this state at all. moveTiles is checked through the same pure
// computeMoveResult the server move uses, so the expected patch is exact; the
// turn-ending moves (drawTile/endTurn) always end the turn, so ctx.turn is enough.
function expectedEffect(action, state, playerID) {
    const payload = action && action.payload;
    if (!payload || !Array.isArray(payload.args)) return null;
    const {G, ctx} = state;
    try {
        if (payload.type === 'moveTiles') {
            const [col, row, gridId, tileIdObj, selectedTiles] = payload.args;
            const patch = computeMoveResult(
                G, ctx, payload.playerID ?? playerID,
                tileIdObj && tileIdObj.id, col, row, gridId, selectedTiles,
            );
            return patch ? {kind: 'patch', patch} : null;
        }
        if (payload.type === 'drawTile' || payload.type === 'endTurn') {
            return {kind: 'turn', turn: ctx.turn};
        }
    } catch (e) {
        // A malformed/never-applicable action: treat it as "cannot apply".
        return null;
    }
    return null;
}

// True when the effect recorded by expectedEffect is visible in this state. Only the
// tiles the action moves are compared, so the human's own hand moves (which bump
// _stateID but never touch the bot's plan tiles) cannot produce a false negative.
function effectVisible(expected, state) {
    const {G, ctx} = state;
    if (!expected) return false;
    if (expected.kind === 'turn') {
        return ctx.gameover !== undefined || ctx.turn !== expected.turn;
    }
    for (const [id, want] of Object.entries(expected.patch)) {
        const pos = G.tilePositions[id];
        if (!pos || pos.row !== want.row || pos.col !== want.col || pos.gridId !== want.gridId) {
            return false;
        }
    }
    return true;
}

export class SolverBot extends Bot {
    constructor({enumerate, seed, game} = {}) {
        super({enumerate, seed});
        // The turn planner. Kept as an instance field so tests can substitute a failing
        // planner; production always uses the ILP solver.
        this.planner = planTurnOptimal;
        this.pending = [];
        // {action, expected} handed to the master but not yet seen in the state.
        this.unconfirmed = null;
        this.stepRetries = 0;
        this.planFailures = 0;
        this.fallbackTurn = null;
        // Highest state id seen, so a call captured before a state we already
        // processed cannot burn a retry on a dispatch the master will drop.
        this.maxSeenStateID = -Infinity;
        this.pacingSpent = 0;
        // play() calls are serialised: the Local master fires one per state update,
        // so calls can overlap while an earlier one is pacing.
        this.chain = Promise.resolve();
        this.sleep = defaultSleep;
        this.reportedFailure = false;

        const pacing = game && game.ai && game.ai.pacing;
        this.pacing = pacing ? {...DEFAULT_PACING, ...pacing} : null;
    }

    play(state, playerID) {
        const run = this.chain
            .then(() => this.playInner(state, playerID))
            .catch((e) => {
                console.error('AI: unexpected error in SolverBot.play', e);
                return {action: rejectedAction()};
            });
        // Keep the chain alive after a failure.
        this.chain = run.then(() => {}, () => {});
        return run;
    }

    async playInner(state, playerID) {
        const {G, ctx} = state;

        // Turn changed / game over: abandon the plan (it is only valid for its turn).
        if (ctx.gameover !== undefined || ctx.phase !== 'play' || ctx.currentPlayer !== playerID) {
            this.resetPlan();
            return {action: rejectedAction()};
        }

        if (Number.isInteger(state._stateID)) {
            if (state._stateID < this.maxSeenStateID) {
                // A stale capture: any action computed here would be dropped by the
                // master as a stale stateID, and the newer capture has its own call.
                return {action: rejectedAction()};
            }
            this.maxSeenStateID = state._stateID;
        }

        const retry = this.confirmLastAction(state, playerID);
        if (retry) return retry;

        // A plan could not be completed this turn: make only the legal give-up move
        // so a broken plan can never stall the game (a turn change resets this).
        if (this.fallbackTurn === ctx.turn) {
            return this.emitFallback(state, playerID);
        }

        if (this.pending.length > 0) {
            await this.pause('step');
            const step = this.takeNext(state, playerID);
            if (step) return step;
        }

        await this.pause('think');
        const plan = await this.plan(G, ctx, playerID);
        if (!plan) {
            return this.emitFallback(state, playerID);
        }
        const actions = plan.actions.map((a) => toMoveAction(a, playerID));
        this.pending = actions.slice(1);
        // The first action of the plan is handed over directly; the rest is queued.
        const first = this.emit(actions[0], state, playerID);
        return first || this.emitFallback(state, playerID);
    }

    // Check that the action returned last time landed. Every applied action bumps
    // _stateID, but so does the human's hand reorder, so the state id alone cannot
    // tell us — compare the tiles the action moves instead. A step that did not land
    // must be re-sent, never skipped: the rest of the plan assumes it applied.
    confirmLastAction(state, playerID) {
        if (!this.unconfirmed) return null;
        if (effectVisible(this.unconfirmed.expected, state)) {
            this.unconfirmed = null;
            this.stepRetries = 0;
            this.planFailures = 0;
            return null;
        }
        if (this.stepRetries < MAX_STEP_RETRIES) {
            this.stepRetries++;
            const expected = expectedEffect(this.unconfirmed.action, state, playerID);
            if (expected === null) {
                // The step no longer applies to the board: re-plan instead of retrying.
                this.abandonPlan(state.ctx);
                return null;
            }
            this.unconfirmed = {action: this.unconfirmed.action, expected};
            // No pacing pause for a re-send: it is a lost event, not a new move.
            return {action: this.unconfirmed.action};
        }
        this.abandonPlan(state.ctx);
        return null;
    }

    takeNext(state, playerID) {
        const action = this.pending.shift();
        return action ? this.emit(action, state, playerID) : null;
    }

    // Hand an action to the master and remember the effect it must produce.
    emit(action, state, playerID) {
        const expected = expectedEffect(action, state, playerID);
        if (expected === null) {
            this.abandonPlan(state.ctx);
            return null;
        }
        this.unconfirmed = {action, expected};
        return {action};
    }

    async plan(G, ctx, playerID) {
        let plan = null;
        let failure = null;
        try {
            plan = await this.planner(G, ctx, playerID);
        } catch (e) {
            failure = e;
        }
        if (!plan || !plan.actions || plan.actions.length === 0) {
            // The solver (or the layout realiser) could not produce a move. This used
            // to degrade silently to a weaker planner; now it is reported once and the
            // bot takes a legal "give up" action so the game can never stall.
            if (!this.reportedFailure) {
                this.reportedFailure = true;
                console.error(
                    'AI: optimal solver unavailable or could not realise a move — the bot ' +
                    'will only draw until this is fixed. Check that highs.wasm is served ' +
                    '(in dev: vite optimizeDeps.exclude ["highs"], see vite.config.js).',
                    failure || '',
                );
            }
            return null;
        }
        return plan;
    }

    fallbackAction(G, playerID) {
        const move = G.tilesPool.length > 0 ? 'drawTile' : 'endTurn';
        return toMoveAction({move, args: []}, playerID);
    }

    // The give-up move is always legal and always ends the turn; emit it even if the
    // effect cannot be described (it must never be dropped in favour of a stall).
    emitFallback(state, playerID) {
        const action = this.fallbackAction(state.G, playerID);
        const expected = expectedEffect(action, state, playerID);
        this.unconfirmed = expected ? {action, expected} : null;
        return {action};
    }

    abandonPlan(ctx) {
        this.pending = [];
        this.unconfirmed = null;
        this.stepRetries = 0;
        this.planFailures++;
        if (this.planFailures >= MAX_PLAN_FAILURES) {
            this.fallbackTurn = ctx.turn;
        }
    }

    resetPlan() {
        this.pending = [];
        this.unconfirmed = null;
        this.stepRetries = 0;
        this.planFailures = 0;
        this.fallbackTurn = null;
        this.pacingSpent = 0;
    }

    // Human-like pause before planning ("think") or between plan steps. Randomised
    // inside the configured range and clamped to the per-turn budget, so a big plan
    // can never make the bot's turn drag on.
    async pause(kind) {
        if (!this.pacing) return;
        const [lo, hi] = kind === 'think' ? this.pacing.thinkMs : this.pacing.stepMs;
        const budgetLeft = Math.max(0, this.pacing.maxTotalMs - this.pacingSpent);
        const ms = Math.min(lo + this.random() * (hi - lo), budgetLeft);
        this.pacingSpent += ms;
        if (ms > 0) await this.sleep(ms);
    }
}
