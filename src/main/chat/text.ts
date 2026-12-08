// Text handling for replies: cutting the stream into sentences, reading the 〔情绪·动作〕 tags,
// and making the version of a sentence that the voice should read out.
import { type Action, type Emotion, isAction, isEmotion } from "../../shared/chat";
import { cleanDateTime, cleanTime, type LifeCommand, readMoodValue } from "../../shared/life";

// ---------- sentences ----------

const ENDERS = new Set(["。", "！", "？", "!", "?", "\n"]);
/** Closing marks that belong to the sentence they follow */
const CLOSERS = new Set(["」", "』", "”", "’", "\"", "'", "）", ")", "》", "】", "!", "！", "?", "？", "。"]);
const SOFT_BREAKS = ["，", "、", "；", ",", ";"];
/** A sentence longer than this is cut at its last comma so the voice can start sooner */
const MAX_SENTENCE = 60;
const MIN_SOFT_CUT = 16;

/**
 * Cuts streamed text into sentences as soon as each one is complete.
 * A tag (〔…〕) is never split, and closing quotes stay with their sentence.
 */
export class SentenceSplitter {
    private buf = "";

    push(delta: string): string[] {
        this.buf += delta;
        const out: string[] = [];
        for (;;) {
            const cut = this.findCut();
            if (cut < 0) break;
            const s = this.buf.slice(0, cut).trim();
            this.buf = this.buf.slice(cut);
            if (s) out.push(s);
        }
        return out;
    }

    flush(): string[] {
        const s = this.buf.trim();
        this.buf = "";
        return s ? [s] : [];
    }

    /** Index just after the end of the first complete sentence, or -1 */
    private findCut(): number {
        const b = this.buf;
        let inTag = false;
        for (let i = 0; i < b.length; i++) {
            const c = b[i]!;
            if (c === "〔") inTag = true;
            else if (c === "〕") inTag = false;
            if (inTag || !ENDERS.has(c)) continue;
            let j = i + 1;
            while (j < b.length && CLOSERS.has(b[j]!)) j++;
            // Wait for the next character: it might be another closer
            if (j === b.length && c !== "\n") return -1;
            return j;
        }
        if (!inTag && b.length > MAX_SENTENCE) {
            let best = -1;
            for (const mark of SOFT_BREAKS) best = Math.max(best, b.lastIndexOf(mark, MAX_SENTENCE));
            if (best >= MIN_SOFT_CUT) return best + 1;
        }
        return -1;
    }
}

// ---------- tags ----------

export interface ParsedSentence {
    /** Text without tags */
    display: string;
    emotion: Emotion | null;
    action: Action | null;
    goTo: string | null;
    /** True when the reply asks to stay silent (〔静默〕) */
    silent: boolean;
    /** She is teasing or laughing at you (〔轻笑·吐槽〕), counted so she doesn't do it every time */
    teased: boolean;
    /** She is telling you about what she saw on the web (〔思考·分享〕): the link goes under this sentence */
    shared: boolean;
    /** Things she asked the program to do: keep a reminder, a bedtime, focus time … */
    commands: LifeCommand[];
}

/** 〔…〕 can hold a reminder, so it may be long; other brackets are ordinary punctuation more often than tags */
const TAG_RE = /〔([^〔〕]{1,80})〕|[【［\[]([^〔〕【】［］\[\]]{1,24})[】］\]]/g;
const KEYED = /^(提醒|问|睡觉|专注|心情|去查)[=＝:：]\s*(.+)$/;
const FLAGS = new Set(["静默", "吐槽", "今晚不催", "分享", "换头像"]);

/** A "key=value" part of a tag as a command, or null when the value makes no sense */
function readCommand(key: string, value: string, now: Date): LifeCommand | null {
    if (key === "提醒" || key === "问") {
        // "2026-12-08 15:00 交作业": the time is the first two words (or one word with a T)
        const m = value.match(/^(\S+(?:\s+|T)\d{1,2}[:：]\d{2})\s*(.*)$/) ?? value.match(/^(\S+T\d{1,2}[:：]\d{2})\s*(.*)$/);
        const at = m ? cleanDateTime(m[1]!, now) : null;
        const text = m?.[2]?.trim().replace(/^[，,：:]\s*/, "") ?? "";
        if (!at || !text) return null;
        return { kind: key === "提醒" ? "remind" : "ask", at, text: text.slice(0, 60) };
    }
    if (key === "睡觉") {
        let weekday: string | null = null;
        let weekend: string | null = null;
        for (const piece of value.split(/[,，;；\s]+/).filter(Boolean)) {
            const m = piece.match(/^(工作日|平时|周末)?\s*(\d{1,2}[:：]\d{2})$/);
            const t = m ? cleanTime(m[2]!) : null;
            if (!t) continue;
            if (m![1] === "周末") weekend = t;
            else if (m![1]) weekday = t;
            else weekday = weekend = t;
        }
        return weekday || weekend ? { kind: "bedtime", weekday, weekend } : null;
    }
    if (key === "心情") return readMoodValue(value);
    if (key === "去查") {
        const topic = Array.from(value.trim()).slice(0, 40).join("");
        return topic ? { kind: "look_up", topic } : null;
    }
    if (key === "专注") {
        const minutes = Number(value.match(/\d+/)?.[0]);
        return Number.isFinite(minutes) && minutes >= 5 && minutes <= 240 ? { kind: "focus", minutes: Math.round(minutes) } : null;
    }
    return null;
}

/** Reads every tag in a sentence; the first emotion / action / destination found wins */
export function parseSentence(raw: string, furniture: readonly string[] | null, now: Date = new Date()): ParsedSentence {
    let emotion: Emotion | null = null;
    let action: Action | null = null;
    let goTo: string | null = null;
    let silent = false;
    let teased = false;
    let shared = false;
    const commands: LifeCommand[] = [];
    let sawTag = false;
    const display = raw
        .replace(TAG_RE, (whole, long: string | undefined, short: string | undefined) => {
            const inner = long ?? short ?? "";
            // A tag's parts are split by "·"; a reminder keeps its own spaces and commas
            const parts: string[] = [];
            for (const segment of inner.split(/[·・|｜]+/).map((p) => p.trim()).filter(Boolean)) {
                if (KEYED.test(segment)) parts.push(segment);
                else parts.push(...segment.split(/[、,，\s]+/).map((p) => p.trim()).filter(Boolean));
            }
            // Square brackets are also ordinary punctuation: only treat them as a tag if every part is known
            const known = parts.filter((p) => isEmotion(p) || isAction(p) || FLAGS.has(p) || /^去[=＝:：]/.test(p) || KEYED.test(p));
            if (known.length === 0 || (long === undefined && known.length !== parts.length)) return whole;
            sawTag = true;
            for (const p of parts) {
                const keyed = p.match(KEYED);
                if (p === "静默") silent = true;
                else if (p === "吐槽") teased = true;
                else if (p === "分享") shared = true;
                else if (p === "换头像") {
                    if (!commands.some((c) => c.kind === "new_avatar")) commands.push({ kind: "new_avatar" });
                }
                else if (p === "今晚不催") commands.push({ kind: "skip_tonight" });
                else if (keyed) {
                    const c = readCommand(keyed[1]!, keyed[2]!.trim(), now);
                    if (c) commands.push(c);
                } else if (!emotion && isEmotion(p)) emotion = p;
                else if (!action && isAction(p)) action = p;
                else if (!goTo && /^去[=＝:：]/.test(p)) {
                    const place = p.slice(2).trim();
                    if (furniture?.includes(place)) goTo = place;
                }
            }
            return "";
        })
        .replace(/\s+/g, " ")
        .trim();
    // a mood takes the face of the sentence she set it in
    for (const c of commands) if (c.kind === "mood" && !c.face) c.face = emotion;
    return { display: sawTag ? display : raw.trim(), emotion, action, goTo, silent, teased, shared, commands };
}

/** Replies (raw, with tags) in which she was teasing */
export function teasedIn(raw: string): boolean {
    return /〔[^〔〕]*吐槽[^〔〕]*〕/.test(raw);
}

// ---------- the text the voice reads ----------

const STAGE_DIRECTIONS = /[（(][^（）()]{0,40}[）)]|\*[^*]{1,40}\*/g;
const EMOJI = /\p{Extended_Pictographic}|️|‍/gu;
const DECORATIONS = /[～~♪♫♬★☆♡♥❤✧✦◆◇■□●○※→←↑↓^_]/g;

/** The sentence without stage directions in brackets, emoji and decorative symbols (ellipses stay) */
export function toSpeakText(display: string): string {
    return display.replace(STAGE_DIRECTIONS, "").replace(EMOJI, "").replace(DECORATIONS, "").replace(/\s+/g, " ").trim();
}

/** Cuts a sentence at the point the voice had reached, for the chat log when she is interrupted */
export function cutAt(text: string, charIndex: number): string {
    const chars = Array.from(text);
    if (charIndex >= chars.length) return text;
    return chars.slice(0, Math.max(0, charIndex)).join("") + "……";
}
