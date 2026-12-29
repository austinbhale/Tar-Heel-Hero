import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SongClock } from './clock.js';

// Behaves like a browser's audio element: sound starts a little after play(), and the position may move in steps.
class PretendAudio {
    constructor({ startDelay = 0.07, step = 0, length = 1000 } = {}) {
        Object.assign(this, { startDelay, step, length, playbackRate: 1, real: 0, ended: false, stalled: false });
    }
    play() {
        this.waiting = this.startDelay;
        this.playing = true;
        return Promise.resolve();
    }
    pause() {
        this.playing = false;
    }
    advance(seconds) {
        if (!this.playing || this.stalled) return;
        const heard = Math.max(0, seconds - this.waiting);
        this.waiting = Math.max(0, this.waiting - seconds);
        this.real = Math.min(this.length, this.real + heard * this.playbackRate);
        this.ended = this.real === this.length;
        this.playing = !this.ended;
    }
    get currentTime() {
        return this.step ? Math.floor(this.real / this.step) * this.step : this.real;
    }
    set currentTime(value) {
        this.real = value;
        this.ended = false;
    }
}

// Runs the clock frame by frame. `each` sees every frame and may change things.
function play(clock, audio, { fps = 60, seconds = 10, from = 0, each = () => {} } = {}) {
    let previous = -Infinity;
    for (let frame = 0; frame <= seconds * fps; frame++) {
        const now = from + frame * 1000 / fps;
        if (frame) audio?.advance(1 / fps);
        const time = clock.tick(now);
        assert.ok(time >= previous, `time ran backwards at frame ${frame}`);
        each(time, now, time - previous);
        previous = time;
    }
    return clock.time;
}

const near = (actual, expected, allowed) => assert.ok(Math.abs(actual - expected) <= allowed, `${actual} is not within ${allowed} of ${expected}`);

test('the song is at the same second on every screen', () => {
    for (const fps of [15, 30, 60, 144, 240]) {
        const audio = new PretendAudio();
        play(new SongClock({ audio, from: -3 }), audio, { fps, seconds: 10 });
        near(audio.real, 7, 0.08);
        const clock = new SongClock({ audio: new PretendAudio(), from: -3 });
        near(play(clock, clock.audio, { fps, seconds: 10 }), clock.audio.real, 0.005);
    }
});

test('a browser that reports the position in steps neither jerks the notes nor holds them back', () => {
    const audio = new PretendAudio({ step: 0.046 });
    let frames = 0;
    let error = 0;
    play(new SongClock({ audio, from: 0 }), audio, {
        each(time, now, moved) {
            if (now < 2000) return;
            assert.ok(moved > 0.004 && moved < 0.03, `moved ${moved}s in one frame`);
            error += audio.real - time;
            frames++;
        },
    });
    near(error / frames, 0, 0.02);
});

test('when the sound stalls the notes wait for it', () => {
    const audio = new PretendAudio();
    const clock = new SongClock({ audio, from: 0 });
    play(clock, audio, { seconds: 3 });
    audio.stalled = true;
    const stalledAt = audio.real;
    near(play(clock, audio, { from: 3000, seconds: 4 }), stalledAt, 0.101);
    audio.stalled = false;
    near(play(clock, audio, { from: 7000, seconds: 2 }), audio.real, 0.005);
});

test('pausing before the music starts keeps notes and music together', () => {
    const audio = new PretendAudio();
    const clock = new SongClock({ audio, from: -3 });
    play(clock, audio, { seconds: 1 });
    clock.pause();
    assert.equal(audio.real, 0);
    play(clock, audio, { from: 60000, seconds: 5 });
    near(clock.time, audio.real, 0.005);
    near(audio.real, 3, 0.05);
});

test('pausing in the middle picks up at the same second', () => {
    const audio = new PretendAudio();
    const clock = new SongClock({ audio, from: 0 });
    play(clock, audio, { seconds: 5 });
    clock.pause();
    assert.equal(audio.playing, false);
    const pausedAt = clock.time;
    near(clock.tick(90000), pausedAt, 0.001);
    play(clock, audio, { from: 90000, seconds: 3 });
    near(clock.time, audio.real, 0.005);
});

test('practice at half speed follows the slower music', () => {
    const audio = new PretendAudio();
    const clock = new SongClock({ audio, rate: 0.5, from: -1 });
    audio.playbackRate = 0.5;
    play(clock, audio, { seconds: 10 });
    near(clock.time, audio.real, 0.005);
    near(audio.real, 4, 0.05);
});

test('late sound moves the notes later by the same amount', () => {
    const audio = new PretendAudio();
    const clock = new SongClock({ audio, offset: 0.2, from: 0 });
    play(clock, audio, { seconds: 5 });
    near(clock.time, audio.real - 0.2, 0.005);
});

test('a press counts at the moment it happened, not when the next picture was drawn', () => {
    const audio = new PretendAudio();
    const clock = new SongClock({ audio, from: 0 });
    play(clock, audio, { fps: 15, seconds: 5 });
    near(clock.at(5000 - 40), clock.time - 0.04, 1e-9);
});

test('without sound, and after it ends, time still moves on', () => {
    near(play(new SongClock({ from: -3 }), null, { seconds: 10 }), 7, 1e-6);
    const audio = new PretendAudio({ length: 4 });
    near(play(new SongClock({ audio, from: 0 }), audio, { seconds: 6 }), 5.93, 0.02);
});

test('a frozen page catches up with the music at once', () => {
    const audio = new PretendAudio();
    const clock = new SongClock({ audio, from: 0 });
    play(clock, audio, { seconds: 2 });
    audio.advance(4);
    near(clock.tick(6000), audio.real, 0.005);
});

test('the same audio element can play again from the start', () => {
    const audio = new PretendAudio({ length: 2 });
    play(new SongClock({ audio, from: -1 }), audio, { seconds: 4 });
    assert.ok(audio.ended);
    const again = new SongClock({ audio, from: -1 });
    near(play(again, audio, { seconds: 2 }), audio.real, 0.005);
    near(audio.real, 1, 0.02);
});

test('a late start is made up for within half a second', () => {
    for (const fps of [30, 60, 144]) {
        const audio = new PretendAudio({ startDelay: 0.15, step: 0.04 });
        play(new SongClock({ audio, from: -1 }), audio, { fps, seconds: 3, each: time => audio.real > 0.5 && near(time, audio.real, 0.04) });
    }
});

test('a press while paused does not move time', () => {
    const audio = new PretendAudio();
    const clock = new SongClock({ audio, from: 0 });
    play(clock, audio, { seconds: 2 });
    clock.pause();
    assert.equal(clock.at(99999), clock.time);
});

test('the game is told when the browser refuses to play sound', async () => {
    const refusal = Object.assign(new Error('no click yet'), { name: 'NotAllowedError' });
    let told = 0;
    const clock = new SongClock({ audio: { currentTime: 0, play: () => Promise.reject(refusal) }, from: 0, onBlocked: () => told++ });
    clock.tick(0);
    clock.tick(16);
    await new Promise(setImmediate);
    assert.equal(told, 1);
});

// Safari reports a position ten times a second, each a little late, and fills in the time between.
test('a position that is reported unevenly does not shake the notes', () => {
    const audio = { play: async () => {}, currentTime: 0 };
    const late = [2, 0, 40, 3, 1, 25, 0, 50, 2, 4].map(ms => ms / 1000);
    play(new SongClock({ audio, from: 0 }), null, {
        each(time, now, moved) {
            const update = Math.floor(now / 100);
            audio.currentTime = Math.max(audio.currentTime, now / 1000 - late[update % late.length]);
            if (now > 2000) near(moved * 60, 1, 0.12);
        },
    });
});

test('frames of uneven length do not hold the notes back while the sound starts', () => {
    for (let early = 0; early < 0.05; early += 0.003) {
        const audio = new PretendAudio({ startDelay: 0.05 });
        const clock = new SongClock({ audio, from: -0.5 - early });
        let [now, time] = [0, clock.tick(0)];
        for (let frame = 0; frame < 60; frame++) {
            const length = [25, 8, 17][frame % 3];
            audio.advance(length / 1000);
            const moved = clock.tick(now += length) - time;
            near(moved / length * 1000, 1, 0.1);
            time += moved;
        }
    }
});

test('once an audio element has shown how late its sound starts, notes and sound start together', () => {
    for (const startDelay of [0.04, 0.2]) {
        const audio = new PretendAudio({ startDelay });
        const first = new SongClock({ audio, from: -1 });
        play(first, audio, { seconds: 4 });
        first.pause();
        // The note editor's own element starts later, because it still has to load.
        const editor = new PretendAudio({ startDelay: 0.3 });
        play(new SongClock({ audio: editor, from: 0 }), editor, { seconds: 3 });

        const clock = new SongClock({ audio, from: -1 });
        play(clock, audio, { seconds: 5, each: (time, now, moved) => now && near(moved * 60, 1, 0.1) });
        near(clock.time, audio.real, 0.005);

        clock.pause();
        let started = false;
        play(clock, audio, {
            from: 60000, seconds: 3,
            each(time, now, moved) {
                if (started) near(moved * 60, 1, 0.1);
                started ||= moved > 0 && now > 60000;
            },
        });
    }
});
