// A picture you give her (dropped on her, put in the chat window, or sent from the phone): one JPEG of at most
// PICTURE_SIDE on its longest side, kept in memory for one reply only (like 「让她看一眼」, nothing is saved).
// The pages shrink what Chromium can decode before sending it; a file they couldn't decode (HEIC…) is read here,
// through macOS's Quick Look, which also turns a photo the way it was taken.
import { readFile, stat } from "node:fs/promises";

import { nativeImage, type NativeImage } from "electron";

import { PICTURE_MAX_BYTES, PICTURE_SIDE } from "../../shared/sense";
import type { Shot } from "./vision";

/** A file bigger than this is not read (a camera's RAW photo, a poster) */
const MAX_FILE_BYTES = 60 * 1024 * 1024;

/** The size a picture is shrunk to so its longest side is at most `max` (never made bigger) */
export function fitSide(width: number, height: number, max: number): { width: number; height: number } {
    const long = Math.max(width, height);
    if (long <= max || long <= 0) return { width, height };
    const k = max / long;
    return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/** PNG or JPEG, by the first bytes (anything else is left to macOS) */
export function imageType(buf: Uint8Array): "image/png" | "image/jpeg" | null {
    if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
    return null;
}

/** A JPEG's EXIF orientation (1 = as stored; 2–8 = turned or mirrored when shown), 1 when it says nothing */
export function jpegOrientation(buf: Uint8Array): number {
    const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
    let i = 2;
    while (i + 4 <= b.length && b[i] === 0xff) {
        const marker = b[i + 1]!;
        if (marker === 0xda || marker === 0xd9) break; // the picture itself starts: no EXIF before it
        const len = b.readUInt16BE(i + 2);
        if (marker === 0xe1 && b.toString("latin1", i + 4, i + 10) === "Exif\0\0") {
            const t = i + 10;
            if (t + 8 > b.length) return 1;
            const le = b.toString("latin1", t, t + 2) === "II";
            const u16 = (o: number): number => (o + 2 <= b.length ? (le ? b.readUInt16LE(o) : b.readUInt16BE(o)) : 0);
            const u32 = (o: number): number => (o + 4 <= b.length ? (le ? b.readUInt32LE(o) : b.readUInt32BE(o)) : 0);
            const ifd = t + u32(t + 4);
            const count = u16(ifd);
            for (let k = 0; k < count; k++) {
                const e = ifd + 2 + k * 12;
                if (u16(e) === 0x0112) {
                    const v = u16(e + 8);
                    return v >= 1 && v <= 8 ? v : 1;
                }
            }
            return 1;
        }
        i += 2 + len;
    }
    return 1;
}

/** Transparent parts on white (a JPEG has no transparency: they would come out black, hiding dark lines) */
function onWhite(img: NativeImage): NativeImage {
    const { width, height } = img.getSize();
    const px = img.toBitmap();
    let clear = false;
    for (let i = 3; i < px.length; i += 4) {
        if (px[i]! < 255) {
            clear = true;
            break;
        }
    }
    if (!clear) return img;
    // the bitmap's colours are premultiplied by alpha: what shows through is white times (1 - alpha)
    for (let i = 0; i < px.length; i += 4) {
        const cover = 255 - px[i + 3]!;
        px[i] = Math.min(255, px[i]! + cover);
        px[i + 1] = Math.min(255, px[i + 1]! + cover);
        px[i + 2] = Math.min(255, px[i + 2]! + cover);
        px[i + 3] = 255;
    }
    return nativeImage.createFromBitmap(px, { width, height });
}

/** The picture for her: shrunk, on white, as a JPEG */
function shotOf(img: NativeImage, name: string): Shot | null {
    if (img.isEmpty()) return null;
    const size = img.getSize();
    if (size.width < 2 || size.height < 2) return null;
    const fit = fitSide(size.width, size.height, PICTURE_SIDE);
    const small = fit.width !== size.width || fit.height !== size.height ? img.resize({ width: fit.width, height: fit.height, quality: "good" }) : img;
    const flat = onWhite(small);
    const got = flat.getSize();
    return { mediaType: "image/jpeg", data: flat.toJPEG(85).toString("base64"), width: got.width, height: got.height, what: name ? `图片「${name}」` : "一张图片", picture: name };
}

/** A picture a page already shrank (PNG or JPEG bytes) */
export function pictureFromBytes(buf: Uint8Array, name: string): Shot | null {
    if (buf.length > PICTURE_MAX_BYTES || !imageType(buf)) return null;
    return shotOf(nativeImage.createFromBuffer(Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength)), name);
}

/** A picture file on this Mac (one a page couldn't read itself) */
export async function pictureFromPath(path: string, name: string): Promise<Shot | null> {
    const info = await stat(path);
    if (!info.isFile() || info.size > MAX_FILE_BYTES) return null;
    const buf = await readFile(path);
    const type = imageType(buf);
    // PNG, and a JPEG shown as stored, are read as they are; the rest (HEIC, a turned photo, WebP…) through Quick Look
    let img = type === "image/png" || (type === "image/jpeg" && jpegOrientation(buf) === 1) ? nativeImage.createFromBuffer(buf) : nativeImage.createEmpty();
    if (img.isEmpty() && (process.platform === "darwin" || process.platform === "win32")) {
        try {
            img = await nativeImage.createThumbnailFromPath(path, { width: PICTURE_SIDE, height: PICTURE_SIDE });
        } catch {
            img = nativeImage.createEmpty();
        }
    }
    if (img.isEmpty() && type) img = nativeImage.createFromBuffer(buf);
    return shotOf(img, name);
}
