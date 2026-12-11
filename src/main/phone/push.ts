// Notifications on the phone while you are away from the Mac: bedtime, a reminder she promised, a link she
// shares, anything else she says first. The Mac sends them itself through the phone's push service (see
// webpush.ts), only when nobody has touched the Mac for a few minutes (or it is locked) and the phone's page is not
// open in front of you: at the Mac she says it there, on the open page you see it anyway.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { ChatEvent } from "../../shared/chat.ts";
import type { LifeNotice } from "../../shared/life.ts";
import { normalizePushKinds, type PushKind, type PushKinds, type PushPayload, type PushState } from "../../shared/phone.ts";
import { generateVapidKeys, knownPushService, type PushFetch, PushSender, type PushSubscriptionJson, type VapidKeys, validSubscription } from "./webpush.ts";

interface Subscribed {
    sub: PushSubscriptionJson;
    kinds: PushKinds;
    /** The phone page's own address (the tailnet name): who the Mac says it is to the push service */
    origin: string;
    at: string;
}

interface StoreFile {
    vapid: VapidKeys;
    /** By paired phone id */
    phones: Record<string, Subscribed>;
}

export interface PushOptions {
    /** phone-push.json in the app's data folder */
    file: string;
    /** Sends one request (Electron's net.fetch; a fake in tests) */
    fetch: PushFetch;
    /** Nobody at the Mac: idle a few minutes, or locked */
    away: () => boolean;
    /** That phone has her page open in front of you right now */
    looking: (phoneId: string) => boolean;
    /** Tests: any push service will do (a local stand-in); normally only the real ones */
    anyEndpoint?: boolean;
    log?: (m: string) => void;
    now?: () => number;
}

/** At most this many notifications an hour, whatever happens (a loop somewhere must not buzz the phone all night) */
const PER_HOUR = 8;
/** Longest text in one notification (the lock screen shows a few lines anyway) */
const BODY_MAX = 280;

export class PushService {
    private data: StoreFile;
    private readonly sender: PushSender;
    private recent: number[] = [];
    /** What went out (tests) */
    readonly sent: { phone: string; payload: PushPayload; status: number }[] = [];
    private readonly o: PushOptions;

    constructor(o: PushOptions) {
        this.o = o;
        this.data = this.load();
        this.sender = new PushSender(() => this.data.vapid, o.fetch, o.now);
    }

    private load(): StoreFile {
        try {
            if (existsSync(this.o.file)) {
                const raw = JSON.parse(readFileSync(this.o.file, "utf8")) as Partial<StoreFile>;
                if (raw.vapid?.publicKey && raw.vapid.privateKey) {
                    const phones: Record<string, Subscribed> = {};
                    for (const [id, p] of Object.entries(raw.phones ?? {})) {
                        const sub = validSubscription(p?.sub);
                        if (sub) phones[id] = { sub, kinds: normalizePushKinds(p.kinds), origin: String(p.origin ?? ""), at: String(p.at ?? "") };
                    }
                    return { vapid: raw.vapid, phones };
                }
            }
        } catch (err) {
            this.o.log?.(`[推送] 读不了 ${this.o.file}：${(err as Error).message}`);
        }
        const fresh = { vapid: generateVapidKeys(), phones: {} };
        this.save(fresh);
        return fresh;
    }

    private save(data: StoreFile = this.data): void {
        try {
            mkdirSync(dirname(this.o.file), { recursive: true });
            const tmp = `${this.o.file}.tmp`;
            writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
            renameSync(tmp, this.o.file);
        } catch (err) {
            this.o.log?.(`[推送] 存不了：${(err as Error).message}`);
        }
    }

    state(phoneId: string): PushState {
        const p = this.data.phones[phoneId];
        return { key: this.data.vapid.publicKey, subscribed: !!p, kinds: p ? { ...p.kinds } : normalizePushKinds(null) };
    }

    /** The phone turned notifications on (again); false: not a subscription the Mac will send to */
    subscribe(phoneId: string, raw: unknown, kinds: unknown, origin: string): boolean {
        const sub = validSubscription(raw);
        if (!sub || (!this.o.anyEndpoint && !knownPushService(sub.endpoint))) return false;
        const old = this.data.phones[phoneId];
        this.data.phones[phoneId] = { sub, kinds: normalizePushKinds(kinds ?? old?.kinds), origin, at: new Date(this.now()).toISOString() };
        this.save();
        this.o.log?.(`[推送] 手机开了通知（${new URL(sub.endpoint).hostname}）`);
        return true;
    }

    setKinds(phoneId: string, kinds: unknown): boolean {
        const p = this.data.phones[phoneId];
        if (!p) return false;
        p.kinds = normalizePushKinds({ ...p.kinds, ...(kinds && typeof kinds === "object" ? kinds : {}) });
        this.save();
        return true;
    }

    /** Turned off on the phone, or the phone was unpaired */
    forget(phoneId: string): void {
        if (!this.data.phones[phoneId]) return;
        delete this.data.phones[phoneId];
        this.save();
    }

    /** Phones that would get this kind right now (the Mac is unattended, the page is not open) */
    private targets(kind: PushKind): string[] {
        if (!this.o.away()) return [];
        return Object.entries(this.data.phones)
            .filter(([id, p]) => p.kinds[kind] && !this.o.looking(id))
            .map(([id]) => id);
    }

    private now(): number {
        return this.o.now?.() ?? Date.now();
    }

    /** Sends it to every phone that wants it now; how many it reached */
    async deliver(kind: PushKind, title: string, body: string, tag: string): Promise<number> {
        const phones = this.targets(kind);
        if (!phones.length) return 0;
        const t = this.now();
        this.recent = this.recent.filter((x) => t - x < 3600_000);
        if (this.recent.length >= PER_HOUR) {
            this.o.log?.(`[推送] 这一小时已经推了 ${PER_HOUR} 条，这条不推：${title}`);
            return 0;
        }
        this.recent.push(t);
        const text = body.length > BODY_MAX ? `${body.slice(0, BODY_MAX - 1)}…` : body;
        const payload: PushPayload = { kind, title, body: text, tag };
        let reached = 0;
        for (const id of phones) {
            const p = this.data.phones[id];
            if (!p) continue;
            try {
                const r = await this.sender.send(p.sub, p.origin || "https://localhost", payload, {
                    ttl: kind === "chat" || kind === "share" ? 6 * 3600 : 1800,
                    urgency: kind === "bedtime" || kind === "reminder" ? "high" : "normal",
                    topic: kind === "bedtime" ? "bedtime" : undefined
                });
                this.sent.push({ phone: id, payload, status: r.status });
                if (r.gone) {
                    this.o.log?.("[推送] 手机那边的通知没了（关掉了或删了主屏幕 App），不再推");
                    this.forget(id);
                } else if (r.status >= 300) this.o.log?.(`[推送] 推送服务拒绝了（${r.status} ${r.reason ?? ""}）`);
                else reached++;
            } catch (err) {
                this.o.log?.(`[推送] 发不出去：${(err as Error).message}`);
            }
        }
        return reached;
    }
}

// ---------- which of her words become notifications ----------

/** A notice for her rights is said in a turn; wait this long after the turn for it before calling it ordinary talk */
const NOTICE_WAIT_MS = 800;

interface Turn {
    text: string;
    share: string | null;
}

/**
 * Turns her words into notifications: bedtime, reminders and shared links from her life's notices; anything else
 * she says first (not in a call or answering the phone) as "chat". A turn is sent once.
 */
export class PushNotifier {
    private turns = new Map<number, Turn>();
    private told = new Set<number>();
    private readonly deliver: (kind: PushKind, title: string, body: string, tag: string) => void;
    private readonly wait: (cb: () => void, ms: number) => void;

    constructor(deliver: (kind: PushKind, title: string, body: string, tag: string) => void, wait: (cb: () => void, ms: number) => void = (cb, ms) => void setTimeout(cb, ms)) {
        this.deliver = deliver;
        this.wait = wait;
    }

    onNotice(n: LifeNotice): void {
        // a bedtime she suggested is confirmed on the Mac (her rights page): nothing to do on the phone
        if (n.action === "rights") return;
        if (n.kind !== "bedtime" && n.kind !== "reminder" && n.kind !== "share") return;
        if (n.turnId !== undefined) {
            if (this.told.has(n.turnId)) return;
            this.remember(n.turnId);
        }
        const title = n.kind === "reminder" ? "弗洛洛 · 提醒" : n.kind === "share" ? "弗洛洛分享了一个链接" : "弗洛洛";
        const tag = n.kind === "bedtime" ? "bedtime" : `${n.kind}-${n.turnId ?? Date.now()}`;
        let site = "";
        try {
            site = n.link ? new URL(n.link).hostname.replace(/^www\./, "") : "";
        } catch {
            // not a link
        }
        this.deliver(n.kind, title, site ? `${n.text}\n${site}` : n.text, tag);
    }

    onChat(e: ChatEvent): void {
        if (e.type === "start") {
            // she speaks first, and not to the phone or in a call (you are looking at those already)
            if (e.proactive && e.source !== "phone" && e.source !== "call") this.turns.set(e.turnId, { text: "", share: null });
            return;
        }
        const t = "turnId" in e ? this.turns.get(e.turnId) : undefined;
        if (!t) return;
        if (e.type === "sentence") t.text += e.display;
        else if (e.type === "share") t.share = e.title;
        else if (e.type === "end") {
            this.turns.delete(e.turnId);
            if (e.reason !== "done" || !t.text.trim()) return;
            const text = t.text.trim();
            // her life tells about bedtime, reminders and shares when the turn ends: give it a moment
            this.wait(() => {
                if (this.told.has(e.turnId)) return;
                this.remember(e.turnId);
                if (t.share) this.deliver("share", "弗洛洛分享了一个链接", `${text}\n「${t.share}」`, `share-${e.turnId}`);
                else this.deliver("chat", "弗洛洛", text, `chat-${e.turnId}`);
            }, NOTICE_WAIT_MS);
        }
    }

    private remember(turnId: number): void {
        this.told.add(turnId);
        if (this.told.size > 200) this.told.delete(this.told.values().next().value!);
    }
}
