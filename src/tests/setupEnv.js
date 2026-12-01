// Loaded by jest (setupFiles) before every test file.
// constants.js reads REACT_APP_* vars once at module load; without these
// FIRST_MOVE_SCORE_LIMIT / TILES_TO_DRAW become NaN and rules silently change.
// Values match .env.example.
process.env.REACT_APP_TILES_TO_DRAW =
    process.env.REACT_APP_TILES_TO_DRAW || '14';
process.env.REACT_APP_FIRST_MOVE_SCORE_LIMIT =
    process.env.REACT_APP_FIRST_MOVE_SCORE_LIMIT || '30';
