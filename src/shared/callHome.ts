// Her home behind her in a video call: a picture of one of her rooms (the study-style rooms, rendered in Blender),
// in the lighting of the hour, cut to the phone's shape and blurred like a phone camera's portrait mode, so she
// looks like she is calling from home. Which room: the one she is in, else the first of her study, bedroom and roof
// terrace (the washroom is not a place to call from). Pure code: the main process picks the room, the call window
// paints it, the tests check both.
import type { PartChoice } from "./parts.ts";
import type { SkyPlace } from "./sky.ts";
import { anchorOf, anchorPose, plateUv, ROOM_KINDS, type RoomKind, type SkyNow, type StudyScene, type StudyVariant, variantFor } from "./study.ts";

/** The rooms a call can show behind her */
export const CALL_ROOM_KINDS: readonly RoomKind[] = ["study", "bedroom", "deck"];

export interface CallHome {
    /** The room's background id ("room:…", see shared/call.ts) */
    id: string;
    /** Which room, as the phone names it: 书房, 卧室, 观景台 */
    label: string;
    /** Size the pictures were rendered at */
    width: number;
    height: number;
    /** One picture per lighting, full paths on the Mac */
    plates: { variant: string; file: string }[];
    variants: StudyVariant[];
    /** Out of doors: where you are, for the light of day (null: worked out from the time zone) */
    place: SkyPlace | null;
    /** Where across the picture to centre the phone-shaped piece (0 left .. 1 right): the window, the balustrade or her seat */
    center: number;
    /** What she wears in that room (left out: what she wears as your pet) */
    wear?: { model: string | null; parts: PartChoice };
}

/** What to look at behind her, in order: the window, the balustrade, her seat, her desk */
const LOOK_AT = ["window", "rail", "seat", "desk"] as const;

/**
 * A room as a call's background, through the camera you last looked through there (else its first view that has
 * pictures). null: not a room to call from, or nothing rendered.
 */
export function callHomeOf(scene: StudyScene, dir: string, viewId: string | null, place: SkyPlace | null, id = "room:00000000", label = ROOM_KINDS[scene.kind].label): CallHome | null {
    if (!CALL_ROOM_KINDS.includes(scene.kind)) return null;
    const view = scene.views.find((v) => v.id === viewId && v.plates.length > 0) ?? scene.views.find((v) => v.plates.length > 0);
    if (!view) return null;
    let center = 0.5;
    for (const name of LOOK_AT) {
        const a = anchorOf(scene, name);
        const uv = a ? plateUv(view, anchorPose(a).pos) : null;
        // (only across: a balustrade or a seat is marked on the floor, which a close view may leave below its edge)
        if (uv && uv[0] > 0.1 && uv[0] < 0.9) {
            center = uv[0];
            break;
        }
    }
    const base = dir.replace(/[\\/]+$/, "");
    return {
        id,
        label,
        width: view.width,
        height: view.height,
        plates: view.plates.map((p) => ({ variant: p.variant, file: `${base}/${p.file}` })),
        variants: scene.variants,
        place,
        center
    };
}

/** Out of doors (a room whose lightings follow the sun) */
export const callHomeOutdoors = (home: CallHome): boolean => home.variants.some((v) => !!v.phase);

/** The picture for now: the lighting of the hour (out of doors: of where the sun is); never the lamps-out one */
export function callHomePlate(home: CallHome, hour: number, sky: SkyNow | null): string | null {
    const v = variantFor(home.variants, hour, false, false, sky);
    return (home.plates.find((p) => p.variant === v?.id) ?? home.plates[0])?.file ?? null;
}

export interface CallHomeCrop {
    sx: number;
    sy: number;
    sw: number;
    sh: number;
    dx: number;
    dy: number;
    dw: number;
    dh: number;
}

/**
 * Where to take the phone-shaped piece from a picture of imgW×imgH, for a background of outW×outH: the picture
 * covers it, a little closer than the room's own view (`zoom`), centred across on `center` and a little above the
 * middle (where a window or a head is), kept inside the picture. It is drawn `pad` pixels past each edge, so a blur
 * has picture to take from there and the edges don't darken.
 */
export function callHomeCrop(imgW: number, imgH: number, outW: number, outH: number, center: number, pad: number, zoom = 1.15): CallHomeCrop {
    const dw = outW + 2 * pad;
    const dh = outH + 2 * pad;
    const scale = Math.max(dw / imgW, dh / imgH) * Math.max(1, zoom);
    const sw = Math.min(imgW, dw / scale);
    const sh = Math.min(imgH, dh / scale);
    const clamp = (v: number, hi: number): number => Math.max(0, Math.min(hi, v));
    return { sx: clamp(center * imgW - sw / 2, imgW - sw), sy: clamp(0.45 * imgH - sh / 2, imgH - sh), sw, sh, dx: -pad, dy: -pad, dw, dh };
}
