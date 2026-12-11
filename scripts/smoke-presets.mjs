// Smoke test of her pre-made lines (part of `npm run smoke`, run in the voice section: the fake voice engine is up).
//   the missing recordings are made through the voice service (POST /presets/make): lossless FLAC files in
//   userData/voice/presets, none of them in the repository
//   real clicks on her: a click on her head and on her face land in those zones; she reacts each time (a line, or a
//   face); a recorded line plays from its file: the bubble fills in as she says it and her mouth moves
//   a real press held on her without moving: 「按住你不放」, and letting go is not also a poke
//   a real drag: 「把你拎起来」
//   poked eight times in a row: she turns her back (her turn is not saved), and a poke meanwhile is ignored
//   the chat knows: the next message's context says where she was touched, what she said, and today's count
//   lines the app starts itself (sitting too long, you are back, a word to herself, your game) are said in the pet's
//   window: the bubble shows them; back after 35 minutes is a short absence's line, after 15 nothing; the game once
//   music: nothing playing, she asks whether you'd like some; your yes carries her question, she puts on her pick; you
//   skip it early (Spotify through her eyes): she minds it, and her next message knows
//   the settings window has the 「预设语音」 part: counts, the switches, how many words of her own a day and how often
//   she mumbles (saved); how close she thinks you are is not shown
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The written lines (texts only), to tell which kind of line she said */
const LINES = ["lines-step1.json", "lines-step2.json", "lines-sunset.json"].flatMap((f) => JSON.parse(readFileSync(new URL(`../src/main/presets/${f}`, import.meta.url), "utf8")).lines);

export async function presetsSmoke({ run, check, sleep, userData, configPath, shots }) {
    console.log("pre-made lines");
    const hooks = (fn, arg) => run.app.evaluate((_e, [body, a]) => new Function("h", "a", body)(globalThis.__phrolovaMain, a), [fn, arg]);
    const reactions = () => hooks("return h.presets.reactions()");
    // the log keeps the last 50, numbered: what came after a mark
    const mark = async () => (await reactions()).at(-1)?.n ?? 0;
    const since = async (m) => (await reactions()).filter((r) => r.n > m);
    const readConfig = () => JSON.parse(readFileSync(configPath, "utf8"));

    // ---- making the recordings (fake engine: tones; nothing to listen to, so only their length is checked) ----
    const before = await hooks("return h.presets.status()");
    check(before && before.lines >= 400 && before.ready === 0, `the catalog ships with the app, no recordings yet (${before?.lines} lines, ${before?.ready} recordings)`);
    const made = await hooks("return h.presets.make(a)", ["poke", "sensitive", "sensitive_again", "sensitive_third", "poke_repeat", "hold", "drag", "greet"]);
    const dir = join(userData, "voice", "presets");
    const flacs = existsSync(dir) ? readdirSync(dir).filter((f) => /^[0-9a-f]{12}\.flac$/.test(f)) : [];
    check(made > 200 && flacs.length === made, `the voice service made the recordings (${made} made, ${flacs.length} .flac files)`);
    const head = flacs.length ? readFileSync(join(dir, flacs[0])).subarray(0, 4).toString("latin1") : "";
    check(head === "fLaC", `they are lossless FLAC (${JSON.stringify(head)})`);
    const after = await hooks("return h.presets.status()");
    check(after.ready === made && after.bytes > 0, `the library counts them (${after.ready} ready, ${(after.bytes / 1e6).toFixed(1)} MB)`);

    // ---- where on her: find her head and face on screen from the live bones, then click there for real ----
    const st = await hooks("return h.state()");
    // the spot of the zone farthest from any other zone, where she is drawn (a click elsewhere goes through the
    // window): she breathes and sways, so a spot near an edge can be the next zone by the time of the click
    const findZone = (zone) =>
        run.pet.evaluate((z) => {
            const p = window.__phrolova;
            const step = 4;
            const W = Math.floor(window.innerWidth / step);
            const H = Math.floor(window.innerHeight / step);
            const inZone = [];
            for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) inZone.push(p.zoneAt(i * step, j * step) === z && p.onHer(i * step, j * step));
            let best = null;
            let bestMargin = 0;
            for (let j = 0; j < H; j++)
                for (let i = 0; i < W; i++) {
                    if (!inZone[j * W + i]) continue;
                    // how many steps out before leaving the zone (in the four directions, up to 10)
                    let m = 0;
                    while (m < 10) {
                        const k = m + 1;
                        const ok = [[i - k, j], [i + k, j], [i, j - k], [i, j + k]].every(([x, y]) => x >= 0 && y >= 0 && x < W && y < H && inZone[y * W + x]);
                        if (!ok) break;
                        m = k;
                    }
                    if (m > bestMargin) {
                        bestMargin = m;
                        best = { x: i * step, y: j * step };
                    }
                }
            return bestMargin >= 2 ? best : null;
        }, zone);
    const headAt = await findZone("head");
    const faceAt = await findZone("face");
    check(!!headAt && !!faceAt, `the bone shells find her head and her face (head ${JSON.stringify(headAt)}, face ${JSON.stringify(faceAt)})`);
    const clickAt = async (p) => {
        await hooks("h.setFakeCursor(a)", { x: st.bounds.x + p.x, y: st.bounds.y + p.y });
        await sleep(250);
        await run.pet.mouse.click(p.x, p.y);
        await sleep(700); // past the double-click wait
    };
    const last = async () => (await reactions()).at(-1);
    if (headAt) {
        await clickAt(headAt);
        const r = await last();
        check(r?.what.what.kind === "poke" && r.what.what.zone === "head", `a click on her head is a touch on her head (${JSON.stringify(r?.what.what)})`);
        check(r && (r.reaction.kind === "line" || r.reaction.kind === "silent"), `she reacts (${r?.reaction.kind}${r?.reaction.text ? ": " + r.reaction.text : ""})`);
    }
    await sleep(10_500); // a new run of pokes
    if (faceAt) {
        await clickAt(faceAt);
        const r = await last();
        check(r?.what.what.zone === "face", `a click on her face is a poke on her cheek (${JSON.stringify(r?.what.what)})`);
    }

    // ---- a recorded line plays from its file (shaken: that row always speaks) ----
    await sleep(1500);
    const played = await run.pet.evaluate(async () => {
        const p = window.__phrolova;
        const bubbleEl = document.getElementById("bubble");
        const r = await p.presetVoice.react({ kind: "drag", zone: "shake" });
        const seen = new Set();
        let mouthMax = 0;
        let spoke = false;
        const t0 = performance.now();
        while (performance.now() - t0 < 8000) {
            await new Promise((res) => setTimeout(res, 30));
            if (bubbleEl.classList.contains("show")) seen.add(bubbleEl.textContent);
            mouthMax = Math.max(mouthMax, ...Object.values(p.mouth.weights));
            if (p.voice.speaking) spoke = true;
            if (spoke && !p.voice.speaking) break;
        }
        return { r, seen: [...seen], mouthMax, spoke };
    });
    const text = played.r?.text ?? "";
    check(played.r?.kind === "line" && !!played.r.audio, `being shaken gets a recorded line (${text})`);
    check(played.spoke && played.seen.includes(text) && played.seen.some((s) => s.length > 0 && s.length < text.length), `it plays from the recording, the bubble filling in (${played.seen.join(" / ")})`);
    check(played.mouthMax > 0.1, `her lips move with the recording (max ${played.mouthMax.toFixed(2)})`);

    // ---- holding her down, carrying her: real mouse ----
    // her head: not a place she minds being touched, so a run of pokes there stays a run of pokes
    const body = headAt ?? { x: Math.round(st.bounds.width / 2), y: Math.round(st.bounds.height * 0.2) };
    await sleep(10_500);
    await hooks("h.setFakeCursor(a)", { x: st.bounds.x + body.x, y: st.bounds.y + body.y });
    await sleep(250);
    const n0 = await mark();
    await run.pet.mouse.move(body.x, body.y);
    await run.pet.mouse.down();
    await sleep(1700);
    await run.pet.mouse.up();
    await sleep(800);
    const pressed = await since(n0);
    check(pressed.length === 1 && pressed[0].what.what.kind === "press", `held down without moving: 「按住你不放」, and no poke on letting go (${pressed.map((r) => r.what.what.kind).join(", ")})`);
    await sleep(2500); // the fall a click starts
    const st2 = await hooks("return h.state()");
    const local = { x: body.x, y: body.y };
    await hooks("h.setFakeCursor(a)", { x: st2.bounds.x + local.x, y: st2.bounds.y + local.y });
    await sleep(250);
    const n1 = await mark();
    await run.pet.mouse.move(local.x, local.y);
    await run.pet.mouse.down();
    for (let i = 1; i <= 8; i++) {
        await hooks("h.setFakeCursor(a)", { x: st2.bounds.x + local.x + 4 * i, y: st2.bounds.y + local.y - 20 * i });
        await run.pet.mouse.move(local.x + i, local.y - 3 * i);
        await sleep(40);
    }
    await sleep(300);
    await run.pet.mouse.up();
    await sleep(3000);
    const carried = (await since(n1)).map((r) => r.what.what);
    check(carried.some((w) => w.kind === "drag" && w.zone === "lift"), `carried: 「把你拎起来」 (${carried.map((w) => w.zone ?? w.kind).join(", ")})`);

    // ---- eight pokes in a row: she turns her back for a while, her turn isn't saved, pokes meanwhile are ignored ----
    await sleep(10_500);
    const runAsked = (await hooks("return h.chat.requests()")).length;
    const st3 = await hooks("return h.state()");
    const savedTurn = readConfig().rotation ?? 0;
    const spot = body;
    await hooks("h.setFakeCursor(a)", { x: st3.bounds.x + spot.x, y: st3.bounds.y + spot.y });
    await sleep(250);
    const n2 = await mark();
    // a quick run, but each click well past the double-click wait (rendering in software can hold events back)
    await run.pet.mouse.move(spot.x, spot.y);
    await sleep(300);
    for (let i = 0; i < 8; i++) {
        await run.pet.mouse.click(spot.x, spot.y);
        await sleep(900);
    }
    await sleep(400);
    const run8 = await since(n2);
    const inputOpen = await run.pet.evaluate(() => window.__phrolova.chatUi.input.isOpen());
    const eighth = run8.at(-1)?.reaction;
    check(run8.length === 8 && !!eighth?.turnAwayMs, `the 8th poke in a row: she turns away for ${Math.round((eighth?.turnAwayMs ?? 0) / 1000)} s (${run8.map((r) => `${r.what.what.zone ?? r.what.what.kind}:${r.reaction.kind}`).join(" ")}${run8.length < 8 && inputOpen ? "; two clicks were taken for a double-click" : ""})`);
    const away = await run.pet.evaluate(() => window.__phrolova.turnedAway());
    check(away, "she has her back to you");
    // Poked in code, straight to the main process: the flat test model's back is not drawn, so a real click there
    // would go through the window; and the pet itself keeps clicks to itself while she is talking (the word of her
    // own after the 8th poke may have started by now), so through the pet nothing might reach the main process
    const ignored = await run.pet.evaluate(() => window.companion.presets.react({ place: "pet", what: { kind: "poke", zone: "head" } }));
    check(ignored?.kind === "ignored" && (await last())?.reaction.kind === "ignored", `a poke while she has her back turned is ignored (${ignored?.kind})`);
    await sleep(2000);
    check((readConfig().rotation ?? 0) === savedTurn, `turning away is not saved as her turn (${readConfig().rotation ?? 0}°)`);

    // ---- the chat knows (her word after the 8th poke, if she added one, is a message too) ----
    const asked0 = runAsked;
    await run.pet.waitForFunction(() => !window.__phrolova.chatUi.talking() && !window.__phrolova.voice.speaking, null, { timeout: 30_000 }).catch(() => undefined);
    const asked = (await hooks("return h.chat.requests()")).length;
    await run.pet.evaluate(() => window.companion.chat.send("刚才怎么了", "pet"));
    let reqs = [];
    for (let i = 0; i < 40 && reqs.length <= asked; i++) {
        await sleep(250);
        reqs = await hooks("return h.chat.requests()");
    }
    // her answer is over before the next part (it would take a reply scripted for something else)
    await sleep(500);
    await run.pet.waitForFunction(() => !window.__phrolova.chatUi.talking() && !window.__phrolova.voice.speaking, null, { timeout: 30_000 }).catch(() => undefined);
    const sent = reqs.slice(asked0).map((r) => JSON.stringify(r.messages?.at(-1)?.content ?? ""));
    const ctx = sent.join("\n");
    check(ctx.includes("对方刚才用鼠标碰了你") && sent.at(-1).includes("今天对方用鼠标"), "the next message tells her where she was touched, what she said and today's count");
    check(ctx.includes("摸你的头") && ctx.includes("戳你的脸"), "…by the part of her (her head, her face)");
    check(ctx.includes("连着戳了你 8 下"), "after the 8th poke she was asked whether to add a word of her own");

    // ---- lines the app starts itself, said in the pet's window ----
    const quiet = () => run.pet.waitForFunction(() => !window.__phrolova.chatUi.talking() && !window.__phrolova.voice.speaking, null, { timeout: 30_000 }).catch(() => undefined);
    const bubbleSays = (text) =>
        run.pet.waitForFunction((t) => (document.getElementById("bubble")?.textContent ?? "").includes(t), text, { timeout: 15_000 }).then(
            () => true,
            () => false
        );
    await quiet();
    let m0 = await mark();
    const sit = await hooks("return h.presets.say(a)", { kind: "sit" });
    const sitR = (await since(m0)).at(-1);
    check(typeof sit === "string" && sitR?.what.place === "pet" && sitR.what.what.kind === "sit", `sitting too long, her live voice not there: one of her lines for it (${sit})`);
    check(!!sit && (await bubbleSays(sit)), "…said in her window: the bubble shows it");
    await quiet();
    await sleep(500);
    m0 = await mark();
    const back = await hooks("return h.presets.back(a)", 35 * 60_000);
    const backR = (await since(m0)).at(-1);
    const shortBack = new Set(LINES.filter((l) => l.cat === "back" && l.zone === "short").map((l) => l.text));
    // (between 4:00 and 4:35 her day turned over meanwhile: then it is a greeting)
    check(
        (backR?.what.what.kind === "back" && (backR.reaction.kind === "silent" || shortBack.has(back))) || backR?.what.what.kind === "greet",
        `back after 35 minutes: a line for a short absence, or just a look (${backR?.what.what.kind} ${backR?.reaction.kind} ${back ?? ""})`
    );
    check((await hooks("return h.presets.back(a)", 15 * 60_000)) === null, "back after 15 minutes: nothing");
    await quiet();
    await sleep(500);
    m0 = await mark();
    const mumbled = await hooks("return h.presets.mumble()");
    const mumbleR = (await since(m0)).at(-1);
    check(typeof mumbled === "string" && mumbleR?.what.what.kind === "mumble" && LINES.some((l) => l.cat === "mumble" && l.text === mumbled), `a word to herself (${mumbled})`);
    await quiet();
    await sleep(500);
    const game = await hooks("return h.presets.say(a)", { kind: "game" });
    const gameAgain = await hooks("return h.presets.say(a)", { kind: "game" });
    check(typeof game === "string" && LINES.some((l) => l.cat === "game" && l.text === game) && gameAgain === null, `you open her game: a word about it, once (${game}; again: ${gameAgain})`);
    await quiet();

    // ---- music: she asks whether you'd like some, you say yes, she puts on her pick, you skip it ----
    await run.pet.evaluate(() => window.companion.life.setSettings({ actions: { music: true, ownMusic: "ask" } }));
    await run.pet.evaluate(() => window.companion.life.testHands({ spotify: { running: true, playing: false, volume: 50, track: null } }));
    await sleep(500);
    m0 = await mark();
    const ask = await hooks("return h.presets.askMusic()");
    const askR = (await since(m0)).at(-1);
    check(
        typeof ask === "string" && askR?.what.what.kind === "music" && LINES.some((l) => l.cat === "music" && l.zone === "ask" && l.text === ask),
        `nothing playing, she may play music after asking: she asks whether you'd like some (${ask})`
    );
    check(!!ask && (await bubbleSays(ask)), "…in her bubble");
    await quiet();
    const askedAt = (await hooks("return h.chat.requests()")).length;
    await hooks(`h.chat.script(["〔微笑·放歌=spotify:track:herpick00001〕这首。"])`);
    await run.pet.evaluate(() => window.companion.chat.send("好啊", "pet"));
    let herPick = null;
    for (let i = 0; i < 60 && !herPick?.calls?.includes("play spotify:track:herpick00001"); i++) {
        await sleep(250);
        herPick = await run.pet.evaluate(() => window.companion.life.testHands());
    }
    const yes = (await hooks("return h.chat.requests()")).slice(askedAt).map((r) => JSON.stringify(r.messages?.at(-1)?.content ?? "")).join("\n");
    check(!!ask && yes.includes(ask) && yes.includes("你在问对方要不要听歌"), "your yes comes with what she asked, so she knows to play something");
    check(!!herPick?.calls?.includes("play spotify:track:herpick00001"), "she puts on her pick");
    await quiet();
    // Spotify as her eyes see it (its layer on): her song plays, then you skip to another with most of it left
    await run.pet.evaluate(() => window.companion.sense.setSettings({ app: true, spotify: true }));
    const spotifyAt = (id, pos, front) => ({
        front: { name: front, bundleId: `com.example.${front}`, pid: front.length },
        running: ["com.spotify.client"],
        spotify: { ok: true, value: { title: id.endsWith("1") ? "她挑的歌" : "别的歌", artist: "", album: "", durationSec: 200, positionSec: pos, playing: true, id } }
    });
    m0 = await mark();
    await run.pet.evaluate((st) => window.companion.sense.testSet(st), spotifyAt("spotify:track:herpick00001", 5, "Notes"));
    await sleep(1500);
    await run.pet.evaluate((st) => window.companion.sense.testSet(st), spotifyAt("spotify:track:another00002", 1, "Finder"));
    let skipped = null;
    for (let i = 0; i < 20 && !skipped; i++) {
        skipped = (await since(m0)).find((r) => r.what.what.kind === "music") ?? null;
        if (!skipped) await sleep(250);
    }
    const skipLine = skipped?.reaction.kind === "line" ? skipped.reaction.text : null;
    check(
        skipped?.what.what.event === "skipped" && (skipped.reaction.kind !== "line" || LINES.some((l) => l.cat === "music" && l.zone === "skipped" && l.text === skipLine)),
        `you skip her pick early on: she minds it (${skipped?.what.what.event} ${skipLine ?? skipped?.reaction.kind})`
    );
    await quiet();
    const toldAt = (await hooks("return h.chat.requests()")).length;
    await run.pet.evaluate(() => window.companion.chat.send("嗯", "pet"));
    let told = [];
    for (let i = 0; i < 40 && told.length <= toldAt; i++) {
        await sleep(250);
        told = await hooks("return h.chat.requests()");
    }
    check(JSON.stringify(told.at(-1)?.messages?.at(-1)?.content ?? "").includes("对方把你放的《她挑的歌》切掉了"), "…and her next message knows you skipped it");
    await quiet();
    await run.pet.evaluate(() => window.companion.sense.setSettings({ app: false, spotify: false }));
    await run.pet.evaluate(() => window.companion.sense.testSet({ spotify: { ok: true, value: null }, running: [] }));

    // ---- the settings window ----
    // (found among the app's windows: a new window's address can still be blank when it is first announced, and
    // one already open is only brought to the front)
    await run.pet.evaluate(() => window.companion.chat.openWindow("settings"));
    let settingsPage = null;
    for (let i = 0; i < 60 && !settingsPage; i++) {
        settingsPage = run.app.windows().find((w) => w.url().includes("#settings")) ?? null;
        if (!settingsPage) await sleep(250);
    }
    if (!settingsPage) {
        check(false, "the settings window opens");
        return;
    }
    await settingsPage.waitForFunction(() => /\d+ 句台词/.test(document.getElementById("presets-count")?.textContent ?? ""), null, { timeout: 10_000 }).catch(() => undefined);
    const shown = await settingsPage.evaluate(() => ({
        count: document.getElementById("presets-count").textContent,
        stage: !!document.getElementById("presets-stage"),
        perDay: document.getElementById("presets-per-day").value,
        mumble: document.getElementById("presets-mumble").value,
        groups: document.getElementById("presets-groups").rows.length,
        on: document.getElementById("presets-on").checked,
        making: document.getElementById("presets-making").textContent
    }));
    check(shown.count.includes(`${LINES.length} 句台词`) && shown.groups >= 13 && shown.on, `「预设语音」 shows the library, every batch (${shown.count}; ${shown.groups} groups; ${shown.making})`);
    check(!shown.stage && shown.perDay === "3" && shown.mumble === "some", `…a word of her own at most 3 times a day, she mumbles now and then; how close you are is not shown (${shown.perDay}, ${shown.mumble})`);
    if (shots) {
        // the section with its title and footnote, the window made tall enough to hold it
        const size = await run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("#settings"))?.getContentSize());
        await run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("#settings"))?.setContentSize(400, 900));
        await sleep(400);
        // the window's header stays on top: the section title goes just under it, the header in the picture too
        const box = await settingsPage.evaluate(() => {
            const group = document.getElementById("presets-group");
            const title = group.previousElementSibling;
            const header = [...document.querySelectorAll("header")].find((h) => h.getBoundingClientRect().height > 0);
            title.style.scrollMarginTop = `${(header?.getBoundingClientRect().height ?? 0) + 6}px`;
            title.scrollIntoView({ block: "start" });
            const b = group.nextElementSibling.getBoundingClientRect();
            return { x: 0, y: 0, width: document.documentElement.clientWidth, height: Math.min(window.innerHeight, b.bottom + 10) };
        });
        await sleep(200);
        await settingsPage.screenshot({ path: join(shots, "presets-settings.png"), clip: box });
        if (size) await run.app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("#settings"))?.setContentSize(s[0], s[1]), size);
    }
    await settingsPage.locator("#presets-per-day").fill("5");
    await settingsPage.locator("#presets-per-day").dispatchEvent("change");
    await sleep(400);
    check(readConfig().presets?.followUpsPerDay === 5, `how many a day is saved (${readConfig().presets?.followUpsPerDay})`);
    await settingsPage.locator("label:has(#presets-follow)").click();
    await settingsPage.selectOption("#presets-generate", "manual");
    await settingsPage.selectOption("#presets-mumble", "often");
    await sleep(500);
    const saved = readConfig().presets;
    check(
        saved?.followUps === false && saved?.generate === "manual" && saved?.mumble === "often" && (await settingsPage.locator("#presets-per-day").isDisabled()),
        `the switches are saved (${JSON.stringify(saved)})`
    );
    // closed the way its close button does it, then waited on until the window is really gone: closing only the page
    // leaves the window behind for a moment, and the next status broadcast would land on a dead page
    const settingsGone = () =>
        run.app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows().every((w) => !w.isDestroyed() && !w.webContents.isDestroyed() && !w.webContents.getURL().includes("#settings"))
        );
    await run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.webContents.isDestroyed() && w.webContents.getURL().includes("#settings"))?.close());
    let gone = false;
    for (let i = 0; i < 40 && !(gone = await settingsGone()); i++) await sleep(250);
    check(gone, "the settings window closes");
}
