// Her violin: a piece of furniture (a violin model, with its bow) that rests where it was put in the room, and
// that she picks up when she plays at the violin point it belongs to. The violin goes under her chin on her left
// shoulder with its neck in her left hand; the bow goes in her right hand and always crosses the strings, however
// her bowing arm moves.
//
// While she lifts it to her shoulder and lowers it again, the violin moves with her left hand (and the bow with her
// right) the way it sits in her hand when she plays; it leaves where it rested (and goes back) with a quick fade.
//
// The model's own shape tells which way is which: its longest side is the violin's length, the wider end is the
// body (the end under her chin), the strings are on the side of a material named like strings (else -Z, the front
// in MMD), and a long thin part standing apart from the rest is the bow (its heavier end is the frog she holds).
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Node } from "@babylonjs/core/node";

import type { Stage } from "../stage";
import { lastFrame, poseAt, type RestBone } from "./clipInfo";
import type { Her } from "./her";
import type { LoadedObject } from "./room";

const ease = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

export interface Part {
    meshes: AbstractMesh[];
    /** Along its length (violin: tail → scroll; bow: frog → tip), in the object's own space */
    axis: Vector3;
    /** Violin: the strings side; bow: from the stick toward the hair */
    up: Vector3;
    /** The point that goes to her chin (violin) or her right hand (bow), object space */
    grip: Vector3;
    length: number;
}

export interface Shape {
    violin: Part;
    bow: Part | null;
}

/** Vertices of some meshes in the object's own space (the root's local space) */
export function pointsOf(meshes: AbstractMesh[], rootInv: Matrix): Vector3[] {
    const out: Vector3[] = [];
    for (const m of meshes) {
        const data = m.getVerticesData(VertexBuffer.PositionKind);
        if (!data) continue;
        const toRoot = m.computeWorldMatrix(true).multiply(rootInv);
        for (let i = 0; i < data.length; i += 3) out.push(Vector3.TransformCoordinates(new Vector3(data[i]!, data[i + 1]!, data[i + 2]!), toRoot));
    }
    return out;
}

function boxOf(points: Vector3[]): { min: Vector3; max: Vector3; size: Vector3; centre: Vector3 } {
    const min = new Vector3(Infinity, Infinity, Infinity);
    const max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const p of points) {
        min.minimizeInPlace(p);
        max.maximizeInPlace(p);
    }
    return { min, max, size: max.subtract(min), centre: min.add(max).scale(0.5) };
}

const axisVector = (i: number, sign = 1): Vector3 => new Vector3(i === 0 ? sign : 0, i === 1 ? sign : 0, i === 2 ? sign : 0);
const comp = (v: Vector3, i: number): number => (i === 0 ? v.x : i === 1 ? v.y : v.z);

/** Works out which part is the violin and which the bow, and which way each one points */
export function shapeOf(obj: Pick<LoadedObject, "root" | "meshes">): Shape | null {
    obj.root.computeWorldMatrix(true);
    const rootInv = obj.root.getWorldMatrix().clone().invert();
    const parts = obj.meshes.map((m) => ({ mesh: m, box: boxOf(pointsOf([m], rootInv)) })).filter((p) => Number.isFinite(p.box.size.x));
    if (!parts.length) return null;
    // the bow: a long thin part; everything lying in its narrow column belongs to it
    const all = boxOf(parts.flatMap((p) => [p.box.min, p.box.max]));
    const longest = Math.max(all.size.x, all.size.y, all.size.z);
    const stick = parts
        .filter((p) => {
            const s = [p.box.size.x, p.box.size.y, p.box.size.z].sort((a, b) => b - a);
            return s[0]! > longest * 0.6 && s[1]! < s[0]! * 0.08;
        })
        .sort((a, b) => b.box.size.length() - a.box.size.length())[0];
    let bowMeshes: AbstractMesh[] = [];
    if (stick) {
        const along = [stick.box.size.x, stick.box.size.y, stick.box.size.z].indexOf(Math.max(stick.box.size.x, stick.box.size.y, stick.box.size.z));
        const margin = longest * 0.03;
        bowMeshes = parts
            .filter((p) => [0, 1, 2].every((i) => i === along || (comp(p.box.min, i) >= comp(stick.box.min, i) - margin && comp(p.box.max, i) <= comp(stick.box.max, i) + margin)))
            .map((p) => p.mesh);
        // a "bow" that takes everything is no bow
        if (bowMeshes.length === parts.length) bowMeshes = [];
    }
    const violinMeshes = parts.map((p) => p.mesh).filter((m) => !bowMeshes.includes(m));
    if (!violinMeshes.length) return null;

    // ---- the violin ----
    const vp = pointsOf(violinMeshes, rootInv);
    const vb = boxOf(vp);
    const dims = [vb.size.x, vb.size.y, vb.size.z];
    const along = dims.indexOf(Math.max(...dims));
    const rest = [0, 1, 2].filter((i) => i !== along);
    const thin = comp(vb.size, rest[0]!) < comp(vb.size, rest[1]!) ? rest[0]! : rest[1]!;
    const wide = rest[0] === thin ? rest[1]! : rest[0]!;
    // the body end is the wider one
    const lo = comp(vb.min, along);
    const len = comp(vb.size, along);
    const widthNear = (from: number, to: number): number => {
        let a = Infinity;
        let b = -Infinity;
        for (const p of vp) {
            const t = (comp(p, along) - lo) / len;
            if (t < from || t > to) continue;
            a = Math.min(a, comp(p, wide));
            b = Math.max(b, comp(p, wide));
        }
        return b - a;
    };
    const tailAtMin = widthNear(0, 0.2) >= widthNear(0.8, 1);
    const axis = axisVector(along, tailAtMin ? 1 : -1);
    // the strings: a material named like strings, else the model's front (-Z)
    const strings = violinMeshes.filter((m) => /xian|弦|string/i.test(m.name) || /xian|弦|string/i.test(m.material?.name ?? ""));
    let upSign = -1;
    if (strings.length) {
        const sc = boxOf(pointsOf(strings, rootInv)).centre;
        upSign = comp(sc, thin) < comp(vb.centre, thin) ? -1 : 1;
    } else if (thin !== 2) upSign = 1;
    const up = axisVector(thin, upSign);
    const tailEnd = tailAtMin ? lo + len * 0.04 : lo + len * 0.96;
    const grip = vb.centre.clone();
    grip.set(along === 0 ? tailEnd : grip.x, along === 1 ? tailEnd : grip.y, along === 2 ? tailEnd : grip.z);
    const violin: Part = { meshes: violinMeshes, axis, up, grip, length: len };

    // ---- the bow ----
    let bow: Part | null = null;
    if (bowMeshes.length) {
        const bp = pointsOf(bowMeshes, rootInv);
        const bb = boxOf(bp);
        const bd = [bb.size.x, bb.size.y, bb.size.z];
        const bAlong = bd.indexOf(Math.max(...bd));
        const bLo = comp(bb.min, bAlong);
        const bLen = comp(bb.size, bAlong);
        // the frog is the heavier end
        let nearLo = 0;
        let nearHi = 0;
        for (const p of bp) {
            const t = (comp(p, bAlong) - bLo) / bLen;
            if (t < 0.15) nearLo++;
            else if (t > 0.85) nearHi++;
        }
        const frogAtMin = nearLo > nearHi;
        const bAxis = axisVector(bAlong, frogAtMin ? 1 : -1);
        const others = [0, 1, 2].filter((i) => i !== bAlong);
        const bSide = comp(bb.size, others[0]!) >= comp(bb.size, others[1]!) ? others[0]! : others[1]!;
        // the hair side: where the frog sticks out from the stick (the stick runs along the far end)
        let frogSide = 0;
        let frogCount = 0;
        for (const p of bp) {
            const t = (comp(p, bAlong) - bLo) / bLen;
            if (frogAtMin ? t < 0.12 : t > 0.88) {
                frogSide += comp(p, bSide);
                frogCount++;
            }
        }
        let tipSide = 0;
        let tipCount = 0;
        for (const p of bp) {
            const t = (comp(p, bAlong) - bLo) / bLen;
            if (t > 0.3 && t < 0.7) {
                tipSide += comp(p, bSide);
                tipCount++;
            }
        }
        const hairSign = frogCount && tipCount && frogSide / frogCount < tipSide / tipCount ? -1 : 1;
        const frogEnd = frogAtMin ? bLo + bLen * 0.06 : bLo + bLen * 0.94;
        const bGrip = bb.centre.clone();
        bGrip.set(bAlong === 0 ? frogEnd : bGrip.x, bAlong === 1 ? frogEnd : bGrip.y, bAlong === 2 ? frogEnd : bGrip.z);
        bow = { meshes: bowMeshes, axis: bAxis, up: axisVector(bSide, hairSign), grip: bGrip, length: bLen };
    }
    return { violin, bow };
}

/** The rotation that turns frame (a1, a2) onto frame (b1, b2) (each pair made square first) */
export function frameRotation(a1: Vector3, a2: Vector3, b1: Vector3, b2: Vector3): Quaternion {
    const basis = (x: Vector3, y: Vector3): Matrix => {
        const xn = x.normalizeToNew();
        const yn = y.subtract(xn.scale(Vector3.Dot(y, xn))).normalize();
        const zn = Vector3.Cross(xn, yn);
        return Matrix.FromValues(xn.x, xn.y, xn.z, 0, yn.x, yn.y, yn.z, 0, zn.x, zn.y, zn.z, 0, 0, 0, 0, 1);
    };
    const from = basis(a1, a2);
    const to = basis(b1, b2);
    // row-vector convention: v_world = v_local · from⁻¹ · to
    const m = from.transpose().multiply(to);
    return Quaternion.FromRotationMatrix(m);
}

/** Where the violin and the bow go when she plays: root matrices (scale, rotation, position) */
export interface Placement {
    violin: Matrix;
    bow: Matrix | null;
}

/** Her bones that hold the violin, and which way she faces, in one space (the world, or her model's own) */
export interface Body {
    neck: Vector3;
    shoulderL: Vector3;
    wristL: Vector3;
    fingerL: Vector3;
    wristR: Vector3 | null;
    fingerR: Vector3 | null;
    fwd: Vector3;
    height: number;
}

/** The violin under her chin on her left collarbone, its neck in her left hand; the bow from her right hand over the strings */
export function onShoulder(b: Body, shape: Shape, S: Vector3): Placement {
    const up = Vector3.Up();
    const right = Vector3.Cross(up, b.fwd);
    const h = b.height;
    const chin = Vector3.Lerp(b.neck, b.shoulderL, 0.45).addInPlace(b.fwd.scale(h * 0.025)).addInPlace(up.scale(h * 0.012));
    const hand = b.wristL.add(b.fingerL.subtract(b.wristL).scale(0.5));
    const axis = hand.subtract(chin).normalize();
    // strings face up, tilted toward her right (toward the bow)
    let strings = up.subtract(axis.scale(Vector3.Dot(up, axis))).normalize();
    const side = right.subtract(axis.scale(Vector3.Dot(right, axis))).subtract(strings.scale(Vector3.Dot(right, strings))).normalize();
    const tilt = 0.3;
    strings = strings.scale(Math.cos(tilt)).add(side.scale(Math.sin(tilt))).normalize();
    const vRot = frameRotation(shape.violin.axis, shape.violin.up, axis, strings);
    const vGrip = Vector3.TransformCoordinates(shape.violin.grip.multiply(S), Matrix.FromQuaternionToRef(vRot, new Matrix()));
    const violin = Matrix.Compose(S, vRot, chin.subtract(vGrip));
    let bow: Matrix | null = null;
    if (shape.bow && b.wristR) {
        const fingerR = b.fingerR ?? b.wristR;
        const frogAt = b.wristR.add(fingerR.subtract(b.wristR).scale(0.55));
        const length = shape.violin.length * S.x;
        const bowLength = shape.bow.length * S.x;
        // the bow rests on the strings between the bridge and the end of the fingerboard, square to them, the
        // frog at her right hand; it may lean up to a string-crossing's angle from the strings toward her hand
        const along = Math.max(0.2 * length, Math.min(0.45 * length, Vector3.Dot(frogAt.subtract(chin), axis)));
        const contact = chin.add(axis.scale(along)).add(strings.scale(length * 0.025));
        const v = frogAt.subtract(contact);
        const square = v.subtract(axis.scale(Vector3.Dot(v, axis)));
        let flat = Vector3.Cross(axis, strings).normalize();
        if (Vector3.Dot(flat, square) < 0) flat = flat.scale(-1);
        const lean = Math.max(-0.45, Math.min(0.45, Math.atan2(Vector3.Dot(square, strings), Vector3.Dot(square, flat))));
        const toHand = flat.scale(Math.cos(lean)).add(strings.scale(Math.sin(lean)));
        const frog = contact.add(toHand.scale(Math.max(bowLength * 0.08, Math.min(bowLength * 0.9, Vector3.Dot(v, toHand)))));
        // hair side down on the strings
        const bRot = frameRotation(shape.bow.axis, shape.bow.up, toHand.scale(-1), strings.scale(-1));
        const bGrip = Vector3.TransformCoordinates(shape.bow.grip.multiply(S), Matrix.FromQuaternionToRef(bRot, new Matrix()));
        bow = Matrix.Compose(S, bRot, frog.subtract(bGrip));
    }
    return { violin, bow };
}

/** Part way from one root matrix to another (positions straight, rotations the short way round) */
export function blend(a: Matrix, b: Matrix, t: number): Matrix {
    if (t <= 0) return a;
    if (t >= 1) return b;
    const sa = new Vector3();
    const ra = new Quaternion();
    const pa = new Vector3();
    const sb = new Vector3();
    const rb = new Quaternion();
    const pb = new Vector3();
    a.decompose(sa, ra, pa);
    b.decompose(sb, rb, pb);
    return Matrix.Compose(Vector3.Lerp(sa, sb, t), Quaternion.Slerp(ra, rb, t), Vector3.Lerp(pa, pb, t));
}

export function setRoot(node: TransformNode, m: Matrix): void {
    const s = new Vector3();
    const r = new Quaternion();
    const p = new Vector3();
    m.decompose(s, r, p);
    node.position.copyFrom(p);
    node.rotationQuaternion = r;
    node.scaling.copyFrom(s);
}

export interface ViolinHold {
    /** 0 = resting where it was put, 1 = on her shoulder */
    readonly amount: number;
    dispose(): void;
}

/**
 * Moves the violin of the violin point she is at into her hands while she plays, and back afterwards.
 * `furniture` gives the room's placed furniture by id.
 */
export function attachViolin(stage: Stage, her: Her, furniture: () => Map<string, LoadedObject>): ViolinHold {
    const scene = stage.scene;
    const runtime = stage.model!.runtimeBones;
    const shapes = new Map<LoadedObject, Shape | null>();
    const bowNode = new TransformNode("violin-bow", scene);
    type Saved = { mesh: AbstractMesh; parent: Node | null; pos: Vector3; rot: Quaternion | null; euler: Vector3; scaling: Vector3; visibility: number };
    let held: {
        obj: LoadedObject;
        shape: Shape;
        rest: Matrix;
        restRoot: { pos: Vector3; quat: Quaternion | null; euler: Vector3 };
        saved: Saved[];
        /** Violin and bow relative to her left / right wrist, as they sit when she starts to play */
        inHand: Placement | null;
    } | null = null;
    let amount = 0;
    /** The violin fading out of / back into where it rests */
    let fading: LoadedObject | null = null;
    const unfade = (): void => {
        if (fading) for (const m of fading.meshes) m.visibility = 1;
        fading = null;
    };

    const bone = (...names: string[]) => runtime.find((b) => names.includes(b.name)) ?? null;
    const bones = {
        neck: bone("首"),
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

    const tmp = new Vector3();
    const worldPos = (b: (typeof runtime)[number] | null): Vector3 | null => {
        if (!b) return null;
        b.getWorldTranslationToRef(tmp);
        return Vector3.TransformCoordinates(tmp, stage.mesh!.getWorldMatrix());
    };
    const worldMat = (b: (typeof runtime)[number] | null): Matrix | null => (b ? Matrix.FromArray(b.worldMatrix).multiply(stage.mesh!.getWorldMatrix()) : null);

    /** Her body as it is this frame, in the world */
    function liveBody(): Body | null {
        const neck = worldPos(bones.neck);
        const shoulderL = worldPos(bones.shoulderL);
        const wristL = worldPos(bones.wristL);
        if (!neck || !shoulderL || !wristL) return null;
        const yaw = her.body.rotation.y;
        return {
            neck,
            shoulderL,
            wristL,
            fingerL: worldPos(bones.fingerL) ?? wristL,
            wristR: worldPos(bones.wristR),
            fingerR: worldPos(bones.fingerR),
            fwd: new Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)),
            height: her.height
        };
    }

    /**
     * How the violin and the bow sit in her hands when she starts playing: her pose at the end of lifting the violin
     * (or the first frame of playing), worked out from the motion file, with the violin on her shoulder there.
     */
    function handHold(shape: Shape, S: Vector3): Placement | null {
        const lift = her.mixer.animation("violinUp");
        const play = her.mixer.animation("violin");
        const anim = lift ?? play;
        if (!anim) return null;
        const pose = poseAt(restBones, anim, lift ? lastFrame(lift) : 0);
        const at = (b: (typeof runtime)[number] | null): Vector3 | null => (b ? (pose.get(b.name)?.getTranslation() ?? null) : null);
        const neck = at(bones.neck);
        const shoulderL = at(bones.shoulderL);
        const wristL = at(bones.wristL);
        if (!neck || !shoulderL || !wristL || !bones.wristL) return null;
        // her model faces -Z in its own space
        const body: Body = { neck, shoulderL, wristL, fingerL: at(bones.fingerL) ?? wristL, wristR: at(bones.wristR), fingerR: at(bones.fingerR), fwd: new Vector3(0, 0, -1), height: her.height };
        const p = onShoulder(body, shape, S);
        const handL = pose.get(bones.wristL.name)!;
        const handR = bones.wristR ? (pose.get(bones.wristR.name) ?? null) : null;
        return {
            violin: p.violin.multiply(handL.clone().invert()),
            bow: p.bow && handR ? p.bow.multiply(handR.clone().invert()) : null
        };
    }

    function setVisibility(v: number): void {
        if (!held) return;
        for (const m of held.obj.meshes) m.visibility = v;
    }

    function release(): void {
        if (!held) return;
        // back exactly as it was put, Euler angles and all, so moving it in layout mode still works
        const root = held.obj.root;
        root.position.copyFrom(held.restRoot.pos);
        root.rotationQuaternion = held.restRoot.quat ? held.restRoot.quat.clone() : null;
        root.rotation.copyFrom(held.restRoot.euler);
        for (const b of held.saved) {
            b.mesh.parent = b.parent;
            b.mesh.position.copyFrom(b.pos);
            b.mesh.rotationQuaternion = b.rot ? b.rot.clone() : null;
            if (!b.rot) b.mesh.rotation.copyFrom(b.euler);
            b.mesh.scaling.copyFrom(b.scaling);
            b.mesh.visibility = b.visibility;
        }
        for (const m of held.obj.meshes) if (!held.saved.some((b) => b.mesh === m)) m.visibility = 1;
        held = null;
    }

    function take(obj: LoadedObject, shape: Shape): void {
        const root = obj.root;
        root.computeWorldMatrix(true);
        const rest = root.getWorldMatrix().clone();
        const rootInv = rest.clone().invert();
        const saved: Saved[] = [];
        if (shape.bow) {
            for (const m of shape.bow.meshes) {
                saved.push({ mesh: m, parent: m.parent, pos: m.position.clone(), rot: m.rotationQuaternion?.clone() ?? null, euler: m.rotation.clone(), scaling: m.scaling.clone(), visibility: m.visibility });
                // keep where it is relative to the object; the bow node stands in for the object's root
                const rel = m.computeWorldMatrix(true).multiply(rootInv);
                const sc = new Vector3();
                const r = new Quaternion();
                const p = new Vector3();
                rel.decompose(sc, r, p);
                m.parent = bowNode;
                m.position.copyFrom(p);
                m.rotationQuaternion = r;
                m.scaling.copyFrom(sc);
            }
        }
        held = {
            obj,
            shape,
            rest,
            restRoot: { pos: root.position.clone(), quat: root.rotationQuaternion?.clone() ?? null, euler: root.rotation.clone() },
            saved,
            inHand: handHold(shape, root.scaling.clone())
        };
    }

    const observer = scene.onBeforeRenderObservable.add(() => {
        const a = her.activity;
        const point = a.point;
        const playing = her.mixer.has("violin");
        const at = playing && point && point.kind === "violin" && (a.phase === "enter" || a.phase === "hold" || a.phase === "exit") ? point : null;
        const obj = at?.furniture ? (furniture().get(at.furniture) ?? null) : null;
        if (held && held.obj !== obj) release();
        if (fading && fading !== obj) unfade();
        if (!obj) {
            amount = 0;
            return;
        }
        if (!shapes.has(obj)) shapes.set(obj, shapeOf(obj));
        const shape = shapes.get(obj);
        if (!shape) return;

        // the timeline: [fade at rest] → in her hands → onto her shoulder → playing → off her shoulder → in her hands → [fade]
        const withLift = her.mixer.has("violinUp") && !!held?.inHand;
        const withLower = her.mixer.has("violinDown") && !!held?.inHand;
        const p = a.progress;
        let where: "rest" | "hand" | "shoulder" = "shoulder";
        let shoulder = 1; // hand → shoulder
        let visibility = 1;
        const SWAP = 0.04;
        if (a.phase === "enter") {
            const swapAt = withLift ? SWAP : 0.5;
            const swapLen = withLift ? SWAP : 0.15;
            if (p < swapAt) {
                where = "rest";
                visibility = 1 - p / swapAt;
            } else {
                visibility = Math.min(1, (p - swapAt) / swapLen);
                where = withLift ? "hand" : "shoulder";
                if (withLift) {
                    shoulder = ease((p - 0.72) / 0.28);
                    if (shoulder > 0) where = "shoulder";
                }
            }
        } else if (a.phase === "exit") {
            const swapAt = withLower ? 1 - SWAP : 0.5;
            const swapLen = withLower ? SWAP : 0.15;
            if (p >= swapAt) {
                where = "rest";
                visibility = Math.min(1, (p - swapAt) / Math.max(1e-3, 1 - swapAt));
            } else {
                visibility = Math.min(1, (swapAt - p) / swapLen);
                where = withLower ? "hand" : "shoulder";
                if (withLower) {
                    shoulder = 1 - ease(p / 0.25);
                    if (shoulder > 0) where = "shoulder";
                }
            }
        }
        if (where === "rest") {
            amount = 0;
            release();
            // fading out of (or back into) where it rests
            for (const m of obj.meshes) m.visibility = visibility;
            fading = obj;
            return;
        }
        unfade();
        if (!held) take(obj, shape);
        if (!held) return;
        amount = where === "shoulder" ? shoulder : 0;
        setVisibility(visibility);

        const body = liveBody();
        if (!body) return;
        const S = held.obj.root.scaling;
        const onShoulderNow = onShoulder(body, shape, S);
        let violin = onShoulderNow.violin;
        let bow = onShoulderNow.bow;
        if (held.inHand && shoulder < 1) {
            const handL = worldMat(bones.wristL);
            const handR = worldMat(bones.wristR);
            if (handL) violin = blend(held.inHand.violin.multiply(handL), violin, shoulder);
            if (held.inHand.bow && handR && bow) bow = blend(held.inHand.bow.multiply(handR), bow, shoulder);
        }
        setRoot(held.obj.root, violin);
        setRoot(bowNode, bow ?? violin);
    });

    return {
        get amount() {
            return amount;
        },
        dispose() {
            scene.onBeforeRenderObservable.remove(observer);
            release();
            unfade();
            bowNode.dispose();
        }
    };
}
