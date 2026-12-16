// What she does on her own on the desktop (shared/idle.ts decides when): her standing loops, a small gesture now and
// then, conducting or a dance once in a while, and the motions her replies ask for. Each one fades into the next
// through the mixer the home uses. Motions are kept in place (a dance's steps would carry her out of the little window)
// and lose their lip sync; while she moves her arms wide the window makes room (main process: idle:extent). A dance
// that travels gets its steps back on a stage: the travel taken out of the motion moves her whole model instead,
// scaled to the room on the screen, and she is lifted as she comes closer so her feet stay on the same line.
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Quaternion } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

import type { Action } from "../../shared/chat";
import type { ArmPose } from "../../shared/config";
import type { ModelExtent } from "../../shared/fit";
import {
    BUILTIN_CLIPS,
    CHIN_THINK_CLIP,
    clipForAction,
    CONDUCT,
    CONDUCT_SHORT,
    cursorNear,
    danceExtent,
    DEFAULT_IDLE,
    fitStage,
    highestLift,
    type IdleClip,
    type IdleCommand,
    IdlePlanner,
    type IdleSettings,
    type IdleState,
    isLipMorph,
    keepInPlace,
    lastKey,
    lookWeight,
    onStage,
    pinFollowers,
    rootWander,
    seatedClip,
    type StageFit,
    stageLift,
    travelPath,
    WANDER_LIMIT
} from "../../shared/idle";
import { fitStride, walkCycle, walkPace, type WalkStyle } from "../../shared/walk";
import { armRotations } from "./armPose";
import { chinArms, chinHeld, type ChinThinkInfo, makeChinThink } from "./chinThink";
import { makeConducting } from "./conduct";
import { walkSpeed } from "./home/clipInfo";
import { loadVmd, Mixer } from "./home/mixer";
import { toLocalUrl, type Stage } from "./stage";
import { legRests, withStride } from "./walkFit";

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
    /** 抬手指挥 / 抱臂 / 托腮 / 行礼 / 跳舞 from a reply */
    bodyAction(a: Action): void;
    /** How much her head rests on her hand now (托腮, 0..1): it stays put, only her eyes follow you */
    headHeld(): number;
    /** How much a pose made in code holds her arms now (托腮, 0..1): keeping her arms out of her body gives way to it */
    armsPosed(): number;
    /** You clicked her or picked her up: she stops what she was doing */
    interrupt(): void;
    /** The tuning panel's sliders: her arms when she stands without a motion file */
    setArmPose(pose: ArmPose): void;
    /** A gesture, conducting or a dance is playing */
    readonly acting: boolean;
    /** Acting, or still fading out of it (her arms are on their way back): not the time to measure her standing */
    readonly posed: boolean;
    /** Hidden: the music stops */
    pause(): void;
    /** Walking on the desktop: her walking step (this walk, else the usual one) fades in at her own pace; null when she has no walking motion */
    startWalk(style?: WalkStyle): Promise<{ unitsPerSec: number } | null>;
    /** …and fades back to standing */
    stopWalk(): void;
    /** Walking on the desktop */
    readonly walking: boolean;
    /**
     * Sitting on a window's edge (renderer/ledge.ts): her standing motion gives way to her own arms at rest, which the
     * way she sits is built on, and only what she can do sitting plays (conducting). false: on her feet again.
     */
    sit(on: boolean): void;
    /** …and her standing motion has faded out: nothing but her rest pose shows */
    readonly resting: boolean;
    /** How far a conducting motion has each arm away from where it rests right now (0..1): sitting, that arm leaves her pose for it */
    conducting(): { L: number; R: number };
    /** Tests */
    readonly debug: {
        planner: IdlePlanner;
        mixer: Mixer;
        playing: () => string;
        music: () => HTMLAudioElement | null;
        /** The dance on her stage now (how much of its travel she keeps) and where her model is moved to */
        stage: () => { fit: StageFit | null; offset: [number, number, number] };
        /** What her 托腮 found on this model, once she has done it */
        chin: () => ChinThinkInfo | null;
    };
}

/** How often she decides what to do (ms) */
const DECIDE_MS = 250;
/** How often the hands are checked against the window while she moves (ms) */
const REACH_MS = 150;
/** At most this long (s) is added to the last report of how long you have been away (it comes every 5 s) */
const ENV_STALE_SEC = 6;
/** After a motion ends, the window gets its room back once the fade is over (ms) */
const GIVE_BACK_MS = 800;
const MUSIC_VOLUME = 0.6;
/** After a dance on her stage, she glides back to her spot over about this long (s, time constant) */
const STAGE_RETURN = 0.35;
/** Share of the screen her stage may take sideways from her axis (the window is as wide on both sides) and upward */
const STAGE_SIDE = 0.44;
const STAGE_UP = 0.9;
/** An arm this far (radians) from where it rests is all the conducting's (sitting on a window's edge, see conducting()) */
const ARM_RAISED = 0.35;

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

    let state: IdleState = await api.idle.get().catch(() => ({ settings: { ...DEFAULT_IDLE } as IdleSettings, clips: [], folder: "" }));
    const planner = new IdlePlanner(state.clips, state.settings, Date.now());
    const mixer = new Mixer(stage);

    // ---- her arms at rest: the standing pose when there is no standing motion, and what fills in missing bones ----
    let armPose = opts.armPose;
    const restRotations = (): Map<string, Quaternion> => new Map(armRotations(stage, armPose).map((r) => [r.name, r.rotation]));
    let restNow = restRotations();
    mixer.addRestPose("rest", restNow);
    mixer.setBase("rest");
    /** Sitting on a window's edge (see sit()) */
    let seated = false;

    // ---- her skeleton by name, for the bones that must follow her centre when a dance is kept in place ----
    const skeleton = bones.map((b) => ({ name: b.name, parent: b.parentBone?.name ?? null }));
    /** Her legs at rest, for fitting a walk's steps to them (shared/walk.ts fitStride) */
    const legs = legRests(bones);

    /** The travel taken out of each dance kept in place (per frame, her own space): her steps on the stage */
    const travels = new Map<string, Float32Array>();

    /** Kept in place, without the mouth shapes of a song she isn't singing */
    const prepare = (animation: MmdAnimation, clip: IdleClip): MmdAnimation => {
        const wander = rootWander(animation.movableBoneTracks);
        if (wander > WANDER_LIMIT * body) {
            if (clip.kind === "big") travels.set(clip.id, travelPath(animation.movableBoneTracks, lastKey(animation.movableBoneTracks)));
            const keyed = new Set(animation.movableBoneTracks.map((t) => t.name));
            keepInPlace(animation.movableBoneTracks, pinFollowers(skeleton, keyed));
            console.info(`[待机] ${clip.name}：动作会走开 ${wander.toFixed(1)}，改成原地`);
        }
        const morphs = animation.morphTracks.filter((t) => !isLipMorph(t.name));
        if (morphs.length === animation.morphTracks.length) return animation;
        return new MmdAnimation(animation.name, animation.boneTracks, animation.movableBoneTracks, morphs, animation.propertyTrack, animation.cameraTrack);
    };

    /** What her 托腮 found on this model (her chin, how far her forearms keep off her chest), for the tests */
    const chinInfo: { last?: ChinThinkInfo } = {};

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
            if (clip.id === CHIN_THINK_CLIP.id) animation = makeChinThink(stage, armPose, name, chinInfo);
            else if (clip.path === null) {
                const full = clip.id !== CONDUCT_SHORT.id;
                animation = makeConducting(stage, armPose, name, { bars: full ? 6 : 1, leftHand: full });
            } else {
                const raw = await loadVmd(stage, name, clip.path);
                animation = raw ? prepare(raw, clip) : null;
            }
            if (!animation) return false;
            lifts.set(clip.id, highestLift(animation.movableBoneTracks));
            mixer.addAnimation(name, animation, clip.loop);
            planner.setSeconds(clip.id, mixer.seconds(name));
            return true;
        })();
        loading.set(name, p);
        // forgotten once done (not inside it: a motion made in code is done before set() above, and a clip removed
        // later — the arm pose changed — would never be made again)
        const forget = (): void => void loading.delete(name);
        p.then(forget, forget);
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

    // sitting on a window's edge, the way she sits is built on her rest pose: no standing motion under it
    const standName = (): string => (!seated && planner.stand && mixer.has(key(planner.stand)) ? key(planner.stand) : "rest");
    const show = (name: string, playOpts: { frame?: number; run?: boolean; rate?: number } = {}): void => {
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
    /** Her upper arms and elbows, for telling which arm a conducting motion has raised (see conducting()) */
    const armBones = { L: [find("左腕"), find("左ひじ", "左肘")], R: [find("右腕"), find("右ひじ", "右肘")] };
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

    // ---- her stage: a travelling dance moves her whole model (the camera stays) ----
    const mesh = stage.mesh!;
    /** The camera's view of the floor: sideways and forward along it, how far away and how high above her feet */
    const floorView = (): { right: Vector3; forward: Vector3; depth: number; height: number } => {
        const cam = stage.camera;
        const target = cam.getTarget();
        const forward = new Vector3(target.x - cam.position.x, 0, target.z - cam.position.z).normalize();
        const right = Vector3.Cross(Vector3.Up(), forward);
        const spot = mesh.parent instanceof TransformNode ? mesh.parent.getAbsolutePosition() : Vector3.Zero();
        return { right, forward, depth: Vector3.Dot(spot.subtract(cam.position), forward), height: cam.position.y - spot.y };
    };
    /** A frame of a dance's travel as the camera sees it: sideways (screen right +) and toward you (+) */
    const travelAt = (path: Float32Array, frame: number, turn: Matrix, view: ReturnType<typeof floorView>): [number, number] => {
        const i = Math.max(0, Math.min(path.length / 2 - 1, Math.round(frame)));
        const w = Vector3.TransformNormal(new Vector3(path[i * 2]!, 0, path[i * 2 + 1]!), turn);
        return [Vector3.Dot(w, view.right), -Vector3.Dot(w, view.forward)];
    };
    let staged: { name: string; path: Float32Array; fit: StageFit; turn: Matrix } | null = null;
    const offset = new Vector3();

    /** How much of a dance's travel fits on the screen around her now, and the room the window needs for it */
    const planStage = async (clip: IdleClip, base: ModelExtent): Promise<{ fit: StageFit; path: Float32Array; turn: Matrix; extent: ModelExtent } | null> => {
        const path = travels.get(clip.id);
        if (!path || !state.settings.stage || !stage.view) return null;
        const px = await api.idle.room().catch(() => null);
        if (!px) return null;
        const perPx = stage.view.height / window.innerHeight;
        const room = {
            left: Math.min(px.left, STAGE_SIDE * px.width) * perPx,
            right: Math.min(px.right, STAGE_SIDE * px.width) * perPx,
            up: Math.min(px.up, STAGE_UP * px.height) * perPx
        };
        const view = floorView();
        const turn = Matrix.RotationY(mesh.rotation.y);
        const n = path.length / 2;
        const u = new Float32Array(n);
        const v = new Float32Array(n);
        for (let i = 0; i < n; i++) [u[i], v[i]] = travelAt(path, i, turn, view);
        const fit = fitStage(u, v, view.depth, room, { reach: base.radius, top: base.top });
        if (api.debug)
            console.info(
                `[待机] ${clip.name}：在舞台上走（往右 ${(fit.right * 100).toFixed(0)}%，往左 ${(fit.left * 100).toFixed(0)}%，往前 ${(fit.closer * 100).toFixed(0)}%，最大 ${fit.scale.toFixed(2)} 倍）`
            );
        return { fit, path, turn, extent: { top: Math.max(base.top, fit.top), bottom: base.bottom, radius: Math.max(base.radius, fit.radius), body } };
    };

    /** Every frame: where her model stands on the stage (back to her spot, gliding, once the dance is over) */
    const moveOnStage = (dt: number): void => {
        if (staged && showing === staged.name) {
            const view = floorView();
            const [u, v] = onStage(staged.fit, ...travelAt(staged.path, mixer.time(staged.name) * 30, staged.turn, view));
            const w = mixer.weight(staged.name);
            offset.copyFrom(view.right.scale(u).subtract(view.forward.scale(v)));
            offset.y = stageLift(v, view.height, view.depth);
            offset.scaleInPlace(w);
        } else if (offset.x !== 0 || offset.y !== 0 || offset.z !== 0) {
            offset.scaleInPlace(Math.exp(-dt / STAGE_RETURN));
            if (offset.length() < 1e-3) offset.setAll(0);
        }
        if (!mesh.position.equals(offset)) mesh.position.copyFrom(offset);
    };

    const run = async (cmd: IdleCommand): Promise<void> => {
        if (cmd.type === "stand") {
            await ensure(cmd.clip);
            if (!planner.action && !walking) show(standName());
            return;
        }
        if (cmd.type === "stop") {
            if (!walking) show(standName());
            stopMusic();
            window.clearTimeout(giveBack);
            giveBack = window.setTimeout(() => report(null), GIVE_BACK_MS);
            return;
        }
        const { clip } = cmd;
        if (seated && seatedClip(clip)?.id !== clip.id) {
            // started just as she sat down: a motion made for standing does not play on a window's edge
            if (planner.action?.clip.id === clip.id) planner.interrupt(Date.now());
            return;
        }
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
        const onStageNow = clip.kind === "big" && room ? await planStage(clip, room) : null;
        if (planner.action?.clip.id !== clip.id) return;
        if (onStageNow) {
            staged = { name: key(clip), path: onStageNow.path, fit: onStageNow.fit, turn: onStageNow.turn };
            report(onStageNow.extent);
        } else if (staged?.name === key(clip)) staged = null; // the stage was turned off since she last danced it
        show(key(clip), { frame: 0, run: !clip.loop });
        if (cmd.music) void startMusic(clip);
        else stopMusic();
        if (clip.kind === "big") api.idle.did(clip.id, clip.name);
        console.info(`[待机] ${clip.kind === "big" ? "大段" : "小动作"}：${clip.name}（${cmd.seconds.toFixed(0)} 秒${cmd.music ? "，放音乐" : ""}）`);
    };
    const runAll = (cmds: IdleCommand[]): void => {
        for (const c of cmds) void run(c);
    };

    // ---- what she knows about you ----
    // `at` on the monotonic clock: after the Mac wakes, the wall clock has jumped hours past the last report, and
    // counting that as hours away from the keyboard set her dancing the moment you opened the lid
    let env: { idleSec: number; quiet: boolean; at: number; hour?: number } = { idleSec: 0, quiet: false, at: performance.now() };
    api.idle.onEnv((e) => {
        env = { idleSec: e.idleSec, quiet: e.quiet, at: performance.now(), hour: e.hour };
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
        if (!planner.action && !walking) show(standName());
    });
    /**
     * Sitting on a window's edge: conducting plays where she sits (the one made in code, her arms only). A dance needs
     * the bottom of the screen (her stage is only there), and a standing motion you picked from the menu needs her on
     * her feet: the main process gets her there and asks for the motion again. A standing gesture in a reply is left
     * out (she does not get up for it). Returns what plays now, null when nothing does yet.
     */
    const whileSeated = (clip: IdleClip, from: "menu" | "reply"): IdleClip | null => {
        if (!seated) return clip;
        const sitting = seatedClip(clip);
        if (sitting) return sitting;
        if (clip.kind === "big") {
            console.info(`[待机] 坐在窗口上：先跳下窗口，到屏幕底再跳「${clip.name}」`);
            api.ledge.need("ground", clip.id);
        } else if (from === "menu") {
            console.info(`[待机] 坐在窗口上：先站起来再做「${clip.name}」`);
            api.ledge.need("stand", clip.id);
        } else console.info(`[待机] 坐在窗口上，不做站着的动作「${clip.name}」`);
        return null;
    };
    api.idle.onDo((what) => {
        const wanted = what === "gesture" || what === "big" ? planner.choose(what) : (planner.all.find((c) => c.id === what) ?? BUILTIN_CLIPS.find((c) => c.id === what) ?? null);
        const clip = wanted ? whileSeated(wanted, "menu") : null;
        if (!clip) return;
        const cmd = planner.request(clip, Date.now());
        if (cmd) void run(cmd);
    });

    // ---- walking on the desktop (renderer/walk.ts turns her; the main process moves the window) ----
    let walking = false;
    type WalkStep = { name: string; path: string; unitsPerSec: number; rate: number };
    /** Each walk's motion as loaded (by its animation's name) */
    const walkSteps = new Map<string, WalkStep>();
    /** Her walking motion for this walk (missing: the usual one), kept in place, at its own pace (null: none, she steps the built-in way) */
    const ensureWalk = async (style: WalkStyle = "default"): Promise<WalkStep | null> => {
        const path = (style !== "default" ? state.walks?.[style] : undefined) ?? state.walk ?? null;
        if (!path) return null;
        const name = path === state.walk ? "walk" : `walk:${style}`;
        const had = walkSteps.get(name);
        if (had?.path === path && mixer.has(name)) return had;
        const raw = await loadVmd(stage, name, path);
        if (!raw) return null;
        const clip: IdleClip = { id: name, name: "走路", kind: "walk", path, music: null, night: false, loop: true };
        // a walk that walks off across the floor (most MMD walks): one steady stride of it, looped in place, at the
        // pace it travels; a walk in place (Mixamo): all of it, at the pace its feet slide back. Measured before
        // anything is kept in place
        const cycle = rootWander(raw.movableBoneTracks) > WANDER_LIMIT * body ? walkCycle(raw.movableBoneTracks) : null;
        const madeSpeed = cycle ? cycle.unitsPerSec : walkSpeed(raw);
        let animation = prepare(raw, clip);
        // her steps fitted to her legs (in heels her back foot would hang off the floor at the push-off); shorter
        // steps walk slower, so the feet still don't slide
        // (a walk made for her keys how her knees bend: it plays as made while it asks no more than her legs)
        const kneesKeyed = legs.every((l) => [...animation.boneTracks, ...animation.movableBoneTracks].some((t) => t.name === `${l.side}ひざ` && t.frameNumbers.length > 1));
        const stride = fitStride(animation.movableBoneTracks, legs, cycle, { kneesKeyed });
        if (stride) animation = withStride(animation, stride);
        const pace = walkPace((madeSpeed ?? stride?.sweep ?? 0) * (stride?.scale ?? 1) || null);
        if (mixer.has(name) && showing !== name) mixer.remove(name);
        if (!mixer.has(name)) mixer.addAnimation(name, animation, true, cycle ?? undefined);
        const step: WalkStep = { name, path, ...pace };
        walkSteps.set(name, step);
        console.info(
            `[待机] 走路：${path}（${cycle ? `往前走的动作，取第 ${cycle.from}–${cycle.to} 帧原地循环，` : ""}每秒 ${step.unitsPerSec.toFixed(1)}，速度 ${step.rate.toFixed(2)} 倍${
                stride
                    ? `；按她的腿调步子：脚最远够到腿长的 ${stride.before.toFixed(3)} → ${stride.after.toFixed(3)}，步子 ${stride.scale.toFixed(2)} 倍${stride.drop > 0 ? `，臀部低 ${stride.drop.toFixed(2)}` : ""}${Object.values(stride.legs).some((l) => l.lifted > 0.01) ? `，脚踩进地面的地方抬回地面（最多 ${Math.max(...Object.values(stride.legs).map((l) => l.lifted)).toFixed(2)}）` : ""}`
                    : ""
            }）`
        );
        return step;
    };
    const isWalk = (name: string | null): boolean => name === "walk" || !!name?.startsWith("walk:");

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
                    hour: env.hour ?? new Date(now).getHours(),
                    // the main process reports every 5 s: never count more than that on top of its last report
                    userIdleSec: env.idleSec + Math.min(ENV_STALE_SEC, Math.max(0, (t - env.at) / 1000)),
                    quiet: env.quiet,
                    busy: opts.busy() || walking,
                    seated
                })
            );
        }
        mixer.update(dt);
        moveOnStage(dt);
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
            return lookWeight(state.settings.look, { near, attention, acting: !!planner.action || walking });
        },
        headHeld(): number {
            const name = key(CHIN_THINK_CLIP);
            const w = mixer.weight(name);
            return w > 0 ? w * chinHeld(mixer.time(name)) : 0;
        },
        armsPosed(): number {
            const name = key(CHIN_THINK_CLIP);
            const w = mixer.weight(name);
            return w > 0 ? w * chinArms(mixer.time(name)) : 0;
        },
        bodyAction(a: Action): void {
            const wanted = clipForAction(a, [...planner.all]);
            const clip = wanted ? whileSeated(wanted, "reply") : null;
            if (!clip) return;
            // 跳舞 in a reply is a dance you asked for in the chat: the whole piece, with its music when that is how you set it
            const cmd = planner.request(clip, Date.now(), { asked: a === "跳舞" });
            if (cmd) void run(cmd);
        },
        interrupt(): void {
            attentionUntil = performance.now() + 4000;
            if (planner.interrupt(Date.now())) runAll([{ type: "stop" }]);
        },
        setArmPose(pose: ArmPose): void {
            armPose = pose;
            restNow = restRotations();
            mixer.updateRestPose("rest", restNow);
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
        get posed(): boolean {
            if (planner.action || walking) return true;
            for (const [name, weight] of mixer.weights()) if ((name.startsWith("act:") || isWalk(name)) && weight > 0.01) return true;
            return false;
        },
        pause(): void {
            walking = false;
            if (planner.interrupt(Date.now())) runAll([{ type: "stop" }]);
            stopMusic();
            // hidden: back on her spot at once
            offset.setAll(0);
            mesh.position.setAll(0);
        },
        async startWalk(style: WalkStyle = "default"): Promise<{ unitsPerSec: number } | null> {
            walking = true;
            // a gesture or a dance stops: she sets off from standing, and the room her arms had is given back (else
            // her window stays that wide, and she would not sit down or call up her wand, until her next motion)
            if (planner.interrupt(Date.now())) {
                stopMusic();
                show(standName());
                window.clearTimeout(giveBack);
                giveBack = window.setTimeout(() => report(null), GIVE_BACK_MS);
            }
            const step = await ensureWalk(style).catch((err: unknown) => {
                console.warn("[待机] 走路动作读不了，用程序自带的走法", err);
                return null;
            });
            if (!walking || !step) return null;
            show(step.name, { rate: step.rate });
            return { unitsPerSec: step.unitsPerSec };
        },
        stopWalk(): void {
            walking = false;
            planner.interrupt(Date.now());
            if (isWalk(showing)) show(standName());
        },
        get walking(): boolean {
            return walking;
        },
        sit(on: boolean): void {
            if (on === seated) return;
            seated = on;
            // whatever she was doing standing stops; what plays on is her rest pose (sitting) or her way of standing
            if (on && planner.interrupt(Date.now())) {
                stopMusic();
                window.clearTimeout(giveBack);
                giveBack = window.setTimeout(() => report(null), GIVE_BACK_MS);
            }
            if (!walking && (on || !planner.action)) show(standName());
        },
        get resting(): boolean {
            return seated && mixer.weight("rest") > 0.985;
        },
        conducting(): { L: number; R: number } {
            const out = { L: 0, R: 0 };
            if (Math.max(mixer.weight(key(CONDUCT)), mixer.weight(key(CONDUCT_SHORT))) <= 0) return out;
            // as the motion has her arms this frame (the conducting faded in over her rest pose): an arm it has not
            // raised stays where the way she sits has it
            for (const side of ["L", "R"] as const) {
                let away = 0;
                for (const b of armBones[side]) {
                    const rest = b && restNow.get(b.name);
                    if (!b || !rest) continue;
                    const q = b.linkedBone.rotationQuaternion;
                    away = Math.max(away, 2 * Math.acos(Math.min(1, Math.abs(q.x * rest.x + q.y * rest.y + q.z * rest.z + q.w * rest.w))));
                }
                const k = Math.min(1, away / ARM_RAISED);
                out[side] = k * k * (3 - 2 * k);
            }
            return out;
        },
        debug: {
            planner,
            mixer,
            playing: () => showing,
            music: () => audio,
            stage: () => ({ fit: staged && showing === staged.name ? staged.fit : null, offset: [offset.x, offset.y, offset.z] }),
            chin: () => chinInfo.last ?? null
        }
    };
}
