// 「她听你的声音」 on the chat settings page: hearing how you sound, the emotion model, and recording your
// voiceprint (you read a few sentences; only the voiceprint numbers are kept, encrypted, by the main process).
// Also 「叫她的名字」 (常开耳朵), which needs the voiceprint.
import { toPcm16 } from "../../shared/listen";
import {
    ENROL_LINES,
    HEAR_NEED_DAYS,
    HEAR_NEED_SAMPLES,
    NEED_CLIPS,
    voiceprintTrouble,
    type VoiceStatus,
    WAKE_SENSITIVITIES,
    type WakeSensitivity
} from "../../shared/voice";
import type { EarsStatus } from "../../shared/wake";
import { Listener } from "./voice/listen";

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

/** What failed while recording, in words */
const WHY: Record<string, string> = {
    "not-running": "她的声音没开，先在右键菜单「声音」里打开",
    "not-ready": "声纹模型还没准备好，等一会儿再录",
    downloading: "声纹模型正在下载（约 28 MB），等一会儿再录",
    "too-few": "清楚的句子不够，再录一次吧",
    inconsistent: "这几句听起来不太像同一个人（可能周围太吵），找个安静的地方再录一次",
    "no-encryption": "这台电脑没法加密保存，所以没有保存声纹",
    "bad-audio": "录音出了问题，再试一次"
};

function day(iso: string): string {
    const d = new Date(iso);
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 「常开耳朵」 right now, in words */
export function earsNote(e: EarsStatus | undefined): string {
    switch (e?.state ?? "off") {
        case "off":
            return "关着";
        case "blocked":
            return `还不能听：${e?.why ?? ""}`;
        case "preparing":
            return "正在准备（第一次要下载约 33 MB 的模型）……";
        case "listening":
            return "在听：叫「弗洛洛」就行";
        case "paused":
            return `暂时不听：${e?.why ?? ""}`;
        case "hearing":
            return "听到你叫她了，正在听你说……";
        case "error":
            return `出错了（${(e?.why ?? "").slice(0, 120)}），可以关掉再打开试试`;
    }
}

function emotionNote(s: VoiceStatus): string {
    if (!s.settings.emotionModel) return "";
    switch (s.emotion2) {
        case "ready":
            return "现在在用。";
        case "downloading":
            return "正在下载情绪模型（约 1.1 GB）……";
        case "loading":
            return "情绪模型正在加载……";
        case "error":
            return "情绪模型出错了，可以在右键菜单「声音」里打开语音日志看看。";
        case "missing":
            return "情绪模型还没下载。";
        default:
            return s.state === "starting" || s.state === "loading" ? "语音服务正在重启（第一次要装 Python 包，可能要几分钟）……" : "";
    }
}

export function setupHearing(): void {
    const voice = window.companion.voice;
    const hearTone = $<HTMLInputElement>("hear-tone");
    const emotionModel = $<HTMLInputElement>("emotion-model");
    const start = $<HTMLButtonElement>("vp-start");
    const clear = $<HTMLButtonElement>("vp-clear");
    const panel = $("vp-panel");
    const msg = $("vp-msg");
    let status: VoiceStatus | null = null;
    let enrolling = false;
    let retrying = false;

    const say = (text: string, warn = false): void => {
        msg.className = "msgline " + (warn ? "warn" : "dim");
        msg.textContent = text;
    };

    function render(s: VoiceStatus): void {
        status = s;
        hearTone.checked = s.settings.hearTone;
        emotionModel.checked = s.settings.emotionModel;
        $("emotion-model-note").textContent = emotionNote(s);
        const h = s.hearing;
        $("hear-baseline-row").style.display = s.settings.hearTone && h ? "" : "none";
        $("hear-baseline").textContent = !h
            ? ""
            : h.ready
              ? `已经熟悉你平时的声音（记了 ${h.samples} 句，${h.days} 天）`
              : `还在熟悉你平时的声音：${h.samples}/${HEAR_NEED_SAMPLES} 句，${Math.min(h.days, HEAR_NEED_DAYS)}/${HEAR_NEED_DAYS} 天，够了才会和平时比`;
        $<HTMLButtonElement>("hear-forget").disabled = !h || h.samples === 0;
        const vp = s.voiceprint;
        const listening = s.state === "ready" && s.stt === "ready";
        const failed = listening && s.speaker === "error";
        $("vp-status").textContent = failed
            ? `${voiceprintTrouble(s.speakerError)}。可以点「再试一次」，详细原因在右键菜单「声音」→「打开语音日志」里` +
              (vp ? "（录好的声纹还在）" : "")
            : vp
            ? `已经录好（${day(vp.at)}，${vp.clips} 句）`
            : !listening
              ? "她的声音和语音识别准备好以后才能录"
              : s.speaker === "downloading"
                ? "声纹模型正在下载（约 28 MB）……"
                : s.speaker === "loading"
                  ? "声纹模型正在准备……"
                  : "还没录";
        start.textContent = failed ? "再试一次" : vp ? "重新录" : "录我的声音";
        start.disabled = enrolling || retrying || !listening || (s.speaker !== "ready" && !failed);
        clear.style.display = vp ? "" : "none";
        clear.disabled = enrolling;
        renderEars(s);
    }

    hearTone.addEventListener("change", () => void voice.setSettings({ hearTone: hearTone.checked }).then(render));
    emotionModel.addEventListener("change", () => void voice.setSettings({ emotionModel: emotionModel.checked }).then(render));
    $("hear-forget").addEventListener("click", () => void voice.forgetHearing().then(render));
    clear.addEventListener("click", () => {
        void voice.clearVoiceprint().then((s) => {
            render(s);
            say("声纹删掉了。");
        });
    });

    const level = $("vp-level");
    const listener = new Listener({
        endpoint: () => null,
        micAccess: () => voice.micAccess(),
        onLevel: (v) => (level.style.width = `${Math.round(Math.min(1, v * 1.5) * 100)}%`)
    });

    async function enrol(): Promise<void> {
        enrolling = true;
        // one of the sentences he reads calls her by name: 「常开耳朵」 must not take it as talking to her
        voice.listening(true);
        try {
            await enrolSentences();
        } finally {
            voice.listening(false);
        }
    }

    async function enrolSentences(): Promise<void> {
        panel.hidden = false;
        say("");
        if (status) render(status);
        const hint = $("vp-hint");
        const show = (line: string, count: number): void => {
            $("vp-line").textContent = line;
            $("vp-progress").textContent = `${count}/${NEED_CLIPS}`;
        };
        await voice.enrol({ kind: "start" });
        let count = 0;
        let line = 0;
        let misses = 0;
        let failed = "";
        while (enrolling && count < NEED_CLIPS) {
            show(ENROL_LINES[line % ENROL_LINES.length]!, count);
            const out = await listener.record("pause", { endSilenceMs: 900, noSpeechMs: 15_000 });
            if (!enrolling) break;
            if (out.kind === "no-mic") {
                failed = out.denied ? "麦克风没有权限：在系统设置 › 隐私与安全性 › 麦克风里打开" : "没有找到麦克风";
                if (out.denied) voice.openMicSettings();
                break;
            }
            if (out.kind !== "audio") {
                if (++misses > 4) {
                    failed = "一直没听到你说话，等会儿再录吧";
                    break;
                }
                hint.textContent = "没听到……再念一遍这句：";
                continue;
            }
            const r = await voice.enrol({ kind: "clip", pcm: toPcm16(out.audio) });
            if (r.ok) {
                count = r.count;
                line++;
                misses = 0;
                hint.textContent = "好，下一句：";
            } else if (r.why === "too-short") {
                if (++misses > 4) {
                    failed = "一直没听清，等会儿再录吧";
                    break;
                }
                hint.textContent = "短了一点……完整地念一遍这句：";
            } else {
                failed = WHY[r.why ?? ""] ?? `没录成：${r.why ?? "出错了"}`;
                break;
            }
        }
        if (enrolling && !failed && count >= NEED_CLIPS) {
            const done = await voice.enrol({ kind: "finish" });
            if (done.done) say(`录好了：${done.count} 句。以后听到不像你的声音，她会知道。`);
            else say(WHY[done.why ?? ""] ?? `没存上：${done.why ?? "出错了"}`, true);
        } else {
            await voice.enrol({ kind: "cancel" });
            if (failed) say(failed, true);
        }
        enrolling = false;
        panel.hidden = true;
        hint.textContent = "找个安静的地方，用平常说话的声音念出来，念完停一下：";
        render(await voice.getStatus());
    }

    start.addEventListener("click", () => {
        if (enrolling || retrying) return;
        if (status?.speaker === "error") {
            retrying = true;
            say("");
            void voice
                .retryVoiceprintModel()
                .then(render)
                .finally(() => {
                    retrying = false;
                    if (status) render(status);
                });
            return;
        }
        void enrol();
    });
    $("vp-cancel").addEventListener("click", () => {
        enrolling = false;
        listener.cancel();
    });

    // 叫她的名字
    const ears = $<HTMLInputElement>("ears");
    const sensitivity = $<HTMLSelectElement>("ears-sensitivity");
    for (const o of WAKE_SENSITIVITIES) sensitivity.add(new Option(o.label, o.value));
    function renderEars(s: VoiceStatus): void {
        ears.checked = s.settings.ears;
        // it needs his voiceprint: without one it can't tell him from a video saying her name
        ears.disabled = !s.voiceprint && !s.settings.ears;
        sensitivity.value = s.settings.earsSensitivity;
        sensitivity.disabled = !s.settings.ears;
        $("ears-status").textContent = s.voiceprint || s.settings.ears ? earsNote(s.ears) : "先在上面「认得你的声音」录好声纹，才能打开";
    }
    ears.addEventListener("change", () => void voice.setSettings({ ears: ears.checked }).then(render));
    sensitivity.addEventListener("change", () => void voice.setSettings({ earsSensitivity: sensitivity.value as WakeSensitivity }).then(render));

    voice.onStatus(render);
    void voice.getStatus().then(render);
}
