import assert from "node:assert/strict";
import { test } from "node:test";

import { nextCrossing, phaseAt } from "../src/shared/sky.ts";
import {
    dayWords,
    eveningSeen,
    eveningText,
    newSunsetWatch,
    SUNSET_ELEVATION,
    SUNSET_MIN_MS,
    type SunsetEvent,
    sunsetPresence,
    sunsetSky,
    sunsetsText,
    type SunsetWatch,
    watchedText
} from "../src/shared/sunset.ts";

const HK = { name: "香港", lat: 22.32, lon: 114.17 };
const MIN = 60_000;
const STEP = 15_000;

/** The real sky over Hong Kong from `from` to `to`, sampled as the page reports it; `present(t)` says whether you look */
function run(w: SunsetWatch, from: number, to: number, present: (t: number) => boolean, rain = false): { t: number; e: SunsetEvent }[] {
    const out: { t: number; e: SunsetEvent }[] = [];
    let was = w.present;
    for (let t = from; t <= to; t += STEP) {
        const p = present(t);
        if (p !== was) {
            for (const e of sunsetPresence(w, t, p)) out.push({ t, e });
            was = p;
        }
        const s = phaseAt(t, HK);
        for (const e of sunsetSky(w, t, s.elevation, s.rising, rain)) out.push({ t, e });
    }
    return out;
}

const sunsetHK = nextCrossing(Date.parse("2026-12-11T06:00:00Z"), HK, SUNSET_ELEVATION, true)!;

test("the real sunset in Hong Kong in December is a little before 18:00 local time", () => {
    const local = new Date(sunsetHK + 8 * 3600_000);
    const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
    assert.ok(minutes > 17 * 60 + 35 && minutes < 17 * 60 + 55, `sunset at ${local.toISOString()}`);
});

test("there from a quarter of an hour before it sets: the moment is counted as it happens", () => {
    const from = sunsetHK - 15 * MIN;
    const w = newSunsetWatch(from, true);
    const events = run(w, from, sunsetHK + 10 * MIN, () => true);
    assert.deepEqual(
        events.map((x) => x.e.kind),
        ["set", "watched"]
    );
    const set = events[0]!;
    assert.ok(set.e.kind === "set" && set.e.counted && !set.e.rain);
    assert.ok(Math.abs(set.t - sunsetHK) <= STEP, "at the moment it sets");
    const watched = events[1]!.e;
    assert.ok(watched.kind === "watched" && watched.firstAt === from);
    assert.equal(eveningSeen(w, sunsetHK + 10 * MIN), "watched");
});

test("came a minute before it set: it goes down with you there, and is counted once you have stayed 5 minutes in all", () => {
    const from = sunsetHK - 1 * MIN;
    const w = newSunsetWatch(from, true);
    const events = run(w, from, sunsetHK + 10 * MIN, () => true);
    assert.equal(events[0]!.e.kind, "set");
    assert.ok(events[0]!.e.kind === "set" && !events[0]!.e.counted, "not counted yet at the moment");
    const watched = events.find((x) => x.e.kind === "watched");
    assert.ok(watched, "counted later");
    assert.ok(watched.t >= from + SUNSET_MIN_MS && watched.t < from + SUNSET_MIN_MS + 2 * STEP, `at ${(watched.t - from) / MIN} min`);
});

test("there when it set but gone a minute later: not counted, and nothing to say about the evening", () => {
    const from = sunsetHK - 1 * MIN;
    const w = newSunsetWatch(from, true);
    const events = run(w, from, sunsetHK + 30 * MIN, (t) => t < sunsetHK + MIN);
    assert.deepEqual(
        events.map((x) => x.e.kind),
        ["set"]
    );
    assert.equal(eveningSeen(w, sunsetHK + 30 * MIN), null);
});

test("left during golden hour, before it set: 「没看完就走」, and the sun setting while you are away says nothing", () => {
    const from = sunsetHK - 20 * MIN;
    const w = newSunsetWatch(from, true);
    const events = run(w, from, sunsetHK + 5 * MIN, (t) => t < sunsetHK - 8 * MIN);
    assert.deepEqual(events, []);
    assert.equal(eveningSeen(w, sunsetHK + 5 * MIN), "left");
    assert.match(eveningText("left"), /太阳还没落/);
});

test("came after it had set, stayed through the blue hour: 「来晚了」", () => {
    const from = sunsetHK + 3 * MIN;
    const w = newSunsetWatch(from, true);
    const events = run(w, from, sunsetHK + 20 * MIN, () => true);
    assert.deepEqual(events, []);
    assert.equal(eveningSeen(w, sunsetHK + 20 * MIN), "late");
});

test("came after it set but only for a moment: nothing", () => {
    const from = sunsetHK + 3 * MIN;
    const w = newSunsetWatch(from, true);
    run(w, from, sunsetHK + 20 * MIN, (t) => t < from + 2 * MIN);
    assert.equal(eveningSeen(w, sunsetHK + 20 * MIN), null);
});

test("raining when it set: not watched, 「下着雨，没看到」", () => {
    const from = sunsetHK - 10 * MIN;
    const w = newSunsetWatch(from, true);
    const events = run(w, from, sunsetHK + 10 * MIN, () => true, true);
    assert.deepEqual(
        events.map((x) => x.e),
        [{ kind: "set", rain: true, counted: false }]
    );
    assert.equal(eveningSeen(w, sunsetHK + 10 * MIN), "rain");
});

test("in the middle of the day or at night nothing is counted", () => {
    const noon = Date.parse("2026-12-11T04:30:00Z");
    const w = newSunsetWatch(noon, true);
    assert.deepEqual(run(w, noon, noon + 30 * MIN, () => true), []);
    assert.equal(eveningSeen(w, noon + 30 * MIN), null);
    const night = sunsetHK + 2 * 3600_000;
    const n = newSunsetWatch(night, true);
    assert.deepEqual(run(n, night, night + 30 * MIN, () => true), []);
    assert.equal(eveningSeen(n, night + 30 * MIN), null);
});

test("a visit that runs into the next morning starts the evening's count again", () => {
    const from = sunsetHK - 10 * MIN;
    const w = newSunsetWatch(from, true);
    run(w, from, sunsetHK + 10 * MIN, () => true);
    assert.equal(w.counted, true);
    const morning = Date.parse("2026-12-12T00:30:00Z");
    sunsetSky(w, morning, 5, true, false);
    assert.equal(w.counted, false);
    assert.equal(w.setAt, null);
    assert.equal(eveningSeen(w, morning + MIN), null);
});

test("the held skies the tests use (golden 3°, then blue -4°) cross sunset", () => {
    const w = newSunsetWatch(0, true);
    assert.deepEqual(sunsetSky(w, 0, 3, false, false, 1000), []);
    const out = sunsetSky(w, 2000, -4, false, false, 1000);
    assert.deepEqual(
        out.map((e) => e.kind),
        ["set", "watched"]
    );
});

test("in words: the line in her chat log, how many and when the last one was", () => {
    const now = Date.parse("2026-12-11T09:50:00Z");
    const set = Date.parse("2026-12-11T09:46:00Z");
    const first = watchedText({ setAt: set, firstAt: set - 15 * MIN }, "栏杆边", [], now);
    assert.match(first, /落进海里/);
    assert.match(first, /第一次一起看日落/);
    assert.match(first, /栏杆边/);
    const again = watchedText({ setAt: set, firstAt: set }, "长椅上", [Date.parse("2026-12-08T09:44:00Z")], now);
    assert.match(again, /第 2 次一起看日落/);
    assert.match(again, /3 天前/);
    assert.doesNotMatch(again, /就在了/);
    assert.equal(dayWords(now - 3600_000, now), "今天");
    assert.equal(sunsetsText([], now), "");
    assert.match(sunsetsText([set - 86_400_000 * 2, set], now), /一起看过 2 次日落，上一次是今天/);
});
