// 「管理模型」: every model in the wardrobe (the pet and the workshop share it), by game, then character. Tick several to
// delete them together (the main process asks first, and offers the Trash for their folders), or to put them under
// another game / character by hand.
import { groupByGame, type GameGroup, type ModelsWindowItem, type ModelsWindowState, OTHER_GAME } from "../../shared/wardrobe";

const api = window.companion.models;

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const list = $<HTMLDivElement>("list");
const summary = $<HTMLSpanElement>("summary");
const filter = $<HTMLInputElement>("filter");
const picked = $<HTMLSpanElement>("picked");
const clearBtn = $<HTMLButtonElement>("clear");
const regroupBtn = $<HTMLButtonElement>("regroup");
const deleteBtn = $<HTMLButtonElement>("delete");

let state: ModelsWindowState = { items: [], games: [] };
const selected = new Set<string>();
/** Groups folded shut ("game" or "game/character") */
const folded = new Set<string>(JSON.parse(localStorage.getItem("models.folded") ?? "[]") as string[]);
/** The model row clicked last, for shift-click ranges */
let anchor: string | null = null;
let menu: HTMLElement | null = null;
let busy = false;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { cls?: string } = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
    const { cls, ...rest } = props;
    const e = Object.assign(document.createElement(tag), rest);
    if (cls) e.className = cls;
    e.append(...kids);
    return e;
}

async function load(): Promise<void> {
    state = await api.get();
    const have = new Set(state.items.map((m) => m.path));
    for (const p of [...selected]) if (!have.has(p)) selected.delete(p);
    render();
}

const matches = (m: ModelsWindowItem, label: string, q: string): boolean =>
    !q || [label, m.name, m.path, m.place.game, m.place.character ?? ""].some((s) => s.toLowerCase().includes(q));

/** The groups as shown: filtered by the search box (a game or character whose name matches keeps all its models) */
function shown(): GameGroup<ModelsWindowItem>[] {
    const q = filter.value.trim().toLowerCase();
    const groups = groupByGame(state.items);
    if (!q) return groups;
    const out: GameGroup<ModelsWindowItem>[] = [];
    for (const g of groups) {
        const characters = g.characters
            .map((c) => ({ ...c, items: c.items.filter(({ item, label }) => matches(item, label, q)) }))
            .filter((c) => c.items.length);
        if (characters.length) out.push({ ...g, characters, total: characters.reduce((n, c) => n + c.items.length, 0) });
    }
    return out;
}

/** Model rows in the order they are drawn (for shift-click ranges) */
let order: string[] = [];

function groupBox(paths: string[]): HTMLInputElement {
    const box = el("input", { type: "checkbox" });
    const n = paths.filter((p) => selected.has(p)).length;
    box.checked = n > 0 && n === paths.length;
    box.indeterminate = n > 0 && n < paths.length;
    box.addEventListener("click", (e) => e.stopPropagation());
    box.addEventListener("change", () => {
        for (const p of paths) {
            if (box.checked) selected.add(p);
            else selected.delete(p);
        }
        render();
    });
    return box;
}

function render(): void {
    const searching = !!filter.value.trim();
    const groups = shown();
    order = [];
    const rows: HTMLElement[] = [];
    for (const g of groups) {
        const gPaths = g.characters.flatMap((c) => c.items.map((x) => x.item.path));
        const gKey = g.game;
        const gOpen = searching || !folded.has(gKey);
        const gRow = el(
            "div",
            { cls: "row game" },
            el("span", { cls: "twist", textContent: gOpen ? "▾" : "▸" }),
            groupBox(gPaths),
            el("span", { cls: "name", textContent: g.game }),
            el("span", { cls: "count", textContent: `${g.total}` })
        );
        gRow.dataset["game"] = g.game;
        gRow.addEventListener("click", () => toggleFold(gKey));
        rows.push(gRow);
        if (!gOpen) continue;
        for (const c of g.characters) {
            const loose = c.character === null;
            const cKey = `${g.game}/${c.character ?? ""}`;
            const cOpen = loose || searching || !folded.has(cKey);
            if (!loose) {
                const cRow = el(
                    "div",
                    { cls: "row character" },
                    el("span", { cls: "twist", textContent: cOpen ? "▾" : "▸" }),
                    groupBox(c.items.map((x) => x.item.path)),
                    el("span", { cls: "name", textContent: c.character! }),
                    el("span", { cls: "count", textContent: `${c.items.length}` })
                );
                cRow.dataset["character"] = c.character!;
                cRow.addEventListener("click", () => toggleFold(cKey));
                rows.push(cRow);
            } else if (g.characters.length > 1 || g.game !== OTHER_GAME) {
                rows.push(el("div", { cls: "row character" }, el("span", { cls: "twist" }), el("span", { cls: "name dim", textContent: g.game === OTHER_GAME ? "没分角色" : "没认出是谁" })));
            }
            if (!cOpen) continue;
            for (const { item, label } of c.items) rows.push(modelRow(item, label, loose && g.game === OTHER_GAME && g.characters.length === 1));
        }
    }
    if (!rows.length) rows.push(el("div", { cls: "empty", textContent: state.items.length ? "没有名字对得上的模型" : "衣柜里还没有模型：点上面的「添加模型…」或「添加文件夹…」" }));
    const top = list.scrollTop;
    list.replaceChildren(...rows);
    list.scrollTop = top;

    const games = groupByGame(state.items).length;
    summary.textContent = state.items.length ? `共 ${state.items.length} 套 · ${games} 个分类 · 桌宠和工坊共用` : "";
    const n = selected.size;
    picked.textContent = n ? `已选 ${n} 套` : "勾选模型可以一起删除或改归类";
    picked.classList.toggle("dim", !n);
    clearBtn.hidden = !n;
    regroupBtn.disabled = !n || busy;
    deleteBtn.disabled = !n || busy;
    deleteBtn.textContent = n > 1 ? `删除 ${n} 套…` : "删除…";
}

function modelRow(m: ModelsWindowItem, label: string, loose: boolean): HTMLElement {
    order.push(m.path);
    const box = el("input", { type: "checkbox", checked: selected.has(m.path) });
    const tags: HTMLElement[] = [];
    if (m.wearing) tags.push(el("span", { cls: "tag wearing", textContent: "正在穿", title: "桌宠现在穿的就是这套" }));
    if (m.onStage) tags.push(el("span", { cls: "tag stage", textContent: "工坊台上", title: "工坊的台上有人穿着这套" }));
    if (m.missing) tags.push(el("span", { cls: "tag missing", textContent: "找不到文件", title: "文件被移走或删掉了" }));
    if (m.place.manual) tags.push(el("span", { cls: "tag", textContent: "手动", title: "是你手动归到这里的" }));
    const more = el("button", { cls: "more", textContent: "⋯", title: "更多" });
    const file = m.path.split(/[\\/]/).pop() ?? "";
    const row = el(
        "div",
        { cls: `row model${loose ? " loose" : ""}${m.missing ? " missing" : ""}${selected.has(m.path) ? " sel" : ""}`, title: m.path },
        box,
        el("span", { cls: "name", textContent: label }),
        el("span", { cls: "file", textContent: file }),
        ...tags,
        more
    );
    row.dataset["path"] = m.path;
    const toggle = (shift: boolean): void => {
        const on = !selected.has(m.path);
        if (shift && anchor && order.includes(anchor)) {
            const [a, b] = [order.indexOf(anchor), order.indexOf(m.path)].sort((x, y) => x - y);
            for (const p of order.slice(a!, b! + 1)) selected.add(p);
        } else if (on) selected.add(m.path);
        else selected.delete(m.path);
        anchor = m.path;
        render();
    };
    box.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggle(e.shiftKey);
    });
    row.addEventListener("click", (e) => toggle(e.shiftKey));
    more.addEventListener("click", (e) => {
        e.stopPropagation();
        openMenu(more, m);
    });
    row.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        openMenu(row, m, e);
    });
    return row;
}

function toggleFold(key: string): void {
    if (folded.has(key)) folded.delete(key);
    else folded.add(key);
    localStorage.setItem("models.folded", JSON.stringify([...folded]));
    render();
}

function closeMenu(): void {
    menu?.remove();
    menu = null;
}

/** ⋯ / right-click on a model: the same as ticking only it, plus 在访达中显示 */
function openMenu(anchorEl: HTMLElement, m: ModelsWindowItem, at?: MouseEvent): void {
    closeMenu();
    const entry = (label: string, run: () => void, disabled = false): HTMLButtonElement => {
        const b = el("button", { textContent: label, disabled });
        b.addEventListener("click", () => {
            closeMenu();
            run();
        });
        return b;
    };
    menu = el(
        "div",
        { cls: "ctx-menu" },
        entry("在访达中显示", () => api.reveal(m.path), m.missing),
        entry("归到…", () => openRegroup([m.path])),
        ...(m.place.manual ? [entry("恢复自动归类", () => api.setGroup([m.path], null))] : []),
        entry("删除…", () => void remove([m.path]))
    );
    document.body.append(menu);
    const r = anchorEl.getBoundingClientRect();
    const x = at ? at.clientX : r.right - 150;
    const y = at ? at.clientY : r.bottom + 2;
    const mr = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - mr.width - 4))}px`;
    menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - mr.height - 4))}px`;
}

async function remove(paths: string[]): Promise<void> {
    if (busy || !paths.length) return;
    busy = true;
    render();
    try {
        const done = await api.remove(paths);
        if (done) for (const p of paths) selected.delete(p);
    } finally {
        busy = false;
        await load();
    }
}

/** 「归到…」: a game (one we know, or a new one) and a character in it (empty: not any one) */
function openRegroup(paths: string[]): void {
    const items = state.items.filter((m) => paths.includes(m.path));
    if (!items.length) return;
    const first = items[0]!.place;
    const same = items.every((m) => m.place.game === first.game && m.place.character === first.character);
    const NEW = "\u0000new";
    const gameSel = el("select");
    for (const g of state.games) gameSel.append(el("option", { value: g.game, textContent: g.game === OTHER_GAME ? "其他（不属于上面的游戏）" : g.game }));
    gameSel.append(el("option", { value: NEW, textContent: "新的游戏…" }));
    gameSel.value = same ? first.game : (state.games[0]?.game ?? OTHER_GAME);
    const newGame = el("input", { type: "text", placeholder: "游戏名，比如 明日方舟", hidden: true });
    const charInput = el("input", { type: "text", placeholder: "留空 = 不分角色" });
    charInput.value = same ? (first.character ?? "") : "";
    const datalist = el("datalist", { id: "regroup-characters" });
    charInput.setAttribute("list", datalist.id);
    const fillCharacters = (): void => {
        const g = state.games.find((x) => x.game === gameSel.value);
        datalist.replaceChildren(...(g?.characters ?? []).map((c) => el("option", { value: c })));
        newGame.hidden = gameSel.value !== NEW;
    };
    gameSel.addEventListener("change", () => {
        charInput.value = "";
        fillCharacters();
    });
    fillCharacters();
    const ok = el("button", { cls: "primary", textContent: "好" });
    const cancel = el("button", { textContent: "取消" });
    const auto = el("button", { textContent: "恢复自动归类", title: "按文件名和模型里写的名字重新判断", disabled: !items.some((m) => m.place.manual) });
    const sheet = el(
        "div",
        { cls: "sheet" },
        el("h2", { textContent: items.length > 1 ? `把 ${items.length} 套模型归到…` : `把「${items[0]!.name}」归到…` }),
        el("div", { cls: "sub", textContent: "只改它在衣柜和工坊里放在哪一组，电脑上的文件不动。" }),
        el("label", {}, el("span", { textContent: "游戏" }), gameSel),
        newGame,
        el("label", {}, el("span", { textContent: "角色" }), charInput),
        datalist,
        el("div", { cls: "buttons" }, auto, el("span", { cls: "grow" }), cancel, ok)
    );
    const back = el("div", { cls: "sheet-back" }, sheet);
    back.dataset["sheet"] = "regroup";
    const close = (): void => back.remove();
    cancel.addEventListener("click", close);
    back.addEventListener("click", (e) => {
        if (e.target === back) close();
    });
    auto.addEventListener("click", () => {
        api.setGroup(paths, null);
        close();
    });
    ok.addEventListener("click", () => {
        const game = (gameSel.value === NEW ? newGame.value : gameSel.value).trim();
        if (!game) {
            newGame.focus();
            return;
        }
        api.setGroup(paths, { game, character: charInput.value.trim() || null });
        close();
    });
    sheet.addEventListener("keydown", (e) => {
        if (e.key === "Enter") ok.click();
        if (e.key === "Escape") close();
    });
    document.body.append(back);
    charInput.focus();
}

filter.addEventListener("input", () => render());
clearBtn.addEventListener("click", () => {
    selected.clear();
    render();
});
regroupBtn.addEventListener("click", () => openRegroup([...selected]));
deleteBtn.addEventListener("click", () => void remove([...selected]));
$("add-files").addEventListener("click", () => void api.addFiles());
$("add-folder").addEventListener("click", () => void api.addFolder());
window.addEventListener("pointerdown", (e) => {
    if (menu && !menu.contains(e.target as Node)) closeMenu();
});
window.addEventListener("keydown", (e) => {
    if (document.querySelector(".sheet-back")) return;
    const typing = e.target instanceof HTMLInputElement;
    if (e.key === "Escape") closeMenu();
    if (!typing && (e.key === "Delete" || e.key === "Backspace") && selected.size) void remove([...selected]);
    if (!typing && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        for (const p of order) selected.add(p);
        render();
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        filter.focus();
    }
});
api.onRefresh(() => void load());
window.addEventListener("focus", () => void load());
void load();

// hooks for the automatic tests
(window as unknown as { __models: unknown }).__models = { selected, state: () => state, load };
