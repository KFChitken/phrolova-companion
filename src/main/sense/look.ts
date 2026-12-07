// Takes the picture for 「让她看一眼」 / 「陪你看」: the front window of one app (never the whole screen), shrunk to about
// 1280 wide, as a JPEG kept in memory. macOS asks once for 「屏幕录制」 for the app she was started from.
import { execFile } from "node:child_process";

import { desktopCapturer, nativeImage, systemPreferences } from "electron";

import { frontWindowOf, parseWindows, type Shot, WINDOWS_JXA } from "./vision";

export type Capture = { ok: true; shot: Shot } | { ok: false; reason: "no_permission" | "no_window" | "failed"; note: string };

const MAX_SIDE = 1280;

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

export async function captureWindow(pid: number, what: string): Promise<Capture> {
    const list = parseWindows(await windowList());
    const id = frontWindowOf(list, pid);
    if (id === null) return { ok: false, reason: "no_window", note: `没找到${what}` };
    let sources: Electron.DesktopCapturerSource[];
    try {
        sources = await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: MAX_SIDE, height: MAX_SIDE }, fetchWindowIcons: false });
    } catch (err) {
        return { ok: false, reason: "failed", note: `截图失败：${(err as Error).message}` };
    }
    const source = sources.find((s) => s.id.startsWith(`window:${id}:`));
    if (!source || source.thumbnail.isEmpty()) {
        if (screenPermission() !== "granted") return { ok: false, reason: "no_permission", note: "没有「屏幕录制」权限" };
        return { ok: false, reason: "no_window", note: `没截到${what}` };
    }
    const size = source.thumbnail.getSize();
    return { ok: true, shot: { mediaType: "image/jpeg", data: source.thumbnail.toJPEG(80).toString("base64"), width: size.width, height: size.height, what } };
}

/** Tests: a drawn picture (a soft gradient with a bar, like a video player) */
export function fakeCapture(what: string): Capture {
    const w = 320;
    const h = 200;
    const buf = Buffer.alloc(w * h * 4);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4;
            const bar = y > h - 30;
            buf[i] = bar ? 40 : 80 + Math.round((x / w) * 120); // B
            buf[i + 1] = bar ? 40 : 60 + Math.round((y / h) * 80); // G
            buf[i + 2] = bar ? 40 : 140; // R
            buf[i + 3] = 255;
        }
    }
    const img = nativeImage.createFromBitmap(buf, { width: w, height: h });
    return { ok: true, shot: { mediaType: "image/jpeg", data: img.toJPEG(80).toString("base64"), width: w, height: h, what } };
}
