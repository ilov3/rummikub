import {jsTileType, enumerateAllCandidateSets, typeIndex, typeKey, JOKER_TYPE, colourOfType, valueOfType} from '../rummikub/ai/candidateSets.js';
import {buildTileObj, RedJoker, BlackJoker} from '../rummikub/util.js';
import {COLOR} from '../rummikub/constants.js';

const R = (v, variant = 0) => buildTileObj(v, COLOR.red, variant);
const B = (v, variant = 0) => buildTileObj(v, COLOR.black, variant);

describe('jsTileType', () => {
    test('maps number tiles colour-major', () => {
        expect(jsTileType(R(1))).toBe(0);
        expect(jsTileType(R(13))).toBe(12);
        expect(jsTileType(B(1))).toBe(13);
        expect(jsTileType(B(13))).toBe(25);
    });
    test('maps both jokers to the single joker type', () => {
        expect(JOKER_TYPE).toBe(52);
        expect(jsTileType(RedJoker)).toBe(JOKER_TYPE);
        expect(jsTileType(BlackJoker)).toBe(JOKER_TYPE);
    });
    test('typeIndex round-trips through colour/value helpers', () => {
        for (let c = 0; c < 4; c++) {
            for (let v = 1; v <= 13; v++) {
                const t = typeIndex(c, v);
                expect(colourOfType(t)).toBe(c);
                expect(valueOfType(t)).toBe(v);
            }
        }
    });
});

describe('enumerateAllCandidateSets', () => {
    const all = enumerateAllCandidateSets();

    test('produces a bounded, non-empty candidate list', () => {
        expect(all.length).toBeGreaterThan(1000);
        expect(all.length).toBeLessThan(10000);
    });

    test('includes a normal run [1,2,3]', () => {
        const key = typeKey([typeIndex(0, 1), typeIndex(0, 2), typeIndex(0, 3)]);
        const c = all.find((s) => typeKey(s.types) === key);
        expect(c).toBeDefined();
        expect(c.value).toBe(6);
    });

    test('includes the "1 after 13" wrap run [12,13,1]', () => {
        const key = typeKey([typeIndex(0, 12), typeIndex(0, 13), typeIndex(0, 1)]);
        const c = all.find((s) => typeKey(s.types) === key);
        expect(c).toBeDefined();
        expect(c.value).toBe(26); // 12 + 13 + 1
    });

    test('includes a group of three colours', () => {
        const key = typeKey([typeIndex(0, 5), typeIndex(1, 5), typeIndex(2, 5)]);
        const c = all.find((s) => typeKey(s.types) === key);
        expect(c).toBeDefined();
        expect(c.value).toBe(15);
    });

    test('every candidate has at least 3 tiles and a positive score', () => {
        for (const c of all) {
            expect(c.types.length).toBeGreaterThanOrEqual(3);
            expect(c.value).toBeGreaterThan(0);
        }
    });
});
