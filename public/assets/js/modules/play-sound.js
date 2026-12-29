// Guitar tones for Guitar Mode. They come from another website, so they are fetched only when the mode is chosen.

const SCRIPTS = [
    'https://surikov.github.io/webaudiofont/npm/dist/WebAudioFontPlayer.js',
    'https://surikov.github.io/webaudiofontdata/sound/0300_LesPaul_sf2.js',
];
const GUITAR = '_tone_0300_LesPaul_sf2';
const NOTES = [50, 52, 53, 55, 57]; // D, E, F, G and A, one for each lane

let context;
let player;

const addScript = src => new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = resolve;
    script.onerror = () => {
        script.remove();
        reject(new Error('The guitar sounds could not be downloaded. Check your connection, or play Song Mode.'));
    };
    document.head.append(script);
});

// Call this from a click, or the browser keeps the sound off.
export async function loadGuitar() {
    context ??= new (window.AudioContext || window.webkitAudioContext)();
    context.resume();
    if (player) return;
    await Promise.all(SCRIPTS.map(addScript));
    const loading = new window.WebAudioFontPlayer();
    // Lets a note ring for as long as its key is held.
    for (const zone of window[GUITAR].zones) zone.ahdsr = false;
    loading.loader.decodeAfterLoading(context, GUITAR);
    await new Promise(resolve => loading.loader.waitLoad(resolve));
    player = loading;
}

const ringing = [];

export function playTone(lane) {
    if (context.state !== 'running') context.resume().catch(() => {}); // a phone call can stop it
    stopTone(lane);
    ringing[lane] = player.queueWaveTable(context, context.destination, window[GUITAR], 0, NOTES[lane], 999, true);
}

export function stopTone(lane) {
    ringing[lane]?.cancel();
    ringing[lane] = null;
}
