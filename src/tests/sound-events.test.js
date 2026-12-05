import {snapshotOf, computeSoundEvents, REMOTE_VOLUME} from "../rummikub/sound/soundEvents";
import {BOARD_GRID_ID, HAND_GRID_ID} from "../rummikub/constants";

// Tile ids are the game's bit-packed numbers; red 1..5 (color 0, variant 0)
// pack to their value, black 1..3 (color 1) to 16 + value.
const RED1 = 1, RED2 = 2, RED3 = 3, RED4 = 4, RED5 = 5;
const BLK1 = 17, BLK2 = 18, BLK3 = 19;

function handPos(playerID, col) {
    return {gridId: HAND_GRID_ID, row: 0, col, playerID};
}

function boardPos(row, col) {
    return {gridId: BOARD_GRID_ID, row, col};
}

// Mirrors the real boardgame.io state shape: _stateID is a TOP-LEVEL field,
// a sibling of ctx (react.js's Client spreads {...state} onto the board) —
// passing it inside ctx would silently disable resync detection.
function snap({positions = {}, recentlyDrawn = [], currentPlayer = '0', phase = 'play',
               gameover = null, undoDepth = 0, redoDepth = 0, stateID = null} = {}) {
    return snapshotOf(
        {
            tilePositions: positions,
            recentlyDrawnTiles: recentlyDrawn,
            gameStateStack: new Array(undoDepth).fill(null),
            redoMoveStack: new Array(redoDepth).fill(null),
        },
        {currentPlayer, phase, gameover},
        stateID);
}

describe('snapshotOf', () => {
    test('survives a G without the watched fields', () => {
        const s = snapshotOf({}, {currentPlayer: '0'});
        expect(s.positions).toEqual({});
        expect(s.recentlyDrawn).toEqual([]);
        expect(s.gameover).toBe(null);
    });
});

describe('computeSoundEvents', () => {
    test('first snapshot is a silent baseline', () => {
        expect(computeSoundEvents(null, snap(), '0')).toEqual([]);
    });

    test('a completed meld cues the same thock as any placement (chime removed)', () => {
        // The "valid combination achieved" chime was removed on request
        // (2026-12-06): a rack→board placement that completes/extends a meld
        // is NOT cued differently — it plays the plain placement thock.
        const prev = snap({positions: {[RED1]: handPos('0', 0), [RED2]: handPos('0', 1), [RED3]: handPos('0', 2)}});
        const next = snap({positions: {
            [RED1]: boardPos(0, 0), [RED2]: boardPos(0, 1), [RED3]: boardPos(0, 2),
        }});
        expect(computeSoundEvents(prev, next, '0')).toEqual([{name: 'place', volume: 1}]);
    });

    test('placement leaving the board invalid is just a place click', () => {
        const prev = snap({positions: {[RED1]: handPos('0', 0), [RED2]: handPos('0', 1)}});
        const next = snap({positions: {[RED1]: boardPos(0, 0), [RED2]: boardPos(0, 1)}});
        expect(computeSoundEvents(prev, next, '0')).toEqual([{name: 'place', volume: 1}]);
    });

    test('an opponent placement is quieter', () => {
        const prev = snap({
            positions: {[BLK1]: handPos('1', 0), [BLK2]: handPos('1', 1), [BLK3]: handPos('1', 2)},
            currentPlayer: '1',
        });
        const next = snap({
            positions: {[BLK1]: boardPos(0, 0), [BLK2]: boardPos(0, 1), [BLK3]: boardPos(0, 2)},
            currentPlayer: '1',
        });
        expect(computeSoundEvents(prev, next, '0')).toEqual([{name: 'place', volume: REMOTE_VOLUME}]);
    });

    test('board→board rearrangement cues one thock (bot moves are not silent)', () => {
        // The bot's rearrange steps reposition existing board tiles. They used
        // to be silent ("not all AI bot movements have sound effects"); now
        // each accepted board→board transition cues the place thock.
        const prev = snap({currentPlayer: '1', positions: {
            [RED1]: boardPos(0, 0), [RED2]: boardPos(0, 1), [RED3]: boardPos(0, 2),
        }});
        const next = snap({currentPlayer: '1', positions: {
            [RED1]: boardPos(0, 2), [RED2]: boardPos(0, 3), [RED3]: boardPos(0, 4),
        }});
        // Watching as seat 0, the mover is seat 1 (next.currentPlayer — a
        // board move never ends the turn): quieter, like every remote cue.
        expect(computeSoundEvents(prev, next, '0')).toEqual([{name: 'place', volume: REMOTE_VOLUME}]);
        // My own repositioning move is full volume.
        expect(computeSoundEvents(prev, next, '1')).toEqual([{name: 'place', volume: 1}]);
        // A viewer without a playerID still hears it, at remote level.
        expect(computeSoundEvents(prev, next, null)).toEqual([{name: 'place', volume: REMOTE_VOLUME}]);
        // A tile staying put does not cue.
        const still = snap({currentPlayer: '1', positions: {
            [RED1]: boardPos(0, 2), [RED2]: boardPos(0, 3), [RED3]: boardPos(0, 4),
        }});
        expect(computeSoundEvents(next, still, '1')).toEqual([]);
    });

    test('a placement whose cascade shifts board tiles is one thock, not many', () => {
        // One dispatch moves the placed tile AND shifts existing board tiles
        // (reflow). The transition must cue a single place event.
        const prev = snap({currentPlayer: '0', positions: {
            [RED1]: handPos('0', 0),
            [RED2]: boardPos(0, 0), [RED3]: boardPos(0, 1),
        }});
        const next = snap({currentPlayer: '0', positions: {
            [RED1]: boardPos(0, 2),
            [RED2]: boardPos(0, 3), [RED3]: boardPos(0, 4),
        }});
        expect(computeSoundEvents(prev, next, '0')).toEqual([{name: 'place', volume: 1}]);
    });

    test('rack reordering and hand-to-hand moves are silent', () => {
        const prev = snap({positions: {[RED1]: handPos('0', 0), [RED2]: handPos('0', 1)}});
        const next = snap({positions: {[RED1]: handPos('0', 1), [RED2]: handPos('0', 0)}});
        expect(computeSoundEvents(prev, next, '0')).toEqual([]);
    });

    test('a draw cues once per new recentlyDrawnTiles set, with rack attribution', () => {
        const prev = snap({recentlyDrawn: [], currentPlayer: '0'});
        const drawn = snap({
            positions: {[RED4]: handPos('0', 5)},
            recentlyDrawn: [RED4],
            currentPlayer: '1',
        });
        expect(computeSoundEvents(prev, drawn, '0')).toEqual([{name: 'draw', volume: 1}]);
        // The same array carried through an unrelated update must not re-cue.
        expect(computeSoundEvents(drawn, drawn, '0')).toEqual([]);
        // The 800 ms-later clear is silent too.
        const cleared = snap({positions: {[RED4]: handPos('0', 5)}, recentlyDrawn: [], currentPlayer: '1'});
        expect(computeSoundEvents(drawn, cleared, '0')).toEqual([]);
    });

    test('an opponent draw is quieter', () => {
        const prev = snap({recentlyDrawn: [], currentPlayer: '1'});
        const next = snap({
            positions: {[RED5]: handPos('1', 3)},
            recentlyDrawn: [RED5],
            currentPlayer: '1',
        });
        expect(computeSoundEvents(prev, next, '0')).toEqual([{name: 'draw', volume: REMOTE_VOLUME}]);
    });

    test('turn change to me chimes, away from me does not', () => {
        const theirs = snap({currentPlayer: '1'});
        const mine = snap({currentPlayer: '0'});
        expect(computeSoundEvents(theirs, mine, '0')).toEqual([{name: 'turn', volume: 1}]);
        expect(computeSoundEvents(mine, theirs, '0')).toEqual([]);
    });

    test('game over ends the match: win and lose variants', () => {
        const running = snap({currentPlayer: '1'});
        const iWon = snap({currentPlayer: '1', gameover: {winner: '0', points: {0: 10}}});
        const iLost = snap({currentPlayer: '1', gameover: {winner: '1', points: {1: 10}}});
        expect(computeSoundEvents(running, iWon, '0')).toEqual([{name: 'win', volume: 1}]);
        expect(computeSoundEvents(running, iLost, '0')).toEqual([{name: 'lose', volume: 1}]);
        // Once over, turn changes no longer cue.
        expect(computeSoundEvents(iWon, snap({currentPlayer: '0', gameover: {winner: '0'}}), '0')).toEqual([]);
    });

    test('an opponent draw handing the turn to me emits draw then turn', () => {
        const prev = snap({currentPlayer: '2'});
        const next = snap({
            positions: {[RED5]: handPos('2', 3)},
            recentlyDrawn: [RED5],
            currentPlayer: '0',
        });
        expect(computeSoundEvents(prev, next, '0')).toEqual([
            {name: 'draw', volume: REMOTE_VOLUME},
            {name: 'turn', volume: 1},
        ]);
    });

    test('undo of a board→rack retreat is silent (navigation, not a new move)', () => {
        // The tile was placed (that transition already cued), dragged back to
        // the rack, then undone: the restored rack→board diff must not play a
        // second full-volume placement thock. undo = gameStateStack shrinks while
        // redoMoveStack grows.
        const afterRetreat = snap({undoDepth: 1, positions: {[RED1]: handPos('0', 0)}});
        const afterUndo = snap({undoDepth: 0, redoDepth: 1, positions: {[RED1]: boardPos(0, 0)}});
        expect(computeSoundEvents(afterRetreat, afterUndo, '0')).toEqual([]);
    });

    test('redo re-applies a real move and keeps cueing', () => {
        // Redo pops redoMoveStack without touching gameStateStack, so it is
        // not mistaken for an undo.
        const rack = {
            [RED1]: handPos('0', 0), [RED2]: handPos('0', 1), [RED3]: handPos('0', 2),
        };
        const board = {
            [RED1]: boardPos(0, 0), [RED2]: boardPos(0, 1), [RED3]: boardPos(0, 2),
        };
        const afterUndo = snap({undoDepth: 0, redoDepth: 1, positions: rack});
        const afterRedo = snap({undoDepth: 0, redoDepth: 0, positions: board});
        expect(computeSoundEvents(afterUndo, afterRedo, '0')).toEqual([{name: 'place', volume: 1}]);
    });

    test('turn-begin stack clears do not look like an undo (draw still cues)', () => {
        // onTurnBegin clears BOTH stacks; an invalid end-turn draws and passes
        // the turn in the same update, so the draw cue must survive.
        const prev = snap({undoDepth: 2, redoDepth: 1, currentPlayer: '0'});
        const next = snap({
            undoDepth: 0, redoDepth: 0, currentPlayer: '1',
            positions: {[RED4]: handPos('0', 5)},
            recentlyDrawn: [RED4],
        });
        expect(computeSoundEvents(prev, next, '0')).toEqual([{name: 'draw', volume: 1}]);
    });

    test('a resync (stateID jump) suppresses placement/draw but keeps the turn bell', () => {
        // Opponent placed a meld and drew while this tab was disconnected; the
        // catch-up state jumps the _stateID. Bursty cues are dropped, the
        // orienting turn cue still plays.
        const prev = snap({
            stateID: 5, currentPlayer: '1',
            positions: {
                [RED1]: boardPos(0, 0),
                [RED2]: handPos('1', 1),
                [RED3]: handPos('1', 2),
            },
        });
        const next = snap({
            stateID: 9, currentPlayer: '0',
            positions: {
                [RED1]: boardPos(0, 0),
                [RED2]: boardPos(0, 1),
                [RED3]: boardPos(0, 2),
                [BLK2]: handPos('1', 5),
            },
            recentlyDrawn: [BLK2],
        });
        expect(computeSoundEvents(prev, next, '0')).toEqual([{name: 'turn', volume: 1}]);
        // A normal single-step transition with the same shapes still cues.
        const step = snap({
            stateID: 9, currentPlayer: '1',
            positions: {
                [RED1]: boardPos(0, 0),
                [RED2]: handPos('1', 1),
                [RED3]: handPos('1', 2),
            },
        });
        const stepNext = snap({
            stateID: 10, currentPlayer: '1',
            positions: {
                [RED1]: boardPos(0, 0), [RED2]: boardPos(0, 1), [RED3]: boardPos(0, 2),
            },
        });
        expect(computeSoundEvents(step, stepNext, '0')).toEqual([{name: 'place', volume: REMOTE_VOLUME}]);
    });

    test('the opening play phase chimes the seat whose turn it already is', () => {
        // Seat 0 starts the match: currentPlayer is '0' during playersJoin and
        // never "changes", so the phase opening is the turn cue.
        const join = snap({currentPlayer: '0', phase: 'playersJoin'});
        const play = snap({currentPlayer: '0', phase: 'play'});
        expect(computeSoundEvents(join, play, '0')).toEqual([{name: 'turn', volume: 1}]);
        expect(computeSoundEvents(join, play, '1')).toEqual([]);
    });

    test('a viewer without a playerID hears no turn or gameover cues', () => {
        const theirs = snap({currentPlayer: '1'});
        const mine = snap({currentPlayer: '0'});
        expect(computeSoundEvents(theirs, mine, null)).toEqual([]);
        const running = snap({currentPlayer: '1'});
        const over = snap({currentPlayer: '1', gameover: {winner: '0'}});
        expect(computeSoundEvents(running, over, null)).toEqual([]);
    });
});