// Writes tiny VMD motion files for automated tests of her home (made in code, nothing copyrighted):
//   makeTestVmd(out.vmd, keyframes)  bone keyframes → a VMD file (bone names in Shift-JIS, as MMD wants)
//   makeHomeMotions(folder)          走路.vmd (feet stepping through the leg IK), 坐着.vmd (hips down,
//                                    feet forward) and, with { violin: true }, her violin's 举起 / 拉 /
//                                    放下小提琴.vmd (arms up to it, bowing, down): the names the home looks for
// Usage: node scripts/make-test-vmd.mjs <folder>
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** Shift-JIS bytes for a string (built once from the decoder: Node has no Shift-JIS encoder) */
let sjisTable = null;
function sjis(text) {
    if (!sjisTable) {
        sjisTable = new Map();
        const decoder = new TextDecoder("shift_jis", { fatal: true });
        const leads = [];
        for (let b = 0x81; b <= 0x9f; b++) leads.push(b);
        for (let b = 0xe0; b <= 0xfc; b++) leads.push(b);
        for (const lead of leads) {
            for (let trail = 0x40; trail <= 0xfc; trail++) {
                if (trail === 0x7f) continue;
                try {
                    const ch = decoder.decode(new Uint8Array([lead, trail]));
                    if (ch.length === 1 && !sjisTable.has(ch)) sjisTable.set(ch, [lead, trail]);
                } catch {
                    // not a character
                }
            }
        }
    }
    const out = [];
    for (const ch of text) {
        if (ch.charCodeAt(0) < 0x80) out.push(ch.charCodeAt(0));
        else {
            const bytes = sjisTable.get(ch);
            if (!bytes) throw new Error(`no Shift-JIS code for ${ch}`);
            out.push(...bytes);
        }
    }
    return Buffer.from(out);
}

function fixed(text, length) {
    const b = Buffer.alloc(length);
    sjis(text).copy(b, 0, 0, length);
    return b;
}

/** Linear interpolation for X, Y, Z and rotation, in VMD's 64-byte layout */
const LINEAR = Buffer.from(Array.from({ length: 4 }, () => [20, 20, 20, 20, 20, 20, 20, 20, 107, 107, 107, 107, 107, 107, 107, 107]).flat());

/**
 * keyframes: [{ bone, frame, pos?: [x, y, z], rot?: [x, y, z, w] }] — positions are offsets from the bone's rest
 * position (MMD units), as in any VMD.
 */
export function makeTestVmd(outPath, keyframes) {
    const parts = [fixed("Vocaloid Motion Data 0002", 30), fixed("test", 20)];
    const count = Buffer.alloc(4);
    count.writeUInt32LE(keyframes.length);
    parts.push(count);
    for (const k of keyframes) {
        const b = Buffer.alloc(15 + 4 + 12 + 16);
        fixed(k.bone, 15).copy(b, 0);
        b.writeUInt32LE(k.frame, 15);
        const [x, y, z] = k.pos ?? [0, 0, 0];
        const [qx, qy, qz, qw] = k.rot ?? [0, 0, 0, 1];
        [x, y, z, qx, qy, qz, qw].forEach((v, i) => b.writeFloatLE(v, 19 + i * 4));
        parts.push(b, LINEAR);
    }
    parts.push(Buffer.alloc(4 * 5)); // no morph, camera, light, shadow or IK keyframes
    writeFileSync(outPath, Buffer.concat(parts));
}

export function makeHomeMotions(folder, { violin = false } = {}) {
    mkdirSync(folder, { recursive: true });
    // walking in place: the feet step forward and back through the leg IK, the hips bob (one second per cycle)
    const walk = [];
    const steps = [
        [0, 2, 0, -2],
        [8, 0, 0.8, 0],
        [15, -2, 0, 2],
        [23, 0, 0, 0],
        [30, 2, 0, -2]
    ];
    for (const [frame, left, lift, right] of steps) {
        walk.push({ bone: "左足ＩＫ", frame, pos: [0, lift, -left] });
        walk.push({ bone: "右足ＩＫ", frame, pos: [0, frame === 23 ? 0.8 : 0, -right] });
        walk.push({ bone: "センター", frame, pos: [0, frame % 15 === 0 ? -0.2 : 0, 0] });
    }
    makeTestVmd(join(folder, "走路.vmd"), walk);
    // sitting: hips down by a thigh's length, feet forward
    const sit = [];
    for (const frame of [0, 30]) {
        sit.push({ bone: "センター", frame, pos: [0, -4, 0.4] });
        sit.push({ bone: "左足ＩＫ", frame, pos: [0, 0, -3.8] });
        sit.push({ bone: "右足ＩＫ", frame, pos: [0, 0, -3.8] });
    }
    makeTestVmd(join(folder, "坐着.vmd"), sit);
    if (!violin) return;
    // her violin: both arms up to it (1.5 s), bowing (the right arm swings, 2 s round), down again (1 s)
    const turn = (axis, deg) => {
        const h = (deg * Math.PI) / 360;
        return [axis[0] * Math.sin(h), axis[1] * Math.sin(h), axis[2] * Math.sin(h), Math.cos(h)];
    };
    const holdL = turn([1, 0, 0], -70);
    const holdR = turn([0, 0, 1], 40);
    const out = turn([0, 0, 1], 15);
    makeTestVmd(join(folder, "举起小提琴.vmd"), [
        { bone: "左腕", frame: 0 },
        { bone: "右腕", frame: 0 },
        { bone: "左腕", frame: 45, rot: holdL },
        { bone: "右腕", frame: 45, rot: holdR }
    ]);
    makeTestVmd(join(folder, "拉小提琴.vmd"), [
        { bone: "左腕", frame: 0, rot: holdL },
        { bone: "左腕", frame: 60, rot: holdL },
        { bone: "右腕", frame: 0, rot: holdR },
        { bone: "右腕", frame: 30, rot: out },
        { bone: "右腕", frame: 60, rot: holdR }
    ]);
    makeTestVmd(join(folder, "放下小提琴.vmd"), [
        { bone: "左腕", frame: 0, rot: holdL },
        { bone: "右腕", frame: 0, rot: holdR },
        { bone: "左腕", frame: 30 },
        { bone: "右腕", frame: 30 }
    ]);
}

/** A quiet 220 Hz tone (a stand-in song), `seconds` long */
function makeToneWav(outPath, seconds) {
    const rate = 8000;
    const n = Math.round(seconds * rate);
    const buf = Buffer.alloc(44 + n * 2);
    buf.write("RIFF", 0);
    buf.writeUInt32LE(36 + n * 2, 4);
    buf.write("WAVEfmt ", 8);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(rate, 24);
    buf.writeUInt32LE(rate * 2, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write("data", 36);
    buf.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / rate) * 600), 44 + i * 2);
    writeFileSync(outPath, buf);
}

const axisZ = (angle) => [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)];

/**
 * Her idle folder for tests: 站着/重心.vmd (a slow weight shift, loops), 小动作/看手.vmd (the left arm comes up and
 * down again), 小动作/抱臂.vmd (both forearms across, for 「抱臂」 in a reply), and 跳舞/走来走去.vmd with a song
 * (she steps far to the side with her arms wide: it must be kept in place and the window must make room)
 */
export function makeIdleMotions(folder) {
    for (const sub of ["站着", "小动作", "跳舞"]) mkdirSync(join(folder, sub), { recursive: true });
    const sway = [];
    for (const [frame, x] of [
        [0, 0],
        [30, 0.4],
        [60, 0],
        [90, -0.4],
        [120, 0]
    ])
        sway.push({ bone: "センター", frame, pos: [x, 0, 0] });
    makeTestVmd(join(folder, "站着", "重心.vmd"), sway);
    const look = [];
    for (const [frame, a] of [
        [0, -1.2],
        [20, -0.2],
        [45, -0.2],
        [70, -1.2]
    ])
        look.push({ bone: "左腕", frame, rot: axisZ(a) });
    makeTestVmd(join(folder, "小动作", "看手.vmd"), look);
    const cross = [];
    for (const frame of [0, 45]) {
        cross.push({ bone: "左腕", frame, rot: axisZ(-1.1) });
        cross.push({ bone: "右腕", frame, rot: axisZ(1.1) });
        cross.push({ bone: "左ひじ", frame, rot: [0, Math.sin(-0.9), 0, Math.cos(-0.9)] });
        cross.push({ bone: "右ひじ", frame, rot: [0, Math.sin(0.9), 0, Math.cos(0.9)] });
    }
    makeTestVmd(join(folder, "小动作", "抱臂.vmd"), cross);
    const dance = [];
    for (const [frame, x, arms] of [
        [0, 0, 0],
        [60, 7, 0.6],
        [120, 0, 0],
        [180, -7, 0.6],
        [240, 0, 0]
    ]) {
        dance.push({ bone: "センター", frame, pos: [x, 0.5 * arms, 0] });
        dance.push({ bone: "左足ＩＫ", frame, pos: [x, 0, 0] });
        dance.push({ bone: "右足ＩＫ", frame, pos: [x, 0, 0] });
        dance.push({ bone: "左腕", frame, rot: axisZ(arms) });
        dance.push({ bone: "右腕", frame, rot: axisZ(-arms) });
    }
    makeTestVmd(join(folder, "跳舞", "走来走去.vmd"), dance);
    makeToneWav(join(folder, "跳舞", "走来走去.wav"), 9);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
    const folder = process.argv[2];
    if (!folder) {
        console.error("usage: node scripts/make-test-vmd.mjs <folder>");
        process.exit(1);
    }
    makeHomeMotions(folder);
    console.log(`wrote 走路.vmd and 坐着.vmd to ${folder}`);
}
