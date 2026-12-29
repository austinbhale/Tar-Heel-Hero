import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Judge, LEVELS } from './gameplay.js';
import { Stage } from './stage.js';

const FRAME = 1 / 60;
const { travel } = LEVELS[5];

// Presses a note at second 2 this much too late, and returns where it was in every picture. 1 is the ring.
// It is the real drawing code, without the graphics card that would show it.
function follow(late, hold = 0) {
    const judge = new Judge([[2, [0], hold]], 5);
    const stage = Object.assign(Object.create(Stage.prototype), {
        lanes: 5, travel, notes: [], tails: [], colors: [], scene: { add() {} }, renderer: { render() {} },
    });
    stage.addNeck();
    const places = [];
    for (let time = 1; time < 3; time += FRAME) {
        if (time > 2 + late && !judge.hits) judge.press(0, 2 + late);
        judge.update(time);
        stage.draw(time, judge.notes, []);
        if (stage.notes[0]?.visible) places.push(1 + (stage.notes[0].position.z + 1) / 9);
    }
    return places;
}

const longestStep = places => Math.max(...places.slice(1).map((place, i) => Math.abs(place - places[i])));
const usualStep = FRAME / travel + 1e-9;

test('a note that is pressed early still glides into its ring', () => {
    for (const late of [-0.1, -0.03, 0]) {
        const places = follow(late);
        assert.ok(longestStep(places) <= usualStep, `${late} s`);
        assert.ok(Math.abs(places.at(-1) - 1) <= usualStep, `${late} s: gone at ${places.at(-1)}`);
    }
});

test('a long note glides to its ring and stays there, however early or late it is pressed', () => {
    for (const late of [-0.1, -0.03, 0, 0.03, 0.1]) {
        const places = follow(late, 0.7);
        assert.ok(longestStep(places) <= usualStep, `${late} s: jumped by ${longestStep(places)}`);
        assert.equal(places.at(-1), 1, `${late} s`);
    }
});
