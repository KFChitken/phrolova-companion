// How fast a transition between two keyframes moves. MMD stores this as a Bezier curve through (0,0), (x1,y1),
// (x2,y2), (127,127) per keyframe; the workshop offers four named curves.

export type Ease = "linear" | "smooth" | "fastSlow" | "slowFast";

/** [x1, y1, x2, y2], each 0..127 */
export type Curve = [number, number, number, number];

export const EASES: { id: Ease; label: string; curve: Curve }[] = [
    // MMD's own default for "linear"
    { id: "linear", label: "匀速", curve: [20, 20, 107, 107] },
    { id: "smooth", label: "缓入缓出", curve: [53, 0, 74, 127] },
    { id: "fastSlow", label: "先快后慢", curve: [0, 0, 74, 127] },
    { id: "slowFast", label: "先慢后快", curve: [53, 0, 127, 127] }
];

export const DEFAULT_EASE: Ease = "smooth";

export function curveOf(ease: Ease): Curve {
    return (EASES.find((e) => e.id === ease) ?? EASES[1]!).curve;
}

export function isEase(v: unknown): v is Ease {
    return typeof v === "string" && EASES.some((e) => e.id === v);
}

/** Progress (0..1) of the transition at time t (0..1) for a curve: solves x(s) = t, returns y(s) */
export function easeAt(curve: Curve, t: number): number {
    const [x1, y1, x2, y2] = curve.map((v) => v / 127) as Curve;
    const bez = (a: number, b: number, s: number): number => 3 * (1 - s) * (1 - s) * s * a + 3 * (1 - s) * s * s * b + s * s * s;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        if (bez(x1, x2, mid) < t) lo = mid;
        else hi = mid;
    }
    return bez(y1, y2, (lo + hi) / 2);
}
