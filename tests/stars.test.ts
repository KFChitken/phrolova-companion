import assert from "node:assert/strict";
import { test } from "node:test";

import {
    altitudeOf,
    brightStars,
    cloudDrift,
    driftSpeed,
    equatorial,
    faintStars,
    GALACTIC_CENTRE,
    GALACTIC_POLE,
    galacticLatitude,
    meteorsPerHour,
    newMeteor,
    seeded,
    showerAt,
    siderealDegrees,
    skyTurn,
    starLook,
    starsOut,
    throughAir,
    turn
} from "../src/shared/stars.ts";
import type { V3 } from "../src/shared/study.ts";

const HK = { name: "香港", lat: 22.32, lon: 114.17 };
const RAD = Math.PI / 180;

function angle(a: V3, b: V3): number {
    return Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) / RAD;
}

test("the catalogue: thousands of stars to magnitude 6.5, Sirius the brightest, where it should be", () => {
    const stars = brightStars();
    assert.ok(stars.length > 8000 && stars.length < 9200, `${stars.length}`);
    const sirius = stars.reduce((a, b) => (b.mag < a.mag ? b : a));
    assert.ok(Math.abs(sirius.mag + 1.46) < 0.06, `Sirius ${sirius.mag}`);
    assert.ok(angle(sirius.dir, equatorial(101.287, -16.716)) < 0.05);
    assert.ok(stars.every((s) => s.mag <= 6.55 && Math.abs(Math.hypot(...s.dir) - 1) < 1e-6));
    // nearly white, a little warm or cool
    assert.ok(stars.every((s) => Math.min(...s.color) >= 0.44 && Math.max(...s.color) <= 1.0001));
});

test("sidereal time: 280.46° at J2000.0, a little under four minutes more each day", () => {
    const j2000 = Date.parse("2000-01-01T12:00:00Z");
    assert.ok(Math.abs(siderealDegrees(j2000) - 280.4606) < 0.001);
    const day = (siderealDegrees(j2000 + 86_400_000) - siderealDegrees(j2000) + 360) % 360;
    assert.ok(Math.abs(day - 0.9856) < 0.001, `${day}`);
});

test("the sky's turn: the pole star stands north at the latitude's height; the equator crosses the south meridian and rises due east", () => {
    const at = Date.parse("2026-12-13T14:00:00Z");
    const m = skyTurn(at, HK);
    // +X south, +Y east, +Z up
    const polaris = turn(m, equatorial(37.95, 89.26));
    assert.ok(Math.abs(altitudeOf(polaris) - HK.lat) < 0.8, `Polaris at ${altitudeOf(polaris)}°`);
    assert.ok(polaris[0] < -0.9 && Math.abs(polaris[1]) < 0.02, `${polaris}`);
    const lst = siderealDegrees(at) + HK.lon;
    const south = turn(m, equatorial(lst, 0));
    assert.ok(Math.abs(altitudeOf(south) - (90 - HK.lat)) < 0.01 && south[0] > 0 && Math.abs(south[1]) < 1e-6, `${south}`);
    const east = turn(m, equatorial(lst + 90, 0));
    assert.ok(angle(east, [0, 1, 0]) < 0.01, `${east}`);
    // a turn keeps lengths
    const v = turn(m, equatorial(12, 34));
    assert.ok(Math.abs(Math.hypot(...v) - 1) < 1e-9);
});

test("the Milky Way: its centre on its middle line, its pole 90° off; the made-up faint stars crowd along it", () => {
    assert.ok(Math.abs(galacticLatitude(GALACTIC_CENTRE)) < 0.01);
    assert.ok(Math.abs(galacticLatitude(GALACTIC_POLE) - 90) < 0.01);
    const faint = faintStars();
    assert.equal(faint.length, 14000);
    assert.ok(faint.every((s) => s.mag >= 6.5 && s.mag <= 8));
    // a sixth of the sky lies within 10° of the plane; here more than that
    const near = faint.filter((s) => Math.abs(galacticLatitude(s.dir)) < 10).length / faint.length;
    assert.ok(near > 0.3, `${near}`);
    // the same stars every time
    assert.deepEqual(faintStars()[0], faint[0]);
});

test("the air: a star overhead keeps its light, one near the sea's horizon fades into the haze and is gone at it", () => {
    assert.ok(throughAir(90) > 0.99);
    assert.ok(throughAir(30) > 0.8 && throughAir(30) < throughAir(90));
    assert.ok(throughAir(5) < throughAir(30));
    assert.ok(throughAir(1.5) < 0.5);
    assert.equal(throughAir(0), 0);
    assert.equal(throughAir(-3), 0);
});

test("how a star is drawn: the brightest burn wide, the faintest are a faint dot", () => {
    const sirius = starLook(-1.46);
    const faint = starLook(6.5);
    assert.ok(sirius.peak > 600 && sirius.sigma > 1.3);
    assert.ok(faint.peak > 60 && faint.peak < 110 && faint.sigma < 1.05);
    assert.ok(starLook(2).peak > starLook(3).peak);
});

test("when the stars are out: none by day or in the rain; the brightest in the blue hour; all at night; clouds hide most", () => {
    assert.equal(starsOut("day", 40, false, null).level, 0);
    assert.equal(starsOut("golden", 3, false, null).level, 0);
    assert.equal(starsOut("night", -30, true, null).level, 0);
    const night = starsOut("night", -30, false, null);
    assert.equal(night.level, 1);
    assert.ok(night.faintest >= 8);
    const blue = starsOut("blue", -4, false, null);
    assert.ok(blue.level > 0 && blue.level < 1 && blue.faintest < 1.5, `${JSON.stringify(blue)}`);
    assert.equal(starsOut("blue", -1, false, null).level, 0);
    const cloudy = starsOut("night", -30, false, 100);
    assert.ok(cloudy.level < 0.2 && cloudy.level > 0);
    assert.equal(starsOut("night", -30, false, 0).level, 1);
});

test("meteor showers: the Geminids peak on 14 December; an ordinary night has a few shooting stars an hour", () => {
    const peak = showerAt(Date.parse("2026-12-14T12:00:00Z"));
    assert.equal(peak?.shower.name, "双子座流星雨");
    assert.ok(Math.abs(peak!.zhr - 150) < 1);
    assert.ok(showerAt(Date.parse("2026-03-01T12:00:00Z")) === null);
    assert.equal(meteorsPerHour(Date.parse("2026-03-01T12:00:00Z")), 5);
    assert.ok(meteorsPerHour(Date.parse("2026-12-14T12:00:00Z")) > 20);
    // the Quadrantids on 3 January, across the new year
    assert.equal(showerAt(Date.parse("2027-01-03T06:00:00Z"))?.shower.name, "象限仪座流星雨");
    assert.equal(showerAt(Date.parse("2026-12-22T12:00:00Z"))?.shower.name, "小熊座流星雨");
    assert.equal(showerAt(Date.parse("2026-12-31T20:00:00Z")), null);
});

test("a shooting star: a short streak across where it is put; a shower's flies away from its radiant; the others mostly fall", () => {
    const rnd = seeded(7);
    const mid: V3 = [-0.95, -0.1, Math.sqrt(1 - 0.95 ** 2 - 0.01)];
    const radiant: V3 = [-0.5, 0.3, Math.sqrt(1 - 0.34)];
    let falling = 0;
    for (let i = 0; i < 200; i++) {
        const m = newMeteor(rnd, i, mid, null);
        const len = angle(m.from, m.to);
        assert.ok(len > 4.9 && len < 17.1, `${len}`);
        // its middle where it was put
        const c: V3 = [m.from[0] + m.to[0], m.from[1] + m.to[1], m.from[2] + m.to[2]];
        const cl = Math.hypot(...c);
        assert.ok(angle([c[0] / cl, c[1] / cl, c[2] / cl], mid) < 0.01);
        assert.ok(Math.abs(Math.hypot(...m.from) - 1) < 1e-9 && Math.abs(Math.hypot(...m.to) - 1) < 1e-9);
        assert.ok(m.seconds >= 0.35 && m.seconds <= 0.95 && m.bright > 0.4 && m.bright <= 1);
        if (m.to[2] < m.from[2]) falling++;
        const s = newMeteor(rnd, i, mid, radiant);
        assert.ok(angle(s.to, radiant) > angle(s.from, radiant), "away from the radiant");
    }
    assert.ok(falling > 150, `${falling}`);
    // a radiant well below the horizon: an ordinary one
    const low = newMeteor(seeded(1), 0, mid, [0, 0, -1]);
    assert.ok(angle(low.from, low.to) > 4);
});

test("the clouds: drift by day and in the rain; only their detail in the golden and blue hours; not at night or in the dawn mist", () => {
    assert.deepEqual(cloudDrift("day", false), { amount: 1, detail: false });
    assert.deepEqual(cloudDrift("night", true), { amount: 1, detail: false });
    assert.equal(cloudDrift("golden", false).detail, true);
    assert.equal(cloudDrift("blue", false).detail, true);
    assert.equal(cloudDrift("night", false).amount, 0);
    assert.equal(cloudDrift("dawn", false).amount, 0);
    assert.equal(cloudDrift(null, false).amount, 0);
    // a west wind takes them east; an east wind west; never stopped, never racing
    assert.ok(driftSpeed(3, 270) > 0);
    assert.ok(driftSpeed(3, 90) < 0);
    assert.ok(driftSpeed(0, 270) >= 0.035 && driftSpeed(40, 270) <= 0.15);
});
