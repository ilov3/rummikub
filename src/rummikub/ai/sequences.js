// Board sequences as seen by the solver: the maximal contiguous sequences on the
// board, derived from the numeric boardRows grid (see layout.getBoardRows). Each is
// {row, startCol, endCol, tiles:[...]} in left-to-right order. These mirror
// moveValidation.extractSeqs exactly, so what the solver treats as one meld matches
// the game's own validation.
export function getBoardSequences(boardRows) {
    const seqs = [];
    for (let row = 0; row < boardRows.length; row++) {
        const cells = boardRows[row];
        let start = null;
        for (let col = 0; col < cells.length; col++) {
            if (cells[col] !== null) {
                if (start === null) start = col;
            } else if (start !== null) {
                seqs.push(makeSeq(row, start, col - 1, cells));
                start = null;
            }
        }
        if (start !== null) seqs.push(makeSeq(row, start, cells.length - 1, cells));
    }
    return seqs;
}

function makeSeq(row, startCol, endCol, cells) {
    const tiles = [];
    for (let c = startCol; c <= endCol; c++) tiles.push(cells[c]);
    return {row, startCol, endCol, tiles};
}
