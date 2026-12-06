// Hiding parts of the model: whole materials (mesh.isVisible) and the model's own switches (material morphs).
// While the "隐藏部件" window hovers a row, the matching part blinks so it is easy to tell which one it is.
import type { PartChoice } from "../../shared/parts";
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
    let blinking: PartTarget | null = null;

    const showParts = (): void => {
        for (const [key, meshes] of stage.partMeshes) {
            const visible = !hidden.has(key);
            for (const m of meshes) m.isVisible = visible;
        }
    };

    const apply = (choice: PartChoice): void => {
        hidden = new Set(choice.hidden.filter((k) => stage.partMeshes.has(k)));
        switchesOn = new Set(choice.switchesOn.filter((n) => switchNames.has(n)));
        showParts();
    };
    apply(initial);

    // Switch weights are written every frame: a model reset (e.g. after reloading physics) would clear them.
    // An idle motion that animates the same morph still wins, because it writes later in the frame.
    stage.scene.onBeforeRenderObservable.add(() => {
        const model = stage.model;
        const on = Math.floor(performance.now() / BLINK_MS) % 2 === 0;
        if (blinking?.kind === "part") {
            for (const m of stage.partMeshes.get(blinking.name) ?? []) m.isVisible = on;
        }
        if (!model) return;
        for (const name of switchNames) {
            const weight = blinking?.kind === "switch" && blinking.name === name ? (on ? 1 : 0) : switchesOn.has(name) ? 1 : 0;
            model.morph.setMorphWeight(name, weight);
        }
    });

    return {
        apply,
        blink(target: PartTarget | null): void {
            // put back whatever was blinking before
            showParts();
            const known = target && (target.kind === "switch" ? switchNames.has(target.name) : stage.partMeshes.has(target.name));
            blinking = known ? target : null;
        },
        get choice(): PartChoice {
            return { hidden: [...hidden], switchesOn: [...switchesOn] };
        }
    };
}
