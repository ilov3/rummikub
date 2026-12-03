import {
    BOT_NAME,
    isBotSeat,
    normalizeBotSeats,
    pickFreeHumanSeat,
} from '../rummikub/botSeats.js';
import {Rummikub} from '../rummikub/Game.js';

const players = (...names) => names.map((name, id) => ({id, name}));

describe('bot seats', () => {
    test('normalizeBotSeats accepts ids, strings and canonicalises them', () => {
        expect(normalizeBotSeats(['1'], 2)).toEqual(['1']);
        expect(normalizeBotSeats([1], 2)).toEqual(['1']);
        expect(normalizeBotSeats(['1.0'], 2)).toEqual(['1']);
        expect(normalizeBotSeats(undefined, 2)).toEqual([]);
        expect(normalizeBotSeats(null, 2)).toEqual([]);
        expect(normalizeBotSeats('1', 2)).toEqual([]);
    });

    test('normalizeBotSeats drops invalid seats and deduplicates', () => {
        expect(normalizeBotSeats(['1', '1', 1], 2)).toEqual(['1']);
        expect(normalizeBotSeats(['3', '-1', 'x', '4'], 3)).toEqual([]);
        expect(normalizeBotSeats(['2'], 3)).toEqual(['2']);
        expect(normalizeBotSeats([1], 1)).toEqual([]);
    });

    test('isBotSeat matches across id types', () => {
        expect(isBotSeat(1, ['1'])).toBe(true);
        expect(isBotSeat('1', [1])).toBe(true);
        expect(isBotSeat(0, ['1'])).toBe(false);
        expect(isBotSeat(1, undefined)).toBe(false);
        expect(isBotSeat(1, [])).toBe(false);
    });

    test('pickFreeHumanSeat skips named seats and reserved bot seats', () => {
        expect(pickFreeHumanSeat(players('Alice', ''), [])).toBe(1);
        expect(pickFreeHumanSeat(players('Alice', ''), ['1'])).toBe(null);
        expect(pickFreeHumanSeat(players('Alice', 'Bob'), [])).toBe(null);
        expect(pickFreeHumanSeat(players('', ''), ['0'])).toBe(1);
        expect(pickFreeHumanSeat([], ['1'])).toBe(null);
        expect(pickFreeHumanSeat(undefined, ['1'])).toBe(null);
    });

    test('BOT_NAME is the name the host joins with', () => {
        expect(BOT_NAME).toBe('Bot');
    });
});

describe('validateSetupData (AI seats)', () => {
    test('accepts missing, empty and a single valid seat', () => {
        expect(Rummikub.validateSetupData(undefined, 2)).toBeUndefined();
        expect(Rummikub.validateSetupData({}, 2)).toBeUndefined();
        expect(Rummikub.validateSetupData({botSeats: []}, 2)).toBeUndefined();
        expect(Rummikub.validateSetupData({botSeats: ['1']}, 2)).toBeUndefined();
        expect(Rummikub.validateSetupData({botSeats: ['2']}, 3)).toBeUndefined();
    });

    test('rejects malformed, out-of-range and multiple seats', () => {
        expect(typeof Rummikub.validateSetupData({botSeats: '1'}, 2)).toBe('string');
        expect(typeof Rummikub.validateSetupData({botSeats: ['2']}, 2)).toBe('string');
        expect(typeof Rummikub.validateSetupData({botSeats: ['-1']}, 2)).toBe('string');
        expect(typeof Rummikub.validateSetupData({botSeats: ['x']}, 2)).toBe('string');
        expect(typeof Rummikub.validateSetupData({botSeats: ['0', '1']}, 2)).toBe('string');
    });
});
