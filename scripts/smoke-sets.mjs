// Smoke test of the workshop's 场景道具 (part of `npm run smoke`, called from scripts/smoke-workshop.mjs):
//   the 场景道具 tab has 场景 and 道具; 「添加模型…」 copies a stage in with its texture (the download is left alone) and
//   puts it on the stage with its floor at her feet, the workshop's floor and grid making way; a small prop dropped in
//   from Finder goes into her right hand and follows it when her arm turns; 「地上」 puts it on the floor and 「右手」
//   back; both get a picture in the library; a dance whose folder has the stage's light motion plays it on the stage
//   (the light swings); 存组合 keeps the stage, the prop and the light motion, and opening it brings them back after
//   they were taken off; taking everything off brings the floor and grid back
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { makeStageMotion, makeTestMic, makeTestStage } from "./make-test-sets.mjs";

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export async function setsSmoke(t, ws, { click, sleep, dancerVmd }) {
    const { check, workshopDir, shots } = t;
    const app = t.run.app;
    const dl = join(t.searchDir ?? join(workshopDir, ".."), "舞台下载");
    const stageFile = makeTestStage(join(dl, "某舞台"));
    makeStageMotion(join(dl, "某舞台", "灯光.vmd"));
    const micFile = join(dl, "话筒", "话筒.pmx");
    makeTestMic(micFile);
    const downloaded = readdirSync(dl, { recursive: true }).sort().join();
    const setRoot = join(workshopDir, "场景道具");
    const state = () =>
        ws.evaluate(() => {
            const w = window.__workshop;
            return {
                pieces: w.sets.pieces.map((p) => ({ file: p.member.file, kind: p.member.kind, pos: p.member.pos, hold: p.member.hold, loaded: !!p.root, motion: p.motion?.name ?? null })),
                ground: w.scene.ground.isEnabled(),
                grid: w.scene.grid.isEnabled(),
                // what the floor would be with no stage, by the light settings (earlier parts of the smoke may have
                // turned the background see-through)
                floor: (w.settings.light.floor ?? true) && w.settings.light.background !== "transparent",
                gridOn: w.settings.light.floor ?? true,
                chips: document.querySelectorAll(".set-chip").length,
                toast: document.getElementById("toast").textContent
            };
        });
    await ws.evaluate(() => {
        const w = window.__workshop;
        if (w.timeline.playing) w.timeline.pause();
    });

    // ---- the tab ----
    await click(ws.locator('#lib-tabs button[data-kind="set"]'));
    await ws.evaluate(() => window.__workshop.library.goTo(""));
    await sleep(800);
    const folders = await ws.locator("#lib-items .lib-folder").evaluateAll((fs) => fs.map((f) => f.dataset.path));
    check(folders.includes("场景") && folders.includes("道具"), `「场景道具」 has a folder for stages and one for props (${folders.join(", ")})`);
    check((await ws.locator("#lib-save-btn").innerText()) === "添加模型…", "…and its button adds a model");

    // ---- 添加模型… → a stage ----
    await app.evaluate(({ dialog }, path) => {
        globalThis.__smokeOpenDialog ??= dialog.showOpenDialog;
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, stageFile);
    try {
        await click(ws.locator("#lib-save-btn"));
        await ws.waitForFunction(() => window.__workshop.sets.pieces.length === 1 && window.__workshop.sets.pieces[0].root, null, { timeout: 60_000 });
    } finally {
        await app.evaluate(({ dialog }) => {
            if (globalThis.__smokeOpenDialog) dialog.showOpenDialog = globalThis.__smokeOpenDialog;
        });
    }
    await sleep(1500);
    let s = await state();
    const stage = s.pieces[0];
    check(stage?.kind === "scene" && stage.file === "场景/某舞台/舞台.pmx", `添加模型… puts the stage in 场景 and on the stage (${JSON.stringify(stage)})`);
    check(existsSync(join(setRoot, "场景", "某舞台", "tex", "floor.bmp")), "…copied with its texture");
    check(Math.abs((stage?.pos[1] ?? 0) + 1.5) < 0.05, `its floor is put at her feet (moved ${stage?.pos[1]})`);
    check(!s.ground && !s.grid, "the workshop's own floor and grid make way for it");
    check(s.chips === 1, "it gets a chip beside the people");

    // ---- a prop dropped in from Finder: into her right hand ----
    await ws.evaluate((p) => window.__workshop.library.addSets(null, [p]), micFile);
    await ws.waitForFunction(() => window.__workshop.sets.pieces.length === 2 && window.__workshop.sets.pieces.every((p) => p.root), null, { timeout: 60_000 });
    const grip = () =>
        ws.evaluate(() => {
            const w = window.__workshop;
            const r = w.rig;
            const hand = r.worldPosition(r.bone("右手首"));
            const at = w.sets.pieces[1].root.getAbsolutePosition();
            return { hand: [hand.x, hand.y, hand.z], at: [at.x, at.y, at.z] };
        });
    // its picture for the library is taken soon after it goes on (slow here: the PNG takes a while), with it alone in
    // view: meanwhile it stays in her hand for anyone looking
    await ws.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const pictures = () => (existsSync(join(setRoot, ".thumbs")) ? readdirSync(join(setRoot, ".thumbs")).filter((n) => n.endsWith(".png")).length : 0);
    const held = [];
    for (let i = 0; i < 200 && (pictures() < 2 || held.length < 5); i++) {
        const g = await grip();
        held.push(dist(g.at, g.hand));
        await sleep(150);
    }
    const spread = Math.max(...held) - Math.min(...held);
    check(pictures() >= 2 && spread < 0.05, `while its picture is taken it stays in her hand (${held.length} looks, ${Math.min(...held).toFixed(3)}–${Math.max(...held).toFixed(3)} from her wrist)`);
    s = await state();
    const mic = s.pieces[1];
    check(mic?.kind === "prop" && mic.file === "道具/话筒/话筒.pmx" && mic.hold?.bone === "right" && mic.hold.actor === 0, `a small prop dropped in goes into her right hand (${JSON.stringify(mic)})`);
    check(readdirSync(dl, { recursive: true }).sort().join() === downloaded, "the downloads are left as they were");
    if (shots) await ws.screenshot({ path: join(shots, "workshop-sets.png") });

    const armBefore = await ws.evaluate(() => JSON.parse(JSON.stringify(window.__workshop.editor.pose.bones["右腕"]?.r ?? [0, 0, 0, 1])));
    const g0 = await grip();
    await ws.evaluate(() => window.__workshop.editor.setRotation("右腕", [0, 0, -Math.sin(0.6), Math.cos(0.6)]));
    await sleep(1000);
    const g1 = await grip();
    check(
        dist(g0.at, g1.at) > 2 && Math.abs(dist(g0.at, g0.hand) - dist(g1.at, g1.hand)) < 0.05,
        `…and goes where her hand goes (moved ${dist(g0.at, g1.at).toFixed(2)}, ${dist(g0.at, g0.hand).toFixed(3)} → ${dist(g1.at, g1.hand).toFixed(3)} from her wrist)`
    );
    await ws.evaluate((r) => window.__workshop.editor.setRotation("右腕", r), armBefore);
    await sleep(500);

    // ---- its chip: 地上 / 右手 ----
    // a piece just put on the stage is picked; Esc lets go of it first
    const tools = ws.locator("#set-tools");
    check(await tools.isVisible(), "a piece just put on the stage shows what can be done with it");
    await ws.keyboard.press("Escape");
    await sleep(400);
    check(!(await tools.isVisible()), "Esc lets go of it");
    await click(ws.locator(".set-chip", { hasText: "话筒" }));
    await sleep(500);
    check((await tools.isVisible()) && (await tools.innerText()).includes("话筒"), "clicking its chip shows what can be done with it");
    await click(tools.locator("button", { hasText: "地上" }));
    await sleep(800);
    const low = await ws.evaluate(() => {
        const p = window.__workshop.sets.pieces[1];
        return { hold: p.member.hold, bottom: p.root.getHierarchyBoundingVectors(true).min.y };
    });
    check(low.hold === null && Math.abs(low.bottom) < 0.1, `「地上」 puts it on the floor (bottom at ${low.bottom.toFixed(2)})`);
    await click(tools.locator("button", { hasText: "右手" }));
    await sleep(800);
    s = await state();
    check(s.pieces[1].hold?.bone === "right", "「右手」 puts it back in her hand");
    await click(tools.locator("button", { hasText: "完成" }));
    await sleep(400);
    check(!(await tools.isVisible()), "「完成」 lets go of it");

    // ---- pictures for the library ----
    await sleep(2500);
    const thumbs = existsSync(join(setRoot, ".thumbs")) ? readdirSync(join(setRoot, ".thumbs")).filter((n) => n.endsWith(".png")) : [];
    check(thumbs.length >= 2, `each gets a picture in 场景道具 (${thumbs.length})`);
    await ws.evaluate(() => window.__workshop.library.goTo("道具"));
    await sleep(1000);
    const card = await ws
        .locator('#lib-items .lib-item[data-name="话筒"] .thumb')
        .evaluate((n) => n.style.backgroundImage)
        .catch(() => "");
    check(card.startsWith("url("), "…shown on its card");

    // ---- a dance with the stage's light motion ----
    const danceDir = join(workshopDir, "动作", "带灯光的舞");
    mkdirSync(danceDir, { recursive: true });
    writeFileSync(join(danceDir, "dance.vmd"), dancerVmd(0));
    writeFileSync(join(danceDir, "stage_light.vmd"), readFileSync(join(dl, "某舞台", "灯光.vmd")));
    writeFileSync(
        join(danceDir, ".workshop.json"),
        JSON.stringify({ app: "phrolova-workshop", kind: "folder", version: 1, as: "bundle", roles: { "dance.vmd": { kind: "body", person: 1 }, "stage_light.vmd": { kind: "scene" } } })
    );
    await click(ws.locator('#lib-tabs button[data-kind="motion"]'));
    await ws.evaluate(() => window.__workshop.library.goTo(""));
    await sleep(1000);
    await click(ws.locator('.lib-item.bundle[data-bundle="带灯光的舞"]'));
    await ws.waitForFunction(
        () => window.__workshop.sets.pieces[0]?.motion || document.querySelector('.sheet[data-sheet="dancers"]')?.checkVisibility?.(),
        null,
        { timeout: 60_000 }
    );
    const dancers = ws.locator('.sheet[data-sheet="dancers"]');
    if (await dancers.isVisible()) await click(dancers.locator("button.primary"));
    await ws.waitForFunction(() => window.__workshop.sets.pieces[0]?.motion && window.__workshop.cast.actors[0].fileMotion, null, { timeout: 60_000 });
    await sleep(1500);
    s = await state();
    check(s.pieces[0].motion === "stage_light" && s.toast.includes("给了「某舞台」"), `the dance's light motion goes on the stage (${s.toast})`);
    const light = async (frame) => {
        await ws.evaluate((f) => {
            const w = window.__workshop;
            if (w.timeline.playing) w.timeline.pause();
            w.timeline.seek(f);
        }, frame);
        await sleep(800);
        return ws.evaluate(() => {
            const b = window.__workshop.sets.pieces[0].mmd?.model.runtimeBones.find((x) => x.name === "ライト1");
            return b ? b.worldMatrix[1] : null;
        });
    };
    const l0 = await light(0);
    const l60 = await light(60);
    check(l0 !== null && Math.abs(l0) < 0.05 && Math.abs(l60 - Math.sin((35 * Math.PI) / 180)) < 0.05, `…and the light swings with the playhead (${l0?.toFixed(2)} → ${l60?.toFixed(2)})`);
    if (shots) await ws.screenshot({ path: join(shots, "workshop-sets-dance.png") });

    // ---- 存组合 keeps them; opening it brings them back ----
    await click(ws.locator('#lib-tabs button[data-kind="combo"]'));
    await sleep(800);
    await ws.locator("#lib-name").fill("带舞台");
    await click(ws.locator("#lib-save-btn"));
    // its picture is slow to take with the stage and software drawing: wait for the card
    await ws.locator('.lib-item[data-name="带舞台"]').waitFor({ state: "visible", timeout: 60_000 });
    await sleep(500);
    const json = join(workshopDir, "组合", "带舞台.json");
    const saved = existsSync(json) ? JSON.parse(readFileSync(json, "utf8")) : null;
    check(
        saved?.sets?.length === 2 &&
            saved.sets[0].member.file === "场景/某舞台/舞台.pmx" &&
            saved.sets[0].motion?.at?.file === "带灯光的舞/stage_light.vmd" &&
            saved.sets[1].member.hold?.bone === "right",
        `存组合 keeps the stage (with its light motion) and the prop in her hand (${JSON.stringify(saved?.sets ?? null).slice(0, 300)})`
    );
    const off = async () => {
        while ((await ws.locator(".set-chip .x").count()) > 0) {
            await click(ws.locator(".set-chip .x").first());
            await sleep(400);
        }
    };
    await ws.evaluate(() => {
        const w = window.__workshop;
        if (w.timeline.playing) w.timeline.pause();
        w.timeline.stopFileMotion(w.cast.actors[0]);
    });
    await off();
    await sleep(800);
    s = await state();
    check(
        s.pieces.length === 0 && s.chips === 0 && s.ground === s.floor && s.grid === s.gridOn,
        `taking them off with × brings the floor and grid back (${s.pieces.length} left, ground ${s.ground}/${s.floor}, grid ${s.grid}/${s.gridOn})`
    );
    await click(ws.locator('.lib-item[data-name="带舞台"]'));
    await ws.waitForFunction(() => window.__workshop.sets.pieces.length === 2 && window.__workshop.sets.pieces.every((p) => p.root) && window.__workshop.sets.pieces[0].motion, null, { timeout: 90_000 });
    await sleep(1500);
    s = await state();
    check(
        s.pieces[0].file === "场景/某舞台/舞台.pmx" && s.pieces[0].motion === "stage_light" && s.pieces[1].hold?.bone === "right" && !s.grid,
        `opening the combo puts the stage (with its light motion) and the prop back (${JSON.stringify(s.pieces)})`
    );

    // ---- back to an empty stage for what comes next ----
    await ws.evaluate(() => {
        const w = window.__workshop;
        if (w.timeline.playing) w.timeline.pause();
        w.media.clearMusic();
        w.media.clearCamera();
        for (const a of w.cast.actors) w.timeline.stopFileMotion(a);
    });
    await off();
    await sleep(1500);
    const kept = JSON.parse(readFileSync(t.settingsFile, "utf8")).sets ?? [];
    check(kept.length === 0, `with everything taken off, none is put back next time (${kept.length})`);
}
