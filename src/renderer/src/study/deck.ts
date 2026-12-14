// What moves in the roof terrace's view, drawn live over (and into) its rendered pictures: the sea's ripples
// travelling and the light on it breaking up, the town's lights coming on one by one as it gets dark and each
// shimmering on its own, the lantern's flame wavering, the clouds drifting by day, the night's real stars where you
// are (turning with the night, each twinkling on its own), the Milky Way and now and then a shooting star, the
// lighthouse's beam going round in the haze and its flash when it points your way, gulls over the bay by day, and
// rain falling in front of her when it rains. The pictures are drawn by deckPicture.ts's layers with deckGlsl.ts's
// shaders; the numbers are living.ts's and stars.ts's.
import "@babylonjs/core/Layers/layerSceneComponent";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Layer } from "@babylonjs/core/Layers/layer";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";

import { BEACON_MARK, BEAM_GAP, beaconAt, beamBearing, farBlur, flameAt, isFlame, isSoft, lampFlash, LIGHTHOUSE_MARK, mapLights, markOf, SEA_MARK, seaLook, sightOf, sightUv } from "../../../shared/living";
import type { SkyPhase } from "../../../shared/sky";
import {
    altitudeOf,
    brightStars,
    cloudDrift,
    DRIFT_SWAY,
    driftSpeed,
    equatorial,
    faintStars,
    GALACTIC_CENTRE,
    GALACTIC_POLE,
    type M3,
    type Meteor,
    meteorsPerHour,
    newMeteor,
    showerAt,
    skyTurn,
    type Star,
    starLook,
    starsOut,
    throughAir,
    turn
} from "../../../shared/stars";
import type { StudyScene, StudySky, StudyView, V3 } from "../../../shared/study";
import { toLocalUrl } from "../stage";
import { LivingLayer, type LivingView, type LivingWants, pixelsOf, type SeaNow, warmLiving } from "./deckPicture";

/** How much each window's light shimmers, and the bright points of the street lamps */
const SHIMMER = 0.4;
const LAMP_SHIMMER = 0.3;
/** At most this many lights pictures are kept cut into their lights (as big as the picture each) */
const KEEP_CUT = 8;
/** The stars are drawn again this often (seconds): they turn a tenth of a pixel a second */
const STARS_EVERY = 1;
/** How much the stars twinkle, and how bright the Milky Way is on a dark night */
const TWINKLE = 0.55;
const MILKY_WAY = 0.1;
/**
 * How much darker the night's sky is made higher up, away from the haze, so that the stars show (and the far hills
 * with it): from no darker at the first height (the sine of how high) to all of it at the second
 */
const DEEPEN = 0.72;
const DEEPEN_FROM = -0.02;
const DEEPEN_TO = 0.22;
const RAD = Math.PI / 180;

export interface DeckState {
    view: StudyView;
    /** How far each group of the town's lights is on (0..1) */
    lights: [number, number, number];
    /** 0..1: gulls about (day, dry), rain falling */
    gulls: number;
    rain: number;
    /** The wind's push (stirs the rain's slant) */
    wind: number;
    /** The sky: what time of day it is, how high the sun stands (degrees), how hard the wind blows (metres a second) */
    phase: SkyPhase;
    elevation: number;
    windSpeed: number;
    /** Where the wind comes from (compass degrees): the clouds drift with it */
    windFrom: number;
    /** The clock (ms) and where you are: the stars stand where they really are */
    at: number;
    place: { lat: number; lon: number };
    /** How much of the sky is cloud (0..100), when the real weather is asked for; null: clear */
    cloud: number | null;
}

export interface DeckFx {
    /** The view's night-light pictures (one per group, as the plate lists them), faded over `ms` */
    showLights(files: string[], ms: number): void;
    fit(scale: [number, number], offset: [number, number]): void;
    update(dt: number, state: DeckState): void;
    /** The layer to draw one of the room's pictures with, so that it moves (null: a plain one will do) */
    plateLayer(name: string, file: string): Layer | null;
    /** A lantern's flame now: how much brighter than its steady light, round 0 (each lantern, by its number, has its own) */
    flame(lantern?: number): number;
    /** Tests and pictures: a shooting star now, if the stars are out */
    shootingStar(): void;
    /** Tests and pictures: the clouds held this far round (radians; null: drifting with the wind) */
    holdDrift(radians: number | null): void;
    /** Tests: what is drawn now */
    readonly debug: {
        lights: (string | null)[];
        levels: number[];
        flare: number;
        gulls: number;
        drops: number;
        /**
         * The living picture: layers of each kind, lights pictures cut into their lights, pictures of the room that
         * have the lantern's share of their light, each view's blur, the sea, whether all are drawn with their shaders
         */
        living: { plates: number; lights: number; beams: number; cut: number; share: number; blur: Record<string, number>; sea: SeaNow; shaders: boolean };
        /**
         * The sky: night skies drawn (one per view shown), how far the stars are out and the faintest shown, the
         * stars drawn in the view last time, shooting stars now (and so far), how far the clouds have drifted
         * (radians) and the pictures whose clouds drift
         */
        sky: { layers: number; level: number; faintest: number; drawn: number; meteors: number; fallen: number; drift: number; drifting: number };
    };
}

interface Lit {
    layer: LivingLayer;
    file: string;
    /** How far faded in (0..1), and which way it is going */
    k: number;
    dir: 1 | -1;
    ms: number;
}

const rand = (a: number, b: number): number => a + Math.random() * (b - a);

/** A picture's rows the other way up (the room's pictures are loaded bottom row first) */
function flipRows(data: Uint8Array, width: number, height: number): void {
    const row = width * 4;
    const keep = new Uint8Array(row);
    for (let y = 0; y < height >> 1; y++) {
        const a = y * row;
        const b = (height - 1 - y) * row;
        keep.set(data.subarray(a, a + row));
        data.copyWithin(a, b, b + row);
        data.set(keep, b);
    }
}

/** A star's own number (0..255), for its twinkle */
const seedOf = (i: number): number => (Math.imul(i + 1, 2654435761) >>> 24) & 255;

/**
 * A star into a night sky's picture (RGBA, rows bottom first): a soft round spot at (x, y) pixels, `peak` at its
 * middle (0..255 and over: a wider burnt middle), sigma pixels wide. The pixels it is the brightest thing in take
 * its number (for its twinkle)
 */
function splat(data: Uint8Array, w: number, h: number, x: number, y: number, sigma: number, peak: number, color: V3, seed: number | null): number {
    const r = Math.ceil(3 * sigma);
    const x0 = Math.max(0, Math.floor(x - r));
    const x1 = Math.min(w - 1, Math.ceil(x + r));
    const y0 = Math.max(0, Math.floor(y - r));
    const y1 = Math.min(h - 1, Math.ceil(y + r));
    const k = -1 / (2 * sigma * sigma);
    let n = 0;
    for (let py = y0; py <= y1; py++) {
        const dy = py + 0.5 - y;
        for (let px = x0; px <= x1; px++) {
            const dx = px + 0.5 - x;
            const v = peak * Math.exp((dx * dx + dy * dy) * k);
            if (v < 0.5) continue;
            const i = (py * w + px) * 4;
            const before = Math.max(data[i]!, data[i + 1]!, data[i + 2]!);
            data[i] = Math.min(255, data[i]! + v * color[0]);
            data[i + 1] = Math.min(255, data[i + 1]! + v * color[1]);
            data[i + 2] = Math.min(255, data[i + 2]! + v * color[2]);
            if (seed !== null && v >= before) data[i + 3] = seed;
            n++;
        }
    }
    return n;
}

export function createDeckFx(scene: Scene, dir: string, room: Pick<StudyScene, "views" | "anchors" | "variants">): DeckFx {
    const url = (file: string): string => toLocalUrl(dir.replace(/[\\/]+$/, "") + "/" + file);
    let scale: [number, number] = [1, 1];
    let offset: [number, number] = [0, 0];
    const fitTex = (t: Texture | null): void => {
        if (!t) return;
        t.uScale = scale[0];
        t.vScale = scale[1];
        t.uOffset = offset[0];
        t.vOffset = offset[1];
    };
    const clamp = (t: Texture): void => {
        t.wrapU = Texture.CLAMP_ADDRESSMODE;
        t.wrapV = Texture.CLAMP_ADDRESSMODE;
    };

    // ---------- the room's marks, the sea, and what each view's pictures share ----------
    const seaMark = markOf(room, SEA_MARK);
    const lighthouse = markOf(room, LIGHTHOUSE_MARK);
    const beacon = markOf(room, BEACON_MARK);
    // (a room that does not say where its sea is keeps it as still as it was rendered)
    const sea: SeaNow = { time: 0, level: seaMark?.[2] ?? 0, wobble: seaMark ? 1 : 0, speed: 1, glint: 0, run: [0, 1], rough: 1 };
    let time = 0;

    /** Heavier work on a picture's pixels, one picture at a time with a breath in between (her frames go on) */
    let jobs: Promise<void> = Promise.resolve();
    const later = (job: () => Promise<void>): void => {
        jobs = jobs
            .then(job)
            .catch((err: unknown) => console.warn("deck: a picture could not be read", err))
            .then(() => new Promise<void>((r) => window.setTimeout(r, 50)));
    };

    const anyLights = room.views.some((v) => v.plates.some((p) => p.lights?.length));
    const anyNight = room.variants.some((v) => v.phase === "night" || v.phase === "blue");
    const anySky = room.variants.some((v) => v.sky && cloudDrift(v.phase ?? null, v.weather === "rain").amount > 0);
    const wantsFor = (soft: boolean): LivingWants[] => {
        const wants: LivingWants[] = [];
        for (const mask of soft ? [true] : [true, false]) {
            wants.push({ kind: "picture", mask, soft }, { kind: "picture", mask, soft, share: true });
            if (anySky) wants.push({ kind: "picture", mask, soft, pan: true }, { kind: "picture", mask, soft, share: true, pan: true });
            if (anyLights) wants.push({ kind: "lights", mask, soft });
            if (anyLights && !soft) wants.push({ kind: "lights", mask, soft, ids: true });
            if (lighthouse) wants.push({ kind: "beam", mask, soft });
            if (anyNight) wants.push({ kind: "stars", mask, soft });
        }
        return wants;
    };
    let warmedSoft = false;

    const fileView = new Map<string, StudyView>();
    for (const v of room.views) {
        for (const p of v.plates) {
            fileView.set(p.file, v);
            for (const f of p.lights ?? []) fileView.set(f, v);
        }
    }
    const seen = new Map<string, LivingView>();
    const seenOf = (v: StudyView): LivingView => {
        const have = seen.get(v.id);
        if (have) return have;
        const made: LivingView = { sight: sightOf(v), mask: null, blur: 0 };
        seen.set(v.id, made);
        if (v.mask) {
            const src = url(v.mask);
            const t: Texture = new Texture(src, scene, {
                noMipmap: false,
                invertY: true,
                samplingMode: Texture.TRILINEAR_SAMPLINGMODE,
                onLoad: () => {
                    made.mask = t;
                }
            });
            clamp(t);
            // how far out of focus its far things are, from the same picture
            later(async () => {
                const p = await pixelsOf(src);
                if (!p) return;
                made.blur = farBlur(p.data, p.width, p.height);
                if (isSoft(made.blur, v.width) && !warmedSoft) {
                    warmedSoft = true;
                    warmLiving(scene, wantsFor(true));
                }
            });
        }
        return made;
    };
    // every view's at once: a cut to another view finds its picture of what is where loaded, its shaders compiled
    warmLiving(scene, wantsFor(false));
    for (const v of room.views) seenOf(v);

    // ---------- the room's own pictures: drawn so that their sea moves, their clouds drift, the lantern wavers ----------
    const plates: LivingLayer[] = [];
    const shares = new Map<string, Texture>();
    /** Each picture's lighting: a night's has its own stars taken out (the real ones are drawn over it); how its clouds drift */
    const plateOf = new Map<LivingLayer, { night: boolean; drift: { amount: number; detail: boolean } }>();
    /** The lightings' whole skies, each kept while a picture uses it */
    const pans = new Map<string, { tex: Texture; users: number }>();
    const panFor = (sky: StudySky): Texture => {
        const have = pans.get(sky.file);
        if (have) {
            have.users++;
            return have.tex;
        }
        const tex = new Texture(url(sky.file), scene, { noMipmap: false, invertY: true, samplingMode: Texture.TRILINEAR_SAMPLINGMODE });
        // (all round: its two edges meet)
        tex.wrapU = Texture.WRAP_ADDRESSMODE;
        tex.wrapV = Texture.CLAMP_ADDRESSMODE;
        pans.set(sky.file, { tex, users: 1 });
        return tex;
    };
    const panDone = (sky: StudySky): void => {
        const have = pans.get(sky.file);
        if (!have || --have.users > 0) return;
        have.tex.dispose();
        pans.delete(sky.file);
    };
    /** How far round the zenith the clouds have swayed (they go a long way one way, then slowly back), and which way */
    let sway = 0;
    let drift = 0;
    let driftHeld: number | null = null;

    // ---------- the town's lights: a layer per group, added to the picture ----------
    const groups: Lit[][] = [[], [], []];
    const wanted: (string | null)[] = [null, null, null];
    let levels = [0, 0, 0];
    const addLayer = (name: string, blend: number, background = true): Layer => {
        const l = new Layer(name, null, scene, background);
        l.alphaBlendingMode = blend;
        l.color = new Color4(1, 1, 1, 0);
        l.isEnabled = false;
        return l;
    };
    const addLiving = (name: string, kind: "lights" | "beam"): LivingLayer => {
        const l = new LivingLayer(name, scene, kind, sea);
        l.alphaBlendingMode = Constants.ALPHA_ADD;
        l.color = new Color4(1, 1, 1, 0);
        l.isEnabled = false;
        return l;
    };

    /** Lights pictures cut into their lights (the windows: each one's own number, for the shader), the last few used */
    interface Cut {
        tex: RawTexture | null;
        used: number;
        waiting: LivingLayer[];
    }
    const cuts = new Map<string, Cut>();
    let uses = 0;
    const shown = (l: LivingLayer): boolean => groups.some((list) => list.some((o) => o.layer === l));
    const trimCuts = (): void => {
        if (cuts.size <= KEEP_CUT) return;
        const inUse = new Set(groups.flat().map((o) => o.layer.ids));
        const idle = [...cuts.entries()].filter(([, c]) => c.tex && !inUse.has(c.tex)).sort((a, b) => a[1].used - b[1].used);
        while (cuts.size > KEEP_CUT && idle.length) {
            const [file, c] = idle.shift()!;
            c.tex?.dispose();
            cuts.delete(file);
        }
    };
    const cutLights = (file: string, layer: LivingLayer): void => {
        const have = cuts.get(file);
        if (have) {
            have.used = ++uses;
            if (have.tex) layer.ids = have.tex;
            else have.waiting.push(layer);
            return;
        }
        const cut: Cut = { tex: null, used: ++uses, waiting: [layer] };
        cuts.set(file, cut);
        later(async () => {
            // (a view whose far things are out of focus: its lights run into one another, and are left whole. By
            // now it is known: every view's picture of what is where was read before this)
            const of = layer.view;
            const p = of && isSoft(of.blur, of.sight.size[0]) ? null : await pixelsOf(url(file));
            if (!p) {
                cuts.delete(file);
                return;
            }
            const map = mapLights(p.data, p.width, p.height, 4);
            flipRows(map.data, p.width, p.height);
            const tex = RawTexture.CreateRGBATexture(map.data, p.width, p.height, scene, false, false, Texture.NEAREST_SAMPLINGMODE);
            clamp(tex);
            cut.tex = tex;
            for (const l of cut.waiting) if (shown(l)) l.ids = tex;
            cut.waiting = [];
            trimCuts();
        });
    };

    const load = (g: number, file: string, ms: number): void => {
        const layer = addLiving(`deck-lights-${g}`, "lights");
        const of = fileView.get(file);
        layer.view = of ? seenOf(of) : null;
        const tex = new Texture(url(file), scene, {
            noMipmap: false,
            invertY: true,
            onLoad: () => {
                if (wanted[g] !== file) {
                    tex.dispose();
                    layer.dispose();
                    return;
                }
                layer.texture = tex;
                fitTex(tex);
                for (const o of groups[g]!) o.dir = -1;
                groups[g]!.push({ layer, file, k: ms <= 0 ? 1 : 0, dir: 1, ms });
                if (ms <= 0) for (const o of groups[g]!) if (o.dir < 0) o.k = 0;
                // the windows (the first group is the street lamps and what they light: it stays whole)
                if (g > 0) cutLights(file, layer);
            },
            onError: () => layer.dispose()
        });
    };

    // ---------- the lighthouse: its beams in the haze, its lamp's flash, its light on the water (one per view shown) ----------
    interface Beam {
        layer: LivingLayer;
        view: string;
        k: number;
        dir: 1 | -1;
        ms: number;
    }
    const beams: Beam[] = [];
    let fadeMs = 0;
    const beamFor = (view: StudyView): void => {
        if (!lighthouse || beams.some((b) => b.dir > 0 && b.view === view.id)) return;
        for (const b of beams) b.dir = -1;
        const layer = addLiving("deck-beam", "beam");
        // (no picture of its own: this one only carries the window's fit)
        const fit = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene, false, false, Texture.NEAREST_SAMPLINGMODE);
        layer.texture = fit;
        fitTex(fit);
        layer.view = seenOf(view);
        layer.setLamp(lighthouse, sightUv(layer.view.sight, lighthouse));
        beams.push({ layer, view: view.id, k: fadeMs <= 0 || !beams.length ? 1 : 0, dir: 1, ms: Math.max(1, fadeMs) });
    };

    // ---------- the night sky: the real stars, the Milky Way, shooting stars (one picture per view shown) ----------
    interface Night {
        layer: LivingLayer;
        view: StudyView;
        tex: RawTexture;
        data: Uint8Array;
        k: number;
        dir: 1 | -1;
        ms: number;
        /** The deck's clock when its stars were drawn, and the faintest drawn then */
        at: number;
        faintest: number;
    }
    const nights: Night[] = [];
    let starLevel = 0;
    let faintest = -2;
    let starsDrawn = 0;
    const meteors: Meteor[] = [];
    let fallen = 0;
    /** The sky's turn now (equatorial to the room), and the clock it is for */
    let turnNow: M3 | null = null;
    let lastState: DeckState | null = null;
    const nightFor = (view: StudyView): Night => {
        const have = nights.find((n) => n.dir > 0 && n.view.id === view.id);
        if (have) return have;
        for (const n of nights) n.dir = -1;
        const layer = new LivingLayer("deck-stars", scene, "stars", sea);
        layer.alphaBlendingMode = Constants.ALPHA_ADD;
        layer.color = new Color4(1, 1, 1, 0);
        layer.isEnabled = false;
        const [w, h] = [view.width, view.height];
        const data = new Uint8Array(w * h * 4);
        const tex = RawTexture.CreateRGBATexture(data, w, h, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
        clamp(tex);
        layer.texture = tex;
        fitTex(tex);
        layer.view = seenOf(view);
        const made: Night = { layer, view, tex, data, k: fadeMs <= 0 || !nights.length ? 1 : 0, dir: 1, ms: Math.max(1, fadeMs), at: -Infinity, faintest: -9 };
        nights.push(made);
        return made;
    };
    const dropNight = (n: Night): void => {
        n.layer.dispose();
        n.tex.dispose();
        nights.splice(nights.indexOf(n), 1);
    };
    /** The stars as the view sees them now: rows bottom first, each one's number in the alpha */
    const drawStars = (n: Night, m: M3): void => {
        const of = n.layer.view!;
        const s = of.sight;
        const [w, h] = s.size;
        const xx = s.x[0] ** 2 + s.x[1] ** 2 + s.x[2] ** 2;
        const yy = s.y[0] ** 2 + s.y[1] ** 2 + s.y[2] ** 2;
        // a view whose far things are out of focus: each star a wider, fainter disc (a little less light than it
        // has, or only the brightest few would show at all)
        const soft = isSoft(of.blur, w) ? of.blur * 0.25 : 0;
        const data = n.data;
        data.fill(0);
        let count = 0;
        const one = (st: Star, i: number): void => {
            if (st.mag > faintest + 0.5) return;
            const d = turn(m, st.dir);
            if (d[2] < -0.01) return;
            const z = d[0] * s.f[0] + d[1] * s.f[1] + d[2] * s.f[2];
            if (z <= 0.05) return;
            const x = (0.5 + (0.5 * (d[0] * s.x[0] + d[1] * s.x[1] + d[2] * s.x[2])) / (z * xx)) * w;
            const y = (0.5 + (0.5 * (d[0] * s.y[0] + d[1] * s.y[1] + d[2] * s.y[2])) / (z * yy)) * h;
            if (x < -10 || x > w + 10 || y < -10 || y > h + 10) return;
            const air = throughAir(altitudeOf(d));
            if (air <= 0) return;
            const look = starLook(st.mag);
            let sigma = look.sigma;
            // (the faintest come out over half a magnitude as it gets dark)
            let peak = look.peak * air * Math.min(1, faintest + 0.5 - st.mag);
            if (soft) {
                const wide = Math.hypot(sigma, soft);
                peak *= Math.pow(sigma / wide, 1.3);
                sigma = wide;
            }
            if (peak < 1.5) return;
            if (splat(data, w, h, x, y, sigma, peak, st.color, seedOf(i)) > 0) count++;
            // a glow round the brightest
            if (peak > 120) splat(data, w, h, x, y, sigma * 4, peak * 0.06, st.color, null);
        };
        brightStars().forEach(one);
        if (faintest > 6.4) faintStars().forEach((st, i) => one(st, i + 10000));
        n.tex.update(data);
        n.at = time;
        n.faintest = faintest;
        starsDrawn = count;
    };
    /** A room direction's place in a view's picture (null: behind it) */
    const dirUv = (n: Night, d: V3): [number, number] | null => {
        const p = n.layer.view!.sight.pos;
        return sightUv(n.layer.view!.sight, [p[0] + d[0] * 1000, p[1] + d[1] * 1000, p[2] + d[2] * 1000]);
    };
    const shoot = (n: Night): void => {
        const m = turnNow;
        const shower = lastState ? showerAt(lastState.at) : null;
        const radiant = m && shower ? turn(m, equatorial(shower.shower.ra, shower.shower.dec)) : null;
        // (a shower's own stars come out of its radiant; the odd one any way)
        const fromShower = shower && radiant ? Math.random() < (shower.zhr * 0.12) / meteorsPerHour(lastState!.at) : false;
        // its middle somewhere in the sky the view shows (low or high, not lost behind the haze at the horizon)
        const s = n.layer.view!.sight;
        let mid: V3 | null = null;
        for (let i = 0; i < 12 && !mid; i++) {
            const u = 2 * (0.1 + 0.8 * Math.random()) - 1;
            const v = 2 * (0.35 + 0.6 * Math.random()) - 1;
            const d: V3 = [s.f[0] + s.x[0] * u + s.y[0] * v, s.f[1] + s.x[1] * u + s.y[1] * v, s.f[2] + s.x[2] * u + s.y[2] * v];
            const alt = altitudeOf(d.map((x) => x / Math.hypot(d[0], d[1], d[2])) as V3);
            if (alt > 5 && alt < 50) mid = d;
        }
        if (!mid) return;
        meteors.push(newMeteor(Math.random, time, mid, fromShower ? radiant : null));
        while (meteors.length > 2) meteors.shift();
        fallen++;
    };

    // ---------- what is drawn on a canvas: gulls (over the picture), rain (in front of her) ----------
    const birdTex = new DynamicTexture("deck-birds", { width: 960, height: 540 }, scene, false);
    birdTex.hasAlpha = true;
    const birds = addLayer("deck-birds", Constants.ALPHA_COMBINE);
    birds.texture = birdTex;
    const rainTex = new DynamicTexture("deck-rain", { width: 960, height: 540 }, scene, false);
    rainTex.hasAlpha = true;
    const rainLayer = addLayer("deck-rain", Constants.ALPHA_COMBINE, false);
    rainLayer.texture = rainTex;
    for (const t of [birdTex, rainTex]) clamp(t);

    let drawn = 0;
    let flare = 0;
    /** Whether each canvas had anything on it last time (an empty one is not sent to the GPU again) */
    const had = { birds: false, rain: false };
    interface Gull {
        u: number;
        v: number;
        vu: number;
        size: number;
        phase: number;
        flap: number;
        glide: number;
    }
    const gulls: Gull[] = [];
    interface Drop {
        x: number;
        y: number;
        speed: number;
        len: number;
    }
    const drops: Drop[] = [];

    const drawBirds = (s: DeckState, dt: number): void => {
        const g = birdTex.getContext() as CanvasRenderingContext2D;
        g.clearRect(0, 0, 960, 540);
        const want = Math.round(5 * s.gulls);
        if (gulls.length < want && Math.random() < dt * 0.25) {
            const fromLeft = Math.random() < 0.5;
            gulls.push({ u: fromLeft ? -0.03 : 1.03, v: rand(0.55, 0.82), vu: (fromLeft ? 1 : -1) * rand(0.006, 0.018), size: rand(3, 7), phase: rand(0, 6), flap: rand(5, 8), glide: rand(0, 10) });
        }
        for (let i = gulls.length - 1; i >= 0; i--) {
            const b = gulls[i]!;
            b.u += b.vu * dt;
            b.v += 0.004 * Math.sin(time * 0.4 + b.phase) * dt;
            if (b.u < -0.06 || b.u > 1.06 || (gulls.length > want && Math.random() < dt * 0.05)) {
                gulls.splice(i, 1);
                continue;
            }
            // flapping, then gliding a while
            const gliding = Math.sin(time * 0.3 + b.glide) > 0.35;
            const w = gliding ? 0.25 : Math.sin(time * b.flap + b.phase);
            const x = b.u * 960;
            const y = (1 - b.v) * 540;
            const sz = b.size;
            g.strokeStyle = "rgba(38,40,46,0.75)";
            g.lineWidth = Math.max(1, sz * 0.22);
            g.beginPath();
            g.moveTo(x - sz, y - sz * 0.45 * w);
            g.quadraticCurveTo(x - sz * 0.45, y - sz * 0.35 - sz * 0.25 * w, x, y);
            g.quadraticCurveTo(x + sz * 0.45, y - sz * 0.35 - sz * 0.25 * w, x + sz, y - sz * 0.45 * w);
            g.stroke();
        }
    };

    const drawRain = (s: DeckState, dt: number): void => {
        const g = rainTex.getContext() as CanvasRenderingContext2D;
        g.clearRect(0, 0, 960, 540);
        const want = Math.round(420 * s.rain);
        while (drops.length < want) drops.push({ x: rand(-60, 1000), y: rand(-540, 540), speed: rand(700, 1100), len: rand(10, 26) });
        if (drops.length > want) drops.length = want;
        if (!drops.length) return;
        const slant = 0.12 + 0.6 * s.wind;
        g.strokeStyle = "rgba(205,215,228,0.28)";
        g.lineWidth = 1;
        g.beginPath();
        for (const d of drops) {
            d.y += d.speed * dt;
            d.x += d.speed * slant * dt;
            if (d.y > 560 || d.x > 1010) {
                d.y = rand(-80, -10);
                d.x = rand(-200, 960);
            }
            g.moveTo(d.x, d.y);
            g.lineTo(d.x - d.len * slant, d.y - d.len);
        }
        g.stroke();
    };

    const keepOrder = (): void => {
        // the picture's own layers are added as it changes: the lights and the gulls go over it, the rain last
        const mine = [...nights.map((n) => n.layer), ...groups.flat().map((x) => x.layer), ...beams.map((b) => b.layer), birds, rainLayer];
        for (const l of mine) {
            const i = scene.layers.indexOf(l);
            if (i >= 0) scene.layers.splice(i, 1);
        }
        scene.layers.push(...mine);
    };

    return {
        get debug() {
            const blur: Record<string, number> = {};
            for (const [id, v] of seen) blur[id] = v.blur;
            return {
                lights: [...wanted],
                levels: [...levels],
                flare,
                gulls: gulls.length,
                drops: drops.length,
                living: {
                    plates: plates.length,
                    lights: groups.flat().length,
                    beams: beams.length,
                    cut: groups.flat().filter((o) => o.layer.ids).length,
                    share: plates.filter((l) => l.share?.isReady()).length,
                    blur,
                    sea: { ...sea },
                    shaders: [...plates, ...groups.flat().map((o) => o.layer), ...beams.map((b) => b.layer), ...nights.map((n) => n.layer)].every((l) => l.alive)
                },
                sky: {
                    layers: nights.length,
                    level: starLevel,
                    faintest,
                    drawn: starsDrawn,
                    meteors: meteors.length,
                    fallen,
                    drift,
                    drifting: plates.filter((l) => l.pan && l.panNow[1] > 0).length
                }
            };
        },
        plateLayer(name, file) {
            const of = fileView.get(file);
            if (!of) return null;
            const layer = new LivingLayer(name, scene, "picture", sea);
            layer.view = seenOf(of);
            const plate = of.plates.find((p) => p.file === file);
            // what the lantern lights wavers with its flame: the picture of how much of the light is its own
            if (plate?.share && isFlame(plate.shareLight)) {
                let t = shares.get(plate.share);
                if (!t) {
                    t = new Texture(url(plate.share), scene, { noMipmap: true, invertY: true, samplingMode: Texture.BILINEAR_SAMPLINGMODE });
                    clamp(t);
                    shares.set(plate.share, t);
                }
                layer.share = t;
            }
            // its lighting: a night's own stars give way to the real ones; the clouds of a sky it has drift
            const lighting = room.variants.find((v) => v.id === plate?.variant);
            const rain = lighting?.weather === "rain";
            const drifts = cloudDrift(lighting?.phase ?? null, rain);
            plateOf.set(layer, { night: lighting?.phase === "night" && !rain, drift: drifts });
            const sky = lighting?.sky;
            if (sky && drifts.amount > 0) {
                const tex = panFor(sky);
                layer.pan = tex;
                layer.panLat[0] = sky.lat[0] * RAD;
                layer.panLat[1] = sky.lat[1] * RAD;
                const setWidth = (): void => {
                    layer.panLat[2] = (tex.getSize().width || 4096) / (2 * Math.PI);
                };
                if (tex.isReady()) setWidth();
                else tex.onLoadObservable.addOnce(setWidth);
                if (sky.sun) {
                    layer.panSun[0] = sky.sun[0];
                    layer.panSun[1] = sky.sun[1];
                    layer.panSun[2] = sky.sun[2];
                    layer.panSun[3] = 1;
                }
            }
            plates.push(layer);
            layer.onDisposeObservable.add(() => {
                const i = plates.indexOf(layer);
                if (i >= 0) plates.splice(i, 1);
                plateOf.delete(layer);
                if (sky && layer.pan) panDone(sky);
            });
            return layer;
        },
        flame(lantern = 0) {
            return flameAt(time + lantern * 37.7);
        },
        shootingStar() {
            const n = nights.find((x) => x.dir > 0);
            if (n && starLevel > 0) shoot(n);
        },
        holdDrift(radians) {
            driftHeld = radians;
        },
        showLights(files, ms) {
            fadeMs = ms;
            for (let g = 0; g < 3; g++) {
                const file = files[g] ?? null;
                if (file === wanted[g]) continue;
                wanted[g] = file;
                if (file) load(g, file, ms);
                else for (const o of groups[g]!) o.dir = -1;
            }
            for (const list of groups) for (const o of list) o.ms = Math.max(1, ms);
        },
        fit(s, o) {
            scale = s;
            offset = o;
            for (const list of groups) for (const x of list) fitTex(x.layer.texture as Texture | null);
            for (const b of beams) fitTex(b.layer.texture as Texture | null);
            for (const n of nights) fitTex(n.tex);
            for (const t of [birdTex, rainTex]) fitTex(t);
        },
        update(dt, s) {
            time += dt;
            // (the shaders count in single precision: their clock starts again every four hours)
            sea.time = time % 14400;
            const look = seaLook(s.phase, s.elevation, s.rain > 0.5, s.windSpeed);
            sea.run = look.run;
            sea.rough = look.rough;
            sea.glint = seaMark ? look.glint : 0;
            lastState = s;

            // the night sky, as this view sees it (a cut to another view fades the one into the other)
            const out = starsOut(s.phase, s.elevation, s.rain > 0.5, s.cloud);
            starLevel = out.level;
            faintest = out.faintest;
            if (starLevel > 0 && anyNight) {
                const m = skyTurn(s.at, s.place);
                turnNow = m;
                const now = nightFor(s.view);
                if (time - now.at >= STARS_EVERY || Math.abs(now.faintest - faintest) > 0.25) drawStars(now, m);
                // the galaxy's axes in the room: toward its centre, at right angles to that along its middle, its pole
                const pole = turn(m, GALACTIC_POLE);
                const c0 = turn(m, GALACTIC_CENTRE);
                const along = c0[0] * pole[0] + c0[1] * pole[1] + c0[2] * pole[2];
                const cx: V3 = [c0[0] - pole[0] * along, c0[1] - pole[1] * along, c0[2] - pole[2] * along];
                const cl = Math.hypot(cx[0], cx[1], cx[2]) || 1;
                const gx: V3 = [cx[0] / cl, cx[1] / cl, cx[2] / cl];
                const gy: V3 = [pole[1] * gx[2] - pole[2] * gx[1], pole[2] * gx[0] - pole[0] * gx[2], pole[0] * gx[1] - pole[1] * gx[0]];
                // a shooting star now and then (more on a shower's night), once it is dark enough to see one
                if (starLevel > 0.3 && Math.random() < (meteorsPerHour(s.at) / 3600) * dt) shoot(now);
                for (let i = meteors.length - 1; i >= 0; i--) if (time - meteors[i]!.start > meteors[i]!.seconds) meteors.splice(i, 1);
                for (const n of nights) {
                    const l = n.layer;
                    l.galaxy.set([...gx, ...gy, ...pole]);
                    l.stars[0] = starLevel;
                    l.stars[1] = TWINKLE;
                    // (the Milky Way only once it is quite dark)
                    l.stars[2] = MILKY_WAY * Math.max(0, Math.min(1, (faintest - 4.5) / 2.5));
                    const shown = n.dir > 0 ? meteors.map((x) => ({ x, a: dirUv(n, x.from), b: dirUv(n, x.to) })).filter((x) => x.a && x.b) : [];
                    for (const [k, seg] of [l.meteorA, l.meteorB].entries()) {
                        const one = shown[k];
                        if (one) {
                            seg[0] = one.a![0];
                            seg[1] = one.a![1];
                            seg[2] = one.b![0];
                            seg[3] = one.b![1];
                        }
                        l.meteors[k * 2] = one ? (time - one.x.start) / one.x.seconds : 0;
                        l.meteors[k * 2 + 1] = one ? one.x.bright : 0;
                    }
                }
            }
            for (let i = nights.length - 1; i >= 0; i--) {
                const n = nights[i]!;
                n.k = Math.max(0, Math.min(1, n.k + (n.dir * dt * 1000) / n.ms));
                if ((n.dir < 0 && n.k <= 0) || starLevel <= 0) {
                    dropNight(n);
                    continue;
                }
                n.layer.color.a = n.k;
                n.layer.isEnabled = n.k * starLevel > 0.002;
            }
            if (starLevel <= 0) meteors.length = 0;
            // the night's picture gives up its own stars once the real ones are drawn (a machine that cannot draw
            // them: the picture's own twinkle, as before)
            const live = nights.find((n) => n.dir > 0 && n.layer.alive);
            const real = live ? live.k * starLevel : 0;

            // the clouds sway round the zenith with the wind: a long way one way (DRIFT_SWAY), then slowly back (a
            // wind that turns round only turns them back, it never makes them jump)
            sway += (driftSpeed(s.windSpeed, s.windFrom) / DRIFT_SWAY) * dt;
            // (east as the views that look north see it: round the zenith the other way)
            drift = driftHeld ?? -DRIFT_SWAY * RAD * Math.sin(sway);

            for (const l of plates) {
                const of = plateOf.get(l);
                const night = !!of?.night;
                l.life[0] = night ? look.stars * (1 - Math.min(1, real * 4)) : look.stars;
                l.life[1] = l.share ? flameAt(time) : 0;
                l.life[2] = seaMark ? 1 : 0;
                l.night[0] = night ? Math.min(1, real * 4) : 0;
                l.night[1] = night ? DEEPEN * real : 0;
                l.night[2] = DEEPEN_FROM;
                l.night[3] = DEEPEN_TO;
                l.panNow[0] = drift;
                l.panNow[1] = of && l.pan?.isReady() ? of.drift.amount : 0;
                l.panNow[2] = of?.drift.detail ? 1 : 0;
            }
            levels = [...s.lights];
            for (let g = 0; g < 3; g++) {
                const list = groups[g]!;
                for (let i = list.length - 1; i >= 0; i--) {
                    const o = list[i]!;
                    o.k = Math.max(0, Math.min(1, o.k + (o.dir * dt * 1000) / o.ms));
                    if (o.dir < 0 && o.k <= 0) {
                        o.layer.texture?.dispose();
                        o.layer.dispose();
                        list.splice(i, 1);
                        continue;
                    }
                    // how far the group is on is the shader's: the windows come on one by one, not all dimly at once
                    // (a machine that cannot compile it: the whole group at once, as rendered)
                    const l = o.layer;
                    l.color.a = l.plain ? o.k * levels[g]! : o.k;
                    l.isEnabled = o.k * levels[g]! > 0.002;
                    l.lights[0] = levels[g]!;
                    l.lights[1] = SHIMMER;
                    l.lights[2] = g > 0 ? 1 : 0;
                    l.lights[3] = g > 0 ? 0 : LAMP_SHIMMER;
                    // the harbour light goes out and comes on again (it is in the lamps' picture)
                    const at = g === 0 && beacon && l.view ? sightUv(l.view.sight, beacon) : null;
                    l.blink[0] = at ? at[0] : -9;
                    l.blink[1] = at ? 0.03 : 0.01;
                    l.blink[2] = at ? beaconAt(time) : 1;
                }
            }
            // the lighthouse, as this view sees it (a cut to another view fades the one into the other)
            const lamps = s.lights[0];
            if (lighthouse && lamps > 0.02) beamFor(s.view);
            const bearing = beamBearing(time);
            flare = 0;
            for (let i = beams.length - 1; i >= 0; i--) {
                const b = beams[i]!;
                b.k = Math.max(0, Math.min(1, b.k + (b.dir * dt * 1000) / b.ms));
                if ((b.dir < 0 && b.k <= 0) || lamps <= 0.02) {
                    b.layer.dispose();
                    beams.splice(i, 1);
                    continue;
                }
                const l = b.layer;
                l.color.a = b.k;
                l.isEnabled = b.k * lamps > 0.002;
                l.beam[0] = bearing;
                l.beam[1] = BEAM_GAP;
                l.beam[2] = look.haze;
                l.beam[3] = lamps;
                if (b.dir > 0 && lighthouse && l.view) flare = Math.min(1.5, lampFlash(bearing, lighthouse, l.view.sight.pos)) * lamps;
            }
            // the drawn things at 30 frames a second at most
            drawn += dt;
            if (drawn >= 1 / 31) {
                const step = drawn;
                drawn = 0;
                const flying = gulls.length > 0 || s.gulls > 0;
                if (flying || had.birds) {
                    drawBirds(s, step);
                    birdTex.update();
                }
                had.birds = gulls.length > 0;
                birds.isEnabled = gulls.length > 0;
                birds.color.a = 1;
                const raining = drops.length > 0 || s.rain > 0;
                if (raining || had.rain) {
                    drawRain(s, step);
                    rainTex.update();
                }
                had.rain = drops.length > 0;
                rainLayer.isEnabled = drops.length > 0;
                rainLayer.color.a = 1;
            }
            keepOrder();
        }
    };
}
