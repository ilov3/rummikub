import React, {useState} from "react";
import {soundEngine} from "../sound/soundEngine";

// Mute/unmute toggle for the SFX set (rendered in the sidebar). The mute state
// lives in the sound engine singleton and persists in localStorage, so this is
// pure presentation plus one confirmation cue when unmuting.
const SoundToggle = function () {
    const [muted, setMuted] = useState(() => soundEngine.isMuted());

    function toggle() {
        const next = !muted;
        soundEngine.setMuted(next);
        setMuted(next);
        if (!next) {
            // Audible confirmation that sound is back on. playAfterGesture
            // resumes a suspended context first, so the click is never silent
            // on engines that create suspended contexts (Safari/Firefox).
            soundEngine.playAfterGesture('place', {volume: 0.5});
        }
    }

    return (
        <button
            type="button"
            className={'sound-toggle' + (muted ? ' is-muted' : '')}
            title={muted ? 'Unmute sounds' : 'Mute sounds'}
            aria-label={muted ? 'Unmute sounds' : 'Mute sounds'}
            aria-pressed={muted}
            onClick={toggle}
        >
            {muted ? '🔇' : '🔊'}
        </button>
    );
};

export default SoundToggle;