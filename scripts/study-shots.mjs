// Pictures and a short video of her in a study, for checking how she looks at her desk.
//   node scripts/study-shots.mjs <her .pmx> <room .study.json> <out folder> [--hide 材质名,…] [--video 秒] [--clip write:9@书桌旁,tea:16] [--only 写谱子,…] [--hands] [--mini] [--view 窗边,门口] [--first] [--rain on|off] [--motions 文件夹] [--idle 文件夹]
// --hands adds a close-up of her hands (without the room) after each still where her hands do something.
// --clip: what she does in the video, one after another (activity:seconds); default write:9,tea:16. --only - skips the stills.
// The video comes with 书房-声音.json: what the room and she sounded like, on the video's clock (seconds from its
// first frame), for putting the sounds under it. --mini: pictures of the corner window (studying, you away).
// --ui: the whole screen with the study's own buttons, timer, chat bar, her words and the settings panel.
// --motions: her motion folder (走路.vmd …): she walks when she gets up from her desk (--clip lookout:40@窗边).
// --idle: her idle folder; the walk in its 走路 folder is the one she walks with (else the motion folder's 走路.vmd).
// Builds nothing: run `npm run build` first. Uses a throwaway settings folder (your own is not touched). On Linux
// without a display it re-runs itself under xvfb-run at 1600×900. The video needs ffmpeg.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// SHOTS_SIZE=1280x720: a smaller screen (software drawing is quicker); SHOTS_FAST=1: a video frame is one 1/30 s step;
// SHOTS_FPS=60: the video at 60 frames a second (each frame one physics step), else 30
const [W, H] = (process.env.SHOTS_SIZE ?? "1600x900").split("x").map(Number);
const FAST = process.env.SHOTS_FAST === "1";
const FPS = Number(process.env.SHOTS_FPS) === 60 ? 60 : 30;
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
// an entry may name the camera it is seen from: write:30@书桌旁
const clip = (flag("--clip") ?? "write:9,tea:16").split(",").map((x) => {
    const [what, at] = x.split("@");
    const [a, n] = what.split(":");
    return [a, Number(n) || 20, at ?? null];
});
const only = (flag("--only") ?? "").split(",").filter(Boolean);
// --view 窗边: the stills from that camera (named after it); --first: only the first picture of each thing she does
const viewIds = (flag("--view") ?? "").split(",").filter(Boolean);
const viewId = viewIds[0] ?? null;
// --rain on|off: a rainy day or a dry one (else as the room's calendar has it); TZ=… in front picks the time of day
// (the room's light goes by the local hour)
const rainSetting = flag("--rain");
const motionFolder = flag("--motions");
// --idle: her idle folder (待机动作), for the walk she walks with on the desktop (its 走路 folder): she walks that way here too
const idleFolder = flag("--idle");
const firstAt = args.indexOf("--first");
const firstOnly = firstAt >= 0;
if (firstOnly) args.splice(firstAt, 1);
const handsAt = args.indexOf("--hands");
const hands = handsAt >= 0;
if (hands) args.splice(handsAt, 1);
const miniAt = args.indexOf("--mini");
const miniShots = miniAt >= 0;
if (miniShots) args.splice(miniAt, 1);
const uiAt = args.indexOf("--ui");
const uiShots = uiAt >= 0;
if (uiShots) args.splice(uiAt, 1);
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
// --ui: something to show in the mixer and the record (a second of silence for each sound and piece; a week of study)
const demo = {};
if (uiShots) {
    const silence = (file) => {
        const rate = 8000;
        const b = Buffer.alloc(44 + rate * 2);
        b.write("RIFF", 0);
        b.writeUInt32LE(36 + rate * 2, 4);
        b.write("WAVEfmt ", 8);
        b.writeUInt32LE(16, 16);
        b.writeUInt16LE(1, 20);
        b.writeUInt16LE(1, 22);
        b.writeUInt32LE(rate, 24);
        b.writeUInt32LE(rate * 2, 28);
        b.writeUInt16LE(2, 32);
        b.writeUInt16LE(16, 34);
        b.write("data", 36);
        b.writeUInt32LE(rate * 2, 40);
        writeFileSync(file, b);
    };
    const sounds = join(work, "我的声音");
    const music = join(work, "音乐");
    mkdirSync(sounds, { recursive: true });
    mkdirSync(music, { recursive: true });
    for (const n of ["屋里·壁炉", "屋里·敲键盘", "雨·小雨", "雨·雷雨", "风·风铃"]) silence(join(sounds, `${n}.wav`));
    for (const n of ["01 示例曲目", "02 示例曲目", "03 示例曲目"]) silence(join(music, `${n}.wav`));
    Object.assign(demo, { studySoundFolder: sounds, studyMusicFolder: music, studySounds: { mix: { "mine:屋里·壁炉": 0.5, "room:sea": 0.3, "her:page": 0.6, "her:bell": 0.8 } } });
    const day = (n) => {
        const d = new Date();
        d.setDate(d.getDate() - n);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    };
    const studied = { [day(6)]: 3000, [day(4)]: 5400, [day(3)]: 2700, [day(2)]: 7800, [day(1)]: 4500, [day(0)]: 4810 };
    writeFileSync(join(userData, "life-state.json"), JSON.stringify({ studied }));
}
writeFileSync(
    join(userData, "config.json"),
    JSON.stringify(
        {
            models: [{ name: "她", path: model }],
            currentModel: model,
            modelSettings: hide.length ? { [model]: { hiddenParts: hide } } : {},
            home: { rooms: [{ name, path: study }], currentRoom: study, quality: "standard", fps: 60, ...(motionFolder ? { motionFolder } : {}), ...demo }
        },
        null,
        2
    )
);

if (rainSetting) {
    // the room's own settings file, as the app names it (userData/rooms/<sha1 of the room's path>-书房.json)
    const { createHash } = await import("node:crypto");
    const id = createHash("sha1").update(study).digest("hex").slice(0, 16);
    mkdirSync(join(userData, "rooms"), { recursive: true });
    writeFileSync(join(userData, "rooms", `${id}-书房.json`), JSON.stringify({ rain: rainSetting }));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const app = await electron.launch({
    executablePath: require("electron"),
    args: ["--no-sandbox", root],
    env: { ...process.env, PHROLOVA_SOFTWARE_GL: "1", PHROLOVA_DEBUG: "1", PHROLOVA_USER_DATA: userData, PHROLOVA_FAKE_CHAT: "1", PHROLOVA_IDLE_DIR: idleFolder ?? join(work, "idle") },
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
    console.log(`  lighting: ${await page.evaluate(() => window.__study.variant())}`);
    const shot = async (file) => {
        await page.screenshot({ path: join(outDir, file), timeout: 180_000 });
        console.log(`  ${file}`);
    };

    // close-ups of her hands: the camera in front of her, beside the hand (her right +, her left -), the room hidden
    // [hand, how far to her side, how far in front]; the desk's stand-in is drawn plain so the hand has something under it
    const HAND_SHOTS = { write: ["右", -2.5, 7.5], read: ["both", 0, 8], tea: ["右", 3, 8], chin: ["near-head", 0, 8], tap: ["右", 7, 3.5] };
    // and from over her shoulder, where it matters what her fingers do on her side of a thing (a page she turns)
    const HAND_SHOTS_BEHIND = { read: ["both", 3.5, -4.5, 5] };
    const closeUp = ([which, side, ahead, up = 3]) => {
        const s = window.__study;
        const scene = s.stage.scene;
        const cam = scene.activeCamera;
        const mesh = s.stage.mesh;
        const bones = s.stage.model.runtimeBones;
        const m = mesh.getWorldMatrix().m;
        const world = (name) => {
            const b = bones.find((x) => x.name === name);
            const v = cam.position.clone();
            b.getWorldTranslationToRef(v);
            return [v.x * m[0] + v.y * m[4] + v.z * m[8] + m[12], v.x * m[1] + v.y * m[5] + v.z * m[9] + m[13], v.x * m[2] + v.y * m[6] + v.z * m[10] + m[14]];
        };
        const hand = (lr) => {
            const w = world(`${lr}手首`);
            const f = world(`${lr}中指１`);
            return [(w[0] + f[0]) / 2, (w[1] + f[1]) / 2, (w[2] + f[2]) / 2];
        };
        const unit = (v) => {
            const l = Math.hypot(...v) || 1;
            return v.map((x) => x / l);
        };
        const fwd = unit([-m[8], -m[9], -m[10]]);
        const right = unit([-m[0], -m[1], -m[2]]);
        let target;
        let sideways = side;
        if (which === "both") {
            const r = hand("右");
            const l = hand("左");
            target = [(r[0] + l[0]) / 2, (r[1] + l[1]) / 2, (r[2] + l[2]) / 2];
        } else if (which === "near-head") {
            const head = world("頭");
            const d = (p) => Math.hypot(p[0] - head[0], p[1] - head[1], p[2] - head[2]);
            const r = hand("右");
            const l = hand("左");
            const rNear = d(r) < d(l);
            target = rNear ? r : l;
            sideways = rNear ? 3 : -3;
        } else target = hand(which);
        const saved = { pos: cam.position.clone(), rot: cam.rotation.clone(), quat: cam.rotationQuaternion?.clone() ?? null, fov: cam.fov, up: cam.upVector.clone(), clear: scene.clearColor.clone() };
        const layers = scene.layers.filter((l) => l.isEnabled);
        const proxies = scene.meshes.filter((x) => x.material?.name === "study-shadow-catcher" && x.isEnabled());
        for (const l of layers) l.isEnabled = false;
        const desks = proxies.filter((p) => /desk|桌/i.test(p.name));
        const plain = new proxies[0].material.constructor("closeup-desk", scene);
        plain.diffuseColor.set(0.42, 0.27, 0.16);
        plain.specularColor.set(0.05, 0.05, 0.05);
        const catcher = proxies[0].material;
        for (const p of proxies) p.setEnabled(false);
        for (const d of desks) {
            d.material = plain;
            d.setEnabled(true);
        }
        scene.clearColor.set(0.16, 0.15, 0.15, 1);
        cam.upVector.set(0, 1, 0);
        cam.position.set(target[0] + fwd[0] * ahead + right[0] * sideways, target[1] + up, target[2] + fwd[2] * ahead + right[2] * sideways);
        const t = cam.position.clone();
        t.set(...target);
        cam.setTarget(t);
        cam.fov = 0.42;
        window.__closeUpUndo = () => {
            for (const l of layers) l.isEnabled = true;
            for (const d of desks) d.material = catcher;
            plain.dispose();
            for (const p of proxies) p.setEnabled(true);
            cam.position.copyFrom(saved.pos);
            cam.rotation.copyFrom(saved.rot);
            if (saved.quat) cam.rotationQuaternion.copyFrom(saved.quat);
            cam.upVector.copyFrom(saved.up);
            cam.fov = saved.fov;
            scene.clearColor.copyFrom(saved.clear);
        };
    };

    // stills: each activity, a few seconds in (and the cup at her lips, the book held up …). "stop": wait until she
    // stops writing for a moment (thinking, reading back, her chin on her hand), the picture named after which
    const STILLS = [
        ["write", 120, [4.5, 9, "stop", "stop", "stop"], "写谱子"],
        ["read", 40, [5, 17.4, 18.2, 30], "看书"],
        ["tea", 20, [3.45, 5.8, 10, 14.3], "喝茶"],
        ["chin", 30, [4, 4.15, 16, 20], "托腮"],
        ["window", 30, [5], "看窗外"],
        ["stretch", 8, [3], "伸懒腰"],
        ["nap", 60, [6], "打盹"],
        ["tap", 20, [3.3], "打拍子"]
    ];
    for (const [a, len, times, label] of STILLS) {
        if (only.length && !only.includes(label)) continue;
        await page.evaluate(([act, l]) => window.__study.start(act, l), [a, len]);
        if (viewId) await page.evaluate((v) => window.__study.showView(v), viewId);
        let t = 0;
        for (const [i, wanted] of (firstOnly ? times.slice(0, 1) : times).entries()) {
            let at = wanted;
            let name = `${viewId ? `${viewId}-` : ""}${label}${times.length > 1 ? `-${i + 1}` : ""}`;
            if (wanted === "stop") {
                const stroke = () => page.evaluate(() => window.__study.poser.debug.stroke ?? { pause: 0, kind: "" });
                // writing again after the last one, then on to the next stop
                while ((await stroke()).pause > 0 && t < len - 8) {
                    await step(1, 0.1);
                    t += 0.1;
                }
                while ((await stroke()).pause < 0.2 && t < len - 8) {
                    await step(1, 0.1);
                    t += 0.1;
                }
                at = t + 1.4;
                name = `${label}-停-${(await stroke()).kind}-${i + 1}`;
            }
            // physics steps 1/60 s a frame; her time can run in bigger steps between pictures
            while (t < at - 1.5) {
                await step(1, 0.1);
                t += 0.1;
            }
            // the last second at full rate (her hair and clothes swing at 60 steps a second)
            await step(Math.round((at - t) * 30), 1 / 30);
            t = at;
            await shot(`${name}.png`);
            // the same moment from the other views asked for
            for (const v of viewIds.slice(1)) {
                await page.evaluate((id) => window.__study.showView(id), v);
                await step(1, 1 / 600);
                await shot(`${name.replace(`${viewId}-`, `${v}-`)}.png`);
            }
            if (viewIds.length > 1) await page.evaluate((id) => window.__study.showView(id), viewId);
            if (hands && HAND_SHOTS[a]) {
                await page.evaluate(closeUp, HAND_SHOTS[a]);
                await step(1, 1 / 600);
                await shot(`手-${name}.png`);
                await page.evaluate(() => window.__closeUpUndo?.());
                if (HAND_SHOTS_BEHIND[a]) {
                    await page.evaluate(closeUp, HAND_SHOTS_BEHIND[a]);
                    await step(1, 1 / 600);
                    await shot(`手-背后-${name}.png`);
                    await page.evaluate(() => window.__closeUpUndo?.());
                }
            }
        }
    }

    // a short video: what --clip says, one thing after another
    if (videoSeconds > 0) {
        const frames = join(work, "frames");
        mkdirSync(frames, { recursive: true });
        await page.evaluate(([a, n]) => window.__study.start(a, n), clip[0]);
        const firstView = clip[0][2] ?? viewId;
        if (firstView) await page.evaluate((v) => window.__study.showView(v), firstView);
        await step(60);
        const t0 = await page.evaluate(() => window.__study.herClock());
        let next = 1;
        const fps = FPS;
        for (let f = 0; f < videoSeconds * fps; f++) {
            await (FAST ? step(1, 1 / fps) : step(60 / fps));
            // done: out of time at her desk (or on her feet), not on her way somewhere
            const done = await page.evaluate(() => {
                const n = window.__study.now();
                return !n.walking && !n.moving && n.time > n.length - 0.2;
            });
            if (done && next < clip.length) {
                await page.evaluate(([a, n]) => window.__study.start(a, n), clip[next]);
                if (clip[next][2]) await page.evaluate((v) => window.__study.showView(v), clip[next][2]);
                next++;
            }
            await page.screenshot({ path: join(frames, `f${String(f).padStart(5, "0")}.png`), timeout: 180_000 });
            if (f % fps === 0) console.log(`  frame ${f} / ${videoSeconds * fps}`);
        }
        // what was heard, on the video's clock
        const heard = await page.evaluate(() => ({ log: window.__study.sound.log ?? [], sounds: window.__study.scene.sounds, levels: window.__study.prefs() }));
        const t1 = t0 + videoSeconds;
        const room = [...heard.log].reverse().find((e) => e.kind === "room" && e.t <= t0) ?? { levels: {} };
        writeFileSync(
            join(outDir, "书房-声音.json"),
            JSON.stringify(
                {
                    seconds: videoSeconds,
                    dir: dirname(study),
                    sounds: heard.sounds,
                    room: room.levels,
                    events: heard.log.filter((e) => e.t >= t0 && e.t <= t1 && e.kind !== "room").map((e) => ({ ...e, t: +(e.t - t0).toFixed(3) }))
                },
                null,
                1
            )
        );
        const out = join(outDir, "书房.mp4");
        const r = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(fps), "-i", join(frames, "f%05d.png"), "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", "-movflags", "+faststart", out], { stdio: "inherit" });
        if (r.status === 0) console.log(`  ${basename(out)}`);
        else {
            // keep the frames: they took long to make
            cpSync(frames, join(outDir, "frames"), { recursive: true });
            console.log(`  ffmpeg failed; the frames are in ${join(outDir, "frames")}`);
        }
    }
    // the study's own interface over the room: as it is, studying, the settings, the loading screen
    if (uiShots) {
        const full = async (file) => {
            await step(2, 1 / 30);
            await page.screenshot({ path: join(outDir, file), timeout: 180_000 });
            console.log(`  ${file}`);
        };
        await page.evaluate(() => {
            document.body.classList.remove("idle-ui");
            window.__study.start("write", 60);
        });
        await step(40, 0.15);
        await page.evaluate(() => window.__study.chatUi.say("今天的谱子写到第二乐章了。你要是累了，就先歇一会儿。", 600_000));
        await page.locator("#chat-text").fill("在写什么呀");
        await full("界面-平时.png");
        await page.locator("#chat-text").fill("");
        await page.evaluate(() => window.__study.chatUi.say("", 1));
        await page.evaluate(() => window.__study.freeze(false));
        await page.locator("#timer-btn").click();
        await page.waitForFunction(() => window.__study.clock().mode === "focus", null, { timeout: 20_000 });
        await sleep(1500);
        await page.evaluate(() => window.__study.freeze(true));
        await full("界面-一起学习中.png");
        await page.locator("#btn-settings").click();
        await sleep(300);
        await full("界面-设置.png");
        await page.locator("#settings-close").click();
        await page.locator("#btn-mixer").click();
        await sleep(600);
        await full("界面-声音.png");
        // further down: hers one by one, and your own sounds under their headings
        await page.evaluate(() => {
            const p = document.getElementById("mixer-panel");
            p.scrollTop = document.getElementById("mix-her").offsetTop - 70;
        });
        await sleep(300);
        await full("界面-声音-往下.png");
        await page.locator("#mixer-close").click();
        await page.evaluate(() => window.__study.freeze(false));
        await page.locator("#timer-btn").click();
        await page.waitForFunction(() => window.__study.clock().mode !== "focus", null, { timeout: 20_000 });
        await page.evaluate(() => window.__study.freeze(true));
        await page.evaluate(() => {
            const l = document.getElementById("loading");
            l.style.transition = "none";
            l.classList.remove("done");
        });
        await full("界面-进门.png");
        await page.evaluate(() => document.getElementById("loading").classList.add("done"));
    }
    // the corner window: studying, you go to another desktop; she keeps working at her desk in the corner
    if (miniShots) {
        await page.evaluate(() => window.__study.freeze(false));
        // picking how long to study: one click on the time
        await page.locator("#timer-time").click();
        await sleep(400);
        const pickShot = async (file) => {
            const pickBox = await page.locator("#timer-pick").boundingBox();
            const timerBox = await page.locator("#timer").boundingBox();
            if (!pickBox || !timerBox) return;
            const x0 = Math.max(0, Math.min(pickBox.x, timerBox.x) - 24);
            const y0 = Math.max(0, Math.min(pickBox.y, timerBox.y) - 24);
            const x1 = Math.max(pickBox.x + pickBox.width, timerBox.x + timerBox.width) + 24;
            const y1 = Math.max(pickBox.y + pickBox.height, timerBox.y + timerBox.height) + 24;
            await page.screenshot({ path: join(outDir, file), clip: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, timeout: 180_000 });
            console.log(`  ${file}`);
        };
        // 1 hour 25 minutes 30 seconds, on the wheels
        await page.evaluate(() => {
            const pick = (n, v) => document.querySelectorAll("#pick-focus-wheels .wheel")[n].querySelectorAll(".item")[v].click();
            pick(0, 1);
            pick(1, 25);
            pick(2, 30);
        });
        await sleep(1200);
        await pickShot("计时器-改时长.png");
        await page.locator('#pick-mode button[data-mode="up"]').click();
        await sleep(300);
        await pickShot("计时器-正计时.png");
        await page.locator('#pick-mode button[data-mode="down"]').click();
        await page.locator("#pick-focus-presets button", { hasText: "50" }).click();
        await page.keyboard.press("Escape");
        await sleep(300);
        await page.locator("#timer-btn").click();
        await page.waitForFunction(() => window.__study.clock().mode === "focus", null, { timeout: 20_000 });
        const opened = app.waitForEvent("window", { timeout: 60_000 });
        await hooks("h.home.away()");
        const mini = await opened;
        mini.on("console", (m) => (m.type() === "error" ? console.log(`  [mini] ${m.text()}`) : undefined));
        await mini.waitForFunction(() => !!window.__study, null, { timeout: 300_000 });
        await sleep(2000);
        await mini.evaluate(() => window.__study.freeze(true));
        const ministep = (n, dt) =>
            mini.evaluate(
                async ([k, d]) => {
                    for (let i = 0; i < k; i++) {
                        window.__study.step(d);
                        await new Promise((r) => requestAnimationFrame(() => r()));
                    }
                },
                [n, dt]
            );
        for (const [a, label] of [
            ["write", "小窗-写谱子"],
            ["read", "小窗-看书"]
        ]) {
            await mini.evaluate(([act]) => window.__study.start(act, 60), [a]);
            await ministep(40, 0.15);
            await ministep(30, 1 / 30);
            await mini.screenshot({ path: join(outDir, `${label}.png`), omitBackground: true, timeout: 180_000 });
            console.log(`  ${label}.png`);
        }
        // the buttons, as when the mouse is over it
        await mini.evaluate(() => {
            for (const id of ["mini-buttons", "mini-controls"]) {
                const buttons = document.getElementById(id);
                buttons.style.transition = "none";
                buttons.style.opacity = "1";
            }
        });
        await mini.screenshot({ path: join(outDir, "小窗-鼠标移上去.png"), omitBackground: true, timeout: 180_000 });
        console.log("  小窗-鼠标移上去.png");
        // paused
        await mini.locator("#mini-pause").click({ force: true });
        await sleep(1500);
        await ministep(2, 1 / 30);
        await mini.screenshot({ path: join(outDir, "小窗-暂停.png"), omitBackground: true, timeout: 180_000 });
        console.log("  小窗-暂停.png");
        await mini.locator("#mini-pause").click({ force: true });
        await sleep(1000);
        // talking to her there, and what she says back (a line shown as if she said it)
        await mini.locator("#mini-talk").click({ force: true });
        await mini.locator("#chat-text").fill("我有点困了");
        await mini.evaluate(() => window.__study.chatUi.say("困了就起来走两步，喝口水。我在这儿等你。"));
        await sleep(600);
        await ministep(2, 1 / 30);
        await mini.screenshot({ path: join(outDir, "小窗-跟她说话.png"), omitBackground: true, timeout: 180_000 });
        console.log("  小窗-跟她说话.png");
    }
} finally {
    await app.close().catch(() => undefined);
    rmSync(work, { recursive: true, force: true });
}
