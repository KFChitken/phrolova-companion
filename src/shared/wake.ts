// 「常开耳朵」: the microphone stays on and saying 「弗洛洛」 starts listening (off unless he turns it on).
// What runs in the hidden window that listens (WakeEar), and the decisions the main process makes about it,
// as pure code so the tests can drive them. The wake word itself is spotted by the voice service (wake.py).
import { FRAME_SAMPLES, type Heard, type HeardVoice, LISTEN_RATE, readVoice, rms, toPcm16, Vad } from "./listen";
import type { WakeSensitivity } from "./voice";

/**
 * off        switched off
 * blocked    switched on, but it can't listen yet (`why`): no voiceprint, no microphone, voice not ready
 * preparing  the wake word model is downloading (about 33 MB, once) or loading
 * listening  listening for her name
 * paused     not right now (`why`): she is talking, you are talking to her, a meeting or a call, the screen is locked
 * hearing    she heard her name and is listening to what you say after it
 * error      the wake word model failed (`why`)
 */
export type EarsState = "off" | "blocked" | "preparing" | "listening" | "paused" | "hearing" | "error";

export interface EarsStatus {
    state: EarsState;
    why?: string;
}

export interface EarsNeeds {
    voiceprint: boolean;
    /** macOS's answer for the microphone: granted, denied, not-determined, restricted */
    mic: string;
    /** Her voice and speech recognition are both ready */
    voiceReady: boolean;
}

/** Why it can't listen at all, so the microphone stays closed (null: it can) */
export function earsBlocker(n: EarsNeeds): string | null {
    if (!n.voiceprint) return "先录好你的声纹：叫她的是不是你，要靠它来认";
    if (n.mic !== "granted") return "麦克风没有权限：在系统设置 › 隐私与安全性 › 麦克风里打开";
    if (!n.voiceReady) return "等她的声音和语音识别准备好";
    return null;
}

export interface EarsQuiet {
    /** The screen is locked or the Mac is going to sleep */
    locked: boolean;
    /** A video call with her on the phone */
    call: boolean;
    /** A meeting app is in front */
    meeting: boolean;
    /** She is using the mouse and keyboard for you (level 3) */
    working?: boolean;
    /** You are talking to her already (the mic button or the shortcut) */
    listening: boolean;
    /** She is answering (a chat turn) */
    busy: boolean;
    /** Her voice is playing in one of her windows (an answer, a pre-made line) */
    speaking?: boolean;
}

/** Why it isn't listening right now, with the microphone kept open (null: it is) */
export function earsPause(q: EarsQuiet): string | null {
    if (q.locked) return "屏幕锁着";
    if (q.call) return "在和她视频通话";
    if (q.meeting) return "你在开会";
    if (q.working) return "她在帮你操作电脑";
    if (q.listening) return "你正在跟她说话";
    if (q.busy || q.speaking) return "她在说话";
    return null;
}

/** What the main process tells the hidden window */
export interface WakeConfig {
    /** The voice service (null: not ready, so nothing is sent) */
    endpoint: { url: string; token: string } | null;
    sensitivity: WakeSensitivity;
    /** Not listening for her name right now (she is talking, a meeting, …) */
    paused: boolean;
}

/** What the window she is in hears about it (the pet, her home, or the study's corner window) */
export type CalledEvent =
    | { kind: "hearing" } // she heard her name: you can talk
    | { kind: "thinking" }
    | { kind: "heard"; text: string; lang: string | null; emotion: string | null; voice: HeardVoice }
    | { kind: "not-you" }
    | { kind: "unsure" }
    | { kind: "nothing" }
    | { kind: "error" };

/** The microphone goes to the voice service in pieces this long */
export const WAKE_FEED_MS = 200;
/** Audio from before the moment her name was spotted, sent on with the sentence so it carries her name */
export const WAKE_NAME_MS = 1500;
/** After her name: how long to wait for you to start, and the quiet that ends the sentence */
export const WAKE_NO_SPEECH_MS = 6000;
export const WAKE_END_SILENCE_MS = 1200;
/** After a sentence, her name isn't listened for again this soon */
export const WAKE_COOLDOWN_MS = 2500;

/** What /wake/feed answers */
export interface WakeFeedReply {
    state: string;
    error: string | null;
    hits: string[];
}

/** What came of hearing her name: only a sentence that sounds like him goes on */
export type WakeResult =
    | { kind: "heard"; heard: Heard }
    | { kind: "not-you" } // the voiceprint says someone else (or a video): dropped, never shown or kept
    | { kind: "unsure" } // too short, or not clearly him: dropped too
    | { kind: "nothing" } // her name, then nothing
    | { kind: "error"; message: string };

export function wakeVerdict(heard: Heard): WakeResult {
    if (!heard.text.trim()) return { kind: "nothing" };
    const v = heard.speaker?.verdict;
    if (v === "you") return { kind: "heard", heard };
    return v === "other" ? { kind: "not-you" } : { kind: "unsure" };
}

const MAX_CALLED_TEXT = 2000;

/** What the hidden window says came of hearing her name, checked again in the main process: words, and his voice */
export function calledFrom(r: unknown): CalledEvent | null {
    if (!r || typeof r !== "object") return null;
    const kind = (r as { kind?: unknown }).kind;
    if (kind === "not-you" || kind === "unsure" || kind === "nothing" || kind === "error") return { kind };
    if (kind !== "heard") return null;
    const heard = (r as { heard?: unknown }).heard as Record<string, unknown> | undefined;
    const text = typeof heard?.["text"] === "string" ? heard["text"].trim().slice(0, MAX_CALLED_TEXT) : "";
    const voice = readVoice(heard);
    if (!text || !voice) return { kind: "nothing" };
    // the window decided already; a sentence that isn't clearly his never goes further, whatever it says
    if (voice.speaker?.verdict !== "you") return { kind: voice.speaker?.verdict === "other" ? "not-you" : "unsure" };
    const lang = typeof heard?.["lang"] === "string" ? heard["lang"].slice(0, 10) : null;
    return { kind: "heard", text, lang, emotion: voice.emotion, voice };
}

/** The last few seconds of audio, by absolute sample index */
export class AudioRing {
    private readonly buf: Float32Array;
    /** Samples pushed so far */
    total = 0;

    constructor(seconds: number, rate = LISTEN_RATE) {
        this.buf = new Float32Array(Math.round(seconds * rate));
    }

    push(samples: Float32Array): void {
        const n = this.buf.length;
        if (samples.length >= n) {
            this.buf.set(samples.subarray(samples.length - n));
            this.total += samples.length;
            // keep the ring's start where total says it is
            this.rotate(this.total % n);
            return;
        }
        const at = this.total % n;
        const first = Math.min(samples.length, n - at);
        this.buf.set(samples.subarray(0, first), at);
        if (first < samples.length) this.buf.set(samples.subarray(first), 0);
        this.total += samples.length;
    }

    private rotate(by: number): void {
        if (!by) return;
        const copy = this.buf.slice();
        const n = this.buf.length;
        for (let i = 0; i < n; i++) this.buf[(i + by) % n] = copy[i]!;
    }

    /** Samples [from, to), clipped to what is still kept */
    slice(from: number, to: number): Float32Array {
        const n = this.buf.length;
        const lo = Math.max(from, this.total - n, 0);
        const hi = Math.min(to, this.total);
        if (hi <= lo) return new Float32Array(0);
        const out = new Float32Array(hi - lo);
        for (let i = lo; i < hi; i++) out[i - lo] = this.buf[i % n]!;
        return out;
    }
}

export interface WakeIo {
    /** POST /wake/feed with 16-bit PCM */
    feed(pcm: ArrayBuffer): Promise<WakeFeedReply>;
    /** POST /wake/reset: the spotter starts over (after a sentence, so it doesn't hear the name again) */
    reset(): Promise<void>;
    /** POST /stt: what was said, and whose voice it sounded like (null: nothing came back) */
    recognise(audio: Float32Array): Promise<Heard | null>;
    now(): number;
}

export interface WakeEvents {
    /** The wake word model's state, as the service reports it */
    onModel?(state: string, error: string | null): void;
    onPhase?(phase: "listening" | "hearing" | "thinking"): void;
    onResult(result: WakeResult): void;
}

interface Sentence {
    vad: Vad;
    frames: Float32Array[];
    pending: Float32Array;
    name: Float32Array;
}

function join(parts: Float32Array[]): Float32Array {
    const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
        out.set(p, at);
        at += p.length;
    }
    return out;
}

/**
 * Listens for her name, then for the sentence after it. Push 16 kHz audio as it comes; the audio goes to the
 * voice service in short pieces and is not kept beyond a few seconds. When her name is heard, the sentence
 * after it is cut out (with her name in front: more of his voice for the voiceprint, and she sees she was
 * called), recognised, and handed on only if it sounds like him.
 */
export class WakeEar {
    /** Not listening for her name (audio is dropped); a sentence already started still finishes */
    paused = false;
    private readonly ring = new AudioRing(4);
    private chunk: Float32Array[] = [];
    private chunkSamples = 0;
    private inflight = false;
    private sentence: Sentence | null = null;
    private thinking = false;
    private quietUntil = 0;
    private stopped = false;

    constructor(
        private readonly io: WakeIo,
        private readonly events: WakeEvents
    ) {}

    /** Hearing her name, or the sentence after it, or recognising it */
    get busy(): boolean {
        return !!this.sentence || this.thinking;
    }

    stop(): void {
        this.stopped = true;
        this.sentence = null;
        this.chunk = [];
        this.chunkSamples = 0;
    }

    push(samples: Float32Array): void {
        if (this.stopped || !samples.length) return;
        this.ring.push(samples);
        if (this.sentence) return this.hear(samples);
        if (this.thinking || this.paused || this.io.now() < this.quietUntil) {
            this.chunk = [];
            this.chunkSamples = 0;
            return;
        }
        this.chunk.push(samples);
        this.chunkSamples += samples.length;
        if (!this.inflight && this.chunkSamples >= (LISTEN_RATE * WAKE_FEED_MS) / 1000) void this.send();
    }

    private async send(): Promise<void> {
        const audio = join(this.chunk);
        this.chunk = [];
        this.chunkSamples = 0;
        const end = this.ring.total;
        this.inflight = true;
        let reply: WakeFeedReply | null = null;
        try {
            reply = await this.io.feed(toPcm16(audio));
        } catch {
            reply = null; // the service restarting: the next piece tries again
        } finally {
            this.inflight = false;
        }
        if (this.stopped || !reply) return;
        this.events.onModel?.(reply.state, reply.error);
        if (reply.hits.length && !this.paused && !this.sentence && !this.thinking) this.heardName(end);
    }

    private heardName(end: number): void {
        const name = this.ring.slice(end - (LISTEN_RATE * WAKE_NAME_MS) / 1000, end);
        // what came in while the service was looking is the start of the sentence, not more of the name
        const since = this.ring.slice(end, this.ring.total);
        this.chunk = [];
        this.chunkSamples = 0;
        this.sentence = {
            vad: new Vad("pause", { noSpeechMs: WAKE_NO_SPEECH_MS, endSilenceMs: WAKE_END_SILENCE_MS }),
            frames: [],
            pending: new Float32Array(0),
            name
        };
        this.events.onPhase?.("hearing");
        if (since.length) this.hear(since);
    }

    private hear(samples: Float32Array): void {
        const s = this.sentence;
        if (!s) return;
        const buf = join([s.pending, samples]);
        let at = 0;
        for (; at + FRAME_SAMPLES <= buf.length; at += FRAME_SAMPLES) {
            const frame = buf.slice(at, at + FRAME_SAMPLES);
            s.frames.push(frame);
            const phase = s.vad.push(rms(frame));
            if (phase === "done" || phase === "nothing") {
                this.sentence = null;
                void this.finish(s, phase === "done");
                return;
            }
        }
        s.pending = buf.slice(at);
    }

    private async finish(s: Sentence, spoke: boolean): Promise<void> {
        this.thinking = true;
        let result: WakeResult = { kind: "nothing" };
        try {
            if (spoke) {
                this.events.onPhase?.("thinking");
                const heard = await this.io.recognise(join([s.name, ...s.frames.slice(s.vad.start, s.vad.end)]));
                result = heard ? wakeVerdict(heard) : { kind: "nothing" };
            }
        } catch (err) {
            result = { kind: "error", message: (err as Error).message };
        }
        this.quietUntil = this.io.now() + WAKE_COOLDOWN_MS;
        await this.io.reset().catch(() => undefined);
        this.thinking = false;
        if (this.stopped) return;
        this.events.onResult(result);
        this.events.onPhase?.("listening");
    }
}
