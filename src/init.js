// The menu: choosing a song and settings, then starting a game or the editor.
import { askForSong } from './add-song.js';
import { measureDelay } from './calibrate.js';
import { editSong } from './editor.js';
import { playGame, unlockSound } from './game.js';
import { topStats } from './gameplay.js';
import { START, buttonOf, ignoreHeldKey, isPlayKey, keyName, steer, watchControllers } from './input.js';
import { isOwnSong, listSongs, loadSong, saveSong } from './music-data.js';
import { loadGuitar } from './play-sound.js';
import { settings, storeSettings } from './settings.js';

const IMAGES = 'public/assets/images/';
const element = id => document.getElementById(id);
const menu = element('main-menu');
const form = element('options');
const fields = form.elements;
let songs = [];
let busy = false;

const saveSettings = () => storeSettings(Object.fromEntries(new FormData(form)));

const chosenRun = () => ({ songId: fields.song.value, lanes: Number(fields.lanes.value), rate: Number(fields.rate.value) });
const pick = list => list[Math.floor(Math.random() * list.length)];

function chosenVenue() {
    const { value } = fields.venue;
    if (value === 'plain') return null;
    return value === 'random' ? pick([...fields.venue].map(radio => radio.value).filter(url => url.startsWith(IMAGES))) : value;
}

async function showSongs() {
    songs = await listSongs();
    const choices = songs.map(({ id, title, artist }) => {
        const radio = Object.assign(document.createElement('input'), { type: 'radio', name: 'song', value: id });
        const label = document.createElement('label');
        label.append(radio, artist ? `${title} - ${artist}` : title);
        return label;
    });
    const list = element('song-list');
    list.replaceChildren(list.firstElementChild, ...choices);
    const chosen = [...list.querySelectorAll('input')].find(({ value }) => value === settings.song) ?? list.querySelector('input');
    chosen.checked = true;
    list.scrollTop = chosen.parentElement.offsetTop;
    showChoice();
}

function showChoice() {
    const song = songs.find(({ id }) => id === fields.song.value);
    const best = song && topStats(chosenRun());
    const lines = best ? ['★'.repeat(best.stars), `Score: ${best.score}`, `Accuracy: ${best.accuracy}%`, `Notes in a row: ${best.notes}`] : ['Play now for stats!'];
    element('song-stats').replaceChildren(...lines.map((text, i) =>
        Object.assign(document.createElement('p'), { textContent: text, className: best && i === 0 ? 'stars' : '' })));
    element('cover').src = song ? song.cover ?? `${IMAGES}guitar.png` : `${IMAGES}random.jpg`;
    element('edit-song').disabled = !song;
    element('offset-value').textContent = `${fields.offset.value / 1000} s`;
}

// Shows what is going on next to the Play buttons, and what went wrong if it did.
async function attempt(message, work) {
    if (busy) return;
    busy = true;
    element('message').textContent = message;
    try {
        element('message').textContent = await work() ?? '';
    } catch (error) {
        element('message').textContent = error.message;
    } finally {
        busy = false;
    }
}

const soundAndKeys = () => ({ offset: fields.offset.value / 1000, keys: settings.keys, buttons: settings.buttons });

async function play(options) {
    try {
        while (await playGame({ ...chosenRun(), venue: chosenVenue(), ...soundAndKeys(), ...options }) === 'again');
    } finally {
        menu.hidden = false;
    }
}

form.addEventListener('change', () => {
    saveSettings();
    showChoice();
});
fields.offset.addEventListener('input', showChoice);
window.addEventListener('keydown', ignoreHeldKey);

form.addEventListener('submit', event => {
    event.preventDefault();
    const guitar = event.submitter?.value === 'guitar';
    unlockSound();
    attempt('Loading…', async () => {
        const id = fields.song.value === 'random' ? pick(songs)?.id : fields.song.value;
        const [song] = await Promise.all([loadSong(id), guitar && loadGuitar()]);
        try {
            await play({ song, guitar });
        } finally {
            showChoice();
            event.submitter?.focus();
        }
    });
});

element('add-song').addEventListener('click', () => attempt('', async () => {
    const added = await askForSong();
    if (!added) return '';
    const song = { ...added.song, id: `own-${Date.now()}` };
    const kept = await saveSong(song).then(() => true, () => false);
    settings.song = song.id;
    await showSongs();
    saveSettings();
    if (!added.sure) return `${song.title} was added, but the sheet music does not seem to fit this recording, so the notes come from the recording alone.`;
    return kept ? `${song.title} was added. Press Play, or Edit notes to change it.`
        : `${song.title} was added until you close this page. This browser could not store it, so save a copy from Edit notes.`;
}));

element('edit-song').addEventListener('click', () => attempt('Loading…', async () => {
    const song = await loadSong(fields.song.value);
    const tryOut = (edited, lanes, from) => play({ song: edited, lanes, from });
    settings.song = await editSong(song, { own: isOwnSong(song.id), tryOut, lanes: fields.lanes.value, ...soundAndKeys() }) ?? 'random';
    await showSongs();
    saveSettings();
    form.querySelector('[name=song]:checked').focus();
}));

element('calibrate').addEventListener('click', () => attempt('', async () => {
    const delay = await measureDelay();
    if (delay === undefined) return '';
    if (delay === null) return 'There were too few even taps to measure. Try again, or move the slider yourself.';
    fields.offset.value = delay * 1000;
    saveSettings();
    showChoice();
    return `Sound delay set to ${fields.offset.value / 1000} seconds.`;
}));

// Key buttons: choose one, then press the key or controller button it should use. A key in use elsewhere swaps places.
const keyButtons = settings.keys.map((_, lane) => {
    const button = Object.assign(document.createElement('button'), { type: 'button' });
    button.addEventListener('click', () => changeKey(button, lane));
    return button;
});

function showKeys() {
    keyButtons.forEach((button, lane) => {
        button.textContent = `${lane + 1}: ${keyName(settings.keys[lane])}`;
        button.setAttribute('aria-label', `Key for lane ${lane + 1}: ${keyName(settings.keys[lane])}`);
        button.classList.remove('waiting');
    });
}

function changeKey(button, lane) {
    const waiting = new AbortController();
    const controllers = watchControllers();
    const stop = () => {
        waiting.abort();
        saveSettings();
        showKeys();
    };
    const use = (list, value) => {
        const other = list.indexOf(value);
        if (other >= 0) list[other] = list[lane];
        list[lane] = value;
        stop();
    };
    button.focus(); // Safari does not focus a button when it is clicked
    button.textContent = 'Press a key';
    button.removeAttribute('aria-label'); // so that screen readers say this instead
    button.classList.add('waiting');
    button.addEventListener('blur', stop, { signal: waiting.signal });
    button.addEventListener('keydown', event => {
        if (event.key === 'Tab' || event.repeat) return;
        event.preventDefault();
        if (event.key === 'Escape') stop();
        else if (isPlayKey(event)) use(settings.keys, event.key.toLowerCase());
    }, { signal: waiting.signal });
    requestAnimationFrame(function look() {
        if (waiting.signal.aborted) return;
        const pressed = controllers().down.map(buttonOf).find(number => number !== START);
        if (pressed === undefined) return void requestAnimationFrame(look);
        use(settings.buttons, pressed);
        element('message').textContent = `Lane ${lane + 1} now uses controller button ${pressed + 1}.`;
    });
}

// A controller can use the menu too. The browser only shows it to the page after a first press.
window.addEventListener('gamepadconnected', () => {
    const controllers = watchControllers();
    let wasFree = false;
    if ([menu, document.body].includes(document.activeElement)) element('play-btn').focus();
    requestAnimationFrame(function look() {
        requestAnimationFrame(look);
        const pressed = controllers().down.map(buttonOf);
        const page = document.querySelector('dialog[open]') ?? menu;
        const free = !menu.hidden && page.id !== 'calibration' && !menu.querySelector('.waiting, .recording');
        // A press that has just closed something else is not meant for the menu.
        if (free && wasFree) pressed.forEach(button => steer(page, button));
        wasFree = free;
    });
}, { once: true });

for (const name of ['lanes', 'rate', 'venue', 'offset']) if (settings[name]) fields[name].value = settings[name];
element('keys').append(...keyButtons);
showKeys();
showChoice();
attempt('', showSongs);
// The page keys scroll only what has the focus, and one switch cannot get to Play by itself.
if (document.activeElement === document.body) (fields.lanes.value === '1' ? element('play-btn') : menu).focus();
