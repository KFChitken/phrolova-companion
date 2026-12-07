// Reading a skeleton and its animation from a binary FBX file (the kind Mixamo exports), without any library.
// Only what a motion needs: the bone hierarchy (Model nodes) with their default transforms, and the animation
// curves on their translation and rotation. Meshes, materials and textures are skipped.
//
// Binary FBX: a 27-byte header, then nested node records. Each record has an end offset, a property count, the
// byte length of its properties, a name, the properties (typed values; arrays may be zlib-compressed) and its
// child records. From version 7500 on, the three header numbers are 64-bit.

export type FbxValue = number | bigint | string | boolean | Uint8Array | number[] | bigint[] | Float64Array | Float32Array | Int32Array;

export interface FbxNode {
    name: string;
    props: FbxValue[];
    children: FbxNode[];
}

/** zlib inflate (Node: zlib.inflateSync) */
export type Inflate = (data: Uint8Array) => Uint8Array;

const MAGIC = "Kaydara FBX Binary  \0";

export function isBinaryFbx(data: Uint8Array): boolean {
    if (data.length < 27) return false;
    for (let i = 0; i < MAGIC.length; i++) if (data[i] !== MAGIC.charCodeAt(i)) return false;
    return true;
}

/** Parses the node tree of a binary FBX */
export function parseFbx(data: Uint8Array, inflate: Inflate): { version: number; nodes: FbxNode[] } {
    if (!isBinaryFbx(data)) throw new Error("不是二进制 FBX 文件（Mixamo 下载时选 FBX Binary）");
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const version = view.getUint32(23, true);
    const wide = version >= 7500;
    const decoder = new TextDecoder("utf-8");
    let pos = 27;

    const u64 = (): number => {
        const v = Number(view.getBigUint64(pos, true));
        pos += 8;
        return v;
    };
    const u32 = (): number => {
        const v = view.getUint32(pos, true);
        pos += 4;
        return v;
    };

    function readArray(type: string): FbxValue {
        const length = u32();
        const encoding = u32();
        const compressed = u32();
        let bytes = data.subarray(pos, pos + compressed);
        pos += compressed;
        if (encoding === 1) bytes = inflate(bytes);
        // copy so the typed array is aligned
        const buf = new Uint8Array(bytes).buffer;
        const dv = new DataView(buf);
        switch (type) {
            case "f":
                return Float32Array.from({ length }, (_, i) => dv.getFloat32(i * 4, true));
            case "d":
                return Float64Array.from({ length }, (_, i) => dv.getFloat64(i * 8, true));
            case "i":
                return Int32Array.from({ length }, (_, i) => dv.getInt32(i * 4, true));
            case "l":
                return Array.from({ length }, (_, i) => dv.getBigInt64(i * 8, true));
            case "b":
                return Array.from({ length }, (_, i) => dv.getUint8(i));
            default:
                throw new Error(`FBX 里有不认识的数组类型 ${type}`);
        }
    }

    function readProp(): FbxValue {
        const type = String.fromCharCode(data[pos++]!);
        switch (type) {
            case "Y": {
                const v = view.getInt16(pos, true);
                pos += 2;
                return v;
            }
            case "C":
                return data[pos++] !== 0;
            case "I": {
                const v = view.getInt32(pos, true);
                pos += 4;
                return v;
            }
            case "F": {
                const v = view.getFloat32(pos, true);
                pos += 4;
                return v;
            }
            case "D": {
                const v = view.getFloat64(pos, true);
                pos += 8;
                return v;
            }
            case "L": {
                const v = view.getBigInt64(pos, true);
                pos += 8;
                return v;
            }
            case "S": {
                const n = u32();
                const s = decoder.decode(data.subarray(pos, pos + n));
                pos += n;
                return s;
            }
            case "R": {
                const n = u32();
                const r = data.subarray(pos, pos + n);
                pos += n;
                return r;
            }
            default:
                return readArray(type);
        }
    }

    function readNode(): FbxNode | null {
        const end = wide ? u64() : u32();
        const count = wide ? u64() : u32();
        if (wide) u64();
        else u32();
        const nameLen = data[pos++]!;
        if (end === 0) return null; // the empty record that closes a list
        const name = decoder.decode(data.subarray(pos, pos + nameLen));
        pos += nameLen;
        const props: FbxValue[] = [];
        for (let i = 0; i < count; i++) props.push(readProp());
        const children: FbxNode[] = [];
        while (pos < end) {
            const child = readNode();
            if (!child) break;
            children.push(child);
        }
        pos = end;
        return { name, props, children };
    }

    const nodes: FbxNode[] = [];
    while (pos < data.length - 13) {
        const n = readNode();
        if (!n) break;
        nodes.push(n);
    }
    return { version, nodes };
}

// ---------- the skeleton and its animation ----------

export type V3 = [number, number, number];
/** Quaternion x, y, z, w */
export type Q = [number, number, number, number];

export interface FbxBone {
    id: bigint;
    /** Without the "Model::" part; Mixamo names look like "mixamorig:LeftArm" */
    name: string;
    parent: number;
    /** Default local transform (FBX units, usually cm): translation, pre-rotation × rotation as one quaternion */
    t: V3;
    r: Q;
    /** Animation, sampled at `fps`: one local translation / rotation per frame (absent = the default) */
    tracks: { t?: V3[]; r?: Q[] };
    /** Pre-rotation and rotation order, to turn sampled Euler angles into the local rotation */
    pre: Q;
    post: Q;
    order: number;
}

export interface FbxAnimation {
    bones: FbxBone[];
    /** Frames per second of the sampled tracks */
    fps: number;
    frames: number;
    /** Unit scale: centimetres per file unit (UnitScaleFactor); Mixamo = 1 */
    unitScale: number;
    upAxis: number;
}

/** FBX time units per second */
const KTIME = 46186158000;

const DEG = Math.PI / 180;

export function qMul(a: Q, b: Q): Q {
    const [ax, ay, az, aw] = a;
    const [bx, by, bz, bw] = b;
    return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
}

export const qConj = (q: Q): Q => [-q[0], -q[1], -q[2], q[3]];

export function qAxis(axis: 0 | 1 | 2, angle: number): Q {
    const s = Math.sin(angle / 2);
    const q: Q = [0, 0, 0, Math.cos(angle / 2)];
    q[axis] = s;
    return q;
}

/**
 * Euler angles (degrees) to a quaternion, in FBX's rotation orders. FBX "XYZ" (order 0) means X is applied
 * first: R = Rz · Ry · Rx with column vectors.
 */
export function eulerToQuat(e: V3, order = 0): Q {
    const x = qAxis(0, e[0] * DEG);
    const y = qAxis(1, e[1] * DEG);
    const z = qAxis(2, e[2] * DEG);
    // applied first → rightmost
    switch (order) {
        case 1: // XZY
            return qMul(y, qMul(z, x));
        case 2: // YZX
            return qMul(x, qMul(z, y));
        case 3: // YXZ
            return qMul(z, qMul(x, y));
        case 4: // ZXY
            return qMul(y, qMul(x, z));
        case 5: // ZYX
            return qMul(x, qMul(y, z));
        default: // XYZ
            return qMul(z, qMul(y, x));
    }
}

function child(node: FbxNode, name: string): FbxNode | undefined {
    return node.children.find((c) => c.name === name);
}

/** The Properties70 entries of an object, by name: their values */
function properties(node: FbxNode): Map<string, FbxValue[]> {
    const out = new Map<string, FbxValue[]>();
    const p70 = child(node, "Properties70");
    for (const p of p70?.children ?? []) {
        if (p.name === "P" && typeof p.props[0] === "string") out.set(p.props[0], p.props.slice(4));
    }
    return out;
}

const vec = (v: FbxValue[] | undefined, fallback: V3): V3 => (v && v.length >= 3 ? [Number(v[0]), Number(v[1]), Number(v[2])] : fallback);
const idOf = (v: FbxValue | undefined): bigint => (typeof v === "bigint" ? v : BigInt(Number(v ?? 0)));

/** Values of a curve at time t (FBX ticks): linear between keys (Mixamo bakes a key on every frame) */
function sampleCurve(times: bigint[], values: ArrayLike<number>, t: bigint): number {
    const n = times.length;
    if (!n) return 0;
    if (t <= times[0]!) return values[0]!;
    if (t >= times[n - 1]!) return values[n - 1]!;
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (times[mid]! <= t) lo = mid;
        else hi = mid;
    }
    const t0 = Number(times[lo]!);
    const t1 = Number(times[hi]!);
    const f = t1 > t0 ? (Number(t) - t0) / (t1 - t0) : 0;
    return values[lo]! + (values[hi]! - values[lo]!) * f;
}

/** Reads the bones (Model nodes of type LimbNode / Null / Root) and samples their animation at `fps` */
export function readAnimation(data: Uint8Array, inflate: Inflate, fps = 30): FbxAnimation {
    const { nodes } = parseFbx(data, inflate);
    const top = (name: string): FbxNode | undefined => nodes.find((n) => n.name === name);
    const settings = top("GlobalSettings");
    const gs = settings ? properties(settings) : new Map<string, FbxValue[]>();
    const unitScale = Number(gs.get("UnitScaleFactor")?.[0] ?? 1) || 1;
    const upAxis = Number(gs.get("UpAxis")?.[0] ?? 1);

    const objects = top("Objects")?.children ?? [];
    const connections = top("Connections")?.children ?? [];

    // ---- bones ----
    const bones: FbxBone[] = [];
    const boneIndex = new Map<bigint, number>();
    for (const o of objects) {
        if (o.name !== "Model") continue;
        const kind = String(o.props[2] ?? "");
        if (kind !== "LimbNode" && kind !== "Null" && kind !== "Root") continue;
        const id = idOf(o.props[0]);
        const name = String(o.props[1] ?? "").split("\u0000")[0]!.replace(/^Model::/, "");
        const p = properties(o);
        const order = Number(p.get("RotationOrder")?.[0] ?? 0);
        const pre = eulerToQuat(vec(p.get("PreRotation"), [0, 0, 0]), 0);
        const post = eulerToQuat(vec(p.get("PostRotation"), [0, 0, 0]), 0);
        const rot = eulerToQuat(vec(p.get("Lcl Rotation"), [0, 0, 0]), order);
        boneIndex.set(id, bones.length);
        bones.push({
            id,
            name,
            parent: -1,
            t: vec(p.get("Lcl Translation"), [0, 0, 0]),
            r: qMul(qMul(pre, rot), qConj(post)),
            tracks: {},
            pre,
            post,
            order
        });
    }

    // ---- connections: child → parent (object-object), curve node → bone property, curve → curve node axis ----
    const curveNodes = new Map<bigint, { bone: number; prop: string; axes: Map<string, bigint> }>();
    const curves = new Map<bigint, { times: bigint[]; values: Float32Array | Float64Array | number[] }>();
    for (const o of objects) {
        if (o.name === "AnimationCurveNode") curveNodes.set(idOf(o.props[0]), { bone: -1, prop: "", axes: new Map() });
        if (o.name === "AnimationCurve") {
            const times = child(o, "KeyTime")?.props[0];
            const values = child(o, "KeyValueFloat")?.props[0];
            if (Array.isArray(times) && values && typeof values === "object")
                curves.set(idOf(o.props[0]), { times: times as bigint[], values: values as Float32Array });
        }
    }
    for (const c of connections) {
        if (c.name !== "C") continue;
        const type = String(c.props[0]);
        const from = idOf(c.props[1]);
        const to = idOf(c.props[2]);
        if (type === "OO") {
            const bi = boneIndex.get(from);
            const pi = boneIndex.get(to);
            if (bi !== undefined && pi !== undefined) bones[bi]!.parent = pi;
        } else if (type === "OP") {
            const prop = String(c.props[3] ?? "");
            const node = curveNodes.get(from);
            const bi = boneIndex.get(to);
            if (node && bi !== undefined) {
                node.bone = bi;
                node.prop = prop;
            }
            const cn = curveNodes.get(to);
            if (cn && curves.has(from)) cn.axes.set(prop, from);
        }
    }

    // ---- the time span, and sampling ----
    let start: bigint | null = null;
    let stop: bigint | null = null;
    for (const cv of curves.values()) {
        if (!cv.times.length) continue;
        const a = cv.times[0]!;
        const b = cv.times[cv.times.length - 1]!;
        if (start === null || a < start) start = a;
        if (stop === null || b > stop) stop = b;
    }
    const t0 = start ?? 0n;
    const length = Number((stop ?? 0n) - t0) / KTIME;
    const frames = Math.max(1, Math.round(length * fps) + 1);
    const tickOf = (f: number): bigint => t0 + BigInt(Math.round((f / fps) * KTIME));

    for (const node of curveNodes.values()) {
        const bone = bones[node.bone];
        if (!bone) continue;
        const axis = (name: string, fallback: number): ((tick: bigint) => number) => {
            const id = node.axes.get(name);
            const cv = id !== undefined ? curves.get(id) : undefined;
            return cv && cv.times.length ? (tick) => sampleCurve(cv.times, cv.values, tick) : () => fallback;
        };
        if (node.prop === "Lcl Translation") {
            const x = axis("d|X", bone.t[0]);
            const y = axis("d|Y", bone.t[1]);
            const z = axis("d|Z", bone.t[2]);
            bone.tracks.t = Array.from({ length: frames }, (_, f) => {
                const k = tickOf(f);
                return [x(k), y(k), z(k)] as V3;
            });
        } else if (node.prop === "Lcl Rotation") {
            const p = properties(objects.find((o) => o.name === "Model" && idOf(o.props[0]) === bone.id)!);
            const def = vec(p.get("Lcl Rotation"), [0, 0, 0]);
            const x = axis("d|X", def[0]);
            const y = axis("d|Y", def[1]);
            const z = axis("d|Z", def[2]);
            bone.tracks.r = Array.from({ length: frames }, (_, f) => {
                const k = tickOf(f);
                return qMul(qMul(bone.pre, eulerToQuat([x(k), y(k), z(k)], bone.order)), qConj(bone.post));
            });
        }
    }
    return { bones, fps, frames, unitScale, upAxis };
}
