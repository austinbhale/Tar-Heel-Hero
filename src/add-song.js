// "Add your own song": turns a recording, and sheet music if there is any, into a playable song.
import { analyse, makeChart, matchSheet } from './auto-chart.js';
import { LEVELS } from './gameplay.js';
import { readSongFile } from './music-data.js';
import { readSheet } from './sheet-music.js';

export const RATE = 22050;
const LONGEST = 15 * 60;

// Unpacking a long recording takes gigabytes, so refuse it before that. This length can be a rough guess or missing.
async function seemsTooLong(recording) {
    const audio = new Audio(URL.createObjectURL(recording));
    const seconds = await new Promise(resolve => {
        audio.onloadedmetadata = () => resolve(audio.duration);
        audio.onerror = () => resolve(0);
        setTimeout(resolve, 2000, 0);
    });
    URL.revokeObjectURL(audio.src);
    return seconds > 2 * LONGEST && seconds !== Infinity;
}

// The recording as one channel of samples.
export async function decode(recording) {
    const tooLong = new Error('Songs can be up to 15 minutes long.');
    if (await seemsTooLong(recording)) throw tooLong;
    const decoder = new OfflineAudioContext(1, 1, RATE);
    const sound = await recording.arrayBuffer().then(bytes => decoder.decodeAudioData(bytes)).catch(() => {
        throw new Error('This browser cannot read that music file. Try an MP3 or a WAV file.');
    });
    if (sound.duration > LONGEST) throw tooLong;
    const samples = sound.getChannelData(0);
    for (let channel = 1; channel < sound.numberOfChannels; channel++) {
        const other = sound.getChannelData(channel);
        // In a few files one side is the mirror image of the other, and the sum of the two would be silence.
        const mirrored = other.reduce((total, value, i) => total + value * samples[i] + 0.4 * (value ** 2 + samples[i] ** 2), 0) < 0;
        other.forEach((value, i) => { samples[i] += mirrored ? -value : value; });
    }
    return samples.map(value => value / sound.numberOfChannels);
}

const makeCharts = candidates => Object.fromEntries(Object.keys(LEVELS).map(lanes => [lanes, makeChart(candidates, lanes)]));

async function songFromMusic(music, sheet, part) {
    const samples = await decode(music);
    let heard = analyse(samples, RATE);
    let { candidates, sure } = sheet ? matchSheet(sheet.parts[part].notes, heard) : { candidates: heard.candidates, sure: true };
    if (!sure && sheet.bpm) {
        // The beat may have been misheard, and the sheet knows the tempo.
        const again = analyse(samples, RATE, sheet.bpm);
        const found = matchSheet(sheet.parts[part].notes, again);
        if (found.sure) [heard, candidates, sure] = [again, found.candidates, true];
    }
    const name = music.name.replace(/\.[^.]*$/, '').replaceAll('_', ' ');
    const [, artist, title] = name.match(/^(.+?) - (.+)$/) ?? [null, sheet?.artist ?? '', sheet?.title || name];
    return { song: { title, artist, beats: heard.beats, charts: makeCharts(candidates), candidates, audio: music }, sure };
}

async function songFromFile(file) {
    const song = await readSongFile(file);
    await decode(song.audio); // a song that will not open could never be deleted
    return { song, sure: true };
}

// Resolves with { song, sure }, or nothing when cancelled. sure is false if the sheet did not fit the recording and was not used.
export function askForSong() {
    const [dialog, form, message, partChoice] = ['add-dialog', 'add-form', 'add-message', 'add-part'].map(id => document.getElementById(id));
    const { music, sheet: sheetFile, part } = form.elements;
    const listening = new AbortController();
    const on = (target, type, handler) => target.addEventListener(type, handler, { signal: listening.signal });
    let reading; // the sheet music, which may still be loading
    let busy = false;
    let result;

    form.reset();
    partChoice.hidden = true;
    message.textContent = '';
    dialog.showModal();
    return new Promise(resolve => {
        on(document.getElementById('add-cancel'), 'click', () => dialog.close());
        on(dialog, 'close', () => {
            listening.abort();
            resolve(result);
        });
        on(sheetFile, 'change', async () => {
            const [file] = sheetFile.files;
            message.textContent = '';
            partChoice.hidden = true;
            reading = file && readSheet(file);
            try {
                const sheet = await reading;
                if (!sheet) return;
                part.replaceChildren(...sheet.parts.map(({ name }, i) => new Option(name, i, false, i === sheet.suggested)));
                partChoice.hidden = false;
            } catch (error) {
                message.textContent = error.message;
                sheetFile.value = '';
                reading = undefined;
            }
        });
        on(form, 'submit', async event => {
            event.preventDefault();
            if (busy) return;
            busy = true;
            const [file] = music.files;
            message.textContent = 'Listening to the song. This can take a few seconds.';
            // Lets the message appear before the work keeps the page busy.
            await new Promise(ready => setTimeout(ready, 50));
            try {
                const sheet = await reading;
                const made = /\.json$/i.test(file.name) ? await songFromFile(file) : await songFromMusic(file, sheet, part.value);
                if (listening.signal.aborted) return; // cancelled, and the dialog may be open again
                result = made;
                dialog.close();
            } catch (error) {
                if (!listening.signal.aborted) message.textContent = error.message;
            }
            busy = false;
        });
    });
}
