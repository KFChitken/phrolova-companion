// Smoke test of a study (part of `npm run smoke`): her home as a room rendered in Blender, her drawn live at her desk.
//   a .study.json as the room opens the study page full screen instead of the walk-around home; the camera is the
//   one the picture was rendered from; she sits on the seat marked in the scene (her hips come down onto it)
//   the props in the scene are found (cup, book); a room without a pen gets one; tea: the cup leaves the desk for
//   her hand and goes back to where it was; writing: the pen is in her hand, and the chat knows what she is doing
//   focus time started from the study's timer (her life engine's focus): the clock and the chat know; 结束 ends it
//   studying, you swipe to another desktop: she stays at her desk (no pet), until the focus ends; meanwhile the
//   corner window shows her there (on top, her own page: no talking, the time left); its buttons pause and go on,
//   add five minutes and start the round again, and 💬 brings up a small input bar with the mic; it goes when the
//   focus ends, and × keeps it away until you are back in the study. Clicking the timer's time picks how long
//   sounds: the room's (rain and clock in this lighting) and hers, from what she does (cup, sip, page, pen)
//   her light comes from the scene's own lamp; 出门 closes the window
//   her memory: the visit (how long, what she did at her desk) and the focus time go into the chat log as time spent
//   together (PHROLOVA_STUDY_VISIT_MS shortens the minute a visit needs to count)
// Getting up in the study (studyUpSmoke): a study with places to walk to and her motion files. She gets up (the room
//   dark a moment), walks to the window round her chair with her walking motion and puts her hands on the sill; on
//   to the gramophone without sitting down (the view shows her there), lifts the needle and winds it, and the music
//   goes on to its next piece as the needle goes down; back to her desk she sits down in the dark, in the view she
//   got up in. To her violin: she lifts it off its stand to her shoulder and plays; a focus starts, she puts it back
//   on its stand and comes back to her desk. At the window when a focus starts, she leaves off and comes back too
// A bedroom (bedroomSmoke): a .study.json with a bed. At 11 at night (the app's clock set by TZ) she is in bed
//   already, on her back with her head on the pillow, the view on the bed; asleep the lamps go out and her eyes
//   close; you talk, she wakes (lamps on); to her dressing table: the view cuts back to it and she sits there; her
//   memory says it was the bedroom
// A roof terrace (deckSmoke): a .study.json with a balustrade. She stands at it, her forearms on its top, looking
//   out; the lighting follows the light of day (held here: night, then day): at night the town's lights are added
//   over the picture, by day they go; the wind blows her hair; she points at the lighthouse; to the bench for tea:
//   the view cuts to it and she sits; the chat knows where she is and what the sky is like. On the bench's table: a
//   stand-in that is a box in a box darkens no more than the bare table (her shadow on the face the camera sees
//   only); her cup lying there is lit by the light the room measured there, not by her lamps, and keeps a little
//   light off the table round it; from the balustrade's camera (focused on her) it is not drawn at all
// A washroom (washroomSmoke): a .study.json with a basin and a shower and no seat. She stands at the basin; her
//   toothbrush comes up into her hand; she goes into the shower: nothing of her is drawn (only a blur on the frosted
//   glass), the water runs (the room's recording of it is heard) and the room starts to steam up, the chat knows she is showering, dressed, you outside;
//   steamed up, the misted mirror can be wiped with the mouse; her memory says it was the washroom
// Her pre-made lines in the rooms: coming in says the room's own line (in bed, in the shower: theirs); a real click on
//   her while she writes gets her lines about writing; in bed a poke and waking her up get the bed's lines; on the
//   terrace she names what she points at; going out of the washroom, its own line
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { makeTestBedroom, makeTestDeck, makeTestStudy, makeTestStudyUp, makeTestWashroom, TEST_BEDROOM, TEST_DECK, TEST_STUDY, TEST_STUDY_UP, TEST_WASHROOM } from "./make-test-study.mjs";
import { makeHomeMotions } from "./make-test-vmd.mjs";
import { askedSince } from "./smoke-requests.mjs";

/** The written lines (texts only), to tell which kind of line she said */
const LINES = ["lines-step1.json", "lines-step2.json"].flatMap((f) => JSON.parse(readFileSync(new URL(`../src/main/presets/${f}`, import.meta.url), "utf8")).lines);

/** What she did about things lately (her pre-made lines), numbered: the ones after `from` */
async function reactionsSince(hooks, from = 0) {
    return (await hooks("return h.presets.reactions()")).filter((r) => r.n > from);
}
const lastReaction = async (hooks) => (await hooks("return h.presets.reactions()")).at(-1)?.n ?? 0;
/** The first reaction after `from` that `pred` takes, waiting up to `ms` for it */
async function waitReaction(hooks, pred, from = 0, ms = 6000) {
    const end = Date.now() + ms;
    for (;;) {
        const hit = (await reactionsSince(hooks, from)).find(pred);
        if (hit || Date.now() > end) return hit ?? null;
        await new Promise((r) => setTimeout(r, 250));
    }
}

/** A real click on her (on a bone's spot on the screen), as you would */
async function clickHer(page, bone = "上半身") {
    const pt = await page.evaluate((name) => {
        const S = window.__study;
        const scene = S.stage.scene;
        const b = S.stage.model.runtimeBones.find((x) => x.name === name) ?? S.stage.model.runtimeBones.find((x) => x.name === "頭");
        const m = b.worldMatrix;
        const W = S.stage.mesh.getWorldMatrix();
        const V = S.stage.camera.position.constructor;
        const at = V.TransformCoordinates(new V(m[12], m[13], m[14]), W);
        const eng = scene.getEngine();
        const w = eng.getRenderWidth();
        const h = eng.getRenderHeight();
        const cam = scene.activeCamera ?? S.stage.camera;
        const p = V.Project(at, W.constructor.Identity(), scene.getTransformMatrix(), cam.viewport.toGlobal(w, h));
        const r = document.getElementById("stage").getBoundingClientRect();
        return { x: r.left + (p.x / w) * r.width, y: r.top + (p.y / h) * r.height };
    }, bone);
    await page.mouse.move(pt.x, pt.y);
    await page.mouse.click(pt.x, pt.y);
    return pt;
}

export async function studySmoke({ launch, check, sleep, configPath, writeFileSync, modelPath, work, shots, userData }) {
    const studyPath = makeTestStudy(join(work, "study"));
    writeFileSync(
        configPath,
        JSON.stringify({ models: [{ name: "测试模型（有腿）", path: modelPath }], currentModel: modelPath, home: { rooms: [{ name: "测试书房", path: studyPath }], currentRoom: studyPath } }, null, 2)
    );
    const run = await launch({ PHROLOVA_FAKE_CHAT: "1", PHROLOVA_STUDY_VISIT_MS: "2000" });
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
    const hs = await hooks("return h.home.state()");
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

    const came = await waitReaction(hooks, (r) => r.what.what.kind === "arrive");
    check(came?.what.place === "study" && came.what.what.zone === "study" && came.reaction.kind === "line", `you come in: a line for the study (${came?.what.what.zone}: ${came?.reaction.text})`);

    const props = await page.evaluate(() => [...window.__study.props.props.values()].map((p) => `${p.name}${p.made ? "(made)" : ""}`).sort());
    check(props.join(",") === "book,cup,pen(made)", `her cup and book are found, and she gets a pen (${props.join(", ")})`);
    // this room's camera is focused close to its lens: the desk is out of focus in such a picture. Only a room that
    // measured the light where her things lie leaves them out there (a roof terrace); this one draws them as it always has
    const lying = await page.evaluate(() => ["cup", "book"].map((n) => window.__study.props.props.get(n).meshes.every((m) => m.isVisible)));
    check(lying.every(Boolean), `her cup and book are drawn on the desk though this camera's picture is out of focus there (${lying})`);

    // tea: the cup in her hand a few seconds in, back on the desk at the end
    await page.evaluate(() => window.__study.start("tea", 15));
    await run_(4);
    // (how far each of her hands is from the middle of a thing, and how big the thing is)
    await page.evaluate(() => {
        window.__handGap = (name) => {
            const S = window.__study;
            const prop = S.props.props.get(name);
            const m = prop.meshes[0];
            m.computeWorldMatrix(true);
            m.refreshBoundingInfo();
            const c = m.getBoundingInfo().boundingBox.centerWorld;
            const W = S.stage.mesh.getWorldMatrix().m;
            const world = (n) => {
                const b = S.stage.model.runtimeBones.find((x) => x.name === n);
                const v = c.clone();
                b.getWorldTranslationToRef(v);
                return [v.x * W[0] + v.y * W[4] + v.z * W[8] + W[12], v.x * W[1] + v.y * W[5] + v.z * W[9] + W[13], v.x * W[2] + v.y * W[6] + v.z * W[10] + W[14]];
            };
            const gap = (lr) => {
                const a = world(lr + "手首");
                const b = world(lr + "中指１");
                return Math.hypot((a[0] + b[0]) / 2 - c.x, (a[1] + b[1]) / 2 - c.y, (a[2] + b[2]) / 2 - c.z);
            };
            const size = m.getBoundingInfo().boundingBox.extendSizeWorld;
            return { R: gap("右"), L: gap("左"), size: 2 * Math.max(size.x, size.y, size.z) };
        };
    });
    const cupHeld = await page.evaluate(() => {
        const S = window.__study;
        const p = S.props.props.get("cup").meshes[0].position;
        return { held: S.poser.pose.cup.held, moved: Math.hypot(p.x, p.y, p.z), gap: window.__handGap("cup") };
    });
    check(cupHeld.held === 1 && cupHeld.moved > 2, `she picks up her cup (moved ${cupHeld.moved.toFixed(1)})`);
    const cupGap = Math.min(cupHeld.gap.R, cupHeld.gap.L);
    check(cupGap < cupHeld.gap.size, `the cup is in her hand, not beside it (hand ${cupGap.toFixed(2)} from its middle; cup ${cupHeld.gap.size.toFixed(2)} across)`);
    if (shots) await page.screenshot({ path: join(shots, "study-tea.png") });
    await run_(12);
    const cupBack = await page.evaluate(() => {
        const S = window.__study;
        const p = S.props.props.get("cup").meshes[0].position;
        return { activity: S.poser.activity, moved: Math.hypot(p.x, p.y, p.z) };
    });
    check(cupBack.moved < 0.01, `the cup goes back where it was (${cupBack.moved.toFixed(3)} off, now ${cupBack.activity})`);
    const heard = () =>
        page.evaluate(() => (window.__study.sound.log ?? []).map((e) => (e.kind === "her" ? e.sound : e.kind === "room" ? "room:" + Object.keys(e.levels).sort().join("+") : e.kind)));
    let sounds = await heard();
    check(
        sounds.includes("room:clock+rain") && ["cupUp", "sip", "cupDown"].every((k) => sounds.includes(k)),
        `the room sounds of its lighting (rain, the clock) and her tea is heard: cup up, sip, cup down (${[...new Set(sounds)].join(", ")})`
    );

    // reading: the book held up in both hands
    // (long enough for a page: she turns one every 16 s, the first after about 19 s)
    await page.evaluate(() => window.__study.start("read", 25));
    await run_(5);
    const reading = await page.evaluate(() => ({ held: window.__study.poser.pose.book.held, gap: window.__handGap("book") }));
    check(reading.held === 1 && Math.max(reading.gap.R, reading.gap.L) < reading.gap.size, `she holds her book up in both hands (hands ${reading.gap.R.toFixed(2)} and ${reading.gap.L.toFixed(2)} from its middle; book ${reading.gap.size.toFixed(2)} across)`);
    await run_(21);
    sounds = await heard();
    check(["bookUp", "page", "bookDown"].every((k) => sounds.includes(k)), `reading is heard: the book taken up, a page turned, the book put down (${[...new Set(sounds)].join(", ")})`);

    // writing: pen in hand, and the chat knows
    await page.evaluate(() => window.__study.start("write", 20));
    await run_(3);
    const writing = await page.evaluate(() => ({ pen: window.__study.poser.pose.pen, context: window.__study.context() }));
    check(writing.pen === 1 && writing.context.includes("写谱子"), `she writes with her pen; the chat is told (${writing.context})`);
    await run_(4);
    sounds = await heard();
    check(sounds.includes("pen"), "her pen is heard on the page while it moves");
    // poking her while she writes: she is busy, and says one of her lines about writing (or just looks up)
    const beforePoke = await lastReaction(hooks);
    await clickHer(page);
    const poked = await waitReaction(hooks, (r) => r.what.what.kind === "poke", beforePoke);
    const writeLines = new Set(LINES.filter((l) => l.activity === "write").map((l) => l.text));
    check(
        poked?.what.busy === true && poked.what.activity === "write" && (poked.reaction.kind === "silent" || writeLines.has(poked.reaction.text)),
        `a real click while she writes: busy, her lines about writing (${poked ? `${poked.what.what.zone}, ${poked.reaction.kind} ${poked.reaction.text ?? ""}` : "no reaction"})`
    );
    if (shots) await page.screenshot({ path: join(shots, "study-write.png") });

    // a room with a rainy lighting: the setting shows (随缘 / 下雨 / 不下雨); raining, that lighting, else the dry one
    const rain = await page.evaluate(() => {
        const S = window.__study;
        const shown = !document.getElementById("rain-settings").hidden && !document.getElementById("sky-settings").hidden;
        S.setRain("on");
        const on = S.variant();
        S.setRain("off");
        const off = S.variant();
        S.setRain("auto");
        const saved = S.prefs().rain;
        // the rest goes by the dry lighting (its desk lamp), whatever the day's weather
        S.setRain("off");
        return { shown, on, off, saved };
    });
    check(rain.shown && rain.on === "下雨" && rain.off === "夜里" && rain.saved === "auto", `rain: its own lighting when it rains, the dry one when not; the setting shows (${JSON.stringify(rain)})`);

    // studying together: the timer starts her life engine's focus time
    await page.locator("#timer-btn").click();
    await page.waitForFunction(() => window.__study.clock().mode === "focus", null, { timeout: 10_000 }).catch(() => undefined);
    const focus = await page.evaluate(() => ({ mode: window.__study.clock().mode, label: document.getElementById("timer-label").textContent, context: window.__study.context() }));
    check(focus.mode === "focus" && focus.label === "专注" && focus.context.includes("专注"), `一起学习 starts focus time (${focus.label}; ${focus.context})`);
    await page.locator("#timer-btn").click();
    await page.waitForFunction(() => window.__study.clock().mode === "free", null, { timeout: 10_000 }).catch(() => undefined);
    check((await page.evaluate(() => window.__study.clock().mode)) === "free", "结束 ends it");
    sounds = await heard();
    check(sounds.includes("chime"), `a bell rings as the focus starts (${[...new Set(sounds)].slice(-4).join(", ")})`);

    // studying together, you go to another desktop: she stays at her desk (no pet), the time still counts; once the
    // focus ends while you are away, she follows you out as the pet; back, the pet goes again
    const petShown = async () => (await hooks("return h.state()")).visible;
    // how long: click the time on the timer, pick 25, and back to 50
    await page.locator("#timer-time").click();
    await sleep(300);
    const pickOpen = await page.evaluate(() => getComputedStyle(document.getElementById("timer-pick")).display !== "none");
    await page.locator("#pick-focus-presets button", { hasText: "25" }).click();
    await sleep(300);
    const prefsNow = () => page.evaluate(() => ({ ...window.__study.prefs(), shown: document.getElementById("timer-time").textContent }));
    const picked = await prefsNow();
    // the wheels: three seconds more, on the seconds wheel (arrow keys move it a row at a time)
    const wheels = await page.evaluate(() => Array.from(document.querySelectorAll("#pick-focus-wheels .item.sel")).map((e) => e.textContent).join(":"));
    await page.locator("#pick-focus-wheels .wheel:nth-child(3) .track").focus();
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
    await sleep(900);
    const turned = await prefsNow();
    await page.locator("#pick-focus-presets button", { hasText: "50" }).click();
    // counting up
    await page.locator('#pick-mode button[data-mode="up"]').click();
    await sleep(200);
    const up = await prefsNow();
    await page.locator('#pick-mode button[data-mode="down"]').click();
    const record = await page.evaluate(() => ({ today: document.getElementById("rec-today").textContent, bars: document.querySelectorAll("#rec-bars .bar").length }));
    // the room's own bells: picking one rings it
    const lastBell = () => page.evaluate(() => (window.__study.sound.log ?? []).filter((e) => e.kind === "her" && e.sound === "chime").pop()?.file ?? "");
    const bellChoices = await page.evaluate(() => Array.from(document.querySelectorAll("#pick-bell-kinds button")).map((b) => `${b.textContent}${b.classList.contains("on") ? "*" : ""}`).join(" "));
    await page.locator("#pick-bell-kinds button", { hasText: "钟声" }).click();
    await sleep(700);
    const clockRang = await lastBell();
    await page.locator("#pick-bell-kinds button", { hasText: "叮" }).click();
    await sleep(700);
    const ownRang = await lastBell();
    const bellPref = await page.evaluate(() => window.__study.prefs().bell);
    await page.keyboard.press("Escape");
    await sleep(300);
    const pickShut = await page.evaluate(() => getComputedStyle(document.getElementById("timer-pick")).display === "none" && !!window.__study);
    check(
        pickOpen && picked.focusSeconds === 1500 && picked.shown === "25 分钟" && wheels === "0:25:00" && pickShut,
        `clicking the timer's time picks how long (25 → ${picked.shown}; wheels ${wheels}), Esc closes the picker only`
    );
    check(turned.focusSeconds === 1503 && turned.shown === "25:03", `the seconds wheel turns it to the second (${turned.shown})`);
    check(up.countUp === true && up.shown === "正计时", `it can count up instead (${up.shown})`);
    check(
        bellChoices === "叮* 钟声" && clockRang.endsWith("chime.wav") && ownRang.endsWith("bell-start.wav") && bellPref === "叮",
        `the room's own bells can be picked and each rings as you pick it (${bellChoices}; ${clockRang.split("/").pop()}, ${ownRang.split("/").pop()})`
    );
    check(record.bars === 7 && /^\d+ (分|时)/.test(record.today ?? ""), `the picker shows what you studied: today ${record.today}, a bar for each of seven days`);

    // counting up: from nothing, ended by hand, and the time goes into the record
    await page.evaluate(() => window.companion.life.focus(0, true));
    await page.waitForFunction(() => window.__study.clock().mode === "focus", null, { timeout: 10_000 }).catch(() => undefined);
    await sleep(2500);
    const counting = await page.evaluate(() => ({ label: document.getElementById("timer-label").textContent, time: document.getElementById("timer-time").textContent }));
    const before = (await page.evaluate(() => window.companion.life.status())).studied.today;
    await page.locator("#timer-btn").click();
    await page.waitForFunction(() => window.__study.clock().mode === "free", null, { timeout: 10_000 }).catch(() => undefined);
    const after = (await page.evaluate(() => window.companion.life.status())).studied.today;
    check(counting.label === "正计时" && /^0:0[1-9]$/.test(counting.time) && after > before, `counting up shows the time so far (${counting.label} ${counting.time}) and goes into the record (${before} → ${after} s)`);

    // the mixer: each of the room's sounds on its own, following the time of day until you move it
    await page.locator("#btn-mixer").click();
    await sleep(300);
    const mix = await page.evaluate(() => ({
        open: getComputedStyle(document.getElementById("mixer-panel")).display !== "none",
        rows: Array.from(document.querySelectorAll("#mix-room .mix-row")).map((r) => `${r.querySelector(".name").textContent}:${r.querySelector("button.auto").textContent}`)
    }));
    await page.evaluate(() => {
        const rain = Array.from(document.querySelectorAll("#mix-room .mix-row")).find((r) => r.querySelector(".name").textContent === "雨");
        const input = rain.querySelector("input");
        input.value = "0";
        input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await sleep(600);
    const rainOff = await page.evaluate(() => {
        const log = (window.__study.sound.log ?? []).filter((e) => e.kind === "room");
        return Object.keys(log[log.length - 1]?.levels ?? {}).sort().join("+");
    });
    await page.locator("#mix-room-reset").click();
    await sleep(600);
    const rainBack = await page.evaluate(() => {
        const log = (window.__study.sound.log ?? []).filter((e) => e.kind === "room");
        return Object.keys(log[log.length - 1]?.levels ?? {}).sort().join("+");
    });
    // hers, each on its own, and the bell: pulled down to nothing, a focus starts without a bell
    const herRows = await page.evaluate(() => Array.from(document.querySelectorAll("#mix-her .mix-row .name")).map((n) => n.textContent));
    // the sounds the room brings from beside it, under their headings
    const brought = await page.evaluate(() => ({
        list: Array.from(document.querySelectorAll("#mix-mine .mix-group, #mix-mine .mix-row .name")).map((n) => (n.classList.contains("mix-group") ? `[${n.textContent}]` : n.textContent)).join(" "),
        status: document.getElementById("mix-mine-status").textContent
    }));
    const setHer = (name, v) =>
        page.evaluate(
            ([name, v]) => {
                const row = Array.from(document.querySelectorAll("#mix-her .mix-row")).find((r) => r.querySelector(".name").textContent === name);
                const input = row.querySelector("input");
                input.value = String(v);
                input.dispatchEvent(new Event("input", { bubbles: true }));
                return row.querySelector(".v").textContent;
            },
            [name, v]
        );
    const bellShown = await setHer("提示铃", 0);
    const chimes = () => page.evaluate(() => (window.__study.sound.log ?? []).filter((e) => e.kind === "her" && e.sound === "chime").length);
    const chimesBefore = await chimes();
    await page.locator("#mixer-close").click();
    check(
        mix.open && mix.rows.includes("雨:跟着时段") && rainOff === "clock" && rainBack === "clock+rain",
        `the mixer has each room sound (${mix.rows.join(", ")}); rain pulled down stops it (${rainOff}), 全部跟着时段 brings it back (${rainBack})`
    );
    await page.locator("#timer-btn").click();
    await page.waitForFunction(() => window.__study.clock().mode === "focus", null, { timeout: 10_000 }).catch(() => undefined);
    await sleep(800);
    const chimesAfter = await chimes();
    const bellBack = await setHer("提示铃", 1);
    const saved = await page.evaluate(() => window.companion.home.getStudy().then((s) => s.config.home.studySounds.mix["her:bell"] ?? "unset"));
    check(
        brought.list === "[风] 风铃 [雨] 小雨" && brought.status.includes("书房带的"),
        `the room's own folder of sounds shows without picking one, under headings (${brought.list}; ${brought.status})`
    );
    check(
        ["杯子", "喝茶", "翻页", "写字", "提示铃"].every((n) => herRows.includes(n)) && bellShown === "不响" && chimesAfter === chimesBefore && bellBack === "100%" && saved === "unset",
        `the mixer has each of her sounds and the bell (${herRows.join(", ")}); the bell at nothing rings nothing (${chimesBefore} → ${chimesAfter}), back at 100% it is left out of the mix (${saved})`
    );
    const miniOpened = run.app.waitForEvent("window", { timeout: 20_000 }).catch(() => null);
    await hooks("h.home.away()");
    await sleep(2000);
    let st = await hooks("return h.home.state()");
    const studyingAway = await page.evaluate(() => ({ doing: window.__study.poser.activity, context: window.__study.context() }));
    check(
        !(await petShown()) && st.visit && !st.visit.away && /write|read/.test(studyingAway.doing) && studyingAway.context.includes("专注"),
        `studying, you swipe away: she stays at her desk working (${studyingAway.doing}; ${studyingAway.context}), no pet, the visit goes on`
    );
    // the corner window: her at her desk, over your work
    const miniPage = await miniOpened;
    check(!!miniPage && !!st.mini && st.mini.onTop, `the corner window opens, on top (${st.mini ? `${st.mini.bounds.width}×${st.mini.bounds.height}` : "none"})`);
    if (miniPage) {
        run.watch(miniPage, "mini");
        await miniPage.waitForFunction(() => !!window.__study || document.getElementById("message")?.style.display === "block", null, { timeout: 90_000 }).catch(() => undefined);
        await sleep(1500);
        const m = await miniPage.evaluate(() => ({
            mini: window.__study?.mini ?? null,
            doing: window.__study?.poser.activity ?? null,
            time: document.getElementById("mini-time").textContent,
            toolbar: getComputedStyle(document.getElementById("toolbar")).display,
            chat: getComputedStyle(document.getElementById("chat-input")).display,
            fov: window.__study?.stage.camera.fov ?? null
        }));
        check(
            m.mini === true && /write|read/.test(m.doing ?? "") && m.time.includes("专注") && m.toolbar === "none" && m.chat === "none",
            `in it she works at her desk (${m.doing}), the time left shows (${m.time}), no buttons or chat bar`
        );
        if (shots) await miniPage.screenshot({ path: join(shots, "study-corner.png") });

        // its buttons: pause and go on, five more minutes, the round from the start
        const life = () => miniPage.evaluate(() => window.companion.life.status());
        const before = await life();
        await miniPage.locator("#mini-pause").click({ force: true });
        await sleep(1200);
        const paused = await life();
        const pausedView = await miniPage.evaluate(() => document.getElementById("mini-time").textContent);
        const mainPaused = await page.evaluate(() => ({ left: window.__study.clock().pausedLeft, label: document.getElementById("timer-label").textContent }));
        await miniPage.locator("#mini-pause").click({ force: true });
        await sleep(1200);
        const goneOn = await life();
        check(
            paused.focusPausedLeft !== null && pausedView.includes("暂停") && mainPaused.left !== null && mainPaused.label === "暂停" && goneOn.focusPausedLeft === null && !!goneOn.focusUntil,
            `the corner window pauses the focus and goes on (${pausedView}; the study's timer: ${mainPaused.label})`
        );
        await miniPage.locator("#mini-more").click({ force: true });
        await sleep(1000);
        const more = await life();
        const added = Math.round((Date.parse(more.focusUntil) - Date.parse(goneOn.focusUntil)) / 60_000);
        await miniPage.locator("#mini-restart").click({ force: true });
        await sleep(1000);
        const restarted = await life();
        const leftNow = Math.round((Date.parse(restarted.focusUntil) - Date.now()) / 60_000);
        check(added === 5 && leftNow === 55 && !!before.focusUntil, `+5 adds five minutes (${added}); ↺ starts the round again from its full length (${leftNow} min left)`);

        // talking to her there: the input bar comes up with its mic, Esc puts it away (and she stays)
        await miniPage.locator("#mini-talk").click({ force: true });
        await sleep(500);
        const talk = await miniPage.evaluate(() => ({
            on: document.body.classList.contains("talking"),
            bar: getComputedStyle(document.getElementById("chat-input")).display,
            mic: !!document.querySelector("#chat-accessories .mic"),
            focused: document.activeElement === document.getElementById("chat-text")
        }));
        if (shots) await miniPage.screenshot({ path: join(shots, "study-corner-talk.png") });
        await miniPage.locator("#chat-text").press("Escape");
        await sleep(500);
        const talkShut = await miniPage.evaluate(() => !document.body.classList.contains("talking"));
        st = await hooks("return h.home.state()");
        check(talk.on && talk.bar !== "none" && talk.mic && talk.focused && talkShut && !!st.mini && st.open, `💬 opens a small input bar with the mic in the corner window; Esc closes it, the study stays (${talk.bar})`);
    }
    await page.locator("#timer-btn").click();
    await sleep(2500);
    st = await hooks("return h.home.state()");
    check(!(await petShown()) && st.visit?.away === true && st.corner && !st.stayed, "the focus ends while you are away: she stays in the corner window (平时划走也用角落小窗), the visit pauses");
    check(!!st.mini && !!miniPage && !miniPage.isClosed(), "the corner window stays after the focus");
    // × on it, not studying: she comes out to you as the pet
    if (miniPage && !miniPage.isClosed()) await miniPage.locator("#mini-close").click({ force: true });
    await sleep(2000);
    st = await hooks("return h.home.state()");
    check((await petShown()) && !st.mini && !st.corner && st.visit?.away === true, "× on the corner window: she comes out as the pet, the visit stays paused");
    const fromBack = await lastReaction(hooks);
    await hooks("h.home.back()");
    await sleep(2000);
    st = await hooks("return h.home.state()");
    check(st.present && !(await petShown()) && st.visit && !st.visit.away, "back in the study: the pet goes, the visit goes on");
    const welcomes = (await hooks("return h.presets.reactions()")).filter((r) => r.n > fromBack && r.what.what.kind === "arrive");
    check(welcomes.length === 0, `back from another desktop: no welcome again (${welcomes.map((r) => r.reaction.text).join(" / ")})`);

    // × on the corner window: not again this time, until you are back in the study
    await page.locator("#timer-btn").click();
    await page.waitForFunction(() => window.__study.clock().mode === "focus", null, { timeout: 10_000 }).catch(() => undefined);
    const again = run.app.waitForEvent("window", { timeout: 20_000 }).catch(() => null);
    await hooks("h.home.away()");
    const mini2 = await again;
    // waits (up to 8 s) for the corner window to be there or gone
    const miniIs = async (open) => {
        for (let i = 0; i < 16; i++) {
            st = await hooks("return h.home.state()");
            if (!!st.mini === open) return true;
            await sleep(500);
        }
        return false;
    };
    if (mini2) {
        // the loading screen lies over everything until it is done (a little after the page is ready): a click
        // before then lands on it, not on ×
        await mini2.waitForFunction(() => !!window.__study && document.getElementById("loading").classList.contains("done"), null, { timeout: 90_000 }).catch(() => undefined);
        await mini2.locator("#mini-close").click({ force: true });
    }
    const closedByYou = !!mini2 && (await miniIs(false));
    await hooks("h.home.back()");
    await sleep(500);
    await hooks("h.home.away()");
    await miniIs(true);
    check(closedByYou && !!st.mini, `× closes the corner window; back in the study and away again, it is there again (opened ${!!mini2}, closed by ×: ${closedByYou}, again: ${!!st.mini})`);
    await page.locator("#timer-btn").click();
    await sleep(1500);
    await hooks("h.home.back()");
    await sleep(1000);

    const light = await page.evaluate(() => ({ key: window.__study.lights.key, n: window.__study.lights.lights.length, shadow: !!window.__study.lights.shadow, lamp: window.__study.lights.lamp?.kind ?? null }));
    check(light.key === "台灯" && light.shadow, `her light is the scene's lamp, and it casts her shadow (${light.key}, ${light.n} light(s))`);
    check(light.lamp === 0, `the stand-ins darken her shadow by the desk lamp's share of the light (lamp kind ${light.lamp})`);

    await page.evaluate(() => window.__study.freeze(false));
    const closed = page.waitForEvent("close", { timeout: 40_000 });
    await page.locator("#btn-out").click();
    await closed;

    // her memory of it: the chat log has the visit and the focus time as time spent together
    if (userData) {
        await sleep(500);
        const logDir = join(userData, "弗洛洛的记忆", "聊天记录");
        const together = (existsSync(logDir) ? readdirSync(logDir) : [])
            .filter((f) => f.endsWith(".jsonl"))
            .sort()
            .flatMap((f) => readFileSync(join(logDir, f), "utf8").split("\n"))
            .filter((l) => l.trim())
            .map((l) => JSON.parse(l))
            .filter((e) => e.role === "event" && e.together);
        const study = together.filter((e) => e.together === "study").slice(-2);
        const focusLog = together.filter((e) => e.together === "focus").slice(-2);
        check(
            study.length === 2 && study[0].text.startsWith("对方打开了书房") && study[1].text.startsWith("对方离开了书房") && /写谱子|看书|喝茶/.test(study[1].text),
            `her memory gets the visit and what she did at her desk (${study.map((e) => e.text).join(" / ")})`
        );
        check(
            focusLog.length === 2 && focusLog[0].text.startsWith("对方开始专注") && focusLog[1].text.startsWith("对方提前结束了专注"),
            `her memory gets the focus time, started and ended early (${focusLog.map((e) => e.text).join(" / ")})`
        );
    }
    check(run.errors.length === 0, `no renderer errors${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    await run.app.close();
}

export async function studyUpSmoke({ launch, check, sleep, configPath, writeFileSync, modelPath, work }) {
    const studyPath = makeTestStudyUp(join(work, "study-up"));
    const motionDir = join(work, "study-up-motions");
    makeHomeMotions(motionDir, { violin: true });
    writeFileSync(
        configPath,
        JSON.stringify(
            { models: [{ name: "测试模型（有腿）", path: modelPath }], currentModel: modelPath, home: { rooms: [{ name: "测试书房（走动）", path: studyPath }], currentRoom: studyPath, motionFolder: motionDir } },
            null,
            2
        )
    );
    const run = await launch({ PHROLOVA_FAKE_CHAT: "1" });
    const hooks = (fn) => run.app.evaluate((_e, body) => new Function("h", body)(globalThis.__phrolovaMain), fn);
    const opened = run.app.waitForEvent("window");
    await hooks("h.home.open()");
    const page = await opened;
    run.watch(page, "study-up");
    await page.waitForFunction(() => !!window.__study || document.getElementById("message")?.style.display === "block", null, { timeout: 90_000 });
    if (!(await page.evaluate(() => !!window.__study))) {
        check(false, "the study with places to get up to opens");
        await run.app.close();
        return;
    }
    await sleep(1500);
    await page.evaluate(() => {
        const S = window.__study;
        S.freeze(true);
        /** A bone's place in the room */
        window.__boneAt = (n) => {
            const b = S.stage.model.runtimeBones.find((x) => x.name === n);
            if (!b) return null;
            const W = S.stage.mesh.getWorldMatrix().m;
            const v = S.body.position.clone();
            b.getWorldTranslationToRef(v);
            return [v.x * W[0] + v.y * W[4] + v.z * W[8] + W[12], v.x * W[1] + v.y * W[5] + v.z * W[9] + W[13], v.x * W[2] + v.y * W[6] + v.z * W[10] + W[14]];
        };
        /** Her time in steps, a frame at a time; `until` stops early */
        window.__run = async (seconds, dt = 0.25, until = null) => {
            const path = [];
            for (let t = 0; t < seconds; t += dt) {
                if (until && until()) break;
                S.step(dt);
                path.push({ at: S.body.position.asArray(), yaw: S.body.rotation.y, w: S.walker?.weight ?? 0, spot: S.spot() });
                await new Promise((r) => requestAnimationFrame(() => r()));
            }
            return path;
        };
        /** Where she is facing and where her chest is on the screen (0..1 of it) */
        window.__seen = () => {
            const c = window.__boneAt("上半身2") ?? window.__boneAt("上半身");
            const p = S.screenOf(c);
            return { x: p.x / innerWidth, y: p.y / innerHeight };
        };
    });
    // Blender (x, y, z) in metres → the app's space
    const app = (p) => [-p[0] * 12.5, p[2] * 12.5, -p[1] * 12.5];
    const flat = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const facing = (yaw, from, to) => {
        const d = [to[0] - from[0], to[2] - from[2]];
        const l = Math.hypot(...d) || 1;
        return (-Math.sin(yaw) * d[0] - Math.cos(yaw) * d[1]) / l;
    };
    const U = TEST_STUDY_UP;
    await page.evaluate(() => window.__run(1));
    const first = await page.evaluate(() => ({ walker: !!window.__study.walker, spots: Object.keys(window.__study.upSpots).sort().join(","), view: window.__study.view() }));
    check(first.walker && first.spots === "gramophone,sill,violin", `her walking motion is loaded and the places she gets up to are found (${first.spots})`);

    // up to the window: dark a moment, then on her feet beside her chair, walking
    await page.evaluate(() => window.__study.start("lookout", 25));
    await page.waitForFunction(() => window.__study.now().walking && !window.__study.now().moving, null, { timeout: 15_000 }).catch(() => undefined);
    // (her bones posed: a frame on her feet)
    await page.evaluate(() => window.__run(0.1, 0.05));
    const setOff = await page.evaluate(() => ({ now: window.__study.now(), at: window.__study.body.position.asArray(), hips: window.__boneAt("左足")[1] }));
    check(setOff.now.walking && setOff.now.spot === "sill" && flat(setOff.at, app(U.up)) < 1.5, `she gets up and sets off from beside her chair (${flat(setOff.at, app(U.up)).toFixed(2)} from where she gets up)`);
    check(setOff.hips > TEST_STUDY.seat[2] * 12.5 + 2, `on her feet, not sitting (hips at ${setOff.hips.toFixed(1)})`);
    const toSill = await page.evaluate(() => window.__run(20, 0.25, () => !window.__study.now().walking));
    const fastest = Math.max(...toSill.slice(1).map((p, i) => flat(p.at, toSill[i].at))) / 0.25;
    const nearTurn = Math.min(...toSill.map((p) => flat(p.at, app(U.toSill[0]))));
    check(toSill.length > 6 && fastest < 1.35 * 12.5 && toSill.slice(0, -3).every((p) => p.w > 0.99), `she walks over at her pace with her walking motion (${(toSill.length * 0.25).toFixed(1)} s, at most ${(fastest / 12.5).toFixed(2)} m/s)`);
    check(nearTurn < 1.5, `round her chair, by the turn marked on her way (${nearTurn.toFixed(2)} from it)`);
    await page.evaluate(() => window.__run(4));
    const atSill = await page.evaluate(() => ({
        now: window.__study.now(),
        at: window.__study.body.position.asArray(),
        yaw: window.__study.body.rotation.y,
        R: window.__boneAt("右手首"),
        L: window.__boneAt("左手首"),
        arms: window.__study.stand.pose.arms,
        seen: window.__seen()
    }));
    const sillTop = app(U.sillTop);
    check(
        atSill.now.doing === "lookout" && flat(atSill.at, app(U.sillTop)) < 3.5 && facing(atSill.yaw, atSill.at, app(U.window)) > 0.9,
        `at the window, facing it (stepped up to ${flat(atSill.at, app(U.sillTop)).toFixed(2)} from the sill's edge; ${atSill.now.doing})`
    );
    check(
        atSill.arms.R > 0.9 && atSill.arms.L > 0.9 && Math.max(dist(atSill.R, sillTop), dist(atSill.L, sillTop)) < 5 && Math.abs(atSill.R[1] - sillTop[1]) < 2,
        `her hands on the sill (wrists ${dist(atSill.R, sillTop).toFixed(1)} and ${dist(atSill.L, sillTop).toFixed(1)} from its middle, ${(atSill.R[1] - sillTop[1]).toFixed(1)} above it)`
    );
    check(atSill.seen.x > 0.02 && atSill.seen.x < 0.98 && atSill.seen.y > 0.02 && atSill.seen.y < 0.98, `the view shows her at the window (${atSill.now.spot}, ${await page.evaluate(() => window.__study.view())})`);

    // on to the gramophone, without sitting down in between
    await page.evaluate(() => {
        const s = window.__study.sound;
        window.__skips = 0;
        const skip = s.skip.bind(s);
        s.skip = () => {
            window.__skips++;
            skip();
        };
        window.__study.start("record", 15);
    });
    const goOn = await page.evaluate(() => window.__study.now());
    check(goOn.walking && !goOn.moving && goOn.spot === "gramophone", `from the window she walks on to the gramophone (no dark in between: ${goOn.moving})`);
    const toGram = await page.evaluate(() => window.__run(20, 0.25, () => !window.__study.now().walking));
    check(toGram.length > 3 && toGram.every((p) => p.spot === "gramophone"), `on her feet all the way (${(toGram.length * 0.25).toFixed(1)} s)`);
    await page.evaluate(() => window.__run(3));
    const lifting = await page.evaluate(() => ({ at: window.__study.body.position.asArray(), yaw: window.__study.body.rotation.y, R: window.__boneAt("右手首"), L: window.__boneAt("左手首"), t: window.__study.now().time }));
    check(flat(lifting.at, app(U.gramophone)) < 3 && facing(lifting.yaw, lifting.at, app(U.record)) > 0.8, `at the gramophone, facing it (${flat(lifting.at, app(U.gramophone)).toFixed(2)} from her place, leaning in)`);
    check(dist(lifting.R, app(U.toneArm)) < 3, `her right hand on the tone arm, lifting it (${dist(lifting.R, app(U.toneArm)).toFixed(1)} from it, ${lifting.t.toFixed(1)} s in)`);
    const edgeAt = app(U.cabinetEdge);
    check(dist(lifting.L, edgeAt) < 2.5 && lifting.L[1] - edgeAt[1] > -0.3 && lifting.L[1] - edgeAt[1] < 1.5, `her other hand on the cabinet's top beside it (wrist ${dist(lifting.L, edgeAt).toFixed(1)} from its edge, ${(lifting.L[1] - edgeAt[1]).toFixed(1)} above it)`);
    // the crank turns from 5.4 s to 9.4 s in (three turns): watch her hand for two seconds of it
    await page.evaluate(() => window.__run(6, 0.25, () => window.__study.now().time >= 6));
    const winding = [];
    for (let i = 0; i < 8; i++) {
        await page.evaluate(() => window.__run(0.25));
        winding.push(await page.evaluate(() => window.__boneAt("右手首")));
    }
    const round = Math.max(...winding.map((p) => dist(p, winding[0])));
    const knob = Math.min(...winding.map((p) => dist(p, app(U.crank))));
    check(round > 0.5 && knob < 3.5, `she winds the crank: her hand goes round by its knob (${round.toFixed(2)} round, ${knob.toFixed(1)} from the knob)`);
    // on past the needle going down (12 s in), still at the gramophone (her 15 s there are not up)
    await page.evaluate(() => window.__run(5));
    const skips = await page.evaluate(() => window.__skips);
    check(skips === 1, `the needle goes down: the music goes on to its next piece (${skips} time(s))`);

    // back to her desk: she walks back and sits down in the dark, in the view she got up in
    await page.evaluate(() => window.__study.start("write", 30));
    await page.evaluate(() => window.__run(25, 0.25, () => !window.__study.now().walking));
    await page.waitForFunction(() => window.__study.spot() === "desk" && !window.__study.now().moving, null, { timeout: 15_000 }).catch(() => undefined);
    await page.evaluate(() => window.__run(1));
    const back = await page.evaluate(() => ({ now: window.__study.now(), view: window.__study.view(), hips: window.__boneAt("左足")[1] }));
    const seatTop = TEST_STUDY.seat[2] * 12.5;
    check(back.now.spot === "desk" && back.now.doing === "write" && back.hips > seatTop && back.hips < seatTop + 3, `back at her desk, sitting and writing (hips at ${back.hips.toFixed(1)}, seat ${seatTop.toFixed(1)}; ${back.now.spot}, ${back.now.doing}${back.now.walking ? ", walking" : ""}${back.now.moving ? ", in the dark" : ""})`);
    check(back.view === first.view, `in the view she got up in (${back.view})`);

    // her violin: she walks over, lifts it off its stand to her shoulder and plays; a focus starts, she puts it back
    const onStand = await page.evaluate(() => window.__study.fiddle());
    check(!!onStand && onStand.phase === "off" && dist(onStand.at, onStand.rest) < 1e-3, `her violin is found on its stand (${JSON.stringify(onStand?.phase)})`);
    await page.evaluate(() => window.__study.start("violin", 40));
    await page.waitForFunction(() => window.__study.now().walking && !window.__study.now().moving, null, { timeout: 15_000 }).catch(() => undefined);
    await page.evaluate(() => window.__run(20, 0.25, () => !window.__study.now().walking));
    await page.evaluate(() => window.__run(1, 0.1));
    const lifting2 = await page.evaluate(() => ({ f: window.__study.fiddle(), now: window.__study.now(), at: window.__study.body.position.asArray() }));
    check(
        lifting2.now.doing === "violin" && flat(lifting2.at, app(U.violin)) < 0.6 && lifting2.f.phase === "lift" && dist(lifting2.f.at, lifting2.f.rest) > 2,
        `by her violin she lifts it off its stand (${lifting2.f.phase}, ${dist(lifting2.f.at, lifting2.f.rest).toFixed(1)} from it, ${flat(lifting2.at, app(U.violin)).toFixed(2)} from her place)`
    );
    await page.evaluate(() => window.__run(3, 0.1));
    const playing = await page.evaluate(() => ({ f: window.__study.fiddle(), neck: window.__boneAt("首"), L: window.__boneAt("左手首") }));
    check(playing.f.phase === "play" && playing.f.amount === 1 && playing.f.weight > 0.99, `then plays it (${playing.f.phase}, on her shoulder ${playing.f.amount})`);
    check(dist(playing.f.at, playing.neck) < 0.45 * 12.5, `under her chin: the violin's middle ${(dist(playing.f.at, playing.neck) / 12.5).toFixed(2)} m from her neck`);
    await page.evaluate(() => window.companion.life.focus(25));
    await page.waitForFunction(() => window.__study.clock().mode === "focus", null, { timeout: 10_000 }).catch(() => undefined);
    let putBack = null;
    for (let i = 0; i < 12 && !putBack; i++) {
        await page.evaluate(() => window.__run(1, 0.1));
        putBack = await page.evaluate(() => (window.__study.fiddle().phase === "off" ? window.__study.fiddle() : null));
    }
    check(!!putBack && dist(putBack.at, putBack.rest) < 1e-3, `a focus starts: she lowers it and it is back on its stand (${putBack ? "back" : JSON.stringify(await page.evaluate(() => window.__study.fiddle()))})`);
    let atDesk = null;
    for (let i = 0; i < 12 && !atDesk; i++) {
        await page.evaluate(() => window.__run(2));
        await sleep(300);
        atDesk = await page.evaluate(() => (window.__study.spot() === "desk" && !window.__study.now().moving ? window.__study.now() : null));
    }
    check(!!atDesk, `and comes back to her desk (${atDesk ? atDesk.doing : await page.evaluate(() => window.__study.spot())})`);
    await page.evaluate(() => window.companion.life.focus(0));
    await page.waitForFunction(() => window.__study.clock().mode !== "focus", null, { timeout: 10_000 }).catch(() => undefined);

    // at the window when a focus starts: she leaves off and comes back to her desk
    await page.evaluate(() => window.__study.start("lookout", 60));
    await page.waitForFunction(() => window.__study.now().walking && !window.__study.now().moving, null, { timeout: 15_000 }).catch(() => undefined);
    await page.evaluate(() => window.__run(20, 0.25, () => !window.__study.now().walking));
    await page.evaluate(() => window.__run(2));
    await page.evaluate(() => window.companion.life.focus(25));
    await page.waitForFunction(() => window.__study.clock().mode === "focus", null, { timeout: 10_000 }).catch(() => undefined);
    let home = null;
    for (let i = 0; i < 12 && !home; i++) {
        await page.evaluate(() => window.__run(2));
        await sleep(300);
        home = await page.evaluate(() => (window.__study.spot() === "desk" && !window.__study.now().moving ? window.__study.now() : null));
    }
    check(!!home && home.doing !== "lookout", `a focus starts while she is at the window: she comes back to her desk (${home ? home.doing : await page.evaluate(() => JSON.stringify(window.__study.now()))})`);
    await page.evaluate(() => window.companion.life.focus(0));
    check(run.errors.length === 0, `no renderer errors${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    await run.app.close();
}

/** A time zone in which it is now about `hour` o'clock (the app's own clock; the test machine's stays as it is) */
function zoneAt(hour) {
    const now = new Date();
    for (let n = -14; n <= 12; n++) {
        // Etc/GMT+n is n hours behind UTC
        if ((((now.getUTCHours() - n) % 24) + 24) % 24 === hour) return `Etc/GMT${n >= 0 ? "+" : "-"}${Math.abs(n)}`;
    }
    return "UTC";
}

export async function bedroomSmoke({ launch, check, sleep, configPath, writeFileSync, modelPath, work, userData }) {
    const roomPath = makeTestBedroom(join(work, "bedroom"));
    writeFileSync(
        configPath,
        JSON.stringify({ models: [{ name: "测试模型（有腿）", path: modelPath }], currentModel: modelPath, home: { rooms: [{ name: "测试卧室", path: roomPath }], currentRoom: roomPath } }, null, 2)
    );
    const run = await launch({ PHROLOVA_FAKE_CHAT: "1", PHROLOVA_STUDY_VISIT_MS: "2000", TZ: zoneAt(23) });
    const hooks = (fn) => run.app.evaluate((_e, body) => new Function("h", body)(globalThis.__phrolovaMain), fn);
    const opened = run.app.waitForEvent("window");
    await hooks("h.home.open()");
    const page = await opened;
    run.watch(page, "bedroom");
    await page.waitForFunction(() => !!window.__study || document.getElementById("message")?.style.display === "block", null, { timeout: 90_000 });
    const msg = await page.evaluate(() => (window.__study ? null : document.getElementById("message").innerText));
    check(!msg, `a .study.json with a bed opens as a bedroom${msg ? `: ${msg}` : ""}`);
    if (msg) {
        await run.app.close();
        return;
    }
    await sleep(1500);
    await page.evaluate(() => window.__study.freeze(true));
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
    const state = () =>
        page.evaluate(() => {
            const S = window.__study;
            const head = S.stage.model.runtimeBones.find((x) => x.name === "頭");
            const hip = S.stage.model.runtimeBones.find((x) => x.name === "左足");
            const world = (b) => {
                const m = b.worldMatrix;
                const v = new S.stage.camera.position.constructor(m[12], m[13], m[14]);
                return v.constructor.TransformCoordinates(v, S.stage.mesh.getWorldMatrix()).asArray();
            };
            return {
                kind: S.scene.kind,
                spot: S.spot(),
                doing: S.doing(),
                view: S.view(),
                variant: S.variant(),
                context: S.context(),
                eyes: S.bed ? S.bed.pose.eyes : null,
                head: world(head),
                hip: world(hip),
                // lying down turns her a quarter round X (on her back), then round her length (onto a side)
                lie: ((n) => (n.rotationQuaternion ? n.rotationQuaternion.toEulerAngles().x : n.rotation.x))(S.stage.scene.getTransformNodeByName("her-lie")),
                roll: S.bed ? S.bed.pose.roll : 0
            };
        });
    await run_(1);
    let st = await state();
    const U = 12.5;
    // Blender (x, y, z) → the app's (-x, z, -y), in MMD units
    const pillow = [-TEST_BEDROOM.pillow[0] * U, TEST_BEDROOM.pillow[2] * U, -TEST_BEDROOM.pillow[1] * U];
    const mattress = TEST_BEDROOM.bed[2] * U;
    check(st.kind === "bedroom" && st.spot === "bed" && st.doing === "lie", `at 11 at night she is in bed already, awake (${st.kind}, ${st.spot}, ${st.doing})`);
    check(Math.abs(st.lie - Math.PI / 2) < 1e-6 && st.view === "床边", `on her back, the view on the bed (${st.lie.toFixed(2)}, ${st.view})`);
    const headOff = Math.hypot(st.head[0] - pillow[0], st.head[2] - pillow[2]);
    check(headOff < 2.5 && st.head[1] > mattress && st.hip[1] > mattress && st.hip[1] < mattress + 3, `her head on the pillow, her hips on the bed (head ${headOff.toFixed(1)} from the pillow; hips ${(st.hip[1] - mattress).toFixed(1)} above the mattress)`);
    check(st.context.includes("卧室") && st.context.includes("躺在床上"), `the chat knows she is lying in bed (${st.context})`);
    const inBed = await waitReaction(hooks, (r) => r.what.what.kind === "arrive");
    check(inBed?.what.what.zone === "bed" && inBed.reaction.kind === "line", `you come in, she is awake in bed: the bed's line (${inBed?.reaction.text})`);
    const bedLines = new Set(LINES.filter((l) => l.cat === "bed_poke").map((l) => l.text));
    let from = await lastReaction(hooks);
    await clickHer(page);
    const bedPoke = await waitReaction(hooks, (r) => r.what.what.kind === "bed_poke", from);
    check(bedPoke?.reaction.kind === "line" && bedLines.has(bedPoke.reaction.text), `a real click on her in bed: one of her lines for that (${bedPoke?.reaction.text})`);

    await page.evaluate(() => window.__study.start("sleep", 900));
    await run_(4);
    st = await state();
    check(st.doing === "sleep" && st.variant === "熄灯" && st.eyes === 1, `asleep: the lamps go out, her eyes close (${st.doing}, ${st.variant}, eyes ${st.eyes})`);
    check(st.context.includes("睡着了"), `the chat knows she is asleep (${st.context})`);
    // she turns over onto her right side (a turn takes about 3 s), still on the bed
    await page.evaluate(() => (window.__study.bed.turns = [{ at: window.__study.bed.time + 0.5, to: "right" }]));
    await run_(4.5);
    st = await state();
    check(Math.abs(st.roll - 0.46 * Math.PI) < 0.02 && st.hip[1] > mattress && st.hip[1] < mattress + 4, `asleep she turns onto her side, still on the bed (roll ${st.roll.toFixed(2)}, hips ${(st.hip[1] - mattress).toFixed(1)} above the mattress)`);

    await page.evaluate(() => window.__study.freeze(false));
    // (the request for your message, not a later one: a long chat log reorganises her memory after she answers)
    const sleptAsked = (await hooks("return h.chat.requests()")).length;
    await page.locator("#chat-text").fill("睡了吗？");
    await page.locator("#chat-text").press("Enter");
    await sleep(1500);
    await page.evaluate(() => window.__study.freeze(true));
    await run_(4);
    st = await state();
    check(st.doing === "lie" && st.variant === "夜里" && st.eyes < 0.2, `you talk, she wakes: the lamp on, her eyes open (${st.doing}, ${st.variant}, eyes ${st.eyes?.toFixed(2)})`);
    // what she was told with your message: what is in the room (only what its file lists), what she does here, and what she did by herself
    const told = String((await askedSince(hooks, sleptAsked))[0]?.messages.at(-1)?.content ?? "");
    check(
        told.includes("「测试卧室」的样子") && told.includes("彼岸花") && told.includes("梳妆台") && !told.includes("留声机") && told.includes("你在这里会做的事："),
        `she knows what is in her bedroom (only what its file lists) and what she does there (${told.match(/「测试卧室」的样子[^\n]{0,60}/)?.[0]})`
    );
    check(
        told.includes("你上次回话以后自己做过的事") && told.includes(`说了「${inBed?.reaction.text}」`) && /在卧室里：[^\n]*(躺着发呆|睡觉)/.test(told),
        `and what she did by herself since: the line she said as you came in, lying in bed, sleeping (${told.match(/在卧室里：[^\n]*/)?.[0]})`
    );
    // asleep again, a click wakes her: still lying there, and she says so
    await page.evaluate(() => window.__study.start("sleep", 900));
    await run_(4);
    from = await lastReaction(hooks);
    await clickHer(page);
    const woken = await waitReaction(hooks, (r) => r.what.what.kind === "woken", from, 8000);
    st = await state();
    const wokenLines = new Set(LINES.filter((l) => l.cat === "woken").map((l) => l.text));
    check(st.doing === "lie" && woken?.reaction.kind === "line" && wokenLines.has(woken.reaction.text), `a real click wakes her: one of her lines for being woken (${st.doing}; ${woken?.reaction.text})`);

    await page.evaluate(() => window.__study.start("write", 30));
    // the room goes dark, she is at the dressing table, it comes back
    await page.evaluate(() => window.__study.freeze(false));
    await sleep(2000);
    await page.evaluate(() => window.__study.freeze(true));
    await run_(2);
    st = await state();
    const seatTop = TEST_STUDY.seat[2] * U;
    check(st.spot === "desk" && st.doing === "write" && st.view === "书桌旁" && Math.abs(st.lie) < 1e-6, `to her dressing table: the view cuts there (${st.spot}, ${st.doing}, ${st.view})`);
    check(st.hip[1] > seatTop && st.hip[1] < seatTop + 3, `she sits on the seat (hips ${(st.hip[1] - seatTop).toFixed(1)} above it)`);
    check(st.context.includes("梳妆台前改谱子"), `said the bedroom's way (${st.context})`);
    const mirror = await page.evaluate(() => {
        const S = window.__study;
        const m = S.stage.scene.meshes.find((x) => /^镜面/.test(x.name) || /^镜面/.test(x.parent?.name ?? ""));
        return { count: S.mirrors.count, on: !!m?.isEnabled(), drawn: S.stage.scene.customRenderTargets.length, group: m?.renderingGroupId };
    });
    check(mirror.count === 1 && mirror.on && mirror.drawn === 1 && mirror.group === 1, `the mirror over her desk shows her reflection (${JSON.stringify(mirror)})`);
    // her dressing table's three: the mirror, her comb and the vase are where her hands go (they were left out once,
    // and she never did any of them)
    const table = await page.evaluate(() => ({ hair: window.__study.poser.can("hair"), comb: window.__study.poser.can("comb"), flowers: window.__study.poser.can("flowers") }));
    check(table.hair && table.comb && table.flowers, `at her dressing table she can tidy her hair, comb it and see to the flowers (${JSON.stringify(table)})`);
    await page.evaluate(() => window.__study.start("flowers", 20));
    await run_(1);
    st = await state();
    check(st.doing === "flowers" && st.spot === "desk", `she sees to the flowers (${st.doing}, ${st.spot})`);
    // …her left hand at them (the vase where the room put it, not at its file position by her feet)
    await run_(2.5);
    const atFlowers = await page.evaluate(() => {
        const S = window.__study;
        const V = S.stage.camera.position.constructor;
        const b = S.stage.model.runtimeBones.find((x) => x.name === "左手首");
        const m = b.worldMatrix;
        const wrist = V.TransformCoordinates(new V(m[12], m[13], m[14]), S.stage.mesh.getWorldMatrix());
        const bunch = S.stage.scene.meshes.find((x) => /^花_/.test(x.name) && x.isEnabled() && x.getTotalVertices() > 0);
        bunch.computeWorldMatrix(true);
        return V.Distance(wrist, bunch.getBoundingInfo().boundingBox.centerWorld);
    });
    check(atFlowers < 4, `…her left hand at them (wrist ${atFlowers.toFixed(1)} from the bunch)`);

    // she says she will lie down a while (「做=…」, by a name from what she does here): she does, once she has said
    // it; one this room does not have (her violin) is nothing
    await page.evaluate(() => window.__study.start("write", 300));
    await hooks(`h.chat.script(["〔平静·做=拉小提琴〕……琴不在这儿。〔微笑·做=躺着发呆〕那我去躺一会儿。"])`);
    await page.evaluate(() => window.__study.freeze(false));
    const doAsked = (await hooks("return h.chat.requests()")).length;
    await page.locator("#chat-text").fill("累了就歇会儿吧");
    await page.locator("#chat-text").press("Enter");
    const asked = await page
        .waitForFunction(() => window.__study.doing() === "lie" && window.__study.spot() === "bed" && !window.__study.moving(), null, { timeout: 20_000 })
        .then(() => true)
        .catch(() => false);
    await page.evaluate(() => window.__study.freeze(true));
    st = await state();
    const toldDo = String((await askedSince(hooks, doAsked))[0]?.messages.at(-1)?.content ?? "");
    check(
        toldDo.includes("你在这里会做的事：") && toldDo.includes("躺着发呆") && toldDo.includes("梳头") && toldDo.includes("摆花") && toldDo.includes("做=名字"),
        `with your message she is told what she does here (combing her hair and the flowers too), by the names 「做=…」 takes (${toldDo.match(/你在这里会做的事：[^\n]{0,60}/)?.[0]})`
    );
    check(asked, `she says she will lie down (「做=躺着发呆」) and goes to bed (${st.spot}, ${st.doing})`);

    await page.evaluate(() => window.__study.freeze(false));
    const closed = page.waitForEvent("close", { timeout: 40_000 });
    await page.locator("#btn-out").click();
    await closed;
    if (userData) {
        await sleep(500);
        const logDir = join(userData, "弗洛洛的记忆", "聊天记录");
        // in time order, not by file: this run's clock (her 23:00) can put the visit on an earlier day's file than
        // the study run before it wrote to
        const visits = (existsSync(logDir) ? readdirSync(logDir) : [])
            .filter((f) => f.endsWith(".jsonl"))
            .flatMap((f) => readFileSync(join(logDir, f), "utf8").split("\n"))
            .filter((l) => l.trim())
            .map((l) => JSON.parse(l))
            .filter((e) => e.role === "event" && e.together === "study")
            .sort((a, b) => new Date(a.t).getTime() - new Date(b.t).getTime())
            .slice(-2);
        check(
            visits.length === 2 && visits[0].text.startsWith("对方打开了卧室") && visits[1].text.startsWith("对方离开了卧室") && /睡觉|躺着发呆/.test(visits[1].text),
            `her memory: the visit was to the bedroom, and what she did there (${visits.map((e) => e.text).join(" / ")})`
        );
    }
    check(run.errors.length === 0, `no renderer errors${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    await run.app.close();
}

/**
 * A look at the roof terrace's picture on the screen. `look(dt, want)` draws the next frame `dt` seconds on (the
 * clock is stopped) and reads it back, in parts of the room's picture well to either side of her (TEST_DECK's rows
 * and columns): how bright each is (`mean`), how many of its pixels differ from the frame looked at before by more
 * than a few levels (`changed` of `n`), by how much at most (`max`); with `want`, how bright the room's own picture
 * is in the same places. Also the lantern's flame then, and how strong each of her lamps is.
 */
function deckLook(page) {
    const { rows, lit } = TEST_DECK;
    const sides = [
        [6, lit - 22],
        [320 - lit + 22, 314]
    ];
    const parts = {
        sky: { rows: [3, rows.far - 3], cols: sides },
        // (the sky over the columns the lantern lights)
        skyLit: { rows: [3, rows.far - 3], cols: [sides[0]] },
        // (gulls fly over the upper part by day)
        seaTop: { rows: [rows.sea + 3, 89], cols: sides },
        seaLow: { rows: [96, rows.near - 3], cols: sides },
        lit: { rows: [rows.near + 6, 174], cols: [sides[0]] },
        still: { rows: [rows.near + 6, 174], cols: [sides[1]] }
    };
    return (dt, want = false) =>
        page.evaluate(
            async ([d, withWant, parts]) => {
                const S = window.__study;
                S.step(d);
                // (read in the same breath: the frame is gone once the page has shown it)
                const gl = S.stage.engine._gl;
                const w = gl.drawingBufferWidth;
                const h = gl.drawingBufferHeight;
                const px = new Uint8Array(w * h * 4);
                const bound = gl.getParameter(gl.FRAMEBUFFER_BINDING);
                if (bound) gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
                if (bound) gl.bindFramebuffer(gl.FRAMEBUFFER, bound);
                const before = window.__deckLook?.length === px.length ? window.__deckLook : null;
                window.__deckLook = px;
                const flame = S.fx.flame(0);
                const on = S.scene.lights.filter((l) => l.variant === null || l.variant === S.variant());
                const lamps = Object.fromEntries(S.lights.lights.map((l) => [on[Number(l.name.slice("study-".length))]?.name ?? l.name, l.intensity]));
                const plate = S.stage.scene.layers.filter((l) => l.name.startsWith("plate-") && l.texture).pop();
                const size = plate.texture.getSize();
                const m = plate.texture.getTextureMatrix().m;
                let own = null;
                if (withWant) {
                    const img = new Image();
                    img.crossOrigin = "anonymous";
                    img.src = plate.texture.url;
                    await img.decode();
                    const c = document.createElement("canvas");
                    c.width = img.naturalWidth;
                    c.height = img.naturalHeight;
                    const g = c.getContext("2d");
                    g.drawImage(img, 0, 0);
                    own = g.getImageData(0, 0, c.width, c.height).data;
                }
                const out = {};
                for (const name of Object.keys(parts)) out[name] = { n: 0, mean: 0, want: 0, changed: 0, max: 0 };
                for (let y = 1; y < h; y += 2) {
                    for (let x = 1; x < w; x += 2) {
                        // the picture's own place at this pixel of the window (the window may show less than all of it)
                        const u = (x + 0.5) / w;
                        const v = (y + 0.5) / h;
                        const col = (m[0] * u + m[4] * v + m[8]) * size.width;
                        const row = (1 - (m[1] * u + m[5] * v + m[9])) * size.height;
                        for (const name in parts) {
                            const p = parts[name];
                            if (row < p.rows[0] || row >= p.rows[1] || !p.cols.some((c) => col >= c[0] && col < c[1])) continue;
                            const o = out[name];
                            const i = (y * w + x) * 4;
                            o.n++;
                            o.mean += (px[i] + px[i + 1] + px[i + 2]) / 3;
                            if (own) {
                                const j = (Math.floor(row) * size.width + Math.floor(col)) * 4;
                                o.want += (own[j] + own[j + 1] + own[j + 2]) / 3;
                            }
                            if (before) {
                                const diff = Math.max(Math.abs(px[i] - before[i]), Math.abs(px[i + 1] - before[i + 1]), Math.abs(px[i + 2] - before[i + 2]));
                                if (diff > 12) o.changed++;
                                if (diff > o.max) o.max = diff;
                            }
                        }
                    }
                }
                for (const o of Object.values(out)) {
                    o.mean /= o.n || 1;
                    o.want /= o.n || 1;
                }
                return { flame, lamps, parts: out, size: [w, h] };
            },
            [dt, want, parts]
        );
}

export async function deckSmoke({ launch, check, sleep, configPath, writeFileSync, modelPath, work }) {
    const roomPath = makeTestDeck(join(work, "deck"));
    writeFileSync(
        configPath,
        JSON.stringify({ models: [{ name: "测试模型（有腿）", path: modelPath }], currentModel: modelPath, home: { rooms: [{ name: "测试观景台", path: roomPath }], currentRoom: roomPath } }, null, 2)
    );
    // her evening (the town's lights dim after midnight by her clock, and the cloud machine runs on UTC)
    const run = await launch({ PHROLOVA_FAKE_CHAT: "1", TZ: zoneAt(21) });
    const hooks = (fn) => run.app.evaluate((_e, body) => new Function("h", body)(globalThis.__phrolovaMain), fn);
    const opened = run.app.waitForEvent("window");
    await hooks("h.home.open()");
    const page = await opened;
    run.watch(page, "deck");
    await page.waitForFunction(() => !!window.__study || document.getElementById("message")?.style.display === "block", null, { timeout: 90_000 });
    const msg = await page.evaluate(() => (window.__study ? null : document.getElementById("message").innerText));
    check(!msg, `a .study.json with a balustrade opens as a roof terrace${msg ? `: ${msg}` : ""}`);
    if (msg) {
        await run.app.close();
        return;
    }
    await sleep(1500);
    await page.evaluate(() => window.__study.freeze(true));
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
    const state = () =>
        page.evaluate(() => {
            const S = window.__study;
            const world = (name) => {
                const b = S.stage.model.runtimeBones.find((x) => x.name === name);
                const m = b.worldMatrix;
                const v = new S.stage.camera.position.constructor(m[12], m[13], m[14]);
                return v.constructor.TransformCoordinates(v, S.stage.mesh.getWorldMatrix()).asArray();
            };
            return {
                kind: S.scene.kind,
                spot: S.spot(),
                doing: S.doing(),
                view: S.view(),
                variant: S.variant(),
                context: S.context(),
                body: S.body.position.asArray(),
                wristR: world("右手首"),
                wristL: world("左手首"),
                hip: world("左足"),
                fx: S.fx.debug,
                push: S.wind.push,
                marks: S.stand ? Object.keys(S.stand.pose.marks).filter((k) => S.stand.pose.marks[k]) : []
            };
        });
    const U = 12.5;
    // Blender (x, y, z) → the app's (-x, z, -y), in MMD units
    const app = (p) => [-p[0] * U, p[2] * U, -p[1] * U];
    await run_(3);
    let st = await state();
    const rail = app(TEST_DECK.rail);
    const topY = TEST_DECK.top[2] * U;
    check(st.kind === "deck" && st.spot === "rail" && st.doing === "gaze" && st.view === "栏杆边", `she starts at the balustrade, looking out, the view on her there (${st.spot}, ${st.doing}, ${st.view})`);
    // this camera is focused on her: her cup on the table behind, out of focus in such a picture, is not drawn
    const cupDrawn = () => page.evaluate(() => window.__study.props.props.get("cup").meshes.map((m) => m.isVisible));
    await run_(0.25);
    let drawn = await cupDrawn();
    check(drawn.length > 0 && drawn.every((v) => !v), `her cup lying where this camera's picture is out of focus is not drawn (${drawn})`);
    // she stands a little nearer the balustrade than the mark (toward Blender -Y = app +Z)
    const off = [st.body[0] - rail[0], st.body[2] - rail[2]];
    check(Math.abs(off[0]) < 0.5 && off[1] >= -0.1 && off[1] < 0.45 * U, `on her feet at the balustrade (${off.map((v) => v.toFixed(1))} from the mark)`);
    check(
        [st.wristR, st.wristL].every((w) => w[1] > topY - 0.12 * U && w[1] < topY + 0.3 * U),
        `her forearms rest on its top (wrists ${((st.wristR[1] - topY) / U).toFixed(2)} m, ${((st.wristL[1] - topY) / U).toFixed(2)} m above it)`
    );
    check(st.push > 0, `the sea breeze blows (${st.push.toFixed(3)} of gravity sideways)`);
    check(st.context.includes("观景台") && /眼前/.test(st.context), `the chat knows she is on the terrace and what she sees (${st.context})`);

    // the light of day, held: night has the town's lights over the picture, day has none
    await page.evaluate(() => window.__study.setSky({ phase: "night", rain: false }));
    await sleep(1500);
    await run_(1);
    st = await state();
    check(st.variant === "夜里" && st.fx.lights.filter(Boolean).length === 3 && st.fx.levels[0] === 1, `night: its lighting, the town's three light pictures added at full (${st.variant}, ${JSON.stringify(st.fx)})`);
    check(st.context.includes("夜里"), `the chat is told it is night (${st.context})`);
    const layers = await page.evaluate(() => window.__study.stage.scene.layers.filter((l) => l.isEnabled && l.name.startsWith("deck-lights")).length);
    check(layers === 3, `the lights are drawn (${layers} layers)`);

    // The picture is alive (deck.ts): the room's picture, each group of lights and the lighthouse are drawn with
    // their own shaders, the windows' pictures cut into their lights (the pictures are read a moment after they load)
    const living = async (want, ms = 60_000) => {
        const until = Date.now() + ms;
        for (;;) {
            await run_(0.25);
            const l = (await state()).fx.living;
            if (want(l) || Date.now() > until) return l;
            await sleep(250);
        }
    };
    const brief = (l) => JSON.stringify({ plates: l.plates, lights: l.lights, beams: l.beams, cut: l.cut, share: l.share, shaders: l.shaders });
    let alive = await living((l) => l.shaders && l.plates === 1 && l.lights === 3 && l.beams === 1 && l.cut === 2 && l.share === 1);
    check(alive.shaders && alive.plates === 1 && alive.lights === 3 && alive.beams === 1, `the picture is drawn alive: the room's picture, its three groups of lights, the lighthouse's beam (${brief(alive)})`);
    check(alive.cut === 2 && alive.share === 1, `the windows' two pictures are cut into their lights (each shimmers on its own), the night's picture has the lantern's share of its light (${brief(alive)})`);
    check(alive.sea.wobble === 1 && alive.sea.level === TEST_DECK.sea[2] && alive.blur["栏杆边"] === 0, `the sea is where the room marks it, the view in focus (${JSON.stringify(alive.sea)}, ${JSON.stringify(alive.blur)})`);
    // the night's real stars (stars.ts) drawn over its sky (the picture's own taken out), the Milky Way and now and
    // then a shooting star: one sky for the view, every star down to the faintest on a dark night (the sun held 25° down)
    let sky = (await state()).fx.sky;
    for (let i = 0; i < 20 && !sky.drawn; i++) {
        await run_(0.5);
        sky = (await state()).fx.sky;
    }
    check(sky.layers === 1 && sky.level === 1 && sky.faintest >= 8 && sky.drawn > 30, `night: the real stars are drawn over the sky (${JSON.stringify(sky)})`);
    await page.evaluate(() => window.__study.fx.shootingStar());
    await run_(0.1, 0.05);
    const meteor = await page.evaluate(() => {
        const l = window.__study.stage.scene.layers.find((x) => x.name === "deck-stars");
        return { on: !!l?.isEnabled, along: l?.meteors[0] ?? 0, bright: l?.meteors[1] ?? 0, sky: window.__study.fx.debug.sky };
    });
    check(meteor.on && meteor.sky.fallen >= 1 && meteor.along > 0 && meteor.along < 1 && meteor.bright > 0, `a shooting star crosses it (${JSON.stringify(meteor)})`);
    // … and what is on the screen (the film's grain off: it changes every pixel every frame)
    await page.evaluate(() => window.__study.film.setOn(false));
    const look = deckLook(page);
    const seen = [await look(0.25, true), await look(0.6)];
    // (until the lantern's flame has wavered a little: it does all the time, by a tenth or so)
    const flames = () => seen.map((l) => l.flame);
    while (seen.length < 14 && Math.max(...flames()) - Math.min(...flames()) < 0.03) seen.push(await look(0.37));
    const parts = (l) => JSON.stringify(Object.fromEntries(Object.entries(l.parts).map(([k, v]) => [k, `${v.changed}/${v.n} ≤${v.max}`])));
    check(seen[1].parts.seaTop.n > 200 && seen[1].parts.still.n > 200 && seen[1].parts.lit.n > 200, `the look takes in the sea and the terrace to either side of her (${parts(seen[1])})`);
    check(seen[1].parts.seaTop.changed >= 12 && seen[1].parts.seaLow.changed >= 12, `night: the lights on the water break up and the streaks lying on it move (${parts(seen[1])})`);
    // (her own soft shadow on the floor may come and go by a level or two there; the sea's changes are tens of levels)
    const still = Math.max(...seen.slice(1).map((l) => l.parts.still.max));
    check(still <= 6 && Math.abs(seen[0].parts.still.mean - seen[0].parts.still.want) < 3, `… the terrace itself keeps still, and is the room's own picture (changes by ${still} at most; ${seen[0].parts.still.mean.toFixed(1)} for ${seen[0].parts.still.want.toFixed(1)})`);
    check(seen.slice(1).some((l) => l.parts.sky.changed >= 3), `… the stars over it twinkle (${seen.map((l) => `${l.parts.sky.changed}/${l.parts.sky.n}`).join(", ")})`);
    const lo = seen.reduce((a, b) => (b.flame < a.flame ? b : a));
    const hi = seen.reduce((a, b) => (b.flame > a.flame ? b : a));
    const waver = (1 + hi.flame) / (1 + lo.flame);
    check(
        waver > 1.01 && Math.abs(hi.parts.lit.mean / lo.parts.lit.mean - waver) < 0.012,
        `the lantern's flame wavers, and what it lights in the picture with it (${(hi.parts.lit.mean / lo.parts.lit.mean).toFixed(4)} for ${waver.toFixed(4)}, ${seen.length} looks)`
    );
    // The picture of the lantern's share is white up those columns, sky and all (a real room's is: by night the
    // haze in front of the sky is lit by the lantern). A sky must not go dim with a flame, so only the terrace
    // wavers. Told with the flame held low, then high (the picture's own value for it, whatever the clock says):
    // the sky is dark and has stars and lights that shimmer on their own, the flame's few hundredths would not show
    // (the stars held still meanwhile: they twinkle all over the sky)
    const holdFlame = (value) =>
        page.evaluate((f) => {
            const plate = window.__study.stage.scene.layers.filter((l) => l.name.startsWith("plate-") && l.texture).pop();
            const stars = window.__study.stage.scene.layers.find((l) => l.name === "deck-stars");
            if (f === null) {
                Object.defineProperty(plate.life, 1, { configurable: true, enumerable: true, writable: true, value: 0 });
                if (stars) Object.defineProperty(stars.stars, 1, { configurable: true, enumerable: true, writable: true, value: 0 });
            } else {
                Object.defineProperty(plate.life, 1, { configurable: true, enumerable: true, get: () => f, set: () => undefined });
                if (stars) Object.defineProperty(stars.stars, 1, { configurable: true, enumerable: true, get: () => 0, set: () => undefined });
            }
        }, value);
    await holdFlame(-0.25);
    const low = await look(0.25);
    await holdFlame(0.1);
    const high = await look(0.25);
    await holdFlame(null);
    const held = (part) => high.parts[part].mean / low.parts[part].mean;
    check(
        high.parts.skyLit.n > 200 && Math.abs(held("lit") - 1.1 / 0.75) < 0.03 && Math.abs(held("skyLit") - 1) < 0.03,
        `… the terrace only, not the sky over it (flame held at -0.25 and 0.1: the terrace ${held("lit").toFixed(3)} for ${(1.1 / 0.75).toFixed(3)}, the sky ${held("skyLit").toFixed(3)})`
    );
    check(
        lo.lamps["灯笼"] > 0 && Math.abs(hi.lamps["灯笼"] / lo.lamps["灯笼"] - waver) < 1e-4 && Object.keys(lo.lamps).every((k) => k === "灯笼" || lo.lamps[k] === hi.lamps[k]),
        `… and its light on her (${JSON.stringify(lo.lamps)}, ${JSON.stringify(hi.lamps)})`
    );

    await page.evaluate(() => window.__study.setSky({ phase: "day", rain: false }));
    await sleep(1000);
    await run_(2);
    st = await state();
    check(st.variant === "白天" && st.fx.lights.every((f) => !f) && st.fx.levels[0] === 0, `day: the day's lighting, no town lights (${st.variant}, ${JSON.stringify(st.fx)})`);
    alive = await living((l) => l.shaders && l.plates === 1 && l.lights === 0 && l.beams === 0 && l.share === 0);
    check(alive.shaders && alive.plates === 1 && alive.lights === 0 && alive.beams === 0 && alive.share === 0, `by day the lights' layers, the lighthouse's beam and the lantern are gone (${brief(alive)})`);
    const day = [await look(0.25, true), await look(0.6)];
    check(day[1].parts.seaLow.changed >= 12, `day: the sea's ripples travel (${parts(day[1])})`);
    check(day[1].parts.still.max <= 6 && Math.abs(day[0].parts.still.mean - day[0].parts.still.want) < 3, `… the terrace keeps still (${day[1].parts.still.max}; ${day[0].parts.still.mean.toFixed(1)} for ${day[0].parts.still.want.toFixed(1)})`);
    // The day's clouds drift (its whole sky, study.json's sky): held where they were rendered the sky is the room's own
    // picture; held a little way round it changes, and the terrace does not. No stars by day
    for (let i = 0; i < 20 && !(await state()).fx.sky.drifting; i++) await run_(0.5);
    sky = (await state()).fx.sky;
    await page.evaluate(() => window.__study.fx.holdDrift(0));
    const calm = [await look(0.25, true), await look(0.25)];
    await page.evaluate(() => window.__study.fx.holdDrift(0.2));
    const blown = await look(0.25);
    await page.evaluate(() => window.__study.fx.holdDrift(null));
    check(sky.drifting === 1 && sky.layers === 0 && sky.level === 0, `by day: the clouds drift, no stars (${JSON.stringify(sky)})`);
    check(Math.abs(calm[0].parts.sky.mean - calm[0].parts.sky.want) < 3, `… held where they were rendered, the sky is the room's own picture (${calm[0].parts.sky.mean.toFixed(1)} for ${calm[0].parts.sky.want.toFixed(1)})`);
    check(blown.parts.sky.changed >= 12 && blown.parts.still.max <= 6, `… a little way round, the sky changes and the terrace keeps still (${parts(blown)})`);
    await page.evaluate(() => window.__study.film.setOn(window.__study.prefs().film));

    // pointing at the lighthouse (she names it most times: here every time)
    const beforeSight = await lastReaction(hooks);
    await page.evaluate(() => {
        const random = Math.random;
        Math.random = () => 0.1;
        try {
            window.__study.start("point", 12);
        } finally {
            Math.random = random;
        }
    });
    await run_(4);
    st = await state();
    check(st.doing === "point" && st.marks.includes("pointing"), `she points something out across the bay (${st.doing}, ${st.marks})`);
    check(st.context.includes("指着灯塔"), `the chat knows what she points at (${st.context})`);
    const sight = await waitReaction(hooks, (r) => r.what.what.kind === "sight", beforeSight, 8000);
    const dayLighthouse = new Set(LINES.filter((l) => l.cat === "sight" && l.zone === "灯塔" && !l.dark).map((l) => l.text));
    check(sight?.what.what.name === "灯塔" && sight.what.what.dark === false && dayLighthouse.has(sight.reaction.text), `she names it: a daytime line about the lighthouse (${sight?.reaction.text})`);

    // to the bench for tea: the view cuts to it and she sits
    await page.evaluate(() => window.__study.freeze(false));
    await page.evaluate(() => window.__study.start("tea", 30));
    await sleep(2500);
    await page.evaluate(() => window.__study.freeze(true));
    await run_(2);
    st = await state();
    const seatTop = TEST_STUDY.seat[2] * U;
    check(st.spot === "desk" && st.doing === "tea" && st.view === "书桌旁", `to the bench for tea: the view cuts there (${st.spot}, ${st.doing}, ${st.view})`);
    check(st.hip[1] > seatTop && st.hip[1] < seatTop + 3, `she sits on it (hips ${(st.hip[1] - seatTop).toFixed(1)} above it)`);
    check(st.context.includes("长椅"), `said the terrace's way (${st.context})`);

    // ---- what stands and lies on the bench's table ----
    // (the film's grain off: it changes every pixel every frame)
    await page.evaluate(() => window.__study.film.setOn(false));
    /** One frame on, then the colour on the screen at each point of the room (app space): the mean of 3 x 3 pixels */
    const coloursAt = (points, dt = 1 / 30) =>
        page.evaluate(
            async ([pts, d]) => {
                const S = window.__study;
                const scene = S.stage.scene;
                S.step(d);
                const gl = S.stage.engine._gl;
                const w = gl.drawingBufferWidth;
                const h = gl.drawingBufferHeight;
                const bound = gl.getParameter(gl.FRAMEBUFFER_BINDING);
                if (bound) gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                const V = S.stage.camera.position.constructor;
                const eng = scene.getEngine();
                const rw = eng.getRenderWidth();
                const rh = eng.getRenderHeight();
                const cam = scene.activeCamera ?? S.stage.camera;
                const one = S.stage.mesh.getWorldMatrix().constructor.Identity();
                const out = pts.map((p) => {
                    const at = V.Project(new V(...p), one, scene.getTransformMatrix(), cam.viewport.toGlobal(rw, rh));
                    const b = new Uint8Array(4 * 9);
                    gl.readPixels(Math.round((at.x / rw) * w) - 1, Math.round((1 - at.y / rh) * h) - 1, 3, 3, gl.RGBA, gl.UNSIGNED_BYTE, b);
                    const c = [0, 0, 0];
                    for (let i = 0; i < b.length; i += 4) for (let k = 0; k < 3; k++) c[k] += b[i + k] / 9;
                    return c;
                });
                if (bound) gl.bindFramebuffer(gl.FRAMEBUFFER, bound);
                return out;
            },
            [points, dt]
        );
    const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    const rgb = (c) => c.map((x) => Math.round(x)).join(",");
    // her shadow darkens only the stand-in face the camera sees: with the same darkening on every face drawn, the pot
    // (a box in a box: four faces behind one another) is left as bright as the bare table beside it
    const { pot, bare, cupLight } = TEST_DECK;
    const table = [app(pot), app(bare)];
    const nearest = await page.evaluate(() => window.__study.proxies.nearest);
    const asIs = await coloursAt(table);
    await page.evaluate(() => window.__study.proxies.setFlat(0.5));
    const darkened = await coloursAt(table);
    await page.evaluate(() => window.__study.proxies.setFlat(0));
    const left = darkened.map((c, i) => lum(c) / Math.max(1, lum(asIs[i])));
    check(
        nearest === true && Math.abs(left[0] - left[1]) < 0.04 && left[1] > 0.2 && left[1] < 0.36,
        `her shadow darkens the stand-in face the camera sees only: a pot that is a box in a box as much as the bare table (${left.map((x) => x.toFixed(3))} of the light left)`
    );

    // her cup put down: lying there it is lit by what the room measured there (green from above, red from the
    // sides), not by her lamps; and it is drawn again from this camera
    await page.evaluate(() => window.__study.start("stretch", 30));
    const cupDown = async () => {
        for (let i = 0; i < 40; i++) {
            await run_(0.25);
            if (await page.evaluate(() => window.__study.props.props.get("cup").meshes[0].position.length() < 1e-3)) return true;
        }
        return false;
    };
    const down = await cupDown();
    await run_(3);
    drawn = await cupDrawn();
    const cup = TEST_STUDY.cup;
    // the middle of its side facing the camera, the middle of its top, and the table just in front of it
    const cupSpots = [app([cup[0], cup[1] - 0.04, cup[2] + 0.045]), app([cup[0], cup[1], cup[2] + 0.09]), app([cup[0], cup[1] - 0.055, cup[2]])];
    const inRoom = await coloursAt(cupSpots);
    // as shown: (the measured light, as much more as the cup is whiter than the measuring cube) squeezed toward white
    const shown = (v, albedo) => {
        const l = ((v / (1 - v)) * albedo) / 0.8;
        const s = l / (1 + l);
        return 255 * (s <= 0.0031308 ? 12.92 * s : 1.055 * s ** (1 / 2.4) - 0.055);
    };
    const wantSide = [shown(cupLight.side[0], 0.9), shown(cupLight.side[1], 0.9), shown(cupLight.side[2], 0.88)];
    const wantTop = [shown(cupLight.up[0], 0.9), shown(cupLight.up[1], 0.9), shown(cupLight.up[2], 0.88)];
    const apart = (c, want) => Math.max(...c.map((x, k) => Math.abs(x - want[k])));
    check(down && drawn.every((v) => v), `her cup is back on the table, and drawn from this camera (down ${down}, drawn ${drawn})`);
    check(
        apart(inRoom[0], wantSide) < 8 && apart(inRoom[1], wantTop) < 8,
        `lying there it is lit by the light the room measured there: its side ${rgb(inRoom[0])} for ${rgb(wantSide)}, its top ${rgb(inRoom[1])} for ${rgb(wantTop)}`
    );
    // without the room's light it is lit as she is (no green top), and the table in front of it is no longer shaded by it
    await page.evaluate(() => window.__study.props.setRoomLight("cup", null));
    await run_(5);
    const byHer = await coloursAt(cupSpots);
    check(
        byHer[1][1] < 1.5 * byHer[1][0] && apart(byHer[0], wantSide) > 30,
        `… and by her lamps when the room measured none (its side ${rgb(byHer[0])}, its top ${rgb(byHer[1])})`
    );
    check(
        lum(inRoom[2]) < 0.94 * lum(byHer[2]),
        `lying in the room's light it keeps a little light off the table round it (${lum(inRoom[2]).toFixed(1)} in front of it; ${lum(byHer[2]).toFixed(1)} without)`
    );
    await page.evaluate(() => window.__study.film.setOn(window.__study.prefs().film));

    await page.evaluate(() => window.__study.freeze(false));
    const closed = page.waitForEvent("close", { timeout: 40_000 });
    await page.locator("#btn-out").click();
    await closed;
    check(run.errors.length === 0, `no renderer errors${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    await run.app.close();
}

export async function washroomSmoke({ launch, check, sleep, configPath, writeFileSync, modelPath, work, userData }) {
    const roomPath = makeTestWashroom(join(work, "washroom"));
    writeFileSync(
        configPath,
        JSON.stringify({ models: [{ name: "测试模型（有腿）", path: modelPath }], currentModel: modelPath, home: { rooms: [{ name: "测试洗漱间", path: roomPath }], currentRoom: roomPath } }, null, 2)
    );
    const run = await launch({ PHROLOVA_FAKE_CHAT: "1", PHROLOVA_STUDY_VISIT_MS: "2000", TZ: zoneAt(21) });
    const hooks = (fn) => run.app.evaluate((_e, body) => new Function("h", body)(globalThis.__phrolovaMain), fn);
    const opened = run.app.waitForEvent("window");
    await hooks("h.home.open()");
    const page = await opened;
    run.watch(page, "washroom");
    await page.waitForFunction(() => !!window.__study || document.getElementById("message")?.style.display === "block", null, { timeout: 90_000 });
    const msg = await page.evaluate(() => (window.__study ? null : document.getElementById("message").innerText));
    check(!msg, `a .study.json with a basin and no seat opens as a washroom${msg ? `: ${msg}` : ""}`);
    if (msg) {
        await run.app.close();
        return;
    }
    await sleep(1500);
    await page.evaluate(() => window.__study.freeze(true));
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
    // a cut to another place (the room goes dark and comes back) runs on the real clock
    const cut = async () => {
        await page.evaluate(() => window.__study.freeze(false));
        await sleep(2500);
        await page.evaluate(() => window.__study.freeze(true));
    };
    const state = () =>
        page.evaluate(() => {
            const S = window.__study;
            const bone = (name) => S.stage.model.runtimeBones.find((x) => x.name === name);
            const world = (b) => {
                const m = b.worldMatrix;
                const v = new S.stage.camera.position.constructor(m[12], m[13], m[14]);
                return v.constructor.TransformCoordinates(v, S.stage.mesh.getWorldMatrix()).asArray();
            };
            const brush = S.stage.scene.meshes.find((m) => /牙刷/.test(m.name) || /牙刷/.test(m.parent?.name ?? ""));
            const her = [S.stage.mesh, ...S.stage.mesh.getChildMeshes()];
            const steamPic = S.stage.scene.layers.find((l) => l.name === "study-steam");
            return {
                kind: S.scene.kind,
                spot: S.spot(),
                doing: S.doing(),
                view: S.view(),
                context: S.context(),
                body: S.body.position.asArray(),
                head: world(bone("頭")),
                hip: world(bone("左足")),
                wrist: world(bone("右手首")),
                brush: brush ? brush.getBoundingInfo().boundingBox.centerWorld.asArray() : null,
                // 0x10000000: a layer no camera of the room draws (only the frosted glass's picture of her)
                hidden: her.every((m) => m.layerMask === 0x10000000),
                shown: her.every((m) => m.layerMask === 0x0fffffff),
                frosted: S.frosted?.count ?? 0,
                steam: S.steam(),
                steamPic: steamPic ? { on: steamPic.isEnabled, level: S.steamLayer.level } : null
            };
        });
    const U = 12.5;
    // Blender (x, y, z) → the app's (-x, z, -y), in MMD units
    const app = (p) => [-p[0] * U, p[2] * U, -p[1] * U];
    const sink = app(TEST_WASHROOM.sink);
    const counter = 0.84 * U;
    await run_(1);
    let st = await state();
    check(st.kind === "washroom" && st.spot === "sink" && st.view === "洗手台前", `she stands at the basin (${st.kind}, ${st.spot}, ${st.view})`);
    const off = Math.hypot(st.body[0] - sink[0], st.body[2] - sink[2]);
    check(off < 3 && st.hip[1] > 0.4 * (st.head[1] - st.body[1]), `on her feet where the basin's mark is (${off.toFixed(1)} from it; hips ${st.hip[1].toFixed(1)}, head ${st.head[1].toFixed(1)})`);
    check(st.context.includes("洗漱间"), `the chat knows she is in her washroom (${st.context})`);
    const cameIn = await waitReaction(hooks, (r) => r.what.what.kind === "arrive");
    check(cameIn?.what.what.zone === "washroom" && cameIn.reaction.kind === "line", `you come in: a line for the washroom (${cameIn?.reaction.text})`);

    await page.evaluate(() => window.__study.start("brush", 40));
    await run_(5);
    st = await state();
    const inHand = st.brush ? Math.hypot(...st.brush.map((v, i) => v - st.wrist[i])) : 99;
    check(st.doing === "brush" && st.brush && inHand < 4 && st.brush[1] > counter + 3, `brushing her teeth: the toothbrush in her hand, up off the counter (${inHand.toFixed(1)} from her wrist, ${st.brush ? (st.brush[1] - counter).toFixed(1) : "-"} above the counter)`);
    check(st.context.includes("刷牙"), `the chat knows she is brushing her teeth (${st.context})`);

    await page.evaluate(() => window.__study.start("shower", 300));
    await cut();
    await run_(10);
    st = await state();
    check(st.spot === "shower" && st.doing === "shower", `into the shower (${st.spot}, ${st.doing})`);
    check(st.hidden && st.frosted === 1, `behind the frosted glass: nothing of her drawn in the room, only her blur on the glass (hidden ${st.hidden}, ${st.frosted} pane)`);
    check(st.steam.flow > 0.5 && st.steam.steam > 0, `the water runs, the room starts to steam up (water ${st.steam.flow.toFixed(2)}, steam ${st.steam.steam.toFixed(3)})`);
    // and is heard: what the washroom's water sends out (its own meter), a moment later on the real clock
    await sleep(600);
    const heard = await page.evaluate(() => ({ loud: window.__study.water?.loudness() ?? -1, recorded: !!window.__study.water?.recorded }));
    check(heard.loud > 0.01 && heard.recorded, `the shower is heard: the room's recording of it (${heard.loud.toFixed(3)} rms, recording ${heard.recorded})`);
    check(st.context.includes("淋浴") && st.context.includes("穿着衣服") && st.context.includes("不暧昧"), `the chat knows she is in the shower, dressed, you outside (${st.context})`);
    // you step out and come back while she showers: she answers through the door
    let from = await lastReaction(hooks);
    await hooks("h.home.away()");
    await sleep(1300);
    // (the room is no longer drawn while you are away: its water goes quiet of itself, not left running)
    const awayHeard = await page.evaluate(() => window.__study.water?.loudness() ?? -1);
    check(awayHeard >= 0 && awayHeard < 0.003, `away on another desktop: the room's water is not heard any more (${awayHeard.toFixed(4)} rms)`);
    await hooks("h.home.back()");
    const door = await waitReaction(hooks, (r) => r.what.what.kind === "arrive", from);
    const showerLines = new Set(LINES.filter((l) => l.cat === "arrive" && l.zone === "shower").map((l) => l.text));
    check(door?.what.what.zone === "shower" && showerLines.has(door.reaction.text), `back while she showers: her line through the door (${door?.reaction.text})`);
    await page.evaluate(() => window.__study.freeze(true));

    // out of the shower, the room steamed up: the misted mirror, wiped with the mouse
    await page.evaluate(() => window.__study.setSteam(0.9));
    await page.evaluate(() => window.__study.start("mirror", 30));
    await cut();
    await run_(2);
    st = await state();
    check(st.spot === "sink" && st.shown, `back at the basin, drawn again (${st.spot}, shown ${st.shown})`);
    check(st.steamPic?.on && st.steamPic.level > 0.9, `the steamed-up picture over the room (${JSON.stringify(st.steamPic)})`);
    // a point on the mirror's right side (she stands between you and its left)
    const glass = await page.evaluate(([x, y, z]) => {
        const S = window.__study;
        const at = S.screenOf([x, y, z]);
        const canvas = S.stage.scene.getEngine().getRenderingCanvas();
        const k = S.stage.scene.getEngine().getRenderWidth() / canvas.clientWidth;
        const r = canvas.getBoundingClientRect();
        return { x: at.x + r.left, y: at.y + r.top, hit: !!S.mirrors.glassAt(at.x * k, at.y * k) };
    }, app([TEST_WASHROOM.mirror[0] + 0.2, TEST_WASHROOM.mirror[1], TEST_WASHROOM.mirror[2]]));
    check(glass.hit, `the mouse finds the misted mirror (at ${glass.x.toFixed(0)}, ${glass.y.toFixed(0)})`);
    await page.mouse.move(glass.x - 20, glass.y);
    await page.mouse.down();
    for (let i = 0; i <= 8; i++) await page.mouse.move(glass.x - 20 + 5 * i, glass.y + (i % 2 ? 6 : -6));
    await page.mouse.up();
    await run_(0.5);

    await page.evaluate(() => {
        window.__study.setSteam(null);
        window.__study.freeze(false);
    });
    from = await lastReaction(hooks);
    const closed = page.waitForEvent("close", { timeout: 40_000 });
    await page.locator("#btn-out").click();
    await closed;
    const left = await waitReaction(hooks, (r) => r.what.what.kind === "leave", from, 3000);
    check(left?.what.what.zone === "washroom", `going out: the washroom's own line (${left?.reaction.text ?? left?.reaction.kind})`);
    if (userData) {
        await sleep(500);
        const logDir = join(userData, "弗洛洛的记忆", "聊天记录");
        const visits = (existsSync(logDir) ? readdirSync(logDir) : [])
            .filter((f) => f.endsWith(".jsonl"))
            .flatMap((f) => readFileSync(join(logDir, f), "utf8").split("\n"))
            .filter((l) => l.trim())
            .map((l) => JSON.parse(l))
            .filter((e) => e.role === "event" && e.together === "study")
            .sort((a, b) => new Date(a.t).getTime() - new Date(b.t).getTime())
            .slice(-2);
        check(
            visits.length === 2 && visits[0].text.startsWith("对方打开了洗漱间") && visits[1].text.startsWith("对方离开了洗漱间"),
            `her memory: the visit was to the washroom (${visits.map((e) => e.text).join(" / ")})`
        );
    }
    check(run.errors.length === 0, `no renderer errors${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    await run.app.close();
}

/** Her chat log's lines of time spent together of one kind, oldest first (every day's file) */
function togetherLog(userData, kind) {
    const logDir = join(userData, "弗洛洛的记忆", "聊天记录");
    return (existsSync(logDir) ? readdirSync(logDir) : [])
        .filter((f) => f.endsWith(".jsonl"))
        .flatMap((f) => readFileSync(join(logDir, f), "utf8").split("\n"))
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l))
        .filter((e) => e.role === "event" && e.together === kind)
        .sort((a, b) => new Date(a.t).getTime() - new Date(b.t).getTime());
}

// A sunset watched together (sunsetSmoke): on her terrace with the sun held at golden hour, then at the blue hour
//   (it went into the sea in between) with you there long enough (PHROLOVA_SUNSET_MIN_MS shortens the five minutes):
//   she says one of her lines for the first sunset you watched together, her chat log has it (the first one, at the
//   balustrade), the chat on the terrace knows how many you watched; leaving at golden hour she says the line for
//   leaving before it sets, and the visit's line says you watched the sunset together
export async function sunsetSmoke({ launch, check, sleep, configPath, writeFileSync, modelPath, work, userData }) {
    const SUNSET_LINES = JSON.parse(readFileSync(new URL("../src/main/presets/lines-sunset.json", import.meta.url), "utf8")).lines;
    const roomPath = makeTestDeck(join(work, "deck-sunset"));
    writeFileSync(
        configPath,
        JSON.stringify({ models: [{ name: "测试模型（有腿）", path: modelPath }], currentModel: modelPath, home: { rooms: [{ name: "测试观景台", path: roomPath }], currentRoom: roomPath } }, null, 2)
    );
    const run = await launch({ PHROLOVA_FAKE_CHAT: "1", PHROLOVA_STUDY_VISIT_MS: "1000", PHROLOVA_SUNSET_MIN_MS: "3000", TZ: zoneAt(18) });
    const hooks = (fn) => run.app.evaluate((_e, body) => new Function("h", body)(globalThis.__phrolovaMain), fn);
    const sunsetsBefore = userData ? togetherLog(userData, "sunset").length : 0;
    const opened = run.app.waitForEvent("window");
    await hooks("h.home.open()");
    const page = await opened;
    run.watch(page, "deck-sunset");
    await page.waitForFunction(() => !!window.__study, null, { timeout: 90_000 });
    await sleep(1500);

    // golden hour, the sun 3° up and going down: the main process sees it, and you there
    await page.evaluate(() => window.__study.setSky({ phase: "golden", rain: false }));
    await sleep(800);
    let sun = (await hooks("return h.home.state()")).sunset;
    check(!!sun && sun.present && sun.elevation === 3 && !sun.rising && !sun.sawSet, `golden hour on her terrace, you there (${JSON.stringify(sun)})`);
    check((await hooks("return h.home.atSunset()")) === true, "the sun going down: the chat may know about your sunsets");
    // what she is told matches the picture: 3° up, the sun not set yet (not 「going into the sea」 for the whole hour)
    let told = await page.evaluate(() => window.__study.context());
    check(told.includes("太阳还没落") && !told.includes("正往海里落"), `the chat is told the sun is still up (${told})`);
    // there longer than the (shortened) stay round it, then it goes into the sea
    await sleep(3500);
    const before = await lastReaction(hooks);
    await page.evaluate(() => window.__study.setSky({ phase: "blue", rain: false }));
    const said = await waitReaction(hooks, (r) => r.what.what.kind === "sunset", before, 8000);
    const firstLines = new Set(SUNSET_LINES.filter((l) => l.cat === "sunset" && l.zone === "first").map((l) => l.text));
    check(said?.what.what.zone === "first" && firstLines.has(said.reaction.text), `the moment it sets she says a line for your first sunset together (${said?.what.what.zone}: ${said?.reaction.text})`);
    told = await page.evaluate(() => window.__study.context());
    check(told.includes("日落后的蓝调时分") && told.includes("太阳已经落了"), `then that it has set (${told})`);
    sun = (await hooks("return h.home.state()")).sunset;
    check(sun?.sawSet && sun.counted, `you were there when it set, long enough: it counts (${JSON.stringify(sun)})`);
    const times = await hooks("return h.chat.sunsets()");
    check(times.length === sunsetsBefore + 1, `the chat counts it (${times.length})`);
    if (userData) {
        const logged = togetherLog(userData, "sunset").slice(sunsetsBefore);
        check(
            logged.length === 1 && logged[0].text.includes("落进海里") && logged[0].text.includes("栏杆边") && (sunsetsBefore ? /第 \d+ 次/.test(logged[0].text) : logged[0].text.includes("第一次一起看日落")),
            `her chat log keeps it as time together (${logged.map((e) => e.text).join(" / ")})`
        );
    }

    // talking on the terrace in the blue hour after it: the chat knows how many you watched
    const asked = (await hooks("return h.chat.requests()")).length;
    await page.locator("#chat-text").fill("好看吗");
    await page.locator("#chat-text").press("Enter");
    // the request for 「好看吗」, not a memory fold that may come after it
    const lastUser = String((await askedSince(hooks, asked))[0]?.messages.at(-1)?.content ?? "");
    check(/你们在观景台一起看过 \d+ 次日落，上一次是今天/.test(lastUser), `the chat on the terrace knows the sunsets you watched (${lastUser.match(/你们在观景台[^\n]*/)?.[0]})`);
    check(lastUser.includes("今天你们一起度过的时间") && lastUser.includes("落进海里"), "and that this one is not in her diary yet");
    // her reply said in full (she says nothing over her own reply)
    await page.waitForFunction(() => !window.__study.talking(), null, { timeout: 30_000 });

    // golden again (held), you leave: her line for leaving before it sets, and the visit's line has the sunset
    await page.evaluate(() => window.__study.setSky({ phase: "golden", rain: false }));
    await sleep(500);
    const beforeLeave = await lastReaction(hooks);
    const closed = page.waitForEvent("close", { timeout: 40_000 });
    await page.locator("#btn-out").click();
    const left = await waitReaction(hooks, (r) => r.what.what.kind === "leave", beforeLeave, 8000);
    const leaveLines = new Set(SUNSET_LINES.filter((l) => l.cat === "leave" && l.zone === "deck_golden").map((l) => l.text));
    check(left?.what.what.zone === "deck_golden" && leaveLines.has(left.reaction.text), `leaving at golden hour: 「不看完再走吗」 kind of line (${left?.reaction.text})`);
    await closed;
    if (userData) {
        await sleep(500);
        const end = togetherLog(userData, "study").at(-1);
        check(!!end && end.text.startsWith("对方离开了观景台") && end.text.endsWith("你们一起看了日落。"), `the visit's line says you watched the sunset together (${end?.text})`);
    }
    check(run.errors.length === 0, `no renderer errors${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    await run.app.close();
}
