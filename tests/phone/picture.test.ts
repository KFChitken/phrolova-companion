import { describe, expect, it } from "vitest";

import { avatarKey, flattenBgra, ICON_FROM, ICON_TO } from "../../src/main/phone/picture";
import { pictureFor } from "../../src/shared/phone";

/** BGRA pixels from [r, g, b, a] */
const bgra = (...px: [number, number, number, number][]): Buffer => Buffer.from(px.flatMap(([r, g, b, a]) => [b, g, r, a]));
const rgbAt = (buf: Buffer, i: number): number[] => [buf[i * 4 + 2]!, buf[i * 4 + 1]!, buf[i * 4]!, buf[i * 4 + 3]!];

describe("home-screen icons from her avatar", () => {
    it("fills see-through parts with the app's gradient and keeps opaque parts as they are", () => {
        // 2×2: top-left see-through, top-right opaque red, bottom-left half-covered (premultiplied) white, bottom-right see-through
        const out = flattenBgra(bgra([0, 0, 0, 0], [200, 10, 10, 255], [128, 128, 128, 128], [0, 0, 0, 0]), 2, 2);
        expect(rgbAt(out, 0)).toEqual([...ICON_FROM, 255]); // the gradient starts top-left
        expect(rgbAt(out, 1)).toEqual([200, 10, 10, 255]);
        expect(rgbAt(out, 3)).toEqual([...ICON_TO, 255]); // and ends bottom-right
        const mid = rgbAt(out, 2);
        expect(mid[3]).toBe(255);
        expect(mid[0]).toBeGreaterThan(128); // half white over blue
        expect(mid[2]).toBeGreaterThan(200);
    });

    it("also reads bitmaps that aren't premultiplied", () => {
        // a bright pixel at alpha 128 can't be premultiplied: it is mixed by its alpha
        const out = flattenBgra(bgra([255, 255, 255, 128], [255, 255, 255, 128]), 2, 1, [0, 0, 0], [0, 0, 0]);
        expect(rgbAt(out, 0)).toEqual([128, 128, 128, 255]);
    });

    it("names the pictures the Mac makes", () => {
        expect(pictureFor("/avatar.png")).toBe("avatar");
        expect(pictureFor("/icons/icon-180.png")).toBe(180);
        expect(pictureFor("/icons/icon-512.png")).toBe(512);
        expect(pictureFor("/icons/icon-7.png")).toBeNull();
        expect(pictureFor("/icons/icon-180.png/x")).toBeNull();
        expect(pictureFor("/index.html")).toBeNull();
    });

    it("the avatar's version changes with the picture", () => {
        const a = avatarKey("2026-12-07.png", "2026-12-07T10:00:00.000Z");
        expect(a).toMatch(/^[0-9a-f]{12}$/);
        expect(avatarKey("2026-12-07.png", "2026-12-07T10:00:00.000Z")).toBe(a);
        expect(avatarKey("2026-12-14.png", "2026-12-14T10:00:00.000Z")).not.toBe(a);
    });
});
