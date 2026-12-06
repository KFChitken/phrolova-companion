// Writes a tiny synthetic PMX for automated tests (no textures, so nothing copyrighted).
// It has the bones the app looks for (全ての親, センター, 上半身, 下半身, 首, 頭, 両目 and the eyes that follow it,
// arms, elbows, wrists, fingers, legs with the standard 足ＩＫ / つま先ＩＫ) and four materials named like a real model
// (服 / 顔 / 髪 / 目) so the render-style classifier is exercised. Morphs: a material morph that hides the hair (so the
// part-hiding window has a built-in switch to find) and the usual face morphs (まばたき, ウィンク, あ, 笑い, ...), one of
// them named 惊 (a simplified character Shift_JIS cannot encode, like the real Phrolova model has).
// The "lite" variant is a second character: no つま先ＩＫ, no 惊, and its right wink spelled in half-width kana.
// Usage: node scripts/make-test-model.mjs out.pmx [lite]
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

export function makeTestModel(outPath, variant = "full") {
    const lite = variant === "lite";
    const rad = (d) => (d * Math.PI) / 180;
    const c35 = Math.cos(rad(35));
    const s35 = Math.sin(rad(35));

    const bones = []; // { name, pos, parent, flags?, append?, ik? }
    const add = (name, pos, parent, extra = {}) => bones.push({ name, pos, parent, ...extra }) - 1;
    const MOVE = 0x0004;
    const root = add("全ての親", [0, 0, 0], -1, { flags: MOVE });
    const center = add("センター", [0, 8, 0], root, { flags: MOVE });
    const upper = add("上半身", [0, 11, 0], center);
    const lower = add("下半身", [0, 11, 0], center, { tail: [0, -1, 0] });
    const neck = add("首", [0, 15, 0], upper);
    const head = add("頭", [0, 16, 0], neck);
    const eyes = add("両目", [0, 16.5, 0], head);
    // the eyes follow 両目 (append rotation), like real models
    const eyeL = add("左目", [0.4, 16.9, -0.1], head, { append: { parent: eyes, ratio: 1 } });
    const eyeR = add("右目", [-0.4, 16.9, -0.1], head, { append: { parent: eyes, ratio: 1 } });
    // chest bones without physics: the app gives them a simulated spring when she falls and lands
    add("左胸", [0.6, 13, -0.6], upper);
    add("右胸", [-0.6, 13, -0.6], upper);

    // Quads (flat, facing the camera at -Z unless a segment runs in depth). material: 0 = 服 (body), 1 = 顔 (face),
    // 2 = 髪 (hair), 3 = 目 (eyes, brows and mouth)
    const segs = []; // { bone, a, b, width, mat, z?, key? }
    segs.push({ bone: lower, a: [0, 9, 0], b: [0, 11, 0], width: 2.2, mat: 0, z: 0 });
    segs.push({ bone: upper, a: [0, 11, 0], b: [0, 15, 0], width: 2.4, mat: 0, z: 0 });
    segs.push({ bone: head, a: [0, 15.5, 0], b: [0, 18, 0], width: 1.6, mat: 1, z: 0 });
    segs.push({ bone: head, a: [0, 15.2, 0], b: [0, 18.4, 0], width: 2.2, mat: 2, z: 0.1 });
    segs.push({ bone: eyeL, a: [0.2, 16.9, 0], b: [0.6, 16.9, 0], width: 0.26, mat: 3, z: -0.03, key: "eyeL" });
    segs.push({ bone: eyeR, a: [-0.6, 16.9, 0], b: [-0.2, 16.9, 0], width: 0.26, mat: 3, z: -0.03, key: "eyeR" });
    segs.push({ bone: head, a: [0.15, 17.35, 0], b: [0.65, 17.35, 0], width: 0.07, mat: 3, z: -0.03, key: "browL" });
    segs.push({ bone: head, a: [-0.65, 17.35, 0], b: [-0.15, 17.35, 0], width: 0.07, mat: 3, z: -0.03, key: "browR" });
    segs.push({ bone: head, a: [-0.25, 16.05, 0], b: [0.25, 16.05, 0], width: 0.06, mat: 3, z: -0.03, key: "mouth" });
    const legBones = [];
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
        // legs: hip → knee → ankle → toe (the foot points forward, toward the camera)
        const hip = [1 * sg, 10, 0];
        const knee = [1 * sg, 5.5, 0];
        const ankle = [1 * sg, 1, 0];
        const toe = [1 * sg, 0, -1.2];
        const leg = add(side + "足", hip, lower);
        const kneeBone = add(side + "ひざ", knee, leg);
        const ankleBone = add(side + "足首", ankle, kneeBone);
        const toeBone = add(side + "つま先", toe, ankleBone);
        segs.push({ bone: leg, a: hip, b: knee, width: 0.7, mat: 0 });
        segs.push({ bone: kneeBone, a: knee, b: ankle, width: 0.55, mat: 0 });
        segs.push({ bone: ankleBone, a: ankle, b: toe, width: 0.5, mat: 0 });
        legBones.push({ side, leg, kneeBone, ankleBone, toeBone, ankle, toe });
    }
    // IK bones come after the bones they move, as in real models
    for (const { side, leg, kneeBone, ankleBone, toeBone, ankle, toe } of legBones) {
        const legIk = add(side + "足ＩＫ", ankle, root, {
            flags: MOVE | 0x0020,
            ik: {
                target: ankleBone,
                loops: 40,
                limit: 2,
                links: [{ bone: kneeBone, min: [-Math.PI, 0, 0], max: [rad(-0.5), 0, 0] }, { bone: leg }]
            }
        });
        if (!lite) {
            add(side + "つま先ＩＫ", toe, legIk, { flags: MOVE | 0x0020, ik: { target: toeBone, loops: 3, limit: 4, links: [{ bone: ankleBone }] } });
        }
    }

    const verts = []; // { pos, bone }
    const indicesByMat = [[], [], [], []];
    const quadOf = {}; // key → first vertex index (top-left, bottom-left, bottom-right, top-right)
    for (const s of segs) {
        const dx = s.b[0] - s.a[0];
        const dy = s.b[1] - s.a[1];
        const len = Math.hypot(dx, dy);
        const nx = (-dy / len) * (s.width / 2);
        const ny = (dx / len) * (s.width / 2);
        const base = verts.length;
        const za = s.z ?? s.a[2];
        const zb = s.z ?? s.b[2];
        for (const [x, y, z] of [
            [s.a[0] + nx, s.a[1] + ny, za],
            [s.a[0] - nx, s.a[1] - ny, za],
            [s.b[0] - nx, s.b[1] - ny, zb],
            [s.b[0] + nx, s.b[1] + ny, zb]
        ]) {
            verts.push({ pos: [x, y, z], bone: s.bone });
        }
        if (s.key) quadOf[s.key] = base;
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
        { name: "髪", diffuse: [0.75, 0.8, 0.78, 1] },
        { name: "目", diffuse: [0.12, 0.1, 0.16, 1] }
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
        // rotatable, visible, enabled; tail given as an offset (+ translatable / IK / append rotation)
        w.u16(0x2 | 0x8 | 0x10 | (b.flags ?? 0) | (b.append ? 0x0100 : 0));
        w.f32(...(b.tail ?? [0, 1, 0]));
        if (b.append) {
            w.i32(b.append.parent);
            w.f32(b.append.ratio);
        }
        if (b.ik) {
            w.i32(b.ik.target);
            w.i32(b.ik.loops);
            w.f32(b.ik.limit);
            w.i32(b.ik.links.length);
            for (const l of b.ik.links) {
                w.i32(l.bone);
                w.u8(l.min ? 1 : 0);
                if (l.min) {
                    w.f32(...l.min);
                    w.f32(...l.max);
                }
            }
        }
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
    // Face morphs move the corners of the eye / brow / mouth quads (0 top-left, 1 bottom-left, 2 bottom-right, 3 top-right)
    const vertexMorph = (name, panel, moves) => {
        w.text(name);
        w.text(name);
        w.u8(panel); // 1 eyebrow, 2 eye, 3 mouth, 4 other
        w.u8(1); // vertex morph
        w.i32(moves.length);
        for (const [key, corner, dy] of moves) {
            w.i32(quadOf[key] + corner);
            w.f32(0, dy, 0);
        }
    };
    const closeEye = (key, amount) => [
        [key, 0, -0.26 * amount],
        [key, 3, -0.26 * amount]
    ];
    const faceMorphs = [
        ["まばたき", 2, [...closeEye("eyeL", 0.95), ...closeEye("eyeR", 0.95)]],
        ["ウィンク", 2, closeEye("eyeL", 0.95)],
        [lite ? "ｳｨﾝｸ右" : "ウィンク右", 2, closeEye("eyeR", 0.95)],
        ["笑い", 2, [...closeEye("eyeL", 0.6), ...closeEye("eyeR", 0.6), ["eyeL", 1, 0.06], ["eyeL", 2, 0.06], ["eyeR", 1, 0.06], ["eyeR", 2, 0.06]]],
        ["困る", 1, [["browL", 0, 0.15], ["browL", 1, 0.15], ["browR", 2, 0.15], ["browR", 3, 0.15]]],
        ["怒り", 1, [["browL", 0, -0.15], ["browL", 1, -0.15], ["browR", 2, -0.15], ["browR", 3, -0.15]]],
        ["あ", 3, [["mouth", 1, -0.35], ["mouth", 2, -0.35]]]
    ];
    if (!lite) faceMorphs.push(["惊", 4, [["eyeL", 0, 0.1], ["eyeL", 3, 0.1], ["eyeR", 0, 0.1], ["eyeR", 3, 0.1], ["browL", 0, 0.2], ["browL", 1, 0.2], ["browL", 2, 0.2], ["browL", 3, 0.2], ["browR", 0, 0.2], ["browR", 1, 0.2], ["browR", 2, 0.2], ["browR", 3, 0.2]]]);

    w.i32(3 + faceMorphs.length);
    materialMorph("隐藏头发", [{ index: 2, diffuse: [1, 1, 1, 0] }]);
    w.text("头发开关");
    w.text("头发开关");
    w.u8(4);
    w.u8(0); // group morph
    w.i32(1);
    w.i32(0); // -> 隐藏头发
    w.f32(1);
    materialMorph("黒化", [{ index: 0, diffuse: [0, 0, 0, 1] }]);
    for (const [name, panel, moves] of faceMorphs) vertexMorph(name, panel, moves);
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
    console.log(makeTestModel(out, process.argv[3] ?? "full"));
}
