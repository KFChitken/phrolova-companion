// Where she can walk: a navigation mesh built from the room (and placed furniture) with Recast, through Babylon's
// navigation plugin. The Recast library ships with the app (its WebAssembly is inlined), so nothing is downloaded.
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { CreateNavigationPluginAsync } from "@babylonjs/addons/navigation/factory/factory.single-thread.js";
import type { RecastNavigationJSPluginV2 } from "@babylonjs/addons/navigation/plugin/RecastNavigationJSPlugin.js";
import * as RecastCore from "@recast-navigation/core";
import * as RecastGenerators from "@recast-navigation/generators";

import type { Vec3 } from "../../../shared/home";

export interface Nav {
    /** A path she can walk, ending at (or near) `to`; null when there is none */
    path(from: Vec3, to: Vec3): Vec3[] | null;
    /** The walkable spot closest to a point (null when nothing walkable is near) */
    closest(p: Vec3, reach?: number): Vec3 | null;
    /** A walkable spot within `radius` of a point */
    randomAround(p: Vec3, radius: number): Vec3 | null;
    /** For the layout mode: the walkable area drawn as a mesh */
    debugMesh(scene: Scene): Mesh;
    dispose(): void;
}

let recastReady: Promise<void> | null = null;

/** Her size in MMD units (about 1.6 m tall, shoulders 0.4 m wide) */
const AGENT = { height: 19, radius: 2.6, climb: 3.2 };

export async function buildNav(meshes: AbstractMesh[], bounds: { min: Vector3; max: Vector3 }): Promise<Nav | null> {
    recastReady ??= RecastCore.init();
    await recastReady;
    const plugin: RecastNavigationJSPluginV2 = await CreateNavigationPluginAsync({ instance: { ...RecastCore, ...RecastGenerators } });
    // a finer grid for normal rooms; big scenes (a whole street outside the window) get a coarser one
    const extent = Math.max(bounds.max.x - bounds.min.x, bounds.max.z - bounds.min.z, 1);
    const cs = Math.max(0.5, extent / 900);
    const ch = 0.4;
    const usable = meshes.filter((m) => m.getTotalVertices() > 0 && m.isEnabled()) as Mesh[];
    if (!usable.length) return null;
    try {
        plugin.createNavMesh(usable, {
            cs,
            ch,
            walkableSlopeAngle: 40,
            walkableHeight: Math.ceil(AGENT.height / ch),
            walkableClimb: Math.floor(AGENT.climb / ch),
            walkableRadius: Math.ceil(AGENT.radius / cs),
            maxEdgeLen: Math.round(12 / cs),
            maxSimplificationError: 1.3,
            minRegionArea: 12,
            mergeRegionArea: 24,
            maxVertsPerPoly: 6,
            detailSampleDist: 6,
            detailSampleMaxError: 1
        });
    } catch (err) {
        console.warn("[家] 没能算出能走的地面：", err);
        return null;
    }
    const v = (p: Vec3): Vector3 => new Vector3(p[0], p[1], p[2]);
    const out = (p: Vector3): Vec3 => [p.x, p.y, p.z];
    const reachBox = (r: number): Vector3 => new Vector3(r, Math.max(6, r), r);

    return {
        path(from, to) {
            const start = plugin.getClosestPoint(v(from), { halfExtents: reachBox(12) });
            const end = plugin.getClosestPoint(v(to), { halfExtents: reachBox(12) });
            const points = plugin.computePath(start, end);
            if (!points.length) return null;
            // the last corner may stop short when the goal is on an unconnected island
            const last = points[points.length - 1]!;
            if (Vector3.Distance(last, end) > 2) return null;
            return points.map(out);
        },
        closest(p, reach = 12) {
            const q = plugin.getClosestPoint(v(p), { halfExtents: reachBox(reach) });
            // Recast answers (0,0,0) when nothing is in reach
            if (q.x === 0 && q.y === 0 && q.z === 0 && Math.hypot(p[0], p[2]) > reach) return null;
            if (Math.hypot(q.x - p[0], q.z - p[2]) > reach * 1.5) return null;
            return out(q);
        },
        randomAround(p, radius) {
            const q = plugin.getRandomPointAround(v(p), radius, { halfExtents: reachBox(12) });
            return Number.isFinite(q.x) ? out(q) : null;
        },
        debugMesh(scene) {
            return plugin.createDebugNavMesh(scene);
        },
        dispose() {
            plugin.dispose();
        }
    };
}
