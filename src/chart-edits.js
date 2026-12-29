// Changes to notes, without any drawing. A row is [seconds, [lanes], seconds held]. Every function returns new rows.
import { timeOf } from './auto-chart.js';

const SAME = 0.03; // seconds within which two notes are one chord
const SHORTEST_HOLD = 0.5;

const round = value => Math.round(value * 1000) / 1000;
const inOrder = rows => rows.sort((a, b) => a[0] - b[0]);
const together = (a, b) => Math.abs(a - b) < SAME;
export const rowAt = (rows, time) => rows.find(([at]) => together(at, time));

function beatOf(beats, time) {
    const after = beats.findIndex(beat => beat > time);
    const i = Math.max(0, Math.min(beats.length - 2, (after < 0 ? beats.length : after) - 1));
    return i + (time - beats[i]) / (beats[i + 1] - beats[i]);
}

// step: 1 for whole beats, 0.5 for halves, 0.25 for quarters.
export function snap(beats, time, step) {
    if (beats.length < 2) return round(Math.max(0, time));
    return round(Math.max(0, timeOf(beats, Math.round(beatOf(beats, time) / step) * step)));
}

export function nextStep(beats, time, step, direction) {
    if (beats.length < 2) return round(Math.max(0, time + step * direction / 2));
    const steps = beatOf(beats, time) / step;
    const next = direction > 0 ? Math.floor(steps + 0.01) + 1 : Math.ceil(steps - 0.01) - 1;
    return round(Math.max(0, timeOf(beats, next * step)));
}

// As nextStep, but it also stops at notes between the steps, as in swing.
export function nextStop(rows, beats, time, step, direction) {
    const next = nextStep(beats, time, step, direction);
    const ahead = at => (at - time) * direction;
    return rows.map(([at]) => at).filter(at => ahead(at) > SAME).reduce((a, b) => (ahead(b) < ahead(a) - SAME ? b : a), next);
}

export function toggleNote(rows, time, lane) {
    const row = rowAt(rows, time);
    if (!row) return inOrder([...rows, [round(time), [lane]]]);
    const [at, lanes, ...hold] = row;
    const left = lanes.includes(lane) ? lanes.filter(other => other !== lane) : [...lanes, lane].sort();
    return rows.flatMap(other => (other !== row ? [other] : left.length ? [[at, left, ...hold]] : []));
}

// Makes a note, and the ones pressed together with it, last this long, but never into the next note of their lanes.
export function holdNote(rows, time, seconds) {
    const row = rowAt(rows, time);
    const [start, lanes] = row;
    const next = rows.find(([at, others]) => at > start + SAME && others.some(lane => lanes.includes(lane)));
    const hold = round(Math.min(seconds, next ? next[0] - start : Infinity));
    return rows.map(other => (other !== row ? other : hold >= 0.1 ? [start, lanes, hold] : [start, lanes]));
}

// Takes one note to another time and lane. Dropped on a note, the two become one. A chord lasts as long as its longest note.
export function moveNote(rows, time, lane, newTime, newLane) {
    const [, , hold = 0] = rowAt(rows, time);
    const others = toggleNote(rows, time, lane);
    const [, lanes = [], longest = 0] = rowAt(others, newTime) ?? [];
    const moved = lanes.includes(newLane) ? others : toggleNote(others, newTime, newLane);
    return holdNote(moved, newTime, Math.max(hold, longest));
}

// taps: [{ lane, time, until }]. Holding a key long enough makes a long note.
export function addTaps(rows, taps, beats, step) {
    const tapped = [];
    for (const { lane, time, until } of taps) {
        const at = snap(beats, time, step);
        const held = round(snap(beats, until, step) - at);
        const row = rowAt(tapped, at) ?? tapped[tapped.push([at, []]) - 1];
        row[1] = [...new Set([...row[1], lane])].sort();
        if (held >= SHORTEST_HOLD) row[2] = Math.max(row[2] ?? 0, held);
    }
    if (!tapped.length) return rows;
    inOrder(tapped);
    const from = tapped[0][0] - SAME;
    const to = Math.max(...tapped.map(([time, , hold]) => (hold ? time + hold - SAME : time + SAME)));
    return inOrder([...rows.filter(([time]) => time < from || time > to), ...tapped]);
}

export function moveNotes({ beats, charts }, seconds) {
    const move = time => round(Math.max(0, time + seconds));
    return {
        beats: beats.map(move),
        charts: Object.fromEntries(Object.entries(charts).map(([lanes, rows]) => [lanes, rows.map(([time, ...rest]) => [move(time), ...rest])])),
    };
}
