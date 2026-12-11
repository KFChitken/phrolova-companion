// 场景道具: stages and props for the workshop's stage. What is kept of them (and refused), which are held, which model
// a dance's stage motion goes on, what a model points at, MMD's .x accessories, copying a model in with its textures,
// the 场景道具 page's listing, moving one between 场景 and 道具, and 「导入 MMD 项目」 bringing a dance's stage along.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { normalizeManifest } from "../src/shared/bundle.ts";
import { modelBoneNames, modelBounds, modelTextureNames } from "../src/shared/modelRefs.ts";
import {
    boneFit,
    heldBySize,
    holdBoneName,
    matchSetMotions,
    movesNoBody,
    newSetMember,
    normalizeSetMember,
    normalizeSets,
    setFileName,
    setKindOf,
    textureRefs
} from "../src/shared/sets.ts";
import { normalizeWorkshop } from "../src/shared/workshop.ts";
import { parseX } from "../src/shared/xfile.ts";
import { bundleParts, importProject, scanProject, stageMotionBones } from "../src/main/workshopBundle.ts";
import { ensureLibrary, listFolder } from "../src/main/workshopFiles.ts";
import { copySetIn, findSetsFor, moveSetKind, setFolderOf, setThumbFile } from "../src/main/workshopSets.ts";
// @ts-expect-error plain JavaScript test helpers
import { makeCharacterLike, makeStageMotion, makeTestFan, makeTestMic, makeTestStage, makeTestStand } from "../scripts/make-test-sets.mjs";

function library(): { root: string; sets: string } {
    const root = mkdtempSync(join(tmpdir(), "sets-"));
    ensureLibrary(root);
    return { root, sets: join(root, "场景道具") };
}

/** A download: a stage in its own folder (with its texture and light motion), a microphone, a fan */
function download(): { dir: string; stage: string; mic: string; fan: string; stand: string } {
    const dir = mkdtempSync(join(tmpdir(), "download-"));
    const stage = makeTestStage(join(dir, "某舞台"));
    makeStageMotion(join(dir, "某舞台", "灯光.vmd"));
    const mic = join(dir, "话筒", "话筒.pmx");
    makeTestMic(mic);
    const fan = join(dir, "扇子", "扇子.x");
    makeTestFan(fan);
    const stand = join(dir, "话筒架", "话筒架.pmx");
    makeTestStand(stand);
    return { dir, stage, mic, fan, stand };
}

test("what is kept of a stage or prop: a file of 场景道具, its place, who holds it", () => {
    assert.equal(setFileName("场景/某舞台/舞台.pmx"), "场景/某舞台/舞台.pmx");
    for (const bad of ["../x.pmx", "场景/../x.pmx", "/abs.pmx", "场景\\x.pmx", "场景/.hidden/x.pmx", "x.vmd", "", 3]) assert.equal(setFileName(bad), null, String(bad));
    assert.equal(setKindOf("场景/a/b.pmx"), "scene");
    assert.equal(setKindOf("道具/a.x"), "prop");
    assert.equal(setKindOf("other/Stage_A.pmx"), "scene");
    assert.equal(setKindOf("other/mic.pmx"), "prop");
    const m = normalizeSetMember({ file: "道具/话筒/话筒.pmx", kind: "prop", pos: [1, 2, 1e9], rot: [0, 0, 0, 2], scale: 500, hold: { actor: 1, bone: "left" }, hidden: true });
    assert.deepEqual(m, { file: "道具/话筒/话筒.pmx", kind: "prop", pos: [1, 2, 5000], rot: [0, 0, 0, 1], scale: 100, hold: { actor: 1, bone: "left" }, hidden: true });
    assert.equal(normalizeSetMember({ file: "道具/a.pmx", hold: { actor: 9, bone: "left" } })?.hold, null);
    assert.equal(normalizeSetMember({ file: "道具/a.pmx", hold: { actor: 0, bone: "foot" } })?.hold, null);
    assert.equal(normalizeSetMember({ file: "场景/a.pmx" })?.kind, "scene");
    assert.equal(normalizeSets([{ file: "../x.pmx" }, { file: "场景/s.pmx" }, null, "x"]).length, 1);
    assert.equal(normalizeSets(Array.from({ length: 30 }, () => ({ file: "道具/a.pmx" }))).length, 12);
    assert.deepEqual(newSetMember("场景/s.pmx"), { file: "场景/s.pmx", kind: "scene", pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: 1, hold: null, hidden: false });
    // the workshop's settings carry them (and nothing when there were none)
    assert.deepEqual(normalizeWorkshop({ sets: [{ file: "道具/a.pmx" }] }).sets.map((s) => s.file), ["道具/a.pmx"]);
    assert.deepEqual(normalizeWorkshop(null).sets, []);
});

test("small, thin things are held; stands and chairs are put down; the hand's bone is the first the model has", () => {
    assert.equal(heldBySize({ x: 0.64, y: 3.1, z: 0.64 }), true); // a microphone
    assert.equal(heldBySize({ x: 3.2, y: 2, z: 0.1 }), true); // a fan
    assert.equal(heldBySize({ x: 0.5, y: 12, z: 0.5 }), true); // a sword
    assert.equal(heldBySize({ x: 6, y: 20, z: 6 }), false); // a microphone stand
    assert.equal(heldBySize({ x: 6, y: 8, z: 6 }), false); // a chair
    assert.equal(heldBySize({ x: 0, y: 0, z: 0 }), false);
    assert.equal(holdBoneName("right", new Set(["右ひじ", "右手首"])), "右手首");
    assert.equal(holdBoneName("right", ["右ひじ"]), "右ひじ");
    assert.equal(holdBoneName("back", new Map([["上半身", 1]])), "上半身");
    assert.equal(holdBoneName("head", []), null);
});

test("a dance's stage and prop motions go on the model whose bones they move", () => {
    const stage = new Set(["全ての親", "ライト1", "ライト2", "床"]);
    const mic = new Set(["マイク"]);
    const fan = new Set(["センター", "扇1", "扇2"]);
    assert.equal(boneFit(["ライト1", "ライト2"], stage), 1);
    assert.equal(boneFit(["ライト1", "スモーク"], stage), 0.5);
    assert.equal(boneFit(["ライト1"], mic), 0);
    assert.equal(boneFit(["全ての親"], stage), 0.25);
    assert.equal(boneFit([], stage), 0);
    const models = [
        { kind: "scene" as const, bones: stage },
        { kind: "prop" as const, bones: mic },
        { kind: "prop" as const, bones: fan }
    ];
    assert.deepEqual(
        matchSetMotions(
            [
                { kind: null, bones: ["マイク"] },
                { kind: "scene", bones: ["ライト1", "ライト2"] },
                { kind: "prop", bones: ["扇1"] },
                { kind: null, bones: ["何か"] }
            ],
            models
        ),
        [1, 0, 2, -1]
    );
    // each model gets one motion; one moving only 全ての親 goes on a model of its kind
    assert.deepEqual(
        matchSetMotions(
            [
                { kind: "scene", bones: ["ライト1"] },
                { kind: "scene", bones: ["ライト2"] }
            ],
            models
        ),
        [0, -1]
    );
    assert.deepEqual(matchSetMotions([{ kind: "scene", bones: ["全ての親"] }], models), [0]);
    assert.equal(movesNoBody(["ライト1", "床"]), true);
    assert.equal(movesNoBody(["センター", "ライト1"]), false);
    assert.equal(movesNoBody([]), false);
});

test("what a model points at: its textures as paths beside it (MMD's own toon pictures and sphere maps after * included)", () => {
    assert.deepEqual(textureRefs(["tex\\floor.png", "body.png*spa\\metal.spa", "toon03.bmp", "./a.tga", "C:/x.png", "http://x/y.png", "/abs.png", ""]), [
        "tex/floor.png",
        "body.png",
        "spa/metal.spa",
        "a.tga"
    ]);
    const dir = mkdtempSync(join(tmpdir(), "refs-"));
    const stage = makeTestStage(dir);
    const data = new Uint8Array(readFileSync(stage));
    assert.deepEqual(modelTextureNames(".pmx", data), ["tex\\floor.bmp"]);
    assert.deepEqual(modelBoneNames(".pmx", data), ["全ての親", "ライト1", "ライト2"]);
    const b = modelBounds(".pmx", data);
    assert.deepEqual(b?.min, [-35, 0.5, -35]);
    assert.deepEqual(b?.max, [35, 36, 35]);
});

test("MMD's text .x accessories: triangles per material with its texture; a binary one is refused with a reason", () => {
    const dir = mkdtempSync(join(tmpdir(), "x-"));
    makeTestFan(join(dir, "扇子.x"));
    const x = parseX(new Uint8Array(readFileSync(join(dir, "扇子.x"))));
    assert.equal(x.triangles, 6);
    assert.equal(x.parts.length, 1);
    assert.equal(x.parts[0]!.material.texture, "fan.bmp");
    assert.equal(x.parts[0]!.positions.length, 6 * 3 * 3);
    assert.equal(x.parts[0]!.uvs?.length, 6 * 3 * 2);
    assert.throws(() => parseX(new Uint8Array(Buffer.from("xof 0303bin 0032\u0000\u0001"))), /二进制/);
    assert.throws(() => parseX(new Uint8Array(Buffer.from("not a model"))));
});

test("adding a model copies it with its textures into 场景 or 道具 (its own folder whole); the original stays", async () => {
    const { root, sets } = library();
    const d = download();
    const before = readdirSync(d.dir, { recursive: true }).sort().join();
    const stage = await copySetIn(root, d.stage);
    assert.ok(!("error" in stage));
    assert.deepEqual(stage, { rel: "场景/某舞台/舞台.pmx", kind: "scene", existed: false, missing: [] });
    // its own small folder comes whole: the texture and the light motion too
    assert.ok(existsSync(join(sets, "场景", "某舞台", "tex", "floor.bmp")));
    assert.ok(existsSync(join(sets, "场景", "某舞台", "灯光.vmd")));
    // the same model again: nothing copied
    assert.deepEqual(await copySetIn(root, d.stage), { rel: "场景/某舞台/舞台.pmx", kind: "scene", existed: true, missing: [] });
    // a different model with the same folder name gets a name of its own
    const other = mkdtempSync(join(tmpdir(), "other-"));
    makeTestStand(join(other, "某舞台", "舞台.pmx"));
    assert.equal(((await copySetIn(root, join(other, "某舞台", "舞台.pmx"), "scene")) as { rel: string }).rel, "场景/某舞台 2/舞台.pmx");
    // by its size: a microphone is a prop, so is the .x fan
    assert.equal(((await copySetIn(root, d.mic)) as { kind: string }).kind, "prop");
    assert.equal(((await copySetIn(root, d.fan)) as { rel: string }).rel, "道具/扇子/扇子.x");
    assert.ok(existsSync(join(sets, "道具", "扇子", "fan.bmp")));
    assert.equal(readdirSync(d.dir, { recursive: true }).sort().join(), before);
    // not a model
    assert.ok("error" in (await copySetIn(root, join(d.dir, "某舞台", "灯光.vmd"))));
});

test("a model loose among many things: only it and the textures it points at are copied; missing ones are said", async () => {
    const { root, sets } = library();
    const dir = mkdtempSync(join(tmpdir(), "loose-"));
    const stage = makeTestStage(join(dir, "stages"));
    // a song beside it: that folder is a dance's project, not the model's own
    writeFileSync(join(dir, "stages", "song.wav"), "RIFF");
    writeFileSync(join(dir, "stages", "other.png"), "png");
    const r = await copySetIn(root, stage, "scene");
    assert.deepEqual(r, { rel: "场景/舞台/舞台.pmx", kind: "scene", existed: false, missing: [] });
    assert.deepEqual(readdirSync(join(sets, "场景", "舞台"), { recursive: true }).sort(), ["tex", "tex/floor.bmp", "舞台.pmx"].sort());
    // its texture gone: copied anyway, the texture said to be missing
    const dir2 = mkdtempSync(join(tmpdir(), "loose-"));
    const stage2 = makeTestStage(join(dir2, "s"));
    writeFileSync(join(dir2, "s", "song.mp3"), "x");
    const { rmSync } = await import("node:fs");
    rmSync(join(dir2, "s", "tex"), { recursive: true });
    const r2 = await copySetIn(library().root, stage2, "scene");
    assert.deepEqual(r2, { rel: "场景/舞台/舞台.pmx", kind: "scene", existed: false, missing: ["tex/floor.bmp"] });
});

test("the 场景道具 page: a folder holding one model shows as that model; pictures go in a hidden folder", async () => {
    const { root } = library();
    const d = download();
    await copySetIn(root, d.stage);
    await copySetIn(root, d.mic);
    const top = listFolder(root, "set", "");
    assert.deepEqual(
        top.folders.map((f) => f.name).sort(),
        ["场景", "道具"].sort()
    );
    const scenes = listFolder(root, "set", "场景");
    assert.deepEqual(
        scenes.files.map((f) => [f.name, f.rel]),
        [["某舞台", "场景/某舞台/舞台.pmx"]]
    );
    assert.deepEqual(scenes.folders, []);
    assert.equal(listFolder(root, "set", "道具").files[0]?.rel, "道具/话筒/话筒.pmx");
    assert.match(setThumbFile(root, "道具/话筒/话筒.pmx"), /场景道具[\\/]\.thumbs[\\/][0-9a-f]{20}\.png$/);
});

test("a stage motion finds the stage it was made for in 场景道具; 改成场景 / 改成道具 moves the model's folder", async () => {
    const { root, sets } = library();
    const d = download();
    await copySetIn(root, d.stage);
    await copySetIn(root, d.mic);
    const bones = stageMotionBones(join(d.dir, "某舞台", "灯光.vmd"));
    assert.deepEqual(bones.sort(), ["ライト1", "ライト2"].sort());
    assert.deepEqual(findSetsFor(root, [{ bones, kind: null }, { bones: ["何か"], kind: "prop" }]), ["场景/某舞台/舞台.pmx", null]);
    assert.equal(setFolderOf(root, "道具/话筒/话筒.pmx"), join(sets, "道具", "话筒"));
    mkdirSync(join(sets, ".thumbs"), { recursive: true });
    writeFileSync(setThumbFile(root, "道具/话筒/话筒.pmx"), "png");
    assert.deepEqual(moveSetKind(root, "道具/话筒/话筒.pmx", "scene"), { rel: "场景/话筒/话筒.pmx" });
    assert.ok(existsSync(join(sets, "场景", "话筒", "话筒.pmx")));
    assert.ok(existsSync(setThumbFile(root, "场景/话筒/话筒.pmx")));
    assert.ok("error" in moveSetKind(root, "场景/话筒/话筒.pmx", "scene"));
    assert.ok("error" in moveSetKind(root, "道具/不在.pmx", "scene"));
    // two models in one folder: moving one would leave its textures behind
    makeTestMic(join(sets, "道具", "两个", "a.pmx"));
    makeTestMic(join(sets, "道具", "两个", "b.pmx"));
    assert.equal(setFolderOf(root, "道具/两个/a.pmx"), null);
    assert.ok("error" in moveSetKind(root, "道具/两个/a.pmx", "scene"));
});

test("导入 MMD 项目 brings the stage's and props' models into 场景道具 and says which motion goes on which", async () => {
    const { root, sets } = library();
    const src = mkdtempSync(join(tmpdir(), "project-"));
    const vmd = (bones: string[]): Buffer => {
        // a dancer's motion: two keys per bone
        const head = Buffer.alloc(50);
        head.write("Vocaloid Motion Data 0002", "latin1");
        const keys = bones.flatMap((b) =>
            [0, 300].map((f) => {
                const k = Buffer.alloc(111);
                Buffer.from(b, "latin1").copy(k, 0);
                k.writeUInt32LE(f, 15);
                return k;
            })
        );
        const n = Buffer.alloc(4);
        n.writeUInt32LE(keys.length);
        return Buffer.concat([head, n, ...keys, Buffer.alloc(16)]);
    };
    writeFileSync(join(src, "dance.vmd"), vmd(["\x83\x5a\x83\x93\x83\x5e\x81\x5b"])); // センター in Shift-JIS
    makeTestStage(join(src, "stage"));
    makeStageMotion(join(src, "stage_light.vmd"));
    makeTestMic(join(src, "mic.pmx"));
    makeCharacterLike(join(src, "dancer.pmx"));
    writeFileSync(join(src, "song.wav"), "RIFF");
    const scan = scanProject(src);
    const by = Object.fromEntries(scan.files.map((f) => [f.rel, f]));
    assert.equal(by["stage/舞台.pmx"]?.what, "model");
    assert.deepEqual(by["stage/舞台.pmx"]?.guess, { kind: "scene" });
    assert.deepEqual(by["mic.pmx"]?.guess, { kind: "prop" });
    assert.equal(by["dancer.pmx"], undefined);
    assert.equal(scan.left[".pmx"], 1);
    assert.deepEqual(by["stage_light.vmd"]?.guess, { kind: "scene" });
    const r = await importProject(root, src, {
        name: "带舞台的舞",
        into: "",
        roles: {
            "dance.vmd": { kind: "body", person: 1 },
            "stage_light.vmd": { kind: "scene" },
            "stage/舞台.pmx": { kind: "scene" },
            "mic.pmx": { kind: "prop" },
            "song.wav": { kind: "music" }
        }
    });
    assert.deepEqual(r, { folder: "带舞台的舞", copied: 5, models: 2, failed: [] });
    // the stage's own folder came whole; the microphone sat loose in the project: only it (not the song) came
    assert.ok(existsSync(join(sets, "场景", "stage", "舞台.pmx")));
    assert.ok(existsSync(join(sets, "场景", "stage", "tex", "floor.bmp")));
    assert.deepEqual(readdirSync(join(sets, "道具", "mic")), ["mic.pmx"]);
    // the dance's folder holds no models; its hidden file says which motion goes on which model
    const dir = join(root, "动作", "带舞台的舞");
    assert.deepEqual(readdirSync(dir).sort(), [".workshop.json", "dance.vmd", "song.wav", "stage_light.vmd"].sort());
    const manifest = normalizeManifest(JSON.parse(readFileSync(join(dir, ".workshop.json"), "utf8")));
    assert.deepEqual(manifest?.models, { "stage_light.vmd": "场景/stage/舞台.pmx" });
    assert.deepEqual(
        bundleParts(root, "motion", "带舞台的舞")?.sets,
        [{ name: "stage_light", file: "带舞台的舞/stage_light.vmd", kind: "scene", model: "场景/stage/舞台.pmx" }]
    );
    // a link to a path outside 场景道具 is not kept
    assert.deepEqual(normalizeManifest({ app: "phrolova-workshop", kind: "folder", models: { "a.vmd": "../x.pmx", "b/c.vmd": "场景/s.pmx" } })?.models, {});
});
