// Types and pure helpers shared by the main process, the pet window and the tests for her voice.

import type { EarsStatus } from "./wake";

/** Where the voice model runs: the Mac's GPU (Metal) or its CPU */
export type VoiceDevice = "cpu" | "mps";

/**
 * The language she speaks in, each with its own voice: "zh" = Chinese (张琦's voice), "en" = English (Rae Lim's,
 * the English dub). English: her replies, her pre-made lines and what she says first are in English; the app,
 * her memory and her diary stay Chinese. Both voices are Richopera's community models
 */
export type VoiceLanguage = "zh" | "en";

export const VOICE_LANGUAGES: { value: VoiceLanguage; label: string }[] = [
    { value: "zh", label: "中文（张琦）" },
    { value: "en", label: "English（Rae Lim）" }
];

export interface VoiceSettings {
    /** Her voice on/off. Off: lines show as text bubbles only and the voice service is not started */
    enabled: boolean;
    /** 「她说的语言」: the voice she speaks with and the language of what she says */
    language: VoiceLanguage;
    /** Playback volume, 0..1 */
    volume: number;
    device: VoiceDevice;
    /** BERT gives more natural Chinese intonation at some speed cost */
    bert: boolean;
    /** Global shortcut that starts listening to you (Electron accelerator syntax; "" = none) */
    listenHotkey: string;
    /**
     * How a spoken sentence ends: "press" = press the shortcut or the mic button again (pauses never
     * cut you off); "pause" = by itself after `listenPause` seconds of quiet
     */
    listenEnd: ListenEnd;
    /** Seconds of quiet that end a sentence in "pause" mode */
    listenPause: number;
    /**
     * Names to spell right in what she hears, as typed in the settings: one per line (or comma), or
     * "heard=word". Her name and a few others are built in (voice-service/phrolova_voice/terms.py)
     */
    sttWords: string;
    /**
     * Tell her how you sounded: laughing, coughing, a catch in your voice (SenseVoice's tags), and, once it
     * knows how you usually sound, when you sound different (slower, lower, quieter…). All measured on this Mac
     */
    hearTone: boolean;
    /** A second opinion on emotion from emotion2vec+ (about 1.1 GB to download, about 1 GB of memory) */
    emotionModel: boolean;
    /**
     * 「常开耳朵」: the microphone stays on and saying 「弗洛洛」 starts listening, as the shortcut does. Needs his
     * voiceprint: what is said after her name reaches her only if it sounds like him
     */
    ears: boolean;
    /** How easily her name wakes her: "high" hears it more often, and by mistake more often */
    earsSensitivity: WakeSensitivity;
}

export type WakeSensitivity = "low" | "normal" | "high";
export const WAKE_SENSITIVITIES: { value: WakeSensitivity; label: string }[] = [
    { value: "low", label: "不太灵（少误叫醒）" },
    { value: "normal", label: "正常" },
    { value: "high", label: "灵敏（远一点也听得到）" }
];

export const STT_WORDS_MAX = 3000;

/** Spelt right without being listed (the same list as BUILT_IN in voice-service/phrolova_voice/terms.py) */
export const STT_BUILT_IN_WORDS = ["弗洛洛", "Breeze", "残星会", "黑海岸", "卡提希娅", "坎特蕾拉", "珂莱塔"];

export type ListenEnd = "press" | "pause";

export const LISTEN_PAUSES = [1, 1.5, 2, 3];

/**
 * Breeze picked CPU with BERT after listening to the speed-test recordings (2026-12-06).
 * Listening ends on a second press: with the first version (0.6 s pause) a pause mid-sentence sent it.
 */
export const DEFAULT_VOICE: VoiceSettings = {
    enabled: true,
    language: "zh",
    volume: 0.7,
    device: "cpu",
    bert: true,
    listenHotkey: "Alt+Shift+Space",
    listenEnd: "press",
    listenPause: 1.5,
    sttWords: "",
    hearTone: true,
    emotionModel: false,
    ears: false,
    earsSensitivity: "normal"
};

export const VOLUME_PRESETS: { label: string; volume: number }[] = [
    { label: "小", volume: 0.4 },
    { label: "中", volume: 0.7 },
    { label: "大", volume: 1 }
];

export function normalizeVoice(raw: unknown): VoiceSettings {
    const r = raw && typeof raw === "object" ? (raw as Partial<Record<keyof VoiceSettings, unknown>>) : {};
    const volume = Number(r.volume);
    const pause = typeof r.listenPause === "number" && Number.isFinite(r.listenPause) ? r.listenPause : null;
    return {
        enabled: typeof r.enabled === "boolean" ? r.enabled : DEFAULT_VOICE.enabled,
        language: r.language === "en" || r.language === "zh" ? r.language : DEFAULT_VOICE.language,
        volume: Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : DEFAULT_VOICE.volume,
        device: r.device === "mps" || r.device === "cpu" ? r.device : DEFAULT_VOICE.device,
        bert: typeof r.bert === "boolean" ? r.bert : DEFAULT_VOICE.bert,
        listenHotkey: typeof r.listenHotkey === "string" ? r.listenHotkey.trim().slice(0, 60) : DEFAULT_VOICE.listenHotkey,
        listenEnd: r.listenEnd === "pause" || r.listenEnd === "press" ? r.listenEnd : DEFAULT_VOICE.listenEnd,
        listenPause: pause === null ? DEFAULT_VOICE.listenPause : Math.round(Math.min(5, Math.max(0.6, pause)) * 10) / 10,
        sttWords: typeof r.sttWords === "string" ? r.sttWords.slice(0, STT_WORDS_MAX) : DEFAULT_VOICE.sttWords,
        hearTone: typeof r.hearTone === "boolean" ? r.hearTone : DEFAULT_VOICE.hearTone,
        emotionModel: typeof r.emotionModel === "boolean" ? r.emotionModel : DEFAULT_VOICE.emotionModel,
        ears: typeof r.ears === "boolean" ? r.ears : DEFAULT_VOICE.ears,
        earsSensitivity: WAKE_SENSITIVITIES.some((s) => s.value === r.earsSensitivity)
            ? (r.earsSensitivity as WakeSensitivity)
            : DEFAULT_VOICE.earsSensitivity
    };
}

/**
 * off            her voice is switched off in the menu
 * no-uv          uv (the Python runner) is not installed
 * not-installed  the voice files have not been downloaded yet
 * installing     downloading the voice files
 * starting       the service process is starting (first start also installs its Python packages)
 * loading        the service is up and loading the model
 * ready          she can speak
 * error          something failed; `message` says what
 */
export type VoiceState = "off" | "no-uv" | "not-installed" | "installing" | "starting" | "loading" | "ready" | "error";

/**
 * Speech recognition, which runs in the same service:
 * off (service not running), missing / downloading (its model), loading, ready, error
 */
export type SttState = "off" | "missing" | "downloading" | "loading" | "ready" | "error";

export interface VoiceStatus {
    state: VoiceState;
    message?: string;
    /** Whether she can listen (speech recognition in the voice service) */
    stt: SttState;
    /** The voiceprint model (same states as speech recognition; "off" while the service is not running) */
    speaker?: SttState;
    /** Why the voiceprint model failed (the service's words, in English), when speaker is "error" */
    speakerError?: string;
    /** emotion2vec+ when 「更准地听情绪」 is on ("off" otherwise) */
    emotion2?: SttState;
    /** His voiceprint, if he recorded one (only when it was recorded, never the numbers) */
    voiceprint?: { at: string; clips: number } | null;
    /** How much of his usual voice she has learnt (from the Mac's microphone) */
    hearing?: { samples: number; days: number; ready: boolean };
    /** False when the listening shortcut could not be registered (another app has it) */
    listenHotkeyOk?: boolean;
    /** 「常开耳朵」, when it is switched on */
    ears?: EarsStatus;
    /** Only when ready: where the pet window sends speech requests */
    endpoint?: { url: string; token: string };
    settings: VoiceSettings;
}

/** Sentences he reads to record his voiceprint; NEED_CLIPS of them must come out clear */
export const ENROL_LINES = [
    "今天的天气还不错，适合出去走走。",
    "我想听一首安静一点的钢琴曲。",
    "弗洛洛，你今天过得怎么样？",
    "晚上早点休息，明天还要早起。",
    "这本书我已经看了一半了。",
    "帮我记一下，下周三下午三点开会。",
    "窗外好像下雨了，声音很好听。",
    "我们一起把这首曲子听完吧。"
];
export const NEED_CLIPS = 6;

/** What went wrong with the voiceprint model, in his words, from the service's (English) reason */
export function voiceprintTrouble(error: string | undefined): string {
    const e = error ?? "";
    if (/could not download/i.test(e)) {
        // every source answered but the files didn't match: not a network problem
        const reached = !/(Connection|Timeout|timed out|SSL|HTTPError|ProxyError|resolve|refused|unreachable)/i.test(e);
        return reached && /checksum/i.test(e) ? "声纹模型下载下来的文件不对" : "声纹模型没下载下来，可能是连不上下载的网站";
    }
    if (/Protobuf|onnx|load model|failed to load/i.test(e)) return "声纹模型的文件坏了，已经删掉，再试会重新下载";
    return "声纹模型出错了";
}

/** How you usually sound is compared with only after this many sentences, over this many days */
export const HEAR_NEED_SAMPLES = 30;
export const HEAR_NEED_DAYS = 3;

/** One step of recording his voiceprint, and what came of it */
export type EnrolStep = { kind: "start" } | { kind: "clip"; pcm: ArrayBuffer } | { kind: "finish" } | { kind: "cancel" };

export interface EnrolReply {
    ok: boolean;
    /** Clear sentences so far, and how many are needed */
    count: number;
    need: number;
    /** When not ok: too-short (say it again), not-ready / downloading (the voiceprint model), too-few, inconsistent, no-encryption, … */
    why?: string;
    /** The voiceprint was saved */
    done?: boolean;
}

/** The mouth shape of one spoken unit: the MMD vowel morphs, or "n" for a closed hum */
export type Viseme = "a" | "i" | "u" | "e" | "o" | "n";

/** One spoken unit (a Chinese character or a word) with its timing, from the voice service */
export interface SpokenUnit {
    seq: number;
    /** Position in the text that was sent: [index, endIndex) */
    index: number;
    endIndex: number;
    text: string;
    /** Seconds from the start of the audio */
    start: number;
    end: number;
    viseme: Viseme | null;
    /** b / p / m: the lips meet at the start */
    closeFirst: boolean;
}

/** One line of the /tts/stream response */
export type StreamMessage =
    | { type: "audio"; sampleRate: number; pcm: string; subtitles: SpokenUnit[] }
    | { type: "end"; audioSeconds: number; firstAudioMs: number | null; totalMs: number }
    | { type: "error"; message: string };

/** Split newline-delimited JSON: complete lines are parsed, the unfinished tail is returned for next time */
export function splitNdjson(buffer: string): { messages: StreamMessage[]; rest: string } {
    const parts = buffer.split("\n");
    const rest = parts.pop() ?? "";
    const messages: StreamMessage[] = [];
    for (const line of parts) {
        const trimmed = line.trim();
        if (trimmed) messages.push(JSON.parse(trimmed) as StreamMessage);
    }
    return { messages, rest };
}

/** base64 16-bit little-endian PCM → float samples in [-1, 1] */
export function decodePcm16(base64: string): Float32Array<ArrayBuffer> {
    const bin = atob(base64);
    const n = bin.length >> 1;
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
        let v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8);
        if (v >= 0x8000) v -= 0x10000;
        out[i] = v / 32768;
    }
    return out;
}

/** How much of the text to show once the units up to `spokenEnd` have been heard: punctuation right after comes along */
export function revealedLength(text: string, spokenEnd: number): number {
    let n = Math.min(Math.max(spokenEnd, 0), text.length);
    while (n < text.length && !/[\p{L}\p{N}]/u.test(text[n]!)) n++;
    return n;
}

/**
 * Maps time in the audio stream to time on the audio clock. Chunks normally play back to back, but if one
 * arrives late it starts later than planned, and everything after it shifts by the gap.
 */
export class StreamTimeline {
    private chunks: { streamStart: number; clockStart: number; duration: number }[] = [];
    private streamEnd = 0;

    /** Record a chunk of `duration` seconds that starts playing at `clockStart` */
    add(duration: number, clockStart: number): void {
        this.chunks.push({ streamStart: this.streamEnd, clockStart, duration });
        this.streamEnd += duration;
    }

    get duration(): number {
        return this.streamEnd;
    }

    /** When the first chunk starts on the audio clock (null before any chunk) */
    get clockStart(): number | null {
        return this.chunks[0]?.clockStart ?? null;
    }

    /** When the last chunk ends on the audio clock (null before any chunk) */
    get clockEnd(): number | null {
        const last = this.chunks[this.chunks.length - 1];
        return last ? last.clockStart + last.duration : null;
    }

    /** Stream time being heard at audio-clock time `clock` (held at a chunk's end during a gap) */
    streamTimeAt(clock: number): number {
        let t = 0;
        for (const c of this.chunks) {
            if (clock < c.clockStart) break;
            t = c.streamStart + Math.min(clock - c.clockStart, c.duration);
        }
        return t;
    }
}

/** Even timing for a line said without sound: one unit per character, mouth closed */
export function silentUnits(text: string, seconds: number): SpokenUnit[] {
    const chars = Array.from(text);
    const units: SpokenUnit[] = [];
    let index = 0;
    chars.forEach((ch, i) => {
        const start = (seconds * i) / chars.length;
        const end = (seconds * (i + 1)) / chars.length;
        units.push({ seq: i, index, endIndex: index + ch.length, text: ch, start, end, viseme: null, closeFirst: false });
        index += ch.length;
    });
    return units;
}
