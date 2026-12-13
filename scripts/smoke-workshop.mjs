// Smoke test of the workshop window (part of `npm run smoke`): driven with real mouse and keyboard events.
//   opens from the pet's menu hook, with the synthetic model and the pet's arm pose; library folders are made
//   posing: drag a rotation ring, undo / redo, drag a foot (the knee bends), the centre (she squats), a hand
//   a face slider; save a pose (.vpd + .json + .png), reset, open it again: the same pose
//   timeline: two keyframes, scrub to the middle (in-between pose), play, pause; save the motion (.vmd + .json)
//   a .vmd made elsewhere plays as it is, and 「取出这一帧」 hands its pose over to be edited
//   a download dropped into 姿势 as a folder shows under its name; a one-frame .vmd in it opens as a pose and gets a
//   picture; a camera-only .vmd becomes the stage's camera (the view follows it), 「全身」 takes the view back, × drops it
//   zoom 50 wheel steps toward her: no limit, the near plane keeps up, the camera never goes through her
//   transparent background: the screenshot is a PNG with see-through pixels, at 2× the view
//   looks (一键效果): 柔光写实 swaps every toon texture for the soft gradient, turns on self-shadow and ambient
//   occlusion (before the colour grading), the grey backdrop is shown as picked; the 描边 box works; MMD 原样 undoes it all
//   ambient occlusion reads the pre-pass (MMD 原样 leaves it off); on a model in a see-through top lying on her skin
//   and facing inward, and a skirt whose inside shows from below, it darkens almost nothing (it used to darken them all)
//   switching to a second model keeps the pose (and the look) and lists what it lacks (惊); the pet is left alone
//   several people: ＋加角色 puts a second one beside her, each gets a timeline row and a ring at her feet; dragging
//   the ring moves her, the arrow turns her; 并排站 / 面对面; 看对方 turns her head to the other; copying the other's
//   pose (and mirrored); ▶ plays her opened motion and the other's keyframes together; the line-up is saved; hiding
//   and taking someone off the stage
//   a dance's folder (motion + camera + face file + music): opening the motion brings the rest; the view follows the
//   camera and the music plays with the playhead; dragging the view lets go of the camera, 跟镜头 takes it again;
//   the music moves earlier / later (◀ ▶, dragging its bar) and switches off; a face file opened on its own goes on
//   top of the motion playing; × takes the camera and the music away
//   a dance for two (dance_A / dance_B + lip_A + camera + music): 「一键分给大家」 gives A to the first person and B
//   to the second, A's lip-sync goes on hers, the camera and music come along, and both go to the stage's centre (the
//   motions put them at their sides); 存组合 writes the combo, each one's pose beside it, and points at the dance in
//   动作; opening it after the stage changed brings everyone and everything back, and keeps the stage before as
//   「换组合之前」, which goes back
//   natural blushing: a model with no blush gets 照れ / 照れ2, 照れ halfway shows the painted blush half strong; 「刷新脸红」
//   lists every wardrobe model and what it got, and a model can be turned off there (kept in the config) and on again
//   场景道具 (scripts/smoke-sets.mjs): stages and props copied in, put on the stage and in her hand, a stage motion, combos
//   a dance that walks her 60 units away: she is still drawn there (her bounding box goes with her), and her physics
//   starts again when it jumps her back; 「来一次 动作」 opens with 「来一次 镜头」 beside it (named alike); 「镜头/表情/音乐…」
//   puts a face file and a song picked by hand on the dance and copies them next to it (someone's motion is refused);
//   the motion's right-click menu offers the same; opened again, everything comes with it
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { crc32 } from "node:zlib";

import { setsSmoke } from "./smoke-sets.mjs";

const center = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const qAngle = (a, b) => {
    const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
    return (2 * Math.acos(Math.min(1, d)) * 180) / Math.PI;
};
const REST = [0, 0, 0, 1];
const ARM_TURN = [0, 0, Math.sin(0.5), Math.cos(0.5)];

/** A .vmd as poses are often shared: one key, on frame 0, for 左腕 */
function oneFrameVmd() {
    const out = Buffer.alloc(30 + 20 + 4 + 111 + 4 * 5);
    out.write("Vocaloid Motion Data 0002", 0, "latin1");
    let at = 50;
    out.writeUInt32LE(1, at);
    at += 4;
    Buffer.from([0x8d, 0xb6, 0x98, 0x72]).copy(out, at); // 左腕 in Shift_JIS
    at += 15;
    out.writeUInt32LE(0, at);
    at += 4 + 12; // frame, offset 0
    for (const v of ARM_TURN) (out.writeFloatLE(v, at), (at += 4));
    for (let i = 0; i < 64; i++) out[at + i] = i % 8 < 4 ? 20 : 107;
    return out; // the counts after it (morphs, camera, light, shadow, IK) are all 0
}

/** A camera-only .vmd (dances ship one beside the dance): no bones, no expressions, camera keys [frame, distance] */
function cameraVmd(keys = [[0, -45], [90, -45]]) {
    const out = Buffer.alloc(30 + 20 + 4 * 3 + keys.length * 61 + 4 * 3);
    out.write("Vocaloid Motion Data 0002", 0, "latin1");
    let at = 58;
    out.writeUInt32LE(keys.length, at);
    at += 4;
    for (const [frame, distance] of keys) {
        out.writeUInt32LE(frame, at);
        out.writeFloatLE(distance, at + 4);
        out.writeFloatLE(10, at + 12);
        for (let i = 0; i < 24; i++) out[at + 32 + i] = i % 4 < 2 ? 20 : 107;
        out.writeUInt32LE(30, at + 56);
        at += 61;
    }
    return out;
}

/** A face (lip-sync) .vmd: only the expression あ, opening over the first second */
function faceVmd() {
    const out = Buffer.alloc(30 + 20 + 4 + 4 + 2 * 23 + 4 * 4);
    out.write("Vocaloid Motion Data 0002", 0, "latin1");
    let at = 54;
    out.writeUInt32LE(2, at);
    at += 4;
    for (const [frame, weight] of [[0, 0], [30, 1]]) {
        Buffer.from([0x82, 0xa0]).copy(out, at); // あ in Shift_JIS
        out.writeUInt32LE(frame, at + 15);
        out.writeFloatLE(weight, at + 19);
        at += 23;
    }
    return out;
}

const SJIS = {
    センター: [0x83, 0x5a, 0x83, 0x93, 0x83, 0x5e, 0x81, 0x5b],
    左腕: [0x8d, 0xb6, 0x98, 0x72],
    左足ＩＫ: [0x8d, 0xb6, 0x91, 0xab, 0x82, 0x68, 0x82, 0x6a],
    右足ＩＫ: [0x89, 0x45, 0x91, 0xab, 0x82, 0x68, 0x82, 0x6a]
};

/** A dance that walks her `x` units to the side over two seconds (centre and both feet), and stays there a second */
function walkVmd(x) {
    const keys = ["センター", "左足ＩＫ", "右足ＩＫ"].flatMap((name) => [
        [name, 0, [0, 0, 0]],
        [name, 60, [x, 0, 0]],
        [name, 90, [x, 0, 0]]
    ]);
    const out = Buffer.alloc(30 + 20 + 4 + keys.length * 111 + 4 * 5);
    out.write("Vocaloid Motion Data 0002", 0, "latin1");
    let at = 50;
    out.writeUInt32LE(keys.length, at);
    at += 4;
    for (const [name, frame, p] of keys) {
        Buffer.from(SJIS[name]).copy(out, at);
        out.writeUInt32LE(frame, at + 15);
        p.forEach((v, i) => out.writeFloatLE(v, at + 19 + i * 4));
        REST.forEach((v, i) => out.writeFloatLE(v, at + 31 + i * 4));
        for (let i = 0; i < 64; i++) out[at + 47 + i] = i % 8 < 4 ? 20 : 107;
        at += 111;
    }
    return out;
}

/** One dancer's .vmd of a dance for two: センター keeps her at her side (x), 左腕 comes down over two seconds */
function dancerVmd(x) {
    const keys = [
        ["センター", 0, [x, 0, 0], REST],
        ["センター", 60, [x, 0, 0], REST],
        ["左腕", 0, [0, 0, 0], ARM_TURN],
        ["左腕", 60, [0, 0, 0], REST]
    ];
    const out = Buffer.alloc(30 + 20 + 4 + keys.length * 111 + 4 * 5);
    out.write("Vocaloid Motion Data 0002", 0, "latin1");
    let at = 50;
    out.writeUInt32LE(keys.length, at);
    at += 4;
    for (const [name, frame, p, q] of keys) {
        Buffer.from(SJIS[name]).copy(out, at);
        out.writeUInt32LE(frame, at + 15);
        p.forEach((v, i) => out.writeFloatLE(v, at + 19 + i * 4));
        q.forEach((v, i) => out.writeFloatLE(v, at + 31 + i * 4));
        for (let i = 0; i < 64; i++) out[at + 47 + i] = i % 8 < 4 ? 20 : 107;
        at += 111;
    }
    return out;
}

/** A .zip of these files, stored (not compressed), names in UTF-8 */
function zipOf(files) {
    const parts = [];
    const central = [];
    let offset = 0;
    for (const [name, data] of Object.entries(files)) {
        const n = Buffer.from(name, "utf8");
        const crc = crc32(data);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(10, 4);
        local.writeUInt16LE(0x800, 6);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(n.length, 26);
        const cd = Buffer.alloc(46);
        cd.writeUInt32LE(0x02014b50, 0);
        cd.writeUInt16LE(10, 4);
        cd.writeUInt16LE(10, 6);
        cd.writeUInt16LE(0x800, 8);
        cd.writeUInt32LE(crc, 16);
        cd.writeUInt32LE(data.length, 20);
        cd.writeUInt32LE(data.length, 24);
        cd.writeUInt16LE(n.length, 28);
        cd.writeUInt32LE(offset, 42);
        parts.push(local, n, data);
        central.push(cd, n);
        offset += 30 + n.length + data.length;
    }
    const cd = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(central.length / 2, 8);
    end.writeUInt16LE(central.length / 2, 10);
    end.writeUInt32LE(cd.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...parts, cd, end]);
}

/** A few seconds of a quiet tone, as a WAV */
function wav(seconds) {
    const rate = 8000;
    const n = Math.round(seconds * rate);
    const out = Buffer.alloc(44 + n * 2);
    out.write("RIFF", 0, "latin1");
    out.writeUInt32LE(36 + n * 2, 4);
    out.write("WAVEfmt ", 8, "latin1");
    out.writeUInt32LE(16, 16);
    out.writeUInt16LE(1, 20);
    out.writeUInt16LE(1, 22);
    out.writeUInt32LE(rate, 24);
    out.writeUInt32LE(rate * 2, 28);
    out.writeUInt16LE(2, 32);
    out.writeUInt16LE(16, 34);
    out.write("data", 36, "latin1");
    out.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) out.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 440) * 600), 44 + i * 2);
    return out;
}

/** @param {{ run: any, check: (ok: boolean, m: string) => void, sleep: (ms: number) => Promise<void>, workshopDir: string, searchDir: string, settingsFile: string, modelPath: string, litePath: string, sheerPath: string, shots?: string, armAngle: (pet: any) => Promise<number>, readConfig: () => any }} t */
export async function workshopSmoke(t) {
    const { run, check, sleep, workshopDir, settingsFile, modelPath, litePath, shots } = t;
    const petArm = await t.armAngle(run.pet);

    const opened = run.app.waitForEvent("window");
    await run.app.evaluate(() => globalThis.__phrolovaMain.openWorkshop());
    const ws = await opened;
    run.watch(ws, "workshop");
    await ws.waitForFunction(() => window.__workshop?.ready && window.__workshop.rig, null, { timeout: 90_000 });
    await ws.setViewportSize({ width: 1400, height: 900 }).catch(() => {});
    await sleep(3000);

    const pose = () => ws.evaluate(() => JSON.parse(JSON.stringify(window.__workshop.editor.pose)));
    const boneR = async (name) => (await pose()).bones[name]?.r ?? REST;
    const clickAt = async (x, y) => {
        await ws.mouse.move(x, y);
        await ws.mouse.down();
        await ws.mouse.up();
    };
    const click = async (locator) => {
        // a row may be drawn anew just as it is found (the timeline redraws after each change): find it again
        for (let tries = 1; ; tries++) {
            try {
                await locator.scrollIntoViewIfNeeded();
                const box = await locator.boundingBox();
                if (!box) throw new Error("Element is not attached to the DOM");
                const c = center(box);
                await clickAt(c.x, c.y);
                return;
            } catch (e) {
                if (tries >= 4 || !/not attached|detached/i.test(String(e?.message ?? e))) throw e;
                await sleep(300);
            }
        }
    };
    /** Press at `from`, move through `points` a little at a time (the window draws ~3 frames a second here), let go */
    const drag = async (from, points) => {
        await ws.mouse.move(from.x, from.y);
        await ws.mouse.down();
        for (const p of points) {
            await ws.mouse.move(p.x, p.y, { steps: 2 });
            await sleep(60);
        }
        await ws.mouse.up();
    };
    const knee = (side) =>
        ws.evaluate((s) => {
            const r = window.__workshop.rig;
            const p = (n) => r.worldPosition(r.bone(s + n));
            const u = p("足").subtract(p("ひざ")).normalize();
            const v = p("足首").subtract(p("ひざ")).normalize();
            return (Math.acos(Math.max(-1, Math.min(1, u.x * v.x + u.y * v.y + u.z * v.z))) * 180) / Math.PI;
        }, side);
    const camera = () =>
        ws.evaluate(() => {
            const c = window.__workshop.scene.camera;
            return { radius: c.radius, minZ: c.minZ, position: c.position.asArray(), target: c.target.asArray() };
        });

    check((await ws.title()).includes("工坊"), "workshop window opens");
    check(["姿势", "动作", "预设", "截图"].every((f) => existsSync(join(workshopDir, f))), "library folders are made in the workshop folder");
    check((await ws.locator("#model-select").inputValue()) === modelPath, "it opens the model the pet wears");
    check(qAngle(await boneR("左腕"), REST) > 20, "the pose starts from the pet's arms (not the T pose)");

    // ---- a rotation ring ----
    const armBefore = await boneR("左腕");
    await click(ws.locator('#overlay circle[data-bone="左腕"]'));
    await sleep(1500);
    const ring = await ws.evaluate(() => {
        const view = document.getElementById("view").getBoundingClientRect();
        const hit = document.querySelector('#overlay polyline.ring-hit[data-axis="z"]');
        const pts = (hit?.getAttribute("points") ?? "").trim().split(/\s+/).filter(Boolean);
        return pts.map((s) => s.split(",").map(Number)).map(([x, y]) => ({ x: x + view.left, y: y + view.top }));
    });
    check(ring.length > 20, `clicking a joint shows its rotation rings (${ring.length} points)`);
    await drag(ring[4], ring.slice(5, 14));
    await sleep(400);
    const armTurned = await boneR("左腕");
    const turned = qAngle(armBefore, armTurned);
    check(turned > 30 && turned < 120, `dragging a ring turns the bone (${turned.toFixed(1)}°)`);
    await ws.keyboard.press("Control+z");
    await sleep(400);
    check(qAngle(armBefore, await boneR("左腕")) < 0.5, "⌘Z undoes the whole drag");
    await ws.keyboard.press("Control+Shift+z");
    await sleep(400);
    check(qAngle(armTurned, await boneR("左腕")) < 0.5, "⇧⌘Z redoes it");

    // ---- foot, centre, hand ----
    const kneeBefore = await knee("左");
    const foot = center(await ws.locator('[data-handle="foot-左"]').boundingBox());
    await drag(foot, Array.from({ length: 8 }, (_, i) => ({ x: foot.x + (i + 1) * 3, y: foot.y - (i + 1) * 15 })));
    await sleep(1500);
    const kneeAfter = await knee("左");
    check(kneeBefore > 175 && kneeAfter < 165, `dragging the foot up bends the knee (${kneeBefore.toFixed(0)}° → ${kneeAfter.toFixed(0)}°)`);

    const centre = center(await ws.locator('[data-handle="center"]').boundingBox());
    await drag(centre, Array.from({ length: 6 }, (_, i) => ({ x: centre.x, y: centre.y + (i + 1) * 8 })));
    await sleep(1500);
    const down = (await pose()).bones["センター"]?.t?.[1] ?? 0;
    const rightKnee = await knee("右");
    check(down < -0.5 && rightKnee < 170, `dragging the centre down lowers her and the planted leg bends (${down.toFixed(2)}, knee ${rightKnee.toFixed(0)}°)`);

    const wrist = () => ws.evaluate(() => window.__workshop.rig.worldPosition(window.__workshop.rig.bone("右手首")).asArray());
    const wristBefore = await wrist();
    const hand = center(await ws.locator('[data-handle="hand-右"]').boundingBox());
    const handTo = { x: hand.x + 48, y: hand.y - 160 };
    await drag(hand, Array.from({ length: 8 }, (_, i) => ({ x: hand.x + (i + 1) * 6, y: hand.y - (i + 1) * 20 })));
    await sleep(1500);
    const wristAfter = await wrist();
    const handNow = center(await ws.locator('[data-handle="hand-右"]').boundingBox());
    const moved = Math.hypot(...wristAfter.map((v, i) => v - wristBefore[i]));
    check(moved > 1 && Math.hypot(handNow.x - handTo.x, handNow.y - handTo.y) < 8, `the arm follows the hand handle to the mouse (wrist moved ${moved.toFixed(1)})`);
    if (shots) await ws.screenshot({ path: join(shots, "workshop-pose.png") });

    // ---- a face slider ----
    await click(ws.locator('#panel-tabs button[data-tab="face"]'));
    await sleep(500);
    const range = ws.locator('.morph-row[data-morph="笑い"] input[type=range]');
    await range.scrollIntoViewIfNeeded();
    const rb = await range.boundingBox();
    await clickAt(rb.x + rb.width * 0.75, rb.y + rb.height / 2);
    await sleep(800);
    const smile = await ws.evaluate(() => [window.__workshop.editor.pose.morphs["笑い"], window.__workshop.rig.loaded.model.morph.getMorphWeight("笑い")]);
    check(Math.abs(smile[0] - 0.75) < 0.08 && Math.abs(smile[1] - smile[0]) < 1e-3, `a face slider sets the expression (${smile.map((v) => v?.toFixed(2)).join(" / ")})`);

    // ---- save a pose, reset, open it again ----
    const saved = await pose();
    await ws.locator("#lib-name").fill("测试姿势");
    await click(ws.locator("#lib-save-btn"));
    await sleep(2500);
    const poseDir = join(workshopDir, "姿势");
    check(["测试姿势.vpd", "测试姿势.json", "测试姿势.png"].every((f) => existsSync(join(poseDir, f))), "saving a pose writes .vpd, .json and a thumbnail");
    check(readFileSync(join(poseDir, "测试姿势.vpd")).subarray(0, 23).toString("latin1") === "Vocaloid Pose Data file", "the .vpd is an MMD pose file");
    await click(ws.locator('#panel-tabs button[data-tab="pose"]'));
    await sleep(400);
    await click(ws.getByRole("button", { name: "重置全身" }));
    await sleep(400);
    check(Object.keys((await pose()).bones).length === 0, "「重置全身」 puts every bone back");
    await click(ws.locator('.lib-item[data-name="测试姿势"]'));
    await sleep(1200);
    const back = await pose();
    let worst = 0;
    for (const [n, b] of Object.entries(saved.bones)) worst = Math.max(worst, qAngle(b.r, back.bones[n]?.r ?? REST));
    const sameNames = Object.keys(back.bones).sort().join() === Object.keys(saved.bones).sort().join();
    check(sameNames && worst < 0.05 && Math.abs((back.morphs["笑い"] ?? 0) - saved.morphs["笑い"]) < 1e-3, `opening the saved pose gives it back (worst ${worst.toFixed(4)}°)`);

    // ---- timeline ----
    await click(ws.getByRole("button", { name: "重置全身" }));
    await sleep(300);
    await click(ws.locator("#tl-key"));
    await sleep(300);
    await click(ws.locator('.lib-item[data-name="测试姿势"]'));
    await sleep(900);
    await click(ws.locator("#tl-key"));
    await sleep(300);
    const keys = await ws.evaluate(() => window.__workshop.cast.selected.member.timeline.keys.map((k) => k.frame));
    check(keys.join() === "0,30", `two keyframes, one second apart (${keys.join(", ")})`);
    const track = await ws.locator("#tl-track").boundingBox();
    const span = await ws.evaluate(() => window.__workshop.timeline.span());
    await clickAt(track.x + (15 / span) * track.width, track.y + track.height / 2);
    await sleep(900);
    const full = qAngle(saved.bones["左腕"].r, REST);
    const mid = qAngle((await pose()).bones["左腕"]?.r ?? REST, REST);
    check(mid > full * 0.3 && mid < full * 0.7, `scrubbing to the middle shows an in-between pose (${mid.toFixed(1)}° of ${full.toFixed(1)}°)`);
    await click(ws.locator("#tl-play"));
    await sleep(2500);
    const playing = await ws.evaluate(() => [window.__workshop.timeline.playing, window.__workshop.rig.playing, window.__workshop.scene.runtime.currentFrameTime]);
    check(playing[0] && playing[1] && playing[2] > 30, `▶ plays the motion (at frame ${playing[2].toFixed(0)})`);
    await click(ws.locator("#tl-play"));
    await sleep(500);
    check(!(await ws.evaluate(() => window.__workshop.rig.playing)), "pausing goes back to editing");

    await click(ws.locator('#lib-tabs button[data-kind="motion"]'));
    await sleep(500);
    await ws.locator("#lib-name").fill("测试动作");
    await click(ws.locator("#lib-save-btn"));
    await sleep(2500);
    const motionDir = join(workshopDir, "动作");
    check(["测试动作.vmd", "测试动作.json"].every((f) => existsSync(join(motionDir, f))), "saving a motion writes .vmd and .json");
    check(readFileSync(join(motionDir, "测试动作.vmd")).subarray(0, 25).toString("latin1") === "Vocaloid Motion Data 0002", "the .vmd is an MMD motion file");

    // a motion made elsewhere: no .json beside it
    copyFileSync(join(motionDir, "测试动作.vmd"), join(motionDir, "别处的动作.vmd"));
    await ws.evaluate(() => window.__workshop.library.refresh());
    await sleep(800);
    await click(ws.locator('.lib-item[data-name="别处的动作"]'));
    await sleep(2500);
    const file = await ws.evaluate(() => [window.__workshop.timeline.fileMotion?.name ?? null, window.__workshop.timeline.playing, window.__workshop.cast.selected.member.timeline.keys.length]);
    check(file[0] === "别处的动作" && file[1] && file[2] === 2, "a .vmd made elsewhere plays as it is (the keyframes being made are kept)");
    await click(ws.locator("#tl-take"));
    await sleep(800);
    const taken = await ws.evaluate(() => [window.__workshop.timeline.fileMotion, window.__workshop.rig.playing, Object.keys(window.__workshop.editor.pose.bones).length]);
    check(taken[0] === null && !taken[1] && taken[2] > 0, "「取出这一帧」 hands that frame's pose over to be edited");

    // ---- downloads: a folder dropped into 姿势, a one-frame .vmd pose in it, a camera-only .vmd ----
    mkdirSync(join(workshopDir, "姿势", "网上的姿势包", "__MACOSX"), { recursive: true });
    writeFileSync(join(workshopDir, "姿势", "网上的姿势包", "01.vmd"), oneFrameVmd());
    writeFileSync(join(workshopDir, "姿势", "网上的姿势包", "02.vmd"), oneFrameVmd());
    writeFileSync(join(workshopDir, "姿势", "网上的姿势包", "__MACOSX", "._01.vmd"), "x");
    writeFileSync(join(motionDir, "镜头.vmd"), cameraVmd());
    await click(ws.locator('#lib-tabs button[data-kind="pose"]'));
    await sleep(1000);
    check((await ws.locator('.lib-folder[data-path="网上的姿势包"]', { hasText: "网上的姿势包" }).count()) === 1 && (await ws.locator('.lib-item[data-file="网上的姿势包/01.vmd"]').count()) === 0, "a folder dropped into 姿势 shows as a folder, not as one long list");
    await click(ws.locator('.lib-folder[data-path="网上的姿势包"]'));
    await sleep(800);
    check((await ws.locator('.lib-item[data-file="网上的姿势包/01.vmd"]').count()) === 1 && (await ws.locator("#lib-path .crumb.here", { hasText: "网上的姿势包" }).count()) === 1, "clicking the folder shows what is in it, with a path bar");
    await click(ws.locator('.lib-item[data-file="网上的姿势包/01.vmd"]'));
    await sleep(3500);
    const fromVmd = await ws.evaluate(() => [window.__workshop.timeline.fileMotion, window.__workshop.rig.playing, window.__workshop.editor.pose.bones["左腕"]?.r ?? null]);
    check(fromVmd[0] === null && !fromVmd[1] && !!fromVmd[2] && qAngle(fromVmd[2], ARM_TURN) < 0.5, "a one-frame .vmd opens as a pose to edit, not as a motion");
    check(existsSync(join(workshopDir, "姿势", "网上的姿势包", "01.png")), "a pose from elsewhere gets a picture the first time it is opened");

    // ---- a big pack: folders inside folders, a pack's own .jpg pictures, found by name, back up the path bar ----
    const pack = join(workshopDir, "姿势", "网上的姿势包", "大合集");
    for (const kind of ["站", "坐", "躺"]) mkdirSync(join(pack, kind), { recursive: true });
    const picture = readFileSync(join(workshopDir, "姿势", "网上的姿势包", "01.png"));
    for (let i = 1; i <= 120; i++) {
        writeFileSync(join(pack, "站", `Stand ${i}.vmd`), oneFrameVmd());
        writeFileSync(join(pack, "站", `Stand ${i}.jpg`), picture); // Chromium reads it by its bytes, whatever the name
    }
    writeFileSync(join(pack, "坐", "Sit 1.vmd"), oneFrameVmd());
    writeFileSync(join(pack, "躺", "Lie 1.vmd"), oneFrameVmd());
    await ws.evaluate(() => window.__workshop.library.refresh());
    await sleep(1000);
    check((await ws.locator('.lib-folder[data-path="网上的姿势包/大合集"] .count').textContent()).includes(" 122 "), "a folder shows how many poses are in it, all the way down");
    await click(ws.locator('.lib-folder[data-path="网上的姿势包/大合集"]'));
    await sleep(600);
    await click(ws.locator('.lib-folder[data-path="网上的姿势包/大合集/站"]'));
    await sleep(1500);
    const pics = await ws.evaluate(() => {
        const items = [...document.querySelectorAll("#lib-items .lib-item")];
        const withPic = items.filter((n) => n.querySelector(".thumb").style.backgroundImage.startsWith('url("data:image'));
        return [items.length, withPic.length];
    });
    check(pics[0] === 120 && pics[1] > 0 && pics[1] < 120, `pictures load for what is in view first (${pics[1]} of ${pics[0]})`);
    check(!(await ws.locator("#lib-filter").isHidden()), "a big folder gets a find box");
    await ws.locator("#lib-filter").fill("Stand 11");
    await sleep(300);
    check((await ws.locator("#lib-items .lib-item").count()) === 11, "the find box keeps the ones whose name has it (Stand 11, 110–119)");
    if (shots) await ws.screenshot({ path: join(shots, "workshop-library-folders.png") });
    await click(ws.locator('#lib-path .crumb[title="回到「姿势」"]'));
    await sleep(800);
    check((await ws.locator("#lib-path").isHidden()) && (await ws.locator('.lib-folder[data-path="网上的姿势包"]').count()) === 1, "the path bar goes back to the top");
    await click(ws.locator('#lib-tabs button[data-kind="motion"]'));
    await sleep(600);
    await click(ws.locator('#lib-tabs button[data-kind="pose"]'));
    await sleep(600);
    await click(ws.locator('#lib-tabs button[data-kind="motion"]'));
    await sleep(1000);
    await click(ws.locator('.lib-item[data-name="镜头"]'));
    await sleep(1500);
    const cam = await ws.evaluate(() => {
        const w = window.__workshop;
        return { file: w.timeline.fileMotion, playing: w.rig.playing, camera: w.media.camera?.name ?? null, following: w.media.following, active: w.scene.scene.activeCamera?.name };
    });
    check(cam.file === null && !cam.playing && cam.camera === "镜头" && cam.following && cam.active === "dance-camera", "a camera-only .vmd becomes the stage's camera: the view follows it, no one moves");
    check(await ws.locator('#tl-labels .tl-label[data-media="camera"] input[data-act="follow"]').isChecked(), "the timeline gets a 镜头 row with 跟镜头 on");
    check(qAngle(await boneR("左腕"), ARM_TURN) < 0.5, "…and the pose being edited is left as it was");

    // ---- zoom without limit ----
    const view = await ws.locator("#scene").boundingBox();
    await click(ws.locator('#toolbar [data-frame="full"]'));
    await sleep(800);
    const handed = await ws.evaluate(() => [window.__workshop.media.following, window.__workshop.scene.scene.activeCamera?.name]);
    check(!handed[0] && handed[1] === "camera" && !(await ws.locator('#tl-labels .tl-label[data-media="camera"] input[data-act="follow"]').isChecked()), "「全身」 takes the view back from the dance's camera");
    await ws.mouse.move(view.x + view.width / 2, view.y + view.height * 0.3);
    for (let i = 0; i < 50; i++) await ws.mouse.wheel(0, -100);
    await sleep(800);
    const close = await camera();
    check(close.radius < 0.05 && close.minZ < close.radius, `50 wheel steps zoom right in (distance ${close.radius.toFixed(4)}, near plane ${close.minZ.toFixed(5)})`);
    check(close.position[2] < 0, "zooming in stops short of her surface instead of going through");
    await click(ws.locator('#toolbar [data-frame="full"]'));
    await sleep(800);
    check((await camera()).radius > 10, "「全身」 frames her again");
    await click(ws.locator('#tl-labels .tl-label[data-media="camera"] button[data-act="remove"]'));
    await sleep(500);
    check((await ws.evaluate(() => !window.__workshop.media.camera)) && (await ws.locator("#tl-labels .tl-label[data-media]").count()) === 0, "× takes the camera away (its row goes)");

    // ---- transparent screenshot ----
    await click(ws.locator('#panel-tabs button[data-tab="light"]'));
    await sleep(500);
    await ws.getByText("透明（格子").click();
    await sleep(800);
    check(await ws.locator("#view.checker").count() === 1, "a transparent background shows the checkerboard");
    await click(ws.locator("#shot"));
    await sleep(4000);
    const shotFiles = readdirSync(join(workshopDir, "截图")).filter((f) => f.endsWith(".png"));
    check(shotFiles.length === 1, `the screenshot is saved (${shotFiles.join(", ")})`);
    if (shotFiles.length) {
        const alpha = await run.app.evaluate(({ nativeImage }, path) => {
            const img = nativeImage.createFromPath(path);
            const bmp = img.toBitmap();
            let clear = 0;
            let solid = 0;
            for (let i = 3; i < bmp.length; i += 4) {
                if (bmp[i] < 10) clear++;
                else if (bmp[i] > 245) solid++;
            }
            return { size: img.getSize(), clear, solid, total: bmp.length / 4 };
        }, join(workshopDir, "截图", shotFiles[0]));
        check(alpha.clear > alpha.total * 0.5 && alpha.solid > alpha.total * 0.01, `the screenshot PNG is see-through around her (${((alpha.clear / alpha.total) * 100).toFixed(0)}% clear)`);
        check(Math.abs(alpha.size.width - view.width * 2) <= 2, `the screenshot is 2× the view (${alpha.size.width}×${alpha.size.height})`);
    }

    // ---- looks: lights and rendering in one click ----
    await click(ws.locator('#panel-tabs button[data-tab="render"]'));
    await sleep(500);
    const lookState = () =>
        ws.evaluate(() => {
            const w = window.__workshop;
            const s = w.scene;
            // the test model's 目 material, like real eyes, takes no self-shadow, so it keeps its own toon and stays unshaded
            const eye = (m) => m?.name === "目";
            const meshes = [s.models[0].mesh, ...s.models[0].mesh.getChildMeshes(false)];
            const mats = s.models[0].materials.map((m) => m.material);
            const soft = (m) => m.toonTexture?.name === "soft-shading";
            const cc = s.scene.clearColor;
            const r = w.settings.render;
            return {
                settings: [r.shading, r.outline, r.selfShadow, r.ao, w.settings.light.backgroundColor, r.scale, r.antialias],
                ramps: mats.filter((m) => !eye(m) && soft(m)).length,
                mats: mats.filter((m) => !eye(m)).length,
                eyes: mats.filter(eye).length,
                eyeRamps: mats.filter((m) => eye(m) && soft(m)).length,
                outlines: mats.filter((m) => m.renderOutline).length,
                receive: meshes.filter((m) => !eye(m.material) && m.receiveShadows).length,
                meshes: meshes.filter((m) => !eye(m.material)).length,
                eyeReceive: meshes.filter((m) => eye(m.material) && m.receiveShadows).length,
                sunShadow: s.sun.shadowEnabled,
                post: s.camera._postProcesses.filter(Boolean).map((p) => p.name),
                prepass: !!s.scene.prePassRenderer?.enabled,
                gbuffer: !!s.scene.geometryBufferRenderer,
                clear: [cc.r, cc.g, cc.b],
                on: Array.from(document.querySelectorAll("#panel-body .btns button.on")).map((b) => b.textContent)
            };
        });
    const before = await lookState();
    await click(ws.locator("#look-soft-real"));
    await sleep(3000);
    const real = await lookState();
    check(real.settings.slice(0, 5).join() === "soft,false,true,1.2,#404040", `「柔光写实」 sets soft shading, no outline, self-shadow, creases, grey backdrop (${real.settings.join(", ")})`);
    check(real.settings.slice(5).join() === before.settings.slice(5).join(), "a look leaves resolution and anti-aliasing alone");
    check(real.ramps === real.mats && real.mats > 0, `every body material gets the soft gradient (${real.ramps} of ${real.mats})`);
    check(real.eyes > 0 && real.eyeRamps === 0 && real.eyeReceive === 0, "the eyes keep their own shading and take no shadow, as the model says (whites stay white)");
    check(real.outlines === 0, "no outlines");
    check(real.receive === real.meshes && real.sunShadow, "her body receives shadows");
    const aoAt = real.post.indexOf("ssao");
    check(aoAt >= 0 && aoAt < real.post.indexOf("imageProcessing"), `ambient occlusion runs before the colour grading (${real.post.join(" → ")})`);
    check(real.prepass && !real.gbuffer, "ambient occlusion reads the pre-pass (the scene's own depth, see-through pixels left out), not the old 16-bit geometry buffer");
    check(real.clear.every((c) => Math.abs(c - 0.0513) < 0.01), `the backdrop is the grey that was picked (linear ${real.clear.map((c) => c.toFixed(3)).join(", ")})`);
    check(real.on.includes("柔光写实"), "its button is marked");
    if (shots) await ws.screenshot({ path: join(shots, "workshop-look.png") });
    await click(ws.locator("#panel-body label.check", { hasText: /^描边$/ }));
    await sleep(800);
    const outlined = await lookState();
    check(outlined.outlines > 0 && outlined.settings[1] === true, `the 描边 box turns outlines back on (${outlined.outlines})`);
    check(!outlined.on.includes("柔光写实"), "changed after choosing it: no longer marked as that look");
    await click(ws.locator("#look-mmd"));
    await sleep(2500);
    const mmd = await lookState();
    check(mmd.ramps === 0 && mmd.settings[0] === "toon", "「MMD 原样」 gives the model its own toon textures back");
    check(mmd.receive === 0 && !mmd.post.includes("ssao") && mmd.outlines > 0, `…and takes self-shadow and ambient occlusion away (${mmd.post.join(" → ")})`);
    check(!mmd.prepass && !mmd.gbuffer, "…and the pre-pass with it: MMD 原样 draws as it always did");
    await click(ws.locator("#look-soft-real"));
    await sleep(2000);

    // ---- 物理 → 胸部晃动: the pet's per-model chest setting, here too ----
    const chestState = () =>
        ws.evaluate(() => {
            const w = window.__workshop;
            const r = w.rig;
            const c = r.loaded.chest;
            const row = [...document.querySelectorAll("#panel-body .row")].find((x) => x.textContent.startsWith("胸部晃动"));
            return {
                mode: c.mode,
                why: c.why,
                spring: !!r.chest,
                posable: c.left ? r.bone(c.left).posable : null,
                select: row?.querySelector("select")?.value ?? null,
                text: document.querySelector("#panel-body").textContent,
                arm: w.editor.pose.bones["左腕"]?.r ?? null
            };
        });
    const chest0 = await chestState();
    check(chest0.mode === "spring" && chest0.spring && chest0.select === "auto", `物理 has 胸部晃动, set to auto; the test model (no chest physics) gets the spring (${chest0.mode}, ${chest0.select})`);
    check(chest0.text.includes("现在：自动：模型没有胸部物理，用自然晃动"), "it says what moves her chest now");
    check(chest0.posable === false, "the chest bones the spring moves are not posed by hand (and stay out of saved poses)");
    const chestRow = ws.locator("#panel-body .row", { hasText: "胸部晃动" }).locator("select");
    await chestRow.scrollIntoViewIfNeeded();
    await chestRow.selectOption("off");
    await ws.waitForFunction(() => window.__workshop.rig?.loaded.chest.mode === "off", null, { timeout: 60_000 });
    await sleep(1500);
    const chestOff = await chestState();
    const petChest = t.readConfig().modelSettings ?? {};
    check(!chestOff.spring && chestOff.select === "off", "choosing 不晃 loads her again without the spring");
    check(petChest?.[modelPath]?.chest === "off", `…and saves it for the pet too (${JSON.stringify(petChest)})`);
    check(qAngle(chestOff.arm ?? REST, chest0.arm ?? REST) < 0.01, "her pose stays when she loads again");
    await ws.locator("#panel-body .row", { hasText: "胸部晃动" }).locator("select").selectOption("auto");
    await ws.waitForFunction(() => window.__workshop.rig?.loaded.chest.mode === "spring", null, { timeout: 60_000 });
    await sleep(1500);
    check((await chestState()).spring, "back to auto: the spring again");
    // she wears this model on the desktop too: the pet loaded again to pick the setting up
    await run.pet.waitForFunction(() => !!window.__phrolova?.stage?.model, null, { timeout: 60_000 });
    await sleep(2500);

    // ---- another model ----
    await click(ws.locator('#panel-tabs button[data-tab="face"]'));
    await sleep(500);
    const surprise = ws.locator('.morph-row[data-morph="惊"] input[type=range]');
    await surprise.scrollIntoViewIfNeeded();
    const sb = await surprise.boundingBox();
    await clickAt(sb.x + sb.width * 0.5, sb.y + sb.height / 2);
    await sleep(600);
    const armOnFirst = await boneR("左腕");
    await ws.locator("#model-select").selectOption(litePath);
    await ws.waitForFunction((p) => window.__workshop.rig?.loaded.path === p, litePath, { timeout: 60_000 });
    await sleep(2000);
    const missing = await ws.evaluate(() => window.__workshop.missing);
    check(qAngle(armOnFirst, await boneR("左腕")) < 0.01, "switching model keeps the pose");
    check(!!missing?.morphs.includes("惊"), `switching model lists what the new one lacks (${missing?.morphs.join("、")})`);
    const second = await lookState();
    check(second.ramps === second.mats && second.receive === second.meshes && second.eyeRamps === 0 && second.eyeReceive === 0, "the look carries over to the other model");
    await click(ws.locator('#panel-tabs button[data-tab="model"]'));
    await sleep(500);
    check((await ws.locator("#panel-body").innerText()).includes("惊"), "the 模型 tab shows what was not carried over");
    if (shots) await ws.screenshot({ path: join(shots, "workshop-model.png") });

    // ---- the pet is left alone ----
    // her breathing and sway move the arm by about a degree; the workshop turned this arm by tens of degrees
    const petNow = await t.armAngle(run.pet);
    check(Math.abs(petNow - petArm) < 4, `the pet's pose is untouched (${petArm.toFixed(1)}° → ${petNow.toFixed(1)}°)`);

    await castSmoke(t, ws, { click, clickAt, drag, sleep });
    await danceSmoke(t, ws, { click, drag, sleep });
    await groupSmoke(t, ws, { click, sleep });
    await recoverSmoke(t, ws, { click, sleep });
    await pairSmoke(t, ws, { click, sleep });
    await playEditSmoke(t, ws, { click, sleep });
    await bundleSmoke(t, ws, { click, sleep });
    await setsSmoke(t, ws, { click, sleep, dancerVmd });
    await aoSmoke(t, ws, { click, sleep });
    await sharedModelsSmoke(t, ws, { click, sleep });
    await blushSmoke(t, ws, { click, clickAt, sleep });
    return ws;
}

/**
 * The workshop's models are the pet's: 「添加模型…」 puts one in the wardrobe (and on the stage), taking it out of the
 * wardrobe takes her off the stage; 「管理…」 opens the 管理模型 window. The wardrobe ends as it began.
 */
async function sharedModelsSmoke(t, ws, { click, sleep }) {
    const { run, check, litePath } = t;
    const before = t.readConfig().models.map((m) => m.path);
    const count = () => ws.evaluate(() => window.__workshop.cast.actors.length);
    const n = await count();
    const added = join(dirname(litePath), "..", "工坊新加", "新加的模型.pmx");
    mkdirSync(dirname(added), { recursive: true });
    copyFileSync(litePath, added);
    await run.app.evaluate(({ dialog }, path) => {
        globalThis.__smokeOpenDialog ??= dialog.showOpenDialog;
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, added);
    try {
        await click(ws.locator("#cast-add"));
        await sleep(300);
        await click(ws.locator("#cast-menu button", { hasText: "添加模型…" }));
        await ws.waitForFunction((p) => window.__workshop.cast.actors.some((a) => a.member.path === p && a.rig), added, { timeout: 60_000 });
    } finally {
        await run.app.evaluate(({ dialog }) => {
            if (globalThis.__smokeOpenDialog) dialog.showOpenDialog = globalThis.__smokeOpenDialog;
        });
    }
    const models = t.readConfig().models.map((m) => m.path);
    check(models.includes(added) && (await count()) === n + 1, "「添加模型…」 in the workshop puts the model in the wardrobe (the pet's too) and on the stage");
    const options = await ws.locator("#model-select option").allInnerTexts();
    const groups = await ws.locator("#model-select optgroup").evaluateAll((gs) => gs.map((g) => g.label));
    check(!options.some((o) => o.includes("只在工坊")) && groups.at(-1) === "其他", `the model list has no 「只在工坊」 and goes by game (${groups.join(" / ")})`);
    await run.app.evaluate((_e, p) => globalThis.__phrolovaMain.removeModelsAndTrash([p], false), added);
    await ws.waitForFunction((p) => !window.__workshop.cast.actors.some((a) => a.member.path === p), added, { timeout: 10_000 });
    check((await count()) === n && existsSync(added), "taken out of the wardrobe, she leaves the stage (the others stay; the file is untouched)");
    check(JSON.stringify(t.readConfig().models.map((m) => m.path)) === JSON.stringify(before), "the wardrobe is as it was");

    const opened = run.app.waitForEvent("window");
    await click(ws.locator("#manage-models"));
    const mw = await opened;
    await mw.waitForSelector(".row.model", { timeout: 10_000 });
    check((await mw.title()) === "管理模型 · 弗洛洛" && (await mw.locator(".row.model").count()) === before.length, "「管理…」 opens 管理模型 with every model");
    await mw.close();
}

/** Turn a vector by a quaternion (in the page there is no Babylon to import, so the tests do it by hand) */
const turn = (q, v) => {
    const [x, y, z, w] = q;
    const ix = w * v[0] + y * v[2] - z * v[1];
    const iy = w * v[1] + z * v[0] - x * v[2];
    const iz = w * v[2] + x * v[1] - y * v[0];
    const iw = -x * v[0] - y * v[1] - z * v[2];
    return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x];
};
const angleBetween = (a, b) => {
    const d = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / Math.max(1e-9, Math.hypot(...a) * Math.hypot(...b));
    return (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
};

async function castSmoke(t, ws, { click, clickAt, drag, sleep }) {
    const { check, modelPath, settingsFile, shots } = t;
    const people = () =>
        ws.evaluate(() =>
            window.__workshop.cast.actors.map((a) => ({
                id: a.id,
                path: a.member.path,
                place: { ...a.member.place },
                loaded: !!a.rig,
                selected: a === window.__workshop.cast.selected,
                playing: !!a.rig?.playing,
                file: a.fileMotion?.name ?? null,
                mesh: a.rig ? a.rig.loaded.mesh.position.asArray() : null
            }))
        );

    await click(ws.locator('#panel-tabs button[data-tab="pose"]'));
    await sleep(400);
    await click(ws.locator("#cast-add"));
    await sleep(400);
    await click(ws.locator(`#cast-menu button[data-path=${JSON.stringify(modelPath)}]`));
    await ws.waitForFunction(() => window.__workshop.cast.actors.length === 2 && window.__workshop.cast.actors.every((a) => a.rig), null, { timeout: 60_000 });
    await sleep(2500);
    let cast = await people();
    const gap = Math.hypot(cast[1].place.x - cast[0].place.x, cast[1].place.z - cast[0].place.z);
    check(cast.length === 2 && cast[1].selected && gap > 5, `「＋ 加角色」 puts a second person beside the first, and she is the one being edited (${gap.toFixed(1)} apart)`);
    check(Math.abs(cast[1].mesh[0] - cast[1].place.x) < 1e-3, "her model stands on her spot");
    check((await ws.locator(".cast-chip").count()) === 2 && (await ws.locator("#tl-labels .tl-label").count()) === 2, "each one gets a chip above the view and a row on the timeline");
    check((await ws.locator("#overlay .cast-ring").count()) === 2 && (await ws.locator(".cast-name").count()) === 2, "each one gets a ring at her feet and her name over her head");

    // ---- dragging the ring moves her, the arrow turns her ----
    const ringPoints = async (id, cls) =>
        ws.evaluate(
            ([id, cls]) => {
                const view = document.getElementById("view").getBoundingClientRect();
                const node = document.querySelector(`#overlay .cast-ring[data-actor="${id}"] .${cls}`);
                const pts = (node?.getAttribute("points") ?? "").trim().split(/\s+/).filter(Boolean);
                return pts.map((s) => s.split(",").map(Number)).map(([x, y]) => ({ x: x + view.left, y: y + view.top }));
            },
            [id, cls]
        );
    const ring = await ringPoints(cast[1].id, "place-hit");
    const viewBox = await ws.locator("#scene").boundingBox();
    // the ring's right-hand side (its front may be below the view when everyone is framed)
    const front = ring.filter((p) => p.y < viewBox.y + viewBox.height - 10).reduce((a, b) => (b.x > a.x ? b : a));
    const before = cast[1].place;
    await drag(front, Array.from({ length: 8 }, (_, i) => ({ x: front.x + (i + 1) * 10, y: front.y })));
    await sleep(800);
    cast = await people();
    check(cast[1].place.x - before.x > 1 && Math.abs(cast[1].mesh[0] - cast[1].place.x) < 1e-3, `dragging the ring at her feet moves her (x ${before.x.toFixed(1)} → ${cast[1].place.x.toFixed(1)})`);
    const arrow = await ringPoints(cast[1].id, "arrow-hit");
    const arrowAt = { x: arrow.reduce((s, p) => s + p.x, 0) / arrow.length, y: arrow.reduce((s, p) => s + p.y, 0) / arrow.length };
    const feet = { x: front.x + 80, y: front.y - 20 };
    await drag(arrowAt, Array.from({ length: 6 }, (_, i) => ({ x: arrowAt.x - (i + 1) * 30, y: feet.y })));
    await sleep(800);
    cast = await people();
    check(cast[1].place.yaw < -45, `dragging the arrow turns her toward the mouse (yaw ${cast[1].place.yaw.toFixed(0)}°)`);

    // ---- line-ups ----
    await click(ws.getByRole("button", { name: "并排站" }));
    await sleep(1200);
    cast = await people();
    check(cast.every((p) => p.place.yaw === 0 && p.place.z === 0) && cast[1].place.x - cast[0].place.x > 5, "「并排站」 puts them side by side, facing the front");

    // ---- 看对方 ----
    const eyesToOther = () =>
        ws.evaluate(() => {
            const c = window.__workshop.cast;
            const me = c.selected.rig;
            const other = c.actors.find((a) => a !== c.selected).rig;
            const eyes = (r) => r.bone(r.handles.eyes) ?? r.bone(r.handles.head);
            const q = me.worldRotation(eyes(me));
            const from = me.worldPosition(eyes(me));
            const to = other.worldPosition(eyes(other));
            return { q: [q.x, q.y, q.z, q.w], d: [to.x - from.x, to.y - from.y, to.z - from.z] };
        });
    let look = await eyesToOther();
    const lookBefore = angleBetween(turn(look.q, [0, 0, -1]), look.d);
    await click(ws.locator('#panel-body button[data-gaze="other"]'));
    // the eyes turn a little each frame, and with two models and the soft look frames come slowly here
    let lookAfter = 180;
    for (let i = 0; i < 12 && lookAfter >= 20; i++) {
        await sleep(1000);
        look = await eyesToOther();
        lookAfter = angleBetween(turn(look.q, [0, 0, -1]), look.d);
    }
    check(lookBefore > 60 && lookAfter < 20, `「看对方」 turns her head and eyes to the other one (${lookBefore.toFixed(0)}° → ${lookAfter.toFixed(0)}°)`);
    await click(ws.locator('#panel-body button[data-gaze="fixed"]'));

    // ---- the other's pose ----
    const firstArm = await ws.evaluate(() => window.__workshop.cast.actors[0].member.pose.bones["左腕"]?.r ?? null);
    await click(ws.getByRole("button", { name: /的姿势抄过来$/ }).first());
    await sleep(800);
    const copied = await ws.evaluate(() => window.__workshop.editor.pose.bones["左腕"]?.r ?? null);
    check(!!firstArm && !!copied && qAngle(firstArm, copied) < 0.5, "「把她的姿势抄过来」 gives the selected one the other's pose");
    await click(ws.getByRole("button", { name: "镜像后抄过来" }).first());
    await sleep(800);
    const mirrored = await ws.evaluate(() => window.__workshop.editor.pose.bones["右腕"]?.r ?? null);
    check(!!mirrored && qAngle([firstArm[0], -firstArm[1], -firstArm[2], firstArm[3]], mirrored) < 0.5, "「镜像后抄过来」 gives it mirrored (her left arm on the right)");
    await ws.keyboard.press("Control+z");
    await sleep(400);
    check(qAngle(copied, await ws.evaluate(() => window.__workshop.editor.pose.bones["左腕"]?.r ?? [0, 0, 0, 1])) < 0.5, "⌘Z undoes the copy (her own undo history)");

    // ---- playing together: an opened motion on her, the first one's keyframes ----
    await click(ws.locator('#lib-tabs button[data-kind="motion"]'));
    await sleep(800);
    await click(ws.locator('.lib-item[data-name="别处的动作"]'));
    await sleep(2500);
    cast = await people();
    const playing = await ws.evaluate(() => window.__workshop.timeline.playing);
    check(playing && cast[1].file === "别处的动作" && cast[1].playing && cast[0].playing, "an opened motion plays on her and the other one's keyframes play along");
    await click(ws.locator("#tl-play"));
    await sleep(600);
    cast = await people();
    check(!cast[0].playing && cast[1].file === "别处的动作", "pausing: the one with keyframes goes back to editing, the opened motion stays");
    check((await ws.locator("#tl-labels .tl-label", { hasText: "别处的动作" }).count()) === 1, "her timeline row names the motion opened on her");

    // ---- face to face, the line-up is kept ----
    await click(ws.getByRole("button", { name: "面对面" }));
    await sleep(1500);
    cast = await people();
    const yaws = cast.map((p) => p.place.yaw);
    check(Math.abs(yaws[0] - 90) < 1 && Math.abs(yaws[1] + 90) < 1 && cast[0].place.x < cast[1].place.x, `「面对面」 turns them to each other (${yaws.join("°, ")}°)`);
    if (shots) await ws.screenshot({ path: join(shots, "workshop-cast.png") });
    await sleep(1500);
    const saved = JSON.parse(readFileSync(settingsFile, "utf8"));
    check(saved.cast?.length === 2 && saved.cast[1].path === modelPath && saved.selected === 1 && Math.abs(saved.cast[1].place.yaw + 90) < 1, "the line-up is saved: who, where, and who was selected");

    // ---- hiding, taking off the stage ----
    await click(ws.locator(`.cast-chip[data-actor="${cast[1].id}"] .eye`));
    await sleep(600);
    const hidden = await ws.evaluate(() => [window.__workshop.cast.visible().length, window.__workshop.cast.actors[1].rig.loaded.mesh.isEnabled()]);
    check(hidden[0] === 1 && hidden[1] === false, "👁 hides her (she stays on the stage)");
    await click(ws.locator(`.cast-chip[data-actor="${cast[1].id}"] .eye`));
    await sleep(400);
    await click(ws.locator(`.cast-chip[data-actor="${cast[1].id}"] .x`));
    await sleep(300);
    check((await people()).length === 2, "× asks first");
    await click(ws.locator(`.cast-chip[data-actor="${cast[1].id}"] .x`));
    await sleep(800);
    const left = await ws.evaluate(() => [window.__workshop.cast.actors.length, window.__workshop.scene.models.length, window.__workshop.settings.cast.length, !!window.__workshop.cast.selected?.rig]);
    check(left.join() === "1,1,1,true", "clicking × again takes her off the stage (her model is unloaded)");
}

async function danceSmoke(t, ws, { click, drag, sleep }) {
    const { check, workshopDir, shots } = t;
    // a dance as it comes from the internet: the motion, its camera, a lip-sync file and the song, in one folder
    const dir = join(workshopDir, "动作", "舞蹈包");
    mkdirSync(dir, { recursive: true });
    copyFileSync(join(workshopDir, "动作", "别处的动作.vmd"), join(dir, "dance.vmd"));
    writeFileSync(join(dir, "camera.vmd"), cameraVmd([[0, -75], [240, -40]]));
    writeFileSync(join(dir, "face.vmd"), faceVmd());
    // long enough to still be playing when it is checked against the playhead, however long opening the dance took
    writeFileSync(join(dir, "music.wav"), wav(8));
    const media = () =>
        ws.evaluate(() => {
            const w = window.__workshop;
            const m = w.media;
            const a = m.music?.audio;
            return {
                camera: m.camera?.name ?? null,
                music: m.music?.name ?? null,
                following: m.following,
                active: w.scene.scene.activeCamera?.name,
                distance: m.mmdCamera.distance,
                offset: m.offset,
                musicOn: m.musicOn,
                paused: a ? a.paused : null,
                audioTime: a ? a.currentTime : null,
                frame: w.timeline.frame,
                playing: w.timeline.playing,
                file: w.timeline.fileMotion?.name ?? null,
                faces: w.timeline.fileMotion?.faces ?? [],
                toast: document.getElementById("toast").textContent
            };
        });
    const label = (kind) => ws.locator(`#tl-labels .tl-label[data-media="${kind}"]`);
    // she faces the front, where a dance's camera starts (the line-ups above turned her)
    await ws.evaluate(() => window.__workshop.cast.setPlace(window.__workshop.cast.selected, { x: 0, z: 0, yaw: 0 }, true));

    await click(ws.locator('#lib-tabs button[data-kind="motion"]'));
    await sleep(1000);
    const card = ws.locator('.lib-item.bundle[data-bundle="舞蹈包"]');
    const marks = await card.locator(".thumb .mark").allInnerTexts();
    check(
        (await ws.locator('.lib-folder[data-path="舞蹈包"]').count()) === 0 && (await card.count()) === 1 && ["镜头", "音乐", "表情"].every((x) => marks.includes(x)),
        `a folder with one dance's files shows as one dance, marked with what is in it (${marks.join(" ")})`
    );
    await click(card);
    await sleep(2500);
    // the camera, face file and music load one after another: wait for all three (a slow run took over 2.5 s)
    await ws
        .waitForFunction(
            () => {
                const w = window.__workshop;
                return !!(w.media.camera && w.media.music && w.timeline.fileMotion?.faces?.length && w.timeline.playing && w.media.following);
            },
            null,
            { timeout: 15_000 }
        )
        .catch(() => {});
    let m = await media();
    check(m.file === "dance" && m.camera === "camera" && m.music === "music" && m.faces.join() === "face", `clicking it opens the dance with its camera, lip-sync file and music (${m.camera}, ${m.faces.join()}, ${m.music})`);
    check(m.toast.includes("一起打开了") && m.toast.includes("音乐「music」"), "…and says what came along");
    check((await label("camera").count()) === 1 && (await label("music").count()) === 1, "the timeline gets 镜头 and 音乐 rows");
    check(m.playing && m.following && m.active === "dance-camera", "it plays with the view following the dance's camera");
    const d0 = m.distance;
    // 1.5 s after a dance from elsewhere first opens, the library takes its picture (thumbLater): nothing else is drawn
    // while it is made, so the playhead waits and the music runs on until the next frame pulls it back. With software
    // rendering that takes over a second, right where these two were read at a fixed moment: wait for the state instead
    const moved = await ws
        .waitForFunction(
            (from) => {
                const d = window.__workshop.media.mmdCamera.distance;
                return Math.abs(d - from) > 0.5 ? d : false;
            },
            d0,
            { timeout: 15_000, polling: 100 }
        )
        .then((h) => h.jsonValue(), () => null);
    m = await media();
    check(moved !== null, `the camera moves with the playhead (distance ${d0.toFixed(1)} → ${(moved ?? m.distance).toFixed(1)})`);
    const together = await ws
        .waitForFunction(
            () => {
                const w = window.__workshop;
                const a = w.media.music?.audio;
                if (!a || a.paused) return false;
                return Math.abs(a.currentTime - (w.timeline.frame - w.media.offset) / 30) < 0.4 ? { music: a.currentTime, playhead: w.timeline.frame / 30 } : false;
            },
            null,
            { timeout: 15_000, polling: 100 }
        )
        .then((h) => h.jsonValue(), () => null);
    m = await media();
    check(together !== null, `the music plays with the playhead (music ${(together?.music ?? m.audioTime)?.toFixed(2)} s, playhead ${(together?.playhead ?? m.frame / 30).toFixed(2)} s)`);
    if (shots) await ws.screenshot({ path: join(shots, "workshop-dance.png") });

    // dragging the view lets go of the camera; 跟镜头 takes it again
    const view = await ws.locator("#scene").boundingBox();
    const mid = { x: view.x + view.width * 0.5, y: view.y + view.height * 0.5 };
    await drag(mid, [{ x: mid.x + 40, y: mid.y }, { x: mid.x + 80, y: mid.y + 10 }]);
    await sleep(500);
    m = await media();
    check(!m.following && m.active === "camera" && m.playing && !(await label("camera").locator('input[data-act="follow"]').isChecked()), "dragging the view while it plays lets go of the dance's camera (still playing)");
    await label("camera").locator('input[data-act="follow"]').check();
    await sleep(400);
    check((await media()).following, "「跟镜头」 follows it again");

    // moving the music: a frame at a time, or dragging its bar
    // (the rows are drawn again after each change, a frame later: wait for the new one before the next click)
    const clickRedrawn = async (locator) => {
        await locator.evaluate((el) => (el.dataset.stale = "1"));
        await click(locator);
        for (let i = 0; i < 60; i++) {
            if (await locator.evaluate((el) => !el.dataset.stale).catch(() => false)) return;
            await sleep(100);
        }
    };
    await clickRedrawn(label("music").locator('button[data-act="later"]'));
    await clickRedrawn(label("music").locator('button[data-act="later"]'));
    await sleep(300);
    check((await media()).offset === 2, "▶ moves the music one frame later each time");
    const bar = await ws.locator('#tl-keys .tl-row[data-media="music"] .tl-file').boundingBox();
    await drag({ x: bar.x + 20, y: bar.y + bar.height / 2 }, [{ x: bar.x + 90, y: bar.y + bar.height / 2 }, { x: bar.x + 170, y: bar.y + bar.height / 2 }]);
    await sleep(400);
    m = await media();
    check(m.offset > 12 && m.playing, `dragging the music's bar moves it later (${m.offset} frames), without stopping`);
    await label("music").locator('input[data-act="on"]').uncheck();
    await sleep(600);
    m = await media();
    check(m.playing && !m.musicOn && m.paused, "switching the music off silences it while the dance goes on");
    await label("music").locator('input[data-act="on"]').check();
    await sleep(800);
    await click(ws.locator("#tl-play"));
    await sleep(500);
    m = await media();
    check(!m.playing && m.paused, "pausing pauses the music too");

    // another motion: the camera and music that came with the dance go with it
    await click(ws.locator('.lib-item[data-name="别处的动作"]'));
    await sleep(2000);
    m = await media();
    check(
        m.file === "别处的动作" && !m.camera && !m.music && m.toast.includes("上一个动作带的镜头和音乐一起去掉了") && (await ws.locator("#tl-labels .tl-label[data-media]").count()) === 0,
        `another motion takes the dance's camera and music away with it, and says so (${m.camera}, ${m.music})`
    );
    if (shots) await ws.screenshot({ path: join(shots, "workshop-dance-switch.png") });
    // a camera file opened on its own (the music in its folder comes too) belongs to no dance: it stays
    await card.click({ button: "right" });
    await sleep(400);
    const menu = await ws.locator(".ctx-menu button").allInnerTexts();
    check(["打开", "选角色打开…", "看里面的文件", "当成普通文件夹"].every((x) => menu.includes(x)), `a dance's folder has a right-click menu (${menu.join(" / ")})`);
    await click(ws.locator(".ctx-menu button", { hasText: "看里面的文件" }));
    await sleep(800);
    check((await ws.locator('.lib-item[data-file="舞蹈包/camera.vmd"]').count()) === 1, "「看里面的文件」 shows its files one by one");
    await click(ws.locator('.lib-item[data-file="舞蹈包/camera.vmd"]'));
    await sleep(2000);
    await click(ws.locator('#lib-path .crumb[title="回到「动作」"]'));
    await sleep(800);
    await click(ws.locator('.lib-item[data-name="测试动作"]'));
    await sleep(1500);
    m = await media();
    check(m.file === null && m.camera === "camera" && m.music === "music", `a camera and music opened on their own stay when she changes to her own keyframes (${m.camera}, ${m.music})`);
    // a lip-sync file opened on its own goes on top of what plays (the camera and music from before stay, and it says so)
    await click(ws.locator('.lib-item[data-name="别处的动作"]'));
    await sleep(2000);
    m = await media();
    check(m.file === "别处的动作" && m.camera === "camera" && m.music === "music" && m.toast.includes("之前打开的"), "…and when another motion opens, which says they are from before");
    await ws.evaluate(() => window.__workshop.library.goTo("舞蹈包"));
    await sleep(800);
    await click(ws.locator('.lib-item[data-file="舞蹈包/face.vmd"]'));
    await sleep(2000);
    m = await media();
    check(m.file === "别处的动作" && m.faces.join() === "face" && m.toast.includes("叠在"), "a face-only .vmd goes on top of the motion playing");

    // × takes them away. The rows are drawn again a frame later, and that frame resizes the view (the timeline is a row
    // shorter), which is slow under software rendering with ambient occlusion on: wait for the rows, not a fixed time.
    const rowsGo = (selector) =>
        ws.waitForFunction((sel) => !document.querySelector(sel), selector, { timeout: 15_000, polling: 100 }).catch(() => {});
    await click(label("music").locator('button[data-act="remove"]'));
    await rowsGo('#tl-labels .tl-label[data-media="music"]');
    await click(label("camera").locator('button[data-act="remove"]'));
    await rowsGo("#tl-labels .tl-label[data-media]");
    m = await media();
    const rowsLeft = await ws.locator("#tl-labels .tl-label[data-media]").count();
    check(!m.camera && !m.music && m.active === "camera" && rowsLeft === 0, `× takes the camera and the music away (their rows go) (${m.camera}, ${m.music}, ${m.active}, ${rowsLeft} rows)`);

    // 「取出这一帧」 ends the dance: its camera and music go too
    await click(ws.locator('.lib-item[data-file="舞蹈包/dance.vmd"]'));
    await sleep(2500);
    m = await media();
    check(m.file === "dance" && m.camera === "camera" && m.music === "music", "the dance again brings its camera and music");
    await click(ws.locator("#tl-take"));
    await sleep(800);
    m = await media();
    check(m.file === null && !m.camera && !m.music && !m.following, "「取出这一帧」 ends the dance, and its camera and music go with it");
    if (m.playing) await click(ws.locator("#tl-play"));
}

async function groupSmoke(t, ws, { click, sleep }) {
    const { check, workshopDir, modelPath, shots } = t;
    // a dance for two as it comes from the internet: one file per dancer, a lip-sync file for A, the camera, the song
    const dir = join(workshopDir, "动作", "双人舞");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "dance_A.vmd"), dancerVmd(-6));
    writeFileSync(join(dir, "dance_B.vmd"), dancerVmd(6));
    writeFileSync(join(dir, "lip_A.vmd"), faceVmd());
    writeFileSync(join(dir, "camera.vmd"), cameraVmd([[0, -75], [240, -40]]));
    writeFileSync(join(dir, "music.wav"), wav(3));
    const stage = () =>
        ws.evaluate(() => {
            const w = window.__workshop;
            return {
                people: w.cast.actors.map((a) => ({
                    path: a.member.path,
                    loaded: !!a.rig,
                    file: a.fileMotion?.name ?? null,
                    faces: a.fileMotion?.faces ?? [],
                    place: { ...a.member.place },
                    hidden: a.member.hidden
                })),
                selected: w.cast.actors.indexOf(w.cast.selected),
                camera: w.media.camera?.name ?? null,
                following: w.media.following,
                music: w.media.music?.name ?? null,
                offset: w.media.offset,
                playing: w.timeline.playing,
                toast: document.getElementById("toast").textContent
            };
        });
    const assignBar = ws.locator("#lib-assign");

    // the one dance's folder (one dancer) offers nothing
    check(!(await assignBar.isVisible()), "a folder with one dancer's motion does not offer 「一键分给大家」");

    // two people on the stage, side by side
    await click(ws.locator("#cast-add"));
    await sleep(400);
    await click(ws.locator(`#cast-menu button[data-path=${JSON.stringify(modelPath)}]`));
    await ws.waitForFunction(() => window.__workshop.cast.actors.length === 2 && window.__workshop.cast.actors.every((a) => a.rig), null, { timeout: 60_000 });
    await sleep(2500);
    await click(ws.getByRole("button", { name: "并排站" }));
    await sleep(800);
    await click(ws.locator('#lib-path .crumb[title="回到「动作」"]'));
    await sleep(800);
    const duo = ws.locator('.lib-item.bundle[data-bundle="双人舞"]');
    check((await duo.locator(".thumb .mark", { hasText: "2 人" }).count()) === 1, "a folder of a dance for two shows as one dance, marked 「2 人」");
    await click(duo);
    const sheet = ws.locator('.sheet[data-sheet="dancers"]');
    await sheet.waitFor({ state: "visible", timeout: 10_000 });
    const rows = await sheet.locator(".file-row").evaluateAll((rs) => rs.map((r) => [r.dataset.part, r.querySelector("select").value]));
    const ids = await ws.evaluate(() => window.__workshop.cast.actors.map((a) => a.id));
    check(
        rows.length === 2 && rows[0][0] === "双人舞/dance_A.vmd" && rows[0][1] === `p:${ids[0]}` && rows[1][0] === "双人舞/dance_B.vmd" && rows[1][1] === `p:${ids[1]}`,
        `clicking it asks who dances which, A to the first and B to the second at first (${JSON.stringify(rows)})`
    );
    // the same person for both is refused
    await sheet.locator(".file-row").nth(1).locator("select").selectOption(`p:${ids[0]}`);
    check((await sheet.locator("button.primary").isDisabled()) && (await sheet.locator(".warn-text").innerText()).includes("同一个人"), "the same person for both files is refused");
    await sheet.locator(".file-row").nth(1).locator("select").selectOption(`p:${ids[1]}`);
    if (shots) await ws.screenshot({ path: join(shots, "workshop-bundle-dancers.png") });
    await click(sheet.locator("button.primary"));
    await ws.waitForFunction(() => window.__workshop.cast.actors.every((a) => a.fileMotion), null, { timeout: 30_000 });
    await sleep(2500);
    let s = await stage();
    check(s.people[0].file === "dance_A" && s.people[1].file === "dance_B", `A goes to the first and B to the second (${s.people.map((p) => p.file).join(", ")})`);
    check(s.people[0].faces.join() === "lip_A" && s.people[1].faces.length === 0, "A's lip-sync file goes on top of hers only");
    check(s.camera === "camera" && s.music === "music" && s.playing, "the dance's camera and music come along, and it plays");
    check(s.people.every((p) => p.place.x === 0 && p.place.z === 0), "the motions put each one at her side, so both stand at the stage's centre");
    check(s.toast.includes("分好了") && s.selected === 1, `it says who got what and keeps the one being edited (${s.toast.slice(0, 60)}…)`);
    // looking inside, 「一键分给大家」 is there as before
    await ws.evaluate(() => window.__workshop.library.goTo("双人舞"));
    await sleep(1200);
    check((await assignBar.isVisible()) && (await assignBar.innerText()).includes("2 个人的动作"), `inside it, 「一键分给大家」 is offered as before (${await assignBar.innerText()})`);
    await ws.evaluate(() => window.__workshop.library.goTo(""));
    await sleep(600);
    if (shots) await ws.screenshot({ path: join(shots, "workshop-assign.png") });

    // ---- 存组合 ----
    await ws.evaluate(() => window.__workshop.media.setOffset(-4));
    await click(ws.locator('#lib-tabs button[data-kind="combo"]'));
    await sleep(800);
    check((await ws.locator("#lib-save-btn").innerText()) === "存组合" && !(await assignBar.isVisible()), "the 组合 tab saves the stage");
    await ws.locator("#lib-name").fill("双人测试");
    await click(ws.locator("#lib-save-btn"));
    const comboDir = join(workshopDir, "组合");
    const json = join(comboDir, "双人测试.json");
    // its picture is taken first, and that is slow with software drawing (a fixed 2.5 s was not always enough on a
    // 4-core machine): wait for the files and the list instead, 20 s at most
    for (let waited = 0; waited < 20000; waited += 250) {
        const poses = existsSync(join(comboDir, "双人测试")) ? readdirSync(join(comboDir, "双人测试")).filter((n) => n.endsWith(" 姿势.vpd")).length : 0;
        let whole = false;
        try {
            whole = existsSync(json) && !!JSON.parse(readFileSync(json, "utf8"));
        } catch {
            // still being written
        }
        if (whole && poses >= 2 && existsSync(join(comboDir, "双人测试.png")) && (await ws.locator('.lib-item[data-name="双人测试"]').count()) === 1) break;
        await sleep(250);
    }
    await sleep(300);
    const saved = existsSync(json) ? JSON.parse(readFileSync(json, "utf8")) : null;
    const own = existsSync(join(comboDir, "双人测试")) ? readdirSync(join(comboDir, "双人测试")).sort() : [];
    check(!!saved && existsSync(join(comboDir, "双人测试.png")), "存组合 writes the combo and a picture of it");
    check(own.filter((n) => n.endsWith(" 姿势.vpd")).length === 2, `each one's pose is saved beside it as a .vpd (${own.join(", ")})`);
    check(
        saved?.people[0]?.dance?.at?.library === "motion" && saved.people[0].dance.at.file === "双人舞/dance_A.vmd" && saved.people[1].dance.at.file === "双人舞/dance_B.vmd",
        "it points at the dancers' files where they are in 动作 (not copied)"
    );
    check(saved?.stage?.music?.at?.file === "双人舞/music.wav" && saved.stage.camera?.name === "camera" && saved.stage.offset === -4, "…and at the camera and music, with the music's offset");
    check((await ws.locator('.lib-item[data-name="双人测试"]').count()) === 1, "it shows in the 组合 tab");

    // ---- the stage changes; opening the combo brings it all back ----
    const second = await ws.evaluate(() => window.__workshop.cast.actors[1].id);
    await click(ws.locator(`.cast-chip[data-actor="${second}"] .x`));
    await sleep(300);
    await click(ws.locator(`.cast-chip[data-actor="${second}"] .x`));
    await sleep(800);
    await ws.evaluate(() => {
        const w = window.__workshop;
        w.timeline.pause();
        w.media.clearMusic();
        w.media.clearCamera();
        w.timeline.stopFileMotion(w.cast.actors[0]);
        w.cast.setPlace(w.cast.actors[0], { x: 3, z: 2, yaw: 30 }, true);
    });
    await sleep(800);
    await click(ws.locator('.lib-item[data-name="双人测试"]'));
    await ws.waitForFunction(
        () => window.__workshop.cast.actors.length === 2 && window.__workshop.cast.actors.every((a) => a.rig && a.fileMotion) && !!window.__workshop.media.music,
        null,
        { timeout: 90_000 }
    );
    await sleep(2500);
    s = await stage();
    check(s.people.map((p) => p.file).join() === "dance_A,dance_B" && s.people[0].faces.join() === "lip_A", "opening the combo puts both back, each with her dance (and A's lip-sync)");
    const colours = await ws.evaluate(() => window.__workshop.cast.actors.map((a) => a.color));
    check(new Set(colours).size === 2, `…each in a colour of her own (${colours.join(", ")})`);
    check(s.people.every((p) => p.path === modelPath || p.path === t.litePath) && s.people.every((p) => p.place.x === 0 && p.place.z === 0), "…in their models, on their spots");
    check(s.camera === "camera" && s.music === "music" && s.offset === -4 && s.playing, `…with the camera and the music where it was moved (${s.offset} frames), playing`);
    check(existsSync(join(comboDir, "换组合之前.json")) && s.toast.includes("换组合之前"), "the stage before is kept as 「换组合之前」, and it says so");
    await sleep(1000);
    if (shots) await ws.screenshot({ path: join(shots, "workshop-combo.png") });

    // the camera and music go with the first one's dance: the second changing hers keeps them, the first changing hers does not
    await click(ws.locator('#lib-tabs button[data-kind="motion"]'));
    await ws.evaluate(() => window.__workshop.library.goTo(""));
    await sleep(800);
    await ws.evaluate(() => window.__workshop.cast.select(window.__workshop.cast.actors[1]));
    await click(ws.locator('.lib-item[data-name="别处的动作"]'));
    await sleep(2000);
    s = await stage();
    check(s.people[0].file === "dance_A" && s.people[1].file === "别处的动作" && s.camera === "camera" && s.music === "music", "with two dancing, the second one changing her motion keeps the dance's camera and music");
    await ws.evaluate(() => window.__workshop.cast.select(window.__workshop.cast.actors[0]));
    await click(ws.locator('.lib-item[data-name="别处的动作"]'));
    await sleep(2000);
    s = await stage();
    check(s.people[0].file === "别处的动作" && !s.camera && !s.music, "…the first one (whose dance brought them) changing hers takes them away");
    await click(ws.locator('#lib-tabs button[data-kind="combo"]'));
    await sleep(800);

    await click(ws.locator('.lib-item[data-name="换组合之前"]'));
    await ws.waitForFunction(() => window.__workshop.cast.actors.length === 1 && window.__workshop.cast.actors[0].rig, null, { timeout: 60_000 });
    await sleep(1500);
    s = await stage();
    check(s.people.length === 1 && s.people[0].place.x === 3 && Math.abs(s.people[0].place.yaw - 30) < 0.01 && !s.camera && !s.music, "opening 「换组合之前」 goes back to the stage as it was");
    if (s.playing) await click(ws.locator("#tl-play"));
}

/** 找回镜头和音乐: dances kept alone in 动作 get their camera and music back from where they were downloaded */
async function recoverSmoke(t, ws, { click, sleep }) {
    const { check, workshopDir, searchDir, shots } = t;
    const motions = join(workshopDir, "动作");
    // one download unzipped (its motion, camera and song), one still in its .zip; only the motions were kept in 动作
    writeFileSync(join(motions, "找回测试.vmd"), dancerVmd(2));
    writeFileSync(join(motions, "压缩包里的.vmd"), dancerVmd(3));
    const pack = join(searchDir, "某舞蹈配布");
    mkdirSync(pack, { recursive: true });
    writeFileSync(join(pack, "找回测试.vmd"), dancerVmd(2));
    writeFileSync(join(pack, "カメラ.vmd"), cameraVmd([[0, -60], [120, -30]]));
    writeFileSync(join(pack, "曲.wav"), wav(2));
    writeFileSync(join(searchDir, "另一个舞.zip"), zipOf({ "另一个舞/压缩包里的.vmd": dancerVmd(3), "另一个舞/cam.vmd": cameraVmd(), "另一个舞/song.wav": wav(2) }));
    const before = readdirSync(searchDir, { recursive: true }).sort().join();
    const report = ws.locator("#lib-report");
    const plus = async () => {
        await click(ws.locator("#lib-add"));
        await sleep(400);
        const list = await ws.locator(".ctx-menu button").allInnerTexts();
        return list;
    };

    await click(ws.locator('#lib-tabs button[data-kind="pose"]'));
    await sleep(500);
    let entries = await plus();
    check(!entries.some((e) => e.includes("找回")) && entries.some((e) => e.includes("新建文件夹")), `「找回镜头和音乐」 is not offered on the 姿势 tab (${entries.join(" / ")})`);
    await ws.keyboard.press("Escape");
    await ws.mouse.click(700, 300);
    await sleep(300);
    await click(ws.locator('#lib-tabs button[data-kind="motion"]'));
    await ws.evaluate(() => window.__workshop.library.goTo(""));
    await sleep(800);
    entries = await plus();
    const finds = entries.filter((e) => e.includes("找回"));
    check(finds.length === 2 && finds[0].includes("下载、桌面、文稿") && finds[1].includes("选一个文件夹"), `…but on the 动作 tab, in 「＋」, asking where to look (${entries.join(" / ")})`);
    await click(ws.locator(".ctx-menu button", { hasText: "下载、桌面、文稿" }));
    await report.waitFor({ state: "visible", timeout: 60_000 });
    await sleep(1500);
    const text = await report.innerText();
    check(text.includes("找回了 2 个动作的镜头和音乐"), `it reports what it found (${text.split("\n")[0]})`);
    check(text.includes("「找回测试」镜头和音乐") && text.includes("来自 downloads/某舞蹈配布") && text.includes("来自 downloads/另一个舞.zip"), "…for the unzipped download and the one still zipped, with where each came from");
    check(
        readFileSync(join(motions, "找回测试 镜头.vmd")).equals(cameraVmd([[0, -60], [120, -30]])) &&
            readFileSync(join(motions, "找回测试 音乐.wav")).equals(wav(2)) &&
            readFileSync(join(motions, "压缩包里的 镜头.vmd")).equals(cameraVmd()) &&
            existsSync(join(motions, "压缩包里的 音乐.wav")),
        "the camera and music are copied next to each motion, named after it"
    );
    check(readdirSync(searchDir, { recursive: true }).sort().join() === before, "where they came from is left as it was");
    check(!text.includes("测试动作"), "a motion made in the workshop is not looked for (it was never downloaded)");
    check(
        (await ws.locator('.lib-item[data-file="找回测试.vmd"]').count()) === 1 && (await ws.locator('.lib-item[data-file="找回测试 镜头.vmd"]').count()) === 0,
        "the copied camera is not listed on its own"
    );
    if (shots) await ws.screenshot({ path: join(shots, "workshop-recover.png") });

    // a motion the report lists opens with what was found for it
    await click(report.locator("li button", { hasText: "找回测试" }));
    await ws.waitForFunction(() => !!window.__workshop.media.music, null, { timeout: 30_000 });
    await sleep(2500);
    const m = await ws.evaluate(() => ({
        file: window.__workshop.timeline.fileMotion?.name ?? null,
        camera: window.__workshop.media.camera?.name ?? null,
        music: window.__workshop.media.music?.name ?? null,
        playing: window.__workshop.timeline.playing
    }));
    check(m.file === "找回测试" && m.camera === "找回测试 镜头" && m.music === "找回测试 音乐" && m.playing, `clicking it opens the dance with its camera and music (${m.camera}, ${m.music})`);
    if (shots) await ws.screenshot({ path: join(shots, "workshop-recover-play.png") });

    // one motion, from its right-click menu: it has them now
    await ws.locator('.lib-item[data-file="找回测试.vmd"]').click({ button: "right" });
    await sleep(400);
    await click(ws.locator(".ctx-menu button", { hasText: "找回镜头、表情和音乐" }));
    await ws.waitForFunction(() => document.querySelector("#lib-report .head span")?.textContent?.includes("不用找"), null, { timeout: 30_000 });
    check(true, "a motion's right-click menu finds just its own (and says when it has them already)");
    await click(report.locator(".head button"));
    await sleep(300);
    check(!(await report.isVisible()), "the report closes");
    await ws.evaluate(() => {
        const w = window.__workshop;
        w.timeline.pause();
        w.media.clearMusic();
        w.media.clearCamera();
        w.timeline.stopFileMotion(w.cast.actors[0]);
    });
}

/**
 * A dance that walks far: she is still drawn out there (her bounding box goes with her) and her physics starts again
 * when the dance jumps her back. 「来一次 动作」 opens with 「来一次 镜头」 beside it (named alike). 「镜头/表情/音乐…」
 * on the timeline: a face file and a song picked by hand go on the dance and are copied next to it (someone else's
 * motion is refused); the motion's right-click menu offers the same.
 */
async function pairSmoke(t, ws, { click, sleep }) {
    const { check, workshopDir, searchDir, shots } = t;
    const app = t.run.app;
    const motions = join(workshopDir, "动作");
    const state = () =>
        ws.evaluate(() => {
            const w = window.__workshop;
            const m = w.media;
            return {
                file: w.timeline.fileMotion?.name ?? null,
                faces: w.timeline.fileMotion?.faces ?? [],
                camera: m.camera?.name ?? null,
                music: m.music?.name ?? null,
                toast: document.getElementById("toast").textContent
            };
        });
    const stop = () =>
        ws.evaluate(() => {
            const w = window.__workshop;
            if (w.timeline.playing) w.timeline.pause();
            w.media.clearMusic();
            w.media.clearCamera();
            w.timeline.stopFileMotion(w.cast.actors[0]);
        });

    // ---- a dance that walks 60 units away ----
    writeFileSync(join(motions, "走远的舞.vmd"), walkVmd(60));
    await click(ws.locator('#lib-tabs button[data-kind="motion"]'));
    await ws.evaluate(() => window.__workshop.library.goTo(""));
    await sleep(800);
    await click(ws.locator('.lib-item[data-file="走远的舞.vmd"]'));
    await sleep(2000);
    await ws.evaluate(() => {
        const w = window.__workshop;
        if (w.timeline.playing) w.timeline.pause();
        w.timeline.seek(85);
    });
    await sleep(1500);
    await ws.evaluate(() => {
        const w = window.__workshop;
        const p = w.rig.worldPosition(w.rig.bone("センター"));
        w.scene.camera.target.set(p.x, p.y, p.z);
        w.scene.camera.radius = 40;
    });
    await sleep(2000);
    const far = await ws.evaluate(() => {
        const w = window.__workshop;
        // (a blush or tears overlay is hidden until her expression shows it)
        const mine = [w.rig.loaded.mesh, ...w.rig.loaded.mesh.getChildMeshes(false)].filter((m) => m.getTotalVertices() > 0 && m.isVisible);
        const active = w.scene.scene.getActiveMeshes();
        const drawn = new Set();
        for (let i = 0; i < active.length; i++) drawn.add(active.data[i]);
        const box = w.rig.loaded.bounds.current();
        return { x: w.rig.worldPosition(w.rig.bone("センター")).x, drawn: mine.filter((m) => drawn.has(m)).length, meshes: mine.length, box, jumps: w.rig.loaded.bounds.jumps };
    });
    check(far.x > 50 && far.drawn === far.meshes, `a dance that walks her ${far.x.toFixed(0)} units away: she is still drawn there (${far.drawn} of ${far.meshes} parts)`);
    check(far.box.min[0] > 40 && far.box.max[0] < 80, `…her bounding box went with her (x ${far.box.min[0].toFixed(1)} to ${far.box.max[0].toFixed(1)})`);
    if (shots) await ws.screenshot({ path: join(shots, "workshop-walk-far.png") });
    await ws.evaluate(() => window.__workshop.timeline.seek(0));
    await sleep(1500);
    const jumps = await ws.evaluate(() => window.__workshop.rig.loaded.bounds.jumps);
    check(jumps > far.jumps, `jumping back to the start, her physics starts again from there (${far.jumps} → ${jumps})`);
    await stop();
    await ws.evaluate(() => window.__workshop.cast.setPlace(window.__workshop.cast.selected, { x: 0, z: 0, yaw: 0 }, true));

    // ---- 「来一次 动作」 + 「来一次 镜头」, loose in 动作 ----
    writeFileSync(join(motions, "来一次 动作.vmd"), dancerVmd(0));
    writeFileSync(join(motions, "来一次 镜头.vmd"), cameraVmd([[0, -50], [60, -30]]));
    await ws.evaluate(() => window.__workshop.library.refresh());
    await sleep(800);
    await click(ws.locator('.lib-item[data-file="来一次 动作.vmd"]'));
    await sleep(2500);
    let m = await state();
    check(m.file === "来一次 动作" && m.camera === "来一次 镜头", `「来一次 动作」 opens with 「来一次 镜头」 beside it (${m.camera})`);

    // ---- 「镜头/表情/音乐…」: a face file and a song picked by hand ----
    const pack = join(searchDir, "Catch包");
    mkdirSync(pack, { recursive: true });
    writeFileSync(join(pack, "表情.vmd"), faceVmd());
    writeFileSync(join(pack, "歌.wav"), wav(4));
    writeFileSync(join(pack, "别人的舞.vmd"), dancerVmd(5));
    const picked = [join(pack, "表情.vmd"), join(pack, "歌.wav"), join(pack, "别人的舞.vmd")];
    await app.evaluate(({ dialog }, paths) => {
        globalThis.__smokeOpenDialog ??= dialog.showOpenDialog;
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths });
    }, picked);
    try {
        await click(ws.locator("#tl-music"));
        await ws.waitForFunction(() => (window.__workshop.timeline.fileMotion?.faces ?? []).length > 0 && !!window.__workshop.media.music, null, { timeout: 30_000 });
        await sleep(1500);
        m = await state();
        check(
            m.file === "来一次 动作" && m.faces.join() === "来一次 动作 表情" && m.music === "来一次 动作 音乐" && m.camera === "来一次 镜头",
            `「镜头/表情/音乐…」 puts the face file and the song on the dance (${m.faces.join()}, ${m.music}), its camera stays`
        );
        check(m.toast.includes("以后打开它会一起来") && m.toast.includes("「别人的舞」是人物动作"), `…keeps them for next time, and says what it could not take (${m.toast})`);
        check(
            readFileSync(join(motions, "来一次 动作 表情.vmd")).equals(faceVmd()) && readFileSync(join(motions, "来一次 动作 音乐.wav")).equals(wav(4)) && !existsSync(join(motions, "来一次 动作 镜头.vmd")),
            "the picked files are copied next to the motion, named after it"
        );
        check(readdirSync(pack).length === 3, "the picked files stay where they were");
        check((await ws.locator('.lib-item[data-file="来一次 动作 表情.vmd"]').count()) === 0, "the copied face file is not listed on its own");
        if (shots) await ws.screenshot({ path: join(shots, "workshop-attach.png") });

        // the motion's right-click menu offers it too
        await ws.locator('.lib-item[data-file="来一次 动作.vmd"]').click({ button: "right" });
        await sleep(400);
        const entries = await ws.locator(".ctx-menu button").allInnerTexts();
        check(entries.includes("配镜头、表情、音乐…") && entries.includes("找回镜头、表情和音乐"), `a motion's right-click menu offers 「配镜头、表情、音乐…」 (${entries.join(" / ")})`);
        if (shots) await ws.screenshot({ path: join(shots, "workshop-attach-menu.png") });
        await ws.mouse.click(700, 300);
        await sleep(300);
    } finally {
        await app.evaluate(({ dialog }) => {
            if (globalThis.__smokeOpenDialog) dialog.showOpenDialog = globalThis.__smokeOpenDialog;
        });
    }
    // opened again, they all come with it
    await stop();
    await click(ws.locator('.lib-item[data-file="来一次 动作.vmd"]'));
    await sleep(2500);
    m = await state();
    check(m.faces.join() === "来一次 动作 表情" && m.music === "来一次 动作 音乐" && m.camera === "来一次 镜头", "opened again, the camera, face file and song all come with it");
    await stop();
}

/** Ambient occlusion on a see-through top lying on her skin and on the inside of a skirt (on the sheer test model) */
async function aoSmoke(t, ws, { click, sleep }) {
    const { check, sheerPath, shots } = t;
    // 薄纱 lies a hair's breadth over her torso, see-through and facing inward (as linings do); 裙's inside shows from
    // below. The old geometry buffer took them as solid (and, at 16 bits, could not tell them from the skin under
    // them) and their hidden side's normal sent the occlusion behind them: both went dark, in patches
    await ws.locator("#model-select").selectOption(sheerPath);
    await ws.waitForFunction((p) => window.__workshop.rig?.loaded.path === p, sheerPath, { timeout: 60_000 });
    await click(ws.locator('#panel-tabs button[data-tab="render"]'));
    await sleep(400);
    await click(ws.locator("#look-soft-real"));
    await sleep(3000);
    const fitted = await ws.evaluate(() =>
        window.__workshop.scene.models.every((m) => m.materials.every((x) => !!x.material.pluginManager?.getPlugin("PhrolovaAoFacingNormal")))
    );
    check(fitted, "every material turns its hidden side's normal toward the camera for the ambient occlusion");
    /** Share of the view that ambient occlusion darkens by more than 15 %, from [alpha, beta, radius, target height] */
    const darkened = async ([alpha, beta, radius, y]) => {
        await ws.evaluate(
            ([alpha, beta, radius, y]) => {
                const w = window.__workshop;
                const c = w.scene.camera;
                const at = w.rig.loaded.mesh.position;
                c.alpha = alpha;
                c.beta = beta;
                c.radius = radius;
                c.target.set(at.x, y, at.z);
            },
            [alpha, beta, radius, y]
        );
        const grab = (key) =>
            ws.evaluate((key) => {
                const c = window.__workshop.scene.scene.getEngine().getRenderingCanvas();
                const out = document.createElement("canvas");
                out.width = c.width;
                out.height = c.height;
                const g = out.getContext("2d");
                g.drawImage(c, 0, 0);
                window[key] = g.getImageData(0, 0, out.width, out.height).data;
            }, key);
        const setAo = (on) =>
            ws.evaluate((on) => {
                const w = window.__workshop;
                const r = w.settings.render;
                w.scene.applyRender({ ...r, snowbreak: { ...r.snowbreak }, ao: on ? r.ao : 0 });
            }, on);
        await sleep(2500);
        await grab("__aoOn");
        await setAo(false);
        await sleep(2500);
        await grab("__aoOff");
        await setAo(true);
        await sleep(1500);
        return ws.evaluate(() => {
            const on = window.__aoOn;
            const off = window.__aoOff;
            let dark = 0;
            for (let i = 0; i < on.length; i += 4) {
                const a = on[i] + on[i + 1] + on[i + 2] + 3;
                const b = off[i] + off[i + 1] + off[i + 2] + 3;
                if (a < b * 0.85) dark++;
            }
            return dark / (on.length / 4);
        });
    };
    const top = await darkened([-Math.PI / 2, 1.5, 8, 13]);
    check(top < 0.02, `the see-through top lying on her skin does not go dark (${(top * 100).toFixed(1)} % of the view darkened)`);
    if (shots) await ws.screenshot({ path: join(shots, "workshop-ao-sheer.png") });
    const skirt = await darkened([-Math.PI / 2, 2.25, 10, 8.3]);
    check(skirt < 0.02, `nor does the inside of her skirt, seen from below (${(skirt * 100).toFixed(1)} %)`);
    if (shots) await ws.screenshot({ path: join(shots, "workshop-ao-skirt.png") });
}

/**
 * 边播边调 and 还原: while a dance is on her, the face tab and her ring still work, on top of the dance; 存进这个动作
 * keeps it beside the file and it comes back next time; 还原 takes everyone back to standing still, 撤销 brings it all back
 */
export async function playEditSmoke(t, ws, { click, sleep }) {
    const { check, workshopDir, shots } = t;
    const motions = join(workshopDir, "动作");
    writeFileSync(join(motions, "边播边调.vmd"), dancerVmd(0));
    writeFileSync(join(motions, "边播边调 表情.vmd"), faceVmd());
    writeFileSync(join(motions, "边播边调 镜头.vmd"), cameraVmd([[0, -50], [60, -30]]));
    const live = () =>
        ws.evaluate(() => {
            const w = window.__workshop;
            const a = w.cast.selected;
            const morph = w.rig.loaded.model.morph;
            return {
                file: a.fileMotion?.name ?? null,
                tweak: { ...a.tweak.morphs },
                moved: a.tweak.moved,
                place: { ...a.member.place },
                surprise: morph.getMorphWeight("困る"),
                ah: morph.getMorphWeight("あ"),
                camera: w.media.camera?.name ?? null,
                keys: a.member.timeline.keys.length,
                poseBones: Object.keys(w.editor.pose.bones).length,
                banner: document.querySelector("#panel-body .tweak-banner:not([hidden])")?.textContent ?? "",
                dots: document.querySelectorAll("#overlay circle.dot, #overlay .handle").length,
                toast: document.getElementById("toast").textContent
            };
        });
    const slide = async (morph, at) => {
        const input = ws.locator(`.morph-row[data-morph="${morph}"] input[type=range]`);
        await input.scrollIntoViewIfNeeded();
        const b = await input.boundingBox();
        await ws.mouse.click(b.x + b.width * at, b.y + b.height / 2);
        await sleep(500);
    };

    await click(ws.locator('#lib-tabs button[data-kind="motion"]'));
    await ws.evaluate(() => window.__workshop.library.refresh());
    await sleep(800);
    await click(ws.locator('.lib-item[data-file="边播边调.vmd"]'));
    await sleep(2500);
    await click(ws.locator('#panel-tabs button[data-tab="face"]'));
    await sleep(600);
    let s = await live();
    check(s.file === "边播边调" && s.banner.includes("正在播「边播边调」"), `a dance on her: the face tab says changes go on top of it (${s.banner.slice(0, 30)}…)`);

    // a face slider while it plays: on top of the dance, not into her pose
    await slide("困る", 0.7);
    await sleep(800);
    s = await live();
    check(Math.abs((s.tweak["困る"] ?? 0) - 0.7) < 0.05 && Math.abs(s.surprise - (s.tweak["困る"] ?? 0)) < 0.02, `「困る」 set while she dances shows on her (${s.surprise.toFixed(2)})`);
    check(s.file === "边播边调", "…and the dance keeps playing");
    if (t.shots) await ws.screenshot({ path: join(t.shots, "workshop-play-edit-face.png") });
    // an expression the dance itself moves (あ, from its face file): the slider wins
    await ws.evaluate(() => {
        const w = window.__workshop;
        if (w.timeline.playing) w.timeline.pause();
        w.timeline.seek(30);
    });
    await sleep(800);
    const ahDance = (await live()).ah;
    await slide("あ", 0.3);
    await sleep(800);
    s = await live();
    check(ahDance > 0.9 && Math.abs(s.ah - 0.3) < 0.05, `paused, 「あ」 set by hand takes the place of the dance's own (${ahDance.toFixed(2)} → ${s.ah.toFixed(2)})`);
    // ⌘Z goes back through the face changes made on top of it
    await click(ws.locator("#undo"));
    await sleep(800);
    s = await live();
    check(s.tweak["あ"] === undefined && s.ah > 0.9, `undo: 「あ」 follows the dance again (${s.ah.toFixed(2)})`);

    // her ring moves her while she dances; no bone dots (her pose does not show)
    await click(ws.locator('#panel-tabs button[data-tab="pose"]'));
    await sleep(600);
    s = await live();
    check(s.banner.includes("拖脚下的圈") && s.dots === 0, `the pose tab says how to move her while she dances, without bone dots (${s.dots})`);
    await ws.evaluate(() => window.__workshop.cast.setPlace(window.__workshop.cast.selected, { x: 6, z: -2, yaw: 30 }, true));
    await sleep(500);
    s = await live();
    check(s.moved && s.file === "边播边调", "moving her keeps the dance and counts as a change on top of it");
    if (t.shots) await ws.screenshot({ path: join(shots, "workshop-play-edit.png") });

    // 存进这个动作
    await click(ws.locator('#panel-tabs button[data-tab="face"]'));
    await sleep(500);
    await click(ws.locator("#panel-body .tweak-banner button", { hasText: "存进这个动作" }));
    await sleep(1200);
    const keptFile = join(motions, "边播边调 调整.json");
    const kept = existsSync(keptFile) ? JSON.parse(readFileSync(keptFile, "utf8")) : null;
    check(kept?.kind === "tweak" && Math.abs((kept.morphs?.["困る"] ?? 0) - 0.7) < 0.05 && kept.place?.x === 6 && kept.place?.yaw === 30, `「存进这个动作」 keeps it beside the file (${JSON.stringify(kept?.morphs)})`);
    check(readFileSync(join(motions, "边播边调.vmd")).equals(dancerVmd(0)), "…the motion's file is not changed");
    check((await ws.locator('.lib-item[data-file="边播边调 调整.json"]').count()) === 0, "…and the kept file is not listed");

    // opened again (from somewhere else on the stage): it comes back, and she goes where she was
    await ws.evaluate(() => {
        const w = window.__workshop;
        w.timeline.stopFileMotion(w.cast.selected);
        w.cast.setPlace(w.cast.selected, { x: 0, z: 0, yaw: 0 }, true);
    });
    await sleep(500);
    s = await live();
    check(s.file === null && Object.keys(s.tweak).length === 0 && s.surprise < 0.01, "stopping the dance takes the changes off her");
    await click(ws.locator('.lib-item[data-file="边播边调.vmd"]'));
    await sleep(2500);
    s = await live();
    check(Math.abs((s.tweak["困る"] ?? 0) - 0.7) < 0.05 && s.place.x === 6 && s.place.yaw === 30, `opened again, what was kept comes back (困る ${s.tweak["困る"]}, x ${s.place.x})`);

    // ---- 还原 ----
    await click(ws.locator("#reset-all"));
    await sleep(1200);
    s = await live();
    check(s.file === null && s.camera === null && s.keys === 0 && s.poseBones === 0 && s.surprise < 0.01, `还原: the dance, its camera and her pose are gone (${s.file}, ${s.camera})`);
    check(s.place.x === 6 && s.toast.includes("都还原了"), "…where she stands stays, and it says so with 撤销");
    if (shots) await ws.screenshot({ path: join(shots, "workshop-reset.png") });
    await click(ws.locator("#toast button", { hasText: "撤销" }));
    await sleep(2500);
    s = await live();
    check(s.file === "边播边调" && s.camera === "边播边调 镜头" && Math.abs((s.tweak["困る"] ?? 0) - 0.7) < 0.05, `撤销「还原」: the dance, its camera and the changes on top come back (${s.file}, ${s.camera})`);
    // ⌘Z right after 还原 undoes it too
    await click(ws.locator("#reset-all"));
    await sleep(1200);
    await ws.keyboard.press("Meta+z");
    await sleep(2500);
    s = await live();
    check(s.file === "边播边调", "⌘Z right after 还原 brings it back too");
    await ws.evaluate(() => {
        const w = window.__workshop;
        if (w.timeline.playing) w.timeline.pause();
        w.media.clearCamera();
        w.timeline.stopFileMotion(w.cast.selected);
        w.cast.setPlace(w.cast.selected, { x: 0, z: 0, yaw: 0 }, true);
    });
    await sleep(500);
}

/** A .vmd moving bones that no dancer has (a stage's light or a prop): 「ステージ」 turns over three seconds */
function propVmd() {
    const keys = [
        ["stage_light", 0],
        ["stage_light", 90]
    ];
    const out = Buffer.alloc(30 + 20 + 4 + keys.length * 111 + 4 * 5);
    out.write("Vocaloid Motion Data 0002", 0, "latin1");
    let at = 50;
    out.writeUInt32LE(keys.length, at);
    at += 4;
    for (const [name, frame] of keys) {
        out.write(name, at, "latin1");
        out.writeUInt32LE(frame, at + 15);
        REST.forEach((v, i) => out.writeFloatLE(v, at + 31 + i * 4));
        for (let i = 0; i < 64; i++) out[at + 47 + i] = i % 8 < 4 ? 20 : 107;
        at += 111;
    }
    return out;
}

/**
 * The library's folders: 列表 / 大图, 「＋」's 新建文件夹, dragging a motion (with its camera) into a folder,
 * 导入 MMD 项目 (each file said to be what it is, copied in as one folder that opens as one dance for two), and
 * 当成普通文件夹 / 当成一个动作.
 */
export async function bundleSmoke(t, ws, { click, sleep }) {
    const { check, workshopDir, shots } = t;
    const app = t.run.app;
    const motions = join(workshopDir, "动作");
    writeFileSync(join(motions, "拖我.vmd"), dancerVmd(1));
    writeFileSync(join(motions, "拖我 镜头.vmd"), cameraVmd());
    await click(ws.locator('#lib-tabs button[data-kind="motion"]'));
    await ws.evaluate(() => window.__workshop.library.goTo(""));
    await sleep(800);
    const listed = () => ws.locator("#lib-items").evaluate((n) => n.classList.contains("list"));

    // ---- 列表 / 大图 ----
    check(await listed(), "动作 shows as a list at first (small pictures)");
    await click(ws.locator("#lib-view"));
    await sleep(500);
    const big = await ws.locator("#lib-items .lib-item .thumb").first().boundingBox();
    check(!(await listed()) && big && big.width > 60, `「▦」 shows big pictures (${big?.width.toFixed(0)} px)`);
    await click(ws.locator("#lib-view"));
    await sleep(500);
    const small = await ws.locator("#lib-items .lib-item .thumb").first().boundingBox();
    check((await listed()) && small && small.width <= 32, `「☰」 folds them away into a list again (${small?.width.toFixed(0)} px)`);
    check((await ws.evaluate(() => localStorage.getItem("workshop.libraryView") ?? "")).includes('"motion":"list"'), "…and it is remembered");

    // ---- 「＋」 → 新建文件夹 ----
    await click(ws.locator("#lib-add"));
    await sleep(400);
    const entries = await ws.locator(".ctx-menu button").allInnerTexts();
    check(
        ["新建文件夹", "打开 .vpd / .vmd", "导入 MMD 项目文件夹", "找回镜头"].every((x) => entries.some((e) => e.includes(x))),
        `「＋」 holds what the buttons under the list did (${entries.join(" / ")})`
    );
    if (shots) await ws.screenshot({ path: join(shots, "workshop-library-plus.png") });
    await click(ws.locator(".ctx-menu button", { hasText: "新建文件夹" }));
    const ask = ws.locator('.sheet[data-sheet="name"]');
    await ask.waitFor({ state: "visible", timeout: 5000 });
    await ask.locator("input").fill("我的舞");
    await click(ask.locator("button.primary"));
    await sleep(1000);
    check(
        existsSync(join(motions, "我的舞")) && (await ws.locator('.lib-folder[data-path="我的舞"]').count()) === 1,
        `新建文件夹 makes the folder and shows it (${await ws.locator("#toast").textContent()})`
    );

    // ---- dragging a motion onto it: its copied camera goes along ----
    await ws.locator('.lib-item[data-file="拖我.vmd"]').dragTo(ws.locator('.lib-folder[data-path="我的舞"]'));
    await sleep(1200);
    check(
        existsSync(join(motions, "我的舞", "拖我.vmd")) && existsSync(join(motions, "我的舞", "拖我 镜头.vmd")) && !existsSync(join(motions, "拖我.vmd")),
        "dragging a motion onto a folder moves it there, with its camera"
    );
    check((await ws.locator('.lib-item.bundle[data-bundle="我的舞"]').count()) === 1, "…and a folder with one dance in it now shows as that dance");

    // ---- 导入 MMD 项目 ----
    const src = join(t.searchDir ?? join(workshopDir, ".."), "Catch Me 配布");
    mkdirSync(join(src, "motion"), { recursive: true });
    writeFileSync(join(src, "motion", "Catch_A.vmd"), dancerVmd(-6));
    writeFileSync(join(src, "motion", "Catch_B.vmd"), dancerVmd(6));
    writeFileSync(join(src, "motion", "表情_B.vmd"), faceVmd());
    writeFileSync(join(src, "camera.vmd"), cameraVmd([[0, -75], [240, -40]]));
    writeFileSync(join(src, "stage_light.vmd"), propVmd());
    writeFileSync(join(src, "Catch Me.wav"), wav(4));
    writeFileSync(join(src, "ReadMe.txt"), "编舞：…");
    writeFileSync(join(src, "舞台.pmx"), "pmx");
    const before = readdirSync(src, { recursive: true }).sort().join();
    await app.evaluate(({ dialog }, path) => {
        globalThis.__smokeOpenDialog ??= dialog.showOpenDialog;
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, src);
    try {
        await click(ws.locator("#lib-add"));
        await sleep(400);
        await click(ws.locator(".ctx-menu button", { hasText: "导入 MMD 项目文件夹" }));
        const sheet = ws.locator('.sheet[data-sheet="import"]');
        await sheet.waitFor({ state: "visible", timeout: 10_000 });
        const roles = Object.fromEntries(await sheet.locator(".file-row").evaluateAll((rs) => rs.map((r) => [r.dataset.rel, r.querySelector("select").value])));
        check(
            roles["motion/Catch_A.vmd"] === "body:1" &&
                roles["motion/Catch_B.vmd"] === "body:2" &&
                roles["motion/表情_B.vmd"] === "face:2" &&
                roles["camera.vmd"] === "camera" &&
                roles["stage_light.vmd"] === "scene" &&
                roles["Catch Me.wav"] === "music" &&
                roles["ReadMe.txt"] === "note" &&
                !("舞台.pmx" in roles),
            `导入 MMD 项目 lists each file with a first guess of what it is (${JSON.stringify(roles)})`
        );
        check((await sheet.locator(".sub").innerText()).includes("1 个 .pmx"), "…and says what it leaves out");
        // two files for the same 角色 is refused
        await sheet.locator('.file-row[data-rel="motion/Catch_B.vmd"] select').selectOption("body:1");
        check(await sheet.locator("button.primary").isDisabled(), "two files for the same 角色 is refused");
        await sheet.locator('.file-row[data-rel="motion/Catch_B.vmd"] select').selectOption("body:2");
        await sheet.locator('.file-row[data-rel="stage_light.vmd"] select').selectOption("prop");
        await sheet.locator("input[type=text]").fill("Catch Me");
        if (shots) await ws.screenshot({ path: join(shots, "workshop-import-project.png") });
        await click(sheet.locator("button.primary"));
        await sleep(1500);
    } finally {
        await app.evaluate(({ dialog }) => {
            if (globalThis.__smokeOpenDialog) dialog.showOpenDialog = globalThis.__smokeOpenDialog;
        });
    }
    const dest = join(motions, "Catch Me");
    const copied = existsSync(dest) ? readdirSync(dest).sort() : [];
    check(
        copied.join() === [".workshop.json", "Catch Me.wav", "Catch_A.vmd", "Catch_B.vmd", "ReadMe.txt", "camera.vmd", "stage_light.vmd", "表情_B.vmd"].sort().join(),
        `the chosen files are copied into a new folder of 动作 (${copied.join(", ")})`
    );
    check(readdirSync(src, { recursive: true }).sort().join() === before, "the downloaded folder is left as it was");
    const manifest = existsSync(join(dest, ".workshop.json")) ? JSON.parse(readFileSync(join(dest, ".workshop.json"), "utf8")) : null;
    check(manifest?.roles?.["stage_light.vmd"]?.kind === "prop" && manifest?.roles?.["表情_B.vmd"]?.person === 2, "what each file is, as chosen, is kept with it");
    const card = ws.locator('.lib-item.bundle[data-bundle="Catch Me"]');
    const marks = (await card.locator(":scope > .marks .mark").allInnerTexts()).join(" ");
    check((await card.count()) === 1 && ["2 人", "镜头", "音乐", "道具"].every((x) => marks.includes(x)), `it shows as one dance, marked with what is in it (${marks})`);
    if (shots) await ws.screenshot({ path: join(shots, "workshop-library-list.png") });

    // ---- opening it: one person on the stage, so the second file brings someone on ----
    await ws.evaluate(() => {
        const w = window.__workshop;
        if (w.timeline.playing) w.timeline.pause();
    });
    const people = await ws.evaluate(() => window.__workshop.cast.actors.length);
    await click(card);
    const dancers = ws.locator('.sheet[data-sheet="dancers"]');
    await dancers.waitFor({ state: "visible", timeout: 10_000 });
    const picks = await dancers.locator(".file-row select").evaluateAll((ss) => ss.map((s) => s.value));
    check(people === 1 && picks[0].startsWith("p:") && picks[1].startsWith("add:"), `with one person on the stage, the second file brings someone on (${picks.join(", ")})`);
    if (shots) await ws.screenshot({ path: join(shots, "workshop-bundle-choose.png") });
    await click(dancers.locator("button.primary"));
    await ws.waitForFunction(() => window.__workshop.cast.actors.length === 2 && window.__workshop.cast.actors.every((a) => a.rig && a.fileMotion), null, { timeout: 90_000 });
    await sleep(2500);
    const s = await ws.evaluate(() => {
        const w = window.__workshop;
        return {
            files: w.cast.actors.map((a) => a.fileMotion?.name ?? null),
            faces: w.cast.actors.map((a) => (a.fileMotion?.faces ?? []).join()),
            camera: w.media.camera?.name ?? null,
            music: w.media.music?.name ?? null,
            toast: document.getElementById("toast").textContent
        };
    });
    check(s.files.join() === "Catch_A,Catch_B" && s.faces.join("|") === "|表情_B", `each one dances hers, the face file on the second's (${s.files.join()}, ${s.faces.join("|")})`);
    check(s.camera === "camera" && s.music === "Catch Me", `the camera and the song come along (${s.camera}, ${s.music})`);
    check(s.toast.includes("没找到配套的模型"), `it says the prop's motion has no model to go on yet (${s.toast})`);
    if (shots) await ws.screenshot({ path: join(shots, "workshop-import-opened.png") });
    await ws.evaluate(() => {
        const w = window.__workshop;
        if (w.timeline.playing) w.timeline.pause();
    });

    // ---- 当成普通文件夹 / 当成一个动作 ----
    await card.click({ button: "right" });
    await sleep(400);
    await click(ws.locator(".ctx-menu button", { hasText: "当成普通文件夹" }));
    await sleep(1000);
    check((await ws.locator('.lib-folder[data-path="Catch Me"]').count()) === 1 && (await card.count()) === 0, "「当成普通文件夹」 shows it as a folder");
    await ws.locator('.lib-folder[data-path="Catch Me"]').click({ button: "right" });
    await sleep(400);
    await click(ws.locator(".ctx-menu button", { hasText: "当成一个动作" }));
    await sleep(1000);
    check((await card.count()) === 1, "…and 「当成一个动作」 back");
    if (shots) {
        await click(ws.locator("#lib-view"));
        await sleep(1500);
        await ws.screenshot({ path: join(shots, "workshop-library-grid.png") });
        await click(ws.locator("#lib-view"));
        await sleep(500);
    }
    // back to one person standing still, for what comes next
    await ws.evaluate(() => {
        const w = window.__workshop;
        if (w.timeline.playing) w.timeline.pause();
        w.media.clearMusic();
        w.media.clearCamera();
        for (const a of w.cast.actors) w.timeline.stopFileMotion(a);
        for (const a of w.cast.actors.slice(1)) w.cast.remove(a, true);
        w.cast.select(w.cast.actors[0]);
        w.cast.setPlace(w.cast.actors[0], { x: 0, z: 0, yaw: 0 }, true);
    });
    await sleep(1500);
}

/** Natural blushing: a model with no blush gets one that 照れ fades in; 「刷新脸红」 lists every model */
async function blushSmoke(t, ws, { click, clickAt, sleep }) {
    const { check, modelPath, readConfig, shots } = t;
    const blushNow = () =>
        ws.evaluate(() => {
            const r = window.__workshop.rig;
            const m = r.loaded.materials.find((x) => x.material.name === "頬染め(自动)");
            return { weight: r.loaded.model.morph.getMorphWeight("照れ"), alpha: m ? m.material.alpha : null, path: r.loaded.path };
        });
    await ws.evaluate((p) => window.__workshop.cast.setModel(window.__workshop.cast.actors[0], p), modelPath);
    await ws.waitForFunction(() => window.__workshop.rig, null, { timeout: 90_000 });
    await sleep(1500);
    await click(ws.locator('#panel-tabs button[data-tab="face"]'));
    await sleep(500);
    const rows = await ws.evaluate(() => ["照れ", "照れ2"].map((n) => !!document.querySelector(`.morph-row[data-morph="${n}"]`)));
    check(rows.every(Boolean), `a model with no blush gets 照れ and 照れ2 (${rows.join(", ")})`);
    const range = ws.locator('.morph-row[data-morph="照れ"] input[type=range]');
    if (await range.count()) {
        await range.scrollIntoViewIfNeeded();
        const rb = await range.boundingBox();
        await clickAt(rb.x + rb.width * 0.5, rb.y + rb.height / 2);
        await sleep(800);
        const half = await blushNow();
        check(half.alpha !== null && Math.abs(half.alpha - half.weight) < 0.02 && half.weight > 0.3 && half.weight < 0.7, `照れ halfway shows the blush half strong (weight ${half.weight?.toFixed(2)}, opacity ${half.alpha?.toFixed(2)})`);
        if (shots) await ws.screenshot({ path: join(shots, "workshop-blush-half.png") });
        await clickAt(rb.x + 1, rb.y + rb.height / 2);
        await sleep(500);
    }

    await click(ws.locator("#blush-refresh"));
    await ws.waitForFunction(() => document.querySelectorAll("#blush-card li").length > 0, null, { timeout: 120_000 });
    await sleep(1500);
    const list = await ws.evaluate(() =>
        Array.from(document.querySelectorAll("#blush-card li")).map((li) => ({
            name: li.querySelector(".name span")?.textContent,
            tag: li.querySelector(".tag")?.textContent,
            on: li.querySelector("input")?.checked
        }))
    );
    check(list.length >= 2 && list.some((r) => r.tag === "补上了红晕"), `「刷新脸红」 lists every model and what it got (${list.map((r) => `${r.name}:${r.tag}`).join(", ")})`);
    if (shots) await ws.screenshot({ path: join(shots, "workshop-blush-card.png") });

    // off for one model: it loads as it is (no 照れ), and on again
    const row = ws.locator("#blush-card li", { has: ws.locator(".tag", { hasText: "补上了红晕" }) }).first();
    const name = await row.locator(".name span").first().textContent();
    await row.locator("input").click();
    await sleep(2500);
    const offCfg = readConfig().modelSettings ?? {};
    check(Object.values(offCfg).some((x) => x.blush === false), "unticking a model keeps it off in the config");
    await ws.locator("#blush-card li", { has: ws.locator(".name span", { hasText: name }) }).locator("input").click();
    await sleep(2500);
    check(!Object.values(readConfig().modelSettings ?? {}).some((x) => x.blush === false), `ticking it again turns it back on (${name})`);
    await click(ws.locator("#blush-card .head button"));
    await sleep(300);
    check(await ws.locator("#blush-card").isHidden(), "× closes the list");
}

export { cameraVmd, dancerVmd, faceVmd, wav };
