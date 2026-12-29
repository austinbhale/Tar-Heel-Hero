import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { parseHTML } from 'linkedom';

// The real stage needs a graphics card.
const stage = `export class Stage {
    canvas = document.createElement('canvas'); venueShown = Promise.resolve();
    showLabels() {} light() {} draw() {} dispose() { this.canvas.remove(); }
}`;
const resolve = (name, context, next) => (
    name === './stage.js' ? { url: `data:text/javascript,${encodeURIComponent(stage)}`, shortCircuit: true } : next(name, context));
registerHooks({ resolve });

const LEAD_IN = 3.2;
let now = 0; // milliseconds
let nextFrame;
const sound = Object.assign(new EventTarget(), {
    currentTime: 0, paused: true,
    load() { this.onloadedmetadata?.(); },
    async play() { this.paused = false; },
    pause() { this.paused = true; },
    removeAttribute() {},
});
globalThis.Audio = function () { return sound; };
const { playGame } = await import('./game.js');

// Opens the page and starts a song of four seconds with these notes. `wait` lets time pass, `press` hits a key.
async function start(t, notes) {
    const { document } = parseHTML(await readFile('index.html', 'utf8'));
    const saved = {};
    const fakes = {
        document, window: Object.assign(new EventTarget(), { closest: () => null }), matchMedia: () => ({ matches: true }),
        requestAnimationFrame: callback => { nextFrame = callback; }, cancelAnimationFrame() { nextFrame = undefined; },
        localStorage: { getItem: () => null, setItem: (key, value) => { saved[key] = JSON.parse(value); } },
    };
    Object.assign(globalThis, fakes);
    t.after(() => Object.keys(fakes).forEach(name => delete globalThis[name]));
    t.mock.method(performance, 'now', () => now);
    t.mock.method(globalThis, 'setTimeout', () => {});
    sound.ended = false;
    const left = playGame({
        song: { id: 'test', audio: new Blob(), beats: [0, 1, 2, 3], charts: { 3: notes } },
        lanes: 3, rate: 1, offset: 0, keys: [...'asdfg'], buttons: [0, 1, 3, 2, 4],
    });
    while (!nextFrame) await new Promise(setImmediate);
    const wait = seconds => {
        for (const end = now + seconds * 1000; now < end;) {
            now += 10;
            if (!sound.paused) sound.currentTime += 0.01;
            sound.ended = sound.currentTime >= 4;
            nextFrame(now);
        }
    };
    const press = key => ['keydown', 'keyup'].forEach(type => window.dispatchEvent(
        Object.defineProperty(Object.assign(new Event(type), { key, code: '' }), 'timeStamp', { value: now })));
    const element = id => document.getElementById(id);
    return {
        left, saved, wait, press,
        text: id => element(id).textContent, click: id => element(id).click(), isShown: id => !element(id).hidden,
    };
}

test('hitting every note leads to the results with 100%', async t => {
    const { left, saved, wait, press, text, click, isShown } = await start(t, [[1, [0]], [2, [1]], [3, [2]]]);
    wait(LEAD_IN + 1);
    for (const key of 'asd') {
        press(key);
        assert.equal(text('judgement'), 'Perfect!');
        wait(1);
    }
    wait(0.1);
    assert.ok(isShown('end-screen'));
    assert.equal(text('accuracy'), '100%');
    assert.equal(saved['stats:test:3:1'].notes, 3);
    click('again');
    assert.equal(await left, 'again');
});

test('a pause stops the song, Resume counts down, and leaving clears the screen', async t => {
    const { left, wait, text, click, isShown } = await start(t, [[1, [0]], [3, [1]]]);
    wait(LEAD_IN + 1.5);
    assert.equal(text('judgement'), 'Miss');
    click('pause');
    const { currentTime } = sound;
    wait(5);
    assert.deepEqual([text('countdown'), text('pause'), sound.currentTime], ['Paused', 'Resume', currentTime]);
    click('pause');
    wait(0.5);
    assert.equal(text('countdown'), '3');
    wait(3);
    assert.ok(sound.currentTime > currentTime);
    click('pause');
    click('quit');
    assert.equal(await left, 'menu');
    assert.deepEqual([text('countdown'), text('pause'), isShown('features')], ['', 'Pause', false]);
});
