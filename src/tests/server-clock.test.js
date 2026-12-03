import {
    estimateClockOffset,
    getClockOffset,
    isClockSynced,
    resetClock,
    serverNow,
    setClockOffset,
    syncServerClock,
} from "../rummikub/serverClock";

beforeEach(() => {
    resetClock();
});

test('estimateClockOffset assumes a symmetric round trip', () => {
    // Zero latency: the server clock is simply compared to the local clock.
    expect(estimateClockOffset(1000, 5000, 1000)).toBe(4000);
    // 200 ms round trip: the server timestamp was taken 100 ms after the request.
    expect(estimateClockOffset(1000, 5000, 1200)).toBe(5000 + 100 - 1200);
    // A clock 30 s ahead produces a -30 s offset (the reported bug).
    const localNow = 1_000_000;
    const serverNowTs = localNow - 30_000;
    expect(estimateClockOffset(localNow, serverNowTs, localNow)).toBe(-30_000);
});

test('estimateClockOffset ignores unusable input', () => {
    expect(estimateClockOffset(NaN, 5000, 1000)).toBe(0);
    expect(estimateClockOffset(1000, 'nope', 1000)).toBe(0);
    expect(estimateClockOffset(1000, 5000, undefined)).toBe(0);
});

test('syncServerClock stores the offset and serverNow uses it', async () => {
    const times = [10_000, 10_120];
    let call = 0;
    const fetchImpl = jest.fn(async () => ({ok: true, json: async () => ({now: 5_000_000})}));

    const offset = await syncServerClock({
        url: 'http://test/api/time',
        fetchImpl,
        now: () => times[call++],
    });

    expect(fetchImpl).toHaveBeenCalledWith('http://test/api/time', expect.objectContaining({cache: 'no-store'}));
    // 5000000 + (120/2) - 10120
    expect(offset).toBe(5_000_000 + 60 - 10_120);
    expect(getClockOffset()).toBe(offset);
    expect(isClockSynced()).toBe(true);

    const before = Date.now();
    const aligned = serverNow();
    const after = Date.now();
    expect(aligned).toBeGreaterThanOrEqual(before + offset);
    expect(aligned).toBeLessThanOrEqual(after + offset);
});

test('syncServerClock rejects a 200 response without a numeric now', async () => {
    const fetchImpl = jest.fn(async () => ({ok: true, json: async () => ({})}));

    await expect(syncServerClock({url: 'http://test/api/time', fetchImpl, now: () => 1}))
        .rejects.toThrow('missing a numeric "now"');
    expect(isClockSynced()).toBe(false);
});

test('syncServerClock rejects on a bad response and keeps the previous offset', async () => {
    setClockOffset(1234);
    const fetchImpl = jest.fn(async () => ({ok: false, status: 503}));

    await expect(syncServerClock({url: 'http://test/api/time', fetchImpl, now: () => 1}))
        .rejects.toThrow('server time request failed: 503');
    expect(getClockOffset()).toBe(1234);
});
