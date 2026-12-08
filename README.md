# Rummikub online multiplayer game

Implementation of [Rummikub](https://en.wikipedia.org/wiki/Rummikub) game variation. 
Was built using React + bunch of libraries "just for fun". First attempt on this technology, 
so the code is a little bit messy, hope to refactor someday :)

Some differences from original rules:
1. Tile with value "1" could be placed after "13" in a run (but not "2" after "1" in this case)
2. After first move ("initial meld") is done, player should pick two tile instead of one 
   (in case if he forced/wants to skip his turn)

### Features
- Online multiplayer 2-4 players, with live presence: other players' cursors and their in-flight
  drag previews
- Visualised turn timer, synced to the server clock
- Tile drag/drop including multi-tile selection (using `Shift` key)
- Meld-preserving board reflow: dropping a tile where it would split a valid run/group moves the
  whole meld (left/right, or into a free row) instead of interleaving tiles; the drag preview
  highlights the combinations that will move
- Joker pop-out: dragging a tile onto a joker inside a valid combination pops the joker out to the
  nearest free cell, so it can join another combination in the same turn
- Synthesised sound effects (wooden place/draw cues, drag ticks) with a mute toggle
- Dismissible game-over results: achieved points and remaining tiles per player

### AI opponent
The `/practice` route plays against a client-side bot that finds the exact best move by solving a
mixed-integer program (set packing, per Den Hertog & Hulshof 2006) with the HiGHS solver compiled
to WebAssembly. Unlike a stock Rummikub solver, it supports this game's custom "1 after 13" wrap
rule. There is a single difficulty: every turn is the optimal one, including breaking board melds
and rebuilding them to shed more tiles from the hand. An online match can seat a bot too: the
create-game form's "Add an AI opponent" reserves the last seat for the same solver, running on the
server. The lobby's "Play vs AI" group also picks the turn length (30–60s), which sets the turn
timer for the game; a direct link can use `/practice?time=<seconds>`.

### Screenshots

Game creation
![img.png](screenshots/img.png)

Game in progress
![img_1.png](screenshots/img_1.png)

### Known limitations:
- Human turn timeouts are enforced client-side: the server sets the deadline but accepts moves
  after it, so a modified client can bypass the timer (a disconnected player's turn just stalls
  the game). AI seats are the exception — those turns are force-ended server-side.

### Local development
Make sure node/npm installed, currently game requires node v22

1. Create .env file and change env var values if needed
```shell
cp .env.example .env
```

2. Run npm install
```shell
npm install
```

3. Launch frontend
```shell
npm start
```

4. Launch dev backend sever
```shell
npm run serve
```

### Running tests
To run tests:
```shell
npm test
```
