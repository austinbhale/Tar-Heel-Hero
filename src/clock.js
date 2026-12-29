// Tells which second of the song is being heard. The sound leads, and the computer's own clock
// fills in between its updates, so notes move smoothly and arrive on the beat at any frame rate.

const SLACK = 0.1; // seconds the notes may differ from the sound before they jump or wait
const CALM = 0.5; // seconds to even out less than that. Positions are a little off, and following each one shakes the notes.
const startDelays = new WeakMap(); // seconds from play() to the first sound, by audio element. Every start measures it for the next one.

export class SongClock {
    // offset: seconds between the browser playing a sound and the player hearing it.
    // from: where to start. Negative values are a lead-in. Without audio, time simply runs.
    // onBlocked: called when the browser refuses to play sound before a click.
    constructor({ audio, rate = 1, offset = 0, from = 0, onBlocked = () => {} }) {
        Object.assign(this, { audio, rate, onBlocked, delay: offset * rate, position: from, playing: false });
        if (audio) audio.currentTime = Math.max(0, from);
    }

    get time() {
        return this.position - this.delay;
    }

    get startDelay() {
        return startDelays.get(this.audio) ?? 0.05;
    }

    // Call every frame with its timestamp in milliseconds. The first call starts the clock, also after a pause.
    tick(now) {
        const step = Math.max(0, now - (this.last ?? now)) / 1000 * this.rate;
        const next = this.position + step;
        const follow = this.audio && next >= -this.startDelay && !this.audio.ended;
        this.last = now;
        // If the sound is behind, the notes wait. They never run backwards.
        this.position = follow ? Math.max(this.position, this.nearSound(next, step)) : next;
        return this.time;
    }

    nearSound(position, step) {
        if (!this.playing) {
            Object.assign(this, { playing: true, from: this.audio.currentTime, run: -step, leeway: step, drift: 0 });
            this.audio.play().catch(({ name }) => name === 'NotAllowedError' && this.onBlocked());
        }
        this.run += step;
        // Notes on their way arrive together with the sound, up to one frame early, and notes that stood still wait for it.
        if (this.run < this.startDelay) return Math.min(position, this.from + this.run + this.leeway - this.startDelay);
        const heard = this.audio.currentTime;
        // Some browsers update the position only every few frames, so an unchanged value says nothing new.
        if (heard !== this.heard) this.drift = heard - position;
        this.heard = heard;
        const part = this.drift > SLACK ? this.drift : this.drift * (1 - Math.exp(-step / CALM));
        this.drift -= part;
        const time = Math.min(position + part, heard + SLACK);
        if (this.run >= 2 && this.run - step < 2) startDelays.set(this.audio, Math.min(0.3, this.run - (time - this.from)));
        return time;
    }

    pause() {
        this.playing = false;
        this.last = undefined;
        this.audio?.pause();
    }

    // The second of the song at which a key, touch or button event happened.
    at(moment) {
        return this.time + (moment - (this.last ?? moment)) / 1000 * this.rate;
    }
}
