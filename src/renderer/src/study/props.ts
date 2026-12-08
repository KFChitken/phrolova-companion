// What she picks up in a study: her pen, her cup and her book, drawn live (the room's pictures were rendered
// without them). Each is baked into world space where it lies on the desk; while she holds it, it is moved there
// from her pose: the pen sits in her right hand's fingers (it follows the hand bone), the cup and the book go where
// desk.ts puts them (her hands are placed round them). A room without a pen gets a plain one.
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

import { toHerSpace, type V3 } from "../../../shared/study";
import type { Stage } from "../stage";
import type { DeskPoser } from "./desk";

export type PropName = "pen" | "cup" | "book";
/** The names a prop may have in the room file (object names in Blender) */
export const PROP_NAMES: Record<PropName, RegExp> = {
    pen: /笔|钢笔|铅笔|pen|pencil/i,
    cup: /杯|茶|cup|mug|tea/i,
    book: /书|本子|book/i
};

export interface Prop {
    name: PropName;
    meshes: AbstractMesh[];
    /** Where it lies (world): its pivot (pen and book: the middle; cup: the bottom) and, for the pen, its length axis */
    pivot: Vector3;
    axis: Vector3;
    length: number;
    /** Made here (no pen in the room file) */
    made: boolean;
}

/** The props of a room: the top nodes under the loaded glTF whose names say what they are */
export function findProps(root: TransformNode): Map<PropName, AbstractMesh[]> {
    const out = new Map<PropName, AbstractMesh[]>();
    const top = root.getChildren()[0]?.getChildren() ?? []; // root -> __root__ -> objects
    for (const node of top) {
        const name = node.name;
        for (const p of Object.keys(PROP_NAMES) as PropName[]) {
            if (out.has(p) || !PROP_NAMES[p].test(name)) continue;
            const meshes = [node, ...node.getDescendants(false)].filter((n): n is AbstractMesh => "getTotalVertices" in n && (n as AbstractMesh).getTotalVertices() > 0);
            if (meshes.length) out.set(p, meshes);
            break;
        }
    }
    return out;
}

/** Bakes meshes into world space (identity transforms from here on); returns all their world vertices */
function bake(meshes: AbstractMesh[]): Vector3[] {
    const points: Vector3[] = [];
    for (const m of meshes) {
        m.computeWorldMatrix(true);
        const w = m.getWorldMatrix().clone();
        m.setParent(null);
        m.position.setAll(0);
        m.rotationQuaternion = Quaternion.Identity();
        m.scaling.setAll(1);
        (m as Mesh).bakeTransformIntoVertices(w);
        m.computeWorldMatrix(true);
        m.refreshBoundingInfo({});
        const pos = m.getVerticesData("position");
        if (pos) for (let i = 0; i < pos.length; i += 3) points.push(new Vector3(pos[i]!, pos[i + 1]!, pos[i + 2]!));
    }
    return points;
}

/** The longest direction through a set of points (power iteration on their spread) */
function mainAxis(points: Vector3[], centre: Vector3): Vector3 {
    const c = [0, 0, 0, 0, 0, 0]; // xx xy xz yy yz zz
    for (const p of points) {
        const x = p.x - centre.x;
        const y = p.y - centre.y;
        const z = p.z - centre.z;
        c[0]! += x * x;
        c[1]! += x * y;
        c[2]! += x * z;
        c[3]! += y * y;
        c[4]! += y * z;
        c[5]! += z * z;
    }
    let v = new Vector3(1, 0.3, 0.2);
    for (let i = 0; i < 24; i++) {
        v = new Vector3(c[0]! * v.x + c[1]! * v.y + c[2]! * v.z, c[1]! * v.x + c[3]! * v.y + c[4]! * v.z, c[2]! * v.x + c[4]! * v.y + c[5]! * v.z);
        const l = v.length();
        if (l < 1e-9) return new Vector3(1, 0, 0);
        v.scaleInPlace(1 / l);
    }
    return v;
}

export function prepareProp(name: PropName, meshes: AbstractMesh[], made = false): Prop {
    const points = bake(meshes);
    const min = new Vector3(Infinity, Infinity, Infinity);
    const max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const p of points) {
        min.minimizeInPlace(p);
        max.maximizeInPlace(p);
    }
    const centre = min.add(max).scale(0.5);
    const pivot = name === "cup" ? new Vector3(centre.x, min.y, centre.z) : centre;
    const axis = mainAxis(points, centre);
    let length = 0;
    for (const p of points) length = Math.max(length, Math.abs(Vector3.Dot(p.subtract(centre), axis)) * 2);
    for (const m of meshes) {
        m.isPickable = false;
        m.alwaysSelectAsActiveMesh = true; // it moves: keep it out of frustum culling's stale bounds
        // lit by her lights the way she is (no inverse-square fall-off over the room's MMD-unit distances)
        if (m.material instanceof PBRMaterial) {
            m.material.usePhysicalLightFalloff = false;
            m.material.useGLTFLightFalloff = false;
        }
    }
    return { name, meshes, pivot, axis, length, made };
}

/** A plain dark pen on the desk, for rooms without one */
export function makePen(stage: Stage, at: Vector3, yawDeg: number, unit: number): AbstractMesh {
    const pen = CreateCylinder("study-pen", { height: 0.14 * unit, diameter: 0.009 * unit, tessellation: 12 }, stage.scene);
    const mat = new PBRMaterial("study-pen", stage.scene);
    mat.albedoColor = new Color3(0.03, 0.03, 0.035);
    mat.metallic = 0.3;
    mat.roughness = 0.35;
    pen.material = mat;
    pen.position.copyFrom(at);
    pen.position.y += 0.0045 * unit;
    pen.rotation.set(Math.PI / 2, (yawDeg * Math.PI) / 180, 0);
    return pen;
}

export interface Props {
    readonly props: Map<PropName, Prop>;
    /** Where each lies, in her space (for desk.ts) */
    herSpace(origin: V3, yawDeg: number): Partial<Record<PropName, Vector3>>;
    /** Every frame, after her bones are posed */
    update(dt: number): void;
}

export function attachProps(stage: Stage, poser: () => DeskPoser | null, list: Prop[]): Props {
    const props = new Map(list.map((p) => [p.name, p] as const));
    const hand: IMmdRuntimeBone | null = stage.model?.runtimeBones.find((b) => b.name === "右手首" || b.name === "右手腕") ?? null;
    const held: Record<PropName, number> = { pen: 0, cup: 0, book: 0 };
    const tmp = { m: new Matrix(), a: new Matrix(), b: new Matrix(), q: new Quaternion(), s: new Vector3(), t: new Vector3() };

    /** Moves a prop by a world matrix (from where it lies) */
    const place = (p: Prop, m: Matrix): void => {
        m.decompose(tmp.s, tmp.q, tmp.t);
        for (const mesh of p.meshes) {
            mesh.position.copyFrom(tmp.t);
            mesh.rotationQuaternion ??= new Quaternion();
            mesh.rotationQuaternion.copyFrom(tmp.q);
            mesh.scaling.setAll(1);
        }
    };
    /** From where it lies to `at` (her space), turned by `turn` in her space */
    const toHer = (p: Prop, at: Vector3, turn: Quaternion): Matrix => {
        const H = stage.mesh!.getWorldMatrix();
        const Hr = H.getRotationMatrix();
        const inv = Hr.clone().invert();
        const r = Matrix.FromQuaternionToRef(turn, new Matrix());
        return Matrix.Translation(-p.pivot.x, -p.pivot.y, -p.pivot.z).multiply(inv).multiply(r).multiply(Matrix.Translation(at.x, at.y, at.z)).multiply(H);
    };
    /** The pen in her right hand's fingers: laid along the hand from the web of the thumb toward the desk */
    const penInHand = (p: Prop): Matrix | null => {
        const d = poser();
        const info = d?.rest.hand["右"];
        const wrist = d?.rest.wrist["右"];
        if (!hand || !info || !wrist) return null;
        const L = info.length;
        const centre = wrist
            .add(info.along.scale(0.9 * L))
            .add(info.across.scale(0.3 * L))
            .add(info.palm.scale(0.3 * L));
        // from its back end (up by the knuckles) to the tip (past the fingertips, toward the palm side)
        const dir = info.along.scale(0.62).add(info.palm.scale(0.72)).add(info.across.scale(-0.12)).normalize();
        const q = new Quaternion();
        Quaternion.FromUnitVectorsToRef(p.axis, dir, q);
        // the pen's axis may point either way along it: keep the end that was the tip... a pen is symmetric enough
        const r = Matrix.FromQuaternionToRef(q, new Matrix());
        const bone = Matrix.FromArray(hand.worldMatrix);
        const skin = Matrix.Translation(-wrist.x, -wrist.y, -wrist.z).multiply(bone).multiply(stage.mesh!.getWorldMatrix());
        // the pen is centred a little past the fingers so its tip reaches the paper
        const c = centre.add(dir.scale(p.length * 0.12));
        return Matrix.Translation(-p.pivot.x, -p.pivot.y, -p.pivot.z).multiply(r).multiply(Matrix.Translation(c.x, c.y, c.z)).multiply(skin);
    };

    const ident = Matrix.Identity();
    return {
        props,
        herSpace(origin, yawDeg) {
            const out: Partial<Record<PropName, Vector3>> = {};
            for (const [name, p] of props) {
                const h = toHerSpace(origin, yawDeg, [p.pivot.x, p.pivot.y, p.pivot.z]);
                out[name] = new Vector3(h[0], h[1], h[2]);
            }
            return out;
        },
        update(dt) {
            const d = poser();
            if (!d) return;
            const pose = d.pose;
            const want: Record<PropName, number> = { pen: pose.pen, cup: pose.cup.held, book: pose.book.held };
            for (const name of ["pen", "cup", "book"] as const) {
                // taking it and putting it down blend over a moment (her hand may not be exactly on it)
                held[name] += Math.sign(want[name] - held[name]) * Math.min(Math.abs(want[name] - held[name]), dt / 0.3);
                const p = props.get(name);
                if (!p) continue;
                if (held[name] <= 0) {
                    place(p, ident);
                    continue;
                }
                let m: Matrix | null = null;
                if (name === "pen") m = penInHand(p);
                else if (name === "cup") m = toHer(p, pose.cup.at, Quaternion.RotationAxis(Vector3.Right(), pose.cup.tilt));
                else m = toHer(p, pose.book.at, Quaternion.RotationAxis(Vector3.Right(), (pose.book.up * 65 * Math.PI) / 180));
                if (!m) continue;
                place(p, held[name] >= 1 ? m : Matrix.DecomposeLerp(ident, m, held[name]));
            }
        }
    };
}
