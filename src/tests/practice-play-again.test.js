import {Client} from 'boardgame.io/client';
import {Local} from 'boardgame.io/multiplayer';
import {Rummikub} from '../rummikub/Game.js';
import {SolverBot} from '../rummikub/ai/SolverBot.js';

// Regression test for "Play Again" in practice mode: boardgame.io's Local transport
// caches its master (and therefore the bot instances) per game object, so a second
// match used to reuse the finished match's SolverBot. Its per-match bookkeeping (the
// highest state id it has seen) then rejected every state of the new match and the
// bot never moved — the game stalled on the bot's turn with the timer running out.
// Practice.jsx fixes this by giving every match its own Local transport
// (`storageKey: matchID`), which this test mirrors.

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class RecordingBot extends SolverBot {
    constructor(...args) {
        super(...args);
        RecordingBot.instances.push(this);
    }
}
RecordingBot.instances = [];

// Tiny pacing so the bot acts within a few hundred ms.
const game = {
    ...Rummikub,
    ai: {...Rummikub.ai, pacing: {thinkMs: [10, 30], stepMs: [10, 30], maxTotalMs: 1000}},
};

const poll = async (fn, timeoutMs = 5000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        if (fn()) return true;
        await wait(25);
    }
    return false;
};

// A single bots object, like Practice.jsx's PRACTICE_BOTS: `Local` compares it when
// deciding whether to reuse its cached master, so recreating it would mask the bug.
const TEST_BOTS = {'1': RecordingBot};

const openMatch = (matchID) => {
    const client = Client({
        game,
        numPlayers: 2,
        multiplayer: Local({bots: TEST_BOTS, persist: false, storageKey: matchID}),
        playerID: '0',
        matchID,
    });
    client.start();
    return client;
};

describe('practice "Play Again"', () => {
    test('a new match gets a fresh bot and the bot plays its turn', async () => {
        RecordingBot.instances = [];

        // Match one: the human seat exists, the phase moves to play, and the bot
        // (seat 1) takes the opening turn, ending it back to the human.
        const first = openMatch('play-again-one');
        first.events.endPhase();
        const firstBotActed = await poll(() => first.getState().ctx.currentPlayer === '0');
        expect(firstBotActed).toBe(true);
        expect(RecordingBot.instances).toHaveLength(1);
        first.stop();

        // Match two: a *new* match with the same game object must build a new master
        // and a new bot, and that bot must act instead of rejecting the new states.
        const second = openMatch('play-again-two');
        second.events.endPhase();
        expect(RecordingBot.instances).toHaveLength(2);
        const secondBotActed = await poll(() => second.getState().ctx.currentPlayer === '0');
        expect(secondBotActed).toBe(true);
        expect(second.getState()._stateID).toBeGreaterThan(1);
        second.stop();

        // Let the last 100ms bot heartbeats drain before the test ends.
        await wait(250);
    }, 30000);
});
