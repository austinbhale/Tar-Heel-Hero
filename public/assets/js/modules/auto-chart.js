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
const TEMPO_CHECK = 20; // seconds of song that must fit an even beat, one stretch after the other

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
    return { strength: strength.map(value => (value - middle) / scale), brightness, bass, perSecond: rate / HOP };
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
    if (sheetBpm) return best;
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
        let best = 0;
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
    const candidates = [];
    for (let beat = 0; beat < beats.length - 1; beat += 0.25) {
        const time = timeOf(beats, beat);
        candidates.push({ time, strength: strengthAt(time) * emphasis(beat), pitch: onsets.brightness[loudestNear(time)] || 0 });
    }
    return { samples, rate, beats, strengthAt, candidates };
}

// Lines sheet music up with the recording by trying every start and comparing onsets and pitches.
// Long rests are filled from the recording. `sure` is false when a second position fits almost as well.
// shortcut: assumes the band plays the score straight through, needs true alignment if a tempo-drifting song loses a beat
export function matchSheet(notes, { samples, rate, beats, strengthAt, candidates }) {
    const size = 4096;
    const transform = spectrum(size);
    const steps = 8;
    const pitchClasses = Array.from({ length: beats.length * steps }, (_, i) => {
        const loudness = transform(samples, Math.round(timeOf(beats, i / steps) * rate));
        const classes = new Float32Array(12);
        for (let bin = 15; bin < 370; bin++) classes[(Math.round(12 * Math.log2(bin * rate / size / 440)) + 129) % 12] += loudness[bin];
        const total = sum(classes) || 1;
        return classes.map(value => value / total);
    });

    const fits = [];
    for (const stretch of [0.5, 1, 2]) {
        for (let start = -8; start < beats.length; start += 0.25 * stretch) {
            let onset = 0;
            let pitch = 0;
            let inside = 0;
            for (const note of notes) {
                const beat = note.beat * stretch + start;
                if (beat < 0 || beat >= beats.length - 1) continue;
                onset += strengthAt(timeOf(beats, beat));
                pitch += (pitchClasses[Math.round(beat * steps)]?.[note.pitch % 12] ?? 0) - 1 / 12;
                inside++;
            }
            if (inside > notes.length * 0.6) fits.push({ stretch, start, onset, pitch });
        }
    }
    if (!fits.length) return { candidates, sure: false };
    const [onset, pitch] = ['onset', 'pitch'].map(key => {
        const values = fits.map(fit => fit[key]);
        return { middle: mean(values), scale: spread(values) };
    });
    for (const fit of fits) fit.score = (fit.onset - onset.middle) / onset.scale + (fit.pitch - pitch.middle) / pitch.scale;
    fits.sort((a, b) => b.score - a.score);
    const [best] = fits;
    const rival = fits.find(fit => fit.stretch !== best.stretch || Math.abs(fit.start - best.start) > 0.5);

    const together = groupBy(notes, note => note.beat);
    const written = [...together].map(([sheetBeat, chord]) => {
        const beat = sheetBeat * best.stretch + best.start;
        const time = timeOf(beats, beat);
        const length = Math.max(...chord.map(note => note.length));
        return {
            time,
            strength: (0.5 + strengthAt(time)) * emphasis(sheetBeat),
            pitch: Math.max(...chord.map(note => note.pitch)),
            hold: length >= 1.5 ? timeOf(beats, beat + length * best.stretch) - time : 0,
        };
    }).filter(({ time }) => time >= 0 && time < samples.length / rate);
    const between = candidates.filter(({ time, strength }) => strength > 0 && written.every(note => Math.abs(note.time - time) > REST));
    return { candidates: [...written, ...between].sort((a, b) => a.time - b.time), sure: !rival || best.score - rival.score >= 1 };
}

// Picks the strongest notes for a difficulty and spreads them over its lanes: higher sounds go further right.
export function makeChart(candidates, lanes, busy = 1) {
    const { rate, gap } = DENSITY[lanes];
    const closest = gap / busy - 1e-6;
    const picked = [];
    const stretches = groupBy(candidates.filter(({ strength }) => strength > 0.2), ({ time }) => Math.floor(time / STRETCH));
    for (const stretch of stretches.values()) {
        let left = Math.round(rate * busy * STRETCH);
        for (const note of stretch.sort((a, b) => b.strength - a.strength)) {
            if (!left) break;
            if (picked.some(({ time }) => Math.abs(time - note.time) < closest)) continue;
            picked.push(note);
            left--;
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
        const room = (picked[i + 1]?.time ?? Infinity) - time - 0.3;
        const held = Math.round(Math.min(hold, room) * 100) / 100;
        return held >= 0.5 ? [...row, held] : row;
    });
}
