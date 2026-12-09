// A study: her home as a finely rendered room (pictures made in Blender) with her drawn live at her desk, doing
// her own things — writing, reading, tea, looking out of the window — and studying with you: focus time with a
// timer, quiet while you work, a break after it. Talking, her voice and listening work as in the walk-around home.
// The same page is the corner window (mini): while you study on another desktop, just her at her desk, quietly.
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";

import type { CompanionApi } from "../../../preload/index";
import { armPoseFor, chestFor, partChoiceFor } from "../../../shared/config";
import type { Action, Emotion } from "../../../shared/chat";
import type { LifeStatus } from "../../../shared/life";
import { actionAllowed, METERS_TO_MMD, type HomeSettings, type StudySoundLevels } from "../../../shared/home";
import {
    activityInfo,
    activitySeconds,
    anchorOf,
    anchorPose,
    clockText,
    type ClockEvent,
    cornerCrop,
    type DeskActivity,
    IDLE_CLOCK,
    isBedActivity,
    pickActivity,
    type RoomActivity,
    type Spot,
    spotOf,
    stepClock,
    type StudyClock,
    studyPlaceText,
    type StudyPrefs,
    type StudyView,
    toHerSpace,
    type V3,
    variantFor,
    viewFor,
    herLevel
} from "../../../shared/study";
import { revealedLength, type VoiceStatus } from "../../../shared/voice";
import { attachBehavior } from "../behavior";
import { setupChatUi } from "../chatUi";
import { attachParts } from "../modelParts";
import { applySnowbreakStyle } from "../renderStyle";
import { createStage, loadModel, toLocalUrl } from "../stage";
import { attachChatVoice } from "../voice/chatVoice";
import { setupEars } from "../voice/ears";
import { attachMouth } from "../voice/mouth";
import { VoicePlayer } from "../voice/player";
import { loadObject } from "../home/room";
import { createBedPoser } from "./bed";
import { createDeskPoser, type DeskPlaces, type DeskPoser, QUIET } from "./desk";
import { attachProps, findProps, makePen, prepareProp, type Prop } from "./props";
import { createBackdrop, herCapsules, MAX_CAPSULES, placeCamera, setupFilm, setupHerLights, setupProxies } from "./room";
import { isMirror, setupMirrors } from "./mirror";
import { createSoundscape } from "./sounds";

declare global {
    interface Window {
        companion: CompanionApi;
    }
}

const api = window.companion;
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const ICON_PAUSE = `<svg viewBox="0 0 16 16"><rect x="3.5" y="2.5" width="3" height="11" rx="1"/><rect x="9.5" y="2.5" width="3" height="11" rx="1"/></svg>`;
const ICON_PLAY = `<svg viewBox="0 0 16 16"><path d="M4.5 2.6v10.8c0 .6.6.9 1.1.6l8.2-5.4c.4-.3.4-.9 0-1.2L5.6 2c-.5-.3-1.1 0-1.1.6z"/></svg>`;
const ICON_RESTART = `<svg viewBox="0 0 16 16"><path d="M8 2.5a5.5 5.5 0 1 1-5.2 7.3.9.9 0 0 1 1.7-.6A3.7 3.7 0 1 0 8 4.3H6.9l1.4 1.4a.9.9 0 0 1-1.3 1.3L4 4l3-3a.9.9 0 0 1 1.3 1.3l-.2.2H8z"/></svg>`;
const ICON_TALK = `<svg viewBox="0 0 16 16"><path d="M8 2C4.4 2 1.5 4.3 1.5 7.2c0 1.6.9 3 2.3 4l-.6 2.3c-.1.4.3.7.7.5L6.7 12c.4.1.9.1 1.3.1 3.6 0 6.5-2.3 6.5-5.2S11.6 2 8 2z"/></svg>`;
const canvas = $<HTMLCanvasElement>("stage");
const bubble = $("bubble");
const loading = $("loading");
const fade = $("fade");
const U = METERS_TO_MMD;

const ARRIVE_LINES = ["……你来了。坐吧。", "欢迎回来。今晚也一起吧。", "灯给你留着呢。"];
const POKE_LINES = ["……嗯？", "我在写东西呢。", "别闹，墨水要洒了。", "怎么了？"];
const POKE_FOCUS = ["嘘……专心。", "……先做完这一段。", "我在这儿，你继续。"];
const FOCUS_START = ["嗯，开始吧。我也写我的。", "好，我陪着你。", "那就安静一会儿。"];
const FOCUS_END = ["时间到了。休息一下吧。", "辛苦了。起来走走，喝口水。", "……到点了。歇一会儿。"];
const FOCUS_STOP = ["不学了？也好。", "嗯，先到这里。"];
const BREAK_END = ["休息够了吗？……那继续吧。", "该回来了。"];
const LEAVE_LINES = ["去吧。我在这儿。", "灯不关了，等你回来。"];
// in bed: waiting up for you, poked, woken
const BED_ARRIVE = ["……你来了。今天也辛苦了。", "嗯……还没睡，在等你。", "灯留着呢。过来吧。"];
const BED_POKE = ["……嗯？", "别闹……要睡了。", "怎么了？"];
const WOKEN = ["……唔……你来了啊。", "嗯……？我睡着了吗……", "……几点了？"];
const pick = (lines: string[]): string => lines[Math.floor(Math.random() * lines.length)]!;

let toastTimer: number | undefined;
function toast(text: string, ms = 2200): void {
    const el = $("toast");
    el.textContent = text;
    el.classList.add("show");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => el.classList.remove("show"), ms);
}

function message(html: string): void {
    const el = $("message");
    el.innerHTML = html;
    el.style.display = "block";
    loading.classList.add("done");
}

async function boot(): Promise<void> {
    const state = await api.home.getStudy();
    if (!state) return message("这不是书房。");
    const { config, room } = state;
    $("loading-sub").textContent = room.name;
    if (!state.scene) return message(`书房打不开：<br />${state.error ?? "不知道为什么"}`);
    const scene = state.scene;
    for (const w of state.warnings) console.warn("[书房]", w);
    /** The corner window: her at her desk while you study elsewhere (no talking, no buttons but its own) */
    const mini = state.mini;
    document.body.classList.toggle("mini", mini);
    document.documentElement.classList.toggle("mini", mini);
    let prefs: StudyPrefs = state.prefs;
    let home: HomeSettings = config.home;
    const savePrefs = (patch: Partial<StudyPrefs>): void => {
        prefs = { ...prefs, ...patch };
        api.home.saveStudyPrefs(prefs);
    };

    // ---------- the stage ----------
    const resolution = (h: HomeSettings): number => (h.quality === "high" ? Math.min(window.devicePixelRatio, 2) : Math.min(window.devicePixelRatio, 1.5));
    const stage = await createStage(canvas, { physics: config.physics, opaque: true, resolution: resolution(home), manualLoop: true });
    const camera = stage.camera;
    const engine = stage.engine;

    // ---------- the room: picture, camera, stand-ins ----------
    // a bedroom late at night: she is in bed already (awake, waiting up for you), else at her desk
    const hour0 = new Date().getHours();
    const startInBed = scene.kind === "bedroom" && !mini && !!anchorOf(scene, "bed") && (hour0 >= 22 || hour0 < 6);
    /** A point of her at a spot, for choosing the view: her chest at her desk, her head on the pillow */
    const spotPoint = (at: Spot): V3 => {
        const a = at === "bed" ? (anchorOf(scene, "pillow") ?? anchorOf(scene, "bed")) : null;
        if (a) return anchorPose(a).pos;
        const seatAt = anchorPose(anchorOf(scene, "seat")!).pos;
        return [seatAt[0], seatAt[1] + 0.4 * U, seatAt[2]];
    };
    const preferred = scene.views.find((v) => v.id === prefs.view) ?? scene.views[0]!;
    // a bedroom's views each show one part of it: the one that shows where she is
    let view: StudyView = scene.kind === "bedroom" ? (viewFor(scene.views, spotPoint(startInBed ? "bed" : "desk"), preferred) ?? preferred) : preferred;
    let variant = variantFor(scene.variants, hour0);
    const plateFor = (v: StudyView): string | null => (v.plates.find((p) => p.variant === variant?.id) ?? v.plates[0])?.file ?? null;
    const backdrop = createBackdrop(stage.scene, state.dir);
    // the stand-ins read the room's share map at the picture's place, so they follow its fit too (once they exist)
    let fitTo: ((scale: [number, number], offset: [number, number]) => void) | null = null;
    let lastFit: { scale: [number, number]; offset: [number, number] } = { scale: [1, 1], offset: [0, 0] };
    // the corner window shows the part of the picture round her: from the floor under her seat to above her head
    const seatPos = anchorPose(anchorOf(scene, "seat")!).pos;
    const cropFor = (v: StudyView): { center: [number, number]; height: number } | null => (mini ? cornerCrop(v, seatPos, scene.floor * U) : null);
    const fitView = (): void => {
        const fit = placeCamera(camera, view, backdrop.size[0], backdrop.size[1], canvas.clientWidth || 1600, canvas.clientHeight || 900, cropFor(view));
        backdrop.fit(fit.scale, fit.offset);
        lastFit = fit;
        fitTo?.(fit.scale, fit.offset);
    };
    const first = plateFor(view);
    if (!first) return message("这个书房还没有渲染好的画面（plates）。<br />在 Blender 里运行 study_export.py 渲染。");
    try {
        await backdrop.show(first, 0);
    } catch (err) {
        console.error(err);
        return message(`书房的画面读不了：<br />${first}<br />${String(err)}`);
    }
    fitView();
    window.addEventListener("resize", () => window.setTimeout(fitView, 0));

    const join = (file: string): string => state.dir.replace(/[\\/]+$/, "") + "/" + file;
    let proxyMeshes: AbstractMesh[] = [];
    if (scene.proxies) {
        try {
            proxyMeshes = (await loadObject(stage.scene, join(scene.proxies), "study-proxies")).meshes;
        } catch (err) {
            console.warn("[书房] 替身读不了：", err);
        }
    }
    // a mirror's glass is not a stand-in: her reflection is drawn in it (once she is there)
    const mirrorMeshes = proxyMeshes.filter(isMirror);
    const proxies = setupProxies(stage.scene, proxyMeshes.filter((m) => !isMirror(m)), prefs.shadow);
    fitTo = (scale, offset) => proxies.setFit(scale, offset);
    fitTo(lastFit.scale, lastFit.offset);

    let propList: Prop[] = [];
    if (scene.props) {
        try {
            const obj = await loadObject(stage.scene, join(scene.props), "study-props");
            const found = findProps(obj.root);
            for (const [name, meshes] of found) propList.push(prepareProp(name, meshes));
            for (const m of obj.meshes) m.renderingGroupId = 1;
        } catch (err) {
            console.warn("[书房] 道具读不了：", err);
        }
    }

    // ---------- her ----------
    if (!config.currentModel) return message("衣柜里还没有她的模型。<br />先在桌宠右键菜单里「添加模型」。");
    try {
        // her forearms rest on the desk and her hand holds her chin: keeping her arms out of her body would push them off
        await loadModel(stage, config.currentModel, config.physics, chestFor(config, config.currentModel), false);
    } catch (err) {
        console.error(err);
        return message(`她的模型读不了：<br />${String(err)}`);
    }
    attachParts(stage, partChoiceFor(config, config.currentModel));
    if (config.renderStyle === "snowbreak") {
        try {
            applySnowbreakStyle(stage);
        } catch (err) {
            console.error("尘白禁区游戏风出错", err);
        }
    }
    // loading her framed the camera on her (for the pet): back to the room's camera
    fitView();
    const mesh = stage.mesh!;
    const body = new TransformNode("her-body", stage.scene);
    // lying in bed turns her round her hips: body (where, which way) → lie (the turn, at hip height) → offset → her
    const lieNode = new TransformNode("her-lie", stage.scene);
    const offset = new TransformNode("her-offset", stage.scene);
    lieNode.parent = body;
    offset.parent = lieNode;
    mesh.parent = offset;
    const herMeshes = [mesh, ...mesh.getChildMeshes()];
    for (const m of herMeshes) {
        m.renderingGroupId = 1;
        m.receiveShadows = true;
        // the room's lamps, not the material's own glow, decide how bright she is
        const mat = m.material as unknown as { ambientColor?: Color3 } | null;
        if (mat?.ambientColor) mat.ambientColor = mat.ambientColor.scale(0.45);
    }

    const mirrors = setupMirrors(stage.scene, mirrorMeshes, () => herMeshes, camera);

    // where she sits, and where things are from her seat
    const seatAnchor = anchorOf(scene, "seat")!;
    const seat = anchorPose(seatAnchor);
    const floorY = scene.floor * U;
    const seatOrigin: V3 = [seat.pos[0], floorY, seat.pos[2]];
    const fromSeat = (p: V3): Vector3 => new Vector3(...toHerSpace(seatOrigin, seat.yaw, p));
    const deskAnchor = anchorOf(scene, "desk");
    const windowAnchor = anchorOf(scene, "window");
    const seatY = seat.pos[1] - floorY;
    // without a 书桌 mark: a desk about 30 cm above the seat, 60 cm in front
    const deskSpot = deskAnchor ? fromSeat(anchorPose(deskAnchor).pos) : new Vector3(0, seatY + 3.6, -7.5);
    // a room without a pen gets a plain one beside her page
    if (!propList.some((p) => p.name === "pen")) {
        const local = deskSpot.add(new Vector3(-2.4, 0, 1.2));
        const t = seat.yaw * (Math.PI / 180);
        const world = new Vector3(seatOrigin[0] + local.x * Math.cos(t) + local.z * Math.sin(t), floorY + local.y, seatOrigin[2] - local.x * Math.sin(t) + local.z * Math.cos(t));
        const pen = makePen(stage, world, seat.yaw + 60, U);
        pen.renderingGroupId = 1;
        propList.push(prepareProp("pen", [pen], true));
    }
    const props = attachProps(stage, () => poser, propList);
    const propAt = props.herSpace(seatOrigin, seat.yaw);
    const shapes = props.shapes(seat.yaw);
    const places: DeskPlaces = {
        desk: deskSpot,
        window: windowAnchor ? fromSeat(anchorPose(windowAnchor).pos) : null,
        cup: propAt.cup ?? null,
        book: propAt.book ?? null,
        pen: propAt.pen ?? null,
        seatY,
        cupShape: shapes.cup,
        bookShape: shapes.book,
        penShape: shapes.pen
    };
    const poser: DeskPoser = createDeskPoser(stage, places);
    // her bed (a bedroom): where her hips lie on it and which way her head is, moved so her head is on the pillow
    const bedAnchor = scene.kind === "bedroom" ? anchorOf(scene, "bed") : null;
    const bed = bedAnchor ? createBedPoser(stage) : null;
    const bedPlace = ((): { pos: Vector3; yaw: number } | null => {
        if (!bedAnchor || !bed) return null;
        const a = anchorPose(bedAnchor);
        const t = a.yaw * (Math.PI / 180);
        // on her back her head is toward her own +Z (behind her when she stands)
        const dir = new Vector3(Math.sin(t), 0, Math.cos(t));
        let along = 0;
        const pillowAnchor = anchorOf(scene, "pillow");
        if (pillowAnchor) {
            const p = anchorPose(pillowAnchor).pos;
            along = Math.max(-0.4 * U, Math.min(0.4 * U, (p[0] - a.pos[0]) * dir.x + (p[2] - a.pos[2]) * dir.z - bed.headFromHip));
            bed.pillow = Math.max(0, Math.min(0.25 * U, p[1] - a.pos[1]));
        }
        return { pos: new Vector3(a.pos[0], a.pos[1], a.pos[2]).add(dir.scale(along)), yaw: t };
    })();
    let spot: Spot = "desk";
    /** Puts her at her desk (sitting) or on her bed (on her back, turned round her hips) */
    const placeAt = (to: Spot): void => {
        if (to === "bed" && bedPlace && bed) {
            spot = "bed";
            body.position.copyFrom(bedPlace.pos);
            body.rotation.y = bedPlace.yaw;
            lieNode.position.set(0, bed.hipAbove, 0);
            lieNode.rotation.x = Math.PI / 2;
            offset.position.set(0, -bed.hipY, 0);
        } else {
            spot = "desk";
            const t = seat.yaw * (Math.PI / 180);
            const sh = poser.shift;
            body.position.set(seat.pos[0] - (sh.x * Math.cos(t) + sh.z * Math.sin(t)), floorY, seat.pos[2] - (-sh.x * Math.sin(t) + sh.z * Math.cos(t)));
            body.rotation.y = t;
            lieNode.position.set(0, 0, 0);
            lieNode.rotation.x = 0;
            offset.position.set(0, 0, 0);
        }
        body.computeWorldMatrix(true);
    };
    placeAt(startInBed ? "bed" : "desk");
    propList = [...props.props.values()];

    // ---------- talking and looking at you ----------
    let attention = 0;
    let attentionUntil = 0;
    // her own clock: moves on with each frame's time (recording draws a frame far slower than it plays)
    let herClock = performance.now();
    const behavior = attachBehavior(stage, {
        clock: () => herClock,
        armPose: armPoseFor(config, config.currentModel),
        // in bed her head turns to you in her own pose (bed.ts), not by looking at the camera
        lookAt: () => (attention > 0.35 && spot === "desk" ? camera.position : null),
        poseLayer: (ctx) => (spot === "bed" && bed ? bed.apply(ctx) : poser.apply(ctx))
    });

    // ---------- light ----------
    const lights = setupHerLights(stage.scene, stage, scene.lights, () => herMeshes);
    const chestBone = stage.model!.runtimeBones.find((b) => b.name === "上半身2") ?? stage.model!.runtimeBones.find((b) => b.name === "上半身") ?? null;
    const chest = (): Vector3 => {
        const v = new Vector3();
        if (chestBone) chestBone.getWorldTranslationToRef(v);
        else v.set(0, 13, 0);
        return Vector3.TransformCoordinates(v, mesh.getWorldMatrix());
    };
    const relight = (): void => {
        // as bright as the room is round her in this lighting (her brightness setting on top)
        lights.apply(variant, { ...prefs, brightness: prefs.brightness * herLevel(scene.variants, variant) }, chest(), backdrop.average);
        proxies.setStrength(prefs.shadow);
        proxies.setLamp(lights.lamp);
        // the room's own share map, when it was made for the lamp she is lit by
        const plate = view.plates.find((p) => p.variant === variant?.id);
        proxies.setShareMap(plate?.share && plate.shareLight === lights.key ? toLocalUrl(join(plate.share)) : null);
    };
    body.computeWorldMatrix(true);
    relight();
    const film = setupFilm(camera, engine);
    film.setOn(prefs.film);

    // ---------- what she does ----------
    let present = true;
    /** You are on another desktop while you study together: she stays at her desk (the chat still knows she is here) */
    let staying = mini;
    let leaving = false;
    let clock: StudyClock = IDLE_CLOCK;
    const recent: RoomActivity[] = [];
    /** What she is doing (at her desk: the desk's; in bed: the bed's) */
    let doing: RoomActivity = "write";
    /** Set up: the light and the sounds can follow what she does */
    let ready = false;
    let lastContext = "";
    const updateContext = (force = false): void => {
        const place = studyPlaceText(scene.name, doing, clock.mode, scene.kind);
        if (!force && place === lastContext) return;
        lastContext = place;
        if (present || staying) api.chat.setContext({ place, furniture: null });
    };
    /** In the corner window and while you study elsewhere she stays at her desk */
    const canDo = (a: RoomActivity): boolean => (isBedActivity(a) ? !!bedPlace && !mini && !staying : poser.can(a as DeskActivity));
    const begin = (a: RoomActivity, seconds: number): void => {
        doing = a;
        if (isBedActivity(a)) bed!.start(a, seconds);
        else poser.start(a, seconds);
        api.home.studyActivity(a);
        recent.push(a);
        if (recent.length > 6) recent.shift();
        updateContext();
        if (ready) updateVariant(a === "sleep" ? 5000 : 2500);
        if (api.debug) console.info(`[书房] ${activityInfo(a, scene.kind).label}，${Math.round(isBedActivity(a) ? bed!.length : poser.length)} 秒`);
    };
    // moving between her desk and her bed: the room goes dark, the view cuts to where she is now, her hair and
    // clothes start again from there (no walking across the room)
    let moving = false;
    /** In the dark between two spots: a change of light is a cut, not a fade */
    let cutting = false;
    /** Frames to wait before her hair and clothes start again from where she is (her new pose has to be on first) */
    let physicsReset = 0;
    const moveTo = (to: Spot, then: () => void): void => {
        moving = true;
        const dark = present && !mini;
        if (dark) fade.classList.add("on");
        window.setTimeout(
            () => {
                placeAt(to);
                // the view that shows her there, then what she does there (the light may change with it: at once)
                view = (scene.kind === "bedroom" ? viewFor(scene.views, spotPoint(spot), view) : null) ?? view;
                cutting = true;
                then();
                cutting = false;
                if (spot === "bed") bed!.update(0);
                else poser.update(0);
                physicsReset = 2;
                void showView(view, 0);
                window.setTimeout(
                    () => {
                        if (!leaving) fade.classList.remove("on");
                        moving = false;
                    },
                    dark ? 350 : 0
                );
            },
            dark ? 700 : 0
        );
    };
    const startActivity = (a: RoomActivity, seconds = activitySeconds(a)): void => {
        if (moving) return;
        const to = spotOf(a);
        if (to === spot || (to === "bed" && !bedPlace)) begin(isBedActivity(a) && !bedPlace ? "write" : a, seconds);
        else moveTo(to, () => begin(a, seconds));
    };
    const nextActivity = (): void => {
        startActivity(pickActivity<RoomActivity>(new Date().getHours(), clock.mode, recent, canDo, Math.random, scene.kind));
    };
    if (startInBed && bedPlace) begin("lie", 60 + Math.random() * 60);
    else begin("write", 40 + Math.random() * 60);
    poser.update(0);
    bed?.update(0);

    // ---------- talking ----------
    const voice = new VoicePlayer();
    const applyVoice = (status: VoiceStatus): void => {
        voice.setVolume(status.settings.volume);
        voice.setEndpoint(status.state === "ready" && status.settings.enabled ? (status.endpoint ?? null) : null);
    };
    api.voice.onStatus(applyVoice);
    applyVoice(await api.voice.getStatus());
    attachMouth(stage, behavior, voice);
    const actor = {
        setEmotion: (e: Emotion) => behavior.setEmotion(e),
        doAction: (a: Action) => {
            if (actionAllowed(a, "sit")) behavior.doAction(a);
        },
        speechAnchor: () => null
    };
    const chatUi = setupChatUi({
        bubble,
        form: $<HTMLFormElement>("chat-input"),
        input: $<HTMLInputElement>("chat-text"),
        accessories: $("chat-accessories"),
        hint: $("chat-hint"),
        actor: () => actor,
        source: "home"
    });
    let lastInput = performance.now();
    const noteInput = (): void => {
        lastInput = performance.now();
        document.body.classList.remove("idle-ui");
    };
    $<HTMLInputElement>("chat-text").addEventListener("focus", noteInput);
    $<HTMLInputElement>("chat-text").addEventListener("keydown", noteInput);
    const lookAtYou = (ms: number): void => {
        attentionUntil = Math.max(attentionUntil, performance.now() + ms);
    };
    function speak(text: string): void {
        // no talking in a room you are not looking at (the end of focus time while you are on another desktop), nor
        // in the corner window
        if (!present || mini || chatUi.talking()) return;
        lookAtYou(2500 + text.length * 180);
        const ok = voice.speak(text, {
            onProgress: (end) => chatUi.sayPart(text.slice(0, revealedLength(text, end)), null),
            onEnd: (reason) => {
                if (reason === "done") chatUi.sayPart(text, 1600);
                else if (reason === "error") chatUi.say(text);
            }
        });
        if (!ok) chatUi.say(text);
    }
    /** Asleep, she wakes when you talk to her or touch her: still lying there, her eyes opening */
    const wake = (say: boolean): void => {
        if (doing !== "sleep") return;
        startActivity("lie", 60 + Math.random() * 60);
        if (say) window.setTimeout(() => speak(pick(WOKEN)), 1400);
    };
    const arriveLine = (): string | null => (doing === "sleep" ? null : pick(spot === "bed" ? BED_ARRIVE : ARRIVE_LINES));
    api.chat.onEvent((e) => {
        if (e.type === "start") voice.stop();
        if (e.type === "user") {
            noteInput();
            wake(false);
        }
        if (e.type === "start" || e.type === "sentence" || e.type === "user") lookAtYou(4000);
    });

    // in the corner window she answers out loud only what you said to her there (its input bar, its mic, the shortcut)
    let talkUntil = 0;
    attachChatVoice(voice, () => true, mini ? () => performance.now() < talkUntil : () => present);
    const ears = setupEars({
        chatUi,
        voice,
        form: $<HTMLFormElement>("chat-input"),
        input: $<HTMLInputElement>("chat-text"),
        here: mini ? () => true : () => present
    });

    // ---------- sounds ----------
    // the room (rain, the clock…) and your music play here while she is here or stays at her desk for you; what she
    // does is heard where you see her (in the corner window while you are away, quieter)
    let soundLevels: StudySoundLevels = home.studySounds;
    const sound = createSoundscape(state.dir, scene.sounds, soundLevels, { record: !!api.debug, herGain: mini ? 0.6 : 1, clock: () => herClock / 1000 });
    sound.setVariant(variant, 0);
    sound.setMusic(mini ? [] : state.music);
    sound.setParts(mini ? { room: false, her: true } : { room: true, her: true }, 2500);
    // the clock strikes the hour, as many strokes as the hour (from the room you are in or studying in)
    let hourStruck = new Date().getHours();
    window.setInterval(() => {
        const h = new Date().getHours();
        if (h === hourStruck) return;
        hourStruck = h;
        if (!mini && (present || staying)) sound.play("chime", h % 12 || 12);
    }, 20_000);

    // ---------- clicking her ----------
    const herSet = new Set<AbstractMesh>(herMeshes);
    canvas.addEventListener("pointerdown", (e) => {
        if (mini) return;
        noteInput();
        const r = canvas.getBoundingClientRect();
        const k = engine.getRenderWidth() / Math.max(1, r.width);
        const hit = stage.scene.pick((e.clientX - r.left) * k, (e.clientY - r.top) * k, (m) => herSet.has(m));
        if (!hit?.hit) return;
        if (doing === "sleep") return wake(true);
        behavior.poke();
        api.chat.notePoke();
        speak(pick(spot === "bed" ? BED_POKE : clock.mode === "focus" ? POKE_FOCUS : POKE_LINES));
    });

    // ---------- studying together ----------
    let focusUntil: number | null = null;
    let pausedLeft: number | null = null;
    const timer = $("timer");
    const timerPause = $<HTMLButtonElement>("timer-pause");
    const timerLabel = $("timer-label");
    const timerTime = $("timer-time");
    const timerBtn = $<HTMLButtonElement>("timer-btn");
    const focusBtn = $("btn-focus");
    const miniTime = $("mini-time");
    const onClock = (event: ClockEvent): void => {
        if (!event) return;
        if (event === "focus-start") {
            speak(pick(FOCUS_START));
            // she gets on with her own work (asleep she sleeps on)
            if (spot === "bed") {
                if (doing !== "sleep") bed!.wrapUp();
            } else if (poser.activity !== "write" && poser.activity !== "read") poser.wrapUp();
        } else if (event === "focus-end") {
            speak(pick(FOCUS_END));
            if (spot === "desk") poser.wrapUp();
        } else if (event === "focus-stopped") speak(pick(FOCUS_STOP));
        else if (event === "break-end") speak(pick(BREAK_END));
        updateContext();
    };
    const tickClock = (): void => {
        const next = stepClock(clock, focusUntil, Date.now(), prefs.breakMinutes, pausedLeft);
        clock = next.clock;
        onClock(next.event);
        const now = Date.now();
        timer.classList.toggle("focus", clock.mode === "focus");
        timer.classList.toggle("break", clock.mode === "break");
        focusBtn.classList.toggle("on", clock.mode === "focus");
        const paused = clock.mode === "focus" && clock.pausedLeft !== null;
        timer.classList.toggle("paused", paused);
        timerPause.hidden = clock.mode !== "focus";
        timerPause.innerHTML = paused ? ICON_PLAY : ICON_PAUSE;
        timerPause.title = paused ? "继续" : "暂停";
        if (clock.mode === "focus" && clock.focusUntil) {
            timerLabel.textContent = paused ? "暂停" : "专注";
            timerTime.textContent = clockText(clock.focusUntil - now);
            timerBtn.textContent = "结束";
        } else if (clock.mode === "break" && clock.breakUntil) {
            timerLabel.textContent = "休息";
            timerTime.textContent = clockText(clock.breakUntil - now);
            timerBtn.textContent = "再来一轮";
        } else {
            timerLabel.textContent = "一起学习";
            timerTime.textContent = `${prefs.focusMinutes} 分钟`;
            timerBtn.textContent = "开始";
        }
        if (mini) {
            const until = clock.mode === "focus" ? clock.focusUntil : clock.mode === "break" ? clock.breakUntil : null;
            miniTime.classList.toggle("break", clock.mode === "break");
            miniTime.classList.toggle("paused", paused);
            miniTime.innerHTML = until ? `<span class="label">${paused ? "暂停" : clock.mode === "focus" ? "专注" : "休息"}</span>${clockText(until - now)}` : "";
            miniPause.innerHTML = paused ? ICON_PLAY : ICON_PAUSE;
            miniPause.title = paused ? "继续" : "暂停";
            for (const b of [miniPause, miniRestart, miniMore]) b.hidden = clock.mode !== "focus";
        }
    };
    const miniPause = $<HTMLButtonElement>("mini-pause");
    const miniRestart = $<HTMLButtonElement>("mini-restart");
    const miniMore = $<HTMLButtonElement>("mini-more");
    const applyLife = (st: LifeStatus): void => {
        focusUntil = st.focusUntil ? Date.parse(st.focusUntil) : null;
        pausedLeft = st.focusPausedLeft;
        tickClock();
    };
    api.life.onStatus(applyLife);
    void api.life.status().then(applyLife);
    const pauseOrGoOn = (): void => {
        noteInput();
        if (clock.mode === "focus") void api.life.focusControl(clock.pausedLeft !== null ? "resume" : "pause").then(applyLife);
    };
    timerPause.addEventListener("click", pauseOrGoOn);
    miniPause.addEventListener("click", pauseOrGoOn);
    miniRestart.addEventListener("click", () => void api.life.focusControl("restart").then(applyLife));
    miniMore.addEventListener("click", () => void api.life.focusControl("extend", 5).then(applyLife));
    miniRestart.innerHTML = ICON_RESTART;
    const toggleFocus = (): void => {
        noteInput();
        if (clock.mode === "focus") void api.life.focus(0);
        else void api.life.focus(prefs.focusMinutes);
    };
    timerBtn.addEventListener("click", toggleFocus);
    focusBtn.addEventListener("click", toggleFocus);
    window.setInterval(tickClock, 1000);

    // ---------- the hour changes the light ----------
    const showView = async (v: StudyView, ms = 1800): Promise<void> => {
        view = v;
        const file = plateFor(v);
        if (file) await backdrop.show(file, ms);
        fitView();
        relight();
    };
    /** The lighting for the hour, or the lamps out while she sleeps (a bedroom that has that lighting) */
    function updateVariant(fadeMs = 6000): void {
        const ms = cutting ? 0 : fadeMs;
        const next = variantFor(scene.variants, new Date().getHours(), doing === "sleep");
        if (next?.id === variant?.id) return;
        variant = next;
        sound.setVariant(next, ms);
        // her light turns over halfway through the room's fade, not with a jump after it
        window.setTimeout(relight, ms / 2);
        void showView(view, ms);
    }
    window.setInterval(() => updateVariant(6000), 60_000);

    // ---------- settings ----------
    const panel = $("settings-panel");
    const slider = (id: string, key: "brightness" | "warmth" | "shadow", fmt: (v: number) => string): void => {
        const input = $<HTMLInputElement>(id);
        const out = $(`${id}-v`);
        input.value = String(prefs[key]);
        out.textContent = fmt(prefs[key]);
        input.addEventListener("input", () => {
            const v = Number(input.value);
            out.textContent = fmt(v);
            savePrefs({ [key]: v } as Partial<StudyPrefs>);
            relight();
        });
    };
    slider("set-brightness", "brightness", (v) => `${Math.round(v * 100)}%`);
    slider("set-warmth", "warmth", (v) => (Math.abs(v) < 0.05 ? "原样" : v > 0 ? "暖" : "冷"));
    slider("set-shadow", "shadow", (v) => `${Math.round(v * 100)}%`);
    const filmBox = $<HTMLInputElement>("set-film");
    filmBox.checked = prefs.film;
    filmBox.addEventListener("change", () => {
        savePrefs({ film: filmBox.checked });
        film.setOn(filmBox.checked);
    });
    const numberBox = (id: string, key: "focusMinutes" | "breakMinutes"): void => {
        const input = $<HTMLInputElement>(id);
        input.value = String(prefs[key]);
        input.addEventListener("change", () => {
            const v = Math.round(Number(input.value));
            if (Number.isFinite(v)) savePrefs({ [key]: v } as Partial<StudyPrefs>);
            input.value = String(prefs[key]);
            tickClock();
        });
    };
    numberBox("set-focus", "focusMinutes");
    numberBox("set-break", "breakMinutes");

    // ---------- how long: click the time on the timer ----------
    const timerPick = $("timer-pick");
    const pickRow = (key: "focusMinutes" | "breakMinutes", presets: number[], inputId: string, settingsId: string, label: (m: number) => string): (() => void) => {
        const box = $(key === "focusMinutes" ? "pick-focus-presets" : "pick-break-presets");
        const input = $<HTMLInputElement>(inputId);
        const set = (v: number): void => {
            if (Number.isFinite(v)) savePrefs({ [key]: Math.round(v) } as Partial<StudyPrefs>);
            show();
            $<HTMLInputElement>(settingsId).value = String(prefs[key]);
            tickClock();
        };
        const buttons = presets.map((m) => {
            const b = document.createElement("button");
            b.type = "button";
            b.textContent = label(m);
            b.addEventListener("click", () => set(m));
            box.appendChild(b);
            return { b, m };
        });
        input.addEventListener("change", () => set(Number(input.value)));
        const show = (): void => {
            for (const { b, m } of buttons) b.classList.toggle("on", prefs[key] === m);
            input.value = String(prefs[key]);
        };
        return show;
    };
    const showFocusPick = pickRow("focusMinutes", [25, 45, 50, 90], "pick-focus", "set-focus", (m) => String(m));
    const showBreakPick = pickRow("breakMinutes", [0, 5, 10, 15], "pick-break", "set-break", (m) => (m ? String(m) : "不休息"));
    const togglePick = (open = !timerPick.classList.contains("show")): void => {
        if (open) {
            showFocusPick();
            showBreakPick();
        }
        timerPick.classList.toggle("show", open);
    };
    timerTime.addEventListener("click", (e) => {
        e.stopPropagation();
        noteInput();
        togglePick();
    });
    document.addEventListener("pointerdown", (e) => {
        if (timerPick.classList.contains("show") && !timerPick.contains(e.target as Node) && e.target !== timerTime) togglePick(false);
    });

    for (const r of Array.from(document.querySelectorAll<HTMLInputElement>("input[name=quality]"))) {
        r.checked = r.value === home.quality;
        r.addEventListener("change", async () => {
            home = await api.home.setSettings({ quality: r.value as HomeSettings["quality"] });
            engine.setHardwareScalingLevel(1 / resolution(home));
        });
    }
    for (const r of Array.from(document.querySelectorAll<HTMLInputElement>("input[name=fps]"))) {
        r.checked = Number(r.value) === home.fps;
        r.addEventListener("change", async () => {
            home = await api.home.setSettings({ fps: Number(r.value) as HomeSettings["fps"] });
        });
    }
    const cornerBox = $<HTMLInputElement>("set-corner");
    cornerBox.checked = home.studyCorner;
    cornerBox.addEventListener("change", async () => {
        home = await api.home.setSettings({ studyCorner: cornerBox.checked });
    });
    const saveSound = async (patch: Partial<StudySoundLevels>): Promise<void> => {
        soundLevels = { ...soundLevels, ...patch };
        sound.setLevels(soundLevels);
        home = await api.home.setSettings({ studySounds: soundLevels });
    };
    const soundBox = $<HTMLInputElement>("set-sound");
    soundBox.checked = soundLevels.on;
    soundBox.addEventListener("change", () => void saveSound({ on: soundBox.checked }));
    const soundSlider = (id: string, key: "room" | "her" | "music"): void => {
        const input = $<HTMLInputElement>(id);
        const out = $(`${id}-v`);
        input.value = String(soundLevels[key]);
        out.textContent = `${Math.round(soundLevels[key] * 100)}%`;
        input.addEventListener("input", () => {
            out.textContent = `${Math.round(Number(input.value) * 100)}%`;
            void saveSound({ [key]: Number(input.value) });
        });
    };
    soundSlider("set-sound-room", "room");
    soundSlider("set-sound-her", "her");
    soundSlider("set-sound-music", "music");
    const musicBox = $<HTMLInputElement>("set-music-on");
    musicBox.checked = soundLevels.musicOn;
    musicBox.addEventListener("change", () => void saveSound({ musicOn: musicBox.checked }));
    const musicStatus = (folder: string | null, count: number): void => {
        $("set-music-status").textContent = folder ? `${folder}\n${count} 首` : "还没选音乐文件夹（mp3、m4a、wav、flac 都行）。";
    };
    musicStatus(home.studyMusicFolder, state.music.length);
    $("set-music-folder").addEventListener("click", async () => {
        const folder = await api.home.pick("study-music-folder");
        if (!folder) return;
        const fresh = await api.home.getStudy();
        home = fresh?.config.home ?? home;
        const files = fresh?.music ?? [];
        musicStatus(folder, files.length);
        sound.setMusic(files);
    });
    if (!scene.sounds) $("set-sound").parentElement!.append(" （这个书房没有带声音，只有音乐）");
    $("settings-note").textContent = [`${scene.name} · ${scene.views.length} 个机位 · ${scene.variants.length} 种灯光`, lights.key ? `她的主光：${lights.key}` : "", ...state.warnings].filter(Boolean).join("\n");
    // the sliders' brass fill up to the knob (the track is drawn by the page's style, from --fill)
    const paintRange = (el: HTMLInputElement): void => {
        const min = Number(el.min || 0);
        const max = Number(el.max || 100);
        el.style.setProperty("--fill", `${(((Number(el.value) - min) / (max - min || 1)) * 100).toFixed(1)}%`);
    };
    panel.addEventListener("input", (e) => {
        if (e.target instanceof HTMLInputElement && e.target.type === "range") paintRange(e.target);
    });
    const toggleSettings = (on = !panel.classList.contains("show")): void => {
        if (on) panel.querySelectorAll<HTMLInputElement>('input[type="range"]').forEach(paintRange);
        panel.classList.toggle("show", on);
        $("btn-settings").classList.toggle("on", on);
    };
    $("btn-settings").addEventListener("click", () => toggleSettings());
    $("settings-close").addEventListener("click", () => toggleSettings(false));

    // ---------- buttons and keys ----------
    const viewBtn = $("btn-view");
    viewBtn.hidden = scene.views.length < 2;
    viewBtn.addEventListener("click", () => {
        const i = scene.views.indexOf(view);
        const next = scene.views[(i + 1) % scene.views.length]!;
        savePrefs({ view: next.id });
        void showView(next, 900);
        toast(next.name);
    });
    function goOut(): void {
        if (leaving) return;
        leaving = true;
        toggleSettings(false);
        if (!chatUi.talking()) chatUi.say(pick(LEAVE_LINES), 1800);
        sound.setParts({ room: false, her: false }, 1400);
        window.setTimeout(() => {
            fade.classList.add("on");
            api.chat.setContext(null);
            window.setTimeout(() => api.home.left(), 650);
        }, 900);
    }
    $("btn-out").addEventListener("click", goOut);
    $("btn-wardrobe").addEventListener("click", () => api.home.menu("wardrobe"));
    $("btn-rooms").addEventListener("click", () => api.home.menu("rooms"));
    window.addEventListener("keydown", (e) => {
        noteInput();
        // the corner window has no way out but its buttons
        if (e.key !== "Escape" || e.isComposing || mini) return;
        if (document.activeElement === $("chat-text")) return;
        if (timerPick.classList.contains("show")) togglePick(false);
        else if (panel.classList.contains("show")) toggleSettings(false);
        else goOut();
    });
    api.home.onLeave(goOut);
    api.home.onPause((info) => {
        present = false;
        staying = info.staying;
        backdrop.setPlaying(false);
        // studying while you are away: the room's sounds and your music go on (her own are in the corner window)
        sound.setParts({ room: staying, her: false }, staying ? 800 : 1500);
        if (staying) {
            // studying together while you are away: she gets on with her own work at her desk
            const work = (["write", "read"] as const).filter((a) => poser.can(a));
            if (work.length && !(work as readonly RoomActivity[]).includes(doing)) startActivity(work[Math.random() < 0.6 ? 0 : work.length - 1]!, 300);
            updateContext(true);
        } else api.chat.setContext(null);
    });
    api.home.onResume(() => {
        present = true;
        staying = false;
        leaving = false;
        sound.setParts({ room: true, her: true }, 1500);
        fade.classList.remove("on");
        backdrop.setPlaying(true);
        updateContext(true);
        api.home.studyActivity(doing);
        window.setTimeout(() => {
            const line = arriveLine();
            if (line) speak(line);
        }, 900);
    });
    api.home.onReloadModel(() => location.reload());

    // ---------- every frame ----------
    let last = performance.now();
    let lastFrame = 0;
    let timeScale = 1;
    let frameDt = 1 / 60;
    // what she holds follows her hands once her bones are posed this frame (the MMD runtime does that first)
    stage.scene.onBeforeRenderObservable.add(() => props.update(frameDt));
    // her contact shadow on the desk, the chair and the floor follows her body
    const capsules = herCapsules(stage.model!.runtimeBones, () => mesh.getWorldMatrix());
    const capsuleData = new Float32Array(MAX_CAPSULES * 8);
    stage.scene.onBeforeRenderObservable.add(() => proxies.setCapsules(capsuleData, capsules.update(capsuleData)));
    let frozen = false;
    const frame = (dt: number): void => {
        const now = performance.now();
        if (now - lastInput > 8000) document.body.classList.add("idle-ui");
        // she looks up at you while you talk, then goes back to what she was doing
        const wantAttention = chatUi.talking() || now < attentionUntil ? 1 : 0;
        attention += (wantAttention - attention) * Math.min(1, dt * (wantAttention ? 3 : 1.2));
        poser.attention = attention;
        frameDt = dt;
        herClock += dt * 1000;
        if (spot === "bed" && bed) {
            // asleep she does not turn to you; awake her head turns your way (the camera, in her own space)
            bed.attention = doing === "sleep" ? 0 : attention;
            bed.viewer = Vector3.TransformCoordinates(camera.position, Matrix.Invert(mesh.getWorldMatrix()));
            bed.update(dt);
            if (bed.done && !moving) nextActivity();
        } else {
            poser.update(dt);
            if (poser.done && !moving) nextActivity();
        }
        behavior.setEyesClosed((spot === "bed" && bed ? bed.pose.eyes : poser.pose.eyes) > 0.6);
        sound.hear(spot === "desk" ? poser.pose.sound : QUIET, voice.speaking);
        mirrors.update();
        stage.scene.render();
        if (physicsReset > 0 && --physicsReset === 0) stage.model?.initializePhysics();
        placeBubble();
    };
    engine.runRenderLoop(() => {
        if (!present || frozen) return;
        const now = performance.now();
        // the corner window is small and in the corner: 30 frames a second are enough
        if ((mini || home.fps <= 30) && now - lastFrame < 1000 / 31) return;
        lastFrame = now;
        const dt = (Math.min(0.05, (now - last) / 1000) || 1 / 60) * timeScale;
        last = now;
        frame(dt);
    });

    const IDENTITY = Matrix.Identity();
    const headBone = stage.model!.runtimeBones.find((b) => b.name === "頭" || b.name === "头") ?? null;
    /** The bubble floats beside her head, on the side with more room */
    function placeBubble(): void {
        if (!bubble.classList.contains("show") || !headBone) return;
        const v = new Vector3();
        headBone.getWorldTranslationToRef(v);
        const world = Vector3.TransformCoordinates(v.add(new Vector3(0, 1.5, 0)), mesh.getWorldMatrix());
        const p = Vector3.Project(world, IDENTITY, stage.scene.getTransformMatrix(), camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight()));
        const k = canvas.clientWidth / engine.getRenderWidth();
        const x = p.x * k;
        const y = p.y * k;
        const w = bubble.offsetWidth;
        const h = bubble.offsetHeight;
        const gap = 60;
        const right = x + gap + w < canvas.clientWidth - 12;
        const left = right ? x + gap : x - gap - w;
        const top = Math.min(canvas.clientHeight - h - 90, Math.max(12, y - h - 6));
        bubble.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    }

    // ---------- the corner window's buttons ----------
    if (mini) {
        $("mini-back").addEventListener("click", () => api.home.miniBack());
        $("mini-close").addEventListener("click", () => api.home.miniClose());
        // talking to her here: the input bar (with its mic) comes up; it goes again once you have stopped and she
        // has finished
        const talkBtn = $<HTMLButtonElement>("mini-talk");
        talkBtn.innerHTML = ICON_TALK;
        const text = $<HTMLInputElement>("chat-text");
        text.placeholder = "跟她说……";
        const TALK_MS = 90_000;
        const openTalk = (): void => {
            talkUntil = performance.now() + TALK_MS;
            document.body.classList.add("talking");
            text.focus();
        };
        const closeTalk = (): void => {
            document.body.classList.remove("talking");
            text.blur();
        };
        talkBtn.addEventListener("click", () => (document.body.classList.contains("talking") ? closeTalk() : openTalk()));
        text.addEventListener("keydown", (e) => {
            if (e.key === "Escape") closeTalk();
            else talkUntil = performance.now() + TALK_MS;
        });
        api.home.onMiniTalk(openTalk);
        api.voice.onListen(openTalk);
        api.chat.onEvent((e) => {
            if (e.type === "user" || e.type === "sentence") talkUntil = Math.max(talkUntil, performance.now() + TALK_MS);
        });
        window.setInterval(() => {
            if (document.body.classList.contains("talking") && performance.now() > talkUntil && !text.value && !chatUi.talking()) closeTalk();
        }, 3000);
        // she gets on with her own work at her desk
        const work = (["write", "read"] as const).filter((a) => poser.can(a));
        if (work.length) startActivity(work[Math.random() < 0.6 ? 0 : work.length - 1]!, 200 + Math.random() * 200);
    }

    // ---------- start ----------
    ready = true;
    tickClock();
    updateContext(true);
    window.setTimeout(() => loading.classList.add("done"), 300);
    window.setTimeout(() => {
        const line = arriveLine();
        if (line) speak(line);
    }, 1200);

    if (api.debug) {
        (window as unknown as { __study: unknown }).__study = {
            stage,
            scene,
            poser,
            props,
            backdrop,
            lights,
            film,
            behavior,
            chatUi,
            voice,
            ears,
            body,
            clock: () => clock,
            herClock: () => herClock / 1000,
            prefs: () => prefs,
            context: () => lastContext,
            sound,
            mini,
            bed,
            mirrors,
            spot: () => spot,
            doing: () => doing,
            moving: () => moving,
            variant: () => variant?.id ?? null,
            view: () => view.id,
            /** Tests: do this now, for this long (in bed or at her desk: the view cuts there) */
            start: (a: RoomActivity, seconds: number) => startActivity(a, seconds),
            /** Tests: run her time faster (software rendering draws a few frames a second) */
            setTimeScale: (k: number) => {
                timeScale = k;
            },
            /** Recording: stop the clock, then draw frame by frame (physics steps 1/60 s a frame) */
            freeze: (on: boolean) => {
                frozen = on;
                stage.scene.useConstantAnimationDeltaTime = on;
            },
            step: (dt: number) => frame(dt),
            relight,
            showView: (id: string) => {
                const v = scene.views.find((x) => x.id === id);
                return v ? showView(v, 0) : Promise.resolve();
            },
            screenOf: (v: V3) => {
                const vp = camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight());
                const p = Vector3.Project(new Vector3(...v), IDENTITY, stage.scene.getTransformMatrix(), vp);
                const k = canvas.clientWidth / engine.getRenderWidth();
                return { x: p.x * k, y: p.y * k };
            }
        };
    }
}

void boot().catch((err) => {
    console.error(err);
    message(`书房没能打开：<br />${String(err)}`);
});
