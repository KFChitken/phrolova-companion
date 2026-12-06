// The workshop's looks (一键效果) and soft shading: the gradient that replaces a material's toon texture, the looks'
// settings, and settings from older files picking up sensible defaults for the new fields.
import assert from "node:assert/strict";
import { test } from "node:test";

import {
    keepsOwnShading,
    PMX_CAST_SELF_SHADOW,
    PMX_GROUND_SHADOW,
    PMX_RECEIVE_SELF_SHADOW,
    RAMP_SIZE,
    rampColor,
    rampPixels,
    shadeHue
} from "../src/shared/shading.ts";
import {
    currentLook,
    DEFAULT_LIGHT,
    DEFAULT_RENDER,
    LOOK_RENDER_KEYS,
    LOOKS,
    normalizeLight,
    normalizeRender,
    withLook
} from "../src/shared/workshop.ts";

const lum = (c: number[]): number => 0.299 * c[0]! + 0.587 * c[1]! + 0.114 * c[2]!;

test("the soft gradient goes from the shade to the lit colour, and never backwards", () => {
    const shade: [number, number, number] = [1, 0.8, 0.75];
    for (const softness of [0, 0.4, 1]) {
        let prev = -1;
        for (let i = 0; i <= 20; i++) {
            const l = lum(rampColor(i / 20, softness, 0.8, shade));
            assert.ok(l >= prev - 1e-9, `softness ${softness}: brighter toward the light`);
            prev = l;
        }
        assert.ok(lum(rampColor(1, softness, 0.8, shade)) > 0.99, "facing the light = the lit colour");
    }
    // softness 1 is plain Lambert: halfway facing = halfway between shade and light
    const dark = rampColor(0, 1, 1, [1, 1, 1]);
    assert.deepEqual(dark, [0, 0, 0], "depth 1 = black, only the ambient light left");
    assert.ok(Math.abs(lum(rampColor(0.5, 1, 1, [1, 1, 1])) - 0.5) < 1e-9);
    // softness 0 is a sharp line: just past it fully lit, just before it fully shaded
    assert.ok(lum(rampColor(0.33, 0, 1, [1, 1, 1])) > 0.95);
    assert.ok(lum(rampColor(0.27, 0, 1, [1, 1, 1])) < 0.05);
    // depth 0 = no shade at all
    assert.deepEqual(rampColor(0, 0.5, 0, shade), [1, 1, 1]);
});

test("the shaded side keeps the hue of the model's own shade", () => {
    assert.deepEqual(shadeHue([0.8, 0.6, 0.6]).map((c) => +c.toFixed(6)), [1, 0.75, 0.75]);
    assert.deepEqual(shadeHue([0.01, 0.01, 0.02]), [1, 1, 1], "near-black: neutral");
    assert.deepEqual(shadeHue(null), [1, 1, 1]);
    const c = rampColor(0, 1, 0.5, shadeHue([0.8, 0.6, 0.6]));
    assert.ok(c[0] > c[1] && c[1] === c[2], "a warm shade stays warm");
});

test("the gradient texture: one row per step, bottom row first, opaque", () => {
    const px = rampPixels(1, 1, [1, 1, 1]);
    assert.equal(px.length, RAMP_SIZE * 4);
    assert.ok(px[0]! < 5, "bottom row (facing away) is dark");
    assert.ok(px[(RAMP_SIZE - 1) * 4]! > 250, "top row (facing the light) is lit");
    for (let i = 0; i < RAMP_SIZE; i++) assert.equal(px[i * 4 + 3], 255);
});

test("parts the model's author keeps out of light and shade keep their own shading (eye whites stay white)", () => {
    const all = 0x01 | PMX_GROUND_SHADOW | PMX_CAST_SELF_SHADOW | PMX_RECEIVE_SELF_SHADOW | 0x10;
    // Phrolova's eyes: double-sided only, no shadows at all, toon_no.png (white top to bottom)
    assert.equal(keepsOwnShading(0x01, null), true, "no shadow flags: kept before the toon is even read");
    assert.equal(keepsOwnShading(0x01, { shade: [0.5, 0.5, 0.5], lit: [1, 1, 1] }), true);
    // a part that takes shadows but whose toon has no shade: lit the same everywhere on purpose
    assert.equal(keepsOwnShading(all, { shade: [1, 1, 1], lit: [1, 1, 1] }), true);
    assert.equal(keepsOwnShading(all, { shade: [0.5, 0.5, 0.5], lit: [0.5 + 1 / 255, 0.5, 0.5] }), true, "a rounding step apart is still flat");
    // hair / clothes (toon_fog2: a faint cyan shade) and the face (floor shadow only, toon_skin0) get the gradient
    assert.equal(keepsOwnShading(all, { shade: [248 / 255, 1, 1], lit: [1, 1, 1] }), false);
    assert.equal(keepsOwnShading(0x01 | PMX_GROUND_SHADOW | 0x10, { shade: [1, 234 / 255, 228 / 255], lit: [1, 1, 1] }), false);
    assert.equal(keepsOwnShading(all, null), false, "not read yet: gradient until known");
});

test("settings from before the looks get the old behaviour", () => {
    const r = normalizeRender({ outline: false, bloom: 0.3 });
    assert.equal(r.shading, "toon");
    assert.equal(r.selfShadow, false);
    assert.equal(r.ao, 0);
    assert.equal(r.filmic, false);
    assert.equal(r.outline, false, "what was there stays");
    assert.equal(normalizeLight({}).ambientFalloff, 0, "ambient the same from every side, as before");
    const bad = normalizeRender({ shading: "pbr", softness: 9, shadowDepth: -1, ao: 7, selfShadow: "yes" });
    assert.equal(bad.shading, "toon");
    assert.equal(bad.softness, 1);
    assert.equal(bad.shadowDepth, 0);
    assert.equal(bad.ao, 2);
    assert.equal(bad.selfShadow, false);
});

test("looks: valid settings, a reference-like one, and they leave quality / physics / debug alone", () => {
    assert.ok(LOOKS.length >= 4);
    assert.equal(new Set(LOOKS.map((l) => l.id)).size, LOOKS.length, "unique ids");
    for (const look of LOOKS) {
        assert.deepEqual(normalizeLight(look.light), look.light, `${look.id}: light within range`);
        const render = { ...DEFAULT_RENDER, ...look.render };
        assert.deepEqual(normalizeRender(render), render, `${look.id}: render within range`);
        assert.deepEqual(Object.keys(look.render).sort(), [...LOOK_RENDER_KEYS].sort());
    }
    const mmd = LOOKS.find((l) => l.id === "mmd")!;
    assert.deepEqual(mmd.light, DEFAULT_LIGHT, "MMD 原样 = the default lights");
    assert.equal(mmd.render.shading, "toon");
    const real = LOOKS.find((l) => l.id === "soft-real")!;
    assert.equal(real.light.backgroundColor, "#404040", "mid-grey backdrop like the reference");
    assert.equal(real.render.outline, false);
    assert.equal(real.render.shading, "soft");
    assert.ok(real.render.selfShadow && real.render.ao > 0);

    const mine = { ...DEFAULT_RENDER, scale: 2, antialias: "fxaa" as const, physics: false, dof: true, wireframe: true, bones: true };
    const next = withLook(mine, real);
    assert.equal(next.render.scale, 2);
    assert.equal(next.render.antialias, "fxaa");
    assert.equal(next.render.physics, false);
    assert.equal(next.render.dof, true);
    assert.equal(next.render.wireframe, true);
    assert.equal(next.render.shading, "soft");
    assert.deepEqual(next.light, real.light);
    assert.notEqual(next.light, real.light, "a copy, so editing it later does not change the look");
    assert.equal(currentLook(next.light, next.render), "soft-real");
    next.render.ao = 0.5;
    assert.equal(currentLook(next.light, next.render), null, "changed after choosing it: no longer that look");
    assert.equal(currentLook(DEFAULT_LIGHT, DEFAULT_RENDER), "mmd");
});
