import assert from "node:assert/strict";
import { test } from "node:test";

import {
    actionAllowed,
    approachSpot,
    approachSpots,
    findClips,
    forward,
    LIGHT_PRESETS,
    musicFor,
    normalizeLighting,
    presetLighting,
    normalizeHome,
    normalizeLayout,
    pickAutonomous,
    placeText,
    rayHitsBox,
    rayHitsCapsule,
    resolvePoint,
    toLocal,
    toWorld,
    uniqueName,
    type InteractionPoint,
    type ResolvedPoint,
    type Vec3,
    yawToward
} from "../src/shared/home.ts";
import { Activity, type ActivityEvent } from "../src/shared/homeActivity.ts";

const close = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps;
const closeVec = (a: Vec3, b: Vec3, eps = 1e-6): boolean => a.every((v, i) => close(v, b[i]!, eps));

test("home settings: defaults, bad values dropped, the current room must be in the list", () => {
    const home = normalizeHome({
        rooms: [{ path: "/r/a.pmx" }, { name: "客厅", path: "/r/b.glb" }, { path: "/r/a.pmx" }, { path: "/r/c.fbx" }, "x"],
        currentRoom: "/r/missing.pmx",
        autonomyMinutes: 999,
        quality: "ultra",
        fps: 45,
        followOut: false
    });
    assert.deepEqual(home.rooms, [
        { name: "a", path: "/r/a.pmx" },
        { name: "客厅", path: "/r/b.glb" }
    ]);
    assert.equal(home.currentRoom, "/r/a.pmx");
    assert.equal(home.autonomyMinutes, 60);
    assert.equal(home.quality, "standard");
    assert.equal(home.fps, 60);
    assert.equal(home.followOut, false);
    assert.equal(home.autonomy, true);
    assert.deepEqual(normalizeHome(undefined).rooms, []);
});

test("motion files are found by their Chinese or English names", () => {
    const clips = findClips(["走路.vmd", "SIT_DOWN.vmd", "坐着.vmd", "notes.txt", "躺着.VMD"]);
    assert.equal(clips.walk, "走路.vmd");
    assert.equal(clips.sitDown, "SIT_DOWN.vmd");
    assert.equal(clips.sitIdle, "坐着.vmd");
    assert.equal(clips.lieIdle, "躺着.VMD");
    assert.equal(clips.piano, undefined);
});

test("room layouts keep what is valid and drop the rest", () => {
    const layout = normalizeLayout(
        {
            door: { pos: [1, 0, 2], yaw: 90 },
            furniture: [
                { id: "f1", path: "/f/piano.pmx", pos: [10, 0, 0], yaw: 90, scale: 0 },
                { id: "f1", path: "/f/dupe.pmx" },
                { id: "f2", path: "/f/bad.obj" }
            ],
            points: [
                { id: "p1", name: "钢琴", kind: "piano", pos: [0, 0, 5], yaw: 0, furniture: "f1" },
                { id: "p2", kind: "dance", pos: [0, 0, 0] },
                { id: "p3", name: "沙发", kind: "sit", pos: [1, 2], furniture: "gone", box: { size: [0, -5, 9000] } }
            ],
            lighting: { preset: "moon", fog: 7 }
        },
        "/r/room.pmx"
    );
    assert.deepEqual(layout.door, { pos: [1, 0, 2], yaw: 90 });
    assert.deepEqual(layout.furniture.map((f) => [f.id, f.name, f.scale]), [["f1", "piano", 0.05]]);
    assert.deepEqual(layout.points.map((p) => p.id), ["p1", "p3"]);
    assert.equal(layout.points[0]!.furniture, "f1");
    assert.equal(layout.points[1]!.furniture, null, "a point on furniture that is gone stays in the room");
    assert.deepEqual(layout.points[1]!.pos, [0, 0, 0], "a malformed position falls back to the origin");
    assert.deepEqual(layout.points[1]!.box.size, [1, 5, 400]);
    assert.equal(layout.lighting.preset, "moon");
    assert.equal(layout.lighting.fog, 1);
    assert.equal(layout.lighting.separate, true);
});

test("atmosphere: off in the plain presets and in layouts saved before it, on in the new presets, clamped", () => {
    const atmosphere = ["castShadow", "ao", "selfLit", "dof", "vignette", "grain", "film", "dust"] as const;
    for (const id of ["moon", "dusk", "candle", "day"] as const) {
        const l = presetLighting(id);
        for (const k of atmosphere) assert.equal(l[k], 0, `${id}.${k}`);
    }
    for (const id of ["city", "afternoon", "film"] as const) {
        const l = presetLighting(id);
        assert.ok(l.castShadow > 0 && l.ao > 0 && l.vignette > 0, id);
    }
    assert.equal(LIGHT_PRESETS.length, 7);
    // a layout saved before: its custom lighting keeps its look
    const old = normalizeLighting({ preset: "custom", brightness: 0.9, warmth: 0.2 });
    for (const k of atmosphere) assert.equal(old[k], 0, k);
    const wild = normalizeLighting({ preset: "custom", castShadow: 3, dust: -1, film: "x" });
    assert.equal(wild.castShadow, 1);
    assert.equal(wild.dust, 0);
    assert.equal(wild.film, 0);
});

test("glowing surfaces: names kept once, anything else dropped", () => {
    assert.deepEqual(normalizeLayout({ glowing: ["窗户", "TV", "窗户", 3, "", null, "  "] }, "/r/a.pmx").glowing, ["窗户", "TV"]);
    assert.deepEqual(normalizeLayout({}, "/r/a.pmx").glowing, []);
});

test("music: tunes named for the violin play while she plays the violin, the rest at the piano", () => {
    const files = ["/m/Chopin Nocturne.mp3", "/m/小提琴 - 沉思.mp3", "/m/Violin Partita.flac", "/m/Gymnopédie.mp3"];
    assert.deepEqual(musicFor(files, "violin"), ["/m/小提琴 - 沉思.mp3", "/m/Violin Partita.flac"]);
    assert.deepEqual(musicFor(files, "piano"), ["/m/Chopin Nocturne.mp3", "/m/Gymnopédie.mp3"]);
    // only violin music: the piano plays it too; no violin music: the violin has none
    assert.deepEqual(musicFor(["/m/violin.mp3"], "piano"), ["/m/violin.mp3"]);
    assert.deepEqual(musicFor(["/m/piano.mp3"], "violin"), []);
});

test("violin motion files are found by name", () => {
    const clips = findClips(["举起小提琴.vmd", "拉小提琴.vmd", "violin_down.vmd"]);
    assert.deepEqual([clips.violinUp, clips.violin, clips.violinDown], ["举起小提琴.vmd", "拉小提琴.vmd", "violin_down.vmd"]);
});

test("facing directions: yaw 0 faces -Z, yaw 90 faces -X, and yawToward is the inverse", () => {
    assert.ok(closeVec([...forward(0), 0] as unknown as Vec3, [0, -1, 0]));
    const [x, z] = forward(90);
    assert.ok(close(x, -1) && close(z, 0));
    for (const yaw of [-170, -90, -30, 0, 45, 135]) {
        const [fx, fz] = forward(yaw);
        assert.ok(close(yawToward(fx, fz), yaw, 1e-9), `yaw ${yaw}`);
    }
});

test("points on furniture move and turn with it", () => {
    const frame = { pos: [10, 0, 5] as Vec3, yaw: 90, scale: 2 };
    const local: Vec3 = [0, 1, -3];
    const world = toWorld(frame, local);
    assert.ok(closeVec(toLocal(frame, world), local));
    // the piano turned 90°: "in front of it" (-Z locally) is now -X in the room
    assert.ok(closeVec(world, [4, 2, 5]));

    const point: InteractionPoint = {
        id: "p",
        name: "琴凳",
        kind: "piano",
        pos: [0, 0, 4],
        yaw: 0,
        box: { offset: [0, 0, 0], size: [1, 1, 1] },
        motion: null,
        furniture: "f"
    };
    const resolved = resolvePoint(point, { furniture: [{ id: "f", name: "piano", path: "/x.pmx", pos: [10, 0, 0], yaw: 90, scale: 1 }] });
    assert.ok(closeVec(resolved.pos, [14, 0, 0]));
    assert.equal(resolved.yaw, 90);
});

test("she walks up to a sofa from the front and to a piano bench from behind", () => {
    const sofa = approachSpot({ kind: "sit", pos: [0, 0, 0], yaw: 0 });
    assert.ok(sofa[2] < 0, "in front of the sofa (she faces -Z when seated)");
    const piano = approachSpot({ kind: "piano", pos: [0, 0, 0], yaw: 0 });
    assert.ok(piano[2] > 0, "behind the bench, away from the keys");
    assert.deepEqual(approachSpot({ kind: "window", pos: [3, 0, 4], yaw: 30 }), [3, 0, 4]);
});

test("a bed is approached from its sides first, then from its foot end", () => {
    // she faces +Z (yaw 180) at the middle of a bed whose head is at -Z
    const spots = approachSpots({ kind: "lie", pos: [0, 5, 0], yaw: 180 });
    assert.equal(spots.length, 3);
    assert.ok(Math.abs(Math.abs(spots[0]![0]) - 12) < 1e-9 && Math.abs(spots[0]![2]) < 1e-9, "beside her hips");
    assert.ok(closeVec(spots[1]!, [-spots[0]![0], 5, 0]), "the other side");
    assert.ok(spots[2]![2] > 13.9, "past the foot end, in front of her");
});

test("clicks: rays hit a turned box and a capsule around her", () => {
    const p = { pos: [0, 0, 0] as Vec3, yaw: 90, box: { offset: [0, 5, 3] as Vec3, size: [20, 10, 4] as Vec3 } };
    // turned 90°: the box (20 wide from her left to her right) now runs along Z
    const centre = toWorld({ pos: p.pos, yaw: p.yaw }, p.box.offset);
    const hit = rayHitsBox([centre[0], 50, centre[2]], [0, -1, 0], p);
    assert.ok(hit !== null && close(hit, 40), `straight down onto the box top (${hit})`);
    assert.equal(rayHitsBox([centre[0] + 3, 50, centre[2]], [0, -1, 0], p), null, "4 deep: 3 to the side misses");
    assert.notEqual(rayHitsBox([centre[0], 50, centre[2] + 9], [0, -1, 0], p), null, "20 wide: 9 along still hits");
    assert.equal(rayHitsBox([centre[0], 50, centre[2]], [0, 1, 0], p), null, "pointing away misses");
    assert.equal(rayHitsBox(centre, [1, 0, 0], p), 0, "starting inside hits at once");

    const d = rayHitsCapsule([0, 10, -50], [0, 0, 1], [0, 0, 0], [0, 18, 0], 3);
    assert.ok(d !== null && close(d, 50, 0.01), `straight at her (${d})`);
    assert.equal(rayHitsCapsule([5, 10, -50], [0, 0, 1], [0, 0, 0], [0, 18, 0], 3), null);
    assert.notEqual(rayHitsCapsule([0, 19.5, -50], [0, 0, 1], [0, 0, 0], [0, 18, 0], 3), null, "the rounded top counts");
});

test("standing actions are skipped while she sits or lies", () => {
    assert.equal(actionAllowed("行礼", "stand"), true);
    assert.equal(actionAllowed("行礼", "sit"), false);
    assert.equal(actionAllowed("抱臂", "lie"), false);
    assert.equal(actionAllowed("托腮", "sit"), false, "her 托腮 motion is a standing one");
    assert.equal(actionAllowed("跳舞", "sit"), false);
    assert.equal(actionAllowed("跳舞", "stand"), true);
    assert.equal(actionAllowed("点头", "sit"), true);
});

test("names stay unique so she can be sent to one by name", () => {
    const points = [{ id: "a", name: "沙发" }, { id: "b", name: "沙发2" }] as InteractionPoint[];
    assert.equal(uniqueName("沙发", points, null), "沙发3");
    assert.equal(uniqueName("沙发", points, "a"), "沙发");
    assert.equal(uniqueName("  ", points, null), "家具");
});

test("on her own: late at night she prefers the bed and the window, in the afternoon the piano", () => {
    const points = [
        { id: "bed", kind: "lie" as const },
        { id: "window", kind: "window" as const },
        { id: "piano", kind: "piano" as const },
        { id: "sofa", kind: "sit" as const }
    ];
    const tally = (hour: number): Record<string, number> => {
        const counts: Record<string, number> = {};
        let seed = 1;
        const rand = (): number => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
        for (let i = 0; i < 4000; i++) {
            const p = pickAutonomous(points, hour, null, rand)!;
            counts[p.id] = (counts[p.id] ?? 0) + 1;
        }
        return counts;
    };
    const night = tally(23);
    assert.ok(night["bed"]! > night["piano"]! * 4 && night["window"]! > night["sofa"]! * 2);
    const afternoon = tally(15);
    assert.ok(afternoon["piano"]! > afternoon["bed"]! * 4 && afternoon["piano"]! > afternoon["sofa"]!);
    assert.notEqual(pickAutonomous(points, 15, "piano", () => 0.999)?.id, "piano", "never the one she is at");
    assert.equal(pickAutonomous([points[0]!], 15, "bed"), null);
});

test("what she is doing reads naturally for the chat", () => {
    const sofa = { name: "窗边的沙发", kind: "sit" as const };
    assert.equal(placeText("酒店房间", { phase: "hold", point: sofa, target: null }), "酒店房间，坐在窗边的沙发上");
    assert.equal(placeText("酒店房间", { phase: "walk", point: null, target: { name: "钢琴" } }), "酒店房间，正走向钢琴");
    assert.equal(placeText("", { phase: "idle", point: null, target: null }), "房间，站在房间里");
});

// ---------- the state machine ----------

const sofa: ResolvedPoint = { id: "sofa", name: "沙发", kind: "sit", pos: [0, 0, 20], yaw: 180, box: { offset: [0, 0, 0], size: [1, 1, 1] }, motion: null };
const piano: ResolvedPoint = { id: "piano", name: "钢琴", kind: "piano", pos: [20, 0, 0], yaw: 90, box: { offset: [0, 0, 0], size: [1, 1, 1] }, motion: null };
const straight = (from: Vec3, to: Vec3): Vec3[] => [from, to];

function run(a: Activity, seconds: number, log: ActivityEvent[] = []): ActivityEvent[] {
    for (let t = 0; t < seconds; t += 1 / 60) log.push(...a.update(1 / 60));
    return log;
}
const phases = (log: ActivityEvent[]): string[] => log.filter((e) => e.type === "phase").map((e) => (e as { phase: string }).phase);

test("she walks to the sofa, turns round, sits down and stays seated", () => {
    const a = new Activity({ pos: [0, 0, 0], yaw: 0, planPath: straight });
    a.goTo({ type: "point", point: sofa, approach: approachSpot(sofa) });
    assert.equal(a.phase, "walk");
    const log = run(a, 6);
    assert.deepEqual(phases(log), ["walk", "turn", "enter", "hold"]);
    assert.ok(log.some((e) => e.type === "arrived"));
    assert.ok(closeVec(a.pos, sofa.pos, 1e-6), `seated on the sofa (${a.pos})`);
    assert.equal(a.yaw, -180);
    assert.equal(a.posture, "sit");
    assert.equal(a.at?.id, "sofa");
});

test("sent somewhere else while seated, she gets up first, then walks", () => {
    const a = new Activity({ pos: [0, 0, 0], yaw: 0, planPath: straight });
    a.goTo({ type: "point", point: sofa, approach: approachSpot(sofa) });
    run(a, 6);
    a.goTo({ type: "point", point: piano, approach: approachSpot(piano) });
    assert.equal(a.phase, "exit");
    assert.equal(a.posture, "sit", "still seated while she gets up");
    const log = run(a, 8);
    assert.deepEqual(phases(log), ["exit", "idle", "walk", "turn", "enter", "hold"]);
    assert.equal(a.at?.id, "piano");
    // asking for the same place again changes nothing
    a.goTo({ type: "point", point: piano, approach: approachSpot(piano) });
    assert.equal(a.phase, "hold");
});

test("interrupted while sitting down, she stands back up from where she got to", () => {
    const a = new Activity({ pos: [0, 0, 0], yaw: 0, planPath: straight });
    a.goTo({ type: "point", point: sofa, approach: approachSpot(sofa) });
    while (a.phase !== "enter") a.update(1 / 60);
    run(a, 0.3);
    const p = a.progress;
    a.leave();
    assert.equal(a.phase, "exit");
    assert.ok(close(a.progress, 1 - p), "the way back is as long as the way in so far");
    run(a, 2);
    assert.equal(a.phase, "idle");
    assert.equal(a.posture, "stand");
});

test("she can't reach a spot the nav mesh has no path to, and says so", () => {
    const a = new Activity({ pos: [0, 0, 0], yaw: 0, planPath: () => null });
    a.goTo({ type: "spot", pos: [50, 0, 0], yaw: null, tag: null });
    const log = run(a, 0.1);
    assert.equal(a.phase, "idle");
    assert.ok(log.some((e) => e.type === "unreachable"));
});

test("walking follows the path's corners at about 1 m/s and arrives at a floor spot", () => {
    const corner: Vec3[] = [
        [0, 0, 0],
        [0, 0, -10],
        [10, 0, -10]
    ];
    const a = new Activity({ pos: [0, 0, 0], yaw: 0, planPath: () => corner });
    a.goTo({ type: "spot", pos: [10, 0, -10], yaw: null, tag: "door" });
    let maxOffPath = 0;
    const log: ActivityEvent[] = [];
    for (let t = 0; t < 4 && a.phase === "walk"; t += 1 / 60) {
        log.push(...a.update(1 / 60));
        const [x, , z] = a.pos;
        maxOffPath = Math.max(maxOffPath, Math.min(Math.abs(x), Math.abs(z + 10)));
    }
    assert.equal(a.phase, "idle");
    assert.ok(maxOffPath < 1e-6, "stays on the path");
    const arrived = log.find((e) => e.type === "arrived");
    assert.ok(arrived && arrived.goal.type === "spot" && arrived.goal.tag === "door");
    assert.ok(closeVec(a.pos, [10, 0, -10]));
});

test("trying a point out puts her there at once, seated, and she can get up again", () => {
    const a = new Activity({ pos: [0, 0, 0], yaw: 0, planPath: straight });
    a.placeAt(sofa, approachSpot(sofa));
    assert.equal(a.phase, "hold");
    assert.ok(closeVec(a.pos, sofa.pos));
    assert.equal(a.posture, "sit");
    a.leave();
    run(a, 2);
    assert.equal(a.phase, "idle");
    assert.ok(closeVec(a.pos, approachSpot(sofa)), "back on her feet in front of the sofa");
});

test("she turns on the spot to face you", () => {
    const a = new Activity({ pos: [0, 0, 0], yaw: 0, planPath: (from, to) => [from, to] });
    a.face(90);
    assert.equal(a.phase, "turn");
    for (let i = 0; i < 60; i++) a.update(1 / 60);
    assert.equal(a.phase, "idle");
    assert.ok(close(a.yaw, 90));
    // not while she walks
    a.goTo({ type: "spot", pos: [0, 0, 30], yaw: null, tag: null });
    a.update(1 / 60);
    a.face(-90);
    assert.equal(a.phase, "walk");
});

test("home settings: she picks her room herself by default; how often she moves, which rooms she comes to, where she was", () => {
    const d = normalizeHome(undefined);
    assert.equal(d.herChooses, true);
    assert.equal(d.herMoves, "normal");
    assert.deepEqual(d.visits, {});
    const home = normalizeHome({
        rooms: [{ path: "/r/a.study.json" }, { path: "/r/b.pmx" }],
        herChooses: false,
        herMoves: "always",
        visits: { "/r/a.study.json": false, "/r/b.pmx": true, "/r/gone.pmx": true, "/r/x": "yes" },
        where: { since: 5, via: "invite", showerAt: 3, left: { "/r/b.pmx": 4, "/r/gone.pmx": 2 }, declinedAt: "x" }
    });
    assert.equal(home.herChooses, false);
    assert.equal(home.herMoves, "normal");
    assert.deepEqual(home.visits, { "/r/a.study.json": false, "/r/b.pmx": true });
    assert.equal(home.where.via, "invite");
    assert.equal(home.where.showerAt, 3);
    assert.equal(home.where.declinedAt, null);
    assert.deepEqual(home.where.left, { "/r/b.pmx": 4 });
    assert.equal(normalizeHome({ herMoves: "often" }).herMoves, "often");
});
