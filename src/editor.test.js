import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RATE } from './add-song.js';
import { drawnWave } from './editor.js';

test('the sound wave is drawn where it sounds, also late in a song', () => {
    const samples = new Float32Array(181 * RATE);
    samples[180 * RATE] = 1;
    assert.equal(drawnWave(samples).indexOf(1), 18000);
});
