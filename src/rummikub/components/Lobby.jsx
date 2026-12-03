import {useState, useEffect} from "react";
import {useNavigate} from "react-router-dom";
import CreateGameForm from "./CreateGame";
import JoinGameForm from "./JoinGame";
import {checkSolver} from "../ai/solverHealth";
import {TURN_TIME_OPTIONS, DEFAULT_TURN_TIME} from "../turnTime";

// Human-readable explanation for the "Play vs AI" tooltip. The solver is the only
// planner (there is no weaker fallback), so if it cannot run there is no AI to play.
function shortError(error) {
    const text = String(error || '').replace(/\s+/g, ' ').trim();
    return text.length > 140 ? `${text.slice(0, 139)}…` : text;
}

function unavailableHint(error) {
    const detail = shortError(error);
    return 'AI opponent unavailable: the WebAssembly solver could not start' +
        `${detail ? ` (${detail})` : ''}. The AI needs a browser with WebAssembly support; reload the page to retry.`;
}

export const GameLobby = function () {
    const [showCreateForm, setToggle] = useState(true)
    const [turnTime, setTurnTime] = useState(String(DEFAULT_TURN_TIME))
    const navigate = useNavigate()

    // Probe the solver once on mount: /practice is only playable if the ILP solver
    // actually runs (it is the bot's only planner).
    const [ai, setAi] = useState({status: 'checking'})
    useEffect(() => {
        let alive = true
        checkSolver().then((result) => {
            if (!alive) return
            setAi(result.ok ? {status: 'ready'} : {status: 'unavailable', error: result.error})
        })
        return () => { alive = false }
    }, [])

    const aiReady = ai.status === 'ready'
    const aiHint = aiReady
        ? 'Play a 2-player game against the optimal AI'
        : ai.status === 'checking'
            ? 'Checking the AI engine…'
            : unavailableHint(ai.error)

    function playVsAi() {
        navigate(`/practice?time=${turnTime}`)
    }

    return (
        <div className='container'>
            <div className="justify-content-center row mt-1">
                <div className="lobby-card">
                    <button onClick={() => setToggle(true)} className="btn btn-outline-primary mr-2">
                        Create game
                    </button>
                    <button onClick={() => setToggle(false)} className="btn btn-outline-success mr-2">
                        Join game
                    </button>
                    <div className="btn-group" role="group" aria-label="Play vs AI">
                        <select
                            className="btn btn-outline-secondary"
                            value={turnTime}
                            onChange={(e) => setTurnTime(e.target.value)}
                            aria-label="Time per turn, in seconds">
                            {TURN_TIME_OPTIONS.map((seconds) => (
                                <option key={seconds} value={seconds}>{seconds}s</option>
                            ))}
                        </select>
                        {/* title on the wrapper: a disabled button gets no pointer events
                            in some browsers, so its own tooltip would never show */}
                        <span className="d-inline-block" title={aiHint}>
                            <button
                                onClick={playVsAi}
                                className="btn btn-outline-danger"
                                disabled={!aiReady}
                                aria-label={aiReady ? 'Play vs AI' : `Play vs AI — ${aiHint}`}
                            >
                                Play vs AI
                            </button>
                        </span>
                    </div>
                    <div className="mt-2">
                        {showCreateForm ? <CreateGameForm/> : <JoinGameForm/>}
                    </div>
                </div>
            </div>
        </div>
    )
}

export default GameLobby
