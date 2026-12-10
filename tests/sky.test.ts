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
