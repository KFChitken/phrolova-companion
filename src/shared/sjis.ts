// Shift_JIS encoding, which MMD's own files (VMD motions, VPD poses) use for bone and morph names.
// Browsers and Node only decode Shift_JIS, so the encoding table is built once by decoding every code.
// Characters Shift_JIS does not have (simplified Chinese such as 惊, emoji...) cannot be written: callers keep those
// names elsewhere (the workshop's .json sidecar).

let table: Map<string, number[]> | null = null;

function buildTable(): Map<string, number[]> {
    const map = new Map<string, number[]>();
    const decoder = new TextDecoder("shift_jis");
    const add = (bytes: number[]): void => {
        const ch = decoder.decode(new Uint8Array(bytes));
        // one character per code; the first code wins (NEC / IBM duplicates come later)
        if (ch.length === 0 || ch.includes("�") || [...ch].length !== 1 || map.has(ch)) return;
        map.set(ch, bytes);
    };
    for (let b = 0; b < 0x80; b++) add([b]);
    for (let b = 0xa1; b <= 0xdf; b++) add([b]); // half-width katakana
    for (let lead = 0x81; lead <= 0xfc; lead++) {
        if (lead > 0x9f && lead < 0xe0) continue;
        for (let trail = 0x40; trail <= 0xfc; trail++) {
            if (trail === 0x7f) continue;
            add([lead, trail]);
        }
    }
    return map;
}

/** The Shift_JIS bytes of a text, or null if a character has no Shift_JIS code */
export function encodeSjis(text: string): Uint8Array | null {
    table ??= buildTable();
    const out: number[] = [];
    for (const ch of text) {
        const bytes = table.get(ch);
        if (!bytes) return null;
        out.push(...bytes);
    }
    return Uint8Array.from(out);
}

/** Decode Shift_JIS bytes up to the first zero byte (MMD's fixed-size name fields are zero-padded) */
export function decodeSjis(bytes: Uint8Array): string {
    const end = bytes.indexOf(0);
    return new TextDecoder("shift_jis").decode(end < 0 ? bytes : bytes.subarray(0, end));
}

/**
 * A name in a fixed-size, zero-padded field. `ok` is false when the name cannot be stored faithfully: a character has
 * no Shift_JIS code, or the name is longer than the field (it is never cut in the middle of a character).
 */
export function sjisField(name: string, size: number): { bytes: Uint8Array; ok: boolean } {
    const field = new Uint8Array(size);
    const encoded = encodeSjis(name);
    if (!encoded) return { bytes: field, ok: false };
    if (encoded.length <= size) {
        field.set(encoded);
        return { bytes: field, ok: true };
    }
    return { bytes: field, ok: false };
}

/** Whether a name fits a fixed-size Shift_JIS field as it is */
export function fitsSjis(name: string, size: number): boolean {
    const encoded = encodeSjis(name);
    return !!encoded && encoded.length <= size;
}
