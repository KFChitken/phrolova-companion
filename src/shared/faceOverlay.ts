// Names of the face overlays that natural blushing adds (see blushAdapt.ts) and of the morphs that blush or cry.
// They are expressions, not parts of her outfit: the 隐藏部件 window leaves them out. Kept apart from blushAdapt.ts so
// the pages that only need the names do not load the adapter.

export const SOFT_BLUSH_MATERIAL = "頬染め(自动)";
export const DEEP_BLUSH_MATERIAL = "頬染め濃(自动)";
export const BLUSH_LINES_MATERIAL = "頬染め線(自动)";
export const TEARS_MATERIAL = "涙(自动)";

/** This code's overlays, and the ones in the hand-fixed models (弗洛洛_表情修正.pmx and its LUNA / hooded versions) */
const OVERLAY_MATERIALS = new Set([
    SOFT_BLUSH_MATERIAL, DEEP_BLUSH_MATERIAL, BLUSH_LINES_MATERIAL, TEARS_MATERIAL, "頬染め", "頬染め2", "頬染め線", "Facial_涙"
]);

/** A material that is a blush or tears overlay on her face, not a part of her to hide */
export const isFaceOverlayMaterial = (name: string): boolean => OVERLAY_MATERIALS.has(name.trim());

/** A morph that blushes or cries: an expression, not an outfit switch, even when it fades a material in */
export const isBlushOrTearMorph = (name: string): boolean => /^(照れ|照れ2|FaceRed|頬染め|赤面|涙|泪)$/.test(name.trim());
