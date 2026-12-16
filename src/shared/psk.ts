// Reading a .psk file: the mesh format Unreal tools export (ActorX, UEViewer, FModel). Her prop kit (弗洛洛套件,
// only on the owner's Mac) is in it: the lycoris wand she sits on (shared/wand.ts) and its petals. Only what drawing
// the mesh as it rests needs is read: points, the corners of its faces (a point with a texture coordinate, a "wedge"),
// the faces, the materials' names and the normals. Bones, weights and morphs are left alone.
//
// The file is a row of chunks, each a 32-byte header (its name in 20 bytes, a type flag, the size of one item and how
// many there are, three little-endian int32) followed by its items. Positions are in the file's own axes: Unreal's,
// centimetres, X forward, Y right, Z up (a left-handed frame, like her scene's).
// (.ts extensions and no DOM or Node: the Node test runner loads this file directly, and her page uses it as it is)

export interface PskMesh {
    /** Per wedge (a corner as drawn): where it is (x, y, z in the file's axes, cm) */
    positions: Float32Array;
    /** …its texture coordinates (u, v; v counted down from the top of the picture, as in the file) */
    uvs: Float32Array;
    /** …and its normal (x, y, z), or null when the file has none */
    normals: Float32Array | null;
    /** Three wedges for each face */
    indices: Uint32Array;
    /** Each face's material (an index into `materials`) */
    faceMaterials: Uint8Array;
    materials: string[];
    /** The smallest box around its points (cm, the file's axes) */
    min: [number, number, number];
    max: [number, number, number];
}

interface Chunk {
    at: number;
    size: number;
    count: number;
}

const HEADER = 32;

/** The name at `at`, up to its first zero byte (Latin-1) */
function nameAt(bytes: Uint8Array, at: number, max: number): string {
    let out = "";
    for (let i = 0; i < max; i++) {
        const c = bytes[at + i]!;
        if (c === 0) break;
        out += String.fromCharCode(c);
    }
    return out.trim();
}

/** Its chunks by name (the first of each), or an error saying what is wrong with the file */
function chunksOf(bytes: Uint8Array, view: DataView): Map<string, Chunk> {
    const out = new Map<string, Chunk>();
    let at = 0;
    while (at + HEADER <= bytes.length) {
        const name = nameAt(bytes, at, 20);
        const size = view.getInt32(at + 24, true);
        const count = view.getInt32(at + 28, true);
        if (size < 0 || count < 0 || at + HEADER + size * count > bytes.length) throw new Error(`psk: chunk ${name || "?"} runs past the end of the file`);
        if (!out.has(name)) out.set(name, { at: at + HEADER, size, count });
        at += HEADER + size * count;
    }
    if (!out.has("ACTRHEAD")) throw new Error("psk: not a .psk file (no ACTRHEAD)");
    return out;
}

/** The mesh in a .psk file's bytes; throws when they are not one, or not one this can draw */
export function parsePsk(data: ArrayBuffer | Uint8Array): PskMesh {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const chunks = chunksOf(bytes, view);
    const need = (name: string, size: number | number[]): Chunk => {
        const c = chunks.get(name);
        if (!c) throw new Error(`psk: no ${name}`);
        const sizes = Array.isArray(size) ? size : [size];
        if (!sizes.includes(c.size)) throw new Error(`psk: ${name} items are ${c.size} bytes, not ${sizes.join(" or ")}`);
        return c;
    };

    const pts = need("PNTS0000", 12);
    const points = new Float32Array(pts.count * 3);
    for (let i = 0; i < pts.count * 3; i++) points[i] = view.getFloat32(pts.at + i * 4, true);

    // a wedge: its point (16 bits and two spare bytes, or 32 bits in a file with more than 65536 of them), u, v, its
    // material and a spare byte, padding
    const wx = need("VTXW0000", 16);
    const wide = wx.count > 65536;
    const positions = new Float32Array(wx.count * 3);
    const uvs = new Float32Array(wx.count * 2);
    const pointOf = new Uint32Array(wx.count);
    for (let i = 0; i < wx.count; i++) {
        const at = wx.at + i * 16;
        const p = wide ? view.getUint32(at, true) : view.getUint16(at, true);
        if (p >= pts.count) throw new Error(`psk: wedge ${i} names point ${p} of ${pts.count}`);
        pointOf[i] = p;
        positions[i * 3] = points[p * 3]!;
        positions[i * 3 + 1] = points[p * 3 + 1]!;
        positions[i * 3 + 2] = points[p * 3 + 2]!;
        uvs[i * 2] = view.getFloat32(at + 4, true);
        uvs[i * 2 + 1] = view.getFloat32(at + 8, true);
    }

    // a face: three wedges (16 bits each, or 32 in FACE3200), its material, a spare byte, smoothing groups (32 bits)
    const f32 = chunks.get("FACE3200");
    const fc = f32 ? need("FACE3200", 18) : need("FACE0000", 12);
    const big = !!f32;
    const indices = new Uint32Array(fc.count * 3);
    const faceMaterials = new Uint8Array(fc.count);
    for (let i = 0; i < fc.count; i++) {
        const at = fc.at + i * fc.size;
        for (let k = 0; k < 3; k++) {
            const wdg = big ? view.getUint32(at + k * 4, true) : view.getUint16(at + k * 2, true);
            if (wdg >= wx.count) throw new Error(`psk: face ${i} names wedge ${wdg} of ${wx.count}`);
            indices[i * 3 + k] = wdg;
        }
        faceMaterials[i] = view.getUint8(at + (big ? 12 : 6));
    }

    const mt = chunks.get("MATT0000");
    const materials: string[] = [];
    if (mt && mt.size >= 64) for (let i = 0; i < mt.count; i++) materials.push(nameAt(bytes, mt.at + i * mt.size, 64));

    // normals: one for each point (as the exporters write them), or one for each wedge
    let normals: Float32Array | null = null;
    const nm = chunks.get("VTXNORMS");
    if (nm && nm.size === 12 && (nm.count === pts.count || nm.count === wx.count)) {
        const perPoint = nm.count === pts.count;
        normals = new Float32Array(wx.count * 3);
        for (let i = 0; i < wx.count; i++) {
            const n = perPoint ? pointOf[i]! : i;
            for (let k = 0; k < 3; k++) normals[i * 3 + k] = view.getFloat32(nm.at + (n * 3 + k) * 4, true);
        }
    }

    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pts.count; i++) {
        for (let k = 0; k < 3; k++) {
            const v = points[i * 3 + k]!;
            if (v < min[k]!) min[k] = v;
            if (v > max[k]!) max[k] = v;
        }
    }
    if (!pts.count) throw new Error("psk: no points");
    return { positions, uvs, normals, indices, faceMaterials, materials, min, max };
}

/** A small .psk file (tests, and the stand-in kit the smoke test makes): these points as wedges, these faces */
export function writePsk(mesh: { points: readonly (readonly [number, number, number])[]; uvs: readonly (readonly [number, number])[]; faces: readonly (readonly [number, number, number])[]; material?: string }): Uint8Array {
    const n = mesh.points.length;
    const chunks: { name: string; size: number; count: number; fill: (v: DataView, at: number) => void }[] = [
        { name: "ACTRHEAD", size: 0, count: 0, fill: () => {} },
        {
            name: "PNTS0000",
            size: 12,
            count: n,
            fill: (v, at) => mesh.points.forEach((p, i) => p.forEach((c, k) => v.setFloat32(at + (i * 3 + k) * 4, c, true)))
        },
        {
            name: "VTXW0000",
            size: 16,
            count: n,
            fill: (v, at) =>
                mesh.uvs.forEach((uv, i) => {
                    v.setUint16(at + i * 16, i, true);
                    v.setFloat32(at + i * 16 + 4, uv[0], true);
                    v.setFloat32(at + i * 16 + 8, uv[1], true);
                })
        },
        {
            name: "FACE0000",
            size: 12,
            count: mesh.faces.length,
            fill: (v, at) => mesh.faces.forEach((f, i) => f.forEach((w, k) => v.setUint16(at + i * 12 + k * 2, w, true)))
        },
        {
            name: "MATT0000",
            size: 88,
            count: 1,
            fill: (v, at) => {
                const name = mesh.material ?? "MI_Test";
                for (let i = 0; i < Math.min(63, name.length); i++) v.setUint8(at + i, name.charCodeAt(i) & 0x7f);
            }
        }
    ];
    const total = chunks.reduce((sum, c) => sum + HEADER + c.size * c.count, 0);
    const out = new Uint8Array(total);
    const view = new DataView(out.buffer);
    let at = 0;
    for (const c of chunks) {
        for (let i = 0; i < c.name.length; i++) out[at + i] = c.name.charCodeAt(i);
        view.setInt32(at + 20, c.name === "ACTRHEAD" ? 20220723 : 0, true);
        view.setInt32(at + 24, c.size, true);
        view.setInt32(at + 28, c.count, true);
        c.fill(view, at + HEADER);
        at += HEADER + c.size * c.count;
    }
    return out;
}
