import {createBotDriver} from '../rummikub/ai/botDriver.js';

// A minimal stand-in for a boardgame.io client: only what the driver uses.
function makeClient(initialState) {
    let state = initialState;
    let listener = null;
    const dispatched = [];
    return {
        store: {
            getState: () => state,
            dispatch: (action) => dispatched.push(action),
        },
        subscribe(fn) {
            listener = fn;
            fn(state);
            return () => {
                listener = null;
            };
        },
        push(next) {
            state = next;
            if (listener) listener(next);
        },
        hasListener: () => listener !== null,
        dispatched,
    };
}

const stateFor = ({current = '1', phase = 'play', gameover, timerExpireAt = 0, stateID = 1} = {}) => ({
    _stateID: stateID,
    G: {timerExpireAt},
    ctx: {currentPlayer: current, phase, gameover, numPlayers: 2},
});

const moveAction = (playerID = '1') => ({
    type: 'MAKE_MOVE',
    payload: {type: 'moveTiles', args: [], playerID, credentials: undefined},
});

const stubBot = (action = moveAction()) => ({play: jest.fn(async () => ({action}))});

describe('bot driver', () => {
    test('dispatches the planned action with the seat credentials', async () => {
        const client = makeClient(stateFor());
        const bot = stubBot();
        const driver = createBotDriver({client, seat: '1', credentials: 'secret', bot});

        await driver.tick();

        expect(bot.play).toHaveBeenCalledTimes(1);
        expect(bot.play).toHaveBeenCalledWith(stateFor(), '1');
        expect(client.dispatched).toHaveLength(1);
        expect(client.dispatched[0].payload).toMatchObject({
            type: 'moveTiles', playerID: '1', credentials: 'secret',
        });
        driver.stop();
    });

    test('does nothing off-turn, before the play phase and on game over', async () => {
        const bot = stubBot();

        for (const state of [
            stateFor({current: '0'}),
            stateFor({phase: 'playersJoin'}),
            stateFor({gameover: {winner: '0'}}),
        ]) {
            const client = makeClient(state);
            const driver = createBotDriver({client, seat: '1', credentials: 'c', bot});
            await driver.tick();
            expect(bot.play).not.toHaveBeenCalled();
            expect(client.dispatched).toHaveLength(0);
            driver.stop();
        }
    });

    test('notifies once when the game is over', async () => {
        const onGameOver = jest.fn();
        const client = makeClient(stateFor({gameover: {winner: '0'}}));
        const driver = createBotDriver({
            client, seat: '1', credentials: 'c', bot: stubBot(), onGameOver,
        });
        await driver.tick();
        await driver.tick();
        expect(onGameOver).toHaveBeenCalledTimes(1);
        driver.stop();
    });

    test('never dispatches the off-turn no-op (null playerID)', async () => {
        const client = makeClient(stateFor());
        const driver = createBotDriver({
            client, seat: '1', credentials: 'c',
            bot: stubBot(moveAction(null)),
        });
        await driver.tick();
        expect(client.dispatched).toHaveLength(0);
        driver.stop();
    });

    test('ends the turn itself when the match turn timer has expired', async () => {
        const client = makeClient(stateFor({timerExpireAt: 1000}));
        const bot = stubBot();
        const driver = createBotDriver({
            client, seat: '1', credentials: 'c', bot, now: () => 2000,
        });
        await driver.tick();
        expect(bot.play).not.toHaveBeenCalled();
        expect(client.dispatched).toHaveLength(1);
        expect(client.dispatched[0].payload).toMatchObject({
            type: 'endTurn', playerID: '1', credentials: 'c',
        });
        driver.stop();
    });

    test('keeps one play() in flight and collapses extra ticks', async () => {
        const client = makeClient(stateFor());
        let resolvePlay;
        const bot = {
            play: jest.fn(() => new Promise((resolve) => {
                resolvePlay = resolve;
            })),
        };
        const driver = createBotDriver({client, seat: '1', credentials: 'c', bot, tickMs: 5});

        const first = driver.tick();
        await Promise.resolve();
        await driver.tick(); // must not start a second play
        expect(bot.play).toHaveBeenCalledTimes(1);

        resolvePlay({action: moveAction()});
        await first;
        expect(client.dispatched).toHaveLength(1);
        driver.stop();
    });

    test('start() subscribes and schedules a tick on state updates; stop() cleans up', async () => {
        jest.useFakeTimers();
        try {
            const client = makeClient(stateFor());
            const bot = stubBot();
            const driver = createBotDriver({client, seat: '1', credentials: 'c', bot, tickMs: 50});

            driver.start();
            expect(client.hasListener()).toBe(true);
            await jest.advanceTimersByTimeAsync(50);
            expect(bot.play).toHaveBeenCalledTimes(1);

            client.push({...stateFor(), _stateID: 2});
            await jest.advanceTimersByTimeAsync(50);
            expect(bot.play).toHaveBeenCalledTimes(2);

            driver.stop();
            expect(client.hasListener()).toBe(false);
            await jest.advanceTimersByTimeAsync(500);
            expect(bot.play).toHaveBeenCalledTimes(2);
        } finally {
            jest.useRealTimers();
        }
    });
});
