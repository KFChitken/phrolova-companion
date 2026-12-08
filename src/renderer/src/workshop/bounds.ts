// Bounding boxes that go where she goes.
//
// babylon-mmd gives every mesh of a model the box of the model at rest, grown by 10 units, and never moves it (a
// skinned mesh's vertices are only known on the GPU). Many dances carry the dancer further than that: 20 to 50 units
// is common (全ての親 / センター walking across the stage). Out of her own box, Babylon takes her for off screen and
// stops drawing her, one material at a time or all at once, and the main light fits its shadow to the box at the
// centre, so her shadow is cut off or gone.
//
// Each bone gets the distance from its rest position to the farthest vertex it moves. A vertex follows a blend of its
// bones, so wherever the bones are, it stays inside the spheres around them; every frame the box is the bones where
// they are now, each grown by its distance (plus a little for expressions). It takes a few hundred bones a frame.
//
// A dance that loops from far away back to its start (or any jump of the whole body in one frame) would drag her hair
// and skirt across the stage: when everyone's bones jump at once, her physics starts again from the new spot.
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { MmdModel } from "babylon-mmd/esm/Runtime/mmdModel";

import { bonesRadii, boxAround, type Box } from "../../../shared/bounds";

/** Room for what bones do not move: expressions, SDEF's bulge at the joints */
const MARGIN_SHARE = 0.06;
/** A jump of the whole body by more than this share of her height in one frame starts her physics again */
const JUMP_SHARE = 0.35;

export class FollowBounds {
    /** Per bone: how far its farthest vertex is from it (0: it moves none) */
    private readonly radii: Float32Array;
    private readonly bones: number[];
    private readonly meshes: AbstractMesh[];
    private readonly margin: number;
    private readonly min = new Vector3();
    private readonly max = new Vector3();
    private readonly box: Box = { min: [0, 0, 0], max: [0, 0, 0] };
    private readonly positions: Float32Array;
    private lastMean: [number, number, number] | null = null;
    /** Frames her physics was started again because she jumped (for tests) */
    jumps = 0;

    constructor(
        private readonly model: MmdModel,
        root: AbstractMesh,
        private readonly height: number,
        private readonly physicsOn: () => boolean
    ) {
        this.meshes = [root, ...root.getChildMeshes(false)];
        const rest = model.runtimeBones.map((rt) => rt.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation());
        const restFlat = new Float32Array(rest.length * 3);
        rest.forEach((p, i) => restFlat.set([p.x, p.y, p.z], i * 3));
        const geometries = new Set<NonNullable<Mesh["geometry"]>>();
        for (const m of this.meshes) {
            const g = (m as Mesh).geometry;
            if (g) geometries.add(g);
        }
        const radii = new Float32Array(rest.length);
        for (const g of geometries) {
            const pos = g.getVerticesData(VertexBuffer.PositionKind);
            const idx = g.getVerticesData(VertexBuffer.MatricesIndicesKind);
            const wgt = g.getVerticesData(VertexBuffer.MatricesWeightsKind);
            if (!pos || !idx || !wgt) continue;
            bonesRadii(pos, idx, wgt, restFlat, radii);
            const idx2 = g.getVerticesData(VertexBuffer.MatricesIndicesExtraKind);
            const wgt2 = g.getVerticesData(VertexBuffer.MatricesWeightsExtraKind);
            if (idx2 && wgt2) bonesRadii(pos, idx2, wgt2, restFlat, radii);
        }
        this.radii = radii;
        this.bones = [...radii.keys()].filter((i) => radii[i]! > 0);
        this.positions = new Float32Array(this.bones.length * 4);
        this.margin = Math.max(0.5, height * MARGIN_SHARE);
    }

    /** Whether there is anything to follow (a model without skinning keeps the box it came with) */
    get active(): boolean {
        return this.bones.length > 0;
    }

    /** After the bones moved this frame (physics included), before Babylon decides what to draw */
    update(): void {
        if (!this.bones.length) return;
        const rb = this.model.runtimeBones;
        const out = this.positions;
        let mx = 0;
        let my = 0;
        let mz = 0;
        for (let k = 0; k < this.bones.length; k++) {
            const i = this.bones[k]!;
            const w = rb[i]!.worldMatrix;
            const x = w[12]!;
            const y = w[13]!;
            const z = w[14]!;
            out[k * 4] = x;
            out[k * 4 + 1] = y;
            out[k * 4 + 2] = z;
            out[k * 4 + 3] = this.radii[i]!;
            mx += x;
            my += y;
            mz += z;
        }
        // nothing worked out yet (the first frame has every bone at 0): keep the box she came with
        if (!boxAround(out, this.bones.length, this.margin, this.box)) return;
        const n = this.bones.length;
        const mean: [number, number, number] = [mx / n, my / n, mz / n];
        const last = this.lastMean;
        this.lastMean = mean;
        if (last && this.physicsOn()) {
            const d = Math.hypot(mean[0] - last[0], mean[1] - last[1], mean[2] - last[2]);
            if (d > this.height * JUMP_SHARE) {
                this.model.initializePhysics();
                this.jumps++;
            }
        }
        this.min.fromArray(this.box.min);
        this.max.fromArray(this.box.max);
        for (const m of this.meshes) {
            const world = m.getWorldMatrix();
            m.getBoundingInfo().reConstruct(this.min, this.max, world);
            for (const sub of m.subMeshes ?? []) {
                if (!sub.IsGlobal) sub.getBoundingInfo().reConstruct(this.min, this.max, world);
            }
        }
    }

    /** The box as it is now, in the model's own space (for tests) */
    current(): Box {
        return { min: [...this.box.min], max: [...this.box.max] };
    }
}
