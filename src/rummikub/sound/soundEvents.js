// Pure detection of sound-worthy transitions between two boardgame.io state
// snapshots. Kept free of React and Web Audio so it is unit-testable in the
// Node jest environment; useGameSounds.js is the only runtime consumer.
//
// Events are derived from the rendered G/ctx, never from dispatch calls. Note
// that the multiplayer client applies moves optimistically, so a cue can fire
// on a state the server has not echoed yet; a later echo may replace (revert)
// it, and the re-apply can then cue again — a narrow race, tolerated for an
// audio cue. The genuinely client-side cues live in Board.jsx: drag-start and
// cell ticks, plus the invalid-drop thud (which mirrors the preview rejection
// and shares computeMoveResult with the server move).

import {BOARD_GRID_ID, HAND_GRID_ID} from "../constants";

// Volume applied to cues for actions the local player did NOT perform
// (opponent / bot placements and draws): informative, but quieter.
const REMOTE_VOLUME = 0.5;

// A snapshot of everything the sound layer watches. Positions are passed by
// reference — snapshots are read-only and compared, never mutated.
// `_stateID` is boardgame.io's top-level state counter — a SIBLING of ctx,
// spread onto the board by react.js's Client (it is NOT a ctx field).
function snapshotOf(G, ctx, _stateID) {
    return {
        positions: (G && G.tilePositions) || {},
        recentlyDrawn: (G && G.recentlyDrawnTiles) || [],
        currentPlayer: ctx ? ctx.currentPlayer : null,
        phase: ctx ? ctx.phase : null,
        gameover: ctx ? ctx.gameover || null : null,
        // `undo` is the only action that pops gameStateStack while pushing
        // redoMoveStack (moves.js); onTurnBegin clears both at once. Tracking
        // both depths tells a real undo apart from a turn transition.
        undoDepth: (G && G.gameStateStack && G.gameStateStack.length) || 0,
        redoDepth: (G && G.redoMoveStack && G.redoMoveStack.length) || 0,
        // Accepted updates increment _stateID by 1; a bigger jump means the
        // client missed states (socket resync after a drop).
        stateID: _stateID != null ? _stateID : null,
    };
}

function sameIdSet(a, b) {
    if (a.length !== b.length) return false;
    const set = new Set(a.map(String));
    return b.every((id) => set.has(String(id)));
}

// Hand positions carry `playerID` (pushTilesToGrid spreads its flags, which
// include the rack owner), so rack→board and pool→rack transitions can be
// attributed to the right player even after drawTile's endTurn has already
// moved ctx.currentPlayer on.
function ownsRack(pos, playerID) {
    return !!pos && pos.playerID != null && String(pos.playerID) === String(playerID);
}

// Returns an ordered list of {name, volume} cues for the transition
// prev -> next. `prev === null` (first snapshot of this tab) yields nothing:
// a joining/resyncing player must not hear a burst of stale events.
function computeSoundEvents(prev, next, playerID) {
    if (!prev || !next) return [];
    const events = [];
    const me = playerID == null ? null : String(playerID);

    // A socket resync delivers a catch-up state whose diff would replay every
    // missed opponent cue in one batch (the _stateID jumps by more than the
    // usual +1 per accepted update). Placement/draw cues are suppressed there;
    // the turn cue and the game-over sting are single, meaningful cues and
    // still play, so reconnecting tells you where the match stands.
    const resync = next.stateID != null && prev.stateID != null
        && next.stateID - prev.stateID > 1;

    // An undo is navigation, not a new action: the positions it restores can
    // look like a rack→board placement (undoing a board→rack retreat), which
    // would otherwise cue a second full-volume placement thock. `undo` is the
    // only action
    // that shrinks gameStateStack while growing redoMoveStack — onTurnBegin
    // clears both at once, so the pair test keeps turn transitions (and their
    // invalid-end-turn draw cue) intact. Redo re-applies a real move and keeps
    // cueing (deliberate; see .task-notes/sound-sfx.md).
    const undoHappened = next.undoDepth < prev.undoDepth
        && next.redoDepth > prev.redoDepth;

    if (!resync && !undoHappened) {
        // Tiles that moved from a rack onto the board, and tiles repositioned
        // on the board itself. The bot's rearrange steps (and repositioning
        // drags / reflow shifts) are board→board moves: they cue too, or
        // those movements arrive silently. Exactly ONE thock per accepted
        // transition — a single drop can move many tiles (reflow cascade) and
        // must not machine-gun. Rack→rack reordering stays silent.
        const placed = [];
        const moved = [];
        for (const [id, pos] of Object.entries(next.positions)) {
            if (!pos || pos.gridId !== BOARD_GRID_ID) continue;
            const before = prev.positions[id];
            if (!before) continue;
            if (before.gridId === HAND_GRID_ID) {
                placed.push(id);
            } else if (before.gridId === BOARD_GRID_ID
                && (before.row !== pos.row || before.col !== pos.col)) {
                moved.push(id);
            }
        }
        if (placed.length > 0 || moved.length > 0) {
            // Attribution: rack→board placements carry the rack owner in the
            // previous position (robust even when the update also ends the
            // turn). Board tiles have no owner, but moveTiles never ends the
            // turn, so next.currentPlayer is the mover. When one transition
            // has both (a placement whose cascade shifted board tiles), the
            // rack attribution decides.
            const mine = me != null && (
                placed.length > 0
                    ? placed.some((id) => ownsRack(prev.positions[id], me))
                    : String(next.currentPlayer) === me
            );
            // Every placement/reposition cues the same wooden thock — the
            // "meld completed" chime was removed on request (2026-12-06), so
            // a completed/extended meld is not cued differently.
            events.push({name: 'place', volume: mine ? 1 : REMOTE_VOLUME});
        }

        // Draw from the pool: recentlyDrawnTiles is set by drawTile and cleared
        // ~800 ms later by the board; only a new non-empty set is a cue, so the
        // clear (and unrelated G updates carrying the same array) stay silent.
        if (next.recentlyDrawn.length > 0 && !sameIdSet(prev.recentlyDrawn, next.recentlyDrawn)) {
            const mine = me != null && next.recentlyDrawn.some(
                (id) => ownsRack(next.positions[id], me));
            events.push({name: 'draw', volume: mine ? 1 : REMOTE_VOLUME});
        }
    }

    // Your turn began: the turn passed to you, or the opening play phase began
    // on your turn (seat 0's opening turn never "changes" — currentPlayer is
    // already '0' during playersJoin). Not while the match is over.
    const myTurn = me != null && String(next.currentPlayer) === me;
    const playPhaseOpened = next.phase === 'play' && prev.phase === 'playersJoin';
    if (!next.gameover && myTurn
        && (String(prev.currentPlayer) !== me || playPhaseOpened)) {
        events.push({name: 'turn', volume: 1});
    }

    // Match ended: win if you are the winner, lose otherwise. A viewer without
    // a playerID cannot be attributed and hears nothing.
    if (!prev.gameover && next.gameover && me != null) {
        const won = String(next.gameover.winner) === me;
        events.push({name: won ? 'win' : 'lose', volume: 1});
    }

    return events;
}

export {snapshotOf, computeSoundEvents, REMOTE_VOLUME};