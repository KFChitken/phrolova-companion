// A study: her home as a finely rendered room (pictures made in Blender) with her drawn live at her desk, doing
// her own things — writing, reading, tea, looking out of the window — and studying with you: focus time with a
// timer, quiet while you work, a break after it. Talking, her voice and listening work as in the walk-around home.
// The same page is the corner window (mini): while you study on another desktop, just her at her desk, quietly.
import type { Light } from "@babylonjs/core/Lights/light";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import { Axis } from "@babylonjs/core/Maths/math.axis";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { MmdStandardMaterial } from "babylon-mmd/esm/Loader/mmdStandardMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";

import type { CompanionApi } from "../../../preload/index";
import { armPoseFor, chestFor } from "../../../shared/config";
import type { Action, Emotion } from "../../../shared/chat";
import { EMPTY_STUDY_RECORD, type LifeStatus, type StudyRecord, studiedText } from "../../../shared/life";
import { actionAllowed, audioName, LEAVE_LINE_MS, METERS_TO_MMD, type HomeSettings, type StudySoundLevels } from "../../../shared/home";
import {
    activityInfo,
    activitySeconds,
    ANCHORS,
    anchorOf,
    anchorPose,
    BELL_MIX,
    bellOf,
    CLOCK_BELL,
    cameraPose,
    clockText,
    type ClockEvent,
    cornerCrop,
    type DeskActivity,
    HER_MIX,
    type HerSound,
    IDLE_CLOCK,
    isBedActivity,
    isDeskActivity,
    isRailActivity,
    isStandingSpot,
    isUpActivity,
    isUpSpot,
    isWashActivity,
    lengthText,
    lightsFor as lampsFor,
    pickActivity,
    type RoomActivity,
    type UpActivity,
    roomActivityNames,
    routeOf,
    UP_SPOT,
    type UpSpot,
    sightsOf,
    type SkyNow,
    type Spot,
    spotOf,
    stepClock,
    type StudyClock,
    studyPlaceText,
    type StudyPrefs,
    type StudyAnchor,
    type StudyView,
    toHerSpace,
    type V3,
    rainyDay,
    type StudyRain,
    variantFor,
    viewFor,
    nextView,
    herExposure,
    thingLeftOut,
    thingLight,
    herLevel,
    lookTuning,
    probeOf,
    ROOM_KINDS
} from "../../../shared/study";
import { bunchFor, type FlowerPick } from "../../../shared/flowers";
import { type RoomView, roomThings } from "../../../shared/roomAbout";
import { isFlame } from "../../../shared/living";
import { isRain, nextCrossing, phaseAt, placeForZone, SEA_BREEZE, SKY_PHASE_WORDS, type SkyPhase, type SkyPlace, terraceWords, townLights, type Weather, weatherWords } from "../../../shared/sky";
import type { VoiceStatus } from "../../../shared/voice";
import { attachBehavior } from "../behavior";
import { setupChatUi } from "../chatUi";
import { followMood } from "../moodFace";
import { attachParts } from "../modelParts";
import { markChanging, setupWearBox, wasChanging } from "../roomWear";
import { applySnowbreakStyle } from "../renderStyle";
import { createStage, loadModel, toLocalUrl } from "../stage";
import { attachChatVoice } from "../voice/chatVoice";
import { setupEars } from "../voice/ears";
import { attachMouth } from "../voice/mouth";
import { reportSpeaking, VoicePlayer } from "../voice/player";
import { attachPresets } from "../voice/presets";
import { attachWhereabouts } from "../whereabouts";
import { isMoveFreq, loadingLine } from "../../../shared/whereabouts";
import { TouchBody, zoneAt } from "../touch";
import { BUSY_ACTIVITIES, type EveningZone, type Happening, type HeldItem } from "../../../shared/presets";
import { EVENING_BOTTOM, EVENING_TOP, SUNSET_ELEVATION } from "../../../shared/sunset";
import { loadObject } from "../home/room";
import { createBedPoser } from "./bed";
import { createDeckFx } from "./deck";
import { attachShoes } from "./shoes";
import { createDeskPoser, type DeskPlaces, type DeskPoser, QUIET } from "./desk";
import { attachProps, centreOf, findProps, flowerBunches, flowerSpots, makePen, prepareProp, type Prop, showBunch } from "./props";
import { type HerLook, setupHerLook } from "./look";
import { createBackdrop, herCapsules, MAX_CAPSULES, MAX_SLABS, MAX_THINGS, placeCamera, setupFilm, setupHerLights, setupProxies } from "./room";
import { addRestingFurniture } from "./furniture";
import { isMirror, setupMirrors } from "./mirror";
import { createSoundscape } from "./sounds";
import { railActivities, type RailPlaces, type RailSight } from "./rail";
import { createStandPoser, type StandPoser } from "./stand";
import { upActivities, type UpPlaces } from "./up";
import { createFiddle, type Fiddle, findViolin } from "./violin";
import { createWalker, prepareWalk, type Walker, type WalkMotion, yawToward } from "./walk";
import { loadVmd } from "../home/mixer";
import { ownRoomWalk } from "../roomWalk";
import { createSteamLayer, HIDDEN_LAYER, isFrosted, setupFrosted } from "./steam";
import { attachWashProps, washActivities, type WashPlaces } from "./wash";
import { createWaterSounds } from "./water";
import { makeWheel } from "./wheel";
import { createWind } from "./wind";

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

// What she says when you come in, poke her, start or end focus time and leave, in bed, in the shower, pointing
// things out on the terrace: her pre-made lines, chosen by the main process (by the room, her mood, how close you
// are, what she is doing) and played from their recordings.
/** Things across the bay she has lines about (shared/presets sight lines) */
const SIGHTS_WITH_LINES = new Set(["灯塔", "钟楼", "教堂", "港口", "灯桩"]);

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
    // which room this is (not always her study), how you came in, and what she is at, if known (back after a change of
    // clothes: that)
    {
        const kind = state.scene?.kind ?? "study";
        const came = state.mini ? null : state.arrival;
        const start = came?.start && roomActivityNames(kind).includes(came.start) ? came.start : null;
        loading.firstElementChild!.textContent = loadingLine({ kind, via: came?.via ?? null, start, carried: !state.mini && state.carried, changing: wasChanging() });
    }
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
    /** How she came to be here (she picks her room herself): what she came for, and whether she says hello */
    const arrival = mini ? null : state.arrival;
    const asked = arrival?.start ?? null;
    const startInBed = scene.kind === "bedroom" && !mini && !!anchorOf(scene, "bed") && (asked ? isBedActivity(asked) : hour0 >= 22 || hour0 < 6);
    // a washroom has no seat: she stands at its basin (the mark where she stands takes the seat's place)
    const washroom = scene.kind === "washroom" && !!anchorOf(scene, "sink");
    const homeAnchor: StudyAnchor = washroom ? anchorOf(scene, "sink")! : anchorOf(scene, "seat")!;
    // a roof terrace: she stands at its balustrade looking out (or sits on its bench: her desk there)
    const deck = scene.kind === "deck" && !!anchorOf(scene, "rail");
    const startSpot: Spot = startInBed ? "bed" : washroom ? "sink" : deck ? "rail" : "desk";
    /** Rooms whose views each show one part of them: the view cuts to where she is */
    const cutsToHer = scene.kind === "bedroom" || washroom || deck;

    // ---------- the sky (out of doors: the roof terrace) ----------
    // its lightings follow the real sun where you are (worked out here), and the rain there when you allow asking
    const outdoors = scene.variants.some((v) => !!v.phase);
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const skyPlace = (): SkyPlace => prefs.place ?? placeForZone(zone, -new Date().getTimezoneOffset());
    let weather: Weather | null = null;
    /** Tests and pictures: the light of day (and rain) held, whatever the real sky is */
    let skyHold: SkyNow | null = null;
    /** Tests and pictures: this lighting, whatever the hour (null: the hour's) */
    let variantHold: string | null = null;
    const HELD_SUN: Record<SkyPhase, [number, boolean]> = { dawn: [4, true], day: [40, false], golden: [3, false], blue: [-4, false], night: [-25, false] };
    const sunNow = (): { phase: SkyPhase; elevation: number; rising: boolean } => {
        if (!skyHold) return phaseAt(Date.now(), skyPlace());
        const [elevation, rising] = HELD_SUN[skyHold.phase];
        return { phase: skyHold.phase, elevation, rising };
    };
    const skyNow = (): SkyNow | null => (outdoors ? (skyHold ?? { phase: sunNow().phase, rain: !!weather && isRain(weather.code) }) : null);
    // a study with rainy-day lightings: its rainy days (the real weather when you let it ask, else a day or two a week)
    const rainyRoom = !outdoors && scene.variants.some((v) => v.weather === "rain");
    const rainNow = (): boolean => {
        if (!rainyRoom) return false;
        if (prefs.rain !== "auto") return prefs.rain === "on";
        if (prefs.weather && weather) return isRain(weather.code);
        return rainyDay(new Date());
    };
    /** A point of her at a spot, for choosing the view: her chest at her desk or on her feet, her head on the pillow */
    const spotPoint = (at: Spot): V3 => {
        const a = at === "bed" ? (anchorOf(scene, "pillow") ?? anchorOf(scene, "bed")) : null;
        if (a) return anchorPose(a).pos;
        const standing =
            at === "shower" ? anchorOf(scene, "shower") : at === "sink" ? anchorOf(scene, "sink") : at === "rail" ? anchorOf(scene, "rail") : isUpSpot(at) ? anchorOf(scene, at) : null;
        if (standing) {
            const p = anchorPose(standing).pos;
            return [p[0], p[1] + 1.25 * U, p[2]];
        }
        const seatAt = anchorPose(homeAnchor).pos;
        return [seatAt[0], seatAt[1] + 0.4 * U, seatAt[2]];
    };
    /** Where she is and a few points round her body there, for choosing a view that shows all of her */
    const spotBody = (at: Spot): V3[] => {
        const p = spotPoint(at);
        if (at === "bed") {
            const hips = anchorOf(scene, "bed");
            return hips ? [p, anchorPose(hips).pos] : [p];
        }
        if (isStandingSpot(at)) {
            // on her feet: her chest, her head, her knees, her sides
            const r = 0.25 * U;
            return [p, [p[0], p[1] + 0.3 * U, p[2]], [p[0], p[1] - 0.8 * U, p[2]], [p[0] + r, p[1], p[2]], [p[0] - r, p[1], p[2]]];
        }
        // sitting: her head (a close view over her shoulder shows her from there up), her sides at its height
        const h: V3 = [p[0], p[1] + 0.25 * U, p[2]];
        const r = 0.3 * U;
        return [h, [h[0] + r, h[1], h[2]], [h[0] - r, h[1], h[2]], [h[0], h[1], h[2] + r], [h[0], h[1], h[2] - r]];
    };
    const preferred = scene.views.find((v) => v.id === prefs.view) ?? scene.views[0]!;
    /**
     * The view that shows her at a spot. At the terrace's balustrade: the one you chose (side by side with her, the
     * whole bay, her face) whenever it shows her there, however far it is
     */
    const viewAt = (at: Spot, current: StudyView): StudyView => {
        if (deck && at === "rail") return viewFor(scene.views, spotBody(at), scene.views.find((v) => v.id === prefs.view) ?? scene.views[0]!, Infinity) ?? current;
        return viewFor(scene.views, spotBody(at), current) ?? current;
    };
    // a bedroom's (a washroom's, a terrace's) views each show one part of it: the one that shows where she is
    let view: StudyView = cutsToHer ? viewAt(startSpot, preferred) : preferred;
    let variant = variantFor(scene.variants, hour0, false, false, skyNow(), rainNow());
    /** The night-light pictures of a view in this lighting (one per group of lights) */
    const lightsFor = (v: StudyView): string[] => v.plates.find((p) => p.variant === variant?.id)?.lights ?? [];
    const plateFor = (v: StudyView): string | null => (v.plates.find((p) => p.variant === variant?.id) ?? v.plates[0])?.file ?? null;
    // a washroom's steamed-up picture of the same hour (laid over the plain one as steamy as the room is after a shower)
    const steamyFor = (v: StudyView): string | null => {
        const s = variantFor(scene.variants, new Date().getHours(), false, true);
        return s?.steam ? (v.plates.find((p) => p.variant === s.id)?.file ?? null) : null;
    };
    // out of doors: the sea moving in the room's own pictures, the town's lights coming on, the lighthouse, gulls, rain
    const fx = outdoors ? createDeckFx(stage.scene, state.dir, scene) : null;
    const backdrop = createBackdrop(stage.scene, state.dir, fx ? (name, file) => fx.plateLayer(name, file) : undefined);
    const steamLayer = washroom && scene.variants.some((v) => v.steam) ? createSteamLayer(stage.scene, state.dir) : null;
    const sights = sightsOf(scene);
    // the stand-ins read the room's share map at the picture's place, so they follow its fit too (once they exist)
    let fitTo: ((scale: [number, number], offset: [number, number]) => void) | null = null;
    let lastFit: { scale: [number, number]; offset: [number, number] } = { scale: [1, 1], offset: [0, 0] };
    // her look in the room (set up with her, below): the room's picture lights her, fitted as the backdrop is
    let herLook: HerLook | null = null;
    // the corner window shows the part of the picture round her, where she is (her seat; on her feet at the basin,
    // in the shower, at the balustrade; her bed): from the floor under her to above her head
    let cropSpot: Spot = startSpot;
    const cropFor = (v: StudyView): { center: [number, number]; height: number } | null => {
        if (!mini) return null;
        const own = isStandingSpot(cropSpot) ? anchorOf(scene, cropSpot) : cropSpot === "bed" ? anchorOf(scene, "bed") : null;
        // on her feet there (a washroom's own place, its basin, is where she stands)
        const standing = own ? isStandingSpot(cropSpot) : washroom;
        return cornerCrop(v, anchorPose(own ?? homeAnchor).pos, scene.floor * U, standing);
    };
    const fitView = (): void => {
        const fit = placeCamera(camera, view, backdrop.size[0], backdrop.size[1], canvas.clientWidth || 1600, canvas.clientHeight || 900, cropFor(view));
        backdrop.fit(fit.scale, fit.offset);
        steamLayer?.fit(fit.scale, fit.offset);
        fx?.fit(fit.scale, fit.offset);
        lastFit = fit;
        fitTo?.(fit.scale, fit.offset);
        herLook?.setFit(fit.scale, fit.offset);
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
    void steamLayer?.show(steamyFor(view));
    fx?.showLights(lightsFor(view), 0);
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
    // a mirror's glass is not a stand-in: her reflection is drawn in it (once she is there); nor is the shower's
    // frosted glass: the blur of her behind it is drawn on it
    const mirrorMeshes = proxyMeshes.filter(isMirror);
    const frostedMeshes = proxyMeshes.filter((m) => isFrosted(m) && !isMirror(m));
    const proxies = setupProxies(stage.scene, proxyMeshes.filter((m) => !isMirror(m) && !isFrosted(m)), prefs.shadow, scene.proxyShadow === "nearest");
    fitTo = (scale, offset) => proxies.setFit(scale, offset);
    fitTo(lastFit.scale, lastFit.offset);

    let propList: Prop[] = [];
    /** Her violin and its bow on their stand (a study: her things 小提琴 / 琴弓) */
    let violinThings: ReturnType<typeof findViolin> = null;
    // flowers on her dressing table (花…, each in its own vase, all in one place): the bunch she picked (shared/flowers.ts)
    let bunches: TransformNode[] = [];
    let flowers: TransformNode | null = null;
    let flowerPick: FlowerPick | null = null;
    const pickAsked = api.chat.flowers().catch(() => null);
    /** The names of the things drawn live (what she is told is here, in a room file that does not list its things) */
    let propNames: string[] = [];
    if (scene.props) {
        try {
            const obj = await loadObject(stage.scene, join(scene.props), "study-props");
            propNames = (obj.root.getChildren()[0]?.getChildren() ?? []).map((n) => n.name);
            const found = findProps(obj.root);
            for (const [name, f] of found) propList.push(prepareProp(name, f.meshes, false, f.node));
            violinThings = findViolin(obj.root);
            for (const m of obj.meshes) m.renderingGroupId = 1;
            bunches = flowerBunches(obj.root);
            flowerPick = await pickAsked;
            flowers = showBunch(bunches, bunchFor(bunches.map((b) => b.name), flowerPick?.kind ?? null));
        } catch (err) {
            console.warn("[书房] 道具读不了：", err);
        }
    }

    // ---------- her ----------
    // what she wears here: one of her models, this room's own choice (its 衣柜 button and settings) or the pet's
    const herModel = state.wear.model;
    if (!herModel) return message("衣柜里还没有她的模型。<br />先在桌宠右键菜单里「添加模型」。");
    try {
        // her forearms rest on the desk and her hand holds her chin: keeping her arms out of her body would push them off
        await loadModel(stage, herModel, config.physics, chestFor(config, herModel), false);
    } catch (err) {
        console.error(err);
        return message(`她的模型读不了：<br />${String(err)}`);
    }
    const herParts = attachParts(stage, state.wear.parts);
    // her hair and clothes rest on her bed and on her seat (chair, bench, stool) instead of hanging through them
    {
        const boxes = addRestingFurniture(stage.physicsRuntime, stage.looseGroup, proxyMeshes, scene.floor * U);
        if (api.debug) console.info(`[书房] 床和座位 ${boxes.length} 块碰撞体（第 ${stage.looseGroup} 组）`);
    }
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
    // in bed her shoes are off
    const shoes = scene.kind === "bedroom" ? attachShoes(herMeshes) : null;
    if (shoes && api.debug) console.info(`[书房] 鞋 ${shoes.count} 块`);
    for (const m of herMeshes) {
        m.renderingGroupId = 1;
        m.receiveShadows = true;
        // the room's lamps, not the material's own glow, decide how bright she is
        const mat = m.material as unknown as { ambientColor?: Color3 } | null;
        if (mat?.ambientColor) mat.ambientColor = mat.ambientColor.scale(0.45);
    }
    // her shade, the room's light round her and her colours matched to the room's picture (look.ts)
    const herMaterials = [...new Set(herMeshes.map((m) => m.material).filter((m): m is MmdStandardMaterial => !!m && "outlineColor" in m))];
    const look = setupHerLook(stage.scene, herMaterials, stage.materialFlags);
    herLook = look;
    look.setOn(prefs.blend);
    look.setFit(lastFit.scale, lastFit.offset);
    look.setPicture(backdrop.source);

    // in the mirror: her and what she holds (the cup at her lips, the book, the pen)
    // (every bunch: the mirror draws only the one that is out)
    const flowerMeshes = bunches.flatMap((b) => {
        const ms = b.getChildMeshes(false).filter((m) => m.getTotalVertices() > 0);
        return "getTotalVertices" in b && (b as AbstractMesh).getTotalVertices() > 0 ? [...ms, b as AbstractMesh] : ms;
    });
    const mirrors = setupMirrors(stage.scene, mirrorMeshes, () => [...herMeshes, ...propList.flatMap((p) => p.meshes), ...flowerMeshes], camera);
    // the shower's frosted glass: her picture, blurred past knowing, laid over it while she is behind it
    const frosted = frostedMeshes.length ? setupFrosted(stage.scene, frostedMeshes, () => herMeshes, camera) : null;
    if (frosted) window.addEventListener("resize", () => window.setTimeout(() => frosted.resize(), 50));

    // where she sits, and where things are from her seat
    const seat = anchorPose(homeAnchor);
    const floorY = scene.floor * U;
    const seatOrigin: V3 = [seat.pos[0], floorY, seat.pos[2]];
    const fromSeat = (p: V3): Vector3 => new Vector3(...toHerSpace(seatOrigin, seat.yaw, p));
    const deskAnchor = anchorOf(scene, "desk");
    const windowAnchor = anchorOf(scene, "window");
    const seatY = seat.pos[1] - floorY;
    // without a 书桌 mark: a desk about 30 cm above the seat, 60 cm in front
    const deskSpot = deskAnchor ? fromSeat(anchorPose(deskAnchor).pos) : new Vector3(0, seatY + 3.6, -7.5);
    // a room without a pen gets a plain one beside her page (a washroom has no desk)
    if (!washroom && !deck && !propList.some((p) => p.name === "pen")) {
        const local = deskSpot.add(new Vector3(-2.4, 0, 1.2));
        const t = seat.yaw * (Math.PI / 180);
        const world = new Vector3(seatOrigin[0] + local.x * Math.cos(t) + local.z * Math.sin(t), floorY + local.y, seatOrigin[2] - local.x * Math.sin(t) + local.z * Math.cos(t));
        const pen = makePen(stage, world, seat.yaw + 60, U);
        pen.renderingGroupId = 1;
        propList.push(prepareProp("pen", [pen], true));
    }
    // in bed her desk's things stay on the desk (a cup in her hand when she went to bed goes back)
    const props = attachProps(stage, () => (spot === "desk" ? poser : null), propList);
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
        penShape: shapes.pen,
        // a dressing table: its mirror, her comb, the lip of the vase her flowers are in
        mirror: mirrorMeshes.length ? fromSeat(centreOf(mirrorMeshes[0]!)) : null,
        comb: propAt.comb ?? null,
        vase: flowers ? fromSeat(flowerSpots(flowers, U).lip) : null
    };
    const poser: DeskPoser = createDeskPoser(stage, places);
    /** Her hand goes to the vase that is out, its blooms */
    const placeFlowers = (): void => {
        const at = flowers ? flowerSpots(flowers, U) : null;
        places.vase = at ? fromSeat(at.lip) : null;
        places.blooms = at ? fromSeat(at.blooms) : null;
        poser.setFlowers(places.vase, places.blooms);
    };
    placeFlowers();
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
    // a washroom: where she stands at the basin and under the shower, each a space of its own (the floor under her
    // feet, facing the way its mark faces), and what is round her there
    const standSpot = (a: StudyAnchor | null): { origin: V3; yaw: number } | null => {
        if (!a) return null;
        const p = anchorPose(a);
        return { origin: [p.pos[0], floorY, p.pos[2]], yaw: p.yaw };
    };
    const sinkSpot = washroom ? standSpot(homeAnchor) : null;
    const showerSpot = washroom ? standSpot(anchorOf(scene, "shower")) : null;
    const fromSpot = (sp: { origin: V3; yaw: number }, p: V3): Vector3 => new Vector3(...toHerSpace(sp.origin, sp.yaw, p));
    // a roof terrace: where she stands at the balustrade, its top in front of her, what can be seen from there
    const railSpot = deck ? standSpot(anchorOf(scene, "rail")) : null;
    const railPlaces: RailPlaces | null = railSpot
        ? {
              top: ((a) => (a ? fromSpot(railSpot, anchorPose(a).pos) : new Vector3(0, 1.0 * U, -0.55 * U)))(anchorOf(scene, "railTop")),
              depth: 0.32 * U,
              sights: sights.map((x) => ({ name: x.name, at: fromSpot(railSpot, x.pos) })),
              target: null,
              gazing: null
          }
        : null;
    /** The space of a spot she stands at */
    const spotSpace = (at: Spot): { origin: V3; yaw: number } | null =>
        at === "shower" ? showerSpot : at === "sink" ? sinkSpot : at === "rail" ? railSpot : isUpSpot(at) ? (upSpots[at] ?? null) : null;
    /** A point of a spot's space in the room (the other way from `fromSpot`) */
    const toRoom = (sp: { origin: V3; yaw: number }, v: Vector3): Vector3 => {
        const t = sp.yaw * (Math.PI / 180);
        return new Vector3(sp.origin[0] + v.x * Math.cos(t) + v.z * Math.sin(t), sp.origin[1] + v.y, sp.origin[2] - v.x * Math.sin(t) + v.z * Math.cos(t));
    };
    /** A mark by any of its names (the washroom's small ones: the tap, its handle, the shower's mixer, her hand cream) */
    const markAt = (...names: string[]): V3 | null => {
        for (const n of names) {
            const a = scene.anchors[n];
            if (a) return anchorPose(a).pos;
        }
        return null;
    };
    // a study she gets up in (not the corner window): where she gets up beside her chair, and the spots she walks
    // to — the window, the gramophone, her violin — each a space of its own like the washroom's
    const getUpAt = scene.kind === "study" && !mini ? standSpot(anchorOf(scene, "up")) : null;
    const upSpots: Partial<Record<UpSpot, { origin: V3; yaw: number }>> = {};
    if (getUpAt) for (const sp of ["sill", "gramophone", "violin"] as const) {
        const st = standSpot(anchorOf(scene, sp));
        if (st) upSpots[sp] = st;
    }
    const upPlacesFor = (sp: { origin: V3; yaw: number } | undefined): UpPlaces => {
        const mark = (name: "sillTop" | "toneArm" | "crank" | "record" | "cabinetEdge"): Vector3 | null => {
            const a = sp ? anchorOf(scene, name) : null;
            return a && sp ? fromSpot(sp, anchorPose(a).pos) : null;
        };
        const win = sp && windowAnchor ? fromSpot(sp, anchorPose(windowAnchor).pos) : null;
        return {
            sill: mark("sillTop"),
            outside: win ? new Vector3(win.x * 30, win.y + 1.5 * U, win.z * 30) : null,
            toneArm: mark("toneArm"),
            crank: mark("crank"),
            record: mark("record"),
            edge: mark("cabinetEdge")
        };
    };
    const upPlaces = { sill: upPlacesFor(upSpots.sill), gramophone: upPlacesFor(upSpots.gramophone) };
    const brushProp = propList.find((p) => p.name === "brush") ?? null;
    let washPlaces: WashPlaces | null = null;
    const stand: StandPoser | null = sinkSpot
        ? createStandPoser(stage, (kit) => {
              const sp = sinkSpot;
              const at = (p: V3 | null): Vector3 | null => (p ? fromSpot(sp, p) : null);
              const basin = at(markAt("水池", "basin")) ?? new Vector3(0, 0.84 * U, -0.45 * U);
              const mirrorAt = mirrorMeshes.length ? fromSpot(sp, centreOf(mirrorMeshes[0]!)) : null;
              // the way the mirror faces (toward her): its thinnest way, level
              let mirrorNormal = new Vector3(0, 0, 1);
              if (mirrorMeshes.length) {
                  const m = mirrorMeshes[0]!;
                  m.computeWorldMatrix(true);
                  const e = m.getBoundingInfo().boundingBox.extendSizeWorld;
                  const c = centreOf(m);
                  const n: V3 = e.x < e.z ? [Math.sign(sp.origin[0] - c[0]) || 1, 0, 0] : [0, 0, Math.sign(sp.origin[2] - c[2]) || 1];
                  mirrorNormal = new Vector3(...toHerSpace([0, 0, 0], sp.yaw, n)).normalize();
              }
              const glass = mirrorMeshes[0]?.getBoundingInfo().boundingBox.extendSizeWorld ?? null;
              const places: WashPlaces = {
                  basin,
                  spout: at(markAt("水龙头", "tap", "spout")) ?? basin.add(new Vector3(0, 0.18 * U, -0.16 * U)),
                  valve: at(markAt("把手", "valve")) ?? basin.add(new Vector3(-0.14 * U, 0.1 * U, -0.2 * U)),
                  mirror: mirrorAt,
                  mirrorNormal,
                  mirrorHalf: glass ? [Math.max(glass.x, glass.z), glass.y] : null,
                  brush: brushProp ? fromSpot(sp, [brushProp.pivot.x, brushProp.pivot.y, brushProp.pivot.z]) : null,
                  brushLength: brushProp?.length ?? 0,
                  cream: at(markAt("护手霜", "cream")),
                  showerHead: showerSpot ? ((p) => (p ? fromSpot(showerSpot, p) : null))(markAt("花洒", "showerhead")) : null,
                  showerValve: showerSpot ? ((p) => (p ? fromSpot(showerSpot, p) : null))(markAt("淋浴开关", "shower valve")) : null
              };
              washPlaces = places;
              return washActivities(kit, places);
          })
        : railPlaces
          ? createStandPoser(stage, (kit) => railActivities(kit, railPlaces))
          : Object.keys(upSpots).length
            ? createStandPoser(stage, (kit) => ({
                  ...upActivities(kit, upPlaces),
                  // on her way between them: just on her feet (her walking motion on top, walk.ts)
                  idle: { timeline: () => ({ ...kit.base(), sway: 0 }), min: 1, ending: 0 }
              }))
            : null;
    // her toothbrush in her hand (it lies by the basin otherwise)
    const washProps = stand ? attachWashProps(stage, () => (spot === "sink" ? stand : null), brushProp) : null;
    // getting up from her desk she walks over with her own walk, made for her body (roomWalk.ts; else her walking
    // motion file; without either the room goes dark and she is there, as when she goes to bed)
    const fileWalk = async (): Promise<WalkMotion | null> => {
        const raw = state.clips.walk ? await loadVmd(stage, "study-walk", state.clips.walk) : null;
        const motion = raw ? prepareWalk(stage, raw) : null;
        return motion && { ...motion, note: `${state.clips.walk}${motion.note ? `（${motion.note}）` : ""}` };
    };
    const walkMotion = getUpAt && stand ? (ownRoomWalk(stage, "study-walk") ?? (await fileWalk())) : null;
    if (walkMotion) console.info(`[书房] 走路：${walkMotion.note}`);
    const walker: Walker | null = walkMotion ? createWalker(stage, walkMotion, U) : null;
    // her violin: off its stand and played with her own motions (without them, or without a violin, she does not play)
    const playAnim = getUpAt && stand && violinThings && state.clips.violin ? await loadVmd(stage, "study-violin", state.clips.violin) : null;
    const fiddle: Fiddle | null =
        playAnim && violinThings
            ? createFiddle(
                  stage,
                  {
                      lift: state.clips.violinUp ? await loadVmd(stage, "study-violin-up", state.clips.violinUp) : null,
                      play: playAnim,
                      lower: state.clips.violinDown ? await loadVmd(stage, "study-violin-down", state.clips.violinDown) : null
                  },
                  violinThings,
                  () => body.rotation.y
              )
            : null;
    let spot: Spot = "desk";
    const onBack = Quaternion.RotationAxis(Vector3.Right(), Math.PI / 2);
    /** In bed: on her back, turned onto her side as far as her pose says (round the length of her body) */
    const layDown = (): void => {
        if (!bed) return;
        const roll = bed.pose.roll;
        lieNode.position.set(0, bed.above(roll), 0);
        lieNode.rotationQuaternion = onBack.multiply(Quaternion.RotationAxis(Vector3.Up(), roll));
    };
    /** On her feet at the basin or in the shower: where she has stepped to and which way she has turned there */
    const placeStanding = (): void => {
        const sp = spotSpace(spot);
        if (!sp || !stand) return;
        body.position.copyFrom(toRoom(sp, stand.pose.step));
        body.rotation.y = sp.yaw * (Math.PI / 180) + stand.pose.turn;
    };
    /**
     * Behind the shower's glass: nothing of her is drawn in the room or the mirror, nor her shadow; the glass shows
     * a blur of her (steam.ts draws her for it, out of the camera's sight)
     */
    let hidden = false;
    const behindGlass = (on: boolean): void => {
        if (on === hidden) return;
        hidden = on;
        for (const m of herMeshes) m.layerMask = on ? HIDDEN_LAYER : 0x0fffffff;
        mirrors.setHer(!on);
    };
    /** Puts her at her desk (sitting), on her bed (on her back or a side, turned round her hips), or on her feet */
    const placeAt = (to: Spot): void => {
        if (isStandingSpot(to) && stand && spotSpace(to)) {
            spot = to;
            lieNode.position.set(0, 0, 0);
            lieNode.rotationQuaternion = Quaternion.Identity();
            offset.position.set(0, 0, 0);
            placeStanding();
            behindGlass(to === "shower");
        } else if (to === "bed" && bedPlace && bed) {
            behindGlass(false);
            spot = "bed";
            body.position.copyFrom(bedPlace.pos);
            body.rotation.y = bedPlace.yaw;
            layDown();
            shoes?.off(true);
            offset.position.set(0, -bed.hipY, 0);
        } else {
            behindGlass(false);
            spot = "desk";
            const t = seat.yaw * (Math.PI / 180);
            const sh = poser.shift;
            body.position.set(seat.pos[0] - (sh.x * Math.cos(t) + sh.z * Math.sin(t)), floorY, seat.pos[2] - (-sh.x * Math.sin(t) + sh.z * Math.cos(t)));
            body.rotation.y = t;
            lieNode.position.set(0, 0, 0);
            lieNode.rotationQuaternion = Quaternion.Identity();
            offset.position.set(0, 0, 0);
            shoes?.off(false);
        }
        cropSpot = spot;
        body.computeWorldMatrix(true);
    };
    placeAt(startSpot);
    propList = [...props.props.values()];

    // ---------- talking and looking at you ----------
    let attention = 0;
    let attentionUntil = 0;
    // her own clock: moves on with each frame's time (recording draws a frame far slower than it plays)
    let herClock = performance.now();
    const behavior = attachBehavior(stage, {
        clock: () => herClock,
        armPose: armPoseFor(config, herModel),
        // in bed her head turns to you in her own pose (bed.ts), not by looking at the camera; behind the shower's
        // glass she does not look out
        lookAt: () => (attention <= 0.35 || spot === "bed" || spot === "shower" ? null : spot === "sink" ? sinkLook() : camera.position),
        poseLayer: (ctx) => {
            if (spot === "bed" && bed) bed.apply(ctx);
            else if (isStandingSpot(spot) && stand) {
                stand.apply(ctx);
                // on her way over (or settling once there): her walking motion over her standing pose
                walker?.apply(ctx);
                // playing her violin: its motions over it
                fiddle?.apply(ctx);
            } else poser.apply(ctx);
        }
    });
    /**
     * At the basin, facing its mirror: you behind her, she meets your eyes in the mirror (looks at where you are in
     * it); you beside her, she turns her head to you
     */
    function sinkLook(): Vector3 {
        const cam = camera.position;
        if (!sinkSpot || !mirrorMeshes.length) return cam;
        const t = body.rotation.y;
        const ahead = new Vector3(-Math.sin(t), 0, -Math.cos(t));
        const to = cam.subtract(body.position);
        to.y = 0;
        if (Vector3.Dot(to.normalize(), ahead) > -0.35) return cam;
        const c = centreOf(mirrorMeshes[0]!);
        const n = toRoom({ origin: [0, 0, 0], yaw: sinkSpot.yaw }, washPlaces?.mirrorNormal ?? new Vector3(0, 0, 1));
        const d = Vector3.Dot(cam.subtract(new Vector3(...c)), n);
        return cam.subtract(n.scale(2 * d));
    }

    // ---------- light ----------
    // behind the shower's glass she casts no shadow on the room
    const lights = setupHerLights(stage.scene, stage, scene.lights, () => (spot === "shower" ? [] : herMeshes));
    const chestBone = stage.model!.runtimeBones.find((b) => b.name === "上半身2") ?? stage.model!.runtimeBones.find((b) => b.name === "上半身") ?? null;
    const chest = (): Vector3 => {
        const v = new Vector3();
        if (chestBone) chestBone.getWorldTranslationToRef(v);
        else v.set(0, 13, 0);
        return Vector3.TransformCoordinates(v, mesh.getWorldMatrix());
    };
    // where the room measured its grey ball, and how bright she should be where she is (Blender space)
    const probe = probeOf(scene);
    const toBlender = (v: Vector3): [number, number, number] => [-v.x / U, -v.z / U, v.y / U];
    const relight = (): void => {
        const at = chest();
        if (prefs.blend) {
            // matched to the room: her lamps as bright as its grey ball says for where she is, the picture round her the rest
            // (night's lightings brighter than the rest, as Breeze picked: lookTuning)
            const tuning = lookTuning(variant);
            const exposure = herExposure(variant, scene.lights, probe, toBlender(at), tuning);
            lights.apply(variant, prefs, at, backdrop.average, exposure, tuning);
            look.setLight(tuning.env * prefs.brightness, (exposure ?? 0.5) * tuning.fill, tuning.grade, tuning.depth);
        } else {
            // as bright as the room is round her in this lighting (her brightness setting on top)
            lights.apply(variant, { ...prefs, brightness: prefs.brightness * herLevel(scene.variants, variant) }, at, backdrop.average);
        }
        // the ambient light still lights what she holds; on her, the room's picture takes its place
        const unlit = look.lit ? herMeshes : [];
        if (stage.hemi.excludedMeshes.length !== unlit.length) stage.hemi.excludedMeshes = unlit;
        proxies.setStrength(prefs.shadow);
        proxies.setLamp(lights.lamp);
        // her things lying on the desk: lit by the room where it measured the light there (a roof terrace), not by her lamps
        let thingLamp: string | null = null;
        for (const p of props.props.values()) {
            const measured = scene.propLight.find((e) => e.name === p.node);
            if (!measured) continue;
            const light = thingLight(measured, variant?.id ?? null, scene.lights);
            props.setRoomLight(p.name, light);
            thingLamp ??= light?.lamp?.name ?? null;
        }
        // the room's own share map, when it was made for the lamp she is lit by (or the one her things are)
        const plate = view.plates.find((p) => p.variant === variant?.id);
        const forHer = !!plate?.share && plate.shareLight === lights.key;
        const forThings = !!plate?.share && thingLamp !== null && plate.shareLight === thingLamp;
        proxies.setShareMap(plate?.share && (forHer || forThings) ? toLocalUrl(join(plate.share)) : null, forHer);
        thingShare = forThings ? "map" : thingLamp !== null && lights.lamp && thingLamp === lights.key ? "hers" : null;
    };
    /** Where the share of the light of her things' lamp is known from (their shadow on the desk is as dark as that) */
    let thingShare: "map" | "hers" | null = null;
    // where she is on the screen, each frame: the room's picture round her lights her from there
    const lookHead = stage.model!.runtimeBones.find((b) => b.name === "頭" || b.name === "头") ?? null;
    const screen = new Viewport(0, 0, 1, 1);
    const headAt = new Vector3();
    const axes = { right: new Vector3(), up: new Vector3(), forward: new Vector3(), aspect: 16 / 9 };
    stage.scene.onBeforeRenderObservable.add(() => {
        if (!look.on) return;
        const tm = camera.getTransformationMatrix();
        const c = Vector3.Project(chest(), Matrix.IdentityReadOnly, tm, screen);
        const aspect = engine.getRenderWidth() / Math.max(1, engine.getRenderHeight());
        let radius = 0.3;
        if (lookHead) {
            lookHead.getWorldTranslationToRef(headAt);
            const h = Vector3.Project(Vector3.TransformCoordinates(headAt, mesh.getWorldMatrix()), Matrix.IdentityReadOnly, tm, screen);
            // her chest to her head is about a fifth of her: round her is a little over twice that
            radius = Math.min(0.8, Math.max(0.05, Math.hypot((h.x - c.x) * aspect, h.y - c.y) * 2.2));
        }
        camera.getDirectionToRef(Axis.X, axes.right);
        camera.getDirectionToRef(Axis.Y, axes.up);
        camera.getDirectionToRef(Axis.Z, axes.forward);
        axes.aspect = aspect;
        look.frame({ centre: [c.x, 1 - c.y], radius }, axes);
    });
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
    /** At the terrace's balustrade, talking: the view you were on (her face is shown while you talk), and when you last talked */
    let chatCut: StudyView | null = null;
    let lastTalk = 0;
    /** Pointing something out across the bay: the view you were on (she is watched from behind her meanwhile) */
    let pointCut: StudyView | null = null;
    let lastContext = "";
    // a washroom: she may decide to have a shower when you suggest it (or come out of it), by its name
    const washFurniture = washroom ? [...(showerSpot ? ["淋浴"] : []), "洗手台"] : null;
    /** Today's sunset on the local clock ("16:21"): the next one in golden hour, the one just gone after; null: none */
    const sunsetClock = (): string | null => {
        if (skyHold) return null;
        const now = Date.now();
        const sun = sunNow();
        const at = sun.elevation >= SUNSET_ELEVATION ? nextCrossing(now, skyPlace(), SUNSET_ELEVATION, true) : nextCrossing(now - 6 * 3_600_000, skyPlace(), SUNSET_ELEVATION, true);
        if (at === null || Math.abs(at - now) > 6 * 3_600_000) return null;
        const d = new Date(at);
        return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    };
    /** Out of doors: the light of day, the weather and what is in front of her, for the chat */
    const skyWords = (): string => {
        const sky = skyNow();
        if (!sky) return "";
        // what its picture shows (shared/sky.ts terraceWords), with today's sunset on the clock around the evening
        const sun = sunNow();
        const pointing = doing === "point" && railPlaces?.target ? `；她正指着${railPlaces.target.name}给对方看` : "";
        return `（${terraceWords({ ...sun, rain: sky.rain }, weather, sky.phase === "golden" || sky.phase === "blue" ? sunsetClock() : null)}${pointing}）`;
    };
    /** Her other rooms, for the chat (she may go there: 「去=…」) */
    const elsewhereCtx = state.elsewhere.length ? state.elsewhere.map((e) => ({ label: e.label, canDo: e.canDo })) : null;
    /** What is in this room and what she does here, for the chat (shared/roomAbout.ts) */
    const roomView = (): RoomView => ({
        kind: scene.kind,
        name: scene.name,
        things: roomThings(scene.kind, scene.name, scene.things, propNames),
        flower: flowers?.name ?? null,
        ...(bunches.length ? { flowers: bunches.map((b) => b.name) } : {}),
        // what this room lets her do (wiping the mirror and the shower count though not just now)
        canDo: [
            ...new Set(
                roomActivityNames(scene.kind)
                    .filter((a) => (a === "wipe" ? mirrorMeshes.length > 0 : a === "shower" ? !!showerSpot : isUpActivity(a) ? canGoUp(a) : canDo(a)))
                    .map((a) => activityInfo(a, scene.kind).label)
            )
        ],
        note: prefs.aboutNote
    });
    const updateContext = (force = false): void => {
        const place = studyPlaceText(scene.name, doing, clock.mode, scene.kind) + skyWords();
        if (!force && place === lastContext) return;
        lastContext = place;
        if (present || staying) api.chat.setContext({ place, furniture: washFurniture, room: roomView(), elsewhere: elsewhereCtx });
    };
    /** When she last went into the shower (performance.now()) */
    let lastShower = -Infinity;
    /** The room steamed up after her shower (0..1): the misted mirror can be wiped */
    let steam = 0;
    /** How much of the steamy picture is on screen */
    const steamLevel = (): number => {
        const t = Math.min(1, Math.max(0, steam));
        return t * t * (3 - 2 * t);
    };
    /**
     * In the corner window and while you study elsewhere she stays at her desk (in a washroom: at the basin). A
     * shower now and then, not straight after another
     */
    /** This room lets her get up for it just now (her violin: only with it and her violin motions; a new record: only
     * with music on her list), whenever she last sat down */
    const canGoUp = (a: UpActivity): boolean => {
        if (!stand || !getUpAt || mini || staying || !upSpots[UP_SPOT[a]] || (a === "violin" && !fiddle)) return false;
        return a !== "record" || state.music.length > 0;
    };
    const canDo = (a: RoomActivity): boolean => {
        if (isBedActivity(a)) return !!bedPlace && !mini && !staying;
        if (isWashActivity(a)) {
            if (!stand) return false;
            if (a === "shower") return !!showerSpot && !mini && !staying && performance.now() - lastShower > 40 * 60_000;
            if (a === "wipe") return steam > 0.35 && mirrorMeshes.length > 0;
            if (a === "brush") return !!brushProp;
            if (a === "mirror") return mirrorMeshes.length > 0;
            return true;
        }
        // the balustrade: not in the corner window, nor while you study elsewhere (it shows her bench)
        if (isRailActivity(a)) return !!railSpot && !!stand && !mini && !staying;
        // up from her desk: not in the corner window, nor while you study elsewhere; on a break whenever she likes,
        // otherwise not for a while after she last sat down again (her violin: only with it and her violin motions)
        if (isUpActivity(a)) return canGoUp(a) && (clock.mode === "break" || isUpSpot(spot) || herClock >= nextUpAt);
        return !washroom && isDeskActivity(a) && poser.can(a);
    };
    /**
     * She said in the chat she will do it now (「做=…」): what the room lets her do just now, whatever her own
     * schedule would say. Not up from her desk while you study (nor ever in the corner window); a shower not straight
     * after another; the stars only after dark
     */
    const canDoAsked = (a: RoomActivity): boolean => {
        if (isUpActivity(a)) return canGoUp(a) && clock.mode !== "focus";
        if (a === "shower") return !!showerSpot && !!stand && !mini && !staying && performance.now() - lastShower > 10 * 60_000;
        if (a === "stars") {
            const h = new Date().getHours();
            return canDo(a) && (h >= 20 || h < 5);
        }
        return canDo(a);
    };
    /**
     * Why this room can't have her do it at all, whenever you ask (null: it can, when the time is right): for the
     * 「邀请她去…」 menu and the chat (main/home.ts leaves it out), and a word when she came here for it
     */
    const cannotDo = (a: RoomActivity): string | null => {
        if (isUpActivity(a)) {
            if (!getUpAt || !stand || !upSpots[UP_SPOT[a]]) return a === "record" ? "这里没有留声机" : a === "violin" ? "这里没有小提琴" : "这里走不到窗边";
            if (a === "violin" && !violinThings) return "这里没有小提琴";
            if (a === "violin" && !state.clips.violin) return "还没选她的动作文件夹";
            if (a === "violin" && !fiddle) return "拉琴的动作读不了";
            if (a === "record" && !state.music.length) return "还没有音乐";
            return null;
        }
        if (isBedActivity(a)) return bedPlace ? null : "这里没有床";
        if (isWashActivity(a)) {
            if (!stand) return "这里没有洗手台";
            if (a === "shower") return showerSpot ? null : "这里没有淋浴";
            if (a === "brush") return brushProp ? null : "没有牙刷";
            if (a === "mirror" || a === "wipe") return mirrorMeshes.length ? null : "没有镜子";
            return null;
        }
        if (isRailActivity(a)) return railSpot && stand ? null : "这里没有栏杆";
        if (washroom || !isDeskActivity(a) || poser.can(a)) return null;
        if (a === "tea") return "桌上没有杯子";
        if (a === "read") return "桌上没有书";
        if (a === "flowers") return "没有花";
        if (a === "comb" && mirrorMeshes.length) return "没有梳子";
        return "没有镜子";
    };
    /** When she last said something about what she pointed at (performance.now()) */
    let lastSightLine = -Infinity;
    /** Something to point out across the bay: one she has not just pointed at */
    const pickSight = (): RailSight | null => {
        const list = (railPlaces?.sights ?? []).filter((x) => x.name !== "海" && x.name !== "小城" && x.name !== railPlaces?.target?.name);
        return list.length ? list[Math.floor(Math.random() * list.length)]! : (railPlaces?.target ?? null);
    };
    /**
     * Watching her point across the bay: from beside her (on her left) what she points at, all of it to her right,
     * turns her back to you and hides her arm; a view from behind her shows her arm out toward it. null: none
     */
    const pointView = (): StudyView | null => {
        const rail = anchorOf(scene, "rail");
        const top = anchorOf(scene, "railTop");
        if (!rail || !top) return null;
        const a = anchorPose(rail).pos;
        const b = anchorPose(top).pos;
        const f = [b[0] - a[0], b[2] - a[2]];
        const fl = Math.hypot(f[0]!, f[1]!) || 1;
        const behind = scene.views.filter((v) => {
            const fw = cameraPose(v.camera).forward;
            return (fw[0] * f[0]! + fw[2] * f[1]!) / fl > 0.4;
        });
        return behind.length ? viewFor(behind, spotBody("rail"), null) : null;
    };
    // her flowers: the ones she has picked go in when she sees to them (摆花): in the dark between two spots, at once
    // if you are not watching, else the room goes dark a moment (she fetched them)
    const flowersDue = (): number => {
        const i = bunchFor(bunches.map((b) => b.name), flowerPick?.kind ?? null);
        return i >= 0 && bunches[i] !== flowers ? i : -1;
    };
    const putFlowers = (i: number): void => {
        flowers = showBunch(bunches, i);
        placeFlowers();
        updateContext(true);
    };
    const tendFlowers = (): void => {
        const i = flowersDue();
        if (i < 0) return;
        if (cutting || !present || mini) return putFlowers(i);
        fade.classList.add("on");
        window.setTimeout(() => {
            putFlowers(i);
            if (!leaving && !moving) fade.classList.remove("on");
        }, 700);
    };
    const begin = (a: RoomActivity, seconds: number): void => {
        // (what she picked may have changed since: asked each time, used the next time she sees to them)
        if (bunches.length > 1) void api.chat.flowers().then((p) => (flowerPick = p)).catch(() => {});
        if (a === "flowers") tendFlowers();
        if (pointCut && a !== "point") {
            const back = pointCut;
            pointCut = null;
            if (spot === "rail" && !chatCut) void showView(back, 1200);
        }
        doing = a;
        if (isBedActivity(a)) bed!.start(a, seconds);
        else if (isRailActivity(a)) {
            if (a === "point" && railPlaces) {
                railPlaces.target = pickSight();
                const name = railPlaces.target?.name ?? "";
                const dark = sunNow().elevation < -2;
                const from = present && !mini && !moving && !chatCut && spot === "rail" ? pointView() : null;
                if (from && from !== view) {
                    pointCut = pointCut ?? view;
                    void showView(from, 900);
                }
                if (SIGHTS_WITH_LINES.has(name) && performance.now() - lastSightLine > 4 * 60_000 && Math.random() < 0.6) {
                    lastSightLine = performance.now();
                    window.setTimeout(() => {
                        if (doing === "point") react({ kind: "sight", name, dark });
                    }, 2800);
                }
            }
            stand!.start(a, seconds);
        } else if (isUpActivity(a)) {
            stand!.start(a, seconds);
            if (a === "violin") fiddle?.start(stand!.length);
        }
        else if (isWashActivity(a)) {
            stand!.start(a, seconds);
            if (a === "shower") {
                lastShower = performance.now();
                // now and then she sings, once the water has run a while
                singAt = Math.random() < 0.6 ? lastShower + (20 + Math.random() * 50) * 1000 : 0;
            }
        } else poser.start(a, seconds);
        api.home.studyActivity(a);
        recent.push(a);
        if (recent.length > 6) recent.shift();
        updateContext();
        if (ready) updateVariant(a === "sleep" ? 5000 : 2500);
        if (api.debug) console.info(`[书房] ${activityInfo(a, scene.kind).label}，${Math.round(isBedActivity(a) ? bed!.length : isWashActivity(a) || isRailActivity(a) || isUpActivity(a) ? stand!.length : poser.length)} 秒`);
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
                view = cutsToHer ? viewAt(spot, view) : view;
                chatCut = null;
                pointCut = null;
                cutting = true;
                then();
                cutting = false;
                if (spot === "bed") {
                    bed!.update(0);
                    layDown();
                } else if (isStandingSpot(spot) && stand) {
                    stand.update(0);
                    placeStanding();
                } else poser.update(0);
                physicsReset = 2;
                void showView(view, 0);
                // stay dark while her hair and clothes settle from where they start (lying down they fall a
                // long way: her sash flies up for a second or two)
                window.setTimeout(
                    () => {
                        if (!leaving) fade.classList.remove("on");
                        moving = false;
                    },
                    dark ? (spot === "bed" ? 1500 : 600) : 0
                );
            },
            dark ? 700 : 0
        );
    };
    // ---------- up from her desk: walking over (the study) ----------
    /** When (her clock) she may get up again of her own accord: 10–20 minutes after she sat down (a break: any time) */
    let nextUpAt = herClock + (10 + Math.random() * 10) * 60_000;
    /** On her way: where to and what she does there; `done` once there (sitting down again in the dark) */
    let walkingTo: { to: Spot; then: () => void; done: boolean } | null = null;
    /** The view she got up in: back to it when she sits down again */
    let upFrom: StudyView | null = null;
    /** The marked turns of her way from her desk to each spot ("路·唱片机·1" …) */
    const UP_MARK: Record<UpSpot, string> = { sill: ANCHORS.sill[0], gramophone: ANCHORS.gramophone[0], violin: ANCHORS.violin[0] };
    /** Her way on the floor from where she gets up beside her chair to a spot */
    const wayTo = (at: UpSpot): Vector3[] => {
        const end = upSpots[at]!.origin;
        return [getUpAt!.origin, ...routeOf(scene, UP_MARK[at]), end].map((p) => new Vector3(p[0], floorY, p[2]));
    };
    const canWalk = (from: Spot, to: Spot): boolean =>
        !!walker && !!getUpAt && present && !mini && ((from === "desk" && isUpSpot(to) && !!upSpots[to]) || (isUpSpot(from) && (to === "desk" || (isUpSpot(to) && !!upSpots[to]))));
    const chestOn = (p: Vector3): V3 => [p.x, p.y + 1.25 * U, p.z];
    /** A view that shows where she is going and as much of her way there as it can (else the one that shows the end) */
    const viewForWay = (points: Vector3[], current: StudyView): StudyView => {
        const end = chestOn(points[points.length - 1]!);
        const all = viewFor(scene.views, [end, ...points.slice(0, -1).map(chestOn)], current);
        return all && all !== current ? all : (viewFor(scene.views, [end, [end[0] + 0.25 * U, end[1], end[2]], [end[0] - 0.25 * U, end[1], end[2]]], current) ?? current);
    };
    const placeWalking = (): void => {
        if (!walker) return;
        body.position.copyFrom(walker.position);
        body.rotation.y = walker.yaw;
    };
    /** Sitting down at her desk again (in the dark): the view she got up in, and a while before she gets up again */
    const sitDown = (then: () => void): (() => void) => () => {
        walkingTo = null;
        if (upFrom) view = upFrom;
        upFrom = null;
        nextUpAt = herClock + (10 + Math.random() * 10) * 60_000;
        then();
    };
    /**
     * Walks over: up from her desk (the room goes dark while she gets up, then she is on her feet beside her chair,
     * setting off), from one spot to another, or back to her desk (she sits down in the dark at the end)
     */
    const walkTo = (to: Spot, then: () => void): void => {
        const from = spot;
        const points =
            from === "desk" ? wayTo(to as UpSpot) : to === "desk" ? wayTo(from as UpSpot).reverse() : [...wayTo(from as UpSpot).reverse(), ...wayTo(to as UpSpot)];
        const endYaw = ((to === "desk" ? getUpAt!.yaw : upSpots[to as UpSpot]!.yaw) * Math.PI) / 180;
        const setOff = (fromYaw: number): void => {
            stand!.start("idle", 1e6);
            walker!.start(points, fromYaw, endYaw);
            walkingTo = { to, then, done: false };
            walker!.update(0);
            stand!.update(0);
            placeWalking();
        };
        const p0 = points[0]!;
        const p1 = points.find((p) => Vector3.Distance(p, p0) > 0.05 * U) ?? p0;
        if (from !== "desk") {
            // on her feet already: she turns and goes (the view cuts if it does not show where she is going)
            setOff(body.rotation.y);
            if (isUpSpot(to)) spot = to;
            const v = viewForWay(points, view);
            if (v !== view) {
                view = v;
                void showView(v, 900);
            }
            return;
        }
        moving = true;
        const dark = present && !mini;
        if (dark) fade.classList.add("on");
        window.setTimeout(
            () => {
                upFrom = view;
                placeAt(to);
                setOff(yawToward(p1.x - p0.x, p1.z - p0.z));
                view = viewForWay(points, view);
                chatCut = null;
                physicsReset = 2;
                void showView(view, 0);
                window.setTimeout(
                    () => {
                        if (!leaving) fade.classList.remove("on");
                        moving = false;
                    },
                    dark ? 600 : 0
                );
            },
            dark ? 700 : 0
        );
    };
    /** There: what she came for, or (back beside her chair) sitting down in the dark */
    const walkDone = (): void => {
        const w = walkingTo!;
        w.done = true;
        if (w.to === "desk") moveTo("desk", sitDown(w.then));
        else {
            walkingTo = null;
            spot = w.to;
            w.then();
        }
    };
    const startActivity = (a: RoomActivity, seconds = activitySeconds(a)): void => {
        if (moving || walkingTo) return;
        // (asked for something else while she plays: her violin back on its stand)
        if (fiddle && fiddle.phase !== "off") fiddle.stop();
        const to = spotOf(a);
        const then = (): void => begin(a, seconds);
        if (to === spot || (to === "bed" && !bedPlace)) begin(isBedActivity(a) && !bedPlace ? "write" : a, seconds);
        else if (canWalk(spot, to)) walkTo(to, then);
        else if (to === "desk" && upFrom) moveTo(to, sitDown(then));
        else if (isUpSpot(to) && !cutsToHer) {
            // without her walking motion (or you not here): there in the dark, in a view that shows her there
            const from = spot === "desk" ? view : upFrom;
            moveTo(to, () => {
                upFrom = from;
                view = viewAt(to, view);
                then();
            });
        } else moveTo(to, then);
    };
    // at the end of something she did she may move on to another room (shared/whereabouts.ts); else the next thing here
    const nextActivity = (): void => {
        const pick = (): void => startActivity(pickActivity<RoomActivity>(new Date().getHours(), clock.mode, recent, canDo, Math.random, scene.kind));
        if (place) place.next(pick);
        else pick();
    };
    /** What she came here for, when the room has it but she does not start where it is done: once the room is up */
    let firstThing: RoomActivity | null = null;
    const askedHere = asked && roomActivityNames(scene.kind).includes(asked) && canDoAsked(asked) ? asked : null;
    if (askedHere && spotOf(askedHere) === startSpot && (startSpot !== "bed" || !!bedPlace)) begin(askedHere, activitySeconds(askedHere));
    else {
        if (startInBed && bedPlace) begin("lie", 60 + Math.random() * 60);
        else if (washroom && stand) begin(mirrorMeshes.length ? "tidy" : "wash", 18 + Math.random() * 10);
        else if (deck && stand) begin("gaze", 40 + Math.random() * 40);
        else begin("write", 40 + Math.random() * 60);
        firstThing = askedHere;
    }
    poser.update(0);
    bed?.update(0);
    if (stand) {
        stand.update(0);
        placeStanding();
    }

    // ---------- talking ----------
    const voice = new VoicePlayer();
    reportSpeaking(voice, (on) => api.voice.speaking(on));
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
        restingFace: () => moodFace.resting(),
        source: "home"
    });
    // between sentences her face follows the mood she is in
    const moodFace = followMood(api, (e) => behavior.setEmotion(e), () => chatUi.talking());
    let lastInput = performance.now();
    const noteInput = (): void => {
        lastInput = performance.now();
        document.body.classList.remove("idle-ui");
    };
    $<HTMLInputElement>("chat-text").addEventListener("focus", noteInput);
    $<HTMLInputElement>("chat-text").addEventListener("keydown", noteInput);
    const lookAtYou = (ms: number): void => {
        // on her own clock: a recording draws its frames far slower than they play
        attentionUntil = Math.max(attentionUntil, herClock + ms);
    };
    // her pre-made lines; no talking in a room you are not looking at (the end of focus time while you are on another
    // desktop), nor in the corner window
    const presets = attachPresets({
        api,
        voice,
        place: "study",
        say: (text) => chatUi.say(text),
        sayPart: (text, hold) => chatUi.sayPart(text, hold),
        talking: () => !present || mini || chatUi.talking(),
        // your focus time, or something she is in the middle of (writing a score, reading, brushing her teeth; having
        // tea or looking at the sea only half the time): 「她正忙」
        busy: () => clock.mode === "focus" || spot === "shower" || (spot !== "bed" && Math.random() < (BUSY_ACTIVITIES[doing] ?? 0)),
        // in focus time her 「专心一点」 lines; otherwise her own lines for what she is doing
        activity: () => (clock.mode === "focus" ? null : doing),
        face: (e) => behavior.setEmotion(e),
        rest: () => behavior.setEmotion(moodFace.resting()),
        action: (a) => actor.doAction(a),
        tilt: () => behavior.poke(),
        turnAway: () => actor.doAction("别过脸")
    });
    // ---------- her other rooms: she moves on by herself, you invite her (shared/whereabouts.ts) ----------
    const place = state.herPlace
        ? attachWhereabouts({
              api,
              elsewhere: state.elsewhere,
              on: state.herPlace,
              presets,
              voice,
              talking: () => chatUi.talking(),
              fade,
              free: () => present && !mini && !staying && !leaving && clock.mode === "free" && doing !== "sleep" && spot !== "shower" && !moving && !walkingTo,
              inShower: () => spot === "shower",
              asleep: () => doing === "sleep",
              busy: () => spot === "shower" || (BUSY_ACTIVITIES[doing] ?? 0) >= 0.5,
              focusing: () => clock.mode === "focus",
              kind: scene.kind,
              doHere: (label) => {
                  const a = roomActivityNames(scene.kind).find((x) => activityInfo(x, scene.kind).label === label);
                  if (!a || a === doing || moving || walkingTo || !canDoAsked(a)) return false;
                  startActivity(a);
                  return true;
              },
              lookAtYou,
              goingDark: () => {
                  sound.setParts({ room: false, her: false }, 900);
                  water?.setOn(false);
              },
              stayed: () => {
                  sound.setParts({ room: true, her: true }, 900);
                  water?.setOn(present);
              }
          })
        : null;
    // ---------- the sun going down (her terrace) ----------
    // The page tells the main process the sky it shows; there it is matched with you looking at it, and the moment the
    // sun goes into the sea with you there comes back here for her to say a word (shared/sunset.ts)
    /**
     * Her terrace as the sun goes down, coming in or leaving: golden hour (it is about to set), or coming in in the
     * blue hour after it set (too late to see it). Not in the rain: there is no sun to see
     */
    function eveningZone(coming: boolean): EveningZone | null {
        if (!deck || !outdoors) return null;
        const sky = skyNow();
        const sun = sunNow();
        if (sky?.rain || sun.rising || sun.elevation > EVENING_TOP) return null;
        if (sun.elevation >= SUNSET_ELEVATION) return "deck_golden";
        return coming && sun.elevation >= EVENING_BOTTOM ? "deck_late" : null;
    }
    const reportSky = (): void => {
        if (!outdoors || mini) return;
        const sun = sunNow();
        api.home.skyNow({ elevation: sun.elevation, rising: sun.rising, rain: !!skyNow()?.rain });
    };
    if (outdoors && !mini) {
        reportSky();
        window.setInterval(reportSky, 15_000);
    }
    api.home.onSunset(({ zone }) => {
        // talking with her just then: she says nothing over it (the chat knows where she is)
        if (chatUi.talking()) return;
        react({ kind: "sunset", zone });
    });
    function react(what: Happening): void {
        if (!present || mini) return;
        lookAtYou(3500);
        void presets.react(what);
    }
    /** Asleep, she wakes when you talk to her or touch her: still lying there, her eyes opening */
    const wake = (say: boolean): void => {
        if (doing !== "sleep") return;
        startActivity("lie", 60 + Math.random() * 60);
        if (say) window.setTimeout(() => react({ kind: "woken" }), 1400);
    };
    /**
     * You come in: asleep she sleeps on; awake in bed, in the shower, or wherever she is in the room, a line for it.
     * `carried`: you carried her in through the room's door from the desktop, and she says that instead
     */
    const arrive = (carried = false): void => {
        if (doing === "sleep") return;
        if (carried) return react({ kind: "carried", zone: scene.kind });
        react({ kind: "arrive", zone: spot === "bed" ? "bed" : spot === "shower" ? "shower" : (eveningZone(true) ?? scene.kind) });
    };
    api.chat.onEvent((e) => {
        place?.chat(e);
        if (e.type === "start") voice.stop();
        if (e.type === "user") {
            noteInput();
            wake(false);
        }
        if (e.type === "start" || e.type === "sentence" || e.type === "user") {
            lookAtYou(4000);
            cutToFace();
        }
        // a washroom: she said she will have a shower (her own choice, when you suggested it), or come out of it
        if (e.type === "sentence" && e.goTo && washroom && stand && !mini) {
            if (e.goTo === "淋浴" && spot !== "shower" && showerSpot && !staying && performance.now() - lastShower > 10 * 60_000) {
                window.setTimeout(() => {
                    if (spot !== "shower" && !moving) startActivity("shower");
                }, 2500);
            } else if (e.goTo === "洗手台" && spot === "shower") stand.wrapUp();
        }
        // she said she will go and do something here now (「做=…」, by its name in what she is told she does here):
        // once she has said it, if the room lets her just now
        if (e.type === "sentence" && e.doIt && !e.goRoom && present && !mini && !staying) {
            const a = roomActivityNames(scene.kind).find((x) => activityInfo(x, scene.kind).label === e.doIt);
            if (a && a !== doing && canDoAsked(a)) {
                window.setTimeout(() => {
                    if (doing !== a && !moving && !walkingTo && !leaving && present && canDoAsked(a)) startActivity(a);
                }, 2500);
            }
        }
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
    // a washroom's water (made as it plays) and her songs in the shower; in the corner window the water too, as
    // quiet as her other sounds there (her songs only in the room itself)
    const water = washroom ? createWaterSounds(soundLevels, mini ? 0.6 : 1, { shower: (scene.sounds?.her.shower ?? []).map(join) }) : null;
    water?.setSongs(mini ? [] : state.songs);
    water?.setOn(true);
    /** When she starts singing in the shower (performance.now()), or 0 */
    let singAt = 0;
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
    const touchBody = TouchBody.of(stage.model);
    // a washroom's misted mirror: drag over it to wipe the mist off (the room steamy after her shower)
    let wiping = false;
    const wipeAt = (e: PointerEvent): boolean => {
        if (!washroom || steamLevel() < 0.15) return false;
        const r = canvas.getBoundingClientRect();
        const k = engine.getRenderWidth() / Math.max(1, r.width);
        const at = mirrors.glassAt((e.clientX - r.left) * k, (e.clientY - r.top) * k);
        if (!at) return false;
        mirrors.stroke(at, 0.75 * (stand?.kit.s ?? 1));
        return true;
    };
    canvas.addEventListener("pointermove", (e) => {
        if (wiping && !wipeAt(e)) mirrors.stroke(null, 0);
    });
    const endWipe = (): void => {
        if (!wiping) return;
        wiping = false;
        mirrors.stroke(null, 0);
    };
    canvas.addEventListener("pointerup", endWipe);
    canvas.addEventListener("pointerleave", endWipe);
    canvas.addEventListener("pointerdown", (e) => {
        if (mini) return;
        noteInput();
        // behind the shower's glass there is nothing of her to touch
        if (spot === "shower") return;
        const r = canvas.getBoundingClientRect();
        const k = engine.getRenderWidth() / Math.max(1, r.width);
        // her, or the cup or book in her hands
        const inHand = heldProp();
        const hit = stage.scene.pick((e.clientX - r.left) * k, (e.clientY - r.top) * k, (m) => herSet.has(m) || (!!inHand && inHand.meshes.includes(m)));
        if (!hit?.hit) {
            wiping = wipeAt(e);
            return;
        }
        if (doing === "sleep") return wake(true);
        if (spot === "bed") {
            behavior.poke();
            api.chat.notePoke();
            return react({ kind: "bed_poke" });
        }
        // dozing at her desk: you wake her
        if (spot === "desk" && doing === "nap") {
            api.chat.notePoke();
            poser.wrapUp();
            return void window.setTimeout(() => react({ kind: "woken" }), 900);
        }
        if (inHand && hit.pickedMesh && inHand.meshes.includes(hit.pickedMesh)) return react({ kind: "poke", zone: "held", item: inHand.item });
        // the same point and camera the pick above used
        react({ kind: "poke", zone: zoneAt(stage, touchBody, (e.clientX - r.left) * k, (e.clientY - r.top) * k, stage.scene.activeCamera ?? stage.camera) });
    });
    /** The cup (having tea) or the book (reading) she is holding now */
    function heldProp(): { item: HeldItem; meshes: AbstractMesh[] } | null {
        // in bed her things are back on the table (and a washroom has none of them)
        const name = spot !== "desk" ? null : poser.activity === "tea" ? "cup" : poser.activity === "read" ? "book" : null;
        const prop = name ? propList.find((p) => p.name === name) : undefined;
        return prop && name ? { item: name, meshes: prop.meshes } : null;
    }

    // ---------- studying together ----------
    let focusUntil: number | null = null;
    let pausedLeft: number | null = null;
    /** The focus time's whole length (ms; counting up: the most it can run) */
    let focusTotal: number | null = null;
    let focusOpen = false;
    let runningOpen = false;
    let studied: StudyRecord = EMPTY_STUDY_RECORD;
    /** Draws what you have studied in the picker (set up with the picker, below) */
    let showRecord = (): void => undefined;
    const timer = $("timer");
    const timerPause = $<HTMLButtonElement>("timer-pause");
    const timerLabel = $("timer-label");
    const timerTime = $("timer-time");
    const timerBtn = $<HTMLButtonElement>("timer-btn");
    const focusBtn = $("btn-focus");
    const miniTime = $("mini-time");
    const onClock = (event: ClockEvent): void => {
        if (!event) return;
        // a bell from the study you are in or studying in (not from the corner window too)
        const ring = prefs.bells && !mini && (present || staying);
        if (event === "focus-start") {
            react({ kind: "focus", event: "focus_start" });
            if (ring) sound.bell("start");
            // she gets on with her own work (asleep she sleeps on)
            if (spot === "bed") {
                if (doing !== "sleep") bed!.wrapUp();
            } else if (poser.activity !== "write" && poser.activity !== "read") poser.wrapUp();
        } else if (event === "focus-end") {
            react({ kind: "focus", event: "focus_end" });
            if (ring) sound.bell("end");
            if (spot === "desk") poser.wrapUp();
        } else if (event === "focus-stopped") react({ kind: "focus", event: runningOpen ? "focus_done_open" : "focus_stop" });
        else if (event === "break-end") {
            react({ kind: "focus", event: "break_end" });
            if (ring) sound.bell("break-end");
        }
        // what you have studied today, once a focus is over
        if ((event === "focus-end" || event === "focus-stopped") && present && !mini) {
            window.setTimeout(() => void api.life.status().then((st) => st.studied.today >= 60 && toast(`今天一起学了 ${studiedText(st.studied.today)}`, 3200)), 1500);
        }
        updateContext();
    };
    const tickClock = (): void => {
        const next = stepClock(clock, focusUntil, Date.now(), prefs.breakSeconds / 60, pausedLeft);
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
        // counting up: how long so far; otherwise how long is left
        const focusText = (): string =>
            focusOpen && focusTotal !== null ? clockText(focusTotal - (clock.focusUntil! - now), true) : clockText(clock.focusUntil! - now);
        if (clock.mode === "focus" && clock.focusUntil) {
            timerLabel.textContent = paused ? "暂停" : focusOpen ? "正计时" : "专注";
            timerTime.textContent = focusText();
            timerBtn.textContent = "结束";
        } else if (clock.mode === "break" && clock.breakUntil) {
            timerLabel.textContent = "休息";
            timerTime.textContent = clockText(clock.breakUntil - now);
            timerBtn.textContent = "再来一轮";
        } else {
            timerLabel.textContent = "一起学习";
            timerTime.textContent = prefs.countUp ? "正计时" : lengthText(prefs.focusSeconds);
            timerBtn.textContent = "开始";
        }
        if (mini) {
            const until = clock.mode === "focus" ? clock.focusUntil : clock.mode === "break" ? clock.breakUntil : null;
            miniTime.classList.toggle("break", clock.mode === "break");
            miniTime.classList.toggle("paused", paused);
            const label = paused ? "暂停" : clock.mode === "focus" ? (focusOpen ? "正计时" : "专注") : "休息";
            miniTime.innerHTML = until ? `<span class="label">${label}</span>${clock.mode === "focus" ? focusText() : clockText(until - now)}` : "";
            miniPause.innerHTML = paused ? ICON_PLAY : ICON_PAUSE;
            miniPause.title = paused ? "继续" : "暂停";
            for (const b of [miniPause, miniRestart, miniMore]) b.hidden = clock.mode !== "focus";
            // counting up has no set length to add to
            if (focusOpen) miniMore.hidden = true;
        }
    };
    const miniPause = $<HTMLButtonElement>("mini-pause");
    const miniRestart = $<HTMLButtonElement>("mini-restart");
    const miniMore = $<HTMLButtonElement>("mini-more");
    const applyLife = (st: LifeStatus): void => {
        focusUntil = st.focusUntil ? Date.parse(st.focusUntil) : null;
        pausedLeft = st.focusPausedLeft;
        focusTotal = st.focusTotal ?? null;
        focusOpen = !!st.focusOpen;
        // the kind of the focus that ran, for when it is over
        if (st.focusUntil) runningOpen = focusOpen;
        studied = st.studied ?? EMPTY_STUDY_RECORD;
        tickClock();
        if ($("timer-pick").classList.contains("show")) showRecord();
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
        else if (prefs.countUp) void api.life.focus(0, true);
        else void api.life.focus(prefs.focusSeconds / 60);
    };
    timerBtn.addEventListener("click", toggleFocus);
    focusBtn.addEventListener("click", toggleFocus);
    window.setInterval(tickClock, 1000);

    // ---------- the hour changes the light ----------
    const showView = async (v: StudyView, ms = 1800): Promise<void> => {
        view = v;
        const file = plateFor(v);
        void steamLayer?.show(steamyFor(v));
        fx?.showLights(lightsFor(v), ms);
        if (file) await backdrop.show(file, ms);
        fitView();
        look.setPicture(backdrop.source);
        relight();
    };
    /** The lighting for the hour, or the lamps out while she sleeps (a bedroom that has that lighting) */
    function updateVariant(fadeMs = 6000): void {
        const ms = cutting ? 0 : fadeMs;
        const held = variantHold ? (scene.variants.find((x) => x.id === variantHold) ?? null) : null;
        const next = held ?? variantFor(scene.variants, new Date().getHours(), doing === "sleep", false, skyNow(), rainNow());
        if (next?.id === variant?.id) return;
        variant = next;
        sound.setVariant(next, ms);
        // the mixer shows the new time of day's levels
        if ($("mixer-panel").classList.contains("show")) $("mixer-panel").dispatchEvent(new Event("study:variant"));
        // her light turns over halfway through the room's fade, not with a jump after it
        window.setTimeout(relight, ms / 2);
        void showView(view, ms);
    }
    window.setInterval(() => updateVariant(6000), 60_000);

    // ---------- the roof terrace: the real weather, her face while you talk, a glance your way ----------
    const fetchWeather = async (): Promise<void> => {
        const had = weather;
        weather = (outdoors || rainyRoom) && prefs.weather ? await api.home.skyWeather(skyPlace()).catch(() => null) : null;
        if (had?.code !== weather?.code) updateVariant(6000);
        updateContext();
    };
    if (outdoors || rainyRoom) {
        void fetchWeather();
        window.setInterval(() => void fetchWeather(), 15 * 60_000);
        // the light of day changes what she sees (the chat is told)
        window.setInterval(() => updateContext(), 60_000);
    }
    /** Where talking to her cuts to a view of her face: at the balustrade, or at the desk in a study */
    const faceSpot = (): boolean => (deck ? spot === "rail" : scene.kind === "study" && spot === "desk");
    /** Talking to her there: the view of her face (the one you chose comes back once you have stopped a while) */
    function cutToFace(): void {
        lastTalk = performance.now();
        if (mini || moving || !faceSpot() || chatCut) return;
        // where she really is (leaning over the coping her chest and head are well in front of her mark)
        const c = chest();
        // indoors, only a view from in front of her (her face, not the back of her chair)
        const m = mesh.getWorldMatrix().m;
        const ahead = new Vector3(-m[8]!, -m[9]!, -m[10]!).normalize();
        const facing = deck
            ? scene.views
            : scene.views.filter((v) => {
                  const to = Vector3.FromArray(cameraPose(v.camera).pos).subtract(c);
                  return Vector3.Dot(to.normalize(), ahead) > 0.25;
              });
        const close = viewFor(facing, [[c.x, c.y + 0.3 * U, c.z], c.asArray() as V3], null);
        if (!close || close === view) return;
        // pointing, watched from behind her: to her face, and from there back to the view you were on
        chatCut = pointCut ?? view;
        pointCut = null;
        void showView(close, 900);
    }
    if (deck || scene.kind === "study") {
        window.setInterval(() => {
            if (!present || mini) return;
            if (chatCut && !chatUi.talking() && performance.now() - lastTalk > 25_000 && !moving) {
                const back = chatCut;
                chatCut = null;
                if (faceSpot()) void showView(back, 1500);
            }
            // looking out, now and then she glances at you
            if (spot === "rail" && doing === "gaze" && !chatUi.talking() && Math.random() < 0.07) lookAtYou(1800 + Math.random() * 1500);
        }, 5000);
    }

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
    // what she wears in this room: another model loads her again, in the dark (the page starts again with her in it)
    let changing = false;
    const changeClothes = (): void => {
        if (changing) return;
        changing = true;
        panel.classList.remove("show");
        toast("她去换衣服……", 1500);
        fade.classList.add("on");
        markChanging();
        window.setTimeout(() => location.reload(), 700);
    };
    const wearBox = mini
        ? null
        : setupWearBox({
              box: $("wear-box"),
              wear: state.wear,
              stage,
              parts: herParts,
              api: api.home,
              roomWord: ROOM_KINDS[scene.kind].label,
              changeClothes
          });
    api.home.onWearChanged((changed) => {
        if (changed) changeClothes();
    });
    api.home.onWearParts(() => {
        toggleSettings(true);
        wearBox?.reveal();
    });
    // out of doors: the place the sky follows (the sun worked out here; its weather asked for only when you tick it);
    // a study with rainy days: where its weather comes from, or rain / no rain
    if (outdoors || rainyRoom) {
        $("sky-settings").hidden = false;
        if (rainyRoom) {
            $("sky-settings").querySelector("h4")!.textContent = "窗外的天气";
            $("rain-settings").hidden = false;
            const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("#rain-seg button"));
            const mark = (): void => buttons.forEach((b) => b.classList.toggle("on", b.dataset["rain"] === prefs.rain));
            mark();
            for (const b of buttons)
                b.addEventListener("click", () => {
                    savePrefs({ rain: b.dataset["rain"] as StudyRain });
                    mark();
                    updateVariant(4000);
                });
        }
        const city = $<HTMLInputElement>("sky-city");
        const results = $<HTMLSelectElement>("sky-results");
        const status = $("sky-status");
        const weatherBox = $<HTMLInputElement>("sky-weather");
        let found: SkyPlace[] = [];
        const showPlace = (): void => {
            const p = skyPlace();
            const sun = sunNow();
            status.textContent = `${prefs.place ? `跟着${p.name || "你选的地方"}` : `没选城市：按你的时区${p.name ? `（${p.name}）` : ""}`}，现在是${SKY_PHASE_WORDS[sun.phase]}${weather ? `，${weatherWords(weather)}` : ""}。`;
        };
        city.value = prefs.place?.name ?? "";
        weatherBox.checked = prefs.weather;
        showPlace();
        const use = (p: SkyPlace | null): void => {
            savePrefs({ place: p });
            townAt = -Infinity;
            updateVariant(4000);
            void fetchWeather().then(showPlace);
            showPlace();
        };
        const find = async (): Promise<void> => {
            const name = city.value.trim();
            if (!name) return use(null);
            status.textContent = "找……";
            const list = await api.home.skyFind(name);
            found = list;
            $("sky-results-row").hidden = list.length < 2;
            results.replaceChildren(...list.map((p, i) => new Option([p.name, p.admin, p.country].filter(Boolean).join("，"), String(i))));
            if (!list.length) {
                status.textContent = "没找到这个地方（要联网）。";
                return;
            }
            use({ name: list[0]!.name, lat: list[0]!.lat, lon: list[0]!.lon });
        };
        $("sky-find").addEventListener("click", () => void find());
        city.addEventListener("keydown", (e) => {
            if (e.key === "Enter") void find();
        });
        results.addEventListener("change", () => {
            const p = found[Number(results.value)];
            if (p) use({ name: p.name, lat: p.lat, lon: p.lon });
        });
        weatherBox.addEventListener("change", () => {
            savePrefs({ weather: weatherBox.checked });
            void fetchWeather().then(showPlace);
        });
    }
    const blendBox = $<HTMLInputElement>("set-blend");
    blendBox.checked = prefs.blend;
    blendBox.addEventListener("change", () => {
        savePrefs({ blend: blendBox.checked });
        look.setOn(blendBox.checked);
        relight();
    });
    // what you want her to know about this room (she is told it with the rest of the room)
    const aboutBox = $<HTMLTextAreaElement>("set-about");
    aboutBox.value = prefs.aboutNote;
    aboutBox.addEventListener("change", () => {
        savePrefs({ aboutNote: aboutBox.value.trim().slice(0, 300) });
        updateContext(true);
    });
    const filmBox = $<HTMLInputElement>("set-film");
    filmBox.checked = prefs.film;
    filmBox.addEventListener("change", () => {
        savePrefs({ film: filmBox.checked });
        film.setOn(filmBox.checked);
    });
    // ---------- how long: click the time on the timer ----------
    // counting down (hours, minutes, seconds on wheels, or one of the usual lengths) or counting up; the break; a
    // bell; and what you have studied
    const timerPick = $("timer-pick");
    const focusWheels = {
        h: makeWheel(4, "时", () => fromWheels(), 1),
        m: makeWheel(59, "分", () => fromWheels()),
        s: makeWheel(59, "秒", () => fromWheels())
    };
    const breakWheels = {
        m: makeWheel(60, "分", () => fromBreakWheels()),
        s: makeWheel(59, "秒", () => fromBreakWheels())
    };
    $("pick-focus-wheels").append(focusWheels.h.el, focusWheels.m.el, focusWheels.s.el);
    $("pick-break-wheels").append(breakWheels.m.el, breakWheels.s.el);
    const setFocusLength = (seconds: number, wheels = true): void => {
        // a minute at least, four hours at most
        savePrefs({ focusSeconds: Math.max(60, Math.min(4 * 3600, Math.round(seconds))) });
        showPick(wheels);
        tickClock();
    };
    const setBreakLength = (seconds: number, wheels = true): void => {
        savePrefs({ breakSeconds: Math.max(0, Math.min(3600, Math.round(seconds))) });
        showPick(wheels);
        tickClock();
    };
    function fromWheels(): void {
        setFocusLength(focusWheels.h.get() * 3600 + focusWheels.m.get() * 60 + focusWheels.s.get(), false);
        // past what a wheel can say (4 hours and more, or under a minute): show what it became
        const t = prefs.focusSeconds;
        if (focusWheels.h.get() * 3600 + focusWheels.m.get() * 60 + focusWheels.s.get() !== t) setWheels(true);
    }
    function fromBreakWheels(): void {
        setBreakLength(breakWheels.m.get() * 60 + breakWheels.s.get(), false);
        if (breakWheels.m.get() * 60 + breakWheels.s.get() !== prefs.breakSeconds) setWheels(true);
    }
    const setWheels = (smooth = false): void => {
        const f = prefs.focusSeconds;
        focusWheels.h.set(Math.floor(f / 3600), smooth);
        focusWheels.m.set(Math.floor((f % 3600) / 60), smooth);
        focusWheels.s.set(f % 60, smooth);
        breakWheels.m.set(Math.floor(prefs.breakSeconds / 60), smooth);
        breakWheels.s.set(prefs.breakSeconds % 60, smooth);
    };
    const presetRow = (box: string, minutes: number[], label: (m: number) => string, set: (s: number) => void, now: () => number): (() => void) => {
        const buttons = minutes.map((m) => {
            const b = document.createElement("button");
            b.type = "button";
            b.textContent = label(m);
            b.addEventListener("click", () => set(m * 60));
            $(box).appendChild(b);
            return { b, m };
        });
        return () => {
            for (const { b, m } of buttons) b.classList.toggle("on", now() === m * 60);
        };
    };
    const showFocusPresets = presetRow("pick-focus-presets", [25, 45, 50, 90], String, (v) => setFocusLength(v), () => prefs.focusSeconds);
    const showBreakPresets = presetRow("pick-break-presets", [0, 5, 10, 15], (m) => (m ? String(m) : "不休息"), (v) => setBreakLength(v), () => prefs.breakSeconds);
    const modeButtons = Array.from(document.querySelectorAll<HTMLButtonElement>("#pick-mode button"));
    for (const b of modeButtons) {
        b.addEventListener("click", () => {
            savePrefs({ countUp: b.dataset["mode"] === "up" });
            showPick(true);
            tickClock();
        });
    }
    const bellsBox = $<HTMLInputElement>("pick-bells");
    bellsBox.addEventListener("change", () => {
        savePrefs({ bells: bellsBox.checked });
        showBells();
        // so you know what it sounds like
        if (bellsBox.checked) sound.bell("start");
    });
    // which bell, when the room brings bells of its own: each plays as you pick it (its start, then its end)
    const bellKinds = $("pick-bell-kinds");
    const bellNames = [...Object.keys(scene.sounds?.bells ?? {}), CLOCK_BELL];
    const bellButtons = bellNames.map((name) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = name;
        b.addEventListener("click", () => {
            savePrefs({ bell: name });
            sound.setBell(name);
            showBells();
            sound.bell("start");
        });
        bellKinds.appendChild(b);
        return b;
    });
    const showBells = (): void => {
        const now = bellOf(scene.sounds, prefs.bell);
        for (const b of bellButtons) b.classList.toggle("on", b.textContent === now);
        bellKinds.hidden = bellNames.length < 2 || !prefs.bells;
    };
    sound.setBell(prefs.bell);
    const recBars = $("rec-bars");
    showRecord = (): void => {
        const r = studied;
        $("rec-today").textContent = shortStudied(r.today);
        $("rec-week").textContent = shortStudied(r.week);
        $("rec-streak").textContent = `${r.streak} 天`;
        const most = Math.max(...r.days, 1);
        const names = ["日", "一", "二", "三", "四", "五", "六"];
        recBars.innerHTML = "";
        r.days.forEach((secs, i) => {
            const day = new Date();
            day.setDate(day.getDate() - (6 - i));
            const bar = document.createElement("div");
            bar.className = `bar${secs ? "" : " empty"}${i === 6 ? " today" : ""}`;
            bar.title = `${i === 6 ? "今天" : `${day.getMonth() + 1} 月 ${day.getDate()} 日`}：${secs ? studiedText(secs) : "没有学"}`;
            const fill = document.createElement("i");
            fill.style.height = `${secs ? Math.max(6, (secs / most) * 100) : 4}%`;
            const name = document.createElement("span");
            name.textContent = i === 6 ? "今" : names[day.getDay()]!;
            bar.append(fill, name);
            recBars.appendChild(bar);
        });
    };
    /** "1 时 20 分" for an hour and twenty minutes, "45 分" under an hour */
    const shortStudied = (secs: number): string => {
        const m = Math.floor(secs / 60);
        return m >= 60 ? `${Math.floor(m / 60)} 时${m % 60 ? ` ${m % 60} 分` : ""}` : `${m} 分`;
    };
    function showPick(wheels = true): void {
        timerPick.classList.toggle("up", prefs.countUp);
        for (const b of modeButtons) b.classList.toggle("on", (b.dataset["mode"] === "up") === prefs.countUp);
        showFocusPresets();
        showBreakPresets();
        bellsBox.checked = prefs.bells;
        showBells();
        if (wheels) setWheels();
        $("set-study-length").textContent = prefs.countUp
            ? "正计时，学完了自己点结束"
            : `专注 ${lengthText(prefs.focusSeconds)}，之后${prefs.breakSeconds ? `休息 ${lengthText(prefs.breakSeconds)}` : "不休息"}`;
    }
    const togglePick = (open = !timerPick.classList.contains("show")): void => {
        timerPick.classList.toggle("show", open);
        // the wheels can only be scrolled to their values once they are on screen
        if (open) {
            showPick();
            showRecord();
            void api.life.status().then(applyLife);
        }
    };
    showPick(false);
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
    // where she is at home: she picks her room herself (off = the old way), how often she moves, whether she comes here
    {
        const herBox = $<HTMLInputElement>("set-her-place");
        const more = $("her-place-more");
        const visitBox = $<HTMLInputElement>("set-her-visits");
        const moves = Array.from(document.querySelectorAll<HTMLButtonElement>("#her-moves-seg button"));
        const show = (): void => {
            herBox.checked = home.herChooses;
            more.hidden = !home.herChooses;
            visitBox.checked = home.visits[state.room.path] ?? true;
            moves.forEach((b) => b.classList.toggle("on", b.dataset["moves"] === home.herMoves));
        };
        show();
        herBox.addEventListener("change", async () => {
            home = await api.home.setSettings({ herChooses: herBox.checked });
            show();
        });
        visitBox.addEventListener("change", async () => {
            home = await api.home.setSettings({ visits: { ...home.visits, [state.room.path]: visitBox.checked } });
            show();
        });
        for (const b of moves)
            b.addEventListener("click", async () => {
                const v = b.dataset["moves"];
                if (!isMoveFreq(v)) return;
                home = await api.home.setSettings({ herMoves: v });
                show();
            });
    }
    const cornerAwayBox = $<HTMLInputElement>("set-corner-away");
    cornerAwayBox.checked = home.cornerAway;
    cornerAwayBox.addEventListener("change", async () => {
        home = await api.home.setSettings({ cornerAway: cornerAwayBox.checked });
    });
    // the sliders' brass fill up to the knob (the track is drawn by the page's style, from --fill)
    const paintRange = (el: HTMLInputElement): void => {
        const min = Number(el.min || 0);
        const max = Number(el.max || 100);
        el.style.setProperty("--fill", `${(((Number(el.value) - min) / (max - min || 1)) * 100).toFixed(1)}%`);
    };
    // ---------- the mixer: the study's sounds on the whole, each of them, your own, your music ----------
    const mixer = $("mixer-panel");
    const saveSound = async (patch: Partial<StudySoundLevels>): Promise<void> => {
        soundLevels = { ...soundLevels, ...patch };
        sound.setLevels(soundLevels);
        water?.setLevels(soundLevels);
        home = await api.home.setSettings({ studySounds: soundLevels });
    };
    const setMix = (key: string, v: number | null): void => {
        const mix = { ...soundLevels.mix };
        if (v === null) delete mix[key];
        else mix[key] = v;
        void saveSound({ mix });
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
    const pct = (v: number): string => `${Math.round(v * 100)}%`;
    const folderName = (dir: string): string => dir.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || dir;
    const mixRow = (name: string, title: string): { row: HTMLElement; input: HTMLInputElement; side: HTMLElement } => {
        const row = document.createElement("div");
        row.className = "mix-row";
        const label = document.createElement("span");
        label.className = "name";
        label.textContent = name;
        label.title = title;
        const input = document.createElement("input");
        input.type = "range";
        input.min = "0";
        input.max = "1";
        input.step = "0.01";
        const side = document.createElement("span");
        row.append(label, input, side);
        return { row, input, side };
    };
    // the room's own: as loud as the time of day has it, until you move one
    const roomRows: (() => void)[] = [];
    for (const [id, s] of Object.entries(scene.sounds?.room ?? {})) {
        const { row, input, side } = mixRow(s.label, s.label);
        const auto = document.createElement("button");
        auto.type = "button";
        auto.className = "auto";
        side.replaceWith(auto);
        const show = (): void => {
            const mine = soundLevels.mix[`room:${id}`];
            const following = mine === undefined;
            const v = following ? sound.autoLevel(id) : mine;
            input.value = String(v);
            paintRange(input);
            row.classList.toggle("following", following);
            row.classList.toggle("off", v <= 0);
            // the ones you set yourself stand out
            auto.classList.toggle("on", !following);
            auto.textContent = following ? "跟着时段" : "一直";
            auto.title = following ? "现在跟着时段变；点一下就一直按现在这么响" : "现在一直这么响；点一下改回跟着时段";
        };
        input.addEventListener("input", () => {
            setMix(`room:${id}`, Number(input.value));
            show();
        });
        auto.addEventListener("click", () => {
            const following = soundLevels.mix[`room:${id}`] === undefined;
            setMix(`room:${id}`, following ? sound.autoLevel(id) : null);
            show();
        });
        roomRows.push(show);
        $("mix-room").appendChild(row);
    }
    if (!roomRows.length) {
        $("mix-room").textContent = "这个书房没有带声音。";
        $("mix-room-foot").hidden = true;
    }
    const showRoomMix = (): void => roomRows.forEach((f) => f());
    mixer.addEventListener("study:variant", showRoomMix);
    $("mix-room-reset").addEventListener("click", () => {
        const mix = Object.fromEntries(Object.entries(soundLevels.mix).filter(([k]) => !k.startsWith("room:")));
        void saveSound({ mix });
        showRoomMix();
    });
    // hers, each on its own (as recorded, to begin with), and the bell; letting go of one plays it once
    const herRows: (() => void)[] = [];
    const herRow = (label: string, key: string, kind: HerSound | "bell"): void => {
        const { row, input, side } = mixRow(label, label);
        side.className = "v";
        const show = (): void => {
            const v = soundLevels.mix[key] ?? 1;
            input.value = String(v);
            paintRange(input);
            side.textContent = v > 0 ? pct(v) : "不响";
            row.classList.toggle("off", v <= 0);
        };
        input.addEventListener("input", () => {
            const v = Number(input.value);
            setMix(key, v > 0.995 ? null : v < 0.005 ? 0 : v);
            show();
        });
        input.addEventListener("change", () => sound.preview(kind));
        show();
        herRows.push(show);
        $("mix-her").appendChild(row);
    };
    for (const g of HER_MIX) if (g.kinds.some((k) => scene.sounds?.her[k]?.length)) herRow(g.label, `her:${g.id}`, g.kinds[g.kinds.length - 1]!);
    herRow("提示铃", BELL_MIX, "bell");
    // your own sounds: each loops as loud as you set it (not at all, to begin with); a name like 「雨·小雨」
    // goes under a heading 「雨」
    let mineRows: (() => void)[] = [];
    const showMine = (files: string[], folder: string | null, fromRoom = false): void => {
        const box = $("mix-mine");
        box.innerHTML = "";
        mineRows = [];
        let group = "";
        for (const file of files) {
            const key = `mine:${audioName(file)}`;
            const [head, ...rest] = audioName(file).split("·");
            const name = rest.length ? rest.join("·") : head!;
            const heading = rest.length ? head!.trim() : "";
            if (heading !== group) {
                group = heading;
                const h = document.createElement("div");
                h.className = "mix-group";
                h.textContent = heading || "其他";
                box.appendChild(h);
            }
            const { row, input, side } = mixRow(name.trim(), file);
            side.className = "v";
            const show = (): void => {
                const v = soundLevels.mix[key] ?? 0;
                input.value = String(v);
                paintRange(input);
                side.textContent = v > 0 ? pct(v) : "不放";
                row.classList.toggle("off", v <= 0);
            };
            input.addEventListener("input", () => {
                const v = Number(input.value);
                setMix(key, v > 0.005 ? v : null);
                show();
            });
            show();
            mineRows.push(show);
            box.appendChild(row);
        }
        $("mix-mine-status").title = folder ?? "";
        $("mix-mine-status").textContent = folder
            ? files.length
                ? `「${folderName(folder)}」里 ${files.length} 个声音${fromRoom ? "（书房带的）" : ""}。拉起来的会一直循环着放。`
                : "这个文件夹里没有声音文件。"
            : "放进一个文件夹的声音（壁炉、风、咖啡馆……），每个都能单独调大小，一直循环着放。";
        $<HTMLButtonElement>("mix-mine-off").hidden = !files.length;
    };
    showMine(state.mine, state.mineFolder, state.fromRoom.mine);
    $("mix-mine-off").addEventListener("click", () => {
        const mix = Object.fromEntries(Object.entries(soundLevels.mix).filter(([k]) => !k.startsWith("mine:")));
        void saveSound({ mix });
        mineRows.forEach((f) => f());
    });
    sound.setMine(mini ? [] : state.mine);
    $("set-sound-folder").addEventListener("click", async () => {
        const folder = await api.home.pick("study-sound-folder");
        if (!folder) return;
        const fresh = await api.home.getStudy();
        home = fresh?.config.home ?? home;
        const files = fresh?.mine ?? [];
        showMine(files, folder);
        sound.setMine(files);
    });
    // your music
    const musicBox = $<HTMLInputElement>("set-music-on");
    musicBox.checked = soundLevels.musicOn;
    musicBox.addEventListener("change", () => void saveSound({ musicOn: musicBox.checked }));
    const musicStatus = (folder: string | null, count: number, fromRoom = false): void => {
        const status = $("set-music-status");
        status.textContent = folder
            ? `「${folderName(folder)}」里 ${count} 首${fromRoom ? "（书房带的）" : ""}`
            : "还没选音乐文件夹（mp3、m4a、wav、flac 都行，里面分了文件夹也行）。";
        status.title = folder ?? "";
        $<HTMLButtonElement>("music-skip").disabled = count < 2;
    };
    musicStatus(state.musicFolder, state.music.length, state.fromRoom.music);
    const nowPlaying = (name: string | null): void => {
        $("music-now").textContent = name ? `♪ ${name}` : "";
    };
    sound.onPiece(nowPlaying);
    nowPlaying(sound.piece);
    $("music-skip").addEventListener("click", () => sound.skip());
    // her songbook (a washroom): she sings one of them in the shower now and then
    $("mix-songs").hidden = !washroom || mini;
    const songStatus = (folder: string | null, count: number): void => {
        const status = $("set-song-status");
        status.textContent = folder ? (count ? `「${folderName(folder)}」里 ${count} 首` : "这个文件夹里没有歌。") : "还没选她的歌本。";
        status.title = folder ?? "";
    };
    songStatus(home.songFolder, state.songs.length);
    $("set-song-folder").addEventListener("click", async () => {
        const folder = await api.home.pick("song-folder");
        if (!folder) return;
        const fresh = await api.home.getStudy();
        home = fresh?.config.home ?? home;
        const files = fresh?.songs ?? [];
        songStatus(folder, files.length);
        water?.setSongs(files);
    });
    // her motions (a study: her violin's — lifted, played, put down — from files in a folder you pick)
    if (scene.kind === "study" && !mini) {
        $("motion-settings").hidden = false;
        const folder = home.motionFolder;
        $("motions-status").textContent = !folder
            ? "还没选。她拉小提琴要用「举起小提琴.vmd」「拉小提琴.vmd」「放下小提琴.vmd」，放在一个文件夹里，选那个文件夹。"
            : `${folder}\n${state.clips.violin ? `拉小提琴：找到了${state.clips.violinUp && state.clips.violinDown ? "" : "（没有举起/放下，直接拉）"}` : "这个文件夹里没有「拉小提琴.vmd」，她不拉琴"}`;
        $("set-motions").addEventListener("click", async () => {
            if (!(await api.home.pick("motion-folder"))) return;
            toast("换好了，书房重新开一下……", 1500);
            window.setTimeout(() => location.reload(), 900);
        });
    }
    $("sing-now").addEventListener("click", () => {
        if (spot !== "shower") return toast("她在淋浴的时候才唱");
        if (water?.song) return toast(`在唱「${water.song}」`);
        const file = water?.sing();
        toast(file ? `「${audioName(file)}」` : "歌本里还没有歌");
    });
    $("set-music-folder").addEventListener("click", async () => {
        const folder = await api.home.pick("study-music-folder");
        if (!folder) return;
        const fresh = await api.home.getStudy();
        home = fresh?.config.home ?? home;
        const files = fresh?.music ?? [];
        musicStatus(folder, files.length);
        sound.setMusic(files);
    });
    $("settings-note").textContent = [`${scene.name} · ${scene.views.length} 个机位 · ${scene.variants.length} 种灯光`, lights.key ? `她的主光：${lights.key}` : "", ...state.warnings].filter(Boolean).join("\n");
    for (const p of [panel, mixer]) {
        p.addEventListener("input", (e) => {
            if (e.target instanceof HTMLInputElement && e.target.type === "range") paintRange(e.target);
        });
    }
    const toggleSettings = (on = !panel.classList.contains("show")): void => {
        if (on) {
            toggleMixer(false);
            panel.querySelectorAll<HTMLInputElement>('input[type="range"]').forEach(paintRange);
        }
        panel.classList.toggle("show", on);
        $("btn-settings").classList.toggle("on", on);
    };
    function toggleMixer(on = !mixer.classList.contains("show")): void {
        if (on) {
            toggleSettings(false);
            showRoomMix();
            mixer.querySelectorAll<HTMLInputElement>('input[type="range"]').forEach(paintRange);
        }
        mixer.classList.toggle("show", on);
        $("btn-mixer").classList.toggle("on", on);
    }
    $("btn-settings").addEventListener("click", () => toggleSettings());
    $("settings-close").addEventListener("click", () => toggleSettings(false));
    $("btn-mixer").addEventListener("click", () => toggleMixer());
    $("mixer-close").addEventListener("click", () => toggleMixer(false));
    $("set-study-pick").addEventListener("click", (e) => {
        e.stopPropagation();
        toggleSettings(false);
        togglePick(true);
    });

    // ---------- buttons and keys ----------
    const viewBtn = $("btn-view");
    viewBtn.hidden = scene.views.length < 2;
    viewBtn.addEventListener("click", () => {
        chatCut = null;
        pointCut = null;
        // (not a close view of another place: where she is its picture is a blur)
        const next = nextView(scene.views, view, moving ? [chest().asArray() as V3] : spotBody(spot));
        if (next === view) return toast(view.name);
        savePrefs({ view: next.id });
        void showView(next, 900);
        toast(next.name);
    });
    /** You go out: she sees you off, and the room fades once she has said her goodbye (not cut off half way) */
    async function goOut(): Promise<void> {
        if (leaving) return;
        leaving = true;
        toggleSettings(false);
        toggleMixer(false);
        const said = present && !mini ? (lookAtYou(3500), presets.react({ kind: "leave", zone: eveningZone(false) === "deck_golden" ? "deck_golden" : scene.kind })) : null;
        sound.setParts({ room: false, her: false }, 1400);
        water?.setOn(false);
        const started = performance.now();
        await said?.catch(() => null);
        await presets.finished(LEAVE_LINE_MS);
        // a moment after her last word (and never sooner than the room's sounds take to go)
        await new Promise((r) => window.setTimeout(r, Math.max(350, 900 - (performance.now() - started))));
        fade.classList.add("on");
        api.chat.setContext(null);
        window.setTimeout(() => api.home.left(), 650);
    }
    $("btn-out").addEventListener("click", () => void goOut());
    $("btn-wardrobe").addEventListener("click", () => api.home.menu("wardrobe"));
    $("btn-rooms").addEventListener("click", () => api.home.menu("rooms"));
    // she picks her room herself: you invite her somewhere instead
    if (state.herPlace) {
        $("btn-rooms").textContent = "邀请她去…";
        $("btn-rooms").title = "请她去别的房间、做点什么（她可以不去）";
    }
    window.addEventListener("keydown", (e) => {
        noteInput();
        // the corner window has no way out but its buttons
        if (e.key !== "Escape" || e.isComposing || mini) return;
        if (document.activeElement === $("chat-text")) return;
        if (timerPick.classList.contains("show")) togglePick(false);
        else if (panel.classList.contains("show")) toggleSettings(false);
        else if (mixer.classList.contains("show")) toggleMixer(false);
        else void goOut();
    });
    api.home.onLeave(() => void goOut());
    api.home.onPause((info) => {
        present = false;
        staying = info.staying;
        water?.setOn(false);
        backdrop.setPlaying(false);
        // studying while you are away: the room's sounds and your music go on (her own are in the corner window);
        // only watching her in the corner window, the room is quiet
        sound.setParts({ room: info.studying, her: false }, info.studying ? 800 : 1500);
        if (staying) {
            // studying together while you are away (or you see her in the corner window): she gets on with her own
            // work at her desk
            const work = ((deck ? ["read", "tea"] : ["write", "read"]) as DeskActivity[]).filter((a) => canDo(a));
            if (work.length && !(work as readonly RoomActivity[]).includes(doing)) startActivity(work[Math.random() < 0.6 ? 0 : work.length - 1]!, 300);
            updateContext(true);
        } else api.chat.setContext(null);
    });
    api.home.onResume(({ carried }) => {
        present = true;
        staying = false;
        leaving = false;
        water?.setOn(true);
        sound.setParts({ room: true, her: true }, 1500);
        fade.classList.remove("on");
        backdrop.setPlaying(true);
        updateContext(true);
        api.home.studyActivity(doing);
        reportSky();
        // back from another desktop: she has seen you a moment ago, so no welcome again, only a look up at you;
        // carried in through the room's door from the desktop, she says so; in the shower she still answers through
        // the door (that you are to wait outside is not a welcome)
        if (carried || spot === "shower") window.setTimeout(() => arrive(carried), 900);
        else if (doing !== "sleep") lookAtYou(2500);
    });
    // the pet changed clothes (or her render style or physics): the room has her change too, when it follows the pet
    api.home.onReloadModel(() => changeClothes());

    // ---------- every frame ----------
    let last = performance.now();
    let lastFrame = 0;
    let timeScale = 1;
    let frameDt = 1 / 60;
    // what she holds follows her hands once her bones are posed this frame (the MMD runtime does that first)
    stage.scene.onBeforeRenderObservable.add(() => {
        props.update(frameDt);
        washProps?.update(frameDt);
        fiddle?.place();
    });
    // her contact shadow on the desk, the chair and the floor follows her body
    const capsules = herCapsules(stage.model!.runtimeBones, () => mesh.getWorldMatrix());
    const capsuleData = new Float32Array(MAX_CAPSULES * 8);
    // (behind the shower's glass: none)
    stage.scene.onBeforeRenderObservable.add(() => proxies.setCapsules(capsuleData, spot === "shower" ? 0 : capsules.update(capsuleData)));
    // her things lying on the desk in the room's light keep its lamp's light off the desk too; where that room's picture
    // is out of focus they are not drawn at all (sharp, they would stand out of it)
    const thingData = new Float32Array(MAX_THINGS * 8);
    const slabData = new Float32Array(MAX_SLABS * 8);
    const lampSize = (name: string): number => (scene.lights.find((l) => l.name === name)?.radius ?? 0.05) * U;
    const ahead = new Vector3();
    stage.scene.onBeforeRenderObservable.add(() => {
        camera.getDirectionToRef(Axis.Z, ahead);
        for (const p of props.props.values()) props.setBlurred(p.name, thingLeftOut(scene, p.node, view.camera, Vector3.Dot(p.pivot.subtract(camera.position), ahead) / U));
        const t = props.shadows(thingData, slabData);
        proxies.setThings(thingData, t.capsules, slabData, t.slabs, t.lamp ? { at: new Vector3(...t.lamp.at), sun: t.lamp.sun, size: lampSize(t.lamp.name) } : null, thingShare);
    });
    // ---------- a washroom's water, steam and glass ----------
    /** How hard the shower runs (0..1): heard, never drawn; how wet its glass is (a few drops on it) */
    let flow = 0;
    let wet = 0;
    /** Tests and pictures: the room held this steamy */
    let steamHold: number | null = null;
    let drawing = false;
    const washFrame = (dt: number): void => {
        if (!washroom) return;
        const heard = stand && isStandingSpot(spot) ? stand.pose.sound : {};
        const running = spot === "shower" ? (heard["shower"] ?? 0) : 0;
        flow += (running - flow) * Math.min(1, dt * 2.5);
        // the room steams up over a couple of minutes of hot water, and clears far more slowly
        if (steamHold !== null) steam = steamHold;
        else steam = running > 0.5 ? Math.min(1, steam + dt / 150) : Math.max(0, steam - dt / 420);
        wet = flow > 0.3 ? Math.min(1, wet + dt / 40) : Math.max(0, wet - dt / 600);
        const level = steamLevel();
        steamLayer?.setLevel(level);
        steamLayer?.keepOnTop();
        // the mirror mists over with the room; a wiped patch mists again while it is steamy
        mirrors.setFog(level, backdrop.texture, steam > 0.3 ? 0.02 : 0.004);
        frosted?.update({ her: spot === "shower", steam: level, wet, time: herClock / 1000 });
        // her hand wiping the misted mirror, her fingertip drawing on it
        if (spot === "sink" && stand && sinkSpot) {
            const mk = stand.pose.marks;
            const w = mk["wipe"];
            if (w) mirrors.wipe(toRoom(sinkSpot, w), mk["wipeRadius"]?.x ?? 0.9 * stand.kit.s);
            const d = mk["draw"];
            if (d) mirrors.stroke(toRoom(sinkSpot, d), 0.14 * stand.kit.s);
            else if (drawing) mirrors.stroke(null, 0);
            drawing = !!d;
        }
        water?.hear(heard, voice.speaking);
        if (singAt && performance.now() > singAt && spot === "shower" && flow > 0.6) {
            singAt = 0;
            water?.sing();
        }
    };
    // ---------- out of doors: the town's lights, the lighthouse, gulls, rain, the wind ----------
    const wind = deck ? createWind(stage) : null;
    let townLevels: [number, number, number] = [0, 0, 0];
    let townAt = -Infinity;
    /** Her lights that are a flame's (a lantern's), each with its steady strength: they waver as the picture's does */
    let flames: { light: Light; steady: number; n: number }[] = [];
    let flamesOf: Light[] | null = null;
    const deckFrame = (dt: number): void => {
        if (!fx) return;
        const now = performance.now();
        const sun = sunNow();
        if (now - townAt > 2000) {
            townAt = now;
            townLevels = townLights(sun.elevation, sun.rising, new Date().getHours());
        }
        const rain = variant?.weather === "rain" ? 1 : 0;
        const day = sun.phase === "day" || sun.phase === "dawn" ? 1 : sun.phase === "golden" ? 0.6 : 0;
        const speed = (weather?.wind ?? SEA_BREEZE.wind) + rain * 2;
        wind?.update(dt, SEA_BREEZE.windFrom, speed);
        fx.update(dt, {
            view,
            lights: townLevels,
            gulls: day * (1 - rain),
            rain,
            wind: wind?.push ?? 0,
            phase: sun.phase,
            elevation: sun.elevation,
            windSpeed: speed,
            windFrom: weather?.windFrom ?? SEA_BREEZE.windFrom,
            // the real stars where you are (a held sky for tests and pictures: a clear one)
            at: Date.now(),
            place: skyPlace(),
            cloud: !skyHold && weather ? weather.cloud : null
        });
        // the lanterns' light on her (her lights are made anew whenever the light changes: `study-<i>` is the i-th
        // lamp of this lighting). The one the picture has its share of first: the two waver as one
        if (lights.lights !== flamesOf) {
            flamesOf = lights.lights;
            const lamps = lampsFor(scene.lights, variant?.id ?? null);
            const shared = view.plates.find((p) => p.variant === variant?.id)?.shareLight ?? null;
            let n = 0;
            flames = [];
            const which = new Map<string, number>();
            for (const light of flamesOf) {
                const lamp = lamps[Number(light.name.slice("study-".length))];
                if (!lamp || !isFlame(lamp.name)) continue;
                flames.push({ light, steady: light.intensity, n: lamp.name === shared ? 0 : ++n });
                which.set(lamp.name, flames[flames.length - 1]!.n);
            }
            // her things lying by a lantern waver with it too (the same flame as its light on her)
            const deckFx = fx;
            props.flame = (name) => (isFlame(name) ? deckFx.flame(which.get(name) ?? (name === shared ? 0 : 1)) : 0);
        }
        for (const f of flames) f.light.intensity = f.steady * (1 + fx.flame(f.n));
    };
    /** The needle was on its way down last frame */
    let needleDown = false;
    const changeRecord = (): void => {
        if (!soundLevels.musicOn) {
            musicBox.checked = true;
            void saveSound({ musicOn: true });
        } else sound.skip();
    };
    let frozen = false;
    const frame = (dt: number): void => {
        const now = performance.now();
        if (now - lastInput > 8000) document.body.classList.add("idle-ui");
        // she looks up at you while you talk, then goes back to what she was doing
        const wantAttention = chatUi.talking() || herClock < attentionUntil ? 1 : 0;
        attention += (wantAttention - attention) * Math.min(1, dt * (wantAttention ? 3 : 1.2));
        poser.attention = attention;
        if (stand) stand.talking = chatUi.talking();
        frameDt = dt;
        herClock += dt * 1000;
        if (spot === "bed" && bed) {
            // asleep she does not turn to you; awake her head turns your way (the camera, in her own space)
            bed.attention = doing === "sleep" ? 0 : attention;
            bed.viewer = Vector3.TransformCoordinates(camera.position, Matrix.Invert(mesh.getWorldMatrix()));
            bed.update(dt);
            layDown();
            if (bed.done && !moving) nextActivity();
        } else if (walkingTo && walker && stand) {
            // on her way over (her standing pose underneath, still): carried along her way at her pace
            stand.attention = attention;
            stand.update(dt);
            walker.update(dt);
            placeWalking();
            if (!walker.walking && !walkingTo.done) walkDone();
        } else if (isStandingSpot(spot) && stand) {
            stand.attention = spot === "shower" ? 0 : attention;
            // up from her desk when a focus starts (or you go): she leaves off and comes back
            if (isUpSpot(spot) && (clock.mode === "focus" || staying)) {
                stand.wrapUp();
                fiddle?.wrapUp();
            }
            stand.update(dt);
            fiddle?.update(dt);
            placeStanding();
            // the needle down on the record: the music goes on to its next piece (or starts, when it was off)
            if (spot === "gramophone") {
                const down = (stand.pose.sound["needle"] ?? 0) > 0.5;
                if (down && !needleDown) changeRecord();
                needleDown = down;
            }
            // (her violin back on its stand first)
            if (stand.done && !moving && (!fiddle || fiddle.phase === "off")) nextActivity();
        } else {
            poser.update(dt);
            // a moment free at her desk, she looks up at you now and then
            const glance = poser.takeGlance();
            if (glance > 0 && !chatUi.talking()) lookAtYou(glance);
            if (poser.done && !moving) nextActivity();
        }
        behavior.setEyesClosed((spot === "bed" && bed ? bed.pose.eyes : isStandingSpot(spot) && stand ? stand.pose.eyes : poser.pose.eyes) > 0.6);
        sound.hear(spot === "desk" ? poser.pose.sound : QUIET, voice.speaking);
        washFrame(dt);
        deckFrame(dt);
        mirrors.update(dt);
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
        const work = ((deck ? ["read", "tea"] : ["write", "read"]) as DeskActivity[]).filter((a) => canDo(a));
        if (work.length) startActivity(work[Math.random() < 0.6 ? 0 : work.length - 1]!, 200 + Math.random() * 200);
    }

    // ---------- start ----------
    ready = true;
    tickClock();
    updateContext(true);
    window.setTimeout(() => loading.classList.add("done"), 300);
    // she went here herself or because you asked (you followed her), or you were away a while: no hello
    const quietArrival = arrival?.via === "self" || arrival?.via === "invite" || arrival?.via === "back";
    if (!quietArrival) window.setTimeout(() => arrive(state.carried), 1200);
    if (firstThing) {
        const a = firstThing;
        window.setTimeout(() => {
            if (doing !== a && !moving && !walkingTo && !leaving && canDoAsked(a)) startActivity(a);
        }, 700);
    }
    // what this room can't have her do (main/home.ts: not offered in the menu, not in what the chat may pick)
    if (!mini) {
        const cannot: Partial<Record<RoomActivity, string>> = {};
        for (const a of roomActivityNames(scene.kind)) {
            const why = cannotDo(a);
            if (why) cannot[a] = why;
        }
        api.home.cannot(state.room.path, cannot);
    }
    // she came here for something this room can't have her do just now: say why, rather than her quietly doing another
    if (asked && !askedHere && roomActivityNames(scene.kind).includes(asked)) {
        const why = cannotDo(asked) ?? (isUpActivity(asked) && clock.mode === "focus" ? "专注时间里她不起身" : null);
        if (why) window.setTimeout(() => toast(`${activityInfo(asked, scene.kind).label}做不了：${why}`, 6000), 1500);
    }

    if (api.debug) {
        (window as unknown as { __study: unknown }).__study = {
            stage,
            scene,
            poser,
            props,
            proxies,
            backdrop,
            lights,
            film,
            look,
            /** Tests and pictures: her light matched to the room (true) or as before (false), not saved */
            setBlend: (on: boolean) => {
                prefs = { ...prefs, blend: on };
                look.setOn(on);
                relight();
            },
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
            // a washroom
            stand,
            frosted,
            steamLayer,
            water,
            washPlaces: () => washPlaces,
            steam: () => ({ steam, level: steamLevel(), flow, wet }),
            // a roof terrace
            fx,
            wind,
            railPlaces,
            sky: () => ({ ...skyNow(), sun: sunNow(), weather, town: townLevels, place: skyPlace() }),
            /** Tests and pictures: hold the light of day (and rain); null = the real sky */
            setSky: (s: SkyNow | null) => {
                skyHold = s;
                townAt = -Infinity;
                updateVariant(0);
                updateContext();
                reportSky();
            },
            chatCut: () => chatCut?.id ?? null,
            /** Tests: her reply is still being said (her pre-made lines wait for it) */
            talking: () => chatUi.talking(),
            /** Tests and pictures: a look your way this long (ms), as she gives you now and then on her own */
            lookAtYou,
            pointCut: () => pointCut?.id ?? null,
            /** Tests and pictures: hold one of the room's lightings (null: the hour's) */
            holdVariant: (id: string | null) => {
                variantHold = id;
                updateVariant(0);
            },
            /** Tests and pictures: rain or not (as the setting does) */
            setRain: (r: StudyRain) => {
                savePrefs({ rain: r });
                updateVariant(0);
            },
            /** Tests and pictures: hold the room this steamy (null: as her shower makes it) */
            setSteam: (v: number | null) => {
                steamHold = v;
            },
            spot: () => spot,
            doing: () => doing,
            /** She picks her room herself: how she came here, and whether she is on her way out */
            arrival,
            place: () => ({ busy: place?.busy() ?? false }),
            /** Tests: as at the end of something she did (she may move on to another room) */
            placeNext: () => place?.next(() => {}),
            /** Tests: what keeps her where she is just now */
            placeHeld: () => ({
                present,
                mini,
                staying,
                leaving,
                clock: clock.mode,
                doing,
                spot,
                moving,
                walking: !!walkingTo,
                talking: chatUi.talking(),
                speaking: voice.speaking,
                saying: presets.speaking()
            }),
            moving: () => moving,
            // the study: getting up from her desk and walking over
            walker,
            upSpots,
            fiddle: () => (fiddle ? { phase: fiddle.phase, amount: fiddle.amount, weight: fiddle.weight, left: fiddle.left, at: fiddle.at.asArray(), rest: fiddle.rest.asArray(), contact: fiddle.contact } : null),
            /** Tests and pictures: what she is doing, how far into it, and whether she is on her way somewhere */
            now: () => {
                const p = spot === "bed" && bed ? bed : isStandingSpot(spot) && stand ? stand : poser;
                return { doing, spot, walking: !!walkingTo, moving, time: p.time, length: p.length };
            },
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
