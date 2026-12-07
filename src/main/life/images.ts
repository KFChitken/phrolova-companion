// The Electron side of picking an avatar: fetching from the web with the system's network settings, and reading,
// shrinking and cutting pictures with nativeImage. In tests (PHROLOVA_FAKE_CHAT=1) the web is replaced by pictures
// drawn here, so no network is needed.
import { nativeImage, net } from "electron";

import { COMMONS_API, type Crop, cropBox, type ImageTools, OFFICIAL_API, type WebFetcher } from "./avatar";

/** A plain name for the program; no personal details (Wikimedia asks programs to say who they are) */
const USER_AGENT = "PhrolovaCompanion/0.2 (personal desktop companion app)";
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

export const electronImages: ImageTools = {
    preview(data, max) {
        const img = nativeImage.createFromBuffer(data);
        if (img.isEmpty()) return null;
        const { width, height } = img.getSize();
        const scale = Math.min(1, max / Math.max(width, height));
        const small = scale < 1 ? img.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: "good" }) : img;
        return { jpeg: small.toJPEG(85), width, height };
    },
    square(data, crop: Crop, size) {
        const img = nativeImage.createFromBuffer(data);
        if (img.isEmpty()) return null;
        const { width, height } = img.getSize();
        const box = cropBox(width, height, crop);
        return img.crop({ x: box.x, y: box.y, width: box.side, height: box.side }).resize({ width: size, height: size, quality: "best" }).toPNG();
    }
};

async function get(url: string): Promise<Response> {
    const res = await net.fetch(url, { headers: { "User-Agent": USER_AGENT, "Api-User-Agent": USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
}

export const electronFetcher: WebFetcher = {
    async json(url) {
        return (await get(url)).json();
    },
    async image(url) {
        const res = await get(url);
        const type = res.headers.get("content-type") ?? "";
        if (!/^image\/(jpeg|png)/.test(type)) throw new Error(`不是图片（${type}）`);
        if (Number(res.headers.get("content-length") ?? 0) > MAX_IMAGE_BYTES) throw new Error("图片太大");
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > MAX_IMAGE_BYTES) throw new Error("图片太大");
        return buf;
    }
};

/** A soft picture drawn in code: a glow of `hue` on a dark ground, with a ring (for tests and screenshots) */
function drawn(hue: number, width = 480, height = 480): Buffer {
    const px = Buffer.alloc(width * height * 4);
    const [r0, g0, b0] = hsl(hue, 0.55, 0.6);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const dx = (x - width / 2) / (width / 2);
            const dy = (y - height * 0.45) / (height / 2);
            const d = Math.sqrt(dx * dx + dy * dy);
            const glow = Math.max(0, 1 - d);
            const ring = Math.abs(d - 0.55) < 0.025 ? 0.8 : 0;
            const k = Math.min(1, glow * 0.9 + ring);
            const i = (y * width + x) * 4;
            // BGRA
            px[i] = Math.round(24 + (b0 - 24) * k);
            px[i + 1] = Math.round(18 + (g0 - 18) * k);
            px[i + 2] = Math.round(30 + (r0 - 30) * k);
            px[i + 3] = 255;
        }
    }
    return nativeImage.createFromBitmap(px, { width, height }).toPNG();
}

function hsl(h: number, s: number, l: number): [number, number, number] {
    const f = (n: number): number => {
        const k = (n + h / 30) % 12;
        const a = s * Math.min(l, 1 - l);
        return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
    };
    return [f(0), f(8), f(4)];
}

/** The web as tests see it: a wiki with three pictures of her, Commons with a few flowers and violins */
export function fakeFetcher(): WebFetcher {
    const page = (title: string, url: string, extra: Record<string, unknown> = {}) => ({
        title,
        imageinfo: [{ thumburl: url, url, descriptionurl: `https://example.org/${encodeURIComponent(title)}`, width: 960, height: 960, mime: "image/png", ...extra }]
    });
    return {
        async json(url) {
            if (url.startsWith(OFFICIAL_API)) {
                return { query: { pages: [page("文件:弗洛洛-立绘.png", "https://fake/official/1"), page("文件:弗洛洛-头像.png", "https://fake/official/2"), page("文件:弗洛洛-表情-微笑.png", "https://fake/official/3")] } };
            }
            if (url.startsWith(COMMONS_API)) {
                const meta = { extmetadata: { Artist: { value: "<a href='#'>A. Painter</a>" }, LicenseShortName: { value: "CC BY-SA 4.0" } } };
                return {
                    query: {
                        pages: [
                            page("File:White lilies.jpg", "https://fake/commons/1", meta),
                            page("File:Violin in the dark.jpg", "https://fake/commons/2", meta),
                            page("File:Red currants.jpg", "https://fake/commons/3", meta)
                        ]
                    }
                };
            }
            throw new Error("not in the fake web");
        },
        async image(url) {
            const n = Number(url.split("/").pop()) || 1;
            return drawn(url.includes("official") ? 280 + n * 12 : 120 + n * 60);
        }
    };
}
