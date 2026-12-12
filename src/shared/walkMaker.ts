// Her own walk, made from her body: where each foot goes through a stride (the heel landing, the foot flat on the floor,
// the heel lifting as she rolls over her toes, the foot flicking up behind her and swinging through to land again), how
// her hips ride over a straight leg and sway, and the little her shoulders, head and arms do with it. Modelled on how
// she walks in her game (Breeze's video, 2026-12-11: a long step on straight legs, the heel high at the push-off and the
// foot flicking up after it, her feet on one line, her head rising and falling with each step, her arms swinging
// loosely by her hips: the elbow bending more at the front of each swing, the hand hanging and dragging after it) and
// worked out for her own legs and heels: no foot asks for more leg than she has, none goes into the floor, and a foot
// on the floor stays where it landed. Her legs are keyed as well as her feet (each hip, knee and ankle turned so the
// foot is where its IK wants it): an IK left to itself never quite straightens a leg (babylon-mmd's, like MMD's, closes
// in on a nearly straight knee slowly), so a walk on straight legs has to say how they bend. Nothing in it is taken from
// a game or another motion: scripts/make-walk.mjs writes it out as a VMD for her walk folder, and the pet plays it like
// any walk that travels.
import { type LegRest, type Quat, WALK_PACE } from "./walk.ts";

type Vec3 = [number, number, number];

/** An arm at rest: the shoulder joint (腕), the elbow, the wrist */
export interface WalkArm {
    side: "左" | "右";
    arm: Vec3;
    elbow: Vec3;
    wrist?: Vec3;
}
/** A leg at rest, with its knee: with the knee (and her 足, ひざ, 足首 bones) the walk keys how the leg bends */
export type WalkLeg = LegRest & { knee?: Vec3 };
/** What the walk is made for: her legs at rest, the pivot her hips turn about (下半身), her height, her arms, her bones */
export interface WalkBody {
    legs: readonly WalkLeg[];
    pelvis: Vec3;
    height: number;
    arms: readonly WalkArm[];
    bones: ReadonlySet<string>;
}
/** How she walks */
export interface WalkDesign {
    /** One step (heel to heel), as a share of her height */
    step: number;
    /** Seconds a step takes as she walks (the pet plays walks at WALK_PACE of their pace: made quicker to match) */
    stepSec: number;
    /** Share of a stride a foot is on the floor (more than half: both are, for a moment, at each step) */
    stance: number;
    /** Her legs reach at most this share of their length: near 1 walks on straight legs */
    reach: number;
    /** Her hips rise and fall with each step as her straight legs make them, but no more than this share of her height */
    bob: number;
    /** Where one leg takes over from the other, how quickly her hips turn from falling to rising (share of her height a
     * frame, each frame): lower rounds the bottom of each step more (her knees giving more as a heel lands) */
    bend: number;
    /** 0: each foot lands under its hip; 1: both land on one line */
    catwalk: number;
    /** Degrees her heel has lifted (her foot turned over her toes) when her toes leave the floor */
    heelLift: number;
    /** Share of the stride (from its landing) at which her heel starts to lift */
    heelFrom: number;
    /** How the lift gathers pace toward the push-off (1 steady, higher: most of it at the end) */
    heelEase: number;
    /** Degrees her toes are up as her heel lands */
    landToes: number;
    /** How high her ankle rises behind her as the foot flicks up after the push-off: a share of her leg */
    flick: number;
    /** How far out her swinging foot passes the other (units, as a share of her leg) */
    swingOut: number;
    /** Degrees her hips turn with her steps (the forward leg's side forward) */
    hipTurn: number;
    /** Degrees her hips tilt down on the side of the swinging leg */
    hipDrop: number;
    /** How far her hips sway over the foot on the floor: a share of the width between her hip joints */
    sway: number;
    /** Degrees she leans back (upright, a little arched) */
    lean: number;
    /** Her arms: degrees down from level, forward, how far they swing either way, the elbows' bend */
    armDown: number;
    armForward: number;
    armSwing: number;
    elbow: number;
    /** How much more her elbows bend at the front of a swing than in the middle (and less at the back), and how late
     * (a share of the stride) after her upper arms: a forearm swings on from the elbow and follows a little behind */
    elbowSwing: number;
    elbowLag: number;
    /** Her hands hang loose: the share of her forearms' swing they keep (0 hanging straight down, 1 in line with the
     * forearm) and how late they follow it (a share of the stride): bent back as a forearm swings forward, swinging on
     * past it as it turns back */
    handHang: number;
    handLag: number;
    /** Degrees her shoulders come forward with an arm swinging forward, and go back with it swinging back */
    shoulderSwing: number;
    /** Her fingers' curl, as the arm pose's 手指弯曲 (the middle finger's middle joint bends this many degrees) */
    fingers: number;
}

/**
 * Her walk in her game, as measured from Breeze's video (2026-12-11): a step (heel to heel) of about 0.42 of her height
 * every 0.67 s, her head rising and falling about 2.7% of her height, straight legs, the heel high at the push-off,
 * feet landing on one line, hips swaying, arms loose by her hips (her hands swinging from about 5% of her height behind
 * her shoulders to 7.5% in front, the elbow from nearly straight at the back to some 30° at the front). Her heels are
 * higher than they look there: a foot turned upright at the push-off would bend her back knee, so it turns a little
 * less and the leg stays straight.
 */
export const GAME_WALK: WalkDesign = {
    // a touch shorter than in her game (0.42): Breeze, 2026-12-11
    step: 0.4,
    stepSec: 0.67,
    stance: 0.56,
    reach: 0.998,
    bob: 0.04,
    bend: 0.016,
    catwalk: 0.75,
    heelLift: 30,
    heelFrom: 0.38,
    heelEase: 2,
    landToes: 4,
    flick: 0.2,
    swingOut: 0.02,
    hipTurn: 6,
    hipDrop: 5,
    sway: 0.11,
    lean: 3,
    armDown: 76,
    armForward: -9,
    armSwing: 7.5,
    elbow: 15,
    elbowSwing: 10,
    elbowLag: 0.07,
    handHang: 0.6,
    handLag: 0.08,
    shoulderSwing: 2.5,
    fingers: 32
};

/**
 * Her walk in her rooms (the study, the walk-around home): an indoor step, not her stride outdoors (Breeze, 2026-12-12:
 * 「步子可以迈小点嘛，膝盖抬低点嘛，变成一个室内迈步的大小」). Steps of 0.24 of her height (some 40 cm, where the
 * desktop walk's 0.4 is a stride down a street), a little slower (0.8 s a step), and the leg behind her kept low: the
 * heel lifts less at the push-off and the foot hardly flicks up behind her, so her knee comes forward and up only a
 * little as the leg swings through (her thigh at most some 25° forward, the swinging knee bent at most some 55°, the
 * foot at most some 9 cm off the floor; in the long stride 37°, 86° and 21 cm).
 * Made with these steps rather than shortened afterwards, her legs stay as straight as in the long ones (her knees bent
 * at most some 15° on the floor, as on the desktop): a walk shortened after it is made puts each foot nearer under her
 * hips, which still ride as high as the long steps made them, so her knees bend; and a heel lifted as high as in a long
 * step, with the foot that much nearer under her, bends the knee over it (some 23° at heelLift 15, 15° at 10).
 */
export const ROOM_WALK: WalkDesign = { ...GAME_WALK, step: 0.24, stepSec: 0.8, heelLift: 10, flick: 0.06 };

/**
 * What the walk is made for, from a model's bones at rest (name and place, MMD's space): her legs (足, ひざ, 足首 and
 * つま先 when there), her arms (腕, ひじ, 手首), the pivot her hips turn about (下半身, else センター) and her height (the top
 * of her head: 頭先 when the model has it; most keep no bone above it but eye controls). Null without both legs.
 */
export function walkBodyOf(bones: readonly { name: string; pos: readonly number[] }[]): WalkBody | null {
    const byName = new Map(bones.map((b) => [b.name, [b.pos[0] ?? 0, b.pos[1] ?? 0, b.pos[2] ?? 0] as Vec3]));
    const at = (name: string): Vec3 | undefined => byName.get(name);
    const legs = (["左", "右"] as const).flatMap((side): WalkLeg[] => {
        const [hip, knee, ankle, toe] = ["足", "ひざ", "足首", "つま先"].map((n) => at(side + n));
        if (!hip || !knee || !ankle) return [];
        return [{ side, hip, knee, ankle, ...(toe ? { toe } : {}), leg: len(sub(hip, knee)) + len(sub(knee, ankle)) }];
    });
    if (legs.length < 2) return null;
    const arms = (["左", "右"] as const).flatMap((side): WalkArm[] => {
        const [arm, elbow, wrist] = [at(side + "腕"), at(side + "ひじ") ?? at(side + "肘"), at(side + "手首")];
        return arm && elbow ? [{ side, arm, elbow, ...(wrist ? { wrist } : {}) }] : [];
    });
    const height = at("頭先")?.[1] ?? Math.max(...bones.filter((b) => !/目/.test(b.name)).map((b) => b.pos[1] ?? 0));
    const pelvis = at("下半身") ?? at("センター") ?? ([0, legs[0]!.hip[1], 0] as Vec3);
    return { legs, pelvis, height, arms, bones: new Set(bones.map((b) => b.name)) };
}

/** A key for the VMD: a bone's offset from its rest place and its turn (x, y, z, w), MMD's space */
export interface WalkKey {
    bone: string;
    frame: number;
    pos?: Vec3;
    rot?: Quat;
}
/** The walk made: its keys, how long a stride is (frames, 30 a second), how fast it travels as made, and how it came out */
export interface MadeWalk {
    keys: WalkKey[];
    frames: number;
    cycle: number;
    /** Units a second as made (the pet plays it at WALK_PACE of this) */
    speed: number;
    report: {
        /** One step, units */
        step: number;
        /** The most either leg reaches, as a share of it (her hips turned and tilted as they are) */
        reach: number;
        /** How far her hips rise and fall (units, and as a share of her height) */
        bob: number;
        bobShare: number;
        /** The most a foot goes into the floor (units; 0 is on it) */
        intoFloor: number;
        /** Her ankle's most height above where it stands, behind her after the push-off (units) */
        flick: number;
        /** The most a knee bends (degrees, from straight) while its foot is on the floor; NaN: her legs aren't keyed */
        stanceKnee: number;
    };
}

const DEG = Math.PI / 180;
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
/** The least turn that takes direction a to direction b */
const arc = (a: Vec3, b: Vec3): Quat => {
    const na = len(a) || 1;
    const nb = len(b) || 1;
    const c = cross(a, b).map((x) => x / (na * nb)) as Vec3;
    const w = 1 + dot(a, b) / (na * nb);
    const n = Math.hypot(c[0], c[1], c[2], w) || 1;
    return [c[0] / n, c[1] / n, c[2] / n, w / n];
};
const axis = (x: number, y: number, z: number, deg: number): Quat => {
    const s = Math.sin((deg * DEG) / 2);
    return [x * s, y * s, z * s, Math.cos((deg * DEG) / 2)];
};
/** a, then b's turn on top of it (Hamilton product b·a). (Not named `then`: a module that exports a `then` is taken for a
 * promise when it is imported with import(), which then never settles) */
export function compose(a: Quat, b: Quat): Quat {
    return [
        b[3] * a[0] + b[0] * a[3] + b[1] * a[2] - b[2] * a[1],
        b[3] * a[1] - b[0] * a[2] + b[1] * a[3] + b[2] * a[0],
        b[3] * a[2] + b[0] * a[1] - b[1] * a[0] + b[2] * a[3],
        b[3] * a[3] - b[0] * a[0] - b[1] * a[1] - b[2] * a[2]
    ];
}
/** Turn a vector by a quaternion */
export function turn(q: Quat, v: Vec3): Vec3 {
    const [x, y, z, w] = q;
    const tx = 2 * (y * v[2] - z * v[1]);
    const ty = 2 * (z * v[0] - x * v[2]);
    const tz = 2 * (x * v[1] - y * v[0]);
    return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}
const smooth = (x: number): number => {
    const t = Math.min(1, Math.max(0, x));
    return t * t * (3 - 2 * t);
};
/** Cubic Hermite from p0 (slope m0) to p1 (slope m1) over 0–1 */
const hermite = (p0: number, m0: number, p1: number, m1: number, w: number): number => {
    const w2 = w * w;
    const w3 = w2 * w;
    return (2 * w3 - 3 * w2 + 1) * p0 + (w3 - 2 * w2 + w) * m0 + (-2 * w3 + 3 * w2) * p1 + (w3 - w2) * m1;
};
/** A lift that starts and ends level and is highest a third of the way */
const early = (w: number): number => (729 / 16) * w * w * (1 - w) ** 4;

/** How far each finger curls (the index finger least, the little finger most), and each of its joints (the middle
 * most): as the pet's arm pose curls them (renderer armPose.ts) */
const FINGER_CURL: readonly (readonly [string, number])[] = [
    ["人指", 0.75],
    ["中指", 1],
    ["薬指", 1.1],
    ["小指", 1.25]
];
const JOINT_CURL = [0.45, 1, 0.75];

/** Share of the stride her heel takes to roll down onto the sole after it lands */
const LANDING = 0.04;
/** Degrees a knee stays bent beyond its rest at the least (MMD's knee IK limit, which her IK also keeps) */
const KNEE_LEAST = 0.5;

/**
 * How a leg bends to put its ankle at `ankle` with the foot pitched `pitch` degrees (+ toes up), her hips turned by
 * `pelvis` with the hip joint at `hip`: the turns (each bone's own, as a VMD keys it) of the hip joint (足), the knee
 * (ひざ: about its own x, as the knee's IK limit allows) and the ankle (足首: the foot square to her way), and the
 * knee's bend from straight (degrees). As straight as the knee goes when the ankle is farther than the leg reaches.
 */
export function bendLeg(leg: LegRest & { knee: Vec3 }, pelvis: Quat, hip: Vec3, ankle: Vec3, pitch: number): { thigh: Quat; knee: Quat; foot: Quat; bend: number } {
    const r1 = sub(leg.knee, leg.hip);
    const r2 = sub(leg.ankle, leg.knee);
    const want = len(sub(ankle, hip));
    const reachAt = (t: number): number => len(add(r1, turn(axis(1, 0, 0, -t), r2)));
    let lo = KNEE_LEAST;
    let hi = 175;
    if (reachAt(lo) <= want) hi = lo;
    else
        for (let i = 0; i < 50; i++) {
            const mid = (lo + hi) / 2;
            if (reachAt(mid) > want) lo = mid;
            else hi = mid;
        }
    const knee = axis(1, 0, 0, -hi);
    const reaching = add(r1, turn(knee, r2));
    // the leg carried round as her hips turn, then swung to point at the ankle
    const swing = arc(turn(pelvis, reaching), sub(ankle, hip));
    const thighWorld = compose(pelvis, swing);
    const thigh = compose(thighWorld, conj(pelvis));
    const shinWorld = compose(knee, thighWorld);
    const foot = compose(axis(1, 0, 0, pitch), conj(shinWorld));
    const bend = Math.acos(Math.max(-1, Math.min(1, dot(r1, turn(knee, r2)) / (len(r1) * len(r2))))) / DEG;
    return { thigh, knee, foot, bend };
}

/**
 * How high her centre rides through a stride (`bound`: the most at each frame that her legs reach, a stride's frames):
 * as high as her legs reach, except where one leg takes over from the other (a heel landing in front as the toes behind
 * push off): there she can't turn from falling to rising at once, so that bottom is rounded off below the bound (her
 * knees give a little as the heel takes her weight), turning at most `turn` units a frame each frame. Then smoothed a
 * touch and kept under the bound where that lifts it over. When that rises and falls more than `most`, its highest points come down.
 */
export function rideOver(bound: readonly number[], turn: number, most: number): (f: number) => number {
    const N = bound.length;
    const k = turn / 2;
    const gap = (f: number, g: number): number => {
        const d = Math.abs(f - g) % N;
        return Math.min(d, N - d);
    };
    const eroded = bound.map((_, f) => Math.min(...bound.map((b, g) => b + k * gap(f, g) ** 2)));
    const weights = [-2, -1, 0, 1, 2].map((d) => [d, Math.exp(-(d * d) / 2)] as const);
    const total = weights.reduce((a, [, w]) => a + w, 0);
    const smoothed = eroded.map((_, f) => weights.reduce((a, [d, w]) => a + w * eroded[(f + d + N) % N]!, 0) / total);
    // (where smoothing lifts it over the bound, at the edges of a rounded bottom: just there, back under it)
    const ride = smoothed.map((y, f) => Math.min(y, bound[f]!));
    const low = Math.min(...ride);
    const high = Math.max(...ride);
    const squeeze = high - low > most ? most / (high - low) : 1;
    return (f: number): number => low + (ride[((Math.round(f) % N) + N) % N]! - low) * squeeze;
}

/** One foot at a point of its stride: its ankle (her own space, she stays at the origin facing -z) and its pitch (degrees, + toes up) */
interface FootAt {
    ankle: Vec3;
    pitch: number;
}

/**
 * Make her walk: `cycles` strides that travel forward (-z), each the same, ready to loop. Throws when her legs can't
 * make the step asked for (shorter steps, or less reach to the toes, would).
 */
export function makeWalk(body: WalkBody, design: WalkDesign = GAME_WALK, cycles = 5): MadeWalk {
    const left = body.legs.find((l) => l.side === "左");
    const right = body.legs.find((l) => l.side === "右");
    if (!left || !right) throw new Error("no legs (左足/右足, ひざ, 足首) to walk on");
    const has = (b: string): boolean => body.bones.has(b);
    /** Her legs keyed (each hip, knee and ankle), not left to the IK: they can walk straighter */
    const ownLegs = [left, right].every((l) => l.knee && ["足", "ひざ", "足首"].every((b) => has(l.side + b)));
    const stepFrames = Math.max(6, Math.round(design.stepSec * WALK_PACE * 30));
    const N = stepFrames * 2;
    const S = design.step * body.height;
    /** Forward, units a frame */
    const v = S / stepFrames;
    const beta = design.stance;
    const swingFrames = (1 - beta) * N;

    // ---- one foot through its stride, in her own space (she stays put, the floor slides back under her) ----
    /** How far her heel has lifted (degrees) at a point of the stride from `heelFrom` to the push-off: as designed */
    const designedLift = (u: number): number => design.heelLift * Math.max(0, (u - design.heelFrom) / (beta - design.heelFrom)) ** design.heelEase;
    const footPath = (leg: LegRest, landZ: number, heelLift: (u: number) => number = designedLift): ((u: number) => FootAt) => {
        const sign = leg.side === "左" ? 1 : -1;
        const toe: Vec3 = leg.toe ? sub(leg.toe, leg.ankle) : [0, -leg.ankle[1], -0.15 * leg.leg];
        const floor = leg.ankle[1] + Math.min(0, toe[1]);
        const heelDrop = leg.ankle[1] - floor;
        const x = sign * Math.abs(leg.ankle[0]) * (1 - design.catwalk);
        const out = design.swingOut * leg.leg;
        const stance = (u: number): FootAt => {
            const drift = v * N * u;
            if (u < LANDING) {
                // the heel landing, toes a little up, rolling down onto the sole (the heel stays where it landed)
                const pitch = design.landToes * (1 - smooth(u / LANDING));
                const heel: Vec3 = [x, floor, landZ + drift];
                return { ankle: add(heel, turn(axis(1, 0, 0, pitch), [0, heelDrop, 0])), pitch };
            }
            if (u < design.heelFrom) return { ankle: [x, leg.ankle[1], landZ + drift], pitch: 0 };
            // the heel lifting: the foot turns over its toes, which stay where they are
            const pitch = -heelLift(u);
            const toes: Vec3 = [x, leg.ankle[1] + toe[1], landZ + toe[2] + drift];
            return { ankle: add(toes, turn(axis(1, 0, 0, pitch), [0, -toe[1], -toe[2]])), pitch };
        };
        // the swing carries on from the push-off and into the landing: both ends' slopes (per whole swing)
        const d = 1e-3;
        const off = stance(beta - 1e-9);
        const land = stance(0);
        const offV = sub(off.ankle, stance(beta - d).ankle).map((c) => (c / d) * (1 - beta)) as Vec3;
        const landV = sub(stance(d).ankle, land.ankle).map((c) => (c / d) * (1 - beta)) as Vec3;
        // (her foot keeps turning over as it leaves the floor, but only so far: half the push-off's pace carried on)
        const offTurn = ((off.pitch - stance(beta - d).pitch) / d) * (1 - beta) * 0.5;
        const swing = (w: number): FootAt => ({
            ankle: [
                x + sign * out * Math.sin(Math.PI * w) ** 2,
                hermite(off.ankle[1], offV[1], land.ankle[1], landV[1], w) + design.flick * leg.leg * early(w),
                hermite(off.ankle[2], offV[2], land.ankle[2], landV[2], w)
            ],
            pitch: hermite(off.pitch, offTurn, land.pitch, 0, w)
        });
        return (u: number): FootAt => {
            const p = ((u % 1) + 1) % 1;
            return p < beta ? stance(p) : swing((p - beta) / (1 - beta));
        };
    };

    // ---- her hips: turning with the steps, tilting down on the swinging side, swaying over the foot on the floor ----
    const hipWidth = Math.abs(left.hip[0] - right.hip[0]);
    const yawAt = (u: number): number => design.hipTurn * Math.cos(2 * Math.PI * u);
    const rollAt = (u: number): number => design.hipDrop * Math.cos(2 * Math.PI * (u - 0.2));
    const swayAt = (u: number): number => design.sway * hipWidth * Math.cos(2 * Math.PI * (u - 0.25));
    const pelvisTurn = (u: number): Quat => compose(axis(0, 0, 1, rollAt(u)), axis(0, 1, 0, yawAt(u)));
    /** A hip joint at a point of the stride, her centre raised by `y` (her own space): as her hips turn and tilt, and
     * as the pet's stride fitting sees it (her hips' rest place, raised and swayed; shared/walk.ts fitStride) */
    const hipAt = (leg: LegRest, u: number, y: number): Vec3 => add(add(body.pelvis, turn(pelvisTurn(u), sub(leg.hip, body.pelvis))), [swayAt(u), y, 0]);
    const hipSeen = (leg: LegRest, u: number, y: number): Vec3 => [leg.hip[0] + swayAt(u), leg.hip[1] + y, leg.hip[2]];

    // ---- where each foot lands, how high her centre rides, how far each heel lifts ----
    // Her centre rises and falls with each step (highest as she passes over the foot on the floor, lowest as one leg
    // takes over from the other), as high as her legs reach: one leg straight where they come closest, a knee giving
    // a little elsewhere. Her strides sit where she rides highest (straightest legs)
    const sides = [
        { leg: left, phase: 0, landZ: 0 },
        { leg: right, phase: 0.5, landZ: 0 }
    ];
    // (a hair under: the file keeps 32-bit numbers). As the pet's stride fitting sees her hips (not turned or tilted):
    // within the reach asked when her IK is to bend her legs, within her leg when the walk bends them
    const R = (leg: LegRest): number => (design.reach - 0.001) * leg.leg;
    const seenR = (leg: LegRest): number => (ownLegs ? 0.999 : design.reach - 0.001) * leg.leg;
    const room = (a: Vec3, h: Vec3, r: number): number => {
        const flat = (a[0] - h[0]) ** 2 + (a[2] - h[2]) ** 2;
        // a foot farther than her leg reaches at any height: her centre would have to sink below the floor
        return flat >= r * r ? -Infinity : a[1] + Math.sqrt(r * r - flat) - h[1];
    };
    /** With the strides `ahead` of where they'd be centred under her hips: how high her centre rides at each frame, and
     * how high it rides at its lowest */
    const rideAt = (ahead: number): { y: (f: number) => number; top: number } => {
        for (const s of sides) s.landZ = s.leg.hip[2] - (v * N * beta) / 2 - ahead;
        const loose = sides.map((s) => footPath(s.leg, s.landZ));
        const bound: number[] = [];
        for (let f = 0; f < N; f++) {
            const u = f / N;
            let most = Infinity;
            sides.forEach((s, i) => {
                // a foot off the floor holds her centre down at no point (it comes up toward her hip instead)
                if ((u + s.phase) % 1 >= beta) return;
                const a = loose[i]!(u + s.phase).ankle;
                most = Math.min(most, room(a, hipAt(s.leg, u, 0), R(s.leg)), room(a, hipSeen(s.leg, u, 0), seenR(s.leg)));
            });
            bound.push(most);
        }
        if (!bound.every(Number.isFinite)) return { y: () => -Infinity, top: -Infinity };
        const y = rideOver(bound, design.bend * body.height, design.bob * body.height);
        let top = Infinity;
        for (let f = 0; f < N; f++) top = Math.min(top, y(f));
        return { y, top };
    };
    let lo = -left.leg / 2;
    let hi = left.leg / 2;
    for (let k = 0; k < 40; k++) {
        const m1 = lo + (hi - lo) / 3;
        const m2 = hi - (hi - lo) / 3;
        if (rideAt(m1).top >= rideAt(m2).top) hi = m2;
        else lo = m1;
    }
    const ride = rideAt((lo + hi) / 2);
    if (!Number.isFinite(ride.top)) throw new Error(`a step of ${S.toFixed(2)} asks more of her legs than she has`);
    let centreY = ride.y;
    const paths = sides.map((s) => footPath(s.leg, s.landZ));
    // where a foot on the floor still asks a little more of her leg, her centre that much lower; a swinging foot that
    // would (just off the floor, still far behind her) comes up toward her hip instead: her knee bends as it flicks up
    {
        let under = 0;
        for (let f = 0; f < N; f++) {
            sides.forEach((s, i) => {
                const own = (((f / N + s.phase) % 1) + 1) % 1;
                if (own >= beta) return;
                const a = paths[i]!(own).ankle;
                const u = f / N;
                under = Math.max(under, centreY(f) - room(a, hipAt(s.leg, u, 0), R(s.leg)), centreY(f) - room(a, hipSeen(s.leg, u, 0), seenR(s.leg)));
            });
        }
        const riding = centreY;
        centreY = (f: number): number => riding(f) - under;
    }
    const feet = sides.map((s, i) => {
        const path = paths[i]!;
        const at = (own: number, f: number): FootAt => {
            const p = path(own);
            const o = ((own % 1) + 1) % 1;
            if (o < beta) return p;
            const u = (((f % N) + N) % N) / N;
            let ankle = p.ankle;
            for (const [hip, r] of [
                [hipAt(s.leg, u, centreY(f)), R(s.leg) - 1e-4],
                [hipSeen(s.leg, u, centreY(f)), seenR(s.leg) - 1e-4]
            ] as const) {
                const d = sub(ankle, hip);
                const k = len(d);
                if (k > r) ankle = add(hip, [(d[0] * r) / k, (d[1] * r) / k, (d[2] * r) / k]);
            }
            return { ankle, pitch: p.pitch };
        };
        return { leg: s.leg, phase: s.phase, at };
    });

    // ---- keys ----
    const keys: WalkKey[] = [];
    const frames = N * cycles;
    let stanceKnee = ownLegs ? 0 : NaN;
    let reachMost = 0;
    let floorMost = 0;
    let flickMost = 0;
    let yLo = Infinity;
    let yHi = -Infinity;
    for (let f = 0; f <= frames; f++) {
        const u = (f % N) / N;
        const travel = -v * f;
        const y = centreY(f % N);
        yLo = Math.min(yLo, y);
        yHi = Math.max(yHi, y);
        const sway = swayAt(u);
        if (has("センター")) keys.push({ bone: "センター", frame: f, pos: [sway, y, travel] });
        if (has("下半身")) keys.push({ bone: "下半身", frame: f, rot: pelvisTurn(u) });
        for (const ft of feet) {
            const at = ft.at(u + ft.phase, f % N);
            const name = `${ft.leg.side}足ＩＫ`;
            const q = axis(1, 0, 0, at.pitch);
            if (has(name)) keys.push({ bone: name, frame: f, pos: [at.ankle[0] - ft.leg.ankle[0], at.ankle[1] - ft.leg.ankle[1], at.ankle[2] - ft.leg.ankle[2] + travel], rot: q });
            reachMost = Math.max(reachMost, len(sub(at.ankle, hipAt(ft.leg, u, y))) / ft.leg.leg);
            if (ownLegs) {
                const bent = bendLeg(ft.leg as LegRest & { knee: Vec3 }, pelvisTurn(u), hipAt(ft.leg, u, y), at.ankle, at.pitch);
                keys.push({ bone: `${ft.leg.side}足`, frame: f, rot: bent.thigh });
                keys.push({ bone: `${ft.leg.side}ひざ`, frame: f, rot: bent.knee });
                keys.push({ bone: `${ft.leg.side}足首`, frame: f, rot: bent.foot });
                if ((((u + ft.phase) % 1) + 1) % 1 < beta) stanceKnee = Math.max(stanceKnee, bent.bend);
            }
            if (ft.leg.toe) {
                const floor = Math.min(ft.leg.toe[1], ft.leg.ankle[1]);
                const toeAt = add(at.ankle, turn(q, sub(ft.leg.toe, ft.leg.ankle)));
                const heelAt = add(at.ankle, turn(q, [0, ft.leg.toe[1] - ft.leg.ankle[1], 0]));
                floorMost = Math.max(floorMost, floor - Math.min(toeAt[1], heelAt[1]));
            }
            flickMost = Math.max(flickMost, at.ankle[1] - ft.leg.ankle[1]);
        }
        // her upper body turns against her hips (a little), keeps her shoulders over her hips as they sway, leans back;
        // her neck and head turn back so she looks ahead
        const yaw = yawAt(u);
        const roll = rollAt(u);
        // a touch forward as each heel lands, back as she rides over the foot
        const lift = -0.5 * Math.cos(4 * Math.PI * (u - 0.08));
        const upperRoll = (Math.atan2(sway, 6) / DEG) * 0.8 - 0.4 * roll;
        if (has("上半身")) keys.push({ bone: "上半身", frame: f, rot: compose(compose(axis(1, 0, 0, design.lean + lift), axis(0, 0, 1, upperRoll)), axis(0, 1, 0, -0.5 * yaw)) });
        if (has("上半身2")) keys.push({ bone: "上半身2", frame: f, rot: axis(0, 1, 0, -0.2 * yaw) });
        if (has("首")) keys.push({ bone: "首", frame: f, rot: compose(compose(axis(1, 0, 0, -0.6 * design.lean - lift), axis(0, 0, 1, -0.6 * upperRoll)), axis(0, 1, 0, 0.4 * yaw)) });
        if (has("頭")) keys.push({ bone: "頭", frame: f, rot: axis(0, 1, 0, 0.3 * yaw) });
        // her arms hang by her hips and swing against her legs, loosely: her elbows bend more as they swing forward
        // and the forearm follows the upper arm a little late; her hands hang, dragging behind and swinging on after
        for (const arm of body.arms) {
            const sign = arm.side === "左" ? 1 : -1;
            // + forward: the left arm goes back as her left foot lands (u 0), the right one forward
            const swingAt = (late: number): number => (arm.side === "左" ? -1 : 1) * Math.cos(2 * Math.PI * (u - 0.05 - late));
            const swing = swingAt(0);
            // how far (degrees, + forward) her forearm has swung from where it hangs in the middle of a swing, `late`
            const foreAt = (late: number): number => design.armSwing * swingAt(late) + design.elbowSwing * swingAt(design.elbowLag + late);
            if (has(arm.side + "肩")) keys.push({ bone: arm.side + "肩", frame: f, rot: axis(0, 1, 0, sign * design.shoulderSwing * swing) });
            const restDown = Math.atan2(arm.arm[1] - arm.elbow[1], sign * (arm.elbow[0] - arm.arm[0])) / DEG;
            const lower = axis(0, 0, 1, -sign * (design.armDown - restDown));
            const forward = axis(1, 0, 0, design.armForward + design.armSwing * swing);
            if (has(arm.side + "腕")) keys.push({ bone: arm.side + "腕", frame: f, rot: compose(lower, forward) });
            // the elbow and wrist bend about the forearm × forward (0, 0, -1): + swings the forearm and hand forward
            const fore = arm.wrist ? sub(arm.wrist, arm.elbow) : ([sign, 0, 0] as Vec3);
            const al = Math.hypot(fore[0], fore[1]) || 1;
            const ax: Vec3 = [-fore[1] / al, fore[0] / al, 0];
            if (has(arm.side + "ひじ")) {
                const bend = design.elbow + (arm.side === "右" ? 3 : 0) + design.elbowSwing * swingAt(design.elbowLag);
                keys.push({ bone: arm.side + "ひじ", frame: f, rot: axis(ax[0], ax[1], 0, bend) });
            }
            if (has(arm.side + "手首")) keys.push({ bone: arm.side + "手首", frame: f, rot: axis(ax[0], ax[1], 0, design.handHang * foreAt(design.handLag) - foreAt(0)) });
            // loose fingers, curled toward the palm as the arm pose curls them (her thumbs left as they are)
            for (const [finger, scale] of FINGER_CURL)
                JOINT_CURL.forEach((share, j) => {
                    const name = [`${arm.side}${finger}${"１２３"[j]}`, `${arm.side}${finger}${j + 1}`].find(has);
                    if (name) keys.push({ bone: name, frame: f, rot: axis(0, 0, 1, -sign * design.fingers * scale * share) });
                });
        }
    }
    return {
        keys,
        frames,
        cycle: N,
        speed: v * 30,
        report: { step: S, reach: reachMost, bob: yHi - yLo, bobShare: (yHi - yLo) / body.height, intoFloor: floorMost, flick: flickMost, stanceKnee }
    };
}
