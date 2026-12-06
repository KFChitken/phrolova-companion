// Smoke test of the workshop window (part of `npm run smoke`): driven with real mouse and keyboard events.
//   opens from the pet's menu hook, with the synthetic model and the pet's arm pose; library folders are made
//   posing: drag a rotation ring, undo / redo, drag a foot (the knee bends), the centre (she squats), a hand
//   a face slider; save a pose (.vpd + .json + .png), reset, open it again: the same pose
//   timeline: two keyframes, scrub to the middle (in-between pose), play, pause; save the motion (.vmd + .json)
//   a .vmd made elsewhere plays as it is, and 「取出这一帧」 hands its pose over to be edited
//   a download dropped into 姿势 as a folder shows under its name; a one-frame .vmd in it opens as a pose and gets a
//   picture; a camera-only .vmd says it moves no one instead of "playing"
//   zoom 50 wheel steps toward her: no limit, the near plane keeps up, the camera never goes through her
//   transparent background: the screenshot is a PNG with see-through pixels, at 2× the view
//   looks (一键效果): 柔光写实 swaps every toon texture for the soft gradient, turns on self-shadow and ambient
//   occlusion (before the colour grading), the grey backdrop is shown as picked; the 描边 box works; MMD 原样 undoes it all
//   switching to a second model keeps the pose (and the look) and lists what it lacks (惊); the pet is left alone
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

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

/** A camera-only .vmd (dances ship one beside the dance): no bones, no expressions, two camera keys */
function cameraVmd() {
    const out = Buffer.alloc(30 + 20 + 4 * 3 + 2 * 61 + 4 * 3);
    out.write("Vocaloid Motion Data 0002", 0, "latin1");
    let at = 58;
    out.writeUInt32LE(2, at);
    at += 4;
    for (const frame of [0, 90]) {
        out.writeUInt32LE(frame, at);
        out.writeFloatLE(-45, at + 4);
        out.writeFloatLE(10, at + 12);
        out.writeUInt32LE(30, at + 56);
        at += 61;
    }
    return out;
}

/** @param {{ run: any, check: (ok: boolean, m: string) => void, sleep: (ms: number) => Promise<void>, workshopDir: string, modelPath: string, litePath: string, shots?: string, armAngle: (pet: any) => Promise<number> }} t */
export async function workshopSmoke(t) {
    const { run, check, sleep, workshopDir, modelPath, litePath, shots } = t;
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
        await locator.scrollIntoViewIfNeeded();
        const c = center(await locator.boundingBox());
        await clickAt(c.x, c.y);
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
    const keys = await ws.evaluate(() => window.__workshop.settings.timeline.keys.map((k) => k.frame));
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
    const file = await ws.evaluate(() => [window.__workshop.timeline.fileMotion?.name ?? null, window.__workshop.timeline.playing, window.__workshop.settings.timeline.keys.length]);
    check(file[0] === "别处的动作" && file[1] && file[2] === 2, "a .vmd made elsewhere plays as it is (the keyframes being made are kept)");
    await click(ws.locator("#tl-take"));
    await sleep(800);
    const taken = await ws.evaluate(() => [window.__workshop.timeline.fileMotion, window.__workshop.rig.playing, Object.keys(window.__workshop.editor.pose.bones).length]);
    check(taken[0] === null && !taken[1] && taken[2] > 0, "「取出这一帧」 hands that frame's pose over to be edited");

    // ---- downloads: a folder dropped into 姿势, a one-frame .vmd pose in it, a camera-only .vmd ----
    mkdirSync(join(workshopDir, "姿势", "网上的姿势包", "__MACOSX"), { recursive: true });
    writeFileSync(join(workshopDir, "姿势", "网上的姿势包", "01.vmd"), oneFrameVmd());
    writeFileSync(join(workshopDir, "姿势", "网上的姿势包", "__MACOSX", "._01.vmd"), "x");
    writeFileSync(join(motionDir, "镜头.vmd"), cameraVmd());
    await click(ws.locator('#lib-tabs button[data-kind="pose"]'));
    await sleep(1000);
    check((await ws.locator(".lib-folder", { hasText: "网上的姿势包" }).count()) === 1 && (await ws.locator('.lib-item[data-file="网上的姿势包/01.vmd"]').count()) === 1, "a folder dropped into 姿势 shows under its name");
    await click(ws.locator('.lib-item[data-file="网上的姿势包/01.vmd"]'));
    await sleep(3500);
    const fromVmd = await ws.evaluate(() => [window.__workshop.timeline.fileMotion, window.__workshop.rig.playing, window.__workshop.editor.pose.bones["左腕"]?.r ?? null]);
    check(fromVmd[0] === null && !fromVmd[1] && !!fromVmd[2] && qAngle(fromVmd[2], ARM_TURN) < 0.5, "a one-frame .vmd opens as a pose to edit, not as a motion");
    check(existsSync(join(workshopDir, "姿势", "网上的姿势包", "01.png")), "a pose from elsewhere gets a picture the first time it is opened");
    await click(ws.locator('#lib-tabs button[data-kind="motion"]'));
    await sleep(1000);
    await click(ws.locator('.lib-item[data-name="镜头"]'));
    await sleep(1500);
    const cam = await ws.evaluate(() => [window.__workshop.timeline.fileMotion, window.__workshop.rig.playing, document.getElementById("toast").textContent]);
    check(cam[0] === null && !cam[1] && cam[2].includes("镜头动作"), "a camera-only .vmd says it moves no one instead of playing");
    check(qAngle(await boneR("左腕"), ARM_TURN) < 0.5, "…and the pose being edited is left as it was");

    // ---- zoom without limit ----
    const view = await ws.locator("#scene").boundingBox();
    await click(ws.locator('#toolbar [data-frame="full"]'));
    await sleep(800);
    await ws.mouse.move(view.x + view.width / 2, view.y + view.height * 0.3);
    for (let i = 0; i < 50; i++) await ws.mouse.wheel(0, -100);
    await sleep(800);
    const close = await camera();
    check(close.radius < 0.05 && close.minZ < close.radius, `50 wheel steps zoom right in (distance ${close.radius.toFixed(4)}, near plane ${close.minZ.toFixed(5)})`);
    check(close.position[2] < 0, "zooming in stops short of her surface instead of going through");
    await click(ws.locator('#toolbar [data-frame="full"]'));
    await sleep(800);
    check((await camera()).radius > 10, "「全身」 frames her again");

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
            const meshes = [s.current.mesh, ...s.current.mesh.getChildMeshes(false)];
            const mats = s.current.materials.map((m) => m.material);
            const cc = s.scene.clearColor;
            const r = w.settings.render;
            return {
                settings: [r.shading, r.outline, r.selfShadow, r.ao, w.settings.light.backgroundColor, r.scale, r.antialias],
                ramps: mats.filter((m) => m.toonTexture?.name === "soft-shading").length,
                mats: mats.length,
                outlines: mats.filter((m) => m.renderOutline).length,
                receive: meshes.filter((m) => m.receiveShadows).length,
                meshes: meshes.length,
                sunShadow: s.sun.shadowEnabled,
                post: s.camera._postProcesses.filter(Boolean).map((p) => p.name),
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
    check(real.ramps === real.mats && real.mats > 0, `every material gets the soft gradient (${real.ramps} of ${real.mats})`);
    check(real.outlines === 0, "no outlines");
    check(real.receive === real.meshes && real.sunShadow, "her body receives shadows");
    const aoAt = real.post.indexOf("ssao");
    check(aoAt >= 0 && aoAt < real.post.indexOf("imageProcessing"), `ambient occlusion runs before the colour grading (${real.post.join(" → ")})`);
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
    await click(ws.locator("#look-soft-real"));
    await sleep(2000);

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
    check(second.ramps === second.mats && second.receive === second.meshes, "the look carries over to the other model");
    await click(ws.locator('#panel-tabs button[data-tab="model"]'));
    await sleep(500);
    check((await ws.locator("#panel-body").innerText()).includes("惊"), "the 模型 tab shows what was not carried over");
    if (shots) await ws.screenshot({ path: join(shots, "workshop-model.png") });

    // ---- the pet is left alone ----
    // her breathing and sway move the arm by about a degree; the workshop turned this arm by tens of degrees
    const petNow = await t.armAngle(run.pet);
    check(Math.abs(petNow - petArm) < 4, `the pet's pose is untouched (${petArm.toFixed(1)}° → ${petNow.toFixed(1)}°)`);
    return ws;
}
