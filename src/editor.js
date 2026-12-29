// The note editor: a timeline of the song where notes are clicked in, dragged, or recorded by playing along.
import { decode, RATE } from './add-song.js';
import { analyse, makeChart } from './auto-chart.js';
import { addTaps, holdNote, moveNote, moveNotes, nextStep, nextStop, rowAt, snap, toggleNote } from './chart-edits.js';
import { SongClock } from './clock.js';
import { LANE_COLORS, forgetStats } from './gameplay.js';
import { keyName, laneOf, listenForLanes } from './input.js';
import { deleteSong, exportSong, saveSong } from './music-data.js';
import { toWav } from './wav.js';

const PLAYHEAD = 0.3; // how far along the timeline the current moment is drawn
const WAVE = 70; // height of the sound wave above the lanes
const KEYS = 34; // width of the key letters at the left
const POINTS = 100; // of the sound wave, per second
const RADIUS = 11; // of a note
const GRIP = 14; // how far past its end a note can be grabbed to make it longer
const NUDGE = 0.01;
const element = id => document.getElementById(`edit-${id}`);

// The sound wave to draw. Energy shows the beats, where the peaks of a modern recording are all equally loud.
export function drawnWave(samples) {
    const energy = new Float32Array(Math.ceil(samples.length * POINTS / RATE));
    samples.forEach((value, i) => { energy[Math.floor(i * POINTS / RATE)] += value * value; });
    const most = energy.reduce((a, b) => Math.max(a, b), 0) || 1;
    return energy.map(value => (value / most) ** 0.7);
}

// Mixing the clicks into the recording keeps them exactly on their notes.
function withClicks(samples, rows) {
    const mixed = samples.slice();
    for (const [time] of rows) {
        const from = Math.round(time * RATE);
        for (let i = 0; i < 600 && from + i < mixed.length; i++) mixed[from + i] += 0.7 * Math.exp(-i / 120) * Math.sin(i * 0.5);
    }
    return mixed;
}

const clockText = time => `${Math.floor(time / 60)}:${(time % 60).toFixed(1).padStart(4, '0')}`;

// Clears a canvas, fits it to its place on the page and returns what is needed to draw on it.
function blank(canvas) {
    const { clientWidth: width, clientHeight: height } = canvas;
    const sharp = window.devicePixelRatio;
    canvas.width = width * sharp;
    canvas.height = height * sharp;
    const pen = canvas.getContext('2d');
    pen.scale(sharp, sharp);
    return { pen, width, height };
}

// Resolves with the id of the song to select in the menu, or null when it was deleted.
export async function editSong(song, { own, tryOut, lanes: difficulty, offset, keys, buttons }) {
    const samples = await decode(song.audio);
    const duration = samples.length / RATE;
    const wave = drawnWave(samples);
    const id = own ? song.id : `own-${Date.now()}`;
    const editor = document.getElementById('editor');
    const page = editor.parentElement;
    const canvas = element('timeline');
    const audio = new Audio();
    const listening = new AbortController();
    const on = (target, type, handler) => target.addEventListener(type, handler, { signal: listening.signal });
    const history = [];
    const undone = [];
    // Space and the arrows have their own jobs here, so if they are lane keys too, the usual letters take their place.
    const laneKeys = keys.some(key => [' ', 'arrowleft', 'arrowright'].includes(key)) ? [...'asdfg'] : keys;
    let candidates = song.candidates;
    let notes = { beats: song.beats, charts: song.charts, moved: 0, busy: song.busy ?? {} };
    let lanes = Number(difficulty);
    let now = 0;
    let zoom = 140; // pixels per second
    let saved = own;
    let changed = false;
    let saving;
    let clock;
    let input;
    let taps;
    let pointed; // what the mouse is over, to show what a click would do
    let drag;

    const rows = () => notes.charts[lanes];
    const step = () => Number(element('step').value);
    const snapped = time => Math.min(duration, snap(notes.beats, time, step()));
    const isTaken = (time, lane) => rowAt(rows(), time)?.[1].includes(lane);
    const say = text => { element('message').textContent = text; };
    // The editor takes the menu's place under the same header, with a way back instead of How to Play.
    const showEditor = open => {
        editor.hidden = element('close').hidden = !open;
        for (const id of ['options', 'how-to-play']) document.getElementById(id).hidden = open;
        page.scrollTop = 0;
    };
    const current = () => ({
        id, title: element('title').value.trim() || 'Untitled', artist: element('artist').value.trim(),
        beats: notes.beats, charts: notes.charts, busy: notes.busy, audio: song.audio,
        candidates: candidates?.map(note => ({ ...note, time: note.time + notes.moved })),
    });

    function change(next) {
        history.push({ notes, lanes });
        undone.length = 0;
        notes = { ...notes, ...next };
        changed = true;
        show();
    }
    const changeRows = next => change({ charts: { ...notes.charts, [lanes]: next } });

    // Undo and redo: takes the newest state from one list, keeps the present one in the other and shows the difficulty that changed.
    function restore(from, to) {
        stop();
        if (!from.length) return;
        const last = from.pop();
        to.push({ ...last, notes });
        notes = last.notes;
        changed = true;
        element('difficulty').value = last.lanes;
        showDifficulty();
    }
    const undo = () => restore(history, undone);
    const redo = () => restore(undone, history);

    function moveTo(time) {
        stop();
        now = Math.max(0, Math.min(duration, time));
        show();
    }

    function setButton(name, icon, label) {
        element(name).querySelector('use').setAttribute('href', `#i-${icon}`);
        element(name).setAttribute('aria-label', label);
    }

    function start(recording) {
        stop();
        say(recording ? 'Recording. Press the lane keys along with the music, and Escape to stop.' : '');
        const sound = !recording && element('clicks').checked ? withClicks(samples, rows()) : samples;
        audio.src = URL.createObjectURL(toWav(sound, RATE));
        clock = new SongClock({ audio, offset, from: now >= duration - 0.1 ? 0 : now });
        clock.tick(performance.now()); // starts the sound while still inside the click, as Safari requires
        if (recording) setButton('record', 'stop', 'Stop recording');
        else setButton('play', 'pause', 'Pause (Space)');
        element('record').classList.toggle('recording', recording);
        if (recording) listenForTaps();
        requestAnimationFrame(onFrame);
    }
    const playOrStop = () => (clock ? stop() : start(false));

    function listenForTaps() {
        const endTap = (lane, moment) => {
            const tap = taps.findLast(tap => tap.lane === lane);
            if (tap) tap.until ??= clock.at(moment);
        };
        taps = [];
        canvas.focus();
        input = listenForLanes({
            lanes, keys, buttons, onPause: stop,
            stage: { canvas, laneAt: ({ offsetY }) => laneAt(offsetY) },
            onDown(lane, moment) {
                endTap(lane, moment); // another key can still hold this lane
                taps.push({ lane, time: clock.at(moment) });
            },
            onUp: endTap,
        });
    }

    function stop() {
        if (!clock) return;
        input?.letGo();
        input?.stop();
        now = audio.ended ? duration : Math.max(0, Math.min(duration, clock.time)); // a sound delay keeps the clock from the end
        clock.pause();
        URL.revokeObjectURL(audio.src);
        clock = input = null;
        setButton('play', 'play', 'Play (Space)');
        setButton('record', 'record', 'Record');
        element('record').classList.remove('recording');
        const recorded = taps;
        taps = null;
        if (recorded) say(recorded.length ? `Recorded ${recorded.length} notes in place of the ones that were there. Undo brings those back.` : '');
        if (recorded?.length) changeRows(addTaps(rows(), recorded, notes.beats, step()));
        else show();
    }

    function onFrame(moment) {
        if (!clock) return;
        now = Math.max(0, clock.tick(moment));
        input?.poll();
        if (audio.ended) stop();
        else {
            draw();
            requestAnimationFrame(onFrame);
        }
    }

    // Makes this difficulty's notes again from the recording, with more or fewer of them.
    function remake(factor) {
        stop();
        candidates ??= analyse(samples, RATE).candidates;
        const busy = Math.max(0.3, Math.min(3, (notes.busy[lanes] ?? 1) * factor));
        const { made } = moveNotes({ beats: [], charts: { made: makeChart(candidates, lanes, busy) } }, notes.moved).charts;
        change({ charts: { ...notes.charts, [lanes]: made }, busy: { ...notes.busy, [lanes]: busy } });
        say(`Made ${made.length} new notes from the music for this difficulty. Undo brings the old ones back.`);
    }

    function moveAll(seconds) {
        stop();
        change({ ...moveNotes(notes, seconds), moved: notes.moved + seconds });
        say(`All notes are ${Math.round(Math.abs(notes.moved) * 1000)} ms ${notes.moved < 0 ? 'earlier' : 'later'} than before.`);
    }

    const laneHeight = () => (canvas.clientHeight - WAVE) / lanes;
    const laneAt = y => Math.max(0, Math.min(lanes - 1, Math.floor((y - WAVE) / laneHeight())));
    const timeAt = x => now + (x - canvas.clientWidth * PLAYHEAD) / zoom;

    // What is at a point of the timeline: its time, the lane if it is in one, and the note if it is on one.
    // byEdge: where dragging makes that note longer, which reaches past the note. Fingers are less exact than a mouse.
    function find({ offsetX, offsetY, pointerType }) {
        const time = timeAt(offsetX);
        if (offsetX < KEYS || offsetY < WAVE) return { time };
        const lane = laneAt(offsetY);
        const end = ([at, , hold = 0]) => at + hold;
        const away = row => Math.max(row[0] - time, time - end(row), 0) * zoom;
        const row = rows().filter(([, pressed]) => pressed.includes(lane)).reduce((best, other) => (best && away(best) <= away(other) ? best : other), null);
        const reach = RADIUS + (pointerType === 'touch' ? 8 : 0);
        if (!row || away(row) > reach + (time > row[0] ? GRIP : 0)) return { time, lane };
        return { time, lane, row, onNote: away(row) <= reach, byEdge: (time - end(row)) * zoom > (row[2] ? -8 : reach - 3) };
    }

    // Clicking a note takes it away. Clicking elsewhere in a lane adds one at the nearest step.
    function click({ time, lane, row, onNote }) {
        if (lane === undefined) return moveTo(time);
        if (onNote) changeRows(toggleNote(rows(), row[0], lane));
        else if (!isTaken(snapped(time), lane)) changeRows(toggleNote(rows(), snapped(time), lane));
    }

    // Shows the notes as they would be if the drag ended here. Dragging anything but a note moves through the song.
    function dragTo({ offsetX, offsetY }) {
        const { row, lane, byEdge, before } = drag;
        const across = Math.abs(offsetX - drag.x) < 5 ? 0 : (offsetX - drag.x) / zoom;
        if (!row) return moveTo(drag.now - across);
        const [time, , hold = 0] = row;
        const old = before.charts[lanes];
        const next = byEdge ? holdNote(old, time, snapped(time + hold + across) - time)
            : moveNote(old, time, lane, across ? snapped(time + across) : time, laneAt(offsetY));
        notes = { ...before, charts: { ...before.charts, [lanes]: next } };
        show();
    }

    function drop(kept) {
        const after = notes;
        notes = drag.before;
        drag = null;
        if (kept && after !== notes) change(after); // the whole drag is one step to undo
        else show();
    }

    function draw() {
        const { pen, width, height } = blank(canvas);
        const xOf = time => width * PLAYHEAD + (time - now) * zoom;
        const yOf = lane => WAVE + (lane + 0.5) * laneHeight();
        const [from, to] = [timeAt(0) - 1, timeAt(width) + 1];

        for (let lane = 0; lane < lanes; lane++) {
            pen.fillStyle = `${LANE_COLORS[lane]}22`;
            pen.fillRect(0, WAVE + lane * laneHeight() + 1, width, laneHeight() - 2);
        }
        pen.fillStyle = '#99badd';
        for (let i = Math.max(0, Math.floor(from * POINTS)); i < Math.min(wave.length, to * POINTS); i++) {
            pen.fillRect(xOf(i / POINTS), 20 + (WAVE - 24) / 2 * (1 - wave[i]), zoom / POINTS, (WAVE - 24) * wave[i]);
        }
        pen.font = '14px sans-serif';
        for (let time = Math.max(0, Math.ceil(from / 5) * 5); time < Math.min(to, duration); time += 5) {
            pen.fillText(clockText(time).slice(0, -2), xOf(time) + 3, 13);
        }
        pen.fillStyle = '#ffffff40';
        for (const beat of notes.beats) if (beat > from && beat < to) pen.fillRect(xOf(beat), WAVE, 1, height);

        const drawNote = (lane, time, hold, opacity = 1) => {
            pen.globalAlpha = opacity;
            pen.strokeStyle = pen.fillStyle = LANE_COLORS[lane];
            pen.lineCap = 'round';
            pen.lineWidth = 12;
            pen.beginPath();
            pen.moveTo(xOf(time), yOf(lane));
            pen.lineTo(xOf(time + hold), yOf(lane));
            pen.stroke();
            pen.beginPath();
            pen.arc(xOf(time), yOf(lane), RADIUS, 0, 2 * Math.PI);
            pen.fill();
            pen.strokeStyle = 'white';
            pen.lineWidth = 2;
            pen.stroke();
            pen.globalAlpha = 1;
        };
        for (const [time, pressed, hold = 0] of rows()) {
            if (time + hold > from && time < to) for (const lane of pressed) drawNote(lane, time, hold);
        }
        for (const { lane, time, until = clock.time } of taps ?? []) drawNote(lane, time, until - time, 0.6);

        if (pointed?.row) {
            const [time, , hold = 0] = pointed.row;
            const edge = xOf(time + hold) + RADIUS + 6;
            pen.lineWidth = pointed.byEdge ? 5 : 3;
            pen.beginPath();
            pen.moveTo(edge, yOf(pointed.lane) - 8);
            pen.lineTo(edge, yOf(pointed.lane) + 8);
            pen.stroke();
        } else if (pointed?.lane !== undefined && !isTaken(snapped(pointed.time), pointed.lane)) {
            drawNote(pointed.lane, snapped(pointed.time), 0, 0.4);
        }

        pen.fillStyle = '#120b1c';
        pen.fillRect(0, WAVE, KEYS, height);
        pen.fillStyle = 'white';
        pen.font = '20px sans-serif';
        pen.textAlign = 'center';
        pen.textBaseline = 'middle';
        for (let lane = 0; lane < lanes; lane++) pen.fillText(keyName((input ? keys : laneKeys)[lane]), KEYS / 2, yOf(lane), KEYS - 4);
        pen.fillRect(xOf(now) - 1, 0, 2, height);
        element('position').value = now;
        element('clock').textContent = `${clockText(now)} / ${clockText(duration)}`;
    }

    function drawOverview() {
        const { pen, width, height } = blank(element('overview'));
        pen.fillStyle = '#99badd';
        for (let x = 0; x < width; x++) {
            const loudest = Math.max(...wave.subarray(x / width * wave.length, (x + 1) / width * wave.length + 1));
            pen.fillRect(x, height / 2 * (1 - loudest), 1, height * loudest);
        }
    }

    // Makes the note at the playhead one step longer or shorter.
    function stretch(direction) {
        const [time, , hold = 0] = rowAt(rows(), now) ?? [];
        if (time === undefined) return;
        const next = holdNote(rows(), time, nextStep(notes.beats, time + hold, step(), direction) - time);
        if ((rowAt(next, time)[2] ?? 0) !== hold) changeRows(next);
    }

    function show() {
        const [, here = [], hold] = rowAt(rows(), now) ?? [];
        const note = here.length ? `note in lane ${here.map(lane => lane + 1).join(' and ')}${hold ? `, ${hold} seconds long` : ''}` : 'no note';
        element('status').textContent = `${clockText(now)}, ${note}`;
        element('count').textContent = `${rows().length} notes`;
        for (const [name, { length }] of [['undo', history], ['redo', undone]]) {
            if (!length && document.activeElement === element(name)) canvas.focus(); // a button that is off loses the focus
            element(name).disabled = !length;
        }
        element('position').setAttribute('aria-valuetext', `${clockText(now)} of ${clockText(duration)}`);
        draw();
    }

    function showDifficulty() {
        stop();
        lanes = Number(element('difficulty').value);
        element('keys').textContent = laneKeys.slice(0, lanes).map(keyName).join(' ');
        show();
    }

    async function save() {
        stop();
        changed = false; // before saving, so that changes made meanwhile still count
        try {
            await saveSong(current());
            saved = true;
            element('delete').hidden = false;
            say('Saved in this browser. Some browsers clear songs you have not used for a while, so save the ones you like as a file too.');
        } catch {
            changed = true;
            say('This browser could not store the song, because it is full or private. Save it as a file instead.');
        }
    }
    const startSaving = () => { saving = save().finally(() => { saving = null; }); };

    element('title').value = own ? song.title : `${song.title} (my notes)`;
    element('artist').value = song.artist;
    element('difficulty').value = lanes;
    element('position').max = duration;
    element('delete').hidden = !own;
    element('menu').open = false;
    say('');
    showEditor(true);
    drawOverview();
    showDifficulty();
    canvas.focus();

    on(element('play'), 'click', playOrStop);
    on(element('record'), 'click', () => (clock ? stop() : start(true)));
    on(element('position'), 'input', event => moveTo(Number(event.target.value)));
    on(element('fewer'), 'click', () => remake(0.8));
    on(element('more'), 'click', () => remake(1.25));
    on(element('earlier'), 'click', () => moveAll(-NUDGE));
    on(element('later'), 'click', () => moveAll(NUDGE));
    on(element('undo'), 'click', undo);
    on(element('redo'), 'click', redo);
    on(element('difficulty'), 'change', showDifficulty);
    for (const name of ['title', 'artist']) on(element(name), 'input', () => { changed = true; });

    on(canvas, 'pointerdown', event => {
        if (!event.isPrimary) return void (drag && drop(false)); // a second finger cancels what the first began
        if (event.button !== 0 || input || element('menu').open) return; // a click outside the menu only closes it
        const wasPlaying = Boolean(clock);
        stop();
        canvas.setPointerCapture(event.pointerId);
        pointed = null;
        // While the song plays, the notes move too fast to click, so a press only stops it.
        drag = { ...(wasPlaying ? { wasPlaying } : find(event)), x: event.offsetX, y: event.offsetY, now, before: notes };
    });
    on(canvas, 'pointermove', event => {
        if (clock) return;
        if (drag && !event.buttons) drop(false); // the release happened where the page could not see it
        if (drag) {
            const far = Math.hypot(event.offsetX - drag.x, event.offsetY - drag.y);
            drag.moved ||= far > (event.pointerType === 'mouse' ? 4 : 10);
            if (drag.moved) dragTo(event);
            return;
        }
        pointed = event.pointerType === 'mouse' ? find(event) : null;
        canvas.style.cursor = pointed?.byEdge ? 'ew-resize' : pointed?.row ? 'move' : pointed?.lane === undefined ? 'grab' : 'copy';
        draw();
    });
    on(canvas, 'pointerup', () => {
        if (!drag) return;
        const place = drag;
        drop(true);
        if (!place.moved && !place.wasPlaying) click(place);
    });
    on(canvas, 'pointercancel', () => drag && drop(false));
    on(canvas, 'pointerleave', () => {
        pointed = null;
        if (!clock) draw();
    });
    on(canvas, 'wheel', event => {
        event.preventDefault();
        if (!event.ctrlKey) return moveTo(now + (event.deltaX || event.deltaY) / zoom);
        zoom = Math.max(40, Math.min(500, zoom * Math.exp(-event.deltaY / 500)));
        if (!clock) draw();
    });

    on(window, 'keydown', event => {
        if (page.inert || input) return;
        const { key, target, shiftKey, repeat } = event;
        const letter = /^[a-z]$/i.test(key) ? key : event.code.slice(3); // Russian and similar keyboards type no Z
        const command = (event.ctrlKey || event.metaKey) && letter.toLowerCase();
        const typing = target.matches('input:not([type]), select');
        const lane = laneOf(event, laneKeys, lanes);
        const act = work => {
            event.preventDefault();
            work();
        };
        if (command === 's') return act(startSaving);
        if (drag) return void (key === 'Escape' && drop(false));
        if (command === 'z' && !typing) return act(shiftKey ? redo : undo);
        if (command === 'y' && !typing) return act(redo);
        if (key === 'Escape') {
            const menu = element('menu');
            if (menu.open) menu.firstElementChild.focus(); // or the focus would be lost with what is inside
            menu.open = false;
            return stop();
        }
        if (command || ![canvas, page, document.body].includes(target)) return;
        if (lane >= 0) act(() => {
            if (repeat) return;
            const time = rowAt(rows(), now)?.[0] ?? snapped(now);
            if (!clock) now = time; // so that the status tells of this note
            changeRows(toggleNote(rows(), time, lane));
        });
        else if (key === ' ') act(() => repeat || playOrStop());
        else if (key === 'ArrowLeft' || key === 'ArrowRight') act(() => {
            const direction = key === 'ArrowLeft' ? -1 : 1;
            if (shiftKey) stretch(direction);
            else moveTo(nextStop(rows(), notes.beats, now, step(), direction));
        });
        else if (key === 'Home') act(() => moveTo(0));
        else if (key === 'End') act(() => moveTo(duration));
    });
    // After a mouse click on a button or the overview, the keys belong to the timeline again. Someone using Tab stays where they are.
    on(editor, 'click', ({ detail, target }) => {
        if (detail && target.closest('button, #edit-position')) canvas.focus({ preventScroll: true });
    });
    on(window, 'pointerdown', ({ target }) => {
        if (!element('menu').contains(target)) element('menu').open = false;
    });
    on(window, 'resize', () => {
        drawOverview();
        draw();
    });
    on(window, 'beforeunload', event => (changed || saving || taps?.length) && event.preventDefault());
    on(element('save'), 'click', startSaving);
    on(element('export'), 'click', async () => {
        stop();
        const file = await exportSong(current());
        const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    });
    on(element('try'), 'click', async () => {
        stop();
        page.inert = true;
        try {
            await tryOut({ ...current(), id: undefined, audio: toWav(samples, RATE) }, lanes, now < duration - 5 ? now : 0);
        } catch (error) {
            say(error.message);
        }
        page.inert = false;
        drawOverview(); // the screen may have been turned
        show();
        element('try').focus();
    });

    return new Promise(resolve => {
        const close = answer => {
            stop();
            listening.abort();
            showEditor(false);
            // How to Play is now where Main menu was, and a double click must not open it.
            const howToPlay = document.getElementById('how-to-play');
            howToPlay.inert = true;
            setTimeout(() => { howToPlay.inert = false; }, 500);
            resolve(answer);
        };
        // The title leads to the menu as well.
        for (const link of document.querySelectorAll('.serv [href="./"]')) on(link, 'click', async event => {
            event.preventDefault();
            stop(); // keeps the notes recorded so far
            await saving;
            if (!changed || confirm('Leave without saving your changes?')) close(saved ? id : song.id);
        });
        on(element('delete'), 'click', async () => {
            if (!confirm(`Delete ${song.title} and its scores?`)) return;
            await deleteSong(id).catch(() => {});
            forgetStats(id);
            close(null);
        });
    });
}
