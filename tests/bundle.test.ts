// A folder of 姿势 / 动作 that is one dance: told from an ordinary folder by what is in it (or by hand), who dances which
// file, what goes with each dancer's file; 「导入 MMD 项目」 copies a downloaded dance's files in as one such folder
// with what each one is; the library's own folders: made, and files moved into them with what goes with them.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { normalizeManifest, roleFromValue, roleValue, sameLength } from "../src/shared/bundle.ts";
import { encodeSjis } from "../src/shared/sjis.ts";
import { bundleCompanions, bundleOf, bundleParts, couldBeBundle, fileWhat, importProject, makeFolder, markFolder, moveInto, scanProject } from "../src/main/workshopBundle.ts";
import { ensureLibrary } from "../src/main/workshopFiles.ts";

const u32 = (n: number): Buffer => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n);
    return b;
};
const name15 = (s: string): Buffer => {
    const b = Buffer.alloc(15);
    Buffer.from(encodeSjis(s) ?? []).copy(b, 0, 0, 15);
    return b;
};

/** A .vmd: bone keys for `bones` on frames 0…last, morph keys, camera keys */
function vmd(opts: { bones?: string[]; last?: number; morphs?: number; cameras?: number; tag?: number }): Buffer {
    const head = Buffer.alloc(50);
    head.write("Vocaloid Motion Data 0002", "latin1");
    const bones = opts.bones ?? [];
    const last = opts.last ?? 0;
    const keys: Buffer[] = [];
    for (const b of bones) {
        for (const f of last ? [0, last] : [0]) {
            const k = Buffer.alloc(111);
            name15(b).copy(k, 0);
            k.writeUInt32LE(f, 15);
            k.writeUInt8(opts.tag ?? 0, 19);
            keys.push(k);
        }
    }
    const morphs = Array.from({ length: opts.morphs ?? 0 }, (_, i) => {
        const k = Buffer.alloc(23);
        name15("あ").copy(k, 0);
        k.writeUInt32LE(i, 15);
        return k;
    });
    const cams = opts.cameras ?? 0;
    return Buffer.concat([head, u32(keys.length), ...keys, u32(morphs.length), ...morphs, u32(cams), Buffer.alloc(cams * 61), u32(0), u32(0)]);
}
const dancer = (last: number, tag = 0): Buffer => vmd({ bones: ["センター", "上半身", "左腕"], last, tag });
const face = (): Buffer => vmd({ morphs: 3 });
const camera = (): Buffer => vmd({ cameras: 3 });
const stage = (): Buffer => vmd({ bones: ["ライト1", "床"], last: 900 });
const adjust = (): Buffer => vmd({ bones: ["左腕調整", "右腕調整"], last: 900 });
const song = (tag: string): Buffer => Buffer.from(`RIFF----WAVE ${tag}`);

function put(file: string, data: Buffer | string): void {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data);
}

function library(): { root: string; motions: string; poses: string } {
    const root = mkdtempSync(join(tmpdir(), "bundle-"));
    ensureLibrary(root);
    return { root, motions: join(root, "动作"), poses: join(root, "姿势") };
}

test("a folder with one dance's files is one dance; a collection, a folder of folders and several songs are not", () => {
    const { root, motions } = library();
    put(join(motions, "来一次", "来一次.vmd"), dancer(900));
    put(join(motions, "来一次", "镜头.vmd"), camera());
    put(join(motions, "来一次", "表情.vmd"), face());
    put(join(motions, "来一次", "来一次.wav"), song("a"));
    put(join(motions, "来一次", "ReadMe.txt"), "编舞：…");
    const one = bundleOf(root, "motion", "来一次");
    assert.deepEqual(one, { people: 1, faces: 1, camera: true, music: true, sets: 0, thumb: null, marked: false });

    // two dancers told apart by their names, as long as each other
    put(join(motions, "双人", "dance_A.vmd"), dancer(1200, 1));
    put(join(motions, "双人", "dance_B.vmd"), dancer(1190, 2));
    put(join(motions, "双人", "lip_B.vmd"), face());
    assert.equal(bundleOf(root, "motion", "双人")?.people, 2);
    const parts = bundleParts(root, "motion", "双人");
    assert.deepEqual(
        parts?.bodies.map((b) => [b.name, b.person]),
        [
            ["dance_A", 1],
            ["dance_B", 2]
        ]
    );
    assert.deepEqual(
        parts?.faces.map((f) => [f.name, f.person]),
        [["lip_B", 2]]
    );

    // separate dances: lengths far apart, or more than four, or two songs
    put(join(motions, "待机", "idle 1.vmd"), dancer(120));
    put(join(motions, "待机", "idle 2.vmd"), dancer(2400));
    assert.equal(bundleOf(root, "motion", "待机"), null);
    for (let i = 1; i <= 5; i++) put(join(motions, "小动作", `wave ${i}.vmd`), dancer(300, i));
    assert.equal(bundleOf(root, "motion", "小动作"), null);
    put(join(motions, "两首歌", "舞.vmd"), dancer(900));
    put(join(motions, "两首歌", "a.wav"), song("a"));
    put(join(motions, "两首歌", "b.wav"), song("b"));
    assert.equal(bundleOf(root, "motion", "两首歌"), null);
    // two motions with names that say nothing and nothing else with them: two motions, not a dance for two
    put(join(motions, "随便", "走路.vmd"), dancer(300, 1));
    put(join(motions, "随便", "跑步.vmd"), dancer(300, 2));
    assert.equal(bundleOf(root, "motion", "随便"), null);
    // a folder of folders of motions is an ordinary folder, even with one motion right in it
    put(join(motions, "合集", "开场.vmd"), dancer(300));
    put(join(motions, "合集", "第二支", "舞.vmd"), dancer(900));
    assert.equal(bundleOf(root, "motion", "合集"), null);
    assert.ok(bundleOf(root, "motion", "合集/第二支"));
    // the kind's own folder never is, nor her idle folder's (her own motions, one by one)
    assert.equal(bundleOf(root, "motion", ""), null);
    put(join(motions, "待机动作", "挥手", "挥手.vmd"), dancer(300));
    assert.equal(bundleOf(root, "motion", "待机动作/挥手"), null);
    assert.equal(couldBeBundle(root, "motion", "待机动作/挥手"), false);
});

test("poses: one pose, or a pose for a few people named 1P / 2P; variants (A / B, L / R, numbers) are a folder of poses", () => {
    const { root, poses } = library();
    put(join(poses, "合影", "合影 1P.vpd"), "Vocaloid Pose Data file\n");
    put(join(poses, "合影", "合影 2P.vpd"), "Vocaloid Pose Data file\n");
    assert.equal(bundleOf(root, "pose", "合影")?.people, 2);
    put(join(poses, "背手看东西", "SFP 09 A - 8M.vmd"), vmd({ bones: ["上半身"] }));
    put(join(poses, "背手看东西", "SFP 09 B - 8M.vmd"), vmd({ bones: ["上半身"] }));
    assert.equal(bundleOf(root, "pose", "背手看东西"), null);
    put(join(poses, "举手", "举手 L.vpd"), "Vocaloid Pose Data file\n");
    put(join(poses, "举手", "举手 R.vpd"), "Vocaloid Pose Data file\n");
    assert.equal(bundleOf(root, "pose", "举手"), null);
    put(join(poses, "站姿", "pose 01.vpd"), "Vocaloid Pose Data file\n");
    put(join(poses, "站姿", "pose 02.vpd"), "Vocaloid Pose Data file\n");
    assert.equal(bundleOf(root, "pose", "站姿"), null);
    put(join(poses, "一个", "坐.vpd"), "Vocaloid Pose Data file\n");
    put(join(poses, "一个", "坐.png"), "png");
    assert.deepEqual(bundleOf(root, "pose", "一个"), { people: 1, faces: 0, camera: false, music: false, sets: 0, thumb: "一个/坐.vpd", marked: false });
});

test("said by hand: 当成普通文件夹 / 当成一个动作 win over what is in it", () => {
    const { root, motions } = library();
    put(join(motions, "来一次", "来一次.vmd"), dancer(900));
    assert.ok(bundleOf(root, "motion", "来一次"));
    assert.ok(markFolder(root, "motion", "来一次", "folder"));
    assert.equal(bundleOf(root, "motion", "来一次"), null);
    assert.ok(couldBeBundle(root, "motion", "来一次"));
    assert.ok(markFolder(root, "motion", "来一次", "bundle"));
    assert.equal(bundleOf(root, "motion", "来一次")?.marked, true);
    // five motions said to be one dance by hand
    for (let i = 1; i <= 5; i++) put(join(motions, "五人", `${i}.vmd`), dancer(300, i));
    assert.equal(bundleOf(root, "motion", "五人"), null);
    markFolder(root, "motion", "五人", "bundle");
    assert.equal(bundleOf(root, "motion", "五人")?.people, 4);
    // a folder of folders can not be one
    put(join(motions, "合集", "a", "舞.vmd"), dancer(900));
    assert.equal(couldBeBundle(root, "motion", "合集"), false);
    // a hidden file of something else is not read as ours
    put(join(motions, "别人", "舞.vmd"), dancer(900));
    put(join(motions, "别人", ".workshop.json"), JSON.stringify({ as: "folder" }));
    assert.ok(bundleOf(root, "motion", "别人"));
    assert.equal(normalizeManifest({ app: "phrolova-workshop", kind: "folder", roles: { "a/b.vmd": { kind: "camera" }, "x.vmd": { kind: "body", person: 9 }, "ok.vmd": { kind: "body", person: 2 } } })?.roles?.["ok.vmd"]?.kind, "body");
    assert.deepEqual(Object.keys(normalizeManifest({ app: "phrolova-workshop", kind: "folder", roles: { "a/b.vmd": { kind: "camera" }, "x.vmd": { kind: "body", person: 9 } } })?.roles ?? {}), []);
});

test("what goes with one dancer's file: the folder's camera and song, her own face files only", () => {
    const { root, motions } = library();
    const dir = join(motions, "双人");
    put(join(dir, "dance_A.vmd"), dancer(1200, 1));
    put(join(dir, "dance_B.vmd"), dancer(1200, 2));
    put(join(dir, "lip_A.vmd"), face());
    put(join(dir, "lip_B.vmd"), face());
    put(join(dir, "camera.vmd"), camera());
    put(join(dir, "song.wav"), song("x"));
    const forB = bundleCompanions(root, "双人/dance_B.vmd");
    assert.deepEqual(
        forB?.map((c) => [c.kind, c.name]),
        [
            ["camera", "camera"],
            ["audio", "song"],
            ["face", "lip_B"]
        ]
    );
    // not a dancer's file of such a folder: paired as before
    assert.equal(bundleCompanions(root, "双人/camera.vmd"), null);
    put(join(motions, "loose.vmd"), dancer(300));
    assert.equal(bundleCompanions(root, "loose.vmd"), null);
    // a camera copied for one dancer (「配镜头」) is hers, and does not make the folder two dances
    put(join(dir, "dance_A 镜头.vmd"), camera());
    assert.equal(bundleOf(root, "motion", "双人")?.people, 2);
    assert.deepEqual(
        bundleCompanions(root, "双人/dance_A.vmd")?.map((c) => [c.kind, c.name]),
        [
            ["camera", "dance_A 镜头"],
            ["audio", "song"],
            ["face", "lip_A"]
        ]
    );
});

test("files of a downloaded dance: what each one is, and first guesses of its role", () => {
    const src = mkdtempSync(join(tmpdir(), "project-"));
    put(join(src, "motion", "琳奈_A.vmd"), dancer(1800, 1));
    put(join(src, "motion", "芬妮_B.vmd"), dancer(1800, 2));
    put(join(src, "motion", "表情_B.vmd"), face());
    put(join(src, "motion", "琳奈_调整骨用.vmd"), adjust());
    put(join(src, "镜头.vmd"), camera());
    put(join(src, "镜头2.vmd"), camera());
    put(join(src, "stage_light.vmd"), stage());
    put(join(src, "Catch Me (off vocal).wav"), song("inst"));
    put(join(src, "Catch Me.wav"), song("vocal"));
    put(join(src, "ReadMe.txt"), "编舞：…");
    put(join(src, "封面.png"), "png");
    put(join(src, "模型.pmx"), "pmx");
    put(join(src, "__MACOSX", "._镜头.vmd"), "x");
    const scan = scanProject(src);
    const by = Object.fromEntries(scan.files.map((f) => [f.rel, f]));
    assert.equal(by["motion/琳奈_A.vmd"]?.what, "body");
    assert.equal(by["motion/琳奈_A.vmd"]?.frames, 1800);
    assert.equal(by["motion/表情_B.vmd"]?.what, "face");
    assert.equal(by["motion/琳奈_调整骨用.vmd"]?.what, "adjust");
    assert.equal(by["stage_light.vmd"]?.what, "stage");
    assert.equal(fileWhat(join(src, "镜头.vmd")), "camera");
    assert.deepEqual(by["motion/琳奈_A.vmd"]?.guess, { kind: "body", person: 1 });
    assert.deepEqual(by["motion/芬妮_B.vmd"]?.guess, { kind: "body", person: 2 });
    assert.deepEqual(by["motion/表情_B.vmd"]?.guess, { kind: "face", person: 2 });
    assert.deepEqual(by["motion/琳奈_调整骨用.vmd"]?.guess, { kind: "skip" });
    assert.deepEqual(by["镜头.vmd"]?.guess, { kind: "camera" });
    assert.deepEqual(by["镜头2.vmd"]?.guess, { kind: "skip" });
    assert.deepEqual(by["stage_light.vmd"]?.guess, { kind: "scene" });
    assert.deepEqual(by["Catch Me.wav"]?.guess, { kind: "music" });
    assert.deepEqual(by["Catch Me (off vocal).wav"]?.guess, { kind: "skip" });
    assert.deepEqual(by["ReadMe.txt"]?.guess, { kind: "note" });
    assert.equal(by["__MACOSX/._镜头.vmd"], undefined);
    assert.deepEqual(scan.left, { ".png": 1, ".pmx": 1 });
    assert.deepEqual(roleFromValue(roleValue({ kind: "face", person: 3 })), { kind: "face", person: 3 });
});

test("导入 MMD 项目 copies the files given a role into a new folder of 动作 (the originals stay), which opens as one dance", async () => {
    const { root, motions } = library();
    const src = mkdtempSync(join(tmpdir(), "project-"));
    put(join(src, "motion", "A.vmd"), dancer(1800, 1));
    put(join(src, "motion", "B.vmd"), dancer(1800, 2));
    put(join(src, "motion", "lip.vmd"), face());
    put(join(src, "cam", "镜头.vmd"), camera());
    put(join(src, "道具 扇子.vmd"), stage());
    put(join(src, "song.wav"), song("x"));
    put(join(src, "不要的.vmd"), dancer(10));
    const before = readdirSync(src, { recursive: true }).sort().join();
    put(join(motions, "舞蹈", "已有的.vmd"), dancer(10));
    const r = await importProject(root, src, {
        name: "Catch Me",
        into: "舞蹈",
        roles: {
            "motion/A.vmd": { kind: "body", person: 2 },
            "motion/B.vmd": { kind: "body", person: 1 },
            "motion/lip.vmd": { kind: "face", person: 2 },
            "cam/镜头.vmd": { kind: "camera" },
            "道具 扇子.vmd": { kind: "prop" },
            "song.wav": { kind: "music" },
            "不要的.vmd": { kind: "skip" },
            "../outside.vmd": { kind: "camera" }
        }
    });
    assert.deepEqual(r, { folder: "舞蹈/Catch Me", copied: 6, models: 0, failed: [] });
    const dir = join(motions, "舞蹈", "Catch Me");
    assert.deepEqual(readdirSync(dir).sort(), [".workshop.json", "A.vmd", "B.vmd", "lip.vmd", "song.wav", "道具 扇子.vmd", "镜头.vmd"].sort());
    assert.equal(readdirSync(src, { recursive: true }).sort().join(), before);
    assert.ok(readFileSync(join(dir, "A.vmd")).equals(dancer(1800, 1)));
    // what each one is comes from the hidden file: B dances first, A's face file goes with A
    assert.deepEqual(bundleOf(root, "motion", "舞蹈/Catch Me"), { people: 2, faces: 1, camera: true, music: true, sets: 1, thumb: null, marked: true });
    const parts = bundleParts(root, "motion", "舞蹈/Catch Me");
    assert.deepEqual(
        parts?.bodies.map((b) => b.name),
        ["B", "A"]
    );
    assert.deepEqual(
        parts?.sets?.map((s) => [s.name, s.kind, s.model]),
        [["道具 扇子", "prop", undefined]]
    );
    assert.deepEqual(
        bundleCompanions(root, "舞蹈/Catch Me/A.vmd")?.map((c) => [c.kind, c.name]),
        [
            ["camera", "镜头"],
            ["audio", "song"],
            ["face", "lip"]
        ]
    );
    // a second import with the same name gets a name of its own
    assert.equal((await importProject(root, src, { name: "Catch Me", into: "舞蹈", roles: { "motion/A.vmd": { kind: "body", person: 1 } } })).folder, "舞蹈/Catch Me 2");
});

test("新建文件夹 and moving files (with what goes with them) and folders into another", () => {
    const { root, motions } = library();
    assert.equal(makeFolder(root, "motion", "", "我的舞"), "我的舞");
    assert.deepEqual(makeFolder(root, "motion", "", "我的舞"), { error: "「我的舞」已经有了" });
    assert.deepEqual(makeFolder(root, "motion", "", "  "), { error: "名字不能为空" });
    assert.equal(makeFolder(root, "motion", "我的舞", "慢的"), "我的舞/慢的");
    assert.deepEqual(makeFolder(root, "combo", "", "x"), { error: "这一页没有文件夹" });

    put(join(motions, "来一次.vmd"), dancer(300));
    put(join(motions, "来一次.png"), "png");
    put(join(motions, "来一次 镜头.vmd"), camera());
    put(join(motions, "来一次 音乐.wav"), song("x"));
    put(join(motions, "来一次 调整.json"), "{}");
    put(join(motions, "别的.vmd"), dancer(300));
    assert.deepEqual(moveInto(root, "motion", "来一次.vmd", "我的舞", false), { moved: "我的舞/来一次.vmd" });
    assert.deepEqual(readdirSync(join(motions, "我的舞")).sort(), ["来一次 镜头.vmd", "来一次 调整.json", "来一次 音乐.wav", "来一次.png", "来一次.vmd", "慢的"].sort());
    assert.ok(existsSync(join(motions, "别的.vmd")));
    // nothing is replaced
    put(join(motions, "我的舞", "慢的", "别的.vmd"), dancer(10));
    assert.deepEqual(moveInto(root, "motion", "别的.vmd", "我的舞/慢的", false), { error: "那里已经有「别的.vmd」了" });
    assert.ok(readFileSync(join(motions, "我的舞", "慢的", "别的.vmd")).equals(dancer(10)));
    // a folder into another, not into itself; back to the top
    assert.deepEqual(moveInto(root, "motion", "我的舞", "我的舞/慢的", true), { error: "不能挪进它自己里面" });
    assert.deepEqual(moveInto(root, "motion", "我的舞/慢的", "", true), { moved: "慢的" });
    assert.deepEqual(moveInto(root, "motion", "慢的", "", true), { error: "已经在这个文件夹里了" });
    assert.deepEqual(moveInto(root, "motion", "../x.vmd", "", false), { error: "找不到了" });
});

test("about as long: within three seconds, or 15% of the longest", () => {
    assert.ok(sameLength([1200, 1190]));
    assert.ok(sameLength([100, 180]));
    assert.ok(!sameLength([120, 2400]));
    assert.ok(sameLength([5000, 4300]));
    assert.ok(!sameLength([5000, 4000]));
});
