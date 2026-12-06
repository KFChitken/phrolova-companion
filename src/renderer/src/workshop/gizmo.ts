// Posing with the mouse, drawn over the 3D view (always on top, so a dot hidden by clothes can still be clicked):
//   • a dot on each joint; click it to select the bone and get three rotation rings (drag a ring to turn around that
//     axis only, drag inside to turn freely like a ball)
//   • handles: hands (the whole arm follows, worked out here), feet (the model's own leg IK), the centre (the body
//     moves, feet stay planted) and the gaze point (neck, head and eyes turn to it)
// Every drag starts from the pose as it was when the mouse went down, so nothing drifts, and is one undo step.
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";

import { boneLabel, type Side } from "../../../shared/bones";
import { toast } from "./ui";
import type { PoseEditor } from "./editor";
import { onViewPlane, shareTurn, solveTwoBone, trackball, turnChain, turnLocal } from "./poseMath";
import { fromQuat, fromVec, type Rig, type RigBone, toQuat, toVec } from "./rig";
import type { WorkshopScene } from "./scene";

const SVG = "http://www.w3.org/2000/svg";
const RING_PX = 72;
const AXES = [
    { cls: "x", v: new Vector3(1, 0, 0) },
    { cls: "y", v: new Vector3(0, 1, 0) },
    { cls: "z", v: new Vector3(0, 0, 1) }
];

export type Selection =
    | { kind: "bone"; name: string }
    | { kind: "hand"; side: Side }
    | { kind: "foot"; side: Side }
    | { kind: "center" }
    | { kind: "gaze" };

export const sameSelection = (a: Selection | null, b: Selection | null): boolean => JSON.stringify(a) === JSON.stringify(b);

interface Screen {
    x: number;
    y: number;
    visible: boolean;
}

type Drag =
    | { kind: "turn"; bone: RigBone; parentRot: Quaternion; local: Quaternion; x: number; y: number; moved: boolean }
    | { kind: "ring"; bone: RigBone; parentRot: Quaternion; local: Quaternion; axis: Vector3; center: Vector3; u: Vector3; v: Vector3; start: number | null; x: number; y: number; tangent: { x: number; y: number }; radius: number; moved: boolean; index: number }
    | { kind: "move"; bone: RigBone; parentRot: Quaternion; startT: Vector3; plane: Vector3; startHit: Vector3; moved: boolean }
    | {
          kind: "hand";
          arm: RigBone;
          elbow: RigBone;
          armParent: Quaternion;
          armLocal: Quaternion;
          elbowParent: Quaternion;
          elbowLocal: Quaternion;
          root: Vector3;
          joint: Vector3;
          end: Vector3;
          plane: Vector3;
          offset: Vector3;
          pole: Vector3;
          moved: boolean;
      }
    | { kind: "gaze"; locals: (Quaternion | null)[]; names: (string | null)[]; plane: Vector3; moved: boolean };

export interface GizmoDeps {
    scene: WorkshopScene;
    rig: () => Rig | null;
    editor: PoseEditor;
    /** Rings turn around the bone's own axes (true) or the world's */
    localAxes: () => boolean;
    allBones: () => boolean;
    showBones: () => boolean;
    onSelect: (sel: Selection | null) => void;
}

export class PoseGizmo {
    readonly svg: SVGSVGElement;
    /** Dots, handles and rings show only on the 姿势 tab */
    active = false;
    selected: Selection | null = null;
    /** Where the gaze handle sits (null: in front of her face) */
    gazePoint: Vector3 | null = null;
    private drag: Drag | null = null;
    private layers: Record<"lines" | "dots" | "handles" | "rings", SVGGElement>;
    private dotEls = new Map<string, SVGCircleElement>();
    private handleEls = new Map<string, SVGElement>();
    private ringEls: { line: SVGPolylineElement; hit: SVGPolylineElement }[] = [];
    private ball: SVGCircleElement;
    private lineEls: SVGLineElement[] = [];
    private label: HTMLElement;
    private built = "";

    constructor(private deps: GizmoDeps) {
        this.svg = document.getElementById("overlay") as unknown as SVGSVGElement;
        this.label = document.getElementById("hover-label")!;
        const g = (): SVGGElement => this.svg.appendChild(document.createElementNS(SVG, "g"));
        this.layers = { lines: g(), dots: g(), rings: g(), handles: g() };
        this.ball = this.mk("circle", { class: "ball hit" }, this.layers.rings) as SVGCircleElement;
        this.ball.addEventListener("pointerdown", (e) => this.startTurn(e));
        AXES.forEach((axis, index) => {
            const line = this.mk("polyline", { class: `ring ${axis.cls}` }, this.layers.rings) as SVGPolylineElement;
            const hit = this.mk("polyline", { class: "ring-hit hit", "data-axis": axis.cls }, this.layers.rings) as SVGPolylineElement;
            hit.addEventListener("pointerdown", (e) => this.startRing(e, index));
            hit.addEventListener("pointerenter", () => line.classList.add("active"));
            hit.addEventListener("pointerleave", () => {
                if (!this.drag) line.classList.remove("active");
            });
            this.ringEls.push({ line, hit });
        });
        deps.scene.scene.onAfterRenderObservable.add(() => this.update());
        window.addEventListener("pointermove", (e) => this.onMove(e));
        window.addEventListener("pointerup", (e) => this.onUp(e));
        window.addEventListener("pointercancel", (e) => this.onUp(e));
    }

    private mk(tag: string, attrs: Record<string, string>, parent: Element): SVGElement {
        const node = document.createElementNS(SVG, tag);
        for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
        parent.appendChild(node);
        return node;
    }

    select(sel: Selection | null): void {
        this.selected = sel;
        this.built = ""; // classes change
        this.deps.onSelect(sel);
    }

    /** Forget everything tied to a model (a new one was loaded) */
    reset(): void {
        this.selected = null;
        this.gazePoint = null;
        this.drag = null;
        this.built = "";
    }

    get dragging(): boolean {
        return !!this.drag;
    }

    // ---------- geometry ----------

    private viewSize(): { w: number; h: number } {
        const c = this.deps.scene.canvas;
        return { w: c.clientWidth, h: c.clientHeight };
    }

    private project(p: Vector3): Screen {
        const cam = this.deps.scene.camera;
        const { w, h } = this.viewSize();
        const s = Vector3.Project(p, Matrix.IdentityReadOnly, cam.getTransformationMatrix(), cam.viewport.toGlobal(w, h));
        return { x: s.x, y: s.y, visible: s.z > 0 && s.z < 1 };
    }

    /** World units per screen pixel at a point's depth */
    private worldPerPx(p: Vector3): number {
        const cam = this.deps.scene.camera;
        const forward = cam.getForwardRay().direction;
        const dist = Math.max(1e-4, Vector3.Dot(p.subtract(cam.position), forward));
        return (2 * dist * Math.tan(cam.fov / 2)) / Math.max(1, this.viewSize().h);
    }

    private ray(e: PointerEvent): { origin: Vector3; dir: Vector3 } {
        const rect = this.deps.scene.canvas.getBoundingClientRect();
        const r = this.deps.scene.scene.createPickingRay(e.clientX - rect.left, e.clientY - rect.top, Matrix.Identity(), this.deps.scene.camera);
        return { origin: r.origin, dir: r.direction };
    }

    private viewDir(): Vector3 {
        return this.deps.scene.camera.getForwardRay().direction.clone();
    }

    private planeHit(e: PointerEvent, point: Vector3): Vector3 | null {
        const { origin, dir } = this.ray(e);
        return onViewPlane(origin, dir, point, this.viewDir());
    }

    // ---------- what each selection turns ----------

    /** The bone the rings turn for the selection, or null */
    ringBone(sel: Selection | null = this.selected): RigBone | null {
        const rig = this.deps.rig();
        if (!rig || !sel) return null;
        let b: RigBone | null = null;
        if (sel.kind === "bone") b = rig.bone(sel.name);
        else if (sel.kind === "hand") b = rig.bone(rig.handles.hands[sel.side]?.wrist);
        else if (sel.kind === "foot") b = rig.bone(rig.handles.feet[sel.side]?.ik);
        else if (sel.kind === "center") b = rig.bone(rig.handles.center);
        if (!b || !b.rotatable || rig.ikControlled().has(b.name)) return null;
        return b;
    }

    private localOf(b: RigBone): Quaternion {
        const p = this.deps.editor.pose.bones[b.name];
        return p ? fromQuat(p.r) : Quaternion.Identity();
    }

    private gazeDefault(rig: Rig): Vector3 | null {
        const head = rig.bone(rig.handles.head);
        if (!head) return null;
        const eyes = rig.bone(rig.handles.eyes) ?? head;
        const facing = new Vector3(0, 0, -1).applyRotationQuaternion(rig.worldRotation(eyes));
        return rig.worldPosition(eyes).add(facing.scale(rig.height * 0.35));
    }

    // ---------- drawing ----------

    private rebuild(rig: Rig | null): void {
        const all = this.deps.allBones();
        const locked = rig ? rig.ikControlled() : new Set<string>();
        const key = [rig ? rig.loaded.path : "", this.active, all, JSON.stringify(this.selected), [...locked].join(","), this.deps.showBones()].join("|");
        if (key === this.built) return;
        this.built = key;
        // the dots are made again: one under a still mouse never gets its pointerleave
        if (!this.drag) this.label.hidden = true;
        this.layers.dots.replaceChildren();
        this.layers.handles.replaceChildren();
        this.dotEls.clear();
        this.handleEls.clear();
        this.layers.lines.replaceChildren();
        this.lineEls = [];
        if (!rig) return;

        if (this.deps.showBones()) {
            for (const b of rig.bones) {
                if (!b.parent) continue;
                this.lineEls.push(this.mk("line", { class: b.physics ? "bone-line phys" : "bone-line" }, this.layers.lines) as SVGLineElement);
            }
        }
        if (!this.active) return;

        for (const b of rig.shownBones(all)) {
            const isLocked = locked.has(b.name);
            const sel = this.selected?.kind === "bone" && this.selected.name === b.name;
            const dot = this.mk("circle", { class: `dot hit${sel ? " sel" : ""}${isLocked ? " locked" : ""}`, r: b.main ? "5.5" : "4", "data-bone": b.name }, this.layers.dots) as SVGCircleElement;
            dot.addEventListener("pointerdown", (e) => {
                if (isLocked) {
                    toast("这条腿开着「脚钉住」，拖脚上的橙色方块来摆；想直接转大腿和膝盖，先在右边关掉「脚钉住」");
                    e.stopPropagation();
                    return;
                }
                this.select({ kind: "bone", name: b.name });
                this.startTurn(e);
            });
            this.hover(dot, () => boneLabel(b.name) + (isLocked ? "（脚钉住时由脚抓手控制）" : ""));
            this.dotEls.set(b.name, dot);
        }

        const handle = (id: string, cls: string, shape: "diamond" | "square" | "gaze", label: string, sel: Selection, start: (e: PointerEvent) => void): void => {
            const selected = sameSelection(this.selected, sel);
            let node: SVGElement;
            if (shape === "gaze") {
                node = this.mk("g", { class: `handle hit${selected ? " sel" : ""}`, "data-handle": id }, this.layers.handles);
                this.mk("circle", { class: "gaze", r: "9" }, node);
                this.mk("circle", { class: "gaze-core", r: "3" }, node);
                this.mk("line", { class: "gaze", x1: "-14", y1: "0", x2: "-6", y2: "0" }, node);
                this.mk("line", { class: "gaze", x1: "6", y1: "0", x2: "14", y2: "0" }, node);
                this.mk("line", { class: "gaze", x1: "0", y1: "-14", x2: "0", y2: "-6" }, node);
                this.mk("line", { class: "gaze", x1: "0", y1: "6", x2: "0", y2: "14" }, node);
            } else if (shape === "diamond") {
                node = this.mk("polygon", { class: `${cls} handle hit${selected ? " sel" : ""}`, points: "0,-9 9,0 0,9 -9,0", "data-handle": id }, this.layers.handles);
            } else {
                node = this.mk("rect", { class: `${cls} handle hit${selected ? " sel" : ""}`, x: "-7", y: "-7", width: "14", height: "14", rx: "2", "data-handle": id }, this.layers.handles);
            }
            node.addEventListener("pointerdown", (e) => {
                this.select(sel);
                start(e as PointerEvent);
            });
            this.hover(node, () => label);
            this.handleEls.set(id, node);
        };
        for (const side of ["左", "右"] as Side[]) {
            if (rig.handles.hands[side]) handle(`hand-${side}`, "hand", "diamond", `${side}手（拖动整条胳膊跟着走）`, { kind: "hand", side }, (e) => this.startHand(e, side));
            const foot = rig.handles.feet[side];
            if (foot) {
                const ikOn = !(this.deps.editor.pose.ikOff ?? []).includes(foot.ik);
                if (ikOn) handle(`foot-${side}`, "foot", "square", `${side}脚（拖动整条腿跟着走）`, { kind: "foot", side }, (e) => this.startMove(e, rig.bone(foot.ik)!));
            }
        }
        if (rig.handles.center) handle("center", "center", "square", "重心（往下拖就蹲下，脚不动）", { kind: "center" }, (e) => this.startMove(e, rig.bone(rig.handles.center)!));
        if (rig.handles.head) handle("gaze", "gaze", "gaze", "视线（拖动让她看向那里）", { kind: "gaze" }, (e) => this.startGaze(e));
    }

    private hover(node: SVGElement, text: () => string): void {
        node.addEventListener("pointerenter", () => {
            this.label.textContent = text();
            this.label.hidden = false;
        });
        node.addEventListener("pointermove", (e) => {
            const rect = this.deps.scene.canvas.getBoundingClientRect();
            this.label.style.left = `${(e as PointerEvent).clientX - rect.left}px`;
            this.label.style.top = `${(e as PointerEvent).clientY - rect.top}px`;
        });
        node.addEventListener("pointerleave", () => {
            this.label.hidden = true;
        });
    }

    private place(node: SVGElement, s: Screen): void {
        node.style.display = s.visible ? "" : "none";
        if (node.tagName === "circle") {
            node.setAttribute("cx", s.x.toFixed(1));
            node.setAttribute("cy", s.y.toFixed(1));
        } else node.setAttribute("transform", `translate(${s.x.toFixed(1)} ${s.y.toFixed(1)})`);
    }

    /** Called after every frame: put everything where the bones are now */
    update(): void {
        const rig = this.deps.rig();
        this.rebuild(rig);
        if (!rig) {
            this.layers.rings.style.display = "none";
            return;
        }
        const tmp = new Vector3();
        if (this.lineEls.length) {
            let i = 0;
            for (const b of rig.bones) {
                if (!b.parent) continue;
                const a = this.project(rig.worldPosition(b.parent, tmp));
                const c = this.project(rig.worldPosition(b, tmp));
                const line = this.lineEls[i++];
                if (!line) break;
                line.style.display = a.visible && c.visible ? "" : "none";
                line.setAttribute("x1", a.x.toFixed(1));
                line.setAttribute("y1", a.y.toFixed(1));
                line.setAttribute("x2", c.x.toFixed(1));
                line.setAttribute("y2", c.y.toFixed(1));
            }
        }
        for (const [name, dot] of this.dotEls) {
            const b = rig.bone(name);
            if (b) this.place(dot, this.project(rig.worldPosition(b, tmp)));
        }
        for (const [id, node] of this.handleEls) {
            const p = this.handlePosition(rig, id);
            if (p) this.place(node, this.project(p));
        }
        this.drawRings(rig);
    }

    private handlePosition(rig: Rig, id: string): Vector3 | null {
        if (id.startsWith("hand-")) {
            const h = rig.handles.hands[id.slice(5) as Side];
            const b = rig.bone(h?.tip) ?? rig.bone(h?.wrist);
            return b ? rig.worldPosition(b) : null;
        }
        if (id.startsWith("foot-")) {
            const f = rig.handles.feet[id.slice(5) as Side];
            const b = rig.bone(f?.ik);
            return b ? rig.worldPosition(b) : null;
        }
        if (id === "center") {
            const b = rig.bone(rig.handles.center);
            return b ? rig.worldPosition(b) : null;
        }
        if (id === "gaze") return this.gazePoint ?? this.gazeDefault(rig);
        return null;
    }

    private ringAxes(rig: Rig, b: RigBone): Vector3[] {
        if (!this.deps.localAxes()) return AXES.map((a) => a.v.clone());
        const q = rig.worldRotation(b);
        return AXES.map((a) => a.v.applyRotationQuaternion(q).normalize());
    }

    private drawRings(rig: Rig): void {
        const b = this.active ? this.ringBone() : null;
        if (!b) {
            this.layers.rings.style.display = "none";
            return;
        }
        const center = rig.worldPosition(b);
        const s = this.project(center);
        if (!s.visible) {
            this.layers.rings.style.display = "none";
            return;
        }
        this.layers.rings.style.display = "";
        const radius = RING_PX * this.worldPerPx(center);
        this.ball.setAttribute("cx", s.x.toFixed(1));
        this.ball.setAttribute("cy", s.y.toFixed(1));
        this.ball.setAttribute("r", String(RING_PX * 0.82));
        const axes = this.drag?.kind === "ring" ? null : this.ringAxes(rig, b);
        this.ringEls.forEach((ring, i) => {
            const a = axes ? axes[i]! : this.drag?.kind === "ring" && this.drag.index === i ? this.drag.axis : this.ringAxes(rig, b)[i]!;
            const { u, v } = basis(a);
            const pts: string[] = [];
            for (let k = 0; k <= 48; k++) {
                const t = (k / 48) * Math.PI * 2;
                const p = center.add(u.scale(Math.cos(t) * radius)).add(v.scale(Math.sin(t) * radius));
                const q = this.project(p);
                pts.push(`${q.x.toFixed(1)},${q.y.toFixed(1)}`);
            }
            const str = pts.join(" ");
            ring.line.setAttribute("points", str);
            ring.hit.setAttribute("points", str);
        });
    }

    // ---------- drags ----------

    private begin(e: PointerEvent, drag: Drag): void {
        e.preventDefault();
        e.stopPropagation();
        this.drag = drag;
        this.deps.editor.begin();
        try {
            (e.target as Element).setPointerCapture?.(e.pointerId);
        } catch {
            // capture is a nicety
        }
    }

    private startTurn(e: PointerEvent): void {
        const rig = this.deps.rig();
        const b = this.ringBone();
        if (!rig || !b) return;
        this.begin(e, { kind: "turn", bone: b, parentRot: rig.worldRotation(b.parent), local: this.localOf(b), x: e.clientX, y: e.clientY, moved: false });
    }

    private startRing(e: PointerEvent, index: number): void {
        const rig = this.deps.rig();
        const b = this.ringBone();
        if (!rig || !b) return;
        const axis = this.ringAxes(rig, b)[index]!;
        const center = rig.worldPosition(b);
        const { u, v } = basis(axis);
        const drag: Drag = {
            kind: "ring",
            bone: b,
            parentRot: rig.worldRotation(b.parent),
            local: this.localOf(b),
            axis,
            center,
            u,
            v,
            start: null,
            x: e.clientX,
            y: e.clientY,
            tangent: { x: 1, y: 0 },
            radius: RING_PX,
            moved: false,
            index
        };
        drag.start = this.ringAngle(drag, e);
        // edge-on rings (the plane can't be hit reliably): drag along the ring's direction on screen at the grab point
        const rect = this.deps.scene.canvas.getBoundingClientRect();
        const mouse = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        const radius = RING_PX * this.worldPerPx(center);
        let best = 0;
        let bestDist = Infinity;
        for (let k = 0; k < 48; k++) {
            const t = (k / 48) * Math.PI * 2;
            const q = this.project(center.add(u.scale(Math.cos(t) * radius)).add(v.scale(Math.sin(t) * radius)));
            const dist = Math.hypot(q.x - mouse.x, q.y - mouse.y);
            if (dist < bestDist) {
                bestDist = dist;
                best = t;
            }
        }
        const at = center.add(u.scale(Math.cos(best) * radius)).add(v.scale(Math.sin(best) * radius));
        const ahead = at.add(u.scale(-Math.sin(best) * radius * 0.05)).add(v.scale(Math.cos(best) * radius * 0.05));
        const a0 = this.project(at);
        const a1 = this.project(ahead);
        const len = Math.hypot(a1.x - a0.x, a1.y - a0.y);
        if (len > 0.5) drag.tangent = { x: (a1.x - a0.x) / len, y: (a1.y - a0.y) / len };
        else {
            const s0 = this.project(center);
            const gl = Math.max(1, Math.hypot(mouse.x - s0.x, mouse.y - s0.y));
            drag.tangent = { x: -(mouse.y - s0.y) / gl, y: (mouse.x - s0.x) / gl };
        }
        this.ringEls[index]!.line.classList.add("active");
        this.begin(e, drag);
    }

    private ringAngle(d: Extract<Drag, { kind: "ring" }>, e: PointerEvent): number | null {
        const { origin, dir } = this.ray(e);
        const denom = Vector3.Dot(dir, d.axis);
        if (Math.abs(denom) < 0.12) return null;
        const t = Vector3.Dot(d.center.subtract(origin), d.axis) / denom;
        if (t < 0) return null;
        const hit = origin.add(dir.scale(t)).subtract(d.center);
        return Math.atan2(Vector3.Dot(hit, d.v), Vector3.Dot(hit, d.u));
    }

    private startMove(e: PointerEvent, b: RigBone): void {
        const rig = this.deps.rig();
        if (!rig) return;
        const plane = rig.worldPosition(b);
        const startHit = this.planeHit(e, plane) ?? plane;
        const t = this.deps.editor.pose.bones[b.name]?.t;
        this.begin(e, { kind: "move", bone: b, parentRot: rig.worldRotation(b.parent), startT: t ? fromVec(t) : Vector3.Zero(), plane, startHit, moved: false });
    }

    private startHand(e: PointerEvent, side: Side): void {
        const rig = this.deps.rig();
        const h = rig?.handles.hands[side];
        if (!rig || !h) return;
        const arm = rig.bone(h.arm)!;
        const elbow = rig.bone(h.elbow)!;
        const wrist = rig.bone(h.wrist)!;
        const grab = this.handlePosition(rig, `hand-${side}`) ?? rig.worldPosition(wrist);
        const hit = this.planeHit(e, grab) ?? grab;
        const end = rig.worldPosition(wrist);
        this.begin(e, {
            kind: "hand",
            arm,
            elbow,
            armParent: rig.worldRotation(arm.parent),
            armLocal: this.localOf(arm),
            elbowParent: rig.worldRotation(elbow.parent),
            elbowLocal: this.localOf(elbow),
            root: rig.worldPosition(arm),
            joint: rig.worldPosition(elbow),
            end,
            plane: grab,
            offset: hit.subtract(end),
            // elbows point back and a little down when the arm is straight
            pole: new Vector3(0, -0.4, 1),
            moved: false
        });
    }

    private startGaze(e: PointerEvent): void {
        const rig = this.deps.rig();
        if (!rig) return;
        const names = [rig.handles.neck, rig.handles.head, rig.handles.eyes];
        const locals = names.map((n) => {
            const b = rig.bone(n);
            return b ? this.localOf(b) : null;
        });
        this.begin(e, { kind: "gaze", locals, names, plane: this.gazePoint ?? this.gazeDefault(rig) ?? Vector3.Zero(), moved: false });
    }

    private onMove(e: PointerEvent): void {
        const d = this.drag;
        const rig = this.deps.rig();
        if (!d || !rig) return;
        const ed = this.deps.editor;
        if (d.kind === "turn") {
            const dx = e.clientX - d.x;
            const dy = e.clientY - d.y;
            if (!d.moved && Math.hypot(dx, dy) < 2) return;
            d.moved = true;
            const cam = this.deps.scene.camera;
            const delta = trackball(dx, dy, cam.getDirection(Vector3.Up()), cam.getDirection(Vector3.Right()), 0.008);
            ed.setRotation(d.bone.name, toQuat(turnLocal(d.parentRot, d.local, delta)));
        } else if (d.kind === "ring") {
            d.moved = true;
            let angle: number;
            const now = this.ringAngle(d, e);
            if (now !== null && d.start !== null) {
                angle = now - d.start;
            } else {
                angle = ((e.clientX - d.x) * d.tangent.x + (e.clientY - d.y) * d.tangent.y) / d.radius;
            }
            const delta = Quaternion.RotationAxis(d.axis, angle);
            ed.setRotation(d.bone.name, toQuat(turnLocal(d.parentRot, d.local, delta)));
        } else if (d.kind === "move") {
            const hit = this.planeHit(e, d.plane);
            if (!hit) return;
            d.moved = true;
            const local = hit.subtract(d.startHit).applyRotationQuaternion(Quaternion.Inverse(d.parentRot));
            ed.setOffset(d.bone.name, toVec(d.startT.add(local)));
        } else if (d.kind === "hand") {
            const hit = this.planeHit(e, d.plane);
            if (!hit) return;
            d.moved = true;
            const r = solveTwoBone(d.root, d.joint, d.end, hit.subtract(d.offset), d.pole);
            ed.setRotation(d.arm.name, toQuat(turnLocal(d.armParent, d.armLocal, r.upper)));
            ed.setRotation(d.elbow.name, toQuat(turnLocal(r.upper.multiply(d.elbowParent), d.elbowLocal, r.lower)));
        } else if (d.kind === "gaze") {
            const hit = this.planeHit(e, d.plane);
            if (!hit) return;
            d.moved = true;
            this.gazePoint = hit;
            const turn = rig.lookTurn(hit, d.locals);
            const s = shareTurn(turn);
            const next = turnChain(Quaternion.Identity(), d.locals, [s.neck, s.head, s.eyes]);
            next.forEach((q, i) => {
                const name = d.names[i];
                if (q && name) ed.setRotation(name, toQuat(q));
            });
        }
    }

    private onUp(_e: PointerEvent): void {
        if (!this.drag) return;
        this.drag = null;
        for (const r of this.ringEls) r.line.classList.remove("active");
        this.deps.editor.end();
    }
}

/** Two directions at right angles to `a` (and to each other), u then v = a × u */
function basis(a: Vector3): { u: Vector3; v: Vector3 } {
    const helper = Math.abs(a.y) < 0.9 ? Vector3.Up() : Vector3.Right();
    const u = Vector3.Cross(helper, a).normalize();
    const v = Vector3.Cross(a, u).normalize();
    return { u, v };
}
