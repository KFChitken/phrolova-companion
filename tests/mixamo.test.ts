import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync, inflateSync } from "node:zlib";

import { eulerToQuat, isBinaryFbx, parseFbx, qAxis, qConj, qMul, type Q, type V3 } from "../src/shared/fbx.ts";
import { fromTo, mixamoUse, qAngle, rotate, slerp } from "../src/shared/mixamo.ts";

const close = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps;
const closeArr = (a: ArrayLike<number>, b: ArrayLike<number>, eps = 1e-6): boolean => a.length === b.length && Array.from(a).every((v, i) => close(v, b[i]!, eps));
/** q and -q are the same rotation */
const sameRotation = (a: Q, b: Q, eps = 1e-6): boolean => closeArr(a, b, eps) || closeArr(a, b.map((v) => -v), eps);

// ---------- a tiny binary FBX writer, enough for the parser ----------
type Prop = { t: "I"; v: number } | { t: "D"; v: number } | { t: "S"; v: string } | { t: "L"; v: bigint } | { t: "d"; v: number[]; zip?: boolean };
interface Node {
    name: string;
    props: Prop[];
    children?: Node[];
}

function propBytes(p: Prop): Buffer {
    switch (p.t) {
        case "I": {
            const b = Buffer.alloc(5);
            b.write("I", 0, "latin1");
            b.writeInt32LE(p.v, 1);
            return b;
        }
        case "D": {
            const b = Buffer.alloc(9);
            b.write("D", 0, "latin1");
            b.writeDoubleLE(p.v, 1);
            return b;
        }
        case "L": {
            const b = Buffer.alloc(9);
            b.write("L", 0, "latin1");
            b.writeBigInt64LE(p.v, 1);
            return b;
        }
        case "S": {
            const s = Buffer.from(p.v, "utf8");
            const b = Buffer.alloc(5);
            b.write("S", 0, "latin1");
            b.writeUInt32LE(s.length, 1);
            return Buffer.concat([b, s]);
        }
        case "d": {
            const raw = Buffer.alloc(p.v.length * 8);
            p.v.forEach((v, i) => raw.writeDoubleLE(v, i * 8));
            const body = p.zip ? deflateSync(raw) : raw;
            const head = Buffer.alloc(13);
            head.write("d", 0, "latin1");
            head.writeUInt32LE(p.v.length, 1);
            head.writeUInt32LE(p.zip ? 1 : 0, 5);
            head.writeUInt32LE(body.length, 9);
            return Buffer.concat([head, body]);
        }
    }
}

/** Version 7400 records: 32-bit offsets */
function nodeBytes(n: Node, start: number): Buffer {
    const props = Buffer.concat(n.props.map(propBytes));
    const name = Buffer.from(n.name, "utf8");
    const headLen = 13 + name.length;
    let offset = start + headLen + props.length;
    const kids: Buffer[] = [];
    for (const c of n.children ?? []) {
        const b = nodeBytes(c, offset);
        kids.push(b);
        offset += b.length;
    }
    if (n.children?.length) {
        kids.push(Buffer.alloc(13));
        offset += 13;
    }
    const head = Buffer.alloc(headLen);
    head.writeUInt32LE(offset, 0);
    head.writeUInt32LE(n.props.length, 4);
    head.writeUInt32LE(props.length, 8);
    head.writeUInt8(name.length, 12);
    name.copy(head, 13);
    return Buffer.concat([head, props, ...kids]);
}

function fbxFile(nodes: Node[]): Uint8Array {
    const head = Buffer.alloc(27);
    head.write("Kaydara FBX Binary  \0", 0, "latin1");
    head.writeUInt8(0x1a, 21);
    head.writeUInt8(0, 22);
    head.writeUInt32LE(7400, 23);
    let offset = 27;
    const parts: Buffer[] = [head];
    for (const n of nodes) {
        const b = nodeBytes(n, offset);
        parts.push(b);
        offset += b.length;
    }
    parts.push(Buffer.alloc(13), Buffer.alloc(160));
    return new Uint8Array(Buffer.concat(parts));
}

test("FBX: the binary node tree is read back with its values, compressed arrays included", () => {
    const file = fbxFile([
        { name: "FBXHeaderExtension", props: [], children: [{ name: "FBXVersion", props: [{ t: "I", v: 7400 }] }] },
        {
            name: "Objects",
            props: [],
            children: [
                {
                    name: "AnimationCurve",
                    props: [{ t: "L", v: 123456789012n }, { t: "S", v: "AnimCurve::\u0000\u0001AnimCurve" }, { t: "S", v: "" }],
                    children: [
                        { name: "Default", props: [{ t: "D", v: 1.5 }] },
                        { name: "KeyValueFloat", props: [{ t: "d", v: [0, 0.25, -3] }] },
                        { name: "KeyTime", props: [{ t: "d", v: [1, 2, 3, 4, 5, 6, 7, 8], zip: true }] }
                    ]
                }
            ]
        }
    ]);
    assert.ok(isBinaryFbx(file));
    assert.ok(!isBinaryFbx(new TextEncoder().encode("; FBX 7.4.0 project file\n...........................")));
    const { version, nodes } = parseFbx(file, (b) => new Uint8Array(inflateSync(b)));
    assert.equal(version, 7400);
    assert.deepEqual(
        nodes.map((n) => n.name),
        ["FBXHeaderExtension", "Objects"]
    );
    assert.equal(nodes[0]!.children[0]!.props[0], 7400);
    const curve = nodes[1]!.children[0]!;
    assert.equal(curve.props[0], 123456789012n);
    assert.equal(curve.children[0]!.props[0], 1.5);
    assert.ok(closeArr(curve.children[1]!.props[0] as Float64Array, [0, 0.25, -3]));
    assert.ok(closeArr(curve.children[2]!.props[0] as Float64Array, [1, 2, 3, 4, 5, 6, 7, 8]));
    assert.throws(() => parseFbx(new Uint8Array(40), (b) => b), /二进制 FBX/);
});

test("quaternions: products, inverses, from-to rotations, slerp, angles", () => {
    const q = qMul(qAxis(1, 0.7), qAxis(0, -0.3));
    assert.ok(sameRotation(qMul(q, qConj(q)), [0, 0, 0, 1]));
    // a single-axis Euler rotation is that axis's rotation
    assert.ok(sameRotation(eulerToQuat([0, 40, 0]), qAxis(1, (40 * Math.PI) / 180)));
    assert.ok(sameRotation(eulerToQuat([25, 0, 0]), qAxis(0, (25 * Math.PI) / 180)));
    // fromTo turns one direction onto another, also for opposite ones
    for (const [a, b] of [
        [
            [1, 0, 0],
            [0, 1, 0]
        ],
        [
            [0.3, -0.2, 0.9],
            [-0.5, 0.4, 0.1]
        ],
        [
            [0, 0, 1],
            [0, 0, -1]
        ]
    ] as [V3, V3][]) {
        const r = rotate(fromTo(a, b), a);
        const len = Math.hypot(...b) / Math.hypot(...a);
        assert.ok(closeArr(r.map((v) => v * len), b, 1e-6), `${a} → ${b}: ${r}`);
    }
    const a = qAxis(2, 0.2);
    const b = qAxis(2, 1.0);
    assert.ok(sameRotation(slerp(a, b, 0), a));
    assert.ok(sameRotation(slerp(a, b, 1), b));
    assert.ok(sameRotation(slerp(a, b, 0.5), qAxis(2, 0.6)));
    assert.ok(close(qAngle(a, b), 0.8, 1e-6));
});

test("Mixamo file names: which clip of her home each is", () => {
    const cases: [string, string | null][] = [
        ["Walking.fbx", "walk"],
        ["Female Walk.fbx", "walk"],
        ["Stand To Sit.fbx", "sitDown"],
        ["Sit To Stand.fbx", "standUp"],
        ["Sitting Idle.fbx", "sitIdle"],
        ["Lying Down.fbx", "lieDown"],
        ["Laying Sleeping.fbx", "lieIdle"],
        ["Getting Up.fbx", "getUp"],
        ["Playing Piano.fbx", "piano"],
        ["Playing Violin.fbx", "violin"],
        ["Breathing Idle.fbx", "idle"],
        ["Waking.fbx", null],
        ["Hip Hop Dancing.fbx", null]
    ];
    for (const [file, use] of cases) assert.equal(mixamoUse(file), use, file);
});
