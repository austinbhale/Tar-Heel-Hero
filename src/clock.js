// Tells which second of the song is being heard. The sound leads, and the computer's own clock
// fills in between its updates, so notes move smoothly and arrive on the beat at any frame rate.

const SLACK = 0.1; // seconds the notes may differ from the sound before they jump or wait

export class SongClock {
    // offset: seconds between the browser playing a sound and the player hearing it.
    // from: where to start. Negative values are a lead-in. Without audio, time simply runs.
    // onBlocked: called when the browser refuses to play sound before a click.
    constructor({ audio, rate = 1, offset = 0, from = 0, onBlocked = () => {} }) {
        Object.assign(this, { audio, rate, onBlocked, delay: offset * rate, position: from, playing: false, unheard: 0 });
        if (audio) audio.currentTime = Math.max(0, from);
    }

    get time() {
        return this.position - this.delay;
    }

    // Call every frame with its timestamp in milliseconds. The first call starts the clock, also after a pause.
    tick(now) {
        const step = Math.max(0, now - (this.last ?? now)) / 1000 * this.rate;
        const next = this.position + step;
        const follow = this.audio && next >= 0 && !this.audio.ended;
        this.last = now;
        // If the sound is behind, the notes wait. They never run backwards.
        this.position = follow ? Math.max(this.position, this.nearSound(next, step)) : next;
        return this.time;
    }

    nearSound(position, step) {
        if (!this.playing) {
            this.playing = true;
            this.audio.play().catch(({ name }) => name === 'NotAllowedError' && this.onBlocked());
        }
        const heard = this.audio.currentTime;
        this.unheard += step;
        // Some browsers update the position only every few frames, so an unchanged value says nothing new.
        if (heard !== this.heard) {
            const drift = heard - position;
            position += drift > SLACK ? drift : drift * (1 - Math.exp(-this.unheard / SLACK));
            this.heard = heard;
            this.unheard = 0;
        }
        return Math.min(position, heard + SLACK);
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
