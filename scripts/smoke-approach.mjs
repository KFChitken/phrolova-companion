// Smoke test of her walking up to you (part of `npm run smoke`): a model with legs and a face, the synthetic walk as
// 走路.vmd, 开心.vmd and 快走.vmd in her idle folder's 走路 folder.
//   asked (「过来一点」): she turns to face you, her window grows once to hold the walk without her moving in it (her
//   feet stay where they were on the screen), the view closes in around her eyes while her happy walk plays, she
//   arrives as big as planned with her eyes on the eye line, shows the visit's face (卖萌: the wink), turns away,
//   walks back, turns back the way she faced (not saved), and her window is exactly as it was
//   盯着你: the closest one, the bottom of the window cuts her just under the chest
//   talking to her as she stands there: words in the bar hold her, the bar left open with nothing in it doesn't;
//   held too long, the main process asks her to walk back and she does (her side of the visit ends too)
//   on a window's top she does it where she is: no zoom, the window stays as it is
//   hidden while near: back at once, the window as it was
//   the menu has 「过来一点」 with her five; walking (and the walking menu) waits while she is near
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export async function approachSmoke({ launch, check, sleep, near, configPath, work, idleDir, makeTestModel, makeHomeMotions, shots }) {
    console.log("Walking up to you");
    const motions = join(work, "approach-motions");
    makeHomeMotions(motions);
    mkdirSync(join(idleDir, "走路"), { recursive: true });
    copyFileSync(join(motions, "走路.vmd"), join(idleDir, "走路", "走路.vmd"));
    copyFileSync(join(motions, "走路.vmd"), join(idleDir, "走路", "开心.vmd"));
    copyFileSync(join(motions, "走路.vmd"), join(idleDir, "走路", "快走.vmd"));
    const model = join(work, "approach-model", "走近.pmx");
    mkdirSync(join(work, "approach-model"), { recursive: true });
    makeTestModel(model, { legs: true, face: true, ikParents: true });
    writeFileSync(configPath, JSON.stringify({ models: [{ name: "走近", path: model }], currentModel: model, renderStyle: "mmd", rotation: 10 }, null, 2));
    const readConfig = () => JSON.parse(readFileSync(configPath, "utf8"));

    const run = await launch({ PHROLOVA_FAKE_CHAT: "1" });
    const h = (fn, arg) => run.app.evaluate((_e, [body, a]) => new Function("h", "a", body)(globalThis.__phrolovaMain, a), [fn, arg]);
    const p = (fn, arg) => run.pet.evaluate(([body, a]) => new Function("p", "a", body)(window.__phrolova, a), [fn, arg]);
    const state = () => h("return h.state()");
    const wrap = (d) => ((((d + 180) % 360) + 360) % 360) - 180;
    const degrees = async () => wrap(await p("return (-p.motion.yaw * 180) / Math.PI"));
    const waitFor = async (test, ms = 8000, every = 100) => {
        for (let t = 0; t < ms; t += every) {
            if (await test()) return true;
            await sleep(every);
        }
        return !!(await test());
    };
    // what the page draws, every frame: the camera, the window, her turn, the motion playing, the wink, and
    // where her left eye lands on the screen
    const startSampling = () =>
        p(`
            const s = (window.__approachSamples = []);
            const V = p.stage.camera.position.constructor;
            const eye = p.stage.model.runtimeBones.find((b) => b.name === "左目");
            const tmp = new V();
            // her right hand, in her own space (she faces -Z there whichever way she is turned)
            const hb = (n) => p.stage.model.runtimeBones.find((b) => b.name === n);
            const hand = ["右ひじ", "右手首", "右人指１", "右小指１", "右中指１", "右中指３", "右腕", "左腕", "左手首"].map(hb);
            const at = (b) => b.getWorldTranslationToRef(new V());
            const handNow = () => {
                if (hand.some((b) => !b)) return null;
                const [el, wr, ix, lt, m1, m3, rs, ls, lw] = hand.map(at);
                const fore = wr.subtract(el).normalize();
                // the palm's side: −(fingers × index→little), as hello.ts reads it at rest
                const palm = V.Cross(m3.subtract(m1), lt.subtract(ix)).scale(-1).normalize();
                // how far behind her shoulders her wrists are (both)
                return { up: fore.y, facing: -palm.z, behind: Math.min(wr.z - rs.z, lw.z - ls.z) };
            };
            // after each frame is drawn: the camera and the window size it was drawn for
            window.__approachSampler = p.stage.scene.onAfterRenderObservable.add(() => {
                const cam = p.stage.camera;
                const dist = -cam.position.z;
                const ppu = window.innerHeight / (2 * dist * Math.tan(cam.fov / 2));
                eye.getWorldTranslationToRef(tmp);
                const w = V.TransformCoordinates(tmp, p.stage.mesh.getWorldMatrix());
                s.push({
                    t: performance.now(),
                    w: window.innerWidth,
                    h: window.innerHeight,
                    sx: window.screenX,
                    sy: window.screenY,
                    ppu,
                    // her left eye in the window (CSS px from its top)
                    eyeRel: window.innerHeight / 2 - (w.y - cam.position.y) * ppu,
                    deg: (((((-p.motion.yaw * 180) / Math.PI + 180) % 360) + 360) % 360) - 180,
                    playing: p.idle.debug.playing(),
                    wink: p.stage.model.morph.getMorphWeight("ウィンク"),
                    active: p.approacher.active,
                    hand: handNow()
                });
            });
        `);
    const stopSampling = () => p("p.stage.scene.onAfterRenderObservable.remove(window.__approachSampler); return window.__approachSamples");
    const visitLog = () => run.logs.filter((l) => l.startsWith("[走近]")).at(-1) ?? "";

    try {
        await waitFor(async () => (await h("return h.walk.perch()")) === "ground", 10_000);
        await h("h.walk.set(a)", { stroll: "off" });
        await h("h.walk.setEnv(a)", { idleSec: 30, quiet: false, hour: 15, fullScreen: false });
        await h("h.idle.set(a)", { look: "never" });
        await sleep(1500);
        const menu = await h("return h.walk.approachMenu()");
        check(menu.includes("随她心情") && ["安静卖萌", "打招呼", "看看你、对你笑", "盯着你", "赌气"].every((l) => menu.includes(l)), `the menu has 「过来一点」 with her five (${menu.join("、")})`);

        // ---- 卖萌: in, a wink, back ----
        let st = await state();
        const before = st.bounds;
        const area = st.workArea;
        const feet = st.bounds.y + st.footOffset;
        await startSampling();
        // a few frames as she stands, before she sets off
        await waitFor(async () => (await p("return window.__approachSamples.length")) >= 5, 3000, 50);
        const visit = h("return h.walk.approach(a)", "cute");
        await waitFor(async () => (await h("return h.walk.approachState()"))?.big, 3000, 50);
        const mid = await h("return h.walk.approachState()");
        const big = mid?.big;
        check(!!big && big.height > before.height && big.width >= before.width, `her window grows to hold the walk (${before.width}×${before.height} → ${big?.width}×${big?.height})`);
        check(!!big && near(big.y + big.height, feet, 2) && big.y >= area.y && big.x >= area.x && big.x + big.width <= area.x + area.width, `its bottom is where her feet are, and it stays on the work area (${JSON.stringify(big)}, feet ${feet})`);
        const walkMenu = (await h("return h.walk.menu(false)")).filter((i) => ["走到另一边", "回自己的位置", "就把这里当她的位置"].includes(i.label));
        check(walkMenu.length > 0 && walkMenu.every((i) => !i.enabled), `walking waits while she comes over (${JSON.stringify(walkMenu)})`);
        const ok = await visit;
        // a frame or two drawn in her own window again
        await waitFor(async () => (await p("return window.__approachSamples.slice(-3)")).every((s) => s.h === before.height), 4000, 100);
        const samples = await stopSampling();
        // where her eye is on the screen: the window's top as the main process set it (window.screenY can lag a move)
        for (const s of samples) s.eyeY = (s.h === big?.height ? big.y : before.y) + s.eyeRel;
        st = await state();
        check(ok === true && !(await h("return h.walk.approachState()"))?.active, "she comes over and goes back");
        check(JSON.stringify(st.bounds) === JSON.stringify(before), `her window is exactly as it was (${JSON.stringify(st.bounds)})`);
        const scaleLogged = Number(/放大到 ([\d.]+) 倍/.exec(run.logs.filter((l) => l.includes("放大到")).at(-1) ?? "")?.[1]);
        const ppu0 = samples[0].ppu;
        const peak = Math.max(...samples.map((s) => s.ppu)) / ppu0;
        check(scaleLogged > 1.15 && near(peak, scaleLogged, scaleLogged * 0.03), `the view closes in as far as planned (${peak.toFixed(2)}×, planned ${scaleLogged}×)`);
        // the moment the window grew: she was drawn where she was (her eyes within a couple of pixels)
        const grow = samples.findIndex((s, i) => i > 0 && s.h !== samples[i - 1].h);
        check(samples[0].h === before.height, `sampled from before she set off (${samples[0].h})`);
        check(grow > 0 && Math.abs(samples[grow].eyeY - samples[grow - 1].eyeY) < 3, `the window grows without her jumping (eyes ${samples[grow - 1]?.eyeY.toFixed(1)} → ${samples[grow]?.eyeY.toFixed(1)})`);
        const shrink = samples.findLastIndex((s, i) => i > 0 && s.h !== samples[i - 1].h);
        const sizes = samples.map((s) => s.h).filter((h, i, all) => i === 0 || h !== all[i - 1]);
        check(shrink > grow && Math.abs(samples[shrink].eyeY - samples[shrink - 1].eyeY) < 3, `…and shrinks back without her jumping (eyes ${samples[shrink - 1]?.eyeY.toFixed(1)} → ${samples[shrink]?.eyeY.toFixed(1)}; window heights ${sizes.join(" → ")}, ${samples.length} frames)`);
        const faced = samples.filter((s) => s.active).map((s) => Math.abs(s.deg));
        check(Math.min(...faced) < 2, `she turns to face you (${Math.min(...faced).toFixed(1)}°)`);
        check(samples.some((s) => Math.abs(Math.abs(s.deg) - 180) < 10), "and turns her back to walk away");
        await waitFor(async () => near(await degrees(), 10, 0.5), 3000);
        await sleep(800);
        check(near(await degrees(), 10, 1) && readConfig().rotation === 10, `back home she faces the way she did, and that is what is saved (${(await degrees()).toFixed(1)}°, saved ${readConfig().rotation})`);
        check(samples.some((s) => s.playing === "walk:happy") && !samples.some((s) => s.playing === "walk:fast"), `a pleased visit: her happy walk there and back (${[...new Set(samples.map((s) => s.playing))].join(", ")})`);
        check(Math.max(...samples.map((s) => s.wink)) > 0.9 && samples.at(-1).wink === 0, `she winks, and the wink is let go after (${Math.max(...samples.map((s) => s.wink)).toFixed(2)})`);
        const behind = samples.filter((s) => s.hand).map((s) => s.hand.behind);
        const behindAfter = await p(`
            const V = p.stage.camera.position.constructor;
            const at = (n) => p.stage.model.runtimeBones.find((b) => b.name === n).getWorldTranslationToRef(new V());
            return Math.min(at("右手首").z - at("右腕").z, at("左手首").z - at("左腕").z);
        `);
        check(behind.length > 0 && Math.max(...behind) > 0.4 && behindAfter < 0.2, `she walks up with her hands behind her back, and lets them down after (${Math.max(...behind).toFixed(2)} → ${behindAfter.toFixed(2)})`);
        await sleep(1500);

        // ---- 盯着你: the closest, just the chest up ----
        await startSampling();
        const stare = h("return h.walk.approach(a)", "stare");
        await waitFor(async () => (await h("return h.walk.approachState()"))?.big, 3000, 50);
        // arrived: the view stops growing
        await waitFor(async () => {
            const s = await p("return window.__approachSamples.slice(-8)");
            return s.length === 8 && s[0].ppu > ppu0 * 1.5 && Math.abs(s[7].ppu - s[0].ppu) < 1e-6;
        }, 12_000, 100);
        if (shots) await run.pet.screenshot({ path: join(shots, "approach-stare.png") });
        const there = (await p("return window.__approachSamples.at(-1)")) ?? {};
        const bigStare = (await h("return h.walk.approachState()"))?.big;
        there.eyeY = (there.h === bigStare?.height ? bigStare.y : before.y) + there.eyeRel;
        there.sy = there.h === bigStare?.height ? bigStare.y : before.y;
        const room = area.y + area.height - area.y;
        const eyeLine = feet - 0.58 * (feet - area.y);
        check(near(there.eyeY, eyeLine, room * 0.03), `close up her eyes are on the eye line (${there.eyeY?.toFixed(0)}, line ${eyeLine.toFixed(0)})`);
        check(there.sy + there.h <= feet + 2, "and the window ends at the line her feet were on: her legs walk out of it");
        await stare;
        const stareSamples = await stopSampling();
        check(stareSamples.some((s) => s.playing === "walk:fast") && !stareSamples.some((s) => s.playing === "walk:happy"), `a cross one: her quick walk (${[...new Set(stareSamples.map((s) => s.playing))].join(", ")})`);
        st = await state();
        check(JSON.stringify(st.bounds) === JSON.stringify(before), "back home after the stare, her window as it was");
        await sleep(1500);

        // ---- a cross one while you talk to her: the chat holds her, the open bar alone doesn't (Breeze 2026-12-14:
        // talking to her as she stood there staring, she never walked back), and asked to go back she does ----
        const upClose = () => waitFor(async () => (await p("return p.approacher.phase")) === "there", 15_000, 100);
        const typeText = (text) => run.pet.evaluate((t) => (document.getElementById("chat-text").value = t), text);
        const talked = h("return h.walk.approach(a)", "stare");
        let talkedDone = null;
        void talked.then((ok) => (talkedDone = ok));
        check(await upClose(), "staring, she has come up close");
        await p("p.chatUi.input.open()");
        await typeText("你在生什么气");
        await sleep(6000);
        check((await p("return p.approacher.phase")) === "there", "while you type to her she stays");
        // sent: the bar is empty and stays open, as it does after a message
        await typeText("");
        const typedAt = Date.now();
        await waitFor(async () => talkedDone !== null, 30_000, 200);
        const stayed = (Date.now() - typedAt) / 1000;
        check(talkedDone === true && stayed > 12 && stayed < 26, `the bar left open with nothing in it, she walks back after a while (${stayed.toFixed(1)} s after your last word)`);
        check((await p("return p.chatUi.input.isOpen()")) && JSON.stringify((await state()).bounds) === JSON.stringify(before), "the bar still open, her window as it was");
        await p("p.chatUi.input.close()");
        await sleep(1500);

        const sulk = h("return h.walk.approach(a)", "sulk");
        let sulkDone = null;
        void sulk.then((ok) => (sulkDone = ok));
        check(await upClose(), "sulking, she has come up close");
        await p("p.chatUi.input.open()");
        await typeText("别生气了嘛");
        await sleep(1000);
        // held too long (as if two minutes had gone by): she is asked to walk back, and does, not just her window
        const asked = Date.now();
        await h("h.walk.approachOverdue()");
        await waitFor(async () => sulkDone !== null, 15_000, 200);
        check(sulkDone === true && Date.now() - asked < 12_000, `asked to go back while you are still typing, she walks back (${((Date.now() - asked) / 1000).toFixed(1)} s)`);
        // (her side lets go once her window is small again and her face has faded back: well under 2 s)
        const ended = await waitFor(async () => !(await p("return p.approacher.active")), 3000, 100);
        check(ended && JSON.stringify((await state()).bounds) === JSON.stringify(before), "her visit is over on her side too, her window as it was");
        await typeText("");
        await p("p.chatUi.input.close()");
        await sleep(1500);

        // ---- hidden while she is near: back at once ----
        const smile = h("return h.walk.approach(a)", "smile");
        await waitFor(async () => (await h("return h.walk.approachState()"))?.big, 3000, 50);
        await sleep(800);
        await h("h.hide()");
        check((await smile) === false && !(await h("return h.walk.approachState()"))?.active, "hiding her ends the visit");
        st = await state();
        check(JSON.stringify(st.bounds) === JSON.stringify(before), "and her window is as it was at once");
        await sleep(2000);
        await h("h.show()");
        await waitFor(async () => !(await p("return p.approacher.active")), 3000);
        await sleep(1500);
        check(!(await p("return p.approacher.active")) && !String(await p("return p.idle.debug.playing()")).startsWith("walk:"), "shown again, she is standing where she was");

        // ---- on a window's top: where she is ----
        const w = before.width;
        const win = { id: 88, x: area.x + 150, y: area.y + area.height - 420, width: Math.round(w * 2.2), height: 420 };
        await h("h.setFakeWindows(a)", [win]);
        await run.app.evaluate(({ BrowserWindow }, x) => BrowserWindow.getAllWindows().find((b) => b.getTitle() === "弗洛洛").setPosition(x, 0), win.x + Math.round(win.width / 2 - w / 2));
        await sleep(100);
        await h("h.startFall()");
        await waitFor(async () => (await h("return h.walk.perch()")) === "window", 5000);
        await sleep(1500);
        const onWin = (await state()).bounds;
        await startSampling();
        const inPlace = await h("return h.walk.approach(a)", "greet");
        const s2 = await stopSampling();
        check(inPlace === true && s2.every((s) => s.h === onWin.height && s.w === onWin.width), "on a window's top she does it where she is: the window doesn't change");
        check(s2.every((s) => Math.abs(s.ppu - s2[0].ppu) < 1e-6) && !s2.some((s) => s.playing === "walk:near"), "no zoom, no walking");
        check(s2.some((s) => s.active && Math.abs(s.deg) < 2), "she turns to you there");
        // the hello: her forearm up and her palm to you (the first version held the hand at her chest, the forearm
        // pointing at you, and showed you the back of her hand)
        const hands = s2.filter((s) => s.hand).map((s) => s.hand);
        const raised = hands.filter((x) => x.up > 0.8);
        check(raised.length > 5 && Math.max(...raised.map((x) => x.facing)) > 0.85, `she says hello with her forearm up and her palm to you (up ${Math.max(...hands.map((x) => x.up)).toFixed(2)}, palm ${Math.max(...raised.map((x) => x.facing), -1).toFixed(2)})`);
        await h("h.setFakeWindows(a)", []);
        await sleep(1500);
        check(run.errors.length === 0, `no renderer errors while she came over${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
        void visitLog;
    } finally {
        await run.app.close();
    }
}
