import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_CONFIG, normalizeChatSettings, removeModel, wrapDegrees, type AppConfig } from "../src/shared/config.ts";

const pose = { down: 60, forward: 0, elbow: 10, fingers: 10 };
const wardrobe = (): AppConfig => ({
    ...DEFAULT_CONFIG,
    models: [
        { name: "a", path: "/m/a.pmx" },
        { name: "b", path: "/m/b.pmx" },
        { name: "c", path: "/m/c.pmx" }
    ],
    currentModel: "/m/b.pmx",
    modelSettings: { "/m/b.pmx": { armPose: pose }, "/m/c.pmx": { armPose: pose } }
});

test("removing the model she wears switches to the next one and drops its own settings", () => {
    const next = removeModel(wardrobe(), "/m/b.pmx");
    assert.deepEqual(next.models.map((m) => m.path), ["/m/a.pmx", "/m/c.pmx"]);
    assert.equal(next.currentModel, "/m/c.pmx");
    assert.deepEqual(Object.keys(next.modelSettings), ["/m/c.pmx"]);
});

test("removing the last model in the list switches to the previous one", () => {
    const config = { ...wardrobe(), currentModel: "/m/c.pmx" };
    assert.equal(removeModel(config, "/m/c.pmx").currentModel, "/m/b.pmx");
});

test("removing another model keeps what she wears", () => {
    const next = removeModel(wardrobe(), "/m/a.pmx");
    assert.equal(next.currentModel, "/m/b.pmx");
    assert.equal(next.models.length, 2);
});

test("removing the only model leaves the wardrobe empty", () => {
    const config = { ...DEFAULT_CONFIG, models: [{ name: "a", path: "/m/a.pmx" }], currentModel: "/m/a.pmx" };
    const next = removeModel(config, "/m/a.pmx");
    assert.deepEqual(next.models, []);
    assert.equal(next.currentModel, null);
});

test("removing an unknown path changes nothing", () => {
    const config = wardrobe();
    assert.equal(removeModel(config, "/nope.pmx"), config);
});

test("angles wrap into [-180, 180)", () => {
    assert.equal(wrapDegrees(0), 0);
    assert.equal(wrapDegrees(190), -170);
    assert.equal(wrapDegrees(-190), 170);
    assert.equal(wrapDegrees(540), -180);
    assert.equal(wrapDegrees(45), 45);
});

test("Fable can fold memory but not chat", () => {
    const s = normalizeChatSettings({ model: "claude-fable-5-2", memoryModel: "claude-fable-5-2" });
    assert.equal(s.model, "claude-sonnet-5-5");
    assert.equal(s.memoryModel, "claude-fable-5-2");
    assert.equal(normalizeChatSettings({ memoryModel: "gpt-5" }).memoryModel, "claude-opus-5-5");
});
