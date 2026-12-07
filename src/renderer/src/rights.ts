// The 「她的权利」 page (chat.html#rights) and the snooze bar shown while the screen dims at bedtime (#snooze).
import type { CompanionApi } from "../../preload/index";
import { BEDTIME_LEVELS, type BedtimeLevel, type LifeStatus, prettyAt, SIT_CHOICES, type TeasingMode } from "../../shared/life";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const short = (t: string): string => t.replace(/^0(\d)/, "$1");

function lifeApi(): CompanionApi["life"] {
    return (window as unknown as { companion: CompanionApi }).companion.life;
}

/** "工作日 0:30、周末 1:30" */
function describe(p: { weekday: string | null; weekend: string | null }): string {
    if (p.weekday && p.weekend && p.weekday === p.weekend) return `每天 ${short(p.weekday)}`;
    return [p.weekday ? `工作日 ${short(p.weekday)}` : null, p.weekend ? `周末 ${short(p.weekend)}` : null].filter(Boolean).join("、");
}

const splitApps = (v: string): string[] =>
    v
        .split(/[、,，;；\n]+/)
        .map((a) => a.trim())
        .filter(Boolean);

export function setupRights(): void {
    const life = lifeApi();
    $("rights").hidden = false;
    document.title = "她的权利 · 弗洛洛";

    const level = $<HTMLSelectElement>("bed-level");
    for (const l of BEDTIME_LEVELS) {
        const o = document.createElement("option");
        o.value = l.id;
        o.textContent = l.label;
        level.appendChild(o);
    }
    const sit = $<HTMLSelectElement>("sit");
    for (const m of SIT_CHOICES) {
        const o = document.createElement("option");
        o.value = String(m);
        o.textContent = m === 0 ? "关" : `${m} 分钟`;
        sit.appendChild(o);
    }

    let st: LifeStatus | null = null;
    let focusTimer: number | undefined;

    function render(s: LifeStatus): void {
        st = s;
        const b = s.settings.bedtime;
        $<HTMLInputElement>("bed-on").checked = b.enabled;
        for (const el of Array.from(document.querySelectorAll<HTMLElement>(".bed-detail"))) el.hidden = !b.enabled;
        const weekday = $<HTMLInputElement>("bed-weekday");
        const weekend = $<HTMLInputElement>("bed-weekend");
        if (document.activeElement !== weekday) weekday.value = b.weekday;
        if (document.activeElement !== weekend) weekend.value = b.weekend;
        level.value = b.level;
        $("bed-level-note").textContent = BEDTIME_LEVELS.find((l) => l.id === b.level)?.note ?? "";
        $("tonight").textContent = s.tonight
            ? `今晚 ${short(s.tonight)} 睡${s.dimming ? " · 屏幕正在变暗" : ""}${s.snoozesLeft < 2 ? ` · 还能推迟 ${s.snoozesLeft} 次` : ""}`
            : "今晚";
        $<HTMLInputElement>("skip-tonight").checked = s.skipTonight;
        const quiet = $<HTMLInputElement>("quiet-apps");
        if (document.activeElement !== quiet) quiet.value = b.quietApps.join("、");

        // the bedtime she suggested in the chat
        $("proposal").hidden = !s.proposal;
        if (s.proposal) $("proposal-text").textContent = `她提议你以后${describe(s.proposal)}睡。确认后会打开「到点催我睡觉」。`;

        $<HTMLInputElement>("reminders-on").checked = s.settings.reminders;
        renderReminders(s);
        renderFocus();
        sit.value = String(SIT_CHOICES.includes(s.settings.sitMinutes) ? s.settings.sitMinutes : 90);
        $<HTMLSelectElement>("teasing").value = s.settings.teasing;
    }

    function renderReminders(s: LifeStatus): void {
        const list = $("reminder-list");
        list.textContent = "";
        if (!s.reminders.length) {
            const row = document.createElement("div");
            row.className = "row dim small";
            row.textContent = s.settings.reminders ? "现在没有约定。" : "关着：她不会记新的约定。";
            list.appendChild(row);
            return;
        }
        for (const r of s.reminders) {
            const row = document.createElement("div");
            row.className = "row reminder";
            const when = document.createElement("span");
            when.className = "when";
            when.textContent = prettyAt(r.at);
            const tag = document.createElement("span");
            tag.className = "tag";
            tag.textContent = r.kind === "remind" ? "提醒你" : "她想问";
            const what = document.createElement("span");
            what.className = "what";
            what.textContent = r.text;
            const del = document.createElement("a");
            del.className = "small";
            del.textContent = "删除";
            del.addEventListener("click", () => void life.removeReminder(r.id).then(render));
            row.append(when, tag, what, del);
            list.appendChild(row);
        }
    }

    function renderFocus(): void {
        window.clearTimeout(focusTimer);
        const state = $("focus-state");
        const buttons = $("focus-buttons");
        buttons.textContent = "";
        const until = st?.focusUntil ? Date.parse(st.focusUntil) : 0;
        const left = Math.ceil((until - Date.now()) / 60_000);
        if (until && left > 0) {
            state.textContent = `专注中，还剩 ${left} 分钟`;
            const end = document.createElement("button");
            end.className = "btn";
            end.textContent = "结束";
            end.addEventListener("click", () => void life.focus(0).then(render));
            buttons.appendChild(end);
            focusTimer = window.setTimeout(renderFocus, 20_000);
            return;
        }
        state.textContent = "没有在专注";
        for (const m of [25, 50, 90]) {
            const b = document.createElement("button");
            b.className = "btn";
            b.textContent = `${m} 分钟`;
            b.addEventListener("click", () => void life.focus(m).then(render));
            buttons.appendChild(b);
        }
    }

    const setBed = (patch: Partial<LifeStatus["settings"]["bedtime"]>): void => void life.setSettings({ bedtime: patch }).then(render);
    $<HTMLInputElement>("bed-on").addEventListener("change", (e) => setBed({ enabled: (e.target as HTMLInputElement).checked }));
    for (const [id, key] of [
        ["bed-weekday", "weekday"],
        ["bed-weekend", "weekend"]
    ] as const) {
        $<HTMLInputElement>(id).addEventListener("change", (e) => {
            const v = (e.target as HTMLInputElement).value;
            if (/^\d{2}:\d{2}$/.test(v)) setBed({ [key]: v });
        });
    }
    level.addEventListener("change", () => setBed({ level: level.value as BedtimeLevel }));
    $<HTMLInputElement>("skip-tonight").addEventListener("change", (e) => void life.skipTonight((e.target as HTMLInputElement).checked).then(render));
    $<HTMLInputElement>("quiet-apps").addEventListener("change", (e) => setBed({ quietApps: splitApps((e.target as HTMLInputElement).value) }));
    $("proposal-yes").addEventListener("click", () => void life.answerProposal(true).then(render));
    $("proposal-no").addEventListener("click", () => void life.answerProposal(false).then(render));
    $<HTMLInputElement>("reminders-on").addEventListener("change", (e) => void life.setSettings({ reminders: (e.target as HTMLInputElement).checked }).then(render));
    sit.addEventListener("change", () => void life.setSettings({ sitMinutes: Number(sit.value) }).then(render));
    $<HTMLSelectElement>("teasing").addEventListener("change", (e) => void life.setSettings({ teasing: (e.target as HTMLSelectElement).value as TeasingMode }).then(render));

    life.onStatus(render);
    void life.status().then(render);
}

export function setupSnooze(): void {
    const life = lifeApi();
    document.documentElement.classList.add("snooze");
    $("snooze").hidden = false;
    document.title = "该睡了 · 弗洛洛";
    const later = $<HTMLButtonElement>("snooze-later");
    function render(s: LifeStatus): void {
        $("snooze-text").textContent = s.tonight ? `过了 ${short(s.tonight)}，该睡了` : "该睡了";
        later.disabled = s.snoozesLeft <= 0;
        later.textContent = s.snoozesLeft > 0 ? `再给我 15 分钟（${s.snoozesLeft}）` : "不能再推迟了";
    }
    later.addEventListener("click", () => void life.snooze().then(() => life.status().then(render)));
    $("snooze-skip").addEventListener("click", () => void life.skipTonight(true));
    life.onStatus(render);
    void life.status().then(render);
}
