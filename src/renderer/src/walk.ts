// Her side of walking on the desktop (main/walk.ts moves the window, shared/walk.ts decides where): she turns mostly
// sideways, steps in place at her own pace (her walking motion, or a simple built-in step when she has none) and
// turns back the way she faced once she is there. The window's movement reaches the physics as it does when she is
// carried, so her hair and skirt swing with the walk. It also tells the main process when the mouse is busy behind
// her (she steps aside) and when you click her or open the input bar (she stops).
import type { ArmPose } from "../../shared/config";
import { AsideWatch, isWalkStyle, WALK_PACE, WALK_SPEED, WALK_YAW } from "../../shared/walk";
import type { FaceOverride, PoseContext } from "./behavior";
import { createPoser, type PoseAmounts, type Poser } from "./home/poses";
import type { IdleDirector } from "./idle";
import type { Motion } from "./motion";
import type { Stage } from "./stage";

export interface Walker {
    /** Walking, or still turning to set off */
    readonly walking: boolean;
    /** Her turn belongs to a walk (setting off or turning back): not the way she faces, so not saved */
    readonly turning: boolean;
    /** The built-in step when she has no walking motion (the behavior's pose layer) */
    poseLayer(ctx: PoseContext): void;
    /** The mouse over her window (window coordinates; outside it too), and whether it is on her */
    noteCursor(p: { x: number; y: number }, onHer: boolean): void;
    /** You clicked her or opened the input bar: she stops where she is */
    halt(): void;
    /** She turns round (not walking): room for her skirt swinging out for this long (ms) */
    roomFor(ms: number): void;
    /** Her window has (asked for) room for her skirt just now */
    readonly roomOn: boolean;
    /** Her face while she walks happily, on top of her own (the behavior's face layer); null when it is all gone */
    face(): FaceOverride | null;
}

export interface WalkerOptions {
    motion: Motion;
    idle: IdleDirector | null;
    armPose: () => ArmPose;
    /** Carried or falling: she can't set off */
    held: () => boolean;
    /** Talking, the input bar open, turned away from you: she doesn't set off on her own (and stops a walk of her own) */
    busy: () => boolean;
    /** The input bar is open: you want to talk to her, so any walk stops */
    inputOpen: () => boolean;
    /** How far she reaches from the axis she turns around right now (fit.ts measureModel), null if unknown */
    reach?: () => number | null;
}

/** She turns this long (ms) before the window starts to move */
const TURN_MS = 260;
/** Turning back to the way she faced takes about this long (ms) */
const TURN_BACK_MS = 900;
/** Her skirt and hair settle this long (ms) after she stops and turns back: her window keeps its room till then */
const SETTLE_MS = 1500;
/** How often to measure how far they swing out while she walks or turns (ms) */
const REACH_EVERY_MS = 700;

/**
 * Her face walking in a happy mood: the 「笑」 face Breeze picked from the walking-up-to-you video (keep the same
 * weights as shared/approach.ts HAPPY_FACE; her head stays as the walk has it). Each morph by the names models give
 * it (hers has the corners of the mouth left and right apart)
 */
const HAPPY_WALK_FACE: { names: string[]; weight: number }[] = [
    { names: ["にこり", "微笑", "smile"], weight: 0.65 },
    { names: ["笑い目", "笑眼", "eye_smile"], weight: 0.35 },
    { names: ["口角上げ左", "口角上げ", "嘴角上扬", "mouth_smile"], weight: 0.3 },
    { names: ["口角上げ右"], weight: 0.3 },
    { names: ["照れ", "頬染め", "脸红", "blush"], weight: 0.25 }
];
/** Her happy face comes as she sets off and goes as she turns back, over about this long (s) */
const FACE_EASE_SEC = 0.6;

export function attachWalk(stage: Stage, opts: WalkerOptions): Walker {
    const api = window.companion;
    let walking = false;
    let turning = false;
    /** This walk was asked for (the menus, bedtime): only the input bar stops it, not her talking */
    let askedWalk = false;
    /** Asked the main process to stop this walk (once) */
    let halting = false;
    /** The way she faced before setting off (degrees) */
    let faced = 0;
    let current = 0;
    let turnBack: number | undefined;
    // the built-in step
    let poser: Poser | null = null;
    let builtIn = 0;
    let builtInTarget = 0;
    let builtInSpeed = WALK_SPEED.fallback * WALK_PACE;
    const amounts: PoseAmounts = { walk: 0, walkPhase: 0, sit: 0, piano: 0, time: 0, lie: 0, drop: 0 };
    const aside = new AsideWatch();
    const degreesNow = (): number => (-opts.motion.yaw * 180) / Math.PI;
    // her happy face: walking in a happy mood (the walk main asked for, whether or not she has a happy walk of her own)
    let happyWalk = false;
    let faceT = 0;
    let faceAt = 0;
    let happyMorphs: { name: string; weight: number }[] | null = null;
    const happyWeights = new Map<string, number>();
    const happyFace: FaceOverride = { weights: happyWeights, holdBlink: false };

    // ---- room for her skirt: walking or turning round it swings out far past where it hangs when she stands, so her
    // window grows about her middle meanwhile (main/index.ts), as far as it swung last time, and learns how far ----
    let roomOn = false;
    let roomUntil = 0;
    let reachMax = 0;
    let reachSent = 0;
    let roomTimer: number | undefined;
    const measure = (): void => {
        try {
            const r = opts.reach?.() ?? null;
            if (r !== null && Number.isFinite(r)) reachMax = Math.max(reachMax, r);
        } catch (err) {
            console.warn("[走动] 量不了裙摆甩多远", err);
        }
        // tell as soon as it swings clearly further, so even the first walk gets its room after a step or two
        if (reachMax > reachSent * 1.05) {
            reachSent = reachMax;
            api.walk.reach(reachMax);
        }
    };
    const roomTick = (): void => {
        measure();
        if (walking || performance.now() < roomUntil) {
            roomTimer = window.setTimeout(roomTick, REACH_EVERY_MS);
            return;
        }
        roomTimer = undefined;
        roomOn = false;
        if (reachMax > reachSent) api.walk.reach(reachMax);
        reachMax = 0;
        reachSent = 0;
        api.walk.room(false);
    };
    /** Room from now until at least `ms` from now (and while she walks) */
    const room = (ms: number): void => {
        roomUntil = Math.max(roomUntil, performance.now() + ms);
        if (!roomOn) {
            roomOn = true;
            api.walk.room(true);
        }
        if (roomTimer === undefined) roomTimer = window.setTimeout(roomTick, REACH_EVERY_MS);
    };

    api.walk.onStart(({ id, dir, asked, style }) => {
        // carried or falling: not now; talking or turned away: only when you asked
        if (opts.held() || (!asked && opts.busy())) {
            api.walk.ready(id, 0);
            return;
        }
        window.clearTimeout(turnBack);
        // setting off again while still turning back from the last walk: she still means the old way
        if (!walking && !turning) faced = degreesNow();
        current = id;
        walking = true;
        turning = true;
        room(TURN_MS + TURN_BACK_MS + SETTLE_MS);
        askedWalk = asked;
        halting = false;
        happyWalk = style === "happy";
        opts.motion.rotateTo(dir * WALK_YAW);
        const t0 = performance.now();
        void (opts.idle ? opts.idle.startWalk(isWalkStyle(style) ? style : "default") : Promise.resolve(null)).then((step) => {
            if (current !== id || !walking) return;
            let unitsPerSec: number;
            if (step) {
                unitsPerSec = step.unitsPerSec;
                builtInTarget = 0;
            } else {
                poser ??= createPoser(stage, opts.armPose());
                unitsPerSec = builtInSpeed;
                builtInTarget = 1;
            }
            window.setTimeout(
                () => {
                    if (current !== id || !walking) return;
                    const worldPerPx = Math.max(1e-4, opts.motion.metrics().worldPerPx);
                    api.walk.ready(id, unitsPerSec / worldPerPx);
                },
                Math.max(0, TURN_MS - (performance.now() - t0))
            );
        });
    });

    const stopped = (): void => {
        if (!walking) return;
        walking = false;
        current = 0;
        builtInTarget = 0;
        opts.idle?.stopWalk();
        opts.motion.rotateTo(faced);
        window.clearTimeout(turnBack);
        turnBack = window.setTimeout(() => (turning = false), TURN_BACK_MS);
        room(TURN_BACK_MS + SETTLE_MS);
    };
    api.walk.onStop(stopped);

    function halt(): void {
        if (!walking || halting) return;
        halting = true;
        api.walk.halt();
    }

    return {
        get walking(): boolean {
            return walking;
        },
        get turning(): boolean {
            return turning;
        },
        face(): FaceOverride | null {
            const now = performance.now();
            const dt = faceAt ? Math.min(0.1, (now - faceAt) / 1000) : 0;
            faceAt = now;
            const want = walking && happyWalk ? 1 : 0;
            faceT = want > faceT ? Math.min(want, faceT + dt / FACE_EASE_SEC) : Math.max(want, faceT - dt / FACE_EASE_SEC);
            if (faceT <= 0) return null;
            happyMorphs ??= HAPPY_WALK_FACE.flatMap((m) => {
                const name = m.names.find((n) => stage.morphNames.includes(n));
                return name ? [{ name, weight: m.weight }] : [];
            });
            const k = faceT * faceT * (3 - 2 * faceT);
            for (const m of happyMorphs) happyWeights.set(m.name, m.weight * k);
            return happyFace;
        },
        poseLayer(ctx: PoseContext): void {
            // you opened the input bar, or (on a walk of her own) she started talking: she stops where she is
            if (walking && (opts.inputOpen() || (!askedWalk && opts.busy()))) halt();
            if (!poser) return;
            builtIn += (builtInTarget - builtIn) * Math.min(1, ctx.dt * 8);
            if (builtInTarget === 0 && builtIn < 0.01) {
                // one last frame with nothing added, so no step stays behind
                if (amounts.walk !== 0) {
                    amounts.walk = 0;
                    poser.apply(ctx, amounts);
                }
                builtIn = 0;
                return;
            }
            amounts.walk = builtIn;
            amounts.walkPhase += ctx.dt * (builtInSpeed / Math.max(1, poser.hipHeight * 0.9)) * Math.PI;
            poser.apply(ctx, amounts);
        },
        noteCursor(p, onHer): void {
            // her window is wider than she is meanwhile: what is beside her in it isn't behind her
            if (walking || turning || roomOn || opts.held() || opts.busy()) {
                aside.feed(performance.now(), { x: -1, y: -1 }, { width: 1, height: 1 }, false);
                return;
            }
            if (aside.feed(performance.now(), p, { width: window.innerWidth, height: window.innerHeight }, onHer)) api.walk.aside();
        },
        halt,
        roomFor: (ms) => room(ms),
        get roomOn() {
            return roomOn;
        }
    };
}
