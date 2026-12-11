import assert from "node:assert/strict";
import { test } from "node:test";

import {
    BEACON_MARK,
    BEAM_GAP,
    beaconAt,
    beamBearing,
    farBlur,
    flameAt,
    isFlame,
    isSoft,
    lampFlash,
    LIGHTHOUSE_MARK,
    mapLights,
    markOf,
    SEA_MARK,
    seaLook,
    sightOf,
    sightUv,
    TURN_SECONDS
} from "../src/shared/living.ts";
import { blenderPoint, plateUv, type M4, type V3 } from "../src/shared/study.ts";

const T = (x: number, y: number, z: number): M4 => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z, 0, 0, 0, 1];
/** A camera looking along Blender -Y (out to sea), at a position */
const lookAlongMinusY = (x: number, y: number, z: number): M4 => [-1, 0, 0, x, 0, 0, 1, y, 0, 1, 0, z, 0, 0, 0, 1];
const view = { camera: { matrix: lookAlongMinusY(1.0, 2.6, 1.5), lens: 26, sensorWidth: 36, sensorHeight: 24, sensorFit: "AUTO" as const }, width: 1920, height: 1080 };

// ---------- the town's lights, cut one from another ----------

/** A lights picture, black, 1920 wide; put(x, y, v) lights a pixel (warm, v its brightest channel) */
function lightsPicture(height: number, channels = 4): { px: Uint8Array; put: (x: number, y: number, v: number) => void } {
    const px = new Uint8Array(1920 * height * channels);
    return {
        px,
        put: (x, y, v) => {
            const i = (y * 1920 + x) * channels;
            px[i] = v;
            px[i + 1] = Math.round(v * 0.8);
            px[i + 2] = Math.round(v * 0.5);
            if (channels === 4) px[i + 3] = 255;
        }
    };
}

/** A window, a second one whose pixels only touch at their corners, a big lit front, a glow, a speck of noise */
function town(channels = 4): Uint8Array {
    const { px, put } = lightsPicture(24, channels);
    for (let y = 4; y <= 6; y++) for (let x = 4; x <= 6; x++) put(x, y, 200);
    // its soft edge: one pixel out, two pixels out, three pixels out
    put(7, 5, 20);
    put(8, 5, 12);
    put(9, 5, 12);
    put(14, 4, 180);
    put(15, 5, 180);
    put(16, 6, 180);
    for (let y = 8; y <= 17; y++) for (let x = 40; x <= 79; x++) put(x, y, 120);
    // too dim to be a light, and nothing lit next to it
    put(30, 20, 30);
    return px;
}

test("a lights picture is cut into its lights: each has a number of its own, its soft edge, its size", () => {
    const m = mapLights(town(), 1920, 24);
    assert.equal(m.count, 3);
    const at = (x: number, y: number): { id: number; big: number } | null => {
        const i = (y * 1920 + x) * 4;
        return m.data[i + 3] ? { id: m.data[i]! | (m.data[i + 1]! << 8), big: m.data[i + 2]! } : null;
    };
    const win = at(5, 5)!;
    const diag = at(15, 5)!;
    const front = at(60, 12)!;
    // every pixel of a light carries the light's number; pixels that touch at a corner are one light
    for (let y = 4; y <= 6; y++) for (let x = 4; x <= 6; x++) assert.equal(at(x, y)?.id, win.id);
    assert.equal(at(14, 4)?.id, diag.id);
    assert.equal(at(16, 6)?.id, diag.id);
    assert.equal(at(40, 8)?.id, front.id);
    assert.equal(at(79, 17)?.id, front.id);
    assert.equal(new Set([win.id, diag.id, front.id]).size, 3);
    // its soft edge goes with it two pixels out, no further; the dark between lights and a dim speck are no light
    assert.equal(at(7, 5)?.id, win.id);
    assert.equal(at(8, 5)?.id, win.id);
    assert.equal(at(9, 5), null);
    assert.equal(at(10, 5), null);
    assert.equal(at(30, 20), null);
    assert.equal(at(100, 12), null);
    // a small window, a big lit front
    assert.ok(win.big < 30, `${win.big}`);
    assert.ok(front.big > 180, `${front.big}`);
    assert.ok(diag.big <= win.big);
});

test("the same lights come out of a picture without an alpha channel, and of one rendered half the size", () => {
    const a = mapLights(town(), 1920, 24);
    const b = mapLights(town(3), 1920, 24, 3);
    assert.equal(b.count, a.count);
    assert.deepEqual(Array.from(b.data), Array.from(a.data));

    // half the size: a quarter of the pixels, the same size on the 0..255 scale
    const full = new Uint8Array(1920 * 40 * 4);
    for (let y = 10; y < 30; y++) for (let x = 100; x < 120; x++) full[(y * 1920 + x) * 4] = 200;
    const half = new Uint8Array(960 * 20 * 4);
    for (let y = 5; y < 15; y++) for (let x = 50; x < 60; x++) half[(y * 960 + x) * 4] = 200;
    const big = (m: { data: Uint8Array }, i: number): number => m.data[i * 4 + 2]!;
    assert.equal(big(mapLights(half, 960, 20), 10 * 960 + 55), big(mapLights(full, 1920, 40), 20 * 1920 + 110));

    // nothing lit: no lights, an empty map
    const none = mapLights(new Uint8Array(64 * 8 * 4), 64, 8);
    assert.equal(none.count, 0);
    assert.ok(none.data.every((v) => v === 0));
});

test("many lights: each keeps a number of its own, also past the first few thousand", () => {
    // a dot every 4 pixels: 480 x 5 lights
    const { px, put } = lightsPicture(20);
    for (let y = 1; y < 20; y += 4) for (let x = 0; x < 1920; x += 4) put(x, y, 255);
    const m = mapLights(px, 1920, 20);
    assert.equal(m.count, 480 * 5);
    const ids = new Set<number>();
    for (let y = 1; y < 20; y += 4) for (let x = 0; x < 1920; x += 4) ids.add(m.data[(y * 1920 + x) * 4]! | (m.data[(y * 1920 + x) * 4 + 1]! << 8));
    // (16 bits: a few of 2400 may share one, the shader only needs them to differ as a rule)
    assert.ok(ids.size > 2300, `${ids.size}`);
});

// ---------- how far out of focus a view is ----------

/**
 * A picture of what is where, as the room's file has it: sky (green) above a far shore (blue) whose line slants,
 * the sea (red and blue) below, something near (black) at the right; its edges as a lens `d` pixels out of focus
 * draws them
 */
function whatIsWhere(d: number, w = 1920, h = 1080): Uint8Array {
    const px = new Uint8Array(w * h * 4);
    // how much of a disc lies above a line t radii below its middle
    const above = (t: number): number => {
        const x = Math.max(-1, Math.min(1, t));
        return 0.5 - (x * Math.sqrt(1 - x * x) + Math.asin(x)) / Math.PI;
    };
    const enc = (v: number): number => Math.round(255 * Math.pow(Math.max(0, Math.min(1, v)), 1 / 2.2));
    const slant = 0.12;
    const k = Math.cos(Math.atan(slant));
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4;
            const shore = h * 0.35 + slant * x;
            const sky = d > 0 ? above(((y - shore) / (d / 2)) * k) : y < shore ? 1 : 0;
            const sea = d > 0 ? 1 - above((y - h * 0.6) / (d / 2)) : y >= h * 0.6 ? 1 : 0;
            const near = x >= w * 0.9 ? 0 : 1;
            px[i] = enc(sea * near);
            px[i + 1] = enc(sky * near);
            px[i + 2] = enc(Math.max(0, 1 - sky) * near);
            px[i + 3] = 255;
        }
    }
    return px;
}

test("how far out of focus a view is, from its picture of what is where", () => {
    const sharp = farBlur(whatIsWhere(0), 1920, 1080);
    const a = farBlur(whatIsWhere(20), 1920, 1080);
    const b = farBlur(whatIsWhere(50), 1920, 1080);
    const c = farBlur(whatIsWhere(80), 1920, 1080);
    assert.ok(sharp < 1, `${sharp}`);
    // the wider the lens draws a point, the more: about its radius on long straight edges
    assert.ok(a > 6 && a < 14, `${a}`);
    assert.ok(b > 18 && b < 32, `${b}`);
    assert.ok(c > b * 1.3 && c < 52, `${c}`);
    // in focus, out of focus (from half a percent of the picture's width)
    assert.equal(isSoft(sharp, 1920), false);
    assert.equal(isSoft(4.6, 1920), false);
    assert.equal(isSoft(b, 1920), true);
    assert.equal(isSoft(4.6, 640), true);
    // the same picture without an alpha channel
    const rgba = whatIsWhere(50, 480, 270);
    const rgb = new Uint8Array(480 * 270 * 3);
    for (let i = 0; i < 480 * 270; i++) rgb.set(rgba.subarray(i * 4, i * 4 + 3), i * 3);
    assert.equal(farBlur(rgb, 480, 270, 3), farBlur(rgba, 480, 270));
    // nothing to go by: all sky, all near, a picture too small
    assert.equal(farBlur(new Uint8Array(320 * 200 * 4).fill(255), 320, 200), 0);
    assert.equal(farBlur(new Uint8Array(320 * 200 * 4), 320, 200), 0);
    assert.equal(farBlur(whatIsWhere(4, 16, 16), 16, 16), 0);
});

// ---------- what a view's camera sees ----------

test("where a point of the room is in a view's pictures, in the room's own metres", () => {
    const s = sightOf(view);
    assert.deepEqual(s.size, [1920, 1080]);
    assert.deepEqual(s.pos, [1.0, 2.6, 1.5]);
    const near = (a: [number, number] | null, u: number, v: number): void => {
        assert.ok(a && Math.abs(a[0] - u) < 1e-9 && Math.abs(a[1] - v) < 1e-9, `${JSON.stringify(a)} != ${u}, ${v}`);
    };
    // straight ahead: the middle
    near(sightUv(s, [1.0, -7.4, 1.5]), 0.5, 0.5);
    // a 26 mm lens on a 36 mm sensor: the picture's edge is 18/26 to the side of straight ahead, and 9/16 of
    // that above it. Looking along -Y, the right is -X
    const th = 18 / 26;
    near(sightUv(s, [1.0 - 10 * th, -7.4, 1.5]), 1, 0.5);
    near(sightUv(s, [1.0 + 10 * th, -7.4, 1.5]), 0, 0.5);
    near(sightUv(s, [1.0, -7.4, 1.5 + (10 * th * 9) / 16]), 0.5, 1);
    near(sightUv(s, [1.0, -7.4, 1.5 - (5 * th * 9) / 16]), 0.5, 0.25);
    // behind the camera
    assert.equal(sightUv(s, [1.0, 9, 1.5]), null);

    // through (u, v) the camera looks along f + x (2u - 1) + y (2v - 1): the way to the point that is there
    for (const p of [[-808, -552, 34], [3, -40, -14], [-0.5, 0.2, 2.2]] as V3[]) {
        const uv = sightUv(s, p)!;
        const dir = [0, 1, 2].map((i) => s.f[i]! + s.x[i]! * (2 * uv[0] - 1) + s.y[i]! * (2 * uv[1] - 1));
        const to = [p[0] - s.pos[0], p[1] - s.pos[1], p[2] - s.pos[2]];
        const k = to[1]! / dir[1]!;
        for (let i = 0; i < 3; i++) assert.ok(Math.abs(dir[i]! * k - to[i]!) < 1e-6 * Math.max(1, Math.abs(to[i]!)), `${p} axis ${i}`);
        // … and the same place the app's own (left-handed, 12.5 units a metre) reckoning gives
        const app = plateUv(view, blenderPoint(p))!;
        assert.ok(Math.abs(app[0] - uv[0]) < 1e-9 && Math.abs(app[1] - uv[1]) < 1e-9, `${p}: ${app} != ${uv}`);
    }

    // a camera whose matrix carries a scale sees the same
    const m = view.camera.matrix;
    const scaled = { ...view, camera: { ...view.camera, matrix: m.map((v, i) => (i % 4 < 3 && i < 12 ? v * 2.5 : v)) as M4 } };
    near(sightUv(sightOf(scaled), [1.0 - 10 * th, -7.4, 1.5]), 1, 0.5);
});

test("the room's marks", () => {
    const scene = { anchors: { [SEA_MARK]: { matrix: T(0, -4000, -14) }, [LIGHTHOUSE_MARK]: { matrix: T(-808, -552, 34) } } };
    assert.deepEqual(markOf(scene, SEA_MARK), [0, -4000, -14]);
    assert.deepEqual(markOf(scene, LIGHTHOUSE_MARK), [-808, -552, 34]);
    assert.equal(markOf(scene, BEACON_MARK), null);
});

// ---------- the lighthouse, the harbour light, the lantern, the sea ----------

test("the lighthouse: one turn every twelve seconds, a double flash when its beams come round to you", () => {
    assert.equal(beamBearing(0), 0);
    assert.ok(Math.abs(beamBearing(TURN_SECONDS / 4) - Math.PI / 2) < 1e-12);
    assert.ok(Math.abs(beamBearing(TURN_SECONDS * 3 + 1) - beamBearing(1)) < 1e-9);
    const lamp: V3 = [-808, -552, 34];
    const eye: V3 = [1.95, -0.38, 1.46];
    const toEye = Math.atan2(eye[1] - lamp[1], eye[0] - lamp[0]);
    // a beam straight at you, the second beam straight at you, both pointing away
    assert.ok(lampFlash(toEye, lamp, eye) > 1);
    assert.ok(lampFlash(toEye - BEAM_GAP, lamp, eye) > 1);
    assert.ok(lampFlash(toEye + Math.PI, lamp, eye) < 1e-6);
    assert.ok(lampFlash(toEye + 0.3, lamp, eye) < 0.05);
    // over one turn: two flashes, close together, dark the rest of the time
    let flashes = 0;
    let bright = 0;
    let was = false;
    const steps = 2400;
    for (let i = 0; i < steps; i++) {
        const f = lampFlash(beamBearing((i / steps) * TURN_SECONDS), lamp, eye);
        const on = f > 0.5;
        if (on && !was) flashes++;
        if (on) bright++;
        was = on;
    }
    assert.equal(flashes, 2);
    assert.ok(bright / steps < 0.05, `${bright / steps}`);
});

test("the harbour light: on three seconds, out one", () => {
    for (const t of [0.2, 1, 2, 2.8, 4.2, 6.8, 401]) assert.ok(beaconAt(t) > 0.95, `on at ${t}: ${beaconAt(t)}`);
    for (const t of [3.05, 3.5, 3.95, 7.5, 403.5]) assert.ok(beaconAt(t) < 0.06, `out at ${t}: ${beaconAt(t)}`);
    for (let t = 0; t < 8; t += 0.013) assert.ok(beaconAt(t) >= 0.05 && beaconAt(t) <= 1);
});

test("the lantern's flame wavers round its steady light, smoothly, a draught pulling it down now and then", () => {
    let lo = Infinity;
    let hi = -Infinity;
    let sum = 0;
    let n = 0;
    let jump = 0;
    let before = flameAt(0);
    for (let t = 0.01; t < 600; t += 0.01) {
        const f = flameAt(t);
        lo = Math.min(lo, f);
        hi = Math.max(hi, f);
        sum += f;
        n++;
        jump = Math.max(jump, Math.abs(f - before));
        before = f;
    }
    assert.ok(hi > 0.05 && hi < 0.13, `${hi}`);
    assert.ok(lo < -0.12 && lo > -0.3, `${lo}`);
    assert.ok(Math.abs(sum / n) < 0.03, `${sum / n}`);
    assert.ok(jump < 0.05, `${jump}`);
    // each lantern its own: the same flame a while later is another
    assert.notEqual(flameAt(12.3), flameAt(12.3 + 37.7));
    assert.equal(isFlame("lantern_灯光_夜里_灯笼"), true);
    assert.equal(isFlame("Candle.001"), true);
    assert.equal(isFlame("桌上的蜡烛"), true);
    assert.equal(isFlame("festoon_灯光_夜里_0"), false);
    assert.equal(isFlame("sun_day"), false);
    assert.equal(isFlame(null), false);
    assert.equal(isFlame(undefined), false);
});

test("how the sea and the air look by the hour, the weather and the wind", () => {
    const calm = seaLook("day", 40, false, 0);
    const breeze = seaLook("day", 40, false, 4);
    const gale = seaLook("day", 40, false, 30);
    // the waves run in from the open sea (it lies toward -Y) whatever the wind: it only makes them rougher
    for (const s of [calm, breeze, gale]) {
        assert.ok(Math.abs(Math.hypot(s.run[0], s.run[1]) - 1) < 1e-12);
        assert.ok(s.run[1] > 0.5);
        assert.deepEqual(s.run, calm.run);
    }
    assert.equal(calm.rough, 0.6);
    assert.ok(breeze.rough > 1 && breeze.rough < 1.3);
    assert.equal(gale.rough, 1.8);
    assert.ok(seaLook("day", 40, true, 4).rough > breeze.rough);
    // the sun on the water flashes most when it is low; under rain hardly at all
    assert.ok(seaLook("golden", 5, false, 4).glint > breeze.glint);
    assert.ok(seaLook("day", 40, true, 4).glint < 0.3);
    // stars on a dry night only
    assert.equal(seaLook("night", -30, false, 4).stars, 1);
    assert.equal(seaLook("night", -30, true, 4).stars, 0);
    assert.equal(seaLook("blue", -4, false, 4).stars, 0);
    // the lighthouse's beams show in the haze once it is dark, more in the rain; not by day
    assert.equal(breeze.haze, 0);
    assert.equal(seaLook("golden", 3, false, 4).haze, 0);
    const dusk = seaLook("blue", -4, false, 4).haze;
    assert.ok(dusk > 0 && dusk < 0.3, `${dusk}`);
    assert.equal(seaLook("night", -30, false, 4).haze, 0.5);
    assert.equal(seaLook("night", -30, true, 4).haze, 1);
});
