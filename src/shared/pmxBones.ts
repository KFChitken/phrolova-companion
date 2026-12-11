// Reading only the skeleton of a PMX model: bone names, parents and rest positions (and which bones are IK).
// Vertices, faces, textures and materials are stepped over. Used to fit converted motions to a model.

export interface PmxBone {
    name: string;
    parent: number;
    /** Rest position, model space (MMD units, left-handed, she faces -Z) */
    pos: [number, number, number];
    flags: number;
    /** Rotation inherited from another bone (付与), if any */
    inherit: { parent: number; ratio: number; rotation: boolean; translation: boolean } | null;
    /** IK: its target, how many times a frame it solves and the most it turns a link each time (radians), its links */
    ik: { target: number; loops: number; limit: number; links: number[] } | null;
}

export function readPmxBones(data: Uint8Array): PmxBone[] {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (String.fromCharCode(data[0]!, data[1]!, data[2]!, data[3]!) !== "PMX ") throw new Error("不是 PMX 文件");
    let pos = 8;
    const globalsCount = data[pos++]!;
    const globals = Array.from(data.subarray(pos, pos + globalsCount));
    pos += globalsCount;
    const [encoding, extraUv, vertexIndexSize, textureIndexSize, materialIndexSize, boneIndexSize] = globals as [number, number, number, number, number, number];
    const decoder = new TextDecoder(encoding === 0 ? "utf-16le" : "utf-8");

    const i32 = (): number => {
        const v = view.getInt32(pos, true);
        pos += 4;
        return v;
    };
    const f32 = (): number => {
        const v = view.getFloat32(pos, true);
        pos += 4;
        return v;
    };
    const text = (): string => {
        const n = i32();
        const s = decoder.decode(data.subarray(pos, pos + n));
        pos += n;
        return s;
    };
    const index = (size: number): number => {
        const v = size === 1 ? view.getInt8(pos) : size === 2 ? view.getInt16(pos, true) : view.getInt32(pos, true);
        pos += size;
        return v;
    };
    const vec3 = (): [number, number, number] => [f32(), f32(), f32()];

    for (let i = 0; i < 4; i++) text(); // names and comments

    // vertices
    const vertexCount = i32();
    for (let v = 0; v < vertexCount; v++) {
        pos += 12 + 12 + 8 + 16 * extraUv;
        const weightType = data[pos++]!;
        switch (weightType) {
            case 0:
                pos += boneIndexSize;
                break;
            case 1:
                pos += boneIndexSize * 2 + 4;
                break;
            case 2:
            case 4:
                pos += boneIndexSize * 4 + 16;
                break;
            case 3:
                pos += boneIndexSize * 2 + 4 + 36;
                break;
            default:
                throw new Error(`PMX 顶点权重类型 ${weightType} 不认识`);
        }
        pos += 4; // edge scale
    }
    // faces (read the count first: `pos += i32() * …` would add to the position from before the read)
    const indexCount = i32();
    pos += indexCount * vertexIndexSize;
    // textures
    const textureCount = i32();
    for (let t = 0; t < textureCount; t++) text();
    // materials
    const materialCount = i32();
    for (let m = 0; m < materialCount; m++) {
        text();
        text();
        pos += 16 + 12 + 4 + 12 + 1 + 16 + 4;
        pos += textureIndexSize * 2 + 1;
        const sharedToon = data[pos++]!;
        pos += sharedToon ? 1 : textureIndexSize;
        text();
        pos += 4;
    }
    void materialIndexSize;

    // bones
    const boneCount = i32();
    const bones: PmxBone[] = [];
    for (let b = 0; b < boneCount; b++) {
        const name = text();
        text();
        const p = vec3();
        const parent = index(boneIndexSize);
        pos += 4; // deform layer
        const flags = view.getUint16(pos, true);
        pos += 2;
        if (flags & 0x0001) index(boneIndexSize);
        else pos += 12;
        let inherit: PmxBone["inherit"] = null;
        if (flags & 0x0300) {
            const from = index(boneIndexSize);
            const ratio = f32();
            inherit = { parent: from, ratio, rotation: !!(flags & 0x0100), translation: !!(flags & 0x0200) };
        }
        if (flags & 0x0400) pos += 12;
        if (flags & 0x0800) pos += 24;
        if (flags & 0x2000) pos += 4;
        let ik: PmxBone["ik"] = null;
        if (flags & 0x0020) {
            const target = index(boneIndexSize);
            const loops = i32();
            const limit = f32();
            const links: number[] = [];
            const n = i32();
            for (let l = 0; l < n; l++) {
                links.push(index(boneIndexSize));
                if (data[pos++]) pos += 24;
            }
            ik = { target, loops, limit, links };
        }
        bones.push({ name, parent, pos: p, flags, inherit, ik });
    }
    return bones;
}
