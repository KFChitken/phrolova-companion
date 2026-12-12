// Makes her own walk (shared/walkMaker.ts) for a model and writes it as a VMD, for her walk folder (待机动作/走路/):
// worked out from the model's legs, heels, hips and arms, nothing taken from another motion. Prints how it came out.
//   node --experimental-strip-types --no-warnings scripts/make-walk.mjs <her .pmx> <out .vmd> [--set key=value ...]
// --set changes the design (GAME_WALK in shared/walkMaker.ts), e.g. --set step=0.32 --set heelLift=35
import { readFileSync } from "node:fs";
import { readPmxBones } from "../src/shared/pmxBones.ts";
import { GAME_WALK, makeWalk } from "../src/shared/walkMaker.ts";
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
const byName = new Map(bones.map((b) => [b.name, b]));
const at = (name) => byName.get(name)?.pos;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const legs = ["左", "右"].flatMap((side) => {
    const [hip, knee, ankle, toe] = ["足", "ひざ", "足首", "つま先"].map((n) => at(side + n));
    if (!hip || !knee || !ankle) return [];
    return [{ side, hip, knee, ankle, ...(toe ? { toe } : {}), leg: dist(hip, knee) + dist(knee, ankle) }];
});
const arms = ["左", "右"].flatMap((side) => {
    const [arm, elbow, wrist] = [at(side + "腕"), at(side + "ひじ") ?? at(side + "肘"), at(side + "手首")];
    return arm && elbow ? [{ side, arm, elbow, ...(wrist ? { wrist } : {}) }] : [];
});
// her height: the top of her head (頭先 when the model has it; most models keep no bone above it but eye controls)
const height = at("頭先")?.[1] ?? Math.max(...bones.filter((b) => !/目/.test(b.name)).map((b) => b.pos[1]));
const pelvis = at("下半身") ?? at("センター") ?? [0, legs[0]?.hip[1] ?? 10, 0];
const made = makeWalk({ legs, pelvis, height, arms, bones: new Set(bones.map((b) => b.name)) }, design);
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
