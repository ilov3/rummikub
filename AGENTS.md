# AGENTS.md

Rummikub online multiplayer game: React 18 + boardgame.io 0.50 frontend, plain JS (no TypeScript), Vite 6, Jest.

## Requirements & setup

- Node v22 required (README, `node:22-alpine` Dockerfile).
- `.env` is **required** — both `npm start` (`source .env && vite`) and `npm run serve` (`node --env-file .env`) fail without it. Create it with `cp .env.example .env`.

## Running locally (multiplayer needs two processes)

```sh
npm start        # Vite frontend on :3000
npm run serve    # boardgame.io dev server on :9119 (src/devServer.js)
```

`npm run dev` is the same as `npm start` without loading `.env`.

## Tests

- `npm test` (Jest). Unit tests for pure game logic only, in `src/tests/*.test.js`.
- Single test file: `npx jest src/tests/order-by.test.js`; single test: `npx jest -t "test name"`.
- Jest config uses `clearMocks: true` and `setupFiles: ['src/tests/setupEnv.js']` (sets `REACT_APP_*` fallbacks so `constants.js` doesn't read NaN); environment is `node`, no DOM. Config is `jest.config.cjs` (`.cjs` required because package.json has `"type": "module"`).
- `src/setupTests.js` is a CRA leftover and is **not** wired into `jest.config.cjs` — testing-library matchers are unavailable in tests.
- The drag-preview UI (React/DnD) is not unit-testable in this setup; its pure core (`computeMoveResult`, `getPreviewPositions`) is covered in `src/tests/compute-move.test.js`. Drag interactions need manual QA (Chrome + Firefox: drop, Esc cancel, release outside the grids, turn timeout mid-drag).
- No lint or typecheck scripts exist (eslint config in package.json but eslint is not installed). `playwright` is a devDependency with no config or tests.

## Environment variables (non-obvious)

- Variables use the legacy `REACT_APP_` prefix and are injected as `process.env.*` via a custom `define` plugin in `vite.config.js` — this is NOT standard Vite (`import.meta.env` / `VITE_` prefix). Do not rename them.
- `REACT_APP_SERVER_HOST` / `REACT_APP_SERVER_PORT` / `REACT_APP_SERVER_PROTO` tell the client where the game server lives; `REACT_APP_TILES_TO_DRAW` and `REACT_APP_FIRST_MOVE_SCORE_LIMIT` change game rules at build/dev time.

## Architecture

- Game definition (boardgame.io): `src/rummikub/Game.js` (setup, phases, move list).
- Move handlers: `src/rummikub/moves.js`; validation/scoring logic: `src/rummikub/moveValidation.js`, `boardUtil.js`, `util.js`; tile ordering: `src/rummikub/orderTiles.js`.
- Live drag preview: `computeMoveResult` (pure, returns a patch of changed tilePositions or null) in `moves.js` is the single source of truth for both the `moveTiles` server move and the client preview; `getPreviewPositions` in `boardUtil.js` merges the patch into render positions. `DragContext.js` + `DragTracker` (in `Board.jsx`, inside the DndProvider) publish the dragged tile id and its origin cell **snapshotted at drag start** (live `G` can change mid-drag: turn timeout, opponent updates). `GridContainer` keeps the dragged `Tile` mounted in its origin cell (hidden anchor — unmounting the active drag source breaks the drag, esp. Esc-cancel in Firefox) and renders moving tiles as non-interactive `TilePreview` ghosts at their destination.
- React UI: `src/rummikub/components/` (board, hand, lobby, match). `src/App.jsx` / `src/index.jsx` are the frontend entrypoints.
- AI bot (`src/rummikub/ai/`): runs **client-side in practice** via `Local({bots})` and **server-side for online AI seats** (see the "Online AI seats" bullet). There is exactly one planner — the **ILP solver** (no heuristic fallback): `solverPlan.js` (`planTurnOptimal`) formulates the turn as an integer program over tile types, solves it with HiGHS compiled to WebAssembly (`candidateSets.js` enumerates every candidate meld, `ilp.js` builds the LP text, `highsSolver.js` wraps the solver), and `realize.js` turns the selected melds into `moveTiles` actions. `SolverBot` extends `Bot`; an optimal turn is a coordinated multi-move (`kind: 'rearrange'`) that leaves the board INVALID between its `moveTiles` steps, so the bot queues the remaining actions on the instance and replays them atomically. `sequences.js` (`getBoardSequences`) and `layout.js` (`getBoardRows`) mirror the game's board model. `G.botSeats` is descriptive-only dead state (the real seat wiring is `Local({bots:{'1': SolverBot}})` in `Practice.jsx`) — do NOT trust it for authorization. **`turn.activePlayers` must stay `{all: Stage.NULL}`** so a waiting player can reorder their own hand (hand-to-hand moves + the 789/777 sort); board moves are still gated on `ctx.currentPlayer` inside the move handlers. Because that makes `ctx.activePlayers` include every player, `Local`'s `GetBotPlayer` fires the bot on the human's turn too — `SolverBot` handles this by returning a **rejected** action off-turn (`payload.playerID: null`, never active) so the master drops it without a state change/livelock. Practice route: `/practice` (`Practice.jsx` + `PracticeBoard.jsx`); the lobby "Play vs AI" group carries the turn length and links to `/practice?time=<seconds>` (parsed by `src/rummikub/turnTime.js`, default 60s, same option list as the create-game form), which becomes `G.timePerTurn` in the practice setup — so the player's turn timer and the bot's turn length follow the chosen value.
- **HiGHS/WASM gotcha (do not remove):** `vite.config.js` has `optimizeDeps: {exclude: ['highs']}`. HiGHS loads its wasm via `new URL("highs.wasm", import.meta.url)`; when Vite pre-bundles the package into `node_modules/.vite/deps` it does **not** copy `highs.wasm`, the URL falls back to the dev server's `index.html`, and every solve dies with `WebAssembly.instantiate(): expected magic word` — which used to silently degrade the bot. The production build emits the wasm as a hashed asset and is fine. Solver failures are `console.error`-ed once per reason (no silent fallback). `ai/solverHealth.js` (`checkSolver`) runs a trivial LP through the real solver and caches the result; the lobby probes it on mount and **disables "Play vs AI"** (tooltip explains why) unless the probe succeeds, since the solver is the only planner.
- **Bot pacing (practice mode):** `game.ai.pacing` in `Game.js` (`thinkMs`/`stepMs` ranges + `maxTotalMs`) makes `SolverBot` pause before planning and between the steps of a queued plan, so a rearrange looks human instead of tiles teleporting. Pacing is read from the `game` object the `Local` transport passes to bot constructors; unit tests build the bot **without** a game, so they never touch a timer. Because the `Local` master fires `play()` 100 ms after every state update (including the human's off-turn hand moves), a pause can make the master reject a queued step as a stale stateID — a silently lost step that would corrupt the rest of the atomic plan. `SolverBot` therefore remembers each returned action with the exact `tilePositions` patch it must produce (`expectedEffect` via the pure `computeMoveResult`) and re-sends it if the patch is not visible (`effectVisible`), with bounded retries/re-plans before falling back to a legal `drawTile`/`endTurn`. Don't "simplify" that verification away.
- **Practice "Play Again" must not reuse the Local master:** boardgame.io's `Local()` caches its master — and therefore the `SolverBot` instances — in a module-level map keyed by the **game object** (`localMasters`), and reuses it when `bots`/`storageKey`/`persist` match. A reused bot carries `maxSeenStateID` from the finished match, so it rejects every state of the new match and never moves (the new game stalls on the bot's turn until the timer runs out). `Practice.jsx` therefore keeps **one stable game object per turn length** (a fresh object per deal would leak a cached master) and gives every match its own `Local({..., storageKey: matchID})`, which forces a fresh master and fresh bots. `src/tests/practice-play-again.test.js` pins this (it fails with 1 bot instance if the per-match storageKey is removed). This also matters for any online bot host: bot instances are per match, never shared.
- **Online AI seats (server-side bot):** a lobby match created with `setupData.botSeats` (CreateGame's "Add an AI opponent"; at most one seat, always the last one — `Rummikub.validateSetupData` rejects anything else) is played by `src/serverBot/botHost.js`, attached in `src/server.js` and `src/devServer.js` after `server.run`. The host polls the lobby, joins the reserved seat through the REST API (`playerName: "Bot"`, `data: {bot: true}`), connects a headless boardgame.io `Client` to the game's own socket server over loopback with that seat's credentials, and runs `createBotDriver` (`ai/botDriver.js`). The driver is transport-agnostic, dispatches through `client.store` **with `payload.credentials`** (the Master enforces per-seat credentials; an unjoined seat cannot act), needs both a debounced state tick **and** a watchdog tick (stale dispatches are dropped silently, and `SolverBot` only re-sends a lost step when `play()` is called again), ends the bot's turn itself when `G.timerExpireAt` passes, and creates a **new `SolverBot` per match**. Seat picking must always go through `botSeats.pickFreeHumanSeat` (join page, lobby form, Play Again) so a human never takes the AI seat; `G.botSeats` / `matchData.data.bot` are display hints only. `SolverBot` imports `boardgame.io/dist/cjs/ai.js` because the plain `boardgame.io/ai` directory import breaks Node's ESM resolver in the server process. Presence is unaffected (the bot never joins `/presence`).
- **Live presence (multiplayer):** other players' cursors (with nickname pills) and their in-flight drag previews travel on a separate socket.io `/presence` namespace attached by `src/rummikub/presence/attachPresence.js` from both `src/server.js` and `src/devServer.js` (the raw socket.io server is `server.app._io`; `server.app.context.io` is koa-socket-2's wrapper). Presence is **ephemeral**: it never dispatches moves or touches G, so `_stateID`, the action log, undo/redo and the bot's plan replay are unaffected — do not route it through game state. One room per matchID, payloads validated/capped/rate-limited, cursors expire after 5 s and drags after 4 s (closed tab mid-drag). Client: `presence/usePresence.js` (socket lifecycle, reactive `remoteDrags`, imperative cursor subscription) + `components/PresenceLayer.jsx` (cursor DOM, pointer publishing); `Board.jsx` merges remote patches into its render positions via `presence/remoteDragView.js` (board cells only — a rack stays private) and passes the dragged ids to `GridContainer` as `remoteMovingIds` so they render as ghosts. Practice passes `presenceEnabled={false}` (no socket at all).
- **Turn timer clock sync:** `G.timerExpireAt` is a **server** epoch (`moves.js` `getSecTs() + G.timePerTurn`, ms), so comparing it with each browser's `Date.now()` makes a skewed client show the wrong countdown and end its turn early (observed: a friend's clock 30 s ahead). `src/rummikub/serverClock.js` estimates the offset from `/api/time` (RTT-symmetric midpoint, refreshed every 5 min and on tab visibility) and `serverNow()` is the clock for `useTurnTimer` and `Board.checkTimerExpired`; `App.jsx` starts the sync. Practice passes `serverClock={false}` because its game engine (and therefore `timerExpireAt`) runs in the browser. `/api/time` is attached in `src/server.js` and `src/devServer.js` via `rummikub/timeApi.js` **before** `server.run()` (boardgame.io installs its own CORS/router only inside `run`, so this route sets its own CORS header). `botDriver` stays on the server clock.
- Production server: `src/server.js` (boardgame.io server on :9119 that also serves the static frontend from `build/`). `src/devServer.js` is the dev counterpart with open origins.

## Build & deploy

- `npm run build` sources `.env.production.local` and outputs to `build/`.
- `deploy.sh`: `npm run build` → docker build `ilov3/rummi:latest` (linux/amd64) → push. The Docker image runs `src/server.js`, which serves both the API (:9119) and the built frontend.
- `restart.sh` is meant to run on the remote host (docker pull/run + nginx reload).

## Game rules deviations (intentional, see README)

- Tile "1" may be placed after "13" in a run (but not "2" after "1").
- After the first meld, a player skipping their turn draws two tiles instead of one.

## Context management

- Avoid reading entire large files when targeted reads suffice.
- Use ripgrep to locate relevant code before reading files.
- Limit large command outputs.
- Read only relevant sections of logs.
- Do not repeatedly retrieve unchanged file contents.
- Maintain implementation decisions, constraints,
  unresolved issues and test results in a task notes file.
- Preserve exact error messages and relevant file paths
  when summarizing progress.
