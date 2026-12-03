import {Client, LobbyClient} from 'boardgame.io/dist/cjs/client.js';
import {SocketIO} from 'boardgame.io/dist/cjs/multiplayer.js';
import {BOT_NAME, normalizeBotSeats} from '../rummikub/botSeats.js';
import {createBotDriver} from '../rummikub/ai/botDriver.js';

// Server-side AI seats for online matches.
//
// boardgame.io has no server-side bot loop, so the host plays a bot seat the same way
// a browser does: it joins the seat through the lobby (getting that seat's
// credentials), connects a headless Client to the game's own socket.io server over
// loopback, and lets a bot driver dispatch moves through it. Because it lives in the
// server process, the bot keeps playing when every human tab is closed or frozen, and
// the seat's credentials never reach a browser.
//
// Discovery is a poll of the lobby (a match carries `setupData.botSeats`): a bot seat
// is claimed as soon as the match exists. "Play Again" creates a new match with the
// same setupData, so it is claimed the same way.
//
// All handlers are defensive: a bot host failure must never take the game server
// down. The worst case is "the AI seat does not play".

const GAME_OVER_GRACE_MS = 2000;
const CLAIM_RETRY_MS = 60000;

export function attachBotHost({game, serverUrl, pollMs = 1500, log = console} = {}) {
    const lobby = new LobbyClient({server: serverUrl});
    const runners = new Map();   // `${matchID}:${seat}` -> {client, driver}
    const failed = new Map();    // key -> timestamp of the last failed claim
    let timer = null;
    let stopped = false;
    let polling = false;

    if (!game || !game.name || !serverUrl) {
        log.warn?.('[bot] host not started: missing game or serverUrl');
        return {stop() {}, size: () => 0, poll: async () => {}};
    }

    const stopRunner = (key) => {
        const runner = runners.get(key);
        if (!runner) return;
        runners.delete(key);
        try {
            runner.driver.stop();
        } catch (e) {
            // ignore: the driver is being torn down
        }
        try {
            runner.client.stop();
        } catch (e) {
            // ignore: the client is being torn down
        }
    };

    const stopAfterGameOver = (key) => {
        const handle = setTimeout(() => stopRunner(key), GAME_OVER_GRACE_MS);
        if (typeof handle.unref === 'function') handle.unref();
    };

    const claim = async (match, seat) => {
        const key = `${match.matchID}:${seat}`;
        if (stopped || runners.has(key)) return;
        const players = match.players || [];
        const slot = players[Number(seat)];
        if (!slot) return;

        // A named seat is taken: by a human (a seat-picking bug) or by another host.
        // Either way this host must not try to join it.
        if (slot.name) {
            if (slot.name !== BOT_NAME) failed.set(key, Date.now());
            return;
        }
        const lastFailure = failed.get(key);
        if (lastFailure !== undefined && Date.now() - lastFailure < CLAIM_RETRY_MS) return;

        try {
            const joined = await lobby.joinMatch(game.name, match.matchID, {
                playerID: seat,
                playerName: BOT_NAME,
                data: {bot: true},
            });
            const credentials = joined.playerCredentials;
            const client = Client({
                game,
                numPlayers: players.length,
                multiplayer: SocketIO({server: serverUrl}),
                matchID: match.matchID,
                playerID: seat,
                credentials,
            });
            const driver = createBotDriver({
                client,
                seat,
                credentials,
                game,
                onGameOver: () => stopAfterGameOver(key),
            });
            client.start();
            driver.start();
            runners.set(key, {client, driver});
            log.info?.(`[bot] playing seat ${seat} of match ${match.matchID}`);
        } catch (e) {
            failed.set(key, Date.now());
            log.warn?.(`[bot] could not claim seat ${seat} of match ${match.matchID}:`,
                e && e.message ? e.message : e);
        }
    };

    const poll = async () => {
        if (stopped || polling) return;
        polling = true;
        try {
            const {matches} = await lobby.listMatches(game.name);
            const wanted = new Set();
            for (const match of matches || []) {
                if (!match || match.gameover) continue;
                const players = match.players || [];
                const seats = normalizeBotSeats(
                    match.setupData && match.setupData.botSeats,
                    players.length,
                );
                for (const seat of seats) {
                    const key = `${match.matchID}:${seat}`;
                    wanted.add(key);
                    await claim(match, seat);
                }
            }
            // Release runners whose match disappeared (storage reset, deleted match).
            for (const key of [...runners.keys()]) {
                if (!wanted.has(key)) stopRunner(key);
            }
        } catch (e) {
            log.warn?.('[bot] discovery poll failed:', e && e.message ? e.message : e);
        } finally {
            polling = false;
        }
    };

    const start = () => {
        void poll();
        timer = setInterval(() => {
            void poll();
        }, pollMs);
        if (typeof timer.unref === 'function') timer.unref();
    };

    start();

    return {
        poll,
        size: () => runners.size,
        stop() {
            stopped = true;
            if (timer) clearInterval(timer);
            timer = null;
            for (const key of [...runners.keys()]) stopRunner(key);
        },
    };
}
