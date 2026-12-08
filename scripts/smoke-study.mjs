// Smoke test of a study (part of `npm run smoke`): her home as a room rendered in Blender, her drawn live at her desk.
//   a .study.json as the room opens the study page full screen instead of the walk-around home; the camera is the
//   one the picture was rendered from; she sits on the seat marked in the scene (her hips come down onto it)
//   the props in the scene are found (cup, book); a room without a pen gets one; tea: the cup leaves the desk for
//   her hand and goes back to where it was; writing: the pen is in her hand, and the chat knows what she is doing
//   focus time started from the study's timer (her life engine's focus): the clock and the chat know; 结束 ends it
//   her light comes from the scene's own lamp; 出门 closes the window
import { join } from "node:path";

import { makeTestStudy, TEST_STUDY } from "./make-test-study.mjs";

export async function studySmoke({ launch, check, sleep, configPath, writeFileSync, modelPath, work, shots }) {
    const studyPath = makeTestStudy(join(work, "study"));
    writeFileSync(
        configPath,
        JSON.stringify({ models: [{ name: "测试模型（有腿）", path: modelPath }], currentModel: modelPath, home: { rooms: [{ name: "测试书房", path: studyPath }], currentRoom: studyPath } }, null, 2)
    );
    const run = await launch({ PHROLOVA_FAKE_CHAT: "1" });
    const hooks = (fn) => run.app.evaluate((_e, body) => new Function("h", body)(globalThis.__phrolovaMain), fn);
    const opened = run.app.waitForEvent("window");
    await hooks("h.home.open()");
    const page = await opened;
    run.watch(page, "study");
    await page.waitForFunction(() => !!window.__study || document.getElementById("message")?.style.display === "block", null, { timeout: 90_000 });
    const msg = await page.evaluate(() => (window.__study ? null : document.getElementById("message").innerText));
    check(!msg, `a .study.json room opens the study page${msg ? `: ${msg}` : ""}`);
    if (msg) {
        await run.app.close();
        return;
    }
    const hs = await hooks("return h.home.test.state()");
    check(hs.open && hs.fullScreen && /study\.json$/.test(hs.room ?? ""), "the study opens full screen");
    await sleep(1500);
    await page.evaluate(() => window.__study.freeze(true));
    // her time in steps (software rendering is slow); a frame at a time so the GPU keeps up
    const run_ = (seconds, dt = 0.25) =>
        page.evaluate(
            async ([s, d]) => {
                for (let t = 0; t < s; t += d) {
                    window.__study.step(d);
                    await new Promise((r) => requestAnimationFrame(() => r()));
                }
            },
            [seconds, dt]
        );

    const cam = await page.evaluate(() => window.__study.stage.camera.position.asArray());
    check(Math.hypot(cam[0] + 15, cam[1] - 15.625, cam[2] - 25) < 0.05, `the camera is where the picture was rendered from (${cam.map((v) => v.toFixed(1)).join(", ")})`);

    await run_(1);
    const hipY = await page.evaluate(() => {
        const S = window.__study;
        const b = S.stage.model.runtimeBones.find((x) => x.name === "左足");
        const m = S.stage.mesh.getWorldMatrix();
        return b.worldMatrix[13] + m.m[13];
    });
    const seatTop = TEST_STUDY.seat[2] * 12.5;
    check(hipY > seatTop && hipY < seatTop + 3, `she sits on the seat (hips at ${hipY.toFixed(1)}, seat ${seatTop.toFixed(1)})`);

    const props = await page.evaluate(() => [...window.__study.props.props.values()].map((p) => `${p.name}${p.made ? "(made)" : ""}`).sort());
    check(props.join(",") === "book,cup,pen(made)", `her cup and book are found, and she gets a pen (${props.join(", ")})`);

    // tea: the cup in her hand a few seconds in, back on the desk at the end
    await page.evaluate(() => window.__study.start("tea", 15));
    await run_(4);
    const cupHeld = await page.evaluate(() => {
        const S = window.__study;
        const p = S.props.props.get("cup").meshes[0].position;
        return { held: S.poser.pose.cup.held, moved: Math.hypot(p.x, p.y, p.z) };
    });
    check(cupHeld.held === 1 && cupHeld.moved > 2, `she picks up her cup (moved ${cupHeld.moved.toFixed(1)})`);
    if (shots) await page.screenshot({ path: join(shots, "study-tea.png") });
    await run_(12);
    const cupBack = await page.evaluate(() => {
        const S = window.__study;
        const p = S.props.props.get("cup").meshes[0].position;
        return { activity: S.poser.activity, moved: Math.hypot(p.x, p.y, p.z) };
    });
    check(cupBack.moved < 0.01, `the cup goes back where it was (${cupBack.moved.toFixed(3)} off, now ${cupBack.activity})`);

    // writing: pen in hand, and the chat knows
    await page.evaluate(() => window.__study.start("write", 20));
    await run_(3);
    const writing = await page.evaluate(() => ({ pen: window.__study.poser.pose.pen, context: window.__study.context() }));
    check(writing.pen === 1 && writing.context.includes("写谱子"), `she writes with her pen; the chat is told (${writing.context})`);
    if (shots) await page.screenshot({ path: join(shots, "study-write.png") });

    // studying together: the timer starts her life engine's focus time
    await page.locator("#timer-btn").click();
    await page.waitForFunction(() => window.__study.clock().mode === "focus", null, { timeout: 10_000 }).catch(() => undefined);
    const focus = await page.evaluate(() => ({ mode: window.__study.clock().mode, label: document.getElementById("timer-label").textContent, context: window.__study.context() }));
    check(focus.mode === "focus" && focus.label === "专注" && focus.context.includes("专注"), `一起学习 starts focus time (${focus.label}; ${focus.context})`);
    await page.locator("#timer-btn").click();
    await page.waitForFunction(() => window.__study.clock().mode === "free", null, { timeout: 10_000 }).catch(() => undefined);
    check((await page.evaluate(() => window.__study.clock().mode)) === "free", "结束 ends it");

    const light = await page.evaluate(() => ({ key: window.__study.lights.key, n: window.__study.lights.lights.length, shadow: !!window.__study.lights.shadow, lamp: window.__study.lights.lamp?.kind ?? null }));
    check(light.key === "台灯" && light.shadow, `her light is the scene's lamp, and it casts her shadow (${light.key}, ${light.n} light(s))`);
    check(light.lamp === 0, `the stand-ins darken her shadow by the desk lamp's share of the light (lamp kind ${light.lamp})`);

    await page.evaluate(() => window.__study.freeze(false));
    const closed = page.waitForEvent("close", { timeout: 40_000 });
    await page.locator("#btn-out").click();
    await closed;
    check(run.errors.length === 0, `no renderer errors${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    await run.app.close();
}
