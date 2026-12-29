// The practice strip on the How to Play page. It uses the game's own rules, at its slowest speed, and the player's own keys.
import { Judge, LEVELS } from './gameplay.js';
import { keyName, listenForLanes } from './input.js';
import { settings } from './settings.js';

const EASIEST = 1;
const { travel } = LEVELS[EASIEST];
const name = lane => keyName(settings.keys[lane]);
const LESSON = [
    ...[0, 1, 2, 3, 4].map(lane => ({ row: [4 + lane * 1.5, [lane]], hint: `Press ${name(lane)}, or click its oval, when the note reaches it.` })),
    { row: [13, [0, 2]], hint: `Side by side: press ${name(0)} and ${name(2)} together.` },
    { row: [16, [1], 1.5], hint: `A long tail: keep ${name(1)} down until it ends, for extra points.` },
];
const END = 18.5;

const element = id => document.getElementById(id);
const neck = element('neck');
const lanes = [...neck.querySelectorAll('.lane')];
const ovals = [...document.querySelectorAll('.oval')];
const placeOf = oval => [...(oval.closest('.lane') ?? oval).parentElement.children].indexOf(oval.closest('.lane') ?? oval);
let judge;
let started;
let falling = [];

const say = word => { element('judgement').textContent = word; };
const songTime = moment => (moment - started) / 1000;
const light = (lane, on) => ovals.filter(oval => placeOf(oval) === lane).forEach(oval => oval.classList.toggle('lit', on));

for (const oval of ovals) {
    const label = document.createElement('span');
    label.textContent = name(placeOf(oval));
    label.style.fontSize = `${Math.min(1, 2.2 / label.textContent.length)}em`; // so that "Space" fits
    oval.replaceChildren(label);
}

const input = listenForLanes({
    lanes: 5, keys: settings.keys, buttons: settings.buttons, onPause: stop,
    stage: {
        canvas: document.body,
        laneAt({ target }) {
            const place = target.closest('.oval, .lane');
            return place ? placeOf(place) : -1;
        },
    },
    onDown(lane, moment) {
        light(lane, true);
        const word = { perfect: 'Perfect!', good: 'Good' }[judge?.press(lane, songTime(moment))];
        if (word) say(word);
    },
    onUp(lane, moment) {
        light(lane, false);
        judge?.release(lane, songTime(moment));
    },
});

function start() {
    stop();
    judge = new Judge(LESSON.map(({ row }) => row), EASIEST);
    falling = judge.notes.flatMap(note => note.lanes.map(lane => {
        const ball = Object.assign(document.createElement('div'), { className: 'fall', hidden: true });
        if (note.hold) ball.append(document.createElement('i'));
        lanes[lane].append(ball);
        return { note, ball };
    }));
    element('practice').textContent = 'Stop';
    element('practice').blur(); // or a lane key that is Space or Enter would stop it
    started = performance.now();
    requestAnimationFrame(onFrame);
}

function stop() {
    if (!judge) return;
    falling.forEach(({ ball }) => ball.remove());
    judge = null;
    say('');
    element('practice').textContent = 'Practice';
}

function onFrame(moment) {
    if (!judge) return;
    const time = songTime(moment);
    input.poll();
    if (judge.update(time)) say('Miss');
    const reach = neck.clientHeight - 38; // from the top to the middle of the ovals
    const place = at => Math.max(0, Math.min(1, 1 - (at - time) / travel)) * reach;
    for (const { note, ball } of falling) {
        const head = place(note.time);
        const played = note.hit && !note.holding && note.time <= time;
        ball.hidden = time < note.time - travel || time > note.time + note.hold + 0.2 || played;
        ball.style.top = `${head}px`;
        if (note.hold) ball.firstChild.style.height = `${head - place(note.time + note.hold)}px`;
    }
    const next = LESSON.find(({ row: [at, , hold = 0] }) => at + hold > time);
    if (next && element('hint').textContent !== next.hint) element('hint').textContent = next.hint;
    if (time < END) return void requestAnimationFrame(onFrame);
    const { hits, notes } = judge;
    stop();
    element('hint').textContent = `You hit ${hits} of ${notes.length} notes. ${hits === notes.length ? 'You rock!' : 'Practice again, or go to the main menu to play a song.'}`;
}

element('practice').addEventListener('click', () => (judge ? stop() : start()));
// Screen readers and the Enter key click an oval without touching it.
for (const oval of neck.querySelectorAll('.oval')) {
    oval.addEventListener('click', ({ detail, timeStamp }) => {
        if (detail) return;
        const lane = placeOf(oval);
        light(lane, true);
        judge?.press(lane, songTime(timeStamp));
        setTimeout(light, 200, lane, false);
    });
}
