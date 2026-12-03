import {Client} from 'boardgame.io/client';
import {Local} from 'boardgame.io/multiplayer';
import {Rummikub} from '../rummikub/Game.js';
import {planTurnOptimal} from '../rummikub/ai/solverPlan.js';
import {isBoardValid} from '../rummikub/moveValidation.js';

// Drives both seats with the optimal planner (both players act as the bot) over the
// real Rummikub game and asserts the game always terminates without an invalid move
// and never leaves an invalid board.
//
// Mirrors SolverBot's execution model: an optimal turn is a coordinated multi-move
// whose intermediate board is INVALID, so its actions run atomically, in order.
function driveStep(client, plan) {
    for (const a of plan.actions) client.moves[a.move](...a.args);
}

async function selfPlay(maxSteps) {
    const multiplayer = Local();
    const client0 = Client({game: Rummikub, numPlayers: 2, multiplayer, playerID: '0'});
    const client1 = Client({game: Rummikub, numPlayers: 2, multiplayer, playerID: '1'});
    client0.start();
    client1.start();
    // In the real game only player 0's client advances playersJoin -> play, so a
    // single endPhase puts both clients in the 'play' phase.
    client0.events.endPhase();

    let steps = 0;
    // client0 is always connected and receives every update, so use it as the
    // source of truth for whose turn it is and whether the game is over.
    let state = client0.getState();
    while (state.ctx.gameover === undefined) {
        if (steps >= maxSteps) {
            throw new Error(`self-play did not terminate within ${maxSteps} steps`);
        }
        if (state.ctx.phase !== 'play') {
            throw new Error(`unexpected phase: ${state.ctx.phase}`);
        }
        const current = state.ctx.currentPlayer;
        const client = current === '0' ? client0 : client1;
        const plan = await planTurnOptimal(state.G, state.ctx, current);
        if (!plan || !plan.actions.length) {
            throw new Error(`bot produced no action on player ${current}'s turn`);
        }
        driveStep(client, plan);

        state = client0.getState();
        if (state.transients && state.transients.error) {
            throw new Error(`invalid move: ${JSON.stringify(state.transients.error)}`);
        }
        if (!isBoardValid(state.G)) {
            throw new Error('board became invalid mid-game');
        }
        steps++;
    }
    return {steps, gameover: state.ctx.gameover, G: state.G};
}

describe('AI self-play (solver vs solver)', () => {
    test('a seeded game terminates with a winner and no invalid moves', async () => {
        const result = await selfPlay(800);
        expect(result.gameover).toBeDefined();
        expect(result.gameover.winner).toBeDefined();
        expect(result.gameover.points).toBeDefined();
        expect(result.steps).toBeGreaterThan(0);
        expect(isBoardValid(result.G)).toBe(true);
    }, 120000);
});
