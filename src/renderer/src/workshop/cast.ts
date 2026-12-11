// The people on the workshop's stage: up to four models, each with her own pose, keyframes or opened motion, spot on
// the floor and gaze. One of them is selected: the panels, the posing overlay, the library and the timeline's buttons
// work on her (with her own undo history). Also draws what belongs to each one: a chip in the bar above the view (pick,
// hide, take off the stage, ＋ to add someone), a ring at her feet on the 姿势 tab (drag it to move her, its arrow to
// turn her) and, with more than one, her name over her head.
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";
import type { MmdRuntimeAnimationHandle } from "babylon-mmd/esm/Runtime/mmdRuntimeAnimationHandle";

import { facing, lineUp, type LineUp, MAX_CAST, nextSpot, type Placement, wrapYaw, yawToward } from "../../../shared/cast";
import type { ChestMode, ChestStrength } from "../../../shared/chest";
import type { ArmPose } from "../../../shared/config";
import { cleanPartChoice } from "../../../shared/parts";
import { clonePose, emptyPose, type PoseData } from "../../../shared/pose";
import { retargetPose } from "../../../shared/poseMap";
import type { TimelineData } from "../../../shared/timeline";
import { displayName, groupByGame, groupTitle } from "../../../shared/wardrobe";
import { type CastMember, newCastMember, type SavedTweak, type WorkshopSettings, type WorkshopState } from "../../../shared/workshop";
import { armRotations } from "../armPose";
import type { EditorState, PoseEditor } from "./editor";
import { nameList } from "./library";
import { Rig, toQuat } from "./rig";
import type { WorkshopScene } from "./scene";
import { newTweak, type TweakState } from "./tweak";
import { el, toast } from "./ui";

const SVG = "http://www.w3.org/2000/svg";
export const CAST_COLORS = ["#5b8cff", "#ff6b9a", "#3ccf8e", "#f0a45a"];

/** A motion opened from a file (not made here): plays only */
export interface FileMotion {
    name: string;
    animation: MmdAnimation;
    /** Face / lip-sync files played on top of it */
    faces?: string[];
    /** The files, for a combo to point at (the main process's refs; null: not known) */
    ref?: string | null;
    faceRefs?: string[];
    /** What 「存进这个动作」 kept for it (comes back when it is opened) */
    tweak?: SavedTweak | null;
}

/** What tells one opened motion from another (the file's ref, else its name) */
export const motionKey = (m: { ref?: string | null; name: string }): string => m.ref || m.name;

export interface Actor {
    readonly id: number;
    /** What is kept between sessions (the same object as in settings.cast) */
    member: CastMember;
    /** Null while her model loads */
    rig: Rig | null;
    color: string;
    /** A motion from a file playing on her (instead of her own keyframes) */
    fileMotion: FileMotion | null;
    /** What the runtime plays on her right now */
    handle: MmdRuntimeAnimationHandle | null;
    /** Length of what is attached, in frames, and whether it loops */
    duration: number;
    loop: boolean;
    /** Her undo history while someone else is being edited */
    history: EditorState | null;
    /** What her last model change could not carry over */
    missing: { bones: string[]; morphs: string[] } | null;
    /** 边播边调: what was changed on top of her file motion */
    tweak: TweakState;
}

type ModelList = WorkshopState["models"];

export interface CastDeps {
    scene: WorkshopScene;
    editor: PoseEditor;
    settings: WorkshopSettings;
    save: () => void;
    models: () => ModelList;
    /** The pet's arm pose for a model (a new person starts with her arms down, as on the desktop) */
    petArmPose: (path: string) => ArmPose | null;
    /** What moves a model's chest (shared with the pet) */
    petChest: (path: string) => { mode: ChestMode; strength: ChestStrength };
    /** 「添加模型…」: a model from anywhere, into the wardrobe (null: cancelled) */
    pickModel: () => Promise<string | null>;
    /** Before her model goes: stop whatever plays on her */
    forget: (a: Actor) => void;
    /** Who is selected, who is on the stage or someone's model changed: the rest of the window follows */
    changed: () => void;
    /** Someone was moved or turned (the 站位 numbers follow) */
    placed: (a: Actor) => void;
    /** The 姿势 tab is showing (the rings at their feet show only there) */
    posing: () => boolean;
    busy: (text: string | null) => void;
    /** A model finished loading and has settled (framing the camera the first time, or everyone when one joins) */
    settled: (a: Actor, added: boolean) => void;
    /** Chips after the people's (the stages and props of 场景道具 on the stage, and their 「＋」) */
    extraChips?: () => HTMLElement[];
}

type Drag = { kind: "move"; a: Actor; dx: number; dz: number; lastReset: number } | { kind: "turn"; a: Actor; lastReset: number };

export class Cast {
    readonly actors: Actor[] = [];
    private sel: Actor | null = null;
    private nextId = 1;
    private queue: Promise<unknown> = Promise.resolve();
    private bar = document.getElementById("cast-bar")!;
    private names = document.getElementById("cast-names")!;
    private layer: SVGGElement;
    private built = "";
    private rings = new Map<number, { ring: SVGPolylineElement; hit: SVGPolylineElement; arrow: SVGPolygonElement; arrowHit: SVGPolygonElement }>();
    private labels = new Map<number, HTMLElement>();
    private drag: Drag | null = null;
    private menu: HTMLElement | null = null;
    private armed: { id: number; until: number } | null = null;

    constructor(private deps: CastDeps) {
        const svg = document.getElementById("overlay")!;
        this.layer = document.createElementNS(SVG, "g") as SVGGElement;
        this.layer.setAttribute("class", "cast-layer");
        svg.insertBefore(this.layer, svg.firstChild);
        deps.scene.scene.onAfterRenderObservable.add(() => this.update());
        window.addEventListener("pointermove", (e) => this.onMove(e));
        window.addEventListener("pointerup", () => this.onUp());
        window.addEventListener("pointercancel", () => this.onUp());
        window.addEventListener("pointerdown", (e) => {
            if (this.menu && !this.menu.contains(e.target as Node)) this.closeMenu();
        });
        this.renderBar();
    }

    get selected(): Actor | null {
        return this.sel;
    }

    /** The selected person's rig (what the panels and the posing overlay work on) */
    get rig(): Rig | null {
        return this.sel?.rig ?? null;
    }

    /** People who are drawn and loaded */
    visible(): Actor[] {
        return this.actors.filter((a) => a.rig && !a.member.hidden);
    }

    nameOf(a: Actor): string {
        const base = this.deps.models().find((m) => m.path === a.member.path)?.name ?? a.rig?.loaded.info.name ?? a.member.path.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, "");
        const same = this.actors.filter((b) => b.member.path === a.member.path);
        return same.length > 1 ? `${base}（${same.indexOf(a) + 1}）` : base;
    }

    // ---------- who is on the stage ----------

    /** Opening the window: everyone from last time, in order (one at a time) */
    async start(members: CastMember[], selected: number): Promise<void> {
        const list = members.slice(0, MAX_CAST);
        this.deps.settings.cast = list;
        // one at a time, so each gets a colour of her own
        const actors: Actor[] = [];
        for (const m of list) {
            const a = this.makeActor(m);
            this.actors.push(a);
            actors.push(a);
        }
        this.sel = actors[Math.max(0, Math.min(actors.length - 1, selected))] ?? null;
        this.deps.settings.selected = this.sel ? actors.indexOf(this.sel) : 0;
        this.renderBar();
        for (const [i, a] of actors.entries()) {
            if (!this.actors.includes(a)) continue;
            const ok = await this.enqueue(() => this.load(a, a.member.path, false, list.length > 1 ? `正在加载模型（${i + 1}/${list.length}）…` : "正在加载模型…"));
            if (!ok) this.dropBroken(a);
        }
        this.renderBar();
        this.deps.changed();
    }

    /**
     * A whole new stage (a combo): everyone now on it goes (their models unloaded), the people given come on, one at a
     * time. Resolves once all of them are loaded (someone whose model will not open is left out).
     */
    async replaceAll(members: CastMember[], selected: number): Promise<void> {
        await this.enqueue(async () => undefined);
        this.closeMenu();
        this.armed = null;
        for (const a of this.actors) {
            this.deps.forget(a);
            if (a.rig) this.deps.scene.removeModel(a.rig.loaded);
            a.rig = null;
        }
        this.actors.length = 0;
        this.sel = null;
        await this.start(members, selected);
    }

    private makeActor(member: CastMember): Actor {
        const used = new Set(this.actors.map((a) => a.color));
        const color = CAST_COLORS.find((c) => !used.has(c)) ?? CAST_COLORS[this.actors.length % CAST_COLORS.length]!;
        return { id: this.nextId++, member, rig: null, color, fileMotion: null, handle: null, duration: 0, loop: true, history: null, missing: null, tweak: newTweak() };
    }

    private enqueue<T>(job: () => Promise<T>): Promise<T> {
        const run = this.queue.then(job, job);
        this.queue = run.catch(() => undefined);
        return run;
    }

    private dropBroken(a: Actor): void {
        const i = this.actors.indexOf(a);
        if (i < 0 || this.actors.length <= 1) return;
        this.actors.splice(i, 1);
        this.syncSettings();
        if (this.sel === a) this.select(this.actors[Math.min(i, this.actors.length - 1)]!, true);
        this.renderBar();
    }

    /** ＋加角色: someone more, beside the others; she becomes the one being edited */
    async add(path: string): Promise<Actor | null> {
        if (this.actors.length >= MAX_CAST) {
            toast(`台上最多 ${MAX_CAST} 个人`);
            return null;
        }
        const height = Math.max(18, ...this.actors.map((a) => a.rig?.height ?? 18));
        const member = newCastMember(path, nextSpot(this.actors.map((a) => a.member.place), height));
        const a = this.makeActor(member);
        this.actors.push(a);
        this.syncSettings();
        this.select(a, true);
        this.renderBar();
        const ok = await this.enqueue(() => this.load(a, path, false, "正在加载模型…", true));
        if (!ok) {
            this.remove(a, true);
            return null;
        }
        this.renderBar();
        this.deps.changed();
        return a;
    }

    /** A different model for her (the toolbar's model list): her pose, keyframes and spot carry over */
    async setModel(a: Actor, path: string): Promise<boolean> {
        if (!path) return false;
        return this.enqueue(async () => {
            if (!this.actors.includes(a)) return false;
            const before = a === this.sel ? clonePose(this.deps.editor.pose) : a.member.pose;
            if (before) a.member.pose = before;
            this.deps.forget(a);
            if (a.rig) {
                this.deps.scene.removeModel(a.rig.loaded);
                a.rig = null;
            }
            const oldPath = a.member.path;
            a.member.path = path;
            this.deps.changed();
            const ok = await this.load(a, path, true, "正在加载模型…");
            if (!ok) {
                // back to the one she had (it loaded before)
                a.member.path = oldPath;
                await this.load(a, oldPath, false, "正在加载模型…");
            }
            this.syncSettings();
            this.renderBar();
            this.deps.changed();
            return ok;
        });
    }

    /** Off the stage (her pose and keyframes go with her: save them first if they matter) */
    remove(a: Actor, quiet = false): void {
        const i = this.actors.indexOf(a);
        if (i < 0) return;
        if (this.actors.length <= 1 && !quiet) return;
        this.deps.forget(a);
        if (a.rig) this.deps.scene.removeModel(a.rig.loaded);
        a.rig = null;
        this.actors.splice(i, 1);
        this.syncSettings();
        if (this.sel === a) {
            this.sel = null;
            const next = this.actors[Math.min(i, this.actors.length - 1)];
            if (next) this.select(next, true);
        }
        this.renderBar();
        this.deps.changed();
    }

    /** Work on someone else: her pose, undo history, keyframes and panels */
    select(a: Actor, force = false): void {
        if (!this.actors.includes(a) || (a === this.sel && !force)) return;
        const prev = this.sel;
        const ed = this.deps.editor;
        if (prev && prev !== a && this.actors.includes(prev)) prev.history = ed.snapshot();
        this.sel = a;
        this.deps.settings.selected = this.actors.indexOf(a);
        const r = a.rig;
        if (r) ed.setExists((n) => r.byName.has(n) || r.morphNames.includes(n));
        const h = a.history;
        ed.restore({ pose: a.member.pose ?? emptyPose(), undo: h?.undo ?? [], redo: h?.redo ?? [] });
        a.history = null;
        this.deps.save();
        this.renderBar();
        this.deps.changed();
    }

    setHidden(a: Actor, hidden: boolean): void {
        a.member.hidden = hidden;
        a.rig?.loaded.mesh.setEnabled(!hidden);
        if (!hidden && a.rig) this.deps.scene.resetPhysics(a.rig.loaded);
        this.deps.save();
        this.renderBar();
        this.built = "";
        this.deps.changed();
    }

    private syncSettings(): void {
        this.deps.settings.cast = this.actors.map((a) => a.member);
        this.deps.settings.selected = Math.max(0, this.sel ? this.actors.indexOf(this.sel) : 0);
        this.deps.save();
    }

    // ---------- loading a model onto someone ----------

    /** The pose and keyframes put onto the model just opened; what it lacks is listed */
    private carry(pose: PoseData, t: TimelineData, r: Rig): { pose: PoseData; timeline: TimelineData; bones: string[]; morphs: string[] } {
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
    }

    private async load(a: Actor, path: string, switching: boolean, busyText: string, added = false): Promise<boolean> {
        const s = this.deps.settings;
        this.deps.busy(busyText);
        try {
            const loaded = await this.deps.scene.addModel(path, this.deps.petChest(path));
            if (!this.actors.includes(a)) {
                this.deps.scene.removeModel(loaded);
                return false;
            }
            const r = new Rig(loaded);
            r.autoBlink = s.autoBlink;
            r.gaze = a.member.gaze;
            const choice = cleanPartChoice(loaded.parts, { switchesOn: s.switchesOn[path], hidden: s.hiddenParts[path], outfit: s.outfits?.[path] });
            r.switchesOn = new Set(choice.switchesOn);
            this.deps.scene.place(loaded, a.member.place);
            if (a.member.hidden) loaded.mesh.setEnabled(false);
            r.setHiddenParts(choice.hidden);

            let pose: PoseData;
            if (a.member.pose) {
                const c = this.carry(a.member.pose, a.member.timeline, r);
                pose = c.pose;
                a.member.timeline = c.timeline;
                a.missing = { bones: c.bones, morphs: c.morphs };
                if (switching && (c.bones.length || c.morphs.length)) {
                    const parts: string[] = [];
                    if (c.bones.length) parts.push(`骨骼 ${nameList(c.bones, 4)}`);
                    if (c.morphs.length) parts.push(`表情 ${nameList(c.morphs, 4)}`);
                    toast(`姿势和表情已经套到「${displayName(path)}」上；这个模型没有：${parts.join("；")}（「模型」页有完整列表）`, 5200);
                }
            } else {
                // first time: start from the pet's arms (her arms hang down instead of the T / A pose)
                a.missing = null;
                pose = emptyPose();
                const arm = this.deps.petArmPose(path);
                if (arm) for (const x of armRotations({ model: loaded.model }, arm)) pose.bones[x.name] = { r: toQuat(x.rotation) };
            }
            a.rig = r;
            a.member.pose = pose;
            r.pose = pose;
            if (a === this.sel) {
                // the one being edited: her pose goes to the editor (after a model change the old undo steps no
                // longer fit that model)
                const ed = this.deps.editor;
                ed.setExists((n) => r.byName.has(n) || r.morphNames.includes(n));
                ed.load(pose);
                r.pose = ed.pose;
                a.member.pose = ed.pose;
            } else a.history = null;
            this.deps.save();
            // once the bones have been worked out (a frame or two): start the physics from the posed body, not from
            // the T pose (else the hair flies on the first frame)
            let frames = 0;
            const scene = this.deps.scene;
            const settle = scene.scene.onAfterRenderObservable.add(() => {
                if (++frames < 3) return;
                scene.scene.onAfterRenderObservable.remove(settle);
                if (a.rig !== r) return;
                scene.resetPhysics(loaded);
                this.deps.settled(a, added);
            });
            this.deps.busy(null);
            return true;
        } catch (e) {
            console.error("[工坊] 模型加载失败", e);
            this.deps.busy(`模型打不开：${e instanceof Error ? e.message : String(e)}`);
            if (this.actors.length > 1) window.setTimeout(() => this.deps.busy(null), 4000);
            return false;
        }
    }

    // ---------- where they stand ----------

    setPlace(a: Actor, p: Partial<Placement>, final = true): void {
        const next: Placement = { ...a.member.place, ...p };
        next.yaw = wrapYaw(next.yaw);
        a.member.place = next;
        if (a.rig) {
            this.deps.scene.place(a.rig.loaded, next);
            if (final) this.deps.scene.resetPhysics(a.rig.loaded);
        }
        this.deps.save();
        this.deps.placed(a);
    }

    /** 并排站 / 面对面 / 围一圈 / 按动作里的位置站 */
    lineUp(kind: LineUp, quiet = false): void {
        const people = this.actors;
        const height = Math.max(18, ...people.map((a) => a.rig?.height ?? 18));
        const spots = lineUp(kind, people.length, height);
        people.forEach((a, i) => this.setPlace(a, spots[i]!));
        if (kind === "motion" && !quiet) toast("大家都站回台子中间，由各自的动作决定站在哪（双人舞的动作文件会把每个人带到自己的位置）", 5200);
    }

    /** The nearest other person who is drawn (for 看对方) */
    nearestOther(a: Actor): Actor | null {
        let best: Actor | null = null;
        let bestD = Number.POSITIVE_INFINITY;
        for (const b of this.visible()) {
            if (b === a) continue;
            const d = Math.hypot(b.member.place.x - a.member.place.x, b.member.place.z - a.member.place.z);
            if (d < bestD) {
                bestD = d;
                best = b;
            }
        }
        return best;
    }

    /** The pose someone shows right now (a playing motion's frame, or the pose she is in) */
    poseOf(a: Actor): PoseData {
        if (a.rig && a.rig.playing) return a.rig.readPose();
        if (a === this.sel) return clonePose(this.deps.editor.pose);
        return clonePose(a.member.pose ?? emptyPose());
    }

    // ---------- the bar above the view ----------

    renderBar(): void {
        const chips = this.actors.map((a) => {
            const chip = el("div", { cls: `cast-chip${a === this.sel ? " sel" : ""}${a.member.hidden ? " off" : ""}${a.rig ? "" : " loading"}`, data: { actor: String(a.id) }, title: a.member.path });
            chip.style.setProperty("--c", a.color);
            chip.append(el("span", { cls: "dot", style: `background:${a.color}` }), el("span", { cls: "name", textContent: this.nameOf(a) }));
            const eye = el("button", { cls: "mini eye", textContent: a.member.hidden ? "◌" : "👁", title: a.member.hidden ? "显示她" : "先藏起来（姿势和动作都留着）" });
            eye.addEventListener("click", (e) => {
                e.stopPropagation();
                this.setHidden(a, !a.member.hidden);
            });
            chip.append(eye);
            if (this.actors.length > 1) {
                const armed = this.armed?.id === a.id && performance.now() < this.armed.until;
                const x = el("button", { cls: `mini x${armed ? " warn" : ""}`, textContent: armed ? "移除？" : "×", title: "从台上拿掉" });
                x.addEventListener("click", (e) => {
                    e.stopPropagation();
                    if (this.armed?.id === a.id && performance.now() < this.armed.until) {
                        this.armed = null;
                        this.remove(a);
                        return;
                    }
                    this.armed = { id: a.id, until: performance.now() + 3000 };
                    toast(`再点一次就把「${this.nameOf(a)}」从台上拿掉；她现在的姿势和关键帧不会留下，要留就先存`, 4200);
                    this.renderBar();
                    window.setTimeout(() => this.renderBar(), 3100);
                });
                chip.append(x);
            }
            chip.addEventListener("click", () => this.select(a));
            return chip;
        });
        const full = this.actors.length >= MAX_CAST;
        const add = el("button", { cls: "cast-add", id: "cast-add", textContent: "＋ 加角色", disabled: full, title: full ? `台上最多 ${MAX_CAST} 个人` : "再放一个人上台（同一个模型也可以放两次）" });
        add.addEventListener("click", (e) => {
            e.stopPropagation();
            this.openMenu(add);
        });
        this.bar.replaceChildren(...chips, add, ...(this.deps.extraChips?.() ?? []));
        this.built = "";
    }

    private openMenu(anchor: HTMLElement): void {
        if (this.menu) {
            this.closeMenu();
            return;
        }
        const entry = (label: string, run: () => void, disabled = false): HTMLElement => {
            const b = el("button", { textContent: label, disabled });
            b.addEventListener("click", () => {
                this.closeMenu();
                run();
            });
            return b;
        };
        // grouped like the wardrobe menu: by game (鸣潮 first), then character (弗洛洛 first)
        const groups = groupByGame(this.deps.models());
        const items: HTMLElement[] = [];
        const section = (title: string, list: (typeof groups)[number]["characters"][number]["items"]): void => {
            if (!list.length) return;
            items.push(el("div", { cls: "ctx-head", textContent: title }));
            for (const { item: m, label } of list) {
                const b = entry(label + (m.missing ? "（文件找不到）" : ""), () => void this.add(m.path), m.missing);
                b.dataset["path"] = m.path;
                items.push(b);
            }
        };
        for (const g of groups) for (const c of g.characters) section(groupTitle(g.game, c.character), c.items);
        const menu = el(
            "div",
            { cls: "ctx-menu", id: "cast-menu" },
            ...items,
            entry("添加模型…", async () => {
                const path = await this.deps.pickModel();
                if (path) await this.add(path);
            })
        );
        const r = anchor.getBoundingClientRect();
        menu.style.left = `${Math.min(r.left, window.innerWidth - 200)}px`;
        menu.style.top = `${r.bottom + 4}px`;
        document.body.append(menu);
        this.menu = menu;
    }

    private closeMenu(): void {
        this.menu?.remove();
        this.menu = null;
    }

    // ---------- rings at their feet, names over their heads ----------

    private project(p: Vector3): { x: number; y: number; visible: boolean } {
        const scene = this.deps.scene;
        const c = scene.canvas;
        const s = Vector3.Project(p, Matrix.IdentityReadOnly, scene.view.getTransformationMatrix(), scene.view.viewport.toGlobal(c.clientWidth, c.clientHeight));
        return { x: s.x, y: s.y, visible: s.z > 0 && s.z < 1 };
    }

    private ground(e: PointerEvent): Vector3 | null {
        const scene = this.deps.scene;
        const rect = scene.canvas.getBoundingClientRect();
        const ray = scene.scene.createPickingRay(e.clientX - rect.left, e.clientY - rect.top, Matrix.Identity(), scene.view);
        if (Math.abs(ray.direction.y) < 1e-4) return null;
        const t = -ray.origin.y / ray.direction.y;
        if (t <= 0) return null;
        return ray.origin.add(ray.direction.scale(t));
    }

    private rebuild(): void {
        const show = this.deps.posing();
        const many = this.visible().length > 1;
        const key = [show, many, this.sel?.id ?? 0, ...this.actors.map((a) => `${a.id}:${!!a.rig}:${a.member.hidden}:${a.color}`)].join("|");
        if (key === this.built) return;
        this.built = key;
        this.layer.replaceChildren();
        this.rings.clear();
        this.names.replaceChildren();
        this.labels.clear();
        for (const a of this.actors) {
            if (!a.rig || a.member.hidden) continue;
            const sel = a === this.sel;
            if (show) {
                const g = document.createElementNS(SVG, "g");
                g.setAttribute("class", `cast-ring${sel ? " sel" : ""}`);
                g.setAttribute("data-actor", String(a.id));
                g.style.setProperty("--c", a.color);
                const mk = <T extends SVGElement>(tag: string, cls: string): T => {
                    const n = document.createElementNS(SVG, tag) as T;
                    n.setAttribute("class", cls);
                    g.append(n);
                    return n;
                };
                const ring = mk<SVGPolylineElement>("polyline", "ring-line");
                const arrow = mk<SVGPolygonElement>("polygon", "ring-arrow");
                const hit = mk<SVGPolylineElement>("polyline", "place-hit hit");
                const arrowHit = mk<SVGPolygonElement>("polygon", "arrow-hit hit");
                hit.addEventListener("pointerdown", (e) => this.startMove(e, a));
                arrowHit.addEventListener("pointerdown", (e) => this.startTurn(e, a));
                const tip = (text: string) => (n: SVGElement): void => {
                    const t = document.createElementNS(SVG, "title");
                    t.textContent = text;
                    n.append(t);
                };
                tip(`${this.nameOf(a)}：拖圈挪位置`)(hit);
                tip(`${this.nameOf(a)}：拖箭头转身（按住 Shift 每次 15°）`)(arrowHit);
                this.layer.append(g);
                this.rings.set(a.id, { ring, hit, arrow, arrowHit });
            }
            if (many) {
                const label = el("div", { cls: `cast-name${sel ? " sel" : ""}`, textContent: this.nameOf(a), data: { actor: String(a.id) } });
                label.style.setProperty("--c", a.color);
                label.addEventListener("click", () => this.select(a));
                this.names.append(label);
                this.labels.set(a.id, label);
            }
        }
    }

    /** After every frame: rings and names where everyone is now */
    update(): void {
        this.rebuild();
        for (const a of this.actors) {
            const r = a.rig;
            if (!r) continue;
            const p = a.member.place;
            const parts = this.rings.get(a.id);
            if (parts) {
                const R = 0.2 * r.height;
                // a dance takes her away from her spot: the ring goes with her (dragging it still moves her spot)
                const center = a.fileMotion ? r.bone(r.handles.center) : null;
                const now = center ? r.worldPosition(center) : null;
                const c = now ? new Vector3(now.x, 0.02, now.z) : new Vector3(p.x, 0.02, p.z);
                const pts: string[] = [];
                let anyVisible = false;
                for (let k = 0; k <= 48; k++) {
                    const t = (k / 48) * Math.PI * 2;
                    const q = this.project(c.add(new Vector3(Math.cos(t) * R, 0, Math.sin(t) * R)));
                    anyVisible ||= q.visible;
                    pts.push(`${q.x.toFixed(1)},${q.y.toFixed(1)}`);
                }
                const str = pts.join(" ");
                parts.ring.setAttribute("points", str);
                parts.hit.setAttribute("points", str);
                const f = facing(p.yaw);
                const dir = new Vector3(f.x, 0, f.z);
                const side = new Vector3(-f.z, 0, f.x);
                const at = (along: number, across: number): string => {
                    const q = this.project(c.add(dir.scale(along * r.height)).add(side.scale(across * r.height)));
                    return `${q.x.toFixed(1)},${q.y.toFixed(1)}`;
                };
                const arrow = [at(0.21, -0.025), at(0.31, -0.025), at(0.31, -0.06), at(0.4, 0), at(0.31, 0.06), at(0.31, 0.025), at(0.21, 0.025)].join(" ");
                parts.arrow.setAttribute("points", arrow);
                parts.arrowHit.setAttribute("points", [at(0.19, -0.08), at(0.43, -0.08), at(0.43, 0.08), at(0.19, 0.08)].join(" "));
                const g = parts.ring.parentElement as unknown as SVGGElement;
                g.style.display = anyVisible ? "" : "none";
            }
            const label = this.labels.get(a.id);
            if (label) {
                const head = r.bone(r.handles.head);
                const top = head ? r.worldPosition(head).add(new Vector3(0, 0.16 * r.height, 0)) : new Vector3(p.x, r.height * 1.15, p.z);
                const s = this.project(top);
                label.style.display = s.visible ? "" : "none";
                label.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px) translate(-50%, -100%)`;
            }
        }
    }

    private startMove(e: PointerEvent, a: Actor): void {
        e.preventDefault();
        e.stopPropagation();
        this.select(a);
        const hit = this.ground(e);
        const p = a.member.place;
        this.drag = { kind: "move", a, dx: hit ? p.x - hit.x : 0, dz: hit ? p.z - hit.z : 0, lastReset: 0 };
        (e.target as Element).setPointerCapture?.(e.pointerId);
    }

    private startTurn(e: PointerEvent, a: Actor): void {
        e.preventDefault();
        e.stopPropagation();
        this.select(a);
        this.drag = { kind: "turn", a, lastReset: 0 };
        (e.target as Element).setPointerCapture?.(e.pointerId);
    }

    get dragging(): boolean {
        return !!this.drag;
    }

    private onMove(e: PointerEvent): void {
        const d = this.drag;
        if (!d) return;
        const hit = this.ground(e);
        if (!hit) return;
        const now = performance.now();
        // the hair and skirt follow her: started again from where she is now and then (not every move: it costs)
        const reset = now - d.lastReset > 120;
        if (reset) d.lastReset = now;
        if (d.kind === "move") {
            this.setPlace(d.a, { x: Math.round((hit.x + d.dx) * 100) / 100, z: Math.round((hit.z + d.dz) * 100) / 100 }, reset);
        } else {
            let yaw = yawToward(d.a.member.place, hit);
            if (e.shiftKey) yaw = Math.round(yaw / 15) * 15;
            this.setPlace(d.a, { yaw: Math.round(yaw * 10) / 10 }, reset);
        }
    }

    private onUp(): void {
        const d = this.drag;
        if (!d) return;
        this.drag = null;
        if (d.a.rig) this.deps.scene.resetPhysics(d.a.rig.loaded);
    }
}
