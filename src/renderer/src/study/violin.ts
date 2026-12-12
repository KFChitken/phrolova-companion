// Her violin in the study: it rests on its stand by the window (drawn live: the room's pictures were rendered
// without it), its bow hanging beside it. When she plays she lifts it to her shoulder, plays, and lowers it, with her
// own motions (举起小提琴 / 拉小提琴 / 放下小提琴.vmd), played over the standing pose underneath (stand.ts at her spot).
// The violin goes under her chin on her left collarbone with its neck in her left hand, the bow in her right hand
// over the strings (home/violin.ts works that out); lifting and lowering, they move with her hands the way they sit
// there when she starts to play, and they leave the stand (and go back) with a quick fade.
//
// The room file has them as her things (道具): 小提琴 (any violin model) and 琴弓 (the bow), baked into the room's
// space where they rest. Which way each one points comes from its own shape: its main axes (whatever way it leans on
// the stand), the violin's wider end is its body, its strings are on the side where the fingerboard lies flat and wide
// along the neck; the bow's frog is the end that sticks out to one side (the side its hair is on).
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

import type { PoseContext } from "../behavior";
import { lastFrame, poseAt, type RestBone } from "../home/clipInfo";
import { blend, type Body, onShoulder, type Part, type Placement, setRoot, type Shape } from "../home/violin";
import type { Stage } from "../stage";
import { clipPose } from "./walk";

/** The names the violin and its bow have in the room file (object names in Blender) */
export const VIOLIN_NAMES = { violin: /^(小提琴|violin)/i, bow: /^(琴弓|弓|bow)/i };

const ease = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** The violin's and the bow's meshes among the room's things (root -> __root__ -> objects) */
export function findViolin(root: TransformNode): { violin: AbstractMesh[]; bow: AbstractMesh[] } | null {
    const top = root.getChildren()[0]?.getChildren() ?? [];
    const meshesOf = (re: RegExp): AbstractMesh[] => {
        const node = top.find((n) => re.test(n.name));
        if (!node) return [];
        return [node, ...node.getDescendants(false)].filter((n): n is AbstractMesh => "getTotalVertices" in n && (n as AbstractMesh).getTotalVertices() > 0);
    };
    const violin = meshesOf(VIOLIN_NAMES.violin);
    return violin.length ? { violin, bow: meshesOf(VIOLIN_NAMES.bow) } : null;
}

/** A thing's main axes (most spread first) through its middle: its own space, however it lies */
export interface Frame {
    centre: Vector3;
    axes: [Vector3, Vector3, Vector3];
}

/** The main axes of a cloud of points (the eigenvectors of its spread, by Jacobi rotations), right-handed */
export function principalFrame(points: Vector3[]): Frame {
    const centre = Vector3.Zero();
    for (const p of points) centre.addInPlace(p);
    centre.scaleInPlace(1 / Math.max(1, points.length));
    const a = [
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0]
    ];
    for (const p of points) {
        const d = [p.x - centre.x, p.y - centre.y, p.z - centre.z];
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) a[i]![j]! += d[i]! * d[j]!;
    }
    const v = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1]
    ];
    for (let sweep = 0; sweep < 30; sweep++) {
        let off = 0;
        for (const [p, q] of [
            [0, 1],
            [0, 2],
            [1, 2]
        ] as const) {
            const apq = a[p]![q]!;
            off += Math.abs(apq);
            if (Math.abs(apq) < 1e-12) continue;
            const phi = 0.5 * Math.atan2(2 * apq, a[q]![q]! - a[p]![p]!);
            const c = Math.cos(phi);
            const s = Math.sin(phi);
            // A <- Jᵀ A J, V <- V J (J: the identity but for c, s / -s, c at p, q)
            for (let k = 0; k < 3; k++) {
                const akp = a[k]![p]!;
                const akq = a[k]![q]!;
                a[k]![p] = c * akp - s * akq;
                a[k]![q] = s * akp + c * akq;
            }
            for (let k = 0; k < 3; k++) {
                const apk = a[p]![k]!;
                const aqk = a[q]![k]!;
                a[p]![k] = c * apk - s * aqk;
                a[q]![k] = s * apk + c * aqk;
            }
            for (let k = 0; k < 3; k++) {
                const vkp = v[k]![p]!;
                const vkq = v[k]![q]!;
                v[k]![p] = c * vkp - s * vkq;
                v[k]![q] = s * vkp + c * vkq;
            }
        }
        if (off < 1e-12) break;
    }
    const order = [0, 1, 2].sort((i, j) => a[j]![j]! - a[i]![i]!);
    const col = (i: number): Vector3 => new Vector3(v[0]![i]!, v[1]![i]!, v[2]![i]!).normalize();
    const x = col(order[0]!);
    const y = col(order[1]!);
    return { centre, axes: [x, y, Vector3.Cross(x, y).normalize()] };
}

/** A frame's rotation (its own space to the world's) */
export function frameQuaternion(f: Frame): Quaternion {
    const [x, y, z] = f.axes;
    // row-vector convention: v_world = v_local · M, M's rows the axes
    return Quaternion.FromRotationMatrix(Matrix.FromValues(x.x, x.y, x.z, 0, y.x, y.y, y.z, 0, z.x, z.y, z.z, 0, 0, 0, 0, 1));
}

const local = (f: Frame, p: Vector3): Vector3 => {
    const d = p.subtract(f.centre);
    return new Vector3(Vector3.Dot(d, f.axes[0]), Vector3.Dot(d, f.axes[1]), Vector3.Dot(d, f.axes[2]));
};

/** The violin in its own frame (x its length, y its width, z its depth) */
export function violinPart(meshes: AbstractMesh[], points: Vector3[], f: Frame): Part {
    const lp = points.map((p) => local(f, p));
    const lo = Math.min(...lp.map((p) => p.x));
    const len = Math.max(...lp.map((p) => p.x)) - lo;
    const spread = (pts: Vector3[], k: "y" | "z"): number => (pts.length ? Math.max(...pts.map((p) => p[k])) - Math.min(...pts.map((p) => p[k])) : 0);
    const slice = (from: number, to: number): Vector3[] => lp.filter((p) => (p.x - lo) / len >= from && (p.x - lo) / len <= to);
    // the body end is the wider one
    const tailAtMin = spread(slice(0, 0.2), "y") >= spread(slice(0.8, 1), "y");
    const fromTail = (t: number): [number, number] => (tailAtMin ? [t - 0.05, t + 0.05] : [1 - t - 0.05, 1 - t + 0.05]);
    // the strings: along the neck the fingerboard lies flat and wide on that side, the neck's back is round and narrow
    const neck = slice(...fromTail(0.7));
    let up = new Vector3(0, 0, 1);
    if (neck.length) {
        const zLo = Math.min(...neck.map((p) => p.z));
        const zHi = Math.max(...neck.map((p) => p.z));
        const near = (edge: number): number => spread(neck.filter((p) => Math.abs(p.z - edge) < 0.2 * (zHi - zLo)), "y");
        if (near(zLo) > near(zHi)) up = new Vector3(0, 0, -1);
    }
    // where it goes under her chin: the middle of its tail end, half way through its depth at the lower bout
    const bout = slice(...fromTail(0.15));
    const grip = new Vector3(tailAtMin ? lo + len * 0.04 : lo + len * 0.96, bout.length ? (Math.min(...bout.map((p) => p.y)) + Math.max(...bout.map((p) => p.y))) / 2 : 0, bout.length ? (Math.min(...bout.map((p) => p.z)) + Math.max(...bout.map((p) => p.z))) / 2 : 0);
    return { meshes, axis: new Vector3(tailAtMin ? 1 : -1, 0, 0), up, grip, length: len };
}

/** The bow in its own frame (x its length, y the way its frog and hair stand out from the stick) */
export function bowPart(meshes: AbstractMesh[], points: Vector3[], f: Frame): Part {
    const lp = points.map((p) => local(f, p));
    const lo = Math.min(...lp.map((p) => p.x));
    const len = Math.max(...lp.map((p) => p.x)) - lo;
    const t = (p: Vector3): number => (p.x - lo) / len;
    const side = (pts: Vector3[]): number => Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y));
    // the frog is the end that sticks out sideways the most
    const frogAtMin = side(lp.filter((p) => t(p) < 0.1)) >= side(lp.filter((p) => t(p) > 0.9));
    const nearFrog = (from: number, to: number): Vector3[] => lp.filter((p) => (frogAtMin ? t(p) : 1 - t(p)) >= from && (frogAtMin ? t(p) : 1 - t(p)) <= to);
    // the stick at the very end (its button), the frog and hair out to one side of it
    const mean = (pts: Vector3[]): number => (pts.length ? pts.reduce((s, p) => s + p.y, 0) / pts.length : 0);
    const stick = mean(nearFrog(0, 0.015));
    const frog = mean(nearFrog(0.03, 0.1));
    const up = new Vector3(0, frog < stick ? -1 : 1, 0);
    const grip = new Vector3(frogAtMin ? lo + len * 0.06 : lo + len * 0.94, stick, 0);
    return { meshes, axis: new Vector3(frogAtMin ? 1 : -1, 0, 0), up, grip, length: len };
}

/** World vertices of meshes (baked into world space: their own positions) */
function worldPoints(meshes: AbstractMesh[]): Vector3[] {
    const out: Vector3[] = [];
    for (const m of meshes) {
        const data = m.getVerticesData("position");
        if (!data) continue;
        const w = m.computeWorldMatrix(true);
        for (let i = 0; i < data.length; i += 3) out.push(Vector3.TransformCoordinates(new Vector3(data[i]!, data[i + 1]!, data[i + 2]!), w));
    }
    return out;
}

/** A point of her skin: where it is at rest (her model's space) and the bone that carries it */
interface SkinPoint {
    bone: IMmdRuntimeBone;
    /** Its offset from the bone at rest */
    off: Vector3;
}

/**
 * Points of her skin (and her clothes) that `pick` keeps: each vertex goes with the bone that weighs on it most,
 * at most `max` of them (every n-th)
 */
function skinPoints(stage: Stage, pick: (bone: IMmdRuntimeBone, rest: Vector3) => boolean, max: number): SkinPoint[] {
    const root = stage.mesh;
    const runtime = stage.model?.runtimeBones ?? [];
    if (!root) return [];
    const restOf = (b: IMmdRuntimeBone): Vector3 => b.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation();
    const found: SkinPoint[] = [];
    for (const mesh of [root, ...root.getChildMeshes()]) {
        const sk = mesh.skeleton;
        const pos = mesh.getVerticesData("position");
        const idx = mesh.getVerticesData("matricesIndices");
        const wt = mesh.getVerticesData("matricesWeights");
        if (!sk || !pos || !idx || !wt) continue;
        const byIndex = sk.bones.map((bn) => runtime.find((r) => r.linkedBone === bn) ?? null);
        const rests = byIndex.map((r) => (r ? restOf(r) : null));
        for (let v = 0; v < pos.length / 3; v++) {
            let bi = -1;
            let bw = 0;
            for (let k = 0; k < 4; k++) {
                if (wt[v * 4 + k]! > bw) {
                    bw = wt[v * 4 + k]!;
                    bi = idx[v * 4 + k]!;
                }
            }
            const bone = byIndex[bi];
            const rest = rests[bi];
            if (!bone || !rest) continue;
            const p = new Vector3(pos[v * 3]!, pos[v * 3 + 1]!, pos[v * 3 + 2]!);
            if (pick(bone, p)) found.push({ bone, off: p.subtract(rest) });
        }
    }
    const step = Math.max(1, Math.ceil(found.length / max));
    return found.filter((_, i) => i % step === 0);
}

/** The violin's top and back over its lower part, on a grid along it (x) and across it (y), in its own frame */
export interface Heights {
    cell: number;
    /** Along it from its tail end (0) to its scroll (1), for an x in its frame */
    fromTail(x: number): number;
    at(x: number, y: number): { top: number; back: number } | undefined;
    /** Which way its own z is up (the strings' side) */
    up: number;
}

export function heightsOf(points: Vector3[], part: Part): Heights {
    const lo = Math.min(...points.map((p) => p.x));
    const hi = Math.max(...points.map((p) => p.x));
    const len = hi - lo;
    const tailAtMin = part.axis.x > 0;
    const up = part.up.z >= 0 ? 1 : -1;
    const cell = len / 60;
    const fromTail = (x: number): number => (tailAtMin ? (x - lo) / len : (hi - x) / len);
    const grid = new Map<string, { top: number; back: number }>();
    const key = (x: number, y: number): string => `${Math.round(x / cell)},${Math.round(y / cell)}`;
    for (const p of points) {
        if (fromTail(p.x) > 0.4) continue;
        const z = p.z * up;
        const c = grid.get(key(p.x, p.y));
        if (c) {
            c.top = Math.max(c.top, z);
            c.back = Math.min(c.back, z);
        } else grid.set(key(p.x, p.y), { top: z, back: z });
    }
    return { cell, fromTail, at: (x, y) => grid.get(key(x, y)), up };
}

/** Where she is in playing her violin */
export type FiddlePhase = "off" | "lift" | "play" | "lower";

export interface Fiddle {
    readonly phase: FiddlePhase;
    /** How much of her pose the violin motions have (0..1) */
    readonly weight: number;
    /** 0 = the violin rests on its stand, 1 = on her shoulder */
    readonly amount: number;
    /** Lifting it, playing, and lowering it, over `seconds` in all (at least the lifting and lowering) */
    start(seconds: number): void;
    /** Plays no longer: lowers it now (if not already) */
    wrapUp(): void;
    /** Seconds until it is back on the stand and her motions have faded */
    readonly left: number;
    /** On her shoulder: how far it went up to rest on her collar, and her head bent down onto it (for checks) */
    readonly contact: { lift: number; nod: number };
    /** Where the violin's middle is now, and where it is on its stand */
    readonly at: Vector3;
    readonly rest: Vector3;
    update(dt: number): void;
    /** Her pose from the motions, over whatever is underneath (in the pose layer) */
    apply(ctx: PoseContext): void;
    /** After her bones are posed: the violin and the bow where they belong this frame */
    place(): void;
    /** Back on the stand at once */
    stop(): void;
    dispose(): void;
}

export interface FiddleClips {
    lift: MmdAnimation | null;
    play: MmdAnimation;
    lower: MmdAnimation | null;
}

/** Her motions fade in and out over this long (s) */
const BLEND = 0.4;
/** Lifting: the share of it before the violin leaves the stand (it fades out there, into her hands); lowering: after */
const SWAP = 0.04;
/** Its back this far off her collar's skin, her jaw this far into its top (the chin rest gives), in her s */
const PAD = 0.02;
const PRESS = 0.02;
/** Its tail end moved this share of the way from her neck toward her left shoulder, and this share of her height back */
const SIDE = 0.15;
const BACK = 0.01;
/** Her head bends down onto it at most this much, up at most this much (radians, neck and head together) */
const NOD_MAX = 0.6;
const NOD_UP = 0.25;

/**
 * Her violin playing in the study. `things` are the violin's and the bow's meshes (baked into world space where they
 * rest); `yaw` her body's yaw now (she faces -Z of her own space).
 */
export function createFiddle(stage: Stage, clips: FiddleClips, things: { violin: AbstractMesh[]; bow: AbstractMesh[] }, yaw: () => number): Fiddle {
    const scene = stage.scene;
    const runtime = stage.model!.runtimeBones;
    const byName = new Map<string, IMmdRuntimeBone>(runtime.map((b) => [b.name, b]));
    const bone = (...names: string[]): IMmdRuntimeBone | null => names.map((n) => byName.get(n)).find((b) => !!b) ?? null;
    const bones = {
        neck: bone("首"),
        head: bone("頭"),
        shoulderL: bone("左腕"),
        wristL: bone("左手首"),
        fingerL: bone("左中指１", "左人指１"),
        wristR: bone("右手首"),
        fingerR: bone("右中指１", "右人指１")
    };
    const restBones: RestBone[] = runtime.map((b) => {
        const t = b.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation();
        return { name: b.name, parent: b.parentBone ? runtime.indexOf(b.parentBone) : -1, rest: [t.x, t.y, t.z] };
    });
    const restOf = (b: IMmdRuntimeBone | null): Vector3 | null => (b ? b.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation() : null);
    // her height (for small offsets round her chin): a little over her head bone
    const height = (restOf(bones.head)?.y ?? 18) * 1.08;

    // ---- the violin and the bow, each on a node of its own in its own frame (rest: where it lies) ----
    const vFrame = principalFrame(worldPoints(things.violin));
    const bPoints = things.bow.length ? worldPoints(things.bow) : [];
    const bFrame = bPoints.length ? principalFrame(bPoints) : null;
    const shape: Shape = {
        violin: violinPart(things.violin, worldPoints(things.violin), vFrame),
        bow: bFrame ? bowPart(things.bow, bPoints, bFrame) : null
    };
    const rootAt = (name: string, f: Frame, meshes: AbstractMesh[]): { node: TransformNode; rest: Matrix } => {
        const node = new TransformNode(name, scene);
        node.position.copyFrom(f.centre);
        node.rotationQuaternion = frameQuaternion(f);
        node.computeWorldMatrix(true);
        for (const m of meshes) m.setParent(node);
        return { node, rest: node.getWorldMatrix().clone() };
    };
    // its top and back near its tail end, for where it touches her
    const heights = heightsOf(
        worldPoints(things.violin).map((q) => local(vFrame, q)),
        shape.violin
    );
    const vRoot = rootAt("violin", vFrame, things.violin);
    const bRoot = bFrame ? rootAt("violin-bow", bFrame, things.bow) : null;
    const ONE = new Vector3(1, 1, 1);

    const tmp = new Vector3();
    const worldPos = (b: IMmdRuntimeBone | null): Vector3 | null => {
        if (!b) return null;
        b.getWorldTranslationToRef(tmp);
        return Vector3.TransformCoordinates(tmp, stage.mesh!.getWorldMatrix());
    };
    const worldMat = (b: IMmdRuntimeBone | null): Matrix | null => (b ? Matrix.FromArray(b.worldMatrix).multiply(stage.mesh!.getWorldMatrix()) : null);
    function liveBody(): Body | null {
        const neck = worldPos(bones.neck);
        const shoulderL = worldPos(bones.shoulderL);
        const wristL = worldPos(bones.wristL);
        if (!neck || !shoulderL || !wristL) return null;
        const t = yaw();
        return { neck, shoulderL, wristL, fingerL: worldPos(bones.fingerL) ?? wristL, wristR: worldPos(bones.wristR), fingerR: worldPos(bones.fingerR), fwd: new Vector3(-Math.sin(t), 0, -Math.cos(t)), height };
    }
    /** How they sit in her hands when she starts to play (her pose there, from the motion file), relative to her wrists */
    const inHand = ((): Placement | null => {
        const anim = clips.lift ?? clips.play;
        const pose = poseAt(restBones, anim, clips.lift ? lastFrame(clips.lift) : 0);
        const at = (b: IMmdRuntimeBone | null): Vector3 | null => (b ? (pose.get(b.name)?.getTranslation() ?? null) : null);
        const neck = at(bones.neck);
        const shoulderL = at(bones.shoulderL);
        const wristL = at(bones.wristL);
        if (!neck || !shoulderL || !wristL || !bones.wristL) return null;
        const body: Body = { neck, shoulderL, wristL, fingerL: at(bones.fingerL) ?? wristL, wristR: at(bones.wristR), fingerR: at(bones.fingerR), fwd: new Vector3(0, 0, -1), height };
        const p = onShoulder(body, shape, ONE);
        const handL = pose.get(bones.wristL.name)!;
        const handR = bones.wristR ? (pose.get(bones.wristR.name) ?? null) : null;
        return { violin: p.violin.multiply(handL.clone().invert()), bow: p.bow && handR ? p.bow.multiply(handR.clone().invert()) : null };
    })();

    // ---- where it touches her: her left collarbone under it, her jaw on it ----
    // her skin round the bottom of her face (her head bone's), and round her left collarbone and shoulder (her upper
    // body's and left shoulder's, her clothes too, not her neck's): rest-space boxes round her eyes, neck and left arm
    const s = (restOf(bones.head)?.y ?? 18) / 18;
    const eyeL = restOf(bone("左目"));
    const eyeR = restOf(bone("右目"));
    const headRest = restOf(bones.head);
    const eyes = eyeL && eyeR ? eyeL.add(eyeR).scale(0.5) : headRest ? headRest.add(new Vector3(0, 1.2 * s, -0.5 * s)) : null;
    const neckRest = restOf(bones.neck);
    const armRest = restOf(bones.shoulderL);
    const COLLAR = new Set(["上半身", "上半身2", "上半身3", "左肩", "左肩C", "左腕"]);
    const jawSkin =
        eyes && bones.head
            ? skinPoints(stage, (b, p) => b === bones.head && Math.abs(p.x - eyes.x) < 1.1 * s && p.y < eyes.y - 0.3 * s && p.y > eyes.y - 2.4 * s && p.z < eyes.z + 0.8 * s, 600)
            : [];
    const collarSkin =
        eyes && neckRest && armRest
            ? skinPoints(stage, (b, p) => COLLAR.has(b.name) && p.y < neckRest.y + 0.6 * s && p.y > armRest.y - 2.5 * s && p.x > eyes.x - 0.6 * s && p.x < armRest.x + 0.8 * s && p.z < neckRest.z + 0.4 * s, 1200)
            : [];
    /** How far the violin goes up off where onShoulder puts it (along its strings' side, her units), smoothed */
    let lift = 0;
    /** Her head bent down onto it (radians, round `nodAxis`, world): her neck and head take half each */
    let nod = 0;
    const nodAxis = new Vector3(1, 0, 0);
    const boneMats = new Map<IMmdRuntimeBone, Matrix>();
    const skinNow = (pts: SkinPoint[]): Vector3[] => {
        boneMats.clear();
        const mw = stage.mesh!.getWorldMatrix();
        return pts.map((q) => {
            let m = boneMats.get(q.bone);
            if (!m) {
                m = Matrix.FromArray(q.bone.worldMatrix).multiply(mw);
                boneMats.set(q.bone, m);
            }
            return Vector3.TransformCoordinates(q.off, m);
        });
    };
    /** Her skin against the violin placed by `m`: how far up it must go to sit on her collar, and her jaw over it */
    const touch = (m: Matrix): { lift: number | null; jaw: { gap: number; at: Vector3 } | null } => {
        const inv = m.clone().invert();
        let need: number | null = null;
        for (const p of skinNow(collarSkin)) {
            const l = Vector3.TransformCoordinates(p, inv);
            const f = heights.fromTail(l.x);
            if (f < 0 || f > 0.4) continue;
            const c = heights.at(l.x, l.y);
            if (!c) continue;
            const over = l.z * heights.up - c.back;
            if (need === null || over > need) need = over;
        }
        let jaw: { gap: number; at: Vector3 } | null = null;
        for (const p of skinNow(jawSkin)) {
            const l = Vector3.TransformCoordinates(p, inv);
            const f = heights.fromTail(l.x);
            if (f < 0 || f > 0.4) continue;
            const c = heights.at(l.x, l.y);
            if (!c) continue;
            const gap = l.z * heights.up - c.top;
            if (gap > -0.6 * s && (!jaw || gap < jaw.gap)) jaw = { gap, at: p };
        }
        return { lift: need, jaw };
    };

    const seconds = (a: MmdAnimation | null): number => (a ? lastFrame(a) / 30 : 0);
    const liftLen = seconds(clips.lift);
    const lowerLen = seconds(clips.lower);
    const playFrames = Math.max(1, lastFrame(clips.play));

    let phase: FiddlePhase = "off";
    let t = 0;
    let total = 0;
    /** When the lowering starts */
    let lowerAt = 0;
    let weight = 0;
    let amount = 0;
    let anim: MmdAnimation | null = null;
    let frame = 0;
    let visible = 1;

    const setVisibility = (v: number): void => {
        if (Math.abs(v - visible) < 1e-4) return;
        visible = v;
        for (const m of [...things.violin, ...things.bow]) m.visibility = v;
    };
    const toRest = (): void => {
        setRoot(vRoot.node, vRoot.rest);
        if (bRoot) setRoot(bRoot.node, bRoot.rest);
    };

    const fiddle: Fiddle = {
        get phase() {
            return phase;
        },
        get weight() {
            return weight;
        },
        get amount() {
            return amount;
        },
        get left() {
            return phase === "off" ? 0 : Math.max(0, total - t);
        },
        get contact() {
            return { lift, nod };
        },
        get at() {
            return vRoot.node.position;
        },
        get rest() {
            return vFrame.centre;
        },
        start(s) {
            total = Math.max(s, liftLen + lowerLen + 2 * BLEND + 1);
            lowerAt = total - lowerLen - BLEND;
            t = 0;
            phase = "lift";
        },
        wrapUp() {
            if (phase === "off" || t >= lowerAt) return;
            // from where she is: lifting, lower it from her shoulder all the same
            lowerAt = t;
            total = t + lowerLen + BLEND;
        },
        update(dt) {
            if (phase === "off") return;
            t += dt;
            if (t >= total) {
                fiddle.stop();
                return;
            }
            weight = Math.min(ease(t / BLEND), ease((total - t) / BLEND));
            if (t < liftLen && t < lowerAt) {
                phase = "lift";
                anim = clips.lift;
                frame = t * 30;
            } else if (t < lowerAt) {
                phase = "play";
                anim = clips.play;
                frame = ((t - liftLen) * 30) % playFrames;
            } else {
                phase = "lower";
                anim = clips.lower ?? clips.play;
                frame = clips.lower ? Math.min(lastFrame(clips.lower), (t - lowerAt) * 30) : 0;
            }
        },
        apply(ctx) {
            if (phase === "off" || !anim || weight <= 1e-3) return;
            const pose = clipPose(anim, frame);
            for (const [name, q] of pose.rot) {
                const b = byName.get(name);
                if (b) ctx.set(b, q, weight);
            }
            for (const [name, p] of pose.move) {
                const b = byName.get(name);
                if (b) ctx.move(b, p.scale(weight));
            }
            // her head bent down onto the violin (round her neck's and her head's own joints, the same way in the world)
            const k = nod * amount;
            if (Math.abs(k) > 1e-4 && stage.mesh) {
                const toModel = stage.mesh.getWorldMatrix().clone().invert();
                const axis = Vector3.TransformNormal(nodAxis, toModel).normalize();
                for (const b of [bones.neck, bones.head]) {
                    const parent = b?.parentBone;
                    if (!b || !parent) continue;
                    const inParent = Vector3.TransformNormal(axis, Matrix.FromArray(parent.worldMatrix).invert()).normalize();
                    ctx.rotateAfter(b, Quaternion.RotationAxis(inParent, k * 0.5));
                }
            }
        },
        place() {
            if (phase === "off") {
                amount = 0;
                return;
            }
            // the timeline: [fade on the stand] → in her hands → onto her shoulder → playing → off it → in her hands → [fade]
            const withLift = !!clips.lift && !!inHand;
            const withLower = !!clips.lower && !!inHand;
            let where: "rest" | "hand" | "shoulder" = "shoulder";
            let shoulder = 1;
            let v = 1;
            if (phase === "lift") {
                const p = liftLen > 0 ? t / liftLen : 1;
                const swapAt = withLift ? SWAP : 0.3;
                if (p < swapAt) {
                    where = "rest";
                    v = 1 - p / swapAt;
                } else {
                    v = Math.min(1, (p - swapAt) / swapAt);
                    where = withLift ? "hand" : "shoulder";
                    if (withLift) {
                        shoulder = ease((p - 0.72) / 0.28);
                        if (shoulder > 0) where = "shoulder";
                    }
                }
            } else if (phase === "lower") {
                const p = lowerLen > 0 ? (t - lowerAt) / lowerLen : 1;
                const swapAt = withLower ? 1 - SWAP : 0.7;
                if (p >= swapAt) {
                    where = "rest";
                    v = Math.min(1, (p - swapAt) / Math.max(1e-3, 1 - swapAt));
                } else {
                    v = Math.min(1, (swapAt - p) / Math.max(1e-3, 1 - swapAt));
                    where = withLower ? "hand" : "shoulder";
                    if (withLower) {
                        shoulder = 1 - ease(p / 0.25);
                        if (shoulder > 0) where = "shoulder";
                    }
                }
            }
            setVisibility(v);
            if (where === "rest") {
                amount = 0;
                toRest();
                return;
            }
            amount = where === "shoulder" ? shoulder : 0;
            const body = liveBody();
            if (!body) return;
            const on0 = onShoulder(body, shape, ONE);
            // its tail end over her left collarbone (not in front of her throat): a little toward her left shoulder
            // and back toward her
            const aside = body.shoulderL.subtract(body.neck);
            aside.y = 0;
            const toSide = aside.scale(SIDE).subtract(body.fwd.scale(BACK * height));
            const shift = Matrix.Translation(toSide.x, toSide.y, toSide.z);
            const on = { violin: on0.violin.multiply(shift), bow: on0.bow ? on0.bow.multiply(shift) : null };
            // on her collarbone: up (or down) its strings' side until its back just rests on her skin there; then
            // her jaw onto it, bending her head down (or up) a little at a time, frame by frame
            const strings = Vector3.TransformNormal(new Vector3(0, 0, heights.up), on.violin).normalize();
            const felt = touch(on.violin);
            if (felt.lift !== null) lift += (Math.min(1.2 * s, Math.max(-0.4 * s, felt.lift + PAD * s)) - lift) * 0.3;
            const up = Matrix.Translation(strings.x * lift, strings.y * lift, strings.z * lift);
            let violin = on.violin.multiply(up);
            let bow = on.bow ? on.bow.multiply(up) : null;
            if (amount > 0.9 && bones.neck) {
                const jaw = touch(violin).jaw;
                const pivot = worldPos(bones.neck);
                if (jaw && pivot) {
                    const r = jaw.at.subtract(pivot);
                    const along = Vector3.Cross(r, strings.scale(-1));
                    if (along.lengthSquared() > 1e-8) nodAxis.copyFrom(along.normalize());
                    nod = Math.min(NOD_MAX, Math.max(-NOD_UP, nod + (0.5 * (jaw.gap - PRESS * s)) / Math.max(r.length(), s)));
                } else nod *= 0.95;
            }
            if (inHand && shoulder < 1) {
                const handL = worldMat(bones.wristL);
                const handR = worldMat(bones.wristR);
                if (handL) violin = blend(inHand.violin.multiply(handL), violin, shoulder);
                if (inHand.bow && handR && bow) bow = blend(inHand.bow.multiply(handR), bow, shoulder);
            }
            setRoot(vRoot.node, violin);
            if (bRoot && bow) setRoot(bRoot.node, bow);
        },
        stop() {
            phase = "off";
            weight = 0;
            amount = 0;
            lift = 0;
            nod = 0;
            anim = null;
            t = 0;
            toRest();
            setVisibility(1);
        },
        dispose() {
            fiddle.stop();
        }
    };
    return fiddle;
}
