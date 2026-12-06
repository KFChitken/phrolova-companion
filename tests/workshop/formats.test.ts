// The workshop's files: Shift_JIS names, .vmd motions and .vpd poses written by us and read back by babylon-mmd
// (the same reader the app uses), transition curves, and the timeline → keyframes conversion.
import { describe, expect, test } from "vitest";
import { VmdObject } from "babylon-mmd/esm/Loader/Parser/vmdObject";
import { VpdReader } from "babylon-mmd/esm/Loader/Parser/vpdReader";
import { VmdLoader } from "babylon-mmd/esm/Loader/vmdLoader";
import type { Scene } from "@babylonjs/core/scene";

import { curveOf, EASES, easeAt } from "../../src/shared/curves";
import type { PoseData } from "../../src/shared/pose";
import { decodeSjis, encodeSjis, fitsSjis, sjisField } from "../../src/shared/sjis";
import { emptyTimeline, endFrame, normalizeTimeline, timelineToMotion } from "../../src/shared/timeline";
import { boneInterpolation, type VmdMotion, writeVmd } from "../../src/shared/vmd";
import { vpdText, writeVpd } from "../../src/shared/vpd";
import { motionToAnimation } from "../../src/renderer/src/workshop/animation";
import { animationPose, motionContent, readMotion, readPose } from "../../src/renderer/src/workshop/files";

const silent = { log: () => {}, warn: () => {}, error: () => {} };

describe("Shift_JIS", () => {
    test("encodes MMD bone names the way MMD does", () => {
        expect([...encodeSjis("センター")!]).toEqual([0x83, 0x5a, 0x83, 0x93, 0x83, 0x5e, 0x81, 0x5b]);
        expect([...encodeSjis("左足ＩＫ")!].length).toBe(8);
        expect(decodeSjis(encodeSjis("まばたき")!)).toBe("まばたき");
    });
    test("half-width katakana are one byte each", () => {
        expect(encodeSjis("ｳｨﾝｸ")!.length).toBe(4);
    });
    test("simplified Chinese that Shift_JIS lacks cannot be encoded", () => {
        expect(encodeSjis("惊")).toBeNull();
        expect(fitsSjis("惊", 15)).toBe(false);
    });
    test("names longer than the field are refused, not cut", () => {
        expect(sjisField("右DressA_Belt_6_1", 15).ok).toBe(false);
        expect(sjisField("右ひじ", 15).ok).toBe(true);
        expect(fitsSjis("左人指１", 15)).toBe(true);
    });
});

const motion: VmdMotion = {
    modelName: "テストモデル",
    bones: [
        { name: "センター", frame: 0, t: [0, 0, 0], r: [0, 0, 0, 1], curve: curveOf("linear") },
        { name: "センター", frame: 30, t: [0, -2, 0.5], r: [0, 0, 0, 1], curve: curveOf("smooth") },
        { name: "左腕", frame: 0, t: [0, 0, 0], r: [0, 0, 0, 1], curve: curveOf("linear") },
        { name: "左腕", frame: 30, t: [0, 0, 0], r: [0, 0, Math.sin(0.4), Math.cos(0.4)], curve: curveOf("fastSlow") },
        { name: "右DressA_Belt_6_1", frame: 0, t: [0, 0, 0], r: [0, 0, 0, 1], curve: curveOf("linear") }
    ],
    morphs: [
        { name: "まばたき", frame: 0, weight: 0 },
        { name: "まばたき", frame: 30, weight: 1 },
        { name: "惊", frame: 30, weight: 0.5 }
    ],
    ik: [
        { frame: 0, states: [{ name: "左足ＩＫ", on: true }] },
        { frame: 30, states: [{ name: "左足ＩＫ", on: false }] }
    ]
};

describe("VMD", () => {
    test("interpolation bytes follow MMD's layout (four shifted rows, physics bytes in row 0)", () => {
        const b = boneInterpolation([10, 20, 30, 40]);
        expect([b[0], b[4], b[8], b[12]]).toEqual([10, 20, 30, 40]);
        for (const row of [1, 2, 3]) expect([b[row * 16], b[row * 16 + 4], b[row * 16 + 8], b[row * 16 + 12]]).toEqual([10, 20, 30, 40]);
        expect([b[2], b[3]]).toEqual([0, 0]);
    });

    test("written motion reads back with babylon-mmd's parser; names it cannot hold are reported", () => {
        const { data, skipped } = writeVmd(motion);
        expect(skipped.sort()).toEqual(["右DressA_Belt_6_1", "惊"].sort());
        const vmd = VmdObject.ParseFromBuffer(data.buffer as ArrayBuffer);
        const bones = vmd.boneKeyFrames;
        expect(bones.length).toBe(4);
        const center = bones.get(1);
        expect(center.boneName).toBe("センター");
        expect(center.frameNumber).toBe(30);
        expect([...center.position]).toEqual([0, -2, 0.5]);
        const arm = bones.get(3);
        expect(arm.boneName).toBe("左腕");
        expect(arm.rotation[2]).toBeCloseTo(Math.sin(0.4), 6);
        expect([arm.interpolation[48], arm.interpolation[52], arm.interpolation[56], arm.interpolation[60]]).toEqual(curveOf("fastSlow"));
        const morphs = vmd.morphKeyFrames;
        expect(morphs.length).toBe(2);
        expect(morphs.get(1).morphName).toBe("まばたき");
        expect(morphs.get(1).weight).toBe(1);
        expect(vmd.propertyKeyFrames.length).toBe(2);
        expect(vmd.propertyKeyFrames[1]!.ikStates).toEqual([["左足ＩＫ", false]]);
    });

    test("the animation built for playback matches what babylon-mmd loads from the saved file", async () => {
        const { data } = writeVmd(motion);
        const loader = new VmdLoader(null as unknown as Scene);
        loader.loggingEnabled = false;
        const loaded = await loader.loadFromBufferAsync("saved", data.buffer as ArrayBuffer);
        const built = motionToAnimation("built", motion);
        const track = (a: typeof loaded, name: string) => [...a.boneTracks, ...a.movableBoneTracks].find((t) => t.name === name)!;
        for (const name of ["センター", "左腕"]) {
            const a = track(loaded, name);
            const b = track(built, name);
            expect([...b.frameNumbers]).toEqual([...a.frameNumbers]);
            expect([...b.rotations]).toEqual([...a.rotations]);
            expect([...b.rotationInterpolations]).toEqual([...a.rotationInterpolations]);
        }
        const loadedCenter = loaded.movableBoneTracks.find((t) => t.name === "センター")!;
        const builtCenter = built.movableBoneTracks.find((t) => t.name === "センター")!;
        expect([...builtCenter.positions]).toEqual([...loadedCenter.positions]);
        expect([...builtCenter.positionInterpolations]).toEqual([...loadedCenter.positionInterpolations]);
        // the playback animation keeps the morph MMD's file cannot (惊)
        expect(built.morphTracks.map((t) => t.name).sort()).toEqual(["まばたき", "惊"].sort());
        expect(built.propertyTrack.ikBoneNames).toEqual(["左足ＩＫ"]);
        expect([...built.propertyTrack.getIkState(0)]).toEqual([1, 0]);
    });
});

/** A camera-only .vmd (what dances ship beside the dance): no bones, no morphs, two camera keys */
function cameraVmd(): Uint8Array {
    const out = new Uint8Array(30 + 20 + 4 + 4 + 4 + 2 * 61 + 4 + 4 + 4);
    const view = new DataView(out.buffer);
    out.set(new TextEncoder().encode("Vocaloid Motion Data 0002"), 0);
    out.set(encodeSjis("カメラ・照明")!, 30);
    let at = 50;
    view.setUint32(at, 0, true); // bones
    view.setUint32((at += 4), 0, true); // morphs
    view.setUint32((at += 4), 2, true); // camera keys
    at += 4;
    for (const frame of [0, 90]) {
        view.setUint32(at, frame, true);
        view.setFloat32(at + 4, -45, true); // distance
        view.setFloat32(at + 12, 10, true); // position y
        for (let i = 0; i < 24; i++) out[at + 32 + i] = i % 2 ? 107 : 20;
        view.setUint32(at + 56, 30, true); // angle of view
        at += 61;
    }
    return out;
}

describe("a .vmd from elsewhere", () => {
    const pose: PoseData = {
        bones: { センター: { r: [0, Math.sin(0.3), 0, Math.cos(0.3)], t: [1, -2, 0.5] }, 左腕: { r: [0, 0, Math.sin(0.4), Math.cos(0.4)] } },
        morphs: { 笑い: 0.6 },
        ikOff: ["左足ＩＫ"]
    };
    const oneFrame: VmdMotion = {
        modelName: "どこかのモデル",
        bones: Object.entries(pose.bones).map(([name, b]) => ({ name, frame: 0, t: b.t ?? [0, 0, 0], r: b.r, curve: [20, 20, 107, 107] as [number, number, number, number] })),
        morphs: [{ name: "笑い", frame: 0, weight: 0.6 }],
        ik: [{ frame: 0, states: [{ name: "左足ＩＫ", on: false }, { name: "右足ＩＫ", on: true }] }]
    };
    const load = (data: Uint8Array) => readMotion(null as unknown as Scene, "x", data);

    test("one frame is a pose: bones, offsets, expressions and the IK it switches off come out as one", async () => {
        const a = await load(writeVmd(oneFrame).data);
        expect(motionContent(a)).toBe("pose");
        const got = animationPose(a);
        expect(Object.keys(got.bones).sort()).toEqual(["センター", "左腕"].sort());
        for (const [name, b] of Object.entries(pose.bones)) {
            got.bones[name]!.r.forEach((v, i) => expect(v).toBeCloseTo(b.r[i]!, 6));
            if (b.t) got.bones[name]!.t!.forEach((v, i) => expect(v).toBeCloseTo(b.t![i]!, 6));
        }
        expect(got.bones["左腕"]!.t).toBeUndefined();
        expect(got.morphs["笑い"]).toBeCloseTo(0.6, 6);
        expect(got.ikOff).toEqual(["左足ＩＫ"]);
    });

    test("the same pose as a one-frame .vmd and as a .vpd opens the same", async () => {
        const fromVmd = animationPose(await load(writeVmd({ ...oneFrame, ik: [] }).data));
        const fromVpd = readPose(writeVpd({ ...pose, ikOff: undefined }, "どこかのモデル").data, null);
        expect(Object.keys(fromVmd.bones).sort()).toEqual(Object.keys(fromVpd.bones).sort());
        for (const name of Object.keys(fromVpd.bones)) {
            fromVmd.bones[name]!.r.forEach((v, i) => expect(v).toBeCloseTo(fromVpd.bones[name]!.r[i]!, 5));
        }
        expect(fromVmd.morphs["笑い"]).toBeCloseTo(fromVpd.morphs["笑い"]!, 5);
    });

    test("keys on more than one frame are a motion; a camera file moves no one", async () => {
        expect(motionContent(await load(writeVmd(motion).data))).toBe("motion");
        const camera = await load(cameraVmd());
        expect(camera.cameraTrack.frameNumbers.length).toBe(2);
        expect(motionContent(camera)).toBe("camera");
        expect(motionContent(await load(writeVmd({ modelName: "", bones: [], morphs: [], ik: [] }).data))).toBe("empty");
    });
});

describe("VPD", () => {
    const pose: PoseData = {
        bones: {
            センター: { r: [0, 0, 0, 1], t: [0, -1.5, 0] },
            右ひじ: { r: [0.1, 0.2, 0.3, Math.sqrt(1 - 0.14)] }
        },
        morphs: { まばたき: 1, 惊: 0.4, あ: 0 }
    };
    test("written pose reads back with babylon-mmd's VPD reader", () => {
        const { data, skipped } = writeVpd(pose, "测试模型");
        expect(skipped).toEqual(["惊"]);
        const text = new TextDecoder("shift_jis").decode(data);
        expect(text.startsWith("Vocaloid Pose Data file")).toBe(true);
        const read = VpdReader.Parse(text, silent);
        expect(Object.keys(read.bones).sort()).toEqual(["センター", "右ひじ"].sort());
        expect(read.bones["センター"]!.position).toEqual([0, -1.5, 0]);
        expect(read.bones["右ひじ"]!.rotation[1]).toBeCloseTo(0.2, 6);
        expect(read.morphs).toEqual({ まばたき: 1 });
    });
    test("a model name Shift_JIS cannot hold still gives a valid file", () => {
        expect(vpdText(pose, "惊").text).toContain("model.osm;");
    });
});

describe("transition curves", () => {
    test("linear is linear, the others ease as named", () => {
        expect(easeAt(curveOf("linear"), 0.5)).toBeCloseTo(0.5, 2);
        expect(easeAt(curveOf("smooth"), 0.2)).toBeLessThan(0.2);
        expect(easeAt(curveOf("smooth"), 0.8)).toBeGreaterThan(0.8);
        expect(easeAt(curveOf("fastSlow"), 0.25)).toBeGreaterThan(0.25);
        expect(easeAt(curveOf("slowFast"), 0.25)).toBeLessThan(0.25);
        for (const e of EASES) {
            let prev = 0;
            for (let t = 0; t <= 1.0001; t += 0.05) {
                const y = easeAt(e.curve, Math.min(1, t));
                expect(y).toBeGreaterThanOrEqual(prev - 1e-9);
                prev = y;
            }
        }
    });
});

describe("timeline", () => {
    const a: PoseData = { bones: { 左腕: { r: [0, 0, 0.3826834, 0.9238795] } }, morphs: { まばたき: 1 } };
    const b: PoseData = { bones: { 首: { r: [0.1305262, 0, 0, 0.9914449] } }, morphs: {}, ikOff: ["左足ＩＫ"] };

    test("a loop goes back to the first pose after one more transition", () => {
        const t = { ...emptyTimeline(), keys: [{ frame: 0, pose: a, ease: "smooth" as const }, { frame: 45, pose: b, ease: "linear" as const }] };
        expect(endFrame(t)).toBe(90);
        expect(endFrame({ ...t, loop: false })).toBe(45);
        const m = timelineToMotion(t, "x");
        const arm = m.bones.filter((k) => k.name === "左腕");
        expect(arm.map((k) => k.frame)).toEqual([0, 45, 90]);
        // the second pose leaves the arm alone: it is at rest there
        expect(arm[1]!.r).toEqual([0, 0, 0, 1]);
        expect(arm[2]!.r).toEqual(a.bones["左腕"]!.r);
        expect(arm[1]!.curve).toEqual(curveOf("linear"));
        expect(m.morphs.filter((k) => k.name === "まばたき").map((k) => k.weight)).toEqual([1, 0, 1]);
        expect(m.ik.map((k) => k.states)).toEqual([[{ name: "左足ＩＫ", on: true }], [{ name: "左足ＩＫ", on: false }], [{ name: "左足ＩＫ", on: true }]]);
    });

    test("timelines from disk are cleaned: duplicate frames, broken poses, speed out of range", () => {
        const t = normalizeTimeline({
            keys: [
                { frame: 30, pose: { bones: { 頭: { r: [0, 0, 0, 2] } } }, ease: "nope" },
                { frame: 30, pose: {} },
                { frame: -5, pose: {} },
                { frame: 0, pose: { bones: { 首: { r: ["x"] } }, morphs: { あ: 3 } } }
            ],
            speed: 9,
            loop: false
        });
        expect(t.keys.map((k) => k.frame)).toEqual([0, 30]);
        expect(t.keys[0]!.pose).toEqual({ bones: {}, morphs: { あ: 1 } });
        // [0, 0, 0, 2] normalises to "no rotation", which is the rest pose: not listed
        expect(t.keys[1]!.pose.bones).toEqual({});
        expect(t.keys[1]!.ease).toBe("smooth");
        expect(t.speed).toBe(2);
        expect(t.loop).toBe(false);
    });
});
