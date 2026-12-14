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
// round = a smooth, rounded mannequin (tubes, balls and ellipsoids with smooth normals, skin-coloured, with a chest
// and a nose) instead of flat quads, so render presets with soft shading, self-shadow and ambient occlusion have curved
// surfaces to show on. Same bones as the other options; best with legs.
// sheer = with round: two last materials over her, like real outfits: 薄纱, a see-through top (alpha 0.3) lying just
// over her torso and chest, and 裙, a double-sided skirt open at the bottom, so its inside shows from below. Ambient
// occlusion must not turn either into dark patches.
// wings = a last material 翼 with wings far wider than her and a crown standing tall above her head (the pet window
// must grow around them, see shared/fit.ts); not with round.
// chestRig = chest physics like the Snowbreak template: 左胸 / 右胸 simulated, each joined to a body that follows
// 上半身 with ±45° and no springs, and locked to each other (so "auto" keeps the model's own chest physics); the arms
// carry bodies the chest ignores (so the app adds the arms pushing the chest).
// ikParents = 全ての親 and 足IK親 bones (with legs), the way the real Phrolova model holds its foot IK.
// ribbon = a strip of cloth hanging from the front of her left hip (with legs): four simulated bones named like the
// long front ribbon of the real Phrolova model (左DressC_1 ...), each joined to the one above with ±40°, the first to
// a body that follows 下半身. Its links collide with one group of their own choosing (as loose clothes do), so the app
// has a group to put a seat and a window's face into. The app puts such a ribbon away while she sits on top of a window.
// Usage: node scripts/make-test-model.mjs out.pmx [--legs] [--solid] [--face] [--toes] [--lite] [--round] [--sheer] [--wings] [--chestRig] [--ikParents] [--ribbon]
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

/** The ribbon of opts.ribbon: where it hangs from (the front of her left hip) and its links, one below the other */
const RIBBON = { x: 0.9, top: 10, z: -0.5, links: 4, step: 1 };

export function makeTestModel(outPath, opts = {}) {
    const rad = (d) => (d * Math.PI) / 180;
    const c35 = Math.cos(rad(35));
    const s35 = Math.sin(rad(35));

    const bones = []; // { name, pos, parent, append? }
    const add = (name, pos, parent, extra = {}) => bones.push({ name, pos, parent, ...extra }) - 1;
    // ikParents: 全ての親 at the root and 足IK親 above each 足ＩＫ, like the real Phrolova model
    const all = opts.ikParents ? add("全ての親", [0, 0, 0], -1) : -1;
    const center = add("センター", [0, 8, 0], all);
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
            const ikParent = opts.ikParents ? add(side + "足IK親", [x, 0, 0], all) : -1;
            const ik = add(side + "足ＩＫ", [x, 0.8, 0], ikParent);
            iks.push({ bone: ik, target: ankle, links: [{ bone: knee, min: [-Math.PI, 0, 0], max: [-0.0087, 0, 0] }, { bone: leg }] });
            if (opts.toes && !opts.lite) {
                const toe = add(side + "つま先", [x, 0, -1.5], ankle);
                const toeIk = add(side + "つま先ＩＫ", [x, 0, -1.5], ik);
                iks.push({ bone: toeIk, target: toe, links: [{ bone: ankle }], loops: 3, limit: 4 });
            }
        }
        if (opts.ribbon) {
            let parent = lower;
            for (let i = 0; i < RIBBON.links; i++) {
                const y = RIBBON.top - i * RIBBON.step;
                const b = add(`左DressC_${i + 1}`, [RIBBON.x, y, RIBBON.z], parent);
                segs.push({ bone: b, a: [RIBBON.x, y, 0], b: [RIBBON.x, y - RIBBON.step, 0], width: 0.5, mat: 0, z: RIBBON.z });
                parent = b;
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
    if (opts.wings && !opts.round) {
        const mat = indicesByMat.push([]) - 1;
        // spread wide and a little upward from her back, and a crown twice as tall as her head
        segs.push({ bone: upper, a: [1.2, 13.5, 0.6], b: [11, 16, 0.6], width: 3.2, mat, z: 0.6 });
        segs.push({ bone: upper, a: [-1.2, 13.5, 0.6], b: [-11, 16, 0.6], width: 3.2, mat, z: 0.6 });
        segs.push({ bone: head, a: [0, 18.2, 0], b: [0, 23.5, 0], width: 0.9, mat, z: 0 });
    }
    const quadOf = {}; // key → first vertex index (corners: 0 top-left, 1 bottom-left, 2 bottom-right, 3 top-right)
    // round: the eye / brow / mouth quads sit just in front of the curved face
    const faceZ = (x, y) => {
        const [cx, cy, cz] = HEAD.c;
        const [rx, ry, rz] = HEAD.r;
        const k = 1 - ((x - cx) / rx) ** 2 - ((y - cy) / ry) ** 2;
        return cz - rz * Math.sqrt(Math.max(0, k)) - 0.025;
    };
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
        if (opts.round && !s.key) continue; // replaced by the rounded parts below
        if (!opts.solid || s.key) {
            const base = verts.length;
            if (s.key) quadOf[s.key] = base;
            for (const [x, y] of corners) verts.push({ pos: [x, y, opts.round ? faceZ(x, y) : s.z], bone: s.bone });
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

    if (opts.round) roundParts(bones, segs, opts, verts, indicesByMat);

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

    // round: skin-coloured body and dark auburn hair, with a little shine, so light and shade read like on a figure
    const materials = opts.round
        ? [
              { name: "服", diffuse: [0.9, 0.78, 0.72, 1], specular: [0.12, 0.12, 0.12, 12] },
              { name: "顔", diffuse: [0.97, 0.84, 0.78, 1], specular: [0.1, 0.1, 0.1, 12] },
              { name: "髪", diffuse: [0.45, 0.2, 0.17, 1], specular: [0.2, 0.2, 0.2, 30] },
              ...(opts.face ? [{ name: "目", diffuse: [0.12, 0.1, 0.16, 1], eye: true }] : [])
          ]
        : [
              { name: "服", diffuse: [0.25, 0.22, 0.3, 1] },
              { name: "顔", diffuse: [1.0, 0.86, 0.8, 1] },
              { name: "髪", diffuse: [0.75, 0.8, 0.78, 1] },
              ...(opts.face ? [{ name: "目", diffuse: [0.12, 0.1, 0.16, 1], eye: true }] : [])
          ];
    if (opts.wings && !opts.round) materials.push({ name: "翼", diffuse: [0.2, 0.2, 0.35, 1] });
    if (opts.sheer && opts.round) {
        materials.push({ name: "薄纱", diffuse: [0.86, 0.86, 0.96, 0.3], specular: [0.1, 0.1, 0.1, 12] });
        materials.push({ name: "裙", diffuse: [0.55, 0.5, 0.68, 1], specular: [0.1, 0.1, 0.1, 12] });
    }
    // like real models: the body casts and takes shadows, the eyes take none (so the workshop keeps their own shading)
    const shadowFlags = (m) => (opts.face || opts.round) && !m.eye ? 0x02 | 0x04 | 0x08 : 0;
    w.i32(materials.length);
    materials.forEach((m, i) => {
        w.text(m.name);
        w.text(m.name);
        w.f32(...m.diffuse); // diffuse
        w.f32(...(m.specular ?? [0, 0, 0, 5])); // specular, power
        w.f32(0.5, 0.45, 0.5); // ambient
        w.u8(0x01 | 0x10 | shadowFlags(m)); // double sided + edge (+ ground shadow, cast and take self-shadow)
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
    {
        const at = (name) => bones[bones.findIndex((b) => b.name === name)].pos;
        const bi = (name) => bones.findIndex((b) => b.name === name);
        const deg = Math.PI / 180;
        const bodies = [];
        const joints = [];
        if (opts.chestRig) chestRig();
        if (opts.ribbon && opts.legs) ribbon();
        w.i32(bodies.length);
        for (const b of bodies) {
            w.text(b.name);
            w.text(b.name);
            w.i32(b.bone);
            w.u8(b.group ?? 0);
            w.u16(b.mask ?? 0); // the groups it collides with (none, unless the body says so)
            w.u8(b.height ? 2 : 0); // capsule or sphere
            w.f32(b.r, b.height ?? 0, 0, ...b.pos, 0, 0, b.roll ?? 0);
            w.f32(1, 0.5, 0.5, 0, 0.5); // mass, linear / angular damping, restitution, friction
            w.u8(b.mode);
        }
        w.i32(joints.length);
        for (const j of joints) {
            w.text(j.name);
            w.text(j.name);
            w.u8(0); // 6DOF spring
            w.i32(j.a);
            w.i32(j.b);
            w.f32(...j.pos, 0, 0, 0);
            w.f32(0, 0, 0, 0, 0, 0); // no sliding
            w.f32(-j.turn, -j.turn, -j.turn, j.turn, j.turn, j.turn);
            w.f32(0, 0, 0, 0, 0, 0); // no springs
        }

        // follows 上半身; the two chest bodies hang on it. Nothing collides (mask 0), so only the joints hold them.
        // The arms carry bodies too (capsules along the limbs, a ball on each hand) that the chest ignores, as many
        // downloaded models have them: the app lets the forearms and hands push the chest aside.
        function chestRig() {
            const first = bodies.length;
            bodies.push(
                { name: "上半身", bone: upper, pos: [0, 13, 0], r: 0.9, mode: 0 },
                { name: "左胸", bone: bi("左胸"), pos: at("左胸"), r: 0.4, mode: 1 },
                { name: "右胸", bone: bi("右胸"), pos: at("右胸"), r: 0.4, mode: 1 }
            );
            for (const [side, sg] of [["左", 1], ["右", -1]]) {
                const [sh, el, wr] = ["腕", "ひじ", "手首"].map((n) => at(side + n));
                const mid = (a, b) => a.map((v, k) => (v + b[k]) / 2);
                const len = (a, b) => Math.hypot(...a.map((v, k) => v - b[k]));
                // a capsule's length runs along its local Y: roll it onto the limb, (±cos35°, -sin35°)
                const roll = (-sg * 125 * Math.PI) / 180;
                bodies.push(
                    { name: side + "腕", bone: bi(side + "腕"), pos: mid(sh, el), r: 0.45, height: len(sh, el) - 0.9, roll, mode: 0 },
                    { name: side + "ひじ", bone: bi(side + "ひじ"), pos: mid(el, wr), r: 0.35, height: len(el, wr) - 0.7, roll, mode: 0 },
                    { name: side + "手", bone: bi(side + "手首"), pos: wr, r: 0.3, mode: 0 }
                );
            }
            joints.push(
                { name: "左胸", a: first, b: first + 1, pos: at("左胸"), turn: 45 * deg },
                { name: "右胸", a: first, b: first + 2, pos: at("右胸"), turn: 45 * deg },
                { name: "胸固定", a: first + 1, b: first + 2, pos: [0, 13, -0.6], turn: 0 }
            );
        }

        // a body that follows 下半身, and one on each link of the ribbon, hanging from the one above. The links are
        // in a group of their own and collide with one group that nothing of the model is in: like the clothes of a
        // downloaded model they have a group they rest against, which is where the app puts what they should lie on
        // (the seat and the window's face under her on a window's edge), and they still leave each other and her alone.
        function ribbon() {
            let above = bodies.push({ name: "下半身", bone: bi("下半身"), pos: [0, RIBBON.top, 0], r: 0.6, mode: 0 }) - 1;
            for (let i = 0; i < RIBBON.links; i++) {
                const name = `左DressC_${i + 1}`;
                const [x, y, z] = at(name);
                const body = bodies.push({ name, bone: bi(name), pos: [x, y - RIBBON.step / 2, z], r: 0.2, mode: 1, group: 1, mask: 1 << 2 }) - 1;
                joints.push({ name, a: above, b: body, pos: [x, y, z], turn: 40 * deg });
                above = body;
            }
        }
    }

    writeFileSync(outPath, w.result());
    return { bones: bones.length, vertices: verts.length };
}

// ---------- the rounded mannequin (opts.round) ----------

/** The head of the rounded mannequin: an ellipsoid (centre, radii); the face quads follow its surface */
const HEAD = { c: [0, 16.75, -0.05], r: [0.82, 1.02, 0.92] };

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const addv = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => {
    const l = Math.hypot(a[0], a[1], a[2]);
    return l > 1e-9 ? mul(a, 1 / l) : [0, 0, 0];
};

/**
 * A smooth closed tube around the line a → b. profile: [t (0..1 along the line), width radius, depth radius, sideways
 * shift of the centre along the depth axis]; a radius of 0 closes the end. Normals are averaged over the faces that
 * share a position, so the surface shades smoothly and the poles and the seam have no crease.
 */
function tube(bone, mat, a, b, profile, verts, indicesByMat, cols = 24) {
    const axis = sub(b, a);
    const len = Math.hypot(...axis);
    const d = mul(axis, 1 / len);
    const side = norm(Math.abs(d[2]) < 0.9 ? cross(d, [0, 0, 1]) : cross(d, [0, 1, 0]));
    const depth = norm(cross(side, d));
    const rows = profile.map(([t, rw, rd, shift = 0]) => {
        const c = addv(addv(a, mul(d, t * len)), mul(depth, shift));
        const ring = [];
        for (let j = 0; j < cols; j++) {
            const th = (j / cols) * Math.PI * 2;
            ring.push(addv(c, addv(mul(side, rw * Math.cos(th)), mul(depth, rd * Math.sin(th)))));
        }
        return { c, ring };
    });
    const pos = rows.flatMap((r) => r.ring);
    const tris = [];
    for (let i = 0; i + 1 < rows.length; i++) {
        for (let j = 0; j < cols; j++) {
            const p00 = i * cols + j;
            const p01 = i * cols + ((j + 1) % cols);
            const p10 = (i + 1) * cols + j;
            const p11 = (i + 1) * cols + ((j + 1) % cols);
            tris.push([p00, p10, p11], [p00, p11, p01]);
        }
    }
    // smooth normals: face normals summed per position (so poles and the seam share one)
    const key = (p) => p.map((v) => Math.round(v * 1e4)).join(",");
    const acc = new Map();
    const live = [];
    for (const t of tris) {
        const [p0, p1, p2] = t.map((i) => pos[i]);
        const n = cross(sub(p1, p0), sub(p2, p0));
        if (Math.hypot(...n) < 1e-10) continue; // degenerate (at a closed end)
        live.push(t);
        for (const i of t) {
            const k = key(pos[i]);
            acc.set(k, addv(acc.get(k) ?? [0, 0, 0], n));
        }
    }
    let normals = pos.map((p) => norm(acc.get(key(p)) ?? [0, 0, 0]));
    // make them point outward (away from the axis)
    let votes = 0;
    rows.forEach((r, i) => r.ring.forEach((p, j) => (votes += Math.sign(dot(normals[i * cols + j], sub(p, r.c))))));
    if (votes < 0) normals = normals.map((n) => mul(n, -1));
    const base = verts.length;
    pos.forEach((p, i) => verts.push({ pos: p, bone, normal: normals[i] }));
    for (const t of live) {
        const [p0, p1, p2] = t.map((i) => pos[i]);
        const n = addv(addv(normals[t[0]], normals[t[1]]), normals[t[2]]);
        // the winding the other quads of this model use: cross(p1 - p0, p2 - p0) points away from the outside
        const flip = dot(cross(sub(p1, p0), sub(p2, p0)), n) > 0;
        indicesByMat[mat].push(base + t[0], base + (flip ? t[2] : t[1]), base + (flip ? t[1] : t[2]));
    }
}

/** An ellipsoid with radii [along a → b / 2, width, depth], built as a closed tube */
function ellipsoid(bone, mat, c, r, verts, indicesByMat, axis = [0, 1, 0], rowsN = 16, cols = 24) {
    const a = sub(c, mul(axis, r[0]));
    const b = addv(c, mul(axis, r[0]));
    const profile = [];
    for (let i = 0; i <= rowsN; i++) {
        const t = i / rowsN;
        const s = Math.sin(Math.PI * t);
        profile.push([t, r[1] * s, r[2] * s]);
    }
    tube(bone, mat, a, b, profile, verts, indicesByMat, cols);
}

/** A capsule-ish limb: radii along the line [t, r] (round cross-section), closed at both ends */
function limb(bone, mat, a, b, radii, verts, indicesByMat, cols = 20) {
    const profile = [[0, 0, 0]];
    for (const [t, rw, rd = rw, shift = 0] of radii) profile.push([t, rw, rd, shift]);
    profile.push([1, 0, 0]);
    tube(bone, mat, a, b, profile, verts, indicesByMat, cols);
}

function roundParts(bones, segs, opts, verts, indicesByMat) {
    const bi = (name) => bones.findIndex((b) => b.name === name);
    const P = (name) => bones[bi(name)].pos;
    const V = verts;
    const I = indicesByMat;
    const BODY = 0;
    const FACE = 1;
    const HAIR = 2;
    // a smooth profile from a few control points [y or t, width, depth, back shift], with in-between rows
    const smooth = (pts, steps = 3) => {
        const out = [];
        for (let i = 0; i + 1 < pts.length; i++) {
            for (let k = 0; k < steps; k++) {
                const u = k / steps;
                const e = u * u * (3 - 2 * u);
                out.push(pts[i].map((v, n) => v + ((pts[i + 1][n] ?? 0) - v) * (n === 0 ? u : e)));
            }
        }
        out.push(pts[pts.length - 1]);
        return out;
    };
    const lathe = (bone, mat, y0, y1, pts) =>
        tube(bone, mat, [0, y0, 0], [0, y1, 0], smooth(pts).map(([y, w, d, z = 0]) => [(y - y0) / (y1 - y0), w, d, z]), V, I, 32);

    if (opts.legs) {
        // hips: wide at the seat, narrowing to the waist; the seat sits a little back
        lathe(bi("下半身"), BODY, 7.55, 11, [
            [7.55, 0, 0, 0.05],
            [7.75, 0.75, 0.55, 0.08],
            [8.15, 1.3, 0.95, 0.12],
            [8.85, 1.47, 1.05, 0.12],
            [9.7, 1.36, 0.92, 0.06],
            [10.5, 1.08, 0.76, 0],
            [11, 0.98, 0.7, 0]
        ]);
    } else {
        lathe(bi("センター"), BODY, 0, 11, [
            [0, 0, 0],
            [0.3, 0.9, 0.7],
            [10.6, 1.0, 0.72],
            [11, 0.98, 0.7]
        ]);
    }
    // torso: waist, ribs, shoulders, closing at the neck
    // (it starts a little inside the hips, so no gap opens at the waist when she turns)
    lathe(bi("上半身"), BODY, 10.5, 15.2, [
        [10.5, 0.97, 0.69, 0],
        [11, 0.98, 0.7, 0],
        [11.7, 0.93, 0.68, 0],
        [12.5, 1.1, 0.76, -0.02],
        [13.3, 1.24, 0.8, -0.02],
        [14.0, 1.36, 0.78, 0],
        [14.55, 1.15, 0.66, 0.02],
        [14.95, 0.55, 0.42, 0.02],
        [15.2, 0, 0, 0.02]
    ]);
    // chest, on the chest bones
    for (const name of ["左胸", "右胸"]) {
        const [x] = P(name);
        ellipsoid(bi(name), BODY, [x * 0.92, 13.05, -0.52], [0.46, 0.5, 0.42], V, I, [0.08 * Math.sign(x), 0.94, -0.33].map((v, _, arr) => v / Math.hypot(...arr)));
    }
    // neck and head (face, nose), hair over the top and back
    limb(bi("首"), BODY, [0, 14.6, 0.05], [0, 16.0, 0.02], [[0.08, 0.36], [0.5, 0.33], [0.92, 0.34]], V, I);
    ellipsoid(bi("頭"), FACE, HEAD.c, [HEAD.r[1], HEAD.r[0], HEAD.r[2]], V, I);
    ellipsoid(bi("頭"), FACE, [0, 16.55, -0.95], [0.17, 0.08, 0.1], V, I, [0, 0.94, -0.34], 8, 12);
    ellipsoid(bi("頭"), HAIR, [0, 17.02, 0.12], [1.1, 0.92, 0.98], V, I);
    ellipsoid(bi("頭"), HAIR, [0, 16.25, 0.42], [1.25, 0.86, 0.56], V, I);

    // arms: shoulder ball, upper arm, elbow ball, forearm, wrist ball, palm; fingers as thin capsules
    for (const side of ["左", "右"]) {
        const sh = P(side + "腕");
        const el = P(side + "ひじ");
        const wr = P(side + "手首");
        const arm = bi(side + "腕");
        const elbow = bi(side + "ひじ");
        const wrist = bi(side + "手首");
        ellipsoid(arm, BODY, sh, [0.44, 0.44, 0.42], V, I);
        limb(arm, BODY, sh, el, [[0.04, 0.38], [0.4, 0.37, 0.36], [0.85, 0.29], [0.96, 0.27]], V, I);
        ellipsoid(elbow, BODY, el, [0.28, 0.28, 0.28], V, I, [0, 1, 0], 10, 16);
        limb(elbow, BODY, el, wr, [[0.04, 0.27], [0.28, 0.3, 0.27], [0.8, 0.21], [0.96, 0.19]], V, I);
        ellipsoid(wrist, BODY, wr, [0.2, 0.2, 0.2], V, I, [0, 1, 0], 8, 14);
        const along = norm(sub(wr, el));
        ellipsoid(wrist, BODY, addv(wr, mul(along, 0.22)), [0.32, 0.3, 0.13], V, I, along, 10, 16);
    }
    for (const s of segs) {
        if (s.key || !/指/.test(bones[s.bone].name)) continue;
        limb(s.bone, BODY, [s.a[0], s.a[1], 0], [s.b[0], s.b[1], 0], [[0.15, 0.07], [0.85, 0.06]], V, I, 10);
    }

    if (opts.legs) {
        for (const side of ["左", "右"]) {
            const leg = bi(side + "足");
            const knee = bi(side + "ひざ");
            const ankle = bi(side + "足首");
            const [x] = P(side + "足");
            const k = P(side + "ひざ");
            const an = P(side + "足首");
            const sx = Math.sign(x);
            // thigh (a touch outward at the top), knee ball, calf with its bulge at the back, ankle ball, foot
            limb(leg, BODY, [x + 0.05 * sx, 9.0, 0.05], [k[0], k[1], 0], [[0.05, 0.72], [0.2, 0.74, 0.76, 0.04], [0.6, 0.58], [0.92, 0.44]], V, I);
            ellipsoid(knee, BODY, [k[0], k[1], -0.02], [0.44, 0.44, 0.44], V, I, [0, 1, 0], 12, 18);
            limb(knee, BODY, [k[0], k[1], 0], [an[0], an[1], 0], [[0.05, 0.42], [0.3, 0.47, 0.5, 0.1], [0.75, 0.3], [0.95, 0.27]], V, I);
            ellipsoid(ankle, BODY, [an[0], an[1], 0], [0.27, 0.27, 0.27], V, I, [0, 1, 0], 10, 16);
            ellipsoid(ankle, BODY, [an[0], 0.36, -0.4], [0.8, 0.32, 0.36], V, I, [0, -0.15, -1].map((v) => v / Math.hypot(0.15, 1)), 12, 18);
        }
    }

    if (opts.sheer) {
        // 薄纱: the torso and chest again, a hair's breadth outside them (as sheer layers sit on real models), and
        // facing inward (its normals and winding turned round), as layers modelled as the lining of a shell are: the
        // camera sees its hidden side
        const SHEER = I.push([]) - 1;
        const SKIRT = I.push([]) - 1;
        const over = 0.004;
        const firstSheerVertex = V.length;
        lathe(bi("上半身"), SHEER, 10.5, 15.2, [
            [10.5, 0.97 + over, 0.69 + over, 0],
            [11, 0.98 + over, 0.7 + over, 0],
            [11.7, 0.93 + over, 0.68 + over, 0],
            [12.5, 1.1 + over, 0.76 + over, -0.02],
            [13.3, 1.24 + over, 0.8 + over, -0.02],
            [14.0, 1.36 + over, 0.78 + over, 0],
            [14.55, 1.15 + over, 0.66 + over, 0.02],
            [14.95, 0.55 + over, 0.42 + over, 0.02],
            [15.2, 0, 0, 0.02]
        ]);
        for (const name of ["左胸", "右胸"]) {
            const [x] = P(name);
            ellipsoid(bi(name), SHEER, [x * 0.92, 13.05, -0.52], [0.46 + over, 0.5 + over, 0.42 + over], V, I, [0.08 * Math.sign(x), 0.94, -0.33].map((v, _, arr) => v / Math.hypot(...arr)));
        }
        for (let i = firstSheerVertex; i < V.length; i++) V[i].normal = mul(V[i].normal, -1);
        for (let t = 0; t < I[SHEER].length; t += 3) [I[SHEER][t + 1], I[SHEER][t + 2]] = [I[SHEER][t + 2], I[SHEER][t + 1]];
        // 裙: a flared tube from the waist down, open at the hem (no radius 0 at either end)
        const skirtBone = opts.legs ? bi("下半身") : bi("センター");
        tube(skirtBone, SKIRT, [0, 10.4, 0], [0, 6.6, 0], [
            [0, 1.12, 0.84, 0.04],
            [0.25, 1.5, 1.1, 0.1],
            [0.6, 1.95, 1.55, 0.12],
            [1, 2.4, 2.0, 0.12]
        ], V, I, 32);
    }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
    const out = process.argv[2];
    if (!out) {
        console.error("usage: node scripts/make-test-model.mjs out.pmx [--legs] [--solid] [--face] [--toes] [--lite] [--round]");
        process.exit(1);
    }
    const flag = (f) => process.argv.includes(`--${f}`);
    console.log(
        makeTestModel(out, { legs: flag("legs"), solid: flag("solid"), face: flag("face"), toes: flag("toes"), lite: flag("lite"), round: flag("round"), sheer: flag("sheer"), wings: flag("wings"), chestRig: flag("chestRig"), ikParents: flag("ikParents"), ribbon: flag("ribbon") })
    );
}
