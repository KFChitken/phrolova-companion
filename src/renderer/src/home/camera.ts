// The home's camera: orbits around her (drag to turn, wheel to zoom), follows her smoothly when she walks,
// never goes through a wall (it comes closer instead), and can move in to her face and back.
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Ray } from "@babylonjs/core/Culling/ray";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";

import { forward } from "../../../shared/home";

export interface HomeCamera {
    readonly camera: ArcRotateCamera;
    /** Turn around her / tilt (pixels dragged) */
    drag(dx: number, dy: number): void;
    /** Wheel: closer / farther */
    zoom(delta: number): void;
    /** Move in to her face (true) or back to where it was (false) */
    closeUp(on: boolean): void;
    readonly isCloseUp: boolean;
    /** Put the camera behind her, a little to the side (on arrival) */
    behind(yaw: number): void;
    /** Look at something else than her (the layout mode's selection); null = back to her */
    focus(pos: Vector3 | null): void;
    /** Meshes the camera must stay in front of (walls, furniture) */
    setObstacles(meshes: AbstractMesh[]): void;
    update(dt: number): void;
}

const MIN_RADIUS = 6;
const MAX_RADIUS = 140;
/** Looking at something being edited: at least this far down from straight overhead (radians), so its arrows on the floor stay in view */
const FOCUS_BETA = 0.95;
/** ...and from a side of it with at least this much room behind the camera */
const FOCUS_ROOM = 24;

export function setupCamera(scene: Scene, opts: { chest: () => Vector3; head: () => Vector3; height: number }): HomeCamera {
    const camera = new ArcRotateCamera("home-camera", -Math.PI / 2, 1.15, 42, opts.chest().clone(), scene);
    camera.minZ = 0.3;
    camera.maxZ = 4000;
    camera.fov = 0.8;
    camera.lowerBetaLimit = 0.25;
    camera.upperBetaLimit = 1.62;
    camera.lowerRadiusLimit = 2;
    camera.upperRadiusLimit = MAX_RADIUS;
    scene.activeCamera = camera;

    let wantRadius = 42;
    let shownRadius = 42;
    let close = false;
    let saved: { alpha: number; beta: number; radius: number } | null = null;
    let obstacles: AbstractMesh[] = [];
    let blockAt = Infinity;
    let sinceCheck = 0;
    /** How long the view has been squeezed against something (a wall behind the sofa she sits on) */
    let squeezed = 0;
    /** Time since the person last turned the camera: a turn of their own is left alone for a while */
    let sinceDrag = Infinity;
    let focusOn: Vector3 | null = null;
    /** Where the camera is turning to by itself (to look at the selection); dragging cancels it */
    let turnTo: { alpha: number; beta: number } | null = null;
    const target = camera.target.clone();
    const ray = new Ray(Vector3.Zero(), Vector3.Forward(), 1);

    /** How far the camera can be from the target before something is in the way */
    function freeDistance(alpha = camera.alpha, beta = camera.beta, from: Vector3 = target): number {
        const dir = new Vector3(Math.cos(alpha) * Math.sin(beta), Math.cos(beta), Math.sin(alpha) * Math.sin(beta));
        // looking at a piece of furniture (layout mode): the target is inside it, so only what is past it counts
        const skip = focusOn ? 6 : 0;
        ray.origin.copyFrom(from).addInPlace(dir.scale(skip));
        ray.direction.copyFrom(dir);
        ray.length = wantRadius + 2 - skip;
        const set = new Set(obstacles);
        const hit = scene.pickWithRay(ray, (m) => set.has(m) && m.isEnabled() && m.isVisible);
        return hit?.hit ? hit.distance + skip : Infinity;
    }

    /**
     * A view of something being edited: a little from above, and from the open side of the room. Furniture stands
     * by the walls, and seen from the wall side the camera would be squeezed against it with the arrows off screen.
     * Tries the current direction first, then turns a step at a time to either side.
     */
    function viewOf(goal: Vector3): { alpha: number; beta: number } {
        const beta = Math.min(camera.beta, FOCUS_BETA);
        const enough = Math.min(wantRadius, FOCUS_ROOM);
        let best = { alpha: camera.alpha, room: -1 };
        for (const step of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6]) {
            const alpha = camera.alpha + (step * Math.PI) / 6;
            const room = Math.min(freeDistance(alpha, beta, goal), wantRadius);
            if (room >= enough) return { alpha, beta };
            if (room > best.room) best = { alpha, room };
        }
        return { alpha: best.alpha, beta };
    }

    return {
        camera,
        get isCloseUp() {
            return close;
        },
        drag(dx, dy) {
            turnTo = null;
            sinceDrag = 0;
            camera.alpha -= dx * 0.006;
            camera.beta = Math.min(camera.upperBetaLimit!, Math.max(camera.lowerBetaLimit!, camera.beta - dy * 0.005));
            sinceCheck = 1; // check walls right away
        },
        zoom(delta) {
            wantRadius = Math.min(MAX_RADIUS, Math.max(close ? 3 : MIN_RADIUS, wantRadius * Math.exp(delta * 0.0012)));
            sinceCheck = 1;
        },
        closeUp(on) {
            if (on === close) return;
            close = on;
            if (on) {
                saved = { alpha: camera.alpha, beta: camera.beta, radius: wantRadius };
                wantRadius = opts.height * 0.55;
                camera.beta = 1.5;
            } else if (saved) {
                camera.alpha = saved.alpha;
                camera.beta = saved.beta;
                wantRadius = saved.radius;
                saved = null;
            }
            sinceCheck = 1;
        },
        behind(yaw) {
            const [fx, fz] = forward(yaw);
            // ArcRotate puts the camera at target + r·(cos α, ·, sin α): behind her is -forward; 25° to the side
            camera.alpha = Math.atan2(-fz, -fx) + 0.45;
            camera.beta = 1.18;
            wantRadius = 42;
            target.copyFrom(opts.chest());
            camera.target.copyFrom(target);
            sinceCheck = 1;
        },
        focus(pos) {
            focusOn = pos ? pos.clone() : null;
            turnTo = pos && obstacles.length ? viewOf(pos) : null;
            sinceCheck = 1;
        },
        setObstacles(meshes) {
            obstacles = meshes;
            sinceCheck = 1;
        },
        update(dt) {
            // follow her: the chest normally, the face in a close-up
            const goal = focusOn ?? (close ? opts.head() : opts.chest());
            const k = Math.min(1, dt * (close ? 6 : 3.5));
            target.addInPlace(goal.subtract(target).scaleInPlace(k));
            camera.target.copyFrom(target);
            if (turnTo) {
                const t = Math.min(1, dt * 4);
                camera.alpha += (turnTo.alpha - camera.alpha) * t;
                camera.beta += (turnTo.beta - camera.beta) * t;
                if (Math.abs(turnTo.alpha - camera.alpha) < 0.003 && Math.abs(turnTo.beta - camera.beta) < 0.003) turnTo = null;
            }
            // walls: checked a few times a second (picking a whole room every frame costs too much)
            sinceCheck += dt;
            if (sinceCheck > 0.12 && obstacles.length) {
                sinceCheck = 0;
                blockAt = freeDistance();
            }
            const allowed = Math.max(close ? 2 : 3, Math.min(wantRadius, blockAt - 1.5));
            // squeezed against a wall for a while (she sat down on a sofa by the wall, seen from behind it): turn to
            // the open side by itself, unless the person has just turned the camera there
            sinceDrag += dt;
            squeezed = !close && !turnTo && allowed < Math.min(wantRadius * 0.4, 14) ? squeezed + dt : 0;
            if (squeezed > 1.2 && sinceDrag > 4 && obstacles.length) {
                squeezed = 0;
                const view = viewOf(goal);
                if (Math.abs(view.alpha - camera.alpha) > 0.01) turnTo = view;
            }
            shownRadius += (allowed - shownRadius) * Math.min(1, dt * (allowed < shownRadius ? 14 : 4));
            camera.radius = shownRadius;
        }
    };
}
