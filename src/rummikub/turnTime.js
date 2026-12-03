// Turn-length options (seconds) shared by the lobby forms. A game's turn timer is
// `G.timePerTurn` (milliseconds) and is derived from the chosen value, so the same
// list drives both multiplayer matches and the AI practice game.

export const TURN_TIME_OPTIONS = [10, 20, 30, 40, 50, 60];
export const DEFAULT_TURN_TIME = 60;
const MAX_TURN_TIME = 3600; // only reachable through a hand-edited URL

// Parse the `?time=` value of the practice route. Anything missing, non-numeric or
// out of range falls back to the default, so a bad link can never produce a 0s turn.
export function turnTimeFromParam(param, fallback = DEFAULT_TURN_TIME) {
    const value = Number(param);
    if (!Number.isFinite(value) || !Number.isInteger(value)) return fallback;
    if (value < 10 || value > MAX_TURN_TIME) return fallback;
    return value;
}
