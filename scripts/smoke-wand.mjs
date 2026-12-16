// Smoke test of her lycoris wand (「她的台子」→「法杖」, part of `npm run smoke`, after smoke-ground.mjs): the model of
// the sitting tests, a stand-in prop kit (scripts/make-test-kit.mjs) in a folder the app is told to look in instead of
// Downloads, Documents and the Desktop.
//   the menu: 法杖 among her platform's looks; picked, her kit is found and remembered, and her page reads the wand
//   she calls it up where she stands: her beat first, the wand grows, she hops up onto it and sits one of the four
//   ways her legs hang; her window grows over her and to her sides without her moving, her feet's line where it was;
//   the wand and its flowers are drawn, the flowers to her left in the corner of the screen (no room to her right)
//   she knows (told with a message of yours, and in her little book)
//   happy, she sits her happy way (撩发侧坐) at once; when that passes, one of the four again
//   hidden and shown: still on it
//   carried: she stays sitting on it and it comes along; let go, she stays there in the air on it
//   「让她下来」: her closing beat, it falls apart into petals, she hops down and comes down to the bottom of the screen;
//   her window as before; she does not call it up again by herself
//   「叫她上来」 where there is room to her right: its flowers on her right
//   turned round on it (as 转身 would): she and it turn together, it is kept, her turn standing is not changed; off
//   it she faces as she stood; called up again, she sits on it the way you turned her
//   her own lines on it: called up, a word of its own (and none for sitting down just after); flung on it, a cry of
//   its own; 「让她下来」, an answer of its own
//   a dance: off it first, at the bottom of the screen; she calls it up again afterwards
//   回到屏幕右下角: it is gone at once, she stands in the corner (no fling); she calls it up again
//   started again: her kit is still known and she calls it up by herself
//   随她 (ticked in the menu, its whiles made short): after a while on it she sends it away herself, and a while later
//   calls it up again; in the chat she is told she may get off it (〔收起法杖〕) and on it (〔坐法杖〕), and does
//   「不用」: off it, and it stays away
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeTestKit } from "./make-test-kit.mjs";
import { askedSince } from "./smoke-requests.mjs";

const EDGE = ["side", "lean", "front", "knee"];
const PLATFORM = "她的台子";
/** How long she is free before she calls it up again, in this test (ms; 20 s outside it) */
const UP_AFTER = 2500;

export async function wandSmoke({ launch, check, sleep, near, configPath, work, idleDir, userData, makeTestModel, makeIdleMotions }) {
    console.log("Her lycoris wand");
    makeIdleMotions(idleDir);
    const model = join(work, "wand-model", "法杖.pmx");
    mkdirSync(join(work, "wand-model"), { recursive: true });
    makeTestModel(model, { legs: true, face: true, toes: true, ikParents: true });
    const kits = join(work, "kits");
    const kit = makeTestKit(join(kits, "弗洛洛套件_by_测试_0000"));
    // (size S: her window, even with the wand's room, stays off the middle of the screen where the test machine's real
    // pointer rests, so pressing on her works: see smoke-platform.mjs)
    // (随她 off at first: she is on it whenever she can be, for the checks before 随她's own)
    writeFileSync(
        configPath,
        JSON.stringify({ models: [{ name: "法杖", path: model }], currentModel: model, renderStyle: "mmd", rotation: 10, size: "S", onWindow: "edge", onGround: "stand", platform: { whim: false } }, null, 2)
    );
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
    const env = { PHROLOVA_FAKE_CHAT: "1", PHROLOVA_KIT_SEARCH: kits };

    let run = await launch(env);
    const h = (fn, arg) => run.app.evaluate((_e, [body, a]) => new Function("h", "a", body)(globalThis.__phrolovaMain, a), [fn, arg]);
    const p = (fn, arg) => run.pet.evaluate(([body, a]) => new Function("p", "a", body)(window.__phrolova, a), [fn, arg]);
    const state = () => h("return h.state()");
    const plat = () => h("return h.platform.state()");
    const wandNow = () => h("return h.wand.state()");
    const mind = () => h("return h.ledge.state()");
    const page = () => p("return p.ledge.debug.state()");
    const perchKind = () => h("return h.walk.perch()");
    const menu = () => h("return h.platform.menu()");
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
    const cursorTo = (at) => h("h.setFakeCursor(a)", at);
    const feetY = (s) => s.bounds.y + s.footOffset;
    const middle = (s) => s.bounds.x + s.bounds.width / 2;
    /** On her wand and seated there, as the main process and her page both have it, the wand all there */
    const onIt = async () => {
        const [md, pg, kind] = [await mind(), await page(), await perchKind()];
        return kind === "wand" && md.state === "seated" && md.wand !== 0 && pg.phase === "seated" && pg.rod && pg.wand.amount > 0.99;
    };
    const standingOn = async (what) => {
        const [md, pg, st] = [await mind(), await page(), await state()];
        return md.state === "off" && pg.phase === "off" && !pg.rod && !st.falling && (await perchKind()) === what;
    };
    /** Her page from now until `done` says so, every 40 ms: what it says about her and the wand */
    const watch = async (done, ms) => {
        const seen = [];
        for (let t = 0; t < ms; t += 40) {
            const pg = await page();
            const st = await state();
            seen.push({ phase: pg.phase, calling: pg.calling, closing: pg.closing, amount: pg.wand.amount, petals: pg.wand.petals, rod: pg.rod, falling: st.falling, h: st.bounds.height });
            if (await done()) return seen;
            await sleep(40);
        }
        return seen;
    };
    /** Drawn pixels (alpha over 20) of her window in this box (her window's px, as Electron has it) */
    const drawnIn = (box) =>
        run.app.evaluate(async ({ BrowserWindow }, b) => {
            const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === "弗洛洛");
            if (!win) return -1;
            const image = await win.webContents.capturePage();
            const { width, height } = image.getSize();
            const k = width / win.getBounds().width;
            const bitmap = image.toBitmap(); // BGRA
            let n = 0;
            for (let y = Math.max(0, Math.round(b.y0 * k)); y < Math.min(height, Math.round(b.y1 * k)); y++)
                for (let x = Math.max(0, Math.round(b.x0 * k)); x < Math.min(width, Math.round(b.x1 * k)); x++) if (bitmap[(y * width + x) * 4 + 3] > 20) n++;
            return n;
        }, box);
    /** Her pre-made lines (and the moments she might have said one) after the `n`th */
    const lastReaction = async () => (await h("return h.presets.reactions()")).at(-1)?.n ?? 0;
    const perchSince = async (n) =>
        (await h("return h.presets.reactions()")).filter((r) => r.n > n && r.what.what.kind === "perch").map((r) => ({ zone: r.what.what.zone, kind: r.reaction.kind }));
    /** …which of them were lines, and whether they were her wand's own (lines-wand.json) */
    const WAND_LINES = new Set(JSON.parse(readFileSync(new URL("../src/main/presets/lines-wand.json", import.meta.url), "utf8")).lines.map((l) => l.id));
    const saidSince = async (n) =>
        (await h("return h.presets.reactions()"))
            .filter((r) => r.n > n && r.what.what.kind === "perch" && r.reaction.kind === "line")
            .map((r) => ({ zone: r.what.what.zone, id: r.reaction.id, wand: WAND_LINES.has(r.reaction.id) && r.what.what.wand === true }));
    /** Which way she faces: x of her facing direction in the scene (+ = toward the right of the screen) */
    const facingX = () => p("const m = p.stage.mesh.getWorldMatrix().m; return -m[8];");
    /** A message of yours: what she is sent with it. Her answer is over when this returns */
    const ask = async (text, reply = "〔平静〕嗯。") => {
        await waitFor(async () => !(await p("return p.chatUi.talking()")), 15_000, 200);
        const asked = (await h("return h.chat.requests()")).length;
        await h("h.chat.script(a)", [reply]);
        await run.pet.evaluate((t) => window.companion.chat.send(t, "pet"), text);
        const heard = JSON.stringify((await askedSince(h, asked)).at(-1)?.messages?.at(-1)?.content ?? "");
        await sleep(500);
        await run.pet.waitForFunction(() => !window.__phrolova.chatUi.talking() && !window.__phrolova.voice.speaking, null, { timeout: 30_000 }).catch(() => undefined);
        return heard;
    };
    const sinceReply = (heard) => (heard.split("你上次回话以后自己做过的事")[1] ?? "").split("今天早些时候你还")[0];
    /** A spot on her body above the line she sits on (her window's px), found from her middle outward */
    const spotOnHer = async () => {
        const st = await state();
        const line = Math.round(await p("return p.ledge.clickLine()"));
        return p(`for (let y = a.line - 30; y > 30; y -= 6) for (let dx = 0; dx < 120; dx += 4) for (const x of [a.mid + dx, a.mid - dx]) if (p.onHer(x, y)) return { x, y }; return null`, {
            line,
            mid: Math.round(st.bounds.width / 2)
        });
    };
    /** Picked up by the pointer on her body and carried by (dx, dy) in ten steps, held still a moment, let go */
    const carryHer = async (dx, dy) => {
        const body = await spotOnHer();
        const from = (await state()).bounds;
        if (!body) return { took: false, from, held: null };
        await cursorTo({ x: from.x + body.x, y: from.y + body.y });
        await sleep(300);
        await run.pet.mouse.move(body.x + 2, body.y);
        await run.pet.mouse.move(body.x, body.y);
        await sleep(100);
        await run.pet.mouse.down();
        // (her page tells the main process between two of its frames: the pointer moves on only once it is known there)
        const took = await waitFor(async () => (await state()).dragging, 3000, 20);
        for (let i = 1; i <= 10; i++) {
            await cursorTo({ x: from.x + body.x + (dx * i) / 10, y: from.y + body.y + (dy * i) / 10 });
            await run.pet.mouse.move(body.x + i, body.y - i);
            await sleep(40);
        }
        await sleep(500);
        const held = { st: await state(), md: await mind(), pg: await page() };
        await run.pet.mouse.up();
        return { took, from, held };
    };
    /** Which side of her its flowers should go: her right unless the screen ends there first and her left has room */
    const sideFor = (st, md) => {
        const need = md.info.rod.reach / st.metrics.worldPerPx + 24;
        const left = middle(st) - st.workArea.x;
        const right = st.workArea.x + st.workArea.width - middle(st);
        return right >= need ? 1 : left >= need || left > right ? -1 : 1;
    };
    /** The drawn pixels of its flowers' far half, where nothing of her reaches (her window's px) */
    const flowersDrawn = async (side) => {
        const st = await state();
        const md = await mind();
        const k = st.metrics.worldPerPx;
        const reach = md.info.rod.reach / k;
        const mid = st.bounds.width / 2;
        const line = await p("return p.ledge.clickLine()");
        const a = mid + side * reach * 0.72;
        const b = mid + side * reach * 0.98;
        return drawnIn({ x0: Math.min(a, b), x1: Math.max(a, b), y0: line - reach * 0.35, y1: line + reach * 0.45 });
    };

    try {
        await waitFor(async () => (await perchKind()) === "ground" && !(await state()).falling, 10_000);
        await h("h.walk.set(a)", { stroll: "off", stepAside: false });
        await h("h.walk.setEnv(a)", { idleSec: 30, quiet: false, hour: 15, fullScreen: false });
        await h("h.idle.set(a)", { look: "never", big: "manual", pace: "calm" });
        // (her page measures how far she reaches 2 and 6 s after her model is in)
        await waitFor(async () => (await p("return performance.now()")) > 9000, 15_000, 200);
        let st = await state();
        const area = st.workArea;
        const ground = area.y + area.height;
        const stood = st.bounds;
        let md = await mind();
        const rod = md.info.rod;
        const k = st.metrics.worldPerPx;
        check(md.info.ok && !!rod && rod.up > 0 && rod.half > 0 && rod.reach > 0, `her model can sit on the wand: her page worked out how (${JSON.stringify(rod)})`);

        // ---- the menu ----
        let items = await menu();
        check(
            JSON.stringify(items.map((m) => m.label)) === JSON.stringify(["不用", "玻璃台", "法杖", "叫她上来"]) && !items.find((m) => m.label === "法杖").checked,
            `the menu 「${PLATFORM}」 has 法杖: ${items.map((m) => (m.checked ? "●" : "○") + m.label + (m.enabled ? "" : "（灰）")).join(" ")}`
        );
        check((await wandNow()).kit === null && readConfig().platform?.kit == null, "her kit is not looked for before 法杖 is picked");

        // ---- picked: her kit is found, her page reads the wand, and she calls it up where she stands ----
        await h("h.platform.upAfter(a)", UP_AFTER);
        let from = logText().length;
        check(await h("return h.platform.menuClick(a)", "法杖"), "「法杖」 picked in the menu");
        const found = await waitFor(async () => (await wandNow()).loaded, 15_000, 100);
        const w0 = await wandNow();
        check(found && w0.kit === kit && readConfig().platform.look === "wand" && readConfig().platform.kit === kit && logged("找到了弗洛洛套件", from), `her kit is found in the folder looked in, remembered, and her page reads the wand from it (${JSON.stringify(w0)})`);
        check(logged("[法杖] 读好了", from), "…its mesh read from the kit's .psk");
        check(!(await plat()).bounds && !(await h("return h.platform.windows()")).latest?.some((x) => x.id === -1), "no window of its own on the desktop (it is drawn in hers)");
        const up = await watch(onIt, 20_000);
        st = await state();
        md = await mind();
        let pg = await page();
        const seatedOn = await onIt();
        check(seatedOn && md.wand !== 0 && (await wandNow()).on, `she calls it up and sits on it (${pg.phase}, ${pg.pose}, wand ${pg.wand.amount.toFixed(2)})`);
        const firstCall = up.findIndex((x) => x.calling !== null);
        const grows = up.findIndex((x) => x.amount > 0.05);
        const hops = up.findIndex((x, i) => i > grows && x.calling === null && x.phase === "sitting");
        check(firstCall >= 0 && grows > firstCall && up[firstCall].amount === 0 && hops > grows, `her beat first, then it grows, then she hops up (beat at ${firstCall}, grows at ${grows}, hop at ${hops} of ${up.length} looks)`);
        check(EDGE.includes(pg.pose) && md.pose === pg.pose, `not happy: one of the four ways her legs hang (${pg.pose})`);
        check(near(feetY(st), ground, 2) && near(middle(st), stood.x + stood.width / 2, 2), `her window stays where it was: her feet's line at the bottom of the screen (${feetY(st)} vs ${ground}), her middle as before`);
        const upPx = rod.up / k;
        check(near(st.bounds.height - stood.height, upPx, 3) && near(st.bounds.width, Math.max(stood.width, (2 * rod.half) / k), 3), `her window grows over her for the hop and to her sides for the wand (${stood.width}x${stood.height} → ${st.bounds.width}x${st.bounds.height}, +${upPx.toFixed(0)} px up)`);
        const side0 = sideFor(st, md);
        check(side0 === -1 && pg.wand.side === -1 && md.wand === -1, `in the corner of the screen its flowers go to her left (no room to her right): ${pg.wand.side}`);
        const lit0 = await flowersDrawn(-1);
        check(lit0 > 200, `the wand and its flowers are drawn beside her (${lit0} px where only its flowers reach)`);
        check(logged("召唤法杖坐上去", from) && logged("召唤法杖，坐上去", from), "the log says so");
        // she knows
        let heard = await ask("你在哪儿？");
        check(heard.includes("彼岸花法杖") && heard.includes(pg.pose === "side" ? "侧身跷腿" : pg.pose === "lean" ? "并腿前倾" : pg.pose === "front" ? "正面跷腿" : "一脚踩在杖身上"), "she is told she sits on her wand, and how");
        check(heard.includes("加「收起法杖」") && !heard.includes("踩窗沿"), "…in its own words, and that she may get off it herself");
        check(sinceReply(heard).includes("召唤出自己的彼岸花法杖"), "it is in her little book");

        // ---- happy: her happy way at once; when that passes, one of the four again ----
        await ask("测试心情", "〔微笑·心情=开心，2，测试〕嘿嘿。");
        const charmed = await waitFor(async () => (await page()).pose === "charm" && (await mind()).pose === "charm" && (await page()).phase === "seated", 8000, 100);
        check(charmed, "happy, she sits her happy way at once (撩发侧坐)");
        await ask("测试心情", "〔平静·心情=平常〕好吧。");
        const plain = await waitFor(async () => EDGE.includes((await page()).pose) && (await page()).phase === "seated", 8000, 100);
        check(plain && (await onIt()), `her mood gone, one of the four again (${(await page()).pose})`);

        // ---- hidden and shown: still on it ----
        const before = (await state()).bounds;
        await h("h.hide()");
        await waitFor(async () => (await state()).hidden, 3000, 50);
        await sleep(1500);
        await h("h.show()");
        await sleep(1800);
        st = await state();
        check((await onIt()) && st.bounds.y === before.y && st.bounds.x === before.x && !st.falling, "hidden and shown again: still sitting on it, where she was");

        // ---- carried: she stays on it and it comes along; let go, she stays there ----
        const carried = await carryHer(-20, -160);
        const held = carried.held;
        check(carried.took && held?.md.state === "seated" && held.pg.phase === "seated" && held.pg.rod && held.st.perch?.kind === "wand", `picked up on it: she stays sitting on her wand (${held?.pg.phase}, ${held?.st.perch?.kind})`);
        check(!!held && near(held.st.bounds.x, carried.from.x - 20, 3) && near(held.st.bounds.y, carried.from.y - 160, 3), "…and it comes along with her window");
        await sleep(1500);
        st = await state();
        check((await onIt()) && !st.falling && near(st.bounds.y, carried.from.y - 160, 3) && logged("on her wand: she stays sitting on it there"), `let go, she stays there on it in the air (feet ${Math.round(ground - feetY(st))} px over the bottom of the screen)`);

        // ---- 「让她下来」: her closing beat, petals, she hops down and comes down to the bottom ----
        items = await menu();
        check(items.find((m) => m.label === "让她下来")?.enabled === true && items.find((m) => m.label === "叫她上来")?.enabled === false, "「让她下来」 in the menu while she is on it");
        from = logText().length;
        check(await h("return h.platform.menuClick(a)", "让她下来"), "「让她下来」 picked");
        const down = await watch(() => standingOn("ground"), 15_000);
        st = await state();
        const beat = down.findIndex((x) => x.closing !== null);
        const scatter = down.findIndex((x) => x.petals > 0 && x.amount < 0.95);
        const fell = down.some((x) => x.falling);
        check(beat >= 0 && scatter > beat && down.slice(beat).some((x) => x.phase === "rising"), `her closing beat, then it falls apart into petals while she hops down (beat at ${beat}, petals at ${scatter})`);
        check((await standingOn("ground")) && fell && near(feetY(st), ground, 2) && logged("收起了法杖，跳了下来", from), `off it in the air, she comes down to the bottom of the screen (feet ${feetY(st)} vs ${ground})`);
        check(st.bounds.width === stood.width && st.bounds.height === stood.height && (await page()).wand.amount === 0, `her window as before (${st.bounds.width}x${st.bounds.height})`);
        check(readConfig().platform.home === false && logged("让她下来", from), "it is saved that she was asked down");
        await sleep(UP_AFTER + 3000);
        check(await standingOn("ground"), "she does not call it up again by herself");

        // ---- 「叫她上来」 where there is room to her right: its flowers on her right ----
        await h("return h.walk.to(a)", area.x + 120);
        await waitFor(async () => !(await h("return h.walk.state()"))?.walking && (await standingOn("ground")), 15_000, 100);
        st = await state();
        check(middle(st) < area.x + 400, `walked over to the left of the screen (her middle at ${middle(st)})`);
        check(await h("return h.platform.menuClick(a)", "叫她上来"), "「叫她上来」 picked");
        check(await waitFor(onIt, 20_000, 100), "she calls it up again");
        st = await state();
        md = await mind();
        pg = await page();
        check(sideFor(st, md) === 1 && pg.wand.side === 1 && md.wand === 1, `room to her right: its flowers on her right (${pg.wand.side})`);
        const lit1 = await flowersDrawn(1);
        check(lit1 > 200 && readConfig().platform.home === true, `drawn there (${lit1} px), and she is hers to call it up again`);

        // ---- turned round on it: she and it turn together, kept for next time; her turn standing as it was ----
        await h("h.turnTo(a)", 90);
        let turned = await waitFor(async () => (await page()).turned === 90 && readConfig().platform.wandTurn === 90, 8000, 100);
        check(turned && (await onIt()), `turned round on it: she and her wand turn together, and it is kept (${(await page()).turned}°, saved ${readConfig().platform.wandTurn}°)`);
        check(readConfig().rotation === 10, `…her turn standing is not changed (${readConfig().rotation}°)`);
        check(await h("return h.platform.menuClick(a)", "让她下来"), "「让她下来」 picked again");
        check(await waitFor(() => standingOn("ground"), 15_000, 100), "she hops down");
        const faceNow = await waitFor(async () => near(await facingX(), Math.sin(Math.PI / 18), 0.06), 4000, 100);
        check(faceNow, `on her feet she faces as she stood before (facing x ${(await facingX()).toFixed(2)})`);

        // ---- her own lines on it: called up, flung on it, asked down ----
        await h("h.ledge.talk(true)");
        let mark = await lastReaction();
        check(await h("return h.platform.menuClick(a)", "叫她上来"), "「叫她上来」 picked again");
        turned = await waitFor(async () => (await onIt()) && (await page()).turned === 90, 20_000, 100);
        check(turned, `called up again, she sits on it the way you turned her (${(await page()).turned}°)`);
        await sleep(800);
        let words = await saidSince(mark);
        check(words.length === 1 && words[0].zone === "call" && words[0].wand, `calling it up, a word of its own, and none for sitting down just after (${JSON.stringify(words)})`);
        mark = await lastReaction();
        await h("h.ledge.ride(a)", "fling");
        await waitFor(async () => (await saidSince(mark)).length > 0, 3000, 100);
        words = await saidSince(mark);
        check(words.length === 1 && words[0].zone === "fling" && words[0].wand, `flung on it, a cry of its own (${JSON.stringify(words)})`);
        // (once she has said it)
        await sleep(3800);
        mark = await lastReaction();
        check(await h("return h.platform.menuClick(a)", "让她下来"), "「让她下来」 picked");
        await waitFor(async () => (await saidSince(mark)).length > 0, 3000, 100);
        words = await saidSince(mark);
        check(words.length === 1 && words[0].zone === "down" && words[0].wand, `asked down, an answer of its own (${JSON.stringify(words)})`);
        check(await waitFor(() => standingOn("ground"), 15_000, 100), "…and she hops down");
        await h("h.ledge.talk(false)");
        check(await h("return h.platform.menuClick(a)", "叫她上来") && (await waitFor(onIt, 20_000, 100)), "called up once more");
        await h("h.turnTo(a)", 0);
        check(await waitFor(async () => (await page()).turned === 0 && readConfig().platform.wandTurn === 0, 8000, 100), "turned back to face you on it");

        // ---- a dance: off it first, at the bottom of the screen; she calls it up again afterwards ----
        from = logText().length;
        await h("h.idle.ask(a)", "big:跳舞/走来走去.vmd");
        const dancing = await waitFor(async () => String(await p("return p.idle.debug.playing()")).includes("走来走去"), 20_000, 50);
        // (her window grows for the dance's stage just then: her feet are read once it has)
        let danceOn = null;
        const atBottom = await waitFor(async () => {
            st = await state();
            danceOn = { kind: await perchKind(), rod: (await page()).rod, feet: Math.round(feetY(st)) };
            return danceOn.kind === "ground" && !danceOn.rod && near(feetY(st), ground, 2);
        }, 3000, 50);
        check(
            dancing && atBottom && logged("站起来（要到屏幕底去跳", from),
            `asked to dance on it: she sends it away, hops down and dances at the bottom of the screen (${JSON.stringify({ dancing, ...danceOn })})`
        );
        await p("p.idle.interrupt()");
        check(await waitFor(onIt, UP_AFTER + 20_000, 100), "afterwards she calls it up again");

        // ---- 回到屏幕右下角: it is gone at once, she stands in the corner (no fling) ----
        const said = await lastReaction();
        from = logText().length;
        check(await h("return h.menuClick(a)", "回到屏幕右下角"), "「回到屏幕右下角」 picked");
        pg = await page();
        md = await mind();
        check(!pg.rod && pg.wand.amount === 0 && md.state === "off" && md.wand === 0 && logged("法杖直接收掉", from), "her wand is gone at once");
        check(await waitFor(() => standingOn("ground"), 6000, 100), "she stands at the bottom of the screen");
        st = await state();
        check(near(st.bounds.x + st.bounds.width, area.x + area.width - 40, 3) && st.bounds.width === stood.width, `in the corner, her window as when she stands (${st.bounds.x},${st.bounds.y} ${st.bounds.width}x${st.bounds.height})`);
        const lines = await perchSince(said);
        check(!lines.some((l) => l.zone === "fling" || l.zone === "ride") && !logged("猛甩", from), `no fling (${JSON.stringify(lines)})`);
        check(await waitFor(onIt, UP_AFTER + 20_000, 100), "and calls it up again there");
        check(run.errors.length === 0, `no renderer errors with her wand${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);

        // ---- started again: her kit is still known, she calls it up by herself ----
        await run.app.close();
        run = await launch(env);
        await h("h.walk.set(a)", { stroll: "off", stepAside: false });
        await h("h.idle.set(a)", { look: "never", big: "manual", pace: "calm" });
        const again = await waitFor(onIt, 40_000, 200);
        check(again && (await wandNow()).kit === kit && readConfig().platform.look === "wand", "started again: her kit is still known, and she calls her wand up by herself");

        // ---- 随她: after a while on it she sends it away herself, and calls it up again a while later ----
        await h("h.platform.whim(a.up, a.sit)", { up: 3000, sit: 4000 });
        from = logText().length;
        check(await h("return h.platform.menuClick(a)", "随她"), "「随她」 ticked in the menu");
        check(readConfig().platform.whim === true && (await menu()).find((m) => m.label === "随她")?.checked === true, "…saved, and shown ticked");
        const offByHerself = await waitFor(() => standingOn("ground"), 20_000, 100);
        check(offByHerself && logged("随她：坐够了", from) && logged("收起了法杖，跳了下来", from), "after a while on it she sends it away herself and hops down");
        const upByHerself = await waitFor(onIt, 20_000, 100);
        check(upByHerself && logged("随她：召唤法杖", from), "a while later she calls it up again herself");
        // in the chat: off it when she says so, on it again when she says so
        await h("h.platform.whim(a.up, a.sit)", { up: 600_000, sit: 600_000 });
        heard = await ask("下来走走吧", "〔平静·收起法杖〕好。");
        check(heard.includes("加「收起法杖」"), "on it, she is told she may get off it herself (〔收起法杖〕)");
        check((await waitFor(() => standingOn("ground"), 15_000, 100)) && logged("她在聊天里说要收起法杖", from), "she says 〔收起法杖〕 in the chat: she sends it away and hops down");
        heard = await ask("再坐上去吧", "〔微笑·坐法杖〕嗯。");
        // (her little book may say she put it away herself: the rule's words are what count)
        check(heard.includes("加「坐法杖」") && !heard.includes("加「收起法杖」"), "on her feet, she is told she may get onto it (〔坐法杖〕)");
        check((await waitFor(onIt, 15_000, 100)) && logged("她在聊天里说要坐上法杖", from), "she says 〔坐法杖〕: she calls it up and sits on it");
        check((await h("return h.platform.menuClick(a)", "随她")) && readConfig().platform.whim === false, "「随她」 unticked");
        await h("h.platform.whim(a.up, a.sit)", { up: null, sit: null });

        // ---- 「不用」: off it, and it stays away ----
        await h("h.platform.upAfter(a)", UP_AFTER);
        from = logText().length;
        check(await h("return h.platform.menuClick(a)", "不用"), "「不用」 picked");
        check(await waitFor(() => standingOn("ground"), 15_000, 100), "she sends it away and hops down");
        await sleep(UP_AFTER + 2500);
        check((await standingOn("ground")) && readConfig().platform.look === null && logged("收起了法杖，跳了下来", from), "and it stays away");
        items = await menu();
        check(!items.some((m) => m.label === "让她下来") && items.find((m) => m.checked)?.label === "不用", "the menu as at first");
        check(run.errors.length === 0, `no renderer errors with her wand${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    } finally {
        await run.app.close();
    }
}
