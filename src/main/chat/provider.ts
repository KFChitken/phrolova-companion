// Talking to Claude. ChatCore depends on the ChatProvider interface, so another provider (阿里云百炼, see bailian.ts,
// or the fake one used by tests and screenshots) can be swapped in.
import Anthropic, {
    APIConnectionError,
    APIError,
    APIUserAbortError,
    AuthenticationError,
    BadRequestError,
    PermissionDeniedError,
    RateLimitError
} from "@anthropic-ai/sdk";

import { type JudgeModelId, type ModelId, providerOf } from "../../shared/chat";
import type { SystemBlock } from "./prompt";
import type { TokenUsage } from "./usage";

export interface ChatMessage {
    role: "user" | "assistant";
    content: string;
    /** A picture shown with this message (「让她看一眼」): sent once, then dropped from the history */
    image?: { mediaType: "image/jpeg" | "image/png"; data: string };
}

type CachedText = { type: "text"; text: string; cache_control: { type: "ephemeral" } };

/**
 * The messages as the API takes them: a message with a picture becomes [image, text]. With `cacheLastReply`, her
 * latest reply carries a cache breakpoint: everything up to it stays the same next time (only the newest message
 * changes, when it loses its <context> block), so the next request reads it from the cache.
 */
export function apiMessages(
    messages: ChatMessage[],
    opts: { cacheLastReply?: boolean } = {}
): { role: "user" | "assistant"; content: string | (ContentPart | CachedText)[] }[] {
    let cacheAt = -1;
    if (opts.cacheLastReply) for (let i = messages.length - 1; i >= 0 && cacheAt < 0; i--) if (messages[i]!.role === "assistant" && !messages[i]!.image) cacheAt = i;
    return messages.map((m, i) =>
        m.image
            ? { role: m.role, content: [{ type: "image", source: { type: "base64", media_type: m.image.mediaType, data: m.image.data } }, { type: "text", text: m.content }] }
            : i === cacheAt
              ? { role: m.role, content: [{ type: "text", text: m.content, cache_control: { type: "ephemeral" } }] }
              : { role: m.role, content: m.content }
    );
}

export interface ChatRequest {
    model: ModelId;
    system: SystemBlock[];
    messages: ChatMessage[];
}

/** A piece of a message that carries pictures (she looks at avatar candidates) */
export type ContentPart = { type: "text"; text: string } | { type: "image"; source: { type: "base64"; media_type: "image/jpeg" | "image/png"; data: string } };

export interface JsonMessage {
    role: "user" | "assistant";
    content: string | ContentPart[];
}

export interface JsonRequest {
    model: ModelId;
    system: SystemBlock[];
    messages: JsonMessage[];
    schema: Record<string, unknown>;
    /** Stops the request (quitting while memory is being reorganised); the tokens used so far come with the error */
    signal?: AbortSignal;
    /** Slow, careful work (reorganising memory): models whose thinking can be switched off think for this one */
    deep?: boolean;
}

/** A quick decision by a small model, as her: a short JSON answer, little thinking */
export interface DecideRequest {
    model: Exclude<JudgeModelId, "off">;
    system: SystemBlock[];
    messages: JsonMessage[];
    schema: Record<string, unknown>;
}

/** What one outing on the web has spent so far */
export interface BrowseSpend {
    usage: TokenUsage;
    searches: number;
    fetches: number;
    /** Money spent on the side, beyond the browsing model's tokens and the searches (the model behind a 百炼 search) */
    extraUsd?: number;
}

/** One outing on the web: search and read pages, then hand back notes through the `submit` tool */
export interface BrowseRequest {
    model: ModelId;
    system: string;
    user: string;
    maxSearches: number;
    maxFetches: number;
    /** Sites she never visits */
    blockedDomains: string[];
    /** A page read is cut to about this many tokens */
    maxPageTokens: number;
    /** The tool the notes come back through; its input is the notes */
    submit: { name: string; description: string; schema: Record<string, unknown> };
    /** Asked after each request: true stops the outing (no notes) */
    overBudget: (spent: BrowseSpend) => boolean;
    signal?: AbortSignal;
}

export type BrowseStop = "submitted" | "no_notes" | "over_budget" | "too_long" | "refusal" | "max_tokens";

export interface BrowseResult extends BrowseSpend {
    /** The submit tool's input as the model wrote it (not yet checked), or null */
    notes: unknown;
    /** Every http(s) page the searches and reads returned: the only links notes may point to */
    sources: { url: string; title: string }[];
    stop: BrowseStop;
}

/** One request of a level 3 task (she uses the mouse and keyboard through Claude's computer use toolset) */
export interface ActRequest {
    model: ModelId;
    system: string;
    messages: { role: "user" | "assistant"; content: unknown }[];
    signal?: AbortSignal;
}

/** The parts of a reply the task reads (so tests can feed it plain objects) */
export interface ActReply {
    content: { type: string; [key: string]: unknown }[];
    stop_reason: string | null;
    usage?: RawUsage | null;
}

export interface StreamResult {
    /** "end_turn", "max_tokens", "refusal", ... */
    stopReason: string | null;
    usage: TokenUsage;
}

export type ChatErrorKind = "auth" | "network" | "busy" | "credit" | "bad_request" | "aborted" | "other";

export class ChatError extends Error {
    constructor(
        readonly kind: ChatErrorKind,
        message: string,
        /** Tokens already spent when the request failed part-way (an abort mid-reply) */
        readonly usage?: TokenUsage
    ) {
        super(message);
    }
}

export interface ChatProvider {
    /** Streams a reply; `onText` gets each piece of text as it arrives */
    stream(req: ChatRequest, onText: (text: string) => void, signal: AbortSignal): Promise<StreamResult>;
    /**
     * One reply that follows a JSON schema (used to reorganise memory, her thoughts on an outing, picking an avatar).
     * When it fails part-way, the ChatError carries the tokens already used.
     */
    json<T>(req: JsonRequest): Promise<{ value: T; usage: TokenUsage }>;
    /** A short JSON answer from a small model, quickly (whether she wants to speak first) */
    decide<T>(req: DecideRequest): Promise<{ value: T; usage: TokenUsage }>;
    /** An outing on the web: search and read pages (run by Anthropic's servers on Claude, by the app on 百炼) */
    browse(req: BrowseRequest): Promise<BrowseResult>;
    /** One request of a level 3 task: Claude looks at the screen and says what to click and type (Claude only) */
    act?(req: ActRequest): Promise<ActReply>;
}

export const EMPTY_USAGE: TokenUsage = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };

export interface RawUsage {
    input_tokens?: number | null;
    cache_creation_input_tokens?: number | null;
    /** The same writes by how long they are kept (her lines from the game: an hour, which costs more to write) */
    cache_creation?: { ephemeral_5m_input_tokens?: number | null; ephemeral_1h_input_tokens?: number | null } | null;
    cache_read_input_tokens?: number | null;
    output_tokens?: number | null;
}

/** `cacheWrite1h` is only there when some of the writes were for an hour, so usage without any looks as it always did */
const withHour = (u: TokenUsage, hour: number): TokenUsage => (hour > 0 ? { ...u, cacheWrite1h: hour } : u);

export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
    return withHour(
        { input: a.input + b.input, cacheWrite: a.cacheWrite + b.cacheWrite, cacheRead: a.cacheRead + b.cacheRead, output: a.output + b.output },
        (a.cacheWrite1h ?? 0) + (b.cacheWrite1h ?? 0)
    );
}

export function toUsage(u: RawUsage | undefined, prev: TokenUsage = EMPTY_USAGE): TokenUsage {
    if (!u) return prev;
    return withHour(
        {
            input: u.input_tokens ?? prev.input,
            cacheWrite: u.cache_creation_input_tokens ?? prev.cacheWrite,
            cacheRead: u.cache_read_input_tokens ?? prev.cacheRead,
            output: u.output_tokens ?? prev.output
        },
        u.cache_creation?.ephemeral_1h_input_tokens ?? prev.cacheWrite1h ?? 0
    );
}

/** Request fields that depend on the model (the phone uses them too, when it talks to her while the Mac is away) */
export function modelOptions(model: ModelId): Record<string, unknown> {
    switch (model) {
        case "claude-sonnet-5-5":
            // Thinking only between tool calls; with no tools that means none, so the answer comes fast (her own
            // replies do think a little: see replyOptions)
            return { max_tokens: 2048, thinking: { type: "between_tools" }, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" };
        case "claude-opus-5-5":
            // Thinking can't be turned off on Opus 5.5; it adapts to the (low) effort, so leave room for it
            return { max_tokens: 8000, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" };
        case "claude-haiku-5-5":
            // No server-side fallback on Haiku
            return { max_tokens: 2048, thinking: { type: "disabled" } };
        case "claude-fable-5-2":
            // Memory only: thinking is always on, so it is far too slow to start talking
            return { max_tokens: 16000, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" };
        default:
            throw new ChatError("bad_request", `${model} is not a Claude model`);
    }
}

/**
 * Request fields for her own replies: talking with you, speaking first, looking at a picture, and the phone's pack while
 * the Mac is away. On Sonnet she thinks a little before she answers (adaptive, at the low effort these requests ask
 * for), with room for it: in the owner's blind test on their Mac that kept her closer to herself and made up fewer
 * details than Sonnet answering straight away. Sonnet's other work (quick decisions, memory, outings) doesn't.
 */
export function replyOptions(model: ModelId): Record<string, unknown> {
    if (model === "claude-sonnet-5-5") return { ...modelOptions(model), max_tokens: 8000, thinking: { type: "adaptive" } };
    return modelOptions(model);
}

/** Claude is only asked with Claude's models (a 百炼 model reaching here would mean the wrong provider was picked) */
function assertClaude(model: ModelId): void {
    if (providerOf(model) !== "claude") throw new ChatError("bad_request", `${model} is not a Claude model`);
}

/** The parts of a reply the outing loop reads (so tests can feed it plain objects) */
export interface BrowseReply {
    content: { type: string; [key: string]: unknown }[];
    stop_reason: string | null;
    usage?: (RawUsage & { server_tool_use?: { web_search_requests?: number | null; web_fetch_requests?: number | null } | null }) | null;
}

export const NUDGE = "（请现在调用 submit_notes 工具交回笔记，不要再搜索或读网页。没找到值得记的，就交一个空的 items 列表。）";
/** Requests in one outing: the first, resumes after a pause, and one reminder to hand the notes in */
const MAX_BROWSE_REQUESTS = 5;

const isHttp = (u: unknown): u is string => typeof u === "string" && /^https?:\/\/[^\s]+$/i.test(u);

/** The pages a reply's search and read results contain */
export function sourcesIn(content: BrowseReply["content"]): { url: string; title: string }[] {
    const out: { url: string; title: string }[] = [];
    for (const b of content) {
        if (b.type === "web_search_tool_result" && Array.isArray(b["content"])) {
            for (const r of b["content"] as { type?: string; url?: unknown; title?: unknown }[]) {
                if (r.type === "web_search_result" && isHttp(r.url)) out.push({ url: r.url, title: typeof r.title === "string" ? r.title : "" });
            }
        } else if (b.type === "web_fetch_tool_result") {
            const r = b["content"] as { type?: string; url?: unknown; content?: { title?: unknown } } | undefined;
            if (r?.type === "web_fetch_result" && isHttp(r.url)) out.push({ url: r.url, title: typeof r.content?.title === "string" ? r.content.title : "" });
        }
    }
    return out;
}

/**
 * Runs one outing: sends the request, resumes it when the server pauses a long search turn (the paused reply
 * goes back unchanged), and once reminds the model to hand its notes in if it stopped without them.
 * `send` makes one request with the messages so far.
 */
export async function browseLoop(
    req: Pick<BrowseRequest, "user" | "submit" | "overBudget">,
    send: (messages: { role: "user" | "assistant"; content: unknown }[]) => Promise<BrowseReply>
): Promise<BrowseResult> {
    const messages: { role: "user" | "assistant"; content: unknown }[] = [{ role: "user", content: req.user }];
    const spent: BrowseSpend = { usage: EMPTY_USAGE, searches: 0, fetches: 0 };
    const sources = new Map<string, { url: string; title: string }>();
    let nudged = false;
    const result = (stop: BrowseStop, notes: unknown = null): BrowseResult => ({ ...spent, notes, sources: [...sources.values()], stop });
    for (let i = 0; i < MAX_BROWSE_REQUESTS; i++) {
        const reply = await send(messages);
        spent.usage = addUsage(spent.usage, toUsage(reply.usage ?? undefined));
        spent.searches += reply.usage?.server_tool_use?.web_search_requests ?? 0;
        spent.fetches += reply.usage?.server_tool_use?.web_fetch_requests ?? 0;
        for (const src of sourcesIn(reply.content)) if (!sources.has(src.url)) sources.set(src.url, src);
        if (reply.stop_reason === "refusal") return result("refusal");
        const submitted = reply.content.find((b) => b.type === "tool_use" && b["name"] === req.submit.name);
        if (submitted) {
            // a cut-off tool call parses as a partial object: don't trust it
            if (reply.stop_reason === "max_tokens") return result("max_tokens");
            return result("submitted", submitted["input"] ?? null);
        }
        if (reply.stop_reason === "max_tokens") return result("max_tokens");
        if (req.overBudget(spent)) return result("over_budget");
        if (reply.stop_reason === "pause_turn") {
            messages.push({ role: "assistant", content: reply.content });
            continue;
        }
        if (nudged || !reply.content.length) return result("no_notes");
        nudged = true;
        messages.push({ role: "assistant", content: reply.content });
        messages.push({ role: "user", content: NUDGE });
    }
    return result("too_long");
}

export function classifyError(err: unknown): ChatError {
    if (err instanceof ChatError) return err;
    if (err instanceof APIUserAbortError) return new ChatError("aborted", "aborted");
    if (err instanceof AuthenticationError || err instanceof PermissionDeniedError) return new ChatError("auth", err.message);
    if (err instanceof APIConnectionError) return new ChatError("network", err.message);
    if (err instanceof RateLimitError) return new ChatError("busy", err.message);
    if (err instanceof BadRequestError) {
        // Running out of credit comes back as a 400 that says so (百炼: "Arrearage", the account isn't in good standing)
        return /credit|balance|billing|arrearage|overdue|good standing/i.test(err.message) ? new ChatError("credit", err.message) : new ChatError("bad_request", err.message);
    }
    if (err instanceof APIError && (err.status === 529 || (err.status ?? 0) >= 500)) return new ChatError("busy", err.message);
    if (err instanceof APIError && err.status === 402) return new ChatError("credit", err.message);
    return new ChatError("other", err instanceof Error ? err.message : String(err));
}

export class AnthropicProvider implements ChatProvider {
    private readonly client: Anthropic;

    constructor(apiKey: string) {
        this.client = new Anthropic({ apiKey, maxRetries: 2, timeout: 60_000 });
    }

    async stream(req: ChatRequest, onText: (text: string) => void, signal: AbortSignal): Promise<StreamResult> {
        assertClaude(req.model);
        let usage = EMPTY_USAGE;
        try {
            const stream = this.client.beta.messages.stream(
                {
                    model: req.model,
                    system: req.system,
                    // the system blocks carry two breakpoints (three with her lines from the game, the hour-long one
                    // first); her last reply one more (see apiMessages): four at most, as the API allows
                    messages: apiMessages(req.messages, { cacheLastReply: true }),
                    output_config: { effort: "low" },
                    ...replyOptions(req.model)
                } as Parameters<Anthropic["beta"]["messages"]["stream"]>[0],
                { signal }
            );
            for await (const ev of stream) {
                if (ev.type === "message_start") usage = toUsage(ev.message.usage as RawUsage);
                else if (ev.type === "message_delta") usage = toUsage(ev.usage as RawUsage, usage);
                else if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") onText(ev.delta.text);
            }
            const final = await stream.finalMessage();
            return { stopReason: final.stop_reason ?? null, usage: toUsage(final.usage as RawUsage, usage) };
        } catch (err) {
            const e = classifyError(err);
            throw new ChatError(e.kind, e.message, usage);
        }
    }

    async json<T>(req: JsonRequest): Promise<{ value: T; usage: TokenUsage }> {
        assertClaude(req.model);
        let usage = EMPTY_USAGE;
        try {
            const options = modelOptions(req.model);
            const stream = this.client.beta.messages.stream(
                {
                    model: req.model,
                    system: req.system,
                    messages: req.messages,
                    output_config: { effort: "medium", format: { type: "json_schema", schema: req.schema } },
                    ...options,
                    // Room for the model's own thinking on top of every memory file it rewrites
                    max_tokens: 32000
                } as Parameters<Anthropic["beta"]["messages"]["stream"]>[0],
                { signal: req.signal }
            );
            // follow the usage as it comes, so a request that fails or is stopped part-way still says what it used
            for await (const ev of stream) {
                if (ev.type === "message_start") usage = toUsage(ev.message.usage as RawUsage);
                else if (ev.type === "message_delta") usage = toUsage(ev.usage as RawUsage, usage);
            }
            const final = await stream.finalMessage();
            usage = toUsage(final.usage as RawUsage, usage);
            if (final.stop_reason === "refusal") throw new ChatError("other", "refusal", usage);
            if (final.stop_reason === "max_tokens") throw new ChatError("other", "reply cut off at max_tokens", usage);
            const text = final.content.map((b) => (b.type === "text" ? b.text : "")).join("");
            try {
                return { value: JSON.parse(text) as T, usage };
            } catch {
                throw new ChatError("other", "reply was not valid JSON", usage);
            }
        } catch (err) {
            const e = classifyError(err);
            throw e.usage ? e : new ChatError(e.kind, e.message, usage);
        }
    }

    async decide<T>(req: DecideRequest): Promise<{ value: T; usage: TokenUsage }> {
        assertClaude(req.model);
        try {
            const final = await this.client.beta.messages.create(
                {
                    model: req.model,
                    system: req.system,
                    messages: req.messages,
                    ...modelOptions(req.model),
                    // a yes or no and one line of why: no room or need for long thinking
                    output_config: { effort: "low", format: { type: "json_schema", schema: req.schema } },
                    max_tokens: 1024
                } as Parameters<Anthropic["beta"]["messages"]["create"]>[0],
                { timeout: 30_000 }
            );
            const message = final as { stop_reason?: string | null; usage?: RawUsage; content: { type: string; text?: string }[] };
            const usage = toUsage(message.usage);
            if (message.stop_reason === "refusal" || message.stop_reason === "max_tokens") throw new ChatError("other", `decision ended with ${message.stop_reason}`, usage);
            const text = message.content.map((b) => (b.type === "text" ? (b.text ?? "") : "")).join("");
            try {
                return { value: JSON.parse(text) as T, usage };
            } catch {
                throw new ChatError("other", "decision was not valid JSON", usage);
            }
        } catch (err) {
            throw classifyError(err);
        }
    }

    async browse(req: BrowseRequest): Promise<BrowseResult> {
        assertClaude(req.model);
        // Dynamic filtering is off ("direct"): search and read results then come back as plain result blocks,
        // so the links in her notes can be checked against them, and max_uses holds for the whole turn.
        const web = { allowed_callers: ["direct"], blocked_domains: req.blockedDomains };
        const tools = [
            { type: "web_search_20260318", name: "web_search", max_uses: req.maxSearches, ...web },
            { type: "web_fetch_20260318", name: "web_fetch", max_uses: req.maxFetches, max_content_tokens: req.maxPageTokens, ...web },
            { name: req.submit.name, description: req.submit.description, input_schema: req.submit.schema }
        ];
        try {
            return await browseLoop(req, async (messages) => {
                const stream = this.client.beta.messages.stream(
                    {
                        model: req.model,
                        system: [{ type: "text", text: req.system }],
                        messages,
                        tools,
                        output_config: { effort: "medium" },
                        // a resumed turn sends the same prefix again
                        cache_control: { type: "ephemeral" },
                        ...modelOptions(req.model),
                        max_tokens: 8000
                    } as unknown as Parameters<Anthropic["beta"]["messages"]["stream"]>[0],
                    // searching and reading several pages can take minutes
                    { signal: req.signal, timeout: 5 * 60_000 }
                );
                return (await stream.finalMessage()) as unknown as BrowseReply;
            });
        } catch (err) {
            throw classifyError(err);
        }
    }

    async act(req: ActRequest): Promise<ActReply> {
        assertClaude(req.model);
        const options = ACT_OPTIONS[req.model];
        if (!options) throw new ChatError("bad_request", `${req.model} is not offered for using the computer`);
        try {
            const stream = this.client.beta.messages.stream(
                {
                    model: req.model,
                    system: [{ type: "text", text: req.system }],
                    messages: req.messages,
                    tools: [{ type: "computer_toolset_20260801" }],
                    output_config: { effort: "medium" },
                    // each request sends the whole task so far again: the screenshots before are read from the cache
                    cache_control: { type: "ephemeral" },
                    ...options
                } as unknown as Parameters<Anthropic["beta"]["messages"]["stream"]>[0],
                { signal: req.signal, timeout: 120_000 }
            );
            return (await stream.finalMessage()) as unknown as ActReply;
        } catch (err) {
            throw classifyError(err);
        }
    }
}

/** Level 3 tasks: Sonnet thinks between its clicks; Opus 5.5 always thinks. No fallback to another model mid-task. */
const ACT_OPTIONS: Partial<Record<ModelId, Record<string, unknown>>> = {
    "claude-sonnet-5-5": { max_tokens: 4096, thinking: { type: "between_tools" } },
    "claude-opus-5-5": { max_tokens: 8000 }
};

/**
 * A provider that answers from a script, for tests and for screenshots without a key or any cost.
 * Each reply is cut into small pieces to behave like a stream.
 */
export class FakeProvider implements ChatProvider {
    readonly requests: ChatRequest[] = [];
    replies: string[];
    jsonReplies: unknown[];
    /** Milliseconds between streamed pieces */
    delay: number;
    failWith: ChatError | null = null;

    constructor(opts: { replies?: string[]; jsonReplies?: unknown[]; delay?: number } = {}) {
        this.replies = opts.replies ?? [];
        this.jsonReplies = opts.jsonReplies ?? [];
        this.delay = opts.delay ?? 0;
    }

    async stream(req: ChatRequest, onText: (text: string) => void, signal: AbortSignal): Promise<StreamResult> {
        this.requests.push(structuredClone(req));
        if (this.failWith) throw this.failWith;
        const reply = this.replies.shift() ?? "〔平静〕……嗯。";
        const chars = Array.from(reply);
        let sent = 0;
        for (let i = 0; i < chars.length; i += 3) {
            if (this.delay) await new Promise((r) => setTimeout(r, this.delay));
            if (signal.aborted) throw new ChatError("aborted", "aborted", { input: 1000, cacheWrite: 0, cacheRead: 0, output: Math.ceil(sent / 2) });
            const piece = chars.slice(i, i + 3).join("");
            sent += piece.length;
            onText(piece);
        }
        return { stopReason: "end_turn", usage: { input: 1000, cacheWrite: 0, cacheRead: 0, output: Math.ceil(chars.length / 2) } };
    }

    /** Tokens a failed JSON call says it used (null: none, like a request that never got through) */
    jsonFailUsage: TokenUsage | null = null;

    async json<T>(req: JsonRequest): Promise<{ value: T; usage: TokenUsage }> {
        this.requests.push(structuredClone({ model: req.model, system: req.system, messages: req.messages as ChatMessage[] }));
        if (this.failWith) throw this.failWith;
        if (this.delay && req.signal) {
            await new Promise((r) => setTimeout(r, this.delay * 10));
            if (req.signal.aborted) throw new ChatError("aborted", "aborted", { input: 2000, cacheWrite: 0, cacheRead: 0, output: 0 });
        }
        const value = this.jsonReplies.shift();
        if (value === undefined) throw new ChatError("other", "no scripted JSON reply", this.jsonFailUsage ?? undefined);
        return { value: value as T, usage: { input: 2000, cacheWrite: 0, cacheRead: 0, output: 500 } };
    }

    /** Decisions answer from `decideReplies`; with none left she wants to speak */
    decideReplies: unknown[] = [];
    readonly decideRequests: DecideRequest[] = [];

    async decide<T>(req: DecideRequest): Promise<{ value: T; usage: TokenUsage }> {
        this.decideRequests.push(structuredClone(req));
        if (this.failWith) throw this.failWith;
        const next = this.decideReplies.shift();
        if (next instanceof ChatError) throw next;
        return { value: (next ?? { speak: true, why: "" }) as T, usage: { input: 3000, cacheWrite: 0, cacheRead: 0, output: 40 } };
    }

    /** Outings answer from `browseReplies`: each is what the model hands back, with the pages it "found" */
    browseReplies: { notes: unknown; sources: { url: string; title: string }[] }[] = [];
    readonly browseRequests: BrowseRequest[] = [];

    async browse(req: BrowseRequest): Promise<BrowseResult> {
        this.browseRequests.push({ ...req, signal: undefined });
        if (this.failWith) throw this.failWith;
        if (this.delay) await new Promise((r) => setTimeout(r, this.delay * 10));
        const next = this.browseReplies.shift();
        const spent = { usage: { input: 60_000, cacheWrite: 0, cacheRead: 0, output: 3000 }, searches: 4, fetches: 2 };
        if (!next) return { ...spent, notes: null, sources: [], stop: "no_notes" };
        return { ...spent, notes: next.notes, sources: next.sources, stop: "submitted" };
    }

    /** Level 3 tasks answer from `actReplies`; with none left the model says it is done */
    actReplies: ActReply[] = [];
    readonly actRequests: Omit<ActRequest, "signal">[] = [];

    async act(req: ActRequest): Promise<ActReply> {
        this.actRequests.push(structuredClone({ model: req.model, system: req.system, messages: req.messages }));
        if (this.failWith) throw this.failWith;
        if (this.delay) await new Promise((r) => setTimeout(r, this.delay * 10));
        if (req.signal?.aborted) throw new ChatError("aborted", "aborted");
        const usage = { input_tokens: 4000, output_tokens: 200 };
        return this.actReplies.shift() ?? { content: [{ type: "text", text: "做完了。" }], stop_reason: "end_turn", usage };
    }
}

/** Checks a key with a free call (listing models costs nothing) */
export async function testKey(apiKey: string): Promise<{ ok: true } | { ok: false; kind: ChatErrorKind; message: string }> {
    try {
        const client = new Anthropic({ apiKey, maxRetries: 1, timeout: 20_000 });
        await client.models.list({ limit: 1 });
        return { ok: true };
    } catch (err) {
        const e = classifyError(err);
        return { ok: false, kind: e.kind, message: e.message };
    }
}
