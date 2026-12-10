import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { ActionKeeper } from "../../src/main/actions/keeper";
import { fakeHands } from "../../src/main/actions/hands";
import { MusicLibrary } from "../../src/main/actions/library";
import { ChatCore } from "../../src/main/chat/core";
import {
    deviceOf,
    differences,
    emotionWord,
    eventWords,
    Hearing,
    KEEP_SAMPLES,
    sampleFrom,
    syllables,
    type ToneSample,
    voiceLines
} from "../../src/main/chat/hearing";
import { MemoryStore } from "../../src/main/chat/memory";
import { FakeProvider } from "../../src/main/chat/provider";
import { UsageLedger } from "../../src/main/chat/usage";
import { average, NEED_CLIPS, thresholds, VoiceprintStore } from "../../src/main/voice/voiceprint";
import { DEFAULT_ACTIONS } from "../../src/shared/actions";
import { type ChatEvent, DEFAULT_CHAT_SETTINGS } from "../../src/shared/chat";
import { type HeardVoice, readVoice, type VoiceTone } from "../../src/shared/listen";
import { DEFAULT_SENSE } from "../../src/shared/sense";

const tone = (t: Partial<VoiceTone> = {}): VoiceTone => ({ speech: 3, loud: -25, pitch: 120, range: 4, pauses: 1, pauseSeconds: 0.4, ...t });
const voice = (v: Partial<HeardVoice> = {}): HeardVoice => ({ emotion: null, event: "Speech", tone: tone(), speaker: null, emotion2: null, ...v });

/** Thirty-six ordinary sentences over four days: about 120 Hz, 4 syllables a second */
function usual(): ToneSample[] {
    return Array.from({ length: 36 }, (_, i) => ({
        day: `2026-12-0${1 + (i % 4)}`,
        loud: -25 + ((i % 5) - 2) * 0.8,
        pitch: 120 * 2 ** ((((i % 7) - 3) * 0.3) / 12),
        range: 4 + ((i % 3) - 1) * 0.4,
        rate: 4 + ((i % 5) - 2) * 0.15,
        pause: 0.1 + ((i % 4) - 1.5) * 0.02
    }));
}

describe("how a sentence sounded", () => {
    it("counts syllables in Chinese and English", () => {
        expect(syllables("今天下雪了。")).toBe(5);
        expect(syllables("ok 好的")).toBe(4); // one word ≈ 1.5, rounded
        expect(syllables("1点30")).toBe(4);
    });

    it("takes the numbers of sentences long enough to tell", () => {
        expect(sampleFrom(tone({ speech: 1 }), "嗯嗯嗯嗯嗯", "d")).toBeNull();
        expect(sampleFrom(null, "今天下雪了", "d")).toBeNull();
        const s = sampleFrom(tone({ speech: 2, pauseSeconds: 0.5 }), "今天下了好大的雪", "d")!;
        expect(s.rate).toBe(4);
        expect(s.pause).toBe(0.2);
        expect(sampleFrom(tone(), "好的", "d")!.rate).toBeNull(); // too few syllables to say how fast
    });

    it("says nothing until it knows how you usually sound", () => {
        const slow: ToneSample = { day: "d", loud: -25, pitch: 100, range: 4, rate: 2.5, pause: 0.35 };
        expect(differences(slow, usual().slice(0, 20))).toEqual([]);
        expect(differences(slow, usual().map((u) => ({ ...u, day: "2026-12-01" })))).toEqual([]); // all one day
    });

    it("hears slower, lower, quieter and more pauses than usual", () => {
        const slow: ToneSample = { day: "d", loud: -33, pitch: 100, range: 2, rate: 2.8, pause: 0.35 };
        expect(differences(slow, usual())).toEqual(["说得比平时慢", "声音比平时低沉", "语调比平时平，没什么起伏", "比平时小声", "停顿比平时多"]);
        const quick: ToneSample = { day: "d", loud: -18, pitch: 150, range: 6.5, rate: 5.4, pause: 0.1 };
        expect(differences(quick, usual())).toEqual(["说得比平时快", "声音比平时高", "语调起伏比平时大", "比平时大声"]);
    });

    it("an ordinary sentence is just ordinary", () => {
        expect(differences({ day: "d", loud: -24, pitch: 123, range: 4.2, rate: 4.2, pause: 0.12 }, usual())).toEqual([]);
    });
});

describe("what she is told", () => {
    it("emotion: the recogniser's guess, or only what both models hear", () => {
        expect(emotionWord("HAPPY", null)).toBe("开心");
        expect(emotionWord("SAD", null)).toBeUndefined(); // the recogniser alone hears sadness in any calm voice
        expect(emotionWord("SAD", { label: "sad", score: 0.7 })).toBe("难过");
        expect(emotionWord("HAPPY", { label: "neutral", score: 0.9 })).toBeUndefined();
        expect(emotionWord("NEUTRAL", { label: "happy", score: 0.9 })).toBeUndefined();
        expect(emotionWord("ANGRY", { label: "angry", score: 0.3 })).toBeUndefined(); // not sure enough
    });

    it("events in words", () => {
        expect(eventWords("Laughter")).toBe("说着说着笑了");
        expect(eventWords("Cry")).toBe("声音里带着哭腔");
        expect(eventWords("Speech")).toBeUndefined();
        expect(eventWords(null)).toBeUndefined();
    });

    it("one line for how it sounded, one when it wasn't his voice", () => {
        expect(voiceLines(voice({ emotion: "HAPPY", event: "Laughter" }), ["说得比平时快"], { tone: true })).toEqual([
            "对方是开口说的，听起来：语气开心；说着说着笑了；和对方平时说话比：说得比平时快。（程序从声音里估的，不一定准）"
        ]);
        expect(voiceLines(voice({ emotion: "HAPPY", event: "Laughter" }), ["说得比平时快"], { tone: false })).toEqual([
            "对方是开口说的，听起来：语气开心。（程序从声音里估的，不一定准）"
        ]);
        expect(voiceLines(voice(), [], { tone: true })).toEqual([]);
        const other = voiceLines(voice({ speaker: { score: 0.1, verdict: "other" } }), [], { tone: true });
        expect(other).toHaveLength(1);
        expect(other[0]).toContain("不像对方本人");
        expect(voiceLines(voice({ speaker: { score: 0.4, verdict: "unsure" } }), [], { tone: true })).toEqual([]);
    });

    it("what comes from a window or the phone is checked field by field", () => {
        expect(readVoice(null)).toBeNull();
        const v = readVoice({
            emotion: "HAPPY",
            event: "<script>",
            tone: { speech: 2, loud: -20, pitch: 99999, range: 3, pauses: 1.4, pauseSeconds: 0.3 },
            speaker: { score: 0.9, verdict: "boss" },
            emotion2: { label: "happy", score: 2 }
        })!;
        expect(v).toEqual({ emotion: "HAPPY", event: null, tone: { speech: 2, loud: -20, pitch: null, range: 3, pauses: 1, pauseSeconds: 0.3 }, speaker: null, emotion2: null });
        expect(readVoice({ tone: { speech: "2" } })!.tone).toBeNull();
    });

    it("the phone and the Mac hear you separately", () => {
        expect(deviceOf("voice")).toBe("mac");
        expect(deviceOf("call")).toBe("phone");
        expect(deviceOf("phone")).toBe("phone");
    });
});

describe("learning how you usually sound", () => {
    const dirs: string[] = [];
    const fresh = () => {
        const d = mkdtempSync(join(tmpdir(), "phrolova-hearing-"));
        dirs.push(d);
        return join(d, "voice-tone.json");
    };
    afterEach(() => void dirs.splice(0));

    it("learns from your sentences, compares once it has enough, and keeps only numbers", () => {
        const path = fresh();
        let now = new Date("2026-12-01T12:00:00");
        const h = new Hearing(path, () => now);
        for (let d = 0; d < 4; d++) {
            now = new Date(`2026-12-0${d + 1}T12:00:00`);
            for (let i = 0; i < 9; i++) h.hear("今天下了好大的雪呀", voice({ tone: tone({ pitch: 118 + i, speech: 2.2 + (i % 3) * 0.1, loud: -25 + (i % 3) }) }), "voice", true);
        }
        expect(h.status()).toEqual({ samples: 36, days: 4, ready: true });
        expect(h.status("phone").samples).toBe(0);
        const lines = h.hear("今天下了好大的雪呀", voice({ tone: tone({ pitch: 95, speech: 4.5, loud: -25 }) }), "voice", true);
        expect(lines[0]).toContain("说得比平时慢");
        expect(lines[0]).toContain("声音比平时低沉");
        const saved = readFileSync(path, "utf8");
        expect(saved).not.toContain("雪"); // numbers only
        expect(new Hearing(path, () => now).status().samples).toBe(37); // kept across restarts
    });

    it("doesn't learn from someone else's voice, or when unsure, or with listening to tone off", () => {
        const h = new Hearing(fresh());
        h.hear("今天下了好大的雪呀", voice({ speaker: { score: 0.1, verdict: "other" } }), "voice", true);
        h.hear("今天下了好大的雪呀", voice({ speaker: { score: 0.45, verdict: "unsure" } }), "voice", true);
        h.hear("今天下了好大的雪呀", voice({ event: "Laughter" }), "voice", false);
        expect(h.status().samples).toBe(0);
        expect(h.hear("今天下了好大的雪呀", voice({ speaker: { score: 0.8, verdict: "you" } }), "call", true)).toEqual([]);
        expect(h.status("phone").samples).toBe(1);
    });

    it("keeps the latest few hundred and can forget them", () => {
        const path = fresh();
        const h = new Hearing(path);
        for (let i = 0; i < KEEP_SAMPLES + 5; i++) h.hear("今天下了好大的雪呀", voice(), "voice", true);
        expect(h.status().samples).toBe(KEEP_SAMPLES);
        h.forget();
        expect(existsSync(path)).toBe(false);
        expect(h.status().samples).toBe(0);
    });
});

describe("his voiceprint", () => {
    const crypt = (on = true) => ({
        available: () => on,
        encrypt: (t: string) => Buffer.from([...Buffer.from(t)].map((b) => b ^ 0x5a)),
        decrypt: (b: Buffer) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString()
    });
    const near = (k: number): number[] => Array.from({ length: 192 }, (_, i) => (i === 0 ? 1 : i === 1 ? 0.15 * Math.sin(k) : i === 2 ? 0.15 * Math.cos(k) : 0));

    it("averages his sentences and sets where 'him' ends from how alike they were", () => {
        const clips = Array.from({ length: NEED_CLIPS }, (_, k) => near(k));
        const avg = average(clips);
        expect(Math.hypot(...avg)).toBeCloseTo(1, 5);
        const t = thresholds(clips);
        expect(t.consistency).toBeGreaterThan(0.95);
        expect(t.you).toBe(0.6);
        expect(t.other).toBe(0.4);
        const loose = thresholds([...clips.slice(0, 5), Array.from({ length: 192 }, (_, i) => (i === 3 ? 1 : 0))]);
        expect(loose.you).toBeLessThan(0.6);
        expect(loose.other).toBeLessThan(loose.you);
    });

    it("is kept encrypted, read back, and deleted", () => {
        const file = join(mkdtempSync(join(tmpdir(), "phrolova-vp-")), "voiceprint.bin");
        const store = new VoiceprintStore(file, crypt(), () => new Date("2026-12-09T22:00:00Z"));
        expect(store.save([near(1)]).ok).toBe(false);
        const r = store.save(Array.from({ length: NEED_CLIPS }, (_, k) => near(k)));
        expect(r.ok).toBe(true);
        expect(readFileSync(file).toString()).not.toContain("embedding");
        const again = new VoiceprintStore(file, crypt()).get()!;
        expect(again.clips).toBe(NEED_CLIPS);
        expect(again.embedding).toHaveLength(192);
        expect(again.at).toBe("2026-12-09T22:00:00.000Z");
        store.clear();
        expect(existsSync(file)).toBe(false);
        expect(store.get()).toBeNull();
    });

    it("isn't kept when it can't be encrypted, or when the sentences don't sound like one person", () => {
        const file = join(mkdtempSync(join(tmpdir(), "phrolova-vp-")), "voiceprint.bin");
        const clips = Array.from({ length: NEED_CLIPS }, (_, k) => near(k));
        expect(new VoiceprintStore(file, crypt(false)).save(clips)).toEqual({ ok: false, why: "no-encryption" });
        const scattered = Array.from({ length: NEED_CLIPS }, (_, k) => Array.from({ length: 192 }, (_, i) => (i === k ? 1 : 0)));
        expect(new VoiceprintStore(file, crypt()).save(scattered)).toEqual({ ok: false, why: "inconsistent" });
        expect(existsSync(file)).toBe(false);
    });
});

describe("in the conversation", () => {
    it("her context says how a spoken message sounded; the event says whose voice", async () => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-hear-core-"));
        const memory = new MemoryStore(dir, "# 人设卡\n测试\n", () => new Date("2026-12-06T20:00:00"));
        const provider = new FakeProvider({ replies: ["〔平静〕嗯。", "〔平静〕嗯。"] });
        const events: ChatEvent[] = [];
        const heard: string[] = [];
        const core = new ChatCore({
            memory,
            ledger: new UsageLedger(join(dir, "u.json"), () => memory.today()),
            getProvider: () => provider,
            getSettings: () => DEFAULT_CHAT_SETTINGS,
            emit: (e) => events.push(e),
            hearing: (text, v) => {
                heard.push(text);
                return voiceLines(v, [], { tone: true });
            },
            now: () => new Date("2026-12-06T20:00:00")
        });
        core.init();
        try {
            core.send("今天下雪了", "voice", { userEmotion: "开心", voice: voice({ emotion: "HAPPY", event: "Laughter" }) });
            await new Promise((r) => setTimeout(r, 50));
            const first = provider.requests[0]!.messages.at(-1)!.content as string;
            expect(first).toContain("对方是开口说的，听起来：语气开心；说着说着笑了。");
            expect(first).not.toContain("语气听起来：开心"); // the old line is not repeated
            expect(heard).toEqual(["今天下雪了"]);
            core.send("帮我放首歌", "voice", { voice: voice({ speaker: { score: 0.05, verdict: "other" } }) });
            await new Promise((r) => setTimeout(r, 50));
            expect(events.filter((e) => e.type === "user").map((e) => (e as { speaker?: string }).speaker)).toEqual([undefined, "other"]);
            expect(provider.requests[1]!.messages.at(-1)!.content).toContain("不像对方本人");
        } finally {
            core.dispose();
        }
    });

    it("what a voice that isn't his asks for is not done on the Mac", async () => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-hear-keeper-"));
        const { hands, state } = fakeHands();
        state.spotify = { running: true, playing: true, volume: 30, track: null };
        const keeper = new ActionKeeper({
            settings: () => DEFAULT_ACTIONS,
            sense: () => DEFAULT_SENSE,
            hands,
            find: async () => null,
            library: new MusicLibrary(join(dir, "songs.json")),
            statePath: null,
            supported: true,
            meeting: () => false,
            voiceBusy: () => false,
            notice: () => undefined,
            mark: () => undefined,
            changed: () => undefined,
            pollMs: 5,
            checkMs: 1
        });
        keeper.onChatEvent({ type: "user", text: "开大声点", source: "voice", speaker: "other" });
        keeper.onChatEvent({ type: "start", turnId: 1, proactive: false, source: "voice" });
        keeper.onCommands([{ kind: "volume", target: "spotify", value: 10, relative: true }], 1);
        await keeper.settle();
        expect(state.calls).toEqual([]);
        expect(keeper.status().today.at(-1)?.note).toContain("不是对方本人");
        keeper.onChatEvent({ type: "user", text: "开大声点", source: "voice", speaker: "you" });
        keeper.onChatEvent({ type: "start", turnId: 2, proactive: false, source: "voice" });
        keeper.onCommands([{ kind: "volume", target: "spotify", value: 10, relative: true }], 2);
        await keeper.settle();
        expect(state.calls).toEqual(["volume 40"]);
    });
});
