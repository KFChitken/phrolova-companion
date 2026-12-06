// Text handling for replies: cutting the stream into sentences, reading the 〔情绪·动作〕 tags,
// and making the version of a sentence that the voice should read out.
import { type Action, type Emotion, isAction, isEmotion } from "../../shared/chat";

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
}

const TAG_RE = /[〔【［\[]([^〔〕【】［］\[\]]{1,24})[〕】］\]]/g;

/** Reads every tag in a sentence; the first emotion / action / destination found wins */
export function parseSentence(raw: string, furniture: readonly string[] | null): ParsedSentence {
    let emotion: Emotion | null = null;
    let action: Action | null = null;
    let goTo: string | null = null;
    let silent = false;
    let sawTag = false;
    const display = raw
        .replace(TAG_RE, (whole, inner: string) => {
            const parts = inner
                .split(/[·・|｜、,，\s]+/)
                .map((p) => p.trim())
                .filter(Boolean);
            // Square brackets are also ordinary punctuation: only treat them as a tag if every part is known
            const known = parts.filter((p) => isEmotion(p) || isAction(p) || p === "静默" || /^去[=＝:：]/.test(p));
            if (known.length === 0 || (whole[0] !== "〔" && known.length !== parts.length)) return whole;
            sawTag = true;
            for (const p of parts) {
                if (p === "静默") silent = true;
                else if (!emotion && isEmotion(p)) emotion = p;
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
    return { display: sawTag ? display : raw.trim(), emotion, action, goTo, silent };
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
