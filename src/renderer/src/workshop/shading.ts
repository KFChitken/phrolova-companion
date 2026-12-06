// Soft shading in the workshop: each material's toon texture is swapped for a smooth gradient (shared/shading.ts) that
// keeps the colour of the model's own shade, and swapped back when the model's own look is chosen again.
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { Scene } from "@babylonjs/core/scene";
import type { MmdStandardMaterial } from "babylon-mmd/esm/Loader/mmdStandardMaterial";

import { keepsOwnShading, RAMP_SIZE, rampPixels, shadeHue, type RGB } from "../../../shared/shading";

interface Entry {
    original: Texture | null;
    ramp: RawTexture;
    /** The model's author made this part look the same in any light (eyes, highlights...): it keeps its own toon */
    keepOwn: boolean;
    /** The hue of the model's own shade and its lit colour, once read from the toon texture */
    shade: RGB;
    lit: RGB;
}

/** Waits until a texture has loaded (or gives up after a while) */
function whenReady(tex: BaseTexture, ms = 5000): Promise<boolean> {
    if (tex.isReady()) return Promise.resolve(true);
    return new Promise((resolve) => {
        const start = performance.now();
        const tick = (): void => {
            if (tex.isReady()) resolve(true);
            else if (performance.now() - start > ms) resolve(false);
            else setTimeout(tick, 50);
        };
        tick();
    });
}

/** The colours at both ends of a toon texture (v ≈ 0.02 = shade, v ≈ 0.98 = lit), down its middle column */
async function toonEnds(tex: Texture): Promise<{ shade: RGB; lit: RGB } | null> {
    if (!(await whenReady(tex))) return null;
    const size = tex.getSize();
    if (!size.width || !size.height) return null;
    const data = await tex.readPixels()?.catch(() => null);
    if (!data) return null;
    const scale = data instanceof Uint8Array || data instanceof Uint8ClampedArray ? 1 / 255 : 1;
    const values = data as unknown as ArrayLike<number>;
    const at = (v: number): RGB => {
        // readPixels gives rows bottom first, the way the shader's v counts
        const row = Math.min(size.height - 1, Math.max(0, Math.round(v * (size.height - 1))));
        const col = Math.floor(size.width / 2);
        const i = (row * size.width + col) * 4;
        return [values[i]! * scale, values[i + 1]! * scale, values[i + 2]! * scale];
    };
    return { shade: at(0.02), lit: at(0.98) };
}

export class SoftShading {
    private entries = new Map<MmdStandardMaterial, Entry>();
    private softness = 0.6;
    private depth = 0.6;
    private on = false;

    constructor(private readonly scene: Scene) {}

    /**
     * Switch the model's materials to the smooth gradient (on) or back to their own toon textures. flag = the PMX
     * material flags (which shadows it takes part in).
     */
    apply(materials: { material: MmdStandardMaterial; flag: number }[], on: boolean, softness: number, depth: number): void {
        const changed = softness !== this.softness || depth !== this.depth;
        this.softness = softness;
        this.depth = depth;
        this.on = on;
        for (const { material: m, flag } of materials) {
            let e = this.entries.get(m);
            if (!e && !on) continue;
            if (!e) e = this.add(m, flag);
            else if (changed) e.ramp.update(rampPixels(softness, depth, e.shade, e.lit));
            this.show(m, e);
        }
    }

    private show(m: MmdStandardMaterial, e: Entry): void {
        const want = this.on && !e.keepOwn ? e.ramp : e.original;
        if (m.toonTexture !== want) m.toonTexture = want;
    }

    private add(m: MmdStandardMaterial, flag: number): Entry {
        const shade: RGB = [1, 1, 1];
        const lit: RGB = [1, 1, 1];
        const ramp = RawTexture.CreateRGBATexture(
            rampPixels(this.softness, this.depth, shade, lit),
            1,
            RAMP_SIZE,
            this.scene,
            false,
            false,
            Texture.BILINEAR_SAMPLINGMODE
        );
        ramp.name = "soft-shading";
        ramp.wrapU = Texture.CLAMP_ADDRESSMODE;
        ramp.wrapV = Texture.CLAMP_ADDRESSMODE;
        const e: Entry = { original: m.toonTexture, ramp, keepOwn: keepsOwnShading(flag, null), shade, lit };
        this.entries.set(m, e);
        // keep the model's own shade colour (a warm skin shade stays warm); the gradient updates when it is known,
        // and a toon with no shade at all (eyes) means the part keeps its own after all
        if (e.original) {
            void toonEnds(e.original).then((ends) => {
                if (!ends || this.entries.get(m) !== e) return;
                e.shade = shadeHue(ends.shade);
                e.lit = ends.lit.map((c) => Math.max(c, 0.6)) as RGB;
                e.ramp.update(rampPixels(this.softness, this.depth, e.shade, e.lit));
                e.keepOwn = keepsOwnShading(flag, ends);
                this.show(m, e);
            });
        }
        return e;
    }

    /** Give every material its own toon texture back and free the gradients (model unloaded or changed) */
    reset(): void {
        for (const [m, e] of this.entries) {
            if (m.toonTexture === e.ramp) m.toonTexture = e.original;
            e.ramp.dispose();
        }
        this.entries.clear();
    }

    get active(): boolean {
        return this.on;
    }
}
