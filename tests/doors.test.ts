import assert from "node:assert/strict";
import { test } from "node:test";

import { carriedFar, DOOR, doorAt, doorPicture, doorRooms, doorStrip, doorsGlow } from "../src/shared/doors.ts";
import { type M4, parseStudy, type StudyScene } from "../src/shared/study.ts";

const T = (x: number, y: number, z: number): M4 => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z, 0, 0, 0, 1];
const lookAlongY = (x: number, y: number, z: number): M4 => [1, 0, 0, x, 0, 0, -1, y, 0, 1, 0, z, 0, 0, 0, 1];

const scene = (): StudyScene => {
    const parsed = parseStudy({
        version: 1,
        name: "夜雨书房",
        variants: [
            { id: "night", name: "夜里", hours: [19, 6], ambient: [0.02, 0.03, 0.05] },
            { id: "day", name: "白天", hours: [6, 19], ambient: [0.3, 0.3, 0.3] },
            { id: "dark", name: "熄灯", hours: null, ambient: [0, 0, 0], when: "asleep" }
        ],
        views: [
            {
                id: "door",
                name: "门口",
                camera: { matrix: lookAlongY(0, -4, 1.4), lens: 24, sensorWidth: 36, sensorHeight: 24, sensorFit: "AUTO" },
                width: 1920,
                height: 1080,
                plates: [{ variant: "day", file: "plates/door-day.png" }]
            },
            {
                id: "desk",
                name: "书桌",
                camera: { matrix: lookAlongY(1, -2.5, 1.3), lens: 30, sensorWidth: 36, sensorHeight: 24, sensorFit: "AUTO" },
                width: 1920,
                height: 1080,
                plates: [
                    { variant: "night", file: "plates/desk-night.mp4" },
                    { variant: "day", file: "plates/desk-day.png" },
                    { variant: "dark", file: "plates/desk-dark.png" }
                ]
            }
        ],
        lights: [],
        anchors: { 座位: { matrix: T(0.1, 0.2, 0.46) } },
        proxies: "proxies.glb"
    });
    if ("error" in parsed) throw new Error(parsed.error);
    return parsed.scene;
};

const rooms = [
    { path: "/r/列奥尼达.pmx", name: "列奥尼达" },
    { path: "/r/书房.study.json", name: "书房" },
    { path: "/r/gone.study.json", name: "不见了" },
    { path: "/r/卧室.study.json", name: "卧室" }
];

test("doors: one per room whose file is still there, in your order, the last room marked", () => {
    const doors = doorRooms(rooms, "/r/书房.study.json", (p) => !p.includes("gone"));
    assert.deepEqual(
        doors.map((d) => [d.name, d.last]),
        [
            ["列奥尼达", false],
            ["书房", true],
            ["卧室", false]
        ]
    );
    // no room chosen yet (or it is gone): the first door is the one she goes to as always
    assert.equal(doorRooms(rooms, "/r/gone.study.json", (p) => !p.includes("gone")).find((d) => d.last)?.name, "列奥尼达");
    assert.deepEqual(doorRooms([], null, () => true), []);
});

test("doors: at most six, and the last room is always one of them", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ path: `/r/${i}.pmx`, name: `房间${i}` }));
    const doors = doorRooms(many, "/r/8.pmx", () => true);
    assert.equal(doors.length, DOOR.max);
    assert.equal(doors.at(-1)?.name, "房间8");
    assert.ok(doors.at(-1)?.last);
});

test("doors: a row at the top middle of the screen she is on, below the menu bar", () => {
    const area = { x: 1440, y: 25, width: 1920, height: 1055 };
    const strip = doorStrip(doorRooms(rooms, null, () => true), area);
    assert.equal(strip.doors.length, 4);
    assert.equal(strip.bounds.y, 25);
    // centred on that screen
    const mid = strip.bounds.x + strip.bounds.width / 2;
    assert.ok(Math.abs(mid - (area.x + area.width / 2)) <= 1);
    // in a row, left to right, with a gap, inside the window
    for (let i = 1; i < strip.doors.length; i++) assert.equal(strip.doors[i]!.rect.x - strip.doors[i - 1]!.rect.x, DOOR.width + DOOR.gap);
    for (const d of strip.doors) {
        assert.equal(d.rect.x, strip.bounds.x + d.local.x);
        assert.equal(d.rect.y, strip.bounds.y + d.local.y);
        assert.ok(d.local.x >= 0 && d.local.x + d.local.width <= strip.bounds.width);
        assert.ok(d.local.y + d.local.height + DOOR.label <= strip.bounds.height);
    }
});

test("doors: letting go over a door (or its name, or just at its edge) picks it; anywhere else none", () => {
    const strip = doorStrip(doorRooms(rooms, null, () => true), { x: 0, y: 25, width: 1440, height: 875 });
    const [a, b] = strip.doors;
    const mid = (r: { x: number; y: number; width: number; height: number }) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
    assert.equal(doorAt(strip.doors, mid(a!.rect)), 0);
    assert.equal(doorAt(strip.doors, mid(b!.rect)), 1);
    // on its name, just under it
    assert.equal(doorAt(strip.doors, { x: mid(b!.rect).x, y: b!.rect.y + b!.rect.height + 12 }), 1);
    // a little past its edge
    assert.equal(doorAt(strip.doors, { x: a!.rect.x - 8, y: mid(a!.rect).y }), 0);
    // in the middle of the gap: the nearer door
    const gapMid = a!.rect.x + a!.rect.width + DOOR.gap / 2;
    assert.ok([0, 1].includes(doorAt(strip.doors, { x: gapMid - 3, y: mid(a!.rect).y })));
    assert.equal(doorAt(strip.doors, { x: gapMid - 3, y: mid(a!.rect).y }), 0);
    // far below: no door
    assert.equal(doorAt(strip.doors, { x: mid(a!.rect).x, y: 600 }), -1);
    assert.equal(doorAt(strip.doors, { x: 5, y: mid(a!.rect).y }), -1);
});

test("doors: faint low on the screen, brighter the higher you carry her", () => {
    const area = { x: 0, y: 25, width: 1440, height: 875 };
    const strip = doorStrip(doorRooms(rooms, null, () => true), area).bounds;
    const at = (y: number) => doorsGlow(strip, area, { x: 700, y });
    assert.equal(at(900), 0.35);
    assert.ok(at(500) > at(800));
    assert.equal(at(strip.y + strip.height), 1);
    assert.equal(at(40), 1);
});

test("doors: a click or a poke shows nothing, carrying her a little does", () => {
    assert.equal(carriedFar({ x: 100, y: 100 }, { x: 104, y: 103 }), false);
    assert.equal(carriedFar({ x: 100, y: 100 }, { x: 100, y: 70 }), true);
});

test("doors: a rendered room shows its picture of this hour through the doorway, a moving one as a video", () => {
    const s = scene();
    const day = doorPicture(s, "/Users/b/书房/", "desk", 14, null)!;
    assert.equal(day.file, "/Users/b/书房/plates/desk-day.png");
    assert.equal(day.video, false);
    // looking at her seat, a little to the left of the middle (the camera stands at x = 1)
    assert.ok(day.center > 0.1 && day.center < 0.5);
    const night = doorPicture(s, "/Users/b/书房", "desk", 23, null)!;
    assert.equal(night.file, "/Users/b/书房/plates/desk-night.mp4");
    assert.equal(night.video, true);
    // a camera that has no picture of the hour: its first
    assert.equal(doorPicture(s, "/b", "door", 23, null)?.file, "/b/plates/door-day.png");
    // a camera that is gone: the first view
    assert.equal(doorPicture(s, "/b", "nope", 14, null)?.file, "/b/plates/door-day.png");
});
