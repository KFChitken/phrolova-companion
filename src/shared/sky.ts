// The sky over her roof terrace (观景台): where the sun really is where you are (worked out here, from the date and
// a place: no network), which of the terrace's lightings that is (dawn, day, golden hour, blue hour, night), how far
// the town's lights have come on, and the weather from Open-Meteo (free, no key; only the place is sent).
// Pure (no Babylon, no Electron), so the tests can check it.
// .ts extensions: the Node test runner loads these files directly

import { SUNSET_ELEVATION } from "./sunset.ts";

export const SKY_PHASES = ["dawn", "day", "golden", "blue", "night"] as const;
export type SkyPhase = (typeof SKY_PHASES)[number];

export const SKY_PHASE_WORDS: Record<SkyPhase, string> = { dawn: "清晨", day: "白天", golden: "黄昏", blue: "日落后的蓝调时分", night: "夜里" };

const RAD = Math.PI / 180;

/** Where the sun is: degrees above the horizon, and its compass bearing (0 north, 90 east) */
export function sunPosition(at: Date | number, lat: number, lon: number): { elevation: number; azimuth: number } {
    const ms = typeof at === "number" ? at : at.getTime();
    // days from J2000.0 (the NOAA / Astronomical Almanac low-precision formulas: good to ~0.01°)
    const n = ms / 86_400_000 + 2440587.5 - 2451545.0;
    const L = (280.46 + 0.9856474 * n) % 360;
    const g = ((357.528 + 0.9856003 * n) % 360) * RAD;
    const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
    const eps = (23.439 - 0.0000004 * n) * RAD;
    const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
    const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));
    const gmst = (18.697374558 + 24.06570982441908 * n) % 24;
    const H = ((gmst * 15 + lon) * RAD - ra) % (2 * Math.PI);
    const phi = lat * RAD;
    const elevation = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H)) / RAD;
    const azimuth = (Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(phi) - Math.sin(phi) * Math.cos(H)) / RAD + 360) % 360;
    return { elevation, azimuth };
}

/** True while the sun is climbing (morning) */
export function sunRising(at: number, lat: number, lon: number): boolean {
    return sunPosition(at + 600_000, lat, lon).elevation >= sunPosition(at, lat, lon).elevation;
}

/**
 * Which light of day it is: night below -8°; on the way up, dawn until the sun is 10° high; then day; on the way
 * down, golden hour from 10° to just under the horizon (-1°), then the blue hour to -8°
 */
export function phaseOf(elevation: number, rising: boolean): SkyPhase {
    if (elevation < -8) return "night";
    if (rising) return elevation < 10 ? "dawn" : "day";
    if (elevation >= 10) return "day";
    return elevation >= -1 ? "golden" : "blue";
}

export interface SkyPlace {
    name: string;
    lat: number;
    lon: number;
}

/**
 * A place to work the sun out for when you have not named a city: the middle of your time zone's best-known city
 * (a few common ones), else a point on your time zone's longitude at 30°N
 */
const ZONES: Record<string, [number, number, string]> = {
    "Asia/Hong_Kong": [22.32, 114.17, "香港"],
    "Asia/Shanghai": [31.23, 121.47, "上海"],
    "Asia/Chongqing": [29.56, 106.55, "重庆"],
    "Asia/Harbin": [45.75, 126.65, "哈尔滨"],
    "Asia/Urumqi": [43.83, 87.62, "乌鲁木齐"],
    "Asia/Macau": [22.2, 113.55, "澳门"],
    "Asia/Taipei": [25.03, 121.57, "台北"],
    "Asia/Tokyo": [35.68, 139.69, "东京"],
    "Asia/Seoul": [37.57, 126.98, "首尔"],
    "Asia/Singapore": [1.35, 103.82, "新加坡"],
    "Asia/Bangkok": [13.75, 100.5, "曼谷"],
    "Asia/Kuala_Lumpur": [3.14, 101.69, "吉隆坡"],
    "Europe/London": [51.51, -0.13, "伦敦"],
    "Europe/Paris": [48.86, 2.35, "巴黎"],
    "Europe/Berlin": [52.52, 13.4, "柏林"],
    "Europe/Rome": [41.9, 12.5, "罗马"],
    "America/New_York": [40.71, -74.0, "纽约"],
    "America/Los_Angeles": [34.05, -118.24, "洛杉矶"],
    "America/Chicago": [41.88, -87.63, "芝加哥"],
    "America/Toronto": [43.65, -79.38, "多伦多"],
    "America/Vancouver": [49.28, -123.12, "温哥华"],
    "Australia/Sydney": [-33.87, 151.21, "悉尼"],
    "Australia/Melbourne": [-37.81, 144.96, "墨尔本"]
};

export function placeForZone(zone: string | undefined, utcOffsetMinutes: number): SkyPlace {
    const z = zone ? ZONES[zone] : undefined;
    if (z) return { lat: z[0], lon: z[1], name: z[2] };
    return { lat: 30, lon: Math.max(-180, Math.min(180, (utcOffsetMinutes / 60) * 15)), name: "" };
}

/** The phase now at a place */
export function phaseAt(at: number, place: SkyPlace): { phase: SkyPhase; elevation: number; rising: boolean } {
    const { elevation } = sunPosition(at, place.lat, place.lon);
    const rising = sunRising(at, place.lat, place.lon);
    return { phase: phaseOf(elevation, rising), elevation, rising };
}

/** When the sun next crosses `elevation` degrees going down (or up), within the next day: ms, or null */
export function nextCrossing(from: number, place: SkyPlace, elevation: number, down: boolean): number | null {
    const step = 5 * 60_000;
    let prev = sunPosition(from, place.lat, place.lon).elevation;
    for (let t = from + step; t <= from + 86_400_000; t += step) {
        const e = sunPosition(t, place.lat, place.lon).elevation;
        if (down ? prev >= elevation && e < elevation : prev < elevation && e >= elevation) {
            // narrow it to a minute
            let a = t - step;
            let b = t;
            for (let i = 0; i < 8; i++) {
                const m = (a + b) / 2;
                const em = sunPosition(m, place.lat, place.lon).elevation;
                if (down ? em >= elevation : em < elevation) a = m;
                else b = m;
            }
            return b;
        }
        prev = e;
    }
    return null;
}

// ---------- the town's lights ----------

/**
 * How far each group of the town's night lights is on (0..1): 1 = the street lamps, the lighthouse, the harbour
 * light and the floodlit bell tower; 2 and 3 = half the windows each. In the evening the lamps come on as the sun
 * goes down, the windows a few minutes apart after them; past midnight half the windows go dark, then more; in the
 * morning they go out as the sky gets light. `hour` is the local clock (for the windows going dark at night).
 */
export function townLights(elevation: number, rising: boolean, hour: number): [number, number, number] {
    const ramp = (e0: number, e1: number): number => Math.max(0, Math.min(1, (e0 - elevation) / (e0 - e1)));
    if (rising) {
        // morning: lamps out at -2°, windows earlier (people up and about turn them off as it gets light)
        const lamps = ramp(-1, -4);
        const early = hour >= 5 && hour < 9 ? 1 : 0;
        return [lamps, Math.min(lamps, 0.5 + 0.5 * early), Math.min(lamps, 0.2 * early)];
    }
    const lamps = ramp(1.5, -1.5);
    let w2 = ramp(-1.5, -4);
    let w3 = ramp(-3, -6.5);
    // late at night: the windows go dark
    const late = hour >= 0 && hour < 5 ? hour + 1 : 0;
    if (late) {
        w3 *= Math.max(0, 1 - late / 2);
        w2 *= Math.max(0.35, 1 - late / 5);
    }
    return [lamps, w2, w3];
}

// ---------- the weather ----------

export interface Weather {
    /** WMO weather code (Open-Meteo's weather_code) */
    code: number;
    /** Wind at 10 m, metres per second, and where it comes from (compass degrees) */
    wind: number;
    windFrom: number;
    /** Cloud cover, 0..100 */
    cloud: number;
    /** When it was measured (ms) */
    at: number;
}

/** Rain (drizzle, rain, showers, thunder) and fog by the WMO code */
export function isRain(code: number): boolean {
    return (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95;
}
export function isFog(code: number): boolean {
    return code === 45 || code === 48;
}
export function isSnow(code: number): boolean {
    return (code >= 71 && code <= 77) || code === 85 || code === 86;
}

/** The sky by the WMO code, in a word or two (晴, 阴天, 下雨 …) */
export function skyWord(c: number): string {
    return (
        c === 0
            ? "晴"
            : c <= 2
              ? "晴间多云"
              : c === 3
                ? "阴天"
                : isFog(c)
                  ? "起雾了"
                  : c >= 95
                    ? "雷雨"
                    : c >= 80 && c <= 82
                      ? "阵雨"
                      : c >= 51 && c <= 57
                        ? "毛毛雨"
                        : c >= 61 && c <= 67
                          ? c >= 65
                              ? "大雨"
                              : "下雨"
                          : isSnow(c)
                            ? "下雪"
                            : "多云"
    );
}

/** The wind (metres per second) in words */
export function windWord(wind: number): string {
    return wind < 1.5 ? "几乎没风" : wind < 4 ? "微风" : wind < 8 ? "海风有点大" : wind < 13 ? "风很大" : "狂风";
}

/** In words, for her to know */
export function weatherWords(w: Weather): string {
    return `${skyWord(w.code)}，${windWord(w.wind)}`;
}

/**
 * What she sees from her terrace, in words: what its picture shows just now. Its lighting follows the sun, and of
 * the weather only rain shows (a dry day looks the same clear or cloudy, foggy or snowing), with the wind in her hair
 * and the lanterns. Golden hour lasts an hour or more (from 10° up, its hazy picture the same throughout), so the words
 * say the sun is still up until it is low, and when it goes into the sea: she knows the evening moves on, and does
 * not see it set over and over. `sunsetAt`: today's sunset on the local clock ("16:21"), or null.
 */
export function terraceWords(sky: { phase: SkyPhase; elevation: number; rain: boolean }, weather: Pick<Weather, "code" | "wind"> | null, sunsetAt: string | null): string {
    const wind = weather ? windWord(weather.wind) : "";
    const rainWord = sky.rain ? (weather && isRain(weather.code) ? skyWord(weather.code) : "下着雨") : "";
    const dark = sky.phase === "blue" || sky.phase === "night";
    let seen: string;
    if (sky.rain) {
        seen = dark
            ? "雨夜，对岸小城的灯火在雨里晕开，头顶的串灯亮着"
            : sky.phase === "golden"
              ? `雨里看不到太阳，天和海都灰蒙蒙的，地上湿漉漉的${sunsetAt ? `（太阳大约 ${sunsetAt} 落）` : ""}`
              : "雨里，天和海都灰蒙蒙的，对岸小城也看不太清，地上湿漉漉的";
    } else if (sky.phase === "golden") {
        const at = sunsetAt ? `（大约 ${sunsetAt} 落）` : "";
        seen =
            sky.elevation >= 3
                ? `太阳还没落，斜挂在西边海面上方，隔着一层薄雾发着暖光${at}，对岸小城被照得暖暖的`
                : sky.elevation >= SUNSET_ELEVATION
                  ? `太阳低低地挂在海面上方，快落进海里了${at}，对岸小城被照成金色`
                  : "太阳正落下去，天边还亮着暖光";
    } else if (sky.phase === "blue") seen = `太阳已经落了${sunsetAt ? `（${sunsetAt} 落的）` : ""}，天边粉紫，对岸小城和头顶的串灯一盏盏亮起来`;
    else if (sky.phase === "night") seen = "对岸小城的灯火，岬角上灯塔的光一圈圈转，头顶的串灯亮着";
    else if (sky.phase === "dawn") seen = "海上起着薄雾，天刚亮，对岸小城还很安静";
    else seen = "蓝天白云，海面很平，对岸山坡上的小城、钟楼和圆顶教堂，港口，岬角上的灯塔";
    return `${[SKY_PHASE_WORDS[sky.phase], rainWord, wind].filter(Boolean).join("，")}；眼前：${seen}`;
}

/** Open-Meteo's forecast for a place (what is asked: only the place, nothing about you) */
export function forecastUrl(place: SkyPlace): string {
    const q = new URLSearchParams({
        latitude: place.lat.toFixed(3),
        longitude: place.lon.toFixed(3),
        current: "weather_code,wind_speed_10m,wind_direction_10m,cloud_cover",
        wind_speed_unit: "ms",
        timezone: "auto"
    });
    return `https://api.open-meteo.com/v1/forecast?${q.toString()}`;
}

export function geocodeUrl(name: string): string {
    const q = new URLSearchParams({ name: name.trim(), count: "5", language: "zh", format: "json" });
    return `https://geocoding-api.open-meteo.com/v1/search?${q.toString()}`;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const fin = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Open-Meteo's forecast answer → the weather now, or null */
export function parseForecast(raw: unknown, now: number): Weather | null {
    if (!isObj(raw) || !isObj(raw["current"])) return null;
    const c = raw["current"];
    const code = fin(c["weather_code"]);
    if (code === null) return null;
    return {
        code: Math.round(code),
        wind: Math.max(0, fin(c["wind_speed_10m"]) ?? 0),
        windFrom: (((fin(c["wind_direction_10m"]) ?? 270) % 360) + 360) % 360,
        cloud: Math.max(0, Math.min(100, fin(c["cloud_cover"]) ?? 0)),
        at: now
    };
}

/** Open-Meteo's place search → places (the first is the best match) */
export function parseGeocode(raw: unknown): (SkyPlace & { country: string; admin: string })[] {
    if (!isObj(raw) || !Array.isArray(raw["results"])) return [];
    const out: (SkyPlace & { country: string; admin: string })[] = [];
    for (const r of raw["results"]) {
        if (!isObj(r)) continue;
        const lat = fin(r["latitude"]);
        const lon = fin(r["longitude"]);
        const name = typeof r["name"] === "string" ? r["name"] : null;
        if (lat === null || lon === null || !name || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
        out.push({ name, lat, lon, country: typeof r["country"] === "string" ? r["country"] : "", admin: typeof r["admin1"] === "string" ? r["admin1"] : "" });
    }
    return out;
}

/** The wind she feels: none indoors; a sea breeze (3 m/s off the sea) when there is no weather to go by */
export const SEA_BREEZE: Pick<Weather, "wind" | "windFrom"> = { wind: 3, windFrom: 270 };
