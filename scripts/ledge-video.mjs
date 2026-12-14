// A screen recording of her sitting on the edge of another app's window (macOS), for seeing it with her real model
// on a real screen.
//   node scripts/ledge-video.mjs <her .pmx> <out .mov> [--top] [--size S|M|L] [--seconds 96] [--backdrop] [--whole] [--talk] [--dry]
// The other app's window is one this opens for her: a second Electron showing a page of plain text. To macOS, and so
// to her app, it is a window like any other, and one this script can drag, fling, make narrower and close on cue.
// She stands on it and sits down on its edge, each of the four ways; rides it as it is dragged; holds on when it is
// flung; moves along as it gets narrower; is picked up and let go over its edge (caught back on it), pulled down in
// front of it and let go (she drops to the bottom of the screen), carried back up over its top (she lands standing
// and sits down by herself); gets up when 「站着」 is chosen and sits again with 「随她」; and falls when the window
// closes. Each step is printed with its time in the recording.
// --top: on top of the window instead (在顶上): she sits down there each of the four ways, getting up in between;
// rides the window as it is dragged and shaken; is picked up and let go over it (its edge takes her, and she climbs
// back up); under 「随她」 sits down on its edge when her time up there is over, and climbs up again when she has been
// left alone; and falls when the window closes.
// --backdrop: a plain sheet behind the window, so nothing else that is on the screen gets into the recording.
// --whole: record the whole main screen, not just the part she is in.
// --talk: she has a word about sitting there (her pre-made lines 「坐在窗口上」: sat down, the window carried or flung,
// put back) every time her rules let her, where in real use she mostly says nothing; in a run like this one she is
// silent about it otherwise. Whatever pre-made line she says is printed with the steps.
// --dry: no recording (to try the steps). On other systems than macOS, where her app cannot see other apps'
// windows, the window is told to her app the way tests do it.
// Builds nothing: run `npm run build` first. Needs Playwright, which the project doesn't install
// (`npm i --no-save playwright`). Uses a throwaway settings folder (your own is not touched); if her own app is
// running, both of her are on the screen. Records with `screencapture -v`, which needs Screen Recording permission
// for the app the command runs in (System Settings → 隐私与安全性 → 录屏与系统录音).
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const mac = process.platform === "darwin";
const args = process.argv.slice(2);
const has = (name) => {
    const i = args.indexOf(name);
    if (i >= 0) args.splice(i, 1);
    return i >= 0;
};
const flag = (name, fallback) => {
    const i = args.indexOf(name);
    return i >= 0 ? (args.splice(i, 2)[1] ?? fallback) : fallback;
};
const dry = has("--dry");
const whole = has("--whole");
const backdrop = has("--backdrop");
const onTop = has("--top");
const talk = has("--talk");
const size = flag("--size", "M");
const seconds = Number(flag("--seconds", "96")) || 96;
const [model, out] = args.map((a) => resolve(a));
if (!model || !existsSync(model) || (!dry && !out)) {
    console.error("usage: node scripts/ledge-video.mjs <her .pmx> <out .mov> [--top] [--size S|M|L] [--seconds 96] [--backdrop] [--whole] [--talk] [--dry]");
    process.exit(2);
}
if (!mac && !dry) {
    console.error("ledge-video records the screen with macOS's screencapture: run it on the Mac (--dry tries the steps without recording)");
    process.exit(2);
}
// Linux without a display (--dry in a container): under xvfb. Its pointer rests in the middle of the screen and
// cannot be moved from here, and real mouse moves over her get in the way of the pretend ones: the screen is tall,
// so she is never up there
if (process.platform === "linux" && !process.env.DISPLAY && !process.env.LEDGE_VIDEO_UNDER_XVFB) {
    const run = spawn("xvfb-run", ["-a", "-s", "-screen 0 1470x2400x24", process.execPath, ...process.argv.slice(1)], { stdio: "inherit", env: { ...process.env, LEDGE_VIDEO_UNDER_XVFB: "1" } });
    await new Promise((done) => run.on("exit", (code) => done((process.exitCode = code ?? 1))));
    process.exit();
}
if (out) mkdirSync(dirname(out), { recursive: true });

const require = createRequire(import.meta.url);
const { _electron: electron } = require("playwright");
const electronPath = require("electron");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (test, ms, every = 100) => {
    for (let t = 0; t < ms; t += every) {
        if (await test()) return true;
        await sleep(every);
    }
    return !!(await test());
};

const work = mkdtempSync(join(tmpdir(), "phrolova-ledge-video-"));
const userData = join(work, "userData");
const idleDir = join(work, "待机动作");
const otherDir = join(work, "window");
mkdirSync(userData, { recursive: true });
mkdirSync(idleDir, { recursive: true });
mkdirSync(otherDir, { recursive: true });
writeFileSync(join(userData, "config.json"), JSON.stringify({ models: [{ name: basename(model, ".pmx"), path: model }], currentModel: model, rotation: 0, size, onWindow: onTop ? "top" : "auto" }, null, 2));

// ---- the other app: one ordinary window (and, with --backdrop, a plain sheet behind it) ----
writeFileSync(join(otherDir, "package.json"), JSON.stringify({ name: "ledge-video-window", main: "main.js" }));
writeFileSync(
    join(otherDir, "page.html"),
    `<!doctype html><meta charset="utf-8"><title>便签</title>
<style>
    body { margin: 0; font: 15px/1.9 -apple-system, "PingFang SC", sans-serif; color: #4a4338; background: #f7f2e6; }
    main { padding: 26px 34px; }
    h1 { font-size: 19px; margin: 0 0 10px; font-weight: 600; }
    p { margin: 0; border-bottom: 1px solid #e3dccb; }
</style>
<main><h1>便签</h1><p>这是录视频用的一个普通窗口。</p><p>&nbsp;</p><p>&nbsp;</p><p>&nbsp;</p><p>&nbsp;</p><p>&nbsp;</p><p>&nbsp;</p><p>&nbsp;</p></main>`
);
writeFileSync(join(otherDir, "sheet.html"), `<!doctype html><meta charset="utf-8"><title>底板</title><style>html { background: #5d7389; }</style>`);
writeFileSync(
    join(otherDir, "main.js"),
    `const { app, BrowserWindow } = require("electron");
const path = require("node:path");
const rect = (text) => {
    const [x, y, width, height] = String(text || "").split(",").map(Number);
    return [x, y, width, height].every(Number.isFinite) ? { x, y, width, height } : null;
};
app.whenReady().then(() => {
    const sheet = rect(process.env.LEDGE_VIDEO_BACKDROP);
    if (sheet) {
        globalThis.sheet = new BrowserWindow({ ...sheet, frame: false, focusable: false, hasShadow: false, resizable: false, backgroundColor: "#5d7389" });
        // (a window with no page in it never gets ready for Playwright, which then waits for it until the launch times out)
        void globalThis.sheet.loadFile(path.join(__dirname, "sheet.html"));
    }
    const note = new BrowserWindow({ ...rect(process.env.LEDGE_VIDEO_WINDOW), title: "便签", backgroundColor: "#f7f2e6", minWidth: 120, minHeight: 120 });
    void note.loadFile(path.join(__dirname, "page.html"));
    globalThis.note = note;
});
app.on("window-all-closed", () => app.quit());
`
);

const launchArgs = mac ? [] : ["--no-sandbox"];
const app = await electron.launch({
    executablePath: electronPath,
    args: [...launchArgs, root],
    // PHROLOVA_DEBUG gives the hooks below; the fake chat keeps her from calling the real model
    env: { ...process.env, PHROLOVA_DEBUG: "1", PHROLOVA_FAKE_CHAT: "1", PHROLOVA_USER_DATA: userData, PHROLOVA_IDLE_DIR: idleDir, ...(mac ? {} : { PHROLOVA_SOFTWARE_GL: "1" }) },
    timeout: 60_000
});
let other = null;
let recorder = null;
let mirror = null;
let listening = null;
try {
    const pet = await app.firstWindow();
    pet.on("console", (m) => {
        if (m.text().startsWith("[坐窗沿]")) console.log(`        ${m.text()}`);
    });
    await pet.waitForFunction(() => !!window.__phrolova?.stage?.model, null, { timeout: 90_000 });
    const h = (fn, a) => app.evaluate((_e, [body, arg]) => new Function("h", "a", body)(globalThis.__phrolovaMain, arg), [fn, a]);
    const p = (fn, a) => pet.evaluate(([body, arg]) => new Function("p", "a", body)(window.__phrolova, arg), [fn, a]);
    const state = () => h("return h.state()");
    const mind = () => h("return h.ledge.state()");
    const page = () => p("return p.ledge.debug.state()");
    const perch = () => h("return h.walk.perch()");
    const seated = async () => (await mind()).state === "seated" && (await page()).phase === "seated";
    const standing = async () => (await mind()).state === "off" && (await page()).phase === "off";

    // she lands where her app starts her; nothing of her own until asked
    await until(async () => !(await state()).falling, 15_000);
    await h("h.walk.setEnv(a)", { idleSec: 30, quiet: false, hour: 15, fullScreen: false });
    await h("h.walk.set(a)", { stroll: "off" });
    await sleep(2000);

    // ---- where the window goes: low enough for her to stand on it with her head on the screen, high enough for her legs ----
    // (and, where the screen has the room, a window of an ordinary height with some air over her head)
    const st0 = await state();
    const info = (await mind()).info;
    const display = await app.evaluate(({ screen, BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find((b) => b.getTitle() === "弗洛洛");
        const d = screen.getDisplayMatching(win.getBounds());
        return { bounds: d.bounds, workArea: d.workArea };
    });
    const area = display.workArea;
    const ground = area.y + area.height;
    const k = st0.metrics.worldPerPx;
    const foot = st0.footOffset;
    const legs = info.legs / k;
    const half = info.half / k;
    const highest = display.bounds.y + foot + 4;
    const lowest = ground - legs - 10;
    console.log(`screen ${display.bounds.width}×${display.bounds.height}, room for windows ${area.width}×${area.height} from y ${area.y}; size ${size}: she stands ${Math.round(foot)} px tall in her window, her legs hang ${Math.round(legs)} px, she needs ${Math.round(half)} px of edge to each side`);
    console.log(`she can sit on a window whose top is between y ${Math.round(highest)} and y ${Math.round(lowest)} on this screen`);
    if (!info.ok) throw new Error("this model cannot sit (her page found no legs to hang): see the app's log");
    if (onTop && !info.top) throw new Error("this model cannot sit on top of a window (her page could not work out the poses): see the app's log");
    if (lowest < highest) throw new Error(`no window on this screen is both low enough for her to stand on and high enough for her legs at size ${size}: try --size S`);
    const top = Math.round(Math.min(lowest, Math.max(highest + 110, ground - 420)));
    const reach = 240; // how far the window is dragged, and room for it on the right
    const width = Math.round(Math.min(820, area.width - reach - 2 * 300));
    // (on top of the window the widest way of sitting takes 8 of her units to each side, the edge 3)
    if (width < (onTop ? 6 : 4) * half) throw new Error(`the screen is too narrow for this (${area.width} px)`);
    const left = area.x + Math.round((area.width - width - reach) / 2);
    const home = { x: left, y: top, width, height: Math.max(160, ground - top) };
    // her place on it: right of the middle, so the window's right end can come in past her
    const mid = left + Math.round(width * 0.62);

    other = await electron.launch({
        executablePath: electronPath,
        args: [...launchArgs, otherDir],
        env: { ...process.env, LEDGE_VIDEO_WINDOW: [home.x, home.y, home.width, home.height].join(","), ...(backdrop ? { LEDGE_VIDEO_BACKDROP: [area.x, area.y, area.width, area.height].join(",") } : {}) },
        timeout: 60_000
    });
    await other.firstWindow();
    if (!(await until(() => other.evaluate(() => !!globalThis.note), 10_000))) throw new Error("the window for her to sit on did not open");
    // (a window manager may move a new window: put it where it is meant to be, in front)
    await other.evaluate((_e, b) => (globalThis.note.setBounds(b), globalThis.note.moveTop()), home);
    const noteBounds = () => other.evaluate(() => (globalThis.note && !globalThis.note.isDestroyed() ? globalThis.note.getBounds() : null));
    /** The window goes to these bounds over `ms`, eased like a hand moving it (keys left out stay as they are) */
    const glide = (to, ms) =>
        other.evaluate(
            (_e, [goal, time]) =>
                new Promise((done) => {
                    const win = globalThis.note;
                    const from = win.getBounds();
                    const t0 = Date.now();
                    const timer = setInterval(() => {
                        const t = Math.min(1, (Date.now() - t0) / time);
                        const e = t * t * (3 - 2 * t);
                        const at = (key) => Math.round(from[key] + ((goal[key] ?? from[key]) - from[key]) * e);
                        win.setBounds({ x: at("x"), y: at("y"), width: at("width"), height: at("height") });
                        if (t >= 1) {
                            clearInterval(timer);
                            done();
                        }
                    }, 8);
                }),
            [to, ms]
        );
    if (!mac) {
        // her app only reads other apps' windows on macOS: tell it this one, as tests do
        const tell = async () => {
            // (closed, its app is gone too: asking it fails)
            const b = await noteBounds().catch(() => null);
            await h("h.setFakeWindows(a)", b ? [{ id: 1, ...b }] : []);
        };
        let telling = false;
        mirror = setInterval(() => {
            if (telling) return;
            telling = true;
            void tell()
                .catch(() => undefined)
                .finally(() => (telling = false));
        }, 50);
    }
    await sleep(1500);

    /** Her window put where her middle is at `x` on the screen, her feet at `feetY` */
    const petTo = (x, feetY) =>
        app.evaluate(
            ({ BrowserWindow }, [m, y]) => {
                const win = BrowserWindow.getAllWindows().find((b) => b.getTitle() === "弗洛洛");
                win.setPosition(Math.round(m - win.getBounds().width / 2), Math.round(y));
            },
            [x, feetY - foot]
        );
    await petTo(mid, top - 40);
    await sleep(200);
    await h("h.startFall()");
    if (!(await until(async () => (await perch()) === "window" && !(await state()).falling, 8000))) throw new Error(`she did not land on the window (she is on: ${await perch()})`);
    await sleep(1200);

    // the real mouse pointer has to be out of her way: when it moves over her, it answers for the pretend one
    if (mac) {
        const reach2 = info.wide / k + 60;
        const inTheWay = async () => {
            const c = await app.evaluate(({ screen }) => screen.getCursorScreenPoint());
            return c.x > mid - 140 - reach2 && c.x < mid + 380 + reach2 && c.y > top - foot - 180;
        };
        if (await inTheWay()) {
            console.log("the mouse pointer is where she is going to be: move it to the right edge of the screen and leave it there (waiting up to 15 s)");
            console.log((await until(async () => !(await inTheWay()), 15_000, 200)) ? "thank you" : "it is still there: going on anyway");
        }
    }

    // ---- the recording: the part of the screen she is in ----
    let t0 = Date.now();
    const said = [];
    const say = (text) => {
        const line = `${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${text}`;
        said.push(line);
        console.log(line);
    };
    if (!dry) {
        const x0 = Math.max(area.x, left - 300);
        const x1 = Math.min(area.x + area.width, left + width + reach + 300);
        const y0 = Math.max(backdrop ? area.y : display.bounds.y, top - foot - 130);
        const strip = whole ? [] : ["-R", [x0, y0, x1 - x0, ground - y0].map(Math.round).join(",")];
        recorder = spawn("screencapture", ["-v", "-V", String(seconds), "-x", ...strip, out], { stdio: "inherit" });
        let recorderCode = null;
        recorder.on("exit", (code) => (recorderCode = code ?? -1));
        t0 = Date.now();
        await sleep(2000);
        // without Screen Recording permission it quits at once (and macOS asks for the permission)
        if (recorderCode !== null) {
            recorder = null;
            throw new Error(`screencapture stopped at once (exit ${recorderCode}): give the app this runs in Screen Recording permission, then try again`);
        }
    }
    const names = { side: "侧身跷腿", lean: "并腿前倾", front: "正面跷腿", knee: "踩窗沿抱膝", kneel: "正座", duck: "鸭子坐", squat: "踮脚蹲", profile: "侧身屈膝坐" };
    // what she says meanwhile (her pre-made lines), each with the kind of thing it was said about
    if (talk) await h("h.ledge.talk(true)");
    let heard = (await h("return h.presets.reactions()")).at(-1)?.n ?? 0;
    listening = setInterval(() => {
        h("return h.presets.reactions()")
            .then((all) => {
                for (const r of all) {
                    if (r.n <= heard) continue;
                    heard = r.n;
                    const what = r.what.what;
                    if (r.reaction.kind === "line") say(`        she says 「${r.reaction.text}」 (${[what.kind, what.zone ?? what.event].filter(Boolean).join(" · ")})`);
                }
            })
            .catch(() => undefined);
    }, 300);
    /** How far the top of her head is above the line she stands or sits on (px), as drawn right now */
    const tall = async () => {
        const b = (await state()).bounds;
        const line = (await page()).phase === "seated" ? Math.round(await p("return p.ledge.clickLine()")) : Math.round((await state()).footOffset);
        const head = await p(`for (let y = 2; y < a.line; y += 3) for (let x = a.mid - 160; x <= a.mid + 160; x += 8) if (p.onHer(x, y)) return y; return null`, { line, mid: Math.round(b.width / 2) });
        return head === null ? null : line - head;
    };

    /** A point on her body above the window's line (px in her window), to take hold of her by */
    const grip = async () => {
        const line = Math.round(await p("return p.ledge.clickLine()"));
        const b = (await state()).bounds;
        return p(`for (const up of [150, 110, 190, 70, 230, 40]) for (let dx = 0; dx < 100; dx += 4) for (const x of [a.mid + dx, a.mid - dx]) if (p.onHer(x, a.line - up) && !p.ledge.overLegs({ x, y: a.line - up })) return { x, y: a.line - up }; return null`, { line, mid: Math.round(b.width / 2) });
    };
    /**
     * Press on her at `at` (px in her window) and carry her by (dx, dy) over `ms`, in steps small enough for her app
     * to keep up. Returns how to let go; null when the press did not take hold of her (the real mouse, moved over
     * her meanwhile, answers for the pretend one)
     */
    const carry = async (at, dx, dy, ms) => {
        const from = (await state()).bounds;
        for (let attempt = 0; attempt < 3 && !(await state()).dragging; attempt++) {
            await h("h.setFakeCursor(a)", { x: from.x + at.x, y: from.y + at.y });
            // (her page hears of the cursor from her app a moment later, and then takes the mouse for hers)
            await until(async () => !(await state()).ignoringMouse, 2000, 30);
            await pet.mouse.move(at.x + 2, at.y);
            await pet.mouse.move(at.x, at.y);
            await pet.mouse.down();
            if (await until(async () => (await state()).dragging, 1500, 20)) break;
            await pet.mouse.up();
            await sleep(400);
        }
        if (!(await state()).dragging) {
            await h("h.setFakeCursor(a)", null);
            return null;
        }
        const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 12));
        for (let i = 1; i <= steps; i++) {
            await h("h.setFakeCursor(a)", { x: Math.round(from.x + at.x + (dx * i) / steps), y: Math.round(from.y + at.y + (dy * i) / steps) });
            await pet.mouse.move(at.x + (i % 2), at.y);
            await sleep(Math.max(10, ms / steps - 15));
        }
        return async () => {
            await pet.mouse.up();
            await sleep(100);
            // back to the real cursor, wherever it is
            await h("h.setFakeCursor(a)", null);
        };
    };
    const missed = "(the press did not take hold of her: this part is left out)";
    const onGround = async () => (await perch()) === "ground" && !(await state()).falling;
    const onWindow = async () => (await perch()) === "window" && !(await state()).falling;

    if (!onTop) {
        // ---- she sits down, each of the four ways ----
        say(`standing on the window (the top of her head ${await tall()} px above it)`);
        await sleep(1200);
        // (where frames are slow her landing takes longer to settle, and asked to sit before it has, her page says no)
        await until(async () => await p("return p.motion.air < 0.01 && p.motion.held < 0.01"), 15_000, 100);
        if (!(await h("return h.ledge.sit(a)", "side"))) throw new Error(`she cannot sit here: ${JSON.stringify(await mind())}`);
        say(`sits down: ${names.side}`);
        if (!(await until(seated, 10_000, 50))) throw new Error(`she did not sit down: ${JSON.stringify(await mind())}`);
        // from here on as in real use: she sits down by herself, and is caught back on the edge
        await h("h.ledge.setAuto(true)");
        await sleep(5000);
        say(`seated (the top of her head ${await tall()} px above the window's top)`);
        await sleep(500);
        for (const [pose, hold] of [
            ["lean", 5000],
            ["front", 4500]
        ]) {
            await h("h.ledge.pose(a)", pose);
            say(`sits another way: ${names[pose]}`);
            await sleep(1000 + hold - 500);
            say(`seated (the top of her head ${await tall()} px above the window's top)`);
            await sleep(500);
        }

        // ---- the window is dragged, flung, made narrower ----
        // what her page makes of the window's movement meanwhile: how far she leans, how fast she takes it to go, her grip
        const ride = { lean: 0, pace: 0, grip: false };
        const watching = setInterval(
            () =>
                void page()
                    .then((s) => {
                        ride.lean = Math.max(ride.lean, Math.abs(s.lean ?? 0));
                        ride.pace = Math.max(ride.pace, s.pace ?? 0);
                        ride.grip ||= !!s.grip;
                    })
                    .catch(() => undefined),
            60
        );
        say(`the window is dragged ${reach} px to the right and back`);
        await glide({ x: left + reach }, 2000);
        await sleep(1200);
        await glide({ x: left }, 2000);
        await sleep(1500);
        say(`she leaned against it, up to ${ride.lean.toFixed(2)} of her full lean (the window went ${ride.pace.toFixed(1)} of her heights a second at most${ride.grip ? "; she held on to the edge" : ""})`);
        ride.pace = 0;
        ride.grip = false;
        say("the window is shaken hard");
        for (let i = 0; i < 2; i++) {
            await glide({ x: left + 380 }, 220);
            await glide({ x: left }, 220);
        }
        await sleep(1200);
        clearInterval(watching);
        say(`${ride.grip ? "she held on to the edge" : "she did NOT hold on to the edge"} (the window went ${ride.pace.toFixed(1)} of her heights a second at most)`);
        await sleep(1800);
        const narrow = Math.round(mid - left + half - 120);
        say(`the window gets narrower from the right (${width} → ${narrow} px): she moves along it`);
        const before = (await state()).bounds;
        await glide({ width: narrow }, 1500);
        await sleep(1500);
        const moved = Math.round((await state()).bounds.x - before.x);
        say(`she moved ${moved} px along the edge`);
        await glide({ width }, 1200);
        await sleep(1000);

        // ---- picked up from sitting ----
        await h("h.ledge.pose(a)", "knee");
        say(`sits another way: ${names.knee}`);
        await sleep(1000 + 5500);
        say(`seated (the top of her head ${await tall()} px above the window's top)`);
        await sleep(500);

        let hold = await grip();
        say("picked up from sitting, a little up and to the right: her legs hang");
        let letGo = hold ? await carry(hold, 40, -100, 800) : null;
        if (letGo) {
            await sleep(1300);
            await letGo();
            say("let go with her legs still in front of the window");
            const caught = await until(seated, 6000, 30);
            say(caught ? `she is caught back on its edge: ${names[(await mind()).pose] ?? (await mind()).pose}` : `she was NOT caught back on the edge (she is on: ${await perch()})`);
            await sleep(5000);
        } else say(missed);

        if (await seated()) {
            hold = await grip();
            say("picked up again and pulled down in front of the window");
            letGo = hold ? await carry(hold, 0, 70, 600) : null;
            if (letGo) {
                await sleep(600);
                await letGo();
                say("let go there");
                const down = await until(onGround, 8000, 50);
                say(down ? "she drops to the bottom of the screen and lands on her feet" : `she did NOT come down to the bottom of the screen (she is on: ${await perch()})`);
                await sleep(2200);
            } else say(missed);
        }
        // (for what comes next she has to be at the bottom of the screen: where the pull was left out, she hops down)
        if (!(await onGround())) {
            await h("return h.ledge.stand()").catch(() => false);
            await h("return h.ledge.toGround()").catch(() => false);
            await until(onGround, 8000, 50);
            await sleep(1000);
        }

        if (await onGround()) {
            // carried back up over the window's top and let go above it: she lands standing, and sits down by herself
            const b = (await state()).bounds;
            const line = b.y + (await state()).footOffset;
            const at = await p(`for (const up of [0.55, 0.45, 0.65, 0.35, 0.75]) for (let dx = 0; dx < 100; dx += 4) for (const x of [a.mid + dx, a.mid - dx]) if (p.onHer(x, Math.round(a.feet * (1 - up)))) return { x, y: Math.round(a.feet * (1 - up)) }; return null`, { feet: Math.round(line - b.y), mid: Math.round(b.width / 2) });
            say("carried back up over the top of the window");
            letGo = at ? await carry(at, mid - (b.x + b.width / 2), top - 60 - line, 1400) : null;
            if (letGo) {
                await sleep(500);
                await letGo();
                say("let go above it");
                const landed = await until(onWindow, 6000, 50);
                say(landed ? "she lands standing on the window" : `she did NOT land on the window (she is on: ${await perch()})`);
                const sat = landed && (await until(seated, 10_000, 50));
                say(sat ? `after a moment she sits down by herself: ${names[(await mind()).pose] ?? (await mind()).pose}` : "she did NOT sit down by herself");
                await sleep(4000);
            } else say(missed);
        }
        // (for the menu she sits on the window: where she was not carried there, she is put there)
        if (!(await seated()) && (await noteBounds().catch(() => null)) !== null) {
            if (!(await onWindow())) {
                await petTo(mid, top - 40);
                await sleep(200);
                await h("h.startFall()");
                await until(onWindow, 8000, 50);
            }
            await until(seated, 10_000, 50);
            await sleep(2500);
        }

        // ---- the menu ----
        if (await seated()) {
            await h("return h.ledge.menuClick(a)", "站着");
            say("「在窗口上 → 站着」: she gets up");
            const up = await until(standing, 8000, 50);
            if (!up) say("she did NOT get up");
            await sleep(2500);
            await h("return h.ledge.menuClick(a)", "随她");
            say("「在窗口上 → 随她」");
            const again = await until(seated, 10_000, 50);
            say(again ? `she sits down again: ${names[(await mind()).pose] ?? (await mind()).pose}` : "she did NOT sit down again");
            await sleep(3500);
        }
    } else {
        // ---- on top of the window: she sits down there, each of the four ways, getting up in between ----
        say(`standing on the window (the top of her head ${await tall()} px above it)`);
        await sleep(1200);
        // (where frames are slow her landing takes longer to settle, and asked to sit before it has, her page says no)
        await until(async () => await p("return p.motion.air < 0.01 && p.motion.held < 0.01"), 15_000, 100);
        for (const [pose, hold] of [
            ["kneel", 6000],
            ["duck", 5500],
            ["squat", 5500],
            ["profile", 6000]
        ]) {
            if (!(await standing())) {
                await h("return h.ledge.stand()");
                say("gets up");
                await until(standing, 8000, 50);
                await sleep(600);
            }
            if (!(await h("return h.ledge.sit(a)", pose))) throw new Error(`she cannot sit here this way (${pose}): ${JSON.stringify(await mind())}`);
            say(`sits down on top of the window: ${names[pose]}`);
            if (!(await until(seated, 10_000, 50))) throw new Error(`she did not sit down: ${JSON.stringify(await mind())}`);
            await sleep(hold - 500);
            const pg = await page();
            say(`seated (the top of her head ${await tall()} px above the window's top; her picture is cut ${pg.cut} px from the top of her window, tipped back ${pg.tilt}°; put away: ${pg.tucked.join(", ") || "nothing"})`);
            await sleep(500);
        }
        // from here on as in real use: she sits down by herself, and an edge takes her when she is let go over one
        await h("h.ledge.setAuto(true)");

        // ---- the window is dragged, shaken ----
        const ride = { lean: 0, pace: 0 };
        const watching = setInterval(
            () =>
                void page()
                    .then((s) => {
                        ride.lean = Math.max(ride.lean, Math.abs(s.lean ?? 0));
                        ride.pace = Math.max(ride.pace, s.pace ?? 0);
                    })
                    .catch(() => undefined),
            60
        );
        say(`the window is dragged ${reach} px to the right and back`);
        await glide({ x: left + reach }, 2000);
        await sleep(1200);
        await glide({ x: left }, 2000);
        await sleep(1500);
        say(`she leaned against it, up to ${ride.lean.toFixed(2)} of her full lean (the window went ${ride.pace.toFixed(1)} of her heights a second at most)`);
        ride.pace = 0;
        say("the window is shaken hard (up there she has nothing to hold on to: she sways, startled)");
        for (let i = 0; i < 2; i++) {
            await glide({ x: left + 380 }, 220);
            await glide({ x: left }, 220);
        }
        await sleep(1200);
        clearInterval(watching);
        say(`the window went ${ride.pace.toFixed(1)} of her heights a second at most; she is ${(await seated()) ? "still seated on top" : "NOT seated any more"}`);
        await sleep(2500);

        // ---- picked up from there, let go over the window: its edge takes her, then she climbs back up ----
        const hold = await grip();
        say("picked up from on top of the window, a little up: her legs hang");
        const letGo = hold ? await carry(hold, 0, -100, 800) : null;
        if (letGo) {
            await sleep(1300);
            await letGo();
            say("let go over the window, her legs in front of it");
            const caught = await until(async () => (await page()).phase !== "off" && !(await page()).top, 6000, 30);
            say(caught ? `its edge takes her: ${names[(await page()).pose] ?? (await page()).pose}` : `its edge did NOT take her (she is on: ${await perch()})`);
            const back = await until(async () => (await seated()) && (await page()).top, 15_000, 50);
            say(back ? `「在顶上」: she gets up from there and sits back on top: ${names[(await mind()).pose] ?? (await mind()).pose}` : "she did NOT get back on top");
            await sleep(5000);
        } else say(missed);
        // (for the rest she sits on the window: where she was not caught on it, she is put there)
        if (!(await seated()) && (await noteBounds().catch(() => null)) !== null) {
            if (!(await onWindow())) {
                await petTo(mid, top - 40);
                await sleep(200);
                await h("h.startFall()");
                await until(onWindow, 8000, 50);
            }
            await until(seated, 12_000, 50);
            await sleep(2500);
        }

        // ---- 随她: down to the edge when her time up there is over, up again when she has been left alone ----
        if (await seated()) {
            await h("return h.ledge.menuClick(a)", "随她");
            say("「在窗口上 → 随她」: she stays up there for now");
            await sleep(3000);
            await h("h.ledge.leftAlone(a)", 12);
            say("(as if 12 minutes had passed) her time up there is over");
            const down = await until(async () => (await seated()) && !(await page()).top, 12_000, 50);
            say(down ? `she gets up and sits down on the window's edge: ${names[(await mind()).pose] ?? (await mind()).pose}` : "she did NOT sit down on the edge");
            await sleep(6000);
            await h("h.ledge.leftAlone(a)", 25);
            say("(as if 25 minutes had passed with nobody talking to her or touching her)");
            const up = await until(async () => (await seated()) && (await page()).top, 12_000, 50);
            say(up ? `she climbs up onto the top again: ${names[(await mind()).pose] ?? (await mind()).pose}` : "she did NOT climb up again");
            await sleep(6000);
        }
    }

    // ---- the window closes under her ----
    if ((await perch()) === "window") {
        await other.evaluate(() => globalThis.note.close());
        say("the window closes");
        const fell = await until(async () => (await perch()) === "ground" && !(await state()).falling, 8000, 50);
        say(fell ? "she falls to the bottom of the screen and lands on her feet" : `she did NOT come down (she is on: ${await perch()})`);
        await sleep(2500);
    }
    say("end");
    clearInterval(listening);
    listening = null;

    if (recorder) {
        const left = seconds * 1000 - (Date.now() - t0);
        if (left < 0) console.log(`the recording ended ${Math.round(-left / 1000)} s before she was done: try --seconds ${Math.ceil((Date.now() - t0) / 1000) + 5}`);
        if (recorder.exitCode === null) await new Promise((done) => recorder.on("exit", done));
        recorder = null;
        if (!existsSync(out)) throw new Error(`screencapture ended without writing ${out}`);
        writeFileSync(out.replace(/\.[^./]+$/, "") + ".txt", said.join("\n") + "\n");
        console.log(`saved ${out} (and what happens when, beside it)`);
    }
} finally {
    if (mirror) clearInterval(mirror);
    if (listening) clearInterval(listening);
    if (recorder) recorder.kill("SIGINT");
    await other?.close().catch(() => undefined);
    await app.close().catch(() => undefined);
    rmSync(work, { recursive: true, force: true });
}
