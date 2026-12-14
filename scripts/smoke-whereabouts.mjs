// Smoke test of 「她自己挑在家哪里待」 (part of `npm run smoke`): with PHROLOVA_HER_PLACE=1 (the other smokes keep the
// old way: the room you last chose), two of her rooms, a study and a terrace, and a pretend clock for her pick.
//   Coming home after a while: she is where she wants to be now (near sunset: the terrace), not in the room you chose
//   last; the button says 「邀请她去…」 and its menu lists the other room and what she can do there.
//   At the end of something she did she may move on: a word on her way (going, why it is), the room goes dark and the
//   home starts again in the other room, quietly (no greeting); it goes into what she did today.
//   You invite her: your words go into the chat with her other rooms; her 「去=观景台·做=远眺」 takes her there, at
//   that; a reply with no 「去=」 is a no (kept, so she is asked again less), and she stays.
//   Turned off in the settings: home is the room you chose last, as before.
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { makeTestDeck, makeTestStudy } from "./make-test-study.mjs";
import { askedSince } from "./smoke-requests.mjs";

/** What a native menu built in the main process would show (it is caught instead of popping up) */
async function catchMenu(app) {
    await app.evaluate(({ Menu }) => {
        const orig = Menu.buildFromTemplate;
        globalThis.__menuGot = null;
        const label = (i) => (i.type === "separator" ? "—" : `${i.enabled === false ? "(灰)" : ""}${i.label ?? ""}`);
        Menu.buildFromTemplate = (items) => {
            globalThis.__menuGot = items.map((i) => ({ label: label(i), sub: (i.submenu ?? []).map(label) }));
            Menu.buildFromTemplate = orig;
            return { popup() {} };
        };
    });
}

export async function whereaboutsSmoke({ launch, check, sleep, configPath, writeFileSync, modelPath, work, userData }) {
    const dir = join(work, "whereabouts");
    mkdirSync(dir, { recursive: true });
    const study = makeTestStudy(join(dir, "study"));
    const deck = makeTestDeck(join(dir, "deck"));
    writeFileSync(
        configPath,
        JSON.stringify(
            {
                models: [{ name: "测试模型（有腿）", path: modelPath }],
                currentModel: modelPath,
                home: {
                    rooms: [
                        { name: "测试书房", path: study },
                        { name: "测试观景台", path: deck }
                    ],
                    currentRoom: study
                }
            },
            null,
            2
        )
    );
    const run = await launch({ PHROLOVA_FAKE_CHAT: "1", PHROLOVA_HER_PLACE: "1" });
    const hooks = (fn, arg) => run.app.evaluate((_e, [body, a]) => new Function("h", "a", body)(globalThis.__phrolovaMain, a), [fn, arg]);
    const homeState = () => hooks("return h.home.state()");
    const ready = (p) => p.waitForFunction(() => !!window.__study?.stage?.mesh || document.getElementById("message")?.style.display === "block", null, { timeout: 120_000 });
    const reactions = () => hooks("return h.presets.reactions()");
    const doings = () => {
        const d = join(userData, "弗洛洛的记忆", "她做过的事");
        return existsSync(d) ? readdirSync(d).map((f) => readFileSync(join(d, f), "utf8")).join("\n") : "";
    };
    /** The home page now (it is the same window; a reload gives a new document) */
    let page = null;
    const reloaded = async () => {
        await page.waitForFunction(() => !window.__study, null, { timeout: 15_000 }).catch(() => {});
        await ready(page);
        await sleep(1200);
    };

    // ---------- coming home: where she wants to be now ----------
    // a quarter of an hour before sunset: the terrace
    await hooks("h.home.place.at(a)", { hour: 18.3, toSunset: 15, rain: false, tone: null });
    const pick = await hooks("return h.home.place.pick()");
    check(pick?.path === deck && pick.why === "sunset", `before sunset she wants to be on her terrace (${JSON.stringify(pick)})`);
    const doorsNow = await hooks("return h.doors.rooms()");
    check(doorsNow.find((d) => d.last)?.path === deck, `the door that glows while you carry her is hers, not the room you chose last (${doorsNow.map((d) => `${d.name}${d.last ? "*" : ""}`).join(", ")})`);
    const opened = run.app.waitForEvent("window");
    await hooks("h.home.open()");
    page = await opened;
    run.watch(page, "whereabouts");
    await ready(page);
    await sleep(1500);
    let st = await page.evaluate(() => ({
        kind: window.__study.scene.kind,
        arrival: window.__study.arrival,
        button: document.getElementById("btn-rooms").textContent,
        loading: document.getElementById("loading").firstElementChild.textContent
    }));
    let hs = await homeState();
    check(st.kind === "deck" && hs.room === deck && hs.where.via === "start", `home is where she is: the terrace, not the study you chose last (${st.kind}, ${JSON.stringify(hs.where)})`);
    check(st.arrival?.via === "open" && st.arrival?.why === "sunset", `…and the page knows how she came to be there (${JSON.stringify(st.arrival)})`);
    check(st.loading === "……她在观景台看海，稍等。", `while it comes up it says where she is and what she is at, not "her study" (${st.loading})`);
    check(st.button.includes("邀请她去"), `the rooms button invites her (${st.button})`);
    await catchMenu(run.app);
    await page.evaluate(() => window.companion.home.menu("rooms"));
    await sleep(500);
    const menu = (await run.app.evaluate(() => globalThis.__menuGot)) ?? [];
    const studyItem = menu.find((i) => i.label.startsWith("书房"));
    check(
        menu[0]?.label.includes("邀请她去") && !!studyItem && studyItem.sub[0] === "去那儿待会儿" && studyItem.sub.some((x) => x.includes("拉会儿琴")) && menu.some((i) => i.label.startsWith("就在")) && menu.some((i) => i.label.includes("添加房间")),
        `「邀请她去…」: the other room with what she can do there, something here, and adding rooms below (${menu.map((i) => `${i.label}${i.sub.length ? ` [${i.sub.join("/")}]` : ""}`).join(" | ")})`
    );
    // her violin without her violin motions (no motion folder here) is offered with why not; a new record is on the list
    check(
        !!studyItem && studyItem.sub.includes("(灰)拉会儿琴（还没选她的动作文件夹）") && studyItem.sub.includes("换张唱片"),
        `in the study: her violin not without its motions (and why), a new record on the gramophone (${studyItem?.sub.join("/")})`
    );

    // ---------- at the end of something she did: she moves on by herself ----------
    // a rainy morning: the study, and the terrace is no place to be
    await hooks("h.home.place.at(a)", { hour: 10, toSunset: 480, rain: true, tone: null });
    const before = (await reactions()).length;
    const mayGo = await hooks("return h.home.place.mayGo()");
    check(mayGo?.path === study && mayGo.why === "work", `on a rainy morning she would rather be in the study (${JSON.stringify(mayGo)})`);
    // (her word as you came in said first: she does not get up mid-sentence)
    await page.waitForFunction(() => !window.__study.placeHeld().saying, null, { timeout: 15_000 }).catch(() => {});
    const held = await page.evaluate(() => window.__study.placeHeld());
    await page.evaluate(() => window.__study.placeNext());
    await reloaded();
    hs = await homeState();
    st = await page.evaluate(() => ({ kind: window.__study.scene.kind, arrival: window.__study.arrival, doing: window.__study.doing() }));
    const said = (await reactions()).slice(before).map((r) => r.what?.what ?? r.what);
    const going = said.find((w) => w?.kind === "going");
    check(going?.zone === "work" && going.to === "study", `a word on her way, by why she goes (${JSON.stringify(said)}; before it ${JSON.stringify(held)})`);
    check(st.kind === "study" && hs.room === study && hs.where.via === "self" && st.arrival?.via === "self", `the room went dark and came back where she went: the study (${st.kind}, ${JSON.stringify(st.arrival)})`);
    await sleep(1500);
    const after = (await reactions()).slice(before).map((r) => r.what?.what ?? r.what);
    check(!after.some((w) => w?.kind === "arrive" || w?.kind === "carried"), `you followed her in: no greeting (${after.map((w) => w?.kind).join(", ")})`);
    check(doings().includes("自己从观景台去了书房"), "it goes into what she did today");

    // ---------- you invite her: she answers in the chat ----------
    let from = (await hooks("return h.chat.requests()")).length;
    await hooks("h.chat.script(a)", ["〔微笑·去=观景台·做=远眺〕好，去看看海。"]);
    await hooks("h.home.place.invite(a, 'gaze')", deck);
    const asked = await askedSince(hooks, from, { ms: 15_000 });
    const text = JSON.stringify(asked[0]?.messages ?? []);
    check(/要不要去观景台|去观景台/.test(text) && text.includes("远眺") && text.includes("家里别的地方：观景台"), `the invitation goes into the chat, with her other rooms (${text.slice(-300)})`);
    await reloaded();
    hs = await homeState();
    st = await page.evaluate(() => ({ kind: window.__study.scene.kind, arrival: window.__study.arrival, loading: document.getElementById("loading").firstElementChild.textContent }));
    check(st.kind === "deck" && hs.where.via === "invite" && st.arrival?.via === "invite" && st.arrival?.start === "gaze", `her 「去=观景台·做=远眺」 takes her there, to look at the sea (${JSON.stringify(st.arrival)})`);
    check(st.loading === "……她答应了，起身去观景台看海。", `while it comes up: she said yes, and went (${st.loading})`);
    await sleep(2500);
    const doingThere = await page.evaluate(() => window.__study.doing());
    check(doingThere === "gaze", `…and that is what she does there (${doingThere})`);

    // a reply without 「去=」: she does not go, and it is kept
    from = (await hooks("return h.chat.requests()")).length;
    await hooks("h.chat.script(a)", ["〔平静〕不去了，我在这儿挺好。"]);
    await hooks("h.home.place.invite(a, null)", study);
    await askedSince(hooks, from, { ms: 15_000 });
    await sleep(2500);
    hs = await homeState();
    check(hs.room === deck && typeof hs.where.declinedAt === "number", `no 「去=」: she stays, and her no is kept (${hs.room === deck ? "terrace" : hs.room}, declinedAt ${hs.where.declinedAt})`);
    check(doings().includes("你没去"), "…in what she did today too");
    // asked to do something right where she is, and not doing it: that is what is kept, not "she did not go"
    from = (await hooks("return h.chat.requests()")).length;
    await hooks("h.chat.script(a)", ["〔平静〕待会儿吧。"]);
    await hooks("h.home.place.invite(a, 'breeze')", deck);
    await askedSince(hooks, from, { ms: 15_000 });
    await sleep(2500);
    hs = await homeState();
    check(doings().includes("对方请你吹风，你没做") && hs.room === deck, `asked to do something here and not doing it is kept as that (${doings().split("\n").slice(-3).join(" / ")})`);

    // ---------- turned off: the room you chose last, as before ----------
    const closed = page.waitForEvent("close", { timeout: 30_000 });
    await page.evaluate(() => window.companion.home.left());
    await closed;
    await hooks("h.home.setHome(a)", { herChooses: false, currentRoom: study });
    await hooks("h.home.place.awayFor(a)", 3600_000);
    await hooks("h.home.place.at(a)", { hour: 18.3, toSunset: 15, rain: false, tone: null });
    const opened2 = run.app.waitForEvent("window");
    await hooks("h.home.open()");
    page = await opened2;
    run.watch(page, "whereabouts");
    await ready(page);
    st = await page.evaluate(() => ({ kind: window.__study.scene.kind, button: document.getElementById("btn-rooms").textContent }));
    check(st.kind === "study" && !st.button.includes("邀请"), `turned off: home is the room you chose last, and the button changes rooms (${st.kind}, ${st.button})`);
    check(run.errors.length === 0, `no renderer errors${run.errors.length ? ": " + run.errors.join(" | ") : ""}`);
    await run.app.close();
}
