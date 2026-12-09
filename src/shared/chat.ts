// Types shared by the chat core (main process), the pet window, the chat windows, and later the voice
// and "home" features. Everything here is plain data so it can cross IPC.
import type { HeardVoice, SpeakerVerdict } from "./listen.ts";

/** The emotions Claude may tag a sentence with; each maps to facial morphs on the pet */
export const EMOTIONS = ["平静", "微笑", "轻笑", "害羞", "不悦", "惊讶", "哀伤", "思考"] as const;
export type Emotion = (typeof EMOTIONS)[number];

/** Actions Claude may tag a sentence with. 点头 / 摇头 / 歪头 / 别过脸 are done with head bones; the rest need VMD motions */
export const ACTIONS = ["点头", "摇头", "歪头", "别过脸", "抬手指挥", "抱臂", "行礼"] as const;
export type Action = (typeof ACTIONS)[number];

/** Where a message came from: the pet's input bar, her home, a voice message on the Mac, or the phone */
/** Where a message came from: the pet's input bar, her home, speaking at the Mac, typing on the phone, a video call */
export type ChatSource = "pet" | "home" | "voice" | "phone" | "call";
export type InterruptReason = "user_speaking" | "new_message" | "manual";
/** done = finished; interrupted; budget = daily spending cap reached (a local line was shown);
 *  silent = she chose not to speak first; error = an `error` event came right before */
export type EndReason = "done" | "interrupted" | "budget" | "silent" | "error";
export type PlaybackPhase = "start" | "progress" | "end";

export interface SendMeta {
    /** Emotion the speech recogniser heard in the user's voice (a hint, not a fact); older pages send only this */
    userEmotion?: string;
    /** A spoken message: how it sounded and whose voice it was (put into words by src/main/chat/hearing.ts) */
    voice?: HeardVoice;
}

/** What the "home" feature tells the chat core about where she is; null fields = not at home */
export interface ChatContext {
    place: string | null;
    furniture: string[] | null;
}

/** Voice playback progress, reported by the voice feature and re-broadcast to every window */
export interface Playback {
    turnId: number;
    index: number;
    phase: PlaybackPhase;
    /** Position in the sentence's `speak` text */
    charIndex?: number;
}

export type ChatEvent =
    | { type: "user"; text: string; source: ChatSource; speaker?: SpeakerVerdict }
    /** `source`: where the message she is answering came from (null when she speaks first) */
    | { type: "start"; turnId: number; proactive: boolean; source: ChatSource | null }
    | {
          type: "sentence";
          turnId: number;
          /** 0-based; (turnId, index) is unique */
          index: number;
          /** Text to show: tags removed */
          display: string;
          /** Text to speak: also without stage directions in brackets, emoji and decorative symbols */
          speak: string;
          emotion: Emotion;
          action: Action | null;
          /** A furniture name from the latest setContext, or null */
          goTo: string | null;
      }
    | ({ type: "playback" } & Playback)
    /** She told you about something she read on the web: a link card under her words */
    | { type: "share"; turnId: number; title: string; url: string; source: string }
    | { type: "end"; turnId: number; reason: EndReason }
    | { type: "error"; turnId: number; message: string; fallbackLine: string };

export type ChatModelId = "claude-sonnet-5-5" | "claude-opus-5-5" | "claude-haiku-5-5";
/** Models that can fold conversations into memory: the chat models, plus Fable (too slow to start talking) */
export type MemoryModelId = ChatModelId | "claude-fable-5-2";
export type ModelId = MemoryModelId;

export const CHAT_MODELS: { id: ChatModelId; label: string; note: string }[] = [
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5（推荐）", note: "开口最快，中文角色扮演够好" },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5", note: "更细腻，开口慢一些，费用约 2 倍" },
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", note: "最便宜，角色味道弱" }
];

export const MEMORY_MODELS: { id: MemoryModelId; label: string; note: string }[] = [
    { id: "claude-opus-5-5", label: "Claude Opus 5.5（推荐）", note: "Opus：细腻，整理一次约 0.1–0.2 美元。" },
    { id: "claude-fable-5-2", label: "Claude Fable 5.2", note: "Fable：推测和日记最细腻，整理一次约 0.3–0.55 美元，是 Opus 的 2–3 倍。" },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", note: "Sonnet：便宜一半，推测和日记粗一些。" },
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", note: "Haiku：最便宜，不推荐，记忆会很简略。" }
];

/**
 * Before she speaks first on her own (startup, you coming back, late at night, something she noticed, 陪你看), a cheaper
 * model thinks it over as her: does she want to say anything? Only a "yes" calls the chat model. "off" = no such step.
 */
export type JudgeModelId = "off" | "claude-haiku-5-5" | "claude-sonnet-5-5";

export const JUDGE_MODELS: { id: JudgeModelId; label: string; note: string }[] = [
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5（推荐）", note: "想一次不到 1 美分。" },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", note: "判断更像她，想一次约 3–5 美分。" },
    { id: "off", label: "不先想，直接用聊天模型", note: "每个时机都直接问聊天模型，她不想说也照样花钱。" }
];

export interface ChatSettings {
    /** Model for talking */
    model: ChatModelId;
    /** Model for folding conversations into memory (one call per conversation, so a slower, finer model is fine) */
    memoryModel: MemoryModelId;
    /** Let her speak first: at startup, when you come back, late at night */
    proactive: boolean;
    /** Global shortcut that opens the input bar (Electron accelerator syntax) */
    hotkey: string;
    /** Stop calling Claude for the rest of the day once this much (USD) has been spent */
    dailyBudgetUsd: number;
    /** Which model first decides, as her, whether she wants to speak first (see JudgeModelId) */
    proactiveJudge: JudgeModelId;
}

export const DEFAULT_CHAT_SETTINGS: ChatSettings = {
    model: "claude-sonnet-5-5",
    memoryModel: "claude-opus-5-5",
    proactive: true,
    hotkey: "Alt+Space",
    dailyBudgetUsd: 5,
    proactiveJudge: "claude-haiku-5-5"
};

/** One line in a day's chat log (聊天记录/YYYY-MM-DD.jsonl) */
export interface LogEntry {
    /** ISO time */
    t: string;
    role: "user" | "assistant" | "event";
    /** What was shown / said (no tags) */
    text: string;
    /** Assistant only: the reply as Claude wrote it, tags included */
    raw?: string;
    source?: ChatSource;
    interrupted?: boolean;
    proactive?: boolean;
    /** Assistant only: links she shared in this reply (shown as cards under it) */
    links?: { title: string; url: string; source: string }[];
    /** Event only: time you two spent together, which her memory keeps even when nothing was said */
    together?: TogetherKind;
}

/** Time spent together: a visit to her study, a stretch of focus time she kept you company through */
export type TogetherKind = "study" | "focus";

/**
 * Whether entries not yet in her memory are worth a call to fold them in: something you said, or time you spent
 * together (her own lines and other events alone teach her nothing new)
 */
export function worthRemembering(entries: readonly LogEntry[]): boolean {
    return entries.some((e) => e.role === "user" || (e.role === "event" && !!e.together));
}

export interface HistoryDay {
    day: string;
    entries: LogEntry[];
}

/** What a call was for, in the spending ledger (chat-usage.json) */
export type SpendPurpose = "reply" | "proactive" | "judge" | "memory" | "outing" | "lookup" | "vision" | "avatar";

export const SPEND_PURPOSES: { id: SpendPurpose; label: string }[] = [
    { id: "reply", label: "回你的话" },
    { id: "proactive", label: "她主动开口" },
    { id: "judge", label: "想要不要开口" },
    { id: "vision", label: "看画面" },
    { id: "memory", label: "整理记忆" },
    { id: "outing", label: "出门上网" },
    { id: "lookup", label: "去查东西" },
    { id: "avatar", label: "挑头像" }
];

/** One purpose's spending on one day */
export interface SpendLine {
    purpose: SpendPurpose;
    /** Calls made (an outing counts once, however many requests it took) */
    calls: number;
    usd: number;
    /** Calls per model */
    models: Partial<Record<ModelId, number>>;
    tokens: { input: number; cacheWrite: number; cacheRead: number; output: number };
}

export interface ChatStatus {
    hasKey: boolean;
    /** Where the key comes from */
    keySource: "saved" | "env" | "fake" | null;
    settings: ChatSettings;
    todayUsd: number;
    monthUsd: number;
    /** Today's spending by purpose, biggest first (lines with nothing spent are left out) */
    todaySpend: SpendLine[];
    memoryDir: string;
    /** False when the shortcut could not be registered (taken by another app) */
    hotkeyOk: boolean;
}

export function isEmotion(s: string): s is Emotion {
    return (EMOTIONS as readonly string[]).includes(s);
}

export function isAction(s: string): s is Action {
    return (ACTIONS as readonly string[]).includes(s);
}

/** What the speech bubble shows: the pet sends it to the main process, which passes it to the bubble window */
export interface BubbleState {
    text: string;
    show: boolean;
    /** The "……" while she is thinking */
    thinking: boolean;
    /** The pet is fading out (hiding) */
    faded: boolean;
}

/**
 * Where her mouth is in the pet window (CSS pixels from its top-left corner), and how far to the side of it
 * the bubble's tail stops so the bubble stays clear of her face and hair
 */
export interface HeadAnchor {
    x: number;
    y: number;
    r: number;
}

/** Which side of her head the bubble is on (as seen on screen) */
export type BubbleSide = "left" | "right";
