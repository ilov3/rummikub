import {Server, Origins} from 'boardgame.io/dist/cjs/server.js';
import {Rummikub} from "./rummikub/Game.js";
import {attachPresence} from "./rummikub/presence/attachPresence.js";
import {attachTimeApi} from "./rummikub/timeApi.js";
import {attachBotHost} from "./serverBot/botHost.js";

const server = Server(
    {
        games: [Rummikub],
        origins: [Origins.LOCALHOST, '*']
    }
);
// Lets clients align their clock with the server's (turn deadlines are server
// epochs; a skewed browser clock would mis-render / early-end the timer).
attachTimeApi(server.app);
// Live cursors + remote drag previews (dev counterpart of src/server.js).
attachPresence(server);
server.run(9119).then(() => {
    // AI seats are played in this process (see src/serverBot/botHost.js).
    attachBotHost({game: Rummikub, serverUrl: 'http://localhost:9119'});
}).catch((e) => console.warn('[bot] host failed to start:', e && e.message ? e.message : e));
