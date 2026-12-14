// The 「她的权利」 page (chat.html#rights) and the snooze bar shown while the screen dims at bedtime (#snooze).
import type { CompanionApi } from "../../preload/index";
import {
    type ActionLogEntry,
    type ActionSettings,
    COMPUTER_CAPS,
    COMPUTER_MODELS,
    COMPUTER_STEPS,
    type ComputerModel,
    OWN_MUSIC,
    type OwnMusic,
    spotifyUri,
    VOLUME_CHOICES
} from "../../shared/actions";
import type { ChatStatus } from "../../shared/chat";
import {
    BAILIAN_OUTING_MODELS,
    BEDTIME_LEVELS,
    type BedtimeLevel,
    type LifeStatus,
    OUTING_CAPS,
    OUTING_MODELS,
    prettyAt,
    type ProfileView,
    SIT_CHOICES,
    studiedText,
    type TeasingMode,
    TEMPERS,
    type TemperMode
} from "../../shared/life";
import { MOOD_AWAY, type MoodAway, SEEK_CHOICES, STROLL_PACES, type StrollPace, type WalkSettings } from "../../shared/walk";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

/** 「懒得理他（挺明显）：又熬到三点。从昨天 09:10 起」 */
function describeMood(s: LifeStatus): string {
    const m = s.mood;
    if (!m) return "心情平常。";
    const level = ["", "淡淡的", "挺明显", "很强"][m.strength] ?? "";
    const since = new Date(m.since);
    const today = new Date().toDateString() === since.toDateString();
    const at = `${today ? "今天" : `${since.getMonth() + 1}月${since.getDate()}日`} ${String(since.getHours()).padStart(2, "0")}:${String(since.getMinutes()).padStart(2, "0")}`;
    return `${m.word}（${level}${m.strength < m.setStrength ? "，已经淡了一些" : ""}）${m.reason ? `：${m.reason}` : ""}。从 ${at} 起。`;
}
const short = (t: string): string => t.replace(/^0(\d)/, "$1");

function lifeApi(): CompanionApi["life"] {
    return (window as unknown as { companion: CompanionApi }).companion.life;
}

/** "工作日 0:30、周末 1:30" */
function describe(p: { weekday: string | null; weekend: string | null }): string {
    if (p.weekday && p.weekend && p.weekday === p.weekend) return `每天 ${short(p.weekday)}`;
    return [p.weekday ? `工作日 ${short(p.weekday)}` : null, p.weekend ? `周末 ${short(p.weekend)}` : null].filter(Boolean).join("、");
}

/** Puts her avatar into an `.avatar` circle, or the 「弗」 placeholder */
export function showAvatar(el: HTMLElement, p: ProfileView | null): void {
    el.textContent = "";
    el.classList.toggle("has-img", !!p?.avatar);
    if (p?.avatar) {
        const img = document.createElement("img");
        img.src = p.avatar;
        img.alt = p.info?.title ?? "头像";
        el.appendChild(img);
    } else el.textContent = "弗";
}

const hhmm = (iso: string): string => {
    const d = new Date(iso);
    return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const usd = (v: number): string => "$" + v.toFixed(2);

const splitApps = (v: string): string[] =>
    v
        .split(/[、,，;；\n]+/)
        .map((a) => a.trim())
        .filter(Boolean);

export function setupRights(): void {
    const life = lifeApi();
    $("rights").hidden = false;
    document.title = "她的权利 · 弗洛洛";
    $("open-eyes").addEventListener("click", () => (window as unknown as { companion: CompanionApi }).companion.sense.openPanel());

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

    const stroll = $<HTMLSelectElement>("walk-stroll");
    for (const p of STROLL_PACES) stroll.append(new Option(p.label, p.id));
    const seek = $<HTMLSelectElement>("walk-seek");
    for (const c of SEEK_CHOICES) seek.append(new Option(c.label, String(c.min)));
    const moodAway = $<HTMLSelectElement>("walk-mood");
    for (const m of MOOD_AWAY) moodAway.append(new Option(m.label, m.id));

    const temper = $<HTMLSelectElement>("temper");
    for (const t of TEMPERS) temper.append(new Option(t.label, t.id));

    // the outing model of whichever provider is in use (on 阿里云百炼 it is kept with the chat settings)
    const chatApi = (window as unknown as { companion: CompanionApi }).companion.chat;
    let chatSt: ChatStatus | null = null;
    const outModel = $<HTMLSelectElement>("out-model");
    const outModels = (): { id: string; label: string; note: string }[] => (chatSt?.provider === "bailian" ? BAILIAN_OUTING_MODELS : OUTING_MODELS);
    let outListed = "";
    const fillOutModels = (): void => {
        const list = outModels();
        const key = list.map((m) => m.id).join();
        if (key === outListed) return;
        outListed = key;
        outModel.replaceChildren(...list.map((m) => new Option(m.label, m.id)));
    };
    fillOutModels();
    const outCap = $<HTMLSelectElement>("out-cap");
    for (const c of OUTING_CAPS) outCap.append(new Option("$" + c + (c === 0.6 ? "（推荐）" : ""), String(c)));

    let st: LifeStatus | null = null;
    let focusTimer: number | undefined;
    let outingNote = "";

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
        temper.value = s.settings.temper;
        $("temper-note").textContent = `${TEMPERS.find((t) => t.id === s.settings.temper)?.note ?? ""}。会不会生气、什么时候消气，由她自己决定；她不会拿「要走」吓你，托她的提醒照样提醒。`;
        $("mood-note").textContent = describeMood(s);
        $<HTMLInputElement>("sing-on").checked = s.settings.sing;
        renderWalk(s.settings.walk);
        renderOutings(s);
        renderActions(s);
    }

    // ---- 她会走动 ----
    function renderWalk(w: WalkSettings): void {
        $<HTMLInputElement>("walk-on").checked = w.enabled;
        for (const el of Array.from(document.querySelectorAll<HTMLElement>(".walk-detail"))) el.hidden = !w.enabled;
        stroll.value = w.stroll;
        $("walk-stroll-note").textContent = STROLL_PACES.find((p) => p.id === w.stroll)?.note ?? "";
        $<HTMLInputElement>("walk-aside").checked = w.stepAside;
        seek.value = String(w.seekAfterMin);
        moodAway.value = w.moodAway;
        $("walk-mood-note").textContent = MOOD_AWAY.find((m) => m.id === w.moodAway)?.note ?? "";
    }
    const setWalk = (patch: Partial<WalkSettings>): void => void life.setSettings({ walk: patch }).then(render);
    $<HTMLInputElement>("walk-on").addEventListener("change", (e) => setWalk({ enabled: (e.target as HTMLInputElement).checked }));
    stroll.addEventListener("change", () => setWalk({ stroll: stroll.value as StrollPace }));
    $<HTMLInputElement>("walk-aside").addEventListener("change", (e) => setWalk({ stepAside: (e.target as HTMLInputElement).checked }));
    seek.addEventListener("change", () => setWalk({ seekAfterMin: Number(seek.value) }));
    moodAway.addEventListener("change", () => setWalk({ moodAway: moodAway.value as MoodAway }));

    // ---- 她能动手的 ----
    const own = $<HTMLSelectElement>("act-own");
    for (const o of OWN_MUSIC) own.append(new Option(o.label, o.id));
    const maxVol = $<HTMLSelectElement>("act-max-volume");
    for (const v of VOLUME_CHOICES) maxVol.append(new Option(String(v) + (v === 60 ? "（推荐）" : ""), String(v)));
    const sysVol = $<HTMLSelectElement>("act-system-volume");
    sysVol.append(new Option("不让她调", "off"));
    for (const v of VOLUME_CHOICES) sysVol.append(new Option(`最多 ${v}` + (v === 50 ? "（推荐）" : ""), String(v)));
    const pcModel = $<HTMLSelectElement>("act-computer-model");
    for (const m of COMPUTER_MODELS) pcModel.append(new Option(m.label, m.id));
    const pcSteps = $<HTMLSelectElement>("act-computer-steps");
    for (const n of COMPUTER_STEPS) pcSteps.append(new Option(`${n} 步${n === 30 ? "（推荐）" : ""}`, String(n)));
    const pcCap = $<HTMLSelectElement>("act-computer-cap");
    for (const c of COMPUTER_CAPS) pcCap.append(new Option(`$${c}${c === 1 ? "（推荐）" : ""}`, String(c)));
    let actionNote = "";

    /** ⌃⌥⎋（Control + Option + Esc） for "Control+Alt+Escape" */
    function hotkeyText(accel: string): string {
        const sym: Record<string, string> = { Control: "⌃", Ctrl: "⌃", Alt: "⌥", Option: "⌥", Shift: "⇧", Command: "⌘", Cmd: "⌘", CommandOrControl: "⌘", Escape: "⎋", Esc: "⎋" };
        const word: Record<string, string> = { Alt: "Option", Escape: "Esc", CommandOrControl: "Command" };
        const keys = accel.split("+");
        return `${keys.map((k) => sym[k] ?? k.toUpperCase()).join("")}（${keys.map((k) => word[k] ?? k).join(" + ")}）`;
    }

    function renderComputer(s: LifeStatus): void {
        const a = s.settings.actions;
        const c = s.actions.computer;
        $<HTMLInputElement>("act-computer").checked = a.computer;
        $<HTMLInputElement>("act-computer").disabled = !c;
        for (const el of Array.from(document.querySelectorAll<HTMLElement>(".act-computer"))) el.hidden = !a.computer || !c;
        pcModel.value = a.computerModel;
        pcSteps.value = String(a.computerSteps);
        pcCap.value = String(a.computerCapUsd);
        $<HTMLInputElement>("act-computer-own").checked = a.computerOwn;
        const permission = $("act-computer-permission");
        permission.hidden = true;
        if (c) {
            let state: string;
            if (c.running) state = `正在做：${c.running}`;
            else if (c.unavailable) state = c.unavailable.replace(/^对方/, "你").replace("把你打包成", "打包成");
            else if (c.accessibility === false) {
                state = "还差「辅助功能」权限：系统设置 → 隐私与安全性 → 辅助功能，打开「弗洛洛」。看屏幕还要「屏幕录制」权限（「让她看一眼」用的那个）。";
                permission.hidden = false;
            } else state = "可以用。你让她做、或者她来问你时才会动。";
            $("act-computer-state").textContent = state;
            $("act-computer-spent").textContent = `今天花了 $${c.spentUsd.toFixed(2)}，也算进每天的总花费上限`;
        }
        const hk = c ? hotkeyText(c.hotkey) : "";
        $("act-hotkey-note").textContent = !c
            ? "只有 macOS 上能用"
            : c.hotkeyOk === null
              ? `${hk}：网页视频、关标签、用鼠标键盘任一打开时生效，按下她立刻停手，并把这三样都关掉。`
              : c.hotkeyOk
                ? `${hk}：随时按，她立刻停手，并把网页视频、关标签、用鼠标键盘这三样都关掉（要用时再打开）。`
                : `${hk} 被别的 App 占用了，现在按不了：先关掉占用它的 App，或者在她旁边的小卡片上点「停手」。`;
    }

    /** Where her song memory goes when you talk about music: the provider in use */
    function renderSongsNote(s: LifeStatus): void {
        const to = chatSt?.provider === "bailian" ? "阿里云百炼" : "Claude";
        $("act-songs-note").textContent =
            `这台 Mac 上 Spotify 放过半分钟的歌，记歌名、歌手、几次、完整听完几次、常在什么时候听，还有每天听了多久，存在她记忆文件夹的「听过的歌.json」。你们聊到音乐时，常听的十几首随那条消息发给${to}；最常听的几首歌和歌手、最近 7 天每天听了多久每天整理一次，放进她的记忆随对话发给${to}；今天听了多久随每句话带上。要开着「她能看到的」→「Spotify 在放的歌」才记得到；她自己放的歌总会记。` +
            (s.actions.songs ? `现在记着 ${s.actions.songs} 首。` : "");
    }

    function renderActions(s: LifeStatus): void {
        const a = s.settings.actions;
        $<HTMLInputElement>("act-music").checked = a.music;
        for (const el of Array.from(document.querySelectorAll<HTMLElement>(".act-music"))) el.hidden = !a.music;
        own.value = a.ownMusic;
        $("act-own-note").textContent = OWN_MUSIC.find((o) => o.id === a.ownMusic)?.note ?? "";
        maxVol.value = String(a.maxVolume);
        if (!maxVol.value) {
            maxVol.append(new Option(String(a.maxVolume), String(a.maxVolume)));
            maxVol.value = String(a.maxVolume);
        }
        $<HTMLInputElement>("act-find").checked = a.findNew;
        $<HTMLInputElement>("act-library").checked = a.library;
        const st = s.actions;
        renderSongsNote(s);
        $("act-songs-row").hidden = !a.music || st.songs === 0;
        $("act-top").textContent = st.top.length ? `最常听：${st.top.map((t) => `《${t.title}》${t.plays ? ` ${t.plays} 次` : ""}`).join("、")}` : "";
        renderPlaylists(a);
        sysVol.value = a.systemVolume ? String(a.maxSystemVolume) : "off";
        if (!sysVol.value) {
            sysVol.append(new Option(`最多 ${a.maxSystemVolume}`, String(a.maxSystemVolume)));
            sysVol.value = String(a.maxSystemVolume);
        }
        $<HTMLInputElement>("act-links").checked = a.openLinks;
        $<HTMLInputElement>("act-web-media").checked = a.webMedia;
        $<HTMLInputElement>("act-close-tabs").checked = a.closeTabs;
        $<HTMLInputElement>("act-apps-on").checked = a.openApps;
        $("act-apps-row").hidden = !a.openApps;
        const apps = $<HTMLInputElement>("act-apps");
        if (document.activeElement !== apps) apps.value = a.apps.join("、");
        for (const [id, v] of [
            ["act-dnd-on", a.dndOn],
            ["act-dnd-off", a.dndOff],
            ["act-cal-name", a.calendarName]
        ] as const) {
            const el = $<HTMLInputElement>(id);
            if (document.activeElement !== el) el.value = v;
        }
        $<HTMLInputElement>("act-reminders").checked = a.remindersApp;
        $<HTMLInputElement>("act-calendar").checked = a.calendar;
        $("act-cal-row").hidden = !a.calendar;
        renderComputer(s);
        $("act-today-note").textContent = !st.supported
            ? "只有 macOS 上能用"
            : actionNote || (st.today.length ? `${st.today.length} 次${st.ownPlays ? `，其中她自己放歌 ${st.ownPlays} 次` : ""}` : "还没有");
        renderLog($("act-log"), st.today);
    }

    function renderPlaylists(a: ActionSettings): void {
        const box = $("act-playlists");
        box.textContent = "";
        for (const p of a.playlists) {
            const row = document.createElement("div");
            row.className = "row sub reminder";
            const tag = document.createElement("span");
            tag.className = "tag";
            tag.textContent = p.mood;
            const what = document.createElement("span");
            what.className = "what small dim";
            what.textContent = p.uri;
            const del = document.createElement("a");
            del.className = "small";
            del.textContent = "删除";
            del.addEventListener("click", () => setAct({ playlists: a.playlists.filter((x) => x !== p) }));
            row.append(tag, what, del);
            box.appendChild(row);
        }
    }

    const setAct = (patch: Partial<ActionSettings>): void => void life.setSettings({ actions: patch }).then(render);
    $<HTMLInputElement>("act-music").addEventListener("change", (e) => setAct({ music: (e.target as HTMLInputElement).checked }));
    own.addEventListener("change", () => setAct({ ownMusic: own.value as OwnMusic }));
    maxVol.addEventListener("change", () => setAct({ maxVolume: Number(maxVol.value) }));
    $<HTMLInputElement>("act-find").addEventListener("change", (e) => setAct({ findNew: (e.target as HTMLInputElement).checked }));
    $<HTMLInputElement>("act-library").addEventListener("change", (e) => setAct({ library: (e.target as HTMLInputElement).checked }));
    $("act-clear-songs").addEventListener("click", () => void life.clearSongs().then(render));
    $("pl-add").addEventListener("click", () => {
        const mood = $<HTMLInputElement>("pl-mood").value.trim();
        const uri = spotifyUri($<HTMLInputElement>("pl-link").value);
        if (!mood || !uri || !st) {
            actionNote = !mood ? "先写一个心情" : "这不像 Spotify 的歌单链接（在 Spotify 里点「分享 → 复制链接」）";
            if (st) render(st);
            return;
        }
        actionNote = "";
        $<HTMLInputElement>("pl-mood").value = "";
        $<HTMLInputElement>("pl-link").value = "";
        setAct({ playlists: [...st.settings.actions.playlists, { mood, uri }] });
    });
    sysVol.addEventListener("change", () => setAct(sysVol.value === "off" ? { systemVolume: false } : { systemVolume: true, maxSystemVolume: Number(sysVol.value) }));
    $<HTMLInputElement>("act-links").addEventListener("change", (e) => setAct({ openLinks: (e.target as HTMLInputElement).checked }));
    $<HTMLInputElement>("act-web-media").addEventListener("change", (e) => setAct({ webMedia: (e.target as HTMLInputElement).checked }));
    $<HTMLInputElement>("act-close-tabs").addEventListener("change", (e) => setAct({ closeTabs: (e.target as HTMLInputElement).checked }));
    $<HTMLInputElement>("act-computer").addEventListener("change", (e) => setAct({ computer: (e.target as HTMLInputElement).checked }));
    pcModel.addEventListener("change", () => setAct({ computerModel: pcModel.value as ComputerModel }));
    pcSteps.addEventListener("change", () => setAct({ computerSteps: Number(pcSteps.value) }));
    pcCap.addEventListener("change", () => setAct({ computerCapUsd: Number(pcCap.value) }));
    $<HTMLInputElement>("act-computer-own").addEventListener("change", (e) => setAct({ computerOwn: (e.target as HTMLInputElement).checked }));
    $("act-computer-permission").addEventListener("click", () => void life.computerPermission().then(() => setTimeout(() => void life.status().then(render), 1500)));
    $<HTMLInputElement>("act-apps-on").addEventListener("change", (e) => setAct({ openApps: (e.target as HTMLInputElement).checked }));
    $<HTMLInputElement>("act-apps").addEventListener("change", (e) => setAct({ apps: splitApps((e.target as HTMLInputElement).value) }));
    $<HTMLInputElement>("act-dnd-on").addEventListener("change", (e) => setAct({ dndOn: (e.target as HTMLInputElement).value }));
    $<HTMLInputElement>("act-dnd-off").addEventListener("change", (e) => setAct({ dndOff: (e.target as HTMLInputElement).value }));
    $<HTMLInputElement>("act-reminders").addEventListener("change", (e) => setAct({ remindersApp: (e.target as HTMLInputElement).checked }));
    $<HTMLInputElement>("act-calendar").addEventListener("change", (e) => setAct({ calendar: (e.target as HTMLInputElement).checked }));
    $<HTMLInputElement>("act-cal-name").addEventListener("change", (e) => setAct({ calendarName: (e.target as HTMLInputElement).value }));

    function renderOutings(s: LifeStatus): void {
        const o = s.settings.outings;
        $<HTMLSelectElement>("out-per-day").value = String(o.perDay);
        for (const el of Array.from(document.querySelectorAll<HTMLElement>(".out-detail"))) el.hidden = o.perDay === 0;
        $<HTMLSelectElement>("out-when").value = o.when;
        $("out-when-note").textContent =
            o.when === "away"
                ? o.perDay === 2
                    ? "白天你离开电脑 20 分钟以上时（上午一次、下午一次），到 13 点、18 点还没等到就在后台去"
                    : "白天 9 点后你离开电脑 20 分钟以上时去，回来正好能说；到 18 点还没等到就在后台去"
                : "到点就去；Mac 睡着错过了，醒来 5 小时内补上";
        $("out-times-row").hidden = o.perDay === 0 || o.when !== "fixed";
        const t1 = $<HTMLInputElement>("out-time-1");
        const t2 = $<HTMLInputElement>("out-time-2");
        if (document.activeElement !== t1) t1.value = o.times[0] ?? "18:00";
        if (document.activeElement !== t2) t2.value = o.times[1] ?? "12:00";
        t2.hidden = o.perDay < 2;
        fillOutModels();
        const using = chatSt?.provider === "bailian" ? chatSt.settings.bailian.outingModel : o.model;
        outModel.value = using;
        $("out-model-note").textContent = (outModels().find((m) => m.id === using)?.note ?? "") + "；她的感想用聊天的模型写";
        if (!OUTING_CAPS.includes(o.dailyCapUsd) && !outCap.querySelector(`option[value="${o.dailyCapUsd}"]`)) outCap.append(new Option("$" + o.dailyCapUsd, String(o.dailyCapUsd)));
        outCap.value = String(o.dailyCapUsd);
        const forYou = $<HTMLInputElement>("for-you");
        if (document.activeElement !== forYou) forYou.value = o.forYou;

        $<HTMLInputElement>("lookups-on").checked = o.lookUps;
        const os = s.outings;
        const lk = os.lookUps;
        $("lookup-note").textContent =
            "聊着聊着她想知道点什么（比如网上怎么说她），会说一句去看看，查完回来跟你说。每天最多 3 次，查东西每天最多花 $0.5。" +
            (lk.running ? `正在查「${lk.running}」……` : lk.today ? `今天查了 ${lk.today} 次，共 ${usd(lk.spentToday)}。` : "");
        const state = $("out-state");
        state.textContent = "";
        const lines: string[] = [];
        if (os.running) lines.push("正在外面逛……");
        else if (outingNote) lines.push(outingNote);
        else if (os.last) {
            const last = os.last;
            lines.push(last.error ? `上次（${hhmm(last.at)}）没逛成：${last.error}` : `上次 ${hhmm(last.at)} 回来，记下 ${last.items} 件，花了 ${usd(last.costUsd)}`);
        } else lines.push("还没出过门");
        if (os.today || os.spentToday) lines.push(`今天出门 ${os.today} 次，共 ${usd(os.spentToday)}`);
        if (os.wish) lines.push(`下次想看：${os.wish}`);
        state.append(lines.join(" · "));
        if (os.share) {
            const share = document.createElement("span");
            share.className = "share";
            share.textContent = `想告诉你：${os.share.title}`;
            state.appendChild(share);
        }
        const go = $<HTMLButtonElement>("go-out");
        go.disabled = os.running;
        go.textContent = os.running ? "在外面…" : "现在去逛一圈";
    }

    // ---- her avatar and signature ----
    let profile: ProfileView | null = null;
    let avatarNote = "";
    function renderProfile(p: ProfileView): void {
        profile = p;
        showAvatar($("me-avatar"), p);
        const about = $("me-about");
        about.textContent = "";
        const sig = document.createElement("div");
        sig.className = "sig-line";
        sig.textContent = p.signature ? `「${p.signature}」` : "还没有签名";
        about.appendChild(sig);
        const credit = document.createElement("span");
        credit.className = "credit";
        if (p.info) {
            const from =
                p.info.pool === "official"
                    ? "她自己的官方图"
                    : [p.info.title, p.info.author, p.info.license].filter(Boolean).join(" · ");
            credit.textContent = from + (p.info.reason ? `。她说：${p.info.reason}` : "");
        } else credit.textContent = "头像还是「弗」字：她有密钥后会自己挑一个。";
        about.appendChild(credit);
        $<HTMLInputElement>("avatar-free").checked = !p.locked;
        const btn = $<HTMLButtonElement>("new-avatar");
        btn.disabled = p.locked || p.picking;
        btn.textContent = p.picking ? "在挑…" : "现在换一个";
        $("avatar-msg").textContent = p.locked ? "头像锁住了，她不会换" : avatarNote || "请她现在换一个（每天最多 3 次）";
        const old = $("old-avatars");
        old.textContent = "";
        for (const h of p.previous) {
            const b = document.createElement("button");
            b.title = `${h.title}（${h.at.slice(0, 10)}）`;
            const img = document.createElement("img");
            img.src = h.src;
            img.alt = h.title;
            b.appendChild(img);
            b.addEventListener("click", () => void life.useAvatar(h.file).then(() => life.profile().then(renderProfile)));
            old.appendChild(b);
        }
        $("old-row").hidden = p.previous.length === 0;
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
        const paused = st?.focusPausedLeft ?? null;
        const left = Math.ceil((paused ?? until - Date.now()) / 60_000);
        if (until && left > 0) {
            // counting up: how long so far
            const done = st?.focusTotal != null ? Math.floor((st.focusTotal - (paused ?? until - Date.now())) / 60_000) : 0;
            const when = st?.focusOpen ? `正计时，已经 ${done} 分钟` : `还剩 ${left} 分钟`;
            state.textContent = paused !== null ? `专注暂停了，${when}` : `专注中，${when}`;
            const toggle = document.createElement("button");
            toggle.className = "btn";
            toggle.textContent = paused !== null ? "继续" : "暂停";
            toggle.addEventListener("click", () => void life.focusControl(paused !== null ? "resume" : "pause").then(render));
            buttons.appendChild(toggle);
            const end = document.createElement("button");
            end.className = "btn";
            end.textContent = "结束";
            end.addEventListener("click", () => void life.focus(0).then(render));
            buttons.appendChild(end);
            focusTimer = window.setTimeout(renderFocus, 20_000);
            return;
        }
        const today = st?.studied.today ?? 0;
        state.textContent = today >= 60 ? `没有在专注 · 今天专注了 ${studiedText(today)}` : "没有在专注";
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
    $<HTMLInputElement>("lookups-on").addEventListener("change", (e) => void life.setSettings({ outings: { lookUps: (e.target as HTMLInputElement).checked } }).then(render));
    $<HTMLInputElement>("reminders-on").addEventListener("change", (e) => void life.setSettings({ reminders: (e.target as HTMLInputElement).checked }).then(render));
    sit.addEventListener("change", () => void life.setSettings({ sitMinutes: Number(sit.value) }).then(render));
    temper.addEventListener("change", () => void life.setSettings({ temper: temper.value as TemperMode }).then(render));
    $<HTMLInputElement>("sing-on").addEventListener("change", (e) => void life.setSettings({ sing: (e.target as HTMLInputElement).checked }).then(render));
    $<HTMLSelectElement>("teasing").addEventListener("change", (e) => void life.setSettings({ teasing: (e.target as HTMLSelectElement).value as TeasingMode }).then(render));

    // ---- outings ----
    const setOut = (patch: Partial<LifeStatus["settings"]["outings"]>): void => void life.setSettings({ outings: patch }).then(render);
    $<HTMLSelectElement>("out-per-day").addEventListener("change", (e) => setOut({ perDay: Number((e.target as HTMLSelectElement).value) as 0 | 1 | 2 }));
    $<HTMLSelectElement>("out-when").addEventListener("change", (e) => setOut({ when: (e.target as HTMLSelectElement).value === "fixed" ? "fixed" : "away" }));
    for (const id of ["out-time-1", "out-time-2"]) {
        $<HTMLInputElement>(id).addEventListener("change", () => {
            const times = [$<HTMLInputElement>("out-time-1").value, $<HTMLInputElement>("out-time-2").value];
            if (times.every((t) => /^\d{2}:\d{2}$/.test(t))) setOut({ times });
        });
    }
    outModel.addEventListener("change", () => {
        if (chatSt?.provider === "bailian") {
            const id = BAILIAN_OUTING_MODELS.find((m) => m.id === outModel.value)?.id;
            if (id) void chatApi.setSettings({ bailian: { outingModel: id } }).then(() => life.status().then(render));
            return;
        }
        const id = OUTING_MODELS.find((m) => m.id === outModel.value)?.id;
        if (id) setOut({ model: id });
    });
    const onChat = (c: ChatStatus): void => {
        chatSt = c;
        if (st) {
            renderOutings(st);
            renderSongsNote(st);
        }
    };
    void chatApi.status().then(onChat);
    chatApi.onStatus(onChat);
    outCap.addEventListener("change", () => setOut({ dailyCapUsd: Number(outCap.value) }));
    $<HTMLInputElement>("for-you").addEventListener("change", (e) => setOut({ forYou: (e.target as HTMLInputElement).value }));
    $("go-out").addEventListener("click", () => {
        outingNote = "";
        void life.goOut().then((r) => {
            outingNote = r.ok ? `刚回来：${r.note}，花了 ${usd(r.costUsd)}` : r.note;
            return life.status().then(render);
        });
    });
    $("open-hobbies").addEventListener("click", () => life.open("hobbies"));
    $("open-seen").addEventListener("click", () => life.open("seen"));

    // ---- avatar ----
    $<HTMLInputElement>("avatar-free").addEventListener("change", (e) => {
        void life.setSettings({ avatarLocked: !(e.target as HTMLInputElement).checked }).then(() => life.profile().then(renderProfile));
    });
    $("new-avatar").addEventListener("click", () => {
        avatarNote = "";
        void life.newAvatar().then((note) => {
            avatarNote = note;
            return life.profile().then(renderProfile);
        });
        if (profile) renderProfile({ ...profile, picking: true });
    });

    life.onStatus(render);
    void life.status().then(render);
    life.onProfile(renderProfile);
    void life.profile().then(renderProfile);
}

/** Today's actions, latest first: 「21:05 放了《晴天》— 周杰伦」, failures greyed with why */
export function renderLog(box: HTMLElement, today: ActionLogEntry[]): void {
    box.textContent = "";
    for (const e of [...today].reverse().slice(0, 20)) {
        const row = document.createElement("div");
        row.className = `row act-entry${e.ok ? "" : " failed"}`;
        const when = document.createElement("span");
        when.className = "when";
        when.textContent = hhmm(e.at);
        const what = document.createElement("span");
        what.className = "what";
        what.textContent = e.ok ? e.what : `没做成：${e.what}`;
        if (e.note) {
            const why = document.createElement("span");
            why.className = "why";
            why.textContent = e.note;
            what.appendChild(why);
        }
        row.append(when, what);
        box.appendChild(row);
    }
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
