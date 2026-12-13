// Her hair and clothes rest on her bed and on the seat she sits on: their stand-ins (mattress, head- and footboard,
// pillow; the chair's seat and back, the bench, the stool) become fixed boxes in the physics, in the collision group
// her loose parts collide with (shared/roomCollision.ts). Without them her braids and sash hang straight down through
// the mattress while she lies on it, and her skirt and its sash through the seat of her chair while she sits.
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { MotionType } from "babylon-mmd/esm/Runtime/Optimized/Physics/Bind/motionType";
import { PhysicsBoxShape } from "babylon-mmd/esm/Runtime/Optimized/Physics/Bind/physicsShape";
import { RigidBody } from "babylon-mmd/esm/Runtime/Optimized/Physics/Bind/rigidBody";
import { RigidBodyConstructionInfo } from "babylon-mmd/esm/Runtime/Optimized/Physics/Bind/rigidBodyConstructionInfo";
import type { MultiPhysicsRuntime } from "babylon-mmd/esm/Runtime/Optimized/Physics/Bind/Impl/multiPhysicsRuntime";
import { isRestingProxy, isSeatProxy, roomBox, type RoomBox } from "../../../shared/roomCollision";

/** What her hair and clothes rest on: the bed and its pillow, and what she sits on */
export const restsOn = (name: string): boolean => isRestingProxy(name) || isSeatProxy(name);

/** A seat (not its back): its stand-in is a thin slab, but nothing of hers belongs between it and the floor */
const isSeatTop = (name: string): boolean => isSeatProxy(name) && !/back/i.test(name);

/**
 * Adds the stand-ins her hair and clothes rest on as fixed boxes; the boxes. A stand-in square to the room is the box
 * of its bounds; one that is turned (the leaning back of her chair) keeps its own axes (shared/roomCollision.ts).
 * A seat's box reaches down to the floor (floorY, when known): her skirt is already hanging below the seat when she sits
 * down, and a thin slab would only hold it there; a box it is inside of pushes it back out, over the seat's edge.
 */
export function addRestingFurniture(runtime: MultiPhysicsRuntime | null, group: number, proxies: AbstractMesh[], floorY?: number): RoomBox[] {
    const boxes: RoomBox[] = [];
    if (!runtime || group < 0) return boxes;
    for (const mesh of proxies) {
        if (!restsOn(mesh.name) && !restsOn(mesh.parent?.name ?? "")) continue;
        if (!mesh.getTotalVertices()) continue;
        mesh.computeWorldMatrix(true);
        const bounds = mesh.getBoundingInfo().boundingBox;
        const seat = isSeatTop(mesh.name) || isSeatTop(mesh.parent?.name ?? "");
        const box = roomBox(mesh.getWorldMatrix().m, bounds.minimum.asArray() as [number, number, number], bounds.maximum.asArray() as [number, number, number], seat ? floorY : undefined);
        if (!box) continue;
        const info = new RigidBodyConstructionInfo(runtime.wasmInstance);
        info.shape = new PhysicsBoxShape(runtime, new Vector3(...box.half));
        const [x, y, z] = box.axes ?? [
            [1, 0, 0],
            [0, 1, 0],
            [0, 0, 1]
        ];
        info.setInitialTransform(Matrix.FromValues(x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, box.centre[0], box.centre[1], box.centre[2], 1));
        info.motionType = MotionType.Static;
        info.mass = 0;
        info.friction = 0.8;
        info.restitution = 0;
        info.collisionGroup = 1 << group;
        info.collisionMask = 0xffff;
        runtime.addRigidBodyToGlobal(new RigidBody(runtime, info));
        boxes.push(box);
    }
    return boxes;
}
