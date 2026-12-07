// Turns Mixamo motions (FBX) into MMD motions (VMD) fitted to one model, named the way the home looks for them.
//
//   node --experimental-strip-types tools/mixamo-to-vmd.ts --model <her .pmx> --out <folder> <file.fbx> …
//
// Which file becomes which clip goes by the Mixamo name (Walking.fbx → 走路.vmd, Stand To Sit.fbx → 坐下.vmd …,
// see MIXAMO_NAMES in src/shared/mixamo.ts). A lie-down with no get-up next to it also gives 起床.vmd (played
// backwards). A violin motion is cut into lifting the violin, playing (looping) and putting it down.
// Anything else becomes <name>.vmd, standing, for a "custom" point.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { inflateSync } from "node:zlib";

import { readAnimation } from "../src/shared/fbx.ts";
import { mixamoUse, raisedSpan, retargetMixamo, type RetargetOptions } from "../src/shared/mixamo.ts";
import { readPmxBones } from "../src/shared/pmxBones.ts";
import { writeVmd } from "../src/shared/vmd.ts";

const args = process.argv.slice(2);
const take = (flag: string): string | null => {
    const i = args.indexOf(flag);
    if (i < 0) return null;
    const v = args[i + 1] ?? null;
    args.splice(i, 2);
    return v;
};
const modelPath = take("--model");
const outDir = take("--out");
if (!modelPath || !outDir || !args.length) {
    console.error("用法：node --experimental-strip-types tools/mixamo-to-vmd.ts --model 她的模型.pmx --out 输出文件夹 动作1.fbx 动作2.fbx …");
    process.exit(1);
}

const skeleton = readPmxBones(new Uint8Array(readFileSync(modelPath)));
mkdirSync(outDir, { recursive: true });
const inflate = (d: Uint8Array): Uint8Array => new Uint8Array(inflateSync(d));

const files = args.map((path) => ({ path, use: mixamoUse(basename(path)) }));
const hasGetUp = files.some((f) => f.use === "getUp");

const NAMES: Record<string, string> = {
    walk: "走路",
    sitDown: "坐下",
    standUp: "起身",
    sitIdle: "坐着",
    lieDown: "躺下",
    lieIdle: "躺着",
    getUp: "起床",
    piano: "弹琴",
    idle: "站着"
};

function write(name: string, anim: ReturnType<typeof readAnimation>, opts: RetargetOptions): void {
    const r = retargetMixamo(anim, skeleton, opts);
    const { data, skipped } = writeVmd({ ...r.motion, modelName: "弗洛洛" });
    const out = join(outDir!, `${name}.vmd`);
    writeFileSync(out, data);
    const notes = [`${r.frames} 帧（${(r.frames / 30).toFixed(1)} 秒）`];
    if (r.speed !== undefined) notes.push(`走速 ${r.speed.toFixed(1)}/秒`);
    if (r.hipsHeight !== undefined) notes.push(`胯高 ${r.hipsHeight.toFixed(2)}`);
    if (skipped.length) notes.push(`名字太长没写进去：${skipped.join("、")}`);
    console.log(`  → ${name}.vmd：${notes.join("，")}`);
}

for (const f of files) {
    const anim = readAnimation(new Uint8Array(readFileSync(f.path)), inflate, 30);
    console.log(`${basename(f.path)}${f.use ? "" : "（不认识的名字，当成站着的自定义动作）"}`);
    switch (f.use) {
        case "walk":
            write(NAMES.walk!, anim, { placement: "walk" });
            break;
        case "sitDown":
            write(NAMES.sitDown!, anim, { placement: "seat", settledFrame: "last" });
            break;
        case "standUp":
            write(NAMES.standUp!, anim, { placement: "seat", settledFrame: "first" });
            break;
        case "sitIdle":
            write(NAMES.sitIdle!, anim, { placement: "seat", settledFrame: "first", loop: true });
            break;
        case "lieDown":
            write(NAMES.lieDown!, anim, { placement: "lie", settledFrame: "last" });
            if (!hasGetUp) write(NAMES.getUp!, anim, { placement: "lie", settledFrame: "first", reverse: true });
            break;
        case "lieIdle":
            write(NAMES.lieIdle!, anim, { placement: "lie", settledFrame: "last", loop: true });
            break;
        case "getUp":
            write(NAMES.getUp!, anim, { placement: "lie", settledFrame: "first" });
            break;
        case "piano":
            write(NAMES.piano!, anim, { placement: "seat", settledFrame: "first", loop: true });
            break;
        case "idle":
            write(NAMES.idle!, anim, { placement: "stand", loop: true });
            break;
        case "violin": {
            const span = raisedSpan(anim);
            if (!span) {
                write("拉小提琴", anim, { placement: "stand", loop: true });
                break;
            }
            const [a, b] = span;
            // Mixamo's violinist lets the violin droop toward her waist: hold it about level
            const level = 12;
            write("举起小提琴", anim, { placement: "stand", range: [0, a], anchorFrame: 0, levelLeftHand: level });
            write("拉小提琴", anim, { placement: "stand", range: [a, b], anchorFrame: 0, loop: true, levelLeftHand: level });
            write("放下小提琴", anim, { placement: "stand", range: [b, anim.frames - 1], anchorFrame: 0, levelLeftHand: level });
            break;
        }
        default:
            write(basename(f.path).replace(/\.[^.]+$/, ""), anim, { placement: "stand" });
    }
}
