// Smoke test of her sitting on the top edge of another app's window (part of `npm run smoke`): a model with legs,
// toes and a face, pretend windows (the watcher's fake list), her idle folder with a standing loop, gestures and a
// dance.
//   landed on a window she stands as before until sitting is switched on for the test (the other checks stand her on
//   windows), then sits down on its edge after a moment: her window gets room under her feet without her moving on
//   the screen, she turns to face you (not saved), her hips come down onto the line and her legs hang over the
//   front with their IK off; what is behind the window's face is not drawn
//   the four ways of sitting, each as its spec says; the window moved (she rides along), flung (she holds on,
//   startled), narrower (she moves along it; too narrow, she stands up and her window is as before), closed (her
//   legs let go and she lands on her feet); a window too low for her legs: she stands
//   the mouse: on her legs it goes through to the window, on her body it is hers; a click leaves her seated; picked
//   up, her legs hang and she is carried as always; let go with her legs still in front of the window she is seated
//   on its edge again at once, pulled down in front of it and let go she falls to the bottom of the screen
//   with the rest: a walk gets her on her feet first; walking up to you she stays seated; conducting plays where she
//   sits; a gesture from the menu gets her up; a dance takes her down to the bottom of the screen first; hidden she
//   lets go, shown she sits again
//   the menu 「在窗口上」: 随她 / 坐窗沿 / 在顶上 / 站着, saved (on top of the window: scripts/smoke-ledge-top.mjs)
//   she knows: every message tells her that she sits on a window and how (whose window only where 「她能看到的」 lets
//   her), and sitting down there is in her little book; a word about it now and then (her pre-made lines 「坐在窗口上」;
//   off in automated tests until a test asks): the window carried somewhere with her on it, flung, sitting down by
//   herself, picked up and put back
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { askedSince } from "./smoke-requests.mjs";

export async function ledgeSmoke({ launch, check, sleep, near, configPath, work, idleDir, userData, makeTestModel, makeIdleMotions, shots }) {
    console.log("Sitting on a window's edge");
    makeIdleMotions(idleDir);
    const model = join(work, "ledge-model", "坐窗沿.pmx");
    mkdirSync(join(work, "ledge-model"), { recursive: true });
    makeTestModel(model, { legs: true, face: true, toes: true, ikParents: true });
    writeFileSync(configPath, JSON.stringify({ models: [{ name: "坐窗沿", path: model }], currentModel: model, renderStyle: "mmd", rotation: 10 }, null, 2));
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

    const run = await launch({ PHROLOVA_FAKE_CHAT: "1" });
    const h = (fn, arg) => run.app.evaluate((_e, [body, a]) => new Function("h", "a", body)(globalThis.__phrolovaMain, a), [fn, arg]);
    const p = (fn, arg) => run.pet.evaluate(([body, a]) => new Function("p", "a", body)(window.__phrolova, a), [fn, arg]);
    const state = () => h("return h.state()");
    const mind = () => h("return h.ledge.state()");
    const page = () => p("return p.ledge.debug.state()");
    const perchKind = () => h("return h.walk.perch()");
    const wrap = (d) => ((((d + 180) % 360) + 360) % 360) - 180;
    const degrees = async () => wrap(await p("return (-p.motion.yaw * 180) / Math.PI"));
    const waitFor = async (test, ms = 8000, every = 100) => {
        for (let t = 0; t < ms; t += every) {
            if (await test()) return true;
            await sleep(every);
        }
        return !!(await test());
    };
    /** What the main process and her page said (the run log has both) */
    const logged = (text) => {
        try {
            return readFileSync(join(userData, "logs", "main.log"), "utf8").includes(text);
        } catch {
            return false;
        }
    };
    const waitLogged = (text) => waitFor(() => logged(text), 3000, 100);
    const seated = async () => (await mind()).state === "seated" && (await page()).phase === "seated";
    const standing = async () => (await mind()).state === "off" && (await page()).phase === "off" && !(await page()).offPending;
    const setWindows = (list) => h("h.setFakeWindows(a)", list);
    /** Her pre-made lines about sitting on a window that were asked for after the `n`th reaction: [zone, what she did, the line's id] */
    const lastReaction = async () => (await h("return h.presets.reactions()")).at(-1)?.n ?? 0;
    const perchLines = async (n) => (await h("return h.presets.reactions()")).filter((r) => r.n > n && r.what.what.kind === "perch").map((r) => [r.what.what.zone, r.reaction.kind, r.reaction.id ?? ""]);
    const POSE_WORDS = { side: "侧身跷腿", lean: "并腿前倾", front: "正面跷腿", knee: "踩窗沿抱膝" };
    /**
     * Her window put where her middle is at `mid` on the screen (its top at y). By her middle, not its left edge: a
     * small idle motion that happens to be playing makes her window wider for a moment, about her middle.
     */
    const petTo = (mid, y) =>
        run.app.evaluate(({ BrowserWindow }, [m, py]) => {
            const win = BrowserWindow.getAllWindows().find((b) => b.getTitle() === "弗洛洛");
            win.setPosition(Math.round(m - win.getBounds().width / 2), py);
        }, [mid, y]);
    /** Her feet (the line she stands on) on the screen, as the main process has them */
    const feetY = (s) => s.bounds.y + s.footOffset;
    const middle = (s) => s.bounds.x + s.bounds.width / 2;
    const midOf = (b) => b.x + b.width / 2;
    /** Opaque pixels of her window in rows y0..y1 (CSS px from its top) */
    const opaqueRows = (y0, y1) =>
        run.app.evaluate(async ({ BrowserWindow }, [from, to]) => {
            const win = BrowserWindow.getAllWindows().find((w) => w.getTitle() === "弗洛洛");
            const image = await win.webContents.capturePage();
            const { width, height } = image.getSize();
            const k = height / win.getBounds().height;
            const bitmap = image.toBitmap(); // BGRA
            let n = 0;
            for (let y = Math.max(0, Math.round(from * k)); y < Math.min(height, Math.round(to * k)); y++) for (let x = 0; x < width; x++) if (bitmap[(y * width + x) * 4 + 3] > 20) n++;
            return n;
        }, [y0, y1]);
    // what the page draws, every frame: the window's size, where her head is in it, where she is in sitting down
    const startSampling = () =>
        p(`
            const s = (window.__ledgeSamples = []);
            const V = p.stage.camera.position.constructor;
            const head = p.stage.model.runtimeBones.find((b) => b.name === "頭");
            const tmp = new V();
            window.__ledgeSampler = p.stage.scene.onAfterRenderObservable.add(() => {
                const cam = p.stage.camera;
                const dist = -cam.position.z;
                const ppu = window.innerHeight / (2 * dist * Math.tan(cam.fov / 2));
                head.getWorldTranslationToRef(tmp);
                const w = V.TransformCoordinates(tmp, p.stage.mesh.getWorldMatrix());
                const st = p.ledge.debug.state();
                const feet = p.ledge.debug.bonesAt(["左足首", "右足首"]);
                s.push({
                    ik: st.ik,
                    ankles: [feet["左足首"][1], feet["右足首"][1]],
                    t: performance.now(),
                    h: window.innerHeight,
                    headRel: window.innerHeight / 2 - (w.y - cam.position.y) * ppu,
                    phase: st.phase,
                    weight: st.weight,
                    lean: st.lean,
                    grip: st.grip,
                    startled: st.startled,
                    hung: st.hung,
                    holdOut: st.holdOut !== null,
                    wall: st.bodies.wall !== null,
                    walking: p.idle.walking,
                    visiting: p.approacher.active,
                    playing: p.idle.debug.playing(),
                    cond: p.idle.conducting(),
                    held: p.motion.held,
                    face: p.stage.model.morph.getMorphWeight("惊")
                });
            });
        `);
    const stopSampling = () => p("p.stage.scene.onAfterRenderObservable.remove(window.__ledgeSampler); return window.__ledgeSamples");
    /** The biggest step of her head in the window (px) at a frame where the window's height changed */
    const jumpAtResize = (samples) => {
        let worst = 0;
        let n = 0;
        for (let i = 1; i < samples.length; i++) {
            if (samples[i].h === samples[i - 1].h) continue;
            n++;
            worst = Math.max(worst, Math.abs(samples[i].headRel - samples[i - 1].headRel));
        }
        return { n, worst };
    };
    const bones = (names) => p("return p.ledge.debug.bonesAt(a)", names);

    try {
        await waitFor(async () => (await perchKind()) === "ground", 10_000);
        await h("h.walk.set(a)", { stroll: "off", stepAside: false });
        await h("h.walk.setEnv(a)", { idleSec: 30, quiet: false, hour: 15, fullScreen: false });
        await h("h.idle.set(a)", { look: "never", big: "manual", pace: "calm" });
        await sleep(1500);
        let st = await state();
        const area = st.workArea;
        const ground = area.y + area.height;
        const stood = st.bounds;
        const w = stood.width;
        const info = (await mind()).info;
        // her size: the half-width she needs is 3 of her units
        const s = info.half / 3;
        const k = st.metrics.worldPerPx;
        const hangPx = info.hang / k;
        const needPx = info.half / k;
        check(info.ok && info.legs > 4 * s && info.hang >= info.legs, `her page says she can sit, and how much room her legs need (legs ${info.legs.toFixed(1)}, room ${info.hang.toFixed(1)}, ${Math.round(hangPx)} px)`);
        const menu = await h("return h.ledge.menu()");
        check(JSON.stringify(menu.map((m) => m.label)) === JSON.stringify(["随她", "坐窗沿", "在顶上", "站着"]) && menu.map((m) => m.checked).join() === "true,false,false,false", `the menu 「在窗口上」: ${menu.map((m) => (m.checked ? "●" : "○") + m.label).join(" ")}`);
        check((await h("return h.walk.tray()")).includes("在窗口上"), "it is in her menu");

        // ---- on a window: standing, until sitting is switched on ----
        // (at the left: there is room on the screen to fling it a long way to the right)
        // (it has an app's name, as on a Mac: she is not told it, 「她能看到的」 being off)
        const win = { id: 61, x: area.x + 10, y: ground - 420, width: 500, height: 420, app: "便签" };
        await setWindows([win]);
        await petTo(win.x + Math.round(win.width / 2), 0);
        await sleep(100);
        await h("h.startFall()");
        await waitFor(async () => (await perchKind()) === "window", 5000);
        await sleep(3200);
        check((await mind()).state === "off" && (await page()).phase === "off" && !(await mind()).auto, "in automated tests she stands on a window until a test lets her sit (the other checks find her standing)");
        const onWin = (await state()).bounds;
        check(onWin.height === stood.height && near(feetY(await state()), win.y, 2), `standing on the window's top (${JSON.stringify(onWin)})`);

        // ---- she sits down ----
        await startSampling();
        await h("h.ledge.setAuto(true)");
        const t0 = Date.now();
        const satDown = await waitFor(seated, 10_000, 50);
        const took = Date.now() - t0;
        await sleep(600);
        let samples = await stopSampling();
        st = await state();
        let pg = await page();
        const md = await mind();
        check(satDown && ["side", "lean", "front", "knee"].includes(md.pose) && pg.pose === md.pose, `left alone on it she sits down on its edge (${md.pose}, ${(took / 1000).toFixed(1)} s after she could)`);
        check(took >= 1000 + 1000, `…after standing there a moment first (${took} ms: a second or two, then the way down)`);
        // …and to her sides, for what hangs from her hips and lies out along the edge beside her
        const widePx = Math.max(w, Math.round((2 * info.wide) / k));
        check(
            st.bounds.y === onWin.y && near(st.bounds.height, onWin.height + hangPx, 2) && near(st.bounds.width, widePx, 2) && near(middle(st), midOf(onWin), 1),
            `her window has room under her feet for her legs, and beside her (${onWin.width}×${onWin.height} → ${st.bounds.width}×${st.bounds.height} px; its top and her middle where they were: ${midOf(onWin)} → ${middle(st)})`
        );
        check(near(feetY(st), win.y, 2), `the line she sits on is the window's top (${feetY(st).toFixed(1)} vs ${win.y})`);
        const grow = jumpAtResize(samples);
        check(grow.n >= 1 && grow.worst < 3, `the window grows without her moving on the screen (her head moves ${grow.worst.toFixed(1)} px at that frame)`);
        const firstDown = samples.findIndex((x) => x.weight > 0.01);
        check(firstDown > 0 && samples[firstDown].h === st.bounds.height && samples.slice(firstDown).every((x, i, all) => i === 0 || x.weight >= all[i - 1].weight - 1e-6), "she goes down only once the room is there, and in one go");
        // she crouches first, her feet staying where they stand on the window's top (their IK holds them there), and
        // only then do her legs go out over the edge
        const way = samples.filter((x) => x.phase === "sitting");
        const crouch = way.filter((x) => x.ik);
        const stoodAt = samples[Math.max(0, firstDown - 1)].ankles;
        const lifted0 = Math.max(0, ...crouch.flatMap((x) => x.ankles.map((y, i) => Math.abs(y - stoodAt[i]))));
        const after = way.slice(way.findLastIndex((x) => x.ik) + 1);
        const deepest = Math.max(0, ...crouch.map((x) => x.weight));
        check(
            crouch.length >= 3 && deepest > 0.2 && lifted0 < 0.25 * s && after.length >= 3 && after.every((x) => !x.ik) && way[0]?.ik === true,
            `she crouches first, her feet where they stood on the window's top (${crouch.length} frames, ${Math.round(deepest * 100)}% of the way down, her ankles moving ${(lifted0 / s).toFixed(2)} at most), then her legs go out over the edge (${after.length} frames)`
        );
        check(near(await degrees(), 0, 1) && readConfig().rotation === 10 && pg.turning && pg.faced === 10, `she faces you as the pose has her; her own turn is kept for later, not saved (${(await degrees()).toFixed(1)}°, saved ${readConfig().rotation})`);
        const ik = await p("return p.stage.model.runtimeBones.filter((b) => /足ＩＫ|つま先ＩＫ/.test(b.name) && b.ikSolverIndex >= 0).map((b) => p.stage.model.ikSolverStates[b.ikSolverIndex])");
        check(ik.length >= 2 && ik.every((v) => v === 0) && pg.ik === false, `her legs are placed outright: their IK is off (${ik.join("")})`);
        check(pg.holdOut && near(pg.holdOut.width, win.width * k, 0.2) && near(pg.holdOut.x, 0, 0.2) && near(pg.holdOut.down, win.height * k, 0.2), `the window is in her scene as a face nothing shows through (${JSON.stringify(pg.holdOut)})`);
        // the face hides what is behind it and under the window's top: brought forward in front of her hanging legs,
        // they are not drawn either (from a little under the line: seen slightly from above, a face nearer to you
        // starts lower in the picture), and nothing above the line changes
        const line = Math.round(await p("return p.ledge.clickLine()"));
        check(near(line, st.footOffset, 2), `the line in her window (${line} px from its top)`);
        await sleep(300);
        const aboveLine = await opaqueRows(0, line - 2);
        const legsShown = await opaqueRows(line + 40, 1e9);
        const faceZ = await p("const m = p.stage.scene.getMeshByName('ledge-holdout'); const z = m.position.z; m.position.z = -a; return z", 9 * s);
        await sleep(300);
        const legsHidden = await opaqueRows(line + 40, 1e9);
        const aboveStill = await opaqueRows(0, line - 2);
        await p("p.stage.scene.getMeshByName('ledge-holdout').position.z = a", faceZ);
        check(legsShown > 300 && legsHidden < 20 && near(aboveStill, aboveLine, 0.03 * aboveLine), `what is behind the window's face and under its top is not drawn: her legs hang in front of it (${legsShown} px of them); with the face in front of them, ${legsHidden} px, and above the line as before (${aboveStill} vs ${aboveLine} px)`);
        if (shots) await run.pet.screenshot({ path: join(shots, "ledge-seated.png") });

        // ---- the four ways of sitting ----
        // (all four at the front of the edge: what hangs from her hips hangs in front of the window in each of them)
        const spec = { side: { up: 0.85, back: 1.2 }, lean: { up: 0.8, back: 0.8 }, front: { up: 0.85, back: 0.9 }, knee: { up: 0.9, back: 0.9 } };
        const order = ["side", "lean", "front", "knee"];
        const first = order.indexOf(md.pose);
        for (const pose of [...order.slice(first), ...order.slice(0, first)]) {
            if (pose !== md.pose) {
                await h("h.ledge.pose(a)", pose);
                await waitFor(async () => (await page()).pose === pose && (await page()).change >= 1, 4000, 50);
                await sleep(500);
            }
            pg = await page();
            const b = await bones(["左足", "右足", "左ひざ", "右ひざ", "左足首", "右足首", "頭"]);
            const hipY = [b["左足"][1], b["右足"][1]];
            const hipZ = (b["左足"][2] + b["右足"][2]) / 2;
            const ok =
                pg.phase === "seated" &&
                hipY.every((y) => near(y, spec[pose].up * s, 0.12 * s)) &&
                near(hipZ, spec[pose].back * s, 0.3 * s) &&
                // her right leg hangs over the front in all four
                b["右足首"][1] < -2.5 * s &&
                b["右足首"][2] < 0 &&
                b["右ひざ"][2] < 0 &&
                // her left: over the right knee (① ③), hanging beside it (②), or its foot up where you see the edge,
                // in front of it (④)
                (pose === "knee" ? b["左足首"][1] > 0 && b["左ひざ"][1] > 3 * s && b["左足首"][2] < -1.5 * s : b["左足首"][1] < -1.5 * s && b["左足首"][2] < 0) &&
                (pose === "side" || pose === "front" ? b["左ひざ"][1] > b["右ひざ"][1] + 0.8 * s : true) &&
                b["頭"][1] > 6 * s;
            check(ok, `${pose}: hips ${hipY.map((y) => (y / s).toFixed(2)).join("/")} above the line and ${(hipZ / s).toFixed(2)} behind its edge (spec ${spec[pose].up}, ${spec[pose].back}); knees ${[b["左ひざ"], b["右ひざ"]].map((v) => v.map((x) => (x / s).toFixed(1)).join(",")).join(" | ")}; ankles ${[b["左足首"], b["右足首"]].map((v) => v.map((x) => (x / s).toFixed(1)).join(",")).join(" | ")}`);
            if (shots) await run.pet.screenshot({ path: join(shots, `ledge-${pose}.png`) });
        }
        check((await mind()).pose === "front" || (await mind()).pose === (await page()).pose, "the main process knows how she sits");

        // ---- she knows where she is ----
        const told = await h("return h.ledge.context()");
        check(
            told.length === 1 && told[0].includes("你现在坐在对方屏幕上一个窗口的上沿") && told[0].includes(`「${POSE_WORDS[(await mind()).pose]}」`) && !told[0].includes("便签"),
            `she is told that she sits on a window and how, not whose window it is (${told[0]})`
        );
        const asked = (await h("return h.chat.requests()")).length;
        await h(`h.chat.script(["〔平静〕在你的窗口上。"])`);
        await run.pet.evaluate(() => window.companion.chat.send("你在哪儿", "pet"));
        const heard = JSON.stringify((await askedSince(h, asked)).at(-1)?.messages?.at(-1)?.content ?? "");
        check(heard.includes("你现在坐在对方屏幕上一个窗口的上沿") && heard.includes(POSE_WORDS[(await mind()).pose]), "…with the message you send her");
        check(heard.includes("坐到了一个窗口的上沿"), "sitting down there is in her little book of what she did");
        // her answer is over before the window moves (and her bubble gone)
        await sleep(500);
        await run.pet.waitForFunction(() => !window.__phrolova.chatUi.talking() && !window.__phrolova.voice.speaking, null, { timeout: 30_000 }).catch(() => undefined);
        check(await seated(), "talked to, she sits on");

        // ---- the window moves under her ----
        await sleep(500);
        let before = (await state()).bounds;
        await startSampling();
        const moved = { ...win, x: win.x + 40 };
        await setWindows([moved]);
        await waitFor(async () => (await state()).bounds.x === before.x + 40, 3000, 50);
        await sleep(900);
        samples = await stopSampling();
        st = await state();
        check(st.bounds.x === before.x + 40 && (await seated()), `the window moved 40 px: she rides along, still seated (x ${before.x} → ${st.bounds.x})`);
        check(samples.every((x) => x.grip < 0.3) && !logged("猛地甩"), `a slow move does not make her grab the edge (grip at most ${Math.max(...samples.map((x) => x.grip)).toFixed(2)}, lean at most ${Math.max(...samples.map((x) => Math.abs(x.lean))).toFixed(2)})`);

        // carried somewhere with her on it (there and back, a quarter of the screen a second): a word about the ride, once
        // (she says nothing about sitting here in automated tests until one asks; asked, every time her shares would let her)
        check((await perchLines(0)).length === 0, "in automated tests she says nothing about sitting there until a test lets her");
        await h("h.ledge.talk(true)");
        let said0 = await lastReaction();
        for (let i = 1; i <= 16; i++) {
            await setWindows([{ ...moved, x: moved.x + 25 * (i <= 8 ? i : 16 - i) }]);
            await sleep(90);
        }
        await waitFor(async () => (await perchLines(said0)).length > 0 && (await state()).bounds.x === st.bounds.x, 3000, 100);
        let lines = await perchLines(said0);
        check(lines.length === 1 && lines[0][0] === "ride" && lines[0][1] === "line" && /^perch\.ride\.\d+$/.test(lines[0][2]), `the window carried about with her on it: one line about the ride (${JSON.stringify(lines)})`);
        check((await state()).bounds.x === st.bounds.x && (await seated()) && !logged("猛地甩"), "…and she is where she was, seated, not having grabbed the edge");
        // (that line is said before the next thing happens)
        await sleep(3000);
        said0 = await lastReaction();

        before = st.bounds;
        await startSampling();
        const flung = { ...moved, x: moved.x + 760 };
        await setWindows([flung]);
        await waitFor(async () => (await state()).bounds.x === before.x + 760, 3000, 50);
        await sleep(700);
        const mid = await page();
        await sleep(2600);
        samples = await stopSampling();
        st = await state();
        const grip = Math.max(...samples.map((x) => x.grip));
        check(st.bounds.x === before.x + 760 && (await seated()), `the window flung 760 px across the screen: she is still on it (x ${st.bounds.x})`);
        check(grip > 0.6 && logged("猛地甩"), `…holding on to its edge with both hands (grip ${grip.toFixed(2)}; ${mid.grip.toFixed(2)} a moment after)`);
        check(Math.max(...samples.map((x) => x.face)) > 0.3, `…startled (惊 ${Math.max(...samples.map((x) => x.face)).toFixed(2)})`);
        check(samples.at(-1).grip < 0.1 && samples.at(-1).face < 0.05, `and lets go again once it is still (grip ${samples.at(-1).grip.toFixed(2)})`);
        lines = await perchLines(said0);
        check(lines.length === 1 && lines[0][0] === "fling" && lines[0][1] === "line" && /^perch\.fling\.\d+$/.test(lines[0][2]), `…and has a word to say about being flung (${JSON.stringify(lines)})`);
        await h("h.ledge.talk(false)");

        // ---- a look at the window list that comes in the middle of her last step after the window is not lost ----
        // (a call that a test makes through the debugger runs at whatever function the main process calls next, even
        // halfway through the step that brings her to where the window was: one that came while her window was being
        // put there, or while that going-after was being stopped, was lost, and she stayed a step short of the window
        // from then on, now and then. Here a look is made to come at just those two moments.)
        for (const when of ["put there", "stopping"]) {
            const at = (await state()).bounds.x;
            await run.app.evaluate(
                ({ BrowserWindow }, [when, target, first, next]) => {
                    const h = globalThis.__phrolovaMain;
                    const pet = BrowserWindow.getAllWindows().find((b) => b.getTitle() === "弗洛洛");
                    const late = (globalThis.__lateLook = { fired: 0, undo: null });
                    const look = () => {
                        late.fired++;
                        h.setFakeWindows(next);
                    };
                    if (when === "put there") {
                        // her window put where the window was: the last step
                        const send = pet.webContents.send;
                        pet.webContents.send = function (channel, pos, ...rest) {
                            if (!late.fired && channel === "pet:pos" && pos?.x === target) look();
                            return send.call(this, channel, pos, ...rest);
                        };
                        late.undo = () => (pet.webContents.send = send);
                    } else {
                        // the going-after stopped, there (the only thing every 16 ms meanwhile)
                        const clear = globalThis.clearInterval;
                        globalThis.clearInterval = function (timer) {
                            if (!late.fired && timer?._repeat === 16) look();
                            return clear.call(this, timer);
                        };
                        late.undo = () => (globalThis.clearInterval = clear);
                    }
                    h.setFakeWindows(first);
                },
                [when, at + 25, [{ ...flung, x: flung.x + 25 }], [{ ...flung, x: flung.x + 50 }]]
            );
            await waitFor(async () => (await state()).bounds.x === at + 50, 3000, 50);
            await sleep(300);
            const fired = await run.app.evaluate(() => {
                const late = globalThis.__lateLook;
                late.undo?.();
                return late.fired;
            });
            const x = (await state()).bounds.x;
            check(fired === 1 && x === at + 50 && (await seated()), `a look at the window list that comes ${when === "put there" ? "as her window is put where the window was" : "as her going after it stops"}: not lost, she is where the window is (x ${at} → ${x}, expect ${at + 50})`);
            // (back where it was, a step at a time)
            await setWindows([{ ...flung, x: flung.x + 25 }]);
            await sleep(300);
            await setWindows([flung]);
            await waitFor(async () => (await state()).bounds.x === at, 3000, 50);
            await sleep(300);
        }

        // ---- the window in your hand: she goes with the pointer, not only after each look at the window list ----
        // (a pretend pointer and button, and the window list given by hand: the list says where the window is only now
        // and then, the pointer can be read at any time)
        before = (await state()).bounds;
        const hand0 = { x: flung.x + 120, y: flung.y + 12 };
        await h("h.setFakeCursor(a)", hand0);
        await h("h.setFakeButton(true)");
        await setWindows([flung]);
        await h("h.setFakeCursor(a)", { x: hand0.x + 30, y: hand0.y });
        await setWindows([{ ...flung, x: flung.x + 30 }]);
        const inHand = await waitFor(async () => (await state()).bounds.x === before.x + 30, 2000, 20);
        await h("h.setFakeCursor(a)", { x: hand0.x + 80, y: hand0.y - 6 });
        const went = await waitFor(async () => (await state()).bounds.x === before.x + 80 && (await state()).bounds.y === before.y - 6, 1000, 20);
        st = await state();
        check(inHand && went && (await seated()), `dragged by hand, the window goes as the pointer goes: so does she, before the window list is read again (x ${before.x} → ${st.bounds.x}, y ${before.y} → ${st.bounds.y})`);
        // let go of it: the window stays where it is, and she stays on it wherever the pointer goes next
        await setWindows([{ ...flung, x: flung.x + 80, y: flung.y - 6 }]);
        await h("h.setFakeButton(false)");
        await h("h.setFakeCursor(a)", { x: hand0.x + 300, y: hand0.y + 200 });
        await setWindows([{ ...flung, x: flung.x + 80, y: flung.y - 6 }]);
        await sleep(300);
        st = await state();
        check(st.bounds.x === before.x + 80 && st.bounds.y === before.y - 6 && (await seated()), `let go of it, she stays on the window, not with the pointer (x ${st.bounds.x}, y ${st.bounds.y})`);
        // the button down while the window moves by itself, the pointer still: that is no drag of it
        await h("h.setFakeButton(true)");
        await setWindows([flung]);
        await waitFor(async () => (await state()).bounds.x === before.x && (await state()).bounds.y === before.y, 3000, 50);
        await h("h.setFakeCursor(a)", { x: hand0.x + 360, y: hand0.y + 200 });
        await sleep(300);
        st = await state();
        check(st.bounds.x === before.x && st.bounds.y === before.y, `a window that moved by itself while the button was down: she goes with the window only (x ${st.bounds.x})`);
        await h("h.setFakeButton(null)");
        await h("h.setFakeCursor(null)");

        // ---- narrower: she moves along to what is left; too narrow: she stands up ----
        before = st.bounds;
        const mid0 = middle(st);
        const cut = { ...flung, width: Math.round(mid0 + 30 - flung.x) };
        await setWindows([cut]);
        const along = Math.round(needPx - 30);
        await waitFor(async () => near((await state()).bounds.x, before.x - along, 2), 4000, 50);
        await sleep(600);
        st = await state();
        pg = await page();
        check(near(st.bounds.x, before.x - along, 2) && (await seated()), `the window's end came in to 30 px from her middle: she moves ${along} px along to what is left (x ${before.x} → ${st.bounds.x})`);
        check(near(pg.holdOut.width, cut.width * k, 0.2) && near(pg.span.right, needPx, 3), `and her page has the window as it is now (right end ${pg.span.right} px from her middle)`);

        before = st.bounds;
        await startSampling();
        const narrow = { ...cut, x: Math.round(middle(st) - 50), width: 100 };
        await setWindows([narrow]);
        const up = await waitFor(standing, 8000, 50);
        await waitFor(async () => (await state()).bounds.height === stood.height, 3000, 50);
        await sleep(1200);
        samples = await stopSampling();
        st = await state();
        check(up && (await perchKind()) === "window", "too narrow to sit on: she gets up, and stands on it as before");
        check(await waitLogged("站起来（窗口变窄，坐不下了）"), "the log says why");
        check(
            st.bounds.height === stood.height && st.bounds.width === stood.width && near(middle(st), midOf(before), 1) && st.bounds.y === before.y && near(feetY(st), win.y, 2),
            `her window is the size it was before she sat, she where she was (${JSON.stringify(st.bounds)}, middle ${midOf(before)} → ${middle(st)})`
        );
        const shrink = jumpAtResize(samples);
        check(shrink.n >= 1 && shrink.worst < 3, `…and shrinks without her moving on the screen (${shrink.worst.toFixed(1)} px)`);
        const lastUp = samples.findLastIndex((x) => x.weight > 0.01);
        check(lastUp >= 0 && samples.slice(lastUp + 1).some((x) => x.h !== samples[lastUp].h) && samples[lastUp].h === before.height, "the room under her feet goes only once she is on them");
        // getting up is sitting down backwards: her feet come up onto the window's top, then she straightens on them
        const wayUp = samples.filter((x) => x.phase === "rising");
        const onFeet = wayUp.findIndex((x) => x.ik);
        check(
            onFeet >= 3 && wayUp.length - onFeet >= 3 && wayUp.slice(onFeet).every((x) => x.ik) && wayUp.slice(0, onFeet).every((x) => !x.ik),
            `getting up, her feet come up onto the window's top first (${onFeet} frames), then she straightens on them (${wayUp.length - onFeet} frames)`
        );
        check(near(await degrees(), 10, 1) && readConfig().rotation === 10 && !(await page()).turning, `she faces the way she did before she sat (${(await degrees()).toFixed(1)}°, saved ${readConfig().rotation})`);
        const ikOn = await p("return p.stage.model.runtimeBones.filter((b) => /足ＩＫ|つま先ＩＫ/.test(b.name) && b.ikSolverIndex >= 0).map((b) => p.stage.model.ikSolverStates[b.ikSolverIndex])");
        check(ikOn.every((v) => v === 1) && (await page()).holdOut === null, "her legs' IK is back, the window's face is gone from her scene");
        await sleep(3500);
        check((await mind()).state === "off" && (await mind()).why === "narrow" && (await waitLogged("这个窗口顶太窄，她照旧站着")), "on a top too narrow for her she stays standing");

        // ---- wide again: she sits down again, but not while the window is in your hand; closed: she lets go and
        // lands on her feet ----
        const wide = { ...narrow, x: narrow.x - 300, width: 700 };
        const holdAt = { x: wide.x + 200, y: wide.y + 12 };
        await h("h.setFakeCursor(a)", holdAt);
        await h("h.setFakeButton(false)");
        await setWindows([wide]);
        // (taken in hand: the button goes down, the window and the pointer go 20 px together, then are held still)
        await h("h.setFakeButton(true)");
        await h("h.setFakeCursor(a)", { x: holdAt.x + 20, y: holdAt.y });
        await setWindows([{ ...wide, x: wide.x + 20 }]);
        await sleep(3000);
        check((await mind()).state === "off" && (await standing()), `the window wide again but in your hand: she does not sit down on it meanwhile (${(await mind()).state})`);
        await h("h.setFakeButton(false)");
        await setWindows([{ ...wide, x: wide.x + 20 }]);
        const again = await waitFor(seated, 10_000, 50);
        check(again, `let go of it, she sits down again by herself (${(await page()).pose})`);
        await h("h.setFakeButton(null)");
        await h("h.setFakeCursor(null)");
        await sleep(400);
        await startSampling();
        await setWindows([]);
        const landed = await waitFor(async () => (await perchKind()) === "ground" && !(await state()).falling, 6000, 50);
        await waitFor(async () => (await state()).bounds.height === stood.height && (await page()).hung === 0, 4000, 50);
        await sleep(1200);
        samples = await stopSampling();
        st = await state();
        pg = await page();
        check(landed && near(feetY(st), ground, 2) && st.bounds.height === stood.height, `the window closed: she drops to the bottom of the screen and stands (feet ${feetY(st).toFixed(1)} vs ${ground}, window ${st.bounds.height} px tall)`);
        check(samples.some((x) => x.phase === "dropping") && samples.some((x) => x.hung > 0) && pg.phase === "off" && pg.hung === 0 && pg.drop === 0, "her legs let go of the pose and hung under her on the way");
        check((await mind()).state === "off" && !(await mind()).room && (await waitLogged("松开坐姿，腿垂下来")), "nothing is left of her sitting");
        const drawn = await p("const b = p.ledge.debug.bonesAt(['左足首', '右足首', '頭']); return b");
        check(near(drawn["左足首"][1], drawn["右足首"][1], 0.3) && drawn["頭"][1] > 14 * s, `she stands straight (ankles ${drawn["左足首"][1].toFixed(2)} / ${drawn["右足首"][1].toFixed(2)}, head ${drawn["頭"][1].toFixed(1)})`);
        check(near(await degrees(), 10, 1) && readConfig().rotation === 10, "turned the way she was");

        // ---- a window too low for her legs ----
        const low = { id: 62, x: area.x + 100, y: ground - Math.round(info.legs / k) + 40, width: 800, height: Math.round(info.legs / k) - 40 };
        await setWindows([low]);
        await petTo(low.x + 300 + w / 2, low.y - st.bounds.height - 40);
        await sleep(100);
        await h("h.startFall()");
        await waitFor(async () => (await perchKind()) === "window", 5000);
        await sleep(4500);
        check((await perchKind()) === "window" && (await mind()).state === "off" && (await mind()).why === "low" && (await waitLogged("离屏幕底太近，放不下腿，她照旧站着")), "on a window too close to the bottom of the screen for her legs she stays standing");

        // ---- the menu: 站着 / 坐窗沿 ----
        // (on the right: under xvfb the real mouse rests in the middle of the screen, and inside her window it would
        // answer for the pretend one)
        const high = { id: 63, x: area.x + area.width - 680, y: ground - 430, width: 660, height: 430 };
        await setWindows([high]);
        await sleep(300);
        await petTo(high.x + 250 + w / 2, 0);
        await sleep(100);
        // (sitting down is her own doing: a word about it only when she has said nothing for a while; the window that
        // closed under her got a word a moment ago)
        await sleep(Math.max(0, 21_000 - (Date.now() - (await h("return h.presets.lastLineAt()")))));
        await h("h.ledge.talk(true)");
        said0 = await lastReaction();
        await h("h.startFall()");
        await waitFor(async () => (await perchKind()) === "window", 5000);
        check(await waitFor(seated, 10_000, 50), "on a window high enough she sits down");
        await waitFor(async () => (await perchLines(said0)).length > 0, 2000, 100);
        lines = await perchLines(said0);
        check(lines.length === 1 && lines[0][0] === "sit" && lines[0][1] === "line" && /^perch\.sit\.\d+$/.test(lines[0][2]), `having sat down by herself she says so (${JSON.stringify(lines)})`);
        await h("h.ledge.talk(false)");
        await sleep(2500);
        check(await h("return h.ledge.menuClick(a)", "站着"), "「站着」 picked in the menu");
        check((await waitFor(standing, 8000, 50)) && readConfig().onWindow === "stand", `she gets up, and it is saved (${readConfig().onWindow})`);
        await sleep(4000);
        check((await mind()).state === "off" && (await perchKind()) === "window", "with 「站着」 she stays standing on the window");
        await h("return h.ledge.menuClick(a)", "坐窗沿");
        check((await waitFor(seated, 10_000, 50)) && readConfig().onWindow === "edge", `「坐窗沿」: she sits down again (${readConfig().onWindow})`);
        await h("return h.ledge.menuClick(a)", "随她");
        check((await h("return h.ledge.menu()")).find((m) => m.checked)?.label === "随她" && (await seated()), "「随她」 again: she stays as she is");

        // ---- the mouse ----
        st = await state();
        const lineY = Math.round(await p("return p.ledge.clickLine()"));
        const chest = { x: Math.round(st.bounds.width / 2), y: lineY - Math.round(6 * s / k) };
        // a spot on her legs below the line
        const leg = await p(
            `for (let y = a.line + 30; y < window.innerHeight - 10; y += 6) for (let dx = 0; dx < 140; dx += 4) for (const x of [a.mid + dx, a.mid - dx]) if (p.onHer(x, y)) return { x, y }; return null`,
            { line: lineY, mid: Math.round(st.bounds.width / 2) }
        );
        const body = (await p("return p.onHer(a.x, a.y)", chest)) ? chest : await p(`for (let y = a.line - 40; y > 40; y -= 6) for (let dx = 0; dx < 100; dx += 4) for (const x of [a.mid + dx, a.mid - dx]) if (p.onHer(x, y)) return { x, y }; return null`, { line: lineY, mid: chest.x });
        check(!!leg && !!body, `a spot on her legs under the line and one on her body above it (${JSON.stringify(leg)}, ${JSON.stringify(body)})`);
        await h("h.setFakeCursor(a)", { x: st.bounds.x + leg.x, y: st.bounds.y + leg.y });
        await sleep(400);
        check((await state()).ignoringMouse === true && (await p("return p.ledge.overLegs(a)", leg)), "the mouse on her hanging legs goes through to the window under her");
        await h("h.setFakeCursor(a)", { x: st.bounds.x + body.x, y: st.bounds.y + body.y });
        await sleep(400);
        check((await state()).ignoringMouse === false && !(await p("return p.ledge.overLegs(a)", body)), "on her body it is hers");
        // a click: she stays seated
        await run.pet.mouse.move(body.x + 2, body.y);
        await run.pet.mouse.move(body.x, body.y);
        await sleep(100);
        await run.pet.mouse.click(body.x, body.y);
        await sleep(1800);
        check((await seated()) && (await perchKind()) === "window", "a click on her leaves her sitting");
        // picked up: her legs let go, she is carried as always
        const from = (await state()).bounds;
        const satAs = (await page()).pose;
        await h("h.ledge.talk(true)");
        const saidBack = await lastReaction();
        await run.pet.mouse.move(body.x + 2, body.y);
        await run.pet.mouse.move(body.x, body.y);
        await sleep(100);
        await startSampling();
        await run.pet.mouse.down();
        // (her page tells the main process between two of its frames: the mouse moves on only once it is known there,
        // or she would be taken hold of at a later point of the way than the press)
        await waitFor(async () => (await state()).dragging, 3000, 20);
        for (let i = 1; i <= 10; i++) {
            await h("h.setFakeCursor(a)", { x: from.x + body.x + 5 * i, y: from.y + body.y - 12 * i });
            await run.pet.mouse.move(body.x + i, body.y - 3 * i);
            await sleep(40);
        }
        await sleep(600);
        const carried = await state();
        pg = await page();
        check(carried.dragging && near(carried.bounds.x, from.x + 50, 2) && near(carried.bounds.y, from.y - 120, 2), `pressed on her body and dragged: her window follows the mouse (${carried.bounds.x}, ${carried.bounds.y})`);
        check(pg.phase === "off" && pg.hung > 3 * s && (await mind()).state === "off" && (await p("return p.motion.held")) > 0.3, `she lets go of the edge and hangs from your hand, her legs under her (hung ${pg.hung.toFixed(1)}, held ${(await p("return p.motion.held")).toFixed(2)})`);
        // let go there, her legs still in front of the window (not lifted clear of it): she is back on its edge
        await run.pet.mouse.up();
        const back = await waitFor(seated, 5000, 30);
        await sleep(400);
        samples = await stopSampling();
        st = await state();
        pg = await page();
        check(back && (await perchKind()) === "window" && near(feetY(st), high.y, 2) && near(st.bounds.x, from.x + 50, 2), `let go with her legs still in front of the window: she comes down on its edge and sits again (line ${feetY(st).toFixed(1)} vs ${high.y}, x ${st.bounds.x})`);
        const lifted = samples.findIndex((x) => x.hung > 0);
        check(lifted > 0 && samples.some((x) => x.phase === "dropping") && samples.slice(lifted).every((x) => x.h === from.height) && !samples.slice(lifted).some((x) => x.phase === "off" && x.hung === 0), "the pose let go over a moment and came back the same way: she never stood on the window in between, her window kept the room for her legs");
        // (the way she sat when she was picked up; the window's face is there for her clothes at once, their seat comes up under her)
        check(pg.hung === 0 && pg.drop === 0 && pg.holdOut !== null && pg.pose === satAs && (await mind()).pose === satAs && (await waitLogged("直接坐回窗沿")), `she sits the way she sat (${pg.pose}, before ${satAs})`);
        const wayBack = samples.slice(lifted).filter((x) => x.phase === "sitting");
        check(wayBack.length > 0 && wayBack.every((x) => x.holdOut) && (!pg.bodies.wall || wayBack.every((x) => x.wall)), `the window's face is there from the moment she is let go, for you and for her clothes (${wayBack.length} frames on her way back${pg.bodies.wall ? "" : "; this model has no loose clothes"})`);
        const b2 = await bones(["左足", "右足"]);
        check(near(b2["左足"][1], spec[pg.pose].up * s, 0.12 * s) && near(b2["右足"][1], spec[pg.pose].up * s, 0.12 * s), `her hips on the line (${(b2["左足"][1] / s).toFixed(2)} / ${(b2["右足"][1] / s).toFixed(2)})`);
        const hipBack = (b2["左足"][2] + b2["右足"][2]) / 2;
        check(near(hipBack, spec[pg.pose].back * s, 0.3 * s), `…at the front of the edge, where that way of sitting has her (hips ${(hipBack / s).toFixed(2)} behind the edge)`);
        // (once she has said what she had to say about being picked up)
        await waitFor(async () => (await perchLines(saidBack)).length > 0, 6000, 100);
        lines = await perchLines(saidBack);
        check(lines.length === 1 && lines[0][0] === "back" && lines[0][1] === "line" && /^perch\.back\.\d+$/.test(lines[0][2]), `put back on the edge, she has a word about that (${JSON.stringify(lines)})`);
        await h("h.ledge.talk(false)");
        await sleep(2500);
        // pulled down in front of the window and let go: nothing to sit on, she drops to the bottom of the screen
        await sleep(500);
        const from2 = (await state()).bounds;
        await h("h.setFakeCursor(a)", { x: from2.x + body.x, y: from2.y + body.y });
        await sleep(300);
        await run.pet.mouse.move(body.x + 2, body.y);
        await run.pet.mouse.move(body.x, body.y);
        await sleep(100);
        await run.pet.mouse.down();
        // (her page tells the main process between two of its frames: the mouse moves on only once it is known there,
        // or she would be taken hold of at a later point of the way than the press)
        await waitFor(async () => (await state()).dragging, 3000, 20);
        for (let i = 1; i <= 10; i++) {
            await h("h.setFakeCursor(a)", { x: from2.x + body.x, y: from2.y + body.y + 6 * i });
            await run.pet.mouse.move(body.x, body.y + 2 * i);
            await sleep(40);
        }
        await sleep(500);
        check((await state()).dragging && near((await state()).bounds.y, from2.y + 60, 2) && (await page()).hung > 0, "picked up again and pulled 60 px down in front of the window");
        await run.pet.mouse.up();
        const fell = await waitFor(async () => (await perchKind()) === "ground" && !(await state()).falling && (await page()).hung === 0 && (await state()).bounds.height === stood.height, 6000, 50);
        await sleep(600);
        st = await state();
        check(fell && near(feetY(st), ground, 2) && (await standing()), `let go there she slides down in front of it to the bottom of the screen, on her feet (feet ${feetY(st).toFixed(1)} vs ${ground})`);
        await h("h.setFakeCursor(a)", { x: area.x + 5, y: area.y + 5 });
        // back up on the window for the rest
        await petTo(high.x + 250 + w / 2, 0);
        await sleep(100);
        await h("h.startFall()");
        await waitFor(async () => (await perchKind()) === "window", 5000);
        check(await waitFor(seated, 10_000, 50), "put on the window again she sits down after a moment");
        await h("h.setFakeCursor(a)", { x: area.x + 5, y: area.y + 5 });

        // ---- a walk: on her feet first ----
        st = await state();
        const target = st.bounds.x - 180;
        await startSampling();
        const walked = await h("return h.walk.to(a)", target);
        samples = await stopSampling();
        st = await state();
        check(walked === true && near(st.bounds.x, target, 3), `asked to walk along the window she gets there (x ${st.bounds.x}, wanted ${target})`);
        const steps = samples.filter((x) => x.walking);
        check(steps.length > 3 && steps.every((x) => x.phase === "off" && x.weight === 0), `she got on her feet first: no step taken sitting (${steps.length} frames walking)`);
        check(await waitLogged("站起来（要走动"), "the log says she got up for the walk");
        check(await waitFor(seated, 12_000, 50), "where she stops she sits down again");

        // ---- walking up to you: from where she sits ----
        st = await state();
        await startSampling();
        const visit = await h("return h.walk.approach(a)", "greet");
        samples = await stopSampling();
        check(visit === true && samples.some((x) => x.visiting) && samples.every((x) => x.phase === "seated"), `「过来一点」 while she sits: she does it from the edge, seated all the way (${samples.filter((x) => x.visiting).length} frames)`);
        check(JSON.stringify((await state()).bounds) === JSON.stringify(st.bounds) && (await seated()), "her window stays as it is");

        // ---- conducting: where she sits ----
        await sleep(500);
        await startSampling();
        await h("h.idle.ask(a)", "builtin:conduct-short");
        await waitFor(async () => String(await p("return p.idle.debug.playing()")).includes("conduct"), 3000, 50);
        await waitFor(async () => !String(await p("return p.idle.debug.playing()")).includes("conduct"), 15_000, 100);
        samples = await stopSampling();
        const conducted = samples.filter((x) => String(x.playing).includes("conduct"));
        check(conducted.length > 5 && conducted.every((x) => x.phase === "seated") && Math.max(...conducted.map((x) => Math.max(x.cond.L, x.cond.R))) > 0.8, `抬手指挥 plays where she sits, the arm it raises leaving the pose for it (${conducted.length} frames, arm ${Math.max(...conducted.map((x) => Math.max(x.cond.L, x.cond.R))).toFixed(2)})`);
        check(await seated(), "and she sits on after it");

        // ---- a standing gesture from the menu: she gets up for it ----
        await startSampling();
        await h("h.idle.ask(a)", "gesture:小动作/看手.vmd");
        const played = await waitFor(async () => String(await p("return p.idle.debug.playing()")).includes("看手"), 8000, 50);
        samples = await stopSampling();
        check(played && (await page()).phase === "off" && (await waitLogged("先站起来再做")), "a standing gesture picked from the menu: she gets up, then does it");
        await waitFor(async () => (await p("return p.idle.debug.playing()")) === null || !String(await p("return p.idle.debug.playing()")).includes("看手"), 8000, 100);
        check(await waitFor(seated, 15_000, 50), "then she sits down again");

        // ---- hidden: she lets go; shown: she sits again ----
        st = await state();
        await h("h.hide()");
        await waitFor(async () => (await state()).hidden && !(await state()).visible, 5000);
        await sleep(500);
        check((await mind()).state === "off" && !(await mind()).room && (await page()).phase === "off", "hidden, she is off the edge");
        await h("h.show()");
        await waitFor(async () => (await state()).visible, 5000);
        check(await waitFor(seated, 12_000, 50), "shown again she sits down again");

        // ---- a dance: down to the bottom of the screen first ----
        await startSampling();
        await h("h.idle.ask(a)", "big:跳舞/走来走去.vmd");
        const dancing = await waitFor(async () => String(await p("return p.idle.debug.playing()")).includes("走来走去"), 12_000, 50);
        samples = await stopSampling();
        // (her window is resized for the dance as it starts, and where her feet are in it can be a moment behind: seen
        // once 127 px off in the frame the dance began, on the ground all the same)
        await waitFor(async () => near(feetY(await state()), ground, 2), 2000, 50);
        st = await state();
        check(dancing && (await perchKind()) === "ground" && near(feetY(st), ground, 2), `asked to dance while she sits: she hops down in front of the window to the bottom of the screen, then dances (feet ${feetY(st).toFixed(1)} vs ${ground})`);
        check(samples.filter((x) => String(x.playing).includes("走来走去")).every((x) => x.phase === "off") && (await mind()).state === "off", "not a step of it on the window");
        check((await waitLogged("先跳下窗口")) && !logged("没能跳到屏幕底"), "the log says so");
        await p("p.idle.interrupt()");
        await sleep(1500);

        // ---- a window as low as she can sit on: hanging straight from your hand her legs reach the bottom of the screen ----
        const lowest = { id: 64, x: area.x + area.width - 680, y: ground - Math.round(info.legs / k) - 12, width: 660, height: Math.round(info.legs / k) + 12 };
        await setWindows([lowest]);
        await sleep(300);
        await petTo(lowest.x + 250 + w / 2, 0);
        await sleep(100);
        await h("h.startFall()");
        await waitFor(async () => (await perchKind()) === "window", 5000);
        check(await waitFor(seated, 10_000, 50), "on the lowest window that has room for her legs she sits down");
        await sleep(1500);
        st = await state();
        const lineLow = Math.round(await p("return p.ledge.clickLine()"));
        const satLow = (await page()).pose;
        const bodyLow = await p(`for (let y = a.line - 40; y > 40; y -= 6) for (let dx = 0; dx < 100; dx += 4) for (const x of [a.mid + dx, a.mid - dx]) if (p.onHer(x, y)) return { x, y }; return null`, { line: lineLow, mid: Math.round(st.bounds.width / 2) });
        const from3 = st.bounds;
        await h("h.setFakeCursor(a)", { x: from3.x + bodyLow.x, y: from3.y + bodyLow.y });
        await sleep(400);
        await run.pet.mouse.move(bodyLow.x + 2, bodyLow.y);
        await run.pet.mouse.move(bodyLow.x, bodyLow.y);
        await sleep(100);
        await run.pet.mouse.down();
        await waitFor(async () => (await state()).dragging, 3000, 20);
        for (let i = 1; i <= 10; i++) {
            await h("h.setFakeCursor(a)", { x: from3.x + bodyLow.x, y: from3.y + bodyLow.y - 6 * i });
            await run.pet.mouse.move(bodyLow.x, bodyLow.y - 2 * i);
            await sleep(40);
        }
        await sleep(600);
        st = await state();
        pg = await page();
        // (her seat is 60 px over the edge, her feet nearer than that to the bottom of the screen)
        check(st.dragging && pg.hung > 0 && near(st.bounds.y, from3.y - 60, 2) && ground - feetY(st) < 60 && ground - feetY(st) > 0, `picked up 60 px from it, her feet hang ${Math.round(ground - feetY(st))} px over the bottom of the screen`);
        await run.pet.mouse.up();
        const backLow = await waitFor(seated, 5000, 30);
        await sleep(400);
        st = await state();
        check(backLow && (await perchKind()) === "window" && near(feetY(st), lowest.y, 2) && (await mind()).pose === satLow, `let go there: her feet are at the bottom of the screen first, and the edge takes her back all the same, the way she sat (line ${feetY(st).toFixed(1)} vs ${lowest.y}, on ${await perchKind()}, ${(await mind()).pose})`);
        await h("h.setFakeCursor(a)", { x: area.x + 5, y: area.y + 5 });

        await setWindows([]);
        await sleep(1000);
        check(run.errors.length === 0, `no renderer errors while she sat on windows${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    } finally {
        await run.app.close();
    }
}
