import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { consolidate } from "../../src/main/chat/consolidate";
import { MemoryStore } from "../../src/main/chat/memory";
import { proactiveNote } from "../../src/main/chat/prompt";
import { FakeProvider } from "../../src/main/chat/provider";
import { type BrainDeps, FOLLOW_UPS_PER_DAY, PresetBrain, readManifest } from "../../src/main/presets/brain";
import { PRESET_LINES } from "../../src/main/presets/lines";
import { DEFAULT_PRESETS, type MoodNow, type PresetLine, type Reaction, type RelStage } from "../../src/shared/presets";

function seeded(seed: number): () => number {
    let s = seed;
    return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

interface World {
    brain: PresetBrain;
    dir: string;
    clock: { t: number };
    offended: number;
    events: string[];
    set: (o: Partial<{ stage: RelStage | null; mood: MoodNow | null; meeting: boolean; enabled: boolean; followUps: boolean; perDay: number; voiceOn: boolean }>) => void;
}

function world(lines: PresetLine[] = PRESET_LINES, files: (stem: string) => boolean = () => true, dir = mkdtempSync(join(tmpdir(), "phrolova-presets-"))): World {
    for (const l of lines) if (files(l.audio)) writeFileSync(join(dir, `${l.audio}.flac`), "fLaC");
    const clock = { t: Date.parse("2026-12-10T12:00:00Z") };
    const state = { stage: "熟悉" as RelStage | null, mood: null as MoodNow | null, meeting: false, enabled: true, followUps: true, perDay: 3, voiceOn: true };
    const w: World = {
        brain: null as unknown as PresetBrain,
        dir,
        clock,
        offended: 0,
        events: [],
        set: (o) => Object.assign(state, o)
    };
    const deps: BrainDeps = {
        dir,
        lines,
        settings: () => ({ ...DEFAULT_PRESETS, enabled: state.enabled, followUps: state.followUps, followUpsPerDay: state.perDay }),
        mood: () => state.mood,
        stage: () => state.stage,
        teasing: () => "gradual",
        mild: () => false,
        voiceOn: () => state.voiceOn,
        meeting: () => state.meeting,
        dayOf: (t) => new Date(t - 4 * 3600_000).toISOString().slice(0, 10),
        onOffended: () => w.offended++,
        logEvent: (text) => w.events.push(text),
        now: () => clock.t,
        rand: seeded(11)
    };
    w.brain = new PresetBrain(deps);
    return w;
}

const poke = (zone: Parameters<PresetBrain["react"]>[0]["what"] extends infer W ? (W extends { kind: "poke"; zone: infer Z } ? Z : never) : never) =>
    ({ place: "pet", what: { kind: "poke", zone } }) as const;

describe("her pre-made lines: the library", () => {
    it("reads a batch's manifest in any of its likely shapes", () => {
        const rec = { ok: false, attempts: 3, score: 0.5, heard: "初恋" };
        const stem = "0123456789ab";
        expect(readManifest({ [stem]: rec })[stem]?.ok).toBe(false);
        expect(readManifest({ clips: { [stem]: rec } })[stem]?.heard).toBe("初恋");
        expect(readManifest([{ audio: stem, ...rec }])[stem]?.score).toBe(0.5);
        expect(readManifest({ items: [{ stem, ok: true }] })[stem]?.ok).toBe(true);
        expect(readManifest({ "../x": rec, nope: 3 })).toEqual({});
    });

    it("plays what the automatic check missed (Breeze listened: fine), but not what you marked as said wrong", () => {
        const w = world();
        const line = PRESET_LINES.find((l) => l.cat === "hide")!;
        writeFileSync(join(w.dir, "manifest-step1.json"), JSON.stringify({ [line.audio]: { ok: false, heard: "日本語", score: 0 } }));
        w.brain.load();
        expect(w.brain.playable(line.audio)).toBe(true);
        expect(w.brain.toMake()).toEqual([]);
        // she says a hide line; you mark it as said wrong: it is made again, and not said at all until then
        let r: Reaction | null = null;
        for (let i = 0; i < 40 && !(r && r.kind === "line" && r.id === line.id); i++) r = w.brain.react({ place: "pet", what: { kind: "hide" } });
        expect(r && r.kind === "line" && r.id === line.id).toBe(true);
        expect(w.brain.markLastBad()?.id).toBe(line.id);
        expect(w.brain.playable(line.audio)).toBe(false);
        expect(w.brain.toMake().map((m) => m.stem)).toEqual([line.audio]);
        for (let i = 0; i < 60; i++) {
            w.clock.t += 60_000;
            const again = w.brain.react({ place: "pet", what: { kind: "hide" } });
            expect(again.kind === "line" && again.id === line.id).toBe(false);
        }
        w.brain.noteMade(line.audio, { ok: true, attempts: 1 }, 1000);
        expect(w.brain.playable(line.audio)).toBe(true);
        expect(w.brain.toMake()).toEqual([]);
        expect(JSON.parse(readFileSync(join(w.dir, "made.json"), "utf8"))[line.audio].rounds).toBe(1);
    });

    it("makes the missing recordings first, each once even when lines share one", () => {
        const missing = new Set(PRESET_LINES.filter((l) => l.cat === "outfit" && l.lang !== "en").map((l) => l.audio));
        const w = world(PRESET_LINES, (s) => !missing.has(s));
        const todo = w.brain.toMake();
        expect(new Set(todo.map((t) => t.stem))).toEqual(missing);
        expect(todo.length).toBe(missing.size);
        // a line whose recording is missing has no audio to play: said live, or shown
        const r = w.brain.react({ place: "pet", what: { kind: "outfit" } });
        if (r.kind === "line") expect(r.audio).toBeNull();
        const st = w.brain.status({ state: "off", why: "", left: todo.length, done: 0, current: null }, DEFAULT_PRESETS);
        expect(st.clips - st.ready).toBe(missing.size);
        expect(st.groups.find((g) => g.label === "换衣服")!.ready).toBe(0);
    });
});

describe("her pre-made lines: reacting", () => {
    it("the third touch where she said not to: she turns away, is put out, ignores touches meanwhile, and may add a word", () => {
        const w = world();
        w.set({ stage: "亲近" });
        const a = w.brain.react(poke("sensitive"));
        w.clock.t += 20_000;
        const b = w.brain.react(poke("sensitive"));
        w.clock.t += 20_000;
        const c = w.brain.react(poke("sensitive"));
        expect(a.kind).not.toBe("ignored");
        if (b.kind === "line") expect(["不悦", "惊讶"]).toContain(b.feel);
        expect(c.kind).toBe("line");
        if (c.kind !== "line") return;
        expect(c.feel).toBe("不悦");
        expect(c.turnAwayMs).toBeGreaterThanOrEqual(60_000);
        expect(c.followUp).toBe(true);
        expect(w.offended).toBe(1);
        expect(w.events.join()).toContain("第三次");
        w.clock.t += 10_000;
        expect(w.brain.react(poke("head")).kind).toBe("ignored");
        expect(w.brain.react({ place: "pet", what: { kind: "drag", zone: "lift" } }).kind).not.toBe("ignored");
        const cue = w.brain.followUp(c.id);
        expect(cue?.reason).toBe("touch");
        expect(cue && proactiveNote(cue)).toContain(c.text);
        // told once
        expect(w.brain.followUp(c.id)).toBeNull();
    });

    it.each([FOLLOW_UPS_PER_DAY, 1, 5])("a word of her own at most a few times a day (%i, as set)", (perDay) => {
        const w = world();
        w.set({ perDay });
        let given = 0;
        for (let round = 0; round < 10; round++) {
            for (let i = 0; i < 8; i++) {
                w.clock.t += 1000;
                const r = w.brain.react(poke("any"));
                if (r.kind === "line" && r.followUp && w.brain.followUp(r.id)) {
                    given++;
                    w.brain.noteFollowedUp();
                }
            }
            w.clock.t += 120_000; // her back turned for 30–45 s, then a fresh run
        }
        expect(given).toBe(perDay);
    });

    it("off: only a face; a meeting: text only; her voice off: text only", () => {
        const w = world();
        w.set({ enabled: false });
        for (let i = 0; i < 10; i++) {
            w.clock.t += 60_000;
            expect(w.brain.react({ place: "pet", what: { kind: "hide" } }).kind).toBe("silent");
        }
        w.set({ enabled: true, meeting: true });
        let r: Reaction;
        do {
            w.clock.t += 60_000;
            r = w.brain.react({ place: "pet", what: { kind: "hide" } });
        } while (r.kind !== "line");
        expect(r.sound).toBe(false);
        w.set({ meeting: false, voiceOn: false });
        do {
            w.clock.t += 60_000;
            r = w.brain.react({ place: "pet", what: { kind: "hide" } });
        } while (r.kind !== "line");
        expect(r.sound).toBe(false);
    });

    it("angry, she never teases or flirts, wherever you touch her", () => {
        const w = world();
        w.set({ stage: "很亲近", mood: { tone: "cold", strength: 2 } });
        for (let i = 0; i < 300; i++) {
            w.clock.t += 400_000;
            const zone = (["head", "face", "hand", "sensitive", "waist", "any"] as const)[i % 6]!;
            const r = w.brain.react(poke(zone));
            if (r.kind === "line") expect(["调侃", "暧昧"]).not.toContain(r.feel);
        }
    });

    it("tells the chat where she was touched and what she said, once, and today's count; the diary gets the days", () => {
        const w = world();
        let said: string | null = null;
        for (let i = 0; i < 3; i++) {
            w.clock.t += 30_000;
            const r = w.brain.react(poke("head"));
            if (r.kind === "line") said = r.text;
        }
        w.clock.t += 30_000;
        w.brain.react({ place: "pet", what: { kind: "drag", zone: "lift" } });
        const lines = w.brain.contextLines();
        expect(lines[0]).toContain("摸你的头");
        if (said) expect(lines[0]).toContain(said);
        expect(lines[0]).toContain("把你拎起来");
        expect(lines[1]).toBe("今天对方用鼠标：摸头 3 次、把你拎起来 1 次。");
        // the recent ones are told once; the day's count stays
        expect(w.brain.contextLines()).toEqual([lines[1]]);
        expect(w.brain.summarySince(null)).toContain("摸头 3 次");
        expect(w.brain.summarySince("2026-12-11T12:00:00Z")).toBe("");
        // kept across a restart
        w.brain.flush();
        const again = world(PRESET_LINES, () => true, w.dir);
        again.clock.t = w.clock.t;
        expect(again.brain.today()).toEqual({ head: 3, lift: 1 });
    });
});

describe("the second batch: by the clock, the room, what she is doing", () => {
    it("greets you for the time of day on her clock", () => {
        const w = world();
        for (const [hour, zones] of [[8, ["morning", "any"]], [14, ["day", "any"]], [23, ["night", "any"]], [3, ["late", "any"]]] as const) {
            for (let i = 0; i < 12; i++) {
                w.clock.t = new Date(2026, 11, 11 + i, hour, 10).getTime();
                const r = w.brain.react({ place: "pet", what: { kind: "greet" } });
                if (r.kind !== "line") continue;
                const line = PRESET_LINES.find((l) => l.id === r.id)!;
                expect(zones, `${hour}:00 ${line.text}`).toContain(line.zone);
            }
        }
    });

    it("busy in her room: her own lines for what she is doing; a poke in bed counts in the day's tally", () => {
        const w = world();
        let spoke = 0;
        for (let i = 0; i < 40; i++) {
            w.clock.t += 60_000;
            const r = w.brain.react({ place: "study", what: { kind: "poke", zone: "face" }, busy: true, activity: "brush" });
            if (r.kind !== "line") continue;
            spoke++;
            expect(PRESET_LINES.find((l) => l.id === r.id)?.activity).toBe("brush");
        }
        expect(spoke).toBeGreaterThan(10);
        w.clock.t += 60_000;
        const bed = w.brain.react({ place: "study", what: { kind: "bed_poke" } });
        expect(bed.kind).toBe("line");
        expect(w.brain.today()["bed_poke"]).toBe(1);
        expect(w.brain.contextLines().join("")).toContain("在你躺着时戳你");
    });

    it("what the app had her say on her own is told to the chat once, with why (her music question: play if you say yes)", () => {
        const w = world();
        w.clock.t += 60_000;
        const r = w.brain.react({ place: "pet", what: { kind: "music", event: "ask" } });
        expect(r.kind).toBe("line");
        if (r.kind !== "line") return;
        expect(PRESET_LINES.find((l) => l.id === r.id)?.zone).toBe("ask");
        w.brain.noteSaid({ kind: "music", event: "ask" }, r.text);
        w.clock.t += 2 * 60_000;
        const told = w.brain.contextLines().join("\n");
        expect(told).toContain(`「${r.text}」（2 分钟前，你在问对方要不要听歌：对方答应了就放一首你挑的`);
        expect(w.brain.contextLines().join("\n")).not.toContain(r.text);
        // touches aren't told twice this way, and old ones are left out
        w.brain.noteSaid({ kind: "poke", zone: "head" }, "别碰。");
        w.brain.noteSaid({ kind: "music", event: "skipped" }, "那就换下一首吧。");
        w.clock.t += 31 * 60_000;
        expect(w.brain.contextLines().join("\n")).not.toContain("自己说了");
        for (const event of ["paused", "skipped"] as const) {
            const m = w.brain.react({ place: "pet", what: { kind: "music", event } });
            if (m.kind === "line") expect(PRESET_LINES.find((l) => l.id === m.id)?.zone).toBe(event);
        }
    });

    it("coming into a room, or the shower, says that room's line", () => {
        const w = world();
        for (const zone of ["bedroom", "deck", "washroom", "shower", "bed"] as const) {
            w.clock.t += 60_000;
            const r = w.brain.react({ place: "study", what: { kind: "arrive", zone } });
            expect(r.kind).toBe("line");
            if (r.kind === "line") expect(PRESET_LINES.find((l) => l.id === r.id)?.zone).toBe(zone);
        }
    });
});

describe("sitting on a window's edge", () => {
    it("says a line for what happened there (in the language she speaks); no touch, and nothing the chat is told as a touch", () => {
        const w = world();
        for (const zone of ["sit", "shift", "fling", "ride", "back"] as const) {
            w.clock.t += 60_000;
            const r = w.brain.react({ place: "pet", what: { kind: "perch", zone } });
            expect(r.kind).toBe("line");
            if (r.kind !== "line") continue;
            const line = PRESET_LINES.find((l) => l.id === r.id);
            expect([line?.cat, line?.zone, line?.lang ?? "zh"]).toEqual(["perch", zone, "zh"]);
            expect(r.followUp).toBe(false);
            expect(r.turnAwayMs).toBeUndefined();
        }
        expect(w.brain.today()).toEqual({});
        expect(w.brain.contextLines().join("\n")).not.toContain("碰了你");
        // strangers get no teasing line; in a meeting the line is text only; with the lines off, only a face
        w.set({ stage: "初识" });
        for (let i = 0; i < 12; i++) {
            w.clock.t += 60_000;
            const r = w.brain.react({ place: "pet", what: { kind: "perch", zone: "ride" } });
            if (r.kind === "line") expect(r.feel).not.toBe("调侃");
        }
        w.set({ meeting: true });
        const quiet = w.brain.react({ place: "pet", what: { kind: "perch", zone: "fling" } });
        expect(quiet.kind === "line" && quiet.sound).toBe(false);
        w.set({ meeting: false, enabled: false });
        expect(w.brain.react({ place: "pet", what: { kind: "perch", zone: "fling" } }).kind).toBe("silent");
    });
});

describe("her own say in how close you are", () => {
    it("reorganising memory: she names the stage (or leaves it), and sees the touches since last time", async () => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-stage-"));
        const m = new MemoryStore(dir, "# 人设", () => new Date("2026-12-10T20:00:00"));
        m.ensure();
        expect(m.stage()).toBeNull();
        const reply = (stage: string) => ({ profile: "", relationship: "", thoughts: "", hobbies: "", diaries: [], signature: "", avatar_wish: "", mood: "", outing_wish: "", stage });
        m.appendLog({ t: "2026-12-10T19:00:00.000Z", role: "user", text: "晚上好" });
        const provider = new FakeProvider({ jsonReplies: [reply("熟悉"), reply(""), reply("挚友")] });
        const done = await consolidate(m, provider, "claude-opus-5-5", null, [], null, undefined, "2026-12-10（到现在）：摸头 3 次");
        expect(done?.extras.stage).toBe("熟悉");
        expect(m.stage()).toBe("熟悉");
        const user = provider.requests[0]!.messages[0]!.content as string;
        expect(user).toContain("<current_stage>\n初识（还没定过）");
        expect(user).toContain("<touched>");
        expect(user).toContain("摸头 3 次");
        // empty: unchanged; something else: ignored
        m.appendLog({ t: "2026-12-10T19:30:00.000Z", role: "user", text: "嗯" });
        await consolidate(m, provider, "claude-opus-5-5");
        expect(m.stage()).toBe("熟悉");
        expect((provider.requests[1]!.messages[0]!.content as string)).not.toContain("<touched>");
        m.appendLog({ t: "2026-12-10T19:40:00.000Z", role: "user", text: "嗯嗯" });
        await consolidate(m, provider, "claude-opus-5-5");
        expect(m.stage()).toBe("熟悉");
    });
});
