// Which pictures of a video are worth keeping for her notes: one about every 10 seconds while it moves, one at each
// change of scene, few of a picture that doesn't change. Used by the main process (陪你看) and by the hidden page
// that plays a video file you gave her.

/** A picture is kept at least this often while the video moves */
export const FRAME_EVERY_MS = 10_000;
/** 陪你看 looks this often, to catch a change of scene between the 10-second pictures */
export const PROBE_MS = 5_000;
/** The longest side of a picture for the notes (768×432 for a 16:9 window: about 450 tokens) */
export const FRAME_SIDE = 768;
/** The grey copy used to compare pictures */
export const THUMB_W = 32;
export const THUMB_H = 18;
/** Mean brightness difference (0–1) that counts as a new scene */
export const SCENE_DIFF = 0.12;
/** Below this the picture hasn't changed (paused, a still, a slide) */
export const STILL_DIFF = 0.015;
/** An unchanged picture is kept again only after this long */
export const STILL_KEEP_MS = 60_000;
/** A new scene right after a kept picture waits this long */
export const SCENE_GAP_MS = 3_000;

/** The grey copy of a picture from its BGRA (or RGBA) bitmap, already shrunk to THUMB_W × THUMB_H */
export function thumbOf(bitmap: Uint8Array): Uint8Array {
    const n = THUMB_W * THUMB_H;
    const out = new Uint8Array(n);
    for (let i = 0; i < n && i * 4 + 2 < bitmap.length; i++) {
        // the green channel carries most of the brightness, and sits in the same place in BGRA and RGBA
        const a = bitmap[i * 4]!;
        const g = bitmap[i * 4 + 1]!;
        const b = bitmap[i * 4 + 2]!;
        out[i] = Math.round((a + 2 * g + b) / 4);
    }
    return out;
}

/** How different two grey copies are, 0 (the same) to 1 */
export function sceneDiff(a: Uint8Array, b: Uint8Array): number {
    const n = Math.min(a.length, b.length);
    if (!n) return 1;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += Math.abs(a[i]! - b[i]!);
    return sum / n / 255;
}

/** Which pictures are worth keeping: one every 10 seconds, one at each new scene, few of a still picture */
export class FramePicker {
    private last: { at: number; thumb: Uint8Array } | null = null;

    /** Whether to keep the picture seen at `at` */
    consider(at: number, thumb: Uint8Array): boolean {
        const last = this.last;
        let keep: boolean;
        if (!last) keep = true;
        else {
            const gap = at - last.at;
            const d = sceneDiff(thumb, last.thumb);
            if (d < STILL_DIFF) keep = gap >= STILL_KEEP_MS;
            else if (d >= SCENE_DIFF) keep = gap >= SCENE_GAP_MS;
            else keep = gap >= FRAME_EVERY_MS;
        }
        if (keep) this.last = { at, thumb };
        return keep;
    }

    reset(): void {
        this.last = null;
    }
}
