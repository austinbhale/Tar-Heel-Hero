// Turns a recording into beats and playable charts. Works on plain arrays, so it also runs in Node.

const FRAME = 1024;
const HOP = 256;
const BANDS = 40;
const BASS = 3; // of those bands, up to about 200 Hz

// Notes per second, and the closest two notes may be, for each number of lanes.
const DENSITY = {
    1: { rate: 1.0, gap: 0.6 },
    2: { rate: 1.4, gap: 0.45 },
    3: { rate: 1.6, gap: 0.4 },
    4: { rate: 2.4, gap: 0.24 },
    5: { rate: 3.4, gap: 0.14 },
};
const STRETCH = 6; // seconds of song that share one budget of notes, so quiet parts are not left empty
const REST = 2; // seconds from the nearest written note after which the recording fills in
const BREAK = 30; // how much better the notes must fit if the band played other bars than the sheet has
const SURE = 9; // how far the best place for the sheet must stand out from all others
const TEMPO_CHECK = 20; // seconds of song that must fit an even beat, one stretch after the other
const SILENT = 0.01; // of the loudest moment. The end of a fade-out gets no notes
const CLEARLY = 10; // decibels, which the ear takes for twice as loud
const LETTING_GO = 0.25; // seconds between the end of a long note and the next note
const SHORTEST_HOLD = 0.4;
const MOST_HELD = STRETCH / 3; // seconds of every stretch that long notes may keep free of other notes

const sum = values => values.reduce((total, value) => total + value, 0);
const mean = values => sum(values) / (values.length || 1);
// Map.groupBy is missing on iPads before iOS 17.4.
const groupBy = (items, keyOf) => items.reduce((groups, item) => groups.set(keyOf(item), [...groups.get(keyOf(item)) ?? [], item]), new Map());
const spread = values => {
    const middle = mean(values);
    return Math.sqrt(mean(values.map(value => (value - middle) ** 2))) || 1;
};

// Fast Fourier transform of one window: how loud each frequency is.
function spectrum(size) {
    const bits = Math.log2(size);
    const cos = Float32Array.from({ length: size / 2 }, (_, i) => Math.cos(2 * Math.PI * i / size));
    const sin = Float32Array.from({ length: size / 2 }, (_, i) => -Math.sin(2 * Math.PI * i / size));
    const fade = Float32Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / size));
    const order = new Uint32Array(size);
    for (let i = 1; i < size; i++) order[i] = (order[i >> 1] >> 1) | ((i & 1) << (bits - 1));
    const re = new Float32Array(size);
    const im = new Float32Array(size);
    const loudness = new Float32Array(size / 2);

    return (samples, from) => {
        for (let i = 0; i < size; i++) {
            re[order[i]] = (samples[from + i] || 0) * fade[i];
            im[i] = 0;
        }
        for (let half = 1; half < size; half *= 2) {
            const step = size / half / 2;
            for (let block = 0; block < size; block += half * 2) {
                for (let j = 0; j < half; j++) {
                    const a = block + j;
                    const b = a + half;
                    const r = re[b] * cos[j * step] - im[b] * sin[j * step];
                    const i = re[b] * sin[j * step] + im[b] * cos[j * step];
                    re[b] = re[a] - r;
                    im[b] = im[a] - i;
                    re[a] += r;
                    im[a] += i;
                }
            }
        }
        for (let i = 0; i < size / 2; i++) loudness[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i]);
        return loudness;
    };
}

// How sharply the sound jumps at each moment (a struck note), how much of that is bass, and how bright it is.
function findOnsets(samples, rate) {
    const loudest = samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
    const gain = loudest > 1e-4 ? 10 / loudest : 0;
    const frames = Math.floor(samples.length / HOP);
    const edges = Array.from({ length: BANDS + 1 }, (_, i) => Math.round(2 + (16 ** (i / BANDS) - 1) * (FRAME / 2 - 2) / 15));
    const strength = new Float32Array(frames);
    const brightness = new Float32Array(frames);
    const bass = new Float32Array(frames);
    const transform = spectrum(FRAME);
    let before = new Float32Array(BANDS);

    for (let frame = 0; frame < frames; frame++) {
        const loudness = transform(samples, frame * HOP - FRAME / 2);
        const now = new Float32Array(BANDS);
        for (let band = 0; band < BANDS; band++) {
            let total = 0;
            for (let bin = edges[band]; bin < Math.max(edges[band + 1], edges[band] + 1); bin++) total += loudness[bin];
            now[band] = Math.log1p(gain * total);
            const rise = frame ? Math.max(0, now[band] - before[band]) : 0;
            strength[frame] += rise;
            brightness[frame] += rise * band;
            if (band < BASS) bass[frame] += rise;
        }
        if (strength[frame]) brightness[frame] /= strength[frame];
        before = now;
    }
    const middle = mean(strength);
    const scale = spread(strength);
    return { strength: strength.map(value => (value - middle) / scale), brightness, bass, perSecond: rate / HOP, loudest };
}

// How many seconds the tones that start at each of these moments ring on. A tone is a pitch that is clearly louder than
// its neighbours. Drums hit all pitches at once, so they neither start one nor end it.
function findRinging(samples, rate, loudest, times) {
    // Decibels of every semitone from G3 to G7 in the short time that starts `shift` seconds after each moment.
    const listen = (size, shift) => {
        const transform = spectrum(size);
        return times.map(time => {
            const loudness = transform(samples, Math.round((time + shift) * rate));
            return Array.from({ length: 49 }, (_, semitone) => {
                const bin = 440 * 2 ** ((semitone - 14) / 12) * size / rate;
                return 20 * Math.log10(Math.max(...loudness.subarray(Math.round(bin / 1.03), bin * 1.03 + 1)) / (loudest || 1) + 0.001);
            });
        });
    };
    const loud = listen(2048, 0);
    const [before, after] = [listen(1024, -1024 / rate), listen(1024, 0.01)];
    const clear = loud.map(row => row.map((value, i) => value - [-4, -3, -2, 2, 3, 4].map(d => row[i + d] ?? value).sort((a, b) => a - b)[3]));
    const starts = loud.map((row, at) => row.flatMap((value, i) => (
        Math.min(clear[at][i], clear[at + 1]?.[i] ?? 0, value - (loud[at - 1]?.[i] ?? value)) > CLEARLY ? [i] : [])));

    return times.map((time, from) => {
        const tones = starts[from];
        if (!tones.length) return 0;
        const main = tones.reduce((a, b) => (loud[from][b] > loud[from][a] ? b : a));
        const sounds = at => tones.filter(i => clear[at]?.[i] > CLEARLY / 2 && loud[at][i] > loud[from][i] - CLEARLY).length >= tones.length / 2;
        const struckAgain = at => mean(tones.map(i => after[at][i] - before[at][i])) > 0.8 * CLEARLY;
        const tuneMoves = at => starts[at].some(i => i !== main && Math.abs(i - main) < 8 && loud[at][i] > loud[at][main]);
        let to = from + 2;
        while (to < times.length && (sounds(to) || sounds(to + 1)) && !struckAgain(to) && !tuneMoves(to)) to++;
        return (times[to] ?? times.at(-1)) - time;
    });
}

// Frames between beats: the delay at which the song best repeats itself.
function beatLag({ strength, perSecond }, sheetBpm) {
    const repeats = lag => {
        let total = 0;
        for (let i = lag; i < strength.length; i++) total += strength[i] * strength[i - lag];
        return total;
    };
    let best = 1;
    let bestScore = -Infinity;
    for (let lag = Math.floor(perSecond * 60 / 220); lag <= perSecond * 60 / 50; lag++) {
        const bpm = perSecond * 60 / lag;
        if (sheetBpm && ![0.5, 1, 2].some(times => Math.abs(bpm / (sheetBpm * times) - 1) < 0.06)) continue;
        const score = repeats(lag) * Math.exp(-0.5 * Math.log2(bpm / (sheetBpm || 120)) ** 2);
        if (score > bestScore) [best, bestScore] = [lag, score];
    }
    if (sheetBpm) return bestScore > -Infinity ? best : beatLag({ strength, perSecond });
    // Swing can repeat best after 3/4 of a beat, but only the true beat also repeats after two and four.
    const near = lag => Math.max(...[-2, -1, 0, 1, 2].map(off => repeats(Math.round(lag) + off)));
    const inBars = lag => near(lag) + near(2 * lag) + near(4 * lag);
    return Math.round([best, best * 4 / 3, best * 3 / 4].reduce((a, b) => (inBars(b) > inBars(a) ? b : a)));
}

// Dynamic programming beat tracker (Ellis, 2007): strong onsets that are also evenly spaced.
function trackBeats({ strength, perSecond }, lag) {
    const smooth = strength.map((_, i) => {
        let total = 0;
        for (let d = -lag; d <= lag; d++) total += (strength[i + d] || 0) * Math.exp(-0.5 * (d * 32 / lag) ** 2);
        return total;
    });
    const scale = Math.sqrt(mean(smooth.map(value => value * value))) || 1;
    const score = new Float32Array(strength.length);
    const previous = new Int32Array(strength.length).fill(-1);
    for (let i = 0; i < score.length; i++) {
        let best = i < 2 * lag ? 0 : -Infinity; // a soft beginning has beats too
        for (let j = Math.max(0, i - 2 * lag); j <= i - Math.round(lag / 2); j++) {
            const total = score[j] - 100 * Math.log((i - j) / lag) ** 2;
            if (total > best) [best, previous[i]] = [total, j];
        }
        score[i] = smooth[i] / scale + best;
    }
    let last = score.length - 1;
    for (let i = Math.max(0, score.length - 2 * lag); i < score.length; i++) if (score[i] > score[last]) last = i;
    const beats = [];
    for (let i = last; i >= 0; i = previous[i]) beats.unshift(i / perSecond);
    return beats;
}

// Most recordings keep one tempo, and then an exactly even grid is better than the tracked beats.
function evenBeats({ strength, perSecond }, tracked, seconds) {
    const gaps = tracked.slice(1).map((beat, i) => beat - tracked[i]).sort((a, b) => a - b);
    const typical = gaps[gaps.length >> 1];
    if (!typical) return tracked;
    let best = { score: -Infinity };
    const step = 0.01 * typical / seconds;
    for (let gap = typical * 0.98; gap <= typical * 1.02; gap += step) {
        for (let first = 0; first < gap; first += 0.006) {
            let score = 0;
            let count = 0;
            for (let time = first; time < seconds; time += gap, count++) score += strength[Math.round(time * perSecond)] || 0;
            if (score / count > best.score) best = { score: score / count, gap, first };
        }
    }
    const even = Array.from({ length: Math.ceil((seconds - best.first) / best.gap) }, (_, i) => best.first + i * best.gap);
    // Where the tempo changes, the grid misses the beat. An average over the whole song would hide that.
    const stretches = Math.max(1, Math.round(seconds / TEMPO_CHECK));
    const strengthIn = (beats, i) => mean(beats.filter(beat => Math.floor(beat / seconds * stretches) === i).map(beat => strength[Math.round(beat * perSecond)] || 0));
    const heard = Array.from({ length: stretches }, (_, i) => strengthIn(tracked, i));
    const steady = heard.every((loud, i) => loud < mean(heard) / 4 || strengthIn(even, i) > 0.3 * loud);
    return steady ? even : tracked;
}

// Loud chords between the beats can pass for the beat. The bass shows which is which.
function onTheBass({ bass, perSecond }, beats) {
    const between = beats.map((_, i) => timeOf(beats, i - 0.5)).filter(time => time >= 0);
    const loudness = times => mean(times.map(time => Math.max(...[-1, 0, 1].map(off => bass[Math.round(time * perSecond) + off] || 0))));
    return loudness(between) > 2 * loudness(beats) ? between : beats;
}

// Before the first and after the last beat, the nearest tempo carries on.
export function timeOf(beats, beat) {
    const i = Math.max(0, Math.min(beats.length - 2, Math.floor(beat)));
    return beats[i] + (beat - i) * (beats[i + 1] - beats[i]);
}

// Notes on the beat feel stronger than notes between beats.
const emphasis = beat => beat % 1 === 0 ? 1 : beat % 0.5 === 0 ? 0.85 : 0.6;

export function analyse(samples, rate, sheetBpm) {
    const onsets = findOnsets(samples, rate);
    const beats = onTheBass(onsets, evenBeats(onsets, trackBeats(onsets, beatLag(onsets, sheetBpm)), samples.length / rate));
    const loudestNear = time => {
        const frame = Math.round(time * onsets.perSecond);
        return [frame - 1, frame, frame + 1].reduce((best, i) => (onsets.strength[i] > onsets.strength[best] ? i : best), frame);
    };
    const strengthAt = time => Math.max(0, onsets.strength[loudestNear(time)] || 0);
    // Swing, triplets and live players fall between the quarters of a beat, so a note goes where a sound clearly starts.
    const heardNear = (beat, reach) => {
        const time = timeOf(beats, beat);
        if (beat % 1 === 0) return time;
        const [from, to] = [beat - reach, beat + reach].map(edge => Math.max(0, Math.ceil(timeOf(beats, edge) * onsets.perSecond)));
        let best = from;
        for (let frame = from; frame < to; frame++) if (onsets.strength[frame] > onsets.strength[best]) best = frame;
        return onsets.strength[best] > Math.max(0.5, 2 * strengthAt(time)) ? best / onsets.perSecond : time;
    };
    const times = Array.from({ length: Math.max(0, beats.length - 1) * 4 }, (_, i) => heardNear(i / 4, 1 / 8));
    const ringing = findRinging(samples, rate, onsets.loudest, times);
    const isHeard = ({ time }) => samples.subarray(time * rate, (time + 0.25) * rate).some(value => Math.abs(value) > SILENT * onsets.loudest);
    const candidates = times.map((time, i) => ({
        time, strength: strengthAt(time) * emphasis(i / 4), pitch: onsets.brightness[loudestNear(time)] || 0, hold: ringing[i], heard: true,
    })).filter(isHeard);
    return { samples, rate, beats, strengthAt, heardNear, candidates };
}

const better = (a, b) => (b.score > a.score ? b : a);

// Goes through the recording beat by beat and finds the stretches of the sheet that are played, in their order. In between, the
// band may play something else or leave bars out, but every such break has its price.
function follow(size, length, fit) {
    let best = { score: -Infinity };
    // For every beat of the sheet: the best way to have just played the one before it, and to be in a break before it.
    let playing = Array(size + 1).fill(best);
    let resting = Array(size + 1).fill({ score: 0 }); // the recording can start in the middle of the sheet
    for (let beat = 0; beat < length; beat++) {
        const played = [{ score: -Infinity }];
        const rested = [{ score: 0 }];
        for (let row = 0; row < size; row++) {
            const way = better({ ...resting[row], from: row, beat }, playing[row]);
            const now = { ...way, to: row, score: way.score + fit(row, beat) };
            if (row === size - 1 || beat === length - 1) best = better(best, now);
            played.push(now);
            rested.push([rested[row], beat ? resting[row + 1] : { score: -BREAK }, { score: now.score - BREAK, before: now }].reduce(better));
        }
        playing = played;
        resting = rested;
    }
    const parts = [];
    for (let part = better(best, resting[size]); part; part = part.before) if (part.to >= 0) parts.unshift(part);
    return parts;
}

// Lines sheet music up with the recording: first the place, speed and key in which most notes start as written, then the bars
// that the band added or left out. Long rests are filled from the recording. Without a clear place, only the recording counts.
export function matchSheet(notes, { samples, rate, beats, strengthAt, heardNear, candidates }) {
    const size = 4096;
    const transform = spectrum(size);
    const pitchClasses = Array.from({ length: beats.length * 8 }, (_, i) => {
        const loudness = transform(samples, Math.round(timeOf(beats, i / 8) * rate));
        const classes = Array(12).fill(0);
        for (let bin = 15; bin < 370; bin++) classes[(Math.round(12 * Math.log2(bin * rate / size / 440)) + 129) % 12] += loudness[bin];
        const total = sum(classes) || 1;
        return classes.map(value => value / total);
    });
    // Where a note starts, a sound jumps up and there is more of its pitch than just before.
    const jumps = Array.from({ length: beats.length * 24 }, (_, i) => strengthAt(timeOf(beats, i / 24)));
    const before = Math.ceil(size / rate / (beats.at(-1) - beats[0]) * pitchClasses.length); // so that the two do not overlap
    const rises = pitchClasses.map((classes, i) => classes.map((value, pitch) => value - (pitchClasses[i - before]?.[pitch] ?? 1 / 12)));
    const jumpAt = beat => jumps[Math.round(beat * 24)];
    const riseAt = (beat, pitches, key) => {
        const rise = rises[Math.round(beat * 8)];
        let total = 0;
        for (const pitch of pitches) total += rise[(pitch + key) % 12] ?? 0;
        return total / pitches.length;
    };

    const chords = [...groupBy(notes, note => note.beat)].map(([beat, chord]) => (
        { beat, pitches: chord.map(({ pitch }) => pitch), length: Math.max(...chord.map(({ length }) => length)) }));
    const fits = [];
    for (const stretch of [0.5, 1, 2]) {
        for (let start = -8; start < beats.length; start += 0.25 * stretch) {
            let jump = 0;
            const rise = Array(12).fill(0); // in every key, because bands often play in another one than the sheet
            let inside = 0;
            for (const { beat, pitches } of chords) {
                const at = beat * stretch + start;
                if (at < 0 || at >= beats.length - 1) continue;
                jump += jumpAt(at);
                for (let key = 0; key < 12; key++) rise[key] += riseAt(at, pitches, key);
                inside++;
            }
            if (inside > chords.length * 0.6) fits.push(...rise.map((total, key) => ({ stretch, start, key, jump, rise: total, score: 0 })));
        }
    }
    for (const what of ['jump', 'rise']) {
        const values = fits.map(fit => fit[what]);
        const [middle, scale] = [mean(values), spread(values)];
        for (const fit of fits) fit.score += (fit[what] - middle) / scale;
    }
    const best = fits.reduce(better, { score: 0 });
    if (best.score < SURE) return { candidates, sure: false };

    const rows = []; // the chords of every beat
    for (const chord of chords) {
        const at = chord.beat * best.stretch + (best.start + 8) % 1;
        (rows[Math.floor(at)] ??= []).push({ ...chord, into: at % 1 });
    }
    const onQuarters = jumps.filter((_, i) => i % 6 === 0);
    const [usualJump, jumpScale, riseScale] = [mean(onQuarters), spread(onQuarters), spread(rises.flat())];
    const fitOfRow = (row, beat) => sum((rows[row] ?? []).map(({ pitches, into }) => (
        (jumpAt(beat + into) - usualJump) / jumpScale + riseAt(beat + into, pitches, best.key) / riseScale)));
    const written = follow(rows.length, beats.length - 1, fitOfRow).flatMap(({ from, to, beat }) => (
        rows.slice(from, to + 1).flatMap((row, i) => row.map(({ beat: sheetBeat, pitches, length, into }) => {
            const time = heardNear(beat + i + into, best.stretch / 8);
            return {
                time,
                strength: (0.5 + strengthAt(time)) * emphasis(sheetBeat),
                pitch: Math.max(...pitches),
                hold: length >= 1.5 ? timeOf(beats, beat + i + into + length * best.stretch) - time : 0,
            };
        }))));
    const between = candidates.filter(({ time, strength }) => strength > 0 && written.every(note => Math.abs(note.time - time) > REST));
    return { candidates: [...written, ...between].sort((a, b) => a.time - b.time), sure: true };
}

// Picks the longest and then the strongest notes for a difficulty and spreads them over its lanes: higher sounds go further right.
export function makeChart(candidates, lanes, busy = 1) {
    const { rate, gap } = DENSITY[lanes];
    const picked = [];
    // Every note keeps some time to itself. Returns false if part of it is taken.
    const pick = (note, seconds) => {
        const end = note.time + seconds - 1e-6;
        const free = picked.every(other => note.time >= other.end || other.time >= end);
        if (free) picked.push({ ...note, end });
        return free;
    };
    // A long note in sheet music can have the melody above it, so only long notes heard in the recording go first.
    const isLong = ({ hold = 0, heard }) => heard && hold >= SHORTEST_HOLD + LETTING_GO;
    const stretches = groupBy(candidates.filter(note => note.strength > 0.2 || isLong(note)), ({ time }) => Math.floor(time / STRETCH));
    for (const stretch of stretches.values()) {
        let held = 0;
        for (const note of stretch.filter(isLong).sort((a, b) => b.hold - a.hold)) {
            const seconds = Math.min(note.hold, MOST_HELD);
            if (held + seconds <= MOST_HELD && pick(note, Math.max(seconds, gap / busy))) held += seconds;
        }
        let left = Math.round(rate * busy * (STRETCH - held));
        for (const note of stretch.sort((a, b) => b.strength - a.strength)) {
            if (left <= 0) break;
            if (note.strength > 0.2 && pick(note, gap / busy)) left--;
        }
    }
    picked.sort((a, b) => a.time - b.time);
    const accent = picked.map(({ strength }) => strength).sort((a, b) => b - a)[Math.floor(picked.length / 5)];

    return picked.map(({ time, strength, pitch, hold = 0 }, i) => {
        const nearby = picked.slice(Math.max(0, i - 8), i + 9);
        const lower = nearby.filter(other => other.pitch < pitch).length;
        const same = nearby.filter(other => other.pitch === pitch).length;
        const lane = Math.min(lanes - 1, Math.floor((lower + same / 2) / nearby.length * lanes));
        const pressed = [lane];
        if (lanes > 1 && strength > accent) pressed.push(lane + 1 < lanes ? lane + 1 : lane - 1);
        const row = [Math.round(time * 1000) / 1000, pressed.sort()];
        const room = (picked[i + 1]?.time ?? Infinity) - time - LETTING_GO;
        const held = Math.round(Math.min(hold, room) * 100) / 100;
        return held >= SHORTEST_HOLD ? [...row, held] : row;
    });
}
