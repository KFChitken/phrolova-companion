// Her side of walking on the desktop (main/walk.ts moves the window, shared/walk.ts decides where): she turns mostly
// sideways, steps in place at her own pace (her walking motion, or a simple built-in step when she has none) and
// turns back the way she faced once she is there. The window's movement reaches the physics as it does when she is
// carried, so her hair and skirt swing with the walk. It also tells the main process when the mouse is busy behind
// her (she steps aside) and when you click her or open the input bar (she stops).
import type { ArmPose } from "../../shared/config";
import { AsideWatch, WALK_PACE, WALK_SPEED, WALK_YAW } from "../../shared/walk";
import type { PoseContext } from "./behavior";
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
}

/** She turns this long (ms) before the window starts to move */
const TURN_MS = 260;
/** Turning back to the way she faced takes about this long (ms) */
const TURN_BACK_MS = 900;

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

    api.walk.onStart(({ id, dir, asked }) => {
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
        askedWalk = asked;
        halting = false;
        opts.motion.rotateTo(dir * WALK_YAW);
        const t0 = performance.now();
        void (opts.idle ? opts.idle.startWalk() : Promise.resolve(null)).then((step) => {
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
            if (walking || turning || opts.held() || opts.busy()) {
                aside.feed(performance.now(), { x: -1, y: -1 }, { width: 1, height: 1 }, false);
                return;
            }
            if (aside.feed(performance.now(), p, { width: window.innerWidth, height: window.innerHeight }, onHer)) api.walk.aside();
        },
        halt
    };
}
