import test from 'node:test';
import assert from 'node:assert/strict';
import { analyse, makeChart, matchSheet } from './auto-chart.js';

const RATE = 22050;

// A drum-like click on every beat, with a quieter one in between.
function clicks(beats, seconds, volume = 0.8) {
    const samples = new Float32Array(seconds * RATE);
    const hit = (time, loud) => {
        for (let i = 0; i < 1500; i++) {
            const at = Math.round(time * RATE) + i;
            if (at < samples.length) samples[at] += loud * Math.exp(-i / 250) * Math.sin(i * 0.9 + (i * i) / 900);
        }
    };
    beats.forEach((beat, i) => {
        hit(beat, volume);
        if (beats[i + 1]) hit((beat + beats[i + 1]) / 2, volume / 4);
    });
    return samples;
}

const steady = (bpm, first, seconds) => Array.from({ length: Math.floor((seconds - first) * bpm / 60) }, (_, i) => first + i * 60 / bpm);
const distance = (time, times) => Math.min(...times.map(other => Math.abs(other - time)));

for (const [bpm, first] of [[100, 0.5], [148, 0.18]]) {
    test(`finds a steady ${bpm} BPM beat that starts at ${first}s`, () => {
        const truth = steady(bpm, first, 40);
        const { beats } = analyse(clicks(truth, 40), RATE);
        assert.ok(truth.every(beat => distance(beat, beats) < 0.02), 'every click has a beat within 20ms');
    });
}

const live = [0.4];
while (live.at(-1) < 58) live.push(live.at(-1) + 0.5 * (1 + 0.05 * Math.sin(live.length / 12)));

test('follows a live tempo that speeds up and slows down', () => {
    const { beats } = analyse(clicks(live, 60), RATE);
    const followed = live.slice(2, -2).filter(beat => distance(beat, beats) < 0.05).length;
    assert.ok(followed / (live.length - 4) > 0.95, `${followed} of ${live.length - 4} beats followed`);
});

test('a soft beginning has beats too', () => {
    const { beats } = analyse(clicks(live, 60).map((value, i) => (i < 12 * RATE ? value / 300 : value)), RATE);
    assert.ok(beats[0] < 1.5, `the first beat is at ${beats[0]}`);
});

for (const [when, change] of [['halfway', 45], ['near the end', 70]]) {
    test(`follows a song whose tempo changes a little ${when}`, () => {
        const truth = [0.4];
        while (truth.at(-1) < 89) truth.push(truth.at(-1) + 60 / (truth.at(-1) < change ? 120 : 122));
        const { beats } = analyse(clicks(truth, 90), RATE);
        const followed = truth.filter(beat => distance(beat, beats) < 0.05).length;
        assert.ok(followed / truth.length > 0.95, `${followed} of ${truth.length} beats followed`);
    });
}

test('puts the beats on the bass, even when the chords between them are louder', () => {
    const truth = steady(131, 0.2, 40);
    const samples = clicks(truth.map(beat => beat + 30 / 131), 40);
    for (const beat of truth) {
        const from = Math.round(beat * RATE);
        for (let i = 0; i < 9000; i++) samples[from + i] += 0.5 * Math.exp(-i / 3000) * Math.sin(2 * Math.PI * 100 * i / RATE);
    }
    const { beats } = analyse(samples, RATE);
    assert.ok(truth.slice(1).every(beat => distance(beat, beats) < 0.02), 'every bass note has a beat within 20ms');
});

test('is not misled by a rhythm that repeats every three quarters of a beat', () => {
    const quarter = 60 / 93 / 4;
    const bars = steady(93 / 4, 0.3, 60);
    const { beats } = analyse(clicks(bars.flatMap(bar => [0, 3, 6, 8, 11, 14].map(step => bar + step * quarter)), 60), RATE);
    const bpm = 60 * (beats.length - 1) / (beats.at(-1) - beats[0]);
    assert.ok(Math.abs(bpm - 93) < 1, `found ${bpm.toFixed(1)} BPM`);
});

test('swung notes go where they sound, not on the quarter of the beat next to it', () => {
    const swung = steady(90, 0.3, 40).flatMap(beat => [beat, beat + 60 / 90 * 2 / 3]);
    const samples = new Float32Array(41 * RATE);
    for (const time of swung) for (let i = 0; i < 1500; i++) samples[Math.round(time * RATE) + i] += 0.8 * Math.exp(-i / 250) * Math.sin(i * 0.9);
    const times = makeChart(analyse(samples, RATE).candidates, 5).map(([time]) => time);
    const hit = swung.filter(time => distance(time, times) < 0.02).length;
    assert.ok(hit > 0.95 * swung.length, `${hit} of ${swung.length} sounds have a note`);
});

test('every difficulty gets a playable chart, busier as lanes are added', () => {
    const { candidates } = analyse(clicks(steady(120, 0.3, 60), 60), RATE);
    const counts = [1, 2, 3, 4, 5].map(lanes => {
        const rows = makeChart(candidates, lanes);
        rows.forEach(([time, pressed], i) => {
            assert.ok(pressed.length && pressed.every(lane => lane >= 0 && lane < lanes), 'lanes exist');
            assert.ok(i === 0 || time > rows[i - 1][0], 'sorted by time');
        });
        return rows.length;
    });
    assert.ok(counts[0] > 30, `1 lane has ${counts[0]} rows`);
    assert.deepEqual(counts, [...counts].sort((a, b) => a - b));
    assert.ok(counts[4] > counts[0]);
});

test('a busier setting adds notes, a calmer one removes them and spaces them out', () => {
    const { candidates } = analyse(clicks(steady(120, 0.3, 60), 60), RATE);
    const rows = busy => makeChart(candidates, 3, busy);
    assert.ok(rows(0.5).length < rows(1).length && rows(1).length < rows(2).length);
    const times = rows(0.5).map(([time]) => time);
    assert.ok(times.slice(1).every((time, i) => time - times[i] >= 0.79));
});

test('a very quiet recording gives the same chart as a loud one', () => {
    const truth = steady(120, 0.3, 40);
    const chart = volume => makeChart(analyse(clicks(truth, 40, volume), RATE).candidates, 3);
    assert.deepEqual(chart(0.004), chart(0.8));
});

test('a tone that rings on becomes a long note, even under drums. A plucked tone and drums alone do not', () => {
    const samples = clicks(steady(120, 0.3, 40), 40);
    const play = (from, seconds, fade) => {
        for (let i = 0; i < seconds * RATE; i++) samples[Math.round(from * RATE) + i] += 0.4 * Math.exp(-fade * i / RATE) * Math.sin(2 * Math.PI * 523 * i / RATE);
    };
    play(10.3, 1.5, 0);
    play(20.3, 1.5, 12);
    const { candidates } = analyse(samples, RATE);
    for (const lanes of [1, 2, 3, 4, 5]) {
        const rows = makeChart(candidates, lanes);
        const long = rows.filter(([, , hold]) => hold);
        assert.equal(long.length, 1, `${lanes} lanes`);
        const [[time, , hold]] = long;
        assert.ok(Math.abs(time - 10.3) < 0.03 && Math.abs(hold - 1.3) < 0.2, `${lanes} lanes: held at ${time} for ${hold}`);
        assert.ok(rows[rows.indexOf(long[0]) + 1][0] >= time + hold + 0.2, 'there is time to let go');
    }
});

test('music that has faded away gets no more notes', () => {
    const samples = clicks(steady(120, 0.3, 40), 40).map((value, i) => (i < 30 * RATE ? value : value / 200));
    const rows = makeChart(analyse(samples, RATE).candidates, 5);
    assert.ok(rows.at(-1)[0] > 29 && rows.at(-1)[0] < 30, `the last note is at ${rows.at(-1)[0]}`);
});

test('a long bass note in sheet music leaves the melody above it alone', () => {
    const bars = Array.from({ length: 16 }, (_, bar) => [
        { beat: bar * 4, pitch: 48, length: 4 },
        ...Array.from({ length: 8 }, (_, i) => ({ beat: bar * 4 + i / 2, pitch: 72 + i * 5 % 12, length: 0.5 })),
    ]).flat();
    const { candidates } = matchSheet(bars, analyse(perform(bars, 40), RATE, 120));
    const { length } = makeChart(candidates, 5);
    assert.ok(length > 100, `${length} of 128 notes are left`);
});

test('a tempo in the sheet music that no recording has is ignored', () => {
    const samples = clicks(steady(120, 0.3, 20), 20);
    assert.deepEqual(analyse(samples, RATE, 20).beats, analyse(samples, RATE).beats);
});

test('silence gives empty charts instead of an error', () => {
    const { candidates } = analyse(new Float32Array(20 * RATE), RATE);
    assert.deepEqual(makeChart(candidates, 5), []);
});

const TUNE = [60, 64, 67, 72, 65, 69, 62, 71, 60, 67, 64, 74];
const tune = beats => beats.map(beat => ({ beat, length: 1, pitch: TUNE[(beat * beat + beat) % 12] }));

// A song at 120 BPM that starts after 2.7 seconds.
function perform(notes, seconds) {
    const samples = new Float32Array(seconds * RATE);
    notes.forEach(({ beat, pitch }) => {
        const from = Math.round((2.7 + beat * 0.5) * RATE);
        for (let i = 0; i < 9000; i++) samples[from + i] += Math.exp(-i / 3000) * Math.sin(2 * Math.PI * 440 * 2 ** ((pitch - 69) / 12) * i / RATE);
    });
    return samples;
}

test('sheet music is lined up with the recording', () => {
    const notes = tune(Array.from({ length: 64 }, (_, i) => i));
    const { candidates, sure } = matchSheet(notes, analyse(perform(notes, 40), RATE, 120));
    assert.ok(sure);
    assert.equal(candidates.length, 64);
    candidates.forEach(({ time }, i) => assert.ok(Math.abs(time - (2.7 + i * 0.5)) < 0.03, `note ${i} at ${time}`));
});

const melody = beats => beats.map(beat => ({ beat, length: 1, pitch: 60 + (beat * beat * 7 + beat * 3 + (beat >> 2)) % 19 }));
const range = (from, to) => Array.from({ length: to - from }, (_, i) => from + i);
// The moments at which written notes were placed, as beats of the performance.
const places = ({ candidates }) => candidates.filter(({ heard }) => !heard).map(({ time }) => Math.abs(Math.round((time - 2.7) * 20) / 10));

test('the band may play in another key than the sheet', () => {
    const notes = melody(range(0, 64));
    const made = matchSheet(notes.map(note => ({ ...note, pitch: note.pitch - 3 })), analyse(perform(notes, 40), RATE));
    assert.deepEqual([made.sure, places(made)], [true, range(0, 64)]);
});

test('the band may add bars to the sheet or leave some out', () => {
    const played = melody(range(0, 128));
    const longer = matchSheet(played.filter(({ beat }) => beat < 60 || beat >= 76).map(note => ({ ...note, beat: note.beat < 60 ? note.beat : note.beat - 16 })), analyse(perform(played, 72), RATE));
    assert.deepEqual([longer.sure, places(longer)], [true, [...range(0, 60), ...range(76, 128)]]);
    const written = played.map(note => ({ ...note, beat: note.beat < 60 ? note.beat : note.beat + 16 })).concat(melody(range(200, 216)).map(note => ({ ...note, beat: note.beat - 140 })));
    const shorter = matchSheet(written.sort((a, b) => a.beat - b.beat), analyse(perform(played, 72), RATE));
    assert.deepEqual([shorter.sure, places(shorter)], [true, range(0, 128)]);
});

test('the sheet of another song is not used', () => {
    const heard = analyse(perform(melody(range(0, 128)), 72), RATE);
    const { candidates, sure } = matchSheet(range(0, 100).map(i => ({ beat: i * 0.75, length: 0.5, pitch: 50 + i * i * 5 % 23 })), heard);
    assert.equal(sure, false);
    assert.equal(candidates, heard.candidates);
});

test('while the sheet rests, notes come from the recording', () => {
    const band = tune(Array.from({ length: 80 }, (_, i) => i));
    const part = band.filter(({ beat }) => beat < 30 || beat > 50);
    const { candidates } = matchSheet(part, analyse(perform(band, 50), RATE, 120));
    const times = makeChart(candidates, 1).map(([time]) => time);
    const longest = Math.max(...times.slice(1).map((time, i) => time - times[i]));
    assert.ok(longest < 5, `${longest}s without a note`);
});
