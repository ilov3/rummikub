import React from "react";
import _ from "lodash";
import {count2dArrItems} from "../util";
import {useTurnTimer} from "../hooks/useTurnTimer";
import PlayerAvatarWithTimer from "./PlayerAvatar";
import {isBotSeat} from "../botSeats";
import SoundToggle from "./SoundToggle";

const Sidebar = function ({
                               tilesOnPool,
                               currentPlayer,
                               playerID,
                               matchData,
                               gameover,
                               timePerTurn,
                               timerExpireAt,
                               onTimeout,
                               hands,
                               botSeats,
                               clockNow
                           }) {
    let showTurnTimer = matchData.length && !gameover && _.every(matchData, (item) => item.name)
    const timeLeft = useTurnTimer({
        timerExpireAt: showTurnTimer ? timerExpireAt : null,
        timePerTurn: timePerTurn,
        onTimeout: onTimeout,
        isActivePlayer: playerID === currentPlayer,
        now: clockNow,
    });
    return (
        <div className='sidenav'>
            <div className="sidebar-heading">Players</div>
            <div className="player-list">
                {matchData.map(function (data, index) {
                    let elem = null
                    let tiles = count2dArrItems(hands[data.id])
                    let usernameElem = (
                        <PlayerAvatarWithTimer key={data.id}
                                               isActive={index == currentPlayer}
                                               name={data.name}
                                               tiles={tiles}
                                               timeLeft={timeLeft}
                                               totalTime={timePerTurn}
                                               showTurnTimer={showTurnTimer}
                                               isBot={isBotSeat(data.id, botSeats)}
                        ></PlayerAvatarWithTimer>
                    )
                    if (data.name) {
                        elem = usernameElem
                    } else {
                        elem = (
                            <div key={data.id} className="seat-empty">
                                Player {data.id + 1} not joined yet
                            </div>
                        )
                    }
                    return elem
                })}</div>
            <div className="pool-counter">
                <span className="pool-label">Tiles left</span>
                <span className="pool-num">{tilesOnPool}</span>
                <SoundToggle/>
            </div>
        </div>)
}


export default Sidebar
