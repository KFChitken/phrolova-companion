import assert from "node:assert/strict";
import { test } from "node:test";

import { pinSideLocks } from "../src/shared/sideLocks.ts";

const body = (name: string, physicsMode = 1) => ({ name, physicsMode });

test("her side locks and their weights follow her head; her bangs and the rest keep their physics", () => {
    const meta = {
        rigidBodies: [
            body("頭", 0),
            body("左Shair_1"),
            body("左Shair_3锤"),
            body("右Shair_2", 2),
            body("Fhair_A_1"),
            body("Shair_x"),
            body("左DressC_0_1")
        ]
    };
    assert.equal(pinSideLocks(meta), 3);
    assert.deepEqual(
        meta.rigidBodies.map((b) => b.physicsMode),
        [0, 0, 0, 0, 1, 1, 1]
    );
});

test("a model without her side locks is left as it is", () => {
    const meta = { rigidBodies: [body("もみあげ_L"), body("髪_1"), body("胸", 0)] };
    assert.equal(pinSideLocks(meta), 0);
    assert.deepEqual(
        meta.rigidBodies.map((b) => b.physicsMode),
        [1, 1, 0]
    );
});
