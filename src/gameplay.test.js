import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Judge } from './gameplay.js';

const everyBeat = count => Array.from({ length: count }, (_, i) => [i * 0.4, [i % 3]]);

test('early and late presses are treated the same', () => {
    for (const error of [-0.1, 0.1]) {
        const judge = new Judge([[1, [0]]], 3);
        assert.equal(judge.press(0, 1 + error), 'good', `${error}s`);
        assert.equal(judge.streak, 1);
    }
});

test('a press close to the beat is perfect', () => {
    const judge = new Judge([[1, [0]]], 3);
    assert.equal(judge.press(0, 1.04), 'perfect');
});

test('a perfect run scores the same as in the original game', () => {
    const judge = new Judge(everyBeat(276), 3);
    judge.notes.forEach(({ time, lanes }) => judge.press(lanes[0], time));
    assert.equal(judge.score, 152174);
    assert.equal(judge.best, 276);
    assert.deepEqual(judge.stats(), { score: 152174, accuracy: 100, stars: 5, notes: 276 });
});

test('a chord counts once, when its last key goes down', () => {
    const judge = new Judge([[1, [0, 2]]], 3);
    assert.equal(judge.press(2, 0.97), 'partial');
    assert.equal(judge.streak, 0);
    assert.equal(judge.press(0, 1.03), 'perfect');
    assert.equal(judge.streak, 1);
    assert.equal(judge.score, 1);
});

test('a note is missed only after its window has passed', () => {
    const judge = new Judge([[1, [0]], [2, [0]]], 3);
    judge.press(0, 1);
    assert.equal(judge.update(2.19), 0);
    assert.equal(judge.streak, 1);
    assert.equal(judge.update(2.21), 1);
    assert.equal(judge.streak, 0);
    assert.equal(judge.best, 1);
    assert.equal(judge.stats().accuracy, 50);
});

test('a press with no note nearby ends the streak', () => {
    const judge = new Judge([[1, [0]], [5, [0]]], 3);
    judge.press(0, 1);
    assert.equal(judge.press(0, 3), 'stray');
    assert.equal(judge.streak, 0);
});

test('a trembling double press after a hit does not end the streak', () => {
    const judge = new Judge([[1, [0]], [5, [0]]], 3);
    judge.press(0, 1);
    judge.press(0, 1.15);
    assert.equal(judge.streak, 1);
});

test('a double press on the first key of a chord does not end the streak', () => {
    const judge = new Judge([[1, [0]], [2, [0, 1]]], 3);
    judge.press(0, 1);
    judge.press(0, 1.95);
    judge.press(0, 2.02);
    judge.press(1, 2.05);
    assert.equal(judge.streak, 2);
});

test('being steadily late on quick notes does not skip any', () => {
    const judge = new Judge(Array.from({ length: 20 }, (_, i) => [i * 0.14, [0]]), 5);
    judge.notes.forEach(({ time }) => judge.press(0, time + 0.08));
    assert.equal(judge.stats().accuracy, 100);
});

test('one miss in a long song is not 100%', () => {
    const judge = new Judge(Array.from({ length: 300 }, (_, i) => [i, [0]]), 5);
    judge.notes.slice(1).forEach(({ time }) => judge.press(0, time));
    assert.equal(judge.stats().accuracy, 99);
});

test('holding a long note adds points, and letting go early costs nothing', () => {
    const played = releasedAt => {
        const judge = new Judge([[1, [0], 1]], 3);
        judge.press(0, 1);
        judge.update(1.25);
        if (releasedAt) judge.release(0, releasedAt);
        judge.update(3);
        return judge;
    };
    assert.equal(played().score, 11);
    assert.equal(played(1.5).score, 6);
    assert.equal(played(1.5).streak, 1);
});

test('pressing after the last note does not break the game', () => {
    const judge = new Judge([[1, [0]]], 3);
    judge.update(10);
    assert.equal(judge.press(0, 11), 'stray');
    assert.deepEqual(new Judge([], 3).stats(), { score: 0, accuracy: 0, stars: 1, notes: 0 });
});
