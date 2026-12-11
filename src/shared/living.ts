// The roof terrace's rendered pictures, alive: the numbers behind what moves in them, worked out without a screen
// (no DOM, no Babylon), so the tests can check them. The shaders that draw with them are in the study's deckGlsl.ts.
//
// - The town's night lights, one by one: a rendered picture of one group of lights (its windows, on black) is cut
//   into its separate lights, so the room can let each one shimmer at its own pace, come on at its own moment as it
//   gets dark, and be put out and lit again on its own.
// - How far out of focus a view's far things are, so that what moves in them is as soft as they are.
// - What a view's camera sees, in the room's own metres: where each pixel of its pictures meets the sea.
// - The lantern's flame, the harbour light's rhythm, the lighthouse's flash, and how the sea looks by the hour.
import type { SkyPhase } from "./sky.ts";
import { type StudyScene, type StudyView, type V3, verticalFov } from "./study.ts";

export interface LightMap {
    /**
     * RGBA, the picture's size and row order. R, G: a number of its own for each light (16 bits, the same in all
     * its pixels). B: how big the light is (0 = a small window … 255 = a big lit front). A: 255 where a light is.
     */
    data: Uint8Array;
    /** How many lights were found */
    count: number;
}

export interface LightMapOptions {
    /** A pixel belongs to a light when its brightest channel is above this (0..255) */
    threshold?: number;
    /** A light's soft edge down to this brightness goes with it (0..255) */
    edge?: number;
}

/** A light's own number from its index: well spread, never the same for two lights next to each other */
function scramble(i: number): number {
    let x = (i + 1) * 0x9e3779b1;
    x ^= x >>> 15;
    x = Math.imul(x, 0x85ebca6b);
    x ^= x >>> 13;
    x = Math.imul(x, 0xc2b2ae35);
    x ^= x >>> 16;
    return x >>> 0;
}

/**
 * Cuts a lights picture (RGBA or RGB bytes, `channels` each, row by row) into its lights: pixels brighter than the
 * threshold that touch (also at their corners) are one light; its soft edge is added to it.
 */
export function mapLights(pixels: ArrayLike<number>, width: number, height: number, channels = 4, options: LightMapOptions = {}): LightMap {
    const threshold = options.threshold ?? 46;
    const edge = options.edge ?? 7;
    const n = width * height;
    const label = new Int32Array(n);
    let parent = new Int32Array(4096);
    let made = 0;
    const find = (x: number): number => {
        while (parent[x] !== x) {
            parent[x] = parent[parent[x]!]!;
            x = parent[x]!;
        }
        return x;
    };
    // pass 1: provisional labels (a pixel takes its lit neighbours' to the left and above), joined where they meet
    for (let y = 0, i = 0, p = 0; y < height; y++) {
        for (let x = 0; x < width; x++, i++, p += channels) {
            if (pixels[p]! <= threshold && pixels[p + 1]! <= threshold && pixels[p + 2]! <= threshold) continue;
            let l = 0;
            for (let k = 0; k < 4; k++) {
                // left, up-left, up, up-right
                if (k === 0 ? x === 0 : y === 0 || (k === 1 && x === 0) || (k === 3 && x === width - 1)) continue;
                const o = label[k === 0 ? i - 1 : i - width + k - 2]!;
                if (!o) continue;
                const r = find(o);
                if (!l) l = r;
                else if (r < l) {
                    parent[l] = r;
                    l = r;
                } else if (r > l) parent[r] = l;
            }
            if (!l) {
                l = ++made;
                if (l >= parent.length) {
                    const grown = new Int32Array(parent.length * 2);
                    grown.set(parent);
                    parent = grown;
                }
                parent[l] = l;
            }
            label[i] = l;
        }
    }
    // pass 2: one number per light, how many pixels it has, and where they are
    const index = new Int32Array(made + 1);
    const area: number[] = [0];
    let count = 0;
    let front: number[] = [];
    for (let i = 0; i < n; i++) {
        const l = label[i]!;
        if (!l) continue;
        const r = find(l);
        let k = index[r]!;
        if (!k) {
            k = ++count;
            index[r] = k;
            area.push(0);
        }
        label[i] = k;
        area[k]!++;
        front.push(i);
    }
    // the soft edge round each light goes with it (twice: two pixels out)
    for (let pass = 0; pass < 2; pass++) {
        const next: number[] = [];
        const took: number[] = [];
        for (const i of front) {
            const x = i % width;
            for (let k = 0; k < 4; k++) {
                if (k === 0 ? x === 0 : k === 1 ? x === width - 1 : k === 2 ? i < width : i >= n - width) continue;
                const j = k === 0 ? i - 1 : k === 1 ? i + 1 : k === 2 ? i - width : i + width;
                if (label[j]) continue;
                const p = j * channels;
                if (pixels[p]! < edge && pixels[p + 1]! < edge && pixels[p + 2]! < edge) continue;
                next.push(j);
                took.push(label[i]!);
            }
        }
        for (let k = 0; k < next.length; k++) label[next[k]!] = took[k]!;
        front = next;
    }
    // sizes count as in a picture 1920 wide, so a smaller rendering of the same view sorts its lights the same
    const scale = (1920 / Math.max(1, width)) ** 2;
    const big = new Uint8Array(count + 1);
    // 8 pixels → 0, 1000 pixels and more → 255
    for (let k = 1; k <= count; k++) big[k] = Math.round(255 * Math.max(0, Math.min(1, (Math.log2(area[k]! * scale) - 3) / 7)));
    const data = new Uint8Array(n * 4);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
        const k = label[i]!;
        if (!k) continue;
        const id = scramble(k);
        data[p] = id & 255;
        data[p + 1] = (id >>> 8) & 255;
        data[p + 2] = big[k]!;
        data[p + 3] = 255;
    }
    return { data, count };
}

/**
 * How far out of focus a view's far things are, in pixels: about the radius of the disc a far point of light is
 * drawn as in its pictures (up to its whole width where the skyline is ragged). Judged by its picture of what is
 * where (green the sky, red the sea, blue far land, black whatever is near; RGBA or RGB bytes, row by row): the
 * softer the sky's edge against the sea and the far land, the more. Views in focus come out at 2 to 5 (trees, and
 * the picture's own smoothing, keep that edge from being quite sharp); 0 when there is no such edge to go by.
 */
export function farBlur(pixels: ArrayLike<number>, width: number, height: number, channels = 4): number {
    // in blocks of 4 x 4, so that the render's grain does not count as edges
    const step = 4;
    const w = Math.floor(width / step);
    const h = Math.floor(height / step);
    if (w < 8 || h < 8) return 0;
    const sky = new Float32Array(w * h);
    const open = new Float32Array(w * h);
    const whole = 255 * step * step;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            let g = 0;
            let o = 0;
            for (let j = 0; j < step; j++) {
                let i = ((y * step + j) * width + x * step) * channels;
                for (let k = 0; k < step; k++, i += channels) {
                    g += pixels[i + 1];
                    o += Math.max(pixels[i], pixels[i + 1], pixels[i + 2]);
                }
            }
            sky[y * w + x] = g / whole;
            open[y * w + x] = o / whole;
        }
    }
    // Across an edge, sky (1 - sky) adds up to its width (times a constant that depends on its shape), and the
    // steps from one block to the next add up to 1: their ratio is the width, wherever the edges run
    let soft = 0;
    let edge = 0;
    for (let y = 0; y < h - 1; y++) {
        for (let x = 0; x < w - 1; x++) {
            const i = y * w + x;
            if (open[i] <= 0.9) continue;
            const c = sky[i];
            soft += c * (1 - c);
            edge += Math.hypot(sky[i + 1] - c, sky[i + w] - c);
        }
    }
    if (edge < w * 0.05) return 0;
    // measured on a rendered view's own edges blurred by discs of known widths: a sharp edge reads 0.6 (the
    // blocks), a disc d wide adds 0.143 d (long straight edges, as an out-of-focus view has them, read half that)
    const s = (soft / edge) * step;
    return Math.sqrt(Math.max(s * s - 0.36, 0)) / 0.143;
}

/** From this share of a picture's width on (farBlur), its far things count as out of focus */
export const SOFT_FROM = 0.005;

/** Whether a view's far things are out of focus: what moves in them is soft patches then, not sharp flecks, and its lights are not told apart */
export function isSoft(blur: number, width: number): boolean {
    return blur >= SOFT_FROM * width;
}

/** What a view's camera sees, in the room's own metres (Z up, as the room's file has them) */
export interface Sight {
    /** The pictures' size, pixels */
    size: [number, number];
    pos: V3;
    /** Through the picture's (u, v) it looks along f + x (2u - 1) + y (2v - 1): f is one metre long */
    f: V3;
    x: V3;
    y: V3;
}

export function sightOf(view: Pick<StudyView, "camera" | "width" | "height">): Sight {
    const m = view.camera.matrix;
    // a Blender camera looks down its own -Z, with +X to the right and +Y up (its matrix may carry a scale)
    const axis = (c: number, sign: number): V3 => {
        const v: V3 = [m[c]!, m[c + 4]!, m[c + 8]!];
        const l = Math.hypot(v[0], v[1], v[2]) || 1;
        return [(sign * v[0]) / l, (sign * v[1]) / l, (sign * v[2]) / l];
    };
    const tv = Math.tan(verticalFov(view.camera, view.width, view.height) / 2);
    const th = (tv * view.width) / view.height;
    const right = axis(0, 1);
    const up = axis(1, 1);
    return {
        size: [view.width, view.height],
        pos: [m[3]!, m[7]!, m[11]!],
        f: axis(2, -1),
        x: [right[0] * th, right[1] * th, right[2] * th],
        y: [up[0] * tv, up[1] * tv, up[2] * tv]
    };
}

/** Where a point (metres) is in a view's pictures: u, v from the bottom left; null behind the camera */
export function sightUv(s: Sight, p: V3): [number, number] | null {
    const d: V3 = [p[0] - s.pos[0], p[1] - s.pos[1], p[2] - s.pos[2]];
    const dot = (a: V3): number => d[0] * a[0] + d[1] * a[1] + d[2] * a[2];
    const z = dot(s.f);
    if (z <= 1e-6) return null;
    const xx = s.x[0] ** 2 + s.x[1] ** 2 + s.x[2] ** 2;
    const yy = s.y[0] ** 2 + s.y[1] ** 2 + s.y[2] ** 2;
    return [0.5 + (0.5 * dot(s.x)) / (z * xx), 0.5 + (0.5 * dot(s.y)) / (z * yy)];
}

/** One of the room's marks (an anchor, by its whole name), in the room's own metres */
export function markOf(scene: Pick<StudyScene, "anchors">, name: string): V3 | null {
    const m = scene.anchors[name]?.matrix;
    return m ? [m[3]!, m[7]!, m[11]!] : null;
}

/** The marks the living picture goes by: the sea (its height), the lighthouse (its lamp), the harbour light */
export const SEA_MARK = "景_海";
export const LIGHTHOUSE_MARK = "景_灯塔";
export const BEACON_MARK = "景_灯桩";

/** The lighthouse: one turn in this many seconds, two beams this far apart (a double flash) */
export const TURN_SECONDS = 12;
export const BEAM_GAP = 0.42;

/** The beams' bearing (radians, in the room's X-Y) at a time */
export function beamBearing(t: number): number {
    return ((t / TURN_SECONDS) * Math.PI * 2) % (Math.PI * 2);
}

/**
 * How bright the lighthouse's lamp looks from a place (0 = just its skirt … 1 and more = a beam straight at you).
 * The same curve the shader draws it with.
 */
export function lampFlash(bearing: number, lamp: V3, eye: V3): number {
    const tx = eye[0] - lamp[0];
    const ty = eye[1] - lamp[1];
    const l = Math.hypot(tx, ty) || 1;
    let sum = 0;
    for (const a of [bearing, bearing + BEAM_GAP]) {
        const ang = Math.acos(Math.max(-1, Math.min(1, (Math.cos(a) * tx + Math.sin(a) * ty) / l)));
        sum += Math.exp((-ang * ang) / 0.0042) + 0.07 * Math.exp((-ang * ang) / 0.11);
    }
    return sum;
}

/** Whether a lamp of the room (by its name) burns with a flame: a lantern, a candle */
export function isFlame(name: string | null | undefined): boolean {
    return !!name && /lantern|candle|灯笼|蜡烛|烛/i.test(name);
}

const frac = (x: number): number => x - Math.floor(x);
/** A level (0..1) that drifts smoothly from one random value to the next, `rate` times a second */
function wander(t: number, rate: number, seed: number): number {
    const x = t * rate;
    const i = Math.floor(x);
    const f = x - i;
    const k = f * f * (3 - 2 * f);
    const at = (j: number): number => frac(Math.sin(j * 127.1 + seed * 311.7) * 43758.5453);
    return at(i) * (1 - k) + at(i + 1) * k;
}

/**
 * The lantern's flame at a time (seconds): how much brighter than its steady light, round 0 (a tenth or so either
 * way: it wavers slowly, trembles fast, and now and then a draught pulls it down for a moment).
 */
export function flameAt(t: number): number {
    const waver = (wander(t, 2.3, 1) - 0.5) * 0.11 + (wander(t, 5.9, 2) - 0.5) * 0.07 + (wander(t, 11.7, 3) - 0.5) * 0.04;
    const gust = wander(t, 0.37, 4);
    const pulled = Math.max(0, Math.min(1, (gust - 0.8) / 0.15));
    return waver - 0.16 * pulled * pulled * (3 - 2 * pulled) * (0.6 + 0.4 * wander(t, 7.3, 5));
}

/** The harbour light: on three seconds, out one (1 = as rendered … 0.05 = out) */
export function beaconAt(t: number): number {
    const x = frac(t / 4) * 4;
    const ramp = 0.12;
    const on = Math.min(1, Math.max(0, x / ramp)) * Math.min(1, Math.max(0, (3 - x) / ramp));
    return 0.05 + 0.95 * on;
}

/** The compass bearing the waves come in from: the open sea (the wind only makes them rougher) */
export const SEA_FROM = 300;

export interface SeaLook {
    /** The way the waves run (the room's X-Y, a unit vector) and how rough the water is (1 = a light breeze) */
    run: [number, number];
    rough: number;
    /** How much its light breaks up into flashing points in the room's picture (the sun on it) */
    glint: number;
    /** How much the stars twinkle (0: none are out) */
    stars: number;
    /** How much haze shows the lighthouse's beams (0: it is too light for them) */
    haze: number;
}

/** How the sea and the air look: by the sun's height (degrees), whether it rains, and the wind (metres a second) */
export function seaLook(phase: SkyPhase, elevation: number, rain: boolean, wind: number): SeaLook {
    const t = (SEA_FROM * Math.PI) / 180;
    // from compass t the waves run to (cos t, -sin t) in the room's X-Y (north is -X, east +Y)
    const run: [number, number] = [Math.cos(t), -Math.sin(t)];
    const rough = Math.max(0.6, Math.min(1.8, 0.55 + wind / 6.5 + (rain ? 0.15 : 0)));
    const glint = rain ? 0.25 : { dawn: 0.7, day: 0.6, golden: 1, blue: 0.5, night: 0.5 }[phase];
    const dark = Math.max(0, Math.min(1, (-elevation - 2) / 6));
    return { run, rough, glint, stars: phase === "night" && !rain ? 1 : 0, haze: dark * (rain ? 1 : 0.5) };
}
