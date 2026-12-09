import assert from "node:assert/strict";
import { test } from "node:test";

import {
    activityWeight,
    anchorPose,
    blenderDir,
    blenderPoint,
    cameraPose,
    clockText,
    coverFit,
    DESK_ACTIVITY_NAMES,
    herLevel,
    IDLE_CLOCK,
    keyLight,
    lightsFor,
    normalizeStudyPrefs,
    parseStudy,
    pickActivity,
    stepClock,
    toHerSpace,
    variantFor,
    verticalFov,
    type DeskActivity,
    type M4,
    type StudyLight,
    type V3
} from "../src/shared/study.ts";

const near = (a: number, b: number, eps = 1e-6): void => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
const nearV = (a: V3, b: V3, eps = 1e-6): void => a.forEach((x, i) => near(x, b[i]!, eps));
const T = (x: number, y: number, z: number): M4 => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z, 0, 0, 0, 1];
/** Blender rotation about X by 90° (a camera looking along +Y), at a position */
const lookAlongY = (x: number, y: number, z: number): M4 => [1, 0, 0, x, 0, 0, -1, y, 0, 1, 0, z, 0, 0, 0, 1];

const minimal = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    version: 1,
    name: "夜雨书房",
    variants: [
        { id: "night", name: "夜里", hours: [19, 6], ambient: [0.02, 0.03, 0.05] },
        { id: "day", name: "白天", hours: [6, 19], ambient: [0.3, 0.3, 0.3] }
    ],
    views: [
        {
            id: "desk",
            name: "书桌",
            camera: { matrix: lookAlongY(1, -2.5, 1.3), lens: 30, sensorWidth: 36, sensorHeight: 24, sensorFit: "AUTO" },
            width: 1920,
            height: 1080,
            plates: [
                { variant: "night", file: "plates/desk-night.mp4" },
                { variant: "day", file: "plates/desk-day.png" }
            ]
        }
    ],
    lights: [],
    anchors: { 座位: { matrix: T(0.1, 0.2, 0.46) }, 书桌: { matrix: T(0.1, -0.25, 0.75) } },
    proxies: "proxies.glb",
    ...extra
});

test("Blender space turns into the app's (MMD units, Y up, the glTF loader's handedness)", () => {
    assert.deepEqual(blenderPoint([1, 2, 3]), [-12.5, 37.5, -25]);
    assert.deepEqual(blenderDir([0, 1, 0]), [-0, 0, -1]);
});

test("a camera looking along Blender +Y looks down the app's -Z, upright", () => {
    const { pos, forward, up } = cameraPose({ matrix: lookAlongY(1, -2.5, 1.3), lens: 50, sensorWidth: 36, sensorHeight: 24, sensorFit: "AUTO" });
    nearV(pos, [-12.5, 16.25, 31.25]);
    nearV(forward, [0, 0, -1]);
    nearV(up, [0, 1, 0]);
});

test("field of view follows Blender's sensor fit", () => {
    const cam = { matrix: T(0, 0, 0), lens: 50, sensorWidth: 36, sensorHeight: 24, sensorFit: "AUTO" as const };
    const v = verticalFov(cam, 1920, 1080);
    near(v, 2 * Math.atan(Math.tan(Math.atan(0.36)) / (16 / 9)));
    // portrait: the sensor width runs along the height
    near(verticalFov(cam, 1080, 1920), 2 * Math.atan(0.36));
    near(verticalFov({ ...cam, sensorFit: "VERTICAL" }, 1920, 1080), 2 * Math.atan(0.24));
});

test("the picture covers the window: a narrower window cuts the sides, a wider one the top and bottom", () => {
    const vfov = 0.6;
    const narrow = coverFit(1920, 1080, 1600, 1000, vfov);
    near(narrow.scale[0], 1.6 / (16 / 9));
    near(narrow.scale[1], 1);
    near(narrow.offset[0], (1 - narrow.scale[0]) / 2);
    near(narrow.fov, vfov);
    const wide = coverFit(1920, 1080, 2100, 900, vfov);
    near(wide.scale[0], 1);
    near(wide.scale[1], (16 / 9) / (2100 / 900));
    assert.ok(wide.fov < vfov);
    near(Math.tan(wide.fov / 2), Math.tan(vfov / 2) * wide.scale[1]);
});

test("the lighting follows the clock, also across midnight", () => {
    const parsed = parseStudy(minimal());
    assert.ok("scene" in parsed);
    const { variants } = parsed.scene;
    assert.equal(variantFor(variants, 23)!.id, "night");
    assert.equal(variantFor(variants, 3)!.id, "night");
    assert.equal(variantFor(variants, 6)!.id, "day");
    assert.equal(variantFor(variants, 18)!.id, "day");
    assert.equal(variantFor([{ id: "only", name: "only", hours: null, ambient: [0, 0, 0], grey: null }], 12)!.id, "only");
    assert.equal(variantFor([], 12), null);
});

test("her light follows the room's: a darker lighting lights her less, never below 0.3", () => {
    const parsed = parseStudy(
        minimal({
            variants: [
                { id: "night", name: "夜里", hours: [19, 6], ambient: [0.02, 0.03, 0.05], grey: 0.1 },
                { id: "day", name: "白天", hours: [6, 17], ambient: [0.3, 0.3, 0.3], grey: 0.5 },
                { id: "dusk", name: "傍晚", hours: [17, 19], ambient: [0.1, 0.05, 0.03], grey: 0.25 }
            ]
        })
    );
    assert.ok("scene" in parsed);
    const v = parsed.scene.variants;
    near(herLevel(v, v[1]!), 1);
    near(herLevel(v, v[2]!), 0.5);
    near(herLevel(v, v[0]!), 0.3);
    // a room exported before the grey ball, or a bad value: as it was
    const old = parseStudy(minimal());
    assert.ok("scene" in old);
    assert.equal(old.scene.variants[0]!.grey, null);
    assert.equal(herLevel(old.scene.variants, old.scene.variants[0]!), 1);
    const bad = parseStudy(minimal({ variants: [{ id: "x", name: "x", hours: null, ambient: [0, 0, 0], grey: "bright" }] }));
    assert.ok("scene" in bad);
    assert.equal(bad.scene.variants.find((x) => x.id === "x")!.grey, null);
});

test("her key light is the desk lamp beside her, not a weak moon far away", () => {
    const lamp: StudyLight = { name: "台灯", type: "POINT", variant: "night", matrix: T(0.5, -0.3, 1.2), color: [1, 0.7, 0.45], energy: 40, spotSize: 1, spotBlend: 0.1, radius: 0.05 };
    const moon: StudyLight = { ...lamp, name: "月光", type: "SUN", variant: null, energy: 0.8 };
    const day: StudyLight = { ...lamp, name: "日光", type: "SUN", variant: "day", energy: 4 };
    const on = lightsFor([lamp, moon, day], "night");
    assert.deepEqual(on.map((l) => l.name), ["台灯", "月光"]);
    assert.equal(keyLight(on, [0.1, 0.2, 1.1])!.name, "台灯");
    // a spot pointing away does not light her
    const away: StudyLight = { ...lamp, type: "SPOT", spotSize: 0.5, matrix: [1, 0, 0, 0.5, 0, -1, 0, -0.3, 0, 0, -1, 1.2, 0, 0, 0, 1].map((x, i) => (i === 10 ? 1 : x)) };
    assert.equal(keyLight([away], [0.1, 0.2, 0.5]), null);
});

test("her seat: an empty facing Blender's -Y faces the app's +Z", () => {
    const { pos, yaw } = anchorPose({ matrix: T(0.1, 0.2, 0.46) });
    nearV(pos, [-1.25, 5.75, -2.5]);
    near(Math.abs(yaw), 180);
});

test("a point seen from her: in front of her is -Z, her left +X, whichever way she faces", () => {
    nearV(toHerSpace([0, 0, 0], 0, [0, 3, -10]), [0, 3, -10]);
    // facing world -X: a point at -X is in front of her
    nearV(toHerSpace([0, 0, 0], 90, [-10, 0, 0]), [0, 0, -10]);
    nearV(toHerSpace([5, 1, 5], 180, [5, 1, 15]), [0, 0, -10]);
});

test("a study file without cameras, pictures or a seat says what is missing", () => {
    assert.ok("error" in parseStudy(null));
    assert.match((parseStudy(minimal({ views: [] })) as { error: string }).error, /机位/);
    assert.match((parseStudy(minimal({ anchors: { 书桌: { matrix: T(0, 0, 0) } } })) as { error: string }).error, /座位/);
    const noPlates = parseStudy(minimal({ views: [{ ...(minimal()["views"] as object[])[0], plates: [] }] }));
    assert.ok("error" in noPlates);
    assert.match((parseStudy({ ...minimal(), version: 99 }) as { error: string }).error, /新版本/);
});

test("a picture's share map comes with the light it was made for; one outside the folder or without its light is dropped", () => {
    const view = (minimal()["views"] as Record<string, unknown>[])[0]!;
    const parsed = parseStudy(
        minimal({
            views: [
                {
                    ...view,
                    plates: [
                        { variant: "night", file: "plates/desk-night.png", share: "plates/desk-night-share.png", shareLight: "lamp" },
                        { variant: "day", file: "plates/desk-day.png", share: "../../secret.png", shareLight: "sun" }
                    ]
                },
                {
                    ...view,
                    id: "window",
                    plates: [{ variant: "night", file: "plates/window-night.png", share: "plates/window-night-share.png" }]
                }
            ]
        })
    );
    assert.ok("scene" in parsed);
    const [desk, win] = parsed.scene.views;
    assert.deepEqual(desk!.plates[0], { variant: "night", file: "plates/desk-night.png", share: "plates/desk-night-share.png", shareLight: "lamp" });
    assert.equal(desk!.plates[1]!.share, null);
    assert.equal(desk!.plates[1]!.shareLight, null);
    assert.equal(win!.plates[0]!.share, null);
});

test("files stay inside the scene's folder; unknown lightings come from the plates", () => {
    const parsed = parseStudy(
        minimal({
            proxies: "../secret.glb",
            variants: [],
            views: [{ id: "a", camera: { matrix: T(0, 0, 0) }, plates: [{ variant: "rain", file: "a.png" }, { variant: "rain", file: "dup.png" }, { file: "/abs.png" }] }]
        })
    );
    assert.ok("scene" in parsed);
    assert.equal(parsed.scene.proxies, null);
    assert.deepEqual(parsed.scene.views[0]!.plates, [{ variant: "rain", file: "a.png", share: null, shareLight: null }]);
    assert.deepEqual(parsed.scene.variants.map((v) => v.id), ["rain"]);
    assert.equal(parsed.scene.views[0]!.camera.lens, 50);
});

test("a missing desk is only a warning", () => {
    const parsed = parseStudy(minimal({ anchors: { seat: { matrix: T(0, 0, 0.45) } } }));
    assert.ok("scene" in parsed);
    assert.equal(parsed.warnings.length, 1);
});

test("she never does the same thing twice running, and naps only late at night", () => {
    let seq = 0;
    const rand = (): number => ((seq = (seq * 9301 + 49297) % 233280) / 233280);
    const recent: DeskActivity[] = [];
    for (let i = 0; i < 300; i++) {
        const a = pickActivity(15, "free", recent, () => true, rand);
        assert.notEqual(a, recent[recent.length - 1]);
        assert.notEqual(a, "nap");
        recent.push(a);
    }
    assert.ok(new Set(recent).size >= 6);
    assert.equal(activityWeight("nap", 15, "free"), 0);
    assert.ok(activityWeight("nap", 1, "free") > 0);
    // what she cannot do here (no window marked) is never picked
    for (let i = 0; i < 100; i++) assert.notEqual(pickActivity(20, "break", ["stretch"], (a) => a !== "window", rand), "window");
    assert.ok(DESK_ACTIVITY_NAMES.every((a) => activityWeight(a, 12, "focus") >= 0));
});

test("focus that runs its time is followed by a break; one ended early is not", () => {
    const t0 = 1_000_000;
    const until = t0 + 50 * 60_000;
    let r = stepClock(IDLE_CLOCK, until, t0, 10);
    assert.equal(r.event, "focus-start");
    assert.equal(r.clock.mode, "focus");
    r = stepClock(r.clock, until, t0 + 60_000, 10);
    assert.equal(r.event, null);
    // the life engine clears it on its next tick after the time is up
    const ended = stepClock(r.clock, null, until + 20_000, 10);
    assert.equal(ended.event, "focus-end");
    assert.equal(ended.clock.mode, "break");
    assert.equal(ended.clock.breakUntil, until + 20_000 + 10 * 60_000);
    const over = stepClock(ended.clock, null, until + 20_000 + 10 * 60_000, 10);
    assert.equal(over.event, "break-end");
    assert.equal(over.clock.mode, "free");
    // ended early
    const early = stepClock(r.clock, null, t0 + 5 * 60_000, 10);
    assert.equal(early.event, "focus-stopped");
    assert.equal(early.clock.mode, "free");
    // no break wanted
    assert.equal(stepClock(r.clock, null, until, 0).clock.mode, "free");
    // a new focus during the break
    const again = stepClock(ended.clock, until + 30 * 60_000, until + 60_000, 10);
    assert.equal(again.event, "focus-start");
});

test("clock text and settings", () => {
    assert.equal(clockText(50 * 60_000), "50:00");
    assert.equal(clockText(61_500), "1:02");
    assert.equal(clockText(-5), "0:00");
    const p = normalizeStudyPrefs({ brightness: 9, warmth: -3, film: false, focusMinutes: 2, view: "desk" });
    assert.equal(p.brightness, 1.8);
    assert.equal(p.warmth, -1);
    assert.equal(p.film, false);
    assert.equal(p.focusMinutes, 5);
    assert.equal(p.view, "desk");
    assert.equal(normalizeStudyPrefs(null).breakMinutes, 10);
});

test("video files are served in parts (byte ranges), so a moving background can loop", async () => {
    const { parseRange, mediaType } = await import("../src/main/range.ts");
    assert.equal(parseRange(null, 100), null);
    assert.deepEqual(parseRange("bytes=0-", 100), { start: 0, end: 99 });
    assert.deepEqual(parseRange("bytes=10-19", 100), { start: 10, end: 19 });
    assert.deepEqual(parseRange("bytes=90-500", 100), { start: 90, end: 99 });
    assert.deepEqual(parseRange("bytes=-10", 100), { start: 90, end: 99 });
    assert.equal(parseRange("bytes=100-", 100), "bad");
    assert.equal(parseRange("bytes=5-2", 100), "bad");
    assert.equal(parseRange("items=0-1", 100), "bad");
    assert.equal(mediaType("/a/书桌旁-夜里.MP4"), "video/mp4");
    assert.equal(mediaType("/a/b.png"), "image/png");
    assert.equal(mediaType("/a/b.vmd"), null);
});

test("a study file is a room; its name drops .study", async () => {
    const { normalizeHome, roomName } = await import("../src/shared/home.ts");
    const h = normalizeHome({ rooms: [{ path: "/a/书房小样.study.json" }, { path: "/a/notes.json" }, { path: "/a/room.pmx" }] });
    assert.deepEqual(h.rooms.map((r) => r.name), ["书房小样", "room"]);
    assert.equal(roomName("/a/b.study.json"), "b");
});

test("a visit to the study is remembered: how long you stayed and what she did", async () => {
    const { isDeskActivity, noteVisitActivity, pauseVisit, resumeVisit, startVisit, visitActiveMs, visitEndText, visitStartText } = await import(
        "../src/shared/study.ts"
    );
    const MIN = 60_000;
    const t0 = Date.parse("2026-12-08T21:00:00Z");
    const v = startVisit("/a/书房小样.study.json", "书房小样", t0);
    assert.equal(visitStartText(v), "对方打开了书房「书房小样」，你在书桌前。");
    noteVisitActivity(v, "write", t0);
    noteVisitActivity(v, "tea", t0 + 20 * MIN);
    noteVisitActivity(v, "read", t0 + 20 * MIN + 15_000);
    // swiped away for ten minutes: the study pauses, that time is not hers or yours
    pauseVisit(v, t0 + 30 * MIN);
    noteVisitActivity(v, "nap", t0 + 31 * MIN);
    assert.equal(visitActiveMs(v, t0 + 40 * MIN), 30 * MIN);
    resumeVisit(v, t0 + 40 * MIN);
    noteVisitActivity(v, "read", t0 + 40 * MIN);
    noteVisitActivity(v, "stretch", t0 + 45 * MIN);
    noteVisitActivity(v, "write", t0 + 45 * MIN + 1000);
    assert.equal(visitActiveMs(v, t0 + 47 * MIN), 37 * MIN);
    assert.equal(
        visitEndText(v, t0 + 47 * MIN),
        "对方离开了书房「书房小样」，在书房陪你待了 37 分钟。你在书房里：写谱子约 22 分钟、看书约 15 分钟、喝茶。"
    );
    assert.equal(visitActiveMs(v, t0 + 60 * MIN), 37 * MIN, "ended: the time stops");
    // nothing done yet: only how long
    const short = startVisit("/a/b.study.json", "b", t0);
    assert.equal(visitEndText(short, t0 + 90_000), "对方离开了书房「b」，在书房陪你待了 2 分钟。");
    assert.equal(isDeskActivity("write"), true);
    assert.equal(isDeskActivity("toString"), false);
    assert.equal(isDeskActivity(3), false);
});
