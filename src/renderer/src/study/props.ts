// What she picks up in a study: her pen, her cup and her book, drawn live (the room's pictures were rendered
// without them). Each is baked into world space where it lies on the desk; while she holds it, it is moved there
// from her pose: the pen sits in her right hand's fingers (it follows the hand bone, its tip kept out of the desk),
// the cup and the book go where desk.ts puts them, her hands placed round them, and then follow wherever her
// hands really got to (an arm that cannot quite reach takes the thing with it, so it never floats beside her
// fingers). A room without a pen gets a plain one. At a dressing table her comb goes in her right hand, its teeth out of
// her palm.
// Lying where it rests, a thing can be lit by the room instead of by her lamps (a room that measured the light there:
// a roof terrace's cup and notebook beside a rendered tea set under a lantern), and then keeps a little light off the
// table round itself (room.ts draws that on the stand-ins); in her hand it is lit as she is.
// When she turns a page of her book, page.ts draws the page going over (it moves with the book).
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { Material } from "@babylonjs/core/Materials/material";
import type { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { CreateLathe } from "@babylonjs/core/Meshes/Builders/latheBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Node } from "@babylonjs/core/node";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

import { THING_NEAR, THING_WHITE, type ThingLight, toHerSpace, type V3 } from "../../../shared/study";
import type { Stage } from "../stage";
import { type DeskPoser, frameRotation } from "./desk";
import { type Leaf, makeLeaf, measureLeaf } from "./page";

export type PropName = "pen" | "cup" | "book" | "comb" | "brush";
/** The names a prop may have in the room file (object names in Blender) */
export const PROP_NAMES: Record<PropName, RegExp> = {
    pen: /笔|钢笔|铅笔|pen|pencil/i,
    // a washroom's tooth mug is not her tea cup
    cup: /^(?!.*(刷牙|牙缸|漱口|tooth)).*(杯|茶|cup|mug|tea)/i,
    book: /书|本子|book/i,
    comb: /梳|comb/i,
    // her toothbrush (a washroom: wash.ts holds it)
    brush: /牙刷|toothbrush/i
};

export interface Prop {
    name: PropName;
    /** What it is called in the room's file ("" for one made here) */
    node: string;
    meshes: AbstractMesh[];
    /** Where it lies (world): its pivot (pen and book: the middle; cup: the middle of its bottom) and, for the pen, its length axis */
    pivot: Vector3;
    axis: Vector3;
    length: number;
    /** Made here (no pen in the room file) */
    made: boolean;
    /** Cup: its body's radius and height, and the way its handle points (world, level) and how far it sticks out */
    cup?: { r: number; h: number; handle: Vector3 | null; reach: number };
    /** Book: its size across its pages (w), along its spine (h) and thickness (t); `across` is level (world) */
    book?: { w: number; h: number; t: number; across: Vector3 };
    /** Book: the page she turns (one of `meshes`: it moves with the book) */
    leaf?: Leaf;
    /**
     * Pen (its axis then points to its tip): its radius where she holds it (a tenth to a quarter of the way up from
     * its tip) and of its barrel, and the way its clip sticks out (world, square to the axis), if it has one
     */
    pen?: { r: number; R: number; clip: Vector3 | null };
    /** Comb: the way its teeth point from its back (world, square to its length) */
    comb?: { teeth: Vector3 };
}

/** The shapes desk.ts places her hands by, in her space (see `toHerSpace`) */
export interface PropShapes {
    cup: { r: number; h: number; handle: Vector3 | null } | null;
    book: { w: number; h: number; t: number; across: Vector3 } | null;
    pen: { r: number; R: number; length: number } | null;
}

/** The props of a room: the top nodes under the loaded glTF whose names say what they are (`node`: that name) */
export function findProps(root: TransformNode): Map<PropName, { node: string; meshes: AbstractMesh[] }> {
    const out = new Map<PropName, { node: string; meshes: AbstractMesh[] }>();
    const top = root.getChildren()[0]?.getChildren() ?? []; // root -> __root__ -> objects
    for (const node of top) {
        const name = node.name;
        for (const p of Object.keys(PROP_NAMES) as PropName[]) {
            if (out.has(p) || !PROP_NAMES[p].test(name)) continue;
            const meshes = [node, ...node.getDescendants(false)].filter((n): n is AbstractMesh => "getTotalVertices" in n && (n as AbstractMesh).getTotalVertices() > 0);
            if (meshes.length) out.set(p, { node: name, meshes });
            break;
        }
    }
    return out;
}

/** Bakes meshes into world space (identity transforms from here on); returns all their world vertices */
function bake(meshes: AbstractMesh[]): Vector3[] {
    const points: Vector3[] = [];
    // every world matrix first: a child's (the toothbrush's bristles under its handle) depends on its parent's,
    // which is reset as it is baked
    const worlds = meshes.map((m) => m.computeWorldMatrix(true).clone());
    for (const [k, m] of meshes.entries()) {
        const w = worlds[k]!;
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

export function prepareProp(name: PropName, meshes: AbstractMesh[], made = false, node = ""): Prop {
    const points = bake(meshes);
    const min = new Vector3(Infinity, Infinity, Infinity);
    const max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const p of points) {
        min.minimizeInPlace(p);
        max.maximizeInPlace(p);
    }
    const centre = min.add(max).scale(0.5);
    let pivot = name === "cup" ? new Vector3(centre.x, min.y, centre.z) : centre;
    let axis = mainAxis(points, centre);
    let length = 0;
    for (const p of points) length = Math.max(length, Math.abs(Vector3.Dot(p.subtract(centre), axis)) * 2);
    let cup: Prop["cup"];
    let book: Prop["book"];
    if (name === "cup" && points.length) {
        const m = measureCup(points, min.y, max.y);
        pivot = m.bottom;
        cup = { r: m.r, h: max.y - min.y, handle: m.handle, reach: m.reach };
    }
    let pen: Prop["pen"];
    if (name === "pen" && points.length) {
        const m = measurePen(points, centre, axis);
        axis = m.axis;
        pen = { r: m.r, R: m.R, clip: m.clip };
    }
    if (name === "book" && points.length) {
        // it lies on the desk: the smallest level rectangle round it; across its pages is the longer side (an open
        // book is wider than tall; its spine's many points would throw a spread-based axis)
        let best = { area: Infinity, across: new Vector3(1, 0, 0), w: 0, h: 0 };
        for (let k = 0; k < 90; k++) {
            const a = (k * Math.PI) / 180;
            const c = Math.cos(a);
            const sn = Math.sin(a);
            let lo1 = Infinity;
            let hi1 = -Infinity;
            let lo2 = Infinity;
            let hi2 = -Infinity;
            for (const p of points) {
                const u = p.x * c + p.z * sn;
                const v = -p.x * sn + p.z * c;
                lo1 = Math.min(lo1, u);
                hi1 = Math.max(hi1, u);
                lo2 = Math.min(lo2, v);
                hi2 = Math.max(hi2, v);
            }
            const e1 = hi1 - lo1;
            const e2 = hi2 - lo2;
            if (e1 * e2 < best.area - 1e-9) {
                best = e1 >= e2 ? { area: e1 * e2, across: new Vector3(c, 0, sn), w: e1, h: e2 } : { area: e1 * e2, across: new Vector3(-sn, 0, c), w: e2, h: e1 };
            }
        }
        book = { w: best.w, h: best.h, t: max.y - min.y, across: best.across };
    }
    let comb: Prop["comb"];
    if (name === "comb" && points.length) comb = { teeth: measureComb(points, centre, axis) };
    for (const m of meshes) {
        m.isPickable = false;
        m.alwaysSelectAsActiveMesh = true; // it moves: keep it out of frustum culling's stale bounds
        // lit by her lights the way she is (no inverse-square fall-off over the room's MMD-unit distances)
        if (m.material instanceof PBRMaterial) {
            m.material.usePhysicalLightFalloff = false;
            m.material.useGLTFLightFalloff = false;
        }
    }
    // the page she turns: drawn in the book's paper (its lightest material, as lit as above), hidden until she turns one
    let leaf: Leaf | undefined;
    if (name === "book" && book && meshes[0]) {
        const paper = meshes
            .map((m) => m.material)
            .filter((m): m is PBRMaterial => m instanceof PBRMaterial)
            .sort((a, b) => b.albedoColor.r + b.albedoColor.g + b.albedoColor.b - (a.albedoColor.r + a.albedoColor.g + a.albedoColor.b))[0];
        leaf = makeLeaf(meshes[0].getScene(), measureLeaf(points, centre, book.across, book.w, book.h), paper ?? null, meshes[0]);
    }
    return { name, node, meshes: leaf ? [...meshes, leaf.mesh] : meshes, pivot, axis, length, made, cup, book, leaf, pen, comb };
}

/**
 * A pen from its points, turned on a lathe: the radius of each slice along it (the middle radius, so a clip does not
 * count); its narrower end is its tip; its grip is from a tenth to a quarter of the way up from there; anything
 * standing off the barrel is its clip
 */
export function measurePen(points: Vector3[], centre: Vector3, axis: Vector3): { axis: Vector3; r: number; R: number; clip: Vector3 | null } {
    const N = 20;
    let lo = Infinity;
    let hi = -Infinity;
    const at = points.map((p) => {
        const d = p.subtract(centre);
        const t = Vector3.Dot(d, axis);
        lo = Math.min(lo, t);
        hi = Math.max(hi, t);
        return { t, off: d.subtract(axis.scale(t)) };
    });
    const slices: number[][] = Array.from({ length: N }, () => []);
    for (const a of at) slices[Math.min(N - 1, Math.floor(((a.t - lo) / Math.max(hi - lo, 1e-9)) * N))]!.push(a.off.length());
    const mid = (xs: number[]): number => {
        if (!xs.length) return 0;
        const s = [...xs].sort((x, y) => x - y);
        return s[Math.floor(s.length / 2)]!;
    };
    const radius = slices.map(mid);
    const tipLow = radius[0]! <= radius[N - 1]!;
    const fromTip = tipLow ? radius : [...radius].reverse();
    const r = Math.max(...fromTip.slice(Math.round(N * 0.1), Math.round(N * 0.25)), 1e-4);
    const R = Math.max(...radius, r);
    let clip: Vector3 | null = null;
    let far = R * 1.15;
    for (const a of at) {
        const l = a.off.length();
        if (l > far) {
            far = l;
            clip = a.off.scale(1 / l);
        }
    }
    return { axis: tipLow ? axis.negate() : axis.clone(), r, R, clip };
}

/**
 * The way a comb's teeth point: its many fine teeth pull the middle of its points that way from the middle of its
 * outline, square to its length (a comb lying flat on a table: level)
 */
export function measureComb(points: Vector3[], centre: Vector3, axis: Vector3): Vector3 {
    const mean = points.reduce((a, p) => a.addInPlace(p), Vector3.Zero()).scaleInPlace(1 / Math.max(1, points.length));
    const off = mean.subtract(centre);
    off.subtractInPlace(axis.scale(Vector3.Dot(off, axis)));
    // lying flat its thickness is up: the teeth point level
    const level = new Vector3(off.x, 0, off.z);
    if (level.lengthSquared() > off.lengthSquared() * 0.25 && level.lengthSquared() > 1e-12) off.copyFrom(level);
    if (off.lengthSquared() < 1e-12) return Vector3.Cross(axis, Vector3.Up()).normalize();
    return off.normalize();
}

/**
 * A cup's body and handle from its points: the body's axis goes through the middle of its bottom (a handle is
 * seldom that low), its radius is how far the bottom reaches; whatever sticks out further is the handle
 */
export function measureCup(points: Vector3[], minY: number, maxY: number): { bottom: Vector3; r: number; handle: Vector3 | null; reach: number } {
    const h = Math.max(1e-6, maxY - minY);
    let low = points.filter((p) => p.y < minY + h * 0.12);
    if (low.length < 3) low = points;
    const lo = new Vector3(Infinity, 0, Infinity);
    const hi = new Vector3(-Infinity, 0, -Infinity);
    for (const p of low) {
        lo.x = Math.min(lo.x, p.x);
        lo.z = Math.min(lo.z, p.z);
        hi.x = Math.max(hi.x, p.x);
        hi.z = Math.max(hi.z, p.z);
    }
    const cx = (lo.x + hi.x) / 2;
    const cz = (lo.z + hi.z) / 2;
    let r = 0;
    for (const p of low) r = Math.max(r, Math.hypot(p.x - cx, p.z - cz));
    let far = 0;
    const dir = new Vector3();
    for (const p of points) {
        const d = Math.hypot(p.x - cx, p.z - cz);
        if (d > far) {
            far = d;
            dir.set(p.x - cx, 0, p.z - cz);
        }
    }
    const handle = far > r * 1.2 && dir.lengthSquared() > 0 ? dir.normalize() : null;
    return { bottom: new Vector3(cx, minY, cz), r: Math.max(r, 1e-3), handle, reach: handle ? far - r : 0 };
}

/** The bunches of flowers of a room (top nodes named 花… or flowers…) */
export const isFlowers = (name: string): boolean => /^(花|flowers?)/i.test(name);

/** A room's bunches of flowers, in a steady order (by name): each is one of the flowers she can put on her table */
export function flowerBunches(root: TransformNode): TransformNode[] {
    const top = root.getChildren()[0]?.getChildren() ?? [];
    return top.filter((n): n is TransformNode => isFlowers(n.name) && "getChildMeshes" in n).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Shows one of the bunches (-1: none) and hides the others; returns it */
export function showBunch(bunches: readonly TransformNode[], i: number): TransformNode | null {
    bunches.forEach((b, k) => b.setEnabled(k === i));
    const shown = bunches[i] ?? null;
    for (const m of shown ? [shown, ...shown.getChildMeshes(false)] : []) {
        if (!("getTotalVertices" in m)) continue;
        (m as AbstractMesh).isPickable = false;
        const mat = (m as AbstractMesh).material;
        if (mat instanceof PBRMaterial) {
            mat.usePhysicalLightFalloff = false;
            mat.useGLTFLightFalloff = false;
        }
    }
    return shown;
}

/** A bunch's vase (its material is vase_…), its stems and leaves, and its blooms: by the names of their materials */
const VASE_PART = /^(vase|jug|bottle)|瓶|罐/i;
const STEM_PART = /stem|leaf|茎|叶/i;

/**
 * Where a bunch's vase has its lip (the top of the vase, over its middle) and where its blooms are (their middle),
 * world: her hand goes there to tend them. A bunch without a vase part: a bud vase `height` tall at its origin.
 */
export function flowerSpots(node: TransformNode, unit: number, height = 0.13): { lip: V3; blooms: V3 } {
    // where the room put it (just loaded, nothing drawn yet: its world matrix, and its parents', not worked out — the
    // vase would be at its file position, unscaled, by her feet): from the top down
    const chain: Node[] = [];
    for (let n: Node | null = node; n; n = n.parent) chain.unshift(n);
    for (const n of chain) n.computeWorldMatrix(true);
    const parts = node.getChildMeshes(false).filter((m) => m.getTotalVertices() > 0);
    if ("getTotalVertices" in node && (node as AbstractMesh).getTotalVertices() > 0) parts.push(node as AbstractMesh);
    const box = (ms: AbstractMesh[]): { min: Vector3; max: Vector3 } | null => {
        if (!ms.length) return null;
        const min = new Vector3(Infinity, Infinity, Infinity);
        const max = new Vector3(-Infinity, -Infinity, -Infinity);
        for (const m of ms) {
            m.computeWorldMatrix(true);
            const b = m.getBoundingInfo().boundingBox;
            min.minimizeInPlace(b.minimumWorld);
            max.maximizeInPlace(b.maximumWorld);
        }
        return { min, max };
    };
    const name = (m: AbstractMesh): string => m.material?.name ?? m.name;
    const vase = box(parts.filter((m) => VASE_PART.test(name(m))));
    const blooms = box(parts.filter((m) => !VASE_PART.test(name(m)) && !STEM_PART.test(name(m))));
    const p = node.getAbsolutePosition();
    const lip: V3 = vase ? [(vase.min.x + vase.max.x) / 2, vase.max.y, (vase.min.z + vase.max.z) / 2] : [p.x, p.y + height * unit, p.z];
    const mid: V3 = blooms ? [(blooms.min.x + blooms.max.x) / 2, (blooms.min.y + blooms.max.y) / 2, (blooms.min.z + blooms.max.z) / 2] : [lip[0], lip[1] + 0.1 * unit, lip[2]];
    return { lip, blooms: mid };
}

/** The middle of a mesh's bounds (world) */
export function centreOf(mesh: AbstractMesh): V3 {
    mesh.computeWorldMatrix(true);
    const c = mesh.getBoundingInfo().boundingBox.centerWorld;
    return [c.x, c.y, c.z];
}

/** A plain dark pen on the desk, for rooms without one: turned on a lathe, a cone at its tip, a rounded end */
export function makePen(stage: Stage, at: Vector3, yawDeg: number, unit: number): AbstractMesh {
    // (radius, height from the tip) in metres
    const profile: [number, number][] = [
        [0, 0], [0.0008, 0.0012], [0.0033, 0.01], [0.0038, 0.015], [0.0036, 0.024], [0.004, 0.034], [0.0045, 0.035],
        [0.0045, 0.124], [0.004, 0.133], [0.003, 0.137], [0.0014, 0.1392], [0, 0.14]
    ];
    const shape = profile.map(([r, y]) => new Vector3(r * unit, (y - 0.07) * unit, 0));
    const pen = CreateLathe("study-pen", { shape, tessellation: 24 }, stage.scene);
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

// ---------- the room's light on a thing lying where it rests ----------

/** The most things lying on the desk that are given to room.ts for their shadows: round ones (a cup, as a capsule) and flat ones (a book, as a slab) */
export const MAX_THING_CAPSULES = 4;
export const MAX_THING_SLABS = 2;

/** What a thing's materials are drawn with, set each frame */
interface ThingState {
    /** The light of the lighting that is on (null: none was measured for it), and what is drawn now (it goes there over a moment) */
    want: ThingLight | null;
    sides: Float32Array;
    key: [number, number, number];
    lamp: ThingLight["lamp"];
    /** How far the lamp is from where the light was measured, squared */
    there: number;
    /** 1: lit by the room alone (lying there), 0: by her lamps (in her hand, or nothing measured); `on` eases that in and out */
    rest: number;
    on: number;
    /** How much of the shine of her lamps it keeps lying there */
    shine: number;
    /** How much brighter the key lamp burns now (a flame) */
    flame: number;
}

/**
 * A thing's material lit by the room where the thing lies: in place of the light of her lamps, the light measured
 * there from each side, and the key lamp's turning with its faces and growing toward the lamp; squeezed toward white
 * as the room's pictures are (shared/study.ts thingShade is the same sum)
 */
class ThingLightPlugin extends MaterialPluginBase {
    constructor(
        material: Material,
        private readonly state: ThingState
    ) {
        super(material, "StudyThingLight", 320, { THING_LIGHT: false }, true, true);
    }

    override getClassName(): string {
        return "StudyThingLightPlugin";
    }

    override isCompatible(shaderLanguage: ShaderLanguage): boolean {
        return shaderLanguage === ShaderLanguage.GLSL;
    }

    override prepareDefines(defines: MaterialDefines): void {
        defines["THING_LIGHT"] = true;
    }

    override getUniforms(): { ubo: { name: string; size: number; type: string; arraySize?: number }[]; fragment: string } {
        return {
            ubo: [
                { name: "tlSide", size: 4, type: "vec4", arraySize: 6 }, // rgb the light from +x -x +y -y +z -z
                { name: "tlKey", size: 4, type: "vec4" }, // rgb the key lamp's, w how far it is from where that was measured, squared
                { name: "tlLamp", size: 4, type: "vec4" }, // xyz where the lamp is (w 1) or the way to a sun (w 0)
                { name: "tlRest", size: 4, type: "vec4" } // x how much the room lights it, y its shine there, z 1: exact sRGB
            ],
            fragment: "uniform vec4 tlSide[6];\nuniform vec4 tlKey;\nuniform vec4 tlLamp;\nuniform vec4 tlRest;\n"
        };
    }

    override bindForSubMesh(uniformBuffer: UniformBuffer, _scene: unknown, engine: AbstractEngine): void {
        const s = this.state;
        const k = 1 + s.flame;
        uniformBuffer.updateFloatArray("tlSide", s.sides);
        uniformBuffer.updateFloat4("tlKey", s.key[0] * k, s.key[1] * k, s.key[2] * k, s.there);
        uniformBuffer.updateFloat4("tlLamp", s.lamp?.at[0] ?? 0, s.lamp?.at[1] ?? 1, s.lamp?.at[2] ?? 0, s.lamp && !s.lamp.sun ? 1 : 0);
        uniformBuffer.updateFloat4("tlRest", s.rest, s.shine, engine.useExactSrgbConversions ? 1 : 0, 0);
    }

    // called from the base constructor (before the fields are set): fixed code only
    override getCustomCode(shaderType: string): { [pointName: string]: string } | null {
        if (shaderType !== "fragment") return null;
        return {
            CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
#ifdef THING_LIGHT
if (tlRest.x > 0.0) {
    vec3 tlN = normalize(normalW);
    vec3 tlN2 = tlN * tlN;
    vec3 tlL = tlN2.x * (tlN.x >= 0.0 ? tlSide[0].rgb : tlSide[1].rgb) + tlN2.y * (tlN.y >= 0.0 ? tlSide[2].rgb : tlSide[3].rgb) + tlN2.z * (tlN.z >= 0.0 ? tlSide[4].rgb : tlSide[5].rgb);
    vec3 tlTo = tlLamp.w > 0.5 ? tlLamp.xyz - vPositionW : tlLamp.xyz;
    float tlD2 = max(dot(tlTo, tlTo), 1e-6);
    float tlNear = tlLamp.w > 0.5 ? min(${THING_NEAR.toFixed(1)}, tlKey.w / tlD2) : 1.0;
    tlL += tlKey.rgb * (tlNear * max(dot(tlN, tlTo * inversesqrt(tlD2)), 0.0));
    tlL *= surfaceAlbedo.rgb * ${(1 / THING_WHITE).toFixed(4)};
    // as the room's pictures show light: squeezed toward white
    vec3 tlShown = tlL / (1.0 + tlL);
    // ... and back through the material's own way to the screen
    vec3 tlCode = mix(12.92 * tlShown, 1.055 * pow(tlShown, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), tlShown));
    vec3 tlLinear = tlRest.z > 0.5 ? tlShown : pow(tlCode, vec3(2.2));
    finalDiffuse = mix(finalDiffuse, tlLinear, tlRest.x);
#ifdef SPECULARTERM
    finalSpecularScaled *= mix(1.0, tlRest.y, tlRest.x);
#endif
}
#endif
`
        };
    }
}

export interface Props {
    readonly props: Map<PropName, Prop>;
    /** Where each lies, in her space (for desk.ts) */
    herSpace(origin: V3, yawDeg: number): Partial<Record<PropName, Vector3>>;
    /** The cup's and the book's shapes, in her space */
    shapes(yawDeg: number): PropShapes;
    /** Every frame, after her bones are posed */
    update(dt: number): void;
    /**
     * The room's light on a thing where it rests (shared/study.ts thingLight) in the lighting that is on; null: none
     * was measured, it is lit as she is. Lying there it is lit by this alone, in her hand by her lamps.
     */
    setRoomLight(name: PropName, light: ThingLight | null): void;
    /** How much brighter a lamp burns now (a lantern's flame), by its name; null: steady */
    flame: ((lamp: string) => number) | null;
    /** A thing lying where the room's picture is out of focus is not drawn (sharp, it would stand out); in her hand it is */
    setBlurred(name: PropName, blurred: boolean): void;
    /**
     * The things lying where they rest in the room's light, for their shadows on the stand-ins (app space): a cup as
     * a capsule (as room.ts herCapsules), a book as a slab (x z of its middle, its bottom, its top; the way across
     * it x z, half its width, half its height). Returns how many of each, and the lamp they are lit by (null: no
     * shadow to cast)
     */
    shadows(capsules: Float32Array, slabs: Float32Array): { capsules: number; slabs: number; lamp: ThingLight["lamp"] };
}

export function attachProps(stage: Stage, poser: () => DeskPoser | null, list: Prop[]): Props {
    const props = new Map(list.map((p) => [p.name, p] as const));
    const findBone = (...names: string[]): IMmdRuntimeBone | null => stage.model?.runtimeBones.find((b) => names.includes(b.name)) ?? null;
    const hand = findBone("右手首", "右手腕");
    const wristBones: Record<"R" | "L", IMmdRuntimeBone | null> = { R: hand, L: findBone("左手首", "左手腕") };
    const held: Record<PropName, number> = { pen: 0, cup: 0, book: 0, comb: 0, brush: 0 };
    const tmp = { m: new Matrix(), a: new Matrix(), b: new Matrix(), q: new Quaternion(), s: new Vector3(), t: new Vector3() };
    // the room's light on the things lying there
    const lit = new Map<PropName, ThingState>();
    const litMaterials = new Map<Material, ThingState>();
    const blurred = new Set<PropName>();
    /** The things taken out of the picture here (lying where it is out of focus): nothing else's drawing is touched */
    const leftOut = new Set<PropName>();
    let flame: ((lamp: string) => number) | null = null;
    const luma = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    /** Each frame: every thing's light goes toward its lighting's, and from the room's to her lamps' as she takes it up */
    const lightThings = (dt: number): void => {
        const k = 1 - Math.exp(-dt / 0.6);
        for (const [name, st] of lit) {
            const w = st.want;
            if (w) {
                for (let i = 0; i < 6; i++) for (let c = 0; c < 3; c++) st.sides[i * 4 + c]! += (w.sides[i]![c]! - st.sides[i * 4 + c]!) * k;
                for (let c = 0; c < 3; c++) st.key[c]! += (w.key[c]! - st.key[c]!) * k;
            }
            st.on += ((w ? 1 : 0) - st.on) * k;
            const h = Math.min(1, Math.max(0, held[name]));
            st.rest = st.on * (1 - h * h * (3 - 2 * h));
            st.flame = st.lamp && flame ? flame(st.lamp.name) : 0;
            // what it shows of the light from above and the lamp together: a thing in the dark keeps little shine
            const up = luma(st.sides[8]! + st.key[0], st.sides[9]! + st.key[1], st.sides[10]! + st.key[2]);
            st.shine = Math.min(1, (up / (1 + up)) / 0.5);
        }
        for (const [name, p] of props) {
            const out = blurred.has(name) && held[name] <= 0;
            if (out === leftOut.has(name)) continue;
            if (out) leftOut.add(name);
            else leftOut.delete(name);
            for (const m of p.meshes) m.isVisible = !out;
        }
    };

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
    /**
     * The pen in her right hand: on the line her fingers were solved to pinch (desk.ts solvePenGrip), between her thumb
     * and index tips and back through the web of her thumb, the tip a little past her fingertips
     */
    const penInHand = (p: Prop): Matrix | null => {
        const d = poser();
        const info = d?.rest.hand["右"];
        const wrist = d?.rest.wrist["右"];
        if (!hand || !info || !wrist) return null;
        const L = info.length;
        const grip = d!.rest.pen;
        const pinch =
            grip?.pinch ?? wrist.add(info.along.scale(1.55 * L)).add(info.across.scale(0.2 * L)).add(info.palm.scale(0.55 * L));
        const dir = (grip?.dir ?? info.along.scale(0.62).add(info.palm.scale(0.72)).add(info.across.scale(-0.12))).normalize();
        const q = new Quaternion();
        Quaternion.FromUnitVectorsToRef(p.axis, dir, q);
        // its clip (if any) turned away from her palm, up over her hand
        const clip = p.pen?.clip;
        if (clip) {
            const now = clip.rotateByQuaternionToRef(q, new Vector3());
            const want = info.palm.scale(-1);
            want.subtractInPlace(dir.scale(Vector3.Dot(want, dir)));
            if (want.lengthSquared() > 1e-6) {
                const angle = Math.atan2(Vector3.Dot(Vector3.Cross(now, want), dir), Vector3.Dot(now, want));
                q.copyFrom(Quaternion.RotationAxis(dir, angle).multiply(q));
            }
        }
        const r = Matrix.FromQuaternionToRef(q, new Matrix());
        const bone = Matrix.FromArray(hand.worldMatrix);
        const toModel = Matrix.Translation(-wrist.x, -wrist.y, -wrist.z).multiply(bone);
        const skin = toModel.multiply(stage.mesh!.getWorldMatrix());
        // held a little way up from its tip: the rest of it lies back over her hand
        const c = grip ? grip.tip.subtract(dir.scale(p.length / 2)) : pinch.subtract(dir.scale(p.length * 0.3));
        // ... but never through the desk: slide it back up through her fingers while its tip would be under the top
        const tip = Vector3.TransformCoordinates(c.add(dir.scale(p.length / 2)), toModel);
        const down = -Vector3.TransformNormal(dir, toModel).y;
        const top = d!.places.desk.y + 0.07; // on the pages of her notebook, not in them
        if (tip.y < top && down > 0.15) c.subtractInPlace(dir.scale(Math.min(p.length * 0.15, (top - tip.y) / down)));
        return Matrix.Translation(-p.pivot.x, -p.pivot.y, -p.pivot.z).multiply(r).multiply(Matrix.Translation(c.x, c.y, c.z)).multiply(skin);
    };
    /**
     * The comb in her right hand: held at its back between her thumb and fingers, its length along her fingers, its
     * teeth out of her palm (the hand's rest frame, moved with her hand bone)
     */
    const combInHand = (p: Prop): Matrix | null => {
        const d = poser();
        const info = d?.rest.hand["右"];
        const wrist = d?.rest.wrist["右"];
        if (!hand || !info || !wrist || !p.comb) return null;
        const L = info.length;
        const q = frameRotation(p.axis, info.along, p.comb.teeth, info.palm);
        const r = Matrix.FromQuaternionToRef(q, new Matrix());
        const c = wrist.add(info.along.scale(0.8 * L)).add(info.palm.scale(0.45 * L));
        const bone = Matrix.FromArray(hand.worldMatrix);
        const skin = Matrix.Translation(-wrist.x, -wrist.y, -wrist.z).multiply(bone).multiply(stage.mesh!.getWorldMatrix());
        return Matrix.Translation(-p.pivot.x, -p.pivot.y, -p.pivot.z).multiply(r).multiply(Matrix.Translation(c.x, c.y, c.z)).multiply(skin);
    };
    /**
     * Where a held thing goes: where her pose puts it, moved by however far the hands holding it are from where the
     * pose meant them to be (her space)
     */
    const followHands = (at: Vector3, grip: { R: number; L: number }): Vector3 => {
        const d = poser();
        if (!d) return at;
        const off = new Vector3();
        let sum = 0;
        for (const side of ["R", "L"] as const) {
            const b = wristBones[side];
            const w = grip[side];
            if (!b || w <= 0) continue;
            b.getWorldTranslationToRef(tmp.t);
            off.addInPlace(tmp.t.subtract(d.pose[side].at).scaleInPlace(w));
            sum += w;
        }
        return sum > 0 ? at.add(off.scaleInPlace(1 / sum)) : at;
    };

    const ident = Matrix.Identity();
    /** The page turns from her right-hand half to her left (+1: the half on the book's measured `across`); its pinched corner is the near one */
    const leafWay: { from: 1 | -1; near: 1 | -1 } = { from: 1, near: 1 };
    return {
        props,
        herSpace(origin, yawDeg) {
            const leaf = props.get("book")?.leaf;
            if (leaf) {
                const a = toHerSpace([0, 0, 0], yawDeg, [leaf.shape.across.x, 0, leaf.shape.across.z]);
                const b = toHerSpace([0, 0, 0], yawDeg, [leaf.shape.along.x, 0, leaf.shape.along.z]);
                // her left is +X in her space, and she is on the +Z side of what is in front of her
                leafWay.from = a[0] > 0 ? -1 : 1;
                leafWay.near = b[2] > 0 ? 1 : -1;
            }
            const out: Partial<Record<PropName, Vector3>> = {};
            for (const [name, p] of props) {
                const h = toHerSpace(origin, yawDeg, [p.pivot.x, p.pivot.y, p.pivot.z]);
                out[name] = new Vector3(h[0], h[1], h[2]);
            }
            return out;
        },
        shapes(yawDeg) {
            const flat = (v: Vector3): Vector3 => {
                const h = toHerSpace([0, 0, 0], yawDeg, [v.x, v.y, v.z]);
                return new Vector3(h[0], h[1], h[2]);
            };
            const c = props.get("cup")?.cup;
            const b = props.get("book")?.book;
            const pen = props.get("pen");
            return {
                cup: c ? { r: c.r, h: c.h, handle: c.handle ? flat(c.handle) : null } : null,
                book: b ? { w: b.w, h: b.h, t: b.t, across: flat(b.across) } : null,
                pen: pen?.pen ? { r: pen.pen.r, R: pen.pen.R, length: pen.length } : null
            };
        },
        update(dt) {
            const d = poser();
            // not at her desk (in bed): everything back where it lies, nothing in her hands
            if (!d) {
                for (const name of ["pen", "cup", "book", "comb"] as const) {
                    if (held[name] === 0) continue;
                    held[name] = 0;
                    const p = props.get(name);
                    if (p) place(p, ident);
                }
                props.get("book")?.leaf?.set(null, 1, 1);
                lightThings(dt);
                return;
            }
            const pose = d.pose;
            const want: Record<"pen" | "cup" | "book" | "comb", number> = { pen: pose.pen, cup: pose.cup.held, book: pose.book.held, comb: pose.comb };
            for (const name of ["pen", "cup", "book", "comb"] as const) {
                // taking it and putting it down blend over a moment (her hand may not be exactly on it)
                held[name] += Math.sign(want[name] - held[name]) * Math.min(Math.abs(want[name] - held[name]), dt / 0.3);
                const p = props.get(name);
                if (!p) continue;
                if (name === "book") p.leaf?.set(held.book >= 1 ? pose.leaf : null, leafWay.from, leafWay.near);
                if (held[name] <= 0) {
                    place(p, ident);
                    continue;
                }
                let m: Matrix | null = null;
                if (name === "pen") m = penInHand(p);
                else if (name === "comb") m = combInHand(p);
                else if (name === "cup") m = toHer(p, followHands(pose.cup.at, pose.cup.grip), pose.cup.turn);
                else m = toHer(p, followHands(pose.book.at, pose.book.grip), pose.book.turn);
                if (!m) continue;
                place(p, held[name] >= 1 ? m : Matrix.DecomposeLerp(ident, m, held[name]));
            }
            lightThings(dt);
        },
        setRoomLight(name, light) {
            const p = props.get(name);
            if (!p) return;
            let st = lit.get(name);
            if (!st) {
                if (!light) return;
                st = { want: null, sides: new Float32Array(24), key: [0, 0, 0], lamp: null, there: 1, rest: 0, on: 1, shine: 1, flame: 0 };
                for (let i = 0; i < 6; i++) st.sides.set(light.sides[i]!, i * 4);
                st.key = [...light.key];
                lit.set(name, st);
                for (const mesh of p.meshes) {
                    let mat = mesh.material;
                    if (!(mat instanceof PBRMaterial)) continue;
                    // a material two things share: this one's own copy (each has its own light)
                    const owner = litMaterials.get(mat);
                    if (owner && owner !== st) {
                        mat = mat.clone(`${mat.name}-${name}`);
                        mesh.material = mat;
                    }
                    if (litMaterials.has(mat)) continue;
                    litMaterials.set(mat, st);
                    new ThingLightPlugin(mat, st);
                }
            }
            st.want = light;
            if (!light) return;
            st.lamp = light.lamp;
            st.there = light.lamp && !light.lamp.sun ? Vector3.DistanceSquared(new Vector3(...light.lamp.at), new Vector3(...light.at)) : 1;
        },
        get flame() {
            return flame;
        },
        set flame(f) {
            flame = f;
        },
        setBlurred(name, on) {
            if (on) blurred.add(name);
            else blurred.delete(name);
        },
        shadows(capsules, slabs) {
            let n = 0;
            let flat = 0;
            let lamp: ThingLight["lamp"] = null;
            for (const [name, st] of lit) {
                const p = props.get(name);
                // (taken up, its shadow shrinks away under it)
                const w = st.rest;
                if (!p || w <= 0.02 || blurred.has(name)) continue;
                if (p.cup && n < MAX_THING_CAPSULES) {
                    // its body, a little into the table (a capsule's round end is narrower than a cup's foot)
                    const r = p.cup.r;
                    capsules.set([p.pivot.x, p.pivot.y + 0.6 * r, p.pivot.z, r * w, p.pivot.x, p.pivot.y + Math.max(0.6 * r, p.cup.h - 0.5 * r), p.pivot.z, 0], n++ * 8);
                    lamp ??= st.lamp;
                } else if (p.book && flat < MAX_THING_SLABS) {
                    const b = p.book;
                    const foot = p.pivot.y - b.t / 2;
                    slabs.set([p.pivot.x, p.pivot.z, foot, foot + b.t * w, b.across.x, b.across.z, (b.w / 2) * w, (b.h / 2) * w], flat++ * 8);
                    lamp ??= st.lamp;
                }
            }
            return { capsules: n, slabs: flat, lamp };
        }
    };
}
