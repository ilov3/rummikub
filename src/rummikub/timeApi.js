// Small HTTP endpoint that lets clients align their clock with the server's.
// Game turn deadlines (`G.timerExpireAt`) are server epochs compared against the
// browser clock, so a skewed client would show extra/less time and could end its
// turn early. This route is the only server time source the client needs.
//
// boardgame.io calls configureApp (its own CORS middleware + API router) only
// when server.run() executes, i.e. after this middleware is attached, so it runs
// first for every request and must set its own CORS header.
export const SERVER_TIME_PATH = '/api/time';

export function attachTimeApi(app) {
    app.use(async (ctx, next) => {
        if (ctx.path !== SERVER_TIME_PATH) return next();
        ctx.set('Access-Control-Allow-Origin', '*');
        ctx.set('Cache-Control', 'no-store');
        ctx.body = {now: Date.now()};
    });
}
