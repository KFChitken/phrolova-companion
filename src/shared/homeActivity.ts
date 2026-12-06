// What she is doing at home, as a small state machine:
//   idle → walk (along a path from the nav mesh) → turn (to face the right way) → enter (sit / lie down)
//   → hold (sitting, playing, lying, looking out) → exit (stand up) → idle
// It only moves a point and a yaw over time; the home window turns that into motions and poses.
// Pure (no Babylon), so the tests can drive it.
// .ts extensions: the Node test runner loads these files directly
import { postureOf, type Posture, type ResolvedPoint, type Vec3, wrap180, yawToward } from "./home.ts";

export type Phase = "idle" | "walk" | "turn" | "enter" | "hold" | "exit";

/** Where she is heading: a piece of furniture, or a spot on the floor (the door, somewhere you clicked) */
export type Goal =
    | { type: "point"; point: ResolvedPoint; approach: Vec3 }
    | { type: "spot"; pos: Vec3; yaw: number | null; tag: string | null };

export type ActivityEvent =
    | { type: "phase"; phase: Phase }
    | { type: "arrived"; goal: Goal }
    | { type: "unreachable"; goal: Goal };

export interface ActivityOptions {
    pos: Vec3;
    yaw: number;
    /** A walkable path from one spot to another, ending at `to` (or close to it); null = cannot get there */
    planPath: (from: Vec3, to: Vec3) => Vec3[] | null;
    /** Units per second (about 1 m/s) */
    walkSpeed?: number;
    /** Degrees per second */
    turnSpeed?: number;
    /** Seconds to sit / lie down (enter) or get up (exit) at a kind of point; 0 = no transition */
    duration?: (point: ResolvedPoint, which: "enter" | "exit") => number;
}

const ease = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const flatDist = (a: Vec3, b: Vec3): number => Math.hypot(b[0] - a[0], b[2] - a[2]);

/** Default transition times when she has no motion files for them */
export function defaultDuration(point: ResolvedPoint, which: "enter" | "exit"): number {
    switch (point.kind) {
        case "sit":
        case "piano":
            return which === "enter" ? 1.2 : 1.0;
        case "lie":
            return which === "enter" ? 1.8 : 1.5;
        default:
            return 0;
    }
}

export class Activity {
    pos: Vec3;
    yaw: number;
    phase: Phase = "idle";
    /** The point she is settling into, sitting / lying at, or getting up from */
    point: ResolvedPoint | null = null;
    /** Where she is going (null when she has arrived or stopped) */
    goal: Goal | null = null;
    /** 0..1 through enter / exit */
    progress = 0;
    /** Seconds in the current phase */
    phaseTime = 0;
    /** Current walking speed (units/s), for the walk motion's pace */
    speed = 0;

    private path: Vec3[] = [];
    private queued: Goal | null = null;
    private approach: Vec3 | null = null;
    private turnTo: number | null = null;
    private events: ActivityEvent[] = [];
    private readonly opts: Required<ActivityOptions>;

    constructor(opts: ActivityOptions) {
        this.opts = { walkSpeed: 13, turnSpeed: 240, duration: defaultDuration, ...opts };
        this.pos = [...opts.pos];
        this.yaw = opts.yaw;
    }

    /** sit / lie while she is at a point (also while she sits down and gets up), otherwise stand */
    get posture(): Posture {
        return this.point && (this.phase === "enter" || this.phase === "hold" || this.phase === "exit") ? postureOf(this.point.kind) : "stand";
    }

    /** The point she is at or settling into (null while she walks or stands about) */
    get at(): ResolvedPoint | null {
        return this.phase === "enter" || this.phase === "hold" ? this.point : null;
    }

    /** Where she is on her feet: where she stands, or the spot she gets up to while she is at a point */
    get standSpot(): Vec3 {
        const atPoint = this.phase === "enter" || this.phase === "hold" || this.phase === "exit";
        return atPoint && this.point && this.approach ? this.approach : this.pos;
    }

    /** Put her somewhere at once (arriving at the door) */
    teleport(pos: Vec3, yaw: number): void {
        this.pos = [...pos];
        this.yaw = yaw;
        this.point = null;
        this.goal = null;
        this.queued = null;
        this.path = [];
        this.setPhase("idle");
    }

    /** Put her straight into a point, already settled (trying a point out in the layout mode) */
    placeAt(point: ResolvedPoint, approach: Vec3): void {
        this.queued = null;
        this.path = [];
        this.goal = null;
        this.point = point;
        this.approach = [...approach];
        this.yaw = point.yaw;
        this.pos = this.opts.duration(point, "enter") > 0 ? [...point.pos] : [...approach];
        this.progress = 1;
        this.setPhase("hold");
    }

    /** Go somewhere. At a point she gets up first; walking, she changes course. */
    goTo(goal: Goal): void {
        if (goal.type === "point" && this.point?.id === goal.point.id && (this.phase === "hold" || this.phase === "enter")) return;
        switch (this.phase) {
            case "hold":
                this.queued = goal;
                this.startExit(0);
                return;
            case "enter":
                // turn back the way she came
                this.queued = goal;
                this.startExit(1 - this.progress);
                return;
            case "exit":
                this.queued = goal;
                return;
            default:
                this.startWalk(goal);
        }
    }

    /** Turn on the spot to face a direction (only while she stands about) */
    face(yaw: number): void {
        if (this.phase !== "idle") return;
        this.turnTo = yaw;
        this.setPhase("turn");
    }

    /** Get up from where she is (or stop walking) and stand */
    leave(): void {
        this.queued = null;
        if (this.phase === "hold") this.startExit(0);
        else if (this.phase === "enter") this.startExit(1 - this.progress);
        else if (this.phase === "walk" || this.phase === "turn") {
            this.goal = null;
            this.path = [];
            this.setPhase("idle");
        }
    }

    update(dt: number): ActivityEvent[] {
        this.phaseTime += dt;
        switch (this.phase) {
            case "walk":
                this.stepWalk(dt);
                break;
            case "turn":
                this.stepTurn(dt);
                break;
            case "enter":
            case "exit":
                this.stepTransition(dt);
                break;
            default:
                this.speed = 0;
        }
        const out = this.events;
        this.events = [];
        return out;
    }

    private setPhase(phase: Phase): void {
        if (phase !== "walk") this.speed = 0;
        this.phaseTime = 0;
        if (this.phase === phase) return;
        this.phase = phase;
        this.events.push({ type: "phase", phase });
    }

    private startWalk(goal: Goal): void {
        const target = goal.type === "point" ? goal.approach : goal.pos;
        const path = this.opts.planPath(this.pos, target);
        if (!path) {
            this.goal = null;
            this.events.push({ type: "unreachable", goal });
            this.setPhase("idle");
            return;
        }
        this.goal = goal;
        this.point = goal.type === "point" ? goal.point : null;
        this.approach = goal.type === "point" ? goal.approach : null;
        this.path = path.filter((p, i) => i > 0 || flatDist(this.pos, p) > 0.3);
        this.setPhase("walk");
        if (!this.path.length) this.arriveAtSpot();
    }

    private stepWalk(dt: number): void {
        let budget = this.opts.walkSpeed * dt;
        let guard = 0;
        while (this.path.length && guard++ < 16) {
            const next = this.path[0]!;
            const dist = flatDist(this.pos, next);
            if (dist < 0.05) {
                this.pos = [next[0], next[1], next[2]];
                this.path.shift();
                continue;
            }
            // turn toward the way she walks; a sharp corner slows her down so she turns nearly on the spot
            const want = yawToward(next[0] - this.pos[0], next[2] - this.pos[2]);
            const diff = wrap180(want - this.yaw);
            const maxTurn = this.opts.turnSpeed * dt;
            this.yaw = wrap180(this.yaw + Math.max(-maxTurn, Math.min(maxTurn, diff)));
            const pace = Math.max(0.15, Math.cos(Math.min(Math.abs(diff), 90) * (Math.PI / 180)));
            const step = Math.min(dist, budget * pace);
            const t = step / dist;
            this.pos = lerp3(this.pos, next, t);
            this.speed = (step / Math.max(dt, 1e-6)) * 0.3 + this.speed * 0.7;
            budget -= step / pace;
            if (step < dist) return;
            this.path.shift();
        }
        if (!this.path.length) this.arriveAtSpot();
    }

    private arriveAtSpot(): void {
        const goal = this.goal;
        if (!goal) return this.setPhase("idle");
        if (goal.type === "point") {
            this.turnTo = goal.point.yaw;
            this.setPhase("turn");
            return;
        }
        if (goal.yaw !== null) {
            this.turnTo = goal.yaw;
            this.setPhase("turn");
            return;
        }
        this.goal = null;
        this.setPhase("idle");
        this.events.push({ type: "arrived", goal });
    }

    private stepTurn(dt: number): void {
        const goal = this.goal;
        const want = this.turnTo ?? this.yaw;
        const diff = wrap180(want - this.yaw);
        const maxTurn = this.opts.turnSpeed * dt;
        if (Math.abs(diff) > maxTurn) {
            this.yaw = wrap180(this.yaw + Math.sign(diff) * maxTurn);
            return;
        }
        this.yaw = wrap180(want);
        this.turnTo = null;
        if (!goal) return this.setPhase("idle");
        if (goal.type === "spot") {
            this.goal = null;
            this.setPhase("idle");
            this.events.push({ type: "arrived", goal });
            return;
        }
        this.progress = 0;
        if (this.opts.duration(goal.point, "enter") > 0) this.setPhase("enter");
        else this.settle();
    }

    private settle(): void {
        const goal = this.goal;
        if (goal?.type === "point" && this.opts.duration(goal.point, "enter") > 0) this.pos = [...goal.point.pos];
        this.progress = 1;
        this.setPhase("hold");
        if (goal) this.events.push({ type: "arrived", goal });
        this.goal = null;
    }

    private startExit(from: number): void {
        const point = this.point;
        if (!point || this.opts.duration(point, "exit") <= 0) {
            this.finishExit();
            return;
        }
        this.progress = from;
        this.setPhase("exit");
    }

    private finishExit(): void {
        if (this.approach) this.pos = [...this.approach];
        this.point = null;
        this.progress = 0;
        this.setPhase("idle");
        const next = this.queued;
        this.queued = null;
        if (next) this.startWalk(next);
    }

    private stepTransition(dt: number): void {
        const point = this.point;
        const approach = this.approach;
        if (!point || !approach) return this.setPhase("idle");
        const which = this.phase === "enter" ? "enter" : "exit";
        const duration = Math.max(0.05, this.opts.duration(point, which));
        this.progress = Math.min(1, this.progress + dt / duration);
        const k = ease(this.progress);
        this.pos = which === "enter" ? lerp3(approach, point.pos, k) : lerp3(point.pos, approach, k);
        if (this.progress < 1) return;
        if (which === "enter") this.settle();
        else this.finishExit();
    }
}
