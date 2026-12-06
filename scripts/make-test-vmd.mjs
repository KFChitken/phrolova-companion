// Writes tiny VMD motion files for automated tests of her home (made in code, nothing copyrighted):
//   makeTestVmd(out.vmd, keyframes)  bone keyframes → a VMD file (bone names in Shift-JIS, as MMD wants)
//   makeHomeMotions(folder)          走路.vmd (feet stepping through the leg IK) and 坐着.vmd (hips down,
//                                    feet forward), the names the home looks for in her motion folder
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

export function makeHomeMotions(folder) {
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
