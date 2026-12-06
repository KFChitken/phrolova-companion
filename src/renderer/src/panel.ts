// Tuning panel: sliders change the arm pose live, a status card shows the pet's live state.
// Changes are saved as the current model's own setting; "apply to all" makes them the shared setting.
import { ARM_PRESETS, ARM_SLIDERS, type ArmPose, type PanelState, type PetStatus, RENDER_STYLES } from "../../shared/config";

const api = window.companion;

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const statusBox = $<HTMLDivElement>("status");
const scopeBadge = $<HTMLSpanElement>("scope");
const idleNote = $<HTMLDivElement>("idle-note");
const presetsBox = $<HTMLDivElement>("presets");
const slidersBox = $<HTMLDivElement>("sliders");
const applyAllButton = $<HTMLButtonElement>("apply-all");
const useCommonButton = $<HTMLButtonElement>("use-common");

let state: PanelState | null = null;
let status: PetStatus | null = null;
let pose: ArmPose = { ...ARM_PRESETS[0]!.pose };

// ---------- sliders and presets ----------

const sliders = new Map<keyof ArmPose, { input: HTMLInputElement; value: HTMLSpanElement }>();

for (const s of ARM_SLIDERS) {
    const wrap = document.createElement("div");
    wrap.className = "slider";
    const row = document.createElement("div");
    row.className = "row";
    const label = document.createElement("b");
    label.textContent = s.label;
    const value = document.createElement("span");
    value.className = "value";
    row.append(label, value);
    const input = document.createElement("input");
    input.type = "range";
    input.min = String(s.min);
    input.max = String(s.max);
    input.step = "1";
    input.addEventListener("input", () => {
        pose[s.key] = Number(input.value);
        value.textContent = `${input.value}°`;
        sendPose();
    });
    wrap.append(row, input);
    if (s.hint) {
        const hint = document.createElement("div");
        hint.className = "hint";
        hint.textContent = s.hint;
        wrap.append(hint);
    }
    slidersBox.append(wrap);
    sliders.set(s.key, { input, value });
}

const presetButtons: HTMLButtonElement[] = [];
for (const p of ARM_PRESETS) {
    const b = document.createElement("button");
    b.textContent = p.label.replace("（默认）", "");
    b.addEventListener("click", () => {
        pose = { ...p.pose };
        renderSliders();
        sendPose();
    });
    presetsBox.append(b);
    presetButtons.push(b);
}

function sendPose(): void {
    if (!state?.modelName) return;
    api.panelSetPose({ ...pose });
    // Any change turns into this model's own setting
    if (!state.hasOwnPose) {
        state.hasOwnPose = true;
        renderScope();
    }
}

// ---------- rendering ----------

function renderSliders(): void {
    for (const [key, { input, value }] of sliders) {
        input.value = String(pose[key]);
        value.textContent = `${pose[key]}°`;
    }
}

function renderScope(): void {
    const own = !!state?.hasOwnPose;
    scopeBadge.textContent = own ? "这个模型的单独设置" : "通用设置";
    scopeBadge.classList.toggle("own", own);
    useCommonButton.disabled = !own;
}

function line(text: string, cls = ""): HTMLDivElement {
    const d = document.createElement("div");
    d.textContent = text;
    if (cls) d.className = cls;
    return d;
}

function renderStatus(): void {
    statusBox.replaceChildren();
    if (!state) return;
    if (!state.modelName) {
        statusBox.append(line("还没有模型。右键她 →「添加模型（PMX）」", "warn"));
        return;
    }
    const style = RENDER_STYLES.find((s) => s.id === state!.renderStyle)?.label ?? state.renderStyle;
    statusBox.append(
        line(`模型：${state.modelName}`),
        line(`渲染：${style} · 物理${state.physics ? "开" : "关"} · 待机动作：${state.idleMotion ?? "无"}`, "dim")
    );
    if (!status) {
        statusBox.append(line("实时：加载中…", "dim"));
        return;
    }
    const arms = status.armBones > 0 ? `手臂骨骼 ${status.armBones} 根` : "没找到手臂骨骼";
    statusBox.append(line(`实时：${status.fps} FPS · ${arms}`, status.armBones > 0 ? "ok" : "warn"));
    if (status.chest) statusBox.append(line(`胸部：${status.chest}`, "dim"));
    if (status.physicsFix) statusBox.append(line(`物理：${status.physicsFix}`, "dim"));
    if (status.missing.length) statusBox.append(line(`没找到：${status.missing.join("、")}`, "warn small"));
}

function render(): void {
    const hasModel = !!state?.modelName;
    for (const { input } of sliders.values()) input.disabled = !hasModel;
    for (const b of presetButtons) b.disabled = !hasModel;
    applyAllButton.disabled = !hasModel;
    idleNote.hidden = !state?.idleMotion;
    renderSliders();
    renderScope();
    renderStatus();
}

async function refresh(): Promise<void> {
    state = await api.panelGet();
    pose = { ...state.pose };
    render();
}

// ---------- buttons ----------

applyAllButton.addEventListener("click", async () => {
    await api.panelApplyToAll();
    await refresh();
    applyAllButton.textContent = "已应用到所有模型 ✓";
    window.setTimeout(() => (applyAllButton.textContent = "应用到所有模型"), 1600);
});

useCommonButton.addEventListener("click", async () => {
    await api.panelUseCommon();
    await refresh();
});

$<HTMLAnchorElement>("show-config").addEventListener("click", () => api.panelShowConfig());

// ---------- start ----------

api.onStatus((s) => {
    status = s;
    renderStatus();
});
api.onPanelRefresh(() => void refresh());
void refresh();
