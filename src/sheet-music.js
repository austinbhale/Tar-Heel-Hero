// Reads MusicXML (.musicxml, .xml) and compressed MusicXML (.mxl) into notes counted in beats.

const STEPS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

// The order the bars are really played in, following repeats and first/second endings.
// shortcut: D.C., D.S. and coda jumps are not followed, add them if a score that uses them is imported
function playOrder(measures) {
    const order = [];
    let start = 0;
    let pass = 1;
    for (let i = 0; i < measures.length; i++) {
        const { repeatStart, repeatEnd, endings } = measures[i];
        const newSection = repeatStart || (!endings && measures[i - 1]?.endings);
        if (newSection && i !== start) [start, pass] = [i, 1];
        if (endings && !endings.includes(pass)) continue;
        order.push(measures[i]);
        if (!repeatEnd) continue;
        if (pass < repeatEnd) {
            pass++;
            i = start - 1;
        } else {
            [start, pass] = [i + 1, 1];
        }
    }
    return order;
}

// measures: [{ items: [{ pitch, length, chord, tied } | { length } for a rest | { move }], repeatStart, repeatEnd, endings }]
export function partNotes(measures) {
    const notes = [];
    const latest = new Map();
    let barStart = 0;
    for (const { items } of playOrder(measures)) {
        let now = barStart;
        let chordStart = barStart;
        let barEnd = barStart;
        for (const { move, pitch, length, chord, tied } of items) {
            if (move) {
                now += move;
            } else {
                const beat = chord ? chordStart : now;
                const before = latest.get(pitch);
                if (tied && before && Math.abs(before.beat + before.length - beat) < 0.01) {
                    before.length += length;
                } else if (pitch !== undefined) {
                    const note = { beat, length, pitch };
                    notes.push(note);
                    latest.set(pitch, note);
                }
                if (!chord) {
                    chordStart = now;
                    now += length;
                }
            }
            barEnd = Math.max(barEnd, now);
        }
        barStart = barEnd;
    }
    return notes.sort((a, b) => a.beat - b.beat || a.pitch - b.pitch);
}

async function unzipScore(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let end = bytes.length - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error('This .mxl file is damaged.');
    let at = view.getUint32(end + 16, true);
    for (let files = view.getUint16(end + 10, true); files > 0; files--) {
        const nameLength = view.getUint16(at + 28, true);
        const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
        if (/\.(musicxml|xml)$/i.test(name) && !name.startsWith('META-INF')) {
            const local = view.getUint32(at + 42, true);
            const from = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
            const file = new Blob([bytes.subarray(from, from + view.getUint32(at + 20, true))]);
            const compressed = view.getUint16(at + 10, true) !== 0;
            return new Response(compressed ? file.stream().pipeThrough(new DecompressionStream('deflate-raw')) : file).text();
        }
        at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
    throw new Error('This .mxl file has no score inside.');
}

const number = (element, tag) => Number(element.querySelector(tag)?.textContent ?? 0);

function readMeasures(part) {
    let divisions = 1;
    let transpose = 0; // clarinets, capos and the like sound higher or lower than written
    let endings;
    return [...part.querySelectorAll('measure')].map(measure => {
        const bar = { items: [] };
        let endingStops = false;
        for (const element of measure.children) {
            const length = number(element, 'duration') / divisions;
            if (element.tagName === 'attributes') {
                divisions = number(element, 'divisions') || divisions;
                if (element.querySelector('transpose')) transpose = number(element, 'chromatic');
            } else if (element.tagName === 'backup') {
                bar.items.push({ move: -length });
            } else if (element.tagName === 'forward') {
                bar.items.push({ move: length });
            } else if (element.tagName === 'barline') {
                const repeat = element.querySelector('repeat');
                const ending = element.querySelector('ending');
                if (repeat?.getAttribute('direction') === 'forward') bar.repeatStart = true;
                if (repeat?.getAttribute('direction') === 'backward') bar.repeatEnd = Math.min(99, Number(repeat.getAttribute('times')) || 2);
                if (ending?.getAttribute('type') === 'start') endings = ending.getAttribute('number').split(/[ ,]+/).map(Number);
                else if (ending) endingStops = true;
            } else if (element.tagName === 'note' && !element.querySelector('grace')) {
                // A cue shows what somebody else plays meanwhile, so it only takes time.
                const step = element.querySelector('cue') ? undefined : element.querySelector('pitch > step')?.textContent;
                bar.items.push({
                    length,
                    pitch: step && 12 * (number(element, 'octave') + 1) + STEPS[step] + number(element, 'alter') + transpose,
                    chord: Boolean(element.querySelector('chord')),
                    tied: Boolean(element.querySelector('tie[type="stop"]')),
                });
            }
        }
        if (endings) bar.endings = endings;
        if (endingStops) endings = undefined;
        return bar;
    });
}

export async function readSheet(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const zipped = bytes[0] === 0x50 && bytes[1] === 0x4b;
    const xml = new DOMParser().parseFromString(zipped ? await unzipScore(bytes) : new TextDecoder().decode(bytes), 'application/xml');
    if (!xml.querySelector('score-partwise')) throw new Error(`${file.name} is not sheet music this game can read. Export it as MusicXML (.mxl or .musicxml).`);
    const text = selector => xml.querySelector(selector)?.textContent.trim() ?? '';
    const parts = [...xml.querySelectorAll('part')].map((part, i) => ({
        name: text(`score-part[id="${part.id}"] > part-name`) || `Part ${i + 1}`,
        notes: partNotes(readMeasures(part)),
    })).filter(({ notes }) => notes.length);
    if (!parts.length) throw new Error(`${file.name} has no notes in it.`);
    const tune = [/lead|melody|solo/i, /voice|vocal/i, /guitar/i].map(name => parts.find(part => name.test(part.name))).find(Boolean)
        ?? parts.reduce((most, part) => (part.notes.length > most.notes.length ? part : most));
    return {
        title: text('work-title') || text('movement-title'),
        artist: text('creator[type="composer"]'),
        bpm: Number(xml.querySelector('sound[tempo]')?.getAttribute('tempo')) || undefined,
        parts,
        suggested: parts.indexOf(tune),
    };
}
