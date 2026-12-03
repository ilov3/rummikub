import React, {useEffect, useState} from "react";
import {stringToColor} from "../util";

const RADIUS = 34;
const STROKE = 5;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const LOW_TIME_SECONDS = 5;

// timeLeft is in milliseconds (see useTurnTimer / serverClock.serverNow).
const PlayerAvatarWithTimer = ({name, tiles, isActive, timeLeft, totalTime, showTurnTimer, isBot}) => {
    // Initialize from props (not in an effect) so the first render already shows
    // the correct ring position instead of animating from empty.
    const [dashOffset, setDashOffset] = useState(() =>
        CIRCUMFERENCE * (1 - Math.max(0, (timeLeft ?? totalTime) / totalTime))
    );
    const [strokeColor, setStrokeColor] = useState(() => {
        const percent = Math.max(0, (timeLeft ?? totalTime) / totalTime);
        const red = Math.max(0, Math.round(255 * (1 - percent)));
        return `rgb(${red}, 0, ${255 - red})`;
    });

    useEffect(() => {
        const percent = Math.max(0, timeLeft / totalTime);
        const offset = CIRCUMFERENCE * (1 - percent);
        setDashOffset(offset);

        // Change color based on remaining time
        const redIntensity = Math.max(0, 255 * (1 - percent)); // from 0 to 255
        const blueIntensity = Math.max(0, 255 * percent); // from 255 to 0
        setStrokeColor(`rgb(${redIntensity}, ${0}, ${blueIntensity})`); // smooth transition from blue to red
    }, [timeLeft, totalTime]);

    const secondsLeft = Math.max(0, Math.ceil(timeLeft / 1000));
    const showTimer = isActive && showTurnTimer;
    const lowTime = showTimer && secondsLeft <= LOW_TIME_SECONDS;

    return (
        <div className={`player ${isActive ? 'player-active' : ''}`}>
            <div className="avatar-wrap">
                {showTimer ? (
                    <svg className={`timer-ring ${lowTime ? 'timer-low' : ''}`} viewBox="0 0 84 84">
                        <circle
                            className="timer-bg"
                            r={RADIUS}
                            cx="42"
                            cy="42"
                            fill="none"
                            stroke="rgba(0, 0, 0, 0.25)"
                            strokeWidth={STROKE}
                        />
                        <circle
                            className="timer-circle"
                            r={RADIUS}
                            cx="42"
                            cy="42"
                            fill="none"
                            stroke={strokeColor} // Dynamically change the stroke color
                            strokeWidth={STROKE}
                            strokeDasharray={CIRCUMFERENCE}
                            strokeDashoffset={dashOffset}
                            strokeLinecap="round"
                        />
                    </svg>
                ) : ''}
                <div className="avatar" style={{background: stringToColor(name)}}>
                    <span className="avatar-initial">{name ? name[0].toUpperCase() : '?'}</span>
                </div>
            </div>
            <div className="player-info">
                <span className="username">{isBot ? '🤖 ' : ''}{name}</span>
                <span className="player-meta">
                    <span className="meta-tiles">{tiles} tiles</span>
                    {showTimer && (
                        <span className={`timer-num ${lowTime ? 'timer-low' : ''}`}>{secondsLeft}s</span>
                    )}
                </span>
            </div>
        </div>
    );
};

export default PlayerAvatarWithTimer;
