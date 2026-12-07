/// <reference types="electron-vite/node" />

// Vite's "?raw" imports: the file's text as a string
declare module "*?raw" {
    const text: string;
    export default text;
}

interface ImportMeta {
    /** Vite: every file matching the pattern, read at build time (eager), keyed by path */
    glob<T = unknown>(pattern: string, options: { query?: string; import?: string; eager: true }): Record<string, T>;
}
