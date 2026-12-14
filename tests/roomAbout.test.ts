import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { asksAboutRoom, elsewhereLine, namedBy, ROOM_ABOUT, roomCanDo, roomDetail, roomShort, roomThings, type RoomView, thingsIn, validElsewhere, validRoom } from "../src/shared/roomAbout.ts";
import { normalizeStudyPrefs, parseStudy, type RoomKind } from "../src/shared/study.ts";

const SCRIPTS: Record<RoomKind, string> = {
    study: "tools/blender/phrolova_study.py",
    bedroom: "tools/blender/phrolova_bedroom.py",
    washroom: "tools/blender/phrolova_washroom.py",
    deck: "tools/blender/phrolova_deck.py"
};

/**
 * The Chinese names a build script gives the things it makes (models, shapes, groups, flowers …); not its marks (her
 * spots), lightings, cameras or collections. A name made from a pattern ("床头柜_{side}") is its fixed start.
 */
function namedObjects(path: string): string[] {
    const code = readFileSync(path, "utf8")
        .split("\n")
        .filter((l) => !/^\s*#/.test(l) && !/print\(/.test(l))
        .join("\n");
    const call = /\b(?:model|get|group|box|cyl|sphere|lathe|sweep|rod|draped|placeholder|run|make_\w+|F\.\w+|K\.rod)\(\s*(?:"[\w\-.]+",\s*)?f?"([^"]*[一-鿿][^"]*)"/g;
    const out = new Set<string>();
    for (const m of code.matchAll(call)) {
        const name = m[1]!;
        const fixed = name.includes("{") ? name.slice(0, name.indexOf("{")) : name;
        if (fixed && /[一-鿿]/.test(fixed)) out.add(fixed);
    }
    return [...out].sort();
}

test("every named thing a build script makes is told to her, or set aside as not worth it", () => {
    for (const kind of Object.keys(SCRIPTS) as RoomKind[]) {
        const about = ROOM_ABOUT[kind];
        const known = [...about.things.flatMap((t) => t.from), ...about.quiet];
        const names = namedObjects(SCRIPTS[kind]);
        assert.ok(names.length > 5, `${SCRIPTS[kind]}: found only ${names.length} names (the pattern no longer matches the script?)`);
        const untold = names.filter((n) => !known.some((f) => namedBy(n, f) || (n.endsWith("_") && namedBy(`${n}x`, f))));
        assert.deepEqual(untold, [], `${SCRIPTS[kind]} has things she is not told about: add them to ROOM_ABOUT.${kind} in src/shared/roomAbout.ts (a thing, or quiet)`);
    }
});

test("each room's own name is its build script's", () => {
    for (const kind of Object.keys(SCRIPTS) as RoomKind[]) {
        const code = readFileSync(SCRIPTS[kind], "utf8");
        for (const name of ROOM_ABOUT[kind].names) assert.ok(code.includes(`"${name}"`), `${SCRIPTS[kind]} does not name the room ${name}`);
    }
});

test("a name, or one that starts with it", () => {
    assert.ok(namedBy("床头柜_左", "床头柜"));
    assert.ok(namedBy("烛台.001", "烛台"));
    assert.ok(namedBy("花_雏菊", "花_"));
    assert.ok(!namedBy("床头柜_左", "床"));
    assert.ok(!namedBy("花瓶", "花_"));
    assert.ok(!namedBy("门框", "门"));
});

const bedroom = (over: Partial<RoomView> = {}): RoomView => ({
    kind: "bedroom",
    name: "弗洛洛的卧室",
    things: null,
    flower: "花_雏菊",
    canDo: ["改谱子", "梳头", "睡觉"],
    note: "",
    ...over
});

test("she is told only of what is really in the room", () => {
    assert.equal(thingsIn(bedroom()).length, ROOM_ABOUT.bedroom.things.length);
    // her violin came later: an older file of her study has none
    const study = (things: string[] | null): string => roomDetail({ ...bedroom({ things }), kind: "study", name: "弗洛洛的书房" }).join("");
    assert.ok(study(null).includes("小提琴架") && !study(null).includes("你的小提琴"));
    assert.ok(study(["琴架", "小提琴", "书桌_desk"]).includes("你的小提琴"));
    const bare = thingsIn(bedroom({ things: ["床", "床头柜_左", "床头柜_右", "梳妆台", "花_雏菊"] }));
    assert.ok(bare.some((t) => t.short === "四柱床"));
    assert.ok(!bare.some((t) => t.short?.includes("彼岸花")), "no vase in the file: no lilies");
    assert.ok(!bare.some((t) => t.short === "衣柜"));
    // a room of yours that lists nothing (an older file, not one of hers): only what is drawn live
    assert.deepEqual(roomThings("bedroom", "我的卧室", undefined, ["杯子"]), ["杯子"]);
    assert.equal(roomThings("bedroom", "弗洛洛的卧室", undefined, ["杯子"]), null);
    assert.deepEqual(roomThings("bedroom", "我的卧室", ["床"], []), ["床"]);
});

test("the short list, with the flowers on her dressing table", () => {
    const short = roomShort(bedroom());
    assert.match(short, /^「弗洛洛的卧室」里有：四柱床、/);
    assert.ok(short.includes("彼岸花"));
    assert.ok(short.includes("梳妆台上一瓶白色雏菊"), short);
    assert.ok(roomShort(bedroom({ flower: "花_满天星" })).includes("满天星"));
    assert.ok(Array.from(short).length < 140, `${Array.from(short).length} characters: ${short}`);
    assert.equal(roomShort(bedroom({ things: [] })), "");
});

test("her flowers are hers to pick: what stands there, in which vase, who picked it and why", () => {
    const detail = (over: Partial<RoomView>): string => roomDetail(bedroom({ flowers: ["花_满天星", "花_雏菊"], ...over })).join("");
    // not picked yet: she may, and from which
    const first = detail({ flower: "花_满天星", flowerPick: null });
    assert.ok(first.includes("细长颈的青瓷瓶里插着满天星"), first);
    assert.ok(first.includes("插什么花由你自己挑（能插的有满天星、白色雏菊），你还没挑过"), first);
    // picked: hers, and why
    const mine = detail({ flower: "花_雏菊", flowerPick: { kind: "雏菊", why: "他说喜欢", ago: "昨天" } });
    assert.ok(mine.includes("带把手的奶白小陶罐里插着白色雏菊，是你昨天自己挑的：他说喜欢"), mine);
    assert.ok(!mine.includes("每隔几天"), "nothing changes them but her");
    // picked others, not in yet (they go in when she sees to them)
    const next = detail({ flower: "花_雏菊", flowerPick: { kind: "满天星", why: "", ago: "今天" } });
    assert.ok(next.includes("你今天已经挑好要换成满天星，还没换上"), next);
    // the vase and who picked them are for the whole picture; the short list stays short
    assert.ok(!roomShort(bedroom({ flowerPick: { kind: "雏菊", why: "他说喜欢", ago: "昨天" } })).includes("他说喜欢"));
});

test("a page's bunches are checked, and her pick is never taken from a page", () => {
    const v = validRoom({ ...bedroom(), flowers: ["花_满天星", 3, "花_雏菊"], flowerPick: { kind: "满天星", why: "x", ago: "今天" } });
    assert.deepEqual(v?.flowers, ["花_满天星", "花_雏菊"]);
    assert.equal(v?.flowerPick, undefined);
});

test("what she does there, by the names 「做=…」 takes (nothing in a room with none)", () => {
    assert.equal(roomCanDo({ canDo: ["改谱子", "睡觉"] }), "你在这里会做的事：改谱子、睡觉（平时由程序安排；想现在就去做，在标签里写「做=名字」）。");
    assert.equal(roomCanDo({ canDo: [] }), "");
});

test("the whole picture: where things are, what she does there, what you wrote", () => {
    const lines = roomDetail(bedroom({ note: "相框里是我们第一次看日落那天。" }));
    assert.ok(lines[0]!.includes("四柱床的床头靠着后墙"));
    assert.ok(lines[0]!.includes("奶白小陶罐里插着白色雏菊"));
    assert.ok(lines.some((l) => l.startsWith("你在这里会做的事：改谱子、梳头、睡觉") && l.includes("做=")));
    assert.ok(lines.some((l) => l.includes("相框里是我们第一次看日落那天。")));
    const total = lines.join("").length;
    assert.ok(total < 650, `${total} characters`);
    // a room of yours with only a cup in it: no made-up layout
    const yours = roomDetail({ ...bedroom({ things: ["杯子"] }), name: "我的卧室" });
    assert.ok(!yours.join("").includes("四柱床"));
});

test("a message that names something in the room brings the whole picture up", () => {
    assert.ok(asksAboutRoom(bedroom(), "梳妆台上那瓶白花是什么花？"));
    assert.ok(asksAboutRoom(bedroom(), "你房间里有什么"));
    assert.ok(asksAboutRoom(bedroom(), "彼岸花开了吗"));
    assert.ok(!asksAboutRoom(bedroom(), "今天好累，早点睡吧"));
    assert.ok(!asksAboutRoom(bedroom(), "我起床了"));
    assert.ok(!asksAboutRoom(bedroom(), "花了好多钱"));
    // not in the room: not asked about
    assert.ok(!asksAboutRoom(bedroom({ things: ["床"] }), "那瓶彼岸花呢"));
});

test("a room view from a page is checked", () => {
    assert.equal(validRoom(null), null);
    assert.equal(validRoom({ kind: "garage" }), null);
    const v = validRoom({ kind: "deck", name: 3, things: ["长椅", 5], flower: null, canDo: ["远眺"], note: "x".repeat(900) });
    assert.deepEqual({ ...v, note: v!.note.length }, { kind: "deck", name: "", things: ["长椅"], flower: null, canDo: ["远眺"], note: 300 });
    assert.equal(validRoom({ kind: "study", things: null })!.things, null);
});

test("a room file's list of things, and the note you wrote, are read", () => {
    const T = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0.46, 0, 0, 0, 1];
    const raw = (extra: Record<string, unknown>): unknown => ({
        version: 1,
        name: "弗洛洛的卧室",
        kind: "bedroom",
        variants: [{ id: "day", name: "白天", hours: [0, 24], ambient: [0.3, 0.3, 0.3] }],
        views: [
            {
                id: "door",
                name: "门口",
                camera: { matrix: [1, 0, 0, 0, 0, 0, -1, -4, 0, 1, 0, 1.4, 0, 0, 0, 1], lens: 24, sensorWidth: 36, sensorHeight: 24, sensorFit: "AUTO" },
                width: 1920,
                height: 1080,
                plates: [{ variant: "day", file: "plates/door-day.png" }]
            }
        ],
        lights: [],
        anchors: { 座位: { matrix: T } },
        ...extra
    });
    const listed = parseStudy(raw({ things: ["床", 4, "花_雏菊"] }));
    if ("error" in listed) throw new Error(listed.error);
    assert.deepEqual(listed.scene.things, ["床", "花_雏菊"]);
    const older = parseStudy(raw({}));
    if ("error" in older) throw new Error(older.error);
    assert.equal(older.scene.things, undefined);
    assert.equal(normalizeStudyPrefs({ aboutNote: "y".repeat(400) }).aboutNote.length, 300);
    assert.equal(normalizeStudyPrefs({}).aboutNote, "");
});

test("her other rooms: kept as names and what she does there, told in one line", () => {
    assert.equal(validElsewhere(null), null);
    assert.equal(validElsewhere([]), null);
    const list = validElsewhere([{ label: " 卧室 ", canDo: ["躺着发呆", 3, "睡觉"] }, { label: "卧室", canDo: [] }, { label: "" }, "x", { label: "观景台", canDo: null }]);
    assert.deepEqual(list, [
        { label: "卧室", canDo: ["躺着发呆", "睡觉"] },
        { label: "观景台", canDo: [] }
    ]);
    const line = elsewhereLine(list!);
    assert.match(line, /^家里别的地方：卧室（躺着发呆、睡觉）；观景台。/);
    assert.match(line, /「去=地方」/);
    assert.equal(elsewhereLine([]), "");
});
