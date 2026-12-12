// One page of her open book, turning over. The book is one rigid prop (its two halves of pages in a shallow V); when
// she turns a page, a thin sheet the size of a page is drawn over it: hinged at the spine, lifted by its near corner
// where her fingers pinch it, carried up and over, let go, and falling onto the left-hand pages. It bends as paper
// does (each strip from the spine out is turned a little more or less than the last, its length kept), so the corner
// she holds leads and the far edge trails while she lifts it, and the spine side leads while it falls.
import type { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Scene } from "@babylonjs/core/scene";

/**
 * A turning page, as desk.ts poses it: `chord`, the angle round the spine of the line from the spine to its pinched
 * corner (radians: 0 lying level on the right-hand side, π level on the left); `bend`, how much more the free edge is
 * turned than the spine side (negative: it trails); `lag`, how far behind its near corner the far one is (0..1)
 */
export interface LeafPose {
    chord: number;
    bend: number;
    lag: number;
}

/** Where a page of the book lies (world, the book on the desk as the room has it) */
export interface LeafShape {
    /** The middle of the spine, on top of the pages */
    hinge: Vector3;
    /** Level, across the book; along the spine (level); up */
    across: Vector3;
    along: Vector3;
    /** A page's size: out from the spine, and along it */
    w: number;
    h: number;
    /** How far each half's pages slope up from the spine (radians): the half on `across`'s side, and the other */
    slope: [number, number];
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/**
 * The pages of an open book lying on the desk, from its world points (`centre`, `across` level, `w` × `h` as
 * props.ts measured it): its spine's middle on top of the pages, and how steeply each half rises from it, from the
 * tops of the points out along each half (a straight line through them, the spine's height where it meets the middle)
 */
export function measureLeaf(points: readonly Vector3[], centre: Vector3, across: Vector3, w: number, h: number): LeafShape {
    const up = new Vector3(0, 1, 0);
    const a0 = new Vector3(across.x, 0, across.z).normalize();
    const along = Vector3.Cross(up, a0).normalize();
    const fit = (side: number): { y0: number; slope: number } | null => {
        // the top of the points in narrow bands out from the spine (the half's pages), then a line through them
        const bands = 10;
        const tops = new Array<number>(bands).fill(-Infinity);
        for (const p of points) {
            const d = p.subtract(centre);
            const a = Vector3.Dot(d, a0) * side;
            const b = Vector3.Dot(d, along);
            if (a < 0.08 * w || a > 0.46 * w || Math.abs(b) > 0.4 * h) continue;
            const k = Math.min(bands - 1, Math.floor(((a - 0.08 * w) / (0.38 * w)) * bands));
            tops[k] = Math.max(tops[k]!, p.y);
        }
        const xs: number[] = [];
        const ys: number[] = [];
        tops.forEach((y, k) => {
            if (!isFinite(y)) return;
            xs.push(0.08 * w + ((k + 0.5) / bands) * 0.38 * w);
            ys.push(y);
        });
        if (xs.length < 3) return null;
        const mx = xs.reduce((s, x) => s + x, 0) / xs.length;
        const my = ys.reduce((s, y) => s + y, 0) / ys.length;
        let sxy = 0;
        let sxx = 0;
        xs.forEach((x, i) => {
            sxy += (x - mx) * (ys[i]! - my);
            sxx += (x - mx) ** 2;
        });
        const slope = sxx > 0 ? sxy / sxx : 0;
        return { y0: my - slope * mx, slope };
    };
    const s1 = fit(1);
    const s2 = fit(-1);
    const top = Math.max(...points.map((p) => p.y));
    const y0 = s1 && s2 ? (s1.y0 + s2.y0) / 2 : (s1?.y0 ?? s2?.y0 ?? top);
    return {
        hinge: new Vector3(centre.x, y0, centre.z),
        across: a0,
        along,
        // a page is a little smaller than its cover
        w: 0.475 * w,
        h: 0.955 * h,
        slope: [clamp(Math.atan(s1?.slope ?? 0), 0, 0.5), clamp(Math.atan(s2?.slope ?? 0), 0, 0.5)]
    };
}

/** Columns across the page (out from the spine) and rows along it */
const NU = 14;
const NV = 6;
/** Above the pages it lies on (no flicker where it lies on them) */
const LIFT = 0.012;

export interface Leaf {
    readonly mesh: Mesh;
    readonly shape: LeafShape;
    /**
     * Poses it (or hides it: null), turning from the half on `from`'s side (+1: `across`'s side, -1: the other) to
     * the other half, its pinched corner at the end of the spine on `near`'s side (+1: `along`'s); its points are
     * where the book lies on the desk (the book's own move is put on the mesh)
     */
    set(pose: LeafPose | null, from: 1 | -1, near: 1 | -1): void;
    /** Tests: the free edge's corner nearest the reader, and the furthest out along the spine (world, as the book lies) */
    corner(which: "near" | "far"): Vector3;
}

/** The sheet, in `material` (the book's pages', drawn on both sides) */
export function makeLeaf(scene: Scene, shape: LeafShape, material: Material | null, like: AbstractMesh | null): Leaf {
    const mesh = new Mesh("book-page", scene);
    const n = (NU + 1) * (NV + 1);
    const positions = new Float32Array(n * 2 * 3);
    const indices: number[] = [];
    const uvs = new Float32Array(n * 2 * 2);
    for (let side = 0; side < 2; side++) {
        const o = side * n;
        for (let j = 0; j <= NV; j++) {
            for (let i = 0; i <= NU; i++) {
                const k = o + j * (NU + 1) + i;
                uvs[k * 2] = side ? 1 - i / NU : i / NU;
                uvs[k * 2 + 1] = j / NV;
            }
        }
        for (let j = 0; j < NV; j++) {
            for (let i = 0; i < NU; i++) {
                const a = o + j * (NU + 1) + i;
                const b = a + 1;
                const c = a + NU + 1;
                const d = c + 1;
                // the two faces wound opposite ways: each lit from its own side
                if (side === 0) indices.push(a, c, b, b, c, d);
                else indices.push(a, b, c, b, d, c);
            }
        }
    }
    const data = new VertexData();
    data.positions = positions;
    data.indices = indices;
    data.uvs = uvs;
    data.normals = new Float32Array(positions.length);
    data.applyToMesh(mesh, true);
    mesh.material = pageMaterial(scene, material);
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    if (like) {
        mesh.renderingGroupId = like.renderingGroupId;
        mesh.layerMask = like.layerMask;
        mesh.receiveShadows = like.receiveShadows;
    }
    mesh.setEnabled(false);
    const normals = new Float32Array(positions.length);
    const up = new Vector3(0, 1, 0);
    let last: { pose: LeafPose; from: 1 | -1; near: 1 | -1 } | null = null;

    const pointsFor = (pose: LeafPose, from: 1 | -1, near: 1 | -1): Float32Array => {
        const out = new Float32Array(n * 3);
        const R = shape.across.scale(from);
        // lying on the half it leaves, and on the one it comes to
        const lo = shape.slope[from === 1 ? 0 : 1];
        const hi = Math.PI - shape.slope[from === 1 ? 1 : 0];
        const du = shape.w / NU;
        for (let j = 0; j <= NV; j++) {
            const v = j / NV; // 0: the edge nearest her (the corner she pinches), 1: the far edge
            const chord = lo + (clamp(pose.chord, lo, hi) - lo) * (1 - clamp(pose.lag, 0, 1) * v);
            // the turn of each strip out from the spine: its spine side, plus the bend shared out toward the edge
            // (the line from spine to edge then points about `chord`); the bend no more than keeps it off the pages
            let bend = pose.bend;
            if (bend > 0) bend = Math.min(bend, (chord - lo) * 2.6);
            else bend = Math.max(bend, (chord - hi) * 2.6);
            const spine = chord - bend / 2.6;
            let p = shape.hinge.add(shape.along.scale((0.5 - v) * shape.h * near)).add(up.scale(LIFT));
            for (let i = 0; i <= NU; i++) {
                const k = j * (NU + 1) + i;
                out[k * 3] = p.x;
                out[k * 3 + 1] = p.y;
                out[k * 3 + 2] = p.z;
                const u = (i + 0.5) / NU;
                const a = clamp(spine + bend * Math.pow(u, 1.6), lo, hi);
                p = p.add(R.scale(Math.cos(a) * du)).add(up.scale(Math.sin(a) * du));
            }
        }
        return out;
    };

    return {
        mesh,
        shape,
        set(pose, from, near) {
            if (!pose) {
                if (mesh.isEnabled()) mesh.setEnabled(false);
                last = null;
                return;
            }
            last = { pose, from, near };
            const pts = pointsFor(pose, from, near);
            positions.set(pts, 0);
            positions.set(pts, n * 3);
            VertexData.ComputeNormals(positions, indices, normals);
            mesh.updateVerticesData("position", positions, false, false);
            mesh.updateVerticesData("normal", normals, false, false);
            mesh.refreshBoundingInfo();
            if (!mesh.isEnabled()) mesh.setEnabled(true);
        },
        corner(which) {
            const pts = pointsFor(last?.pose ?? { chord: 0, bend: 0, lag: 0 }, last?.from ?? 1, last?.near ?? 1);
            const k = (which === "near" ? 0 : NV) * (NU + 1) + NU;
            return new Vector3(pts[k * 3]!, pts[k * 3 + 1]!, pts[k * 3 + 2]!);
        }
    };
}

/** The book's pages' material, drawn on both faces of the sheet; or plain paper */
function pageMaterial(scene: Scene, from: Material | null): Material {
    if (from instanceof PBRMaterial) {
        const m = from.clone(`${from.name}-page`);
        m.backFaceCulling = true;
        return m;
    }
    if (from) {
        const m = from.clone(`${from.name}-page`);
        if (m) {
            m.backFaceCulling = true;
            return m;
        }
    }
    const m = new StandardMaterial("book-page", scene);
    m.diffuseColor = new Color3(0.85, 0.82, 0.74);
    m.specularColor = new Color3(0.03, 0.03, 0.03);
    return m;
}
