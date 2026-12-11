// Sheets over the workshop window that ask before doing: a name (新建文件夹), who dances which file of a dance for
// several people (选角色), and what each file of a downloaded MMD project is (导入 MMD 项目). Each resolves to the
// answer, or null when it is cancelled (Esc, the backdrop, 取消).
import { MAX_CAST } from "../../../shared/cast";
import { type BundleRole, type ProjectFile, type ProjectImport, type ProjectScan, roleFromValue, roleText, roleValue } from "../../../shared/bundle";
import type { FolderPart } from "../../../shared/dancers";
import { el } from "./ui";

/** A sheet on a dimmed backdrop; `done(null)` closes it */
function sheet<T>(build: (done: (v: T | null) => void) => HTMLElement): Promise<T | null> {
    return new Promise((resolve) => {
        const back = el("div", { cls: "sheet-back" });
        let closed = false;
        const done = (v: T | null): void => {
            if (closed) return;
            closed = true;
            back.remove();
            window.removeEventListener("keydown", onKey, true);
            resolve(v);
        };
        const onKey = (e: KeyboardEvent): void => {
            if (e.key === "Escape") {
                e.stopPropagation();
                done(null);
            }
        };
        const box = build(done);
        back.append(box);
        back.addEventListener("pointerdown", (e) => {
            if (e.target === back) done(null);
        });
        window.addEventListener("keydown", onKey, true);
        document.body.append(back);
        box.querySelector<HTMLElement>("input, select, button.primary")?.focus();
    });
}

function actions(...nodes: HTMLElement[]): HTMLElement {
    return el("div", { cls: "actions" }, ...nodes);
}

// ---------- 新建文件夹 ----------

export function askName(title: string, sub: string, initial = ""): Promise<string | null> {
    return sheet<string>((done) => {
        const input = el("input", { type: "text", value: initial, placeholder: "名字" });
        const ok = el("button", { cls: "primary", textContent: "好" });
        const cancel = el("button", { textContent: "取消" });
        const go = (): void => {
            if (input.value.trim()) done(input.value.trim());
        };
        ok.addEventListener("click", go);
        cancel.addEventListener("click", () => done(null));
        input.addEventListener("keydown", (e) => {
            if (e.key === "Enter") go();
        });
        return el("div", { cls: "sheet", data: { sheet: "name" } }, el("h2", { textContent: title }), el("div", { cls: "sub", textContent: sub }), input, actions(el("span", { cls: "grow" }), cancel, ok));
    });
}

// ---------- 选角色 ----------

export interface Dancer {
    id: number;
    name: string;
    color: string;
}

/** Where one dancer's file goes: someone on the stage, someone added with this model, or no one */
export type DancerTarget = { actor: number } | { add: string } | null;

/**
 * Who dances which file: one row per file (in the order the folder says), each with the people on the stage, 「加一个人」
 * with each wardrobe model, and 「不用」. Starts from the first file to the first person, and so on; files past the
 * people on the stage get a new person (up to four on the stage), with the selected one's model.
 */
export function chooseDancers(opts: {
    title: string;
    sub: string;
    parts: FolderPart[];
    people: Dancer[];
    models: { path: string; name: string }[];
    /** The model a new person gets at first */
    model: string | null;
}): Promise<DancerTarget[] | null> {
    return sheet<DancerTarget[]>((done) => {
        const selects: HTMLSelectElement[] = [];
        const warn = el("div", { cls: "warn-text" });
        const ok = el("button", { cls: "primary", textContent: "开始" });
        const cancel = el("button", { textContent: "取消" });
        let free = Math.max(0, MAX_CAST - opts.people.length);
        const rows = opts.parts.map((p, i) => {
            const sel = el("select", {});
            for (const d of opts.people) sel.append(el("option", { value: `p:${d.id}`, textContent: d.name }));
            const add = el("optgroup", {}) as HTMLOptGroupElement;
            add.label = "加一个人上台";
            for (const m of opts.models) add.append(el("option", { value: `add:${m.path}`, textContent: `＋ ${m.name}` }));
            if (opts.models.length) sel.append(add);
            sel.append(el("option", { value: "none", textContent: "不用" }));
            const person = opts.people[i];
            if (person) sel.value = `p:${person.id}`;
            else if (free > 0 && opts.model && opts.models.some((m) => m.path === opts.model)) {
                sel.value = `add:${opts.model}`;
                free--;
            } else sel.value = "none";
            sel.addEventListener("change", check);
            selects.push(sel);
            return el(
                "div",
                { cls: "file-row", data: { part: p.file } },
                el("div", {}, el("div", { cls: "fname", textContent: p.name }), el("div", { cls: "finfo", textContent: p.person ? `第 ${p.person} 个角色` : "" })),
                sel
            );
        });
        function check(): void {
            const vals = selects.map((s) => s.value);
            const taken = vals.filter((v) => v.startsWith("p:"));
            const adds = vals.filter((v) => v.startsWith("add:")).length;
            let msg = "";
            if (new Set(taken).size !== taken.length) msg = "同一个人选了两个文件：每人只能跳一个";
            else if (opts.people.length + adds > MAX_CAST) msg = `台上最多 ${MAX_CAST} 个人：少加几个`;
            else if (!vals.some((v) => v !== "none")) msg = "至少给一个人";
            warn.textContent = msg;
            ok.disabled = !!msg;
        }
        check();
        ok.addEventListener("click", () =>
            done(
                selects.map((s) => {
                    if (s.value.startsWith("p:")) return { actor: Number(s.value.slice(2)) };
                    if (s.value.startsWith("add:")) return { add: s.value.slice(4) };
                    return null;
                })
            )
        );
        cancel.addEventListener("click", () => done(null));
        return el(
            "div",
            { cls: "sheet", data: { sheet: "dancers" } },
            el("h2", { textContent: opts.title }),
            el("div", { cls: "sub", textContent: opts.sub }),
            el("div", { cls: "rows" }, ...rows),
            actions(warn, el("span", { cls: "grow" }), cancel, ok)
        );
    });
}

// ---------- 导入 MMD 项目 ----------

const WHAT_TEXT: Record<ProjectFile["what"], string> = {
    body: "人物动作",
    pose: "一帧的姿势",
    face: "只有表情",
    camera: "只有镜头",
    adjust: "只动调整骨（要模型带这种骨头才有用）",
    stage: "不是人的动作（舞台或道具）",
    audio: "声音",
    note: "文字说明",
    model: "舞台或道具的模型（复制进「场景道具」）"
};

/** The roles a file can be given, by what it seems to be */
function choices(f: ProjectFile): BundleRole[] {
    const people = Array.from({ length: MAX_CAST }, (_, i) => i + 1);
    const bodies = people.map((p): BundleRole => ({ kind: "body", person: p }));
    const faces = people.map((p): BundleRole => ({ kind: "face", person: p }));
    const skip: BundleRole = { kind: "skip" };
    switch (f.what) {
        case "body":
        case "pose":
            return [...bodies, { kind: "scene" }, { kind: "prop" }, skip];
        case "stage":
            return [{ kind: "scene" }, { kind: "prop" }, ...bodies, skip];
        case "face":
            return [...faces, skip];
        case "camera":
            return [{ kind: "camera" }, skip];
        case "audio":
            return [{ kind: "music" }, skip];
        case "note":
            return [{ kind: "note" }, skip];
        case "adjust":
            return [skip];
        case "model":
            return [{ kind: "scene" }, { kind: "prop" }, skip];
    }
}

const seconds = (frames: number): string => {
    const s = Math.round(frames / 30);
    return s >= 60 ? `${Math.floor(s / 60)} 分 ${s % 60} 秒` : `${s} 秒`;
};

/**
 * Each file of the picked folder with what it seems to be and a dropdown of what to take it as (first guesses
 * filled in); the new folder's name. 导入 is refused while two files are the same dancer, or there is no dancer.
 */
export function importSheet(scan: ProjectScan, into: string): Promise<ProjectImport | null> {
    return sheet<ProjectImport>((done) => {
        const name = el("input", { type: "text", value: scan.name });
        const warn = el("div", { cls: "warn-text" });
        const ok = el("button", { cls: "primary", textContent: "导入" });
        const cancel = el("button", { textContent: "取消" });
        const selects = new Map<string, HTMLSelectElement>();
        const rows = scan.files.map((f) => {
            const sel = el("select", {});
            for (const r of choices(f)) sel.append(el("option", { value: roleValue(r), textContent: roleText(r) }));
            sel.value = roleValue(f.guess);
            if (sel.value !== roleValue(f.guess)) sel.value = "skip";
            selects.set(f.rel, sel);
            const info = [WHAT_TEXT[f.what], f.frames ? `${f.frames} 帧（${seconds(f.frames)}）` : ""].filter((x) => x).join(" · ");
            const row = el(
                "div",
                { cls: "file-row", data: { rel: f.rel } },
                el("div", {}, el("div", { cls: "fname", textContent: `${f.rel}`, title: f.rel }), el("div", { cls: "finfo", textContent: info })),
                sel
            );
            const mark = (): void => {
                row.classList.toggle("off", sel.value === "skip");
            };
            sel.addEventListener("change", () => {
                mark();
                check();
            });
            mark();
            return row;
        });
        function check(): void {
            const roles = [...selects.values()].map((s) => s.value);
            const bodies = roles.filter((v) => v.startsWith("body:"));
            let msg = "";
            if (!bodies.length) msg = "至少要有一个「角色」动作";
            else if (new Set(bodies).size !== bodies.length) msg = "有两个文件选了同一个角色";
            else if (roles.filter((v) => v === "camera").length > 1) msg = "镜头只能选一个";
            else if (roles.filter((v) => v === "music").length > 1) msg = "音乐只能选一个";
            else if (!name.value.trim()) msg = "给它起个名字";
            warn.textContent = msg;
            ok.disabled = !!msg;
        }
        name.addEventListener("input", check);
        check();
        ok.addEventListener("click", () => {
            const roles: Record<string, BundleRole> = {};
            for (const [rel, s] of selects) {
                const r = roleFromValue(s.value);
                if (r && r.kind !== "skip") roles[rel] = r;
            }
            done({ token: scan.token, name: name.value.trim(), into, roles });
        });
        cancel.addEventListener("click", () => done(null));
        const left = Object.entries(scan.left);
        const notes = [
            "选好的文件会复制进「动作」，成为一个文件夹（点它就能打开），原来的文件不动。",
            scan.files.some((f) => f.what === "model") ? "舞台和道具的模型连贴图复制进「场景道具」，打开这支舞时会一起摆上台、跟着它们的动作动。" : "",
            left.length ? `还有 ${left.map(([ext, n]) => `${n} 个 ${ext}`).join("、")} 没列出（人物模型、图片、MMD 自己的项目文件），这次不导入。` : ""
        ].filter((x) => x);
        return el(
            "div",
            { cls: "sheet", data: { sheet: "import" } },
            el("h2", { textContent: `导入 MMD 项目「${scan.name}」` }),
            el("div", { cls: "sub", textContent: notes.join(" ") }),
            el("label", { cls: "line" }, "名字", name),
            el("div", { cls: "rows" }, ...rows),
            actions(warn, el("span", { cls: "grow" }), cancel, ok)
        );
    });
}
