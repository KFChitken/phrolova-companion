// A short screen recording of her walking on the desktop (macOS), for seeing what the walking looks like on a real
// screen with her real model and walking motion.
//   node scripts/walk-video.mjs <her .pmx> <走路.vmd> <out .mov> [--seconds 95] [--short] [--fast <快走.vmd>] [--happy <开心.vmd>]
// She walks to the other side and back to her spot, strolls twice, steps aside from a (pretend) mouse behind her and
// back, walks to the middle of the screen as at bedtime, and goes back to her spot. --short: only to the other side
// and back (for comparing walking motions; give --seconds to match, about 25). --fast / --happy: then also a short
// walk away and back in her quick walk (sulking, in a hurry) and in her happy walk.
// Builds nothing: run `npm run build` first. Uses a throwaway settings folder (your own is not touched); if her own
// app is running, both of her are on the screen. Records the main screen with `screencapture -v`, which needs Screen
// Recording permission for the app the command runs in (System Settings → 隐私与安全性 → 录屏与系统录音).
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "darwin") {
    console.error("walk-video records the screen with macOS's screencapture: run it on the Mac");
    process.exit(2);
}
const args = process.argv.slice(2);
const at = args.indexOf("--seconds");
const seconds = at >= 0 ? Number(args.splice(at, 2)[1]) || 95 : 95;
const styleArg = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 ? resolve(args.splice(i, 2)[1] ?? "") : null;
};
const styles = [
    ["fast", "快走", styleArg("--fast")],
    ["happy", "开心", styleArg("--happy")]
].filter(([, , path]) => path);
for (const [, , path] of styles) {
    if (!existsSync(path)) {
        console.error(`no such walking motion: ${path}`);
        process.exit(2);
    }
}
const shortAt = args.indexOf("--short");
const short = shortAt >= 0;
if (short) args.splice(shortAt, 1);
const [model, walkVmd, out] = args.map((a) => resolve(a));
if (!model || !walkVmd || !out || !existsSync(model) || !existsSync(walkVmd)) {
    console.error("usage: node scripts/walk-video.mjs <her .pmx> <走路.vmd> <out .mov> [--seconds 95] [--short] [--fast <快走.vmd>] [--happy <开心.vmd>]");
    process.exit(2);
}
mkdirSync(dirname(out), { recursive: true });

const require = createRequire(import.meta.url);
const { _electron: electron } = require("playwright");
const electronPath = require("electron");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const work = mkdtempSync(join(tmpdir(), "phrolova-walk-video-"));
const userData = join(work, "userData");
const idleDir = join(work, "待机动作");
mkdirSync(userData, { recursive: true });
mkdirSync(join(idleDir, "走路"), { recursive: true });
copyFileSync(walkVmd, join(idleDir, "走路", "走路.vmd"));
for (const [, name, path] of styles) copyFileSync(path, join(idleDir, "走路", `${name}.vmd`));
writeFileSync(join(userData, "config.json"), JSON.stringify({ models: [{ name: basename(model, ".pmx"), path: model }], currentModel: model, rotation: 0 }, null, 2));

const app = await electron.launch({
    executablePath: electronPath,
    args: [root],
    // PHROLOVA_DEBUG gives the hooks below; the fake chat keeps her from calling the real model
    env: { ...process.env, PHROLOVA_DEBUG: "1", PHROLOVA_FAKE_CHAT: "1", PHROLOVA_USER_DATA: userData, PHROLOVA_IDLE_DIR: idleDir },
    timeout: 60_000
});
let recorder = null;
try {
    const pet = await app.firstWindow();
    // which walking motion she uses, and how (one stride of a walk that walks off, the pace)
    pet.on("console", (m) => {
        if (m.text().includes("[待机] 走路") || m.text().includes("按她的腿调步子")) console.log(m.text());
    });
    await pet.waitForFunction(() => !!window.__phrolova?.stage?.model, null, { timeout: 90_000 });
    const h = (fn, a) => app.evaluate((_e, [body, arg]) => new Function("h", "a", body)(globalThis.__phrolovaMain, arg), [fn, a]);
    const walking = async () => !!(await h("return h.walk.state()"))?.walking;
    const until = async (test, ms) => {
        for (let t = 0; t < ms; t += 100) {
            if (await test()) return true;
            await sleep(100);
        }
        return false;
    };
    /** Wait for a walk to start (within `startMs`) and end, then a moment standing */
    const walked = async (what, pause = 1800, startMs = 3000) => {
        const started = await until(walking, startMs);
        await until(async () => !(await walking()), 30_000);
        console.log(`${started ? "walked" : "did not walk"}: ${what}`);
        await sleep(pause);
    };
    // she lands at the bottom of the screen; nothing of her own until asked (as if you had just paused typing)
    await until(async () => (await h("return h.walk.perch()")) === "ground", 15_000);
    await h("h.walk.setEnv(a)", { idleSec: 30, quiet: false, hour: 15, fullScreen: false });
    await h("h.walk.set(a)", { stroll: "off" });
    await sleep(2500);

    // --short: only the strip along the bottom of the screen where she walks (smaller files to compare)
    const box = await h("return h.state()");
    const strip = short ? ["-R", [box.workArea.x, Math.max(0, box.bounds.y - 20), box.workArea.width, box.workArea.y + box.workArea.height - Math.max(0, box.bounds.y - 20)].map(Math.round).join(",")] : [];
    recorder = spawn("screencapture", ["-v", "-V", String(seconds), "-x", "-C", ...strip, out], { stdio: "inherit" });
    let recorderCode = null;
    const recorded = new Promise((r) => recorder.on("exit", (code) => r((recorderCode = code ?? -1))));
    const t0 = Date.now();
    await sleep(2500);
    // without Screen Recording permission it quits at once (and macOS asks for the permission)
    if (recorderCode !== null) {
        recorder = null;
        throw new Error(`screencapture stopped at once (exit ${recorderCode}): give the app this runs in Screen Recording permission, then try again`);
    }

    await h("return h.walk.menuClick(false, '走到另一边')");
    await walked("to the other side");
    await h("return h.walk.menuClick(false, '回自己的位置')");
    await walked("back to her spot");
    // her other walks: a little way towards the middle of the screen and back
    for (const [style, name] of styles) {
        // her window has given back the room for her skirt by now (it keeps it a moment after she stops)
        await sleep(1000);
        const st = await h("return h.state()");
        const home = st.bounds.x;
        const toMiddle = st.bounds.x + st.bounds.width / 2 < st.workArea.x + st.workArea.width / 2 ? 1 : -1;
        void h("return h.walk.to(a[0], a[1])", [home + toMiddle * Math.round(st.workArea.width * 0.3), style]);
        await walked(`${name} (${style}): away`);
        void h("return h.walk.to(a[0], a[1])", [home, style]);
        await walked(`${name} (${style}): back`);
    }
    if (!short) {
        await h("h.walk.set(a)", { stroll: "often" });
        void h("return h.walk.stroll(false)");
        await walked("a stroll");
        void h("return h.walk.stroll(true)");
        await walked("a longer stroll");
        await h("h.walk.set(a)", { stroll: "off" });

        // the mouse (pretend) behind her, beside her waist: she steps aside, and back once it has gone
        const st = await h("return h.state()");
        await h("h.setFakeCursor(a)", { x: st.bounds.x + Math.round(st.bounds.width * 0.15), y: st.bounds.y + Math.round(st.bounds.height * 0.55) });
        void h("return h.walk.aside()");
        await walked("stepping aside", 1500);
        await h("h.setFakeCursor(a)", { x: st.workArea.x + 5, y: st.workArea.y + 5 });
        // she waits until the mouse has been gone a while (8 s) before going back
        await walked("back after the mouse has gone", 1800, 12_000);

        await h("h.walk.comeOver()");
        await walked("to the middle, as at bedtime");
        await h("return h.walk.menuClick(false, '回自己的位置')");
        await walked("back to her spot");
    }

    const left = seconds * 1000 - (Date.now() - t0);
    if (left < 0) console.log(`the recording ended ${Math.round(-left / 1000)} s before the walking did: try --seconds ${Math.ceil((Date.now() - t0) / 1000) + 5}`);
    await recorded;
    recorder = null;
    if (!existsSync(out)) throw new Error(`screencapture ended (exit ${recorderCode}) without writing ${out}`);
    console.log(`saved ${out}`);
} finally {
    if (recorder) recorder.kill("SIGINT");
    await app.close().catch(() => undefined);
    rmSync(work, { recursive: true, force: true });
}
