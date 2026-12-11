// What a stage or prop model needs beside it (its textures) and which bones it has (to tell which stage a dance's
// stage motion was made for), read straight from the file: PMX, PMD (MMD's older format), .x (MMD's accessories) and
// glTF. Only the parts needed are read; vertices, faces and the rest are stepped over.

import { readPmxBones } from "./pmxBones.ts";
import { decodeSjis } from "./sjis.ts";
import { parseX, xTextures } from "./xfile.ts";

/** A PMX's texture table, as written (paths relative to the model, MMD writes "\") */
export function readPmxTextures(data: Uint8Array): string[] {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (String.fromCharCode(data[0]!, data[1]!, data[2]!, data[3]!) !== "PMX ") throw new Error("不是 PMX 文件");
    let pos = 8;
    const globalsCount = data[pos++]!;
    const globals = Array.from(data.subarray(pos, pos + globalsCount));
    pos += globalsCount;
    const [encoding, extraUv, vertexIndexSize, , , boneIndexSize] = globals as [number, number, number, number, number, number];
    const decoder = new TextDecoder(encoding === 0 ? "utf-16le" : "utf-8");
    const i32 = (): number => {
        const v = view.getInt32(pos, true);
        pos += 4;
        return v;
    };
    const text = (): string => {
        const n = i32();
        if (n < 0 || pos + n > data.length) throw new Error("PMX 文件不完整");
        const s = decoder.decode(data.subarray(pos, pos + n));
        pos += n;
        return s;
    };
    for (let i = 0; i < 4; i++) text();
    const vertexCount = i32();
    for (let v = 0; v < vertexCount; v++) {
        pos += 12 + 12 + 8 + 16 * extraUv;
        const weightType = data[pos++]!;
        if (weightType === 0) pos += boneIndexSize;
        else if (weightType === 1) pos += boneIndexSize * 2 + 4;
        else if (weightType === 2 || weightType === 4) pos += boneIndexSize * 4 + 16;
        else if (weightType === 3) pos += boneIndexSize * 2 + 4 + 36;
        else throw new Error(`PMX 顶点权重类型 ${weightType} 不认识`);
        pos += 4;
        if (pos > data.length) throw new Error("PMX 文件不完整");
    }
    const indexCount = i32();
    pos += indexCount * vertexIndexSize;
    const textureCount = i32();
    if (textureCount < 0 || textureCount > 10000) throw new Error("PMX 文件不完整");
    const out: string[] = [];
    for (let t = 0; t < textureCount; t++) out.push(text());
    return out;
}

/** PMD: the header, then vertices (38 bytes), face indexes (2 bytes), materials (70 bytes, the texture last) */
function pmdLayout(data: Uint8Array): { view: DataView; materialsAt: number; materialCount: number } {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (String.fromCharCode(data[0]!, data[1]!, data[2]!) !== "Pmd") throw new Error("不是 PMD 文件");
    let pos = 3 + 4 + 20 + 256;
    const vertices = view.getUint32(pos, true);
    pos += 4 + vertices * 38;
    const indexes = view.getUint32(pos, true);
    pos += 4 + indexes * 2;
    const materialCount = view.getUint32(pos, true);
    pos += 4;
    if (pos + materialCount * 70 > data.length) throw new Error("PMD 文件不完整");
    return { view, materialsAt: pos, materialCount };
}

/** A fixed-length Shift_JIS name (ends at the first 0 byte) */
function sjisName(data: Uint8Array, at: number, len: number): string {
    const bytes = data.subarray(at, at + len);
    const end = bytes.indexOf(0);
    return decodeSjis(end < 0 ? bytes : bytes.subarray(0, end));
}

export function readPmdTextures(data: Uint8Array): string[] {
    const { materialsAt, materialCount } = pmdLayout(data);
    const out: string[] = [];
    for (let m = 0; m < materialCount; m++) {
        const name = sjisName(data, materialsAt + m * 70 + 50, 20);
        if (name) out.push(name);
    }
    return out;
}

export function readPmdBoneNames(data: Uint8Array): string[] {
    const { view, materialsAt, materialCount } = pmdLayout(data);
    let pos = materialsAt + materialCount * 70;
    const count = view.getUint16(pos, true);
    pos += 2;
    if (pos + count * 39 > data.length) throw new Error("PMD 文件不完整");
    const out: string[] = [];
    for (let b = 0; b < count; b++) out.push(sjisName(data, pos + b * 39, 20));
    return out;
}

/** A glTF's buffers and pictures that are files beside it (a .glb usually holds everything itself) */
export function gltfRefs(data: Uint8Array): string[] {
    let json: unknown;
    try {
        if (String.fromCharCode(data[0]!, data[1]!, data[2]!, data[3]!) === "glTF") {
            const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
            const len = view.getUint32(12, true);
            json = JSON.parse(new TextDecoder().decode(data.subarray(20, 20 + len)));
        } else json = JSON.parse(new TextDecoder().decode(data));
    } catch {
        return [];
    }
    const j = json as { buffers?: { uri?: unknown }[]; images?: { uri?: unknown }[] };
    const uris = [...(j.buffers ?? []), ...(j.images ?? [])].map((b) => b.uri).filter((u): u is string => typeof u === "string" && !u.startsWith("data:"));
    return uris.map((u) => {
        try {
            return decodeURIComponent(u);
        } catch {
            return u;
        }
    });
}

/** The files a model points at, as written in it (empty when it cannot be read) */
export function modelTextureNames(ext: string, data: Uint8Array): string[] {
    try {
        switch (ext.toLowerCase()) {
            case ".pmx":
                return readPmxTextures(data);
            case ".pmd":
                return readPmdTextures(data);
            case ".x":
                return xTextures(data);
            case ".gltf":
            case ".glb":
                return gltfRefs(data);
            default:
                return [];
        }
    } catch {
        return [];
    }
}

/** A model's bone names (PMX / PMD; other kinds have none a motion can move) */
export function modelBoneNames(ext: string, data: Uint8Array): string[] {
    try {
        if (ext.toLowerCase() === ".pmx") return readPmxBones(data).map((b) => b.name);
        if (ext.toLowerCase() === ".pmd") return readPmdBoneNames(data);
    } catch {
        // unreadable: none
    }
    return [];
}

export interface Bounds {
    min: [number, number, number];
    max: [number, number, number];
}

function grow(b: Bounds, x: number, y: number, z: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    if (x < b.min[0]) b.min[0] = x;
    if (y < b.min[1]) b.min[1] = y;
    if (z < b.min[2]) b.min[2] = z;
    if (x > b.max[0]) b.max[0] = x;
    if (y > b.max[1]) b.max[1] = y;
    if (z > b.max[2]) b.max[2] = z;
}

const emptyBounds = (): Bounds => ({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });

/** The box a PMX's vertices fill, at rest (MMD units) */
function pmxBounds(data: Uint8Array): Bounds {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let pos = 8;
    const globalsCount = data[pos++]!;
    const globals = Array.from(data.subarray(pos, pos + globalsCount));
    pos += globalsCount;
    const [, extraUv, , , , boneIndexSize] = globals as [number, number, number, number, number, number];
    for (let i = 0; i < 4; i++) pos += 4 + view.getInt32(pos, true);
    const vertexCount = view.getInt32(pos, true);
    pos += 4;
    const b = emptyBounds();
    for (let v = 0; v < vertexCount; v++) {
        grow(b, view.getFloat32(pos, true), view.getFloat32(pos + 4, true), view.getFloat32(pos + 8, true));
        pos += 12 + 12 + 8 + 16 * extraUv;
        const weightType = data[pos++]!;
        if (weightType === 0) pos += boneIndexSize;
        else if (weightType === 1) pos += boneIndexSize * 2 + 4;
        else if (weightType === 2 || weightType === 4) pos += boneIndexSize * 4 + 16;
        else if (weightType === 3) pos += boneIndexSize * 2 + 4 + 36;
        else throw new Error("PMX 顶点权重类型不认识");
        pos += 4;
        if (pos > data.length) throw new Error("PMX 文件不完整");
    }
    return b;
}

function pmdBounds(data: Uint8Array): Bounds {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let pos = 3 + 4 + 20 + 256;
    const vertices = view.getUint32(pos, true);
    pos += 4;
    if (pos + vertices * 38 > data.length) throw new Error("PMD 文件不完整");
    const b = emptyBounds();
    for (let v = 0; v < vertices; v++, pos += 38) grow(b, view.getFloat32(pos, true), view.getFloat32(pos + 4, true), view.getFloat32(pos + 8, true));
    return b;
}

/** glTF keeps each position list's box: their union (in metres, ignoring how the nodes are placed) */
function gltfBounds(data: Uint8Array): Bounds {
    let json: { accessors?: { min?: number[]; max?: number[] }[]; meshes?: { primitives?: { attributes?: { POSITION?: number } }[] }[] };
    if (String.fromCharCode(data[0]!, data[1]!, data[2]!, data[3]!) === "glTF") {
        const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
        json = JSON.parse(new TextDecoder().decode(data.subarray(20, 20 + view.getUint32(12, true))));
    } else json = JSON.parse(new TextDecoder().decode(data));
    const b = emptyBounds();
    for (const m of json.meshes ?? []) {
        for (const p of m.primitives ?? []) {
            const a = typeof p.attributes?.POSITION === "number" ? json.accessors?.[p.attributes.POSITION] : undefined;
            if (a?.min?.length === 3 && a.max?.length === 3) {
                grow(b, a.min[0]!, a.min[1]!, a.min[2]!);
                grow(b, a.max[0]!, a.max[1]!, a.max[2]!);
            }
        }
    }
    return b;
}

/** The box a model fills, in MMD units (glTF's metres made into them), or null when it cannot be read */
export function modelBounds(ext: string, data: Uint8Array, metersToMmd = 12.5): Bounds | null {
    try {
        let b: Bounds;
        const e = ext.toLowerCase();
        if (e === ".pmx") b = pmxBounds(data);
        else if (e === ".pmd") b = pmdBounds(data);
        else if (e === ".x") {
            b = emptyBounds();
            for (const p of parseXParts(data)) for (let i = 0; i + 2 < p.length; i += 3) grow(b, p[i]!, p[i + 1]!, p[i + 2]!);
        } else if (e === ".glb" || e === ".gltf") {
            b = gltfBounds(data);
            b = { min: b.min.map((v) => v * metersToMmd) as Bounds["min"], max: b.max.map((v) => v * metersToMmd) as Bounds["max"] };
        } else return null;
        return Number.isFinite(b.min[0]) ? b : null;
    } catch {
        return null;
    }
}

function parseXParts(data: Uint8Array): Float32Array[] {
    return parseX(data).parts.map((p) => p.positions);
}
