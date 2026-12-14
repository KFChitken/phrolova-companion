// Her side of walking up to you (shared/approach.ts plans it, main/approach.ts grows her window): she turns to face
// you, steps in place with her walk (开心 for the pleased visits, hands behind her back; 快走 for the cross ones, see
// shared approachWalk) while the camera closes in around her eyes (her legs walk out past the
// bottom of her window, the top of the Dock), shows you the face the visit is for, turns and walks back as the view
// widens again, then turns back the way she faced. Her window holds the whole walk. The camera is set each frame from
// the window she is really in, so she doesn't jump when it grows at the start or shrinks at the end.
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PmxObject } from "babylon-mmd/esm/Loader/Parser/pmxObject";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";

import {
    approachBody,
    type ApproachBody,
    type ApproachPlan,
    type ApproachPose,
    type ApproachRequest,
    type ApproachScene,
    type ApproachStop,
    approachWindow,
    blinkHeld,
    cameraFor,
    faceAt,
    type FaceChannel,
    faceMorphWeights,
    type FaceState,
    approachWalk,
    planApproach,
    poseAt,
    REACH_OF,
    resolveFaceMorphs,
    REST_FACE,
    handsBehind,
    headSway,
    sceneFor,
    type ScreenRect
} from "../../shared/approach";
import { type ArmPose, wrapDegrees } from "../../shared/config";
import type { WalkStyle } from "../../shared/walk";
import { armRotations } from "./armPose";
import type { FaceOverride, PoseContext } from "./behavior";
import { type BehindBack, behindBack } from "./behindBack";
import { type Arm, findArm, restPos } from "./conduct";
import { type HandRest, type HelloHand, helloHand } from "./hello";
import type { IdleDirector } from "./idle";
import type { Motion } from "./motion";
import type { Stage } from "./stage";

export interface Approacher {
    /** Walking up to you, there, or walking back (until her window is its own size again) */
    readonly active: boolean;
    /** Her turns belong to the visit: not the way she faces, so not saved */
    readonly turning: boolean;
    /** Where the visit is (tests): turning to you, walking up, there, turning away, walking back, home; null: none */
    readonly phase: string | null;
    /** Her head, eyes, upper body and the hand that says hello (the behavior's pose layer) */
    poseLayer(ctx: PoseContext): void;
    /** The visit's face on top of hers (the behavior's face layer) */
    face(): FaceOverride | null;
    /** You clicked her: she stays a little longer */
    poked(): void;
    /** The mouse over her window (window coordinates; outside it too) */
    noteCursor(p: { x: number; y: number }): void;
}

export interface ApproachOptions {
    motion: Motion;
    idle: IdleDirector | null;
    armPose: () => ArmPose;
    /** The input bar is open (opening it starts a chat she stays near for) */
    inputOpen: () => boolean;
    /**
     * You are saying something to her right now: words in the input bar, or the bar listening to your voice. The bar
     * itself stays open after you send until you press Esc or click elsewhere, so it being open is not enough
     */
    typing: () => boolean;
    /** She is answering (or saying something of her own) */
    talking: () => boolean;
    /**
     * She sits on a window's edge (renderer/ledge.ts) and does the visit from there: her face, her head, leaning
     * toward you, the wave. Her hands stay where they rest (on the edge, on her knee), not behind her back
     */
    seated?: () => boolean;
}

type Phase = "turn" | "in" | "there" | "back" | "out" | "home";

interface Visit {
    id: number;
    req: ApproachRequest;
    scene: ApproachScene;
    body: ApproachBody;
    plan: ApproachPlan;
    /** Screen px per scene unit as she was drawn when it began */
    ppu: number;
    /** The window before (and after) the visit, and the one that holds the walk (null: it doesn't change) */
    small: ScreenRect;
    big: ScreenRect | null;
    phase: Phase;
    /** performance.now() when the phase began */
    since: number;
    /** Seconds after arriving when she turns to go (the scene's, moved by a poke, a chat or your typing) */
    leaveAt: number;
    /** She arrived at (performance.now()) */
    arrived: number;
    /** The way she faced before (degrees) */
    faced: number;
    /** You opened the input bar during the visit: a chat she stays near for */
    chatting: boolean;
    /** Last time you were talking with her (performance.now()) */
    talkAt: number;
    /** The input bar was open on the last frame (opening it is what starts a chat) */
    barOpen: boolean;
    /** Sent back (the mouse busy on her, or the main process asked): nothing holds her any longer */
    hurried: boolean;
    /** Her body's turn (radians) when she began turning back: the head lags behind it */
    backFrom: number;
    walkStarted: boolean;
    /** performance.now() when the visit began */
    begun: number;
}

/** Turning to face you or away takes about this long at most before she walks (ms) */
const TURN_MS = 900;
/** After a chat while she is near, she waits this long before walking back (s) */
const TALK_STAY_SEC = 15;
/**
 * However the chat goes on (or the pokes), she walks back this long after she arrived at most (s): Breeze, talking with
 * her as she stood there staring, saw her never walk back (2026-12-14)
 */
const STAY_MAX_SEC = 60;
/** A poke while she is near keeps her this much longer (s) */
const POKE_STAY_SEC = 3;
/** The window takes this long at most to come back to her own size before the camera hands back (ms) */
const HOME_MS = 1500;
/** Back home, the visit's face fades out over this long (ms) */
const FACE_OFF_MS = 600;
/** The mouse working on her or behind her: this much travel (px) within this long (ms) sends her back */
const BUSY_TRAVEL_PX = 220;
const BUSY_SPAN_MS = 1400;
/** How far her eyes turn back toward you when her head turns away (radians) */
const EYE_TURN_MAX = 0.3;
const EYE_PITCH_MAX = 0.2;
/** The hello's wave: the hand rocks this far each way around the palm, this many times a second */
const WAVE_DEG = 12;
const WAVE_HZ = 1.8;
/** Her hands go behind her back over this long as she sets off (ms); back home they come down with her face */
const BEHIND_IN_MS = 700;
/**
 * With her hands behind her back her shoulders stay still and her upper body sways this much less than the walk's own
 * (Breeze: walking up hands behind, the shoulders swung too much)
 */
const BEHIND_UPPER_STILL = 0.6;
/** The head's sway eases in and out over this long at each end of the walk (s) */
const SWAY_EASE_SEC = 0.5;
/** Her fingers moving: from nearly straight to a little bent (the arm pose's finger amounts) */
const FINGERS_OPEN = 2;
const FINGERS_BENT = 10;
const DEG = Math.PI / 180;
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
const smooth = (u: number): number => {
    const k = clamp(u, 0, 1);
    return k * k * (3 - 2 * k);
};

export function attachApproach(stage: Stage, opts: ApproachOptions): Approacher {
    const api = window.companion;
    const model = stage.model;
    const bones = model?.runtimeBones ?? [];
    const bone = (...names: string[]): IMmdRuntimeBone | null => {
        for (const n of names) {
            const b = bones.find((x) => x.name === n);
            if (b) return b;
        }
        return null;
    };
    const head = bone("頭", "头", "head", "Head");
    const neck = bone("首", "颈", "neck", "Neck");
    const upper = bone("上半身", "upper body");
    const upper2 = bone("上半身2", "上半身２");
    const eyes = bone("両目", "双眼", "eyes");
    const eyeL = bone("左目");
    const eyeR = bone("右目");
    const restY = (b: IMmdRuntimeBone | null): number | null => (b ? restPos(b).y : null);
    const rightArm: Arm | null = findArm(bones, "右");
    const leftArm: Arm | null = findArm(bones, "左");
    const upperArmTwist = bone("右腕捩");
    const shoulders = [bone("右肩"), bone("左肩")];
    const morphs = resolveFaceMorphs(stage.morphNames);
    const morphType = (name: string): number => stage.model?.morph.morphs.find((m) => m.name === name)?.type ?? -1;
    // A blush that fades in is used as 照れ, the name her expressions and her walk use: on a model the blush adapter
    // has been over (and on her 「_表情修正」 models) 照れ and FaceRed fade in one blush, and faces on top of each other
    // take the larger weight of a morph, so with two names a visit's blush would add to her own face's
    if (morphType("照れ") === PmxObject.Morph.Type.MaterialMorph) morphs.set("blush", "照れ");
    // her blush slid into place by a vertex morph (switched on), or faded in by a material one (as it is)
    const blushName = morphs.get("blush");
    const blushSlides = !!blushName && morphType(blushName) === PmxObject.Morph.Type.VertexMorph;

    let visit: Visit | null = null;
    /** The face to let go of on the frame after a visit ends */
    let releaseFace = false;
    // her turn as an angle from facing you (the motion keeps counting past a whole turn)
    const degreesNow = (): number => wrapDegrees((-opts.motion.yaw * 180) / Math.PI);

    // ---- her body, measured from the bones at rest ----
    function bodyNow(): ApproachBody | null {
        const h = restY(head);
        if (h === null || !(h > 0)) return null;
        const l = restY(eyeL);
        const r = restY(eyeR);
        const eye = l !== null && r !== null ? (l + r) / 2 : (l ?? r);
        return approachBody({ head: h, eye, chest: restY(upper2) });
    }

    // ---- where she is drawn ----
    function rectNow(v: Visit): ScreenRect {
        // the main process moves the window once each way; until this page sees the new size it is still the old one
        if (v.big && window.innerWidth === v.big.width && window.innerHeight === v.big.height && v.phase !== "home") return v.big;
        if (v.big && v.phase === "home" && !(window.innerWidth === v.small.width && window.innerHeight === v.small.height)) return v.big;
        return v.small;
    }
    function poseNow(v: Visit, now: number): ApproachPose {
        const t = (now - v.since) / 1000;
        if (v.phase === "in") return poseAt(v.plan, t);
        if (v.phase === "there" || v.phase === "back") return poseAt(v.plan, v.plan.inSec);
        if (v.phase === "out") return poseAt(v.plan, t, true);
        return poseAt(v.plan, 0);
    }

    stage.scene.onBeforeRenderObservable.add(() => {
        const v = visit;
        if (!v) return;
        const now = performance.now();
        step(v, now);
        if (visit !== v) return;
        const cam = cameraFor({ win: rectNow(v), pose: poseNow(v, now), pxPerUnit: v.ppu, fov: stage.camera.fov, eye: { x: 0, y: v.body.eye } });
        const f = opts.motion.follow();
        stage.camera.position.set(f.x + cam.x, f.y + cam.y, f.z - cam.dist);
        stage.camera.setTarget(new Vector3(f.x + cam.x, f.y + cam.y, f.z));
    });

    // ---- the visit, phase by phase ----
    function go(v: Visit, phase: Phase, now = performance.now()): void {
        v.phase = phase;
        v.since = now;
    }

    function startWalking(v: Visit, style: WalkStyle, then: Phase): void {
        v.walkStarted = true;
        const idle = opts.idle;
        void (idle ? idle.startWalk(style) : Promise.resolve(null))
            .catch(() => null)
            .then((stepInfo) => {
                if (visit !== v) return;
                if (!stepInfo) console.warn("[走近] 没有走路动作，她只是滑过来");
                if (stepInfo && then === "in") {
                    // her walk's own pace sets how long the walk takes (the drawing is the same)
                    v.plan = planApproach({ body: v.body, at: startOf(v), reach: REACH_OF[v.req.kind], pace: stepInfo.unitsPerSec, cross: v.scene.leave === "fast", stay: v.req.stay });
                }
                go(v, then);
            });
    }

    function step(v: Visit, now: number): void {
        const t = (now - v.since) / 1000;
        // a chat you start holds her near, and only while it goes on: you open the input bar (she waits a while for
        // your words), words in it, her answer. The bar stays open after you send, so an open bar with nothing in it
        // doesn't keep her: she used to wait for as long as it was open, which could be for good
        if (!v.hurried) {
            const bar = opts.inputOpen();
            if ((bar && !v.barOpen) || opts.typing()) {
                v.chatting = true;
                v.talkAt = now;
            } else if (v.chatting && opts.talking()) v.talkAt = now;
            v.barOpen = bar;
        }
        switch (v.phase) {
            case "turn": {
                if (v.walkStarted) return;
                if (Math.abs(degreesNow()) > 3 && now - v.since < TURN_MS) return;
                if (v.req.stay || v.plan.scale <= 1) {
                    v.arrived = now;
                    go(v, "there", now);
                } else startWalking(v, approachWalk(v.req.kind), "in");
                return;
            }
            case "in": {
                if (t < v.plan.inSec) return;
                opts.idle?.stopWalk();
                v.arrived = now;
                go(v, "there", now);
                return;
            }
            case "there": {
                const tt = (now - v.arrived) / 1000;
                // (not a line of her own she happens to be saying: only a chat you started)
                const talkHold = v.talkAt > 0 && !v.hurried ? (v.talkAt - v.arrived) / 1000 + TALK_STAY_SEC : 0;
                if (tt < Math.min(STAY_MAX_SEC, Math.max(v.leaveAt, talkHold))) return;
                v.backFrom = opts.motion.yaw;
                v.walkStarted = false;
                if (v.req.stay || v.plan.scale <= 1) {
                    opts.motion.rotateTo(v.faced);
                    finish(v, now);
                    return;
                }
                opts.motion.rotateTo(180);
                go(v, "back", now);
                return;
            }
            case "back": {
                if (v.walkStarted) return;
                if (Math.abs(Math.abs(degreesNow()) - 180) > 25 && now - v.since < TURN_MS) return;
                startWalking(v, approachWalk(v.req.kind), "out");
                return;
            }
            case "out": {
                if (t < v.plan.outSec) return;
                opts.idle?.stopWalk();
                opts.motion.rotateTo(v.faced);
                finish(v, now);
                return;
            }
            case "home": {
                const back = !v.big || (window.innerWidth === v.small.width && window.innerHeight === v.small.height);
                if ((back && now - v.since > FACE_OFF_MS) || now - v.since > HOME_MS) end(v);
                return;
            }
        }
    }

    /** Back where she was: her window shrinks back, the camera hands back once it has */
    function finish(v: Visit, now: number): void {
        go(v, "home", now);
        api.approach.done(v.id);
    }

    function end(v: Visit): void {
        if (visit !== v) return;
        visit = null;
        releaseFace = true;
        turningUntil = performance.now() + 1200;
    }

    /** Where she stands now, as the planner wants it */
    function startOf(v: Visit): { work: ScreenRect; ground: number; x: number; pxPerUnit: number } {
        const view = stage.view!;
        return {
            work: v.req.work,
            ground: v.small.y + v.small.height / 2 + (view.centerY - 0) * v.ppu,
            x: v.small.x + v.small.width / 2 - view.position.x * v.ppu,
            pxPerUnit: v.ppu
        };
    }

    let turningUntil = 0;

    api.approach.onStart((req) => {
        const body = bodyNow();
        const view = stage.view;
        if (visit || !body || !view || !model) {
            api.approach.window(req.id, null);
            api.approach.done(req.id);
            return;
        }
        const scene = sceneFor(req.kind, req.tone);
        const ppu = window.innerHeight / view.height;
        const v: Visit = {
            id: req.id,
            req,
            scene,
            body,
            plan: null as unknown as ApproachPlan,
            ppu,
            small: { ...req.bounds },
            big: null,
            phase: "turn",
            since: performance.now(),
            leaveAt: scene.leaveAt,
            arrived: 0,
            faced: degreesNow(),
            chatting: false,
            talkAt: 0,
            barOpen: opts.inputOpen(),
            hurried: false,
            backFrom: 0,
            walkStarted: false,
            begun: performance.now()
        };
        const at = startOf(v);
        // a first guess at her pace: only how long it takes changes once her walk tells its own
        v.plan = planApproach({ body, at, reach: REACH_OF[req.kind], pace: 6, cross: scene.leave === "fast", stay: req.stay });
        v.big = req.stay || v.plan.scale <= 1 ? null : approachWindow(v.plan, body, at);
        visit = v;
        releaseFace = false;
        opts.idle?.interrupt();
        api.approach.window(req.id, v.big);
        opts.motion.rotateTo(0);
        console.info(
            `[走近] ${scene.kind}：${req.stay ? "站在窗口上，原地转过来" : `放大到 ${v.plan.scale.toFixed(2)} 倍（胸口以上是 ${v.plan.close.toFixed(2)} 倍），窗口 ${v.big ? `${v.big.width}×${v.big.height}` : "不变"}`}`
        );
    });

    api.approach.onStop((why: ApproachStop) => {
        const v = visit;
        if (!v) return;
        const now = performance.now();
        if (why === "abort") {
            if (v.phase === "in" || v.phase === "out") opts.idle?.stopWalk();
            opts.motion.rotateTo(v.faced);
            if (v.phase !== "home") finish(v, now);
            end(v);
            return;
        }
        // go back now: at once if she is there, as soon as she arrives if still walking up
        hurry(v, now);
    });

    function hurry(v: Visit, now: number): void {
        if (v.phase === "there") v.leaveAt = Math.min(v.leaveAt, (now - v.arrived) / 1000);
        else if (v.phase === "turn" || v.phase === "in") v.leaveAt = 0.3;
        v.talkAt = 0;
        v.chatting = false;
        v.hurried = true;
    }

    // ---- the mouse working on her or behind her ----
    let trail: { t: number; x: number; y: number }[] = [];

    // ---- the greeting hand ----
    /** The hello's arm, forearm turn and wrist: worked out once from her skeleton (hello.ts) */
    let hello: HelloHand | null = null;
    function helloPose(arm: Arm): HelloHand {
        if (hello) return hello;
        hello = helloHand(arm, handRest(arm, "右"));
        return hello;
    }
    /** Where a hand's fingers start, at rest (standard names count the joints with full-width digits: 右人指１) */
    function handRest(arm: Arm, side: "左" | "右"): HandRest | null {
        const index = bone(side + "人指１", side + "人指1");
        const little = bone(side + "小指１", side + "小指1");
        const middle = bone(side + "中指１", side + "中指1");
        if (!arm.wrist || !index || !little) return null;
        return { wrist: restPos(arm.wrist), index: restPos(index), little: restPos(little), middle: middle ? restPos(middle) : null };
    }

    // ---- her hands behind her back, walking up and back (the gentle visits) ----
    let behind: { arm: Arm; upperTwist: IMmdRuntimeBone | null; pose: BehindBack }[] | null = null;
    function behindPoses(): { arm: Arm; upperTwist: IMmdRuntimeBone | null; pose: BehindBack }[] {
        if (behind) return behind;
        behind = [];
        for (const [arm, side] of [[rightArm, "右"], [leftArm, "左"]] as const) {
            if (arm) behind.push({ arm, upperTwist: bone(side + "腕捩"), pose: behindBack(arm, handRest(arm, side)) });
        }
        return behind;
    }
    /** The head's sway: only while she walks there or back with her hands behind her, eased in and out over the walk */
    function swayWeight(v: Visit, now: number): number {
        if (!handsBehind(v.req.kind) || (v.phase !== "in" && v.phase !== "out")) return 0;
        const t = (now - v.since) / 1000;
        const len = v.phase === "in" ? v.plan.inSec : v.plan.outSec;
        return smooth(Math.min(1, t / SWAY_EASE_SEC)) * smooth(Math.min(1, Math.max(0, len - t) / SWAY_EASE_SEC));
    }
    function behindWeight(v: Visit, now: number): number {
        if (!handsBehind(v.req.kind) || opts.seated?.()) return 0;
        if (v.phase === "home") return 1 - smooth((now - v.since) / FACE_OFF_MS);
        return smooth((now - v.begun) / BEHIND_IN_MS);
    }
    let fingersOpen: Map<string, Quaternion> | null = null;
    let fingersCurled: Map<string, Quaternion> | null = null;
    let fingersFor = "";
    function fingers(): { open: Map<string, Quaternion>; curled: Map<string, Quaternion> } {
        const pose = opts.armPose();
        const key = JSON.stringify(pose);
        if (!fingersOpen || !fingersCurled || fingersFor !== key) {
            const pick = (fingersAmount: number): Map<string, Quaternion> =>
                new Map(armRotations(stage, { ...pose, fingers: fingersAmount }).filter((r) => /^右(人指|中指|薬指|小指)/.test(r.name)).map((r) => [r.name, r.rotation]));
            fingersOpen = pick(FINGERS_OPEN);
            fingersCurled = pick(FINGERS_BENT);
            fingersFor = key;
        }
        return { open: fingersOpen, curled: fingersCurled };
    }

    /** The visit's face and head at this moment */
    function faceNow(v: Visit, now: number): FaceState {
        if (v.phase === "turn" || v.phase === "in") return faceAt(v.scene, -1);
        if (v.phase === "there") return faceAt(v.scene, Math.min((now - v.arrived) / 1000, v.scene.leaveAt));
        const after = v.phase === "back" ? (now - v.since) / 1000 : 10;
        const f = faceAt(v.scene, v.scene.leaveAt + after);
        if (v.phase !== "home") return f;
        // home: let go of it gently
        const k = smooth((now - v.since) / FACE_OFF_MS);
        for (const ch of Object.keys(REST_FACE) as FaceChannel[]) f[ch] += (REST_FACE[ch] - f[ch]) * k;
        return f;
    }

    return {
        get active(): boolean {
            return visit !== null;
        },
        get turning(): boolean {
            return visit !== null || performance.now() < turningUntil;
        },
        get phase(): string | null {
            return visit?.phase ?? null;
        },
        poseLayer(ctx: PoseContext): void {
            const v = visit;
            if (!v) return;
            const now = performance.now();
            const f = faceNow(v, now);
            // head lag: turning away, her body goes first and her head follows a moment later
            let lag = 0;
            if (v.phase === "back" && v.scene.headLag > 0) {
                const k = 1 - smooth((now - v.since) / 1000 / v.scene.headLag);
                lag = clamp(-(opts.motion.yaw - v.backFrom), -1.0, 1.0) * k;
            }
            // walking there or back with her hands behind her, a very small sway of the head
            const sway = headSway((now - v.since) / 1000, swayWeight(v, now));
            const yaw = -(f.turn + sway.turn) * DEG + lag;
            const pitch = -f.nod * DEG;
            const roll = -(f.tilt + sway.tilt) * DEG;
            if (yaw || pitch || roll) {
                ctx.rotate(neck, Quaternion.RotationYawPitchRoll(yaw * 0.4, pitch * 0.4, roll * 0.4));
                ctx.rotate(head, Quaternion.RotationYawPitchRoll(yaw * 0.6, pitch * 0.6, roll * 0.6));
            }
            // her hands behind her back: shoulders still and the upper body calmer than the walk has it (before the
            // lean toward you, which goes on top)
            const bw = behindWeight(v, now);
            if (bw > 0.001) {
                for (const s of shoulders) ctx.set(s, Quaternion.Identity(), bw);
                ctx.set(upper, Quaternion.Identity(), bw * BEHIND_UPPER_STILL);
                ctx.set(upper2, Quaternion.Identity(), bw * BEHIND_UPPER_STILL);
            }
            if (f.lean) {
                ctx.rotate(upper, Quaternion.RotationYawPitchRoll(0, -f.lean * DEG * 0.4, 0));
                ctx.rotate(upper2, Quaternion.RotationYawPitchRoll(0, -f.lean * DEG * 0.6, 0));
            }
            // her eyes stay on you as her head turns (as far as eyes go)
            if (f.gaze > 0 && (yaw || pitch)) {
                ctx.rotate(eyes, Quaternion.RotationYawPitchRoll(clamp(-yaw, -EYE_TURN_MAX, EYE_TURN_MAX) * f.gaze, clamp(-pitch, -EYE_PITCH_MAX, EYE_PITCH_MAX) * f.gaze, 0));
            }
            // her hands behind her back (the hello's hand comes out from there)
            if (bw > 0.001) {
                for (const b of behindPoses()) {
                    ctx.set(b.arm.arm, b.pose.arm, bw);
                    ctx.set(b.upperTwist, Quaternion.Identity(), bw);
                    ctx.set(b.arm.elbow, b.pose.elbow, bw);
                    if (b.arm.twist) {
                        ctx.set(b.arm.twist, b.pose.twist, bw);
                        ctx.set(b.arm.wrist, b.pose.wrist, bw);
                    } else ctx.set(b.arm.wrist, b.pose.twist.multiply(b.pose.wrist), bw);
                }
            }
            // hello: the right hand up beside her face, palm to you, rocking a little, the fingers moving
            if (f.hand > 0.001 && rightArm) {
                const pose = helloPose(rightArm);
                const w = smooth(f.hand);
                const t = (now - v.arrived) / 1000;
                ctx.set(rightArm.arm, pose.arm, w);
                // the IK counts on the upper arm not being turned along its length (a standing motion may turn it)
                ctx.set(upperArmTwist, Quaternion.Identity(), w);
                ctx.set(rightArm.elbow, pose.elbow, w);
                // the palm to you: the forearm turns (its twist bone, else the wrist), the wrist bends back a little
                // and the hand rocks around the palm
                const rock = pose.palm ? Quaternion.RotationAxis(pose.palm, f.wave * WAVE_DEG * DEG * Math.sin(t * Math.PI * 2 * WAVE_HZ)) : Quaternion.Identity();
                const hand = pose.wrist.multiply(rock);
                if (rightArm.twist) {
                    ctx.set(rightArm.twist, pose.twist, w);
                    ctx.set(rightArm.wrist, hand, w);
                } else ctx.set(rightArm.wrist, pose.twist.multiply(hand), w);
                const { open, curled } = fingers();
                const curl = f.wave * (0.5 - 0.5 * Math.cos(t * Math.PI * 2 * WAVE_HZ));
                for (const [name, q] of open) {
                    const b = bone(name);
                    const c = curled.get(name) ?? q;
                    ctx.set(b, Quaternion.Slerp(q, c, curl), w);
                }
            }
        },
        face(): FaceOverride | null {
            const v = visit;
            if (!v) {
                if (!releaseFace) return null;
                releaseFace = false;
                return { weights: faceMorphWeights(REST_FACE, morphs, blushSlides), holdBlink: false };
            }
            const now = performance.now();
            const f = faceNow(v, now);
            // …and while her eyes are narrowed in a smile (a blink on top of 笑い would push the lid through)
            const held = (v.phase === "there" && blinkHeld(v.scene, (now - v.arrived) / 1000)) || f.squint > 0.05;
            return { weights: faceMorphWeights(f, morphs as ReadonlyMap<FaceChannel, string>, blushSlides), holdBlink: held };
        },
        poked(): void {
            const v = visit;
            if (!v || v.phase !== "there") return;
            const tt = (performance.now() - v.arrived) / 1000;
            v.leaveAt = Math.max(v.leaveAt, tt + POKE_STAY_SEC);
        },
        noteCursor(p): void {
            const v = visit;
            if (!v || v.req.asked || (v.phase !== "there" && v.phase !== "in")) {
                trail = [];
                return;
            }
            const now = performance.now();
            const inside = p.x >= 0 && p.y >= 0 && p.x < window.innerWidth && p.y < window.innerHeight;
            if (!inside) {
                trail = [];
                return;
            }
            const last = trail[trail.length - 1];
            if (last && last.x === p.x && last.y === p.y) return;
            trail.push({ t: now, x: p.x, y: p.y });
            while (trail.length > 2 && now - trail[0]!.t > BUSY_SPAN_MS) trail.shift();
            let travel = 0;
            for (let i = 1; i < trail.length; i++) travel += Math.hypot(trail[i]!.x - trail[i - 1]!.x, trail[i]!.y - trail[i - 1]!.y);
            // moving about for a while, not just reaching for her: you are working there
            if (travel > BUSY_TRAVEL_PX && now - trail[0]!.t > BUSY_SPAN_MS * 0.8) {
                trail = [];
                console.info("[走近] 鼠标在她身上或身后忙，她走回去");
                hurry(v, now);
            }
        }
    };
}
