import {Bot} from 'boardgame.io/ai';
import {planTurnOptimal} from './solverPlan.js';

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

export class SolverBot extends Bot {
    constructor({enumerate, seed} = {}) {
        super({enumerate, seed});
        // The turn planner. Kept as an instance field so tests can substitute a failing
        // planner; production always uses the ILP solver.
        this.planner = planTurnOptimal;
        this.pending = [];
        this.reportedFailure = false;
    }

    async play(state, playerID) {
        const {G, ctx} = state;

        // Continue a queued optimal turn. Abort if the turn changed or game over.
        if (this.pending.length > 0) {
            if (ctx.gameover !== undefined || ctx.currentPlayer !== playerID) {
                this.pending = [];
            } else {
                return Promise.resolve({action: this.pending.shift()});
            }
        }

        if (ctx.gameover !== undefined || ctx.phase !== 'play' || ctx.currentPlayer !== playerID) {
            return Promise.resolve({action: rejectedAction()});
        }

        let plan = null;
        let failure = null;
        try {
            plan = await this.planner(G, ctx, playerID);
        } catch (e) {
            failure = e;
        }

        if (!plan) {
            // The solver (or the layout realiser) could not produce a move. This used to
            // degrade silently to a weaker planner; now it is reported once and the bot
            // takes a legal "give up" action so the game can never stall.
            if (!this.reportedFailure) {
                this.reportedFailure = true;
                console.error(
                    'AI: optimal solver unavailable or could not realise a move — the bot ' +
                    'will only draw until this is fixed. Check that highs.wasm is served ' +
                    '(in dev: vite optimizeDeps.exclude ["highs"], see vite.config.js).',
                    failure || '',
                );
            }
            const move = G.tilesPool.length > 0 ? 'drawTile' : 'endTurn';
            return Promise.resolve({action: toMoveAction({move, args: []}, playerID)});
        }
        if (plan.actions.length === 0) {
            return Promise.resolve({action: rejectedAction()});
        }

        if (plan.kind === 'rearrange' && plan.actions.length > 1) {
            // Atomic multi-move: queue all but the first, dispatch the first.
            const actions = plan.actions.map((a) => toMoveAction(a, playerID));
            this.pending = actions.slice(1);
            return Promise.resolve({action: actions[0]});
        }
        return Promise.resolve({action: toMoveAction(plan.actions[0], playerID)});
    }
}
