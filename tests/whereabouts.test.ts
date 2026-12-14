import assert from "node:assert/strict";
import { test } from "node:test";

import {
    activityByLabel,
    declineZone,
    goingText,
    inviteChance,
    inviteOptions,
    inviteText,
    loadingLine,
    nextPlace,
    type PlaceNow,
    type PlaceRoom,
    placeScores,
    pickPlace,
    roomByName,
    startFor,
    sunsetMinutes
} from "../src/shared/whereabouts.ts";
import { roomActivityNames } from "../src/shared/study.ts";

const study: PlaceRoom = { path: "/r/书房.study.json", name: "弗洛洛的书房", kind: "study", visits: true };
const bedroom: PlaceRoom = { path: "/r/卧室.study.json", name: "弗洛洛的卧室", kind: "bedroom", visits: true };
const washroom: PlaceRoom = { path: "/r/洗漱间.study.json", name: "弗洛洛的洗漱间", kind: "washroom", visits: true };
const deck: PlaceRoom = { path: "/r/观景台.study.json", name: "弗洛洛的观景台", kind: "deck", visits: true };
const leonida: PlaceRoom = { path: "/r/列奥尼达.pmx", name: "列奥尼达的房间", kind: "walk", visits: false };
const ALL = [study, bedroom, washroom, deck, leonida];

/** 18:30 sunset, as on a December evening in Hong Kong is near enough */
const at = (hour: number, more: Partial<PlaceNow> = {}): PlaceNow => ({
    hour,
    toSunset: (18.5 - hour) * 60,
    rain: false,
    tone: null,
    showerAgo: null,
    leftAgo: {},
    focusing: false,
    ...more
});

const best = (n: PlaceNow, rooms = ALL): PlaceRoom => {
    const s = placeScores(rooms, n).filter((x) => x.score > 0);
    return s.reduce((a, b) => (b.score > a.score ? b : a)).room;
};

test("her day: washing in the morning, her study, the terrace at sunset, a shower, bed", () => {
    assert.equal(best(at(7)), washroom);
    assert.equal(best(at(10)), study);
    assert.equal(best(at(18.2)), deck, "sunset: the terrace");
    assert.equal(placeScores(ALL, at(18.2)).find((s) => s.room === deck)!.why, "sunset");
    assert.equal(best(at(19.5)), study, "the evening: her violin");
    assert.equal(placeScores(ALL, at(19.5)).find((s) => s.room === study)!.why, "violin");
    assert.equal(best(at(21)), washroom, "later: a shower");
    assert.equal(best(at(21, { showerAgo: 20 })), study);
    assert.equal(best(at(22.5)), washroom, "before bed: washing first");
    assert.equal(best(at(22.5, { leftAgo: { [washroom.path]: 20 } })), bedroom, "then her bedroom");
    assert.equal(best(at(1, { toSunset: -390 })), bedroom);
    assert.equal(placeScores(ALL, at(1, { toSunset: -390 })).find((s) => s.room === bedroom)!.why, "sleep");
});

test("the sunset is the real one: earlier in winter, later in summer", () => {
    assert.equal(best(at(17.5, { toSunset: 10 })), deck);
    assert.notEqual(best(at(17.5, { toSunset: 120 })), deck);
    // no sunset known: none
    assert.notEqual(best(at(18.2, { toSunset: null })), deck);
});

test("rain keeps her off the terrace; a shower not straight after another", () => {
    assert.notEqual(best(at(18.2, { rain: true })), deck);
    const evening = at(20, { toSunset: -90 });
    const wash = (n: PlaceNow): number => placeScores(ALL, n).find((s) => s.room === washroom)!.score;
    assert.ok(wash({ ...evening, showerAgo: 60 }) < wash(evening) / 4);
});

test("her mood: put out or down she goes off on her own; pleased, her violin", () => {
    const n = at(15);
    const score = (room: PlaceRoom, tone: PlaceNow["tone"]): number => placeScores(ALL, { ...n, tone }).find((s) => s.room === room)!.score;
    assert.ok(score(bedroom, "cold") > score(bedroom, null));
    assert.ok(score(deck, "low") > score(deck, null));
    assert.ok(score(study, "warm") > score(study, null));
    assert.equal(placeScores(ALL, { ...at(11), tone: "low" }).find((s) => s.room === deck)!.why, "mood");
});

test("not back to a room she just left; only rooms she goes to herself; her study while you study", () => {
    const n = at(10);
    const s = (more: Partial<PlaceNow>, room: PlaceRoom): number => placeScores(ALL, { ...n, ...more }).find((x) => x.room === room)!.score;
    assert.equal(s({ leftAgo: { [study.path]: 10 } }, study), s({}, study) / 2);
    assert.equal(s({}, leonida), 0, "列奥尼达: not unless ticked");
    assert.ok(placeScores([{ ...leonida, visits: true }], n)[0]!.score > 0);
    // the room she is in counts, ticked or not
    assert.ok(placeScores([leonida], n, leonida.path)[0]!.score > 0);
    const focus = placeScores(ALL, at(18.2, { focusing: true })).filter((x) => x.score > 0);
    assert.deepEqual(
        focus.map((x) => x.room),
        [study]
    );
});

test("coming home she is mostly where she wants most", () => {
    let n = 0;
    for (let i = 0; i < 1000; i++) if (pickPlace(ALL, at(10), () => i / 1000)?.room === study) n++;
    assert.ok(n > 900, `study ${n}/1000`);
    assert.equal(pickPlace([leonida], at(10)), null, "nowhere she goes by herself");
});

test("moving on: not before a while, not to somewhere only a little better", () => {
    const n = at(18.2);
    assert.equal(nextPlace(ALL, study, n, { minutes: 5, via: "self" }), null, "only just got there");
    assert.equal(nextPlace(ALL, study, n, { minutes: 25, via: "self" })?.room, deck, "the sun going down");
    assert.equal(nextPlace(ALL, study, n, { minutes: 12, via: "invite" }), null, "invited there: a quarter of an hour at least");
    assert.equal(nextPlace(ALL, study, n, { minutes: 12, via: "self" }, "often")?.room, deck);
    // the forenoon in her study: nowhere better
    assert.equal(nextPlace(ALL, study, at(10), { minutes: 60, via: "self" }), null);
    // the washroom: done, she goes (in the forenoon to her study)
    assert.equal(nextPlace(ALL, washroom, at(9.5), { minutes: 19, via: "self" })?.room, study);
    // asleep in her bedroom at night: she stays
    assert.equal(nextPlace(ALL, bedroom, at(2, { toSunset: -450 }), { minutes: 200, via: "self" }), null);
});

test("an evening: a few moves, never back and forth", () => {
    for (const freq of ["rare", "normal", "often"] as const) {
        let here = study;
        let since = 17;
        const left: Record<string, number> = {};
        let showerAt: number | null = null;
        const moves: string[] = [];
        for (let h = 17; h < 24; h += 0.05) {
            const n = at(h, {
                leftAgo: Object.fromEntries(Object.entries(left).map(([p, t]) => [p, (h - t) * 60])),
                showerAgo: showerAt === null ? null : (h - showerAt) * 60
            });
            const go = nextPlace(ALL, here, n, { minutes: (h - since) * 60, via: "self" }, freq);
            if (!go) continue;
            left[here.path] = h;
            if (startFor(go.room.kind, go.why) === "shower") showerAt = h;
            moves.push(`${h.toFixed(2)} ${go.room.kind}(${go.why})`);
            here = go.room;
            since = h;
        }
        const n = moves.length;
        assert.ok(n >= 3 && n <= (freq === "often" ? 8 : 6), `${freq}: ${n} moves: ${moves.join(", ")}`);
        assert.ok(moves.some((m) => m.includes("deck(sunset)")), `${freq}: the sunset: ${moves.join(", ")}`);
        assert.equal(here, bedroom, `${freq}: in bed at the end: ${moves.join(", ")}`);
        for (let i = 2; i < moves.length; i++) assert.notEqual(moves[i]!.split(" ")[1]!.split("(")[0], moves[i - 2]!.split(" ")[1]!.split("(")[0] + "x");
    }
});

test("what she starts with there", () => {
    assert.equal(startFor("deck", "sunset"), "gaze");
    assert.equal(startFor("deck", "stars"), "stars");
    assert.equal(startFor("washroom", "shower"), "shower");
    assert.equal(startFor("bedroom", "sleep"), "sleep");
    assert.equal(startFor("bedroom", "bedtime"), "comb");
    assert.equal(startFor("study", "violin"), "violin");
    assert.ok(["write", "read"].includes(startFor("study", "work")!));
    assert.equal(startFor("walk", "free"), null);
    // each is something the room does
    for (const [kind, why] of [
        ["deck", "sunset"],
        ["deck", "noon"],
        ["washroom", "morning"],
        ["bedroom", "nap"],
        ["study", "noon"]
    ] as const) {
        const a = startFor(kind, why)!;
        assert.ok(roomActivityNames(kind).includes(a), `${kind} ${a}`);
    }
});

test("the note in her little book", () => {
    assert.equal(goingText("sunset", "书房", "观景台"), "太阳快落了，自己从书房去了观景台");
    assert.equal(goingText("free", null, "卧室"), "自己去了卧室");
});

test("inviting: what to, how you put it, when not", () => {
    const deckNow = inviteOptions("deck", 15, null);
    assert.equal(deckNow.find((o) => o.activity === "stars")!.no, "天还亮着");
    assert.equal(inviteOptions("deck", 21, null).find((o) => o.activity === "stars")!.no, null);
    assert.equal(inviteOptions("washroom", 21, 5).find((o) => o.activity === "shower")!.no, "刚洗过");
    assert.equal(inviteOptions("bedroom", 15, null).find((o) => o.activity === "write")!.label, "改谱子");
    for (const kind of ["study", "bedroom", "washroom", "deck"] as const) {
        for (const o of inviteOptions(kind, 21, null)) assert.ok(roomActivityNames(kind).includes(o.activity), `${kind} ${o.activity}`);
    }
    assert.equal(inviteText("观景台", "看星星", () => 0), "要不要去观景台看星星？");
    assert.equal(inviteText("卧室", null, () => 0), "要不要去卧室待会儿？");
    assert.equal(inviteText(null, "拉会儿琴", () => 0), "要不要拉会儿琴？");
    // a new record on the gramophone too
    assert.equal(inviteOptions("study", 15, null).find((o) => o.activity === "record")!.words, "换张唱片");
    // what the room can't have her do at all: still in the menu, not to be picked, and why (that first)
    const noViolin = inviteOptions("study", 15, null, { violin: "还没选她的动作文件夹" });
    assert.equal(noViolin.find((o) => o.activity === "violin")!.no, "还没选她的动作文件夹");
    assert.equal(noViolin.find((o) => o.activity === "read")!.no, null);
    assert.equal(inviteOptions("deck", 15, null, { stars: "这里没有栏杆" }).find((o) => o.activity === "stars")!.no, "这里没有栏杆");
});

test("while a room comes up: which room it is, how you came in, what she is at", () => {
    // not always her study
    assert.equal(loadingLine({ kind: "study", via: null, start: null }), "……她在书房里，稍等。");
    assert.equal(loadingLine({ kind: "bedroom", via: null, start: null }), "……她在卧室里，稍等。");
    assert.equal(loadingLine({ kind: "washroom", via: "open", start: null }), "……她在洗漱间里，稍等。");
    assert.equal(loadingLine({ kind: "deck", via: "back", start: null }), "……她在观景台上，稍等。");
    // what she is at, when known
    assert.equal(loadingLine({ kind: "bedroom", via: "open", start: "comb" }), "……她在卧室梳头，稍等。");
    assert.equal(loadingLine({ kind: "study", via: "back", start: "lookout" }), "……她在书房看窗外，稍等。");
    assert.equal(loadingLine({ kind: "bedroom", via: "open", start: "sleep" }), "……她已经在卧室睡下了，轻一点。");
    // she went there herself (you followed her), or you asked her
    assert.equal(loadingLine({ kind: "deck", via: "self", start: "gaze" }), "……她去观景台看海了，你跟了过去。");
    assert.equal(loadingLine({ kind: "bedroom", via: "self", start: null }), "……她去了卧室，你跟了过去。");
    assert.equal(loadingLine({ kind: "study", via: "invite", start: "violin" }), "……她答应了，起身去书房拉小提琴。");
    assert.equal(loadingLine({ kind: "bedroom", via: "invite", start: null }), "……她答应了，起身去了卧室。");
    assert.equal(loadingLine({ kind: "washroom", via: "self", start: "shower" }), "……她去洗澡了，稍等。");
    // carried in through the door; back after a change of clothes
    assert.equal(loadingLine({ kind: "deck", via: null, start: null, carried: true }), "……你把她带进了观景台，稍等。");
    assert.equal(loadingLine({ kind: "bedroom", via: "invite", start: "comb", changing: true }), "……她在换衣服，稍等。");
});

test("when the chat can't answer: mostly yes; less when busy, in a mood, asked again, asleep", () => {
    const base = { asleep: false, busy: false, tone: null, declinedAgo: null, movedAgo: 60 };
    assert.equal(inviteChance(base), 0.8);
    assert.ok(inviteChance({ ...base, busy: true }) < 0.8);
    assert.ok(inviteChance({ ...base, tone: "cold" }) < 0.5);
    assert.ok(inviteChance({ ...base, declinedAgo: 3 }) < 0.5);
    assert.ok(inviteChance({ ...base, asleep: true }) <= 0.25);
    assert.equal(declineZone({ ...base, asleep: true }), "asleep");
    assert.equal(declineZone({ ...base, tone: "low" }), "mood");
    assert.equal(declineZone({ ...base, declinedAgo: 3 }), "again");
    assert.equal(declineZone({ ...base, busy: true }), "busy");
    assert.equal(declineZone(base), "any");
});

test("「去=…」: a room by its name or its kind", () => {
    const rooms = [study, bedroom, washroom, deck, leonida];
    assert.equal(roomByName(rooms, "观景台"), deck);
    assert.equal(roomByName(rooms, "弗洛洛的卧室"), bedroom);
    assert.equal(roomByName(rooms, "列奥尼达的房间"), leonida);
    assert.equal(roomByName(rooms, "去观景台看看"), deck);
    assert.equal(roomByName(rooms, "厨房"), null);
    // two studies: by kind it is not clear which
    assert.equal(roomByName([study, { ...study, path: "/r/2.study.json", name: "第二书房" }], "书房"), null);
    assert.equal(activityByLabel("deck", "看星星", roomActivityNames("deck")), "stars");
    assert.equal(activityByLabel("bedroom", "改谱子", roomActivityNames("bedroom")), "write");
    assert.equal(activityByLabel("walk", "看星星", []), null);
});

test("the sunset where you are, in minutes", () => {
    const hk = { name: "香港", lat: 22.32, lon: 114.17 };
    // 12 December 2026, 16:00 Hong Kong time (UTC+8): the sun sets at about 17:42
    const four = Date.UTC(2026, 11, 12, 8, 0);
    const m = sunsetMinutes(four, hk)!;
    assert.ok(m > 90 && m < 120, `${m}`);
    const eight = Date.UTC(2026, 11, 12, 12, 0);
    const after = sunsetMinutes(eight, hk)!;
    assert.ok(after < -120 && after > -160, `${after}`);
});
