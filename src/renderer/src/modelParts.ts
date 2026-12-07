// Hiding parts of the model: whole materials (mesh.isVisible) and the model's own switches (material morphs).
// While the "隐藏部件" window hovers a row, the matching part blinks so it is easy to tell which one it is.
import { cleanPartChoice, type PartChoice } from "../../shared/parts";
import type { Stage } from "./stage";

/** What blinks: a part (material key) or one of the model's switches */
export interface PartTarget {
    kind: "part" | "switch";
    name: string;
}

export interface PartsControl {
    apply(choice: PartChoice): void;
    blink(target: PartTarget | null): void;
    /** Current choice, for tests */
    readonly choice: PartChoice;
}

const BLINK_MS = 220;

export function attachParts(stage: Stage, initial: PartChoice): PartsControl {
    const switchNames = new Set(stage.parts.switches.map((s) => s.name));
    let hidden = new Set<string>();
    let switchesOn = new Set<string>();
    let selection: PartChoice["outfit"];
    let blinking: PartTarget | null = null;

    const showParts = (): void => {
        for (const [key, meshes] of stage.partMeshes) {
            const visible = blinking?.kind === "part" && blinking.name === key
                ? Math.floor(performance.now() / BLINK_MS) % 2 === 0
                : !hidden.has(key);
            // A fully transparent PMX material can still write depth and cut holes in the clothes behind it.
            for (const m of meshes) m.isVisible = visible && (m.material?.alpha ?? 1) > 0;
        }
    };

    const apply = (choice: PartChoice): void => {
        const saved = cleanPartChoice(stage.parts, choice);
        hidden = new Set(saved.hidden);
        switchesOn = new Set(saved.switchesOn);
        selection = saved.outfit;
        showParts();
    };
    apply(initial);
    stage.scene.onBeforeActiveMeshesEvaluationObservable.add(showParts);

    // Switch weights are written every frame: a model reset (e.g. after reloading physics) would clear them.
    // An idle motion that animates the same morph still wins, because it writes later in the frame.
    stage.scene.onBeforeRenderObservable.add(() => {
        const model = stage.model;
        const on = Math.floor(performance.now() / BLINK_MS) % 2 === 0;
        if (!model) return;
        for (const name of switchNames) {
            const weight = blinking?.kind === "switch" && blinking.name === name ? (on ? 1 : 0) : switchesOn.has(name) ? 1 : 0;
            model.morph.setMorphWeight(name, weight);
        }
    });

    return {
        apply,
        blink(target: PartTarget | null): void {
            const known = target && (target.kind === "switch" ? switchNames.has(target.name) : stage.partMeshes.has(target.name));
            blinking = known ? target : null;
            showParts();
        },
        get choice(): PartChoice {
            return { hidden: [...hidden], switchesOn: [...switchesOn], ...(selection ? { outfit: selection } : {}) };
        }
    };
}
