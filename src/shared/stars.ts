// The night sky over her roof terrace (观景台): the real stars where you are, at this moment (the Yale Bright Star
// Catalogue, and fainter ones made up, thicker along the Milky Way), turning with the night; how bright each looks
// through the air near the sea's horizon; the Milky Way's place; and shooting stars, more of them on the nights of
// the great meteor showers. Pure (no Babylon, no DOM): deck.ts draws what this works out.
// .ts extensions: the Node test runner loads these files directly

import { BRIGHT_STARS } from "./brightStars.ts";
import type { SkyPhase, SkyPlace } from "./sky.ts";
import type { V3 } from "./study.ts";

const RAD = Math.PI / 180;

/** A star: where it is in the sky (a unit vector, J2000 equatorial: x to RA 0, z to the north pole), how bright (visual magnitude) and its colour (0..1) */
export interface Star {
    dir: V3;
    mag: number;
    color: V3;
}

/** A direction (unit vector, equatorial) from right ascension and declination (degrees) */
export function equatorial(ra: number, dec: number): V3 {
    const a = ra * RAD;
    const d = dec * RAD;
    return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
}

/** A star's colour (0..1, the brightest channel 1) from its temperature, half way to white: stars look nearly white to the eye */
export function starColor(kelvin: number): V3 {
    const t = Math.max(1000, Math.min(40000, kelvin)) / 100;
    const r = t <= 66 ? 255 : 329.7 * Math.pow(t - 60, -0.1332);
    const g = t <= 66 ? 99.47 * Math.log(t) - 161.1 : 288.1 * Math.pow(t - 60, -0.0755);
    const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5 * Math.log(t - 10) - 305;
    const c = [r, g, b].map((x) => Math.max(0, Math.min(255, x)));
    const top = Math.max(c[0]!, c[1]!, c[2]!) || 1;
    return [0.55 * (c[0]! / top) + 0.45, 0.55 * (c[1]! / top) + 0.45, 0.55 * (c[2]! / top) + 0.45];
}

let bright: Star[] | null = null;

/** The catalogue's stars (brightStars.ts: 6 bytes a star), read once */
export function brightStars(): Star[] {
    if (bright) return bright;
    const bin = typeof atob === "function" ? atob(BRIGHT_STARS) : Buffer.from(BRIGHT_STARS, "base64").toString("binary");
    const out: Star[] = [];
    for (let i = 0; i + 6 <= bin.length; i += 6) {
        const u16 = (k: number): number => bin.charCodeAt(i + k) | (bin.charCodeAt(i + k + 1) << 8);
        const ra = (u16(0) / 65535) * 360;
        const dec = (u16(2) / 65535) * 180 - 90;
        out.push({ dir: equatorial(ra, dec), mag: bin.charCodeAt(i + 4) / 20 - 1.5, color: starColor(bin.charCodeAt(i + 5) * 100 + 2000) });
    }
    bright = out;
    return out;
}

// ---------- the Milky Way ----------

/** The galaxy's north pole and its centre (J2000 equatorial) */
export const GALACTIC_POLE: V3 = equatorial(192.85948, 27.12825);
export const GALACTIC_CENTRE: V3 = equatorial(266.405, -28.93617);

/** How far from the Milky Way's middle line a direction is (galactic latitude, degrees) */
export function galacticLatitude(dir: V3): number {
    return Math.asin(Math.max(-1, Math.min(1, dot(dir, GALACTIC_POLE)))) / RAD;
}

/** A small seeded random number source (mulberry32): the same stars every time */
export function seeded(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

let faint: Star[] | null = null;

/**
 * Stars too faint for the catalogue (magnitude 6.5 … 8), made up: a dark sea's sky is full of them, thickest along
 * the Milky Way. The same ones every night (they turn with the rest)
 */
export function faintStars(count = 14000): Star[] {
    if (faint && faint.length === count) return faint;
    const rnd = seeded(20261213);
    const out: Star[] = [];
    while (out.length < count) {
        const z = rnd() * 2 - 1;
        const a = rnd() * 2 * Math.PI;
        const r = Math.sqrt(1 - z * z);
        const dir: V3 = [r * Math.cos(a), r * Math.sin(a), z];
        const b = galacticLatitude(dir);
        // thicker along the Milky Way
        if (rnd() * 2.2 > 0.45 + 1.75 * Math.exp(-((b / 14) ** 2))) continue;
        // many more faint ones than bright
        const mag = 6.5 + 1.5 * Math.pow(rnd(), 0.45);
        out.push({ dir, mag, color: starColor(3500 + rnd() * 7500) });
    }
    faint = out;
    return out;
}

// ---------- where the sky stands now ----------

/** Greenwich mean sidereal time, degrees */
export function siderealDegrees(ms: number): number {
    const n = ms / 86_400_000 + 2440587.5 - 2451545.0;
    return (((280.46061837 + 360.98564736629 * n) % 360) + 360) % 360;
}

/** 3×3, row by row */
export type M3 = [number, number, number, number, number, number, number, number, number];

/**
 * The turn that takes a star's direction (equatorial) to the room's (metres, Z up: +X south, +Y east, the
 * roof terrace's way round) for a place at a moment
 */
export function skyTurn(ms: number, place: Pick<SkyPlace, "lat" | "lon">): M3 {
    const lst = (siderealDegrees(ms) + place.lon) * RAD;
    const phi = place.lat * RAD;
    const c = Math.cos(lst);
    const s = Math.sin(lst);
    // the equator's frame with x on the meridian: e' = Rz(-lst) e; then north, east and up for the latitude
    const north: V3 = [-Math.sin(phi), 0, Math.cos(phi)];
    const up: V3 = [Math.cos(phi), 0, Math.sin(phi)];
    const rz: M3 = [c, s, 0, -s, c, 0, 0, 0, 1];
    const row = (v: V3): V3 => [v[0] * rz[0] + v[1] * rz[3] + v[2] * rz[6], v[0] * rz[1] + v[1] * rz[4] + v[2] * rz[7], v[0] * rz[2] + v[1] * rz[5] + v[2] * rz[8]];
    const south = row([-north[0], -north[1], -north[2]]);
    const east = row([0, 1, 0]);
    const upr = row(up);
    return [...south, ...east, ...upr] as M3;
}

export function turn(m: M3, v: V3): V3 {
    return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
}

function dot(a: V3, b: V3): number {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** Height above the horizon (degrees) of a room direction */
export function altitudeOf(dir: V3): number {
    return Math.asin(Math.max(-1, Math.min(1, dir[2]))) / RAD;
}

/**
 * How much of a star's light comes through the air at a height (degrees): the thicker air near the horizon dims
 * it, and the sea's haze takes it within a few degrees of the horizon
 */
export function throughAir(altitude: number): number {
    const h = Math.max(altitude, 0.5);
    const airmass = 1 / (Math.sin(h * RAD) + 0.15 * Math.pow(h + 3.885, -1.253));
    return Math.pow(10, -0.4 * 0.22 * (airmass - 1)) * Math.max(0, Math.min(1, (altitude - 0.3) / 2.5));
}

/**
 * How a star of a magnitude is drawn in the picture: its peak (0..255 added to the sky; more than 255 is a
 * bigger burnt middle) and how wide (pixels, the gaussian's sigma). Brighter than the eye would see at a town's
 * edge, as from a dark shore: Breeze asked for a sky full of stars
 */
export function starLook(mag: number): { peak: number; sigma: number } {
    const f = Math.pow(10, -0.4 * mag);
    return { peak: 900 * Math.pow(f, 0.4), sigma: 0.85 + 0.6 * Math.min(1, Math.pow(f, 0.3)) };
}

/**
 * How far the stars are out (0..1) and the faintest that shows (magnitude): none by day or in the rain; the
 * brightest first as the blue hour deepens, all of them once the sun is 11° down; a cloudy sky (cloud cover
 * 0..100, when the real weather is asked for) hides most
 */
export function starsOut(phase: SkyPhase, elevation: number, rain: boolean, cloud: number | null): { level: number; faintest: number } {
    if (rain || phase === "day" || phase === "golden" || phase === "dawn") return { level: 0, faintest: -2 };
    const dark = Math.max(0, Math.min(1, (-2 - elevation) / 9));
    const faintest = -1 + 9 * dark;
    const clouds = cloud === null ? 0 : Math.max(0, Math.min(1, cloud / 100));
    return { level: Math.min(1, dark * 3) * (1 - 0.85 * clouds), faintest };
}

// ---------- shooting stars ----------

export interface Shower {
    name: string;
    /** Peak: month (1-12) and day */
    month: number;
    day: number;
    /** Zenithal hourly rate at the peak, and how many days it takes to fall to half */
    zhr: number;
    halfDays: number;
    /** Its radiant (J2000, degrees) */
    ra: number;
    dec: number;
}

/** The year's main meteor showers (IMO calendar, rounded) */
export const SHOWERS: Shower[] = [
    { name: "象限仪座流星雨", month: 1, day: 3, zhr: 110, halfDays: 0.4, ra: 230, dec: 49 },
    { name: "天琴座流星雨", month: 4, day: 22, zhr: 18, halfDays: 0.8, ra: 271, dec: 34 },
    { name: "宝瓶座η流星雨", month: 5, day: 6, zhr: 50, halfDays: 3, ra: 338, dec: -1 },
    { name: "英仙座流星雨", month: 8, day: 12, zhr: 100, halfDays: 1.5, ra: 48, dec: 58 },
    { name: "天龙座流星雨", month: 10, day: 8, zhr: 10, halfDays: 0.3, ra: 262, dec: 54 },
    { name: "猎户座流星雨", month: 10, day: 21, zhr: 20, halfDays: 2, ra: 95, dec: 16 },
    { name: "狮子座流星雨", month: 11, day: 17, zhr: 15, halfDays: 1, ra: 152, dec: 22 },
    { name: "双子座流星雨", month: 12, day: 14, zhr: 150, halfDays: 1, ra: 112, dec: 33 },
    { name: "小熊座流星雨", month: 12, day: 22, zhr: 10, halfDays: 0.5, ra: 217, dec: 76 }
];

/** The shower going on at a moment (the strongest), and how strong it is now (its ZHR here and now) */
export function showerAt(ms: number): { shower: Shower; zhr: number } | null {
    const at = new Date(ms);
    let best: { shower: Shower; zhr: number } | null = null;
    for (const s of SHOWERS) {
        let days = Infinity;
        for (const y of [at.getUTCFullYear() - 1, at.getUTCFullYear(), at.getUTCFullYear() + 1]) days = Math.min(days, Math.abs(ms - Date.UTC(y, s.month - 1, s.day, 12)) / 86_400_000);
        const zhr = s.zhr * Math.pow(0.5, days / s.halfDays);
        if (zhr >= 2 && (!best || zhr > best.zhr)) best = { shower: s, zhr };
    }
    return best;
}

/** How many shooting stars an hour cross what the terrace's view shows of the sky: a few on any night, many more at a shower's peak */
export function meteorsPerHour(ms: number): number {
    const s = showerAt(ms);
    return 5 + (s ? s.zhr * 0.12 : 0);
}

/** A shooting star: from where to where across the sky (room directions), when (seconds on the deck's clock), how long, how bright (0..1) */
export interface Meteor {
    from: V3;
    to: V3;
    start: number;
    seconds: number;
    bright: number;
}

/**
 * A new shooting star at `start` (the deck's clock, seconds) whose streak has its middle at `mid` (a room direction:
 * somewhere in the sky the view shows). A shower's flies out from its radiant (`radiant`, a room direction, when it
 * is up); the others any way, but mostly down. `rnd` gives 0..1
 */
export function newMeteor(rnd: () => number, start: number, mid: V3, radiant: V3 | null): Meteor {
    const ml = Math.hypot(mid[0], mid[1], mid[2]) || 1;
    const m: V3 = [mid[0] / ml, mid[1] / ml, mid[2] / ml];
    // which way it goes (a direction across the sky at its middle)
    let way: V3;
    const fromRadiant = radiant && altitudeOf(radiant) > -10 && dot(m, radiant) < 0.99;
    if (fromRadiant) {
        // away from the radiant, along the great circle through both: minus the radiant's part across the sky here
        const d = dot(m, radiant!);
        way = [m[0] * d - radiant![0], m[1] * d - radiant![1], m[2] * d - radiant![2]];
    } else {
        const az = Math.atan2(m[1], m[0]);
        const alt = Math.asin(Math.max(-1, Math.min(1, m[2])));
        const across = (rnd() - 0.5) * 2;
        const fall = 0.4 + rnd();
        const e: V3 = [-Math.sin(az), Math.cos(az), 0];
        const down: V3 = [Math.sin(alt) * Math.cos(az), Math.sin(alt) * Math.sin(az), -Math.cos(alt)];
        way = [e[0] * across + down[0] * fall, e[1] * across + down[1] * fall, e[2] * across + down[2] * fall];
    }
    // (across the sky at its middle, a unit)
    const along = dot(way, m);
    way = [way[0] - m[0] * along, way[1] - m[1] * along, way[2] - m[2] * along];
    const wl = Math.hypot(way[0], way[1], way[2]) || 1;
    way = [way[0] / wl, way[1] / wl, way[2] / wl];
    const half = ((5 + 12 * rnd()) * RAD) / 2;
    const c = Math.cos(half);
    const s = Math.sin(half);
    return {
        from: [m[0] * c - way[0] * s, m[1] * c - way[1] * s, m[2] * c - way[2] * s],
        to: [m[0] * c + way[0] * s, m[1] * c + way[1] * s, m[2] * c + way[2] * s],
        start,
        seconds: 0.35 + 0.6 * rnd(),
        bright: 0.45 + 0.55 * rnd() * rnd()
    };
}

// ---------- clouds drifting by day ----------

/**
 * How the sky's clouds drift in a lighting: how much of the sky moves (0..1), and whether only its detail does (a
 * glow round the sun after it has set must stay where the sun is). A fog with nothing in it, and the night (its
 * stars are drawn), stay as they are
 */
export function cloudDrift(phase: SkyPhase | null, rain: boolean): { amount: number; detail: boolean } {
    if (!phase) return { amount: 0, detail: false };
    if (rain) return { amount: 1, detail: false };
    switch (phase) {
        case "day":
            return { amount: 1, detail: false };
        case "blue":
            return { amount: 0.8, detail: true };
        case "golden":
            return { amount: 0.7, detail: true };
        default:
            return { amount: 0, detail: false };
    }
}

/** The clouds sway this far (degrees) round where they were rendered: the sun's light on the terrace stays true */
export const DRIFT_SWAY = 12;

/**
 * How fast the clouds drift (degrees a second, round the zenith) in a wind (metres a second), and which way:
 * +1 when the wind blows from the west (they move east, to the right in views that look north)
 */
export function driftSpeed(wind: number, windFrom: number): number {
    const speed = Math.max(0.035, Math.min(0.15, 0.025 * wind));
    const toEast = Math.sin((windFrom + 180) * RAD);
    return speed * (toEast < -0.2 ? -1 : 1);
}
