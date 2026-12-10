// Smoke test of talking with her from the phone (part of `npm run smoke`). The Mac side runs with a pretend Tailscale
// (PHROLOVA_FAKE_TAILSCALE=1), scripted chat replies and the fake voice engine; the phone is a Chromium page the size
// of an iPhone, with an iPhone's user agent and a fake microphone, opening the phone service at http://127.0.0.1.
//   the 「手机…」 window: switch on, Tailscale ready, the phone's address as a QR code, a six-digit pairing code
//   the phone: the pairing screen, a wrong code, the right code; the chat shows today's conversation
//   typing on the phone: she answers on the phone only (the pet doesn't show or say it), logged with source phone
//   typing at the Mac shows up on the phone live; her replies have a ▶ 听 button that plays through the phone service;
//   自动念 reads the next reply out by itself; a voice message (tap, talk, tap) is heard and sent
//   a video call: her picture streamed from the Mac and drawn on the phone, the pet steps away, what is said is
//   heard and answered with her voice and captions, 静音/背景/字幕, hanging up brings the pet back
//   the sheet lists the days; the switch off: the phone says she is away and keeps the messages; on again: it
//   reconnects by itself; 解除配对 on the Mac sends the phone back to the pairing screen
import { createDecipheriv, createECDH, hkdfSync } from "node:crypto";
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";

import { makeTestStudy } from "./make-test-study.mjs";

const require = createRequire(import.meta.url);

const IPHONE_UA =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

/** Reads a Web Push message as the phone would (RFC 8291, aes128gcm): `d` is the phone's private key, `auth` its secret */
function readPush(body, d, auth) {
    const hk = (salt, ikm, info, n) => Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from(info), n));
    const salt = body.subarray(0, 16);
    const idLen = body.readUInt8(20);
    const asPublic = body.subarray(21, 21 + idLen);
    const sealed = body.subarray(21 + idLen);
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(Buffer.from(d, "base64url"));
    const ikm = hk(Buffer.from(auth, "base64url"), ecdh.computeSecret(asPublic), Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), asPublic]), 32);
    const decipher = createDecipheriv("aes-128-gcm", hk(salt, ikm, "Content-Encoding: aes128gcm\0", 16), hk(salt, ikm, "Content-Encoding: nonce\0", 12));
    decipher.setAuthTag(sealed.subarray(sealed.length - 16));
    const plain = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]);
    return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString());
}

export async function phoneSmoke({ launch, check, sleep, writeConfig, userData, shots, speechWav, port }) {
    // her study (a synthetic room, rendered as one warm picture): a call shows it behind her
    const studyPath = makeTestStudy(join(userData, "..", "phone-room"));
    writeConfig({ phone: { enabled: true, port }, home: { rooms: [{ name: "测试书房", path: studyPath }], currentRoom: studyPath } });
    const run = await launch({
        PHROLOVA_FAKE_CHAT: "1",
        PHROLOVA_FAKE_TAILSCALE: "1",
        PHROLOVA_VOICE_FAKE: "1",
        PHROLOVA_STT_FAKE_TEXT: "我在路上了。"
    });
    const hooks = (fn, arg) => run.app.evaluate((_electron, [body, a]) => new Function("h", "a", body)(globalThis.__phrolovaMain, a), [fn, arg]);
    const shot = async (page, name, fullPage = false) => {
        if (shots) await page.screenshot({ path: join(shots, `phone-${name}.png`), fullPage });
    };

    // ---- the Mac side ----
    let st = await hooks("return h.phone.status()");
    for (let i = 0; i < 40 && st?.tailscale !== "ready"; i++) {
        await sleep(250);
        st = await hooks("return h.phone.status()");
    }
    check(st?.serving && st?.tailscale === "ready", `the phone service runs and Tailscale Serve points at it (${st?.tailscale})`);
    check(st?.url === "https://breezes-macbook-air.tail1234.ts.net", `the phone's address is the Mac's tailnet name (${st?.url})`);
    check(JSON.stringify(await hooks("return h.menuLabels()")).includes("手机…"), "the right-click menu has 手机…");

    const winPromise = run.app.waitForEvent("window");
    await hooks("h.phone.open()");
    const mac = await winPromise;
    run.watch(mac, "phonelink");
    await mac.waitForSelector("#qr svg", { timeout: 10_000 });
    check((await mac.locator("#url").textContent()) === st.url, "the window shows the address under a QR code");
    await mac.locator("#pair").click();
    await mac.waitForSelector("#pair-box:not([hidden])");
    const code = (await mac.locator("#code").textContent()).replace(/\s/g, "");
    check(/^\d{6}$/.test(code), `「配对新手机」 shows a six-digit code (${code})`);
    check(/^\d+:\d\d 后失效$/.test(await mac.locator("#countdown").textContent()), "with a countdown");

    // ---- the phone ----
    const { chromium } = require("playwright");
    const browser = await chromium.launch({
        args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${speechWav}`, "--autoplay-policy=no-user-gesture-required"]
    });
    const base = `http://127.0.0.1:${port}`;
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        userAgent: IPHONE_UA,
        locale: "zh-CN",
        permissions: ["microphone"]
    });
    // Safari's audio session (iOS 17+): while the page plays "like a video" (playback), it refuses the microphone
    await context.addInitScript(() => {
        let type = "auto";
        Object.defineProperty(navigator, "audioSession", {
            configurable: true,
            value: {
                get type() {
                    return type;
                },
                set type(v) {
                    type = v;
                }
            }
        });
        // added to the Home Screen or not (the test switches it); and a push service of its own: Chromium here has
        // none, so subscribing gives a stand-in address and keys the test can read the Mac's messages with
        Object.defineProperty(navigator, "standalone", { configurable: true, get: () => window.__standalone === true });
        // headless Chromium reports Notification.permission as "denied" even once it is granted: report the answer
        // the page was given instead
        if (window.Notification) {
            const ask = Notification.requestPermission.bind(Notification);
            let answer = null;
            Notification.requestPermission = async () => (answer = await ask());
            Object.defineProperty(Notification, "permission", { configurable: true, get: () => answer ?? "default" });
        }
        if (window.PushManager) {
            let current = null;
            const b64 = (u) => btoa(String.fromCharCode(...u)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
            PushManager.prototype.getSubscription = async () => current;
            PushManager.prototype.subscribe = async (opts) => {
                const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
                const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
                const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
                const auth = crypto.getRandomValues(new Uint8Array(16));
                const endpoint = window.__pushEndpoint;
                window.__pushSecret = { d: jwk.d, auth: b64(auth) };
                const key = opts.applicationServerKey;
                current = {
                    endpoint,
                    options: { applicationServerKey: key.buffer ?? key },
                    toJSON: () => ({ endpoint, keys: { p256dh: b64(raw), auth: b64(auth) } }),
                    unsubscribe: async () => ((current = null), true)
                };
                return current;
            };
        }
        const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = (c) =>
            c?.audio && type !== "auto" && type !== "play-and-record"
                ? Promise.reject(new DOMException("AudioSession category is not compatible with audio capture.", "InvalidStateError"))
                : open(c);
    });
    const phone = await context.newPage();
    const phoneErrors = [];
    phone.on("pageerror", (e) => phoneErrors.push(e.message));
    // (failed requests are expected here: a wrong code, the Mac switched off, the phone unpaired)
    phone.on("console", (m) => m.type() === "error" && !m.text().startsWith("Failed to load resource") && phoneErrors.push(m.text()));
    await phone.goto(base);
    await phone.waitForSelector("#pair:not([hidden])");
    check(await phone.locator("#install-hint").isVisible(), "in Safari, the pairing screen says to add it to the home screen first");
    // she picked an avatar earlier in the smoke test: the phone shows it, and the home-screen icon is made from it
    await phone.waitForSelector("#pair .avatar img", { timeout: 5000 });
    check(true, "the pairing screen shows the avatar she picked on the Mac");
    const icons = await phone.evaluate(async () => {
        const look = async (path) => {
            const res = await fetch(path);
            const img = await createImageBitmap(await res.blob());
            const c = new OffscreenCanvas(img.width, img.height);
            const g = c.getContext("2d");
            g.drawImage(img, 0, 0);
            const px = g.getImageData(0, 0, img.width, img.height).data;
            let seeThrough = 0;
            for (let i = 3; i < px.length; i += 4) if (px[i] < 255) seeThrough++;
            return { type: res.headers.get("content-type"), w: img.width, h: img.height, seeThrough };
        };
        return { i180: await look("/icons/icon-180.png"), i512: await look("/icons/icon-512.png"), avatar: await look("/avatar.png") };
    });
    check(
        icons.i180.w === 180 && icons.i180.h === 180 && icons.i512.w === 512 && icons.i180.seeThrough === 0 && icons.i512.seeThrough === 0,
        `the home-screen icons are her avatar, at their sizes, with nothing see-through (${JSON.stringify(icons)})`
    );
    if (shots) writeFileSync(join(shots, "phone-icon-180.png"), Buffer.from(await (await fetch(`${base}/icons/icon-180.png`)).arrayBuffer()));
    await mac.waitForSelector("header .avatar img", { timeout: 5000 });
    check(true, "the Mac's 「手机」 window shows her avatar too");
    await shot(phone, "pair");
    const wrong = code === "000000" ? "111111" : "000000";
    await phone.locator("#pair-code").fill(wrong);
    await phone.locator("#pair-btn").click();
    await phone.waitForFunction(() => document.getElementById("pair-msg").textContent.includes("不对"));
    check(true, "a wrong code is refused");
    await phone.locator("#pair-code").fill(code);
    await phone.locator("#pair-btn").click();
    await phone.waitForSelector("#chat:not([hidden])", { timeout: 10_000 });
    await phone.waitForFunction(() => document.getElementById("presence").textContent.includes("在线"), null, { timeout: 15_000 });
    check(true, "the right code pairs; the phone says she is online");
    await mac.waitForFunction(() => document.querySelector("#devices .device .name")?.textContent === "iPhone", null, { timeout: 5000 });
    check((await mac.locator("#devices .device .note").first().textContent()).includes("现在开着"), "the Mac window lists the iPhone as open right now");
    check(!(await mac.locator("#pair-box").isVisible()), "the code is used up once a phone pairs");

    // today's conversation (her greeting, if she gave one) is loaded
    await phone.waitForSelector("#log .divider", { timeout: 20_000 });
    await phone.waitForSelector("#chat header .avatar img", { timeout: 5000 });
    check(true, "her avatar in the chat's header");
    console.log(`        (phone log: ${(await phone.locator("#log").innerText()).replace(/\s+/g, " ").slice(0, 160)})`);

    // ---- typing on the phone: she answers there, not on the desktop ----
    await run.pet.evaluate(() => {
        window.__petSeen = [];
        window.companion.chat.onEvent((e) => window.__petSeen.push(e));
    });
    await hooks("h.chat.script(a)", ["〔微笑〕手机上收到了。〔平静〕路上小心。"]);
    await phone.locator("#text").fill("我出门了");
    await phone.locator("#send-btn").click();
    await phone.waitForFunction(
        () => [...document.querySelectorAll(".msg.her .text")].some((t) => t.textContent === "手机上收到了。路上小心。"),
        null,
        { timeout: 20_000 }
    );
    const userMeta = await phone.evaluate(() => [...document.querySelectorAll(".msg.user")].find((m) => m.textContent.includes("我出门了"))?.querySelector(".meta")?.textContent);
    check(userMeta?.includes("手机"), `her answer arrives on the phone, and the message is marked as from the phone (${userMeta})`);
    await sleep(800);
    const petSeen = await run.pet.evaluate(() => window.__petSeen);
    check(!petSeen.some((e) => e.type === "sentence" || (e.type === "user" && e.text === "我出门了")), `the pet doesn't show or say the phone's conversation (${petSeen.map((e) => e.type).join(",")})`);
    const logDir = join(userData, "弗洛洛的记忆", "聊天记录");
    const logText = readdirSync(logDir).map((f) => readFileSync(join(logDir, f), "utf8")).join("");
    check(/"text":"我出门了","source":"phone"|"source":"phone"[^\n]*"text":"我出门了"/.test(logText), "the chat log has it, from the phone");
    check(logText.includes("手机上收到了。路上小心。"), "and her answer, logged without waiting for the Mac's voice");
    const asked = JSON.stringify((await hooks("return h.chat.requests()")).at(-1));
    check(asked.includes("用手机发给你的"), "she is told the message came from the phone");

    // ---- typing at the Mac shows up on the phone ----
    await hooks("h.chat.script(a)", ["〔平静〕嗯，看到了。"]);
    await run.pet.evaluate(() => window.companion.chat.send("我在电脑这边", "pet"));
    await phone.waitForFunction(() => [...document.querySelectorAll(".msg.her .text")].some((t) => t.textContent === "嗯，看到了。"), null, { timeout: 20_000 });
    check(true, "a conversation at the Mac shows up on the phone as it happens");

    // ---- a link she shared: a card under her words on the phone too ----
    const todayLog = readdirSync(logDir)
        .map((f) => join(logDir, f))
        .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
    appendFileSync(
        todayLog,
        JSON.stringify({
            t: new Date().toISOString(),
            role: "assistant",
            text: "有人在拍卖一把三百年前的琴。",
            links: [{ title: "一把 1714 年的斯特拉迪瓦里要拍卖", url: "https://www.example.com/strad", source: "Example News" }]
        }) + "\n"
    );
    await phone.reload();
    await phone.waitForSelector("#log .link-card", { timeout: 20_000 });
    const phoneCard = await phone.evaluate(() => {
        const a = [...document.querySelectorAll(".msg.her .link-card")].at(-1);
        return { text: a?.innerText.replace(/\n/g, " "), href: a?.getAttribute("href"), target: a?.getAttribute("target"), under: a?.closest(".msg")?.querySelector(".text")?.textContent };
    });
    check(
        phoneCard.href === "https://www.example.com/strad" && phoneCard.target === "_blank" && phoneCard.text.includes("一把 1714 年") && phoneCard.text.includes("example.com") && phoneCard.under === "有人在拍卖一把三百年前的琴。",
        `a link she shared shows as a card under her words, opening in Safari (${JSON.stringify(phoneCard)})`
    );
    await shot(phone, "link-card");

    // ---- notifications: turned on from the sheet, sent by the Mac only while you are away from it ----
    const pushed = [];
    const pushServer = createServer((req, res) => {
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
            pushed.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
            res.writeHead(201).end();
        });
    });
    await new Promise((r) => pushServer.listen(0, "127.0.0.1", r));
    const pushEndpoint = `http://127.0.0.1:${pushServer.address().port}/push/phone-1`;
    await phone.locator("#more").click();
    await phone.waitForSelector("#sheet:not([hidden])");
    await phone.waitForSelector("#push-group:not([hidden])", { timeout: 5000 });
    check(
        (await phone.locator("#push-note").textContent()).includes("添加到主屏幕") && (await phone.locator("#push-btn").isDisabled()),
        "in Safari, notifications say to add her to the Home Screen first"
    );
    await context.grantPermissions(["notifications"], { origin: base });
    await phone.evaluate((endpoint) => {
        window.__standalone = true;
        window.__pushEndpoint = endpoint;
    }, pushEndpoint);
    await phone.locator("#sheet-back").click({ position: { x: 10, y: 10 } });
    await phone.locator("#more").click();
    await phone.waitForSelector("#sheet:not([hidden])");
    await phone.waitForFunction(() => !document.getElementById("push-btn").disabled, null, { timeout: 5000 });
    await phone.locator("#push-btn").click();
    await phone.waitForFunction(() => document.getElementById("push-btn").textContent === "关掉", null, { timeout: 10_000 });
    check(
        (await phone.locator("#push-kinds .row").count()) === 4 && (await phone.locator("#push-kinds input:checked").count()) === 4,
        "from the Home Screen, 「打开」 turns notifications on, with all four kinds"
    );
    await shot(phone, "push-on");
    await phone.locator("label:has(#push-chat)").click();
    await phone.waitForFunction(async () => (await (await fetch("/api/push", { headers: { Authorization: `Bearer ${localStorage.getItem("phrolova.phone.token")}` } })).json()).kinds.chat === false, null, {
        timeout: 5000
    });
    check(true, "a kind switched off is kept on the Mac");
    await phone.locator("#sheet-back").click({ position: { x: 10, y: 10 } });

    // at the Mac, or with her page open in front: no notification
    await hooks("h.phone.setAway(false)");
    await hooks("h.life.notice(a)", { kind: "reminder", text: "该喝水了。", level: "notify" });
    await hooks("h.phone.setAway(true)");
    await hooks("h.life.notice(a)", { kind: "reminder", text: "站起来走走。", level: "notify" });
    await sleep(1500);
    check(pushed.length === 0, `nothing is pushed while you are at the Mac, or while her page is open in front (${pushed.length})`);
    await phone.waitForFunction(() => [...document.querySelectorAll("#log .event.notice")].some((e) => e.textContent.includes("站起来走走。")), null, { timeout: 5000 });
    check(true, "the open page shows what she couldn't say herself");
    // the page goes to the background (as Safari tells the Mac when you switch away)
    await phone.evaluate(() =>
        fetch("/api/presence", {
            method: "POST",
            headers: { Authorization: `Bearer ${localStorage.getItem("phrolova.phone.token")}`, "Content-Type": "application/json" },
            body: JSON.stringify({ visible: false })
        })
    );
    await hooks("h.life.notice(a)", { kind: "reminder", text: "该给妈妈打电话了。", level: "notify" });
    for (let i = 0; i < 50 && !pushed.length; i++) await sleep(100);
    const secret = await phone.evaluate(() => window.__pushSecret);
    let pushedMsg = null;
    try {
        pushedMsg = pushed[0] && readPush(pushed[0].body, secret.d, secret.auth);
    } catch (err) {
        pushedMsg = { error: err.message };
    }
    const macKey = (await phone.evaluate(async () => (await fetch("/api/push", { headers: { Authorization: `Bearer ${localStorage.getItem("phrolova.phone.token")}` } })).json())).key;
    check(
        pushed.length === 1 &&
            pushed[0].url === "/push/phone-1" &&
            pushed[0].headers["content-encoding"] === "aes128gcm" &&
            String(pushed[0].headers["authorization"]).endsWith(`, k=${macKey}`) &&
            pushedMsg?.kind === "reminder" &&
            pushedMsg.title === "弗洛洛 · 提醒" &&
            pushedMsg.body === "该给妈妈打电话了。",
        `away from the Mac with the page in the background, a reminder is pushed to the phone, encrypted for it (${pushed.length}: ${JSON.stringify(pushedMsg)})`
    );
    const jwt = JSON.parse(Buffer.from(String(pushed[0]?.headers["authorization"] ?? "").split("t=")[1]?.split(".")[1] ?? "", "base64url").toString() || "{}");
    check(jwt.aud === new URL(pushEndpoint).origin && jwt.sub === `https://127.0.0.1:${port}`, `signed for the push service, as the page's own address (${JSON.stringify(jwt)})`);
    await hooks("h.life.notice(a)", { kind: "share", text: "今天看到一首很安静的曲子。", link: "https://example.org/a", level: "say", turnId: 9999 });
    await hooks("h.life.notice(a)", { kind: "bedtime", text: "弗洛洛提议你 0:30 睡。点这里确认，才算数。", level: "notify", action: "rights" });
    for (let i = 0; i < 30 && pushed.length < 2; i++) await sleep(100);
    await sleep(500);
    const shareMsg = pushed[1] ? readPush(pushed[1].body, secret.d, secret.auth) : null;
    check(
        pushed.length === 2 && shareMsg?.kind === "share" && shareMsg.body === "今天看到一首很安静的曲子。\nexample.org",
        `a link she shares is pushed with its site; a bedtime to confirm on the Mac is not (${pushed.length}: ${JSON.stringify(shareMsg)})`
    );
    // the phone shows it: the service worker puts it on the lock screen (headless Chromium may not show
    // notifications at all, so what the worker asks to show is recorded instead)
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker", { timeout: 10_000 }));
    await worker.evaluate((data) => {
        self.__shown = [];
        self.registration.showNotification = async (title, options) => void self.__shown.push({ title, ...options });
        try {
            self.dispatchEvent(new PushEvent("push", { data }));
        } catch {
            // waitUntil on a made-up event may throw; the notification is asked for all the same
        }
    }, JSON.stringify({ kind: "reminder", title: "弗洛洛 · 提醒", body: "该给妈妈打电话了。", tag: "reminder-1" }));
    let shown = [];
    for (let i = 0; i < 30 && !shown.length; i++) {
        await sleep(100);
        shown = await worker.evaluate(() => self.__shown.map((n) => ({ title: n.title, body: n.body, tag: n.tag, icon: n.icon })));
    }
    check(
        shown.length === 1 && shown[0].title === "弗洛洛 · 提醒" && shown[0].body === "该给妈妈打电话了。" && shown[0].tag === "reminder-1" && /icon-192\.png$/.test(shown[0].icon ?? ""),
        `the phone shows a pushed message as a notification, with her picture (${JSON.stringify(shown)})`
    );
    // back in front: no more notifications; bedtime's 「再给我 15 分钟」 is on the page
    await phone.evaluate(() =>
        fetch("/api/presence", {
            method: "POST",
            headers: { Authorization: `Bearer ${localStorage.getItem("phrolova.phone.token")}`, "Content-Type": "application/json" },
            body: JSON.stringify({ visible: true })
        })
    );
    await hooks("h.life.notice(a)", { kind: "bedtime", text: "已经十二点半了，去睡吧。", level: "dim", action: "snooze" });
    await phone.waitForFunction(() => [...document.querySelectorAll("#log .event.notice")].some((e) => e.textContent.includes("十二点半") && e.querySelector("button")), null, { timeout: 5000 });
    await sleep(800);
    check(pushed.length === 2, `with the page in front again, bedtime shows there and is not pushed (${pushed.length})`);
    check(
        !(await phone.evaluate(() => [...document.querySelectorAll("#log .event.notice")].some((e) => e.textContent.includes("点这里确认")))),
        "a bedtime she suggested, to confirm on the Mac, isn't shown on the phone"
    );
    await phone.waitForSelector("#toast", { state: "hidden", timeout: 6000 });
    await shot(phone, "notice");
    await phone.locator("#log .event.notice button").last().click();
    await phone.waitForFunction(() => /再给你 15 分钟|不能再推迟/.test(document.getElementById("toast").textContent), null, { timeout: 5000 });
    check(true, `「再给我 15 分钟」 on the phone asks the Mac (${await phone.locator("#toast").textContent()})`);
    await hooks("h.phone.setAway(null)");
    pushServer.close();

    // ---- a picture from the phone: shrunk on the phone, she answers there ----
    check(await phone.locator("#att-btn").isVisible(), "the phone's chat has a picture button");
    const phonePng = Buffer.from(
        await phone.evaluate(async () => {
            const c = document.createElement("canvas");
            c.width = 2400;
            c.height = 1600;
            const ctx = c.getContext("2d");
            ctx.fillStyle = "#2a7fbf";
            ctx.fillRect(0, 0, 2400, 1600);
            ctx.fillStyle = "#f4e3b5";
            ctx.fillRect(0, 1100, 2400, 500);
            return c.toDataURL("image/png").split(",")[1];
        }),
        "base64"
    );
    await phone.locator("#att-file").setInputFiles({ name: "海边.png", mimeType: "image/png", buffer: phonePng });
    await phone.waitForSelector("#attach:not([hidden])", { timeout: 5000 });
    check((await phone.locator("#att-name").textContent()) === "海边.png", "a chosen picture waits above the input");
    await shot(phone, "attach");
    await hooks("h.chat.script(a)", ["〔微笑〕海边……风应该很大吧。"]);
    await phone.locator("#text").fill("今天去了海边");
    await phone.locator("#send-btn").click();
    await phone.waitForFunction(() => [...document.querySelectorAll(".msg.her .text")].some((t) => t.textContent === "海边……风应该很大吧。"), null, { timeout: 20_000 });
    await phone.waitForFunction(() => [...document.querySelectorAll(".msg.user .pic img")].some((i) => i.naturalWidth > 0), null, { timeout: 5000 }).catch(() => null);
    check(await phone.evaluate(() => [...document.querySelectorAll(".msg.user .pic img")].some((i) => i.naturalWidth > 0)), "she answers on the phone, and the picture shows in your message");
    await shot(phone, "picture");
    // (the turn with the picture in it: a memory fold may come after it, with only the picture's name)
    const allReqs = await hooks("return h.chat.requests()");
    const picTurn = allReqs
        .map((r) => r.messages.at(-1))
        .filter((m) => m?.image && String(m.content).includes("「海边.png」"))
        .at(-1);
    check(
        picTurn?.image?.mediaType === "image/jpeg" && picTurn.content.includes("对方发来一张图片「海边.png」") && picTurn.content.trim().endsWith("今天去了海边") && picTurn.content.includes("用手机发给你的"),
        `the picture goes to her with what was written, from the phone (${picTurn ? String(picTurn.content).slice(-40).replace(/\n/g, " / ") : `none; last: ${allReqs.at(-1)?.model}`})`
    );
    check(Buffer.from(picTurn?.image?.data ?? "", "base64").length < 600_000, `the phone shrank it before sending (${Math.round(((picTurn?.image?.data ?? "").length * 3) / 4 / 1024)} KB)`);
    const picLog = readdirSync(logDir).map((f) => readFileSync(join(logDir, f), "utf8")).join("");
    check(/"text":"今天去了海边","source":"phone","picture":"海边.png"/.test(picLog), "the chat log has the picture's name with the message, from the phone");

    // ---- a video from the phone: sent to the Mac, she watches it there, and the copy goes when she is done ----
    const phoneClip = Buffer.from(
        await phone.evaluate(async () => {
            const canvas = document.createElement("canvas");
            canvas.width = 320;
            canvas.height = 180;
            const ctx = canvas.getContext("2d");
            const rec = new MediaRecorder(canvas.captureStream(15), { mimeType: "video/webm;codecs=vp8" });
            const chunks = [];
            rec.ondataavailable = (e) => chunks.push(e.data);
            const t0 = performance.now();
            const draw = setInterval(() => {
                ctx.fillStyle = performance.now() - t0 < 1500 ? "#3a3" : "#a33";
                ctx.fillRect(0, 0, 320, 180);
            }, 50);
            rec.start(250);
            await new Promise((r) => setTimeout(r, 3000));
            await new Promise((r) => {
                rec.onstop = r;
                rec.stop();
            });
            clearInterval(draw);
            const bytes = new Uint8Array(await new Blob(chunks, { type: "video/webm" }).arrayBuffer());
            let bin = "";
            for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
            return btoa(bin);
        }),
        "base64"
    );
    await run.pet.evaluate((script) => window.companion.life.testOuting(script), { json: [{ note: "绿色的画面变成红色。", moment: "" }, { summary: "绿的变红的，三秒。" }] });
    await hooks("h.chat.script(a)", ["〔思考〕……绿的变红的。你在哪拍的？"]);
    await phone.locator("#att-file").setInputFiles({ name: "散步.webm", mimeType: "video/webm", buffer: phoneClip });
    await phone.waitForSelector("#attach:not([hidden])", { timeout: 5000 });
    check((await phone.locator("#att-note").textContent()).includes("传到 Mac"), `a chosen video says it goes to the Mac (${await phone.locator("#att-note").textContent()})`);
    await phone.locator("#send-btn").click();
    await phone.waitForFunction(() => document.getElementById("toast")?.textContent?.includes("她开始看「散步.webm」了"), null, { timeout: 40_000 });
    check(true, "sent, it goes to the Mac and she starts watching it");
    const inbox = join(userData, "phone-videos");
    check(existsSync(inbox) && readdirSync(inbox).length === 1, "while she watches, it waits in her folder on the Mac");
    let fileState = null;
    for (let i = 0; i < 300; i++) {
        fileState = await run.pet.evaluate(() => window.companion.sense.status().then((s) => s.file));
        if (fileState && !["starting", "watching", "writing"].includes(fileState.state)) break;
        await sleep(100);
    }
    check(fileState?.state === "done" && fileState.name === "散步.webm", `she watches it to the end (${JSON.stringify(fileState)})`);
    check(readdirSync(inbox).length === 0, "then the copy on the Mac is gone");
    await phone.waitForFunction(() => [...document.querySelectorAll(".msg.her .text")].some((t) => t.textContent.includes("你在哪拍的")), null, { timeout: 20_000 });
    check(true, "and what she thought shows on the phone");

    // ---- her voice on the phone ----
    let vs = await hooks("return h.voiceStatus()");
    for (let i = 0; i < 360 && (vs?.state !== "ready" || vs?.stt !== "ready") && vs?.state !== "error"; i++) {
        await sleep(500);
        vs = await hooks("return h.voiceStatus()");
    }
    check(vs?.state === "ready" && vs?.stt === "ready", `her voice and listening are ready on the Mac (${vs?.state}/${vs?.stt})`);
    await phone.waitForSelector("#read-aloud:not([hidden])", { timeout: 10_000 });
    await phone.waitForSelector("#mic:not([hidden])", { timeout: 10_000 });
    check(true, "the phone shows the read-aloud and microphone buttons once they work");
    // the ▶ 听 buttons appear under messages already shown, once her voice works
    await phone.waitForSelector(".msg.her .speak", { state: "visible", timeout: 15_000 });
    const tts = phone.waitForResponse((r) => r.url().includes("/api/voice/tts/stream"), { timeout: 15_000 });
    await phone.locator(".msg.her .speak").last().click();
    const ttsRes = await tts;
    const ttsBody = await ttsRes.text();
    check(ttsRes.status() === 200 && ttsBody.includes('"type":"audio"'), `▶ 听 plays her line through the phone service (${ttsRes.status()})`);

    await phone.locator("#read-aloud").click();
    check((await phone.locator("#read-aloud").getAttribute("aria-pressed")) === "true", "自动念 switches on");
    await hooks("h.chat.script(a)", ["〔微笑〕这句会念出来。"]);
    const autoTts = phone.waitForRequest((r) => r.url().includes("/api/voice/tts/stream") && (r.postData() ?? "").includes("这句会念出来"), { timeout: 20_000 });
    await phone.locator("#text").fill("念给我听");
    await phone.locator("#send-btn").click();
    check(!!(await autoTts.catch(() => null)), "with 自动念 on, her reply to the phone is read out by itself");
    await phone.locator("#read-aloud").click();

    check((await phone.evaluate(() => navigator.audioSession.type)) === "playback", "once she has spoken, the phone plays her like a video (audio session playback)");

    // ---- a voice message: tap, talk (the fake microphone plays a recording), tap again ----
    await hooks("h.chat.script(a)", ["〔平静〕好，我等你。"]);
    await phone.waitForFunction(() => document.getElementById("presence").textContent === "在线", null, { timeout: 20_000 });
    await phone.locator("#mic").click();
    await phone.waitForFunction(() => document.getElementById("text").placeholder.startsWith("在听"), null, { timeout: 15_000 });
    const listening = await phone.locator("#text").getAttribute("placeholder");
    check(listening.includes("再点一下"), `a tap (not a hold) waits for the next tap, even when the microphone opens after it (${listening})`);
    await shot(phone, "listening");
    await sleep(1200);
    await phone.locator("#mic").click();
    await phone.waitForFunction(() => [...document.querySelectorAll(".msg.user .text")].some((t) => t.textContent === "我在路上了。"), null, { timeout: 20_000 });
    check(true, "a voice message is heard on the Mac and sent from the phone");
    await phone.waitForFunction(() => [...document.querySelectorAll(".msg.her .text")].some((t) => t.textContent === "好，我等你。"), null, { timeout: 20_000 });
    check(true, "and she answers it");
    check((await phone.evaluate(() => navigator.audioSession.type)) === "playback", "the voice message switched the audio session for the microphone and back");
    await shot(phone, "chat");
    await phone.emulateMedia({ colorScheme: "dark" });
    await shot(phone, "chat-dark");
    await phone.emulateMedia({ colorScheme: "light" });

    // ---- a video call: the Mac draws her in a window nobody sees and streams it; the phone shows it and talks ----
    await phone.waitForSelector("#call-btn:not([hidden])", { timeout: 10_000 });
    check(true, "the chat's header has a video call button (the Mac has a model to draw)");
    const phoneStatus = await phone.evaluate(async () => (await fetch("/api/status", { headers: { Authorization: `Bearer ${localStorage.getItem("phrolova.phone.token")}` } })).json());
    check(phoneStatus.callHome === "书房", `the phone knows which room of her home a call shows behind her (${phoneStatus.callHome})`);
    // the top-left corner of the picture the Mac sends (her head is in the middle): the room's warm picture, or the
    // night's blue-violet gradient
    const macCorner = () =>
        run.app.evaluate(async ({ BrowserWindow }) => {
            const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === "视频通话 · 弗洛洛");
            return w
                ? await w.webContents.executeJavaScript(
                      `(() => { const o = window.__phrolovaCall?.out; if (!o) return null; const d = o.getContext("2d").getImageData(4, 4, 24, 24).data; let r = 0, g = 0, b = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; } const n = d.length / 4; return [r / n, g / n, b / n].map(Math.round); })()`
                  )
                : null;
        });
    const warm = (c) => !!c && c[0] > c[2] + 4;
    const cool = (c) => !!c && c[2] > c[0] + 4;
    const petBefore = await hooks("return h.state()");
    await hooks("h.chat.script(a)", ["〔微笑〕嗯，看得到你那边很安静。〔平静〕我在。"]);
    await phone.locator("#call-btn").click();
    await phone.waitForSelector("#call:not([hidden])", { timeout: 5000 });
    check((await phone.locator("#call-status").textContent()).length > 0, `tapping it opens the call screen (${await phone.locator("#call-status").textContent()})`);
    const callStats = () => phone.evaluate(() => JSON.parse(JSON.stringify(window.__phoneCall.stats)));
    let cs = await callStats();
    for (let i = 0; i < 240 && cs.drawn < 3; i++) {
        await sleep(500);
        cs = await callStats();
    }
    check(cs.drawn >= 3, `her picture arrives and is drawn on the phone (${cs.codec}, ${cs.video} pictures in, ${cs.drawn} drawn)`);
    check(cs.offered.includes(cs.codec), `the Mac picked a format this phone can show (${cs.codec} of ${cs.offered.join(", ")})`);
    const homeCorner = await macCorner();
    check(
        warm(homeCorner) && (await phone.evaluate(() => window.__phoneCall.bg)) === "home",
        `she calls from her home: the room's picture is behind her, blurred (corner rgb ${homeCorner}; the phone has ${await phone.evaluate(() => window.__phoneCall.bg)})`
    );
    // the picture is the phone's screen shape at its own sharpness (390×844 points, 2 pixels a point), drawn 1:1
    const canvasSize = await phone.evaluate(() => `${document.getElementById("call-video").width}×${document.getElementById("call-video").height}`);
    check(cs.size === "768×1680" && canvasSize === cs.size, `the picture is as sharp as the phone's screen, and its shape (${cs.size}, canvas ${canvasSize})`);
    check(await hooks("return h.phone.inCall()"), "the Mac says a call is on");
    const petDuring = await hooks("return h.state()");
    check(petBefore.visible && !petDuring.visible, `the pet steps away during the call (visible ${petBefore.visible} → ${petDuring.visible})`);
    // the background alone is a soft gradient (its brightness spans under about 60 of 255); with her in front of it,
    // somewhere on a 6×10 grid over the picture it is much brighter or darker than elsewhere. A close-up can fill the
    // whole width with her, so this does not look for background at the edges.
    // (The first pictures can come before she is all there: look again until she is, for a while.)
    const brightnessSpread = () =>
        phone.evaluate(() => {
            const c = document.getElementById("call-video");
            const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
            let lo = 255;
            let hi = 0;
            for (let row = 0; row < 10; row++) {
                for (let col = 0; col < 6; col++) {
                    const x = Math.round(((col + 0.5) * c.width) / 6);
                    const y = Math.round(((row + 0.5) * c.height) / 10);
                    const i = (y * c.width + x) * 4;
                    const lum = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
                    lo = Math.min(lo, lum);
                    hi = Math.max(hi, lum);
                }
            }
            return Math.round(hi - lo);
        });
    const firstLook = await brightnessSpread();
    let drawnPicture = firstLook;
    const lookedFrom = Date.now();
    while (drawnPicture < 90 && Date.now() - lookedFrom < 30_000) {
        await sleep(500);
        drawnPicture = await brightnessSpread();
    }
    check(
        drawnPicture >= 90,
        `the picture is her in front of a background, not a blank screen (brightness spreads ${drawnPicture} of 255 over the picture; ${firstLook} at first, ${((Date.now() - lookedFrom) / 1000).toFixed(1)} s)`
    );
    await phone.waitForSelector("#call.live", { timeout: 5000 });
    check((await phone.evaluate(() => navigator.audioSession.type)) === "play-and-record", "during the call the audio session lets the microphone open (play-and-record)");
    // the fake microphone repeats a recording: what it says once she is there is heard and sent as the call
    await phone.waitForFunction(() => window.__phoneCall.stats.sent.length > 0, null, { timeout: 30_000 });
    await phone.locator("#call-mute").click(); // no more of the recording
    check((await phone.locator("#call-mute").getAttribute("aria-pressed")) === "true", "静音 mutes the microphone");
    check((await callStats()).sent[0] === "我在路上了。", "what you say in the call is heard on the Mac and sent");
    await phone.waitForFunction(() => window.__phoneCall.stats.captions.includes("嗯，看得到你那边很安静。"), null, { timeout: 30_000 });
    await phone.waitForFunction(() => window.__phoneCall.stats.audio > 2, null, { timeout: 30_000 });
    cs = await callStats();
    check(true, `she answers with her voice and captions on the phone (${cs.audio} pieces of sound, captions ${JSON.stringify(cs.captions)})`);
    await phone.waitForFunction(() => document.getElementById("cap-her").textContent.length > 0, null, { timeout: 15_000 });
    await shot(phone, "call");
    const callAsked = JSON.stringify((await hooks("return h.chat.requests()")).at(-1));
    check(callAsked.includes("视频通话"), "she is told she is on a video call");
    // 近 / 中 / 远: the camera on the Mac moves back
    const cameraZ = () =>
        run.app.evaluate(async ({ BrowserWindow }) => {
            const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === "视频通话 · 弗洛洛");
            return w ? await w.webContents.executeJavaScript("window.__phrolovaCall?.stage?.camera.position.z ?? null") : null;
        });
    const nearZ = await cameraZ();
    check((await phone.locator("#call-near .label").textContent()) === "近", "she starts close, like a video call (近)");
    await phone.locator("#call-near").click();
    let midZ = nearZ;
    for (let i = 0; i < 20 && midZ === nearZ; i++) {
        await sleep(250);
        midZ = await cameraZ();
    }
    check(
        (await phone.locator("#call-near .label").textContent()) === "中" && typeof nearZ === "number" && Math.abs(midZ) > Math.abs(nearZ) * 1.2,
        `远近 moves the camera back on the Mac (z ${nearZ?.toFixed?.(1)} → ${midZ?.toFixed?.(1)})`
    );
    await sleep(1500);
    await shot(phone, "call-middle");
    await phone.locator("#call-near").click();
    await phone.locator("#call-near").click();
    check((await phone.evaluate(() => localStorage.getItem("phrolova.phone.callDistance"))) === "0", "and round again to 近, kept for the next call");
    await phone.locator("#call-bg").click();
    const bgToast = await phone.locator("#call-toast").textContent();
    let nightCorner = await macCorner();
    for (let i = 0; i < 20 && !cool(nightCorner); i++) {
        await sleep(250);
        nightCorner = await macCorner();
    }
    check(cool(nightCorner) && bgToast === "背景：夜色", `背景 switches from her home to the night (${bgToast}; corner rgb ${nightCorner})`);
    await sleep(1000);
    await shot(phone, "call-background");
    // round through the others and back to her home
    for (let i = 0; i < 4; i++) await phone.locator("#call-bg").click();
    const homeToast = await phone.locator("#call-toast").textContent();
    let backCorner = await macCorner();
    for (let i = 0; i < 20 && !warm(backCorner); i++) {
        await sleep(250);
        backCorner = await macCorner();
    }
    check(
        warm(backCorner) && homeToast === "背景：她的家（书房）" && (await phone.evaluate(() => localStorage.getItem("phrolova.phone.callBg"))) === "home",
        `and round again to her home, named by its room, kept for the next call (${homeToast}; corner rgb ${backCorner})`
    );
    await phone.locator("#call-cc").click();
    check(await phone.locator("#call").evaluate((el) => el.classList.contains("no-captions")), "字幕 turns the captions off");
    await phone.locator("#call-cc").click();
    // she finishes saying it before the call ends, so it is logged
    await sleep(4000);
    await phone.locator("#call-end").click();
    await phone.waitForSelector("#call", { state: "hidden", timeout: 5000 });
    let stillIn = true;
    for (let i = 0; i < 20 && stillIn; i++) {
        await sleep(250);
        stillIn = await hooks("return h.phone.inCall()");
    }
    const petAfter = await hooks("return h.state()");
    check((await phone.evaluate(() => navigator.audioSession.type)) === "playback", "after hanging up the phone plays her like a video again");
    check(!stillIn && petAfter.visible, `hanging up ends the call on the Mac and the pet comes back (in call ${stillIn}, pet visible ${petAfter.visible})`);
    const callLog = readdirSync(logDir).map((f) => readFileSync(join(logDir, f), "utf8")).join("");
    check(/"text":"我在路上了。","source":"call"|"source":"call"[^\n]*"text":"我在路上了。"/.test(callLog), "the chat log has what was said in the call, marked as the call");
    await phone.waitForFunction(() => [...document.querySelectorAll(".msg.user .meta")].some((m) => m.textContent.includes("视频通话")), null, { timeout: 10_000 });
    check(true, "the phone's chat shows the call's conversation afterwards, marked 视频通话");

    // ---- the sheet: past days, cost, unpair ----
    await phone.locator("#more").click();
    await phone.waitForSelector("#sheet:not([hidden])");
    await sleep(400); // it slides up
    check((await phone.locator("#days .row").count()) >= 1 && (await phone.locator("#days .row").first().textContent()).startsWith("今天"), "the sheet lists today's conversation");
    check((await phone.locator("#device-name").textContent()) === "iPhone", "and this phone's name on the Mac");
    await shot(phone, "sheet");
    await phone.locator("#sheet-back").click({ position: { x: 10, y: 10 } });

    // ---- the switch off: she's away, the messages stay; on again: back by itself ----
    const before = await phone.locator(".msg").count();
    await hooks("return h.phone.setEnabled(false)");
    await phone.waitForFunction(() => document.getElementById("presence").textContent.includes("不在"), null, { timeout: 10_000 });
    check((await phone.locator(".msg").count()) === before, "with the switch off the phone says she is away and keeps the messages");
    await phone.reload();
    await phone.waitForSelector("#chat:not([hidden])");
    await sleep(1500);
    check((await phone.locator(".msg").count()) >= before - 1, "reopened while the Mac can't be reached: the page and the last messages still show");
    await shot(phone, "offline");
    await hooks("return h.phone.setEnabled(true)");
    await phone.waitForFunction(() => document.getElementById("presence").textContent.includes("在线"), null, { timeout: 30_000 });
    check(true, "switched on again, the phone reconnects by itself");

    // ---- the Mac window, light and dark ----
    await mac.waitForSelector("#devices .device");
    await mac.locator("#pair").click();
    await mac.waitForSelector("#pair-box:not([hidden])");
    await shot(mac, "mac", true);
    await mac.emulateMedia({ colorScheme: "dark" });
    await shot(mac, "mac-dark", true);
    await mac.emulateMedia({ colorScheme: "light" });
    await mac.locator("#pair-cancel").click();

    // ---- unpaired on the Mac: the phone goes back to pairing ----
    await mac.locator("#devices .device .btn").click();
    await phone.waitForSelector("#pair:not([hidden])", { timeout: 20_000 });
    check((await phone.locator("#pair-msg").textContent()).includes("解除"), "解除配对 on the Mac sends the phone back to the pairing screen");

    check(phoneErrors.length === 0, `no errors on the phone page${phoneErrors.length ? ": " + phoneErrors.join(" | ") : ""}`);
    check(run.errors.length === 0, `no renderer errors${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    await browser.close();
    await run.app.close();
}
