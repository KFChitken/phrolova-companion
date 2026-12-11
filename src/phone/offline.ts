// Talking with her on the phone while the Mac is away (see shared/offline.ts). While the Mac is there it gives the
// phone her bag (her character card, her memory, the conversation, a key and a daily cap); when the Mac can't be
// reached, the phone asks Claude itself with it, keeps what was said, and hands that back once the Mac is there again.
import type { LogEntry } from "../shared/chat";
import {
    OFFLINE_MAX_TURNS,
    offlineCost,
    offlineDisplay,
    type OfflineLine,
    type OfflineMessage,
    offlineMessages,
    type OfflinePack,
    type OfflineRefusal,
    type OfflineTurn,
    type OfflineUsage,
    offlineUsage
} from "../shared/offline";
import { api, ApiError } from "./api";

const PACK_KEY = "phrolova.phone.offline";
const SAID_KEY = "phrolova.phone.offline.said";
const SPENT_KEY = "phrolova.phone.offline.spent";

type Sdk = typeof import("@anthropic-ai/sdk");
type StreamParams = Parameters<InstanceType<Sdk["default"]>["beta"]["messages"]["stream"]>[0];

export type OfflineAnswer = { ok: true; text: string } | { ok: false; why: string; text: string };

const pad = (n: number): string => String(n).padStart(2, "0");
const localDay = (d = new Date()): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function read<T>(key: string): T | null {
    try {
        return JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
    } catch {
        return null;
    }
}

function write(key: string, value: unknown): boolean {
    try {
        localStorage.setItem(key, JSON.stringify(value));
        return true;
    } catch {
        return false;
    }
}

/** Her last reply carries a cache breakpoint, as on the Mac: the next message reads everything before it from the cache */
function withCache(messages: OfflineMessage[]): unknown[] {
    let at = -1;
    for (let i = messages.length - 1; i >= 0 && at < 0; i--) if (messages[i]!.role === "assistant") at = i;
    return messages.map((m, i) => (i === at ? { role: m.role, content: [{ type: "text", text: m.content, cache_control: { type: "ephemeral" } }] } : m));
}

/** What went wrong, in words for the chat */
function explain(err: unknown): string {
    const status = (err as { status?: unknown })?.status;
    const message = String((err as { message?: unknown })?.message ?? "");
    if (status === 401 || status === 403) return "手机上的钥匙用不了了：在 Mac 的「手机…」窗口里换一把";
    if (status === 429) return "Claude 那边限速了，等一下再试";
    if (status === 400 && /credit|balance|billing/i.test(message)) return "这把钥匙的账户余额不足";
    if (typeof status === "number" && status >= 500) return "Claude 现在很忙，等一下再试";
    if (typeof status !== "number") return "手机连不上 Claude，看看网络";
    return `出错了（${status}）`;
}

export class OfflineChat {
    private sdk: Promise<Sdk> | null = null;
    private refreshing: Promise<void> | null = null;
    private again = false;

    /** Her bag, when the phone has one */
    pack(): OfflinePack | null {
        const p = read<OfflinePack>(PACK_KEY);
        return p?.ok && typeof p.key === "string" && p.key && Array.isArray(p.system) ? p : null;
    }

    /** What was said on the phone and not handed back yet */
    said(): OfflineTurn[] {
        const s = read<OfflineTurn[]>(SAID_KEY);
        return Array.isArray(s) ? s : [];
    }

    spentToday(): number {
        const s = read<{ day: string; usd: number }>(SPENT_KEY);
        return s?.day === localDay() && typeof s.usd === "number" ? s.usd : 0;
    }

    /** Today's cap is reached: wait for the Mac */
    spentUp(): boolean {
        const p = this.pack();
        return !!p && this.spentToday() >= p.dailyUsd;
    }

    drop(): void {
        localStorage.removeItem(PACK_KEY);
    }

    /** Asks the Mac for a fresh bag (one at a time: asked again meanwhile, it asks once more after); a "no" drops the phone's */
    refresh(): Promise<void> {
        if (this.refreshing) {
            this.again = true;
            return this.refreshing;
        }
        this.refreshing = (async () => {
            do {
                this.again = false;
                try {
                    const r = await api<OfflinePack | OfflineRefusal>("/api/offline/pack");
                    if (r.ok) {
                        if (write(PACK_KEY, r)) this.warm();
                    } else this.drop();
                } catch (err) {
                    // a Mac app from before this: nothing to talk with
                    if (err instanceof ApiError && err.status === 404) this.drop();
                }
            } while (this.again);
            this.refreshing = null;
        })();
        return this.refreshing;
    }

    /** Loads the code that talks to Claude while the Mac is there (the page keeps it for when it isn't) */
    warm(): void {
        if (this.sdk) return;
        this.sdk = import("@anthropic-ai/sdk");
        this.sdk.catch(() => (this.sdk = null));
    }

    /** Hands what was said back to the Mac; true when nothing is left to hand back */
    async handBack(): Promise<boolean> {
        const said = this.said();
        if (!said.length) return true;
        try {
            await api("/api/offline/handback", { turns: said });
        } catch {
            return false; // she is replying on the Mac right now (409), or the Mac is gone again
        }
        // lines said while this was on its way stay for next time
        const sent = new Set(said.map((t) => t.id));
        const left = this.said().filter((t) => !sent.has(t.id));
        if (left.length) write(SAID_KEY, left);
        else localStorage.removeItem(SAID_KEY);
        return !left.length;
    }

    /** The lines not handed back yet, as entries of today's log */
    unsent(): LogEntry[] {
        return this.said().map((t) => ({ t: t.t, role: t.role, text: t.text, ...(t.raw ? { raw: t.raw } : {}), source: "phone", offline: true }));
    }

    private keep(turn: OfflineTurn): void {
        const said = this.said();
        said.push(turn);
        write(SAID_KEY, said.slice(-OFFLINE_MAX_TURNS));
    }

    private spend(usd: number): void {
        if (usd > 0) write(SPENT_KEY, { day: localDay(), usd: this.spentToday() + usd });
    }

    /**
     * She answers `text` on the phone, the words shown as they come (`onText`). `today`: today's log as the phone
     * has it (what was said with the Mac after the bag was made goes along).
     */
    async ask(text: string, today: readonly LogEntry[], onText: (shown: string) => void, signal: AbortSignal): Promise<OfflineAnswer> {
        const pack = this.pack();
        if (!pack) return { ok: false, why: "Mac 不在，手机上也没有她的记忆，等 Mac 回来", text: "" };
        if (this.spentToday() >= pack.dailyUsd) return { ok: false, why: `今天手机自己聊的额度（$${pack.dailyUsd}）用完了，等 Mac 回来`, text: "" };
        const now = new Date();
        const madeAt = Date.parse(pack.at);
        const since: OfflineLine[] = [...today.filter((e) => !e.offline && Date.parse(e.t) > madeAt), ...this.said()];
        const messages = offlineMessages(pack.history, since, text, now, pack.note);
        this.keep({ id: crypto.randomUUID(), t: now.toISOString(), role: "user", text });

        let raw = "";
        let usage: OfflineUsage | undefined;
        let failure: string | null = null;
        try {
            const { default: Anthropic } = await (this.sdk ??= import("@anthropic-ai/sdk"));
            const client = new Anthropic({ apiKey: pack.key, dangerouslyAllowBrowser: true, maxRetries: 1, timeout: 60_000 });
            const stream = client.beta.messages.stream({ ...pack.options, model: pack.model, system: pack.system, messages: withCache(messages) } as StreamParams, { signal });
            for await (const ev of stream) {
                if (ev.type === "message_start") usage = offlineUsage(ev.message.usage, usage);
                else if (ev.type === "message_delta") usage = offlineUsage(ev.usage, usage);
                else if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
                    raw += ev.delta.text;
                    onText(offlineDisplay(raw));
                }
            }
        } catch (err) {
            if (!signal.aborted) failure = explain(err);
            if (!signal.aborted) console.warn("[phone] offline reply", err);
        }
        if (usage) this.spend(offlineCost(pack.price, usage));
        const shown = offlineDisplay(raw);
        // (〔静默〕: she chose to say nothing; nothing to keep)
        if (shown) this.keep({ id: crypto.randomUUID(), t: new Date().toISOString(), role: "assistant", text: shown, raw, ...(usage ? { usage } : {}), model: pack.model });
        if (failure !== null) return { ok: false, why: failure, text: shown };
        if (signal.aborted) return { ok: false, why: "", text: shown };
        return { ok: true, text: shown };
    }
}
