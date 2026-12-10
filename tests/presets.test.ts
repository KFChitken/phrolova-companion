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
    RECENT,
    rowFor,
    SENSITIVE_WINDOW_MS,
    showZone,
    stageAllows,
    tallyText,
    TouchTracker
} from "../src/shared/presets.ts";
import { type BodyNow, rayShell, rayToSegment, type ShellNow, touchZone, type V3 } from "../src/shared/touchZone.ts";

const catalog = JSON.parse(readFileSync(new URL("../src/main/presets/lines-step1.json", import.meta.url), "utf8")) as { lines: PresetLine[] };
const LINES = catalog.lines;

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
    assert.ok(LINES.length >= 400);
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
    assert.deepEqual(normalizePresets({ enabled: false, generate: "idle", followUps: false }), { enabled: false, generate: "idle", followUps: false, followUpsPerDay: 3 });
    assert.equal(normalizePresets({ generate: "always" }).generate, "ask");
    // words of her own a day: 1 to 20, whole numbers
    assert.equal(normalizePresets({ followUpsPerDay: 7 }).followUpsPerDay, 7);
    assert.equal(normalizePresets({ followUpsPerDay: 0 }).followUpsPerDay, 1);
    assert.equal(normalizePresets({ followUpsPerDay: 99 }).followUpsPerDay, 20);
    assert.equal(normalizePresets({ followUpsPerDay: 2.6 }).followUpsPerDay, 3);
    assert.equal(normalizePresets({ followUpsPerDay: "5" }).followUpsPerDay, 3);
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
