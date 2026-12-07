// Her chest: decide what moves it when a model loads (see shared/chest.ts for why), and drive the simulated spring
// every frame from how the chest's base actually moves in the scene (carried, falling, landing, breathing, walking,
// an idle motion...).
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { MmdModelMetadata } from "babylon-mmd/esm/Loader/mmdModelMetadata";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

import { addArmChestContact, type ContactBody, describeArmChest, type Vec3 } from "../../shared/armChest";
import { analyzeChestRig, type ChestChoice, chestGain, chestJoints, type ChestMode, ChestSpring, type ChestStrength, resolveChestMode } from "../../shared/chest";

export interface ChestSetup extends ChestChoice {
    /** Root bone of each side (the bones the spring turns) */
    left: string | null;
    right: string | null;
    /** How far the spring moves (1 = default) */
    gain: number;
    /** The chest's own joints (PMX joint indexes), when the model's own physics moves it: built MMD's way */
    joints: number[];
    /** How many of them useMmdChestJoints switched */
    mmdJoints: number;
    /** What addArmChestContact added ("" when the arms already pushed the chest, or it was left alone) */
    armContact: string;
}

/** What a model gets before anything is loaded (and when there is no model) */
export const NO_CHEST: ChestSetup = { mode: "off", why: "", left: null, right: null, gain: 1, joints: [], mmdJoints: 0, armContact: "" };

/** Rigid-body fields this changes (babylon-mmd reads them when it builds the physics) */
type MutableBody = { physicsMode: number; collisionMask: number };

/**
 * Call after loading a model and before createMmdModel. When the chest is not left to the model's own physics, its
 * rigid bodies are made to follow their bones (the spring, or nothing, moves those bones instead) and the helper
 * bodies around them stop touching anything. Hair still rests on the chest. When the model's own physics moves it,
 * the arms are let push it aside where the model does not do that already (see shared/armChest.ts). The model file is
 * never changed.
 */
export function prepareChest(
    metadata: Pick<MmdModelMetadata, "bones" | "rigidBodies" | "joints"> & Partial<Pick<MmdModelMetadata, "skeleton">>,
    requested: { mode: ChestMode; strength: ChestStrength },
    physics: boolean
): ChestSetup {
    const rig = analyzeChestRig(metadata.bones, metadata.rigidBodies, metadata.joints);
    const choice = resolveChestMode(requested.mode, rig, physics);
    if (physics && choice.mode !== "model") {
        const bodies = metadata.rigidBodies as unknown as MutableBody[];
        for (const i of rig.bodies) bodies[i]!.physicsMode = 0;
        for (const i of rig.helpers) bodies[i]!.collisionMask = 0;
        // helpers joined only to bodies that no longer move by themselves can stop being simulated as well
        for (const i of rig.anchored) bodies[i]!.physicsMode = 0;
    }
    const own = physics && choice.mode === "model";
    const joints = own ? chestJoints(rig, metadata.joints) : [];
    let armContact = "";
    const skeleton = metadata.skeleton;
    if (own && skeleton) {
        const rest = metadata.bones.map((_, i): Vec3 => {
            const bone = skeleton.bones[i];
            return bone ? (bone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation().asArray() as unknown as Vec3) : [0, 0, 0];
        });
        armContact = describeArmChest(addArmChestContact(metadata.bones, metadata.rigidBodies as unknown as ContactBody[], rig.bodies, rest));
    }
    const why = armContact ? `${choice.why}，手臂能把胸部推开（程序补的）` : choice.why;
    return { ...choice, why, left: rig.left, right: rig.right, gain: chestGain(requested.strength), joints, mmdJoints: 0, armContact };
}

/** Where babylon-mmd 1.3 keeps a model's built joints: one per PMX joint, null where it could not build one */
interface BuiltJoints {
    _physicsModel?: { _constraints?: unknown } | null;
}

/**
 * Call right after createMmdModel. babylon-mmd builds every joint with Bullet's "frame offset" on; MMD itself does
 * not use it. Hair and skirts do not mind, but a chest with wide limits and no springs (the Snowbreak template,
 * about ±60°) then settles lifted and turned 8-28° while she stands still, and keeps buzzing there. Building the
 * chest's own joints MMD's way puts it back where the model was made (2-5°); every other joint stays as it was.
 * Measured on 11 real models (pinned to babylon-mmd 1.3.0, whose private field this reads). Returns how many joints
 * it switched; setup.mmdJoints keeps that number.
 */
export function useMmdChestJoints(model: unknown, setup: ChestSetup): number {
    if (setup.joints.length === 0) return 0;
    setup.mmdJoints = 0;
    const physics = (model as BuiltJoints)._physicsModel;
    if (!physics) return 0; // built without physics
    const built = physics._constraints;
    if (!Array.isArray(built)) {
        console.warn("[胸部] 这版物理引擎找不到关节列表，胸部关节按引擎默认方式算");
        return 0;
    }
    for (const i of setup.joints) {
        const joint = built[i] as { useFrameOffset?: (on: boolean) => void } | null | undefined;
        if (typeof joint?.useFrameOffset !== "function") continue;
        joint.useFrameOffset(false);
        setup.mmdJoints++;
    }
    return setup.mmdJoints;
}

/** A jump further than this share of her height in one frame is a teleport (new room, back to the corner), not motion */
const TELEPORT = 0.25;
/** A gap longer than this (hidden, paused) restarts from rest */
const MAX_GAP = 0.25;

interface Side {
    bone: IMmdRuntimeBone;
    spring: ChestSpring;
    pos: Vector3 | null;
    vel: Vector3 | null;
}

/**
 * The simulated chest spring of one model. Each frame it reads where the base of each side was on the last frame
 * (in the scene, so moving the window, the swing while carried and the room all count), turns that into an
 * acceleration in her body's axes and returns the turn to add to each chest bone.
 */
export class ChestDriver {
    private readonly sides: Side[];
    private lastDt = 0;
    private readonly world = new Matrix();
    private readonly parentWorld = new Matrix();
    private readonly rotation = new Quaternion();
    private readonly inverse = new Quaternion();
    private readonly tmp = new Vector3();

    constructor(
        private readonly mesh: TransformNode,
        bones: IMmdRuntimeBone[],
        strength: number,
        /** Her height in scene units (for telling a teleport from a fall) */
        private readonly height: number
    ) {
        this.sides = bones.map((bone) => ({ bone, spring: new ChestSpring(strength), pos: null, vel: null }));
    }

    get bones(): IMmdRuntimeBone[] {
        return this.sides.map((s) => s.bone);
    }

    /** Start again from rest (shown again after hiding, physics restarted) */
    reset(): void {
        for (const s of this.sides) {
            s.spring.reset();
            s.pos = null;
            s.vel = null;
        }
    }

    /** Advance by dt seconds; returns the extra turn for each chest bone, in its own rest frame */
    update(dt: number): { bone: IMmdRuntimeBone; turn: Quaternion }[] {
        // the samples below are last frame's pose, so they are one frame apart by last frame's length
        const sampleDt = this.lastDt;
        this.lastDt = dt;
        if (dt > MAX_GAP) this.reset();
        const meshWorld = this.mesh.getWorldMatrix();
        return this.sides.map((s) => {
            const pos = Vector3.TransformCoordinates(s.bone.getWorldTranslationToRef(this.tmp), meshWorld);
            let accel = Vector3.Zero();
            if (s.pos && sampleDt > 0) {
                const step = pos.subtract(s.pos);
                if (step.length() > this.height * TELEPORT) {
                    s.vel = null;
                } else {
                    const vel = step.scale(1 / sampleDt);
                    if (s.vel) accel = vel.subtract(s.vel).scale(1 / sampleDt);
                    s.vel = vel;
                }
            }
            s.pos = pos;
            // into her body's axes: the parent bone's turn in the scene
            if (s.bone.parentBone) {
                s.bone.parentBone.getWorldMatrixToRef(this.parentWorld);
                this.parentWorld.multiplyToRef(meshWorld, this.world);
            } else this.world.copyFrom(meshWorld);
            this.world.decompose(undefined, this.rotation);
            Quaternion.InverseToRef(this.rotation, this.inverse);
            const local = accel.applyRotationQuaternion(this.inverse);
            const t = s.spring.step(dt, [local.x, local.y, local.z]);
            // lift turns around her left-right axis (positive = up), sway around the up axis (positive = toward her right)
            const turn = Quaternion.RotationAxis(Vector3.Up(), t.sway).multiply(Quaternion.RotationAxis(Vector3.Right(), t.lift));
            return { bone: s.bone, turn };
        });
    }
}
