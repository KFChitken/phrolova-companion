// Her walking up to you on the desktop (「走近你」): she turns to face you, walks a few steps toward the screen while
// the view closes in around her eyes and her legs walk out past the bottom of her window (the top of the Dock), shows
// you a face (a quiet wink, a hello, a smile, a stare, a sulk) and walks back. This file is the pure part, so the
// tests can drive it: how close each kind brings her and how big that is on this screen, the path in and out, the
// window that holds it, the camera that frames it, each kind's face second by second, and when she comes by herself.
// .ts extensions: the Node test runner loads these files directly
import { isNight } from "./idle.ts";
import { nameKey } from "./poseMap.ts";

// ---------- the five kinds ----------

/** cute = a quiet wink and a tilt of the head; greet = hello when you come back; smile = a close look and a smile;
 *  stare = a cold stare when she is put out; sulk = a pout, a 「哼」 and a peek */
export type ApproachKind = "cute" | "greet" | "smile" | "stare" | "sulk";
export const APPROACH_KINDS: readonly ApproachKind[] = ["cute", "greet", "smile", "stare", "sulk"];

export const APPROACH_LABEL: Record<ApproachKind, string> = {
    cute: "安静卖萌",
    greet: "打招呼",
    smile: "看看你、对你笑",
    stare: "盯着你",
    sulk: "赌气"
};

/** How close: close = just the chest and up, half = the waist and up, step = the thighs and up */
export type ApproachReach = "step" | "half" | "close";

export const REACH_OF: Record<ApproachKind, ApproachReach> = { cute: "half", greet: "step", smile: "half", stare: "close", sulk: "half" };

/** Each reach as a share of the close one's scale (Breeze: close is just the chest up, the others in proportion) */
export const REACH_SHARE: Record<ApproachReach, number> = { close: 1, half: 0.55, step: 0.375 };

// ---------- settings ----------

/** How often she comes by herself */
export type ApproachPace = "off" | "sometimes" | "often";

export interface ApproachSettings {
    pace: ApproachPace;
    /** The two cross ones (stare, sulk); only ever when she set her own mood cold */
    cross: boolean;
    /** She may decide in a chat to come over (〔走近：卖萌〕) */
    chat: boolean;
    /** Her heels on the floor, louder as she comes */
    footsteps: boolean;
}

export const DEFAULT_APPROACH: ApproachSettings = { pace: "sometimes", cross: true, chat: true, footsteps: false };

export const APPROACH_PACES: { id: ApproachPace; label: string; note: string }[] = [
    { id: "off", label: "不自己来", note: "只在你叫她「过来一点」时走近" },
    { id: "sometimes", label: "偶尔（推荐）", note: "自己来每天最多 3 次，两次之间至少 45 分钟" },
    { id: "often", label: "常常", note: "自己来每天最多 6 次，两次之间至少 25 分钟" }
];

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function normalizeApproach(raw: unknown): ApproachSettings {
    const r = isObj(raw) ? raw : {};
    const pace = APPROACH_PACES.some((p) => p.id === r["pace"]) ? (r["pace"] as ApproachPace) : DEFAULT_APPROACH.pace;
    return { pace, cross: r["cross"] !== false, chat: r["chat"] !== false, footsteps: r["footsteps"] === true };
}

// ---------- how big she gets on this screen ----------

/** Heights on her (scene units, feet at 0) that set how close she comes */
export interface ApproachBody {
    /** Her eyes (the eye bones) */
    eye: number;
    /** Just under her chest (上半身2): the close reach shows her from here up */
    chest: number;
    /** The top of her head */
    crown: number;
    /** Half her width from the waist up, arms and hair included */
    halfWidth: number;
}

/**
 * Her body from her bones: the eyes (左目/右目 or 両目), 上半身2 and 頭 (as stage.ts frames her, the crown is 1.13
 * times the head bone's height). Proportions of the official model stand in for bones a model lacks.
 */
export function approachBody(b: { eye?: number | null; chest?: number | null; head: number }): ApproachBody {
    const crown = b.head * 1.13;
    const eye = b.eye && b.eye > b.head * 0.9 && b.eye < crown ? b.eye : b.head * 1.027;
    const chest = b.chest && b.chest > 0 && b.chest < eye ? b.chest : b.head * 0.823;
    return { eye, chest, crown, halfWidth: crown * 0.16 };
}

/** Where her eyes end up: this share of the work area's height above its bottom (about where you look) */
export const EYE_LINE = 0.58;
/** Room kept above her head and at the sides of the screen (px) */
const SCREEN_MARGIN = 16;
/** Her visible part never takes more of the screen's width than this */
const MAX_WIDTH_SHARE = 0.92;
/** Never so little that the walk is not worth it */
const MIN_SCALE = 1.15;

export interface ScreenRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** Where she stands now, on the screen (px) */
export interface ApproachStart {
    /** The work area of her screen */
    work: ScreenRect;
    /** The line her feet are on (screen y): the bottom of the work area */
    ground: number;
    /** Her middle (screen x) */
    x: number;
    /** Screen pixels per scene unit as she is drawn now */
    pxPerUnit: number;
}

/** The scale (of her size now) at which the work area's bottom cuts her just under the chest */
export function closeScale(body: ApproachBody, at: ApproachStart): number {
    const ppu = at.pxPerUnit;
    const room = at.ground - at.work.y;
    const eyeAbove = EYE_LINE * room;
    let s = eyeAbove / ((body.eye - body.chest) * ppu);
    // the top of her head stays on the screen, and her shoulders and hair fit across it
    s = Math.min(s, (room - SCREEN_MARGIN - eyeAbove) / ((body.crown - body.eye) * ppu));
    s = Math.min(s, (MAX_WIDTH_SHARE * at.work.width) / (2 * body.halfWidth * ppu));
    return Math.max(1, s);
}

/** The scale she walks up to for a reach */
export function reachScale(reach: ApproachReach, close: number): number {
    return Math.max(Math.min(close, MIN_SCALE), close * REACH_SHARE[reach]);
}

// ---------- the walk in and out ----------

/** Seconds to reach full pace and to stop from it */
export const APPROACH_EASE_SEC = 0.35;
/**
 * The walk in is drawn as if the camera stood this many of her heights from her: near enough that three or four steps
 * bring her up close (a true camera framing her whole body would want twice as many).
 */
export const VIRTUAL_DISTANCE = 1.15;
/** Walking away after a stare or a sulk: this much quicker */
export const CROSS_PACE = 1.35;

export interface ApproachPlan {
    /** Her scale at the end of the walk in (1 = as she is now) */
    scale: number;
    /** Her scale at the close reach on this screen (the eye line has glided all the way there) */
    close: number;
    /** Seconds walking in */
    inSec: number;
    /** Seconds walking back (0 when she doesn't move) */
    outSec: number;
    start: { x: number; eyeY: number };
    end: { x: number; eyeY: number };
    /** Scene units: how far the walk goes in the drawing, and her pace (scene units a second) walking in and back */
    distance: number;
    pace: number;
    backPace: number;
}

/**
 * The walk up to you. `pace` is her walking motion's pace (scene units a second); `stay` = she doesn't walk (standing
 * on a window: she turns to you and shows her face where she is).
 */
export function planApproach(o: { body: ApproachBody; at: ApproachStart; reach: ApproachReach; pace: number; cross?: boolean; stay?: boolean }): ApproachPlan {
    const { body, at } = o;
    const close = closeScale(body, at);
    const scale = o.stay ? 1 : reachScale(o.reach, close);
    const ppu = at.pxPerUnit;
    const eyeY0 = at.ground - body.eye * ppu;
    const g = close > 1 ? Math.min(1, (scale - 1) / (close - 1)) : 0;
    const eyeLine = at.ground - EYE_LINE * (at.ground - at.work.y);
    const eyeY1 = eyeY0 + (eyeLine - eyeY0) * g;
    // inward far enough that her shoulders and hair stay on the screen
    const half = body.halfWidth * ppu * scale + SCREEN_MARGIN;
    const lo = at.work.x + half;
    const hi = at.work.x + at.work.width - half;
    const x1 = lo > hi ? at.work.x + at.work.width / 2 : Math.min(hi, Math.max(lo, at.x));
    const d0 = VIRTUAL_DISTANCE * body.crown;
    const distance = d0 - d0 / scale;
    const pace = Math.max(1, o.pace);
    const backPace = pace * (o.cross ? CROSS_PACE : 1);
    return {
        scale,
        close,
        inSec: scale > 1 ? travelTime(distance, pace) : 0,
        outSec: scale > 1 ? travelTime(distance, backPace) : 0,
        start: { x: at.x, eyeY: eyeY0 },
        end: { x: x1, eyeY: eyeY1 },
        distance,
        pace,
        backPace
    };
}

/** Seconds to go `d` at `v`, speeding up and slowing down over APPROACH_EASE_SEC each */
function travelTime(d: number, v: number): number {
    const e = APPROACH_EASE_SEC;
    // ramps cover v·e between them; a walk too short for both never reaches full pace
    if (d >= v * e) return d / v + e;
    return 2 * Math.sqrt((d * e) / v);
}

/** How far along (0..1) and how fast (0..1 of full pace) at `t` of a walk of `sec` seconds at full pace `v` */
function travel(t: number, sec: number, d: number, v: number): { done: number; speed: number } {
    if (!(sec > 0) || d <= 0) return { done: 1, speed: 0 };
    const tt = Math.min(sec, Math.max(0, t));
    const e = APPROACH_EASE_SEC;
    let vMax = v;
    let ramp = e;
    if (d < v * e) {
        ramp = sec / 2;
        vMax = (v * ramp) / e;
    }
    const a = vMax / ramp;
    let x: number;
    let speed: number;
    if (tt < ramp) {
        x = 0.5 * a * tt * tt;
        speed = a * tt;
    } else if (tt > sec - ramp) {
        const r = sec - tt;
        x = d - 0.5 * a * r * r;
        speed = a * r;
    } else {
        x = 0.5 * a * ramp * ramp + vMax * (tt - ramp);
        speed = vMax;
    }
    return { done: Math.min(1, Math.max(0, x / d)), speed: Math.min(1, speed / v) };
}

/** Where she is drawn `t` seconds into the walk in (back = the walk back) */
export interface ApproachPose {
    /** Her scale (1 = as before) */
    scale: number;
    /** Her eyes on the screen (px) */
    x: number;
    eyeY: number;
    /** 0..1 of her full walking pace: how fast the walking motion plays */
    speed: number;
}

export function poseAt(plan: ApproachPlan, t: number, back = false): ApproachPose {
    if (plan.scale <= 1) return { scale: 1, x: plan.start.x, eyeY: plan.start.eyeY, speed: 0 };
    const sec = back ? plan.outSec : plan.inSec;
    const v = back ? plan.backPace : plan.pace;
    const { done, speed } = travel(t, sec, plan.distance, v);
    // in the drawing she covers the distance between d0 and d0 / scale; perspective makes her grow as d0 / d
    const away = back ? 1 - done : done;
    const d0 = plan.distance / (1 - 1 / plan.scale);
    const scale = d0 / (d0 - away * plan.distance);
    const u = (scale - 1) / (plan.scale - 1);
    return {
        scale,
        x: plan.start.x + (plan.end.x - plan.start.x) * u,
        eyeY: plan.start.eyeY + (plan.end.eyeY - plan.start.eyeY) * u,
        speed
    };
}

/**
 * The window that holds her all the way in and back (screen px): from the ground up over her head and across her
 * shoulders at every step, never below the ground (the legs walk out past it), never off the work area.
 */
export function approachWindow(plan: ApproachPlan, body: ApproachBody, at: ApproachStart): ScreenRect {
    const pad = 12;
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    for (let i = 0; i <= 24; i++) {
        const p = poseAt(plan, (plan.inSec * i) / 24);
        const ppu = at.pxPerUnit * p.scale;
        left = Math.min(left, p.x - body.halfWidth * ppu - pad);
        right = Math.max(right, p.x + body.halfWidth * ppu + pad);
        top = Math.min(top, p.eyeY - (body.crown - body.eye) * ppu - pad);
    }
    left = Math.max(at.work.x, Math.floor(left));
    right = Math.min(at.work.x + at.work.width, Math.ceil(right));
    top = Math.max(at.work.y, Math.floor(top));
    const bottom = Math.round(at.ground);
    return { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
}

/**
 * The camera for a pose in that window: it looks straight ahead along +z, as the pet's camera does, from far enough
 * that she is drawn at the pose's size, shifted so her eyes land where the pose puts them. Distances in scene units.
 */
export function cameraFor(o: { win: ScreenRect; pose: ApproachPose; pxPerUnit: number; fov: number; eye: { x: number; y: number } }): { dist: number; x: number; y: number } {
    const ppu = o.pxPerUnit * o.pose.scale;
    const visible = o.win.height / ppu;
    const dist = visible / 2 / Math.tan(o.fov / 2);
    const dx = (o.pose.x - (o.win.x + o.win.width / 2)) / ppu;
    const dy = (o.pose.eyeY - (o.win.y + o.win.height / 2)) / ppu;
    // her eyes right of the window's middle: the camera sits left of them; lower on the screen: the camera sits above
    return { dist, x: o.eye.x - dx, y: o.eye.y + dy };
}

// ---------- her face, second by second ----------

/** What a scene moves: morphs (0..1), her head and body (degrees) and where her eyes go */
export interface FaceState {
    /** にこり: on her model (and most MMD models) the brows, eased and curved up; the mouth is 口角上げ */
    smile: number;
    /** 笑い目: the lower lids up a little */
    eyeSmile: number;
    /** Eyes closed in a smile: 笑い (^^), all of it for the smile's fullest (笑い目 alone barely shows) */
    squint: number;
    mouthUpL: number;
    mouthUpR: number;
    mouthDownL: number;
    mouthDownR: number;
    /** Her left eye closes with a smile (the right one is under the bandage) */
    wink: number;
    browDownL: number;
    browUp: number;
    browFlat: number;
    browAngry: number;
    browSad: number;
    halfEyes: number;
    wide: number;
    blush: number;
    pout: number;
    frown: number;
    /** Both eyes shut (on top of her own blinking) */
    blink: number;
    /** Head to her left side, degrees */
    tilt: number;
    /** Chin down (+) or up (−), degrees */
    nod: number;
    /** Face turned away to her left, degrees */
    turn: number;
    /** Upper body leaning toward you, degrees */
    lean: number;
    /** 1 = her eyes stay on you however her head turns, 0 = they look where her head does */
    gaze: number;
    /** Her right hand up at her chest, 0..1, and the fingers moving */
    hand: number;
    wave: number;
}

export type FaceChannel = keyof FaceState;

export const REST_FACE: FaceState = {
    smile: 0,
    eyeSmile: 0,
    squint: 0,
    mouthUpL: 0,
    mouthUpR: 0,
    mouthDownL: 0,
    mouthDownR: 0,
    wink: 0,
    browDownL: 0,
    browUp: 0,
    browFlat: 0,
    browAngry: 0,
    browSad: 0,
    halfEyes: 0,
    wide: 0,
    blush: 0,
    pout: 0,
    frown: 0,
    blink: 0,
    tilt: 0,
    nod: 0,
    turn: 0,
    lean: 0,
    gaze: 1,
    hand: 0,
    wave: 0
};

/** By `at` (seconds after she stops), these channels have reached these values, eased from where they were */
export interface FaceKey extends Partial<FaceState> {
    at: number;
}

/**
 * Her walk there and back (a style of shared/walk.ts, so whichever file is in her 走路 folder under that name): the
 * pleased visits in her happy walk (开心.vmd), with her hands behind her back; the cross ones in her quick one
 * (快走.vmd). Breeze's choice (2026-12-11): 3 for happy, 5 for cross.
 */
export type ApproachWalk = "happy" | "fast";

export interface ApproachScene {
    kind: ApproachKind;
    /** Her face while she walks up */
    walkFace: Partial<FaceState>;
    keys: FaceKey[];
    /** Seconds after she stops when she turns to walk back */
    leaveAt: number;
    /** Her own blinking stops over these spans (seconds after she stops) */
    holdBlink?: [number, number][];
    /** Her body turns first and her head follows this much later (s) */
    headLag: number;
    /** She turns around quicker than usual (a huff) */
    quickTurn: boolean;
    /** "fast", the cross ones: she walks back quicker than she came (CROSS_PACE), and no happy face is lifted on (sceneFor) */
    leave: "fast" | "mood";
    /** The greeting's gesture: the hand at her chest, or the curtsy in the mornings */
    gesture?: "wave" | "curtsy";
}

/**
 * Walking up to you pleased: a gentle closed-mouth smile with eased brows and her head a little to one side, her eyes
 * as they are (Breeze's picture from the game, 2026-12-11: 「真的？」). For the three pleased visits on the way there
 * and back.
 */
export const WALK_SMILE: Readonly<Partial<FaceState>> = { smile: 0.55, mouthUpL: 0.4, mouthUpR: 0.4, tilt: 3 };

export const SCENES: Record<ApproachKind, ApproachScene> = {
    cute: {
        kind: "cute",
        walkFace: { ...WALK_SMILE },
        keys: [
            { at: 0, tilt: 3, smile: 0.55, mouthUpL: 0.4 },
            { at: 0.7, tilt: 8, smile: 0.55, mouthUpL: 0.5, wink: 0, browDownL: 0 },
            { at: 0.82, wink: 1, browDownL: 0.3 },
            { at: 1.07, wink: 1, browDownL: 0.3 },
            { at: 1.27, wink: 0, browDownL: 0 },
            { at: 1.3, tilt: 8, smile: 0.55, eyeSmile: 0 },
            { at: 1.3, mouthUpR: 0.4 },
            { at: 1.8, tilt: 4, smile: 0.6, eyeSmile: 0.3, mouthUpL: 0.65, mouthUpR: 0.5 }
        ],
        leaveAt: 2.7,
        headLag: 0.5,
        quickTurn: false,
        leave: "mood"
    },
    greet: {
        kind: "greet",
        walkFace: { ...WALK_SMILE },
        keys: [
            { at: 0, browUp: 0, hand: 0, nod: 0, tilt: 3 },
            { at: 0.5, browUp: 0.35, hand: 0, smile: 0.55, mouthUpL: 0.4, mouthUpR: 0.4, tilt: 0 },
            { at: 0.9, nod: 0, wave: 0 },
            { at: 1.0, hand: 1, smile: 0.6, eyeSmile: 0.3, wave: 1, mouthUpL: 0.45, mouthUpR: 0.45 },
            { at: 1.2, nod: 6 },
            { at: 1.5, nod: 0 },
            { at: 1.8, wave: 1 },
            { at: 2.0, hand: 1, wave: 0, browUp: 0.35 },
            { at: 2.5, hand: 0, browUp: 0 }
        ],
        leaveAt: 3.0,
        headLag: 0.3,
        quickTurn: false,
        leave: "mood",
        gesture: "wave"
    },
    smile: {
        kind: "smile",
        // she comes up already smiling gently, looks at you, then smiles with her eyes shut in a smile (^^: Breeze,
        // 「完全眯起来」, no eye showing)
        walkFace: { ...WALK_SMILE },
        keys: [
            { at: 0, lean: 0, tilt: 3 },
            { at: 0.6, lean: 8, tilt: 5, blink: 0 },
            { at: 0.7, blink: 1 },
            { at: 0.85, blink: 0 },
            { at: 1.0, smile: 0.55, eyeSmile: 0, squint: 0, blush: 0, mouthUpL: 0.4, mouthUpR: 0.4 },
            { at: 1.8, smile: 0.65, eyeSmile: 0, squint: 1, mouthUpL: 0.55, mouthUpR: 0.55, blush: 0.25, lean: 8, tilt: 5, nod: 0 },
            { at: 2.4, lean: 0, tilt: 0 },
            { at: 2.7, nod: 5 },
            { at: 3.0, nod: 0 }
        ],
        leaveAt: 3.3,
        holdBlink: [[1.0, 3.3]],
        headLag: 0.5,
        quickTurn: false,
        leave: "mood"
    },
    stare: {
        kind: "stare",
        walkFace: { halfEyes: 0.35, browFlat: 0.4 },
        keys: [
            { at: 0, nod: 0, halfEyes: 0.35, browAngry: 0, mouthDownL: 0, mouthDownR: 0 },
            { at: 0.6, nod: 4, halfEyes: 0.55, browAngry: 0.2, browFlat: 0.4, mouthDownL: 0.3, mouthDownR: 0.3, blink: 0 },
            { at: 3.0, blink: 0 },
            { at: 3.2, blink: 1 },
            { at: 3.4, blink: 0 },
            { at: 4.5, turn: 0, nod: 4, gaze: 1, halfEyes: 0.55 },
            { at: 5.3, turn: 25, nod: -4, halfEyes: 0.8, gaze: 0 }
        ],
        leaveAt: 5.3,
        holdBlink: [[0, 4.5]],
        headLag: 0,
        quickTurn: true,
        leave: "fast"
    },
    sulk: {
        kind: "sulk",
        walkFace: { pout: 0.4, frown: 0.3, browSad: 0.2, browAngry: 0.2, blush: 0.7 },
        keys: [
            { at: 0, turn: 0, nod: 0, gaze: 1, blink: 0 },
            { at: 1.0, turn: 0, nod: 0, blink: 0, gaze: 1 },
            { at: 1.4, turn: 30, nod: -5, blink: 0.9, gaze: 0 },
            { at: 2.6, blink: 0.9, gaze: 0, halfEyes: 0 },
            { at: 2.8, blink: 0, halfEyes: 0.4, gaze: 1 },
            { at: 3.2, blink: 0, gaze: 1 },
            { at: 3.4, blink: 0.9, gaze: 0, halfEyes: 0 }
        ],
        leaveAt: 3.4,
        holdBlink: [[1.0, 3.4]],
        headLag: 0,
        quickTurn: true,
        leave: "fast"
    }
};

const smooth = (u: number): number => u * u * (3 - 2 * u);

/** Walking back, her face settles over this long (s) */
export const LEAVE_EASE_SEC = 0.8;

/**
 * Her happy face, the one Breeze picked out of the first video (the smile at its fullest): what she wears walking up
 * and back when she is pleased, and what the walking and the rest of her day use for happy too, so there is one smile.
 * (On her model にこり is the brows; the mouth is 口角上げ.)
 */
export const HAPPY_FACE: Readonly<Partial<FaceState>> = { smile: 0.65, eyeSmile: 0.35, mouthUpL: 0.3, mouthUpR: 0.3, blush: 0.25 };

/**
 * Walking with her hands behind her back, her head sways a very little from side to side, about once a stride
 * (Breeze: 特别微小摇头). Degrees: tilt to her left (+) and turn, `t` seconds into the walk; `weight` fades it in and out.
 */
export const HEAD_SWAY = { tilt: 2, turn: 1, hz: 0.75 };
export function headSway(t: number, weight: number): { tilt: number; turn: number } {
    const w = Math.min(1, Math.max(0, weight));
    const s = Math.sin(2 * Math.PI * HEAD_SWAY.hz * t);
    return { tilt: HEAD_SWAY.tilt * s * w, turn: HEAD_SWAY.turn * s * w };
}

/** The visits she walks up to with her hands behind her back (the cross ones walk without) */
export function handsBehind(kind: ApproachKind): boolean {
    return kind === "cute" || kind === "greet" || kind === "smile";
}

/**
 * The visit as she does it in this mood: pleased, she smiles all the way there and back (her happy face under the
 * visit's own, never less than it on the way)
 */
export function sceneFor(kind: ApproachKind, tone: MoodTone | null): ApproachScene {
    const scene = SCENES[kind];
    if (tone !== "warm" || scene.leave === "fast") return scene;
    // the walking face gets all of it; a key only where it sets the channel (so it doesn't dip below on the way)
    const lift = <T extends Partial<FaceState>>(f: T, all: boolean): T => {
        const out = { ...f };
        for (const [ch, v] of Object.entries(HAPPY_FACE) as [FaceChannel, number][]) {
            if (all || out[ch] !== undefined) out[ch] = Math.max(out[ch] ?? 0, v);
        }
        return out;
    };
    return { ...scene, walkFace: lift(scene.walkFace, true), keys: scene.keys.map((k) => lift(k, false)) };
}

/**
 * Her face `t` seconds after she stopped (negative: still walking up). Each channel eases from one key that sets it
 * to the next; before its first key it holds the walking face (or rest).
 */
export function faceAt(scene: ApproachScene, t: number): FaceState {
    const out: FaceState = { ...REST_FACE, ...scene.walkFace };
    if (t < 0) return out;
    if (t > scene.leaveAt) {
        // walking back: from the last face to her walking one (her back is to you; the eyes go where she goes)
        const last = faceAt(scene, scene.leaveAt);
        const to: FaceState = { ...out, gaze: 0 };
        const u = smooth(Math.min(1, (t - scene.leaveAt) / LEAVE_EASE_SEC));
        for (const ch of Object.keys(REST_FACE) as FaceChannel[]) out[ch] = last[ch] + (to[ch] - last[ch]) * u;
        return out;
    }
    for (const ch of Object.keys(REST_FACE) as FaceChannel[]) {
        let prevAt = -Infinity;
        let prev = out[ch];
        for (const k of scene.keys) {
            const v = k[ch];
            if (v === undefined) continue;
            if (k.at <= t) {
                prevAt = k.at;
                prev = v;
                out[ch] = v;
                continue;
            }
            // easing toward this key from the last one that set the channel (from the walking face: over 0.4 s)
            const from = Number.isFinite(prevAt) ? prevAt : Math.max(0, k.at - 0.4);
            if (t > from) out[ch] = prev + (v - prev) * smooth((t - from) / (k.at - from));
            break;
        }
    }
    return out;
}

/** Her own blinking is held still at `t` (seconds after she stopped) */
export function blinkHeld(scene: ApproachScene, t: number): boolean {
    return (scene.holdBlink ?? []).some(([a, b]) => t >= a && t < b);
}

/** Model morphs for each face channel: the first name the model has is used */
export const FACE_MORPHS: Partial<Record<FaceChannel, string[]>> = {
    smile: ["にこり", "微笑", "smile"],
    eyeSmile: ["笑い目", "笑い", "笑眼", "なごみ", "eye_smile"],
    squint: ["笑い", "なごみ", "笑眼"],
    mouthUpL: ["口角上げ左", "口角上げ"],
    mouthUpR: ["口角上げ右", "口角上げ"],
    mouthDownL: ["口角下げ左", "口角下げ", "嘴角下垂"],
    mouthDownR: ["口角下げ右", "口角下げ", "嘴角下垂"],
    wink: ["ウィンク", "ウィンク２", "wink_l", "wink"],
    browDownL: ["下左", "下"],
    browUp: ["上", "眉上", "brow_up"],
    browFlat: ["平行", "真面目", "serious"],
    browAngry: ["怒り", "生气", "angry"],
    browSad: ["困る", "为难"],
    halfEyes: ["じと目", "ジト目", "半目", "半眼"],
    wide: ["びっくり", "驚き", "惊讶"],
    // FaceRed first: on her official model 照れ/照れ2 are drawn lines and FaceRed is the soft rosy blush (the fixed
    // models make 照れ and FaceRed the same blush)
    blush: ["FaceRed", "照れ", "頬染め", "脸红", "blush"],
    pout: ["ん", "∧"],
    frown: ["∧", "口角下げ"],
    blink: ["まばたき", "眨眼", "blink", "闭眼"]
};

/**
 * The model's morph for each face channel it can show (spellings folded: ｳｨﾝｸ = ウィンク). Two channels may land on
 * the same morph (a model with only 口角上げ): their weights add up, at most 1, when the face is applied.
 */
export function resolveFaceMorphs(morphNames: readonly string[]): Map<FaceChannel, string> {
    const byKey = new Map<string, string>();
    for (const n of morphNames) if (!byKey.has(nameKey(n))) byKey.set(nameKey(n), n);
    const out = new Map<FaceChannel, string>();
    for (const [ch, names] of Object.entries(FACE_MORPHS) as [FaceChannel, string[]][]) {
        const found = names.map((n) => byKey.get(nameKey(n))).find((n): n is string => !!n);
        if (found) out.set(ch, found);
    }
    // a model whose only smiling eyes are 笑い (no 笑い目): the narrowing would add to them and shut her eyes
    if (out.get("squint") === out.get("eyeSmile")) out.delete("squint");
    return out;
}

/**
 * A blush that is a vertex morph is mostly a patch kept out of sight that the morph slides onto her cheeks (her
 * official model: 照れ moves 8 vertices 1.1 units; FaceRed a whole patch), so a part of it leaves the patch inside her
 * head: 0.7 barely showed. For such a blush the channel is a switch with a short slide: nothing below BLUSH_FROM, all
 * of it from BLUSH_FULL. A blush that fades in (a material morph: the fixed models make 照れ one) takes the weight as
 * it is, so 0.25 is a faint pink there.
 */
export const BLUSH_FROM = 0.35;
export const BLUSH_FULL = 0.6;
export function blushWeight(v: number): number {
    const u = Math.min(1, Math.max(0, (v - BLUSH_FROM) / (BLUSH_FULL - BLUSH_FROM)));
    return u * u * (3 - 2 * u);
}

/**
 * Morph weights for a face (channels sharing a morph add up, capped at 1). `blushSlides`: the model's blush morph is a
 * patch slid into place (a vertex morph), so it is switched (blushWeight) rather than faded.
 */
export function faceMorphWeights(face: FaceState, morphs: ReadonlyMap<FaceChannel, string>, blushSlides = false): Map<string, number> {
    const out = new Map<string, number>();
    for (const [ch, name] of morphs) {
        const v = ch === "blush" && blushSlides ? blushWeight(face[ch]) : face[ch];
        if (!(v > 0)) {
            if (!out.has(name)) out.set(name, 0);
            continue;
        }
        out.set(name, Math.min(1, (out.get(name) ?? 0) + v));
    }
    return out;
}

/** Her walk up to you and back for this visit (the same both ways) */
export function approachWalk(kind: ApproachKind): ApproachWalk {
    return handsBehind(kind) ? "happy" : "fast";
}

// ---------- when she comes by herself ----------

export type MoodTone = "cold" | "low" | "warm" | "calm";

/** Her mood as she set it herself (the program never decides she is cross) */
export interface ApproachMood {
    tone: MoodTone;
    /** 1..3 */
    strength: number;
    /** When this mood began (ISO): what counts as one mood */
    since: string;
}

/** Most visits a day she makes by herself (not counting hellos and when you call her) */
export const DAILY_VISITS: Record<Exclude<ApproachPace, "off">, number> = { sometimes: 3, often: 6 };
/** At least this long between two visits, hers or 「来找你」 (minutes) */
export const VISIT_GAP_MIN: Record<Exclude<ApproachPace, "off">, number> = { sometimes: 45, often: 25 };
/** …and then a while more, picked at random, so she doesn't come on the dot (minutes) */
export const VISIT_SPREAD_MIN = 20;
/** At most this many of each a day */
export const PER_KIND_DAILY: Partial<Record<ApproachKind, number>> = { cute: 2, smile: 2 };
/** At most this many of each in one mood */
export const PER_MOOD: Partial<Record<ApproachKind, number>> = { stare: 1, sulk: 2 };
/** She waits for a pause: no keys or mouse for this long (s)… */
export const PAUSE_SEC = 5;
/** …but not so long that you have gone (s) */
export const AWAY_SEC = 120;
/** A quiet wink once you have been at the computer this long (minutes) */
export const CUTE_AFTER_MIN = 30;
/** A close look once you have been busy this long without her (minutes) */
export const SMILE_AFTER_MIN = 60;
/** A hello once you were away this long (minutes) */
export const GREET_AWAY_MIN = 20;

export interface ApproachEnv {
    /** ms */
    now: number;
    /** Local hour 0–23, and the local day ("2026-12-11") the daily counts belong to */
    hour: number;
    day: string;
    /** Seconds since the keyboard or mouse was last used */
    userIdleSec: number;
    /** Minutes you have been at the computer without a long break */
    activeMin: number;
    /** Minutes since you last talked to her or touched her */
    sinceHerMin: number;
    mood: ApproachMood | null;
    /** A meeting, focus time, watching together, a full-screen app in front */
    quiet: boolean;
    /** Hidden, carried, walking, dancing, talking, already over here */
    busy: boolean;
    /** When she last came over, by herself or for 「来找你」 (ms; null = not today) */
    lastVisit: number | null;
}

interface Counts {
    day: string;
    total: number;
    perKind: Partial<Record<ApproachKind, number>>;
    mood: string;
    perMood: Partial<Record<ApproachKind, number>>;
}

/** Decides when she comes over by herself, and what a hello becomes in her mood */
export class ApproachClock {
    private counts: Counts = { day: "", total: 0, perKind: {}, mood: "", perMood: {} };
    private spread: number | null = null;
    private spreadFor: number | null = null;
    private greetedDay = "";
    private readonly random: () => number;

    constructor(random: () => number = Math.random) {
        this.random = random;
    }

    /** What she comes over for now, or null */
    tick(s: ApproachSettings, env: ApproachEnv): ApproachKind | null {
        this.roll(env);
        if (s.pace === "off" || env.quiet || env.busy || isNight(env.hour)) return null;
        if (env.userIdleSec < PAUSE_SEC || env.userIdleSec > AWAY_SEC) return null;
        if (this.counts.total >= DAILY_VISITS[s.pace]) return null;
        // the gap since the last visit, and a random while more picked once per gap
        const last = env.lastVisit ?? -Infinity;
        if (this.spreadFor !== last) {
            this.spreadFor = last;
            this.spread = this.random() * VISIT_SPREAD_MIN;
        }
        if (env.now - last < (VISIT_GAP_MIN[s.pace] + (this.spread ?? 0)) * 60_000) return null;
        const mood = env.mood;
        if (mood?.tone === "cold") {
            if (!s.cross || mood.strength < 2 || mood.strength >= 3 || !this.moodLeft("stare")) return null;
            return "stare";
        }
        if (mood?.tone === "low") return null;
        const can: ApproachKind[] = [];
        if (env.activeMin >= CUTE_AFTER_MIN && this.dayLeft("cute")) can.push("cute");
        if (env.activeMin >= SMILE_AFTER_MIN && env.sinceHerMin >= SMILE_AFTER_MIN && this.dayLeft("smile")) can.push("smile");
        if (!can.length) return null;
        return can[Math.min(can.length - 1, Math.floor(this.random() * can.length))]!;
    }

    /**
     * You came back after `awayMin` minutes: a hello, a sulk in her cross mood, or nothing (too short, night, off,
     * too cross). The morning's first hello is a curtsy.
     */
    back(s: ApproachSettings, env: ApproachEnv, awayMin: number): { kind: ApproachKind; gesture?: "wave" | "curtsy" } | null {
        this.roll(env);
        if (s.pace === "off" || awayMin < GREET_AWAY_MIN || env.quiet || isNight(env.hour)) return null;
        const mood = env.mood;
        if (mood?.tone === "cold") {
            if (!s.cross || mood.strength >= 3 || !this.moodLeft("sulk")) return null;
            return { kind: "sulk" };
        }
        const morning = this.greetedDay !== env.day && env.hour < 11;
        return { kind: "greet", gesture: morning ? "curtsy" : "wave" };
    }

    /** She came over (any reason): counted against the day and her mood */
    note(kind: ApproachKind, env: ApproachEnv, byHerself: boolean): void {
        this.roll(env);
        if (kind === "greet" || kind === "sulk") this.greetedDay = env.day;
        if (byHerself && kind !== "greet") this.counts.total++;
        this.counts.perKind[kind] = (this.counts.perKind[kind] ?? 0) + 1;
        this.counts.perMood[kind] = (this.counts.perMood[kind] ?? 0) + 1;
    }

    /** Tests: today's visits by herself */
    get today(): number {
        return this.counts.total;
    }

    private dayLeft(kind: ApproachKind): boolean {
        return (this.counts.perKind[kind] ?? 0) < (PER_KIND_DAILY[kind] ?? Infinity);
    }

    private moodLeft(kind: ApproachKind): boolean {
        return (this.counts.perMood[kind] ?? 0) < (PER_MOOD[kind] ?? Infinity);
    }

    /** A new day clears the daily counts; a new mood clears the counts for it */
    private roll(env: ApproachEnv): void {
        if (this.counts.day !== env.day) {
            this.counts.day = env.day;
            this.counts.total = 0;
            this.counts.perKind = {};
        }
        const mood = env.mood ? `${env.mood.tone}@${env.mood.since}` : "";
        if (this.counts.mood !== mood) {
            this.counts.mood = mood;
            this.counts.perMood = {};
        }
    }
}

// ---------- in a chat ----------

const TAG_WORDS: [RegExp, ApproachKind][] = [
    [/卖萌|眨眼|wink/i, "cute"],
    [/招呼|你好|hello/i, "greet"],
    [/盯/, "stare"],
    [/赌气|哼/, "sulk"],
    [/笑|看看/, "smile"]
];

/**
 * 〔走近：卖萌〕 in her reply: she means to come over once she has finished speaking. The tag's value names the kind
 * (卖萌 / 打招呼 / 笑 / 盯着 / 赌气); a bare 〔走近〕 is a smile. Null when there is no such tag.
 */
export function readApproachTag(text: string): ApproachKind | null {
    const m = /〔\s*走近\s*(?:[:：=]\s*([^〕]*))?〕/.exec(text);
    if (!m) return null;
    const word = (m[1] ?? "").trim();
    if (!word) return "smile";
    for (const [re, kind] of TAG_WORDS) if (re.test(word)) return kind;
    return "smile";
}

/** Her reply without the 〔走近…〕 tag (what is shown and spoken) */
export const stripApproachTag = (text: string): string => text.replace(/〔\s*走近\s*(?:[:：=][^〕]*)?〕/g, "").replace(/[ \t]{2,}/g, " ").trim();

// ---------- between the main process and the pet ----------

/** The main process asks the pet to walk up to you */
export interface ApproachRequest {
    id: number;
    kind: ApproachKind;
    /** On a window's top: she turns to you and shows her face where she is */
    stay: boolean;
    /** Her window now, and the work area of its screen (screen px) */
    bounds: ScreenRect;
    work: ScreenRect;
    /** Her mood's tone as she set it (a pleased one walks back happily) */
    tone: MoodTone | null;
    gesture?: "wave" | "curtsy";
    /** You asked her (the menu): the mouse moving about doesn't send her back */
    asked: boolean;
}

/** Why the main process cuts a visit short: carried off, hidden, or she should go back now */
export type ApproachStop = "leave" | "abort";

export const isApproachKind = (v: unknown): v is ApproachKind => typeof v === "string" && (APPROACH_KINDS as readonly string[]).includes(v);

/** A window rect the pet sent (finite numbers, some size) */
export function isScreenRect(v: unknown): v is ScreenRect {
    if (!isObj(v)) return false;
    const { x, y, width, height } = v;
    return [x, y, width, height].every((n) => typeof n === "number" && Number.isFinite(n)) && (width as number) >= 1 && (height as number) >= 1;
}

/** The kind 「过来一点」 brings when you leave it to her: by her own mood */
export function kindForMood(mood: ApproachMood | null, settings: ApproachSettings, random: () => number = Math.random): ApproachKind {
    if (mood?.tone === "cold" && settings.cross) return mood.strength >= 2 ? "stare" : "sulk";
    if (mood?.tone === "low") return "smile";
    return random() < 0.5 ? "cute" : "smile";
}
