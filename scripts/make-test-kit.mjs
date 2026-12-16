// A stand-in for her prop kit (弗洛洛套件, only on the owner's Mac) for the smoke test: the three files her wand is
// made of, at the kit's own paths (shared/wand.ts KIT_FILES), written the way FModel writes a .psk (ActorX chunks;
// Unreal's axes: X along it, Y right, Z up, cm). The wand is a box for a shaft 30 cm long and a bigger box for its
// flowers out to 41.4 cm, the petal a flat card, the texture a small red-gold gradient. Written here on its own
// (not with the app's reader's helpers), so the reader is tested against a file it did not make itself.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { crc32, deflateSync } from "node:zlib";

/** The kit's files, from its folder (as in shared/wand.ts) */
export const TEST_KIT_FILES = {
    wand: "EFuluoluoWandMd10011/Model/EFuluoluoWandMd10011.psk",
    texture: "EFuluoluoWandMd10011/Model/T_EFuluoluoWandMd10011_D.png",
    petal: "EFuluoluoHuabanMd10011b/Model/EFuluoluoHuabanMd10011b.psk"
};

/** A .psk file of these points (each its own wedge, with these texture coordinates) and triangles */
function psk(points, uvs, faces, material) {
    const chunk = (name, size, count, fill) => {
        const b = Buffer.alloc(32 + size * count);
        b.write(name, 0, "latin1");
        b.writeInt32LE(name === "ACTRHEAD" ? 20220723 : 0, 20);
        b.writeInt32LE(size, 24);
        b.writeInt32LE(count, 28);
        fill?.(b, 32);
        return b;
    };
    return Buffer.concat([
        chunk("ACTRHEAD", 0, 0),
        chunk("PNTS0000", 12, points.length, (b, at) => points.forEach((p, i) => p.forEach((c, k) => b.writeFloatLE(c, at + (i * 3 + k) * 4)))),
        chunk("VTXW0000", 16, points.length, (b, at) =>
            uvs.forEach(([u, v], i) => {
                b.writeUInt16LE(i, at + i * 16);
                b.writeFloatLE(u, at + i * 16 + 4);
                b.writeFloatLE(v, at + i * 16 + 8);
            })
        ),
        chunk("FACE0000", 12, faces.length, (b, at) => faces.forEach((f, i) => f.forEach((w, k) => b.writeUInt16LE(w, at + i * 12 + k * 2)))),
        chunk("MATT0000", 88, 1, (b, at) => b.write(material, at, "latin1"))
    ]);
}

/** A box from `lo` to `hi` (x, y, z): its corners and its twelve triangles, the corners numbered from `first` */
function box(lo, hi, first) {
    const points = [];
    for (let i = 0; i < 8; i++) points.push([i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]]);
    const quads = [
        [0, 2, 3, 1],
        [4, 5, 7, 6],
        [0, 1, 5, 4],
        [2, 6, 7, 3],
        [0, 4, 6, 2],
        [1, 3, 7, 5]
    ];
    const faces = quads.flatMap(([a, b, c, d]) => [
        [first + a, first + b, first + c],
        [first + a, first + c, first + d]
    ]);
    return { points, faces };
}

function png(width, height, pixel) {
    const raw = Buffer.alloc((width * 3 + 1) * height);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const o = y * (width * 3 + 1) + 1 + x * 3;
            const [r, g, b] = pixel(x, y);
            raw[o] = r;
            raw[o + 1] = g;
            raw[o + 2] = b;
        }
    }
    const chunk = (type, data) => {
        const len = Buffer.alloc(4);
        len.writeUInt32BE(data.length);
        const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
        const crc = Buffer.alloc(4);
        crc.writeUInt32BE(crc32(td) >>> 0);
        return Buffer.concat([len, td, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** The stand-in kit in this folder (its name should start with 弗洛洛套件 for the app to find it); returns the folder */
export function makeTestKit(dir) {
    const write = (rel, bytes) => {
        const at = join(dir, rel);
        mkdirSync(dirname(at), { recursive: true });
        writeFileSync(at, bytes);
    };
    // the shaft, 0.52 cm thick, from its tip to where the flowers start; the flowers, a box 11.4 cm long, 17 cm wide
    const shaft = box([0, -0.26, -0.26], [30, 0.26, 0.26], 0);
    const flowers = box([30, -8.5, -9.2], [41.4, 8.5, 5.6], 8);
    const points = [...shaft.points, ...flowers.points];
    const uvs = points.map(([x, y]) => [Math.min(1, x / 41.4), 0.5 + y / 20]);
    write(TEST_KIT_FILES.wand, psk(points, uvs, [...shaft.faces, ...flowers.faces], "MI_EFuluoluoWand"));
    // a petal: a card 8 cm long, 3 cm wide
    write(
        TEST_KIT_FILES.petal,
        psk(
            [
                [0, 0, 0],
                [8, 0, 0],
                [0, 3, 0.4],
                [8, 3, 0.4]
            ],
            [
                [0, 0],
                [1, 0],
                [0, 1],
                [1, 1]
            ],
            [
                [0, 1, 2],
                [2, 1, 3]
            ],
            "MI_Huaban"
        )
    );
    write(TEST_KIT_FILES.texture, png(32, 32, (x, y) => [180 + Math.round((x / 31) * 60), 30 + Math.round((y / 31) * 120), 40]));
    return dir;
}
