// What a dance comes with besides the motion: the camera (an MMD camera .vmd) and the music. Both go by the
// timeline's playhead, so they stay with the dance the way its author lined them up; each can be switched off or
// taken away on its own. While the camera is followed the view is the dance's camera; dragging the view (or any of
// the framing buttons) leaves it where it is and hands it back to the mouse. A camera or song that came with someone's
// dance belongs to it: when she stops dancing it (another motion, a pose, 新动作…), they go too. One opened on its own
// (a camera file, 「音乐…」) stays until it is taken away.
import "babylon-mmd/esm/Runtime/Animation/mmdRuntimeCameraAnimation";

import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";
import { MmdCamera } from "babylon-mmd/esm/Runtime/mmdCamera";
import type { MmdRuntimeAnimationHandle } from "babylon-mmd/esm/Runtime/mmdRuntimeAnimationHandle";

import { FPS } from "../../../shared/timeline";
import type { WorkshopScene } from "./scene";

const MIME: Record<string, string> = {
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".ogg": "audio/ogg",
    ".opus": "audio/ogg",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".flac": "audio/flac"
};

/** The dance a camera or song came with: someone (by her id) and the motion she dances (its ref, else its name) */
export interface MediaOwner {
    actor: number;
    motion: string;
}

const sameOwner = (a: MediaOwner | null, b: MediaOwner | null): boolean => !!a && !!b && a.actor === b.actor && a.motion === b.motion;

export interface StageCamera {
    name: string;
    /** The file it came from (null: the camera track of a motion) */
    ref: string | null;
    animation: MmdAnimation;
    /** Its length in frames */
    frames: number;
    /** The dance it came with (null: opened on its own) */
    owner: MediaOwner | null;
}

export interface StageMusic {
    name: string;
    ref: string;
    audio: HTMLAudioElement;
    url: string;
    /** Its length in frames */
    frames: number;
    /** The dance it came with (null: opened on its own) */
    owner: MediaOwner | null;
}

/** The camera and music 「还原」 took off the stage, as they were */
export interface ParkedMedia {
    camera: StageCamera | null;
    follow: boolean;
    music: StageMusic | null;
    musicOn: boolean;
    offset: number;
}

/** Music further off the playhead than this (seconds) jumps to it; closer, it catches up by playing a little faster or slower */
const JUMP = 0.15;
const CLOSE = 0.025;

export class StageMedia {
    readonly mmdCamera: MmdCamera;
    camera: StageCamera | null = null;
    /** The view is the dance's camera (when there is one) */
    follow = true;
    music: StageMusic | null = null;
    /** The music plays (off: silent, kept) */
    musicOn = true;
    /** Frames the music starts after the motion's first frame (negative: before it) */
    offset = 0;
    private handle: MmdRuntimeAnimationHandle | null = null;

    constructor(
        private scene: WorkshopScene,
        private changed: () => void
    ) {
        this.mmdCamera = new MmdCamera("dance-camera", new Vector3(0, 10, 0), scene.scene, false);
        this.mmdCamera.minZ = 0.5;
        this.mmdCamera.maxZ = 4000;
        scene.addViewCamera(this.mmdCamera);
        // nothing is drawn while the window is hidden, so nothing moves: the music waits too
        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState !== "visible") this.music?.audio.pause();
        });
    }

    /** The view is the dance's camera now */
    get following(): boolean {
        return !!this.camera && this.follow;
    }

    /** Where the music ends on the timeline, in frames */
    musicEnd(): number {
        return this.music ? this.offset + this.music.frames : 0;
    }

    // ---------- whose dance they came with ----------

    /** The camera / music on the stage now belong to this dance (the same file came with it) */
    bind(kind: "camera" | "music", owner: MediaOwner | null): void {
        const it = kind === "camera" ? this.camera : this.music;
        if (it) it.owner = owner;
    }

    /** She stopped dancing it: the camera and music that came with that dance go. Returns what went. */
    release(owner: MediaOwner): ("camera" | "music")[] {
        const gone: ("camera" | "music")[] = [];
        if (this.camera && sameOwner(this.camera.owner, owner)) {
            this.clearCamera();
            gone.push("camera");
        }
        if (this.music && sameOwner(this.music.owner, owner)) {
            this.clearMusic();
            gone.push("music");
        }
        return gone;
    }

    // ---------- 还原 and its undo ----------

    /**
     * 「还原」: the camera and music come off the stage but are kept as they are, so 撤销 can put them back (a parked
     * song keeps its bytes until it is put back or let go)
     */
    park(): ParkedMedia {
        const parked: ParkedMedia = { camera: this.camera, follow: this.follow, music: this.music, musicOn: this.musicOn, offset: this.offset };
        if (this.camera) {
            if (this.following) this.handBack();
            this.dropHandle();
            this.camera = null;
            this.follow = true;
        }
        if (this.music) {
            this.music.audio.pause();
            this.music = null;
        }
        this.apply();
        this.changed();
        return parked;
    }

    /** 撤销「还原」: what was parked comes back (in place of anything put on the stage since) */
    unpark(p: ParkedMedia): void {
        if (p.camera) {
            this.setCamera(p.camera.name, p.camera.animation, p.camera.ref, p.camera.owner);
            if (!p.follow) {
                this.follow = false;
                this.apply();
            }
        }
        if (p.music && p.music !== this.music) {
            this.dropMusic();
            this.music = p.music;
            this.musicOn = p.musicOn;
            this.offset = p.offset;
        }
        this.changed();
    }

    /** What was parked is not coming back: its song lets go of its bytes */
    letGo(p: ParkedMedia): void {
        const m = p.music;
        if (!m || m === this.music) return;
        m.audio.pause();
        m.audio.removeAttribute("src");
        m.audio.load();
        URL.revokeObjectURL(m.url);
    }

    // ---------- camera ----------

    setCamera(name: string, animation: MmdAnimation, ref: string | null, owner: MediaOwner | null = null): void {
        this.dropHandle();
        const handle = this.mmdCamera.createRuntimeAnimation(animation);
        this.mmdCamera.setRuntimeAnimation(handle);
        this.handle = handle;
        this.camera = { name, ref, animation, frames: Math.max(1, animation.cameraTrack.endFrame), owner };
        this.follow = true;
        this.apply();
        this.changed();
    }

    /** The camera goes away; the view stays where it was */
    clearCamera(): void {
        if (!this.camera) return;
        if (this.following) this.handBack();
        this.dropHandle();
        this.camera = null;
        this.follow = true;
        this.apply();
        this.changed();
    }

    setFollow(on: boolean): void {
        if (!this.camera || on === this.follow) return;
        if (on) this.follow = true;
        else this.handBack();
        this.apply();
        this.changed();
    }

    /** The user moves the view: stop following, starting from what the dance's camera shows now */
    leave(): void {
        if (!this.following) return;
        this.setFollow(false);
    }

    private dropHandle(): void {
        if (!this.handle) return;
        this.mmdCamera.setRuntimeAnimation(null);
        this.mmdCamera.destroyRuntimeAnimation(this.handle);
        this.handle = null;
    }

    private apply(): void {
        this.scene.scene.activeCamera = this.following ? this.mmdCamera : this.scene.camera;
    }

    /**
     * The orbiting camera takes over the dance camera's view: same place, looking at the same point. It keeps its own
     * focal length, moving back or forward so what is framed stays the same size (MMD cameras can also roll; that
     * goes).
     */
    private handBack(): void {
        const mc = this.mmdCamera;
        const arc = this.scene.camera;
        mc.getViewMatrix(true);
        const eye = mc.globalPosition.clone();
        const forward = mc.getDirection(Vector3.Forward());
        // MMD's distance is negative when the camera is in front of the point it looks at (the usual way)
        const target = -mc.distance > 0.5 ? mc.target.clone() : eye.add(forward.scale(30));
        arc.target.copyFrom(target);
        arc.setPosition(eye);
        arc.radius = Math.max(1e-3, (arc.radius * Math.tan(mc.fov / 2)) / Math.tan(arc.fov / 2));
        arc.inertialAlphaOffset = 0;
        arc.inertialBetaOffset = 0;
        arc.inertialRadiusOffset = 0;
        arc.inertialPanningX = 0;
        arc.inertialPanningY = 0;
        this.follow = false;
    }

    // ---------- music ----------

    /** Music from a file's bytes; false when it cannot be played */
    async setMusic(name: string, ref: string, data: Uint8Array, ext: string, owner: MediaOwner | null = null): Promise<boolean> {
        const url = URL.createObjectURL(new Blob([data.slice().buffer], { type: MIME[ext] ?? "audio/*" }));
        const audio = new Audio();
        audio.preload = "auto";
        const ok = await new Promise<boolean>((resolve) => {
            const timer = window.setTimeout(() => resolve(false), 20_000);
            audio.addEventListener(
                "loadedmetadata",
                () => {
                    window.clearTimeout(timer);
                    resolve(Number.isFinite(audio.duration) && audio.duration > 0);
                },
                { once: true }
            );
            audio.addEventListener(
                "error",
                () => {
                    window.clearTimeout(timer);
                    resolve(false);
                },
                { once: true }
            );
            audio.src = url;
        });
        if (!ok) {
            audio.removeAttribute("src");
            URL.revokeObjectURL(url);
            return false;
        }
        this.dropMusic();
        this.music = { name, ref, audio, url, frames: Math.round(audio.duration * FPS), owner };
        this.musicOn = true;
        this.offset = 0;
        this.changed();
        return true;
    }

    clearMusic(): void {
        if (!this.music) return;
        this.dropMusic();
        this.changed();
    }

    private dropMusic(): void {
        const m = this.music;
        if (!m) return;
        m.audio.pause();
        m.audio.removeAttribute("src");
        m.audio.load();
        URL.revokeObjectURL(m.url);
        this.music = null;
    }

    setMusicOn(on: boolean): void {
        if (!this.music) return;
        this.musicOn = on;
        if (!on) this.music.audio.pause();
        this.changed();
    }

    /** The music earlier (negative) or later, by frames */
    shift(frames: number): void {
        this.setOffset(this.offset + frames);
    }

    setOffset(frames: number): void {
        if (!this.music) return;
        this.offset = Math.max(-this.music.frames + 1, Math.min(FPS * 600, Math.round(frames)));
        this.changed();
    }

    // ---------- every frame ----------

    /**
     * The camera to frame `frame` of the timeline; the music to the same moment while it plays (silent while paused
     * or scrubbed). `rate`: the playing speed.
     */
    update(frame: number, playing: boolean, rate: number): void {
        if (this.camera && this.follow) this.mmdCamera.animate(Math.min(frame, this.camera.frames));
        const m = this.music;
        if (!m) return;
        const audio = m.audio;
        const at = (frame - this.offset) / FPS;
        const audible = playing && this.musicOn && document.visibilityState === "visible" && at >= 0 && at < audio.duration - 0.05;
        if (!audible) {
            if (!audio.paused) audio.pause();
            return;
        }
        if (audio.paused) {
            audio.currentTime = at;
            audio.playbackRate = rate;
            void audio.play().catch(() => {});
            return;
        }
        const ahead = audio.currentTime - at;
        if (Math.abs(ahead) > JUMP) {
            audio.currentTime = at;
            audio.playbackRate = rate;
        } else if (Math.abs(ahead) > CLOSE) {
            audio.playbackRate = rate * (ahead > 0 ? 0.97 : 1.03);
        } else if (audio.playbackRate !== rate) {
            audio.playbackRate = rate;
        }
    }
}
