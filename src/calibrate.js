// Finds out how late sound reaches the player: they tap along to clicks, and the usual difference is the delay.
import { SongClock } from './clock.js';
import { watchControllers } from './input.js';
import { toWav } from './wav.js';

const RATE = 8000;
const SECONDS = 16;
const PRACTICE = 2; // taps before the player has found the beat
const TAPS = 10;

// One click every second. Closer together, a long wireless delay could be taken for an early tap.
function clickTrack() {
    const samples = new Float32Array(SECONDS * RATE);
    for (let click = 1; click < SECONDS; click++) {
        for (let i = 0; i < 400; i++) samples[click * RATE + i] = 0.8 * Math.exp(-i / 80) * Math.sin(i * 0.8);
    }
    return toWav(samples, RATE);
}

// The middle difference in seconds, or null if the taps are too uneven to trust.
export function usualDelay(taps) {
    const delays = taps.map(time => (time + 0.3) % 1 - 0.3).sort((a, b) => a - b);
    const uneven = delays.at(-2) - delays[1] > 0.2;
    return uneven ? null : delays[delays.length >> 1];
}

// Resolves with seconds, null for too few or uneven taps, or undefined when cancelled.
export function measureDelay() {
    const [dialog, progress, cancel] = ['calibration', 'calibration-progress', 'calibration-cancel'].map(id => document.getElementById(id));
    const audio = new Audio(URL.createObjectURL(clickTrack()));
    const clock = new SongClock({ audio });
    const controllers = watchControllers();
    const listening = new AbortController();
    const taps = [];
    const on = (target, type, handler) => target.addEventListener(type, handler, { signal: listening.signal });

    const tap = moment => {
        const time = clock.at(moment);
        if (time < 0.5) return; // nothing has clicked yet
        taps.push(time);
        progress.textContent = `${taps.length} of ${TAPS}`;
        if (taps.length === TAPS) dialog.close();
    };
    const onFrame = now => {
        if (listening.signal.aborted) return;
        clock.tick(now);
        if (controllers().down.length) tap(performance.now());
        if (audio.ended) dialog.close();
        else requestAnimationFrame(onFrame);
    };

    progress.textContent = `0 of ${TAPS}`;
    dialog.showModal();
    // Starts the sound now, while still inside the click that opened this, or Safari refuses.
    onFrame(performance.now());
    return new Promise(resolve => {
        on(cancel, 'click', () => dialog.close());
        on(dialog, 'keydown', event => {
            if (event.repeat || event.target === cancel || event.key === 'Escape' || event.key === 'Tab') return;
            event.preventDefault();
            tap(event.timeStamp);
        });
        on(dialog, 'pointerdown', event => event.target !== cancel && tap(event.timeStamp));
        // Screen readers and voice control click without touching anything.
        on(document.getElementById('calibration-tap'), 'click', event => event.detail === 0 && tap(event.timeStamp));
        on(dialog, 'close', () => {
            listening.abort();
            clock.pause();
            URL.revokeObjectURL(audio.src);
            if (taps.length === TAPS) resolve(usualDelay(taps.slice(PRACTICE)));
            else resolve(audio.ended ? null : undefined);
        });
    });
}
