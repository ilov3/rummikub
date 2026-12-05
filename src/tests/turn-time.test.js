import {
    MIN_TURN_TIME,
    TURN_TIME_OPTIONS,
    DEFAULT_TURN_TIME,
    turnTimeFromParam,
} from '../rummikub/turnTime.js';
import {Rummikub} from '../rummikub/Game.js';

describe('turnTimeFromParam', () => {
    test('accepts a value from the offered options', () => {
        expect(turnTimeFromParam('30')).toBe(30);
        expect(turnTimeFromParam(45)).toBe(45);
    });

    test('falls back when the value is missing or not a number', () => {
        expect(turnTimeFromParam(null)).toBe(DEFAULT_TURN_TIME);
        expect(turnTimeFromParam('')).toBe(DEFAULT_TURN_TIME);
        expect(turnTimeFromParam('abc')).toBe(DEFAULT_TURN_TIME);
        expect(turnTimeFromParam('12.5')).toBe(DEFAULT_TURN_TIME);
    });

    test('ignores out-of-range values so a bad link cannot create a too-short turn', () => {
        expect(turnTimeFromParam('0')).toBe(DEFAULT_TURN_TIME);
        expect(turnTimeFromParam('-30')).toBe(DEFAULT_TURN_TIME);
        expect(turnTimeFromParam('99999')).toBe(DEFAULT_TURN_TIME);
        expect(turnTimeFromParam('3600')).toBe(3600);
        // The 30 s floor: 10/20 used to be offered and a hand-edited link must
        // not get below the minimum either.
        expect(turnTimeFromParam('10')).toBe(DEFAULT_TURN_TIME);
        expect(turnTimeFromParam('20')).toBe(DEFAULT_TURN_TIME);
        expect(turnTimeFromParam('29')).toBe(DEFAULT_TURN_TIME);
    });

    test('the default is one of the offered options', () => {
        expect(TURN_TIME_OPTIONS).toContain(DEFAULT_TURN_TIME);
    });

    test('no offered option is below the 30 s minimum', () => {
        expect(MIN_TURN_TIME).toBe(30);
        expect(TURN_TIME_OPTIONS).toContain(MIN_TURN_TIME);
        for (const seconds of TURN_TIME_OPTIONS) {
            expect(seconds).toBeGreaterThanOrEqual(MIN_TURN_TIME);
        }
    });
});

describe('Game.setup turn length floor', () => {
    const make = (setupData) => Rummikub.setup({
        ctx: {numPlayers: 2},
        random: {Shuffle: (arr) => arr},
    }, setupData);

    test('honours the chosen seconds', () => {
        expect(make({timePerTurn: 40, botSeats: []}).timePerTurn).toBe(40000);
        expect(make({timePerTurn: 60, botSeats: ['1']}).timePerTurn).toBe(60000);
    });

    test('never starts a match below the 30 s minimum', () => {
        // A match created straight through the API (or the bare test client) still
        // gets a legal turn length; validateSetupData rejects < 30 before this.
        expect(make({timePerTurn: 10}).timePerTurn).toBe(30000);
        expect(make({}).timePerTurn).toBe(30000);
        expect(make(undefined).timePerTurn).toBe(30000);
    });
});
