// One play-through: keeps the clock, the rules, the stage and the screen together.
import { SongClock } from './clock.js';
import { Judge, LEVELS, saveStats } from './gameplay.js';
import { keyName, listenForLanes } from './input.js';
import { playTone, stopTone } from './play-sound.js';

const LEAD_IN = 3.2;
const COUNT_IN = 3;
const IDLE = 10; // seconds of missed notes after which 1-Column Mode pauses: one switch cannot reach Pause
const DIRECTIONS = [12, 13, 14, 15]; // controller buttons
const WORDS = { perfect: 'Perfect!', good: 'Good' };

const element = id => document.getElementById(id);
const audio = new Audio();

// Safari only plays sound from an element that was used inside a click, so call this before downloading anything.
export const unlockSound = () => audio.load();

function prepareSound(recording, rate) {
    return new Promise((resolve, reject) => {
        audio.onloadedmetadata = resolve;
        audio.onerror = () => reject(new Error('This browser cannot play this recording.'));
        audio.src = URL.createObjectURL(recording);
        audio.defaultPlaybackRate = audio.playbackRate = rate;
        audio.load();
    });
}

// Resolves with 'again' or 'menu' when the player leaves. from: the second of the song to start at.
export async function playGame({ song, lanes, venue, guitar, rate, offset, keys, buttons, from = 0 }) {
    if (!guitar) await prepareSound(song.audio, rate);
    const judge = new Judge(song.charts[lanes].filter(([time]) => time >= from), lanes);
    const labels = lanes === 1 ? ['Any'] : keys.map(keyName);
    // Its own file, so that the menu does not wait for three.js. Firefox only downloads it again after a reload.
    const { Stage } = await import('./stage.js').catch(() => {
        throw new Error('Could not download the game. Check your connection, reload the page and try again.');
    });
    const stage = new Stage({ lanes, travel: LEVELS[lanes].travel, labels, venue });
    await Promise.race([stage.venueShown, new Promise(resolve => setTimeout(resolve, 1000))]); // or the game would begin in the dark
    const clock = new SongClock({ audio: guitar ? null : audio, rate, offset: guitar ? 0 : offset, from: from - LEAD_IN, onBlocked: togglePause });
    const lastNote = judge.notes.reduce((last, { time, hold }) => Math.max(last, time + hold), 0);
    const listening = new AbortController();
    let state = 'playing';
    let countingSince;
    let wordUntil = 0;
    let shownScore;
    let missingSince; // when the first note after the last press was missed
    let frame;

    const say = word => {
        element('judgement').textContent = word;
        wordUntil = performance.now() + 600;
    };

    function showScore() {
        const changed = `${judge.score} ${judge.streak}`;
        if (changed === shownScore) return;
        shownScore = changed;
        element('score').textContent = judge.score;
        element('notes-in-row').textContent = judge.streak;
        element('multiplier').textContent = `${judge.multiplier}x`;
        element('meter').dataset.multiplier = judge.multiplier;
        element('filler').style.height = `${Math.max(0, 100 - judge.streak * 3.33)}%`;
    }

    const input = listenForLanes({
        lanes, keys, buttons, stage,
        onDown(lane, moment) {
            // One switch cannot move to Resume or Play Again, so any press there chooses it.
            if (state !== 'playing' && lanes === 1) document.activeElement.click();
            if (state !== 'playing') return;
            stage.light(lane, true);
            if (guitar) playTone(lane);
            missingSince = undefined;
            const result = judge.press(lane, clock.at(moment));
            if (WORDS[result]) say(WORDS[result]);
        },
        onUp(lane, moment) {
            stage.light(lane, false);
            if (guitar) stopTone(lane);
            if (state === 'playing') judge.release(lane, clock.at(moment));
        },
        onPause: togglePause,
    });

    function togglePause() {
        if (state === 'over') return;
        const pausing = state !== 'paused';
        if (pausing) {
            input.letGo();
            clock.pause();
        } else if (!guitar && !audio.ended) {
            // If the browser had blocked the sound, this click is what allows it.
            audio.play().catch(() => {});
            audio.pause();
        }
        state = pausing ? 'paused' : 'counting';
        countingSince = performance.now();
        element('countdown').textContent = '';
        element('pause').textContent = pausing ? 'Resume' : 'Pause';
        element('quit').hidden = !pausing;
        (pausing ? element('pause') : stage.canvas).focus();
    }

    function countIn(now) {
        const left = COUNT_IN - Math.max(0, Math.floor((now - countingSince) / 1000));
        element('countdown').textContent = left > 0 ? left : '';
        if (left > 0) return;
        state = 'playing';
        missingSince = undefined;
    }

    function finish() {
        state = 'over';
        input.letGo();
        const stats = judge.stats();
        if (song.id) saveStats({ songId: song.id, lanes, rate }, stats);
        element('star').textContent = '★'.repeat(stats.stars);
        element('final-score').textContent = stats.score;
        element('accuracy').textContent = `${stats.accuracy}%`;
        element('highest-notes').textContent = stats.notes;
        element('end-screen').hidden = false;
        element('pause').hidden = true;
        // A moment later, so that a press meant for the last note does not start a new game.
        setTimeout(() => element('again').focus(), 1500);
    }

    // On the pause and end screens, a controller's direction buttons go to the other button and the rest choose it.
    function useController(button) {
        const focused = document.activeElement;
        if (!DIRECTIONS.includes(button)) return focused.click();
        const [first, second] = (state === 'over' ? ['again', 'return'] : ['pause', 'quit']).map(element);
        if (focused === first) second.focus();
        else if (focused === second) first.focus();
    }

    function onFrame(now) {
        frame = requestAnimationFrame(onFrame);
        const waiting = state === 'paused' || state === 'over';
        const [button] = input.poll();
        if (waiting && lanes > 1 && button !== undefined) useController(button);
        if (state === 'counting') countIn(now);
        if (state === 'playing') {
            const time = clock.tick(now);
            const missed = judge.update(time);
            if (missed) {
                say('Miss');
                missingSince ??= time;
            }
            if (missed && lanes === 1 && time - missingSince > IDLE) togglePause();
            const soundOver = guitar ? time > lastNote + 2 : audio.ended;
            if (soundOver && judge.next === judge.notes.length) finish();
        }
        if (now > wordUntil) element('judgement').textContent = '';
        showScore();
        stage.draw(clock.time, judge.notes, song.beats);
    }

    document.body.prepend(stage.canvas); // first, so that the score and buttons stay on top
    element('main-menu').hidden = true; // not before the stage is ready, or the screen would be empty for a moment
    element('features').hidden = false;
    element('pause').hidden = false;
    stage.canvas.focus();
    frame = requestAnimationFrame(onFrame);

    const answer = await new Promise(resolve => {
        const on = (target, type, handler) => target.addEventListener(type, handler, { signal: listening.signal });
        on(element('pause'), 'click', togglePause);
        on(element('quit'), 'click', () => resolve('menu'));
        on(element('return'), 'click', () => resolve('menu'));
        on(element('again'), 'click', () => resolve('again'));
        on(document, 'visibilitychange', () => {
            if (document.hidden && (state === 'playing' || state === 'counting')) togglePause();
        });
        // A switch that clicks cannot move to Play Again either, and the results cover the canvas.
        on(element('end-screen'), 'pointerdown', ({ button, target }) => {
            if (lanes === 1 && button === 0 && !target.closest('button')) document.activeElement.click();
        });
        // Media keys and unplugged headphones can stop the sound too, and media keys can start it again.
        on(audio, 'pause', () => {
            if (state === 'playing' && !audio.ended) togglePause();
        });
        on(audio, 'play', () => {
            if (state === 'playing' || audio.paused) return;
            if (state === 'paused') togglePause();
            audio.pause();
        });
    });

    cancelAnimationFrame(frame);
    listening.abort();
    input.letGo();
    input.stop();
    clock.pause();
    stage.dispose();
    URL.revokeObjectURL(audio.src);
    audio.removeAttribute('src');
    audio.load(); // forgets the recording, or a media key could play it in the menu
    element('pause').textContent = 'Pause';
    for (const id of ['features', 'end-screen', 'quit']) element(id).hidden = true;
    return answer;
}
