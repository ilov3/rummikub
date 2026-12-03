import {getBoardSequences} from '../rummikub/ai/sequences.js';
import {buildTileObj} from '../rummikub/util.js';
import {COLOR, BOARD_COLS} from '../rummikub/constants.js';

const R = (v, variant = 0) => buildTileObj(v, COLOR.red, variant);
const B = (v, variant = 0) => buildTileObj(v, COLOR.black, variant);

// Build a numeric grid from sparse row specs (one entry per column).
function makeBoard(rows) {
    const board = [];
    for (let r = 0; r < rows.length; r++) {
        const row = Array(BOARD_COLS).fill(null);
        (rows[r] || []).forEach((t, c) => { row[c] = t; });
        board.push(row);
    }
    return board;
}

describe('getBoardSequences', () => {
    test('extracts maximal contiguous runs per row', () => {
        const board = makeBoard([[R(4), R(5), R(6), null, B(9), B(10)]]);
        expect(getBoardSequences(board)).toEqual([
            {row: 0, startCol: 0, endCol: 2, tiles: [R(4), R(5), R(6)]},
            {row: 0, startCol: 4, endCol: 5, tiles: [B(9), B(10)]},
        ]);
    });

    test('reports the row and span of every block', () => {
        const board = makeBoard([[R(4), R(5), R(6)], [null, B(9), B(10), B(11)]]);
        expect(getBoardSequences(board)).toEqual([
            {row: 0, startCol: 0, endCol: 2, tiles: [R(4), R(5), R(6)]},
            {row: 1, startCol: 1, endCol: 3, tiles: [B(9), B(10), B(11)]},
        ]);
    });

    test('empty board -> no sequences', () => {
        expect(getBoardSequences(makeBoard([[]]))).toEqual([]);
    });
});
