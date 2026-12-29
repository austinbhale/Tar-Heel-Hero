import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ignoreHeldKey, listenForLanes } from './input.js';

// A pretend page with a pretend neck. `press` and `release` type a key, `log` tells what the game heard.
function listen(t, { lanes = 3, onButton = false, touched = 0 } = {}) {
    const log = [];
    globalThis.window = Object.assign(new EventTarget(), { closest: () => onButton });
    t.after(() => delete globalThis.window);
    const stage = { canvas: new EventTarget(), laneAt: () => touched, zoomBy: () => log.push('zoom') };
    listenForLanes({
        lanes, stage, keys: ['a', 's', 'd', 'f', 'g'], buttons: [0, 1, 3, 2, 4],
        onDown: (lane, moment, byKey) => log.push(`down ${lane}${byKey ? '' : ' by hand'}`), onUp: lane => log.push(`up ${lane}`), onPause: () => log.push('pause'),
    });
    const send = type => (key, code = '', repeat = false) => {
        const event = Object.assign(new Event(type, { cancelable: true }), { key, code, repeat });
        window.dispatchEvent(event);
        return event;
    };
    return { log, press: send('keydown'), release: send('keyup'), canvas: stage.canvas };
}

test('a held key is one press, and one release when it is let go', t => {
    const { log, press, release } = listen(t);
    press('s', 'KeyS');
    press('s', 'KeyS', true);
    press('s', 'KeyS', true);
    release('s', 'KeyS');
    assert.deepEqual(log, ['down 1', 'up 1']);
});

test('the game hears whether a press came from a key', t => {
    const { log, press, canvas } = listen(t);
    press('s', 'KeyS');
    canvas.dispatchEvent(Object.assign(new Event('pointerdown'), { button: 0, pointerId: 1 }));
    assert.deepEqual(log, ['down 1', 'down 0 by hand']);
});

test('a touch on a lane only plays, but next to the lanes a page still scrolls', t => {
    const touch = ({ canvas }) => {
        const event = Object.assign(new Event('touchstart', { cancelable: true }), { changedTouches: [{}] });
        canvas.dispatchEvent(event);
        return event.defaultPrevented;
    };
    assert.equal(touch(listen(t)), true);
    assert.equal(touch(listen(t, { touched: -1 })), false);
});

test('the click of a screen reader is a whole press, but only with one lane', t => {
    const click = (canvas, detail) => canvas.dispatchEvent(Object.assign(new Event('click'), { detail }));
    const one = listen(t, { lanes: 1 });
    click(one.canvas, 1); // the end of a real click, which was heard as a touch already
    assert.deepEqual(one.log, []);
    click(one.canvas, 0);
    assert.deepEqual(one.log, ['down 0 by hand', 'up 0']);
    const three = listen(t);
    click(three.canvas, 0);
    assert.deepEqual(three.log, []);
});

test('holding Escape pauses once', t => {
    const { log, press } = listen(t);
    press('Escape', 'Escape');
    press('Escape', 'Escape', true);
    assert.deepEqual(log, ['pause']);
});

test('Enter on a button is for the button, not a note', t => {
    const { log, press } = listen(t, { lanes: 1, onButton: true });
    assert.equal(press('Enter', 'Enter').defaultPrevented, false);
    assert.deepEqual(log, []);
});

test('a key still held from the last screen presses nothing, but Space still types', () => {
    const ignored = (key, repeat, onButton) => {
        const event = Object.assign(new Event('keydown', { cancelable: true }), { key, repeat });
        Object.defineProperty(event, 'target', { value: { closest: () => onButton } });
        ignoreHeldKey(event);
        return event.defaultPrevented;
    };
    assert.equal(ignored('Enter', false, true), false);
    assert.equal(ignored('Enter', true, true), true);
    assert.equal(ignored('Enter', true, false), true);
    assert.equal(ignored(' ', true, true), true);
    assert.equal(ignored(' ', true, false), false);
});

test('with one lane any typing key counts, but Tab and Shift keep their own jobs', t => {
    const { log, press, release } = listen(t, { lanes: 1 });
    for (const key of ['Tab', 'Shift', 'F5']) press(key, key);
    for (const key of ['x', ' ', 'ArrowUp']) {
        press(key, key);
        release(key, key);
    }
    assert.deepEqual(log, ['down 0', 'up 0', 'down 0', 'up 0', 'down 0', 'up 0']);
});

test('the default keys work on a keyboard that types other letters', t => {
    const { log, press, release } = listen(t);
    press('ы', 'KeyS');
    release('ы', 'KeyS');
    press('ф', 'KeyA');
    assert.deepEqual(log, ['down 1', 'up 1', 'down 0']);
});

test('keys of lanes this difficulty does not have do nothing', t => {
    const { log, press } = listen(t, { lanes: 2 });
    press('d', 'KeyD');
    press('ArrowUp', 'ArrowUp');
    assert.deepEqual(log, ['zoom']);
});
