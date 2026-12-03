import {Server, Origins} from 'boardgame.io/dist/cjs/server.js';
import {Rummikub} from "./rummikub/Game.js";
import {attachPresence} from "./rummikub/presence/attachPresence.js";

const server = Server(
    {
        games: [Rummikub],
        origins: [Origins.LOCALHOST, '*']
    }
);
// Live cursors + remote drag previews (dev counterpart of src/server.js).
attachPresence(server);
server.run(9119);
