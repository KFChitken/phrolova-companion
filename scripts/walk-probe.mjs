// What her legs do while she walks, with her real model and a walking motion: for checking why a foot leaves the
// floor (the leg can't reach where the motion puts the foot, or the motion lifts it) and how far the skirt swings
// out past the room her window keeps for her.
//   node scripts/walk-probe.mjs <her .pmx> <走路.vmd> [--seconds 4] [--ik <iterations>]
// --ik: her leg IK solves this many times a frame instead of what the pet sets (LEG_IK_ITERATIONS in stage.ts), to see
// how near straight her leg then reaches its target.
// Builds nothing: run `npm run build` first. Uses a throwaway settings folder (your own is not touched); if her own
// app is running, both of her are on the screen for a few seconds. Prints, in her own space (her height = body):
//   per foot, through the steps: how far the hip is from where the motion puts the ankle, as a share of her leg
//   (over 1 = out of reach), how far the ankle ends up from it, and how high ankle and toe are above where they stand
//   and how far the skirt reaches from the axis she turns around, against the room her window keeps (radius)
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const at = args.indexOf("--seconds");
const seconds = at >= 0 ? Number(args.splice(at, 2)[1]) || 4 : 4;
const ikAt = args.indexOf("--ik");
const ikIterations = ikAt >= 0 ? Number(args.splice(ikAt, 2)[1]) || 0 : 0;
const [model, walkVmd] = args.map((a) => resolve(a));
if (!model || !walkVmd || !existsSync(model) || !existsSync(walkVmd)) {
  console.error(
    "usage: node scripts/walk-probe.mjs <her .pmx> <走路.vmd> [--seconds 4] [--ik <iterations>]",
  );
  process.exit(2);
}

const require = createRequire(import.meta.url);
const { _electron: electron } = require("playwright");
const electronPath = require("electron");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const work = mkdtempSync(join(tmpdir(), "phrolova-walk-probe-"));
const userData = join(work, "userData");
const idleDir = join(work, "待机动作");
mkdirSync(userData, { recursive: true });
mkdirSync(join(idleDir, "走路"), { recursive: true });
copyFileSync(walkVmd, join(idleDir, "走路", "走路.vmd"));
writeFileSync(
  join(userData, "config.json"),
  JSON.stringify(
    {
      models: [{ name: basename(model, ".pmx"), path: model }],
      currentModel: model,
      rotation: 0,
    },
    null,
    2,
  ),
);

const app = await electron.launch({
  executablePath: electronPath,
  args: process.platform === "linux" ? ["--no-sandbox", root] : [root],
  env: {
    ...process.env,
    PHROLOVA_DEBUG: "1",
    PHROLOVA_FAKE_CHAT: "1",
    PHROLOVA_USER_DATA: userData,
    PHROLOVA_IDLE_DIR: idleDir,
    // without a GPU (a test machine)
    ...(process.platform === "linux" ? { PHROLOVA_SOFTWARE_GL: "1" } : {}),
  },
  timeout: 60_000,
});
try {
  const pet = await app.firstWindow();
  pet.on("console", (m) => {
    if (
      m.text().includes("[待机] 走路") ||
      m.text().includes("腿的 IK") ||
      m.type() === "error"
    )
      console.log(m.text());
  });
  await pet.waitForFunction(() => !!window.__phrolova?.stage?.model, null, {
    timeout: 90_000,
  });
  const h = (fn, a) =>
    app.evaluate(
      (_e, [body, arg]) =>
        new Function("h", "a", body)(globalThis.__phrolovaMain, arg),
      [fn, a],
    );
  const until = async (test, ms) => {
    for (let t = 0; t < ms; t += 100) {
      if (await test()) return true;
      await sleep(100);
    }
    return false;
  };
  await until(
    async () => (await h("return h.walk.perch()")) === "ground",
    15_000,
  );
  // her leg IK as her model sets it (and as --ik changes it)
  const ik = await pet.evaluate(
    ([n]) => {
      const model = window.__phrolova.stage.model;
      const deg = (a) => ((a * 180) / Math.PI).toFixed(1);
      return ["左足ＩＫ", "右足ＩＫ"].map((name) => {
        const solver = model.runtimeBones.find((b) => b.name === name)?.ikSolver;
        if (!solver) return `${name}: no IK`;
        const was = solver.iteration;
        if (n > 0) solver.iteration = n;
        const links = solver._ikChains
          .map(
            (c) =>
              c.bone.name +
              (c.minimumAngle
                ? ` (x ${deg(c.minimumAngle.x)}…${deg(c.maximumAngle.x)}°)`
                : ""),
          )
          .join(", ");
        return `${name}: ${was} times a frame${n > 0 ? ` → ${solver.iteration}` : ""}, up to ${deg(solver.limitAngle)}° a time; ${links}`;
      });
    },
    [ikIterations],
  );
  for (const line of ik) console.log(line);
  await h("h.walk.setEnv(a)", {
    idleSec: 30,
    quiet: false,
    hour: 15,
    fullScreen: false,
  });
  await h("h.walk.set(a)", { stroll: "off" });
  await sleep(2500);
  // the room her window keeps for her, as she measured herself standing (saved with her settings)
  await sleep(5000);
  const { readFileSync } = await import("node:fs");
  const radius =
    JSON.parse(readFileSync(join(userData, "config.json"), "utf8"))
      .modelExtents?.[model] ?? null;

  // standing: where ankles and toes rest, and how far she reaches
  const probe = `
        const p = window.__phrolova, stage = p.stage, model = stage.model, mesh = stage.mesh;
        const find = (...names) => { for (const n of names) { const b = model.runtimeBones.find((x) => x.name === n); if (b) return b; } return null; };
        const v = mesh.position.clone();
        // a bone's world translation is in her own space (the model's, whatever the window turns her to)
        const own = (b) => {
            b.getWorldTranslationToRef(v);
            return [v.x, v.y, v.z];
        };
        const rest = (b) => { const t = b.linkedBone.getAbsoluteInverseBindMatrix().clone().invert().getTranslation(); return [t.x, t.y, t.z]; };
        const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
        const sides = ["左", "右"].map((s) => ({
            s, hip: find(s + "足"), knee: find(s + "ひざ"), ankle: find(s + "足首"), toe: find(s + "つま先", s + "足先EX"), ik: find(s + "足ＩＫ"), toeIk: find(s + "つま先ＩＫ")
        })).filter((x) => x.hip && x.knee && x.ankle && x.ik);
        const head = find("頭");
        const body = head ? rest(head)[1] * 1.13 : 1;
    `;
  const standing = await pet.evaluate(`(() => { ${probe}
        return { body, sides: sides.map((x) => ({ s: x.s, leg: d(rest(x.hip), rest(x.knee)) + d(rest(x.knee), rest(x.ankle)), ankle: own(x.ankle), toe: x.toe ? own(x.toe) : null, toeIk: !!x.toeIk })),
            reach: p.measure() };
    })()`);
  console.log(
    `her height ${standing.body.toFixed(2)}; legs ${standing.sides.map((x) => `${x.s} ${x.leg.toFixed(2)}${x.toeIk ? "" : "（没有つま先ＩＫ）"}`).join(", ")}`,
  );
  console.log(
    `the room her window keeps: radius ${radius?.radius?.toFixed(2)} (standing now: ${standing.reach?.radius?.toFixed(2)})`,
  );

  await h("return h.walk.menuClick(false, '走到另一边')");
  await until(async () => !!(await h("return h.walk.state()"))?.walking, 5000);
  await sleep(800);
  const samples = await pet.evaluate(`new Promise((done) => { ${probe}
        const out = [];
        const t0 = performance.now();
        const tick = () => {
            const row = { t: performance.now() - t0, legs: sides.map((x) => {
                const hip = own(x.hip), ankle = own(x.ankle), target = own(x.ik);
                return { s: x.s, hip, ankle, target, toe: x.toe ? own(x.toe) : null };
            }), reach: out.length % 8 === 0 ? p.measure()?.radius ?? null : null };
            out.push(row);
            if (performance.now() - t0 < ${seconds * 1000}) requestAnimationFrame(tick);
            else done(out);
        };
        requestAnimationFrame(tick);
    })`);
  const reaches = samples
    .map((r) => r.reach)
    .filter((r) => typeof r === "number");
  console.log(
    `while walking she reaches up to ${Math.max(...reaches).toFixed(2)} from the axis she turns around (her window keeps ${radius?.radius?.toFixed(2)})`,
  );
  const fmt = (n) => (n >= 0 ? " " : "") + n.toFixed(2);
  // which way is back: the way a foot on the floor moves (the walk is in place, the floor goes by under her)
  let drift = 0;
  for (let i = 1; i < samples.length; i++)
    for (const l of samples[i].legs) {
      const side = standing.sides.find((x) => x.s === l.s);
      const prev = samples[i - 1].legs.find((x) => x.s === l.s);
      if (
        side &&
        prev &&
        Math.abs(l.ankle[1] - side.ankle[1]) < 0.005 * side.leg &&
        Math.abs(prev.ankle[1] - side.ankle[1]) < 0.005 * side.leg
      )
        drift += l.ankle[2] - prev.ankle[2];
    }
  const back = drift >= 0 ? 1 : -1;
  for (const side of standing.sides) {
    const rows = samples.map((r) => ({
      t: r.t,
      ...r.legs.find((l) => l.s === side.s),
    }));
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    let worst = { reach: 0, miss: 0, toeUp: -1e9, ankleUp: -1e9 };
    console.log(
      `\n${side.s}脚 (leg ${side.leg.toFixed(2)}): t ms | behind hip | reach/leg | ankle off target | ankle up | toe up`,
    );
    rows.forEach((r, i) => {
      const reach = dist(r.hip, r.target) / side.leg;
      const miss = dist(r.ankle, r.target);
      const ankleUp = r.ankle[1] - side.ankle[1];
      const toeUp = r.toe && side.toe ? r.toe[1] - side.toe[1] : NaN;
      const behind = (r.ankle[2] - r.hip[2]) * back;
      worst = {
        reach: Math.max(worst.reach, reach),
        miss: Math.max(worst.miss, miss),
        toeUp: Math.max(worst.toeUp, toeUp),
        ankleUp: Math.max(worst.ankleUp, ankleUp),
      };
      if (i % 3 === 0)
        console.log(
          `${r.t.toFixed(0).padStart(5)} | ${fmt(behind)} | ${reach.toFixed(3)} | ${miss.toFixed(3)} | ${fmt(ankleUp)} | ${Number.isNaN(toeUp) ? "  -" : fmt(toeUp)}`,
        );
    });
    console.log(
      `${side.s}脚 worst: reach ${worst.reach.toFixed(3)} of her leg, ankle up to ${worst.miss.toFixed(3)} from its target, ankle up ${worst.ankleUp.toFixed(2)}, toe up ${worst.toeUp.toFixed(2)}`,
    );
  }
} finally {
  await app.close().catch(() => undefined);
  rmSync(work, { recursive: true, force: true });
}
