// Searching and reading the web on the app's side, for her outings on 阿里云百炼 (Claude does both on Anthropic's
// servers). Searches go to 百炼's own web search, through a small model that only sees the search words; pages are
// fetched here and cut down to their text. Nothing about you goes along: only her search words and the page addresses.
//
// Both take a `fetch` so tests (and the Electron main process, with its system proxy) can bring their own.
import { ChatError } from "./provider";
import { costOf, type TokenUsage } from "./usage";

/** One search result: a page the model may read and cite */
export interface SearchHit {
    url: string;
    title: string;
    /** The site's name, when the search says it */
    site: string;
}

export interface SearchOutcome {
    hits: SearchHit[];
    /** What the search model wrote about the results (a short overview with [n] references) */
    overview: string;
    /** Searches billed (one call can search more than once) */
    searches: number;
    /** What the call cost beyond the per-search fee: the search model's tokens */
    tokenUsd: number;
}

export interface PageOutcome {
    /** Where the page ended up after redirects */
    url: string;
    title: string;
    text: string;
}

export interface WebTools {
    search(query: string, signal?: AbortSignal): Promise<SearchOutcome>;
    /** The page's text, at most `maxChars` characters; throws a PageError when it can't or may not be read */
    read(url: string, maxChars: number, signal?: AbortSignal): Promise<PageOutcome>;
}

export class PageError extends Error {}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

// ---------- reading a page ----------

/** A plain name for the program; no personal details */
export const PAGE_USER_AGENT = "Mozilla/5.0 (compatible; PhrolovaCompanion/0.2; personal desktop companion)";
const PAGE_TIMEOUT_MS = 20_000;
const MAX_PAGE_BYTES = 3 * 1024 * 1024;
const MAX_REDIRECTS = 5;

/** Hosts on this computer or its network: never fetched, whatever a search returned */
export function privateHost(host: string): boolean {
    const h = host.toLowerCase().replace(/^\[|\]$/g, "");
    if (h === "localhost" || /\.(localhost|local|internal|lan|home|arpa)$/.test(h) || (!h.includes(".") && !h.includes(":"))) return true;
    const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (v4) {
        const [a, b] = [Number(v4[1]), Number(v4[2])];
        return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
    }
    if (h.includes(":")) return h === "::1" || h === "::" || /^f[cd]/.test(h) || /^fe[89ab]/.test(h) || h.startsWith("::ffff:");
    return false;
}

/** The page's address checked: http(s) on a public host, or null */
export function publicUrl(raw: string): URL | null {
    try {
        const u = new URL(raw);
        if (u.protocol !== "http:" && u.protocol !== "https:") return null;
        if (u.username || u.password) return null;
        return privateHost(u.hostname) ? null : u;
    } catch {
        return null;
    }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", middot: "·", hellip: "…", mdash: "—", ndash: "–", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", copy: "©" };

function decodeEntities(s: string): string {
    return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
        if (e[0] === "#") {
            const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
            return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all;
        }
        return ENTITIES[e.toLowerCase()] ?? all;
    });
}

/** A page the site says AI may not use (robots meta, e.g. noai) */
export function forbidsAi(html: string, robotsHeader: string | null): boolean {
    const says = (v: string): boolean => /\bno-?ai\b|\bnoimageai\b/i.test(v);
    if (robotsHeader && says(robotsHeader)) return true;
    for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
        const tag = m[0];
        if (/name\s*=\s*["']?(robots|googlebot|ai|claudebot|gptbot)\b/i.test(tag)) {
            const content = tag.match(/content\s*=\s*["']([^"']*)["']/i)?.[1] ?? "";
            if (says(content)) return true;
        }
    }
    return false;
}

/** The title and readable text of an HTML page: scripts, menus, headers and footers left out */
export function htmlToText(html: string): { title: string; text: string } {
    const og = html.match(/<meta\b[^>]*property\s*=\s*["']og:title["'][^>]*>/i)?.[0].match(/content\s*=\s*["']([^"']*)["']/i)?.[1];
    const titleTag = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1];
    const title = decodeEntities((og || titleTag || "").replace(/\s+/g, " ").trim());
    // the head (title, metadata) is not part of the text, even on a page without a <body> tag
    let body = html.match(/<body\b[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html.replace(/<head\b[\s\S]*?<\/head>|<title\b[\s\S]*?<\/title>/gi, " ");
    // the article itself, when the page marks it
    const main = body.match(/<(article|main)\b[^>]*>([\s\S]*?)<\/\1>/i)?.[2];
    if (main && main.replace(/<[^>]+>/g, "").trim().length > 200) body = main;
    body = body
        .replace(/<!--[\s\S]*?-->/g, " ")
        .replace(/<(script|style|noscript|svg|template|iframe|nav|header|footer|aside|form|button|select)\b[\s\S]*?<\/\1>/gi, " ")
        .replace(/<(br|hr)\b[^>]*>/gi, "\n")
        .replace(/<\/(p|div|section|li|h[1-6]|tr|blockquote|pre|dd|dt|figcaption)>/gi, "\n")
        .replace(/<li\b[^>]*>/gi, "\n- ")
        .replace(/<[^>]+>/g, " ");
    const text = decodeEntities(body)
        .split("\n")
        .map((l) => l.replace(/[ \t 　]+/g, " ").trim())
        .filter(Boolean)
        .join("\n")
        .replace(/\n{3,}/g, "\n\n");
    return { title, text };
}

/** The character set a page says it uses (header first, then the page itself) */
function charsetOf(contentType: string, head: Uint8Array): string {
    const fromHeader = contentType.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1];
    if (fromHeader) return fromHeader.toLowerCase();
    const ascii = new TextDecoder("latin1").decode(head.subarray(0, 4096));
    return (ascii.match(/<meta\b[^>]*charset\s*=\s*["']?([\w-]+)/i)?.[1] ?? "utf-8").toLowerCase();
}

function decode(bytes: Uint8Array, charset: string): string {
    try {
        return new TextDecoder(charset === "gb2312" || charset === "gbk" ? "gb18030" : charset).decode(bytes);
    } catch {
        return new TextDecoder("utf-8").decode(bytes);
    }
}

/** Reads a page: public http(s) only, HTML or plain text, not too big, not a site that says no to AI */
export async function readPage(fetchFn: FetchLike, raw: string, maxChars: number, signal?: AbortSignal): Promise<PageOutcome> {
    const url = publicUrl(raw);
    if (!url) throw new PageError("这个网址不能读（不是公开的网页）");
    const timeout = AbortSignal.timeout(PAGE_TIMEOUT_MS);
    const get = async (target: URL, redirect: RequestRedirect): Promise<Response> => {
        try {
            return await fetchFn(target.href, {
                headers: { "User-Agent": PAGE_USER_AGENT, Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5", "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8,ja;q=0.6" },
                redirect,
                signal: signal ? AbortSignal.any([signal, timeout]) : timeout
            });
        } catch (err) {
            if (signal?.aborted) throw err;
            throw new PageError(`打不开：${(err as Error).message}`);
        }
    };
    // redirects are followed one at a time, so a page can't send the request on to this computer or its network
    let at = url;
    let res = await get(at, "manual");
    for (let hops = 0; res.status >= 300 && res.status < 400 && res.headers.get("location"); hops++) {
        if (hops >= MAX_REDIRECTS) throw new PageError("这个网址跳转太多次");
        const next = publicUrl(new URL(res.headers.get("location") ?? "", at).href);
        if (!next) throw new PageError("这个网址跳到了不能读的地方");
        at = next;
        res = await get(at, "manual");
    }
    // a fetch that hides where a redirect goes: let it follow, and check where it ended up
    if (res.type === "opaqueredirect") res = await get(at, "follow");
    const finalUrl = res.url ? publicUrl(res.url) : at;
    if (!finalUrl) throw new PageError("这个网址跳到了不能读的地方");
    if (!res.ok) throw new PageError(`打不开（HTTP ${res.status}）`);
    const type = res.headers.get("content-type") ?? "";
    const isHtml = /html|xml/i.test(type) || !type;
    if (!isHtml && !/^text\/plain/i.test(type)) throw new PageError(`不是网页（${type.split(";")[0]}）`);
    if (Number(res.headers.get("content-length") ?? 0) > MAX_PAGE_BYTES) throw new PageError("网页太大");
    const bytes = new Uint8Array(await res.arrayBuffer()).subarray(0, MAX_PAGE_BYTES);
    const page = decode(bytes, charsetOf(type, bytes));
    if (isHtml && forbidsAi(page, res.headers.get("x-robots-tag"))) throw new PageError("这个网站写明不许 AI 读取");
    const { title, text } = isHtml ? htmlToText(page) : { title: "", text: page.trim() };
    if (!text) throw new PageError("网页里没有能读的文字");
    const chars = Array.from(text);
    return { url: finalUrl.href, title, text: chars.length > maxChars ? `${chars.slice(0, maxChars).join("")}\n（后面还有，没读完）` : text };
}

// ---------- searching on 百炼 ----------

/** The small model behind a search: it searches and writes a short overview; it only sees the search words */
export const SEARCH_MODEL = "qwen3.7-flash";
/** What one search costs on the international site (Singapore): $10 per 1,000 */
export const BAILIAN_SEARCH_USD = 0.01;
const SEARCH_TIMEOUT_MS = 60_000;

const SEARCH_SYSTEM = `你是搜索助手。联网搜索用户给的关键词，然后用中文简要列出找到的东西：每个有用的结果一两句，写明来源编号，例如 [1]。只写搜索结果里真有的事实，不加推测，不超过 400 字。`;

interface SearchChunk {
    code?: string;
    message?: string;
    output?: {
        choices?: { message?: { content?: string | { text?: string }[] } }[];
        search_info?: { search_results?: { url?: unknown; title?: unknown; site_name?: unknown; index?: unknown }[] };
    };
    usage?: { input_tokens?: number; output_tokens?: number; plugins?: { search?: { count?: number } } };
}

/** The chunks of a DashScope reply: a stream of `data:` lines, or one JSON body */
export function searchChunks(body: string): SearchChunk[] {
    const t = body.trim();
    if (t.startsWith("{")) {
        try {
            return [JSON.parse(t) as SearchChunk];
        } catch {
            return [];
        }
    }
    const out: SearchChunk[] = [];
    for (const line of t.split(/\r?\n/)) {
        const m = line.match(/^data:\s*(.*)$/);
        if (!m || !m[1] || m[1] === "[DONE]") continue;
        try {
            out.push(JSON.parse(m[1]) as SearchChunk);
        } catch {
            // a broken line: skip it
        }
    }
    return out;
}

/** What a search reply says: the pages found, the model's overview, how many searches and tokens */
export function readSearchReply(body: string): { hits: SearchHit[]; overview: string; searches: number; usage: TokenUsage; error: string | null } {
    const hits = new Map<string, SearchHit>();
    let overview = "";
    let searches = 0;
    let usage: TokenUsage = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
    let error: string | null = null;
    for (const c of searchChunks(body)) {
        if (c.code && !c.output) error = `${c.code}: ${c.message ?? ""}`;
        const content = c.output?.choices?.[0]?.message?.content;
        if (typeof content === "string") overview += content;
        else if (Array.isArray(content)) overview += content.map((p) => (typeof p?.text === "string" ? p.text : "")).join("");
        for (const r of c.output?.search_info?.search_results ?? []) {
            const url = typeof r.url === "string" ? r.url.trim() : "";
            if (!publicUrl(url) || hits.has(url)) continue;
            hits.set(url, { url, title: typeof r.title === "string" ? r.title.replace(/\s+/g, " ").trim() : "", site: typeof r.site_name === "string" ? r.site_name.trim() : "" });
        }
        if (c.usage) {
            usage = { input: c.usage.input_tokens ?? usage.input, cacheWrite: 0, cacheRead: 0, output: c.usage.output_tokens ?? usage.output };
            searches = Math.max(searches, c.usage.plugins?.search?.count ?? 0);
        }
    }
    // a search that found pages was billed, whether or not it said so
    if (hits.size && !searches) searches = 1;
    return { hits: [...hits.values()], overview: overview.trim(), searches, usage, error };
}

/** One search on 百炼 (DashScope's own API, "agent" search with the sources returned) */
export async function bailianSearch(fetchFn: FetchLike, host: string, apiKey: string, query: string, signal?: AbortSignal): Promise<SearchOutcome> {
    const timeout = AbortSignal.timeout(SEARCH_TIMEOUT_MS);
    let res: Response;
    try {
        res = await fetchFn(`${host}/api/v1/services/aigc/multimodal-generation/generation`, {
            method: "POST",
            headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "X-DashScope-SSE": "enable" },
            body: JSON.stringify({
                model: SEARCH_MODEL,
                input: {
                    messages: [
                        { role: "system", content: [{ text: SEARCH_SYSTEM }] },
                        { role: "user", content: [{ text: query }] }
                    ]
                },
                parameters: {
                    enable_search: true,
                    search_options: { search_strategy: "agent", enable_source: true },
                    incremental_output: true,
                    result_format: "message",
                    enable_thinking: false,
                    max_tokens: 800
                }
            }),
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout
        });
    } catch (err) {
        if (signal?.aborted) throw new ChatError("aborted", "aborted");
        throw new ChatError("network", (err as Error).message);
    }
    const body = await res.text();
    if (!res.ok) {
        const detail = searchChunks(body)[0]?.message ?? body.slice(0, 200);
        const kind = res.status === 401 || res.status === 403 ? "auth" : res.status === 429 ? "busy" : res.status >= 500 ? "busy" : /arrearage|overdue|good standing/i.test(body) ? "credit" : "other";
        throw new ChatError(kind, `search failed (HTTP ${res.status}): ${detail}`);
    }
    const r = readSearchReply(body);
    if (r.error && !r.hits.length) throw new ChatError("other", `search failed: ${r.error}`);
    return { hits: r.hits, overview: r.overview, searches: r.searches, tokenUsd: costOf(SEARCH_MODEL, r.usage) };
}

/** The app's web tools on 百炼: its search, and pages read through `fetchFn` */
export function bailianWeb(fetchFn: FetchLike, host: string, apiKey: string): WebTools {
    return {
        search: (query, signal) => bailianSearch(fetchFn, host, apiKey, query, signal),
        read: (url, maxChars, signal) => readPage(fetchFn, url, maxChars, signal)
    };
}
