// What a walking motion asks of her legs, frame by frame, as made and as fitted to her legs (shared/walk.ts
// fitStride): for finding out why a foot floats above the floor or sinks into it. Reads the two files only (nothing
// is launched, nothing written), the same way the pet prepares a walk: one stride cycle of a walk that travels, kept
// in place, then fitted. Straight lines between keys (the motion's curves left out), so a little rougher than she plays.
//   node --experimental-strip-types --no-warnings scripts/walk-tracks.mjs <her .pmx> <walk .vmd> [--every 2]
import { readFileSync } from "node:fs";
import {
  CENTER_BONES,
  keepInPlace,
  pinFollowers,
  ROOT_BONES,
  rootWander,
  WANDER_LIMIT,
} from "../src/shared/idle.ts";
import { readPmxBones } from "../src/shared/pmxBones.ts";
import { applyStride, fitStride, walkCycle } from "../src/shared/walk.ts";

const args = process.argv.slice(2);
const at = args.indexOf("--every");
const every = at >= 0 ? Math.max(1, Number(args.splice(at, 2)[1]) || 2) : 2;
const [pmxPath, vmdPath] = args;
if (!pmxPath || !vmdPath) {
  console.error(
    "usage: node --experimental-strip-types --no-warnings scripts/walk-tracks.mjs <her .pmx> <walk .vmd> [--every 2]",
  );
  process.exit(2);
}

// ---- her bones ----
const bones = readPmxBones(new Uint8Array(readFileSync(pmxPath)));
const byName = new Map(bones.map((b) => [b.name, b]));
const parentName = (b) =>
  b.parent >= 0 && bones[b.parent] ? bones[b.parent].name : null;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const legs = ["左", "右"].flatMap((side) => {
  const hip = byName.get(side + "足");
  const knee = byName.get(side + "ひざ");
  const ankle = byName.get(side + "足首");
  if (!hip || !knee || !ankle) return [];
  return [
    {
      side,
      hip: hip.pos,
      ankle: ankle.pos,
      leg: dist(hip.pos, knee.pos) + dist(knee.pos, ankle.pos),
    },
  ];
});
const height = Math.max(...bones.map((b) => b.pos[1]));
console.log(
  `her bones: ${bones.length}; legs ${legs.map((l) => `${l.side} ${l.leg.toFixed(2)} (hip y ${l.hip[1].toFixed(2)} z ${l.hip[2].toFixed(2)}, ankle y ${l.ankle[1].toFixed(2)} z ${l.ankle[2].toFixed(2)})`).join("; ")}`,
);
for (const n of [
  "全ての親",
  "センター",
  "グルーブ",
  "腰",
  "下半身",
  "左足IK親",
  "左足ＩＫ",
  "左つま先ＩＫ",
  "左足首",
  "左つま先",
  "左足先EX",
]) {
  const b = byName.get(n);
  if (b)
    console.log(
      `  ${n}: parent ${parentName(b)}, at ${b.pos.map((v) => v.toFixed(3)).join(", ")}${b.ik ? `, IK target ${bones[b.ik.target]?.name} links ${b.ik.links.map((i) => bones[i]?.name).join("/")}` : ""}`,
    );
}

// ---- the motion ----
const vmd = readFileSync(vmdPath);
const sjis = new TextDecoder("shift_jis");
const nameAt = (off, len) => {
  const raw = vmd.subarray(off, off + len);
  const end = raw.indexOf(0);
  return sjis.decode(end >= 0 ? raw.subarray(0, end) : raw);
};
let pos = 30 + 20;
const count = vmd.readUInt32LE(pos);
pos += 4;
/** name → keys [{ f, p: [x,y,z], q: [x,y,z,w] }] */
const keys = new Map();
for (let i = 0; i < count; i++) {
  const name = nameAt(pos, 15);
  const f = vmd.readUInt32LE(pos + 15);
  const p = [0, 1, 2].map((k) => vmd.readFloatLE(pos + 19 + 4 * k));
  const q = [0, 1, 2, 3].map((k) => vmd.readFloatLE(pos + 31 + 4 * k));
  pos += 111;
  if (!keys.has(name)) keys.set(name, []);
  keys.get(name).push({ f, p, q });
}
for (const k of keys.values()) k.sort((a, b) => a.f - b.f);
const angle = (q) =>
  (2 * Math.acos(Math.min(1, Math.abs(q[3]))) * 180) / Math.PI;
const pitch = (q) =>
  (Math.atan2(
    2 * (q[3] * q[0] + q[1] * q[2]),
    1 - 2 * (q[0] * q[0] + q[1] * q[1]),
  ) *
    180) /
  Math.PI;
console.log(
  `\nmotion: ${count} bone keys, ${keys.size} bones, frames ${Math.min(...[...keys.values()].map((k) => k[0].f))}–${Math.max(...[...keys.values()].map((k) => k[k.length - 1].f))}`,
);
const legBones = [...keys.keys()].filter((n) =>
  /全ての親|センター|グルーブ|腰|下半身|足|ひざ|つま先|IK|ＩＫ/.test(n),
);
for (const n of legBones) {
  const k = keys.get(n);
  const range = [0, 1, 2].map(
    (a) =>
      `${Math.min(...k.map((x) => x.p[a])).toFixed(2)}..${Math.max(...k.map((x) => x.p[a])).toFixed(2)}`,
  );
  console.log(
    `  ${n}: ${k.length} keys; x ${range[0]} y ${range[1]} z ${range[2]}; turns up to ${Math.max(...k.map((x) => angle(x.q))).toFixed(1)}° (pitch ${Math.min(...k.map((x) => pitch(x.q))).toFixed(1)}..${Math.max(...k.map((x) => pitch(x.q))).toFixed(1)}°)`,
  );
}

// ---- prepared as the pet does ----
const tracks = [...keys.entries()].map(([name, k]) => ({
  name,
  frameNumbers: Uint32Array.from(k.map((x) => x.f)),
  positions: Float32Array.from(k.flatMap((x) => x.p)),
}));
const made = new Map(
  tracks.map((t) => [
    t.name,
    { ...t, positions: Float32Array.from(t.positions) },
  ]),
);
const wander = rootWander(tracks);
const cycle = wander > WANDER_LIMIT * height ? walkCycle(tracks) : null;
if (wander > WANDER_LIMIT * height) {
  const keyed = new Set(tracks.map((t) => t.name));
  const followers = pinFollowers(
    bones.map((b) => ({ name: b.name, parent: parentName(b) })),
    keyed,
  );
  keepInPlace(tracks, followers);
  console.log(
    `\nit walks off ${wander.toFixed(1)}: kept in place (followers ${[...followers].join(", ")}), cycle ${cycle ? `${cycle.from}–${cycle.to}, ${cycle.unitsPerSec.toFixed(1)}/s` : "none"}`,
  );
} else console.log(`\nit stays in place (wanders ${wander.toFixed(2)})`);
const kept = new Map(
  tracks.map((t) => [
    t.name,
    { ...t, positions: Float32Array.from(t.positions) },
  ]),
);
const fit = fitStride(tracks, legs, cycle);
if (!fit) {
  console.log("no foot IK keys: nothing to fit");
  process.exit(0);
}
applyStride(tracks, fit);
console.log(
  `fitted: reach ${fit.before.toFixed(3)} → ${fit.after.toFixed(3)}, steps ×${fit.scale.toFixed(2)}, hips lower ${fit.drop.toFixed(2)}, sweep ${fit.sweep?.toFixed(1) ?? "?"}/s`,
);
for (const [side, l] of Object.entries(fit.legs))
  console.log(
    `  ${side}: middle z ${l.middle.toFixed(2)}, raised ${l.raise.toFixed(2)}, heel ${l.heel.toFixed(2)}`,
  );

// ---- frame by frame ----
const after = new Map(tracks.map((t) => [t.name, t]));
const point = (t, frame) => {
  if (!t || !t.frameNumbers.length) return [0, 0, 0];
  const f = t.frameNumbers;
  const n = f.length;
  const p = (i) => [
    t.positions[i * 3],
    t.positions[i * 3 + 1],
    t.positions[i * 3 + 2],
  ];
  if (frame <= f[0]) return p(0);
  if (frame >= f[n - 1]) return p(n - 1);
  let i = 1;
  while (i < n && f[i] < frame) i++;
  const k = (frame - f[i - 1]) / Math.max(1, f[i] - f[i - 1]);
  const a = p(i - 1);
  const b = p(i);
  return [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ];
};
const rotAt = (name, frame) => {
  const k = keys.get(name);
  if (!k) return 0;
  let best = k[0];
  for (const x of k) if (x.f <= frame) best = x;
  return pitch(best.q);
};
const from =
  cycle?.from ??
  Math.min(...["左足ＩＫ", "右足ＩＫ"].map((n) => keys.get(n)?.[0]?.f ?? 0));
const to =
  cycle?.to ??
  Math.max(
    ...["左足ＩＫ", "右足ＩＫ"].map((n) => {
      const k = keys.get(n);
      return k ? k[k.length - 1].f : 0;
    }),
  );
const centreY = (m, f) =>
  CENTER_BONES.reduce((y, n) => y + point(m.get(n), f)[1], 0) +
  ROOT_BONES.reduce((y, n) => y + point(m.get(n), f)[1], 0);
for (const leg of legs) {
  const s = leg.side;
  console.log(
    `\n${s}脚 frames ${from}–${to}. y/z are offsets from her rest ankle (z: + is behind her); reach = hip→IK target over her leg`,
  );
  console.log(
    "frame | made: y z | kept: z | fitted: y z reach | 足IK親 y z | つま先ＩＫ y z | centre y (made→fitted) | pitch: 全ての親 センター 下半身 足ＩＫ",
  );
  for (let f = from; f <= to; f += every) {
    const m = point(made.get(`${s}足ＩＫ`), f);
    const k = point(kept.get(`${s}足ＩＫ`), f);
    const a = point(after.get(`${s}足ＩＫ`), f);
    const par = point(made.get(`${s}足IK親`), f);
    const toe = point(made.get(`${s}つま先ＩＫ`), f);
    const hipY = leg.hip[1] + centreY(after, f);
    const target = [
      leg.ankle[0] + a[0] + par[0],
      leg.ankle[1] + a[1] + par[1],
      leg.ankle[2] + a[2] + par[2],
    ];
    const reach =
      Math.hypot(
        target[0] - leg.hip[0],
        target[1] - hipY,
        target[2] - leg.hip[2],
      ) / leg.leg;
    console.log(
      [
        f,
        `${m[1].toFixed(2)} ${m[2].toFixed(2)}`,
        k[2].toFixed(2),
        `${a[1].toFixed(2)} ${a[2].toFixed(2)} ${reach.toFixed(3)}`,
        `${par[1].toFixed(2)} ${par[2].toFixed(2)}`,
        `${toe[1].toFixed(2)} ${toe[2].toFixed(2)}`,
        `${centreY(made, f).toFixed(2)}→${centreY(after, f).toFixed(2)}`,
        [
          rotAt("全ての親", f),
          rotAt("センター", f),
          rotAt("下半身", f),
          rotAt(`${s}足ＩＫ`, f),
        ]
          .map((v) => v.toFixed(0))
          .join(" "),
      ].join(" | "),
    );
  }
}
