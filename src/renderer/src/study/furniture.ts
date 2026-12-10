// Her hair and clothes rest on her bed: its stand-ins (mattress, head- and footboard, pillow) become fixed bodies
// in the physics, in the collision group her loose parts collide with (shared/roomCollision.ts). Without them her
// braids and sash hang straight down through the mattress while she lies on it.
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { MotionType } from "babylon-mmd/esm/Runtime/Optimized/Physics/Bind/motionType";
import { PhysicsBoxShape } from "babylon-mmd/esm/Runtime/Optimized/Physics/Bind/physicsShape";
import { RigidBody } from "babylon-mmd/esm/Runtime/Optimized/Physics/Bind/rigidBody";
import { RigidBodyConstructionInfo } from "babylon-mmd/esm/Runtime/Optimized/Physics/Bind/rigidBodyConstructionInfo";
import type { MultiPhysicsRuntime } from "babylon-mmd/esm/Runtime/Optimized/Physics/Bind/Impl/multiPhysicsRuntime";
import { isRestingProxy } from "../../../shared/roomCollision";

/** Adds the bed's stand-ins as fixed boxes (their bounds, the room is square to its axes); how many */
export function addRestingFurniture(runtime: MultiPhysicsRuntime | null, group: number, proxies: AbstractMesh[]): number {
    if (!runtime || group < 0) return 0;
    let n = 0;
    for (const mesh of proxies) {
        if (!isRestingProxy(mesh.name) && !isRestingProxy(mesh.parent?.name ?? "")) continue;
        if (!mesh.getTotalVertices()) continue;
        mesh.computeWorldMatrix(true);
        const box = mesh.getBoundingInfo().boundingBox;
        const lo = box.minimumWorld;
        const hi = box.maximumWorld;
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
