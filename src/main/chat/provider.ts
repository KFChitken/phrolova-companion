// The only place that talks to a model. ChatCore depends on the ChatProvider interface, so another
// provider (or the fake one used by tests and screenshots) can be swapped in.
import Anthropic, {
    APIConnectionError,
    APIError,
    APIUserAbortError,
    AuthenticationError,
    BadRequestError,
    PermissionDeniedError,
    RateLimitError
} from "@anthropic-ai/sdk";

import type { ModelId } from "../../shared/chat";
import type { SystemBlock } from "./prompt";
import type { TokenUsage } from "./usage";

export interface ChatMessage {
    role: "user" | "assistant";
    content: string;
}

export interface ChatRequest {
    model: ModelId;
    system: SystemBlock[];
    messages: ChatMessage[];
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
    /** One reply that follows a JSON schema (used to reorganise memory) */
    json<T>(req: ChatRequest & { schema: Record<string, unknown> }): Promise<{ value: T; usage: TokenUsage }>;
}

const EMPTY_USAGE: TokenUsage = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };

interface RawUsage {
    input_tokens?: number | null;
    cache_creation_input_tokens?: number | null;
    cache_read_input_tokens?: number | null;
    output_tokens?: number | null;
}

function toUsage(u: RawUsage | undefined, prev: TokenUsage = EMPTY_USAGE): TokenUsage {
    if (!u) return prev;
    return {
        input: u.input_tokens ?? prev.input,
        cacheWrite: u.cache_creation_input_tokens ?? prev.cacheWrite,
        cacheRead: u.cache_read_input_tokens ?? prev.cacheRead,
        output: u.output_tokens ?? prev.output
    };
}

/** Request fields that depend on the model */
function modelOptions(model: ModelId): Record<string, unknown> {
    switch (model) {
        case "claude-sonnet-5-5":
            // Thinking only between tool calls; with no tools that means none, so the first sentence comes fast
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
    }
}

export function classifyError(err: unknown): ChatError {
    if (err instanceof ChatError) return err;
    if (err instanceof APIUserAbortError) return new ChatError("aborted", "aborted");
    if (err instanceof AuthenticationError || err instanceof PermissionDeniedError) return new ChatError("auth", err.message);
    if (err instanceof APIConnectionError) return new ChatError("network", err.message);
    if (err instanceof RateLimitError) return new ChatError("busy", err.message);
    if (err instanceof BadRequestError) {
        // Running out of credit comes back as a 400 that says so
        return /credit|balance|billing/i.test(err.message) ? new ChatError("credit", err.message) : new ChatError("bad_request", err.message);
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
        let usage = EMPTY_USAGE;
        try {
            const stream = this.client.beta.messages.stream(
                {
                    model: req.model,
                    system: req.system,
                    messages: req.messages,
                    output_config: { effort: "low" },
                    // Cache the whole conversation so far, on top of the breakpoints in the system blocks
                    cache_control: { type: "ephemeral" },
                    ...modelOptions(req.model)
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

    async json<T>(req: ChatRequest & { schema: Record<string, unknown> }): Promise<{ value: T; usage: TokenUsage }> {
        try {
            const options = modelOptions(req.model);
            const stream = this.client.beta.messages.stream({
                model: req.model,
                system: req.system,
                messages: req.messages,
                output_config: { effort: "medium", format: { type: "json_schema", schema: req.schema } },
                ...options,
                // Room for the model's own thinking on top of every memory file it rewrites
                max_tokens: 32000
            } as Parameters<Anthropic["beta"]["messages"]["stream"]>[0]);
            const final = await stream.finalMessage();
            if (final.stop_reason === "refusal") throw new ChatError("other", "refusal");
            if (final.stop_reason === "max_tokens") throw new ChatError("other", "reply cut off at max_tokens");
            const text = final.content.map((b) => (b.type === "text" ? b.text : "")).join("");
            return { value: JSON.parse(text) as T, usage: toUsage(final.usage as RawUsage) };
        } catch (err) {
            if (err instanceof SyntaxError) throw new ChatError("other", "reply was not valid JSON");
            throw classifyError(err);
        }
    }
}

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

    async json<T>(req: ChatRequest & { schema: Record<string, unknown> }): Promise<{ value: T; usage: TokenUsage }> {
        this.requests.push(structuredClone({ model: req.model, system: req.system, messages: req.messages }));
        if (this.failWith) throw this.failWith;
        const value = this.jsonReplies.shift();
        if (value === undefined) throw new ChatError("other", "no scripted JSON reply");
        return { value: value as T, usage: { input: 2000, cacheWrite: 0, cacheRead: 0, output: 500 } };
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
