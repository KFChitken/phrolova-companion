// Smoke test of her walking on the desktop (part of `npm run smoke`): a model with legs, a synthetic 走路.vmd in her
// idle folder's 走路 folder.
//   asked to walk: she turns mostly sideways, her walking motion plays, the window moves at her pace along the bottom
//   of the screen and the scene feels it (hair and skirt), she stops on the spot, turns back the way she faced, and
//   that turn is not saved; how far she swings out walking is remembered (room for a skirt) and her window is as
//   wide as before once she stands; the lane keeps her middle inside the screen
//   stopped: a click on her (halt), and being hidden, stop her where she is
//   her own spot: where she was put down; the 「走动」 menu sends her to the other side and back to it
//   strolls: due, they wait for a pause, not in a meeting, not at night, not with a full-screen app in front; a
//   stroll stays near her spot
//   stepping aside: the mouse busy behind her (not on her) for two seconds, and back once it has gone
//   on a window's top: she stays on it on her own; sent further, she walks to its edge, hops down and goes on
//   bedtime: she walks to the middle of the screen
//   coming to find you: 1.5 hours at the computer without her, she walks beside the mouse and looks at you; ignored
//   for 5 minutes she walks back and is told so in the next chat; noticed, nothing is held against you
//   her replies' 〔走过来〕〔走开〕, speaking first and hearing her name walk her; poked until she turns away she steps
//   away first and back after; her mood (set in her tags) takes her to the far end (2) or off the screen (3), and the
//   menu bar calls her back
//   her walks: the usual one, the quick one while she is put out (her mood's tone), the happy one while pleased
//   the rights page has 「她会走动」, saved to the config
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { askedSince } from "./smoke-requests.mjs";

export async function walkSmoke({ launch, check, sleep, near, configPath, readConfig, work, idleDir, makeTestModel, makeHomeMotions, shots }) {
    console.log("Walking on the desktop");
    const motions = join(work, "walk-motions");
    makeHomeMotions(motions);
    mkdirSync(join(idleDir, "走路"), { recursive: true });
    copyFileSync(join(motions, "走路.vmd"), join(idleDir, "走路", "走路.vmd"));
    // her other walks: quick (put out, in a hurry) and happy; the same steps here, told apart by name
    copyFileSync(join(motions, "走路.vmd"), join(idleDir, "走路", "快走.vmd"));
    copyFileSync(join(motions, "走路.vmd"), join(idleDir, "走路", "开心.vmd"));
    const legs = join(work, "walk-model", "有腿.pmx");
    mkdirSync(join(work, "walk-model"), { recursive: true });
    makeTestModel(legs, { legs: true, ikParents: true });
    writeFileSync(configPath, JSON.stringify({ models: [{ name: "有腿", path: legs }], currentModel: legs, renderStyle: "mmd", rotation: 10 }, null, 2));

    const run = await launch({ PHROLOVA_FAKE_CHAT: "1" });
    const h = (fn, arg) => run.app.evaluate((_e, [body, a]) => new Function("h", "a", body)(globalThis.__phrolovaMain, a), [fn, arg]);
    const p = (fn, arg) => run.pet.evaluate(([body, a]) => new Function("p", "a", body)(window.__phrolova, a), [fn, arg]);
    const state = () => h("return h.state()");
    const walkState = () => h("return h.walk.state()");
    const degrees = () => p("return (-p.motion.yaw * 180) / Math.PI");
    const waitFor = async (test, ms = 8000, every = 100) => {
        for (let t = 0; t < ms; t += every) {
            if (await test()) return true;
            await sleep(every);
        }
        return !!(await test());
    };
    // Her picture as she stands now, for reading its pixels (p.onHer): the canvas has her window's size, and she has
    // been drawn at it a few frames running without turning or the scene following the window any more. Her window
    // gives back the room for her skirt a moment after p.walker.roomOn goes false, and for a frame or two after it
    // shrinks the canvas still holds the wider picture, so p.onHer reads the wrong place in it; and her turn back and
    // the scene catching up with the window go by frames, while p.walker.turning ends on the clock. A spot "beside
    // her" found too early can be on her arm once she is drawn as she stands, and the mouse there never counts as
    // behind her (smoke ⑲)
    const drawnAsIs = async () => {
        await waitFor(async () => {
            const width = (await state()).bounds?.width;
            return p(
                "const e = p.stage.engine, k = e.getHardwareScalingLevel(); return innerWidth === a && Math.abs(e.getRenderWidth() * k - innerWidth) <= 1 && Math.abs(e.getRenderHeight() * k - innerHeight) <= 1",
                width
            );
        }, 5000, 50);
        await p(`return new Promise((resolve) => {
            const after = p.stage.scene.onAfterRenderObservable;
            const mover = p.stage.scene.getTransformNodeByName("mover");
            let last = null;
            let still = 0;
            const o = after.add(() => {
                const now = [p.motion.yaw, mover.position.x, mover.position.y];
                still = last && now.every((v, i) => Math.abs(v - last[i]) < 1e-3) ? still + 1 : 0;
                last = now;
                if (still >= 2) (after.remove(o), resolve(true));
            });
            setTimeout(() => (after.remove(o), resolve(false)), 3000);
        })`);
    };
    // standing, turned back, her window has given back the room for her skirt (its x is hers again), and she is drawn
    // as she stands now
    const standStill = async () => {
        const still = await waitFor(async () => !(await walkState()).walking && !(await p("return p.walker.turning || p.walker.roomOn")), 15_000);
        await drawnAsIs();
        return still;
    };
    // when a check fails: what she was doing, and her last walks with why she set off (the app's log)
    const whatHappened = (label) => tellWhatHappened(label).catch((e) => console.log(`        [${label}] (could not tell: ${e})`));
    const tellWhatHappened = async (label) => {
        const log = join(dirname(configPath), "logs", "main.log");
        const walks = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((l) => l.includes("[走动]")).slice(-12) : [];
        const her = await p("return { playing: p.idle.debug.playing(), acting: !!p.idle.acting, talking: !!p.chatUi.talking(), turnedAway: !!p.turnedAway(), approach: !!p.approacher?.active, turning: !!p.walker.turning, roomOn: !!p.walker.roomOn }");
        console.log(`        [${label}] walk ${JSON.stringify(await walkState())}; her ${JSON.stringify(her)}\n` + walks.map((l) => `        ${l}`).join("\n"));
    };
    try {
        // she has landed at the bottom of the screen and nothing else is going on
        await waitFor(async () => (await h("return h.walk.perch()")) === "ground", 10_000);
        await h("h.walk.set(a)", { stroll: "off" });
        await h("h.walk.setEnv(a)", { idleSec: 30, quiet: false, hour: 15, fullScreen: false });
        // nor does she start a dance or conducting of her own mid-test: that makes her busy (no stepping aside) and her
        // stage moves her window. When she may is decided on the real clock, not the test's hour
        await h("h.idle.set(a)", { look: "never", big: "manual" });
        await sleep(1500);
        const idleState = await h("return h.idle.state()");
        check(typeof idleState?.walk === "string" && idleState.walk.endsWith("走路.vmd"), `her walking motion is found in the 走路 folder (${idleState?.walk})`);
        check(idleState?.walks?.fast?.endsWith("快走.vmd") && idleState?.walks?.happy?.endsWith("开心.vmd") && !idleState?.walks?.near, `and her quick and happy walks beside it (${JSON.stringify(idleState?.walks)})`);
        let st = await state();
        const w = st.bounds.width;
        const area = st.workArea;
        check(near(await degrees(), 10, 1), `she faces the way she was turned (${(await degrees()).toFixed(1)}°)`);
        const spot0 = (await walkState()).spot;
        check(spot0 && near(spot0.x, st.bounds.x, 1), `where she landed is her own spot (${JSON.stringify(spot0)})`);

        // ---- asked to walk to the left ----
        await p(`
            const s = (window.__walkSamples = { yaw: [], playing: [], x: [], mover: [] });
            const mover = p.stage.scene.getTransformNodeByName("mover");
            window.__walkSampler = setInterval(() => {
                s.yaw.push((-p.motion.yaw * 180) / Math.PI);
                s.playing.push(p.idle.debug.playing());
                s.x.push(window.screenX);
                s.mover.push(mover.position.x);
            }, 30);
        `);
        const from = st.bounds.x;
        const target = Math.round(from - Math.min(500, from - area.x - 20));
        const t0 = Date.now();
        const arrived = await h("return h.walk.to(a)", target);
        const took = (Date.now() - t0) / 1000;
        await sleep(200);
        st = await state();
        // her window may still keep room for her skirt (wider about her middle): where she is, is its standing-wide middle
        const at = st.bounds.x + (st.bounds.width - w) / 2;
        check(arrived === true && near(at, target, 1), `asked to walk, she gets there (x ${from} → ${at}, target ${target})`);
        check(near(st.bounds.y + st.footOffset, area.y + area.height, 2), "along the bottom of the screen, feet on it");
        const samples = await p("clearInterval(window.__walkSampler); return window.__walkSamples");
        const minYaw = Math.min(...samples.yaw);
        check(minYaw < -70 && minYaw > -80, `she turns mostly sideways to walk, to the left (${minYaw.toFixed(1)}°)`);
        check(samples.playing.includes("walk"), `her walking motion plays (${[...new Set(samples.playing)].join(", ")})`);
        const xs = samples.x.filter((x, i) => i === 0 || x !== samples.x[i - 1]);
        check(xs.every((x, i) => i === 0 || x <= xs[i - 1]), "the window moves one way, smoothly");
        const pxPerSec = Math.abs(from - target) / took;
        check(pxPerSec > 40 && pxPerSec < 800, `at a walking pace (${pxPerSec.toFixed(0)} px/s over ${took.toFixed(1)} s)`);
        const moverSpan = Math.max(...samples.mover) - Math.min(...samples.mover);
        check(moverSpan > 1, `the scene follows the window, so her hair and skirt feel the walk (${moverSpan.toFixed(1)} units)`);
        await standStill();
        await sleep(600);
        check(near(await degrees(), 10, 2), `then turns back the way she faced (${(await degrees()).toFixed(1)}°)`);
        check(near(readConfig().rotation, 10, 0.5), `turning to walk is not saved as the way she faces (${readConfig().rotation})`);
        check((await p("return p.idle.debug.playing()")) !== "walk", "and stands again");
        // how far she swings out while walking is learned, for room for her skirt next time (this test model has no
        // skirt, so it is about as far as standing and her window does not grow)
        await waitFor(async () => readConfig().walkReach?.[legs] > 0, 5000);
        const reach = readConfig().walkReach?.[legs];
        const standing = readConfig().modelExtents?.[legs]?.radius;
        check(reach > 0 && standing > 0 && reach < standing * 2, `how far she swings out walking is remembered (${reach} vs ${standing} standing)`);
        await sleep(2500);
        check((await state()).bounds.width === w, `her window is as wide as before the walk (${(await state()).bounds.width} vs ${w})`);

        // ---- the lane keeps her middle inside the screen ----
        await h("return h.walk.to(a)", -5000);
        await standStill();
        st = await state();
        check(near(st.bounds.x, Math.round(area.x + 0.25 * w - w / 2), 1), `sent off the screen, she stops with her middle inside it (x ${st.bounds.x})`);

        // ---- stopped by a click, and by hiding ----
        let walking = h("return h.walk.to(a)", area.x + area.width);
        await waitFor(async () => (await walkState()).phase === "moving", 3000, 50);
        await sleep(400);
        await p("p.walker.halt()");
        check((await walking) === false, "a click on her stops her where she is");
        // where she is: her window's middle. Its x alone moves when the window grows or gives back the room for her
        // skirt about her middle (it grows again when she swings out further than she has so far), and she has not
        // moved then
        const middle = (b) => b.x + b.width / 2;
        const stoppedAt = (await state()).bounds;
        await sleep(500);
        const nowAt = (await state()).bounds;
        const stayed = Math.abs(middle(nowAt) - middle(stoppedAt)) <= 1 && !(await walkState()).walking;
        if (!stayed) await whatHappened("stays there");
        check(stayed, `and she stays there (middle ${middle(stoppedAt)} → ${middle(nowAt)}, window ${stoppedAt.width} → ${nowAt.width} wide)`);
        await standStill();
        walking = h("return h.walk.to(a)", area.x + area.width);
        await waitFor(async () => (await walkState()).phase === "moving", 3000, 50);
        await sleep(300);
        await p("p.chatUi.input.open()");
        check((await walking) === false && !(await walkState()).walking, "opening the input bar stops her too");
        await p("p.chatUi.input.close()");
        await standStill();
        walking = h("return h.walk.to(a)", area.x + area.width);
        await waitFor(async () => (await walkState()).phase === "moving", 3000, 50);
        await h("h.hide()");
        check((await walking) === false, "hiding her stops the walk");
        await sleep(2000);
        await h("h.show()");
        await sleep(1500);
        check((await p("return p.idle.debug.playing()")) !== "walk" && !(await p("return p.walker.walking")), "shown again, she is standing");

        // ---- her spot and the menu ----
        await h("h.resetPosition()");
        await sleep(2500);
        st = await state();
        const spot = (await walkState()).spot;
        check(spot && near(spot.x, st.bounds.x, 1), `put back in the corner: that is her spot now (${JSON.stringify(spot)})`);
        const labels = (await h("return h.walk.menu(false)")).map((i) => i.label);
        check(
            labels.includes("走到另一边") && labels.includes("回自己的位置") && labels.includes("让她自己走动") && labels.includes("闲逛") && !labels.includes("过来"),
            `the 「走动」 menu (${labels.join(", ")})`
        );
        check((await h("return h.walk.menu(true)")).some((i) => i.label === "过来"), "the menu bar's has 「过来」 too");
        check((await h("return h.walk.menu(false)")).find((i) => i.label === "回自己的位置")?.enabled === false, "「回自己的位置」 is off while she is there");
        await h("return h.walk.menuClick(false, a)", "走到另一边");
        await waitFor(async () => (await walkState()).walking, 2000, 50);
        await standStill();
        st = await state();
        check(st.bounds.x < area.x + area.width / 2 - w / 2, `「走到另一边」: she walks to the other end (x ${st.bounds.x})`);
        await h("return h.walk.menuClick(false, a)", "回自己的位置");
        await waitFor(async () => (await walkState()).walking, 2000, 50);
        await standStill();
        st = await state();
        check(near(st.bounds.x, spot.x, 1), `「回自己的位置」: back to her spot (x ${st.bounds.x})`);

        // ---- strolls ----
        await h("h.walk.set(a)", { stroll: "sometimes" });
        await h("h.walk.setEnv(a)", { idleSec: 1, quiet: false, hour: 15, fullScreen: false });
        await h("h.walk.strollSoon()");
        await sleep(2500);
        check(!(await walkState()).walking && (await state()).bounds.x === st.bounds.x, "a stroll is due, but you are using the computer: she waits");
        await h("h.walk.setEnv(a)", { idleSec: 30, quiet: true, hour: 15, fullScreen: false });
        await sleep(2000);
        check(!(await walkState()).walking && (await state()).bounds.x === st.bounds.x, "in a meeting or focus time she doesn't stroll");
        await h("h.walk.setEnv(a)", { idleSec: 30, quiet: false, hour: 1, fullScreen: false });
        await sleep(2000);
        check(!(await walkState()).walking && (await state()).bounds.x === st.bounds.x, "nor late at night");
        await h("h.walk.setEnv(a)", { idleSec: 30, quiet: false, hour: 15, fullScreen: false });
        const strolled = await waitFor(async () => (await walkState()).walking, 4000, 50);
        check(strolled, "a pause in the afternoon: she goes for a stroll");
        await standStill();
        st = await state();
        check(Math.abs(st.bounds.x - spot.x) <= 0.25 * area.width + 1 && st.bounds.x !== spot.x, `a short stroll stays near her spot (${spot.x} → ${st.bounds.x})`);
        check((await walkState()).due > Date.now() + 170_000, "the next one in three minutes or more");
        await h("h.walk.setEnv(a)", { idleSec: 30, quiet: false, hour: 15, fullScreen: true });
        check((await h("return h.walk.stroll(false)")) === false, "not with a full-screen app in front");
        await h("h.walk.setEnv(a)", { idleSec: 30, quiet: false, hour: 15, fullScreen: false });
        await h("h.walk.set(a)", { stroll: "off" });
        // back to her spot for what follows
        await h("return h.walk.to(a)", spot.x);
        await standStill();

        // ---- stepping aside: the mouse busy in her window, but not on her ----
        // looked for in her picture as she stands now (not one left from her wider window: see drawnAsIs)
        await drawnAsIs();
        st = await state();
        // a spot in the middle part of her window that is not on her (beside her waist, or between her arm and body)
        const spotOff = await p(`
            for (const fy of [0.55, 0.45, 0.65, 0.35, 0.75])
                for (const fx of [0.2, 0.8, 0.25, 0.75, 0.3, 0.7, 0.35, 0.65]) {
                    const x = Math.round(innerWidth * fx), y = Math.round(innerHeight * fy);
                    if (!p.onHer(x, y) && !p.onHer(x + 6, y + 3) && !p.onHer(x - 2, y - 3)) return { x, y };
                }
            return null;
        `);
        check(!!spotOff, `there is a spot in her window beside her, not on her (${JSON.stringify(spotOff)})`);
        const behind = { x: st.bounds.x + (spotOff?.x ?? Math.round(w * 0.2)), y: st.bounds.y + (spotOff?.y ?? Math.round(st.bounds.height * 0.55)) };
        const start = st.bounds.x;
        for (let i = 0; i < 30 && !(await walkState()).walking; i++) {
            await h("h.setFakeCursor(a)", { x: behind.x + (i % 5), y: behind.y + (i % 3) });
            await sleep(100);
        }
        const stepped = await waitFor(async () => (await walkState()).walking, 1500, 50);
        if (!stepped) {
            await whatHappened("step aside");
            const seen = await p("const e = p.stage.engine; return { onHer: p.onHer(a.x, a.y), inner: [innerWidth, innerHeight], drawn: [e.getRenderWidth(), e.getRenderHeight()] }", spotOff ?? { x: 0, y: 0 });
            console.log(`        [step aside] the spot ${JSON.stringify(spotOff)} now: ${JSON.stringify(seen)}; her window then ${JSON.stringify(st.bounds)}, now ${JSON.stringify((await state()).bounds)}`);
        }
        check(stepped, "the mouse busy behind her for two seconds: she steps aside");
        await standStill();
        st = await state();
        check(Math.abs(st.bounds.x + w / 2 - behind.x) >= 0.5 * w && Math.abs(st.bounds.x - start) <= 1.2 * w, `out of its way, by about a body (${start} → ${st.bounds.x}, mouse at ${behind.x})`);
        await h("h.setFakeCursor(a)", { x: area.x + 5, y: area.y + 5 });
        const back = await waitFor(async () => (await walkState()).walking, 12_000, 200);
        await standStill();
        st = await state();
        check(back && near(st.bounds.x, start, 1), `the mouse gone a while: she goes back (x ${st.bounds.x})`);
        const settled = st.bounds.x;
        await h("h.walk.set(a)", { stepAside: false });
        for (let i = 0; i < 30; i++) {
            await h("h.setFakeCursor(a)", { x: behind.x + (i % 5), y: behind.y + (i % 3) });
            await sleep(100);
        }
        check(!(await walkState()).walking && (await state()).bounds.x === settled, "with 「让开」 off she stays");
        await h("h.walk.set(a)", { stepAside: true });
        await h("h.setFakeCursor(a)", { x: area.x + 5, y: area.y + 5 });

        // ---- on a window's top ----
        const win = { id: 77, x: area.x + 150, y: area.y + area.height - 420, width: Math.round(w * 2.2), height: 420 };
        await h("h.setFakeWindows(a)", [win]);
        await run.app.evaluate(({ BrowserWindow }, x) => BrowserWindow.getAllWindows().find((b) => b.getTitle() === "弗洛洛").setPosition(x, 0), win.x + Math.round(win.width / 2 - w / 2));
        await sleep(100);
        await h("h.startFall()");
        await waitFor(async () => (await h("return h.walk.perch()")) === "window", 5000);
        await sleep(1200);
        check((await h("return h.walk.perch()")) === "window", "she lands on a window");
        const lane = { min: win.x + Math.max(30, 0.12 * w) - w / 2, max: win.x + win.width - Math.max(30, 0.12 * w) - w / 2 };
        await h("h.walk.set(a)", { stroll: "often" });
        for (let i = 0; i < 3; i++) {
            await h("return h.walk.stroll(true)");
            await standStill();
            st = await state();
            check(st.bounds.x >= lane.min - 1 && st.bounds.x <= lane.max + 1 && (await h("return h.walk.perch()")) === "window", `a stroll on it keeps her on it (x ${st.bounds.x}, lane ${lane.min.toFixed(0)}–${lane.max.toFixed(0)})`);
        }
        await h("h.walk.set(a)", { stroll: "off" });
        const far = area.x + area.width - w;
        await h("return h.walk.to(a)", far);
        const hopped = await waitFor(async () => (await h("return h.walk.perch()")) === "ground", 6000, 100);
        check(hopped, "sent past the window's edge, she walks to it and hops down");
        await waitFor(async () => (await walkState()).walking, 3000, 50);
        await standStill();
        st = await state();
        const laneMax = Math.round(area.x + area.width - 0.25 * w - w / 2);
        check(near(st.bounds.x, Math.min(far, laneMax), 2), `and goes on to where she was going (x ${st.bounds.x}, wanted ${Math.min(far, laneMax)})`);
        await h("h.setFakeWindows(a)", []);
        await sleep(1500);

        // ---- bedtime: she walks over to the middle ----
        await waitFor(async () => (await h("return h.walk.perch()")) === "ground" && !(await state()).falling, 5000);
        await sleep(800);
        await h("h.walk.comeOver()");
        await waitFor(async () => (await walkState()).walking, 2000, 50);
        await standStill();
        st = await state();
        check(near(st.bounds.x + w / 2, area.x + area.width / 2, 2), `at bedtime she walks to the middle of the screen (centre ${st.bounds.x + w / 2})`);

        // ---- coming to find you ----
        const spotNow = (await walkState()).spot;
        const laneMin = Math.round(area.x + 0.25 * w - w / 2);
        const laneMaxG = Math.round(area.x + area.width - 0.25 * w - w / 2);
        const spotX = Math.max(laneMin, Math.min(laneMaxG, spotNow.x));
        const mouse = { x: area.x + Math.round(area.width * 0.2), y: area.y + area.height - 60 };
        await h("h.setFakeCursor(a)", mouse);
        const bubble = () => p("return document.getElementById('bubble')?.textContent ?? ''");
        const fromSeek = (await state()).bounds.x;
        await h("h.walk.unattendedFor(a)", 91);
        const sought = await waitFor(async () => (await walkState()).walking, 5000, 50);
        check(sought, "1.5 hours at the computer without her: she sets off to find you");
        const peeked = await waitFor(async () => (await bubble()) === "……", 15_000, 100);
        check(peeked, "there she looks at you with a little 「……」, nothing said aloud");
        await standStill();
        st = await state();
        check(Math.abs(st.bounds.x + w / 2 - mouse.x) <= 0.8 * w && st.bounds.x !== fromSeek, `she stands beside the mouse (middle ${st.bounds.x + w / 2}, mouse ${mouse.x})`);
        let visit = await h("return h.walk.visit()");
        check(visit?.kind === "seek" && visit.attended === false && visit.until - Date.now() > 4 * 60_000, `she waits there for you to notice her (${JSON.stringify(visit)})`);
        await h("h.walk.expire()");
        const wentBack = await waitFor(async () => (await walkState()).walking, 4000, 50);
        await standStill();
        st = await state();
        check(wentBack && near(st.bounds.x, spotX, 2), `nobody noticed her: she walks back to her spot (x ${st.bounds.x}, spot ${spotX})`);
        check((await h("return h.walk.peekTell()")).some((t) => t.includes("等了 5 分钟对方没理你")), "she will know it in the next chat");
        // a second time, noticed: a touch counts
        await h("h.walk.unattendedFor(a)", 91);
        await waitFor(async () => (await walkState()).walking, 5000, 50);
        await standStill();
        await p("window.companion.walk.attended()");
        await sleep(300);
        visit = await h("return h.walk.visit()");
        check(visit?.attended === true, "touched while she is there, she has been noticed");
        await h("h.walk.expire()");
        await waitFor(async () => (await walkState()).walking, 4000, 50);
        await standStill();
        check((await h("return h.walk.peekTell()")).length === 1, "noticed, she has nothing to hold against you");
        await h("h.walk.set(a)", { seekAfterMin: 0 });
        await h("h.walk.unattendedFor(a)", 200);
        await sleep(2500);
        check(!(await walkState()).walking, "with 「不来找」 she doesn't come");
        await p("window.companion.walk.attended()");
        await h("h.walk.set(a)", { seekAfterMin: 90 });

        // ---- her replies: 〔走过来〕〔走开〕, and the line about being ignored reaches her ----
        const asked = (await h("return h.chat.requests()")).length;
        await h("h.chat.script(a)", ["〔微笑·走过来〕我来了。", "〔平静·走开〕哼。"]);
        await run.pet.evaluate(() => window.companion.chat.send("过来一下"));
        const cameOver = await waitFor(async () => (await walkState()).walking, 8000, 50);
        await standStill();
        st = await state();
        check(cameOver && Math.abs(st.bounds.x + w / 2 - mouse.x) <= 0.8 * w, `〔走过来〕 in her reply: she walks over beside the mouse (x ${st.bounds.x})`);
        const req = (await askedSince(h, asked)).at(-1);
        check(JSON.stringify(req?.messages.at(-1).content ?? "").includes("等了 5 分钟对方没理你"), "the next message tells her you didn't notice her");
        check(JSON.stringify(req?.system ?? "").includes("「走过来」（走到对方鼠标旁边）"), "her rules tell her she can walk over or away");
        check((await h("return h.walk.peekTell()")).length === 0, "and it is told once");
        await waitFor(async () => !(await p("return p.chatUi.talking()")), 15_000, 200);
        await run.pet.evaluate(() => window.companion.chat.send("好了你可以走了"));
        const wentAway = await waitFor(async () => (await walkState()).walking, 8000, 50);
        await standStill();
        st = await state();
        check(wentAway && st.bounds.x > area.x + area.width / 2, `〔走开〕: she walks to the far end, away from the mouse (x ${st.bounds.x})`);
        check((await h("return h.walk.visit()"))?.kind === "away", "and means to come back by herself later");
        await waitFor(async () => !(await p("return p.chatUi.talking()")), 15_000, 200);
        await h("h.walk.expire()");
        // she stays a while after you talked: the visit ends after LINGER, so check it only waits
        await sleep(1500);
        check(!(await walkState()).walking, "just talked to: she doesn't walk off yet");
        await h("h.walk.clearVisit()");

        // ---- speaking first, her name ----
        await h("return h.walk.to(a)", spotX);
        await standStill();
        await h("h.walk.aboutToSpeak(false)");
        const toSpeak = await waitFor(async () => (await walkState()).walking, 3000, 50);
        await standStill();
        st = await state();
        check(toSpeak && Math.abs(st.bounds.x + w / 2 - mouse.x) <= 0.8 * w, "about to speak first, far from you: she comes over");
        await h("h.walk.clearVisit()");
        await h("return h.walk.to(a)", spotX);
        await standStill();
        await h("h.walk.setEnv(a)", { idleSec: 30, quiet: false, hour: 1, fullScreen: false });
        await h("h.walk.aboutToSpeak(false)");
        await sleep(1200);
        check(!(await walkState()).walking, "not at night");
        await h("h.walk.aboutToSpeak(true)");
        check(await waitFor(async () => (await walkState()).walking, 3000, 50), "except to send you to bed");
        await standStill();
        await h("h.walk.clearVisit()");
        await h("h.walk.setEnv(a)", { idleSec: 30, quiet: false, hour: 15, fullScreen: false });
        await h("return h.walk.to(a)", spotX);
        await standStill();
        await h("h.walk.called()");
        const toName = await waitFor(async () => (await walkState()).walking, 3000, 50);
        await standStill();
        st = await state();
        check(toName && Math.abs(st.bounds.x + w / 2 - mouse.x) <= 0.8 * w, "she hears her name: she comes closer");
        await h("h.walk.clearVisit()");

        // ---- poked until she turns away: a step or two away first, and back after ----
        await h("return h.walk.to(a)", Math.round(area.x + area.width / 2 - w / 2));
        await standStill();
        const beforePoke = (await state()).bounds.x;
        await h("h.setFakeCursor(a)", { x: beforePoke + Math.round(w * 0.6), y: mouse.y });
        await p("p.turnAway(1500)");
        const stepping = await waitFor(async () => (await walkState()).walking, 3000, 50);
        await waitFor(async () => !(await walkState()).walking, 6000, 50);
        st = await state();
        check(stepping && beforePoke - st.bounds.x >= w, `she steps away from the mouse before turning her back (${beforePoke} → ${st.bounds.x})`);
        check(await waitFor(() => p("return p.turnedAway()"), 2000, 50), "then turns her back");
        const stepBack = await waitFor(async () => (await walkState()).walking, 8000, 100);
        await standStill();
        st = await state();
        check(stepBack && near(st.bounds.x, beforePoke, 2), `turned round again, she steps back (x ${st.bounds.x})`);
        await h("h.setFakeCursor(a)", mouse);

        // ---- her mood (she sets it in her tags) ----
        await h("return h.walk.to(a)", spotX);
        await standStill();
        // the mouse on the right: the far end is the left
        await h("h.setFakeCursor(a)", { x: area.x + area.width - 100, y: mouse.y });
        await h("h.chat.script(a)", ["〔不悦·心情=懒得理他，2，测试〕……哦。"]);
        await run.pet.evaluate(() => window.companion.chat.send("测试心情"));
        await waitFor(async () => (await h("return h.walk.mood()"))?.state === "far", 30_000, 200);
        await standStill();
        st = await state();
        check((await h("return h.walk.mood()"))?.state === "far" && near(st.bounds.x, laneMin, 2), `put out (2): she walks to the far end, away from the mouse (x ${st.bounds.x}, end ${laneMin})`);
        await waitFor(async () => !(await p("return p.chatUi.talking()")), 15_000, 200);
        await h("h.chat.script(a)", ["〔不悦·心情=懒得理他，3，测试〕不想理你。"]);
        await run.pet.evaluate(() => window.companion.chat.send("测试心情 3"));
        const off = await waitFor(async () => (await h("return h.walk.away()")) && (await h("return h.walk.hidden()")), 40_000, 200);
        st = await state();
        // (hidden right after the walk, her window may still keep room for her skirt: wider about her middle)
        const offMiddle = st.bounds.x + st.bounds.width / 2;
        check(off && near(offMiddle, area.x, 2), `at her strongest (3) she walks off the edge away from the mouse and fades out (middle ${offMiddle})`);
        check((await h("return h.walk.tray()"))[0] === "她走开了 · 叫她回来", "the menu bar says she walked off, and calls her back");
        await sleep(1200);
        check(near(readConfig().windowPos?.x ?? -1, spotNow.x, 1), "quit meanwhile, she would start at her spot");
        await h("h.walk.show()");
        const recalled = await waitFor(async () => (await walkState()).walking, 4000, 50);
        await standStill();
        st = await state();
        check(recalled && !(await h("return h.walk.away()")) && near(st.bounds.x, spotX, 2), `called back, she walks back to her spot (x ${st.bounds.x})`);
        check((await h("return h.walk.peekTell()")).some((t) => t.includes("叫了回来")), "and knows you called her back");
        await sleep(2500);
        check(!(await h("return h.walk.away()")) && !(await walkState()).walking, "still put out, she stays (she doesn't go off again)");
        await waitFor(async () => !(await p("return p.chatUi.talking()")), 15_000, 200);
        await h("h.chat.script(a)", ["〔平静·心情=平常〕算了。"]);
        await run.pet.evaluate(() => window.companion.chat.send("别生气了"));
        check(await waitFor(async () => (await h("return h.walk.mood()"))?.state === "none", 20_000, 200), "she lets it go: back to normal");
        await waitFor(async () => !(await p("return p.chatUi.talking()")), 15_000, 200);
        await h("h.setFakeCursor(a)", mouse);

        // ---- which walk: as her mood says (she sets it in her tags; mild, so she doesn't walk off over it) ----
        /** The walking motions she plays on her way to the other side and back */
        // and whether she smiled on the way (her happy face on top of hers)
        let smiled = false;
        const walksPlayed = async () => {
            const seen = new Set();
            smiled = false;
            for (const where of ["走到另一边", "回自己的位置"]) {
                await h("return h.walk.menuClick(false, a)", where);
                await waitFor(async () => (await walkState()).walking, 2000, 50);
                await waitFor(async () => {
                    const now = await p("return p.idle.debug.playing()");
                    if (now.startsWith("walk")) seen.add(now);
                    if (await p("return !!p.walker.face()")) smiled = true;
                    return !(await walkState()).walking;
                }, 20_000, 50);
                await standStill();
            }
            return [...seen];
        };
        const moodSays = async (reply) => {
            await waitFor(async () => !(await p("return p.chatUi.talking()")), 15_000, 200);
            await h("h.chat.script(a)", [reply]);
            await run.pet.evaluate(() => window.companion.chat.send("测试心情"));
            await waitFor(async () => !(await p("return p.chatUi.talking()")), 15_000, 200);
            await sleep(500);
        };
        await waitFor(async () => (await h("return h.walk.perch()")) === "ground" && !(await state()).falling, 5000);
        let played = await walksPlayed();
        check(played.length === 1 && played[0] === "walk", `her usual walk while nothing is up (${played.join(", ")})`);
        await moodSays("〔不悦·心情=懒得理他，1，测试〕……哦。");
        played = await walksPlayed();
        check(played.length === 1 && played[0] === "walk:fast", `put out, she walks quickly (${played.join(", ")})`);
        await moodSays("〔微笑·心情=有点得意，1，测试〕嘿嘿。");
        played = await walksPlayed();
        check(played.length === 1 && played[0] === "walk:happy", `pleased, she walks happily (${played.join(", ")})`);
        check(smiled, "and smiles on the way");
        await moodSays("〔平静·心情=平常〕好吧。");
        played = await walksPlayed();
        check(played.length === 1 && played[0] === "walk", `her mood gone, her usual walk again (${played.join(", ")})`);
        check(!smiled, "without her happy face");

        // ---- the rights page ----
        const rightsPromise = run.app.waitForEvent("window");
        await run.pet.evaluate(() => window.companion.chat.openWindow("rights"));
        const rights = await rightsPromise;
        run.watch(rights, "rights");
        await rights.waitForSelector("#walk-on", { state: "attached", timeout: 10_000 });
        await sleep(500);
        check(await rights.locator("#walk-on").isChecked(), "the rights page has 「她会走动」, on");
        check((await rights.locator("#walk-stroll").inputValue()) === "off", "it shows the stroll setting (turned off above)");
        await rights.locator("#walk-stroll").selectOption("often");
        await sleep(400);
        check(readConfig().life?.walk?.stroll === "often", "choosing 「常常」 is saved");
        check((await rights.locator("#walk-stroll-note").innerText()).includes("1–2 分钟"), "with its note");
        await rights.evaluate(() => document.getElementById("walk-on").click());
        await sleep(400);
        check(readConfig().life?.walk?.enabled === false && (await rights.locator("#walk-stroll").isHidden()), "turning walking off is saved and folds its details away");
        await h("h.walk.set(a)", { enabled: true });
        await sleep(600);
        check(await rights.locator("#walk-on").isChecked(), "a change from the menu shows on the open page");
        check((await rights.locator("#walk-seek").inputValue()) === "90" && (await rights.locator("#walk-mood").inputValue()) === "off", "it shows when she comes to find you and how far her mood takes her");
        await rights.locator("#walk-seek").selectOption("45");
        await rights.locator("#walk-mood").selectOption("far");
        await sleep(400);
        check(readConfig().life?.walk?.seekAfterMin === 45 && readConfig().life?.walk?.moodAway === "far", "both are saved");
        check((await rights.locator("#walk-mood-note").innerText()).includes("远的那一头"), "with a note on how far");
        const menuNow = await h("return h.walk.menu(false)");
        check(menuNow.some((i) => i.label === "多久没理她，她来找你") && menuNow.some((i) => i.label === "不高兴时走多远"), "the 「走动」 menu has both too");
        if (shots) await rights.screenshot({ path: join(shots, "rights-walk.png"), fullPage: true });
        check(run.errors.length === 0, `no renderer errors while walking${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    } finally {
        await run.app.close();
    }
}
