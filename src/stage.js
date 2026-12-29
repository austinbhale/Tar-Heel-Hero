// Draws the venue, the neck and the notes for any given second of a song.
import * as THREE from 'three';
import { LANE_COLORS } from './gameplay.js';

const DARKEN = 0xb0;
const RAIL = 0x99badd;
const BACK = 12; // how far behind the screen the venue hangs. The neck ends at 10, and notes stick out a little.
const MOST_LINES = 64;

// Keeps the colours as they were designed instead of converting them to linear light.
THREE.ColorManagement.enabled = false;

const darken = color => color.map(channel => Math.max(0, channel - DARKEN / 255));

function labelTexture(text) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512; // sharp on a 4K screen
    const pen = canvas.getContext('2d');
    pen.scale(4, 4);
    pen.fillStyle = 'white';
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.font = `${Math.min(90, 190 / text.length)}px sans-serif`;
    pen.fillText(text, 64, 68, 120);
    return new THREE.CanvasTexture(canvas);
}

export class Stage {
    constructor({ lanes, travel, labels, venue }) {
        this.lanes = lanes;
        this.travel = travel;
        try {
            this.renderer = new THREE.WebGLRenderer({ antialias: true });
        } catch {
            throw new Error('This browser cannot draw the game. Turn on graphics acceleration in its settings, or try another browser.');
        }
        this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
        this.canvas = this.renderer.domElement;
        this.canvas.tabIndex = -1;
        this.canvas.setAttribute('role', 'application');
        this.canvas.setAttribute('aria-label', 'Game. Press Escape to pause.');
        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(75, 1, 0.1, 1000);
        this.zoom = 0;

        const light = new THREE.PointLight(0xffffff, Math.PI, 0, 0);
        light.position.set(0, 0, 30);
        this.scene.add(light);

        this.venue = new THREE.Mesh(new THREE.PlaneGeometry(55, 55), new THREE.MeshLambertMaterial({ visible: false }));
        this.venue.position.z = -BACK;
        this.scene.add(this.venue);
        this.venueShown = venue && this.showVenue(venue);

        this.addNeck();
        this.addRings(labels);
        this.noteShape = new THREE.SphereGeometry(0.8, 32, 32, 0, 3, 0, 3);
        this.capShape = new THREE.SphereGeometry(0.82, 48, 6, 0, 2 * Math.PI, 0, 0.5).rotateX(Math.PI / 2);
        this.tailShape = new THREE.BoxGeometry(0.45, 1, 0.1);
        this.white = new THREE.MeshBasicMaterial({ color: 0xffffff });
        this.colors = LANE_COLORS.slice(0, lanes).map(color => new THREE.MeshToonMaterial({ color }));
        this.notes = [];
        this.tails = [];

        this.resize = this.resize.bind(this);
        window.addEventListener('resize', this.resize);
        this.resize();
    }

    showVenue(url) {
        return new THREE.ImageBitmapLoader().loadAsync(url).then(picture => {
            // Without mipmaps, which blur it. Turned over here, because older versions of Safari cannot do it while loading.
            const map = Object.assign(new THREE.CanvasTexture(picture), { generateMipmaps: false, minFilter: THREE.LinearFilter, flipY: false });
            map.repeat.y = -1;
            map.offset.y = 1;
            this.venue.scale.set(1, picture.height / picture.width, 1);
            Object.assign(this.venue.material, { map, visible: true, needsUpdate: true });
            this.resize();
        }, () => {}); // the game works without it
    }

    // A point on the neck: `across` counts rails from the left, `down` is 0 at the far end and 1 at the rings.
    point(across, down) {
        const half = this.lanes + 2;
        const far = 1 - down;
        return new THREE.Vector3(-half + across * 2 * half / this.lanes + far * (1 - across / this.lanes), -2 + far * 10, -1 - far * 9);
    }

    addNeck() {
        const { lanes } = this;
        const corners = [this.point(0, 1), this.point(0, 0), this.point(lanes, 0), this.point(lanes, 1)];
        const neck = new THREE.BufferGeometry().setFromPoints(corners).setIndex([0, 2, 1, 0, 3, 2]);
        neck.computeVertexNormals();
        this.scene.add(new THREE.Mesh(neck, new THREE.MeshLambertMaterial({ color: 0x3f3f3f, transparent: true, opacity: 0.85, side: THREE.DoubleSide })));

        const rails = Array.from({ length: lanes + 1 }, (_, rail) => [this.point(rail, 1), this.point(rail, 0)]).flat();
        this.scene.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(rails), new THREE.LineBasicMaterial({ color: RAIL })));

        const lines = new THREE.BufferGeometry();
        lines.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MOST_LINES * 6), 3));
        lines.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MOST_LINES * 6), 3));
        this.beatLines = new THREE.LineSegments(lines, new THREE.LineBasicMaterial({ vertexColors: true }));
        this.beatLines.frustumCulled = false;
        this.scene.add(this.beatLines);
    }

    addRings(labels) {
        this.rings = Array.from({ length: this.lanes }, (_, lane) => {
            const color = new THREE.Color(LANE_COLORS[lane]);
            const dark = new THREE.Color(...darken(color.toArray()));
            const ring = new THREE.Mesh(new THREE.RingGeometry(1, 1.1, 96), new THREE.MeshBasicMaterial({ color }));
            const circle = new THREE.Mesh(new THREE.CircleGeometry(1, 96), new THREE.MeshBasicMaterial({ color: dark }));
            const label = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), new THREE.MeshBasicMaterial({ map: labelTexture(labels[lane]), transparent: true }));
            const glow = new THREE.Mesh(new THREE.RingGeometry(1, 1.25, 96), new THREE.MeshBasicMaterial({ color: 0xffffff, visible: false }));
            label.position.z = glow.position.z = 0.01;
            ring.add(circle, label, glow);
            ring.rotation.x = -Math.PI / 4;
            ring.position.copy(this.point(lane + 0.5, 1)).add(new THREE.Vector3(0, -0.1, 0.2));
            this.scene.add(ring);
            return { ring, label, glow: glow.material };
        });
    }

    showLabels(on) {
        for (const { label } of this.rings) label.visible = on;
    }

    // Only the rim lights up: flashing whole circles can trigger seizures when chords come quickly.
    light(lane, on) {
        this.rings[lane].glow.visible = on;
    }

    // The lane nearest to a point on the screen, so touches do not need to be exact. Lanes get narrower up the neck.
    laneAt({ clientX, clientY }) {
        const distance = this.rings.map((_, lane) => {
            const [ring, far] = [1, 0].map(down => this.point(lane + 0.5, down).project(this.camera));
            const up = THREE.MathUtils.clamp((1 - 2 * clientY / window.innerHeight - ring.y) / (far.y - ring.y), 0, 1);
            return Math.abs((THREE.MathUtils.lerp(ring.x, far.x, up) + 1) / 2 * window.innerWidth - clientX);
        });
        return distance.indexOf(Math.min(...distance));
    }

    draw(time, notes, beats) {
        const down = at => 1 - (at - time) / this.travel;
        let usedNotes = 0;
        let usedTails = 0;
        for (const note of notes) {
            if (note.time > time + this.travel) break;
            const played = note.hit && !note.holding && note.time <= time;
            if (played || note.time + note.hold < time - 0.25) continue;
            // A press never makes a note jump. It glides on into its ring, or back to it when the press was late.
            const due = down(note.time);
            const turn = 1 + (note.hitAt - note.time) / this.travel;
            const head = note.hit ? Math.min(due, Math.max(1, 2 * turn - due)) : due;
            for (const lane of note.lanes) {
                this.place(this.notes, usedNotes++, this.noteShape, lane).position.copy(this.point(lane + 0.5, head)).y += 0.1;
                if (note.hold) this.stretch(this.place(this.tails, usedTails++, this.tailShape, lane), lane, head, Math.max(0, down(note.time + note.hold)));
            }
        }
        for (const spare of [...this.notes.slice(usedNotes), ...this.tails.slice(usedTails)]) spare.visible = false;
        this.drawBeats(beats, time, down);
        this.renderer.render(this.scene, this.camera);
    }

    place(pool, index, shape, lane) {
        if (!pool[index]) {
            pool[index] = new THREE.Mesh(shape);
            if (shape === this.noteShape) {
                pool[index].rotation.set(-Math.PI / 4, 0, Math.PI);
                pool[index].add(new THREE.Mesh(this.capShape, this.white));
            }
            this.scene.add(pool[index]);
        }
        pool[index].material = this.colors[lane];
        pool[index].visible = true;
        return pool[index];
    }

    stretch(tail, lane, head, end) {
        const from = this.point(lane + 0.5, head);
        const to = this.point(lane + 0.5, end);
        tail.position.lerpVectors(from, to, 0.5);
        tail.scale.y = Math.max(0.001, from.distanceTo(to));
        tail.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.sub(from).normalize());
    }

    drawBeats(beats, time, down) {
        const { position, color } = this.beatLines.geometry.attributes;
        let ends = 0;
        beats.forEach((beat, i) => {
            if (beat < time || beat > time + this.travel || ends >= MOST_LINES * 2) return;
            const shade = i % 2 ? 0.5 : 0.91;
            for (const rail of [0, this.lanes]) {
                position.setXYZ(ends, ...this.point(rail, down(beat)));
                color.setXYZ(ends++, shade, shade, shade);
            }
        });
        position.needsUpdate = color.needsUpdate = true;
        this.beatLines.geometry.setDrawRange(0, ends);
    }

    zoomBy(amount) {
        this.zoom = Math.max(-3, Math.min(10, this.zoom + amount));
        this.resize();
    }

    // Backs the camera up until every lane fits, and rises so the rings stay near the bottom.
    resize() {
        const { innerWidth: width, innerHeight: height } = window;
        const slope = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
        const usual = this.lanes > 3 ? 7 : 6;
        const distance = Math.max(usual, (this.lanes + 2.3) / (slope * width / height)) + this.zoom;
        this.camera.aspect = width / height;
        this.camera.position.set(0, 0.36 * (distance - usual), distance - 1);
        this.camera.updateProjectionMatrix();
        this.camera.updateMatrixWorld();
        const tall = 2 * slope * (this.camera.position.z + BACK);
        const cover = Math.max(1, tall / (55 * this.venue.scale.y / this.venue.scale.x), tall * width / height / 55);
        this.venue.scale.multiplyScalar(cover / this.venue.scale.x);
        this.venue.position.y = this.camera.position.y;
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        this.renderer.setSize(width, height);
    }

    dispose() {
        window.removeEventListener('resize', this.resize);
        this.scene.traverse(({ geometry, material }) => {
            geometry?.dispose();
            material?.map?.dispose();
            material?.dispose();
        });
        this.renderer.dispose();
        this.canvas.remove();
    }
}
