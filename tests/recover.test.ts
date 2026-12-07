// 找回镜头和音乐: a motion kept alone in 动作 gets the camera and music of the download it came from, found by its bytes
// in an unzipped folder or inside a .zip, copied next to it under its own name; the originals are never touched, a
// file already there is never replaced, and what is copied opens with the motion (and is not listed on its own).
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { crc32, deflateRawSync } from "node:zlib";

import { ensureLibrary, findCompanions, listFolder, listKind, namedCompanions } from "../src/main/workshopFiles.ts";
import { copyBeside, lacking, lastFrame, recoverCompanions, zipEntries } from "../src/main/workshopRecover.ts";
import { encodeSjis } from "../src/shared/sjis.ts";

const u32 = (n: number): Buffer => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n);
    return b;
};

/** A .vmd: `frames` bone keyframes on frames 0, 1, 2… (`tag` makes two dances' bytes differ), and camera keyframes */
function vmd(frames: number, tag = 0, cameras = 0): Buffer {
    const head = Buffer.alloc(50);
    head.write("Vocaloid Motion Data 0002", "latin1");
    const bones = Buffer.alloc(frames * 111);
    for (let i = 0; i < frames; i++) {
        bones.write("センター", i * 111, "latin1");
        bones.writeUInt32LE(i, i * 111 + 15);
        bones.writeUInt8(tag, i * 111 + 19);
    }
    return Buffer.concat([head, u32(frames), bones, u32(0), u32(cameras), Buffer.alloc(cameras * 61), u32(0), u32(0)]);
}
const camera = (tag = 0): Buffer => Buffer.concat([vmd(0, 0, 3), Buffer.from([tag])]);
const song = (tag: string): Buffer => Buffer.from(`RIFF----WAVE ${tag}`);

function put(file: string, data: Buffer): void {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data);
}

/** A .zip (deflated) of these files; names in UTF-8, or (`sjis`) as Japanese Windows writes them */
function zipOf(files: Record<string, Buffer>, sjis: Record<string, Buffer> = {}): Buffer {
    const locals: Buffer[] = [];
    const central: Buffer[] = [];
    let offset = 0;
    const all: [Buffer, Buffer, number][] = [
        ...Object.entries(files).map(([n, d]): [Buffer, Buffer, number] => [Buffer.from(n, "utf8"), d, 0x800]),
        ...Object.entries(sjis).map(([n, d]): [Buffer, Buffer, number] => [Buffer.from(n, "hex"), d, 0])
    ];
    for (const [nameBytes, data, utf8] of all) {
        const packed = deflateRawSync(data);
        const crc = crc32(data);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(utf8, 6);
        local.writeUInt16LE(8, 8);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(packed.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(nameBytes.length, 26);
        const cd = Buffer.alloc(46);
        cd.writeUInt32LE(0x02014b50, 0);
        cd.writeUInt16LE(20, 4);
        cd.writeUInt16LE(20, 6);
        cd.writeUInt16LE(utf8, 8);
        cd.writeUInt16LE(8, 10);
        cd.writeUInt32LE(crc, 16);
        cd.writeUInt32LE(packed.length, 20);
        cd.writeUInt32LE(data.length, 24);
        cd.writeUInt16LE(nameBytes.length, 28);
        cd.writeUInt32LE(offset, 42);
        locals.push(local, nameBytes, packed);
        central.push(cd, nameBytes);
        offset += 30 + nameBytes.length + packed.length;
    }
    const cdBytes = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(all.length, 8);
    end.writeUInt16LE(all.length, 10);
    end.writeUInt32LE(cdBytes.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, cdBytes, end]);
}

function setup(): { library: string; motions: string; downloads: string } {
    const base = mkdtempSync(join(tmpdir(), "recover-"));
    const library = join(base, "工坊");
    ensureLibrary(library);
    return { library, motions: join(library, "动作"), downloads: join(base, "Downloads") };
}

test("a motion's original in an unzipped download gives back its camera and music, copied beside it", () => {
    const { library, motions, downloads } = setup();
    put(join(motions, "极乐净土.vmd"), vmd(30, 1));
    put(join(downloads, "极乐净土配布", "极乐净土.vmd"), vmd(30, 1));
    put(join(downloads, "极乐净土配布", "camera.vmd"), camera(1));
    put(join(downloads, "极乐净土配布", "song.wav"), song("a"));
    // another dance with its own set: not taken for this one
    put(join(downloads, "别的舞", "other.vmd"), vmd(30, 2));
    put(join(downloads, "别的舞", "other_cam.vmd"), camera(2));

    const r = recoverCompanions(library, [downloads]);
    assert.equal(r.results.length, 1);
    const got = r.results[0]!;
    assert.equal(got.motion, "极乐净土.vmd");
    assert.equal(got.camera, "极乐净土 镜头.vmd");
    assert.equal(got.music, "极乐净土 音乐.wav");
    assert.equal(got.from, join(downloads, "极乐净土配布"));
    assert.deepEqual(readFileSync(join(motions, "极乐净土 镜头.vmd")), camera(1));
    assert.deepEqual(readFileSync(join(motions, "极乐净土 音乐.wav")), song("a"));
    // the originals stay where they were
    assert.deepEqual(readdirSync(join(downloads, "极乐净土配布")).sort(), ["camera.vmd", "song.wav", "极乐净土.vmd"]);

    // it opens with them (even loose in 动作), and the copied camera is not listed on its own
    assert.deepEqual(
        namedCompanions(join(motions, "极乐净土.vmd")).map((c) => c.kind),
        ["camera", "audio"]
    );
    assert.deepEqual(listKind(library, "motion").map((e) => e.rel), ["极乐净土.vmd"]);
    assert.deepEqual(listFolder(library, "motion", "").files.map((e) => e.rel), ["极乐净土.vmd"]);

    // done once: a second search finds it complete
    const again = recoverCompanions(library, [downloads]);
    assert.equal(again.results.length, 0);
    assert.equal(again.complete, 1);
});

test("a pack that keeps motion, camera and music in folders of their own", () => {
    const { library, motions, downloads } = setup();
    put(join(motions, "Pack", "dance.vmd"), vmd(40, 3));
    put(join(downloads, "Pack", "motion", "dance.vmd"), vmd(40, 3));
    put(join(downloads, "Pack", "camera", "cam.vmd"), camera(3));
    put(join(downloads, "Pack", "music", "track.mp3"), song("b"));
    const r = recoverCompanions(library, [downloads]);
    assert.equal(r.results[0]?.camera, "dance 镜头.vmd");
    assert.equal(r.results[0]?.music, "dance 音乐.mp3");
    // what was copied comes first when it is opened
    const found = findCompanions(join(motions, "Pack", "dance.vmd"), motions);
    assert.deepEqual(
        found.map((c) => [c.kind, c.name]),
        [
            ["camera", "dance 镜头"],
            ["audio", "dance 音乐"]
        ]
    );
});

test("a download still zipped: its camera and music are taken out of the .zip, nothing written where it is", () => {
    const { library, motions, downloads } = setup();
    put(join(motions, "zipped.vmd"), vmd(25, 4));
    put(
        join(downloads, "dance.zip"),
        zipOf({
            "Dance/motion/zipped.vmd": vmd(25, 4),
            "Dance/Camera.vmd": camera(4),
            "Dance/音乐.ogg": song("c"),
            "../evil.ogg": song("evil")
        })
    );
    assert.equal(zipEntries(join(downloads, "dance.zip"))?.length, 4);
    // a name written by Japanese Windows (Shift_JIS, no UTF-8 flag): 「カメラ.vmd」
    put(join(downloads, "jp.zip"), zipOf({}, { "834a838183892e766d64": camera(9) }));
    assert.deepEqual(
        zipEntries(join(downloads, "jp.zip"))?.map((e) => e.name),
        ["カメラ.vmd"]
    );
    const r = recoverCompanions(library, [downloads]);
    const got = r.results[0]!;
    assert.equal(got.from, join(downloads, "dance.zip"));
    assert.deepEqual(readFileSync(join(motions, "zipped 镜头.vmd")), camera(4));
    assert.deepEqual(readFileSync(join(motions, "zipped 音乐.ogg")), song("c"));
    assert.deepEqual(readdirSync(downloads).sort(), ["dance.zip", "jp.zip"]);
    assert.equal(existsSync(join(dirname(downloads), "evil.ogg")), false);
});

test("loose in Downloads itself, only files named like the motion count", () => {
    const { library, motions, downloads } = setup();
    put(join(motions, "loose dance.vmd"), vmd(20, 5));
    put(join(downloads, "loose dance.vmd"), vmd(20, 5));
    put(join(downloads, "podcast.mp3"), song("d"));
    assert.equal(recoverCompanions(library, [downloads]).results[0]?.from, null);
    put(join(downloads, "loose dance.wav"), song("e"));
    const r = recoverCompanions(library, [downloads]);
    assert.equal(r.results[0]?.music, "loose dance 音乐.wav");
    assert.deepEqual(readFileSync(join(motions, "loose dance 音乐.wav")), song("e"));
});

test("poses, cameras and motions found nowhere", () => {
    const { library, motions, downloads } = setup();
    // a pose kept as a one-frame .vmd needs no camera or music
    put(join(motions, "pose.vmd"), vmd(1, 6));
    assert.equal(lastFrame(vmd(1, 6)), 0);
    assert.equal(lacking(join(motions, "pose.vmd"), motions), null);
    // a camera on its own is not a dance
    put(join(motions, "just camera.vmd"), camera(6));
    assert.equal(lacking(join(motions, "just camera.vmd"), motions), null);
    // nor is a motion made in the workshop (its .json beside it)
    put(join(motions, "my own.vmd"), vmd(12, 6));
    assert.deepEqual(lacking(join(motions, "my own.vmd"), motions), { camera: true, music: true, face: true });
    put(join(motions, "my own.json"), Buffer.from(JSON.stringify({ app: "phrolova-workshop", kind: "motion" })));
    assert.equal(lacking(join(motions, "my own.vmd"), motions), null);
    // found nowhere: listed as missing; the library itself is never searched
    put(join(motions, "lost.vmd"), vmd(10, 7));
    put(join(motions, "备份", "lost.vmd"), vmd(10, 7));
    put(join(motions, "备份", "cam.vmd"), camera(7));
    const r = recoverCompanions(library, [downloads, dirname(library)], "lost.vmd");
    assert.deepEqual(
        r.results.map((x) => [x.motion, x.from]),
        [["lost.vmd", null]]
    );
    assert.equal(existsSync(join(motions, "lost 镜头.vmd")), false);
});

test("a file already beside the motion is never replaced", () => {
    const { motions, downloads } = setup();
    put(join(motions, "mine.vmd"), vmd(10, 8));
    put(join(motions, "mine 音乐.wav"), song("mine"));
    put(join(downloads, "a.wav"), song("theirs"));
    put(join(downloads, "a.vmd"), camera(8));
    const copied = copyBeside(join(motions, "mine.vmd"), { camera: join(downloads, "a.vmd"), music: join(downloads, "a.wav"), faces: [] });
    assert.equal(copied.camera, "mine 镜头.vmd");
    assert.equal(copied.music, null);
    assert.deepEqual(readFileSync(join(motions, "mine 音乐.wav")), song("mine"));
});

test("a pack's face file comes back too, even beside a motion for adjustment bones (Catch Me If You Can)", () => {
    const { library, motions, downloads } = setup();
    const sjis = (name: string): Buffer => Buffer.from(encodeSjis(name)!);
    // a motion for 調整 bones: bone keys named センター調整 / 左腕調整
    const adjust = Buffer.concat([vmd(2, 40)]);
    sjis("センター調整").copy(adjust, 54);
    sjis("左腕調整").copy(adjust, 54 + 111);
    const lip = Buffer.concat([Buffer.from("Vocaloid Motion Data 0002", "latin1"), Buffer.alloc(25), u32(0), u32(2), Buffer.alloc(46), u32(0), u32(0), u32(0)]);
    put(join(motions, "【琳奈用】Catch Me If You Can.vmd"), vmd(30, 41));
    put(join(motions, "【琳奈用】Catch Me If You Can 镜头.vmd"), camera(41));
    put(join(motions, "【琳奈用】Catch Me If You Can 音乐.wav"), song("f"));
    put(
        join(downloads, "Catch Me If You Can.zip"),
        zipOf({
            "Catch Me If You Can/【琳奈用】Catch Me If You Can.vmd": vmd(30, 41),
            "Catch Me If You Can/琳奈_调整骨用.vmd": adjust,
            "Catch Me If You Can/表情.vmd": lip,
            "Catch Me If You Can/镜头.vmd": camera(41),
            "Catch Me If You Can/Catch Me If You Can.wav": song("f")
        })
    );
    // it has its camera and music: only a face file is wanted
    assert.deepEqual(lacking(join(motions, "【琳奈用】Catch Me If You Can.vmd"), motions), { camera: false, music: false, face: true });
    const r = recoverCompanions(library, [downloads]);
    assert.deepEqual(
        r.results.map((x) => [x.motion, x.camera, x.music, x.faces]),
        [["【琳奈用】Catch Me If You Can.vmd", null, null, ["【琳奈用】Catch Me If You Can 表情.vmd"]]]
    );
    assert.deepEqual(readFileSync(join(motions, "【琳奈用】Catch Me If You Can 表情.vmd")), lip);
    assert.deepEqual(
        namedCompanions(join(motions, "【琳奈用】Catch Me If You Can.vmd")).map((c) => c.kind),
        ["camera", "face", "audio"]
    );
    // the copied face file is not listed on its own; a second search has nothing to do
    assert.deepEqual(listFolder(library, "motion", "").files.map((e) => e.name), ["【琳奈用】Catch Me If You Can"]);
    const again = recoverCompanions(library, [downloads]);
    assert.equal(again.results.length, 0);
    assert.equal(again.complete, 1);
});
