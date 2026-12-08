// Her mood: something she sets for herself in a reply's tags (〔不悦·心情=懒得理他，2，又熬到三点〕) and that lasts
// until she changes it. The program never decides she is angry or that she has calmed down; it only keeps the mood,
// tells her about it every message, and lets it fade if she leaves it alone for long (as people forget).
// How far a mood may go and how long it waits before fading follow 「她的脾气」 on the rights page.
import type { Emotion } from "../../shared/chat";
import type { LifeCommand, MoodView, TemperMode } from "../../shared/life";

export interface Mood {
    word: string;
    /** As she set it, 1–3 */
    strength: number;
    reason: string;
    face: Emotion | null;
    /** Epoch ms: when this mood began (renewing the same word keeps it) */
    since: number;
    /** Epoch ms: when she last set it */
    touched: number;
}

const HOUR = 3_600_000;

export interface TemperLimits {
    /** The strongest a mood can be */
    max: number;
    /** Left alone this long, a mood starts to fade */
    fadeAfterMs: number;
    /** Then it drops one step this often */
    stepMs: number;
}

export function temperLimits(t: TemperMode): TemperLimits {
    if (t === "mild") return { max: 1, fadeAfterMs: 12 * HOUR, stepMs: 6 * HOUR };
    if (t === "normal") return { max: 2, fadeAfterMs: 24 * HOUR, stepMs: 8 * HOUR };
    return { max: 3, fadeAfterMs: 48 * HOUR, stepMs: 12 * HOUR };
}

/** What a mood command makes of the current mood */
export function applyMood(cur: Mood | null, c: Extract<LifeCommand, { kind: "mood" | "mood_clear" }>, now: number, temper: TemperMode): Mood | null {
    if (c.kind === "mood_clear") return null;
    const strength = Math.max(1, Math.min(temperLimits(temper).max, c.strength));
    const same = cur !== null && cur.word === c.word;
    return {
        word: c.word,
        strength,
        reason: c.reason || (same ? cur.reason : ""),
        face: c.face ?? (same ? cur.face : null),
        since: same ? cur.since : now,
        touched: now
    };
}

/** How strong the mood is now, after fading (0 = gone); a stricter temper picked later also caps it */
export function strengthNow(m: Mood, now: number, temper: TemperMode): number {
    const lim = temperLimits(temper);
    const set = Math.min(m.strength, lim.max);
    const quiet = now - m.touched - lim.fadeAfterMs;
    if (quiet < 0) return set;
    return Math.max(0, set - (Math.floor(quiet / lim.stepMs) + 1));
}

export function toneOf(face: Emotion | null): MoodView["tone"] {
    if (face === "不悦") return "cold";
    if (face === "哀伤") return "low";
    if (face === "微笑" || face === "轻笑" || face === "害羞") return "warm";
    return "calm";
}

export function moodView(m: Mood | null, now: number, temper: TemperMode): MoodView | null {
    if (!m) return null;
    const strength = strengthNow(m, now, temper);
    if (strength <= 0) return null;
    return {
        word: m.word,
        strength,
        setStrength: m.strength,
        reason: m.reason,
        face: m.face,
        tone: toneOf(m.face),
        since: new Date(m.since).toISOString(),
        touched: new Date(m.touched).toISOString()
    };
}

const LEVEL = ["", "淡淡的", "挺明显", "很强"];

/** "约 3 小时" without pulling in prompt.ts */
function gap(ms: number): string {
    const min = Math.max(1, Math.round(ms / 60_000));
    if (min < 60) return `约 ${min} 分钟`;
    const h = Math.round(min / 60);
    return h < 48 ? `约 ${h} 小时` : `约 ${Math.round(h / 24)} 天`;
}

/** The line about her mood for the <context> block, or null when she has none */
export function describeMood(m: Mood | null, now: number, temper: TemperMode): string | null {
    if (!m) return null;
    const strength = strengthNow(m, now, temper);
    if (strength <= 0) return null;
    const max = temperLimits(temper).max;
    const parts = [`你现在的心情：${m.word}（${LEVEL[strength] ?? ""}，${strength}/${max}）`];
    if (m.reason) parts.push(`因为${m.reason.replace(/^因为/, "")}`);
    let line = `${parts.join("，")}。从${gap(now - m.since)}前开始`;
    if (now - m.touched >= 30 * 60_000 && m.touched !== m.since) line += `，上次是${gap(now - m.touched)}前写的`;
    line += strength < Math.min(m.strength, max) ? "；已经淡了一些。" : "。";
    return `${line}想继续就不用再写，变了或过去了就在标签里写新的「心情=…」。`;
}
