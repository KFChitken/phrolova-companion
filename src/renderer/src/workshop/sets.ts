// 场景道具 on the stage: stages, rooms and props from the library's 场景道具 folder, beside the people. A scene stands
// under everyone (the workshop's floor and grid go while one shows), set so the floor under the stage's centre is at
// the people's feet. A prop stands on the floor, or is held: it follows a bone of someone (her right hand, left hand,
// head or back) and keeps where it was put relative to that bone. The selected one gets Babylon's move / turn / size
// handles and a small bar of what can be done with it. A dance's stage and prop motions (its lights, a microphone) play
// on the one whose bones they move, in step with the timeline, and go when the dance does.
import "@babylonjs/core/Loading/loadingScreen";
import "@babylonjs/loaders/glTF/2.0";

import { GizmoManager } from "@babylonjs/core/Gizmos/gizmoManager";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Ray } from "@babylonjs/core/Culling/ray";
import type { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";
import { MmdStandardMaterialBuilder } from "babylon-mmd/esm/Loader/mmdStandardMaterialBuilder";
import { RegisterPmdLoader } from "babylon-mmd/esm/Loader/pmdLoader.pure";
import type { MmdMesh } from "babylon-mmd/esm/Runtime/mmdMesh";
import type { MmdModel } from "babylon-mmd/esm/Runtime/mmdModel";
import type { MmdRuntimeAnimationHandle } from "babylon-mmd/esm/Runtime/mmdRuntimeAnimationHandle";
import { MmdStandardMaterialProxy } from "babylon-mmd/esm/Runtime/mmdStandardMaterialProxy";

import type { CompanionApi } from "../../../preload/index";
import type { FolderPart } from "../../../shared/dancers";
import { METERS_TO_MMD } from "../../../shared/home";
import {
    HOLD_LABEL,
    holdBoneName,
    heldBySize,
    type HoldBone,
    matchSetMotions,
    MAX_SETS,
    newSetMember,
    type SetKind,
    type SetMember
} from "../../../shared/sets";
import { facing } from "../../../shared/cast";
import { parseX } from "../../../shared/xfile";
import type { WorkshopSettings } from "../../../shared/workshop";
import { toLocalUrl } from "../stage";
import type { Actor, Cast } from "./cast";
import { readMotion } from "./files";
import type { WorkshopScene } from "./scene";
import type { TimelineUi } from "./timelineUi";
import { el, toast } from "./ui";
import { buildXModel } from "./xMesh";

RegisterPmdLoader();

type WorkshopApi = CompanionApi["workshop"];

/** A stage's or prop's motion, read: what it was said to be and the model it goes with (from an import), if known */
export interface StageMotion {
    name: string;
    animation: MmdAnimation;
    kind: SetKind | null;
    model: string | null;
    /** The file, for a combo to point at (null: not known) */
    ref: string | null;
}

/** Whose dance a stage motion came with: it goes when that dance does */
export interface SetOwner {
    actor: number;
    motion: string;
}

export interface SetPiece {
    readonly id: number;
    /** What is kept (the same object as in settings.sets) */
    member: SetMember;
    name: string;
    /** Moved, turned and sized (null while it loads) */
    root: TransformNode | null;
    meshes: AbstractMesh[];
    /** An MMD model (PMX / PMD): its bones and expressions can play a motion */
    mmd: { mesh: MmdMesh; model: MmdModel } | null;
    container: AssetContainer | null;
    /** What else goes when it is taken off (an accessory's own meshes and textures) */
    disposeOwn: (() => void) | null;
    bones: Set<string>;
    /** Its size at rest, at scale 1, how far its lowest point is below its origin, and its middle */
    size: Vector3;
    bottom: number;
    center: Vector3;
    /** Who holds it (null: on the floor) */
    holder: Actor | null;
    motion: { name: string; handle: MmdRuntimeAnimationHandle; duration: number; owner: SetOwner | null; ref: string | null } | null;
}

export interface SetsDeps {
    api: WorkshopApi;
    scene: WorkshopScene;
    settings: WorkshopSettings;
    save: () => void;
    cast: Cast;
    /** ~/Documents/弗洛洛工坊 (its 场景道具 folder holds the models) */
    libraryDir: string;
    timeline: () => TimelineUi | null;
    busy: (text: string | null) => void;
    /** 「＋ 场景道具」: the library shows its 场景道具 page */
    showLibrary: () => void;
    /** A picture of one was taken: the library shows it */
    pictured: () => void;
}

type Mode = "move" | "turn" | "size";

const MODE_LABEL: Record<Mode, string> = { move: "挪", turn: "转", size: "大小" };
const KIND_ICON: Record<SetKind, string> = { scene: "🏛", prop: "📦" };
/** A prop in someone's hand shows a hand, one on the ground a box */
const iconOf = (p: SetPiece): string => (p.member.kind === "prop" && p.member.hold ? "✋" : KIND_ICON[p.member.kind]);

/** 「场景/某舞台/stage.pmx」 → 「某舞台」: the folder it came in, else the file's own name */
export function setName(file: string): string {
    const parts = file.split("/");
    const stem = (parts[parts.length - 1] ?? file).replace(/\.[^.]+$/, "");
    const top = parts[0] === "场景" || parts[0] === "道具" ? 1 : 0;
    return parts.length - top >= 2 ? parts[top]! : stem;
}

export class SetPieces {
    readonly pieces: SetPiece[] = [];
    private sel: SetPiece | null = null;
    private nextId = 1;
    private queue: Promise<unknown> = Promise.resolve();
    private gizmos: GizmoManager;
    private mode: Mode = "move";
    /** A handle is being dragged: what it is dragging does not follow its bone meanwhile */
    private dragging = false;
    private tools: HTMLElement;
    private floorHidden = false;
    /** Its picture is being taken: it stands as it was made for a moment */
    private picturing: SetPiece | null = null;
    private tmp = new Matrix();
    private tmp2 = new Matrix();

    constructor(private deps: SetsDeps) {
        const scene = deps.scene.scene;
        this.gizmos = new GizmoManager(scene);
        this.gizmos.usePointerToAttachGizmos = false;
        this.gizmos.clearGizmoOnEmptyPointerEvent = false;
        this.gizmos.positionGizmoEnabled = false;
        this.gizmos.rotationGizmoEnabled = false;
        this.gizmos.scaleGizmoEnabled = false;
        this.tools = el("div", { id: "set-tools", hidden: true });
        document.getElementById("view")!.append(this.tools);
        // after the runtime has moved everyone's bones this frame: held things go where their bone is now
        scene.onBeforeRenderObservable.add(() => this.follow());
    }

    get selected(): SetPiece | null {
        return this.sel;
    }

    /** The url a file of 场景道具 is read from */
    private pathOf(file: string): string {
        return `${this.deps.libraryDir.replace(/\\/g, "/").replace(/\/$/, "")}/场景道具/${file}`;
    }

    private enqueue<T>(job: () => Promise<T>): Promise<T> {
        const run = this.queue.then(job, job);
        this.queue = run.catch(() => undefined);
        return run;
    }

    // ---------- putting them on the stage ----------

    /** Opening the window: what was on the stage last time (one at a time) */
    async start(members: SetMember[]): Promise<void> {
        this.deps.settings.sets = [];
        for (const m of members.slice(0, MAX_SETS)) {
            const p = this.make(m);
            this.pieces.push(p);
        }
        this.sync();
        this.deps.cast.renderBar();
        for (const p of [...this.pieces]) {
            const ok = await this.enqueue(() => this.load(p));
            if (!ok) this.drop(p);
            else this.applyHold(p);
        }
        this.syncFloor();
        this.deps.cast.renderBar();
    }

    private make(member: SetMember): SetPiece {
        return {
            id: this.nextId++,
            member,
            name: setName(member.file),
            root: null,
            meshes: [],
            mmd: null,
            container: null,
            disposeOwn: null,
            bones: new Set(),
            size: new Vector3(1, 1, 1),
            bottom: 0,
            center: Vector3.Zero(),
            holder: null,
            motion: null
        };
    }

    /**
     * 场景道具's item clicked: on the stage (placed by itself: a scene under everyone, a small prop in the selected
     * person's right hand, a big one on the floor beside her), selected
     */
    async add(file: string, opts: { quiet?: boolean; kind?: SetKind; forMotion?: boolean } = {}): Promise<SetPiece | null> {
        if (this.pieces.length >= MAX_SETS) {
            toast(`台上最多放 ${MAX_SETS} 个场景道具`);
            return null;
        }
        const member = newSetMember(file, opts.kind);
        const p = this.make(member);
        this.pieces.push(p);
        this.sync();
        this.deps.cast.renderBar();
        const ok = await this.enqueue(() => this.load(p, true));
        if (!ok) {
            this.drop(p);
            return null;
        }
        if (opts.forMotion) this.freeForMotion(p);
        else this.placeNew(p);
        this.syncFloor();
        this.select(p);
        this.sync();
        if (!opts.quiet) {
            const where = p.member.kind === "scene" ? "摆上台了，地板对齐她脚下" : p.member.hold ? `放在${this.holderName(p)}${HOLD_LABEL[p.member.hold.bone]}里` : "放在地上了";
            toast(`「${p.name}」${where}。拖彩色箭头挪、换「转」「大小」调；下面的小条能换手、放地上`, 5200);
        }
        void this.pictureLater(p);
        return p;
    }

    private holderName(p: SetPiece): string {
        return p.holder ? this.deps.cast.nameOf(p.holder) : "她";
    }

    /** Loads the model (PMX / PMD as MMD models that can play motions, .x accessories, glTF) */
    private async load(p: SetPiece, fresh = false): Promise<boolean> {
        const ws = this.deps.scene;
        const scene = ws.scene;
        const file = p.member.file;
        const path = this.pathOf(file);
        const ext = (file.match(/\.[^.]+$/)?.[0] ?? "").toLowerCase();
        this.deps.busy(`正在放「${p.name}」…`);
        try {
            if (ext === ".pmx" || ext === ".pmd") {
                const container = await LoadAssetContainerAsync(toLocalUrl(path), scene, {
                    pluginExtension: ext,
                    pluginOptions: { mmdmodel: { materialBuilder: new MmdStandardMaterialBuilder(), loggingEnabled: false, boundingBoxMargin: 0 } }
                });
                container.addAllToScene();
                const mesh = container.meshes[0] as MmdMesh;
                // read before the runtime takes the model over (it lets go of the metadata)
                p.bones = new Set(mesh.metadata.bones.map((b) => b.name));
                const label = mesh.metadata.header.modelName;
                if (label && /^(stage|model|舞台|ステージ|新規モデル)$/i.test(p.name)) p.name = label;
                // no physics: a stage's curtains or a prop's tassel stay as they are (a held thing would fight its hand)
                const model = ws.runtime.createMmdModel(mesh, { materialProxyConstructor: MmdStandardMaterialProxy, buildPhysics: false });
                p.mmd = { mesh, model };
                p.container = container;
                p.root = mesh;
                p.meshes = [mesh, ...mesh.getChildMeshes(false)].filter((m) => m.getTotalVertices() > 0);
            } else if (ext === ".x") {
                const r = await fetch(toLocalUrl(path));
                if (!r.ok) throw new Error("文件读不了");
                const model = parseX(new Uint8Array(await r.arrayBuffer()));
                const built = buildXModel(scene, model, path, p.name);
                p.root = built.root;
                p.meshes = built.meshes;
                p.disposeOwn = () => {
                    for (const m of built.meshes) {
                        m.material?.dispose(true, true);
                        m.dispose();
                    }
                    built.root.dispose();
                };
            } else {
                const container = await LoadAssetContainerAsync(toLocalUrl(path), scene, { pluginExtension: ext === ".gltf" ? ".gltf" : ".glb" });
                // a glTF brings its own lights and cameras: the stage has its own
                for (const l of [...container.lights]) l.dispose();
                for (const c of [...container.cameras]) c.dispose();
                container.addAllToScene();
                const root = new TransformNode(p.name, scene);
                const inner = new TransformNode(`${p.name}-m`, scene);
                inner.parent = root;
                // metres to MMD's units: its size 1 is its real size beside the people
                inner.scaling.setAll(METERS_TO_MMD);
                const top = container.rootNodes.length ? container.rootNodes : container.meshes.filter((m) => !m.parent);
                for (const n of top) n.parent = inner;
                p.root = root;
                p.container = container;
                p.meshes = container.meshes.filter((m) => m.getTotalVertices() > 0);
            }
        } catch (e) {
            console.warn("[工坊] 场景道具没放上:", e);
            const why = e instanceof Error ? e.message : String(e);
            toast(`「${p.name}」放不上台：${/404|not found|读不了/i.test(why) ? "文件找不到了（可能被挪走或删了）" : why}`, 5200);
            return false;
        } finally {
            this.deps.busy(null);
        }
        if (!this.pieces.includes(p)) {
            this.unload(p);
            return false;
        }
        for (const m of p.meshes) {
            m.isPickable = true;
            // a dance's stage moves its lights far from where they rest: never left out of the picture for it
            m.alwaysSelectAsActiveMesh = true;
        }
        // its size and lowest point at rest, unmoved
        const root = p.root!;
        root.position.setAll(0);
        root.rotationQuaternion = Quaternion.Identity();
        root.scaling.setAll(1);
        const b = this.bounds(p);
        p.size = b.max.subtract(b.min);
        p.bottom = b.min.y;
        p.center = Vector3.Center(b.min, b.max);
        ws.addSetMeshes(p.meshes, p.member.kind === "prop");
        this.applyPlace(p);
        p.root!.setEnabled(!p.member.hidden);
        if (!fresh && p.member.hold) this.applyHold(p);
        return true;
    }

    /** The box it fills now, in the world */
    private bounds(p: SetPiece): { min: Vector3; max: Vector3 } {
        const min = new Vector3(Infinity, Infinity, Infinity);
        const max = new Vector3(-Infinity, -Infinity, -Infinity);
        p.root?.computeWorldMatrix(true);
        for (const m of p.meshes) {
            m.computeWorldMatrix(true);
            m.refreshBoundingInfo(false, false);
            const bb = m.getBoundingInfo().boundingBox;
            min.minimizeInPlace(bb.minimumWorld);
            max.maximizeInPlace(bb.maximumWorld);
        }
        if (!Number.isFinite(min.x)) return { min: Vector3.Zero(), max: Vector3.Zero() };
        return { min, max };
    }

    /** Where a new one goes: a scene's floor at the feet, a small prop in a hand, a big one beside her */
    private placeNew(p: SetPiece): void {
        const m = p.member;
        m.rot = [0, 0, 0, 1];
        m.scale = 1;
        if (m.kind === "scene") {
            m.hold = null;
            p.holder = null;
            m.pos = [0, 0, 0];
            this.applyPlace(p);
            m.pos = [0, round(-this.floorUnder(p)), 0];
            this.applyPlace(p);
            return;
        }
        const who = this.deps.cast.selected ?? this.deps.cast.visible()[0] ?? null;
        if (who?.rig && heldBySize({ x: p.size.x, y: p.size.y, z: p.size.z }) && holdBoneName("right", who.rig.byName)) {
            this.hold(p, who, "right");
            return;
        }
        this.putDown(p, who);
    }

    /**
     * A prop about to play its own motion: back where its author made it (the motion moves it from there, beside the
     * dancers); out of anyone's hand. A scene stays where it was put.
     */
    private freeForMotion(p: SetPiece): void {
        if (p.member.kind === "scene") {
            if (!p.member.pos.some((v) => v !== 0) && p.member.scale === 1) this.placeNew(p);
            return;
        }
        p.holder = null;
        Object.assign(p.member, { hold: null, pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: 1 });
        this.applyPlace(p);
    }

    /** The height of the floor under a scene's middle (the hit nearest the feet of everything facing up), or 0 */
    private floorUnder(p: SetPiece): number {
        const scene = this.deps.scene.scene;
        const meshes = new Set(p.meshes);
        for (const m of p.meshes) m.computeWorldMatrix(true);
        let best: number | null = null;
        for (const [x, z] of [
            [0, 0],
            [2, 2],
            [-2, -2],
            [2, -2],
            [-2, 2]
        ] as const) {
            const ray = new Ray(new Vector3(x, 5000, z), new Vector3(0, -1, 0), 10000);
            const hits = scene.multiPickWithRay(ray, (m) => meshes.has(m)) ?? [];
            for (const h of hits) {
                if (!h.hit || !h.pickedPoint) continue;
                // a floor faces up (the underside of the stage, or of a roof, does not)
                const n = h.getNormal(true, true);
                if (!n || n.y < 0.5) continue;
                const y = h.pickedPoint.y;
                if (best === null || Math.abs(y) < Math.abs(best)) best = y;
            }
            if (best !== null) break;
        }
        return best !== null && Math.abs(best) > 0.02 ? best : 0;
    }

    /** On the floor beside someone (or the stage's middle), standing on it */
    private putDown(p: SetPiece, who: Actor | null): void {
        const m = p.member;
        m.hold = null;
        p.holder = null;
        const place = who?.member.place ?? { x: 0, z: 0, yaw: 0 };
        const h = who?.rig?.height ?? 18;
        const f = facing(place.yaw);
        // to her right, a little in front of her
        const right = { x: -f.z, z: f.x };
        const d = 0.32 * h + Math.max(p.size.x, p.size.z) * 0.5 * m.scale;
        m.pos = [round(place.x + right.x * d + f.x * 0.1 * h), round(-p.bottom * m.scale), round(place.z + right.z * d + f.z * 0.1 * h)];
        const q = Quaternion.RotationAxis(Vector3.Up(), (-place.yaw * Math.PI) / 180);
        m.rot = [q.x, q.y, q.z, q.w];
        this.applyPlace(p);
    }

    /** In someone's hand (or on her head, her back): it follows that bone from now on */
    private hold(p: SetPiece, who: Actor, bone: HoldBone): void {
        p.holder = who;
        p.member.hold = { actor: Math.max(0, this.deps.cast.actors.indexOf(who)), bone };
        const at = this.holdPlace(p, who, bone);
        p.member.pos = at.pos;
        p.member.rot = at.rot;
        p.member.scale = 1;
        this.follow();
    }

    /**
     * Where a newly held thing sits from its bone (MMD's bones stand unturned at rest, so this is as in the world). In
     * a hand: gripped across the fist, its long side pointing forward (as a hand at rest, palm down, holds a stick),
     * its middle in the palm; on the head: standing on top of it; on the back: against it, behind her.
     */
    private holdPlace(p: SetPiece, who: Actor, bone: HoldBone): { pos: [number, number, number]; rot: [number, number, number, number] } {
        const r = who.rig;
        const c = p.center;
        const out = (v: Vector3, q = Quaternion.Identity()): { pos: [number, number, number]; rot: [number, number, number, number] } => ({
            pos: [round(v.x), round(v.y), round(v.z)],
            rot: [q.x, q.y, q.z, q.w]
        });
        if (!r) return out(c.scale(-1));
        if (bone === "right" || bone === "left") {
            const side = bone === "right" ? "右" : "左";
            const wrist = r.bone(holdBoneName(bone, r.byName));
            const finger = [`${side}中指２`, `${side}中指2`, `${side}人指２`, `${side}人指2`, `${side}手先`].map((n) => r.bone(n)).find((b) => b);
            const palm = wrist && finger ? finger.restWorld.subtract(wrist.restWorld).scale(0.5) : Vector3.Zero();
            const s = p.size;
            const sides = [s.x, s.y, s.z].sort((a, b) => b - a);
            const q = Quaternion.Identity();
            // a stick (a microphone, a sword): its long side forward (MMD's models face -Z); a flat or round thing (a
            // fan, a cup) stands as it was made, its face to the front
            if (sides[1]! < sides[0]! * 0.5) {
                const long = s.x >= s.y && s.x >= s.z ? Vector3.Right() : s.y >= s.z ? Vector3.Up() : Vector3.Forward();
                Quaternion.FromUnitVectorsToRef(long, new Vector3(0, 0, -1), q);
            }
            return out(palm.subtract(c.applyRotationQuaternion(q)), q);
        }
        if (bone === "head") return out(new Vector3(-c.x, r.height * 0.14 - p.bottom, -c.z));
        // behind her is +Z
        return out(new Vector3(-c.x, -c.y, r.height * 0.09 + p.size.z / 2 - c.z));
    }

    /** From the saved hold: who it is (her place in the cast); she is not there any more: on the floor */
    private applyHold(p: SetPiece): void {
        const h = p.member.hold;
        if (!h) {
            p.holder = null;
            return;
        }
        const who = this.deps.cast.actors[h.actor] ?? null;
        if (!who) {
            this.putDown(p, null);
            return;
        }
        p.holder = who;
    }

    /** Its root as the member says (on the floor); a held one is placed every frame */
    private applyPlace(p: SetPiece): void {
        const root = p.root;
        if (!root || p.member.hold) return;
        const m = p.member;
        root.position.set(m.pos[0], m.pos[1], m.pos[2]);
        root.rotationQuaternion = new Quaternion(m.rot[0], m.rot[1], m.rot[2], m.rot[3]);
        root.scaling.setAll(m.scale);
        root.computeWorldMatrix(true);
    }

    /** The bone a held one follows, in the world (null: her model is not there, or lacks that bone) */
    private boneWorld(p: SetPiece, out: Matrix): Matrix | null {
        const who = p.holder;
        const r = who?.rig;
        const h = p.member.hold;
        if (!r || !h) return null;
        const name = holdBoneName(h.bone, r.byName);
        const b = name ? r.bone(name) : null;
        if (!b) return null;
        Matrix.FromArrayToRef(b.rt.worldMatrix, 0, this.tmp2);
        this.tmp2.multiplyToRef(r.loaded.mesh.getWorldMatrix(), out);
        return out;
    }

    /** Every frame: what is held goes where its bone is now */
    private follow(): void {
        for (const p of this.pieces) {
            const root = p.root;
            if (!root || !p.member.hold || (this.dragging && p === this.sel) || p === this.picturing) continue;
            const bone = this.boneWorld(p, this.tmp);
            if (!bone) continue;
            const m = p.member;
            const local = Matrix.Compose(new Vector3(m.scale, m.scale, m.scale), new Quaternion(m.rot[0], m.rot[1], m.rot[2], m.rot[3]), new Vector3(m.pos[0], m.pos[1], m.pos[2]));
            const world = local.multiply(bone);
            const s = new Vector3();
            const q = new Quaternion();
            const t = new Vector3();
            world.decompose(s, q, t);
            root.position.copyFrom(t);
            root.rotationQuaternion = q;
            root.scaling.copyFrom(s);
        }
    }

    /** After a handle was dragged: what was moved is kept (a held one: relative to its bone) */
    private takePlace(p: SetPiece): void {
        const root = p.root;
        if (!root) return;
        root.computeWorldMatrix(true);
        const world = root.getWorldMatrix().clone();
        const m = p.member;
        if (m.hold) {
            const bone = this.boneWorld(p, this.tmp);
            if (bone) {
                const inv = bone.clone().invert();
                world.multiplyToRef(inv, world);
            }
        }
        const s = new Vector3();
        const q = new Quaternion();
        const t = new Vector3();
        world.decompose(s, q, t);
        m.pos = [round(t.x), round(t.y), round(t.z)];
        m.rot = [q.x, q.y, q.z, q.w];
        m.scale = Math.round(Math.max(0.01, Math.min(100, (s.x + s.y + s.z) / 3)) * 1000) / 1000;
        this.sync();
    }

    // ---------- taking off, hiding ----------

    remove(p: SetPiece): void {
        const i = this.pieces.indexOf(p);
        if (i < 0) return;
        if (this.sel === p) this.select(null);
        this.pieces.splice(i, 1);
        this.unload(p);
        this.sync();
        this.syncFloor();
        this.deps.cast.renderBar();
    }

    private drop(p: SetPiece): void {
        const i = this.pieces.indexOf(p);
        if (i >= 0) this.pieces.splice(i, 1);
        this.unload(p);
        this.sync();
        this.deps.cast.renderBar();
    }

    private unload(p: SetPiece): void {
        this.detachMotion(p);
        if (p.meshes.length) this.deps.scene.removeSetMeshes(p.meshes);
        if (p.mmd) this.deps.scene.runtime.destroyMmdModel(p.mmd.model);
        p.container?.dispose();
        p.disposeOwn?.();
        p.root?.dispose();
        p.root = null;
        p.mmd = null;
        p.container = null;
        p.meshes = [];
    }

    setHidden(p: SetPiece, hidden: boolean): void {
        p.member.hidden = hidden;
        p.root?.setEnabled(!hidden);
        if (hidden && this.sel === p) this.select(null);
        this.sync();
        this.syncFloor();
        this.deps.cast.renderBar();
    }

    /** The workshop's own floor and grid go while a scene shows (its floor is the floor) */
    private syncFloor(): void {
        const hide = this.pieces.some((p) => p.member.kind === "scene" && !p.member.hidden && p.root);
        if (hide === this.floorHidden) return;
        this.floorHidden = hide;
        this.deps.scene.setStageFloor(!hide);
    }

    /** Someone left the stage (or a combo replaced everyone): what she held goes down on the floor */
    castChanged(): void {
        let moved = false;
        for (const p of this.pieces) {
            if (p.holder && !this.deps.cast.actors.includes(p.holder)) {
                this.putDown(p, null);
                moved = true;
            }
        }
        if (moved) this.sync();
    }

    /** Settings follow (who holds what, by her place in the cast now) */
    private sync(): void {
        for (const p of this.pieces) {
            if (p.member.hold && p.holder) p.member.hold.actor = Math.max(0, this.deps.cast.actors.indexOf(p.holder));
        }
        this.deps.settings.sets = this.pieces.map((p) => p.member);
        this.deps.save();
    }

    /** A model of 场景道具 moved between 场景 and 道具: the ones of it on the stage follow (a new scene goes under everyone) */
    moved(from: string, to: string, kind: SetKind): void {
        let any = false;
        for (const p of this.pieces) {
            if (p.member.file !== from) continue;
            any = true;
            p.member.file = to;
            if (p.member.kind === kind) continue;
            p.member.kind = kind;
            if (kind === "scene" && p.root) this.placeNew(p);
        }
        if (!any) return;
        this.sync();
        this.syncFloor();
        this.renderTools();
        this.deps.cast.renderBar();
    }

    /** What is on the stage, for a combo (the motions by their files) */
    draft(): { member: SetMember; motion: { name: string; ref: string } | null }[] {
        return this.pieces
            .filter((p) => p.root)
            .map((p) => ({
                member: { ...p.member, pos: [...p.member.pos], rot: [...p.member.rot], hold: p.member.hold ? { ...p.member.hold } : null },
                motion: p.motion?.ref ? { name: p.motion.name, ref: p.motion.ref } : null
            }));
    }

    /**
     * A combo's stages and props instead of what is there (after its people are on: a prop goes back into the hand it
     * was in). Each one's motion goes on it, `owner`'s: it stops with that dance. Returns the names it could not load.
     */
    async replaceAll(list: { member: SetMember; motion: { name: string; animation: MmdAnimation; ref: string | null } | null }[], owner: SetOwner | null): Promise<string[]> {
        this.clear();
        await this.start(list.map((x) => x.member));
        const lost: string[] = [];
        for (const x of list) {
            const p = this.pieces.find((q) => q.member === x.member);
            if (!p) {
                lost.push(`「${setName(x.member.file)}」`);
                continue;
            }
            if (x.motion && p.mmd) this.attachMotion(p, x.motion, owner);
        }
        this.deps.cast.renderBar();
        return lost;
    }

    /** Everything off the stage (a combo is about to put its own on) */
    clear(): void {
        this.select(null);
        for (const p of [...this.pieces]) this.unload(p);
        this.pieces.length = 0;
        this.sync();
        this.syncFloor();
        this.deps.cast.renderBar();
    }

    // ---------- the selected one: handles and its bar ----------

    select(p: SetPiece | null): void {
        if (p && (!this.pieces.includes(p) || p.member.hidden)) p = null;
        this.sel = p;
        this.applyMode();
        this.renderTools();
        this.deps.cast.renderBar();
    }

    private applyMode(): void {
        const g = this.gizmos;
        const p = this.sel;
        g.attachToNode(null);
        g.positionGizmoEnabled = !!p && this.mode === "move";
        g.rotationGizmoEnabled = !!p && this.mode === "turn";
        g.scaleGizmoEnabled = !!p && this.mode === "size";
        const gz = g.gizmos;
        if (gz.scaleGizmo) {
            // one size for the whole thing (stretching it out of shape is not what this is for)
            gz.scaleGizmo.xGizmo.isEnabled = false;
            gz.scaleGizmo.yGizmo.isEnabled = false;
            gz.scaleGizmo.zGizmo.isEnabled = false;
            gz.scaleGizmo.uniformScaleGizmo.isEnabled = true;
            gz.scaleGizmo.sensitivity = 3;
        }
        for (const x of [gz.positionGizmo, gz.rotationGizmo, gz.scaleGizmo]) {
            if (!x || (x as { __sets?: boolean }).__sets) continue;
            (x as { __sets?: boolean }).__sets = true;
            x.onDragStartObservable.add(() => (this.dragging = true));
            x.onDragEndObservable.add(() => {
                this.dragging = false;
                if (this.sel) this.takePlace(this.sel);
            });
        }
        if (p?.root) g.attachToNode(p.root);
    }

    private renderTools(): void {
        const p = this.sel;
        this.tools.hidden = !p;
        if (!p) {
            this.tools.replaceChildren();
            return;
        }
        const btn = (label: string, run: () => void, on = false, title = ""): HTMLButtonElement => {
            const b = el("button", { textContent: label, cls: on ? "on" : "", title });
            b.addEventListener("click", (e) => {
                e.stopPropagation();
                run();
            });
            return b;
        };
        const modes = (Object.keys(MODE_LABEL) as Mode[]).map((m) =>
            btn(MODE_LABEL[m], () => {
                this.mode = m;
                this.applyMode();
                this.renderTools();
            }, this.mode === m, m === "move" ? "拖彩色箭头挪" : m === "turn" ? "拖圆环转" : "拖中间的方块放大缩小")
        );
        const parts: (HTMLElement | string)[] = [el("span", { cls: "name", textContent: `${iconOf(p)} ${p.name}` }), el("span", { cls: "grp" }, ...modes)];
        if (p.member.kind === "prop") {
            const holds = (Object.keys(HOLD_LABEL) as HoldBone[]).map((h) =>
                btn(HOLD_LABEL[h], () => this.setHold(p, h), p.member.hold?.bone === h, `${h === "right" || h === "left" ? "拿在" : "放在"}选中那个人的${HOLD_LABEL[h]}`)
            );
            holds.push(btn("地上", () => this.setHold(p, null), !p.member.hold, "放在地上"));
            parts.push(el("span", { cls: "grp" }, ...holds));
        }
        parts.push(btn("放回原处", () => this.resetPlace(p), false, p.member.kind === "scene" ? "回到台子中间，地板对齐她脚下" : "回到刚放上来的样子"));
        parts.push(btn("完成", () => this.select(null), false, "收起把手（Esc）"));
        this.tools.replaceChildren(...parts);
    }

    /** Into the selected person's hand (or onto her head / back), or down on the floor (null) */
    setHold(p: SetPiece, bone: HoldBone | null): void {
        if (!bone) {
            this.putDown(p, p.holder ?? this.deps.cast.selected);
        } else {
            const who = this.deps.cast.selected ?? p.holder ?? this.deps.cast.visible()[0] ?? null;
            if (!who?.rig) {
                toast("台上没有人能拿它");
                return;
            }
            if (!holdBoneName(bone, who.rig.byName)) {
                toast(`${this.deps.cast.nameOf(who)}的模型没有${HOLD_LABEL[bone]}的骨骼`);
                return;
            }
            this.hold(p, who, bone);
        }
        this.sync();
        this.applyMode();
        this.renderTools();
        this.deps.cast.renderBar();
    }

    resetPlace(p: SetPiece): void {
        if (p.member.kind === "prop" && p.member.hold && p.holder) this.hold(p, p.holder, p.member.hold.bone);
        else {
            p.member.scale = 1;
            if (p.member.kind === "scene") this.placeNew(p);
            else this.putDown(p, this.deps.cast.selected);
        }
        this.sync();
    }

    // ---------- chips in the bar above the view ----------

    /** One chip per set piece, after the people's, and 「＋ 场景道具」 */
    chips(): HTMLElement[] {
        const out: HTMLElement[] = this.pieces.map((p) => {
            const chip = el("div", {
                cls: `cast-chip set-chip${p === this.sel ? " sel" : ""}${p.member.hidden ? " off" : ""}${p.root ? "" : " loading"}`,
                data: { set: String(p.id) },
                title: `${p.member.kind === "scene" ? "场景" : "道具"}：${p.member.file}${p.holder ? `\n${this.deps.cast.nameOf(p.holder)}${p.member.hold ? HOLD_LABEL[p.member.hold.bone] : ""}拿着` : ""}${p.motion ? `\n正在跟着「${p.motion.name}」动` : ""}`
            });
            chip.append(el("span", { cls: "icon", textContent: iconOf(p) }), el("span", { cls: "name", textContent: p.name }));
            const eye = el("button", { cls: "mini eye", textContent: p.member.hidden ? "◌" : "👁", title: p.member.hidden ? "显示" : "先藏起来" });
            eye.addEventListener("click", (e) => {
                e.stopPropagation();
                this.setHidden(p, !p.member.hidden);
            });
            const x = el("button", { cls: "mini x", textContent: "×", title: "从台上拿掉（场景道具里的文件还在）" });
            x.addEventListener("click", (e) => {
                e.stopPropagation();
                this.remove(p);
            });
            chip.append(eye, x);
            chip.addEventListener("click", () => this.select(p === this.sel ? null : p));
            return chip;
        });
        const add = el("button", { cls: "cast-add set-add", textContent: "＋ 场景道具", title: "从左边「场景道具」里选舞台、房间或道具放上台" });
        add.addEventListener("click", (e) => {
            e.stopPropagation();
            this.deps.showLibrary();
        });
        out.push(add);
        return out;
    }

    /** A set piece's mesh under the mouse (a click in the view selects it) */
    pieceOf(mesh: AbstractMesh | null | undefined): SetPiece | null {
        if (!mesh) return null;
        return this.pieces.find((p) => p.meshes.includes(mesh)) ?? null;
    }

    // ---------- a dance's stage and prop motions ----------

    /** A dance's stage / prop motions (files of 动作): read, then each goes on what it moves (see placeMotions) */
    async openMotions(parts: readonly FolderPart[], owner: SetOwner | null): Promise<string> {
        const read: StageMotion[] = [];
        for (const part of parts.slice(0, 8)) {
            const f = await this.deps.api.read("motion", part.file);
            if (!f || "preset" in f) continue;
            try {
                const animation = await readMotion(this.deps.scene.scene, part.name, f.data);
                read.push({ name: part.name, animation, kind: part.kind ?? null, model: part.model ?? null, ref: f.ref ?? null });
            } catch {
                // not a motion after all
            }
        }
        return this.placeMotions(read, owner);
    }

    /**
     * Stage / prop motions: each one goes on the stage or prop on the stage whose bones it moves; one that fits
     * nothing there brings the model it goes with (an import's) or the model of 场景道具 it fits. Says what happened,
     * for the toast.
     */
    async placeMotions(motions: readonly StageMotion[], owner: SetOwner | null): Promise<string> {
        if (!motions.length) return "";
        const read = motions.map((m) => ({ ...m, bones: [...m.animation.boneTracks, ...m.animation.movableBoneTracks].map((t) => t.name) }));
        const done: string[] = [];
        const left: typeof read = [];
        const onStage = this.pieces.filter((p) => p.mmd && !p.member.hidden);
        // what an import said goes with it first, then by the bones
        const linked = new Set<number>();
        const rest: typeof read = [];
        for (const r of read) {
            const i = r.model ? onStage.findIndex((p, k) => !linked.has(k) && p.member.file === r.model) : -1;
            if (i >= 0) {
                linked.add(i);
                this.attachMotion(onStage[i]!, r, owner);
                done.push(`「${r.name}」给了「${onStage[i]!.name}」`);
            } else rest.push(r);
        }
        const free = onStage.filter((_, k) => !linked.has(k));
        const match = matchSetMotions(
            rest.map((r) => ({ kind: r.kind, bones: r.bones })),
            free.map((p) => ({ kind: p.member.kind, bones: p.bones }))
        );
        rest.forEach((r, i) => {
            const p = free[match[i]!];
            if (p) {
                this.attachMotion(p, r, owner);
                done.push(`「${r.name}」给了「${p.name}」`);
            } else left.push(r);
        });
        if (left.length) {
            const found = await this.deps.api.findSets(left.map((r) => ({ bones: r.bones, kind: r.kind })));
            const missing: string[] = [];
            for (const [i, r] of left.entries()) {
                const file = r.model ?? found[i] ?? null;
                const p = file ? await this.add(file, { quiet: true, kind: r.kind ?? undefined, forMotion: true }) : null;
                if (p?.mmd) {
                    this.attachMotion(p, r, owner);
                    done.push(`「${p.name}」放上台了，跟着「${r.name}」动`);
                } else missing.push(r.name);
            }
            if (missing.length) done.push(`${missing.map((n) => `「${n}」`).join("")}是舞台或道具的动作，没找到配套的模型：把模型放进左边「场景道具」再打开`);
        }
        this.select(null);
        this.deps.cast.renderBar();
        return done.join("；");
    }

    /** A motion on a stage or prop, in step with the timeline (looping with the dance, or with the song) */
    attachMotion(p: SetPiece, m: Pick<StageMotion, "animation" | "name" | "ref">, owner: SetOwner | null): void {
        const { animation, name } = m;
        const mmd = p.mmd;
        if (!mmd) return;
        this.detachMotion(p);
        this.freeForMotion(p);
        const handle = mmd.model.createRuntimeAnimation(animation);
        mmd.model.setRuntimeAnimation(handle);
        const duration = animation.endFrame;
        const ra = mmd.model.runtimeAnimations.get(handle);
        if (ra && duration > 0) {
            const animate = ra.animate.bind(ra);
            ra.animate = (t: number): void => animate(this.deps.timeline()?.stageFrame(t, duration) ?? t % duration);
        }
        this.deps.scene.runtime.setManualAnimationDuration(Number.MAX_SAFE_INTEGER);
        p.motion = { name, handle, duration, owner, ref: m.ref };
        this.sync();
        this.deps.timeline()?.refresh();
    }

    detachMotion(p: SetPiece): void {
        const mmd = p.mmd;
        if (!p.motion || !mmd) {
            p.motion = null;
            return;
        }
        mmd.model.setRuntimeAnimation(null);
        mmd.model.destroyRuntimeAnimation(p.motion.handle);
        p.motion = null;
    }

    /** A dance stopped (or another came on her): the stage motions that came with it stop too */
    release(owner: SetOwner): void {
        let any = false;
        for (const p of this.pieces) {
            if (p.motion?.owner && p.motion.owner.actor === owner.actor && p.motion.owner.motion === owner.motion) {
                this.detachMotion(p);
                any = true;
            }
        }
        if (any) this.deps.cast.renderBar();
    }

    /** The lengths of the motions stages and props play (the timeline goes by them too) */
    lengths(): number[] {
        return this.pieces.filter((p) => p.motion && p.root).map((p) => p.motion!.duration);
    }

    /** A prop under the mouse (CSS pixels in the view) and how far it is; scenes are picked from their chip only */
    pickAt(x: number, y: number): { piece: SetPiece; distance: number } | null {
        const props = new Set(this.pieces.filter((p) => p.member.kind === "prop" && p.root && !p.member.hidden).flatMap((p) => p.meshes));
        if (!props.size) return null;
        const ws = this.deps.scene;
        const hit = ws.scene.pick(x, y, (m) => props.has(m), false, ws.view);
        const piece = hit?.hit ? this.pieceOf(hit.pickedMesh) : null;
        return piece ? { piece, distance: hit!.distance } : null;
    }

    // ---------- a picture for 场景道具 ----------

    /** The first time one goes on the stage and 场景道具 has no picture of it: one is taken, framed on it */
    private async pictureLater(p: SetPiece): Promise<void> {
        const file = p.member.file;
        let has: string | null = null;
        try {
            has = (await this.deps.api.thumbs("set", [file]))[0] ?? null;
        } catch {
            return;
        }
        if (has) return;
        await new Promise((r) => window.setTimeout(r, 900));
        if (!this.pieces.includes(p) || !p.root || p.member.hidden) return;
        const png = await this.picture(p);
        if (png && (await this.deps.api.thumb("set", file, png))) this.deps.pictured();
    }

    /** A small picture with the camera framed on it for a moment (the handles hidden) */
    async picture(p: SetPiece): Promise<Uint8Array | null> {
        const ws = this.deps.scene;
        const cam = ws.camera;
        if (ws.scene.activeCamera !== cam) return null;
        const before = { target: cam.target.clone(), alpha: cam.alpha, beta: cam.beta, radius: cam.radius };
        const attached = this.sel;
        this.gizmos.attachToNode(null);
        // only it in the picture: the people and the other stages and props step out for a moment
        const others = [
            ...this.deps.cast.actors.map((a) => a.rig?.loaded.mesh ?? null),
            ...this.pieces.filter((q) => q !== p).map((q) => q.root)
        ].filter((n): n is NonNullable<typeof n> => !!n && n.isEnabled(false));
        for (const n of others) n.setEnabled(false);
        // as it was made (not as it is held or turned), so the picture is the same wherever it is on the stage
        const root = p.root!;
        const was = { pos: root.position.clone(), rot: root.rotationQuaternion?.clone() ?? null, scale: root.scaling.clone() };
        let back = false;
        // everything back as soon as the picture is drawn (making the PNG takes a while: nothing should see the stage
        // set up for the picture meanwhile, a prop out of her hand or the people away)
        const putBack = (): void => {
            if (back) return;
            back = true;
            this.picturing = null;
            root.position.copyFrom(was.pos);
            root.rotationQuaternion = was.rot;
            root.scaling.copyFrom(was.scale);
            root.computeWorldMatrix(true);
            for (const n of others) n.setEnabled(true);
            cam.target.copyFrom(before.target);
            cam.alpha = before.alpha;
            cam.beta = before.beta;
            cam.radius = before.radius;
            if (attached?.root) this.applyMode();
        };
        this.picturing = p;
        root.position.setAll(0);
        root.rotationQuaternion = Quaternion.Identity();
        root.scaling.setAll(1);
        try {
            const b = this.bounds(p);
            const center = Vector3.Center(b.min, b.max);
            const size = Math.max(1, b.max.subtract(b.min).length());
            cam.target.copyFrom(center);
            cam.alpha = -Math.PI / 2 + 0.5;
            cam.beta = Math.PI / 2.6;
            cam.radius = (size * 0.6) / Math.tan(cam.fov / 2);
            const blob = await ws.screenshot(1, 320, putBack);
            return new Uint8Array(await blob.arrayBuffer());
        } catch {
            return null;
        } finally {
            putBack();
        }
    }
}

const round = (v: number): number => Math.round(v * 1000) / 1000;
