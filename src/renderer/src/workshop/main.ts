// The workshop window: a model from the wardrobe (or any PMX) on a stage of its own, to try lights, render looks,
// expressions, poses and motions. Nothing here changes the pet: settings live in userData/workshop.json and files in
// ~/Documents/弗洛洛工坊/.
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";

import type { CompanionApi } from "../../../preload/index";
import type { Side } from "../../../shared/bones";
import { clonePose, emptyPose, type PoseData } from "../../../shared/pose";
import { retargetPose } from "../../../shared/poseMap";
import type { TimelineData } from "../../../shared/timeline";
import type { WorkshopState } from "../../../shared/workshop";
import { displayName, groupWardrobe, PHROLOVA } from "../../../shared/wardrobe";
import { armRotations } from "../armPose";
import { PoseEditor } from "./editor";
import { PoseGizmo } from "./gizmo";
import { Library, nameList } from "./library";
import { Panels } from "./panels";
import { onViewPlane } from "./poseMath";
import { Rig, toQuat } from "./rig";
import { WorkshopScene } from "./scene";
import { TimelineUi } from "./timelineUi";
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

type FrameKind = "full" | "half" | "face" | "hand";

async function start(): Promise<void> {
    const state: WorkshopState = await api.getState();
    const settings = state.settings;
    let models = state.models;
    let petArmPose = state.petArmPose;
    let rig: Rig | null = null;
    let loading = false;
    let missing: { bones: string[]; morphs: string[] } | null = null;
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

    const editor = new PoseEditor(() => false);
    editor.symmetry = settings.symmetry;

    const applyLight = (): void => {
        scene.applyLight(settings.light);
        view.classList.toggle("checker", settings.light.background === "transparent");
    };
    const applyRender = (): void => scene.applyRender(settings.render);

    const timeline = new TimelineUi({
        scene,
        rig: () => rig,
        editor,
        timeline: () => settings.timeline,
        setTimeline: (t: TimelineData) => {
            settings.timeline = t;
            save();
        }
    });

    let panels: Panels;
    const gizmo = new PoseGizmo({
        scene,
        rig: () => rig,
        editor,
        localAxes: () => settings.localAxes,
        allBones: () => settings.allBones,
        showBones: () => settings.render.bones,
        onSelect: (sel) => panels?.selected(sel)
    });

    const setPartsHidden = (hidden: string[]): void => {
        if (!rig) return;
        settings.hiddenParts[rig.loaded.path] = hidden;
        save();
        applyParts();
    };
    const applyParts = (): void => {
        if (!rig) return;
        const hidden = new Set(settings.hiddenParts[rig.loaded.path] ?? []);
        for (const [key, meshes] of rig.loaded.partMeshes) for (const m of meshes) m.isVisible = !hidden.has(key);
    };

    panels = new Panels({
        settings,
        save,
        scene,
        rig: () => rig,
        editor,
        gizmo,
        applyLight,
        applyRender,
        lookChanged: () => {
            applyLight();
            applyRender();
            panels.rebuild();
        },
        petArmPose: () => (rig ? (petArmPose[rig.loaded.path] ?? null) : null),
        armPoseToPose: (arm) => {
            if (!rig) return {};
            const out: Record<string, [number, number, number, number]> = {};
            for (const r of armRotations({ model: rig.loaded.model }, arm)) out[r.name] = toQuat(r.rotation);
            return out;
        },
        missing: () => missing,
        setPartsHidden,
        setSwitches: (on) => {
            if (!rig) return;
            settings.switchesOn[rig.loaded.path] = on;
            rig.switchesOn = new Set(on);
            save();
        }
    });

    const showTimeline = (on = true): void => {
        settings.showTimeline = on;
        app.classList.toggle("no-time", !on);
        save();
        requestAnimationFrame(() => {
            scene.engine.resize();
            timeline.render();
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

    const library = new Library({
        api,
        scene,
        rig: () => rig,
        editor,
        timeline,
        settings,
        save,
        setTimeline: (t) => {
            settings.timeline = t;
            save();
            timeline.render();
        },
        lookChanged: () => {
            applyLight();
            applyRender();
            panels.rebuild();
        },
        showTimeline: () => showTimeline(true),
        screenshot
    });

    // ---------- the pose follows the editor ----------

    const syncUndo = (): void => {
        undoBtn.disabled = !editor.canUndo;
        redoBtn.disabled = !editor.canRedo;
    };
    editor.onChange(() => {
        if (rig) rig.pose = editor.pose;
        settings.pose = editor.pose;
        save();
        syncUndo();
    });

    // ---------- models ----------

    const fillModels = (): void => {
        const option = ({ item: m, label }: { item: (typeof models)[number]; label: string }): HTMLOptionElement => {
            const o = document.createElement("option");
            o.value = m.path;
            o.textContent = label + (m.missing ? "（文件找不到）" : m.inWardrobe ? "" : "（只在工坊）");
            o.disabled = m.missing;
            return o;
        };
        const group = (label: string, list: { item: (typeof models)[number]; label: string }[]): HTMLOptGroupElement => {
            const g = document.createElement("optgroup");
            g.label = label;
            g.append(...list.map(option));
            return g;
        };
        // same grouping as the wardrobe menu: Phrolova first, then each Snowbreak character, then the rest
        const groups = groupWardrobe(models);
        const opts: HTMLElement[] = [];
        if (groups.phrolova.length) opts.push(group(PHROLOVA, groups.phrolova));
        for (const g of groups.snowbreak) opts.push(group(g.character, g.items));
        if (groups.others.length) opts.push(group("其他", groups.others));
        modelSelect.replaceChildren(...opts);
        if (!models.some((m) => m.path === settings.modelPath)) {
            const o = document.createElement("option");
            o.value = "";
            o.textContent = "选一个模型…";
            modelSelect.prepend(o);
        }
        modelSelect.value = rig?.loaded.path ?? settings.modelPath ?? "";
    };
    api.onModels((m) => {
        models = m;
        fillModels();
    });

    /** The pose and the keyframes put onto the model just opened; what it lacks is listed */
    const carry = (pose: PoseData, t: TimelineData, r: Rig): { pose: PoseData; timeline: TimelineData; bones: string[]; morphs: string[] } => {
        const bones = r.bones.map((b) => b.name);
        const morphs = r.morphNames.filter((n) => !r.switchNames.has(n));
        const missB = new Set<string>();
        const missM = new Set<string>();
        const fit = (p: PoseData): PoseData => {
            const out = retargetPose(p, bones, morphs);
            out.missingBones.forEach((n) => missB.add(n));
            out.missingMorphs.forEach((n) => missM.add(n));
            return out.pose;
        };
        const nextPose = fit(pose);
        const keys = t.keys.map((k) => ({ ...k, pose: fit(k.pose) }));
        return { pose: nextPose, timeline: { ...t, keys }, bones: [...missB], morphs: [...missM] };
    };

    const openModel = async (path: string): Promise<boolean> => {
        if (loading || !path) return false;
        loading = true;
        busy.hidden = false;
        busy.textContent = "正在加载模型…";
        const switching = !!rig;
        const before = rig ? clonePose(editor.pose) : settings.pose;
        timeline.reset();
        gizmo.reset();
        rig = null;
        try {
            const loaded = await scene.loadModel(path);
            const r = new Rig(loaded);
            r.autoBlink = settings.autoBlink;
            r.gaze = settings.gaze;
            r.switchesOn = new Set(settings.switchesOn[path] ?? []);
            rig = r;
            settings.modelPath = path;
            editor.setExists((n) => r.byName.has(n) || r.morphNames.includes(n));
            applyParts();

            let pose: PoseData;
            if (before) {
                const c = carry(before, settings.timeline, r);
                pose = c.pose;
                settings.timeline = c.timeline;
                missing = { bones: c.bones, morphs: c.morphs };
                if (switching && (c.bones.length || c.morphs.length)) {
                    const parts: string[] = [];
                    if (c.bones.length) parts.push(`骨骼 ${nameList(c.bones, 4)}`);
                    if (c.morphs.length) parts.push(`表情 ${nameList(c.morphs, 4)}`);
                    toast(`姿势和表情已经套到「${displayName(path)}」上；这个模型没有：${parts.join("；")}（「模型」页有完整列表）`, 5200);
                }
            } else {
                // first time: start from the pet's arms (her arms hang down instead of the T / A pose)
                missing = null;
                pose = emptyPose();
                const arm = petArmPose[path];
                if (arm) for (const x of armRotations({ model: loaded.model }, arm)) pose.bones[x.name] = { r: toQuat(x.rotation) };
            }
            editor.load(pose);
            r.pose = editor.pose;
            settings.pose = editor.pose;
            save();
            syncUndo();
            fillModels();
            panels.rebuild();
            timeline.render();
            // once the bones have been worked out (a frame or two): frame her the first time, and start the physics
            // from the posed body, not from the T pose (else the hair flies on the first frame)
            let frames = 0;
            const settle = scene.scene.onAfterRenderObservable.add(() => {
                if (++frames < 3 || rig !== r) return;
                scene.scene.onAfterRenderObservable.remove(settle);
                if (!framedOnce) {
                    cam.alpha = -Math.PI / 2;
                    cam.beta = Math.PI / 2.1;
                    frame("full", false);
                    framedOnce = true;
                }
                if (scene.physicsOn) scene.resetPhysics();
            });
            busy.hidden = true;
            return true;
        } catch (e) {
            console.error("[工坊] 模型加载失败", e);
            busy.hidden = false;
            busy.textContent = `模型打不开：${e instanceof Error ? e.message : String(e)}`;
            panels.rebuild();
            return false;
        } finally {
            loading = false;
        }
    };

    modelSelect.addEventListener("change", () => void openModel(modelSelect.value));
    $("open-other").addEventListener("click", async () => {
        const r = await api.pickModel();
        if (!r) return;
        models = r.models;
        petArmPose = (await api.getState()).petArmPose;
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
        if (timeline.playing) timeline.pause();
        if (what === "undo") editor.undo();
        else editor.redo();
    };
    undoBtn.addEventListener("click", () => undo("undo"));
    redoBtn.addEventListener("click", () => undo("redo"));
    api.onUndo(undo);

    // ---------- camera ----------

    /** Where a point is on screen, in CSS pixels of the view */
    const screenOf = (p: Vector3): { x: number; y: number } => {
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        const s = Vector3.Project(p, Matrix.Identity(), scene.scene.getTransformMatrix(), cam.viewport.toGlobal(w, h));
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

    const frame = (kind: FrameKind, animate = true): void => {
        const r = rig;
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
            const sel = gizmo.selected;
            const side: Side = sel && (sel.kind === "hand" || sel.kind === "foot") ? sel.side : sel?.kind === "bone" && sel.name.startsWith("左") ? "左" : "右";
            const h = r.handles.hands[side];
            const wrist = pos(h?.wrist);
            const tip = pos(h?.tip);
            if (!wrist) return;
            center = tip ? Vector3.Center(wrist, tip) : wrist;
            size = 0.16 * H;
        }
        const aspect = Math.max(0.2, canvas.clientWidth / Math.max(1, canvas.clientHeight));
        const radius = (size / 2 / Math.tan(cam.fov / 2)) * Math.max(1, 0.75 / aspect);
        moveCamera(center, Math.max(1e-3, radius), animate);
    };
    for (const b of Array.from(document.querySelectorAll<HTMLButtonElement>("#toolbar [data-frame]"))) {
        b.addEventListener("click", () => frame(b.dataset["frame"] as FrameKind));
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
        const r = rig;
        if (!r) return;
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

    // looking at the camera / the mouse
    let mouse: { x: number; y: number } | null = null;
    view.addEventListener("pointermove", (e) => {
        const rect = canvas.getBoundingClientRect();
        mouse = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    });
    scene.scene.onBeforeRenderObservable.add(() => {
        const r = rig;
        if (!r) return;
        r.gaze = settings.gaze;
        if (settings.gaze === "camera") r.gazeTarget = cam.position.clone();
        else if (settings.gaze === "mouse" && mouse) {
            const head = r.bone(r.handles.head);
            if (!head) return;
            const ray = scene.scene.createPickingRay(mouse.x, mouse.y, Matrix.Identity(), cam);
            const dir = viewDir();
            const p = onViewPlane(ray.origin, ray.direction, r.worldPosition(head), dir);
            if (p) r.gazeTarget = p.add(dir.scale(-r.height * 0.6));
        }
    });
    scene.scene.onAfterRenderObservable.add(() => scene.updateFocus());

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
            timeline.toggle();
        } else if (e.key === "Escape") {
            gizmo.select(null);
        } else if (e.key === "f" && !e.metaKey && !e.ctrlKey) {
            frame("full");
        }
    });

    // ---------- start ----------

    applyLight();
    applyRender();
    panels.show(settings.tab);
    fillModels();
    syncUndo();
    requestAnimationFrame(() => scene.engine.resize());

    const usable = (p: string | null | undefined): p is string => !!p && models.some((m) => m.path === p && !m.missing);
    const first = usable(settings.modelPath) ? settings.modelPath : usable(state.petModel) ? state.petModel : models.find((m) => !m.missing)?.path;
    if (first) await openModel(first);
    else busy.textContent = "还没有模型：点上面的「打开其他 PMX…」选一个，或者先在桌宠的衣柜里加一个";

    // hooks for the automatic tests (they drive the window with real mouse events and read the results here)
    (window as unknown as { __workshop: unknown }).__workshop = {
        scene,
        get rig() {
            return rig;
        },
        editor,
        gizmo,
        panels,
        timeline,
        library,
        settings,
        openModel,
        frame,
        screenOf: (p: { x: number; y: number; z: number }) => screenOf(new Vector3(p.x, p.y, p.z)),
        boneScreen: (name: string) => {
            const b = rig?.bone(name);
            return b ? screenOf(rig!.worldPosition(b)) : null;
        },
        get missing() {
            return missing;
        },
        ready: true
    };
}

void start().catch((e) => {
    console.error("[工坊] 启动失败", e);
    busy.hidden = false;
    busy.textContent = `工坊启动失败：${e instanceof Error ? e.message : String(e)}`;
});
