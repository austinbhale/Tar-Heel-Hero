import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addTaps, holdNote, moveNote, moveNotes, nextStep, nextStop, snap, toggleNote } from './chart-edits.js';
import { toWav } from './wav.js';

const beats = [1, 1.5, 2, 2.6, 3.2]; // a tempo that slows down

test('times snap to beats and parts of beats, also outside the first and last beat', () => {
    assert.equal(snap(beats, 1.6, 1), 1.5);
    assert.equal(snap(beats, 2.28, 0.5), 2.3);
    assert.equal(snap(beats, 0.6, 1), 0.5);
    assert.equal(snap(beats, 3.7, 1), 3.8);
    assert.equal(snap(beats, 0.1, 1), 0);
    assert.equal(snap([], -1, 1), 0, 'a song without beats still starts at 0');
});

test('stepping always moves on, even from a time between steps', () => {
    assert.equal(nextStep(beats, 1.5, 1, 1), 2);
    assert.equal(nextStep(beats, 1.5, 1, -1), 1);
    assert.equal(nextStep(beats, 1.6, 1, 1), 2);
    assert.equal(nextStep(beats, 1.6, 1, -1), 1.5);
    assert.equal(nextStep(beats, 0, 1, -1), 0);
});

test('stepping also stops at notes between the steps', () => {
    const rows = [[1, [0]], [1.33, [0]], [1.51, [0]], [2.6, [0]]];
    assert.deepEqual([1, 1.33, 1.5, 2].map(time => nextStop(rows, beats, time, 1, 1)), [1.33, 1.5, 2, 2.6]);
    assert.deepEqual([2, 1.5, 1.33].map(time => nextStop(rows, beats, time, 1, -1)), [1.5, 1.33, 1]);
});

test('a note can be added, joined into a chord and taken away again', () => {
    let rows = [[1, [0]], [3, [1]]];
    rows = toggleNote(rows, 2, 2);
    assert.deepEqual(rows, [[1, [0]], [2, [2]], [3, [1]]]);
    rows = toggleNote(rows, 2.01, 0);
    assert.deepEqual(rows[1], [2, [0, 2]]);
    rows = toggleNote(toggleNote(rows, 2, 0), 2, 2);
    assert.deepEqual(rows, [[1, [0]], [3, [1]]]);
});

test('a note can be made longer, up to the next note of its lane, and short again', () => {
    const rows = [[1, [0, 1]], [2, [2]], [3, [1]]];
    assert.deepEqual(holdNote(rows, 1, 1.5), [[1, [0, 1], 1.5], [2, [2]], [3, [1]]]);
    assert.deepEqual(holdNote(rows, 1, 9)[0], [1, [0, 1], 2]);
    assert.deepEqual(holdNote(rows, 3, 9)[2], [3, [1], 9]);
    assert.deepEqual(holdNote(holdNote(rows, 1, 1.5), 1, -0.4), rows);
});

test('a note moves to another time and lane with its length, alone or into a chord', () => {
    const rows = [[1, [0, 1], 0.8], [2, [2]], [3, [1]]];
    assert.deepEqual(moveNote(rows, 1, 1, 2.5, 3), [[1, [0], 0.8], [2, [2]], [2.5, [3], 0.8], [3, [1]]]);
    assert.deepEqual(moveNote(rows, 3, 1, 2, 0), [[1, [0, 1], 0.8], [2, [0, 2]]]);
    assert.deepEqual(moveNote(rows, 3, 1, 1.01, 1), [[1, [0, 1], 0.8], [2, [2]]], 'dropped on a note, the two become one');
    assert.deepEqual(moveNote(rows, 2, 2, 2, 2), rows);
    assert.deepEqual(moveNote([[1, [0], 1], [3, [1], 2]], 1, 0, 3, 0), [[3, [0, 1], 2]], 'beside a longer note it lasts as long');
});

test('taps replace only the notes between the first and the last tap', () => {
    const rows = [[1, [0]], [1.5, [0]], [2, [0]], [2.6, [0]], [3.2, [0]]];
    const taps = [
        { lane: 1, time: 1.52, until: 1.6 },
        { lane: 2, time: 1.47, until: 1.6 },
        { lane: 1, time: 2.57, until: 3.21 },
    ];
    assert.deepEqual(addTaps(rows, taps, beats, 0.5), [[1, [0]], [1.5, [1, 2]], [2.6, [1], 0.6], [3.2, [0]]]);
    assert.deepEqual(addTaps(rows, [], beats, 0.5), rows);
    const held = [{ lane: 0, time: 1.5, until: 1.6 }, { lane: 1, time: 1.51, until: 2.6 }];
    assert.deepEqual(addTaps(rows, held, beats, 0.5), [[1, [0]], [1.5, [0, 1], 1.1], [2.6, [0]], [3.2, [0]]], 'nothing is left inside a held note');
});

test('moving a song earlier never pushes notes before its start', () => {
    const song = { beats: [0, 0.5], charts: { 1: [[0.005, [0]], [1, [0], 0.5]] } };
    assert.deepEqual(moveNotes(song, -0.01), { beats: [0, 0.49], charts: { 1: [[0, [0]], [0.99, [0], 0.5]] } });
});

test('a WAV file holds the samples after a standard header', async () => {
    const bytes = new DataView(await toWav(new Float32Array([0, 1, -2]), 22050).arrayBuffer());
    assert.equal(bytes.byteLength, 50);
    assert.equal(bytes.getUint32(24, true), 22050);
    assert.deepEqual([44, 46, 48].map(at => bytes.getInt16(at, true)), [0, 32767, -32767]);
});
