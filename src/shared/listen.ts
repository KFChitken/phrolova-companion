// Listening to Breeze: when a spoken sentence starts and ends, and what to tell the chat about it.
// Pure code, shared by the pet and home windows and the tests.

export const LISTEN_RATE = 16000;
export const FRAME_SAMPLES = 320; // 20 ms at 16 kHz
const FRAME_MS = 20;

export interface VadOptions {
    /** Speech this long in a row starts a sentence (shorter is a click or a bump) */
    onsetMs: number;
    /** A sentence needs at least this much speech, or it was noise */
    minSpeechMs: number;
    /** Quiet this long after speech ends the sentence */
    endSilenceMs: number;
    /** Nothing said for this long: give up */
    noSpeechMs: number;
    /** A sentence never runs longer than this (the voice service takes up to 60 s) */
    maxMs: number;
    /** Audio kept from before the onset, so the first syllable is not clipped */
    preRollMs: number;
    /** Audio kept after the last speech */
    tailMs: number;
}

export const DEFAULT_VAD: VadOptions = {
    onsetMs: 60,
    minSpeechMs: 200,
    endSilenceMs: 600,
    noSpeechMs: 8000,
    maxMs: 55000,
    preRollMs: 300,
    tailMs: 200
};

export type VadPhase = "waiting" | "speech" | "done" | "nothing";

/**
 * What ends a sentence: a pause, pressing the shortcut or the mic button again, or letting go of
 * the held button. Only "pause" listens for quiet; "press" still gives up if nothing is said at all.
 */
export type EndBy = "pause" | "press" | "release";

const CALIBRATION_FRAMES = 5;
/** Louder than this is not a room any more: someone is talking from the first moment */
const MAX_FLOOR = 0.03;

/**
 * Energy-based voice activity detection on 20 ms frames, with a noise floor that follows the room.
 * Feed it each frame's RMS level; `phase` says where the sentence is. Unless it ends by a pause,
 * quiet never ends it: the caller does (finish()), when the key is pressed again or the button let go.
 */
export class Vad {
    phase: VadPhase = "waiting";
    /** Frame index where speech started (with the pre-roll) and ended (with the tail) */
    start = 0;
    end = 0;
    private frames = 0;
    private floor = -1;
    private loudRun = 0;
    private quietRun = 0;
    private speechFrames = 0;
    private lastLoud = 0;

    endBy: EndBy;
    private readonly o: VadOptions;

    constructor(endBy: EndBy = "pause", options: Partial<VadOptions> = {}) {
        this.endBy = endBy;
        this.o = { ...DEFAULT_VAD, ...options };
    }

    private ms(n: number): number {
        return Math.round(n / FRAME_MS);
    }

    /** Thresholds above the room's noise: to start speaking, and to keep counting as speech */
    thresholds(): { start: number; keep: number } {
        const floor = Math.max(this.floor, 0);
        return { start: Math.max(0.012, floor * 3), keep: Math.max(0.008, floor * 2) };
    }

    push(rms: number): VadPhase {
        if (this.phase === "done" || this.phase === "nothing") return this.phase;
        const i = this.frames++;
        if (i < CALIBRATION_FRAMES) {
            // the first 100 ms after the press: how loud the room is (nobody speaks that fast)
            this.floor = this.floor < 0 ? rms : Math.min(this.floor, rms);
            this.floor = Math.min(this.floor, MAX_FLOOR);
            return this.phase;
        }
        const { start, keep } = this.thresholds();
        if (this.phase === "waiting") {
            // the floor follows quiet frames quickly and loud ones slowly (so speech does not raise it)
            this.floor += (rms < this.floor ? 0.3 : 0.02) * (Math.min(rms, this.floor * 2 + 0.001) - this.floor);
            this.floor = Math.min(this.floor, MAX_FLOOR);
            this.loudRun = rms > start ? this.loudRun + 1 : 0;
            if (this.loudRun >= this.ms(this.o.onsetMs)) {
                this.phase = "speech";
                this.start = Math.max(0, i - this.loudRun + 1 - this.ms(this.o.preRollMs));
                this.speechFrames = this.loudRun;
                this.lastLoud = i;
                this.quietRun = 0;
            } else if (this.endBy !== "release" && i + 1 >= this.ms(this.o.noSpeechMs)) {
                this.phase = "nothing";
            }
        } else if (rms > keep) {
            this.speechFrames++;
            this.lastLoud = i;
            this.quietRun = 0;
        } else {
            this.quietRun++;
            if (this.endBy === "pause" && this.quietRun >= this.ms(this.o.endSilenceMs)) {
                if (this.speechFrames >= this.ms(this.o.minSpeechMs)) this.finishAt();
                else this.reset(); // a cough or a bump: keep waiting for the sentence
            }
        }
        if (this.phase === "speech" && i + 1 - this.start >= this.ms(this.o.maxMs)) this.finishAt();
        return this.phase;
    }

    /** It was a tap on the button, not a hold: from now on the sentence ends like that */
    endOn(by: EndBy): void {
        this.endBy = by;
    }

    /** The button was released or pressed again: end now */
    finish(): VadPhase {
        if (this.phase === "speech" && this.speechFrames >= this.ms(this.o.minSpeechMs)) this.finishAt();
        else if (this.phase !== "done") this.phase = "nothing";
        return this.phase;
    }

    private finishAt(): void {
        this.phase = "done";
        this.end = Math.min(this.frames, this.lastLoud + 1 + this.ms(this.o.tailMs));
    }

    private reset(): void {
        this.phase = "waiting";
        this.loudRun = 0;
        this.quietRun = 0;
        this.speechFrames = 0;
    }
}

export function rms(frame: Float32Array): number {
    let sum = 0;
    for (let i = 0; i < frame.length; i++) sum += frame[i]! * frame[i]!;
    return frame.length ? Math.sqrt(sum / frame.length) : 0;
}

/** Float samples → 16-bit little-endian PCM, what the voice service's /stt takes */
export function toPcm16(samples: Float32Array): ArrayBuffer {
    const out = new DataView(new ArrayBuffer(samples.length * 2));
    for (let i = 0; i < samples.length; i++) {
        const v = Math.max(-1, Math.min(1, samples[i]!));
        out.setInt16(i * 2, Math.round(v < 0 ? v * 32768 : v * 32767), true);
    }
    return out.buffer;
}

/**
 * Brings microphone audio down to LISTEN_RATE when the browser would not open a 16 kHz audio context
 * (some phones only run at the hardware rate): each output sample is the average of the input samples
 * it covers, which also takes off most of what lies above the new Nyquist frequency.
 */
export class Downsampler {
    private readonly step: number;
    private acc = 0;
    private n = 0;
    private pos = 0;

    constructor(from: number, to: number = LISTEN_RATE) {
        this.step = from / to;
    }

    push(input: Float32Array): Float32Array {
        if (this.step <= 1) return input;
        const out = new Float32Array(Math.ceil((input.length + this.pos) / this.step) + 1);
        let k = 0;
        for (let i = 0; i < input.length; i++) {
            this.acc += input[i]!;
            this.n++;
            this.pos += 1;
            if (this.pos >= this.step) {
                out[k++] = this.acc / this.n;
                this.acc = 0;
                this.n = 0;
                this.pos -= this.step;
            }
        }
        return out.subarray(0, k);
    }
}

/** What the voice service's /stt answers */
export interface Heard {
    text: string;
    emotion: string | null;
    event: string | null;
    lang: string | null;
    seconds: number;
    ms: number;
}

/**
 * SenseVoice's emotion guess, in the words the chat prompt uses; nothing for neutral or unknown.
 * SAD is left out: SenseVoice calls most calm, quiet speech sad, and she would keep asking what is wrong.
 */
export function userEmotionFrom(tag: string | null | undefined): string | undefined {
    const words: Record<string, string> = {
        HAPPY: "开心",
        ANGRY: "生气",
        FEARFUL: "害怕",
        DISGUSTED: "厌烦",
        SURPRISED: "惊讶"
    };
    return tag ? words[tag.toUpperCase()] : undefined;
}

/**
 * Languages we talk to her in. When noise or a cough gets recognised, SenseVoice tends to call it
 * Japanese or Korean, so a sentence in those is taken as not heard.
 */
const SPOKEN = new Set(["zh", "en", "yue"]);

export function inSpokenLanguage(lang: string | null | undefined): boolean {
    return !lang || SPOKEN.has(lang.toLowerCase());
}

/** SenseVoice writes a few marks of its own; keep what a person would type */
export function cleanHeard(text: string): string {
    return text
        .replace(/<\|[^|]*\|>/g, "")
        .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
        .replace(/\s+/g, " ")
        .trim();
}
