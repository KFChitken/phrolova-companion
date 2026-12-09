// The phone service: a small web server on this Mac (127.0.0.1 only) that serves the phone page and lets a
// paired phone talk to her. Tailscale Serve passes requests from the phone to it over the owner's own
// tailnet, with HTTPS, so nothing here is reachable from the internet or the local network.
//
//   GET  /api/ping                    {ok, authorized}                     no token needed
//   POST /api/pair    {code, name}    {token, device}                      no token needed: the six-digit code is the key
//   GET  /api/status                  PhoneStatus
//   GET  /api/history                 {days, today}
//   GET  /api/history/YYYY-MM-DD      {day, entries}
//   POST /api/send    {text, userEmotion?, voice?}  {turnId}
//   POST /api/interrupt
//   GET  /api/events                  text/event-stream of PhoneEvent (status first, then every chat event)
//   POST /api/voice/tts/stream        passed on to the voice service (her voice, NDJSON)
//   POST /api/voice/stt?rate=16000    passed on to the voice service (raw 16-bit PCM in, what was heard out)
//   POST /api/voice/stt/warm
//   POST /api/call/start {codecs, background, size, distance}   a video call: the Mac starts drawing her
//   GET  /api/call/stream             the call's picture and voice (binary, see shared/call.ts)
//   POST /api/call/end | /api/call/keyframe | /api/call/background {id} | /api/call/framing {distance}
//   POST /api/unpair                  forgets this phone
//   GET  /avatar.png                  her avatar (404 until she has picked one)        no token needed
//   GET  /icons/icon-SIZE.png         the home-screen icon, made from her avatar       no token needed
//   GET  anything else                the phone page's files
//
// Every /api call except ping and pair needs the phone's token: `Authorization: Bearer <token>`, or
// `X-Voice-Token: <token>` under /api/voice (so the Mac's own voice player and listener code work unchanged).
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { Readable } from "node:stream";

import { validDistance } from "../../shared/call";
import type { ChatEvent, LogEntry, SendMeta } from "../../shared/chat";
import { dayKey } from "../chat/memory";
import { type PairRequest, type PhoneEvent, type PhoneStatus, pictureFor } from "../../shared/phone";
import type { CallBackend } from "./call";
import type { Device, DeviceStore, Pairing } from "./devices";

export interface PhoneBackend {
    send: (text: string, meta?: SendMeta, via?: "phone" | "call") => number | null;
    interrupt: () => void;
    subscribe: (cb: (e: ChatEvent) => void) => () => void;
    historyDays: () => string[];
    historyDay: (day: string) => LogEntry[];
    chatStatus: () => { hasKey: boolean; todayUsd: number; dailyBudgetUsd: number };
    /** The voice service, when her voice is ready */
    voice: () => { url: string; token: string } | null;
    /** Listening is ready too */
    sttReady: () => boolean;
    /** Her avatar's version, or null while she has none (the page shows 「弗」) */
    avatarKey?: () => string | null;
    /** PNG of her avatar as it is, or a home-screen icon of that size made from it; null: the page's own file */
    picture?: (what: "avatar" | number) => Buffer | null;
}

export interface PhoneServerOptions {
    backend: PhoneBackend;
    devices: DeviceStore;
    pairing: Pairing;
    /** Folder with the built phone page (index.html, assets/…) */
    staticDir: () => string | null;
    /** Video calls (none: the phone page has no call button) */
    call?: CallBackend;
    /** A video call can start: the Mac has a model to draw */
    canCall?: () => boolean;
    /** A phone paired or unpaired, or its page opened or closed */
    onDevicesChanged?: () => void;
    log?: (message: string) => void;
}

const MIME: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".txt": "text/plain; charset=utf-8"
};

const SECURITY_HEADERS: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Content-Security-Policy":
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};

const JSON_LIMIT = 64 * 1024;
/** A voice message: 55 s of 16 kHz 16-bit audio is 1.8 MB */
const AUDIO_LIMIT = 4 * 1024 * 1024;
const HEARTBEAT_MS = 15_000;
/** Wrong pairing codes from anywhere, per minute, before the door closes for a while */
const PAIR_ATTEMPTS_PER_MINUTE = 10;

/**
 * Requests only arrive through Tailscale Serve (the Mac's tailnet name) or from this Mac itself. Any other Host
 * is a web page in a browser on this Mac trying to reach the service through its own domain (DNS rebinding).
 */
export function hostAllowed(host: string | undefined): boolean {
    if (!host) return false;
    const name = host.replace(/:\d+$/, "").toLowerCase();
    return name === "127.0.0.1" || name === "localhost" || name === "[::1]" || name.endsWith(".ts.net");
}

class HttpError extends Error {
    constructor(
        readonly status: number,
        readonly code: string
    ) {
        super(code);
    }
}

export class PhoneServer {
    private server: Server | null = null;
    private streams = new Set<ServerResponse>();
    private pairAttempts: number[] = [];

    constructor(private readonly o: PhoneServerOptions) {}

    get listening(): boolean {
        return !!this.server?.listening;
    }

    get port(): number | null {
        const addr = this.server?.address();
        return addr && typeof addr === "object" ? addr.port : null;
    }

    /** Listens on 127.0.0.1 only. Port 0 picks a free one (tests) */
    start(port: number): Promise<number> {
        if (this.server) return Promise.resolve(this.port ?? port);
        const server = createServer((req, res) => void this.handle(req, res));
        server.keepAliveTimeout = 30_000;
        this.server = server;
        return new Promise((resolvePort, reject) => {
            server.once("error", (err) => {
                this.server = null;
                reject(err);
            });
            server.listen(port, "127.0.0.1", () => resolvePort(this.port ?? port));
        });
    }

    async stop(): Promise<void> {
        const server = this.server;
        this.server = null;
        for (const res of this.streams) res.end();
        this.streams.clear();
        if (!server) return;
        const closed = new Promise<void>((r) => server.close(() => r()));
        server.closeIdleConnections();
        // a request still running (her voice being streamed, say) is cut after a moment rather than waited for
        const force = setTimeout(() => server.closeAllConnections(), 500);
        await closed;
        clearTimeout(force);
    }

    /** Tells every connected phone something changed (e.g. her voice became ready) */
    pushStatus(): void {
        for (const res of this.streams) {
            const device = (res as ServerResponse & { device?: Device }).device;
            if (device) this.write(res, { type: "status", status: this.status(device) });
        }
    }

    /** Phones whose page has the event stream open right now */
    onlineDevices(): Set<string> {
        const out = new Set<string>();
        for (const res of this.streams) {
            const id = (res as ServerResponse & { device?: Device }).device?.id;
            if (id) out.add(id);
        }
        return out;
    }

    /** A phone was unpaired on the Mac: close its event stream */
    dropDevice(id: string): void {
        for (const res of this.streams) {
            if ((res as ServerResponse & { device?: Device }).device?.id === id) res.end();
        }
    }

    private status(device: Device): PhoneStatus {
        const chat = this.o.backend.chatStatus();
        return {
            hasKey: chat.hasKey,
            todayUsd: chat.todayUsd,
            dailyBudgetUsd: chat.dailyBudgetUsd,
            voice: !!this.o.backend.voice(),
            stt: !!this.o.backend.voice() && this.o.backend.sttReady(),
            device: device.name,
            avatar: this.o.backend.avatarKey?.() ?? null,
            canCall: !!this.o.call && (this.o.canCall?.() ?? true),
            inCall: !!this.o.call?.active()
        };
    }

    private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
        for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
        try {
            if (!hostAllowed(req.headers.host)) throw new HttpError(421, "wrong-host");
            const url = new URL(req.url ?? "/", "http://phone.local");
            const path = url.pathname;
            if (!path.startsWith("/api/")) {
                if (!this.servePicture(req, res, path)) this.serveFile(req, res, path);
                return;
            }
            return await this.api(req, res, url);
        } catch (err) {
            if (err instanceof HttpError) return this.json(res, err.status, { error: err.code });
            this.o.log?.(`[手机] 出错：${(err as Error).message}`);
            if (!res.headersSent) this.json(res, 500, { error: "server" });
            else res.end();
        }
    }

    private async api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
        const path = url.pathname;
        const method = req.method ?? "GET";
        res.setHeader("Cache-Control", "no-store");

        if (path === "/api/ping" && method === "GET") {
            return this.json(res, 200, { ok: true, app: "phrolova", authorized: !!this.device(req), avatar: this.o.backend.avatarKey?.() ?? null });
        }
        if (path === "/api/pair" && method === "POST") return this.pair(req, res);

        const device = this.device(req);
        if (!device) throw new HttpError(401, "unauthorized");

        if (path === "/api/status" && method === "GET") return this.json(res, 200, this.status(device));
        if (path === "/api/history" && method === "GET") {
            // "today" as the Mac counts it (a day starts at 4 AM, like the memory files)
            return this.json(res, 200, { days: this.o.backend.historyDays(), today: dayKey(new Date()) });
        }
        const day = /^\/api\/history\/(\d{4}-\d{2}-\d{2})$/.exec(path)?.[1];
        if (day && method === "GET") return this.json(res, 200, { day, entries: this.o.backend.historyDay(day) });
        if (path === "/api/send" && method === "POST") {
            const body = (await this.readJson(req)) as { text?: unknown; userEmotion?: unknown; via?: unknown; voice?: unknown };
            const text = typeof body.text === "string" ? body.text.trim().slice(0, 4000) : "";
            if (!text) throw new HttpError(400, "empty");
            // checked field by field by the chat (cleanMeta)
            const meta: SendMeta = {
                ...(typeof body.userEmotion === "string" ? { userEmotion: body.userEmotion.slice(0, 20) } : {}),
                ...(body.voice && typeof body.voice === "object" ? { voice: body.voice as SendMeta["voice"] } : {})
            };
            const via = body.via === "call" && this.o.call?.active() ? "call" : "phone";
            return this.json(res, 200, { turnId: this.o.backend.send(text, meta, via) });
        }
        if (path.startsWith("/api/call/")) return this.call(req, res, path.slice("/api/call/".length), method);
        if (path === "/api/interrupt" && method === "POST") {
            this.o.backend.interrupt();
            return this.json(res, 200, { ok: true });
        }
        if (path === "/api/events" && method === "GET") return this.events(req, res, device);
        if (path === "/api/unpair" && method === "POST") {
            this.o.devices.remove(device.id);
            this.o.onDevicesChanged?.();
            return this.json(res, 200, { ok: true });
        }
        if (path.startsWith("/api/voice/") && method === "POST") return this.voice(req, res, path.slice("/api/voice".length), url.search);
        throw new HttpError(404, "not-found");
    }

    /** The phone that sent this request, from its token */
    private device(req: IncomingMessage): Device | null {
        const auth = req.headers["authorization"];
        let token = typeof auth === "string" && auth.startsWith("Bearer ") ? auth.slice(7).trim() : null;
        if (!token && req.url?.startsWith("/api/voice/")) {
            const v = req.headers["x-voice-token"];
            token = typeof v === "string" ? v : null;
        }
        return this.o.devices.check(token);
    }

    private async pair(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const now = Date.now();
        this.pairAttempts = this.pairAttempts.filter((t) => now - t < 60_000);
        if (this.pairAttempts.length >= PAIR_ATTEMPTS_PER_MINUTE) throw new HttpError(429, "too-many");
        this.pairAttempts.push(now);
        const body = (await this.readJson(req)) as Partial<PairRequest>;
        const result = this.o.pairing.take(String(body.code ?? ""));
        if (result === "none") throw new HttpError(409, "no-code");
        if (result === "wrong") {
            this.o.onDevicesChanged?.(); // too many wrong tries end the code: the Mac's window shows that
            throw new HttpError(403, "wrong-code");
        }
        const { device, token } = this.o.devices.add(typeof body.name === "string" ? body.name : "手机");
        this.o.log?.(`[手机] 配对了一台新手机：${device.name}`);
        this.o.onDevicesChanged?.();
        return this.json(res, 200, { token, device: device.name });
    }

    private events(req: IncomingMessage, res: ServerResponse, device: Device): void {
        res.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
            "X-Accel-Buffering": "no"
        });
        (res as ServerResponse & { device?: Device }).device = device;
        res.flushHeaders();
        this.streams.add(res);
        this.o.onDevicesChanged?.();
        this.write(res, { type: "status", status: this.status(device) });
        const unsubscribe = this.o.backend.subscribe((event) => {
            this.write(res, { type: "chat", event });
            // what she cost shows on the phone too
            if (event.type === "end") this.write(res, { type: "status", status: this.status(device) });
        });
        const heartbeat = setInterval(() => res.write(": ping\n\n"), HEARTBEAT_MS);
        const close = (): void => {
            clearInterval(heartbeat);
            unsubscribe();
            if (this.streams.delete(res)) this.o.onDevicesChanged?.();
        };
        req.on("close", close);
        res.on("close", close);
    }

    private async call(req: IncomingMessage, res: ServerResponse, what: string, method: string): Promise<void> {
        const call = this.o.call;
        if (!call) throw new HttpError(404, "not-found");
        if (what === "stream" && method === "GET") return this.callStream(req, res, call);
        if (method !== "POST") throw new HttpError(404, "not-found");
        if (what === "start") {
            const body = (await this.readJson(req)) as { codecs?: unknown; background?: unknown; size?: unknown; distance?: unknown };
            const codecs = Array.isArray(body.codecs) ? body.codecs.filter((c): c is string => typeof c === "string") : [];
            const r = call.start({
                codecs,
                background: typeof body.background === "string" ? body.background.slice(0, 20) : "",
                size: body.size,
                distance: body.distance
            });
            if (!r.ok) throw new HttpError(r.status, r.error);
            return this.json(res, 200, { ok: true });
        }
        if (what === "end") call.end();
        else if (what === "keyframe") call.keyframe();
        else if (what === "background") {
            const body = (await this.readJson(req)) as { id?: unknown };
            call.background(typeof body.id === "string" ? body.id.slice(0, 20) : "");
        } else if (what === "framing") {
            const body = (await this.readJson(req)) as { distance?: unknown };
            call.framing(validDistance(body.distance));
        } else throw new HttpError(404, "not-found");
        return this.json(res, 200, { ok: true });
    }

    /** The call's picture and voice, as one long binary response */
    private callStream(req: IncomingMessage, res: ServerResponse, call: CallBackend): void {
        res.writeHead(200, { "Content-Type": "application/octet-stream", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" });
        res.flushHeaders();
        let open = true;
        const detach = call.attach({
            write: (bytes) => {
                if (open && !res.writableEnded) res.write(bytes);
            },
            backlog: () => res.writableLength + (res.socket?.writableLength ?? 0),
            end: () => {
                open = false;
                if (!res.writableEnded) res.end();
            }
        });
        let closed = false;
        const close = (): void => {
            if (closed) return;
            closed = true;
            open = false;
            detach();
        };
        req.on("close", close);
        res.on("close", close);
    }

    private write(res: ServerResponse, e: PhoneEvent): void {
        if (!res.writableEnded) res.write(`data: ${JSON.stringify(e)}\n\n`);
    }

    /** Passes a request on to the local voice service, swapping the phone's token for the service's */
    private async voice(req: IncomingMessage, res: ServerResponse, subPath: string, search: string): Promise<void> {
        if (!["/tts/stream", "/stt", "/stt/warm"].includes(subPath)) throw new HttpError(404, "not-found");
        const ep = this.o.backend.voice();
        if (!ep) throw new HttpError(503, "voice-off");
        if (subPath.startsWith("/stt") && !this.o.backend.sttReady()) throw new HttpError(503, "stt-off");
        const body = await this.readBody(req, subPath === "/tts/stream" ? JSON_LIMIT : AUDIO_LIMIT);
        const abort = new AbortController();
        res.on("close", () => abort.abort());
        const query = subPath === "/stt" ? `?rate=${Number(new URLSearchParams(search).get("rate")) || 16000}` : "";
        let upstream: Response;
        try {
            upstream = await fetch(`${ep.url}${subPath}${query}`, {
                method: "POST",
                headers: {
                    "Content-Type": subPath === "/tts/stream" ? "application/json" : "application/octet-stream",
                    "X-Voice-Token": ep.token
                },
                body: body.length ? new Uint8Array(body) : undefined,
                signal: abort.signal
            });
        } catch {
            if (abort.signal.aborted) return;
            throw new HttpError(502, "voice-unreachable");
        }
        const type = upstream.headers.get("content-type");
        res.writeHead(upstream.status, type ? { "Content-Type": type } : {});
        if (!upstream.body) return void res.end();
        const stream = Readable.fromWeb(upstream.body as import("node:stream/web").ReadableStream);
        stream.on("error", () => res.end());
        stream.pipe(res);
    }

    /**
     * Her avatar, and the home-screen icons made from it. Public like the page itself: the iPhone fetches the icon
     * without the phone's token, and only the owner's own devices reach this server. Returns false when the page's
     * own file should answer (the 「弗」 icons while she has no avatar).
     */
    private servePicture(req: IncomingMessage, res: ServerResponse, path: string): boolean {
        const what = pictureFor(path);
        if (what === null || (req.method !== "GET" && req.method !== "HEAD")) return false;
        const key = this.o.backend.avatarKey?.() ?? null;
        const png = key ? (this.o.backend.picture?.(what) ?? null) : null;
        if (!png) {
            if (what === "avatar") throw new HttpError(404, "no-avatar");
            return false;
        }
        const etag = `"${key}-${what}"`;
        if (req.headers["if-none-match"] === etag) {
            res.writeHead(304, { ETag: etag, "Cache-Control": "no-cache" });
            res.end();
            return true;
        }
        res.writeHead(200, { "Content-Type": "image/png", "Content-Length": png.length, "Cache-Control": "no-cache", ETag: etag });
        res.end(req.method === "HEAD" ? undefined : png);
        return true;
    }

    private serveFile(req: IncomingMessage, res: ServerResponse, path: string): void {
        if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "method");
        const root = this.o.staticDir();
        if (!root || !existsSync(join(root, "index.html"))) {
            res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
            return void res.end("手机页面还没有构建（npm run build:phone）");
        }
        let rel: string;
        try {
            rel = decodeURIComponent(path);
        } catch {
            throw new HttpError(400, "bad-path");
        }
        if (rel === "/" || rel === "") rel = "/index.html";
        const base = resolve(root);
        let file = resolve(base, "." + rel);
        if (file !== base && !file.startsWith(base + sep)) throw new HttpError(404, "not-found");
        let st = existsSync(file) ? statSync(file) : null;
        if (!st?.isFile()) {
            // a page address (no file extension) opens the app itself
            if (extname(rel)) throw new HttpError(404, "not-found");
            file = join(base, "index.html");
            st = statSync(file);
        }
        const ext = extname(file);
        const immutable = file.includes(`${sep}assets${sep}`);
        res.writeHead(200, {
            "Content-Type": MIME[ext] ?? "application/octet-stream",
            "Content-Length": st.size,
            "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-cache"
        });
        if (req.method === "HEAD") return void res.end();
        createReadStream(file).pipe(res);
    }

    private json(res: ServerResponse, status: number, body: unknown): void {
        if (res.headersSent) return void res.end();
        const text = JSON.stringify(body);
        if (status === 413) res.setHeader("Connection", "close");
        res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(text) });
        res.end(text);
    }

    private readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
        return new Promise((resolveBody, reject) => {
            const chunks: Buffer[] = [];
            let size = 0;
            req.on("data", (c: Buffer) => {
                size += c.length;
                if (size > limit) {
                    // answer 413 and close the connection; what is still coming is thrown away
                    req.removeAllListeners("data");
                    req.resume();
                    reject(new HttpError(413, "too-big"));
                    return;
                }
                chunks.push(c);
            });
            req.on("end", () => resolveBody(Buffer.concat(chunks)));
            req.on("error", reject);
        });
    }

    private async readJson(req: IncomingMessage): Promise<unknown> {
        const buf = await this.readBody(req, JSON_LIMIT);
        if (!buf.length) return {};
        try {
            const v = JSON.parse(buf.toString("utf8")) as unknown;
            return v && typeof v === "object" ? v : {};
        } catch {
            throw new HttpError(400, "bad-json");
        }
    }
}
