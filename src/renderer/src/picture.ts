// A picture you give her, shrunk on the page before it goes anywhere: at most PICTURE_SIDE on its longest side, as
// a JPEG on white (transparent parts would otherwise come out black). Used by the pet, the chat window and the
// phone page. A file the browser can't decode (HEIC in Chromium) gives null: the Mac reads it from its path instead.
import { PICTURE_SIDE } from "../../shared/sense";

/** Files bigger than this are not opened on the page (a camera's RAW photo, a huge poster) */
const MAX_DECODE_BYTES = 60 * 1024 * 1024;

export interface ShrunkPicture {
    data: Uint8Array;
    width: number;
    height: number;
}

type Drawable = { source: CanvasImageSource; width: number; height: number; close: () => void };

async function decode(file: Blob): Promise<Drawable | null> {
    try {
        const bmp = await createImageBitmap(file);
        return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
        // older Safari can't make a bitmap of every picture an <img> can show
    }
    const url = URL.createObjectURL(file);
    try {
        const img = new Image();
        img.src = url;
        await img.decode();
        if (!img.naturalWidth || !img.naturalHeight) return null;
        return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => undefined };
    } catch {
        return null;
    } finally {
        URL.revokeObjectURL(url);
    }
}

export async function shrinkPicture(file: Blob, maxSide = PICTURE_SIDE): Promise<ShrunkPicture | null> {
    if (!file.size || file.size > MAX_DECODE_BYTES) return null;
    const pic = await decode(file);
    if (!pic) return null;
    try {
        const k = Math.min(1, maxSide / Math.max(pic.width, pic.height));
        const width = Math.max(1, Math.round(pic.width * k));
        const height = Math.max(1, Math.round(pic.height * k));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(pic.source, 0, 0, width, height);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
        if (!blob) return null;
        return { data: new Uint8Array(await blob.arrayBuffer()), width, height };
    } finally {
        pic.close();
    }
}

/** Base64 of some bytes (for a JSON request) */
export function toBase64(data: Uint8Array): string {
    let s = "";
    for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
    return btoa(s);
}
