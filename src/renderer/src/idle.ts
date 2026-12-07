// What she does on her own on the desktop (shared/idle.ts decides when): her standing loops, a small gesture now and
// then, conducting or a dance once in a while, and the motions her replies ask for. Each one fades into the next
// through the mixer the home uses. Motions are kept in place (a dance's steps would carry her out of the little window)
// and lose their lip sync; while she moves her arms wide the window makes room (main process: idle:extent).
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Quaternion } from "@babylonjs/core/Maths/math.vector";
import { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

import type { Action } from "../../shared/chat";
import type { ArmPose } from "../../shared/config";
import type { ModelExtent } from "../../shared/fit";
import {
    BUILTIN_CLIPS,
    CENTER_BONES,
    clipForAction,
    CONDUCT_SHORT,
    cursorNear,
    danceExtent,
    highestLift,
    type IdleClip,
    type IdleCommand,
    IdlePlanner,
    type IdleSettings,
    type IdleState,
    isLipMorph,
    keepInPlace,
    lookWeight,
    ROOT_BONES,
    rootWander,
    WANDER_LIMIT
} from "../../shared/idle";
import { armRotations } from "./armPose";
import { makeConducting } from "./conduct";
import { loadVmd, Mixer } from "./home/mixer";
import { toLocalUrl, type Stage } from "./stage";

export interface IdleDirectorOptions {
    armPose: ArmPose;
    /** Nothing new starts now: carried, falling, talking, the input bar is open */
    busy: () => boolean;
    /** You are talking to her: she looks at you whatever she is doing */
    attention: () => boolean;
}

export interface IdleDirector {
    /** How much she follows the mouse now (0..1) */
    lookWeight(): number;
    /** 抬手指挥 / 抱臂 / 行礼 from a reply */
    bodyAction(a: Action): void;
    /** You clicked her or picked her up: she stops what she was doing */
    interrupt(): void;
    /** The tuning panel's sliders: her arms when she stands without a motion file */
    setArmPose(pose: ArmPose): void;
    /** A gesture, conducting or a dance is playing */
    readonly acting: boolean;
    /** Hidden: the music stops */
    pause(): void;
    /** Tests */
    readonly debug: { planner: IdlePlanner; mixer: Mixer; playing: () => string; music: () => HTMLAudioElement | null };
}

/** How often she decides what to do (ms) */
const DECIDE_MS = 250;
/** How often the hands are checked against the window while she moves (ms) */
const REACH_MS = 150;
/** After a motion ends, the window gets its room back once the fade is over (ms) */
const GIVE_BACK_MS = 800;
const MUSIC_VOLUME = 0.6;

const key = (clip: IdleClip): string => (clip.kind === "stand" ? `stand:${clip.id}` : `act:${clip.id}`);

function restY(b: IMmdRuntimeBone): Vector3 {
    return b.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation();
}

export async function attachIdle(stage: Stage, opts: IdleDirectorOptions): Promise<IdleDirector> {
    const api = window.companion;
    const model = stage.model!;
    const bones = model.runtimeBones;
    const find = (...names: string[]): IMmdRuntimeBone | null => {
        for (const n of names) {
            const b = bones.find((x) => x.name === n);
            if (b) return b;
        }
        return null;
    };
    const head = find("頭", "头");
    const body = head ? restY(head).y * 1.13 : 18;

    let state: IdleState = await api.idle.get().catch(() => ({ settings: { look: "near", pace: "normal", big: "auto", music: "asked", folder: null } as IdleSettings, clips: [], folder: "" }));
    const planner = new IdlePlanner(state.clips, state.settings, Date.now());
    const mixer = new Mixer(stage);

    // ---- her arms at rest: the standing pose when there is no standing motion, and what fills in missing bones ----
    let armPose = opts.armPose;
    const restRotations = (): Map<string, Quaternion> => new Map(armRotations(stage, armPose).map((r) => [r.name, r.rotation]));
    mixer.addRestPose("rest", restRotations());
    mixer.setBase("rest");

    // ---- bones that follow her centre without hanging under it (the foot IK targets) ----
    const underCenter = (b: IMmdRuntimeBone): boolean => {
        for (let p = b.parentBone; p; p = p.parentBone) if (CENTER_BONES.includes(p.name)) return true;
        return false;
    };
    const followers = new Set(
        bones
            .filter((b) => !ROOT_BONES.includes(b.name) && !CENTER_BONES.includes(b.name) && !underCenter(b))
            .filter((b) => !b.parentBone || ROOT_BONES.includes(b.parentBone.name))
            .map((b) => b.name)
    );

    /** Kept in place, without the mouth shapes of a song she isn't singing */
    const prepare = (animation: MmdAnimation, clip: IdleClip): MmdAnimation => {
        const wander = rootWander(animation.movableBoneTracks);
        if (wander > WANDER_LIMIT * body) {
            keepInPlace(animation.movableBoneTracks, followers);
            console.info(`[待机] ${clip.name}：动作会走开 ${wander.toFixed(1)}，改成原地`);
        }
        const morphs = animation.morphTracks.filter((t) => !isLipMorph(t.name));
        if (morphs.length === animation.morphTracks.length) return animation;
        return new MmdAnimation(animation.name, animation.boneTracks, animation.movableBoneTracks, morphs, animation.propertyTrack, animation.cameraTrack);
    };

    /** How high each motion lifts her (jumps), for the room she needs */
    const lifts = new Map<string, number>();
    const loading = new Map<string, Promise<boolean>>();
    const ensure = (clip: IdleClip): Promise<boolean> => {
        const name = key(clip);
        if (mixer.has(name)) return Promise.resolve(true);
        let p = loading.get(name);
        if (p) return p;
        p = (async (): Promise<boolean> => {
            let animation: MmdAnimation | null = null;
            if (clip.path === null) {
                const full = clip.id !== CONDUCT_SHORT.id;
                animation = makeConducting(stage, armPose, name, { bars: full ? 6 : 1, leftHand: full });
            } else {
                const raw = await loadVmd(stage, name, clip.path);
                animation = raw ? prepare(raw, clip) : null;
            }
            loading.delete(name);
            if (!animation) return false;
            lifts.set(clip.id, highestLift(animation.movableBoneTracks));
            mixer.addAnimation(name, animation, clip.loop);
            planner.setSeconds(clip.id, mixer.seconds(name));
            return true;
        })();
        loading.set(name, p);
        return p;
    };

    // standing loops first (she needs them now), gestures in the background, dances when she first does them
    await Promise.all(state.clips.filter((c) => c.kind === "stand").map(ensure));
    mixer.start();
    const preloadGestures = (): void => {
        for (const c of state.clips) if (c.kind === "gesture") void ensure(c);
    };
    preloadGestures();

    // ---- what shows ----
    let showing = "";
    let musicFor: string | null = null;
    let audio: HTMLAudioElement | null = null;
    let giveBack: number | undefined;
    let reported: ModelExtent | null = null;
    const reachSeen = new Map<string, ModelExtent>();

    const standName = (): string => (planner.stand && mixer.has(key(planner.stand)) ? key(planner.stand) : "rest");
    const show = (name: string, playOpts: { frame?: number; run?: boolean } = {}): void => {
        if (name === showing && playOpts.frame === undefined) return;
        showing = name;
        mixer.play(name, playOpts);
    };

    const stopMusic = (): void => {
        musicFor = null;
        const a = audio;
        audio = null;
        if (!a) return;
        // a short fade instead of a cut
        const start = a.volume;
        let k = 0;
        const timer = window.setInterval(() => {
            k += 0.1;
            a.volume = Math.max(0, start * (1 - k));
            if (k >= 1) {
                window.clearInterval(timer);
                a.pause();
                a.removeAttribute("src");
                a.load();
            }
        }, 80);
    };
    const startMusic = async (clip: IdleClip): Promise<void> => {
        stopMusic();
        if (!clip.music) return;
        musicFor = clip.id;
        try {
            const a = new Audio(toLocalUrl(clip.music));
            a.volume = MUSIC_VOLUME;
            audio = a;
            a.currentTime = mixer.time(key(clip));
            await a.play();
        } catch (err) {
            console.warn(`[待机] 音乐放不了：${clip.music}`, err);
        }
    };

    const report = (e: ModelExtent | null): void => {
        if (JSON.stringify(e) === JSON.stringify(reported)) return;
        reported = e;
        api.idle.reportExtent(e);
    };
    /** The room a motion needs before it starts: what it reached last time, or (a dance) her arms' full reach */
    const roomFor = (clip: IdleClip): ModelExtent | null => {
        const seen = reachSeen.get(clip.id);
        if (seen) return seen;
        // the conducting stays in front of her; a dance file could reach anywhere
        if (clip.kind !== "big" || clip.path === null) return null;
        const shoulder = find("右腕", "左腕");
        const elbow = find("右ひじ", "左ひじ");
        const wrist = find("右手首", "左手首");
        if (!shoulder || !elbow || !wrist) return null;
        const s = restY(shoulder);
        const reach = Vector3.Distance(s, restY(elbow)) + Vector3.Distance(restY(elbow), restY(wrist)) + 0.08 * body;
        return danceExtent({ top: 0, bottom: 0, radius: 0, body }, { shoulderY: s.y, shoulderX: s.x, reach }, lifts.get(clip.id) ?? 0);
    };

    const handBones = ["左手首", "右手首", "左中指３", "右中指３", "左中指3", "右中指3", "頭"].map((n) => find(n)).filter((b): b is IMmdRuntimeBone => !!b);
    const tmp = new Vector3();
    /** Where her hands and head are right now (her own space), with room for fingers and sleeves */
    const reachNow = (): ModelExtent => {
        let top = 0;
        let radius = 0;
        for (const b of handBones) {
            b.getWorldTranslationToRef(tmp);
            top = Math.max(top, tmp.y);
            radius = Math.max(radius, Math.hypot(tmp.x, tmp.z));
        }
        const margin = 0.07 * body;
        return { top: top + margin, bottom: 0, radius: radius + margin, body };
    };

    const run = async (cmd: IdleCommand): Promise<void> => {
        if (cmd.type === "stand") {
            await ensure(cmd.clip);
            if (!planner.action) show(standName());
            return;
        }
        if (cmd.type === "stop") {
            show(standName());
            stopMusic();
            window.clearTimeout(giveBack);
            giveBack = window.setTimeout(() => report(null), GIVE_BACK_MS);
            return;
        }
        const { clip } = cmd;
        const room = roomFor(clip);
        window.clearTimeout(giveBack);
        if (room) report(room);
        const ok = await ensure(clip);
        if (planner.action?.clip.id !== clip.id) return; // stopped or replaced while it loaded
        if (!ok) {
            planner.interrupt(Date.now());
            show(standName());
            return;
        }
        show(key(clip), { frame: 0, run: !clip.loop });
        if (cmd.music) void startMusic(clip);
        else stopMusic();
        if (api.debug) console.info(`[待机] ${clip.kind === "big" ? "大段" : "小动作"}：${clip.name}（${cmd.seconds.toFixed(0)} 秒${cmd.music ? "，放音乐" : ""}）`);
    };
    const runAll = (cmds: IdleCommand[]): void => {
        for (const c of cmds) void run(c);
    };

    // ---- what she knows about you ----
    let env = { idleSec: 0, quiet: false, at: Date.now() };
    api.idle.onEnv((e) => {
        env = { idleSec: e.idleSec, quiet: e.quiet, at: Date.now() };
    });
    let cursor = { x: -1e4, y: -1e4 };
    api.onCursor((p) => {
        cursor = p;
    });
    let attentionUntil = 0;

    api.idle.onState(async (next) => {
        state = next;
        planner.update(next.settings, next.clips);
        // motions that are gone are forgotten (unless one is playing right now)
        const wanted = new Set(next.clips.map(key));
        for (const name of mixer.names()) {
            if ((name.startsWith("stand:") || (name.startsWith("act:") && !BUILTIN_CLIPS.some((b) => key(b) === name))) && !wanted.has(name) && name !== showing) mixer.remove(name);
        }
        await Promise.all(next.clips.filter((c) => c.kind === "stand").map(ensure));
        preloadGestures();
        if (!planner.action) show(standName());
    });
    api.idle.onDo((what) => {
        const clip = what === "gesture" || what === "big" ? what : (planner.all.find((c) => c.id === what) ?? BUILTIN_CLIPS.find((c) => c.id === what) ?? null);
        if (!clip) return;
        const cmd = planner.request(clip, Date.now());
        if (cmd) void run(cmd);
    });

    // ---- every frame ----
    let lastDecide = 0;
    let lastReach = 0;
    let lastFrame = performance.now();
    show(standName());
    stage.scene.onBeforeRenderObservable.add(() => {
        const t = performance.now();
        const dt = Math.min(0.1, (t - lastFrame) / 1000);
        lastFrame = t;
        if (t - lastDecide >= DECIDE_MS) {
            lastDecide = t;
            const now = Date.now();
            runAll(
                planner.tick({
                    now,
                    hour: new Date(now).getHours(),
                    userIdleSec: env.idleSec + (now - env.at) / 1000,
                    quiet: env.quiet,
                    busy: opts.busy()
                })
            );
        }
        mixer.update(dt);
        const action = planner.action;
        // her hands reaching past the window: make room (remembered for next time)
        if (action && showing === key(action.clip) && t - lastReach >= REACH_MS) {
            lastReach = t;
            const now = reachNow();
            const seen = reachSeen.get(action.clip.id);
            const grown = seen ? { ...seen, top: Math.max(seen.top, now.top), radius: Math.max(seen.radius, now.radius) } : now;
            reachSeen.set(action.clip.id, grown);
            const base = reported;
            if (!base || grown.top > base.top + 0.01 * body || grown.radius > base.radius + 0.01 * body)
                report(base ? { ...base, top: Math.max(base.top, grown.top), radius: Math.max(base.radius, grown.radius) } : grown);
        }
        // the song follows the dance
        if (audio && action && musicFor === action.clip.id && !audio.paused) {
            const want = mixer.time(key(action.clip));
            if (Math.abs(audio.currentTime - want) > 0.25) audio.currentTime = want;
        }
    });

    let physicsTimer: number | undefined;
    return {
        lookWeight(): number {
            const near = cursorNear(cursor, { width: window.innerWidth, height: window.innerHeight });
            const attention = opts.attention() || performance.now() < attentionUntil;
            return lookWeight(state.settings.look, { near, attention, acting: !!planner.action });
        },
        bodyAction(a: Action): void {
            const clip = clipForAction(a, [...planner.all]);
            if (!clip) return;
            const cmd = planner.request(clip, Date.now(), { asked: false });
            if (cmd) void run(cmd);
        },
        interrupt(): void {
            attentionUntil = performance.now() + 4000;
            if (planner.interrupt(Date.now())) runAll([{ type: "stop" }]);
        },
        setArmPose(pose: ArmPose): void {
            armPose = pose;
            mixer.updateRestPose("rest", restRotations());
            // the conducting is built from the arm pose: rebuilt the next time she conducts
            for (const b of BUILTIN_CLIPS) if (key(b) !== showing) mixer.remove(key(b));
            if (showing === "rest") {
                window.clearTimeout(physicsTimer);
                physicsTimer = window.setTimeout(() => model.initializePhysics(), 800);
            }
        },
        get acting(): boolean {
            return !!planner.action;
        },
        pause(): void {
            if (planner.interrupt(Date.now())) runAll([{ type: "stop" }]);
            stopMusic();
        },
        debug: { planner, mixer, playing: () => showing, music: () => audio }
    };
}
