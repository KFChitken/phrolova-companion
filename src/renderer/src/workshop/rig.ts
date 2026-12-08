// Drives a loaded model from the workshop's pose: every frame each bone gets the pose's rotation and offset (rest
// where the pose leaves it alone: without an animation nothing resets the bones), expressions get their weights, the
// leg IK is on or off per bone, and the live extras go on top (blinking, looking at the camera or the mouse, the
// chest spring when the model's own chest physics is not used). While a motion plays, the motion moves the bones and
// only the extras are added.
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

import { type HandleNames, handleNames, isMainBone } from "../../../shared/bones";
import { emptyPose, type PoseData, type Quat, type Vec3 } from "../../../shared/pose";
import type { Gaze } from "../../../shared/workshop";
import { ChestDriver } from "../chest";
import { shareTurn, turnBetween, turnChain } from "./poseMath";
import type { LoadedModel } from "./scene";

const FLAG_ROTATABLE = 0x0002;
const FLAG_MOVABLE = 0x0004;
const FLAG_VISIBLE = 0x0008;
const FLAG_CONTROLLABLE = 0x0010;
const FORWARD = new Vector3(0, 0, -1); // MMD models face -Z

export interface RigBone {
    index: number;
    name: string;
    rt: IMmdRuntimeBone;
    parent: RigBone | null;
    /** Rest translation relative to the parent */
    restLocal: Vector3;
    /** Rest position in the model */
    restWorld: Vector3;
    rotatable: boolean;
    movable: boolean;
    /** Shown in the bone list and gets a dot (with 「显示全部骨骼」) */
    posable: boolean;
    /** One of the standard body bones: gets a dot by default */
    main: boolean;
    physics: boolean;
    ik: { target: RigBone; links: RigBone[] } | null;
}

export const toQuat = (q: Quaternion): Quat => [q.x, q.y, q.z, q.w];
export const fromQuat = (q: Quat): Quaternion => new Quaternion(q[0], q[1], q[2], q[3]);
export const toVec = (v: Vector3): Vec3 => [v.x, v.y, v.z];
export const fromVec = (v: Vec3): Vector3 => new Vector3(v[0], v[1], v[2]);

export class Rig {
    readonly bones: RigBone[];
    readonly byName = new Map<string, RigBone>();
    readonly morphNames: string[];
    /** The model's own hide / show switches: not expressions, kept out of poses */
    readonly switchNames: Set<string>;
    readonly handles: HandleNames;
    /** Model height (head bone's rest height), for camera framing and handle sizes */
    readonly height: number;

    pose: PoseData = emptyPose();
    /** A motion is playing: it moves the bones, the pose is not written */
    playing = false;
    switchesOn = new Set<string>();
    private hiddenParts = new Set<string>();
    autoBlink = true;
    gaze: Gaze = "fixed";
    /** Where "look at the camera / the mouse / the other one" looks, in the scene */
    gazeTarget: Vector3 | null = null;

    private blinkStart = -1;
    private nextBlink = performance.now() + 1500;
    private gazeTurn = Quaternion.Identity();
    /** What the look wrote last frame, per bone: a motion that leaves the bone alone must not get it added twice */
    private lookWritten = new Map<RigBone, { base: Quaternion; out: Quaternion }>();
    /** The simulated chest spring (see chest.ts), when the chest is not left to the model's own physics */
    private readonly chest: ChestDriver | null;
    private chestWritten = new Map<IMmdRuntimeBone, { base: Quaternion; out: Quaternion }>();
    private lastTick = -1;
    /** 边播边调: expressions set by hand on top of the motion (null: none) */
    private tweak: [number, number][] = [];
    private readonly morphIndex = new Map<string, number>();
    private readonly tmp = new Matrix();
    private readonly tmp2 = new Matrix();

    constructor(readonly loaded: LoadedModel) {
        const model = loaded.model;
        const meta = loaded.bones;
        this.bones = model.runtimeBones.map((rt, index) => {
            const m = meta[index]!;
            const rest = rt.linkedBone.getRestMatrix().getTranslation();
            const restWorld = rt.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation();
            const visible = (m.flag & FLAG_VISIBLE) !== 0 && (m.flag & FLAG_CONTROLLABLE) !== 0;
            return {
                index,
                name: rt.name,
                rt,
                parent: null,
                restLocal: rest,
                restWorld,
                rotatable: (m.flag & FLAG_ROTATABLE) !== 0,
                movable: (m.flag & FLAG_MOVABLE) !== 0,
                posable: visible && !m.physics && ((m.flag & FLAG_ROTATABLE) !== 0 || (m.flag & FLAG_MOVABLE) !== 0),
                main: isMainBone(rt.name),
                physics: m.physics,
                ik: null
            };
        });
        this.bones.forEach((b, i) => {
            const m = meta[i]!;
            b.parent = m.parent >= 0 ? (this.bones[m.parent] ?? null) : null;
            if (m.ik && this.bones[m.ik.target]) {
                b.ik = { target: this.bones[m.ik.target]!, links: m.ik.links.map((l) => this.bones[l]).filter((x): x is RigBone => !!x) };
            }
            this.byName.set(b.name, b);
        });
        this.morphNames = loaded.morphs.map((m) => m.name);
        loaded.morphs.forEach((m, i) => {
            if (!this.morphIndex.has(m.name)) this.morphIndex.set(m.name, i);
        });
        this.switchNames = new Set(loaded.parts.switches.map((s) => s.name));
        this.handles = handleNames(this.bones.map((b) => b.name));
        const head = this.handles.head ? this.byName.get(this.handles.head) : null;
        this.height = head ? Math.max(1, head.restWorld.y) : 18;

        // our writes go in after the motion (if any) and before expressions and bones are worked out
        const morph = model.morph;
        const original = morph.update.bind(morph);
        morph.update = (): void => {
            this.tick();
            original();
            this.syncPartVisibility();
        };

        const c = loaded.chest;
        const sides = c.mode === "spring" ? [c.left, c.right].map((n) => (n ? this.byName.get(n)?.rt : undefined)) : [];
        this.chest = sides.length === 2 && sides.every((b) => b) ? new ChestDriver(loaded.mesh, sides as IMmdRuntimeBone[], c.gain, Math.max(1, this.height)) : null;
        // the spring moves these bones as physics would: they are not posed by hand and never go into a saved pose
        if (this.chest) {
            for (const n of [c.left, c.right]) {
                const b = this.byName.get(n!)!;
                b.physics = true;
                b.posable = false;
            }
        }
    }

    setHiddenParts(parts: readonly string[]): void {
        this.hiddenParts = new Set(parts);
        this.syncPartVisibility();
    }

    private syncPartVisibility(): void {
        for (const [key, meshes] of this.loaded.partMeshes) {
            const shown = !this.hiddenParts.has(key);
            // A transparent outfit can still write depth and erase the body behind it.
            for (const mesh of meshes) mesh.isVisible = shown && (mesh.material?.alpha ?? 1) > 0;
        }
    }

    bone(name: string | null | undefined): RigBone | null {
        return name ? (this.byName.get(name) ?? null) : null;
    }

    /** Bones whose dots / rows show: the main body bones, or every bone that can be posed */
    shownBones(all: boolean): RigBone[] {
        return this.bones.filter((b) => b.posable && !b.ik && (all || b.main));
    }

    /** IK bones (足ＩＫ / つま先ＩＫ...) the pose can switch off */
    ikBones(): RigBone[] {
        return this.bones.filter((b) => b.ik && b.rt.ikSolverIndex >= 0);
    }

    /** Bones an IK bone turns while it is on (their own rotations are overridden) */
    ikControlled(): Set<string> {
        const off = new Set(this.pose.ikOff ?? []);
        const out = new Set<string>();
        for (const b of this.ikBones()) {
            if (off.has(b.name)) continue;
            for (const l of b.ik!.links) out.add(l.name);
        }
        return out;
    }

    // ---------- reading the model as it is drawn ----------
    // In the scene, not the model: she may stand anywhere on the floor, turned (her spot on the stage moves the whole
    // model), and everything that poses her by the mouse works in what the camera sees.

    worldPosition(b: RigBone, out = new Vector3()): Vector3 {
        b.rt.getWorldTranslationToRef(out);
        return Vector3.TransformCoordinatesToRef(out, this.loaded.mesh.getWorldMatrix(), out);
    }

    worldRotation(b: RigBone | null): Quaternion {
        const q = new Quaternion();
        if (!b) {
            this.loaded.mesh.getWorldMatrix().decompose(undefined, q);
            return q.normalize();
        }
        Matrix.FromArrayToRef(b.rt.worldMatrix, 0, this.tmp);
        this.tmp.multiplyToRef(this.loaded.mesh.getWorldMatrix(), this.tmp2);
        this.tmp2.decompose(undefined, q);
        return q.normalize();
    }

    /** The pose the model shows right now (bones as the motion left them, expressions) — 「取出这一帧」 */
    readPose(): PoseData {
        const pose = emptyPose();
        for (const b of this.bones) {
            if (b.physics) continue;
            const r = b.rt.linkedBone.rotationQuaternion;
            const t = b.rt.linkedBone.position.subtract(b.restLocal);
            const entry: PoseData["bones"][string] = { r: toQuat(r) };
            if (t.lengthSquared() > 1e-10) entry.t = toVec(t);
            pose.bones[b.name] = entry;
        }
        const morph = this.loaded.model.morph;
        for (const name of this.morphNames) {
            if (this.switchNames.has(name)) continue;
            const w = morph.getMorphWeight(name);
            if (w > 1e-4) pose.morphs[name] = w;
        }
        const off = this.ikBones().filter((b) => this.loaded.model.ikSolverStates[b.rt.ikSolverIndex] === 0).map((b) => b.name);
        if (off.length) pose.ikOff = off;
        return pose;
    }

    /**
     * 边播边调: these expressions take the place of the motion's own while it is on her (null: none). One that is no
     * longer set goes back to 0 now; the motion sets it again when its frame is worked out.
     */
    setTweak(morphs: Record<string, number> | null): void {
        const next: [number, number][] = [];
        for (const [name, w] of Object.entries(morphs ?? {})) {
            const i = this.morphIndex.get(name);
            if (i !== undefined && !this.switchNames.has(name)) next.push([i, w]);
        }
        const morph = this.loaded.model.morph;
        for (const [i] of this.tweak) {
            if (!next.some(([j]) => j === i)) morph.setMorphWeightFromIndex(i, 0);
        }
        this.tweak = next;
    }

    /** Before a motion starts: every bone back to rest and every expression to 0, so the motion starts clean */
    resetToRest(): void {
        for (const b of this.bones) {
            b.rt.linkedBone.rotationQuaternion = Quaternion.Identity();
            b.rt.linkedBone.position = b.restLocal.clone();
        }
        this.loaded.model.morph.resetMorphWeights();
        this.loaded.model.ikSolverStates.fill(1);
    }

    // ---------- every frame ----------

    private tick(): void {
        const model = this.loaded.model;
        const morph = model.morph;
        if (!this.playing) {
            const pose = this.pose;
            for (const b of this.bones) {
                const p = pose.bones[b.name];
                b.rt.linkedBone.rotationQuaternion = p ? fromQuat(p.r) : Quaternion.Identity();
                b.rt.linkedBone.position = p?.t ? b.restLocal.add(fromVec(p.t)) : b.restLocal.clone();
            }
            for (const [name, i] of this.morphIndex) {
                if (this.switchNames.has(name)) continue;
                morph.setMorphWeightFromIndex(i, pose.morphs[name] ?? 0);
            }
            const off = new Set(pose.ikOff ?? []);
            for (const b of this.ikBones()) model.ikSolverStates[b.rt.ikSolverIndex] = off.has(b.name) ? 0 : 1;
        } else {
            for (const [i, w] of this.tweak) morph.setMorphWeightFromIndex(i, w);
        }
        for (const name of this.switchNames) {
            const i = this.morphIndex.get(name);
            if (i !== undefined) morph.setMorphWeightFromIndex(i, this.switchesOn.has(name) ? 1 : 0);
        }
        this.blink();
        this.look();
        this.swayChest();
    }

    /** The chest spring's turn on top of what the pose or the motion gave the chest bones this frame */
    private swayChest(): void {
        if (!this.chest) return;
        const now = performance.now();
        const dt = this.lastTick < 0 ? 1 / 60 : (now - this.lastTick) / 1000;
        this.lastTick = now;
        const written = new Map<IMmdRuntimeBone, { base: Quaternion; out: Quaternion }>();
        for (const c of this.chest.update(dt)) {
            const cur = c.bone.linkedBone.rotationQuaternion;
            const prev = this.chestWritten.get(c.bone);
            // a motion that does not key the chest leaves last frame's result in place: start from its base again
            const base = prev && cur.equalsWithEpsilon(prev.out, 1e-6) ? prev.base : cur.clone();
            const out = base.multiply(c.turn);
            c.bone.linkedBone.rotationQuaternion = out;
            written.set(c.bone, { base, out: out.clone() });
        }
        this.chestWritten = written;
    }

    private blink(): void {
        const i = this.morphIndex.get("まばたき");
        if (i === undefined || !this.autoBlink) return;
        const now = performance.now();
        if (this.blinkStart < 0 && now >= this.nextBlink) this.blinkStart = now;
        if (this.blinkStart < 0) return;
        const t = (now - this.blinkStart) / 160;
        if (t >= 1) {
            this.blinkStart = -1;
            this.nextBlink = now + 2500 + Math.random() * 3500;
            return;
        }
        const w = t < 0.4 ? t / 0.4 : 1 - (t - 0.4) / 0.6;
        const morph = this.loaded.model.morph;
        morph.setMorphWeightFromIndex(i, Math.max(morph.getMorphWeightFromIndex(i), w));
    }

    /** Looking at the camera / the mouse: neck, head and eyes turn a little more on top of the pose */
    private look(): void {
        const chain = [this.bone(this.handles.neck), this.bone(this.handles.head), this.bone(this.handles.eyes)];
        // this frame's rotations before the look (a motion may have left a bone as the look wrote it last frame)
        const locals = chain.map((b) => {
            if (!b) return null;
            const cur = b.rt.linkedBone.rotationQuaternion;
            const prev = this.lookWritten.get(b);
            return prev && cur.equalsWithEpsilon(prev.out, 1e-6) ? prev.base.clone() : cur.clone();
        });
        this.lookWritten.clear();
        const active = this.gaze !== "fixed" && this.gazeTarget && chain[1];
        const want = active ? this.lookTurn(this.gazeTarget!, locals) : Quaternion.Identity();
        // ease toward it so following the mouse is smooth
        Quaternion.SlerpToRef(this.gazeTurn, want, 0.18, this.gazeTurn);
        if (1 - Math.abs(this.gazeTurn.w) < 1e-7) return;
        const s = shareTurn(this.gazeTurn);
        const next = turnChain(Quaternion.Identity(), locals, [s.neck, s.head, s.eyes]);
        chain.forEach((b, i) => {
            if (!b || !next[i]) return;
            b.rt.linkedBone.rotationQuaternion = next[i]!;
            this.lookWritten.set(b, { base: locals[i]!, out: next[i]!.clone() });
        });
    }

    /**
     * The turn (in the frame of the neck's parent) that makes the face point at `target`, starting from these
     * neck / head / eye rotations. Used live (looking at the camera) and by the gaze handle when posing.
     */
    lookTurn(target: Vector3, locals: (Quaternion | null)[]): Quaternion {
        const neck = this.bone(this.handles.neck);
        const head = this.bone(this.handles.head);
        const eyes = this.bone(this.handles.eyes);
        const first = neck ?? head;
        if (!first || !head) return Quaternion.Identity();
        const parentRot = this.worldRotation(first.parent);
        const from = this.worldPosition(eyes ?? head);
        const facing = locals.reduce<Quaternion>((acc, q) => (q ? acc.multiply(q) : acc), Quaternion.Identity());
        const f = FORWARD.applyRotationQuaternion(facing);
        const d = target.subtract(from).applyRotationQuaternion(Quaternion.Inverse(parentRot));
        if (d.lengthSquared() < 1e-8) return Quaternion.Identity();
        return turnBetween(f, d);
    }
}
