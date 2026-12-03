// Bot seats for online matches.
//
// A bot seat is a *routing/display* hint only: a seat may act only with the
// credentials the lobby issued for it (boardgame.io's Master checks them on every
// update), and `G.botSeats` / `matchData.data.bot` must never be used for
// authorization. These helpers are pure so the game setup, the lobby UI and the Node
// bot host all agree on which seats are bots.

export const BOT_NAME = 'Bot';

// Canonical seat id ('1', never 1 or '1.0') or null when it is not a player id.
function canonicalSeat(raw) {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0) return null;
    return String(n);
}

// Defensive normalisation of `setupData.botSeats`: valid, deduplicated seat ids for
// this match. Anything else is dropped (the lobby rejects malformed data earlier via
// Rummikub.validateSetupData).
export function normalizeBotSeats(value, numPlayers) {
    if (!Array.isArray(value)) return [];
    const seats = [];
    for (const raw of value) {
        const seat = canonicalSeat(raw);
        if (seat === null) continue;
        if (numPlayers !== undefined && Number(seat) >= numPlayers) continue;
        if (!seats.includes(seat)) seats.push(seat);
    }
    return seats;
}

export function isBotSeat(seat, botSeats) {
    if (!botSeats || botSeats.length === 0) return false;
    const id = String(seat);
    return botSeats.some((bot) => String(bot) === id);
}

// First seat a human may take: still unnamed and not reserved for a bot. Returns the
// seat id as the lobby reports it (a number), or null when no human seat is left.
export function pickFreeHumanSeat(players, botSeats) {
    for (const player of players || []) {
        if (!player) continue;
        if (player.name) continue;
        if (isBotSeat(player.id, botSeats)) continue;
        return player.id;
    }
    return null;
}
