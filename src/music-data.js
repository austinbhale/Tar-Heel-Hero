// The song library: songs that come with the game, plus the player's own songs, which stay in this browser.

const FOLDER = 'public/assets/songs/';
const LANES = [1, 2, 3, 4, 5];

const isTime = value => Number.isFinite(value) && value >= 0;
const isRow = lanes => row => Array.isArray(row) && isTime(row[0]) && Array.isArray(row[1]) && row[1].length > 0
    && row[1].every(lane => Number.isInteger(lane) && lane >= 0 && lane < lanes)
    && (row[2] === undefined || (Number.isFinite(row[2]) && row[2] > 0));

// Song files can come from anyone, so check every value and copy only the known ones.
export function readChart(data) {
    const { title, artist, beats, charts } = data ?? {};
    const valid = Array.isArray(beats) && beats.every(isTime)
        && LANES.every(lanes => Array.isArray(charts?.[lanes]) && charts[lanes].every(isRow(lanes)));
    if (!valid) throw new Error('This is not a Tar Heel Hero song file.');
    const inOrder = rows => rows.map(([time, lanes, ...hold]) => [time, [...new Set(lanes)].sort(), ...hold]).sort((a, b) => a[0] - b[0]);
    return {
        title: String(title || 'Untitled'),
        artist: String(artist || ''),
        beats: [...beats].sort((a, b) => a - b),
        charts: Object.fromEntries(LANES.map(lanes => [lanes, inOrder(charts[lanes])])),
    };
}

const added = new Map();
let database;

function openDatabase() {
    database ??= new Promise((resolve, reject) => {
        const request = indexedDB.open('tar-heel-hero', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('songs', { keyPath: 'id' });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    return database;
}

async function withSongs(mode, work) {
    const transaction = (await openDatabase()).transaction('songs', mode);
    const request = work(transaction.objectStore('songs'));
    // Running out of space is only reported when the transaction ends, not when the write is accepted.
    return new Promise((resolve, reject) => {
        transaction.oncomplete = () => resolve(request.result);
        transaction.onabort = () => reject(transaction.error);
    });
}

async function download(url) {
    const response = await fetch(url).catch(() => null);
    if (!response?.ok) throw new Error(`Could not download ${url.split('/').at(-1)}. Check your connection and try again.`);
    return response;
}

let builtIn;

export async function listSongs() {
    builtIn ??= await (await download(`${FOLDER}index.json`)).json();
    try {
        for (const song of await withSongs('readonly', songs => songs.getAll())) added.set(song.id, song);
    } catch {
        // Private windows can refuse storage. Songs added now still work until the page closes.
    }
    return [...builtIn, ...added.values()];
}

export async function loadSong(id) {
    // Another tab may have saved a newer version.
    if (added.has(id)) return await withSongs('readonly', songs => songs.get(id)).catch(() => null) ?? added.get(id);
    const data = await (await download(`${FOLDER}${id}.json`)).json();
    return { ...readChart(data), id, audio: await (await download(data.audio)).blob() };
}

export const isOwnSong = id => added.has(id);

// Fails if the browser cannot keep the song, but it stays playable until the page closes.
export async function saveSong(song) {
    added.set(song.id, song);
    await withSongs('readwrite', songs => songs.put(song));
    navigator.storage?.persist?.();
}

export async function deleteSong(id) {
    added.delete(id);
    await withSongs('readwrite', songs => songs.delete(id));
}

// One file with the notes and the recording, so a song can be moved to another device.
export async function exportSong(song) {
    const audio = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(song.audio);
    });
    return new File([JSON.stringify({ ...readChart(song), audio })], `${song.title}.json`, { type: 'application/json' });
}

export async function readSongFile(file) {
    const data = await file.text().then(JSON.parse).catch(() => null);
    const chart = readChart(data);
    if (!String(data.audio).startsWith('data:')) throw new Error('This song file has no recording in it.');
    return { ...chart, audio: await (await fetch(data.audio)).blob() };
}
