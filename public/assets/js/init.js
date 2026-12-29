// The menu: choosing a song and settings, then starting a game or the editor.
import { askForSong } from './modules/add-song.js';
import { measureDelay } from './modules/calibrate.js';
import { editSong } from './modules/editor.js';
import { playGame, unlockSound } from './modules/game.js';
import { topStats } from './modules/gameplay.js';
import { START, buttonOf, ignoreHeldKey, isPlayKey, keyName, watchControllers } from './modules/input.js';
import { isOwnSong, listSongs, loadSong, saveSong } from './modules/music-data.js';
import { loadGuitar } from './modules/play-sound.js';
import { settings, storeSettings } from './modules/settings.js';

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
    while (await playGame({ ...chosenRun(), venue: chosenVenue(), ...soundAndKeys(), ...options }) === 'again');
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
        menu.hidden = true;
        try {
            await play({ song, guitar });
        } finally {
            menu.hidden = false;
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
    if (!added.sure) return `${song.title} was added, but the sheet music may not fit this recording. Check it with Edit notes.`;
    return kept ? `${song.title} was added. Press Play, or Edit notes to change it.`
        : `${song.title} was added until you close this page. This browser could not store it, so save a copy from Edit notes.`;
}));

element('edit-song').addEventListener('click', () => attempt('Loading…', async () => {
    const song = await loadSong(fields.song.value);
    menu.hidden = true;
    try {
        const tryOut = (edited, lanes, from) => play({ song: edited, lanes, from });
        settings.song = await editSong(song, { own: isOwnSong(song.id), tryOut, lanes: fields.lanes.value, ...soundAndKeys() }) ?? 'random';
    } finally {
        menu.hidden = false;
        await showSongs();
        saveSettings();
        form.querySelector('[name=song]:checked').focus();
    }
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

for (const name of ['lanes', 'rate', 'venue', 'offset']) if (settings[name]) fields[name].value = settings[name];
element('keys').append(...keyButtons);
showKeys();
showChoice();
attempt('', showSongs);
