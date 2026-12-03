import {useState, useEffect, useRef} from "react";
import {serverNow} from "../serverClock";

// `now` defaults to the server-aligned clock (see serverClock.js): turn deadlines
// are produced on the server, so comparing them with a skewed browser clock made
// timers show less/extra time (and end turns early).
export function useTurnTimer({timerExpireAt, timePerTurn, onTimeout, isActivePlayer, now = serverNow}) {
    const [timeLeft, setTimeLeft] = useState(() =>
        timerExpireAt ? timerExpireAt - now() : timePerTurn
    );
    const intervalRef = useRef(null);
    const timeoutCalled = useRef(false);

    useEffect(() => {
            if (!timerExpireAt) return;
            const tick = () => {
                const remaining = timerExpireAt - now();
                const clamped = Math.max(0, Math.round(remaining));
                setTimeLeft(clamped);

                if (isActivePlayer && clamped <= 0 && !timeoutCalled.current) {
                    timeoutCalled.current = true;
                    onTimeout();
                    clearInterval(intervalRef.current);
                }
            };

            tick(); // run immediately
            intervalRef.current = setInterval(tick, 400);

            return () => {
                clearInterval(intervalRef.current);
                timeoutCalled.current = false;
            };
        }, [timerExpireAt, timePerTurn, onTimeout, isActivePlayer, now]
    );

    return timeLeft;
}
