import assert from "node:assert/strict";
import { test } from "node:test";

import { normalizeHome } from "../src/shared/home.ts";
import type { PartChoice } from "../src/shared/parts.ts";
import { followLabel, normalizeRoomWear, partWords, resolveWear, type RoomWear, wearWithModel, wearWithParts } from "../src/shared/roomWear.ts";
import { isPhrolovaPlace, placeOf } from "../src/shared/wardrobe.ts";

const OFFICIAL = "/d/弗洛洛/弗洛洛.pmx";
const LUNA = "/d/弗洛洛_LUNA_PMX_v2/弗洛洛_LUNA_v3.pmx";
const FENNY = "/d/芬妮-澄意 夕晖蜜约/芬妮.pmx";
const models = [
    { name: "芬妮", path: FENNY },
    { name: "弗洛洛", path: OFFICIAL },
    { name: "弗洛洛_LUNA_v3", path: LUNA }
];
const hers = (p: string): boolean => p === OFFICIAL || p === LUNA;
/** How the pet has each model's parts: gloves off on the official one */
const petParts: Record<string, PartChoice> = { [OFFICIAL]: { hidden: ["UP_Glove"], switchesOn: [] } };
const partsOf = (p: string): PartChoice => petParts[p] ?? { hidden: [], switchesOn: [] };
const wear = (own: RoomWear, current: string | null, list = models) => resolveWear({ own, models: list, hers, current, partsOf });

test("a room's own model, while it is one of hers in the wardrobe", () => {
    const w = wear({ model: LUNA, hidden: {} }, OFFICIAL);
    assert.equal(w.model, LUNA);
    assert.equal(w.name, "弗洛洛_LUNA_v3");
    assert.equal(w.own.model, LUNA);
    assert.deepEqual(
        w.choices.map((c) => c.path),
        [OFFICIAL, LUNA],
        "only her models, in wardrobe order"
    );
});

test("a room without its own follows the pet", () => {
    const w = wear({ model: null, hidden: {} }, LUNA);
    assert.equal(w.model, LUNA);
    assert.equal(w.own.model, null);
    assert.deepEqual(w.pet, { name: "弗洛洛_LUNA_v3", path: LUNA, hers: true });
});

test("her home is hers: a pet in another character's model leaves her in the first of her own", () => {
    const w = wear({ model: null, hidden: {} }, FENNY);
    assert.equal(w.model, OFFICIAL);
    assert.equal(w.pet?.hers, false);
    // a room's own choice of another character (an older setting) is not used either
    assert.equal(wear({ model: FENNY, hidden: {} }, OFFICIAL).model, OFFICIAL);
    assert.equal(wear({ model: FENNY, hidden: {} }, OFFICIAL).own.model, null);
});

test("a wardrobe without any of hers: the home still shows the pet's model", () => {
    const w = wear({ model: null, hidden: {} }, FENNY, [models[0]!]);
    assert.equal(w.model, FENNY);
    assert.deepEqual(w.choices, []);
    assert.equal(wear(NO_OWN(), null, []).model, null);
});

test("a room's model taken out of the wardrobe since: back to the pet's", () => {
    assert.equal(wear({ model: "/d/旧的睡衣.pmx", hidden: {} }, LUNA).model, LUNA);
});

test("parts: as the pet has them, unless the room has its own for that model", () => {
    const usual = wear({ model: OFFICIAL, hidden: {} }, LUNA);
    assert.deepEqual(usual.parts.hidden, ["UP_Glove"]);
    assert.equal(usual.ownParts, false);
    const own = wear({ model: OFFICIAL, hidden: { [OFFICIAL]: ["Down_Bag"], [LUNA]: ["LUNA_服1"] } }, LUNA);
    assert.deepEqual(own.parts.hidden, ["Down_Bag"]);
    assert.equal(own.ownParts, true);
    // a room following the pet keeps its parts per model: the wings stay off when the pet wears LUNA
    const follow = wear({ model: null, hidden: { [LUNA]: ["LUNA_服1"] } }, LUNA);
    assert.deepEqual(follow.parts.hidden, ["LUNA_服1"]);
    // all parts on in the room is its own choice too (not "as the pet")
    const allOn = wear({ model: OFFICIAL, hidden: { [OFFICIAL]: [] } }, LUNA);
    assert.deepEqual(allOn.parts.hidden, []);
    assert.equal(allOn.ownParts, true);
});

test("picking a model keeps the parts per model; parts null goes back to the pet's", () => {
    let own: RoomWear = { model: null, hidden: {} };
    own = wearWithParts(own, OFFICIAL, ["Down_Bag", "Down_Bag"]);
    assert.deepEqual(own.hidden, { [OFFICIAL]: ["Down_Bag"] });
    own = wearWithModel(own, LUNA);
    assert.equal(own.model, LUNA);
    assert.deepEqual(own.hidden, { [OFFICIAL]: ["Down_Bag"] });
    own = wearWithParts(own, OFFICIAL, null);
    assert.deepEqual(own, { model: LUNA, hidden: {} });
});

test("room choices read from config.json: bad values dropped, rooms that are gone left out", () => {
    assert.deepEqual(normalizeRoomWear({ model: 3, hidden: { a: ["x", 2, "x"], b: "no" } }), { model: null, hidden: { a: ["x"] } });
    const h = normalizeHome({
        rooms: [{ name: "卧室", path: "/r/卧室.study.json" }],
        wear: {
            "/r/卧室.study.json": { model: OFFICIAL, hidden: {} },
            "/r/没了.study.json": { model: OFFICIAL, hidden: {} },
            "/r/卧室2.study.json": "x"
        }
    });
    assert.deepEqual(Object.keys(h.wear), ["/r/卧室.study.json"]);
    assert.deepEqual(normalizeHome({}).wear, {});
});

test("her models are the wardrobe's 「鸣潮 → 弗洛洛」, by name or set by hand", () => {
    assert.ok(isPhrolovaPlace(placeOf(OFFICIAL)));
    assert.ok(isPhrolovaPlace(placeOf("/d/鸣潮/Phrolova KuroFest.pmx")));
    assert.ok(!isPhrolovaPlace(placeOf(FENNY)));
    // a pyjama model found elsewhere, put under her by hand (「归到…」)
    assert.ok(isPhrolovaPlace(placeOf("/d/睡衣/pajama.pmx", null, { game: "鸣潮", character: "弗洛洛" })));
    assert.ok(!isPhrolovaPlace(placeOf("/d/睡衣/pajama.pmx")));
});

test("「跟桌宠一样」 names what she would wear by it, not what the room has now", () => {
    assert.equal(followLabel(wear(NO_OWN(), OFFICIAL)), "跟桌宠一样（弗洛洛）");
    // the pet is not her: following gives the first of hers, even while the room has LUNA of its own
    assert.equal(followLabel(wear({ model: LUNA, hidden: {} }, FENNY)), "跟桌宠一样（桌宠现在穿的不是她，这里穿弗洛洛）");
    assert.equal(followLabel(wear(NO_OWN(), FENNY, [{ name: "芬妮", path: FENNY }])), "跟桌宠一样（芬妮）");
    assert.equal(followLabel(wear(NO_OWN(), null)), "跟桌宠一样");
});

test("words for her parts in the room's list", () => {
    assert.equal(partWords("UP_Glove"), "手套");
    assert.equal(partWords("UP_Mask"), "面具");
    assert.equal(partWords("Down_Bag"), "包");
    assert.equal(partWords("Down_Hairpin"), "发饰");
    assert.equal(partWords("UP_Ear"), "耳饰");
    assert.equal(partWords("Up_Dressin"), "裙子内侧");
    assert.equal(partWords("Down_"), "下身");
    assert.equal(partWords("LUNA_服3"), null);
    assert.equal(partWords("Up_Flower #2"), "花");
});

function NO_OWN(): RoomWear {
    return { model: null, hidden: {} };
}
