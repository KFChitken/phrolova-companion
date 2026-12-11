// The 「声音」 submenu of the right-click menu.
import { shell } from "electron";

import { VOICE_LANGUAGES, VOLUME_PRESETS, type VoiceDevice, type VoiceSettings } from "../../shared/voice";
import { listenLabel, statusLabel } from "./command";
import type { VoiceService } from "./service";

/** "Alt+Shift+Space" → "⌥⇧Space" on a Mac (menus are read, not typed) */
function prettyAccelerator(accel: string): string {
    if (process.platform !== "darwin") return accel;
    const map: Record<string, string> = { Alt: "⌥", Option: "⌥", Shift: "⇧", Control: "⌃", Ctrl: "⌃", Command: "⌘", Cmd: "⌘", CommandOrControl: "⌘", CmdOrCtrl: "⌘", Space: "空格" };
    return accel
        .split("+")
        .map((k) => map[k] ?? k)
        .join("");
}

export function voiceMenu(
    service: VoiceService,
    settings: VoiceSettings,
    update: (change: Partial<VoiceSettings>) => void,
    /** 「常开耳朵」 can be switched on (his voiceprint is recorded) */
    earsAllowed = false
): Electron.MenuItemConstructorOptions[] {
    const status = service.status();
    const devices: { id: VoiceDevice; label: string }[] = [
        { id: "cpu", label: "CPU（默认）" },
        { id: "mps", label: "GPU（更快，占显存）" }
    ];
    const items: Electron.MenuItemConstructorOptions[] = [
        { label: statusLabel(status.state, status.message, settings), enabled: false },
        { label: listenLabel(status.stt, prettyAccelerator(settings.listenHotkey)), enabled: false },
        { type: "separator" },
        {
            label: "她的声音",
            type: "checkbox",
            checked: settings.enabled,
            click: (item) => update({ enabled: item.checked })
        },
        {
            // her voice and the language she speaks in (English: Rae Lim's voice; the app stays Chinese)
            label: "她说的语言",
            submenu: VOICE_LANGUAGES.map((l) => ({
                label: l.label,
                type: "radio" as const,
                checked: settings.language === l.value,
                click: () => update({ language: l.value })
            }))
        },
        {
            // quick to switch off from here; switching on needs the voiceprint (对话设置 › 叫她的名字)
            label: "叫「弗洛洛」就能说话（常开耳朵）",
            type: "checkbox",
            checked: settings.ears,
            enabled: settings.ears || earsAllowed,
            click: (item) => update({ ears: item.checked })
        },
        {
            label: "音量",
            submenu: VOLUME_PRESETS.map((p) => ({
                label: p.label,
                type: "radio" as const,
                checked: Math.abs(settings.volume - p.volume) < 0.05,
                click: () => update({ volume: p.volume })
            }))
        },
        {
            label: "引擎",
            submenu: [
                ...devices.map((d) => ({
                    label: d.label,
                    type: "radio" as const,
                    checked: settings.device === d.id,
                    click: () => update({ device: d.id })
                })),
                { type: "separator" as const },
                {
                    label: "BERT（中文语气更自然）",
                    type: "checkbox" as const,
                    checked: settings.bert,
                    click: (item: Electron.MenuItem) => update({ bert: item.checked })
                }
            ]
        }
    ];
    if (status.state === "not-installed" || (status.state === "error" && !service.isInstalled())) {
        items.push({ label: settings.language === "en" ? "下载她的英文声音（约 330 MB）…" : "下载她的声音（约 2 GB）…", click: () => service.setup() });
    }
    if (status.state === "no-uv") {
        items.push({ label: "怎么装 uv…", click: () => void shell.openExternal("https://docs.astral.sh/uv/getting-started/installation/") });
    }
    items.push(
        { type: "separator" },
        { label: "重启语音服务", enabled: settings.enabled, click: () => void service.restart() },
        { label: "打开语音日志", click: () => shell.showItemInFolder(service.logPath) }
    );
    return items;
}
