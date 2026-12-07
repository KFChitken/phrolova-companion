import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { ChatEvent, LogEntry, SendMeta } from "../../src/shared/chat";
import type { PhoneEvent } from "../../src/shared/phone";
import { splitSse } from "../../src/shared/phone";
import { DeviceStore, Pairing } from "../../src/main/phone/devices";
import { hostAllowed, PhoneServer } from "../../src/main/phone/server";

const servers: { stop: () => Promise<void> | void }[] = [];
afterEach(async () => {
    for (const s of servers.splice(0)) await s.stop();
});

interface Fake {
    sent: { text: string; meta?: SendMeta }[];
    interrupts: number;
    emit: (e: ChatEvent) => void;
    voice: { url: string; token: string } | null;
    stt: boolean;
    listeners: Set<(e: ChatEvent) => void>;
}

async function setup(opts: { staticDir?: string | null; avatar?: { key: () => string | null; picture: (what: "avatar" | number) => Buffer | null } } = {}) {
    const dir = mkdtempSync(join(tmpdir(), "phrolova-phone-"));
    const devices = new DeviceStore(join(dir, "phone-devices.json"));
    const pairing = new Pairing();
    const fake: Fake = { sent: [], interrupts: 0, emit: () => {}, voice: null, stt: false, listeners: new Set() };
    fake.emit = (e) => {
        for (const cb of fake.listeners) cb(e);
    };
    const log: LogEntry[] = [{ t: "2026-12-06T10:00:00.000Z", role: "user", text: "早", source: "pet" }];
    let changed = 0;
    const server = new PhoneServer({
        backend: {
            send: (text, meta) => {
                fake.sent.push({ text, meta });
                return 7;
            },
            interrupt: () => void fake.interrupts++,
            subscribe: (cb) => {
                fake.listeners.add(cb);
                return () => fake.listeners.delete(cb);
            },
            historyDays: () => ["2026-12-05", "2026-12-06"],
            historyDay: (day) => (day === "2026-12-06" ? log : []),
            chatStatus: () => ({ hasKey: true, todayUsd: 0.12, dailyBudgetUsd: 5 }),
            voice: () => fake.voice,
            sttReady: () => fake.stt,
            avatarKey: opts.avatar?.key,
            picture: opts.avatar?.picture
        },
        devices,
        pairing,
        staticDir: () => (opts.staticDir === undefined ? null : opts.staticDir),
        onDevicesChanged: () => void changed++
    });
    const port = await server.start(0);
    servers.push(server);
    const base = `http://127.0.0.1:${port}`;
    const call = async (path: string, init: { method?: string; token?: string | null; body?: unknown; headers?: Record<string, string> } = {}) => {
        const headers: Record<string, string> = { ...init.headers };
        if (init.token) headers["Authorization"] = `Bearer ${init.token}`;
        if (init.body !== undefined) headers["Content-Type"] = "application/json";
        const res = await fetch(base + path, {
            method: init.method ?? (init.body === undefined ? "GET" : "POST"),
            headers,
            body: init.body === undefined ? undefined : typeof init.body === "string" ? init.body : JSON.stringify(init.body)
        });
        const text = await res.text();
        let json: unknown = null;
        try {
            json = JSON.parse(text);
        } catch {
            // not JSON
        }
        return { status: res.status, json: json as Record<string, unknown>, text, headers: res.headers };
    };
    const pair = async (): Promise<string> => {
        const { code } = pairing.start();
        const r = await call("/api/pair", { body: { code, name: "iPhone" } });
        expect(r.status).toBe(200);
        return r.json["token"] as string;
    };
    return { dir, devices, pairing, fake, server, port, base, call, pair, changed: () => changed };
}

/** Reads the event stream until `count` events have arrived */
async function readEvents(base: string, token: string, count: number, during?: () => void): Promise<PhoneEvent[]> {
    const ac = new AbortController();
    const res = await fetch(`${base}/api/events`, { headers: { Authorization: `Bearer ${token}` }, signal: ac.signal });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    const out: PhoneEvent[] = [];
    let rest = "";
    let poked = false;
    while (out.length < count) {
        const { value, done } = await reader.read();
        if (done) break;
        const parsed = splitSse(rest + decoder.decode(value, { stream: true }));
        rest = parsed.rest;
        out.push(...parsed.data.map((d) => JSON.parse(d) as PhoneEvent));
        if (!poked && out.length) {
            poked = true;
            during?.();
        }
    }
    ac.abort();
    return out;
}

describe("the phone service", () => {
    it("only listens on this Mac, and turns away other host names", async () => {
        const t = await setup();
        expect(t.server.listening).toBe(true);
        expect((await t.call("/api/ping")).json).toEqual({ ok: true, app: "phrolova", authorized: false, avatar: null });
        const evil = await t.call("/api/ping", { headers: { Host: "evil.example.com" } }).catch(() => null);
        // fetch won't let a page set Host; check the rule itself, and the server with a raw request
        expect(evil?.status === 421 || evil?.status === 200).toBe(true);
        expect(hostAllowed("breezes-macbook-air.tail1234.ts.net")).toBe(true);
        expect(hostAllowed("breezes-macbook-air.tail1234.ts.net:8443")).toBe(true);
        expect(hostAllowed("127.0.0.1:47615")).toBe(true);
        expect(hostAllowed("localhost:47615")).toBe(true);
        expect(hostAllowed("evil.example.com")).toBe(false);
        expect(hostAllowed("ts.net.evil.example.com")).toBe(false);
        expect(hostAllowed(undefined)).toBe(false);
        const status = await new Promise<number>((resolve, reject) => {
            const req = request({ host: "127.0.0.1", port: t.port, path: "/api/ping", headers: { Host: "rebind.example.com" } }, (res) => {
                res.resume();
                resolve(res.statusCode ?? 0);
            });
            req.on("error", reject);
            req.end();
        });
        expect(status).toBe(421);
    });

    it("needs a paired phone's token for everything but ping and pair", async () => {
        const t = await setup();
        for (const path of ["/api/status", "/api/history", "/api/history/2026-12-06", "/api/events"]) {
            expect((await t.call(path)).status).toBe(401);
            expect((await t.call(path, { token: "made-up" })).status).toBe(401);
        }
        expect((await t.call("/api/send", { body: { text: "hi" } })).status).toBe(401);
        expect(t.fake.sent).toEqual([]);
    });

    it("pairs with the six-digit code once, and the token works from then on", async () => {
        const t = await setup();
        expect((await t.call("/api/pair", { body: { code: "123456", name: "iPhone" } })).status).toBe(409); // no code shown
        const { code } = t.pairing.start();
        const wrong = code === "000000" ? "111111" : "000000";
        expect((await t.call("/api/pair", { body: { code: wrong, name: "iPhone" } })).status).toBe(403);
        const ok = await t.call("/api/pair", { body: { code: `${code.slice(0, 3)} ${code.slice(3)}`, name: "iPhone" } });
        expect(ok.status).toBe(200);
        expect(ok.json["device"]).toBe("iPhone");
        const token = ok.json["token"] as string;
        expect(token.length).toBeGreaterThanOrEqual(40);
        // used up
        expect((await t.call("/api/pair", { body: { code, name: "iPhone" } })).status).toBe(409);
        expect((await t.call("/api/ping", { token })).json["authorized"]).toBe(true);
        expect((await t.call("/api/status", { token })).json).toEqual({
            hasKey: true,
            todayUsd: 0.12,
            dailyBudgetUsd: 5,
            voice: false,
            stt: false,
            device: "iPhone",
            avatar: null
        });
        // the token itself is never written down, only its hash
        const saved = readFileSync(join(t.dir, "phone-devices.json"), "utf8");
        expect(saved).not.toContain(token);
        expect(saved).toContain("iPhone");
        expect(statSync(join(t.dir, "phone-devices.json")).mode & 0o077).toBe(0);
        expect(t.changed()).toBeGreaterThan(0);
    });

    it("slows down guessing", async () => {
        const t = await setup();
        t.pairing.start();
        const codes: number[] = [];
        for (let i = 0; i < 11; i++) codes.push((await t.call("/api/pair", { body: { code: "999999", name: "x" } })).status);
        expect(codes.slice(0, 5).every((c) => c === 403 || c === 200)).toBe(true);
        // five wrong tries end the code; after ten tries a minute the door closes
        expect(codes.slice(5, 10).every((c) => c === 409)).toBe(true);
        expect(codes[10]).toBe(429);
    });

    it("reads the chat log by day", async () => {
        const t = await setup();
        const token = await t.pair();
        const h = await t.call("/api/history", { token });
        expect(h.json["days"]).toEqual(["2026-12-05", "2026-12-06"]);
        expect(h.json["today"]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        const day = await t.call("/api/history/2026-12-06", { token });
        expect(day.json).toEqual({ day: "2026-12-06", entries: [{ t: "2026-12-06T10:00:00.000Z", role: "user", text: "早", source: "pet" }] });
        expect((await t.call("/api/history/..%2F..%2Fetc", { token })).status).toBe(404);
        expect((await t.call("/api/history/2026-1-6", { token })).status).toBe(404);
    });

    it("sends what was typed, trimmed, and can stop her", async () => {
        const t = await setup();
        const token = await t.pair();
        expect((await t.call("/api/send", { token, body: { text: "   " } })).status).toBe(400);
        expect((await t.call("/api/send", { token, body: "{not json" })).status).toBe(400);
        const r = await t.call("/api/send", { token, body: { text: "  我出门了  ", userEmotion: "开心" } });
        expect(r.json).toEqual({ turnId: 7 });
        expect(t.fake.sent).toEqual([{ text: "我出门了", meta: { userEmotion: "开心" } }]);
        await t.call("/api/send", { token, body: { text: "长".repeat(5000) } });
        expect(t.fake.sent[1]!.text.length).toBe(4000);
        expect((await t.call("/api/send", { token, body: { text: "x".repeat(70 * 1024) } })).status).toBe(413);
        await t.call("/api/interrupt", { token, body: {} });
        expect(t.fake.interrupts).toBe(1);
    });

    it("streams her status first, then every chat event, with the cost again after each reply", async () => {
        const t = await setup();
        const token = await t.pair();
        const events = await readEvents(t.base, token, 5, () => {
            t.fake.emit({ type: "user", text: "在吗", source: "phone" });
            t.fake.emit({ type: "start", turnId: 3, proactive: false, source: "phone" });
            t.fake.emit({ type: "end", turnId: 3, reason: "done" });
        });
        expect(events.map((e) => (e.type === "chat" ? e.event.type : e.type))).toEqual(["status", "user", "start", "end", "status"]);
        expect(events[0]).toMatchObject({ type: "status", status: { device: "iPhone" } });
        // the stream closed: no one listens any more
        await new Promise((r) => setTimeout(r, 50));
        expect(t.fake.listeners.size).toBe(0);
    });

    it("a phone unpaired on the Mac is cut off at once", async () => {
        const t = await setup();
        const token = await t.pair();
        const ac = new AbortController();
        const res = await fetch(`${t.base}/api/events`, { headers: { Authorization: `Bearer ${token}` }, signal: ac.signal });
        await res.body!.getReader().read(); // the first status
        expect(t.server.onlineDevices().size).toBe(1);
        const [device] = t.devices.list();
        t.devices.remove(device!.id);
        t.server.dropDevice(device!.id);
        await new Promise((r) => setTimeout(r, 50));
        expect(t.server.onlineDevices().size).toBe(0);
        expect((await t.call("/api/status", { token })).status).toBe(401);
        ac.abort();
    });

    it("the phone can unpair itself", async () => {
        const t = await setup();
        const token = await t.pair();
        expect((await t.call("/api/unpair", { token, body: {} })).status).toBe(200);
        expect((await t.call("/api/status", { token })).status).toBe(401);
        expect(t.devices.list()).toEqual([]);
    });
});

describe("her voice through the phone service", () => {
    async function voiceService(): Promise<{ url: string; seen: { path: string; token: string; body: Buffer }[]; close: () => void }> {
        const seen: { path: string; token: string; body: Buffer }[] = [];
        const server: Server = createServer((req, res) => {
            const chunks: Buffer[] = [];
            req.on("data", (c: Buffer) => chunks.push(c));
            req.on("end", () => {
                seen.push({ path: req.url ?? "", token: String(req.headers["x-voice-token"] ?? ""), body: Buffer.concat(chunks) });
                if (req.url?.startsWith("/tts/stream")) {
                    res.writeHead(200, { "Content-Type": "application/x-ndjson" });
                    res.write('{"type":"audio"}\n');
                    setTimeout(() => res.end('{"type":"end"}\n'), 10);
                } else if (req.url?.startsWith("/stt/warm")) {
                    res.writeHead(200, { "Content-Type": "application/json" }).end('{"ok":true}');
                } else {
                    res.writeHead(200, { "Content-Type": "application/json" }).end('{"text":"你好","emotion":null,"event":null,"lang":"zh","seconds":1,"ms":50}');
                }
            });
        });
        await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
        const addr = server.address() as { port: number };
        const close = (): void => void server.close();
        servers.push({ stop: close });
        return { url: `http://127.0.0.1:${addr.port}`, seen, close };
    }

    it("passes speech requests on with the voice service's own token", async () => {
        const t = await setup();
        const token = await t.pair();
        const v = await voiceService();
        expect((await t.call("/api/voice/tts/stream", { headers: { "X-Voice-Token": token }, body: { text: "嗯" } })).json).toEqual({ error: "voice-off" });
        t.fake.voice = { url: v.url, token: "secret-voice-token" };
        const tts = await t.call("/api/voice/tts/stream", { headers: { "X-Voice-Token": token }, body: { text: "嗯", emotion: "平静" } });
        expect(tts.status).toBe(200);
        expect(tts.headers.get("content-type")).toBe("application/x-ndjson");
        expect(tts.text).toBe('{"type":"audio"}\n{"type":"end"}\n');
        expect(v.seen[0]).toMatchObject({ path: "/tts/stream", token: "secret-voice-token" });
        expect(JSON.parse(v.seen[0]!.body.toString())).toEqual({ text: "嗯", emotion: "平静" });
        // without the phone's token: nothing reaches the voice service
        expect((await t.call("/api/voice/tts/stream", { headers: { "X-Voice-Token": "nope" }, body: { text: "嗯" } })).status).toBe(401);
        expect((await t.call("/api/voice/anything", { headers: { "X-Voice-Token": token }, body: {} })).status).toBe(404);
        expect(v.seen.length).toBe(1);
    });

    it("switching off doesn't wait for a request still running", async () => {
        const t = await setup();
        const token = await t.pair();
        // a voice service that starts answering and never finishes
        const hang = createServer((_req, res) => {
            res.writeHead(200, { "Content-Type": "application/x-ndjson" });
            res.write("{}\n");
        });
        await new Promise<void>((r) => hang.listen(0, "127.0.0.1", () => r()));
        servers.push({ stop: () => void hang.closeAllConnections() });
        servers.push({ stop: () => void hang.close() });
        t.fake.voice = { url: `http://127.0.0.1:${(hang.address() as { port: number }).port}`, token: "v" };
        const res = await fetch(`${t.base}/api/voice/tts/stream`, { method: "POST", headers: { "X-Voice-Token": token }, body: "{}" });
        expect(res.status).toBe(200);
        const t0 = Date.now();
        await t.server.stop();
        expect(Date.now() - t0).toBeLessThan(2000);
        expect(t.server.listening).toBe(false);
    });

    it("passes a voice message on once listening is ready", async () => {
        const t = await setup();
        const token = await t.pair();
        const v = await voiceService();
        t.fake.voice = { url: v.url, token: "secret-voice-token" };
        const pcm = new Uint8Array(3200).fill(1);
        const send = (path: string) =>
            fetch(`${t.base}/api/voice${path}`, { method: "POST", headers: { "X-Voice-Token": token, "Content-Type": "application/octet-stream" }, body: pcm });
        expect((await send("/stt?rate=16000")).status).toBe(503);
        t.fake.stt = true;
        const res = await send("/stt?rate=16000&x=1");
        expect(await res.json()).toMatchObject({ text: "你好" });
        expect(v.seen[0]).toMatchObject({ path: "/stt?rate=16000", token: "secret-voice-token" });
        expect(v.seen[0]!.body.length).toBe(3200);
        expect((await send("/stt/warm")).status).toBe(200);
    });
});

describe("the phone page's files", () => {
    it("serves the built page, opens the app for page addresses, and never leaves its folder", async () => {
        const root = mkdtempSync(join(tmpdir(), "phrolova-phone-web-"));
        const web = join(root, "phone");
        mkdirSync(join(web, "assets"), { recursive: true });
        writeFileSync(join(web, "index.html"), "<!doctype html><title>弗洛洛</title>");
        writeFileSync(join(web, "assets", "index-abc.js"), "console.log(1)");
        writeFileSync(join(web, "sw.js"), "self.x=1");
        writeFileSync(join(root, "secret.txt"), "no");
        const t = await setup({ staticDir: web });
        const index = await t.call("/");
        expect(index.status).toBe(200);
        expect(index.text).toContain("弗洛洛");
        expect(index.headers.get("content-type")).toContain("text/html");
        expect(index.headers.get("cache-control")).toBe("no-cache");
        expect(index.headers.get("content-security-policy")).toContain("default-src 'self'");
        const js = await t.call("/assets/index-abc.js");
        expect(js.headers.get("content-type")).toContain("text/javascript");
        expect(js.headers.get("cache-control")).toContain("immutable");
        expect((await t.call("/sw.js")).headers.get("content-type")).toContain("javascript");
        expect((await t.call("/history")).text).toContain("弗洛洛"); // a page address
        expect((await t.call("/missing.js")).status).toBe(404);
        expect((await t.call("/%2e%2e/secret.txt")).status).toBe(404);
        expect((await t.call("/..%2fsecret.txt")).status).toBe(404);
        expect((await t.call("/", { method: "POST", body: {} })).status).toBe(405);
    });

    it("her avatar and the home-screen icons come from the picture she picked, without a token", async () => {
        const root = mkdtempSync(join(tmpdir(), "phrolova-phone-web-"));
        mkdirSync(join(root, "icons"), { recursive: true });
        writeFileSync(join(root, "index.html"), "<!doctype html>");
        writeFileSync(join(root, "icons", "icon-180.png"), "fu");
        let key: string | null = null;
        const asked: (string | number)[] = [];
        const t = await setup({
            staticDir: root,
            avatar: {
                key: () => key,
                picture: (what) => {
                    asked.push(what);
                    return Buffer.from(`png-${what}`);
                }
            }
        });
        // none picked yet: the page's own 「弗」 icon, and no avatar
        expect((await t.call("/icons/icon-180.png")).text).toBe("fu");
        expect((await t.call("/avatar.png")).status).toBe(404);
        expect((await t.call("/api/ping")).json["avatar"]).toBeNull();
        expect(asked).toEqual([]);

        key = "abc123";
        const icon = await t.call("/icons/icon-180.png");
        expect(icon.text).toBe("png-180");
        expect(icon.headers.get("content-type")).toBe("image/png");
        expect(icon.headers.get("cache-control")).toBe("no-cache");
        expect((await t.call("/icons/icon-512.png")).text).toBe("png-512");
        expect((await t.call("/avatar.png?v=abc123")).text).toBe("png-avatar");
        expect((await t.call("/icons/icon-64.png")).status).toBe(404); // not a size the page uses
        expect((await t.call("/api/ping")).json["avatar"]).toBe("abc123");
        const token = await t.pair();
        expect((await t.call("/api/status", { token })).json["avatar"]).toBe("abc123");
        // asked again with the same version: nothing to send
        const again = await t.call("/avatar.png", { headers: { "If-None-Match": icon.headers.get("etag")!.replace("180", "avatar") } });
        expect(again.status).toBe(304);
    });

    it("says how to build it when it isn't built", async () => {
        const t = await setup({ staticDir: null });
        const r = await t.call("/");
        expect(r.status).toBe(503);
        expect(r.text).toContain("build:phone");
    });
});
