// Smoke test of her sitting on TOP of another app's window (part of `npm run smoke`, after smoke-ledge.mjs): the model
// of that test plus a simulated ribbon hanging from her hip (named like the real Phrolova model's long front ribbon,
// which the app puts away up there), pretend windows (the watcher's fake list).
//   「在顶上」 saved: landed on a window she sits down on top of it after a moment. Her own window is the one she has on
//   its edge (room under the line, and beside her), but nothing of her is drawn under the line: her picture is cut
//   there, the mouse under it is the window's. The pose is tipped back a little (she is looked at slightly from
//   above), no face of the window and no seat are put in her scene, her ribbon is taken from the cloth simulation and
//   laid down through her lap
//   the four ways of sitting there, each as its spec says, nothing of her legs under the window's top, on the way
//   down and up either; the window's end coming in, she moves along its top
//   sitting still there her clothes come to rest as they are drawn (as on the edge); the window flung: she rides it,
//   startled, and does not reach for its edge, her clothes the simulation's again while it moves
//   she knows that she is on top of a window (not on its edge) and how: told with a message of yours, and in her
//   little book; her lines about sitting there are noted as said from on top of it
//   left alone a while she sits some other way there, by way of her feet, her window keeping its room meanwhile: a
//   word about sitting some other way, none about sitting down, no second "sat down" in her little book
//   picked up and let go over the window: its edge takes her, the way she sits on an edge; then she climbs back up
//   「随她」: she stays up there until her time is over, then sits on the edge (the window's face and her clothes' seat
//   are back, her ribbon is the simulation's again); left alone there long enough she climbs up again
//   the setting picked while she sits: she goes where it has her (edge, top), with no word about having sat long
//   a top with room for only one way of sitting there: that one, and she stays in it; with room for none she stands
//   on it under 「在顶上」, and sits on its edge under 「随她」
//   the window closed: she lets go and lands on her feet, all of her shown again
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { askedSince } from "./smoke-requests.mjs";

const EDGE = ["side", "lean", "front", "knee"];
const TOP = ["kneel", "duck", "squat", "profile"];
// shared/ledge.ts LEDGE_SPECS: her hip joints above the window's top and behind its front edge, and along it from
// where she stood (her scale units); the window's top each needs to each side of her middle
const SPEC = {
    kneel: { up: 2.45, back: 3.9, x: 0, half: 3.7 },
    duck: { up: 1.35, back: 4.9, x: 0, half: 4.7 },
    squat: { up: 3.85, back: 2.05, x: 0, half: 3.9 },
    profile: { up: 0.95, back: 2.53, x: 5, half: 8 }
};
const LEGS = ["左ひざ", "右ひざ", "左足首", "右足首", "左つま先", "右つま先"];
const RIBBON = ["左DressC_1", "左DressC_2", "左DressC_3", "左DressC_4"];
// TOP_TUCK: where the ribbon is laid while she sits on top (as you see her)
const TUCK_DIR = [0.2, -1, 0.3];
// her lines about sitting on a window that are only for its edge (「这里的边沿」, 「抓稳了」): not said on top
const EDGE_LINES = new Set(JSON.parse(readFileSync(new URL("../src/main/presets/lines-perch.json", import.meta.url), "utf8")).lines.filter((l) => l.edge).map((l) => l.id));

export async function ledgeTopSmoke({ launch, check, sleep, near, configPath, work, idleDir, userData, makeTestModel, makeIdleMotions, shots }) {
    console.log("Sitting on top of a window");
    makeIdleMotions(idleDir);
    const model = join(work, "ledge-top-model", "在顶上.pmx");
    mkdirSync(join(work, "ledge-top-model"), { recursive: true });
    makeTestModel(model, { legs: true, face: true, toes: true, ikParents: true, ribbon: true });
    writeFileSync(configPath, JSON.stringify({ models: [{ name: "在顶上", path: model }], currentModel: model, renderStyle: "mmd", rotation: 10, onWindow: "top" }, null, 2));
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
    const seatedOn = (place) => async () => (await seated()) && (place === "top" ? TOP : EDGE).includes((await page()).pose);
    const standing = async () => (await mind()).state === "off" && (await page()).phase === "off" && !(await page()).offPending;
    const setWindows = (list) => h("h.setFakeWindows(a)", list);
    /** Her pre-made lines about sitting on a window that were asked for after the `n`th reaction: [zone, what she did, the line's id, said from on top of it] */
    const lastReaction = async () => (await h("return h.presets.reactions()")).at(-1)?.n ?? 0;
    const perchLines = async (n) => (await h("return h.presets.reactions()")).filter((r) => r.n > n && r.what.what.kind === "perch").map((r) => [r.what.what.zone, r.reaction.kind, r.reaction.id ?? "", r.what.what.top === true]);
    /** A word about sitting down, or sitting some other way, is hers to start: not within 20 s of another line of hers */
    const quietForAWord = async () => sleep(Math.max(0, 21_000 - (Date.now() - (await h("return h.presets.lastLineAt()")))));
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
    const TOP_WORDS = { kneel: "正座", duck: "鸭子坐", squat: "踮脚蹲", profile: "侧身屈膝坐" };
    /** Her window put where her middle is at `mid` on the screen (its top at y) */
    const petTo = (mid, y) =>
        run.app.evaluate(({ BrowserWindow }, [m, py]) => {
            const win = BrowserWindow.getAllWindows().find((b) => b.getTitle() === "弗洛洛");
            win.setPosition(Math.round(m - win.getBounds().width / 2), py);
        }, [mid, y]);
    /** Her feet (the line she stands or sits on) on the screen, as the main process has them */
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
    /** Wait until her page has drawn `n` more frames (false: it did not within 3 s) */
    const framesDrawn = (n) =>
        p(
            "return new Promise((done) => { let left = a; const scene = p.stage.scene; const o = scene.onAfterRenderObservable.add(() => { if (--left <= 0) { scene.onAfterRenderObservable.remove(o); done(true); } }); setTimeout(() => { scene.onAfterRenderObservable.remove(o); done(false); }, 3000); })",
            n
        );
    const bones = (names) => p("return p.ledge.debug.bonesAt(a)", names);
    /** How many of her ribbon's rigid bodies the cloth simulation moves (the others follow their bones) */
    const loose = () => p("return p.stage.model.runtimeBones.filter((b) => /^左DressC_/.test(b.name)).flatMap((b) => [...b.rigidBodyIndices]).filter((i) => p.stage.model.rigidBodyStates[i] !== 0).length");
    /** Her ribbon from its first link to its last: how long, and how far from `dir` it points (degrees) */
    const ribbonAlong = async (dir) => {
        const b = await bones([RIBBON[0], RIBBON.at(-1)]);
        const v = b[RIBBON.at(-1)].map((x, i) => x - b[RIBBON[0]][i]);
        const len = Math.hypot(...v);
        const d = Math.hypot(...dir);
        const cos = v.reduce((sum, x, i) => sum + x * dir[i], 0) / (len * d || 1);
        return { len, off: (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI, end: b[RIBBON.at(-1)] };
    };
    // what the page draws, every frame
    const startSampling = () =>
        p(
            `
            const s = (window.__topSamples = []);
            const ribbon = p.stage.model.runtimeBones.filter((b) => /^左DressC_/.test(b.name)).flatMap((b) => [...b.rigidBodyIndices]);
            window.__topSampler = p.stage.scene.onAfterRenderObservable.add(() => {
                const st = p.ledge.debug.state();
                const at = p.ledge.debug.bonesAt([...a, "左手首", "右手首", "上半身"]);
                // (the window's top as you see it: the plane through your eye and its front edge)
                const slope = Math.tan((st.tilt * Math.PI) / 180);
                s.push({
                    t: performance.now(),
                    h: window.innerHeight,
                    w: window.innerWidth,
                    phase: st.phase,
                    pose: st.pose,
                    weight: st.weight,
                    top: st.top,
                    cut: st.cut,
                    grip: st.grip,
                    lean: st.lean,
                    startled: st.startled,
                    hung: st.hung,
                    holdOut: st.holdOut !== null,
                    wall: st.bodies.wall !== null,
                    tucked: st.tucked.length,
                    rest: st.cloth ? st.cloth.rest : null,
                    loose: ribbon.filter((i) => p.stage.model.rigidBodyStates[i] !== 0).length,
                    low: Math.min(...a.map((n) => at[n][1] + slope * at[n][2])),
                    hands: ["左手首", "右手首"].map((n) => at[n].map((v, i) => v - at["上半身"][i])),
                    face: p.stage.model.morph.getMorphWeight("惊")
                });
            });
        `,
            LEGS
        );
    const stopSampling = () => p("p.stage.scene.onAfterRenderObservable.remove(window.__topSampler); return window.__topSamples");
    /** The phases she went through, each once, in order: "seated:kneel > rising:kneel > off > sitting:duck > seated:duck" */
    const course = (samples) => {
        const out = [];
        for (const x of samples) {
            // (waiting for room in her window, she is on her feet as before)
            const key = x.phase === "off" || x.phase === "waiting" ? "off" : x.phase === "dropping" ? x.phase : `${x.phase}:${x.pose}`;
            if (out.at(-1) !== key) out.push(key);
        }
        return out;
    };
    /** A spot on her above the line (her window's px), found from her middle outward */
    const spotOnHer = (line, mid) => p(`for (let y = a.line - 40; y > 40; y -= 6) for (let dx = 0; dx < 160; dx += 4) for (const x of [a.mid + dx, a.mid - dx]) if (p.onHer(x, y)) return { x, y }; return null`, { line, mid });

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
        // her size: the half-width she needs on an edge is 3 of her units
        const s = info.half / 3;
        const k = st.metrics.worldPerPx;
        const hangPx = info.hang / k;
        const unitPx = s / k;
        check(info.ok && info.top === true, `her page says she can sit on a window's edge, and on top of it too (${JSON.stringify(info)})`);
        const menu = await h("return h.ledge.menu()");
        check(
            JSON.stringify(menu.map((m) => m.label)) === JSON.stringify(["随她", "坐窗沿", "在顶上", "站着"]) && menu.map((m) => m.checked).join() === "false,false,true,false",
            `the menu 「在窗口上」, with what was saved: ${menu.map((m) => (m.checked ? "●" : "○") + m.label).join(" ")}`
        );
        let ribbon = await ribbonAlong([0, -1, 0]);
        check((await loose()) === RIBBON.length && near(ribbon.len, 3, 0.3) && ribbon.off < 12, `standing, her ribbon hangs from her hip, the cloth simulation's (${await loose()} bodies, ${ribbon.len.toFixed(2)} long, ${ribbon.off.toFixed(1)}° off straight down)`);

        // (her little book is shared with the tests before this one in the same run: what they had her do, sitting on a
        // window's edge among it, goes behind a reply of hers here, and only what she does from now on is looked at)
        await ask("你好");

        // ---- on a window: she sits down on top of it ----
        // (at the left: there is room on the screen to fling it a long way to the right)
        const win = { id: 71, x: area.x + 10, y: ground - 420, width: 500, height: 420 };
        await setWindows([win]);
        await petTo(win.x + Math.round(win.width / 2), 0);
        await sleep(100);
        await h("h.startFall()");
        await waitFor(async () => (await perchKind()) === "window", 5000);
        await sleep(3200);
        const onWin = (await state()).bounds;
        check((await standing()) && onWin.height === stood.height && near(feetY(await state()), win.y, 2), `landed on the window she stands on its top (${JSON.stringify(onWin)})`);
        // (her page measures how far she reaches 2 and 6 s after her model is in, put off while she sits: measured as she
        // gets up later, with her ribbon still swinging from where it was laid, her window would stay that much wider)
        await waitFor(async () => (await p("return performance.now()")) > 12_000, 15_000, 200);
        await startSampling();
        await h("h.ledge.setAuto(true)");
        const satDown = await waitFor(seatedOn("top"), 10_000, 50);
        await sleep(600);
        let samples = await stopSampling();
        st = await state();
        let pg = await page();
        let md = await mind();
        check(satDown && TOP.includes(md.pose) && pg.pose === md.pose && pg.top === true, `「在顶上」: left alone on it she sits down on top of it (${md.pose})`);
        // the same window of her own as on its edge: she is looked at from the same height, and it does not change
        // size between the two
        const widePx = Math.max(w, Math.round((2 * info.wide) / k));
        check(
            st.bounds.y === onWin.y && near(st.bounds.height, onWin.height + hangPx, 2) && near(st.bounds.width, widePx, 2) && near(middle(st), midOf(onWin), 1) && near(feetY(st), win.y, 2),
            `her window is the one she has on its edge (${onWin.width}×${onWin.height} → ${st.bounds.width}×${st.bounds.height} px), the line she sits on the window's top (${feetY(st).toFixed(1)} vs ${win.y})`
        );
        const line = Math.round(st.footOffset);
        check(pg.cut !== null && near(pg.cut, line, 2), `her picture is cut at that line (${pg.cut} px from the top of her window, the line ${line})`);
        check(pg.tilt > 1 && pg.tilt < 10, `the pose is tipped back by the little she is looked down on (${pg.tilt}°)`);
        check(pg.holdOut === null && pg.bodies.seat === null && pg.bodies.wall === null && pg.ik === false, "no face of the window and no seat in her scene; her legs are placed outright (their IK is off)");
        await sleep(300);
        let under = await opaqueRows(line + 1, 1e9);
        let over = await opaqueRows(0, line);
        check(under === 0 && over > 1000, `nothing of her is drawn under the line (${under} px there, ${over} px above it)`);
        // her ribbon: taken from the cloth simulation and laid where TOP_TUCK says, straight from its root
        ribbon = await ribbonAlong(TUCK_DIR);
        check(pg.tucked.length === 1 && pg.tucked[0] === `${RIBBON[0]}+${RIBBON.length - 1}` && (await loose()) === 0, `her ribbon is put away: its bodies follow its bones (${JSON.stringify(pg.tucked)}, ${await loose()} left to the simulation)`);
        check(near(ribbon.len, 3, 0.2) && ribbon.off < 6, `…laid down through her lap, straight (${ribbon.len.toFixed(2)} long, ${ribbon.off.toFixed(1)}° off where it is kept)`);
        const tuckedIn = samples.filter((x) => x.phase === "sitting");
        check(tuckedIn.length >= 5 && tuckedIn.every((x) => x.cut !== null && !x.holdOut) && tuckedIn.slice(1).every((x) => x.loose === 0 && x.tucked === 1), `it goes there as she sits down, her picture cut from the first frame of the way (${tuckedIn.length} frames)`);
        if (shots) await run.pet.screenshot({ path: join(shots, `ledge-top-${md.pose}.png`) });

        // ---- the window flung: she rides it, startled, and does not reach for its edge ----
        // her clothes as they are drawn: at rest once she has sat still a moment, as on the edge; nothing is drawn on a
        // side of a window's face up there (there is none in her scene)
        await waitFor(async () => (await page()).cloth?.rest === 1, 10_000, 100);
        pg = await page();
        check(pg.cloth && pg.cloth.enabled && pg.cloth.rest === 1 && pg.cloth.tucked === 0, `sitting still up there her clothes come to rest, as on the edge (${JSON.stringify(pg.cloth)})`);
        let before = st.bounds;
        let poseWas = pg.pose;
        // (in automated tests she says nothing about sitting there until a test lets her)
        await h("h.ledge.talk(true)");
        let saidAt = await lastReaction();
        await startSampling();
        await sleep(300);
        const flung = { ...win, x: win.x + 760 };
        await setWindows([flung]);
        await waitFor(async () => (await state()).bounds.x === before.x + 760, 3000, 50);
        await sleep(3300);
        samples = await stopSampling();
        st = await state();
        check(st.bounds.x === before.x + 760 && (await seated()) && (await page()).pose === poseWas, `the window flung 760 px across the screen: she is still on top of it, as she sat (x ${st.bounds.x}, ${(await page()).pose})`);
        const rest = samples[0].hands;
        const reach = Math.max(...samples.map((x) => Math.max(...x.hands.map((v, i) => Math.hypot(...v.map((c, j) => c - rest[i][j]))))));
        check(Math.max(...samples.map((x) => x.grip)) > 0.6 && reach < 1.5 * s, `…her hands stay where the pose has them: nothing to hold on to up there (they move ${(reach / s).toFixed(2)} at most, her whole body leaning)`);
        check(Math.max(...samples.map((x) => x.face)) > 0.3 && Math.max(...samples.map((x) => Math.abs(x.lean))) > 0.3, `…startled, and leaning against it (惊 ${Math.max(...samples.map((x) => x.face)).toFixed(2)}, lean ${Math.max(...samples.map((x) => Math.abs(x.lean))).toFixed(2)})`);
        check(samples.every((x) => x.cut !== null && x.loose === 0), "her picture stays cut at the line all the while");
        check(samples.some((x) => x.rest === 0) && samples.at(-1).rest !== null, `…her clothes are the simulation's while the window moves (rest ${Math.min(...samples.map((x) => x.rest ?? 1))} at the least)`);
        let lines = await perchLines(saidAt);
        check(lines.length === 1 && lines[0][0] === "fling" && lines[0][1] === "line" && lines[0][3] === true && !EDGE_LINES.has(lines[0][2]) && logged("她在顶上晃了一下") && !logged("她抓住窗沿"), `…and has a word about being flung, from on top of the window, not one for its edge (${JSON.stringify(lines)})`);
        await h("h.ledge.talk(false)");

        // ---- she knows where she is: all of her on top of the window, not on its edge ----
        const told = await h("return h.ledge.context()");
        check(
            told.length === 1 && told[0].includes("你现在在对方屏幕上一个窗口的顶上") && told[0].includes(`「${TOP_WORDS[poseWas]}」`) && !told[0].includes("上沿"),
            `she is told that she is on top of a window and how (${told[0]})`
        );
        let heard = await ask("你在哪儿");
        check(heard.includes("你现在在对方屏幕上一个窗口的顶上") && heard.includes(TOP_WORDS[poseWas]), "…with the message you send her");
        const book = sinceReply(heard);
        check(
            book.includes("坐到了一个窗口的顶上") && book.includes("晃了晃才坐稳") && book.includes("坐着的窗口被对方猛甩时说了") && !book.includes("上沿") && !book.includes("抓住了窗沿"),
            `her little book has that she sat down on top of a window, swayed when it was flung and what she said then; nothing of an edge (${book.slice(0, 400)})`
        );
        check(await seatedOn("top")(), "talked to, she stays as she is");

        // ---- the four ways of sitting there ----
        await h("h.ledge.setAuto(false)");
        const first = TOP.indexOf(poseWas);
        for (const pose of [...TOP.slice(first), ...TOP.slice(0, first)]) {
            let shownUnder = 0;
            let looks = 0;
            if (pose !== poseWas) {
                await startSampling();
                await h("return h.ledge.stand()");
                await waitFor(standing, 8000, 50);
                await sleep(300);
                const asked = await h("return h.ledge.sit(a)", pose);
                // looked at on the way down: nothing under the line at any moment of it
                for (let t = 0; t < 10_000 && !(await seated()); t += 50) {
                    if ((await page()).cut !== null) {
                        // (two frames drawn since: the picture of her window taken next can be one drawn before she started
                        // down, standing on the line with the edge of her soles a pixel under it)
                        await framesDrawn(2);
                        shownUnder = Math.max(shownUnder, await opaqueRows(line + 1, 1e9));
                        looks++;
                    }
                    await sleep(50);
                }
                await sleep(500);
                samples = await stopSampling();
                const way = samples.filter((x) => x.top && (x.phase === "sitting" || x.phase === "rising"));
                const stoodLow = Math.min(...samples.filter((x) => x.phase === "off").map((x) => x.low));
                const lowest = Math.min(...way.map((x) => x.low));
                check(asked === true && (await seated()) && (await page()).pose === pose, `${pose}: on her feet, then down again this way`);
                check(way.length >= 10 && lowest > stoodLow - 0.25 * s, `${pose}: on the way up and down her knees, ankles and toes stay over the window's top (lowest ${(lowest / s).toFixed(2)} over it; standing ${(stoodLow / s).toFixed(2)})`);
                check(looks >= 2 && shownUnder === 0, `${pose}: nothing of her shows under the line on the way down (${looks} looks, ${shownUnder} px)`);
            }
            pg = await page();
            const b = await bones(["左足", "右足", ...LEGS, "頭"]);
            const slope = Math.tan((pg.tilt * Math.PI) / 180);
            const over2 = (v) => v[1] + slope * v[2];
            const hip = ["左足", "右足"].map((n) => b[n]);
            const hipUp = hip.map(over2);
            const hipBack = (hip[0][2] + hip[1][2]) / 2;
            const hipX = (hip[0][0] + hip[1][0]) / 2;
            const legs = LEGS.map((n) => over2(b[n]));
            under = await opaqueRows(line + 1, 1e9);
            over = await opaqueRows(0, line);
            ribbon = await ribbonAlong(TUCK_DIR);
            const ok =
                pg.phase === "seated" &&
                pg.top === true &&
                hipUp.every((y) => near(y, SPEC[pose].up * s, 0.2 * s)) &&
                near(hipBack, SPEC[pose].back * s, 0.5 * s) &&
                near(hipX, SPEC[pose].x * s, 0.6 * s) &&
                // all of her legs on the window, something of them touching it
                Math.min(...legs) > -0.2 * s &&
                Math.min(...legs) < 1.2 * s &&
                b["頭"][1] > 5 * s;
            check(
                ok,
                `${pose}: hips ${hipUp.map((y) => (y / s).toFixed(2)).join("/")} over the window's top, ${(hipBack / s).toFixed(2)} behind its edge, ${(hipX / s).toFixed(2)} along it (spec ${SPEC[pose].up}, ${SPEC[pose].back}, ${SPEC[pose].x}); knees, ankles, toes over it by ${legs.map((y) => (y / s).toFixed(2)).join(" ")}`
            );
            check(under === 0 && over > 1000 && pg.cut !== null && (await loose()) === 0 && ribbon.off < 6, `${pose}: nothing drawn under the line (${under} px; ${over} above), her ribbon put away (${ribbon.off.toFixed(1)}° off, its end ${(ribbon.end[1] / s).toFixed(2)} over the line)`);
            check(near((await mind()).needs, SPEC[pose].half * unitPx, 2), `${pose}: the main process keeps ${Math.round((await mind()).needs)} px of the window's top to each side of her (${SPEC[pose].half} of her units)`);
            if (shots) await run.pet.screenshot({ path: join(shots, `ledge-top-${pose}.png`) });
            if (pose === "kneel") {
                // the window's end comes in past where she kneels: she moves along its top to what is left of it
                const was = (await state()).bounds;
                const needs = (await mind()).needs;
                const along = Math.round(needs - 30);
                await setWindows([{ ...flung, width: Math.round(midOf(was) + 30 - flung.x) }]);
                await waitFor(async () => near((await state()).bounds.x, was.x - along, 2), 4000, 50);
                await sleep(600);
                st = await state();
                check(near(st.bounds.x, was.x - along, 2) && (await seated()) && (await page()).pose === "kneel", `kneel: the window's end came in to 30 px from her middle: she moves ${along} px along its top to what is left (x ${was.x} → ${st.bounds.x})`);
                await setWindows([flung]);
                await sleep(600);
            }
        }
        st = await state();
        check(st.bounds.height === before.height && st.bounds.width === before.width && near(feetY(st), win.y, 2), `her window is the same for all four (${st.bounds.width}×${st.bounds.height})`);

        // ---- the mouse: under the line it is the window's, on her it is hers ----
        // (she is on the right now: under xvfb the real mouse rests in the middle of the screen, and inside her
        // window it would answer for the pretend one)
        const midX = Math.round(st.bounds.width / 2);
        const body = await spotOnHer(line, midX);
        const below = await p(`for (let y = a.line + 4; y < window.innerHeight - 4; y += 6) for (let x = 4; x < window.innerWidth; x += 6) if (p.onHer(x, y)) return { x, y }; return null`, { line });
        check(!!body && below === null, `she can be touched above the line (${JSON.stringify(body)}), nowhere under it`);
        await h("h.setFakeCursor(a)", { x: st.bounds.x + body.x, y: st.bounds.y + line + 30 });
        await sleep(400);
        check((await state()).ignoringMouse === true && !(await p("return p.ledge.overLegs(a)", { x: body.x, y: line + 30 })), "the mouse under the line goes through to the window she sits on");
        await h("h.setFakeCursor(a)", { x: st.bounds.x + body.x, y: st.bounds.y + body.y });
        await sleep(400);
        check((await state()).ignoringMouse === false, "on her it is hers");
        await h("h.setFakeCursor(a)", { x: area.x + 5, y: area.y + 5 });

        // ---- left alone a while: some other way of sitting there, by way of her feet ----
        await h("h.ledge.setAuto(true)");
        await sleep(600);
        // (what she did so far goes with this message: whatever she is sent with the next one is new)
        await ask("嗯");
        await quietForAWord();
        await h("h.ledge.talk(true)");
        saidAt = await lastReaction();
        poseWas = (await page()).pose;
        before = (await state()).bounds;
        let mark = logText().length;
        await startSampling();
        await h("h.ledge.leftAlone(a)", 12);
        let again = false;
        const changed = await waitFor(async () => {
            again ||= (await mind()).again;
            return (await seated()) && (await page()).pose !== poseWas;
        }, 12_000, 40);
        await sleep(400);
        samples = await stopSampling();
        pg = await page();
        let went = course(samples);
        check(changed && TOP.includes(pg.pose) && pg.pose !== poseWas, `left alone up there for a while she sits some other way there (${poseWas} → ${pg.pose})`);
        check(went.join(" > ") === [`seated:${poseWas}`, `rising:${poseWas}`, "off", `sitting:${pg.pose}`, `seated:${pg.pose}`].join(" > "), `…by way of her feet (${went.join(" > ")})`);
        // (the same size and height on the screen; the new way may want more of the window's top to one side, and she
        // moves along it as she sits down)
        const after = (await state()).bounds;
        const sizes = [...new Set(samples.map((x) => `${x.w}×${x.h}`))];
        check(
            again && sizes.length === 1 && sizes[0] === `${before.width}×${before.height}` && after.width === before.width && after.height === before.height && after.y === before.y,
            `her window keeps its room while she is on her feet in between (${sizes.join(", ")}; ${before.width}×${before.height} at ${before.x},${before.y} → ${after.width}×${after.height} at ${after.x},${after.y})`
        );
        check((await waitLogged("站起来（换个地方坐，先站起来）", mark)) && logged("站好了，这就换个地方坐下", mark), "the log says so");
        const onFeet = samples.filter((x) => x.phase === "off");
        check(onFeet.length >= 3 && onFeet.every((x) => x.cut === null && x.tucked === 0 && x.loose === RIBBON.length), `on her feet all of her is drawn and her ribbon hangs by itself (${onFeet.length} frames)`);
        // it is the same sitting on this window: a word about sitting some other way as she gets up, none about sitting
        // down, and no new line in her little book
        lines = await perchLines(saidAt);
        check(lines.length === 1 && lines[0][0] === "shift" && lines[0][1] === "line" && /^perch\.shift\.\d+$/.test(lines[0][2]) && lines[0][3] === true, `she has a word about sitting some other way, none about sitting down again (${JSON.stringify(lines)})`);
        await h("h.ledge.talk(false)");
        heard = await ask("你在做什么");
        check(heard.includes("你现在在对方屏幕上一个窗口的顶上") && heard.includes(TOP_WORDS[pg.pose]), `she is told how she sits now (${TOP_WORDS[pg.pose]})`);
        check(sinceReply(heard).includes("在窗口顶上换姿势时说了") && !sinceReply(heard).includes("坐到了一个窗口的"), `since her last reply her little book has what she said, and no second sitting down on this window (${sinceReply(heard).replace(/\\n/g, " ").trim()})`);

        // ---- picked up and let go over the window: its edge takes her; then she climbs back up ----
        st = await state();
        const grab = await spotOnHer(line, midX);
        const from = st.bounds;
        await h("h.setFakeCursor(a)", { x: from.x + grab.x, y: from.y + grab.y });
        await sleep(400);
        await run.pet.mouse.move(grab.x + 2, grab.y);
        await run.pet.mouse.move(grab.x, grab.y);
        await sleep(100);
        mark = logText().length;
        await startSampling();
        await run.pet.mouse.down();
        // (her page tells the main process between two of its frames: the mouse moves on only once it is known there)
        await waitFor(async () => (await state()).dragging, 3000, 20);
        for (let i = 1; i <= 10; i++) {
            await h("h.setFakeCursor(a)", { x: from.x + grab.x, y: from.y + grab.y - 12 * i });
            await run.pet.mouse.move(grab.x, grab.y - 3 * i);
            await sleep(40);
        }
        await sleep(600);
        const carried = await state();
        pg = await page();
        check(carried.dragging && near(carried.bounds.y, from.y - 120, 2) && pg.phase === "off" && pg.hung > 3 * s && (await mind()).state === "off", `picked up from there: she hangs from your hand, her legs under her (hung ${pg.hung.toFixed(1)})`);
        check(pg.cut === null && pg.tucked.length === 0 && (await loose()) === RIBBON.length && (await opaqueRows(line + 1, 1e9)) > 200, "carried, all of her is drawn again, her ribbon the simulation's");
        await run.pet.mouse.up();
        // (from below there is no top to land on: she sits on the edge, the way she sits on one, and goes up from there)
        const caught = await waitFor(async () => EDGE.includes((await page()).pose), 5000, 30);
        const edgeAs = (await page()).pose;
        const backUp = await waitFor(seatedOn("top"), 15_000, 50);
        await sleep(400);
        samples = await stopSampling();
        st = await state();
        went = course(samples);
        check(caught && edgeAs === "side" && (await waitLogged("直接坐回窗沿（侧身跷腿）", mark)), `let go 120 px over the window, her legs in front of it: its edge takes her, the way she sits on an edge (${edgeAs})`);
        check(backUp && near(feetY(st), win.y, 2) && (await perchKind()) === "window", `under 「在顶上」 she gets up from there and sits back on top (${went.join(" > ")})`);
        const onEdge = samples.filter((x) => x.phase === "seated" && x.pose === edgeAs);
        check(onEdge.length >= 1 && onEdge.every((x) => x.cut === null && x.holdOut && x.tucked === 0), `on the edge the window's face is in her scene and her picture is whole (${onEdge.length} frames seated there)`);
        await h("h.setFakeCursor(a)", { x: area.x + 5, y: area.y + 5 });

        // ---- 随她: up there until her time is over, then the edge; left alone there, up again ----
        check((await h("return h.ledge.menuClick(a)", "随她")) && readConfig().onWindow === "auto", "「随她」 picked in the menu, and saved");
        await sleep(1200);
        check((await seatedOn("top")()) && !(await mind()).again, "she stays up there for now");
        before = (await state()).bounds;
        await startSampling();
        await h("h.ledge.leftAlone(a)", 12);
        const down = await waitFor(seatedOn("edge"), 12_000, 50);
        await sleep(2500);
        samples = await stopSampling();
        pg = await page();
        went = course(samples);
        check(down && EDGE.includes(pg.pose) && went.includes("off") && samples.every((x) => x.h === before.height), `her time up there over, she gets up and sits down on the window's edge (${went.join(" > ")})`);
        check(pg.top === false && pg.cut === null && pg.holdOut !== null && pg.bodies.wall !== null && pg.bodies.seat !== null, "the window's face is back in her scene, and a seat for her clothes");
        check(pg.tucked.length === 0 && (await loose()) === RIBBON.length, "her ribbon is the cloth simulation's again");
        await h("h.ledge.leftAlone(a)", 3);
        await sleep(1200);
        check((await seatedOn("edge")()) || (await mind()).state === "seated", "a few minutes alone there she stays on the edge");
        await h("h.ledge.leftAlone(a)", 25);
        const upAgain = await waitFor(seatedOn("top"), 12_000, 50);
        check(upAgain, `left alone there long enough she climbs up onto the top (${(await page()).pose})`);

        // ---- the setting picked while she sits: she goes where it has her, with no word about having sat long ----
        await sleep(600);
        await quietForAWord();
        await h("h.ledge.talk(true)");
        saidAt = await lastReaction();
        check((await h("return h.ledge.menuClick(a)", "坐窗沿")) && (await waitFor(seatedOn("edge"), 12_000, 50)), `「坐窗沿」 picked while she sits on top: she gets up and sits on the window's edge (${(await page()).pose})`);
        check((await h("return h.ledge.menuClick(a)", "在顶上")) && (await waitFor(seatedOn("top"), 12_000, 50)) && readConfig().onWindow === "top", `「在顶上」 picked while she sits on its edge: up she goes (${(await page()).pose})`);
        lines = await perchLines(saidAt);
        check(lines.length === 0, `that was asked of her: she has no word about sitting some other way (${JSON.stringify(lines)})`);
        await h("h.ledge.talk(false)");

        // ---- a top with room for only one way of sitting; with room for none ----
        await h("h.ledge.setAuto(false)");
        await h("return h.ledge.stand()");
        await waitFor(standing, 8000, 50);
        await sleep(300);
        check((await h("return h.ledge.sit(a)", "duck")) && (await waitFor(seated, 8000, 50)), "sitting between her feet (the widest way but one)");
        await h("h.ledge.setAuto(true)");
        st = await state();
        const mid0 = Math.round(middle(st));
        // (kneeling needs 3.7 of her units to each side, squatting 3.9)
        const one = { ...flung, x: Math.round(mid0 - 3.8 * unitPx), width: Math.round(7.6 * unitPx) };
        mark = logText().length;
        await setWindows([one]);
        const kneels = await waitFor(async () => (await seated()) && (await page()).pose === "kneel", 15_000, 50);
        check(kneels && (await waitLogged("站起来（窗口变窄，坐不下了）", mark)), `the window's top only wide enough for kneeling (${one.width} px): she gets up, and kneels there`);
        await h("h.ledge.leftAlone(a)", 12);
        await sleep(1500);
        check((await seated()) && (await page()).pose === "kneel" && !(await mind()).again, "no other way to sit there: she stays as she is");
        // (the edge needs 3 of her units to each side)
        const none = { ...flung, x: Math.round(mid0 - 3.3 * unitPx), width: Math.round(6.6 * unitPx) };
        mark = logText().length;
        await setWindows([none]);
        const up = await waitFor(standing, 10_000, 50);
        await sleep(3500);
        md = await mind();
        check(up && md.state === "off" && md.why === "narrow" && (await perchKind()) === "window" && (await waitLogged("这个窗口顶太窄，她照旧站着", mark)), `no room up there for any of the four (${none.width} px): under 「在顶上」 she stands on it`);
        // (on her feet again her standing loop may start a motion, and her window has room for it until it ends)
        const back = await waitFor(async () => {
            const b = (await state()).bounds;
            return b.height === stood.height && b.width === stood.width;
        }, 15_000, 100);
        st = await state();
        const motionRoom = await h("return h.idle.extent()");
        check(back, `her window is as it was before she sat (${st.bounds.width}×${st.bounds.height}${motionRoom ? `; room for a motion: ${JSON.stringify(motionRoom)}` : ""})`);
        await h("return h.ledge.menuClick(a)", "随她");
        check(await waitFor(seatedOn("edge"), 10_000, 50), `under 「随她」 she sits on its edge (${(await page()).pose})`);
        await h("return h.ledge.menuClick(a)", "在顶上");
        check((await waitFor(standing, 10_000, 50)) && readConfig().onWindow === "top", "「在顶上」 again: she gets up, and stands");

        // ---- wide again: up she goes; the window closed: she lets go and lands on her feet ----
        await setWindows([flung]);
        check(await waitFor(seatedOn("top"), 12_000, 50), `the window wide again: she sits down on top of it (${(await page()).pose})`);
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
        check(samples.some((x) => x.phase === "dropping" && x.hung > 0) && pg.phase === "off" && pg.hung === 0 && pg.cut === null && pg.tucked.length === 0 && (await loose()) === RIBBON.length, "her legs let go of the pose on the way; nothing is left of it, all of her is drawn, her ribbon hangs by itself");
        const drawn = await bones(["左足首", "右足首", "頭"]);
        check(near(drawn["左足首"][1], drawn["右足首"][1], 0.3) && drawn["頭"][1] > 14 * s, `she stands straight (ankles ${drawn["左足首"][1].toFixed(2)} / ${drawn["右足首"][1].toFixed(2)}, head ${drawn["頭"][1].toFixed(1)})`);

        await sleep(500);
        check(run.errors.length === 0, `no renderer errors while she sat on top of windows${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    } finally {
        await run.app.close();
    }
}
