// The main display for level 3, through Electron's screen capture (the 「屏幕录制」 permission 看一眼 already uses).
// JPEG keeps a screenshot small enough to send; its size in tokens depends only on its width and height.
import { desktopCapturer, nativeImage, type NativeImage, screen } from "electron";

import { type Screen, SHOT_MAX_H, SHOT_MAX_W, type Shot } from "./computer";

const QUALITY = 85;

function asShot(img: NativeImage): Shot {
    const { width, height } = img.getSize();
    return { data: img.toJPEG(QUALITY).toString("base64"), mediaType: "image/jpeg", width, height };
}

async function grab(width: number, height: number): Promise<NativeImage> {
    const primary = screen.getPrimaryDisplay();
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width, height }, fetchWindowIcons: false });
    const src = sources.find((s) => s.display_id === String(primary.id)) ?? sources[0];
    if (!src || src.thumbnail.isEmpty()) throw new Error("没截到屏幕（要「屏幕录制」权限）");
    return src.thumbnail;
}

export function macScreen(): Screen {
    return {
        size: async () => {
            const d = screen.getPrimaryDisplay();
            return { w: d.size.width, h: d.size.height };
        },
        shot: async (width, height) => {
            const img = await grab(width, height);
            const got = img.getSize();
            return asShot(got.width === width && got.height === height ? img : img.resize({ width, height, quality: "best" }));
        },
        zoom: async (x, y, w, h) => {
            const d = screen.getPrimaryDisplay();
            const full = await grab(Math.round(d.size.width * d.scaleFactor), Math.round(d.size.height * d.scaleFactor));
            const k = full.getSize().width / d.size.width;
            const part = full.crop({ x: Math.round(x * k), y: Math.round(y * k), width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) });
            const size = part.getSize();
            const s = Math.min(1, SHOT_MAX_W / size.width, SHOT_MAX_H / size.height);
            return asShot(s < 1 ? part.resize({ width: Math.round(size.width * s), height: Math.round(size.height * s), quality: "best" }) : part);
        }
    };
}

/** Tests: a 1440×900 point screen that draws a plain picture of the size asked for */
export function fakeScreen(): Screen & { shots: number } {
    const state = { shots: 0 };
    const draw = (width: number, height: number): Shot => {
        state.shots++;
        const buf = Buffer.alloc(width * height * 4);
        for (let i = 0; i < width * height; i++) {
            buf[i * 4] = 200;
            buf[i * 4 + 1] = 180;
            buf[i * 4 + 2] = 160;
            buf[i * 4 + 3] = 255;
        }
        return asShot(nativeImage.createFromBitmap(buf, { width, height }));
    };
    return Object.assign(state, {
        size: async () => ({ w: 1440, h: 900 }),
        shot: async (width: number, height: number) => draw(width, height),
        zoom: async (_x: number, _y: number, w: number, h: number) => {
            const s = Math.min(1, SHOT_MAX_W / w, SHOT_MAX_H / h);
            return draw(Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s)));
        }
    });
}
