// A dance for several people and the 组合 tab: which dancer's file goes to whom (by A / B, 1P / 2P, 左 / 右, a
// number, or name order), which folders offer 「一键分给大家」, and a combo's file: cleaned when read, pointing at
// dances inside the library by their path there (the library may move) and at files elsewhere by their whole path,
// and its people's own files kept beside it.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { comboFileName, type ComboFile, mapLinks, normalizeCombo } from "../src/shared/combo.ts";
import { guessParts, matchFaces } from "../src/shared/dancers.ts";
import { comboFolder, fileOfSpot, LINK_EXTS, readCombo, readOwnFile, spotOf, writeCombo } from "../src/main/workshopCombo.ts";
import { ensureLibrary, folderParts, PARTS_MAX_FILES } from "../src/main/workshopFiles.ts";

const order = (names: string[]): string => {
    const g = guessParts(names);
    return `${g.scheme}:${g.order.map((i) => names[i]).join(",")}`;
};

test("each dancer's file goes to someone by what its name says", () => {
    assert.equal(order(["dance_B", "dance_A"]), "letter:dance_A,dance_B");
    assert.equal(order(["モーションＢ", "モーションＡ", "モーションＣ"]), "letter:モーションＡ,モーションＢ,モーションＣ");
    assert.equal(order(["2P_motion", "1P_motion"]), "player:1P_motion,2P_motion");
    assert.equal(order(["dance P2", "dance P1"]), "player:dance P1,dance P2");
    assert.equal(order(["右", "左"]), "side:左,右");
    assert.equal(order(["dance_R", "dance_C", "dance_L"]), "side:dance_L,dance_C,dance_R");
    assert.equal(order(["dance3", "dance1", "dance2"]), "number:dance1,dance2,dance3");
    assert.equal(order(["②", "①"]), "number:①,②");
    // the same number in every name (a version) says nothing: name order
    assert.equal(order(["wavefile_v2_luka", "wavefile_v2_miku"]), "order:wavefile_v2_luka,wavefile_v2_miku");
    // 1P / 2P wins over a letter or a number that is there too
    assert.equal(order(["B_2P", "A_1P"]), "player:A_1P,B_2P");
    // a word with a letter in it is not a letter on its own
    assert.equal(order(["camera", "dance"]), "order:camera,dance");
    // both 左 and 右 in one name (左右反転) says nothing about where she stands
    assert.equal(order(["左右反転", "通常"]).split(":")[0], "order");
});

test("a dancer's face file goes with her motion by the same mark", () => {
    assert.deepEqual(matchFaces("letter", ["dance_A", "dance_B"], ["lip_B", "lip_A", "lip"]), [1, 0, -1]);
    assert.deepEqual(matchFaces("order", ["x", "y"], ["lip"]), [-1]);
});

/** A .vmd with this many bone, expression and camera keyframes (only the counts matter here) */
function vmdBytes(bones: number, morphs: number, cameras: number): Buffer {
    const count = (n: number): Buffer => {
        const b = Buffer.alloc(4);
        b.writeUInt32LE(n);
        return b;
    };
    const head = Buffer.alloc(50);
    head.write("Vocaloid Motion Data 0002", "latin1");
    return Buffer.concat([head, count(bones), Buffer.alloc(bones * 111), count(morphs), Buffer.alloc(morphs * 23), count(cameras), Buffer.alloc(cameras * 61), count(0), count(0)]);
}

test("a folder of one dance for several people lists each dancer's file, the face files and whether it is a set", () => {
    const root = mkdtempSync(join(tmpdir(), "lib-"));
    ensureLibrary(root);
    const dir = join(root, "动作", "双人舞");
    mkdirSync(dir);
    writeFileSync(join(dir, "dance_A.vmd"), vmdBytes(5, 0, 0));
    writeFileSync(join(dir, "dance_B.vmd"), vmdBytes(5, 1, 0));
    writeFileSync(join(dir, "lip_A.vmd"), vmdBytes(0, 3, 0));
    writeFileSync(join(dir, "camera.vmd"), vmdBytes(0, 0, 4));
    writeFileSync(join(dir, "readme.txt"), "x");
    const p = folderParts(root, "motion", "双人舞");
    assert.deepEqual(p?.bodies.map((b) => b.file), ["双人舞/dance_A.vmd", "双人舞/dance_B.vmd"]);
    assert.deepEqual(p?.faces.map((b) => b.name), ["lip_A"]);
    assert.equal(p?.set, true);
    // the kind's own folder (the user's own files) and a folder outside are not offered
    assert.equal(folderParts(root, "motion", ""), null);
    assert.equal(folderParts(root, "motion", "../姿势"), null);
    // her idle dances are hers one after another, not one dance for several people
    const idle = join(root, "动作", "待机动作", "跳舞");
    mkdirSync(idle, { recursive: true });
    writeFileSync(join(idle, "a.vmd"), vmdBytes(5, 0, 0));
    writeFileSync(join(idle, "b.vmd"), vmdBytes(5, 0, 0));
    assert.equal(folderParts(root, "motion", "待机动作/跳舞"), null);
    // poses: .vpd files count as dancers
    const poses = join(root, "姿势", "双人");
    mkdirSync(poses);
    writeFileSync(join(poses, "左.vpd"), "Vocaloid Pose Data file");
    writeFileSync(join(poses, "右.vpd"), "Vocaloid Pose Data file");
    assert.deepEqual(folderParts(root, "pose", "双人")?.bodies.map((b) => b.name), ["右", "左"]);
    assert.equal(folderParts(root, "pose", "双人")?.set, false);
    // a collection is not one dance
    const many = join(root, "动作", "合集");
    mkdirSync(many);
    for (let i = 0; i <= PARTS_MAX_FILES; i++) writeFileSync(join(many, `m${i}.vmd`), vmdBytes(1, 0, 0));
    assert.equal(folderParts(root, "motion", "合集"), null);
});

const combo = (over: Partial<ComboFile> = {}): ComboFile => ({
    app: "phrolova-workshop",
    version: 1,
    kind: "combo",
    people: [
        {
            model: "/m/a.pmx",
            place: { x: -4, z: 0, yaw: 0 },
            hidden: false,
            gaze: "other",
            pose: "1 弗洛洛 姿势.vpd",
            keys: null,
            motionName: null,
            dance: { name: "dance_A", at: { ref: "c1" } },
            faces: [{ name: "lip_A", at: { ref: "c2" } }]
        },
        { model: "/m/b.pmx", place: { x: 4, z: 0, yaw: 0 }, hidden: true, gaze: "fixed", pose: null, keys: "2 芬妮 关键帧.vmd", motionName: "走", dance: null, faces: [] }
    ],
    selected: 1,
    stage: { camera: { name: "camera", at: { ref: "c3" } }, follow: false, music: { name: "song", at: { ref: "c4" } }, musicOn: true, offset: -6 },
    ...over
});

test("a combo is cleaned when read", () => {
    const c = combo();
    assert.deepEqual(normalizeCombo(JSON.parse(JSON.stringify(c))), c);
    assert.equal(normalizeCombo({ ...c, app: "other" }), null);
    assert.equal(normalizeCombo({ ...c, people: [] }), null);
    const odd = normalizeCombo({
        ...c,
        selected: 9,
        people: [{ ...c.people[0], pose: "../x.vpd", keys: "a/b.vmd", gaze: "everywhere", place: { x: "1" } }, { model: 3 }],
        stage: { camera: { name: "镜头", own: true }, offset: 1e9 }
    });
    assert.equal(odd?.people.length, 1);
    assert.equal(odd?.people[0]!.pose, null, "no paths into other folders");
    assert.equal(odd?.people[0]!.keys, null);
    assert.equal(odd?.people[0]!.gaze, "fixed");
    assert.deepEqual(odd?.people[0]!.place, { x: 0, z: 0, yaw: 0 });
    assert.equal(odd?.selected, 0);
    assert.deepEqual(odd?.stage, { camera: { name: "镜头", own: true }, follow: true, music: null, musicOn: true, offset: 18000 });
    assert.equal(comboFileName("1 弗洛洛 姿势.vpd", [".vpd"]), "1 弗洛洛 姿势.vpd");
    assert.equal(comboFileName(".hidden.vpd", [".vpd"]), null);
    assert.equal(comboFileName("x.vmd", [".vpd"]), null);
});

test("what a combo points at is moved, and what is gone is left out", () => {
    const c = combo();
    const roles: string[] = [];
    const moved = mapLinks(c, (link, role) => {
        roles.push(role);
        return link.name === "lip_A" ? null : { name: link.name, at: { path: `/x/${link.name}` } };
    });
    assert.deepEqual(roles, ["dance", "face", "camera", "music"]);
    assert.deepEqual(moved.people[0]!.dance, { name: "dance_A", at: { path: "/x/dance_A" } });
    assert.deepEqual(moved.people[0]!.faces, []);
    // no dance: no face files either
    const noDance = mapLinks(c, (link) => (link.name === "dance_A" ? null : link));
    assert.equal(noDance.people[0]!.dance, null);
    assert.deepEqual(noDance.people[0]!.faces, []);
    // a camera from a dance's own track is kept as it is
    const own = mapLinks(combo({ stage: { ...c.stage, camera: { name: "镜头", own: true } } }), () => null);
    assert.deepEqual(own.stage.camera, { name: "镜头", own: true });
    assert.equal(own.stage.music, null);
});

test("a combo points into the library by path from there, elsewhere by whole path, and only at files of the right kind", () => {
    const root = mkdtempSync(join(tmpdir(), "lib-"));
    ensureLibrary(root);
    mkdirSync(join(root, "动作", "双人舞"));
    const dance = join(root, "动作", "双人舞", "dance_A.vmd");
    const song = join(root, "动作", "双人舞", "song.wav");
    writeFileSync(dance, vmdBytes(1, 0, 0));
    writeFileSync(song, "x");
    const away = mkdtempSync(join(tmpdir(), "away-"));
    const far = join(away, "far.vmd");
    writeFileSync(far, vmdBytes(1, 0, 0));
    assert.deepEqual(spotOf(root, dance), { library: "motion", file: "双人舞/dance_A.vmd" });
    assert.deepEqual(spotOf(root, far), { path: far });
    assert.equal(fileOfSpot(root, { library: "motion", file: "双人舞/dance_A.vmd" }, LINK_EXTS.dance), dance);
    assert.equal(fileOfSpot(root, { library: "motion", file: "双人舞/song.wav" }, LINK_EXTS.music), song);
    assert.equal(fileOfSpot(root, { path: far }, LINK_EXTS.dance), far);
    assert.equal(fileOfSpot(root, { library: "motion", file: "双人舞/song.wav" }, LINK_EXTS.dance), null, "not the kind of file");
    assert.equal(fileOfSpot(root, { library: "motion", file: "../姿势/x.vmd" }, LINK_EXTS.dance), null, "not outside its folder");
    assert.equal(fileOfSpot(root, { path: "relative/far.vmd" }, LINK_EXTS.dance), null);
    assert.equal(fileOfSpot(root, { library: "motion", file: "双人舞/gone.vmd" }, LINK_EXTS.dance), null);
    assert.equal(fileOfSpot(root, { ref: "c1" }, LINK_EXTS.dance), null);
});

test("a combo is written with its people's own files beside it, and read back", () => {
    const root = mkdtempSync(join(tmpdir(), "lib-"));
    ensureLibrary(root);
    const c = mapLinks(combo(), (link) => ({ name: link.name, at: { library: "motion", file: `双人舞/${link.name}.vmd` } }));
    writeCombo(
        root,
        "双人",
        c,
        [
            { name: "1 弗洛洛 姿势.vpd", data: new Uint8Array([1, 2]), sidecar: { app: "phrolova-workshop", kind: "pose" } },
            { name: "../escape.vmd", data: new Uint8Array([3]), sidecar: null }
        ],
        new Uint8Array([9])
    );
    const dir = comboFolder(root, "双人")!;
    assert.ok(existsSync(join(root, "组合", "双人.json")) && existsSync(join(root, "组合", "双人.png")));
    assert.ok(existsSync(join(dir, "1 弗洛洛 姿势.vpd")) && existsSync(join(dir, "1 弗洛洛 姿势.json")));
    assert.ok(!existsSync(join(root, "组合", "escape.vmd")), "a person's file stays in the combo's folder");
    const r = readCombo(root, "双人.json");
    assert.equal(r?.name, "双人");
    // the second person's keyframes were not written: she is saved without them
    assert.equal(r?.combo.people[1]!.keys, null);
    assert.deepEqual(r?.combo.people[0]!.dance, { name: "dance_A", at: { library: "motion", file: "双人舞/dance_A.vmd" } });
    const pose = readOwnFile(r!.dir, r!.combo.people[0]!.pose, "pose");
    assert.deepEqual([...pose!.data], [1, 2]);
    assert.equal(pose!.sidecar?.["kind"], "pose");
    assert.equal(readOwnFile(r!.dir, "../双人.json", "pose"), null);
    assert.equal(readCombo(root, "../动作/x.json"), null);
    assert.equal(readCombo(root, "gone.json"), null);
    writeFileSync(join(root, "组合", "broken.json"), "{");
    assert.equal(readCombo(root, "broken.json"), null);
    assert.equal(JSON.parse(readFileSync(join(root, "组合", "双人.json"), "utf8")).kind, "combo");
});
