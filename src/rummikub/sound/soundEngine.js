// Minimal Web Audio sound engine for the Rummikub SFX set. All sounds are
// synthesised on the fly (oscillators + filtered noise), so the repo ships no
// audio binaries and the bundle stays small.
//
// Design constraints:
// - Browsers BLOCK AudioContext creation and resume() without user activation
//   and log an autoplay warning when we try (Chrome: "The AudioContext was not
//   allowed to start..."). So the engine never touches Web Audio before the
//   first user gesture in this tab: the first pointerdown/keydown creates the
//   context INSIDE the handler and resumes it there if still suspended, and
//   every later cue plays — even ones fired from state updates outside a
//   gesture. Cues requested before the first gesture are dropped, never queued
//   — a burst of stale notes on resume is worse than a missing cue.
// - Mute state persists in localStorage and is read defensively: this module
//   must import cleanly in Node (Jest), where neither window nor
//   AudioContext exists. Every public method is a safe no-op there.
// - The engine is a singleton for the app (see the exported `soundEngine`),
//   but the class is exported too so tests can build isolated instances with
//   injected storage.

const STORAGE_KEY = 'rummikub.sound.muted';
const MASTER_VOLUME = 0.9;

const SOUND_NAMES = ['place', 'pick', 'move', 'draw', 'turn', 'invalid', 'win', 'lose'];

function defaultStorage() {
    try {
        return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch (e) {
        return null;
    }
}

class SoundEngine {
    constructor({storage} = {}) {
        this._storage = storage !== undefined ? storage : defaultStorage();
        this._ctx = null;
        this._master = null;
        this._noiseBuffer = null;
        this._muted = this._loadMuted();
        // Autoplay-policy state: the context may only be created/resumed after
        // a user gesture (see _installGestureUnlock). Node-safe: no window, no
        // listeners, every method a no-op.
        this._gestureSeen = false;
        this._resumeArmed = false;
        this._installGestureUnlock();
        this._sounds = {
            // Tile placed on the board: warm wooden thock (see _woodThock),
            // pitch randomised slightly so repeated drops vary.
            place: (ctx, out) => {
                this._woodThock(ctx, out);
            },
            // Tile picked up (drag start): lighter, shorter lift-tick — the
            // same woody character at low volume, slightly brighter.
            pick: (ctx, out) => {
                const detune = 0.95 + Math.random() * 0.1;
                this._noise(ctx, out, {dur: 0.014, vol: 0.15, freq: 2300 * detune, q: 1.2});
                this._tone(ctx, out, {freq: 330 * detune, slideTo: 270, dur: 0.04, vol: 0.13, attack: 0.002});
            },
            // Drag crossing into a new grid cell: a soft tick, deliberately
            // below pick/place in level; throttled by the caller (Board.jsx)
            // so fast drags never machine-gun.
            move: (ctx, out) => {
                const detune = 0.96 + Math.random() * 0.08;
                this._noise(ctx, out, {dur: 0.01, vol: 0.085, freq: 1900 * detune, q: 1.6});
                this._tone(ctx, out, {freq: 260 * detune, dur: 0.025, vol: 0.06, attack: 0.002});
            },
            // Draw from the pool: wooden slide (low band-pass sweep).
            draw: (ctx, out) => {
                this._noise(ctx, out, {dur: 0.13, vol: 0.22, freq: 480, sweepTo: 1500, q: 1.3});
            },
            // Your turn began: one deep, soft wooden "tok" — all low content,
            // no bright transient and no knock partial, so it is woody but
            // clearly NOT a tile clack (those are the bright 1.7–2.3 kHz
            // transients) and nothing here can read as a bell or a chime.
            // Slow-ish attack, damped settle, quiet by design.
            turn: (ctx, out) => {
                this._tone(ctx, out, {freq: 180, slideTo: 160, type: 'triangle', dur: 0.15, vol: 0.15, attack: 0.008});
                this._tone(ctx, out, {freq: 130.81, type: 'sine', at: 0.004, dur: 0.1, vol: 0.07, attack: 0.012});
                this._noise(ctx, out, {dur: 0.015, vol: 0.035, type: 'lowpass', freq: 350, q: 0.7});
            },
            // Rejected drop: damped wooden thud (muffled noise + fast pitch
            // drop, matches the red drop tint).
            invalid: (ctx, out) => {
                this._noise(ctx, out, {dur: 0.035, vol: 0.14, type: 'lowpass', freq: 600, q: 0.7});
                this._tone(ctx, out, {freq: 140, slideTo: 85, type: 'triangle', dur: 0.11, vol: 0.28});
                this._tone(ctx, out, {freq: 95, type: 'sine', at: 0.015, dur: 0.09, vol: 0.15});
            },
            // Game over, you won: rising arpeggio.
            win: (ctx, out) => {
                const notes = [523.25, 659.25, 783.99, 1046.5];
                notes.forEach((freq, i) => {
                    this._tone(ctx, out, {
                        freq,
                        type: 'triangle',
                        at: i * 0.11,
                        dur: i === notes.length - 1 ? 0.5 : 0.2,
                        vol: 0.2,
                    });
                });
                this._tone(ctx, out, {freq: 1046.5, type: 'sine', at: 0.33, dur: 0.55, vol: 0.08});
            },
            // Game over, you lost: gentle descending pair.
            lose: (ctx, out) => {
                this._tone(ctx, out, {freq: 392, dur: 0.35, vol: 0.2});
                this._tone(ctx, out, {freq: 311.13, dur: 0.55, at: 0.22, vol: 0.18});
            },
        };
    }

    isMuted() {
        return this._muted;
    }

    setMuted(muted) {
        this._muted = !!muted;
        try {
            if (this._storage) this._storage.setItem(STORAGE_KEY, this._muted ? '1' : '0');
        } catch (e) { /* private mode etc. — mute still applies for this session */ }
    }

    // Fire-and-forget. Unknown names are ignored; everything that cannot play
    // (muted, no Web Audio, suspended context) returns silently.
    play(name, {volume = 1} = {}) {
        if (this._muted || !SOUND_NAMES.includes(name)) return;
        const ctx = this._ensureContext();
        if (!ctx) return;
        if (ctx.state !== 'running') {
            // Suspended outside a gesture: calling resume() now would be
            // blocked by the autoplay policy and log a warning, so drop this
            // cue and resume on the next user gesture instead.
            this._armResumeOnGesture();
            return;
        }
        const sound = this._sounds[name];
        if (!sound) return;
        try {
            const out = ctx.createGain();
            out.gain.value = Math.max(0, Math.min(1, volume)) * MASTER_VOLUME;
            out.connect(this._master);
            sound.call(this, ctx, out);
        } catch (e) { /* a failed cue must never break the game */ }
    }

    // Gesture-initiated variant (used by SoundToggle's unmute confirmation):
    // plays immediately when the context is running, otherwise resumes first
    // and then plays. This is the one deliberate exception to the never-queue
    // policy — the cue comes from a user gesture, so the resume is expected to
    // succeed, and a silently-dropped "unmute" click would be confusing
    // (Safari/Firefox create suspended contexts even inside a gesture).
    playAfterGesture(name, {volume = 1} = {}) {
        if (this._muted || !SOUND_NAMES.includes(name)) return;
        const ctx = this._ensureContext();
        if (!ctx) return;
        if (ctx.state === 'running') {
            this.play(name, {volume});
            return;
        }
        try {
            ctx.resume().then(() => this.play(name, {volume})).catch(() => {});
        } catch (e) { /* older engines */ }
    }

    _loadMuted() {
        try {
            return !!(this._storage && this._storage.getItem(STORAGE_KEY) === '1');
        } catch (e) {
            return false;
        }
    }

    // The first user gesture in this tab creates the context (inside the
    // handler — the only moment browsers reliably allow it) and resumes it
    // there if the engine still starts suspended (Safari/Firefox). pointerdown
    // covers mouse + touch + pen; keydown covers keyboard-only navigation.
    _installGestureUnlock() {
        if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
        const unlock = () => {
            if (this._gestureSeen) return;
            this._gestureSeen = true;
            const ctx = this._ensureContext();
            if (ctx && ctx.state === 'suspended') {
                try { ctx.resume().catch(() => {}); } catch (e) { /* older engines */ }
            }
        };
        window.addEventListener('pointerdown', unlock, {once: true});
        window.addEventListener('keydown', unlock, {once: true});
    }

    // Resume a suspended context on the next user gesture (the only sanctioned
    // moment). Armed at most once at a time; re-arms after firing or if the
    // context is suspended again (e.g. a browser interruption).
    _armResumeOnGesture() {
        if (this._resumeArmed) return;
        if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
        this._resumeArmed = true;
        const resumeOnce = () => {
            this._resumeArmed = false;
            const ctx = this._ctx;
            if (ctx && ctx.state === 'suspended') {
                try { ctx.resume().catch(() => {}); } catch (e) { /* older engines */ }
            }
        };
        window.addEventListener('pointerdown', resumeOnce, {once: true});
        window.addEventListener('keydown', resumeOnce, {once: true});
    }

    _ensureContext() {
        if (this._ctx) return this._ctx;
        if (typeof window === 'undefined') return null;
        // Never create the context before a user gesture: the browser blocks
        // it and logs an autoplay warning (see _installGestureUnlock). Cues
        // before the first gesture are dropped silently instead.
        if (!this._gestureSeen) return null;
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        try {
            this._ctx = new AC();
            this._master = this._ctx.createGain();
            this._master.gain.value = 1;
            this._master.connect(this._ctx.destination);
        } catch (e) {
            this._ctx = null;
            return null;
        }
        return this._ctx;
    }

    _tone(ctx, out, {freq, type = 'sine', at = 0, dur = 0.2, vol = 0.3, attack = 0.008, slideTo = null}) {
        const t0 = ctx.currentTime + at;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, t0);
        if (slideTo != null) {
            osc.frequency.exponentialRampToValueAtTime(Math.max(1, slideTo), t0 + dur);
        }
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t0 + attack);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        osc.connect(gain);
        gain.connect(out);
        osc.start(t0);
        osc.stop(t0 + dur + 0.05);
    }

    _noise(ctx, out, {at = 0, dur = 0.06, vol = 0.3, type = 'bandpass', freq = 2000, q = 1, sweepTo = null}) {
        const t0 = ctx.currentTime + at;
        const src = ctx.createBufferSource();
        src.buffer = this._getNoiseBuffer(ctx);
        const filter = ctx.createBiquadFilter();
        filter.type = type;
        filter.Q.value = q;
        filter.frequency.setValueAtTime(freq, t0);
        if (sweepTo != null) {
            filter.frequency.exponentialRampToValueAtTime(Math.max(1, sweepTo), t0 + dur);
        }
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(Math.max(0.0002, vol), t0);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        src.connect(filter);
        filter.connect(gain);
        gain.connect(out);
        src.start(t0);
        src.stop(t0 + dur + 0.05);
    }

    // The wooden "thock" every tile action is built from: a tile landing on a
    // wooden board = a soft broadband contact transient + a low woody body
    // with a fast downward pitch settle + a mid "knock" partial.
    _woodThock(ctx, out, {at = 0, vol = 1} = {}) {
        const detune = 0.94 + Math.random() * 0.12;
        this._noise(ctx, out, {at, dur: 0.018, vol: 0.16 * vol, freq: 1700 * detune, q: 0.8});
        this._tone(ctx, out, {at, freq: 200 * detune, slideTo: 150 * detune, dur: 0.09, vol: 0.4 * vol, attack: 0.002});
        this._tone(ctx, out, {at, freq: 410 * detune, type: 'triangle', dur: 0.045, vol: 0.1 * vol});
    }

    _getNoiseBuffer(ctx) {
        if (this._noiseBuffer) return this._noiseBuffer;
        const length = Math.floor(ctx.sampleRate * 1); // one second, reused
        const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
        this._noiseBuffer = buffer;
        return buffer;
    }
}

// Single app-wide engine. Constructed at import time; it touches no Web Audio
// until the first play() after a user gesture has been possible.
const soundEngine = new SoundEngine();

export {SoundEngine, SOUND_NAMES, soundEngine};