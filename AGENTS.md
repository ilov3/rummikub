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
