// Reading and writing a whole PMX 2.0 / 2.1 model. Vertices, bones and the physics at the end are kept as raw bytes
// (this code only moves, copies and adds vertices), everything else is read into plain objects. Writing an unchanged
// model gives back the same bytes. Index sizes grow by themselves when a model gets more vertices, textures,
// materials or morphs than its old sizes can count.
// Pure (no Node / Electron / Babylon imports), so it runs in the main process and in plain Node tests.

export interface PmxMaterial {
    name: string;
    nameEn: string;
    /** r, g, b, alpha */
    diffuse: number[];
    specular: number[];
    specularPower: number;
    ambient: number[];
    /** 0x01 both sides, 0x02 ground shadow, 0x04 casts self-shadow, 0x08 receives self-shadow, 0x10 outline */
    flag: number;
    edgeColor: number[];
    edgeSize: number;
    texture: number;
    sphere: number;
    sphereMode: number;
    sharedToon: number;
    /** shared toon number (0–9) when sharedToon is 1, else a texture index */
    toon: number;
    memo: string;
    /** Face indices this material draws (three per triangle), in face order */
    indexCount: number;
}

export type PmxMorphEntry =
    | { index: number; ratio: number } // group (0), flip (9)
    | { index: number; offset: number[] } // vertex (1)
    | { index: number; move: number[]; rotation: number[] } // bone (2)
    | { index: number; value: number[] } // uv (3–7)
    | { index: number; op: number; values: number[] } // material (8), 28 numbers
    | { index: number; local: number; velocity: number[]; torque: number[] }; // impulse (10)

export interface PmxMorph {
    name: string;
    nameEn: string;
    /** 0 system, 1 brow, 2 eye, 3 mouth, 4 other */
    panel: number;
    /** 0 group, 1 vertex, 2 bone, 3 uv, 4–7 extra uv, 8 material, 9 flip, 10 impulse */
    type: number;
    entries: PmxMorphEntry[];
}

export interface VertexMorphEntry { index: number; offset: number[] }
export interface MaterialMorphEntry { index: number; op: number; values: number[] }
export interface GroupMorphEntry { index: number; ratio: number }

export interface PmxFrame {
    name: string;
    nameEn: string;
    special: number;
    /** type 0 = bone, 1 = morph */
    items: { type: number; index: number }[];
}

export interface PmxModel {
    version: number;
    /** Header globals: encoding, extra uv count, vertex / texture / material / bone / morph / rigid body index sizes */
    globals: number[];
    name: string;
    nameEn: string;
    comment: string;
    commentEn: string;
    /** One record per vertex, exactly as in the file (position at byte 0, normal at 12, uv at 24) */
    vertices: Uint8Array[];
    /** Three vertex indices per triangle, grouped by material in material order */
    faces: number[];
    textures: string[];
    materials: PmxMaterial[];
    /** Bone section after its count, untouched */
    boneCount: number;
    bones: Uint8Array;
    morphs: PmxMorph[];
    frames: PmxFrame[];
    /** Rigid bodies, joints and (2.1) soft bodies, untouched */
    rest: Uint8Array;
    /** Soft bodies (PMX 2.1) refer to materials and vertices by index; models with any are not changed */
    softBodies: number;
}

const ENCODING = 0, EXTRA_UV = 1, VERTEX_SIZE = 2, TEXTURE_SIZE = 3, MATERIAL_SIZE = 4, BONE_SIZE = 5, MORPH_SIZE = 6, BODY_SIZE = 7;

class Reader {
    pos = 0;
    readonly data: Uint8Array;
    readonly view: DataView;
    readonly decoder: TextDecoder;
    constructor(data: Uint8Array, utf8 = false) {
        this.data = data;
        this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
        this.decoder = new TextDecoder(utf8 ? "utf-8" : "utf-16le");
    }
    need(n: number): void {
        if (this.pos + n > this.data.length) throw new Error("PMX 文件不完整");
    }
    u8(): number { this.need(1); return this.data[this.pos++]!; }
    u16(): number { this.need(2); const v = this.view.getUint16(this.pos, true); this.pos += 2; return v; }
    i32(): number { this.need(4); const v = this.view.getInt32(this.pos, true); this.pos += 4; return v; }
    f32(): number { this.need(4); const v = this.view.getFloat32(this.pos, true); this.pos += 4; return v; }
    floats(n: number): number[] { const out: number[] = []; for (let i = 0; i < n; i++) out.push(this.f32()); return out; }
    skip(n: number): void { this.need(n); this.pos += n; }
    text(): string {
        const n = this.i32();
        if (n < 0) throw new Error("PMX 文字长度不对");
        this.need(n);
        const s = this.decoder.decode(this.data.subarray(this.pos, this.pos + n));
        this.pos += n;
        return s;
    }
    /** Vertex indices are unsigned for sizes 1 and 2; every other index is signed (-1 = none) */
    index(size: number, unsigned = false): number {
        this.need(size);
        let v: number;
        if (size === 1) v = unsigned ? this.view.getUint8(this.pos) : this.view.getInt8(this.pos);
        else if (size === 2) v = unsigned ? this.view.getUint16(this.pos, true) : this.view.getInt16(this.pos, true);
        else v = this.view.getInt32(this.pos, true);
        this.pos += size;
        return v;
    }
}

class Writer {
    buf: Uint8Array;
    view: DataView;
    len = 0;
    readonly utf8: boolean;
    readonly encoder = new TextEncoder();
    constructor(utf8: boolean, size = 1 << 20) {
        this.utf8 = utf8;
        this.buf = new Uint8Array(size);
        this.view = new DataView(this.buf.buffer);
    }
    ensure(n: number): void {
        if (this.len + n <= this.buf.length) return;
        const next = new Uint8Array(Math.max(this.buf.length * 2, this.len + n));
        next.set(this.buf.subarray(0, this.len));
        this.buf = next;
        this.view = new DataView(next.buffer);
    }
    bytes(b: Uint8Array): void { this.ensure(b.length); this.buf.set(b, this.len); this.len += b.length; }
    u8(v: number): void { this.ensure(1); this.buf[this.len++] = v & 0xff; }
    i32(v: number): void { this.ensure(4); this.view.setInt32(this.len, v, true); this.len += 4; }
    f32(v: number): void { this.ensure(4); this.view.setFloat32(this.len, v, true); this.len += 4; }
    floats(vs: readonly number[]): void { for (const v of vs) this.f32(v); }
    text(s: string): void {
        const b = this.utf8 ? this.encoder.encode(s) : utf16(s);
        this.i32(b.length);
        this.bytes(b);
    }
    index(v: number, size: number, unsigned = false): void {
        this.ensure(size);
        if (size === 1) unsigned ? this.view.setUint8(this.len, v) : this.view.setInt8(this.len, v);
        else if (size === 2) unsigned ? this.view.setUint16(this.len, v, true) : this.view.setInt16(this.len, v, true);
        else this.view.setInt32(this.len, v, true);
        this.len += size;
    }
    result(): Uint8Array { return this.buf.slice(0, this.len); }
}

function utf16(s: string): Uint8Array {
    const out = new Uint8Array(s.length * 2);
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        out[i * 2] = c & 0xff;
        out[i * 2 + 1] = c >> 8;
    }
    return out;
}

/** Bytes a vertex's weights take after its weight type byte */
function weightBytes(type: number, boneSize: number): number {
    switch (type) {
        case 0: return boneSize;
        case 1: return 2 * boneSize + 4;
        case 2: return 4 * boneSize + 16;
        case 3: return 2 * boneSize + 4 + 36;
        case 4: return 4 * boneSize + 16;
        default: throw new Error(`不认识的顶点权重类型 ${type}`);
    }
}

export function readPmx(data: Uint8Array): PmxModel {
    if (data.length < 9 || String.fromCharCode(data[0]!, data[1]!, data[2]!, data[3]!) !== "PMX ") throw new Error("不是 PMX 文件");
    const head = new Reader(data);
    head.pos = 4;
    const version = head.f32();
    const count = head.u8();
    const globals: number[] = [];
    for (let i = 0; i < count; i++) globals.push(head.u8());
    if (globals.length < 8) throw new Error("PMX 文件头不完整");
    const r = new Reader(data, globals[ENCODING] === 1);
    r.pos = head.pos;
    const vSize = globals[VERTEX_SIZE]!, tSize = globals[TEXTURE_SIZE]!, mSize = globals[MATERIAL_SIZE]!;
    const bSize = globals[BONE_SIZE]!, moSize = globals[MORPH_SIZE]!, rSize = globals[BODY_SIZE]!;
    const name = r.text(), nameEn = r.text(), comment = r.text(), commentEn = r.text();

    const vertexCount = r.i32();
    const vertices: Uint8Array[] = new Array(vertexCount);
    const fixed = 32 + 16 * globals[EXTRA_UV]!;
    for (let i = 0; i < vertexCount; i++) {
        const start = r.pos;
        r.skip(fixed);
        const type = r.u8();
        r.skip(weightBytes(type, bSize) + 4);
        vertices[i] = data.subarray(start, r.pos);
    }

    const faceCount = r.i32();
    const faces: number[] = new Array(faceCount);
    for (let i = 0; i < faceCount; i++) faces[i] = r.index(vSize, true);

    const textures: string[] = [];
    for (let i = r.i32(); i > 0; i--) textures.push(r.text());

    const materials: PmxMaterial[] = [];
    for (let i = r.i32(); i > 0; i--) {
        const m: Partial<PmxMaterial> = { name: r.text(), nameEn: r.text() };
        m.diffuse = r.floats(4);
        m.specular = r.floats(3);
        m.specularPower = r.f32();
        m.ambient = r.floats(3);
        m.flag = r.u8();
        m.edgeColor = r.floats(4);
        m.edgeSize = r.f32();
        m.texture = r.index(tSize);
        m.sphere = r.index(tSize);
        m.sphereMode = r.u8();
        m.sharedToon = r.u8();
        m.toon = m.sharedToon ? r.u8() : r.index(tSize);
        m.memo = r.text();
        m.indexCount = r.i32();
        materials.push(m as PmxMaterial);
    }

    const boneCount = r.i32();
    const boneStart = r.pos;
    for (let i = 0; i < boneCount; i++) {
        r.text(); r.text(); r.skip(12); r.index(bSize); r.i32();
        const flags = r.u16();
        if (flags & 0x1) r.index(bSize); else r.skip(12);
        if (flags & 0x300) { r.index(bSize); r.f32(); }
        if (flags & 0x400) r.skip(12);
        if (flags & 0x800) r.skip(24);
        if (flags & 0x2000) r.i32();
        if (flags & 0x20) {
            r.index(bSize); r.i32(); r.f32();
            for (let k = r.i32(); k > 0; k--) {
                r.index(bSize);
                if (r.u8()) r.skip(24);
            }
        }
    }
    const bones = data.subarray(boneStart, r.pos);

    const morphs: PmxMorph[] = [];
    for (let i = r.i32(); i > 0; i--) {
        const m: PmxMorph = { name: r.text(), nameEn: r.text(), panel: r.u8(), type: r.u8(), entries: [] };
        const n = r.i32();
        for (let k = 0; k < n; k++) {
            const t = m.type;
            if (t === 0 || t === 9) m.entries.push({ index: r.index(moSize), ratio: r.f32() });
            else if (t === 1) m.entries.push({ index: r.index(vSize, true), offset: r.floats(3) });
            else if (t === 2) m.entries.push({ index: r.index(bSize), move: r.floats(3), rotation: r.floats(4) });
            else if (t >= 3 && t <= 7) m.entries.push({ index: r.index(vSize, true), value: r.floats(4) });
            else if (t === 8) m.entries.push({ index: r.index(mSize), op: r.u8(), values: r.floats(28) });
            else if (t === 10) m.entries.push({ index: r.index(rSize), local: r.u8(), velocity: r.floats(3), torque: r.floats(3) });
            else throw new Error(`不认识的表情类型 ${t}`);
        }
        morphs.push(m);
    }

    const frames: PmxFrame[] = [];
    for (let i = r.i32(); i > 0; i--) {
        const f: PmxFrame = { name: r.text(), nameEn: r.text(), special: r.u8(), items: [] };
        for (let k = r.i32(); k > 0; k--) {
            const type = r.u8();
            f.items.push({ type, index: r.index(type === 0 ? bSize : moSize) });
        }
        frames.push(f);
    }

    // rigid bodies and joints are only stepped over, to find out whether (2.1) soft bodies follow
    const restStart = r.pos;
    let softBodies = 0;
    if (r.pos < data.length) {
        for (let i = r.i32(); i > 0; i--) {
            r.text(); r.text(); r.index(bSize); r.u8(); r.u16(); r.u8(); r.skip(9 * 4 + 5 * 4); r.u8();
        }
        for (let i = r.i32(); i > 0; i--) {
            r.text(); r.text(); r.u8(); r.index(rSize); r.index(rSize); r.skip(8 * 12);
        }
        if (version >= 2.05 && r.pos + 4 <= data.length) softBodies = r.i32();
    }
    return {
        version, globals, name, nameEn, comment, commentEn, vertices, faces, textures, materials,
        boneCount, bones, morphs, frames, rest: data.subarray(restStart), softBodies
    };
}

/** The smallest of the sizes PMX allows that still counts `count` items (never smaller than `size`) */
function grow(size: number, count: number, unsigned: boolean): number {
    const limit = (s: number): number => (s === 1 ? (unsigned ? 255 : 127) : s === 2 ? (unsigned ? 65535 : 32767) : 2 ** 31 - 1);
    let s = size;
    while (s < 4 && count - 1 > limit(s)) s = s === 1 ? 2 : 4;
    return s;
}

export function writePmx(model: PmxModel): Uint8Array {
    const g = [...model.globals];
    g[VERTEX_SIZE] = grow(g[VERTEX_SIZE]!, model.vertices.length, true);
    g[TEXTURE_SIZE] = grow(g[TEXTURE_SIZE]!, model.textures.length, false);
    g[MATERIAL_SIZE] = grow(g[MATERIAL_SIZE]!, model.materials.length, false);
    g[MORPH_SIZE] = grow(g[MORPH_SIZE]!, model.morphs.length, false);
    if (g[MATERIAL_SIZE] !== model.globals[MATERIAL_SIZE] || g[VERTEX_SIZE] !== model.globals[VERTEX_SIZE]) {
        if (model.softBodies > 0) throw new Error("有软体的模型不能改");
    }
    const vSize = g[VERTEX_SIZE]!, tSize = g[TEXTURE_SIZE]!, mSize = g[MATERIAL_SIZE]!, bSize = g[BONE_SIZE]!, moSize = g[MORPH_SIZE]!, rSize = g[BODY_SIZE]!;
    const vertexBytes = model.vertices.reduce((n, v) => n + v.length, 0);
    const w = new Writer(g[ENCODING] === 1, vertexBytes + model.bones.length + model.rest.length + model.faces.length * vSize + (1 << 20));
    w.bytes(new Uint8Array([0x50, 0x4d, 0x58, 0x20]));
    w.f32(model.version);
    w.u8(g.length);
    for (const v of g) w.u8(v);
    w.text(model.name); w.text(model.nameEn); w.text(model.comment); w.text(model.commentEn);

    w.i32(model.vertices.length);
    for (const v of model.vertices) w.bytes(v);
    w.i32(model.faces.length);
    for (const f of model.faces) w.index(f, vSize, true);
    w.i32(model.textures.length);
    for (const t of model.textures) w.text(t);
    w.i32(model.materials.length);
    for (const m of model.materials) {
        w.text(m.name); w.text(m.nameEn);
        w.floats(m.diffuse); w.floats(m.specular); w.f32(m.specularPower); w.floats(m.ambient);
        w.u8(m.flag); w.floats(m.edgeColor); w.f32(m.edgeSize);
        w.index(m.texture, tSize); w.index(m.sphere, tSize); w.u8(m.sphereMode); w.u8(m.sharedToon);
        if (m.sharedToon) w.u8(m.toon); else w.index(m.toon, tSize);
        w.text(m.memo);
        w.i32(m.indexCount);
    }
    w.i32(model.boneCount);
    w.bytes(model.bones);
    w.i32(model.morphs.length);
    for (const m of model.morphs) {
        w.text(m.name); w.text(m.nameEn); w.u8(m.panel); w.u8(m.type);
        w.i32(m.entries.length);
        for (const e of m.entries as Record<string, unknown>[]) {
            const t = m.type;
            if (t === 0 || t === 9) { w.index(e.index as number, moSize); w.f32(e.ratio as number); }
            else if (t === 1) { w.index(e.index as number, vSize, true); w.floats(e.offset as number[]); }
            else if (t === 2) { w.index(e.index as number, bSize); w.floats(e.move as number[]); w.floats(e.rotation as number[]); }
            else if (t >= 3 && t <= 7) { w.index(e.index as number, vSize, true); w.floats(e.value as number[]); }
            else if (t === 8) { w.index(e.index as number, mSize); w.u8(e.op as number); w.floats(e.values as number[]); }
            else { w.index(e.index as number, rSize); w.u8(e.local as number); w.floats(e.velocity as number[]); w.floats(e.torque as number[]); }
        }
    }
    w.i32(model.frames.length);
    for (const f of model.frames) {
        w.text(f.name); w.text(f.nameEn); w.u8(f.special);
        w.i32(f.items.length);
        for (const it of f.items) { w.u8(it.type); w.index(it.index, it.type === 0 ? bSize : moSize); }
    }
    w.bytes(model.rest);
    return w.result();
}

// ---------- vertex records ----------

export function vertexPosition(v: Uint8Array): [number, number, number] {
    const d = new DataView(v.buffer, v.byteOffset, v.byteLength);
    return [d.getFloat32(0, true), d.getFloat32(4, true), d.getFloat32(8, true)];
}

export function vertexNormal(v: Uint8Array): [number, number, number] {
    const d = new DataView(v.buffer, v.byteOffset, v.byteLength);
    return [d.getFloat32(12, true), d.getFloat32(16, true), d.getFloat32(20, true)];
}

/** A copy of a vertex record with a new position (and uv, when given) */
export function withPosition(v: Uint8Array, p: readonly number[], uv?: readonly number[]): Uint8Array {
    const out = v.slice();
    const d = new DataView(out.buffer);
    d.setFloat32(0, p[0]!, true);
    d.setFloat32(4, p[1]!, true);
    d.setFloat32(8, p[2]!, true);
    if (uv) {
        d.setFloat32(24, uv[0]!, true);
        d.setFloat32(28, uv[1]!, true);
    }
    return out;
}

/** Each material's first face index (into model.faces) */
export function materialStarts(model: PmxModel): number[] {
    const starts: number[] = [];
    let at = 0;
    for (const m of model.materials) {
        starts.push(at);
        at += m.indexCount;
    }
    return starts;
}

/** 28 numbers of a material morph that adds `alpha` to the diffuse alpha and changes nothing else */
export function addAlpha(alpha = 1): number[] {
    const v = new Array<number>(28).fill(0);
    v[3] = alpha;
    return v;
}
