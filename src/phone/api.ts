// Talking to the phone service on the Mac: the saved token, JSON requests, and the event stream.
// EventSource can't send the token in a header, so the stream is read with fetch.
import { type PairResponse, type PhoneEvent, splitSse } from "../shared/phone";

const TOKEN_KEY = "phrolova.phone.token";
const DEVICE_KEY = "phrolova.phone.device";

export const auth = {
    token: (): string | null => localStorage.getItem(TOKEN_KEY),
    device: (): string => localStorage.getItem(DEVICE_KEY) ?? "",
    save(r: PairResponse): void {
        localStorage.setItem(TOKEN_KEY, r.token);
        localStorage.setItem(DEVICE_KEY, r.device);
    },
    clear(): void {
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(DEVICE_KEY);
    }
};

export class ApiError extends Error {
    constructor(
        readonly status: number,
        readonly code: string
    ) {
        super(`${status} ${code}`);
    }
}

/** A JSON request; network trouble comes out as ApiError(0, "offline") */
export async function api<T>(path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    const token = auth.token();
    if (token) headers["Authorization"] = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let res: Response;
    try {
        res = await fetch(path, {
            method: body === undefined ? "GET" : "POST",
            headers,
            body: body === undefined ? undefined : JSON.stringify(body),
            cache: "no-store",
            signal: AbortSignal.timeout(15_000)
        });
    } catch {
        throw new ApiError(0, "offline");
    }
    if (!res.ok) {
        let code = "";
        try {
            code = ((await res.json()) as { error?: string }).error ?? "";
        } catch {
            // Tailscale's own error page when the app on the Mac isn't running
        }
        throw new ApiError(res.status, code);
    }
    return (await res.json()) as T;
}

export interface StreamHandlers {
    /** The Mac answered: the stream is open */
    onOpen: () => void;
    /** Anything arrived (events or the keep-alive ping) */
    onData: () => void;
    onEvent: (e: PhoneEvent) => void;
}

/** Reads /api/events until it ends or `signal` aborts; throws ApiError when it can't open */
export async function readEvents(signal: AbortSignal, h: StreamHandlers): Promise<void> {
    let res: Response;
    try {
        res = await fetch("/api/events", { headers: { Authorization: `Bearer ${auth.token() ?? ""}` }, cache: "no-store", signal });
    } catch {
        throw new ApiError(0, "offline");
    }
    if (!res.ok || !res.body) throw new ApiError(res.status, res.status === 401 ? "unauthorized" : "unavailable");
    h.onOpen();
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let rest = "";
    try {
        for (;;) {
            const { value, done } = await reader.read();
            if (done) return;
            h.onData();
            const parsed = splitSse(rest + decoder.decode(value, { stream: true }));
            rest = parsed.rest;
            for (const data of parsed.data) {
                try {
                    h.onEvent(JSON.parse(data) as PhoneEvent);
                } catch (err) {
                    console.warn("[phone] bad event", err);
                }
            }
        }
    } catch {
        // dropped (screen locked, network changed, aborted): the caller reconnects
    } finally {
        reader.releaseLock();
    }
}
