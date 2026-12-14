import assert from "node:assert/strict";
import { test } from "node:test";

import { extentChanged, fitPetWindow, footRatioOf, hangBelow, isModelExtent, type ModelExtent, unionExtent } from "../src/shared/fit.ts";
import { DEFAULT_CONFIG, removeModel } from "../src/shared/config.ts";

const M = { width: 340, height: 600 };
const screen = { width: 1440, height: 875 };
const body = 18;
// an ordinary model: head and hands inside the preset framing
const ordinary: ModelExtent = { top: 18.3, bottom: 0, radius: 4.5, body };

test("an ordinary model keeps the preset window and framing", () => {
    const fit = fitPetWindow(ordinary, M, screen);
    assert.equal(fit.width, 340);
    assert.equal(fit.height, 600);
    assert.ok(Math.abs(fit.frame!.top - body * 1.03) < 1e-9 && Math.abs(fit.frame!.bottom + body * 0.03) < 1e-9);
    assert.ok(Math.abs(footRatioOf(fit.frame) - footRatioOf(null)) < 1e-9, "feet where the plain framing has them");
});

test("no measurement yet: the plain preset", () => {
    assert.deepEqual(fitPetWindow(null, M, screen), { width: 340, height: 600, frame: null });
});

test("wings and a crown grow the window around them, at the same scale", () => {
    const winged: ModelExtent = { top: 23.5, bottom: 0, radius: 11.4, body };
    const fit = fitPetWindow(winged, M, screen);
    const pxPerUnit = 600 / (body * 1.06);
    assert.ok(fit.frame!.top > 23.5 && fit.frame!.half > 11.4, "with room to spare");
    assert.equal(fit.height, Math.round((fit.frame!.top - fit.frame!.bottom) * pxPerUnit));
    assert.equal(fit.width, Math.round(2 * fit.frame!.half * pxPerUnit));
    assert.ok(fit.width > 700 && fit.height > 750);
    // her feet stay near the bottom: only her head side grew
    assert.ok(footRatioOf(fit.frame) > 0.97);
});

test("hair reaching below her feet grows the window downward", () => {
    const fit = fitPetWindow({ top: 18.3, bottom: -2, radius: 4.5, body }, M, screen);
    assert.ok(fit.frame!.bottom < -2);
    assert.ok(fit.height > 600);
    assert.ok(footRatioOf(fit.frame) < 0.9);
});

test("too big for the screen: everything is drawn smaller, nothing is cut off", () => {
    const huge: ModelExtent = { top: 40, bottom: 0, radius: 30, body };
    const fit = fitPetWindow(huge, M, screen);
    assert.ok(fit.width <= 0.92 * screen.width + 1 && fit.height <= 0.92 * screen.height + 1);
    // the frame still holds all of it, and the window keeps its shape
    assert.ok(fit.frame!.top > 40 && fit.frame!.half > 30);
    const aspect = (2 * fit.frame!.half) / (fit.frame!.top - fit.frame!.bottom);
    assert.ok(Math.abs(fit.width / fit.height - aspect) < 0.01);
});

test("the size presets set the scale", () => {
    const winged: ModelExtent = { top: 23.5, bottom: 0, radius: 11.4, body };
    const s = fitPetWindow(winged, { width: 260, height: 460 }, screen);
    const l = fitPetWindow(winged, { width: 440, height: 780 }, screen);
    assert.ok(s.width < l.width && s.height < l.height);
});

test("extents: union, change, validation", () => {
    const a: ModelExtent = { top: 20, bottom: 0, radius: 5, body };
    const b: ModelExtent = { top: 19, bottom: -1, radius: 8, body };
    assert.deepEqual(unionExtent(a, b), { top: 20, bottom: -1, radius: 8, body });
    assert.deepEqual(unionExtent(null, b), b);
    assert.equal(extentChanged(a, { ...a, top: 20.1 }), false, "a tenth of a unit is noise");
    assert.equal(extentChanged(a, { ...a, radius: 6 }), true);
    assert.equal(extentChanged(null, a), true);
    assert.equal(isModelExtent(a), true);
    assert.equal(isModelExtent({ top: 1, bottom: 2, radius: 1, body: 1 }), false);
    assert.equal(isModelExtent({ top: 2, bottom: 0, radius: 1, body: 0 }), false);
    assert.equal(isModelExtent({ top: "2", bottom: 0, radius: 1, body: 1 }), false);
    assert.equal(isModelExtent(null), false);
});

test("removing a model from the wardrobe forgets its measured size too", () => {
    const config = {
        ...DEFAULT_CONFIG,
        models: [{ name: "a", path: "/a.pmx" }, { name: "b", path: "/b.pmx" }],
        currentModel: "/a.pmx",
        modelExtents: { "/a.pmx": ordinary, "/b.pmx": ordinary }
    };
    const next = removeModel(config, "/a.pmx");
    assert.deepEqual(Object.keys(next.modelExtents), ["/b.pmx"]);
});

test("room below her feet for legs hanging off a window's edge: same scale, same width, only the bottom grows", () => {
    const fit = fitPetWindow(ordinary, M, screen);
    const pxPerUnit = fit.height / (fit.frame!.top - fit.frame!.bottom);
    const hung = hangBelow(fit, 9.5);
    assert.equal(hung.width, fit.width, "never narrower or wider");
    assert.equal(hung.frame!.top, fit.frame!.top);
    assert.equal(hung.frame!.half, fit.frame!.half);
    assert.ok(Math.abs(hung.frame!.bottom - (fit.frame!.bottom - 9.5)) < 1e-9);
    assert.equal(hung.height, Math.round((hung.frame!.top - hung.frame!.bottom) * pxPerUnit), "she is drawn at the size she was");
    // the line she stood on is the same number of pixels from the top of the window
    assert.ok(Math.abs(footRatioOf(hung.frame) * hung.height - footRatioOf(fit.frame) * fit.height) < 1);
    // taller than the screen is fine: the window may reach past the bottom of it
    const big = hangBelow(fitPetWindow(ordinary, { width: 480, height: 840 }, screen), 9.5);
    assert.ok(big.height > screen.height);
    // nothing to add, or nothing measured to add to
    assert.equal(hangBelow(fit, 0), fit);
    assert.equal(hangBelow(fit, -3), fit);
    assert.equal(hangBelow(fit, Number.NaN), fit);
    const plain = fitPetWindow(null, M, screen);
    assert.equal(hangBelow(plain, 9.5), plain);
});

test("…and to her sides: what hangs from her hips lies out along the edge beside her", () => {
    const fit = fitPetWindow(ordinary, M, screen);
    const pxPerUnit = fit.height / (fit.frame!.top - fit.frame!.bottom);
    const wide = hangBelow(fit, 9.5, 8.1);
    assert.equal(wide.frame!.half, 8.1);
    assert.equal(wide.width, Math.round(2 * 8.1 * pxPerUnit), "wider at the size she was drawn at");
    assert.equal(wide.height, hangBelow(fit, 9.5).height, "as tall as without");
    // a model whose window is that wide already (wings) keeps its width; side room alone, standing, adds nothing
    assert.equal(hangBelow(fit, 9.5, 3).width, fit.width);
    assert.equal(hangBelow(fit, 9.5, 3).frame!.half, fit.frame!.half);
    assert.equal(hangBelow(fit, 0, 8.1), fit);
    assert.equal(hangBelow(fit, 9.5, Number.NaN).width, fit.width);
});
