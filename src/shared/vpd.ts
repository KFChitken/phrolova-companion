// MMD pose files (.vpd): Shift_JIS text listing each bone's offset and rotation, then morph weights.
//
//   Vocaloid Pose Data file
//
//   モデル名.osm;		// parent file
//   2;				// bone count
//
//   Bone0{センター
//     0.000000,-1.500000,0.000000;		// trans x,y,z
//     0.000000,0.000000,0.000000,1.000000;		// Quaternion x,y,z,w
//   }
//
//   Morph0{まばたき
//     1.000000;
//   }
//
// Names Shift_JIS cannot hold are left out and reported. Reading is left to babylon-mmd's VpdReader.

import type { PoseData } from "./pose.ts";
import { encodeSjis } from "./sjis.ts";

const num = (v: number): string => (Object.is(v, -0) ? 0 : v).toFixed(6);

export function vpdText(pose: PoseData, modelName: string): { text: string; skipped: string[] } {
    const skipped: string[] = [];
    const ok = (name: string): boolean => {
        // a name on its own line: no line breaks or braces, and it must be encodable
        const good = !!name && !/[\r\n{}]/.test(name) && encodeSjis(name) !== null;
        if (!good) skipped.push(name);
        return good;
    };
    const bones = Object.entries(pose.bones).filter(([name]) => ok(name));
    const morphs = Object.entries(pose.morphs).filter(([name, w]) => w !== 0 && ok(name));
    const osm = (encodeSjis(modelName) !== null ? modelName : "model").replace(/[;\r\n]/g, "") + ".osm";
    const lines = ["Vocaloid Pose Data file", "", `${osm};\t\t// 親ファイル名`, `${bones.length};\t\t\t\t// 総ポーズボーン数`, ""];
    bones.forEach(([name, b], i) => {
        const t = b.t ?? [0, 0, 0];
        lines.push(
            `Bone${i}{${name}`,
            `  ${t.map(num).join(",")};\t\t\t\t// trans x,y,z`,
            `  ${b.r.map(num).join(",")};\t\t// Quaternion x,y,z,w`,
            "}",
            ""
        );
    });
    morphs.forEach(([name, w], i) => {
        lines.push(`Morph${i}{${name}`, `  ${num(w)};`, "}", "");
    });
    return { text: lines.join("\r\n"), skipped };
}

export function writeVpd(pose: PoseData, modelName: string): { data: Uint8Array; skipped: string[] } {
    const { text, skipped } = vpdText(pose, modelName);
    return { data: encodeSjis(text) ?? new Uint8Array(0), skipped };
}
