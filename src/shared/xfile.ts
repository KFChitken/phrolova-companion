// MMD's accessories (.x): DirectX's text model format, as Metasequoia and the like write it. Meshes (inside Frames,
// each with its matrix), their materials (colour, shine, glow, a texture), per-vertex texture coordinates and normals.
// Only the text form ("xof 0302txt"); the binary and zipped forms are refused. Coordinates are kept as they are: MMD
// and Babylon are left-handed like DirectX, and MMD shows an accessory at its own size (1 unit = 1 MMD unit).

import { decodeSjis } from "./sjis.ts";

export interface XMaterial {
    /** Red, green, blue, alpha (0–1) */
    diffuse: [number, number, number, number];
    power: number;
    specular: [number, number, number];
    emissive: [number, number, number];
    /** The texture's file as written (sphere maps after a "*" are left off), or null */
    texture: string | null;
    /** The whole name as written (with its sphere map), for copying the model with what it needs */
    raw?: string | null;
}

/** One material's triangles: three corners each, not shared */
export interface XPart {
    material: XMaterial;
    positions: Float32Array;
    /** Null: the file has none (worked out flat when drawn) */
    normals: Float32Array | null;
    uvs: Float32Array | null;
}

export interface XModel {
    parts: XPart[];
    /** Triangles in all */
    triangles: number;
}

type Value = number | string;

interface XNode {
    type: string;
    name: string | null;
    values: Value[];
    children: XNode[];
    /** Data referenced by name: 「{ Material01 }」 */
    refs: string[];
}

const PLAIN: XMaterial = { diffuse: [0.8, 0.8, 0.8, 1], power: 5, specular: [0, 0, 0], emissive: [0.3, 0.3, 0.3], texture: null };

/** Up to this many of anything (a broken or hostile file should not take all the memory) */
const MAX_COUNT = 2_000_000;

class Tokens {
    private i = 0;
    private readonly s: string;
    constructor(s: string) {
        this.s = s;
    }

    /** The next token: "{", "}", a number, a name, a string (as `"…` with its bytes), or null at the end */
    next(): string | null {
        const s = this.s;
        for (;;) {
            while (this.i < s.length && /[\s,;]/.test(s[this.i]!)) this.i++;
            if (this.i >= s.length) return null;
            const c = s[this.i]!;
            if (c === "/" && s[this.i + 1] === "/") {
                while (this.i < s.length && s[this.i] !== "\n") this.i++;
                continue;
            }
            if (c === "#") {
                while (this.i < s.length && s[this.i] !== "\n") this.i++;
                continue;
            }
            if (c === "{" || c === "}") {
                this.i++;
                return c;
            }
            if (c === '"') {
                const end = s.indexOf('"', this.i + 1);
                const stop = end < 0 ? s.length : end;
                const out = '"' + s.slice(this.i + 1, stop);
                this.i = stop + 1;
                return out;
            }
            if (c === "<") {
                // a template's GUID
                const end = s.indexOf(">", this.i);
                this.i = end < 0 ? s.length : end + 1;
                continue;
            }
            const start = this.i;
            while (this.i < s.length && !/[\s,;{}"]/.test(s[this.i]!)) this.i++;
            return s.slice(start, this.i);
        }
    }

    peek(): string | null {
        const at = this.i;
        const t = this.next();
        this.i = at;
        return t;
    }
}

const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

/** A string token's text: its bytes were read one per character, and are Shift_JIS (MMD's) */
function stringText(token: string): string {
    const raw = token.slice(1);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i) & 0xff;
    return decodeSjis(bytes);
}

/** The body of a data object (after its "{"), to its "}" */
function readBody(t: Tokens, type: string, name: string | null, depth: number): XNode {
    const node: XNode = { type, name, values: [], children: [], refs: [] };
    if (depth > 64) throw new Error(".x 文件嵌套太深");
    for (;;) {
        const tok = t.next();
        if (tok === null || tok === "}") return node;
        if (tok === "{") {
            // a reference: { Name }
            const ref = t.next();
            if (ref && ref !== "}") {
                node.refs.push(ref);
                if (t.next() !== "}") throw new Error(".x 文件格式不对");
            }
            continue;
        }
        if (tok.startsWith('"')) {
            node.values.push(stringText(tok));
            continue;
        }
        if (NUMBER.test(tok)) {
            if (node.values.length >= MAX_COUNT * 4) throw new Error(".x 文件太大");
            node.values.push(Number(tok));
            continue;
        }
        if (/^-?1\.#(IND|INF|QNAN)/i.test(tok)) {
            node.values.push(0);
            continue;
        }
        // a data object inside: Type [Name] { … }
        node.children.push(readObject(t, tok, depth + 1));
    }
}

function readObject(t: Tokens, type: string, depth: number): XNode {
    let name: string | null = null;
    let tok = t.next();
    if (tok !== "{") {
        name = tok;
        tok = t.next();
    }
    if (tok !== "{") throw new Error(`.x 文件格式不对（${type}）`);
    return readBody(t, type, name, depth);
}

function skipBlock(t: Tokens): void {
    let depth = 0;
    for (let tok = t.next(); tok !== null; tok = t.next()) {
        if (tok === "{") depth++;
        else if (tok === "}" && --depth <= 0) return;
    }
}

/** Numbers of a node from `at`, failing on a string where a number should be */
class Reader {
    private readonly v: Value[];
    at: number;
    constructor(v: Value[], at = 0) {
        this.v = v;
        this.at = at;
    }
    num(): number {
        const x = this.v[this.at++];
        if (typeof x !== "number") throw new Error(".x 文件格式不对（缺数字）");
        return x;
    }
    count(): number {
        const n = this.num();
        if (!Number.isInteger(n) || n < 0 || n > MAX_COUNT) throw new Error(".x 文件格式不对（个数不对）");
        return n;
    }
    get left(): number {
        return this.v.length - this.at;
    }
}

function readMaterial(n: XNode): XMaterial {
    const r = new Reader(n.values);
    try {
        const diffuse: XMaterial["diffuse"] = [r.num(), r.num(), r.num(), r.num()];
        const power = r.num();
        const specular: XMaterial["specular"] = [r.num(), r.num(), r.num()];
        const emissive: XMaterial["emissive"] = [r.num(), r.num(), r.num()];
        const tf = n.children.find((c) => c.type === "TextureFilename" || c.type === "TextureFileName");
        const raw = tf?.values.find((v): v is string => typeof v === "string") ?? null;
        // 「tex.png*sphere.sph」: the picture; a sphere map alone (.sph / .spa) is not one
        const texture = raw?.split("*").map((p) => p.trim()).find((p) => p && !/\.(sph|spa)$/i.test(p)) ?? null;
        return { diffuse, power, specular, emissive, texture, raw };
    } catch {
        return { ...PLAIN };
    }
}

type Mat4 = number[];
const IDENT: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** Row vectors (DirectX's way): a point times `a`, then times `b` */
function mul(a: Mat4, b: Mat4): Mat4 {
    const o = new Array<number>(16).fill(0);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) o[i * 4 + j]! += a[i * 4 + k]! * b[k * 4 + j]!;
    return o;
}

function readMesh(n: XNode, matrix: Mat4, named: Map<string, XMaterial>, out: XPart[]): number {
    const r = new Reader(n.values);
    const nv = r.count();
    const verts = new Float32Array(nv * 3);
    for (let i = 0; i < nv * 3; i++) verts[i] = r.num();
    const nf = r.count();
    const faces: number[][] = [];
    for (let f = 0; f < nf; f++) {
        const k = r.count();
        const face: number[] = [];
        for (let j = 0; j < k; j++) {
            const vi = r.count();
            if (vi >= nv) throw new Error(".x 文件格式不对（顶点编号超出）");
            face.push(vi);
        }
        faces.push(face);
    }
    // per-vertex texture coordinates
    let uvs: Float32Array | null = null;
    const tc = n.children.find((c) => c.type === "MeshTextureCoords");
    if (tc) {
        const t = new Reader(tc.values);
        const nt = t.count();
        if (nt >= nv && t.left >= nv * 2) {
            uvs = new Float32Array(nv * 2);
            for (let i = 0; i < nv * 2; i++) uvs[i] = t.num();
        }
    }
    // normals: their own list, with their own faces
    let normals: Float32Array | null = null;
    let normalFaces: number[][] | null = null;
    const mn = n.children.find((c) => c.type === "MeshNormals");
    if (mn) {
        try {
            const t = new Reader(mn.values);
            const nn = t.count();
            normals = new Float32Array(nn * 3);
            for (let i = 0; i < nn * 3; i++) normals[i] = t.num();
            const nnf = t.count();
            if (nnf === nf) {
                normalFaces = [];
                for (let f = 0; f < nnf; f++) {
                    const k = t.count();
                    const face: number[] = [];
                    for (let j = 0; j < k; j++) face.push(Math.min(nn - 1, t.count()));
                    normalFaces.push(face);
                }
                if (normalFaces.some((nf2, i) => nf2.length !== faces[i]!.length)) normalFaces = null;
            }
        } catch {
            normals = null;
            normalFaces = null;
        }
        if (!normalFaces) normals = null;
    }
    // each face's material
    let mats: XMaterial[] = [{ ...PLAIN }];
    let faceMat: number[] = faces.map(() => 0);
    const ml = n.children.find((c) => c.type === "MeshMaterialList");
    if (ml) {
        try {
            const t = new Reader(ml.values);
            const nm = t.count();
            const nfi = t.count();
            const idx: number[] = [];
            for (let i = 0; i < nfi; i++) idx.push(t.count());
            const list = [...ml.children.filter((c) => c.type === "Material").map(readMaterial), ...ml.refs.map((name) => named.get(name) ?? { ...PLAIN })];
            if (list.length) {
                mats = list;
                // fewer indexes than faces: the last one goes on (some exporters write only one)
                faceMat = faces.map((_, f) => Math.min(Math.max(0, nm, list.length) - 1, idx[Math.min(f, idx.length - 1)] ?? 0));
            }
        } catch {
            // keep the plain material
        }
    }
    const apply = matrix !== IDENT;
    const tp = (x: number, y: number, z: number): [number, number, number] =>
        apply ? [x * matrix[0]! + y * matrix[4]! + z * matrix[8]! + matrix[12]!, x * matrix[1]! + y * matrix[5]! + z * matrix[9]! + matrix[13]!, x * matrix[2]! + y * matrix[6]! + z * matrix[10]! + matrix[14]!] : [x, y, z];
    const tn = (x: number, y: number, z: number): [number, number, number] => {
        if (!apply) return [x, y, z];
        const v = [x * matrix[0]! + y * matrix[4]! + z * matrix[8]!, x * matrix[1]! + y * matrix[5]! + z * matrix[9]!, x * matrix[2]! + y * matrix[6]! + z * matrix[10]!];
        const l = Math.hypot(v[0]!, v[1]!, v[2]!) || 1;
        return [v[0]! / l, v[1]! / l, v[2]! / l];
    };
    // triangles (fans), sorted by material
    let triangles = 0;
    const byMat = mats.map(() => ({ p: [] as number[], n: [] as number[], uv: [] as number[] }));
    faces.forEach((face, f) => {
        const into = byMat[faceMat[f] ?? 0] ?? byMat[0]!;
        for (let j = 1; j + 1 < face.length; j++) {
            for (const c of [0, j, j + 1]) {
                const vi = face[c]!;
                into.p.push(...tp(verts[vi * 3]!, verts[vi * 3 + 1]!, verts[vi * 3 + 2]!));
                if (normals && normalFaces) {
                    const ni = normalFaces[f]![c]!;
                    into.n.push(...tn(normals[ni * 3]!, normals[ni * 3 + 1]!, normals[ni * 3 + 2]!));
                }
                if (uvs) into.uv.push(uvs[vi * 2]!, uvs[vi * 2 + 1]!);
            }
            triangles++;
        }
    });
    byMat.forEach((b, i) => {
        if (!b.p.length) return;
        out.push({ material: mats[i]!, positions: new Float32Array(b.p), normals: b.n.length ? new Float32Array(b.n) : null, uvs: b.uv.length ? new Float32Array(b.uv) : null });
    });
    return triangles;
}

/** Reads a text .x file */
export function parseX(data: Uint8Array): XModel {
    const head = String.fromCharCode(...data.subarray(0, 16));
    if (!head.startsWith("xof ")) throw new Error("不是 .x 文件");
    const format = head.slice(8, 12);
    if (format !== "txt ") throw new Error(format === "bin " ? "这个 .x 是二进制格式，现在只能打开文本格式的 .x" : "这个 .x 是压缩格式，现在只能打开文本格式的 .x");
    // one character per byte: strings are decoded from their bytes later
    let text = "";
    const CHUNK = 0x8000;
    for (let i = 16; i < data.length; i += CHUNK) text += String.fromCharCode(...data.subarray(i, Math.min(data.length, i + CHUNK)));
    const t = new Tokens(text);
    const top: XNode[] = [];
    for (let tok = t.next(); tok !== null; tok = t.next()) {
        if (tok === "template") {
            t.next(); // its name
            skipBlock(t);
            continue;
        }
        if (tok === "{" || tok === "}" || tok.startsWith('"') || NUMBER.test(tok)) continue;
        top.push(readObject(t, tok, 0));
    }
    // materials declared on their own, used by name
    const named = new Map<string, XMaterial>();
    for (const n of top) if (n.type === "Material" && n.name) named.set(n.name, readMaterial(n));
    const parts: XPart[] = [];
    let triangles = 0;
    const walk = (nodes: XNode[], matrix: Mat4): void => {
        for (const n of nodes) {
            if (n.type === "Mesh") triangles += readMesh(n, matrix, named, parts);
            else if (n.type === "Frame") {
                const ft = n.children.find((c) => c.type === "FrameTransformMatrix");
                let m = matrix;
                if (ft && ft.values.length >= 16 && ft.values.slice(0, 16).every((v) => typeof v === "number")) m = mul(ft.values.slice(0, 16) as number[], matrix);
                walk(n.children, m);
            }
        }
    };
    walk(top, IDENT);
    if (!parts.length) throw new Error(".x 文件里没有模型");
    return { parts, triangles };
}

/** The textures a .x file points at (as written), for copying it with them */
export function xTextures(data: Uint8Array): string[] {
    try {
        const m = parseX(data);
        return [...new Set(m.parts.map((p) => p.material.raw ?? p.material.texture).filter((t): t is string => !!t))];
    } catch {
        return [];
    }
}
