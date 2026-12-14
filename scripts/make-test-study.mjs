// A tiny study for the smoke test, written the way tools/blender/study_export.py writes one: a picture (a plain
// gradient PNG), stand-ins (desk, chair seat, floor) and props (a cup and a book) as GLB, and the .study.json with
// one camera, one lighting with a desk lamp, and her seat and desk marked. Blender space: metres, Z up; she sits at
// the origin facing +X (the empty's -Y turned by 90°); the camera looks at her from her left, a little in front.
// Its sounds are made up too (noise and clicks as WAV): the room's rain and clock, and hers (pen, page, cup…).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";

function png(width, height, pixel) {
    const raw = Buffer.alloc((width * 3 + 1) * height);
    for (let y = 0; y < height; y++) {
        raw[y * (width * 3 + 1)] = 0;
        for (let x = 0; x < width; x++) {
            const [r, g, b] = pixel(x, y);
            const o = y * (width * 3 + 1) + 1 + x * 3;
            raw[o] = r;
            raw[o + 1] = g;
            raw[o + 2] = b;
        }
    }
    const chunk = (type, data) => {
        const len = Buffer.alloc(4);
        len.writeUInt32BE(data.length);
        const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
        const crc = Buffer.alloc(4);
        crc.writeUInt32BE(crc32(td) >>> 0);
        return Buffer.concat([len, td, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** A short mono 16-bit WAV: `sample(i, rate)` −1..1 */
function wav(seconds, sample, rate = 22050) {
    const n = Math.round(seconds * rate);
    const data = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample(i, rate))) * 32767), i * 2);
    const h = Buffer.alloc(44);
    h.write("RIFF", 0, "ascii");
    h.writeUInt32LE(36 + data.length, 4);
    h.write("WAVEfmt ", 8, "ascii");
    h.writeUInt32LE(16, 16);
    h.writeUInt16LE(1, 20);
    h.writeUInt16LE(1, 22);
    h.writeUInt32LE(rate, 24);
    h.writeUInt32LE(rate * 2, 28);
    h.writeUInt16LE(2, 32);
    h.writeUInt16LE(16, 34);
    h.write("data", 36, "ascii");
    h.writeUInt32LE(data.length, 40);
    return Buffer.concat([h, data]);
}

/** Axis-aligned boxes in Blender space (min, max corners), as glTF (Y up: x, z, -y) */
function boxMesh(boxes) {
    const positions = [];
    const normals = [];
    const indices = [];
    for (const [a, b] of boxes) {
        const g = (x, y, z) => [x, z, -y];
        const faces = [
            [[1, 0, 0], [[b[0], a[1], a[2]], [b[0], b[1], a[2]], [b[0], b[1], b[2]], [b[0], a[1], b[2]]]],
            [[-1, 0, 0], [[a[0], b[1], a[2]], [a[0], a[1], a[2]], [a[0], a[1], b[2]], [a[0], b[1], b[2]]]],
            [[0, 1, 0], [[b[0], b[1], a[2]], [a[0], b[1], a[2]], [a[0], b[1], b[2]], [b[0], b[1], b[2]]]],
            [[0, -1, 0], [[a[0], a[1], a[2]], [b[0], a[1], a[2]], [b[0], a[1], b[2]], [a[0], a[1], b[2]]]],
            [[0, 0, 1], [[a[0], a[1], b[2]], [b[0], a[1], b[2]], [b[0], b[1], b[2]], [a[0], b[1], b[2]]]],
            [[0, 0, -1], [[a[0], b[1], a[2]], [b[0], b[1], a[2]], [b[0], a[1], a[2]], [a[0], a[1], a[2]]]]
        ];
        for (const [n, quad] of faces) {
            const base = positions.length;
            for (const p of quad) {
                positions.push(g(...p));
                normals.push(g(...n));
            }
            indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
    }
    return { positions, normals, indices };
}

/** A GLB with one node per object: { name, boxes, color, at } (`at`: the node's origin; its boxes round it) */
function glb(objects) {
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
    const meshes = objects.map((o, i) => {
        const m = boxMesh(o.boxes);
        const pos = Buffer.alloc(m.positions.length * 12);
        const nor = Buffer.alloc(m.normals.length * 12);
        const min = [Infinity, Infinity, Infinity];
        const max = [-Infinity, -Infinity, -Infinity];
        m.positions.forEach((v, k) =>
            v.forEach((c, j) => {
                pos.writeFloatLE(c, k * 12 + j * 4);
                min[j] = Math.min(min[j], c);
                max[j] = Math.max(max[j], c);
            })
        );
        m.normals.forEach((v, k) => v.forEach((c, j) => nor.writeFloatLE(c, k * 12 + j * 4)));
        const idx = Buffer.alloc(m.indices.length * 4);
        m.indices.forEach((v, k) => idx.writeUInt32LE(v, k * 4));
        accessors.push({ bufferView: push(pos, 34962), componentType: 5126, count: m.positions.length, type: "VEC3", min, max });
        accessors.push({ bufferView: push(nor, 34962), componentType: 5126, count: m.normals.length, type: "VEC3" });
        accessors.push({ bufferView: push(idx, 34963), componentType: 5125, count: m.indices.length, type: "SCALAR" });
        return { name: o.name, primitives: [{ attributes: { POSITION: accessors.length - 3, NORMAL: accessors.length - 2 }, indices: accessors.length - 1, material: i }] };
    });
    const bin = Buffer.concat(chunks);
    const gltf = {
        asset: { version: "2.0", generator: "phrolova-companion test" },
        scene: 0,
        scenes: [{ nodes: objects.map((_, i) => i) }],
        nodes: objects.map((o, i) => ({ name: o.name, mesh: i, ...(o.at ? { translation: [o.at[0], o.at[2], -o.at[1]] } : {}) })),
        meshes,
        materials: objects.map((o) => ({ name: o.name, pbrMetallicRoughness: { baseColorFactor: o.color ?? [0.8, 0.8, 0.8, 1], metallicFactor: 0, roughnessFactor: 0.6 } })),
        accessors,
        bufferViews,
        buffers: [{ byteLength: bin.length }]
    };
    let json = Buffer.from(JSON.stringify(gltf), "utf8");
    json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
    const header = Buffer.alloc(12);
    header.write("glTF", 0);
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);
    const jh = Buffer.alloc(8);
    jh.writeUInt32LE(json.length, 0);
    jh.write("JSON", 4);
    const bh = Buffer.alloc(8);
    bh.writeUInt32LE(bin.length, 0);
    bh.write("BIN\0", 4);
    return Buffer.concat([header, jh, json, bh, bin]);
}

/** Row-major 4×4 matrix: a translation and a turn about Z (degrees), times an optional 3×3 */
const trs = (t, rot = [1, 0, 0, 0, 1, 0, 0, 0, 1]) => [rot[0], rot[1], rot[2], t[0], rot[3], rot[4], rot[5], t[1], rot[6], rot[7], rot[8], t[2], 0, 0, 0, 1];

/** A camera matrix looking from `eye` at `at` (Blender: the camera looks down its -Z, +Y up) */
function lookAt(eye, at) {
    const f = at.map((v, i) => v - eye[i]);
    const fl = Math.hypot(...f);
    const z = f.map((v) => -v / fl); // camera +Z points backwards
    const up = [0, 0, 1];
    let x = [up[1] * z[2] - up[2] * z[1], up[2] * z[0] - up[0] * z[2], up[0] * z[1] - up[1] * z[0]];
    const xl = Math.hypot(...x);
    x = x.map((v) => v / xl);
    const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
    // columns are the camera's axes
    return trs(eye, [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]]);
}

export const TEST_STUDY = {
    seat: [0, 0, 0.46],
    desk: [0.45, 0, 0.75],
    cup: [0.42, -0.25, 0.75],
    book: [0.45, 0.3, 0.75]
};

/** Writes the study into `dir`; returns the .study.json path */
export function makeTestStudy(dir) {
    mkdirSync(join(dir, "plates"), { recursive: true });
    // a warm room: darker at the top, a lit desk-coloured band low down
    writeFileSync(
        join(dir, "plates", "书桌旁-夜里.png"),
        png(320, 180, (x, y) => {
            const k = y / 180;
            return [Math.round(40 + 90 * k), Math.round(30 + 60 * k), Math.round(30 + 30 * k)];
        })
    );
    // and its rainy twin (the same room, greyer): shown on a rainy day
    writeFileSync(
        join(dir, "plates", "书桌旁-下雨.png"),
        png(320, 180, (x, y) => {
            const k = y / 180;
            return [Math.round(40 + 60 * k), Math.round(40 + 55 * k), Math.round(45 + 50 * k)];
        })
    );
    const { seat, desk, cup, book } = TEST_STUDY;
    mkdirSync(join(dir, "sounds"), { recursive: true });
    let seed = 1;
    const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    const blip = (hz) => (i, r) => Math.sin((2 * Math.PI * hz * i) / r) * Math.exp((-30 * i) / r) * 0.5;
    writeFileSync(join(dir, "sounds", "rain.wav"), wav(2, () => noise() * 0.2));
    writeFileSync(join(dir, "sounds", "clock.wav"), wav(1, (i, r) => (i % (r / 2) < 200 ? noise() * 0.5 : 0)));
    writeFileSync(join(dir, "sounds", "pen.wav"), wav(1, () => noise() * 0.15));
    for (const [name, hz] of [["page", 900], ["cup-up", 2400], ["cup-down", 2000], ["sip", 500], ["tap", 300], ["book", 200], ["chime", 660]]) {
        writeFileSync(join(dir, "sounds", `${name}.wav`), wav(0.2, blip(hz)));
    }
    // a set of timer bells of the room's own
    writeFileSync(join(dir, "sounds", "bell-start.wav"), wav(0.4, blip(1320)));
    writeFileSync(join(dir, "sounds", "bell-end.wav"), wav(0.4, blip(990)));
    // sounds the room brings from a folder beside it (named 「group·name」, so the mixer puts them under headings)
    const own = join(dir, "..", "书房带的声音");
    mkdirSync(own, { recursive: true });
    writeFileSync(join(own, "雨·小雨.wav"), wav(1, () => noise() * 0.1));
    writeFileSync(join(own, "风·风铃.wav"), wav(1, blip(1200)));
    writeFileSync(
        join(dir, "proxies.glb"),
        glb([
            { name: "OCC_desk_top", boxes: [[[0.3, -0.6, 0.73], [0.9, 0.6, 0.75]]] },
            { name: "OCC_chair_seat", boxes: [[[-0.2, -0.2, 0.42], [0.2, 0.2, 0.46]]] },
            { name: "floor", boxes: [[[-2, -2, -0.02], [2, 2, 0]]] }
        ])
    );
    writeFileSync(
        join(dir, "props.glb"),
        glb([
            { name: "杯子", boxes: [[[cup[0] - 0.04, cup[1] - 0.04, cup[2]], [cup[0] + 0.04, cup[1] + 0.04, cup[2] + 0.09]]], color: [0.9, 0.9, 0.88, 1] },
            { name: "书", boxes: [[[book[0] - 0.15, book[1] - 0.1, book[2]], [book[0] + 0.15, book[1] + 0.1, book[2] + 0.03]]], color: [0.4, 0.1, 0.1, 1] }
        ])
    );
    // lights shine down their -Z, like a camera looks
    const lamp = lookAt([0.6, 0.35, 1.3], [0.1, 0, 0.9]);
    const study = {
        version: 1,
        name: "测试书房",
        views: [
            {
                id: "书桌旁",
                name: "书桌旁",
                // (focused on something close to the lens, wide open: the desk is well out of focus. This room measured
                // no light where her things lie, so they are drawn there all the same)
                camera: { matrix: lookAt([1.2, -2.0, 1.25], [0.2, 0, 0.85]), lens: 30, sensorWidth: 36, sensorHeight: 24, sensorFit: "AUTO", focus: 0.6, fstop: 1.4 },
                width: 320,
                height: 180,
                plates: [
                    { variant: "夜里", file: "plates/书桌旁-夜里.png" },
                    { variant: "下雨", file: "plates/书桌旁-下雨.png" }
                ]
            }
        ],
        variants: [
            { id: "夜里", name: "夜里", hours: null, ambient: [0.02, 0.02, 0.04], sounds: { rain: 0.8, clock: 0.5 } },
            { id: "下雨", name: "下雨", hours: null, weather: "rain", ambient: [0.02, 0.02, 0.03], sounds: { rain: 0.8, clock: 0.5 } }
        ],
        sounds: {
            room: { rain: "sounds/rain.wav", clock: { file: "sounds/clock.wav", gain: 0.6 } },
            her: {
                pen: "sounds/pen.wav",
                page: "sounds/page.wav",
                cupUp: "sounds/cup-up.wav",
                cupDown: "sounds/cup-down.wav",
                sip: "sounds/sip.wav",
                tap: "sounds/tap.wav",
                bookUp: "sounds/book.wav",
                bookDown: "sounds/book.wav",
                chime: "sounds/chime.wav"
            },
            mine: "../书房带的声音",
            bells: { 叮: { start: "sounds/bell-start.wav", end: "sounds/bell-end.wav" } }
        },
        lights: [{ name: "台灯", type: "SPOT", variant: "夜里", matrix: lamp, color: [1, 0.7, 0.45], energy: 120, spotSize: 2.0, spotBlend: 0.3, radius: 0.04 }],
        anchors: {
            // she faces the empty's -Y; turned 90° about Z, -Y points along +X (to the desk)
            座位: { matrix: trs(seat, [0, -1, 0, 1, 0, 0, 0, 0, 1]) },
            书桌: { matrix: trs(desk) }
        },
        proxies: "proxies.glb",
        props: "props.glb",
        floor: 0
    };
    const path = join(dir, "测试书房.study.json");
    writeFileSync(path, JSON.stringify(study, null, 1));
    return path;
}

export const TEST_STUDY_UP = {
    // where she gets up, beside her chair on her right (she sits facing +X); the window in the wall at +Y; the
    // gramophone on a cabinet against the wall at -X
    up: [0.05, -0.6, 0],
    window: [-0.4, 1.6, 1.3],
    sill: [-0.4, 1.12, 0],
    sillTop: [-0.4, 1.52, 0.85],
    gramophone: [-1.25, 0.2, 0],
    toneArm: [-1.68, 0.26, 1.33],
    crank: [-1.66, 0.02, 1.22],
    record: [-1.72, 0.2, 1.3],
    // the cabinet's top at its front edge, beside the gramophone (her other hand rests there)
    cabinetEdge: [-1.52, -0.1, 1.17],
    // round her chair on the way to the window, and to the gramophone
    toSill: [[-0.45, -0.45, 0]],
    toGramophone: [[-0.7, -0.5, 0]],
    // where she plays her violin (behind her chair, facing -Y), and where it stands upright (tail down, strings
    // toward -Y) with its bow
    violin: [0.2, -1.4, 0],
    violinRest: [0.6, -1.9, 0.55]
};

/** A violin standing upright, strings toward -Y (boxes in pieces along it, so its shape can be read along it), and its bow */
function testViolin([x, y, z]) {
    const L = 0.59;
    const boxes = [];
    for (let k = 0; k < 4; k++) boxes.push([[x - 0.1, y - 0.02, z + 0.09 * k], [x + 0.1, y + 0.02, z + 0.09 * (k + 1)]]);
    for (let k = 0; k < 6; k++) boxes.push([[x - 0.015, y - 0.012, z + 0.36 + 0.04 * k], [x + 0.015, y + 0.012, z + 0.36 + 0.04 * (k + 1)]]);
    for (let k = 0; k < 6; k++) boxes.push([[x - 0.022, y - 0.018, z + 0.25 + 0.045 * k], [x + 0.022, y - 0.012, z + 0.25 + 0.045 * (k + 1)]]);
    boxes.push([[x - 0.012, y - 0.012, z + L - 0.01], [x + 0.012, y + 0.012, z + L]]);
    // the bow beside it, upright, frog up and out toward -X
    const bx = x + 0.15;
    const bow = [];
    for (let k = 0; k < 8; k++) bow.push([[bx - 0.004, y - 0.004, 0.04 + 0.094 * k], [bx + 0.004, y + 0.004, 0.04 + 0.094 * (k + 1)]]);
    bow.push([[bx - 0.02, y - 0.005, 0.7], [bx - 0.004, y + 0.005, 0.75]]);
    return [
        { name: "小提琴", boxes, color: [0.55, 0.25, 0.1, 1] },
        { name: "琴弓", boxes: bow, color: [0.25, 0.1, 0.05, 1] }
    ];
}

/**
 * The test study with places to get up and walk to (into the same folder): where she gets up beside her chair, in
 * front of the window (its sill), at the gramophone (its tone arm, crank and record), the turns on her way to them,
 * and a second, wider camera from the doorway. Returns the .study.json path.
 */
export function makeTestStudyUp(dir) {
    const study = JSON.parse(readFileSync(makeTestStudy(dir), "utf8"));
    const U = TEST_STUDY_UP;
    // turned about Z: she faces the empty's -Y, so 180° faces +Y (the window) and -90° faces -X (the gramophone)
    const toY = [-1, 0, 0, 0, -1, 0, 0, 0, 1];
    const toMinusX = [0, 1, 0, -1, 0, 0, 0, 0, 1];
    Object.assign(study.anchors, {
        起身: { matrix: trs(U.up) },
        窗: { matrix: trs(U.window) },
        窗前: { matrix: trs(U.sill, toY) },
        窗台: { matrix: trs(U.sillTop) },
        唱片机: { matrix: trs(U.gramophone, toMinusX) },
        唱臂: { matrix: trs(U.toneArm) },
        摇柄: { matrix: trs(U.crank) },
        唱片: { matrix: trs(U.record) },
        柜沿: { matrix: trs(U.cabinetEdge) },
        小提琴: { matrix: trs(U.violin) },
        琴托: { matrix: trs(U.violinRest) }
    });
    // her things: the desk's, and her violin with its bow
    const { cup, book } = TEST_STUDY;
    writeFileSync(
        join(dir, "props.glb"),
        glb([
            { name: "杯子", boxes: [[[cup[0] - 0.04, cup[1] - 0.04, cup[2]], [cup[0] + 0.04, cup[1] + 0.04, cup[2] + 0.09]]], color: [0.9, 0.9, 0.88, 1] },
            { name: "书", boxes: [[[book[0] - 0.15, book[1] - 0.1, book[2]], [book[0] + 0.15, book[1] + 0.1, book[2] + 0.03]]], color: [0.4, 0.1, 0.1, 1] },
            ...testViolin(U.violinRest)
        ])
    );
    U.toSill.forEach((p, i) => (study.anchors[`路·窗前·${i + 1}`] = { matrix: trs(p) }));
    U.toGramophone.forEach((p, i) => (study.anchors[`路·唱片机·${i + 1}`] = { matrix: trs(p) }));
    writeFileSync(
        join(dir, "plates", "门口-夜里.png"),
        png(320, 180, (x, y) => [Math.round(30 + 50 * (y / 180)), 35, Math.round(40 + 40 * (x / 320))])
    );
    study.views.push({
        id: "门口",
        name: "门口",
        camera: { matrix: lookAt([2.6, -2.6, 1.7], [-0.6, 0.3, 0.7]), lens: 18, sensorWidth: 36, sensorHeight: 24, sensorFit: "AUTO" },
        width: 320,
        height: 180,
        plates: [{ variant: "夜里", file: "plates/门口-夜里.png" }]
    });
    writeFileSync(
        join(dir, "proxies.glb"),
        glb([
            { name: "OCC_desk_top", boxes: [[[0.3, -0.6, 0.73], [0.9, 0.6, 0.75]]] },
            { name: "OCC_chair_seat", boxes: [[[-0.2, -0.2, 0.42], [0.2, 0.2, 0.46]]] },
            { name: "window_wall", boxes: [[[-1.2, 1.52, 0], [0.4, 1.62, 0.85]]] },
            { name: "commode", boxes: [[[-2.0, -0.1, 0], [-1.55, 0.5, 1.18]]] },
            { name: "floor", boxes: [[[-3, -3, -0.02], [3, 3, 0]]] }
        ])
    );
    study.name = "测试书房（走动）";
    const path = join(dir, "测试书房走动.study.json");
    writeFileSync(path, JSON.stringify(study, null, 1));
    return path;
}

export const TEST_BEDROOM = {
    // the bed beside the desk, its head against the wall at +Y; she lies with her hips here, feet toward -Y
    bed: [-1.2, 0.2, 0.55],
    pillow: [-1.2, 0.95, 0.65],
    // on her dressing table, as in her real bedroom (she faces +X, her right is -Y): her comb by her right hand,
    // the bud vase of flowers further off to her left
    comb: [0.407, -0.52, 0.75],
    vase: [0.707, 0.27, 0.75]
};

/**
 * The test study made a bedroom (into the same folder): a bed with a pillow marked, a second camera looking down at
 * it, and a lamps-out lighting for when she sleeps. Returns the .study.json path.
 */
export function makeTestBedroom(dir) {
    const study = JSON.parse(readFileSync(makeTestStudy(dir), "utf8"));
    // no rainy days here (the bedroom's checks go by its night and its lamps-out lighting)
    study.variants = study.variants.filter((v) => !v.weather);
    study.views[0].plates = study.views[0].plates.filter((p) => p.variant !== "下雨");
    // (the camera at her dressing table is focused on it here: a view whose picture is a blur where she is does not
    // show her, and the view would stay on the bed when she sits down there)
    study.views[0].camera.focus = 1.96;
    const { bed, pillow } = TEST_BEDROOM;
    const plate = (name, base) =>
        writeFileSync(
            join(dir, "plates", name),
            png(320, 180, (x, y) => {
                const k = y / 180;
                return base.map((c) => Math.round(c * (0.5 + k)));
            })
        );
    plate("书桌旁-熄灯.png", [20, 20, 40]);
    plate("床边-夜里.png", [90, 60, 70]);
    plate("床边-熄灯.png", [25, 25, 50]);
    writeFileSync(
        join(dir, "proxies.glb"),
        glb([
            { name: "OCC_desk_top", boxes: [[[0.3, -0.6, 0.73], [0.9, 0.6, 0.75]]] },
            { name: "OCC_chair_seat", boxes: [[[-0.2, -0.2, 0.42], [0.2, 0.2, 0.46]]] },
            { name: "bed_mattress", boxes: [[[-1.7, -0.9, 0], [-0.7, 1.1, 0.55]]] },
            // a mirror on the wall beside her desk: her reflection is drawn in it
            { name: "镜面", boxes: [[[0.2, 0.8, 0.9], [0.8, 0.805, 1.4]]] },
            { name: "floor", boxes: [[[-3, -3, -0.02], [3, 3, 0]]] }
        ])
    );
    // her dressing table's things: her cup and book, her comb beside the mirror, a bud vase of daisies (its origin at
    // the vase's foot)
    const { cup, book } = TEST_STUDY;
    const { comb, vase } = TEST_BEDROOM;
    writeFileSync(
        join(dir, "props.glb"),
        glb([
            { name: "杯子", boxes: [[[cup[0] - 0.04, cup[1] - 0.04, cup[2]], [cup[0] + 0.04, cup[1] + 0.04, cup[2] + 0.09]]], color: [0.9, 0.9, 0.88, 1] },
            { name: "书", boxes: [[[book[0] - 0.15, book[1] - 0.1, book[2]], [book[0] + 0.15, book[1] + 0.1, book[2] + 0.03]]], color: [0.4, 0.1, 0.1, 1] },
            { name: "梳子", boxes: [[[comb[0] - 0.02, comb[1] - 0.08, comb[2]], [comb[0] + 0.02, comb[1] + 0.08, comb[2] + 0.012]]], color: [0.3, 0.15, 0.07, 1] },
            {
                name: "花_雏菊",
                at: vase,
                boxes: [
                    [[-0.025, -0.025, 0], [0.025, 0.025, 0.13]],
                    [[-0.05, -0.05, 0.13], [0.05, 0.05, 0.2]]
                ],
                color: [0.92, 0.92, 0.85, 1]
            }
        ])
    );
    study.name = "测试卧室";
    study.kind = "bedroom";
    study.views[0].plates.push({ variant: "熄灯", file: "plates/书桌旁-熄灯.png" });
    study.views.push({
        id: "床边",
        name: "床边",
        camera: { matrix: lookAt([-0.3, -0.2, 1.35], [bed[0], 0.55, 0.6]), lens: 30, sensorWidth: 36, sensorHeight: 24, sensorFit: "AUTO" },
        width: 320,
        height: 180,
        plates: [
            { variant: "夜里", file: "plates/床边-夜里.png" },
            { variant: "熄灯", file: "plates/床边-熄灯.png" }
        ]
    });
    study.variants.push({ id: "熄灯", name: "熄灯", hours: null, when: "asleep", ambient: [0.01, 0.01, 0.02], sounds: { rain: 0.6 } });
    study.anchors["床"] = { matrix: trs(bed) };
    study.anchors["枕头"] = { matrix: trs(pillow) };
    // what is in it (as study_export.py lists it): she is told of these and nothing else
    study.things = ["床", "床头柜_左", "床头柜_右", "花瓶", "梳妆台", "衣柜", "杯子", "书", "床", "枕头", "座位", "书桌"];
    const path = join(dir, "测试卧室.study.json");
    writeFileSync(path, JSON.stringify(study, null, 1));
    return path;
}

export const TEST_DECK = {
    // the balustrade a metre and a half in front of the desk's camera side, its top a metre up; she stands 50 cm back from it
    rail: [0, -1.6, 0],
    top: [0, -2.1, 1.0],
    lighthouse: [-200, -300, 20],
    // the sea ten metres below, and a lantern on the balustrade beside her
    sea: [0, -60, -10],
    lantern: [0.7, -2.0, 1.25],
    // The balustrade view's pictures (320 x 180), from the top: sky down to row `far`, the far shore to `sea`, the
    // sea to `near` (the horizon is at row 53), the terrace itself below. The lantern lights what is left of
    // column `lit` (it stands at the picture's left; she is in the middle)
    rows: { far: 40, sea: 60, near: 120 },
    lit: 80,
    // a pot standing on the bench's table (a stand-in that is a box in a box: its outside and its inside), and a
    // bare spot of the table beside it
    pot: [0.8, 0.36, 0.87],
    bare: [0.8, -0.42, 0.75],
    // the light where her cup rests, measured by day (as shown): green from above, red from every side
    cupLight: { up: [0.05, 0.5, 0.05], side: [0.3, 0.05, 0.05] }
};

/**
 * The test study made a roof terrace (into the same folder): a balustrade marked, a second camera on it, a
 * lighthouse to point at, its lightings by the light of day (the night one with the town's lights, three
 * pictures added to it), the sea marked and a picture of what is where in the view, and a lantern with the
 * picture of what it lights, and the day's whole sky (its clouds drift). Its stand-ins take her shadow on the face the camera sees only (a pot on the table is a
 * box in a box), the light where her cup rests was measured by day, and the balustrade's camera is focused on her
 * (the table behind is out of focus there), the one by the table on the table. Returns the .study.json path.
 */
export function makeTestDeck(dir) {
    const study = JSON.parse(readFileSync(makeTestStudy(dir), "utf8"));
    study.views[0].plates = study.views[0].plates.filter((p) => p.variant !== "下雨");
    const { rail, top, lighthouse, sea, lantern, rows, lit, pot, cupLight } = TEST_DECK;
    const plate = (name, at) => writeFileSync(join(dir, "plates", name), png(320, 180, at));
    const shade = (base) => (x, y) => base.map((c) => Math.min(255, Math.round(c * (0.5 + y / 180))));
    const water = (y) => y >= rows.sea && y < rows.near;
    plate("书桌旁-白天.png", shade([140, 150, 170]));
    // by day the sea has ripples (short dashes, lighter than the water)
    const day = shade([120, 160, 200]);
    plate("栏杆边-白天.png", (x, y) => day(x, y).map((c) => (water(y) && ((x >> 2) * 5 + y * 3) % 7 === 0 ? Math.min(255, c + 45) : c)));
    // by night a few stars, and streaks of light lying on the water
    const night = shade([20, 25, 45]);
    plate("栏杆边-夜里.png", (x, y) => (y < rows.far && (x * 13 + y * 29) % 211 === 0 ? [230, 230, 255] : water(y) && x % 37 < 2 ? [200, 160, 90] : night(x, y)));
    // the town's lights: warm dots, a different few in each group (the lower ones lie on the water)
    for (const k of [1, 2, 3]) plate(`栏杆边-夜里-lights${k}.png`, (x, y) => ((x * 7 + y * 3 + k * 11) % 53 === 0 && y < 90 ? [255, 200, 120] : [0, 0, 0]));
    // what is where: the sky green, the far shore blue, the sea red (and blue: it is far too), the terrace black
    plate("栏杆边-mask.png", (x, y) => (y < rows.far ? [0, 255, 0] : y < rows.sea ? [0, 0, 255] : y < rows.near ? [255, 0, 255] : [0, 0, 0]));
    // how much of the night's light is the lantern's: all of it at the left, none elsewhere
    plate("栏杆边-夜里-share.png", (x) => (x < lit ? [255, 255, 255] : [0, 0, 0]));
    // the day's whole sky, for its clouds to drift: blue with white clouds in blocks (each some 11° across)
    writeFileSync(join(dir, "plates", "sky-白天.png"), png(256, 64, (x, y) => (((x >> 3) + (y >> 3)) % 3 === 0 ? [235, 238, 242] : [110, 150, 200])));
    writeFileSync(
        join(dir, "proxies.glb"),
        glb([
            { name: "OCC_desk_top", boxes: [[[0.3, -0.6, 0.73], [0.9, 0.6, 0.75]]] },
            { name: "OCC_chair_seat", boxes: [[[-0.2, -0.2, 0.42], [0.2, 0.2, 0.46]]] },
            { name: "dress_pot", boxes: [[[pot[0] - 0.06, pot[1] - 0.06, 0.75], [pot[0] + 0.06, pot[1] + 0.06, pot[2]]], [[pot[0] - 0.04, pot[1] - 0.04, 0.77], [pot[0] + 0.04, pot[1] + 0.04, pot[2] - 0.02]]] },
            { name: "rail", boxes: [[[-1.5, top[1] - 0.16, 0], [1.5, top[1] + 0.16, top[2]]]] },
            { name: "floor", boxes: [[[-3, -3, -0.02], [3, 3, 0]]] }
        ])
    );
    study.name = "测试观景台";
    study.kind = "deck";
    study.proxyShadow = "nearest";
    const cup = TEST_STUDY.cup;
    study.propLight = [
        { name: "杯子", at: [cup[0], cup[1], cup[2] + 0.045], size: 0.03, lights: { 白天: { key: null, all: [cupLight.side, cupLight.side, cupLight.side, cupLight.side, cupLight.up, cupLight.side] } } }
    ];
    study.variants = [
        { id: "夜里", name: "夜里", hours: [19, 5], ambient: [0.02, 0.02, 0.04], sounds: { rain: 0.3 }, phase: "night" },
        { id: "白天", name: "白天", hours: [5, 19], ambient: [0.3, 0.3, 0.32], sounds: {}, phase: "day", sky: { file: "plates/sky-白天.png", lat: [-5, 90], sun: [0.6, -0.3, 0.742] } }
    ];
    study.views[0].plates.push({ variant: "白天", file: "plates/书桌旁-白天.png" });
    // (the camera by the table is focused on the table here: her cup is sharp in its picture)
    study.views[0].camera.focus = 1.96;
    study.views.push({
        id: "栏杆边",
        name: "栏杆边",
        // (focused on her at the balustrade, its lens wide open: the table is out of focus from here)
        camera: { matrix: lookAt([1.6, -0.2, 1.4], [0, -1.7, 1.1]), lens: 30, sensorWidth: 36, sensorHeight: 24, sensorFit: "AUTO", focus: 2.15, fstop: 1.4 },
        width: 320,
        height: 180,
        plates: [
            { variant: "夜里", file: "plates/栏杆边-夜里.png", share: "plates/栏杆边-夜里-share.png", shareLight: "灯笼", lights: [1, 2, 3].map((k) => `plates/栏杆边-夜里-lights${k}.png`) },
            { variant: "白天", file: "plates/栏杆边-白天.png" }
        ],
        mask: "plates/栏杆边-mask.png"
    });
    study.lights.push({ name: "灯笼", type: "POINT", variant: "夜里", matrix: trs(lantern), color: [1, 0.62, 0.3], energy: 25, radius: 0.03 });
    study.anchors["栏杆"] = { matrix: trs(rail) };
    study.anchors["扶手"] = { matrix: trs(top) };
    study.anchors["景_灯塔"] = { matrix: trs(lighthouse) };
    study.anchors["景_海"] = { matrix: trs(sea) };
    const path = join(dir, "测试观景台.study.json");
    writeFileSync(path, JSON.stringify(study, null, 1));
    return path;
}

export const TEST_WASHROOM = {
    // where she stands at the basin, facing the mirror on the wall at -Y (the empty's own -Y)
    sink: [0, 0, 0],
    basin: [0, -0.42, 0.84],
    mirror: [0, -0.62, 1.45],
    // the shower beside it, behind a frosted pane at +Y; she faces -Y there too
    shower: [1.5, -0.2, 0],
    showerhead: [1.5, -0.55, 2.0],
    brush: [0.24, -0.38, 0.85]
};

/**
 * A washroom (into `dir`): no seat, her place at the basin and in the shower marked, a mirror over the basin, the
 * shower's frosted glass, her toothbrush on the counter, and a steamed-up twin of its one lighting. Returns the
 * .study.json path.
 */
export function makeTestWashroom(dir) {
    mkdirSync(join(dir, "plates"), { recursive: true });
    const plate = (name, base) =>
        writeFileSync(
            join(dir, "plates", name),
            png(320, 180, (x, y) => base.map((c) => Math.round(c * (0.5 + y / 180))))
        );
    plate("洗手台前-夜里.png", [70, 100, 85]);
    plate("洗手台前-夜里_水汽.png", [170, 178, 174]);
    const { sink, basin, mirror, shower, showerhead, brush } = TEST_WASHROOM;
    writeFileSync(
        join(dir, "proxies.glb"),
        glb([
            { name: "OCC_counter", boxes: [[[-0.45, -0.66, 0.8], [0.45, -0.2, 0.84]]] },
            { name: "镜面", boxes: [[[mirror[0] - 0.3, -0.625, mirror[2] - 0.32], [mirror[0] + 0.3, -0.62, mirror[2] + 0.32]]] },
            { name: "磨砂_门", boxes: [[[0.9, 0.45, 0], [2.1, 0.46, 2.0]]] },
            { name: "floor", boxes: [[[-3, -3, -0.02], [3, 3, 0]]] }
        ])
    );
    writeFileSync(
        join(dir, "props.glb"),
        glb([{ name: "牙刷", boxes: [[[brush[0] - 0.007, brush[1] - 0.09, brush[2]], [brush[0] + 0.007, brush[1] + 0.09, brush[2] + 0.014]]], color: [0.9, 0.9, 0.95, 1] }])
    );
    const study = {
        version: 1,
        name: "测试洗漱间",
        kind: "washroom",
        views: [
            {
                id: "洗手台前",
                name: "洗手台前",
                camera: { matrix: lookAt([0.45, 1.6, 1.6], [0.3, -0.62, 1.2]), lens: 24, sensorWidth: 36, sensorHeight: 24, sensorFit: "AUTO" },
                width: 320,
                height: 180,
                plates: [
                    { variant: "夜里", file: "plates/洗手台前-夜里.png" },
                    { variant: "夜里_水汽", file: "plates/洗手台前-夜里_水汽.png" }
                ]
            }
        ],
        variants: [
            { id: "夜里", name: "夜里", hours: null, ambient: [0.03, 0.03, 0.04] },
            { id: "夜里_水汽", name: "夜里", hours: null, steam: true, ambient: [0.05, 0.05, 0.06] }
        ],
        lights: [{ name: "壁灯", type: "POINT", variant: "夜里", matrix: trs([0.4, -0.55, 1.7]), color: [1, 0.85, 0.7], energy: 40, radius: 0.05 }],
        anchors: {
            洗手台: { matrix: trs(sink) },
            水池: { matrix: trs(basin) },
            淋浴: { matrix: trs(shower) },
            花洒: { matrix: trs(showerhead) }
        },
        proxies: "proxies.glb",
        props: "props.glb",
        floor: 0,
        // a recording of its shower running (made-up water: noise, a little louder now and then)
        sounds: { her: { shower: "sounds/shower.wav" } }
    };
    mkdirSync(join(dir, "sounds"), { recursive: true });
    let seed = 7;
    const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    writeFileSync(join(dir, "sounds", "shower.wav"), wav(3, (i, r) => noise() * (0.25 + 0.1 * Math.sin((i / r) * 5))));
    const path = join(dir, "测试洗漱间.study.json");
    writeFileSync(path, JSON.stringify(study, null, 1));
    return path;
}
