// What goes with a dance: files named like it in its own folder (「来一次 动作」 with 「来一次 镜头」), face files of a pack
// that also holds a motion for adjustment bones, files picked by hand (「配镜头/表情/音乐…」), and the bounding box
// that follows a dancer wherever she walks.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";

import { bonesRadii, boxAround, type Box } from "../src/shared/bounds.ts";
import { encodeSjis } from "../src/shared/sjis.ts";
import {
    adjustmentOnly,
    attachBeside,
    companionKind,
    copiedBeside,
    ensureLibrary,
    findCompanions,
    listFolder,
    namedCompanions,
    roleBase
} from "../src/main/workshopFiles.ts";

const u32 = (n: number): Buffer => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n);
    return b;
};

/** A .vmd: bone keys for `bones` (Shift_JIS names), `morphs` expression keys, `cameras` camera keys; `tag` tells files apart */
function vmd(bones: string[], morphs = 0, cameras = 0, tag = 0): Buffer {
    const head = Buffer.alloc(50);
    head.write("Vocaloid Motion Data 0002", "latin1");
    const b = Buffer.alloc(bones.length * 111);
    bones.forEach((name, i) => {
        Buffer.from(encodeSjis(name) ?? new Uint8Array()).copy(b, i * 111);
        b.writeUInt32LE(i, i * 111 + 15);
        b.writeUInt8(tag, i * 111 + 19);
    });
    const m = Buffer.alloc(morphs * 23);
    for (let i = 0; i < morphs; i++) m.writeUInt8(tag, i * 23 + 19);
    const c = Buffer.alloc(cameras * 61);
    for (let i = 0; i < cameras; i++) c.writeUInt8(tag, i * 61 + 4);
    return Buffer.concat([head, u32(bones.length), b, u32(morphs), m, u32(cameras), c, u32(0), u32(0)]);
}
const dance = (tag = 0): Buffer => vmd(["センター", "上半身", "左足ＩＫ"], 0, 0, tag);
const camera = (tag = 0): Buffer => vmd([], 0, 3, tag);
const face = (tag = 0): Buffer => vmd([], 4, 0, tag);
const song = (tag: string): Buffer => Buffer.from(`RIFF----WAVE ${tag}`);

function folder(files: Record<string, Buffer>): string {
    const dir = mkdtempSync(join(tmpdir(), "pairs-"));
    for (const [n, d] of Object.entries(files)) writeFileSync(join(dir, n), d);
    return dir;
}
const kinds = (list: { kind: string; name: string; ext: string }[]): string[] => list.map((c) => `${c.kind}:${c.name}${c.ext}`);

test("a file's role word is taken off its name: 「来一次 镜头」 is 来一次's camera", () => {
    assert.equal(roleBase("来一次 镜头", "camera"), "来一次");
    assert.equal(roleBase("来一次 动作", "motion"), "来一次");
    assert.equal(roleBase("来一次镜头", "camera"), "来一次");
    assert.equal(roleBase("Love Song_Camera", "camera"), "love song");
    assert.equal(roleBase("Love Song - motion", "motion"), "love song");
    assert.equal(roleBase("【琳奈用】Catch Me If You Can 表情", "face"), "【琳奈用】catch me if you can");
    assert.equal(roleBase("dance 表情2", "face"), "dance");
    assert.equal(roleBase("Song lip 1", "face"), "song");
    // a word inside another is not one
    assert.equal(roleBase("interface", "face"), null);
    assert.equal(roleBase("Webcam", "camera"), null);
    // nothing but the role word
    assert.equal(roleBase("镜头", "camera"), null);
    assert.equal(roleBase("dance", "camera"), null);
});

test("loose in 动作: 「X 动作」 opens with 「X 镜头」, 「X 表情」 and X's music; others' files stay out", () => {
    const dir = folder({
        "来一次 动作.vmd": dance(1),
        "来一次 镜头.vmd": camera(1),
        "来一次 表情.vmd": face(1),
        "来一次.wav": song("a"),
        "别的舞.vmd": dance(2),
        "别的舞 镜头.vmd": camera(2),
        "镜头.vmd": camera(3),
        "随便 表情.vmd": dance(4) // named like a face file, but it moves bones
    });
    assert.deepEqual(kinds(namedCompanions(join(dir, "来一次 动作.vmd"))), ["camera:来一次 镜头.vmd", "face:来一次 表情.vmd", "audio:来一次.wav"]);
    assert.deepEqual(kinds(namedCompanions(join(dir, "别的舞.vmd"))), ["camera:别的舞 镜头.vmd"]);
    // a motion named only by its role: what is named after it exactly still goes
    assert.deepEqual(kinds(namedCompanions(join(dir, "随便 表情.vmd"))), []);
    // copied for it first (「<motion> 镜头」 wins over one only named like it)
    writeFileSync(join(dir, "来一次 动作 镜头.vmd"), camera(5));
    writeFileSync(join(dir, "来一次 动作 音乐.mp3"), song("b"));
    assert.deepEqual(kinds(namedCompanions(join(dir, "来一次 动作.vmd"))), ["camera:来一次 动作 镜头.vmd", "face:来一次 表情.vmd", "audio:来一次 动作 音乐.mp3"]);
    // in a folder of its own, the same
    const pack = folder({ "Love Song_motion.vmd": dance(), "Love Song_camera.vmd": camera(), "Love Song_lip.vmd": face(), "Love Song_motion B.vmd": dance(9) });
    assert.deepEqual(kinds(findCompanions(join(pack, "Love Song_motion.vmd"))), ["camera:Love Song_camera.vmd", "face:Love Song_lip.vmd"]);
});

test("copied face files are not listed on their own and go to the trash with their motion", () => {
    const root = mkdtempSync(join(tmpdir(), "lib-"));
    ensureLibrary(root);
    const motions = join(root, "动作");
    writeFileSync(join(motions, "舞.vmd"), dance());
    writeFileSync(join(motions, "舞 表情.vmd"), face());
    writeFileSync(join(motions, "舞 表情2.vmd"), face(2));
    writeFileSync(join(motions, "舞 镜头.vmd"), camera());
    writeFileSync(join(motions, "孤单 表情.vmd"), face(3)); // no 「孤单.vmd」: listed
    assert.deepEqual(listFolder(root, "motion", "").files.map((f) => f.name).sort(), ["孤单 表情", "舞"]);
    assert.deepEqual(copiedBeside(join(motions, "舞.vmd")).map((f) => basename(f)).sort(), ["舞 表情.vmd", "舞 表情2.vmd", "舞 镜头.vmd"]);
    assert.deepEqual(kinds(namedCompanions(join(motions, "舞.vmd"))), ["camera:舞 镜头.vmd", "face:舞 表情.vmd", "face:舞 表情2.vmd"]);
});

test("a motion for adjustment bones is not a second dancer: the pack's face file still goes with the dance", () => {
    const adjust = vmd(["センター調整", "左腕調整", "調整ボーン親"]);
    const dir = folder({ "【琳奈用】Catch Me If You Can.vmd": dance(), "琳奈_调整骨用.vmd": adjust, "表情.vmd": face(), "镜头.vmd": camera() });
    assert.equal(adjustmentOnly(join(dir, "琳奈_调整骨用.vmd")), true);
    assert.equal(adjustmentOnly(join(dir, "【琳奈用】Catch Me If You Can.vmd")), false);
    assert.deepEqual(kinds(findCompanions(join(dir, "【琳奈用】Catch Me If You Can.vmd"))), ["camera:镜头.vmd", "face:表情.vmd"]);
    // a real second dancer still keeps the face file out
    writeFileSync(join(dir, "B.vmd"), dance(7));
    assert.deepEqual(kinds(findCompanions(join(dir, "【琳奈用】Catch Me If You Can.vmd"))), ["camera:镜头.vmd"]);
});

test("配镜头/表情/音乐: picked files are copied beside a motion of 动作 under its name; the old camera goes to the trash", async () => {
    const motions = folder({ "来一次 动作.vmd": dance() });
    const downloads = folder({ "镜头.vmd": camera(1), "新镜头.vmd": camera(2), "表情.vmd": face(1), "口型.vmd": face(2), "歌.wav": song("x"), "别人的舞.vmd": dance(3), "readme.txt": Buffer.from("x") });
    const trashDir = mkdtempSync(join(tmpdir(), "trash-"));
    const trashed: string[] = [];
    const trash = async (f: string): Promise<void> => {
        trashed.push(basename(f));
        renameSync(f, join(trashDir, basename(f)));
    };
    const motion = join(motions, "来一次 动作.vmd");
    const at = (n: string): string => join(downloads, n);
    assert.equal(companionKind(at("镜头.vmd")), "camera");
    assert.equal(companionKind(at("表情.vmd")), "face");
    assert.equal(companionKind(at("歌.wav")), "audio");
    assert.equal(companionKind(at("别人的舞.vmd")), "body");
    assert.equal(companionKind(at("readme.txt")), null);

    let r = await attachBeside(motion, [at("歌.wav"), at("表情.vmd"), at("镜头.vmd"), at("别人的舞.vmd"), at("readme.txt")], true, trash);
    assert.deepEqual(kinds(r.attached), ["camera:来一次 动作 镜头.vmd", "face:来一次 动作 表情.vmd", "audio:来一次 动作 音乐.wav"]);
    assert.deepEqual(r.rejected, [
        { name: "别人的舞", why: "body" },
        { name: "readme", why: "unknown" }
    ]);
    assert.deepEqual(readFileSync(join(motions, "来一次 动作 镜头.vmd")), camera(1));
    // they open with it from now on
    assert.deepEqual(kinds(namedCompanions(motion)), kinds(r.attached));
    // the originals stay
    assert.equal(readdirSync(downloads).length, 7);

    // the same again: nothing new is written; another camera takes the place of the first (which goes to the trash),
    // another face file is added
    r = await attachBeside(motion, [at("表情.vmd"), at("新镜头.vmd"), at("口型.vmd")], true, trash);
    assert.deepEqual(kinds(r.attached), ["camera:来一次 动作 镜头.vmd", "face:来一次 动作 表情.vmd", "face:来一次 动作 表情2.vmd"]);
    assert.deepEqual(trashed, ["来一次 动作 镜头.vmd"]);
    assert.deepEqual(readFileSync(join(motions, "来一次 动作 镜头.vmd")), camera(2));
    assert.deepEqual(readFileSync(join(trashDir, "来一次 动作 镜头.vmd")), camera(1));
    assert.deepEqual(readFileSync(join(motions, "来一次 动作 表情2.vmd")), face(2));

    // a file beside it that is already named like it is used as it is (no copy)
    const loose = folder({ "来一次 动作.vmd": dance(), "来一次 镜头.vmd": camera(4) });
    r = await attachBeside(join(loose, "来一次 动作.vmd"), [join(loose, "来一次 镜头.vmd")], true, trash);
    assert.deepEqual(kinds(r.attached), ["camera:来一次 镜头.vmd"]);
    assert.deepEqual(readdirSync(loose).sort(), ["来一次 动作.vmd", "来一次 镜头.vmd"]);

    // not kept (outside 动作): the picked files go as they are, nothing written
    const before = readdirSync(motions).length;
    r = await attachBeside(motion, [at("口型.vmd")], false, trash);
    assert.deepEqual(r.attached.map((c) => c.file), [at("口型.vmd")]);
    assert.equal(readdirSync(motions).length, before);
    // a fourth face file does not fit
    await attachBeside(motion, [at("口型.vmd")], true, trash);
    writeFileSync(at("第三.vmd"), face(8));
    writeFileSync(at("第四.vmd"), face(9));
    await attachBeside(motion, [at("第三.vmd")], true, trash);
    r = await attachBeside(motion, [at("第四.vmd")], true, trash);
    assert.deepEqual(r.rejected, [{ name: "第四", why: "full" }]);
    assert.equal(existsSync(join(motions, "来一次 动作 表情4.vmd")), false);
});

test("the bounding box follows the bones: each grown by the reach of the vertices it moves", () => {
    // two bones at rest: 0 at the origin, 1 ten up; vertices around each
    const rest = new Float32Array([0, 0, 0, 0, 10, 0]);
    const pos = new Float32Array([1, 0, 0, 0, 12, 0, 0, 10, 3]);
    const idx = new Float32Array([0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0]);
    const wgt = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 0.5, 0.5, 0, 0]);
    const radii = new Float32Array(2);
    bonesRadii(pos, idx, wgt, rest, radii);
    // bone 0 reaches the first vertex (1) and the shared one (√(100+9)); bone 1 the second (2) and the shared one (3)
    assert.ok(Math.abs(radii[0]! - Math.hypot(10, 3)) < 1e-5);
    assert.ok(Math.abs(radii[1]! - 3) < 1e-5);
    // the dance carried her 50 units along x: the box goes with her
    const box: Box = { min: [0, 0, 0], max: [0, 0, 0] };
    assert.equal(boxAround(new Float32Array([50, 0, 0, 1, 50, 10, 0, 3]), 2, 0.5, box), true);
    assert.deepEqual(box, { min: [46.5, -1.5, -3.5], max: [53.5, 13.5, 3.5] });
    // before the bones are worked out (all at 0), or with a bone lost to broken physics, the box is kept / not stretched
    assert.equal(boxAround(new Float32Array([0, 0, 0, 1, 0, 0, 0, 3]), 2, 0.5, box), false);
    assert.equal(boxAround(new Float32Array([5, 0, 0, 1, Number.NaN, 0, 0, 3]), 2, 0, box), true);
    assert.deepEqual(box, { min: [4, -1, -1], max: [6, 1, 1] });
});

test("a pack in Downloads is not changed by pairing", () => {
    const dir = folder({ "dance.vmd": dance(), "表情.vmd": face(), "camera.vmd": camera() });
    mkdirSync(join(dir, "sub"));
    findCompanions(join(dir, "dance.vmd"));
    namedCompanions(join(dir, "dance.vmd"));
    assert.deepEqual(readdirSync(dir).sort(), ["camera.vmd", "dance.vmd", "sub", "表情.vmd"]);
});
