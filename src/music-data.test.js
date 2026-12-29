import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { exportSong, listSongs, readChart, readSongFile } from './music-data.js';

const root = new URL('../', import.meta.url);
const chart = charts => ({ title: 'T', artist: 'A', beats: [0, 1], charts: { 1: [], 2: [], 3: [], 4: [], 5: [], ...charts } });

test('a chart keeps only what the game needs, in playing order', () => {
    const read = readChart({ ...chart({ 2: [[2, [1, 1]], [1, [0], 0.5]] }), audio: 'https://example.com/x.mp3', extra: true });
    assert.deepEqual(Object.keys(read), ['title', 'artist', 'beats', 'charts']);
    assert.deepEqual(read.charts[2], [[1, [0], 0.5], [2, [1]]]);
});

test('a damaged or hostile chart is refused before it reaches the game', () => {
    const bad = [
        null, 'text', {}, { ...chart(), beats: ['1'] }, { ...chart(), charts: { 1: [] } },
        chart({ 1: [[1, [1]]] }), chart({ 3: [[1, [-1]]] }), chart({ 3: [[1, []]] }), chart({ 3: [[-1, [0]]] }),
        chart({ 3: [['1', [0]]] }), chart({ 3: [[1, [0.5]]] }), chart({ 3: [[1, [0], -2]] }), chart({ 3: [null] }),
    ];
    for (const data of bad) assert.throws(() => readChart(data), /not a Tar Heel Hero song/, JSON.stringify(data));
});

test('a song saved as a file comes back the same', async t => {
    // Node has no FileReader.
    globalThis.FileReader = class {
        async readAsDataURL(blob) {
            this.result = `data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString('base64')}`;
            this.onload();
        }
    };
    t.after(() => delete globalThis.FileReader);
    const song = { ...chart({ 3: [[1, [0, 2], 0.5]] }), title: 'Señorita', audio: new Blob([new Uint8Array([0, 255, 7])], { type: 'audio/mpeg' }) };
    const back = await readSongFile(await exportSong(song));
    assert.deepEqual({ ...back, audio: null }, { ...song, audio: null });
    assert.equal(back.audio.type, 'audio/mpeg');
    assert.deepEqual([...new Uint8Array(await back.audio.arrayBuffer())], [0, 255, 7]);
});

test('the list of songs is still there when the connection is lost', async t => {
    const songs = [{ id: 'a', title: 'A' }];
    t.mock.method(globalThis, 'fetch', () => Promise.reject(new TypeError()));
    globalThis.fetch.mock.mockImplementationOnce(async () => Response.json(songs));
    assert.deepEqual(await listSongs(), songs);
    assert.deepEqual(await listSongs(), songs);
});

test('every listed song has a valid chart, its files, and notes to the end', async () => {
    const read = async path => JSON.parse(await readFile(new URL(path, root)));
    // GitHub Pages is case-sensitive but Windows is not, so compare exact names.
    const exists = async path => (await readdir(new URL('.', new URL(path, root)))).includes(path.split('/').at(-1));
    for (const { id, title, cover } of await read('public/assets/songs/index.json')) {
        assert.ok(title);
        assert.ok(!cover || await exists(cover), cover);
        const song = await read(`public/assets/songs/${id}.json`);
        assert.ok(song.audio.startsWith('data:') || await exists(song.audio), song.audio);
        const { beats, charts } = readChart(song);
        for (const [lanes, rows] of Object.entries(charts)) assert.ok(rows.at(-1)[0] > beats.at(-1) - 30, `${id}: ${lanes} lanes`);
    }
});
