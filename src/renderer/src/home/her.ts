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

import { CLIP_NAMES, type ClipName, METERS_TO_MMD, postureOf, type ResolvedPoint, type Vec3 } from "../../../shared/home";
import { Activity, type ActivityEvent, defaultDuration, type Goal } from "../../../shared/homeActivity";
import { createArmPoser } from "../armPose";
import { attachBehavior, type Behavior } from "../behavior";
import type { ArmPose } from "../../../shared/config";
import { centreAt, lowestCentre, walkSpeed } from "./clipInfo";
import { Mixer } from "./mixer";
import { createPoser, type PoseAmounts, type Poser } from "./poses";
import { ownRoomWalk } from "../roomWalk";
import { PACE } from "../study/walk";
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
    /** Height of the seat at a sit / piano point (world y), null = not found */
    seatTop?: (p: ResolvedPoint) => number | null;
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
    /** How far in front of a seat she stands before she sits down with her motion file (null = the usual) */
    approachDistance(kind: ResolvedPoint["kind"]): number | null;
    /** Where her body is put in the room this frame (moves with the point while she sits down / gets up) */
    readonly origin: Vec3;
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
    const LOOPS: ClipName[] = ["walk", "sitIdle", "lieIdle", "piano", "violin"];
    // her walk: her own, made for the body she is in with a room's steps (roomWalk.ts), the walk she walks with on
    // the desktop and in the study, instead of 走路.vmd; only with her motion files (without them every pose is built in)
    const fileClips = CLIP_NAMES.filter((c) => c !== "idle" && opts.clips[c]);
    const ownWalk = idlePath || fileClips.length ? ownRoomWalk(stage, "walk") : null;
    for (const name of fileClips) {
        if (name === "walk" && ownWalk) continue;
        loads.push(mixer.add(name, opts.clips[name]!, LOOPS.includes(name)));
    }
    await Promise.all(loads);
    let ownWalkSpeed: number | null = null;
    if (ownWalk && mixer.size) {
        mixer.addAnimation("walk", ownWalk.anim, true, { from: ownWalk.from, to: ownWalk.to });
        ownWalkSpeed = ownWalk.unitsPerSec;
        console.info(`[家] 走路：${ownWalk.note}`);
    }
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
            case "violin":
                return { enter: has("violinUp"), hold: has("violin") ?? has("idle"), exit: has("violinDown") };
            case "custom":
                return { enter: null, hold: p.motion && mixer.has(`custom:${p.motion}`) ? `custom:${p.motion}` : has("idle"), exit: null };
            default:
                return { enter: null, hold: has("idle"), exit: null };
        }
    };

    // ---- what her motion files do with her body ----
    // a walk's own pace: she walks a little slower than it, and the clip runs at her speed (no sliding feet). Her own
    // walk, with a room's small steps, at the study's unhurried stroll (study/walk.ts PACE): kept as quick as a walking
    // motion file's, its small steps would patter
    const walkAnim = mixer.animation("walk");
    const clipWalkSpeed = ownWalkSpeed ?? ((walkAnim && walkSpeed(walkAnim)) || null);
    const herWalkSpeed = ownWalkSpeed
        ? Math.max(PACE.min * METERS_TO_MMD, Math.min(PACE.max * METERS_TO_MMD, ownWalkSpeed * PACE.of))
        : clipWalkSpeed
          ? Math.max(10, Math.min(17, clipWalkSpeed * 0.8))
          : 13;
    // sitting down with a motion file: her hips move back from where she stood onto the seat
    const startOffset = (clip: string | null): Vec3 => {
        const a = clip ? mixer.animation(clip) : null;
        return a ? centreAt(a, "first") : [0, 0, 0];
    };
    const endOffset = (clip: string | null): Vec3 => {
        const a = clip ? mixer.animation(clip) : null;
        return a ? centreAt(a, "last") : [0, 0, 0];
    };
    // how low each sitting clip puts her hips: rest hip height + its lowest センター offset
    const legBone = stage.model!.runtimeBones.find((b) => b.name === "左足") ?? null;
    const restLeg = legBone ? legBone.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation().y : poser.hipHeight;
    const SEATED: ClipName[] = ["sitDown", "sitIdle", "standUp", "piano"];
    const seatedHips = new Map<string, number>();
    for (const c of SEATED) {
        const a = mixer.animation(c);
        if (a) seatedHips.set(c, restLeg + lowestCentre(a));
    }
    const seatCache = new Map<string, number | null>();

    const activity = new Activity({
        pos: opts.start.pos,
        yaw: opts.start.yaw,
        walkSpeed: herWalkSpeed,
        planPath: opts.planPath,
        duration: (p, which) => {
            const c = clipsFor(p)[which];
            return c ? Math.max(0.3, mixer.seconds(c)) : defaultDuration(p, which);
        }
    });

    const amounts: PoseAmounts = { walk: 0, walkPhase: 0, sit: 0, piano: 0, time: 0, lie: 0, drop: 0 };
    const origin: Vec3 = [...opts.start.pos];
    const turnY = (v: Vec3, yawDeg: number): Vec3 => {
        const w = Vector3.TransformNormal(new Vector3(v[0], 0, v[2]), Matrix.RotationY(yawDeg * DEG));
        return [w.x, 0, w.z];
    };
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
        body.position.set(origin[0], origin[1], origin[2]);
        body.rotation.y = activity.yaw * DEG;
        // lying on her back: head toward where she came from, face up, back resting at the point's height
        lieNode.rotation.x = amounts.lie * (Math.PI / 2);
        lieNode.position.y = hip - amounts.lie * (hip - restHead.y * 0.07);
        lieNode.position.z = amounts.lie * restHead.y * 0.02;
    }
    applyTransform();

    /**
     * Where her body goes this frame. Built-in poses: where the activity puts her. A sitting / lying motion file
     * moves her hips itself (back onto the seat, down onto the bed), so her body stays put relative to the seat:
     * at the start of sitting down her hips are where she stood, at the end on the seat (and the other way round
     * when she gets up).
     */
    function placeBody(phase: string, point: ResolvedPoint | null, clips: ReturnType<typeof clipsFor> | null, into: number): void {
        const pos = activity.pos;
        const settling = point && (point.kind === "sit" || point.kind === "piano" || point.kind === "lie");
        const clip = phase === "enter" ? clips?.enter : phase === "exit" ? clips?.exit : phase === "hold" ? (clips?.enter ?? null) : null;
        if (!settling || !point || !clip) {
            origin[0] = pos[0];
            origin[1] = pos[1];
            origin[2] = pos[2];
            return;
        }
        const stand = activity.standSpot;
        const hips = turnY(phase === "exit" ? endOffset(clip) : startOffset(clip), point.yaw);
        const k = 1 - into;
        // onto a bed the body rises at the start (she sits on its edge first) and comes down at the very end
        const ky = point.kind === "lie" ? 1 - ease(Math.min(1, into * 3)) : k;
        origin[0] = point.pos[0] + (stand[0] - hips[0] - point.pos[0]) * k;
        origin[1] = point.pos[1] + (stand[1] - point.pos[1]) * ky;
        origin[2] = point.pos[2] + (stand[2] - hips[2] - point.pos[2]) * k;
    }

    /** How much lower than her sitting motion she has to sit on this seat (units) */
    function seatDrop(point: ResolvedPoint): number {
        if (!opts.seatTop) return 0;
        const key = `${point.id}:${point.pos.join(",")}`;
        if (!seatCache.has(key)) seatCache.set(key, opts.seatTop(point));
        const top = seatCache.get(key);
        if (top === null || top === undefined) return 0;
        // the hip joint sits about an eighth of a leg above the seat
        const want = top - point.pos[1] + restLeg * 0.12;
        let drop = 0;
        let weight = 0;
        for (const [name, w] of mixer.weights()) {
            const h = seatedHips.get(name);
            if (h === undefined) continue;
            drop += (h - want) * w;
            weight += w;
        }
        return weight > 0 ? Math.max(-1.5, Math.min(3, drop / weight)) : 0;
    }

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
                if (mixer.has("walk")) mixer.play("walk", { rate: Math.max(0.5, Math.min(1.4, activity.speed / (clipWalkSpeed ?? 13))) });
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
            amounts.drop = sitFromFile && point ? seatDrop(point) * into : 0;
            placeBody(phase, point, clips, into);

            // ---- where she looks, and sleep ----
            // she watches you, except lying down, looking out of the window, or with her eyes on the keys
            const lookAtYou = posture !== "lie" && !((kind === "window" || kind === "piano" || kind === "violin") && phase === "hold");
            lookWeight = approach(lookWeight, lookAtYou ? 1 : 0, 3, dt);
            lyingFor = posture === "lie" && phase === "hold" ? lyingFor + dt : 0;
            behavior.setEyesClosed(lyingFor > 4);

            applyTransform();
            shadow.position.set(origin[0], origin[1] + 0.06, origin[2]);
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
            origin[0] = pos[0];
            origin[1] = pos[1];
            origin[2] = pos[2];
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
        approachDistance(kind) {
            // sitting down with a motion file starts where its hips start, in front of the seat
            if (kind !== "sit") return null;
            const clip = clipsFor({ kind } as ResolvedPoint).enter;
            if (!clip) return null;
            const off = startOffset(clip);
            const d = Math.hypot(off[0], off[2]);
            return d > 0.5 ? d : null;
        },
        get origin() {
            return origin;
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
