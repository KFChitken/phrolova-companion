// Talking on the phone while the Mac is away: the phone asks Claude itself, with what the Mac gave it while it was
// there (her character card, her memory, the conversation so far: "her bag", OfflinePack); when the Mac is back the
// phone hands the conversation over, and it is logged and remembered like any other. Pure code shared by the Mac's
// phone service, the phone page and the tests: what goes over the wire and the small rules both sides keep.

/** A system block as the Messages API takes it (her lines from the game, when there are any, are cached for an hour) */
export interface OfflineSystemBlock {
    type: "text";
    text: string;
    cache_control?: { type: "ephemeral"; ttl?: "1h" };
}

/** USD per million tokens */
export interface OfflinePrice {
    input: number;
    /** Writing the cache for five minutes */
    cacheWrite: number;
    /** Writing it for an hour (absent: as for five minutes) */
    cacheWrite1h?: number;
    cacheRead: number;
    output: number;
}

export interface OfflineUsage {
    input: number;
    /** Tokens written to the cache, both kinds */
    cacheWrite: number;
    /** Of those, the ones kept for an hour; absent when there were none */
    cacheWrite1h?: number;
    cacheRead: number;
    output: number;
}

/** Her bag: what the phone needs to talk as her while the Mac is away (GET /api/offline/pack) */
export interface OfflinePack {
    ok: true;
    /** When the Mac made it (ISO) */
    at: string;
    model: string;
    /** The request's own fields for this model (max_tokens, thinking, betas …), as the Mac sends them */
    options: Record<string, unknown>;
    system: OfflineSystemBlock[];
    /** The conversation as the Mac had it (her replies with their tags) */
    history: { role: "user" | "assistant"; content: string }[];
    /** Lines for each message's <context> while the Mac is away */
    note: string[];
    price: OfflinePrice;
    /** The most the phone spends a day on its own */
    dailyUsd: number;
    key: string;
}

/** Why there is no bag (the phone says so in its settings) */
export interface OfflineRefusal {
    ok: false;
    why: string;
}

/** A line said on the phone while the Mac was away, handed back to the Mac */
export interface OfflineTurn {
    /** A random id: a line handed back twice is kept once */
    id: string;
    /** ISO time it was said */
    t: string;
    role: "user" | "assistant";
    /** What was shown (no tags) */
    text: string;
    /** Her reply as Claude wrote it, tags included */
    raw?: string;
    /** Her reply: the tokens it took and the model that wrote it (the Mac prices them into the day's spending) */
    usage?: OfflineUsage;
    model?: string;
}

/** Daily caps the Mac's 「手机…」 window offers (USD) */
export const OFFLINE_DAILY = [0.2, 0.5, 1, 2] as const;
export const DEFAULT_OFFLINE_DAILY = 0.5;
/** Lines handed back at a time at most */
export const OFFLINE_MAX_TURNS = 400;
/** A line said this long ago or more isn't taken back (the phone kept it far too long) */
export const OFFLINE_MAX_AGE_MS = 14 * 24 * 3600_000;

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

/** "2026年12月6日 星期日 15:20（下午）" in local time */
export function formatTime(d: Date): string {
    const h = d.getHours();
    const part = h < 5 ? "凌晨" : h < 8 ? "早上" : h < 11 ? "上午" : h < 13 ? "中午" : h < 18 ? "下午" : h < 23 ? "晚上" : "深夜";
    const hh = String(h).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 星期${WEEKDAYS[d.getDay()]} ${hh}:${mm}（${part}）`;
}

/** The <context> block of a message typed on the phone while the Mac is away */
export function offlineContext(now: Date, note: readonly string[]): string {
    return `<context>\n${[`现在：${formatTime(now)}`, ...note, "对方这条消息是用手机发给你的。"].join("\n")}\n</context>`;
}

/** Her reply as shown: the 〔情绪·动作〕 tags taken out (a tag still being written too); 〔静默〕 alone is nothing */
export function offlineDisplay(raw: string): string {
    return raw
        .replace(/〔[^〕]*〕/g, "")
        .replace(/〔[^〕]*$/, "")
        .replace(/[ \t]+\n/g, "\n")
        .trim();
}

export function offlineCost(price: OfflinePrice, u: OfflineUsage): number {
    const hour = Math.min(u.cacheWrite1h ?? 0, u.cacheWrite);
    const writes = (u.cacheWrite - hour) * price.cacheWrite + hour * (price.cacheWrite1h ?? price.cacheWrite);
    return (u.input * price.input + writes + u.cacheRead * price.cacheRead + u.output * price.output) / 1_000_000;
}

const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(Math.round(v), 10_000_000) : 0);

/**
 * The lines a phone hands back, checked: well formed, not from the future or long ago, sorted by time, at most
 * OFFLINE_MAX_TURNS. Anything else is dropped.
 */
export function validOfflineTurns(raw: unknown, now: number): OfflineTurn[] {
    if (!Array.isArray(raw)) return [];
    const out: OfflineTurn[] = [];
    for (const r of raw.slice(0, OFFLINE_MAX_TURNS)) {
        if (!r || typeof r !== "object") continue;
        const o = r as Record<string, unknown>;
        const id = typeof o["id"] === "string" && /^[\w-]{8,64}$/.test(o["id"]) ? o["id"] : null;
        const t = typeof o["t"] === "string" ? Date.parse(o["t"]) : NaN;
        const role = o["role"] === "user" || o["role"] === "assistant" ? o["role"] : null;
        const text = typeof o["text"] === "string" ? o["text"].slice(0, 4000) : null;
        if (!id || !role || text === null || !Number.isFinite(t) || t > now + 5 * 60_000 || now - t > OFFLINE_MAX_AGE_MS) continue;
        const turn: OfflineTurn = { id, t: new Date(t).toISOString(), role, text };
        if (role === "assistant") {
            if (typeof o["raw"] === "string") turn.raw = o["raw"].slice(0, 8000);
            if (typeof o["model"] === "string" && /^[\w.-]{1,40}$/.test(o["model"])) turn.model = o["model"];
            const u = o["usage"];
            if (u && typeof u === "object") {
                const x = u as Record<string, unknown>;
                turn.usage = { input: count(x["input"]), cacheWrite: count(x["cacheWrite"]), cacheRead: count(x["cacheRead"]), output: count(x["output"]) };
                const hour = count(x["cacheWrite1h"]);
                if (hour) turn.usage.cacheWrite1h = Math.min(hour, turn.usage.cacheWrite);
            }
        }
        if (!turn.text && !turn.raw) continue;
        out.push(turn);
    }
    return out.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
}

/** A line of the conversation as the phone knows it (today's log, or what was said on the phone) */
export interface OfflineLine {
    t: string;
    role: "user" | "assistant" | "event";
    text: string;
    raw?: string;
}

export interface OfflineMessage {
    role: "user" | "assistant";
    content: string;
}

/** When a line was said, as each message of the history carries it once it isn't the latest */
const stamp = (t: string): string => `<context>\n现在：${formatTime(new Date(t))}\n</context>\n`;

/**
 * The conversation the phone sends while the Mac is away: the Mac's, as it was when the bag was made; then what was
 * said after that (`since`: with the Mac, then on the phone); then the new message with its <context>. Lines of the
 * same side in a row become one message, and it starts with a message of yours, as the API wants.
 */
export function offlineMessages(history: readonly OfflineMessage[], since: readonly OfflineLine[], text: string, now: Date, note: readonly string[]): OfflineMessage[] {
    const out: OfflineMessage[] = [];
    const add = (role: "user" | "assistant", content: string): void => {
        const last = out[out.length - 1];
        if (last?.role === role) last.content += (role === "user" ? "\n" : "") + content;
        else out.push({ role, content });
    };
    for (const m of history) if (m.content) add(m.role, m.content);
    for (const l of since) {
        if (l.role === "user") add("user", stamp(l.t) + l.text);
        else if (l.role === "assistant" && (l.raw || l.text)) add("assistant", l.raw || l.text);
    }
    add("user", `${offlineContext(now, note)}\n${text}`);
    while (out[0]?.role === "assistant") out.shift();
    return out;
}

/** Token counts from the API's usage object (each field as it comes, the earlier count where it doesn't) */
export function offlineUsage(u: unknown, prev: OfflineUsage = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }): OfflineUsage {
    if (!u || typeof u !== "object") return prev;
    const o = u as Record<string, unknown>;
    const pick = (k: string, p: number): number => (typeof o[k] === "number" ? count(o[k]) : p);
    const usage: OfflineUsage = {
        input: pick("input_tokens", prev.input),
        cacheWrite: pick("cache_creation_input_tokens", prev.cacheWrite),
        cacheRead: pick("cache_read_input_tokens", prev.cacheRead),
        output: pick("output_tokens", prev.output)
    };
    // the writes kept for an hour (her lines from the game) cost more: the breakdown by how long, when it comes
    const by = o["cache_creation"];
    const raw = by && typeof by === "object" ? (by as Record<string, unknown>)["ephemeral_1h_input_tokens"] : undefined;
    const hour = typeof raw === "number" ? count(raw) : (prev.cacheWrite1h ?? 0);
    if (hour) usage.cacheWrite1h = hour;
    return usage;
}
