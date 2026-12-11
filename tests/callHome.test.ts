import assert from "node:assert/strict";
import { test } from "node:test";

import { backgroundFor, CALL_BACKGROUNDS, DEFAULT_BACKGROUND, HOME_BACKGROUND, isRoomBackground, nextBackground, PLAIN_BACKGROUND } from "../src/shared/call.ts";
import { callHomeCrop, callHomeOf, callHomeOutdoors, callHomePlate } from "../src/shared/callHome.ts";
import { type M4, parseStudy, type StudyScene } from "../src/shared/study.ts";

const T = (x: number, y: number, z: number): M4 => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z, 0, 0, 0, 1];
/** A camera looking along +Y (Blender), at a position */
const lookAlongY = (x: number, y: number, z: number): M4 => [1, 0, 0, x, 0, 0, -1, y, 0, 1, 0, z, 0, 0, 0, 1];

const scene = (extra: Record<string, unknown> = {}): StudyScene => {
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
                // 30 mm on a 36 mm sensor: the picture's half width is 0.6 of the distance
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
        anchors: { 座位: { matrix: T(0.1, 0.2, 0.46) }, 书桌: { matrix: T(0.1, -0.25, 0.75) } },
        proxies: "proxies.glb",
        ...extra
    });
    if ("error" in parsed) throw new Error(parsed.error);
    return parsed.scene;
};

test("her home in a call: the room through the camera you last used, its pictures by their full paths", () => {
    const home = callHomeOf(scene(), "/Users/b/弗洛洛/书房/", "desk", null)!;
    assert.equal(home.label, "书房");
    assert.deepEqual(
        home.plates.map((p) => p.file),
        ["/Users/b/弗洛洛/书房/plates/desk-night.mp4", "/Users/b/弗洛洛/书房/plates/desk-day.png", "/Users/b/弗洛洛/书房/plates/desk-dark.png"]
    );
    assert.deepEqual([home.width, home.height], [1920, 1080]);
    // no camera remembered (or one that is gone): the first view
    assert.equal(callHomeOf(scene(), "/r", null, null)!.plates[0]!.file, "/r/plates/door-day.png");
    assert.equal(callHomeOf(scene(), "/r", "gone", null)!.plates[0]!.file, "/r/plates/door-day.png");
});

test("her home in a call: centred on the window when it is in the picture, else on her seat", () => {
    // the seat is 0.9 m left of the camera, 2.7 m ahead: a third of the distance, over 0.6 → 0.28 left of the middle
    const seat = callHomeOf(scene(), "/r", "desk", null)!.center;
    assert.ok(Math.abs(seat - (0.5 - 0.9 / 2.7 / 0.6 / 2)) < 0.01, `seat ${seat}`);
    const withWindow = callHomeOf(scene({ anchors: { 座位: { matrix: T(0.1, 0.2, 0.46) }, 窗: { matrix: T(2, 1, 1.3) } } }), "/r", "desk", null)!.center;
    assert.ok(Math.abs(withWindow - (0.5 + 1 / 3.5 / 0.6 / 2)) < 0.01, `window ${withWindow}`);
    // a window out of the picture: back to her seat
    const behind = callHomeOf(scene({ anchors: { 座位: { matrix: T(0.1, 0.2, 0.46) }, 窗: { matrix: T(1, -5, 1.3) } } }), "/r", "desk", null)!.center;
    assert.ok(Math.abs(behind - seat) < 1e-9);
});

test("her home in a call: not the washroom", () => {
    assert.equal(callHomeOf(scene({ kind: "washroom", anchors: { 洗手台: { matrix: T(0, 0, 0) }, 淋浴: { matrix: T(1, 0, 0) } } }), "/r", null, null), null);
    assert.equal(callHomeOf(scene({ kind: "bedroom", anchors: { 座位: { matrix: T(0, 0, 0.4) }, 床: { matrix: T(1, 0, 0.5) } } }), "/r", null, null)!.label, "卧室");
});

test("her home in a call: the lighting of the hour, never the lamps-out one", () => {
    const home = callHomeOf(scene(), "/r", "desk", null)!;
    assert.equal(callHomeOutdoors(home), false);
    assert.equal(callHomePlate(home, 22, null), "/r/plates/desk-night.mp4");
    assert.equal(callHomePlate(home, 3, null), "/r/plates/desk-night.mp4");
    assert.equal(callHomePlate(home, 10, null), "/r/plates/desk-day.png");
});

test("her home in a call: out of doors, the light of where the sun is", () => {
    const phases = ["dawn", "day", "golden", "blue", "night"] as const;
    const deck = scene({
        kind: "deck",
        variants: phases.map((p) => ({ id: p, name: p, hours: null, ambient: [0.1, 0.1, 0.1], phase: p })),
        views: [
            {
                id: "bench",
                name: "长椅",
                camera: { matrix: lookAlongY(0, -3, 1.4), lens: 30, sensorWidth: 36, sensorHeight: 24, sensorFit: "AUTO" },
                width: 1920,
                height: 1080,
                plates: phases.map((p) => ({ variant: p, file: `plates/bench-${p}.png` }))
            }
        ],
        anchors: { 座位: { matrix: T(0, 0, 0.45) }, 栏杆: { matrix: T(0.8, 1, 0) } }
    });
    const home = callHomeOf(deck, "/r", null, { name: "芝加哥", lat: 41.88, lon: -87.63 })!;
    assert.equal(home.label, "观景台");
    assert.equal(callHomeOutdoors(home), true);
    assert.equal(home.place?.name, "芝加哥");
    assert.equal(callHomePlate(home, 12, { phase: "golden", rain: false }), "/r/plates/bench-golden.png");
    assert.equal(callHomePlate(home, 12, { phase: "night", rain: false }), "/r/plates/bench-night.png");
    // the balustrade is what it looks at, right of the middle
    assert.ok(home.center > 0.5, `center ${home.center}`);
});

test("her home in a call: a phone-shaped piece of the picture, covering it with room for the blur", () => {
    const k = callHomeCrop(1920, 1080, 768, 1680, 0.5, 42);
    assert.deepEqual([k.dx, k.dy, k.dw, k.dh], [-42, -42, 852, 1764]);
    // the shape of the drawn piece, from inside the picture
    assert.ok(Math.abs(k.sw / k.sh - k.dw / k.dh) < 1e-9);
    assert.ok(k.sx >= 0 && k.sy >= 0 && k.sx + k.sw <= 1920 && k.sy + k.sh <= 1080);
    // a little closer than the whole height
    assert.ok(k.sh < 1080 && k.sh > 1080 / 1.2, `height ${k.sh}`);
    assert.ok(Math.abs(k.sx + k.sw / 2 - 960) < 1e-9);
    // at the edges it stays inside the picture
    const left = callHomeCrop(1920, 1080, 768, 1680, 0, 42);
    const right = callHomeCrop(1920, 1080, 768, 1680, 1, 42);
    assert.equal(left.sx, 0);
    assert.ok(Math.abs(right.sx + right.sw - 1920) < 1e-9);
    // a tall picture for a wide screen: still covered
    const tall = callHomeCrop(600, 1600, 1280, 720, 0.5, 10);
    assert.ok(tall.sw <= 600 && tall.sh <= 1600 && Math.abs(tall.sw / tall.sh - tall.dw / tall.dh) < 1e-9);
});

test("call backgrounds: her rooms first, then the plain ones; the room she is in by default; the plain night when nothing fits", () => {
    assert.equal(DEFAULT_BACKGROUND, HOME_BACKGROUND);
    assert.ok(isRoomBackground("home") && isRoomBackground("room:0a1b2c3d"));
    assert.ok(!isRoomBackground("night") && !isRoomBackground("room:../x") && !isRoomBackground(null));
    assert.equal(backgroundFor("nope").id, PLAIN_BACKGROUND);
    assert.equal(backgroundFor(null).id, PLAIN_BACKGROUND);
    assert.equal(backgroundFor("room:0a1b2c3d").id, PLAIN_BACKGROUND);
    const rooms = [
        { id: "room:00000001", label: "书房" },
        { id: "room:00000002", label: "观景台" }
    ];
    const round = (from: string, list: typeof rooms): string[] => {
        const seen: string[] = [];
        let id = from;
        for (let i = 0; i < list.length + CALL_BACKGROUNDS.length; i++) {
            const next = nextBackground(id, list);
            id = next.id;
            seen.push(next.name);
        }
        return seen;
    };
    // a call that started on the room she is in is told that room's id by the Mac
    assert.deepEqual(round("room:00000001", rooms), ["观景台", "夜色", "暗红", "晨雾", "深海", "书房"]);
    assert.deepEqual(round("sea", []), ["夜色", "暗红", "晨雾", "深海"]);
    // still on "home" (the Mac never said which room) or a room that is gone: the first one
    assert.equal(nextBackground(HOME_BACKGROUND, rooms).name, "书房");
    assert.equal(nextBackground("room:0000000f", []).name, "夜色");
});

test("her home in a call: a room's own id and name when the Mac gives them", () => {
    const home = callHomeOf(scene(), "/r", null, null, "room:0a1b2c3d", "测试书房")!;
    assert.equal(home.id, "room:0a1b2c3d");
    assert.equal(home.label, "测试书房");
});
