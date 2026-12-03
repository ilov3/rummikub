import React, {useMemo, useState, useCallback} from "react";
import {Client} from 'boardgame.io/react';
import {Local} from 'boardgame.io/multiplayer';
import {useSearchParams} from "react-router-dom";
import {Rummikub} from "../Game";
import PracticeBoard from "./PracticeBoard";
import {SolverBot} from "../ai/SolverBot";
import {turnTimeFromParam} from "../turnTime";

// A copy of Rummikub whose setup injects the bot configuration. The local
// (client-side) transport never receives lobby setupData, so we force the
// values here: the chosen time per turn (in seconds, from the lobby) and a bot
// on seat '1'.
function makePracticeGame(timePerTurn) {
    const baseSetup = Rummikub.setup;
    return {
        ...Rummikub,
        setup: function (arg, _setupData) {
            return baseSetup(arg, {
                timePerTurn: timePerTurn,
                botSeats: ['1'],
            });
        },
    };
}

// A unique-enough local match id for a fresh deal. The Local transport uses it
// as a storage key, so changing it forces the master to create a new match.
function newMatchID() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// The bot seat wiring, created once: `Local` compares this object when deciding
// whether to reuse its cached master, so it must not be recreated per render.
const PRACTICE_BOTS = {'1': SolverBot};

const Practice = function () {
    const [searchParams] = useSearchParams();
    // Turn length is picked in the lobby ("Play vs AI") and carried in the URL.
    const timePerTurn = turnTimeFromParam(searchParams.get('time'));

    // Remounting the client with a fresh match id re-deals a new hand. The
    // boardgame.io `reset` prop is a no-op for the Local (multiplayer) transport,
    // so "Play Again" remounts instead.
    const [matchID, setMatchID] = useState(newMatchID);
    const onPlayAgain = useCallback(() => setMatchID(newMatchID()), []);

    // One game object per turn length. `Local` caches its master — and therefore the
    // bot instances — per game object (boardgame.io's `localMasters` map), so this
    // object must NOT change with every match: a new game object per deal would leak
    // one cached master per "Play Again".
    const practiceGame = useMemo(() => makePracticeGame(timePerTurn), [timePerTurn]);

    // Memoised so a re-render does not hand React a brand-new component type (which
    // would remount the client and restart the match). It changes with the game and
    // with every new match.
    //
    // The per-match storageKey is what makes "Play Again" safe: with a stable game
    // object, `Local` would otherwise reuse the finished match's master and SolverBot.
    // The bot's per-match bookkeeping (highest state id seen, queued plan) then
    // rejects the new match's states, so the bot never moves and the new game stalls
    // on the bot's turn with the timer running out. A distinct storageKey forces a
    // fresh master (and fresh bots) for every deal.
    const PlayerClient = useMemo(() => Client({
        numPlayers: 2,
        game: practiceGame,
        board: PracticeBoard,
        // The bot runs client-side via the Local transport; seat '1' is the bot.
        multiplayer: Local({bots: PRACTICE_BOTS, persist: false, storageKey: matchID}),
    }), [practiceGame, matchID]);

    return <PlayerClient
        key={matchID}
        matchID={matchID}
        playerID='0'
        onPlayAgain={onPlayAgain}
    />;
};

export default Practice;
