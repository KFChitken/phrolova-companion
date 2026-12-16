// Her lycoris wand (「她的台子」→「法杖」): the kit's mesh format, its size and where she sits on it, which side its
// flowers go, hopping up and down, her happy way of sitting only while she is happy, and the room her window needs.
import assert from "node:assert/strict";
import { test } from "node:test";

import { fitPetWindow, footRatioOf, type ModelExtent, roomAround } from "../src/shared/fit.ts";
import { updatePerch } from "../src/shared/geometry.ts";
import {
    CHANGE_AFTER_MIN,
    EDGE_POSES,
    GROUND_ID,
    isLedgePose,
    LEDGE_POSE_LABELS,
    LEDGE_SPECS,
    type LedgeEnv,
    LedgeMind,
    type LedgePose,
    type LedgeRoom,
    placeOf,
    posesAt,
    SIT_AFTER_MS,
    WAND_POSES
} from "../src/shared/ledge.ts";
import { hasWindow, normalizePlatform, PLATFORM_ID, PLATFORM_LOOK_LABELS, PLATFORM_LOOKS, PLATFORM_NAMES } from "../src/shared/platform.ts";
import { parsePsk, writePsk } from "../src/shared/psk.ts";
import {
    alongWand,
    flowerSide,
    GRIP_AHEAD,
    GRIP_CURL,
    GRIP_UP,
    HOP_CROUCH,
    HOP_DIP,
    HOP_OVER,
    HOP_UP,
    hopHeight,
    isHappy,
    isWandId,
    KIT_FILES,
    KIT_PREFIX,
    reachFlowers,
    reachTip,
    ROD_BACK,
    ROD_GRIP,
    rodLine,
    rodSpec,
    SEAT_AT_CM,
    WAND_ID,
    WAND_LENGTH_CM,
    WAND_NAME,
    wandEnds,
    wandRoom
} from "../src/shared/wand.ts";

/** A fixed sequence of "random" numbers, repeating */
const seq = (...xs: number[]) => {
    let i = 0;
    return () => xs[i++ % xs.length]!;
};

const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) < eps;

test("a .psk file: its points, texture corners, faces and material come back as written", () => {
    const points = [
        [0, 0, 0],
        [10, 0, 0],
        [0, 5, 2],
        [10, 5, -3]
    ] as const;
    const uvs = [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1]
    ] as const;
    const faces = [
        [0, 1, 2],
        [2, 1, 3]
    ] as const;
    const mesh = parsePsk(writePsk({ points, uvs, faces, material: "MI_Wand" }));
    assert.deepEqual([...mesh.positions], points.flat());
    assert.deepEqual([...mesh.uvs], uvs.flat());
    assert.deepEqual([...mesh.indices], faces.flat());
    assert.deepEqual([...mesh.faceMaterials], [0, 0]);
    assert.deepEqual(mesh.materials, ["MI_Wand"]);
    assert.equal(mesh.normals, null, "none in the file");
    assert.deepEqual(mesh.min, [0, 0, -3]);
    assert.deepEqual(mesh.max, [10, 5, 2]);
    // read from an ArrayBuffer too, and from a view into a bigger buffer
    const bytes = writePsk({ points, uvs, faces });
    assert.equal(parsePsk(bytes.slice().buffer).indices.length, 6);
    const padded = new Uint8Array(bytes.length + 16);
    padded.set(bytes, 8);
    assert.equal(parsePsk(padded.subarray(8, 8 + bytes.length)).materials[0], "MI_Test");
});

test("a file that is not a .psk, or is cut short, is refused with what is wrong", () => {
    assert.throws(() => parsePsk(new Uint8Array(64)), /not a \.psk/);
    const bytes = writePsk({ points: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], uvs: [[0, 0], [1, 0], [0, 1]], faces: [[0, 1, 2]] });
    assert.throws(() => parsePsk(bytes.subarray(0, bytes.length - 20)), /runs past the end/);
    // a face that names a corner the file does not have
    const bad = writePsk({ points: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], uvs: [[0, 0], [1, 0], [0, 1]], faces: [[0, 1, 7]] });
    assert.throws(() => parsePsk(bad), /names wedge 7/);
});

test("the kit: its three files are inside its folder, found by its name", () => {
    assert.equal(KIT_PREFIX, "弗洛洛套件");
    for (const rel of Object.values(KIT_FILES)) {
        assert.ok(!rel.startsWith("/") && !rel.split("/").includes(".."), `${rel}: inside the kit's folder`);
        assert.match(rel, /\.(psk|png)$/);
    }
    // never the number of a real window, of her glass platform or of the bottom of the screen
    assert.ok(WAND_ID < 1);
    assert.equal(new Set<number>([WAND_ID, PLATFORM_ID, GROUND_ID]).size, 3);
    assert.ok(isWandId(WAND_ID) && !isWandId(PLATFORM_ID));
    assert.equal(WAND_NAME, "彼岸花法杖");
});

test("four times as big as in the kit: she sits on its plain shaft, its tip to one side of her and its flowers to the other", () => {
    assert.ok(near(reachTip() + reachFlowers(), WAND_LENGTH_CM * 0.5), "as long as the kit's wand times four, in her units (about 8 cm each)");
    assert.ok(reachFlowers() > reachTip(), "more of it on the side of the flowers");
    assert.ok(near(alongWand(SEAT_AT_CM, 1), 0), "where she sits");
    assert.ok(near(alongWand(WAND_LENGTH_CM, 1), reachFlowers()) && near(alongWand(0, 1), -reachTip()));
    assert.ok(near(alongWand(WAND_LENGTH_CM, -1), -reachFlowers()), "flowers to her left: the other way");
    assert.deepEqual(wandEnds(1), { left: -reachTip(), right: reachFlowers() });
    assert.deepEqual(wandEnds(-1), { left: -reachFlowers(), right: reachTip() });
    // her window has room for all of it to either side, and for the hop over her seat
    const room = wandRoom();
    assert.ok(room.half > reachFlowers() && room.half > reachTip());
    assert.ok(room.up > HOP_UP + HOP_OVER, "her hips go higher than her seat on the way up");
});

test("its flowers go to her right, unless the screen ends there first and her left has room for them", () => {
    assert.equal(flowerSide(300, 900, 500), 1);
    assert.equal(flowerSide(900, 300, 500), -1, "near the right edge of the screen: to her left");
    assert.equal(flowerSide(200, 300, 500), 1, "no room either side: where there is more");
    assert.equal(flowerSide(320, 300, 500), -1);
    assert.equal(flowerSide(500, 500, 500), 1, "just enough on the right");
});

test("on it, her hips are over the shaft and her hands hold it where they rested on the edge; her legs hang as on a window", () => {
    for (const pose of [...EDGE_POSES, ...WAND_POSES]) {
        const edge = LEDGE_SPECS[pose];
        const rod = rodSpec(pose);
        assert.equal(rod.hip.back, ROD_BACK, `${pose}: her hip joints right over the shaft`);
        assert.equal(rod.hip.up, edge.hip.up);
        assert.equal(rod.legs, edge.legs, `${pose}: her legs as on the edge`);
        assert.equal(rodSpec(pose), rod, "worked out once");
        for (const side of ["L", "R"] as const) {
            const was = edge.arms[side];
            const now = rod.arms[side];
            if (was.wrist.of !== "edge") {
                assert.equal(now, was, `${pose} ${side}: a hand on herself stays there`);
                continue;
            }
            assert.equal(now.wrist.add[0], was.wrist.add[0], `${pose} ${side}: as far along as on the edge`);
            assert.ok(near(now.wrist.add[1], GRIP_UP) && near(now.wrist.add[2], ROD_BACK - GRIP_AHEAD), `${pose} ${side}: on the shaft`);
            assert.ok(now.curl >= GRIP_CURL, `${pose} ${side}: fingers round it`);
            assert.equal(was.wrist.add[2], 0, "the window's version is left as it was");
        }
    }
    for (const side of ["L", "R"] as const) assert.ok(near(ROD_GRIP[side].wrist.add[2], ROD_BACK - GRIP_AHEAD), "holding on, carried: both hands round it");
    // the shaft's top: her standing hip height, raised as far as she hops up
    assert.ok(near(rodLine(9.6, 0.5), 9.6 + (HOP_UP - LEDGE_SPECS.side.hip.up) * 0.5));
    assert.ok(rodLine(9.6, 0.5) > 9.6, "higher than her hips standing: she hops up onto it");
});

test("hopping up: down into a crouch, up past her seat, and down onto it", () => {
    const seat = 0.4;
    assert.ok(near(hopHeight(0, seat), 0), "standing");
    assert.ok(near(hopHeight(HOP_CROUCH, seat), -HOP_DIP), "crouched");
    assert.ok(near(hopHeight(1, seat), seat), "on it");
    let top = -Infinity;
    for (let u = HOP_CROUCH; u <= 1; u += 0.01) top = Math.max(top, hopHeight(u, seat));
    assert.ok(top > seat + 0.1, "over her seat on the way");
    // the crouch only goes down, and nothing is outside 0..1
    for (let u = 0; u < HOP_CROUCH; u += 0.02) assert.ok(hopHeight(u + 0.02, seat) <= hopHeight(u, seat) + 1e-9);
    assert.ok(near(hopHeight(-1, seat), 0));
    assert.ok(near(hopHeight(2, seat), seat));
});

test("happy: pleased, and more than a little", () => {
    assert.equal(isHappy({ tone: "warm", strength: 2 }), true);
    assert.equal(isHappy({ tone: "warm", strength: 3 }), true);
    assert.equal(isHappy({ tone: "warm", strength: 1 }), false, "only a little");
    assert.equal(isHappy({ tone: "calm", strength: 3 }), false);
    assert.equal(isHappy({ tone: "cold", strength: 3 }), false);
    assert.equal(isHappy(null), false);
    assert.equal(isHappy(undefined), false);
});

test("撩发侧坐 is one of her ways of sitting, but never on a window: only on her wand", () => {
    assert.deepEqual([...WAND_POSES], ["charm"]);
    assert.equal(LEDGE_POSE_LABELS.charm, "撩发侧坐");
    assert.equal(isLedgePose("charm"), true);
    assert.equal(LEDGE_SPECS.charm.face, "眯眼笑", "her eyes shut in a smile");
    assert.equal(placeOf("charm"), "edge", "her legs hang");
    assert.ok(!posesAt("edge").includes("charm") && !posesAt("top").includes("charm"));
    // the hand at her hair is on herself, the other on what she sits on
    assert.equal(LEDGE_SPECS.charm.arms.L.wrist.of, "hipL");
    assert.equal(LEDGE_SPECS.charm.arms.R.wrist.of, "edge");
    // on a window, any number of times: she never sits that way there
    const m = new LedgeMind(seq(0.1, 0.5, 0.9, 0.3, 0.7));
    const room: LedgeRoom = { left: 200, right: 800, top: 300, mid: 500, half: 60, legs: 140, ground: 825 };
    const e: LedgeEnv = { mode: "edge", able: true, free: true, visiting: false, on: { id: 7, room } };
    m.tick(0, e);
    const sat = m.tick(SIT_AFTER_MS[1], e);
    assert.ok(sat?.do === "sit" && sat.pose !== "charm");
    m.report({ phase: "seated", pose: sat?.do === "sit" ? sat.pose : null, id: 1 }, 3000);
    let t = 3000;
    for (let i = 0; i < 30; i++) {
        t += CHANGE_AFTER_MIN[1] * 60_000 + 1;
        const cmd = m.tick(t, e);
        if (cmd?.do === "pose") assert.notEqual(cmd.pose, "charm");
    }
});

/** Her wand under her, as the main process tells it: as long as she needs, nothing under it */
const onWand = (patch: Partial<LedgeEnv> = {}): LedgeEnv => ({
    mode: "edge",
    able: true,
    free: true,
    visiting: false,
    top: false,
    charm: false,
    on: { id: WAND_ID, room: { left: 500 - 1e6, right: 500 + 1e6, top: 700, mid: 500, half: 60, legs: 140, ground: Infinity } },
    ...patch
});

/** Called up onto her wand (as main/ledge.ts asks her), seated at `t` */
function onIt(pose?: LedgePose, random = seq(0.4), t = 2000): LedgeMind {
    const m = new LedgeMind(random);
    const cmd = m.ask(0, 0, pose);
    assert.equal(cmd.do, "sit");
    m.report({ phase: "sitting", pose: m.pose, id: 1 }, t - 1000);
    m.report({ phase: "seated", pose: m.pose, id: 1 }, t);
    return m;
}

test("on her wand: one of the four ways her legs hang, and her happy way as soon as she is happy, back again as soon as that passes", () => {
    const m = onIt();
    assert.ok(EDGE_POSES.includes(m.pose as (typeof EDGE_POSES)[number]), "called up while not happy: one of the four");
    const before = m.pose;
    assert.equal(m.tick(2500, onWand()), null, "nothing to change");
    // happy: at once, not at the next change of how she sits
    assert.deepEqual(m.tick(3000, onWand({ charm: true })), { do: "pose", pose: "charm" });
    assert.equal(m.pose, "charm");
    m.report({ phase: "seated", pose: "charm", id: 1 }, 3100);
    // still happy: she stays that way, even when it is long past time for another way of sitting
    for (let t = 4000; t < 4000 + 3 * CHANGE_AFTER_MIN[1] * 60_000; t += 30_000) assert.equal(m.tick(t, onWand({ charm: true })), null);
    // not happy any more: one of the four again, at once
    const back = m.tick(1e8, onWand());
    assert.ok(back?.do === "pose" && EDGE_POSES.includes(back.pose as (typeof EDGE_POSES)[number]));
    // what she is caught in on a window's edge is never her happy way
    assert.notEqual(m.edgePose, "charm");
    assert.ok(EDGE_POSES.includes(before as (typeof EDGE_POSES)[number]));
});

test("on her wand while happy from the start: her happy way; she does not climb on top of it, and it never gets too narrow", () => {
    const m = onIt("charm");
    assert.equal(m.pose, "charm");
    assert.equal(m.tick(2500, onWand({ charm: true })), null);
    // left alone for a long time, as she likes, she stays on it (never up on top: there is no top)
    const later = 2500 + 60 * 60_000;
    const cmd = m.tick(later, onWand({ charm: true, mode: "edge" }));
    assert.notEqual(cmd?.do, "stand");
    // she sat down by herself on it while happy (after getting off it to sit again): her happy way
    const fresh = new LedgeMind(seq(0.2));
    fresh.tick(0, onWand({ charm: true }));
    const sat = fresh.tick(SIT_AFTER_MS[1], onWand({ charm: true }));
    assert.deepEqual(sat, { do: "sit", pose: "charm", shift: 0 });
});

test("the room her window needs on her wand: over her head and to her sides, at the size she is drawn", () => {
    const M = { width: 340, height: 600 };
    const screen = { width: 1440, height: 875 };
    const ordinary: ModelExtent = { top: 18.3, bottom: 0, radius: 4.5, body: 18 };
    const fit = fitPetWindow(ordinary, M, screen);
    const pxPerUnit = fit.height / (fit.frame!.top - fit.frame!.bottom);
    const room = roomAround(fit, 2.35, 13.4);
    assert.ok(near(room.frame!.top, fit.frame!.top + 2.35), "more over her head");
    assert.equal(room.frame!.bottom, fit.frame!.bottom, "her feet where they were");
    assert.equal(room.frame!.half, 13.4);
    assert.equal(room.width, Math.round(2 * 13.4 * pxPerUnit), "wider at the size she was drawn at");
    assert.equal(room.height, Math.round((room.frame!.top - room.frame!.bottom) * pxPerUnit));
    // the line her feet are on is the same number of pixels from the bottom of the window
    assert.ok(Math.abs((1 - footRatioOf(room.frame)) * room.height - (1 - footRatioOf(fit.frame)) * fit.height) < 1);
    // a window wide enough already keeps its width; nothing measured, nothing added
    assert.equal(roomAround(fit, 2.35, 1).width, fit.width);
    const plain = fitPetWindow(null, M, screen);
    assert.equal(roomAround(plain, 2.35, 13.4), plain);
    assert.equal(roomAround(fit, Number.NaN, 13.4), fit);
    assert.equal(roomAround(fit, -1, 13.4), fit);
});

test("her wand is one of her platform's looks: it has no window of its own; where her kit is, is kept", () => {
    assert.deepEqual([...PLATFORM_LOOKS], ["glass", "wand"]);
    assert.equal(PLATFORM_LOOK_LABELS.wand, "法杖");
    assert.equal(PLATFORM_NAMES.wand, WAND_NAME);
    assert.equal(hasWindow("glass"), true);
    assert.equal(hasWindow("wand"), false);
    assert.equal(hasWindow(null), false);
    const kit = "/kits/弗洛洛套件_by_x";
    assert.deepEqual(normalizePlatform({ look: "wand", kit, home: false }), { look: "wand", at: null, width: 0, home: false, kit });
    assert.equal(normalizePlatform({ look: "wand", kit: 3 }).kit, null);
    assert.equal(normalizePlatform({ look: "wand", kit: "  " }).kit, null);
    // on it, she goes nowhere with the windows: nothing under her to watch
    assert.deepEqual(updatePerch({ kind: "wand" }, [], 500), { kind: "stay", dx: 0, dy: 0, perch: { kind: "wand" } });
});
