// Blind test: would another model sound like her? Picks a few moments from her real chat log, rebuilds the
// request the app sent at that moment (her character card, her memory, the history, the <context> block) and
// asks each candidate model on Alibaba Cloud Model Studio (Bailian, international) for its reply. What Claude
// actually said back then is the third option. Writes a page where the replies sit side by side under
// shuffled names, to pick the one that sounds most like her, then reveal who wrote which.
//
// Build (the page and the memory code are TypeScript; the bundle runs on plain Node 22, nothing to install):
//   node tools/blind-test/build.mjs
// Run on the Mac where she lives:
//   node blind-test.mjs                    # asks for the Model Studio API key (typed, not shown, not saved)
//   node blind-test.mjs --dry-run          # builds the requests, prints what would be sent and the cost, sends nothing
// Options: --cases 8  --models "qwen3.7-plus,kimi-k3.1-pro|kimi-k3"  --max-usd 0.9  --base-url <url>
//          --memory <her memory folder>  --config <config.json>  --out <folder>
// A "|" in --models lists fallbacks: the first one the account can use is taken.
//
// Nothing in her memory folder is written. The key is read from DASHSCOPE_API_KEY or asked for.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

import Anthropic from "@anthropic-ai/sdk";

import type { LogEntry } from "../../src/shared/chat";
import { normalizeLife, type LifeSettings } from "../../src/shared/life";
import { historyFromLog } from "../../src/main/chat/core";
import { dayKey, MemoryStore, shiftDay } from "../../src/main/chat/memory";
import { buildContext, buildSystem, countSentences, type SystemBlock, userContent } from "../../src/main/chat/prompt";
import type { ChatMessage } from "../../src/main/chat/provider";
import { parseSentence, SentenceSplitter, teasedIn } from "../../src/main/chat/text";
import defaultPersona from "../../src/main/chat/persona-default.md?raw";

// ---------- options ----------

const argv = process.argv.slice(2);
const opt = (flag: string, fallback: string): string => {
    const i = argv.indexOf(flag);
    return i >= 0 && argv[i + 1] ? argv[i + 1]! : fallback;
};
const has = (flag: string): boolean => argv.includes(flag);

const APP_DIR = join(homedir(), "Library", "Application Support", "phrolova-companion");
const MEMORY_DIR = opt("--memory", join(APP_DIR, "弗洛洛的记忆"));
const CONFIG = opt("--config", join(APP_DIR, "config.json"));
const OUT_DIR = opt("--out", join(homedir(), "Desktop", "弗洛洛盲测"));
const BASE_URL = opt("--base-url", "https://dashscope-intl.aliyuncs.com/apps/anthropic");
const CASES = Math.max(1, Math.min(20, Number(opt("--cases", "8")) || 8));
const MAX_USD = Number(opt("--max-usd", "0.9")) || 0.9;
const MODELS = opt("--models", "qwen3.7-plus,kimi-k3.1-pro|kimi-k3")
    .split(",")
    .map((m) => m.split("|").map((s) => s.trim()).filter(Boolean))
    .filter((m) => m.length);
const DRY = has("--dry-run");
/** For trying the script without a key: canned replies, no requests */
const FAKE = has("--fake");
/** Messages of history sent with each reply (the app keeps 20 to 30) */
const HISTORY = 20;
/** Only the latest moments: older replies were written with an older character card and rules */
const RECENT_POOL = 60;

// ---------- prices (USD per million tokens; estimates for the page, Singapore region, 2026-12) ----------

interface Price {
    input: number;
    cacheRead: number;
    output: number;
}
const PRICES: Record<string, Price> = {
    "qwen3.7-plus": { input: 0.4, cacheRead: 0.08, output: 1.6 },
    "qwen3.8-plus": { input: 0.4, cacheRead: 0.08, output: 1.6 },
    "qwen4-max": { input: 1.5, cacheRead: 0.3, output: 4.5 },
    "qwen3.7-max": { input: 1.2, cacheRead: 0.24, output: 6 },
    "qwen3.7-flash": { input: 0.05, cacheRead: 0.01, output: 0.4 },
    "kimi-k3.1-pro": { input: 2, cacheRead: 0.2, output: 10 },
    "kimi-k3": { input: 3, cacheRead: 0.3, output: 15 },
    "deepseek-v4.1-flash": { input: 0.15, cacheRead: 0.03, output: 0.6 },
    "glm-5.3": { input: 1, cacheRead: 0.2, output: 3.2 }
};
const priceOf = (model: string): Price => PRICES[model] ?? { input: 3, cacheRead: 0.3, output: 15 };

interface Usage {
    input: number;
    cacheRead: number;
    cacheWrite: number;
    output: number;
}
const costOf = (model: string, u: Usage): number => {
    const p = priceOf(model);
    return ((u.input + u.cacheWrite) * p.input + u.cacheRead * p.cacheRead + u.output * p.output) / 1e6;
};

/** Request fields per model, close to what the app sends Claude for a chat reply (short, little or no thinking) */
function modelFields(model: string): Record<string, unknown> {
    if (model.startsWith("kimi-k3.1")) return { max_tokens: 8000, output_config: { effort: "low" } }; // always thinks
    if (model.startsWith("kimi")) return { max_tokens: 8000 };
    if (model.startsWith("qwen4-max")) return { max_tokens: 2048, thinking: { type: "disabled" } };
    if (model.startsWith("qwen") || model.startsWith("deepseek")) return { max_tokens: 2048, thinking: { type: "disabled" } };
    return { max_tokens: 4000 };
}

// ---------- the moments to test ----------

interface Case {
    id: number;
    at: string;
    /** What he said (one or more lines merged, as the app merges them) */
    said: string;
    source: string | null;
    /** The last few lines before it, for the page */
    before: { who: "他" | "她"; text: string }[];
    /** What Claude actually answered then (raw, with tags) */
    claude: string;
    system: SystemBlock[];
    messages: ChatMessage[];
}

function readAllLog(memory: MemoryStore): LogEntry[] {
    return memory.listLogDays().flatMap((day) => memory.readLog(day));
}

/** Her raw reply as the page shows it: tags dropped */
function plain(raw: string): string {
    const splitter = new SentenceSplitter();
    return [...splitter.push(raw), ...splitter.flush()]
        .map((s) => parseSentence(s, null).display)
        .filter(Boolean)
        .join("");
}

/**
 * A moment is: one or more lines from him, then her answer (not cut off, not proactive). The latest RECENT_POOL
 * of them, `n` picked evenly from those.
 */
function pickMoments(entries: LogEntry[], n: number): { userIdx: number[]; replyIdx: number[] }[] {
    const talk = entries.map((e, i) => ({ e, i })).filter((x) => x.e.role !== "event");
    const moments: { userIdx: number[]; replyIdx: number[] }[] = [];
    for (let k = 0; k < talk.length; k++) {
        if (talk[k]!.e.role !== "user" || (k > 0 && talk[k - 1]!.e.role === "user")) continue;
        const userIdx: number[] = [];
        let j = k;
        while (j < talk.length && talk[j]!.e.role === "user") userIdx.push(talk[j++]!.i);
        const replyIdx: number[] = [];
        while (j < talk.length && talk[j]!.e.role === "assistant" && !talk[j]!.e.proactive) replyIdx.push(talk[j++]!.i);
        if (!replyIdx.length) continue;
        const replies = replyIdx.map((i) => entries[i]!);
        if (replies.some((r) => r.interrupted)) continue;
        const raw = replies.map((r) => r.raw || r.text).join("");
        if (!plain(raw).trim()) continue;
        const said = userIdx.map((i) => entries[i]!.text).join("");
        if (Array.from(said.trim()).length < 2) continue;
        moments.push({ userIdx, replyIdx });
    }
    const pool = moments.slice(-RECENT_POOL);
    if (pool.length <= n) return pool;
    const step = pool.length / n;
    return Array.from({ length: n }, (_, k) => pool[Math.min(pool.length - 1, Math.floor(k * step + step / 2))]!);
}

function readLife(): LifeSettings | null {
    try {
        const raw = JSON.parse(readFileSync(CONFIG, "utf8")) as { life?: unknown };
        return normalizeLife(raw.life);
    } catch {
        return null;
    }
}

/** The request the app would have sent for this moment, rebuilt from the log and today's memory files */
function buildCase(id: number, entries: LogEntry[], m: { userIdx: number[]; replyIdx: number[] }, life: LifeSettings | null): Case {
    const first = entries[m.userIdx[0]!]!;
    const lastUser = entries[m.userIdx[m.userIdx.length - 1]!]!;
    const now = new Date(lastUser.t);
    const caseDay = dayKey(now);
    const memory = new MemoryStore(MEMORY_DIR, defaultPersona, () => now);

    // the history: the conversation before this moment, as the app rebuilds it from the log
    const prior = entries.slice(0, m.userIdx[0]!).filter((e) => e.role !== "event");
    let history = historyFromLog(prior.slice(-HISTORY * 3));
    if (history.length > HISTORY) {
        let start = history.length - HISTORY;
        while (start < history.length && history[start]!.role !== "user") start++;
        history = history.slice(start);
    }
    const lastSaid = prior[prior.length - 1];

    // only what she could have known then: nothing written on or after that day
    const notLater = (d: { day: string }): boolean => d.day < caseDay;
    const later = (days: string[]): Set<string> => new Set(days.filter((d) => d >= caseDay));
    const recentDays = new Set(Array.from({ length: 7 }, (_, i) => shiftDay(caseDay, i)));
    const said = m.userIdx.map((i) => entries[i]!.text).join("\n");
    const lastReply = [...history].reverse().find((x) => x.role === "assistant")?.content.replace(/〔[^〕]*〕/g, "") ?? "";

    const system = buildSystem(
        memory.readPersona(),
        {
            profile: memory.readProfile(),
            relationship: memory.readRelationship(),
            thoughts: memory.readThoughts(),
            recentDiaries: memory.recentDiaries(7).filter(notLater),
            seenOnline: memory.seenDigest(7),
            selfView: memory.readSelfView()
        },
        memory.readPastOverview(),
        life
    );
    const replies = history.filter((x) => x.role === "assistant");
    const context = buildContext({
        now,
        lastChatAt: lastSaid ? new Date(lastSaid.t) : null,
        pokes: 0,
        interrupted: false,
        place: null,
        furniture: null,
        viaPhone: first.source === "phone",
        inCall: first.source === "call",
        userChars: Array.from(said).length,
        recentReplySentences: replies.slice(-3).map((x) => countSentences(x.content)),
        oldDiaries: memory.searchDiaries(said, { exclude: new Set([...recentDays, ...later(memory.listDiaryDays())]), limit: 3 }),
        pastEntries: memory.searchPast(`${said}\n${lastReply}`, { exclude: new Set(), limit: 2 }),
        teased: replies.length ? { count: replies.slice(-10).filter((x) => teasedIn(x.content)).length, of: Math.min(10, replies.length) } : null,
        seen: memory.searchSeen(said, { exclude: later(memory.listSeenDays()), limit: 1 })
    });
    const messages: ChatMessage[] = [...history, { role: "user", content: userContent(context, said) }];

    const before = prior
        .slice(-6)
        .map((e) => ({ who: e.role === "user" ? ("他" as const) : ("她" as const), text: e.role === "user" ? e.text : plain(e.raw || e.text) }))
        .filter((b) => b.text.trim());
    const claude = m.replyIdx.map((i) => entries[i]!.raw || entries[i]!.text).join("");
    return { id, at: lastUser.t, said, source: first.source ?? null, before, claude, system, messages };
}

// ---------- asking a model ----------

interface Reply {
    model: string;
    raw: string;
    /** Why there is no reply (blocked, error) */
    error: string | null;
    stopReason: string | null;
    firstTextMs: number | null;
    totalMs: number;
    usage: Usage;
    usd: number;
    /** What had to be left out for the request to go through */
    note: string | null;
}

const EMPTY: Usage = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };

interface RawUsage {
    input_tokens?: number | null;
    cache_read_input_tokens?: number | null;
    cache_creation_input_tokens?: number | null;
    output_tokens?: number | null;
}
const readUsage = (u: RawUsage | null | undefined, prev: Usage): Usage =>
    u
        ? {
              input: u.input_tokens ?? prev.input,
              cacheRead: u.cache_read_input_tokens ?? prev.cacheRead,
              cacheWrite: u.cache_creation_input_tokens ?? prev.cacheWrite,
              output: u.output_tokens ?? prev.output
          }
        : prev;

const stripCache = (system: SystemBlock[]): SystemBlock[] => system.map((b) => ({ type: b.type, text: b.text }));

const errorText = (err: unknown): string => {
    const e = err as { status?: number; message?: string };
    const message = (e.message ?? String(err)).slice(0, 300);
    return e.status && !message.startsWith(String(e.status)) ? `${e.status} ${message}` : message;
};

const looksMissing = (err: unknown): boolean => {
    const e = err as { status?: number; message?: string };
    return e.status === 404 || /model.{0,40}(not (exist|found|supported)|does not exist|unavailable|access)|InvalidModel|model_not_found/i.test(e.message ?? "");
};

async function askOnce(client: Anthropic, model: string, system: SystemBlock[], messages: ChatMessage[], plainRequest: boolean): Promise<Omit<Reply, "note" | "error">> {
    const started = Date.now();
    let firstTextMs: number | null = null;
    let raw = "";
    let usage = EMPTY;
    const fields = modelFields(model);
    const body = {
        model,
        system: plainRequest ? stripCache(system) : system,
        messages: messages.map((x) => ({ role: x.role, content: x.content })),
        ...(plainRequest ? { max_tokens: fields["max_tokens"] } : fields)
    };
    const stream = client.messages.stream(body as Parameters<Anthropic["messages"]["stream"]>[0]);
    for await (const ev of stream) {
        if (ev.type === "message_start") usage = readUsage(ev.message.usage as RawUsage, usage);
        else if (ev.type === "message_delta") usage = readUsage(ev.usage as RawUsage, usage);
        else if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
            if (firstTextMs === null) firstTextMs = Date.now() - started;
            raw += ev.delta.text;
        }
    }
    const final = await stream.finalMessage();
    usage = readUsage(final.usage as RawUsage, usage);
    return { model, raw, stopReason: final.stop_reason ?? null, firstTextMs, totalMs: Date.now() - started, usage, usd: costOf(model, usage) };
}

/** Models that only took the request without cache marks and thinking settings: ask them that way straight away */
const plainOnly = new Map<string, string>();

/** Asks with the app's own request; if the service turns that down, once more with only the basics */
async function ask(client: Anthropic, model: string, c: Case): Promise<Reply> {
    if (FAKE) {
        await new Promise((r) => setTimeout(r, 30));
        const raw = model.startsWith("kimi") ? "〔轻笑·歪头〕……你又来了。〔平静〕说吧，这次是什么事？" : "〔微笑〕嗯，我听着呢。";
        return { model, raw, error: null, stopReason: "end_turn", firstTextMs: 800, totalMs: 1500, usage: { input: 9000, cacheRead: 0, cacheWrite: 0, output: 60 }, usd: costOf(model, { input: 9000, cacheRead: 0, cacheWrite: 0, output: 60 }), note: null };
    }
    const known = plainOnly.get(model);
    if (known) {
        try {
            return { ...(await askOnce(client, model, c.system, c.messages, true)), error: null, note: known };
        } catch (err) {
            return { model, raw: "", error: errorText(err), stopReason: null, firstTextMs: null, totalMs: 0, usage: EMPTY, usd: 0, note: known };
        }
    }
    try {
        return { ...(await askOnce(client, model, c.system, c.messages, false)), error: null, note: null };
    } catch (err) {
        if (looksMissing(err)) throw err;
        const first = errorText(err);
        if ((err as { status?: number }).status !== 400) return { model, raw: "", error: first, stopReason: null, firstTextMs: null, totalMs: 0, usage: EMPTY, usd: 0, note: null };
        try {
            const note = `完整请求被拒（${first}），去掉缓存标记和思考设置后才成功`;
            const reply = { ...(await askOnce(client, model, c.system, c.messages, true)), error: null, note };
            plainOnly.set(model, note);
            return reply;
        } catch (err2) {
            return { model, raw: "", error: errorText(err2), stopReason: null, firstTextMs: null, totalMs: 0, usage: EMPTY, usd: 0, note: `完整请求也被拒：${first}` };
        }
    }
}

/** The first model of each "a|b" list that the account can use */
async function resolveModels(client: Anthropic): Promise<string[]> {
    const out: string[] = [];
    let denied = false;
    for (const options of MODELS) {
        let chosen: string | null = null;
        for (const model of options) {
            if (FAKE) {
                chosen = model;
                break;
            }
            try {
                await client.messages.create({ model, max_tokens: 16, messages: [{ role: "user", content: "你好" }] } as Parameters<Anthropic["messages"]["create"]>[0]);
                chosen = model;
                break;
            } catch (err) {
                // 401: the key itself; a 403 can be one model only (no free quota left while "free quota only" is on)
                if ((err as { status?: number }).status === 401) throw new Error(`钥匙不对，或者这个账号还没开通百炼（${errorText(err)}）`);
                const why = /FreeTierOnly/i.test(errorText(err)) ? "（这个模型的免费额度用完或没有，而你开了「只用免费额度」）" : "";
                if (/access.{0,20}denied/i.test(errorText(err))) denied = true;
                console.log(`  ${model} 用不了${why}：${errorText(err)}`);
            }
        }
        if (chosen) out.push(chosen);
    }
    if (!out.length && denied) {
        console.log("\n所有模型都被拒（Access denied）。多半是百炼还没开通，或者账号信息（绑卡）没补全，或者这把 Key 不是「默认业务空间」的。");
        console.log("在控制台确认：能在网页里和 qwen3.7-plus 正常聊一句，再建一把默认业务空间、权限「全部」的 Key 重跑。");
    }
    return out;
}

// ---------- checks the app itself would trip over ----------

interface Check {
    sentences: number;
    problems: string[];
}

function check(raw: string): Check {
    const problems: string[] = [];
    if (!raw.trim()) return { sentences: 0, problems: ["没有回复"] };
    const splitter = new SentenceSplitter();
    const parts = [...splitter.push(raw), ...splitter.flush()];
    let untagged = 0;
    let long = 0;
    for (const s of parts) {
        const p = parseSentence(s, null);
        if (!p.emotion && !p.silent) untagged++;
        if (Array.from(p.display).length > 40) long++;
    }
    const sentences = countSentences(raw);
    if (untagged) problems.push(`${untagged} 句没有表情标签`);
    if (long) problems.push(`${long} 句超过 40 字`);
    if (sentences > 5) problems.push(`说了 ${sentences} 句（规定最多 5 句）`);
    if (/[（(][^（）()]{1,40}[）)]|\*[^*]{1,40}\*/.test(raw.replace(/〔[^〕]*〕/g, ""))) problems.push("用括号写了动作或旁白");
    if (/\p{Extended_Pictographic}/u.test(raw)) problems.push("用了表情符号");
    if (/^\s*[-#>]|\*\*/m.test(raw)) problems.push("用了 Markdown");
    if (/提示词|设定|\bAI\b|人工智能|语言模型|大模型/.test(raw)) problems.push("说了出戏的词");
    if (/<\/?context>|现在：\d{4}年/.test(raw)) problems.push("复述了程序附上的 <context>");
    return { sentences, problems };
}

// ---------- the page ----------

function page(data: unknown): string {
    const json = JSON.stringify(data).replace(/</g, "\\u003c");
    return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>弗洛洛盲测</title>
<style>
:root{--ink:#1f1d2b;--muted:#6b6880;--line:#e4e1ee;--bg:#f7f6fb;--card:#fff;--accent:#6a4fb3;--warn:#b4493a;--ok:#2f7d5b}
*{box-sizing:border-box}body{margin:0;font:15px/1.6 -apple-system,"PingFang SC","Hiragino Sans GB",sans-serif;color:var(--ink);background:var(--bg)}
main{max-width:860px;margin:0 auto;padding:28px 20px 80px}h1{font-size:22px;margin:0 0 6px}
.lead{color:var(--muted);margin:0 0 22px}.case{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:18px 18px 8px;margin:0 0 18px}
.meta{color:var(--muted);font-size:13px;margin-bottom:8px}.before{border-left:3px solid var(--line);padding-left:10px;margin:0 0 10px;font-size:14px;color:var(--muted)}
.before div{margin:2px 0}.said{font-weight:600;margin:0 0 12px}.opt{border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin:0 0 10px;display:grid;grid-template-columns:28px 1fr;gap:8px}
.opt.best{border-color:var(--accent);box-shadow:0 0 0 2px #6a4fb322}.name{font-weight:700;color:var(--accent)}.s{margin:0 0 2px}
.tag{display:inline-block;font-size:11px;color:var(--muted);background:#f0eef7;border-radius:4px;padding:0 5px;margin-right:6px;vertical-align:1px}
.err{color:var(--warn)}.pick{display:flex;gap:14px;flex-wrap:wrap;font-size:13px;color:var(--muted);margin-top:6px}.pick label{cursor:pointer}
.reveal{display:none;font-size:13px;margin-top:6px;padding-top:6px;border-top:1px dashed var(--line)}.revealed .reveal{display:block}
.who{font-weight:600}.bad{color:var(--warn)}.good{color:var(--ok)}
button{font:inherit;background:var(--accent);color:#fff;border:0;border-radius:8px;padding:9px 16px;cursor:pointer}button:disabled{opacity:.45;cursor:default}
#tally{display:none;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 18px;margin-top:18px}.revealed #tally{display:block}
table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line)}
textarea{width:100%;min-height:70px;font:inherit;border:1px solid var(--line);border-radius:8px;padding:8px;margin-top:6px}
.bar{position:sticky;bottom:0;background:linear-gradient(transparent,var(--bg) 30%);padding:18px 0 10px;display:flex;gap:12px;align-items:center}
.hint{color:var(--muted);font-size:13px}
</style></head><body><main>
<h1>哪一个最像她？</h1>
<p class="lead">下面是你们真实聊过的几个时刻。每一题有几个回复：一个是当时 Claude 真的回你的，其余是别家模型看着同样的人设卡、记忆和前文写的。名字已经打乱。每题点一个「最像她」，觉得出戏的勾上「出戏」。都选完再点「揭晓」。这个页面只在你电脑上，选择会自动存着。</p>
<div id="cases"></div>
<section id="tally"><h2 style="font-size:18px;margin:0 0 10px">结果</h2><div id="table"></div>
<p class="hint" style="margin-top:14px">一句话感受（可不填）：</p><textarea id="feel" placeholder="比如：Kimi 更像她但有点啰嗦"></textarea>
<p class="hint">下面这段只有统计数字，不含聊天内容，可以直接复制发给我：</p><textarea id="copy" readonly></textarea></section>
<div class="bar"><button id="go" disabled>揭晓</button><span class="hint" id="left"></span></div>
</main>
<script id="data" type="application/json">${json}</script>
<script>
const D = JSON.parse(document.getElementById("data").textContent);
const KEY = "phrolova-blind-" + D.runId;
const saved = JSON.parse(localStorage.getItem(KEY) || "{}");
const names = ["甲", "乙", "丙", "丁", "戊"];
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
function sentences(raw) {
  const out = []; const re = /((?:〔[^〔〕]*〕\\s*)*)([^〔]*)/g; let m;
  while ((m = re.exec(raw)) && m[0]) { const text = m[2].trim(); const tags = m[1].replace(/[〔〕]/g, " ").trim(); if (text || tags) out.push({ tags, text }); }
  return out;
}
function render() {
  const root = document.getElementById("cases"); root.innerHTML = "";
  D.cases.forEach((c, ci) => {
    const pick = saved[c.id] || {}; const el = document.createElement("section"); el.className = "case";
    const before = c.before.map((b) => '<div><b>' + b.who + '：</b>' + esc(b.text) + '</div>').join("");
    let html = '<div class="meta">第 ' + (ci + 1) + ' 题 · ' + esc(c.when) + (c.source === "phone" ? " · 手机发的" : c.source === "call" ? " · 视频通话里说的" : "") + '</div>';
    if (before) html += '<div class="before">' + before + '</div>';
    html += '<p class="said">他：' + esc(c.said) + '</p>';
    c.options.forEach((o, oi) => {
      const body = o.error ? '<p class="s err">（没有回复：' + esc(o.error) + '）</p>' : sentences(o.raw).map((s) => '<p class="s">' + (s.tags ? '<span class="tag">' + esc(s.tags) + '</span>' : '') + esc(s.text) + '</p>').join("");
      const probs = o.check.problems.length ? '<span class="bad">' + esc(o.check.problems.join("；")) + '</span>' : '<span class="good">格式没问题</span>';
      const speed = o.firstTextMs != null ? ' · 第一个字 ' + (o.firstTextMs / 1000).toFixed(1) + ' 秒' : '';
      const cost = o.usd != null ? ' · 约 $' + o.usd.toFixed(4) : '';
      html += '<div class="opt' + (pick.best === oi ? ' best' : '') + '"><div class="name">' + names[oi] + '</div><div>' + body +
        '<div class="pick"><label><input type="radio" name="b' + c.id + '" data-c="' + c.id + '" data-o="' + oi + '" data-k="best"' + (pick.best === oi ? ' checked' : '') + '> 最像她</label>' +
        '<label><input type="checkbox" data-c="' + c.id + '" data-o="' + oi + '" data-k="off"' + ((pick.off || []).includes(oi) ? ' checked' : '') + '> 出戏</label></div>' +
        '<div class="reveal"><span class="who">' + esc(o.label) + '</span> · ' + probs + speed + cost + (o.note ? ' · <span class="bad">' + esc(o.note) + '</span>' : '') + '</div></div></div>';
    });
    el.innerHTML = html; root.appendChild(el);
  });
  root.querySelectorAll("input").forEach((i) => i.addEventListener("change", () => {
    const c = i.dataset.c, o = Number(i.dataset.o); const p = saved[c] || (saved[c] = {});
    if (i.dataset.k === "best") p.best = o; else { const s = new Set(p.off || []); i.checked ? s.add(o) : s.delete(o); p.off = [...s]; }
    localStorage.setItem(KEY, JSON.stringify(saved));
    i.closest(".case").querySelectorAll(".opt").forEach((el, oi) => el.classList.toggle("best", p.best === oi));
    status(); if (document.body.classList.contains("revealed")) tally();
  }));
}
function status() {
  const left = D.cases.filter((c) => saved[c.id]?.best === undefined).length;
  document.getElementById("go").disabled = left > 0 && !document.body.classList.contains("revealed");
  document.getElementById("left").textContent = left ? "还有 " + left + " 题没选「最像她」" : "都选好了";
}
function tally() {
  const rows = {};
  for (const c of D.cases) c.options.forEach((o, oi) => {
    const r = rows[o.label] || (rows[o.label] = { best: 0, off: 0, n: 0, probs: 0, ms: [], usd: 0, errors: 0 });
    r.n++; if (saved[c.id]?.best === oi) r.best++; if ((saved[c.id]?.off || []).includes(oi)) r.off++;
    if (o.check.problems.length) r.probs++; if (o.firstTextMs != null) r.ms.push(o.firstTextMs); if (o.usd) r.usd += o.usd; if (o.error) r.errors++;
  });
  const avg = (a) => a.length ? (a.reduce((x, y) => x + y, 0) / a.length / 1000).toFixed(1) + " 秒" : "—";
  let t = '<table><tr><th>是谁</th><th>最像她</th><th>出戏</th><th>格式有问题</th><th>没回</th><th>平均第一个字</th><th>这次花了</th></tr>';
  const lines = [];
  for (const [label, r] of Object.entries(rows).sort((a, b) => b[1].best - a[1].best)) {
    t += '<tr><td>' + esc(label) + '</td><td>' + r.best + ' / ' + r.n + '</td><td>' + r.off + '</td><td>' + r.probs + '</td><td>' + r.errors + '</td><td>' + avg(r.ms) + '</td><td>' + (r.usd ? '$' + r.usd.toFixed(3) : '—') + '</td></tr>';
    lines.push(label + "：最像她 " + r.best + "/" + r.n + "，出戏 " + r.off + "，格式问题 " + r.probs + "，没回 " + r.errors + "，第一个字 " + avg(r.ms));
  }
  document.getElementById("table").innerHTML = t + '</table><p class="hint">每次回复的花费按公开价估算，以百炼账单为准。Claude 那一列是当时的真实回复，没有重新花钱。</p>';
  const feel = document.getElementById("feel");
  const upd = () => document.getElementById("copy").value = "盲测结果（" + D.cases.length + " 题）\\n" + lines.join("\\n") + (feel.value.trim() ? "\\n感受：" + feel.value.trim() : "") + "\\n" + D.notes.join("\\n");
  feel.oninput = upd; upd();
}
document.getElementById("go").onclick = () => { document.body.classList.add("revealed"); tally(); status(); localStorage.setItem(KEY + "-revealed", "1"); };
if (localStorage.getItem(KEY + "-revealed")) { document.body.classList.add("revealed"); }
render(); status(); if (document.body.classList.contains("revealed")) tally();
</script></body></html>`;
}

// ---------- run ----------

function shuffled<T>(items: T[], seed: number): T[] {
    const a = [...items];
    let s = seed * 2654435761 + 1;
    for (let i = a.length - 1; i > 0; i--) {
        s = (s * 1103515245 + 12345) % 2147483648;
        const j = s % (i + 1);
        [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a;
}

/**
 * The key, typed or pasted with nothing shown (raw mode: the terminal echoes nothing, and neither do we). From a pipe
 * it is read as is.
 */
function askKey(): Promise<string> {
    const fromEnv = process.env["DASHSCOPE_API_KEY"]?.trim();
    if (fromEnv) return Promise.resolve(fromEnv);
    const stdin = process.stdin;
    process.stdout.write("粘贴百炼的 API Key（屏幕上不会出现，也不会保存），然后按回车：");
    return new Promise((resolve) => {
        if (!stdin.isTTY) {
            let buf = "";
            stdin.setEncoding("utf8");
            stdin.on("data", (d: string) => (buf += d));
            stdin.on("end", () => resolve(buf.trim().split(/\s+/).pop() ?? ""));
            return;
        }
        let key = "";
        const finish = (): void => {
            stdin.off("data", onData);
            stdin.setRawMode(false);
            stdin.pause();
            const clean = key.replace(/\x1b\[[0-9;]*[~A-Za-z]/g, "").trim();
            process.stdout.write(`\n（收到 ${clean.length} 个字符）\n`);
            resolve(clean);
        };
        const onData = (chunk: string): void => {
            for (const ch of chunk) {
                if (ch === "\r" || ch === "\n" || ch === "\u0004") return finish();
                if (ch === "\u0003") {
                    stdin.setRawMode(false);
                    process.stdout.write("\n");
                    process.exit(130);
                }
                if (ch === "\u007f" || ch === "\b") key = key.slice(0, -1);
                else key += ch;
            }
        };
        stdin.setEncoding("utf8");
        stdin.setRawMode(true);
        stdin.resume();
        stdin.on("data", onData);
    });
}

function confirm(question: string): Promise<boolean> {
    return new Promise((resolve) => {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        rl.question(question, (a) => {
            rl.close();
            resolve(/^(y|yes|是|好|1)$/i.test(a.trim()));
        });
    });
}

const chars = (blocks: { text?: string; content?: string }[]): number => blocks.reduce((n, b) => n + Array.from(b.text ?? b.content ?? "").length, 0);
const when = (t: string): string => {
    const d = new Date(t);
    return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

async function main(): Promise<void> {
    const reader = new MemoryStore(MEMORY_DIR, defaultPersona);
    const entries = readAllLog(reader);
    if (!entries.length) throw new Error(`在 ${MEMORY_DIR} 里没找到聊天记录`);
    const moments = pickMoments(entries, CASES);
    if (!moments.length) throw new Error("聊天记录里没找到「你说一句、她回一句」的时刻");
    const life = readLife();
    const cases = moments.map((m, i) => buildCase(i + 1, entries, m, life));

    // rough size: Chinese is about one token per 1.4 characters here; the first real reply gives the true count
    const avgChars = cases.reduce((n, c) => n + chars(c.system) + chars(c.messages), 0) / cases.length;
    const estTokens = Math.round(avgChars / 1.4);
    const estUsd = MODELS.reduce((n, options) => n + cases.length * costOf(options[0]!, { input: estTokens, cacheRead: 0, cacheWrite: 0, output: options[0]!.startsWith("kimi") ? 1200 : 150 }), 0);
    console.log(`找到 ${cases.length} 个时刻（从最近 ${RECENT_POOL} 个里平均挑），每次请求约 ${Math.round(avgChars)} 字 ≈ ${estTokens} token。`);
    console.log(`要问的模型：${MODELS.map((m) => m.join(" 或 ")).join("、")}。估计一共花 $${estUsd.toFixed(2)}，上限 $${MAX_USD}（到了就停）。`);
    console.log(`发出去的是：人设卡、记忆（关于你、关系、心事、最近日记等）和每个时刻前面最多 ${HISTORY} 条聊天，发到阿里云百炼国际站（${new URL(BASE_URL).host}）。`);

    if (DRY) {
        const c = cases[cases.length - 1]!;
        console.log("\n--dry-run：什么都没发。最后一个时刻的请求长这样（截取）：\n");
        console.log(c.system.map((b) => b.text.slice(0, 600)).join("\n…\n"));
        console.log("\n…最后一条消息：\n" + c.messages[c.messages.length - 1]!.content);
        console.log(`\n历史 ${c.messages.length - 1} 条；Claude 当时回：${c.claude}`);
        return;
    }
    if (!FAKE && !(await confirm("开始吗？输入 y 回车："))) return;

    const key = FAKE ? "fake" : await askKey();
    if (!key) throw new Error("没有 API Key");
    const client = new Anthropic({ apiKey: key, baseURL: BASE_URL, defaultHeaders: { "x-api-key": key }, maxRetries: 2, timeout: 120_000 });
    console.log("先确认哪些模型这个账号能用…");
    const models = await resolveModels(client);
    if (!models.length) throw new Error("一个模型都用不了，看上面的报错");
    console.log(`能用：${models.join("、")}`);

    const runId = new Date().toISOString().replace(/[-:]/g, "").slice(0, 13);
    const notes: string[] = [];
    let spent = 0;
    const done: { c: Case; replies: Reply[] }[] = [];
    for (const c of cases) {
        if (done.length) {
            const perCase = spent / done.length;
            if (spent + perCase > MAX_USD) {
                notes.push(`花到 $${spent.toFixed(2)} 停了，只做了 ${done.length} 题`);
                console.log(`快到上限了，停在第 ${done.length} 题。`);
                break;
            }
        }
        process.stdout.write(`第 ${c.id}/${cases.length} 题 ${when(c.at)} …`);
        const replies = await Promise.all(models.map((m) => ask(client, m, c)));
        for (const r of replies) spent += r.usd;
        done.push({ c, replies });
        console.log(" " + replies.map((r) => `${r.model} ${r.error ? "没回" : `${((r.firstTextMs ?? r.totalMs) / 1000).toFixed(1)}秒`}`).join("，") + `（累计 $${spent.toFixed(3)}）`);
    }

    const seen = new Set<string>();
    for (const { replies } of done) for (const r of replies) if (r.note && !seen.has(r.model)) {
        seen.add(r.model);
        notes.push(`${r.model}：${r.note}`);
    }
    const blocked = done.flatMap(({ replies }) => replies.filter((r) => r.error)).map((r) => `${r.model}：${r.error}`);
    if (blocked.length) notes.push(`没回的：${[...new Set(blocked)].slice(0, 5).join("；")}`);
    const cache = models.map((m) => {
        const all = done.flatMap(({ replies }) => replies.filter((r) => r.model === m));
        const read = all.reduce((n, r) => n + r.usage.cacheRead, 0);
        const input = all.reduce((n, r) => n + r.usage.input + r.usage.cacheRead + r.usage.cacheWrite, 0);
        return `${m} 缓存命中 ${input ? Math.round((read / input) * 100) : 0}%`;
    });
    notes.push(`一共约 $${spent.toFixed(3)}；${cache.join("，")}`);

    const data = {
        runId,
        notes,
        cases: done.map(({ c, replies }) => {
            const options = [
                { label: "Claude（当时真实的回复）", raw: c.claude, error: null, note: null, firstTextMs: null, usd: null, check: check(c.claude) },
                ...replies.map((r) => ({ label: r.model, raw: r.raw, error: r.error, note: r.note, firstTextMs: r.firstTextMs, usd: r.usd, check: r.error ? { sentences: 0, problems: ["没有回复"] } : check(r.raw) }))
            ];
            return { id: c.id, when: when(c.at), source: c.source, said: c.said, before: c.before, options: shuffled(options, c.id * 7 + Number(runId.slice(-4))) };
        })
    };
    mkdirSync(OUT_DIR, { recursive: true });
    const file = join(OUT_DIR, `盲测-${runId}.html`);
    writeFileSync(file, page(data), "utf8");
    console.log(`\n好了：${file}\n用浏览器打开它，选完点「揭晓」。${notes.join("\n")}`);
}

main().catch((err: unknown) => {
    console.error(`\n出错了：${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
});
