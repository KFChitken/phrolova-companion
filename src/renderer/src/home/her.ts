// Her, at home: where she is in the room, what she is doing (homeActivity.ts), and how that looks — her motion
// files cross-faded by the mixer, built-in poses where a file is missing, where she looks, eyes closed when she
// sleeps, a soft shadow at her feet.
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateDisc } from "@babylonjs/core/Meshes/Builders/discBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";

import { type ClipName, postureOf, type ResolvedPoint, type Vec3 } from "../../../shared/home";
import { Activity, type ActivityEvent, defaultDuration, type Goal } from "../../../shared/homeActivity";
import { createArmPoser } from "../armPose";
import { attachBehavior, type Behavior } from "../behavior";
import type { ArmPose } from "../../../shared/config";
import { Mixer } from "./mixer";
import { createPoser, type PoseAmounts, type Poser } from "./poses";
import type { Stage } from "../stage";

const DEG = Math.PI / 180;
const ease = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const approach = (v: number, target: number, rate: number, dt: number): number => v + (target - v) * Math.min(1, rate * dt);

export interface HerOptions {
    armPose: ArmPose;
    /** Her motion files, by clip */
    clips: Partial<Record<ClipName, string>>;
    /** The pet's idle motion, used for standing when there is no 站着.vmd */
    idleMotion: string | null;
    /** A path she can walk (from the nav mesh) */
    planPath: (from: Vec3, to: Vec3) => Vec3[] | null;
    /** Where she looks when she looks at you (the camera) */
    viewer: () => Vector3;
    start: { pos: Vec3; yaw: number };
}

export interface Her {
    readonly activity: Activity;
    readonly behavior: Behavior;
    readonly mixer: Mixer;
    readonly poser: Poser;
    /** Moves and turns her in the room */
    readonly body: TransformNode;
    /** Built-in pose amounts this frame (for tests) */
    readonly amounts: PoseAmounts;
    /** Tests: run her time faster (software rendering in the cloud draws a few frames a second) */
    timeScale: number;
    goTo(goal: Goal): void;
    leave(): void;
    teleport(pos: Vec3, yaw: number): void;
    /** Head and chest in world space */
    head(out?: Vector3): Vector3;
    chest(out?: Vector3): Vector3;
    /** A capsule around her body, for clicks: two ends and a radius */
    capsule(): { a: Vec3; b: Vec3; r: number };
    /** Her height when standing (units) */
    readonly height: number;
    /** Loads the VMD of a "custom" point (once) */
    prepareCustom(path: string): Promise<void>;
    onEvent(cb: (e: ActivityEvent) => void): void;
}

export async function createHer(stage: Stage, opts: HerOptions): Promise<Her> {
    const mesh = stage.mesh!;
    const scene = stage.scene;
    const body = new TransformNode("her-body", scene);
    // lying down turns her around her hips: lie (pivot at hip height) → offset (back down) → model
    const lieNode = new TransformNode("her-lie", scene);
    const offset = new TransformNode("her-offset", scene);
    lieNode.parent = body;
    offset.parent = lieNode;
    mesh.parent = offset;
    mesh.rotationQuaternion = null;
    mesh.rotation.set(0, 0, 0);

    const poser = createPoser(stage, opts.armPose);
    const hip = poser.hipHeight;
    lieNode.position.y = hip;
    offset.position.y = -hip;

    const headBone = stage.model!.runtimeBones.find((b) => b.name === "頭" || b.name === "头") ?? null;
    const centerBone = stage.model!.runtimeBones.find((b) => b.name === "上半身") ?? stage.model!.runtimeBones.find((b) => b.name === "センター") ?? null;
    const restHead = headBone ? headBone.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation() : new Vector3(0, 17, 0);
    const height = restHead.y * 1.1;

    // ---- her motion files ----
    const mixer = new Mixer(stage);
    const idlePath = opts.clips.idle ?? opts.idleMotion;
    const loads: Promise<unknown>[] = [];
    if (idlePath) loads.push(mixer.add("idle", idlePath, true));
    const LOOPS: ClipName[] = ["walk", "sitIdle", "lieIdle", "piano"];
    for (const name of ["walk", "sitDown", "sitIdle", "standUp", "lieDown", "lieIdle", "getUp", "piano"] as ClipName[]) {
        const path = opts.clips[name];
        if (path) loads.push(mixer.add(name, path, LOOPS.includes(name)));
    }
    await Promise.all(loads);
    if (mixer.size && !mixer.has("idle")) {
        // no standing motion: make one from the rest pose with her arms down
        const arms = createArmPoser(stage, opts.armPose);
        const saved = stage.model!.runtimeBones.map((b) => [b, b.linkedBone.rotationQuaternion.clone()] as const);
        arms.apply();
        const rotations = new Map(stage.model!.runtimeBones.map((b) => [b.name, b.linkedBone.rotationQuaternion.clone()]));
        for (const [b, q] of saved) b.linkedBone.rotationQuaternion = q;
        mixer.addRestPose("idle", rotations);
    }
    mixer.start();

    /** The clips that play for a kind of point: settling in, staying, getting up */
    const clipsFor = (p: ResolvedPoint): { enter: string | null; hold: string | null; exit: string | null } => {
        const has = (n: string): string | null => (mixer.has(n) ? n : null);
        switch (p.kind) {
            case "sit":
                return { enter: has("sitDown"), hold: has("sitIdle") ?? has("sitDown"), exit: has("standUp") };
            case "piano":
                return { enter: has("sitDown"), hold: has("piano") ?? has("sitIdle") ?? has("sitDown"), exit: has("standUp") };
            case "lie":
                return { enter: has("lieDown"), hold: has("lieIdle") ?? has("lieDown"), exit: has("getUp") };
            case "custom":
                return { enter: null, hold: p.motion && mixer.has(`custom:${p.motion}`) ? `custom:${p.motion}` : has("idle"), exit: null };
            default:
                return { enter: null, hold: has("idle"), exit: null };
        }
    };

    const activity = new Activity({
        pos: opts.start.pos,
        yaw: opts.start.yaw,
        planPath: opts.planPath,
        duration: (p, which) => {
            const c = clipsFor(p)[which];
            return c ? Math.max(0.3, mixer.seconds(c)) : defaultDuration(p, which);
        }
    });

    const amounts: PoseAmounts = { walk: 0, walkPhase: 0, sit: 0, piano: 0, time: 0, lie: 0 };
    let lookWeight = 1;
    let lyingFor = 0;
    const listeners: ((e: ActivityEvent) => void)[] = [];

    const behavior = attachBehavior(stage, {
        armPose: opts.armPose,
        lookAt: () => (lookWeight > 0.5 ? opts.viewer() : null),
        poseLayer: (ctx) => poser.apply(ctx, amounts)
    });

    // ---- a soft round shadow at her feet ----
    const shadowTex = new DynamicTexture("her-shadow", { width: 128, height: 128 }, scene, false);
    const g = shadowTex.getContext() as CanvasRenderingContext2D;
    const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, "rgba(0,0,0,0.85)");
    grad.addColorStop(0.55, "rgba(0,0,0,0.35)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    shadowTex.update();
    shadowTex.hasAlpha = true;
    const shadowMat = new StandardMaterial("her-shadow", scene);
    shadowMat.diffuseTexture = shadowTex;
    shadowMat.useAlphaFromDiffuseTexture = true;
    shadowMat.disableLighting = true;
    shadowMat.emissiveColor = Color3.Black();
    shadowMat.backFaceCulling = false;
    shadowMat.zOffset = -2;
    const shadow: Mesh = CreateDisc("her-shadow", { radius: restHead.y * 0.28, tessellation: 32 }, scene);
    shadow.rotation.x = Math.PI / 2;
    shadow.material = shadowMat;
    shadow.isPickable = false;
    shadow.metadata = { herShadow: true };

    function applyTransform(): void {
        body.position.set(activity.pos[0], activity.pos[1], activity.pos[2]);
        body.rotation.y = activity.yaw * DEG;
        // lying on her back: head toward where she came from, face up, back resting at the point's height
        lieNode.rotation.x = amounts.lie * (Math.PI / 2);
        lieNode.position.y = hip - amounts.lie * (hip - restHead.y * 0.07);
        lieNode.position.z = amounts.lie * restHead.y * 0.02;
    }
    applyTransform();

    let last = performance.now();
    let timeScale = 1;
    scene.onBeforeAnimationsObservable.add(
        () => {
            const now = performance.now();
            const dt = (Math.min(0.05, (now - last) / 1000) || 1 / 60) * timeScale;
            last = now;
            amounts.time += dt;
            const events = activity.update(dt);
            for (const e of events) for (const l of listeners) l(e);

            const phase = activity.phase;
            const point = activity.point;
            const kind = point?.kind ?? null;
            const posture = point && (phase === "enter" || phase === "hold" || phase === "exit") ? postureOf(point.kind) : "stand";
            const clips = point ? clipsFor(point) : null;
            // how far into the pose she is: up while settling in, 1 while there, down while getting up
            const into = phase === "enter" ? ease(activity.progress) : phase === "hold" ? 1 : phase === "exit" ? 1 - ease(activity.progress) : 0;

            // ---- motion files ----
            if (phase === "walk") {
                if (mixer.has("walk")) mixer.play("walk", { rate: Math.max(0.6, Math.min(1.4, activity.speed / 13)) });
                else mixer.play("idle");
            } else if (phase === "enter" && clips?.enter) {
                mixer.play(clips.enter, { restart: true });
                mixer.seek(clips.enter, activity.progress);
            } else if (phase === "exit" && clips?.exit) {
                mixer.play(clips.exit, { restart: true });
                mixer.seek(clips.exit, activity.progress);
            } else if ((phase === "hold" || phase === "enter" || phase === "exit") && clips?.hold) {
                mixer.play(clips.hold);
                // a held "sit down" (no 坐着.vmd) stays at its last frame
                if (clips.hold === clips.enter) mixer.seek(clips.hold, 1);
            } else {
                mixer.play("idle");
            }
            mixer.update(dt);

            // ---- built-in poses where a motion file is missing ----
            const walking = phase === "walk" && !mixer.has("walk");
            amounts.walk = approach(amounts.walk, walking ? 1 : 0, 8, dt);
            if (amounts.walk < 0.01) amounts.walk = 0;
            amounts.walkPhase += dt * (activity.speed / Math.max(1, poser.hipHeight * 0.9)) * Math.PI;
            const seated = kind === "sit" || kind === "piano";
            const sitFromFile = seated && !!(clips?.hold && clips.hold !== "idle");
            amounts.sit = seated && !sitFromFile ? into : 0;
            amounts.piano = kind === "piano" && !mixer.has("piano") ? (phase === "hold" ? approach(amounts.piano, 1, 3, dt) : into * amounts.piano) : 0;
            const lieFromFile = kind === "lie" && !!clips?.hold && clips.hold !== "idle";
            amounts.lie = kind === "lie" && !lieFromFile ? into : 0;

            // ---- where she looks, and sleep ----
            // she watches you, except lying down, looking out of the window, or with her eyes on the keys
            const lookAtYou = posture !== "lie" && !((kind === "window" || kind === "piano") && phase === "hold");
            lookWeight = approach(lookWeight, lookAtYou ? 1 : 0, 3, dt);
            lyingFor = posture === "lie" && phase === "hold" ? lyingFor + dt : 0;
            behavior.setEyesClosed(lyingFor > 4);

            applyTransform();
            shadow.position.set(activity.pos[0], activity.pos[1] + 0.06, activity.pos[2]);
        },
        undefined,
        true
    );

    const tmp = new Vector3();
    function boneWorld(bone: typeof headBone, fallback: Vector3, out: Vector3): Vector3 {
        if (!bone) return Vector3.TransformCoordinatesToRef(fallback, mesh.getWorldMatrix(), out);
        bone.getWorldTranslationToRef(tmp);
        return Vector3.TransformCoordinatesToRef(tmp, mesh.getWorldMatrix(), out);
    }

    return {
        activity,
        behavior,
        mixer,
        poser,
        body,
        amounts,
        height,
        get timeScale() {
            return timeScale;
        },
        set timeScale(v: number) {
            timeScale = Math.max(0.1, Math.min(10, v));
        },
        goTo(goal) {
            activity.goTo(goal);
        },
        leave() {
            activity.leave();
        },
        teleport(pos, yaw) {
            activity.teleport(pos, yaw);
            applyTransform();
            body.computeWorldMatrix(true);
            lieNode.computeWorldMatrix(true);
            offset.computeWorldMatrix(true);
            mesh.computeWorldMatrix(true);
            // hair and clothes start from where she is now, not from where she was
            stage.model?.initializePhysics();
        },
        head(out = new Vector3()) {
            return boneWorld(headBone, restHead, out);
        },
        chest(out = new Vector3()) {
            return boneWorld(centerBone, new Vector3(0, restHead.y * 0.75, 0), out);
        },
        capsule() {
            const top = boneWorld(headBone, restHead, new Vector3());
            const world = mesh.getWorldMatrix();
            const feet = Vector3.TransformCoordinates(new Vector3(0, restHead.y * 0.08, 0), world);
            // when she lies down her feet are where her hips were; the capsule follows her body either way
            const r = restHead.y * 0.13;
            return { a: [feet.x, feet.y, feet.z], b: [top.x, top.y + r * 0.6, top.z], r };
        },
        async prepareCustom(path) {
            const name = `custom:${path}`;
            if (!mixer.has(name) && (await mixer.add(name, path, true))) mixer.start();
        },
        onEvent(cb) {
            listeners.push(cb);
        }
    };
}

/** For callers that need the inverse world matrix of a node */
export const inverseWorld = (node: TransformNode): Matrix => node.getWorldMatrix().clone().invert();
