// Decides which presses hit which notes, and keeps the score. Times are seconds into the song.

// By number of lanes. travel: seconds a note takes down the neck. window: how early or late a press may be.
export const LEVELS = {
    1: { travel: 3.2, window: 0.2 },
    2: { travel: 3.2, window: 0.2 },
    3: { travel: 3.2, window: 0.2 },
    4: { travel: 2.7, window: 0.15 },
    5: { travel: 1.6, window: 0.12 },
};
export const LANE_COLORS = ['#00ff00', '#ff0000', '#ffff00', '#66a3ff', '#ff7f00'];
const PERFECT = 0.05;

export class Judge {
    constructor(rows, lanes) {
        this.window = LEVELS[lanes].window;
        this.notes = rows.map(([time, lanes, hold = 0]) => ({ time, lanes, hold, pressed: new Set(), error: 0, paid: 0 }));
        this.next = 0;
        this.held = new Set();
        this.struckAt = -Infinity;
        this.score = this.streak = this.best = this.hits = 0;
    }

    get multiplier() {
        return Math.min(4, 1 + Math.floor(this.streak / 10));
    }

    // Returns 'perfect', 'good', 'partial' (more keys needed) or 'stray' (no note there).
    press(lane, time) {
        this.update(time);
        for (let i = this.next; i < this.notes.length && this.notes[i].time - time <= this.window; i++) {
            const note = this.notes[i];
            if (!note.hit && note.lanes.includes(lane) && !note.pressed.has(lane)) return this.strike(note, lane, time);
        }
        const doublePress = time - this.struckAt <= this.window;
        if (!doublePress) this.streak = 0;
        return 'stray';
    }

    strike(note, lane, time) {
        this.struckAt = time;
        note.pressed.add(lane);
        note.error = Math.max(note.error, Math.abs(time - note.time));
        if (note.pressed.size < note.lanes.length) return 'partial';
        note.hit = true;
        note.hitAt = time;
        this.hits++;
        const { multiplier } = this;
        this.score += ++this.streak * multiplier;
        this.best = Math.max(this.best, this.streak);
        if (note.hold) {
            note.holding = true;
            this.held.add(note);
        }
        return note.error <= PERFECT ? 'perfect' : 'good';
    }

    // Letting go of a long note early only stops its bonus.
    release(lane, time) {
        for (const note of this.held) {
            if (!note.lanes.includes(lane)) continue;
            this.payHold(note, time);
            this.letGo(note);
        }
    }

    letGo(note) {
        note.holding = false;
        this.held.delete(note);
    }

    payHold(note, time) {
        const tenths = Math.floor(Math.min(time - note.time, note.hold) * 10 + 0.001);
        if (tenths <= note.paid) return;
        this.score += (tenths - note.paid) * this.multiplier;
        note.paid = tenths;
    }

    // Closes notes whose window has passed and returns how many of them were missed.
    update(time) {
        let missed = 0;
        for (; this.next < this.notes.length; this.next++) {
            const note = this.notes[this.next];
            if (note.hit) continue;
            if (time <= note.time + this.window) break;
            missed++;
            this.streak = 0;
        }
        for (const note of this.held) {
            this.payHold(note, time);
            if (time >= note.time + note.hold) this.letGo(note);
        }
        return missed;
    }

    stats() {
        const accuracy = Math.floor(100 * this.hits / (this.notes.length || 1));
        const stars = 1 + [25, 50, 75, 90].filter(step => accuracy > step).length;
        return { score: this.score, accuracy, stars, notes: this.best };
    }
}

// Best results are kept apart for every song, difficulty and speed.
const statsKey = ({ songId, lanes, rate }) => `stats:${songId}:${lanes}:${rate}`;

export function topStats(run) {
    try {
        return JSON.parse(localStorage.getItem(statsKey(run)));
    } catch {
        return null;
    }
}

export function saveStats(run, stats) {
    const before = topStats(run);
    const best = Object.fromEntries(Object.entries(stats).map(([name, value]) => [name, Math.max(value, before?.[name] ?? 0)]));
    try {
        localStorage.setItem(statsKey(run), JSON.stringify(best));
    } catch {
        // Private windows can refuse storage. The result is still on screen.
    }
}

export function forgetStats(songId) {
    try {
        Object.keys(localStorage).filter(key => key.startsWith(`stats:${songId}:`)).forEach(key => localStorage.removeItem(key));
    } catch {
        // Storage is refused, so there is nothing to forget.
    }
}
