// Smoke test of carrying her home through a door (part of `npm run smoke`), with real presses and moves of the mouse:
//   her rooms as doors: one per room in the list (a rendered room shows its picture through the doorway), the room
//   she was in last marked
//   picked up and carried up the screen: a row of doors shows at the top middle, brighter the higher she goes; held
//   over the bedroom's door, that door opens a crack; let go there: she goes in (getting smaller), the home opens
//   in the bedroom, she says one of her carried-in lines for it, and her window goes back to where you picked her
//   up (out of the home, she is there again)
//   let go anywhere else: the doors go, she drops as always, the home stays shut
//   the home open on another desktop (she followed you out): carried to the study's door, the study is where you
//   come back to, and she says so there
//   「拎起来时出现回家的门」 off: carrying her shows no doors
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { makeTestRoom } from "./make-test-room.mjs";
import { makeTestBedroom, makeTestStudy } from "./make-test-study.mjs";

const CARRIED = JSON.parse(readFileSync(new URL("../src/main/presets/lines-carried.json", import.meta.url), "utf8")).lines;

export async function doorsSmoke({ launch, check, sleep, configPath, writeFileSync, modelPath, work }) {
    console.log("carrying her home through a door");
    const dir = join(work, "doors");
    mkdirSync(dir, { recursive: true });
    const roomPath = join(dir, "测试房间.pmx");
    makeTestRoom(roomPath);
    const studyPath = makeTestStudy(join(dir, "study"));
    const bedPath = makeTestBedroom(join(dir, "bedroom"));
    const rooms = [
        { name: "测试房间", path: roomPath },
        { name: "书房", path: studyPath },
        { name: "卧室", path: bedPath }
    ];
    writeFileSync(configPath, JSON.stringify({ models: [{ name: "测试模型（有腿）", path: modelPath }], currentModel: modelPath, home: { rooms, currentRoom: roomPath } }, null, 2));
    // put away the macOS way (transparent, never off screen), as on his Mac
    const run = await launch({ PHROLOVA_FAKE_CHAT: "1", PHROLOVA_PET_TUCK: "opacity" });
    const hooks = (fn, arg) => run.app.evaluate((_e, [body, a]) => new Function("h", "a", body)(globalThis.__phrolovaMain, a), [fn, arg]);
    const state = () => hooks("return h.state()");
    const homeState = () => hooks("return h.home.state()");
    const doors = () => hooks("return h.doors.state()");
    const lastReaction = async () => (await hooks("return h.presets.reactions()")).at(-1)?.n ?? 0;
    const waitFor = async (pred, ms) => {
        const end = Date.now() + ms;
        for (;;) {
            const v = await pred();
            if (v || Date.now() > end) return v;
            await sleep(250);
        }
    };
    await sleep(2500); // she settles at the bottom right

    const asDoors = await hooks("return h.doors.rooms()");
    check(
        asDoors.length === 3 && asDoors[0].last && !asDoors[1].last && !asDoors[0].picture && /plates[\\/].+\.png$/.test(asDoors[1].picture?.file ?? "") && !!asDoors[2].picture,
        `her rooms as doors: one per room, the last one marked, the rendered ones with a picture (${asDoors.map((d) => `${d.name}${d.last ? "*" : ""}${d.picture ? "🖼" : ""}`).join(" ")})`
    );

    /**
     * A real carry: the press on her, then the cursor (the main process reads it) and the page's mouse (which
     * reports each move) step by step through `path`. On xvfb the real X cursor rests mid-screen with no button
     * down, so the path keeps her window off the middle of the screen: up the right side, then along the top.
     */
    /** Where the page's own mouse is (in the pet window): it only has to keep moving, the cursor is the fake one */
    let pp = { x: 0, y: 0 };
    let wiggle = 0;
    /** The longest the page took to take one mouse move (logged with DOORS_LOG) */
    let slowest = 0;
    /** Carry on to `to` from `from` (screen), in steps */
    const stepTo = async (from, to) => {
        // steps shorter than the 24 px the main process allows before it decides the release was lost: under xvfb's
        // software drawing the page can take 300 ms and more to take one mouse move, and the window may lag a step
        const steps = Math.max(2, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 18));
        for (let k = 1; k <= steps; k++) {
            // the page hears of the move first (button down), then the cursor is there
            wiggle++;
            const t0 = Date.now();
            await run.pet.mouse.move(pp.x + (wiggle % 2), pp.y - (wiggle % 3));
            slowest = Math.max(slowest, Date.now() - t0);
            await hooks("h.setFakeCursor(a)", { x: Math.round(from.x + ((to.x - from.x) * k) / steps), y: Math.round(from.y + ((to.y - from.y) * k) / steps) });
            await sleep(40);
        }
    };
    /** Press on her and carry her to `to`; returns where her window was */
    const carry = async (to) => {
        const from = (await state()).bounds;
        const at = { x: from.x + Math.round(from.width / 2), y: from.y + Math.round(from.height * 0.45) };
        await hooks("h.setFakeCursor(a)", at);
        await sleep(300);
        pp = { x: at.x - from.x, y: at.y - from.y };
        await run.pet.mouse.move(pp.x + 2, pp.y);
        await run.pet.mouse.move(pp.x, pp.y);
        await sleep(100);
        await run.pet.mouse.down();
        // (her page tells the main process between two of its frames: the cursor moves on only once it is known there,
        // or she would be taken hold of at a later point of the way than the press)
        await waitFor(async () => (await state()).dragging, 3000);
        await stepTo(at, to);
        await sleep(300);
        return from;
    };
    const doorsPage = () => run.app.windows().find((w) => w.url().includes("doors.html")) ?? null;
    const doorMid = (d) => ({ x: d.rect.x + Math.round(d.rect.width / 2), y: d.rect.y + Math.round(d.rect.height / 2) });

    // ---------- carried into the bedroom ----------
    let st = await state();
    const start = st.bounds;
    const low = { x: start.x + Math.round(start.width / 2), y: start.y + Math.round(start.height * 0.45) - 200 };
    const feetBefore = { x: Math.round(start.x + start.width / 2), y: Math.round(start.y + st.footOffset) };
    await carry(low);
    let ds = await waitFor(async () => {
        const d = await doors();
        return d?.visible ? d : null;
    }, 4000);
    check(!!ds?.visible && ds.strip.doors.length === 3, `carried up a little: a row of three doors shows (${ds ? `${ds.strip.doors.length} doors, glow ${ds.glow}` : "none"})`);
    const lowGlow = ds?.glow ?? 0;
    const area = st.workArea;
    const mid = ds ? ds.strip.bounds.x + ds.strip.bounds.width / 2 : 0;
    check(!!ds && Math.abs(mid - (area.x + area.width / 2)) <= 1 && ds.strip.bounds.y === area.y, `the doors are at the top middle of her screen (${ds ? JSON.stringify(ds.strip.bounds) : "-"})`);
    if (!ds) {
        await run.pet.mouse.up();
        await run.app.close();
        return;
    }
    const bedDoor = ds.strip.doors.findIndex((d) => d.path === bedPath);
    const bedAt = doorMid(ds.strip.doors[bedDoor]);
    // up the right side to the top, then along the top to the bedroom's door
    const rightTop = { x: low.x, y: bedAt.y + 10 };
    await stepTo(low, rightTop);
    await sleep(300);
    ds = await doors();
    check(ds && ds.glow > lowGlow && ds.glow === 1, `higher up the doors are brighter (glow ${lowGlow} → ${ds?.glow})`);
    check(ds?.hover === -1, "not over a door yet: none opens");
    await stepTo(rightTop, bedAt);
    await sleep(400);
    ds = await doors();
    const page = doorsPage();
    const drawn = page
        ? await page.evaluate(() => ({ doors: document.querySelectorAll(".door").length, hover: [...document.querySelectorAll(".door")].findIndex((d) => d.classList.contains("hover")), names: [...document.querySelectorAll(".door .name")].map((n) => n.textContent), lamps: document.querySelectorAll(".door .lamp").length, pics: [...document.querySelectorAll(".door .way img")].filter((i) => i.complete && i.naturalWidth > 0).length }))
        : null;
    check((await state()).dragging && ds?.hover === bedDoor, `held over the bedroom's door: that door (${ds?.hover}, bedroom ${bedDoor})`);
    check(
        drawn?.doors === 3 && drawn.hover === bedDoor && drawn.names.join(",") === "测试房间,书房,卧室" && drawn.lamps === 1 && drawn.pics === 2,
        `the doors window draws them: names, a lamp over the last room, pictures through two doorways, the bedroom's door opening (${JSON.stringify(drawn)})`
    );
    const r0 = await lastReaction();
    await run.pet.mouse.up();
    await sleep(300);
    const goingIn = await run.pet.evaluate(() => document.body.classList.contains("going-in"));
    check(goingIn, "let go over it: she gets smaller into the door");
    const opened = await waitFor(async () => {
        const hs = await homeState();
        return hs?.open && hs.room === bedPath ? hs : null;
    }, 20_000);
    check(!!opened && opened.present, `the home opens in the bedroom (${opened?.room ?? (await homeState())?.room ?? "not open"})`);
    st = await state();
    // her feet where they were (her window may have grown or shrunk around her since, e.g. lifted)
    const feetAt = (s) => ({ x: Math.round(s.bounds.x + s.bounds.width / 2), y: Math.round(s.bounds.y + s.footOffset) });
    const putAt = feetAt(st);
    check(
        st.hidden && Math.abs(putAt.x - feetBefore.x) <= 1 && Math.abs(putAt.y - feetBefore.y) <= 1,
        `her desktop window is put away where you picked her up (feet ${putAt.x},${putAt.y} vs ${feetBefore.x},${feetBefore.y})`
    );
    const said = await waitFor(async () => (await hooks("return h.presets.reactions()")).find((r) => r.n > r0 && r.what.what.kind !== "drag") ?? null, 15_000);
    const bedLines = CARRIED.filter((l) => l.zone === "bedroom").map((l) => l.text);
    check(
        said?.what.what.kind === "carried" && said.what.what.zone === "bedroom" && (said.reaction.kind !== "line" || bedLines.includes(said.reaction.text)),
        `in the bedroom she says she was carried in (${said?.what.what.kind}/${said?.what.what.zone}: ${said?.reaction.text ?? said?.reaction.kind})`
    );
    await sleep(1500);
    check(!doorsPage(), "the doors are gone once she is through");
    check(JSON.parse(readFileSync(configPath, "utf8")).home.currentRoom === bedPath, "the bedroom is the room she was in last now");

    // out of the home: she is on the desktop where you picked her up
    await hooks("h.home.leave()");
    const closed = await waitFor(async () => !(await homeState())?.open, 20_000);
    check(closed, "出门 closes the home");
    await sleep(2500);
    st = await state();
    check(!st.hidden && st.visible && st.perch?.kind === "ground" && Math.abs(feetAt(st).x - feetBefore.x) <= 1, `she is back on the desktop where she was (feet ${feetAt(st).x},${feetAt(st).y}, ${st.perch?.kind})`);
    await run.pet.evaluate(() => document.body.classList.contains("going-in")).then((v) => check(!v, "at full size again"));

    // ---------- let go anywhere else: she drops as always ----------
    const here = st.bounds;
    const up = { x: here.x + Math.round(here.width / 2), y: Math.max(260, here.y - 120) };
    await carry(up);
    check(!!(await waitFor(async () => (await doors())?.visible, 4000)), "carried again: the doors show");
    await run.pet.mouse.up();
    await sleep(2500);
    st = await state();
    check(!st.hidden && !st.dragging && st.perch?.kind === "ground" && !(await homeState())?.open, `let go below the doors: she drops to the bottom, no home (${st.perch?.kind})`);
    check(!doorsPage(), "and the doors fade away");

    // ---------- the home open on another desktop: carried to the study's door ----------
    await hooks("h.home.open()");
    await waitFor(async () => (await homeState())?.open, 20_000);
    await sleep(4000);
    // not studying, away on another desktop: she stays in her room and you see her in the corner window
    await hooks("h.home.away()");
    await sleep(2500);
    st = await state();
    let hs0 = await homeState();
    check(st.hidden && hs0.corner && !!hs0.mini && !hs0.present, `away on another desktop: she stays home, in the corner window, not the pet (corner ${hs0.corner}, mini ${!!hs0.mini}, pet hidden ${st.hidden})`);
    await hooks("h.home.back()");
    await sleep(1500);
    hs0 = await homeState();
    check(hs0.present && !hs0.corner && !hs0.mini, "back: the corner window goes");
    // with that off (设置), she follows you out as the pet, as before
    await hooks("h.home.setHome(a)", { cornerAway: false });
    await hooks("h.home.away()");
    await sleep(2500);
    st = await state();
    check(!st.hidden && (await homeState()).room === bedPath, "the corner window off, away on another desktop: she follows you out as the pet");
    const a = st.bounds;
    const low2 = { x: a.x + Math.round(a.width / 2), y: a.y + Math.round(a.height * 0.45) - 200 };
    await carry(low2);
    ds = await waitFor(async () => {
        const d = await doors();
        return d?.visible ? d : null;
    }, 4000);
    const studyDoor = ds ? ds.strip.doors.findIndex((d) => d.path === studyPath) : -1;
    const studyAt = ds ? doorMid(ds.strip.doors[studyDoor]) : { x: 0, y: 0 };
    check(ds?.strip.doors[studyDoor]?.last === false && ds?.strip.doors.find((d) => d.last)?.path === bedPath, "the lamp is over the bedroom now");
    await stepTo(low2, { x: low2.x, y: studyAt.y + 10 });
    await stepTo({ x: low2.x, y: studyAt.y + 10 }, studyAt);
    await sleep(300);
    const r1 = await lastReaction();
    await run.pet.mouse.up();
    await sleep(2000);
    // (no desktops on Linux: coming back to the home's desktop is the test's to say)
    check((await homeState()).room === studyPath, "the home is switched to the study");
    await hooks("h.home.back()");
    const inStudy = await waitFor(async () => (await hooks("return h.presets.reactions()")).find((r) => r.n > r1 && r.what.what.kind !== "drag") ?? null, 25_000);
    check(
        inStudy?.what.what.kind === "carried" && inStudy.what.what.zone === "study",
        `back at the home, it is the study, and she says she was carried in (${inStudy?.what.what.kind}/${inStudy?.what.what.zone}: ${inStudy?.reaction.text ?? inStudy?.reaction.kind})`
    );
    const extra = (await hooks("return h.presets.reactions()")).filter((r) => r.n > r1 && r.what.what.kind === "arrive");
    check(extra.length === 0, "and no second welcome on top of it");
    await hooks("h.home.leave()");
    await waitFor(async () => !(await homeState())?.open, 20_000);
    await sleep(2500);

    // ---------- the doors switched off ----------
    await hooks("h.home.setHome(a)", { doors: false });
    const menu = JSON.stringify(await hooks("return h.menuLabels()"));
    check(menu.includes("拎起来时出现回家的门"), "the menu has 拎起来时出现回家的门");
    st = await state();
    const b = st.bounds;
    await carry({ x: b.x + Math.round(b.width / 2), y: b.y + Math.round(b.height * 0.45) - 200 });
    await sleep(800);
    check(!(await doors()) && !doorsPage(), "switched off: carrying her shows no doors");
    await run.pet.mouse.up();
    await sleep(2000);

    if (process.env.DOORS_LOG) console.log(`    (the page took up to ${slowest} ms to take a mouse move)`);
    check(run.errors.length === 0, `no errors carrying her home${run.errors.length ? ": " + run.errors.slice(0, 3).join(" | ") : ""}`);
    await run.app.close();
}
