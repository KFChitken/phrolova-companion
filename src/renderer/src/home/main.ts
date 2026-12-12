// Her home, the full-screen room: loads the room, her and her furniture, and wires up walking, the camera, the
// lights, the mouse, the layout mode, the settings, talking, walking in and out of the door, and pausing while you
// are on another desktop.
import { Ray } from "@babylonjs/core/Culling/ray";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";

import type { CompanionApi } from "../../../preload/index";
import type { HomeState } from "../../../main/home";
import { armPoseFor, chestFor } from "../../../shared/config";
import type { Action, Emotion } from "../../../shared/chat";
import {
    actionAllowed,
    approachSpots,
    forward,
    type HomeSettings,
    LEAVE_LINE_MS,
    musicFor,
    type Lighting,
    pickAutonomous,
    placeText,
    presetLighting,
    resolvePoint,
    type ResolvedPoint,
    type RoomLayout,
    type Vec3,
    yawToward
} from "../../../shared/home";
import type { Goal } from "../../../shared/homeActivity";
import type { VoiceStatus } from "../../../shared/voice";
import { setupChatUi } from "../chatUi";
import { followMood } from "../moodFace";
import { attachParts } from "../modelParts";
import { markChanging, setupWearBox, wasChanging } from "../roomWear";
import { applySnowbreakStyle } from "../renderStyle";
import { createStage, loadModel, type Stage } from "../stage";
import { attachChatVoice } from "../voice/chatVoice";
import { setupEars } from "../voice/ears";
import { attachMouth } from "../voice/mouth";
import { reportSpeaking, VoicePlayer } from "../voice/player";
import { attachPresets } from "../voice/presets";
import { attachWhereabouts } from "../whereabouts";
import { TouchBody, zoneAt } from "../touch";
import { setupCamera } from "./camera";
import { createHer, type Her } from "./her";
import { setupLayout } from "./layout";
import { setupLighting } from "./lighting";
import { buildNav, type Nav } from "./nav";
import { setupPointer } from "./pointer";
import { boundsOf, type LoadedObject, loadObject } from "./room";
import { setupSettings } from "./settings";
import { attachViolin } from "./violin";

declare global {
    interface Window {
        companion: CompanionApi;
    }
}

const api = window.companion;
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("stage");
const bubble = $("bubble");
const loading = $("loading");
const fade = $("fade");

// what she says when you arrive, poke her, leave or send her somewhere she can't go: her pre-made lines (main process)
const UNREACHABLE = "那里走不过去。";
const VIOLIN_NO_MOTION = "还没有拉小提琴的动作：到「设置 → 她」点「选择动作文件夹…」，选放着 举起小提琴 / 拉小提琴 / 放下小提琴.vmd 的文件夹。";
const VIOLIN_NO_INSTRUMENT = "这个点没放在小提琴上，她拿不到琴：到「布置」里选中小提琴，点「在它上面加交互点」，类型选「拉小提琴」。";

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
    const state = await api.home.getState();
    if (!state || !state.room || !state.layout) return message("还没有房间。<br />点右上角「换房间」→「添加房间」选一个 PMX 或 GLB 文件。");
    const { config } = state;
    const room = state.room;
    const layout: RoomLayout = state.layout;
    /** Her other rooms, for the chat (she may go there: 「去=…」) */
    const elsewhereCtx = state.elsewhere.length ? state.elsewhere.map((r) => ({ label: r.label, canDo: r.canDo })) : null;
    let home: HomeSettings = config.home;
    $("loading-sub").textContent = room.name;
    // back after a change of clothes
    if (wasChanging()) loading.firstElementChild!.textContent = "……她在换衣服，稍等。";

    // ---------- the scene ----------
    const resolution = (h: HomeSettings): number => (h.quality === "high" ? Math.min(window.devicePixelRatio, 2) : Math.min(window.devicePixelRatio, 1.5));
    const stage = await createStage(canvas, { physics: config.physics, opaque: true, resolution: resolution(home), manualLoop: true });
    // the layout mode's gizmo arrows need Babylon's own pointer input (the stage turns it off for the pet); the home's
    // clicks use pointer events, which it does not block. Hover picking is the home's own, so none on every move.
    stage.scene.attachControl();
    stage.scene.skipPointerMovePicking = true;

    let roomObj: LoadedObject;
    try {
        roomObj = await loadObject(stage.scene, room.path, "room");
    } catch (err) {
        console.error(err);
        return message(`房间文件读不了：<br />${room.path}<br />${String(err)}`);
    }
    if (roomObj.triangles > 500_000) console.warn(`[家] 房间有 ${roomObj.triangles} 个三角面，超过 50 万，可能会卡`);
    const furniture = new Map<string, LoadedObject>();

    // ---------- her ----------
    // what she wears here: one of her models, this room's own choice (its 衣柜 button and settings) or the pet's
    const herModel = state.wear.model;
    if (!herModel) return message("衣柜里还没有她的模型。<br />先在桌宠右键菜单里「添加模型」。");
    try {
        await loadModel(stage, herModel, config.physics, chestFor(config, herModel), config.bodyContact);
    } catch (err) {
        console.error(err);
        return message(`她的模型读不了：<br />${String(err)}`);
    }
    const herParts = attachParts(stage, state.wear.parts);
    if (config.renderStyle === "snowbreak") {
        try {
            applySnowbreakStyle(stage);
        } catch (err) {
            console.error("尘白禁区游戏风出错", err);
        }
    }

    // ---------- furniture and where she can walk ----------
    let nav: Nav | null = null;
    const walkMeshes = (): AbstractMesh[] => [...roomObj.meshes, ...[...furniture.values()].flatMap((f) => f.meshes)];
    async function rebuildNav(): Promise<void> {
        const meshes = walkMeshes();
        const next = await buildNav(meshes, boundsOf(roomObj.meshes));
        nav?.dispose();
        nav = next;
        if (!nav) console.warn("[家] 没有算出能走的地面：她只能直线走");
    }

    const bounds = boundsOf(roomObj.meshes);
    const centre: Vec3 = [(bounds.min.x + bounds.max.x) / 2, bounds.min.y, (bounds.min.z + bounds.max.z) / 2];
    const straight = (from: Vec3, to: Vec3): Vec3[] => [from, to];
    const planPath = (from: Vec3, to: Vec3): Vec3[] | null => (nav ? nav.path(from, to) : straight(from, to));

    // where she starts: the door, or the middle of the room
    const startSpot = (): { pos: Vec3; yaw: number } => {
        if (layout.door) return { pos: layout.door.pos, yaw: layout.door.yaw };
        const c = nav?.closest(centre, 60) ?? centre;
        return { pos: c, yaw: 0 };
    };

    let floorLevel = 0;
    let camRef: ReturnType<typeof setupCamera> | null = null;
    let her: Her;

    // layout mode needs her; her start needs the nav mesh; the nav mesh needs the furniture
    for (const f of layout.furniture) {
        try {
            const obj = await loadObject(stage.scene, f.path, `furniture-${f.id}`);
            obj.root.metadata = { unitScale: obj.root.scaling.x };
            obj.root.position.set(f.pos[0], f.pos[1], f.pos[2]);
            obj.root.rotation.y = (f.yaw * Math.PI) / 180;
            obj.root.scaling.setAll(f.scale * obj.root.scaling.x);
            furniture.set(f.id, obj);
        } catch (err) {
            console.warn(`[家] 家具 ${f.path} 读不了：`, err);
        }
    }
    await rebuildNav();
    floorLevel = startSpot().pos[1];

    her = await createHer(stage, {
        armPose: armPoseFor(config, herModel),
        clips: state.clips,
        idleMotion: config.idleMotion,
        planPath,
        viewer: () => camRef?.camera.position ?? new Vector3(0, 15, -40),
        start: startSpot(),
        seatTop: (p) => {
            // the seat's surface under where her hips go: the first thing below knee height above the floor
            const meshes = new Set(walkMeshes());
            const top = p.pos[1] + her.height * 0.45;
            const ray = new Ray(new Vector3(p.pos[0], top, p.pos[2]), new Vector3(0, -1, 0), her.height * 0.45 - 0.5);
            const hit = stage.scene.pickWithRay(ray, (m) => meshes.has(m));
            return hit?.hit && hit.pickedPoint && hit.pickedPoint.y > p.pos[1] + 1 ? hit.pickedPoint.y : null;
        }
    });

    // her violin goes into her hands while she plays
    attachViolin(stage, her, () => furniture);

    // ---------- camera, lights, mouse ----------
    const cam = setupCamera(stage.scene, { chest: () => her.chest(), head: () => her.head(), height: her.height });
    camRef = cam;
    cam.setObstacles(walkMeshes());
    const herMeshes = [stage.mesh!, ...stage.mesh!.getChildMeshes()];
    const furnitureMeshes = (): AbstractMesh[] => [...furniture.values()].flatMap((f) => f.meshes);
    const lighting = setupLighting(stage, cam.camera, herMeshes, {
        surfaces: () => [...roomObj.meshes, ...furnitureMeshes()],
        casters: furnitureMeshes,
        glowing: () => layout.glowing,
        chest: (out) => her.chest(out),
        height: her.height
    });
    lighting.apply(layout.lighting);

    let resolved: ResolvedPoint[] = [];
    const resolve = (): void => {
        resolved = layout.points.map((p) => resolvePoint(p, layout));
    };
    resolve();

    let saveTimer: number | undefined;
    let navTimer: number | undefined;
    const saveLayout = (): void => {
        window.clearTimeout(saveTimer);
        saveTimer = window.setTimeout(() => api.home.saveLayout(layout), 300);
    };

    let lastInput = performance.now();
    const noteInput = (): void => {
        lastInput = performance.now();
        document.body.classList.remove("idle-ui");
    };

    // ---------- going somewhere ----------
    /** Where she stands before she settles into a point: the first of its spots she can walk to from where she is */
    const approachFor = (p: ResolvedPoint): Vec3 => {
        const spots = approachSpots(p, her.approachDistance(p.kind) ?? undefined);
        if (!nav) return spots[0]!;
        const from = her.activity.standSpot;
        // she stands on the floor around the point, not on the bed or the sofa seat (they are walkable islands
        // for the nav mesh); rooms may have floors at several heights (a sunken lounge, a raised platform)
        const fallback = layout.door?.pos[1] ?? floorLevel;
        for (const s of spots) {
            const y = floorUnder(s[0], s[2], p.pos[1] + her.height * 0.1) ?? fallback;
            const c = nav.closest([s[0], y, s[2]], 6);
            if (c && Math.abs(c[1] - y) < 3 && nav.path(from, c)) return c;
        }
        return nav.closest(spots[0]!, 12) ?? spots[0]!;
    };
    /** The top of the floor (or whatever she could stand on) below a spot, looking down from `top` */
    const floorUnder = (x: number, z: number, top: number): number | null => {
        const meshes = new Set(walkMeshes());
        const ray = new Ray(new Vector3(x, top, z), new Vector3(0, -1, 0), her.height * 2);
        const hit = stage.scene.pickWithRay(ray, (m) => meshes.has(m));
        return hit?.hit && hit.pickedPoint ? hit.pickedPoint.y : null;
    };
    /** Why she would only stand by the violin instead of playing it, or null when she can play */
    const violinHint = (p: ResolvedPoint): string | null => {
        if (!her.mixer.has("violin")) return VIOLIN_NO_MOTION;
        if (!p.furniture || !furniture.has(p.furniture)) return VIOLIN_NO_INSTRUMENT;
        return null;
    };
    const goalForPoint = (p: ResolvedPoint): Goal => ({ type: "point", point: p, approach: approachFor(p) });
    let goingOnHerOwn = false;
    function sendTo(p: ResolvedPoint, own = false): void {
        goingOnHerOwn = own;
        if (!own && p.kind === "violin") {
            const hint = violinHint(p);
            if (hint) toast(hint, 6000);
        }
        if (p.kind === "custom" && p.motion) void her.prepareCustom(p.motion).then(() => her.goTo(goalForPoint(p)));
        else her.goTo(goalForPoint(p));
    }

    const pointer = setupPointer(canvas, stage.scene, cam, {
        her,
        points: () => resolved,
        floorMeshes: walkMeshes,
        label: $("hover-label"),
        handlers: {
            clickPoint(p) {
                noteInput();
                // she is there already: get up
                if (her.activity.at?.id === p.id) her.leave();
                else sendTo(p);
            },
            clickFloor(pos) {
                noteInput();
                const spot = nav ? nav.closest(pos, 4) : pos;
                if (!spot) return cantGo();
                goingOnHerOwn = false;
                her.goTo({ type: "spot", pos: spot, yaw: null, tag: null });
            },
            clickHer(x, y) {
                noteInput();
                if (her.activity.at) {
                    her.leave();
                    return;
                }
                void presets.react({ kind: "poke", zone: zoneAt(stage, touchBody, x, y, cam.camera) });
            },
            doubleClickHer() {
                noteInput();
                cam.closeUp(!cam.isCloseUp);
            },
            activity: noteInput
        }
    });

    const layoutMode = setupLayout({
        scene: stage.scene,
        cam,
        her,
        nav: () => nav,
        approachFor,
        floorY: () => layout.door?.pos[1] ?? floorLevel,
        layout,
        roomMeshes: roomObj.meshes,
        furniture,
        setClicks: (click, blocked) => pointer.setLayoutMode(click, blocked),
        suggested: state.suggested,
        glowStrength: () => layout.lighting.selfLit,
        changed(what) {
            resolve();
            saveLayout();
            updateContext();
            if (what === "furniture" || what === "glowing") lighting.refresh();
            if (what === "furniture") {
                cam.setObstacles(walkMeshes());
                window.clearTimeout(navTimer);
                navTimer = window.setTimeout(() => void rebuildNav(), 700);
            }
        }
    });

    // ---------- settings ----------
    const setLighting = (l: Lighting): void => {
        layout.lighting = l;
        lighting.apply(l);
        saveLayout();
        settings.refresh();
    };
    const settings = setupSettings({
        lighting: () => layout.lighting,
        setLighting,
        home: () => home,
        async setHome(patch) {
            home = await api.home.setSettings(patch);
            stage.engine.setHardwareScalingLevel(1 / resolution(home));
            settings.refresh();
        },
        clips: () => state.clips,
        music: () => state.music,
        roomPath: () => room.path,
        reload: () => location.reload()
    });

    // what she wears in this room: another model loads her again, in the dark
    let changing = false;
    const changeClothes = (): void => {
        if (changing) return;
        changing = true;
        settings.toggle(false);
        toast("她去换衣服……", 1500);
        fade.classList.add("on");
        markChanging();
        window.setTimeout(() => location.reload(), 700);
    };
    const wearBox = setupWearBox({ box: $("wear-box"), wear: state.wear, stage, parts: herParts, api: api.home, roomWord: "这个房间", changeClothes });
    api.home.onWearChanged((changed) => {
        if (changed) changeClothes();
    });
    api.home.onWearParts(() => {
        settings.toggle(true);
        settings.showTab("her");
        wearBox.reveal();
    });

    // ---------- talking ----------
    const voice = new VoicePlayer();
    reportSpeaking(voice, (on) => api.voice.speaking(on));
    const applyVoice = (status: VoiceStatus): void => {
        voice.setVolume(status.settings.volume);
        voice.setEndpoint(status.state === "ready" && status.settings.enabled ? (status.endpoint ?? null) : null);
    };
    api.voice.onStatus(applyVoice);
    applyVoice(await api.voice.getStatus());
    attachMouth(stage, her.behavior, voice);

    const actor = {
        setEmotion: (e: Emotion) => her.behavior.setEmotion(e),
        // standing actions (行礼, 抱臂 …) wait until she is on her feet
        doAction: (a: Action) => {
            if (actionAllowed(a, her.activity.posture)) her.behavior.doAction(a);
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
    const moodFace = followMood(api, (e) => her.behavior.setEmotion(e), () => chatUi.talking());
    $<HTMLInputElement>("chat-text").addEventListener("focus", noteInput);
    $<HTMLInputElement>("chat-text").addEventListener("keydown", noteInput);

    // her pre-made lines (arriving, a poke, leaving): chosen by the main process, played from their recordings
    const touchBody = TouchBody.of(stage.model);
    const presets = attachPresets({
        api,
        voice,
        place: "home",
        say: (text) => chatUi.say(text),
        sayPart: (text, hold) => chatUi.sayPart(text, hold),
        talking: () => chatUi.talking(),
        face: (e) => her.behavior.setEmotion(e),
        rest: () => her.behavior.setEmotion(moodFace.resting()),
        action: (a) => actor.doAction(a),
        tilt: () => her.behavior.poke(),
        // she turns her face away (she stays where she is in her home)
        turnAway: () => actor.doAction("别过脸")
    });
    // her other rooms: she moves on by herself now and then, you invite her (shared/whereabouts.ts)
    const place = state.herPlace
        ? attachWhereabouts({
              api,
              elsewhere: state.elsewhere,
              on: state.herPlace,
              presets,
              voice,
              talking: () => chatUi.talking(),
              fade,
              free: () => present && !leaving && !layoutMode.active && her.activity.phase !== "walk" && her.activity.phase !== "enter" && her.activity.phase !== "exit",
              inShower: () => false,
              asleep: () => false,
              busy: () => her.activity.phase === "hold",
              focusing: () => false,
              kind: "walk",
              doHere: () => false,
              lookAtYou: () => undefined,
              goingDark: () => playMusic(false),
              stayed: () => undefined
          })
        : null;
    /** She can't walk there: she says so (or, without a line, a note on screen) */
    function cantGo(): void {
        void presets.react({ kind: "unreachable" }).then((r) => {
            if (!r || r.kind !== "line") toast(UNREACHABLE);
        });
    }

    // what she is doing, for the conversation; she goes where a reply sends her
    let lastContext = "";
    function updateContext(force = false): void {
        const target = her.activity.goal?.type === "point" ? her.activity.goal.point : null;
        const place = placeText(room.name, { phase: her.activity.phase, point: her.activity.at, target });
        const names = [...new Set(resolved.map((p) => p.name))];
        const key = JSON.stringify([place, names]);
        if (!force && key === lastContext) return;
        lastContext = key;
        api.chat.setContext({ place, furniture: names.length ? names : null, elsewhere: elsewhereCtx });
    }
    api.chat.onEvent((e) => {
        place?.chat(e);
        if (e.type === "start") voice.stop();
        if (e.type === "sentence" && e.goTo && present) {
            const p = resolved.find((x) => x.name === e.goTo);
            if (p && her.activity.at?.id !== p.id) sendTo(p);
        }
        if (e.type === "user") noteInput();
    });

    // ---------- music while she plays ----------
    const audio = new Audio();
    audio.volume = 0.55;
    let fadeTimer: number | undefined;
    function playMusic(on: boolean, instrument: "piano" | "violin" = "piano"): void {
        window.clearInterval(fadeTimer);
        const pieces = on ? musicFor(state!.music, instrument) : [];
        if (on && pieces.length) {
            const file = pieces[Math.floor(Math.random() * pieces.length)]!;
            audio.src = "mmd-local://file" + ("/" + file.replace(/\\/g, "/").replace(/^\//, "")).split("/").map(encodeURIComponent).join("/");
            audio.volume = 0.55;
            void audio.play().catch(() => undefined);
        } else if (!on && !audio.paused) {
            fadeTimer = window.setInterval(() => {
                audio.volume = Math.max(0, audio.volume - 0.05);
                if (audio.volume <= 0.01) {
                    audio.pause();
                    window.clearInterval(fadeTimer);
                }
            }, 60);
        }
    }

    // ---------- coming in, going out ----------
    let present = true;
    let leaving = false;

    // you started focus time: at home she goes and practises the piano (and leaves you be)
    let focusing = false;
    api.life.onStatus((st) => {
        const now = !!st.focusUntil && Date.parse(st.focusUntil) > Date.now();
        if (now && !focusing && present) {
            const piano = resolved.find((p) => p.kind === "piano");
            if (piano && her.activity.at?.id !== piano.id) sendTo(piano, true);
        }
        focusing = now;
    });

    // while she is here, this window speaks her replies and listens (the pet steps aside)
    attachChatVoice(voice, () => true, () => present);
    const ears = setupEars({
        chatUi,
        voice,
        form: $<HTMLFormElement>("chat-input"),
        input: $<HTMLInputElement>("chat-text"),
        here: () => present
    });

    function walkIn(): void {
        const s = startSpot();
        if (!layout.door) {
            // no door marked yet: she is already there, facing you
            her.teleport(s.pos, s.yaw);
            cam.behind(s.yaw + 180);
            return;
        }
        her.teleport(s.pos, s.yaw);
        cam.behind(s.yaw);
        const [fx, fz] = forward(s.yaw);
        const inside: Vec3 = [s.pos[0] + fx * 18, s.pos[1], s.pos[2] + fz * 18];
        const spot = nav?.closest(inside, 10);
        if (spot) her.goTo({ type: "spot", pos: spot, yaw: null, tag: "in" });
    }

    function goOut(): void {
        if (leaving) return;
        leaving = true;
        layoutMode.toggle(false);
        settings.toggle(false);
        playMusic(false);
        const said = presets.react({ kind: "leave" }).catch(() => null);
        const door = layout.door;
        const spot = door ? (nav?.closest(door.pos, 10) ?? door.pos) : null;
        // at the door (or straight away without one): the room fades once she has finished seeing you off
        let finishing = false;
        const finish = async (): Promise<void> => {
            if (finishing) return;
            finishing = true;
            await said;
            await presets.finished(LEAVE_LINE_MS);
            fade.classList.add("on");
            api.chat.setContext(null);
            window.setTimeout(() => api.home.left(), 650);
        };
        if (!spot) return void window.setTimeout(() => void finish(), 900);
        her.goTo({ type: "spot", pos: spot, yaw: null, tag: "out" });
        // she can't get there (or takes too long): go anyway
        const giveUp = window.setTimeout(() => void finish(), 9000);
        her.onEvent((e) => {
            if ((e.type === "arrived" && e.goal.type === "spot" && e.goal.tag === "out") || e.type === "unreachable") {
                window.clearTimeout(giveUp);
                void finish();
            }
        });
    }

    api.home.onLeave(goOut);
    api.home.onPause(() => {
        present = false;
        playMusic(false);
        api.chat.setContext(null);
    });
    api.home.onResume(({ carried }) => {
        present = true;
        fade.classList.remove("on");
        walkIn();
        updateContext(true);
        // back from another desktop: she has seen you a moment ago, no welcome again; carried in through her door from
        // the desktop, she says so
        if (carried) window.setTimeout(() => void presets.react({ kind: "carried" }), 900);
    });
    // the pet changed clothes (or her render style or physics): the room has her change too, when it follows the pet
    api.home.onReloadModel(() => changeClothes());

    // ---------- buttons and keys ----------
    $("btn-out").addEventListener("click", goOut);
    $("btn-wardrobe").addEventListener("click", () => api.home.menu("wardrobe"));
    $("btn-rooms").addEventListener("click", () => api.home.menu("rooms"));
    if (state.herPlace) {
        $("btn-rooms").textContent = "邀请她去…";
        $("btn-rooms").title = "请她去别的房间、做点什么（她可以不去）";
    }
    $("btn-layout").addEventListener("click", () => {
        settings.toggle(false);
        layoutMode.toggle();
        $("btn-layout").classList.toggle("on", layoutMode.active);
    });
    $("btn-settings").addEventListener("click", () => {
        if (layoutMode.active) {
            layoutMode.toggle(false);
            $("btn-layout").classList.remove("on");
        }
        settings.toggle();
    });
    $("layout-done").addEventListener("click", () => $("btn-layout").classList.remove("on"));
    window.addEventListener("keydown", (e) => {
        noteInput();
        if (e.key !== "Escape" || e.isComposing) return;
        if (document.activeElement === $("chat-text")) return; // the chat bar closes itself
        if (layoutMode.active) {
            layoutMode.toggle(false);
            $("btn-layout").classList.remove("on");
        } else if (settings.open) settings.toggle(false);
        else if (cam.isCloseUp) cam.closeUp(false);
        else goOut();
    });

    // ---------- her doing things on her own ----------
    let lastOwnChoice = performance.now();
    her.onEvent((e) => {
        if (e.type === "phase") updateContext();
        // in through the door: she turns round to you
        if (e.type === "arrived" && e.goal.type === "spot" && e.goal.tag === "in") {
            const c = cam.camera.position;
            const p = her.activity.pos;
            her.activity.face(yawToward(c.x - p[0], c.z - p[2]));
        }
        // the piano from when she sits down; the violin once it is up on her shoulder
        const kind = her.activity.point?.kind;
        if (e.type === "arrived" && e.goal.type === "point" && e.goal.point.kind === "piano") playMusic(true, "piano");
        if (e.type === "phase" && e.phase === "hold" && kind === "violin") playMusic(true, "violin");
        if (e.type === "phase" && e.phase === "exit" && (kind === "piano" || kind === "violin")) playMusic(false);
        if (e.type === "unreachable" && !goingOnHerOwn) cantGo();
    });
    window.setInterval(() => {
        // the toolbar fades a little when you leave the mouse alone
        if (performance.now() - lastInput > 8000) document.body.classList.add("idle-ui");
        if (!present || leaving || layoutMode.active || !home.autonomy) return;
        const wait = home.autonomyMinutes * 60_000;
        const now = performance.now();
        if (now - lastInput < wait || now - lastOwnChoice < wait) return;
        if (her.activity.phase === "walk" || her.activity.phase === "enter" || her.activity.phase === "exit" || chatUi.talking()) return;
        lastOwnChoice = now;
        const pick = (): void => {
            const next = pickAutonomous(resolved, new Date().getHours(), her.activity.at?.id ?? null);
            if (next) sendTo(next, true);
            else {
                const here = her.activity.pos;
                const spot = nav?.randomAround(here, 40);
                if (spot) her.goTo({ type: "spot", pos: spot, yaw: null, tag: null });
            }
        };
        // now and then she goes to another of her rooms instead
        if (place) place.next(pick);
        else pick();
    }, 5000);

    // ---------- every frame ----------
    const headTmp = new Vector3();
    let last = performance.now();
    let lastFrame = 0;
    stage.engine.runRenderLoop(() => {
        if (!present) return; // swiped away: nothing to draw
        const now = performance.now();
        // frame rate cap (30 fps saves battery)
        if (home.fps <= 30 && now - lastFrame < 1000 / 31) return;
        lastFrame = now;
        const dt = Math.min(0.05, (now - last) / 1000) || 1 / 60;
        last = now;
        cam.update(dt);
        pointer.update(dt);
        stage.scene.render();
        placeBubble();
    });

    const IDENTITY = Matrix.Identity();
    /** The bubble floats beside her head, on the side with more room */
    function placeBubble(): void {
        if (!bubble.classList.contains("show")) return;
        her.head(headTmp);
        headTmp.y += her.height * 0.04;
        const engine = stage.engine;
        const p = Vector3.Project(headTmp, IDENTITY, stage.scene.getTransformMatrix(), cam.camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight()));
        const s = canvas.clientWidth / engine.getRenderWidth();
        const x = p.x * s;
        const y = p.y * s;
        const w = bubble.offsetWidth;
        const h = bubble.offsetHeight;
        const gap = Math.max(40, (her.height * 0.22 * canvas.clientHeight) / Math.max(1, cam.camera.radius * 1.2));
        const right = x + gap + w < canvas.clientWidth - 12 || x < canvas.clientWidth / 2;
        const left = right ? x + gap : x - gap - w;
        const top = Math.min(canvas.clientHeight - h - 90, Math.max(12, y - h - 6));
        bubble.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    }

    // ---------- start ----------
    walkIn();
    updateContext(true);
    window.setTimeout(() => loading.classList.add("done"), 250);
    const greeted = layout.points.length === 0;
    // she came here herself or because you asked (you followed her), or you were away a while: no hello
    const quietArrival = state.arrival?.via === "self" || state.arrival?.via === "invite" || state.arrival?.via === "back";
    window.setTimeout(() => {
        if (!quietArrival) void presets.react({ kind: state.carried ? "carried" : "arrive" });
        if (greeted) toast("点右上角「布置」告诉她哪里是沙发、钢琴和床。", 5000);
    }, 1100);
    if (stage.model && !stage.hasIdleMotion) stage.model.initializePhysics();

    // Debug / tests: inspect the live home
    if (api.debug) {
        (window as unknown as { __home: unknown }).__home = {
            stage,
            her,
            cam,
            pointer,
            layoutMode,
            settings,
            layout,
            furniture,
            lighting,
            setLighting,
            presetLighting,
            violinHint,
            chatUi,
            voice,
            ears,
            nav: () => nav,
            resolved: () => resolved,
            sendTo: (id: string) => {
                const p = resolved.find((x) => x.id === id);
                if (p) sendTo(p);
            },
            goOut,
            presets,
            zoneAt: (x: number, y: number) => zoneAt(stage, touchBody, x, y, cam.camera),
            context: () => (lastContext ? JSON.parse(lastContext) : null),
            room: roomObj,
            /** Where a point in the room is on the screen (CSS pixels), for clicking it in tests */
            screenOf: (v: Vec3) => {
                const engine = stage.engine;
                const vp = cam.camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight());
                const p = Vector3.Project(new Vector3(v[0], v[1], v[2]), IDENTITY, stage.scene.getTransformMatrix(), vp);
                const k = canvas.clientWidth / engine.getRenderWidth();
                return { x: p.x * k, y: p.y * k };
            }
        };
    }
}

void boot().catch((err) => {
    console.error(err);
    message(`家没能打开：<br />${String(err)}`);
});

/** Keeps a reference so the bundler does not drop the type-only import of HomeState */
export type { HomeState };
export type { Stage };
