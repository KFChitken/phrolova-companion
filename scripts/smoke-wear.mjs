// Smoke test of 「每个房间穿什么」 (part of `npm run smoke`): each room of her home keeps what she wears there.
//   The pet wears a model that is not her (测试模型), the wardrobe holds two of hers (鸣潮 → 弗洛洛, one with wings).
//   A study that was set to one of hers the old way (its own settings file) has it moved into config.json; a study
//   with nothing set wears the first of hers (the pet is not her). The room's 衣柜 button is the room's: it lists only
//   her models and 跟桌宠一样; the settings box lists her models and her clothes (not face or hair); a part ticked
//   there is gone at once and kept for this room and model only (not the pet's); choosing another of hers darkens the
//   room, loads it again saying she is changing, and she wears it; the pet keeps its own all along. The walk-around
//   home has the same box on its 「她」 page.
import { readFileSync, writeFileSync as writeFile, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";

import { makeTestModel } from "./make-test-model.mjs";
import { makeTestRoom } from "./make-test-room.mjs";
import { makeTestStudy } from "./make-test-study.mjs";

/** What a native menu built in the main process would show (it is caught instead of popping up) */
async function catchMenu(app) {
    await app.evaluate(({ Menu }) => {
        const orig = Menu.buildFromTemplate;
        globalThis.__menuGot = null;
        Menu.buildFromTemplate = (items) => {
            globalThis.__menuGot = items.map((i) => (i.type === "separator" ? "—" : `${i.checked ? "✓ " : ""}${i.label ?? ""}${i.submenu ? " ›" : ""}`));
            Menu.buildFromTemplate = orig;
            return { popup() {} };
        };
    });
}

export async function roomWearSmoke({ launch, check, sleep, configPath, writeFileSync, modelPath, work, userData }) {
    const dir = join(work, "wear");
    // hers by their folder (下载/鸣潮/弗洛洛/…), like the real ones
    const hersDir = join(dir, "鸣潮", "弗洛洛");
    mkdirSync(hersDir, { recursive: true });
    const plain = join(hersDir, "弗洛洛.pmx");
    const winged = join(hersDir, "弗洛洛 翅膀.pmx");
    makeTestModel(plain, { legs: true, solid: true });
    makeTestModel(winged, { legs: true, solid: true, wings: true });
    const studyA = makeTestStudy(join(dir, "studyA"));
    const studyB = makeTestStudy(join(dir, "studyB"));
    const walkRoom = join(dir, "walk", "测试房间.pmx");
    mkdirSync(join(dir, "walk"), { recursive: true });
    makeTestRoom(walkRoom);
    writeFileSync(
        configPath,
        JSON.stringify(
            {
                models: [
                    { name: "测试模型（有腿）", path: modelPath },
                    { name: "弗洛洛", path: plain },
                    { name: "弗洛洛 翅膀", path: winged }
                ],
                currentModel: modelPath,
                home: {
                    rooms: [
                        { name: "书房甲", path: studyA },
                        { name: "书房乙", path: studyB },
                        { name: "测试房间", path: walkRoom }
                    ],
                    currentRoom: studyB
                }
            },
            null,
            2
        )
    );
    // study B was set to the winged one the old way: in its own settings file
    const prefsOf = (room) => join(userData, "rooms", `${createHash("sha1").update(resolve(room)).digest("hex").slice(0, 16)}-书房.json`);
    mkdirSync(join(userData, "rooms"), { recursive: true });
    writeFile(prefsOf(studyB), JSON.stringify({ model: winged }), "utf8");
    const readConfig = () => JSON.parse(readFileSync(configPath, "utf8"));

    const run = await launch({ PHROLOVA_FAKE_CHAT: "1" });
    const hooks = (fn, arg) => run.app.evaluate((_e, [body, a]) => new Function("h", "a", body)(globalThis.__phrolovaMain, a), [fn, arg]);
    let opened = run.app.waitForEvent("window");
    await hooks("h.home.open()");
    let page = await opened;
    run.watch(page, "wear");
    const ready = (p) => p.waitForFunction(() => !!window.__study?.stage?.mesh || document.getElementById("message")?.style.display === "block", null, { timeout: 120_000 });
    const herParts = (p) => p.evaluate(() => window.__study.stage.parts.parts);
    await ready(page);

    // the old way's choice is moved into config.json, and still worn
    let cfg = readConfig();
    const prefsB = JSON.parse(readFileSync(prefsOf(studyB), "utf8"));
    check(cfg.home.wear?.[studyB]?.model === winged && prefsB.model == null, `a room's old 「她在这里穿」 moves into config.json (${JSON.stringify(cfg.home.wear)}; its own file now ${prefsB.model})`);
    check((await herParts(page)).includes("翼"), "she wears it there (the one with wings)");

    // the room's 衣柜 button
    await catchMenu(run.app);
    await page.evaluate(() => window.companion.home.menu("wardrobe"));
    await sleep(500);
    const menu = (await run.app.evaluate(() => globalThis.__menuGot)) ?? [];
    check(
        menu[0]?.startsWith("她在「书房乙」穿") &&
            menu.some((i) => i.startsWith("跟桌宠一样")) &&
            menu.includes("弗洛洛") &&
            menu.includes("✓ 弗洛洛 翅膀") &&
            !menu.some((i) => i.startsWith("测试模型")) &&
            menu.some((i) => i.startsWith("在这里摘掉哪些配件")) &&
            menu.some((i) => i.startsWith("桌宠穿的") && i.endsWith("›")),
        `the room's 衣柜 is the room's: her models only, this room's ticked, the pet's wardrobe one level down (${menu.join(" | ")})`
    );

    // to study A: nothing set there, the pet is not her, so the first of hers
    let closed = page.waitForEvent("close", { timeout: 30_000 });
    await page.evaluate(() => window.companion.home.left());
    await closed;
    await hooks("h.home.addRoom(a)", studyA);
    opened = run.app.waitForEvent("window");
    await hooks("h.home.open()");
    page = await opened;
    run.watch(page, "wear");
    await ready(page);
    const partsA = await herParts(page);
    check(!partsA.includes("翼") && partsA.includes("服"), `a room with nothing set wears the first of hers when the pet is not her (${partsA.join(",")})`);

    // the settings box
    const box = await page.evaluate(() => {
        const sel = document.getElementById("wear-model");
        return { options: [...sel.options].map((o) => o.textContent), parts: [...document.querySelectorAll("#wear-box input[data-part]")].map((i) => i.dataset.part) };
    });
    check(
        box.options.length === 3 && box.options[0].startsWith("跟桌宠一样") && box.options.includes("弗洛洛 翅膀") && !box.options.some((o) => o.startsWith("测试模型")),
        `the settings box lists 跟桌宠一样 and her two models only (${box.options.join(" | ")})`
    );
    check(box.parts.includes("服") && !box.parts.includes("顔") && !box.parts.includes("髪"), `…and her clothes, not her face or hair (${box.parts.join(",")})`);
    await page.evaluate(() => {
        document.getElementById("settings-panel").classList.add("show");
        document.querySelector('#wear-box input[data-part="服"]').click();
    });
    await sleep(800);
    const clothesSeen = await page.evaluate(() => window.__study.stage.partMeshes.get("服").some((m) => m.isVisible));
    cfg = readConfig();
    check(!clothesSeen && JSON.stringify(cfg.home.wear?.[studyA]?.hidden?.[plain]) === '["服"]', `a part ticked in the box is gone at once and kept for this room and model (${JSON.stringify(cfg.home.wear?.[studyA])})`);
    check(!cfg.modelSettings?.[plain]?.hiddenParts?.length && !cfg.modelSettings?.[modelPath]?.hiddenParts?.length, "…not for the pet");

    // choosing the winged one: dark, the page again, she is changing, then wings
    const reloaded = page.waitForEvent("load", { timeout: 60_000 });
    await page.evaluate((p) => {
        const sel = document.getElementById("wear-model");
        sel.value = p;
        sel.dispatchEvent(new Event("change"));
    }, winged);
    await sleep(300);
    const dark = await page.evaluate(() => document.getElementById("fade").classList.contains("on")).catch(() => true);
    await reloaded;
    const loading = await page.evaluate(() => document.getElementById("loading").firstElementChild.textContent);
    await ready(page);
    check(dark && loading.includes("换衣服") && (await herParts(page)).includes("翼"), `choosing another of hers: the room goes dark, says she is changing, and she wears it (${loading})`);
    cfg = readConfig();
    check(cfg.home.wear?.[studyA]?.model === winged && cfg.currentModel === modelPath, `kept for the room; the pet keeps its own (${cfg.currentModel === modelPath})`);
    closed = page.waitForEvent("close", { timeout: 30_000 });
    await page.evaluate(() => window.companion.home.left());
    await closed;

    // the walk-around home: the same box on its 「她」 page
    await hooks("h.home.addRoom(a)", walkRoom);
    opened = run.app.waitForEvent("window");
    await hooks("h.home.open()");
    page = await opened;
    run.watch(page, "wear");
    await page.waitForFunction(() => !!window.__home, null, { timeout: 90_000 });
    await page.waitForSelector("#wear-box #wear-model", { state: "attached", timeout: 30_000 });
    const homeBox = await page.evaluate(() => ({
        options: [...document.getElementById("wear-model").options].map((o) => o.textContent),
        parts: [...document.querySelectorAll("#wear-box input[data-part]")].map((i) => i.dataset.part)
    }));
    check(homeBox.options.length === 3 && homeBox.parts.includes("服"), `the walk-around home has it too, on its 「她」 page (${homeBox.options.join(" | ")}; ${homeBox.parts.join(",")})`);

    check(run.errors.length === 0, `no renderer errors${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    await run.app.close();
}
