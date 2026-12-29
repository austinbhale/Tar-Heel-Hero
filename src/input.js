// Turns keys, touches, clicks and controller buttons into lanes going down and up.

export const START = 9;
const ZOOM = { ArrowUp: -0.1, ArrowDown: 0.1 };

// Keys that type something, plus the ones assistive switches usually send. Tab, F5, Shift and friends keep their own jobs.
export const isPlayKey = ({ key, ctrlKey, altKey, metaKey }) =>
    !ctrlKey && !altKey && !metaKey && (key.length === 1 || key === 'Enter' || key.startsWith('Arrow'));

const NAMES = { ' ': 'Space', enter: 'Enter', arrowleft: '←', arrowright: '→', arrowup: '↑', arrowdown: '↓' };
export const keyName = key => NAMES[key] ?? key.toUpperCase();

// Someone still holding a key when the screen changes does not mean to press what is there now.
export function ignoreHeldKey(event) {
    const { key, repeat, target } = event;
    if (repeat && (key === 'Enter' || (key === ' ' && target.closest?.('button')))) event.preventDefault();
}

// Controllers send no events, so call the returned function every frame. It lists buttons as 'controller:button'.
export function watchControllers() {
    const read = () => new Set([...navigator.getGamepads?.() ?? []].flatMap(pad =>
        [...pad?.buttons ?? []].flatMap(({ pressed }, button) => (pressed ? [`${pad.index}:${button}`] : []))));
    let before = read();
    return () => {
        const now = read();
        const down = [...now].filter(id => !before.has(id));
        const up = [...before].filter(id => !now.has(id));
        before = now;
        return { down, up };
    };
}

export const buttonOf = id => Number(id.split(':')[1]);

// Changes a choice, a list or a slider by one step. Returns whether there was something to change.
function turn(control, by) {
    if (control.type === 'radio') {
        const choices = [...control.form.elements[control.name]];
        const next = choices.at((choices.indexOf(control) + by) % choices.length);
        next.focus();
        next.click();
        return true;
    }
    if (control.options) control.selectedIndex = Math.max(0, Math.min(control.options.length - 1, control.selectedIndex + by));
    else if (control.type === 'range' && control.step !== 'any') control.stepUp(by);
    else return false;
    return control.dispatchEvent(new Event('change', { bubbles: true }));
}

// A controller on a page: up and down go to another control, left and right change it, and the other buttons press it.
export function steer(page, button) {
    const here = document.activeElement;
    const by = { 12: -1, 13: 1, 14: -1, 15: 1 }[button];
    if (!by) return here.click();
    if (button >= 14 && turn(here, by)) return;
    const controls = [...page.querySelectorAll('a, button, input, select, summary')].filter(control =>
        !control.disabled && control.checkVisibility() && (control.type !== 'radio' || control.checked));
    controls.at((controls.indexOf(here) + by) % controls.length).focus();
}

// The lane of a key, or -1. Russian, Greek and similar keyboards type other letters, so fall back to where the key is.
export function laneOf({ key, code }, keys, lanes) {
    const typed = keys.indexOf(key.toLowerCase());
    const lane = typed < 0 ? keys.indexOf(code.slice(3).toLowerCase()) : typed;
    return lane < lanes ? lane : -1;
}

// With one lane, any key, tap or button counts. onDown and onUp get the lane and the moment it happened.
// onDown also hears whether it was a key.
export function listenForLanes({ lanes, keys, buttons, stage, onDown, onUp, onPause }) {
    const held = new Map();
    const stop = new AbortController();
    const on = (target, type, handler) => target.addEventListener(type, handler, { signal: stop.signal, passive: false });
    const controllers = watchControllers();

    const press = (source, lane, moment, byKey = false) => {
        if (lane < 0 || lane >= lanes || held.has(source)) return;
        held.set(source, lane);
        onDown(lane, moment, byKey);
    };
    const release = (source, moment) => {
        if (!held.has(source)) return;
        const lane = held.get(source);
        held.delete(source);
        if (![...held.values()].includes(lane)) onUp(lane, moment);
    };
    const letGo = () => [...held.keys()].forEach(source => release(source, performance.now()));

    on(window, 'keydown', event => {
        const { key, repeat } = event;
        if (key === 'Escape' && !repeat) onPause();
        const onButton = event.target.closest?.('button, a') && (key === 'Enter' || key === ' ');
        if (!isPlayKey(event) || onButton) return;
        const lane = lanes === 1 ? 0 : laneOf(event, keys, lanes);
        const zoom = stage.zoomBy && ZOOM[key];
        if (lane < 0 && !zoom) return;
        event.preventDefault();
        if (lane < 0) stage.zoomBy(zoom);
        else if (!repeat) press(event.code || key, lane, event.timeStamp, true);
    });
    on(window, 'keyup', event => release(event.code || event.key, event.timeStamp));
    on(window, 'blur', letGo);
    on(stage.canvas, 'pointerdown', event => {
        if (event.button === 0) press(event.pointerId, lanes === 1 ? 0 : stage.laneAt(event), event.timeStamp);
    });
    // Quick taps would also select text under a magnifying glass. Styles alone do not stop Safari (webkit.org/b/296492).
    on(stage.canvas, 'touchstart', event => {
        if (stage.laneAt(event.changedTouches[0]) >= 0) event.preventDefault();
    });
    // Screen readers click without touching anything. They cannot point at a lane, so this is for one lane only.
    on(stage.canvas, 'click', event => {
        if (event.detail || lanes > 1) return;
        press('click', 0, event.timeStamp);
        release('click', event.timeStamp);
    });
    on(window, 'pointerup', event => release(event.pointerId, event.timeStamp));
    on(window, 'pointercancel', event => release(event.pointerId, event.timeStamp));

    return {
        // Returns the buttons that went down, except Start, so that menus can use them too.
        poll() {
            const moment = performance.now();
            const { down, up } = controllers();
            up.forEach(id => release(id, moment));
            for (const id of down) {
                if (buttonOf(id) === START) onPause();
                else press(id, lanes === 1 ? 0 : buttons.indexOf(buttonOf(id)), moment);
            }
            return down.map(buttonOf).filter(button => button !== START);
        },
        letGo,
        stop: () => stop.abort(),
    };
}
