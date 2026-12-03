import {TURN_TIME_OPTIONS, DEFAULT_TURN_TIME, turnTimeFromParam} from '../rummikub/turnTime.js';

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

    test('ignores out-of-range values so a bad link cannot create a 0s turn', () => {
        expect(turnTimeFromParam('0')).toBe(DEFAULT_TURN_TIME);
        expect(turnTimeFromParam('-30')).toBe(DEFAULT_TURN_TIME);
        expect(turnTimeFromParam('99999')).toBe(DEFAULT_TURN_TIME);
        expect(turnTimeFromParam('3600')).toBe(3600);
    });

    test('the default is one of the offered options', () => {
        expect(TURN_TIME_OPTIONS).toContain(DEFAULT_TURN_TIME);
    });
});
