// The wind on her roof terrace: her hair and skirt (whatever her model's physics moves) blown by it. There is no
// wind in MMD physics, so it is a little of gravity turned sideways, the way the wind blows, coming and going in
// gusts. Only out of doors (the other rooms keep plain gravity).
import { Vector3 } from "@babylonjs/core/Maths/math.vector";

import type { Stage } from "../stage";

const G = 98;

/**
 * Which way the wind blows (app space: x, z, unit) from where it comes from on a compass (0 = from the north,
 * 270 = from the west), on the terrace whose sea is to the west: Blender's -X is north and +Y east, and the app's
 * space is Blender's turned (x, y, z) → (-x, z, -y).
 */
export function windDirection(fromDegrees: number): { x: number; z: number } {
    const t = (fromDegrees * Math.PI) / 180;
    return { x: -Math.cos(t), z: Math.sin(t) };
}

/** How hard the wind pushes on her hair (as a share of gravity) for a wind speed (m/s): a breeze stirs it, a gale does not throw it straight out */
export function windPush(speed: number): number {
    return Math.min(0.42, Math.max(0, speed) * 0.035 + (speed > 0.5 ? 0.03 : 0));
}

export interface Wind {
    /** This frame: the wind from `fromDegrees` at `speed` m/s (0 = none) */
    update(dt: number, fromDegrees: number, speed: number): void;
    /** Back to plain gravity */
    stop(): void;
    /** Now, as a share of gravity sideways (for tests and pictures) */
    readonly push: number;
}

export function createWind(stage: Stage): Wind {
    let t = Math.random() * 100;
    let push = 0;
    let frame = 0;
    const gravity = new Vector3(0, -G, 0);
    return {
        get push() {
            return push;
        },
        update(dt, fromDegrees, speed) {
            t += dt;
            // gusts: a slow swell, quicker flurries over it, now and then a lull
            const swell = 0.62 + 0.25 * Math.sin(t * 0.23) + 0.13 * Math.sin(t * 0.61 + 1.3);
            const flurry = 0.12 * Math.sin(t * 2.1) * Math.sin(t * 0.37 + 0.4);
            const lull = Math.max(0, Math.sin(t * 0.071)) ** 6;
            const k = Math.max(0, swell + flurry) * (1 - 0.7 * lull);
            push = windPush(speed) * k;
            if (frame++ % 2) return;
            const d = windDirection(fromDegrees);
            gravity.set(d.x * push * G, -G, d.z * push * G);
            stage.physicsRuntime?.setGravity(gravity);
        },
        stop() {
            push = 0;
            stage.physicsRuntime?.setGravity(new Vector3(0, -G, 0));
        }
    };
}
