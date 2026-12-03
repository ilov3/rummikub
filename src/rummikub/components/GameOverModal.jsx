import React, {useEffect, useState} from "react";
import "./GameOverModal.css";
import {FRONTEND_PORT, LOBBY_SERVER_HOST, LOBBY_SERVER_PROTO} from "../constants";
import {copyToClipboard} from "../util";
import GameLobbyClient from "../lobbyClient";
import {useNavigate} from "react-router-dom";
import _ from "lodash";
import {normalizeBotSeats, pickFreeHumanSeat} from "../botSeats";
import {buildGameOverSummary} from "../gameOverSummary";
import {TilePreview} from "./Tile";

const GameOverModal = ({gameover, matchId, playerID, matchData, hands, onPlayAgain}) => {
    const client = new GameLobbyClient()
    const navigate = useNavigate()
    // Closing only hides the dialog: the finished board (and the racks) stay on
    // screen so players can review the final position, and the results can be
    // reopened from a small floating button.
    const [dismissed, setDismissed] = useState(false)

    useEffect(() => {
        function onKeyDown(event) {
            if (event.key === 'Escape') setDismissed(true)
        }

        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [])

    const nameOf = (index) => {
        // Match by seat id, like Sidebar does, instead of relying on array order.
        const seat = _.find(matchData, (player) => String(player.id) === String(index))
        return (seat && seat.name) || `Player ${index + 1}`
    }
    const winnerIndex = parseInt(gameover.winner, 10)
    const summary = buildGameOverSummary(gameover, hands)

    function onPlayAgainClick(event) {
        event.preventDefault();
        // Practice ("Play vs AI") mode provides a local remount callback; the
        // lobby flow below only works for real multiplayer matches.
        if (onPlayAgain) {
            onPlayAgain();
            return;
        }
        const token = sessionStorage.getItem("authToken");
        client.playAgain(matchId, {playerID: playerID, credentials: token}).then(
            (result) => {
                let hostAddr = `${LOBBY_SERVER_HOST}:${FRONTEND_PORT}`
                let matchLink = `${LOBBY_SERVER_PROTO}://${hostAddr}/join-match/${result.nextMatchID}`
                let username = (_.find(matchData, (player) => String(player.id) === String(playerID)) || {}).name
                    || `Player ${parseInt(playerID, 10) + 1}`;
                copyToClipboard(matchLink)
                console.debug(result.nextMatchID)
                client.listSeats(result.nextMatchID).then(matchData => {
                    // The next match inherits `setupData.botSeats`; never take the AI seat.
                    const reservers = normalizeBotSeats(
                        matchData.setupData && matchData.setupData.botSeats, matchData.players.length)
                    const seat = pickFreeHumanSeat(_.shuffle(matchData.players), reservers)
                    if (seat === null) {
                        console.warn('no free human seat in the next match')
                        return
                    }
                    client.joinGame(result.nextMatchID, username, seat).then((playerCreds) => {
                        navigate(`/match/${result.nextMatchID}`, {
                            state: {
                                username: username,
                                creds: playerCreds,
                                playerID: seat,
                                numPlayers: matchData.players.length,
                            },
                        })
                    })
                }, error => {
                    console.debug(error)
                })
            }
        )
    }

    if (dismissed) {
        return (
            <button className="gameover-reopen" onClick={() => setDismissed(false)}>
                🏁 Show results
            </button>
        )
    }

    return (
        <div className="gameover-backdrop" onClick={() => setDismissed(true)}>
            <div
                className="gameover-modal"
                role="dialog"
                aria-modal="true"
                aria-label="Game over"
                onClick={(event) => event.stopPropagation()}
            >
                <button
                    className="gameover-close"
                    title="Close and look at the board"
                    aria-label="Close and look at the board"
                    onClick={() => setDismissed(true)}
                >×</button>
                <div className="gameover-content">
                    <h2 className="gameover-title">🎉 Congratulations {nameOf(winnerIndex)}! 🎉</h2>
                    <p className="gameover-points">Total
                        Points: <strong>{gameover.points[winnerIndex]}</strong></p>
                    <ul className="gameover-score-list">
                        {summary.map((row) => (
                            <li key={row.index}
                                className={'gameover-score-item' + (row.isWinner ? ' is-winner' : '')}>
                                <div className="gameover-score-line">
                                    <span className="gameover-player-name">
                                        {row.isWinner && '🏆 '}{nameOf(row.index)}
                                    </span>
                                    <span className={'gameover-player-points' + (row.points < 0 ? ' is-negative' : '')}>
                                        {row.points > 0 ? `+${row.points}` : row.points} pts
                                    </span>
                                </div>
                                <div className="gameover-remaining">
                                    {row.tiles.length > 0 ? (
                                        <>
                                            <span className="gameover-remaining-label">
                                                {row.tiles.length} tile{row.tiles.length === 1 ? '' : 's'} left
                                                ({row.remainingPoints} pts)
                                            </span>
                                            <div className="gameover-remaining-tiles">
                                                {row.tiles.map((tile) => (
                                                    <TilePreview key={tile} tile={tile}/>
                                                ))}
                                            </div>
                                        </>
                                    ) : (
                                        <span className="gameover-remaining-label">No tiles left</span>
                                    )}
                                </div>
                            </li>
                        ))}
                    </ul>

                    <div className="gameover-actions">
                        <button className="gameover-button" onClick={onPlayAgainClick}>
                            🔁 Play Again
                        </button>
                        <button
                            className="gameover-button gameover-button-secondary"
                            onClick={() => setDismissed(true)}
                        >
                            👀 View board
                        </button>
                    </div>
                </div>
            </div>
        </div>

    );
};

export default GameOverModal;
