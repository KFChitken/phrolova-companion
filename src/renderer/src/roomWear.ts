// 「她在这里穿」 in a room's settings (the study-style rooms and the rooms she walks around in): which of her models
// she wears in this room, and which of its parts she has off here. Another model loads her again (the page darkens
// first); parts are seen at once. Hovering a part makes it blink in the room, so you can tell which one it is.
import type { PartChoice } from "../../shared/parts";
import { partWords, type WearState } from "../../shared/roomWear";
import type { PartsControl } from "./modelParts";
import type { Stage } from "./stage";

export interface WearBoxApi {
    setWearModel: (model: string | null) => Promise<{ changed: boolean; wear: WearState } | null>;
    setWearParts: (model: string, hidden: string[] | null) => Promise<WearState | null>;
}

export interface WearBox {
    /** Shows the box (opening its panel is the page's) */
    reveal(): void;
    /** Tests: what the box shows */
    readonly wear: WearState;
}

const CLOTHES = "衣服/饰品";

/** A part shown in the box: one of her clothes or things she wears, not her face, hair or skin */
/** Sticker-style expression sheets (sweat drops, "?" marks…) look like clothes by name but are part of her face */
const FACE_STICKERS = /facial|表情|漫符|bqb/i;

export function wearableParts(stage: Stage): string[] {
    const { parts, kinds, unseen } = stage.parts;
    return parts.filter((p, i) => kinds[i] === CLOTHES && !unseen.includes(p) && !FACE_STICKERS.test(p));
}

export function setupWearBox(o: {
    box: HTMLElement;
    wear: WearState;
    stage: Stage | null;
    parts: PartsControl | null;
    api: WearBoxApi;
    /** The room is called (书房, 卧室…) */
    roomWord: string;
    /** She changes into another model: darken, then load the page again */
    changeClothes: () => void;
}): WearBox {
    let wear = o.wear;
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
        const e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text !== undefined) e.textContent = text;
        return e;
    };

    // ---------- which model ----------
    const select = el("select", "grow");
    select.id = "wear-model";
    const modelRow = el("div", "row");
    modelRow.append(select);
    const fillModels = (): void => {
        const petName = wear.pet ? (wear.pet.hers || !wear.choices.length ? wear.pet.name : `桌宠现在穿的不是她，这里穿${wear.name ?? "她"}`) : null;
        select.replaceChildren(new Option(petName ? `跟桌宠一样（${petName}）` : "跟桌宠一样", ""), ...wear.choices.map((c) => new Option(c.name, c.path)));
        select.value = wear.own.model ?? "";
        select.disabled = !wear.choices.length;
    };
    select.addEventListener("change", async () => {
        const res = await o.api.setWearModel(select.value || null);
        if (!res) return;
        wear = res.wear;
        if (res.changed) o.changeClothes();
        else render();
    });

    // ---------- her parts off here ----------
    const partsHead = el("div", "wear-sub");
    const grid = el("div", "wear-parts");
    const allOn = el("button", undefined, "全部戴上");
    allOn.id = "wear-all-on";
    const usual = el("button", undefined, "跟这套平时一样");
    usual.id = "wear-usual";
    const buttons = el("div", "row");
    buttons.append(el("span", "grow"), allOn, usual);
    const note = el("div", "note");
    const listed = o.stage ? wearableParts(o.stage) : [];

    const applyParts = (next: WearState | null): void => {
        if (!next) return;
        wear = next;
        o.parts?.apply(wear.parts as PartChoice);
        render();
    };
    const setHidden = async (hidden: string[] | null): Promise<void> => {
        if (!wear.model) return;
        applyParts(await o.api.setWearParts(wear.model, hidden));
    };
    allOn.addEventListener("click", () => void setHidden(wear.parts.hidden.filter((k) => !listed.includes(k))));
    usual.addEventListener("click", () => void setHidden(null));

    const fillParts = (): void => {
        const showing = !!o.stage && !!wear.model && listed.length > 0;
        partsHead.hidden = grid.hidden = buttons.hidden = !showing;
        if (!showing) return;
        partsHead.textContent = `这套在${o.roomWord}里摘掉：${wear.ownParts ? "" : "（现在跟桌宠那边一样）"}`;
        const hidden = new Set(wear.parts.hidden);
        grid.replaceChildren(
            ...listed.map((key) => {
                const label = el("label");
                const box = el("input");
                box.type = "checkbox";
                box.checked = hidden.has(key);
                box.dataset["part"] = key;
                box.addEventListener("change", () => {
                    const next = new Set(wear.parts.hidden);
                    if (box.checked) next.add(key);
                    else next.delete(key);
                    void setHidden([...next]);
                });
                const words = partWords(key);
                label.append(box, el("span", undefined, words ?? key));
                if (words) label.append(el("small", undefined, key));
                label.addEventListener("mouseenter", () => o.parts?.blink({ kind: "part", name: key }));
                label.addEventListener("mouseleave", () => o.parts?.blink(null));
                return label;
            })
        );
        allOn.disabled = !listed.some((k) => hidden.has(k));
        usual.disabled = !wear.ownParts;
    };

    const render = (): void => {
        fillModels();
        fillParts();
        note.textContent = wear.choices.length
            ? `只换${o.roomWord}里的她；桌宠和别的房间不变。没设的房间跟桌宠穿。这里只列衣柜里「鸣潮 → 弗洛洛」的模型：找来的新衣服没认出是她的话，在「管理模型」里「归到… → 鸣潮 → 弗洛洛」就会出现在这里。鼠标移到配件上，它会在房间里闪。`
            : "衣柜里还没有「鸣潮 → 弗洛洛」的模型，家里先穿桌宠那套。添加她的模型后就能每个房间选一套。";
    };

    o.box.replaceChildren(modelRow, partsHead, grid, buttons, note);
    render();
    return {
        reveal(): void {
            o.box.scrollIntoView({ block: "nearest" });
            select.focus();
        },
        get wear(): WearState {
            return wear;
        }
    };
}

/** The page after a change of clothes says so while it loads her again */
const CHANGING = "phrolova-wear-changing";
export const markChanging = (): void => sessionStorage.setItem(CHANGING, "1");
export function wasChanging(): boolean {
    const was = sessionStorage.getItem(CHANGING) === "1";
    sessionStorage.removeItem(CHANGING);
    return was;
}
