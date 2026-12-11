// Writes synthetic stages and props for automated tests of the workshop's 场景道具 (made in code, nothing copyrighted):
//   makeTestStage(dir)        stage/舞台.pmx: a 70-unit square stage whose floor is 1.5 units up (so placing it must
//                             lower it to the people's feet), a back wall, and two light bars on the bones ライト1 /
//                             ライト2 that a stage motion swings; its floor points at tex/floor.bmp (written beside it)
//   makeTestMic(out.pmx)      a hand microphone about 3 units long (25 cm) on one bone マイク
//   makeTestStand(out.pmx)    a microphone stand, 20 units tall: too big to hold, it goes on the floor
//   makeTestFan(out.x)        a folding fan as a text .x accessory (MMD's accessory format) with its own texture
//   makeStageMotion(out.vmd)  ライト1 and ライト2 swinging over 120 frames (no dancer's bones: a stage's motion)
//   makeCharacterLike(out.pmx) a model with a dancer's bones (センター, 上半身, 頭, arms...): not a stage or a prop
// Usage: node scripts/make-test-sets.mjs <folder>
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { Writer } from "./make-test-model.mjs";
import { makeTestVmd } from "./make-test-vmd.mjs";

/** Axis-aligned box as 6 faces (24 vertices, normals facing out), on one bone */
function box(out, min, max, bone = 0) {
    const [x0, y0, z0] = min;
    const [x1, y1, z1] = max;
    const faces = [
        [[0, 1, 0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]],
        [[0, -1, 0], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
        [[1, 0, 0], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]],
        [[-1, 0, 0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
        [[0, 0, 1], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
        [[0, 0, -1], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]]
    ];
    const uv = [
        [0, 0],
        [0, 1],
        [1, 1],
        [1, 0]
    ];
    for (const [n, ...corners] of faces) {
        const base = out.verts.length;
        corners.forEach((c, i) => out.verts.push({ pos: c, normal: n, uv: [(c[0] - x0) / Math.max(1e-6, x1 - x0) || uv[i][0], (c[2] - z0) / Math.max(1e-6, z1 - z0) || uv[i][1]], bone }));
        out.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
}

/**
 * A PMX: `materials` [{ name, color, texture (index or -1), parts: [[min, max, bone]] }], `bones` [{ name, pos, parent }],
 * `textures` (paths as written in the model)
 */
function writePmx(outPath, { name, materials, bones, textures = [] }) {
    const verts = [];
    const counts = [];
    const indices = [];
    for (const m of materials) {
        const part = { verts, indices: [] };
        for (const [min, max, bone] of m.parts) box(part, min, max, bone);
        counts.push(part.indices.length);
        indices.push(...part.indices);
    }
    const w = new Writer();
    w.bytes([0x50, 0x4d, 0x58, 0x20]);
    w.f32(2.0);
    // utf-16, no extra uv, index sizes: vertex 4, texture 4, material 4, bone 4, morph 4, rigid body 4
    w.bytes([8, 0, 0, 4, 4, 4, 4, 4, 4]);
    w.text(name);
    w.text(name);
    w.text("");
    w.text("");
    w.i32(verts.length);
    for (const v of verts) {
        w.f32(...v.pos, ...v.normal, ...v.uv);
        w.u8(0); // BDEF1
        w.i32(v.bone);
        w.f32(1);
    }
    w.i32(indices.length);
    for (const i of indices) w.i32(i);
    w.i32(textures.length);
    for (const t of textures) w.text(t);
    w.i32(materials.length);
    materials.forEach((m, i) => {
        w.text(m.name);
        w.text(m.name);
        w.f32(...m.color);
        w.f32(0.2, 0.2, 0.2, 8);
        w.f32(...m.color.slice(0, 3).map((c) => c * 0.5));
        w.u8(0x01 | 0x02 | 0x04 | 0x08); // double sided, ground shadow, casts and receives shadows, no edge
        w.f32(0, 0, 0, 1, 0);
        w.i32(m.texture ?? -1);
        w.i32(-1);
        w.u8(0);
        w.u8(1);
        w.u8(0);
        w.text("");
        w.i32(counts[i]);
    });
    w.i32(bones.length);
    for (const b of bones) {
        w.text(b.name);
        w.text(b.name);
        w.f32(...b.pos);
        w.i32(b.parent ?? -1);
        w.i32(0);
        w.u16(0x2 | 0x4 | 0x8 | 0x10); // rotatable, movable, visible, operable
        w.f32(0, 1, 0);
    }
    w.i32(0); // morphs
    w.i32(0); // display frames
    w.i32(0); // rigid bodies
    w.i32(0); // joints
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, w.result());
}

/** A small 24-bit BMP (a 4 × 4 checker of two colours): browsers draw it, MMD reads it */
function writeBmp(outPath, a, b) {
    const size = 4;
    const row = size * 3;
    const data = Buffer.alloc(row * size);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const c = (x + y) % 2 ? a : b;
            data.writeUInt8(c[2], y * row + x * 3);
            data.writeUInt8(c[1], y * row + x * 3 + 1);
            data.writeUInt8(c[0], y * row + x * 3 + 2);
        }
    }
    const head = Buffer.alloc(54);
    head.write("BM", 0, "latin1");
    head.writeUInt32LE(54 + data.length, 2);
    head.writeUInt32LE(54, 10);
    head.writeUInt32LE(40, 14);
    head.writeInt32LE(size, 18);
    head.writeInt32LE(size, 22);
    head.writeUInt16LE(1, 26);
    head.writeUInt16LE(24, 28);
    head.writeUInt32LE(data.length, 34);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, Buffer.concat([head, data]));
}

/** The stage: floor top at y = 1.5, a back wall, two light bars that a motion swings. Returns the model's path. */
export function makeTestStage(dir) {
    const file = join(dir, "舞台.pmx");
    writeBmp(join(dir, "tex", "floor.bmp"), [70, 60, 110], [90, 80, 140]);
    writePmx(file, {
        name: "测试舞台",
        textures: ["tex\\floor.bmp"],
        bones: [
            { name: "全ての親", pos: [0, 0, 0] },
            { name: "ライト1", pos: [-15, 30, 0], parent: 0 },
            { name: "ライト2", pos: [15, 30, 0], parent: 0 }
        ],
        materials: [
            { name: "床", color: [1, 1, 1, 1], texture: 0, parts: [[[-35, 0.5, -35], [35, 1.5, 35], 0]] },
            { name: "墙", color: [0.32, 0.3, 0.42, 1], parts: [[[-35, 1.5, 28], [35, 36, 30], 0]] },
            {
                name: "灯",
                color: [1, 0.92, 0.6, 1],
                parts: [
                    [[-18, 29.5, -0.5], [-12, 30.5, 0.5], 1],
                    [[12, 29.5, -0.5], [18, 30.5, 0.5], 2]
                ]
            }
        ]
    });
    return file;
}

export function makeStageMotion(outPath) {
    const swing = (deg) => {
        const r = (deg * Math.PI) / 180 / 2;
        return [0, 0, Math.sin(r), Math.cos(r)];
    };
    const keys = [];
    for (const [bone, sign] of [
        ["ライト1", 1],
        ["ライト2", -1]
    ]) {
        keys.push({ bone, frame: 0, rot: swing(0) }, { bone, frame: 60, rot: swing(35 * sign) }, { bone, frame: 120, rot: swing(0) });
    }
    mkdirSync(dirname(outPath), { recursive: true });
    makeTestVmd(outPath, keys);
}

/** A hand microphone: handle and head, about 3 units long, standing on its bottom */
export function makeTestMic(outPath) {
    writePmx(outPath, {
        name: "测试话筒",
        bones: [{ name: "マイク", pos: [0, 0, 0] }],
        materials: [
            { name: "柄", color: [0.12, 0.12, 0.14, 1], parts: [[[-0.18, 0, -0.18], [0.18, 2.4, 0.18], 0]] },
            { name: "头", color: [0.75, 0.75, 0.8, 1], parts: [[[-0.32, 2.4, -0.32], [0.32, 3.1, 0.32], 0]] }
        ]
    });
}

/** A microphone stand: 20 units tall with a wide foot (too big to hold) */
export function makeTestStand(outPath) {
    writePmx(outPath, {
        name: "测试话筒架",
        bones: [{ name: "センター", pos: [0, 0, 0] }],
        materials: [
            {
                name: "架",
                color: [0.2, 0.2, 0.22, 1],
                parts: [
                    [[-3, 0, -3], [3, 0.4, 3], 0],
                    [[-0.2, 0.4, -0.2], [0.2, 20, 0.2], 0]
                ]
            }
        ]
    });
}

/** Something with a dancer's bones: an import leaves it alone */
export function makeCharacterLike(outPath) {
    const names = ["センター", "上半身", "下半身", "首", "頭", "左腕", "右腕"];
    writePmx(outPath, {
        name: "测试人物",
        bones: names.map((name, i) => ({ name, pos: [0, 10 + i, 0], parent: i ? 0 : -1 })),
        materials: [{ name: "身体", color: [0.9, 0.8, 0.7, 1], parts: [[[-2, 0, -1], [2, 16, 1], 0]] }]
    });
}

/** A folding fan as MMD's text .x: a flat half-disc of 6 blades, about 3 units wide, with a texture beside it */
export function makeTestFan(outPath) {
    writeBmp(join(dirname(outPath), "fan.bmp"), [200, 60, 70], [240, 200, 120]);
    const blades = 6;
    const v = ["0.000000;0.000000;0.000000;"];
    const uv = ["0.500000;1.000000;"];
    for (let i = 0; i <= blades; i++) {
        const a = Math.PI * (i / blades);
        v.push(`${(Math.cos(a) * 1.6).toFixed(6)};${(0.4 + Math.sin(a) * 1.6).toFixed(6)};0.000000;`);
        uv.push(`${(0.5 + Math.cos(a) * 0.5).toFixed(6)};${(1 - Math.sin(a)).toFixed(6)};`);
    }
    const faces = Array.from({ length: blades }, (_, i) => `3;0,${i + 1},${i + 2};`);
    const lines = [
        "xof 0302txt 0064",
        "Mesh {",
        ` ${v.length};`,
        ...v.map((x, i) => ` ${x}${i < v.length - 1 ? "," : ";"}`),
        ` ${faces.length};`,
        ...faces.map((x, i) => ` ${x}${i < faces.length - 1 ? "," : ";"}`),
        " MeshMaterialList {",
        "  1;",
        `  ${faces.length};`,
        ...faces.map((_, i) => `  0${i < faces.length - 1 ? "," : ";"}`),
        "  Material {",
        "   1.000000;1.000000;1.000000;1.000000;;",
        "   5.000000;",
        "   0.000000;0.000000;0.000000;;",
        "   0.300000;0.300000;0.300000;;",
        '   TextureFilename { "fan.bmp"; }',
        "  }",
        " }",
        " MeshTextureCoords {",
        `  ${uv.length};`,
        ...uv.map((x, i) => `  ${x}${i < uv.length - 1 ? "," : ";"}`),
        " }",
        "}",
        ""
    ];
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, lines.join("\n"), "latin1");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
    const out = process.argv[2] ?? "test-sets";
    makeTestStage(join(out, "stage"));
    makeStageMotion(join(out, "stage", "舞台动作.vmd"));
    makeTestMic(join(out, "mic", "话筒.pmx"));
    makeTestStand(join(out, "stand", "话筒架.pmx"));
    makeTestFan(join(out, "fan", "扇子.x"));
    console.log(`wrote stages and props into ${out}`);
}
