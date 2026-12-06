// Writes a tiny synthetic PMX for automated tests (no textures, so nothing copyrighted).
// It has the bones the app looks for (頭, 首, 上半身, 両目, arms, elbows, wrists, fingers)
// and three materials named like a real model (服 / 顔 / 髪) so the render-style classifier is exercised,
// plus a material morph that hides the hair so the part-hiding window has a built-in switch to find.
// Options (for her home): legs = thighs, knees, ankles and leg IK like a real MMD model;
// solid = boxes instead of flat quads, so she can be seen from the side.
// For the workshop: face = eyes that follow 両目 (append rotation), a fourth material 目 (eyes, brows, mouth) and the
// usual face morphs (まばたき, ウィンク, あ, 笑い, ...), one of them named 惊 (a simplified character Shift_JIS cannot
// encode, like the real Phrolova model has); toes = つま先 bones and つま先ＩＫ (with legs); lite = a second character:
// no つま先ＩＫ, no 惊, and its right wink spelled in half-width kana.
// Usage: node scripts/make-test-model.mjs out.pmx [--legs] [--solid] [--face] [--toes] [--lite]
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export class Writer {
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

export function makeTestModel(outPath, opts = {}) {
    const rad = (d) => (d * Math.PI) / 180;
    const c35 = Math.cos(rad(35));
    const s35 = Math.sin(rad(35));

    const bones = []; // { name, pos, parent, append? }
    const add = (name, pos, parent, extra = {}) => bones.push({ name, pos, parent, ...extra }) - 1;
    const center = add("センター", [0, 8, 0], -1);
    const upper = add("上半身", [0, 11, 0], center);
    const neck = add("首", [0, 15, 0], upper);
    const head = add("頭", [0, 16, 0], neck);
    const eyes = add("両目", [0, 16.5, 0], head);
    // the eyes follow 両目 (append rotation), like real models
    const eyeL = opts.face ? add("左目", [0.4, 16.9, -0.1], head, { append: { parent: eyes, ratio: 1 } }) : -1;
    const eyeR = opts.face ? add("右目", [-0.4, 16.9, -0.1], head, { append: { parent: eyes, ratio: 1 } }) : -1;
    // chest bones without physics: the app gives them a simulated spring when she falls and lands
    add("左胸", [0.6, 13, -0.6], upper);
    add("右胸", [-0.6, 13, -0.6], upper);

    // Flat quads facing the camera (-Z). material: 0 = 服 (body), 1 = 顔 (face), 2 = 髪 (hair), 3 = 目 (with face)
    const segs = []; // { bone, a, b, width, mat, z, depth?, key? }
    const iks = []; // { bone, target, links: [{ bone, min?, max? }], loops?, limit? }
    if (opts.legs) {
        const lower = add("下半身", [0, 11, 0], center);
        segs.push({ bone: lower, a: [0, 8, 0], b: [0, 11, 0], width: 2.4, mat: 0, z: 0 });
        for (const [side, sg] of [["左", 1], ["右", -1]]) {
            const x = 0.75 * sg;
            const leg = add(side + "足", [x, 8.6, 0], lower);
            const knee = add(side + "ひざ", [x, 4.6, 0], leg);
            const ankle = add(side + "足首", [x, 0.8, 0], knee);
            segs.push({ bone: leg, a: [x, 8.8, 0], b: [x, 4.6, 0], width: 1.1, mat: 0, z: 0 });
            segs.push({ bone: knee, a: [x, 4.6, 0], b: [x, 0.8, 0], width: 0.8, mat: 0, z: 0 });
            // foot: points forward (-Z) so a walk or a sit shows which way she faces
            segs.push({ bone: ankle, a: [x, 0.8, 0], b: [x, 0, 0], width: 0.7, mat: 0, z: -0.6, depth: 2.2 });
            const ik = add(side + "足ＩＫ", [x, 0.8, 0], -1);
            iks.push({ bone: ik, target: ankle, links: [{ bone: knee, min: [-Math.PI, 0, 0], max: [-0.0087, 0, 0] }, { bone: leg }] });
            if (opts.toes && !opts.lite) {
                const toe = add(side + "つま先", [x, 0, -1.5], ankle);
                const toeIk = add(side + "つま先ＩＫ", [x, 0, -1.5], ik);
                iks.push({ bone: toeIk, target: toe, links: [{ bone: ankle }], loops: 3, limit: 4 });
            }
        }
    } else {
        segs.push({ bone: center, a: [0, 0, 0], b: [0, 11, 0], width: 2.0, mat: 0, z: 0 });
    }
    segs.push({ bone: upper, a: [0, 11, 0], b: [0, 15, 0], width: 2.4, mat: 0, z: 0 });
    // in solid mode the face is a box in front of the hair
    segs.push({ bone: head, a: [0, 15.5, 0], b: [0, 18, 0], width: 1.6, mat: 1, z: opts.solid ? -0.3 : 0, depth: 1.4 });
    segs.push({ bone: head, a: [0, 15.2, 0], b: [0, 18.4, 0], width: 2.2, mat: 2, z: opts.solid ? 0.35 : 0.1, depth: 1.9 });
    if (opts.face) {
        // always flat quads, just in front of the face, so the face morphs can move their corners
        const fz = (opts.solid ? -1.0 : 0) - 0.03;
        segs.push({ bone: eyeL, a: [0.2, 16.9, 0], b: [0.6, 16.9, 0], width: 0.26, mat: 3, z: fz, key: "eyeL" });
        segs.push({ bone: eyeR, a: [-0.6, 16.9, 0], b: [-0.2, 16.9, 0], width: 0.26, mat: 3, z: fz, key: "eyeR" });
        segs.push({ bone: head, a: [0.15, 17.35, 0], b: [0.65, 17.35, 0], width: 0.07, mat: 3, z: fz, key: "browL" });
        segs.push({ bone: head, a: [-0.65, 17.35, 0], b: [-0.15, 17.35, 0], width: 0.07, mat: 3, z: fz, key: "browR" });
        segs.push({ bone: head, a: [-0.25, 16.05, 0], b: [0.25, 16.05, 0], width: 0.06, mat: 3, z: fz, key: "mouth" });
    }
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

    const verts = []; // { pos, bone, normal? }
    const indicesByMat = opts.face ? [[], [], [], []] : [[], [], []];
    const quadOf = {}; // key → first vertex index (corners: 0 top-left, 1 bottom-left, 2 bottom-right, 3 top-right)
    for (const s of segs) {
        const dx = s.b[0] - s.a[0];
        const dy = s.b[1] - s.a[1];
        const len = Math.hypot(dx, dy);
        const nx = (-dy / len) * (s.width / 2);
        const ny = (dx / len) * (s.width / 2);
        const corners = [
            [s.a[0] + nx, s.a[1] + ny],
            [s.a[0] - nx, s.a[1] - ny],
            [s.b[0] - nx, s.b[1] - ny],
            [s.b[0] + nx, s.b[1] + ny]
        ];
        if (!opts.solid || s.key) {
            const base = verts.length;
            if (s.key) quadOf[s.key] = base;
            for (const [x, y] of corners) verts.push({ pos: [x, y, s.z], bone: s.bone });
            indicesByMat[s.mat].push(base, base + 1, base + 2, base, base + 2, base + 3);
            continue;
        }
        // a box around the segment: front and back faces, then the four sides
        const half = (s.depth ?? s.width * 0.8) / 2;
        const z0 = s.z - half;
        const z1 = s.z + half;
        const quad = (pts, normal) => {
            const base = verts.length;
            for (const pos of pts) verts.push({ pos, bone: s.bone, normal });
            indicesByMat[s.mat].push(base, base + 1, base + 2, base, base + 2, base + 3);
        };
        quad(corners.map(([x, y]) => [x, y, z0]), [0, 0, -1]);
        quad(corners.map(([x, y]) => [x, y, z1]), [0, 0, 1]);
        for (let i = 0; i < 4; i++) {
            const [x0, y0] = corners[i];
            const [x1, y1] = corners[(i + 1) % 4];
            const ex = x1 - x0;
            const ey = y1 - y0;
            const el = Math.hypot(ex, ey) || 1;
            // outward normal of this edge (the corners go around the segment)
            const cx = (s.a[0] + s.b[0]) / 2;
            const cy = (s.a[1] + s.b[1]) / 2;
            let n = [ey / el, -ex / el, 0];
            if ((x0 - cx) * n[0] + (y0 - cy) * n[1] < 0) n = [-n[0], -n[1], 0];
            quad(
                [
                    [x0, y0, z0],
                    [x1, y1, z0],
                    [x1, y1, z1],
                    [x0, y0, z1]
                ],
                n
            );
        }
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
        w.f32(...v.pos, ...(v.normal ?? [0, 0, -1]), 0, 0); // position, normal (toward camera), uv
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
        ...(opts.face ? [{ name: "目", diffuse: [0.12, 0.1, 0.16, 1] }] : [])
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
    bones.forEach((b, i) => {
        const ik = iks.find((k) => k.bone === i);
        w.text(b.name);
        w.text(b.name);
        w.f32(...b.pos);
        w.i32(b.parent);
        w.i32(0); // deform layer
        // rotatable, visible, enabled; tail given as an offset; IK bones also movable; append rotation (eyes)
        w.u16((ik ? 0x2 | 0x4 | 0x8 | 0x10 | 0x20 : 0x2 | 0x8 | 0x10) | (b.append ? 0x0100 : 0));
        w.f32(0, ik ? -1 : 1, 0);
        if (b.append) {
            w.i32(b.append.parent);
            w.f32(b.append.ratio);
        }
        if (ik) {
            w.i32(ik.target);
            w.i32(ik.loops ?? 40); // loops
            w.f32(ik.limit ?? 2); // angle limit per step (radians), as MMD models use for leg IK
            w.i32(ik.links.length);
            for (const l of ik.links) {
                w.i32(l.bone);
                w.u8(l.min ? 1 : 0);
                if (l.min) w.f32(...l.min, ...l.max);
            }
        }
    });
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
    // Face morphs move the corners of the eye / brow / mouth quads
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
    const faceMorphs = !opts.face
        ? []
        : [
              ["まばたき", 2, [...closeEye("eyeL", 0.95), ...closeEye("eyeR", 0.95)]],
              ["ウィンク", 2, closeEye("eyeL", 0.95)],
              [opts.lite ? "ｳｨﾝｸ右" : "ウィンク右", 2, closeEye("eyeR", 0.95)],
              ["笑い", 2, [...closeEye("eyeL", 0.6), ...closeEye("eyeR", 0.6), ["eyeL", 1, 0.06], ["eyeL", 2, 0.06], ["eyeR", 1, 0.06], ["eyeR", 2, 0.06]]],
              ["困る", 1, [["browL", 0, 0.15], ["browL", 1, 0.15], ["browR", 2, 0.15], ["browR", 3, 0.15]]],
              ["怒り", 1, [["browL", 0, -0.15], ["browL", 1, -0.15], ["browR", 2, -0.15], ["browR", 3, -0.15]]],
              ["あ", 3, [["mouth", 1, -0.35], ["mouth", 2, -0.35]]],
              ...(opts.lite
                  ? []
                  : [["惊", 4, [["eyeL", 0, 0.1], ["eyeL", 3, 0.1], ["eyeR", 0, 0.1], ["eyeR", 3, 0.1], ["browL", 0, 0.2], ["browL", 1, 0.2], ["browL", 2, 0.2], ["browL", 3, 0.2], ["browR", 0, 0.2], ["browR", 1, 0.2], ["browR", 2, 0.2], ["browR", 3, 0.2]]]])
          ];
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
        console.error("usage: node scripts/make-test-model.mjs out.pmx [--legs] [--solid] [--face] [--toes] [--lite]");
        process.exit(1);
    }
    const flag = (f) => process.argv.includes(`--${f}`);
    console.log(makeTestModel(out, { legs: flag("legs"), solid: flag("solid"), face: flag("face"), toes: flag("toes"), lite: flag("lite") }));
}
