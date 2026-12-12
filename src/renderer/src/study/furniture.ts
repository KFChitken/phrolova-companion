// Her hair and clothes rest on her bed and on the seat she sits on: their stand-ins (mattress, head- and footboard,
// pillow; the chair's seat and back, the bench, the stool) become fixed bodies in the physics, in the collision group
// her loose parts collide with (shared/roomCollision.ts). Without them her braids and sash hang straight down through
// the mattress while she lies on it, and her skirt and its sash through the seat of her chair while she sits.
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { MotionType } from "babylon-mmd/esm/Runtime/Optimized/Physics/Bind/motionType";
import { PhysicsBoxShape } from "babylon-mmd/esm/Runtime/Optimized/Physics/Bind/physicsShape";
import { RigidBody } from "babylon-mmd/esm/Runtime/Optimized/Physics/Bind/rigidBody";
import { RigidBodyConstructionInfo } from "babylon-mmd/esm/Runtime/Optimized/Physics/Bind/rigidBodyConstructionInfo";
import type { MultiPhysicsRuntime } from "babylon-mmd/esm/Runtime/Optimized/Physics/Bind/Impl/multiPhysicsRuntime";
import { isRestingProxy, isSeatProxy } from "../../../shared/roomCollision";

/** What her hair and clothes rest on: the bed and its pillow, and what she sits on */
export const restsOn = (name: string): boolean => isRestingProxy(name) || isSeatProxy(name);

/** A seat (not its back): its stand-in is a thin slab, but nothing of hers belongs between it and the floor */
const isSeatTop = (name: string): boolean => isSeatProxy(name) && !/back/i.test(name);

/**
 * Adds the stand-ins her hair and clothes rest on as fixed boxes (their bounds, the room is square to its axes); how many.
 * A seat's box reaches down to the floor (floorY, when known): her skirt is already hanging below the seat when she sits
 * down, and a thin slab would only hold it there; a box it is inside of pushes it back out, over the seat's edge.
 */
export function addRestingFurniture(runtime: MultiPhysicsRuntime | null, group: number, proxies: AbstractMesh[], floorY?: number): number {
    if (!runtime || group < 0) return 0;
    let n = 0;
    for (const mesh of proxies) {
        if (!restsOn(mesh.name) && !restsOn(mesh.parent?.name ?? "")) continue;
        if (!mesh.getTotalVertices()) continue;
        mesh.computeWorldMatrix(true);
        const box = mesh.getBoundingInfo().boundingBox;
        const lo = box.minimumWorld.clone();
        const hi = box.maximumWorld;
        if (floorY !== undefined && floorY < lo.y && (isSeatTop(mesh.name) || isSeatTop(mesh.parent?.name ?? ""))) lo.y = floorY;
        const half = hi.subtract(lo).scale(0.5);
        if (half.x <= 0 || half.y <= 0 || half.z <= 0) continue;
        const centre = lo.add(half);
        const info = new RigidBodyConstructionInfo(runtime.wasmInstance);
        info.shape = new PhysicsBoxShape(runtime, new Vector3(half.x, half.y, half.z));
        info.setInitialTransform(Matrix.Translation(centre.x, centre.y, centre.z));
        info.motionType = MotionType.Static;
        info.mass = 0;
        info.friction = 0.8;
        info.restitution = 0;
        info.collisionGroup = 1 << group;
        info.collisionMask = 0xffff;
        runtime.addRigidBodyToGlobal(new RigidBody(runtime, info));
        n++;
    }
    return n;
}
