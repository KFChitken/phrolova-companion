// Mouse in the home: hovering a piece of furniture lights a soft ring around it with a small label; a click sends
// her there (or, if she is already there, gets her up); clicking the floor sends her to that spot; clicking her
// pokes her; double-clicking her moves the camera to her face and back. Dragging turns the camera, the wheel zooms.
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateDisc } from "@babylonjs/core/Meshes/Builders/discBuilder";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { Scene } from "@babylonjs/core/scene";

import { kindInfo, rayHitsBox, rayHitsCapsule, type ResolvedPoint, toWorld, type Vec3 } from "../../../shared/home";
import type { HomeCamera } from "./camera";
import type { Her } from "./her";

export interface PointerHandlers {
    clickPoint(p: ResolvedPoint): void;
    clickFloor(pos: Vec3): void;
    /** A click on her, at x, y (CSS pixels on the canvas) */
    clickHer(x: number, y: number): void;
    doubleClickHer(): void;
    /** Any input: resets the "no input for a while" timer */
    activity(): void;
}

export interface HomePointer {
    /** What a click at a canvas position (CSS pixels) would hit */
    hitTest(x: number, y: number): { type: "her" } | { type: "point"; point: ResolvedPoint } | { type: "floor"; pos: Vec3 } | null;
    /** The point the mouse is over (null = none) */
    readonly hovered: ResolvedPoint | null;
    /** Layout mode: clicks go here instead (null = back to normal); `blocked` = a gizmo is under the mouse */
    setLayoutMode(click: ((x: number, y: number) => void) | null, blocked?: () => boolean): void;
    update(dt: number): void;
}

const v3 = (v: Vector3): Vec3 => [v.x, v.y, v.z];

export function setupPointer(
    canvas: HTMLCanvasElement,
    scene: Scene,
    cam: HomeCamera,
    opts: {
        her: Her;
        points: () => ResolvedPoint[];
        floorMeshes: () => AbstractMesh[];
        label: HTMLElement;
        handlers: PointerHandlers;
    }
): HomePointer {
    let layoutClick: ((x: number, y: number) => void) | null = null;
    let blocked: () => boolean = () => false;
    let hovered: ResolvedPoint | null = null;
    let down: { x: number; y: number; button: number } | null = null;
    let dragging = false;
    let clickTimer: number | undefined;

    // ---- the soft ring under a hovered piece of furniture ----
    const tex = new DynamicTexture("hover-ring", { width: 256, height: 256 }, scene, true);
    const g = tex.getContext() as CanvasRenderingContext2D;
    const grad = g.createRadialGradient(128, 128, 60, 128, 128, 126);
    grad.addColorStop(0, "rgba(120,190,255,0)");
    grad.addColorStop(0.72, "rgba(120,190,255,0.75)");
    grad.addColorStop(0.82, "rgba(190,230,255,0.95)");
    grad.addColorStop(1, "rgba(120,190,255,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
    tex.update();
    tex.hasAlpha = true;
    const mat = new StandardMaterial("hover-ring", scene);
    mat.diffuseTexture = tex;
    mat.emissiveColor = new Color3(0.55, 0.8, 1);
    mat.useAlphaFromDiffuseTexture = true;
    mat.disableLighting = true;
    mat.backFaceCulling = false;
    mat.zOffset = -3;
    mat.alpha = 0;
    const ring = CreateDisc("hover-ring", { radius: 0.5, tessellation: 48 }, scene);
    ring.rotation.x = Math.PI / 2;
    ring.material = mat;
    ring.isPickable = false;
    ring.setEnabled(false);
    let ringAlpha = 0;

    function ray(x: number, y: number): { origin: Vec3; dir: Vec3 } {
        const r = scene.createPickingRay(x, y, Matrix.Identity(), cam.camera);
        return { origin: v3(r.origin), dir: v3(r.direction) };
    }

    function hitTest(x: number, y: number): ReturnType<HomePointer["hitTest"]> {
        const { origin, dir } = ray(x, y);
        const c = opts.her.capsule();
        const herAt = rayHitsCapsule(origin, dir, c.a, c.b, c.r);
        let best: { d: number; point: ResolvedPoint } | null = null;
        for (const p of opts.points()) {
            const d = rayHitsBox(origin, dir, p);
            if (d !== null && (!best || d < best.d)) best = { d, point: p };
        }
        if (herAt !== null && (!best || herAt <= best.d + 2)) return { type: "her" };
        if (best) return { type: "point", point: best.point };
        const meshes = new Set(opts.floorMeshes());
        const r = scene.createPickingRay(x, y, Matrix.Identity(), cam.camera);
        const pick = scene.pickWithRay(r, (m) => meshes.has(m));
        // only fairly flat ground counts as "the floor"
        if (pick?.hit && pick.pickedPoint) {
            const n = pick.getNormal(true);
            if (!n || n.y > 0.6) return { type: "floor", pos: v3(pick.pickedPoint) };
        }
        return null;
    }

    function setHover(p: ResolvedPoint | null): void {
        if (p?.id === hovered?.id) return;
        hovered = p;
        canvas.style.cursor = p ? "pointer" : "";
        if (!p) {
            opts.label.classList.remove("show");
            return;
        }
        const here = opts.her.activity.at?.id === p.id;
        opts.label.textContent = `${p.name} · ${here ? "让她起来" : kindInfo(p.kind).verb}`;
        opts.label.classList.add("show");
        // the ring sits on the floor around the box
        const centre = toWorld({ pos: p.pos, yaw: p.yaw }, [p.box.offset[0], p.box.offset[1] - p.box.size[1] / 2, p.box.offset[2]]);
        ring.position.set(centre[0], centre[1] + 0.08, centre[2]);
        ring.rotation.set(Math.PI / 2, (p.yaw * Math.PI) / 180, 0);
        ring.scaling.set(p.box.size[0] * 1.25, p.box.size[2] * 1.25, 1);
        ring.setEnabled(true);
    }

    const cssPos = (e: MouseEvent): { x: number; y: number } => {
        const r = canvas.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    canvas.addEventListener("pointerdown", (e) => {
        opts.handlers.activity();
        if (blocked()) return;
        down = { ...cssPos(e), button: e.button };
        dragging = false;
        canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", (e) => {
        const p = cssPos(e);
        if (down) {
            if (!dragging && Math.hypot(p.x - down.x, p.y - down.y) > 5) {
                dragging = true;
                setHover(null);
            }
            if (dragging) cam.drag(e.movementX, e.movementY);
            return;
        }
        if (layoutClick) return;
        const hit = hitTest(p.x, p.y);
        setHover(hit?.type === "point" ? hit.point : null);
        canvas.style.cursor = hit?.type === "her" || hit?.type === "point" ? "pointer" : "";
    });
    canvas.addEventListener("pointerup", (e) => {
        const start = down;
        down = null;
        if (!start || dragging || start.button !== 0) {
            dragging = false;
            return;
        }
        const p = cssPos(e);
        if (layoutClick) {
            layoutClick(p.x, p.y);
            return;
        }
        const hit = hitTest(p.x, p.y);
        if (!hit) return;
        if (hit.type === "her") {
            // a single click waits a moment so a double-click (close-up) doesn't also poke her
            if (clickTimer !== undefined) {
                window.clearTimeout(clickTimer);
                clickTimer = undefined;
                opts.handlers.doubleClickHer();
            } else {
                clickTimer = window.setTimeout(() => {
                    clickTimer = undefined;
                    opts.handlers.clickHer(p.x, p.y);
                }, 250);
            }
            return;
        }
        if (hit.type === "point") {
            opts.handlers.clickPoint(hit.point);
            setHover(null);
            return;
        }
        opts.handlers.clickFloor(hit.pos);
    });
    canvas.addEventListener(
        "wheel",
        (e) => {
            e.preventDefault();
            opts.handlers.activity();
            cam.zoom(e.deltaY);
        },
        { passive: false }
    );
    canvas.addEventListener("pointerleave", () => setHover(null));

    const labelPos = new Vector3();
    return {
        hitTest,
        get hovered() {
            return hovered;
        },
        setLayoutMode(click, isBlocked) {
            layoutClick = click;
            blocked = isBlocked ?? (() => false);
            if (click) setHover(null);
        },
        update(dt) {
            ringAlpha += ((hovered ? 1 : 0) - ringAlpha) * Math.min(1, dt * 10);
            mat.alpha = ringAlpha;
            if (ringAlpha < 0.01 && !hovered) ring.setEnabled(false);
            if (hovered) {
                // the label floats above the box
                const top = toWorld({ pos: hovered.pos, yaw: hovered.yaw }, [hovered.box.offset[0], hovered.box.offset[1] + hovered.box.size[1] / 2 + 1, hovered.box.offset[2]]);
                labelPos.set(top[0], top[1], top[2]);
                const engine = scene.getEngine();
                const p = Vector3.Project(labelPos, Matrix.Identity(), scene.getTransformMatrix(), cam.camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight()));
                const s = canvas.clientWidth / engine.getRenderWidth();
                opts.label.style.transform = `translate(${Math.round(p.x * s)}px, ${Math.round(p.y * s)}px) translate(-50%, -100%)`;
            }
        }
    };
}
