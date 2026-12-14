import assert from "node:assert/strict";
import { test } from "node:test";

import {
    AUTO_BIG_MAX_SEC,
    BIG_AFTER_IDLE_SEC,
    CHIN_THINK_CLIP,
    CLOCK_GAP_MS,
    clipForAction,
    CONDUCT,
    CONDUCT_SHORT,
    cursorNear,
    danceExtent,
    DEFAULT_IDLE,
    highestLift,
    type IdleClip,
    idleClipsFrom,
    type IdleCommand,
    type IdleEnv,
    IdlePlanner,
    isConducting,
    isLipMorph,
    isNight,
    keepInPlace,
    lookWeight,
    pinFollowers,
    fitStage,
    onStage,
    STAGE_MAX_BACK,
    STAGE_MAX_SCALE,
    stageLift,
    travelPath,
    rootWander,
    normalizeIdle,
    onCue,
    PACE,
    type PositionTrack,
    seatedClip
} from "../src/shared/idle.ts";

/** A fixed sequence of "random" numbers, repeating */
const seq = (...xs: number[]) => {
    let i = 0;
    return () => xs[i++ % xs.length]!;
};

const files = [
    "站着/静かに立つ.vmd",
    "站着/重心移动.vmd",
    "小动作/看手.vmd",
    "小动作/叹气.vmd",
    "小动作/打哈欠.vmd",
    "小动作/抱臂ループ.vmd",
    "小动作/行礼.vmd",
    "跳舞/Ballet/芭蕾.vmd",
    "跳舞/Ballet/芭蕾.mp3",
    "跳舞/华尔兹.vmd",
    "随手.vmd",
    "说明.txt"
];
const clips = idleClipsFrom(files, (r) => `/idle/${r}`);
const byName = (n: string) => clips.find((c) => c.name === n)!;

test("motions: a dance pack's camera and face files are left out; the workshop's copied song counts", () => {
    const got = idleClipsFrom([
        "跳舞/东京闪景/动作.vmd",
        "跳舞/东京闪景/1月29日_face.vmd",
        "跳舞/东京闪景/镜头.vmd",
        "跳舞/东京闪景/Camera.vmd",
        "跳舞/东京闪景/表情.vmd",
        "跳舞/爱乐之城.vmd",
        "跳舞/爱乐之城 镜头.vmd",
        "跳舞/爱乐之城 音乐.wav",
        "跳舞/芭蕾.vmd",
        "跳舞/芭蕾 音乐.mp3",
        "跳舞/芭蕾.wav",
        "小动作/芭蕾.vmd",
        "小动作/换个表情看看.vmd"
    ]);
    assert.deepEqual(got.map((c) => c.id).sort(), [
        "big:跳舞/东京闪景/动作.vmd",
        "big:跳舞/爱乐之城.vmd",
        "big:跳舞/芭蕾.vmd",
        "gesture:小动作/换个表情看看.vmd",
        "gesture:小动作/芭蕾.vmd"
    ]);
    const music = (id: string): string | null => got.find((c) => c.id === id)!.music;
    assert.equal(music("big:跳舞/爱乐之城.vmd"), "跳舞/爱乐之城 音乐.wav", "「找回镜头和音乐」 named it so");
    assert.equal(music("big:跳舞/芭蕾.vmd"), "跳舞/芭蕾.wav", "a song named exactly like it comes first");
    assert.equal(music("gesture:小动作/芭蕾.vmd"), null, "only a song beside it");
});

test("settings: missing or bad values fall back to the defaults", () => {
    assert.deepEqual(normalizeIdle(undefined), DEFAULT_IDLE);
    assert.equal(DEFAULT_IDLE.stage, true, "dances get their stage unless it is turned off");
    assert.equal(normalizeIdle({ stage: false }).stage, false);
    assert.deepEqual(normalizeIdle({ look: "sometimes", pace: "lively", big: "manual", music: 3, stage: "no", folder: "  " }), {
        ...DEFAULT_IDLE,
        pace: "lively",
        big: "manual"
    });
    assert.equal(normalizeIdle({ folder: "/Users/b/动作" }).folder, "/Users/b/动作");
});

test("motions: the folder decides the kind, songs and yawns are found", () => {
    assert.equal(clips.length, 10, "only .vmd files");
    assert.deepEqual(
        clips
            .filter((c) => c.kind === "stand")
            .map((c) => c.name)
            .sort(),
        ["重心移动", "静かに立つ"].sort()
    );
    assert.ok(clips.filter((c) => c.kind === "stand").every((c) => c.loop));
    assert.equal(byName("随手").kind, "gesture", "a file at the top is a gesture");
    assert.equal(byName("芭蕾").kind, "big", "deeper folders count for the folder they are in");
    assert.equal(byName("芭蕾").music, "/idle/跳舞/Ballet/芭蕾.mp3");
    assert.equal(byName("华尔兹").music, null);
    assert.equal(byName("打哈欠").night, true);
    assert.equal(byName("看手").night, false);
    assert.equal(byName("抱臂ループ").loop, true);
    assert.equal(byName("看手").loop, false);
    assert.equal(byName("看手").path, "/idle/小动作/看手.vmd");
    assert.equal(byName("看手").id, "gesture:小动作/看手.vmd");
    // English folder names work too
    const en = idleClipsFrom(["Stand/a.vmd", "dances/b.vmd", "Gestures/c.vmd"]);
    assert.deepEqual(
        en.map((c) => c.kind),
        ["big", "gesture", "stand"]
    );
});

test("actions in her replies find their motion; conducting has a built-in one", () => {
    assert.equal(clipForAction("抱臂", clips)?.name, "抱臂ループ");
    assert.equal(clipForAction("行礼", clips)?.name, "行礼");
    assert.equal(clipForAction("抬手指挥", clips), CONDUCT_SHORT, "a few bars, not the whole piece");
    assert.equal(clipForAction("抱臂", []), null);
    assert.equal(clipForAction("点头", clips), null, "head actions are done in code");
    const withConduct = idleClipsFrom(["跳舞/指挥 第九.vmd", "小动作/指挥.vmd"]);
    assert.equal(clipForAction("抬手指挥", withConduct)?.kind, "gesture", "a short one first");
});

test("托腮 and 跳舞 in her replies: her chin on her hand made in code, and one of her dances (never conducting)", () => {
    const more = idleClipsFrom([...files, "小动作/托腮.vmd", "跳舞/指挥 第九.vmd"], (r) => `/idle/${r}`);
    assert.equal(clipForAction("托腮", more), CHIN_THINK_CLIP, "the one made in code, not the file named for it");
    assert.equal(clipForAction("托腮", []), CHIN_THINK_CLIP, "with nothing in her folder too");
    assert.ok(onCue(CHIN_THINK_CLIP), "only on cue, never a random gesture");
    const dances = new Set<string>();
    for (const r of [0, 0.3, 0.6, 0.99]) {
        const c = clipForAction("跳舞", [...more, CONDUCT], () => r);
        assert.ok(c && c.kind === "big" && c.path, `a dance file (${c?.id})`);
        dances.add(c.name);
    }
    assert.ok(dances.size > 1, "picked at random");
    assert.ok(!dances.has("指挥 第九"), "a conducting file in 跳舞 is not a dance either");
    assert.equal(clipForAction("跳舞", idleClipsFrom(["小动作/看手.vmd"])), null, "no dances: nothing");
    assert.equal(clipForAction("跳舞", [CONDUCT]), null, "conducting is not a dance");
});

test("抱臂 and 托腮 say something: never a random gesture or 「做个小动作」, only on cue", () => {
    const more = idleClipsFrom([...files, "小动作/托腮.vmd"], (r) => `/idle/${r}`);
    const chin = more.find((c) => c.name === "托腮")!;
    assert.ok(onCue(chin));
    assert.ok(onCue(byName("抱臂ループ")));
    assert.ok(!onCue(byName("看手")));
    assert.ok(!onCue(byName("华尔兹")), "only gestures");
    const p = new IdlePlanner(more, { ...DEFAULT_IDLE, big: "manual" }, 0, seq(0.1, 0.7, 0.4, 0.9, 0.2, 0.55));
    for (const c of more) p.setSeconds(c.id, 3);
    const played = run(p, 0, 3600);
    assert.ok(played.length > 10);
    assert.ok(!played.some((x) => onCue(x.clip)), played.map((x) => x.clip.name).join(" "));
    for (let i = 0; i < 12; i++) {
        const c = p.request("gesture", 4_000_000 + i * 10_000);
        assert.ok(c?.type === "play" && !onCue(c.clip), `asked for a gesture: ${c?.type === "play" ? c.clip.name : c?.type}`);
    }
    // in a reply she does it
    const asked = p.request(chin, 5_000_000);
    assert.ok(asked?.type === "play" && asked.clip === chin);
});

const env = (now: number, o: Partial<IdleEnv> = {}): IdleEnv => ({ now, hour: 15, userIdleSec: 300, quiet: false, busy: false, ...o });
const plays = (cmds: IdleCommand[]) => cmds.filter((c): c is Extract<IdleCommand, { type: "play" }> => c.type === "play");

/** Runs the planner second by second and returns what it played */
function run(p: IdlePlanner, fromSec: number, toSec: number, o: Partial<IdleEnv> = {}) {
    const out: { at: number; clip: IdleClip; music: boolean; seconds: number }[] = [];
    for (let s = fromSec; s <= toSec; s++) for (const c of plays(p.tick(env(s * 1000, o)))) out.push({ at: s, ...c });
    return out;
}

test("gestures come every 40–90 seconds by default, never the same twice in a row", () => {
    const p = new IdlePlanner(clips, { ...DEFAULT_IDLE, big: "manual" }, 0, seq(0.1, 0.7, 0.4, 0.9, 0.2));
    for (const c of clips) p.setSeconds(c.id, 3);
    const played = run(p, 0, 1200);
    assert.ok(played.length >= 1200 / (90 + 10) - 1 && played.length <= 1200 / 40 + 1, `${played.length} gestures in 20 minutes`);
    for (let i = 1; i < played.length; i++) {
        assert.ok(played[i]!.at - played[i - 1]!.at >= PACE.normal.gesture[0], "at least 40 s apart");
        assert.notEqual(played[i]!.clip.id, played[i - 1]!.clip.id);
    }
    assert.ok(played.every((x) => x.clip.kind === "gesture"));
    assert.ok(!played.some((x) => x.clip.night), "no yawning in the afternoon");
});

test("she yawns only late at night, and does no big pieces then", () => {
    const p = new IdlePlanner(clips, DEFAULT_IDLE, 0, seq(0.3, 0.6, 0.1, 0.8));
    const played = run(p, 0, 3 * 3600, { hour: 1 });
    assert.ok(played.some((x) => x.clip.night));
    assert.ok(!played.some((x) => x.clip.kind === "big"));
});

test("big pieces: on her own only when you have been away a minute, not in meetings, at most a minute long", () => {
    const p = new IdlePlanner(clips, DEFAULT_IDLE, 0, seq(0.5));
    p.setSeconds(byName("华尔兹").id, 240);
    p.setSeconds(byName("芭蕾").id, 30);
    p.setSeconds(CONDUCT.id, 18);
    // you are typing the whole time: no big piece
    assert.ok(!run(p, 0, 3600, { userIdleSec: 5 }).some((x) => x.clip.kind === "big"));
    // in a meeting: none either
    assert.ok(!run(p, 3601, 7200, { quiet: true }).some((x) => x.clip.kind === "big"));
    // you step away: it comes at once (it was due long ago), cut to a minute, without its song
    const away = run(p, 7201, 7300, { userIdleSec: BIG_AFTER_IDLE_SEC });
    const big = away.find((x) => x.clip.kind === "big");
    assert.ok(big && big.at === 7201, "starts as soon as you step away");
    assert.ok(big.seconds <= AUTO_BIG_MAX_SEC);
    assert.equal(big.music, false, "no song when she dances on her own");
    // and the next one waits 15–25 minutes
    const later = run(p, 7301, 7201 + 14 * 60).filter((x) => x.clip.kind === "big");
    assert.equal(later.length, 0);
});

test("manual big pieces never start on their own", () => {
    const p = new IdlePlanner(clips, { ...DEFAULT_IDLE, big: "manual" }, 0, seq(0.5));
    assert.ok(!run(p, 0, 4 * 3600).some((x) => x.clip.kind === "big"));
});

test("asking for a dance: plays it whole, with its song when you asked", () => {
    const p = new IdlePlanner(clips, DEFAULT_IDLE, 0, seq(0.5));
    p.setSeconds(byName("芭蕾").id, 200);
    const c = p.request(byName("芭蕾"), 1000);
    assert.ok(c?.type === "play");
    assert.equal(c.seconds, 200);
    assert.equal(c.music, true);
    // nothing else starts while it plays, then it stops by itself
    assert.equal(plays(p.tick(env(100_000))).length, 0);
    const end = p.tick(env(201_000 + 1));
    assert.deepEqual(end[0], { type: "stop" });
    // music never: no song even when asked
    const q = new IdlePlanner(clips, { ...DEFAULT_IDLE, music: "never" }, 0);
    assert.equal((q.request(byName("芭蕾"), 0) as { music: boolean }).music, false);
    // music always: also when she dances on her own
    const r = new IdlePlanner(clips, { ...DEFAULT_IDLE, music: "always" }, 0);
    assert.equal((r.request(byName("芭蕾"), 0, { asked: false }) as { music: boolean }).music, true);
    // the length is known only once the file is loaded: the one playing ends at its real end
    const late = new IdlePlanner(clips, DEFAULT_IDLE, 0);
    late.request(byName("华尔兹"), 5000);
    assert.equal(late.action!.until, 5000 + 20_000, "a guess first");
    late.setSeconds(byName("华尔兹").id, 95);
    assert.equal(late.action!.until, 5000 + 95_000);
        // a random dance can be conducting even with no dance files
    const none = new IdlePlanner([], DEFAULT_IDLE, 0);
    assert.equal((none.request("big", 0) as { clip: IdleClip }).clip, CONDUCT);
    assert.equal(none.request("gesture", 0), null);
});

test("busy (carried, talking) pauses her; a click stops what she is doing", () => {
    const p = new IdlePlanner(clips, { ...DEFAULT_IDLE, big: "manual" }, 0, seq(0.5));
    assert.equal(run(p, 0, 600, { busy: true }).length, 0, "nothing while busy");
    const first = run(p, 601, 700);
    assert.ok(first.length && first[0]!.at >= 603, "starts again a few seconds after");
    // replay up to the moment it started: it is playing
    const q = new IdlePlanner(clips, { ...DEFAULT_IDLE, big: "manual" }, 0, seq(0.5));
    run(q, 0, 600, { busy: true });
    run(q, 601, first[0]!.at);
    assert.equal(q.action?.clip.id, first[0]!.clip.id);
    assert.equal(q.interrupt(first[0]!.at * 1000 + 100), true);
    assert.equal(q.action, null);
    assert.equal(q.interrupt(first[0]!.at * 1000 + 200), false);
});

test("looping gestures last 6–10 seconds; standing loops change every few minutes", () => {
    const p = new IdlePlanner(clips, DEFAULT_IDLE, 0, seq(0.5));
    const c = p.request(byName("抱臂ループ"), 0);
    assert.ok(c?.type === "play" && c.seconds >= 6 && c.seconds <= 10);
    const q = new IdlePlanner(clips, { ...DEFAULT_IDLE, big: "manual" }, 0, seq(0.2, 0.8));
    assert.ok(q.stand?.kind === "stand");
    const stands: string[] = [];
    for (let s = 0; s <= 1800; s++) for (const cmd of q.tick(env(s * 1000))) if (cmd.type === "stand") stands.push(cmd.clip.name);
    assert.ok(stands.length >= 5 && stands.length <= 10, `${stands.length} changes in 30 minutes`);
    // with a single standing loop there is nothing to change to
    const one = new IdlePlanner(idleClipsFrom(["站着/a.vmd"]), { ...DEFAULT_IDLE, big: "manual" }, 0);
    assert.equal(one.stand?.name, "a");
    assert.ok(!run(one, 0, 1800).length);
});

test("waking the Mac (the clock jumps hours ahead): she doesn't do everything that came due at once", () => {
    const p = new IdlePlanner(clips, DEFAULT_IDLE, 0, seq(0.5));
    run(p, 0, 300, { userIdleSec: 5 });
    // a gesture still playing when the lid closes
    assert.equal(p.request(byName("行礼"), 300_500, { asked: false })?.type, "play");
    // eight hours later, with you "away" all that time: every plan of hers came due long ago
    const wake = 300_750 + 8 * 3600_000;
    assert.deepEqual(p.tick(env(wake, { userIdleSec: 8 * 3600 })), [{ type: "stop" }], "what she was doing is over, nothing else starts");
    assert.equal(p.action, null);
    let firstBig = -1;
    let firstGesture = -1;
    for (let ms = 250; ms <= 40 * 60_000 && firstBig < 0; ms += 250) {
        for (const c of plays(p.tick(env(wake + ms, { userIdleSec: 8 * 3600 })))) {
            if (c.clip.kind === "big" && firstBig < 0) firstBig = ms;
            if (c.clip.kind === "gesture" && firstGesture < 0) firstGesture = ms;
        }
    }
    assert.ok(firstBig >= PACE.normal.big[0] * 60_000, `her first big piece waits a whole pace after waking (${(firstBig / 60_000).toFixed(1)} min)`);
    assert.ok(firstGesture >= 3000 && firstGesture <= PACE.normal.gesture[1] * 500 + 250, `a gesture comes back soon, as when she first appears (${firstGesture / 1000} s)`);

    // the clock set back by hours: the same
    const back = new IdlePlanner(clips, DEFAULT_IDLE, 10 * 3600_000, seq(0.5));
    back.tick(env(10 * 3600_000));
    assert.equal(plays(back.tick(env(3600_000))).length, 0);

    // a pause shorter than CLOCK_GAP_MS (a slow frame, a busy moment) changes nothing: what came due happens
    const short = new IdlePlanner(clips, { ...DEFAULT_IDLE, big: "manual" }, 0, seq(0.5));
    short.tick(env(0));
    assert.equal(plays(short.tick(env(CLOCK_GAP_MS - 1000))).length, 1, "the gesture that came due meanwhile plays");
    const long = new IdlePlanner(clips, { ...DEFAULT_IDLE, big: "manual" }, 0, seq(0.5));
    long.tick(env(0));
    assert.equal(plays(long.tick(env(CLOCK_GAP_MS + 1000))).length, 0, "after a longer one it doesn't");
});

test("new motions or settings take effect without starting over", () => {
    const p = new IdlePlanner([], DEFAULT_IDLE, 0);
    assert.equal(p.stand, null);
    p.update(DEFAULT_IDLE, clips);
    assert.equal(p.all.length, clips.length);
    p.update({ ...DEFAULT_IDLE, pace: "quiet" });
    const played = run(p, 0, 1800).filter((x) => x.clip.kind === "gesture");
    for (let i = 1; i < played.length; i++) assert.ok(played[i]!.at - played[i - 1]!.at >= PACE.quiet.gesture[0]);
});

test("she looks at the mouse only when it is near, or you talk to her", () => {
    assert.equal(lookWeight("near", { near: false, attention: false, acting: false }), 0);
    assert.equal(lookWeight("near", { near: true, attention: false, acting: false }), 1);
    assert.equal(lookWeight("near", { near: true, attention: false, acting: true }), 0, "her own motion wins");
    assert.equal(lookWeight("near", { near: false, attention: true, acting: true }), 1, "you talking to her wins");
    assert.equal(lookWeight("always", { near: false, attention: false, acting: false }), 1);
    assert.equal(lookWeight("never", { near: true, attention: true, acting: false }), 0);
    const win = { width: 340, height: 600 };
    assert.ok(cursorNear({ x: 100, y: 100 }, win));
    assert.ok(cursorNear({ x: -150, y: 300 }, win));
    assert.ok(!cursorNear({ x: -200, y: 300 }, win));
    assert.ok(!cursorNear({ x: 600, y: 300 }, win));
});

test("night is 23:00 to 7:00", () => {
    assert.deepEqual(
        [22, 23, 0, 6, 7].map(isNight),
        [false, true, true, true, false]
    );
});

const track = (name: string, frames: number[], xyz: number[][]): PositionTrack => ({
    name,
    frameNumbers: Uint32Array.from(frames),
    positions: Float32Array.from(xyz.flat())
});

test("dances stay in place: steps across the floor are taken out, the feet follow", () => {
    const center = track("センター", [0, 30, 60], [
        [0, 0, 0],
        [4, -1, 2],
        [-3, 0.5, 0]
    ]);
    const foot = track("左足ＩＫ", [0, 15, 30], [
        [1, 0, 0],
        [3, 0, 1],
        [5, 0, 2]
    ]);
    const arm = track("右腕", [0], [[0.3, 0.3, 0.3]]);
    assert.ok(Math.abs(rootWander([center, foot, arm]) - Math.hypot(4, 2)) < 1e-6, "only the centre counts");
    const wander = keepInPlace([center, foot, arm], new Set(["左足ＩＫ"]));
    assert.ok(Math.abs(wander - Math.hypot(4, 2)) < 1e-6);
    assert.deepEqual(Array.from(center.positions), [0, 0, 0, 0, -1, 0, 0, 0.5, 0], "up and down stays");
    // the foot loses what the centre moved at each of its keys (frame 15 is halfway: 2, 1)
    assert.deepEqual(Array.from(foot.positions), [1, 0, 0, 1, 0, 0, 1, 0, 0]);
    assert.deepEqual(Array.from(arm.positions), [0.3, 0.3, 0.3].map(Math.fround), "other bones untouched");
    assert.equal(highestLift([center, foot]), 0.5);
});

test("the feet follow the centre on models that hold the foot IK under 足IK親 too", () => {
    const bone = (name: string, parent: string | null) => ({ name, parent });
    const legs = (ikParent: boolean) => [
        bone("全ての親", null),
        bone("センター", "全ての親"),
        bone("センター2", "センター"),
        bone("グルーブ", "センター2"),
        bone("下半身", "グルーブ"),
        bone("左足", "下半身"),
        ...(ikParent ? [bone("左足IK親", "全ての親"), bone("左足ＩＫ", "左足IK親")] : [bone("左足ＩＫ", "全ての親")]),
        bone("左つま先ＩＫ", "左足ＩＫ"),
        bone("右足ＩＫ", null)
    ];
    const keyed = new Set(["全ての親", "センター", "グルーブ", "左足", "左足ＩＫ", "左つま先ＩＫ", "右足ＩＫ", "無い骨"]);
    // hers: 足IK親 isn't keyed, so 足ＩＫ under it is the one that follows (つま先ＩＫ moves with it)
    assert.deepEqual([...pinFollowers(legs(true), keyed)].sort(), ["右足ＩＫ", "左足ＩＫ"]);
    assert.deepEqual([...pinFollowers(legs(false), keyed)].sort(), ["右足ＩＫ", "左足ＩＫ"]);
    // a dance that keys 足IK親 as well: only the topmost moves, or the feet would move twice
    assert.deepEqual([...pinFollowers(legs(true), new Set([...keyed, "左足IK親"]))].sort(), ["右足ＩＫ", "左足IK親"]);
});

test("a travelling dance's steps, frame by frame, root and centre together", () => {
    const root = track("全ての親", [0, 10], [
        [0, 0, 0],
        [2, 5, 0]
    ]);
    const center = track("センター", [0, 20], [
        [0, 1, 0],
        [0, 1, -4]
    ]);
    const foot = track("左足ＩＫ", [0], [[9, 0, 9]]);
    const path = travelPath([root, center, foot], 20);
    assert.equal(path.length, 42);
    assert.deepEqual([path[0], path[1]], [0, 0]);
    assert.deepEqual([path[20], path[21]], [2, -2], "frame 10: the root's 2 sideways and half the centre's 4 forward");
    assert.deepEqual([path[40], path[41]], [2, -4]);
});

test("her stage: travel scaled to the room on the screen, toward you only so far", () => {
    const her = { reach: 8, top: 22 };
    const depth = 40;
    const roomy = { left: 40, right: 40, up: 60 };
    // a small dance fits as it is
    const small = fitStage([0, 3, -2], [0, 2, -1], depth, roomy, her);
    assert.deepEqual([small.left, small.right, small.closer, small.farther], [1, 1, 1, 1]);
    assert.ok(Math.abs(small.scale - 40 / 38) < 1e-9);
    assert.ok(Math.abs(small.radius - (8 + 3) * small.scale) < 1e-9);
    assert.ok(Math.abs(small.top - 22 * small.scale) < 1e-9);
    // 14 toward you would make her 1.5 times bigger: no more than STAGE_MAX_SCALE
    const far = fitStage([0], [14], depth, roomy, her);
    assert.ok(Math.abs(far.scale - STAGE_MAX_SCALE) < 1e-9, `scale ${far.scale}`);
    assert.ok(Math.abs(onStage(far, 0, 14)[1] - depth * (1 - 1 / STAGE_MAX_SCALE)) < 1e-9);
    // and no more than fits under the top of the screen
    const low = fitStage([0], [14], depth, { ...roomy, up: 22 * 1.08 * 1.1 }, her);
    assert.ok(Math.abs(low.scale - 1.1) < 1e-9, `scale ${low.scale}`);
    const ceiling = fitStage([0], [14], depth, { ...roomy, up: 10 }, her);
    assert.equal(ceiling.closer, 0, "no room above her: she stays at her distance");
    // walking away: only so far
    const back = fitStage([0], [-20], depth, roomy, her);
    assert.ok(Math.abs(back.farther - (depth * STAGE_MAX_BACK) / 20) < 1e-9);
    // near the right edge of the screen: the steps to the right shrink, those to the left stay
    const edge = fitStage([6, -6], [0, 0], depth, { left: 40, right: 11, up: 60 }, her);
    assert.equal(edge.left, 1);
    assert.ok(Math.abs(edge.right - (11 - 8 * 1.05) / 6) < 1e-9, `right ${edge.right}`);
    assert.deepEqual(onStage(edge, 6, 0), [6 * edge.right, 0]);
    assert.deepEqual(onStage(edge, -6, 0), [-6, 0]);
    // at the very edge: none at all that way
    assert.equal(fitStage([6], [0], depth, { left: 40, right: 2, up: 60 }, her).right, 0);
});

test("her stage: lifted as she comes closer, so her feet stay on the same line", () => {
    // camera 9 above her feet, 40 away: feet at -9/40; 8 closer they would be at -9/32 without the lift
    const lift = stageLift(8, 9, 40);
    assert.ok(Math.abs((lift - 9) / 32 - -9 / 40) < 1e-12);
    assert.equal(stageLift(0, 9, 40), 0);
    assert.ok(stageLift(-5, 9, 40) < 0, "walking away lowers her");
});

test("the window makes room for her arms before a dance", () => {
    const standing = { top: 18.3, bottom: 0, radius: 4.5, body: 18 };
    const e = danceExtent(standing, { shoulderY: 14.5, shoulderX: 1.6, reach: 6 }, 1);
    assert.ok(Math.abs(e.top - (14.5 + 6 * 1.08 + 1)) < 1e-9);
    assert.ok(Math.abs(e.radius - (1.6 + 6 * 1.08)) < 1e-9);
    assert.equal(e.bottom, 0);
    // a tall crown already reaching higher stays
    assert.equal(danceExtent({ ...standing, top: 30 }, { shoulderY: 14.5, shoulderX: 1.6, reach: 6 }, 0).top, 30);
});

test("lip-sync mouth shapes are recognised", () => {
    assert.ok(isLipMorph("あ") && isLipMorph("ω□") && isLipMorph("a"));
    assert.ok(!isLipMorph("まばたき") && !isLipMorph("笑い"));
});

test("room for a dance never makes her smaller: it stops where the screen does", async () => {
    const { fitPetWindow, withRoom } = await import("../src/shared/fit.ts");
    const preset = { width: 340, height: 600 };
    const screen = { width: 1440, height: 875 };
    const own = { top: 18.3, bottom: 0, radius: 4.5, body: 18 };
    const scale = (e: typeof own | null) => {
        const f = fitPetWindow(e, preset, screen);
        return f.height / (f.frame!.top - f.frame!.bottom);
    };
    // a little more room: all of it
    const some = withRoom(own, { top: 21, bottom: 0, radius: 7, body: 18 }, preset, screen);
    assert.deepEqual(some, { top: 21, bottom: 0, radius: 7, body: 18 });
    // arms up higher than the screen allows: as much as fits, at the same scale
    const lots = withRoom(own, { top: 40, bottom: 0, radius: 9, body: 18 }, preset, screen);
    assert.ok(lots.top > 21 && lots.top < 40);
    assert.ok(Math.abs(scale(lots) - scale(own)) / scale(own) < 0.004, "drawn the same size");
    assert.ok(fitPetWindow(lots, preset, screen).height <= 875 * 0.92 + 1);
});

test("sitting on a window's edge: she keeps the way she sits, does none of her standing gestures, and of her big pieces only conducts", () => {
    const p = new IdlePlanner(clips, DEFAULT_IDLE, 0, seq(0.1, 0.7, 0.4, 0.9, 0.2));
    for (const c of clips) p.setSeconds(c.id, 3);
    p.setSeconds(CONDUCT.id, 18);
    const stands: string[] = [];
    const played: IdleClip[] = [];
    for (let s = 0; s <= 2 * 3600; s++)
        for (const cmd of p.tick(env(s * 1000, { seated: true }))) {
            if (cmd.type === "stand") stands.push(cmd.clip.name);
            if (cmd.type === "play") played.push(cmd.clip);
        }
    assert.deepEqual(stands, [], "no other way of standing while she sits");
    assert.ok(played.length >= 3, `${played.length} pieces in two hours`);
    assert.ok(played.every((c) => c === CONDUCT), played.map((c) => c.name).join(" "));
    // standing again, her gestures and standing loops come back
    const after = run(p, 2 * 3600 + 1, 2 * 3600 + 600);
    assert.ok(after.some((x) => x.clip.kind === "gesture"));
    // manual big pieces: nothing at all on her own while she sits
    const q = new IdlePlanner(clips, { ...DEFAULT_IDLE, big: "manual" }, 0, seq(0.5));
    assert.equal(run(q, 0, 3600, { seated: true }).length, 0);
});

test("what plays as she sits: conducting only, and always the one made in code", () => {
    assert.equal(seatedClip(CONDUCT), CONDUCT);
    assert.equal(seatedClip(CONDUCT_SHORT), CONDUCT_SHORT);
    for (const c of clips) assert.equal(seatedClip(c), null, c.name);
    assert.equal(seatedClip(CHIN_THINK_CLIP), null, "her chin on her hand is a standing pose for now");
    // a motion file of conducting may move her hips and feet: the built-in one of the same kind plays instead
    const own = idleClipsFrom(["小动作/抬手指挥.vmd", "跳舞/指挥.vmd"], (r) => `/idle/${r}`);
    const short = own.find((c) => c.kind === "gesture")!;
    const long = own.find((c) => c.kind === "big")!;
    assert.ok(isConducting(short) && short.path !== null);
    assert.equal(seatedClip(short), CONDUCT_SHORT);
    assert.ok(isConducting(long) && long.path !== null);
    assert.equal(seatedClip(long), CONDUCT);
    assert.ok(!isConducting(byName("华尔兹")) && !isConducting(byName("看手")));
});

test("which motion a request means can be asked without starting it", () => {
    const p = new IdlePlanner(clips, DEFAULT_IDLE, 0, seq(0.5));
    const big = p.choose("big");
    assert.ok(big && (big.kind === "big" || big === CONDUCT));
    const gesture = p.choose("gesture");
    assert.ok(gesture && gesture.kind === "gesture" && !onCue(gesture) && !gesture.night);
    assert.equal(p.choose(byName("芭蕾")), byName("芭蕾"));
    assert.equal(p.action, null, "nothing started");
    assert.equal(new IdlePlanner([], DEFAULT_IDLE, 0).choose("gesture"), null);
    assert.equal(new IdlePlanner([], DEFAULT_IDLE, 0).choose("big"), CONDUCT);
});
