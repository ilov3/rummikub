import {SolverBot} from './SolverBot.js';

// Drives one bot seat over any boardgame.io client. The online bot host uses a real
// SocketIO client; tests inject a fake one, which keeps the driver transport-agnostic.
//
// Two triggers are needed:
//  - the client's state subscription (debounced by tickMs) for normal progress;
//  - a periodic watchdog tick, because the master drops stale actions SILENTLY (no
//    update is emitted), and SolverBot only re-sends a lost step when play() is
//    called again. A state-only loop would stop after one dropped dispatch.
//
// Exactly one play() is in flight at a time; a tick that arrives meanwhile collapses
// into one trailing tick, so a paced plan is never raced by its own heartbeats.

const endTurnAction = (seat, credentials) => ({
    type: 'MAKE_MOVE',
    payload: {type: 'endTurn', args: [], playerID: seat, credentials},
});

export function createBotDriver({
    client,
    seat,
    credentials,
    game,
    bot,
    tickMs = 100,
    watchdogMs = 1000,
    now = () => Date.now(),
    onGameOver,
} = {}) {
    const playerID = String(seat);
    // A SolverBot keeps per-match bookkeeping (seen state ids, queued plan), so a
    // driver — and therefore its bot — is created for exactly one match seat.
    const botInstance = bot || new SolverBot({
        game,
        enumerate: game && game.ai && game.ai.enumerate,
    });

    let started = false;
    let stopped = false;
    let timer = null;
    let watchdog = null;
    let unsubscribe = null;
    let inFlight = null;
    let trailing = false;
    let gameOverNotified = false;

    const currentState = () => (client && client.store ? client.store.getState() : null);

    const dispatch = (action) => {
        if (!action || !action.payload) return false;
        if (action.payload.playerID == null) return false;           // off-turn no-op
        if (String(action.payload.playerID) !== playerID) return false;
        client.store.dispatch({
            ...action,
            payload: {...action.payload, credentials},
        });
        return true;
    };

    const schedule = (ms) => {
        if (stopped || timer) return;
        timer = setTimeout(() => {
            timer = null;
            void tick();
        }, ms);
    };

    const tick = async () => {
        if (stopped) return;
        const state = currentState();
        if (!state || !state.ctx) return;

        if (state.ctx.gameover !== undefined) {
            if (!gameOverNotified) {
                gameOverNotified = true;
                if (typeof onGameOver === 'function') onGameOver();
            }
            return;
        }
        if (state.ctx.phase !== 'play' || String(state.ctx.currentPlayer) !== playerID) return;

        // A bot turn must never outlive the match's turn timer. moves.endTurn safely
        // resolves a dirty/invalid board through its draw/rollback path.
        const expires = state.G && state.G.timerExpireAt;
        if (expires && now() > expires) {
            dispatch(endTurnAction(playerID, credentials));
            return;
        }

        if (inFlight) {
            trailing = true;
            return;
        }
        inFlight = (async () => {
            const {action} = await botInstance.play(state, playerID);
            dispatch(action);
        })().catch((e) => {
            console.error('[bot] driver tick failed', e);
        }).finally(() => {
            inFlight = null;
            if (trailing) {
                trailing = false;
                schedule(tickMs);
            }
        });
    };

    return {
        tick,
        get bot() {
            return botInstance;
        },
        start() {
            if (started) return;
            started = true;
            // subscribe() calls back immediately with the current state, which
            // schedules the first tick.
            unsubscribe = client.subscribe(() => schedule(tickMs));
            watchdog = setInterval(() => {
                void tick();
            }, watchdogMs);
            if (typeof watchdog.unref === 'function') watchdog.unref();
        },
        stop() {
            stopped = true;
            if (timer) clearTimeout(timer);
            timer = null;
            if (watchdog) clearInterval(watchdog);
            watchdog = null;
            if (unsubscribe) {
                try {
                    unsubscribe();
                } catch (e) {
                    // the client is going away
                }
                unsubscribe = null;
            }
        },
    };
}
