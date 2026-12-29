import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { DOMParser } from 'linkedom';
import { partNotes, readSheet } from './sheet-music.js';

globalThis.DOMParser = DOMParser;

const note = (pitch, length, extra) => ({ pitch, length, ...extra });
const rest = length => ({ length });
const beats = measures => partNotes(measures).map(({ beat, pitch }) => [beat, pitch]);

test('rests take time but are not notes', () => {
    assert.deepEqual(beats([{ items: [note(60, 1), rest(1), note(62, 2)] }]), [[0, 60], [2, 62]]);
});

test('chord notes start together', () => {
    assert.deepEqual(beats([{ items: [note(60, 1), note(64, 1, { chord: true }), note(62, 1)] }]), [[0, 60], [0, 64], [1, 62]]);
});

test('a tied note is one longer note, even across a bar line', () => {
    const notes = partNotes([{ items: [rest(3), note(60, 1)] }, { items: [note(60, 2, { tied: true }), note(62, 2)] }]);
    assert.deepEqual(notes, [{ beat: 3, length: 3, pitch: 60 }, { beat: 6, length: 2, pitch: 62 }]);
});

test('a second voice is written over the same bar', () => {
    assert.deepEqual(beats([{ items: [note(72, 4), { move: -4 }, note(48, 2), note(50, 2)] }, { items: [note(74, 4)] }]),
        [[0, 48], [0, 72], [2, 50], [4, 74]]);
});

test('repeats and first/second endings are played out', () => {
    const bar = (pitch, extra) => ({ items: [note(pitch, 4)], ...extra });
    const order = beats([bar(1), bar(2, { repeatStart: true }), bar(3, { endings: [1], repeatEnd: 2 }), bar(4, { endings: [2] }), bar(5, { repeatEnd: 2 }), bar(6)]);
    assert.deepEqual(order.map(([, pitch]) => pitch), [1, 2, 3, 2, 4, 5, 5, 6]);
    assert.deepEqual(order.at(-1), [28, 6]);
});

test('a written score becomes the notes that sound', async () => {
    const note = (step, octave, duration, extra = '') => `<note>${extra}<pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>${duration}</duration></note>`;
    const sheet = await readSheet(new File([`<score-partwise>
        <work><work-title>Test &amp; Tune</work-title></work>
        <part-list><score-part id="P1"><part-name>Clarinet</part-name></score-part></part-list>
        <part id="P1"><measure number="1">
            <attributes><divisions>2</divisions><transpose><chromatic>-2</chromatic></transpose></attributes>
            <sound tempo="90"/>
            ${note('D', 4, 2)}<note><rest/><duration>1</duration></note>${note('E', 4, 1)}
            <note><grace/><pitch><step>B</step><octave>6</octave></pitch></note>
            ${note('A', 5, 2, '<cue/>')}
            ${note('G', 4, 4)}${note('B', 4, 4, '<chord/>')}
            <backup><duration>10</duration></backup><forward><duration>4</duration></forward>${note('D', 3, 4)}
        </measure></part></score-partwise>`], 'tune.musicxml'));
    assert.deepEqual([sheet.title, sheet.bpm, sheet.parts[0].name], ['Test & Tune', 90, 'Clarinet']);
    assert.deepEqual(sheet.parts[0].notes, [
        { beat: 0, length: 1, pitch: 60 },
        { beat: 1.5, length: 0.5, pitch: 62 },
        { beat: 2, length: 2, pitch: 48 },
        { beat: 3, length: 2, pitch: 65 },
        { beat: 3, length: 2, pitch: 69 },
    ]);
});

test('a file that is not sheet music is refused with a clear message', async () => {
    await assert.rejects(readSheet(new File(['hello'], 'notes.txt')), /not sheet music/);
    await assert.rejects(readSheet(new File([new Uint8Array([0x50, 0x4b, 3, 4])], 'broken.mxl')), /damaged/);
});

// The smallest .mxl: a zip with one compressed file in it.
function zipped(name, text) {
    const data = deflateRawSync(text);
    const path = Buffer.from(name);
    const [local, entry, end] = [Buffer.alloc(30), Buffer.alloc(46), Buffer.alloc(22)];
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(path.length, 26);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(path.length, 28);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(30 + path.length + data.length, 16);
    return new File([local, path, data, entry, path, end], 'song.mxl');
}

test('a compressed score is unpacked, and the part with the tune is suggested', async () => {
    const note = '<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration></note>';
    const { parts, suggested } = await readSheet(zipped('score.xml', `<score-partwise>
        <part-list>
            <score-part id="P1"><part-name>drums</part-name></score-part>
            <score-part id="P2"><part-name>lead guitar</part-name></score-part>
        </part-list>
        <part id="P1"><measure>${note.repeat(4)}</measure></part>
        <part id="P2"><measure>${note.repeat(2)}</measure></part></score-partwise>`));
    assert.deepEqual(parts.map(({ name, notes }) => [name, notes.length]), [['drums', 4], ['lead guitar', 2]]);
    assert.equal(suggested, 1);
});
