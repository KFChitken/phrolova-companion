import { outfitChoice, wearingPart, type OutfitChoice, type OutfitItem, type OutfitWardrobe } from "../../shared/outfits";

/** Shared by the pet's separate hide-parts window and the workshop's model tab. */
export function outfitControls(w: OutfitWardrobe, current: OutfitChoice | undefined, change: (next: OutfitChoice) => void): HTMLElement {
    const root = document.createElement("div");
    root.className = "outfit-controls";
    const selection = current ?? outfitChoice(w);
    function select(label: string, items: OutfitItem[], active: string, update: (id: string) => void, empty?: string): void {
        const row = document.createElement("label");
        row.append(label);
        const field = document.createElement("select");
        field.setAttribute("aria-label", label);
        if (empty !== undefined) field.add(new Option(empty, ""));
        for (const item of items) field.add(new Option(item.label, item.id));
        field.value = active;
        field.onchange = () => update(field.value);
        row.append(field);
        root.append(row);
    }
    select("造型", w.looks, current?.look ?? "", look => {
        if (look) change({ ...selection, look });
    }, current ? undefined : "保留以前的开关组合");
    if (!current) return root;
    const look = w.looks.find(l => l.id === current.look)!;
    const parts = document.createElement("fieldset");
    const legend = document.createElement("legend");
    legend.textContent = "本套衣物与配饰";
    parts.append(legend);
    const setParts = (delta: string[]): void => change({ ...current, changed: { ...current.changed, [look.id]: delta } });
    const actions = document.createElement("div");
    for (const [text, wear] of [["穿上全部", true], ["脱下全部", false]] as const) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = text;
        button.onclick = () => setParts(look.parts.filter(p => (p.defaultOn !== false) !== wear).map(p => p.id));
        actions.append(button);
    }
    if (look.parts.length) parts.append(actions);
    for (const part of look.parts) {
        const label = document.createElement("label");
        const check = document.createElement("input");
        check.type = "checkbox";
        check.dataset.outfitPart = part.id;
        check.checked = wearingPart(current, part);
        check.onchange = () => {
            const delta = new Set(current.changed[look.id] ?? []);
            if (check.checked === (part.defaultOn !== false)) delta.delete(part.id);
            else delta.add(part.id);
            setParts([...delta]);
        };
        label.append(check, part.label);
        parts.append(label);
    }
    if (look.parts.length) root.append(parts);
    for (const [key, label] of [["bra", "胸衣"], ["briefs", "底裤"]] as const) {
        if (w[key].length) select(label, w[key], current[key] ?? "", id => change({ ...current, [key]: id || null }), "不穿");
    }
    return root;
}
