// Sitting on the top edge of another app's window. When she lands on a window she stands there for a moment, then
// sits down on its edge with her legs hanging over the front, and changes how she sits every few minutes. Left alone
// there for a while she climbs up onto the window's top and kneels, squats or sits there, all of her on the window
// and nothing in front of it, and later sits back on the edge. The ways of sitting were drawn by Breeze (2026-12-13)
// and are written out here as data: where her hips are, which way her thighs, shins and feet point, where her hands
// rest. The pet's page works them out for whatever model she wears (renderer/ledge.ts); the main process decides
// when she sits and stands (main/ledge.ts).
// No Electron or Babylon imports, so the rules can be unit-tested with plain Node (see tests/ledge.test.ts).

// ---------- the setting ----------

/**
 * What she does on top of a window: as she likes (on its edge, and up onto its top when she has been left alone
 * there for a while), always on its edge, always on its top, or standing as before
 */
export type OnWindow = "auto" | "edge" | "top" | "stand";
export const ON_WINDOW: readonly OnWindow[] = ["auto", "edge", "top", "stand"];
export const ON_WINDOW_LABELS: Record<OnWindow, string> = { auto: "随她", edge: "坐窗沿", top: "在顶上", stand: "站着" };

export function normalizeOnWindow(v: unknown): OnWindow {
    return v === "edge" || v === "top" || v === "stand" ? v : "auto";
}

/**
 * The bottom of the screen she stands on, taken as a window to sit on (in the place of a window's id): the line her
 * feet are on (the top of the Dock, or the bottom of the screen) is its top edge, the screen's width its length. On
 * its edge her legs hang down in front of the Dock, or off the screen: nothing under that line keeps her from sitting
 * there (its room's `ground` is Infinity).
 */
export const GROUND_ID = -2;
export const isGroundId = (id: number): boolean => id === GROUND_ID;

/**
 * What she does at the bottom of the screen, where she stands: now and then she sits down there as she likes (on its
 * edge, her legs down in front of the Dock or off the screen, and after a while on the floor, all of her above the
 * line), always on its edge, always on the floor, or she only stands there, as before. The same four as on a window.
 */
export type OnGround = OnWindow;
export const ON_GROUND: readonly OnGround[] = ON_WINDOW;
export const ON_GROUND_LABELS: Record<OnGround, string> = { auto: "随她", edge: "坐边上", top: "在地上", stand: "站着" };
export const normalizeOnGround: (v: unknown) => OnGround = normalizeOnWindow;

/** Under the bottom of the screen at least this much (px) is the Dock's; less: the Dock is hidden, or at a side */
export const DOCK_MIN_PX = 8;
/**
 * She sits at the bottom of the screen (or is on her way down or up), and under that line is the Dock (`dock` px of
 * it): her window goes above the Dock meanwhile, so her legs hang in front of it and not behind it. With no Dock
 * under her (hidden, or at a side of the screen) her legs go off the screen, and her window keeps its level: the Dock
 * coming up then covers her, as it covers her standing there.
 */
export const overDock = (seatedOnGround: boolean, dock: number): boolean => seatedOnGround && dock >= DOCK_MIN_PX;

// ---------- the ways of sitting ----------

/**
 * On the edge, her legs hanging over the front: ① turned to her left, left leg over the right; ② legs together,
 * leaning forward; ③ the same crossed legs, facing you; ④ left foot up on the edge, the knee in her arms
 */
export type EdgePose = "side" | "lean" | "front" | "knee";
/**
 * On top of the window, all of her on it: ① kneeling, sitting on her heels, turned to her right, hands on her
 * thighs; ② sitting between her feet (鸭子坐), facing you, arms straight, hands on her shins; ③ squatting on her
 * toes, knees together, arms straight down in front of them; ④ sitting sideways, knees drawn up, her face to you
 */
export type TopPose = "kneel" | "duck" | "squat" | "profile";
/**
 * Only on her lycoris wand (shared/wand.ts), and only while she is happy: sitting as in ①, the hand on her far side up
 * at her hair, her eyes shut in a smile (Breeze 2026-12-16: the rest of the time she sits the four ways, her hands
 * where they rest in those)
 */
export type WandPose = "charm";
export type LedgePose = EdgePose | TopPose | WandPose;
export const EDGE_POSES: readonly EdgePose[] = ["side", "lean", "front", "knee"];
export const TOP_POSES: readonly TopPose[] = ["kneel", "duck", "squat", "profile"];
export const WAND_POSES: readonly WandPose[] = ["charm"];
export const LEDGE_POSES: readonly LedgePose[] = [...EDGE_POSES, ...TOP_POSES, ...WAND_POSES];
export const LEDGE_POSE_LABELS: Record<LedgePose, string> = {
    side: "侧身跷腿",
    lean: "并腿前倾",
    front: "正面跷腿",
    knee: "踩窗沿抱膝",
    kneel: "正座",
    duck: "鸭子坐",
    squat: "踮脚蹲",
    profile: "侧身屈膝坐",
    charm: "撩发侧坐"
};

export const isLedgePose = (v: unknown): v is LedgePose => typeof v === "string" && (LEDGE_POSES as readonly string[]).includes(v);
export const isEdgePose = (v: unknown): v is EdgePose => typeof v === "string" && (EDGE_POSES as readonly string[]).includes(v);

/** Where on the window a way of sitting is: on its edge, or on its top */
export type LedgePlace = "edge" | "top";
export const placeOf = (pose: LedgePose): LedgePlace => ((TOP_POSES as readonly string[]).includes(pose) ? "top" : "edge");
export const posesAt = (place: LedgePlace): readonly LedgePose[] => (place === "top" ? TOP_POSES : EDGE_POSES);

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
    /** Her fingers fanned apart (radians at the knuckles of the outer ones; none: together) */
    spread?: number;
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
    /**
     * Her hip joints: how far behind the window's front edge, and how high above its top; `x`: moved along the
     * window toward her left from where she stood (a pose that lies out to one side stays in the middle of her picture)
     */
    hip: { back: number; up: number; x?: number };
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
    /** The window's top she needs to each side of her middle (none: LEDGE_HALF) */
    half?: number;
    /**
     * What her clothes sit on: how deep the seat under her goes behind the edge, and how far above the window's top
     * it starts: it comes down with her as she sits down (her straps and ribbon are pushed out over the front or
     * behind it on the way, instead of landing on top of it like sticks).
     * None on top of the window: nothing of her is drawn below its line there, so what hangs from her falls through
     * the top out of sight (see TOP_TUCK for the pieces that would cross her legs on the way).
     */
    seat?: { depth: number; lead: number };
    /** Her face while she sits this way, over her own (one of the faces in shared/emotionFaces.ts) */
    face?: "眯眼笑";
}

/** The window's top is at her feet when she stands on it; sitting, this is how the poses sit on it */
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
    },
    // On her wand, while she is happy (WandPose): ① turned a little less, her right hand on the edge beside her, the
    // left up at her hair (her fingers in it behind her ear), her head tilted toward it, eyes shut in a smile (her face:
    // renderer/ledge.ts). As drawn in the picture Breeze chose (法杖版-样子图, 2026-12-16)
    charm: {
        hip: { back: 1.2, up: 0.85 },
        yaw: 38,
        spine: [{ lean: 2, side: -4, twist: -4 }, { lean: -3, twist: -6 }, { lean: -6, side: 4, twist: -8 }],
        head: { yaw: 14, pitch: 7, roll: 12, jut: 2 },
        eyes: { yaw: -8, pitch: -4 },
        order: ["R", "L"],
        armOrder: ["L", "R"],
        legs: {
            R: { thigh: [0.18, -0.12, -1], model: { shin: [-0.44, -0.9, 0.05], foot: [-0.36, -0.88, -0.3] } },
            L: { knee: { of: "kneeR", add: [-0.8, 1.9, 0.37] }, model: { shin: [-0.36, -0.93, -0.05], foot: [-0.3, -0.93, -0.2] }, swing: 4 }
        },
        arms: {
            R: { wrist: { of: "edge", add: [-2.1, 0.8, 0.0] }, frame: "model", pole: [-0.6, 0, 1], along: [-0.4, -0.75, -0.3], palm: [0.1, -0.6, 0.8], curl: 0.35, raise: 5 },
            L: { wrist: { of: "hipL", add: [0.1, 5.9, -0.1] }, pole: [1, -0.3, 0.3], along: [-0.05, 0.9, 0.35], palm: [-1, 0, 0.1], curl: 0.3, raise: 6 }
        },
        seat: { depth: 3.2, lead: 5.5 },
        face: "眯眼笑"
    },

    // On top of the window (looked at level, as she is in her own window: every knee, toe and heel that touches the
    // top is on its line; the page tips the whole pose back by the little the camera looks down on that line).
    // ① kneeling, sitting on her heels, turned toward her right (your left); chest out, head bowed, hands on her thighs
    kneel: {
        hip: { back: 3.9, up: 2.45 },
        yaw: -34,
        spine: [{ lean: 20, twist: 3, side: -2 }, { lean: 0, twist: 3, side: -2 }, { lean: -6, twist: 3, side: -2 }],
        head: { yaw: -24, pitch: 20, roll: -5, jut: 0 },
        eyes: { yaw: 0, pitch: -8 },
        order: ["R", "L"],
        armOrder: ["L", "R"],
        legs: {
            L: { thigh: [-0.045, -0.43, -0.92], shin: [0, 0, 1], foot: [0.05, -0.12, 1] },
            R: { thigh: [0.045, -0.43, -0.92], shin: [0, 0, 1], foot: [-0.05, -0.12, 1] }
        },
        arms: {
            L: { wrist: { of: "kneeL", add: [0, 2.28, 2.6] }, pole: [1, 0, 0.6], along: [0, -0.42, -0.9], palm: [0, -0.9, 0.42], curl: 0.18, fwd: 4, raise: 5 },
            R: { wrist: { of: "kneeR", add: [0, 2.135, 2.28] }, pole: [-1, 0, 0.6], along: [0, -0.42, -0.9], palm: [0, -0.9, 0.42], curl: 0.18, fwd: 0, raise: 5 }
        },
        half: 3.7
    },
    // ② sitting between her feet, knees together in front and her shins out to the sides, facing you; arms straight,
    // hands on her shins, chest out, her left shoulder up, head tilted to her left
    duck: {
        hip: { back: 4.9, up: 1.35 },
        yaw: 0,
        spine: [{ lean: 12, side: -3 }, { lean: 2, side: 1 }, { lean: -8, side: 2 }],
        head: { yaw: 7, pitch: 6, roll: 17, jut: 0 },
        eyes: { yaw: -7, pitch: -8 },
        order: ["R", "L"],
        armOrder: ["L", "R"],
        legs: {
            L: { thigh: [-0.055, -0.19, -1], shin: [0.44, -0.01, 0.9], foot: [0.85, -0.12, 0.5] },
            R: { thigh: [0.055, -0.19, -1], shin: [-0.44, -0.01, 0.9], foot: [-0.85, -0.12, 0.5] }
        },
        arms: {
            L: { wrist: { of: "kneeL", add: [1.3, 1.55, 2.25] }, pole: [1, 0, 0.8], along: [0.5, -0.8, -0.3], palm: [-0.7, -0.6, 0.2], curl: 0.25, spread: 0.15, raise: 13, fwd: 6 },
            R: { wrist: { of: "kneeR", add: [-1.3, 1.55, 2.25] }, pole: [-1, 0, 0.8], along: [-0.5, -0.8, -0.3], palm: [0.7, -0.6, 0.2], curl: 0.25, spread: 0.15, raise: 7, fwd: 6 }
        },
        half: 4.7
    },
    // ③ squatting on her toes, turned toward her right, knees together and her heels apart (toes in); arms straight
    // down over her knees, one hand in front of the other, shoulders up, head tilted to her left, looking at you
    squat: {
        hip: { back: 2.05, up: 3.85 },
        yaw: -30,
        spine: [{ lean: 36, twist: 4, side: -1 }, { lean: 20, twist: 4, side: -1 }, { lean: 13, twist: 4, side: -1 }],
        head: { yaw: 4, pitch: 9, roll: 13, jut: 0 },
        eyes: { yaw: -4, pitch: -4 },
        order: ["R", "L"],
        armOrder: ["L", "R"],
        legs: {
            L: { thigh: [-0.056, 0.11, -0.99], shin: [0.143, -0.494, 0.86], foot: [-0.35, -0.85, -0.38] },
            R: { thigh: [0.056, 0.11, -0.99], shin: [-0.143, -0.494, 0.86], foot: [0.35, -0.85, -0.38] }
        },
        arms: {
            L: { wrist: { of: "kneeR", add: [1.365, -0.94, -1.32] }, frame: "model", pole: [1.02, 0.3, -0.24], along: [-0.45, -0.88, -0.1], palm: [0.5, 0, 0.866], curl: 0.16, spread: 0.1, fwd: 10, raise: 12 },
            R: { wrist: { of: "kneeR", add: [0.186, -1.354, -1.464] }, frame: "model", pole: [-0.72, 0.3, 0.76], along: [0.3, -0.9, -0.15], palm: [0.5, 0, 0.866], curl: 0.16, spread: 0.1, fwd: 10, raise: 12 }
        },
        half: 3.9
    },
    // ④ sitting sideways, facing your left, knees drawn up and both hands low on her shins; her back rounded, her
    // head laid toward her knees and turned to you. She sits to one side of where she stood, so her feet stay in
    // her picture.
    profile: {
        hip: { back: 2.53, up: 0.95, x: 5 },
        yaw: -80,
        spine: [{ lean: 9, twist: 10 }, { lean: 27, twist: 10 }, { lean: 38, twist: 10 }],
        head: { yaw: -10, pitch: 8, roll: -40, jut: 6 },
        eyes: { yaw: 8, pitch: -4 },
        order: ["R", "L"],
        armOrder: ["L", "R"],
        legs: {
            L: { thigh: [-0.05, 0.575, -0.82], shin: [0, -0.548, -0.836], foot: [0, 0.3, -0.95] },
            R: { thigh: [0.05, 0.56, -0.83], shin: [0, -0.533, -0.846], foot: [0, 0.3, -0.95] }
        },
        arms: {
            L: { wrist: { of: "kneeL", add: [0.15, -1.32, -3.08] }, pole: [0.6, -1, 0], along: [0, -0.548, -0.836], palm: [0, -0.836, 0.548], curl: 0.25, spread: 0.15, fwd: 20 },
            R: { wrist: { of: "kneeL", add: [-0.3, -0.96, -2.6] }, pole: [-0.6, -1, 0], along: [0.41, -0.5, -0.76], palm: [-0.1, -0.84, 0.53], curl: 0.3, fwd: 20 }
        },
        half: 8
    }
};

/**
 * On top of the window, what hangs from her waist is put away while she sits: nothing of her is drawn below the
 * window's line, and a long piece left to the cloth simulation lies across her thighs or stands out over them like a
 * board (seen on 弗洛洛 2026-12-13). Each chain of bones whose names match `bones` (a regular expression) is taken
 * from the simulation and pointed along `dir` (as you see her: +X her left, +Y up, +Z away from you), straight from
 * its root; it goes there as she sits down and comes back as she gets up, and then hangs by itself again.
 * These are the names in 弗洛洛's official model: her long front ribbon goes down through her lap, out of sight under
 * the line, and the five thin straps at her right hip go behind her (hanging down they show between her feet when
 * she squats). On a model without bones of these names nothing is put away, and what hangs is cut at the line.
 */
export interface LedgeTuck {
    bones: string;
    dir: V3;
}
export const TOP_TUCK: readonly LedgeTuck[] = [
    { bones: "^左DressC_", dir: [0.2, -1, 0.3] },
    { bones: "^Belt_[A-E]_", dir: [0.1, -0.2, 1] }
];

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
/**
 * Standing still at the bottom of the screen this long (minutes), she sits down there. Not at once as on a window
 * (there she was put, or landed, to sit): here is where she stands most of the time, walks about and dances. A walk
 * (a stroll comes every few minutes) gets her on her feet, and she stands a while again before she sits.
 */
export const GROUND_SIT_AFTER_MIN: readonly [number, number] = [1, 2];
/** She sits some other way after this long (minutes) */
export const CHANGE_AFTER_MIN: readonly [number, number] = [3, 6];
/** 随她: left alone on the edge this long (minutes: nobody talked to her, touched her or carried her), she climbs up onto the window's top */
export const TOP_AFTER_MIN: readonly [number, number] = [15, 20];
/** …and sits back on its edge after this long there (minutes). Told to stay on top (在顶上), she sits some other way there after this long */
export const TOP_STAY_MIN: readonly [number, number] = [6, 10];
/**
 * Between the edge and the top, and between two ways of sitting on top, she does not go straight from one to the
 * other (her legs would pass through the window): she gets up, and sits down again after this long on her feet (ms)
 */
export const RESIT_AFTER_MS = 600;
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
export const groundDelay = (random: () => number = Math.random): number => between(random, GROUND_SIT_AFTER_MIN) * 60_000;
export const changeDelay = (random: () => number = Math.random): number => between(random, CHANGE_AFTER_MIN) * 60_000;
export const topDelay = (random: () => number = Math.random): number => between(random, TOP_AFTER_MIN) * 60_000;
export const topStay = (random: () => number = Math.random): number => between(random, TOP_STAY_MIN) * 60_000;

/** The next way to sit: any of them (on the edge, unless told otherwise), not the one she sits in now */
export function nextPose(last: LedgePose | null, random: () => number = Math.random, among: readonly LedgePose[] = EDGE_POSES): LedgePose {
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
    /** Ways of sitting that need more or less of the window's top to each side than `half` (px) */
    halves?: Partial<Record<LedgePose, number>>;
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

/**
 * …sitting this way. On top of the window she needs the same height above the bottom of the screen as on its edge,
 * though her legs do not hang there: her own window is the same for both (she is looked at from the same height, and
 * it does not change size between the two).
 */
export function fitFor(r: LedgeRoom, pose: LedgePose): LedgeFit {
    const half = r.halves?.[pose];
    return ledgeFit(half === undefined ? r : { ...r, half });
}

/** The ways she could sit at that place on this window, each with how far she moves along it first; or why none */
export function waysToSit(place: LedgePlace, r: LedgeRoom): { ways: { pose: LedgePose; shift: number }[]; why: "" | "narrow" | "low" } {
    const ways: { pose: LedgePose; shift: number }[] = [];
    let why: "" | "narrow" | "low" = "";
    for (const pose of posesAt(place)) {
        const fit = fitFor(r, pose);
        if (fit.ok) ways.push({ pose, shift: fit.shift });
        else why ||= fit.why;
    }
    return { ways, why: ways.length ? "" : why };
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
export function seatLift(seat: NonNullable<LedgeSpec["seat"]>, k: number): number {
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
    /** …and on top of a window too */
    top: boolean;
    /** Room below the window's line while she gets down or up, or is picked up from there (her legs straight under her) */
    hang: number;
    /** How far her legs hang below the line while she sits */
    legs: number;
    /** The edge she needs to each side of her middle */
    half: number;
    /** The picture she needs to each side of her middle while she sits (what hangs from her hips lies out beside her) */
    wide: number;
    /**
     * On her lycoris wand (shared/wand.ts): how high its top is over her feet, what her picture needs while she is on
     * it (room over her standing height and to each side of her middle), and how far its flowers reach to their side
     * of her (scene units; none: she can't sit on it)
     */
    rod?: { line: number; up: number; half: number; reach: number };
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
    /** It is the bottom of the screen: under the line is the Dock or nothing, no room there for the input bar */
    ground?: boolean;
    /** It is her lycoris wand (shared/wand.ts), its flowers on this side of her as you see her (1: the right of the screen) */
    wand?: 1 | -1;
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
    /**
     * The window she is on (or the bottom of the screen: `ground`, id GROUND_ID); null in the air, or left where you put
     * her (松手后落下 off)
     */
    on: { id: number; room: LedgeRoom; ground?: boolean } | null;
    /** Her model can sit on top of a window too (not told: it can) */
    top?: boolean;
    /** When you last talked to her, touched her or carried her (ms; not told: never) */
    attendedAt?: number;
    /**
     * On her lycoris wand (shared/wand.ts): she is happy (her happy way of sitting, 撩发侧坐, and back to one of the
     * four when that passes). Not told: not on her wand
     */
    charm?: boolean;
}

export type LedgeCommand =
    /** Sit down this way, after moving `shift` px along the edge (to where she fits) */
    | { do: "sit"; pose: LedgePose; shift: number }
    | { do: "pose"; pose: LedgePose }
    /** On her feet; "change": only to sit down again some other way (see LedgeMind.again) */
    | { do: "stand"; why: "setting" | "nowhere" | "narrow" | "low" | "change" }
    /** Her page never answered: everything off, start over */
    | { do: "reset" };

/**
 * Decides when she sits down on the window she stands on, sits some other way, and gets up: looked at a few times a
 * second (`tick`), told what her page reports (`report`). Timers and windows are the main process's (main/ledge.ts).
 *
 * Where she sits: 坐窗沿 and 在顶上 keep her there. 随她: on the edge first; left alone there for a while she climbs
 * up onto the top, and after a while there she sits back on the edge. On the edge she goes straight from one way of
 * sitting to the next. Between the edge and the top, and between two ways of sitting on top, she gets up first and
 * sits down again (`again`).
 */
export class LedgeMind {
    state: LedgeState = "off";
    /** Why she is not sitting on the window she stands on ("" when she is, or nothing is in the way) */
    why = "";
    /**
     * She gets up, or is on her feet, only to sit down again some other way: her window keeps the room under her
     * feet meanwhile, and she does not wait for all to be still again
     */
    again = false;
    private sig = "";
    private sitAt = 0;
    private retryAt = 0;
    private holdUntil = 0;
    private changeAt = 0;
    private againAt = 0;
    private since = 0;
    /** 随她: where she sits down next */
    private place: LedgePlace = "edge";
    /** …since when she has sat on the edge, and how long she sits there unnoticed before she climbs up (ms) */
    private edgeSince = 0;
    private topAfter = Infinity;
    /** Time a test added to how long she has sat there unnoticed (see `age`) */
    private aged = 0;
    /** Tests: how long she stands at the bottom of the screen before she sits down there (ms), instead of minutes */
    groundWait: number | null = null;
    private poseNow: LedgePose | null = null;
    private lastEdge: EdgePose = EDGE_POSES[0]!;
    private readonly random: () => number;

    constructor(random: () => number = Math.random) {
        this.random = random;
    }

    /** The way she sits, or sat last */
    get pose(): LedgePose | null {
        return this.poseNow;
    }
    set pose(pose: LedgePose | null) {
        // (her happy way of sitting on her wand is not one she is caught in on a window's edge)
        if (isEdgePose(pose)) this.lastEdge = pose;
        this.poseNow = pose;
    }

    /**
     * The way she sits on the edge, or last sat there: let go in front of a window with her legs still over its edge
     * she is caught on it this way (from on top of the window too: from below there is no top to land on)
     */
    get edgePose(): EdgePose {
        return this.lastEdge;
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
                this.again = false;
                this.place = "edge";
                return null;
            }
            const r = on.room;
            const sig = sigOf(on);
            if (sig !== this.sig) {
                // she just got here, or it moves under her: she sits once all has been still for a moment (at the
                // bottom of the screen, once she has stood there a while)
                this.sig = sig;
                this.sitAt = now + (on.ground ? (this.groundWait ?? groundDelay(this.random)) : sitDelay(this.random));
                this.again = false;
                return null;
            }
            if (now < this.retryAt || now < this.holdUntil) {
                this.again = false;
                return null;
            }
            if (now < (this.again ? this.againAt : this.sitAt)) return null;
            this.again = false;
            let place = this.placeFor(env);
            let found = waysToSit(place, r);
            if (!found.ways.length && place === "top" && env.mode === "auto") {
                // no room on top for her after all: the edge, as before
                place = this.place = "edge";
                found = waysToSit(place, r);
            }
            const way = this.choose(found.ways);
            if (!way) {
                this.why = found.why;
                return null;
            }
            this.why = "";
            // (on her wand, happy: her happy way)
            this.pose = env.charm ? "charm" : way.pose;
            this.state = "asked";
            this.since = now;
            return { do: "sit", pose: this.pose, shift: way.shift };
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
        const here = this.pose ?? "front";
        const fit = fitFor(env.on.room, here);
        if (!fit.ok) return this.stand(now, fit.why);
        if (this.state !== "seated" || env.visiting) return null;

        // where she should be sitting by now
        const at = placeOf(here);
        let want = at;
        if (env.top === false) want = "edge";
        else if (env.mode === "edge" || env.mode === "top") want = env.mode;
        else if (at === "edge") want = now - Math.max(this.edgeSince, env.attendedAt ?? 0) + this.aged >= this.topAfter ? "top" : "edge";
        else want = now >= this.changeAt ? "edge" : "top";
        if (want !== at) {
            const there = waysToSit(want, env.on.room);
            if (there.ways.length) {
                this.place = want;
                return this.resit(now, env.on);
            }
            // told to sit there, and there is no room for her there: on her feet, as when she first came
            if (env.mode !== "auto") return this.stand(now, there.why || "narrow");
            // 随她: she stays where she is, and thinks of it again later
            if (at === "edge") this.sinceOnEdge(now);
            else this.changeAt = now + topStay(this.random);
            return null;
        }
        // on her wand: her happy way as soon as she is happy, one of the four again as soon as that passes
        if (env.charm !== undefined && (here === "charm") !== env.charm) {
            this.changeAt = now + changeDelay(this.random);
            this.pose = env.charm ? "charm" : nextPose(here, this.random, EDGE_POSES);
            return { do: "pose", pose: this.pose };
        }
        if (now < this.changeAt) return null;
        if (at === "edge") {
            this.changeAt = now + changeDelay(this.random);
            // (happy on her wand, she stays as she is)
            if (here === "charm") return null;
            this.pose = nextPose(this.pose, this.random, EDGE_POSES);
            return { do: "pose", pose: this.pose };
        }
        // on top to stay: some other way of sitting there, by way of her feet
        this.changeAt = now + topStay(this.random);
        if (waysToSit("top", env.on.room).ways.some((w) => w.pose !== here)) return this.resit(now, env.on);
        return null;
    }

    /** What her page says about where she is */
    report(r: LedgeReport, now: number): void {
        if (r.phase === "off") return this.off(now, !!r.refused);
        // asked to get up: an older "seated" still on its way does not undo that
        if (this.state === "rising" && r.phase !== "rising") return;
        if (r.pose) this.pose = r.pose;
        if (r.phase === "seated" && this.state !== "seated") {
            const top = !!this.pose && placeOf(this.pose) === "top";
            this.changeAt = now + (top ? topStay(this.random) : changeDelay(this.random));
            if (!top) {
                this.sinceOnEdge(now);
                this.topAfter = topDelay(this.random);
            }
        }
        if (this.state !== r.phase) this.since = now;
        this.state = r.phase;
    }

    /** She sits down now, this way (a test, as if she had decided to; or caught on an edge): the command to carry out */
    ask(now: number, shift: number, pose?: LedgePose): LedgeCommand {
        this.pose = pose ?? nextPose(this.pose, this.random);
        this.state = "asked";
        this.since = now;
        this.why = "";
        this.again = false;
        return { do: "sit", pose: this.pose, shift };
    }

    /** She was told to get up (for a walk, a motion on her feet): waiting for her page to say she is */
    standing(now: number): void {
        // (whatever she was getting up for by herself: this comes first)
        this.again = false;
        if (this.state === "off" || this.state === "rising") return;
        this.state = "rising";
        this.since = now;
    }

    /** She does not sit down (again) before this long has passed (ms) */
    hold(now: number, ms: number): void {
        this.holdUntil = Math.max(this.holdUntil, now + ms);
    }

    /** As if she had sat where she sits this much longer, with nobody noticing her meanwhile (tests) */
    age(ms: number): void {
        this.aged += ms;
        this.changeAt -= ms;
    }

    /** Her page started again, or she wears another model: nothing is left of where she was */
    forget(): void {
        this.state = "off";
        this.sig = "";
        this.why = "";
        this.again = false;
        this.place = "edge";
    }

    /** Where she sits down, as things are */
    private placeFor(env: LedgeEnv): LedgePlace {
        if (env.top === false) return "edge";
        return env.mode === "edge" || env.mode === "top" ? env.mode : this.place;
    }

    /** Her time on the edge, unnoticed, counts from now */
    private sinceOnEdge(now: number): void {
        this.edgeSince = now;
        this.aged = 0;
    }

    /** One of these ways, not the one she sat in last when there are others */
    private choose(ways: { pose: LedgePose; shift: number }[]): { pose: LedgePose; shift: number } | null {
        const others = ways.length > 1 ? ways.filter((w) => w.pose !== this.pose) : ways;
        return others[Math.min(others.length - 1, Math.floor(this.random() * others.length))] ?? null;
    }

    private stand(now: number, why: "setting" | "nowhere" | "narrow" | "low" | "change"): LedgeCommand {
        this.state = "rising";
        this.since = now;
        return { do: "stand", why };
    }

    /** Up, to sit down again some other way on the same window */
    private resit(now: number, on: { id: number; room: LedgeRoom }): LedgeCommand {
        this.again = true;
        // (she may have been moved along the edge as she sat down: where she is now is where she sits down again)
        this.sig = sigOf(on);
        return this.stand(now, "change");
    }

    private off(now: number, refused: boolean): void {
        this.state = "off";
        if (this.again && !refused) this.againAt = now + RESIT_AFTER_MS;
        else {
            this.again = false;
            this.sig = "";
        }
        if (refused) this.retryAt = now + SIT_RETRY_MS;
    }
}

/** The window she is on and where she is on it, to tell when either changed */
const sigOf = (on: { id: number; room: LedgeRoom }): string => [on.id, on.room.left, on.room.right, on.room.top, on.room.mid].map((v) => Math.round(v)).join(":");
