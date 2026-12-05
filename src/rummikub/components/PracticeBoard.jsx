import RummikubBoard from "./Board";

// Board wrapper for the "Play vs AI" (local) mode. The game board itself is
// unchanged; we only synthesise a matchData so the sidebar renders player names
// and the turn timer, and so the playersJoin -> play phase transition fires
// (RummikubBoard advances the phase once every seat in matchData has a name).
const PracticeBoard = function (props) {
    const matchData = [
        {id: '0', name: 'You'},
        {id: '1', name: 'Bot'},
    ];
    return (
        <RummikubBoard
            G={props.G}
            ctx={props.ctx}
            moves={props.moves}
            playerID={props.playerID}
            events={props.events}
            matchData={matchData}
            matchID={props.matchID}
            onPlayAgain={props.onPlayAgain}
            // boardgame.io's top-level state counter, spread onto the board by
            // Client; the sound layer uses it to detect socket resyncs.
            _stateID={props._stateID}
            // Practice is a local match: no presence socket, no remote cursors,
            // and its turn deadlines use this browser's clock (no server sync).
            presenceEnabled={false}
            serverClock={false}
        />
    );
};

export default PracticeBoard;
