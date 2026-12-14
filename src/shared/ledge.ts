// Sitting on the top edge of another app's window. When she lands on a window she stands there for a moment, then
// sits down on its edge with her legs hanging over the front, and changes how she sits every few minutes. The four
// ways of sitting were drawn by Breeze (2026-12-13) and are written out here as data: where her hips are on the edge,
// which way her thighs, shins and feet point, where her hands rest. The pet's page works them out for whatever model
// she wears (renderer/ledge.ts); the main process decides when she sits and stands (main/ledge.ts).
// No Electron or Babylon imports, so the rules can be unit-tested with plain Node (see tests/ledge.test.ts).

// ---------- the setting ----------

/** What she does on top of a window: as she likes (for now the same as sitting), on its edge, or standing as before */
export type OnWindow = "auto" | "edge" | "stand";
export const ON_WINDOW: readonly OnWindow[] = ["auto", "edge", "stand"];
export const ON_WINDOW_LABELS: Record<OnWindow, string> = { auto: "随她", edge: "坐窗沿", stand: "站着" };

export function normalizeOnWindow(v: unknown): OnWindow {
    return v === "edge" || v === "stand" ? v : "auto";
}

// ---------- the four ways of sitting ----------

/** ① turned to her left, left leg over the right; ② legs together, leaning forward; ③ the same crossed legs, facing you; ④ left foot up on the edge, the knee in her arms */
export type LedgePose = "side" | "lean" | "front" | "knee";
export const LEDGE_POSES: readonly LedgePose[] = ["side", "lean", "front", "knee"];
export const LEDGE_POSE_LABELS: Record<LedgePose, string> = { side: "侧身跷腿", lean: "并腿前倾", front: "正面跷腿", knee: "踩窗沿抱膝" };

export const isLedgePose = (v: unknown): v is LedgePose => typeof v === "string" && (LEDGE_POSES as readonly string[]).includes(v);

export type V3 = readonly [number, number, number];
export type Side = "L" | "R";

/**
 * A point by name plus an offset (units of her scale: her head bone's height / 18). "edge" is the middle of the
 * window's front edge under her (x along the window toward her left, y up from its top, z behind the edge, as you see
 * it: not turned with her); the others are her own joints as posed so far (in her body's frame, before her whole
 * body's turn): hipL, kneeR, ankleL ...
 */
export interface LedgePoint {
    of: "edge" | `${"hip" | "knee" | "ankle" | "toe" | "wrist"}${Side}`;
    add: V3;
}

/**
 * A leg. Directions are in her body's frame (she faces -Z, +X is her left, before her whole body's turn); `model`
 * gives the shin and the foot as you see them instead (the turn taken out when the pose is worked out).
 */
export interface LedgeLeg {
    /** Her thigh's direction, or where her knee is */
    thigh?: V3;
    knee?: LedgePoint;
    /** Her shin's direction, or (with neither thigh nor knee) where her ankle is, the knee toward `pole` */
    shin?: V3;
    ankle?: LedgePoint;
    pole?: V3;
    /** Which way her foot points (ankle to toe) */
    foot?: V3;
    model?: { shin?: V3; foot?: V3 };
    /** How far this shin swings while she sits (degrees; 0 or none: it rests on something) */
    swing?: number;
}

export interface LedgeArm {
    wrist: LedgePoint;
    /** Which way the elbow points */
    pole: V3;
    /** The hand's direction (wrist to middle finger) and where the palm faces */
    along: V3;
    palm: V3;
    /** What `pole`, `along` and `palm` are given in: her body's frame (default) or as you see them */
    frame?: "body" | "model";
    /** How far her fingers curl (0 flat .. 1) */
    curl: number;
    /** Her shoulder up / forward (degrees) */
    raise?: number;
    fwd?: number;
}

/** A turn of her spine or head (degrees): + lean = forward, + side / twist = toward her left */
export interface LedgeTurn {
    lean?: number;
    side?: number;
    twist?: number;
}

export interface LedgeSpec {
    /** Her hip joints: how far behind the window's front edge, and how high above its top */
    hip: { back: number; up: number };
    /** Her whole body turned (degrees, + = toward her left) */
    yaw: number;
    /** 上半身, 上半身1 (models that have one), 上半身2 */
    spine: readonly [LedgeTurn, LedgeTurn, LedgeTurn];
    /** Her head as you see it (degrees; yaw + = toward her left, pitch + = down), how much of it her neck takes, her neck pushed forward */
    head: { yaw: number; pitch: number; roll: number; jut: number; share?: number };
    eyes?: { yaw: number; pitch: number };
    /** Which leg / arm is worked out first (the other may rest on it) */
    order: readonly [Side, Side];
    armOrder: readonly [Side, Side];
    legs: Record<Side, LedgeLeg>;
    arms: Record<Side, LedgeArm>;
    /**
     * What her clothes sit on: how deep the seat under her goes behind the edge, and how far above the window's top
     * it starts: it comes down with her as she sits down (her straps and ribbon are pushed out over the front or
     * behind it on the way, instead of landing on top of it like sticks).
     */
    seat: { depth: number; lead: number };
}

/** The window's top is at her feet when she stands on it; sitting, this is how the four poses sit on it */
export const LEDGE_SPECS: Record<LedgePose, LedgeSpec> = {
    // ① turned toward her left (your right), her left leg over the right; right hand on the edge, left hand on her right thigh
    side: {
        hip: { back: 1.2, up: 0.85 },
        yaw: 45,
        spine: [{ lean: 5, side: -3, twist: -4 }, { lean: 1, twist: -6 }, { lean: -3, side: 2, twist: -8 }],
        head: { yaw: 22, pitch: 8, roll: 4, jut: 3 },
        eyes: { yaw: -10, pitch: -2 },
        order: ["R", "L"],
        armOrder: ["L", "R"],
        legs: {
            R: { thigh: [0.18, -0.08, -1], model: { shin: [-0.44, -0.9, 0.05], foot: [-0.4, -0.82, -0.4] } },
            L: { knee: { of: "kneeR", add: [-0.8, 1.9, 0.37] }, model: { shin: [-0.4, -0.92, 0.03], foot: [-0.38, -0.82, -0.45] }, swing: 4 }
        },
        arms: {
            R: { wrist: { of: "edge", add: [-2.0, 0.8, 0.0] }, frame: "model", pole: [-0.6, 0, 1], along: [-0.4, -0.75, -0.55], palm: [0.1, -0.6, 0.8], curl: 0.35, raise: 5 },
            L: { wrist: { of: "hipR", add: [-0.44, 0.9, -1.5] }, pole: [1, -0.3, 0.3], along: [-0.3, -0.9, -0.3], palm: [0.95, -0.3, 0], curl: 0.35 }
        },
        seat: { depth: 3.2, lead: 5.5 }
    },
    // ② legs together, her left foot crossed in front of the right; both hands on the edge, leaning forward, looking to her right
    lean: {
        hip: { back: 0.8, up: 0.8 },
        yaw: 12,
        spine: [{ lean: 13, twist: -5 }, { lean: 8, twist: -6 }, { lean: 1, twist: -8 }],
        head: { yaw: -27, pitch: 8, roll: -3, jut: 12, share: 0.45 },
        eyes: { yaw: 8, pitch: -2 },
        order: ["R", "L"],
        armOrder: ["L", "R"],
        legs: {
            R: { thigh: [0.078, -0.17, -1], model: { shin: [0.02, -1, 0.06], foot: [-0.12, -0.95, -0.28] }, swing: 3 },
            L: { thigh: [-0.066, -0.17, -1], model: { shin: [-0.25, -0.95, -0.17], foot: [-0.1, -0.93, -0.35] }, swing: 3 }
        },
        arms: {
            R: { wrist: { of: "edge", add: [-2.2, 0.9, 0.0] }, frame: "model", pole: [0.2, 0, 1], along: [-0.3, -0.75, -0.55], palm: [0.1, -0.6, 0.8], curl: 0.35, raise: 0, fwd: 4 },
            L: { wrist: { of: "edge", add: [2.2, 0.9, 0.0] }, frame: "model", pole: [-0.2, 0, 1], along: [0.3, -0.75, -0.55], palm: [-0.1, -0.6, 0.8], curl: 0.35, raise: 6, fwd: 4 }
        },
        seat: { depth: 3.2, lead: 5.5 }
    },
    // ③ the crossed legs of ①, facing you; right hand on the edge, left hand flat on her left thigh
    front: {
        hip: { back: 0.9, up: 0.85 },
        yaw: 0,
        spine: [{ lean: 7, side: -3 }, { lean: 3 }, { lean: -2, side: 2 }],
        head: { yaw: 0, pitch: 5, roll: -4, jut: 3 },
        order: ["R", "L"],
        armOrder: ["L", "R"],
        legs: {
            R: { thigh: [0.27, -0.14, -1], shin: [-0.42, -1, -0.08], foot: [-0.5, -0.8, -0.3] },
            L: { knee: { of: "kneeR", add: [-0.6, 1.65, 0.1] }, shin: [-0.4, -1, -0.28], foot: [-0.48, -0.78, -0.42], swing: 4 }
        },
        arms: {
            R: { wrist: { of: "edge", add: [-2.2, 0.8, 0.0] }, frame: "model", pole: [0.1, 0, 1], along: [-0.4, -0.75, -0.55], palm: [0.1, -0.6, 0.8], curl: 0.35, raise: 4 },
            L: { wrist: { of: "hipL", add: [-0.46, 1.57, -2.46] }, pole: [0.4, -0.3, 1], along: [-0.6, 0.0, -0.8], palm: [0, -1, 0.1], curl: 0.2 }
        },
        seat: { depth: 3.2, lead: 5.5 }
    },
    // ④ her left foot up on the edge, the knee drawn in, both hands on it; her right leg hangs; head tilted to her left
    // (her foot is where you see the edge, in front of it: her hips are at the front of the window like in the other
    // three, so what hangs from them hangs in front of the window in this pose too. With her whole body two units
    // further back, her foot on the window itself, her long ribbon and her straps had to get behind the window's
    // face on the way into the pose, and showed as loose pieces in front of it for a second and more)
    knee: {
        hip: { back: 0.9, up: 0.9 },
        yaw: 0,
        spine: [{ lean: 1, side: 2 }, { lean: 0 }, { lean: -1, side: 2 }],
        head: { yaw: 4, pitch: 6, roll: 13, jut: 3 },
        eyes: { yaw: 0, pitch: -5 },
        order: ["L", "R"],
        armOrder: ["R", "L"],
        legs: {
            L: { ankle: { of: "edge", add: [0.65, 0.35, -2.3] }, pole: [-0.08, 1, -0.25], foot: [0, -0.93, -0.36] },
            R: { thigh: [0.1, -0.2, -1], shin: [0.02, -1, 0.04], foot: [0.04, -0.93, -0.35], swing: 5 }
        },
        arms: {
            R: { wrist: { of: "kneeL", add: [-0.9, 0.27, 0.02] }, pole: [-0.38, -1, 0.1], along: [0.6, 0.25, -0.75], palm: [0.1, -1, 0], curl: 0.5 },
            L: { wrist: { of: "kneeL", add: [0.75, 0.07, 0.27] }, pole: [0.1, -1, 0.1], along: [-0.5, 0.38, -0.78], palm: [-0.1, -1, 0], curl: 0.5 }
        },
        seat: { depth: 3.2, lead: 5.5 }
    }
};

/**
 * Both hands on the edge beside her, holding on (the window under her was flung): what her arms do for a moment on
 * top of whichever way she sits. Her spine and legs stay as they are.
 */
export const LEDGE_GRIP: Record<Side, LedgeArm> = {
    R: { wrist: { of: "edge", add: [-2.3, 0.75, 0.0] }, frame: "model", pole: [-0.5, 0, 1], along: [-0.2, -0.8, -0.55], palm: [0.1, -0.6, 0.8], curl: 0.6, raise: 7 },
    L: { wrist: { of: "edge", add: [2.3, 0.75, 0.0] }, frame: "model", pole: [0.5, 0, 1], along: [0.2, -0.8, -0.55], palm: [-0.1, -0.6, 0.8], curl: 0.6, raise: 7 }
};

/** A direction given as you see it, in her body's frame (her whole body turned `yaw` degrees toward her left) */
export function toBodyFrame(v: V3, yawDeg: number): [number, number, number] {
    const a = (yawDeg * Math.PI) / 180;
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

// ---------- sizes (units of her scale) ----------

/** The seat under her clothes: half its width (her hips), how far its top is under the window's line */
export const SEAT_HALF = 2.4;
export const SEAT_DROP = 0.35;
/**
 * The window's face for her clothes (its front is the window's own): its top under the line, how thick it is. It is
 * as wide as the window, to the next WALL_STEP.
 */
export const WALL_DROP = 0.4;
export const WALL_THICK = 0.3;
export const WALL_STEP = 2;
/**
 * And it reaches this far past each end of the window, where nothing shows of it: what hangs off the window's end
 * stays on the side of the face it hangs on. She may sit with only LEDGE_HALF of the window to either side, and her
 * ribbon reaches out 5 to 6 from her middle: past the end of a window that had got narrower under her, it swung round
 * behind where the face had been, and when the window got wide again it was behind the face, out of sight.
 */
export const WALL_PAST = 6;
/** A seat that comes up under her (she was let go onto the edge) starts this far down */
export const RISE_FROM = 8;
/** The edge she needs to each side of her middle: her hand on it, and a little more */
export const LEDGE_HALF = 3.0;
/**
 * Her own window shows this much to each side of her middle while she sits: straps and a ribbon that hang along her
 * legs when she stands lie out along the window's edge beside her and hang over it there.
 */
export const LEDGE_WIDE = 9;

// ---------- timing ----------

/** She sits down this long after she came to stand still on a window (ms) */
export const SIT_AFTER_MS: readonly [number, number] = [1000, 2000];
/** She sits some other way after this long (minutes) */
export const CHANGE_AFTER_MIN: readonly [number, number] = [3, 6];
/** She could not sit down just now (busy, no room): she looks again after this long (ms) */
export const SIT_RETRY_MS = 3000;
/** Sitting down, getting up, and going from one way of sitting to another (seconds) */
export const SIT_SEC = 1.2;
export const STAND_SEC = 0.9;
export const CHANGE_SEC = 1.0;
/**
 * Sitting down from standing on the window's top goes in two parts. For this share of it (by time) she crouches, her
 * feet staying where they stand; then her legs swing out over the edge while she sits back onto it and turns the way
 * the pose has her. Getting up is the same backwards: feet up onto the edge, then she straightens.
 */
export const CROUCH_SHARE = 0.42;
/** Picked up, or the window gone from under her: her legs let go this fast (seconds) */
export const DROP_SEC = 0.25;
/**
 * Let go while her legs still hang in front of a window (picked up from its edge and not lifted clear of it): she
 * drops back onto the edge and is sitting again this fast (seconds). A top edge this little above her seat (px)
 * still catches her: moved along the window by hand, she is rarely let go at exactly the height she sat at.
 */
export const CATCH_SEC = 0.4;
export const CATCH_SLACK_PX = 14;
/**
 * She sits again the way she sat when she was picked up. Her clothes hang loose at that moment, in front of the
 * window: its face is there for them from the moment she is let go (they stay in front of it, as she does), and their
 * seat comes up under her from below over this long (seconds, from when she was let go; see caughtSeatLift).
 * Tried on 弗洛洛 2026-12-13, each over four ways of sitting and four ways of carrying her: with nothing there until
 * she is down and seat and face coming up together afterwards, her long ribbon and her straps hang through the face
 * and show as loose pieces (or not at all) for a second and more, however far back on the window she sits; a face
 * that starts in front of the window and goes back with her hips, or one that stays with her while she is carried,
 * cuts the ribbon; a round rail along the top of the face does no better than the face alone.
 * What is left (2 of 16 such catches, both carried sideways and let go at once): the face appears while a strap or
 * the end of her ribbon is still swinging behind it. Her five straps are tied to each other all the way down; one
 * that ends up behind the face is not drawn under the window's top (ledgeCloth.ts draws a chain on one side of the
 * face all the way down, so nothing shows as a loose piece), and the straps tied to it hang pulled its way. A ribbon
 * caught with its end behind the face is drawn whole, its end gathered against the face. Either lasts until she next
 * gets up or is picked up.
 */
export const CATCH_RISE_SEC = 2;
/**
 * The page may take this long to start sitting her down, or to have her on her feet, before the main process stops
 * waiting (ms). Generous: her page counts its own time in steps of at most 1/20 s a frame, so on a Mac too busy to
 * draw 20 frames a second getting up takes longer than its 0.9 s plus her turn back.
 */
export const LEDGE_ANSWER_MS = 8000;

const between = (r: () => number, [a, b]: readonly [number, number]): number => a + (b - a) * r();
export const sitDelay = (random: () => number = Math.random): number => between(random, SIT_AFTER_MS);
export const changeDelay = (random: () => number = Math.random): number => between(random, CHANGE_AFTER_MIN) * 60_000;

/** The next way to sit: any of them, not the one she sits in now */
export function nextPose(last: LedgePose | null, random: () => number = Math.random, among: readonly LedgePose[] = LEDGE_POSES): LedgePose {
    const choice = among.length > 1 ? among.filter((p) => p !== last) : among;
    return choice[Math.min(choice.length - 1, Math.floor(random() * choice.length))] ?? "front";
}

// ---------- does she fit there ----------

export interface LedgeRoom {
    /** The window's top edge: its left and right ends and its height on the screen (px) */
    left: number;
    right: number;
    top: number;
    /** Her middle (px) */
    mid: number;
    /** The edge she needs to each side of her middle, and how far her legs hang below it (px) */
    half: number;
    legs: number;
    /** The bottom of the screen she may use (above the Dock) */
    ground: number;
}

export type LedgeFit =
    /** She can sit where she is, or after moving her middle by `shift` px along the edge */
    | { ok: true; shift: number }
    | { ok: false; why: "narrow" | "low" };

/**
 * Can she sit on this window's edge? It has to be wide enough for her hips and the hand beside them, and high enough
 * above the bottom of the screen for her legs to hang. Near a corner she can sit after moving along a little.
 */
export function ledgeFit(r: LedgeRoom): LedgeFit {
    if (r.right - r.left < 2 * r.half) return { ok: false, why: "narrow" };
    if (r.top + r.legs > r.ground) return { ok: false, why: "low" };
    const mid = Math.min(Math.max(r.mid, r.left + r.half), r.right - r.half);
    return { ok: true, shift: mid - r.mid };
}

/** She sits down where she stands when that is this close to where she fits (px); further, she is slid along the edge as she goes down */
export const SHIFT_NEAR_PX = 3;

// ---------- the window moves under her ----------

/** The window moving this fast sideways (her own heights a second) leans her as far as she goes */
export const RIDE_FULL_SPEED = 1.6;
/** …and this is how far (degrees) */
export const RIDE_LEAN_DEG = 7;
/**
 * Sitting on a window, the window's movement reaches the physics this smoothed (seconds; see FOLLOW_SMOOTHING in her
 * page's motion.ts: model and camera move together, so she stays exactly where she is on screen). Shaken to and fro as
 * hard as a hand can, the window used to throw her ribbon, straps and skirt up over its edge, and they came down
 * behind it, out of sight, cut off along its line; smoothed like this they sway and settle where they hung.
 */
export const RIDE_FELT_SEC = 0.6;
/**
 * Going this fast (her own heights a second), whichever way, it was flung: she grabs the edge. Shaken left and right
 * counts as much as thrown one way: what is measured is how fast the window goes, not how far it gets.
 */
export const FLING_SPEED = 2.6;
/** She holds on for this long after the last fling (s), and looks startled for this long */
export const GRIP_HOLD_SEC = 1.1;
export const STARTLED_SEC = 0.9;
/**
 * The window's movement is taken over this long (s): which way it goes, for her lean, and how fast, for a fling.
 * What her page sees is her own window slid after the other app's, a burst of speed for each look at that window
 * (many a second while it moves, a few a second before it is seen to move): taken over a few looks' length, a steady
 * drag reads as the speed it has, and one short hop of the window does not read as a fling.
 */
export const RIDE_SMOOTH_SEC = 0.25;
export const FLING_SMOOTH_SEC = 0.25;
/**
 * The window is being carried somewhere with her on it once it has gone at least this fast (her own heights a second)
 * for this long (s) without being flung; that drag is over once it has been slower for CARRIED_END_SEC. Told once a
 * drag (she may say something about the ride: shared/perchTalk.ts).
 */
export const CARRIED_SPEED = 0.12;
export const CARRIED_AFTER_SEC = 0.8;
export const CARRIED_END_SEC = 0.6;

/**
 * Riding a window that moves: fed its speed every frame (her own heights a second, + = toward the right of the screen
 * / up), gives how far she leans against the movement (-1..1, + = toward the right of the screen) and whether she is
 * holding on to the edge.
 */
export class LedgeRide {
    private lean = 0;
    private leanV = 0;
    private gripLeft = 0;
    private startledLeft = 0;
    /** Which way the window goes (sideways), and how fast it goes whichever way, both taken over a moment */
    private drift = 0;
    private pace = 0;
    /** This drag: how long the window has been going, how long it has been still since, and whether it was told (or flung) */
    private goingFor = 0;
    private stillFor = 0;
    private told = false;

    /** `flung` and `carried` are true for the one frame it becomes so */
    feed(dt: number, vx: number, vy: number): { lean: number; grip: boolean; startled: boolean; flung: boolean; carried: boolean; pace: number } {
        this.drift += (vx - this.drift) * (1 - Math.exp(-dt / RIDE_SMOOTH_SEC));
        this.pace += (Math.hypot(vx, vy) - this.pace) * (1 - Math.exp(-dt / FLING_SMOOTH_SEC));
        const fast = this.pace > FLING_SPEED;
        const flung = fast && this.gripLeft <= 0;
        if (this.pace > CARRIED_SPEED) {
            this.goingFor += dt;
            this.stillFor = 0;
        } else if ((this.stillFor += dt) >= CARRIED_END_SEC) {
            this.goingFor = 0;
            this.told = false;
        }
        // flung, it is not a ride: that drag has had its fright
        if (fast) this.told = true;
        const carried = !this.told && this.goingFor >= CARRIED_AFTER_SEC;
        if (carried) this.told = true;
        if (fast) {
            if (this.gripLeft <= 0) this.startledLeft = STARTLED_SEC;
            this.gripLeft = GRIP_HOLD_SEC;
        } else this.gripLeft = Math.max(0, this.gripLeft - dt);
        this.startledLeft = Math.max(0, this.startledLeft - dt);
        // her body lags behind the window: carried to the right, she leans to the left; a soft spring so she sways back
        // (stepped a 60th of a second at a time: over a long frame in one step it swung ever wider, until it was not a
        // number at all, and a lean that is not a number kept her clothes from ever coming to rest)
        const want = Math.max(-1, Math.min(1, -this.drift / RIDE_FULL_SPEED));
        const omega = 9;
        const steps = Math.min(30, Math.max(1, Math.ceil(dt * 60)));
        const h = dt / steps;
        for (let i = 0; i < steps; i++) {
            this.leanV += (omega * omega * (want - this.lean) - 2 * 0.55 * omega * this.leanV) * h;
            this.lean += this.leanV * h;
        }
        if (!Number.isFinite(this.lean) || !Number.isFinite(this.leanV)) this.lean = this.leanV = 0;
        if (Math.abs(this.lean) < 1e-4 && Math.abs(this.leanV) < 1e-3 && Math.abs(want) < 1e-4) {
            this.lean = 0;
            this.leanV = 0;
        }
        return { lean: Math.max(-1.3, Math.min(1.3, this.lean)), grip: this.gripLeft > 0, startled: this.startledLeft > 0, flung, carried, pace: this.pace };
    }

    reset(): void {
        this.lean = this.leanV = this.gripLeft = this.startledLeft = 0;
        this.drift = this.pace = 0;
        this.goingFor = this.stillFor = 0;
        this.told = false;
    }
}

// ---------- the seat under her clothes ----------

/**
 * How far above where they belong the seat and the window's face are while she sits down (her scale units): they
 * come down with her. `k` is how far she has sat down (0 standing .. 1 seated).
 */
export function seatLift(seat: LedgeSpec["seat"], k: number): number {
    return seat.lead * (1 - Math.min(1, Math.max(0, k)));
}

/**
 * Let go onto the edge: how far under its place her clothes' seat is, `since` seconds after she was let go (her
 * scale units, negative = below). Quick through the empty space under her and slow where it gathers her clothes up:
 * brought up fast all the way, it throws her straps about.
 */
export function caughtSeatLift(since: number): number {
    const left = 1 - Math.min(1, Math.max(0, since) / CATCH_RISE_SEC);
    return left > 0 ? -(left * left * left) * RISE_FROM : 0;
}

// ---------- what she may do while she sits ----------

/** Told to the main process once her model is loaded: can she sit at all, and how much room that takes (scene units) */
export interface LedgeInfo {
    ok: boolean;
    /** Room below the window's line while she gets down or up, or is picked up from there (her legs straight under her) */
    hang: number;
    /** How far her legs hang below the line while she sits */
    legs: number;
    /** The edge she needs to each side of her middle */
    half: number;
    /** The picture she needs to each side of her middle while she sits (what hangs from her hips lies out beside her) */
    wide: number;
}

export type LedgePhase = "off" | "sitting" | "seated" | "rising";

/** What the page reports: where she is in sitting down / getting up, and how she sits */
export interface LedgeReport {
    phase: LedgePhase;
    pose: LedgePose | null;
    /** The request this answers (0: on her own, e.g. picked up) */
    id: number;
    /** She could not (carried, the input bar is open, no room in her window yet) */
    refused?: string;
}

/** What her page tells of the window moving under her while she sits: it was flung (she holds on), it is being carried somewhere */
export type LedgeRideEvent = "fling" | "carried";

/**
 * Sitting, she was asked for a motion she cannot do there: one that needs her on her feet ("stand": a standing gesture
 * picked from the menu), or one that needs the bottom of the screen ("ground": a dance; her stage is only there)
 */
export type LedgeNeed = "stand" | "ground";

/** The window she sits on, as her page needs it: its top edge's ends from her middle and how tall it is (px) */
export interface LedgeSpan {
    left: number;
    right: number;
    height: number;
}

// ---------- when she sits down, sits some other way, and gets up ----------

/** Where the main process has her: asked to sit down (her page has not answered yet), on her way down, seated, asked to get up */
export type LedgeState = "off" | "asked" | "sitting" | "seated" | "rising";

/** What the main process sees, each time it looks */
export interface LedgeEnv {
    mode: OnWindow;
    /** Her model can sit, and her window has been measured (it can be given room under her feet) */
    able: boolean;
    /** Shown and on her own: not hidden, carried, falling or walking */
    free: boolean;
    /** Walking up to you, which she does from where she is: she neither sits down nor changes how she sits meanwhile */
    visiting: boolean;
    /** The window she is on; null on the bottom of the screen, in the air, or left where you put her (松手后落下 off) */
    on: { id: number; room: LedgeRoom } | null;
}

export type LedgeCommand =
    /** Sit down this way, after moving `shift` px along the edge (to where she fits) */
    | { do: "sit"; pose: LedgePose; shift: number }
    | { do: "pose"; pose: LedgePose }
    | { do: "stand"; why: "setting" | "nowhere" | "narrow" | "low" }
    /** Her page never answered: everything off, start over */
    | { do: "reset" };

/**
 * Decides when she sits down on the window she stands on, sits some other way, and gets up: looked at a few times a
 * second (`tick`), told what her page reports (`report`). Timers and windows are the main process's (main/ledge.ts).
 */
export class LedgeMind {
    state: LedgeState = "off";
    pose: LedgePose | null = null;
    /** Why she is not sitting on the window she stands on ("" when she is, or nothing is in the way) */
    why = "";
    private sig = "";
    private sitAt = 0;
    private retryAt = 0;
    private holdUntil = 0;
    private changeAt = 0;
    private since = 0;
    private readonly random: () => number;

    constructor(random: () => number = Math.random) {
        this.random = random;
    }

    /** Sitting down or seated: she needs her edge */
    get down(): boolean {
        return this.state === "sitting" || this.state === "seated";
    }

    /** Between standing and sitting: nothing else should start on her */
    get busy(): boolean {
        return this.state === "asked" || this.state === "sitting" || this.state === "rising";
    }

    tick(now: number, env: LedgeEnv): LedgeCommand | null {
        if (this.state === "off") {
            const on = env.able && env.free && !env.visiting && env.mode !== "stand" ? env.on : null;
            if (!on) {
                this.sig = "";
                this.why = "";
                return null;
            }
            const r = on.room;
            const sig = [on.id, r.left, r.right, r.top, r.mid].map((v) => Math.round(v)).join(":");
            if (sig !== this.sig) {
                // she just got here, or it moves under her: she sits once all has been still for a moment
                this.sig = sig;
                this.sitAt = now + sitDelay(this.random);
                return null;
            }
            if (now < this.sitAt || now < this.retryAt || now < this.holdUntil) return null;
            const fit = ledgeFit(r);
            if (!fit.ok) {
                this.why = fit.why;
                return null;
            }
            this.why = "";
            this.pose = nextPose(this.pose, this.random);
            this.state = "asked";
            this.since = now;
            return { do: "sit", pose: this.pose, shift: fit.shift };
        }
        if (this.state === "asked" || this.state === "rising") {
            if (now - this.since < LEDGE_ANSWER_MS) return null;
            this.off(now, true);
            return { do: "reset" };
        }
        // on her way down, or seated. Carried off, falling, hidden: her page lets go of the pose by itself and says so
        if (!env.free) return null;
        if (env.mode === "stand") return this.stand(now, "setting");
        if (!env.on) return this.stand(now, "nowhere");
        const fit = ledgeFit(env.on.room);
        if (!fit.ok) return this.stand(now, fit.why);
        if (this.state === "seated" && !env.visiting && now >= this.changeAt) {
            this.changeAt = now + changeDelay(this.random);
            this.pose = nextPose(this.pose, this.random);
            return { do: "pose", pose: this.pose };
        }
        return null;
    }

    /** What her page says about where she is */
    report(r: LedgeReport, now: number): void {
        if (r.phase === "off") return this.off(now, !!r.refused);
        // asked to get up: an older "seated" still on its way does not undo that
        if (this.state === "rising" && r.phase !== "rising") return;
        if (r.phase === "seated" && this.state !== "seated") this.changeAt = now + changeDelay(this.random);
        if (this.state !== r.phase) this.since = now;
        this.state = r.phase;
        if (r.pose) this.pose = r.pose;
    }

    /** She sits down now, this way (a test, as if she had decided to): the command to carry out */
    ask(now: number, shift: number, pose?: LedgePose): LedgeCommand {
        this.pose = pose ?? nextPose(this.pose, this.random);
        this.state = "asked";
        this.since = now;
        this.why = "";
        return { do: "sit", pose: this.pose, shift };
    }

    /** She was told to get up (for a walk, a motion on her feet): waiting for her page to say she is */
    standing(now: number): void {
        if (this.state === "off" || this.state === "rising") return;
        this.state = "rising";
        this.since = now;
    }

    /** She does not sit down (again) before this long has passed (ms) */
    hold(now: number, ms: number): void {
        this.holdUntil = Math.max(this.holdUntil, now + ms);
    }

    /** Her page started again, or she wears another model: nothing is left of where she was */
    forget(): void {
        this.state = "off";
        this.sig = "";
        this.why = "";
    }

    private stand(now: number, why: "setting" | "nowhere" | "narrow" | "low"): LedgeCommand {
        this.state = "rising";
        this.since = now;
        return { do: "stand", why };
    }

    private off(now: number, refused: boolean): void {
        this.state = "off";
        this.sig = "";
        if (refused) this.retryAt = now + SIT_RETRY_MS;
    }
}
