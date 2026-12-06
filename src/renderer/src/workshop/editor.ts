// The pose being edited: changes from the mouse, the sliders and the buttons, left / right symmetry, and undo / redo.
// Each gesture (a drag, a slider move, a button) is one undo step.
import { clonePose, cleanPose, emptyPose, mirrorName, mirrorPose, mirrorQuat, type PoseData, type Quat, samePose, type Vec3 } from "../../../shared/pose";

const MAX_UNDO = 200;

/** One person's pose with its undo history, kept while someone else on the stage is being edited */
export interface EditorState {
    pose: PoseData;
    undo: PoseData[];
    redo: PoseData[];
}

export class PoseEditor {
    pose: PoseData = emptyPose();
    symmetry = false;
    private undoStack: PoseData[] = [];
    private redoStack: PoseData[] = [];
    /** The pose when the current gesture began (null between gestures) */
    private gestureStart: PoseData | null = null;
    private listeners = new Set<(why: string) => void>();

    /** `exists` says whether the model has a bone or morph (for symmetry and mirroring) */
    constructor(private exists: (name: string) => boolean) {}

    setExists(exists: (name: string) => boolean): void {
        this.exists = exists;
    }

    onChange(cb: (why: string) => void): () => void {
        this.listeners.add(cb);
        return () => this.listeners.delete(cb);
    }

    private changed(why: string): void {
        for (const cb of this.listeners) cb(why);
    }

    // ---------- undo ----------

    /** Start of a gesture: what to go back to */
    begin(): void {
        if (!this.gestureStart) this.gestureStart = clonePose(this.pose);
    }

    /** End of a gesture: one undo step, if anything changed */
    end(): void {
        const start = this.gestureStart;
        this.gestureStart = null;
        if (!start || samePose(start, this.pose)) return;
        this.undoStack.push(start);
        if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
        this.redoStack = [];
        this.changed("end");
    }

    get canUndo(): boolean {
        return this.undoStack.length > 0;
    }
    get canRedo(): boolean {
        return this.redoStack.length > 0;
    }

    undo(): void {
        const prev = this.undoStack.pop();
        if (!prev) return;
        this.redoStack.push(clonePose(this.pose));
        this.pose = prev;
        this.changed("undo");
    }

    redo(): void {
        const next = this.redoStack.pop();
        if (!next) return;
        this.undoStack.push(clonePose(this.pose));
        this.pose = next;
        this.changed("redo");
    }

    // ---------- changes ----------

    /** Replace the whole pose (opening a file, a keyframe, resetting) as one undo step */
    replace(pose: PoseData, why = "replace"): void {
        this.begin();
        this.pose = cleanPose(pose);
        this.end();
        this.changed(why);
    }

    /** Show a pose without its own undo step (scrubbing the timeline; the scrub as a whole is one step) */
    show(pose: PoseData): void {
        this.pose = cleanPose(pose);
        this.changed("show");
    }

    /** Start over without undo (a different model was opened and the pose was carried over) */
    load(pose: PoseData): void {
        this.pose = cleanPose(pose);
        this.undoStack = [];
        this.redoStack = [];
        this.gestureStart = null;
        this.changed("load");
    }

    /** The pose and its history, to put aside while someone else is edited */
    snapshot(): EditorState {
        return { pose: this.pose, undo: this.undoStack, redo: this.redoStack };
    }

    /** Edit someone else: her pose and her own history come back */
    restore(state: EditorState): void {
        this.pose = cleanPose(state.pose);
        this.undoStack = state.undo;
        this.redoStack = state.redo;
        this.gestureStart = null;
        this.changed("load");
    }

    private other(name: string): string | null {
        const m = mirrorName(name);
        return m !== name && this.exists(m) ? m : null;
    }

    /** A bone's rotation (local, as in VPD files); with symmetry on, the other side gets the mirror image */
    setRotation(name: string, r: Quat): void {
        const entry = this.pose.bones[name] ?? { r: [0, 0, 0, 1] };
        this.pose.bones[name] = { ...entry, r: [...r] };
        const other = this.symmetry ? this.other(name) : null;
        if (other) {
            const o = this.pose.bones[other] ?? { r: [0, 0, 0, 1] };
            this.pose.bones[other] = { ...o, r: mirrorQuat(r) };
        }
        this.changed("bone");
    }

    /** A bone's offset from its rest position (センター, IK) */
    setOffset(name: string, t: Vec3): void {
        const entry = this.pose.bones[name] ?? { r: [0, 0, 0, 1] };
        this.pose.bones[name] = { ...entry, t: [...t] };
        const other = this.symmetry ? this.other(name) : null;
        if (other) {
            const o = this.pose.bones[other] ?? { r: [0, 0, 0, 1] };
            this.pose.bones[other] = { ...o, t: [-t[0], t[1], t[2]] };
        }
        this.changed("bone");
    }

    /** Back to rest: one bone (and its mirror with symmetry on) */
    resetBone(name: string): void {
        delete this.pose.bones[name];
        const other = this.symmetry ? this.other(name) : null;
        if (other) delete this.pose.bones[other];
        this.changed("bone");
    }

    setMorph(name: string, weight: number): void {
        if (weight <= 0) delete this.pose.morphs[name];
        else this.pose.morphs[name] = Math.min(1, weight);
        this.changed("morph");
    }

    setMorphs(weights: Record<string, number>, clearOthers: boolean, keep: Set<string> = new Set()): void {
        if (clearOthers) {
            for (const name of Object.keys(this.pose.morphs)) if (!keep.has(name)) delete this.pose.morphs[name];
        }
        for (const [name, w] of Object.entries(weights)) {
            if (w <= 0) delete this.pose.morphs[name];
            else this.pose.morphs[name] = Math.min(1, w);
        }
        this.changed("morph");
    }

    /** 「脚钉住」: an IK bone on or off (with symmetry, both feet) */
    setIk(name: string, on: boolean): void {
        const off = new Set(this.pose.ikOff ?? []);
        const names = [name, ...(this.symmetry && this.other(name) ? [this.other(name)!] : [])];
        for (const n of names) {
            if (on) off.delete(n);
            else off.add(n);
        }
        if (off.size) this.pose.ikOff = [...off];
        else delete this.pose.ikOff;
        this.changed("ik");
    }

    /** 「镜像整个姿势」: left and right swap */
    mirrorAll(): void {
        this.replace(mirrorPose(this.pose, this.exists), "mirror");
    }
}
