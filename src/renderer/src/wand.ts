// Her lycoris wand in her own picture (the rules and sizes: shared/wand.ts). Read from her prop kit on the Mac (the
// main process says where it is and lets this page read those three files), drawn under her seat while she sits on
// it, growing out of a stir of petals when she calls it up and falling apart into petals when she sends it away.
// Nothing of the kit is kept anywhere: it is read again whenever her page starts.
//
// In her own space as she sits (renderer/ledge.ts): she faces -Z, +X is her left (the right of the screen), its
// shaft's top is the line she sits on and its axis runs along X under her hip joints.
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";

import { parsePsk, type PskMesh } from "../../shared/psk";
import { alongWand, type FlowerSide, FLOWERS_FROM_CM, GROW_SEC, KIT_FILES, ROD_BACK, SCATTER_SEC, SEAT_AT_CM, shaftRadius, UNITS_PER_CM, WAND_LENGTH_CM } from "../../shared/wand";
import { toLocalUrl } from "./stage";

/** How many petals are in a stir (calling it up, sending it away) */
const PETALS = 34;
/** A petal as big as in the kit times this (the wand is four times its size; petals flying about smaller) */
const PETAL_SCALE = 1.4;
/** Calling it up: petals come together where it grows over this long before it starts (s) */
const GATHER_SEC = 0.75;
/** Sent away: petals drift and fall for this long (s) */
const DRIFT_SEC = 1.5;

export interface Wand {
    /** Read from the kit (false: not there, not read yet, or it could not be) */
    readonly loaded: boolean;
    /** How much of it is there now (0 gone .. 1 all there) */
    readonly amount: number;
    /** Read it from the kit's folder (on the owner's Mac); true when it can be drawn */
    load(kitDir: string): Promise<boolean>;
    /** Its shaft's top at `line` (scene units over her feet, in her own space), its flowers to `side` of her */
    place(line: number, side: FlowerSide): void;
    /** Petals gather where it will grow (calling it up), for GATHER_SEC */
    gather(): void;
    /** Grows out (true) or falls apart into petals (false) */
    show(on: boolean): void;
    /** Gone at once, no petals (hidden, another model) */
    reset(): void;
    readonly debug: {
        state: () => { loaded: boolean; amount: number; target: number; line: number; side: FlowerSide; petals: number; ends: number[] | null };
    };
}

/** The kit's axes (Unreal's: X along it, Y right, Z up, cm) as her scene's (X along her, Y up, Z away from you) */
function toScene(m: PskMesh, alongFrom: number, keep?: (x: number) => boolean): { positions: Float32Array; normals: Float32Array | null; indices: Uint32Array; uvs: Float32Array } {
    const n = m.positions.length / 3;
    const positions = new Float32Array(n * 3);
    const normals = m.normals ? new Float32Array(n * 3) : null;
    for (let i = 0; i < n; i++) {
        const x = m.positions[i * 3]!;
        const y = m.positions[i * 3 + 1]!;
        const z = m.positions[i * 3 + 2]!;
        // (a proper turn, so the mesh is not mirrored: X stays, Z up becomes Y, Y right becomes -Z)
        positions[i * 3] = x - alongFrom;
        positions[i * 3 + 1] = z;
        positions[i * 3 + 2] = -y;
        if (normals && m.normals) {
            normals[i * 3] = m.normals[i * 3]!;
            normals[i * 3 + 1] = m.normals[i * 3 + 2]!;
            normals[i * 3 + 2] = -m.normals[i * 3 + 1]!;
        }
    }
    let indices = m.indices;
    if (keep) {
        const kept: number[] = [];
        for (let f = 0; f < m.indices.length; f += 3) if (keep(m.positions[m.indices[f]! * 3]!)) kept.push(m.indices[f]!, m.indices[f + 1]!, m.indices[f + 2]!);
        indices = Uint32Array.from(kept);
    }
    return { positions, normals, indices, uvs: m.uvs };
}

function meshOf(name: string, scene: Scene, d: ReturnType<typeof toScene>): Mesh {
    const mesh = new Mesh(name, scene);
    const data = new VertexData();
    data.positions = d.positions;
    data.indices = d.indices;
    data.uvs = d.uvs;
    let normals = d.normals;
    if (!normals) {
        normals = new Float32Array(d.positions.length);
        VertexData.ComputeNormals(d.positions, d.indices, normals);
    }
    data.normals = normals;
    data.applyToMesh(mesh);
    mesh.isPickable = false;
    return mesh;
}

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
const smooth = (t: number): number => {
    const k = clamp(t, 0, 1);
    return k * k * (3 - 2 * k);
};
/** Out past 1 a little and back (growing out) */
const backOut = (t: number): number => {
    const k = clamp(t, 0, 1) - 1;
    return 1 + 2.2 * k * k * k + 1.2 * k * k;
};

interface Petal {
    /** Where it is and how fast it goes (scene units, in the wand's space before its scale) */
    p: Vector3;
    v: Vector3;
    spin: Vector3;
    turn: Quaternion;
    /** Its age and how long it lives (s); how big (share of PETAL_SCALE) */
    age: number;
    life: number;
    size: number;
    /** Calling it up: where on the wand it goes into (along it, her scale units before `s`) */
    to: Vector3 | null;
}

/** `parent`: what her model hangs from (it moves with her window); `s`: her scale (her head bone's height / 18) */
export function attachWand(scene: Scene, parent: TransformNode | null, s: number): Wand {
    const root = new TransformNode("wand", scene);
    root.parent = parent;
    root.setEnabled(false);
    let shaft: Mesh | null = null;
    let flowers: Mesh | null = null;
    let petalMesh: Mesh | null = null;
    let material: StandardMaterial | null = null;
    let loaded = false;
    let loading: Promise<boolean> | null = null;
    let line = 0;
    let side: FlowerSide = 1;
    /** How much of it is there, and where that is going */
    let amount = 0;
    let target = 0;
    const petals: Petal[] = [];
    let petalBuffer = new Float32Array(16);

    const k = UNITS_PER_CM * s;

    async function readKit(kitDir: string): Promise<boolean> {
        const base = kitDir.replace(/[\\/]+$/, "");
        const url = (rel: string): string => toLocalUrl(`${base}/${rel}`);
        try {
            const [wandBytes, petalBytes] = await Promise.all(
                [KIT_FILES.wand, KIT_FILES.petal].map(async (rel) => {
                    const r = await fetch(url(rel));
                    if (!r.ok) throw new Error(`${rel}: ${r.status}`);
                    return new Uint8Array(await r.arrayBuffer());
                })
            );
            const wand = parsePsk(wandBytes!);
            const petal = parsePsk(petalBytes!);
            const mat = new StandardMaterial("wand", scene);
            const tex = new Texture(url(KIT_FILES.texture), scene, false, false);
            mat.diffuseTexture = tex;
            // the same light as her, a little more of its own colour in the shade (it reads as lacquer and petals,
            // not as a dark rod), a soft sheen
            mat.emissiveColor = new Color3(0.32, 0.3, 0.3);
            mat.specularColor = new Color3(0.18, 0.16, 0.16);
            mat.specularPower = 28;
            mat.backFaceCulling = false;
            mat.twoSidedLighting = true;
            material = mat;
            // the shaft with its tip, and the flowers (they come out last as it grows, and go first)
            shaft = meshOf("wand-shaft", scene, toScene(wand, SEAT_AT_CM, (x) => x < FLOWERS_FROM_CM));
            flowers = meshOf("wand-flowers", scene, toScene(wand, SEAT_AT_CM, (x) => x >= FLOWERS_FROM_CM));
            for (const m of [shaft, flowers]) {
                m.material = mat;
                m.parent = root;
            }
            // petals: one mesh drawn many times, each where its own matrix puts it
            const pm = toScene(petal, 0);
            const centre = [0, 1, 2].map((a) => {
                let sum = 0;
                for (let i = a; i < pm.positions.length; i += 3) sum += pm.positions[i]!;
                return sum / (pm.positions.length / 3);
            });
            for (let i = 0; i < pm.positions.length; i++) pm.positions[i]! -= centre[i % 3]!;
            petalMesh = meshOf("wand-petals", scene, pm);
            petalMesh.material = mat;
            petalMesh.parent = root;
            petalMesh.thinInstanceSetBuffer("matrix", petalBuffer, 16, false);
            petalMesh.thinInstanceCount = 0;
            loaded = true;
            console.info(`[法杖] 读好了（${wand.positions.length / 3} 个点，${wand.indices.length / 3} 个面）`);
            return true;
        } catch (err) {
            console.warn("[法杖] 读不了套件里的法杖", err);
            return false;
        }
    }

    /** Where it is: its shaft's axis under her hip joints, its top on the line */
    function placeRoot(): void {
        root.position.set(0, line - shaftRadius() * s, ROD_BACK * s);
        // (flipped to the other side: mirrored along her X; drawn from both sides, so the mirror does no harm)
        root.scaling.set(k * side, k, k);
    }

    // ---- petals ----
    const rand = (a: number, b: number): number => a + (b - a) * Math.random();
    /** A point along the wand (kit cm from where she sits, in the wand's space) */
    const onWand = (cm: number): Vector3 => new Vector3(cm, rand(-0.2, 0.2), rand(-0.2, 0.2));
    function addPetal(pe: Petal): void {
        if (petals.length < PETALS * 2) petals.push(pe);
    }
    function gather(): void {
        if (!loaded) return;
        // from around her, swirling in to where it will be
        for (let i = 0; i < PETALS; i++) {
            const cm = rand(-SEAT_AT_CM, WAND_LENGTH_CM - SEAT_AT_CM);
            const a = rand(0, Math.PI * 2);
            const r = rand(6, 14);
            const p = new Vector3(cm * 0.5 + Math.cos(a) * r, Math.sin(a) * r * 0.7 + rand(-2, 6), rand(-8, 4));
            addPetal({ p, v: new Vector3(-Math.sin(a) * 9, Math.cos(a) * 6, 0), spin: new Vector3(rand(-6, 6), rand(-6, 6), rand(-6, 6)), turn: Quaternion.RotationYawPitchRoll(rand(0, 6.3), rand(0, 6.3), rand(0, 6.3)), age: rand(-0.25, 0), life: GATHER_SEC + rand(0.1, 0.4), size: rand(0.7, 1.1), to: onWand(cm) });
        }
    }
    function scatter(): void {
        if (!loaded) return;
        // out from all along it, then drifting down
        for (let i = 0; i < PETALS; i++) {
            const cm = rand(-SEAT_AT_CM, WAND_LENGTH_CM - SEAT_AT_CM);
            const p = onWand(cm);
            if (cm > FLOWERS_FROM_CM - SEAT_AT_CM) p.addInPlace(new Vector3(0, rand(-6, 3), rand(-6, 6)));
            const a = rand(0, Math.PI * 2);
            addPetal({ p, v: new Vector3(rand(-6, 6), Math.sin(a) * 8 + 4, Math.cos(a) * 6), spin: new Vector3(rand(-7, 7), rand(-7, 7), rand(-7, 7)), turn: Quaternion.RotationYawPitchRoll(rand(0, 6.3), rand(0, 6.3), rand(0, 6.3)), age: rand(-0.15, 0.1), life: DRIFT_SEC + rand(-0.3, 0.3), size: rand(0.7, 1.15), to: null });
        }
    }
    const tmpM = new Matrix();
    const tmpS = new Vector3();
    function stepPetals(dt: number): void {
        if (!petalMesh) return;
        let n = 0;
        for (let i = petals.length - 1; i >= 0; i--) {
            const pe = petals[i]!;
            pe.age += dt;
            if (pe.age >= pe.life) {
                petals.splice(i, 1);
                continue;
            }
            if (pe.age < 0) continue;
            const t = pe.age / pe.life;
            if (pe.to) {
                // drawn in toward its place on the wand, faster as it gets there
                const pull = smooth(t);
                Vector3.LerpToRef(pe.p.add(pe.v.scale(dt)), pe.to, pull * 0.22, pe.p);
            } else {
                // a light thing falling: it slows in the air and sinks
                pe.v.scaleInPlace(Math.exp(-1.6 * dt));
                pe.v.y -= 9 * dt;
                pe.p.addInPlace(pe.v.scale(dt));
            }
            const spin = Quaternion.RotationYawPitchRoll(pe.spin.y * dt, pe.spin.x * dt, pe.spin.z * dt);
            pe.turn = spin.multiply(pe.turn);
        }
        const count = petals.filter((pe) => pe.age >= 0).length;
        if (petalBuffer.length < count * 16) petalBuffer = new Float32Array(Math.max(count, PETALS * 2) * 16);
        for (const pe of petals) {
            if (pe.age < 0) continue;
            const t = pe.age / pe.life;
            // in and out by size (one mesh for all: no fading each on its own)
            const grow = pe.to ? smooth(t / 0.2) * (1 - smooth((t - 0.75) / 0.25)) : smooth(t / 0.15) * (1 - smooth((t - 0.6) / 0.4));
            const size = PETAL_SCALE * pe.size * grow;
            // (the wand's own scale is on the root, mirrored or not: a petal's own size is undone from it)
            tmpS.set(size * side, size, size);
            Matrix.ComposeToRef(tmpS, pe.turn, pe.p, tmpM);
            tmpM.copyToArray(petalBuffer, n * 16);
            n++;
        }
        petalMesh.thinInstanceSetBuffer("matrix", petalBuffer, 16, false);
        petalMesh.thinInstanceCount = n;
    }

    // ---- growing and going ----
    let clockAt = performance.now();
    scene.onBeforeRenderObservable.add(() => {
        const now = performance.now();
        const dt = clamp((now - clockAt) / 1000, 0, 1 / 20);
        clockAt = now;
        if (!loaded) return;
        if (amount !== target) amount = target > amount ? Math.min(target, amount + dt / GROW_SEC) : Math.max(target, amount - dt / SCATTER_SEC);
        const there = amount > 0.001;
        if (there || petals.length) {
            root.setEnabled(true);
            placeRoot();
            // growing: out from where she sits along its length, a little past and back; the flowers open last.
            // Going: it thins and fades while the petals fly from it
            const growing = target > 0;
            const len = growing ? backOut(amount) : 0.85 + 0.15 * amount;
            const thick = growing ? 0.5 + 0.5 * smooth(amount / 0.6) : smooth(amount);
            if (shaft) {
                shaft.setEnabled(there);
                shaft.scaling.set(Math.max(0.01, len), thick, thick);
            }
            if (flowers) {
                const open = growing ? smooth((amount - 0.45) / 0.55) : smooth(amount / 0.7);
                flowers.setEnabled(there && open > 0.01);
                // they grow from where they sit on the shaft
                const at = FLOWERS_FROM_CM - SEAT_AT_CM;
                flowers.scaling.set(Math.max(0.01, open), Math.max(0.01, open), Math.max(0.01, open));
                flowers.position.set(at * len - at * open, 0, 0);
            }
            if (material) material.alpha = growing ? smooth(amount / 0.35) : smooth(amount / 0.8);
            stepPetals(dt);
        } else root.setEnabled(false);
    });

    return {
        get loaded(): boolean {
            return loaded;
        },
        get amount(): number {
            return amount;
        },
        load(kitDir: string): Promise<boolean> {
            if (loaded) return Promise.resolve(true);
            loading ??= readKit(kitDir).finally(() => (loading = null));
            return loading;
        },
        place(l: number, sd: FlowerSide): void {
            line = l;
            side = sd;
            placeRoot();
        },
        gather,
        show(on: boolean): void {
            const want = on ? 1 : 0;
            if (want === target) return;
            target = want;
            if (!on && amount > 0.05) scatter();
        },
        reset(): void {
            target = amount = 0;
            petals.length = 0;
            if (petalMesh) petalMesh.thinInstanceCount = 0;
            root.setEnabled(false);
        },
        debug: {
            state: () => ({
                loaded,
                amount,
                target,
                line,
                side,
                petals: petals.length,
                ends: loaded ? [alongWand(0, side) * s, alongWand(WAND_LENGTH_CM, side) * s] : null
            })
        }
    };
}
