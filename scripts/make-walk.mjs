// Makes her own walk (shared/walkMaker.ts) for a model and writes it as a VMD, for her walk folder (待机动作/走路/):
// worked out from the model's legs, heels, hips and arms, nothing taken from another motion. Prints how it came out.
//   node --experimental-strip-types --no-warnings scripts/make-walk.mjs <her .pmx> <out .vmd> [--set key=value ...]
// --set changes the design (GAME_WALK in shared/walkMaker.ts), e.g. --set step=0.32 --set heelLift=35
import { readFileSync } from "node:fs";
import { readPmxBones } from "../src/shared/pmxBones.ts";
import { GAME_WALK, makeWalk, walkBodyOf } from "../src/shared/walkMaker.ts";
import { makeTestVmd } from "./make-test-vmd.mjs";

const args = process.argv.slice(2);
const design = { ...GAME_WALK };
for (let i = args.indexOf("--set"); i >= 0; i = args.indexOf("--set")) {
    const [key, value] = (args.splice(i, 2)[1] ?? "").split("=");
    if (!(key in design) || !Number.isFinite(Number(value))) {
        console.error(`unknown setting ${key} (one of ${Object.keys(design).join(", ")})`);
        process.exit(2);
    }
    design[key] = Number(value);
}
const [pmxPath, outPath] = args;
if (!pmxPath || !outPath) {
    console.error("usage: node --experimental-strip-types --no-warnings scripts/make-walk.mjs <her .pmx> <out .vmd> [--set key=value ...]");
    process.exit(2);
}

const bones = readPmxBones(new Uint8Array(readFileSync(pmxPath)));
const body = walkBodyOf(bones);
if (!body) {
    console.error(`${pmxPath}: no legs (左足/右足, ひざ, 足首) to walk on`);
    process.exit(1);
}
const { legs, height } = body;
const made = makeWalk(body, design);
makeTestVmd(outPath, made.keys);
const r = made.report;
console.log(
    `wrote ${outPath}: ${made.frames + 1} frames, a stride ${made.cycle} frames (${((made.cycle / 2 / 30) * 1000).toFixed(0)} ms a step as made), ` +
        `${made.speed.toFixed(1)} units a second as made; her height ${height.toFixed(2)}, legs ${legs.map((l) => l.leg.toFixed(2)).join("/")}`
);
console.log(
    `  step ${r.step.toFixed(2)} (${(r.step / height).toFixed(3)} of her height), legs reach at most ${r.reach.toFixed(4)}, hips rise and fall ${r.bob.toFixed(2)} ` +
        `(${(r.bobShare * 100).toFixed(2)}% of her height), feet into the floor at most ${r.intoFloor.toFixed(3)}, ankle up to ${r.flick.toFixed(2)} behind her, ` +
        (Number.isNaN(r.stanceKnee) ? "her legs left to her IK" : `knees bent at most ${r.stanceKnee.toFixed(1)}° on the floor`)
);
