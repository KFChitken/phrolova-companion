// 「刷新脸红」: every wardrobe model goes through natural blushing again (main/blush.ts), and a card over the view lists
// what each one got. A model can be turned off there (it then loads as it is); clicking a name puts it on the stage.

import type { BlushModelReport } from "../../../shared/workshop";
import { el, toast } from "./ui";

export interface BlushCardDeps {
    refresh: () => Promise<BlushModelReport[]>;
    set: (path: string, on: boolean) => Promise<BlushModelReport[]>;
    onProgress: (cb: (done: number, total: number) => void) => void;
    /** Puts a model on the stage (the one being edited switches to it) */
    open: (path: string) => void;
    /** Loads again the people on the stage who wear these models (all of them when null) */
    reload: (paths: string[] | null) => Promise<void>;
}

const TAG: Record<BlushModelReport["outcome"], { text: string; cls: string }> = {
    own: { text: "自带红晕，改好了", cls: "ok" },
    added: { text: "补上了红晕", cls: "ok" },
    ready: { text: "本来就好", cls: "dim" },
    skipped: { text: "没改", cls: "warn" }
};
/** Models that need a look first */
const ORDER: BlushModelReport["outcome"][] = ["skipped", "added", "own", "ready"];

export function setupBlushCard(deps: BlushCardDeps): { run: () => Promise<void> } {
    const card = document.getElementById("blush-card")!;
    const button = document.getElementById("blush-refresh") as HTMLButtonElement;
    let busy = false;
    let progress: HTMLElement | null = null;

    deps.onProgress((done, total) => {
        if (progress) progress.textContent = `正在看第 ${done} / ${total} 套…`;
    });

    const head = (): HTMLElement => {
        const close = el("button", { textContent: "×", title: "收起" });
        close.addEventListener("click", () => {
            card.hidden = true;
        });
        return el("div", { cls: "head" }, el("span", { textContent: "自然脸红" }), close);
    };

    const show = (list: BlushModelReport[]): void => {
        const count = (o: BlushModelReport["outcome"]): number => list.filter((r) => r.outcome === o && !r.off).length;
        const off = list.filter((r) => r.off).length;
        const summary = [
            `${list.length} 套`,
            count("own") ? `自带红晕改好 ${count("own")}` : "",
            count("added") ? `补上 ${count("added")}` : "",
            count("ready") ? `本来就好 ${count("ready")}` : "",
            count("skipped") ? `没改 ${count("skipped")}` : "",
            off ? `关掉 ${off}` : ""
        ].filter(Boolean).join(" · ");
        const sorted = [...list].sort((a, b) => ORDER.indexOf(a.outcome) - ORDER.indexOf(b.outcome) || a.name.localeCompare(b.name, "zh"));
        const rows = sorted.map((r) => {
            const box = el("input", { type: "checkbox", checked: !r.off, title: "勾上：加载时自动加上自然脸红；不勾：按原样加载", disabled: r.outcome === "skipped" || r.outcome === "ready" });
            box.addEventListener("change", async () => {
                box.disabled = true;
                const next = await deps.set(r.path, box.checked);
                show(next);
                await deps.reload([r.path]);
                toast(box.checked ? `「${r.name}」用自然脸红` : `「${r.name}」按原样加载`);
            });
            const name = el("button", { cls: "name", title: "放到台上看看" }, el("span", { textContent: r.name }), el("span", { cls: `tag ${r.off ? "dim" : TAG[r.outcome].cls}`, textContent: r.off ? "关掉了" : TAG[r.outcome].text }));
            name.addEventListener("click", () => deps.open(r.path));
            return el("li", {}, box, el("div", { cls: "what" }, name, el("div", { cls: "detail", textContent: r.detail })));
        });
        const again = el("button", { textContent: "全部重新走一遍" });
        again.addEventListener("click", () => void run());
        card.replaceChildren(
            head(),
            el("div", { cls: "tip", textContent: "每套模型加载时自动加上：照れ 开多少红多少，最害羞（照れ2）加深红晕和粉色斜线。原文件不动。试表情：右边「表情」里的 照れ、照れ2。" }),
            el("div", { cls: "row" }, el("span", { cls: "sum", textContent: list.length ? summary : "还没看过任何模型" }), again),
            el("ul", {}, ...rows)
        );
        card.hidden = false;
    };

    const run = async (): Promise<void> => {
        if (busy) return;
        busy = true;
        button.disabled = true;
        progress = el("div", { cls: "row", textContent: "正在看衣柜里的模型…" });
        card.replaceChildren(head(), progress);
        card.hidden = false;
        try {
            const list = await deps.refresh();
            show(list);
            await deps.reload(null);
        } catch (e) {
            card.replaceChildren(head(), el("div", { cls: "tip", textContent: `没走完：${(e as Error).message}` }));
        } finally {
            progress = null;
            busy = false;
            button.disabled = false;
        }
    };

    button.addEventListener("click", () => void run());
    return { run };
}
