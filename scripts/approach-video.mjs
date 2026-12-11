// A screen recording of her walking up to you (macOS), for seeing the five visits with her real model and walks.
//   node scripts/approach-video.mjs <her .pmx> <走路 folder> <out .mov> [--seconds 110] [--kinds cute,greet,smile,stare,sulk] [--size S|M|L]
// The 走路 folder is her idle folder's: 走路.vmd, and 走近.vmd / 快走.vmd / 开心.vmd if there (missing ones fall back to
// 走路.vmd). She lands at the bottom of the screen, then comes over once for each kind, a few seconds apart.
// Builds nothing: run `npm run build` first. Needs Playwright, which the project doesn't install (`npm i --no-save playwright`). Uses a throwaway settings folder (your own is not touched); if her own
// app is running, both of her are on the screen. Records the main screen with `screencapture -v`, which needs Screen
// Recording permission for the app the command runs in (System Settings → 隐私与安全性 → 录屏与系统录音).
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "darwin") {
    console.error("approach-video records the screen with macOS's screencapture: run it on the Mac");
    process.exit(2);
}
const args = process.argv.slice(2);
const flag = (name, fallback) => {
    const i = args.indexOf(name);
    return i >= 0 ? (args.splice(i, 2)[1] ?? fallback) : fallback;
};
const seconds = Number(flag("--seconds", "110")) || 110;
const kinds = flag("--kinds", "cute,greet,smile,stare,sulk").split(",").filter(Boolean);
const size = flag("--size", "M");
const [model, walkDir, out] = args.map((a) => resolve(a));
if (!model || !walkDir || !out || !existsSync(model) || !existsSync(join(walkDir, "走路.vmd"))) {
    console.error("usage: node scripts/approach-video.mjs <her .pmx> <走路 folder with 走路.vmd> <out .mov> [--seconds 110] [--kinds cute,greet,smile,stare,sulk] [--size S|M|L]");
    process.exit(2);
}
mkdirSync(dirname(out), { recursive: true });

const require = createRequire(import.meta.url);
const { _electron: electron } = require("playwright");
const electronPath = require("electron");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const work = mkdtempSync(join(tmpdir(), "phrolova-approach-video-"));
const userData = join(work, "userData");
const idleDir = join(work, "待机动作");
mkdirSync(userData, { recursive: true });
mkdirSync(join(idleDir, "走路"), { recursive: true });
for (const f of readdirSync(walkDir)) if (f.toLowerCase().endsWith(".vmd")) copyFileSync(join(walkDir, f), join(idleDir, "走路", f));
writeFileSync(join(userData, "config.json"), JSON.stringify({ models: [{ name: basename(model, ".pmx"), path: model }], currentModel: model, rotation: 0, size }, null, 2));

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
    pet.on("console", (m) => {
        if (m.text().startsWith("[走近]") || m.text().includes("[待机] 走路")) console.log(m.text());
    });
    await pet.waitForFunction(() => !!window.__phrolova?.stage?.model, null, { timeout: 90_000 });
    const h = (fn, a) => app.evaluate((_e, [body, arg]) => new Function("h", "a", body)(globalThis.__phrolovaMain, arg), [fn, a]);
    const until = async (test, ms) => {
        for (let t = 0; t < ms; t += 100) {
            if (await test()) return true;
            await sleep(100);
        }
        return false;
    };
    await until(async () => (await h("return h.walk.perch()")) === "ground", 15_000);
    await h("h.walk.setEnv(a)", { idleSec: 30, quiet: false, hour: 15, fullScreen: false });
    await h("h.walk.set(a)", { stroll: "off" });
    await sleep(2500);

    recorder = spawn("screencapture", ["-v", "-V", String(seconds), "-x", "-C", out], { stdio: "inherit" });
    let recorderCode = null;
    const recorded = new Promise((r) => recorder.on("exit", (code) => r((recorderCode = code ?? -1))));
    const t0 = Date.now();
    await sleep(2500);
    if (recorderCode !== null) {
        recorder = null;
        throw new Error(`screencapture stopped at once (exit ${recorderCode}): give the app this runs in Screen Recording permission, then try again`);
    }
    for (const kind of kinds) {
        const s = Date.now();
        const ok = await h("return h.walk.approach(a)", kind);
        console.log(`${kind}: ${ok ? "came over and went back" : "did not come"} at ${((s - t0) / 1000).toFixed(1)} s, ${((Date.now() - s) / 1000).toFixed(1)} s long`);
        await sleep(3000);
    }
    const left = seconds * 1000 - (Date.now() - t0);
    if (left < 0) console.log(`the recording ended ${Math.round(-left / 1000)} s before she was done: try --seconds ${Math.ceil((Date.now() - t0) / 1000) + 5}`);
    await recorded;
    recorder = null;
    if (!existsSync(out)) throw new Error(`screencapture ended (exit ${recorderCode}) without writing ${out}`);
    console.log(`saved ${out}`);
} finally {
    if (recorder) recorder.kill("SIGINT");
    await app.close().catch(() => undefined);
    rmSync(work, { recursive: true, force: true });
}
