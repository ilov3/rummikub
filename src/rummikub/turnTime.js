// Turn-length options (seconds) shared by the lobby forms. A game's turn timer is
// `G.timePerTurn` (milliseconds) and is derived from the chosen value, so the same
// list drives both multiplayer matches and the AI practice game.
//
// 30 s is the floor: an online AI seat's turn is force-ended by the bot host when
// `G.timerExpireAt` passes, and the bot's paced multi-move plans (game.ai.pacing,
// maxTotalMs) plus the solver run must fit inside one turn.

export const MIN_TURN_TIME = 30;
export const TURN_TIME_OPTIONS = [30, 40, 50, 60];
export const DEFAULT_TURN_TIME = 60;
const MAX_TURN_TIME = 3600; // only reachable through a hand-edited URL

// Parse the `?time=` value of the practice route. Anything missing, non-numeric or
// out of range (below the 30 s minimum or above the cap) falls back to the default,
// so a bad link can never produce a turn shorter than the minimum.
export function turnTimeFromParam(param, fallback = DEFAULT_TURN_TIME) {
    const value = Number(param);
    if (!Number.isFinite(value) || !Number.isInteger(value)) return fallback;
    if (value < MIN_TURN_TIME || value > MAX_TURN_TIME) return fallback;
    return value;
}
