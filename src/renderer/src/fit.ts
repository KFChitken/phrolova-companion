// Measures how far the pet model really reaches, so the window can grow around wings, crowns and long hair instead
// of cutting them off (sizing: shared/fit.ts, done by the main process). The skinned bounding box Babylon keeps is
// usually far too big for MMD models, so this skins the vertices of every visible part on the CPU in her current pose
// (arm pose, idle motion and physics included) and takes the extremes in her own space: height above her feet, and
// distance from the vertical axis she turns around, so turning her never cuts anything off either.
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";

import { extentChanged, type ModelExtent, type PetFrame, unionExtent } from "../../shared/fit";
import type { Motion } from "./motion";
import { framePet, type Stage } from "./stage";

/** Her own height the way the size presets measure it (stage.ts frameCamera: head bone × 1.13) */
function bodyHeight(stage: Stage): number | null {
    const head = stage.model?.runtimeBones.find((b) => b.name === "頭" || b.name === "头");
    if (!head) return null;
    const headY = head.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation().y;
    return headY > 0 ? headY * 1.13 : null;
}

/** Visible: shown, not hidden from the "隐藏部件" window, not made invisible by one of the model's own switches */
function shows(mesh: AbstractMesh): boolean {
    if (!mesh.isEnabled() || !mesh.isVisible || mesh.visibility <= 0 || mesh.getTotalVertices() === 0) return false;
    const material = mesh.material as { alpha?: number } | null;
    return !(material && typeof material.alpha === "number" && material.alpha <= 0);
}

/** How far the model reaches right now, in her own space (feet at 0, turning axis at x = z = 0); null if unknown */
export function measureModel(stage: Stage): ModelExtent | null {
    const root = stage.mesh;
    if (!root) return null;
    const toRoot = root.computeWorldMatrix(true).clone().invert();
    const rel = new Matrix();
    const v = new Vector3();
    let top = -Infinity;
    let bottom = Infinity;
    let r2 = 0;
    for (const mesh of [root, ...root.getChildMeshes(false)]) {
        if (!shows(mesh)) continue;
        const data = mesh.getPositionData(true, true) ?? mesh.getPositionData(false, false);
        if (!data) continue;
        mesh.computeWorldMatrix(true).multiplyToRef(toRoot, rel);
        for (let i = 0; i + 2 < data.length; i += 3) {
            Vector3.TransformCoordinatesFromFloatsToRef(data[i]!, data[i + 1]!, data[i + 2]!, rel, v);
            if (!Number.isFinite(v.x + v.y + v.z)) continue;
            if (v.y > top) top = v.y;
            if (v.y < bottom) bottom = v.y;
            const d = v.x * v.x + v.z * v.z;
            if (d > r2) r2 = d;
        }
    }
    if (!(top > bottom)) return null;
    const body = bodyHeight(stage) ?? top;
    return { top, bottom: Math.min(bottom, 0), radius: Math.sqrt(r2), body };
}

/**
 * Keep the pet window around the whole model: measure once the pose and physics have settled (and again a little
 * later, keeping the larger), after parts are hidden or shown, and follow the framing the main process sends back.
 */
export function attachFit(stage: Stage, motion: Motion, acting: () => boolean = () => false): { remeasure(): void } {
    const api = window.companion;
    let frame: PetFrame | null = null;
    let measured: ModelExtent | null = null;
    let timers: number[] = [];

    const apply = (f: PetFrame | null): void => {
        frame = f;
        framePet(stage, frame);
        motion.reframe();
    };
    api.onPetFrame(apply);
    // after the window changed size, show the same part of the scene in the new shape
    window.addEventListener("resize", () => {
        framePet(stage, frame);
        motion.reframe();
    });

    const measure = (fresh: boolean): void => {
        // carried, falling or landing she lifts her arms and bends her knees, and a gesture or dance takes her arms
        // out (the window makes room for those separately): measure her standing
        if (motion.held > 0.01 || motion.air > 0.01 || motion.squat > 0.01 || acting()) {
            timers.push(window.setTimeout(() => measure(fresh), 1000));
            return;
        }
        let e: ModelExtent | null = null;
        try {
            e = measureModel(stage);
        } catch (err) {
            console.warn("[fit] could not measure the model", err);
        }
        if (!e) return;
        const next = fresh ? e : unionExtent(measured, e);
        if (!extentChanged(measured, next)) return;
        measured = next;
        api.reportExtent(next);
    };
    /** Measure when she has settled (physics, idle motion), and once more later; `fresh` forgets what she reached before */
    const schedule = (fresh: boolean): void => {
        for (const t of timers) window.clearTimeout(t);
        timers = [window.setTimeout(() => measure(fresh), 2000), window.setTimeout(() => measure(false), 6000)];
    };
    schedule(false);
    return {
        remeasure: () => schedule(true)
    };
}

/** The framing the window had when it was last fitted to this model, so she starts at the right size */
export async function startFrame(stage: Stage): Promise<void> {
    const frame = await window.companion.getPetFrame().catch(() => null);
    if (frame) framePet(stage, frame);
}
