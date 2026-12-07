import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanPartChoice, type ModelParts } from "../src/shared/parts.ts";
import { OUTFIT_FRAME, readOutfitWardrobe, type OutfitWardrobe } from "../src/shared/outfits.ts";
import { normalizeWorkshop } from "../src/shared/workshop.ts";

const wardrobe: OutfitWardrobe = {
    looks: [{ id: "a", label: "A", parts: [{ id: "skirt", label: "Skirt" }] },
        { id: "b", label: "B", parts: [{ id: "coat", label: "Coat" }] }],
    defaultLook: "a", bra: [{ id: "top", label: "Top" }], briefs: [{ id: "bottom", label: "Bottom" }],
    rules: [{ morph: "showSkirt", all: ["skirt"] }, { morph: "showCoat", all: ["coat"] },
        { morph: "showTop", all: ["top"] }, { morph: "showBottom", all: ["bottom"] }, { morph: "restore", look: ["a"], none: ["skirt"] }]
};
const switches = ["legacy", ...wardrobe.rules.map(r => r.morph)];
const model: ModelParts = { switches: switches.map(name => ({ name, materials: [] })), unseen: [], parts: [], kinds: [], outfitWardrobe: wardrobe };

test("wardrobe reset, independent layers and per-look clothing survive reloading settings", () => {
    assert.deepEqual(cleanPartChoice(model, {}).switchesOn, ["showSkirt"]);
    const raw = { look: "b", changed: { a: ["skirt"] }, bra: "top", briefs: "bottom" };
    const saved = normalizeWorkshop({ outfits: { pmx: raw } }).outfits!.pmx;
    assert.deepEqual(cleanPartChoice(model, { outfit: saved }).switchesOn, ["showCoat", "showTop", "showBottom"]);
    assert.deepEqual(cleanPartChoice(model, { outfit: { ...saved, look: "a", bra: null } }).switchesOn, ["showBottom", "restore"]);
    assert.deepEqual(cleanPartChoice(model, { switchesOn: ["legacy"] }), { hidden: [], switchesOn: ["legacy"] });
});

test("a manifest must reference existing PMX morphs and clothing IDs", () => {
    const read = (w: unknown) => readOutfitWardrobe(OUTFIT_FRAME + JSON.stringify(w), new Set(switches));
    assert.deepEqual(read(wardrobe), wardrobe);
    assert.equal(read({ ...wardrobe, rules: [{ morph: "missing" }] }), undefined);
    assert.equal(read({ ...wardrobe, rules: [{ morph: "showTop", all: ["unknown"] }] }), undefined);
    assert.equal(read({ ...wardrobe, defaultLook: "missing" }), undefined);
});

test("keeping the arms out of the body is on unless the workshop settings turned it off", () => {
    assert.equal(normalizeWorkshop({}).render.bodyContact, true);
    assert.equal(normalizeWorkshop({ render: { bodyContact: false } }).render.bodyContact, false);
    assert.equal(normalizeWorkshop({ render: { bodyContact: "no" } }).render.bodyContact, true);
});
