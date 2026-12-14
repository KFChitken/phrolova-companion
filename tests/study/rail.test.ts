// Her at her terrace's balustrade: how far she leans on it, how she holds her head, and that a turn of her head your
// way stays a turn while she leans. She used to bend 55° to get her forearms near its coping and throw her head back
// 63° to look out (her neck read as long and thin), and turned to you, her head rolled over onto its side. Looking
// out she has two ways of leaning now: just looking (easy), and that old low one, studying something far off (intent).
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { IMmdRuntimeBone } from "babylon-mmd/esm/Runtime/IMmdRuntimeBone";
import { describe, expect, test } from "vitest";

import type { PoseContext } from "../../src/renderer/src/behavior";
import type { Stage } from "../../src/renderer/src/stage";
import { type GazeForm, railActivities, type RailPlaces } from "../../src/renderer/src/study/rail";
import { createStandPoser, type StandPoser } from "../../src/renderer/src/study/stand";

type V = [number, number, number];
// her bones at rest, as measured on her model (MMD units; her elbows hang 12 cm above where the coping would take them)
const HERS: [string, V][] = [
    ["センター", [0, 10.5655, 0.1298]],
    ["上半身", [0, 12.6654, -0.0481]],
    ["上半身2", [0, 15.3101, -0.1514]],
    ["首", [0, 17.609, 0.6661]],
    ["頭", [0, 18.6068, 0.5859]],
    ...(["左", "右"] as const).flatMap((side): [string, V][] => {
        const s = side === "左" ? 1 : -1;
        return [
            [side + "目", [0.3213 * s, 19.1041, 0.1413]],
            [side + "足", [0.9577 * s, 11.8042, 0.1145]],
            [side + "肩", [0.1682 * s, 17.1134, 0.7893]],
            [side + "腕", [1.3213 * s, 17.1134, 0.7893]],
            [side + "ひじ", [3.6372 * s, 15.5617, 0.7379]],
            [side + "手首", [5.9694 * s, 13.9773, 0.7203]]
        ];
    })
];
/** The same body with upper arms as long as a person's: her elbows hang at the coping's height */
const LONG_ARMS = HERS.map(([name, at]): [string, V] => {
    const s = Math.sign(at[0]);
    if (name.endsWith("ひじ")) return [name, [4.4 * s, 13.9, 0.74]];
    if (name.endsWith("手首")) return [name, [6.75 * s, 12.3, 0.72]];
    return [name, at];
});

const stageOf = (rest: [string, V][]): Stage =>
    ({
        model: {
            runtimeBones: rest.map(([name, at]) => {
                const inverse = Matrix.Translation(-at[0], -at[1], -at[2]);
                return { name, linkedBone: { getAbsoluteInverseBindMatrix: () => inverse } } as unknown as IMmdRuntimeBone;
            })
        }
    }) as unknown as Stage;

// the terrace's balustrade as its room file has it: its coping a metre up, 32 cm deep, its middle 52 cm in front of her mark
const places = (gazing: GazeForm | null = null): RailPlaces => ({
    top: new Vector3(0, 12.5, -6.5),
    depth: 4,
    sights: [
        { name: "海", at: new Vector3(-2.5, -175, -50005) },
        { name: "灯塔", at: new Vector3(-10102, 425, -6905) }
    ],
    target: null,
    gazing
});

const run = (poser: StandPoser, seconds: number, each?: () => void): void => {
    for (let t = 0; t < seconds; t += 1 / 30) {
        poser.update(1 / 30);
        each?.();
    }
};
/** Her `seconds` into an activity; looking out, the one way of leaning she is held to (null: as she chooses) */
function at(rest: [string, V][], activity: string, seconds: number, gazing: GazeForm | null = null, length = 100): StandPoser {
    const poser = createStandPoser(stageOf(rest), (kit) => railActivities(kit, places(gazing)));
    poser.start(activity, length);
    run(poser, seconds);
    return poser;
}
/** How far her upper body is bent forward (radians) */
const bendOf = (poser: StandPoser): number => -(poser.pose.lean + poser.pose.lean2);

/** What the pose layer does to her bones, on top of a look your way already on her neck and head (as behavior.ts) */
function applied(poser: StandPoser, look: Record<string, Quaternion>): Map<string, Quaternion> {
    const rot = new Map<string, Quaternion>(Object.entries(look));
    const now = (b: IMmdRuntimeBone): Quaternion => rot.get(b.name) ?? Quaternion.Identity();
    const ctx: PoseContext = {
        dt: 1 / 60,
        rotate: (b, extra) => void (b && rot.set(b.name, now(b).multiply(extra))),
        rotateAfter: (b, extra) => void (b && rot.set(b.name, extra.multiply(now(b)))),
        move: () => undefined,
        set: (b, q, w = 1) => void (b && rot.set(b.name, Quaternion.Slerp(now(b), q, w))),
        // under her look (the motion under it is her rest pose here), as behavior.ts
        under: (b, q, w = 1) => void (b && rot.set(b.name, Quaternion.Slerp(Quaternion.Identity(), q, w).multiply(now(b))))
    };
    poser.apply(ctx);
    return rot;
}

const deg = (r: number): number => (r * 180) / Math.PI;
/** Her head in her space: turned (to her left +), its pitch (up +) and its roll (her head's left side up +), degrees */
function headOf(rot: Map<string, Quaternion>, neck = rot.get("首")!, head = rot.get("頭")!): { yaw: number; pitch: number; roll: number } {
    const q = rot.get("上半身")!.multiply(rot.get("上半身2")!).multiply(neck).multiply(head);
    const forward = new Vector3(0, 0, -1).applyRotationQuaternion(q);
    const left = new Vector3(1, 0, 0).applyRotationQuaternion(q);
    return { yaw: deg(Math.atan2(forward.x, -forward.z)), pitch: deg(Math.asin(forward.y)), roll: deg(Math.asin(left.y)) };
}

describe("her at the balustrade", () => {
    test("just looking, she leans on it no deeper than a person does, her head level, her hands on its coping", () => {
        const poser = at(HERS, "gaze", 14, "easy");
        const p = poser.pose;
        const bend = bendOf(poser);
        // (she bent 0.95 before: 0.73 at her waist and 0.22 more in her upper back)
        expect(deg(bend)).toBeGreaterThan(30);
        expect(deg(bend)).toBeLessThan(42);
        expect(-p.lean2).toBeLessThan(-p.lean * 0.25);
        // her head is lifted by about her bend: level, and not thrown back past it
        expect(p.lift / bend).toBeGreaterThan(0.95);
        expect(p.lift / bend).toBeLessThan(1.15);
        const head = headOf(applied(poser, {}));
        expect(Math.abs(head.pitch)).toBeLessThan(8);
        expect(Math.abs(head.roll)).toBeLessThan(4);
        // her weight is on her arms: her shoulders are pushed up a little
        expect(p.shoulder).toBeGreaterThan(0.1);
        for (const side of ["R", "L"] as const) {
            expect(p.arms[side]).toBe(1);
            // her wrists lie on the coping (a metre up), within it front to back, her arms bent and in reach
            const w = p[side].at;
            expect(w.y).toBeGreaterThan(12.5);
            expect(w.y).toBeLessThan(13.4);
            const inner = -4.5 - p.step.z;
            expect(w.z).toBeLessThan(inner - 0.8);
            expect(w.z).toBeGreaterThan(inner - 4);
            const reach = poser.kit.reachOf(side, w, p);
            expect(reach).toBeGreaterThan(0.7);
            expect(reach).toBeLessThan(0.93);
        }
    });

    test("studying something far off, she is bent low over it as she used to be, her head back, her hands on its coping", () => {
        const poser = at(HERS, "gaze", 14, "intent");
        const p = poser.pose;
        const bend = bendOf(poser);
        // (0.73 at her waist and 0.3 of that more in her upper back; the deep breath she takes now and then adds a little)
        expect(-p.lean).toBeCloseTo(0.73, 2);
        expect(bend).toBeGreaterThan(0.93);
        expect(bend).toBeLessThan(1.0);
        // her head thrown back past her bend, more of it in her head than in her neck; her shoulders loose
        expect(p.lift / bend).toBeGreaterThan(1.1);
        expect(p.lift / bend).toBeLessThan(1.2);
        expect(p.neck.x).toBeLessThan(-0.05);
        expect(p.head.x + p.neck.x).toBeCloseTo(0, 1);
        expect(p.shoulder).toBeLessThan(0.01);
        const rot = applied(poser, {});
        const head = headOf(rot);
        expect(head.pitch).toBeGreaterThan(3);
        expect(head.pitch).toBeLessThan(16);
        expect(Math.abs(head.roll)).toBeLessThan(4);
        // (her neck and her head as they were: 0.4 and 0.6 of 1.15 of her bend)
        const pitchOf = (q: Quaternion): number => deg(2 * Math.atan2(q.x, q.w));
        expect(pitchOf(rot.get("首")!)).toBeGreaterThan(deg(bend * 1.15 * 0.4) - 3);
        expect(pitchOf(rot.get("首")!)).toBeLessThan(deg(bend * 1.15 * 0.4) + 3);
        expect(pitchOf(rot.get("頭")!)).toBeGreaterThan(deg(bend * 1.15 * 0.6) - 3);
        expect(pitchOf(rot.get("頭")!)).toBeLessThan(deg(bend * 1.15 * 0.6) + 3);
        for (const side of ["R", "L"] as const) {
            expect(p.arms[side]).toBe(1);
            const w = p[side].at;
            expect(w.y).toBeGreaterThan(12.5);
            expect(w.y).toBeLessThan(13.4);
            const inner = -4.5 - p.step.z;
            expect(w.z).toBeLessThan(inner - 0.8);
            expect(w.z).toBeGreaterThan(inner - 4);
            expect(poser.kit.reachOf(side, w, p)).toBeLessThan(0.93);
        }
    });

    test("left to herself she goes from one way to the other and back, slowly, and keeps to each a while", () => {
        // (several runs: which way she starts with, and how long she keeps to each, differ from run to run)
        const poser = createStandPoser(stageOf(HERS), (kit) => railActivities(kit, places()));
        const starts = new Set<string>();
        for (let i = 0; i < 4; i++) {
            poser.start("gaze", 120);
            run(poser, 4);
            starts.add(bendOf(poser) > 0.8 ? "intent" : "easy");
            let last = bendOf(poser);
            let fastest = 0;
            // how long she has been one way (bent under 44°: easy; over 50°: intent), and the shortest she kept to one
            let way = "";
            let since = 0;
            let shortest = Infinity;
            const kept: string[] = [];
            let time = 4;
            run(poser, 110, () => {
                time += 1 / 30;
                const bend = bendOf(poser);
                fastest = Math.max(fastest, Math.abs(bend - last) * 30);
                last = bend;
                const now = deg(bend) < 44 ? "easy" : deg(bend) > 50 ? "intent" : "";
                if (now && now !== way) {
                    if (way) shortest = Math.min(shortest, time - since);
                    way = now;
                    since = time;
                    kept.push(now);
                }
            });
            expect(kept).toContain("easy");
            expect(kept).toContain("intent");
            expect(kept.length).toBeGreaterThanOrEqual(3);
            expect(shortest).toBeGreaterThan(10);
            // (16° between them, over three or four seconds: never faster than about 10° a second)
            expect(deg(fastest)).toBeLessThan(12);
        }
        expect([...starts].sort()).toEqual(["easy", "intent"]);
    });

    test("a body whose elbows reach the coping leans only as far as that takes, and still bends lower to study the distance", () => {
        const hers = at(HERS, "gaze", 14, "easy").pose;
        const long = at(LONG_ARMS, "gaze", 14, "easy").pose;
        // (she stands a step back from the coping: long arms still lean some way to plant their elbows on it)
        expect(-long.lean).toBeLessThan(-hers.lean - 0.05);
        expect(-long.lean).toBeGreaterThan(0.04);
        const low = at(LONG_ARMS, "gaze", 14, "intent").pose;
        expect(-low.lean).toBeGreaterThan(-long.lean + 0.07);
        expect(-low.lean).toBeLessThan(0.74);
    });

    test("her chin in her hand: the same lean, her head level", () => {
        const poser = at(HERS, "lean", 12);
        const p = poser.pose;
        expect(deg(-(p.lean + p.lean2))).toBeLessThan(45);
        const head = headOf(applied(poser, {}));
        expect(Math.abs(head.pitch)).toBeLessThan(10);
        expect(p.arms.R).toBe(1);
    });

    test("turned to you as she leans, her head turns: it does not roll over onto its side", () => {
        const poser = at(HERS, "gaze", 14, "easy");
        poser.attention = 1;
        // her look your way, well to her left (the close view's camera is 53° round from where she faces)
        const look = { 首: Quaternion.RotationAxis(Vector3.Up(), 0.32), 頭: Quaternion.RotationAxis(Vector3.Up(), 0.48) };
        const rot = applied(poser, look);
        const head = headOf(rot);
        expect(Math.abs(head.yaw)).toBeGreaterThan(30);
        expect(Math.abs(head.roll)).toBeLessThan(10);
        expect(Math.abs(head.pitch)).toBeLessThan(10);
        // As she was: bent 0.73 and 0.22, her head lifted by pitching her neck and head themselves (0.4 and 0.6 of her
        // bend), inside the turn. The same turn was then about her leaning neck: her head on its side
        const qX = (a: number): Quaternion => Quaternion.RotationAxis(Vector3.Right(), a);
        const was = headOf(new Map([["上半身", qX(-0.73)], ["上半身2", qX(-0.22)]]), look.首.multiply(qX(0.95 * 0.4)), look.頭.multiply(qX(0.95 * 0.6)));
        expect(Math.abs(was.roll)).toBeGreaterThan(20);
        expect(Math.abs(was.roll)).toBeGreaterThan(Math.abs(head.roll) * 3);
    });

    test("a look your way while she is bent low: her head turns, level, and she stays down", () => {
        const poser = at(HERS, "gaze", 14, "intent");
        const look = { 首: Quaternion.RotationAxis(Vector3.Up(), 0.32), 頭: Quaternion.RotationAxis(Vector3.Up(), 0.48) };
        poser.attention = 1;
        let rolled = 0;
        run(poser, 3, () => {
            rolled = Math.max(rolled, Math.abs(headOf(applied(poser, look)).roll));
        });
        expect(deg(bendOf(poser))).toBeGreaterThan(52);
        const head = headOf(applied(poser, look));
        expect(Math.abs(head.yaw)).toBeGreaterThan(30);
        expect(Math.abs(head.pitch)).toBeLessThan(10);
        expect(rolled).toBeLessThan(12);
    });

    test("talked with while she is bent low, she comes up, her head level all the way; left alone she goes back down", () => {
        const poser = at(HERS, "gaze", 14, "intent");
        expect(deg(bendOf(poser))).toBeGreaterThan(52);
        const look = { 首: Quaternion.RotationAxis(Vector3.Up(), 0.32), 頭: Quaternion.RotationAxis(Vector3.Up(), 0.48) };
        poser.attention = 1;
        poser.talking = true;
        let rolled = 0;
        let fastest = 0;
        let last = bendOf(poser);
        run(poser, 4, () => {
            const head = headOf(applied(poser, look));
            rolled = Math.max(rolled, Math.abs(head.roll));
            fastest = Math.max(fastest, Math.abs(bendOf(poser) - last) * 30);
            last = bendOf(poser);
        });
        // up to her easy lean within a few seconds (not snapped up: under 20° a second), her head never over on its side
        expect(deg(bendOf(poser))).toBeLessThan(42);
        expect(deg(fastest)).toBeLessThan(20);
        expect(rolled).toBeLessThan(10);
        const head = headOf(applied(poser, look));
        expect(Math.abs(head.yaw)).toBeGreaterThan(30);
        expect(Math.abs(head.pitch)).toBeLessThan(10);
        // the talk is over: she stays up a while longer (you may have more to say), then bends to it again
        poser.attention = 0;
        poser.talking = false;
        run(poser, 20);
        expect(deg(bendOf(poser))).toBeLessThan(42);
        run(poser, 12);
        expect(deg(bendOf(poser))).toBeGreaterThan(52);
    });
});
