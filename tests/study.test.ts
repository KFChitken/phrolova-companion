import assert from "node:assert/strict";
import { test } from "node:test";

import {
    activityInfo,
    activityWeight,
    anchorPose,
    blenderDir,
    blenderPoint,
    blurAt,
    blurredAtHer,
    HER_BLUR,
    nextView,
    lightToShown,
    shownToLight,
    THING_BLUR,
    THING_NEAR,
    thingLeftOut,
    thingLight,
    thingShade,
    type StudyPropLight,
    cameraPose,
    clockText,
    lengthText,
    cornerCrop,
    coverFit,
    cropFit,
    DESK_ACTIVITY_NAMES,
    herExposure,
    isNightLighting,
    LOOK_DAY,
    LOOK_NIGHT,
    lookTuning,
    herLevel,
    IDLE_CLOCK,
    isBedActivity,
    keyLight,
    lightsFor,
    normalizeStudyPrefs,
    parseStudy,
    pickActivity,
    plateUv,
    probeOf,
    roomSoundLevels,
    routeOf,
    spotOf,
    stepClock,
    studyPlaceText,
    toHerSpace,
    variantFor,
    verticalFov,
    viewFor,
    type DeskActivity,
    isUpActivity,
    type RoomActivity,
    type M4,
    type StudyLight,
    type StudyVariant,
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
    assert.equal(variantFor([{ id: "only", name: "only", hours: null, ambient: [0, 0, 0], grey: null, sounds: {}, when: null, steam: false }], 12)!.id, "only");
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

test("matched to the room: her lit side as bright as its grey ball says, where she is", () => {
    const parsed = parseStudy(
        minimal({
            variants: [
                { id: "night", name: "夜里", hours: [19, 6], ambient: [0.02, 0.03, 0.05], grey: 0.04 },
                { id: "day", name: "白天", hours: [6, 19], ambient: [0.3, 0.3, 0.3], grey: 0.46 }
            ]
        })
    );
    assert.ok("scene" in parsed);
    const [night, day] = parsed.scene.variants as [StudyVariant, StudyVariant];
    // white would show as bright as the ball over mid-grey: day full; a dark lighting dark, a little brighter than
    // strictly true, and never quite black
    near(herExposure(day, [], null, null)!, 1);
    const dark = herExposure(night, [], null, null, LOOK_DAY)!;
    assert.ok(dark > 0.04 / 0.46 && dark <= 0.3, `${dark}`);
    assert.equal(herExposure({ ...night, grey: 0.001 }, [], null, null, LOOK_DAY), 0.3);
    // the night's own lightings keep her brighter still (as Breeze picked)
    assert.ok(LOOK_NIGHT.floor > LOOK_DAY.floor);
    assert.equal(herExposure(night, [], null, null), LOOK_NIGHT.floor);
    assert.ok(herExposure({ ...night, grey: 0.2 }, [], null, null)! > herExposure({ ...night, grey: 0.2 }, [], null, null, LOOK_DAY)!);
    assert.equal(herExposure({ ...night, grey: null }, [], null, null), null);
    // where the ball was measured: over her seat, a balustrade outdoors, else the basin
    const probe = probeOf(parsed.scene)!;
    nearV(probe, [0.1, 0.2, 0.86]);
    nearV(probeOf({ kind: "deck", anchors: { 栏杆: { matrix: T(0.2, 0.4, 0) }, 座位: { matrix: T(3, 3, 0.4) } } })!, [0.2, 0.4, 1.25]);
    nearV(probeOf({ kind: "washroom", anchors: { 洗手台: { matrix: T(1, 1, 0) } } })!, [1, 1, 1.25]);
    assert.equal(probeOf({ kind: "study", anchors: {} }), null);
    // further from the lamp than the ball: darker, but only so far
    const lamp: StudyLight = { name: "台灯", type: "POINT", variant: "day", matrix: T(0.1, 0.2, 1.2), color: [1, 0.7, 0.45], energy: 40, spotSize: 1, spotBlend: 0.1, radius: 0.05 };
    const at = herExposure(day, [lamp], probe, probe)!;
    near(at, 1);
    const far = herExposure(day, [lamp], probe, [2.1, 0.2, 1.2])!;
    assert.ok(far < at && far >= at * 0.6 ** 0.7 - 1e-9, `${far} vs ${at}`);
});

test("night's lightings: night phases, lamps out, hours past midnight; not dawn, dusk or blue hour", () => {
    const v = (o: Partial<StudyVariant>): StudyVariant => ({ id: "x", name: "x", hours: null, ambient: [0, 0, 0], grey: null, sounds: {}, when: null, ...o });
    const nights: Partial<StudyVariant>[] = [
        { id: "夜里", name: "夜里", hours: [19, 6] },
        { id: "夜里_水汽", name: "夜里_水汽", hours: [19, 6], steam: true },
        { id: "熄灯", name: "熄灯", when: "asleep" },
        { id: "night", name: "夜里", hours: [19, 5], phase: "night" },
        { id: "rainNight", name: "雨夜", phase: "night", weather: "rain" },
        { id: "late", name: "深夜" }
    ];
    for (const o of nights) assert.equal(isNightLighting(v(o)), true, o.id);
    const days: Partial<StudyVariant>[] = [
        { id: "傍晚", name: "傍晚", hours: [17, 19] },
        { id: "早晨", name: "早晨", hours: [6, 10] },
        { id: "dawn", name: "清晨", hours: [5, 8], phase: "dawn" },
        { id: "blue", name: "蓝调", hours: [18, 19], phase: "blue" },
        { id: "golden", name: "黄昏", hours: [17, 18], phase: "golden" },
        { id: "rain", name: "雨天", phase: "day", weather: "rain" }
    ];
    for (const o of days) assert.equal(isNightLighting(v(o)), false, o.id);
    assert.equal(isNightLighting(null), false);
    assert.equal(lookTuning(v({ when: "asleep" })), LOOK_NIGHT);
    assert.equal(lookTuning(v({ hours: [10, 17] })), LOOK_DAY);
    assert.equal(lookTuning(null), LOOK_DAY);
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

test("studying: paused, it stays focus time with what is left; going on or adding minutes starts nothing new", () => {
    const t0 = Date.UTC(2026, 11, 9, 14, 0);
    const until = t0 + 25 * 60_000;
    const running = stepClock(IDLE_CLOCK, until, t0, 10).clock;
    const paused = stepClock(running, null, t0 + 2 * 60 * 60_000, 10, 15 * 60_000);
    assert.equal(paused.event, null);
    assert.equal(paused.clock.mode, "focus");
    assert.equal(paused.clock.pausedLeft, 15 * 60_000);
    assert.equal(paused.clock.focusUntil, t0 + 2 * 60 * 60_000 + 15 * 60_000);
    const goingOn = stepClock(paused.clock, t0 + 3 * 60 * 60_000, t0 + 2 * 60 * 60_000 + 1000, 10);
    assert.equal(goingOn.event, null);
    assert.equal(goingOn.clock.pausedLeft, null);
    const more = stepClock(goingOn.clock, t0 + 3 * 60 * 60_000 + 5 * 60_000, t0 + 2 * 60 * 60_000 + 2000, 10);
    assert.equal(more.event, null);
    // ended while paused: ended early, no break
    const stopped = stepClock(paused.clock, null, t0 + 2 * 60 * 60_000 + 1000, 10);
    assert.equal(stopped.event, "focus-stopped");
});

test("clock text and settings", () => {
    assert.equal(clockText(50 * 60_000), "50:00");
    assert.equal(clockText(61_500), "1:02");
    assert.equal(clockText(-5), "0:00");
    assert.equal(clockText(85 * 60_000 + 30_000), "1:25:30");
    assert.equal(clockText(1_999, true), "0:01");
    assert.equal(clockText(1_001), "0:02");
    assert.equal(lengthText(50 * 60), "50 分钟");
    assert.equal(lengthText(25 * 60 + 30), "25:30");
    assert.equal(lengthText(90 * 60), "1:30:00");
    // older settings were whole minutes
    const p = normalizeStudyPrefs({ brightness: 9, warmth: -3, film: false, focusMinutes: 25, breakMinutes: 0, view: "desk" });
    assert.equal(p.brightness, 1.8);
    assert.equal(p.warmth, -1);
    assert.equal(p.film, false);
    assert.equal(p.focusSeconds, 25 * 60);
    assert.equal(p.breakSeconds, 0);
    assert.equal(p.view, "desk");
    const d = normalizeStudyPrefs(null);
    assert.deepEqual([d.focusSeconds, d.breakSeconds, d.countUp, d.bells], [50 * 60, 10 * 60, false, true]);
    // to the second, a minute at least, four hours at most
    assert.equal(normalizeStudyPrefs({ focusSeconds: 1530.4 }).focusSeconds, 1530);
    assert.equal(normalizeStudyPrefs({ focusSeconds: 10 }).focusSeconds, 60);
    assert.equal(normalizeStudyPrefs({ focusSeconds: 99_999, breakSeconds: 99_999 }).focusSeconds, 4 * 3600);
    assert.equal(normalizeStudyPrefs({ breakSeconds: 99_999 }).breakSeconds, 3600);
    assert.equal(normalizeStudyPrefs({ countUp: true, bells: false }).countUp, true);
    assert.equal(normalizeStudyPrefs({ countUp: true, bells: false }).bells, false);
});

test("study record: today, the last seven days, days in a row; durations in words", async () => {
    const { addStudied, studyRecord, durationText, studiedText, dayKey } = await import("../src/shared/life.ts");
    const day = (d: number, h = 15): Date => new Date(2026, 11, d, h);
    let days = {};
    days = addStudied(days, day(3), 1800);
    days = addStudied(days, day(7), 600);
    days = addStudied(days, day(8), 3000);
    days = addStudied(days, day(9, 9), 1200);
    days = addStudied(days, day(9, 22), 1500);
    days = addStudied(days, day(9), 0);
    assert.equal(dayKey(day(9)), "2026-12-09");
    const r = studyRecord(days, day(9, 23));
    assert.equal(r.today, 2700);
    assert.equal(r.week, 600 + 3000 + 2700 + 1800);
    assert.deepEqual(r.days, [1800, 0, 0, 0, 600, 3000, 2700]);
    assert.equal(r.streak, 3);
    // today not studied yet does not break it
    assert.equal(studyRecord(days, day(10, 8)).streak, 3);
    assert.equal(studyRecord(days, day(10, 8)).today, 0);
    assert.equal(studyRecord(days, day(12)).streak, 0);
    assert.equal(durationText(25), "25 分钟");
    assert.equal(durationText(25.5), "25 分 30 秒");
    assert.equal(durationText(65), "1 小时 5 分钟");
    assert.equal(durationText(120), "2 小时");
    assert.equal(durationText(85.5), "1 小时 25 分 30 秒");
    assert.equal(studiedText(30), "不到 1 分钟");
    assert.equal(studiedText(4810), "1 小时 20 分钟");
    // only about a year is kept
    let many = {};
    for (let i = 0; i < 420; i++) many = addStudied(many, new Date(2025, 0, 1 + i, 12), 60);
    assert.equal(Object.keys(many).length, 400);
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

test("a point is found in the picture where the camera sees it", () => {
    const parsed = parseStudy(minimal());
    assert.ok("scene" in parsed);
    const view = parsed.scene.views[0]!;
    const cam = cameraPose(view.camera);
    const ahead: V3 = [cam.pos[0] + cam.forward[0] * 40, cam.pos[1] + cam.forward[1] * 40, cam.pos[2] + cam.forward[2] * 40];
    nearV([...plateUv(view, ahead)!, 0], [0.5, 0.5, 0]);
    // up is up in the picture; behind the camera is nowhere
    assert.ok(plateUv(view, [ahead[0], ahead[1] + 5, ahead[2]])![1] > 0.5);
    assert.equal(plateUv(view, [cam.pos[0] - cam.forward[0], cam.pos[1] - cam.forward[1], cam.pos[2] - cam.forward[2]]), null);
    // a point at the top edge of the field of view is at v = 1
    const t = Math.tan(verticalFov(view.camera, view.width, view.height) / 2);
    const top: V3 = [ahead[0] + cam.up[0] * 40 * t, ahead[1] + cam.up[1] * 40 * t, ahead[2] + cam.up[2] * 40 * t];
    near(plateUv(view, top)![1], 1);
    // and her left (the app's +X for this camera looking down -Z… ) is consistent with the right vector
    const right: V3 = [cam.up[1] * cam.forward[2] - cam.up[2] * cam.forward[1], cam.up[2] * cam.forward[0] - cam.up[0] * cam.forward[2], cam.up[0] * cam.forward[1] - cam.up[1] * cam.forward[0]];
    assert.ok(plateUv(view, [ahead[0] + right[0] * 5, ahead[1] + right[1] * 5, ahead[2] + right[2] * 5])![0] > 0.5);
});

test("the corner window shows a part of the picture round her, its own shape, inside the picture", () => {
    const vfov = 0.7;
    const c = cropFit(1920, 1080, 320, 240, vfov, [0.4, 0.45], 0.6);
    near(c.scale[1], 0.6);
    // 4:3 out of a 16:9 picture
    near((c.scale[0] * 1920) / (c.scale[1] * 1080), 4 / 3);
    near(c.offset[0], 0.4 - c.scale[0] / 2);
    near(c.offset[1], 0.45 - 0.3);
    near(c.fov, vfov);
    // the squeezed camera puts the part's edges at the window's edges
    const [sx, sy, tx, ty] = c.clip;
    near(sx * (2 * c.offset[0] - 1) + tx, -1);
    near(sx * (2 * (c.offset[0] + c.scale[0]) - 1) + tx, 1);
    near(sy * (2 * c.offset[1] - 1) + ty, -1);
    near(sy * (2 * (c.offset[1] + c.scale[1]) - 1) + ty, 1);
    // near an edge it moves inside; too tall for the picture, it shrinks to fit
    const edge = cropFit(1920, 1080, 320, 240, vfov, [0.02, 0.98], 0.5);
    near(edge.offset[0], 0);
    near(edge.offset[1] + edge.scale[1], 1);
    const tall = cropFit(1920, 1080, 320, 240, vfov, [0.5, 0.5], 1.5);
    near(tall.scale[1], 1);
    near(tall.offset[1], 0);
});

test("the corner window frames her from the floor to above her head", () => {
    const parsed = parseStudy(minimal());
    assert.ok("scene" in parsed);
    const view = parsed.scene.views[0]!;
    const seat = anchorPose(parsed.scene.anchors["座位"]!).pos;
    const crop = cornerCrop(view, seat, 0);
    const head = plateUv(view, [seat[0], seat[1] + 0.85 * 12.5, seat[2]])!;
    const floor = plateUv(view, [seat[0], 0, seat[2]])!;
    assert.ok(crop.height > Math.min(1, head[1]) - Math.max(0, floor[1]));
    const fit = cropFit(view.width, view.height, 320, 240, 0.6, crop.center, crop.height);
    // her head inside; the floor too, or the picture's bottom when the floor is below it
    assert.ok(fit.offset[1] <= Math.max(0, floor[1]) && fit.offset[1] + fit.scale[1] >= head[1], "head and floor inside");
    assert.ok(fit.offset[0] <= head[0] && fit.offset[0] + fit.scale[0] >= head[0], "her inside");
});

test("the corner window frames her on her feet from the floor to above her head (the washroom's basin, the shower)", () => {
    const parsed = parseStudy(minimal());
    assert.ok("scene" in parsed);
    const view = parsed.scene.views[0]!;
    // the mark on the floor where she stands
    const seat = anchorPose(parsed.scene.anchors["座位"]!).pos;
    const mark: [number, number, number] = [seat[0], 0, seat[2]];
    const crop = cornerCrop(view, mark, 0, true);
    const head = plateUv(view, [mark[0], 1.75 * 12.5, mark[2]])!;
    const knees = plateUv(view, [mark[0], 0.5 * 12.5, mark[2]])!;
    const fit = cropFit(view.width, view.height, 320, 240, 0.6, crop.center, crop.height);
    assert.ok(fit.offset[1] + fit.scale[1] >= Math.min(1, head[1]), "her head inside");
    assert.ok(fit.offset[1] <= Math.max(0, knees[1]), "her legs inside");
    assert.ok(fit.offset[0] <= head[0] && fit.offset[0] + fit.scale[0] >= head[0], "her inside");
    // (framed as if she sat there, only her middle: what the washroom's corner window showed)
    assert.ok(crop.height > cornerCrop(view, mark, 0).height);
});

test("the room's sounds: each lighting says how loud each is; hers are lists; files stay in the folder", () => {
    const parsed = parseStudy(
        minimal({
            variants: [
                { id: "night", name: "夜里", hours: [19, 6], ambient: [0.02, 0.03, 0.05], sounds: { rain: 0.9, clock: 0.5, gone: 1, sea: 0 } },
                { id: "day", name: "白天", hours: [6, 19], ambient: [0.3, 0.3, 0.3], sounds: { sea: 0.7, clock: 2 } }
            ],
            sounds: {
                room: { rain: "sounds/rain.flac", clock: { file: "sounds/clock.flac", gain: 0.5 }, sea: "sounds/sea.flac", bad: "../x.flac" },
                her: { pen: "sounds/pen.flac", page: ["sounds/page-1.flac", "sounds/page-2.flac", "/etc/passwd"], cupUp: [], nope: "sounds/x.flac" }
            }
        })
    );
    assert.ok("scene" in parsed);
    const { scene, warnings } = parsed;
    assert.deepEqual(Object.keys(scene.sounds!.room).sort(), ["clock", "rain", "sea"]);
    assert.ok(warnings.some((w) => w.includes("bad")));
    assert.deepEqual(scene.sounds!.her, { pen: ["sounds/pen.flac"], page: ["sounds/page-1.flac", "sounds/page-2.flac"] });
    const night = scene.variants.find((v) => v.id === "night")!;
    const day = scene.variants.find((v) => v.id === "day")!;
    assert.deepEqual(roomSoundLevels(scene.sounds, night), { rain: 0.9, clock: 0.25 });
    assert.deepEqual(roomSoundLevels(scene.sounds, day), { sea: 0.7, clock: 0.5 });
    assert.deepEqual(roomSoundLevels(null, night), {});
    // a room without sounds is quiet
    const quiet = parseStudy(minimal());
    assert.ok("scene" in quiet);
    assert.equal(quiet.scene.sounds, null);
});

test("the corner window and the study's sounds are remembered; nonsense is put right", async () => {
    const { normalizeHome, DEFAULT_STUDY_SOUNDS } = await import("../src/shared/home.ts");
    const d = normalizeHome({});
    assert.equal(d.studyCorner, true);
    assert.equal(d.cornerAway, true);
    assert.equal(d.studyCornerBounds, null);
    assert.deepEqual(d.studySounds, DEFAULT_STUDY_SOUNDS);
    const h = normalizeHome({
        studyCorner: false,
        cornerAway: false,
        studyCornerBounds: { x: 1200.4, y: 700, width: 5000, height: 100 },
        studySounds: { on: false, room: 3, her: -1, music: 0.2, musicOn: false },
        studyMusicFolder: "/Users/x/Music/lofi"
    });
    assert.equal(h.studyCorner, false);
    assert.equal(h.cornerAway, false);
    assert.equal(normalizeHome({ cornerAway: "no" }).cornerAway, true);
    assert.deepEqual(h.studyCornerBounds, { x: 1200, y: 700, width: 720, height: 150 });
    assert.deepEqual(h.studySounds, { on: false, room: 1, her: 0, music: 0.2, musicOn: false, mix: {} });
    assert.equal(h.studyMusicFolder, "/Users/x/Music/lofi");
    assert.equal(normalizeHome({ studyCornerBounds: { x: "a", y: 1, width: 300, height: 200 } }).studyCornerBounds, null);
});

test("a bedroom: a file with a bed is one; its lamps-out lighting is for when she sleeps at night", async () => {
    const { BED_ACTIVITY_NAMES, ROOM_KINDS } = await import("../src/shared/study.ts");
    const bedroom = (extra: Record<string, unknown> = {}): Record<string, unknown> =>
        minimal({
            name: undefined,
            variants: [
                { id: "night", name: "夜里", hours: [19, 6], ambient: [0.02, 0.03, 0.05] },
                { id: "day", name: "白天", hours: [6, 19], ambient: [0.3, 0.3, 0.3] },
                { id: "dark", name: "熄灯", hours: [0, 24], when: "asleep", ambient: [0.01, 0.01, 0.02] }
            ],
            anchors: { 座位: { matrix: T(0.1, 0.2, 0.46) }, 床: { matrix: T(-1, 1, 0.6) }, 枕头: { matrix: T(-1, 1.7, 0.7) } },
            ...extra
        });
    const parsed = parseStudy(bedroom());
    assert.ok("scene" in parsed);
    const scene = parsed.scene;
    assert.equal(scene.kind, "bedroom");
    assert.equal(scene.name, ROOM_KINDS.bedroom.label);
    const dark = scene.variants.find((v) => v.id === "dark")!;
    assert.equal(dark.when, "asleep");
    assert.equal(dark.hours, null, "a lighting for a moment has no hours");
    // by the clock it is never picked; asleep at night it is, asleep in the day it is not
    assert.equal(variantFor(scene.variants, 23)!.id, "night");
    assert.equal(variantFor(scene.variants, 23, true)!.id, "dark");
    assert.equal(variantFor(scene.variants, 3, true)!.id, "dark");
    assert.equal(variantFor(scene.variants, 14, true)!.id, "day");
    // a room without that lighting stays in the night's
    const plain = parseStudy(minimal());
    assert.ok("scene" in plain);
    assert.equal(plain.scene.kind, "study");
    assert.equal(variantFor(plain.scene.variants, 23, true)!.id, "night");
    // said outright in the file, and a bedroom without a bed says so
    const said = parseStudy(minimal({ kind: "bedroom" }));
    assert.ok("scene" in said);
    assert.equal(said.scene.kind, "bedroom");
    assert.ok(said.warnings.some((w) => w.includes("床")));
    const study = parseStudy(bedroom({ kind: "study" }));
    assert.ok("scene" in study);
    assert.equal(study.scene.kind, "study");
    assert.deepEqual(BED_ACTIVITY_NAMES, ["sleep", "lie"]);
});

test("in her bedroom she goes to bed late at night and sleeps on; in the study never", () => {
    let seed = 7;
    const rand = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const count = (hour: number, kind: "study" | "bedroom", n = 400): Record<string, number> => {
        const out: Record<string, number> = {};
        const recent: string[] = [];
        for (let i = 0; i < n; i++) {
            const a = pickActivity<RoomActivity>(hour, "free", recent as RoomActivity[], () => true, rand, kind);
            out[a] = (out[a] ?? 0) + 1;
            recent.push(a);
        }
        return out;
    };
    const study = count(1, "study");
    assert.equal(study["sleep"] ?? 0, 0);
    assert.equal(study["lie"] ?? 0, 0);
    // past midnight: mostly asleep (and asleep she may sleep on: the same twice running)
    const night = count(1, "bedroom");
    assert.ok((night["sleep"] ?? 0) > 200, JSON.stringify(night));
    assert.ok(pickActivity<RoomActivity>(1, "free", ["sleep"], (a) => a === "sleep" || a === "write", () => 0.99, "bedroom") === "sleep");
    // in the morning she is up: no sleeping, her diary at the dressing table now and then
    const morning = count(10, "bedroom");
    assert.equal(morning["sleep"] ?? 0, 0);
    assert.ok((morning["write"] ?? 0) > 0);
    // where she cannot go (no bed marked) she does not
    for (let i = 0; i < 100; i++) assert.ok(!isBedActivity(pickActivity<RoomActivity>(1, "free", [], (a) => !isBedActivity(a), rand, "bedroom")));
    // said the bedroom's way, for the chat and her memory
    assert.equal(activityInfo("write", "bedroom").doing, "在梳妆台前改谱子");
    assert.equal(activityInfo("write", "study").label, "写谱子");
    assert.equal(spotOf("sleep"), "bed");
    assert.equal(spotOf("tea"), "desk");
    assert.ok(studyPlaceText("卧室", "sleep", "free", "bedroom").includes("睡着了"));
    assert.equal(studyPlaceText("", "lie", "free", "bedroom"), "卧室，躺在床上望着天花板发呆");
});

test("a visit to the bedroom is remembered the bedroom's way", async () => {
    const { noteVisitActivity, startVisit, visitEndText, visitStartText, isRoomActivity } = await import("../src/shared/study.ts");
    const MIN = 60_000;
    const t0 = Date.parse("2026-12-09T04:00:00Z");
    const v = startVisit("/a/卧室.study.json", "弗洛洛的卧室", t0, "bedroom");
    assert.equal(visitStartText(v), "对方打开了卧室「弗洛洛的卧室」，你在梳妆台前。");
    noteVisitActivity(v, "lie", t0);
    assert.equal(visitStartText(v), "对方打开了卧室「弗洛洛的卧室」，你在床上。");
    noteVisitActivity(v, "sleep", t0 + 5 * MIN);
    assert.equal(visitEndText(v, t0 + 45 * MIN), "对方离开了卧室「弗洛洛的卧室」，在卧室陪你待了 45 分钟。你在卧室里：睡觉约 40 分钟、躺着发呆约 5 分钟。");
    assert.equal(isRoomActivity("sleep"), true);
    assert.equal(isRoomActivity("write"), true);
    // up from her desk counts too (her violin, a new record, the window)
    assert.equal(isRoomActivity("violin"), true);
    assert.equal(isRoomActivity("bedread"), false);
});

test("the view follows her to where she is: kept when it shows her well, else the nearest that does", () => {
    const view = (id: string, x: number, y: number, z: number) => ({
        id,
        camera: { matrix: lookAlongY(x, y, z), lens: 30, sensorWidth: 36, sensorHeight: 24, sensorFit: "AUTO" as const },
        width: 1920,
        height: 1080
    });
    // all three look along Blender +Y (the app's -Z): the door far back, one near the bed, one near the desk
    const door = view("door", 0, -6, 1.3);
    const bedside = view("bedside", -1, -0.5, 1.2);
    const desk = view("desk", 1.5, -1, 1.2);
    const bedAt = blenderPoint([-1, 1, 0.8]);
    const deskAt = blenderPoint([1.5, 1, 1]);
    const views = [door, bedside, desk];
    assert.equal(viewFor(views, bedAt, door)!.id, "bedside", "the door is too far: cut to the bed");
    assert.equal(viewFor(views, deskAt, bedside)!.id, "desk", "the bedside camera does not show the desk");
    assert.equal(viewFor(views, deskAt, desk)!.id, "desk");
    // nothing shows her: stay
    assert.equal(viewFor(views, blenderPoint([0, -20, 1]), bedside)!.id, "bedside");
    // at the edge of a near view: her chest is in it, half of her is not
    const near = view("near", 0, -2, 1.3);
    const side = view("side", 0.9, -1.5, 1.2);
    const chest = blenderPoint([0.9, 0, 1]);
    const body = [chest, blenderPoint([1.2, 0, 1]), blenderPoint([0.6, 0, 1]), blenderPoint([0.9, 0, 1.2])];
    assert.equal(viewFor([near, side], chest, near)!.id, "near", "one point: in the picture");
    assert.equal(viewFor([near, side], body, near)!.id, "side", "her whole body: the near view would cut her in half");
    assert.equal(viewFor([near, side], body, side)!.id, "side");
    // a close view: her side nearest the camera is below its picture, which is fine (left to right she is in it)
    assert.equal(viewFor([side], [chest, blenderPoint([0.9, -1.2, 0.2])], side)!.id, "side");
});

test("a close view focused on another place does not show her there: the view moves on from it, and 换个角度 passes over it", () => {
    const view = (id: string, x: number, y: number, z: number, dof: { focus?: number; fstop?: number } = {}) => ({
        id,
        camera: { matrix: lookAlongY(x, y, z), lens: 38, sensorWidth: 36, sensorHeight: 24, sensorFit: "AUTO" as const, ...dof },
        width: 1920,
        height: 1080
    });
    // all look along Blender +Y: a close view focused a metre ahead at f/2; two wider ones, sharp all over
    const close = view("close", 0, 0, 1.3, { focus: 1, fstop: 2 });
    const wide = view("wide", 0.3, -1, 1.3);
    const other = view("other", -0.3, -1, 1.3);
    const near = blenderPoint([0, 1, 1.3]);
    const far = blenderPoint([0, 5, 1.3]);
    // five metres off its picture is 1.7% of its width blurred (a metre off: sharp)
    assert.ok(blurAt(close.camera, 5) > HER_BLUR && blurAt(close.camera, 1.3) < HER_BLUR);
    assert.equal(blurredAtHer(close, [near]), false);
    assert.equal(blurredAtHer(close, [far]), true);
    assert.equal(blurredAtHer(wide, [far]), false, "no depth of field: sharp everywhere");
    assert.equal(blurredAtHer(close, [blenderPoint([6, 5, 1.3])]), false, "she is not in its picture: nothing of her to blur");
    // the view that shows her: the close one where it is focused, not across the room (though it is the nearest)
    assert.equal(viewFor([close, wide], near, null)!.id, "close");
    assert.equal(viewFor([close, wide], far, close)!.id, "wide");
    assert.equal(viewFor([close, wide], far, null)!.id, "wide");
    // the button: the next view in the room's order, but not the blurred one; no other: the one you are on
    assert.equal(nextView([wide, close, other], wide, [near]).id, "close");
    assert.equal(nextView([wide, close, other], wide, [far]).id, "other");
    assert.equal(nextView([wide, close, other], other, [far]).id, "wide");
    assert.equal(nextView([wide, close], wide, [far]).id, "wide");
    assert.equal(nextView([wide], wide, [near]).id, "wide");
});

test("the mixer: the room's sounds have names, your own levels are kept, a soundtrack's mp3 and flac are one piece each", async () => {
    const { pickAudio, audioName, normalizeHome } = await import("../src/shared/home.ts");
    assert.deepEqual(
        pickAudio([
            "/m/Soundtrack/mp3/02 Petrichor.mp3",
            "/m/Soundtrack/flac/02 Petrichor.flac",
            "/m/Soundtrack/mp3/10 Night Walk.mp3",
            "/m/Soundtrack/mp3/1 Opening.mp3",
            "/m/Soundtrack/cover.jpg"
        ]),
        ["/m/Soundtrack/mp3/1 Opening.mp3", "/m/Soundtrack/flac/02 Petrichor.flac", "/m/Soundtrack/mp3/10 Night Walk.mp3"]
    );
    assert.equal(audioName("C:\\声音\\壁炉.wav"), "壁炉");
    const h = normalizeHome({ studySoundFolder: "/声音", studySounds: { mix: { "room:rain": 2, "mine:壁炉": 0.4, junk: 1, "room:sea": "x" } } });
    assert.equal(h.studySoundFolder, "/声音");
    assert.deepEqual(h.studySounds.mix, { "room:rain": 1, "mine:壁炉": 0.4 });
    assert.deepEqual(normalizeHome({}).studySounds.mix, {});
    const parsed = parseStudy(minimal({ sounds: { room: { rain: "sounds/rain.ogg", fire: { file: "f.ogg", label: "小火炉" }, hum: "h.ogg" } } }));
    assert.ok("scene" in parsed);
    assert.deepEqual(
        Object.values(parsed.scene.sounds?.room ?? {}).map((s) => s.label),
        ["雨", "小火炉", "hum"]
    );
});

test("every sound on its own: hers and the bell in the mix, and folders the room brings for music and sounds", async () => {
    const { normalizeHome } = await import("../src/shared/home.ts");
    const { herMixKey, HER_MIX, BELL_MIX, HER_SOUNDS } = await import("../src/shared/study.ts");
    // each of her sounds has a slider; the cup and the book are one each
    assert.equal(herMixKey("cupUp"), "her:cup");
    assert.equal(herMixKey("cupDown"), "her:cup");
    assert.equal(herMixKey("bookDown"), "her:book");
    assert.equal(herMixKey("chime"), "her:chime");
    assert.deepEqual(HER_SOUNDS.filter((k) => !HER_MIX.some((g) => g.kinds.includes(k))), []);
    assert.equal(BELL_MIX, "her:bell");
    const h = normalizeHome({ studySounds: { mix: { "her:page": 0.3, "her:bell": 0, "her:": 1 } } });
    assert.deepEqual(h.studySounds.mix, { "her:page": 0.3, "her:bell": 0 });
    // the folders, kept as written (the app reads them from beside the room file)
    const parsed = parseStudy(minimal({ sounds: { music: "../../ChillWithYou/音乐", mine: " ~/声音 ", her: { page: "p.ogg" } } }));
    assert.ok("scene" in parsed);
    assert.equal(parsed.scene.sounds?.music, "../../ChillWithYou/音乐");
    assert.equal(parsed.scene.sounds?.mine, "~/声音");
    // a room with only its folders still has sounds
    const bare = parseStudy(minimal({ sounds: { music: "音乐" } }));
    assert.ok("scene" in bare);
    assert.deepEqual(bare.scene.sounds, { room: {}, her: {}, music: "音乐", mine: null, bells: {} });
    const none = parseStudy(minimal({ sounds: {} }));
    assert.ok("scene" in none);
    assert.equal(none.scene.sounds, null);
});

test("timer bells a room brings: picked by name, the first by default, the clock otherwise", async () => {
    const { bellOf, CLOCK_BELL } = await import("../src/shared/study.ts");
    const parsed = parseStudy(
        minimal({ sounds: { bells: { A: { start: "s/a1.wav", end: "s/a2.wav" }, B: "s/b.wav", 钟声: "s/x.wav", C: { end: "s/c.wav" }, D: "../out.wav" } } })
    );
    assert.ok("scene" in parsed);
    const sounds = parsed.scene.sounds;
    assert.deepEqual(sounds?.bells, { A: { start: "s/a1.wav", end: "s/a2.wav" }, B: { start: "s/b.wav", end: null } });
    assert.equal(parsed.warnings.filter((w) => w.includes("提示铃")).length, 3);
    assert.equal(bellOf(sounds ?? null, null), "A");
    assert.equal(bellOf(sounds ?? null, "B"), "B");
    assert.equal(bellOf(sounds ?? null, CLOCK_BELL), CLOCK_BELL);
    assert.equal(bellOf(sounds ?? null, "gone"), "A");
    assert.equal(bellOf(null, "A"), CLOCK_BELL);
    assert.equal(normalizeStudyPrefs({ bell: "B" }).bell, "B");
    assert.equal(normalizeStudyPrefs({}).bell, null);
});

test("at a dressing table: her hair at the mirror, combing it (mostly before bed) and her flowers; never at a study desk", () => {
    for (const a of ["hair", "comb", "flowers"] as const) {
        assert.equal(activityWeight(a, 22, "free", "study"), 0);
        assert.ok(activityWeight(a, 22, "free", "bedroom") > 0);
    }
    assert.ok(activityWeight("comb", 22, "free", "bedroom") > activityWeight("comb", 14, "free", "bedroom"));
    assert.equal(activityInfo("write", "bedroom").label, "改谱子");
});

test("a room's old model setting is still read (it moves to config.json)", () => {
    assert.equal(normalizeStudyPrefs({ model: "/a/睡衣.pmx" }).model, "/a/睡衣.pmx");
    assert.equal(normalizeStudyPrefs({ model: 3 }).model, null);
});

test("a washroom: a file with a basin and no seat is one; its steamy lightings are only for after a shower", async () => {
    const { ROOM_KINDS, anchorOf } = await import("../src/shared/study.ts");
    const washroom = (extra: Record<string, unknown> = {}): Record<string, unknown> =>
        minimal({
            name: undefined,
            variants: [
                { id: "night", name: "夜里", hours: [19, 6], ambient: [0.02, 0.03, 0.05] },
                { id: "night_steam", name: "夜里_水汽", hours: [19, 6], ambient: [0.03, 0.03, 0.05], steam: true },
                { id: "day", name: "白天", hours: [6, 19], ambient: [0.3, 0.3, 0.3] },
                { id: "day_steam", name: "白天_水汽", hours: [6, 19], ambient: [0.32, 0.32, 0.32], steam: true }
            ],
            anchors: { 洗手台: { matrix: T(1, 0.9, 0) }, 水池: { matrix: T(1, 1.2, 0.84) }, 淋浴: { matrix: T(-1.2, 1.1, 0.06) }, 花洒: { matrix: T(-1.2, 1.4, 2.1) } },
            ...extra
        });
    const parsed = parseStudy(washroom());
    assert.ok("scene" in parsed, JSON.stringify(parsed));
    const scene = parsed.scene;
    assert.equal(scene.kind, "washroom");
    assert.equal(scene.name, ROOM_KINDS.washroom.label);
    assert.ok(anchorOf(scene, "sink") && anchorOf(scene, "basin") && anchorOf(scene, "shower") && anchorOf(scene, "showerhead"));
    // by the clock: the plain lightings only; steamy: the hour's steamed-up twin
    assert.equal(variantFor(scene.variants, 23)!.id, "night");
    assert.equal(variantFor(scene.variants, 12)!.id, "day");
    assert.equal(variantFor(scene.variants, 23, false, true)!.id, "night_steam");
    assert.equal(variantFor(scene.variants, 12, false, true)!.id, "day_steam");
    // a room without steamy pictures stays plain
    const plain = parseStudy(minimal());
    assert.ok("scene" in plain);
    assert.equal(variantFor(plain.scene.variants, 23, false, true)!.id, "night");
    // no basin marked: it cannot be one; no shower: it can, with a word about it
    const noSink = parseStudy(washroom({ kind: "washroom", anchors: { 淋浴: { matrix: T(-1.2, 1.1, 0.06) } } }));
    assert.ok("error" in noSink && noSink.error.includes("洗手台"));
    const noShower = parseStudy(washroom({ anchors: { 洗手台: { matrix: T(1, 0.9, 0) } } }));
    assert.ok("scene" in noShower);
    assert.equal(noShower.scene.kind, "washroom");
    assert.ok(noShower.warnings.some((w) => w.includes("淋浴")));
    // a seat makes it a study unless the file says otherwise
    const withSeat = parseStudy(washroom({ anchors: { 座位: { matrix: T(0.1, 0.2, 0.46) }, 洗手台: { matrix: T(1, 0.9, 0) } } }));
    assert.ok("scene" in withSeat);
    assert.equal(withSeat.scene.kind, "study");
});

test("in her washroom: everyday things at the basin, a shower now and then (behind frosted glass, dressed), never a desk", async () => {
    const { WASH_ACTIVITY_NAMES, isStandingSpot } = await import("../src/shared/study.ts");
    let seed = 11;
    const rand = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const count = (hour: number, can: (a: RoomActivity) => boolean = () => true, n = 400): Record<string, number> => {
        const out: Record<string, number> = {};
        const recent: RoomActivity[] = [];
        for (let i = 0; i < n; i++) {
            const a = pickActivity<RoomActivity>(hour, "free", recent, can, rand, "washroom");
            out[a] = (out[a] ?? 0) + 1;
            recent.push(a);
            if (recent.length > 6) recent.shift();
        }
        return out;
    };
    const evening = count(21);
    for (const a of Object.keys(evening)) assert.ok((WASH_ACTIVITY_NAMES as string[]).includes(a), `${a} in a washroom`);
    assert.ok((evening["shower"] ?? 0) > 0, JSON.stringify(evening));
    assert.ok((evening["brush"] ?? 0) > 0, JSON.stringify(evening));
    // when she cannot (just showered, no shower marked, you studying elsewhere) she does not
    assert.equal(count(21, (a) => a !== "shower")["shower"] ?? 0, 0);
    // where she is for each
    assert.equal(spotOf("shower"), "shower");
    assert.equal(spotOf("brush"), "sink");
    assert.equal(spotOf("wipe"), "sink");
    assert.ok(isStandingSpot("sink") && isStandingSpot("shower") && !isStandingSpot("desk") && !isStandingSpot("bed"));
    // what the chat is told in the shower: dressed, the door shut, you outside, nothing about her body, nothing flirty
    const text = studyPlaceText("", "shower", "free", "washroom");
    for (const w of ["穿着衣服", "打不开", "磨砂", "不谈身体", "不暧昧", "冷下来"]) assert.ok(text.includes(w), `${w}: ${text}`);
    assert.ok(activityInfo("brush", "washroom").label.length > 0);
    assert.ok(activityInfo("shower", "washroom").doing.includes("磨砂"));
});

test("her songbook: one file a song, the vocals-only one first; the folder is kept with the home settings", async () => {
    const { songbook, normalizeHome } = await import("../src/shared/home.ts");
    assert.deepEqual(songbook(["/歌/Reveries in the Crimson Beyond.flac", "/歌/Reveries in the Crimson Beyond-只有人声.wav", "/歌/绿袖子.wav"]), [
        "/歌/Reveries in the Crimson Beyond-只有人声.wav",
        "/歌/绿袖子.wav"
    ]);
    assert.deepEqual(songbook(["/歌/a-只有人声.wav", "/歌/a.mp3"]), ["/歌/a-只有人声.wav"]);
    assert.deepEqual(songbook([]), []);
    assert.equal(normalizeHome({}).songFolder, null);
    assert.equal(normalizeHome({ songFolder: "/Users/b/歌本" }).songFolder, "/Users/b/歌本");
    assert.equal(normalizeHome({ songFolder: 3 }).songFolder, null);
});

test("a study's rainy lightings: shown when it rains in their hours; the night stays the night; a day or two of rain a week", async () => {
    const { rainyDay } = await import("../src/shared/study.ts");
    const v = (id: string, hours: [number, number] | null, weather: "rain" | null = null): StudyVariant =>
        ({ id, name: id, hours, ambient: [0, 0, 0], grey: null, sounds: {}, when: null, steam: false, weather }) as StudyVariant;
    const variants = [v("morning", [6, 10]), v("noon", [10, 17]), v("dusk", [17, 19]), v("night", [19, 6]), v("wet_morning", [6, 10], "rain"), v("wet_noon", [10, 17], "rain")];
    assert.equal(variantFor(variants, 12)!.id, "noon");
    assert.equal(variantFor(variants, 12, false, false, null, true)!.id, "wet_noon");
    assert.equal(variantFor(variants, 7, false, false, null, true)!.id, "wet_morning");
    // no rainy twin for the hour: the dry one
    assert.equal(variantFor(variants, 18, false, false, null, true)!.id, "dusk");
    assert.equal(variantFor(variants, 23, false, false, null, true)!.id, "night");
    // a rainy one for any hour: whenever it rains
    assert.equal(variantFor([v("night", null), v("wet", null, "rain")], 23, false, false, null, true)!.id, "wet");
    assert.equal(variantFor([v("night", null), v("wet", null, "rain")], 23)!.id, "night");
    // never a rainy one when it is dry
    for (let h = 0; h < 24; h++) assert.ok(!variantFor(variants, h)!.id.startsWith("wet"), String(h));
    // the same days each time; every week one or two; Monday to Sunday counted locally
    let weeks = 0;
    for (let w = 0; w < 52; w++) {
        let days = 0;
        for (let d = 0; d < 7; d++) {
            const date = new Date(2027, 0, 4 + w * 7 + d, 9);
            const wet = rainyDay(date);
            assert.equal(rainyDay(new Date(2027, 0, 4 + w * 7 + d, 22)), wet);
            if (wet) days++;
        }
        assert.ok(days >= 1 && days <= 2, `week ${w}: ${days}`);
        if (days === 2) weeks++;
    }
    assert.ok(weeks > 10 && weeks < 42, String(weeks));
    assert.equal(normalizeStudyPrefs({}).rain, "auto");
    assert.equal(normalizeStudyPrefs({ rain: "on" }).rain, "on");
    assert.equal(normalizeStudyPrefs({ rain: "maybe" }).rain, "auto");
});

test("up from her desk in the study: the window and the gramophone on a break and now and then, never in a focus", () => {
    let seed = 11;
    const rand = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const count = (mode: "free" | "focus" | "break", hour = 15, kind: "study" | "bedroom" = "study", n = 600): Record<string, number> => {
        const out: Record<string, number> = {};
        const recent: RoomActivity[] = [];
        for (let i = 0; i < n; i++) {
            const a = pickActivity<RoomActivity>(hour, mode, recent, () => true, rand, kind);
            out[a] = (out[a] ?? 0) + 1;
            recent.push(a);
            if (recent.length > 6) recent.shift();
        }
        return out;
    };
    const up = (c: Record<string, number>): number => Object.entries(c).filter(([a]) => isUpActivity(a as RoomActivity)).reduce((n, [, k]) => n + k, 0);
    // a focus: never up; a break: up about every other time; otherwise now and then
    assert.equal(up(count("focus")), 0);
    const onBreak = count("break");
    assert.ok(up(onBreak) > 250, JSON.stringify(onBreak));
    const free = count("free");
    assert.ok(up(free) > 0 && up(free) < 300, JSON.stringify(free));
    // no violin late at night; never up from the bedroom's dressing table
    assert.equal(count("break", 1)["violin"] ?? 0, 0);
    assert.equal(up(count("break", 15, "bedroom")), 0);
    // where she goes for each, said the study's way
    assert.equal(spotOf("lookout"), "sill");
    assert.equal(spotOf("record"), "gramophone");
    assert.equal(activityInfo("record", "study").label, "换唱片");
    assert.ok(studyPlaceText("书房", "lookout", "free").includes("窗"));
});

test("her way to a spot: the marked turns on it, in order, in the app's space", () => {
    const scene = {
        anchors: {
            "路·唱片机·2": { matrix: T(1.3, 0.4, 0) },
            "路·唱片机·1": { matrix: T(0.4, 0.32, 0) },
            "路·唱片机·10": { matrix: T(1.5, 0.6, 0) },
            "路·唱片机·x": { matrix: T(9, 9, 0) },
            "路·窗前·1": { matrix: T(0, 1, 0) },
            唱片机: { matrix: T(1.6, 0.76, 0) }
        }
    };
    const way = routeOf(scene, "唱片机");
    assert.equal(way.length, 3);
    // Blender (x, y, z) → app (-x, z, -y) × 12.5
    nearV(way[0]!, [-0.4 * 12.5, 0, -0.32 * 12.5]);
    nearV(way[1]!, [-1.3 * 12.5, 0, -0.4 * 12.5]);
    nearV(way[2]!, [-1.5 * 12.5, 0, -0.6 * 12.5]);
    assert.deepEqual(routeOf(scene, "小提琴"), []);
});

test("a room says how her shadow falls on its stand-ins: on every face unless it asks for the nearest one only", () => {
    const plain = parseStudy(minimal());
    const nearest = parseStudy(minimal({ proxyShadow: "nearest" }));
    const odd = parseStudy(minimal({ proxyShadow: "closest" }));
    assert.ok("scene" in plain && "scene" in nearest && "scene" in odd);
    assert.equal(plain.scene.proxyShadow, "stacked");
    assert.equal(nearest.scene.proxyShadow, "nearest");
    assert.equal(odd.scene.proxyShadow, "stacked");
});

test("a camera's focus comes with its f-stop; the picture is blurred away from where it is focused", () => {
    const view = (minimal()["views"] as Record<string, unknown>[])[0]!;
    const cam = view["camera"] as Record<string, unknown>;
    const parsed = parseStudy(
        minimal({
            views: [
                { ...view, camera: { ...cam, lens: 38, focus: 1.6, fstop: 2 } },
                { ...view, id: "b", camera: { ...cam, focus: 1.6 } },
                { ...view, id: "c", camera: { ...cam, focus: -1, fstop: 2 } }
            ]
        })
    );
    assert.ok("scene" in parsed);
    const [a, b, c] = parsed.scene.views.map((v) => v.camera);
    assert.equal(a!.focus, 1.6);
    assert.equal(a!.fstop, 2);
    assert.equal(b!.focus, undefined);
    assert.equal(c!.fstop, undefined);
    // sharp where it is focused, more and more blurred behind; a 38 mm lens at f/2 focused at 1.6 m blurs a point
    // 4.7 m away over 0.31 mm of its 36 mm sensor: too much to draw her things sharp there
    near(blurAt(a!, 1.6), 0);
    near(blurAt(a!, 4.7), 0.00847, 1e-4);
    assert.ok(blurAt(a!, 4.7) > THING_BLUR && blurAt(a!, 1.8) < THING_BLUR);
    assert.ok(blurAt(a!, 8) > blurAt(a!, 4.7));
    // a camera without depth of field blurs nothing
    assert.equal(blurAt(b!, 4.7), 0);
});

test("her things lying out of focus are left out of the picture only in a room that measured the light where they rest", () => {
    const view = (minimal()["views"] as Record<string, unknown>[])[0]!;
    const views = [{ ...view, camera: { ...(view["camera"] as Record<string, unknown>), lens: 38, focus: 1.6, fstop: 2 } }];
    const side = [0.1, 0.1, 0.1];
    const cup = { name: "杯子", at: [0.4, -0.2, 0.8], lights: { night: { key: null, all: [side, side, side, side, side, side] } } };
    const plain = parseStudy(minimal({ views }));
    const seated = parseStudy(minimal({ views, propLight: [cup] }));
    assert.ok("scene" in plain && "scene" in seated);
    const cam = seated.scene.views[0]!.camera;
    assert.ok(blurAt(cam, 4.7) > THING_BLUR && blurAt(cam, 1.8) < THING_BLUR);
    // a room that measured nothing (every room before this one could) draws them wherever they lie, as it always has
    assert.equal(thingLeftOut(plain.scene, "杯子", plain.scene.views[0]!.camera, 4.7), false);
    // the room that measured the light where her cup rests: no cup where its picture is blurred, the cup where it is sharp
    assert.equal(thingLeftOut(seated.scene, "杯子", cam, 4.7), true);
    assert.equal(thingLeftOut(seated.scene, "杯子", cam, 1.8), false);
    // (in whatever lighting: it is the room's picture that is blurred there), and only what it measured
    assert.equal(thingLeftOut(seated.scene, "书", cam, 4.7), false);
});

test("the light where her things rest: only what was measured in full, for lightings and lamps the room has", () => {
    const side = [0.1, 0.1, 0.1];
    const six = [side, side, side, side, side, side];
    const parsed = parseStudy(
        minimal({
            lights: [{ name: "灯笼", type: "POINT", variant: "night", matrix: T(1, 0, 1), color: [1, 0.6, 0.3], energy: 9 }],
            propLight: [
                { name: "杯子", at: [0.4, -0.2, 0.8], size: 0.03, lights: { night: { key: "灯笼", all: six, rest: six }, day: { key: null, all: six }, dusk: { key: null, all: six } } },
                { name: "书", at: [0.4, 0.3, 0.76], lights: { night: { key: "月亮", all: six, rest: six }, day: { key: "灯笼", all: [side, side] } } },
                { name: "杯子", at: [0, 0, 0], lights: { night: { all: six } } },
                { name: "笔", lights: { night: { all: six } } },
                { at: [0, 0, 0], lights: { night: { all: six } } }
            ]
        })
    );
    assert.ok("scene" in parsed);
    const [cup, book] = parsed.scene.propLight;
    assert.equal(parsed.scene.propLight.length, 2);
    assert.deepEqual(cup!.at, [0.4, -0.2, 0.8]);
    assert.deepEqual(Object.keys(cup!.lights).sort(), ["day", "night"]);
    assert.equal(cup!.lights["night"]!.key, "灯笼");
    assert.equal(cup!.lights["day"]!.rest, null);
    // a lamp the room does not have: all the light as measured, no lamp; six sides or nothing
    assert.deepEqual(book!.lights["night"], { key: null, all: six, rest: null });
    assert.equal(book!.lights["day"], undefined);
    assert.deepEqual(parseStudy(minimal()), parseStudy(minimal({ propLight: [] })));
});

test("her things are lit by what was measured where they rest: the lamp's part turns with their sides and grows toward the lamp, squeezed toward white", () => {
    // a lantern a metre to Blender's +x and a metre up from the thing: square to neither side it lights
    const lantern: StudyLight = { name: "灯笼", type: "POINT", variant: "night", matrix: T(1, 0, 1), color: [1, 0.6, 0.3], energy: 9, spotSize: 1, spotBlend: 0, radius: 0.05 };
    const K: V3 = [1.0, 0.5, 0.2];
    const base = 0.05;
    const bounce = 0.1;
    const cos = [Math.SQRT1_2, 0, 0, 0, Math.SQRT1_2, 0];
    // measured (Blender's +x -x +y -y +z -z): the sky's little light everywhere; the lantern's on the sides facing it,
    // and bounced off the table onto the underside
    const all = cos.map((c, i) => K.map((k) => lightToShown(base + k * c + (i === 5 ? bounce : 0))) as V3);
    const rest = cos.map(() => [lightToShown(base), lightToShown(base), lightToShown(base)] as V3);
    const entry: StudyPropLight = { name: "杯子", at: [0, 0, 0], lights: { night: { key: "灯笼", all, rest }, day: { key: null, all, rest: null } } };
    assert.equal(thingLight(entry, "dusk", [lantern]), null);
    assert.equal(thingLight(entry, null, [lantern]), null);
    const light = thingLight(entry, "night", [lantern])!;
    nearV(light.key, K, 1e-9);
    assert.equal(light.lamp!.name, "灯笼");
    assert.equal(light.lamp!.sun, false);
    nearV(light.lamp!.at, blenderPoint([1, 0, 1]));
    // what stays with its side: the sky's, and under the thing the lantern's light off the table (the app's -y)
    light.sides.forEach((s, i) => nearV(s, i === 3 ? [base + bounce, base + bounce, base + bounce] : [base, base, base], 1e-9));
    // a white side where it was measured shows what was measured: facing Blender's +x (the app's -x), up, and away
    nearV(thingShade(light, [-1, 0, 0], light.at, 0.8), all[0]!, 1e-9);
    nearV(thingShade(light, [0, 1, 0], light.at, 0.8), all[4]!, 1e-9);
    nearV(thingShade(light, [1, 0, 0], light.at, 0.8), rest[1]!, 1e-9);
    nearV(thingShade(light, [0, -1, 0], light.at, 0.8), all[5]!, 1e-9);
    // square to the lantern it is brightest
    const to: V3 = [-Math.SQRT1_2, Math.SQRT1_2, 0];
    const square = thingShade(light, to, light.at, 0.8);
    assert.ok(square[0] > all[0]![0]!);
    near(shownToLight(square[0]), base + K[0], 1e-9);
    // halfway to the lantern four times the lantern's light falls on it: brighter, never white, and paler (the
    // blue that was a fifth of the red is now more of it)
    const half: V3 = [light.lamp!.at[0] / 2, light.lamp!.at[1] / 2, light.lamp!.at[2] / 2];
    const closer = thingShade(light, to, half, 0.8);
    near(shownToLight(closer[0]), base + 4 * K[0], 1e-9);
    assert.ok(closer[0] > square[0] && closer[0] < 1);
    assert.ok(closer[2] / closer[0] > square[2] / square[0]);
    // right at the lantern it grows no further than THING_NEAR times
    const touching: V3 = [light.lamp!.at[0] * 0.99, light.lamp!.at[1] * 0.99, light.lamp!.at[2] * 0.99];
    near(shownToLight(thingShade(light, to, touching, 0.8)[0]), base + THING_NEAR * K[0], 1e-9);
    // something darker shows less; a flame burning a fifth brighter adds a fifth of the lantern's part alone
    assert.ok(thingShade(light, to, light.at, 0.2)[0] < square[0] / 2);
    near(shownToLight(thingShade(light, to, light.at, 0.8, 0.2)[0]), base + 1.2 * K[0], 1e-9);
    near(thingShade(light, [1, 0, 0], light.at, 0.8, 0.2)[0], rest[1]![0]!, 1e-9);
    // nothing measured without the lamp: every side as measured, no lamp
    const day = thingLight(entry, "day", [lantern])!;
    assert.equal(day.lamp, null);
    nearV(day.key, [0, 0, 0]);
    nearV(thingShade(day, [0, 1, 0], day.at, 0.8), all[4]!, 1e-9);
    // a sun: the same from anywhere
    const sun: StudyLight = { ...lantern, name: "太阳", type: "SUN", matrix: T(0, 0, 10) };
    const noon = thingLight({ ...entry, lights: { night: { key: "太阳", all: cos.map((_, i) => K.map((k) => lightToShown(base + (i === 4 ? k : 0))) as V3), rest } } }, "night", [sun])!;
    assert.equal(noon.lamp!.sun, true);
    nearV(noon.lamp!.at, [0, 1, 0]);
    nearV(noon.key, K, 1e-9);
    nearV(thingShade(noon, [0, 1, 0], [50, -3, 20], 0.8), thingShade(noon, [0, 1, 0], noon.at, 0.8), 1e-12);
});

test("an outdoor lighting's whole sky (its clouds drift): read when it is a file inside the room, the sun made a unit", () => {
    const parsed = parseStudy(
        minimal({
            variants: [
                { id: "day", name: "白天", phase: "day", ambient: [0.3, 0.3, 0.3], sky: { file: "plates/sky-day.jpg", lat: [-5, 90], sun: [0.68, -0.25, 0.69] } },
                { id: "golden", name: "黄昏", phase: "golden", ambient: [0.3, 0.3, 0.3], sky: { file: "plates/sky-golden.jpg" } },
                { id: "night", name: "夜里", phase: "night", ambient: [0.02, 0.03, 0.05], sky: { file: "../sky-night.jpg", lat: [-5, 90] } },
                { id: "blue", name: "蓝调", phase: "blue", ambient: [0.1, 0.1, 0.1], sky: { file: "plates/sky-blue.jpg", lat: [40, 45] } },
                { id: "dawn", name: "清晨", phase: "dawn", ambient: [0.2, 0.2, 0.2] }
            ]
        })
    );
    assert.ok("scene" in parsed, JSON.stringify(parsed));
    const sky = Object.fromEntries(parsed.scene.variants.map((v) => [v.id, v.sky ?? null]));
    assert.equal(sky["day"]!.file, "plates/sky-day.jpg");
    assert.deepEqual(sky["day"]!.lat, [-5, 90]);
    near(Math.hypot(...sky["day"]!.sun!), 1);
    // no heights given: the exporter's; no sun: none
    assert.deepEqual(sky["golden"], { file: "plates/sky-golden.jpg", lat: [-5, 90], sun: null });
    // a file outside the room's folder, a band too thin to be a sky: not used; none given: none
    assert.equal(sky["night"], null);
    assert.equal(sky["blue"], null);
    assert.equal(sky["dawn"], null);
});
