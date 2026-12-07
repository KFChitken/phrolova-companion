import { expect, it } from "vitest";
import { Rig } from "../../src/renderer/src/workshop/rig";
import type { LoadedModel } from "../../src/renderer/src/workshop/scene";

it("combines the user's hidden parts with current outfit opacity after the MMD update", () => {
    const shirt = { material: { alpha: 0 }, isVisible: false };
    const ribbon = { material: { alpha: 1 }, isVisible: true };
    let shirtOpacity = 0;
    const morph = {
        update: () => {
            shirt.material.alpha = shirtOpacity;
            // The MMD material proxy can make an opaque mesh visible again.
            ribbon.isVisible = true;
        }
    };
    const model = {
        model: { runtimeBones: [], morph }, bones: [], morphs: [], parts: { switches: [] }, chest: { mode: "off" },
        partMeshes: new Map([["shirt", [shirt]], ["ribbon", [ribbon]]])
    } as unknown as LoadedModel;
    const rig = new Rig(model);
    rig.autoBlink = false;
    rig.setHiddenParts(["ribbon"]);
    expect([shirt.isVisible, ribbon.isVisible]).toEqual([false, false]);
    shirtOpacity = 0.5;
    morph.update();
    expect([shirt.isVisible, ribbon.isVisible]).toEqual([true, false]);
    shirtOpacity = 0;
    rig.setHiddenParts([]);
    morph.update();
    expect([shirt.isVisible, ribbon.isVisible]).toEqual([false, true]);
});
