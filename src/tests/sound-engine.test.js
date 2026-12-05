import {SoundEngine, SOUND_NAMES} from "../rummikub/sound/soundEngine";

function fakeStorage(initial = {}) {
    const data = {...initial};
    return {
        getItem: (key) => (key in data ? data[key] : null),
        setItem: (key, value) => {
            data[key] = String(value);
        },
        _data: data,
    };
}

// The jest environment is node: no window, no AudioContext. The engine must
// import and run there without throwing — every play() is a silent no-op.
describe('SoundEngine in Node (no Web Audio)', () => {
    test('play is a silent no-op for every known sound', () => {
        const engine = new SoundEngine({storage: fakeStorage()});
        for (const name of SOUND_NAMES) {
            expect(() => engine.play(name)).not.toThrow();
            expect(() => engine.play(name, {volume: 0.5})).not.toThrow();
        }
    });

    test('the default singleton constructs and plays without a browser', () => {
        expect(() => new SoundEngine().play('place')).not.toThrow();
    });

    test('unknown sound names are ignored', () => {
        const engine = new SoundEngine({storage: fakeStorage()});
        expect(() => engine.play('definitely-not-a-sound')).not.toThrow();
    });

    test('out-of-range volumes do not throw', () => {
        const engine = new SoundEngine({storage: fakeStorage()});
        expect(() => engine.play('turn', {volume: -3})).not.toThrow();
        expect(() => engine.play('turn', {volume: 42})).not.toThrow();
    });
});

describe('SoundEngine mute persistence', () => {
    test('mute round-trips through storage', () => {
        const storage = fakeStorage();
        const engine = new SoundEngine({storage});
        expect(engine.isMuted()).toBe(false);

        engine.setMuted(true);
        expect(engine.isMuted()).toBe(true);
        expect(storage._data['rummikub.sound.muted']).toBe('1');

        // A "new session" (fresh engine, same storage) remembers the mute.
        expect(new SoundEngine({storage}).isMuted()).toBe(true);

        engine.setMuted(false);
        expect(new SoundEngine({storage}).isMuted()).toBe(false);
        expect(storage._data['rummikub.sound.muted']).toBe('0');
    });

    test('a broken storage (private mode etc.) does not break the engine', () => {
        const storage = {
            getItem: () => {
                throw new Error('denied');
            },
            setItem: () => {
                throw new Error('denied');
            },
        };
        const engine = new SoundEngine({storage});
        expect(engine.isMuted()).toBe(false);
        expect(() => engine.setMuted(true)).not.toThrow();
        expect(engine.isMuted()).toBe(true);
    });

    test('a muted engine stays a no-op', () => {
        const engine = new SoundEngine({storage: fakeStorage({'rummikub.sound.muted': '1'})});
        expect(engine.isMuted()).toBe(true);
        expect(() => engine.play('win')).not.toThrow();
    });
});

// Minimal Web Audio stub: records node creation and resume calls. sampleRate
// is small to keep the cached noise buffer cheap.
function fakeAudioContext(initialState = 'running') {
    const calls = {resumes: 0, oscillators: 0, bufferSources: 0, constructions: 0};
    const param = () => ({
        value: 0,
        setValueAtTime: () => {},
        exponentialRampToValueAtTime: () => {},
    });
    const ctx = {
        state: initialState,
        currentTime: 0,
        sampleRate: 8000,
        destination: {},
        resume: () => {
            calls.resumes++;
            ctx.state = 'running';
            return Promise.resolve();
        },
        createGain: () => ({gain: param(), connect: () => {}}),
        createOscillator: () => {
            calls.oscillators++;
            return {type: '', frequency: param(), connect: () => {}, start: () => {}, stop: () => {}};
        },
        createBiquadFilter: () => ({type: '', Q: {value: 0}, frequency: param(), connect: () => {}}),
        createBufferSource: () => {
            calls.bufferSources++;
            return {buffer: null, connect: () => {}, start: () => {}, stop: () => {}};
        },
        createBuffer: (channels, length) => ({getChannelData: () => new Float32Array(length)}),
        _calls: calls,
    };
    return ctx;
}

// Minimal window stub that captures event listeners so tests can simulate the
// user gestures the engine's autoplay unlock waits for. Once-listeners are
// removed after firing, like the real addEventListener.
function withWindow(ctx, fn) {
    const listeners = {};
    global.window = {
        AudioContext: function () {
            ctx._calls.constructions++;
            return ctx;
        },
        addEventListener: (type, listener, options) => {
            (listeners[type] = listeners[type] || []).push({listener, once: !!(options && options.once)});
        },
        // Simulate a user gesture: fire every listener registered for `type`.
        _fire: (type) => {
            const fired = (listeners[type] || []).slice();
            listeners[type] = (listeners[type] || []).filter((l) => !l.once);
            for (const {listener} of fired) listener({type});
        },
    };
    try {
        return fn();
    } finally {
        delete global.window;
    }
}

// Synthesis smoke test: every sound definition must actually run against a
// real-shaped AudioContext and create audio nodes. play() wraps synthesis in
// try/catch (a failed cue must never break the game), so a runtime synthesis
// bug would be SILENT in production — these tests call the definitions
// directly too, so such a bug fails the suite instead of muting a cue.
describe('SoundEngine synthesis (fake Web Audio)', () => {
    test('every sound plays through play() without throwing and creates nodes', () => {
        for (const name of SOUND_NAMES) {
            const ctx = fakeAudioContext('running');
            withWindow(ctx, () => {
                const engine = new SoundEngine({storage: fakeStorage()});
                global.window._fire('pointerdown'); // unlock, like a real first click
                expect(() => engine.play(name)).not.toThrow();
                expect(() => engine.play(name, {volume: 0.5})).not.toThrow();
            });
            expect(ctx._calls.oscillators + ctx._calls.bufferSources).toBeGreaterThan(0);
        }
    });

    test('every sound definition runs without throwing (bypasses play() catch)', () => {
        for (const name of SOUND_NAMES) {
            const ctx = fakeAudioContext('running');
            withWindow(ctx, () => {
                const engine = new SoundEngine({storage: fakeStorage()});
                const out = ctx.createGain();
                expect(() => engine._sounds[name].call(engine, ctx, out)).not.toThrow();
            });
        }
    });

    test('the woody cues create the expected transient + body nodes', () => {
        // place = _woodThock: 1 noise burst + 2 tones (body + knock partial).
        const ctx = fakeAudioContext('running');
        withWindow(ctx, () => {
            const engine = new SoundEngine({storage: fakeStorage()});
            global.window._fire('pointerdown');
            engine.play('place');
            expect(ctx._calls.bufferSources).toBe(1);
            expect(ctx._calls.oscillators).toBe(2);
        });
        // pick and move are single-transient ticks: 1 noise + 1 tone each.
        for (const name of ['pick', 'move']) {
            const c = fakeAudioContext('running');
            withWindow(c, () => {
                const engine = new SoundEngine({storage: fakeStorage()});
                global.window._fire('pointerdown');
                engine.play(name);
                expect(c._calls.bufferSources).toBe(1);
                expect(c._calls.oscillators).toBe(1);
            });
        }
    });
});

describe('SoundEngine.playAfterGesture', () => {
    test('is a safe no-op without Web Audio (Node)', () => {
        const engine = new SoundEngine({storage: fakeStorage()});
        expect(() => engine.playAfterGesture('place')).not.toThrow();
    });

    test('respects mute and ignores unknown names', () => {
        const ctx = fakeAudioContext();
        withWindow(ctx, () => {
            const muted = new SoundEngine({storage: fakeStorage({'rummikub.sound.muted': '1'})});
            muted.playAfterGesture('place');
            const engine = new SoundEngine({storage: fakeStorage()});
            engine.playAfterGesture('definitely-not-a-sound');
            expect(ctx._calls.oscillators + ctx._calls.bufferSources).toBe(0);
            expect(ctx._calls.resumes).toBe(0);
        });
    });

    test('plays immediately on a running context (after the unlock gesture)', () => {
        const ctx = fakeAudioContext('running');
        withWindow(ctx, () => {
            const engine = new SoundEngine({storage: fakeStorage()});
            global.window._fire('pointerdown'); // unlock creates the context inside the gesture
            expect(ctx._calls.constructions).toBe(1);
            expect(ctx._calls.resumes).toBe(0); // already running — nothing to resume
            engine.playAfterGesture('place');
            expect(ctx._calls.oscillators + ctx._calls.bufferSources).toBeGreaterThan(0);
        });
    });

    test('unlocks a suspended context on the first gesture, then plays', () => {
        const ctx = fakeAudioContext('suspended');
        withWindow(ctx, () => {
            const engine = new SoundEngine({storage: fakeStorage()});
            global.window._fire('pointerdown');
            expect(ctx._calls.constructions).toBe(1);
            expect(ctx._calls.resumes).toBe(1); // unlock resumed inside the gesture
            expect(ctx.state).toBe('running');
            engine.play('place');
            expect(ctx._calls.oscillators + ctx._calls.bufferSources).toBeGreaterThan(0);
        });
    });

    test('resumes a context that got suspended mid-session, then plays', async () => {
        const ctx = fakeAudioContext('running');
        await withWindow(ctx, async () => {
            const engine = new SoundEngine({storage: fakeStorage()});
            global.window._fire('pointerdown'); // unlock: created + running
            ctx.state = 'suspended';            // e.g. a browser audio interruption
            engine.playAfterGesture('place');
            // resume() resolves on a microtask; the .then(play) lands right after.
            await Promise.resolve();
            await Promise.resolve();
            expect(ctx.state).toBe('running');
            expect(ctx._calls.resumes).toBe(1);
            expect(ctx._calls.oscillators + ctx._calls.bufferSources).toBeGreaterThan(0);
        });
    });
});

describe('SoundEngine autoplay policy', () => {
    test('never creates the AudioContext before a user gesture (no console warning)', () => {
        const ctx = fakeAudioContext('running');
        withWindow(ctx, () => {
            const engine = new SoundEngine({storage: fakeStorage()});
            // Pre-gesture cues (turn tap, an opponent's move) are dropped
            // silently — creating the context now would be blocked by the
            // browser and log an autoplay warning.
            engine.play('turn');
            engine.playAfterGesture('place');
            expect(ctx._calls.constructions).toBe(0);
            expect(ctx._calls.resumes).toBe(0);
            expect(ctx._calls.oscillators + ctx._calls.bufferSources).toBe(0);
        });
    });

    test('creates the context exactly once, on the first gesture', () => {
        const ctx = fakeAudioContext('running');
        withWindow(ctx, () => {
            const engine = new SoundEngine({storage: fakeStorage()});
            global.window._fire('pointerdown');
            global.window._fire('keydown');     // second gesture: unlock is a no-op
            global.window._fire('pointerdown');
            engine.play('place');
            expect(ctx._calls.constructions).toBe(1);
        });
    });
});