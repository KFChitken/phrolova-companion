// Byte ranges for the mmd-local:// protocol: a <video> (the study's moving backgrounds) asks for parts of a file
// to loop and seek, and plays a whole-file answer only once. Pure, so the tests can check it.

/** The part of a file a "Range: bytes=…" header asks for (inclusive), null for none, "bad" when it cannot be served */
export function parseRange(header: string | null | undefined, size: number): { start: number; end: number } | null | "bad" {
    if (!header) return null;
    const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
    if (!m || (m[1] === "" && m[2] === "")) return "bad";
    let start: number;
    let end: number;
    if (m[1] === "") {
        // the last N bytes
        const n = Number(m[2]);
        if (n <= 0) return "bad";
        start = Math.max(0, size - n);
        end = size - 1;
    } else {
        start = Number(m[1]);
        end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
    }
    if (start >= size || start > end) return "bad";
    return { start, end };
}

const TYPES: Record<string, string> = {
    mp4: "video/mp4",
    m4v: "video/mp4",
    mov: "video/quicktime",
    webm: "video/webm",
    mkv: "video/x-matroska",
    ogv: "video/ogg",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp"
};

/** A content type for the files the study shows (others are left to the default file loader) */
export function mediaType(path: string): string | null {
    const ext = /\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase();
    return ext ? (TYPES[ext] ?? null) : null;
}
