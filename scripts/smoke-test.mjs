// End-to-end smoke test: launches the built app with a synthetic model in a throwaway config folder and checks
//   1. the pet renders (non-transparent pixels in the window) without renderer errors
//   2. the tuning panel opens and shows the model
//   3. dragging a slider moves the arm live and is saved as this model's own setting
//   4. presets, "apply to all models" and "back to the shared setting" do what they say
//   5. the Snowbreak render style loads and classifies the face / hair / clothes materials
//   6. a saved position on a screen that is gone is brought back; she drops onto the bottom of the screen; screen
//      changes in a row (logging in, waking) don't make her flinch; the run log (userData/logs/main.log)
//   7. turning: trackpad swipe and the "转身" presets, saved to the config
//   7b. the mouse, for real: hovering is found from the cursor position main reports; a click makes her react;
//       press-and-drag moves her window, lifts her, and she falls back down when let go
//   8. carried: arms lift; hiding fades out, hides the window and stops rendering; showing brings her back
//   9. falling onto a window below, following it when it moves, falling again when it closes; chest spring and squat
//   9b. a model with wide wings and a tall crown: the window grows around them at the same scale (nothing at its
//       edges is cut off), keeps her feet on the ground, still fits when she turns, remembers the size for next time,
//       and shrinks back when the wings are hidden
//  9c. what she does on her own: her standing loop, a gesture from the menu, a click stops it, 抱臂 / 抬手指挥 / 跳舞 in a
//       reply, a dance that would walk out of the window kept in place with its song and room for her arms, conducting
//       on her own only when you are away and it isn't quiet, not the moment the Mac wakes, looking at the mouse only
//       when it comes near
//  9d. walking on the desktop (scripts/smoke-walk.mjs): asked to walk she turns sideways and steps at her own pace,
//       turns back and doesn't save that turn; a click or hiding stops her; her spot and the 「走动」 menu; strolls wait
//       for a pause, not in meetings, at night or behind a full-screen app; she steps aside for a busy mouse and comes
//       back; on a window's top she stays on it or hops down to go further; bedtime; 「她会走动」 on the rights page
//  9e. walking up to you (scripts/smoke-approach.mjs): 「过来一点」 grows her window once without her jumping, the view
//       closes in around her eyes as far as planned while her 走近 walk plays, a wink, back home turned the way she
//       was with her window as before; a stare brings her eyes to the eye line, legs out of the window; hiding ends
//       a visit at once; on a window's top she does it where she is
//  9f. sitting on a window's edge (scripts/smoke-ledge.mjs): landed on another app's window she sits down on its
//       edge after a moment, her window growing under her feet without her moving; the four ways of sitting; the
//       window moved, flung (she holds on), narrower, closed; her legs let the mouse through, her body is hers; let
//       go with her legs still in front of the window she is seated again; a walk, a gesture or a dance gets her up
//       first, walking up to you and conducting she stays seated; the 「在窗口上」 menu
//  9g. sitting on top of a window (scripts/smoke-ledge-top.mjs): under 「在顶上」 she sits down on top of it, her
//       picture cut at its line and her ribbon put away; the four ways of sitting there; flung, she does not reach
//       for its edge; some other way now and then, and to the edge and back under 「随她」, by way of her feet; let go
//       over the window its edge takes her; a top too narrow for any of the four
//  9h. her own platform (scripts/smoke-platform.mjs): 「她的台子」 → 玻璃台 puts out a window of its own at the head of
//       the window list, as wide as the widest way she sits; she floats up onto it and sits; every way of sitting fits;
//       other windows can't come over her; dragged (by hook and by the pointer on its page) she goes with it, it stays
//       where she fits; carried and flung, words not about a window; hidden it fades; down for a dance she comes
//       back up; put down elsewhere by you she stays until called; put away she comes down; out again after a restart
//  9i. sitting at the bottom of the screen (scripts/smoke-ground.mjs): the 「在屏幕底」 menu; standing still there a while
//       she sits down on its edge, her legs under it (in front of the Dock: her window above it); she knows; walking up
//       to you and a dance get her up first; 「在地上」 on the floor there; 回到屏幕右下角 is no fling; 「站着」
//  9j. her lycoris wand (scripts/smoke-wand.mjs, a stand-in prop kit): 「她的台子」 → 法杖 finds her kit and her page
//       reads the wand; she calls it up with a beat, it grows, she hops on and sits one of the four ways, her window
//       growing over her and to her sides without her moving; its flowers where the screen has room; she knows; happy,
//       撩发侧坐 at once and back after; carried, she stays on it; 让她下来: petals, she hops down and lands; a dance gets
//       her off it first; 回到屏幕右下角 puts it away at once; started again she calls it up; 不用
//  10. removing the model she wears from the wardrobe switches to the next one and drops its own settings
//  11. hide-parts window: finds every part and the model's own switches, hides / blinks parts live, saves per model
//  12. removing with "move the folder to the Trash": offered unticked, refused for shared / big folders, recoverable
//  12b. the wardrobe by game, then character; models the workshop kept to itself join it; 管理模型: ticking two
//       models and deleting them together (one question, their folders to the Trash), 「归到…」 and back
//  13. chat (with scripted replies, no API key, no cost): her greeting, the input bar, the speech bubble beside
//      her head (its own window: clear of her face, switches sides at the screen edge, hides with her),
//      the chat log on disk, the chat history window and the chat settings window
//  14. her voice (fake engine): the service starts, the bubble fills in as she speaks, her mouth moves,
//      a new line interrupts the old one, switching the voice off falls back to text; listening (a fake
//      microphone playing a WAV file, fake recognition): the mic button, the shortcut starts listening and
//      stops her, the sentence is heard, sent as a voice message and answered
//  14b. her pre-made lines (scripts/smoke-presets.mjs): the recordings made as FLAC through the voice service, real
//      clicks on her head and face found by her bones, a recorded line playing, held down and carried, poked eight
//      times she turns away, the chat told where she was touched, the 「预设语音」 settings
//  15. her home (a synthetic room and a glTF piano, no motion files: built-in poses): opens full screen and hides
//      the pet, the layout mode places the piano / points / door and saves them with the room, she walks to the
//      sofa when it is clicked, goes to the piano when her reply says so, lies on the bed, looks out of the window,
//      the chat knows where she is, lighting presets, swiping away and back, going out brings the pet back;
//      with motion files (synthetic 走路.vmd / 坐着.vmd) they play instead of the built-in poses
//  15b. a study (scripts/smoke-study.mjs): a room rendered in Blender (a synthetic .study.json, picture, stand-ins
//      and props): the camera of the picture, she sits at her desk, picks up her cup and puts it back, writes with a
//      pen, 一起学习 starts and ends focus time, her light is the scene's lamp, her memory gets the visit and the focus
//  15c. carrying her home through a door (scripts/smoke-doors.mjs): a real press and carry up the screen shows the
//      doors to her rooms, let go over the bedroom's she goes in there and says so, out again she is where she was;
//      let go elsewhere she drops; from another desktop, the study; switched off, no doors
//  15d. what she wears in each room (scripts/smoke-wear.mjs): the room's 衣柜 lists her models only, a room keeps its
//      own model and parts (not the pet's), changing goes dark and loads her again, the old per-study choice moves over
//  16. the workshop window (scripts/smoke-workshop.mjs): posing with real mouse drags, undo, a face slider, saving and
//      opening poses and motions, keyframes, zoom without limit, a transparent screenshot, switching model; several
//      people on the stage (moving, turning, line-ups, 看对方, copying poses, playing together); the pet and its
//      config are left alone
//  17. the phone (scripts/smoke-phone.mjs): the 「手机…」 window (pretend Tailscale, QR code, pairing code), an
//      iPhone-sized page pairing, chatting (answers stay off the desktop), her voice and a voice message through the
//      phone service, the Mac's own conversation showing up live, the switch off and on again, unpairing
// Run `npm run smoke` (builds first). Needs Playwright (preinstalled in Claude cloud containers; elsewhere
// `npm i -g playwright`). On Linux without a display it re-runs itself under xvfb-run.
// SMOKE_SCREENSHOTS=<dir> also saves screenshots of the panel and the pet.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { makeTestModel } from "./make-test-model.mjs";
import { makeTestPiano, makeTestRoom } from "./make-test-room.mjs";
import { makeHomeMotions, makeIdleMotions, makeTestVmd } from "./make-test-vmd.mjs";
import { askedSince, isFold, withoutFolds } from "./smoke-requests.mjs";
import { phoneSmoke } from "./smoke-phone.mjs";
import { presetsSmoke } from "./smoke-presets.mjs";
import { walkSmoke } from "./smoke-walk.mjs";
import { approachSmoke } from "./smoke-approach.mjs";
import { ledgeSmoke } from "./smoke-ledge.mjs";
import { ledgeTopSmoke } from "./smoke-ledge-top.mjs";
import { platformSmoke } from "./smoke-platform.mjs";
import { groundSmoke } from "./smoke-ground.mjs";
import { wandSmoke } from "./smoke-wand.mjs";
import { bedroomSmoke, deckSmoke, studySmoke, studyUpSmoke, sunsetSmoke, washroomSmoke } from "./smoke-study.mjs";
import { doorsSmoke } from "./smoke-doors.mjs";
import { whereaboutsSmoke } from "./smoke-whereabouts.mjs";
import { roomWearSmoke } from "./smoke-wear.mjs";
import { workshopSmoke } from "./smoke-workshop.mjs";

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
// her idle folder: empty unless a test fills it (never the real ~/Documents/弗洛洛工坊/动作/待机动作)
const idleDir = join(work, "idle");
mkdirSync(idleDir, { recursive: true });
const configPath = join(userData, "config.json");
const shots = process.env.SMOKE_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const failures = [];
function check(ok, message) {
    console.log(`${ok ? "  ok  " : "  FAIL"} ${message}`);
    if (!ok) failures.push(message);
}
/** A message's words (its text parts, when it has pictures too) */
const textOf = (content) => (Array.isArray(content) ? content.filter((p) => p.type === "text").map((p) => p.text).join(" ") : String(content ?? ""));
/** Requests the fake model got after `from`, one line each (model, first words), for a check that failed on them */
const extraRequests = (reqs, from) =>
    reqs
        .slice(from)
        .map((r) => `        [extra request] ${r.model}: ${JSON.stringify(textOf(r.messages?.at(-1)?.content).replace(/<context>[\s\S]*?<\/context>\s*/, "").slice(0, 120))}`)
        .join("\n");
const near = (a, b, tolerance = 3) => typeof a === "number" && Math.abs(a - b) <= tolerance;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/**
 * config.json as the app last saved it. The app writes it in place, and work in the background (folding memory,
 * walking, ...) saves it at any moment, so a read can catch it empty or half-written: then wait a little and read again.
 */
const readConfig = () => {
    for (let attempt = 1; ; attempt++) {
        try {
            return JSON.parse(readFileSync(configPath, "utf8"));
        } catch (e) {
            if (!(e instanceof SyntaxError) || attempt >= 20) throw e;
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
        }
    }
};

function writeConfig(extra) {
    writeFileSync(
        configPath,
        JSON.stringify({ models: [{ name: "测试模型", path: modelPath }], currentModel: modelPath, ...extra }, null, 2)
    );
}

/**
 * A 16 kHz mono WAV: quiet, ten syllable-like sounds (2.4 s), quiet (Chromium's fake microphone loops it).
 * Long enough for the voice service to measure how it sounds and take a voiceprint from it (over a second of speech).
 */
function makeSpeechWav(path) {
    const rate = 16000;
    const quiet = (s) => new Float32Array(Math.round(s * rate));
    const syllables = new Float32Array(Math.round(2.4 * rate));
    for (let i = 0; i < syllables.length; i++) {
        const t = i / rate;
        const syl = Math.floor(t / 0.24);
        const inSyl = (t % 0.24) / 0.24;
        const env = inSyl < 0.8 ? Math.sin((Math.PI * inSyl) / 0.8) : 0;
        const f0 = 180 + 40 * Math.sin(syl * 1.7);
        let v = 0;
        for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * f0 * h * t) / h;
        syllables[i] = 0.35 * env * v;
    }
    const samples = [quiet(0.8), syllables, quiet(2.5)];
    const n = samples.reduce((a, b) => a + b.length, 0);
    const buf = Buffer.alloc(44 + n * 2);
    buf.write("RIFF", 0);
    buf.writeUInt32LE(36 + n * 2, 4);
    buf.write("WAVEfmt ", 8);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(rate, 24);
    buf.writeUInt32LE(rate * 2, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write("data", 36);
    buf.writeUInt32LE(n * 2, 40);
    let o = 44;
    for (const part of samples) for (const v of part) (buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), o), (o += 2));
    writeFileSync(path, buf);
}

async function launch(extraEnv = {}, chromiumArgs = []) {
    const app = await electronLauncher.launch({
        executablePath: electronPath,
        args: ["--no-sandbox", ...chromiumArgs, root],
        env: { ...process.env, PHROLOVA_SOFTWARE_GL: "1", PHROLOVA_DEBUG: "1", PHROLOVA_USER_DATA: userData, PHROLOVA_IDLE_DIR: idleDir, ...extraEnv },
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

/** Pixels of her drawn on the outermost 2 px of the pet window: anything there is probably cut off */
const edgePixels = (app) =>
    app.evaluate(async ({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find((w) => w.getTitle() === "弗洛洛");
        if (!win) return -1;
        const image = await win.webContents.capturePage();
        const { width, height } = image.getSize();
        const bitmap = image.toBitmap(); // BGRA
        let n = 0;
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                if (x >= 2 && y >= 2 && x < width - 2 && y < height - 2) continue;
                if (bitmap[(y * width + x) * 4 + 3] > 20) n++;
            }
        }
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
    check(statusText.includes("胸部：自动：模型没有胸部物理，用自然晃动"), "panel says what moves the chest (the test model has no chest physics: the spring)");
    check(!statusText.includes("物理："), "a model whose physics is sound gets no repair note in the panel");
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

    // ---------- hide-parts window ----------
    console.log("Hiding parts");
    writeConfig({ renderStyle: "mmd", modelSettings: { [modelPath]: { hiddenParts: ["顔", "不存在的部件"] } } });
    run = await launch();
    const partVisible = (key) => run.pet.evaluate((k) => window.__phrolova.stage.partMeshes.get(k).every((m) => m.isVisible), key);
    const morphWeight = (name) => run.pet.evaluate((n) => window.__phrolova.stage.model.morph.getMorphWeight(n), name);
    check(!(await partVisible("顔")) && (await partVisible("服")), "a part hidden last time is hidden again at start");
    const partsHooks = (fn, arg) => run.app.evaluate((_electron, [body, a]) => new Function("h", "a", body)(globalThis.__phrolovaMain, a), [fn, arg]);
    const partsPromise = run.app.waitForEvent("window");
    await partsHooks("h.openParts()");
    const partsWin = await partsPromise;
    run.watch(partsWin, "parts");
    await partsWin.waitForLoadState("domcontentloaded");
    await partsWin.waitForFunction(() => document.querySelectorAll("#parts .item").length > 0, null, { timeout: 10_000 });
    const listed = await partsWin.evaluate(() => ({
        parts: [...document.querySelectorAll("#parts .item .name")].map((e) => e.textContent),
        switches: [...document.querySelectorAll("#switches .item .name")].map((e) => e.textContent),
        unticked: [...document.querySelectorAll("#parts .item")].filter((e) => !e.querySelector("input").checked).map((e) => e.querySelector(".name").textContent)
    }));
    check(JSON.stringify(listed.parts) === JSON.stringify(["服", "顔", "髪"]), `every material is listed as a part (${listed.parts.join(", ")})`);
    check(
        JSON.stringify(listed.switches) === JSON.stringify(["隐藏头发", "头发开关"]),
        `the model's own hide switches are found, colour-only morphs are not (${listed.switches.join(", ")})`
    );
    check(JSON.stringify(listed.unticked) === JSON.stringify(["顔"]), "the window shows the saved hidden part unticked");
    const itemByName = (box, name) => partsWin.locator(`${box} .item`).filter({ has: partsWin.locator(".name", { hasText: new RegExp(`^${name}$`) }) });
    if (shots) await partsWin.screenshot({ path: join(shots, "parts-window.png") });

    const before = await opaquePixels(run.app);
    await itemByName("#parts", "服").locator("input").click();
    await sleep(600);
    check(!(await partVisible("服")), "unticking a part hides it on the pet right away");
    const afterHide = await opaquePixels(run.app);
    check(afterHide < before * 0.8, `less of her is drawn (${before} → ${afterHide} pixels)`);
    cfg = readConfig();
    check(JSON.stringify(cfg.modelSettings?.[modelPath]?.hiddenParts) === JSON.stringify(["服", "顔"]), "hidden parts are saved for this model (unknown ones dropped)");

    // hovering a row makes that part blink on the pet
    await itemByName("#parts", "髪").hover();
    const blinkStates = await run.pet.evaluate(async () => {
        const seen = new Set();
        for (let i = 0; i < 20; i++) {
            seen.add(window.__phrolova.stage.partMeshes.get("髪")[0].isVisible);
            await new Promise((r) => setTimeout(r, 60));
        }
        return [...seen];
    });
    check(blinkStates.length === 2, "hovering a part makes it blink on the pet");
    await partsWin.mouse.move(5, 5);
    await sleep(400);
    check(await partVisible("髪"), "blinking stops when the mouse leaves the list");

    await itemByName("#switches", "隐藏头发").locator("input").click();
    await sleep(800);
    check((await morphWeight("隐藏头发")) === 1, "turning on the model's own switch sets its morph");
    check(JSON.stringify(readConfig().modelSettings?.[modelPath]?.switchesOn) === JSON.stringify(["隐藏头发"]), "switch is saved for this model");
    const afterSwitch = await opaquePixels(run.app);
    check(afterSwitch < afterHide, `the switch really hides the hair (${afterHide} → ${afterSwitch} pixels)`);

    await partsWin.getByRole("button", { name: "恢复原样" }).click();
    await sleep(800);
    check((await partVisible("服")) && (await partVisible("顔")) && (await morphWeight("隐藏头发")) === 0, "恢复原样 shows everything again");
    check(!readConfig().modelSettings?.[modelPath], "恢复原样 leaves no per-model entry behind");
    const restored = await opaquePixels(run.app);
    // the face sits in front of the body, so showing it adds few pixels; breathing and sway move her a little
    check(near(restored, before, before * 0.05), `she is drawn whole again, hair included (${before} → ${restored} pixels)`);
    check(run.errors.length === 0, `no renderer errors${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    await run.app.close();

    // ---------- the window fits the whole model ----------
    console.log("Fitting the window to the model");
    const wingsPath = join(modelDir, "翼模型.pmx");
    // with chest physics of its own (wide limits, no springs), so the chest's joints are built MMD's way, and arm
    // bodies the chest ignores, so the arms are let push it
    makeTestModel(wingsPath, { wings: true, legs: true, chestRig: true });
    const wingsConfig = { models: [{ name: "翼模型", path: wingsPath }], currentModel: wingsPath, renderStyle: "mmd" };
    writeFileSync(configPath, JSON.stringify(wingsConfig, null, 2));
    run = await launch();
    let fitHooks = (fn, arg) => run.app.evaluate((_electron, [body, a]) => new Function("h", "a", body)(globalThis.__phrolovaMain, a), [fn, arg]);
    const waitForWidth = async (test) => {
        let st = await fitHooks("return h.state()");
        for (let i = 0; i < 50 && !test(st.bounds.width); i++) {
            await sleep(200);
            st = await fitHooks("return h.state()");
        }
        await sleep(600); // reframed, metrics reported
        return fitHooks("return h.state()");
    };
    let fitted = await waitForWidth((w) => w > 340);
    const ownChest = await run.pet.evaluate(() => {
        const st = window.__phrolova.stage;
        return { mode: st.chest.mode, joints: st.chest.joints.length, mmd: st.chest.mmdJoints, arms: st.chest.armContact, why: st.chest.why };
    });
    check(
        ownChest.mode === "model" && ownChest.joints === 3 && ownChest.mmd === 3,
        `a chest with its own physics keeps it, its 3 joints built MMD's way (${ownChest.mode}, ${ownChest.mmd}/${ownChest.joints})`
    );
    check(
        /补了 [1-6] 个/.test(ownChest.arms) && ownChest.why.includes("手臂能把胸部推开"),
        `arm bodies the chest ignored now push it aside, and the chest line says so (${ownChest.arms || "none"})`
    );
    check(fitted.bounds.width > 600 && fitted.bounds.height > 700, `the window grows around the wings and the crown (340x600 → ${fitted.bounds.width}x${fitted.bounds.height})`);
    check((await edgePixels(run.app)) === 0, "nothing is cut off at the window edges");
    // the M preset shows her height (head bone 16 × 1.13) plus 6% in 600 pixels, wings or not
    const presetScale = (16 * 1.13 * 1.06) / 600;
    check(
        near(fitted.metrics.worldPerPx, presetScale, presetScale * 0.01),
        `she is drawn at the preset's scale (${presetScale.toFixed(4)} → ${fitted.metrics.worldPerPx.toFixed(4)} units per pixel)`
    );
    const feetY = (st) => st.bounds.y + st.bounds.height * st.metrics.footRatio;
    const ground = (st) => st.workArea.y + st.workArea.height;
    check(fitted.perch?.kind === "ground" && near(feetY(fitted), ground(fitted), 2), `her feet stay on the ground (gap ${(ground(fitted) - feetY(fitted)).toFixed(1)})`);
    check(fitted.bounds.x >= fitted.workArea.x && fitted.bounds.x + fitted.bounds.width <= fitted.workArea.x + fitted.workArea.width, "the wider window stays on the screen");
    const savedExtent = readConfig().modelExtents?.[wingsPath];
    check(savedExtent?.radius > 10 && savedExtent?.top > 23, `the measured size is remembered for this model (reach ${savedExtent?.radius?.toFixed(1)}, top ${savedExtent?.top?.toFixed(1)})`);
    await fitHooks("h.turnTo(a)", 90);
    await sleep(1500);
    check((await edgePixels(run.app)) === 0, "turned sideways, she still fits");
    await fitHooks("h.turnTo(a)", 0);
    await sleep(1200);
    check(run.errors.length === 0, `no renderer errors${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    await run.app.close();

    run = await launch();
    fitHooks = (fn, arg) => run.app.evaluate((_electron, [body, a]) => new Function("h", "a", body)(globalThis.__phrolovaMain, a), [fn, arg]);
    const restarted = await fitHooks("return h.state()");
    check(
        restarted.bounds.width === fitted.bounds.width && restarted.bounds.height === fitted.bounds.height && (await edgePixels(run.app)) === 0,
        `next time she starts at that size, nothing cut off (${restarted.bounds.width}x${restarted.bounds.height})`
    );
    await fitHooks("h.setParts(a)", { hidden: ["翼"], switchesOn: [] });
    const shrunk = await waitForWidth((w) => w === 340);
    check(shrunk.bounds.width === 340 && shrunk.bounds.height === 600, `with the wings hidden the window shrinks back (${shrunk.bounds.width}x${shrunk.bounds.height})`);
    check(near(feetY(shrunk), ground(shrunk), 2), "and her feet stay on the ground");
    await fitHooks("h.setParts(a)", { hidden: [], switchesOn: [] });
    await waitForWidth((w) => w > 340);
    check(run.errors.length === 0, `no renderer errors${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    await run.app.close();

    // ---------- what she does on her own (synthetic motions in her idle folder) ----------
    console.log("Idle: her own motions");
    makeIdleMotions(idleDir);
    // with legs (the dance moves the foot IK targets), held under 足IK親 like her real model's
    const leggedPath = join(modelDir, "有腿.pmx");
    makeTestModel(leggedPath, { legs: true, ikParents: true });
    writeFileSync(configPath, JSON.stringify({ models: [{ name: "有腿", path: leggedPath }], currentModel: leggedPath, renderStyle: "mmd" }, null, 2));
    run = await launch();
    {
        const h = (fn, arg) => run.app.evaluate((_electron, [body, a]) => new Function("h", "a", body)(globalThis.__phrolovaMain, a), [fn, arg]);
        const idle = (fn, arg) => run.pet.evaluate(([body, a]) => new Function("i", "p", "a", body)(window.__phrolova.idle, window.__phrolova, a), [fn, arg]);
        const playing = () => idle("return i.debug.playing()");
        const waitPlaying = async (test, ms = 8000) => {
            let now = await playing();
            for (let t = 0; t < ms && !test(now); t += 200) {
                await sleep(200);
                now = await playing();
            }
            return now;
        };
        const ids = await idle("return i.debug.planner.all.map((c) => c.id)");
        check(
            ids.length === 4 && ids.includes("stand:站着/重心.vmd") && ids.includes("big:跳舞/走来走去.vmd"),
            `her idle folder is read: standing, gestures and a dance (${ids.join(", ")})`
        );
        check((await playing()) === "stand:stand:站着/重心.vmd", "she stands in her standing loop");
        // no gesture of her own in the middle of the checks below
        await idle("i.debug.planner.nextGesture = Infinity");
        const labels = JSON.stringify(await h("return h.menuLabels()"));
        check(labels.includes("做个小动作") && labels.includes("指挥 / 跳支舞") && labels.includes("待机") && labels.includes("走来走去 ♪") && labels.includes("给她一块舞台"), "the menu has 做个小动作, 指挥 / 跳支舞 (with the dance and its song), 待机 and her stage");

        // she looks at the mouse only when it comes near
        let st = await h("return h.state()");
        await h("h.setFakeCursor(a)", { x: st.bounds.x - 900, y: st.bounds.y + 100 });
        await sleep(400);
        check((await idle("return i.lookWeight()")) === 0, "the mouse far away: she doesn't follow it");
        await h("h.setFakeCursor(a)", { x: st.bounds.x - 60, y: st.bounds.y + 200 });
        await sleep(400);
        check((await idle("return i.lookWeight()")) === 1, "the mouse comes near her: she looks at it");
        await h("h.idle.set(a)", { look: "never" });
        await sleep(400);
        check((await idle("return i.lookWeight()")) === 0, "「不看」: not even when it is near");
        await h("h.idle.set(a)", { look: "always" });
        await h("h.setFakeCursor(a)", { x: st.bounds.x - 900, y: st.bounds.y + 100 });
        await sleep(400);
        check((await idle("return i.lookWeight()")) === 1, "「一直看」: always");
        await h("h.idle.set(a)", { look: "near" });

        // a gesture from the menu, stopped by a click on her
        await h("h.setFakeCursor(a)", { x: st.bounds.x - 60, y: st.bounds.y + 200 });
        await sleep(300);
        await h("h.idle.ask(a)", "gesture");
        const gesture = await waitPlaying((p) => p.startsWith("act:gesture:"));
        check(gesture.startsWith("act:gesture:") && (await idle("return i.acting")), `「做个小动作」 plays one (${gesture})`);
        check((await idle("return i.lookWeight()")) === 0, "while she does it she keeps to herself, even with the mouse near");
        const overHer = { x: st.bounds.x + Math.round(st.bounds.width / 2), y: st.bounds.y + Math.round(st.bounds.height * 0.45) };
        await h("h.setFakeCursor(a)", overHer);
        await sleep(300);
        await run.pet.mouse.click(overHer.x - st.bounds.x, overHer.y - st.bounds.y);
        const afterClick = await waitPlaying((p) => p.startsWith("stand:"), 3000);
        check(afterClick.startsWith("stand:") && !(await idle("return i.acting")), "a click on her stops it");
        check((await idle("return i.lookWeight()")) === 1, "and she looks at you");
        await sleep(3500);

        // actions in her replies
        await idle("p.behavior.doAction(a)", "抱臂");
        check((await waitPlaying((p) => p.includes("抱臂"))) === "act:gesture:小动作/抱臂.vmd", "「抱臂」 in a reply plays her 抱臂 motion");
        await idle("i.interrupt()");
        await idle("p.behavior.doAction(a)", "抬手指挥");
        check((await waitPlaying((p) => p.includes("conduct"))) === "act:builtin:conduct-short", "「抬手指挥」 in a reply: a few bars of conducting, made in code");
        const raised = await run.pet.evaluate(() => {
            const b = window.__phrolova.stage.model.runtimeBones.find((x) => x.name === "右手首").worldMatrix;
            const s = window.__phrolova.stage.model.runtimeBones.find((x) => x.name === "右腕").worldMatrix;
            return new Promise((r) => setTimeout(() => r(null), 2500)).then(() => {
                const w = window.__phrolova.stage.model.runtimeBones.find((x) => x.name === "右手首").worldMatrix;
                return { wristY: w[13], wristZ: w[14], shoulderY: s[13], restY: b[13] };
            });
        });
        check(raised.wristZ < -1 && raised.wristY > raised.shoulderY - 6, `her right hand comes up in front of her (wrist y ${raised.wristY.toFixed(1)}, z ${raised.wristZ.toFixed(1)})`);
        await idle("i.interrupt()");
        await waitPlaying((p) => p.startsWith("stand:"));
        await sleep(3500);

        // 「托腮」 in a reply: her chin on her hand, made in code (a file named for it is not used); her head rests on it
        await idle("p.behavior.doAction(a)", "托腮");
        check((await waitPlaying((p) => p.includes("chin"))) === "act:builtin:chin", "「托腮」 in a reply: her chin on her hand, made in code");
        const chin = await run.pet.evaluate(() =>
            new Promise((r) => setTimeout(r, 2500)).then(() => {
                const at = (n) => {
                    const m = window.__phrolova.stage.model.runtimeBones.find((x) => x.name === n).worldMatrix;
                    return [m[12], m[13], m[14]];
                };
                const i = window.__phrolova.idle;
                return { knuckle: at("左中指１"), head: at("頭"), shoulder: at("左腕"), held: i.headHeld(), posed: i.armsPosed() };
            })
        );
        const chinGap = Math.hypot(...chin.knuckle.map((v, k) => v - chin.head[k]));
        check(
            chin.knuckle[1] > chin.shoulder[1] && chinGap < 3 && chin.held > 0.9 && chin.posed > 0.9,
            `her left hand comes up under her chin (knuckle ${chinGap.toFixed(2)} from her head), her head rests on it (${chin.held.toFixed(2)}, arms ${chin.posed.toFixed(2)})`
        );
        await idle("i.interrupt()");
        await waitPlaying((p) => p.startsWith("stand:"));
        await sleep(3500);

        // 「跳舞」 in a reply: one of her dances (here there is one), stopped like any other
        await idle("p.behavior.doAction(a)", "跳舞");
        check((await waitPlaying((p) => p.includes("走来走去"))) === "act:big:跳舞/走来走去.vmd", "「跳舞」 in a reply plays one of her dances");
        await idle("i.interrupt()");
        check((await waitPlaying((p) => p.startsWith("stand:"))).startsWith("stand:"), "and stops when interrupted");
        await sleep(3500);

        // a dance that walks far to the side: kept in place, with its song, the window makes room
        const before = (await h("return h.state()")).bounds;
        const footRest = await run.pet.evaluate(() => window.__phrolova.stage.model.runtimeBones.find((x) => x.name === "左足ＩＫ").worldMatrix[12]);
        await h("h.idle.ask(a)", "big:跳舞/走来走去.vmd");
        const dance = await waitPlaying((p) => p.includes("走来走去"));
        check(dance === "act:big:跳舞/走来走去.vmd", "the dance from the menu plays");
        await sleep(2500);
        const during = await h("return h.state()");
        check(during.bounds.width > before.width && during.bounds.height >= before.height, `the window makes room for her arms (${before.width}x${before.height} → ${during.bounds.width}x${during.bounds.height})`);
        check(near(during.bounds.x + during.bounds.width / 2, before.x + before.width / 2, 2), "without moving her");
        const centre = await run.pet.evaluate(() => {
            const bones = window.__phrolova.stage.model.runtimeBones;
            const at = (n) => bones.find((x) => x.name === n).worldMatrix[12];
            return { centre: at("センター"), foot: at("左足ＩＫ"), mixer: window.__phrolova.idle.debug.mixer.time("act:big:跳舞/走来走去.vmd") };
        });
        check(Math.abs(centre.centre) < 0.3 && Math.abs(centre.foot - footRest) < 0.3 && centre.mixer > 0.3, `kept in place: her centre stays over her feet (x ${centre.centre.toFixed(2)}, foot ${centre.foot.toFixed(2)}, ${centre.mixer.toFixed(1)} s in)`);
        const music = await idle("const m = i.debug.music(); return m ? { paused: m.paused, ready: m.readyState, error: m.error?.code ?? null } : null");
        check(music && !music.paused && music.ready >= 2 && music.error === null, `its song plays when you ask her to dance (${JSON.stringify(music)})`);
        const ended = await waitPlaying((p) => p.startsWith("stand:"), 15_000);
        check(ended.startsWith("stand:"), "the dance ends by itself");
        await sleep(1500);
        const after = await h("return h.state()");
        check(after.bounds.width === before.width && after.bounds.height === before.height, `and the window gives the room back (${after.bounds.width}x${after.bounds.height})`);
        check((await idle("return i.debug.music()")) === null, "the song stops");

        // her stage: the steps taken out of the dance move her whole model instead, as far as the screen lets her
        // (走来走去 goes 7 to the right at 1/4 and 7 to the left at 3/4); the window stays centred where she stands
        const danceName = "act:big:跳舞/走来走去.vmd";
        const stageAt = (f) =>
            idle(
                "const d = i.debug; d.mixer.seek(a[0], a[1]); return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(d.stage()))))",
                [danceName, f]
            );
        await h("h.idle.ask(a)", "big:跳舞/走来走去.vmd");
        await waitPlaying((p) => p === danceName);
        await idle("i.debug.planner.action.until = Infinity; i.debug.mixer.play(a, { rate: 0, run: true })", danceName);
        await sleep(1500);
        const onStage = await h("return h.state()");
        const room = await run.app.evaluate(({ screen }, b) => {
            const a = screen.getDisplayMatching(b).workArea;
            const axis = b.x + b.width / 2;
            return { left: axis - a.x, right: a.x + a.width - axis };
        }, onStage.bounds);
        const atLeft = await stageAt(0.75);
        const atRight = await stageAt(0.25);
        check(
            atLeft.fit && atLeft.fit.left > 0.5 && near(atLeft.offset[0], -7 * atLeft.fit.left, 0.3) && Math.abs(atLeft.offset[1]) < 0.05,
            `on her stage she keeps the dance's steps to the side (${atLeft.offset.map((x) => x.toFixed(2)).join(", ")}; keeps ${JSON.stringify(atLeft.fit)})`
        );
        check(
            near(atRight.offset[0], 7 * atRight.fit.right, 0.3) && (room.right < room.left ? atRight.fit.right < atLeft.fit.left : atRight.fit.right >= atLeft.fit.left),
            `and fewer of them toward the nearer edge of the screen (room ${room.left.toFixed(0)} | ${room.right.toFixed(0)} px: right ${atRight.offset[0].toFixed(2)})`
        );
        check(near(onStage.bounds.x + onStage.bounds.width / 2, before.x + before.width / 2, 2), `the window stays centred on her spot (${JSON.stringify(onStage.bounds)})`);
        await idle("i.interrupt()");
        let back = null;
        for (let k = 0; k < 40; k++) {
            back = await idle("return i.debug.stage()");
            if (Math.hypot(...back.offset) < 0.05) break;
            await sleep(250);
        }
        check(Math.hypot(...back.offset) < 0.05, `after the dance she glides back to her spot (${back.offset.map((x) => x.toFixed(2)).join(", ")})`);
        await waitPlaying((p) => p.startsWith("stand:"));
        await h("h.idle.set(a)", { stage: false });
        await h("h.idle.ask(a)", "big:跳舞/走来走去.vmd");
        await waitPlaying((p) => p === danceName);
        await idle("i.debug.planner.action.until = Infinity; i.debug.mixer.play(a, { rate: 0, run: true })", danceName);
        const offStage = await stageAt(0.75);
        check(offStage.fit === null && Math.hypot(...offStage.offset) < 0.05, `with the stage turned off she dances in place (${offStage.offset.map((x) => x.toFixed(2)).join(", ")})`);
        await idle("i.interrupt()");
        await waitPlaying((p) => p.startsWith("stand:"));
        await h("h.idle.set(a)", { stage: true });
        await sleep(1500);

        // on her own: only when you have been away a minute, and not in a meeting (in the afternoon: late at night
        // she keeps to quiet gestures, whatever the clock of the machine running this says)
        await idle("i.debug.planner.nextBig = 0");
        await h("h.idle.setEnv(a)", { idleSec: 5, quiet: false, hour: 15 });
        await sleep(1500);
        check(!(await playing()).startsWith("act:big") && !(await playing()).includes("conduct"), "while you use the computer she doesn't start dancing");
        await h("h.idle.setEnv(a)", { idleSec: 300, quiet: true, hour: 15 });
        await sleep(1500);
        check(!(await playing()).startsWith("act:big") && !(await playing()).includes("conduct"), "in a meeting or focus time she doesn't either");
        await h("h.idle.setEnv(a)", { idleSec: 300, quiet: false, hour: 15 });
        const own = await waitPlaying((p) => p.startsWith("act:big") || p.includes("builtin:conduct"), 15_000);
        check(own.startsWith("act:big") || own === "act:builtin:conduct", `you have been away a while: she conducts or dances on her own (${own})`);
        check((await idle("return i.debug.music()")) === null, "without music when she does it on her own");
        await idle("i.interrupt()");

        // the Mac slept: the wall clock jumps hours ahead. You were "away" all night and a dance came due long ago,
        // but she doesn't start it the moment you open the lid
        await sleep(3500); // past the pause after the click
        await idle("i.debug.planner.nextBig = 0");
        await run.pet.evaluate(() => {
            const real = Date.now.bind(Date);
            window.__realNow = real;
            Date.now = () => real() + 8 * 3600_000;
        });
        await sleep(2500);
        const woke = await playing();
        check(woke.startsWith("stand:") && !(await idle("return i.acting")), `after the Mac wakes she doesn't start dancing at once (${woke})`);
        await run.pet.evaluate(() => {
            Date.now = window.__realNow;
        });
        await h("h.idle.setEnv(a)", null);

        // a new file dropped into the folder shows up without restarting
        makeTestVmd(join(idleDir, "小动作", "叹气.vmd"), [
            { bone: "頭", frame: 0 },
            { bone: "頭", frame: 30, rot: [0.1, 0, 0, 0.995] }
        ]);
        let seen = false;
        for (let i = 0; i < 20 && !seen; i++) {
            await sleep(250);
            seen = await idle("return i.debug.planner.all.some((c) => c.name === '叹气')");
        }
        check(seen, "a motion added to the folder is picked up by itself");
        check(run.errors.length === 0, `no renderer errors${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    }
    await run.app.close();
    // the other tests: an empty idle folder again
    rmSync(idleDir, { recursive: true, force: true });
    mkdirSync(idleDir, { recursive: true });

    // ---------- walking on the desktop ----------
    await walkSmoke({ launch, check, sleep, near, configPath, readConfig, work, idleDir, makeTestModel, makeHomeMotions, shots });
    rmSync(idleDir, { recursive: true, force: true });
    mkdirSync(idleDir, { recursive: true });

    // ---------- walking up to you ----------
    await approachSmoke({ launch, check, sleep, near, configPath, work, idleDir, makeTestModel, makeHomeMotions, shots });
    rmSync(idleDir, { recursive: true, force: true });
    mkdirSync(idleDir, { recursive: true });

    // ---------- sitting on a window's edge ----------
    await ledgeSmoke({ launch, check, sleep, near, configPath, work, idleDir, userData, makeTestModel, makeIdleMotions, shots });
    rmSync(idleDir, { recursive: true, force: true });
    mkdirSync(idleDir, { recursive: true });

    // ---------- sitting on top of a window ----------
    await ledgeTopSmoke({ launch, check, sleep, near, configPath, work, idleDir, userData, makeTestModel, makeIdleMotions, shots });
    rmSync(idleDir, { recursive: true, force: true });
    mkdirSync(idleDir, { recursive: true });

    // ---------- her own platform ----------
    await platformSmoke({ launch, check, sleep, near, configPath, work, idleDir, userData, makeTestModel, makeIdleMotions, shots });
    rmSync(idleDir, { recursive: true, force: true });
    mkdirSync(idleDir, { recursive: true });

    // ---------- sitting at the bottom of the screen ----------
    await groundSmoke({ launch, check, sleep, near, configPath, work, idleDir, userData, makeTestModel, makeIdleMotions });

    // ---------- her lycoris wand ----------
    await wandSmoke({ launch, check, sleep, near, configPath, work, idleDir, userData, makeTestModel, makeIdleMotions });
    rmSync(idleDir, { recursive: true, force: true });
    mkdirSync(idleDir, { recursive: true });

    // ---------- turning, hiding, falling, wardrobe ----------
    console.log("Turning, hiding, falling, wardrobe");
    const model2Dir = join(work, "model2");
    mkdirSync(model2Dir, { recursive: true });
    const model2Path = join(model2Dir, "第二套.pmx");
    makeTestModel(model2Path);
    const missingPath = join(work, "gone", "不见了.pmx");
    writeFileSync(
        configPath,
        JSON.stringify(
            {
                models: [
                    { name: "测试模型", path: modelPath },
                    { name: "第二套", path: model2Path },
                    { name: "不见了", path: missingPath }
                ],
                currentModel: modelPath,
                renderStyle: "mmd",
                windowPos: { x: 5000, y: 5000 }, // on a screen that is no longer connected
                modelSettings: { [modelPath]: { armPose: { down: 50, forward: 0, elbow: 10, fingers: 10 } } }
            },
            null,
            2
        )
    );
    // the workshop used to keep models opened in it out of the wardrobe (「只在工坊」): they join it on the next start
    const wsOnlyPath = join(work, "ws-only", "工坊里开的.pmx");
    mkdirSync(dirname(wsOnlyPath), { recursive: true });
    makeTestModel(wsOnlyPath);
    const wsSettings = join(userData, "workshop.json");
    writeFileSync(wsSettings, JSON.stringify({ extraModels: [wsOnlyPath, join(work, "ws-only", "早就删了.pmx")] }));
    const fakeHome = join(work, "home");
    const trashFiles = join(fakeHome, ".local", "share", "Trash", "files");
    mkdirSync(join(fakeHome, "Downloads"), { recursive: true });
    run = await launch({ HOME: fakeHome, XDG_DATA_HOME: join(fakeHome, ".local", "share") });
    const hooks = (fn, arg) => run.app.evaluate((_electron, [body, a]) => new Function("h", "a", body)(globalThis.__phrolovaMain, a), [fn, arg]);
    {
        const migrated = readConfig().models.map((m) => m.path);
        const ws = JSON.parse(readFileSync(wsSettings, "utf8"));
        check(
            migrated.includes(wsOnlyPath) && migrated.some((p) => p.endsWith("早就删了.pmx")) && ws.extraModels.length === 0 && readConfig().currentModel === modelPath,
            "models the workshop kept to itself join the wardrobe (all of them), she keeps what she wears"
        );
        // the one whose file is gone is marked, to be deleted by hand
        await hooks("h.removeModel(a)", join(work, "ws-only", "早就删了.pmx"));
    }
    const state = () => hooks("return h.state()");
    const footGap = (s) => s.workArea.y + s.workArea.height - (s.bounds.y + s.footOffset);
    await sleep(1500);
    let st = await state();
    check(
        st.bounds.x >= st.workArea.x && st.bounds.x + st.bounds.width <= st.workArea.x + st.workArea.width,
        `saved position on a missing screen is replaced by one on screen (x = ${st.bounds.x})`
    );
    check(st.perch?.kind === "ground" && Math.abs(footGap(st)) <= 2, `she stands on the bottom of the screen (gap ${footGap(st).toFixed(1)} px)`);
    check(st.tray, "menu bar icon created");

    // logging in or waking, macOS reports screen changes many times in a row: standing on the ground, she must not
    // flinch at each one (she used to lift her arms and draw her feet up every time, like a twitch)
    {
        await run.pet.evaluate(() => {
            window.__flinch = { air: 0 };
            window.__flinchTimer = setInterval(() => (window.__flinch.air = Math.max(window.__flinch.air, window.__phrolova.motion.air)), 10);
        });
        for (let i = 0; i < 8; i++) {
            await run.app.evaluate(({ screen }) => screen.emit("display-metrics-changed", {}, screen.getPrimaryDisplay(), ["workArea"]));
            await sleep(250);
        }
        await sleep(2800); // the screens are quiet again: she looks once
        const flinch = await run.pet.evaluate(() => (clearInterval(window.__flinchTimer), window.__flinch));
        const after = await state();
        check(flinch.air < 0.02 && after.perch?.kind === "ground" && Math.abs(footGap(after)) <= 2, `8 screen changes in a row: she stays standing, no falling pose (air ${flinch.air.toFixed(3)})`);
        const logPath = join(userData, "logs", "main.log");
        const logText = existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
        check(
            (logText.match(/\[screens\] display changed:/g) ?? []).length >= 8 && !logText.slice(logText.lastIndexOf("[screens]")).includes("falling from"),
            "the run log (userData/logs/main.log) has the screen changes, and no fall after them"
        );
    }
    console.log(`  info  global shortcut: ${st.shortcut ?? "not registered on this system"}`);

    // Hovering is detected from the cursor position the main process reports, not only from mouse-move events
    // (macOS sends none to a click-through window while another app is in front, so clicks went to the window behind)
    check(st.ignoringMouse === true, "click-through while the cursor is elsewhere");
    const overHer = { x: st.bounds.x + Math.round(st.bounds.width / 2), y: st.bounds.y + Math.round(st.bounds.height * 0.45) };
    await hooks("h.setFakeCursor(a)", overHer);
    await sleep(300);
    check((await state()).ignoringMouse === false, "cursor over her body: the window takes the mouse, without any mouse-move event");
    await hooks("h.setFakeCursor(a)", { x: st.bounds.x + 4, y: st.bounds.y + 4 });
    await sleep(300);
    check((await state()).ignoringMouse === true, "cursor over the empty corner of the window: click-through again");
    await hooks("h.setFakeCursor(a)", { x: st.bounds.x - 50, y: st.bounds.y + 100 });
    await sleep(300);
    check((await state()).ignoringMouse === true, "cursor outside the window: click-through");
    // keep the reported cursor over her from here on: on xvfb the real cursor is not where the test's mouse is
    await hooks("h.setFakeCursor(a)", overHer);
    await sleep(300);

    // a click on her: she reacts by where she was touched, with a pre-made line (shown as text: no recordings, no
    // voice yet) or now and then only a look
    const reactedBefore = (await hooks("return h.presets.reactions()")).at(-1)?.n ?? 0;
    await run.pet.mouse.click(overHer.x - st.bounds.x, overHer.y - st.bounds.y);
    let reacted = null;
    for (let i = 0; i < 30 && !reacted; i++) {
        await sleep(100);
        reacted = (await hooks("return h.presets.reactions()")).find((r) => r.n > reactedBefore) ?? null;
    }
    const poked =
        reacted?.reaction.kind === "line"
            ? await run.pet.waitForFunction((t) => document.getElementById("bubble")?.textContent?.includes(t), reacted.reaction.text, { timeout: 5_000 }).then(() => true, () => false)
            : reacted?.reaction.kind === "silent";
    check(
        reacted?.what.what.kind === "poke" && reacted.what.what.zone !== "any" && poked,
        `clicking her makes her react (${reacted?.what.what.zone}: ${reacted?.reaction.kind}${reacted?.reaction.text ? " 「" + reacted.reaction.text + "」" : ""})`
    );
    await sleep(1500); // let the fall a click starts settle

    // press on her and drag: the window follows the cursor, she is lifted, and she falls back down when let go
    const start = (await state()).bounds;
    const local = { x: overHer.x - start.x, y: overHer.y - start.y };
    // (a little off and back, like a hand on a mouse: the page sees the mouse over her again after the click)
    await run.pet.mouse.move(local.x + 2, local.y);
    await run.pet.mouse.move(local.x, local.y);
    await sleep(100);
    await run.pet.mouse.down();
    // (her page tells the main process between two of its frames: the cursor moves on only once it is known there, or
    // she would be taken hold of at a later point of the way than the press)
    for (let t = 0; t < 60 && !(await state()).dragging; t++) await sleep(50);
    // up and a little to the right: on xvfb the real X cursor rests mid-screen with no button down, and a window
    // sliding under it gets real button-less mouse moves (on a real computer the button is down during a drag)
    for (let i = 1; i <= 10; i++) {
        await hooks("h.setFakeCursor(a)", { x: overHer.x + 5 * i, y: overHer.y - 25 * i });
        await run.pet.mouse.move(local.x + 1 * i, local.y - 3 * i); // the page sees the mouse move a little
        await sleep(40);
    }
    await sleep(300);
    const carried = await state();
    const held = await run.pet.evaluate(() => window.__phrolova.motion.held);
    check(carried.dragging && near(carried.bounds.x, start.x + 50, 2) && near(carried.bounds.y, start.y - 250, 2), `dragging moves her window with the cursor (${carried.bounds.x}, ${carried.bounds.y})`);
    check(held > 0.3, `she is lifted while carried (held ${held.toFixed(2)})`);
    await run.pet.mouse.up();
    await sleep(2500);
    st = await state();
    check(!st.dragging && st.perch?.kind === "ground" && Math.abs(footGap(st)) <= 2, `let go: she falls back to the bottom of the screen (gap ${footGap(st).toFixed(1)})`);

    // The release can get lost while the window moves (seen on a Mac): she must not stay hanging in the air
    const carry = async () => {
        const from = (await state()).bounds;
        const at = { x: from.x + Math.round(from.width / 2), y: from.y + Math.round(from.height * 0.45) };
        await hooks("h.setFakeCursor(a)", at);
        await sleep(200);
        const p = { x: at.x - from.x, y: at.y - from.y };
        await run.pet.mouse.move(p.x, p.y);
        await run.pet.mouse.down();
        // (as above: the cursor moves on once the main process knows of the press)
        for (let t = 0; t < 60 && !(await state()).dragging; t++) await sleep(50);
        for (let i = 1; i <= 6; i++) {
            await hooks("h.setFakeCursor(a)", { x: at.x + 5 * i, y: at.y - 40 * i });
            await run.pet.mouse.move(p.x + 1 * i, p.y - 3 * i);
            await sleep(40);
        }
        await sleep(400);
        return p;
    };
    // 1) the page sees the mouse move with no button down
    let p = await carry();
    check((await state()).dragging, "carried again");
    await run.pet.evaluate(([x, y]) => window.dispatchEvent(new MouseEvent("mousemove", { clientX: x, clientY: y, buttons: 0 })), [p.x, p.y]);
    await run.pet.mouse.move(p.x + 1, p.y - 1); // a real drag move (button down) comes next
    await sleep(300);
    check((await state()).dragging, "one stray button-less move does not drop her");
    // a few button-less moves over a moment (one alone is not enough, so an odd event can't drop her mid-drag)
    for (let i = 0; i < 4; i++) {
        await run.pet.evaluate(([x, y]) => window.dispatchEvent(new MouseEvent("mousemove", { clientX: x, clientY: y, buttons: 0 })), [p.x + 3 * i, p.y]);
        await sleep(60);
    }
    await sleep(2500);
    st = await state();
    check(!st.dragging && st.perch?.kind === "ground" && Math.abs(footGap(st)) <= 2, `release lost, mouse moved without a button: she falls (gap ${footGap(st).toFixed(1)})`);
    await run.pet.mouse.up(); // the test's own mouse is still down
    // 2) the page hears nothing at all; on macOS the window-list helper reports the button up
    p = await carry();
    await hooks("h.noteMouseButton(a)", false);
    await sleep(150);
    await hooks("h.noteMouseButton(a)", false);
    await sleep(2500);
    st = await state();
    const heldAfter = await run.pet.evaluate(() => window.__phrolova.motion.held);
    check(!st.dragging && st.perch?.kind === "ground" && Math.abs(footGap(st)) <= 2, `release lost, button seen up by the system: she falls (gap ${footGap(st).toFixed(1)})`);
    check(heldAfter < 0.05, `and she no longer hangs in the carried pose (held ${heldAfter.toFixed(2)})`);
    await run.pet.mouse.up();
    await sleep(300);
    // 3) the page hears nothing at all and the system says nothing: the cursor moves on without her
    p = await carry();
    const hang = (await state()).bounds;
    await hooks("h.setFakeCursor(a)", { x: hang.x + hang.width + 150, y: hang.y + 100 });
    await sleep(2500);
    st = await state();
    const heldThen = await run.pet.evaluate(() => window.__phrolova.motion.held);
    check(!st.dragging && st.perch?.kind === "ground" && heldThen < 0.05, `release lost, cursor moved away from her: she falls (gap ${footGap(st).toFixed(1)}, held ${heldThen.toFixed(2)})`);
    await run.pet.mouse.up();
    await sleep(300);
    await hooks("h.resetPosition()");
    await sleep(1500);
    st = await state();
    await hooks("h.setFakeCursor(a)", { x: st.bounds.x + Math.round(st.bounds.width / 2), y: st.bounds.y + Math.round(st.bounds.height * 0.45) });
    await sleep(300);

    // turning
    const facingX = () =>
        run.pet.evaluate(() => {
            const m = window.__phrolova.stage.mesh.getWorldMatrix().m;
            return -m[8]; // x of her facing direction (local -Z) in the scene; +X = right of the screen
        });
    const box = await run.pet.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    await run.pet.mouse.move(box.w / 2, box.h * 0.45); // over her body, so the window takes the wheel
    await sleep(200);
    await run.pet.mouse.wheel(-100, 0); // two fingers moving right (natural scrolling)
    await sleep(1800);
    const swiped = readConfig().rotation;
    check(swiped > 20 && swiped < 50, `swiping right turns her face to the right and is saved (rotation ${swiped}°)`);
    check((await facingX()) > 0.3, `she faces right after the swipe (facing x ${(await facingX()).toFixed(2)})`);
    await hooks("h.turnTo(a)", -45);
    await sleep(2000);
    check(near(await facingX(), -0.707, 0.05), `"侧身（脸朝左）" turns her face left (facing x ${(await facingX()).toFixed(2)})`);
    check(readConfig().rotation === -45, `turn is saved (${readConfig().rotation}°)`);
    await hooks("h.turnTo(a)", 0);
    await sleep(2000);
    const menu = JSON.stringify(await hooks("return h.menuLabels()"));
    check(menu.includes("转身") && menu.includes("藏起来") && menu.includes("回到屏幕右下角") && menu.includes("松手后落下"), "new menu items present");
    check(menu.includes("不见了（找不到文件）") && menu.includes("管理模型（批量删除、归类）…"), "wardrobe marks the missing file and has 管理模型…");
    check(menu.includes("隐藏部件…"), "menu has 隐藏部件…");
    check(menu.includes("胸部晃动") && menu.includes("自然晃动") && menu.includes("幅度：中"), "menu has 胸部晃动 with its choices");

    // carried: arms lift
    check(near(await armAngle(run.pet), 50), `own arm pose before lifting (~50°, got ${(await armAngle(run.pet)).toFixed(1)}°)`);
    await run.pet.evaluate(() => window.__phrolova.motion.lift());
    await sleep(900);
    check(near(await armAngle(run.pet), 38, 4), `arms lift while she is carried (~38°, got ${(await armAngle(run.pet)).toFixed(1)}°)`);
    await run.pet.evaluate(() => window.__phrolova.motion.release());
    await sleep(900);
    check(near(await armAngle(run.pet), 50), `arms back after letting go (~50°, got ${(await armAngle(run.pet)).toFixed(1)}°)`);

    // hiding
    await hooks("h.hide()");
    await sleep(2200);
    st = await state();
    const loops = () => run.pet.evaluate(() => window.__phrolova.stage.engine.activeRenderLoops.length);
    check(st.hidden && !st.visible, "hide: window hidden");
    check((await loops()) === 0, "hide: rendering stopped");
    await hooks("h.show()");
    await sleep(800);
    st = await state();
    check(!st.hidden && st.visible, "show: window visible again");
    check((await loops()) === 1, "show: rendering again");
    check(!(await run.pet.evaluate(() => document.body.classList.contains("faded"))), "show: faded back in");

    // falling onto a window, following it, falling again when it closes
    await run.pet.evaluate(() => {
        const s = (window.__samples = { air: 0, squat: 0, chest: 0, moverMin: Infinity, moverMax: -Infinity });
        const bones = window.__phrolova.stage.model.runtimeBones;
        const chest = bones.find((b) => b.name === "左胸");
        window.__sampler = setInterval(() => {
            const m = window.__phrolova.motion;
            s.air = Math.max(s.air, m.air);
            s.squat = Math.max(s.squat, m.squat);
            s.chest = Math.max(s.chest, Math.abs(chest.linkedBone.rotationQuaternion.x));
            const y = window.__phrolova.stage.scene.getTransformNodeByName("mover").position.y;
            s.moverMin = Math.min(s.moverMin, y);
            s.moverMax = Math.max(s.moverMax, y);
        }, 10);
    });
    await hooks("h.setFakeWindows(a)", [{ id: 42, x: 0, y: 900, width: 1280, height: 124 }]);
    await run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === "弗洛洛").setPosition(400, 0));
    await sleep(100);
    await hooks("h.startFall()");
    await sleep(1500);
    st = await state();
    const samples = await run.pet.evaluate(() => window.__samples);
    check(st.perch?.kind === "window" && st.perch.id === 42, `lands on the window below (perch ${JSON.stringify(st.perch?.kind)})`);
    check(Math.abs(st.bounds.y + st.footOffset - 900) <= 2, `feet on its top edge (foot y ${(st.bounds.y + st.footOffset).toFixed(1)})`);
    check(samples.air > 0.5, `falling pose while in the air (air ${samples.air.toFixed(2)})`);
    check(samples.squat > 0.1, `knees bend on landing (squat ${samples.squat.toFixed(2)})`);
    check(samples.chest > 0.01, `chest spring moves (max ${samples.chest.toFixed(3)})`);
    const drop = samples.moverMax - samples.moverMin;
    check(drop > 5, `the scene follows the window down, so physics feels the fall (${drop.toFixed(1)} units)`);

    await hooks("h.setFakeWindows(a)", [{ id: 42, x: 100, y: 850, width: 1180, height: 174 }]);
    await sleep(1000);
    st = await state();
    check(st.perch?.kind === "window" && Math.abs(st.bounds.y + st.footOffset - 850) <= 2 && st.bounds.x === 500, `follows the window when it moves (x ${st.bounds.x})`);

    await hooks("h.setFakeWindows(a)", []);
    await sleep(1500);
    st = await state();
    check(st.perch?.kind === "ground" && Math.abs(footGap(st)) <= 2, `falls to the bottom of the screen when the window closes (gap ${footGap(st).toFixed(1)})`);

    // wardrobe: remove the model she wears
    await hooks("h.removeModel(a)", modelPath);
    await run.pet.waitForFunction(() => !!window.__phrolova?.stage?.model, null, { timeout: 60_000 });
    await sleep(800);
    cfg = readConfig();
    check(cfg.currentModel === model2Path, "removing the worn model switches to the next one");
    check(!cfg.models.some((m) => m.path === modelPath) && !cfg.modelSettings?.[modelPath], "removed from the wardrobe with its own settings");
    check((await opaquePixels(run.app)) > 1000, "the next model renders");

    // removing with "move the folder to the Trash"
    const ownDir = join(fakeHome, "Downloads", "扔掉的模型");
    mkdirSync(join(ownDir, "tex"), { recursive: true });
    const ownPath = join(ownDir, "扔掉.pmx");
    makeTestModel(ownPath);
    writeFileSync(join(ownDir, "tex", "a.png"), "");
    const pairDir = join(fakeHome, "Downloads", "两套");
    mkdirSync(pairDir, { recursive: true });
    const pairPath = join(pairDir, "甲.pmx");
    makeTestModel(pairPath);
    makeTestModel(join(pairDir, "乙.pmx"));
    const looseDir = join(fakeHome, "Downloads");
    const loosePath = join(looseDir, "直接放在下载里.pmx");
    makeTestModel(loosePath);
    for (const p of [ownPath, pairPath, loosePath]) await hooks("h.addModel(a)", p);

    const dialogFor = (p) => hooks("const o = h.removeDialogOptions(a); return { block: o.block, label: o.checkboxLabel ?? null, checked: o.checkboxChecked ?? null };", p);
    const own = await dialogFor(ownPath);
    check(own.block === null && own.label?.includes("废纸篓") && own.checked === false, "Trash option is offered for a model's own folder, unticked");
    const pair = await dialogFor(pairPath);
    check(pair.label === null && /乙\.pmx/.test(pair.block ?? ""), `no Trash option when the folder holds another model (${pair.block})`);
    const loose = await dialogFor(loosePath);
    check(loose.label === null && /大文件夹/.test(loose.block ?? ""), `no Trash option for Downloads itself (${loose.block})`);

    const trashed = await hooks("return h.removeModelAndTrash(a, true)", ownPath);
    check(trashed === null, `folder moved to the Trash (${trashed ?? "ok"})`);
    check(!existsSync(ownDir) && existsSync(join(trashFiles, "扔掉的模型", "扔掉.pmx")), "the folder is in the Trash with its files, not deleted");
    const refused = await hooks("return h.removeModelAndTrash(a, true)", pairPath);
    check(/乙\.pmx/.test(refused ?? "") && existsSync(pairPath), "a shared folder is left alone even when asked");
    await hooks("return h.removeModelAndTrash(a, false)", loosePath);
    check(existsSync(loosePath), "without the option, files stay where they are");
    cfg = readConfig();
    check(![ownPath, pairPath, loosePath].some((p) => cfg.models.some((m) => m.path === p)), "all three left the wardrobe");

    // adding a whole folder: every model below it, grouped by character, identical copies once
    const bulk = join(fakeHome, "Downloads", "尘白合集");
    for (const rel of ["芬妮-辉耀 疾速耀星/芬妮-辉耀 疾速耀星a1.0.pmx", "【尘白禁区】辉夜-东流映荷_by_神帝宇_0b48/辉夜-东流映荷.pmx", "深/一/层/晴-霆光 剑意逍遥/晴-霆光 剑意逍遥a1.0.pmx"]) {
        mkdirSync(join(bulk, rel, ".."), { recursive: true });
        makeTestModel(join(bulk, rel));
        // test models are byte-identical; a different tail keeps them apart (these three are never loaded)
        writeFileSync(join(bulk, rel), Buffer.concat([readFileSync(join(bulk, rel)), Buffer.from(rel)]));
    }
    mkdirSync(join(bulk, "copy"), { recursive: true });
    writeFileSync(join(bulk, "copy", "辉夜.pmx"), readFileSync(join(bulk, "【尘白禁区】辉夜-东流映荷_by_神帝宇_0b48/辉夜-东流映荷.pmx")));
    const wearingBefore = readConfig().currentModel;
    const bulkResult = await hooks("return h.addModelsFrom([a])", bulk);
    check(bulkResult.added.length === 3 && bulkResult.duplicates.length === 1, `folder import adds 3 models and skips the copy (${bulkResult.added.length} added, ${bulkResult.duplicates.length} copies)`);
    check(readConfig().currentModel === wearingBefore, "folder import does not change what she wears");
    const again = await hooks("return h.addModelsFrom([a])", bulk);
    check(again.added.length === 0 && again.already === 3, "importing the same folder again adds nothing");
    const tree = JSON.stringify(await hooks("return h.wardrobeLabels()"));
    check(
        /"尘白禁区（3）":\[\{"安卡希雅（1）":\["辉夜-东流映荷"\]\},\{"晴（1）":\["霆光 剑意逍遥"\]\},\{"芬妮（1）":\["辉耀 疾速耀星"\]\}\]/.test(tree) && /"(● )?其他（\d）"/.test(tree),
        `wardrobe is grouped by game, then character (${tree})`
    );

    // 管理模型: tick several, delete them together (their folders to the Trash), put one under a game by hand
    await hooks("h.openModels()");
    let mw = null;
    for (let i = 0; i < 40 && !mw; i++) {
        for (const p of run.app.windows()) if ((await p.title().catch(() => "")) === "管理模型 · 弗洛洛") mw = p;
        if (!mw) await sleep(250);
    }
    check(!!mw, "右键 → 衣柜 → 管理模型 opens its window");
    if (mw) {
        run.watch(mw, "models");
        await mw.waitForSelector(".row.model", { timeout: 10_000 });
        const rowOf = (end) => mw.locator(`.row.model[data-path$=${JSON.stringify(end)}]`);
        const games = await mw.locator(".row.game .name").allInnerTexts();
        check(games.includes("尘白禁区") && games.at(-1) === "其他", `the window lists models by game (${games.join(" / ")})`);
        check((await rowOf("工坊里开的.pmx").count()) === 1 && (await mw.locator("text=只在工坊").count()) === 0, "a model the workshop opened is listed like any other");
        const fenny = join(bulk, "芬妮-辉耀 疾速耀星/芬妮-辉耀 疾速耀星a1.0.pmx");
        const acacia = join(bulk, "【尘白禁区】辉夜-东流映荷_by_神帝宇_0b48/辉夜-东流映荷.pmx");
        await rowOf("芬妮-辉耀 疾速耀星a1.0.pmx").click();
        await rowOf("辉夜-东流映荷.pmx").click();
        check((await mw.locator("#delete").innerText()) === "删除 2 套…", "ticking two models offers 「删除 2 套…」");
        const asked = await hooks("const o = h.removeModelsDialogOptions(a); return { message: o.message, checkbox: o.checkboxLabel ?? null, checked: o.checkboxChecked ?? null };", [fenny, acacia]);
        check(asked.message === "从衣柜删除这 2 套模型？" && asked.checkbox === "同时把这 2 个模型文件夹移到废纸篓（废纸篓里还能找回）" && asked.checked === false, `one question for both, the Trash option unticked (${asked.message} / ${asked.checkbox})`);
        await run.app.evaluate(({ dialog }) => {
            globalThis.__smokeBox ??= dialog.showMessageBox;
            dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: true });
        });
        try {
            await mw.locator("#delete").click();
            await mw.waitForFunction(() => window.__models.selected.size === 0, null, { timeout: 10_000 });
            await sleep(500);
        } finally {
            await run.app.evaluate(({ dialog }) => {
                if (globalThis.__smokeBox) dialog.showMessageBox = globalThis.__smokeBox;
            });
        }
        const after = readConfig().models.map((m) => m.path);
        check(!after.includes(fenny) && !after.includes(acacia), "both left the wardrobe");
        check(existsSync(join(trashFiles, "芬妮-辉耀 疾速耀星")) && existsSync(join(trashFiles, "【尘白禁区】辉夜-东流映荷_by_神帝宇_0b48")) && existsSync(join(bulk, "copy", "辉夜.pmx")), "their folders are in the Trash, nothing else");
        check((await rowOf("辉夜-东流映荷.pmx").count()) === 0, "the window lists them no more");
        // 归到…: a game of one's own, then back to working it out
        const qing = join(bulk, "深/一/层/晴-霆光 剑意逍遥/晴-霆光 剑意逍遥a1.0.pmx");
        await rowOf("晴-霆光 剑意逍遥a1.0.pmx").locator(".more").click({ force: true });
        await mw.locator(".ctx-menu button", { hasText: "归到…" }).click();
        const sheet = mw.locator('.sheet-back[data-sheet="regroup"]');
        await sheet.locator("select").selectOption("\u0000new");
        await sheet.locator('input[placeholder^="游戏名"]').fill("测试游戏");
        await sheet.locator('input[placeholder^="留空"]').fill("小晴");
        await sheet.locator("button.primary").click();
        await mw.waitForFunction(() => [...document.querySelectorAll(".row.game .name")].some((e) => e.textContent === "测试游戏"), null, { timeout: 5000 });
        check(JSON.stringify(readConfig().models.find((m) => m.path === qing)?.group) === JSON.stringify({ game: "测试游戏", character: "小晴" }), "「归到…」 puts her under a game and character of one's own, and it is kept");
        check(JSON.stringify(await hooks("return h.wardrobeLabels()")).includes('"测试游戏（1）":[{"小晴（1）"'), "the wardrobe menu follows");
        await rowOf("晴-霆光 剑意逍遥a1.0.pmx").locator(".more").click({ force: true });
        await mw.locator(".ctx-menu button", { hasText: "恢复自动归类" }).click();
        await sleep(600);
        check(!readConfig().models.find((m) => m.path === qing)?.group, "「恢复自动归类」 forgets it");
        if (shots) await mw.screenshot({ path: join(shots, "models-window.png") });
        await mw.close();
    }
    check(run.errors.length === 0, `no renderer errors${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    await run.app.close();
    rmSync(wsSettings, { force: true });

    // ---------- chat (scripted replies) ----------
    console.log("Chat with scripted replies");
    writeConfig({ renderStyle: "mmd" });
    run = await launch({ PHROLOVA_FAKE_CHAT: "1" });
    const bubbleText = () => run.pet.locator("#bubble").innerText();
    await run.pet.waitForFunction(() => document.getElementById("bubble")?.textContent?.includes("我在"), null, { timeout: 10_000 });
    check((await bubbleText()).includes("……嗯，我在。"), "she greets on her own at startup (first sentence in the bubble)");
    await run.pet.waitForFunction(() => document.getElementById("bubble")?.textContent?.includes("旋律"), null, { timeout: 10_000 });
    check(true, "the second sentence replaces the first");

    // The bubble is its own window beside her head, never over her face
    const bubbleWin = async () => {
        for (const p of run.app.windows()) if ((await p.title().catch(() => "")) === "弗洛洛的气泡") return p;
        return null;
    };
    const bubblePage = await bubbleWin();
    check(!!bubblePage, "the speech bubble has its own window");
    /** Where things are on screen: pet and bubble windows, her mouth and tail gap, the bubble box */
    const bubbleGeometry = async () => {
        const wins = await run.app.evaluate(({ BrowserWindow }) => {
            const all = BrowserWindow.getAllWindows();
            const pet = all.find((w) => w.getTitle() === "弗洛洛");
            const b = all.find((w) => w.getTitle() === "弗洛洛的气泡");
            return { pet: pet.getBounds(), bubble: b?.getBounds(), visible: !!b?.isVisible() };
        });
        const anchor = await run.pet.evaluate(() => window.__phrolova.behavior.speechAnchor());
        const page = await bubblePage.evaluate(() => {
            const r = document.getElementById("box").getBoundingClientRect();
            const el = document.getElementById("bubble");
            return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, side: el.classList.contains("left") ? "left" : "right", show: el.classList.contains("show"), text: document.getElementById("text").textContent };
        });
        const box = { left: wins.bubble.x + page.left, right: wins.bubble.x + page.right, top: wins.bubble.y + page.top, bottom: wins.bubble.y + page.bottom };
        const mouth = { x: wins.pet.x + anchor.x, y: wins.pet.y + anchor.y };
        // her head as drawn: about 0.63 of the tail gap to each side of her mouth, up to 3 times that above it
        const half = anchor.r * 0.63;
        const head = { left: mouth.x - half, right: mouth.x + half, top: mouth.y - 3 * half, bottom: mouth.y + half };
        const overlaps = box.left < head.right && box.right > head.left && box.top < head.bottom && box.bottom > head.top;
        return { ...wins, anchor, mouth, box, side: page.side, show: page.show, text: page.text, overlaps };
    };
    let g = await bubbleGeometry();
    check(g.visible && g.show && g.text.includes("旋律"), `the bubble window shows what she says (${g.text})`);
    check(!g.overlaps, `the bubble stays clear of her face (box ${JSON.stringify(g.box)}, mouth ${JSON.stringify(g.mouth)})`);
    check(g.box.bottom <= g.mouth.y && (g.side === "right" ? g.box.left > g.mouth.x : g.box.right < g.mouth.x), `it is beside her head, above her mouth, on the ${g.side}`);

    // The global shortcut / menu item sends this to the pet
    await run.app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows().find((w) => w.getTitle() === "弗洛洛")?.webContents.send("chat:open-input");
    });
    await run.pet.waitForSelector("#chat-input.show", { timeout: 5000 });
    check(true, "the input bar opens at her feet");
    check(!(await run.pet.locator("#chat-hint").isVisible()), "no missing-key hint in test mode");
    await run.pet.locator("#chat-text").fill("今天好累");
    await run.pet.locator("#chat-text").press("Enter");
    await run.pet.waitForFunction(() => document.getElementById("bubble")?.textContent?.includes("休息"), null, { timeout: 10_000 });
    check(true, "a typed message gets a reply in the bubble");
    check((await run.pet.locator("#chat-text").inputValue()) === "", "the input bar clears after sending");

    // Near an edge of the screen it moves to her other side; it moves with her
    const area = await run.app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea);
    const startPos = g.pet;
    const movePet = (x) =>
        run.app.evaluate(({ BrowserWindow }, [px, py]) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === "弗洛洛").setPosition(px, py), [x, startPos.y]);
    await movePet(area.x);
    await sleep(400);
    g = await bubbleGeometry();
    check(g.side === "right" && g.box.left > g.mouth.x && !g.overlaps, `at the left edge of the screen it is on her right (${g.side})`);
    await movePet(area.x + area.width - startPos.width);
    await sleep(400);
    g = await bubbleGeometry();
    check(g.side === "left" && g.box.right < g.mouth.x && !g.overlaps, `at the right edge it is on her left (${g.side})`);
    check(g.box.left >= area.x && g.box.right <= area.x + area.width, "and stays on the screen");
    await movePet(startPos.x);
    await sleep(400);

    // A head shake moves the head bone
    const headYaws = await run.pet.evaluate(async () => {
        const head = window.__phrolova.stage.model.runtimeBones.find((b) => b.name === "頭");
        window.__phrolova.behavior.doAction("摇头");
        const out = [];
        for (let i = 0; i < 12; i++) {
            await new Promise((r) => setTimeout(r, 60));
            out.push(head.linkedBone.rotationQuaternion.y);
        }
        return out;
    });
    check(Math.max(...headYaws) - Math.min(...headYaws) > 0.03, "a 摇头 action shakes her head");

    await sleep(500);
    const logDir = join(userData, "弗洛洛的记忆", "聊天记录");
    const logText = readdirSync(logDir).map((f) => readFileSync(join(logDir, f), "utf8")).join("");
    check(logText.includes("今天好累") && logText.includes("\"proactive\":true"), "the chat log on disk has her greeting and the message");
    check(readdirSync(join(userData, "弗洛洛的记忆")).includes("人设卡.md"), "the memory folder has the character card");
    check(readdirSync(join(userData, "弗洛洛的记忆")).includes("我的心事.md"), "the memory folder has her thoughts");
    check(existsSync(join(userData, "弗洛洛的记忆", "她的过去", "总览.md")) && readdirSync(join(userData, "弗洛洛的记忆", "她的过去")).length >= 20, "her past is copied into the memory folder");

    // Hiding her hides the bubble too
    const mainHooks = (fn) => run.app.evaluate((_electron, body) => new Function("h", body)(globalThis.__phrolovaMain), fn);
    await mainHooks("h.hide()");
    await sleep(3200);
    g = await bubbleGeometry();
    check(!g.visible, "the bubble window hides with her");
    await mainHooks("h.show()");
    await sleep(1200);

    const historyPromise = run.app.waitForEvent("window");
    await run.pet.evaluate(() => window.companion.chat.openWindow("history"));
    const history = await historyPromise;
    run.watch(history, "history");
    await history.waitForSelector(".msg.user", { timeout: 10_000 });
    const historyText = await history.locator("#log").innerText();
    check(historyText.includes("今天好累") && historyText.includes("我在"), "the chat history window lists today's messages");
    check(historyText.includes("她主动说的"), "her own openings are marked");
    await history.locator("#text").fill("晚安");
    await history.locator("#text").press("Enter");
    await history.waitForFunction(() => document.getElementById("log")?.innerText.includes("去喝点水"), null, { timeout: 10_000 });
    check(true, "messages sent from the history window get replies there too");

    const settingsPromise = run.app.waitForEvent("window");
    await run.pet.evaluate(() => window.companion.chat.openWindow("settings"));
    const settingsWin = await settingsPromise;
    run.watch(settingsWin, "settings");
    await settingsWin.waitForFunction(() => document.getElementById("key-status")?.textContent?.includes("测试模式"), null, { timeout: 10_000 });
    check(true, "the settings window shows the key status");
    await settingsWin.locator("#budget").fill("3");
    await settingsWin.locator("#budget").dispatchEvent("change");
    await sleep(400);
    check(readConfig().chat?.dailyBudgetUsd === 3, "the daily budget is saved to config.json");
    await settingsWin.locator("#memory-model").selectOption("claude-fable-5-2");
    await sleep(400);
    check(readConfig().chat?.memoryModel === "claude-fable-5-2", "Fable 5.2 can be chosen to fold memory");
    check((await settingsWin.locator("#memory-model-note").textContent())?.includes("Fable"), "the memory model note follows the choice");
    check((await settingsWin.locator("#judge-model").inputValue()) === "claude-haiku-5-5", "she thinks it over with Haiku before speaking first, by default");
    await settingsWin.locator("#judge-model").selectOption("off");
    await sleep(400);
    check(readConfig().chat?.proactiveJudge === "off", "thinking it over first can be switched off, and is saved");
    await settingsWin.locator("#judge-model").selectOption("claude-haiku-5-5");
    await sleep(400);
    // her lines from the game: 精选 picked by default; this memory folder has no such file, and the row says so
    check((await settingsWin.locator("#her-lines").inputValue()) === "curated", "her lines from the game: 精选 is picked by default");
    check((await settingsWin.locator("#her-lines-note").textContent())?.includes("还没有"), "…and the row says that file isn't in her memory folder");
    await settingsWin.locator("#her-lines").selectOption("full");
    for (let i = 0; i < 50 && readConfig().chat?.herLines !== "full"; i++) await sleep(100);
    check(readConfig().chat?.herLines === "full", "「全部」 can be picked instead, and is saved to config.json");
    await settingsWin.locator("#her-lines").selectOption("curated");
    for (let i = 0; i < 50 && readConfig().chat?.herLines !== "curated"; i++) await sleep(100);
    // 「我在香港」: everything goes to 阿里云百炼, Claude can't be picked, the lists are 百炼's; off again, Claude is back
    check(readConfig().chat?.provider === "claude" && (await settingsWin.locator("#in-hk").isChecked()) === false, "Claude is used by default, 「我在香港」 off");
    await settingsWin.locator("label:has(#in-hk)").click();
    await sleep(400);
    check(readConfig().chat?.inHongKong === true, "「我在香港」 is saved to config.json");
    check(await settingsWin.locator('#providers input[value="claude"]').isDisabled(), "in Hong Kong Claude can't be chosen");
    check(await settingsWin.locator('#providers input[value="bailian"]').isChecked(), "in Hong Kong 阿里云百炼 is the one used");
    const hkModels = await settingsWin.locator("#models").innerText();
    check(hkModels.includes("Qwen3.7-Plus") && !hkModels.includes("Claude"), `the chat models listed are 百炼's (${hkModels.replace(/\s+/g, " ").slice(0, 60)})`);
    await settingsWin.locator("#memory-model").selectOption("qwen3.7-plus");
    await sleep(400);
    check(readConfig().chat?.bailian?.memoryModel === "qwen3.7-plus" && readConfig().chat?.memoryModel === "claude-fable-5-2", "百炼's memory model is saved apart from Claude's");
    await settingsWin.locator("#memory-model").selectOption("kimi-k3.1-pro");
    await sleep(300);
    if (shots) {
        // the whole window, so the models offered in Hong Kong show too; then back to its size
        const size = await run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === "对话设置 · 弗洛洛")?.getContentSize());
        const tall = await settingsWin.evaluate(() => document.body.scrollHeight);
        const resize = (w, h) =>
            run.app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows().find((x) => x.getTitle() === "对话设置 · 弗洛洛")?.setContentSize(w, h), [w, h]);
        await resize(400, tall);
        await sleep(300);
        await settingsWin.screenshot({ path: join(shots, "chat-settings-hk.png") });
        if (size) await resize(size[0], size[1]);
        await sleep(200);
    }
    await settingsWin.locator("label:has(#in-hk)").click();
    await sleep(400);
    check(readConfig().chat?.inHongKong === false && (await settingsWin.locator("#models").innerText()).includes("Claude Sonnet 5.5"), "「我在香港」 off: Claude's models are back as they were");
    const spendRows = await settingsWin.locator("#spend-detail tr").allInnerTexts();
    check(spendRows.some((r) => r.includes("回你的话") && /\d+ 次/.test(r) && r.includes("Sonnet 5.5") && r.includes("$")), `today's spending is shown by purpose (${spendRows.join(" | ").replace(/\s+/g, " ")})`);
    check(!JSON.stringify(readConfig()).includes("sk-ant"), "no API key in config.json");
    if (shots) {
        // Grow the settings window to fit everything, then capture each window in light and dark appearance
        const fullHeight = await settingsWin.evaluate(() => document.body.scrollHeight);
        await run.app.evaluate(({ BrowserWindow }, h) => {
            BrowserWindow.getAllWindows().find((w) => w.getTitle() === "对话设置 · 弗洛洛")?.setContentSize(400, h);
        }, fullHeight);
        await sleep(300);
        for (const theme of ["light", "dark"]) {
            for (const page of [settingsWin, history, run.pet]) await page.emulateMedia({ colorScheme: theme });
            await sleep(400);
            const suffix = theme === "dark" ? "-dark" : "";
            await settingsWin.screenshot({ path: join(shots, `chat-settings${suffix}.png`) });
            await history.screenshot({ path: join(shots, `chat-history${suffix}.png`) });
            // her replies are over; stand her where the bubble goes to her right (where it usually is)
            await run.pet.waitForFunction(() => !window.__phrolova.chatUi.talking(), null, { timeout: 20_000 });
            await movePet(area.x);
            await sleep(200);
            await movePet(area.x + 80);
            await run.pet.locator("#chat-text").fill("你在想什么？");
            await bubblePage.emulateMedia({ colorScheme: theme });
            await run.pet.evaluate(() => {
                const b = document.getElementById("bubble");
                b.textContent = "那就先休息一下，我替你守着这一小节。";
                b.classList.remove("thinking");
                b.classList.add("show");
            });
            await sleep(600);
            // The pet and the bubble window as they sit on the screen, over a plain desktop
            const parts = await run.app.evaluate(async ({ BrowserWindow }) => {
                const all = BrowserWindow.getAllWindows();
                const shot = async (title) => {
                    const w = all.find((x) => x.getTitle() === title);
                    return { bounds: w.getBounds(), png: (await w.webContents.capturePage()).toPNG().toString("base64") };
                };
                return [await shot("弗洛洛"), await shot("弗洛洛的气泡")];
            });
            const composite = await run.pet.evaluate(
                async ([layers, dark]) => {
                    const left = Math.min(...layers.map((l) => l.bounds.x)) - 30;
                    const top = Math.min(...layers.map((l) => l.bounds.y)) - 20;
                    const right = Math.max(...layers.map((l) => l.bounds.x + l.bounds.width)) + 30;
                    const bottom = Math.max(...layers.map((l) => l.bounds.y + l.bounds.height)) + 10;
                    const canvas = new OffscreenCanvas(right - left, bottom - top);
                    const ctx = canvas.getContext("2d");
                    const bg = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
                    bg.addColorStop(0, dark ? "#1d2230" : "#dfe7f2");
                    bg.addColorStop(1, dark ? "#2b2438" : "#f2e9f0");
                    ctx.fillStyle = bg;
                    ctx.fillRect(0, 0, canvas.width, canvas.height);
                    for (const l of layers) {
                        const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${l.png}`)).blob());
                        ctx.drawImage(img, l.bounds.x - left, l.bounds.y - top, l.bounds.width, l.bounds.height);
                    }
                    const blob = await canvas.convertToBlob({ type: "image/png" });
                    const bytes = new Uint8Array(await blob.arrayBuffer());
                    let bin = "";
                    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
                    return btoa(bin);
                },
                [parts, theme === "dark"]
            );
            writeFileSync(join(shots, `chat-pet${suffix}.png`), Buffer.from(composite, "base64"));
            await run.pet.locator("#chat-text").fill("");
        }
        for (const page of [settingsWin, history, run.pet, bubblePage]) await page.emulateMedia({ colorScheme: null });
    }

    // ---------- her rights: teasing, a reminder from her tags, the rights page, the snooze bar ----------
    console.log("her rights");
    await mainHooks(`h.chat.script(["〔轻笑·别过脸·吐槽〕……你是认真的？〔平静·点头·提醒=2027-01-05 15:00 交作业〕记下了，到时候叫你。", "〔平静〕嗯。"])`);
    await history.locator("#text").fill("一月五号下午三点提醒我交作业，反正我肯定考满分");
    await history.locator("#text").press("Enter");
    await history.waitForFunction(() => document.getElementById("log")?.innerText.includes("到时候叫你"), null, { timeout: 10_000 });
    const teaseText = await history.locator("#log").innerText();
    check(teaseText.includes("……你是认真的？") && !teaseText.includes("提醒=") && !teaseText.includes("吐槽"), "her tags (teasing, a reminder) never show in the chat");
    const remindersFile = join(userData, "弗洛洛的记忆", "提醒.json");
    await sleep(300);
    check(existsSync(remindersFile) && readFileSync(remindersFile, "utf8").includes("交作业"), "the reminder from her tag is kept in 提醒.json in her memory folder");

    const rightsPromise = run.app.waitForEvent("window");
    await run.pet.evaluate(() => window.companion.chat.openWindow("rights"));
    const rights = await rightsPromise;
    run.watch(rights, "rights");
    await rights.waitForSelector(".reminder", { timeout: 10_000 });
    const rightsText = await rights.locator("#reminder-list").innerText();
    check(rightsText.includes("交作业") && rightsText.includes("提醒你") && rightsText.includes("1月5日 15:00"), `the rights page lists her promises (${rightsText.replace(/\n/g, " ")})`);
    check(await rights.locator("#bed-weekday").isHidden(), "bedtime is off by default: its details are folded away");
    await rights.evaluate(() => document.getElementById("bed-on").click());
    await rights.waitForSelector("#bed-weekday", { state: "visible", timeout: 5000 });
    await sleep(300);
    check(readConfig().life?.bedtime?.enabled === true, "turning bedtime on is saved to config.json");
    await rights.locator("#bed-level").selectOption("strict");
    // the weekend time too, so that tonight's bedtime is 23:45 whatever day the test runs on (Friday and Saturday nights,
    // i.e. Friday noon to Sunday noon, use the weekend time; which night is which is covered by the unit tests)
    for (const id of ["#bed-weekday", "#bed-weekend"]) {
        await rights.locator(id).fill("23:45");
        await rights.locator(id).dispatchEvent("change");
    }
    for (let i = 0; i < 30 && readConfig().life?.bedtime?.weekend !== "23:45"; i++) await sleep(100);
    const savedBed = readConfig().life?.bedtime;
    check(savedBed?.level === "strict" && savedBed?.weekday === "23:45" && savedBed?.weekend === "23:45", "the level and the bedtime are saved");
    check((await rights.locator("#bed-level-note").innerText()).includes("关掉显示器"), "the level's note says what it does");
    const lifeMenu = JSON.stringify(await mainHooks("return h.menuLabels()"));
    check(lifeMenu.includes("专注陪伴") && lifeMenu.includes("今晚别管我") && lifeMenu.includes("她的权利…"), `the menu has focus time, 今晚别管我 and her rights (${lifeMenu.slice(0, 200)}…)`);
    await rights.locator("#focus-buttons button", { hasText: "25 分钟" }).click();
    await rights.waitForFunction(() => document.getElementById("focus-state")?.textContent?.includes("专注中"), null, { timeout: 5000 });
    check(true, "focus time starts from the rights page");
    check(JSON.stringify(await mainHooks("return h.menuLabels()")).includes("专注中"), "the menu shows focus time running");

    // the next message carries her rights in the rules, and focus time in the context
    const requestsBefore = (await mainHooks("return h.chat.requests()")).length;
    await history.locator("#text").fill("在吗");
    await history.locator("#text").press("Enter");
    const lastReq = (await askedSince(mainHooks, requestsBefore)).at(-1);
    const sys0 = lastReq.system[0].text;
    const lastUser = lastReq.messages.at(-1).content;
    check(sys0.includes("# 你的脾气") && sys0.includes("今晚不催") && sys0.includes("工作日 23:45") && sys0.includes("「严格」档"), "her rules include her temper and the rights that are on");
    check(lastUser.includes("对方正在专注做事") && lastUser.includes("你记着的约定：1月5日 15:00 提醒「交作业」") && lastUser.includes("吐槽了对方 1 次"), `the context tells her about focus time, her promises and her teasing (${lastUser.slice(0, 400).replace(/\n/g, " / ")})`);
    await rights.locator("#focus-buttons button", { hasText: "结束" }).click();
    await rights.waitForFunction(() => document.getElementById("focus-state")?.textContent?.includes("没有在专注"), null, { timeout: 5000 });
    check(true, "focus time can be ended");

    // her mood: set in her tags, kept, shown on the rights page, told to her next time, let go when she says so
    check(sys0.includes("# 你的心情") && sys0.includes("不拿「我要走了」"), "her rules say her moods are hers, with the few lines she doesn't cross");
    await mainHooks(`h.chat.script(["〔不悦·抱臂·心情=懒得理他，2，又熬到三点〕……哦。", "〔不悦〕嗯。", "〔平静·心情=平常〕算了，不跟你计较。"])`);
    await history.locator("#text").fill("我昨晚三点才睡");
    await history.locator("#text").press("Enter");
    await history.waitForFunction(() => document.getElementById("log")?.innerText.includes("……哦。"), null, { timeout: 10_000 });
    check(!(await history.locator("#log").innerText()).includes("心情="), "her mood tag never shows in the chat");
    await rights.waitForFunction(() => document.getElementById("mood-note")?.textContent?.includes("懒得理他"), null, { timeout: 5000 }).catch(() => undefined);
    const moodNote = await rights.locator("#mood-note").innerText();
    check(moodNote.includes("懒得理他（挺明显）") && moodNote.includes("又熬到三点"), `the rights page shows her mood and why (${moodNote})`);
    const moodBefore = (await mainHooks("return h.chat.requests()")).length;
    await history.locator("#text").fill("还生气吗");
    await history.locator("#text").press("Enter");
    const moodUser = (await askedSince(mainHooks, moodBefore)).at(-1).messages.at(-1).content;
    check(moodUser.includes("你现在的心情：懒得理他（挺明显，2/3），因为又熬到三点"), `the next message tells her the mood she is in (${moodUser.slice(0, 300).replace(/\n/g, " / ")})`);
    await rights.locator("#temper").selectOption("mild");
    await sleep(400);
    check(readConfig().life?.temper === "mild" && (await rights.locator("#temper-note").innerText()).includes("半天"), "the temper switch is saved and says what it does");
    await rights.waitForFunction(() => document.getElementById("mood-note")?.textContent?.includes("淡淡的"), null, { timeout: 5000 }).catch(() => undefined);
    check((await rights.locator("#mood-note").innerText()).includes("淡淡的"), "a milder temper caps the mood she is in");
    await rights.locator("#temper").selectOption("free");
    await history.locator("#text").fill("好啦");
    await history.locator("#text").press("Enter");
    await history.waitForFunction(() => document.getElementById("log")?.innerText.includes("不跟你计较"), null, { timeout: 10_000 });
    await rights.waitForFunction(() => document.getElementById("mood-note")?.textContent?.includes("心情平常"), null, { timeout: 5000 }).catch(() => undefined);
    check((await rights.locator("#mood-note").innerText()).includes("心情平常"), "she lets her mood go when she says so");

    // her hands: music on Spotify and the small things she may do (a fake Mac writes down what it is asked)
    check(sys0.includes("# 你能在对方电脑上动手的事") && sys0.includes("放歌=歌名 - 歌手") && sys0.includes("先问一句要不要听"), "her rules list what she may do on the Mac, and that she asks before playing music on her own");
    await mainHooks(`h.chat.script(["〔微笑·放歌=晴天 - 周杰伦〕听这个吧。", "〔平静·打开=微信〕我去开。"])`);
    await history.locator("#text").fill("放首歌吧");
    await history.locator("#text").press("Enter");
    await history.waitForFunction(() => document.getElementById("log")?.innerText.includes("听这个吧"), null, { timeout: 10_000 });
    check(!(await history.locator("#log").innerText()).includes("放歌="), "her music tag never shows in the chat");
    let hands = null;
    for (let i = 0; i < 50 && !hands?.calls?.some((c) => c.startsWith("play ")); i++) {
        hands = await rights.evaluate(() => window.companion.life.testHands());
        if (!hands?.calls?.some((c) => c.startsWith("play "))) await sleep(100);
    }
    check(!!hands?.calls?.some((c) => /^play spotify:track:\w+/.test(c)), `the song she named is looked up and played on Spotify (${JSON.stringify(hands?.calls)})`);
    await rights.waitForFunction(() => document.getElementById("act-log")?.textContent?.includes("晴天"), null, { timeout: 5000 }).catch(() => undefined);
    check((await rights.locator("#act-log").innerText()).includes("放了《晴天》"), "the rights page lists what she did today");
    const handsBefore = (await mainHooks("return h.chat.requests()")).length;
    await history.locator("#text").fill("再帮我开一下微信");
    await history.locator("#text").press("Enter");
    const handsUser = (await askedSince(mainHooks, handsBefore)).at(-1).messages.at(-1).content;
    check(handsUser.includes("你刚才动手的结果：放了《晴天》"), `the next message tells her how it went (${handsUser.slice(0, 300).replace(/\n/g, " / ")})`);
    await history.waitForFunction(() => document.getElementById("log")?.innerText.includes("我去开"), null, { timeout: 10_000 });
    await rights.waitForFunction(() => document.getElementById("act-log")?.textContent?.includes("微信"), null, { timeout: 5000 }).catch(() => undefined);
    hands = await rights.evaluate(() => window.companion.life.testHands());
    check(!hands.calls.some((c) => c.includes("微信")) && (await rights.locator("#act-log").innerText()).includes("没做成：打开「微信」"), "an app you didn't list isn't opened; she asks you instead");
    await rights.locator("#act-own").selectOption("play");
    await sleep(300);
    check(readConfig().life?.actions?.ownMusic === "play" && (await rights.locator("#act-own-note").innerText()).includes("每天最多 2 次"), "how she may play music on her own is saved and says what it means");
    await rights.locator("#act-own").selectOption("ask");
    await rights.evaluate(() => document.getElementById("act-music").click());
    await sleep(300);
    check(readConfig().life?.actions?.music === false && (await rights.locator("#act-own").isHidden()), "music can be switched off, and its details fold away");
    await rights.evaluate(() => document.getElementById("act-music").click());
    await sleep(300);
    check(readConfig().life?.actions?.music === true, "and back on");

    // level 3: she asks beside her, you allow, she uses the (fake) mouse and keyboard; the stop hotkey takes it all back
    check(!sys0.includes("动手=要做的事"), "level 3 is off by default: her rules don't offer it");
    await rights.evaluate(() => document.getElementById("act-computer").click());
    await sleep(300);
    check(readConfig().life?.actions?.computer === true, "level 3 can be switched on, and it is saved");
    await rights.waitForFunction(() => document.getElementById("act-computer-state")?.textContent?.includes("可以用"), null, { timeout: 5000 }).catch(() => undefined);
    check((await rights.locator("#act-computer-state").innerText()).includes("可以用") && !(await rights.locator("#act-computer-model").isHidden()), "the rights page says it can be used, with its model, steps and cap");
    check((await rights.locator("#act-hotkey-note").innerText()).includes("⌃⌥⎋"), "the rights page shows the stop hotkey");
    await rights.evaluate(() =>
        window.companion.life.testComputer({
            // not a browser: telling a private window apart needs 「她能看到的」, which is off here
            front: { bundle: "com.apple.Notes", app: "备忘录", role: "AXTextArea", subrole: "" },
            act: [
                { content: [{ type: "text", text: "先看看。" }, { type: "tool_use", id: "toolu_1", name: "screenshot", input: {}, toolset_name: "computer" }], stop_reason: "tool_use", usage: { input_tokens: 3000, output_tokens: 50 } },
                {
                    content: [
                        { type: "tool_use", id: "toolu_2", name: "left_click", input: { coordinate: [640, 400] }, toolset_name: "computer" },
                        { type: "tool_use", id: "toolu_3", name: "type", input: { text: "买牛奶" }, toolset_name: "computer" },
                        { type: "tool_use", id: "toolu_4", name: "key", input: { text: "Return" }, toolset_name: "computer" }
                    ],
                    stop_reason: "tool_use",
                    usage: { input_tokens: 4000, output_tokens: 80 }
                },
                { content: [{ type: "text", text: "记好了，在备忘录最上面。" }], stop_reason: "end_turn", usage: { input_tokens: 4500, output_tokens: 20 } }
            ]
        })
    );
    const pcBefore = (await mainHooks("return h.chat.requests()")).length;
    await mainHooks(`h.chat.script(["〔微笑·想动手=在备忘录里记一下买牛奶〕要我帮你记上吗？"])`);
    await history.locator("#text").fill("明天要买牛奶");
    await history.locator("#text").press("Enter");
    check((await askedSince(mainHooks, pcBefore)).at(-1).system[0].text.includes("「动手=要做的事」"), "switched on, her rules tell her about 动手 and 想动手");
    let consentCard = null;
    for (let i = 0; i < 100 && !consentCard; i++) {
        consentCard = run.app.windows().find((p) => p.url().includes("consent.html")) ?? null;
        if (!consentCard) await sleep(100);
    }
    check(!!consentCard, "her 想动手 brings up the small card beside her");
    if (consentCard) {
        run.watch(consentCard, "consent");
        await consentCard.waitForSelector("#ask:not([hidden])", { timeout: 5000 });
        check((await consentCard.locator("#ask-task").innerText()).includes("在备忘录里记一下买牛奶") && (await consentCard.locator("#ask-left").innerText()).includes("秒后当作不要"), "the card says what she wants to do, and that no answer is no");
        const cardBox = await run.app.evaluate(({ BrowserWindow }) => {
            const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes("consent.html"));
            return w ? { ...w.getBounds(), top: w.isAlwaysOnTop(), focused: w.isFocused() } : null;
        });
        check(!!cardBox && cardBox.top && cardBox.height < 200 && !cardBox.focused, `the card floats on top, fits its content and doesn't take the keyboard (${JSON.stringify(cardBox)})`);
        if (shots) await consentCard.screenshot({ path: join(shots, "consent-ask.png") });
        let pc = await rights.evaluate(() => window.companion.life.testComputer());
        check(pc.calls.length === 0, "nothing is touched before you answer");
        await consentCard.locator("#yes").click();
        for (let i = 0; i < 100 && (pc.calls.length < 3 || pc.running); i++) {
            await sleep(100);
            pc = await rights.evaluate(() => window.companion.life.testComputer());
        }
        check(
            JSON.stringify(pc.calls) === JSON.stringify([{ op: "click", x: 720, y: 450, button: "left", count: 1 }, { op: "type", text: "买牛奶" }, { op: "key", combo: "Return", repeat: 1 }]) && pc.shots === 1,
            `after 允许 she looks, clicks where Claude pointed (scaled to points) and types (${JSON.stringify(pc.calls)})`
        );
        for (let i = 0; i < 30 && pc.consent; i++) {
            await sleep(100);
            pc = await rights.evaluate(() => window.companion.life.testComputer());
        }
        check(!pc.consent && !(await run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((x) => x.webContents.getURL().includes("consent.html") && x.isVisible()))), "the card goes away when she is done");
        await rights.waitForFunction(() => document.getElementById("act-log")?.textContent?.includes("鼠标键盘"), null, { timeout: 5000 }).catch(() => undefined);
        check((await rights.locator("#act-log").innerText()).includes("用鼠标键盘做「在备忘录里记一下买牛奶」"), "the rights page lists the task with what she did today");
        const pcNext = (await mainHooks("return h.chat.requests()")).length;
        await history.locator("#text").fill("好了吗");
        await history.locator("#text").press("Enter");
        const pcUser = (await askedSince(mainHooks, pcNext)).at(-1).messages.at(-1).content;
        check(pcUser.includes("记好了，在备忘录最上面"), `the next message tells her what came of it (${pcUser.slice(0, 300).replace(/\n/g, " / ")})`);
    }
    // 借电脑: something she wants for herself, asked on the same card and said to be hers; 不要 is no
    if (consentCard) {
        const ownBefore = (await mainHooks("return h.chat.requests()")).length;
        await mainHooks(`h.chat.script(["〔期待·借电脑=去 B 站看看最近有没有人画我〕……能借我一下电脑吗？"])`);
        await history.locator("#text").fill("在干嘛");
        await history.locator("#text").press("Enter");
        await askedSince(mainHooks, ownBefore);
        await consentCard.waitForSelector("#ask:not([hidden])", { timeout: 5000 }).catch(() => undefined);
        const ownTitle = await consentCard.locator("#ask-title").innerText().catch(() => "");
        const ownTask = await consentCard.locator("#ask-task").innerText().catch(() => "");
        check(ownTitle.includes("做她自己的事") && ownTask.includes("有没有人画我"), `her own wish is asked on the same card, as hers (${ownTitle} · ${ownTask})`);
        await consentCard.locator("#no").click();
        await rights.waitForFunction(() => document.getElementById("act-log")?.textContent?.includes("借电脑"), null, { timeout: 5000 }).catch(() => undefined);
        const pcOwn = await rights.evaluate(() => window.companion.life.testComputer());
        check(
            pcOwn.calls.length === 3 && !pcOwn.consent && (await rights.locator("#act-log").innerText()).includes("借电脑做「去 B 站看看最近有没有人画我」"),
            "不要 is no: nothing is touched, and it is written down as borrowing"
        );
        check(await rights.locator("#act-computer-own").isChecked(), "borrowing it for herself is on by default, with its switch on the rights page");
    }
    // the stop hotkey: no more mouse, and levels 2 and 3 are switched off
    await rights.evaluate(() => window.companion.life.testComputer({ hotkey: true }));
    await sleep(300);
    const afterStop = readConfig().life?.actions ?? {};
    check(afterStop.computer === false && afterStop.webMedia === false && afterStop.closeTabs === false, "the stop hotkey switches off web videos, closing tabs and the mouse and keyboard");
    await rights.evaluate(() => window.companion.life.setSettings({ actions: { webMedia: true, closeTabs: true } }));
    if (shots) {
        for (const theme of ["light", "dark"]) {
            await rights.emulateMedia({ colorScheme: theme });
            await rights.locator("#act-music").scrollIntoViewIfNeeded().catch(() => undefined);
            await sleep(300);
            await rights.screenshot({ path: join(shots, `rights-actions${theme === "dark" ? "-dark" : ""}.png`) });
        }
        await rights.emulateMedia({ colorScheme: null });
    }

    // the dimmer and the snooze bar
    await mainHooks("h.life.dim(0.3)");
    let snooze = null;
    for (let i = 0; i < 50 && !snooze; i++) {
        for (const p of run.app.windows()) if (p.url().includes("#snooze")) snooze = p;
        if (!snooze) await sleep(100);
    }
    check(!!snooze, "dimming the screen brings up the snooze bar");
    if (snooze) {
        run.watch(snooze, "snooze");
        await snooze.waitForFunction(() => document.getElementById("snooze-later")?.textContent?.includes("15 分钟"), null, { timeout: 5000 });
        check((await snooze.locator("#snooze-text").innerText()).includes("23:45"), "the snooze bar says tonight's bedtime");
        const dimmers = await run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => Math.abs(w.getOpacity() - 0.3) < 0.01 && w.isVisible()).length);
        check(dimmers >= 1, `a dark, click-through layer covers the screen (${dimmers})`);
        if (shots) {
            for (const theme of ["light", "dark"]) {
                await snooze.emulateMedia({ colorScheme: theme });
                await sleep(300);
                await snooze.screenshot({ path: join(shots, `rights-snooze${theme === "dark" ? "-dark" : ""}.png`) });
            }
        }
        await snooze.locator("#snooze-skip").click();
        await rights.waitForFunction(() => document.getElementById("skip-tonight")?.checked === true, null, { timeout: 5000 });
        check(true, "「今晚别管我」 on the snooze bar is on for tonight");
    }
    await mainHooks("h.life.dim(0)");
    await sleep(400);
    check(!run.app.windows().some((p) => p.url().includes("#snooze")), "the snooze bar goes away with the dimming");

    // ---------- her outings on the web, the link card, her avatar and signature ----------
    console.log("her outings and her avatar");
    const found = {
        notes: {
            items: [
                { title: "一把 1714 年的斯特拉迪瓦里要拍卖", url: "https://example.com/strad", source: "Example News", summary: "拍卖行说这把琴保存完好。", why: "她拉琴" },
                { title: "made up", url: "https://made-up.example.net/x", source: "?", summary: "这条的网址搜索里没出现过。", why: "" },
                { title: "下周有流星雨", url: "https://example.org/meteor", source: "Sky", summary: "峰值在周四凌晨。", why: "她喜欢夜晚" }
            ]
        },
        sources: [
            { url: "https://example.com/strad", title: "Strad" },
            { url: "https://example.org/meteor", title: "Meteor" }
        ]
    };
    const thoughts = { thoughts: ["琴还在，拉过它的人都不在了。", "凌晨的事，我替你看着。"], share: 1, opener: "有人要拍卖一把三百年前的琴。" };
    check(await rights.evaluate((script) => window.companion.life.testOuting(script), { browse: [found], json: [thoughts] }), "the fake model can be told what she finds");
    check((await rights.locator("#out-per-day").inputValue()) === "1" && (await rights.locator("#out-when").inputValue()) === "away", "outings default to once a day, while you are away");
    check((await rights.locator("#for-you").inputValue()) === "", "she looks out for nothing of yours unless you write it");
    await rights.locator("#go-out").click();
    await rights.waitForFunction(() => document.getElementById("out-state")?.textContent?.includes("刚回来"), null, { timeout: 15_000 });
    const outState = await rights.locator("#out-state").innerText();
    check(outState.includes("记下了 2 件事") && outState.includes("想告诉你：一把 1714 年的斯特拉迪瓦里要拍卖"), `the outing kept 2 notes (the made-up link dropped) and one thing to tell you (${outState.replace(/\n/g, " ")})`);
    const seenDir = join(userData, "弗洛洛的记忆", "她看到的");
    const seenFiles = existsSync(seenDir) ? readdirSync(seenDir) : [];
    const seenText = seenFiles.length ? readFileSync(join(seenDir, seenFiles[0]), "utf8") : "";
    check(seenText.includes("### 一把 1714 年的斯特拉迪瓦里要拍卖") && seenText.includes("- 我的感想：琴还在") && !seenText.includes("made-up"), "her notes are in 她看到的/ with her thoughts, only real links");
    check(existsSync(join(userData, "弗洛洛的记忆", "我的爱好.md")), "我的爱好.md is in her memory folder");

    await mainHooks(`h.chat.script(["〔思考·分享〕……有人在拍卖一把三百年前的琴。〔平静〕你说，它记得拉过它的人吗？"])`);
    const reqBeforeShare = (await mainHooks("return h.chat.requests()")).length;
    await history.locator("#text").fill("今天出去看到什么了？");
    await history.locator("#text").press("Enter");
    await history.waitForSelector(".link-card", { timeout: 10_000 });
    const card = await history.locator(".link-card").last().innerText();
    check(card.includes("一把 1714 年的斯特拉迪瓦里要拍卖") && card.includes("Example News") && card.includes("example.com"), `her words get a link card (${card.replace(/\n/g, " ")})`);
    const shareReq = (await askedSince(mainHooks, reqBeforeShare))[0];
    check(shareReq?.system[1].text.includes("<seen_online>") && shareReq.system[1].text.includes("琴还在"), "her memory holds what she saw this week");
    // the log line is written when her reply ends
    const chatLogDir = join(userData, "弗洛洛的记忆", "聊天记录");
    const loggedLink = () =>
        readdirSync(chatLogDir)
            .flatMap((f) => readFileSync(join(chatLogDir, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)))
            .some((e) => e.role === "assistant" && e.links?.[0]?.url === "https://example.com/strad");
    for (let i = 0; i < 100 && !loggedLink(); i++) await sleep(100);
    check(loggedLink(), "the chat log keeps the link with her words");
    check(readFileSync(join(seenDir, seenFiles[0]), "utf8").includes("想告诉对方：是，已经说了"), "her notes say she told you");

    // her avatar: she looks at pictures (drawn ones in tests) and picks
    writeFileSync(join(userData, "弗洛洛的记忆", "我的签名.txt"), "今日休止。\n", "utf8");
    await rights.evaluate((script) => window.companion.life.testOuting(script), { json: [{ choice: 2, reason: "这张……还算像我。", center_x: 0.5, center_y: 0.4, zoom: 1.4 }] });
    await rights.locator("#new-avatar").click();
    await rights.waitForSelector("#me-avatar img", { timeout: 15_000 });
    check((await rights.locator("#me-about").innerText()).includes("这张……还算像我。"), "the rights page shows her new avatar and why she picked it");
    const avatarFiles = readdirSync(join(userData, "弗洛洛的记忆", "头像"));
    check(avatarFiles.some((f) => f.endsWith(".png")) && avatarFiles.includes("记录.json"), `her avatar is kept in 头像/ (${avatarFiles.join(", ")})`);
    await history.waitForSelector("header .avatar img", { timeout: 5000 });
    check((await history.locator("#signature").innerText()) === "今日休止。", "the chat history shows her avatar and her signature");
    await rights.locator("label:has(#avatar-free)").click();
    await sleep(300);
    check(readConfig().life?.avatarLocked === true && (await rights.locator("#new-avatar").isDisabled()), "locking her avatar is saved, and the button is off");
    await rights.locator("label:has(#avatar-free)").click();
    await sleep(200);

    // she may look herself up: her hobbies have a section about her, and in the chat she goes and looks
    check(readFileSync(join(userData, "弗洛洛的记忆", "我的爱好.md"), "utf8").includes("## 我自己"), "her hobbies have a section about herself, not a ban");
    check(await rights.locator("#lookups-on").isChecked(), "looking things up from the chat is on by default");
    const aboutHer = {
        notes: { items: [{ title: "玩家热议弗洛洛的强度", url: "https://example.com/tier", source: "Example 论坛", summary: "有玩家说她排不进第一梯队。", why: "她自己" }] },
        sources: [{ url: "https://example.com/tier", title: "Tier" }]
    };
    await rights.evaluate((script) => window.companion.life.testOuting(script), {
        browse: [aboutHer],
        json: [{ thoughts: ["他们懂什么。"], share: 1, opener: "", self_view: "# 别人眼里的我\n\n- 有人说我排不进第一梯队。可笑。" }]
    });
    await mainHooks(`h.chat.script(["〔思考·去查=玩家怎么评价我的强度〕……我去看看。", "〔不悦·分享〕网上有人说我排不进第一梯队。〔平静〕……他们懂什么。"])`);
    const cardsBefore = await history.locator(".link-card").count();
    await history.locator("#text").fill("网上都说你强度一般");
    await history.locator("#text").press("Enter");
    await history.waitForFunction(() => document.getElementById("log")?.innerText.includes("我去看看"), null, { timeout: 10_000 });
    check(!(await history.locator("#log").innerText()).includes("去查="), "her look-up tag never shows in the chat");
    await history.waitForFunction((n) => document.querySelectorAll(".link-card").length > n, cardsBefore, { timeout: 30_000 }).catch(() => undefined);
    const lookCard = await history.locator(".link-card").last().innerText();
    // the card comes with her first sentence; the rest follows a moment later
    await history.waitForFunction(() => document.getElementById("log")?.innerText.includes("他们懂什么"), null, { timeout: 15_000 }).catch(() => undefined);
    const lookLog = await history.locator("#log").innerText();
    check(lookCard.includes("玩家热议弗洛洛的强度") && lookLog.includes("他们懂什么"), `she comes back from looking it up and tells you, with the link (${lookCard.replace(/\n/g, " ")} | ${lookLog.slice(-80).replace(/\n/g, " ")})`);
    const selfView = join(userData, "弗洛洛的记忆", "别人眼里的我.md");
    check(existsSync(selfView) && readFileSync(selfView, "utf8").includes("可笑。"), "what she makes of how others see her is kept in 别人眼里的我.md");
    await rights.waitForFunction(() => document.getElementById("lookup-note")?.textContent?.includes("今天查了 1 次"), null, { timeout: 5000 }).catch(() => undefined);
    check((await rights.locator("#lookup-note").innerText()).includes("今天查了 1 次"), "the rights page counts today's look-ups");

    if (shots) {
        await history.locator(".link-card").last().scrollIntoViewIfNeeded();
        for (const theme of ["light", "dark"]) {
            await history.emulateMedia({ colorScheme: theme });
            await sleep(300);
            await history.screenshot({ path: join(shots, `chat-share${theme === "dark" ? "-dark" : ""}.png`) });
        }
        await history.emulateMedia({ colorScheme: null });
    }

    // ---------- 「她能看到的」: the app you use, Spotify, the browser's tab (a fake Mac) ----------
    console.log("what she can see");
    const eyesPromise = run.app.waitForEvent("window");
    await rights.locator("#open-eyes").click();
    const eyes = await eyesPromise;
    run.watch(eyes, "eyes");
    await eyes.waitForSelector("#eyes:not([hidden])", { timeout: 10_000 });
    check((await eyes.locator("#eyes-state").innerText()) === "她现在什么都看不到", "every layer is off at first");
    const fakeMac = {
        front: { name: "CapCut", bundleId: "com.lemon.lvoverseas", pid: 1 },
        running: ["com.spotify.client", "com.google.Chrome"],
        spotify: { ok: true, value: { title: "Lacrimosa", artist: "Mozart", album: "Requiem", durationSec: 190, positionSec: 25, playing: true, id: "spotify:track:1" } },
        tabs: { "com.google.Chrome": { ok: true, value: { title: "(2) 【4K】小提琴独奏_哔哩哔哩_bilibili", url: "https://www.bilibili.com/video/BV1abc/?spm_id_from=1", private: "no" } } }
    };
    await eyes.evaluate((st) => window.companion.sense.testSet(st), fakeMac);
    await eyes.locator('label:has(#layer-app)').click();
    await eyes.waitForSelector("#eye-intro:not([hidden])", { timeout: 5000 });
    check((await eyes.locator("#eye-intro-text").innerText()).includes("只有她开口时"), "turning a layer on the first time says what she will know and what goes to Claude");
    await eyes.locator("#eye-intro-yes").click();
    for (const layer of ["spotify", "browser"]) {
        await eyes.locator(`label:has(#layer-${layer})`).click();
        await eyes.waitForSelector("#eye-intro:not([hidden])", { timeout: 5000 });
        await eyes.locator("#eye-intro-yes").click();
        await sleep(200);
    }
    const senseConfig = readConfig().life?.sense;
    check(senseConfig?.app === true && senseConfig?.spotify === true && senseConfig?.browser === true && senseConfig?.nowPlaying === false && senseConfig?.introduced?.length === 3, "the three layers are on and saved");
    await eyes.evaluate((st) => window.companion.sense.testSet(st), fakeMac);
    await eyes.evaluate((st) => window.companion.sense.testSet(st), fakeMac); // the lyrics have arrived by now
    await eyes.waitForFunction(() => document.getElementById("val-browser")?.textContent?.includes("小提琴独奏"), null, { timeout: 5000 });
    const values = await eyes.evaluate(() => ["app", "spotify", "browser", "lyric"].map((k) => document.getElementById(`val-${k}`)?.textContent ?? ""));
    check(values[0].includes("CapCut") && values[1].includes("Lacrimosa") && values[2].includes("bilibili.com") && values[3].includes("Lacrimosa 第"), `the panel shows what she sees right now (${values.join(" | ")})`);
    check((await eyes.locator("#eyes-state").innerText()).includes("开着"), "the panel says her eyes are open");

    await mainHooks(`h.chat.script(["〔微笑〕……这首我也喜欢。"])`);
    let reqBefore = (await mainHooks("return h.chat.requests()")).length;
    await history.locator("#text").fill("你听这首");
    await history.locator("#text").press("Enter");
    let seeReq = (await askedSince(mainHooks, reqBefore)).at(-1);
    let seeUser = seeReq.messages.at(-1).content;
    check(
        seeUser.includes("<sense>") && seeUser.includes("正在用：CapCut") && seeUser.includes("Spotify：在放《Lacrimosa》") && seeUser.includes("https://www.bilibili.com/video/BV1abc") && !seeUser.includes("spm_id_from"),
        `the message to Claude carries what she sees, cleaned (${seeUser.slice(0, 300).replace(/\n/g, " / ")})`
    );
    check(seeReq.system[0].text.includes("# 对方允许你看到的"), "her rules say what you allow her to see");
    await eyes.waitForSelector("#sent-list .sent-item", { timeout: 5000 });
    check((await eyes.locator("#sent-list .sent-item").first().innerText()).includes("CapCut"), "the panel lists what went to Claude today");

    // the never list: an app she doesn't look at
    await eyes.locator("#never-apps").fill("1Password\nCapCut");
    await eyes.locator("#never-apps").dispatchEvent("change");
    await sleep(300);
    const hidden = await eyes.evaluate((st) => window.companion.sense.testSet(st), fakeMac);
    check(hidden?.layers.app.state === "hidden" && readConfig().life?.sense?.neverApps?.includes("CapCut"), "an app put on the never list is not seen");

    // pausing: she knows she can't see
    await eyes.locator("#eyes-pause").click();
    await eyes.waitForFunction(() => document.getElementById("eyes-state")?.textContent?.includes("暂停到"), null, { timeout: 5000 });
    await mainHooks(`h.chat.script(["〔平静〕嗯。"])`);
    reqBefore = (await mainHooks("return h.chat.requests()")).length;
    await history.locator("#text").fill("现在呢");
    await history.locator("#text").press("Enter");
    seeReq = (await askedSince(mainHooks, reqBefore)).at(-1);
    seeUser = seeReq.messages.at(-1).content;
    check(seeUser.includes("暂时关掉了你的「眼睛」") && !seeUser.includes("Lacrimosa》，"), "paused: the message says she can't see, and nothing else");
    await eyes.locator("#eyes-pause").click();
    await eyes.waitForFunction(() => !document.getElementById("eyes-state")?.textContent?.includes("暂停到"), null, { timeout: 5000 });
    await eyes.locator("#never-apps").fill("1Password");
    await eyes.locator("#never-apps").dispatchEvent("change");
    await sleep(300);
    await eyes.evaluate((st) => window.companion.sense.testSet(st), fakeMac);

    // ---------- 第④步: the video's sound, 「让她看一眼」, 陪你看 (a fake Mac: no real recording or screenshot) ----------
    console.log("what she can hear and look at");
    for (const layer of ["hear", "look"]) {
        await eyes.locator(`label:has(#layer-${layer})`).click();
        await eyes.waitForSelector("#eye-intro:not([hidden])", { timeout: 5000 });
        const intro = await eyes.locator("#eye-intro-text").innerText();
        check(layer === "hear" ? intro.includes("不碰麦克风") : intro.includes("不存盘"), `turning on「${layer}」says first what it does (${intro.slice(0, 40)}…)`);
        await eyes.locator("#eye-intro-yes").click();
        await sleep(200);
    }
    check(readConfig().life?.sense?.hear === true && readConfig().life?.sense?.look === true, "listening and looking are on and saved");
    await eyes.evaluate((st) => window.companion.sense.testSet(st), fakeMac);
    await eyes.evaluate(() => window.companion.sense.testHear("这一段的转场是不是太快了"));
    await eyes.waitForFunction(() => document.getElementById("val-hear")?.textContent?.includes("转场"), null, { timeout: 5000 });
    const hearValue = await eyes.locator("#val-hear").innerText();
    check(hearValue.includes("在听") && hearValue.includes("CapCut") && hearValue.includes("Chrome"), `the panel says what she is listening to (${hearValue})`);
    check((await eyes.locator("#val-look").innerText()).includes("CapCut 的窗口"), "the panel says which window she would look at");
    check(!(await eyes.locator("#look-box").isHidden()) && (await eyes.locator("#look-hotkey").inputValue()).includes("L"), "the look box shows, with its hotkey");

    await mainHooks(`h.chat.script(["〔轻笑〕……是有点急。"])`);
    reqBefore = (await mainHooks("return h.chat.requests()")).length;
    await history.locator("#text").fill("你听到了吗");
    await history.locator("#text").press("Enter");
    seeReq = (await askedSince(mainHooks, reqBefore)).at(-1);
    seeUser = seeReq.messages.at(-1).content;
    check(seeUser.includes("视频的声音里最近两分钟在说") && seeUser.includes("转场是不是太快了"), `the message to Claude carries what the video said (${seeUser.slice(0, 260).replace(/\n/g, " / ")})`);
    check(seeReq.messages.every((m) => !m.image), "no picture goes with an ordinary message");
    await sleep(800);

    // 让她看一眼: the button (same as the hotkey and the menus)
    await mainHooks(`h.chat.script(["〔思考〕……这个转场，确实急了一点。"])`);
    reqBefore = (await mainHooks("return h.chat.requests()")).length;
    await eyes.locator("#look-now").click();
    const lookReq = (await askedSince(mainHooks, reqBefore)).at(-1);
    const lookMsg = lookReq.messages.at(-1);
    check(
        lookMsg.image?.mediaType === "image/jpeg" && lookMsg.image.data.length > 200 && lookMsg.content.includes("让她看一眼") && lookMsg.content.includes("CapCut 的窗口"),
        `「让她看一眼」sends one picture of the window in front (${String(lookMsg.content).slice(-120).replace(/\n/g, " / ")})`
    );
    check(lookReq.messages.filter((m) => m.image).length === 1, "only that one message carries a picture");
    await eyes.waitForFunction(() => document.getElementById("vision-spent")?.textContent?.includes("看了 1 次"), null, { timeout: 5000 });
    check(true, "the panel counts the look");
    await sleep(800);

    // 「你看这个」 in the input: the picture goes with that message, and is gone from the next one
    await mainHooks(`h.chat.script(["〔微笑〕嗯，看到了。", "〔平静〕嗯。"])`);
    reqBefore = (await mainHooks("return h.chat.requests()")).length;
    await history.locator("#text").fill("你看这个");
    await history.locator("#text").press("Enter");
    const thisReq = (await askedSince(mainHooks, reqBefore)).at(-1);
    const thisMsg = thisReq.messages.at(-1);
    check(thisMsg.image?.mediaType === "image/jpeg" && thisMsg.content.includes("附上了 TA 屏幕上CapCut 的窗口的截图") && thisReq.messages.filter((m) => m.image).length === 1, "saying「你看这个」sends a picture with that message, and only with it");
    await sleep(800);
    reqBefore = (await mainHooks("return h.chat.requests()")).length;
    await history.locator("#text").fill("好了");
    await history.locator("#text").press("Enter");
    const afterReq = (await askedSince(mainHooks, reqBefore)).at(-1);
    check(afterReq.messages.every((m) => !m.image) && afterReq.messages.some((m) => String(m.content).includes("你看这个")), "the picture is dropped after one answer (the words stay)");
    const logLines = readdirSync(logDir).map((f) => readFileSync(join(logDir, f), "utf8")).join("\n");
    check(logLines.includes("让她看了一眼：CapCut 的窗口（截图没有保存）") && logLines.includes("给她看了一眼：CapCut 的窗口（截图没有保存）") && !logLines.includes("base64") && !/"data":"\/9j/.test(logLines), "the chat log notes the looks, without the pictures");
    await sleep(800);

    // a meeting site in front: no picture
    const meetingMac = { ...fakeMac, front: { name: "Google Chrome", bundleId: "com.google.Chrome", pid: 2 }, tabs: { "com.google.Chrome": { ok: true, value: { title: "Meet - abc", url: "https://meet.google.com/abc-defg-hij", private: "no" } } } };
    await eyes.evaluate((st) => window.companion.sense.testSet(st), meetingMac);
    reqBefore = (await mainHooks("return h.chat.requests()")).length;
    const noLook = await eyes.evaluate(() => window.companion.sense.look());
    await sleep(300);
    const afterMeeting = await mainHooks("return h.chat.requests()");
    check(noLook === null && withoutFolds(afterMeeting.slice(reqBefore)).length === 0, "she doesn't look during a meeting");
    if (afterMeeting.length > reqBefore) console.log(extraRequests(afterMeeting, reqBefore));
    const meetingStatus = await eyes.evaluate((st) => window.companion.sense.testSet(st), meetingMac);
    check(meetingStatus?.layers.hear.state === "hidden", `she stops listening during a meeting (${meetingStatus?.layers.hear.note ?? meetingStatus?.layers.hear.state})`);

    // private windows: one in front is never looked at; one open anywhere stops the browser's sound
    const privateFront = { ...fakeMac, front: { name: "Google Chrome", bundleId: "com.google.Chrome", pid: 2 }, tabs: { "com.google.Chrome": { ok: true, value: { title: "私人", url: "https://example.com/", private: "yes", anyPrivate: "yes" } } } };
    await eyes.evaluate((st) => window.companion.sense.testSet(st), privateFront);
    reqBefore = (await mainHooks("return h.chat.requests()")).length;
    const noPrivateLook = await eyes.evaluate(() => window.companion.sense.look());
    await sleep(300);
    // she didn't look: no picture went out (other requests may come and go meanwhile; they are printed if it fails)
    const afterPrivate = await mainHooks("return h.chat.requests()");
    const privatePicture = afterPrivate.slice(reqBefore).some((r) => r.messages.some((m) => m.image));
    check(noPrivateLook === null && !privatePicture, "she doesn't look at a private window");
    if (afterPrivate.length > reqBefore) console.log(extraRequests(afterPrivate, reqBefore));
    const privateBehind = { ...fakeMac, tabs: { "com.google.Chrome": { ok: true, value: { ...fakeMac.tabs["com.google.Chrome"].value, anyPrivate: "yes" } } } };
    const behindStatus = await eyes.evaluate((st) => window.companion.sense.testSet(st), privateBehind);
    check(
        !String(behindStatus?.layers.hear.value ?? "").includes("Chrome") && String(behindStatus?.layers.hear.note ?? "").includes("无痕窗口"),
        `a private window open behind: Chrome's sound is not heard (${behindStatus?.layers.hear.value ?? ""} / ${behindStatus?.layers.hear.note ?? ""})`
    );
    await eyes.evaluate((st) => window.companion.sense.testSet(st), fakeMac);

    // 陪你看: the eye above her head, a look that may stay silent
    await eyes.locator("label:has(#sense-watch)").click();
    await eyes.waitForFunction(() => document.getElementById("val-watch")?.textContent?.includes("开着"), null, { timeout: 5000 });
    const eyeWindow = () => run.app.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && x.getTitle() === "她在看");
        return w ? { visible: w.isVisible(), size: w.getSize() } : null;
    });
    let mark = null;
    for (let i = 0; i < 30 && !mark?.visible; i++) {
        mark = await eyeWindow();
        await sleep(100);
    }
    check(mark?.visible === true && mark.size[0] <= 40, `陪你看 shows a small eye above her head (${JSON.stringify(mark)})`);
    // pictures and what is heard go to a cheap model, which writes notes; she reads the notes, never the pictures
    const NOTE_MODEL = "claude-haiku-5-5";
    // Her memory is folded in first (as for the video file below): the looks above made her history long enough to be
    // cut, so each reply that ends starts a fold of its own, and a fold that comes after the note's answer is scripted
    // takes it (the fake model has one queue of JSON answers), leaving the note none.
    await eyes.evaluate((script) => window.companion.life.testOuting(script), {
        json: [{ profile: "", relationship: "", thoughts: "", hobbies: "", diaries: [], signature: "", avatar_wish: "", mood: "", outing_wish: "" }]
    });
    // (twice: the first may only wait for a fold already under way, which had nothing scripted)
    await history.evaluate(async () => {
        await window.companion.chat.consolidate();
        await window.companion.chat.consolidate();
    });
    await eyes.evaluate((script) => window.companion.life.testOuting(script), { json: [{ note: "CapCut 里在剪一段雨天的转场，两个镜头切得很快。", moment: "转场太急" }] });
    await mainHooks(`h.chat.script(["〔静默〕"])`);
    reqBefore = (await mainHooks("return h.chat.requests()")).length;
    await eyes.evaluate(() => window.companion.sense.testWatchNow());
    await eyes.evaluate(() => window.companion.sense.testHear("这里要不要慢一点"));
    await eyes.evaluate(() => window.companion.sense.testWatchNow({ close: true }));
    let watchReqs = await askedSince(mainHooks, reqBefore, { count: 2 });
    const noteReq = watchReqs.find((r) => r.model === NOTE_MODEL);
    const noteParts = noteReq?.messages?.[0]?.content ?? [];
    check(
        Array.isArray(noteParts) && noteParts.some((p) => p.type === "image") && JSON.stringify(noteParts).includes("这里要不要慢一点"),
        `陪你看: the pictures and the words go to ${NOTE_MODEL}, which writes the notes (${watchReqs.map((r) => r.model).join(", ")})`
    );
    const watchMsg = watchReqs.find((r) => r.model !== NOTE_MODEL)?.messages.at(-1);
    check(
        !!watchMsg && !watchMsg.image && watchMsg.content.includes("陪你看") && watchMsg.content.includes("两个镜头切得很快") && watchMsg.content.includes("〔静默〕"),
        `she reads the notes, not the pictures, and may stay quiet (${String(watchMsg?.content ?? "").slice(-160).replace(/\n/g, " / ")})`
    );
    if (!watchMsg) console.log(extraRequests(await mainHooks("return h.chat.requests()"), Math.max(0, reqBefore - 3)));
    const noted = await eyes
        .waitForFunction(() => document.getElementById("val-watch")?.textContent?.includes("记了 1 段笔记"), null, { timeout: 5000 })
        .then(() => true)
        .catch(() => false);
    check(noted, `the panel counts the note (${await eyes.locator("#val-watch").innerText().catch(() => "?")})`);
    const videoSpent = await eyes.evaluate(() => window.companion.sense.status().then((s) => s.video));
    check(videoSpent.spentUsd > 0 && (await eyes.locator("#video-spent").innerText()).includes("今天花了"), `the notes count toward the video cap ($${videoSpent.spentUsd.toFixed(4)} of $${videoSpent.capUsd})`);
    await sleep(800);
    // a cheaper model reads the notes first, as her; when she doesn't want to say anything, the chat model isn't called
    await mainHooks(`h.chat.decide([{ speak: false, why: "没什么好说的" }])`);
    await eyes.evaluate((script) => window.companion.life.testOuting(script), { json: [{ note: "又切回了第一个镜头。", moment: "" }] });
    const decBefore = (await mainHooks("return h.chat.decisions()")).length;
    reqBefore = (await mainHooks("return h.chat.requests()")).length;
    await eyes.evaluate(() => window.companion.sense.testHear("再来一遍"));
    await eyes.evaluate(() => window.companion.sense.testWatchNow({ close: true }));
    for (let i = 0; i < 100 && (await mainHooks("return h.chat.decisions()")).length <= decBefore; i++) await sleep(100);
    await sleep(600);
    const decision = (await mainHooks("return h.chat.decisions()")).at(-1);
    watchReqs = withoutFolds((await mainHooks("return h.chat.requests()")).slice(reqBefore));
    check(
        decision?.model === "claude-haiku-5-5" && JSON.stringify(decision.messages).includes("又切回了第一个镜头") && watchReqs.every((r) => r.model === NOTE_MODEL),
        `陪你看: Haiku reads the notes first, and its "no" costs no chat call (${decision?.model}, ${watchReqs.filter((r) => r.model !== NOTE_MODEL).length} chat calls)`
    );
    await eyes.locator("label:has(#sense-watch)").click();
    for (let i = 0; i < 40 && (mark = await eyeWindow()) !== null; i++) await sleep(100);
    check(mark === null && readConfig().life?.sense?.look === true, "turning 陪你看 off takes the eye away");
    await eyes.evaluate((st) => window.companion.sense.testSet(st), fakeMac);

    // a video file you give her: she watches it by herself in a hidden window, then tells you what she thought
    const clipB64 = await eyes.evaluate(async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 320;
        canvas.height = 180;
        const ctx = canvas.getContext("2d");
        const ac = new AudioContext();
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        const dest = ac.createMediaStreamDestination();
        osc.connect(gain).connect(dest);
        osc.start();
        const stream = new MediaStream([...canvas.captureStream(15).getVideoTracks(), ...dest.stream.getAudioTracks()]);
        const rec = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8,opus" });
        const chunks = [];
        rec.ondataavailable = (e) => chunks.push(e.data);
        const t0 = performance.now();
        // red, then blue; a tone that comes and goes, like someone talking
        const draw = setInterval(() => {
            const t = (performance.now() - t0) / 1000;
            ctx.fillStyle = t < 2.5 ? "#c33" : "#33c";
            ctx.fillRect(0, 0, 320, 180);
            ctx.fillStyle = "#fff";
            ctx.fillText(t.toFixed(1), 10, 20);
            gain.gain.value = Math.floor(t * 2) % 3 === 2 ? 0 : 0.4;
        }, 50);
        rec.start(250);
        await new Promise((r) => setTimeout(r, 5000));
        await new Promise((r) => {
            rec.onstop = r;
            rec.stop();
        });
        clearInterval(draw);
        osc.stop();
        await ac.close();
        const bytes = new Uint8Array(await new Blob(chunks, { type: "video/webm" }).arrayBuffer());
        let bin = "";
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(bin);
    });
    const clipPath = join(work, "雨天 短片.webm");
    writeFileSync(clipPath, Buffer.from(clipB64, "base64"));
    check(clipB64.length > 2000, `a short test video was recorded (${Math.round((clipB64.length * 3) / 4 / 1024)} KB)`);
    await eyes.evaluate((script) => window.companion.life.testOuting(script), { json: [{ note: "红色的画面换成蓝色，一直有断断续续的提示音。", moment: "变蓝的那一下" }] });
    await mainHooks(`h.chat.script(["〔思考〕……红的变成蓝的，就这样？你给我看这个干什么。"])`);
    reqBefore = (await mainHooks("return h.chat.requests()")).length;
    const notPmx = await eyes.evaluate((p) => window.companion.sense.watchFile(p), join(work, "a.pmx"));
    check(notPmx.ok === false, `only video files (${notPmx.why})`);
    const started = await eyes.evaluate((p) => window.companion.sense.watchFile(p), clipPath);
    check(started.ok === true, `she starts watching a video file you gave her (${JSON.stringify(started)})`);
    let fileView = null;
    for (let i = 0; i < 300; i++) {
        fileView = await eyes.evaluate(() => window.companion.sense.status().then((s) => s.file));
        if (fileView && !["starting", "watching", "writing"].includes(fileView.state)) break;
        await sleep(100);
    }
    check(fileView?.state === "done", `she watches it to the end (${JSON.stringify(fileView)})`);
    const fileReqs = await askedSince(mainHooks, reqBefore, { count: 2 });
    const fileNote = JSON.stringify(fileReqs.find((r) => r.model === NOTE_MODEL)?.messages ?? []);
    check(fileNote.includes('"type":"image"') && fileNote.includes("视频文件「雨天 短片.webm」"), "the hidden page's pictures reach the notes");
    check(fileNote.includes("这一段听到的话"), `and its sound is heard (${fileNote.includes("这一段没听到说话") ? "nothing heard" : "?"})`);
    const thought = fileReqs.find((r) => r.model !== NOTE_MODEL)?.messages.at(-1)?.content ?? "";
    check(thought.includes("你刚看完") && thought.includes("红色的画面换成蓝色") && thought.includes("这次一定要开口"), `then she tells you what she thought (${thought.slice(0, 120).replace(/\n/g, " / ")})`);
    await eyes.waitForFunction(() => document.getElementById("val-file")?.textContent?.includes("看完了「雨天 短片.webm」"), null, { timeout: 5000 });
    check(true, "the panel says she has watched it");
    const fileLog = readdirSync(logDir).map((f) => readFileSync(join(logDir, f), "utf8")).join("\n");
    check(fileLog.includes("你自己看完了") && !fileLog.includes('"data":"/9j/'), "her diary's log keeps what she noted, not the pictures");
    check(
        await run.app.evaluate(({ BrowserWindow }) => !BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.getTitle() === "她在看视频 · 弗洛洛")),
        "the hidden window is gone once she has watched it"
    );
    await sleep(800);

    // a picture you give her: dropped on her, she looks and says something; in the chat window it goes with what
    // you wrote, and shows in your bubble; a video put in the chat window is watched like one dropped on her
    const pngB64 = await history.evaluate(async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 1800;
        canvas.height = 1200;
        const ctx = canvas.getContext("2d");
        // a transparent strip: it must come out white, not black
        ctx.fillStyle = "#3a6";
        ctx.fillRect(0, 0, 1500, 1200);
        ctx.fillStyle = "#fff";
        ctx.font = "120px sans-serif";
        ctx.fillText("猫", 600, 600);
        const blob = await new Promise((r) => canvas.toBlob(r, "image/png"));
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let bin = "";
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(bin);
    });
    const dropFile = (page, target, name, b64, type) =>
        page.evaluate(
            ({ target, name, b64, type }) => {
                const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
                const dt = new DataTransfer();
                dt.items.add(new File([bytes], name, { type }));
                (target === "window" ? window : document).dispatchEvent(new DragEvent("drop", { dataTransfer: dt, cancelable: true, bubbles: true }));
            },
            { target, name, b64, type }
        );
    // her replies only: not the notes, and not folding the talk into memory (it can come in between when old messages
    // drop out of the history, e.g. after the reply to the picture on the pet is cut short by the next message)
    const chatTurns = async (after) => withoutFolds((await mainHooks("return h.chat.requests()")).slice(after)).filter((r) => r.model !== NOTE_MODEL);
    await mainHooks(`h.chat.script(["〔轻笑〕……这只猫，在发呆。", "〔思考〕窗外？嗯，要下雨了。"])`);
    reqBefore = (await mainHooks("return h.chat.requests()")).length;
    await dropFile(run.pet, "window", "发呆的猫.png", pngB64, "image/png");
    for (let i = 0; i < 100 && !(await chatTurns(reqBefore)).length; i++) await sleep(100);
    let picAsk = (await chatTurns(reqBefore))[0]?.messages.at(-1);
    check(
        picAsk?.image?.mediaType === "image/jpeg" && picAsk.content.includes("对方发来一张图片「发呆的猫.png」") && picAsk.content.includes("对方没说话，只把这张图给你看"),
        `a picture dropped on her goes to her, and she is asked for her reaction (${(picAsk?.content ?? "").slice(-60).replace(/\n/g, " / ")})`
    );
    // a JPEG's size and a pixel's brightness, from its bytes (the page decodes it)
    const picInfo = await history.evaluate(async (b64) => {
        const img = new Image();
        img.src = `data:image/jpeg;base64,${b64}`;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const ctx = c.getContext("2d");
        ctx.drawImage(img, 0, 0);
        const corner = ctx.getImageData(c.width - 5, 5, 1, 1).data;
        return { w: c.width, h: c.height, corner: Array.from(corner.slice(0, 3)) };
    }, picAsk?.image?.data ?? "");
    check(picInfo.w === 1280 && picInfo.h === 853, `it is shrunk to 1280 on its longest side first (${picInfo.w}×${picInfo.h})`);
    check(picInfo.corner.every((v) => v > 235), `its transparent part comes out white (${picInfo.corner.join(",")})`);
    await history.waitForFunction(() => [...document.querySelectorAll(".msg.user .pic-tag")].some((t) => t.textContent.includes("发呆的猫.png")), null, { timeout: 10_000 });
    check(true, "the chat window shows that a picture was given (its name: the picture isn't kept)");
    const lookedAfter = (await eyes.evaluate(() => window.companion.sense.status())).vision;
    check(lookedAfter.spentUsd > 0, `it counts toward the day's cap on pictures ($${lookedAfter.spentUsd.toFixed(4)} of $${lookedAfter.capUsd})`);
    await sleep(800);

    // in the chat window: dropped in, it waits above the input until you send it with what you wrote
    await dropFile(history, "document", "窗外.png", pngB64, "image/png");
    await history.waitForSelector("#attach:not([hidden])", { timeout: 5000 });
    await history.waitForFunction(() => (document.querySelector("#att-thumb img")?.naturalWidth ?? 0) > 0, null, { timeout: 5000 }).catch(() => null);
    check(
        (await history.locator("#att-name").innerText()) === "窗外.png" && (await history.evaluate(() => document.querySelector("#att-thumb img")?.naturalWidth ?? 0)) > 0,
        "a picture dropped in the chat window waits above the input, with a preview"
    );
    if (shots) await history.screenshot({ path: join(shots, "chat-attach.png") });
    reqBefore = (await mainHooks("return h.chat.requests()")).length;
    await history.locator("#text").fill("你看窗外");
    await history.locator("#text").press("Enter");
    for (let i = 0; i < 100 && !(await chatTurns(reqBefore)).length; i++) await sleep(100);
    picAsk = (await chatTurns(reqBefore))[0]?.messages.at(-1);
    check(!!picAsk?.image && picAsk.content.includes("对方发来一张图片「窗外.png」") && picAsk.content.trim().endsWith("你看窗外"), `sent, it goes to her with what you wrote (${String(picAsk?.content ?? "nothing sent").slice(-60).replace(/\n/g, " / ")})`);
    await history.waitForFunction(() => [...document.querySelectorAll(".msg.user .pic img")].some((i) => i.naturalWidth > 0), null, { timeout: 5000 }).catch(() => null);
    check(
        (await history.locator("#attach").isHidden()) && (await history.evaluate(() => [...document.querySelectorAll(".msg.user .pic img")].some((i) => i.naturalWidth > 0))),
        "and shows in your message, as itself"
    );
    await history.waitForFunction(() => document.getElementById("log")?.innerText.includes("要下雨了"), null, { timeout: 10_000 });
    if (shots) await history.screenshot({ path: join(shots, "chat-picture.png") });
    const picLog = readdirSync(logDir).map((f) => readFileSync(join(logDir, f), "utf8")).join("\n");
    check(/"text":"你看窗外","source":"pet","picture":"窗外.png"/.test(picLog) && /"text":"","source":"pet","picture":"发呆的猫.png"/.test(picLog), "the chat log keeps each picture's name with the message");
    check(!picLog.includes('"data":"/9j/') && !picLog.includes("iVBORw0KGgo"), "and never the picture");

    // ×: not sent after all
    await dropFile(history, "document", "算了.png", pngB64, "image/png");
    await history.waitForSelector("#attach:not([hidden])", { timeout: 5000 });
    await history.locator("#att-x").click();
    check(await history.locator("#attach").isHidden(), "× takes it away again");
    // something she can't look at
    const notPic = await history.evaluate((p) => window.companion.sense.give({ path: p }), join(work, "a.pmx"));
    check(notPic.ok === false && notPic.why.includes("图片和视频"), `a file that is neither is refused (${notPic.why})`);

    // a video put in the chat window: she watches it by herself; what you wrote with it comes once she has started.
    // Her memory is folded in first: the pictures above made her history long enough to be cut, and a fold that starts
    // on its own while she watches would take the answer scripted for her note.
    await eyes.evaluate((script) => window.companion.life.testOuting(script), {
        json: [{ profile: "", relationship: "", thoughts: "", hobbies: "", diaries: [], signature: "", avatar_wish: "", mood: "", outing_wish: "" }]
    });
    // (twice: the first may only wait for a fold already under way, which had nothing scripted)
    await history.evaluate(async () => {
        await window.companion.chat.consolidate();
        await window.companion.chat.consolidate();
    });
    await eyes.evaluate((script) => window.companion.life.testOuting(script), { json: [{ note: "还是红变蓝。", moment: "" }] });
    await mainHooks(`h.chat.script(["〔平静〕好，我看看。", "〔思考〕……又是红的变蓝的。"])`);
    // (a test can't hand the page a file with a path on disk: one without a path is turned away, with a reason)
    await dropFile(history, "document", "没存的视频.webm", clipB64.slice(0, 4000), "video/webm");
    await history.waitForFunction(() => document.getElementById("log")?.innerText.includes("这个视频要先存成文件"), null, { timeout: 5000 });
    check(await history.locator("#attach").isHidden(), "a video that isn't a file on the Mac is turned away, with a reason");
    reqBefore = (await mainHooks("return h.chat.requests()")).length;
    const fromChat = await history.evaluate((p) => window.companion.sense.give({ path: p, name: "雨天 短片.webm", text: "这个你也看看" }), clipPath);
    check(fromChat.ok === true && fromChat.kind === "video" && fromChat.minutes >= 1, `a video from the chat window: she starts watching it, and says about how long (${JSON.stringify(fromChat)})`);
    for (let i = 0; i < 100 && !(await chatTurns(reqBefore)).length; i++) await sleep(100);
    const withVideo = (await chatTurns(reqBefore))[0]?.messages.at(-1)?.content ?? "";
    check(
        withVideo.includes("这个你也看看") && withVideo.includes("你刚开始自己看对方给你的视频「雨天 短片.webm」"),
        `what you wrote comes after, and she knows she has just started on it (${withVideo.match(/<watching>[^]*?<\/watching>/)?.[0].replace(/\n/g, " / ") ?? "no <watching>"})`
    );
    fileView = null;
    for (let i = 0; i < 300; i++) {
        fileView = await eyes.evaluate(() => window.companion.sense.status().then((s) => s.file));
        if (fileView && !["starting", "watching", "writing"].includes(fileView.state)) break;
        await sleep(100);
    }
    check(fileView?.state === "done" && existsSync(clipPath), `she watches it to the end, and your file stays where it was (${fileView?.state}${fileView?.note ? `: ${fileView.note}` : ""})`);
    await sleep(1500);

    if (shots) {
        const eyesHeight = await eyes.evaluate(() => document.body.scrollHeight);
        await run.app.evaluate(({ BrowserWindow }, h) => {
            BrowserWindow.getAllWindows().find((w) => w.getTitle() === "她能看到的 · 弗洛洛")?.setContentSize(420, h);
        }, eyesHeight);
        await sleep(300);
        for (const theme of ["light", "dark"]) {
            await eyes.emulateMedia({ colorScheme: theme });
            await sleep(400);
            await eyes.screenshot({ path: join(shots, `eyes${theme === "dark" ? "-dark" : ""}.png`) });
        }
        await eyes.emulateMedia({ colorScheme: null });
    }
    for (const layer of ["app", "spotify", "browser", "hear", "look"]) await eyes.locator(`label:has(#layer-${layer})`).click();
    await sleep(300);
    check(!["app", "spotify", "browser", "hear", "look"].some((l) => readConfig().life?.sense?.[l]), "every layer can be turned off again");
    // the memory folds the checks above leave out are told apart by their instructions (they are the memory model's only calls)
    const memoryModel = readConfig().chat?.memoryModel;
    const byMemoryModel = (await mainHooks("return h.chat.requests()")).filter((r) => r.model === memoryModel);
    check(byMemoryModel.every(isFold), `memory folds are told apart from her other requests (${byMemoryModel.length} so far, by ${memoryModel})`);

    if (shots) {
        const fullHeight = await rights.evaluate(() => document.body.scrollHeight);
        await run.app.evaluate(({ BrowserWindow }, h) => {
            BrowserWindow.getAllWindows().find((w) => w.getTitle() === "她的权利 · 弗洛洛")?.setContentSize(420, h);
        }, fullHeight);
        await sleep(300);
        for (const theme of ["light", "dark"]) {
            await rights.emulateMedia({ colorScheme: theme });
            await sleep(400);
            await rights.screenshot({ path: join(shots, `rights${theme === "dark" ? "-dark" : ""}.png`) });
        }
        await rights.emulateMedia({ colorScheme: null });
    }
    await rights.locator("#reminder-list a", { hasText: "删除" }).click();
    await rights.waitForFunction(() => document.getElementById("reminder-list")?.innerText.includes("现在没有约定"), null, { timeout: 5000 });
    check(!readFileSync(remindersFile, "utf8").includes("交作业"), "a promise deleted on the rights page is gone from 提醒.json");

    check(run.errors.length === 0, `no renderer errors${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    await run.app.close();

    // ---------- her voice (fake engine: tones instead of her voice, no model download) ----------
    console.log("voice");
    writeConfig({});
    const speechWav = join(work, "speech.wav");
    makeSpeechWav(speechWav);
    run = await launch({ PHROLOVA_VOICE_FAKE: "1", PHROLOVA_FAKE_CHAT: "1", PHROLOVA_STT_FAKE_TEXT: "福罗罗，今天下雪了。" }, [
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
        `--use-file-for-fake-audio-capture=${speechWav}`
    ]);
    const voiceHooks = (fn, arg) => run.app.evaluate((_electron, [body, a]) => new Function("h", "a", body)(globalThis.__phrolovaMain, a), [fn, arg]);
    let vs = await voiceHooks("return h.voiceStatus()");
    for (let i = 0; i < 360 && vs?.state !== "ready" && vs?.state !== "error"; i++) {
        await sleep(500);
        vs = await voiceHooks("return h.voiceStatus()");
    }
    check(vs?.state === "ready", `the voice service starts (${vs?.state}${vs?.message ? ": " + vs.message : ""})`);
    check(vs?.settings?.device === "cpu" && vs?.settings?.bert === true, "default engine is CPU with BERT");
    const voiceLabels = JSON.stringify(await voiceHooks("return h.menuLabels()"));
    check(voiceLabels.includes("她的声音已就绪"), "the 声音 menu says her voice is ready");
    await run.pet.waitForFunction(() => window.__phrolova.voice.ready, null, { timeout: 10_000 });
    // her greeting from the (scripted) chat comes first; local lines wait until she has finished it
    await run.pet.waitForFunction(() => !window.__phrolova.chatUi.talking() && !window.__phrolova.voice.speaking, null, { timeout: 30_000 });

    const line = "你来了，我在这里等你很久了。";
    const heard = await run.pet.evaluate(async (text) => {
        const p = window.__phrolova;
        const bubbleEl = document.getElementById("bubble");
        p.speak(text);
        const seen = [];
        let mouthMax = 0;
        const t0 = performance.now();
        while (performance.now() - t0 < 8000) {
            await new Promise((r) => setTimeout(r, 40));
            seen.push(bubbleEl.classList.contains("show") ? bubbleEl.textContent : "");
            mouthMax = Math.max(mouthMax, ...Object.values(p.mouth.weights));
            if (!p.voice.speaking && seen.length > 10) break;
        }
        return { seen, mouthMax, speaking: p.voice.speaking };
    }, line);
    const partial = new Set(heard.seen.filter((s) => s && s.length < line.length && line.startsWith(s)));
    check(partial.size >= 4, `the bubble fills in as she speaks (${partial.size} steps)`);
    check(heard.seen.at(-1) === line && !heard.speaking, "the bubble ends with the whole line");
    check(heard.mouthMax > 0.1, `her mouth moves while she speaks (max ${heard.mouthMax.toFixed(2)})`);

    // a new line interrupts the one she is saying
    const interrupted = await run.pet.evaluate(async () => {
        const p = window.__phrolova;
        p.speak("这一句很长很长，还没有说完就会被打断。");
        await new Promise((r) => setTimeout(r, 700));
        p.speak("嗯。");
        await new Promise((r) => setTimeout(r, 1500));
        return { text: document.getElementById("bubble").textContent, speaking: p.voice.speaking };
    });
    check(interrupted.text === "嗯。" && !interrupted.speaking, `a new line interrupts the old one (bubble: ${interrupted.text})`);

    // a chat reply is spoken sentence by sentence: the bubble shows each one as she starts it, her mouth moves,
    // and the reply reaches the chat log once she has finished saying it
    await run.app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows().find((w) => w.getTitle() === "弗洛洛")?.webContents.send("chat:open-input");
    });
    await run.pet.waitForSelector("#chat-input.show", { timeout: 5000 });
    await run.pet.locator("#chat-text").fill("我回来了");
    await run.pet.locator("#chat-text").press("Enter");
    const reply = await run.pet.evaluate(async () => {
        const p = window.__phrolova;
        const bubbleEl = document.getElementById("bubble");
        const seen = new Set();
        let mouthMax = 0;
        let spoke = false;
        const t0 = performance.now();
        while (performance.now() - t0 < 20_000) {
            await new Promise((r) => setTimeout(r, 40));
            if (bubbleEl.classList.contains("show")) seen.add(bubbleEl.textContent);
            mouthMax = Math.max(mouthMax, ...Object.values(p.mouth.weights));
            if (p.voice.speaking) spoke = true;
            if (spoke && !p.voice.speaking && !p.chatUi.talking()) break;
        }
        return { seen: [...seen], mouthMax };
    });
    const replyLines = reply.seen.filter((t) => !t.startsWith("…") || t.length > 2);
    check(replyLines.length >= 2, `each sentence of the reply shows as she says it (${replyLines.join(" / ")})`);
    check(reply.mouthMax > 0.1, `her mouth moves while she says the reply (max ${reply.mouthMax.toFixed(2)})`);
    await sleep(500);
    const voiceLogDir = join(userData, "弗洛洛的记忆", "聊天记录");
    const voiceLog = readdirSync(voiceLogDir).map((f) => readFileSync(join(voiceLogDir, f), "utf8")).join("");
    check(voiceLog.includes("我回来了") && /"role":"assistant"[^\n]*"text":"[^"]{4,}/.test(voiceLog.split("我回来了")[1] ?? ""), "the spoken reply is in the chat log");

    // listening: speech recognition comes up with the service; the mic button sits in the input bar
    for (let i = 0; i < 60 && vs?.stt !== "ready"; i++) {
        await sleep(500);
        vs = await voiceHooks("return h.voiceStatus()");
    }
    check(vs?.stt === "ready", `speech recognition is ready (${vs?.stt})`);
    check(vs?.settings?.listenHotkey === "Alt+Shift+Space", "the listening shortcut defaults to ⌥⇧Space");
    await run.pet.waitForFunction(() => window.__phrolova.ears.ready, null, { timeout: 10_000 });
    const mic = await run.pet.evaluate(() => {
        const b = document.querySelector("#chat-accessories .mic");
        return b ? { disabled: b.disabled, title: b.title } : null;
    });
    check(!!mic && !mic.disabled && mic.title.includes("说话"), `the input bar has a mic button (${mic?.title})`);

    // the shortcut while she is talking: she stops, listens, hears the sentence and answers it.
    // Everything is recorded as it happens (phase changes and chat events), not by sampling:
    // with the fake recognizer "thinking" lasts only a few milliseconds.
    const wasSpeaking = await run.pet.evaluate(async () => {
        const p = window.__phrolova;
        p.speak("这一句很长很长很长很长，还没有说完你就开口了。");
        const t0 = performance.now();
        while (!p.voice.speaking && performance.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 30));
        return p.voice.speaking;
    });
    await run.pet.evaluate(() => {
        const p = window.__phrolova;
        const input = document.getElementById("chat-text");
        const rec = { t0: performance.now(), phases: [], placeholders: [], stoppedAfter: null, turn: null, sentences: 0, started: 0, ended: null, mouthMax: 0 };
        window.__listenRec = rec;
        // the placeholder is set by the ears' own phase handler, which runs before watchers
        rec.unwatch = p.ears.listener.watch((ph) => {
            rec.phases.push(ph);
            rec.placeholders.push(input.placeholder);
        });
        rec.unlisten = window.companion.chat.onEvent((e) => {
            if (e.type === "user" && e.source === "voice") rec.turn = "next";
            else if (e.type === "start" && rec.turn === "next") rec.turn = e.turnId;
            else if (e.turnId !== rec.turn) return;
            else if (e.type === "sentence") rec.sentences++;
            else if (e.type === "playback" && e.phase === "start") rec.started++;
            else if (e.type === "end") rec.ended = e.reason;
        });
        // she stops at once, and her mouth moves while she answers (both last long enough to sample)
        rec.timer = setInterval(() => {
            if (rec.stoppedAfter === null && !p.voice.speaking) rec.stoppedAfter = Math.round(performance.now() - rec.t0);
            if (rec.started > 0) rec.mouthMax = Math.max(rec.mouthMax, ...Object.values(p.mouth.weights));
        }, 20);
    });
    await voiceHooks("h.listen()");
    // by default the sentence ends when the shortcut is pressed again: the 2.5 s of quiet after the
    // fake sentence (the first version sent it after 0.6 s) must not end it
    await run.pet
        .waitForFunction(() => window.__phrolova.ears.listener.phase === "speech", null, { timeout: 10_000, polling: 20 })
        .catch(() => undefined);
    await sleep(2500);
    const afterPause = await run.pet.evaluate(() => window.__phrolova.ears.listener.phase);
    await voiceHooks("h.listen()"); // pressed again: send it
    // done when she has heard it, answered, and finished saying the answer
    await run.pet
        .waitForFunction(
            () => {
                const rec = window.__listenRec;
                const p = window.__phrolova;
                return rec.ended !== null && !p.voice.speaking && !p.chatUi.talking() && p.ears.listener.phase === "idle";
            },
            null,
            { timeout: 35_000, polling: 100 }
        )
        .catch(() => undefined);
    const listened = await run.pet.evaluate(() => {
        const rec = window.__listenRec;
        clearInterval(rec.timer);
        rec.unwatch();
        rec.unlisten?.();
        const open = document.getElementById("chat-input").classList.contains("show");
        const { phases, placeholders, stoppedAfter, sentences, started, ended, mouthMax } = rec;
        return { phases, placeholders, stoppedAfter, sentences, started, ended, mouthMax, open };
    });
    check(wasSpeaking && listened.stoppedAfter !== null, `she stops talking when you start (${listened.stoppedAfter} ms)`);
    const order = ["waiting", "speech", "thinking", "idle"].map((ph) => listened.phases.indexOf(ph));
    check(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1])), `listening goes waiting → speech → thinking (${listened.phases.join(", ")})`);
    check(listened.open && listened.placeholders.some((t) => t.includes("在听")), `the input bar shows she is listening (${listened.placeholders.join(" / ")})`);
    check(afterPause === "speech", `a pause does not end the sentence: it waits for the second press (${afterPause})`);
    check(listened.placeholders.some((t) => t.includes("再按一次 Alt+Shift+Space")), "the input bar says to press again when done");
    check(
        listened.ended === "done" && listened.sentences > 0 && listened.started >= listened.sentences && listened.mouthMax > 0.1,
        `she answers what she heard, out loud (${listened.sentences} sentences, ${listened.started} played, end ${listened.ended}, mouth ${listened.mouthMax.toFixed(2)})`
    );
    await sleep(500);
    const heardLog = readdirSync(voiceLogDir).map((f) => readFileSync(join(voiceLogDir, f), "utf8")).join("");
    const heardLine = heardLog.split("\n").find((l) => l.includes("今天下雪了"));
    check(!!heardLine && heardLine.includes('"voice"'), `the heard sentence is in the chat log as a voice message (${heardLine?.slice(0, 120)})`);
    check(/"role":"assistant"/.test(heardLog.split("今天下雪了")[1] ?? ""), "her answer to it is in the chat log");
    check(!!heardLine && heardLine.includes("弗洛洛，今天下雪了"), "her name, heard as 福罗罗, is spelt right");
    // how it sounded reaches her (the fake recognizer hears it as happy), and she starts learning how he usually sounds
    const heardReq = withoutFolds(await voiceHooks("return h.chat.requests()")).find((r) => JSON.stringify(r.messages.at(-1)?.content ?? "").includes("今天下雪了"));
    const heardCtx = JSON.stringify(heardReq?.messages.at(-1)?.content ?? "");
    check(heardCtx.includes("对方是开口说的，听起来：语气开心"), `she is told how the spoken sentence sounded (${heardCtx.match(/对方是开口说的[^。]*/)?.[0] ?? "nothing"})`);
    vs = await voiceHooks("return h.voiceStatus()");
    check(vs?.settings?.hearTone === true && vs?.settings?.emotionModel === false, "hearing how he sounds is on by default, the big emotion model off");
    check(vs?.speaker === "ready" && vs?.voiceprint === null, `the voiceprint model is ready, and no voiceprint is kept yet (${vs?.speaker}, ${JSON.stringify(vs?.voiceprint)})`);
    check(vs?.hearing?.samples === 1 && vs?.hearing?.ready === false, `she starts learning how he usually sounds (${JSON.stringify(vs?.hearing)})`);
    check(existsSync(join(userData, "voice-tone.json")) && !readFileSync(join(userData, "voice-tone.json"), "utf8").includes("今天下雪了"), "what she learns is kept as numbers, without the words");

    // recording his voiceprint in the chat settings: he reads the sentences (the fake microphone plays one each time)
    const hearWinPromise = run.app.waitForEvent("window");
    await run.pet.evaluate(() => window.companion.chat.openWindow("settings"));
    const hearWin = await hearWinPromise;
    run.watch(hearWin, "settings");
    await hearWin.waitForSelector("#vp-start:not([disabled])", { timeout: 15_000 });
    check((await hearWin.locator("#vp-status").textContent()) === "还没录", `the settings say no voiceprint is recorded (${await hearWin.locator("#vp-status").textContent()})`);
    check((await hearWin.locator("#hear-baseline").textContent())?.includes("1/30"), `the settings say how far she is in learning his voice (${await hearWin.locator("#hear-baseline").textContent()})`);
    await hearWin.locator("label:has(#hear-tone)").click();
    await sleep(400);
    check(readConfig().voice?.hearTone === false, "hearing how he sounds can be switched off, and is saved");
    await hearWin.locator("label:has(#hear-tone)").click();
    await sleep(400);
    await hearWin.locator("#vp-start").click();
    check(await hearWin.locator("#vp-panel").isVisible(), "recording shows the sentence to read");
    const enrolLine = await hearWin.locator("#vp-line").textContent();
    await hearWin.waitForFunction(() => document.getElementById("vp-msg")?.textContent?.includes("录好了") || document.getElementById("vp-msg")?.classList.contains("warn"), null, { timeout: 120_000 }).catch(() => undefined);
    const enrolMsg = await hearWin.locator("#vp-msg").textContent();
    check(enrolMsg?.includes("录好了：6 句"), `six sentences make his voiceprint (first: ${enrolLine}; ${enrolMsg})`);
    await hearWin.waitForFunction(() => document.getElementById("vp-status")?.textContent?.startsWith("已经录好"), null, { timeout: 5000 }).catch(() => undefined);
    check((await hearWin.locator("#vp-status").textContent())?.includes("6 句") && (await hearWin.locator("#vp-start").textContent()) === "重新录", `the settings say it is recorded (${await hearWin.locator("#vp-status").textContent()})`);
    vs = await voiceHooks("return h.voiceStatus()");
    check(vs?.voiceprint?.clips === 6, `the voiceprint is kept (${JSON.stringify(vs?.voiceprint)})`);
    const vpFile = join(userData, "voiceprint.bin");
    check(existsSync(vpFile) && !readFileSync(vpFile).toString("latin1").includes("embedding"), "it is kept encrypted");
    // the words typed in the settings reach the voice service's word file
    await voiceHooks("h.updateVoice({ sttWords: '今汐\\n布里兹=Breeze' })");
    const wordsFile = join(userData, "voice", "words.txt");
    check(existsSync(wordsFile) && readFileSync(wordsFile, "utf8") === "今汐\n布里兹=Breeze", "the names to spell right are written for the voice service");

    // chosen in the settings instead: a pause ends the sentence by itself
    await voiceHooks("h.updateVoice({ listenEnd: 'pause', listenPause: 1 })");
    await run.pet
        .waitForFunction(() => document.querySelector("#chat-accessories .mic")?.title.includes("停一下"), null, { timeout: 5000 })
        .catch(() => undefined);
    await run.pet.evaluate(() => {
        const rec = { phases: [], placeholders: [], turn: null, ended: null };
        window.__pauseRec = rec;
        rec.unwatch = window.__phrolova.ears.listener.watch((ph) => {
            rec.phases.push(ph);
            rec.placeholders.push(document.getElementById("chat-text").placeholder);
        });
        // wait for her answer to end too, or it would still be under way when her voice is switched off
        rec.unlisten = window.companion.chat.onEvent((e) => {
            if (e.type === "user" && e.source === "voice") {
                rec.turn = "next";
                rec.speaker = e.speaker ?? null;
            } else if (e.type === "start" && rec.turn === "next") rec.turn = e.turnId;
            else if (e.type === "end" && e.turnId === rec.turn) rec.ended = e.reason;
        });
    });
    await voiceHooks("h.listen()");
    await run.pet
        .waitForFunction(
            () => {
                const p = window.__phrolova;
                return window.__pauseRec.ended !== null && p.ears.listener.phase === "idle" && !p.voice.speaking && !p.chatUi.talking();
            },
            null,
            { timeout: 35_000, polling: 100 }
        )
        .catch(() => undefined);
    const byPause = await run.pet.evaluate(() => {
        const rec = window.__pauseRec;
        rec.unwatch();
        rec.unlisten?.();
        return { phases: rec.phases, placeholders: rec.placeholders, ended: rec.ended, speaker: rec.speaker };
    });
    const pauseOrder = ["waiting", "speech", "thinking", "idle"].map((ph) => byPause.phases.indexOf(ph));
    check(
        pauseOrder.every((at, i) => at >= 0 && (i === 0 || at > pauseOrder[i - 1])) && !byPause.placeholders.some((t) => t.includes("再按一次")) && byPause.ended === "done",
        `with "停一下自动发" a pause sends it without a second press (${byPause.phases.join(", ")}; answer ${byPause.ended})`
    );
    check(readConfig().voice?.listenEnd === "pause" && readConfig().voice?.listenPause === 1, "the way a sentence ends is saved");
    check(byPause.speaker === "you", `with his voiceprint recorded, a sentence in his voice is known to be his (${byPause.speaker})`);
    vs = await voiceHooks("return h.voiceStatus()");
    check(vs?.hearing?.samples === 2, `each sentence of his teaches her a bit more of how he usually sounds (${vs?.hearing?.samples})`);

    // the bigger emotion model: the service restarts with it (a stand-in here, no 1 GB download)
    await hearWin.locator("label:has(#emotion-model)").click();
    await sleep(400);
    check(readConfig().voice?.emotionModel === true, "the emotion model can be switched on, and is saved");
    vs = await voiceHooks("return h.voiceStatus()");
    for (let i = 0; i < 240 && !(vs?.state === "ready" && vs?.emotion2 === "ready") && vs?.state !== "error"; i++) {
        await sleep(500);
        vs = await voiceHooks("return h.voiceStatus()");
    }
    check(vs?.state === "ready" && vs?.emotion2 === "ready", `the voice service comes back with the emotion model (${vs?.state}, ${vs?.emotion2})`);
    await hearWin.waitForFunction(() => document.getElementById("emotion-model-note")?.textContent === "现在在用。", null, { timeout: 5000 }).catch(() => undefined);
    check((await hearWin.locator("#emotion-model-note").textContent()) === "现在在用。", `the settings say it is in use (${await hearWin.locator("#emotion-model-note").textContent()})`);
    check(vs?.voiceprint?.clips === 6, "the voiceprint is still there after the restart");

    // 「常开耳朵」: calling her name starts listening (the fake spotter hears it after a second of the fake
    // microphone's syllables); what follows reaches her because it sounds like his voiceprint
    const earsWindow = () => run.app.windows().find((w) => w.url().includes("wake.html")) ?? null;
    check(!earsWindow() && readConfig().voice?.ears !== true, "the always-on ears are off unless he turns them on (no listening window)");
    check(
        !(await hearWin.locator("#ears").isDisabled()) && (await hearWin.locator("#ears-status").textContent()) === "关着",
        `with his voiceprint recorded it can be switched on (${await hearWin.locator("#ears-status").textContent()})`
    );
    await run.pet.waitForFunction(() => !window.__phrolova.chatUi.talking() && !window.__phrolova.voice.speaking, null, { timeout: 30_000 }).catch(() => undefined);
    await run.pet.evaluate(() => {
        const rec = { called: [], said: [] };
        window.__earsRec = rec;
        window.companion.voice.onCalled((e) => rec.called.push(e.kind));
        rec.unlisten = window.companion.chat.onEvent((e) => {
            if (e.type === "user" && e.source === "voice") rec.said.push({ text: e.text, speaker: e.speaker ?? null });
        });
    });
    await hearWin.locator("label:has(#ears)").click();
    await sleep(400);
    check(readConfig().voice?.ears === true, "switching the ears on is saved");
    await run.pet
        .waitForFunction(() => window.__earsRec.said.length > 0, null, { timeout: 30_000, polling: 100 })
        .catch(() => undefined);
    const byName = await run.pet.evaluate(() => ({ called: window.__earsRec.called, said: window.__earsRec.said }));
    check(!!earsWindow(), "a hidden window listens for her name");
    check(
        byName.called[0] === "hearing" && byName.called.includes("thinking") && byName.called.includes("heard"),
        `hearing her name, she shows she is listening, then sends what you said (${byName.called.join(", ")})`
    );
    check(
        byName.said[0]?.text?.includes("弗洛洛") && byName.said[0]?.text?.includes("下雪") && byName.said[0]?.speaker === "you",
        `what you said after her name reaches her, as your voice (${JSON.stringify(byName.said[0])})`
    );
    const earsNow = (await voiceHooks("return h.voiceStatus()"))?.ears?.state;
    check(["listening", "paused", "hearing", "preparing"].includes(earsNow), `the settings can say what the ears are doing (${earsNow})`);
    // switched off from the 声音 menu: the window (and the microphone) closes
    await voiceHooks("h.updateVoice({ ears: false })");
    for (let i = 0; i < 20 && earsWindow(); i++) await sleep(250);
    check(!earsWindow() && (await voiceHooks("return h.voiceStatus()"))?.ears?.state === "off", "switching them off closes the listening window");
    await run.pet.evaluate(() => window.__earsRec.unlisten?.());
    await run.pet.waitForFunction(() => !window.__phrolova.chatUi.talking() && !window.__phrolova.voice.speaking, null, { timeout: 30_000 }).catch(() => undefined);
    check(
        JSON.stringify(await voiceHooks("return h.menuLabels()")).includes("常开耳朵"),
        "the 声音 menu can switch the ears off quickly"
    );

    // forgetting the voiceprint (a copy is kept for quitting with the ears on, below)
    const vpKept = readFileSync(vpFile);
    await hearWin.locator("#vp-clear").click();
    await hearWin.waitForFunction(() => document.getElementById("vp-status")?.textContent === "还没录", null, { timeout: 5000 }).catch(() => undefined);
    check(!existsSync(vpFile) && (await voiceHooks("return h.voiceStatus()"))?.voiceprint === null, "deleting the voiceprint removes it");

    // 「她说的语言」 English (Rae Lim's voice): the service restarts in English, her rules ask her to speak English,
    // and an English reply is spoken and shown sentence by sentence. Then back to Chinese
    const voiceHealth = async () => {
        const ep = (await voiceHooks("return h.voiceStatus()"))?.endpoint;
        if (!ep) return null;
        return fetch(`${ep.url}/health`, { headers: { "X-Voice-Token": ep.token } })
            .then((r) => r.json())
            .catch(() => null);
    };
    const waitForLanguage = async (language) => {
        let health = null;
        for (let i = 0; i < 240; i++) {
            vs = await voiceHooks("return h.voiceStatus()");
            health = vs?.state === "ready" ? await voiceHealth() : null;
            if (health?.language === language || vs?.state === "error") break;
            await sleep(500);
        }
        return health;
    };
    check(
        (await hearWin.locator("#voice-language").inputValue()) === "zh" && (await hearWin.locator("#voice-language option").count()) === 2,
        "she speaks Chinese by default, and the settings offer English"
    );
    await hearWin.locator("#voice-language").selectOption("en");
    await sleep(400);
    check(readConfig().voice?.language === "en", "switching her language to English is saved");
    let langHealth = await waitForLanguage("en");
    check(vs?.state === "ready" && langHealth?.language === "en", `the voice service comes back speaking English (${vs?.state}, ${langHealth?.language})`);
    check(JSON.stringify(await voiceHooks("return h.menuLabels()")).includes("English（Rae Lim）"), "the 声音 menu offers her two languages");
    await run.pet.waitForFunction(() => window.__phrolova.voice.ready, null, { timeout: 10_000 });
    await voiceHooks(`h.chat.script(["〔微笑·点头〕Welcome back. You took your time, didn't you?"])`);
    const enBefore = (await voiceHooks("return h.chat.requests()")).length;
    await run.app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows().find((w) => w.getTitle() === "弗洛洛")?.webContents.send("chat:open-input");
    });
    await run.pet.waitForSelector("#chat-input.show", { timeout: 5000 });
    await run.pet.locator("#chat-text").fill("我回来了");
    await run.pet.locator("#chat-text").press("Enter");
    const enReply = await run.pet.evaluate(async () => {
        const p = window.__phrolova;
        const bubbleEl = document.getElementById("bubble");
        const seen = new Set();
        let mouthMax = 0;
        let spoke = false;
        const t0 = performance.now();
        while (performance.now() - t0 < 20_000) {
            await new Promise((r) => setTimeout(r, 40));
            if (bubbleEl.classList.contains("show")) seen.add(bubbleEl.textContent);
            mouthMax = Math.max(mouthMax, ...Object.values(p.mouth.weights));
            if (p.voice.speaking) spoke = true;
            if (spoke && !p.voice.speaking && !p.chatUi.talking()) break;
        }
        return { seen: [...seen], mouthMax, spoke };
    });
    const enReq = (await askedSince(voiceHooks, enBefore)).at(-1);
    check(!!enReq?.system[0].text.includes("用英文说话") && !enReq.system[0].text.includes("- 用中文，只写她说出口的话。"), "in English her rules ask her to speak English");
    check(
        enReply.spoke && enReply.seen.includes("Welcome back.") && enReply.seen.includes("You took your time, didn't you?") && enReply.mouthMax > 0.1,
        `her English reply is spoken sentence by sentence, mouth moving (${enReply.seen.join(" / ")}; mouth ${enReply.mouthMax.toFixed(2)})`
    );
    // her pre-made lines in English: a shake gets an English line, said live while it has no recording; made with
    // her English voice into presets-en, it then plays from the file
    await run.pet.waitForFunction(() => !window.__phrolova.chatUi.talking() && !window.__phrolova.voice.speaking, null, { timeout: 30_000 }).catch(() => undefined);
    const enLib = await voiceHooks("return h.presets.status()");
    check(
        enLib?.language === "en" && enLib.lines >= 700 && enLib.ready === 0 && /presets-en$/.test(enLib.folder ?? ""),
        `in English the library counts her English lines, kept in presets-en (${enLib?.language}, ${enLib?.lines} lines, ${enLib?.ready} recorded, ${enLib?.folder})`
    );
    const shakeEn = () => run.pet.evaluate(async () => {
        const r = await window.__phrolova.presetVoice.react({ kind: "drag", zone: "shake" });
        const t0 = performance.now();
        let spoke = false;
        while (performance.now() - t0 < 8000) {
            await new Promise((res) => setTimeout(res, 40));
            if (window.__phrolova.voice.speaking) spoke = true;
            if (spoke && !window.__phrolova.voice.speaking) break;
        }
        return { kind: r?.kind, text: r?.text ?? "", audio: r?.audio ?? null, spoke };
    });
    const enLive = await shakeEn();
    check(
        enLive.kind === "line" && /[A-Za-z]/.test(enLive.text) && !/[\u3400-\u9fff]/.test(enLive.text) && enLive.audio === null && enLive.spoke,
        `shaken, she says an English line, live in her English voice (${enLive.kind}: ${enLive.text}; recorded ${enLive.audio}; spoke ${enLive.spoke})`
    );
    const enMade = await voiceHooks("return h.presets.make(a)", ["drag"]);
    const enDir = join(userData, "voice", "presets-en");
    const enFlacs = existsSync(enDir) ? readdirSync(enDir).filter((f) => /^[0-9a-f]{12}\.flac$/.test(f)) : [];
    check(enMade > 20 && enFlacs.length === enMade, `her English voice makes the English recordings into presets-en (${enMade} made, ${enFlacs.length} files)`);
    await sleep(10_500); // a new run of drags
    const enRec = await shakeEn();
    check(enRec.kind === "line" && !!enRec.audio && enFlacs.includes(`${enRec.audio}.flac`) && enRec.spoke, `…and then plays it from its file (${enRec.text}; ${enRec.audio})`);

    await hearWin.locator("#voice-language").selectOption("zh");
    await sleep(400);
    langHealth = await waitForLanguage("zh");
    check(readConfig().voice?.language === "zh" && vs?.state === "ready" && langHealth?.language === "zh", `switched back, she speaks Chinese again (${vs?.state}, ${langHealth?.language})`);
    await run.pet.waitForFunction(() => window.__phrolova.voice.ready, null, { timeout: 10_000 });

    // her pre-made lines: recordings made through the (fake) voice service, real clicks on her
    await presetsSmoke({ run, check, sleep, userData, readConfig, shots });

    // switching her voice off: the service stops, lines show as text straight away, and it is saved
    await voiceHooks("h.updateVoice({ enabled: false })");
    await run.pet.waitForFunction(() => !window.__phrolova.voice.ready, null, { timeout: 5000 });
    check((await voiceHooks("return h.voiceStatus()")).state === "off", "switching her voice off stops the service");
    const textOnly = await run.pet.evaluate(() => {
        window.__phrolova.speak("好。");
        return document.getElementById("bubble").textContent;
    });
    check(textOnly === "好。", `with her voice off a line shows as text at once (${textOnly})`);
    check(readConfig().voice?.enabled === false, "the voice setting is saved");
    check(run.errors.length === 0, `no renderer errors${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    await run.app.close();

    // ---------- 「退出」 with the always-on ears listening ----------
    // Electron's quit closes every window and waits until none is left; the ears' hidden window used to open itself
    // again when the quit closed it, and the app never quit (every later 「退出」 was ignored)
    console.log("quitting with the ears on");
    writeFileSync(vpFile, vpKept);
    writeConfig({ voice: { ears: true } });
    run = await launch({ PHROLOVA_VOICE_FAKE: "1", PHROLOVA_FAKE_CHAT: "1" }, [
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
        `--use-file-for-fake-audio-capture=${speechWav}`
    ]);
    for (let i = 0; i < 240 && !run.app.windows().some((w) => w.url().includes("wake.html")); i++) await sleep(250);
    check(run.app.windows().some((w) => w.url().includes("wake.html")), "with the ears on, their listening window is open");
    await sleep(1500); // its spotter loaded and listening, as when he clicks 「退出」
    const quitProc = run.app.process();
    const quitStart = Date.now();
    const quitExit = new Promise((r) => quitProc.once("exit", (code) => r(code)));
    await run.app.evaluate(({ app }) => setTimeout(() => app.quit(), 0)); // what 「退出」 does
    const quitCode = await Promise.race([quitExit, sleep(12_000).then(() => "still running")]);
    const quitMs = Date.now() - quitStart;
    const quitLog = readFileSync(join(userData, "logs", "main.log"), "utf8").split("[退出] 开始退出").at(-1) ?? "";
    check(quitCode === 0 && quitMs < 4000, `「退出」 ends the app with the ears listening (${quitCode}, ${quitMs} ms)`);
    check(quitLog.includes("[退出] 窗口都关了") && !quitLog.includes("卡住了") && !quitLog.includes("又开了一个窗口"), "it quits cleanly: no window opens again on the way out");
    if (quitCode !== 0) quitProc.kill("SIGKILL");
    rmSync(vpFile, { force: true });

    // ---------- her home (synthetic room and piano; no motion files, so her built-in poses) ----------
    console.log("her home");
    const homeDir = join(work, "home");
    mkdirSync(homeDir, { recursive: true });
    const legsModel = join(modelDir, "测试模型（有腿）.pmx");
    makeTestModel(legsModel, { legs: true, solid: true });
    const roomPath = join(homeDir, "测试房间.pmx");
    makeTestRoom(roomPath);
    const pianoPath = join(homeDir, "钢琴.glb");
    makeTestPiano(pianoPath);
    writeFileSync(
        configPath,
        JSON.stringify({ models: [{ name: "测试模型（有腿）", path: legsModel }], currentModel: legsModel, home: { rooms: [{ name: "测试房间", path: roomPath }], currentRoom: roomPath } }, null, 2)
    );
    // the pet is put away the macOS way here (made transparent, never taken off screen; see tuckPetAway)
    run = await launch({ PHROLOVA_FAKE_CHAT: "1", PHROLOVA_PET_TUCK: "opacity" });
    const homeHooks = (fn, arg) => run.app.evaluate((_electron, [body, a]) => new Function("h", "a", body)(globalThis.__phrolovaMain, a), [fn, arg]);
    check(JSON.stringify(await homeHooks("return h.menuLabels()")).includes("回家"), "the menu offers 回家");
    const homeWinPromise = run.app.waitForEvent("window");
    await homeHooks("h.home.open()");
    let homePage = await homeWinPromise;
    run.watch(homePage, "home");
    await homePage.waitForFunction(() => !!window.__home, null, { timeout: 60_000 });
    // software rendering draws a few frames a second: half resolution, and her time runs 4× faster
    await homePage.evaluate(() => {
        window.__home.her.timeScale = 4;
        window.__home.stage.engine.setHardwareScalingLevel(2);
    });
    await sleep(2500);
    const homeState = () => homeHooks("return h.home.state()");
    const petVisible = async () => (await homeHooks("return h.state()")).visible;
    let hs = await homeState();
    check(hs.open && hs.present && hs.fullScreen, "the home opens full screen");
    check(!(await petVisible()), "the desktop pet is hidden while she is home");
    // a macOS panel taken off screen while the full-screen home comes and goes is pinned to one desktop afterwards
    let pst = await homeHooks("return h.state()");
    // (Electron cannot change a window's opacity on Linux: there the faded-out page is what hides her)
    check(pst.hidden && pst.orderedIn && (pst.opacity === 0 || process.platform === "linux"), `put away, her window stays on screen, fully transparent (${JSON.stringify({ hidden: pst.hidden, orderedIn: pst.orderedIn, opacity: pst.opacity })})`);
    const homePixels = () =>
        run.app.evaluate(async ({ BrowserWindow }) => {
            const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === "弗洛洛的家");
            const bm = (await w.webContents.capturePage()).toBitmap();
            let sum = 0;
            let sq = 0;
            let n = 0;
            for (let i = 0; i < bm.length; i += 64) {
                const l = (bm[i] + bm[i + 1] + bm[i + 2]) / 3;
                sum += l;
                sq += l * l;
                n++;
            }
            const mean = sum / n;
            return { mean, sd: Math.sqrt(Math.max(0, sq / n - mean * mean)) };
        });
    let px = await homePixels();
    check(px.sd > 12 && px.mean > 25, `the room is drawn (brightness ${px.mean.toFixed(0)} ± ${px.sd.toFixed(0)})`);
    const herState = () =>
        homePage.evaluate(() => {
            const h = window.__home;
            const a = h.her.activity;
            const cam = h.cam.camera.position;
            const center = h.stage.model.runtimeBones.find((b) => b.name === "センター");
            const v = h.her.head().clone();
            center.getWorldTranslationToRef(v);
            return {
                phase: a.phase,
                at: a.at?.id ?? null,
                pos: a.pos,
                yaw: a.yaw,
                amounts: { ...h.her.amounts },
                head: h.her.head().asArray(),
                hips: v.y,
                facingCamera: -Math.sin((a.yaw * Math.PI) / 180) * (cam.x - a.pos[0]) - Math.cos((a.yaw * Math.PI) / 180) * (cam.z - a.pos[2]),
                context: h.context()
            };
        });
    let her = await herState();
    check(!!(await homePage.evaluate(() => !!window.__home.nav())), "a walkable floor is worked out from the room");
    check(Math.abs(her.pos[1]) < 0.5, `she stands on the floor (y ${her.pos[1].toFixed(2)})`);
    check(her.facingCamera > 0, "with no door marked she is already in the room, facing you");
    if (shots) await homePage.screenshot({ path: join(shots, "home-arrive.png") });

    // layout mode: the piano (glTF, in metres), a sofa, the piano bench, the bed, the window, the door
    const ids = await homePage.evaluate(async (piano) => {
        const h = window.__home;
        const t = h.layoutMode.test;
        h.layoutMode.toggle(true);
        const f = await t.addFurniture(piano, [30, 0, -42], 0);
        const sofa = t.addPoint("sit", [-21, 0, -37.5], 180);
        const bench = t.addPoint("piano", [30, 0, -32], 0, f?.id ?? null);
        const bed = t.addPoint("sit", [-49, 0, 17], 180);
        t.setKind(bed.id, "lie");
        const win = t.addPoint("window", [-2, 0, -40], 0);
        t.setDoor([26, 0, 40]);
        t.select(sofa.id);
        return { furniture: f?.id ?? null, sofa: sofa.id, piano: bench.id, bed: bed.id, win: win.id };
    }, pianoPath);
    check(!!ids.furniture, "a glTF piano can be placed in the room");
    if (shots) {
        await homePage.evaluate(() => {
            const c = window.__home.cam.camera;
            c.alpha = 1.25;
            c.beta = 0.75;
        });
        await sleep(2500);
        await homePage.screenshot({ path: join(shots, "home-layout.png") });
    }
    // dragging the gizmo's red arrow with the mouse moves the selected point along it. Software rendering draws a
    // few frames a second, so every step waits for frames to be drawn rather than for a fixed time.
    const frameNow = () => homePage.evaluate(() => window.__home.stage.scene.getFrameId());
    const waitFrames = async (n) => {
        const start = await frameNow();
        for (let i = 0; i < 300 && (await frameNow()) < start + n; i++) await sleep(50);
    };
    await homePage.evaluate((id) => window.__home.layoutMode.test.select(id), ids.win);
    // the camera glides to the selection (turning to the open side of the room, since the window point is by a
    // wall): let it get there at once, then let the gizmo be drawn where it is
    await homePage.evaluate(() => {
        window.__home.cam.update(1);
        window.__home.cam.update(1);
    });
    await waitFrames(3);
    const winBefore = await homePage.evaluate((id) => [...window.__home.layout.points.find((p) => p.id === id).pos], ids.win);
    const centre = await homePage.evaluate((p) => window.__home.screenOf(p), winBefore);
    const alongX = await homePage.evaluate((p) => window.__home.screenOf([p[0] + 1, p[1], p[2]]), winBefore);
    const axisLength = Math.hypot(alongX.x - centre.x, alongX.y - centre.y) || 1;
    const axis = { x: (alongX.x - centre.x) / axisLength, y: (alongX.y - centre.y) / axisLength };
    const view = await homePage.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    check(
        centre.x > 0 && centre.x < view.w && centre.y > 0 && centre.y < view.h,
        `selecting a point by the wall brings it into view (at ${centre.x.toFixed(0)}, ${centre.y.toFixed(0)} in ${view.w}×${view.h})`
    );
    // find the arrow: move along its axis until the gizmo says the mouse is over it
    let grab = null;
    for (let d = 20; d <= 160 && !grab; d += 10) {
        await homePage.mouse.move(centre.x + axis.x * d, centre.y + axis.y * d);
        await waitFrames(2);
        if (await homePage.evaluate(() => window.__home.layoutMode.test.gizmoHovered())) grab = { x: centre.x + axis.x * d, y: centre.y + axis.y * d };
    }
    check(!!grab, "the gizmo's arrow is found under the mouse");
    let winAfter = winBefore;
    if (grab) {
        await homePage.mouse.down();
        await waitFrames(2);
        for (let i = 1; i <= 5; i++) {
            await homePage.mouse.move(grab.x + axis.x * 12 * i, grab.y + axis.y * 12 * i);
            await waitFrames(1);
        }
        await homePage.mouse.up();
        await waitFrames(2);
        await sleep(300);
        winAfter = await homePage.evaluate((id) => [...window.__home.layout.points.find((p) => p.id === id).pos], ids.win);
    }
    check(
        Math.abs(winAfter[0] - winBefore[0]) > 0.3 && near(winAfter[2], winBefore[2], 0.05),
        `dragging the gizmo arrow moves the point (x ${winBefore[0].toFixed(1)} → ${winAfter[0].toFixed(1)})`
    );
    await homePage.evaluate(() => window.__home.layoutMode.toggle(false));
    await sleep(1500);
    const layoutFile = await homeHooks("return h.home.layoutPath(a)", roomPath);
    const saved = existsSync(layoutFile) ? JSON.parse(readFileSync(layoutFile, "utf8")) : {};
    const savedPoint = (id) => saved.points?.find((p) => p.id === id);
    check(saved.points?.length === 4 && savedPoint(ids.bed)?.kind === "lie", "the points are saved in the room's layout file");
    check(near(savedPoint(ids.bed)?.pos?.[1], 5.5, 0.3), `the bed's point is on the mattress (y ${savedPoint(ids.bed)?.pos?.[1]?.toFixed?.(2)})`);
    check(savedPoint(ids.piano)?.furniture === ids.furniture, "the bench point belongs to the piano (moves with it)");
    check(saved.furniture?.[0]?.path === pianoPath && near(saved.door?.pos?.[1], 0, 0.5), "the piano and the door are saved");

    /** Waits until she has settled into a point (or gives up) */
    const settleAt = async (id, seconds = 45) => {
        const t0 = Date.now();
        let st = await herState();
        while (Date.now() - t0 < seconds * 1000 && !(st.phase === "hold" && st.at === id)) {
            await sleep(400);
            st = await herState();
        }
        await sleep(1500); // the pose blends in
        return herState();
    };
    const standingHips = (await herState()).hips;

    // clicking the sofa, as a person would: she walks there and sits down
    await homePage.evaluate(() => {
        const c = window.__home.cam.camera;
        c.alpha = Math.PI / 2;
        c.beta = 1.05;
    });
    await sleep(2500);
    const sofaBox = await homePage.evaluate(() => window.__home.screenOf([-21, 5, -40.5]));
    const viewport = await homePage.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    check(sofaBox.x > 0 && sofaBox.x < viewport.w && sofaBox.y > 0 && sofaBox.y < viewport.h, "the sofa is on the screen");
    await homePage.mouse.click(sofaBox.x, sofaBox.y);
    her = await settleAt(ids.sofa);
    check(her.phase === "hold" && her.at === ids.sofa, `clicking the sofa: she walks there and sits down (${her.phase})`);
    check(near(her.amounts.sit, 1, 0.05) && her.hips < standingHips - 2, `her hips go down onto the seat (${standingHips.toFixed(1)} → ${her.hips.toFixed(1)})`);
    check(her.context?.[0] === "测试房间，坐在沙发上", `the chat is told where she is (${her.context?.[0]})`);
    if (shots) {
        await homePage.evaluate(() => {
            const c = window.__home.cam.camera;
            c.alpha = 0.35;
            c.beta = 1.2;
        });
        await sleep(2500);
        await homePage.screenshot({ path: join(shots, "home-sofa.png") });
    }

    // her reply says she goes to the piano: she gets up, walks there and plays (built-in hands)
    await homeHooks("h.chat.script(a)", ["〔微笑·去=钢琴〕嗯，我去弹一会儿。"]);
    await homePage.locator("#chat-text").fill("弹首曲子吧");
    await homePage.locator("#chat-text").press("Enter");
    her = await settleAt(ids.piano);
    check(her.at === ids.piano && her.amounts.piano > 0.9, `"去=钢琴" in her reply: she sits at the piano and plays (${her.phase}, ${her.amounts.piano.toFixed(2)})`);
    check(her.context?.[0] === "测试房间，坐在钢琴前弹琴", `the chat knows she is at the piano (${her.context?.[0]})`);
    const requests = JSON.stringify(await homeHooks("return h.chat.requests()"));
    check(requests.includes("测试房间") && requests.includes("钢琴"), "the message to the model says she is at home, with the furniture names");
    if (shots) {
        await homePage.evaluate(() => {
            const c = window.__home.cam.camera;
            c.alpha = 0.2;
            c.beta = 1.25;
        });
        await sleep(2500);
        await homePage.screenshot({ path: join(shots, "home-piano.png") });
    }

    // the bed: she lies down on top of it, head toward the headboard
    await homePage.evaluate((id) => window.__home.sendTo(id), ids.bed);
    her = await settleAt(ids.bed);
    check(her.at === ids.bed && near(her.amounts.lie, 1, 0.05), `she lies down on the bed (${her.phase})`);
    check(her.head[1] > 5.5 && her.head[1] < 9 && her.head[2] < her.pos[2] - 5, `her head rests on the bed near the headboard (head at ${her.head.map((v) => v.toFixed(1)).join(", ")})`);
    check(her.context?.[0] === "测试房间，躺在床上", "the chat knows she is lying in bed");
    if (shots) {
        await homePage.evaluate(() => {
            const c = window.__home.cam.camera;
            c.alpha = 0;
            c.beta = 1.2;
        });
        await sleep(2500);
        await homePage.screenshot({ path: join(shots, "home-bed.png") });
    }

    // the window: she stands there looking out
    await homePage.evaluate((id) => window.__home.sendTo(id), ids.win);
    her = await settleAt(ids.win);
    check(her.at === ids.win && near(her.amounts.lie, 0, 0.05) && her.head[1] > standingHips, "she gets up and goes to the window");
    check(her.context?.[0] === "测试房间，站在窗边看外面", "the chat knows she is at the window");

    // a violin point with no violin motions (this home has no motion files): clicking it says what is missing
    const violinHint = await homePage.evaluate(() => {
        const h = window.__home;
        const p = h.layoutMode.test.addPoint("violin", [-2, 0, -30], 0);
        const text = h.violinHint(h.resolved().find((x) => x.id === p.id));
        document.getElementById("pt-delete").click();
        return text;
    });
    check(violinHint.includes("还没有拉小提琴的动作"), `clicking a violin point without its motions says what is missing (${violinHint.slice(0, 20)}…)`);

    // lighting: presets change the room and are saved with it
    await homePage.locator("#btn-settings").click();
    await homePage.locator('#light-presets button[data-preset="moon"]').click();
    await sleep(2000);
    const moon = await homePixels();
    if (shots) await homePage.screenshot({ path: join(shots, "home-settings-moon.png") });
    await homePage.locator('#light-presets button[data-preset="day"]').click();
    await sleep(2000);
    const day = await homePixels();
    check(day.mean > moon.mean + 10, `深夜月光 is darker than 白天 (${moon.mean.toFixed(0)} vs ${day.mean.toFixed(0)})`);
    await homePage.locator("#settings-close").click();
    await sleep(1200);
    check(JSON.parse(readFileSync(layoutFile, "utf8")).lighting?.preset === "day", "the lighting is saved with the room");
    if (shots) await homePage.screenshot({ path: join(shots, "home-day.png") });

    // atmosphere: a surface marked as glowing, then a preset with shadows, corners, glow, blur and dust; and back
    const glowName = await homePage.evaluate(() => window.__home.room.meshes.find((m) => m.material)?.material.name ?? null);
    await homePage.evaluate((name) => window.__home.layoutMode.test.toggleGlow(name), glowName);
    await homePage.locator("#btn-settings").click();
    await homePage.locator('#light-presets button[data-preset="city"]').click();
    await sleep(2500);
    const atmo = await homePage.evaluate(() => window.__home.lighting.active);
    check(atmo.shadows && atmo.ao && atmo.dof && atmo.dust && atmo.glowing >= 1 && atmo.glowLights >= 1, `城市夜景 turns the atmosphere on (${JSON.stringify(atmo)})`);
    const city = await homePixels();
    check(city.mean > 3, `the room still draws with the atmosphere on (mean ${city.mean.toFixed(0)})`);
    if (shots) await homePage.screenshot({ path: join(shots, "home-city.png") });
    await homePage.locator('#light-presets button[data-preset="day"]').click();
    await sleep(1500);
    const plain = await homePage.evaluate(() => window.__home.lighting.active);
    check(!plain.shadows && !plain.ao && !plain.dof && !plain.dust && plain.glowing === 0 && plain.glowLights === 0, "白天 turns it all off again");
    await homePage.locator("#settings-close").click();
    await sleep(1200);
    check(JSON.stringify(JSON.parse(readFileSync(layoutFile, "utf8")).glowing) === JSON.stringify([glowName]), "the glowing surface is saved with the room");

    // swiping to another desktop: she comes along as the pet and the home stops drawing; swiping back she walks in
    const frameId = () => homePage.evaluate(() => window.__home.stage.scene.getFrameId());
    await homeHooks("h.home.away()");
    await sleep(2000);
    check(await petVisible(), "swiping away: she comes along as the desktop pet");
    const f1 = await frameId();
    await sleep(1500);
    check((await frameId()) === f1, "the home stops drawing while nobody looks at it");
    await homeHooks("h.home.back()");
    await sleep(2500);
    hs = await homeState();
    her = await herState();
    check(hs.present && !(await petVisible()), "swiping back: the pet hides again");
    check(Math.hypot(her.pos[0] - 26, her.pos[2] - 40) < 25 && (await frameId()) > f1, "she walks in through the door");

    // going out: she walks to the door, the home closes, the pet is back on the desktop
    const closed = homePage.waitForEvent("close", { timeout: 40_000 });
    await homePage.locator("#btn-out").click();
    await closed;
    await sleep(1500);
    hs = await homeState();
    check(!hs.open && (await petVisible()), "going out closes the home and the pet is back");
    pst = await homeHooks("return h.state()");
    check(pst.orderedIn && pst.opacity === 1, `back on the desktop: the same window, opaque again (${JSON.stringify({ orderedIn: pst.orderedIn, opacity: pst.opacity })})`);

    // with her motion files (a walk and a sitting VMD): they play instead of the built-in poses
    const motionDir = join(homeDir, "动作");
    makeHomeMotions(motionDir);
    await homeHooks("h.home.setHome(a)", { motionFolder: motionDir });
    const homeAgain = run.app.waitForEvent("window");
    await homeHooks("h.home.open()");
    homePage = await homeAgain;
    run.watch(homePage, "home");
    await homePage.waitForFunction(() => !!window.__home, null, { timeout: 60_000 });
    await homePage.evaluate(() => {
        window.__home.her.timeScale = 4;
        window.__home.stage.engine.setHardwareScalingLevel(2);
    });
    await sleep(2000);
    check(await homePage.evaluate(() => window.__home.her.mixer.has("walk") && window.__home.her.mixer.has("sitIdle")), "her motion files are found by name (走路.vmd, 坐着.vmd)");
    await homePage.evaluate((id) => window.__home.sendTo(id), ids.sofa);
    let walking = null;
    for (let i = 0; i < 80 && !walking; i++) {
        const w = await homePage.evaluate(() => ({ phase: window.__home.her.activity.phase, weight: window.__home.her.mixer.weight("walk"), builtIn: window.__home.her.amounts.walk }));
        if (w.phase === "walk" && w.weight > 0.9) walking = w;
        else await sleep(150);
    }
    check(!!walking && walking.builtIn < 0.05, "walking plays a walking motion instead of the built-in walk");
    // her own walk, made for her body (renderer roomWalk.ts: it keys her knees), not the synthetic 走路.vmd (feet only)
    const ownWalk = await homePage.evaluate(() => window.__home.her.mixer.animation("walk")?.boneTracks.some((t) => t.name === "左ひざ" && t.frameNumbers.length > 30) ?? false);
    check(ownWalk, "it is her own walk, made for her body, as on the desktop and in the study (not 走路.vmd)");
    her = await settleAt(ids.sofa);
    const sitWeight = await homePage.evaluate(() => window.__home.her.mixer.weight("sitIdle"));
    check(her.at === ids.sofa && sitWeight > 0.95 && her.amounts.sit === 0, `sitting plays 坐着.vmd (weight ${sitWeight.toFixed(2)})`);
    check(her.hips < standingHips - 2, `the motion file lowers her hips onto the seat (${her.hips.toFixed(1)})`);
    if (shots) {
        await homePage.evaluate(() => {
            const c = window.__home.cam.camera;
            c.alpha = 0.35;
            c.beta = 1.2;
        });
        await sleep(2500);
        await homePage.screenshot({ path: join(shots, "home-sofa-vmd.png") });
    }
    const closedAgain = homePage.waitForEvent("close", { timeout: 40_000 });
    await homePage.locator("#btn-out").click();
    await closedAgain;
    check(run.errors.length === 0, `no renderer errors${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    await run.app.close();

    // ---------- a study: a room rendered in Blender, her drawn live at her desk ----------
    console.log("study");
    await studySmoke({ launch, check, sleep, configPath, writeFileSync, modelPath: legsModel, work, shots, userData });
    console.log("study: getting up and walking over");
    await studyUpSmoke({ launch, check, sleep, configPath, writeFileSync, modelPath: legsModel, work });
    console.log("what she wears in each room");
    await roomWearSmoke({ launch, check, sleep, configPath, writeFileSync, modelPath: legsModel, work, userData });
    console.log("bedroom");
    await bedroomSmoke({ launch, check, sleep, configPath, writeFileSync, modelPath: legsModel, work, userData });
    console.log("washroom");
    await washroomSmoke({ launch, check, sleep, configPath, writeFileSync, modelPath: legsModel, work, userData });
    console.log("roof terrace");
    await deckSmoke({ launch, check, sleep, configPath, writeFileSync, modelPath: legsModel, work });
    console.log("a sunset on her terrace");
    await sunsetSmoke({ launch, check, sleep, configPath, writeFileSync, modelPath: legsModel, work, userData });
    await doorsSmoke({ launch, check, sleep, configPath, writeFileSync, modelPath: legsModel, work });
    console.log("she picks where she is at home");
    await whereaboutsSmoke({ launch, check, sleep, configPath, writeFileSync, modelPath: legsModel, work, userData });

    // ---------- the workshop ----------
    console.log("workshop");
    // a model with legs, leg and toe IK, eyes and face morphs, and a second character that lacks some of them
    const wsModel = join(work, "workshop-models", "工坊测试模型.pmx");
    const litePath = join(work, "workshop-models", "测试模型二号.pmx");
    // and one in a see-through top and a skirt, for ambient occlusion
    const sheerPath = join(work, "workshop-models", "薄纱测试模型.pmx");
    mkdirSync(dirname(wsModel), { recursive: true });
    makeTestModel(wsModel, { legs: true, face: true, toes: true });
    makeTestModel(litePath, { legs: true, face: true, lite: true });
    makeTestModel(sheerPath, { legs: true, face: true, round: true, sheer: true });
    writeFileSync(
        configPath,
        JSON.stringify(
            {
                models: [
                    { name: "工坊测试模型", path: wsModel },
                    { name: "测试模型二号", path: litePath },
                    { name: "薄纱测试模型", path: sheerPath }
                ],
                currentModel: wsModel
            },
            null,
            2
        )
    );
    const workshopDir = join(work, "workshop");
    // 找回镜头和音乐 looks here instead of 下载 / 桌面 / 文稿
    const searchDir = join(work, "downloads");
    mkdirSync(searchDir, { recursive: true });
    run = await launch({ PHROLOVA_WORKSHOP_DIR: workshopDir, PHROLOVA_SEARCH_DIRS: searchDir });
    // where the pet stands and how big its models measure are the pet's own doing
    const petState = (c) => JSON.stringify({ ...c, windowPos: undefined, modelExtents: undefined });
    const petConfig = petState(readConfig());
    await workshopSmoke({ run, check, sleep, workshopDir, searchDir, settingsFile: join(userData, "workshop.json"), modelPath: wsModel, litePath, sheerPath, shots, armAngle, readConfig });
    await sleep(1000);
    check(existsSync(join(userData, "workshop.json")), "the workshop keeps its settings in a file of its own");
    // (胸部晃动 in the workshop is the pet's own per-model setting: the smoke sets it and puts it back to auto)
    check(petState(readConfig()) === petConfig, "the pet's config.json is not touched by the workshop (beyond the shared chest setting, put back)");
    check(run.errors.length === 0, `no renderer errors${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    await run.app.close();

    // ---------- the phone (a pretend Tailscale; the phone is an iPhone-sized Chromium page) ----------
    console.log("phone");
    const phoneWav = join(work, "phone-speech.wav");
    makeSpeechWav(phoneWav);
    await phoneSmoke({ launch, check, sleep, writeConfig, userData, shots, speechWav: phoneWav, port: 47690 + Math.floor(Math.random() * 200) });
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
