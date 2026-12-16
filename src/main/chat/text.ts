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
/** The same for English (「她说的语言」 English): a word takes about as long to say as two or three characters */
const MAX_SENTENCE_EN = 160;
const MIN_SOFT_CUT_EN = 40;
const HAN = /[\u3400-\u9fff]/;
const LATIN = /[A-Za-z]/;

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
            if (inTag) continue;
            if (c === ".") {
                // an English full stop (or "..."): a sentence ends when a space or a new tag follows it; "3.5",
                // "v1.2" and a web address go on
                let j = i + 1;
                while (j < b.length && (b[j] === "." || CLOSERS.has(b[j]!))) j++;
                if (j === b.length) return -1; // wait: more dots, a closer or a digit may follow
                const next = b[j]!;
                if (next === " " || next === "\n" || next === "〔" || next === "\t") return j;
                i = j - 1;
                continue;
            }
            if (!ENDERS.has(c)) continue;
            let j = i + 1;
            while (j < b.length && CLOSERS.has(b[j]!)) j++;
            // Wait for the next character: it might be another closer
            if (j === b.length && c !== "\n") return -1;
            return j;
        }
        const english = !HAN.test(b.replace(/〔[^〕]*〕?/g, "")) && LATIN.test(b);
        const max = english ? MAX_SENTENCE_EN : MAX_SENTENCE;
        if (!inTag && b.length > max) {
            let best = -1;
            for (const mark of SOFT_BREAKS) best = Math.max(best, b.lastIndexOf(mark, max));
            if (best >= (english ? MIN_SOFT_CUT_EN : MIN_SOFT_CUT)) return best + 1;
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
    /** Another of her rooms she goes to, by what she calls it in her list (〔微笑·去=观景台〕), or null */
    goRoom: string | null;
    /**
     * Something she does in the room she is in, by its name in the room's list (〔微笑·做=拉小提琴〕), or null; going
     * to another room, what she does there (by its name in that room's list)
     */
    doIt: string | null;
    /** True when the reply asks to stay silent (〔静默〕) */
    silent: boolean;
    /** She is teasing or laughing at you (〔轻笑·吐槽〕), counted so she doesn't do it every time */
    teased: boolean;
    /** She is telling you about what she saw on the web (〔思考·分享〕): the link goes under this sentence */
    shared: boolean;
    /** Things she asked the program to do: keep a reminder, a bedtime, focus time … */
    commands: LifeCommand[];
}

/** 〔…〕 can hold a reminder or a web address, so it may be long; other brackets are ordinary punctuation more often than tags */
const TAG_RE = /〔([^〔〕]{1,240})〕|[【［\[]([^〔〕【】［］\[\]]{1,24})[】］\]]/g;
const KEYED = /^(提醒|问|睡觉|专注|心情|去查|放歌|歌单|电脑音量|音量|跳到|随机|循环|打开|勿扰|日历|网页视频|关标签|想动手|动手|借电脑)[=＝:：]\s*(.+)$/;
const FLAGS = new Set(["静默", "吐槽", "今晚不催", "分享", "换头像", "暂停", "继续放", "下一首", "上一首", "勿扰", "关标签", "唱歌", "坐法杖", "收起法杖"]);
/** Spotify's buttons as tags of their own */
const PLAYER_FLAGS: Record<string, LifeCommand> = {
    暂停: { kind: "player", op: "pause" },
    继续放: { kind: "player", op: "resume" },
    下一首: { kind: "player", op: "next" },
    上一首: { kind: "player", op: "previous" }
};

const ON = /^(开|打开|开启|on|是)$/i;
const OFF = /^(关|关掉|关闭|off|否|不)$/i;

/** "40", "+10", "-10", "大一点" → a volume change; null when it isn't one */
export function readVolume(value: string): { value: number; relative: boolean } | null {
    const v = value.trim().replace(/[％%]$/, "");
    if (/^(大一?点|大点儿?|调大)$/.test(v)) return { value: 10, relative: true };
    if (/^(小一?点|小点儿?|调小)$/.test(v)) return { value: -10, relative: true };
    const m = v.match(/^([+＋\-－−])?\s*(\d{1,3})$/);
    if (!m) return null;
    const n = Number(m[2]);
    if (m[1]) return { value: /[+＋]/.test(m[1]) ? n : -n, relative: true };
    return n <= 100 ? { value: n, relative: false } : null;
}

/** "1:30", "90", "1分30秒" → seconds; null when it isn't a time */
export function readSeek(value: string): number | null {
    const v = value.trim();
    const hms = v.match(/^(?:(\d{1,2})[:：])?(\d{1,3})[:：](\d{2})$/);
    if (hms) return (Number(hms[1] ?? 0) * 60 + Number(hms[2])) * 60 + Number(hms[3]);
    const words = v.match(/^(?:(\d{1,3})\s*分(?:钟)?)?\s*(?:(\d{1,2})\s*秒)?$/);
    if (words && (words[1] || words[2])) return Number(words[1] ?? 0) * 60 + Number(words[2] ?? 0);
    const sec = v.match(/^(\d{1,5})\s*(?:秒|s)?$/);
    return sec ? Number(sec[1]) : null;
}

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
    if (key === "放歌") {
        const what = Array.from(value.trim().replace(/^《(.+)》$/, "$1")).slice(0, 80).join("").trim();
        return what ? { kind: "play", what } : null;
    }
    if (key === "歌单") {
        const mood = Array.from(value.trim()).slice(0, 20).join("").trim();
        return mood ? { kind: "playlist", mood } : null;
    }
    if (key === "音量" || key === "电脑音量") {
        const v = readVolume(value);
        return v ? { kind: "volume", target: key === "音量" ? "spotify" : "system", ...v } : null;
    }
    if (key === "跳到") {
        const sec = readSeek(value);
        return sec !== null ? { kind: "seek", sec } : null;
    }
    if (key === "随机" || key === "循环") {
        const on = ON.test(value.trim()) ? true : OFF.test(value.trim()) ? false : null;
        if (on === null) return null;
        return { kind: "player", op: key === "随机" ? (on ? "shuffle_on" : "shuffle_off") : on ? "repeat_on" : "repeat_off" };
    }
    if (key === "打开") {
        const what = value.trim().slice(0, 300);
        return what ? { kind: "open", what } : null;
    }
    if (key === "勿扰") {
        const v = value.trim();
        return ON.test(v) ? { kind: "dnd", on: true } : OFF.test(v) ? { kind: "dnd", on: false } : null;
    }
    if (key === "网页视频") {
        const v = value.trim();
        if (/^(暂停|停|停下|停一下|pause)$/i.test(v)) return { kind: "web_media", op: "pause" };
        if (/^(继续|继续放|接着放|播放|放|play|resume)$/i.test(v)) return { kind: "web_media", op: "resume" };
        return null;
    }
    if (key === "关标签") {
        const match = Array.from(value.trim().replace(/^[「『《"]|[」』》"]$/g, "")).slice(0, 40).join("").trim();
        return match ? { kind: "close_tab", match } : null;
    }
    if (key === "动手" || key === "想动手" || key === "借电脑") {
        // a task in a sentence or two (the tag's own brackets can't be in it); quotes around the whole of it go
        let raw = value.trim();
        const wrapped = /^「([^「」]*)」$|^『([^『』]*)』$|^"([^"]*)"$/.exec(raw);
        if (wrapped) raw = wrapped[1] ?? wrapped[2] ?? wrapped[3] ?? "";
        const task = Array.from(raw).slice(0, 200).join("").trim();
        if (!task) return null;
        return key === "借电脑" ? { kind: "computer", task, ask: true, own: true } : { kind: "computer", task, ask: key === "想动手" };
    }
    if (key === "日历") {
        const m = value.match(/^(\S+(?:\s+|T)\d{1,2}[:：]\d{2})\s*(.*)$/);
        const at = m ? cleanDateTime(m[1]!, now) : null;
        let text = m?.[2]?.trim().replace(/^[，,：:]\s*/, "") ?? "";
        let minutes = 60;
        const long = text.match(/[，,\s]*(\d{1,3})\s*分钟$/) ?? text.match(/[，,\s]*(\d{1,2}(?:\.\d)?)\s*(?:个)?小时$/);
        if (long) {
            const n = Number(long[1]);
            minutes = long[0].includes("小时") ? Math.round(n * 60) : n;
            text = text.slice(0, long.index).trim();
        }
        if (!at || !text || !(minutes >= 5 && minutes <= 12 * 60)) return null;
        return { kind: "calendar", at, minutes, text: text.slice(0, 60) };
    }
    return null;
}

/** All of `short`'s characters in `long`, in order (「拉琴」 in 拉小提琴) */
const inOrder = (short: string, long: string): boolean => {
    let i = 0;
    for (const ch of long) if (ch === short[i]) i++;
    return i === short.length;
};
/** Of several names, the longest, if only one is that long */
const longest = (names: readonly string[]): string | null => {
    const top = Math.max(...names.map((n) => n.length));
    const at = names.filter((n) => n.length === top);
    return at.length === 1 ? at[0]! : null;
};

/**
 * 「做=…」: the name in the room's list it means. Exact; or one that holds the other (「做=小提琴」 → 拉小提琴,
 * 「做=去窗边看看」 → 去窗边); or, as she puts it in her own words, one whose characters are all in the other in
 * order (「做=拉琴」/「拉会儿琴」 → 拉小提琴, 「做=摆弄花」 → 摆花). Where several do, the longest; null when none
 * does, or two as long
 */
export function matchDoing(value: string, canDo: readonly string[] | null): string | null {
    const v = value.trim();
    if (!v || !canDo?.length) return null;
    if (canDo.includes(v)) return v;
    const near = canDo.filter((n) => v.includes(n) || (v.length >= 2 && n.includes(v)));
    if (near.length) return longest(near);
    // as she might put it: 「拉会儿琴」「摆弄一下花」「换张唱片」 (the little words out)
    const w = v.replace(/一会儿|会儿|一下|一段|一曲|点儿|[一个张杯吧呀啊]/g, "");
    const loose = w.length >= 2 ? canDo.filter((n) => n.length >= 2 && (inOrder(w, n) || inOrder(n, w))) : [];
    return loose.length ? longest(loose) : null;
}

/**
 * Reads every tag in a sentence; the first emotion / action / destination / thing to do found wins. `canDo`: what
 * she can do in the room she is in (its names), for 「做=…」. `places`: her other rooms (what she calls them, what
 * she does in each), for 「去=…」 (furniture first) and what she does there
 */
export function parseSentence(
    raw: string,
    furniture: readonly string[] | null,
    now: Date = new Date(),
    canDo: readonly string[] | null = null,
    places: readonly { label: string; canDo: readonly string[] }[] | null = null
): ParsedSentence {
    let emotion: Emotion | null = null;
    let action: Action | null = null;
    let goTo: string | null = null;
    let goRoom: string | null = null;
    let doIt: string | null = null;
    let saidGo: string | null = null;
    let saidDo: string | null = null;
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
            const known = parts.filter((p) => isEmotion(p) || isAction(p) || FLAGS.has(p) || /^[去做][=＝:：]/.test(p) || KEYED.test(p));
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
                else if (p === "唱歌") {
                    if (!commands.some((c) => c.kind === "sing")) commands.push({ kind: "sing" });
                }
                else if (p === "坐法杖" || p === "收起法杖") {
                    // (one of the two a sentence: the first)
                    if (!commands.some((c) => c.kind === "wand")) commands.push({ kind: "wand", up: p === "坐法杖" });
                }
                else if (Object.hasOwn(PLAYER_FLAGS, p)) commands.push({ ...PLAYER_FLAGS[p]! });
                else if (p === "勿扰") commands.push({ kind: "dnd", on: true });
                else if (p === "关标签") commands.push({ kind: "close_tab", match: null });
                else if (keyed) {
                    const c = readCommand(keyed[1]!, keyed[2]!.trim(), now);
                    if (c) commands.push(c);
                } else if (!emotion && isEmotion(p)) emotion = p;
                else if (!action && isAction(p)) action = p;
                else if (saidGo === null && /^去[=＝:：]/.test(p)) saidGo = p.slice(2).trim();
                else if (saidDo === null && /^做[=＝:：]/.test(p)) saidDo = p.slice(2);
            }
            return "";
        })
        .replace(/\s+/g, " ")
        .trim();
    // a piece of furniture here, else another of her rooms (and what she does there)
    if (saidGo !== null) {
        if (furniture?.includes(saidGo)) goTo = saidGo;
        else goRoom = matchDoing(saidGo, places?.map((x) => x.label) ?? null);
    }
    if (saidDo !== null) doIt = matchDoing(saidDo, goRoom ? (places?.find((x) => x.label === goRoom)?.canDo ?? null) : canDo);
    // a mood takes the face of the sentence she set it in
    for (const c of commands) if (c.kind === "mood" && !c.face) c.face = emotion;
    return { display: sawTag ? display : raw.trim(), emotion, action, goTo, goRoom, doIt, silent, teased, shared, commands };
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
    const kept = chars.slice(0, Math.max(0, charIndex)).join("");
    // English (「她说的语言」 English) trails off in its own way
    return HAN.test(text) || !LATIN.test(text) ? kept + "……" : kept.trimEnd() + "...";
}
