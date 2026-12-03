import {LOBBY_SERVER_HOST, LOBBY_SERVER_PORT, LOBBY_SERVER_PROTO} from "./constants";

// Game timers are deadlines produced on the server: moves.js sets
// `G.timerExpireAt = Date.now() + timePerTurn` when a turn begins. Every client
// compares that deadline with its own `Date.now()`, so a browser whose clock is
// off (a friend saw ~30 s less on every timer) ends the turn early or shows the
// wrong countdown. This module estimates the server-client clock offset once and
// then periodically, so the UI can use `serverNow()` instead of `Date.now()`.
//
// The estimate assumes a symmetric round trip: the server timestamp was taken
// halfway between request and response, so the offset is accurate to ±RTT/2.

export const SERVER_TIME_PATH = '/api/time';
export const SERVER_TIME_URL =
    `${LOBBY_SERVER_PROTO}://${LOBBY_SERVER_HOST}:${LOBBY_SERVER_PORT}${SERVER_TIME_PATH}`;

const SYNC_INTERVAL_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;

let offsetMs = 0;
let synced = false;

// Pure: serverNow is the server clock at the moment the response was produced.
export function estimateClockOffset(sentAt, serverNow, receivedAt) {
    const serverTs = Number(serverNow);
    const sent = Number(sentAt);
    const received = Number(receivedAt);
    if (!Number.isFinite(serverTs) || !Number.isFinite(sent) || !Number.isFinite(received)) {
        return 0;
    }
    const rtt = Math.max(0, received - sent);
    return serverTs + rtt / 2 - received;
}

export function setClockOffset(ms) {
    offsetMs = Number.isFinite(ms) ? ms : 0;
    synced = Number.isFinite(ms);
}

export function getClockOffset() {
    return offsetMs;
}

export function isClockSynced() {
    return synced;
}

export function resetClock() {
    offsetMs = 0;
    synced = false;
}

// Server-clock "now" in epoch ms. Before the first successful sync this is just
// the local clock, i.e. the pre-clock-sync behaviour.
export function serverNow() {
    return Date.now() + offsetMs;
}

export async function syncServerClock({
    url = SERVER_TIME_URL,
    fetchImpl = fetch,
    now = Date.now,
    timeoutMs = FETCH_TIMEOUT_MS,
} = {}) {
    const sentAt = now();
    const controller = typeof AbortController === 'undefined' ? null : new AbortController();
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
        const response = await fetchImpl(url, {
            cache: 'no-store',
            signal: controller ? controller.signal : undefined,
        });
        if (!response.ok) throw new Error(`server time request failed: ${response.status}`);
        const data = await response.json();
        const receivedAt = now();
        const offset = estimateClockOffset(sentAt, data && data.now, receivedAt);
        // A proxy/SPA fallback can answer 200 with HTML or another JSON shape;
        // don't silently treat that as "clock is in sync".
        if (data == null || !Number.isFinite(Number(data.now))) {
            throw new Error('server time response is missing a numeric "now"');
        }
        setClockOffset(offset);
        return offset;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

// Fetch the offset immediately, refresh it periodically and whenever the tab
// becomes visible again (a slept laptop can drift). Returns a stop function.
export function startClockSync({
    intervalMs = SYNC_INTERVAL_MS,
    ...options
} = {}) {
    let warned = false;
    const run = () => {
        syncServerClock(options).catch((error) => {
            // The game stays playable with the local clock (previous behaviour);
            // warn once so a broken endpoint is still visible in the console.
            if (!warned) {
                warned = true;
                console.warn('[clock] server time sync failed; using the local clock', error);
            }
        });
    };
    run();
    const intervalId = setInterval(run, intervalMs);
    const onVisibilityChange = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') run();
    };
    if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', onVisibilityChange);
    }
    return () => {
        clearInterval(intervalId);
        if (typeof document !== 'undefined') {
            document.removeEventListener('visibilitychange', onVisibilityChange);
        }
    };
}
