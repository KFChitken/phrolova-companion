import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { ChatEvent, LogEntry, SendMeta } from "../../src/shared/chat";
import type { PhoneEvent } from "../../src/shared/phone";
import { splitSse } from "../../src/shared/phone";
import { DeviceStore, Pairing } from "../../src/main/phone/devices";
import { hostAllowed, type OfflineBackend, type PhoneBackend, PhoneServer, type PushBackend } from "../../src/main/phone/server";
import type { LifeNotice } from "../../src/shared/life";
import { normalizePushKinds, type PushState } from "../../src/shared/phone";
import type { CallBackend, CallSink } from "../../src/main/phone/call";
import { CallKind, CallReader, packControl, packVideo } from "../../src/shared/call";

const servers: { stop: () => Promise<void> | void }[] = [];
afterEach(async () => {
    for (const s of servers.splice(0)) await s.stop();
});

interface Fake {
    sent: { text: string; meta?: SendMeta; via?: "phone" | "call" }[];
    interrupts: number;
    emit: (e: ChatEvent) => void;
    voice: { url: string; token: string } | null;
    stt: boolean;
    listeners: Set<(e: ChatEvent) => void>;
}

async function setup(
    opts: {
        staticDir?: string | null;
        avatar?: { key: () => string | null; picture: (what: "avatar" | number) => Buffer | null };
        call?: CallBackend;
        canCall?: () => boolean;
        givePicture?: PhoneBackend["givePicture"];
        video?: PhoneBackend["video"];
        push?: PushBackend;
        onNotice?: PhoneBackend["onNotice"];
        snooze?: PhoneBackend["snooze"];
        offline?: OfflineBackend;
    } = {}
) {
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
            send: (text, meta, via) => {
                fake.sent.push({ text, meta, via });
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
            picture: opts.avatar?.picture,
            givePicture: opts.givePicture,
            video: opts.video,
            onNotice: opts.onNotice,
            snooze: opts.snooze
        },
        push: opts.push,
        offline: opts.offline,
        devices,
        pairing,
        staticDir: () => (opts.staticDir === undefined ? null : opts.staticDir),
        onDevicesChanged: () => void changed++,
        call: opts.call,
        canCall: opts.canCall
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
            avatar: null,
            canCall: false,
            inCall: false,
            canGive: false,
            canPush: false,
            canSnooze: false,
            callRooms: [],
            canOffline: false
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
        expect(t.fake.sent).toEqual([{ text: "我出门了", meta: { userEmotion: "开心" }, via: "phone" }]);
        await t.call("/api/send", { token, body: { text: "长".repeat(5000) } });
        expect(t.fake.sent[1]!.text.length).toBe(4000);
        expect((await t.call("/api/send", { token, body: { text: "x".repeat(6 * 1024 * 1024) } })).status).toBe(413);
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

/** A call that only records what the phone asked for */
function fakeCall() {
    const calls = {
        starts: [] as { codecs: string[]; background: string; size?: unknown; distance?: unknown }[],
        ends: 0,
        keyframes: 0,
        backgrounds: [] as string[],
        framings: [] as number[]
    };
    let sink: CallSink | null = null;
    let detached = 0;
    let fail: { status: number; error: string } | null = null;
    let active = false;
    const backend: CallBackend = {
        start: (o) => {
            calls.starts.push(o);
            if (fail) return { ok: false, ...fail };
            active = true;
            return { ok: true };
        },
        attach: (s) => {
            sink = s;
            return () => {
                detached++;
                if (sink === s) sink = null;
            };
        },
        end: () => {
            calls.ends++;
            active = false;
            sink?.end();
        },
        keyframe: () => void calls.keyframes++,
        background: (id) => void calls.backgrounds.push(id),
        framing: (d) => void calls.framings.push(d),
        active: () => active
    };
    return {
        backend,
        calls,
        sink: () => sink,
        detached: () => detached,
        failWith: (f: { status: number; error: string } | null) => void (fail = f)
    };
}

describe("video calls through the phone service", () => {
    it("says whether a call can start, and only to a paired phone", async () => {
        const none = await setup();
        const noneToken = await none.pair();
        expect((await none.call("/api/status", { token: noneToken })).json["canCall"]).toBe(false);
        expect((await none.call("/api/call/start", { token: noneToken, body: {} })).status).toBe(404);

        const c = fakeCall();
        let model = false;
        const t = await setup({ call: c.backend, canCall: () => model });
        const token = await t.pair();
        expect((await t.call("/api/status", { token })).json).toMatchObject({ canCall: false, inCall: false });
        model = true;
        expect((await t.call("/api/status", { token })).json).toMatchObject({ canCall: true, inCall: false });
        for (const path of ["/api/call/start", "/api/call/end", "/api/call/keyframe", "/api/call/background", "/api/call/framing"]) {
            expect((await t.call(path, { body: {} })).status).toBe(401);
        }
        expect((await t.call("/api/call/stream")).status).toBe(401);
        expect(c.calls.starts).toEqual([]);
    });

    it("starts with the codecs the phone can show, and says why it can't", async () => {
        const c = fakeCall();
        const t = await setup({ call: c.backend });
        const token = await t.pair();
        c.failWith({ status: 409, error: "no-model" });
        const no = await t.call("/api/call/start", { token, body: { codecs: ["vp8"], background: "sea" } });
        expect(no.status).toBe(409);
        expect(no.json["error"]).toBe("no-model");
        c.failWith(null);
        const ok = await t.call("/api/call/start", {
            token,
            body: { codecs: ["avc1.640033", 5, null, "vp8"], background: "x".repeat(50), size: { width: 1168, height: 2544 }, distance: 1 }
        });
        expect(ok.json).toEqual({ ok: true });
        expect(c.calls.starts[1]).toEqual({ codecs: ["avc1.640033", "vp8"], background: "x".repeat(20), size: { width: 1168, height: 2544 }, distance: 1 });
        expect((await t.call("/api/status", { token })).json["inCall"]).toBe(true);
        await t.call("/api/call/keyframe", { token, body: {} });
        await t.call("/api/call/background", { token, body: { id: "dawn" } });
        expect(c.calls.keyframes).toBe(1);
        expect(c.calls.backgrounds).toEqual(["dawn"]);
        await t.call("/api/call/framing", { token, body: { distance: 2 } });
        await t.call("/api/call/framing", { token, body: { distance: 9 } });
        await t.call("/api/call/framing", { token, body: { distance: "far" } });
        expect(c.calls.framings).toEqual([2, 0, 0]); // anything unknown: the nearest
        expect((await t.call("/api/call/nope", { token, body: {} })).status).toBe(404);
        expect((await t.call("/api/call/start", { token })).status).toBe(404); // GET
        await t.call("/api/call/end", { token, body: {} });
        expect(c.calls.ends).toBe(1);
        expect((await t.call("/api/status", { token })).json["inCall"]).toBe(false);
    });

    it("what is said during a call goes to her as the call, and only while one is on", async () => {
        const c = fakeCall();
        const t = await setup({ call: c.backend });
        const token = await t.pair();
        await t.call("/api/send", { token, body: { text: "喂", via: "call" } });
        expect(t.fake.sent[0]!.via).toBe("phone");
        await t.call("/api/call/start", { token, body: { codecs: ["vp8"] } });
        await t.call("/api/send", { token, body: { text: "听得到吗", via: "call", userEmotion: "开心" } });
        expect(t.fake.sent[1]).toEqual({ text: "听得到吗", meta: { userEmotion: "开心" }, via: "call" });
    });

    it("streams the call's messages to the phone as they come, and lets go when the phone does", async () => {
        const c = fakeCall();
        const t = await setup({ call: c.backend });
        const token = await t.pair();
        await t.call("/api/call/start", { token, body: { codecs: ["vp8"] } });
        const ac = new AbortController();
        const res = await fetch(`${t.base}/api/call/stream`, { headers: { Authorization: `Bearer ${token}` }, signal: ac.signal });
        expect(res.status).toBe(200);
        expect(res.headers.get("content-type")).toBe("application/octet-stream");
        for (let i = 0; i < 50 && !c.sink(); i++) await new Promise((r) => setTimeout(r, 10));
        const sink = c.sink()!;
        expect(sink).toBeTruthy();
        expect(sink.backlog()).toBe(0);
        sink.write(packControl({ type: "state", state: "live" }));
        sink.write(packVideo(true, 1234.5, new Uint8Array([1, 2, 3])));
        const reader = res.body!.getReader();
        const cr = new CallReader();
        const got: ReturnType<CallReader["push"]> = [];
        while (got.length < 2) {
            const { value, done } = await reader.read();
            if (done) break;
            got.push(...cr.push(value));
        }
        expect(got[0]).toEqual({ kind: CallKind.Control, control: { type: "state", state: "live" } });
        expect(got[1]).toMatchObject({ kind: CallKind.Video, key: true, at: 1234.5 });
        expect([...(got[1] as { data: Uint8Array }).data]).toEqual([1, 2, 3]);
        ac.abort();
        for (let i = 0; i < 50 && !c.detached(); i++) await new Promise((r) => setTimeout(r, 10));
        expect(c.detached()).toBe(1);

        // hanging up on the Mac ends the phone's stream
        const res2 = await fetch(`${t.base}/api/call/stream`, { headers: { Authorization: `Bearer ${token}` } });
        for (let i = 0; i < 50 && !c.sink(); i++) await new Promise((r) => setTimeout(r, 10));
        c.backend.end();
        expect(await res2.text()).toBe("");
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

describe("pictures and videos from the phone", () => {
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

    it("a picture goes to her with what was written; the phone hears why when she can't take it", async () => {
        const got: { data: Uint8Array; name: string; text: string }[] = [];
        let refuse: string | null = null;
        const t = await setup({
            givePicture: async (data, name, text) => {
                got.push({ data, name, text });
                return refuse ? { ok: false, why: refuse } : { ok: true, kind: "picture", turnId: 9 };
            }
        });
        const token = await t.pair();
        expect((await t.call("/api/status", { token })).json["canGive"]).toBe(true);
        const r = await t.call("/api/send", { token, body: { text: " 好看吗 ", picture: { data: png.toString("base64"), name: "猫.png" } } });
        expect(r.json).toEqual({ turnId: 9 });
        expect(Buffer.from(got[0]!.data).equals(png)).toBe(true);
        expect(got[0]!.name).toBe("猫.png");
        expect(got[0]!.text).toBe("好看吗");
        // without words is fine; without a picture it isn't
        expect((await t.call("/api/send", { token, body: { text: "", picture: { data: png.toString("base64"), name: "" } } })).json).toEqual({ turnId: 9 });
        expect((await t.call("/api/send", { token, body: { text: "x", picture: { data: "", name: "a.png" } } })).status).toBe(400);
        refuse = "今天看图片和画面的花费到上限了（$1）";
        expect((await t.call("/api/send", { token, body: { text: "", picture: { data: png.toString("base64"), name: "a.png" } } })).json).toEqual({ ok: false, why: refuse });
        // nothing is sent to the chat as plain text
        expect(t.fake.sent).toEqual([]);
    });

    it("an older Mac without pictures says so", async () => {
        const t = await setup();
        const token = await t.pair();
        expect((await t.call("/api/send", { token, body: { text: "", picture: { data: png.toString("base64"), name: "a.png" } } })).status).toBe(404);
        expect((await t.call("/api/video/check", { token, body: { name: "a.mp4", size: 10 } })).status).toBe(404);
    });

    it("checks a video first, then keeps it in her folder and hands it to her", async () => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-videos-"));
        const given: { path: string; name: string; bytes: Buffer }[] = [];
        let busy = false;
        const t = await setup({
            video: {
                check: (name) => (busy ? { ok: false, why: `她还在看「${name}」` } : { ok: true }),
                dir: () => dir,
                give: async (path, name) => {
                    given.push({ path, name, bytes: readFileSync(path) });
                    return { ok: true, kind: "video", minutes: 3 };
                }
            }
        });
        const token = await t.pair();
        const check = (body: unknown) => t.call("/api/video/check", { token, body });
        expect((await check({ name: "雨天.MOV", size: 1000 })).json).toEqual({ ok: true });
        expect((await check({ name: "说明.pdf", size: 1000 })).json["ok"]).toBe(false);
        expect((await check({ name: "a.mp4", size: 0 })).json["ok"]).toBe(false);
        expect(String((await check({ name: "a.mp4", size: 3 * 1024 ** 3 })).json["why"])).toContain("太大");
        busy = true;
        expect((await check({ name: "a.mp4", size: 10 })).json).toEqual({ ok: false, why: "她还在看「a.mp4」" });
        busy = false;

        const clip = Buffer.alloc(300_000, 7);
        const res = await fetch(`${t.base}/api/video?name=${encodeURIComponent("../雨天 短片.MOV")}`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/octet-stream" },
            body: clip
        });
        expect(await res.json()).toEqual({ ok: true, kind: "video", minutes: 3 });
        expect(given).toHaveLength(1);
        expect(given[0]!.name).toBe(".._雨天 短片.MOV");
        expect(given[0]!.path.startsWith(dir)).toBe(true);
        expect(given[0]!.path.endsWith(".mov")).toBe(true);
        expect(given[0]!.bytes.equals(clip)).toBe(true);

        // a token is needed, and the type is checked again before anything is written
        expect((await fetch(`${t.base}/api/video?name=a.mp4`, { method: "POST", body: clip })).status).toBe(401);
        const pdf = await fetch(`${t.base}/api/video?name=a.pdf`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: Buffer.alloc(10) }).catch(() => null);
        if (pdf) expect((await pdf.json())["ok"]).toBe(false);
        expect(given).toHaveLength(1);
    });

    it("a video that stops halfway is thrown away", async () => {
        const dir = mkdtempSync(join(tmpdir(), "phrolova-videos-"));
        let given = 0;
        const t = await setup({ video: { check: () => ({ ok: true }), dir: () => dir, give: async () => (given++, { ok: true, kind: "video", minutes: 1 }) } });
        const token = await t.pair();
        await new Promise<void>((resolve) => {
            const req = request(`${t.base}/api/video?name=a.mp4`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Length": "100000" } });
            req.on("error", () => resolve());
            req.write(Buffer.alloc(1000));
            setTimeout(() => {
                req.destroy();
                resolve();
            }, 150);
        });
        await new Promise((r) => setTimeout(r, 200));
        expect(given).toBe(0);
        expect(readdirSync(dir)).toEqual([]);
        // and the next one can come
        expect((await t.call("/api/video/check", { token, body: { name: "b.mp4", size: 10 } })).json).toEqual({ ok: true });
    });
});

describe("notifications through the phone service", () => {
    function fakePush() {
        const subs = new Map<string, { sub: unknown; kinds: PushState["kinds"]; origin: string }>();
        const push: PushBackend = {
            state: (id) => ({ key: "BKEY", subscribed: subs.has(id), kinds: subs.get(id)?.kinds ?? normalizePushKinds(null) }),
            subscribe: (id, sub, kinds, origin) => {
                if (!sub || typeof sub !== "object") return false;
                subs.set(id, { sub, kinds: normalizePushKinds(kinds), origin });
                return true;
            },
            setKinds: (id, kinds) => {
                const s = subs.get(id);
                if (!s) return false;
                s.kinds = normalizePushKinds({ ...s.kinds, ...(kinds as object) });
                return true;
            },
            forget: (id) => void subs.delete(id)
        };
        return { push, subs };
    }

    it("hands out the Mac's key, takes a subscription and the kinds wanted, and forgets it on unpair", async () => {
        const f = fakePush();
        const t = await setup({ push: f.push });
        const token = await t.pair();
        const id = t.devices.list()[0]!.id;
        expect((await t.call("/api/status", { token })).json["canPush"]).toBe(true);
        expect((await t.call("/api/push")).status).toBe(401);
        expect((await t.call("/api/push", { token })).json).toEqual({ key: "BKEY", subscribed: false, kinds: { bedtime: true, reminder: true, share: true, chat: true } });
        expect((await t.call("/api/push/kinds", { token, body: { kinds: { chat: false } } })).status).toBe(409);
        expect((await t.call("/api/push/subscribe", { token, body: { subscription: "nope" } })).status).toBe(400);
        const r = await t.call("/api/push/subscribe", { token, body: { subscription: { endpoint: "https://web.push.apple.com/x" }, kinds: { chat: false } } });
        expect(r.json).toEqual({ key: "BKEY", subscribed: true, kinds: { bedtime: true, reminder: true, share: true, chat: false } });
        // the page's own address is who the Mac says it is
        expect(f.subs.get(id)!.origin).toBe(`https://127.0.0.1:${t.port}`);
        expect((await t.call("/api/push/kinds", { token, body: { kinds: { share: false } } })).json["kinds"]).toEqual({ bedtime: true, reminder: true, share: false, chat: false });
        expect((await t.call("/api/push/unsubscribe", { token, body: {} })).json["subscribed"]).toBe(false);
        await t.call("/api/push/subscribe", { token, body: { subscription: { endpoint: "https://web.push.apple.com/x" } } });
        t.server.dropDevice(id);
        expect(f.subs.has(id)).toBe(false);
    });

    it("an older Mac without notifications says so", async () => {
        const t = await setup();
        const token = await t.pair();
        expect((await t.call("/api/status", { token })).json["canPush"]).toBe(false);
        expect((await t.call("/api/push", { token })).status).toBe(404);
    });

    it("knows whether the page is open in front: its stream, and what it says when it goes to the background", async () => {
        const t = await setup();
        const token = await t.pair();
        const id = t.devices.list()[0]!.id;
        expect(t.server.looking(id)).toBe(false);
        const ac = new AbortController();
        const res = await fetch(`${t.base}/api/events`, { headers: { Authorization: `Bearer ${token}` }, signal: ac.signal });
        await res.body!.getReader().read();
        expect(t.server.looking(id)).toBe(true);
        await t.call("/api/presence", { token, body: { visible: false } });
        expect(t.server.looking(id)).toBe(false);
        await t.call("/api/presence", { token, body: { visible: true } });
        expect(t.server.looking(id)).toBe(true);
        ac.abort();
        await new Promise((r) => setTimeout(r, 50));
        expect(t.server.looking(id)).toBe(false);
    });

    it("passes on what she tells you outside the chat, and the bedtime snooze", async () => {
        const listeners = new Set<(n: LifeNotice) => void>();
        let snoozes = 2;
        const t = await setup({
            onNotice: (cb) => {
                listeners.add(cb);
                return () => listeners.delete(cb);
            },
            snooze: () => (snoozes > 0 ? { ok: true, left: --snoozes } : { ok: false, left: 0 })
        });
        const token = await t.pair();
        const notice: LifeNotice = { kind: "bedtime", text: "十二点半了。", level: "dim", action: "snooze" };
        const events = await readEvents(t.base, token, 2, () => listeners.forEach((cb) => cb(notice)));
        expect(events[0]!.type).toBe("status");
        expect((events[0] as Extract<PhoneEvent, { type: "status" }>).status.canSnooze).toBe(true);
        expect(events[1]).toEqual({ type: "notice", notice });
        await new Promise((r) => setTimeout(r, 50));
        expect(listeners.size).toBe(0);
        expect((await t.call("/api/life/snooze", { token, body: {} })).json).toEqual({ ok: true, left: 1 });
        expect((await t.call("/api/life/snooze", { token, body: {} })).json).toEqual({ ok: true, left: 0 });
        expect((await t.call("/api/life/snooze", { token, body: {} })).json).toEqual({ ok: false, left: 0 });
    });
});

describe("talking on the phone while the Mac is away", () => {
    const pack = {
        ok: true as const,
        at: "2026-12-10T20:00:00.000Z",
        model: "claude-sonnet-5-5",
        options: { max_tokens: 2048 },
        system: [{ type: "text" as const, text: "你是弗洛洛" }],
        history: [],
        note: ["Mac 不在"],
        price: { input: 3, cacheWrite: 3.75, cacheRead: 0.3, output: 15 },
        dailyUsd: 0.5,
        key: "sk-ant-test"
    };
    function backend(on = true) {
        const handed: { phone: string; ids: string[] }[] = [];
        let busy = false;
        const b: OfflineBackend & { handed: typeof handed; setBusy: (v: boolean) => void } = {
            on: () => on,
            pack: () => (on ? pack : { ok: false, why: "off" }),
            handback: (phone, turns) => {
                if (busy) return "busy";
                handed.push({ phone, ids: turns.map((t) => t.id) });
                return turns.length;
            },
            handed,
            setBusy: (v) => void (busy = v)
        };
        return b;
    }

    it("gives the bag only to a paired phone, and says in its status whether it may keep one", async () => {
        const off = await setup({ offline: backend(false) });
        const offToken = await off.pair();
        expect((await off.call("/api/status", { token: offToken })).json["canOffline"]).toBe(false);
        expect((await off.call("/api/offline/pack", { token: offToken })).json).toEqual({ ok: false, why: "off" });

        const t = await setup({ offline: backend(true) });
        expect((await t.call("/api/offline/pack")).status).toBe(401);
        const token = await t.pair();
        expect((await t.call("/api/status", { token })).json["canOffline"]).toBe(true);
        const r = await t.call("/api/offline/pack", { token });
        expect(r.status).toBe(200);
        expect(r.json).toEqual(pack);
        expect(r.headers.get("cache-control")).toBe("no-store");
    });

    it("the page may ask Claude itself (and nothing else outside)", async () => {
        const t = await setup({ offline: backend(true) });
        const csp = (await t.call("/")).headers.get("content-security-policy") ?? "";
        expect(csp).toContain("connect-src 'self' https://api.anthropic.com;");
    });

    it("takes back what was said, checked, and asks again later while she is replying", async () => {
        const b = backend(true);
        const t = await setup({ offline: b });
        const token = await t.pair();
        const now = Date.now();
        const turns = [
            { id: "aaaaaaaa-1", t: new Date(now - 60_000).toISOString(), role: "user", text: "在吗" },
            { id: "aaaaaaaa-2", t: new Date(now - 50_000).toISOString(), role: "assistant", text: "在。", raw: "〔平静〕在。", usage: { input: 10, cacheWrite: 0, cacheRead: 0, output: 3 }, model: "claude-sonnet-5-5" },
            { id: "bad id", t: new Date(now).toISOString(), role: "user", text: "x" },
            { id: "aaaaaaaa-3", t: new Date(now + 3600_000).toISOString(), role: "user", text: "from the future" }
        ];
        b.setBusy(true);
        expect((await t.call("/api/offline/handback", { token, body: { turns } })).status).toBe(409);
        b.setBusy(false);
        const r = await t.call("/api/offline/handback", { token, body: { turns } });
        expect(r.json).toEqual({ ok: true, taken: 2 });
        expect(b.handed).toEqual([{ phone: expect.any(String), ids: ["aaaaaaaa-1", "aaaaaaaa-2"] }]);
        // nothing usable: nothing asked
        expect((await t.call("/api/offline/handback", { token, body: { turns: "no" } })).json).toEqual({ ok: true, taken: 0 });
        expect(b.handed).toHaveLength(1);
    });

    it("isn't there without the Mac's side of it", async () => {
        const t = await setup();
        const token = await t.pair();
        expect((await t.call("/api/offline/pack", { token })).status).toBe(404);
    });
});
