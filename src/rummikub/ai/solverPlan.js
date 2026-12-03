import {BOARD_GRID_ID, FIRST_MOVE_SCORE_LIMIT, HAND_GRID_ID} from "../constants.js";
import {enumerateAllCandidateSets, jsTileType, JOKER_TYPE, typeKey} from "./candidateSets.js";
import {buildLp, parseSolution} from "./ilp.js";
import {solveLp} from "./highsSolver.js";
import {realizeMove} from "./realize.js";
import {getBoardRows} from "./layout.js";
import {getBoardSequences} from "./sequences.js";

const TYPE_COUNT = JOKER_TYPE + 1;

// Failures are reported once per reason: a broken solver (e.g. highs.wasm not served)
// must be visible in the console instead of degrading the bot's play silently.
const reported = new Set();
function reportOnce(reason, detail) {
    if (reported.has(reason)) return;
    reported.add(reason);
    console.error(`AI: ${reason}`, detail === undefined ? '' : detail);
}

// Exact optimal turn planner: formulates the Rummikub move as an integer program and
// solves it with HiGHS (WASM). Returns {kind, actions, points}, or null when the
// solver/layout could not produce a move (reported on the console; the caller then
// takes a legal fallback action). This is the only planner — there is no heuristic.
//
// kind is 'rearrange' (atomic multi-move) on success, or 'draw' when no tile can be
// placed.
export async function planTurnOptimal(G, ctx, playerID) {
    const pid = String(playerID);
    if (ctx.gameover !== undefined || ctx.phase !== 'play' || ctx.currentPlayer !== pid) {
        return null;
    }

    const first = !G.firstMoveDone[Number(playerID)];

    // Tile-type counts: table (board) and rack (this player's hand).
    const table = new Array(TYPE_COUNT).fill(0);
    const rack = new Array(TYPE_COUNT).fill(0);
    for (const [tileId, pos] of Object.entries(G.tilePositions)) {
        if (!pos) continue;
        const type = jsTileType(Number(tileId));
        if (pos.gridId === BOARD_GRID_ID) table[type]++;
        else if (pos.gridId === HAND_GRID_ID && pos.playerID === pid) rack[type]++;
    }

    // Only candidate melds whose tiles are actually available can ever be selected:
    // on the first move the solver ignores the table, so restrict to the rack.
    const pool = first ? rack : table.map((v, t) => v + rack[t]);
    const relevant = enumerateAllCandidateSets().filter((c) =>
        c.types.every((t) => pool[t] > 0));

    const opts = first
        ? {mode: 'initial', minInitialValue: FIRST_MOVE_SCORE_LIMIT}
        : {mode: 'tile'};

    // Secondary tie-break (not on the opening move, which ignores the table): reward
    // candidate melds whose tile-type multiset already matches a board sequence, so an
    // equally-optimal solve keeps the existing layout instead of repartitioning it.
    if (!first) {
        const seqs = getBoardSequences(getBoardRows(G));
        const boardKeys = new Set(
            seqs.map((s) => typeKey(s.tiles.map((id) => jsTileType(Number(id))))),
        );
        opts.reuse = relevant.map((c) => (boardKeys.has(typeKey(c.types)) ? 1 : 0));
    }

    let result;
    try {
        result = await solveLp(buildLp(table, rack, relevant, opts));
    } catch (e) {
        reportOnce('the ILP solver failed to run (is highs.wasm being served?)', e && e.message);
        return null;
    }

    const sol = parseSolution(result, relevant, opts);
    if (!sol) {
        // Infeasible/not-optimal. On the opening move that is the normal "the hand
        // cannot reach FIRST_MOVE_SCORE_LIMIT" outcome; on a normal turn the current
        // (valid) board is itself a feasible partition, so it means a modelling
        // problem — report it rather than silently passing the turn.
        if (first) {
            const move = G.tilesPool.length > 0 ? 'drawTile' : 'endTurn';
            return {kind: 'draw', actions: [{move, args: []}], points: 0};
        }
        reportOnce('the ILP solver returned no optimal solution', result && result.Status);
        return null;
    }
    if (sol.movedTypes.length === 0) {
        // Nothing can be placed: draw (or end the turn when the pool is exhausted).
        const move = G.tilesPool.length > 0 ? 'drawTile' : 'endTurn';
        return {kind: 'draw', actions: [{move, args: []}], points: 0};
    }

    const realized = realizeMove(G, playerID, sol.selectedSets, {useBoard: !first});
    if (!realized) {
        reportOnce('a solved turn could not be laid out on the board', sol.selectedSets.length);
        return null;
    }

    const actions = realized.actions.slice();
    actions.push({move: 'endTurn', args: []});
    return {kind: 'rearrange', actions, points: 0};
}
