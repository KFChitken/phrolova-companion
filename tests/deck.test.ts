import assert from "node:assert/strict";
import { test } from "node:test";

import {
    activityInfo,
    activityWeight,
    isStandingSpot,
    normalizeStudyPrefs,
    parseStudy,
    pickActivity,
    RAIL_ACTIVITY_NAMES,
    sightsOf,
    spotOf,
    startVisit,
    studyPlaceText,
    variantFor,
    viewFor,
    visitStartText,
    type M4,
    type RoomActivity
} from "../src/shared/study.ts";

const T = (x: number, y: number, z: number): M4 => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z, 0, 0, 0, 1];
/** Blender rotation about X by 90° (a camera looking along +Y), at a position */
const lookAlongY = (x: number, y: number, z: number): M4 => [1, 0, 0, x, 0, 0, -1, y, 0, 1, 0, z, 0, 0, 0, 1];
/** Looking along Blender -Y (out to sea), at a position */
const lookAlongMinusY = (x: number, y: number, z: number): M4 => [-1, 0, 0, x, 0, 0, 1, y, 0, 1, 0, z, 0, 0, 0, 1];

const phases = ["dawn", "day", "golden", "blue", "night"] as const;
const terrace = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    version: 1,
    name: "弗洛洛的观景台",
    kind: "deck",
    variants: [
        ...phases.map((p) => ({ id: p, name: p, hours: p === "night" ? [19, 5] : null, ambient: [0.1, 0.1, 0.1], phase: p })),
        { id: "rain", name: "雨天", hours: null, ambient: [0.2, 0.2, 0.2], phase: "day", weather: "rain" },
        { id: "rainNight", name: "雨夜", hours: null, ambient: [0.02, 0.02, 0.02], phase: "night", weather: "rain" }
    ],
    views: [
        {
            id: "并肩",
            name: "并肩",
            camera: { matrix: lookAlongMinusY(1.0, 2.6, 1.5), lens: 26, sensorWidth: 36, sensorHeight: 24, sensorFit: "AUTO" },
            width: 1920,
            height: 1080,
            plates: [
                { variant: "night", file: "plates/并肩-night.png", lights: ["plates/并肩-night-lights1.png", "plates/并肩-night-lights2.png", 7, "../x.png"] },
                { variant: "day", file: "plates/并肩-day.png" }
            ],
            mask: "plates/并肩-mask.png"
        },
        {
            id: "近景",
            name: "近景",
            camera: { matrix: lookAlongMinusY(0.2, 1.6, 1.4), lens: 42, sensorWidth: 36, sensorHeight: 24, sensorFit: "AUTO" },
            width: 1920,
            height: 1080,
            plates: [{ variant: "day", file: "plates/近景-day.png" }]
        },
        {
            id: "长椅",
            name: "长椅",
            camera: { matrix: lookAlongY(-2.5, 1.5, 1.2), lens: 32, sensorWidth: 36, sensorHeight: 24, sensorFit: "AUTO" },
            width: 1920,
            height: 1080,
            plates: [{ variant: "day", file: "plates/长椅-day.png" }]
        }
    ],
    lights: [],
    anchors: {
        座位: { matrix: T(-2.5, 2.8, 0.46) },
        书桌: { matrix: T(-2.0, 2.8, 0.75) },
        栏杆: { matrix: T(0.2, 0.42, 0) },
        扶手: { matrix: T(0.2, -0.1, 1.0) },
        景_灯塔: { matrix: T(-808, -552, 30) },
        景_海: { matrix: T(0, -4000, -14) }
    },
    ...extra
});

test("a roof terrace: its kind, the balustrade, the sights, its lightings by the light of day, night lights and masks", () => {
    const parsed = parseStudy(terrace());
    assert.ok("scene" in parsed, JSON.stringify(parsed));
    const { scene, warnings } = parsed;
    assert.equal(scene.kind, "deck");
    assert.deepEqual(warnings, []);
    assert.equal(scene.variants.find((v) => v.id === "golden")!.phase, "golden");
    assert.equal(scene.variants.find((v) => v.id === "rain")!.weather, "rain");
    assert.equal(scene.variants.find((v) => v.id === "day")!.weather, null);
    const side = scene.views.find((v) => v.id === "并肩")!;
    // only files beside the room
    assert.deepEqual(side.plates.find((p) => p.variant === "night")!.lights, ["plates/并肩-night-lights1.png", "plates/并肩-night-lights2.png"]);
    assert.equal(side.plates.find((p) => p.variant === "day")!.lights, undefined);
    assert.equal(side.mask, "plates/并肩-mask.png");
    assert.equal(scene.views.find((v) => v.id === "近景")!.mask, null);
    assert.deepEqual(
        sightsOf(scene).map((s) => s.name),
        ["灯塔", "海"]
    );
    // the lighthouse in the app's space (Blender (x, y, z) → (-x, z, -y), metres → MMD units)
    assert.deepEqual(sightsOf(scene)[0]!.pos, [808 * 12.5, 30 * 12.5, 552 * 12.5]);
    // without its kind written: a balustrade makes it a terrace
    const unnamed = parseStudy(terrace({ kind: undefined }));
    assert.ok("scene" in unnamed && unnamed.scene.kind === "deck");
    // a terrace without a balustrade marked: only the bench, said so
    const anchors = { ...(terrace().anchors as Record<string, unknown>) };
    delete anchors["栏杆"];
    const bare = parseStudy(terrace({ anchors }));
    assert.ok("scene" in bare && bare.warnings.some((w) => w.includes("栏杆")));
});

test("out of doors the lighting follows the sky (the clock only without it); rain picks the rainy one nearest in light", () => {
    const parsed = parseStudy(terrace());
    assert.ok("scene" in parsed);
    const v = parsed.scene.variants;
    for (const p of phases) assert.equal(variantFor(v, 12, false, false, { phase: p, rain: false })!.id, p);
    assert.equal(variantFor(v, 12, false, false, { phase: "day", rain: true })!.id, "rain");
    assert.equal(variantFor(v, 12, false, false, { phase: "golden", rain: true })!.id, "rain");
    assert.equal(variantFor(v, 12, false, false, { phase: "blue", rain: true })!.id, "rainNight");
    assert.equal(variantFor(v, 23, false, false, { phase: "night", rain: true })!.id, "rainNight");
    // no sky to go by: by the hours, never a rainy one
    assert.equal(variantFor(v, 23)!.id, "night");
    assert.notEqual(variantFor(v, 12)!.weather, "rain");
    // a room whose lightings have no light of day ignores the sky
    const study = [{ id: "a", name: "a", hours: [6, 19] as [number, number], ambient: [0, 0, 0] as [number, number, number], grey: null, sounds: {}, when: null, steam: false }];
    assert.equal(variantFor(study, 12, false, false, { phase: "night", rain: true })!.id, "a");
});

test("on the terrace she is mostly at the balustrade, looking out; stars only in the dark; no writing", () => {
    const at = (a: RoomActivity, hour: number, mode: "free" | "focus" | "break" = "free"): number => activityWeight(a, hour, mode, "deck");
    assert.ok(at("gaze", 17) > at("tea", 17));
    assert.equal(at("stars", 14), 0);
    assert.ok(at("stars", 22) > 0);
    assert.equal(at("point", 14, "focus"), 0);
    assert.equal(at("write", 14), 0);
    assert.equal(at("nap", 14), 0);
    // nowhere else
    assert.equal(activityWeight("gaze", 14, "free", "study"), 0);
    assert.equal(activityWeight("gaze", 14, "free", "bedroom"), 0);
    let rail = 0;
    const r = (() => {
        let s = 7;
        return () => ((s = (s * 16807) % 2147483647) / 2147483647);
    })();
    for (let i = 0; i < 400; i++) {
        const a = pickActivity<RoomActivity>(14, "free", [], () => true, r, "deck");
        assert.notEqual(a, "write");
        if ((RAIL_ACTIVITY_NAMES as RoomActivity[]).includes(a)) rail++;
    }
    assert.ok(rail > 200, `${rail} of 400 at the balustrade`);
    assert.equal(spotOf("gaze"), "rail");
    assert.equal(spotOf("tea"), "desk");
    assert.ok(isStandingSpot("rail"));
    assert.equal(activityInfo("tea", "deck").doing, "坐在长椅上，端起茶杯喝茶");
    assert.equal(activityInfo("gaze", "deck").label, "远眺");
    assert.ok(studyPlaceText("弗洛洛的观景台", "lean", "free", "deck").includes("托着腮看海"));
});

test("a visit to the terrace starts at the balustrade or on the bench", () => {
    const v = startVisit("/x/观景台.study.json", "弗洛洛的观景台", 0, "deck");
    v.current = { activity: "gaze", since: 0 };
    assert.equal(visitStartText(v), "对方打开了观景台「弗洛洛的观景台」，你在栏杆边。");
    v.current = { activity: "tea", since: 0 };
    assert.equal(visitStartText(v), "对方打开了观景台「弗洛洛的观景台」，你坐在长椅上。");
});

test("at the balustrade the view you chose stays, however far it is, while it shows her", () => {
    const parsed = parseStudy(terrace());
    assert.ok("scene" in parsed);
    const views = parsed.scene.views;
    const side = views.find((v) => v.id === "并肩")!;
    // her chest at the balustrade (app space)
    const her: [number, number, number] = [-0.2 * 12.5, 1.25 * 12.5, -0.42 * 12.5];
    assert.equal(viewFor(views, her, null)!.id, "近景");
    assert.equal(viewFor(views, her, side, Infinity)!.id, "并肩");
});

test("where you are for the terrace's sky, and asking for its weather, are kept per room; off until you tick it", () => {
    const d = normalizeStudyPrefs({});
    assert.equal(d.place, null);
    assert.equal(d.weather, false);
    const p = normalizeStudyPrefs({ place: { name: "香港", lat: 22.3, lon: 114.2 }, weather: true });
    assert.deepEqual(p.place, { name: "香港", lat: 22.3, lon: 114.2 });
    assert.equal(p.weather, true);
    assert.equal(normalizeStudyPrefs({ place: { lat: 95, lon: 0 } }).place, null);
    assert.equal(normalizeStudyPrefs({ place: "香港" }).place, null);
    assert.equal(normalizeStudyPrefs({ weather: "yes" }).weather, false);
});
