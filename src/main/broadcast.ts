import { BrowserWindow } from "electron";

/**
 * Sends a message to every open window.
 *
 * A window can outlive its page for a moment (its page closed first, e.g. from DevTools), and sending to it then
 * throws "Object has been destroyed". Such windows are skipped, and a send that fails anyway never throws into the
 * caller: a status broadcast happens in the middle of other work (stopping the voice service, saving settings) that
 * must not be cut short by a window going away.
 */
export function broadcast(channel: string, payload: unknown): void {
    for (const w of BrowserWindow.getAllWindows()) {
        if (w.isDestroyed() || w.webContents.isDestroyed()) continue;
        try {
            w.webContents.send(channel, payload);
        } catch {
            // the window is going away
        }
    }
}
