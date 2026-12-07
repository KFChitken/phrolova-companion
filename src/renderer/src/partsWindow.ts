// Hide-parts window: lists every part of the current model (one per material) and the model's own switches.
// Unticking a part hides it on the pet right away; hovering a row makes that part blink on the pet.
import { cleanPartChoice, type PartChoice, type PartsWindowState } from "../../shared/parts";

import { outfitControls } from "./outfitControls";

const api = window.companion;

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const modelLine = $<HTMLParagraphElement>("model");
const message = $<HTMLDivElement>("message");
const switchesCard = $<HTMLDivElement>("switches-card");
const switchesBox = $<HTMLDivElement>("switches");
const partsCard = $<HTMLDivElement>("parts-card");
const partsBox = $<HTMLDivElement>("parts");
const count = $<HTMLSpanElement>("count");
const showAllButton = $<HTMLButtonElement>("show-all");

let state: PartsWindowState | null = null;
let choice: PartChoice = { hidden: [], switchesOn: [] };
/** The row just ticked or unticked: it does not blink again until the mouse moves to another row */
let quiet: string | null = null;

function hover(kind: "part" | "switch", name: string): void {
    if (quiet === `${kind}:${name}`) return;
    quiet = null;
    api.partsBlink({ kind, name });
}

function toggled(kind: "part" | "switch", name: string): void {
    quiet = `${kind}:${name}`;
    api.partsBlink(null);
}

function send(): void {
    api.partsSet(choice);
    render();
}

function row(opts: {
    name: string;
    checked: boolean;
    off: boolean;
    tag?: string;
    tagClass?: string;
    title?: string;
    onHover: () => void;
    onChange: (checked: boolean) => void;
}): HTMLLabelElement {
    const label = document.createElement("label");
    label.className = "item" + (opts.off ? " off" : "");
    if (opts.title) label.title = opts.title;
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = opts.checked;
    box.addEventListener("change", () => opts.onChange(box.checked));
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = opts.name;
    label.append(box, name);
    if (opts.tag) {
        const tag = document.createElement("span");
        tag.className = "tag" + (opts.tagClass ? " " + opts.tagClass : "");
        tag.textContent = opts.tag;
        label.append(tag);
    }
    label.addEventListener("mouseenter", opts.onHover);
    return label;
}

function render(): void {
    const model = state?.model ?? null;
    modelLine.textContent = state?.modelName ? `正在穿：${state.modelName}` : "";
    message.hidden = true;
    switchesCard.hidden = true;
    partsCard.hidden = true;
    showAllButton.disabled = true;

    if (!state?.modelName) {
        message.textContent = "她还没有穿模型。右键她（或点菜单栏的音符）→「添加模型」。";
        message.hidden = false;
        return;
    }
    if (!model) {
        message.textContent = "她正在换衣服，稍等一下……";
        message.hidden = false;
        return;
    }
    if (model.parts.length === 0 && model.switches.length === 0) {
        message.textContent = "这个模型只有一整块，没有可以单独藏起来的部件。";
        message.hidden = false;
        return;
    }

    const hidden = new Set(choice.hidden);
    const on = new Set(choice.switchesOn);
    const w = model.outfitWardrobe;
    $<HTMLSpanElement>("switches-kind").textContent = w ? "按造型" : "作者做好的";
    $<HTMLDivElement>("switches-hint").textContent = w ? "先选造型，再勾选要穿的部件。胸衣和底裤可以分别搭配。" : "打开开关会应用名称所写的效果。";
    const initial = w ? cleanPartChoice(model, {}).outfit : undefined;
    const original = choice.outfit && initial
        ? choice.outfit.look === initial.look && choice.outfit.bra === initial.bra && choice.outfit.briefs === initial.briefs && !Object.keys(choice.outfit.changed).length
        : on.size === 0;
    showAllButton.disabled = !hidden.size && original;
    const managed = new Set(w?.rules.map(r => r.morph));
    const named = w && choice.outfit ? [] : model.switches.filter(s => !managed.has(s.name));

    switchesBox.replaceChildren(
        ...(w ? [outfitControls(w, choice.outfit, outfit => {
            choice = cleanPartChoice(model, { ...choice, outfit });
            api.partsBlink(null);
            send();
        })] : []),
        ...named.map((s) =>
            row({
                name: s.name,
                checked: on.has(s.name),
                off: false,
                tag: s.materials.length <= 2 ? s.materials.join("、") : `${s.materials.length} 个部件`,
                title: s.materials.length ? "会改到：" + s.materials.join("、") : undefined,
                onHover: () => hover("switch", s.name),
                onChange: (checked) => {
                    toggled("switch", s.name);
                    choice.switchesOn = choice.switchesOn.filter((name) => name !== s.name);
                    if (checked) choice.switchesOn.push(s.name);
                    choice = cleanPartChoice(model, choice);
                    send();
                }
            })
        )
    );
    switchesCard.hidden = model.switches.length === 0;

    const unseen = new Set(model.unseen);
    partsBox.replaceChildren(
        ...model.parts.map((key, i) =>
            row({
                name: key,
                checked: !hidden.has(key),
                off: hidden.has(key),
                tag: unseen.has(key) ? "平时看不见" : model.kinds[i],
                tagClass: unseen.has(key) ? "unseen" : undefined,
                title: unseen.has(key) ? "这个部件本来就是透明的，要用上面的开关才会出现" : undefined,
                onHover: () => hover("part", key),
                onChange: (checked) => {
                    toggled("part", key);
                    choice.hidden = model.parts.filter((k) => (k === key ? !checked : hidden.has(k)));
                    send();
                }
            })
        )
    );
    count.textContent = hidden.size > 0 ? `藏了 ${hidden.size} / ${model.parts.length}` : `${model.parts.length} 个`;
    partsCard.hidden = model.parts.length === 0;
}

async function refresh(): Promise<void> {
    state = await api.partsGet();
    choice = state.choice;
    render();
}

// Stop blinking when the mouse leaves a list or the window
for (const box of [switchesBox, partsBox]) {
    box.addEventListener("mouseleave", () => {
        quiet = null;
        api.partsBlink(null);
    });
}
window.addEventListener("blur", () => api.partsBlink(null));

showAllButton.addEventListener("click", () => {
    choice = state?.model ? cleanPartChoice(state.model, {}) : { hidden: [], switchesOn: [] };
    send();
});
$<HTMLButtonElement>("done").addEventListener("click", () => window.close());

api.onPartsRefresh(() => void refresh());
void refresh();
