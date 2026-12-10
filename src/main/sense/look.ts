// Takes the picture for 「让她看一眼」 / 「陪你看」: the front window of one app (never the whole screen), shrunk to about
// 1280 wide, as a JPEG kept in memory. macOS asks once for 「屏幕录制」 for the app she was started from.
import { execFile } from "node:child_process";

import { desktopCapturer, nativeImage, systemPreferences } from "electron";

import { THUMB_H, THUMB_W, thumbOf } from "../../shared/frames";
import { frontWindowOf, parseWindows, type Shot, WINDOWS_JXA } from "./vision";

/** A picture, with a tiny grey copy to compare scenes (陪你看) */
export type Capture = { ok: true; shot: Shot; thumb: Uint8Array } | { ok: false; reason: "no_permission" | "no_window" | "failed"; note: string };

const MAX_SIDE = 1280;

/** The size and quality of a picture: a look is about 1280 wide; 陪你看's pictures for the notes are smaller */
export interface CaptureSize {
    maxSide: number;
    quality: number;
}
const LOOK_SIZE: CaptureSize = { maxSide: MAX_SIDE, quality: 80 };

function thumbFrom(img: Electron.NativeImage): Uint8Array {
    return thumbOf(img.resize({ width: THUMB_W, height: THUMB_H, quality: "good" }).toBitmap());
}

function windowList(): Promise<string> {
    return new Promise((resolve) => {
        execFile("/usr/bin/osascript", ["-l", "JavaScript", "-e", WINDOWS_JXA], { timeout: 8000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => resolve(err ? "[]" : String(stdout)));
    });
}

/** 「屏幕录制」 for the app she runs under: granted / denied / not-determined / restricted / unknown */
export function screenPermission(): string {
    try {
        return systemPreferences.getMediaAccessStatus("screen");
    } catch {
        return "unknown";
    }
}

export async function captureWindow(pid: number, what: string, size: CaptureSize = LOOK_SIZE): Promise<Capture> {
    const list = parseWindows(await windowList());
    const id = frontWindowOf(list, pid);
    if (id === null) return { ok: false, reason: "no_window", note: `没找到${what}` };
    let sources: Electron.DesktopCapturerSource[];
    try {
        sources = await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: size.maxSide, height: size.maxSide }, fetchWindowIcons: false });
    } catch (err) {
        return { ok: false, reason: "failed", note: `截图失败：${(err as Error).message}` };
    }
    const source = sources.find((s) => s.id.startsWith(`window:${id}:`));
    if (!source || source.thumbnail.isEmpty()) {
        if (screenPermission() !== "granted") return { ok: false, reason: "no_permission", note: "没有「屏幕录制」权限" };
        return { ok: false, reason: "no_window", note: `没截到${what}` };
    }
    const got = source.thumbnail.getSize();
    return {
        ok: true,
        shot: { mediaType: "image/jpeg", data: source.thumbnail.toJPEG(size.quality).toString("base64"), width: got.width, height: got.height, what },
        thumb: thumbFrom(source.thumbnail)
    };
}

/** Tests: a drawn picture (a soft gradient with a bar, like a video player); `scene` changes its colours */
export function fakeCapture(what: string, scene = 0): Capture {
    const w = 320;
    const h = 200;
    const buf = Buffer.alloc(w * h * 4);
    const tint = (scene * 97) % 256;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4;
            const bar = y > h - 30;
            buf[i] = bar ? 40 : (80 + Math.round((x / w) * 120) + tint) % 256; // B
            buf[i + 1] = bar ? 40 : (60 + Math.round((y / h) * 80) + tint) % 256; // G
            buf[i + 2] = bar ? 40 : (140 + tint) % 256; // R
            buf[i + 3] = 255;
        }
    }
    const img = nativeImage.createFromBitmap(buf, { width: w, height: h });
    return { ok: true, shot: { mediaType: "image/jpeg", data: img.toJPEG(80).toString("base64"), width: w, height: h, what }, thumb: thumbFrom(img) };
}
