/** Writes the synthetic test model (see make-test-model.mjs for what each option adds) */
export function makeTestModel(
    outPath: string,
    opts?: Partial<Record<"legs" | "solid" | "face" | "toes" | "lite" | "round" | "sheer" | "wings" | "chestRig" | "ikParents" | "ribbon", boolean>>
): void;
