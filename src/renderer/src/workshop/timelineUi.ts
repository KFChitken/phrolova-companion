// The bottom timeline: keyframes of the motion being made, transitions between them, play / pause / loop / speed,
// and playing motions opened from files (those only play, pause, scrub and hand a frame over to be edited).
// With several people on the stage each gets a row: her own keyframes or the motion opened on her. One playhead and
// one ▶ play them all together; the buttons (打关键帧, 过渡, 循环...) work on the selected one's row.
// While a motion plays the MMD runtime moves them (physics included); when it stops, the pose at the playhead goes
// back to the editor, so what you see is what you edit.
import type { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";

import { DEFAULT_EASE, EASES, type Ease } from "../../../shared/curves";
import { clonePose, type PoseData } from "../../../shared/pose";
import { emptyTimeline, endFrame, FPS, poseAt, SPEEDS, sortKeys, type TimelineData } from "../../../shared/timeline";
import type { Actor, FileMotion } from "./cast";
import type { PoseEditor } from "./editor";
import { timelineAnimation } from "./files";
import type { WorkshopScene } from "./scene";
import { el, toast } from "./ui";

export interface TimelineDeps {
    scene: WorkshopScene;
    /** Everyone on the stage, in order */
    actors: () => readonly Actor[];
    selected: () => Actor | null;
    select: (a: Actor) => void;
    name: (a: Actor) => string;
    editor: PoseEditor;
    setTimeline: (a: Actor, t: TimelineData) => void;
    /** Show a pose on someone (the selected one: in the editor) */
    showPose: (a: Actor, pose: PoseData) => void;
}

export class TimelineUi {
    /** Where the playhead is, in frames */
    frame = 0;
    selected: number | null = null;
    private playingNow = false;
    private track = document.getElementById("tl-track")!;
    private labels = document.getElementById("tl-labels")!;
    private keysBox = document.getElementById("tl-keys")!;
    private ruler = document.getElementById("tl-ruler")!;
    private head = document.getElementById("tl-head")!;
    private playBtn = document.getElementById("tl-play") as HTMLButtonElement;
    private keyBtn = document.getElementById("tl-key") as HTMLButtonElement;
    private delBtn = document.getElementById("tl-del") as HTMLButtonElement;
    private easeSel = document.getElementById("tl-ease") as HTMLSelectElement;
    private loopBox = document.getElementById("tl-loop") as HTMLInputElement;
    private speedSel = document.getElementById("tl-speed") as HTMLSelectElement;
    private frameLabel = document.getElementById("tl-frame")!;
    private takeBtn = document.getElementById("tl-take") as HTMLButtonElement;
    private clearBtn = document.getElementById("tl-clear") as HTMLButtonElement;
    private clearArmed = 0;

    constructor(private deps: TimelineDeps) {
        for (const e of EASES) this.easeSel.append(el("option", { value: e.id, textContent: e.label }));
        for (const s of SPEEDS) this.speedSel.append(el("option", { value: String(s), textContent: `${s}×` }));
        this.playBtn.addEventListener("click", () => this.toggle());
        this.keyBtn.addEventListener("click", () => this.addKey());
        this.delBtn.addEventListener("click", () => this.deleteKey());
        this.easeSel.addEventListener("change", () => this.setEase(this.easeSel.value as Ease));
        this.loopBox.addEventListener("change", () => this.edit((t) => (t.loop = this.loopBox.checked)));
        this.speedSel.addEventListener("change", () => {
            this.edit((t) => (t.speed = Number(this.speedSel.value)));
            this.deps.scene.runtime.timeScale = Number(this.speedSel.value);
        });
        this.takeBtn.addEventListener("click", () => this.takeFrame());
        this.clearBtn.addEventListener("click", () => this.clear());
        this.track.addEventListener("pointerdown", (e) => this.scrubStart(e));
        window.addEventListener("resize", () => this.render());
        deps.scene.scene.onAfterRenderObservable.add(() => this.tick());
        this.render();
    }

    get playing(): boolean {
        return this.playingNow;
    }

    /** The motion opened from a file on the selected person */
    get fileMotion(): FileMotion | null {
        return this.deps.selected()?.fileMotion ?? null;
    }

    private get t(): TimelineData {
        return this.deps.selected()?.member.timeline ?? emptyTimeline();
    }

    private edit(change: (t: TimelineData) => void): void {
        const a = this.deps.selected();
        if (!a) return;
        const next: TimelineData = { ...this.t, keys: this.t.keys.map((k) => ({ ...k })) };
        change(next);
        next.keys = sortKeys(next.keys);
        this.deps.setTimeline(a, next);
        this.render();
    }

    /** How long someone's part is, in frames (0: she has nothing to play) */
    private lengthOf(a: Actor): number {
        if (a.fileMotion) return a.fileMotion.animation.endFrame;
        return a.member.timeline.keys.length ? endFrame(a.member.timeline) : 0;
    }

    /** Frames shown across the track */
    span(): number {
        const end = Math.max(0, ...this.deps.actors().map((a) => this.lengthOf(a)));
        return Math.max(FPS * 5, Math.ceil((end + FPS) / FPS) * FPS);
    }

    private x(frame: number): number {
        return (frame / this.span()) * this.track.clientWidth;
    }

    private frameAt(clientX: number): number {
        const r = this.track.getBoundingClientRect();
        return Math.max(0, Math.round(((clientX - r.left) / Math.max(1, r.width)) * this.span()));
    }

    // ---------- drawing ----------

    render(): void {
        const span = this.span();
        this.ruler.replaceChildren();
        const step = span > FPS * 40 ? FPS * 10 : span > FPS * 12 ? FPS * 2 : FPS;
        for (let f = 0; f <= span; f += step) {
            this.ruler.append(el("div", { cls: "tick", style: `left:${this.x(f)}px`, textContent: `${f / FPS}s` }));
        }
        const actors = this.deps.actors();
        const sel = this.deps.selected();
        const many = actors.length > 1;
        this.keysBox.replaceChildren();
        this.labels.replaceChildren();
        this.labels.hidden = !many;
        const rows = many ? actors : sel ? [sel] : [];
        rows.forEach((a, i) => {
            const row = el("div", { cls: `tl-row${many && a === sel ? " sel" : ""}`, style: `top:${(i * 100) / rows.length}%;height:${100 / rows.length}%`, data: { actor: String(a.id) } });
            this.keysBox.append(row);
            this.row(row, a, a === sel);
            if (many) {
                const what = a.fileMotion ? a.fileMotion.name : a.member.timeline.keys.length ? `关键帧 ${a.member.timeline.keys.length} 个` : "没有动作";
                const label = el(
                    "div",
                    { cls: `tl-label${a === sel ? " sel" : ""}`, title: "点这里选她", data: { actor: String(a.id) } },
                    el("span", { cls: "dot", style: `background:${a.color}` }),
                    el("span", { cls: "who", textContent: this.deps.name(a) }),
                    el("span", { cls: "what", textContent: ` · ${what}` })
                );
                label.addEventListener("click", () => this.deps.select(a));
                this.labels.append(label);
            }
        });
        const file = sel?.fileMotion ?? null;
        const keys = sortKeys(this.t.keys);
        const selKey = keys.find((k) => k.frame === this.selected);
        this.delBtn.disabled = !selKey || !!file;
        this.keyBtn.disabled = !sel?.rig || !!file || this.playingNow;
        this.keyBtn.textContent = many && sel ? `打关键帧（${this.deps.name(sel)}）` : "打关键帧";
        this.easeSel.disabled = !selKey || selKey === keys[0] || !!file;
        this.easeSel.value = selKey?.ease ?? DEFAULT_EASE;
        this.loopBox.checked = this.t.loop;
        this.loopBox.disabled = !!file;
        this.speedSel.value = String(this.t.speed);
        this.takeBtn.disabled = !file && !this.playingNow;
        this.playBtn.textContent = this.playingNow ? "❚❚" : "▶";
        this.playBtn.title = many ? "大家一起播放 / 暂停（空格）" : "播放 / 暂停（空格）";
        this.playBtn.disabled = !actors.some((a) => a.rig && (a.fileMotion || a.member.timeline.keys.length >= 2));
        this.drawHead();
    }

    /** One person's row: the selected one's keyframes can be dragged; the others' are shown */
    private row(row: HTMLElement, a: Actor, editable: boolean): void {
        const file = a.fileMotion;
        if (file) {
            row.append(el("div", { cls: "tl-file", style: `width:${this.x(file.animation.endFrame)}px`, textContent: `打开的动作「${file.name}」（只能播放）` }));
            if (editable && this.deps.actors().length === 1) {
                row.append(el("div", { cls: "tl-hint", textContent: `正在播放打开的动作「${file.name}」：可以播放、暂停、拖进度，「取出这一帧」后接着改。` }));
            }
            return;
        }
        const t = a.member.timeline;
        const keys = sortKeys(t.keys);
        if (!keys.length) {
            row.append(
                el("div", {
                    cls: "tl-hint",
                    textContent: editable ? "还没有关键帧：摆好姿势后点「打关键帧」，挪动红线再摆下一个。" : "没有动作：一直保持现在的姿势"
                })
            );
            return;
        }
        const easeLabel = (id: Ease): string => EASES.find((e) => e.id === id)?.label ?? "";
        for (let i = 1; i < keys.length; i++) this.segment(row, keys[i - 1]!.frame, keys[i]!.frame, editable ? easeLabel(keys[i]!.ease) : "");
        if (t.loop && keys.length >= 2) {
            const end = endFrame(t);
            this.segment(row, keys[keys.length - 1]!.frame, end, editable ? "回到开头" : "");
            row.append(el("div", { cls: "key loop-end", style: `left:${this.x(end)}px`, title: "循环：回到第一个关键帧" }));
        }
        for (const k of keys) {
            if (!editable) {
                row.append(el("div", { cls: "key ghost", style: `left:${this.x(k.frame)}px` }));
                continue;
            }
            const node = el("div", { cls: `key${k.frame === this.selected ? " sel" : ""}`, style: `left:${this.x(k.frame)}px`, title: `第 ${k.frame} 帧（拖动改时间）` });
            node.dataset["frame"] = String(k.frame);
            node.addEventListener("pointerdown", (e) => this.keyDown(e, k.frame));
            row.append(node);
        }
    }

    private segment(row: HTMLElement, a: number, b: number, label: string): void {
        row.append(el("div", { cls: "seg", style: `left:${this.x(a)}px;width:${this.x(b) - this.x(a)}px` }));
        if (label && this.x(b) - this.x(a) > 50) row.append(el("div", { cls: "seg-label", style: `left:${(this.x(a) + this.x(b)) / 2}px`, textContent: label }));
    }

    private drawHead(): void {
        this.head.style.left = `${this.x(this.frame)}px`;
        const total = Math.max(0, ...this.deps.actors().map((a) => this.lengthOf(a)));
        this.frameLabel.textContent = `第 ${Math.round(this.frame)} 帧 · ${(this.frame / FPS).toFixed(2)} 秒 / 共 ${(total / FPS).toFixed(1)} 秒`;
    }

    // ---------- editing keyframes ----------

    /** 「打关键帧」: the pose now becomes the selected one's keyframe at the playhead (replacing one that is there) */
    addKey(): void {
        if (this.fileMotion || this.playingNow || !this.deps.selected()?.rig) return;
        const frame = Math.round(this.frame);
        const pose = clonePose(this.deps.editor.pose);
        this.edit((t) => {
            const existing = t.keys.find((k) => k.frame === frame);
            if (existing) existing.pose = pose;
            else t.keys.push({ frame, pose, ease: DEFAULT_EASE });
        });
        this.selected = frame;
        // suggest the next one a second later
        const keys = sortKeys(this.t.keys);
        if (keys[keys.length - 1]!.frame === frame) this.frame = frame + FPS;
        this.render();
        toast(`第 ${frame} 帧记下了`);
    }

    deleteKey(): void {
        if (this.selected === null) return;
        const frame = this.selected;
        this.edit((t) => (t.keys = t.keys.filter((k) => k.frame !== frame)));
        this.selected = null;
        this.render();
    }

    private setEase(ease: Ease): void {
        const frame = this.selected;
        if (frame === null) return;
        this.edit((t) => {
            const k = t.keys.find((x) => x.frame === frame);
            if (k) k.ease = ease;
        });
    }

    private keyDown(e: PointerEvent, frame: number): void {
        e.stopPropagation();
        e.preventDefault();
        if (this.playingNow) this.pause();
        this.selected = frame;
        this.seek(frame);
        const node = e.currentTarget as HTMLElement;
        node.setPointerCapture(e.pointerId);
        let current = frame;
        const move = (ev: PointerEvent): void => {
            const f = this.frameAt(ev.clientX);
            if (f === current || this.t.keys.some((k) => k.frame === f)) return;
            const from = current;
            this.edit((t) => {
                const k = t.keys.find((x) => x.frame === from);
                if (k) k.frame = f;
            });
            current = f;
            this.selected = f;
            this.frame = f;
            this.render();
        };
        const up = (): void => {
            node.removeEventListener("pointermove", move);
            node.removeEventListener("pointerup", up);
            this.render();
        };
        node.addEventListener("pointermove", move);
        node.addEventListener("pointerup", up);
        this.render();
    }

    private async clear(): Promise<void> {
        const a = this.deps.selected();
        if (!a || (!this.t.keys.length && !a.fileMotion)) return;
        if (performance.now() - this.clearArmed > 3000) {
            this.clearArmed = performance.now();
            this.clearBtn.textContent = "确定清空？";
            setTimeout(() => (this.clearBtn.textContent = "新动作"), 3000);
            return;
        }
        this.clearBtn.textContent = "新动作";
        this.clearArmed = 0;
        this.stopFileMotion(a);
        this.pause();
        this.deps.setTimeline(a, { keys: [], loop: this.t.loop, speed: this.t.speed });
        this.selected = null;
        this.frame = 0;
        this.render();
    }

    // ---------- the playhead ----------

    private scrubStart(e: PointerEvent): void {
        const target = e.target as HTMLElement;
        if (target.classList.contains("key") && !target.classList.contains("ghost")) return;
        if (this.playingNow) this.pause();
        this.deps.editor.begin();
        this.selected = null;
        this.seek(this.frameAt(e.clientX));
        this.track.setPointerCapture(e.pointerId);
        const move = (ev: PointerEvent): void => this.seek(this.frameAt(ev.clientX));
        const up = (): void => {
            this.track.removeEventListener("pointermove", move);
            this.track.removeEventListener("pointerup", up);
            this.deps.editor.end();
        };
        this.track.addEventListener("pointermove", move);
        this.track.addEventListener("pointerup", up);
    }

    /** Move the playhead: opened motions jump there; everyone else shows the pose of her keyframes at that frame */
    seek(frame: number): void {
        this.frame = Math.max(0, frame);
        let attached = false;
        for (const a of this.deps.actors()) {
            if (!a.rig) continue;
            if (a.fileMotion) attached = true;
            else if (a.member.timeline.keys.length) this.deps.showPose(a, poseAt(a.member.timeline, this.frame));
        }
        if (attached) void this.deps.scene.runtime.seekAnimation(this.frame, true);
        this.render();
    }

    // ---------- playing ----------

    toggle(): void {
        if (this.playingNow) this.pause();
        else void this.play();
    }

    private attach(a: Actor, animation: MmdAnimation, loop: boolean): void {
        const rig = a.rig;
        if (!rig) return;
        const model = rig.loaded.model;
        this.detach(a);
        rig.playing = true;
        rig.resetToRest();
        const handle = model.createRuntimeAnimation(animation);
        model.setRuntimeAnimation(handle);
        a.handle = handle;
        a.duration = animation.endFrame;
        a.loop = loop;
        // loop by taking the time modulo the length (no jump back to 0: the physics would reset every round)
        const runtimeAnimation = model.runtimeAnimations.get(handle);
        const duration = a.duration;
        if (runtimeAnimation && duration > 0) {
            const animate = runtimeAnimation.animate.bind(runtimeAnimation);
            runtimeAnimation.animate = (t: number): void => animate(loop ? t % duration : Math.min(t, duration));
        }
        this.deps.scene.runtime.setManualAnimationDuration(Number.MAX_SAFE_INTEGER);
    }

    private detach(a: Actor): void {
        const rig = a.rig;
        if (!rig || !a.handle) return;
        const model = rig.loaded.model;
        model.setRuntimeAnimation(null);
        model.destroyRuntimeAnimation(a.handle);
        a.handle = null;
        rig.playing = false;
    }

    async play(): Promise<void> {
        const runtime = this.deps.scene.runtime;
        let any = false;
        for (const a of this.deps.actors()) {
            if (!a.rig) continue;
            if (a.fileMotion) {
                if (!a.handle) this.attach(a, a.fileMotion.animation, true);
                any = true;
            } else if (a.member.timeline.keys.length >= 2) {
                this.attach(a, timelineAnimation(a.member.timeline), a.member.timeline.loop);
                any = true;
            }
        }
        if (!any) {
            toast("至少要两个关键帧才能播放");
            return;
        }
        if (!this.loops() && this.frame >= this.length()) this.frame = 0;
        runtime.timeScale = this.t.speed;
        await runtime.seekAnimation(this.frame, true);
        await runtime.playAnimation();
        this.playingNow = true;
        this.render();
    }

    pause(): void {
        if (!this.playingNow) return;
        const runtime = this.deps.scene.runtime;
        runtime.pauseAnimation();
        this.playingNow = false;
        this.frame = this.currentFrame();
        // back to editing, showing the pose where it stopped (opened motions stay where they are)
        for (const a of this.deps.actors()) {
            if (a.fileMotion || !a.handle) continue;
            this.detach(a);
            this.deps.showPose(a, poseAt(a.member.timeline, this.frame));
        }
        this.render();
    }

    /** Everyone attached: the longest part, and whether anything loops */
    private attached(): Actor[] {
        return this.deps.actors().filter((a) => a.handle && a.rig);
    }
    private length(): number {
        return Math.max(0, ...this.attached().map((a) => a.duration));
    }
    private loops(): boolean {
        return this.attached().some((a) => a.loop);
    }

    private currentFrame(): number {
        const t = this.deps.scene.runtime.currentFrameTime;
        const d = this.length();
        if (!d) return t;
        return this.loops() ? t % d : Math.min(t, d);
    }

    private tick(): void {
        if (!this.playingNow) return;
        this.frame = this.currentFrame();
        if (!this.loops() && this.frame >= this.length()) this.pause();
        this.drawHead();
    }

    /** Open a motion from a file on the selected person: everyone plays from the start; nothing goes into her keyframes */
    async openFileMotion(name: string, animation: MmdAnimation): Promise<void> {
        const a = this.deps.selected();
        if (!a?.rig) return;
        this.pause();
        this.stopFileMotion(a);
        a.fileMotion = { name, animation };
        this.frame = 0;
        this.selected = null;
        this.attach(a, animation, true);
        this.render();
        await this.play();
    }

    /** Her opened motion stops (her own keyframes come back) */
    stopFileMotion(a: Actor | null = this.deps.selected()): void {
        if (!a?.fileMotion) return;
        if (this.playingNow) this.pause();
        this.detach(a);
        a.fileMotion = null;
        if (!this.deps.actors().some((b) => b.fileMotion)) this.frame = 0;
        this.render();
    }

    /** 「取出这一帧」: the pose the selected one shows now goes to the editor */
    takeFrame(): void {
        const a = this.deps.selected();
        const rig = a?.rig;
        if (!a || !rig || (!a.fileMotion && !this.playingNow)) return;
        const pose = rig.readPose();
        if (this.playingNow) this.pause();
        if (a.fileMotion) {
            this.detach(a);
            a.fileMotion = null;
        }
        this.deps.editor.replace(pose, "take");
        this.render();
        toast("这一帧的姿势已经取出来，可以接着改了");
    }

    /** Her model is about to go (removed, or a different one): stop what plays on her */
    forget(a: Actor): void {
        if (this.playingNow) this.pause();
        this.detach(a);
        a.handle = null;
        a.fileMotion = null;
        this.selected = null;
        this.render();
    }
}
