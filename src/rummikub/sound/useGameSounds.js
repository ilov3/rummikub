import {useEffect, useRef} from "react";
import {soundEngine} from "./soundEngine";
import {snapshotOf, computeSoundEvents} from "./soundEvents";

// Plays the SFX cues for everything the state diff detects (placements, draws,
// turn changes, game over). Mounted once per board (Board.jsx); the
// invalid-drop cue is wired separately there because it mirrors the client
// preview rejection rather than an accepted state transition.
//
// The first snapshot per mount is a baseline only: a joining or refreshing tab
// must not replay events that happened before it connected.
export function useGameSounds({G, ctx, playerID, _stateID}) {
    const prevRef = useRef(null);

    useEffect(() => {
        const next = snapshotOf(G, ctx, _stateID);
        const prev = prevRef.current;
        prevRef.current = next;
        if (!prev) {
            // Baseline: never replay events that happened before this tab saw
            // the state. One deliberate exception: a mid-match refresh on your
            // turn taps once so you know the board is live. (The normal match
            // start needs no exception here — the playersJoin→play transition
            // itself cues the opening turn, including seat 0's.)
            if (playerID != null && !ctx.gameover && ctx.phase !== 'playersJoin'
                && String(ctx.currentPlayer) === String(playerID)) {
                soundEngine.play('turn');
            }
            return;
        }
        for (const event of computeSoundEvents(prev, next, playerID)) {
            soundEngine.play(event.name, {volume: event.volume});
        }
    }, [G, ctx, playerID, _stateID]);
}

export default useGameSounds;