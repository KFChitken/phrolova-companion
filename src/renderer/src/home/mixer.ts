// Blends her motion files (VMD): walking fades into sitting down, sitting down into sitting, and so on, over about
// a third of a second, instead of jumping from one frame to the next. Built on babylon-mmd's composite animation
// (it does the blending); each clip is one span whose weight and time the mixer sets every frame.
import type { Quaternion } from "@babylonjs/core/Maths/math.vector";
import { VmdLoader } from "babylon-mmd/esm/Loader/vmdLoader";
import { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";
import {
    MmdBoneAnimationTrack,
    MmdCameraAnimationTrack,
    MmdMovableBoneAnimationTrack,
    MmdPropertyAnimationTrack
} from "babylon-mmd/esm/Loader/Animation/mmdAnimationTrack";
import { MmdAnimationSpan, MmdCompositeAnimation } from "babylon-mmd/esm/Runtime/Animation/mmdCompositeAnimation";
import "babylon-mmd/esm/Runtime/Animation/mmdCompositeRuntimeModelAnimation";

import { toLocalUrl, type Stage } from "../stage";

/** A clip whose time and weight are set from outside, instead of following the composite's timeline */
class ClipSpan extends MmdAnimationSpan {
    localFrame = 0;
    override isInSpan(): boolean {
        return this.weight > 0;
    }
    override getFrameTime(): number {
        return this.localFrame;
    }
    override getEasedWeight(): number {
        return this.weight;
    }
}

interface Clip {
    span: ClipSpan;
    animation: MmdAnimation;
    /** Length in frames (30 per second) */
    frames: number;
    loop: boolean;
    target: number;
    rate: number;
}

/** How long a cross-fade takes, in seconds */
const FADE = 0.35;

export class Mixer {
    private readonly clips = new Map<string, Clip>();
    private readonly composite = new MmdCompositeAnimation("home");
    private started = false;

    constructor(private readonly stage: Stage) {}

    /** Load a VMD as a clip; false if it could not be read */
    async add(name: string, vmdPath: string, loop: boolean): Promise<boolean> {
        try {
            const animation: MmdAnimation = await new VmdLoader(this.stage.scene).loadAsync(name, toLocalUrl(vmdPath));
            const span = new ClipSpan(animation, undefined, undefined, 0, 0);
            this.composite.addSpan(span);
            this.clips.set(name, { span, animation, frames: Math.max(1, animation.endFrame), loop, target: 0, rate: 1 });
            return true;
        } catch (err) {
            console.warn(`[家] 动作 ${vmdPath} 读不了：`, err);
            return false;
        }
    }

    /**
     * A standing clip made in code: every bone at rest, except the arms, which hang down in her arm pose.
     * Used when there is no standing motion file, so walking and sitting have something to fade back to
     * (fading to "no clip" would leave her frozen in the last frame of the other one).
     */
    addRestPose(name: string, rotations: Map<string, Quaternion>): void {
        const bones = this.stage.model?.runtimeBones ?? [];
        const movable = /センター|グルーブ|全ての親|ＩＫ|IK|^腰$/;
        const boneTracks: MmdBoneAnimationTrack[] = [];
        const movableTracks: MmdMovableBoneAnimationTrack[] = [];
        for (const b of bones) {
            const q = rotations.get(b.name);
            const track = movable.test(b.name) ? new MmdMovableBoneAnimationTrack(b.name, 1) : new MmdBoneAnimationTrack(b.name, 1);
            track.frameNumbers[0] = 0;
            track.rotations.set(q ? [q.x, q.y, q.z, q.w] : [0, 0, 0, 1]);
            track.rotationInterpolations.set([20, 107, 20, 107]);
            track.physicsToggles[0] = 1; // physics stays on (hair, skirt)
            if (track instanceof MmdMovableBoneAnimationTrack) {
                track.positionInterpolations.fill(20);
                movableTracks.push(track);
            } else boneTracks.push(track);
        }
        const animation = new MmdAnimation(name, boneTracks, movableTracks, [], new MmdPropertyAnimationTrack(0, []), new MmdCameraAnimationTrack(0));
        const span = new ClipSpan(animation, 0, 1, 0, 0);
        this.composite.addSpan(span);
        this.clips.set(name, { span, animation, frames: 1, loop: false, target: 0, rate: 1 });
    }

    /** The motion behind a clip (to read where it puts her hips and feet) */
    animation(name: string): MmdAnimation | null {
        return this.clips.get(name)?.animation ?? null;
    }

    /** Clips showing right now, with their weights */
    *weights(): IterableIterator<[string, number]> {
        for (const [n, c] of this.clips) if (c.span.weight > 0) yield [n, c.span.weight];
    }

    has(name: string): boolean {
        return this.clips.has(name);
    }

    /** Seconds a clip lasts */
    seconds(name: string): number {
        const c = this.clips.get(name);
        return c ? c.frames / 30 : 0;
    }

    get size(): number {
        return this.clips.size;
    }

    /** Start driving her bones (once at least one clip is loaded) */
    start(): void {
        const model = this.stage.model;
        if (this.started || !model || !this.clips.size) return;
        this.started = true;
        const handle = model.createRuntimeAnimation(this.composite);
        model.setRuntimeAnimation(handle);
        this.stage.runtime.setManualAnimationDuration(Number.MAX_SAFE_INTEGER);
        this.stage.hasIdleMotion = true;
        void this.stage.runtime.playAnimation();
    }

    /**
     * Which clip she should be showing: it fades in, the others fade out. `frame` pins a one-shot clip
     * (sitting down, standing up) to a point in it; looping clips run on their own at `rate`.
     */
    play(wanted: string, opts: { frame?: number; rate?: number; restart?: boolean } = {}): void {
        const name = this.clips.has(wanted) ? wanted : "idle";
        const clip = this.clips.get(name);
        if (!clip) return;
        for (const [n, c] of this.clips) c.target = n === name ? 1 : 0;
        if (opts.rate !== undefined) clip.rate = opts.rate;
        if (opts.restart && clip.span.weight === 0) clip.span.localFrame = 0;
        if (opts.frame !== undefined) clip.span.localFrame = Math.max(0, Math.min(clip.frames, opts.frame));
    }

    /** Set a one-shot clip to a fraction (0..1) of its length */
    seek(name: string, fraction: number): void {
        const clip = this.clips.get(name);
        if (clip) clip.span.localFrame = Math.max(0, Math.min(1, fraction)) * clip.frames;
    }

    /** Weight a clip shows with right now (for tests) */
    weight(name: string): number {
        return this.clips.get(name)?.span.weight ?? 0;
    }

    update(dt: number): void {
        if (!this.started) return;
        const step = Math.min(1, dt / FADE);
        let total = 0;
        for (const c of this.clips.values()) {
            const w = c.span.weight + Math.max(-step, Math.min(step, c.target - c.span.weight));
            c.span.weight = w < 1e-3 ? 0 : w;
            total += c.span.weight;
            if (c.loop && c.span.weight > 0) c.span.localFrame = (c.span.localFrame + dt * 30 * c.rate) % c.frames;
        }
        // weights always add up to one, so no blend with the rest pose (a T-pose) creeps in
        if (total > 0 && Math.abs(total - 1) > 1e-6) for (const c of this.clips.values()) c.span.weight /= total;
    }
}
