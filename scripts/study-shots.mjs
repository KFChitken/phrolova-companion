// Pictures and a short video of her in a study, for checking how she looks at her desk.
//   node scripts/study-shots.mjs <her .pmx> <room .study.json> <out folder> [--hide 材质名,…] [--video 秒] [--only 写谱子,…]
// Builds nothing: run `npm run build` first. Uses a throwaway settings folder (your own is not touched). On Linux
// without a display it re-runs itself under xvfb-run at 1600×900. The video needs ffmpeg.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const W = 1600;
const H = 900;
if (process.platform === "linux" && !process.env.DISPLAY && !process.env.SHOTS_UNDER_XVFB) {
    const r = spawnSync("xvfb-run", ["-a", "-s", `-screen 0 ${W}x${H}x24`, process.execPath, ...process.argv.slice(1)], {
        stdio: "inherit",
        env: { ...process.env, SHOTS_UNDER_XVFB: "1" }
    });
    process.exit(r.status ?? 1);
}

const args = process.argv.slice(2);
const flag = (name) => {
    const i = args.indexOf(name);
    if (i < 0) return null;
    const v = args[i + 1];
    args.splice(i, 2);
    return v;
};
const hide = (flag("--hide") ?? "").split(",").filter(Boolean);
const videoSeconds = Number(flag("--video") ?? 0);
const only = (flag("--only") ?? "").split(",").filter(Boolean);
const [model, study, outDir] = args.map((a) => resolve(a));
if (!model || !study || !outDir) {
    console.error("usage: node scripts/study-shots.mjs <her .pmx> <room .study.json> <out folder> [--hide 材质,…] [--video 秒] [--only 写谱子,…]");
    process.exit(2);
}
mkdirSync(outDir, { recursive: true });

const require = createRequire(import.meta.url);
const { _electron: electron } = require("playwright");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "phrolova-study-"));
const userData = join(work, "userData");
mkdirSync(userData, { recursive: true });
const name = basename(study).replace(/\.study\.json$/i, "");
writeFileSync(
    join(userData, "config.json"),
    JSON.stringify(
        {
            models: [{ name: "她", path: model }],
            currentModel: model,
            modelSettings: hide.length ? { [model]: { hiddenParts: hide } } : {},
            home: { rooms: [{ name, path: study }], currentRoom: study, quality: "standard", fps: 60 }
        },
        null,
        2
    )
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const app = await electron.launch({
    executablePath: require("electron"),
    args: ["--no-sandbox", root],
    env: { ...process.env, PHROLOVA_SOFTWARE_GL: "1", PHROLOVA_DEBUG: "1", PHROLOVA_USER_DATA: userData, PHROLOVA_FAKE_CHAT: "1", PHROLOVA_IDLE_DIR: join(work, "idle") },
    timeout: 90_000
});
try {
    const pet = await app.firstWindow();
    await pet.waitForFunction(() => !!window.__phrolova?.stage?.model, null, { timeout: 120_000 });
    const hooks = (fn) => app.evaluate((_e, body) => new Function("h", body)(globalThis.__phrolovaMain), fn);
    const opened = app.waitForEvent("window");
    await hooks("h.home.open()");
    const page = await opened;
    page.on("console", (m) => {
        const t = m.text();
        if (m.type() === "error" || m.type() === "warning" || t.startsWith("[书房]")) console.log(`  [${m.type()}] ${t}`);
    });
    page.on("pageerror", (e) => console.log(`  [pageerror] ${e.message}`));
    await page.waitForFunction(() => !!window.__study || document.getElementById("message")?.style.display === "block", null, { timeout: 180_000 });
    const msg = await page.evaluate(() => (window.__study ? null : document.getElementById("message").innerText));
    if (msg) throw new Error(`the study did not open: ${msg}`);
    // let her settle (physics), then stop the clock and draw frame by frame
    await sleep(3000);
    await page.evaluate(() => {
        window.__study.chatUi.say("", 1);
        window.__study.freeze(true);
    });
    // one frame at a time, letting the GPU catch up in between (a burst of frames in one go loses the WebGL context)
    const step = (n, dt = 1 / 60) =>
        page.evaluate(
            async ([k, d]) => {
                for (let i = 0; i < k; i++) {
                    window.__study.step(d);
                    await new Promise((r) => requestAnimationFrame(() => r()));
                }
            },
            [n, dt]
        );
    {
        const t0 = Date.now();
        await step(3);
        console.log(`  a frame takes ${Math.round((Date.now() - t0) / 3)} ms`);
    }
    await page.evaluate(() => document.body.classList.add("idle-ui"));
    const shot = async (file) => {
        await page.screenshot({ path: join(outDir, file), timeout: 180_000 });
        console.log(`  ${file}`);
    };

    // stills: each activity, a few seconds in (and the cup at her lips, the book held up …)
    const STILLS = [
        ["write", 30, [4.5, 9], "写谱子"],
        ["read", 40, [5, 21.5], "看书"],
        ["tea", 18, [4.2, 9], "喝茶"],
        ["chin", 30, [4], "托腮"],
        ["window", 30, [5], "看窗外"],
        ["stretch", 8, [3], "伸懒腰"],
        ["nap", 60, [6], "打盹"],
        ["tap", 20, [3.3], "打拍子"]
    ];
    for (const [a, len, times, label] of STILLS) {
        if (only.length && !only.includes(label)) continue;
        await page.evaluate(([act, l]) => window.__study.start(act, l), [a, len]);
        let t = 0;
        for (const [i, at] of times.entries()) {
            // physics steps 1/60 s a frame; her time can run in bigger steps between pictures
            while (t < at - 1.5) {
                await step(1, 0.1);
                t += 0.1;
            }
            // the last second at full rate (her hair and clothes swing at 60 steps a second)
            await step(Math.round((at - t) * 30), 1 / 30);
            t = at;
            await shot(`${label}${times.length > 1 ? `-${i + 1}` : ""}.png`);
        }
    }

    // a short video: write, then tea, then back to writing
    if (videoSeconds > 0) {
        const frames = join(work, "frames");
        mkdirSync(frames, { recursive: true });
        await page.evaluate(() => window.__study.start("write", 9));
        await step(60);
        let queued = false;
        const fps = 30;
        for (let f = 0; f < videoSeconds * fps; f++) {
            await step(2);
            const st = await page.evaluate(() => ({ a: window.__study.poser.activity, done: window.__study.poser.time > window.__study.poser.length - 0.2 }));
            if (st.a === "write" && st.done && !queued) {
                queued = true;
                await page.evaluate(() => window.__study.start("tea", 16));
            }
            await page.screenshot({ path: join(frames, `f${String(f).padStart(5, "0")}.png`), timeout: 180_000 });
            if (f % 30 === 0) console.log(`  frame ${f} / ${videoSeconds * fps}`);
        }
        const out = join(outDir, "书房.mp4");
        const r = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(fps), "-i", join(frames, "f%05d.png"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", "-movflags", "+faststart", out], { stdio: "inherit" });
        console.log(r.status === 0 ? `  ${basename(out)}` : "  ffmpeg failed");
    }
} finally {
    await app.close().catch(() => undefined);
    rmSync(work, { recursive: true, force: true });
}
