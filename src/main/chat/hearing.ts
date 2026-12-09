// What she hears in your voice besides the words, put into a line of her <context>: an emotion (only when
// the recogniser, and emotion2vec+ if it is on, agree), a laugh, a cough or a catch in your voice, whether it
// sounded like you at all (your voiceprint), and, once it knows how you usually sound, how this sentence was
// different (slower, lower, quieter, more pauses).
//
// "How you usually sound" is a few numbers per sentence (pitch, pitch spread, loudness, syllables a second,
// share of pauses), the latest 300 kept in userData/voice-tone.json, separately for the Mac's microphone and
// the phone's (they hear you differently). Nothing is compared until there are 30 sentences from 3 days.
// No audio is ever kept. Pure Node, no Electron: the tests use it directly.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { type Emotion2, type HeardVoice, userEmotionFrom, type VoiceTone } from "../../shared/listen";
import type { ChatSource } from "../../shared/chat";
import { HEAR_NEED_DAYS, HEAR_NEED_SAMPLES } from "../../shared/voice";
import { dayKey } from "./memory";

/** Sentences shorter than this (seconds of speech) are neither learnt from nor compared */
export const MIN_SPEECH_S = 1.5;
export const NEED_SAMPLES = HEAR_NEED_SAMPLES;
export const NEED_DAYS = HEAR_NEED_DAYS;
export const KEEP_SAMPLES = 300;

export type HearDevice = "mac" | "phone";

export function deviceOf(source: ChatSource): HearDevice {
    return source === "phone" || source === "call" ? "phone" : "mac";
}

/** One sentence's numbers */
export interface ToneSample {
    day: string;
    loud: number;
    /** Hz */
    pitch: number | null;
    /** semitones */
    range: number | null;
    /** syllables a second of speech */
    rate: number | null;
    /** share of the time between the first and the last word that was pauses, 0..1 */
    pause: number;
}

/** Roughly how many syllables: a Chinese character is one, an English word about one and a half */
export function syllables(text: string): number {
    const han = (text.match(/[\p{Script=Han}]/gu) ?? []).length;
    const words = (text.match(/[A-Za-z]+(?:'[A-Za-z]+)?/g) ?? []).length;
    const digits = (text.match(/\d/g) ?? []).length;
    return han + Math.round(words * 1.5) + digits;
}

export function sampleFrom(tone: VoiceTone | null, text: string, day: string): ToneSample | null {
    if (!tone || tone.speech < MIN_SPEECH_S) return null;
    const n = syllables(text);
    const total = tone.speech + tone.pauseSeconds;
    return {
        day,
        loud: tone.loud,
        pitch: tone.pitch,
        range: tone.range,
        rate: n >= 4 ? Math.round((n / tone.speech) * 100) / 100 : null,
        pause: total > 0 ? Math.round((tone.pauseSeconds / total) * 1000) / 1000 : 0
    };
}

function median(xs: number[]): number {
    const s = [...xs].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Median and a robust spread (scaled median absolute deviation), never below `floor` */
function centre(xs: number[], floor: number): { mid: number; spread: number } {
    const mid = median(xs);
    return { mid, spread: Math.max(floor, 1.4826 * median(xs.map((x) => Math.abs(x - mid)))) };
}

/** How far off usual a value must be: this many spreads, and at least the minimum difference */
const Z = 1.5;

/**
 * How this sentence differed from how you usually sound, in a few words each; [] when it didn't, or when
 * there isn't enough to go on yet
 */
export function differences(s: ToneSample, usual: ToneSample[]): string[] {
    if (usual.length < NEED_SAMPLES || new Set(usual.map((u) => u.day)).size < NEED_DAYS) return [];
    const out: string[] = [];
    const st = (hz: number, ref: number): number => 12 * Math.log2(hz / ref);
    const compare = (xs: number[], x: number | null, floor: number, min: number): number => {
        if (x === null || xs.length < NEED_SAMPLES / 2) return 0;
        const c = centre(xs, floor);
        const d = x - c.mid;
        return Math.abs(d) >= min && Math.abs(d) >= Z * c.spread ? Math.sign(d) : 0;
    };
    const rates = usual.map((u) => u.rate).filter((x): x is number => x !== null);
    const rate = compare(rates, s.rate, 0.3, s.rate !== null ? 0.2 * median(rates.length ? rates : [s.rate]) : 0);
    if (rate > 0) out.push("说得比平时快");
    if (rate < 0) out.push("说得比平时慢");
    const pitches = usual.map((u) => u.pitch).filter((x): x is number => x !== null);
    if (pitches.length && s.pitch !== null) {
        const ref = median(pitches);
        const p = compare(
            pitches.map((x) => st(x, ref)),
            st(s.pitch, ref),
            1,
            2
        );
        if (p > 0) out.push("声音比平时高");
        if (p < 0) out.push("声音比平时低沉");
    }
    const ranges = usual.map((u) => u.range).filter((x): x is number => x !== null);
    const r = compare(ranges, s.range, 0.8, 1.5);
    if (r < 0) out.push("语调比平时平，没什么起伏");
    if (r > 0) out.push("语调起伏比平时大");
    const l = compare(
        usual.map((u) => u.loud),
        s.loud,
        2,
        5
    );
    if (l > 0) out.push("比平时大声");
    if (l < 0) out.push("比平时小声");
    const pz = compare(
        usual.map((u) => u.pause),
        s.pause,
        0.05,
        0.15
    );
    if (pz > 0) out.push("停顿比平时多");
    return out;
}

const SECOND: Record<string, string> = {
    angry: "生气",
    disgusted: "厌烦",
    fearful: "害怕",
    happy: "开心",
    sad: "难过",
    surprised: "惊讶"
};

/** SenseVoice's tag in the same words (SAD included: it only counts when emotion2vec+ agrees) */
function senseWord(tag: string | null): string | undefined {
    return tag?.toUpperCase() === "SAD" ? "难过" : userEmotionFrom(tag);
}

/**
 * The emotion she is told about. With emotion2vec+ on, only when both models hear the same one (then sadness
 * too, which SenseVoice alone hears in any calm, quiet voice); without it, SenseVoice's guess as before.
 */
export function emotionWord(senseVoice: string | null, second: Emotion2 | null): string | undefined {
    if (!second) return userEmotionFrom(senseVoice);
    const word = SECOND[second.label];
    if (!word || second.score < 0.45) return undefined;
    return senseWord(senseVoice) === word ? word : undefined;
}

const EVENTS: Record<string, string> = {
    laughter: "说着说着笑了",
    cry: "声音里带着哭腔",
    cough: "咳嗽了",
    sneeze: "打了个喷嚏",
    breath: "呼吸声很重，像在叹气"
};

export function eventWords(event: string | null): string | undefined {
    return event ? EVENTS[event.toLowerCase()] : undefined;
}

/** The lines for her <context> */
export function voiceLines(v: HeardVoice, diffs: string[], opts: { tone: boolean }): string[] {
    const lines: string[] = [];
    if (v.speaker?.verdict === "other") {
        lines.push("这句话听声音不像对方本人（和对方录过的声纹对不上：可能是别人在说，也可能听错了）。");
    }
    const parts: string[] = [];
    const emotion = emotionWord(v.emotion, v.emotion2);
    if (emotion) parts.push(`语气${emotion}`);
    if (opts.tone) {
        const event = eventWords(v.event);
        if (event) parts.push(event);
        if (diffs.length) parts.push(`和对方平时说话比：${diffs.join("、")}`);
    }
    if (parts.length) lines.push(`对方是开口说的，听起来：${parts.join("；")}。（程序从声音里估的，不一定准）`);
    return lines;
}

interface State {
    v: 1;
    samples: Record<HearDevice, ToneSample[]>;
}

export interface HearingStatus {
    samples: number;
    days: number;
    ready: boolean;
}

export class Hearing {
    private state: State | null = null;

    constructor(
        private readonly path: string,
        private readonly now: () => Date = () => new Date(),
        private readonly log: (m: string) => void = () => undefined
    ) {}

    private load(): State {
        if (this.state) return this.state;
        let s: State = { v: 1, samples: { mac: [], phone: [] } };
        try {
            if (existsSync(this.path)) {
                const raw = JSON.parse(readFileSync(this.path, "utf8")) as Partial<State>;
                const list = (x: unknown): ToneSample[] => (Array.isArray(x) ? (x as ToneSample[]).filter((t) => t && typeof t.loud === "number" && typeof t.day === "string") : []);
                s = { v: 1, samples: { mac: list(raw.samples?.mac), phone: list(raw.samples?.phone) } };
            }
        } catch (err) {
            this.log(`[听] 读不了平时的声音：${(err as Error).message}`);
        }
        this.state = s;
        return s;
    }

    private save(): void {
        if (!this.state) return;
        try {
            mkdirSync(dirname(this.path), { recursive: true });
            writeFileSync(this.path + ".tmp", JSON.stringify(this.state), "utf8");
            renameSync(this.path + ".tmp", this.path);
        } catch (err) {
            this.log(`[听] 存不了平时的声音：${(err as Error).message}`);
        }
    }

    /**
     * A spoken message came in: the lines for her context. With `tone` on, the sentence is compared with how you
     * usually sound and then learnt from (unless the voiceprint says it wasn't you)
     */
    hear(text: string, v: HeardVoice, source: ChatSource, tone: boolean): string[] {
        let diffs: string[] = [];
        if (tone) {
            const device = deviceOf(source);
            const sample = sampleFrom(v.tone, text, dayKey(this.now()));
            if (sample) {
                const list = this.load().samples[device];
                diffs = differences(sample, list);
                if (v.speaker?.verdict !== "other" && v.speaker?.verdict !== "unsure") {
                    list.push(sample);
                    if (list.length > KEEP_SAMPLES) list.splice(0, list.length - KEEP_SAMPLES);
                    this.save();
                }
            }
        }
        return voiceLines(v, diffs, { tone });
    }

    status(device: HearDevice = "mac"): HearingStatus {
        const list = this.load().samples[device];
        const days = new Set(list.map((s) => s.day)).size;
        return { samples: list.length, days, ready: list.length >= NEED_SAMPLES && days >= NEED_DAYS };
    }

    forget(): void {
        this.state = { v: 1, samples: { mac: [], phone: [] } };
        rmSync(this.path, { force: true });
    }
}
