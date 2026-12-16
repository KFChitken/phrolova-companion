// Smoke test of sitting at the bottom of the screen, where she stands (「在屏幕底」, part of `npm run smoke`, after
// smoke-platform.mjs): the model of the sitting tests, a pretend Dock.
//   the 「在屏幕底」 menu: 随她 / 坐边上 / 在地上 / 站着, as she likes by default
//   landed there she does not sit down at once as on a window; standing still a while (shortened here) she sits down
//   on its edge, her feet's line the bottom of the screen and her window reaching under it for her legs
//   her window above the Dock meanwhile (her legs hang in front of it), at its level with no Dock under her
//   her legs under the line let the mouse through; the input bar stays just over that line
//   she knows (told with a message of yours, and in her little book); her words there say nothing of a window or of
//   looking down from up there
//   walking up to you and a dance: on her feet first, and she sits down again after
//   「在地上」: she sits on the floor there, all of her over the line (her picture stops at it), her window at its level
//   every way she sits fits there: the four on its edge (legs under it) and the four on the floor
//   sent back to the corner (回到屏幕右下角) while she sits: no fling, and she sits down again over there
//   「站着」: she only stands there
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { askedSince } from "./smoke-requests.mjs";

const EDGE = ["side", "lean", "front", "knee"];
const TOP = ["kneel", "duck", "squat", "profile"];
// her lines that speak of a window, or of looking down from up on one: never said at the bottom of the screen
const NOT_THERE = new Set(
    ["lines-perch.json", "lines-step1.json"].flatMap((f) =>
        JSON.parse(readFileSync(new URL(`../src/main/presets/${f}`, import.meta.url), "utf8"))
            .lines.filter((l) => l.window || l.up)
            .map((l) => l.id)
    )
);
// (the input bar's gap at the bottom of her window, and how far it stays over the line there: renderer/src/ledge.ts)
const BAR_GAP_PX = 10;
const BAR_OVER_GROUND_PX = 4;
/** How long she stands still at the bottom of the screen before she sits, in this test (ms; minutes outside it) */
const WAIT = 1500;

export async function groundSmoke({ launch, check, sleep, near, configPath, work, idleDir, userData, makeTestModel, makeIdleMotions }) {
    console.log("Sitting at the bottom of the screen");
    makeIdleMotions(idleDir);
    const model = join(work, "ground-model", "屏幕底.pmx");
    mkdirSync(join(work, "ground-model"), { recursive: true });
    makeTestModel(model, { legs: true, face: true, toes: true, ikParents: true });
    writeFileSync(configPath, JSON.stringify({ models: [{ name: "屏幕底", path: model }], currentModel: model, renderStyle: "mmd", rotation: 10, onWindow: "edge" }, null, 2));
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

    const run = await launch({ PHROLOVA_FAKE_CHAT: "1" });
    const h = (fn, arg) => run.app.evaluate((_e, [body, a]) => new Function("h", "a", body)(globalThis.__phrolovaMain, a), [fn, arg]);
    const p = (fn, arg) => run.pet.evaluate(([body, a]) => new Function("p", "a", body)(window.__phrolova, a), [fn, arg]);
    const state = () => h("return h.state()");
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
    /** Her feet (the line she stands or sits on) on the screen, as the main process has them */
    const feetY = (s) => s.bounds.y + s.footOffset;
    const middle = (s) => s.bounds.x + s.bounds.width / 2;
    /** Her pre-made lines (and the moments she might have said one) after the `n`th */
    const lastReaction = async () => (await h("return h.presets.reactions()")).at(-1)?.n ?? 0;
    const perchSince = async (n) =>
        (await h("return h.presets.reactions()"))
            .filter((r) => r.n > n && r.what.what.kind === "perch")
            .map((r) => ({ zone: r.what.what.zone, kind: r.reaction.kind, id: r.reaction.id ?? "", ground: r.what.what.ground === true }));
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
    /** …of that, what she did since her last reply */
    const sinceReply = (heard) => (heard.split("你上次回话以后自己做过的事")[1] ?? "").split("今天早些时候你还")[0];

    try {
        await waitFor(async () => (await perchKind()) === "ground", 10_000);
        await h("h.walk.set(a)", { stroll: "off", stepAside: false });
        await h("h.walk.setEnv(a)", { idleSec: 30, quiet: false, hour: 15, fullScreen: false });
        await h("h.idle.set(a)", { look: "never", big: "manual", pace: "calm" });
        // (her page measures how far she reaches 2 and 6 s after her model is in: what she needs to sit is known after that)
        await waitFor(async () => (await p("return performance.now()")) > 9000, 15_000, 200);
        let st = await state();
        const area = st.workArea;
        const ground = area.y + area.height;
        const firstReaction = await lastReaction();

        // ---- the menu ----
        const menu = await h("return h.ledge.menu(1)");
        check(
            menu.map((i) => i.label).join("/") === "随她/坐边上/在地上/站着" && menu.find((i) => i.checked)?.label === "随她" && (await h("return h.ledge.menu(0)")).length === 4,
            `the 「在屏幕底」 menu: 随她 / 坐边上 / 在地上 / 站着, as she likes by default, next to 「在窗口上」 (${JSON.stringify(menu)})`
        );

        // ---- landed there: not at once as on a window ----
        await h("h.ledge.setAuto(true)");
        await h("h.ledge.talk(true)");
        await sleep(3500);
        check((await perchKind()) === "ground" && (await standing()), "a few seconds after she landed at the bottom of the screen she still stands (not at once, as on a window)");

        // ---- standing still a while (shortened for the test: a walk starts the wait), she sits down on its edge ----
        await h("h.ledge.groundWait(a)", WAIT);
        const walked = await h("return h.walk.to(a)", st.bounds.x - 60);
        check(walked === true, "she walks a little along the bottom of the screen");
        const sat = await waitFor(seated, WAIT + 12_000, 100);
        st = await state();
        const pose = (await page()).pose;
        check(sat && EDGE.includes(pose) && (await perchKind()) === "ground", `standing still there, she sits down on its edge (${pose})`);
        check(near(feetY(st), ground, 2) && st.bounds.y + st.bounds.height > ground + 30, `the line she sits on is the bottom of the screen, her window reaches under it for her legs (feet ${feetY(st).toFixed(1)} vs ${ground}, bottom ${st.bounds.y + st.bounds.height})`);
        check(await waitLogged("坐下"), "the log says she sat down");

        // ---- in front of the Dock ----
        await h("h.ledge.fakeDock(a)", 70);
        check((await h("return h.ledge.level()")) === "status", "a Dock under the bottom of the screen: her window goes above it while she sits (her legs hang in front of it)");
        await h("h.ledge.fakeDock(a)", 2);
        check((await h("return h.ledge.level()")) === "floating", "the Dock hidden: her window keeps its usual level");
        await h("h.ledge.fakeDock(a)", 70);

        // ---- the mouse and the input bar ----
        const line = await p("return p.ledge.clickLine()");
        check(line !== null && near(line, st.footOffset, 2), `her legs under the bottom of the screen let the mouse through (the click line at ${line?.toFixed?.(1)}, her feet's line ${st.footOffset.toFixed(1)})`);
        const bar = (await page()).barLift;
        const innerH = await p("return window.innerHeight");
        check(near(bar, innerH - BAR_GAP_PX - (line - BAR_OVER_GROUND_PX), 2), `the input bar stays just over that line, nothing of the screen under it (lifted ${bar} px)`);

        // ---- she knows ----
        const heard = await ask("你在干嘛");
        check(heard.includes("你现在坐在对方屏幕的最下沿（你平时站的地方）"), `she is told she sits at the bottom of the screen, where she stands (${heard.slice(0, 160)})`);
        check(sinceReply(heard).includes("坐到了屏幕最下沿，腿垂了下去"), "her little book has it");
        const said = await perchSince(firstReaction);
        check(said.length > 0 && said.every((l) => l.ground && !NOT_THERE.has(l.id)), `her words there: nothing of a window, nor of looking down from up there (${JSON.stringify(said)})`);

        // ---- walking up to you: on her feet first ----
        let from = logText().length;
        const visit = await h("return h.walk.approach(a)", "greet");
        check(visit === true && logged("：先站起来", from) && logged("站起来（要走近你", from), "「过来一点」 while she sits there: she gets up first, then comes");
        check(await waitFor(seated, WAIT + 20_000, 100), "back where she stood, she sits down again after a while");

        // ---- a dance: on her feet first ----
        from = logText().length;
        await h("h.idle.ask(a)", "big:跳舞/走来走去.vmd");
        const dancing = await waitFor(async () => String(await p("return p.idle.debug.playing()")).includes("走来走去"), 15_000, 50);
        st = await state();
        check(dancing && (await page()).phase === "off" && (await perchKind()) === "ground" && near(feetY(st), ground, 2) && logged("站起来（要到屏幕底去跳", from), "asked to dance while she sits there: she gets up and dances where she is");
        await p("p.idle.interrupt()");
        check(await waitFor(seated, WAIT + 15_000, 100), "and sits down again after it");

        // ---- 「在地上」: on the floor there ----
        check(await h("return h.ledge.menuClick(a, 1)", "在地上"), "「在地上」 picked from the menu");
        const onFloor = await waitFor(async () => (await seated()) && TOP.includes((await page()).pose), WAIT + 15_000, 100);
        st = await state();
        const floor = await page();
        check(onFloor && near(feetY(st), ground, 2) && floor.cut !== null && near(floor.cut, st.footOffset, 2), `she gets up and sits on the floor there, all of her over the line: her picture stops at it (${floor.pose}, cut at ${floor.cut})`);
        check((await h("return h.ledge.level()")) === "floating", "nothing of her in front of the Dock then: her window at its usual level");
        check(readConfig().onGround === "top", "the setting is saved");

        // ---- every way she sits, on its edge and all of her on the floor, fits there ----
        await h("h.ledge.setAuto(false)");
        const fits = [];
        for (const [mode, poses] of [
            ["top", TOP],
            ["edge", EDGE]
        ]) {
            await h("h.ledge.setGround(a)", mode);
            for (const pose of poses) {
                if (!(await standing())) await h("return h.ledge.stand()");
                await waitFor(standing, 6000, 50);
                const asked = await h("return h.ledge.sit(a)", pose);
                const sat = asked && (await waitFor(async () => (await seated()) && (await page()).pose === pose, 8000, 50));
                st = await state();
                const legs = mode === "edge" ? st.bounds.y + st.bounds.height > ground + 30 : near((await page()).cut, st.footOffset, 2);
                fits.push({ pose, ok: sat && (await perchKind()) === "ground" && near(feetY(st), ground, 2) && legs });
            }
        }
        check(fits.every((f) => f.ok), `every way she sits fits there, on its edge (legs under it) and all of her on the floor (${fits.map((f) => `${f.pose}${f.ok ? "✓" : "✗"}`).join(" ")})`);
        await h("h.ledge.setAuto(true)");

        // ---- sent back to the corner while she sits on its edge: no fling, she sits down again over there ----
        await h("return h.ledge.menuClick(a, 1)", "随她");
        // (a walk, and where she stops she sits down on the edge first, as she likes)
        await h("return h.walk.to(a)", area.x + 200);
        const resat = await waitFor(async () => (await seated()) && EDGE.includes((await page()).pose), WAIT + 15_000, 100);
        const before = await lastReaction();
        from = logText().length;
        await h("h.resetPosition()");
        const back = await waitFor(async () => (await seated()) && middle(await state()) > area.x + area.width / 2, WAIT + 15_000, 100);
        const afterReset = await perchSince(before);
        check(resat && back && !afterReset.some((l) => l.zone === "fling" || l.zone === "ride") && !logged("猛甩", from), `回到屏幕右下角 while she sits: no fling, and she sits down again in the corner (${JSON.stringify(afterReset)})`);

        // ---- 「站着」: she only stands there ----
        check(await h("return h.ledge.menuClick(a, 1)", "站着"), "「站着」 picked from the menu");
        await waitFor(standing, 6000, 100);
        await sleep(WAIT + 2500);
        check((await standing()) && (await h("return h.ledge.level()")) === "floating" && readConfig().onGround === "stand", "then she gets up and stays on her feet there, her window at its usual level");

        await h("h.ledge.fakeDock(a)", null);
        check(run.errors.length === 0, `no renderer errors while she sits at the bottom of the screen${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    } finally {
        await run.app.close();
    }
}
