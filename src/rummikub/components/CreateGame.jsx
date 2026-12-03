import Form from "react-bootstrap/Form";
import Button from "react-bootstrap/Button";
import GameLobbyClient from "../lobbyClient";
import {useState} from "react";
import {useNavigate} from "react-router-dom"
import {FRONTEND_ADDR, IS_DEV, LOBBY_SERVER_PROTO} from "../constants";
import {TURN_TIME_OPTIONS} from "../turnTime";
import {copyToClipboard} from "../util";

const CreateGameForm = function () {
    const client = new GameLobbyClient()
    const navigate = useNavigate()
    const [username, setUsername] = useState(IS_DEV ? 'test' : '')
    const [numPlayers, setNumPlayers] = useState(IS_DEV ? '2' : '4')
    const [matchID, setMatchID] = useState('')
    const [timePerTurn, setTimePerTurn] = useState(IS_DEV ? '30' : '30')
    const [addBot, setAddBot] = useState(false)
    const seatCount = parseInt(numPlayers, 10) || 2

    function onGameCreate(event) {
        event.preventDefault();
        // The AI plays the last seat; the creator always keeps seat 0. The bot host
        // on the game server claims that seat and plays it (see serverBot/botHost.js).
        const botSeats = addBot ? [String(seatCount - 1)] : []
        client.createGame(numPlayers, timePerTurn, botSeats).then(
            (id) => {
                let matchLink = `${LOBBY_SERVER_PROTO}://${FRONTEND_ADDR}/join-match/${id}`
                copyToClipboard(matchLink)
                console.debug(id)
                setMatchID(id)
                client.joinGame(id, username).then((playerCreds) => {
                    navigate(`/match/${id}`, {
                        state: {
                            username: username,
                            numPlayers: numPlayers,
                            creds: playerCreds,
                            playerID: '0',
                        }
                    })
                })
            }
        )
    }

    return (
        <Form>
            <Form.Group controlId="formUsername">
                <Form.Label>Username</Form.Label>
                <Form.Control
                    value={username}
                    onChange={(e) => {
                        setUsername(e.target.value)
                    }}
                    type="text"
                    placeholder="Enter username"/>
            </Form.Group>

            <Form.Group controlId="formNumPlayers">
                <Form.Label>Number of players</Form.Label>
                <Form.Control
                    value={numPlayers}
                    onChange={(e) => {
                        setNumPlayers(e.target.value)
                    }}
                    as="select">
                    <option>2</option>
                    <option>3</option>
                    <option>4</option>
                </Form.Control>
            </Form.Group>
            <Form.Group controlId="timePerTurn">
                <Form.Label>Time per turn, in seconds</Form.Label>
                <Form.Control
                    value={timePerTurn}
                    onChange={(e) => {
                        setTimePerTurn(e.target.value)
                    }}
                    as="select">
                    {TURN_TIME_OPTIONS.map((seconds) => (
                        <option key={seconds}>{seconds}</option>
                    ))}
                    {IS_DEV && <option>3600</option>}
                </Form.Control>
            </Form.Group>
            <Form.Group controlId="addBot">
                <Form.Check
                    type="checkbox"
                    checked={addBot}
                    onChange={(e) => setAddBot(e.target.checked)}
                    label={`Add an AI opponent (${seatCount - 1} human${seatCount - 1 === 1 ? '' : 's'} + 1 bot)`}/>
            </Form.Group>
            <Button onClick={onGameCreate}
                    disabled={!username || !numPlayers}
                    type={"submit"}
                    variant="primary">
                Create
            </Button>
            <div className="mt-1 text-success">{matchID ? `Match ID: ${matchID} created` : ''}</div>
        </Form>
    )
}

export default CreateGameForm