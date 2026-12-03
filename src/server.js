import {Server, Origins} from 'boardgame.io/dist/cjs/server.js';
import path from 'path';
import serve from 'koa-static';
import {Rummikub} from "./rummikub/Game.js";
import {FRONTEND_ADDR} from "./rummikub/constants.js";
import {attachPresence} from "./rummikub/presence/attachPresence.js";

const server = Server({
    games: [Rummikub],
    apiOrigins: [Origins.LOCALHOST, `http://${FRONTEND_ADDR}`],
    origins: [Origins.LOCALHOST, `http://${FRONTEND_ADDR}`]
});
// Live cursors + remote drag previews on a /presence namespace of the same
// socket.io server (never touches game state).
attachPresence(server);
const PORT = process.env.PORT || 9119;

// Build path relative to the server.js file
const frontEndAppBuildPath = path.resolve(import.meta.dirname, '../build');
server.app.use(serve(frontEndAppBuildPath))

server.run(PORT, () => {
    server.app.use(
        async (ctx, next) => await serve(frontEndAppBuildPath)(
            Object.assign(ctx, {path: 'index.html'}),
            next
        )
    )
});

