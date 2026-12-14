// Moves her as a whole: turning around (yaw), swinging while she is carried, and following the window across the
// screen. The window's movement is replayed inside the 3D scene (model and camera move together, so she stays put in
// the window), which lets the physics feel every drag, fall and landing: hair, skirt and chest lag behind and settle.
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";

import { wrapDegrees } from "../../shared/config";
import type { Stage } from "./stage";

const DEG = Math.PI / 180;
/** Fastest she turns, so the physics does not fly apart */
const MAX_TURN_SPEED = 540; // degrees per second
/** Landings slower than this (screen px/s) are too soft for a squat */
const SOFT_LANDING = 150;
/**
 * The scene follows the window a little smoothed (seconds). The window moves in whole pixels, on mouse events and on
 * the main process's own timer, neither in step with the frames: some frames see no movement and the next one twice
 * as much. Fed straight to the physics, every such step is a jolt that shakes hair, skirt and chest. Model and camera
 * move together, so the smoothing never shows as lag; she stays exactly where she is in the window.
 */
const FOLLOW_SMOOTHING = 0.05;
/**
 * A change of how smoothed it is (see Motion.soften) comes in over about this long (seconds): switched back at once,
 * a window still on the move would jerk her clothes along at the moment she gets up off it.
 */
const SOFTEN_EASE_SEC = 0.3;

/** Critically damped follow (Unity's SmoothDamp): stable for any frame length, no overshoot */
function smoothDamp(current: number, target: number, velocity: number, dt: number, smoothing = FOLLOW_SMOOTHING): [number, number] {
    const omega = 2 / smoothing;
    const x = omega * dt;
    const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const change = current - target;
    const temp = (velocity + omega * change) * dt;
    return [target + (change + temp) * decay, (velocity - omega * temp) * decay];
}

export interface Motion {
    /** Her turn in radians, as applied to the model (0 = facing the screen) */
    readonly yaw: number;
    /** 0..1: being carried (smoothed) */
    readonly held: number;
    /** 0..1: falling (smoothed) */
    readonly air: number;
    /** 0..1: how deep she bends her knees after a landing */
    readonly squat: number;
    /** Pointer went down on her at this window position (the grab point she swings around while carried) */
    grab(clientX: number, clientY: number): void;
    /** The pointer actually moved her: she is being carried */
    lift(): void;
    /** Let go */
    release(): void;
    /** Turn by this many degrees (positive = her face turns toward the right of the screen) */
    rotateBy(degrees: number): void;
    /** Keep turning at this speed after an ⌥-drag, slowing down */
    spin(degreesPerSecond: number): void;
    /** Turn to an angle; `animate` false = jump there (used at start-up) */
    rotateTo(degrees: number, animate?: boolean): void;
    setAir(on: boolean): void;
    land(speedPx: number): void;
    /** Called once she stops turning, with the angle to save */
    onRotationSettled(cb: (degrees: number) => void): void;
    /** Window layout the main process needs: where her feet are and how big a scene unit is on screen */
    metrics(): { footRatio: number; worldPerPx: number };
    /** The camera framing changed (stage.view, see stage.ts framePet): follow the window from the new one */
    reframe(): void;
    /** Where she and the camera are carried to this frame (scene units; the window's movement, smoothed) */
    follow(): Vector3;
    /** How smoothed the physics feels the window's movement (seconds; null: as usual, FOLLOW_SMOOTHING), eased in */
    soften(seconds: number | null): void;
}

export function attachMotion(stage: Stage, initialDegrees: number): Motion {
    const mesh = stage.mesh!;
    const scene = stage.scene;

    // mover (follows the window) → tilt (swing around the grab point) → pivot (undo the grab point) → mesh (yaw)
    const mover = new TransformNode("mover", scene);
    const tilt = new TransformNode("tilt", scene);
    const pivot = new TransformNode("pivot", scene);
    tilt.parent = mover;
    pivot.parent = tilt;
    mesh.parent = pivot;
    mesh.rotationQuaternion = null;

    let view = stage.view!;
    let camBase = view.position.clone();
    let targetBase = view.target.clone();

    // ---- turning ----
    let degrees = wrapDegrees(initialDegrees);
    let targetDegrees = degrees;
    let spinSpeed = 0;
    let settledCb: (d: number) => void = () => {};
    let lastReported = degrees;
    let settleTimer: number | undefined;

    // ---- window → scene offset ----
    // the main process reports every move it makes (window.screenX/Y can lag behind)
    const pos = { x: window.screenX, y: window.screenY };
    let origin = { ...pos };
    window.companion.onPos((p) => {
        // a jump (back to the corner, onto another screen, or the window resized around her) is a teleport, not a
        // movement the physics should feel
        if (p.jump || Math.hypot(p.x - pos.x, p.y - pos.y) > 200) {
            origin.x += p.x - pos.x;
            origin.y += p.y - pos.y;
        }
        pos.x = p.x;
        pos.y = p.y;
    });
    let worldPerPx = view.height / window.innerHeight;
    /** How smoothed the physics feels the window's movement now (seconds), and what that is going to */
    let followSec = FOLLOW_SMOOTHING;
    let followWant = FOLLOW_SMOOTHING;
    /** Where the window is, in scene units from where it started */
    let offset = new Vector3(0, 0, 0);
    /** What the scene follows: the same, smoothed (see FOLLOW_SMOOTHING) */
    const felt = new Vector3(0, 0, 0);
    const feltVelocity = { x: 0, y: 0 };
    /** Keep the current offset when the window changes size or the framing changes (the scale of a pixel changes) */
    function rescale(): void {
        view = stage.view!;
        camBase = view.position.clone();
        targetBase = view.target.clone();
        worldPerPx = view.height / window.innerHeight;
        origin = { x: pos.x - offset.x / worldPerPx, y: pos.y + offset.y / worldPerPx };
    }
    window.addEventListener("resize", rescale);

    // ---- carried / falling / landing ----
    let isHeld = false;
    let isAir = false;
    let held = 0;
    let air = 0;
    let tiltAngle = 0;
    let tiltSpeed = 0;
    let squat = 0;
    let landT = -1;
    let landDepth = 0;
    let grabPoint: Vector3 | null = null;
    let vx = 0;
    let lastPos = felt.clone();

    function apply(): void {
        mesh.rotation.y = -degrees * DEG; // positive degrees = face toward screen right (+X)
    }
    apply();

    function scheduleSettle(): void {
        window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(() => {
            if (Math.abs(targetDegrees - degrees) > 0.5 || spinSpeed !== 0) return scheduleSettle();
            const d = Math.round(wrapDegrees(degrees));
            if (d !== lastReported) {
                lastReported = d;
                settledCb(d);
            }
        }, 500);
    }

    /** Scene point under a window position, on the plane through her body */
    function scenePoint(clientX: number, clientY: number): Vector3 {
        const x = (clientX / window.innerWidth - 0.5) * view.height * (window.innerWidth / window.innerHeight);
        const y = view.centerY + (0.5 - clientY / window.innerHeight) * view.height;
        return new Vector3(x, y, 0);
    }

    scene.onBeforeAnimationsObservable.add(
        () => {
            const dt = Math.min(0.05, scene.getEngine().getDeltaTime() / 1000) || 1 / 60;

            // turning: ease toward the target, never faster than MAX_TURN_SPEED
            if (spinSpeed !== 0) {
                targetDegrees += spinSpeed * dt;
                spinSpeed *= Math.exp(-3 * dt);
                if (Math.abs(spinSpeed) < 5) spinSpeed = 0;
            }
            const diff = targetDegrees - degrees;
            if (diff !== 0) {
                const step = Math.sign(diff) * Math.min(Math.abs(diff), Math.max(Math.abs(diff) * 10 * dt, 20 * dt), MAX_TURN_SPEED * dt);
                degrees = Math.abs(diff) < 0.05 ? targetDegrees : degrees + step;
                apply();
            }

            // follow the window: move model and camera together
            followSec += (followWant - followSec) * (1 - Math.exp(-dt / SOFTEN_EASE_SEC));
            offset = new Vector3((pos.x - origin.x) * worldPerPx, -(pos.y - origin.y) * worldPerPx, 0);
            [felt.x, feltVelocity.x] = smoothDamp(felt.x, offset.x, feltVelocity.x, dt, followSec);
            [felt.y, feltVelocity.y] = smoothDamp(felt.y, offset.y, feltVelocity.y, dt, followSec);
            mover.position.copyFrom(felt);
            stage.camera.position.copyFrom(camBase.add(felt));
            stage.camera.setTarget(targetBase.add(felt));

            // sideways speed of the body (scene units/s), for leaning while carried
            const nvx = (felt.x - lastPos.x) / dt;
            vx += (nvx - vx) * 0.5;
            lastPos = felt.clone();

            // carried: swing around the grab point, leaning against the direction she is pulled
            held += ((isHeld ? 1 : 0) - held) * Math.min(1, dt * 8);
            air += ((isAir ? 1 : 0) - air) * Math.min(1, dt * (isAir ? 10 : 6));
            if (held < 0.001) held = 0;
            if (air < 0.001) air = 0;
            // dragged to the right, the body below the grab point trails to the left (negative z rotation)
            const lean = isHeld ? Math.max(-0.35, Math.min(0.35, -vx * 0.006)) : 0;
            const omega = 7;
            const damping = isHeld ? 0.35 : 0.6;
            tiltSpeed += (omega * omega * (lean - tiltAngle) - 2 * damping * omega * tiltSpeed) * dt;
            tiltAngle += tiltSpeed * dt;
            if (!isHeld && Math.abs(tiltAngle) < 1e-4 && Math.abs(tiltSpeed) < 1e-3) {
                tiltAngle = 0;
                tiltSpeed = 0;
            }
            tilt.rotation.z = tiltAngle;

            // landing: knees bend quickly, then she stands back up with a little overshoot
            if (landT >= 0) {
                const k = (performance.now() - landT) / 1000;
                if (k < 0.08) squat = landDepth * (k / 0.08);
                else if (k < 0.65) {
                    const r = (k - 0.08) / 0.57;
                    squat = landDepth * (1 - r) * Math.cos(r * Math.PI * 0.5) - landDepth * 0.12 * Math.sin(r * Math.PI);
                } else {
                    squat = 0;
                    landT = -1;
                }
            }
        },
        undefined,
        true // before the MMD runtime, so animation and physics see this frame's position
    );

    function setGrab(point: Vector3 | null): void {
        // only move the pivot while she hangs straight, or she would jump
        if (Math.abs(tiltAngle) > 0.05) return;
        const p = point ?? new Vector3(0, view.centerY, 0);
        tilt.position.copyFrom(p);
        pivot.position.copyFrom(p.scale(-1));
    }
    setGrab(null);

    return {
        get yaw(): number {
            return -degrees * DEG;
        },
        get held(): number {
            return held;
        },
        get air(): number {
            return air;
        },
        get squat(): number {
            return squat;
        },
        grab(clientX: number, clientY: number): void {
            grabPoint = scenePoint(clientX, clientY);
            setGrab(grabPoint);
            isAir = false;
        },
        lift(): void {
            isHeld = true;
        },
        release(): void {
            isHeld = false;
            grabPoint = null;
        },
        rotateBy(d: number): void {
            spinSpeed = 0;
            targetDegrees += d;
            scheduleSettle();
        },
        spin(speed: number): void {
            spinSpeed = Math.max(-MAX_TURN_SPEED, Math.min(MAX_TURN_SPEED, speed));
            scheduleSettle();
        },
        rotateTo(d: number, animate = true): void {
            spinSpeed = 0;
            // shortest way round
            targetDegrees = degrees + wrapDegrees(d - degrees);
            if (!animate) {
                degrees = targetDegrees;
                apply();
            }
            scheduleSettle();
        },
        setAir(on: boolean): void {
            isAir = on;
            if (on) setGrab(null);
        },
        land(speedPx: number): void {
            isAir = false;
            if (speedPx < SOFT_LANDING) return;
            // about a knee bend of 8 cm for a fall of half a screen; harder landings bend more, up to a limit
            landDepth = Math.min(1, (speedPx - SOFT_LANDING) / 2200);
            landT = performance.now();
        },
        onRotationSettled(cb: (d: number) => void): void {
            settledCb = cb;
        },
        metrics(): { footRatio: number; worldPerPx: number } {
            // feet are at scene y = 0
            const topY = view.centerY + view.height / 2;
            return { footRatio: topY / view.height, worldPerPx };
        },
        reframe: rescale,
        follow: () => felt.clone(),
        soften(seconds: number | null): void {
            followWant = seconds !== null && seconds > FOLLOW_SMOOTHING ? seconds : FOLLOW_SMOOTHING;
        }
    };
}
