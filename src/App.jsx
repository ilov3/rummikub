import {GameLobby} from "./rummikub/components/Lobby"
import {
    Routes,
    Route
} from "react-router-dom";
import React, {useEffect} from "react";
import GameMatch from "./rummikub/components/Match";
import {Client} from "boardgame.io/react";
import {Rummikub} from "./rummikub/Game";
import RummikubBoard from "./rummikub/components/Board";
import JoinGamePage from "./rummikub/components/JoinGamePage";
import Practice from "./rummikub/components/Practice";
import {startClockSync} from "./rummikub/serverClock";

function getTestPlayerClient() {
    let PlayerClient = Client({
        numPlayers: 1,
        game: Rummikub,
        board: RummikubBoard,
    })
    return <PlayerClient playerID='0' serverClock={false}/>
}

const App = function () {

    // Turn deadlines are server epochs; align this tab's clock with the game
    // server so a skewed local clock cannot shorten/lengthen the countdown.
    useEffect(() => startClockSync(), []);

    function KeyCheck(e) {
        if (e.key === 'F8') {
            debugger;
        }
    }

    window.addEventListener('keydown', KeyCheck, false);
    return (
        <>
            <div className={"navbar justify-content-center"}>
                <a href="/"><span>Rummikub</span></a>
            </div>
            <Routes>
                <Route path="/match/:matchID" element={<GameMatch/>}/>
                <Route path="/join-match/:matchID" element={<JoinGamePage/>}/>
                <Route path="/practice" element={<Practice/>}/>
                <Route path="/test" element={getTestPlayerClient()}/>
                <Route path="/" element={<GameLobby/>}/>
            </Routes>
        </>
    )
};

export default App