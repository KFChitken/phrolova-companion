// The left sidebar: what is saved in ~/Documents/弗洛洛工坊/ (poses, motions, light + render presets, screenshots).
// Click to open, right-click to show in Finder or move to the Trash; the box at the bottom saves the current one
// under a name. Poses and motions are MMD files, so .vpd / .vmd made elsewhere open too (「打开 .vpd / .vmd…」), and
// a downloaded folder dropped into 姿势 / 动作 shows up as it is, under its folder's name. A dance opens with what came
// with it in its folder: the camera, a face / lip-sync file (played on top) and the music.
import type { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";

import type { CompanionApi } from "../../../preload/index";
import { clonePose, type PoseData } from "../../../shared/pose";
import { retargetPose } from "../../../shared/poseMap";
import type { TimelineData } from "../../../shared/timeline";
import {
    type LibraryItem,
    type LibraryKind,
    normalizeLight,
    normalizeRender,
    type PresetFile,
    type StageCompanion,
    type WorkshopSettings
} from "../../../shared/workshop";
import type { PoseEditor } from "./editor";
import { animationPose, faceOnly, motionContent, motionFile, poseFile, readMotion, readPose, sidecarTimeline, withFaces } from "./files";
import type { StageMedia } from "./media";
import type { Rig } from "./rig";
import type { WorkshopScene } from "./scene";
import type { TimelineUi } from "./timelineUi";
import { el, toast } from "./ui";

type WorkshopApi = CompanionApi["workshop"];
type FileData = { kind: "pose" | "motion"; name: string; data: Uint8Array; sidecar: Record<string, unknown> | null; companions?: StageCompanion[] };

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
}

const SAVE_LABEL: Record<LibraryKind, { placeholder: string; button: string; empty: string }> = {
    pose: { placeholder: "姿势名字", button: "存姿势", empty: "还没有存过姿势。摆好之后在下面起个名字点「存姿势」。" },
    motion: { placeholder: "动作名字", button: "存动作", empty: "还没有存过动作。在底部时间轴打几个关键帧，再在下面点「存动作」。" },
    preset: { placeholder: "预设名字", button: "存灯光+渲染", empty: "还没有自己的预设。调好灯光和渲染后在下面存一个。" },
    shot: { placeholder: "", button: "截图", empty: "还没有截图。" }
};
const ICON: Record<LibraryKind, string> = { pose: "🧍", motion: "🎞", preset: "💡", shot: "🖼" };

/** First few names of a list, for a toast */
export function nameList(names: string[], max = 6): string {
    const shown = names.slice(0, max).join("、");
    return names.length > max ? `${shown} 等 ${names.length} 个` : shown;
}

export class Library {
    kind: LibraryKind = "pose";
    items: LibraryItem[] = [];
    private list = document.getElementById("lib-items")!;
    private nameBox = document.getElementById("lib-name") as HTMLInputElement;
    private saveBtn = document.getElementById("lib-save-btn") as HTMLButtonElement;
    private menu: HTMLElement | null = null;
    private armed: { kind: LibraryKind; name: string; until: number } | null = null;
    private refreshTimer = 0;
    private busy = false;

    constructor(private deps: LibraryDeps) {
        for (const b of Array.from(document.querySelectorAll<HTMLButtonElement>("#lib-tabs button"))) {
            b.addEventListener("click", () => this.show(b.dataset["kind"] as LibraryKind));
        }
        this.saveBtn.addEventListener("click", () => void this.saveCurrent());
        this.nameBox.addEventListener("keydown", (e) => {
            if (e.key === "Enter") void this.saveCurrent();
        });
        this.nameBox.addEventListener("input", () => this.disarm());
        document.getElementById("lib-import")!.addEventListener("click", () => void this.importFile());
        document.getElementById("lib-reveal")!.addEventListener("click", () => deps.api.reveal(this.kind));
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
        this.nameBox.hidden = kind === "shot";
        this.disarm();
        const motionName = this.deps.motionName();
        if (kind === "motion" && motionName && !this.nameBox.value) this.nameBox.value = motionName;
        void this.refresh();
    }

    private refreshSoon(): void {
        window.clearTimeout(this.refreshTimer);
        this.refreshTimer = window.setTimeout(() => void this.refresh(), 200);
    }

    async refresh(): Promise<void> {
        const kind = this.kind;
        const items = await this.deps.api.list(kind);
        if (kind !== this.kind) return;
        this.items = items;
        if (!items.length) {
            this.list.replaceChildren(el("div", { cls: "lib-empty", textContent: SAVE_LABEL[kind].empty }));
            return;
        }
        // items come sorted: loose files first, then each folder's (a download dropped in) under its name
        const nodes: HTMLElement[] = [];
        let folder = "";
        for (const item of items) {
            if (item.folder && item.folder !== folder) {
                folder = item.folder;
                nodes.push(el("div", { cls: "lib-folder", textContent: `📁 ${folder}`, title: folder }));
            }
            nodes.push(this.itemNode(item));
        }
        this.list.replaceChildren(...nodes);
    }

    private itemNode(item: LibraryItem): HTMLElement {
        const thumb = el("div", { cls: "thumb", textContent: item.thumb ? "" : ICON[item.kind] });
        if (item.thumb) thumb.style.backgroundImage = `url("${item.thumb}")`;
        const node = el(
            "div",
            { cls: "lib-item", title: `${item.file}\n${new Date(item.mtime).toLocaleString()}\n右键：在访达中显示 / 移到废纸篓`, data: { name: item.name, file: item.file } },
            thumb,
            el("div", { cls: "name", textContent: item.name })
        );
        node.addEventListener("click", () => void this.open(item));
        node.addEventListener("contextmenu", (e) => {
            e.preventDefault();
            this.openMenu(item, e.clientX, e.clientY);
        });
        return node;
    }

    // ---------- right-click menu ----------

    private openMenu(item: LibraryItem, x: number, y: number): void {
        this.closeMenu();
        const entry = (label: string, run: () => void): HTMLElement => {
            const b = el("button", { textContent: label });
            b.addEventListener("click", () => {
                this.closeMenu();
                run();
            });
            return b;
        };
        const menu = el(
            "div",
            { cls: "ctx-menu" },
            ...(item.kind === "shot" ? [] : [entry("打开", () => void this.open(item))]),
            entry("在访达中显示", () => this.deps.api.reveal(item.kind, item.file)),
            entry("移到废纸篓…", () => void this.deps.api.trash(item.kind, item.file).then((done) => {
                if (done) void this.refresh();
            }))
        );
        menu.style.left = `${Math.min(x, window.innerWidth - 170)}px`;
        menu.style.top = `${Math.min(y, window.innerHeight - 110)}px`;
        document.body.append(menu);
        this.menu = menu;
    }

    private closeMenu(): void {
        this.menu?.remove();
        this.menu = null;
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
        if (opened === true && !item.thumb && (item.kind === "pose" || item.kind === "motion")) this.thumbLater(item);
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
    private openPose(name: string, pose: PoseData, note = ""): void {
        const fitted = this.fit(pose);
        if (this.deps.timeline.fileMotion) this.deps.timeline.stopFileMotion();
        if (this.deps.timeline.playing) this.deps.timeline.pause();
        this.deps.editor.replace(fitted.pose, "file");
        if (this.kind === "pose") this.nameBox.value = name;
        toast(`打开了姿势「${name}」${note}${this.missingNote(fitted.missingBones, fitted.missingMorphs)}`, 4200);
    }

    /** A pose or motion file, from the library or from anywhere (import). True when it was opened ("camera": a dance's camera). */
    async openFile(f: FileData): Promise<boolean | "camera"> {
        const rig = this.deps.rig();
        if (!rig) {
            toast("先打开一个模型");
            return false;
        }
        if (this.busy) return false;
        this.busy = true;
        try {
            if (f.kind === "pose") {
                this.openPose(f.name, readPose(f.data, f.sidecar));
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
                toast(`打开了动作「${f.name}」，关键帧都在下面的时间轴上，可以接着改${this.missingNote([...missingB], [...missingM])}`, 4200);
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
                this.openPose(f.name, animationPose(animation), "（这个 .vmd 只有一帧，是个姿势，可以直接改）");
                return true;
            }
            // only expressions while a body motion plays on her: they go on top of it
            const body = this.deps.timeline.fileMotion;
            if (faceOnly(animation) && body && !faceOnly(body.animation)) {
                const faces = [...(body.faces ?? []).filter((n) => n !== f.name), f.name];
                const merged = withFaces(body.name, body.animation, [animation]);
                await this.deps.timeline.openFileMotion(body.name, merged, faces);
                toast(`「${f.name}」只有表情：叠在「${body.name}」上一起播${this.missingNote([], this.lacking(animation).morphs)}`, 4200);
                return true;
            }
            const set = await this.openSet(f, animation);
            const played = set.faces.length ? withFaces(f.name, animation, set.faces.map((x) => x.animation)) : animation;
            this.deps.showTimeline();
            await this.deps.timeline.openFileMotion(
                f.name,
                played,
                set.faces.map((x) => x.name)
            );
            const lack = this.lacking(played);
            const came = set.opened.length ? `，一起打开了同一文件夹里的${set.opened.join("、")}（时间轴上可以关掉）` : "";
            const failed = set.failed.length ? `；${set.failed.join("、")}打不开，没放` : "";
            toast(
                `正在播放「${f.name}」${came}${failed}${set.stale}：这是别处做的动作，可以播放、拖动进度、「取出这一帧」来改${this.missingNote(lack.bones, lack.morphs)}`,
                set.opened.length || set.stale ? 7000 : 5200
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
     * own camera is used when the folder has none.
     */
    private async openSet(
        f: FileData,
        motion: MmdAnimation | null
    ): Promise<{ faces: { name: string; animation: MmdAnimation }[]; opened: string[]; failed: string[]; stale: string }> {
        const media = this.deps.media;
        const api = this.deps.api;
        const list = f.companions ?? [];
        const faces: { name: string; animation: MmdAnimation }[] = [];
        const opened: string[] = [];
        const failed: string[] = [];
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
                faces.push({ name: c.name, animation: a });
                opened.push(`表情「${c.name}」`);
            } else failed.push(`表情「${c.name}」`);
        }
        const camera = list.find((x) => x.kind === "camera");
        if (camera && media.camera?.ref !== camera.ref) {
            const a = await read(camera);
            if (a && motionContent(a) === "camera") {
                media.setCamera(camera.name, a, camera.ref);
                opened.push(`镜头「${camera.name}」`);
            } else failed.push(`镜头「${camera.name}」`);
        } else if (!camera && motion && motion.cameraTrack.frameNumbers.length > 0) {
            media.setCamera(`${f.name} 自带的镜头`, motion, null);
            opened.push("它自带的镜头");
        }
        const music = list.find((x) => x.kind === "audio");
        if (music && media.music?.ref !== music.ref) {
            const data = await api.companion(music.ref);
            if (data && (await media.setMusic(music.name, music.ref, data, music.ext))) opened.push(`音乐「${music.name}」`);
            else failed.push(`音乐「${music.name}」`);
        }
        // what is on the stage from before and did not come with this one
        const kept: string[] = [];
        if (motion && media.camera && !camera && !motion.cameraTrack.frameNumbers.length) kept.push(`镜头「${media.camera.name}」`);
        if (motion && media.music && !music) kept.push(`音乐「${media.music.name}」`);
        const stale = kept.length ? `（${kept.join("和")}是之前打开的，不要的话在时间轴上点 ×）` : "";
        return { faces, opened, failed, stale };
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
        if (kind === "preset") {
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
        const extra = skipped.length ? `（${nameList(skipped)} 的名字 MMD 文件存不下，记在旁边的 .json 里，在工坊里打开不会丢）` : "";
        toast(`存好了：${SAVE_LABEL_SHORT[kind]}「${result.name}」${extra}`, extra ? 5200 : 2600);
        await this.refresh();
    }

    /** A small picture of the view for the library */
    private async thumbnail(): Promise<Uint8Array | undefined> {
        try {
            const blob = await this.deps.scene.screenshot(1, 320);
            return new Uint8Array(await blob.arrayBuffer());
        } catch {
            return undefined;
        }
    }
}

const SAVE_LABEL_SHORT: Record<LibraryKind, string> = { pose: "姿势", motion: "动作", preset: "预设", shot: "截图" };
