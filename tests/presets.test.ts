import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
    candidates,
    chooseLine,
    DEFAULT_PRESETS,
    FEEL_TABLE,
    type Need,
    needFor,
    normalizePresets,
    notePlayed,
    pick,
    type PickContext,
    type PlayMemory,
    type PresetLine,
    presetUnits,
    type RelStage,
    RECENT,
    rowFor,
    SENSITIVE_WINDOW_MS,
    backZone,
    BUSY_ACTIVITIES,
    dayZone,
    isHerGame,
    PERCH_ZONES,
    PRESET_GROUPS,
    shippedLines,
    showZone,
    stageAllows,
    tallyText,
    TouchTracker,
    WAND_ZONES
} from "../src/shared/presets.ts";
import { type BodyNow, rayShell, rayToSegment, type ShellNow, touchZone, type V3 } from "../src/shared/touchZone.ts";

const readBatch = (name: string): PresetLine[] => (JSON.parse(readFileSync(new URL(`../src/main/presets/${name}`, import.meta.url), "utf8")) as { lines: PresetLine[] }).lines;
const STEP1 = readBatch("lines-step1.json");
const STEP2 = readBatch("lines-step2.json");
const STEP1_EN = readBatch("lines-step1-en.json");
const STEP2_EN = readBatch("lines-step2-en.json");
/** Every line, as the app ships them */
const LINES = shippedLines([STEP1, STEP2]);

/** A seeded random number generator, so a test sees the same draws every run */
function seeded(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 2 ** 32;
    };
}

const ctx = (over: Partial<PickContext> = {}): PickContext => ({ place: "pet", stage: "熟悉", mood: null, teasing: "gradual", busy: false, ...over });
const fresh = (): PlayMemory => ({ plays: {}, recent: [] });
const poke = (zone: string): Need => ({ cat: "poke", zone, touch: true });

test("the catalog: every line is complete, its mouth codes match its text, and no R18 slipped in", () => {
    assert.ok(STEP1.length >= 400 && STEP2.length >= 360);
    assert.equal(LINES.length, STEP1.length + STEP2.length);
    const ids = new Set<string>();
    for (const l of LINES) {
        assert.ok(!ids.has(l.id), `duplicate id ${l.id}`);
        ids.add(l.id);
        assert.match(l.audio, /^[0-9a-f]{12}$/);
        assert.equal(Array.from(l.mouth).length, Array.from(l.text).length, l.id);
        assert.match(l.mouth, /^[aiueonAIUEON-]+$/);
        assert.ok(l.text.trim().length > 0);
        // the hard line: no moaning or panting sounds, no body descriptions
        assert.doesNotMatch(l.text, /[啊嗯哈]{2,}|喘|呻吟|身体好|好舒服|摸我(?!的头)|继续摸|还要/, l.id);
    }
    // every row of the table that has lines of its own can be reached
    for (const cat of ["poke", "sensitive", "sensitive_again", "sensitive_third", "poke_repeat", "hold", "drag", "hide", "show", "outfit"]) {
        assert.ok(LINES.some((l) => l.cat === cat), cat);
    }
    // the second batch: every category has a row of its own (or a row it shares by design), and the settings list it
    const grouped = new Set(PRESET_GROUPS.flatMap((g) => g.cats));
    for (const l of LINES) {
        assert.ok(grouped.has(l.cat), `${l.cat} is in no group of the settings page`);
        if (l.activity) assert.ok(l.activity in BUSY_ACTIVITIES && l.mood === "忙" && l.cat === "poke", l.id);
        if (l.dark) assert.equal(l.cat, "sight", l.id);
    }
    for (const key of ["back", "sit", "bedtime.soon", "bedtime.now", "bedtime.late", "snooze", "tonight_off", "mumble", "music", "game", "bed_poke", "woken", "arrive.shower", "sight"]) {
        assert.ok(FEEL_TABLE[key], key);
    }
    // no sensitive or flirting lines in the second batch
    assert.ok(!STEP2.some((l) => l.feel === "暧昧" || l.zone === "sensitive"));
});

test("the English lines: one per Chinese line, same situation and voice, English text with word mouth codes", async () => {
    const { createHash } = await import("node:crypto");
    for (const [zh, en] of [[STEP1, STEP1_EN], [STEP2, STEP2_EN]] as const) {
        assert.equal(en.length, zh.length);
        en.forEach((e, i) => {
            const c = zh[i]!;
            assert.equal(e.id, `en.${c.id}`);
            assert.equal(e.lang, "en", e.id);
            assert.equal(c.lang, undefined, c.id);
            for (const k of ["cat", "zone", "stage", "mood", "feel", "emotion", "place", "action", "item", "activity", "dark", "turnAway", "press"] as const) {
                assert.deepEqual(e[k], c[k], `${e.id} ${k}`);
            }
            assert.doesNotMatch(e.text, /[\u3400-\u9fff]/, e.id);
            assert.match(e.text, /[A-Za-z]/, e.id);
            assert.equal(e.audio, createHash("sha1").update(`${e.emotion}\0${e.text}`).digest("hex").slice(0, 12), e.id);
            assert.equal(Array.from(e.mouth).length, Array.from(e.text).length, e.id);
            assert.match(e.mouth, /^[aiueonAIUEON-]+$/);
            // a word's letters share its shape (only its first letter may say the lips meet first)
            for (const m of e.text.matchAll(/[A-Za-z0-9]+(?:['’][A-Za-z]+)*/g)) {
                const codes = e.mouth.slice(m.index!, m.index! + m[0].length);
                assert.equal(new Set(codes.slice(1)).size <= 1 && codes.slice(1).toLowerCase() === codes.slice(1), true, `${e.id} ${m[0]} ${codes}`);
                assert.equal(codes[0]!.toLowerCase(), (codes[1] ?? codes[0]!).toLowerCase(), `${e.id} ${m[0]} ${codes}`);
            }
            // the same hard line as the Chinese ones
            assert.doesNotMatch(e.text, /\b(moan|pant|feels? (so )?good|touch me more|keep touching|don't stop)\b/i, e.id);
        });
    }
});

test("stages: stranger lines only while strangers, later ones from their stage on, teasing from the start when allowed", () => {
    const line = (stage: PresetLine["stage"], feel: PresetLine["feel"] = "平静") => ({ stage, feel }) as PresetLine;
    assert.ok(stageAllows(line("初识"), "初识", "gradual"));
    assert.ok(!stageAllows(line("初识"), "熟悉", "gradual"));
    assert.ok(!stageAllows(line("熟悉"), "初识", "gradual"));
    assert.ok(stageAllows(line("熟悉"), "亲近", "gradual"));
    assert.ok(stageAllows(line("亲近"), "很亲近", "gradual"));
    assert.ok(stageAllows(line("any"), "初识", "gradual"));
    assert.ok(stageAllows(line("熟悉", "调侃"), "初识", "open"));
    assert.ok(!stageAllows(line("亲近", "暧昧"), "初识", "open"));
});

test("rows: her mood decides the row first; angry she never teases, a poke while busy gets the busy row", () => {
    assert.equal(rowFor(poke("any"), ctx()).key, "poke.熟悉");
    assert.equal(rowFor(poke("any"), ctx({ stage: "很亲近" })).key, "poke.亲近");
    const angry = rowFor(poke("head"), ctx({ mood: { tone: "cold", strength: 2 } }));
    assert.equal(angry.key, "mood.生气");
    assert.equal(angry.lines, "生气");
    assert.equal(rowFor(poke("any"), ctx({ mood: { tone: "low", strength: 3 } })).key, "mood.低落");
    assert.equal(rowFor(poke("any"), ctx({ busy: true })).key, "mood.忙");
    // a passing mood only leans the ordinary row
    const miffed = rowFor(poke("any"), ctx({ mood: { tone: "cold", strength: 1 } }));
    assert.equal(miffed.key, "poke.熟悉");
    assert.equal(miffed.weights["调侃"], 0);
    assert.ok(miffed.weights["不悦"]! > FEEL_TABLE["poke.熟悉"]!["不悦"]!);
    const pleased = rowFor(poke("any"), ctx({ mood: { tone: "warm", strength: 1 } }));
    assert.ok(pleased.weights["微笑"]! > FEEL_TABLE["poke.熟悉"]!["微笑"]!);
    // angry and dragged about: no smiles, no teasing, more 不悦
    const dragged = rowFor({ cat: "drag", zone: "lift", touch: false }, ctx({ mood: { tone: "cold", strength: 2 } }));
    assert.equal(dragged.weights["调侃"], 0);
    assert.ok(dragged.weights["不悦"]! > FEEL_TABLE["drag.lift"]!["不悦"]!);
    // where she said not to touch, angry or down: only not welcome
    assert.equal(rowFor({ cat: "sensitive", zone: "sensitive", touch: true }, ctx({ stage: "亲近", mood: { tone: "low", strength: 2 } })).key, "sensitive.mood");
    // 部位微调: the cheek more often not welcome, the head more often shy
    assert.ok(rowFor(poke("face"), ctx()).weights["不悦"]! > FEEL_TABLE["poke.熟悉"]!["不悦"]!);
    assert.ok(rowFor(poke("head"), ctx()).weights["害羞"]! > FEEL_TABLE["poke.熟悉"]!["害羞"]!);
});

test("picking follows the row's shares (about), and angry she never teases or flirts", () => {
    const rand = seeded(7);
    const count: Record<string, number> = {};
    for (let i = 0; i < 4000; i++) {
        const r = pick(LINES, poke("any"), ctx({ stage: "初识" }), fresh(), rand);
        assert.ok(r);
        const k = "line" in r ? r.line.feel : "不出声";
        count[k] = (count[k] ?? 0) + 1;
    }
    const share = (k: string) => (count[k] ?? 0) / 4000;
    // 初识: 不悦 25%, 平静 20%, 惊讶 15%, 思考 10%, 微笑 5%, 不出声 25%
    assert.ok(Math.abs(share("不出声") - 0.25) < 0.04, `silent ${share("不出声")}`);
    assert.ok(Math.abs(share("不悦") - 0.25) < 0.04, `不悦 ${share("不悦")}`);
    assert.ok(Math.abs(share("平静") - 0.2) < 0.04, `平静 ${share("平静")}`);
    assert.equal(count["调侃"] ?? 0, 0);
    assert.equal(count["暧昧"] ?? 0, 0);
    // with a memory of what was said, a feeling whose few lines were all said lately sits out a turn: with the first
    // batch's small sets (25 lines for a plain poke at 初识) shares bend toward the bigger sets, but every feeling keeps
    // at least half its share; they straighten out as more lines are made
    const memory = fresh();
    const kept: Record<string, number> = {};
    for (let i = 0; i < 4000; i++) {
        const r = pick(LINES, poke("any"), ctx({ stage: "初识" }), memory, rand);
        const k = r && "line" in r ? r.line.feel : "不出声";
        kept[k] = (kept[k] ?? 0) + 1;
        if (r && "line" in r) notePlayed(memory, r.line);
    }
    for (const k of ["不出声", "不悦", "平静", "惊讶", "思考", "微笑"]) assert.ok((kept[k] ?? 0) > (count[k] ?? 0) * 0.5, `${k} with memory`);

    for (let i = 0; i < 500; i++) {
        const r = pick(LINES, { cat: "sensitive", zone: "sensitive", touch: true }, ctx({ stage: "亲近", mood: { tone: "cold", strength: 2 } }), fresh(), rand);
        if (r && "line" in r) assert.equal(r.line.feel, "不悦");
        const p = pick(LINES, poke("head"), ctx({ stage: "亲近", mood: { tone: "cold", strength: 1 } }), fresh(), rand);
        if (p && "line" in p) assert.ok(p.line.feel !== "调侃" && p.line.feel !== "暧昧", p.line.text);
    }
});

test("the places not to touch: strangers get 不悦 / 惊讶, close ones the full range, again within minutes never teasing", () => {
    const rand = seeded(3);
    const feelsAt = (stage: PickContext["stage"], cat = "sensitive") => {
        const seen = new Set<string>();
        for (let i = 0; i < 600; i++) {
            const r = pick(LINES, { cat, zone: "sensitive", touch: true }, ctx({ stage }), fresh(), rand);
            if (r && "line" in r) seen.add(r.line.feel);
        }
        return seen;
    };
    assert.deepEqual([...feelsAt("初识")].sort(), ["不悦", "惊讶"].sort());
    const close = feelsAt("亲近");
    for (const f of ["害羞", "调侃", "暧昧", "不悦"]) assert.ok(close.has(f), f);
    for (const f of feelsAt("亲近", "sensitive_again")) assert.ok(f === "不悦" || f === "惊讶", f);
    const third = pick(LINES, { cat: "sensitive_third", zone: "sensitive", touch: true }, ctx({ stage: "很亲近" }), fresh(), rand);
    assert.ok(third && "line" in third && third.line.turnAway && third.line.feel === "不悦");
});

test("zone lines come up for their zone, held items only for that item, and pokes at home use her touch lines too", () => {
    const rand = seeded(11);
    let headLines = 0;
    for (let i = 0; i < 300; i++) {
        const r = pick(LINES, poke("head"), ctx(), fresh(), rand);
        if (r && "line" in r) {
            assert.ok(r.line.zone === "head" || r.line.zone === "any");
            if (r.line.zone === "head") headLines++;
        }
    }
    assert.ok(headLines > 60, `head lines ${headLines}`);
    const cup = candidates(LINES, { cat: "poke", zone: "held", item: "cup", touch: true }, ctx(), "any").map((c) => c.line);
    assert.ok(cup.length > 0 && cup.every((l) => l.zone === "held" && (!l.item || l.item === "cup")));
    const study = candidates(LINES, poke("any"), ctx({ place: "study" }), "any");
    assert.ok(study.some((c) => c.line.place === "study") && study.some((c) => c.line.place === "pet"));
    // the hiding lines stay the pet's own
    assert.ok(candidates(LINES, needFor({ kind: "hide" }), ctx({ place: "home" }), "any").length === 0);
    // busy at her desk: the lines for being busy
    const busy = pick(LINES, poke("any"), ctx({ place: "study", busy: true }), fresh(), () => 0.5);
    assert.ok(busy && "line" in busy && busy.line.mood === "忙", JSON.stringify(busy));
});

test("never one of the last 20 said, and every line of a set before any comes round again", () => {
    const rand = seeded(5);
    const memory = fresh();
    const set = candidates(LINES, { cat: "hide", zone: "any", touch: false }, ctx(), "any");
    const n = set.length;
    const said: string[] = [];
    for (let i = 0; i < n; i++) {
        const line = chooseLine(set, memory, rand);
        said.push(line.id);
        notePlayed(memory, line);
    }
    assert.equal(new Set(said).size, n, "a whole round without repeats");
    // a long run over a big set: no audio repeats within 20
    const big = fresh();
    const recent: string[] = [];
    for (let i = 0; i < 400; i++) {
        const r = pick(LINES, poke("any"), ctx({ stage: "亲近" }), big, rand);
        if (!r || !("line" in r)) continue;
        assert.ok(!recent.slice(-RECENT).includes(r.line.audio), `repeat of ${r.line.text}`);
        recent.push(r.line.audio);
        notePlayed(big, r.line);
    }
    assert.ok(big.recent.length <= RECENT);
});

test("poking again and again: speaks on the 2nd, 3rd, 5th and 8th, turns away on the 8th, then ignores you", () => {
    const t = new TouchTracker();
    let now = 1_000_000;
    const steps = [];
    for (let i = 1; i <= 8; i++) {
        steps.push(t.touch("head", now, () => 0));
        now += 2000;
    }
    const s = steps as Exclude<ReturnType<TouchTracker["touch"]>, "ignored">[];
    assert.deepEqual(s.map((x) => x.cat), ["poke", "poke_repeat", "poke_repeat", "poke_repeat", "poke_repeat", "poke_repeat", "poke_repeat", "poke_repeat"]);
    assert.deepEqual(s.map((x) => x.speak), [true, true, true, false, true, false, false, true]);
    assert.deepEqual(s.map((x) => x.level ?? 0), [0, 2, 2, 2, 5, 5, 5, 8]);
    assert.equal(s[7]!.turnAwayMs, 30_000);
    assert.equal(t.touch("face", now), "ignored");
    assert.ok(t.turnedAwayUntil(now));
    now += 31_000;
    assert.deepEqual(t.touch("face", now), { cat: "poke", speak: true });
    // a slow run is no run
    now += 11_000;
    assert.equal((t.touch("face", now) as { cat: string }).cat, "poke");
    // a mild temper: no turning away
    const mild = new TouchTracker();
    let r: ReturnType<TouchTracker["touch"]> = "ignored";
    for (let i = 0; i < 8; i++) r = mild.touch("any", 5000 + i * 1000, () => 0, true);
    assert.ok(r !== "ignored" && r.level === 5 && !r.turnAwayMs);
});

test("the places not to touch: the second time within minutes, then she turns away for a minute or two", () => {
    const t = new TouchTracker();
    const a = t.touch("sensitive", 0);
    const b = t.touch("sensitive", 60_000);
    const c = t.touch("sensitive", 90_000, () => 0.5);
    assert.ok(a !== "ignored" && a.cat === "sensitive");
    assert.ok(b !== "ignored" && b.cat === "sensitive_again");
    assert.ok(c !== "ignored" && c.cat === "sensitive_third" && c.turnAwayMs === 90_000);
    assert.equal(t.touch("head", 100_000), "ignored");
    // a few minutes later it starts over
    const d = new TouchTracker();
    d.touch("sensitive", 0);
    const e = d.touch("sensitive", SENSITIVE_WINDOW_MS + 1);
    assert.ok(e !== "ignored" && e.cat === "sensitive");
});

test("hidden for minutes, hours, a day", () => {
    assert.equal(showZone(5 * 60_000), "minutes");
    assert.equal(showZone(3 * 3600_000), "hours");
    assert.equal(showZone(30 * 3600_000), "days");
    assert.deepEqual(needFor({ kind: "show", awayMs: 3 * 3600_000 }), { cat: "show", zone: "hours", touch: false });
    assert.deepEqual(needFor({ kind: "press" }), { cat: "hold", zone: "any", press: true, touch: true });
});

test("the day's tally in words, the most first", () => {
    assert.equal(tallyText({ head: 12, sensitive: 1, hand: 3, face: 0 }), "摸头 12 次、牵手 3 次、碰到不该碰的地方 1 次");
    assert.equal(tallyText({}), "");
});

test("settings: defaults and cleaning", () => {
    assert.deepEqual(normalizePresets(undefined), DEFAULT_PRESETS);
    assert.deepEqual(normalizePresets({ enabled: false, generate: "idle", followUps: false }), { enabled: false, generate: "idle", followUps: false, followUpsPerDay: 3, mumble: "some" });
    assert.equal(normalizePresets({ mumble: "often" }).mumble, "often");
    assert.equal(normalizePresets({ mumble: "off" }).mumble, "off");
    assert.equal(normalizePresets({ mumble: "always" }).mumble, "some");
    assert.equal(normalizePresets({ generate: "always" }).generate, "ask");
    // words of her own a day: 1 to 20, whole numbers
    assert.equal(normalizePresets({ followUpsPerDay: 7 }).followUpsPerDay, 7);
    assert.equal(normalizePresets({ followUpsPerDay: 0 }).followUpsPerDay, 1);
    assert.equal(normalizePresets({ followUpsPerDay: 99 }).followUpsPerDay, 20);
    assert.equal(normalizePresets({ followUpsPerDay: 2.6 }).followUpsPerDay, 3);
    assert.equal(normalizePresets({ followUpsPerDay: "5" }).followUpsPerDay, 3);
});

const lines = (pool: readonly { line: PresetLine }[]): PresetLine[] => pool.map((c) => c.line);

test("times of day, and how long you were away", () => {
    assert.deepEqual([4, 5, 10, 11, 16, 17, 21, 22, 0, 1, 2].map(dayZone), ["late", "morning", "morning", "day", "day", "evening", "evening", "night", "night", "night", "late"]);
    assert.equal(backZone(25 * 60_000), "short");
    assert.equal(backZone(2 * 3600_000), "hours");
    assert.equal(backZone(23 * 3600_000), "hours");
    assert.equal(backZone(26 * 3600_000), "long");
    assert.deepEqual(needFor({ kind: "greet" }, 8), { cat: "greet", zone: "morning", touch: false });
    // her mumbling in the small hours is the night's
    assert.equal(needFor({ kind: "mumble" }, 3).zone, "night");
    assert.equal(needFor({ kind: "bedtime", step: "last" }).zone, "late");
    assert.equal(needFor({ kind: "back", awayMs: 5 * 3600_000 }).zone, "hours");
    assert.deepEqual(needFor({ kind: "sight", name: "灯塔", dark: true }), { cat: "sight", zone: "灯塔", dark: true, touch: false });
    assert.equal(needFor({ kind: "arrive" }).zone, "any");
    assert.equal(needFor({ kind: "leave", zone: "deck" }).zone, "deck");
});

test("lines by zone: a morning greeting only in the morning, a room's lines only in that room", () => {
    const greet = (hour: number) => lines(candidates(LINES, needFor({ kind: "greet" }, hour), ctx(), "any"));
    const morning = greet(8);
    assert.ok(morning.length >= 10);
    assert.ok(morning.every((l) => l.zone === "morning" || l.zone === "any"), "morning");
    assert.ok(greet(23).every((l) => l.zone === "night" || l.zone === "any"), "night");
    // the zone's own lines weigh more than ones for any time
    const weighted = candidates(LINES, needFor({ kind: "greet" }, 8), ctx(), "any");
    assert.ok(weighted.filter((c) => c.line.zone === "morning").every((c) => c.weight > weighted.find((x) => x.line.zone === "any")!.weight));

    const room = (zone: "study" | "bedroom" | "deck" | "washroom" | "bed" | "shower") => lines(candidates(LINES, needFor({ kind: "arrive", zone }), ctx({ place: "study" }), "any"));
    assert.ok(room("bedroom").length >= 5 && room("bedroom").every((l) => l.zone === "bedroom"));
    assert.ok(room("shower").every((l) => l.zone === "shower"));
    // the first batch's study lines (「灯给你留着呢」) are the study's own now, not the bedroom's
    assert.ok(room("study").some((l) => l.text === "灯给你留着呢。"));
    assert.ok(!room("deck").some((l) => l.text === "灯给你留着呢。"));
    const leaveWash = lines(candidates(LINES, needFor({ kind: "leave", zone: "washroom" }), ctx({ place: "study" }), "any"));
    assert.ok(leaveWash.length >= 2 && leaveWash.every((l) => l.zone === "washroom"));
    // her home (no room): its own lines
    const home = lines(candidates(LINES, needFor({ kind: "arrive" }), ctx({ place: "home" }), "any"));
    assert.ok(home.length >= 7 && home.every((l) => l.place === "home" && l.zone === "any"));
    // back after a while: by how long
    for (const [ms, zone] of [[30 * 60_000, "short"], [5 * 3600_000, "hours"], [3 * 86_400_000, "long"]] as const) {
        assert.ok(lines(candidates(LINES, needFor({ kind: "back", awayMs: ms }), ctx(), "any")).every((l) => l.zone === zone), zone);
    }
});

test("bedtime by its step, with the doc's shares; put off or let be: 不悦 / 平静 / 哀伤", () => {
    assert.equal(rowFor(needFor({ kind: "bedtime", step: "soon" }), ctx()).key, "bedtime.soon");
    assert.equal(rowFor(needFor({ kind: "bedtime", step: "last" }), ctx()).key, "bedtime.late");
    const late = lines(candidates(LINES, needFor({ kind: "bedtime", step: "late" }), ctx(), "any"));
    assert.ok(late.length >= 10 && late.every((l) => l.zone === "late"));
    const rand = seeded(7);
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
        const r = pick(LINES, needFor({ kind: "snooze" }), ctx(), fresh(), rand);
        assert.ok(r && "line" in r);
        seen.add(r.line.feel);
    }
    assert.deepEqual([...seen].sort(), ["不悦", "哀伤", "平静"].sort());
});

test("angry or down, a greeting is one of the mood's own; without such lines, the ordinary row leans", () => {
    const angry = ctx({ mood: { tone: "cold", strength: 2 } });
    const row = rowFor(needFor({ kind: "greet" }, 9), angry, FEEL_TABLE, false, LINES);
    assert.equal(row.key, "mood.生气");
    const rand = seeded(3);
    for (let i = 0; i < 50; i++) {
        const r = pick(LINES, needFor({ kind: "greet" }, 9), angry, fresh(), rand);
        assert.ok(r);
        if ("line" in r) assert.equal(r.line.mood, "生气");
    }
    // you are back and she is angry: no line of that mood for it, so the back row, never teasing
    assert.equal(rowFor(needFor({ kind: "back", awayMs: 3600_000 }), angry, FEEL_TABLE, false, LINES).key, "back");
    for (let i = 0; i < 50; i++) {
        const r = pick(LINES, needFor({ kind: "back", awayMs: 3600_000 }), angry, fresh(), rand);
        if (r && "line" in r) assert.notEqual(r.line.feel, "调侃");
    }
});

test("busy in her room: her lines for what she is doing; in focus time the general ones", () => {
    const busy = ctx({ place: "study", busy: true });
    const reading: Need = { ...poke("face"), activity: "read" };
    const row = rowFor(reading, busy);
    assert.equal(row.key, "mood.忙");
    const own = lines(candidates(LINES, reading, busy, row.lines));
    assert.ok(own.length >= 4 && own.every((l) => l.activity === "read"), own.map((l) => l.text).join(" / "));
    // brushing her teeth has lines; dozing does not: then the general busy lines (study's and her own)
    const general = lines(candidates(LINES, { ...poke("any"), activity: "chin" }, busy, "忙"));
    assert.ok(general.length >= 6 && general.every((l) => !l.activity && l.mood === "忙"));
    // focus time (no activity sent): 「专心一点」 and the like, never a line about her book
    const focus = lines(candidates(LINES, poke("any"), busy, "忙"));
    assert.ok(focus.some((l) => l.text === "……专心一点。") && focus.every((l) => !l.activity));
    // not busy: the ordinary touch lines, none of the busy ones
    const calm = lines(candidates(LINES, { ...poke("head"), activity: "read" }, ctx({ place: "study" }), "any"));
    assert.ok(calm.length > 20 && calm.every((l) => l.mood === "any"));
});

test("pointing out the town: day lines by day; after dark the night's own where there are some", () => {
    const sight = (name: string, dark: boolean) => lines(candidates(LINES, needFor({ kind: "sight", name, dark }), ctx({ place: "study" }), "any"));
    assert.ok(sight("灯塔", false).length >= 2 && sight("灯塔", false).every((l) => !l.dark && l.zone === "灯塔"));
    assert.ok(sight("灯塔", true).length >= 2 && sight("灯塔", true).every((l) => l.dark));
    // the church has no night lines: its day ones, after dark too
    assert.ok(sight("教堂", true).length >= 2 && sight("教堂", true).every((l) => !l.dark));
    // only on the terrace
    assert.equal(lines(candidates(LINES, needFor({ kind: "sight", name: "灯塔", dark: false }), ctx(), "any")).length, 0);
});

test("lines the app starts are for the desktop; in bed, woken and in the shower, the room's", () => {
    for (const kind of ["sit", "snooze", "tonight_off", "game", "mumble"] as const) {
        assert.ok(lines(candidates(LINES, needFor({ kind }, 15), ctx(), "any")).length >= 8, kind);
    }
    for (const kind of ["bed_poke", "woken"] as const) {
        assert.ok(lines(candidates(LINES, needFor({ kind }), ctx({ place: "study" }), "any")).length >= 6, kind);
    }
    // late at night her mumbling leans sad
    assert.ok(rowFor(needFor({ kind: "mumble" }, 23), ctx()).weights["哀伤"]! > FEEL_TABLE["mumble"]!["哀伤"]!);
    assert.equal(rowFor(needFor({ kind: "arrive", zone: "shower" }), ctx({ place: "study" })).key, "arrive.shower");
});

test("her own game, by name or bundle", () => {
    assert.ok(isHerGame({ name: "Wuthering Waves", bundleId: null }));
    assert.ok(isHerGame({ name: "鸣潮", bundleId: null }));
    assert.ok(isHerGame({ name: "Client", bundleId: "com.kurogame.wutheringwaves.global" }));
    assert.ok(!isHerGame({ name: "Safari", bundleId: "com.apple.Safari" }));
    assert.ok(!isHerGame({}));
});

test("lip timing from a recording: characters spread over the parts with sound, punctuation silent", () => {
    const rate = 32000;
    // 0.3 s quiet, 0.6 s sound, 0.4 s pause, 0.6 s sound, 0.2 s quiet
    const parts: [number, boolean][] = [[0.3, false], [0.6, true], [0.4, false], [0.6, true], [0.2, false]];
    const total = parts.reduce((a, [s]) => a + s, 0);
    const samples = new Float32Array(Math.round(total * rate));
    let k = 0;
    for (const [s, loud] of parts) for (let i = 0; i < Math.round(s * rate); i++, k++) samples[k] = loud ? 0.3 * Math.sin(i / 7) : 0;
    const units = presetUnits("……别碰。乐谱。", "--EE-eu-", samples, rate);
    assert.equal(units.length, 4);
    assert.deepEqual(units.map((u) => u.text), ["别", "碰", "乐", "谱"]);
    assert.equal(units[0]!.index, 2);
    assert.equal(units[0]!.viseme, "e");
    assert.equal(units[0]!.closeFirst, true);
    assert.equal(units[2]!.closeFirst, false);
    assert.ok(Math.abs(units[0]!.start - 0.3) < 0.05, `starts with the sound (${units[0]!.start})`);
    assert.ok(units[1]!.end <= 0.92, "the first word ends before the pause");
    assert.ok(Math.abs(units[2]!.start - 1.3) < 0.06, `the second part starts after the pause (${units[2]!.start})`);
    // silence only: spread over the whole clip rather than nothing
    const quiet = presetUnits("嗯。", "n-", new Float32Array(rate), rate);
    assert.equal(quiet.length, 1);
    // English: one unit per word, its share of the sound going by its syllables; apostrophes stay in the word
    const en = presetUnits("Don't touch. My hair.", "ooooo-aaaaa--Aa-eeee-", samples, rate);
    assert.deepEqual(en.map((u) => [u.text, u.index, u.endIndex, u.viseme, u.closeFirst]), [
        ["Don't", 0, 5, "o", false],
        ["touch", 6, 11, "a", false],
        ["My", 13, 15, "a", true],
        ["hair", 16, 20, "e", false]
    ]);
    assert.ok(Math.abs(en[0]!.start - 0.3) < 0.05 && en[1]!.end <= 0.92, "the first two words fill the first part");
    assert.ok(Math.abs(en[2]!.start - 1.3) < 0.06, `after the pause (${en[2]!.start})`);
    const two = presetUnits("My music.", "Aa-Uuuuu-", new Float32Array(rate).map((_v, i) => 0.3 * Math.sin(i / 7)), rate);
    assert.ok(two[1]!.end - two[1]!.start > 1.5 * (two[0]!.end - two[0]!.start), "a two-syllable word gets more time than one");
});

// ---------- where a click lands ----------

const I: [V3, V3, V3] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1]
];
/** A standing figure, front toward -z, about 1.6 units tall: head at the top, thighs below the hips */
function figure(): BodyNow {
    const shell = (kind: ShellNow["kind"], center: V3, radii: V3, t?: number): ShellNow => ({ kind, center, radii, axes: I, ...(t !== undefined ? { t } : {}) });
    return {
        shells: [
            shell("head", [0, 1.5, 0], [0.1, 0.13, 0.1]),
            shell("chest", [0, 1.25, 0], [0.16, 0.14, 0.12]),
            shell("waist", [0, 1.05, 0], [0.13, 0.09, 0.1]),
            shell("hip", [0, 0.9, 0], [0.16, 0.12, 0.11]),
            shell("thigh", [0.08, 0.75, 0], [0.07, 0.1, 0.07], 0.18),
            shell("thigh", [-0.08, 0.75, 0], [0.07, 0.1, 0.07], 0.18),
            shell("thigh", [0.09, 0.6, 0], [0.06, 0.1, 0.06], 0.44)
        ],
        limbs: [
            { kind: "upperArm", a: [0.17, 1.33, 0], b: [0.22, 1.08, 0], r: 0.04 },
            { kind: "foreArm", a: [0.22, 1.08, 0], b: [0.25, 0.86, 0], r: 0.035 },
            { kind: "hand", a: [0.25, 0.86, 0], b: [0.26, 0.76, 0], r: 0.035 },
            { kind: "shin", a: [0.09, 0.45, 0], b: [0.09, 0.08, 0], r: 0.045 }
        ],
        pelvis: [0, 0.85, 0],
        right: [1, 0, 0]
    };
}
const fromFront = (x: number, y: number) => touchZone(figure(), [x, y, -5], [0, 0, 1]);

test("rays meet ellipsoids and segments where they should", () => {
    const s: ShellNow = { kind: "head", center: [0, 0, 0], radii: [1, 2, 1], axes: I };
    assert.equal(rayShell(s, [0, 0, -5], [0, 0, 1]), 4);
    assert.equal(rayShell(s, [0, 2.5, -5], [0, 0, 1]), null);
    assert.equal(rayShell(s, [0, 0, 0], [0, 0, 1]), 0);
    const c = rayToSegment([0, 0, -5], [0, 0, 1], [1, -1, 0], [1, 1, 0]);
    assert.ok(Math.abs(c.gap - 1) < 1e-9 && Math.abs(c.u - 0.5) < 1e-9 && Math.abs(c.t - 5) < 1e-9);
});

test("touch zones on a standing figure, from the front", () => {
    assert.equal(fromFront(0, 1.6), "head", "top of the head");
    assert.equal(fromFront(0, 1.46), "face", "her face");
    assert.equal(fromFront(0, 1.68), "headpiece", "above her head: a hat or ornament");
    assert.equal(fromFront(0, 1.22), "sensitive", "her chest");
    assert.equal(fromFront(0.14, 1.36), "shoulder", "the top of her shoulder");
    assert.equal(fromFront(0, 1.05), "waist", "her waist");
    assert.equal(fromFront(0, 0.84), "sensitive", "below the waistline");
    assert.equal(fromFront(0.03, 0.74), "sensitive", "the inside of the top of the thigh");
    assert.equal(fromFront(0.13, 0.6), "leg", "the outside of the thigh");
    assert.equal(fromFront(0.09, 0.3), "leg", "her shin");
    assert.equal(fromFront(0.24, 0.95), "hand", "her forearm");
    assert.equal(fromFront(0.255, 0.8), "hand", "her hand");
    assert.equal(fromFront(-0.25, 0.55), "hem", "a skirt's flare beside her legs");
    // from behind: her back is a pat on the shoulder, her backside not to be touched
    assert.equal(touchZone(figure(), [0, 1.22, 5], [0, 0, -1]), "shoulder");
    assert.equal(touchZone(figure(), [0, 0.86, 5], [0, 0, -1]), "sensitive");
    assert.equal(touchZone({ shells: [], limbs: [], pelvis: [0, 0, 0], right: [1, 0, 0] }, [0, 0, -5], [0, 0, 1]), "any");
});

test("her terrace at sunset: its own lines when the sun goes down with you there, at golden hour, after it set", () => {
    const SUNSET = readBatch("lines-sunset.json");
    const all = shippedLines([STEP1, STEP2, SUNSET]);
    const ids = new Set(all.map((l) => l.id));
    assert.equal(ids.size, all.length, "no id shared with the earlier batches");
    const grouped = new Set(PRESET_GROUPS.flatMap((g) => g.cats));
    for (const l of SUNSET) {
        assert.match(l.audio, /^[0-9a-f]{12}$/);
        assert.equal(Array.from(l.mouth).length, Array.from(l.text).length, l.id);
        assert.ok(grouped.has(l.cat), l.cat);
        assert.equal(l.place, "study");
        // the lesson of the earlier batches: no very short lines, none that start with 「……」
        assert.ok(Array.from(l.text).length > 4 && !l.text.startsWith("……"), l.id);
    }
    assert.ok(FEEL_TABLE["sunset"]);
    const study = ctx({ place: "study" });
    const rand = seeded(5);
    for (const zone of ["first", "again", "plain"] as const) {
        for (let i = 0; i < 20; i++) {
            const r = pick(all, needFor({ kind: "sunset", zone }), study, fresh(), rand);
            assert.ok(r && "line" in r && r.line.cat === "sunset" && r.line.zone === zone, `${zone}: ${JSON.stringify(r)}`);
        }
    }
    for (const [kind, zone] of [
        ["arrive", "deck_golden"],
        ["arrive", "deck_late"],
        ["leave", "deck_golden"]
    ] as const) {
        const r = pick(all, needFor({ kind, zone } as Parameters<typeof needFor>[0]), study, fresh(), rand);
        assert.ok(r && "line" in r && r.line.cat === kind && r.line.zone === zone, `${kind} ${zone}: ${JSON.stringify(r)}`);
    }
});

test("a zone with no lines of its own falls back: the terrace at sunset to the terrace, a sunset to a plain word", () => {
    // as without the sunset batch (or in a language it was not written in)
    const study = ctx({ place: "study" });
    const r = pick(LINES, needFor({ kind: "arrive", zone: "deck_golden" }), study, fresh(), seeded(3));
    assert.ok(r && "line" in r && r.line.cat === "arrive" && r.line.zone === "deck", JSON.stringify(r));
    const l = pick(LINES, needFor({ kind: "leave", zone: "deck_golden" }), study, fresh(), seeded(3));
    assert.ok(l && "line" in l && l.line.cat === "leave" && l.line.zone === "deck", JSON.stringify(l));
    const plainOnly = readBatch("lines-sunset.json").filter((x) => x.zone === "plain");
    const s = pick(plainOnly, needFor({ kind: "sunset", zone: "first" }), study, fresh(), seeded(3));
    assert.ok(s && "line" in s && s.line.zone === "plain", JSON.stringify(s));
    // nothing written for it at all: nothing to say
    assert.equal(pick(LINES, needFor({ kind: "sunset", zone: "first" }), study, fresh(), seeded(3)), null);
});

test("her choosing where she is: the lines for going, yes and no, and which of them she picks", () => {
    const batch = readBatch("lines-whereabouts.json");
    const en = readBatch("lines-whereabouts-en.json");
    assert.ok(batch.length >= 70 && en.length === batch.length);
    const ids = new Set(batch.map((l) => l.id));
    for (const l of batch) {
        assert.ok(["going", "invite_yes", "invite_no"].includes(l.cat), l.id);
        assert.ok(l.place === "study" || l.place === "home", l.id);
        assert.equal(Array.from(l.mouth).length, Array.from(l.text).length, l.id);
        // words the voice model reads wrong (README-g2p.md)
        assert.doesNotMatch(l.text, /(?<!日)落了|待会|待着|闷|冲澡|我得|不了，/, l.id);
    }
    for (const l of en) assert.ok(ids.has(l.id.replace(/^en\./, "")) && l.lang === "en", l.id);
    const all = shippedLines([batch]);
    const study = ctx({ place: "study" });
    const texts = (need: Need, c: PickContext = study): string[] => candidates(all, need, c, "any").map((x) => x.line.text);
    // why she goes, when there are lines for it; else where she goes
    assert.ok(texts(needFor({ kind: "going", zone: "sunset", to: "deck" }, 18)).every((t) => /日落|下山|变色/.test(t)));
    assert.deepEqual(texts(needFor({ kind: "going", zone: "free", to: "free" }, 12)), []);
    const free = needFor({ kind: "going", zone: "free", to: "deck" }, 12);
    assert.equal(free.fallback, "deck");
    const picked = pick(all, free, study, fresh(), seeded(3));
    assert.ok(picked && "line" in picked && picked.line.zone === "deck", JSON.stringify(picked));
    // the room she walks round has its own few
    assert.ok(texts(needFor({ kind: "going", zone: "evening", to: "study" }, 20), ctx({ place: "home" })).length >= 2);
    // yes: to that room, here, or after the shower; no: by why not
    assert.ok(texts(needFor({ kind: "invite_yes", zone: "here" }, 12)).some((t) => t.includes("这儿")));
    assert.ok(!texts(needFor({ kind: "invite_yes", zone: "here" }, 12)).some((t) => /走吧|去书房|去观景台/.test(t)));
    assert.ok(texts(needFor({ kind: "invite_yes", zone: "shower" }, 21)).some((t) => t.includes("洗完")));
    assert.ok(texts(needFor({ kind: "invite_no", zone: "busy" }, 15)).some((t) => t.includes("做完")));
    assert.ok(texts(needFor({ kind: "invite_no", zone: "asleep" }, 2)).length >= 2);
});

test("sitting on a window's edge: the lines for sitting down, another way of sitting, the window flung or carried, put back", async () => {
    const { createHash } = await import("node:crypto");
    const batch = readBatch("lines-perch.json");
    const en = readBatch("lines-perch-en.json");
    assert.ok(batch.length >= 35 && en.length === batch.length);
    const earlier = new Set(shippedLines([STEP1, STEP2]).map((l) => l.id));
    const grouped = new Set(PRESET_GROUPS.flatMap((g) => g.cats));
    assert.ok(grouped.has("perch"), "the settings page lists them");
    batch.forEach((l, i) => {
        assert.ok(!earlier.has(l.id), l.id);
        assert.equal(l.cat, "perch", l.id);
        assert.ok((PERCH_ZONES as readonly string[]).includes(l.zone), l.id);
        assert.equal(l.place, "pet", l.id);
        assert.equal(l.mood, "any", l.id);
        assert.match(l.id, new RegExp(`^perch\\.${l.zone}\\.\\d{3}$`));
        assert.equal(l.audio, createHash("sha1").update(`${l.emotion}\0${l.text}`).digest("hex").slice(0, 12), l.id);
        assert.equal(Array.from(l.mouth).length, Array.from(l.text).length, l.id);
        assert.match(l.mouth, /^[aiueonAIUEON-]+$/);
        // the lesson of the earlier batches: no very short lines, none that start with 「……」
        assert.ok(Array.from(l.text).length > 4 && !l.text.startsWith("……"), l.id);
        // the English one: the same line, in English
        const e = en[i]!;
        assert.equal(e.id, `en.${l.id}`);
        assert.equal(e.lang, "en", e.id);
        for (const k of ["cat", "zone", "stage", "mood", "feel", "emotion", "place", "edge", "window", "up"] as const) assert.deepEqual(e[k], l[k], `${e.id} ${k}`);
        assert.doesNotMatch(e.text, /[\u3400-\u9fff]/, e.id);
        assert.equal(e.audio, createHash("sha1").update(`${e.emotion}\0${e.text}`).digest("hex").slice(0, 12), e.id);
        assert.equal(Array.from(e.mouth).length, Array.from(e.text).length, e.id);
    });
    const all = shippedLines([STEP1, STEP2, batch]);
    for (const zone of PERCH_ZONES) {
        const need = needFor({ kind: "perch", zone });
        assert.deepEqual(need, { cat: "perch", zone, touch: false });
        // its own row of the table, with no share of saying nothing (whether she speaks is decided before: shared/perchTalk.ts)
        const row = rowFor(need, ctx(), FEEL_TABLE, false, all);
        assert.equal(row.key, `perch.${zone}`);
        assert.ok(FEEL_TABLE[row.key] && FEEL_TABLE[row.key]!["不出声"] === undefined, row.key);
        // only that zone's lines, and at least five of them once you know each other
        const pool = candidates(all, need, ctx(), "any").map((c) => c.line);
        assert.ok(pool.length >= 5 && pool.every((l) => l.cat === "perch" && l.zone === zone), `${zone}: ${pool.length}`);
        // every feeling of the row has a line (so the shares are what she shows)
        for (const feel of Object.keys(FEEL_TABLE[row.key]!)) assert.ok(pool.some((l) => l.feel === feel), `${zone} has no ${feel} line`);
        // strangers: the teasing ones are for later
        const strange = candidates(all, need, ctx({ stage: "初识" }), "any").map((c) => c.line);
        assert.ok(strange.length >= 4 && strange.every((l) => l.feel !== "调侃"), zone);
        // a line always comes of it
        const rand = seeded(zone.length + 3);
        const memory = fresh();
        const said = new Set<string>();
        for (let i = 0; i < 40; i++) {
            const got = pick(all, need, ctx(), memory, rand);
            assert.ok(got && "line" in got, `${zone}: ${JSON.stringify(got)}`);
            said.add(got.line.id);
            notePlayed(memory, got.line);
        }
        assert.equal(said.size, pool.length, `${zone}: every line comes up`);
    }
    // all of her on top of the window, not on its edge: what is said of the edge, or of holding on to it, is not said
    // there; the rest is, and each row still has a line for every feeling, strangers too
    assert.deepEqual(batch.filter((l) => l.edge).map((l) => l.id), ["perch.sit.002", "perch.sit.005", "perch.fling.003"]);
    for (const zone of PERCH_ZONES) {
        const need = needFor({ kind: "perch", zone, top: true });
        assert.deepEqual(need, { cat: "perch", zone, top: true, touch: false });
        const pool = candidates(all, need, ctx(), "any").map((c) => c.line);
        const onEdge = candidates(all, needFor({ kind: "perch", zone }), ctx(), "any").map((c) => c.line);
        assert.deepEqual(pool.map((l) => l.id), onEdge.filter((l) => !l.edge).map((l) => l.id), zone);
        for (const feel of Object.keys(FEEL_TABLE[`perch.${zone}`]!)) assert.ok(pool.some((l) => l.feel === feel), `${zone}, on top, has no ${feel} line`);
        assert.ok(candidates(all, need, ctx({ stage: "初识" }), "any").length >= 4, zone);
        const rand = seeded(zone.length + 7);
        for (let i = 0; i < 40; i++) {
            const got = pick(all, need, ctx(), fresh(), rand);
            assert.ok(got && "line" in got && !got.line.edge, `${zone}: ${JSON.stringify(got)}`);
        }
    }
    // flung, she is startled or cross (or, friends, makes light of it): never a calm word or a smile
    assert.ok(batch.filter((l) => l.zone === "fling").every((l) => ["惊讶", "不悦", "调侃"].includes(l.feel)));
    // angry, no teasing here either (the ordinary rows lean with her mood)
    const cross = rowFor(needFor({ kind: "perch", zone: "ride" }), ctx({ mood: { tone: "cold", strength: 2 } }), FEEL_TABLE, false, all);
    assert.equal(cross.key, "perch.ride");
    assert.equal(cross.weights["调侃"], 0);
    // the two first-batch lines about standing on a window fit sitting on it as well
    const onWindow = STEP1.filter((l) => l.cat === "drag" && l.zone === "on_window").map((l) => l.text);
    assert.ok(onWindow.length >= 3 && !onWindow.some((t) => t.includes("站")), onWindow.join(" / "));
});

test("sitting at the bottom of the screen, where she stands: nothing said of a window, nor of looking down from up there", () => {
    const perch = readBatch("lines-perch.json");
    const perchEn = readBatch("lines-perch-en.json");
    // the line about seeing you from up there, and its English twin, carry the flag
    assert.deepEqual(perch.filter((l) => l.up).map((l) => l.id), ["perch.sit.004"]);
    assert.deepEqual(perchEn.filter((l) => l.up).map((l) => l.id), ["en.perch.sit.004"]);
    const all = shippedLines([STEP1, STEP2, perch]);
    // nothing moves under her there and nobody puts her back on it: she sits down and sits some other way
    for (const zone of ["sit", "shift"] as const) {
        const need = needFor({ kind: "perch", zone, ground: true });
        assert.deepEqual(need, { cat: "perch", zone, ground: true, touch: false });
        const plain = candidates(all, needFor({ kind: "perch", zone }), ctx(), "any").map((c) => c.line);
        const pool = candidates(all, need, ctx(), "any").map((c) => c.line);
        assert.deepEqual(pool.map((l) => l.id), plain.filter((l) => !l.window && !l.up).map((l) => l.id), zone);
        // on the floor there, all of her above the line: not the edge's either
        const floor = candidates(all, needFor({ kind: "perch", zone, top: true, ground: true }), ctx(), "any").map((c) => c.line);
        assert.deepEqual(floor.map((l) => l.id), plain.filter((l) => !l.window && !l.up && !l.edge).map((l) => l.id), zone);
        // something to say there, strangers too
        assert.ok(candidates(all, needFor({ kind: "perch", zone, top: true, ground: true }), ctx({ stage: "初识" }), "any").length >= 2, zone);
        const rand = seeded(zone.length + 13);
        for (let i = 0; i < 40; i++) {
            const got = pick(all, need, ctx(), fresh(), rand);
            assert.ok(got && "line" in got && !got.line.window && !got.line.up, `${zone}: ${JSON.stringify(got)}`);
        }
    }
});

test("her own platform on the desktop: what she says there, put on it, or when it goes away, is not about a window", () => {
    const perch = readBatch("lines-perch.json");
    const perchEn = readBatch("lines-perch-en.json");
    // the lines that only fit another app's window, and their English twins, carry the flag
    const windowOnly = (lines: readonly PresetLine[]) => lines.filter((l) => l.window).map((l) => l.id);
    assert.deepEqual(windowOnly(perch), ["perch.sit.006", "perch.sit.007", "perch.fling.004", "perch.ride.002", "perch.ride.005"]);
    assert.deepEqual(windowOnly(STEP1), ["drag.on_window.002", "drag.on_window.003", "drag.window_gone.002", "drag.window_gone.003"]);
    assert.deepEqual(windowOnly(perchEn), windowOnly(perch).map((id) => `en.${id}`));
    assert.deepEqual(windowOnly(STEP1_EN), windowOnly(STEP1).map((id) => `en.${id}`));
    // and every line that speaks of a window (窗) has it, the window's edge (窗沿) aside: her platform has an edge too
    for (const l of [...perch, ...STEP1]) if (/窗(?!沿)/.test(l.text) && (l.cat === "perch" || l.zone === "on_window" || l.zone === "window_gone")) assert.ok(l.window, l.id);
    const all = shippedLines([STEP1, STEP2, perch]);
    for (const zone of PERCH_ZONES) {
        const need = needFor({ kind: "perch", zone, own: true });
        assert.deepEqual(need, { cat: "perch", zone, own: true, touch: false });
        const plain = candidates(all, needFor({ kind: "perch", zone }), ctx(), "any").map((c) => c.line);
        const pool = candidates(all, need, ctx(), "any").map((c) => c.line);
        assert.deepEqual(pool.map((l) => l.id), plain.filter((l) => !l.window).map((l) => l.id), zone);
        // all of her on top of it too: neither the edge's lines nor the window's
        const top = candidates(all, needFor({ kind: "perch", zone, top: true, own: true }), ctx(), "any").map((c) => c.line);
        assert.deepEqual(top.map((l) => l.id), plain.filter((l) => !l.window && !l.edge).map((l) => l.id), zone);
        // something to say there, strangers too
        assert.ok(candidates(all, needFor({ kind: "perch", zone, top: true, own: true }), ctx({ stage: "初识" }), "any").length >= 3, zone);
        const rand = seeded(zone.length + 11);
        for (let i = 0; i < 40; i++) {
            const got = pick(all, need, ctx(), fresh(), rand);
            assert.ok(got && "line" in got && !got.line.window, `${zone}: ${JSON.stringify(got)}`);
        }
    }
    // put on it, or it went away under her
    for (const zone of ["on_window", "window_gone"] as const) {
        const need = needFor({ kind: "drag", zone, own: true });
        assert.deepEqual(need, { cat: "drag", zone, own: true, touch: false });
        const pool = candidates(all, need, ctx(), "any").map((c) => c.line);
        const plain = candidates(all, needFor({ kind: "drag", zone }), ctx(), "any").map((c) => c.line);
        assert.deepEqual(pool.map((l) => l.id), plain.filter((l) => !l.window).map((l) => l.id), zone);
        assert.ok(pool.filter((l) => l.zone === zone).length >= 2, zone);
    }
    // anything else she is put down on or falls from: as before
    assert.deepEqual(needFor({ kind: "drag", zone: "on_window" }), { cat: "drag", zone: "on_window", touch: false });
});

test("on her lycoris wand: lines of its own for calling it up, sitting on it, her happy way, carried or flung on it, sending it away, coming down; more as you get close", async () => {
    const { createHash } = await import("node:crypto");
    const batch = readBatch("lines-wand.json");
    const en = readBatch("lines-wand-en.json");
    const perch = readBatch("lines-perch.json");
    assert.ok(batch.length >= 70 && en.length === batch.length);
    const earlier = new Set(shippedLines([STEP1, STEP2, perch]).map((l) => l.id));
    // (nobody puts her back on it: carried, she goes with it)
    const zones = [...PERCH_ZONES.filter((z) => z !== "back"), ...WAND_ZONES];
    batch.forEach((l, i) => {
        assert.ok(!earlier.has(l.id), l.id);
        assert.equal(l.cat, "perch", l.id);
        assert.equal(l.wand, true, l.id);
        assert.ok((zones as string[]).includes(l.zone), l.id);
        assert.equal(l.place, "pet", l.id);
        assert.equal(l.mood, "any", l.id);
        assert.ok(!l.edge && !l.window && !l.up, l.id);
        assert.match(l.id, new RegExp(`^perch\\.${l.zone}\\.\\d{3}$`));
        assert.equal(l.audio, createHash("sha1").update(`${l.emotion}\0${l.text}`).digest("hex").slice(0, 12), l.id);
        assert.equal(Array.from(l.mouth).length, Array.from(l.text).length, l.id);
        assert.ok(Array.from(l.text).length > 4 && !l.text.startsWith("……"), l.id);
        // (none of the characters her voice reads wrong in a line like these: 转, 曲, 调, 落, 长, 重, 当)
        assert.doesNotMatch(l.text, /[转曲调落长重当]/, l.id);
        const e = en[i]!;
        assert.equal(e.id, `en.${l.id}`);
        assert.equal(e.lang, "en", e.id);
        for (const k of ["cat", "zone", "stage", "mood", "feel", "emotion", "place", "wand"] as const) assert.deepEqual(e[k], l[k], `${e.id} ${k}`);
        assert.doesNotMatch(e.text, /[\u3400-\u9fff]/, e.id);
        assert.doesNotMatch(e.text, /\b(I'm|don't|can't|won't|it's|you're)\b/i, `${e.id}: no contractions`);
        assert.equal(e.audio, createHash("sha1").update(`${e.emotion}\0${e.text}`).digest("hex").slice(0, 12), e.id);
        assert.equal(Array.from(e.mouth).length, Array.from(e.text).length, e.id);
    });
    const all = shippedLines([STEP1, STEP2, perch, batch]);
    for (const zone of zones) {
        const need = needFor({ kind: "perch", zone, own: true, wand: true });
        assert.deepEqual(need, { cat: "perch", zone, own: true, wand: true, touch: false });
        // its own row: for what also happens on a window, the wand's (warmer, and a little flirting once you are close)
        const row = rowFor(need, ctx(), FEEL_TABLE, false, all);
        assert.equal(row.key, (PERCH_ZONES as readonly string[]).includes(zone) ? `perch.wand.${zone}` : `perch.${zone}`);
        assert.ok(FEEL_TABLE[row.key] && FEEL_TABLE[row.key]!["不出声"] === undefined, row.key);
        // on it, only its own lines: four for anyone, six once you know each other, more once you are close
        const at = (stage: RelStage) => candidates(all, need, ctx({ stage }), "any").map((c) => c.line);
        const strange = at("初识");
        const known = at("熟悉");
        const close = at("亲近");
        for (const pool of [strange, known, close]) assert.ok(pool.every((l) => l.wand && l.zone === zone), zone);
        assert.ok(strange.length === 4 && strange.every((l) => l.stage === "any"), `${zone}: ${strange.map((l) => l.id).join(" ")}`);
        assert.ok(known.length === 6 && known.every((l) => l.stage !== "亲近"), `${zone}: ${known.map((l) => l.id).join(" ")}`);
        assert.ok(close.length >= 8, `${zone}: ${close.length}`);
        assert.deepEqual(at("很亲近").map((l) => l.id), close.map((l) => l.id));
        // the teasing is for later, and the flirting for when you are close
        assert.ok(!strange.some((l) => l.feel === "调侃" || l.feel === "暧昧") && !known.some((l) => l.feel === "暧昧"), zone);
        assert.ok(close.some((l) => l.feel === "暧昧"), `${zone}: no flirting line`);
        // each with a feeling of its row, so each comes up
        for (const l of close) assert.ok((FEEL_TABLE[row.key]![l.feel] ?? 0) > 0, `${l.id}: ${l.feel} is not in ${row.key}`);
        const rand = seeded(zone.length + 17);
        const memory = fresh();
        const said = new Set<string>();
        for (let i = 0; i < 80; i++) {
            const got = pick(all, need, ctx({ stage: "亲近" }), memory, rand);
            assert.ok(got && "line" in got && got.line.wand, `${zone}: ${JSON.stringify(got)}`);
            said.add(got.line.id);
            notePlayed(memory, got.line);
        }
        assert.equal(said.size, close.length, `${zone}: every line comes up`);
        // cross with you, no teasing, no flirting and no smiles (her happy way is for when she is happy: never cross then)
        if (zone !== "charm") {
            for (let i = 0; i < 20; i++) {
                const got = pick(all, need, ctx({ stage: "亲近", mood: { tone: "cold", strength: 2 } }), fresh(), rand);
                assert.ok(got && "line" in got && !["调侃", "暧昧", "微笑", "轻笑", "害羞"].includes(got.line.feel), `${zone}, cross: ${JSON.stringify(got)}`);
            }
        }
        // a little down, no flirting either
        assert.equal(rowFor(need, ctx({ stage: "亲近", mood: { tone: "low", strength: 1 } }), FEEL_TABLE, false, all).weights["暧昧"], 0, zone);
    }
    // on a window, the window's rows as before
    for (const zone of PERCH_ZONES) assert.equal(rowFor(needFor({ kind: "perch", zone, own: true }), ctx(), FEEL_TABLE, false, all).key, `perch.${zone}`);
    // anywhere else, never one of them: on a window (on its edge or on top), her glass platform, the bottom of the screen
    for (const zone of PERCH_ZONES) {
        for (const where of [{}, { top: true }, { own: true }, { own: true, top: true }, { ground: true }]) {
            const pool = candidates(all, needFor({ kind: "perch", zone, ...where }), ctx(), "any").map((c) => c.line);
            assert.ok(pool.length && !pool.some((l) => l.wand), `${zone} ${JSON.stringify(where)}`);
        }
    }
    // on it, where it has no line of its own, her platform's: the edge's lines no more («这里的边沿，刚好能坐»)
    const back = (wand: boolean) => candidates(all, needFor({ kind: "perch", zone: "back", own: true, ...(wand ? { wand } : {}) }), ctx(), "any").map((c) => c.line.id);
    assert.deepEqual(back(true), back(false));
    assert.ok(!candidates(all, needFor({ kind: "perch", zone: "sit", own: true, wand: true }), ctx(), "any").some((c) => c.line.edge));
    // flung on it, she is startled or cross (or, friends, makes light of it, or, close, flirts); her happy way is a happy word
    assert.ok(batch.filter((l) => l.zone === "fling").every((l) => ["惊讶", "不悦", "调侃", "暧昧"].includes(l.feel)));
    assert.ok(batch.filter((l) => l.zone === "charm").every((l) => ["微笑", "害羞", "轻笑", "调侃", "暧昧"].includes(l.feel)));
    // the flirting ones are for when you are close, as the first batch's
    assert.ok(batch.filter((l) => l.feel === "暧昧").every((l) => l.stage === "亲近"));
    // the settings page counts them with the other lines about sitting there
    assert.ok(PRESET_GROUPS.some((g) => g.cats.includes("perch")));
});
