// The left sidebar: what is saved in ~/Documents/弗洛洛工坊/ (poses, motions, light + render presets, screenshots).
// Click to open, right-click to show in Finder or move to the Trash; the box at the bottom saves the current one
// under a name. Poses and motions are MMD files, so .vpd / .vmd made elsewhere open too (「打开 .vpd / .vmd…」), and
// a downloaded folder dropped into 姿势 / 动作 shows up as it is: browsed folder by folder (a pack of 30,000 poses
// sorted into 80 kinds), with a path bar to go back up, a box to find by name, and pictures loaded as they scroll in.
// A dance opens with what came with it in its folder: the camera, a face / lip-sync file (played on top) and the music.
// A folder holding a dance for several people (one file per dancer: A / B, 1P / 2P, 左 / 右) offers 「一键分给大家」;
// the 组合 tab keeps whole stages (see combo.ts).
// A folder that is one dance (no folders of poses / motions inside, see shared/bundle.ts) shows as one item: a click
// opens it (with several dancers, a sheet asks who dances which file). 「＋」 makes folders, opens a file from
// anywhere, imports a downloaded MMD project folder and finds lost cameras / music; items and folders are dragged onto
// a folder (or the path bar) to move them. 大图 / 列表 shows big pictures or one row each.
import type { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";

import type { CompanionApi } from "../../../preload/index";
import { type FolderPart, type FolderParts, guessParts, matchFaces, MAX_PARTS, type PartGuess, SCHEME_LABEL } from "../../../shared/dancers";
import type { BundleInfo } from "../../../shared/bundle";
import { movesNoBody, setKindOf, type SetKind } from "../../../shared/sets";
import { clonePose, type PoseData } from "../../../shared/pose";
import { retargetPose } from "../../../shared/poseMap";
import type { TimelineData } from "../../../shared/timeline";
import {
    folderTrail,
    type LibraryFolder,
    type LibraryItem,
    type LibraryKind,
    normalizeLight,
    normalizeRender,
    type PresetFile,
    type RecoverReport,
    type SavedTweak,
    type StageCompanion,
    type WorkshopSettings
} from "../../../shared/workshop";
import { type Actor, type Cast, motionKey } from "./cast";
import type { Combos } from "./combo";
import type { PoseEditor } from "./editor";
import { animationPose, faceOnly, motionContent, motionFile, poseFile, readMotion, readPose, sidecarTimeline, withFaces } from "./files";
import type { MediaOwner, StageMedia } from "./media";
import type { Rig } from "./rig";
import type { WorkshopScene } from "./scene";
import type { SetPieces } from "./sets";
import { askName, chooseDancers, importSheet } from "./sheets";
import type { TimelineUi } from "./timelineUi";
import { el, toast } from "./ui";

type WorkshopApi = CompanionApi["workshop"];
type FileData = {
    kind: "pose" | "motion";
    name: string;
    data: Uint8Array;
    sidecar: Record<string, unknown> | null;
    companions?: StageCompanion[];
    ref?: string;
    /** What 「存进这个动作」 kept for a motion */
    tweak?: SavedTweak | null;
};

export interface LibraryDeps {
    api: WorkshopApi;
    scene: WorkshopScene;
    rig: () => Rig | null;
    editor: PoseEditor;
    timeline: TimelineUi;
    settings: WorkshopSettings;
    save: () => void;
    /** The keyframes of the one being edited (what 「存动作」 saves) */
    timelineData: () => TimelineData;
    setTimeline: (t: TimelineData) => void;
    /** The name her keyframes were last saved or opened as */
    motionName: () => string | null;
    setMotionName: (name: string) => void;
    /** Lights / render settings were replaced (a preset): apply them and refresh the panel */
    lookChanged: () => void;
    /** The dance's camera and music */
    media: StageMedia;
    showTimeline: () => void;
    screenshot: () => Promise<void>;
    /** Everyone on the stage (「一键分给大家」) */
    cast: Cast;
    /** The 组合 tab */
    combos: Combos;
    /** The wardrobe (who can come on for a dance with more people than the stage has) */
    models: () => { path: string; name: string; missing?: boolean }[];
    /** Stages and props on the stage (场景道具) */
    sets: SetPieces;
}

const SAVE_LABEL: Record<LibraryKind, { placeholder: string; button: string; empty: string }> = {
    pose: { placeholder: "姿势名字", button: "存姿势", empty: "还没有存过姿势。摆好之后在下面起个名字点「存姿势」。" },
    motion: { placeholder: "动作名字", button: "存动作", empty: "还没有存过动作。在底部时间轴打几个关键帧，再在下面点「存动作」。" },
    combo: { placeholder: "组合名字", button: "存组合", empty: "还没有存过组合。把台上的人摆好（谁站哪、什么姿势、跳什么），在下面起个名字点「存组合」，以后点一下就全回来。" },
    preset: { placeholder: "预设名字", button: "存灯光+渲染", empty: "还没有自己的预设。调好灯光和渲染后在下面存一个。" },
    shot: { placeholder: "", button: "截图", empty: "还没有截图。" },
    set: {
        placeholder: "",
        button: "添加模型…",
        empty: "还没有场景和道具。点「添加模型…」或右上「＋」选舞台、房间、道具的模型（.pmx .pmd .x .glb），也可以从访达直接拖进来：会连贴图一起复制进来，原来的文件不动。在「场景」里的是舞台，「道具」里的是拿在手上或摆在地上的东西。"
    }
};
const ICON: Record<LibraryKind, string> = { pose: "🧍", motion: "🎞", combo: "👥", preset: "💡", shot: "🖼", set: "🏛" };
/** Tabs whose files may sit in folders (browsed one folder at a time) */
const HAS_FOLDERS: Record<LibraryKind, boolean> = { pose: true, motion: true, combo: false, preset: false, shot: false, set: true };
/** Tabs whose files can be dragged into another folder here (a model of 场景道具 needs its textures: in Finder) */
const CAN_MOVE: Record<LibraryKind, boolean> = { pose: true, motion: true, combo: false, preset: false, shot: false, set: false };
/** The find box shows once a folder holds this many things */
const FILTER_FROM = 24;
/** Pictures kept in memory (each is a small data: URL) */
const THUMB_CACHE = 800;
const FOLDER_KEY = "workshop.libraryFolder";
const VIEW_KEY = "workshop.libraryView";

/** Two dances that are the same one (a camera or song that came with it) */
const sameMedia = (a: MediaOwner | null, b: MediaOwner | null): boolean => !!a && !!b && a.actor === b.actor && a.motion === b.motion;

/** 「镜头和音乐」, 「镜头、表情和音乐」: what was found for a dance */
function foundWhat(f: { camera: boolean; music: boolean; face: boolean }): string {
    const words = [f.camera && "镜头", f.face && "表情", f.music && "音乐"].filter(Boolean) as string[];
    return words.length > 1 ? `${words.slice(0, -1).join("、")}和${words[words.length - 1]}` : (words[0] ?? "");
}

/** First few names of a list, for a toast */
export function nameList(names: string[], max = 6): string {
    const shown = names.slice(0, max).join("、");
    return names.length > max ? `${shown} 等 ${names.length} 个` : shown;
}

export class Library {
    kind: LibraryKind = "pose";
    items: LibraryItem[] = [];
    folders: LibraryFolder[] = [];
    /** The folder each tab is in ("" = its top), kept across restarts */
    folder: Record<LibraryKind, string> = { pose: "", motion: "", combo: "", preset: "", shot: "", set: "" };
    private list = document.getElementById("lib-items")!;
    private pathBar = document.getElementById("lib-path")!;
    private filterBox = document.getElementById("lib-filter") as HTMLInputElement;
    private truncated = false;
    private thumbCache = new Map<string, string | null>();
    private thumbQueue = new Set<HTMLElement>();
    private thumbTimer = 0;
    private thumbObserver = new IntersectionObserver((entries) => this.onVisible(entries), { root: this.list, rootMargin: "300px 0px" });
    private nameBox = document.getElementById("lib-name") as HTMLInputElement;
    private saveBtn = document.getElementById("lib-save-btn") as HTMLButtonElement;
    private menu: HTMLElement | null = null;
    private armed: { kind: LibraryKind; name: string; until: number } | null = null;
    private refreshTimer = 0;
    private busy = false;
    private assignBar = document.getElementById("lib-assign")!;
    /** The folder shown holds a dance for several people: its files, in the order they go to the people */
    private dancers: { kind: "pose" | "motion"; folder: string; bodies: FolderPart[]; faces: FolderPart[]; guess: PartGuess } | null = null;
    /** What openFile would have said (quiet: several files are being opened at once) */
    private note = "";
    private viewBtn = document.getElementById("lib-view") as HTMLButtonElement;
    private addBtn = document.getElementById("lib-add") as HTMLButtonElement;
    /** 大图 or 列表, per tab (kept across restarts) */
    private view: Record<LibraryKind, "grid" | "list"> = { pose: "grid", motion: "list", combo: "grid", preset: "list", shot: "grid", set: "grid" };
    /** What is being dragged to a folder */
    private dragging: { rel: string; folder: boolean; name: string } | null = null;
    /** What 「找回镜头、表情和音乐」 found last (shown above the 动作 list until closed) */
    private report = document.getElementById("lib-report")!;
    private reportOpen = false;
    private recovering = false;

    constructor(private deps: LibraryDeps) {
        for (const b of Array.from(document.querySelectorAll<HTMLButtonElement>("#lib-tabs button"))) {
            b.addEventListener("click", () => this.show(b.dataset["kind"] as LibraryKind));
        }
        this.saveBtn.addEventListener("click", () => void this.saveCurrent());
        this.nameBox.addEventListener("keydown", (e) => {
            if (e.key === "Enter") void this.saveCurrent();
        });
        this.nameBox.addEventListener("input", () => this.disarm());
        this.assignBar.addEventListener("click", () => void this.assign());
        this.addBtn.addEventListener("click", () => this.addMenu());
        this.viewBtn.addEventListener("click", () => {
            this.view[this.kind] = this.view[this.kind] === "grid" ? "list" : "grid";
            try {
                localStorage.setItem(VIEW_KEY, JSON.stringify(this.view));
            } catch {
                // storage off: back to the default next time
            }
            this.render();
        });
        this.filterBox.addEventListener("input", () => this.render());
        this.filterBox.addEventListener("keydown", (e) => {
            if (e.key === "Escape" && this.filterBox.value) {
                this.filterBox.value = "";
                this.render();
            }
        });
        try {
            const saved = JSON.parse(localStorage.getItem(FOLDER_KEY) ?? "{}") as Record<string, unknown>;
            for (const k of ["pose", "motion", "set"] as const) if (typeof saved[k] === "string") this.folder[k] = saved[k];
        } catch {
            // nothing kept yet
        }
        try {
            const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? "{}") as Record<string, unknown>;
            for (const k of Object.keys(this.view) as LibraryKind[]) if (v[k] === "grid" || v[k] === "list") this.view[k] = v[k];
        } catch {
            // nothing kept yet
        }
        // 场景道具: models (or their folders) dragged in from Finder are copied in
        this.list.addEventListener("dragover", (e) => {
            if (this.kind !== "set" || this.dragging || !e.dataTransfer?.types.includes("Files")) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            this.list.classList.add("drop-in");
        });
        this.list.addEventListener("dragleave", () => this.list.classList.remove("drop-in"));
        this.list.addEventListener("drop", (e) => {
            this.list.classList.remove("drop-in");
            if (this.kind !== "set" || this.dragging) return;
            const paths = Array.from(e.dataTransfer?.files ?? [])
                .map((f) => this.deps.api.pathOf(f))
                .filter((p) => p);
            if (!paths.length) return;
            e.preventDefault();
            void this.addSets(this.setFolderKind(), paths);
        });
        deps.api.onLibraryChanged(() => this.refreshSoon());
        window.addEventListener("focus", () => this.refreshSoon());
        window.addEventListener("pointerdown", (e) => {
            if (this.menu && !this.menu.contains(e.target as Node)) this.closeMenu();
        });
        this.show("pose");
    }

    show(kind: LibraryKind): void {
        this.kind = kind;
        for (const b of Array.from(document.querySelectorAll<HTMLButtonElement>("#lib-tabs button"))) b.classList.toggle("on", b.dataset["kind"] === kind);
        const label = SAVE_LABEL[kind];
        this.nameBox.placeholder = label.placeholder;
        this.nameBox.hidden = kind === "shot" || kind === "set";
        this.report.hidden = kind !== "motion" || !this.reportOpen;
        this.disarm();
        this.filterBox.value = "";
        const motionName = this.deps.motionName();
        if (kind === "motion" && motionName && !this.nameBox.value) this.nameBox.value = motionName;
        void this.refresh();
    }

    private refreshSoon(): void {
        window.clearTimeout(this.refreshTimer);
        this.refreshTimer = window.setTimeout(() => void this.refresh(), 200);
    }

    /** Go into a folder of this tab ("" = its top) */
    async goTo(folder: string): Promise<void> {
        this.folder[this.kind] = folder;
        this.filterBox.value = "";
        this.rememberFolder();
        await this.refresh();
        this.list.scrollTop = 0;
    }

    private rememberFolder(): void {
        try {
            localStorage.setItem(FOLDER_KEY, JSON.stringify({ pose: this.folder.pose, motion: this.folder.motion, set: this.folder.set }));
        } catch {
            // storage full or off: start at the top next time
        }
    }

    async refresh(): Promise<void> {
        const kind = this.kind;
        const asked = this.folder[kind];
        const r = await this.deps.api.list(kind, asked);
        if (kind !== this.kind || asked !== this.folder[kind]) return;
        // the folder went away (moved, renamed): back to the top
        if (r && r.folder !== asked) {
            this.folder[kind] = r.folder;
            this.rememberFolder();
        }
        this.items = r?.items ?? [];
        this.folders = r?.folders ?? [];
        this.truncated = !!r?.truncated;
        this.render();
        await this.findDancers(kind, this.folder[kind]);
    }

    // ---------- a dance for several people: 「一键分给大家」 ----------

    /** Whether the folder shown holds one file per dancer (the bar above the list offers to hand them out) */
    private async findDancers(kind: LibraryKind, folder: string): Promise<void> {
        let found: FolderParts | null = null;
        if ((kind === "pose" || kind === "motion") && folder) found = await this.deps.api.parts(kind, folder);
        if (kind !== this.kind || folder !== this.folder[kind]) return;
        this.dancers = null;
        if (found && found.bodies.length >= 2 && found.bodies.length <= MAX_PARTS && (kind === "pose" || kind === "motion")) {
            const guess = guessParts(found.bodies.map((b) => b.name));
            // names that say nothing: only a dance's set (with its camera or music) is taken for one dance
            if (guess.scheme !== "order" || (kind === "motion" && found.set)) this.dancers = { kind, folder, bodies: found.bodies, faces: found.faces, guess };
        }
        const d = this.dancers;
        this.assignBar.hidden = !d;
        if (!d) return;
        const what = d.kind === "pose" ? "姿势" : "动作";
        this.assignBar.textContent = `👥 一键分给大家（${d.bodies.length} 个人的${what}）`;
        this.assignBar.title = `按${SCHEME_LABEL[d.guess.scheme]}分：${d.guess.order.map((i, n) => `「${d.bodies[i]!.name}」给第 ${n + 1} 个人`).join("，")}。分错了就点人、再点${what}换。`;
    }

    /**
     * 「一键分给大家」: the folder's dancers' files go to the people on the stage, one each, in the order their names
     * say (左 / 右 by where the people stand, as seen from the front); each one's face file goes on top of hers. The
     * camera and music come with the first. When the motions put the dancers at their own spots, everyone goes to the
     * stage's centre and lets them.
     */
    async assign(): Promise<void> {
        const d = this.dancers;
        const cast = this.deps.cast;
        // someone hidden is left out (she would dance unseen)
        const people = cast.actors.filter((a) => a.rig && !a.member.hidden);
        if (!d) return;
        if (!people.length) {
            toast("先打开一个模型");
            return;
        }
        const parts = d.guess.order.map((i) => d.bodies[i]!);
        const order = d.guess.scheme === "side" ? [...people].sort((a, b) => a.member.place.x - b.member.place.x) : people;
        const n = Math.min(order.length, parts.length);
        const faceFor = matchFaces(d.guess.scheme, d.bodies.map((b) => b.name), d.faces.map((f) => f.name));
        const back = cast.selected;
        const given: string[] = [];
        const failed: string[] = [];
        const notes: string[] = [];
        const read = async (file: string): Promise<FileData | null> => {
            const f = await this.deps.api.read(d.kind, file);
            return f && !("preset" in f) ? (f as FileData) : null;
        };
        for (let i = 0; i < n; i++) {
            const a = order[i]!;
            const part = parts[i]!;
            cast.select(a);
            const f = await read(part.file);
            if (!f || (await this.openFile(f, true)) !== true) {
                failed.push(part.name);
                continue;
            }
            if (i === 0 && this.note) notes.push(this.note);
            given.push(`${cast.nameOf(a)}「${part.name}」`);
            const mine = d.bodies.indexOf(part);
            for (const [k, body] of faceFor.entries()) {
                if (body !== mine) continue;
                const face = await read(d.faces[k]!.file);
                if (face) await this.openFile(face, true);
            }
        }
        if (back && cast.actors.includes(back)) cast.select(back);
        const spread = this.ownSpots(order.slice(0, n));
        if (spread) cast.lineUp("motion", true);
        const left = parts.slice(n).map((p) => p.name);
        const msg = [`分好了（按${SCHEME_LABEL[d.guess.scheme]}）：${given.join("，")}`];
        if (notes.length) msg.push(notes.join(""));
        if (spread) msg.push("动作里写好了各自的站位，大家站回了台子中间");
        if (left.length) msg.push(`还有 ${nameList(left.map((x) => `「${x}」`))} 没人跳：先「＋ 加角色」再点一次`);
        if (failed.length) msg.push(`${nameList(failed.map((x) => `「${x}」`))} 打不开`);
        msg.push(`分错了就点人、再点${d.kind === "pose" ? "姿势" : "动作"}换`);
        toast(msg.join("；"), 8000);
    }

    /**
     * The dancers' files put them at spots of their own (a dance for two starts with each at her side): where each
     * one's centre is at the start, compared.
     */
    private ownSpots(people: Actor[]): boolean {
        const spots = people.map((a) => {
            const fm = a.fileMotion;
            let x = 0;
            let z = 0;
            if (fm) {
                for (const t of fm.animation.movableBoneTracks) {
                    if ((t.name === "センター" || t.name === "全ての親") && t.positions.length >= 3) {
                        x += t.positions[0]!;
                        z += t.positions[2]!;
                    }
                }
            } else {
                const pose = a === this.deps.cast.selected ? this.deps.editor.pose : a.member.pose;
                for (const name of ["センター", "全ての親"]) {
                    const t = pose?.bones[name]?.t;
                    if (t) {
                        x += t[0];
                        z += t[2];
                    }
                }
            }
            return { x, z, h: a.rig?.height ?? 18 };
        });
        for (let i = 0; i < spots.length; i++) {
            for (let j = i + 1; j < spots.length; j++) {
                const p = spots[i]!;
                const q = spots[j]!;
                if (Math.hypot(p.x - q.x, p.z - q.z) > 0.1 * Math.max(p.h, q.h)) return true;
            }
        }
        return false;
    }

    /** The path bar, the find box and the grid, from what was last listed */
    private render(): void {
        const kind = this.kind;
        const folder = this.folder[kind];
        this.renderPath(folder);
        const big = this.items.length + this.folders.length >= FILTER_FROM;
        this.filterBox.hidden = !big && !this.filterBox.value;
        const q = this.filterBox.value.trim().toLowerCase();
        const folders = q ? this.folders.filter((f) => f.name.toLowerCase().includes(q)) : this.folders;
        const items = q ? this.items.filter((i) => i.name.toLowerCase().includes(q)) : this.items;
        this.thumbObserver.disconnect();
        this.thumbQueue.clear();
        this.list.classList.toggle("list", this.view[kind] === "list");
        this.viewBtn.textContent = this.view[kind] === "list" ? "▦" : "☰";
        this.viewBtn.title = this.view[kind] === "list" ? "换成大图" : "换成列表（收起预览图）";
        if (!folders.length && !items.length) {
            const text = q ? `这个文件夹里没有名字带「${this.filterBox.value.trim()}」的` : folder ? "这个文件夹是空的。" : SAVE_LABEL[kind].empty;
            this.list.replaceChildren(el("div", { cls: "lib-empty", textContent: text }));
            return;
        }
        // folders that are one dance go with the files (they open like them); ordinary folders first
        const plain = folders.filter((f) => !f.bundle);
        const dances = folders.filter((f) => f.bundle);
        const nodes: HTMLElement[] = plain.map((f) => this.folderNode(f));
        if (plain.length && (dances.length || items.length)) nodes.push(el("div", { cls: "lib-sep" }));
        for (const f of dances) nodes.push(this.bundleNode(f, f.bundle!));
        for (const item of items) nodes.push(this.itemNode(item));
        if (this.truncated) nodes.push(el("div", { cls: "lib-empty", textContent: "这个文件夹里的文件太多，只列出了前一部分。可以把它们分到几个子文件夹里。" }));
        this.list.replaceChildren(...nodes);
    }

    private renderPath(folder: string): void {
        if (!HAS_FOLDERS[this.kind] || !folder) {
            this.pathBar.hidden = true;
            this.pathBar.replaceChildren();
            return;
        }
        this.pathBar.hidden = false;
        const trail = folderTrail(folder);
        const crumb = (name: string, path: string, here: boolean): HTMLElement => {
            const b = el("button", { cls: here ? "crumb here" : "crumb", textContent: name, title: here ? folder : `回到「${name}」` });
            if (!here) {
                b.addEventListener("click", () => void this.goTo(path));
                this.dropTarget(b, path);
            }
            return b;
        };
        const parent = trail.length > 1 ? trail[trail.length - 2]!.path : "";
        const up = el("button", { cls: "crumb up", textContent: "‹", title: "上一层" });
        up.addEventListener("click", () => void this.goTo(parent));
        this.dropTarget(up, parent);
        // the way back up stays put; a long path scrolls, showing its end (where you are)
        const path = el("div", { cls: "trail" }, crumb(SAVE_LABEL_SHORT[this.kind], "", false));
        for (const [i, t] of trail.entries()) {
            path.append(el("span", { cls: "crumb-sep", textContent: "›" }), crumb(t.name, t.path, i === trail.length - 1));
        }
        this.pathBar.replaceChildren(up, path);
        path.scrollLeft = path.scrollWidth;
    }

    private folderNode(f: LibraryFolder): HTMLElement {
        const node = el(
            "div",
            { cls: "lib-folder", title: `${f.path}\n${f.count} 个`, data: { path: f.path } },
            el("span", { cls: "name", textContent: f.name }),
            el("span", { cls: "count", textContent: f.count ? `📁 ${f.count} 个` : "📁 空的（把东西拖进来）" })
        );
        node.addEventListener("click", () => void this.goTo(f.path));
        node.addEventListener("contextmenu", (e) => {
            e.preventDefault();
            void this.folderMenu(f, e.clientX, e.clientY);
        });
        this.dragSource(node, f.path, true, f.name);
        this.dropTarget(node, f.path);
        return node;
    }

    /** A folder that is one dance: shown like an item (its picture, what is in it), opened with a click */
    private bundleNode(f: LibraryFolder, b: BundleInfo): HTMLElement {
        const kind = this.kind;
        const thumb = el("div", { cls: "thumb", textContent: b.people > 1 ? "👥" : ICON[kind] }, this.marks(bundleMarks(b)));
        const what = `${b.people > 1 ? `${b.people} 个人的` : ""}${kind === "pose" ? "姿势" : "动作"}`;
        const node = el(
            "div",
            {
                cls: "lib-item bundle",
                title: `${f.path}\n一个${what}（文件夹）：点一下打开${b.people > 1 ? "，先选谁跳哪个" : ""}\n右键：选角色打开 / 看里面的文件 / 当成普通文件夹`,
                data: { bundle: f.path, name: f.name, ...(b.thumb ? { thumb: b.thumb } : {}) }
            },
            thumb,
            el("div", { cls: "name", textContent: f.name }),
            this.marks(bundleMarks(b))
        );
        if (b.thumb) {
            const cached = this.thumbCache.get(`${kind}:${b.thumb}:0`);
            if (cached !== undefined) this.setThumb(thumb, cached);
            else this.thumbObserver.observe(node);
        }
        node.addEventListener("click", () => void this.openBundle(f, false));
        node.addEventListener("contextmenu", (e) => {
            e.preventDefault();
            this.bundleMenu(f, e.clientX, e.clientY);
        });
        this.dragSource(node, f.path, true, f.name);
        this.dropTarget(node, f.path);
        return node;
    }

    /** Small marks of what goes with an item (shown on its picture, or after its name in 列表) */
    private marks(list: string[]): HTMLElement {
        return el("span", { cls: "marks" }, ...list.map((m) => el("span", { cls: "mark", textContent: m })));
    }

    // ---------- moving things into folders by dragging ----------

    private dragSource(node: HTMLElement, rel: string, folder: boolean, name: string): void {
        if (!CAN_MOVE[this.kind]) return;
        node.draggable = true;
        node.addEventListener("dragstart", (e) => {
            this.dragging = { rel, folder, name };
            e.dataTransfer?.setData("text/plain", name);
            if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
        });
        node.addEventListener("dragend", () => {
            this.dragging = null;
            for (const n of Array.from(document.querySelectorAll(".drop"))) n.classList.remove("drop");
        });
    }

    private dropTarget(node: HTMLElement, to: string): void {
        if (!CAN_MOVE[this.kind]) return;
        const ok = (): boolean => !!this.dragging && this.dragging.rel !== to;
        node.addEventListener("dragover", (e) => {
            if (!ok()) return;
            e.preventDefault();
            node.classList.add("drop");
        });
        node.addEventListener("dragleave", () => node.classList.remove("drop"));
        node.addEventListener("drop", (e) => {
            node.classList.remove("drop");
            const d = this.dragging;
            this.dragging = null;
            if (!d || d.rel === to) return;
            e.preventDefault();
            void this.moveTo(d, to);
        });
    }

    /** Move a file (with what goes with it) or a folder into the folder `to` ("" the tab's top) */
    async moveTo(d: { rel: string; folder: boolean; name: string }, to: string): Promise<void> {
        const r = await this.deps.api.move(this.kind, d.rel, to, d.folder);
        if ("error" in r) {
            toast(`没挪成：${r.error}`, 4200);
            return;
        }
        const where = to ? to.split("/").pop() : SAVE_LABEL_SHORT[this.kind];
        toast(`「${d.name}」挪到了「${where}」${d.folder ? "" : "（跟它一起的镜头、表情、音乐和图片也一起挪了）"}`, 3600);
        await this.refresh();
    }

    // ---------- 「＋」 ----------

    private addMenu(): void {
        const kind = this.kind;
        const entries: [string, () => void][] = [];
        if (kind === "set") {
            entries.push(["🏛 添加舞台、房间（场景）…", () => void this.addSets("scene")]);
            entries.push(["📦 添加道具…", () => void this.addSets("prop")]);
        }
        if (CAN_MOVE[kind]) entries.push(["📁 新建文件夹…", () => void this.newFolder()]);
        if (kind === "pose" || kind === "motion") entries.push(["📂 打开 .vpd / .vmd…", () => void this.importFile()]);
        if (kind === "motion") {
            entries.push(["📦 导入 MMD 项目文件夹…", () => void this.importProject()]);
            entries.push(["🔎 找回镜头、表情和音乐（在下载、桌面、文稿里找）", () => void this.recover({})]);
            entries.push(["🔎 找回镜头、表情和音乐（选一个文件夹找）…", () => void this.recover({ pick: true })]);
        }
        entries.push(["在访达中打开这个文件夹", () => this.deps.api.reveal(kind, this.folder[kind] || undefined)]);
        const r = this.addBtn.getBoundingClientRect();
        this.popMenu(entries, r.left, r.bottom + 4);
    }

    async newFolder(): Promise<void> {
        const kind = this.kind;
        const here = this.folder[kind];
        const name = await askName("新建文件夹", `建在「${here || SAVE_LABEL_SHORT[kind]}」里。把动作或姿势拖到文件夹上就能挪进去；里面没有子文件夹的文件夹会当成一个动作显示。`);
        if (!name) return;
        const r = await this.deps.api.mkdir(kind, here, name);
        if ("error" in r) {
            toast(`没建成：${r.error}`, 4200);
            return;
        }
        toast(`建好了文件夹「${name}」`);
        await this.refresh();
    }

    /** 导入 MMD 项目: pick a downloaded dance's folder, say what each file is, copy it in as one folder of 动作 */
    async importProject(): Promise<void> {
        const scan = await this.deps.api.scanProject();
        if (!scan) return;
        if ("error" in scan) {
            toast(scan.error, 4200);
            return;
        }
        const into = this.kind === "motion" ? this.folder.motion : "";
        const pick = await importSheet(scan, into);
        if (!pick) return;
        const r = await this.deps.api.importProject(pick);
        if ("error" in r) {
            toast(`没导入成：${r.error}`, 5000);
            return;
        }
        if (this.kind !== "motion") this.show("motion");
        await this.goTo(into);
        const models = r.models ? `；舞台/道具模型 ${r.models} 个放进了「场景道具」，打开时一起摆上台` : "";
        const failed = r.failed.length ? `；${r.failed.join("；")}` : "";
        toast(`导入好了「${r.folder.split("/").pop()}」：复制了 ${r.copied} 个文件，原来的没动。点它就能打开${models}${failed}`, failed ? 9000 : 6000);
    }

    // ---------- 场景道具 ----------

    /** What the 场景道具 folder shown says a model added here is (场景 / 道具), or null at the top */
    private setFolderKind(): SetKind | null {
        const top = this.folder.set.split("/")[0] ?? "";
        return top === "场景" ? "scene" : top === "道具" ? "prop" : null;
    }

    /**
     * 「添加模型…」 (or models dropped from Finder): copied into 场景道具 with their textures, the originals untouched.
     * One model added goes on the stage too.
     */
    async addSets(kind: SetKind | null, paths?: string[]): Promise<void> {
        if (this.busy) return;
        this.busy = true;
        let r: Awaited<ReturnType<WorkshopApi["addSets"]>> = null;
        try {
            if (paths) toast(`正在复制 ${paths.length > 1 ? `${paths.length} 个` : ""}模型和它的贴图…`, 2500);
            r = paths ? await this.deps.api.addSetPaths(paths, kind) : await this.deps.api.addSets(kind);
        } finally {
            this.busy = false;
        }
        if (!r) return;
        if (this.kind === "set") void this.refresh();
        const msg: string[] = [];
        const fresh = r.added.filter((a) => !a.existed);
        if (fresh.length) msg.push(`复制进来了 ${nameList(fresh.map((a) => `「${a.rel.split("/").slice(-2, -1)[0] ?? a.rel}」`))}`);
        if (r.added.length > fresh.length) msg.push(`${r.added.length - fresh.length} 个之前已经复制过`);
        const missing = r.added.flatMap((a) => a.missing);
        if (missing.length) msg.push(`有 ${missing.length} 张贴图没找到（${nameList(missing, 3)}），模型那几处会没有颜色`);
        if (r.failed.length) msg.push(r.failed.join("；"));
        if (!r.added.length && !r.failed.length) msg.push("没有找到模型文件（.pmx .pmd .x .glb .gltf）");
        toast(msg.join("；"), missing.length || r.failed.length ? 8000 : 4200);
        const one = r.added.length === 1 ? r.added[0]! : null;
        if (one) await this.deps.sets.add(one.rel, { kind: one.kind });
    }

    /** 「改成场景 / 改成道具」: its folder moves between 场景 and 道具 (and so does it, on the stage) */
    private async setKind(item: LibraryItem, kind: SetKind): Promise<void> {
        const r = await this.deps.api.setKind(item.file, kind);
        if ("error" in r) {
            toast(`没改成：${r.error}`, 5000);
            return;
        }
        this.deps.sets.moved(item.file, r.rel, kind);
        toast(`「${item.name}」挪进了「${kind === "scene" ? "场景" : "道具"}」：以后摆上台就当${kind === "scene" ? "舞台（藏起地板，对齐脚下）" : "道具（小的拿在手上）"}`, 5000);
        void this.refresh();
    }

    // ---------- folders' right-click menus ----------

    private async folderMenu(f: LibraryFolder, x: number, y: number): Promise<void> {
        const could = await this.deps.api.couldBundle(this.kind, f.path);
        const entries: [string, () => void][] = [["打开", () => void this.goTo(f.path)]];
        if (could)
            entries.push([
                "当成一个动作",
                () =>
                    void this.deps.api.markFolder(this.kind, f.path, "bundle").then(() => {
                        toast(`「${f.name}」当成一个动作了：点一下就打开`);
                        void this.refresh();
                    })
            ]);
        entries.push(["在访达中显示", () => this.deps.api.reveal(this.kind, f.path)]);
        this.popMenu(entries, x, y);
    }

    private bundleMenu(f: LibraryFolder, x: number, y: number): void {
        const entries: [string, () => void][] = [
            ["打开", () => void this.openBundle(f, false)],
            ["选角色打开…", () => void this.openBundle(f, true)],
            ["看里面的文件", () => void this.goTo(f.path)],
            [
                "当成普通文件夹",
                () =>
                    void this.deps.api.markFolder(this.kind, f.path, "folder").then(() => {
                        toast(`「${f.name}」当成普通文件夹了：点进去看里面的文件（右键可以改回来）`, 4200);
                        void this.refresh();
                    })
            ],
            ["在访达中显示", () => this.deps.api.reveal(this.kind, f.path)]
        ];
        this.popMenu(entries, x, y);
    }

    // ---------- opening a folder that is one dance ----------

    /**
     * One dancer: her file opens on the selected person, with the folder's camera, face files and music. Several (or
     * 选角色打开): a sheet asks who dances which file (people may be added), then each one's file and face files go to
     * her, and the camera and music come with the first.
     */
    async openBundle(f: LibraryFolder, choose: boolean): Promise<void> {
        const kind = this.kind;
        if (kind !== "pose" && kind !== "motion") return;
        const parts = await this.deps.api.parts(kind, f.path);
        if (!parts || !parts.bodies.length) {
            toast(`「${f.name}」里没找到能跳的动作`);
            void this.refresh();
            return;
        }
        const cast = this.deps.cast;
        const people = cast.actors.filter((a) => a.rig && !a.member.hidden);
        if (!people.length) {
            toast("先打开一个模型");
            return;
        }
        if (parts.bodies.length === 1 && !choose) {
            const body = parts.bodies[0]!;
            const r = await this.deps.api.read(kind, body.file);
            if (!r || "preset" in r) {
                toast(`「${body.name}」打不开`);
                return;
            }
            const opened = await this.openFile(r as FileData, true);
            if (opened !== true) return;
            if (!f.bundle?.thumb) this.thumbLater({ kind, name: body.name, file: body.file, folder: f.path, thumb: null, hasThumb: false, mtime: 0 });
            const note = this.note;
            const sets = await this.openStageMotions(parts, cast.selected);
            toast([note || `打开了「${f.name}」`, sets].filter((x) => x).join("；"), sets ? 7000 : 5000);
            return;
        }
        // who dances which: the selected person first when there is one file, else everyone in stage order
        const ordered = parts.bodies.length > 1 ? people : [...people].sort((a, b) => (a === cast.selected ? -1 : b === cast.selected ? 1 : 0));
        const choice = await chooseDancers({
            title: `「${f.name}」：谁跳哪个`,
            sub:
                parts.bodies.length > 1
                    ? `这里有 ${parts.bodies.length} 个人的${kind === "pose" ? "姿势" : "动作"}。给每个文件选台上的人，或者加一个人上台。${parts.set ? "镜头和音乐跟第一个人走。" : ""}`
                    : "选谁来跳。",
            parts: parts.bodies,
            people: ordered.map((a) => ({ id: a.id, name: cast.nameOf(a), color: a.color })),
            models: this.deps
                .models()
                .filter((m) => !m.missing)
                .map((m) => ({ path: m.path, name: m.name })),
            model: cast.selected?.member.path ?? null
        });
        if (!choice) return;
        await this.giveParts(kind, f.name, parts, choice);
    }

    /** A dance's stage and prop motions: on the stages and props they move (they stop when her dance does) */
    private async openStageMotions(parts: FolderParts, a: Actor | null): Promise<string> {
        if (!parts.sets?.length) return "";
        const owner = a?.fileMotion ? { actor: a.id, motion: motionKey(a.fileMotion) } : null;
        return this.deps.sets.openMotions(parts.sets, owner);
    }

    /** Each chosen file to its person (adding people first), her face files on top; everyone lines up as the files say */
    private async giveParts(
        kind: "pose" | "motion",
        title: string,
        parts: FolderParts,
        choice: ({ actor: number } | { add: string } | null)[]
    ): Promise<void> {
        const cast = this.deps.cast;
        const back = cast.selected;
        const pairs: { part: FolderPart; a: Actor }[] = [];
        const failed: string[] = [];
        for (const [i, c] of choice.entries()) {
            const part = parts.bodies[i]!;
            if (!c) continue;
            let a: Actor | null = null;
            if ("actor" in c) a = cast.actors.find((x) => x.id === c.actor) ?? null;
            else a = await cast.add(c.add);
            if (a?.rig) pairs.push({ part, a });
            else failed.push(part.name);
        }
        const read = async (file: string): Promise<FileData | null> => {
            const f = await this.deps.api.read(kind, file);
            return f && !("preset" in f) ? (f as FileData) : null;
        };
        const given: string[] = [];
        let first = "";
        for (const [i, { part, a }] of pairs.entries()) {
            cast.select(a);
            const f = await read(part.file);
            if (!f || (await this.openFile(f, true)) !== true) {
                failed.push(part.name);
                continue;
            }
            if (i === 0 && this.note) first = this.note;
            given.push(`${cast.nameOf(a)}「${part.name}」`);
            for (const face of parts.faces) {
                if (!face.person || face.person !== part.person || parts.bodies.length === 1) continue;
                const ff = await read(face.file);
                if (ff) await this.openFile(ff, true);
            }
        }
        if (back && cast.actors.includes(back)) cast.select(back);
        const people = pairs.map((p) => p.a);
        const spread = people.length > 1 && this.ownSpots(people);
        if (spread) cast.lineUp("motion", true);
        const msg = [`「${title}」分好了：${given.join("，")}`];
        if (first) msg.push(first);
        if (spread) msg.push("动作里写好了各自的站位，大家站回了台子中间");
        if (failed.length) msg.push(`${nameList(failed.map((x) => `「${x}」`))} 没放成`);
        const extra = await this.openStageMotions(parts, pairs[0]?.a ?? null);
        if (extra) msg.push(extra);
        toast(msg.join("；"), 7000);
    }

    private itemNode(item: LibraryItem): HTMLElement {
        const thumb = el("div", { cls: "thumb", textContent: ICON[item.kind] });
        const node = el(
            "div",
            {
                cls: "lib-item",
                title:
                    item.kind === "set"
                        ? `${item.file}\n点一下摆上台\n右键：改成${setKindOf(item.file) === "scene" ? "道具" : "场景"} / 在访达中显示 / 移到废纸篓`
                        : `${item.file}\n${new Date(item.mtime).toLocaleString()}\n右键：在访达中显示 / ${item.kind === "motion" ? "配镜头、表情、音乐 / 找回 / " : ""}移到废纸篓`,
                data: { name: item.name, file: item.file }
            },
            thumb,
            el("div", { cls: "name", textContent: item.name })
        );
        const m = item.extras ? itemMarks(item.extras) : [];
        if (m.length) {
            thumb.append(this.marks(m));
            node.append(this.marks(m));
        }
        this.dragSource(node, item.file, false, item.name);
        if (item.hasThumb) {
            const cached = this.thumbCache.get(this.thumbKey(item));
            if (cached !== undefined) this.setThumb(thumb, cached);
            else this.thumbObserver.observe(node);
        }
        node.addEventListener("click", () => void this.open(item));
        node.addEventListener("contextmenu", (e) => {
            e.preventDefault();
            this.openMenu(item, e.clientX, e.clientY);
        });
        return node;
    }

    // ---------- pictures, loaded as they scroll into view ----------

    private thumbKey(item: { kind: LibraryKind; file: string; mtime: number }): string {
        return `${item.kind}:${item.file}:${item.mtime}`;
    }

    private setThumb(thumb: HTMLElement, url: string | null): void {
        if (!url) return;
        thumb.textContent = "";
        thumb.style.backgroundImage = `url("${url}")`;
    }

    private onVisible(entries: IntersectionObserverEntry[]): void {
        for (const e of entries) {
            const node = e.target as HTMLElement;
            if (e.isIntersecting) this.thumbQueue.add(node);
            else this.thumbQueue.delete(node);
        }
        if (this.thumbQueue.size && !this.thumbTimer) this.thumbTimer = window.setTimeout(() => void this.loadThumbs(), 30);
    }

    /** A batch of the pictures in view; the rest follow while they stay in view */
    private async loadThumbs(): Promise<void> {
        const kind = this.kind;
        const nodes = [...this.thumbQueue].slice(0, 24);
        const byFile = new Map(this.items.map((i) => [i.file, i]));
        // an item's picture, or the picture a folder that is one dance shows (mtime 0: kept until the list changes)
        const batch = nodes
            .map((n) => {
                const item = byFile.get(n.dataset["file"] ?? "");
                if (item) return { node: n, rel: item.file, key: this.thumbKey(item) };
                const rel = n.dataset["thumb"];
                return rel ? { node: n, rel, key: `${kind}:${rel}:0` } : null;
            })
            .filter((x): x is { node: HTMLElement; rel: string; key: string } => !!x);
        for (const n of nodes) {
            this.thumbQueue.delete(n);
            this.thumbObserver.unobserve(n);
        }
        let urls: (string | null)[] = [];
        try {
            urls = batch.length ? await this.deps.api.thumbs(kind, batch.map((b) => b.rel)) : [];
        } catch {
            // the window is closing
        }
        this.thumbTimer = 0;
        if (kind !== this.kind) return;
        for (const [i, b] of batch.entries()) {
            const url = urls[i] ?? null;
            this.thumbCache.set(b.key, url);
            if (b.node.isConnected) this.setThumb(b.node.querySelector<HTMLElement>(".thumb")!, url);
        }
        while (this.thumbCache.size > THUMB_CACHE) this.thumbCache.delete(this.thumbCache.keys().next().value!);
        if (this.thumbQueue.size) this.thumbTimer = window.setTimeout(() => void this.loadThumbs(), 0);
    }

    // ---------- right-click menu ----------

    private openMenu(item: LibraryItem, x: number, y: number): void {
        const entries: [string, () => void][] = [];
        if (item.kind === "set") {
            entries.push(["摆上台", () => void this.open(item)]);
            const k = setKindOf(item.file);
            const other: SetKind = k === "scene" ? "prop" : "scene";
            entries.push([other === "scene" ? "改成场景（舞台、房间）" : "改成道具", () => void this.setKind(item, other)]);
        } else if (item.kind !== "shot") entries.push(["打开", () => void this.open(item)]);
        entries.push(["在访达中显示", () => this.deps.api.reveal(item.kind, item.file)]);
        if (item.kind === "motion") {
            entries.push(["配镜头、表情、音乐…", () => void this.attach({ rel: item.file, name: item.name })]);
            entries.push(["找回镜头、表情和音乐", () => void this.recover({ only: item.file }, item.name)]);
        }
        entries.push([
            "移到废纸篓…",
            () =>
                void this.deps.api.trash(item.kind, item.file).then((done) => {
                    if (done) void this.refresh();
                })
        ]);
        this.popMenu(entries, x, y);
    }

    /** A small menu at (x, y); `above`: its bottom there (a button's menu, near the window's bottom) */
    private popMenu(entries: [string, () => void][], x: number, y: number, above = false): HTMLElement {
        this.closeMenu();
        const menu = el(
            "div",
            { cls: "ctx-menu" },
            ...entries.map(([label, run]) => {
                const b = el("button", { textContent: label });
                b.addEventListener("click", () => {
                    this.closeMenu();
                    run();
                });
                return b;
            })
        );
        document.body.append(menu);
        const top = above ? y - menu.offsetHeight - 4 : y;
        menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - menu.offsetWidth - 6))}px`;
        menu.style.top = `${Math.max(4, Math.min(top, window.innerHeight - menu.offsetHeight - 6))}px`;
        this.menu = menu;
        return menu;
    }

    private closeMenu(): void {
        this.menu?.remove();
        this.menu = null;
    }

    // ---------- 找回镜头、表情和音乐 ----------

    /**
     * The motions of 动作 that lost their camera and music (or the one `only`): their original download is looked for in
     * 下载 / 桌面 / 文稿 (or a folder the user picks), and its camera and music are copied next to them.
     */
    async recover(opts: { only?: string; pick?: boolean }, name?: string): Promise<void> {
        if (this.recovering) {
            toast("还在找，等它找完");
            return;
        }
        this.recovering = true;
        this.addBtn.textContent = "…";
        if (!opts.pick) toast(name ? `正在找「${name}」原来的镜头、表情和音乐…` : "正在「下载」「桌面」「文稿」里找原来下载的舞蹈…文件多的话要等一会儿", 6000);
        let r: RecoverReport | { error: string } | null = null;
        try {
            r = await this.deps.api.recover(opts);
        } catch (e) {
            r = { error: e instanceof Error ? e.message : String(e) };
        } finally {
            this.recovering = false;
            this.addBtn.textContent = "＋";
        }
        if (!r) return; // no folder picked
        if ("error" in r) {
            toast(`没找成：${r.error}`, 5000);
            return;
        }
        const all = { camera: r.found.some((f) => f.camera), music: r.found.some((f) => f.music), face: r.found.some((f) => f.face) };
        toast(r.found.length ? `找回了 ${r.found.length} 个动作的${foundWhat(all)}` : "没有找回什么，详情在左上", 3000);
        this.showReport(r, name);
        if (this.kind === "motion") void this.refresh();
    }

    private showReport(r: RecoverReport, single?: string): void {
        const what = foundWhat;
        const where = r.searched.map((s) => `「${s}」`).join("");
        let head: string;
        if (single) head = r.found.length ? `找回了「${single}」的${what(r.found[0]!)}` : r.missing.length ? `没找到「${single}」原来的文件` : `「${single}」不用找：它已经有镜头和音乐了（或者只是一帧姿势）`;
        else if (r.found.length) head = `找回了 ${r.found.length} 个动作的${what({ camera: r.found.some((f) => f.camera), music: r.found.some((f) => f.music), face: r.found.some((f) => f.face) })}`;
        else if (r.missing.length) head = `在${where}里没找到原来的舞蹈文件`;
        else head = r.complete ? "动作里的舞蹈都已经有镜头和音乐了" : "动作里还没有要找镜头和音乐的舞蹈（一帧的姿势不算）";
        const close = el("button", { textContent: "×", title: "关掉" });
        close.addEventListener("click", () => {
            this.reportOpen = false;
            this.report.hidden = true;
        });
        const parts: (HTMLElement | false)[] = [el("div", { cls: "head" }, el("span", { textContent: head }), close)];
        if (r.found.length) {
            parts.push(
                el(
                    "ul",
                    {},
                    ...r.found.map((f) => {
                        const b = el(
                            "button",
                            { title: `点一下打开「${f.name}」，${what(f)}一起播` },
                            el("span", {}, el("span", { cls: "ok", textContent: "✓ " }), `「${f.name}」${what(f)}`),
                            el("span", { cls: "from", textContent: `来自 ${f.from}` })
                        );
                        b.addEventListener("click", () => void this.openRecovered(f));
                        return el("li", {}, b);
                    })
                )
            );
        }
        if (r.missing.length && !single) parts.push(el("div", { cls: "miss", textContent: `没找到 ${r.missing.length} 个：${nameList(r.missing.map((m) => m.name), 8)}` }));
        const tips: string[] = [];
        if (r.found.length) tips.push(`复制到了动作旁边，点一下就带着它们一起播；原来的文件都没动${r.complete ? `。另外 ${r.complete} 个本来就有` : ""}`);
        if (r.unreadable.length) tips.push(`${r.unreadable.map((u) => `「${u}」`).join("")}不让读：在 系统设置 → 隐私与安全性 → 文件和文件夹 里允许这个 app 访问，再找一次`);
        if (r.missing.length) {
            if (r.archives) tips.push(`${where}里有 ${r.archives} 个 .rar / .7z 压缩包，看不到里面：没找到的可能在里面，先解压再找一次`);
            tips.push("原来下载的文件可能已经删了；在别的地方的话，点上面「＋」→「找回镜头、表情和音乐（选一个文件夹找）…」，或者右键动作「配镜头、表情、音乐…」自己选");
        }
        if (r.capped) tips.push("文件太多，没找完：可以「选一个文件夹找…」只找放舞蹈的那个文件夹");
        for (const t of tips) parts.push(el("div", { cls: "tip", textContent: t }));
        this.report.replaceChildren(...parts.filter((p): p is HTMLElement => !!p));
        this.reportOpen = true;
        this.report.hidden = this.kind !== "motion";
        this.report.scrollTop = 0;
    }

    /** A motion the report lists, opened with what was found for it */
    private async openRecovered(f: RecoverReport["found"][number]): Promise<void> {
        const slash = f.motion.lastIndexOf("/");
        const listed = this.kind === "motion" ? this.items.find((i) => i.file === f.motion) : undefined;
        await this.open(listed ?? { kind: "motion", name: f.name, file: f.motion, folder: slash < 0 ? "" : f.motion.slice(0, slash), thumb: null, hasThumb: true, mtime: 0 });
    }

    // ---------- opening ----------

    /** A pose made for any model, put onto this one: what it lacks is reported, switches are left alone */
    private fit(pose: PoseData): { pose: PoseData; missingBones: string[]; missingMorphs: string[] } {
        const rig = this.deps.rig()!;
        const morphs = rig.morphNames.filter((n) => !rig.switchNames.has(n));
        return retargetPose(pose, rig.bones.map((b) => b.name), morphs);
    }

    private missingNote(bones: string[], morphs: string[]): string {
        const parts: string[] = [];
        if (bones.length) parts.push(`没有这些骨骼：${nameList(bones)}`);
        if (morphs.length) parts.push(`没有这些表情：${nameList(morphs)}`);
        return parts.length ? `（这个模型${parts.join("；")}，跳过了）` : "";
    }

    async open(item: LibraryItem): Promise<void> {
        if (item.kind === "shot") {
            this.deps.api.reveal("shot", item.file);
            return;
        }
        if (item.kind === "set") {
            await this.deps.sets.add(item.file);
            return;
        }
        if (item.kind === "combo") {
            if (this.busy) return;
            this.busy = true;
            try {
                await this.deps.combos.open(item.file, item.name);
                this.nameBox.value = item.name;
            } finally {
                this.busy = false;
            }
            void this.refresh();
            return;
        }
        const r = await this.deps.api.read(item.kind, item.file);
        if (!r) {
            toast(`「${item.name}」打不开（文件可能被移走了）`);
            void this.refresh();
            return;
        }
        if ("preset" in r) {
            this.applyPreset(item.name, r.preset);
            return;
        }
        const opened = await this.openFile(r as FileData);
        // a file from elsewhere has no picture: take one of how it looks on her, the first time (a camera moves no one)
        if (opened === true && !item.hasThumb && (item.kind === "pose" || item.kind === "motion")) this.thumbLater(item);
    }

    private thumbLater(item: LibraryItem): void {
        const kind = item.kind as "pose" | "motion";
        window.setTimeout(async () => {
            const png = await this.thumbnail();
            if (png && (await this.deps.api.thumb(kind, item.file, png)) && this.kind === kind) this.refreshSoon();
        }, 1500);
    }

    private applyPreset(name: string, raw: unknown): void {
        const p = (raw ?? {}) as Partial<PresetFile>;
        if (p.app !== "phrolova-workshop" || p.kind !== "preset" || !p.light) {
            toast(`「${name}」不是工坊的预设文件`);
            return;
        }
        const s = this.deps.settings;
        s.light = normalizeLight(p.light);
        if (p.render) s.render = normalizeRender(p.render);
        this.deps.save();
        this.deps.lookChanged();
        toast(`换上了预设「${name}」`);
    }

    /** A pose put into the editor (from a .vpd, or a .vmd that is one frame) */
    private openPose(name: string, pose: PoseData, note = "", quiet = false): void {
        const fitted = this.fit(pose);
        if (this.deps.timeline.fileMotion) this.deps.timeline.stopFileMotion();
        if (this.deps.timeline.playing) this.deps.timeline.pause();
        this.deps.editor.replace(fitted.pose, "file");
        if (this.kind === "pose") this.nameBox.value = name;
        this.say(`打开了姿势「${name}」${note}${this.missingNote(fitted.missingBones, fitted.missingMorphs)}`, 4200, quiet);
    }

    /** A toast, or (quiet) kept for whoever opens several files at once */
    private say(text: string, ms: number, quiet: boolean): void {
        if (quiet) this.note = text;
        else toast(text, ms);
    }

    /**
     * A pose or motion file, from the library or from anywhere (import), onto the selected person. True when it was
     * opened ("camera": a dance's camera). `quiet`: no toast (several files are opened at once; the camera and music
     * that came along are kept in `note`).
     */
    async openFile(f: FileData, quiet = false): Promise<boolean | "camera"> {
        const rig = this.deps.rig();
        this.note = "";
        if (!rig) {
            toast("先打开一个模型");
            return false;
        }
        if (this.busy) return false;
        this.busy = true;
        try {
            if (f.kind === "pose") {
                this.openPose(f.name, readPose(f.data, f.sidecar), "", quiet);
                return true;
            }
            const own = sidecarTimeline(f.sidecar);
            if (own) {
                // made here: the keyframes come back and can be edited
                const missingB = new Set<string>();
                const missingM = new Set<string>();
                const keys = own.keys.map((k) => {
                    const fitted = this.fit(k.pose);
                    fitted.missingBones.forEach((n) => missingB.add(n));
                    fitted.missingMorphs.forEach((n) => missingM.add(n));
                    return { ...k, pose: fitted.pose };
                });
                this.deps.timeline.stopFileMotion();
                if (this.deps.timeline.playing) this.deps.timeline.pause();
                this.deps.setTimeline({ ...own, keys });
                this.deps.setMotionName(f.name);
                if (this.kind === "motion") this.nameBox.value = f.name;
                this.deps.showTimeline();
                this.deps.timeline.selected = null;
                this.deps.timeline.seek(keys[0]!.frame);
                this.say(`打开了动作「${f.name}」，关键帧都在下面的时间轴上，可以接着改${this.missingNote([...missingB], [...missingM])}`, 4200, quiet);
                return true;
            }
            // made elsewhere (or edited elsewhere since): play it, scrub it, take a frame out of it
            const animation = await readMotion(this.deps.scene.scene, f.name, f.data);
            const content = motionContent(animation);
            if (content === "empty") {
                toast(`「${f.name}」里没有能让人动的内容（没有骨骼、表情和镜头）。`, 6000);
                return false;
            }
            if (content === "camera") return await this.openCamera(f, animation);
            if (content === "pose") {
                // poses are often shared as a .vmd of one frame: it goes to the editor like a .vpd
                this.openPose(f.name, animationPose(animation), "（这个 .vmd 只有一帧，是个姿势，可以直接改）", quiet);
                return true;
            }
            // only expressions while a body motion plays on her: they go on top of it
            const body = this.deps.timeline.fileMotion;
            if (faceOnly(animation) && body && !faceOnly(body.animation)) {
                const names = body.faces ?? [];
                const refs = body.faceRefs ?? [];
                const keep = names.map((n, i) => ({ n, ref: refs[i] })).filter((x) => x.n !== f.name);
                const merged = withFaces(body.name, body.animation, [animation]);
                await this.deps.timeline.openFileMotion({
                    ...body,
                    animation: merged,
                    faces: [...keep.map((x) => x.n), f.name],
                    faceRefs: [...keep.map((x) => x.ref ?? ""), f.ref ?? ""].filter((r) => r)
                });
                this.say(`「${f.name}」只有表情：叠在「${body.name}」上一起播${this.missingNote([], this.lacking(animation).morphs)}`, 4200, quiet);
                return true;
            }
            // a stage's or a prop's motion (its lights, a microphone): on the one it moves, not on her
            if (movesNoBody([...animation.boneTracks, ...animation.movableBoneTracks].map((t) => t.name))) {
                const said = await this.deps.sets.placeMotions([{ name: f.name, animation, kind: null, model: null, ref: f.ref ?? null }], null);
                this.deps.showTimeline();
                this.say(said ? `「${f.name}」是舞台或道具的动作：${said}` : `「${f.name}」是舞台或道具的动作`, 6000, quiet);
                return true;
            }
            const set = await this.openSet(f, animation);
            const played = set.faces.length ? withFaces(f.name, animation, set.faces.map((x) => x.animation)) : animation;
            this.deps.showTimeline();
            await this.deps.timeline.openFileMotion({
                name: f.name,
                animation: played,
                faces: set.faces.map((x) => x.name),
                ref: f.ref ?? null,
                faceRefs: set.faces.map((x) => x.ref),
                tweak: f.tweak ?? null
            });
            const lack = this.lacking(played);
            const came = set.opened.length ? `，一起打开了同一文件夹里的${set.opened.join("、")}（时间轴上可以关掉）` : "";
            const failed = set.failed.length ? `；${set.failed.join("、")}打不开，没放` : "";
            if (quiet) this.note = set.opened.length ? `一起打开了${set.opened.join("、")}` : "";
            else
                toast(
                    `正在播放「${f.name}」${came}${failed}${set.dropped}${set.stale}：这是别处做的动作，可以播放、拖动进度、「取出这一帧」来改${this.missingNote(lack.bones, lack.morphs)}`,
                    set.opened.length || set.stale || set.dropped ? 7000 : 5200
                );
            return true;
        } catch (e) {
            console.error("[工坊] 打开文件失败", e);
            toast(`「${f.name}」打不开：${e instanceof Error ? e.message : String(e)}`, 4200);
            return false;
        } finally {
            this.busy = false;
        }
    }

    /** The bones and expressions a motion moves that this model does not have */
    private lacking(a: MmdAnimation): { bones: string[]; morphs: string[] } {
        const rig = this.deps.rig();
        if (!rig) return { bones: [], morphs: [] };
        const names = new Set(rig.bones.map((b) => b.name));
        const morphs = new Set(rig.morphNames);
        return {
            bones: [...new Set([...a.boneTracks, ...a.movableBoneTracks].map((t) => t.name).filter((n) => !names.has(n)))],
            morphs: [...new Set(a.morphTracks.map((t) => t.name).filter((n) => !morphs.has(n)))]
        };
    }

    /** A camera file (only moves the camera): it becomes the stage's camera, the music in its folder comes too */
    private async openCamera(f: FileData, animation: MmdAnimation): Promise<"camera"> {
        const set = await this.openSet(f, null);
        this.deps.media.setCamera(f.name, animation, null);
        this.deps.showTimeline();
        const music = set.opened.length ? `，还有同一文件夹里的${set.opened.join("、")}` : "";
        const someone = this.deps.timeline.fileMotion ? "" : "。人物的舞蹈动作是另一个 .vmd，打开它就会一起播";
        toast(`换上了镜头「${f.name}」${music}：画面跟着镜头走，拖一下画面就退出${someone}`, 6000);
        return "camera";
    }

    /**
     * What came with a dance in its folder: face files (returned, to play on top), the camera and the music (onto the
     * stage; ones already there from the same file stay as they are, with their settings). `motion`: the dance, whose
     * own camera is used when the folder has none; the camera and music then belong to it (on the selected person),
     * and the ones that came with her dance before go, unless this one brought the same. A camera file opened on its
     * own (`motion` null) brings ones that belong to no dance.
     */
    private async openSet(
        f: FileData,
        motion: MmdAnimation | null
    ): Promise<{ faces: { name: string; ref: string; animation: MmdAnimation }[]; opened: string[]; failed: string[]; stale: string; dropped: string }> {
        const media = this.deps.media;
        const api = this.deps.api;
        const list = f.companions ?? [];
        const faces: { name: string; ref: string; animation: MmdAnimation }[] = [];
        const opened: string[] = [];
        const failed: string[] = [];
        const a = this.deps.cast.selected;
        const owner: MediaOwner | null = motion && a ? { actor: a.id, motion: motionKey(f) } : null;
        // what she danced before (a different dance): what came with it goes, unless this one brings the same file
        const before: MediaOwner | null = owner && a?.fileMotion && motionKey(a.fileMotion) !== owner.motion ? { actor: owner.actor, motion: motionKey(a.fileMotion) } : null;
        /** The same file already on the stage: it goes with this dance now, unless it is someone else's */
        const adopt = (kind: "camera" | "music", current: { owner: MediaOwner | null } | null): void => {
            if (owner && current && (!current.owner || current.owner.actor === owner.actor)) media.bind(kind, owner);
        };
        const read = async (c: StageCompanion): Promise<MmdAnimation | null> => {
            const data = await api.companion(c.ref);
            if (!data) return null;
            try {
                return await readMotion(this.deps.scene.scene, c.name, data);
            } catch {
                return null;
            }
        };
        for (const c of list.filter((x) => x.kind === "face")) {
            const a = await read(c);
            if (a && faceOnly(a)) {
                faces.push({ name: c.name, ref: c.ref, animation: a });
                opened.push(`表情「${c.name}」`);
            } else failed.push(`表情「${c.name}」`);
        }
        const camera = list.find((x) => x.kind === "camera");
        if (camera && media.camera?.ref === camera.ref) adopt("camera", media.camera);
        else if (camera) {
            const anim = await read(camera);
            if (anim && motionContent(anim) === "camera") {
                media.setCamera(camera.name, anim, camera.ref, owner);
                opened.push(`镜头「${camera.name}」`);
            } else failed.push(`镜头「${camera.name}」`);
        } else if (motion && motion.cameraTrack.frameNumbers.length > 0) {
            media.setCamera(`${f.name} 自带的镜头`, motion, null, owner);
            opened.push("它自带的镜头");
        }
        const music = list.find((x) => x.kind === "audio");
        if (music && media.music?.ref === music.ref) adopt("music", media.music);
        else if (music) {
            const data = await api.companion(music.ref);
            if (data && (await media.setMusic(music.name, music.ref, data, music.ext, owner))) opened.push(`音乐「${music.name}」`);
            else failed.push(`音乐「${music.name}」`);
        }
        const gone = before ? media.release(before) : [];
        if (before) this.deps.sets.release(before);
        const dropped = gone.length ? `；上一个动作带的${gone.map((k) => (k === "camera" ? "镜头" : "音乐")).join("和")}一起去掉了` : "";
        // what is on the stage from before and did not come with this one (opened on its own, or someone else's dance's)
        const kept: string[] = [];
        if (motion && media.camera && !sameMedia(media.camera.owner, owner)) kept.push(`镜头「${media.camera.name}」`);
        if (motion && media.music && !sameMedia(media.music.owner, owner)) kept.push(`音乐「${media.music.name}」`);
        const stale = kept.length ? `（${kept.join("和")}是之前打开的，不要的话在时间轴上点 ×）` : "";
        return { faces, opened, failed, stale, dropped };
    }

    // ---------- 配镜头/表情/音乐 ----------

    /**
     * Camera, face and music files picked by hand for a dance: one of 动作 (right-click, `target`), or the one playing on
     * the selected person (the timeline's button; with nothing playing, a camera and music go on the stage). A dance
     * downloaded into 动作 keeps them (copied next to it): it is opened again with them; otherwise they go on now.
     */
    async attach(target: { rel: string; name: string } | null): Promise<void> {
        const body = this.deps.timeline.fileMotion;
        const r = await this.deps.api.attach(target ? { rel: target.rel } : { ref: body?.ref ?? null });
        if (!r) return;
        if ("error" in r) {
            toast(`没配上：${r.error}`, 5000);
            return;
        }
        const WHY = { body: "是人物动作，不是镜头或表情", unknown: "不是镜头、表情或音乐文件", full: "放不下了（一个动作最多配 3 个表情）" } as const;
        const refused = r.rejected.map((x) => `「${x.name}」${WHY[x.why]}`).join("；");
        if (!r.companions.length) {
            toast(refused || "没有能配上的文件", 6000);
            return;
        }
        const kinds = (list: StageCompanion[]): string => {
            const words = [list.some((c) => c.kind === "camera") && "镜头", list.some((c) => c.kind === "face") && "表情", list.some((c) => c.kind === "audio") && "音乐"].filter(Boolean) as string[];
            return words.length > 1 ? `${words.slice(0, -1).join("、")}和${words[words.length - 1]}` : (words[0] ?? "");
        };
        const tail = refused ? `（${refused}）` : "";
        if (r.saved && r.rel) {
            // kept with it: open it again, as it will open from now on
            const slash = r.rel.lastIndexOf("/");
            const listed = this.kind === "motion" ? this.items.find((i) => i.file === r.rel) : undefined;
            const item: LibraryItem = listed ?? { kind: "motion", name: r.motion ?? "", file: r.rel, folder: slash < 0 ? "" : r.rel.slice(0, slash), thumb: null, hasThumb: true, mtime: 0 };
            await this.open(item);
            toast(`给「${r.motion}」配上了${kinds(r.companions)}，复制到了它旁边：以后打开它会一起来${tail}`, 6000);
            if (this.kind === "motion") void this.refresh();
            return;
        }
        // for now: onto the stage
        const a = this.deps.cast.selected;
        const dance = target ? null : body;
        const owner: MediaOwner | null = dance && a ? { actor: a.id, motion: motionKey(dance) } : null;
        const read = async (c: StageCompanion): Promise<MmdAnimation | null> => {
            const data = await this.deps.api.companion(c.ref);
            if (!data) return null;
            try {
                return await readMotion(this.deps.scene.scene, c.name, data);
            } catch {
                return null;
            }
        };
        const done: StageCompanion[] = [];
        const failed: string[] = [];
        const faces: { name: string; ref: string; animation: MmdAnimation }[] = [];
        for (const c of r.companions) {
            if (c.kind === "face") {
                if (!dance || faceOnly(dance.animation)) {
                    failed.push(`表情「${c.name}」要叠在舞蹈上：先打开一个舞蹈动作`);
                    continue;
                }
                const anim = await read(c);
                if (anim && faceOnly(anim)) {
                    faces.push({ name: c.name, ref: c.ref, animation: anim });
                    done.push(c);
                } else failed.push(`表情「${c.name}」打不开`);
            } else if (c.kind === "camera") {
                const anim = await read(c);
                if (anim && motionContent(anim) === "camera") {
                    this.deps.media.setCamera(c.name, anim, c.ref, owner);
                    done.push(c);
                } else failed.push(`镜头「${c.name}」打不开`);
            } else {
                const data = await this.deps.api.companion(c.ref);
                if (data && (await this.deps.media.setMusic(c.name, c.ref, data, c.ext, owner))) done.push(c);
                else failed.push(`音乐「${c.name}」放不了（文件太大，或者不是能放的格式）`);
            }
        }
        if (dance && faces.length) {
            const names = dance.faces ?? [];
            const refs = dance.faceRefs ?? [];
            const keep = names.map((n, i) => ({ n, ref: refs[i] })).filter((x) => !faces.some((f) => f.name === x.n));
            await this.deps.timeline.openFileMotion({
                ...dance,
                animation: withFaces(dance.name, dance.animation, faces.map((f) => f.animation)),
                faces: [...keep.map((x) => x.n), ...faces.map((f) => f.name)],
                faceRefs: [...keep.map((x) => x.ref ?? ""), ...faces.map((f) => f.ref)].filter((x) => x)
            });
        }
        this.deps.showTimeline();
        const lack = faces.length ? this.missingNote([], faces.flatMap((f) => this.lacking(f.animation).morphs)) : "";
        const problems = [...failed, ...(refused ? [refused] : [])].join("；");
        if (!done.length) {
            toast(problems || "没有能配上的文件", 6000);
            return;
        }
        const where = dance ? `给「${dance.name}」配上了` : "换上了";
        const keep = r.motion && !r.saved ? "（这个动作不在工坊的动作库里，或是工坊里做的，只配这一次）" : "";
        toast(`${where}${kinds(done)}${keep}${lack}${problems ? `；${problems}` : ""}`, 6500);
    }

    async importFile(): Promise<void> {
        const f = await this.deps.api.importFile();
        if (f) await this.openFile(f as FileData);
    }

    // ---------- saving ----------

    private disarm(): void {
        this.armed = null;
        this.saveBtn.textContent = SAVE_LABEL[this.kind].button;
        this.saveBtn.classList.remove("warn");
    }

    private defaultName(): string {
        if (this.kind === "motion") return this.deps.motionName() ?? "动作";
        return this.kind === "pose" ? "姿势" : "预设";
    }

    async saveCurrent(): Promise<void> {
        const kind = this.kind;
        if (kind === "shot") {
            await this.deps.screenshot();
            return;
        }
        if (kind === "set") {
            await this.addSets(this.setFolderKind());
            return;
        }
        const rig = this.deps.rig();
        if (!rig && kind !== "preset") {
            toast("先打开一个模型");
            return;
        }
        if (kind === "motion" && !this.deps.timelineData().keys.length) {
            toast("时间轴上还没有关键帧：先摆好姿势，在底部点「打关键帧」");
            this.deps.showTimeline();
            return;
        }
        const typed = this.nameBox.value.trim() || this.defaultName();
        // a name that is taken: the first click asks, the second overwrites
        const now = Date.now();
        const confirmed = this.armed && this.armed.kind === kind && this.armed.name === typed && now < this.armed.until;
        if (!confirmed && (await this.deps.api.exists(kind, typed))) {
            this.armed = { kind, name: typed, until: now + 5000 };
            this.saveBtn.textContent = "覆盖？";
            this.saveBtn.classList.add("warn");
            toast(`「${typed}」已经有了：再点一次就覆盖它；想留着旧的就换个名字`, 4200);
            window.setTimeout(() => {
                if (this.armed && Date.now() >= this.armed.until) this.disarm();
            }, 5100);
            return;
        }
        this.disarm();
        const modelName = rig?.loaded.info.name ?? "";
        let result: { name: string } | { error: string };
        let skipped: string[] = [];
        let note = "";
        if (kind === "combo") {
            const r = await this.deps.combos.save(typed, !!confirmed, () => this.thumbnail());
            if ("note" in r) note = r.note;
            result = r;
        } else if (kind === "preset") {
            const preset: PresetFile = { app: "phrolova-workshop", version: 1, kind: "preset", light: { ...this.deps.settings.light }, render: structuredClone(this.deps.settings.render) };
            result = await this.deps.api.write("preset", typed, new TextEncoder().encode(JSON.stringify(preset, null, 2)), { overwrite: !!confirmed });
        } else {
            const thumb = await this.thumbnail();
            if (kind === "pose") {
                const file = poseFile(clonePose(this.deps.editor.pose), modelName);
                skipped = file.skipped;
                result = await this.deps.api.write("pose", typed, file.data, { sidecar: file.sidecar, thumb, overwrite: !!confirmed });
            } else {
                const file = motionFile(this.deps.timelineData(), modelName);
                skipped = file.skipped;
                result = await this.deps.api.write("motion", typed, file.data, { sidecar: file.sidecar, thumb, overwrite: !!confirmed });
                if ("name" in result) this.deps.setMotionName(result.name);
            }
        }
        if ("error" in result) {
            toast(`没存上：${result.error}`, 4200);
            return;
        }
        this.nameBox.value = result.name;
        const extra = skipped.length ? `（${nameList(skipped)} 的名字 MMD 文件存不下，记在旁边的 .json 里，在工坊里打开不会丢）` : note;
        toast(`存好了：${SAVE_LABEL_SHORT[kind]}「${result.name}」${extra}`, extra ? 5200 : 2600);
        // saved right in 姿势 / 动作: show that folder so the new one is in view, on top
        if (this.folder[kind]) await this.goTo("");
        else await this.refresh();
    }

    /** A small picture of the view for the library */
    async thumbnail(): Promise<Uint8Array | undefined> {
        try {
            const blob = await this.deps.scene.screenshot(1, 320);
            return new Uint8Array(await blob.arrayBuffer());
        } catch {
            return undefined;
        }
    }
}

const SAVE_LABEL_SHORT: Record<LibraryKind, string> = { pose: "姿势", motion: "动作", combo: "组合", preset: "预设", shot: "截图", set: "场景道具" };

/** Marks on a motion: what opens with it */
function itemMarks(x: NonNullable<LibraryItem["extras"]>): string[] {
    const out: string[] = [];
    if (x.camera) out.push("镜头");
    if (x.music) out.push("音乐");
    if (x.faces) out.push(x.faces > 1 ? `表情×${x.faces}` : "表情");
    if (x.tweak) out.push("调整");
    return out;
}

/** Marks on a folder that is one dance */
function bundleMarks(b: BundleInfo): string[] {
    const out: string[] = [];
    if (b.people > 1) out.push(`${b.people} 人`);
    if (b.camera) out.push("镜头");
    if (b.music) out.push("音乐");
    if (b.faces) out.push("表情");
    if (b.sets) out.push(`场景/道具 ${b.sets}`);
    return out;
}
