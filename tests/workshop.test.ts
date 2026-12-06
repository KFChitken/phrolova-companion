// The workshop's plain data: bone labels and handles, expression shortcuts, hand shapes, the pose between two
// keyframes, and the library folder's guards (nothing may be read or written outside ~/Documents/弗洛洛工坊).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { boneLabel, findBoneName, handleNames, isMainBone, sideOf } from "../src/shared/bones.ts";
import { FACE_PRESETS, resolvePreset } from "../src/shared/faces.ts";
import { curlAngles, fingerBones } from "../src/shared/hands.ts";
import { poseAt, slerp, type TimelineData } from "../src/shared/timeline.ts";
import { folderTrail, sortLibrary } from "../src/shared/workshop.ts";
import { besideFile, ensureLibrary, libraryEntry, libraryFile, libraryFolder, listFolder, listKind, newFileName, readSidecar, shotName, thumbBeside } from "../src/main/workshopFiles.ts";

test("bones get Chinese labels, sides and fingers included", () => {
    assert.equal(boneLabel("左ひじ"), "左手肘");
    assert.equal(boneLabel("上半身2"), "上身 2");
    assert.equal(boneLabel("右人指２"), "右食指 2");
    assert.equal(boneLabel("左親指０"), "左拇指 1");
    assert.equal(boneLabel("右足ＩＫ"), "右脚");
    assert.equal(boneLabel("左DressA_Belt_6_1"), "左DressA_Belt_6_1");
    assert.equal(boneLabel("髪飾り"), "髪飾り");
    assert.equal(sideOf("右腕捩"), "右");
    assert.equal(sideOf("首"), "");
    assert.ok(isMainBone("左ひざ") && isMainBone("センター") && !isMainBone("左人指１"));
});

test("handles are found by the standard names, ignoring full / half width", () => {
    const names = ["センター", "首", "頭", "両目", "左腕", "左ひじ", "左手首", "左中指1", "右腕", "右ひじ", "左足IK", "左足", "左ひざ", "左足首"];
    const h = handleNames(names);
    assert.deepEqual(h.hands.左, { arm: "左腕", elbow: "左ひじ", wrist: "左手首", tip: "左中指1" });
    assert.equal(h.hands.右, null, "no wrist, no hand handle");
    assert.deepEqual(h.feet.左, { ik: "左足IK", toeIk: null, leg: "左足", knee: "左ひざ", ankle: "左足首" });
    assert.equal(h.feet.右, null);
    assert.equal(findBoneName(names, "左足ＩＫ"), "左足IK");
});

test("expression shortcuts use the model's names and list what it lacks", () => {
    const smile = FACE_PRESETS.find((p) => p.id === "smile")!;
    // Fenny-like: one 口角上げ for both sides, no 笑い
    const fenny = resolvePreset(smile, ["にこり", "口角上げ", "まばたき"]);
    assert.deepEqual(fenny.set, { にこり: 0.7, 口角上げ: 0.45 });
    assert.deepEqual(fenny.missing, ["笑い"]);
    // Phrolova-like: left and right
    const phrolova = resolvePreset(smile, ["にこり", "笑い", "口角上げ左", "口角上げ右"]);
    assert.deepEqual(Object.keys(phrolova.set).sort(), ["にこり", "口角上げ右", "口角上げ左", "笑い"].sort());
    assert.deepEqual(phrolova.missing, []);
    // the test model's 惊 counts as surprised; half-width names match
    const surprised = resolvePreset(FACE_PRESETS.find((p) => p.id === "surprised")!, ["惊", "あ"]);
    assert.equal(surprised.set["惊"], 0.8);
    assert.deepEqual(surprised.missing, ["上"]);
    assert.equal(resolvePreset(FACE_PRESETS.find((p) => p.id === "half")!, ["まばたき"]).set["まばたき"], 0.45);
});

test("hand shapes: finger bones in order, angles per joint", () => {
    const names = ["左人指１", "左人指２", "左人指３", "左親指１", "左親指２", "右中指1", "右中指2", "右中指3"];
    assert.deepEqual(fingerBones(names, "左", "人指"), ["左人指１", "左人指２", "左人指３"]);
    assert.deepEqual(fingerBones(names, "左", "親指"), ["左親指１", "左親指２"]);
    assert.deepEqual(fingerBones(names, "右", "中指"), ["右中指1", "右中指2", "右中指3"]);
    assert.deepEqual(curlAngles("人指", 1, 3), [70, 95, 70]);
    assert.deepEqual(curlAngles("親指", 1, 2), [35, 45]);
    assert.deepEqual(curlAngles("中指", 2, 3), [70, 95, 70], "curl is capped at 1");
});

test("the pose between two keyframes follows the transition", () => {
    const turned = Math.SQRT1_2;
    const t: TimelineData = {
        loop: false,
        speed: 1,
        keys: [
            { frame: 0, ease: "linear", pose: { bones: { センター: { r: [0, 0, 0, 1], t: [0, 0, 0] } }, morphs: { あ: 0 } } },
            { frame: 30, ease: "linear", pose: { bones: { 頭: { r: [0, turned, 0, turned] }, センター: { r: [0, 0, 0, 1], t: [0, -2, 0] } }, morphs: { あ: 1 } } }
        ]
    };
    const mid = poseAt(t, 15);
    // 90° about Y at the end, so 45° half way; the centre half way down; the mouth half open
    const h = mid.bones["頭"]!.r;
    assert.ok(Math.abs(h[1] - Math.sin(Math.PI / 8)) < 1e-3, `head ${h}`);
    assert.ok(Math.abs(mid.bones["センター"]!.t![1] + 1) < 1e-2);
    assert.ok(Math.abs(mid.morphs["あ"]! - 0.5) < 1e-9);
    // before the first and after the last keyframe: those poses
    assert.equal(poseAt(t, -5).morphs["あ"], undefined);
    assert.equal(poseAt(t, 99).morphs["あ"], 1);
    // a smooth transition is slower at the start than a linear one
    const smooth = { ...t, keys: [t.keys[0]!, { ...t.keys[1]!, ease: "smooth" as const }] };
    assert.ok(poseAt(smooth, 6).morphs["あ"]! === poseAt(t, 6).morphs["あ"], "expressions blend evenly");
    assert.ok(poseAt(smooth, 6).bones["センター"]!.t![1] > poseAt(t, 6).bones["センター"]!.t![1]);
    // looping: after the last keyframe it goes back toward the first
    const loop = { ...t, loop: true };
    assert.ok(poseAt(loop, 45).morphs["あ"]! < 1 && poseAt(loop, 45).morphs["あ"]! > 0);
    assert.ok(Math.abs(poseAt(loop, 75).morphs["あ"]! - poseAt(loop, 15).morphs["あ"]!) < 1e-9, "wraps around");
});

test("slerp takes the short way round", () => {
    const q = slerp([0, 0, 0, 1], [0, 0, 0, -1], 0.5);
    assert.ok(Math.abs(Math.abs(q[3]) - 1) < 1e-9);
});

test("library files stay inside their folder", () => {
    const root = mkdtempSync(join(tmpdir(), "workshop-"));
    ensureLibrary(root);
    assert.equal(libraryFile(root, "pose", "站姿"), join(root, "姿势", "站姿.vpd"));
    assert.equal(libraryFile(root, "motion", "挥手", ".json"), join(root, "动作", "挥手.json"));
    for (const bad of ["../config", "..", "a/b", "a\\b", ".hidden", "", "x\u0000y"]) {
        assert.equal(libraryFile(root, "pose", bad), null, `refuses ${JSON.stringify(bad)}`);
    }
    // typed names are cleaned; taken names get a number unless overwriting
    assert.equal(newFileName(root, "pose", "../../etc/passwd", false), "etc passwd");
    assert.equal(newFileName(root, "pose", " . .. ", false), "未命名");
    writeFileSync(libraryFile(root, "pose", "站姿")!, "x");
    assert.equal(newFileName(root, "pose", "站姿", false), "站姿 2");
    assert.equal(newFileName(root, "pose", "站姿", true), "站姿");
    // listing: only that kind's files, newest first, hidden files left out
    writeFileSync(libraryFile(root, "pose", "坐姿")!, "x");
    writeFileSync(join(root, "姿势", ".DS_Store"), "x");
    writeFileSync(join(root, "姿势", "站姿.json"), "{}");
    mkdirSync(join(root, "姿势", "folder.vpd"));
    utimesSync(libraryFile(root, "pose", "站姿")!, new Date(2020, 1, 1), new Date(2020, 1, 1));
    assert.deepEqual(sortLibrary(listKind(root, "pose")).map((f) => f.name), ["坐姿", "站姿"]);
    assert.match(shotName(new Date(2026, 11, 6, 9, 5, 3)), /^截图 2026-12-06 09\.05\.03$/);
});

test("downloads dropped into 姿势 / 动作 as folders show up, and stay inside the library", () => {
    const root = mkdtempSync(join(tmpdir(), "workshop-"));
    ensureLibrary(root);
    const pose = (...p: string[]): string => join(root, "姿势", ...p);
    mkdirSync(pose("撮影ポーズ", "vmd版"), { recursive: true });
    mkdirSync(pose("__MACOSX", "撮影ポーズ"), { recursive: true });
    mkdirSync(pose(".hidden"), { recursive: true });
    mkdirSync(pose("a", "b", "c", "d", "e", "f", "g", "h", "i"), { recursive: true });
    for (const f of ["站姿.vpd", "撮影ポーズ/02.vpd", "撮影ポーズ/10.vpd", "撮影ポーズ/readme.txt", "撮影ポーズ/vmd版/01.vmd", "__MACOSX/撮影ポーズ/._02.vpd", ".hidden/x.vpd", "a/b/c/deep.vpd", "a/b/c/d/e/f/g/h/i/too-deep.vpd"]) {
        writeFileSync(pose(...f.split("/")), "x");
    }
    utimesSync(pose("站姿.vpd"), new Date(2020, 1, 1), new Date(2020, 1, 1));
    const listed = sortLibrary(listKind(root, "pose"));
    assert.deepEqual(
        listed.map((f) => f.rel).sort(),
        ["a/b/c/deep.vpd", "站姿.vpd", "撮影ポーズ/02.vpd", "撮影ポーズ/10.vpd", "撮影ポーズ/vmd版/01.vmd"].sort(),
        "hidden files, __MACOSX and anything too deep are left out"
    );
    assert.equal(listed[0]!.rel, "站姿.vpd", "loose files come first");
    const rels = listed.map((f) => f.rel);
    assert.ok(rels.indexOf("撮影ポーズ/02.vpd") + 1 === rels.indexOf("撮影ポーズ/10.vpd"), "a folder's files stay together, numbers in number order");
    assert.equal(listed.find((f) => f.rel.endsWith("01.vmd"))!.folder, "撮影ポーズ/vmd版");
    assert.equal(listed.find((f) => f.rel.endsWith("01.vmd"))!.name, "01");
    // motions: .vmd only
    mkdirSync(join(root, "动作", "WAVEFILE"));
    writeFileSync(join(root, "动作", "WAVEFILE", "dance.vmd"), "x");
    writeFileSync(join(root, "动作", "WAVEFILE", "pose.vpd"), "x");
    assert.deepEqual(listKind(root, "motion").map((f) => f.rel), ["WAVEFILE/dance.vmd"]);
    // presets and screenshots: only right in their folder
    mkdirSync(join(root, "预设", "sub"));
    writeFileSync(join(root, "预设", "sub", "p.json"), "{}");
    assert.deepEqual(listKind(root, "preset"), []);

    assert.equal(libraryEntry(root, "pose", "撮影ポーズ/vmd版/01.vmd"), pose("撮影ポーズ", "vmd版", "01.vmd"));
    assert.equal(libraryEntry(root, "motion", "WAVEFILE/dance.vmd"), join(root, "动作", "WAVEFILE", "dance.vmd"));
    assert.equal(libraryEntry(root, "preset", "a.json"), join(root, "预设", "a.json"));
    for (const bad of ["../config.json", "撮影ポーズ/../../x.vpd", "/etc/x.vpd", "a//b.vpd", ".hidden/x.vpd", "a\\b.vpd", "x.json", "x", "", "a/b/c/d/e/f/g/h/i/too-deep.vpd", "x\u0000.vpd"]) {
        assert.equal(libraryEntry(root, "pose", bad), null, `refuses ${JSON.stringify(bad)}`);
    }
    assert.equal(libraryEntry(root, "motion", "x.vpd"), null, "a motion is a .vmd");
    assert.equal(libraryEntry(root, "preset", "sub/p.json"), null, "presets are not looked for in folders");
    assert.equal(besideFile(pose("撮影ポーズ", "02.vpd"), ".png"), pose("撮影ポーズ", "02.png"));
    assert.equal(besideFile(pose("a.b", "x.VMD"), ".json"), pose("a.b", "x.json"));
});

test("a big pack is browsed one folder at a time, with pictures beside its poses", () => {
    const root = mkdtempSync(join(tmpdir(), "workshop-"));
    ensureLibrary(root);
    const pose = (...p: string[]): string => join(root, "姿势", ...p);
    // 合集/站 holds 30 poses with a pack's .jpg beside each; 合集/坐/椅子 is a folder in a folder; 合集/空 has none
    mkdirSync(pose("合集", "站"), { recursive: true });
    mkdirSync(pose("合集", "坐", "椅子"), { recursive: true });
    mkdirSync(pose("合集", "空"), { recursive: true });
    mkdirSync(pose("__MACOSX"), { recursive: true });
    for (let i = 1; i <= 30; i++) {
        writeFileSync(pose("合集", "站", `Stand ${i}.vmd`), "x");
        writeFileSync(pose("合集", "站", `Stand ${i}.jpg`), "x");
    }
    writeFileSync(pose("合集", "站", "no picture.vmd"), "x");
    writeFileSync(pose("合集", "坐", "椅子", "a.vmd"), "x");
    writeFileSync(pose("合集", "坐", "b.vpd"), "x");
    writeFileSync(pose("合集", "readme.txt"), "x");
    writeFileSync(pose("__MACOSX", "x.vpd"), "x");
    writeFileSync(pose("我的.vpd"), "x");
    writeFileSync(pose("我的.png"), "x");

    const top = listFolder(root, "pose", "");
    assert.equal(top.folder, "");
    assert.deepEqual(top.folders, [{ name: "合集", path: "合集", count: 33 }], "folders with how many poses are in them (all the way down), __MACOSX left out");
    assert.deepEqual(top.files.map((f) => [f.rel, f.hasThumb]), [["我的.vpd", true]]);

    const pack = listFolder(root, "pose", "合集");
    assert.deepEqual(pack.folders.map((f) => [f.name, f.count]), [["站", 31], ["坐", 2]], "empty folders are left out, the rest in name order (pinyin: zhan, zuo)");
    assert.deepEqual(pack.files, [], "readme.txt is not a pose");

    const stand = listFolder(root, "pose", "合集/站");
    assert.equal(stand.files.length, 31);
    assert.deepEqual(stand.files.slice(0, 3).map((f) => f.name), ["no picture", "Stand 1", "Stand 2"].sort((a, b) => a.localeCompare(b, "zh", { numeric: true })));
    assert.equal(stand.files.find((f) => f.name === "Stand 10")!.rel, "合集/站/Stand 10.vmd");
    assert.equal(stand.files.find((f) => f.name === "Stand 10")!.hasThumb, true, "a pack's .jpg of the same name is its picture");
    assert.equal(stand.files.find((f) => f.name === "no picture")!.hasThumb, false);
    assert.equal(thumbBeside(pose("合集", "站", "Stand 3.vmd")), pose("合集", "站", "Stand 3.jpg"));
    assert.equal(thumbBeside(pose("我的.vpd")), pose("我的.png"));
    assert.equal(thumbBeside(pose("合集", "站", "no picture.vmd")), null);

    // a folder that is gone, or a path that could reach outside: the top instead
    for (const bad of ["没有这个", "../动作", "合集/../..", "/etc", ".hidden", "__MACOSX", "合集//站"]) {
        assert.equal(listFolder(root, "pose", bad).folder, "", `falls back from ${JSON.stringify(bad)}`);
    }
    assert.equal(libraryFolder(root, "pose", "合集/站"), pose("合集", "站"));
    assert.equal(libraryFolder(root, "pose", "a/b/c/d/e/f/g/h/i"), null, "deeper than the library looks");
    assert.equal(libraryFolder(root, "preset", "sub"), null, "presets have no folders");
    assert.equal(listFolder(root, "preset", "sub").folder, "");
    assert.deepEqual(folderTrail("合集/坐/椅子"), [
        { name: "合集", path: "合集" },
        { name: "坐", path: "合集/坐" },
        { name: "椅子", path: "合集/坐/椅子" }
    ]);
    assert.deepEqual(folderTrail(""), []);
});

test("only the workshop's own .json counts as a sidecar, and an older one is marked stale", () => {
    const root = mkdtempSync(join(tmpdir(), "workshop-"));
    ensureLibrary(root);
    const vpd = libraryFile(root, "pose", "a")!;
    writeFileSync(vpd, "x");
    assert.equal(readSidecar(vpd, "pose"), null);
    writeFileSync(libraryFile(root, "pose", "a", ".json")!, JSON.stringify({ app: "something-else", kind: "pose" }));
    assert.equal(readSidecar(vpd, "pose"), null);
    writeFileSync(libraryFile(root, "pose", "a", ".json")!, JSON.stringify({ app: "phrolova-workshop", version: 1, kind: "pose", pose: {} }));
    assert.equal(readSidecar(vpd, "pose")?.["stale"], undefined);
    assert.equal(readSidecar(vpd, "motion"), null, "a pose sidecar is not a motion's");
    utimesSync(libraryFile(root, "pose", "a", ".json")!, new Date(2020, 1, 1), new Date(2020, 1, 1));
    assert.equal(readSidecar(vpd, "pose")?.["stale"], true);
});
