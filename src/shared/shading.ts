// Soft shading for the workshop: the gradient that replaces a material's toon texture.
// An MMD material looks its toon texture up with how much a point faces the light (0 = away or in shadow, 1 = straight
// at it), so the texture decides the whole turn from light to shade. Most toon textures make that a hard step (the
// cel look); this works out a smooth one instead, keeping the colour of the model's own shade.
// Pure maths (no Babylon), shared with the tests.

export type RGB = [number, number, number];

/** Rows in a gradient texture; row i is looked up at v = (i + 0.5) / RAMP_SIZE */
export const RAMP_SIZE = 64;

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * The hue of a toon texture's shaded end, scaled so its brightest channel is 1 (how dark it gets is up to the
 * 暗部深浅 slider). Near-black or missing → neutral.
 */
export function shadeHue(dark: RGB | null): RGB {
    if (!dark) return [1, 1, 1];
    const max = Math.max(...dark);
    if (!(max > 0.05)) return [1, 1, 1];
    return dark.map((c) => clamp01(c / max)) as RGB;
}

/**
 * The colour the material is multiplied by at v (0 = facing away from the light, 1 = facing it).
 * softness 0 = a sharp line a little past the middle (most of her lit, like a cel look), 1 = as gradual as real light
 * (Lambert). depth 0 = no shade at all, 1 = black (only the ambient light left). shade = the hue of the shaded side, lit = the lit side.
 */
export function rampColor(v: number, softness: number, depth: number, shade: RGB, lit: RGB = [1, 1, 1]): RGB {
    const s = clamp01(softness);
    const d = clamp01(depth);
    const width = 0.03 + 0.97 * s;
    const centre = 0.5 - 0.2 * (1 - s);
    const t = clamp01((v - centre) / width + 0.5);
    const smooth = t * t * (3 - 2 * t);
    const g = mix(smooth, t, s);
    // the shaded side: the shade's hue, darker as depth grows; at depth 0 the same as the lit side, at 1 black, so
    // only the ambient light is left there. (Every light but the ambient goes through this gradient, so a lighter
    // shaded side also brightens what the rim light or a light from behind does not reach.)
    const k = 1 - d;
    const tint = Math.min(1, d * 3);
    return [0, 1, 2].map((i) => {
        const dark = mix(lit[i]!, shade[i]! * k, tint);
        return clamp01(mix(dark, lit[i]!, g));
    }) as RGB;
}

/** PMX material flags that concern shadows: casts on the floor, casts on the model, receives from the model */
export const PMX_GROUND_SHADOW = 0x02;
export const PMX_CAST_SELF_SHADOW = 0x04;
export const PMX_RECEIVE_SELF_SHADOW = 0x08;

/**
 * Whether a material should keep its own toon texture even under soft shading: the model's author made it look the
 * same in any light. Two signs of that: a toon texture with no shade at all (one colour top to bottom, like the
 * eyes' toon_no.png on Phrolova), or a material kept out of every shadow (no floor shadow, not casting, not receiving:
 * eye whites, eye highlights, blush, effects). `ends` is unknown (null) until the toon texture has been read.
 */
export function keepsOwnShading(flag: number, ends: { shade: RGB; lit: RGB } | null): boolean {
    if ((flag & (PMX_GROUND_SHADOW | PMX_CAST_SELF_SHADOW | PMX_RECEIVE_SELF_SHADOW)) === 0) return true;
    if (!ends) return false;
    return [0, 1, 2].every((i) => Math.abs(ends.shade[i]! - ends.lit[i]!) <= 2 / 255);
}

/** A 1 × RAMP_SIZE RGBA texture of the gradient, bottom row first (v = 0) */
export function rampPixels(softness: number, depth: number, shade: RGB, lit: RGB = [1, 1, 1]): Uint8Array {
    const out = new Uint8Array(RAMP_SIZE * 4);
    for (let i = 0; i < RAMP_SIZE; i++) {
        const c = rampColor((i + 0.5) / RAMP_SIZE, softness, depth, shade, lit);
        out[i * 4] = Math.round(c[0] * 255);
        out[i * 4 + 1] = Math.round(c[1] * 255);
        out[i * 4 + 2] = Math.round(c[2] * 255);
        out[i * 4 + 3] = 255;
    }
    return out;
}
