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

// The lane of a key, or -1. Russian, Greek and similar keyboards type other letters, so fall back to where the key is.
export function laneOf({ key, code }, keys, lanes) {
    const typed = keys.indexOf(key.toLowerCase());
    const lane = typed < 0 ? keys.indexOf(code.slice(3).toLowerCase()) : typed;
    return lane < lanes ? lane : -1;
}

// With one lane, any key, tap or button counts. onDown and onUp get the lane and the moment it happened.
export function listenForLanes({ lanes, keys, buttons, stage, onDown, onUp, onPause }) {
    const held = new Map();
    const stop = new AbortController();
    const on = (target, type, handler) => target.addEventListener(type, handler, { signal: stop.signal });
    const controllers = watchControllers();

    const press = (source, lane, moment) => {
        if (lane < 0 || lane >= lanes || held.has(source)) return;
        held.set(source, lane);
        onDown(lane, moment);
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
        else if (!repeat) press(event.code || key, lane, event.timeStamp);
    });
    on(window, 'keyup', event => release(event.code || event.key, event.timeStamp));
    on(window, 'blur', letGo);
    on(stage.canvas, 'pointerdown', event => {
        if (event.button === 0) press(event.pointerId, lanes === 1 ? 0 : stage.laneAt(event), event.timeStamp);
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
