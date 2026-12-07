// Her avatar on the phone: the picture she picked (see life/avatar.ts) as the in-app avatar, and the same picture
// as the home-screen icon. Icons must be opaque (iPhone fills see-through parts with black), and an official
// portrait often has a see-through background, so icons are laid over the app's blue gradient.
import { createHash } from "node:crypto";

type Rgb = readonly [number, number, number];
/** The phone page's --accent and --accent-2 (light theme), the colours of the 「弗」 circle */
export const ICON_FROM: Rgb = [0x2f, 0x6b, 0xff];
export const ICON_TO: Rgb = [0x19, 0xb5, 0xff];

/**
 * Lays a BGRA bitmap (Electron's NativeImage.toBitmap) over a 135° gradient and returns an opaque copy.
 * Electron's bitmaps are usually premultiplied; a pixel brighter than its alpha shows one that isn't.
 */
export function flattenBgra(bitmap: Buffer, width: number, height: number, from: Rgb = ICON_FROM, to: Rgb = ICON_TO): Buffer {
    const out = Buffer.alloc(width * height * 4);
    let premultiplied = true;
    for (let i = 0; i < bitmap.length && premultiplied; i += 4) {
        const a = bitmap[i + 3]!;
        if (bitmap[i]! > a || bitmap[i + 1]! > a || bitmap[i + 2]! > a) premultiplied = false;
    }
    const span = Math.max(1, width + height - 2);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 4;
            const t = (x + y) / span;
            const a = bitmap[i + 3]! / 255;
            for (let c = 0; c < 3; c++) {
                // BGRA: byte 0 is blue, byte 2 is red
                const rgb = 2 - c;
                const bg = from[rgb]! + (to[rgb]! - from[rgb]!) * t;
                const src = bitmap[i + c]!;
                out[i + c] = Math.round(premultiplied ? src + bg * (1 - a) : src * a + bg * (1 - a));
            }
            out[i + 3] = 255;
        }
    }
    return out;
}

/** A short, address-safe version name for her avatar (changes whenever she picks another one) */
export function avatarKey(file: string, at: string): string {
    return createHash("sha1").update(`${file}\n${at}`).digest("hex").slice(0, 12);
}
