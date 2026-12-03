import Form from "react-bootstrap/Form";
import Button from "react-bootstrap/Button";
import {useState, useEffect} from "react";
import {useNavigate, useParams} from "react-router-dom";
import GameLobbyClient from "../lobbyClient";
import {IS_DEV} from "../constants";
import {isBotSeat, normalizeBotSeats, pickFreeHumanSeat} from "../botSeats";

const JoinGamePage = function () {
    let {matchID} = useParams();
    const client = new GameLobbyClient()
    const navigate = useNavigate()
    const [username, setUsername] = useState(IS_DEV ? 'test2' : '')
    const [seats, setSeats] = useState([])
    const [botSeats, setBotSeats] = useState([])

    useEffect(function () {
        client.listSeats(matchID).then((matchData) => {
            console.debug(matchData.players)
            setSeats(matchData.players)
            setBotSeats(normalizeBotSeats(
                matchData.setupData && matchData.setupData.botSeats, matchData.players.length))
        }, (value) => {
            setSeats([])
            setBotSeats([])
        })
    }, [matchID])

    function onJoinMatch(event) {
        event.preventDefault()
        client.listSeats(matchID).then(matchData => {
            const reservers = normalizeBotSeats(
                matchData.setupData && matchData.setupData.botSeats, matchData.players.length)
            // Never hand a reserved AI seat to a human.
            const seat = pickFreeHumanSeat(matchData.players, reservers)
            if (seat === null) {
                console.warn('no free human seat in match', matchID)
                return
            }
            client.joinGame(matchID, username, seat).then((playerCreds) => {
                navigate(`/match/${matchID}`, {
                    state: {
                        username: username,
                        numPlayers: matchData.players.length,
                        creds: playerCreds,
                        playerID: seat,
                    },
                })
            })
        }, error => {
            console.debug(error)
        })
    }

    const noSlots = seats.length > 0 && pickFreeHumanSeat(seats, botSeats) === null
    const cannotJoin = !username || seats.length === 0 || noSlots

    return (
        <div className='container'>
            <div className="justify-content-center row mt-lg-5 mt-sm-5">
                <div className="col-lg-4 col-md-4 col-sm-8 lobby-card">
                    <Form>
                        <Form.Group controlId="formUsername">
                            <Form.Label>Username</Form.Label>
                            <Form.Control
                                value={username}
                                onChange={(e) => {
                                    setUsername(e.target.value)
                                }}
                                type="text"
                                placeholder="Enter username"
                            />
                        </Form.Group>
                        <Button
                            onClick={onJoinMatch}
                            variant="success"
                            type={"submit"}
                            disabled={cannotJoin}>
                            Join
                        </Button>
                        <div className="mt-2">
                            {seats.length ? seats.map((seat) => {
                                if (isBotSeat(seat.id, botSeats)) {
                                    return <div key={seat.id} className="text-warning">
                                        {seat.name ? `🤖 ${seat.name} (AI opponent)` : '🤖 AI opponent reserved'}
                                    </div>
                                }
                                return <div key={seat.id} className="text-info">
                                    {seat.name ? `Player ${seat.name} has joined` : `${seat.id + 1} player place vacant`}
                                </div>
                            }) : <span className="text-warning">Match not found</span>}
                        </div>
                        {noSlots ? <div className="text-danger">No slots left</div> : ''}
                    </Form>
                </div>
            </div>
        </div>
    )
}

export default JoinGamePage;
