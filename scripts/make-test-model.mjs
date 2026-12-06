// Writes a tiny synthetic PMX for automated tests (no textures, so nothing copyrighted).
// It has the bones the app looks for (頭, 首, 上半身, 両目, arms, elbows, wrists, fingers)
// and three materials named like a real model (服 / 顔 / 髪) so the render-style classifier is exercised,
// plus a material morph that hides the hair so the part-hiding window has a built-in switch to find.
// Usage: node scripts/make-test-model.mjs out.pmx
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

class Writer {
    constructor() {
        this.buf = Buffer.alloc(1 << 16);
        this.len = 0;
    }
    ensure(n) {
        if (this.len + n <= this.buf.length) return;
        const next = Buffer.alloc(Math.max(this.buf.length * 2, this.len + n));
        this.buf.copy(next, 0, 0, this.len);
        this.buf = next;
    }
    bytes(arr) {
        this.ensure(arr.length);
        for (const b of arr) this.buf[this.len++] = b;
    }
    u8(v) {
        this.bytes([v]);
    }
    u16(v) {
        this.ensure(2);
        this.buf.writeUInt16LE(v, this.len);
        this.len += 2;
    }
    i32(v) {
        this.ensure(4);
        this.buf.writeInt32LE(v, this.len);
        this.len += 4;
    }
    f32(...vs) {
        for (const v of vs) {
            this.ensure(4);
            this.buf.writeFloatLE(v, this.len);
            this.len += 4;
        }
    }
    text(s) {
        const b = Buffer.from(s, "utf16le");
        this.i32(b.length);
        this.ensure(b.length);
        b.copy(this.buf, this.len);
        this.len += b.length;
    }
    result() {
        return this.buf.subarray(0, this.len);
    }
}

export function makeTestModel(outPath) {
    const rad = (d) => (d * Math.PI) / 180;
    const c35 = Math.cos(rad(35));
    const s35 = Math.sin(rad(35));

    const bones = []; // { name, pos, parent }
    const add = (name, pos, parent) => bones.push({ name, pos, parent }) - 1;
    const center = add("センター", [0, 8, 0], -1);
    const upper = add("上半身", [0, 11, 0], center);
    const neck = add("首", [0, 15, 0], upper);
    const head = add("頭", [0, 16, 0], neck);
    add("両目", [0, 16.5, 0], head);
    // chest bones without physics: the app gives them a simulated spring when she falls and lands
    add("左胸", [0.6, 13, -0.6], upper);
    add("右胸", [-0.6, 13, -0.6], upper);

    // Flat quads facing the camera (-Z). material: 0 = 服 (body), 1 = 顔 (face), 2 = 髪 (hair)
    const segs = []; // { bone, a, b, width, mat, z }
    segs.push({ bone: center, a: [0, 0, 0], b: [0, 11, 0], width: 2.0, mat: 0, z: 0 });
    segs.push({ bone: upper, a: [0, 11, 0], b: [0, 15, 0], width: 2.4, mat: 0, z: 0 });
    segs.push({ bone: head, a: [0, 15.5, 0], b: [0, 18, 0], width: 1.6, mat: 1, z: 0 });
    segs.push({ bone: head, a: [0, 15.2, 0], b: [0, 18.4, 0], width: 2.2, mat: 2, z: 0.1 });
    for (const [side, sg] of [["左", 1], ["右", -1]]) {
        const sh = [1.5 * sg, 14, 0];
        const arm = add(side + "腕", sh, upper);
        const el = [sh[0] + 4 * c35 * sg, sh[1] - 4 * s35, 0];
        const elbow = add(side + "ひじ", el, arm);
        const wr = [el[0] + 4 * c35 * sg, el[1] - 4 * s35, 0];
        const wrist = add(side + "手首", wr, elbow);
        segs.push({ bone: arm, a: sh, b: el, width: 0.5, mat: 0, z: 0 });
        segs.push({ bone: elbow, a: el, b: wr, width: 0.4, mat: 0, z: 0 });
        for (const [finger, off] of [["人指", -0.25], ["中指", 0], ["薬指", 0.25], ["小指", 0.5]]) {
            let prev = wrist;
            let p = [wr[0] - s35 * sg * off * 0.6, wr[1] - c35 * off * 0.6, 0];
            for (const joint of ["１", "２", "３"]) {
                const q = [p[0] + 0.35 * c35 * sg, p[1] - 0.35 * s35, 0];
                const b = add(side + finger + joint, p, prev);
                segs.push({ bone: b, a: p, b: q, width: 0.08, mat: 0, z: 0 });
                prev = b;
                p = q;
            }
        }
    }

    const verts = []; // { pos, bone }
    const indicesByMat = [[], [], []];
    for (const s of segs) {
        const dx = s.b[0] - s.a[0];
        const dy = s.b[1] - s.a[1];
        const len = Math.hypot(dx, dy);
        const nx = (-dy / len) * (s.width / 2);
        const ny = (dx / len) * (s.width / 2);
        const base = verts.length;
        for (const [x, y] of [
            [s.a[0] + nx, s.a[1] + ny],
            [s.a[0] - nx, s.a[1] - ny],
            [s.b[0] - nx, s.b[1] - ny],
            [s.b[0] + nx, s.b[1] + ny]
        ]) {
            verts.push({ pos: [x, y, s.z], bone: s.bone });
        }
        indicesByMat[s.mat].push(base, base + 1, base + 2, base, base + 2, base + 3);
    }

    const w = new Writer();
    w.bytes([0x50, 0x4d, 0x58, 0x20]); // "PMX "
    w.f32(2.0);
    w.bytes([8, 0, 0, 4, 4, 4, 4, 4, 4]); // UTF-16, no extra UV, every index is 4 bytes
    w.text("テストモデル");
    w.text("test model");
    w.text("");
    w.text("");

    w.i32(verts.length);
    for (const v of verts) {
        w.f32(...v.pos, 0, 0, -1, 0, 0); // position, normal (toward camera), uv
        w.u8(0); // BDEF1
        w.i32(v.bone);
        w.f32(1); // edge scale
    }
    const indices = indicesByMat.flat();
    w.i32(indices.length);
    for (const i of indices) w.i32(i);

    w.i32(0); // textures

    const materials = [
        { name: "服", diffuse: [0.25, 0.22, 0.3, 1] },
        { name: "顔", diffuse: [1.0, 0.86, 0.8, 1] },
        { name: "髪", diffuse: [0.75, 0.8, 0.78, 1] }
    ];
    w.i32(materials.length);
    materials.forEach((m, i) => {
        w.text(m.name);
        w.text(m.name);
        w.f32(...m.diffuse); // diffuse
        w.f32(0, 0, 0, 5); // specular, power
        w.f32(0.5, 0.45, 0.5); // ambient
        w.u8(0x01 | 0x10); // double sided + edge
        w.f32(0, 0, 0, 1, 1); // black edge (exercises the outline recolor), size 1
        w.i32(-1); // texture
        w.i32(-1); // sphere
        w.u8(0); // sphere mode
        w.u8(1); // shared toon
        w.u8(0); // toon01
        w.text("");
        w.i32(indicesByMat[i].length);
    });

    w.i32(bones.length);
    for (const b of bones) {
        w.text(b.name);
        w.text(b.name);
        w.f32(...b.pos);
        w.i32(b.parent);
        w.i32(0); // deform layer
        w.u16(0x2 | 0x8 | 0x10); // rotatable, visible, enabled; tail given as an offset
        w.f32(0, 1, 0);
    }
    // Morphs: a material morph that hides the hair (like the "隐藏鞋子" switches real models ship with),
    // a group morph that wraps it, and a colour-only material morph that must not count as a switch
    const materialMorph = (name, elements) => {
        w.text(name);
        w.text(name);
        w.u8(4); // panel: other
        w.u8(8); // material morph
        w.i32(elements.length);
        for (const e of elements) {
            w.i32(e.index);
            w.u8(0); // multiply
            w.f32(...e.diffuse);
            w.f32(1, 1, 1, 1); // specular, power
            w.f32(1, 1, 1); // ambient
            w.f32(1, 1, 1, e.diffuse[3], 1); // edge colour (alpha follows), edge size
            w.f32(1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1); // texture / sphere / toon tint
        }
    };
    w.i32(3);
    materialMorph("隐藏头发", [{ index: 2, diffuse: [1, 1, 1, 0] }]);
    w.text("头发开关");
    w.text("头发开关");
    w.u8(4);
    w.u8(0); // group morph
    w.i32(1);
    w.i32(0); // -> 隐藏头发
    w.f32(1);
    materialMorph("黒化", [{ index: 0, diffuse: [0, 0, 0, 1] }]);
    w.i32(0); // display frames
    w.i32(0); // rigid bodies
    w.i32(0); // joints

    writeFileSync(outPath, w.result());
    return { bones: bones.length, vertices: verts.length };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
    const out = process.argv[2];
    if (!out) {
        console.error("usage: node scripts/make-test-model.mjs out.pmx");
        process.exit(1);
    }
    console.log(makeTestModel(out));
}
