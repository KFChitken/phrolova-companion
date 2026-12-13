import assert from "node:assert/strict";
import { test } from "node:test";

import {
    forecastUrl,
    geocodeUrl,
    isRain,
    nextCrossing,
    parseForecast,
    parseGeocode,
    phaseAt,
    phaseOf,
    placeForZone,
    sunPosition,
    sunRising,
    terraceWords,
    townLights,
    weatherWords
} from "../src/shared/sky.ts";

const HK = { name: "香港", lat: 22.32, lon: 114.17 };

test("the sun: nearly overhead in Hong Kong at noon at midsummer, low at noon in winter, down at midnight", () => {
    const summer = sunPosition(Date.parse("2026-06-21T04:25:00Z"), HK.lat, HK.lon);
    assert.ok(summer.elevation > 87, `midsummer noon: ${summer.elevation}`);
    const winter = sunPosition(Date.parse("2026-12-21T04:25:00Z"), HK.lat, HK.lon);
    // 90 − 22.3 − 23.4
    assert.ok(Math.abs(winter.elevation - 44.3) < 1, `midwinter noon: ${winter.elevation}`);
    // due south (180°, compass) at noon
    assert.ok(Math.abs(winter.azimuth - 180) < 4, `azimuth ${winter.azimuth}`);
    assert.ok(sunPosition(Date.parse("2026-12-10T16:00:00Z"), HK.lat, HK.lon).elevation < -40);
    assert.equal(sunRising(Date.parse("2026-12-10T00:00:00Z"), HK.lat, HK.lon), true);
    assert.equal(sunRising(Date.parse("2026-12-10T08:00:00Z"), HK.lat, HK.lon), false);
});

test("sunset in Hong Kong on 10 December is about 17:42 (09:42 UTC)", () => {
    const t = nextCrossing(Date.parse("2026-12-10T04:00:00Z"), HK, -0.833, true);
    assert.ok(t !== null);
    const expected = Date.parse("2026-12-10T09:42:00Z");
    assert.ok(Math.abs(t! - expected) < 6 * 60_000, new Date(t!).toISOString());
});

test("the light of day from the sun's height: dawn, day, golden hour, blue hour, night", () => {
    assert.equal(phaseOf(-12, true), "night");
    assert.equal(phaseOf(-3, true), "dawn");
    assert.equal(phaseOf(5, true), "dawn");
    assert.equal(phaseOf(25, true), "day");
    assert.equal(phaseOf(25, false), "day");
    assert.equal(phaseOf(6, false), "golden");
    assert.equal(phaseOf(-0.5, false), "golden");
    assert.equal(phaseOf(-4, false), "blue");
    assert.equal(phaseOf(-9, false), "night");
    // 10 December in Hong Kong: golden hour a little before sunset, blue just after, night an hour later
    assert.equal(phaseAt(Date.parse("2026-12-10T09:20:00Z"), HK).phase, "golden");
    assert.equal(phaseAt(Date.parse("2026-12-10T09:55:00Z"), HK).phase, "blue");
    assert.equal(phaseAt(Date.parse("2026-12-10T11:00:00Z"), HK).phase, "night");
    assert.equal(phaseAt(Date.parse("2026-12-10T05:00:00Z"), HK).phase, "day");
});

test("the town's lights: the lamps first as the sun goes down, the windows after; fewer late at night; out in the morning", () => {
    assert.deepEqual(townLights(20, false, 15), [0, 0, 0]);
    const dusk = townLights(-0.5, false, 18);
    assert.ok(dusk[0] > 0.5 && dusk[1] === 0 && dusk[2] === 0, String(dusk));
    const blue = townLights(-4, false, 18);
    assert.ok(blue[0] === 1 && blue[1] === 1 && blue[2] > 0 && blue[2] < 1, String(blue));
    assert.deepEqual(townLights(-20, false, 21), [1, 1, 1]);
    const late = townLights(-40, false, 2);
    assert.ok(late[0] === 1 && late[1] < 1 && late[2] === 0, String(late));
    // the morning: lamps out once it is light, the windows with them
    assert.deepEqual(townLights(3, true, 7), [0, 0, 0]);
    const early = townLights(-6, true, 6);
    assert.ok(early[0] === 1 && early[1] > 0, String(early));
});

test("a place for the sun without a city: your time zone's city, else a point on its longitude", () => {
    assert.equal(placeForZone("Asia/Hong_Kong", 480).name, "香港");
    const other = placeForZone("Pacific/Nowhere", 9 * 60);
    assert.equal(other.lon, 135);
    assert.equal(other.lat, 30);
    assert.equal(placeForZone(undefined, -5 * 60).lon, -75);
});

test("Open-Meteo is asked only for the place: its coordinates (or the name you typed), nothing else", () => {
    const u = new URL(forecastUrl(HK));
    assert.equal(u.hostname, "api.open-meteo.com");
    assert.deepEqual([...u.searchParams.keys()].sort(), ["current", "latitude", "longitude", "timezone", "wind_speed_unit"]);
    assert.equal(u.searchParams.get("latitude"), "22.320");
    const g = new URL(geocodeUrl("  香港 "));
    assert.equal(g.hostname, "geocoding-api.open-meteo.com");
    assert.equal(g.searchParams.get("name"), "香港");
});

test("the weather answer is read field by field; nonsense gives nothing", () => {
    const w = parseForecast({ current: { weather_code: 61, wind_speed_10m: 5.5, wind_direction_10m: 450, cloud_cover: 120 } }, 1000);
    assert.deepEqual(w, { code: 61, wind: 5.5, windFrom: 90, cloud: 100, at: 1000 });
    assert.ok(isRain(w!.code));
    assert.equal(weatherWords(w!), "下雨，海风有点大");
    assert.equal(parseForecast({ current: {} }, 0), null);
    assert.equal(parseForecast("rain", 0), null);
    assert.equal(isRain(3), false);
    assert.equal(isRain(81), true);
    assert.equal(isRain(95), true);
    const places = parseGeocode({ results: [{ name: "香港", latitude: 22.28, longitude: 114.17, country: "中国", admin1: "" }, { name: "坏", latitude: 200, longitude: 0 }, "x"] });
    assert.deepEqual(places, [{ name: "香港", lat: 22.28, lon: 114.17, country: "中国", admin: "" }]);
    assert.deepEqual(parseGeocode({}), []);
});

test("her terrace in words follows its picture: an evening's sun that is still up, low, gone; no reruns of a sunset", () => {
    // Chicago, 13 December: golden hour from about 21:00 UTC, sunset about 22:21 UTC (16:21 there)
    const chicago = placeForZone("America/Chicago", -6 * 60);
    const set = nextCrossing(Date.parse("2026-12-13T18:00:00Z"), chicago, -0.833, true);
    assert.ok(set !== null && Math.abs(set - Date.parse("2026-12-13T22:21:00Z")) < 6 * 60_000, new Date(set!).toISOString());
    const at = (iso: string) => {
        const sun = phaseAt(Date.parse(iso), chicago);
        return terraceWords({ ...sun, rain: false }, null, "16:21");
    };
    // an hour before it sets (where she was told 「正往海里落」 for over an hour, and made up the rest): still up
    const early = at("2026-12-13T21:15:00Z");
    assert.match(early, /^黄昏；眼前：太阳还没落/);
    assert.match(early, /大约 16:21 落/);
    assert.doesNotMatch(early, /正往海里落|落下去|落了/);
    // a quarter of an hour before: low over the sea
    assert.match(at("2026-12-13T22:06:00Z"), /快落进海里了（大约 16:21 落）/);
    // after: gone, and when
    const after = at("2026-12-13T22:35:00Z");
    assert.match(after, /^日落后的蓝调时分；眼前：太阳已经落了（16:21 落的）/);
    assert.match(at("2026-12-14T01:00:00Z"), /^夜里；眼前：.*灯塔/);
    // the moment it goes, between the sunset's height and the end of golden hour
    assert.match(terraceWords({ phase: "golden", elevation: -0.9, rain: false }, null, null), /太阳正落下去/);
    // no clock known: no time said
    assert.doesNotMatch(terraceWords({ phase: "golden", elevation: 6, rain: false }, null, null), /落）|\d/);
});

test("her terrace in words: of the weather only what the picture shows (rain, and the wind she feels)", () => {
    const dry = (code: number) => terraceWords({ phase: "day", elevation: 30, rain: false }, { code, wind: 5 }, null);
    // snow, fog, overcast: a dry day's picture is the same blue sky, so none of them is said
    for (const code of [71, 45, 3]) {
        const w = dry(code);
        assert.doesNotMatch(w, /下雪|起雾|阴天/, w);
        assert.match(w, /^白天，海风有点大；眼前：蓝天白云/);
    }
    // rain: said, by its kind when the weather is known
    const rainy = terraceWords({ phase: "day", elevation: 30, rain: true }, { code: 61, wind: 2 }, null);
    assert.match(rainy, /^白天，下雨，微风；眼前：雨里/);
    assert.match(terraceWords({ phase: "night", elevation: -30, rain: true }, null, null), /^夜里，下着雨；眼前：雨夜/);
    // a rainy evening: no sun to see, but she still knows when it sets
    const wetGolden = terraceWords({ phase: "golden", elevation: 5, rain: true }, null, "16:21");
    assert.match(wetGolden, /雨里看不到太阳.*太阳大约 16:21 落/);
    assert.doesNotMatch(wetGolden, /暖光|金色/);
});
