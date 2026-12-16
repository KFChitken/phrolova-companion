// Smoke test of her own platform (「她的台子」, part of `npm run smoke`, after smoke-ledge-top.mjs): the model of the
// sitting tests, pretend windows (the watcher's fake list), a pretend pointer.
//   not out until you take it out from the menu (「她的台子」: 不用 / 玻璃台 / 法杖 / 叫她上来; the wand: smoke-wand.mjs)
//   taken out: a window of its own, always on top, never taking the keyboard; over her, a little under the middle of
//   the screen; as wide as the widest way she sits needs; it heads the window list under its own number, other apps'
//   windows told apart; drawn (a slab of glass)
//   she floats up onto it by herself, softly, and sits down on its edge; she knows that it is her own (told with a
//   message of yours, and in her little book)
//   every way she sits, on its edge and all of her on top, fits on it
//   another window over all of the screen, or right over it: she stays where she is
//   dragged (as its page tells, and with the pointer on its page for real): she goes with it as she sits, it stays where
//   she fits on the screen, its place and hers are saved; carried about with her on it, a word about the ride; flung,
//   she holds on to its edge: words that are not about a window
//   right-clicked: its menu
//   hidden: it fades out with her and lets the mouse be; shown, it fades in and she is back on it
//   down by herself for a dance at the bottom of the screen: back up to it afterwards
//   put down somewhere else by you: she stays there, until you put her back on it or call her up
//   put away: she comes down where she is, on her feet, with a word that is not about a window
//   out again and the app started again: back where it was, and she goes up to it; her window is the first one
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { askedSince } from "./smoke-requests.mjs";

const EDGE = ["side", "lean", "front", "knee"];
const TOP = ["kneel", "duck", "squat", "profile"];
// shared/ledge.ts LEDGE_SPECS: the window's top each way of sitting needs to each side of her middle (her scale units)
const HALF = { side: 3, lean: 3, front: 3, knee: 3, kneel: 3.7, duck: 4.7, squat: 3.9, profile: 8 };
// her lines that speak of a window (「窗口」, 「这扇窗」): never said on her own platform
const WINDOW_LINES = new Set(
    ["lines-perch.json", "lines-step1.json"].flatMap((f) => JSON.parse(readFileSync(new URL(`../src/main/presets/${f}`, import.meta.url), "utf8")).lines.filter((l) => l.window).map((l) => l.id))
);
const PLATFORM = "她的台子";
// (the test machine's real pointer rests in the middle of the screen: a window of hers moved over it gets its moves,
// which tell her page the pointer is off her. So while the pretend pointer is used on her, her window is kept off it:
// the platform at the right, she put down under it)

export async function platformSmoke({ launch, check, sleep, near, configPath, work, idleDir, userData, makeTestModel, makeIdleMotions, shots }) {
    console.log("Her own platform");
    makeIdleMotions(idleDir);
    const model = join(work, "platform-model", "台子.pmx");
    mkdirSync(join(work, "platform-model"), { recursive: true });
    makeTestModel(model, { legs: true, face: true, toes: true, ikParents: true });
    writeFileSync(configPath, JSON.stringify({ models: [{ name: "台子", path: model }], currentModel: model, renderStyle: "mmd", rotation: 10, onWindow: "edge" }, null, 2));
    const readConfig = () => {
        for (let attempt = 1; ; attempt++) {
            try {
                return JSON.parse(readFileSync(configPath, "utf8"));
            } catch (e) {
                // the app writes it in place: a read can catch it half-written
                if (!(e instanceof SyntaxError) || attempt >= 20) throw e;
                Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
            }
        }
    };
    /** The main process's log (it has what her page said too); earlier tests wrote to the same file */
    const logText = () => {
        try {
            return readFileSync(join(userData, "logs", "main.log"), "utf8");
        } catch {
            return "";
        }
    };
    const logStart = logText().length;

    let run = await launch({ PHROLOVA_FAKE_CHAT: "1" });
    const h = (fn, arg) => run.app.evaluate((_e, [body, a]) => new Function("h", "a", body)(globalThis.__phrolovaMain, a), [fn, arg]);
    const p = (fn, arg) => run.pet.evaluate(([body, a]) => new Function("p", "a", body)(window.__phrolova, a), [fn, arg]);
    const state = () => h("return h.state()");
    const plat = () => h("return h.platform.state()");
    const mind = () => h("return h.ledge.state()");
    const page = () => p("return p.ledge.debug.state()");
    const perchKind = () => h("return h.walk.perch()");
    const waitFor = async (test, ms = 8000, every = 100) => {
        for (let t = 0; t < ms; t += every) {
            if (await test()) return true;
            await sleep(every);
        }
        return !!(await test());
    };
    /** Said in the log since this test began, or since `from` (a length of the log taken earlier) */
    const logged = (text, from = logStart) => logText().slice(from).includes(text);
    const waitLogged = (text, from = logStart) => waitFor(() => logged(text, from), 3000, 100);
    const seated = async () => (await mind()).state === "seated" && (await page()).phase === "seated";
    const standing = async () => (await mind()).state === "off" && (await page()).phase === "off" && !(await page()).offPending;
    const setWindows = (list) => h("h.setFakeWindows(a)", list);
    const cursorTo = (at) => h("h.setFakeCursor(a)", at);
    /** On it: what she stands on is the platform, her feet on its top */
    const onIt = async () => {
        const [pl, st] = [await plat(), await state()];
        return !!pl?.slab && pl.onIt && !pl.lifting && st.perch?.kind === "window" && st.perch.id === -1 && near(feetY(st), pl.slab.y, 2);
    };
    /** Her pre-made lines (and the moments she might have said one) after the `n`th: what happened, and what she said */
    const lastReaction = async () => (await h("return h.presets.reactions()")).at(-1)?.n ?? 0;
    const reactionsSince = async (n) => (await h("return h.presets.reactions()")).filter((r) => r.n > n);
    const perchLines = async (n) =>
        (await reactionsSince(n)).filter((r) => r.what.what.kind === "perch").map((r) => ({ zone: r.what.what.zone, kind: r.reaction.kind, id: r.reaction.id ?? "", own: r.what.what.own === true }));
    /** A message of yours: what she is sent with it (where she is, what she did since her last reply). Her answer is over when this returns */
    const ask = async (text) => {
        const asked = (await h("return h.chat.requests()")).length;
        await h(`h.chat.script(["〔平静〕嗯。"])`);
        await run.pet.evaluate((t) => window.companion.chat.send(t, "pet"), text);
        const heard = JSON.stringify((await askedSince(h, asked)).at(-1)?.messages?.at(-1)?.content ?? "");
        await sleep(500);
        await run.pet.waitForFunction(() => !window.__phrolova.chatUi.talking() && !window.__phrolova.voice.speaking, null, { timeout: 30_000 }).catch(() => undefined);
        return heard;
    };
    /** …of that, what she did since her last reply (what is left of today follows it in a few words) */
    const sinceReply = (heard) => (heard.split("你上次回话以后自己做过的事")[1] ?? "").split("今天早些时候你还")[0];
    /** Her feet (the line she stands or sits on) on the screen, as the main process has them */
    const feetY = (s) => s.bounds.y + s.footOffset;
    const middle = (s) => s.bounds.x + s.bounds.width / 2;
    /** The platform's own window, as Electron has it */
    const platWin = () =>
        run.app.evaluate(({ BrowserWindow }, title) => {
            const w = BrowserWindow.getAllWindows().find((b) => !b.isDestroyed() && b.getTitle() === title);
            return w ? { bounds: w.getBounds(), visible: w.isVisible(), top: w.isAlwaysOnTop(), focusable: w.isFocusable(), everywhere: w.isVisibleOnAllWorkspaces() } : null;
        }, PLATFORM);
    /** Its page, for the pointer and its errors */
    const platPage = async () => {
        for (const pg of run.app.windows()) if ((await pg.title().catch(() => "")) === PLATFORM) return pg;
        return null;
    };
    /** How much of each row of its window is drawn (alpha over 20), top to bottom, at its own scale */
    const platRows = () =>
        run.app.evaluate(async ({ BrowserWindow }, title) => {
            const win = BrowserWindow.getAllWindows().find((b) => !b.isDestroyed() && b.getTitle() === title);
            if (!win) return null;
            const image = await win.webContents.capturePage();
            const { width, height } = image.getSize();
            const bitmap = image.toBitmap(); // BGRA
            const rows = [];
            for (let y = 0; y < height; y++) {
                let n = 0;
                for (let x = 0; x < width; x++) if (bitmap[(y * width + x) * 4 + 3] > 20) n++;
                rows.push(n / width);
            }
            return { rows, k: height / win.getBounds().height };
        }, PLATFORM);
    const share = (rows, from, to) => {
        const part = rows.slice(Math.max(0, from), Math.max(from + 1, to));
        return part.reduce((a, b) => a + b, 0) / Math.max(1, part.length);
    };
    /** Dragging it as its page tells the main process: held at `from`, the pointer through `steps` (screen px), let go */
    const dragPlatform = async (from, steps, pause = 40) => {
        await cursorTo(from);
        await h("h.platform.drag('start')");
        for (const at of steps) {
            await cursorTo(at);
            await h("h.platform.drag('move')");
            if (pause) await sleep(pause);
        }
        await h("h.platform.drag('end')");
    };
    /** A spot on her body above the line she sits or stands on (her window's px), found from her middle outward */
    const spotOnHer = async () => {
        const st = await state();
        return p(`for (let y = a.line - 40; y > 40; y -= 6) for (let dx = 0; dx < 160; dx += 4) for (const x of [a.mid + dx, a.mid - dx]) if (p.onHer(x, y)) return { x, y }; return null`, {
            line: Math.round(st.footOffset),
            mid: Math.round(st.bounds.width / 2)
        });
    };
    /**
     * Picked up by the pointer on her body and carried by (dx, dy) in ten steps, then let go. (At once: held still a
     * moment while she sits, she would be let go again as the drag looks stuck while her window settles)
     */
    const carryHer = async (dx, dy) => {
        const body = await spotOnHer();
        const from = (await state()).bounds;
        await cursorTo({ x: from.x + body.x, y: from.y + body.y });
        await sleep(300);
        await run.pet.mouse.move(body.x + 2, body.y);
        await run.pet.mouse.move(body.x, body.y);
        await sleep(100);
        const seen = { ignoring: (await state()).ignoringMouse, onHer: await p("return p.onHer(a.x, a.y)", body), under: await run.pet.evaluate((b) => { const e = document.elementFromPoint(b.x, b.y); return e ? `${e.tagName.toLowerCase()}#${e.id}.${[...e.classList].join(".")}` : null; }, body) };
        await run.pet.mouse.down();
        // (her page tells the main process between two of its frames: the pointer moves on only once it is known there)
        const took = await waitFor(async () => (await state()).dragging, 3000, 20);
        if (!took) console.log(`        (not taken hold of: ${JSON.stringify({ body, from, ...seen, line: await p("return p.ledge.clickLine()"), phase: (await page()).phase })})`);
        for (let i = 1; i <= 10; i++) {
            await cursorTo({ x: from.x + body.x + (dx * i) / 10, y: from.y + body.y + (dy * i) / 10 });
            await run.pet.mouse.move(body.x + i, body.y - i);
            await sleep(40);
        }
        // (held still a moment: let go without a throw)
        await sleep(500);
        const held = await state();
        await run.pet.mouse.up();
        return { body, from, held, took };
    };

    try {
        await waitFor(async () => (await perchKind()) === "ground", 10_000);
        await h("h.walk.set(a)", { stroll: "off", stepAside: false });
        await h("h.walk.setEnv(a)", { idleSec: 30, quiet: false, hour: 15, fullScreen: false });
        await h("h.idle.set(a)", { look: "never", big: "manual", pace: "calm" });
        // (her page measures how far she reaches 2 and 6 s after her model is in: what she needs on it is known after that)
        await waitFor(async () => (await p("return performance.now()")) > 9000, 15_000, 200);
        let st = await state();
        const area = st.workArea;
        const ground = area.y + area.height;
        const stood = st.bounds;
        const standFeet = st.footOffset;
        let md = await mind();
        const info = md.info;
        const k = st.metrics.worldPerPx;
        // her size: the half-width she needs on an edge is 3 of her units
        const s = info.half / 3;
        const legsPx = info.legs / k;
        check(info.ok && info.top === true, `she can sit on a window's edge and on top of it (${JSON.stringify(info)})`);

        // ---- not out until you take it out ----
        let pl = await plat();
        let lists = await h("return h.platform.windows()");
        check(pl && pl.look === null && pl.bounds === null && !(lists.latest ?? []).some((x) => x.id === -1) && !(await platWin()), "no platform until you take it out: no window of it, nothing of it in the window list");
        let menu = await h("return h.platform.menu()");
        check(
            JSON.stringify(menu.map((m) => m.label)) === JSON.stringify(["不用", "玻璃台", "法杖", "叫她上来"]) &&
                menu.map((m) => m.checked).join() === "true,false,false,false" &&
                menu.find((m) => m.label === "叫她上来")?.enabled === false,
            `the menu 「${PLATFORM}」: ${menu.map((m) => (m.checked ? "●" : "○") + m.label + (m.enabled ? "" : "（灰）")).join(" ")}`
        );
        check((await h("return h.walk.tray()")).includes(PLATFORM), "…in the menu bar's menu too");
        // (her little book is shared with the tests before this one: only what she does from now on is looked at)
        await ask("你好");

        // ---- taken out ----
        const herMid = middle(st);
        check(await h("return h.platform.menuClick(a)", "玻璃台"), "「玻璃台」 picked in the menu");
        await waitFor(async () => (await plat())?.loaded === true, 10_000);
        // (its size follows her: measured, and as wide as the widest way she sits needs)
        const wantWidth = Math.round(Math.max(stood.width * 1.1, (2 * info.half * HALF.profile * 1.08) / 3 / k));
        await waitFor(async () => near((await plat()).size.width, wantWidth, 2), 6000, 200);
        pl = await plat();
        const wi = await platWin();
        check(pl.look === "glass" && pl.shown && pl.home && wi && wi.visible && wi.top && !wi.focusable, `it comes out in a window of its own, 「${PLATFORM}」: shown, always on top, never taking the keyboard (${JSON.stringify(wi)})`);
        check(near(pl.size.width, wantWidth, 2) && pl.size.width > 2 * (info.half * HALF.profile) / 3 / k, `as wide as the widest way she sits needs, and a little more (${pl.size.width} px; her standing window ${stood.width} px)`);
        const half = pl.size.width / 2;
        const wantX = Math.min(Math.max(herMid, area.x + half), area.x + area.width - half);
        const wantY = Math.min(Math.max(Math.round(area.y + 0.55 * area.height), area.y + standFeet + 6), ground - Math.max(legsPx + 6, pl.size.front + 6));
        check(near(pl.at.x, wantX, 1) && near(pl.at.y, wantY, 1), `over her, a little under the middle of the screen (its top's middle at ${pl.at.x},${pl.at.y}; her middle ${Math.round(herMid)})`);
        check(
            wi.bounds.x === pl.slab.x && wi.bounds.y === pl.slab.y - pl.size.top && wi.bounds.width === pl.slab.width && wi.bounds.height === pl.size.top + pl.size.front + 6,
            `its window: the line she stands on ${pl.size.top} px down it, its front under that, a shadow (${JSON.stringify(wi.bounds)})`
        );
        let cfg = readConfig().platform;
        check(cfg && cfg.look === "glass" && cfg.at.x === pl.at.x && cfg.at.y === pl.at.y && cfg.width === pl.size.width && cfg.home === true, `saved (${JSON.stringify(cfg)})`);
        lists = await h("return h.platform.windows()");
        check(
            JSON.stringify(lists.latest[0]) === JSON.stringify({ id: -1, ...pl.slab }) && !(lists.others ?? []).some((x) => x.id === -1),
            `it heads the window list, in front of every other window, under its own number; other apps' windows told apart (${JSON.stringify(lists.latest[0])})`
        );
        menu = await h("return h.platform.menu()");
        check(menu.find((m) => m.checked)?.label === "玻璃台", "the menu has it");
        await sleep(600);
        let rows = await platRows();
        const frontShare = share(rows.rows, Math.round(pl.size.top * rows.k) + 1, Math.round((pl.size.top + pl.size.front) * rows.k) - 1);
        const topShare = share(rows.rows, 1, Math.round(pl.size.top * rows.k) - 1);
        check(frontShare > 0.9 && topShare > 0.5, `drawn: a slab of glass, its front and its top (${(frontShare * 100).toFixed(0)} % / ${(topShare * 100).toFixed(0)} % of the rows)`);
        const stand = await platPage();
        check(!!stand, "its page is there");
        if (stand) run.watch(stand, "platform");
        if (shots && stand) await stand.screenshot({ path: join(shots, "platform-glass.png") });

        // ---- she floats up onto it by herself ----
        const path = [];
        const t0 = Date.now();
        while (Date.now() - t0 < 10_000) {
            const [a, b] = [await plat(), await state()];
            path.push({ t: Date.now() - t0, feet: feetY(b), x: middle(b), lifting: a.lifting, onIt: a.onIt });
            if (a.onIt && !a.lifting && path.some((x) => x.lifting)) break;
            await sleep(30);
        }
        await sleep(300);
        st = await state();
        pl = await plat();
        const rise = path.filter((x) => x.lifting);
        check(rise.length > 3 && (await onIt()) && (await standing()), `she floats up onto it by herself soon after it comes out (from ${Math.round(path[0].feet)} to ${Math.round(feetY(st))}, its top at ${pl.slab.y}; ${rise[0]?.t ?? "-"} ms after)`);
        const highest = Math.min(...path.map((x) => x.feet));
        check(highest >= pl.slab.y - 10 - 3 && highest < pl.slab.y && rise.every((x, i) => i === 0 || x.feet <= rise[i - 1].feet + 2 || x.feet <= pl.slab.y), `softly: a little over its top and down onto it (${Math.round(pl.slab.y - highest)} px over it at the most)`);
        check(middle(st) >= pl.slab.x + pl.slab.width / 4 - 1 && middle(st) <= pl.slab.x + (3 * pl.slab.width) / 4 + 1, `…onto the middle of it (her middle ${Math.round(middle(st))}, it ${pl.slab.x}–${pl.slab.x + pl.slab.width})`);
        check((await waitLogged("自己回到台子上")) && logged("floating up onto her platform"), "the log says so");

        // ---- she sits down on its edge, and knows it is hers ----
        await h("h.ledge.setAuto(true)");
        check(await waitFor(seated, 10_000, 50), "left alone on it she sits down");
        st = await state();
        md = await mind();
        check(EDGE.includes(md.pose) && near(feetY(st), pl.slab.y, 2) && st.perch.id === -1, `…on its edge (${md.pose}), the line she sits on its top (${feetY(st).toFixed(1)} vs ${pl.slab.y})`);
        const told = await h("return h.ledge.context()");
        check(told.length === 1 && told[0].includes("你自己的小玻璃台") && told[0].includes("边上") && !told[0].includes("一个窗口"), `she is told that she sits on her own little glass stand (${told[0]})`);
        let heard = await ask("你在哪儿");
        const book = sinceReply(heard);
        check(heard.includes("你自己的小玻璃台"), "…with the message you send her");
        check(
            book.includes("对方在屏幕上给你放了一个小玻璃台") && book.includes("回到了自己的小玻璃台上") && book.includes("坐到了自己的小玻璃台边上") && !book.includes("坐到了一个窗口"),
            `her little book has that you put it out for her, that she went up onto it and sat down on its edge (${book.slice(0, 300)})`
        );

        // ---- every way she sits fits on it ----
        await h("h.ledge.setAuto(false)");
        const fits = [];
        for (const [mode, poses] of [
            ["top", TOP],
            ["edge", EDGE]
        ]) {
            if (!(await standing())) await h("return h.ledge.stand()");
            await waitFor(standing, 6000, 50);
            await h("h.ledge.set(a)", mode);
            for (const pose of poses) {
                if (!(await standing())) await h("return h.ledge.stand()");
                await waitFor(standing, 6000, 50);
                const asked = await h("return h.ledge.sit(a)", pose);
                const sat = asked && (await waitFor(async () => (await seated()) && (await page()).pose === pose, 8000, 50));
                st = await state();
                fits.push({ pose, ok: sat && st.perch?.id === -1 && near(feetY(st), pl.slab.y, 2), x: Math.round(middle(st) - pl.slab.x) });
            }
        }
        check(fits.every((f) => f.ok), `every way she sits fits on it, on its edge and all of her on top (${fits.map((f) => `${f.pose}${f.ok ? "✓" : "✗"}@${f.x}`).join(" ")})`);
        await h("h.ledge.setAuto(true)");
        if (shots) await run.pet.screenshot({ path: join(shots, "platform-seated.png") });

        // ---- other windows: none of them comes over her seat ----
        let before = (await state()).bounds;
        const cover = [
            { id: 81, x: area.x, y: area.y, width: area.width, height: area.height },
            { id: 82, x: pl.slab.x - 40, y: pl.slab.y - 200, width: pl.slab.width + 80, height: 400 }
        ];
        await setWindows(cover);
        await sleep(1500);
        st = await state();
        lists = await h("return h.platform.windows()");
        check(
            (await seated()) && st.perch?.id === -1 && JSON.stringify(st.bounds) === JSON.stringify(before) && lists.latest[0].id === -1 && JSON.stringify((lists.others ?? []).map((x) => x.id)) === "[81,82]",
            "another app's window over all of the screen, and one right over it: she stays where she is, seated"
        );
        await setWindows([]);
        await sleep(300);

        // ---- dragged (as its page tells the main process): she goes with it, as she sits ----
        let pl0 = await plat();
        before = (await state()).bounds;
        // (down and to the left: where it came out it may be as high, and as far right, as it can go)
        let grip = { x: pl0.slab.x + 30, y: pl0.slab.y + 4 };
        await dragPlatform(grip, Array.from({ length: 10 }, (_, i) => ({ x: grip.x - 12 * (i + 1), y: grip.y + 6 * (i + 1) })));
        await sleep(400);
        pl = await plat();
        st = await state();
        check(pl.at.x === pl0.at.x - 120 && pl.at.y === pl0.at.y + 60 && !pl.dragging, `dragged 120 px across and 60 down, it goes with the pointer (${pl0.at.x},${pl0.at.y} → ${pl.at.x},${pl.at.y})`);
        const pb = st.perch?.bounds ?? {};
        check(
            st.bounds.x === before.x - 120 && st.bounds.y === before.y + 60 && (await seated()) && st.perch?.id === -1 && pb.x === pl.slab.x && pb.y === pl.slab.y && pb.width === pl.slab.width,
            `she goes with it, still sitting on it (${before.x},${before.y} → ${st.bounds.x},${st.bounds.y}; seated ${await seated()}, on ${JSON.stringify(st.perch)})`
        );
        cfg = readConfig();
        // (her spot is where her body is in her window, as walking has it: her window is wider while she sits)
        const spotX = st.bounds.x + (st.bounds.width - Math.min(st.bounds.width, stood.width)) / 2;
        check(cfg.platform.at.x === pl.at.x && cfg.platform.at.y === pl.at.y && cfg.walkSpot && near(cfg.walkSpot.x, spotX, 1) && near(cfg.walkSpot.y, st.bounds.y, 1), `its place is saved, and her spot with it (${JSON.stringify(cfg.platform.at)}, her spot ${JSON.stringify(cfg.walkSpot)})`);
        check(await waitLogged("挪到了"), "the log says where it went");
        // where she fits on the screen: dragged far up, her head stays on the screen; far down, her legs stay over the Dock; far left, all of it on the screen
        pl0 = await plat();
        grip = { x: pl0.slab.x + 30, y: pl0.slab.y + 4 };
        await dragPlatform(grip, [{ x: grip.x, y: grip.y - 3000 }], 0);
        await sleep(300);
        st = await state();
        pl = await plat();
        const upTop = { y: pl.at.y, herTop: st.bounds.y };
        pl0 = pl;
        grip = { x: pl0.slab.x + 30, y: pl0.slab.y + 4 };
        await dragPlatform(grip, [{ x: grip.x - 3000, y: grip.y + 3000 }], 0);
        await sleep(300);
        st = await state();
        pl = await plat();
        check(near(upTop.y, area.y + standFeet + 6, 1) && upTop.herTop >= area.y, `dragged far up: it stops where she still has room over it (its top at ${upTop.y}, her window's top ${upTop.herTop}, the screen's ${area.y})`);
        check(near(pl.slab.x, area.x, 1), `dragged far to the left: it stops at the screen's edge (its left end at ${pl.slab.x})`);
        check(near(pl.at.y, ground - Math.max(legsPx + 6, pl.size.front + 6), 1), `dragged far down: it stops where her legs still hang over the bottom of the screen (its top at ${pl.at.y}, the bottom ${ground}, her legs ${Math.round(legsPx)} px)`);
        check(await seated(), "…and she sits on it all the while");
        // over to the right, where it stays (see the note at the top)
        const rightX = area.x + area.width - Math.round(area.width / 4);
        pl0 = pl;
        grip = { x: pl0.slab.x + 30, y: pl0.slab.y + 4 };
        await dragPlatform(grip, [{ x: grip.x + rightX - pl0.at.x, y: grip.y + wantY - pl0.at.y }], 0);
        await sleep(1500);
        check((await plat()).at.x === rightX, `dragged over to the right (${(await plat()).at.x})`);

        // ---- carried about with her on it: a word about the ride; flung: she holds on to its edge ----
        check(await waitFor(seated, 8000, 50), "she is still sitting on it");
        // (after those jumps the move she felt dies down over a second or so, and the next drag is a new one only then)
        await sleep(2500);
        await h("h.ledge.talk(true)");
        let said = await lastReaction();
        pl0 = await plat();
        grip = { x: pl0.slab.x + 30, y: pl0.slab.y + 4 };
        await dragPlatform(grip, Array.from({ length: 16 }, (_, i) => ({ x: grip.x - 25 * (i < 8 ? i + 1 : 15 - i), y: grip.y })), 90);
        await waitFor(async () => (await perchLines(said)).length > 0, 3000, 100);
        let lines = await perchLines(said);
        check(lines.length === 1 && lines[0].zone === "ride" && lines[0].kind === "line" && lines[0].own && !WINDOW_LINES.has(lines[0].id), `carried about on it: a word about the ride, not one about a window (${JSON.stringify(lines)})`);
        // (that line is said before the next thing happens)
        await sleep(3000);
        said = await lastReaction();
        const logMark = logText().length;
        pl0 = await plat();
        grip = { x: pl0.slab.x + 30, y: pl0.slab.y + 4 };
        const far = pl0.at.x - area.x > area.x + area.width - pl0.at.x ? -1 : 1;
        await dragPlatform(grip, [{ x: grip.x + far * 380, y: grip.y }, { x: grip.x, y: grip.y }], 60);
        await waitFor(async () => (await perchLines(said)).some((l) => l.zone === "fling"), 3000, 100);
        lines = await perchLines(said);
        const fling = lines.find((l) => l.zone === "fling");
        check(fling && fling.kind === "line" && fling.own && !WINDOW_LINES.has(fling.id) && logged("窗口被猛地甩了一下", logMark), `flung, she holds on to it, with a cry that is not about a window (${JSON.stringify(lines)})`);
        await h("h.ledge.talk(false)");
        await sleep(2500);

        // ---- the pointer on its page, for real: pressed and dragged, right-clicked ----
        if (stand) {
            pl0 = await plat();
            before = (await state()).bounds;
            const local = { x: Math.round(pl0.slab.width * 0.12), y: pl0.size.top + Math.round(pl0.size.front / 2) };
            const scr = { x: pl0.bounds.x + local.x, y: pl0.bounds.y + local.y };
            await cursorTo(scr);
            await stand.mouse.move(local.x, local.y);
            await stand.mouse.down();
            const held = await waitFor(async () => (await plat()).dragging, 3000, 20);
            for (let i = 1; i <= 8; i++) {
                await cursorTo({ x: scr.x + 5 * i, y: scr.y + 5 * i });
                await stand.mouse.move(local.x + (i % 2), local.y);
                await sleep(40);
            }
            await stand.mouse.up();
            await waitFor(async () => !(await plat()).dragging, 3000, 20);
            await sleep(300);
            pl = await plat();
            st = await state();
            check(held && pl.at.x === pl0.at.x + 40 && pl.at.y === pl0.at.y + 40 && st.bounds.x === before.x + 40 && st.bounds.y === before.y + 40, `pressed on it and dragged with the pointer: it goes with the pointer, and she with it (${pl0.at.x},${pl0.at.y} → ${pl.at.x},${pl.at.y})`);
            check(readConfig().platform.at.x === pl.at.x, "…and its place is saved when it is let go");
            // right-clicked: its menu (the menu is not opened for real here: it would hold the test machine's pointer)
            await run.app.evaluate(({ Menu }) => {
                globalThis.__realPopup = Menu.prototype.popup;
                globalThis.__popups = [];
                Menu.prototype.popup = function () {
                    globalThis.__popups.push(this.items.map((i) => i.label).filter(Boolean));
                };
            });
            await stand.mouse.click(local.x, local.y, { button: "right" });
            await sleep(500);
            const popped = await run.app.evaluate(({ Menu }) => {
                Menu.prototype.popup = globalThis.__realPopup;
                return globalThis.__popups;
            });
            check(popped.length === 1 && JSON.stringify(popped[0]) === JSON.stringify(["不用", "玻璃台", "法杖", "叫她上来"]) && !(await plat()).dragging && (await plat()).at.x === pl.at.x, `right-clicked: its menu (${JSON.stringify(popped)}), and it does not move`);
        }

        // ---- hidden: it fades out with her; shown, it fades in and she is back on it ----
        await waitFor(seated, 8000, 50);
        await h("h.hide()");
        await waitFor(async () => (await state()).hidden && !(await state()).visible, 5000);
        await sleep(700);
        pl = await plat();
        rows = await platRows();
        await h("h.platform.drag('start')");
        const hiddenDrag = (await plat()).dragging;
        check(!pl.shown && rows && Math.max(...rows.rows) < 0.01 && !hiddenDrag && (await h("return h.platform.menu()")).find((m) => m.label === "叫她上来")?.enabled === false, `hidden, it fades out with her and can't be taken hold of (${rows ? Math.round(Math.max(...rows.rows) * 100) : "-"} % of a row drawn)`);
        check(!!(await platWin()), "…its window stays where it is (never taken off the screen)");
        await h("h.show()");
        await waitFor(async () => (await state()).visible, 5000);
        check(await waitFor(async () => (await plat()).shown && (await onIt()), 8000, 100), "shown again: it fades in with her, and she is on it");
        check(await waitFor(seated, 12_000, 50), "…and sits down again");

        // ---- down by herself for a dance at the bottom of the screen: back up to it afterwards ----
        await h("h.platform.upAfter(a)", 3000);
        await h("h.idle.ask(a)", "big:跳舞/走来走去.vmd");
        const dancing = await waitFor(async () => String(await p("return p.idle.debug.playing()")).includes("走来走去"), 12_000, 50);
        await waitFor(async () => near(feetY(await state()), ground, 2), 2000, 50);
        check(dancing && (await perchKind()) === "ground" && near(feetY(await state()), ground, 2), "asked to dance while she sits on it: she hops down to the bottom of the screen, then dances");
        await sleep(1500);
        await p("p.idle.interrupt()");
        const danceMark = logText().length;
        check(await waitFor(onIt, 15_000, 100), "once the dance is over, after a while she floats back up onto it");
        check((await plat()).home && logged("自己回到台子上", danceMark), "(it is still her place)");

        // ---- put down somewhere else by you: she stays there ----
        // (picked up from where she sits her legs hang straight under her: let go with her feet a little over the
        // bottom of the screen, under it)
        const sitStill = async () => {
            await waitFor(seated, 8000, 50);
            await sleep(1000);
        };
        const underIt = () => Math.round(ground - 30 - (pl.slab.y + legsPx));
        await sitStill();
        let mark = logText().length;
        pl = await plat();
        let carried = await carryHer(0, underIt());
        await waitFor(async () => (await perchKind()) === "ground" && !(await state()).falling, 6000, 50);
        check(carried.took && (await perchKind()) === "ground" && !(await plat()).home && readConfig().platform.home === false && logged("你把她放到了别处", mark), "picked up off it and let go at the bottom of the screen, under it: it is not her place now");
        await sleep(4500);
        check((await perchKind()) === "ground" && !(await plat()).onIt && !(await plat()).lifting && !logged("自己回到台子上", mark), "…she stays where you put her, longer than she would wait to go back up");
        menu = await h("return h.platform.menu()");
        check(menu.find((m) => m.label === "叫她上来")?.enabled === true, "「叫她上来」 can be picked");
        // put back on it by hand: hers again
        mark = logText().length;
        said = await lastReaction();
        st = await state();
        pl = await plat();
        carried = await carryHer(Math.round(pl.at.x - middle(st)), Math.round(pl.slab.y - 30 - feetY(st)));
        check(carried.took && (await waitFor(onIt, 6000, 50)), "carried over it and let go: she lands on it");
        const put = (await reactionsSince(said)).filter((r) => r.what.what.kind === "drag" && r.what.what.zone === "on_window");
        check(
            (await plat()).home && readConfig().platform.home === true && logged("你把她放回了台子上", mark) && put.length === 1 && put[0].what.what.own === true && !WINDOW_LINES.has(put[0].reaction.id ?? ""),
            `put back on it by hand: her place again, and what she says is not about a window (${JSON.stringify(put.map((r) => [r.what.what, r.reaction.kind, r.reaction.id]))})`
        );
        // and down again; called up
        await sitStill();
        carried = await carryHer(0, underIt());
        await waitFor(async () => (await perchKind()) === "ground" && !(await state()).falling, 6000, 50);
        check(carried.took && !(await plat()).home, "put down somewhere else again");
        await sleep(1000);
        check(await h("return h.platform.menuClick(a)", "叫她上来"), "「叫她上来」 picked");
        check((await waitFor(onIt, 8000, 100)) && (await plat()).home, "she floats up onto it, and it is her place again");
        // 「回到屏幕右下角」: sent away from it by you
        await waitFor(async () => (await seated()) || (await standing()), 6000, 50);
        await sleep(1000);
        mark = logText().length;
        check(await h("return h.menuClick(a)", "回到屏幕右下角").catch(() => false), "「回到屏幕右下角」 picked");
        await waitFor(async () => (await perchKind()) === "ground" && !(await state()).falling, 6000, 50);
        check((await perchKind()) === "ground" && !(await plat()).home && logged("你把她放到了别处", mark), "sent to the corner of the screen from the menu: down from it, and not her place until you say");
        await h("h.platform.upAfter(null)");
        await h("return h.platform.menuClick(a)", "叫她上来");
        await waitFor(onIt, 8000, 100);
        await waitFor(async () => (await seated()) || (await standing()), 6000, 50);
        await sleep(1500);

        // ---- put away: she comes down where she is ----
        said = await lastReaction();
        mark = logText().length;
        const keptAt = (await plat()).at;
        check(await h("return h.platform.menuClick(a)", "不用"), "「不用」 picked");
        const down = await waitFor(async () => (await perchKind()) === "ground" && !(await state()).falling && (await standing()), 8000, 50);
        st = await state();
        lists = await h("return h.platform.windows()");
        check(down && near(feetY(st), ground, 2) && !(await platWin()) && (await plat()).look === null && !(lists.latest ?? []).some((x) => x.id === -1), `put away: its window is gone, and she comes down to the bottom of the screen, on her feet (feet ${feetY(st).toFixed(1)} vs ${ground})`);
        const gone = (await reactionsSince(said)).filter((r) => r.what.what.kind === "drag" && r.what.what.zone === "window_gone");
        check(gone.length === 1 && gone[0].what.what.own === true && !WINDOW_LINES.has(gone[0].reaction.id ?? ""), `…with a word that is not about a window (${JSON.stringify(gone.map((r) => [r.what.what, r.reaction.kind, r.reaction.id]))})`);
        cfg = readConfig().platform;
        check(cfg.look === null && cfg.at.x === keptAt.x && cfg.at.y === keptAt.y && logged("收起来了", mark), `saved as put away, where it was kept for next time (${JSON.stringify(cfg)})`);

        // ---- out again: where it was; then the app started again ----
        await h("return h.platform.menuClick(a)", "玻璃台");
        await waitFor(async () => (await plat())?.loaded === true, 10_000);
        pl = await plat();
        check(pl.at.x === keptAt.x && pl.at.y === keptAt.y, `taken out again it comes back where it was (${pl.at.x},${pl.at.y})`);
        check(await waitFor(onIt, 8000, 100), "…and she goes up onto it");
        await sleep(1000);
        check(run.errors.length === 0, `no renderer errors with her platform out${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
        check(!logged("[platform:error]"), "none on its page either");
    } finally {
        await run.app.close();
    }

    // ---- the app started again: back where it was, and she goes up to it ----
    const saved = readConfig().platform;
    run = await launch({ PHROLOVA_FAKE_CHAT: "1" });
    try {
        check((await run.pet.title()) === "弗洛洛", `the first window of the app is still hers (${await run.pet.title()})`);
        await waitFor(async () => (await plat())?.loaded === true, 10_000);
        const pl = await plat();
        check(pl.look === "glass" && pl.at.x === saved.at.x && pl.at.y === saved.at.y && pl.home && !!(await platWin()), `started again: it is out where it was (${pl.at.x},${pl.at.y})`);
        check(await waitFor(onIt, 15_000, 100), "…and she goes up onto it");
        // (put away for the tests after this one)
        await h("return h.platform.menuClick(a)", "不用");
        await waitFor(async () => !(await platWin()), 3000);
        check(run.errors.length === 0, `no renderer errors after starting again${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    } finally {
        await run.app.close();
    }
}
