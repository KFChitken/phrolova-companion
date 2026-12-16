// Her lycoris wand (「她的台子」→「法杖」, asked for by Breeze 2026-12-16 from the picture 法杖版-样子图): she calls it
// up with a beat of her hand, a stir of petals, and it grows out level beside her at about her hips; she hops up onto
// it and sits there, her legs hanging, as long as she sits. It is drawn in her own picture, not in a window of its
// own, so it goes wherever she goes (to every desktop, in front of every window) and you carry her on it. When she
// gets up she gives it the closing beat, it falls apart into petals, and she hops down.
// It is the wand from her prop kit (弗洛洛套件, only on the owner's Mac: never in the repository, never sent
// anywhere), made four times as big. She sits on it the four ways her legs hang over a window's edge (shared/ledge.ts),
// her hands on the shaft where they would be on the edge, and only while she is happy the fifth, 撩发侧坐 (Breeze: her
// hand up at her hair and the smile only then).
// Pure rules and sizes here; drawn by renderer/src/wand.ts, sat on by renderer/src/ledge.ts, when: main/wand.ts.
// (.ts extensions: the Node test runner loads these files directly)
import { LEDGE_GRIP, LEDGE_SPECS, type LedgeArm, type LedgePose, type LedgeSpec, type Side } from "./ledge.ts";

/** Its number where the rest of the app takes it for a window she sits on (her own platform is -1, the bottom of the screen -2) */
export const WAND_ID = -3;
export const isWandId = (id: number): boolean => id === WAND_ID;

// ---------- the kit ----------

/** Her kit's folder: its name starts with this (downloaded from 模之屋 as 弗洛洛套件_by_黑夜鸭_…) */
export const KIT_PREFIX = "弗洛洛套件";
/** The files in it, from the kit's folder */
export const KIT_FILES = {
    wand: "EFuluoluoWandMd10011/Model/EFuluoluoWandMd10011.psk",
    texture: "EFuluoluoWandMd10011/Model/T_EFuluoluoWandMd10011_D.png",
    petal: "EFuluoluoHuabanMd10011b/Model/EFuluoluoHuabanMd10011b.psk"
} as const;

// ---------- its size, and where she sits on it ----------

/** As big as in the kit times this */
export const WAND_SCALE = 4;
/** Her scale units (her head bone's height / 18; about 8 cm on a person) for one of the kit's centimetres */
export const UNITS_PER_CM = WAND_SCALE / 8;
/** Along it in the kit (cm): its tip at 0, the shaft from about 10, the flowers from 30 to the end */
export const WAND_LENGTH_CM = 41.4;
export const FLOWERS_FROM_CM = 30;
/** She sits this far from its tip (kit cm): on the plain shaft, its tip on one side of her and its flowers on the other */
export const SEAT_AT_CM = 17;
/** The plain shaft's radius (kit cm) */
export const SHAFT_CM = 0.26;
/** How far the flowers hang below the shaft and stand over it (kit cm) */
export const FLOWERS_DOWN_CM = 9.2;
export const FLOWERS_UP_CM = 5.6;

/** How far it reaches from where she sits, to the side of its tip and of its flowers (her scale units) */
export const reachTip = (): number => SEAT_AT_CM * UNITS_PER_CM;
export const reachFlowers = (): number => (WAND_LENGTH_CM - SEAT_AT_CM) * UNITS_PER_CM;
/** The shaft's radius (her scale units) */
export const shaftRadius = (): number => SHAFT_CM * UNITS_PER_CM;

/**
 * The shaft as she sits on it, as you see her: its top is the line she sits on (like a window's top), its axis this
 * far behind the line her legs hang in front of (her scale units). Her hip joints are right over it, as in the picture.
 */
export const ROD_BACK = 1.0;
/** Her hands on it: the wrist this high over its top and this far in front of its axis, the fingers round it */
export const GRIP_UP = 0.55;
export const GRIP_AHEAD = 0.1;
export const GRIP_CURL = 0.6;

/** Sitting on it, her hips are this much higher than standing (her scale units): she hops up onto it */
export const HOP_UP = 1.0;
/** …so its top is this high over her feet: her hips' height standing (`hipY`, scene units) and her scale `s` */
export function rodLine(hipY: number, s: number): number {
    return hipY + (HOP_UP - LEDGE_SPECS.side.hip.up) * s;
}

/** Which side of her its flowers are on, as you see her: +1 the right of the screen (as in the picture), -1 the left */
export type FlowerSide = 1 | -1;

/**
 * The flowers go to the right of her (as drawn) unless the screen ends there before they do and there is room for
 * them on her left (`left`, `right`: how far the screen goes from her middle, `need`: how far the flowers reach; px)
 */
export function flowerSide(left: number, right: number, need: number): FlowerSide {
    if (right >= need) return 1;
    return left >= need || left > right ? -1 : 1;
}

/** A hand of a pose on the edge, holding the shaft instead */
function onShaft(arm: LedgeArm): LedgeArm {
    if (arm.wrist.of !== "edge") return arm;
    const [x] = arm.wrist.add;
    return { ...arm, wrist: { of: "edge", add: [x, GRIP_UP, ROD_BACK - GRIP_AHEAD] }, curl: Math.max(arm.curl, GRIP_CURL) };
}
const rodSpecs = new Map<LedgePose, LedgeSpec>();
/**
 * A way of sitting as it is on the wand: her hip joints over the shaft, her hands round it where they were on the
 * edge; her legs as on the edge (seen from in front the shaft is where the edge was: the foot she puts up on the edge
 * in 踩窗沿抱膝 rests on the shaft as you see it)
 */
export function rodSpec(pose: LedgePose): LedgeSpec {
    const had = rodSpecs.get(pose);
    if (had) return had;
    const sp = LEDGE_SPECS[pose];
    const out: LedgeSpec = {
        ...sp,
        hip: { ...sp.hip, back: ROD_BACK },
        arms: { L: onShaft(sp.arms.L), R: onShaft(sp.arms.R) }
    };
    rodSpecs.set(pose, out);
    return out;
}
/** Holding on (carried and flung on it): both hands round the shaft beside her */
export const ROD_GRIP: Record<Side, LedgeArm> = { L: onShaft(LEDGE_GRIP.L), R: onShaft(LEDGE_GRIP.R) };

/**
 * Her beats, with her right hand (placed like the sitting poses' hands, from her own joints, in her body's frame).
 * Calling it up, standing: up in front of her, then out and up to her right, the hand opening (the beat that calls
 * it). Sending it away, sitting: up beside her face, the fingers closing (the cut-off).
 */
export const CALL_READY: LedgeArm = { wrist: { of: "hipR", add: [0.9, 4.6, -2.0] }, pole: [-0.8, -0.6, 0.2], along: [0.7, 0.3, -0.6], palm: [0, -1, 0], curl: 0.3, raise: 3 };
export const CALL_BEAT: LedgeArm = { wrist: { of: "hipR", add: [-3.6, 8.0, -2.2] }, pole: [-0.6, -1, 0.3], along: [-0.75, 0.45, -0.5], palm: [0.1, -0.75, -0.65], curl: 0.22, spread: 0.1, raise: 8 };
export const CLOSE_BEAT: LedgeArm = { wrist: { of: "hipR", add: [-2.4, 7.4, -2.6] }, pole: [-0.6, -1, 0.2], along: [-0.3, 0.8, -0.5], palm: [0.3, 0.2, -0.9], curl: 0.8, raise: 6 };

// ---------- hopping up and down ----------

/** Hopping up onto it and sitting (seconds): the crouch takes this share of it */
export const HOP_SEC = 0.95;
export const HOP_CROUCH = 0.3;
/** Getting up: she hops down (seconds) */
export const HOP_DOWN_SEC = 0.85;
/** How deep she crouches before she springs, and how far over her seat her hips go before she comes down on it (her scale units) */
export const HOP_DIP = 1.6;
export const HOP_OVER = 0.55;

const smooth = (t: number): number => {
    const k = Math.min(1, Math.max(0, t));
    return k * k * (3 - 2 * k);
};

/**
 * How far her hips are over where they are standing, `u` (0..1) of the way from standing to sitting on the wand
 * (`seat`: there, her scale units, scene units alike): down into a crouch, up past the seat, down onto it. Getting up
 * goes the same way back: up off it a little, down into a crouch on her feet, up straight.
 */
export function hopHeight(u: number, seat: number, dip: number = HOP_DIP, over: number = HOP_OVER): number {
    const t = Math.min(1, Math.max(0, u));
    if (t <= HOP_CROUCH) return -dip * smooth(t / HOP_CROUCH);
    const k = (t - HOP_CROUCH) / (1 - HOP_CROUCH);
    // up fast and slowing (a spring), with a rise over the seat that is gone by the end
    const rise = 1 - (1 - k) ** 3;
    return -dip + (seat + dip) * rise + over * Math.sin(Math.PI * k) * (1 - k) * 2.2;
}

// ---------- calling it up and sending it away ----------

/** Her beat that calls it, until it starts to grow (seconds); it grows for this long; she springs up once this much of it is out */
export const CALL_SEC = 0.9;
export const GROW_SEC = 0.7;
export const SPRING_AT = 0.55;
/** Sent away: her closing beat (seconds), then it falls apart into petals over this long while she hops down */
export const CLOSE_SEC = 0.7;
export const SCATTER_SEC = 0.9;

/** Her mood, as the app keeps it (shared/life.ts MoodView) */
export interface MoodLike {
    tone: "cold" | "low" | "warm" | "calm";
    strength: number;
}
/** Happy: pleased, and more than a little (the strongest two of the three) */
export const isHappy = (mood: MoodLike | null | undefined): boolean => !!mood && mood.tone === "warm" && mood.strength >= 2;

/** In the menu, and what she calls it (her chat, her little book) */
export const WAND_LABEL = "法杖";
export const WAND_NAME = "彼岸花法杖";

/**
 * The window her picture needs while she is on it: room over her standing height and to each side of her middle (her
 * scale units). Turned round on it, its flowers come nearer to you than lying across, and so look further out: with
 * 1.2 to spare, measured on 弗洛洛 2026-12-16 every 15° round, they came to 0.4 from the window's edge (turned half
 * round, and turned 30° her other way). This leaves room for that too
 */
export const WAND_SPARE = 2.0;
export function wandRoom(): { up: number; half: number } {
    return { up: HOP_UP + HOP_OVER + 0.8, half: Math.max(reachTip(), reachFlowers()) + WAND_SPARE };
}

/** Its tip and its flower end from where she sits, along it, as you see her (her scale units; `side`: which way the flowers go) */
export function wandEnds(side: FlowerSide): { left: number; right: number } {
    return side === 1 ? { left: -reachTip(), right: reachFlowers() } : { left: -reachFlowers(), right: reachTip() };
}

/** A point given along the wand in the kit (cm), in her scene from where she sits (her scale units, before `s`) */
export function alongWand(cm: number, side: FlowerSide): number {
    return (cm - SEAT_AT_CM) * UNITS_PER_CM * side;
}
