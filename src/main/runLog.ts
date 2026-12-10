// A log file of what the main process says (console.log / info / warn / error), plus what the pet window reports
// about falling and her idle motions, so that something that happened while no terminal was open (弗洛洛.app started
// at login, a twitch after waking the Mac) can be looked at afterwards: <userData>/logs/main.log, with the one before
// kept as main.log.1. Lines carry the local time.
import { createWriteStream, existsSync, mkdirSync, renameSync, statSync, type WriteStream } from "node:fs";
import { join } from "node:path";
import { format } from "node:util";

/** The log starts over (the old one kept as main.log.1) past this size */
const MAX_BYTES = 2 * 1024 * 1024;

export interface RunLog {
    readonly path: string;
    /** One line, without passing through the console */
    write(line: string): void;
}

const pad = (n: number, width = 2): string => String(n).padStart(width, "0");
/** Local time, e.g. 2026-12-10 02:24:15.123 */
export function stamp(d = new Date()): string {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

/** Start writing the log in `dir` and copy everything the console says into it */
export function startRunLog(dir: string): RunLog {
    const path = join(dir, "main.log");
    let stream: WriteStream | null = null;
    let bytes = 0;

    const open = (): void => {
        try {
            mkdirSync(dir, { recursive: true });
            bytes = existsSync(path) ? statSync(path).size : 0;
            if (bytes > MAX_BYTES) {
                renameSync(path, `${path}.1`);
                bytes = 0;
            }
            const s = createWriteStream(path, { flags: "a" });
            // a full disk or a folder that went away: stop logging, never stop her
            s.on("error", () => {
                if (stream === s) stream = null;
            });
            stream = s;
        } catch {
            stream = null;
        }
    };
    const write = (line: string): void => {
        if (!stream) return;
        const text = `${stamp()} ${line}\n`;
        stream.write(text);
        bytes += Buffer.byteLength(text);
        if (bytes > MAX_BYTES) {
            stream.end();
            stream = null;
            open();
        }
    };
    open();

    for (const level of ["log", "info", "warn", "error"] as const) {
        const original = console[level].bind(console);
        const tag = level === "warn" ? "WARN " : level === "error" ? "ERROR " : "";
        console[level] = (...args: unknown[]): void => {
            original(...args);
            try {
                write(tag + format(...args));
            } catch {
                // nothing to do: the console line went out
            }
        };
    }
    write(`---- started (pid ${process.pid}) ----`);
    return { path, write };
}
