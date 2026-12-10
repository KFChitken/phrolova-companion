// A picture you give her: how it is shrunk and what is read from its first bytes (decoding itself is Electron's,
// checked in the smoke test).
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ nativeImage: {} }));

import { fitSide, imageType, jpegOrientation } from "../../src/main/sense/picture";

/** A JPEG's first bytes with an EXIF block that says `orientation` (little- or big-endian) */
function jpegWithExif(orientation: number, le: boolean): Uint8Array {
    const u16 = (v: number): number[] => (le ? [v & 0xff, v >> 8] : [v >> 8, v & 0xff]);
    const u32 = (v: number): number[] => (le ? [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24] : [v >>> 24, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff]);
    const tiff = [...(le ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8), ...u16(1), ...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientation), 0, 0, ...u32(0)];
    const app1 = [...Buffer.from("Exif\0\0", "latin1"), ...tiff];
    return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xe1, (app1.length + 2) >> 8, (app1.length + 2) & 0xff, ...app1, 0xff, 0xda, 0, 0]);
}

describe("a picture you give her", () => {
    it("is shrunk to 1280 on its longest side, never made bigger", () => {
        expect(fitSide(4032, 3024, 1280)).toEqual({ width: 1280, height: 960 });
        expect(fitSide(1170, 2532, 1280)).toEqual({ width: 591, height: 1280 });
        expect(fitSide(800, 600, 1280)).toEqual({ width: 800, height: 600 });
        expect(fitSide(10000, 1, 1280)).toEqual({ width: 1280, height: 1 });
    });

    it("PNG and JPEG are known by their first bytes; anything else is left to macOS", () => {
        expect(imageType(Buffer.from("89504e470d0a1a0a00", "hex"))).toBe("image/png");
        expect(imageType(Buffer.from("ffd8ffe000104a4649", "hex"))).toBe("image/jpeg");
        expect(imageType(Buffer.from("000000186674797068656963", "hex"))).toBeNull(); // HEIC
        expect(imageType(Buffer.from("GIF89a", "latin1"))).toBeNull();
        expect(imageType(new Uint8Array())).toBeNull();
    });

    it("reads a photo's EXIF orientation, so a turned photo goes through Quick Look", () => {
        expect(jpegOrientation(jpegWithExif(6, true))).toBe(6);
        expect(jpegOrientation(jpegWithExif(3, false))).toBe(3);
        expect(jpegOrientation(jpegWithExif(1, true))).toBe(1);
        expect(jpegOrientation(Buffer.from("ffd8ffe000104a46494600", "hex"))).toBe(1);
        // cut short or nonsense: as stored
        expect(jpegOrientation(jpegWithExif(6, true).slice(0, 20))).toBe(1);
        expect(jpegOrientation(jpegWithExif(42, true))).toBe(1);
    });
});
