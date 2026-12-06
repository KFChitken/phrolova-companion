// Recording a global shortcut in the settings window, in Electron's accelerator syntax.

export type KeyLike = Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "code">;

/** Turns a key press into an Electron accelerator ("Alt+Space"); null while only modifiers are held */
export function acceleratorFrom(e: KeyLike, isMac: boolean): string | null {
    const mods: string[] = [];
    if (e.ctrlKey) mods.push("Control");
    if (e.metaKey) mods.push(isMac ? "Command" : "Super");
    if (e.altKey) mods.push("Alt");
    if (e.shiftKey) mods.push("Shift");
    const code = e.code;
    let key: string | null = null;
    if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
    else if (/^Digit\d$/.test(code)) key = code.slice(5);
    else if (/^F\d{1,2}$/.test(code)) key = code;
    else
        key =
            {
                Space: "Space",
                Enter: "Return",
                Backquote: "`",
                Minus: "-",
                Equal: "=",
                BracketLeft: "[",
                BracketRight: "]",
                Semicolon: ";",
                Quote: "'",
                Comma: ",",
                Period: ".",
                Slash: "/",
                Backslash: "\\",
                ArrowUp: "Up",
                ArrowDown: "Down",
                ArrowLeft: "Left",
                ArrowRight: "Right"
            }[code] ?? null;
    if (!key) return null;
    // Without a modifier only function keys make sense as a global shortcut
    if (mods.length === 0 && !/^F\d/.test(key)) return null;
    return [...mods, key].join("+");
}

export function prettyHotkey(accel: string, isMac: boolean): string {
    if (!accel) return "（未设置）";
    if (!isMac) return accel;
    return accel
        .replace(/Command\+?/g, "⌘")
        .replace(/Control\+?/g, "⌃")
        .replace(/Alt\+?/g, "⌥")
        .replace(/Shift\+?/g, "⇧")
        .replace("Space", "空格");
}
