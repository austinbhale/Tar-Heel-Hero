// Wraps samples (-1 to 1, one channel) in a WAV file. Browsers can start those from any moment exactly, unlike MP3s.
export function toWav(samples, rate) {
    const header = new DataView(new ArrayBuffer(44));
    const text = (at, letters) => [...letters].forEach((letter, i) => header.setUint8(at + i, letter.charCodeAt(0)));
    const size = samples.length * 2;
    text(0, 'RIFF');
    header.setUint32(4, 36 + size, true);
    text(8, 'WAVEfmt ');
    header.setUint32(16, 16, true);
    header.setUint16(20, 1, true); // uncompressed
    header.setUint16(22, 1, true); // one channel
    header.setUint32(24, rate, true);
    header.setUint32(28, rate * 2, true);
    header.setUint16(32, 2, true);
    header.setUint16(34, 16, true);
    text(36, 'data');
    header.setUint32(40, size, true);
    const values = new Int16Array(samples.length);
    for (let i = 0; i < values.length; i++) values[i] = Math.max(-1, Math.min(1, samples[i])) * 32767;
    return new Blob([header, values], { type: 'audio/wav' });
}
