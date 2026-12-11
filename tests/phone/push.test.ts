import { createECDH, createPublicKey, randomBytes, verify } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { ChatEvent } from "../../src/shared/chat";
import type { PushKind, PushPayload } from "../../src/shared/phone";
import { PushNotifier, PushService } from "../../src/main/phone/push";
import {
    b64url,
    decryptPush,
    encryptPush,
    fromB64url,
    generateVapidKeys,
    knownPushService,
    type PushFetch,
    PushSender,
    validSubscription,
    vapidToken
} from "../../src/main/phone/webpush";

// RFC 8291, Appendix A
const RFC = {
    plaintext: "V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24",
    asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
    uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
    uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
    auth: "BTBZMqHH6r4Tts7J_aSIgg",
    salt: "DGv6ra1nlYgDCS1FRnbzlw",
    body:
        "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT" +
        "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
};

/** A phone's side of a subscription: its keys, to read what the Mac sends */
function phone(endpoint = "https://web.push.apple.com/QGx1") {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    const auth = randomBytes(16);
    return {
        sub: { endpoint, keys: { p256dh: b64url(ecdh.getPublicKey()), auth: b64url(auth) } },
        read: (body: Uint8Array): unknown => JSON.parse(decryptPush(body, ecdh.getPrivateKey(), auth).toString())
    };
}

function fakeFetch(status = 201, body = "") {
    const calls: { url: string; headers: Record<string, string>; body: Uint8Array }[] = [];
    const fetch: PushFetch = async (url, init) => {
        calls.push({ url, headers: init.headers, body: init.body });
        return { status, text: async () => body };
    };
    return { calls, fetch, set: (s: number, b = "") => ((status = s), (body = b)) };
}

describe("web push encryption (RFC 8291) and the Mac's signature (RFC 8292)", () => {
    it("encrypts exactly as the RFC's example does", () => {
        const out = encryptPush(fromB64url(RFC.plaintext), { p256dh: RFC.uaPublic, auth: RFC.auth }, { salt: fromB64url(RFC.salt), serverPrivate: fromB64url(RFC.asPrivate) });
        expect(b64url(out)).toBe(RFC.body);
        expect(decryptPush(out, fromB64url(RFC.uaPrivate), fromB64url(RFC.auth)).toString()).toBe("When I grow up, I want to be a watermelon");
    });

    it("a fresh message each time, that only that phone can read", () => {
        const p = phone();
        const a = encryptPush(Buffer.from('{"x":1}'), p.sub.keys);
        const b = encryptPush(Buffer.from('{"x":1}'), p.sub.keys);
        expect(b64url(a)).not.toBe(b64url(b));
        expect(p.read(a)).toEqual({ x: 1 });
        expect(() => phone().read(a)).toThrow();
    });

    it("signs a token for the push service's origin, checkable with the key the phone subscribed with", () => {
        const keys = generateVapidKeys();
        expect(fromB64url(keys.publicKey)).toHaveLength(65);
        const token = vapidToken("https://web.push.apple.com", "https://mac.tail1.ts.net", keys, 1_800_000_000_000);
        const [h, p, s] = token.split(".");
        const point = fromB64url(keys.publicKey);
        const pub = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: b64url(point.subarray(1, 33)), y: b64url(point.subarray(33)) } });
        expect(verify("sha256", Buffer.from(`${h}.${p}`), { key: pub, dsaEncoding: "ieee-p1363" }, fromB64url(s!))).toBe(true);
        expect(JSON.parse(fromB64url(h!).toString())).toEqual({ typ: "JWT", alg: "ES256" });
        expect(JSON.parse(fromB64url(p!).toString())).toEqual({ aud: "https://web.push.apple.com", exp: 1_800_000_000, sub: "https://mac.tail1.ts.net" });
    });

    it("takes only real subscriptions, and posts only to the known push services", () => {
        const p = phone();
        expect(validSubscription(p.sub)).toEqual(p.sub);
        expect(validSubscription({ endpoint: "https://web.push.apple.com/x", keys: { p256dh: "AAAA", auth: p.sub.keys.auth } })).toBeNull();
        expect(validSubscription({ endpoint: "file:///etc/passwd", keys: p.sub.keys })).toBeNull();
        expect(validSubscription(null)).toBeNull();
        expect(knownPushService("https://web.push.apple.com/QGx1")).toBe(true);
        expect(knownPushService("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
        expect(knownPushService("http://web.push.apple.com/x")).toBe(false);
        expect(knownPushService("https://push.apple.com.evil.example/x")).toBe(false);
        expect(knownPushService("https://192.168.1.1/x")).toBe(false);
    });

    it("sends with the headers Apple wants, keeps its token for hours, and says when a phone is gone", async () => {
        const keys = generateVapidKeys();
        const f = fakeFetch();
        let now = 1_800_000_000_000;
        const sender = new PushSender(() => keys, f.fetch, () => now);
        const p = phone();
        const r = await sender.send(p.sub, "https://mac.tail1.ts.net", { title: "弗洛洛" }, { ttl: 60, urgency: "high", topic: "bed-time!" });
        expect(r).toEqual({ status: 201, gone: false });
        const h = f.calls[0]!.headers;
        expect(h["Content-Encoding"]).toBe("aes128gcm");
        expect(h["TTL"]).toBe("60");
        expect(h["Urgency"]).toBe("high");
        expect(h["Topic"]).toBe("bed-time");
        expect(h["Authorization"]).toMatch(new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${keys.publicKey}$`));
        expect(p.read(f.calls[0]!.body)).toEqual({ title: "弗洛洛" });
        now += 3600_000;
        await sender.send(p.sub, "https://mac.tail1.ts.net", {});
        expect(f.calls[1]!.headers["Authorization"]).toBe(h["Authorization"]);
        now += 6 * 3600_000;
        await sender.send(p.sub, "https://mac.tail1.ts.net", {});
        expect(f.calls[2]!.headers["Authorization"]).not.toBe(h["Authorization"]);
        f.set(410, '{"reason":"Unregistered"}');
        expect(await sender.send(p.sub, "https://mac.tail1.ts.net", {})).toEqual({ status: 410, gone: true, reason: "Unregistered" });
    });
});

function service(o: { away?: boolean; looking?: Set<string>; anyEndpoint?: boolean; status?: number } = {}) {
    const file = join(mkdtempSync(join(tmpdir(), "phrolova-push-")), "phone-push.json");
    const f = fakeFetch(o.status ?? 201);
    let away = o.away ?? true;
    const looking = o.looking ?? new Set<string>();
    const make = () => new PushService({ file, fetch: f.fetch, away: () => away, looking: (id) => looking.has(id), anyEndpoint: o.anyEndpoint });
    return { file, f, make, svc: make(), setAway: (a: boolean) => (away = a), looking };
}

describe("notifications to the phone", () => {
    it("keeps its key across restarts, and the phone's subscription and choices", () => {
        const t = service();
        const p = phone();
        const key = t.svc.state("a").key;
        expect(t.svc.state("a")).toEqual({ key, subscribed: false, kinds: { bedtime: true, reminder: true, share: true, chat: true } });
        expect(t.svc.subscribe("a", p.sub, { chat: false }, "https://mac.tail1.ts.net")).toBe(true);
        expect(t.svc.setKinds("a", { share: false })).toBe(true);
        const again = t.make();
        expect(again.state("a")).toEqual({ key, subscribed: true, kinds: { bedtime: true, reminder: true, share: false, chat: false } });
        expect(JSON.parse(readFileSync(t.file, "utf8")).vapid.publicKey).toBe(key);
        again.forget("a");
        expect(t.make().state("a").subscribed).toBe(false);
        expect(t.svc.setKinds("nobody", { chat: true })).toBe(false);
    });

    it("won't post to an address that isn't a push service (tests may use a stand-in)", () => {
        const local = phone("http://127.0.0.1:9/push");
        expect(service().svc.subscribe("a", local.sub, null, "")).toBe(false);
        expect(service({ anyEndpoint: true }).svc.subscribe("a", local.sub, null, "")).toBe(true);
    });

    it("sends only while nobody is at the Mac, the page isn't open, and that kind is wanted", async () => {
        const t = service({ away: false });
        const p = phone();
        t.svc.subscribe("a", p.sub, { chat: false }, "https://mac.tail1.ts.net");
        expect(await t.svc.deliver("bedtime", "弗洛洛", "该睡了。", "bedtime")).toBe(0);
        t.setAway(true);
        t.looking.add("a");
        expect(await t.svc.deliver("bedtime", "弗洛洛", "该睡了。", "bedtime")).toBe(0);
        t.looking.delete("a");
        expect(await t.svc.deliver("chat", "弗洛洛", "在吗", "chat-1")).toBe(0);
        expect(await t.svc.deliver("bedtime", "弗洛洛", "该睡了。", "bedtime")).toBe(1);
        expect(t.f.calls).toHaveLength(1);
        expect(p.read(t.f.calls[0]!.body)).toEqual({ kind: "bedtime", title: "弗洛洛", body: "该睡了。", tag: "bedtime" } satisfies PushPayload);
        expect(t.f.calls[0]!.headers["Authorization"]).toContain(`k=${t.svc.state("a").key}`);
    });

    it("shortens long words, stops at a few an hour, and forgets a phone whose notifications are gone", async () => {
        const t = service();
        const p = phone();
        t.svc.subscribe("a", p.sub, null, "https://mac.tail1.ts.net");
        await t.svc.deliver("chat", "弗洛洛", "长".repeat(1000), "chat-1");
        expect((p.read(t.f.calls[0]!.body) as PushPayload).body).toHaveLength(280);
        for (let i = 0; i < 10; i++) await t.svc.deliver("chat", "弗洛洛", `第 ${i} 句`, `chat-${i}`);
        expect(t.f.calls).toHaveLength(8);
        const u = service({ status: 410 });
        u.svc.subscribe("a", p.sub, null, "https://mac.tail1.ts.net");
        expect(await u.svc.deliver("reminder", "弗洛洛 · 提醒", "喝水", "reminder-1")).toBe(0);
        expect(u.svc.state("a").subscribed).toBe(false);
    });
});

describe("which of her words become notifications", () => {
    function notifier() {
        const out: { kind: PushKind; title: string; body: string; tag: string }[] = [];
        const waits: (() => void)[] = [];
        const n = new PushNotifier(
            (kind, title, body, tag) => out.push({ kind, title, body, tag }),
            (cb) => void waits.push(cb)
        );
        const turn = (id: number, text: string, o: { proactive?: boolean; source?: "phone" | "call" | null; share?: string; reason?: "done" | "interrupted" } = {}) => {
            n.onChat({ type: "start", turnId: id, proactive: o.proactive ?? true, source: o.source ?? null });
            n.onChat({ type: "sentence", turnId: id, display: text, speak: text } as ChatEvent);
            if (o.share) n.onChat({ type: "share", turnId: id, title: o.share, url: "https://example.org/a", source: "她看到的" });
            n.onChat({ type: "end", turnId: id, reason: o.reason ?? "done" } as ChatEvent);
        };
        return { n, out, turn, flush: () => waits.splice(0).forEach((cb) => cb()) };
    }

    it("bedtime and reminders as they come; a bedtime to confirm on the Mac stays there", () => {
        const t = notifier();
        t.n.onNotice({ kind: "bedtime", text: "十二点半了，去睡吧。", level: "dim", action: "snooze" });
        t.n.onNotice({ kind: "reminder", text: "该给妈妈打电话了。", level: "notify" });
        t.n.onNotice({ kind: "bedtime", text: "弗洛洛提议你 0:30 睡。点这里确认，才算数。", level: "notify", action: "rights" });
        t.n.onNotice({ kind: "avatar", text: "弗洛洛换了新头像。", level: "say" });
        expect(t.out.map((o) => [o.kind, o.title, o.body, o.tag.split("-")[0]])).toEqual([
            ["bedtime", "弗洛洛", "十二点半了，去睡吧。", "bedtime"],
            ["reminder", "弗洛洛 · 提醒", "该给妈妈打电话了。", "reminder"]
        ]);
    });

    it("a turn she spoke for her rights is sent once, as what it was", () => {
        const t = notifier();
        t.turn(5, "到点了。");
        t.n.onNotice({ kind: "reminder", text: "到点了。", level: "notify", turnId: 5 });
        t.flush();
        expect(t.out).toEqual([{ kind: "reminder", title: "弗洛洛 · 提醒", body: "到点了。", tag: "reminder-5" }]);
    });

    it("a link she shares, with its site", () => {
        const t = notifier();
        t.turn(6, "今天看到一首很安静的曲子。", { share: "月光下的练习曲" });
        t.n.onNotice({ kind: "share", text: "今天看到一首很安静的曲子。", link: "https://www.example.org/a", level: "say", turnId: 6 });
        t.flush();
        expect(t.out).toEqual([{ kind: "share", title: "弗洛洛分享了一个链接", body: "今天看到一首很安静的曲子。\nexample.org", tag: "share-6" }]);
    });

    it("anything else she says first; not her answers, not to the phone or in a call, not when cut off", () => {
        const t = notifier();
        t.turn(7, "你还在忙吗？");
        t.turn(8, "嗯。", { proactive: false });
        t.turn(9, "在路上了？", { source: "phone" });
        t.turn(10, "看到你了。", { source: "call" });
        t.turn(11, "我想说……", { reason: "interrupted" });
        t.flush();
        expect(t.out).toEqual([{ kind: "chat", title: "弗洛洛", body: "你还在忙吗？", tag: "chat-7" }]);
    });
});
