// The bottom timeline: keyframes of the motion being made, transitions between them, play / pause / loop / speed,
// and playing motions opened from files (those only play, pause, scrub and hand a frame over to be edited).
// While a motion plays the MMD runtime moves her (physics included); when it stops, the pose at the playhead goes
// back to the editor, so what you see is what you edit.
import type { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";
import type { MmdRuntimeAnimationHandle } from "babylon-mmd/esm/Runtime/mmdRuntimeAnimationHandle";

import { DEFAULT_EASE, EASES, type Ease } from "../../../shared/curves";
import { clonePose } from "../../../shared/pose";
import { endFrame, FPS, poseAt, SPEEDS, sortKeys, type TimelineData } from "../../../shared/timeline";
import type { PoseEditor } from "./editor";
import { timelineAnimation } from "./files";
import type { Rig } from "./rig";
import type { WorkshopScene } from "./scene";
import { el, toast } from "./ui";

export interface TimelineDeps {
    scene: WorkshopScene;
    rig: () => Rig | null;
    editor: PoseEditor;
    timeline: () => TimelineData;
    setTimeline: (t: TimelineData) => void;
}

/** A motion opened from a file (not made here): plays only */
interface FileMotion {
    name: string;
    animation: MmdAnimation;
}

export class TimelineUi {
    /** Where the playhead is, in frames */
    frame = 0;
    selected: number | null = null;
    fileMotion: FileMotion | null = null;
    private handle: MmdRuntimeAnimationHandle | null = null;
    private playingNow = false;
    private duration = 0;
    private track = document.getElementById("tl-track")!;
    private keysBox = document.getElementById("tl-keys")!;
    private ruler = document.getElementById("tl-ruler")!;
    private head = document.getElementById("tl-head")!;
    private empty = document.getElementById("tl-empty")!;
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

    private get t(): TimelineData {
        return this.deps.timeline();
    }

    private edit(change: (t: TimelineData) => void): void {
        const next: TimelineData = { ...this.t, keys: this.t.keys.map((k) => ({ ...k })) };
        change(next);
        next.keys = sortKeys(next.keys);
        this.deps.setTimeline(next);
        this.render();
    }

    /** Frames shown across the track */
    private span(): number {
        const end = this.fileMotion ? this.fileMotion.animation.endFrame : endFrame(this.t);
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
        this.keysBox.replaceChildren();
        const file = this.fileMotion;
        const keys = sortKeys(this.t.keys);
        if (file) {
            this.empty.textContent = `正在播放打开的动作「${file.name}」：可以播放、暂停、拖进度，「取出这一帧」后接着改。`;
            this.empty.hidden = false;
        } else if (!keys.length) {
            this.empty.textContent = "还没有关键帧：摆好姿势后点「打关键帧」，挪动红线再摆下一个。";
            this.empty.hidden = false;
        } else this.empty.hidden = true;
        if (!file) {
            const easeLabel = (id: Ease): string => EASES.find((e) => e.id === id)?.label ?? "";
            for (let i = 1; i < keys.length; i++) this.segment(keys[i - 1]!.frame, keys[i]!.frame, easeLabel(keys[i]!.ease));
            if (this.t.loop && keys.length >= 2) {
                const end = endFrame(this.t);
                this.segment(keys[keys.length - 1]!.frame, end, "回到开头");
                this.keysBox.append(el("div", { cls: "key loop-end", style: `left:${this.x(end)}px`, title: "循环：回到第一个关键帧" }));
            }
            for (const k of keys) {
                const node = el("div", { cls: `key${k.frame === this.selected ? " sel" : ""}`, style: `left:${this.x(k.frame)}px`, title: `第 ${k.frame} 帧（拖动改时间）` });
                node.dataset["frame"] = String(k.frame);
                node.addEventListener("pointerdown", (e) => this.keyDown(e, k.frame));
                this.keysBox.append(node);
            }
        }
        const sel = keys.find((k) => k.frame === this.selected);
        this.delBtn.disabled = !sel || !!file;
        this.keyBtn.disabled = !!file || this.playingNow;
        this.easeSel.disabled = !sel || sel === keys[0] || !!file;
        this.easeSel.value = sel?.ease ?? DEFAULT_EASE;
        this.loopBox.checked = this.t.loop;
        this.loopBox.disabled = !!file;
        this.speedSel.value = String(this.t.speed);
        this.takeBtn.disabled = !file && !this.playingNow;
        this.playBtn.textContent = this.playingNow ? "❚❚" : "▶";
        this.playBtn.disabled = !file && keys.length < 2;
        this.drawHead();
    }

    private segment(a: number, b: number, label: string): void {
        this.keysBox.append(el("div", { cls: "seg", style: `left:${this.x(a)}px;width:${this.x(b) - this.x(a)}px` }));
        if (this.x(b) - this.x(a) > 50) this.keysBox.append(el("div", { cls: "seg-label", style: `left:${(this.x(a) + this.x(b)) / 2}px`, textContent: label }));
    }

    private drawHead(): void {
        this.head.style.left = `${this.x(this.frame)}px`;
        const total = this.fileMotion ? this.fileMotion.animation.endFrame : endFrame(this.t);
        this.frameLabel.textContent = `第 ${Math.round(this.frame)} 帧 · ${(this.frame / FPS).toFixed(2)} 秒 / 共 ${(total / FPS).toFixed(1)} 秒`;
    }

    // ---------- editing keyframes ----------

    /** 「打关键帧」: the pose now becomes the keyframe at the playhead (replacing one that is there) */
    addKey(): void {
        if (this.fileMotion || this.playingNow) return;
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
        if (!this.t.keys.length && !this.fileMotion) return;
        if (performance.now() - this.clearArmed > 3000) {
            this.clearArmed = performance.now();
            this.clearBtn.textContent = "确定清空？";
            setTimeout(() => (this.clearBtn.textContent = "新动作"), 3000);
            return;
        }
        this.clearBtn.textContent = "新动作";
        this.clearArmed = 0;
        this.stopFileMotion();
        this.pause();
        this.deps.setTimeline({ keys: [], loop: this.t.loop, speed: this.t.speed });
        this.selected = null;
        this.frame = 0;
        this.render();
    }

    // ---------- the playhead ----------

    private scrubStart(e: PointerEvent): void {
        if ((e.target as HTMLElement).classList.contains("key")) return;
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

    /** Move the playhead: an opened motion jumps there; otherwise the editor shows the pose at that frame */
    seek(frame: number): void {
        this.frame = Math.max(0, frame);
        if (this.fileMotion) {
            void this.deps.scene.runtime.seekAnimation(this.frame, true);
        } else if (this.t.keys.length) {
            this.deps.editor.show(poseAt(this.t, this.frame));
        }
        this.render();
    }

    // ---------- playing ----------

    toggle(): void {
        if (this.playingNow) this.pause();
        else void this.play();
    }

    private attach(animation: MmdAnimation, loop: boolean): void {
        const rig = this.deps.rig();
        if (!rig) return;
        const model = rig.loaded.model;
        this.detach();
        rig.playing = true;
        rig.resetToRest();
        const handle = model.createRuntimeAnimation(animation);
        model.setRuntimeAnimation(handle);
        this.handle = handle;
        this.duration = animation.endFrame;
        // loop by taking the time modulo the length (no jump back to 0: the physics would reset every round)
        const runtimeAnimation = model.runtimeAnimations.get(handle);
        const duration = this.duration;
        if (runtimeAnimation && duration > 0) {
            const animate = runtimeAnimation.animate.bind(runtimeAnimation);
            runtimeAnimation.animate = (t: number): void => animate(loop ? t % duration : Math.min(t, duration));
        }
        this.deps.scene.runtime.setManualAnimationDuration(Number.MAX_SAFE_INTEGER);
    }

    private detach(): void {
        const rig = this.deps.rig();
        if (!rig || !this.handle) return;
        const model = rig.loaded.model;
        model.setRuntimeAnimation(null);
        model.destroyRuntimeAnimation(this.handle);
        this.handle = null;
        rig.playing = false;
    }

    async play(): Promise<void> {
        const rig = this.deps.rig();
        if (!rig) return;
        const runtime = this.deps.scene.runtime;
        if (this.fileMotion) {
            if (!this.handle) this.attach(this.fileMotion.animation, true);
        } else {
            if (this.t.keys.length < 2) {
                toast("至少要两个关键帧才能播放");
                return;
            }
            this.attach(timelineAnimation(this.t), this.t.loop);
            const end = endFrame(this.t);
            if (!this.t.loop && this.frame >= end) this.frame = sortKeys(this.t.keys)[0]!.frame;
        }
        runtime.timeScale = this.fileMotion ? 1 : this.t.speed;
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
        if (!this.fileMotion) {
            // back to editing, showing the pose where it stopped
            this.detach();
            this.deps.editor.show(poseAt(this.t, this.frame));
        }
        this.render();
    }

    private currentFrame(): number {
        const t = this.deps.scene.runtime.currentFrameTime;
        if (!this.duration) return t;
        const loop = this.fileMotion ? true : this.t.loop;
        return loop ? t % this.duration : Math.min(t, this.duration);
    }

    private tick(): void {
        if (!this.playingNow) return;
        this.frame = this.currentFrame();
        const loop = this.fileMotion ? true : this.t.loop;
        if (!loop && this.frame >= this.duration) this.pause();
        this.drawHead();
    }

    /** Open a motion from a file: it plays here; nothing of it goes into the timeline */
    async openFileMotion(name: string, animation: MmdAnimation): Promise<void> {
        this.pause();
        this.stopFileMotion();
        this.fileMotion = { name, animation };
        this.frame = 0;
        this.selected = null;
        this.attach(animation, true);
        this.render();
        await this.play();
    }

    stopFileMotion(): void {
        if (!this.fileMotion) return;
        if (this.playingNow) {
            this.deps.scene.runtime.pauseAnimation();
            this.playingNow = false;
        }
        this.detach();
        this.fileMotion = null;
        this.frame = 0;
        this.render();
    }

    /** 「取出这一帧」: the pose she shows now goes to the editor */
    takeFrame(): void {
        const rig = this.deps.rig();
        if (!rig || (!this.fileMotion && !this.playingNow)) return;
        if (this.playingNow) {
            this.deps.scene.runtime.pauseAnimation();
            this.playingNow = false;
        }
        const pose = rig.readPose();
        const had = this.fileMotion;
        this.detach();
        this.fileMotion = null;
        this.deps.editor.replace(pose, "take");
        this.frame = had ? 0 : this.frame;
        this.render();
        toast("这一帧的姿势已经取出来，可以接着改了");
    }

    /** A different model or a fresh session: drop anything playing */
    reset(): void {
        if (this.playingNow) {
            this.deps.scene.runtime.pauseAnimation();
            this.playingNow = false;
        }
        this.handle = null;
        this.fileMotion = null;
        this.selected = null;
        this.render();
    }
}
