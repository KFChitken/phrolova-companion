// The workshop window: models from the wardrobe (or any PMX) on a stage of their own, to try lights, render looks,
// expressions, poses and motions, alone or up to four together; a dance plays with its own camera and music. Nothing here changes the pet: settings live in
// userData/workshop.json and files in ~/Documents/弗洛洛工坊/.
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";

import type { CompanionApi } from "../../../preload/index";
import type { Side } from "../../../shared/bones";
import { clonePose, cleanPose, emptyPose, mirrorPose, type PoseData } from "../../../shared/pose";
import { retargetPose } from "../../../shared/poseMap";
import { emptyTimeline, type TimelineData } from "../../../shared/timeline";
import { groupByGame, groupTitle } from "../../../shared/wardrobe";
import { newCastMember, type WorkshopState } from "../../../shared/workshop";
import { armRotations } from "../armPose";
import { type Actor, Cast, type FileMotion } from "./cast";
import { setupBlushCard } from "./blushCard";
import { Combos } from "./combo";
import { PoseEditor } from "./editor";
import { PoseGizmo } from "./gizmo";
import { Library, nameList } from "./library";
import { type ParkedMedia, StageMedia } from "./media";
import { Panels } from "./panels";
import { onViewPlane } from "./poseMath";
import { toQuat } from "./rig";
import { WorkshopScene } from "./scene";
import { SetPieces } from "./sets";
import { TimelineUi } from "./timelineUi";
import { type TweakState, Tweaks } from "./tweak";
import { toast } from "./ui";

declare global {
    interface Window {
        companion: CompanionApi;
    }
}

const api = window.companion.workshop;
const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

const app = $("app");
const view = $("view");
const canvas = $<HTMLCanvasElement>("scene");
const busy = $("busy");
const modelSelect = $<HTMLSelectElement>("model-select");
const undoBtn = $<HTMLButtonElement>("undo");
const redoBtn = $<HTMLButtonElement>("redo");
const fovInput = $<HTMLInputElement>("fov");
const shotScale = $<HTMLSelectElement>("shot-scale");
const allBtn = $<HTMLButtonElement>("frame-all");
const resetBtn = $<HTMLButtonElement>("reset-all");

type FrameKind = "all" | "full" | "half" | "face" | "hand";

async function start(): Promise<void> {
    const state: WorkshopState = await api.getState();
    const settings = state.settings;
    let models = state.models;
    let petArmPose = state.petArmPose;
    let petChest = state.petChest;
    let framedOnce = false;

    let saveTimer = 0;
    const save = (): void => {
        window.clearTimeout(saveTimer);
        saveTimer = window.setTimeout(() => api.saveSettings(settings), 300);
    };
    window.addEventListener("beforeunload", () => {
        window.clearTimeout(saveTimer);
        api.saveSettings(settings);
    });

    busy.textContent = "正在准备…";
    const scene = await WorkshopScene.create(canvas);
    const cam = scene.camera;
    // a dance's camera and music: rows of their own on the timeline
    const media = new StageMedia(scene, () => layout());

    const editor = new PoseEditor(() => false);
    editor.symmetry = settings.symmetry;

    const applyLight = (): void => {
        scene.applyLight(settings.light);
        view.classList.toggle("checker", settings.light.background === "transparent");
    };
    const applyRender = (): void => scene.applyRender(settings.render);

    // the rest of the window is made below; the people on the stage tell it when something changes
    let panels: Panels | null = null;
    let gizmo: PoseGizmo | null = null;
    let timeline: TimelineUi | null = null;
    let tweaks: Tweaks | null = null;
    let sets: SetPieces | null = null;
    /** 撤销「还原」 (until something else changes) */
    let resetUndo: (() => Promise<void>) | null = null;

    const fillModels = (): void => {
        const option = ({ item: m, label }: { item: (typeof models)[number]; label: string }): HTMLOptionElement => {
            const o = document.createElement("option");
            o.value = m.path;
            o.textContent = label + (m.missing ? "（文件找不到）" : "");
            o.disabled = m.missing;
            return o;
        };
        const group = (label: string, character: string | null, list: { item: (typeof models)[number]; label: string }[]): HTMLOptGroupElement => {
            const g = document.createElement("optgroup");
            g.label = label;
            g.append(
                ...list.map((x) => {
                    const o = option(x);
                    if (character) o.dataset["character"] = character;
                    return o;
                })
            );
            return g;
        };
        // same order as the wardrobe menu: by game (鸣潮 first), then character (弗洛洛 first)
        const opts: HTMLElement[] = [];
        for (const g of groupByGame(models)) for (const c of g.characters) opts.push(group(groupTitle(g.game, c.character), c.character, c.items));
        modelSelect.replaceChildren(...opts);
        const current = cast.selected?.member.path ?? null;
        if (!models.some((m) => m.path === current)) {
            const o = document.createElement("option");
            o.value = "";
            o.textContent = "选一个模型…";
            modelSelect.prepend(o);
        }
        modelSelect.value = current ?? "";
        // closed, the list shows only the chosen one: say whose it is (「默认」 alone says nothing)
        const chosen = modelSelect.selectedOptions[0];
        if (chosen?.dataset["character"] && !chosen.textContent!.startsWith(chosen.dataset["character"])) chosen.textContent = `${chosen.dataset["character"]} · ${chosen.textContent}`;
        modelSelect.title = cast.actors.length > 1 ? "选中的这个人换成哪个模型（姿势和关键帧跟过去）" : "衣柜里的模型（桌宠和工坊共用），按游戏和角色分组";
    };
    const syncUndo = (): void => {
        // 边播边调: while a motion from a file is on her, ⌘Z goes back through the face changes made on top of it
        const tw = tweaks?.active() ? tweaks : null;
        undoBtn.disabled = !resetUndo && !(tw ? tw.canUndo : editor.canUndo);
        redoBtn.disabled = !(tw ? tw.canRedo : editor.canRedo);
    };
    /** The timeline grows a row per person (and for the camera and the music) */
    const layout = (): void => {
        const n = timeline?.rowCount() ?? cast.actors.length;
        app.style.setProperty("--tl", n > 1 ? `${104 + 28 * n}px` : "132px");
        allBtn.hidden = cast.visible().length < 2;
        requestAnimationFrame(() => {
            scene.engine.resize();
            timeline?.render();
        });
    };

    const cast: Cast = new Cast({
        scene,
        editor,
        settings,
        save,
        models: () => models,
        petArmPose: (path) => petArmPose[path] ?? null,
        petChest: (path) => petChest[path] ?? { mode: "auto", strength: "mid" },
        pickModel: async () => {
            const r = await api.pickModel();
            if (!r) return null;
            models = r.models;
            ({ petArmPose, petChest } = await api.getState());
            fillModels();
            return r.path;
        },
        forget: (a) => timeline?.forget(a),
        changed: () => {
            gizmo?.reset();
            panels?.rebuild();
            fillModels();
            syncUndo();
            layout();
            sets?.castChanged();
        },
        placed: (a) => {
            // moved while a dance is on her: it goes with that play of it (边播边调)
            if (a.fileMotion) tweaks?.moved(a);
            panels?.sync();
        },
        posing: () => !!gizmo?.active,
        busy: (text) => {
            busy.hidden = text === null;
            if (text !== null) busy.textContent = text;
        },
        settled: (_a, added) => {
            if (!framedOnce && cast.actors.every((x) => x.rig) && !media.following) {
                cam.alpha = -Math.PI / 2;
                cam.beta = Math.PI / 2.1;
                frame(cast.visible().length > 1 ? "all" : "full", false);
                framedOnce = true;
            } else if (added) frame("all");
        },
        extraChips: () => sets?.chips() ?? []
    });

    timeline = new TimelineUi({
        scene,
        actors: () => cast.actors,
        selected: () => cast.selected,
        select: (a) => cast.select(a),
        name: (a) => cast.nameOf(a),
        editor,
        setTimeline: (a, t) => {
            a.member.timeline = t;
            save();
        },
        showPose: (a, pose) => {
            if (a === cast.selected) {
                editor.show(pose);
                return;
            }
            const p = cleanPose(pose);
            a.member.pose = p;
            if (a.rig) a.rig.pose = p;
            save();
        },
        media,
        attach: () => void library.attach(null),
        motionChanged: (a, same) => {
            tweaks?.motionChanged(a, same);
            if (!same) resetUndo = null;
            gizmo?.reset();
            panels?.sync();
            syncUndo();
        },
        stageLengths: () => sets?.lengths() ?? [],
        released: (owner) => sets?.release(owner)
    });

    tweaks = new Tweaks({
        api,
        cast,
        timeline: () => timeline,
        changed: () => {
            panels?.sync();
            syncUndo();
        }
    });

    gizmo = new PoseGizmo({
        scene,
        // someone hidden is not posed by the mouse (her dots would float in the air), nor someone a motion from a file
        // moves (her pose does not show: 「取出这一帧」 first)
        rig: () => (cast.selected && !cast.selected.member.hidden && !cast.selected.fileMotion ? cast.rig : null),
        editor,
        localAxes: () => settings.localAxes,
        allBones: () => settings.allBones,
        showBones: () => settings.render.bones,
        onSelect: (sel) => panels?.selected(sel)
    });

    const setPartsHidden = (hidden: string[]): void => {
        const path = cast.selected?.member.path;
        if (!path) return;
        settings.hiddenParts[path] = hidden;
        save();
        // the same model may stand there twice: both follow
        for (const a of cast.actors) {
            if (a.member.path === path) a.rig?.setHiddenParts(hidden);
        }
    };

    /** 「把她的姿势抄过来」: someone else's pose (as she shows it now) onto the one being edited, mirrored or not */
    const copyPose = (fromId: number, mirror: boolean): void => {
        const from = cast.actors.find((a) => a.id === fromId);
        const to = cast.selected;
        const r = to?.rig;
        if (!from || !to || !r || from === to) return;
        let pose: PoseData = cast.poseOf(from);
        if (mirror) pose = mirrorPose(pose, (n) => r.byName.has(n) || r.morphNames.includes(n));
        const fitted = retargetPose(pose, r.bones.map((b) => b.name), r.morphNames.filter((n) => !r.switchNames.has(n)));
        if (timeline?.fileMotion) timeline.stopFileMotion();
        if (timeline?.playing) timeline.pause();
        editor.replace(fitted.pose, "copy");
        const lack: string[] = [];
        if (fitted.missingBones.length) lack.push(`没有这些骨骼：${nameList(fitted.missingBones)}`);
        if (fitted.missingMorphs.length) lack.push(`没有这些表情：${nameList(fitted.missingMorphs)}`);
        toast(`抄好了「${cast.nameOf(from)}」的姿势${mirror ? "（左右镜像）" : ""}${lack.length ? `（这个模型${lack.join("；")}，跳过了）` : ""}`, lack.length ? 4200 : 2600);
    };

    panels = new Panels({
        settings,
        save,
        scene,
        rig: () => cast.rig,
        editor,
        gizmo,
        applyLight,
        applyRender,
        lookChanged: () => {
            applyLight();
            applyRender();
            panels?.rebuild();
        },
        petArmPose: () => (cast.selected ? (petArmPose[cast.selected.member.path] ?? null) : null),
        chest: () => {
            const a = cast.selected;
            if (!a?.rig) return null;
            return { ...(petChest[a.member.path] ?? { mode: "auto", strength: "mid" }), why: a.rig.loaded.chest.why };
        },
        setChest: async (mode, strength) => {
            const a = cast.selected;
            if (!a?.rig) return;
            const path = a.member.path;
            const saved = await api.setChest(path, mode, strength);
            if (!saved) return;
            petChest = { ...petChest, [path]: saved };
            // the chest is set up before the physics is built: her model loads again (pose and spot stay)
            await cast.setModel(a, path);
            panels?.rebuild();
        },
        armPoseToPose: (arm) => {
            const r = cast.rig;
            if (!r) return {};
            const out: Record<string, [number, number, number, number]> = {};
            for (const x of armRotations({ model: r.loaded.model }, arm)) out[x.name] = toQuat(x.rotation);
            return out;
        },
        missing: () => cast.selected?.missing ?? null,
        setPartsHidden,
        setSwitches: (on, outfit) => {
            const path = cast.selected?.member.path;
            if (!path) return;
            settings.switchesOn[path] = on;
            if (outfit) (settings.outfits ??= {})[path] = outfit;
            else if (settings.outfits) delete settings.outfits[path];
            for (const a of cast.actors) if (a.rig && a.member.path === path) a.rig.switchesOn = new Set(on);
            save();
        },
        setAutoBlink: (on) => {
            settings.autoBlink = on;
            for (const a of cast.actors) if (a.rig) a.rig.autoBlink = on;
            save();
        },
        stage: {
            count: () => cast.actors.length,
            name: () => (cast.selected ? cast.nameOf(cast.selected) : ""),
            place: () => cast.selected?.member.place ?? null,
            setPlace: (p, final) => {
                if (cast.selected) cast.setPlace(cast.selected, p, final);
            },
            lineUp: (kind) => {
                cast.lineUp(kind);
                frame("all");
            },
            gaze: () => cast.selected?.member.gaze ?? "fixed",
            setGaze: (g) => {
                const a = cast.selected;
                if (!a) return;
                a.member.gaze = g;
                if (a.rig) a.rig.gaze = g;
                save();
            },
            others: () => cast.actors.filter((a) => a !== cast.selected && a.rig).map((a) => ({ id: a.id, name: cast.nameOf(a), color: a.color })),
            copyPose
        },
        tweak: tweaks,
        playingName: () => cast.selected?.fileMotion?.name ?? null
    });

    const showTimeline = (on = true): void => {
        settings.showTimeline = on;
        app.classList.toggle("no-time", !on);
        save();
        requestAnimationFrame(() => {
            scene.engine.resize();
            timeline?.render();
        });
    };
    const showLibrary = (on: boolean): void => {
        settings.showLibrary = on;
        app.classList.toggle("no-lib", !on);
        save();
        requestAnimationFrame(() => scene.engine.resize());
    };

    const screenshot = async (): Promise<void> => {
        try {
            const blob = await scene.screenshot(settings.screenshotScale);
            const r = await api.write("shot", "", new Uint8Array(await blob.arrayBuffer()));
            if ("error" in r) toast(`截图没存上：${r.error}`, 4200);
            else {
                toast(`截图存好了：截图 / ${r.name}.png${settings.light.background === "transparent" ? "（透明背景）" : ""}`);
                if (library.kind === "shot") void library.refresh();
            }
        } catch (e) {
            toast(`截图失败：${e instanceof Error ? e.message : String(e)}`, 4200);
        }
    };

    sets = new SetPieces({
        api,
        scene,
        settings,
        save,
        cast,
        libraryDir: state.libraryDir,
        timeline: () => timeline,
        busy: (text) => {
            busy.hidden = text === null;
            if (text !== null) busy.textContent = text;
        },
        showLibrary: () => {
            showLibrary(true);
            library.show("set");
        },
        pictured: () => {
            if (library.kind === "set") void library.refresh();
        }
    });
    const setPieces = sets;

    const combos: Combos = new Combos({
        api,
        scene,
        cast,
        editor,
        timeline,
        media,
        frameAll: () => frame("all"),
        modelsChanged: (m) => {
            models = m;
            fillModels();
            cast.renderBar();
        },
        thumbnail: (): Promise<Uint8Array | undefined> => library.thumbnail(),
        showTimeline: () => showTimeline(true),
        tweaks,
        sets: setPieces
    });


    const library: Library = new Library({
        api,
        scene,
        rig: () => cast.rig,
        editor,
        timeline,
        settings,
        save,
        timelineData: () => cast.selected?.member.timeline ?? emptyTimeline(),
        setTimeline: (t) => {
            const a = cast.selected;
            if (!a) return;
            a.member.timeline = t;
            save();
            timeline?.render();
        },
        motionName: () => cast.selected?.member.motionName ?? null,
        setMotionName: (name) => {
            if (cast.selected) cast.selected.member.motionName = name;
            save();
        },
        lookChanged: () => {
            applyLight();
            applyRender();
            panels?.rebuild();
        },
        media,
        showTimeline: () => showTimeline(true),
        screenshot,
        cast,
        combos,
        models: () => models,
        sets: setPieces
    });

    // ---------- the pose follows the editor ----------

    editor.onChange((why) => {
        // changed by hand since 「还原」: ⌘Z goes back through those first
        if (why !== "reset" && why !== "load" && why !== "show") resetUndo = null;
        const a = cast.selected;
        if (a) {
            if (a.rig) a.rig.pose = editor.pose;
            a.member.pose = editor.pose;
        }
        save();
        syncUndo();
    });

    // ---------- models ----------

    api.onModels((m) => {
        models = m;
        // a model taken out of the wardrobe (管理模型): whoever wears it leaves the stage
        const gone = cast.actors.filter((a) => !models.some((x) => x.path === a.member.path));
        for (const a of gone) cast.remove(a, true);
        if (gone.length && !cast.actors.length) {
            busy.hidden = false;
            busy.textContent = "台上没有人了：在上面的模型列表里选一个";
        }
        fillModels();
        cast.renderBar();
    });
    // the pet's right-click menu may have changed a chest setting meanwhile: the 物理 rows show it when she comes back
    window.addEventListener("focus", async () => {
        ({ petArmPose, petChest } = await api.getState());
    });

    /** The model of the one being edited (or the first one on an empty stage) */
    const openModel = async (path: string): Promise<boolean> => {
        if (!path) return false;
        const a = cast.selected;
        if (a) return cast.setModel(a, path);
        return !!(await cast.add(path));
    };

    modelSelect.addEventListener("change", () => void openModel(modelSelect.value));
    $("manage-models").addEventListener("click", () => api.manageModels());
    setupBlushCard({
        refresh: api.refreshBlush,
        set: api.setBlush,
        onProgress: api.onBlushProgress,
        open: (path) => void openModel(path),
        // her model again, with or without the blush (pose and spot stay)
        reload: async (paths) => {
            for (const a of [...cast.actors]) if (a.rig && (!paths || paths.includes(a.member.path))) await cast.setModel(a, a.member.path);
            panels?.rebuild();
        }
    });
    $("open-other").addEventListener("click", async () => {
        const r = await api.pickModel();
        if (!r) return;
        models = r.models;
        ({ petArmPose, petChest } = await api.getState());
        fillModels();
        await openModel(r.path);
    });

    // ---------- undo ----------

    const undo = (what: "undo" | "redo"): void => {
        const active = document.activeElement as HTMLElement | null;
        if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA") && (active as HTMLInputElement).type === "text") {
            document.execCommand(what);
            return;
        }
        if (what === "undo" && resetUndo) {
            const back = resetUndo;
            resetUndo = null;
            void back();
            return;
        }
        if (tweaks?.active()) {
            tweaks.undo(what);
            return;
        }
        if (timeline?.playing) timeline.pause();
        if (what === "undo") editor.undo();
        else editor.redo();
    };
    undoBtn.addEventListener("click", () => undo("undo"));
    redoBtn.addEventListener("click", () => undo("redo"));
    api.onUndo(undo);

    // ---------- 还原 ----------

    interface Before {
        a: Actor;
        fileMotion: FileMotion | null;
        pose: PoseData;
        timeline: TimelineData;
        motionName: string | null;
        tweak: TweakState;
    }
    /** The camera and music the last 「还原」 put aside (let go at the next one, unless they came back) */
    let parkedLast: ParkedMedia | null = null;

    /**
     * 「还原」: everyone stops her motion and pose (keyframes and opened dances come off, expressions go to 0, she
     * stands as her model is made) and the dance's camera and music go; where each one stands stays. 撤销 (or ⌘Z
     * before anything else changes) puts it all back.
     */
    const resetAll = (): void => {
        const tl = timeline;
        const tw = tweaks;
        if (!tl || !tw) return;
        const wasPlaying = tl.playing;
        const frameAt = tl.frame;
        const before: Before[] = cast.actors.map((a) => ({
            a,
            fileMotion: a.fileMotion,
            pose: a === cast.selected ? clonePose(editor.pose) : clonePose(a.member.pose ?? emptyPose()),
            timeline: structuredClone(a.member.timeline),
            motionName: a.member.motionName,
            tweak: a.tweak
        }));
        const posed = (p: PoseData): boolean => Object.keys(p.bones).length > 0 || Object.keys(p.morphs).length > 0 || !!p.ikOff?.length;
        if (!before.some((b) => b.fileMotion || b.timeline.keys.length || posed(b.pose)) && !media.camera && !media.music) {
            toast("大家已经是默认的样子了");
            return;
        }
        tl.pause();
        if (parkedLast) media.letGo(parkedLast);
        const parked = media.park();
        parkedLast = parked;
        for (const a of cast.actors) {
            tl.stopFileMotion(a);
            a.member.timeline = { ...emptyTimeline(), loop: a.member.timeline.loop, speed: a.member.timeline.speed };
            a.member.motionName = null;
            if (a === cast.selected) editor.replace(emptyPose(), "reset");
            else {
                a.member.pose = emptyPose();
                if (a.rig) a.rig.pose = a.member.pose;
            }
        }
        tl.seek(0);
        save();
        gizmo?.reset();
        panels?.sync();
        layout();

        let done = false;
        const back = async (): Promise<void> => {
            if (done) return;
            done = true;
            tl.pause();
            for (const b of before) {
                const a = b.a;
                if (!cast.actors.includes(a)) continue;
                a.member.timeline = b.timeline;
                a.member.motionName = b.motionName;
                if (a === cast.selected) editor.replace(b.pose, "reset");
                else {
                    a.member.pose = b.pose;
                    if (a.rig) a.rig.pose = b.pose;
                }
                if (b.fileMotion && a.rig) {
                    await tl.openFileMotion(b.fileMotion, a, false);
                    tw.restore(a, b.tweak);
                }
            }
            media.unpark(parked);
            if (parkedLast === parked) parkedLast = null;
            tl.seek(frameAt);
            if (wasPlaying) await tl.play();
            save();
            gizmo?.reset();
            panels?.sync();
            layout();
            syncUndo();
            toast("撤销了「还原」，回到刚才的样子");
        };
        resetUndo = back;
        syncUndo();
        toast("都还原了：大家停下动作和姿势，回到默认站姿（站的位置没变）", 7000, {
            label: "撤销",
            run: () => {
                if (resetUndo === back) resetUndo = null;
                void back();
            }
        });
    };
    resetBtn.addEventListener("click", resetAll);

    // ---------- camera ----------

    /** Where a point is on screen, in CSS pixels of the view */
    const screenOf = (p: Vector3): { x: number; y: number } => {
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        const s = Vector3.Project(p, Matrix.Identity(), scene.scene.getTransformMatrix(), scene.view.viewport.toGlobal(w, h));
        return { x: s.x, y: s.y };
    };

    let tween: { from: Vector3; to: Vector3; r0: number; r1: number; t0: number } | null = null;
    scene.scene.onBeforeRenderObservable.add(() => {
        if (!tween) return;
        const k = Math.min(1, (performance.now() - tween.t0) / 260);
        const e = k * k * (3 - 2 * k);
        cam.target.copyFrom(Vector3.Lerp(tween.from, tween.to, e));
        cam.radius = tween.r0 + (tween.r1 - tween.r0) * e;
        if (k >= 1) tween = null;
    });
    const moveCamera = (target: Vector3, radius: number, animate: boolean): void => {
        if (!animate) {
            tween = null;
            cam.target.copyFrom(target);
            cam.radius = radius;
            return;
        }
        tween = { from: cam.target.clone(), to: target, r0: cam.radius, r1: radius, t0: performance.now() };
    };

    /** The user moves the view while the dance's camera has it: it is handed over, from where it is */
    const letGo = (): void => {
        if (!media.following) return;
        media.leave();
        toast("不跟镜头了：画面交给你转。想再跟，在时间轴「镜头」那一行勾上「跟镜头」", 3600);
    };
    /** Framing someone (the buttons, F): the dance's camera lets go of the view first */
    const frameByUser = (kind: FrameKind): void => {
        letGo();
        frame(kind);
    };
    /** While the dance's camera is followed, the view is its; framing by itself (someone came on stage) waits */
    const frame = (kind: FrameKind, animate = true): void => {
        if (media.following) return;
        const aspect = Math.max(0.2, canvas.clientWidth / Math.max(1, canvas.clientHeight));
        const fit = (center: Vector3, size: number): void => {
            const radius = (size / 2 / Math.tan(cam.fov / 2)) * Math.max(1, 0.75 / aspect);
            moveCamera(center, Math.max(1e-3, radius), animate);
        };
        if (kind === "all") {
            // everyone who is drawn, whole, side by side as the camera sees them
            const people = cast.visible();
            if (!people.length) return;
            const min = new Vector3(Infinity, 0, Infinity);
            const max = new Vector3(-Infinity, -Infinity, -Infinity);
            for (const a of people) {
                const r = a.rig!;
                for (const b of r.bones) {
                    if (b.physics) continue;
                    const p = r.worldPosition(b);
                    min.minimizeInPlace(p);
                    max.maximizeInPlace(p);
                }
                const head = r.bone(r.handles.head);
                if (head) max.y = Math.max(max.y, r.worldPosition(head).y + 0.12 * r.height);
            }
            const right = cam.getDirection(Vector3.Right());
            const width = Math.abs(right.x) * (max.x - min.x) + Math.abs(right.z) * (max.z - min.z);
            const height = max.y - min.y;
            // a little room above their heads for the names and the bar of chips
            const center = Vector3.Center(min, max).add(new Vector3(0, 0.05 * height, 0));
            fit(center, Math.max(height * 1.3, ((width + 0.25 * height) * 1.08) / aspect));
            return;
        }
        const r = cast.rig;
        if (!r) return;
        const H = r.height;
        const pos = (name: string | null | undefined): Vector3 | null => {
            const b = r.bone(name);
            return b ? r.worldPosition(b) : null;
        };
        const head = pos(r.handles.head) ?? new Vector3(0, H, 0);
        let center: Vector3;
        let size: number;
        if (kind === "full") {
            let lo = 0;
            let hi = head.y + 0.12 * H;
            for (const b of r.bones) {
                if (b.physics) continue;
                const p = r.worldPosition(b);
                lo = Math.min(lo, p.y);
                hi = Math.max(hi, p.y);
            }
            const mid = pos(r.handles.center) ?? head;
            center = new Vector3(mid.x, (lo + hi) / 2, mid.z);
            size = (hi - lo) * 1.12;
        } else if (kind === "half") {
            const waist = pos("上半身") ?? pos(r.handles.center) ?? new Vector3(head.x, head.y * 0.6, head.z);
            const top = head.y + 0.14 * H;
            const bottom = waist.y - 0.1 * H;
            center = new Vector3(head.x, (top + bottom) / 2, head.z);
            size = (top - bottom) * 1.1;
        } else if (kind === "face") {
            const eyes = pos(r.handles.eyes);
            center = eyes ? eyes.clone() : head.add(new Vector3(0, 0.05 * H, 0));
            size = 0.2 * H;
        } else {
            const sel = gizmo?.selected ?? null;
            const side: Side = sel && (sel.kind === "hand" || sel.kind === "foot") ? sel.side : sel?.kind === "bone" && sel.name.startsWith("左") ? "左" : "右";
            const h = r.handles.hands[side];
            const wrist = pos(h?.wrist);
            const tip = pos(h?.tip);
            if (!wrist) return;
            center = tip ? Vector3.Center(wrist, tip) : wrist;
            size = 0.16 * H;
        }
        fit(center, size);
    };
    for (const b of Array.from(document.querySelectorAll<HTMLButtonElement>("#toolbar [data-frame]"))) {
        b.addEventListener("click", () => frameByUser(b.dataset["frame"] as FrameKind));
    }

    // focal length: the slider goes from wide (left) to long (right); what is framed stays the same size
    const setFov = (deg: number): void => {
        const before = cam.fov;
        cam.fov = (deg * Math.PI) / 180;
        cam.radius *= Math.tan(before / 2) / Math.tan(cam.fov / 2);
        settings.fov = deg;
        save();
    };
    cam.fov = (settings.fov * Math.PI) / 180;
    fovInput.value = String(100 - settings.fov);
    fovInput.addEventListener("input", () => setFov(100 - Number(fovInput.value)));

    // the wheel: zoom toward what is under the mouse (mouse wheel, pinch); two fingers on a trackpad pan.
    // Zooming moves the camera toward that point (her skin, or the plane of the centre when there is nothing), so
    // there is no limit: it gets closer and closer without ever going through.
    let pivot: { x: number; y: number; at: number; point: Vector3 | null } | null = null;
    const pivotAt = (x: number, y: number): Vector3 | null => {
        const now = performance.now();
        if (!pivot || now - pivot.at > 300 || Math.hypot(pivot.x - x, pivot.y - y) > 4) pivot = { x, y, at: now, point: scene.surfaceAt(x, y) };
        pivot.at = now;
        return pivot.point;
    };
    const viewDir = (): Vector3 => cam.target.subtract(cam.position).normalize();
    /** Put the orbit centre at `point` without turning: the camera slides, `point` comes to the middle */
    const centreOn = (point: Vector3): void => {
        const dir = viewDir();
        const depth = Vector3.Dot(point.subtract(cam.position), dir);
        moveCamera(point, Math.max(1e-3, depth), true);
    };
    view.addEventListener(
        "wheel",
        (e: WheelEvent) => {
            e.preventDefault();
            letGo();
            tween = null;
            const legacy = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY;
            const trackpad = !e.ctrlKey && !e.altKey && e.deltaMode === 0 && (e.deltaX !== 0 || (legacy !== undefined && legacy !== 0 && legacy === -3 * e.deltaY));
            const rect = canvas.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const y = e.clientY - rect.top;
            const dir = viewDir();
            if (trackpad && !e.shiftKey) {
                const worldPerPx = (2 * cam.radius * Math.tan(cam.fov / 2)) / Math.max(1, canvas.clientHeight);
                const right = cam.getDirection(Vector3.Right());
                const up = cam.getDirection(Vector3.Up());
                cam.target.addInPlace(right.scale(e.deltaX * worldPerPx)).addInPlace(up.scale(-e.deltaY * worldPerPx));
                return;
            }
            const lines = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
            const speed = e.ctrlKey ? 0.01 : 0.0015;
            let f = Math.exp(Math.max(-0.5, Math.min(0.5, e.deltaY * lines * speed)));
            const ray = scene.scene.createPickingRay(x, y, Matrix.Identity(), cam);
            const point = pivotAt(x, y) ?? onViewPlane(ray.origin, ray.direction, cam.target, dir) ?? cam.target.clone();
            const from = cam.position.clone();
            const dist = Vector3.Distance(point, from);
            if (f > 1 && dist * f > 400) f = Math.max(1, 400 / Math.max(1e-6, dist));
            const to = point.add(from.subtract(point).scale(f));
            const depth = Vector3.Dot(point.subtract(to), dir);
            if (depth > 1e-6) {
                cam.target.copyFrom(to.add(dir.scale(depth)));
                cam.radius = depth;
            } else {
                cam.target.addInPlace(to.subtract(from));
            }
        },
        { passive: false }
    );

    // double-click: what is under the mouse (or the nearest joint) becomes the centre the camera turns around
    canvas.addEventListener("dblclick", (e) => {
        const r = cast.rig;
        if (!r) return;
        letGo();
        const surface = scene.surfaceAt(e.offsetX, e.offsetY);
        if (surface) {
            centreOn(surface);
            return;
        }
        let best: Vector3 | null = null;
        let bestD = 60 * 60;
        for (const b of r.bones) {
            const p = r.worldPosition(b);
            const s = screenOf(p);
            const d = (s.x - e.offsetX) ** 2 + (s.y - e.offsetY) ** 2;
            if (d < bestD) {
                bestD = d;
                best = p;
            }
        }
        if (best) centreOn(best);
        else toast("双击她身上就能以那里为中心转镜头");
    });
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());

    // a click (not a drag of the camera) on someone's body: she becomes the one being edited
    let press: { x: number; y: number; at: number } | null = null;
    // dragging the view while the dance's camera is followed: the view is handed back to the mouse, from where it is
    let dragFrom: { x: number; y: number } | null = null;
    canvas.addEventListener("pointerdown", (e) => {
        press = e.button === 0 ? { x: e.offsetX, y: e.offsetY, at: performance.now() } : null;
        dragFrom = { x: e.offsetX, y: e.offsetY };
    });
    canvas.addEventListener("pointermove", (e) => {
        if (!dragFrom || !e.buttons) return;
        if (media.following && Math.hypot(e.offsetX - dragFrom.x, e.offsetY - dragFrom.y) > 3) {
            letGo();
            dragFrom = null;
        }
    });
    window.addEventListener("pointerup", () => (dragFrom = null));
    canvas.addEventListener("pointerup", (e) => {
        const p = press;
        press = null;
        if (!p || e.button !== 0) return;
        if (Math.hypot(e.offsetX - p.x, e.offsetY - p.y) > 4 || performance.now() - p.at > 500) return;
        const hit = scene.pickAt(e.offsetX, e.offsetY);
        // a prop nearer than anyone's body: it gets the handles (a click elsewhere puts them away)
        const prop = setPieces.pickAt(e.offsetX, e.offsetY);
        const near = hit ? Vector3.Distance(hit.point, scene.view.globalPosition) : Infinity;
        if (prop && prop.distance < near) {
            setPieces.select(prop.piece);
            return;
        }
        if (setPieces.selected) setPieces.select(null);
        if (cast.visible().length < 2) return;
        const who = hit ? cast.actors.find((a) => a.rig?.loaded === hit.model) : null;
        if (who && who !== cast.selected) cast.select(who);
    });

    // looking at the camera / the mouse
    let mouse: { x: number; y: number } | null = null;
    view.addEventListener("pointermove", (e) => {
        const rect = canvas.getBoundingClientRect();
        mouse = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    });
    // looking at the camera, the mouse or the nearest other person: each her own
    scene.scene.onBeforeRenderObservable.add(() => {
        for (const a of cast.actors) {
            const r = a.rig;
            if (!r) continue;
            const gaze = a.member.gaze;
            r.gaze = gaze;
            if (gaze === "camera") r.gazeTarget = scene.view.globalPosition.clone();
            else if (gaze === "mouse" && mouse) {
                const head = r.bone(r.handles.head);
                if (!head) continue;
                const ray = scene.scene.createPickingRay(mouse.x, mouse.y, Matrix.Identity(), scene.view);
                const dir = scene.view.getDirection(Vector3.Forward());
                const p = onViewPlane(ray.origin, ray.direction, r.worldPosition(head), dir);
                if (p) r.gazeTarget = p.add(dir.scale(-r.height * 0.6));
            } else if (gaze === "other") {
                const o = cast.nearestOther(a)?.rig;
                const b = o ? (o.bone(o.handles.eyes) ?? o.bone(o.handles.head)) : null;
                r.gazeTarget = o && b ? o.worldPosition(b) : null;
            }
        }
    });
    scene.scene.onAfterRenderObservable.add(() => scene.updateFocus(media.following ? Math.max(1, Math.abs(media.mmdCamera.distance)) : cam.radius));

    // ---------- toolbar ----------

    shotScale.value = String(settings.screenshotScale);
    shotScale.addEventListener("change", () => {
        settings.screenshotScale = Number(shotScale.value) as 1 | 2 | 4;
        save();
    });
    $("shot").addEventListener("click", () => void screenshot());
    $("toggle-lib").addEventListener("click", () => showLibrary(!settings.showLibrary));
    $("toggle-time").addEventListener("click", () => showTimeline(!settings.showTimeline));
    app.classList.toggle("no-lib", !settings.showLibrary);
    app.classList.toggle("no-time", !settings.showTimeline);

    window.addEventListener("keydown", (e) => {
        // ⌘Z / ⇧⌘Z normally arrive from the main process (before the app menu takes them); this catches the rest
        if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key.toLowerCase() === "z" || e.key.toLowerCase() === "y")) {
            const target = e.target as HTMLElement;
            if (target.tagName === "INPUT" && (target as HTMLInputElement).type === "text") return;
            e.preventDefault();
            undo(e.key.toLowerCase() === "y" || e.shiftKey ? "redo" : "undo");
            return;
        }
        const t = e.target as HTMLElement;
        if (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA") {
            if (!(t.tagName === "INPUT" && ["range", "checkbox", "radio"].includes((t as HTMLInputElement).type))) return;
        }
        if (e.code === "Space") {
            e.preventDefault();
            timeline?.toggle();
        } else if (e.key === "Escape") {
            if (setPieces.selected) setPieces.select(null);
            else gizmo?.select(null);
        } else if (e.key.toLowerCase() === "f" && !e.metaKey && !e.ctrlKey) {
            frameByUser(e.shiftKey ? "all" : "full");
        }
    });

    // ---------- start ----------

    applyLight();
    applyRender();
    panels.show(settings.tab);
    fillModels();
    syncUndo();
    requestAnimationFrame(() => scene.engine.resize());

    // everyone from last time whose model is still there; the first time, the model the pet wears
    const usable = (p: string | null | undefined): p is string => !!p && models.some((m) => m.path === p && !m.missing);
    const wasSelected = settings.cast[settings.selected] ?? null;
    let members = settings.cast.filter((m) => usable(m.path));
    const lost = settings.cast.length - members.length;
    if (!members.length) {
        const first = usable(state.petModel) ? state.petModel : models.find((m) => !m.missing)?.path;
        if (first) members = [newCastMember(first)];
    }
    if (members.length) {
        await cast.start(members, wasSelected ? Math.max(0, members.indexOf(wasSelected)) : 0);
        if (lost) toast(`上次台上有 ${lost} 个人的模型文件找不到了，先没放上来`, 4200);
    } else busy.textContent = "还没有模型：点上面的「添加模型…」选一个 PMX（桌宠的衣柜里也会有）";
    // the stages and props from last time (after the people: a prop goes back into her hand)
    await setPieces.start(settings.sets);

    // hooks for the automatic tests (they drive the window with real mouse events and read the results here)
    (window as unknown as { __workshop: unknown }).__workshop = {
        scene,
        cast,
        get rig() {
            return cast.rig;
        },
        editor,
        gizmo,
        panels,
        timeline,
        library,
        combos,
        media,
        tweaks,
        sets: setPieces,
        settings,
        openModel,
        frame,
        screenOf: (p: { x: number; y: number; z: number }) => screenOf(new Vector3(p.x, p.y, p.z)),
        boneScreen: (name: string) => {
            const r = cast.rig;
            const b = r?.bone(name);
            return r && b ? screenOf(r.worldPosition(b)) : null;
        },
        get missing() {
            return cast.selected?.missing ?? null;
        },
        ready: true
    };
}

void start().catch((e) => {
    console.error("[工坊] 启动失败", e);
    busy.hidden = false;
    busy.textContent = `工坊启动失败：${e instanceof Error ? e.message : String(e)}`;
});
