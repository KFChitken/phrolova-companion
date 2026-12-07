// The layout mode (布置): tell the program where the sofa, the piano, the bed and the window are. Each interaction
// point says where she stands or sits, which way she faces, what she does there, and which box takes clicks.
// Points can be dragged with arrows (or nudged with buttons) and tried out at once. The same mode places single
// pieces of furniture (a PMX / GLB file) and marks the door she walks in and out of.
import { GizmoManager } from "@babylonjs/core/Gizmos/gizmoManager";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Ray } from "@babylonjs/core/Culling/ray";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { Scene } from "@babylonjs/core/scene";

import {
    defaultBox,
    fileStem,
    type InteractionPoint,
    kindInfo,
    newId,
    type PlacedFurniture,
    POINT_KINDS,
    type PointKind,
    rayHitsBox,
    resolvePoint,
    type ResolvedPoint,
    type RoomLayout,
    toLocal,
    uniqueName,
    type Vec3,
    wrap180,
    yawToward
} from "../../../shared/home";
import type { HomeCamera } from "./camera";
import type { Her } from "./her";
import type { Nav } from "./nav";
import { loadObject, type LoadedObject } from "./room";

const DEG = Math.PI / 180;
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const KIND_COLORS: Record<PointKind, Color3> = {
    sit: new Color3(0.35, 0.75, 1),
    piano: new Color3(0.75, 0.55, 1),
    violin: new Color3(0.95, 0.5, 0.55),
    lie: new Color3(1, 0.6, 0.75),
    window: new Color3(0.5, 0.95, 0.85),
    stand: new Color3(0.95, 0.9, 0.5),
    custom: new Color3(1, 0.7, 0.4)
};

const DEFAULT_NAMES: Record<PointKind, string> = { sit: "沙发", piano: "钢琴", violin: "小提琴", lie: "床", window: "窗边", stand: "这里", custom: "动作点" };

export interface LayoutHost {
    scene: Scene;
    cam: HomeCamera;
    her: Her;
    nav: () => Nav | null;
    /** Where she stands before she settles into a point */
    approachFor: (p: ResolvedPoint) => Vec3;
    /** Height of the floor she walks on */
    floorY: () => number;
    layout: RoomLayout;
    roomMeshes: AbstractMesh[];
    furniture: Map<string, LoadedObject>;
    /** Something changed: save, and update what depends on it (points / furniture → nav mesh) */
    changed: (what: "points" | "furniture" | "door" | "glowing") => void;
    /** How brightly marked surfaces glow now (Lighting.selfLit) */
    glowStrength: () => number;
    /** Clicks go to the layout mode while it is on */
    setClicks: (click: ((x: number, y: number) => void) | null, blocked?: () => boolean) => void;
    /** The room came with a suggested layout that is not the one in use */
    suggested?: boolean;
}

export interface LayoutMode {
    readonly active: boolean;
    toggle(on?: boolean): void;
    /** Place a piece of furniture (also used at start-up for the saved ones) */
    placeFurniture(f: PlacedFurniture): Promise<LoadedObject | null>;
    /** Tests: select / create without the mouse */
    test: {
        addPoint(kind: PointKind, pos: Vec3, yaw: number, furniture?: string | null): InteractionPoint;
        addFurniture(path: string, pos: Vec3, yaw: number): Promise<PlacedFurniture | null>;
        /** Change a point's kind as the panel does */
        setKind(id: string, kind: PointKind): void;
        select(id: string | null): void;
        nudge(dx: number, dz: number, dy?: number, dyaw?: number): void;
        setDoor(pos: Vec3): void;
        /** Mark / unmark a material as glowing, as a click in the "glow" mode does */
        toggleGlow(name: string): void;
        /** Whether a gizmo arrow or ring is under the mouse */
        gizmoHovered(): boolean;
    };
}

export function setupLayout(host: LayoutHost): LayoutMode {
    const { scene, cam, her, layout } = host;
    let active = false;
    let selected: { type: "point"; id: string } | { type: "furniture"; id: string } | null = null;
    let pending: "door" | "glow" | { furniturePoint: string } | null = null;
    let navDebug: Mesh | null = null;

    // ---- markers ----
    const markerRoot = new TransformNode("layout-markers", scene);
    const markers = new Map<string, { node: TransformNode; box: Mesh; mats: StandardMaterial[] }>();
    let doorMarker: Mesh | null = null;
    const handle = new TransformNode("layout-handle", scene);
    const gizmos = new GizmoManager(scene);
    gizmos.usePointerToAttachGizmos = false;
    gizmos.positionGizmoEnabled = true;
    gizmos.rotationGizmoEnabled = true;
    gizmos.gizmos.rotationGizmo!.xGizmo.isEnabled = false;
    gizmos.gizmos.rotationGizmo!.zGizmo.isEnabled = false;
    gizmos.gizmos.positionGizmo!.scaleRatio = 1.4;
    gizmos.gizmos.rotationGizmo!.scaleRatio = 1.4;
    gizmos.attachToNode(null);
    const gizmoBusy = (): boolean => !!(gizmos.gizmos.positionGizmo?.isHovered || gizmos.gizmos.rotationGizmo?.isHovered);

    function mat(name: string, color: Color3, alpha: number, wire = false): StandardMaterial {
        const m = new StandardMaterial(name, scene);
        m.disableLighting = true;
        m.emissiveColor = color;
        m.alpha = alpha;
        m.wireframe = wire;
        m.backFaceCulling = false;
        return m;
    }

    function drawMarkers(): void {
        for (const m of markers.values()) {
            m.node.dispose(false, true);
        }
        markers.clear();
        if (!active) return;
        for (const p of layout.points) {
            const r = resolvePoint(p, layout);
            const color = KIND_COLORS[p.kind];
            const isSel = selected?.type === "point" && selected.id === p.id;
            const node = new TransformNode(`pt-${p.id}`, scene);
            node.parent = markerRoot;
            node.position.set(r.pos[0], r.pos[1], r.pos[2]);
            node.rotation.y = r.yaw * DEG;
            const mSolid = mat(`pt-m-${p.id}`, isSel ? Color3.White() : color, 0.9);
            const mWire = mat(`pt-w-${p.id}`, color, isSel ? 0.9 : 0.45, true);
            // a little post at her feet with a pointer for the way she faces (-Z)
            const post = CreateCylinder(`pt-post-${p.id}`, { height: 1.2, diameter: 1.4, tessellation: 16 }, scene);
            post.parent = node;
            post.position.y = 0.6;
            post.material = mSolid;
            const nose = CreateBox(`pt-nose-${p.id}`, { width: 0.5, height: 0.5, depth: 2.4 }, scene);
            nose.parent = node;
            nose.position.set(0, 0.6, -1.6);
            nose.material = mSolid;
            const box = CreateBox(`pt-box-${p.id}`, { width: p.box.size[0], height: p.box.size[1], depth: p.box.size[2] }, scene);
            box.parent = node;
            box.position.set(p.box.offset[0], p.box.offset[1], p.box.offset[2]);
            box.material = mWire;
            for (const m of [post, nose, box]) m.isPickable = false;
            markers.set(p.id, { node, box, mats: [mSolid, mWire] });
        }
        doorMarker?.dispose();
        doorMarker = null;
        if (layout.door) {
            doorMarker = CreateBox("door-marker", { width: 8, height: 20, depth: 0.6 }, scene);
            doorMarker.position.set(layout.door.pos[0], layout.door.pos[1] + 10, layout.door.pos[2]);
            doorMarker.rotation.y = layout.door.yaw * DEG;
            doorMarker.material = mat("door-marker", new Color3(1, 0.85, 0.4), 0.35, true);
            doorMarker.isPickable = false;
        }
    }

    // ---- the panel ----
    const panel = $("layout-panel");
    const hint = $("layout-hint");
    const pointEditor = $("point-editor");
    const furnitureEditor = $("furniture-editor");
    const list = $("layout-list");
    const ptName = $<HTMLInputElement>("pt-name");
    const ptKind = $<HTMLSelectElement>("pt-kind");
    const ptMotion = $<HTMLButtonElement>("pt-motion");
    const ptMotionName = $("pt-motion-name");
    const boxInputs = ["w", "h", "d"].map((k) => $<HTMLInputElement>(`pt-box-${k}`));
    const boxOffsets = ["x", "y", "z"].map((k) => $<HTMLInputElement>(`pt-off-${k}`));
    const fuName = $<HTMLInputElement>("fu-name");
    const fuScale = $<HTMLInputElement>("fu-scale");
    for (const k of POINT_KINDS) {
        const o = document.createElement("option");
        o.value = k.id;
        o.textContent = k.label;
        ptKind.appendChild(o);
    }

    const point = (): InteractionPoint | null => (selected?.type === "point" ? (layout.points.find((p) => p.id === selected!.id) ?? null) : null);
    const furn = (): PlacedFurniture | null => (selected?.type === "furniture" ? (layout.furniture.find((f) => f.id === selected!.id) ?? null) : null);

    function setHint(text: string): void {
        hint.textContent = text;
    }

    function refreshPanel(): void {
        const p = point();
        const f = furn();
        pointEditor.hidden = !p;
        furnitureEditor.hidden = !f;
        if (p) {
            ptName.value = p.name;
            ptKind.value = p.kind;
            ptMotion.hidden = p.kind !== "custom";
            ptMotionName.textContent = p.kind === "custom" ? (p.motion ? fileStem(p.motion) : "还没选动作") : "";
            boxInputs.forEach((el, i) => (el.value = String(Math.round(p.box.size[i]! * 10) / 10)));
            boxOffsets.forEach((el, i) => (el.value = String(Math.round(p.box.offset[i]! * 10) / 10)));
        }
        if (f) {
            fuName.value = f.name;
            fuScale.value = String(f.scale);
        }
        list.textContent = "";
        const row = (label: string, sel: boolean, onClick: () => void): void => {
            const b = document.createElement("button");
            b.className = "item" + (sel ? " sel" : "");
            b.textContent = label;
            b.addEventListener("click", onClick);
            list.appendChild(b);
        };
        for (const pt of layout.points) row(`${pt.name} · ${kindInfo(pt.kind).label}`, selected?.type === "point" && selected.id === pt.id, () => select({ type: "point", id: pt.id }));
        for (const fu of layout.furniture) row(`🪑 ${fu.name}`, selected?.type === "furniture" && selected.id === fu.id, () => select({ type: "furniture", id: fu.id }));
        $("layout-door").textContent = layout.door ? "重新标门口" : "标门口";
        $("layout-glow").textContent = layout.glowing.length ? `发光的东西（${layout.glowing.length}）` : "标发光的东西";
    }

    function select(s: typeof selected): void {
        selected = s;
        pending = null;
        const p = point();
        const f = furn();
        if (p) {
            const r = resolvePoint(p, layout);
            handle.position.set(r.pos[0], r.pos[1], r.pos[2]);
            handle.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), r.yaw * DEG);
            gizmos.attachToNode(handle);
            cam.focus(handle.position.add(new Vector3(0, her.height * 0.35, 0)));
            setHint("拖箭头挪位置，拖圆环转方向；「让她试试」看她坐上去合不合适。");
        } else if (f) {
            const obj = host.furniture.get(f.id);
            handle.position.set(f.pos[0], f.pos[1], f.pos[2]);
            handle.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), f.yaw * DEG);
            gizmos.attachToNode(handle);
            cam.focus(handle.position.add(new Vector3(0, her.height * 0.35, 0)));
            setHint(obj ? "拖箭头挪家具，拖圆环转方向。" : "这件家具的文件读不了。");
        } else {
            gizmos.attachToNode(null);
            cam.focus(null);
            setHint("点房间里的家具放一个交互点；点已有的点可以改。");
        }
        drawMarkers();
        refreshPanel();
    }

    // ---- editing ----

    /** Put a point at a spot in the room (keeps it on its furniture if it has one) */
    function setPointWorld(p: InteractionPoint, world: Vec3, yaw: number): void {
        const f = p.furniture ? layout.furniture.find((x) => x.id === p.furniture) : undefined;
        if (f) {
            p.pos = toLocal(f, world);
            p.yaw = wrap180(yaw - f.yaw);
        } else {
            p.pos = world;
            p.yaw = wrap180(yaw);
        }
    }

    function applyHandle(): void {
        const yaw = handle.rotationQuaternion ? handle.rotationQuaternion.toEulerAngles().y / DEG : handle.rotation.y / DEG;
        const pos: Vec3 = [handle.position.x, handle.position.y, handle.position.z];
        const p = point();
        const f = furn();
        if (p) {
            setPointWorld(p, pos, yaw);
            host.changed("points");
        } else if (f) {
            f.pos = pos;
            f.yaw = wrap180(yaw);
            const obj = host.furniture.get(f.id);
            if (obj) {
                obj.root.position.set(pos[0], pos[1], pos[2]);
                obj.root.rotationQuaternion = null;
                obj.root.rotation.y = f.yaw * DEG;
            }
            host.changed("furniture");
        }
        drawMarkers();
    }
    gizmos.gizmos.positionGizmo!.onDragEndObservable.add(applyHandle);
    gizmos.gizmos.rotationGizmo!.onDragEndObservable.add(applyHandle);

    /** Nudge the selection: dx/dz relative to the camera (right / away), dy up, dyaw degrees */
    function nudge(dx: number, dz: number, dy = 0, dyaw = 0): void {
        if (!selected) return;
        const view = cam.camera.target.subtract(cam.camera.position);
        view.y = 0;
        view.normalize();
        // camera right on the floor (left-handed: right = up × forward)
        const right = Vector3.Cross(Vector3.Up(), view).normalize();
        handle.position.addInPlace(right.scale(dx)).addInPlace(view.scale(dz));
        handle.position.y += dy;
        const yaw = (handle.rotationQuaternion ? handle.rotationQuaternion.toEulerAngles().y : handle.rotation.y) + dyaw * DEG;
        handle.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), yaw);
        applyHandle();
    }

    function addPoint(kind: PointKind, pos: Vec3, yaw: number, furnitureId: string | null = null): InteractionPoint {
        const p: InteractionPoint = {
            id: newId("pt", layout.points),
            name: uniqueName(DEFAULT_NAMES[kind], layout.points, null),
            kind,
            pos: [0, 0, 0],
            yaw: 0,
            box: defaultBox(kind),
            motion: null,
            furniture: furnitureId
        };
        setPointWorld(p, pos, yaw);
        layout.points.push(p);
        host.changed("points");
        select({ type: "point", id: p.id });
        return p;
    }

    function setDoor(pos: Vec3): void {
        const floor = host.nav()?.closest(pos, 15) ?? pos;
        // she faces into the room when she comes in: toward the middle of the walkable area / the camera
        const into = cam.camera.position;
        layout.door = { pos: floor, yaw: yawToward(into.x - floor[0], into.z - floor[2]) };
        host.changed("door");
        drawMarkers();
        refreshPanel();
        setHint("门口标好了。她回家时从这里进来，出门时走到这里。");
    }

    // ---- clicks in the room ----
    function rayAt(x: number, y: number): { origin: Vec3; dir: Vec3; ray: ReturnType<Scene["createPickingRay"]> } {
        const ray = scene.createPickingRay(x, y, Matrix.Identity(), cam.camera);
        return { origin: [ray.origin.x, ray.origin.y, ray.origin.z], dir: [ray.direction.x, ray.direction.y, ray.direction.z], ray };
    }

    function click(x: number, y: number): void {
        const { origin, dir, ray } = rayAt(x, y);
        const furnitureMeshes = new Map<AbstractMesh, string>();
        for (const [id, obj] of host.furniture) for (const m of obj.meshes) furnitureMeshes.set(m, id);
        const roomSet = new Set(host.roomMeshes);
        const pick = scene.pickWithRay(ray, (m) => roomSet.has(m) || furnitureMeshes.has(m));
        const hit: Vec3 | null = pick?.hit && pick.pickedPoint ? [pick.pickedPoint.x, pick.pickedPoint.y, pick.pickedPoint.z] : null;

        if (pending === "door") {
            pending = null;
            if (hit) setDoor(hit);
            return;
        }
        // marking what glows stays on until another button: click one window, the TV, the fireplace...
        if (pending === "glow") {
            const name = pick?.hit ? pick.pickedMesh?.material?.name : undefined;
            if (name) toggleGlow(name);
            return;
        }
        if (pending && typeof pending === "object") {
            const fid = pending.furniturePoint;
            pending = null;
            if (hit && pick?.pickedMesh && furnitureMeshes.get(pick.pickedMesh) === fid) placeNewPoint(hit, fid);
            else setHint("要点在这件家具上。");
            return;
        }
        // an existing point's box?
        let best: { d: number; id: string } | null = null;
        for (const p of layout.points) {
            const d = rayHitsBox(origin, dir, resolvePoint(p, layout));
            if (d !== null && (!best || d < best.d)) best = { d, id: p.id };
        }
        if (best && (!pick?.hit || best.d <= pick.distance + 1)) return select({ type: "point", id: best.id });
        if (pick?.hit && pick.pickedMesh && furnitureMeshes.has(pick.pickedMesh)) return select({ type: "furniture", id: furnitureMeshes.get(pick.pickedMesh)! });
        if (hit) placeNewPoint(hit, null);
    }

    /** The top of whatever is under (x, z): a mattress, a rug, the floor */
    function surfaceBelow(x: number, z: number): number {
        const top = host.floorY() + her.height * 0.9;
        const furnitureMeshes = new Set([...host.furniture.values()].flatMap((f) => f.meshes));
        const roomSet = new Set(host.roomMeshes);
        const ray = new Ray(new Vector3(x, top, z), new Vector3(0, -1, 0), her.height * 2);
        const pick = scene.pickWithRay(ray, (m) => roomSet.has(m) || furnitureMeshes.has(m));
        return pick?.hit && pick.pickedPoint ? pick.pickedPoint.y : host.floorY();
    }

    function placeNewPoint(hit: Vec3, furnitureId: string | null): void {
        // a seat's point is on the floor (sitting lowers her hips to the seat); she faces the camera, away from its back
        const pos: Vec3 = [hit[0], host.floorY(), hit[2]];
        const camPos = cam.camera.position;
        addPoint("sit", pos, yawToward(camPos.x - hit[0], camPos.z - hit[2]), furnitureId);
        setHint("放好了一个「坐」的点：选类型、起名字，拖箭头调到刚好的位置。");
    }

    /** A material of the room (or of a piece of furniture) glows, or stops glowing */
    function toggleGlow(name: string): void {
        const was = layout.glowing.includes(name);
        layout.glowing = was ? layout.glowing.filter((g) => g !== name) : [...layout.glowing, name];
        host.changed("glowing");
        const dim = host.glowStrength() <= 0.01 ? "（设置 → 灯光里把「窗和屏幕发光」调高才看得到）" : "";
        setHint(`${was ? "不再发光" : "会发光了"}：${name}。现在共 ${layout.glowing.length} 处${dim}。再点别的继续，点「完成」结束。`);
        refreshPanel();
    }

    // ---- panel buttons ----
    const on = (id: string, fn: () => void): void => $(id).addEventListener("click", fn);
    on("layout-done", () => toggle(false));
    on("layout-door", () => {
        pending = "door";
        setHint("点地板上门口的位置。");
    });
    on("layout-glow", () => {
        select(null);
        pending = "glow";
        setHint("点窗户、电视、壁炉、灯罩：它们会自己发光（再点一次取消）。整块同样材质的面会一起亮。");
    });
    // the room's own layout replaces what is marked: asks once more first
    $("layout-suggested-row").hidden = !host.suggested;
    let confirmUntil = 0;
    on("layout-suggested", () => {
        if (performance.now() > confirmUntil) {
            confirmUntil = performance.now() + 6000;
            setHint("会换掉现在标的点、家具和门口（灯光不变）。确定的话再点一次。");
            return;
        }
        window.companion.home.useSuggested();
    });
    /** Puts a piece of furniture in the room: where the camera looks, on the floor, unless told where */
    async function addFurniture(path: string, pos?: Vec3, yaw = 0): Promise<PlacedFurniture | null> {
        const target = cam.camera.target;
        const spot: Vec3 = pos ?? [target.x, host.floorY(), target.z];
        const f: PlacedFurniture = { id: newId("fu", layout.furniture), name: fileStem(path), path, pos: spot, yaw, scale: 1 };
        layout.furniture.push(f);
        const obj = await placeFurniture(f);
        if (!obj) {
            layout.furniture = layout.furniture.filter((x) => x.id !== f.id);
            setHint("这个文件读不了，换一个试试。");
            return null;
        }
        host.changed("furniture");
        select({ type: "furniture", id: f.id });
        return f;
    }
    on("layout-add-furniture", async () => {
        const path = await window.companion.home.pick("furniture");
        if (path) await addFurniture(path);
    });
    $<HTMLInputElement>("layout-navmesh").addEventListener("change", () => showNav());
    ptName.addEventListener("change", () => {
        const p = point();
        if (!p) return;
        p.name = uniqueName(ptName.value, layout.points, p.id);
        host.changed("points");
        refreshPanel();
    });
    ptKind.addEventListener("change", () => {
        const p = point();
        if (!p) return;
        const kind = ptKind.value as PointKind;
        const defaultName = Object.values(DEFAULT_NAMES).some((n) => p.name.startsWith(n));
        // she lies on top of the bed; everything else starts from the floor
        if ((kind === "lie") !== (p.kind === "lie")) {
            const r = resolvePoint(p, layout);
            const y = kind === "lie" ? surfaceBelow(r.pos[0], r.pos[2]) : host.floorY();
            setPointWorld(p, [r.pos[0], y, r.pos[2]], r.yaw);
        }
        p.kind = kind;
        p.box = defaultBox(kind);
        if (defaultName) p.name = uniqueName(DEFAULT_NAMES[kind], layout.points, p.id);
        host.changed("points");
        drawMarkers();
        refreshPanel();
    });
    ptMotion.addEventListener("click", async () => {
        const p = point();
        const path = await window.companion.home.pick("vmd");
        if (!p || !path) return;
        p.motion = path;
        await her.prepareCustom(path);
        host.changed("points");
        refreshPanel();
    });
    const boxChanged = (): void => {
        const p = point();
        if (!p) return;
        const n = (el: HTMLInputElement, fallback: number): number => (Number.isFinite(Number(el.value)) ? Number(el.value) : fallback);
        p.box = {
            size: boxInputs.map((el, i) => Math.max(1, Math.abs(n(el, p.box.size[i]!)))) as Vec3,
            offset: boxOffsets.map((el, i) => n(el, p.box.offset[i]!)) as Vec3
        };
        host.changed("points");
        drawMarkers();
    };
    for (const el of [...boxInputs, ...boxOffsets]) el.addEventListener("change", boxChanged);
    const step = (e: MouseEvent): number => (e.shiftKey ? 0.25 : 1);
    for (const [id, dx, dz, dy, dyaw] of [
        ["nudge-left", -1, 0, 0, 0],
        ["nudge-right", 1, 0, 0, 0],
        ["nudge-away", 0, 1, 0, 0],
        ["nudge-near", 0, -1, 0, 0],
        ["nudge-up", 0, 0, 0.5, 0],
        ["nudge-down", 0, 0, -0.5, 0],
        ["turn-left", 0, 0, 0, -15],
        ["turn-right", 0, 0, 0, 15]
    ] as [string, number, number, number, number][]) {
        $(id).addEventListener("click", (e) => {
            const k = step(e);
            nudge(dx * k, dz * k, dy * k, dyaw * k);
        });
    }
    on("pt-try", async () => {
        const p = point();
        if (!p) return;
        const r = resolvePoint(p, layout);
        if (p.kind === "custom" && p.motion) await her.prepareCustom(p.motion);
        const spot = host.approachFor(r);
        her.teleport(spot, r.yaw);
        her.activity.placeAt(r, spot);
    });
    on("pt-delete", () => {
        const p = point();
        if (!p) return;
        layout.points = layout.points.filter((x) => x.id !== p.id);
        host.changed("points");
        select(null);
    });
    fuName.addEventListener("change", () => {
        const f = furn();
        if (!f) return;
        f.name = fuName.value.trim().slice(0, 40) || fileStem(f.path);
        host.changed("furniture");
        refreshPanel();
    });
    fuScale.addEventListener("input", () => {
        const f = furn();
        const obj = f ? host.furniture.get(f.id) : undefined;
        if (!f || !obj) return;
        f.scale = Math.max(0.05, Math.min(20, Number(fuScale.value) || 1));
        obj.root.scaling.setAll(f.scale * (obj.root.metadata?.unitScale ?? 1));
        host.changed("furniture");
        drawMarkers();
    });
    on("fu-add-point", () => {
        const f = furn();
        if (!f) return;
        pending = { furniturePoint: f.id };
        setHint(`点「${f.name}」上她要坐、弹或躺的地方。`);
    });
    on("fu-delete", () => {
        const f = furn();
        if (!f) return;
        host.furniture.get(f.id)?.root.dispose();
        host.furniture.delete(f.id);
        layout.furniture = layout.furniture.filter((x) => x.id !== f.id);
        // its points go with it
        layout.points = layout.points.filter((p) => p.furniture !== f.id);
        host.changed("furniture");
        host.changed("points");
        select(null);
    });

    function showNav(): void {
        navDebug?.dispose();
        navDebug = null;
        const nav = host.nav();
        if (!active || !nav || !$<HTMLInputElement>("layout-navmesh").checked) return;
        navDebug = nav.debugMesh(scene);
        navDebug.isPickable = false;
        navDebug.position.y += 0.15;
        navDebug.material = mat("nav-debug", new Color3(0.3, 0.85, 1), 0.28);
    }

    async function placeFurniture(f: PlacedFurniture): Promise<LoadedObject | null> {
        try {
            const obj = await loadObject(scene, f.path, `furniture-${f.id}`);
            obj.root.metadata = { unitScale: obj.root.scaling.x };
            obj.root.position.set(f.pos[0], f.pos[1], f.pos[2]);
            obj.root.rotation.y = f.yaw * DEG;
            obj.root.scaling.setAll(f.scale * obj.root.scaling.x);
            host.furniture.set(f.id, obj);
            return obj;
        } catch (err) {
            console.warn(`[家] 家具 ${f.path} 读不了：`, err);
            return null;
        }
    }

    function toggle(onOff = !active): void {
        active = onOff;
        panel.classList.toggle("show", active);
        document.body.classList.toggle("layout", active);
        markerRoot.setEnabled(active);
        if (active) {
            host.setClicks(click, gizmoBusy);
            select(null);
            showNav();
        } else {
            host.setClicks(null);
            gizmos.attachToNode(null);
            cam.focus(null);
            selected = null;
            pending = null;
            drawMarkers();
            doorMarker?.dispose();
            doorMarker = null;
            showNav();
        }
    }

    return {
        get active() {
            return active;
        },
        toggle,
        placeFurniture,
        test: {
            addPoint: (kind, pos, yaw, furniture = null) => addPoint(kind, pos, yaw, furniture),
            addFurniture: (path, pos, yaw) => addFurniture(path, pos, yaw),
            setKind: (id, kind) => {
                select({ type: "point", id });
                ptKind.value = kind;
                ptKind.dispatchEvent(new Event("change"));
            },
            select: (id) => select(id ? { type: "point", id } : null),
            nudge,
            setDoor,
            toggleGlow,
            gizmoHovered: gizmoBusy
        }
    };
}
