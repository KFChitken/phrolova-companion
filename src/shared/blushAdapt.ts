// Natural blushing for any model: after this, 照れ turns her cheeks redder the more it is turned up, 照れ2 (the
// shyest) adds a deeper, wider blush with fine pink slanted lines, and 涙 (when the model has tears) fades in.
//
// Many models hide their blush as a small mesh tucked inside the head that a vertex morph slides out, so it only
// shows (all at once) when the morph is fully on, or not at all. Here such a pop-out is moved to where it shows,
// drawn with its own material that starts fully transparent, and the morph becomes a material morph that fades that
// material in. A model with no usable blush gets one: the cheeks' skin is copied a hair in front of the face and
// painted with a blush texture this code draws (see blushTexture). The copies follow every face morph of the skin
// they were copied from, so the blush stays on the cheeks when she smiles or talks.
//
// Original files are never changed: the main process serves the adapted copy from its cache (main/blushCache.ts).
// Pure (no Node / Electron / Babylon imports), so it can be tested with plain Node.

import { BLUSH_LINES_MATERIAL, DEEP_BLUSH_MATERIAL, SOFT_BLUSH_MATERIAL, TEARS_MATERIAL } from "./faceOverlay.ts";
import { readPmxBones } from "./pmxBones.ts";
import {
    addAlpha, materialStarts, type MaterialMorphEntry, type PmxMaterial, type PmxModel, type PmxMorph, readPmx, vertexNormal,
    vertexPosition, type VertexMorphEntry, withPosition, writePmx
} from "./pmxFile.ts";

/** Bump when the result changes, so cached copies are made again */
export const BLUSH_ADAPTER_VERSION = 1;
/** Folder (next to the model, served from the cache) that the adapted model's textures are read from */
export const BLUSH_TEXTURE_DIR = "__blush__";
export type BlushTextureName = "soft" | "deep" | "lines";
export const BLUSH_TEXTURE_NAMES: readonly BlushTextureName[] = ["soft", "deep", "lines"];
/** How the adapted model names a texture (relative to the model's folder) */
export const blushTexturePath = (name: BlushTextureName): string => `${BLUSH_TEXTURE_DIR}/${BLUSH_ADAPTER_VERSION}/${name}.png`;

const SOFT_MATERIAL = SOFT_BLUSH_MATERIAL;
const DEEP_MATERIAL = DEEP_BLUSH_MATERIAL;
const LINES_MATERIAL = BLUSH_LINES_MATERIAL;

/** Names a model's own blush may have, most specific first (Kuro's official models: 照れ is manga lines, FaceRed the blush) */
const BLUSH_NAMES = ["FaceRed", "頬染め", "頬染", "ほほ染め", "ほお染め", "赤面", "赤らめ", "照れ", "脸红", "臉紅", "腮红", "红晕", "blush", "Blush"];
const TEAR_NAMES = ["涙", "泪", "眼泪", "なみだ", "tear", "tears", "Tear", "Tears"];

export type BlushOutcome = "own" | "added" | "ready" | "skipped";

export interface BlushReport {
    outcome: BlushOutcome;
    /** One line for the workshop's list, in plain Chinese */
    detail: string;
    /** The model's tears were made to fade in too */
    tears: boolean;
}

export interface BlushResult {
    report: BlushReport;
    /** The adapted model, or null when the original should be used as it is */
    data: Uint8Array | null;
}

type Vec3 = [number, number, number];

interface NewMaterial {
    material: PmxMaterial;
    /** Three vertex indices per triangle */
    tris: number[];
}

/** Where her face is, in model units: the point between the cheeks, and the eye distance as the unit */
interface FaceFrame {
    midX: number;
    eyeY: number;
    eyeZ: number;
    cheekY: number;
    /** distance between the eyes */
    d: number;
}

/** The painted area, in units of d around (midX, cheekY): x right, y up */
const RECT = { left: -1.5, right: 1.5, bottom: -0.55, top: 0.65 };
/** Where the textures have any colour (triangles outside it are not copied) */
const PAINT = { left: -1.4, right: 1.4, bottom: -0.5, top: 0.45 };

export function adaptBlush(data: Uint8Array): BlushResult {
    const skipped = (detail: string): BlushResult => ({ report: { outcome: "skipped", detail, tears: false }, data: null });
    let model: PmxModel;
    try {
        model = readPmx(data);
    } catch (e) {
        return skipped(`读不了这个模型（${(e as Error).message}）`);
    }
    if (model.softBodies > 0) return skipped("模型里有软体，不改它");
    const frame = faceFrame(data, model);
    if (!frame) return skipped("没认出脸（找不到左目、右目）");
    const work = new Adapter(model, frame);
    return work.run();
}

function faceFrame(data: Uint8Array, model: PmxModel): FaceFrame | null {
    let left: Vec3 | null = null, right: Vec3 | null = null;
    try {
        const bones = readPmxBones(data);
        left = bones.find((b) => b.name === "左目")?.pos ?? null;
        right = bones.find((b) => b.name === "右目")?.pos ?? null;
    } catch {
        // fall back to the eye materials
    }
    if (!left || !right || Math.abs(left[0] - right[0]) < 1e-4) {
        const eyes = eyeCentres(model);
        if (!eyes) return null;
        [left, right] = eyes;
    }
    const d = Math.abs(left[0] - right[0]);
    const eyeY = (left[1] + right[1]) / 2;
    return { midX: (left[0] + right[0]) / 2, eyeY, eyeZ: (left[2] + right[2]) / 2, cheekY: eyeY - 0.42 * d, d };
}

/** The centres of the left and right eye from materials named like eyes, when the model has no eye bones */
function eyeCentres(model: PmxModel): [Vec3, Vec3] | null {
    const starts = materialStarts(model);
    const points: Vec3[] = [];
    model.materials.forEach((m, i) => {
        if (!/^(目|眼|瞳|eye|Eye|EYE|黒目|眼睛|眼球)/.test(m.name.trim())) return;
        for (let k = starts[i]!; k < starts[i]! + m.indexCount; k++) points.push(vertexPosition(model.vertices[model.faces[k]!]!));
    });
    if (points.length < 6) return null;
    const mid = points.reduce((s, p) => s + p[0], 0) / points.length;
    const side = (sign: number): Vec3 | null => {
        const ps = points.filter((p) => (p[0] - mid) * sign > 0);
        if (!ps.length) return null;
        return [0, 1, 2].map((k) => ps.reduce((s, p) => s + p[k]!, 0) / ps.length) as Vec3;
    };
    const l = side(1), r = side(-1);
    return l && r ? [l, r] : null;
}

/** Material names that are never her face skin */
const NOT_FACE = /目|眼|瞳|ハイライト|まつ毛|睫|眉|まゆ|口内|口腔|唇|歯|齿|牙|舌|頬|腮|照れ|涙|泪|表情|髪|发|髮|毛|hair|eye|brow|lash|mouth|tooth|teeth|tongue|blush|tear|bang|mask|面罩|眼镜|眼鏡|glass/i;
const FACE_NAME = /顔|颜|脸|臉|face|kao|skin|肌|head|頭/i;

class Adapter {
    readonly model: PmxModel;
    readonly f: FaceFrame;
    readonly positions: Vec3[];
    readonly starts: number[];
    tears = false;

    constructor(model: PmxModel, frame: FaceFrame) {
        this.model = model;
        this.f = frame;
        this.positions = model.vertices.map(vertexPosition);
        this.starts = materialStarts(model);
    }

    /** Face-frame coordinates (units of d) of a model point */
    local(p: readonly number[]): [number, number] {
        return [(p[0]! - this.f.midX) / this.f.d, (p[1]! - this.f.cheekY) / this.f.d];
    }

    run(): BlushResult {
        const m = this.model;
        const ownGraded = this.gradedBlush();
        const shyest = this.morph("照れ2");
        if (ownGraded && shyest && isGraded(m, shyest)) {
            return { report: { outcome: "ready", detail: "本来就是开多少红多少，没改", tears: false }, data: null };
        }
        const face = this.faceMaterial();
        if (face < 0) {
            return { report: { outcome: "skipped", detail: "没认出脸上的皮肤", tears: false }, data: null };
        }
        const triangles = this.cheekTriangles(face);
        if (triangles.length < 2) {
            return { report: { outcome: "skipped", detail: "脸颊上没找到皮肤", tears: false }, data: null };
        }

        // the soft blush: the model's own (already fading, or a pop-out made to fade), else painted
        let soft: MaterialMorphEntry[] | null = ownGraded;
        const popout = soft ? null : this.popoutBlush();
        const outcome: BlushOutcome = soft || popout ? "own" : "added";
        const textures = new Map<BlushTextureName, number>();
        const texture = (name: BlushTextureName): number => {
            if (!textures.has(name)) {
                textures.set(name, m.textures.length);
                m.textures.push(blushTexturePath(name));
            }
            return textures.get(name)!;
        };
        const faceMat = m.materials[face]!;
        const deep: NewMaterial = { material: overlayMaterial(faceMat, DEEP_MATERIAL, texture("deep"), true), tris: [] };
        const lines: NewMaterial = { material: overlayMaterial(faceMat, LINES_MATERIAL, texture("lines"), true), tris: [] };
        let deepIndex: number;
        if (popout) {
            // the model's own blush: its pieces often reach past her cheeks, and a see-through piece still hides what
            // is drawn after it and behind it, so it goes last (after her hair); the deep blush and the lines lie on
            // her skin and go right after it, so the model's blush shows over them
            this.bake(popout.morph);
            const own = m.materials[popout.material]!;
            const softTris = popout.faces.flatMap((k) => [m.faces[k]!, m.faces[k + 1]!, m.faces[k + 2]!]);
            const last = this.insertMaterials(m.materials.length, [{ material: overlayMaterial(own, SOFT_MATERIAL, own.texture, false), tris: softTris }], new Set(popout.faces));
            deep.tris = this.copySkin(triangles, 0.006);
            lines.tris = this.copySkin(triangles, 0.008);
            deepIndex = this.insertMaterials(face + 1, [deep, lines], new Set());
            soft = [{ index: last + 2, op: 1, values: addAlpha(1) }];
        } else {
            // a painted blush (or the model's own fading one) and the new layers, all on her skin, right after it
            const painted: NewMaterial[] = soft ? [] : [{ material: overlayMaterial(faceMat, SOFT_MATERIAL, texture("soft"), true), tris: this.copySkin(triangles, 0.004) }];
            deep.tris = this.copySkin(triangles, 0.006);
            lines.tris = this.copySkin(triangles, 0.008);
            const at = this.insertMaterials(face + 1, [...painted, deep, lines], new Set());
            // the model's own fading blush points at materials that may have moved up
            soft = soft ? this.gradedBlush() : [{ index: at, op: 1, values: addAlpha(1) }];
            deepIndex = at + painted.length;
        }
        const linesIndex = deepIndex + 1;
        const source = popout?.morph.name ?? null;

        const tears = this.fadeTears(face);

        const softEntries = soft ?? [];
        const softMorph = (name: string): PmxMorph => ({ name, nameEn: name === "照れ" ? "blush" : name, panel: 4, type: 8, entries: softEntries.map(copyEntry) });
        if (source) this.replace(source, softMorph(source), true);
        this.replace("照れ", softMorph("照れ"), source === "照れ");
        const faceRed = this.morph("FaceRed");
        if (faceRed && !isGraded(m, faceRed)) this.replace("FaceRed", softMorph("FaceRed"), source === "FaceRed");
        if (!shyest || !isGraded(m, shyest)) {
            this.replace("照れ2", {
                name: "照れ2", nameEn: "blush 2", panel: 4, type: 8,
                entries: [...softEntries.map(copyEntry), { index: deepIndex, op: 1, values: addAlpha(1) }, { index: linesIndex, op: 1, values: addAlpha(1) }]
            }, false);
        }
        if (tears) this.replace(tears.name, { name: tears.name, nameEn: "tears", panel: 4, type: 8, entries: [{ index: tears.material, op: 1, values: addAlpha(1) }] }, true);

        const detail = (outcome === "own" ? "用了模型自带的红晕，改成开多少红多少" : "模型没有能用的红晕，给她补上了")
            + "；最害羞时加深红晕和粉色斜线" + (tears ? "；眼泪也改成慢慢出现" : "");
        try {
            return { report: { outcome, detail, tears: !!tears }, data: writePmx(m) };
        } catch (e) {
            return { report: { outcome: "skipped", detail: `改不了（${(e as Error).message}）`, tears: false }, data: null };
        }
    }

    morph(name: string): PmxMorph | undefined {
        return this.model.morphs.find((x) => x.name.trim() === name);
    }

    /** The model's own blush when it already fades (a material morph that makes something appear), as entries */
    gradedBlush(): MaterialMorphEntry[] | null {
        for (const name of ["照れ", ...BLUSH_NAMES]) {
            const morph = this.morph(name);
            if (morph && isGraded(this.model, morph)) return materialEntries(this.model, morph);
        }
        return null;
    }

    /** A blush-named vertex morph that slides a separate mesh out onto both cheeks */
    popoutBlush(): { morph: PmxMorph; material: number; faces: number[] } | null {
        for (const name of BLUSH_NAMES) {
            const morph = this.morph(name);
            if (!morph || morph.type !== 1) continue;
            const island = this.island(morph);
            if (!island) continue;
            const { box } = island;
            const [x0, y0] = this.local([box[0], box[1]]);
            const [x1, y1] = this.local([box[3], box[4]]);
            // over both cheeks: wide, centred, at cheek height
            if (x1 - x0 < 1.2 || Math.abs((x0 + x1) / 2) > 0.5 || (y0 + y1) / 2 < -1.2 || (y0 + y1) / 2 > 0.8) continue;
            return { morph, material: island.material, faces: island.faces };
        }
        return null;
    }

    /**
     * The triangles a vertex morph moves as a separate piece (every triangle that touches a moved vertex has all three
     * moved), all in one material, and where they end up. Pop-outs are moved to their shown place here (once).
     */
    island(morph: PmxMorph): { material: number; faces: number[]; box: number[] } | null {
        const moved = new Map<number, number[]>();
        for (const e of morph.entries as VertexMorphEntry[]) {
            if (Math.hypot(e.offset[0]!, e.offset[1]!, e.offset[2]!) > 1e-6) moved.set(e.index, e.offset);
        }
        if (moved.size < 3) return null;
        const m = this.model;
        let material = -1;
        const faces: number[] = [];
        for (let i = 0; i < m.materials.length; i++) {
            const s = this.starts[i]!;
            for (let k = s; k < s + m.materials[i]!.indexCount; k += 3) {
                const a = m.faces[k]!, b = m.faces[k + 1]!, c = m.faces[k + 2]!;
                const n = +moved.has(a) + +moved.has(b) + +moved.has(c);
                if (n === 0) continue;
                if (n < 3 || (material >= 0 && material !== i)) return null;
                material = i;
                faces.push(k);
            }
        }
        if (faces.length < 2) return null;
        const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
        for (const [i, o] of moved) {
            const p = this.positions[i]!;
            for (let k = 0; k < 3; k++) {
                box[k] = Math.min(box[k]!, p[k]! + o[k]!);
                box[k + 3] = Math.max(box[k + 3]!, p[k]! + o[k]!);
            }
        }
        return { material, faces, box };
    }

    /** Moves a pop-out's vertices to where the morph shows them */
    bake(morph: PmxMorph): void {
        for (const e of morph.entries as VertexMorphEntry[]) {
            const p = this.positions[e.index]!;
            const q: Vec3 = [p[0] + e.offset[0]!, p[1] + e.offset[1]!, p[2] + e.offset[2]!];
            this.positions[e.index] = q;
            this.model.vertices[e.index] = withPosition(this.model.vertices[e.index]!, q);
        }
    }

    /** Her face skin: the material with the most front-facing triangles over the cheeks (names help break ties) */
    faceMaterial(): number {
        const m = this.model;
        let best = -1, bestScore = 0;
        m.materials.forEach((mat, i) => {
            if (NOT_FACE.test(mat.name) || mat.diffuse[3]! < 0.99 || mat.indexCount === 0) return;
            const texName = mat.texture >= 0 ? m.textures[mat.texture] ?? "" : "";
            let count = 0;
            this.forTriangles(i, (a, b, c) => {
                if (this.overPaint(a, b, c) && this.facesFront(a, b, c)) count++;
            });
            if (count < 2) return;
            const named = FACE_NAME.test(mat.name) || /顔|颜|脸|臉|face|kao/i.test(texName.replace(/^.*[\\/]/, ""));
            const score = count * (named ? 3 : 1);
            if (score > bestScore) {
                best = i;
                bestScore = score;
            }
        });
        return best;
    }

    forTriangles(material: number, fn: (a: number, b: number, c: number, at: number) => void): void {
        const s = this.starts[material]!;
        const faces = this.model.faces;
        for (let k = s; k < s + this.model.materials[material]!.indexCount; k += 3) fn(faces[k]!, faces[k + 1]!, faces[k + 2]!, k);
    }

    /** Whether a triangle reaches into the painted area (by its bounding box) and lies in front of the eyes' depth band */
    overPaint(a: number, b: number, c: number): boolean {
        const ps = [this.positions[a]!, this.positions[b]!, this.positions[c]!];
        const ls = ps.map((p) => this.local(p));
        const x0 = Math.min(...ls.map((l) => l[0])), x1 = Math.max(...ls.map((l) => l[0]));
        const y0 = Math.min(...ls.map((l) => l[1])), y1 = Math.max(...ls.map((l) => l[1]));
        if (x1 < PAINT.left || x0 > PAINT.right || y1 < PAINT.bottom || y0 > PAINT.top) return false;
        // the face is in front of (smaller z than) the back of the head; the eye bones sit inside the eyeballs
        const z = (ps[0]![2] + ps[1]![2] + ps[2]![2]) / 3;
        return z < this.f.eyeZ + 0.6 * this.f.d && z > this.f.eyeZ - 2.5 * this.f.d;
    }

    /** Whether a triangle faces her front (-Z), by its vertex normals */
    facesFront(a: number, b: number, c: number): boolean {
        const v = this.model.vertices;
        const nz = vertexNormal(v[a]!)[2] + vertexNormal(v[b]!)[2] + vertexNormal(v[c]!)[2];
        return nz / 3 < -0.2;
    }

    /** The face skin's triangles over the cheeks and nose: front-facing and on the frontmost layer of that material */
    cheekTriangles(face: number): number[][] {
        const front = this.frontLayer(face, RECT, 0.08);
        const out: number[][] = [];
        this.forTriangles(face, (a, b, c) => {
            if (!this.overPaint(a, b, c) || !this.facesFront(a, b, c)) return;
            const ps = [this.positions[a]!, this.positions[b]!, this.positions[c]!];
            const centre = [0, 1, 2].map((k) => (ps[0]![k]! + ps[1]![k]! + ps[2]![k]!) / 3);
            const z = front.at(...this.local(centre), 0);
            if (Number.isFinite(z) && centre[2]! > z + 0.12 * this.f.d) return; // a layer behind the skin
            out.push([a, b, c]);
        });
        return out;
    }

    /**
     * Per cell of `rect` (face-frame units), the smallest z (nearest the viewer) of the material's front-facing skin;
     * `at(x, y, reach)` is the smallest over the cells within `reach` cells of a point (Infinity where there is none).
     */
    frontLayer(material: number, rect: typeof RECT, cell: number): { at: (x: number, y: number, reach: number) => number } {
        const cols = Math.ceil((rect.right - rect.left) / cell), rows = Math.ceil((rect.top - rect.bottom) / cell);
        const z = new Float64Array(cols * rows).fill(Infinity);
        const stamp = (col: number, row: number, depth: number): void => {
            if (col < 0 || row < 0 || col >= cols || row >= rows) return;
            z[row * cols + col] = Math.min(z[row * cols + col]!, depth);
        };
        this.forTriangles(material, (a, b, c) => {
            if (!this.facesFront(a, b, c)) return;
            const ps = [this.positions[a]!, this.positions[b]!, this.positions[c]!];
            const ls = ps.map((p) => this.local(p));
            const centre = [0, 1, 2].map((k) => (ps[0]![k]! + ps[1]![k]! + ps[2]![k]!) / 3);
            const [cx, cy] = this.local(centre);
            stamp(Math.floor((cx - rect.left) / cell), Math.floor((cy - rect.bottom) / cell), centre[2]!);
            const c0 = Math.max(0, Math.floor((Math.min(...ls.map((l) => l[0])) - rect.left) / cell));
            const c1 = Math.min(cols - 1, Math.floor((Math.max(...ls.map((l) => l[0])) - rect.left) / cell));
            const r0 = Math.max(0, Math.floor((Math.min(...ls.map((l) => l[1])) - rect.bottom) / cell));
            const r1 = Math.min(rows - 1, Math.floor((Math.max(...ls.map((l) => l[1])) - rect.bottom) / cell));
            for (let row = r0; row <= r1; row++) {
                for (let col = c0; col <= c1; col++) {
                    const w = barycentric(ls[0]!, ls[1]!, ls[2]!, rect.left + (col + 0.5) * cell, rect.bottom + (row + 0.5) * cell);
                    if (w) stamp(col, row, w[0] * ps[0]![2] + w[1] * ps[1]![2] + w[2] * ps[2]![2]);
                }
            }
        });
        return {
            at: (x, y, reach) => {
                const col = Math.floor((x - rect.left) / cell), row = Math.floor((y - rect.bottom) / cell);
                let best = Infinity;
                for (let r = row - reach; r <= row + reach; r++) {
                    for (let c = col - reach; c <= col + reach; c++) {
                        if (r >= 0 && c >= 0 && r < rows && c < cols) best = Math.min(best, z[r * cols + c]!);
                    }
                }
                return best;
            }
        };
    }

    /**
     * Copies the triangles' vertices a little in front of the skin (`lift` × eye distance, along each normal), with
     * planar uvs over the painted rectangle, and makes every vertex morph that moves an original move its copy too.
     * Returns the new face indices (three per triangle).
     */
    copySkin(triangles: number[][], lift: number): number[] {
        const m = this.model;
        const copies = new Map<number, number>();
        const { d } = this.f;
        const faces: number[] = [];
        for (const tri of triangles) {
            for (const v of tri) {
                if (!copies.has(v)) {
                    const p = this.positions[v]!;
                    let n = vertexNormal(m.vertices[v]!);
                    const len = Math.hypot(...n);
                    n = len > 1e-6 && n[2] < 0 ? [n[0] / len, n[1] / len, n[2] / len] : [0, 0, -1];
                    const q: Vec3 = [p[0] + n[0] * lift * d, p[1] + n[1] * lift * d, p[2] + n[2] * lift * d];
                    const [x, y] = this.local(p);
                    const uv = [(x - RECT.left) / (RECT.right - RECT.left), (RECT.top - y) / (RECT.top - RECT.bottom)];
                    copies.set(v, m.vertices.length);
                    m.vertices.push(withPosition(m.vertices[v]!, q, uv));
                    this.positions.push(q);
                }
            }
            faces.push(copies.get(tri[0]!)!, copies.get(tri[1]!)!, copies.get(tri[2]!)!);
        }
        for (const morph of m.morphs) {
            if (morph.type !== 1) continue;
            const added: VertexMorphEntry[] = [];
            for (const e of morph.entries as VertexMorphEntry[]) {
                const c = copies.get(e.index);
                if (c !== undefined) added.push({ index: c, offset: [...e.offset] });
            }
            morph.entries.push(...added);
        }
        return faces;
    }

    /**
     * Puts new materials at material index `at` and takes the triangles at positions `removed` (in model.faces) out
     * of their materials; every material morph keeps pointing at the same materials. Returns `at`.
     */
    insertMaterials(at: number, added: NewMaterial[], removed: Set<number>): number {
        const m = this.model;
        const faces: number[] = [];
        const materials: PmxMaterial[] = [];
        const push = (mat: PmxMaterial, tris: number[]): void => {
            materials.push({ ...mat, indexCount: tris.length });
            for (const v of tris) faces.push(v);
        };
        m.materials.forEach((mat, i) => {
            if (i === at) for (const a of added) push(a.material, a.tris);
            const kept: number[] = [];
            this.forTriangles(i, (a, b, c, k) => {
                if (!removed.has(k)) kept.push(a, b, c);
            });
            push(mat, kept);
        });
        if (at >= m.materials.length) for (const a of added) push(a.material, a.tris);
        for (const morph of m.morphs) {
            if (morph.type !== 8) continue;
            for (const e of morph.entries as MaterialMorphEntry[]) if (e.index >= at) e.index += added.length;
        }
        m.materials = materials;
        m.faces = faces;
        this.starts.splice(0, this.starts.length, ...materialStarts(m));
        return at;
    }

    /** The model's tears, if they pop out: moved where they show (bigger when tiny), in front of the skin, fading in */
    fadeTears(face: number): { name: string; material: number } | null {
        for (const name of TEAR_NAMES) {
            const morph = this.morph(name);
            if (!morph || morph.type !== 1) continue;
            const island = this.island(morph);
            if (!island) continue;
            const [x0, y0] = this.local([island.box[0]!, island.box[1]!]);
            const [x1, y1] = this.local([island.box[3]!, island.box[4]!]);
            if (x1 < -1.6 || x0 > 1.6 || y1 < -1.5 || y0 > 1.2) continue; // not on her face
            this.bake(morph);
            this.growTears(island.faces);
            this.inFrontOfSkin(island.faces, face);
            const material = this.model.materials.length;
            const own = this.model.materials[island.material]!;
            this.insertTearMaterial(overlayMaterial(own, TEARS_MATERIAL, own.texture, false), island.faces);
            return { name: morph.name, material };
        }
        return null;
    }

    /** Tears smaller than a third of the eye distance grow 2.5×, each drop around its corner nearest the eye */
    growTears(faceAt: number[]): void {
        const m = this.model;
        const verts = new Set(faceAt.flatMap((k) => [m.faces[k]!, m.faces[k + 1]!, m.faces[k + 2]!]));
        for (const part of components(faceAt.map((k) => [m.faces[k]!, m.faces[k + 1]!, m.faces[k + 2]!]))) {
            const ps = part.map((v) => this.positions[v]!);
            const size = Math.max(...[0, 1].map((k) => Math.max(...ps.map((p) => p[k]!)) - Math.min(...ps.map((p) => p[k]!))));
            if (size > 0.33 * this.f.d) continue;
            const side = ps.reduce((s, p) => s + p[0], 0) / ps.length > this.f.midX ? 1 : -1;
            const eye = [this.f.midX + side * this.f.d / 2, this.f.eyeY];
            let pivot = part[0]!, best = Infinity;
            for (const v of part) {
                const p = this.positions[v]!;
                const dist = Math.hypot(p[0] - eye[0]!, p[1] - eye[1]!);
                if (dist < best) { best = dist; pivot = v; }
            }
            const o = this.positions[pivot]!;
            for (const v of part) {
                if (!verts.has(v)) continue;
                const p = this.positions[v]!;
                const q: Vec3 = [o[0] + (p[0] - o[0]) * 2.5, o[1] + (p[1] - o[1]) * 2.5, p[2]];
                this.positions[v] = q;
                m.vertices[v] = withPosition(m.vertices[v]!, q);
            }
        }
    }

    /** Moves vertices that ended up behind (or in) the face skin to a little in front of it */
    inFrontOfSkin(faceAt: number[], face: number): void {
        const m = this.model;
        // from the cheeks up to a little above the eyes
        const front = this.frontLayer(face, { ...RECT, top: RECT.top + 1 }, 0.05);
        const verts = new Set(faceAt.flatMap((k) => [m.faces[k]!, m.faces[k + 1]!, m.faces[k + 2]!]));
        for (const v of verts) {
            const p = this.positions[v]!;
            const skin = front.at(...this.local(p), 1);
            if (!Number.isFinite(skin)) continue;
            const limit = skin - 0.015 * this.f.d;
            if (p[2] > limit) {
                const q: Vec3 = [p[0], p[1], limit];
                this.positions[v] = q;
                m.vertices[v] = withPosition(m.vertices[v]!, q);
            }
        }
    }

    /** The tears' own material goes last (drawn over everything else), taking its triangles out of their material */
    insertTearMaterial(material: PmxMaterial, faceAt: number[]): void {
        const m = this.model;
        const moved = new Set(faceAt);
        const faces: number[] = [];
        const tears: number[] = [];
        m.materials.forEach((mat, i) => {
            let count = 0;
            this.forTriangles(i, (a, b, c, k) => {
                if (moved.has(k)) tears.push(a, b, c);
                else { faces.push(a, b, c); count += 3; }
            });
            mat.indexCount = count;
        });
        m.materials.push({ ...material, indexCount: tears.length });
        m.faces = [...faces, ...tears];
        this.starts.splice(0, this.starts.length, ...materialStarts(m));
    }

    /**
     * Puts `next` where the morph called `name` is. The old one moves to the end as "name(原)" unless `consumed`
     * (it was the pop-out that was just moved into place, which must not move it again). A new name is added to the
     * expression display frame.
     */
    replace(name: string, next: PmxMorph, consumed: boolean): void {
        const m = this.model;
        const at = m.morphs.findIndex((x) => x.name.trim() === name);
        if (at >= 0) {
            const old = m.morphs[at]!;
            if (!consumed && old.type !== 8 && old.entries.length > 0) m.morphs.push({ ...old, name: `${name}(原)`, nameEn: `${old.nameEn || name} (original)` });
            m.morphs[at] = next;
            return;
        }
        m.morphs.push(next);
        const frame = m.frames.find((f) => f.special === 1 && f.name === "表情") ?? m.frames.find((f) => f.name === "表情");
        frame?.items.push({ type: 1, index: m.morphs.length - 1 });
    }
}

/** A material morph (or a group of them) that makes some material appear, or more opaque */
function isGraded(model: PmxModel, morph: PmxMorph, depth = 0): boolean {
    if (morph.type === 8) {
        return (morph.entries as MaterialMorphEntry[]).some((e) => e.index >= 0 && (e.op === 1 ? e.values[3]! > 0 : false));
    }
    if (morph.type === 0 && depth < 3) {
        const children = morph.entries.map((e) => model.morphs[e.index]);
        return children.length > 0 && children.every((c) => !!c && (c.type === 8 || c.type === 0) && isGraded(model, c, depth + 1));
    }
    return false;
}

/** A graded morph's material entries, with group morphs flattened (ratios applied to what they add) */
function materialEntries(model: PmxModel, morph: PmxMorph, scale = 1, depth = 0): MaterialMorphEntry[] {
    if (morph.type === 8) {
        return (morph.entries as MaterialMorphEntry[]).map((e) => ({ index: e.index, op: e.op, values: e.op === 1 ? e.values.map((v) => v * scale) : [...e.values] }));
    }
    if (morph.type === 0 && depth < 3) {
        return morph.entries.flatMap((e) => {
            const g = e as { index: number; ratio: number };
            const child = model.morphs[g.index];
            return child ? materialEntries(model, child, scale * g.ratio, depth + 1) : [];
        });
    }
    return [];
}

const copyEntry = (e: MaterialMorphEntry): MaterialMorphEntry => ({ index: e.index, op: e.op, values: [...e.values] });

/**
 * A transparent-until-turned-up copy of a material: no outline, casts no shadow, keeps receiving her self-shadow.
 * `painted` overlays (this code's textures) get no sphere map, so the skin's shine does not tint the blush.
 */
function overlayMaterial(from: PmxMaterial, name: string, texture: number, painted: boolean): PmxMaterial {
    return {
        ...from,
        name,
        nameEn: name,
        diffuse: [from.diffuse[0]!, from.diffuse[1]!, from.diffuse[2]!, 0],
        specular: [...from.specular],
        ambient: [...from.ambient],
        edgeColor: [...from.edgeColor],
        edgeSize: 0,
        flag: from.flag & 0x08,
        texture,
        sphere: painted ? -1 : from.sphere,
        sphereMode: painted ? 0 : from.sphereMode,
        memo: painted ? "painted blush (phrolova-companion)" : "faded pop-out (phrolova-companion)",
        indexCount: 0
    };
}

/** Barycentric weights of (x, y) in a 2D triangle, or null when outside */
function barycentric(a: readonly number[], b: readonly number[], c: readonly number[], x: number, y: number): [number, number, number] | null {
    const det = (b[1]! - c[1]!) * (a[0]! - c[0]!) + (c[0]! - b[0]!) * (a[1]! - c[1]!);
    if (Math.abs(det) < 1e-12) return null;
    const w0 = ((b[1]! - c[1]!) * (x - c[0]!) + (c[0]! - b[0]!) * (y - c[1]!)) / det;
    const w1 = ((c[1]! - a[1]!) * (x - c[0]!) + (a[0]! - c[0]!) * (y - c[1]!)) / det;
    const w2 = 1 - w0 - w1;
    return w0 >= -1e-6 && w1 >= -1e-6 && w2 >= -1e-6 ? [w0, w1, w2] : null;
}

/** Groups triangles that share vertices; returns each group's vertices */
function components(tris: number[][]): number[][] {
    const parent = new Map<number, number>();
    const find = (v: number): number => {
        let r = v;
        while (parent.get(r) !== r) r = parent.get(r)!;
        parent.set(v, r);
        return r;
    };
    for (const t of tris) for (const v of t) if (!parent.has(v)) parent.set(v, v);
    for (const t of tris) {
        const r = find(t[0]!);
        for (const v of t.slice(1)) parent.set(find(v), r);
    }
    const groups = new Map<number, number[]>();
    for (const v of parent.keys()) {
        const r = find(v);
        groups.set(r, [...(groups.get(r) ?? []), v]);
    }
    return [...groups.values()];
}

// ---------- textures ----------

export interface RgbaImage {
    width: number;
    height: number;
    /** width × height × 4 bytes, rows top to bottom, straight (not premultiplied) alpha */
    pixels: Uint8Array;
}

/** A small, repeatable pseudo-random number in [0, 1) for line number `i` */
const jitter = (i: number, salt: number): number => {
    const s = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
    return s - Math.floor(s);
};

/**
 * The textures the painted blush uses, drawn over the painted rectangle (RECT, in units of the eye distance around the
 * point between the cheeks): soft = two soft round cheeks; deep = a wider, redder band joined over the nose; lines =
 * fine pink lines leaning 18° over the cheeks and the bridge of the nose.
 */
export function blushTexture(name: BlushTextureName, width = 512): RgbaImage {
    const height = Math.round(width * (RECT.top - RECT.bottom) / (RECT.right - RECT.left));
    const pixels = new Uint8Array(width * height * 4);
    const color = name === "soft" ? [0.96, 0.5, 0.56] : name === "deep" ? [0.93, 0.4, 0.48] : [0.88, 0.3, 0.42];
    const cheek = (x: number, y: number, rx: number, ry: number): number => {
        const dx = Math.abs(x) - 0.62, dy = y;
        return (dx / rx) ** 2 + (dy / ry) ** 2;
    };
    const lean = Math.tan((18 * Math.PI) / 180);
    const spacing = 0.085, halfWidth = 0.0075;
    for (let row = 0; row < height; row++) {
        for (let col = 0; col < width; col++) {
            const x = RECT.left + ((col + 0.5) / width) * (RECT.right - RECT.left);
            const y = RECT.top - ((row + 0.5) / height) * (RECT.top - RECT.bottom);
            let a = 0;
            if (name === "soft") {
                a = 0.55 * Math.exp(-2.2 * cheek(x, y, 0.5, 0.26));
                a += 0.12 * Math.exp(-1.5 * ((x / 0.5) ** 2 + ((y - 0.06) / 0.12) ** 2));
            } else if (name === "deep") {
                a = 0.8 * Math.exp(-1.6 * cheek(x, y, 0.62, 0.32));
                a += 0.5 * Math.exp(-1.4 * ((x / 0.7) ** 2 + ((y - 0.05) / 0.18) ** 2));
                a = Math.min(a, 0.85);
            } else {
                // inside the cheeks or the bridge of the nose, fading at the edges
                const inCheek = Math.exp(-1.2 * Math.max(0, cheek(x, y, 0.56, 0.26) - 0.35));
                const inNose = Math.exp(-1.2 * Math.max(0, (x / 0.3) ** 2 + ((y - 0.1) / 0.12) ** 2 - 0.35));
                const area = Math.max(inCheek, inNose);
                if (area > 0.02) {
                    // the line through this point, leaning: its position across, and how far along it we are
                    const u = x - y * lean;
                    const i = Math.round(u / spacing);
                    const across = Math.abs(u - i * spacing) * Math.cos(Math.atan(lean));
                    const centreY = (jitter(i, 1) - 0.5) * 0.05 + 0.08 * Math.exp(-((x / 0.35) ** 2));
                    const half = 0.12 + jitter(i, 2) * 0.06;
                    const along = Math.abs(y - centreY) / half;
                    if (along < 1) {
                        const line = Math.max(0, Math.min(1, (halfWidth * 1.6 - across) / (halfWidth * 0.8)));
                        const ends = Math.min(1, (1 - along) / 0.35);
                        a = 0.9 * line * ends * area;
                    }
                }
            }
            const p = (row * width + col) * 4;
            pixels[p] = Math.round(color[0]! * 255);
            pixels[p + 1] = Math.round(color[1]! * 255);
            pixels[p + 2] = Math.round(color[2]! * 255);
            pixels[p + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
        }
    }
    return { width, height, pixels };
}
