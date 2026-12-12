// Her walking on the desktop: along the line she stands on (the bottom of the screen above the Dock, or the top of a
// window), turned mostly sideways and stepping in place while the window moves at her own pace. She strolls near her
// own spot now and then, steps aside when the mouse is busy behind her, and walks over or away when asked from the
// menus. Pure (no Electron, no Babylon), so the tests can drive it: the settings, when she strolls, where she goes.
// .ts extensions: the Node test runner loads these files directly
import { CENTER_BONES, CLOCK_GAP_MS, isNight, type PositionTrack, ROOT_BONES, sideAt } from "./idle.ts";

/** How often she strolls on her own */
export type StrollPace = "off" | "sometimes" | "often";
/** How far she goes when she is put out: only turns her face, to the far end of the screen, or off it for a while */
export type MoodAway = "none" | "far" | "off";

export interface WalkSettings {
    /** She may walk about by herself (strolling, stepping aside); asked from the menus, she walks either way */
    enabled: boolean;
    stroll: StrollPace;
    /** The mouse is busy behind her: she steps aside */
    stepAside: boolean;
    /** Minutes of you using the computer without talking to her or touching her before she comes over (0 = never) */
    seekAfterMin: number;
    /** When her mood is put out at its strongest, how far she goes */
    moodAway: MoodAway;
}

export const DEFAULT_WALK: WalkSettings = { enabled: true, stroll: "sometimes", stepAside: true, seekAfterMin: 90, moodAway: "off" };

export const SEEK_CHOICES: { min: number; label: string }[] = [
    { min: 0, label: "不来找" },
    { min: 45, label: "45 分钟" },
    { min: 90, label: "1.5 小时（推荐）" }
];

export const MOOD_AWAY: { id: MoodAway; label: string; note: string }[] = [
    { id: "none", label: "只别过脸，不走", note: "心情再不好也站在原地，只是脸色和别过脸" },
    { id: "far", label: "走到屏幕另一头为止", note: "她写下明显不高兴（强弱 2 以上）时走到离你远的那一头，消气了走回来" },
    {
        id: "off",
        label: "可以走出屏幕一会儿（推荐）",
        note: "明显不高兴时走到另一头；最不高兴（强弱 3）时走出屏幕，最多 15 分钟自己回来，菜单栏里随时叫得回来"
    }
];

export const STROLL_PACES: { id: StrollPace; label: string; note: string }[] = [
    { id: "off", label: "不闲逛", note: "只在你叫她、该睡觉了或让开时才走" },
    { id: "sometimes", label: "偶尔（推荐）", note: "大约 3–6 分钟在自己的位置附近走几步" },
    { id: "often", label: "常常", note: "大约 1–2 分钟走一次" }
];

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Fills in missing walk settings and drops values that are not allowed */
export function normalizeWalk(raw: unknown): WalkSettings {
    const r = isObj(raw) ? raw : {};
    const stroll = STROLL_PACES.some((p) => p.id === r["stroll"]) ? (r["stroll"] as StrollPace) : DEFAULT_WALK.stroll;
    return {
        enabled: r["enabled"] !== false,
        stroll,
        stepAside: r["stepAside"] !== false,
        seekAfterMin: SEEK_CHOICES.some((c) => c.min === r["seekAfterMin"]) ? (r["seekAfterMin"] as number) : DEFAULT_WALK.seekAfterMin,
        moodAway: MOOD_AWAY.some((m) => m.id === r["moodAway"]) ? (r["moodAway"] as MoodAway) : DEFAULT_WALK.moodAway
    };
}

// ---------- how she walks ----------

/** She turns this far to walk (degrees; 90 = side on): mostly sideways, a little toward you */
export const WALK_YAW = 75;
/** Seconds to reach full pace from standing, and to stop from it */
export const WALK_EASE_SEC = 0.3;
/** Her pace (scene units a second) when the walking motion cannot tell, and the range it is kept in */
export const WALK_SPEED = { fallback: 13, min: 6, max: 17 };
/** Of the walking motion's own pace: a little slower, unhurried (the motion is slowed to match, so no feet slide) */
export const WALK_PACE = 0.8;

/** Her pace from her walking motion's own (null: the motion's pace is unknown) and how fast to play it */
export function walkPace(clipSpeed: number | null): { unitsPerSec: number; rate: number } {
    if (!clipSpeed || !(clipSpeed > 0)) return { unitsPerSec: WALK_SPEED.fallback, rate: 1 };
    const unitsPerSec = Math.max(WALK_SPEED.min, Math.min(WALK_SPEED.max, clipSpeed * WALK_PACE));
    return { unitsPerSec, rate: unitsPerSec / clipSpeed };
}

/** A stride cycle is this long at least / at most (frames, 30 a second) */
const CYCLE_FRAMES = { min: 12, max: 180 };

/**
 * A walking motion that walks off across the floor (most MMD walks do; a looping one from Mixamo stays in place):
 * one stride cycle from its steady middle, to loop in place, and how fast it travels then (units a second). The
 * cycle runs from one strike of the left foot to the next; the first and last strides (setting off, stopping) are
 * left out when there are others. Null when it doesn't look like a walk (no foot IK, fewer than two strides).
 */
export function walkCycle(tracks: readonly PositionTrack[]): { from: number; to: number; unitsPerSec: number } | null {
    const foot = tracks.find((t) => t.name === "左足ＩＫ") ?? tracks.find((t) => t.name === "右足ＩＫ");
    if (!foot || foot.frameNumbers.length < 4) return null;
    const n = foot.frameNumbers.length;
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < n; i++) {
        lo = Math.min(lo, foot.positions[i * 3 + 1]!);
        hi = Math.max(hi, foot.positions[i * 3 + 1]!);
    }
    if (!(hi - lo > 0.1)) return null;
    // the foot comes down: from its lifted part to its lowest quarter
    const low = lo + (hi - lo) * 0.25;
    const strikes: number[] = [];
    for (let i = 1; i < n; i++) if (foot.positions[i * 3 + 1]! <= low && foot.positions[(i - 1) * 3 + 1]! > low) strikes.push(foot.frameNumbers[i]!);
    const cycles: [number, number][] = [];
    for (let i = 1; i < strikes.length; i++) {
        const len = strikes[i]! - strikes[i - 1]!;
        if (len >= CYCLE_FRAMES.min && len <= CYCLE_FRAMES.max) cycles.push([strikes[i - 1]!, strikes[i]!]);
    }
    if (!cycles.length) return null;
    // the steady part: without the first and last stride when there are more, then the one nearest the middle
    const steady = cycles.length > 2 ? cycles.slice(1, -1) : cycles;
    const mid = (foot.frameNumbers[0]! + foot.frameNumbers[n - 1]!) / 2;
    const [from, to] = steady.reduce((a, b) => (Math.abs((b[0] + b[1]) / 2 - mid) < Math.abs((a[0] + a[1]) / 2 - mid) ? b : a));
    // how far her whole body travels over it (the root and the centre together)
    const moving = tracks.filter((t) => ROOT_BONES.includes(t.name) || CENTER_BONES.includes(t.name));
    let dx = 0;
    let dz = 0;
    for (const t of moving) {
        const [x0, z0] = sideAt(t, from);
        const [x1, z1] = sideAt(t, to);
        dx += x1 - x0;
        dz += z1 - z0;
    }
    const unitsPerSec = (Math.hypot(dx, dz) / (to - from)) * 30;
    return unitsPerSec > 1 ? { from, to, unitsPerSec } : null;
}

// ---------- her steps, fitted to her legs ----------

type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
/** A walk's bone track as babylon-mmd keeps it: positions with their curves, and turns (x, y, z, w) with theirs */
export interface WalkTrack extends PositionTrack {
    /** 12 a key: x, y, z each x1, x2, y1, y2 (0–127); none: straight lines */
    positionInterpolations?: ArrayLike<number>;
    rotations?: ArrayLike<number>;
    /** 4 a key: x1, x2, y1, y2 (0–127) */
    rotationInterpolations?: ArrayLike<number>;
    physicsToggles?: ArrayLike<number>;
}
/** One of her legs in its rest pose (her own space): the hip joint (足), the ankle (足首), the toe (つま先), the leg's length */
export interface LegRest {
    side: "左" | "右";
    hip: Vec3;
    ankle: Vec3;
    /** Her toe, for keeping the foot out of the floor; none: only the ankle is kept out of it */
    toe?: Vec3;
    leg: number;
}
/** A foot IK track fitted to her legs, a key on every frame (straight lines between them), to play instead */
export interface FittedFoot {
    frameNumbers: Uint32Array;
    positions: Float32Array;
    rotations: Float32Array;
    physicsToggles: Uint8Array;
}
/** How a walk's steps were fitted to her legs (fitStride), to apply (fittedTracks, dropCentre) */
export interface StrideFit {
    /** Steps this much of their length (1 = as made) */
    scale: number;
    /** Her hips this much lower throughout (units) */
    drop: number;
    /** Per leg: the middle of the foot's sweep on the floor (z, as keyed), where that middle goes as fitted (z, keyed),
     * the most it was lifted out of the floor, and its track as fitted */
    legs: Record<string, { middle: number; shift: number; lifted: number; foot: FittedFoot }>;
    /** The farthest a foot is from its hip as a share of her leg: as made, and fitted */
    before: number;
    after: number;
    /** How fast a foot on the floor sweeps back, as made (units a second at 30 frames); null: it can't tell */
    sweep: number | null;
}
/**
 * A foot never asks for more of her leg than this. Her leg IK solves 128 times a frame (renderer stage.ts
 * LEG_IK_ITERATIONS), and then ends within 0.005 of its target up to 0.98 of her leg; solved as few times as models
 * ask (15–40), it fell short by up to 0.2 from about 0.96 (walk-probe on her: a heel sinks or hangs). Lower would bend
 * her knees more than walking does (0.98: 23° at the most)
 */
export const STRIDE_REACH = 0.98;
/** A walk that asks no more of her legs than this is played as made: one made for her (shared/walkMaker.ts) */
export const AS_MADE_REACH = 0.99;
/** A walk that keys how her knees bend (one made for her, shared/walkMaker.ts: her IK needn't straighten them) is
 * played as made while it asks no more than her leg */
export const KEYED_KNEES_REACH = 1;
/**
 * Steps no shorter than this share of their length, and her hips no lower than this share of her leg. A foot that
 * reaches too far in front or behind is fitted with shorter steps (lower hips would bend her knees all the way); her
 * hips go lower only as much as shorter steps can't fit: when a walk keeps them higher than her legs reach even with a
 * foot right under them
 */
const STRIDE_MIN_SCALE = 0.6;
const STRIDE_DROP = 0.1;

/** MMD's curve between two keys: how far along (0–1) at `x` of the way in time (as babylon-mmd plays it) */
function bezier(x1: number, x2: number, y1: number, y2: number, x: number): number {
    let c = 0.5;
    let t = c;
    let s = 1 - t;
    let sst3 = 0;
    let stt3 = 0;
    let ttt = 0;
    for (let i = 0; i < 15; i++) {
        sst3 = 3 * s * s * t;
        stt3 = 3 * s * t * t;
        ttt = t * t * t;
        const ft = sst3 * x1 + stt3 * x2 + ttt - x;
        if (Math.abs(ft) < 1e-5) break;
        c *= 0.5;
        t += ft < 0 ? c : -c;
        s = 1 - t;
    }
    return sst3 * y1 + stt3 * y2 + ttt;
}
function slerp(a: Quat, b: Quat, k: number): Quat {
    let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    const sign = d < 0 ? -1 : 1;
    d = Math.abs(d);
    let wa = 1 - k;
    let wb = k;
    if (d < 0.9999) {
        const th = Math.acos(d);
        wa = Math.sin((1 - k) * th) / Math.sin(th);
        wb = Math.sin(k * th) / Math.sin(th);
    }
    const q: Quat = [wa * a[0] + sign * wb * b[0], wa * a[1] + sign * wb * b[1], wa * a[2] + sign * wb * b[2], wa * a[3] + sign * wb * b[3]];
    const n = Math.hypot(...q) || 1;
    return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}
/** Turn a vector by a quaternion */
function rotate(q: Quat, v: Vec3): Vec3 {
    const [x, y, z, w] = q;
    const tx = 2 * (y * v[2] - z * v[1]);
    const ty = 2 * (z * v[0] - x * v[2]);
    const tz = 2 * (x * v[1] - y * v[0]);
    return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}

/** Where a track puts a bone at a frame, and how it turns it, the way it plays (its curves when it has them) */
export function sampleAt(t: WalkTrack, frame: number): { p: Vec3; q: Quat; physics: number } {
    const f = t.frameNumbers;
    const n = f.length;
    const pAt = (i: number): Vec3 => [t.positions[i * 3]!, t.positions[i * 3 + 1]!, t.positions[i * 3 + 2]!];
    const r = t.rotations;
    const qAt = (i: number): Quat => (r && r.length >= (i + 1) * 4 ? [r[i * 4]!, r[i * 4 + 1]!, r[i * 4 + 2]!, r[i * 4 + 3]!] : [0, 0, 0, 1]);
    const phys = (i: number): number => t.physicsToggles?.[i] ?? 0;
    if (!n) return { p: [0, 0, 0], q: [0, 0, 0, 1], physics: 0 };
    if (frame <= f[0]!) return { p: pAt(0), q: qAt(0), physics: phys(0) };
    if (frame >= f[n - 1]!) return { p: pAt(n - 1), q: qAt(n - 1), physics: phys(n - 1) };
    let i = 1;
    while (i < n && f[i]! <= frame) i++;
    if (f[i - 1] === frame) return { p: pAt(i - 1), q: qAt(i - 1), physics: phys(i - 1) };
    const g = (frame - f[i - 1]!) / Math.max(1, f[i]! - f[i - 1]!);
    const pi = t.positionInterpolations;
    const curve = (axis: number): number => {
        if (!pi || pi.length < (i + 1) * 12) return g;
        const o = i * 12 + axis * 4;
        return bezier(pi[o]! / 127, pi[o + 1]! / 127, pi[o + 2]! / 127, pi[o + 3]! / 127, g);
    };
    const a = pAt(i - 1);
    const b = pAt(i);
    const ri = t.rotationInterpolations;
    const rk = ri && ri.length >= (i + 1) * 4 ? bezier(ri[i * 4]! / 127, ri[i * 4 + 1]! / 127, ri[i * 4 + 2]! / 127, ri[i * 4 + 3]! / 127, g) : g;
    return {
        p: [a[0] + (b[0] - a[0]) * curve(0), a[1] + (b[1] - a[1]) * curve(1), a[2] + (b[2] - a[2]) * curve(2)],
        q: slerp(qAt(i - 1), qAt(i), rk),
        physics: phys(i - 1)
    };
}

/**
 * How high her toe and her heel (straight under her ankle) are above the floor, for a foot keyed at offset `y` from
 * her rest ankle and turned by `q` (its IK's turn, which turns the foot): against where they stand at rest, so 0 is on
 * the floor and below 0 is in it. Without a toe, both are her ankle's height above where it stands.
 */
export function footHeights(leg: LegRest, y: number, q: Quat): { toe: number; heel: number } {
    if (!leg.toe) return { toe: y, heel: y };
    const floor = Math.min(leg.toe[1], leg.ankle[1]);
    const toe = leg.ankle[1] + y + rotate(q, [leg.toe[0] - leg.ankle[0], leg.toe[1] - leg.ankle[1], leg.toe[2] - leg.ankle[2]])[1] - floor;
    const heel = leg.ankle[1] + y + rotate(q, [0, leg.toe[1] - leg.ankle[1], 0])[1] - floor;
    return { toe, heel };
}
/** How far (units) such a foot goes into the floor (0 when it doesn't) */
function intoFloor(leg: LegRest, y: number, q: Quat): number {
    const h = footHeights(leg, y, q);
    return Math.max(0, -Math.min(h.toe, h.heel));
}

/**
 * Fit a walk (kept in place) to her legs. Walks are made for a flat-footed model whose ankle stands under its hip; in
 * high heels her ankle stands behind it (and higher), so as made the back foot asks for more leg than she has at the
 * push-off, and the IK leaves it hanging off the floor. Fitted: wherever a foot (turned as keyed: a heel striking, toes
 * pushing off) would go into the floor, it is lifted just onto it; each foot's sweep moves to where it asks least of
 * her leg at both ends (about under her hip); and when a foot still asks for too much of her leg, her hips go lower as
 * much as shorter steps can't fit, and her steps get shorter (about their middle). Sampled on every frame the way the
 * walk plays (its curves), so the fitted feet are a key on every frame. Hips are taken from her centre's keys (the
 * bends of her waist left out), so it keeps a little in hand. `range`: the frames that play (a stride cycle), null for
 * all. A walk that already fits her legs (within AS_MADE_REACH, or KEYED_KNEES_REACH when it keys her knees: one made
 * for her) keeps its steps and its hips as made; only a foot that would go into the floor is lifted. `opts.cap`: her
 * steps at most this share of their length even where longer ones would fit (smaller steps on purpose: such a walk is
 * always fitted, even one that would play as made). Null when the walk keys no foot IK.
 */
export function fitStride(
    tracks: readonly WalkTrack[],
    legs: readonly LegRest[],
    range: { from: number; to: number } | null,
    opts: { cap?: number; kneesKeyed?: boolean } = {}
): StrideFit | null {
    const cap = opts.cap ?? 1;
    const feet = legs.map((l) => ({ l, t: tracks.find((t) => t.name === `${l.side}足ＩＫ`) })).filter((x): x is { l: LegRest; t: WalkTrack } => !!x.t && x.t.frameNumbers.length > 1);
    if (!feet.length) return null;
    const centers = tracks.filter((t) => CENTER_BONES.includes(t.name));
    const span = (t: WalkTrack): [number, number] => [t.frameNumbers[0]!, t.frameNumbers[t.frameNumbers.length - 1]!];
    const keyFirst = Math.min(...feet.map((x) => span(x.t)[0]));
    const keyLast = Math.max(...feet.map((x) => span(x.t)[1]));
    const first = Math.max(keyFirst, range?.from ?? keyFirst);
    const last = Math.min(keyLast, range?.to ?? keyLast);
    if (last - first < 1) return null;
    // every frame of the feet's keys (all of them are fitted); the ones that play judge the fit
    const all: number[] = [];
    for (let f = keyFirst; f <= keyLast; f++) all.push(f);
    const plays = (f: number): boolean => f >= first && f <= last;
    const centreY = new Map(all.filter(plays).map((f) => [f, centers.reduce((y, c) => y + sampleAt(c, f).p[1], 0)]));

    let sweep: number[] = [];
    const sides = feet.map(({ l, t }) => {
        const played = all.map((f) => sampleAt(t, f));
        const out = played.map((s) => intoFloor(l, s.p[1], s.q));
        const judged = all.map((f, i) => ({ f, p: played[i]!.p, up: out[i]! })).filter((x) => plays(x.f));
        const ys = judged.map((x) => x.p[1] + x.up);
        const lo = Math.min(...ys);
        const hi = Math.max(...ys);
        // on the floor: its lowest quarter
        const floor = lo + (hi - lo) * 0.25;
        const down = judged.filter((x, i) => ys[i]! <= floor);
        const zs = (down.length ? down : judged).map((x) => x.p[2]);
        const middle = (Math.min(...zs) + Math.max(...zs)) / 2;
        for (let i = 1; i < judged.length; i++)
            if (ys[i]! <= floor && ys[i - 1]! <= floor) sweep.push(Math.hypot(judged[i]!.p[0] - judged[i - 1]!.p[0], judged[i]!.p[2] - judged[i - 1]!.p[2]) * 30);
        return { l, played, out, judged, middle };
    });
    type Side = (typeof sides)[number];
    // a foot's reach (share of her leg) at each frame that plays, its keys moved so their middle is at `shift` (z)
    const sideReach = (s: Side, scale: number, drop: number, shift: number): number => {
        let most = 0;
        for (const { f, p, up } of s.judged) {
            const dx = s.l.ankle[0] + p[0] - s.l.hip[0];
            const dy = s.l.ankle[1] + p[1] + up - (s.l.hip[1] + centreY.get(f)! - drop);
            const dz = s.l.ankle[2] + shift + scale * (p[2] - s.middle) - s.l.hip[2];
            most = Math.max(most, Math.hypot(dx, dy, dz) / s.l.leg);
        }
        return most;
    };
    // where its sweep asks least of her leg at both ends (a heel striking in front, the toes pushing off behind): the
    // reach at each frame is convex in the shift, so their most is too
    const centred = (s: Side, scale: number, drop: number): number => {
        let lo = s.l.hip[2] - s.l.ankle[2] + s.middle - s.l.leg / 2;
        let hi = lo + s.l.leg;
        for (let i = 0; i < 40; i++) {
            const a = lo + (hi - lo) / 3;
            const b = hi - (hi - lo) / 3;
            if (sideReach(s, scale, drop, a) <= sideReach(s, scale, drop, b)) hi = b;
            else lo = a;
        }
        return (lo + hi) / 2;
    };
    const reach = (scale: number, drop: number, fitted: boolean): number => {
        let most = 0;
        for (const s of sides) most = Math.max(most, fitted ? sideReach(s, scale, drop, centred(s, scale, drop)) : sideReach(s, 1, 0, s.middle));
        return most;
    };
    const longest = (drop: number): number => {
        if (reach(cap, drop, true) <= STRIDE_REACH) return cap;
        let lo = Math.min(STRIDE_MIN_SCALE, cap);
        let hi = cap;
        for (let i = 0; i < 20; i++) {
            const mid = (lo + hi) / 2;
            if (reach(mid, drop, true) <= STRIDE_REACH) lo = mid;
            else hi = mid;
        }
        return lo;
    };
    const leg = Math.min(...sides.map((s) => s.l.leg));
    // a walk made for her legs (scripts/make-walk.mjs) plays as made: it already asks no more of them than her leg IK
    // reaches cleanly (128 times a frame it ends within 0.008 of the target at 0.99 of her leg), or it keys how her
    // knees bend to put her feet where they go (her IK starts there and has nothing left to do)
    const asMade = cap >= 1 && reach(1, 0, false) <= (opts.kneesKeyed ? KEYED_KNEES_REACH : AS_MADE_REACH);
    // her hips as high as fits, then her steps as long as fits; when nothing does, what asks least of her leg (only her
    // centre's keys can lower her hips)
    let best = { scale: cap, drop: 0, reach: Infinity };
    for (let d = 0; !asMade && d <= (centers.length ? STRIDE_DROP : 0) + 1e-9; d += 0.005) {
        const scale = longest(d * leg);
        const most = reach(scale, d * leg, true);
        if (most < best.reach) best = { scale, drop: d * leg, reach: most };
        if (most <= STRIDE_REACH) break;
    }
    const { scale, drop } = best;
    sweep = sweep.filter((v) => v > 0.05).sort((a, b) => a - b);
    const fitted = (s: Side, shift: number): FittedFoot => {
        const n = all.length;
        const foot: FittedFoot = { frameNumbers: new Uint32Array(n), positions: new Float32Array(n * 3), rotations: new Float32Array(n * 4), physicsToggles: new Uint8Array(n) };
        all.forEach((f, i) => {
            const { p, q, physics } = s.played[i]!;
            foot.frameNumbers[i] = f;
            foot.positions.set([p[0], p[1] + s.out[i]!, shift + scale * (p[2] - s.middle)], i * 3);
            foot.rotations.set(q, i * 4);
            foot.physicsToggles[i] = physics;
        });
        return foot;
    };
    return {
        scale,
        drop,
        legs: Object.fromEntries(
            sides.map((s) => {
                const shift = asMade ? s.middle : centred(s, scale, drop);
                return [s.l.side, { middle: s.middle, shift, lifted: Math.max(0, ...s.judged.map((x) => x.up)), foot: fitted(s, shift) }];
            })
        ),
        before: reach(1, 0, false),
        after: asMade ? reach(1, 0, false) : reach(scale, drop, true),
        sweep: sweep.length >= 3 ? sweep[Math.floor(sweep.length / 2)]! : null
    };
}

/** Her hips lower by the fit's drop (her centre's keys, in place) */
export function dropCentre(tracks: readonly PositionTrack[], fit: StrideFit): void {
    if (!(fit.drop > 0)) return;
    const centre = tracks.find((t) => t.name === CENTER_BONES[0]) ?? tracks.find((t) => CENTER_BONES.includes(t.name));
    if (centre) for (let i = 0; i < centre.frameNumbers.length; i++) centre.positions[i * 3 + 1] = centre.positions[i * 3 + 1]! - fit.drop;
}

/**
 * The window's next speed (px/s): from `v`, with `left` px still to go at full speed `full` (px/s), `dt` s later. It
 * speeds up over WALK_EASE_SEC and slows down over the same before the end, but never crawls the last few pixels.
 */
export function nextSpeed(v: number, left: number, full: number, dt: number): number {
    const accel = full / WALK_EASE_SEC;
    const brake = Math.sqrt(2 * accel * Math.max(0, left));
    return Math.max(full * 0.15, Math.min(full, v + accel * dt, brake));
}

// ---------- which walk ----------

/**
 * Her walks (Breeze, 2026-12-11): the usual one, a quick one (put out, or in a hurry), a happy one, and the one she comes
 * up close to you with. Each is a file in the idle folder's 走路 folder, named for it; one that is missing is the usual
 * walk, and the usual walk is the file named 走路 there (or, with no such name, the first that names no other walk).
 */
export type WalkStyle = "default" | "fast" | "happy" | "near";
export const WALK_STYLE_NAMES: Record<WalkStyle, readonly string[]> = {
    default: ["走路", "默认", "walk", "default"],
    fast: ["快走", "赌气", "fast"],
    happy: ["开心", "happy"],
    near: ["走近", "near"]
};
const STYLE_ORDER: readonly WalkStyle[] = ["fast", "happy", "near", "default"];
export const isWalkStyle = (s: unknown): s is WalkStyle => typeof s === "string" && s in WALK_STYLE_NAMES;

/** The walk a motion file (its name, without .vmd) is for; null: it names none */
export function walkStyleOfName(name: string): WalkStyle | null {
    const n = name
        .replace(/\.vmd$/i, "")
        .trim()
        .toLowerCase();
    for (const style of STYLE_ORDER) if (WALK_STYLE_NAMES[style].some((w) => w.toLowerCase() === n)) return style;
    return null;
}

/** Each walk's file among the walking motions found (in the order found) */
export function walkFiles(found: readonly { name: string; path: string }[]): Partial<Record<WalkStyle, string>> {
    const out: Partial<Record<WalkStyle, string>> = {};
    for (const f of found) {
        const style = walkStyleOfName(f.name);
        if (style && !out[style]) out[style] = f.path;
    }
    out.default ??= found.find((f) => walkStyleOfName(f.name) === null)?.path;
    if (!out.default) delete out.default;
    return out;
}

/**
 * Which walk now: the quick one when she is put out (her mood's tone cold) or in a hurry, the happy one when she is
 * pleased (warm), else the usual. The program reads her mood; it never decides it (mood.ts).
 */
export function walkStyleFor(mood: { tone: string } | null, hurry: boolean): WalkStyle {
    if (hurry || mood?.tone === "cold") return "fast";
    if (mood?.tone === "warm") return "happy";
    return "default";
}

// ---------- where she walks ----------

export interface Span {
    x: number;
    width: number;
}

/** Where the window's left edge may go while she walks on a surface */
export interface Lane {
    min: number;
    max: number;
}

/**
 * The lane for a window `winWidth` wide on a surface: on the bottom of the screen her middle stays a quarter of the
 * window inside the screen's edges (her arms and hair stay on screen); on a window's top her feet stay on it.
 */
export function laneOn(surface: Span, winWidth: number, kind: "ground" | "window"): Lane {
    const margin = kind === "ground" ? 0.25 * winWidth : Math.max(30, 0.12 * winWidth);
    let lo = surface.x + margin - winWidth / 2;
    let hi = surface.x + surface.width - margin - winWidth / 2;
    if (hi < lo) lo = hi = surface.x + surface.width / 2 - winWidth / 2;
    return { min: Math.round(lo), max: Math.round(hi) };
}

export const clampTo = (lane: Lane, x: number): number => Math.round(Math.min(lane.max, Math.max(lane.min, x)));

/**
 * Beside the mouse, on the side she comes from: half her window between her middle and the mouse, so she never stands
 * right under it. Returns the window's left edge.
 */
export function besideCursor(cursorX: number, x: number, winWidth: number, lane: Lane): number {
    const center = x + winWidth / 2;
    const side = cursorX >= center ? -1 : 1;
    return clampTo(lane, cursorX + side * 0.45 * winWidth - winWidth / 2);
}

/** The far end of the lane from where she is */
export function otherSide(x: number, lane: Lane): number {
    return x <= (lane.min + lane.max) / 2 ? lane.max : lane.min;
}

/**
 * Out of the mouse's way: the nearest place where her middle is at least half her window from the mouse. null when
 * there is no such place in the lane.
 */
export function asideFrom(cursorX: number, x: number, winWidth: number, lane: Lane): number | null {
    const need = 0.55 * winWidth;
    let best: number | null = null;
    for (const t of [cursorX - need - winWidth / 2, cursorX + need - winWidth / 2]) {
        const c = clampTo(lane, t);
        if (Math.abs(c + winWidth / 2 - cursorX) < 0.4 * winWidth) continue;
        if (best === null || Math.abs(c - x) < Math.abs(best - x)) best = c;
    }
    return best;
}

/** Short strolls keep within this share of the screen's width either side of her spot */
export const STROLL_NEAR = 0.25;
/** …and when you have been away from the keyboard and mouse for a minute, this far */
export const STROLL_FAR = 0.5;
export const FAR_AFTER_IDLE_SEC = 60;

/**
 * Where a stroll takes her: back to her own spot when she is away from it (most of the time), otherwise somewhere
 * near it, at least most of a window away from where she is. null when there is nowhere worth walking to.
 */
export function strollTarget(o: { x: number; home: number; lane: Lane; winWidth: number; screenWidth: number; far: boolean; random: () => number }): number | null {
    const w = o.winWidth;
    const home = clampTo(o.lane, o.home);
    const away = Math.abs(o.x - home);
    if (away > 0.5 * w && o.random() < 0.6) return home;
    const reach = (o.far ? STROLL_FAR : STROLL_NEAR) * o.screenWidth;
    const lo = Math.max(o.lane.min, home - reach);
    const hi = Math.min(o.lane.max, home + reach);
    // the parts of that stretch at least 0.6 of a window from where she is, one point picked evenly over them
    const parts = [
        [lo, Math.min(hi, o.x - 0.6 * w)],
        [Math.max(lo, o.x + 0.6 * w), hi]
    ].filter(([a, b]) => b! > a!) as [number, number][];
    const total = parts.reduce((n, [a, b]) => n + (b - a), 0);
    if (total > 0) {
        let r = o.random() * total;
        for (const [a, b] of parts) {
            if (r <= b - a) return Math.round(a + r);
            r -= b - a;
        }
    }
    return away > 0.2 * w ? home : null;
}

// ---------- when she strolls ----------

/** Seconds between strolls */
export const STROLL_EVERY: Record<Exclude<StrollPace, "off">, [number, number]> = { sometimes: [180, 360], often: [60, 120] };
/** She waits for a pause: no keyboard or mouse for this long (s) before setting off */
export const PAUSE_SEC = 5;

export interface StrollEnv {
    /** ms */
    now: number;
    /** Local hour, 0–23 */
    hour: number;
    /** Seconds since the keyboard or mouse was last used */
    userIdleSec: number;
    /** A meeting app is in front, focus time, or watching a video together */
    quiet: boolean;
    /** Hidden, carried, falling, already walking */
    busy: boolean;
}

/** Decides when she goes for a stroll: "near" or "far" when it is time */
export class StrollClock {
    private next: number | null = null;
    private last: number | null = null;
    private readonly random: () => number;

    constructor(random: () => number = Math.random) {
        this.random = random;
    }

    tick(s: WalkSettings, env: StrollEnv): "near" | "far" | null {
        const { now } = env;
        const gap = this.last === null ? 0 : now - this.last;
        this.last = now;
        if (!s.enabled || s.stroll === "off") {
            this.next = null;
            return null;
        }
        // first time, or the clock jumped (asleep, hidden): count from now
        if (this.next === null || Math.abs(gap) > CLOCK_GAP_MS) {
            this.schedule(s, now);
            return null;
        }
        if (now < this.next) return null;
        // due: waits (stays due) until she is free, it is not quiet or night, and you pause
        if (env.busy || env.quiet || isNight(env.hour) || env.userIdleSec < PAUSE_SEC) return null;
        this.schedule(s, now);
        return env.userIdleSec >= FAR_AFTER_IDLE_SEC ? "far" : "near";
    }

    /** She could not go: try again in a while */
    later(now: number, sec: number): void {
        this.next = now + sec * 1000;
    }

    /** Tests: when the next stroll is due (ms), or null */
    get due(): number | null {
        return this.next;
    }

    private schedule(s: WalkSettings, now: number): void {
        const [a, b] = STROLL_EVERY[s.stroll === "often" ? "often" : "sometimes"];
        this.next = now + (a + (b - a) * this.random()) * 1000;
    }
}

// ---------- stepping aside ----------

/** The mouse has been busy behind her this long (ms) before she steps aside */
export const ASIDE_DWELL_MS = 2000;
/** …moving at least this many times meanwhile (a mouse left lying there is not busy) */
export const ASIDE_MOVES = 3;
/** The mouse still for this long (ms): it was left lying there, and its next move starts counting afresh */
export const ASIDE_STILL_MS = 1500;
/** She doesn't step aside again sooner than this (ms) */
export const ASIDE_COOLDOWN_MS = 15_000;
/** Back to where she stood once the mouse has been away from there this long (ms) */
export const ASIDE_RETURN_MS = 8000;

/**
 * Watches the mouse over her window (window coordinates, ~30 times a second): when it has been working in the
 * middle of her window but not on her (clicks there go through to what is behind her), she should step aside.
 */
export class AsideWatch {
    private since: number | null = null;
    private moves = 0;
    private last = "";
    private movedAt = 0;
    private fired = -Infinity;

    /** true when she should step aside now */
    feed(now: number, p: { x: number; y: number }, win: { width: number; height: number }, onHer: boolean): boolean {
        const inside = p.x >= win.width * 0.15 && p.x <= win.width * 0.85 && p.y >= 0 && p.y < win.height;
        if (!inside || onHer) {
            this.since = null;
            this.moves = 0;
            return false;
        }
        const key = `${Math.round(p.x)},${Math.round(p.y)}`;
        if (this.since === null) {
            this.since = now;
            this.moves = 0;
            this.last = key;
            this.movedAt = now;
            return false;
        }
        if (key !== this.last) {
            // left lying there a while: this move starts it again
            if (now - this.movedAt > ASIDE_STILL_MS) {
                this.since = now;
                this.moves = 0;
            } else this.moves++;
            this.last = key;
            this.movedAt = now;
        }
        if (now - this.since < ASIDE_DWELL_MS || this.moves < ASIDE_MOVES || now - this.fired < ASIDE_COOLDOWN_MS) return false;
        this.fired = now;
        this.since = null;
        this.moves = 0;
        return true;
    }
}

// ---------- wanting your attention ----------

/** You count as using the computer while the keyboard or mouse was used within this long (s) */
export const ACTIVE_IDLE_SEC = 60;
/** She comes to find you at most this often (ms) */
export const SEEK_EVERY_MS = 2 * 3600_000;
/** She waits beside the mouse this long (ms) for you to notice her, then walks back */
export const SEEK_WAIT_MS = 5 * 60_000;

/**
 * Counts how long you have been using the computer since you last talked to her or touched her (time away from it
 * doesn't count), and says when she comes over to find you.
 */
export class AttentionClock {
    private activeMs = 0;
    private last: number | null = null;
    private lastSeek = -Infinity;

    /** Time passes: `userIdleSec` since the keyboard or mouse was last used */
    tick(now: number, userIdleSec: number): void {
        const dt = this.last === null ? 0 : now - this.last;
        this.last = now;
        // a jump of the clock (asleep) or a long gap is not time spent at the computer
        if (dt > 0 && dt <= 5000 && userIdleSec < ACTIVE_IDLE_SEC) this.activeMs += dt;
    }

    /** You talked to her, touched her or carried her: the count starts again */
    attended(): void {
        this.activeMs = 0;
    }

    /** She went to find you */
    sought(now: number): void {
        this.lastSeek = now;
        this.activeMs = 0;
    }

    /** Time to go and find you (the other conditions, like quiet or night, are the caller's) */
    due(s: WalkSettings, now: number): boolean {
        if (!s.enabled || s.seekAfterMin <= 0) return false;
        return this.activeMs >= s.seekAfterMin * 60_000 && now - this.lastSeek >= SEEK_EVERY_MS;
    }

    /** Minutes counted so far (tests, the log) */
    get activeMin(): number {
        return this.activeMs / 60_000;
    }
}

// ---------- her mood ----------

/** What her mood asks of her: nothing, the far end of the screen, or off it */
export function moodWalk(mood: { tone: string; strength: number } | null, s: WalkSettings): MoodAway {
    if (!s.enabled || !mood || mood.tone !== "cold" || mood.strength < 2 || s.moodAway === "none") return "none";
    if (mood.strength >= 3 && s.moodAway === "off") return "off";
    return "far";
}

/** Off the screen for at most this long (ms), then she comes back by herself */
export const OFF_SCREEN_MAX_MS = 15 * 60_000;

/** The far end of the lane from the mouse (she goes away from you) */
export function awayFrom(cursorX: number, lane: Lane, winWidth: number): number {
    return cursorX >= (lane.min + lane.max) / 2 + winWidth / 2 ? lane.min : lane.max;
}

/**
 * Where she walks to slip off the screen: her middle just at the edge of the screen on the side away from the mouse
 * (then she fades out, as when she is hidden)
 */
export function offEdge(cursorX: number, screen: Span, winWidth: number): { x: number; dir: 1 | -1 } {
    const dir: 1 | -1 = cursorX >= screen.x + screen.width / 2 ? -1 : 1;
    const x = dir > 0 ? screen.x + screen.width - winWidth / 2 - 1 : screen.x - winWidth / 2 + 1;
    return { x: Math.round(x), dir };
}

/** Poked until she turned away: a step or two away from the mouse, as far as the lane lets her */
export function stepAwayFrom(cursorX: number, x: number, winWidth: number, lane: Lane): number {
    const dir = cursorX >= x + winWidth / 2 ? -1 : 1;
    const t = clampTo(lane, x + dir * 1.5 * winWidth);
    // no room that way: the other way
    return Math.abs(t - x) >= 0.5 * winWidth ? t : clampTo(lane, x - dir * 1.5 * winWidth);
}
