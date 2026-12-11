import assert from "node:assert/strict";
import { test } from "node:test";

import {
    approachBody,
    ApproachClock,
    type ApproachEnv,
    type ApproachStart,
    approachWindow,
    blinkHeld,
    cameraFor,
    closeScale,
    DEFAULT_APPROACH,
    EYE_LINE,
    faceAt,
    faceMorphWeights,
    HAPPY_FACE,
    WALK_SMILE,
    handsBehind,
    headSway,
    approachWalk,
    normalizeApproach,
    planApproach,
    poseAt,
    reachScale,
    readApproachTag,
    REACH_OF,
    resolveFaceMorphs,
    REST_FACE,
    sceneFor,
    SCENES,
    stripApproachTag
} from "../src/shared/approach.ts";

// the official model's bones (the LUNA conversion is 1.08 times her size, same proportions)
const LUNA = 1.08;
const body = approachBody({ head: 18.607 / LUNA, eye: 19.104 / LUNA, chest: 15.31 / LUNA });
// a 13" MacBook Air: 1470×956 points, menu bar 37, Dock always shown
const work = { x: 0, y: 37, width: 1470, height: 850 };
const ground = work.y + work.height;
/** As the pet's camera frames her in a window this tall: the crown plus 6% fills it */
const ppuFor = (winHeight: number): number => winHeight / (body.crown * 1.06);
const start = (winHeight: number, x = 1100): ApproachStart => ({ work, ground, x, pxPerUnit: ppuFor(winHeight) });
const S = start(460);
const M = start(600);
const L = start(780);
const near = (a: number, b: number, tol: number, what = ""): void => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} ≉ ${b}`);

test("her body comes from the eye, chest and head bones, with fallbacks for models without them", () => {
    near(body.crown, (18.607 / LUNA) * 1.13, 1e-9);
    near(body.eye, 19.104 / LUNA, 1e-9);
    near(body.chest, 15.31 / LUNA, 1e-9);
    const bare = approachBody({ head: 10 });
    near(bare.eye, 10.27, 1e-9);
    near(bare.chest, 8.23, 1e-9);
    // a chest bone above the eyes or an eye bone below the neck is ignored
    const odd = approachBody({ head: 10, eye: 5, chest: 12 });
    near(odd.eye, 10.27, 1e-9);
    near(odd.chest, 8.23, 1e-9);
});

test("close is just the chest up: about 6.3 / 4.8 / 3.7 times on a 13-inch Air for S / M / L", () => {
    near(closeScale(body, S), 6.3, 0.1, "S");
    near(closeScale(body, M), 4.8, 0.1, "M");
    near(closeScale(body, L), 3.7, 0.1, "L");
    // the other reaches in proportion (Breeze's comment on the plan)
    const c = closeScale(body, M);
    near(reachScale("half", c), 2.7, 0.1, "half");
    near(reachScale("step", c), 1.8, 0.1, "step");
    // a bigger screen brings her bigger
    const big = { ...M, work: { x: 0, y: 37, width: 1710, height: 1000 }, ground: 1037 };
    assert.ok(closeScale(body, big) > c * 1.15);
});

test("at the close reach the bottom of the screen cuts her just under the chest, eyes on the eye line", () => {
    for (const at of [S, M, L]) {
        const plan = planApproach({ body, at, reach: "close", pace: 5 });
        const ppu = at.pxPerUnit * plan.scale;
        near(plan.end.eyeY, ground - EYE_LINE * work.height, 0.5, "eye line");
        near(plan.end.eyeY + (body.eye - body.chest) * ppu, ground, 0.5, "chest at the ground");
        // the top of her head is still on the screen
        assert.ok(plan.end.eyeY - (body.crown - body.eye) * ppu >= work.y);
    }
});

test("the scale never drops below a worthwhile step, and a tiny screen caps it at the head", () => {
    assert.equal(reachScale("step", 1.5), 1.15);
    assert.equal(reachScale("close", 1.1), 1.1);
    // a low, wide screen: the head would leave the top first, so the crown sets the cap
    const low = { ...M, work: { x: 0, y: 0, width: 3000, height: 300 }, ground: 300 };
    const c = closeScale(body, low);
    const top = 300 - EYE_LINE * 300 - (body.crown - body.eye) * low.pxPerUnit * c;
    assert.ok(top >= 15.9, `top ${top}`);
});

test("the walk in grows her steadily to the reach, and the walk back undoes it", () => {
    const plan = planApproach({ body, at: M, reach: REACH_OF.smile, pace: 5 });
    near(plan.scale, 2.66, 0.1);
    assert.ok(plan.inSec > 1.5 && plan.inSec < 5, `in ${plan.inSec}`);
    near(plan.outSec, plan.inSec, 1e-9);
    let prev = 0;
    for (let i = 0; i <= 40; i++) {
        const p = poseAt(plan, (plan.inSec * i) / 40);
        assert.ok(p.scale >= prev - 1e-9, "never shrinks on the way in");
        prev = p.scale;
    }
    const a = poseAt(plan, 0);
    const b = poseAt(plan, plan.inSec);
    near(a.scale, 1, 1e-9);
    near(b.scale, plan.scale, 1e-9);
    near(b.eyeY, plan.end.eyeY, 1e-6);
    near(a.eyeY, plan.start.eyeY, 1e-6);
    // she starts and stops slowly, full pace in the middle
    assert.equal(a.speed, 0);
    assert.equal(b.speed, 0);
    near(poseAt(plan, plan.inSec / 2).speed, 1, 1e-9);
    // perspective: she grows faster as she gets near
    const q1 = poseAt(plan, plan.inSec * 0.25).scale - 1;
    const q4 = plan.scale - poseAt(plan, plan.inSec * 0.75).scale;
    assert.ok(q4 > q1);
    // back: mirror of the way in
    near(poseAt(plan, 0, true).scale, plan.scale, 1e-9);
    near(poseAt(plan, plan.outSec, true).scale, 1, 1e-9);
    near(poseAt(plan, plan.outSec, true).eyeY, plan.start.eyeY, 1e-6);
});

test("cross ones walk off quicker; a stare takes the longest walk in", () => {
    const sulk = planApproach({ body, at: M, reach: REACH_OF.sulk, pace: 5, cross: true });
    assert.ok(sulk.outSec < sulk.inSec);
    const stare = planApproach({ body, at: M, reach: REACH_OF.stare, pace: 5, cross: true });
    const greet = planApproach({ body, at: M, reach: REACH_OF.greet, pace: 5 });
    assert.ok(stare.inSec > sulk.inSec && sulk.inSec > greet.inSec);
    // three or four steps: a few seconds at most
    assert.ok(stare.inSec < 5 && greet.inSec > 0.8, `${greet.inSec} … ${stare.inSec}`);
});

test("standing on a window she does it where she is", () => {
    const plan = planApproach({ body, at: M, reach: "close", pace: 5, stay: true });
    assert.equal(plan.scale, 1);
    assert.equal(plan.inSec, 0);
    assert.equal(plan.outSec, 0);
    const p = poseAt(plan, 1);
    assert.equal(p.scale, 1);
    assert.equal(p.speed, 0);
});

test("near the side of the screen she drifts inward so her shoulders stay on it", () => {
    const edge = start(600, 40);
    const plan = planApproach({ body, at: edge, reach: "close", pace: 5 });
    const halfPx = body.halfWidth * edge.pxPerUnit * plan.scale;
    assert.ok(plan.end.x - halfPx >= work.x, `left ${plan.end.x - halfPx}`);
    near(poseAt(plan, 0).x, 40, 1e-9);
});

test("the window holds her whole walk: ground at the bottom, never off the work area", () => {
    for (const reach of ["step", "half", "close"] as const) {
        const plan = planApproach({ body, at: M, reach, pace: 5 });
        const win = approachWindow(plan, body, M);
        assert.equal(win.y + win.height, ground);
        assert.ok(win.y >= work.y && win.x >= work.x && win.x + win.width <= work.x + work.width);
        // the end pose's head and shoulders are inside
        const ppu = M.pxPerUnit * plan.scale;
        assert.ok(plan.end.eyeY - (body.crown - body.eye) * ppu >= win.y - 0.5 || win.y === work.y);
        assert.ok(plan.end.x - body.halfWidth * ppu >= win.x - 0.5);
        assert.ok(plan.end.x + body.halfWidth * ppu <= win.x + win.width + 0.5);
        // and where she starts
        assert.ok(plan.start.eyeY - (body.crown - body.eye) * M.pxPerUnit >= win.y);
    }
});

test("the camera draws her at the pose's size with her eyes where the pose puts them", () => {
    const plan = planApproach({ body, at: M, reach: "half", pace: 5 });
    const win = approachWindow(plan, body, M);
    const fov = 0.5;
    const eye = { x: 0, y: body.eye };
    const pose = poseAt(plan, plan.inSec);
    const cam = cameraFor({ win, pose, pxPerUnit: M.pxPerUnit, fov, eye });
    // project her eyes back onto the window
    const ppuAt = win.height / (2 * cam.dist * Math.tan(fov / 2));
    near(ppuAt, M.pxPerUnit * pose.scale, 1e-6, "size");
    const sx = win.x + win.width / 2 + (eye.x - cam.x) * ppuAt;
    const sy = win.y + win.height / 2 - (eye.y - cam.y) * ppuAt;
    near(sx, pose.x, 1e-6, "x");
    near(sy, pose.eyeY, 1e-6, "y");
});

test("the quiet wink: her left eye closes with a smile for a quarter second, the head tilted", () => {
    const cute = SCENES.cute;
    assert.equal(faceAt(cute, 0.7).wink, 0);
    assert.equal(faceAt(cute, 0.82).wink, 1);
    assert.equal(faceAt(cute, 1.0).wink, 1);
    assert.equal(faceAt(cute, 1.27).wink, 0);
    assert.ok(faceAt(cute, 0.76).wink > 0 && faceAt(cute, 0.76).wink < 1);
    assert.equal(faceAt(cute, 0.9).tilt, 8);
    assert.ok(faceAt(cute, 0.9).smile > 0.25);
    // walking up: the gentle smile of Breeze's picture, eyes on you
    assert.deepEqual(faceAt(cute, -1), { ...REST_FACE, ...WALK_SMILE });
});

test("each scene eases between keys and never jumps", () => {
    for (const scene of Object.values(SCENES)) {
        let prev = faceAt(scene, 0);
        for (let t = 0.01; t <= scene.leaveAt + 1; t += 0.01) {
            const f = faceAt(scene, t);
            for (const ch of Object.keys(REST_FACE) as (keyof typeof REST_FACE)[]) {
                const jump = Math.abs(f[ch] - prev[ch]);
                const limit = ch === "tilt" || ch === "nod" || ch === "turn" || ch === "lean" ? 2 : 0.3;
                assert.ok(jump <= limit, `${scene.kind} ${ch} jumps ${jump} at ${t.toFixed(2)}`);
            }
            prev = f;
        }
    }
});

test("a stare holds still, blinks once slowly, then looks away; a sulk turns away with eyes shut and peeks", () => {
    const stare = SCENES.stare;
    assert.ok(faceAt(stare, 2).halfEyes >= 0.55 - 1e-9);
    assert.equal(faceAt(stare, 3.0).blink, 0);
    assert.equal(faceAt(stare, 3.2).blink, 1);
    assert.equal(faceAt(stare, 3.4).blink, 0);
    assert.ok(blinkHeld(stare, 2) && !blinkHeld(stare, 5));
    assert.equal(faceAt(stare, 5.3).turn, 25);
    assert.equal(stare.quickTurn, true);
    const sulk = SCENES.sulk;
    assert.ok(faceAt(sulk, -1).pout > 0, "pouting on the way");
    assert.equal(faceAt(sulk, 2).turn, 30);
    assert.ok(faceAt(sulk, 2).blink >= 0.9 - 1e-9);
    assert.equal(faceAt(sulk, 3.0).blink, 0);
    assert.equal(faceAt(sulk, 3.0).gaze, 1);
    // walking back the face settles to her walking one
    const after = faceAt(sulk, sulk.leaveAt + 2);
    assert.equal(after.turn, 0);
    near(after.pout, 0.4, 1e-9);
});

test("the hello raises her hand and moves her fingers, then the hand comes down before she leaves", () => {
    const g = SCENES.greet;
    assert.equal(faceAt(g, 1.5).hand, 1);
    assert.equal(faceAt(g, 1.5).wave, 1);
    assert.equal(faceAt(g, 2.6).hand, 0);
    assert.equal(faceAt(g, 2.6).wave, 0);
    assert.ok(faceAt(g, 1.2).nod > 5);
});

test("face channels find the official model's morphs, any width of kana", () => {
    const names = ["まばたき", "ウィンク", "ウィンク右", "ウィンク２", "笑い", "笑い目", "じと目", "びっくり", "にこり", "上", "下", "下左", "平行", "怒り", "困る", "口角上げ左", "口角上げ右", "口角下げ左", "口角下げ右", "ん", "∧", "照れ"];
    const m = resolveFaceMorphs(names);
    assert.equal(m.get("wink"), "ウィンク");
    assert.equal(m.get("eyeSmile"), "笑い目");
    assert.equal(m.get("squint"), "笑い");
    assert.equal(m.get("halfEyes"), "じと目");
    assert.equal(m.get("browDownL"), "下左");
    assert.equal(m.get("blush"), "照れ");
    // her official model: FaceRed is the soft rosy blush (照れ there is drawn lines), so it goes first
    assert.equal(resolveFaceMorphs([...names, "FaceRed"]).get("blush"), "FaceRed");
    assert.equal(m.get("pout"), "ん");
    assert.equal(m.get("frown"), "∧");
    assert.equal(m.get("blink"), "まばたき");
    // only 笑い for smiling eyes: that is eyeSmile, and the narrowing is left out so the two don't add up to shut eyes
    const only = resolveFaceMorphs(["笑い", "にこり"]);
    assert.equal(only.get("eyeSmile"), "笑い");
    assert.equal(only.has("squint"), false);
    // half-width katakana folds to the same morph
    assert.equal(resolveFaceMorphs(["ｳｨﾝｸ"]).get("wink"), "ｳｨﾝｸ");
    // a model with a single 口角上げ: both sides share it and add up to at most 1
    const one = resolveFaceMorphs(["口角上げ"]);
    const w = faceMorphWeights({ ...REST_FACE, mouthUpL: 0.7, mouthUpR: 0.6 }, one);
    assert.equal(w.get("口角上げ"), 1);
    // a blush slid onto her cheeks as a patch (her official model): off below 0.35, all of it from 0.6 (her happy
    // face's .25 stays off); one that fades in (the fixed models' material morph) takes the weight as it is
    const blush = (v: number, slides: boolean) => faceMorphWeights({ ...REST_FACE, blush: v }, m, slides).get("照れ")!;
    assert.equal(blush(HAPPY_FACE.blush!, true), 0);
    assert.equal(blush(0.7, true), 1);
    assert.ok(blush(0.45, true) > 0 && blush(0.45, true) < 1);
    assert.equal(blush(0.25, false), 0.25);
    assert.equal(blush(0.7, false), 0.7);
    // channels at rest still write 0, so the morph is let go
    assert.equal(faceMorphWeights(REST_FACE, m).get("ウィンク"), 0);
});

test("her walk there and back: the pleased ones her happy walk (3), the cross ones her quick one (5)", () => {
    for (const kind of ["cute", "greet", "smile"] as const) assert.equal(approachWalk(kind), "happy");
    for (const kind of ["stare", "sulk"] as const) assert.equal(approachWalk(kind), "fast");
});

test("settings fill in what is missing", () => {
    assert.deepEqual(normalizeApproach(undefined), DEFAULT_APPROACH);
    assert.deepEqual(normalizeApproach({ pace: "often", cross: false, footsteps: true }), { pace: "often", cross: false, chat: true, footsteps: true });
    assert.equal(normalizeApproach({ pace: "always" }).pace, "sometimes");
});

// ---------- when she comes by herself ----------

const T0 = Date.UTC(2026, 11, 11, 6);
const env = (o: Partial<ApproachEnv> = {}): ApproachEnv => ({
    now: T0,
    hour: 14,
    day: "2026-12-11",
    userIdleSec: 10,
    activeMin: 40,
    sinceHerMin: 30,
    mood: null,
    quiet: false,
    busy: false,
    lastVisit: null,
    ...o
});
const min = 60_000;

test("she waits for a pause in your typing, and not when you're gone, busy, quiet or it's night", () => {
    const c = new ApproachClock(() => 0);
    const s = DEFAULT_APPROACH;
    assert.equal(c.tick(s, env({ userIdleSec: 2 })), null);
    assert.equal(c.tick(s, env({ userIdleSec: 300 })), null);
    assert.equal(c.tick(s, env({ quiet: true })), null);
    assert.equal(c.tick(s, env({ busy: true })), null);
    assert.equal(c.tick(s, env({ hour: 23 })), null);
    assert.equal(c.tick(s, env({ hour: 6 })), null);
    assert.equal(c.tick({ ...s, pace: "off" }, env()), null);
    assert.equal(c.tick(s, env({ activeMin: 10 })), null, "not at the computer long enough");
    assert.equal(c.tick(s, env()), "cute");
});

test("a close look only once you've been busy an hour without her", () => {
    const c = new ApproachClock(() => 0.99);
    assert.equal(c.tick(DEFAULT_APPROACH, env({ activeMin: 70, sinceHerMin: 30 })), "cute");
    assert.equal(c.tick(DEFAULT_APPROACH, env({ activeMin: 70, sinceHerMin: 70 })), "smile");
});

test("visits keep their gap (shared with 来找你) and stop at the day's count; each kind has its own cap", () => {
    const c = new ApproachClock(() => 0);
    const s = DEFAULT_APPROACH;
    let now = T0;
    let last: number | null = null;
    const seen: string[] = [];
    for (let i = 0; i < 6; i++) {
        const e = env({ now, lastVisit: last, activeMin: 90, sinceHerMin: 90 });
        // too soon after the last one
        if (last !== null) assert.equal(c.tick(s, { ...e, now: last + 44 * min }), null);
        const k = c.tick(s, e);
        if (!k) break;
        seen.push(k);
        c.note(k, e, true);
        last = now;
        now += 46 * min;
    }
    assert.equal(c.today, 3);
    assert.deepEqual(seen, ["cute", "cute", "smile"]);
    // a new day starts over
    const next = env({ now: now + 24 * 60 * min, day: "2026-12-12", lastVisit: last });
    assert.equal(c.tick(s, next), "cute");
    assert.equal(c.today, 0);
});

test("the random wait on top of the gap is picked once per gap", () => {
    const c = new ApproachClock(() => 0.5);
    const e = env({ lastVisit: T0 - 50 * min });
    // 45 + 10 minutes needed
    assert.equal(c.tick(DEFAULT_APPROACH, e), null);
    assert.equal(c.tick(DEFAULT_APPROACH, { ...e, now: T0 + 4 * min }), null);
    assert.equal(c.tick(DEFAULT_APPROACH, { ...e, now: T0 + 6 * min }), "cute");
});

test("in her own cold mood she only comes to stare, once a mood, and not when very cross", () => {
    const c = new ApproachClock(() => 0);
    const s = DEFAULT_APPROACH;
    const mood = { tone: "cold" as const, strength: 2, since: "2026-12-11T05:00:00Z" };
    assert.equal(c.tick(s, env({ mood: { ...mood, strength: 1 } })), null);
    assert.equal(c.tick(s, env({ mood: { ...mood, strength: 3 } })), null);
    assert.equal(c.tick({ ...s, cross: false }, env({ mood })), null);
    assert.equal(c.tick(s, env({ mood: { tone: "low", strength: 2, since: mood.since } })), null);
    assert.equal(c.tick(s, env({ mood })), "stare");
    c.note("stare", env({ mood }), true);
    assert.equal(c.tick(s, env({ mood, now: T0 + 3 * 60 * min, lastVisit: T0 })), null, "once a mood");
    const again = { ...mood, since: "2026-12-11T09:00:00Z" };
    assert.equal(c.tick(s, env({ mood: again, now: T0 + 3 * 60 * min, lastVisit: T0 })), "stare");
});

test("coming back: a hello (a curtsy for the morning's first), a sulk when she's cross, nothing after a short break", () => {
    const c = new ApproachClock(() => 0);
    const s = DEFAULT_APPROACH;
    assert.equal(c.back(s, env({ hour: 9 }), 10), null);
    assert.deepEqual(c.back(s, env({ hour: 9 }), 30), { kind: "greet", gesture: "curtsy" });
    c.note("greet", env({ hour: 9 }), true);
    assert.equal(c.today, 0, "hellos don't count against her visits");
    assert.deepEqual(c.back(s, env({ hour: 10 }), 30), { kind: "greet", gesture: "wave" });
    assert.deepEqual(c.back(s, env({ hour: 15 }), 30), { kind: "greet", gesture: "wave" });
    assert.equal(c.back(s, env({ hour: 1 }), 30), null);
    assert.equal(c.back({ ...s, pace: "off" }, env(), 30), null);
    const mood = { tone: "cold" as const, strength: 1, since: "x" };
    assert.deepEqual(c.back(s, env({ mood }), 30), { kind: "sulk" });
    c.note("sulk", env({ mood }), false);
    c.note("sulk", env({ mood }), false);
    assert.equal(c.back(s, env({ mood }), 30), null, "twice a mood");
    assert.equal(c.back(s, env({ mood: { ...mood, since: "y", strength: 3 } }), 30), null, "too cross to come");
    assert.equal(c.back({ ...s, cross: false }, env({ mood: { ...mood, since: "z" } }), 30), null);
});

test("〔走近：…〕 in her reply names the kind and is taken out of what she says", () => {
    assert.equal(readApproachTag("好啦〔走近：卖萌〕"), "cute");
    assert.equal(readApproachTag("〔走近:打招呼〕你回来了"), "greet");
    assert.equal(readApproachTag("〔走近：盯着〕"), "stare");
    assert.equal(readApproachTag("哼。〔走近：赌气〕"), "sulk");
    assert.equal(readApproachTag("〔走近：笑〕"), "smile");
    assert.equal(readApproachTag("〔走近〕"), "smile");
    assert.equal(readApproachTag("〔走过来〕"), null);
    assert.equal(readApproachTag("没有标签"), null);
    assert.equal(stripApproachTag("好啦 〔走近：卖萌〕 下次见"), "好啦 下次见");
    assert.equal(stripApproachTag("〔走近〕"), "");
});

test("pleased, she smiles her happy face all the way there and back, and the visit's own face never dips below it", () => {
    assert.equal(sceneFor("cute", null), SCENES.cute);
    assert.equal(sceneFor("cute", "calm"), SCENES.cute);
    for (const kind of ["cute", "greet", "smile"] as const) {
        const scene = sceneFor(kind, "warm");
        const walking = faceAt(scene, -1);
        for (const [ch, v] of Object.entries(HAPPY_FACE)) assert.ok(walking[ch as keyof typeof walking] >= v - 1e-9, `${kind} walks up with ${ch}`);
        const back = faceAt(scene, scene.leaveAt + 2);
        for (const [ch, v] of Object.entries(HAPPY_FACE)) assert.ok(back[ch as keyof typeof back] >= v - 1e-9, `${kind} walks back with ${ch}`);
        for (let t = 0; t <= scene.leaveAt; t += 0.05) {
            const f = faceAt(scene, t);
            assert.ok(f.smile >= HAPPY_FACE.smile! - 1e-9 && f.mouthUpL >= HAPPY_FACE.mouthUpL! - 1e-9, `${kind} keeps smiling at ${t.toFixed(2)} s`);
        }
        // the visit's own moments are still there: the wink, the hello
        if (kind === "cute") assert.equal(faceAt(scene, 1.0).wink, 1);
        if (kind === "greet") assert.equal(faceAt(scene, 1.5).hand, 1);
    }
    // cross, she doesn't
    assert.equal(sceneFor("stare", "warm"), SCENES.stare);
    assert.equal(sceneFor("sulk", "warm"), SCENES.sulk);
});

test("Breeze's notes on the second video: the sulk blushes, the smile narrows her eyes, the stare is the first one again", () => {
    assert.ok(faceAt(SCENES.sulk, 2).blush >= 0.6);
    assert.ok(faceAt(SCENES.smile, 2).squint >= 0.95);
    assert.ok(faceAt(SCENES.cute, 2).mouthUpL >= 0.6 && faceAt(SCENES.cute, 2).mouthUpR >= 0.5);
    assert.equal(faceAt(SCENES.stare, 2).nod, 4);
});

test("Breeze's notes on the third video: smiling up to you the brows are eased, and the smile's narrowed eyes show", () => {
    // on the way (his picture from the game): brows eased (にこり), a closed-mouth smile even on both sides, the head
    // a little to one side, and her eyes as they are (nothing narrows or widens them)
    for (const kind of ["cute", "greet", "smile"] as const) {
        const walking = faceAt(SCENES[kind], -1);
        assert.ok(walking.smile >= 0.5 && walking.mouthUpL >= 0.35 && walking.mouthUpL === walking.mouthUpR && walking.tilt > 0, kind);
        for (const eye of ["wide", "eyeSmile", "squint", "halfEyes", "wink"] as const) assert.equal(walking[eye], 0, `${kind} ${eye}`);
        // walking back too
        const back = faceAt(SCENES[kind], SCENES[kind].leaveAt + 5);
        assert.ok(back.smile >= 0.5 && back.mouthUpL >= 0.35 && back.squint === 0, `${kind} back`);
    }
    // getting there, the smile doesn't drop to a plain face before it grows
    for (let t = 0; t <= SCENES.smile.leaveAt; t += 0.05) assert.ok(faceAt(SCENES.smile, t).smile >= 0.55 - 1e-9 && faceAt(SCENES.smile, t).mouthUpL >= 0.4 - 1e-9, `smile at ${t.toFixed(2)} s`);
    // at its fullest her eyes shut in a smile with all of 笑い (Breeze: no eye showing), not on top of 笑い目 (the
    // lids would cross), and her own blinking waits
    assert.equal(faceAt(SCENES.smile, 2).squint, 1);
    assert.equal(faceAt(SCENES.smile, 2).eyeSmile, 0);
    assert.ok(blinkHeld(SCENES.smile, 2));
    // the walk back eases to the walking face: no narrowed eyes left on it
    assert.equal(faceAt(SCENES.smile, SCENES.smile.leaveAt + 2).squint, 0);
});

test("walking with her hands behind her, her head sways a very little, and not at all when it is faded out", () => {
    let most = 0;
    for (let t = 0; t < 4; t += 0.02) {
        const s = headSway(t, 1);
        most = Math.max(most, Math.abs(s.tilt));
        assert.ok(Math.abs(s.tilt) <= 2.5 && Math.abs(s.turn) <= 1.5);
    }
    assert.ok(most > 1.5, `it does sway (${most.toFixed(2)}°)`);
    assert.deepEqual(headSway(0.33, 0), { tilt: 0, turn: 0 });
});

test("the gentle visits walk with her hands behind her back; the cross ones don't", () => {
    assert.ok(handsBehind("cute") && handsBehind("greet") && handsBehind("smile"));
    assert.ok(!handsBehind("stare") && !handsBehind("sulk"));
});

