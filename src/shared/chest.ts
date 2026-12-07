// How her chest moves. A model's own chest physics is used when it behaves; otherwise the chest gets a simulated
// spring that lags behind her body and settles back to the shape the model was made with.
//
// Why a spring instead of the model's rigid bodies: some rigs (the official Snowbreak models, for one) have no
// springs on any chest joint, very tight limits (about ±5°) and helper bodies whose joints pull against each other.
// In the physics engine that becomes a loose weight rattling between hard stops: it snaps instead of bouncing, and
// after a jolt it stays tilted wherever it ended up. A spring always comes back to the same shape.
//
// Pure functions and numbers only (no Electron / Babylon), so the Node test runner can load this file directly.

/** What the user picked for one model (right-click → 胸部晃动) */
export type ChestMode = "auto" | "spring" | "model" | "off";
export type ChestStrength = "low" | "mid" | "high";

export const CHEST_MODES: { id: ChestMode; label: string }[] = [
    { id: "auto", label: "自动（推荐）" },
    { id: "spring", label: "自然晃动" },
    { id: "model", label: "模型自带物理" },
    { id: "off", label: "不晃" }
];
export const CHEST_STRENGTHS: { id: ChestStrength; label: string; gain: number }[] = [
    { id: "low", label: "幅度：小", gain: 0.55 },
    { id: "mid", label: "幅度：中", gain: 1 },
    { id: "high", label: "幅度：大", gain: 1.6 }
];

export const isChestMode = (v: unknown): v is ChestMode => CHEST_MODES.some((m) => m.id === v);
export const isChestStrength = (v: unknown): v is ChestStrength => CHEST_STRENGTHS.some((s) => s.id === v);
export const chestGain = (s: ChestStrength | undefined): number => CHEST_STRENGTHS.find((x) => x.id === s)?.gain ?? 1;

// ---------- the model's chest rig ----------

/** The parts of a PMX this needs (babylon-mmd's metadata has this shape) */
export interface RigBone {
    name: string;
    parentBoneIndex: number;
}
export interface RigBody {
    name: string;
    boneIndex: number;
    /** 0 = follows its bone, 1 / 2 = simulated */
    physicsMode: number;
}
export interface RigJoint {
    rigidbodyIndexA: number;
    rigidbodyIndexB: number;
    rotationMin: readonly number[];
    rotationMax: readonly number[];
    springPosition: readonly number[];
    springRotation: readonly number[];
}

/** 左胸 / 右胸 / 左乳 / 右胸上2 ..., but not helper bones such as 左胸変形 or the tip 左胸先 */
const CHEST_BONE = /^(左|右)(胸|乳)/;
const NOT_CHEST = /変形|变形|先|調整|调整|IK/;
export const isChestBoneName = (name: string): boolean => CHEST_BONE.test(name) && !NOT_CHEST.test(name);

/** Bones that get the simulated spring when a model has no chest physics at all */
const PLAIN_CHEST_PAIRS = [
    ["左胸", "右胸"],
    ["左乳", "右乳"]
];

export interface ChestRig {
    /** Simulated rigid bodies on chest bones */
    bodies: number[];
    /**
     * Helper bodies with no bone of their own, joined to the chest (the 左胸_後 / _回転 / _前 kind). When the chest
     * stops being simulated they are switched off too; `anchored` ones are joined only to bodies that follow bones,
     * so they can stop moving altogether.
     */
    helpers: number[];
    anchored: number[];
    /** The bone at the root of each side's chest (the one the spring turns) */
    left: string | null;
    right: string | null;
    /** Any spring on the joints that hold the chest to the body */
    hasSprings: boolean;
    /** Widest turn those joints allow on any axis, in radians (0 when the model has no chest physics) */
    maxTurn: number;
}

/** Find the chest's rigid bodies and joints, and the bones a spring would turn */
export function analyzeChestRig(bones: readonly RigBone[], bodies: readonly RigBody[], joints: readonly RigJoint[]): ChestRig {
    const chest = new Set<number>();
    bodies.forEach((b, i) => {
        const bone = bones[b.boneIndex];
        if (b.physicsMode !== 0 && bone && isChestBoneName(bone.name)) chest.add(i);
    });
    const dynamic = (i: number): boolean => bodies[i] !== undefined && bodies[i]!.physicsMode !== 0;
    const unmapped = (i: number): boolean => bodies[i] !== undefined && bones[bodies[i]!.boneIndex] === undefined;

    // helpers: simulated bodies without a bone, reachable from the chest through other helpers
    const helpers = new Set<number>();
    let grew = true;
    while (grew) {
        grew = false;
        for (const j of joints) {
            for (const [a, b] of [
                [j.rigidbodyIndexA, j.rigidbodyIndexB],
                [j.rigidbodyIndexB, j.rigidbodyIndexA]
            ] as const) {
                if ((chest.has(a) || helpers.has(a)) && dynamic(b) && unmapped(b) && !helpers.has(b)) {
                    helpers.add(b);
                    grew = true;
                }
            }
        }
    }
    // a helper is anchored when everything it is joined to is the chest, another helper, or follows a bone
    const anchored = [...helpers].filter((h) =>
        joints.every((j) => {
            if (j.rigidbodyIndexA !== h && j.rigidbodyIndexB !== h) return true;
            const other = j.rigidbodyIndexA === h ? j.rigidbodyIndexB : j.rigidbodyIndexA;
            return chest.has(other) || helpers.has(other) || !dynamic(other);
        })
    );

    // the joints holding the chest to the body: chest body ↔ a body that follows a bone
    let hasSprings = false;
    let maxTurn = 0;
    for (const j of joints) {
        const a = j.rigidbodyIndexA;
        const b = j.rigidbodyIndexB;
        const other = chest.has(a) ? b : chest.has(b) ? a : -1;
        if (other < 0 || dynamic(other)) continue;
        if ([...j.springPosition, ...j.springRotation].some((v) => Math.abs(v) > 1e-6)) hasSprings = true;
        for (let k = 0; k < 3; k++) {
            const lo = j.rotationMin[k] ?? 0;
            const hi = j.rotationMax[k] ?? 0;
            // lower > upper means the axis is free
            maxTurn = Math.max(maxTurn, lo > hi ? Math.PI : hi - lo);
        }
    }

    // the root of each side: a chest-body bone whose parent is not itself a chest bone
    const chestBones = [...new Set([...chest].map((i) => bodies[i]!.boneIndex))];
    const isRoot = (bi: number): boolean => !chestBones.includes(bones[bi]!.parentBoneIndex);
    const side = (prefix: string): string | null => {
        const found = chestBones.filter((bi) => bones[bi]!.name.startsWith(prefix) && isRoot(bi));
        return found.length > 0 ? bones[found[0]!]!.name : null;
    };
    let left = side("左");
    let right = side("右");
    if (chest.size === 0) {
        const names = new Set(bones.map((b) => b.name));
        const pair = PLAIN_CHEST_PAIRS.find((p) => p.every((n) => names.has(n)));
        left = pair?.[0] ?? null;
        right = pair?.[1] ?? null;
    }
    return { bodies: [...chest], helpers: [...helpers], anchored, left, right, hasSprings, maxTurn };
}

/**
 * The chest's own joints: every joint touching a chest body or one of its helpers (holding it to the body, to the
 * helpers, or left to right). When the model's own physics moves the chest these are built the way MMD builds them
 * (see renderer/chest.ts useMmdChestJoints); every other joint is left as the engine builds it.
 */
export function chestJoints(
    rig: Pick<ChestRig, "bodies" | "helpers">,
    joints: readonly Pick<RigJoint, "rigidbodyIndexA" | "rigidbodyIndexB">[]
): number[] {
    const mine = new Set([...rig.bodies, ...rig.helpers]);
    const out: number[] = [];
    joints.forEach((j, i) => {
        if (mine.has(j.rigidbodyIndexA) || mine.has(j.rigidbodyIndexB)) out.push(i);
    });
    return out;
}

/** A chest rig that only allows about ±10° and has no springs rattles instead of bouncing */
export const TIGHT_CHEST_TURN = (20 * Math.PI) / 180;

export interface ChestChoice {
    /** What actually moves the chest */
    mode: "spring" | "model" | "off";
    /** One line for the tuning panel */
    why: string;
}

/** What moves the chest, from the user's pick and what the model has */
export function resolveChestMode(requested: ChestMode, rig: ChestRig, physics: boolean): ChestChoice {
    const found = rig.left !== null && rig.right !== null;
    const own = rig.bodies.length > 0;
    if (!found) return { mode: "off", why: "没找到胸部骨骼" };
    if (requested === "off") return { mode: "off", why: "不晃" };
    if (requested === "spring") return { mode: "spring", why: "自然晃动" };
    if (requested === "model") {
        if (own && physics) return { mode: "model", why: "模型自带物理" };
        return { mode: "spring", why: own ? "物理关着，用自然晃动" : "模型没有胸部物理，用自然晃动" };
    }
    if (!own) return { mode: "spring", why: "自动：模型没有胸部物理，用自然晃动" };
    if (!physics) return { mode: "spring", why: "自动：物理关着，用自然晃动" };
    if (!rig.hasSprings && rig.maxTurn < TIGHT_CHEST_TURN) return { mode: "spring", why: "自动：模型自带的胸部物理太紧、会乱抖，用自然晃动" };
    return { mode: "model", why: "自动：模型自带物理" };
}

// ---------- the spring ----------

export interface ChestTurn {
    /** Turn around the left-right axis: positive lifts the chest */
    lift: number;
    /** Turn around the up axis: positive swings it toward her right (screen left when she faces you) */
    sway: number;
}

const TAU = Math.PI * 2;
/** Up and down: about 3 bounces a second, gone in about a second */
const LIFT_HZ = 3.0;
const LIFT_DAMPING = 0.2;
/** Side to side: a little slower and calmer */
const SWAY_HZ = 2.6;
const SWAY_DAMPING = 0.25;
/** Radians of turn per scene unit/s² of acceleration, at strength 1 (free fall lifts it about 7°) */
const LIFT_GAIN = 0.45;
const SWAY_GAIN = 0.2;
/** Never turns further than this (soft limit), times the strength */
const LIMIT = 0.3;
/** Integration step: small and fixed, so the frame rate does not change how she moves */
const STEP = 1 / 240;
/** Accelerations from frame-to-frame positions are noisy: smooth over this long and cap them */
const ACCEL_SMOOTHING = 0.025;
const MAX_ACCEL = 4000;

/**
 * One side of the chest: a damped spring driven by how the chest's base accelerates, in her body's own axes
 * (x = her left, y = up, z = her back; she faces -z). Feed it every frame; it returns the turn to add to the bone.
 */
export class ChestSpring {
    private lift = 0;
    private liftV = 0;
    private sway = 0;
    private swayV = 0;
    private ax = 0;
    private ay = 0;
    private carry = 0;
    private gain: number;

    constructor(strength = 1) {
        this.gain = strength;
    }

    setStrength(strength: number): void {
        this.gain = strength;
    }

    /** Back to rest (after a jump in time or position) */
    reset(): void {
        this.lift = this.liftV = this.sway = this.swayV = this.ax = this.ay = this.carry = 0;
    }

    /** Advance by dt seconds with the base's acceleration (scene units/s², body axes) */
    step(dt: number, accel: readonly [number, number, number]): ChestTurn {
        if (!(dt > 0)) return this.turn();
        const cap = (v: number): number => Math.max(-MAX_ACCEL, Math.min(MAX_ACCEL, Number.isFinite(v) ? v : 0));
        const k = 1 - Math.exp(-dt / ACCEL_SMOOTHING);
        this.ax += (cap(accel[0]) - this.ax) * k;
        this.ay += (cap(accel[1]) - this.ay) * k;

        const wl = TAU * LIFT_HZ;
        const ws = TAU * SWAY_HZ;
        const limit = LIMIT * Math.max(0.5, this.gain);
        this.carry += Math.min(dt, 0.1);
        while (this.carry >= STEP) {
            this.carry -= STEP;
            // the base speeds up → the chest lags behind: going up pushes it down, going right swings it left
            const liftA = -wl * wl * this.lift - 2 * LIFT_DAMPING * wl * this.liftV - LIFT_GAIN * this.gain * this.ay;
            const swayA = -ws * ws * this.sway - 2 * SWAY_DAMPING * ws * this.swayV + SWAY_GAIN * this.gain * this.ax;
            this.liftV += liftA * STEP;
            this.swayV += swayA * STEP;
            this.lift += this.liftV * STEP;
            this.sway += this.swayV * STEP;
            // past twice the limit nothing shows anyway; keep the state from running away
            if (Math.abs(this.lift) > 2 * limit) {
                this.lift = Math.sign(this.lift) * 2 * limit;
                this.liftV = 0;
            }
            if (Math.abs(this.sway) > 2 * limit) {
                this.sway = Math.sign(this.sway) * 2 * limit;
                this.swayV = 0;
            }
        }
        return this.turn();
    }

    private turn(): ChestTurn {
        const limit = LIMIT * Math.max(0.5, this.gain);
        // soft limit: follows the spring for small turns and eases into the limit for big ones
        return { lift: limit * Math.tanh(this.lift / limit), sway: limit * Math.tanh(this.sway / limit) };
    }
}
