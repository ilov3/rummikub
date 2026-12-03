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

const Practice = function () {
    const [searchParams] = useSearchParams();
    // Turn length is picked in the lobby ("Play vs AI") and carried in the URL.
    const timePerTurn = turnTimeFromParam(searchParams.get('time'));

    // Remounting the client with a fresh match id re-deals a new hand. The
    // boardgame.io `reset` prop is a no-op for the Local (multiplayer) transport,
    // so "Play Again" remounts instead.
    const [matchID, setMatchID] = useState(newMatchID);
    const onPlayAgain = useCallback(() => setMatchID(newMatchID()), []);

    // Memoised so a re-render does not hand React a brand-new component type (which
    // would remount the client and restart the match); it only changes with the time.
    const PlayerClient = useMemo(() => Client({
        numPlayers: 2,
        game: makePracticeGame(timePerTurn),
        board: PracticeBoard,
        // The bot runs client-side via the Local transport; seat '1' is the bot.
        multiplayer: Local({bots: {'1': SolverBot}, persist: false}),
    }), [timePerTurn]);

    return <PlayerClient
        key={matchID}
        matchID={matchID}
        playerID='0'
        onPlayAgain={onPlayAgain}
    />;
};

export default Practice;
