// Her side locks follow her head, not the physics.
//
// 弗洛洛's side locks (左/右Shair_* in her official model and the LUNA edit, the strands beside her cheeks) are short
// and close to her face. When she looks up (at the view from the deck, say) the physics swings them back a centimetre
// and folds their front strands under the rest, so they end in one straight edge across her cheek, as if cut there.
// Held to her head they keep the fan of strands they were modelled with. Breeze chose the fan over the sway
// (2026-12-14). Her bangs keep their physics; other models are left as they are.
//
// Pure functions only (no Electron / Babylon), so the Node test runner can load this file directly.

const SIDE_LOCK = /^(左|右)Shair_/;

/** Makes her side-lock bodies follow their bones, before the physics is built. Returns how many it changed */
export function pinSideLocks(metadata: { readonly rigidBodies: readonly { readonly name: string; readonly physicsMode: number }[] }): number {
    let n = 0;
    for (const body of metadata.rigidBodies as readonly { name: string; physicsMode: number }[]) {
        if (body.physicsMode === 0 || !SIDE_LOCK.test(body.name)) continue;
        body.physicsMode = 0;
        n++;
    }
    return n;
}
