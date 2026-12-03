import {Server} from 'boardgame.io/dist/cjs/server.js';
import {Client, LobbyClient} from 'boardgame.io/dist/cjs/client.js';
import {SocketIO} from 'boardgame.io/dist/cjs/multiplayer.js';
import {Rummikub} from '../rummikub/Game.js';
import {attachBotHost} from '../serverBot/botHost.js';

// End-to-end: a real boardgame.io server on an ephemeral port, one human client and
// the server-side bot host. Pins the internals the host relies on: lobby setupData,
// joining the bot seat, per-seat credentials on dispatched actions, and the bot
// playing through the socket.

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const waitFor = async (fn, timeoutMs = 15000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        if (await fn()) return true;
        await wait(50);
    }
    return false;
};

describe('online AI seat (server-side bot host)', () => {
    let server;
    let servers;
    let url;
    let lobby;
    let host;

    beforeAll(async () => {
        server = Server({games: [Rummikub], origins: ['*']});
        servers = await server.run(0);
        url = `http://localhost:${servers.appServer.address().port}`;
        lobby = new LobbyClient({server: url});
        host = attachBotHost({
            game: Rummikub,
            serverUrl: url,
            pollMs: 50,
            log: {info() {}, warn() {}},
        });
    }, 30000);

    afterAll(async () => {
        if (host) host.stop();
        if (server && servers) server.kill(servers);
        await wait(100);
    });

    test('the bot claims its seat and plays the opening turn', async () => {
        const {matchID} = await lobby.createMatch('Rummikub', {
            numPlayers: 2,
            setupData: {timePerTurn: 60, botSeats: ['1']},
        });
        const alice = await lobby.joinMatch('Rummikub', matchID, {
            playerID: '0', playerName: 'Alice',
        });
        const human = Client({
            game: Rummikub,
            numPlayers: 2,
            multiplayer: SocketIO({server: url}),
            matchID,
            playerID: '0',
            credentials: alice.playerCredentials,
        });
        human.start();

        // The bot host claims the reserved seat on its own.
        const claimed = await waitFor(async () => {
            const match = await lobby.getMatch('Rummikub', matchID);
            return !!(match.players[1] && match.players[1].name === 'Bot');
        });
        expect(claimed).toBe(true);

        // The board component normally starts the play phase; this headless client
        // does it explicitly once both seats are named.
        await waitFor(() => {
            const state = human.getState();
            return !!(state && state.ctx && state.ctx.phase === 'playersJoin');
        });
        human.events.endPhase();

        // After playersJoin the bot (seat 1) is the current player; it must play and
        // hand the turn back to the human.
        const acted = await waitFor(() => {
            const state = human.getState();
            return !!(state && state.ctx.phase === 'play' && state.ctx.currentPlayer === '0');
        }, 20000);

        const state = human.getState();
        expect(state.ctx.phase).toBe('play');
        expect(acted).toBe(true);
        expect(state._stateID).toBeGreaterThan(1);
        // A real move happened: either the opening meld landed or the bot drew.
        const botTilesOnBoard = Object.values(state.G.tilePositions)
            .filter((pos) => pos && pos.gridId === 'b').length;
        expect(botTilesOnBoard > 0 || state.G.tilesPool.length < 78).toBe(true);

        human.stop();
    }, 40000);
});
