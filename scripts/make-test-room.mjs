// Writes a synthetic room for automated tests of her home (plain coloured boxes, nothing copyrighted):
//   makeTestRoom(out.pmx)     a 120 × 90 unit room (about 9.6 × 7.2 m): floor, four walls with a window and a door,
//                             a rug, a sofa, a bed and a low table, as a PMX like the rooms on 模之屋
//   makeTestPiano(out.glb)    an upright piano with a bench, as a glTF binary in metres like the ones on Sketchfab
// Usage: node scripts/make-test-room.mjs room.pmx piano.glb
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { Writer } from "./make-test-model.mjs";

/** Axis-aligned box as 6 faces (24 vertices, normals facing out, or in when `inside`) */
function box(out, min, max, inside = false) {
    const [x0, y0, z0] = min;
    const [x1, y1, z1] = max;
    const faces = [
        // normal, 4 corners counter-clockwise seen from outside
        [[0, 1, 0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]],
        [[0, -1, 0], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
        [[1, 0, 0], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]],
        [[-1, 0, 0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
        [[0, 0, 1], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
        [[0, 0, -1], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]]
    ];
    for (const [n, ...corners] of faces) {
        const base = out.positions.length;
        const normal = inside ? n.map((v) => -v) : n;
        for (const c of corners) {
            out.positions.push(c);
            out.normals.push(normal);
        }
        // both windings would make it double sided; MMD materials are double sided anyway, keep one
        if (inside) out.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
        else out.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
}

const mesh = () => ({ positions: [], normals: [], indices: [] });

export function makeTestRoom(outPath) {
    const W = 60; // half width (x)
    const D = 45; // half depth (z)
    const H = 34; // wall height
    const T = 1.5; // wall thickness
    const parts = [
        { name: "地板", color: [0.55, 0.42, 0.32, 1], m: mesh() },
        { name: "墙", color: [0.78, 0.74, 0.7, 1], m: mesh() },
        { name: "窗", color: [0.55, 0.7, 0.9, 1], m: mesh() },
        { name: "门", color: [0.42, 0.3, 0.24, 1], m: mesh() },
        { name: "地毯", color: [0.45, 0.25, 0.3, 1], m: mesh() },
        { name: "沙发", color: [0.3, 0.36, 0.5, 1], m: mesh() },
        { name: "床", color: [0.85, 0.82, 0.78, 1], m: mesh() },
        { name: "桌子", color: [0.35, 0.25, 0.2, 1], m: mesh() }
    ];
    const P = Object.fromEntries(parts.map((p) => [p.name, p.m]));

    box(P["地板"], [-W, -1, -D], [W, 0, D]);
    // walls: back (-Z) has the window, front (+Z) has the door gap at x 20..32, left and right plain
    box(P["墙"], [-W, 0, -D - T], [W, H, -D]);
    box(P["墙"], [-W - T, 0, -D], [-W, H, D]);
    box(P["墙"], [W, 0, -D], [W + T, H, D]);
    box(P["墙"], [-W, 0, D], [20, H, D + T]);
    box(P["墙"], [32, 0, D], [W, H, D + T]);
    box(P["墙"], [20, 26, D], [32, H, D + T]);
    box(P["门"], [20, 0, D + T], [32, 26, D + T + 0.3]); // closed door just outside the gap
    box(P["窗"], [-22, 10, -D - 0.05], [2, 28, -D + 0.1]);
    box(P["地毯"], [-30, 0, -14], [6, 0.15, 10]);
    // sofa facing +Z (toward the room), back against the back wall, under the window
    box(P["沙发"], [-34, 0, -D + 1], [-8, 4.6, -D + 11]); // seat
    box(P["沙发"], [-34, 4.6, -D + 1], [-8, 12, -D + 4]); // back
    box(P["沙发"], [-36, 0, -D + 1], [-34, 7.5, -D + 11]); // arms
    box(P["沙发"], [-8, 0, -D + 1], [-6, 7.5, -D + 11]);
    // low table in front of the sofa
    box(P["桌子"], [-26, 0, -24], [-14, 3.5, -18]);
    // bed along the left wall, head at the back
    box(P["床"], [-W + 1, 0, 2], [-W + 21, 5.5, 32]);
    box(P["床"], [-W + 1, 5.5, 2], [-W + 21, 12, 4]); // headboard

    // one bone for everything (rooms on 模之屋 have a handful; the app does not need them)
    const verts = [];
    const indicesByMat = [];
    for (const p of parts) {
        const base = verts.length;
        p.m.positions.forEach((pos, i) => verts.push({ pos, normal: p.m.normals[i] }));
        indicesByMat.push(p.m.indices.map((i) => i + base));
    }

    const w = new Writer();
    w.bytes([0x50, 0x4d, 0x58, 0x20]);
    w.f32(2.0);
    w.bytes([8, 0, 0, 4, 4, 4, 4, 4, 4]);
    w.text("测试房间");
    w.text("test room");
    w.text("");
    w.text("");
    w.i32(verts.length);
    for (const v of verts) {
        w.f32(...v.pos, ...v.normal, 0, 0);
        w.u8(0);
        w.i32(0);
        w.f32(1);
    }
    const all = indicesByMat.flat();
    w.i32(all.length);
    for (const i of all) w.i32(i);
    w.i32(0); // textures
    w.i32(parts.length);
    parts.forEach((p, i) => {
        w.text(p.name);
        w.text(p.name);
        w.f32(...p.color);
        w.f32(0, 0, 0, 5);
        w.f32(...p.color.slice(0, 3).map((c) => c * 0.6));
        w.u8(0x01 | 0x02 | 0x04 | 0x08); // double sided, ground shadow, casts and receives shadows, no edge
        w.f32(0, 0, 0, 1, 0);
        w.i32(-1);
        w.i32(-1);
        w.u8(0);
        w.u8(1);
        w.u8(0);
        w.text("");
        w.i32(indicesByMat[i].length);
    });
    w.i32(1);
    w.text("センター");
    w.text("center");
    w.f32(0, 0, 0);
    w.i32(-1);
    w.i32(0);
    w.u16(0x2 | 0x8 | 0x10);
    w.f32(0, 1, 0);
    w.i32(0); // morphs
    w.i32(0); // display frames
    w.i32(0); // rigid bodies
    w.i32(0); // joints
    writeFileSync(outPath, w.result());
    return { vertices: verts.length, materials: parts.length };
}

/** An upright piano with a bench in metres, keys toward +Z, as a single-file glTF (.glb) */
export function makeTestPiano(outPath) {
    const parts = [
        { name: "body", color: [0.06, 0.05, 0.05, 1], m: mesh() },
        { name: "keys", color: [0.95, 0.94, 0.9, 1], m: mesh() },
        { name: "bench", color: [0.1, 0.08, 0.07, 1], m: mesh() }
    ];
    const [body, keys, bench] = parts.map((p) => p.m);
    box(body, [-0.75, 0, -0.3], [0.75, 1.25, 0.05]); // cabinet
    box(body, [-0.75, 0.7, 0.05], [0.75, 0.76, 0.32]); // key bed
    box(keys, [-0.7, 0.76, 0.12], [0.7, 0.78, 0.32]);
    box(bench, [-0.4, 0.33, 0.62], [0.4, 0.39, 0.95]);
    box(bench, [-0.38, 0, 0.64], [-0.34, 0.33, 0.68]);
    box(bench, [0.34, 0, 0.64], [0.38, 0.33, 0.68]);
    box(bench, [-0.38, 0, 0.89], [-0.34, 0.33, 0.93]);
    box(bench, [0.34, 0, 0.89], [0.38, 0.33, 0.93]);

    const chunks = [];
    const bufferViews = [];
    const accessors = [];
    let offset = 0;
    const push = (buf, target) => {
        const pad = (4 - (buf.length % 4)) % 4;
        chunks.push(buf, Buffer.alloc(pad));
        bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: buf.length, target });
        offset += buf.length + pad;
        return bufferViews.length - 1;
    };
    const primitives = parts.map((p, i) => {
        const pos = Buffer.alloc(p.m.positions.length * 12);
        const nor = Buffer.alloc(p.m.normals.length * 12);
        const min = [Infinity, Infinity, Infinity];
        const max = [-Infinity, -Infinity, -Infinity];
        p.m.positions.forEach((v, k) => {
            v.forEach((c, j) => {
                pos.writeFloatLE(c, k * 12 + j * 4);
                min[j] = Math.min(min[j], c);
                max[j] = Math.max(max[j], c);
            });
            p.m.normals[k].forEach((c, j) => nor.writeFloatLE(c, k * 12 + j * 4));
        });
        // glTF is right-handed with counter-clockwise front faces, like the boxes above
        const idx = Buffer.alloc(p.m.indices.length * 4);
        p.m.indices.forEach((v, k) => idx.writeUInt32LE(v, k * 4));
        accessors.push({ bufferView: push(pos, 34962), componentType: 5126, count: p.m.positions.length, type: "VEC3", min, max });
        accessors.push({ bufferView: push(nor, 34962), componentType: 5126, count: p.m.normals.length, type: "VEC3" });
        accessors.push({ bufferView: push(idx, 34963), componentType: 5125, count: p.m.indices.length, type: "SCALAR" });
        return { attributes: { POSITION: accessors.length - 3, NORMAL: accessors.length - 2 }, indices: accessors.length - 1, material: i };
    });
    const bin = Buffer.concat(chunks);
    const gltf = {
        asset: { version: "2.0", generator: "phrolova-companion test" },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ name: "piano", mesh: 0 }],
        meshes: [{ name: "piano", primitives }],
        materials: parts.map((p) => ({ name: p.name, pbrMetallicRoughness: { baseColorFactor: p.color, metallicFactor: 0, roughnessFactor: 0.5 } })),
        accessors,
        bufferViews,
        buffers: [{ byteLength: bin.length }]
    };
    let json = Buffer.from(JSON.stringify(gltf), "utf8");
    json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
    const header = Buffer.alloc(12);
    header.writeUInt32LE(0x46546c67, 0); // "glTF"
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);
    const chunk = (type, data) => {
        const h = Buffer.alloc(8);
        h.writeUInt32LE(data.length, 0);
        h.writeUInt32LE(type, 4);
        return Buffer.concat([h, data]);
    };
    writeFileSync(outPath, Buffer.concat([header, chunk(0x4e4f534a, json), chunk(0x004e4942, bin)]));
    return { bytes: 12 + 16 + json.length + bin.length };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
    const [room, piano] = process.argv.slice(2);
    if (!room) {
        console.error("usage: node scripts/make-test-room.mjs room.pmx [piano.glb]");
        process.exit(1);
    }
    console.log(makeTestRoom(room));
    if (piano) console.log(makeTestPiano(piano));
}
