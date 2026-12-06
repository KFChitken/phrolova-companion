// End-to-end smoke test: launches the built app with a synthetic model in a throwaway config folder and checks
//   1. the pet renders (non-transparent pixels in the window) without renderer errors
//   2. the tuning panel opens and shows the model
//   3. dragging a slider moves the arm live and is saved as this model's own setting
//   4. presets, "apply to all models" and "back to the shared setting" do what they say
//   5. the Snowbreak render style loads and classifies the face / hair / clothes materials
// Run `npm run smoke` (builds first). Needs Playwright (preinstalled in Claude cloud containers; elsewhere
// `npm i -g playwright`). On Linux without a display it re-runs itself under xvfb-run.
// SMOKE_SCREENSHOTS=<dir> also saves screenshots of the panel and the pet.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { makeTestModel } from "./make-test-model.mjs";

if (process.platform === "linux" && !process.env.DISPLAY && !process.env.SMOKE_UNDER_XVFB) {
    const r = spawnSync("xvfb-run", ["-a", "-s", "-screen 0 1280x1024x24", process.execPath, ...process.argv.slice(1)], {
        stdio: "inherit",
        env: { ...process.env, SMOKE_UNDER_XVFB: "1" }
    });
    process.exit(r.status ?? 1);
}

const require = createRequire(import.meta.url);
let electronLauncher;
try {
    electronLauncher = require("playwright")._electron;
} catch {
    console.error("Playwright is not installed: run `npm i -g playwright` (or use a Claude cloud container).");
    process.exit(2);
}
const electronPath = require("electron");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const work = mkdtempSync(join(tmpdir(), "phrolova-smoke-"));
const userData = join(work, "userData");
const modelDir = join(work, "model");
mkdirSync(userData, { recursive: true });
mkdirSync(modelDir, { recursive: true });
const modelPath = join(modelDir, "测试模型.pmx");
makeTestModel(modelPath);
const configPath = join(userData, "config.json");
const shots = process.env.SMOKE_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const failures = [];
function check(ok, message) {
    console.log(`${ok ? "  ok  " : "  FAIL"} ${message}`);
    if (!ok) failures.push(message);
}
const near = (a, b, tolerance = 3) => typeof a === "number" && Math.abs(a - b) <= tolerance;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readConfig = () => JSON.parse(readFileSync(configPath, "utf8"));

function writeConfig(extra) {
    writeFileSync(
        configPath,
        JSON.stringify({ models: [{ name: "测试模型", path: modelPath }], currentModel: modelPath, ...extra }, null, 2)
    );
}

async function launch() {
    const app = await electronLauncher.launch({
        executablePath: electronPath,
        args: ["--no-sandbox", root],
        env: { ...process.env, PHROLOVA_SOFTWARE_GL: "1", PHROLOVA_DEBUG: "1", PHROLOVA_USER_DATA: userData },
        timeout: 60_000
    });
    const errors = [];
    const logs = [];
    const watch = (page, label) => {
        page.on("console", (m) => {
            logs.push(m.text());
            if (m.type() === "error") errors.push(`${label}: ${m.text()}`);
        });
        page.on("pageerror", (e) => errors.push(`${label}: ${e.message}`));
    };
    const pet = await app.firstWindow();
    watch(pet, "pet");
    // wait until the model is loaded and the behaviour is attached
    await pet.waitForFunction(() => !!window.__phrolova?.stage?.model, null, { timeout: 60_000 });
    await sleep(1500);
    return { app, pet, errors, logs, watch };
}

/** Degrees the left upper arm hangs below horizontal, measured from the live bones */
const armAngle = (pet) =>
    pet.evaluate(() => {
        const bones = window.__phrolova.stage.model.runtimeBones;
        const arm = bones.find((b) => b.name === "左腕").worldMatrix;
        const elbow = bones.find((b) => b.name === "左ひじ").worldMatrix;
        return (Math.atan2(arm[13] - elbow[13], Math.abs(elbow[12] - arm[12])) * 180) / Math.PI;
    });

/** Pixels of the pet window that are not transparent */
const opaquePixels = (app) =>
    app.evaluate(async ({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find((w) => w.getTitle() === "弗洛洛");
        if (!win) return -1;
        const image = await win.webContents.capturePage();
        const bitmap = image.toBitmap(); // BGRA
        let n = 0;
        for (let i = 3; i < bitmap.length; i += 4) if (bitmap[i] > 20) n++;
        return n;
    });

async function setSlider(panel, index, value) {
    await panel.evaluate(
        ([i, v]) => {
            const input = document.querySelectorAll('input[type="range"]')[i];
            input.value = String(v);
            input.dispatchEvent(new Event("input", { bubbles: true }));
        },
        [index, value]
    );
}

try {
    // ---------- MMD style + tuning panel ----------
    console.log("MMD style, tuning panel");
    writeConfig({ renderStyle: "mmd" });
    let run = await launch();
    check((await opaquePixels(run.app)) > 1000, "pet window renders the model");
    check(near(await armAngle(run.pet), 74), `default arm pose hangs ~74° (got ${(await armAngle(run.pet)).toFixed(1)}°)`);

    const panelPromise = run.app.waitForEvent("window");
    await run.pet.evaluate(() => window.companion.openPanel());
    const panel = await panelPromise;
    run.watch(panel, "panel");
    await panel.waitForLoadState("domcontentloaded");
    await panel.waitForFunction(() => document.getElementById("status")?.textContent?.includes("FPS"), null, { timeout: 10_000 });
    const statusText = await panel.locator("#status").innerText();
    check(statusText.includes("测试模型"), "panel shows the model name");
    check(statusText.includes("手臂骨骼"), "panel shows live status from the pet");
    if (shots) await panel.screenshot({ path: join(shots, "panel.png") });

    await setSlider(panel, 0, 40);
    await sleep(1200);
    check(near(await armAngle(run.pet), 40), `slider moves the arm live (~40°, got ${(await armAngle(run.pet)).toFixed(1)}°)`);
    let cfg = readConfig();
    check(cfg.modelSettings?.[modelPath]?.armPose?.down === 40, "slider is saved as this model's own setting");
    check(cfg.armPose?.down === 74, "shared setting is untouched");
    check((await panel.locator("#scope").innerText()).includes("单独"), "panel says the model uses its own setting");
    if (shots) await panel.screenshot({ path: join(shots, "panel-own.png") });

    await panel.getByRole("button", { name: "应用到所有模型" }).click();
    await sleep(400);
    cfg = readConfig();
    check(cfg.armPose?.down === 40 && !cfg.modelSettings?.[modelPath], "apply to all: shared setting = 40, own setting removed");

    await panel.getByRole("button", { name: "贴近身体" }).click();
    await sleep(1200);
    check(near(await armAngle(run.pet), 82), `preset button moves the arm (~82°, got ${(await armAngle(run.pet)).toFixed(1)}°)`);
    check(readConfig().modelSettings?.[modelPath]?.armPose?.down === 82, "preset is saved as this model's own setting");

    await panel.getByRole("button", { name: "这个模型改回通用设置" }).click();
    await sleep(1200);
    check(near(await armAngle(run.pet), 40), `back to the shared setting (~40°, got ${(await armAngle(run.pet)).toFixed(1)}°)`);
    check(!readConfig().modelSettings?.[modelPath], "own setting removed from the config");
    if (shots) await run.pet.screenshot({ path: join(shots, "pet-mmd.png") });

    check(run.errors.length === 0, `no renderer errors${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    await run.app.close();

    // ---------- Snowbreak style ----------
    console.log("Snowbreak render style");
    writeConfig({ renderStyle: "snowbreak" });
    run = await launch();
    await sleep(1000);
    check((await opaquePixels(run.app)) > 1000, "pet renders in the Snowbreak style");
    const styleLog = run.logs.find((l) => l.includes("[渲染] 尘白禁区游戏风")) ?? "";
    check(/顔 → 脸/.test(styleLog) && /髪 → 头发/.test(styleLog) && /服 → 衣服/.test(styleLog), "materials classified as face / hair / clothes");
    check(/描边 → #/.test(styleLog), "black outlines recoloured");
    check(run.errors.length === 0, `no renderer errors${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    await run.app.close();
} catch (err) {
    failures.push(String(err?.stack ?? err));
    console.error(err);
} finally {
    rmSync(work, { recursive: true, force: true });
}

if (failures.length) {
    console.log(`\nSMOKE TEST FAILED (${failures.length})`);
    process.exit(1);
}
console.log("\nSMOKE TEST PASSED");
