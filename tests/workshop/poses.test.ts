// Poses moving between models (names matched by spelling, left / right split and merge), mirroring, and the
// workshop's settings and file names.
import { describe, expect, test } from "vitest";

import { clonePose, mirrorName, mirrorPose, type PoseData, samePose } from "../../src/shared/pose";
import { matchNames, nameKey, retargetPose } from "../../src/shared/poseMap";
import { DEFAULT_WORKSHOP, normalizeWorkshop, safeFileName } from "../../src/shared/workshop";

// Real names, read from the Phrolova and Fenny PMX files (see the workshop design doc)
const PHROLOVA_MORPHS = ["まばたき", "ウィンク", "ウィンク右", "ウィンク２", "ウィンク２右", "口角上げ左", "口角上げ右", "惊", "あ"];
const FENNY_MORPHS = ["まばたき", "ウィンク", "ウィンク右", "ウィンク２", "ｳｨﾝｸ２右", "口角上げ", "あ", "なごみ"];

describe("matching names between models", () => {
    test("full-width and half-width spellings are the same name", () => {
        expect(nameKey("ｳｨﾝｸ２右")).toBe(nameKey("ウィンク２右"));
        const m = matchNames(["ウィンク２右"], FENNY_MORPHS);
        expect(m.to.get("ウィンク２右")).toEqual(["ｳｨﾝｸ２右"]);
    });
    test("a left / right pair merges into one both-sides morph, and splits back", () => {
        const toFenny = matchNames(["口角上げ左", "口角上げ右"], FENNY_MORPHS);
        expect(toFenny.to.get("口角上げ左")).toEqual(["口角上げ"]);
        expect(toFenny.to.get("口角上げ右")).toEqual(["口角上げ"]);
        const toPhrolova = matchNames(["口角上げ"], PHROLOVA_MORPHS);
        expect(toPhrolova.to.get("口角上げ")).toEqual(["口角上げ左", "口角上げ右"]);
    });
    test("exact names win over the left / right rule", () => {
        expect(matchNames(["ウィンク"], FENNY_MORPHS).to.get("ウィンク")).toEqual(["ウィンク"]);
    });
    test("names with no counterpart are listed", () => {
        expect(matchNames(["惊", "なごみ"], PHROLOVA_MORPHS).missing).toEqual(["なごみ"]);
        expect(matchNames(["惊"], FENNY_MORPHS).missing).toEqual(["惊"]);
    });
});

describe("putting a pose on another model", () => {
    const pose: PoseData = {
        bones: { 左腕: { r: [0, 0, 0.5, Math.sqrt(0.75)] }, センター2: { r: [0, 0.1, 0, Math.sqrt(0.99)] }, センター: { r: [0, 0, 0, 1], t: [0, -2, 0] } },
        morphs: { 口角上げ左: 0.8, 口角上げ右: 0.4, 惊: 1, まばたき: 0.5 },
        ikOff: ["左足ＩＫ"]
    };
    test("bones and morphs carry over; what the other model lacks is listed", () => {
        const r = retargetPose(pose, ["センター", "左腕", "左足ＩＫ"], FENNY_MORPHS);
        expect(Object.keys(r.pose.bones).sort()).toEqual(["センター", "左腕"].sort());
        expect(r.pose.bones["センター"]!.t).toEqual([0, -2, 0]);
        expect(r.missingBones).toEqual(["センター2"]);
        expect(r.pose.morphs["口角上げ"]).toBeCloseTo(0.6, 6);
        expect(r.pose.morphs["まばたき"]).toBe(0.5);
        expect(r.missingMorphs).toEqual(["惊"]);
        expect(r.pose.ikOff).toEqual(["左足ＩＫ"]);
    });
    test("the original pose is not changed", () => {
        const before = clonePose(pose);
        retargetPose(pose, ["左腕"], []);
        expect(pose).toEqual(before);
    });
});

describe("mirroring", () => {
    test("左 and 右 swap in names", () => {
        expect(mirrorName("左腕")).toBe("右腕");
        expect(mirrorName("右足ＩＫ")).toBe("左足ＩＫ");
        expect(mirrorName("腰キャンセル左")).toBe("腰キャンセル右");
        expect(mirrorName("頭")).toBe("頭");
    });
    test("mirroring twice gives the same pose back", () => {
        const pose: PoseData = {
            bones: { 左腕: { r: [0.1, 0.2, 0.3, Math.sqrt(1 - 0.14)] }, 頭: { r: [0, 0.3, 0, Math.sqrt(0.91)] }, 左足ＩＫ: { r: [0, 0, 0, 1], t: [1, 0, -2] } },
            morphs: { ウィンク右: 1 },
            ikOff: ["右足ＩＫ"]
        };
        const once = mirrorPose(pose);
        expect(Object.keys(once.bones).sort()).toEqual(["右腕", "右足ＩＫ", "頭"].sort());
        expect(once.bones["右腕"]!.r).toEqual([0.1, -0.2, -0.3, pose.bones["左腕"]!.r[3]]);
        expect(once.bones["右足ＩＫ"]!.t).toEqual([-1, 0, -2]);
        expect(once.ikOff).toEqual(["左足ＩＫ"]);
        expect(samePose(mirrorPose(once), pose)).toBe(true);
    });
    test("a turn of the head to one side becomes a turn to the other side", () => {
        const yaw = mirrorPose({ bones: { 頭: { r: [0, Math.sin(0.2), 0, Math.cos(0.2)] } }, morphs: {} });
        expect(yaw.bones["頭"]!.r[1]).toBeCloseTo(-Math.sin(0.2), 9);
    });
});

describe("workshop settings and file names", () => {
    test("missing or broken settings fall back to the defaults, values are clamped", () => {
        expect(normalizeWorkshop(null)).toEqual(DEFAULT_WORKSHOP);
        const s = normalizeWorkshop({
            fov: 500,
            light: { sunIntensity: -1, sunColor: "red", background: "transparent" },
            render: { style: "snowbreak", scale: 9, snowbreak: { rim: 2 }, antialias: "8x" },
            screenshotScale: 3,
            hiddenParts: { "/a.pmx": ["髪", 3], "/b.pmx": [] },
            extraModels: ["/x.pmx", "/x.pmx", 4]
        });
        expect(s.fov).toBe(90);
        expect(s.light.sunIntensity).toBe(0);
        expect(s.light.sunColor).toBe(DEFAULT_WORKSHOP.light.sunColor);
        expect(s.light.background).toBe("transparent");
        expect(s.render.style).toBe("snowbreak");
        expect(s.render.scale).toBe(2);
        expect(s.render.snowbreak.rim).toBe(2);
        expect(s.render.snowbreak.rimPower).toBe(4.5);
        expect(s.render.antialias).toBe("msaa");
        expect(s.screenshotScale).toBe(2);
        expect(s.hiddenParts).toEqual({ "/a.pmx": ["髪"] });
        expect(s.extraModels).toEqual(["/x.pmx"]);
    });
    test("file names the user types are made safe", () => {
        expect(safeFileName("  托腮/回头?  ")).toBe("托腮 回头");
        expect(safeFileName("../../etc")).not.toMatch(/[/\\]/);
        expect(safeFileName("..")).toBe("未命名");
        expect(safeFileName("")).toBe("未命名");
        expect(safeFileName("a".repeat(100)).length).toBe(60);
        expect(safeFileName("..hidden")).toBe("hidden");
    });
});
