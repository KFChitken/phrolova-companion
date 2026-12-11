// 组合: a whole stage kept as one small file in ~/Documents/弗洛洛工坊/组合/ (who stands where, wearing which model,
// in which pose, with which keyframes or dance, and the dance's camera and music), so it comes back with one click.
// Each person's own pose and keyframes are saved beside it as ordinary MMD files (组合/<name>/1 弗洛洛 姿势.vpd...),
// which MMD opens too; dances, cameras and music are not copied: the combo points at them where they are.

import { MAX_SETS, normalizeSetMember, type SetMember } from "./sets.ts";
import { normalizePlacement, type Placement } from "./cast.ts";
import { emptyTweak, GAZES, type Gaze, normalizeTweak, type SavedTweak, type WorkshopState } from "./workshop.ts";

/**
 * Where a file the combo points at is: in the library (姿势 / 动作, path from that folder), anywhere else (a whole
 * path), or, between the window and the main process only, a ref the main process handed out (the window never
 * sees paths of files it did not pick).
 */
export type ComboSpot = { library: "pose" | "motion"; file: string } | { path: string } | { ref: string };

export interface ComboLink {
    /** File name without the extension (what is shown) */
    name: string;
    at: ComboSpot;
    /** The file's extension, lower case with the dot (filled in when a combo is opened: music needs it) */
    ext?: string;
}

export interface ComboPerson {
    /** The model's file */
    model: string;
    place: Placement;
    hidden: boolean;
    gaze: Gaze;
    /** Her pose: a .vpd in the combo's folder (null: she starts from the pet's arms) */
    pose: string | null;
    /** Her keyframes: a .vmd in the combo's folder (with the workshop's .json beside it) */
    keys: string | null;
    motionName: string | null;
    /** A motion from a file playing on her, with the face files played on top of it */
    dance: ComboLink | null;
    faces: ComboLink[];
    /** What was changed on top of her dance while it played (边播边调) */
    tweak?: SavedTweak;
}

export interface ComboStage {
    /** The dance's camera: a camera file, or the camera track of the first dance that has one */
    camera: ComboLink | { name: string; own: true } | null;
    /** The view follows the camera */
    follow: boolean;
    music: ComboLink | null;
    musicOn: boolean;
    /** Frames the music starts after the motion's first frame */
    offset: number;
}

/** A stage or prop of 场景道具 on the stage: where it was (or who held it), and the motion it played */
export interface ComboSet {
    member: SetMember;
    motion: ComboLink | null;
}

export interface ComboFile {
    app: "phrolova-workshop";
    version: 1;
    kind: "combo";
    people: ComboPerson[];
    /** Who was being edited */
    selected: number;
    stage: ComboStage;
    /** Stages and props (left out when there were none, as in combos saved before they could be put on the stage) */
    sets?: ComboSet[];
}

/** Up to this many people (the stage's own limit is lower; a file from a later version may hold more) */
const MAX_PEOPLE = 8;
/** What the autosave before opening a combo is called (opening it goes back) */
export const BEFORE_COMBO = "换组合之前";

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown, max = 600): string | null => (typeof v === "string" && v && v.length <= max && !v.includes("\u0000") ? v : null);

/** A plain file name inside the combo's folder (no folders, not hidden), with one of the extensions */
export function comboFileName(v: unknown, exts: readonly string[]): string | null {
    const s = str(v, 200);
    if (!s || s.startsWith(".") || /[/\\]/.test(s)) return null;
    return exts.some((e) => s.toLowerCase().endsWith(e)) ? s : null;
}

export function normalizeSpot(raw: unknown): ComboSpot | null {
    const r = obj(raw);
    if ((r.library === "pose" || r.library === "motion") && str(r.file)) return { library: r.library, file: r.file as string };
    if (str(r.path, 4096)) return { path: r.path as string };
    if (str(r.ref, 64)) return { ref: r.ref as string };
    return null;
}

function normalizeLink(raw: unknown): ComboLink | null {
    const r = obj(raw);
    const at = normalizeSpot(r.at);
    const name = str(r.name, 200);
    if (!at || !name) return null;
    return typeof r.ext === "string" && /^\.[a-z0-9]{1,5}$/.test(r.ext) ? { name, at, ext: r.ext } : { name, at };
}

/** A combo as read from disk or sent by the window, cleaned (null: not one of the workshop's combos) */
export function normalizeCombo(raw: unknown): ComboFile | null {
    const r = obj(raw);
    if (r.app !== "phrolova-workshop" || r.kind !== "combo" || !Array.isArray(r.people)) return null;
    const people: ComboPerson[] = [];
    for (const p of r.people.slice(0, MAX_PEOPLE)) {
        const m = obj(p);
        const model = str(m.model, 4096);
        if (!model) continue;
        people.push({
            model,
            place: normalizePlacement(m.place),
            hidden: m.hidden === true,
            gaze: GAZES.includes(m.gaze as Gaze) ? (m.gaze as Gaze) : "fixed",
            pose: comboFileName(m.pose, [".vpd"]),
            keys: comboFileName(m.keys, [".vmd"]),
            motionName: str(m.motionName, 200),
            dance: normalizeLink(m.dance),
            faces: Array.isArray(m.faces) ? m.faces.map(normalizeLink).filter((x): x is ComboLink => !!x).slice(0, 4) : []
        });
        const tweak = normalizeTweak(m.tweak);
        if (tweak && !emptyTweak(tweak)) people[people.length - 1]!.tweak = { morphs: tweak.morphs };
    }
    if (!people.length) return null;
    const s = obj(r.stage);
    const cam = obj(s.camera);
    const camera = cam.own === true && str(cam.name, 200) ? { name: cam.name as string, own: true as const } : normalizeLink(s.camera);
    const offset = Number(s.offset);
    const selected = Number(r.selected);
    const sets: ComboSet[] = [];
    for (const x of Array.isArray(r.sets) ? r.sets.slice(0, MAX_SETS) : []) {
        const member = normalizeSetMember(obj(x).member);
        if (member) sets.push({ member, motion: normalizeLink(obj(x).motion) });
    }
    return {
        app: "phrolova-workshop",
        version: 1,
        kind: "combo",
        people,
        selected: Number.isInteger(selected) && selected >= 0 && selected < people.length ? selected : 0,
        stage: {
            camera,
            follow: s.follow !== false,
            music: normalizeLink(s.music),
            musicOn: s.musicOn !== false,
            offset: Number.isFinite(offset) ? Math.round(Math.max(-30 * 600, Math.min(30 * 600, offset))) : 0
        },
        ...(sets.length ? { sets } : {})
    };
}

export type LinkRole = "dance" | "face" | "camera" | "music" | "set";

/**
 * The combo with each file it points at moved (refs to spots when saving, spots to refs when opening); a file that
 * `move` gives nothing for is left out (a dance that is gone: she keeps her own pose).
 */
export function mapLinks(c: ComboFile, move: (link: ComboLink, role: LinkRole) => ComboLink | null): ComboFile {
    const map = (link: ComboLink | null, role: LinkRole): ComboLink | null => (link ? move(link, role) : null);
    const cam = c.stage.camera;
    return {
        ...c,
        people: c.people.map((p) => {
            const dance = map(p.dance, "dance");
            return { ...p, dance, faces: dance ? p.faces.map((f) => map(f, "face")).filter((f): f is ComboLink => !!f) : [] };
        }),
        stage: {
            ...c.stage,
            camera: cam && "at" in cam ? map(cam, "camera") : cam ? { ...cam } : null,
            music: map(c.stage.music, "music")
        },
        ...(c.sets ? { sets: c.sets.map((x) => ({ member: x.member, motion: map(x.motion, "set") })) } : {})
    };
}

/** What the window gets when it opens a combo: the combo (its files as refs) and each person's own files */
export interface OpenedCombo {
    name: string;
    combo: ComboFile;
    /** Per person: her pose and keyframe files from the combo's folder, with the workshop's .json beside each */
    files: { pose: OpenedFile | null; keys: OpenedFile | null }[];
    /** Files and models that could not be found (left out) */
    missing: string[];
    /** The model list, when opening it put a model it needs back into the wardrobe */
    models: WorkshopState["models"] | null;
}

export interface OpenedFile {
    name: string;
    data: Uint8Array;
    sidecar: Record<string, unknown> | null;
}

/** One person's own file as the window sends it to be saved in the combo's folder */
export interface ComboOwnFile {
    /** File name with its extension (.vpd / .vmd) */
    name: string;
    data: Uint8Array;
    /** The workshop's .json beside it */
    sidecar: unknown;
}
