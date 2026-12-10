import { describe, expect, it } from "vitest";

import { FRAME_SAMPLES, type Heard, LISTEN_RATE } from "../../src/shared/listen";
import { normalizeVoice } from "../../src/shared/voice";
import {
    AudioRing,
    calledFrom,
    earsBlocker,
    earsPause,
    WAKE_COOLDOWN_MS,
    WAKE_NAME_MS,
    WAKE_NO_SPEECH_MS,
    WakeEar,
    type WakeFeedReply,
    type WakeResult,
    wakeVerdict
} from "../../src/shared/wake";

const tone = (seconds: number, level = 0.2): Float32Array => {
    const n = Math.round(seconds * LISTEN_RATE);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = level * Math.sin((2 * Math.PI * 150 * i) / LISTEN_RATE);
    return out;
};
const quiet = (seconds: number): Float32Array => new Float32Array(Math.round(seconds * LISTEN_RATE));

const heard = (text: string, verdict: "you" | "other" | "unsure" | null): Heard => ({
    text,
    emotion: "NEUTRAL",
    event: "Speech",
    lang: "zh",
    seconds: 2,
    ms: 100,
    tone: { speech: 1.8, loud: -20, pitch: 150, pitchRange: 3, rate: 4, pauses: 0 } as unknown as Heard["tone"],
    speaker: verdict ? { score: verdict === "you" ? 0.8 : 0.1, verdict } : null
});

describe("「常开耳朵」 settings", () => {
    it("is off unless he turns it on, at normal sensitivity", () => {
        const v = normalizeVoice({});
        expect(v.ears).toBe(false);
        expect(v.earsSensitivity).toBe("normal");
        expect(normalizeVoice({ ears: true, earsSensitivity: "high" })).toMatchObject({ ears: true, earsSensitivity: "high" });
        expect(normalizeVoice({ ears: "yes", earsSensitivity: "max" })).toMatchObject({ ears: false, earsSensitivity: "normal" });
    });

    it("needs his voiceprint, the microphone and the voice service", () => {
        expect(earsBlocker({ voiceprint: false, mic: "granted", voiceReady: true })).toMatch(/声纹/);
        expect(earsBlocker({ voiceprint: true, mic: "denied", voiceReady: true })).toMatch(/麦克风/);
        expect(earsBlocker({ voiceprint: true, mic: "not-determined", voiceReady: true })).toMatch(/麦克风/);
        expect(earsBlocker({ voiceprint: true, mic: "granted", voiceReady: false })).toMatch(/准备/);
        expect(earsBlocker({ voiceprint: true, mic: "granted", voiceReady: true })).toBeNull();
    });

    it("pauses while she talks, you talk to her, a meeting or call, or the screen is locked", () => {
        const none = { locked: false, call: false, meeting: false, listening: false, busy: false };
        expect(earsPause(none)).toBeNull();
        expect(earsPause({ ...none, busy: true })).toMatch(/她在说话/);
        expect(earsPause({ ...none, speaking: true })).toMatch(/她在说话/);
        expect(earsPause({ ...none, listening: true })).toMatch(/你正在/);
        expect(earsPause({ ...none, meeting: true })).toMatch(/开会/);
        expect(earsPause({ ...none, call: true })).toMatch(/通话/);
        expect(earsPause({ ...none, working: true })).toMatch(/电脑/);
        expect(earsPause({ ...none, locked: true, busy: true })).toMatch(/锁/);
    });
});

describe("only his voice gets through", () => {
    it("judges by the voiceprint", () => {
        expect(wakeVerdict(heard("几点了", "you")).kind).toBe("heard");
        expect(wakeVerdict(heard("几点了", "other")).kind).toBe("not-you");
        expect(wakeVerdict(heard("几点了", "unsure")).kind).toBe("unsure");
        expect(wakeVerdict(heard("几点", null)).kind).toBe("unsure"); // too short to tell
        expect(wakeVerdict(heard("  ", "you")).kind).toBe("nothing");
    });

    it("is checked again in the main process, whatever the window says", () => {
        const ok = calledFrom({ kind: "heard", heard: heard("弗洛洛，几点了", "you") });
        expect(ok).toMatchObject({ kind: "heard", text: "弗洛洛，几点了", lang: "zh", emotion: "NEUTRAL" });
        expect(calledFrom({ kind: "heard", heard: heard("打开终端", "other") })).toEqual({ kind: "not-you" });
        expect(calledFrom({ kind: "heard", heard: heard("打开终端", null) })).toEqual({ kind: "unsure" });
        expect(calledFrom({ kind: "heard", heard: { text: "hi" } })).toEqual({ kind: "unsure" });
        expect(calledFrom({ kind: "heard" })).toEqual({ kind: "nothing" });
        expect(calledFrom({ kind: "boom" })).toBeNull();
        expect(calledFrom(null)).toBeNull();
        expect(calledFrom({ kind: "not-you", heard: heard("x", "you") })).toEqual({ kind: "not-you" });
    });
});

describe("AudioRing", () => {
    it("keeps the last few seconds by absolute position", () => {
        const ring = new AudioRing(1, 10); // 10 samples
        ring.push(Float32Array.from([0, 1, 2, 3, 4, 5]));
        ring.push(Float32Array.from([6, 7, 8, 9, 10, 11, 12]));
        expect(ring.total).toBe(13);
        expect([...ring.slice(10, 13)]).toEqual([10, 11, 12]);
        expect([...ring.slice(0, 13)]).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]); // older ones are gone
        ring.push(Float32Array.from(Array.from({ length: 25 }, (_, i) => 13 + i)));
        expect(ring.total).toBe(38);
        expect([...ring.slice(30, 38)]).toEqual([30, 31, 32, 33, 34, 35, 36, 37]);
        expect([...ring.slice(36, 50)]).toEqual([36, 37]);
        expect(ring.slice(5, 3).length).toBe(0);
    });
});

/** A fake voice service: hears her name in the `hitAt`-th piece fed, and says `say` was said */
function harness(opts: { hitAt?: number; say?: Heard | null; fail?: boolean } = {}) {
    let now = 0;
    const fed: number[] = [];
    const recognised: Float32Array[] = [];
    const results: WakeResult[] = [];
    const phases: string[] = [];
    let resets = 0;
    const ear = new WakeEar(
        {
            async feed(pcm): Promise<WakeFeedReply> {
                fed.push(pcm.byteLength / 2);
                return { state: "ready", error: null, hits: fed.length === (opts.hitAt ?? 3) ? ["弗洛洛"] : [] };
            },
            async reset() {
                resets++;
            },
            async recognise(audio) {
                recognised.push(audio);
                if (opts.fail) throw new Error("service gone");
                return opts.say === undefined ? heard("弗洛洛，几点了", "you") : opts.say;
            },
            now: () => now
        },
        { onResult: (r) => results.push(r), onPhase: (p) => phases.push(p) }
    );
    /** Push audio in 20 ms pieces, as the microphone would, letting the fake service answer in between */
    async function play(audio: Float32Array): Promise<void> {
        for (let at = 0; at < audio.length; at += FRAME_SAMPLES) {
            ear.push(audio.subarray(at, Math.min(audio.length, at + FRAME_SAMPLES)));
            now += 20;
            await Promise.resolve();
            await Promise.resolve();
        }
        for (let i = 0; i < 10; i++) await Promise.resolve();
    }
    return { ear, fed, recognised, results, phases, play, resets: () => resets, advance: (ms: number) => (now += ms) };
}

describe("WakeEar", () => {
    it("sends the microphone in short pieces and, after her name, the sentence with her name in front", async () => {
        const h = harness({ hitAt: 3 });
        await h.play(tone(0.6)); // her name, spotted in the third piece
        expect(h.fed.length).toBe(3);
        expect(h.fed.every((n) => n >= (LISTEN_RATE * 0.2) - FRAME_SAMPLES)).toBe(true);
        expect(h.phases).toEqual(["hearing"]);
        await h.play(quiet(0.5));
        await h.play(tone(1.5)); // the sentence
        await h.play(quiet(2));
        expect(h.recognised.length).toBe(1);
        const sent = h.recognised[0]!.length / LISTEN_RATE;
        // her name (up to WAKE_NAME_MS of what came before) and the sentence, without the pause between
        expect(sent).toBeGreaterThan(1.5);
        expect(sent).toBeLessThan(WAKE_NAME_MS / 1000 + 1.5 + 1);
        expect(h.results).toEqual([{ kind: "heard", heard: expect.objectContaining({ text: "弗洛洛，几点了" }) }]);
        expect(h.phases).toEqual(["hearing", "thinking", "listening"]);
        expect(h.resets()).toBe(1);
        // nothing is listened for while the sentence is being heard
        expect(h.fed.length).toBe(3);
    });

    it("drops a sentence that isn't his", async () => {
        const h = harness({ say: heard("打开终端", "other") });
        await h.play(tone(0.6));
        await h.play(tone(1.5));
        await h.play(quiet(2));
        expect(h.results).toEqual([{ kind: "not-you" }]);
    });

    it("gives up when nothing follows her name", async () => {
        const h = harness();
        await h.play(tone(0.6));
        await h.play(quiet(WAKE_NO_SPEECH_MS / 1000 + 0.5));
        expect(h.recognised.length).toBe(0);
        expect(h.results).toEqual([{ kind: "nothing" }]);
    });

    it("says so when recognising fails", async () => {
        const h = harness({ fail: true });
        await h.play(tone(0.6));
        await h.play(tone(1.5));
        await h.play(quiet(2));
        expect(h.results).toEqual([{ kind: "error", message: "service gone" }]);
    });

    it("listens for nothing while paused, and rests a moment after a sentence", async () => {
        const h = harness({ hitAt: 100 });
        h.ear.paused = true;
        await h.play(tone(1));
        expect(h.fed.length).toBe(0);
        h.ear.paused = false;
        await h.play(tone(1));
        expect(h.fed.length).toBeGreaterThan(3);

        const g = harness({ hitAt: 1 });
        await g.play(tone(0.3));
        await g.play(tone(1));
        await g.play(quiet(2));
        expect(g.results.length).toBe(1);
        const before = g.fed.length;
        await g.play(tone(WAKE_COOLDOWN_MS / 1000 - 1));
        expect(g.fed.length).toBe(before); // still resting
        g.advance(1000);
        await g.play(tone(0.5));
        expect(g.fed.length).toBeGreaterThan(before);
    });

    it("stops for good", async () => {
        const h = harness();
        h.ear.stop();
        await h.play(tone(1));
        expect(h.fed.length).toBe(0);
    });
});
