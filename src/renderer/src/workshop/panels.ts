// The right-hand panel's five tabs: 灯光, 渲染, 表情, 姿势, 模型. Each tab builds its controls once and then only
// refreshes their values (after undo, a preset, a file, a drag on the model...).
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";

import { boneLabel, type Side } from "../../../shared/bones";
import type { LineUp, Placement } from "../../../shared/cast";
import { CHEST_MODES, CHEST_STRENGTHS, type ChestMode, type ChestStrength } from "../../../shared/chest";
import type { ArmPose } from "../../../shared/config";
import { FACE_GROUPS, FACE_PRESETS, resolvePreset } from "../../../shared/faces";
import { CURL_DEGREES, curlAngles, FINGER_LABEL, FINGERS, fingerBones, HAND_SHAPES, type Finger } from "../../../shared/hands";
import { outfitControls } from "../outfitControls";
import type { OutfitChoice } from "../../../shared/outfits";
import { cleanPartChoice } from "../../../shared/parts";
import { nameKey } from "../../../shared/poseMap";
import {
    currentLook,
    DEFAULT_SNOWBREAK,
    LIGHT_PRESETS,
    LOOKS,
    withLook,
    type Gaze,
    type WorkshopSettings,
    type WorkshopTab
} from "../../../shared/workshop";
import type { PoseEditor } from "./editor";
import type { PoseGizmo, Selection } from "./gizmo";
import { angleAround } from "./poseMath";
import { fromQuat, type Rig, toQuat } from "./rig";
import type { WorkshopScene } from "./scene";
import type { Tweaks } from "./tweak";
import { buttons, checkbox, choice, colorRow, el, note, section, slider, type SliderRow, toast } from "./ui";

const DEG = Math.PI / 180;

/** Who stands where, who looks where, and the others' poses (for the selected one) */
export interface StageCtl {
    /** How many people are on the stage */
    count: () => number;
    /** The selected one's name */
    name: () => string;
    place: () => Placement | null;
    /** `final`: the move is over (her hair and skirt start again from there) */
    setPlace: (p: Partial<Placement>, final: boolean) => void;
    lineUp: (kind: LineUp) => void;
    gaze: () => Gaze;
    setGaze: (g: Gaze) => void;
    others: () => { id: number; name: string; color: string }[];
    copyPose: (id: number, mirror: boolean) => void;
}

const GAZE_OPTIONS: { value: Gaze; label: string; title: string }[] = [
    { value: "fixed", label: "按姿势", title: "不额外转头，就是姿势里的方向" },
    { value: "camera", label: "看镜头", title: "头和眼睛转向镜头" },
    { value: "mouse", label: "跟着鼠标", title: "头和眼睛跟着鼠标" },
    { value: "other", label: "看对方", title: "看离她最近的另一个人" }
];

export interface PanelCtx {
    settings: WorkshopSettings;
    save: () => void;
    scene: WorkshopScene;
    rig: () => Rig | null;
    editor: PoseEditor;
    gizmo: PoseGizmo;
    applyLight: () => void;
    applyRender: () => void;
    /** Lights and rendering were replaced together (a look): apply both and rebuild the tabs */
    lookChanged: () => void;
    /** The pet's arm pose for the open model (「从桌宠的手臂姿势开始」) */
    petArmPose: () => ArmPose | null;
    /** What moves the selected person's chest (shared with the pet), and what it does now in words */
    chest: () => { mode: ChestMode; strength: ChestStrength; why: string } | null;
    /** Pick it for her model: saved for the pet too, and her model loads again */
    setChest: (mode: ChestMode, strength: ChestStrength) => Promise<void>;
    /** Pose from the pet's arm settings (worked out with the open model's own rest pose) */
    armPoseToPose: (arm: ArmPose) => Record<string, [number, number, number, number]>;
    /** What the last model switch could not carry over */
    missing: () => { bones: string[]; morphs: string[] } | null;
    setPartsHidden: (hidden: string[]) => void;
    setSwitches: (on: string[], outfit?: OutfitChoice) => void;
    setAutoBlink: (on: boolean) => void;
    stage: StageCtl;
    /** 边播边调: while a motion from a file is on the selected one, the face tab changes go on top of it */
    tweak: Tweaks;
    /** The name of the motion from a file on the selected one (null: none) */
    playingName: () => string | null;
}

interface Tab {
    el: HTMLElement;
    sync(): void;
}

export class Panels {
    private body = document.getElementById("panel-body")!;
    private tabs = new Map<WorkshopTab, Tab>();
    private current: WorkshopTab;

    constructor(private ctx: PanelCtx) {
        this.current = ctx.settings.tab;
        for (const b of Array.from(document.querySelectorAll<HTMLButtonElement>("#panel-tabs button"))) {
            b.addEventListener("click", () => this.show(b.dataset["tab"] as WorkshopTab));
        }
        ctx.editor.onChange(() => this.sync());
    }

    get tab(): WorkshopTab {
        return this.current;
    }

    show(tab: WorkshopTab): void {
        this.current = tab;
        this.ctx.settings.tab = tab;
        this.ctx.save();
        for (const b of Array.from(document.querySelectorAll<HTMLButtonElement>("#panel-tabs button"))) b.classList.toggle("on", b.dataset["tab"] === tab);
        let t = this.tabs.get(tab);
        if (!t) {
            t = this.build(tab);
            this.tabs.set(tab, t);
        }
        this.body.replaceChildren(t.el);
        t.sync();
        this.ctx.gizmo.active = tab === "pose";
    }

    /** A new model: tabs that list its bones / morphs / parts are built again */
    rebuild(): void {
        this.tabs.clear();
        this.show(this.current);
    }

    /** Values changed elsewhere: refresh the visible tab */
    sync(): void {
        this.tabs.get(this.current)?.sync();
    }

    /** The posing overlay selected something: show it in the bone list */
    selected(sel: Selection | null): void {
        if (this.current !== "pose") return;
        (this.tabs.get("pose") as PoseTab | undefined)?.highlight(sel);
    }

    private build(tab: WorkshopTab): Tab {
        switch (tab) {
            case "light":
                return lightTab(this.ctx);
            case "render":
                return renderTab(this.ctx);
            case "face":
                return faceTab(this.ctx);
            case "pose":
                return new PoseTab(this.ctx);
            case "model":
                return modelTab(this.ctx);
        }
    }
}

// ---------- 灯光 ----------

function lightTab(ctx: PanelCtx): Tab {
    const l = (): WorkshopSettings["light"] => ctx.settings.light;
    const changed = (): void => {
        ctx.applyLight();
        ctx.save();
        sync();
    };
    const sliders: { row: SliderRow; get: () => number }[] = [];
    const add = (label: string, get: () => number, set: (v: number) => void, min: number, max: number, step = 0.01, format?: (v: number) => string): HTMLElement => {
        const row = slider(label, get(), { min, max, step, format, input: (v) => { set(v); ctx.applyLight(); ctx.save(); syncPad(); } });
        sliders.push({ row, get });
        return row.row;
    };
    const deg = (v: number): string => `${v.toFixed(0)}°`;

    // the main light's direction: a disc seen from the camera; middle = from the front, edge = from the side
    const pad = el("div", { id: "sun-pad", title: "拖动小球：主光从哪边照过来（中间是正面，边上是侧面）" }, el("div", { cls: "her" }));
    const knob = el("div", { cls: "knob" });
    pad.append(knob);
    const syncPad = (): void => {
        const az = l().sunAzimuth * DEG;
        const elv = l().sunElevation * DEG;
        let x = Math.sin(az) * Math.cos(elv);
        const y = Math.sin(elv);
        if (Math.abs(l().sunAzimuth) > 90) x = Math.sign(x || 1) * Math.sqrt(Math.max(0, 1 - y * y));
        knob.style.left = `${50 + x * 50}%`;
        knob.style.top = `${50 - y * 50}%`;
    };
    const padMove = (e: PointerEvent): void => {
        const r = pad.getBoundingClientRect();
        let x = ((e.clientX - r.left) / r.width) * 2 - 1;
        let y = -(((e.clientY - r.top) / r.height) * 2 - 1);
        const len = Math.hypot(x, y);
        if (len > 1) {
            x /= len;
            y /= len;
        }
        const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
        l().sunElevation = Math.asin(y) / DEG;
        l().sunAzimuth = Math.atan2(x, z) / DEG;
        changed();
    };
    pad.addEventListener("pointerdown", (e) => {
        pad.setPointerCapture(e.pointerId);
        padMove(e);
        const move = (ev: PointerEvent): void => padMove(ev);
        const up = (): void => {
            pad.removeEventListener("pointermove", move);
            pad.removeEventListener("pointerup", up);
        };
        pad.addEventListener("pointermove", move);
        pad.addEventListener("pointerup", up);
    });

    const presets = buttons(
        LIGHT_PRESETS.map((p) => ({
            label: p.label,
            click: () => {
                Object.assign(ctx.settings.light, p.light);
                changed();
                rebuildColors();
            }
        }))
    );

    const colors = el("div");
    const rebuildColors = (): void => {
        colors.replaceChildren(
            colorRow("主光颜色", l().sunColor, (c) => { l().sunColor = c; ctx.applyLight(); ctx.save(); }),
            colorRow("环境光颜色", l().ambientColor, (c) => { l().ambientColor = c; ctx.applyLight(); ctx.save(); }),
            colorRow("轮廓光颜色", l().rimColor, (c) => { l().rimColor = c; ctx.applyLight(); ctx.save(); }),
            colorRow("背景颜色", l().backgroundColor, (c) => { l().backgroundColor = c; ctx.applyLight(); ctx.save(); })
        );
    };
    rebuildColors();

    const rim = checkbox("轮廓光（从背后打一圈亮边）", l().rim, (on) => { l().rim = on; changed(); });
    const shadow = checkbox("影子", l().shadow, (on) => { l().shadow = on; changed(); });
    const floor = checkbox("地面和网格", l().floor, (on) => { l().floor = on; changed(); });
    const bgColor = el("input", { type: "radio", name: "bg", checked: l().background === "color" });
    const bgClear = el("input", { type: "radio", name: "bg", checked: l().background === "transparent" });
    bgColor.addEventListener("change", () => { l().background = "color"; changed(); });
    bgClear.addEventListener("change", () => { l().background = "transparent"; changed(); });

    const root = el(
        "div",
        {},
        section("预设", presets, note("自己调好的灯光可以在左边「预设」里存下来。")),
        section(
            "主光",
            el("div", { cls: "row", style: "align-items: flex-start; gap: 12px" }, pad, el("div", { style: "flex: 1; min-width: 0" }, note("拖小球选方向；要从背后照，用下面的「水平角」。"))),
            add("水平角", () => l().sunAzimuth, (v) => (l().sunAzimuth = v), -180, 180, 1, deg),
            add("高度", () => l().sunElevation, (v) => (l().sunElevation = v), -10, 90, 1, deg),
            add("亮度", () => l().sunIntensity, (v) => (l().sunIntensity = v), 0, 3)
        ),
        section(
            "环境光",
            add("亮度", () => l().ambientIntensity, (v) => (l().ambientIntensity = v), 0, 2),
            add("上亮下暗", () => l().ambientFalloff, (v) => (l().ambientFalloff = v), 0, 1),
            note("「上亮下暗」越大，朝下的地方（下巴底、胸下、腿内侧）越暗，像真实房间里的光。")
        ),
        section("轮廓光", rim, add("亮度", () => l().rimIntensity, (v) => (l().rimIntensity = v), 0, 3)),
        section("影子", shadow, add("柔和度", () => l().shadowSoftness, (v) => (l().shadowSoftness = v), 0, 1), note("这里是地面上的影子；投在她身上的影子在「渲染 → 明暗」里开。")),
        section(
            "背景",
            el("label", { cls: "check" }, bgColor, "纯色"),
            el("label", { cls: "check" }, bgClear, "透明（格子，截图是透明 PNG）"),
            floor
        ),
        section("颜色", colors)
    );
    const sync = (): void => {
        for (const s of sliders) s.row.set(s.get());
        (rim.querySelector("input") as HTMLInputElement).checked = l().rim;
        (shadow.querySelector("input") as HTMLInputElement).checked = l().shadow;
        (floor.querySelector("input") as HTMLInputElement).checked = l().floor;
        bgColor.checked = l().background === "color";
        bgClear.checked = l().background === "transparent";
        syncPad();
    };
    return { el: root, sync };
}

// ---------- 渲染 ----------

function renderTab(ctx: PanelCtx): Tab {
    const r = (): WorkshopSettings["render"] => ctx.settings.render;
    const sliders: { row: SliderRow; get: () => number }[] = [];
    const apply = (): void => {
        ctx.applyRender();
        ctx.save();
        buildLooks();
    };
    const add = (label: string, get: () => number, set: (v: number) => void, min: number, max: number, step = 0.01, format?: (v: number) => string, title = ""): HTMLElement => {
        const row = slider(label, get(), { min, max, step, format, title, input: (v) => { set(v); apply(); } });
        sliders.push({ row, get });
        return row.row;
    };
    const times = (v: number): string => `${v.toFixed(2)}×`;
    const sb = (): WorkshopSettings["render"]["snowbreak"] => r().snowbreak;

    const styleBox = el("div");
    const snowbreak = el(
        "div",
        {},
        add("边缘光", () => sb().rim, (v) => (sb().rim = v), 0, 4, 0.01, times),
        add("边缘宽度", () => 13 - sb().rimPower, (v) => (sb().rimPower = 13 - v), 1, 12, 0.1, (v) => v.toFixed(1), "越大边缘光越宽"),
        colorRow("边缘光颜色", sb().rimColor, (c) => { sb().rimColor = c; apply(); }),
        add("脸部去阴影", () => sb().faceFlatten, (v) => (sb().faceFlatten = v), 0, 1),
        add("头发高光环", () => sb().hairShine, (v) => (sb().hairShine = v), 0, 1),
        add("饱和度", () => sb().saturation, (v) => (sb().saturation = v), 0, 2),
        buttons([{ label: "恢复默认", click: () => { r().snowbreak = { ...DEFAULT_SNOWBREAK }; apply(); sync(); } }])
    );
    const styleChoice = choice(
        "风格",
        r().style,
        [
            { value: "mmd", label: "MMD 原版" },
            { value: "snowbreak", label: "尘白禁区游戏风" }
        ],
        (v) => {
            r().style = v;
            apply();
            sync();
        }
    );
    styleBox.append(styleChoice, snowbreak);

    // one click: lights and rendering together
    const lookHint = note("");
    const lookBox = el("div");
    const buildLooks = (): void => {
        const on = currentLook(ctx.settings.light, r());
        lookBox.replaceChildren(
            buttons(
                LOOKS.map((look) => ({
                    label: look.label,
                    title: look.hint,
                    on: look.id === on,
                    id: `look-${look.id}`,
                    click: () => {
                        const next = withLook(r(), look);
                        ctx.settings.light = next.light;
                        ctx.settings.render = next.render;
                        ctx.save();
                        ctx.lookChanged();
                        toast(`换上了「${look.label}」`);
                    }
                }))
            )
        );
        lookHint.textContent = on
            ? LOOKS.find((l) => l.id === on)!.hint
            : "一键换整套灯光和渲染（不动画质、景深、物理）。鼠标停在按钮上看说明；换上之后还可以接着调。";
    };

    // light and shade
    const shadingChoice = choice(
        "明暗过渡",
        r().shading,
        [
            { value: "toon", label: "模型自带（卡通）" },
            { value: "soft", label: "柔和渐变" }
        ],
        (v) => {
            r().shading = v;
            apply();
            sync();
        }
    );
    const softBox = el(
        "div",
        {},
        add("柔和度", () => r().softness, (v) => (r().softness = v), 0, 1, 0.01, undefined, "0 = 一条清楚的明暗线（卡通），1 = 像真实光线一样慢慢变暗"),
        add("暗部深浅", () => r().shadowDepth, (v) => (r().shadowDepth = v), 0, 1, 0.01, undefined, "背光那一面有多暗")
    );
    const selfShadow = checkbox("身上的影子（头发投在脸上、手臂投在身上…）", r().selfShadow, (on) => { r().selfShadow = on; apply(); });
    const filmic = checkbox("高光柔和（像照片，亮处不会一片死白）", r().filmic, (on) => { r().filmic = on; apply(); });

    const outline = checkbox("描边", r().outline, (on) => { r().outline = on; apply(); });
    const outlineOwn = checkbox("统一描边颜色", r().outlineColor !== null, (on) => {
        r().outlineColor = on ? (outlineColorInput.value || "#000000") : null;
        apply();
    });
    const outlineColorRow = colorRow("描边颜色", r().outlineColor ?? "#000000", (c) => {
        if (r().outlineColor === null) return;
        r().outlineColor = c;
        apply();
    });
    const outlineColorInput = outlineColorRow.querySelector("input") as HTMLInputElement;
    const dof = checkbox("景深（拍脸时背景虚化）", r().dof, (on) => { r().dof = on; apply(); });
    const physics = checkbox("物理（头发、裙摆；取消勾选 = 暂停）", r().physics, (on) => { r().physics = on; apply(); });
    const bodyContact = checkbox("手臂不穿进身体（物理开着时；存下的姿势不变）", r().bodyContact, (on) => { r().bodyContact = on; apply(); });
    // her chest: the same per-model choice as the pet's right-click 胸部晃动 (changing it loads her model again)
    const chestNow = ctx.chest();
    const chestRows: (HTMLElement | null)[] = chestNow
        ? [
              choice<ChestMode>(
                  "胸部晃动",
                  chestNow.mode,
                  CHEST_MODES.map((m) => ({ value: m.id, label: m.label })),
                  (mode) => void ctx.setChest(mode, chestNow.strength)
              ),
              chestNow.mode === "model" || chestNow.mode === "off"
                  ? null
                  : choice<ChestStrength>(
                        "幅度",
                        chestNow.strength,
                        CHEST_STRENGTHS.map((s) => ({ value: s.id, label: s.label.replace("幅度：", "") })),
                        (strength) => void ctx.setChest(chestNow.mode, strength)
                    ),
              note(`现在：${chestNow.why}。和桌宠右键「胸部晃动」是同一个设置；站着也乱跳就选「自然晃动」。`)
          ]
        : [];
    const wire = checkbox("线框", r().wireframe, (on) => { r().wireframe = on; apply(); });
    const bones = checkbox("骨骼", r().bones, (on) => { r().bones = on; apply(); });

    const root = el(
        "div",
        {},
        section("一键效果", lookBox, lookHint),
        section("风格", styleBox),
        section(
            "明暗",
            shadingChoice,
            softBox,
            selfShadow,
            add("缝隙暗影", () => r().ao, (v) => (r().ao = v), 0, 2, 0.01, (v) => (v > 0 ? v.toFixed(2) : "关"), "腋下、胸下、两腿之间、衣服褶皱这些地方变暗，体积感更强"),
            filmic
        ),
        section("描边", outline, add("粗细", () => r().outlineScale, (v) => (r().outlineScale = v), 0, 4, 0.01, times), outlineOwn, outlineColorRow),
        section(
            "后期效果",
            add("泛光", () => r().bloom, (v) => (r().bloom = v), 0, 1),
            add("曝光", () => r().exposure, (v) => (r().exposure = v), 0.2, 3),
            add("对比度", () => r().contrast, (v) => (r().contrast = v), 0.2, 3),
            add("饱和度", () => r().saturation, (v) => (r().saturation = v), 0, 2),
            dof,
            add("景深强度", () => r().dofStrength, (v) => (r().dofStrength = v), 0, 1),
            add("暗角", () => r().vignette, (v) => (r().vignette = v), 0, 1)
        ),
        section(
            "画质",
            choice(
                "抗锯齿",
                r().antialias,
                [
                    { value: "off", label: "关" },
                    { value: "fxaa", label: "FXAA（快）" },
                    { value: "msaa", label: "MSAA 4×（清楚）" }
                ],
                (v) => { r().antialias = v; apply(); }
            ),
            add("画质倍数", () => r().scale, (v) => (r().scale = v), 0.5, 2, 0.25, times)
        ),
        section("物理", physics, bodyContact, ...chestRows, buttons([{ label: "重置物理", title: "头发、裙摆回到自然垂下的样子", click: () => ctx.scene.resetPhysics() }])),
        section("调试显示", wire, bones)
    );
    const sync = (): void => {
        for (const s of sliders) s.row.set(s.get());
        snowbreak.hidden = r().style !== "snowbreak";
        (styleChoice.querySelector("select") as HTMLSelectElement).value = r().style;
        (shadingChoice.querySelector("select") as HTMLSelectElement).value = r().shading;
        softBox.hidden = r().shading !== "soft";
        buildLooks();
        for (const [box, on] of [
            [selfShadow, r().selfShadow],
            [filmic, r().filmic],
            [outline, r().outline],
            [outlineOwn, r().outlineColor !== null],
            [dof, r().dof],
            [physics, r().physics],
            [bodyContact, r().bodyContact],
            [wire, r().wireframe],
            [bones, r().bones]
        ] as [HTMLElement, boolean][]) {
            (box.querySelector("input") as HTMLInputElement).checked = on;
        }
        outlineColorRow.hidden = r().outlineColor === null;
    };
    return { el: root, sync };
}

// ---------- 表情 ----------

/**
 * 边播边调's note at the top of the face / pose tab: a motion from a file is on her, so what is changed here goes on
 * top of it (with 「存进这个动作」 and 「清掉调整」 on the face tab)
 */
function tweakBanner(ctx: PanelCtx, where: "face" | "pose"): { el: HTMLElement; sync: () => void } {
    const text = el("div", { cls: "tweak-text" });
    const saveBtn = el("button", { textContent: "存进这个动作", title: "把这次调的表情（和挪过的位置）存在动作旁边，以后打开它自动带上；动作文件本身不改" });
    const clearBtn = el("button", { textContent: "清掉调整", title: "调过的表情都不要了，回到动作里原来的样子（站的位置不变）" });
    saveBtn.addEventListener("click", async () => toast(await ctx.tweak.save(), 5200));
    clearBtn.addEventListener("click", () => ctx.tweak.clearFace());
    const row = el("div", { cls: "row" }, saveBtn, clearBtn);
    const box = el("div", { cls: "tweak-banner" }, text, ...(where === "face" ? [row] : []));
    const sync = (): void => {
        const name = ctx.playingName();
        box.hidden = !name;
        if (!name) return;
        text.textContent =
            where === "face"
                ? `正在播「${name}」：这里调的表情只加在这次播放上，盖过动作里的这一项，动作文件不变。`
                : `正在播「${name}」：拖脚下的圈挪位置、拖箭头转身，只留在这次播放上。想改骨骼，先点时间轴上的「取出这一帧」。`;
        saveBtn.hidden = !ctx.tweak.canSave();
        saveBtn.disabled = !ctx.tweak.unsaved();
        saveBtn.textContent = ctx.tweak.unsaved() || !ctx.tweak.any() ? "存进这个动作" : "已存进动作 ✓";
        clearBtn.disabled = !Object.keys(ctx.tweak.morphs()).length;
    };
    return { el: box, sync };
}

function faceTab(ctx: PanelCtx): Tab {
    const rig = ctx.rig();
    const ed = ctx.editor;
    if (!rig) return { el: note("还没有打开模型。"), sync: () => {} };
    const rows = new Map<string, { row: SliderRow; group: string }>();
    const missingNote = note("", true);
    missingNote.hidden = true;
    const morphs = rig.loaded.morphs.filter((m) => !rig.switchNames.has(m.name));
    const tw = ctx.tweak;
    // a motion from a file is on her: the face goes on top of it, not into her pose
    const values = (): Record<string, number> => (tw.active() ? tw.morphs() : ed.pose.morphs);
    const begin = (): void => (tw.active() ? tw.begin() : ed.begin());
    const end = (): void => (tw.active() ? tw.end() : ed.end());
    const banner = tweakBanner(ctx, "face");

    const presets = buttons([
        ...FACE_PRESETS.map((p) => ({
            label: p.label,
            click: () => {
                const r = resolvePreset(p, morphs.map((m) => m.name));
                begin();
                if (tw.active()) tw.setMany(r.set);
                else ed.setMorphs(r.set, true);
                end();
                missingNote.hidden = r.missing.length === 0;
                missingNote.textContent = r.missing.length ? `这个模型没有：${r.missing.join("、")}，已跳过。` : "";
            }
        })),
        {
            label: "清零",
            title: "所有表情回到 0（正在播动作时：调过的都不要了，回到动作里原来的表情）",
            click: () => {
                if (tw.active()) tw.clearFace();
                else {
                    ed.begin();
                    ed.setMorphs({}, true);
                    ed.end();
                }
                missingNote.hidden = true;
            }
        }
    ]);
    const blink = checkbox("自动眨眼", ctx.settings.autoBlink, (on) => ctx.setAutoBlink(on));
    const gaze = choice<Gaze>(
        "视线",
        ctx.stage.gaze(),
        GAZE_OPTIONS.filter((o) => o.value !== "other" || ctx.stage.count() > 1).map((o) => ({ value: o.value, label: o.value === "fixed" ? "按姿势（不额外转）" : o.label })),
        (v) => ctx.stage.setGaze(v)
    );
    const gazeSelect = gaze.querySelector("select")!;
    const search = el("input", { type: "search", placeholder: "搜索表情名" });
    let onlyChanged = false;
    const changedBox = checkbox("只看改过的", false, (on) => {
        onlyChanged = on;
        filter();
    });
    const groups = el("div");
    for (const g of FACE_GROUPS) {
        const list = morphs.filter((m) => (g.category === 4 ? m.category === 4 || m.category === 0 : m.category === g.category));
        if (!list.length) continue;
        const box = el("div", { cls: "section", data: { group: g.label } }, el("h3", { textContent: `${g.label}（${list.length}）` }));
        for (const m of list) {
            const row = slider(m.name, (values()[m.name] ?? 0) * 100, {
                min: 0,
                max: 100,
                step: 1,
                format: (v) => `${v.toFixed(0)}%`,
                begin,
                end,
                input: (v) => (tw.active() ? tw.set(m.name, v / 100) : ed.setMorph(m.name, v / 100))
            });
            row.row.classList.add("morph-row");
            row.row.dataset["morph"] = m.name;
            rows.set(m.name, { row, group: g.label });
            box.append(row.row);
        }
        groups.append(box);
    }
    const filter = (): void => {
        const q = nameKey(search.value).toLowerCase();
        const now = values();
        for (const [name, { row }] of rows) {
            const changed = (now[name] ?? 0) > 0;
            row.row.hidden = (q !== "" && !nameKey(name).toLowerCase().includes(q)) || (onlyChanged && !changed);
        }
        for (const box of Array.from(groups.children) as HTMLElement[]) {
            const any = Array.from(box.querySelectorAll<HTMLElement>(".morph-row")).some((r) => !r.hidden);
            (box as HTMLElement).hidden = !any;
        }
    };
    search.addEventListener("input", filter);
    const root = el(
        "div",
        {},
        banner.el,
        section("常用组合", presets, missingNote),
        section("眨眼和视线", blink, gaze, note("想让她盯着某处看：在「姿势」分页拖紫色准星。")),
        section(`全部表情（${morphs.length}）`, el("div", { cls: "row" }, search), changedBox),
        groups
    );
    const sync = (): void => {
        const now = values();
        for (const [name, { row }] of rows) {
            const w = now[name] ?? 0;
            row.set(w * 100);
            row.row.classList.toggle("changed", w > 0);
        }
        if (onlyChanged) filter();
        gazeSelect.value = ctx.stage.gaze();
        banner.sync();
    };
    return { el: root, sync };
}

// ---------- 姿势 ----------

class PoseTab implements Tab {
    el: HTMLElement;
    private boneRows = new Map<string, { block: HTMLElement; rot: SliderRow[]; pos: SliderRow[] }>();
    private fingerRows = new Map<string, SliderRow>();
    private ikBoxes = new Map<string, HTMLInputElement>();
    private placeRows: SliderRow[] = [];
    private gazeButtons = new Map<Gaze, HTMLButtonElement>();
    private list = el("div");
    private banner: { el: HTMLElement; sync: () => void } | null = null;

    constructor(private ctx: PanelCtx) {
        const rig = ctx.rig();
        const ed = ctx.editor;
        if (!rig) {
            this.el = note("还没有打开模型。");
            return;
        }
        const s = ctx.settings;
        const top = buttons([
            {
                label: "重置全身",
                title: "所有骨骼回到模型原本的姿势（表情不动）",
                click: () => {
                    const pose = { ...ed.pose, bones: {} };
                    delete pose.ikOff;
                    ed.replace(pose, "reset");
                }
            },
            {
                label: "从桌宠的手臂开始",
                title: "手臂放下、手指放松，和桌宠现在的样子一样",
                click: () => {
                    const arm = ctx.petArmPose();
                    if (!arm) return;
                    const pose = { ...ed.pose, bones: { ...ed.pose.bones } };
                    for (const [name, r] of Object.entries(ctx.armPoseToPose(arm))) pose.bones[name] = { r };
                    ed.replace(pose, "pet-arms");
                }
            },
            { label: "镜像整个姿势", title: "左右互换", click: () => ed.mirrorAll() }
        ]);
        const sym = checkbox("左右对称（改一边，另一边跟着镜像）", s.symmetry, (on) => {
            s.symmetry = on;
            ed.symmetry = on;
            ctx.save();
        });
        const all = checkbox("显示全部骨骼（手指、扭转骨、配饰）", s.allBones, (on) => {
            s.allBones = on;
            ctx.save();
            this.buildList();
        });
        const local = checkbox("旋转圈跟着骨骼转", s.localAxes, (on) => {
            s.localAxes = on;
            ctx.save();
        }, "关掉时三个圈固定为上下、左右、前后");

        // 脚钉住: one switch per leg (its foot IK and toe IK together)
        const legs = el("div");
        for (const side of ["左", "右"] as Side[]) {
            const foot = rig.handles.feet[side];
            if (!foot) continue;
            const names = [foot.ik, ...(foot.toeIk ? [foot.toeIk] : [])];
            const box = checkbox(`${side}脚钉住`, !(ed.pose.ikOff ?? []).includes(foot.ik), (on) => {
                ed.begin();
                for (const n of names) ed.setIk(n, on);
                ed.end();
            }, "开着：拖脚上的橙色方块摆腿，膝盖自动弯；关掉：可以直接转大腿、膝盖、脚踝");
            this.ikBoxes.set(foot.ik, box.querySelector("input") as HTMLInputElement);
            legs.append(box);
        }

        // hand shapes
        const hands = el("div");
        for (const side of ["左", "右"] as Side[]) {
            const have = FINGERS.filter((f) => fingerBones(rig.bones.map((b) => b.name), side, f).length > 0);
            if (!have.length) continue;
            hands.append(
                el("div", { cls: "row" }, el("label", { cls: "name", textContent: `${side}手` })),
                buttons(
                    HAND_SHAPES.map((h) => ({
                        label: h.label,
                        click: () => {
                            ed.begin();
                            for (const f of have) this.setCurl(side, f, h.curl[f]);
                            ed.end();
                        }
                    }))
                )
            );
            for (const f of have) {
                const row = slider(FINGER_LABEL[f], this.curlOf(side, f) * 100, {
                    min: 0,
                    max: 100,
                    step: 1,
                    format: (v) => `${v.toFixed(0)}%`,
                    begin: () => ed.begin(),
                    end: () => ed.end(),
                    input: (v) => this.setCurl(side, f, v / 100)
                });
                this.fingerRows.set(side + f, row);
                hands.append(row.row);
            }
        }

        this.banner = tweakBanner(ctx, "pose");
        this.el = el(
            "div",
            {},
            this.banner.el,
            ...this.stageSections(),
            section("整体", top, sym, all, local),
            legs.childElementCount ? section("腿", legs) : null,
            section(
                "怎么摆",
                note("点关节上的白点，出现三个圈：拖圈绕那个方向转，拖圈里面自由转。黄色菱形拖手，橙色方块拖脚和重心，紫色准星拖视线。脚下的大圈拖动挪位置，圈前面的箭头拖动转身。"),
                note("撤销 ⌘Z，重做 ⇧⌘Z。")
            ),
            hands.childElementCount ? section("手型", hands) : null,
            section("骨骼", this.list)
        );
        this.buildList();
    }

    /** 站位, 视线 and, with others on the stage, 别人的姿势 */
    private stageSections(): HTMLElement[] {
        const st = this.ctx.stage;
        const many = st.count() > 1;
        const p = st.place() ?? { x: 0, z: 0, yaw: 0 };
        const final = (): void => st.setPlace({}, true);
        this.placeRows = [
            slider("左右", p.x, { min: -40, max: 40, step: 0.1, numberBox: true, format: (v) => v.toFixed(1), title: "往右为正（从正面看）", input: (v) => st.setPlace({ x: v }, false), end: final }),
            slider("前后", -p.z, { min: -40, max: 40, step: 0.1, numberBox: true, format: (v) => v.toFixed(1), title: "往前（靠近正面）为正", input: (v) => st.setPlace({ z: -v }, false), end: final }),
            slider("朝向", p.yaw, { min: -180, max: 180, step: 1, numberBox: true, format: (v) => `${v.toFixed(0)}`, title: "0 = 面朝正面；90 = 朝右", input: (v) => st.setPlace({ yaw: v }, false), end: final })
        ];
        const lineUps: { kind: LineUp; label: string; title: string }[] = [
            { kind: "row", label: "并排站", title: "排成一排，都面朝正面" },
            { kind: "face", label: "面对面", title: "两个人面对面（更多人时围成一圈面朝中间）" },
            { kind: "circle", label: "围一圈", title: "围成一圈，面朝中间" },
            { kind: "motion", label: "按动作里的位置站", title: "都站回台子中间，让各自的动作决定站在哪（双人舞的动作文件会把每个人带到自己的位置）" }
        ];
        const place = section(
            many ? `站位 · ${st.name()}` : "站位",
            ...this.placeRows.map((r) => r.row),
            many ? buttons(lineUps.map((l) => ({ label: l.label, title: l.title, click: () => st.lineUp(l.kind) }))) : null,
            note(many ? "也可以在画面里拖她脚下的圈挪位置、拖箭头转身。" : "也可以拖她脚下的圈挪位置、拖箭头转身。上面「＋ 加角色」可以再放人上台。")
        );
        this.gazeButtons.clear();
        const gazeRow = el("div", { cls: "btns" });
        for (const o of GAZE_OPTIONS) {
            if (o.value === "other" && !many) continue;
            const b = el("button", { textContent: o.label, title: o.title, data: { gaze: o.value } });
            b.addEventListener("click", () => {
                st.setGaze(o.value);
                this.sync();
            });
            this.gazeButtons.set(o.value, b);
            gazeRow.append(b);
        }
        const out = [place, section("视线", gazeRow)];
        const others = st.others();
        if (others.length) {
            out.push(
                section(
                    "别人的姿势",
                    ...others.map((o) =>
                        buttons([
                            { label: `把${o.name}的姿势抄过来`, title: "她现在的姿势和表情（在播动作就取这一帧），套到选中的人身上", click: () => st.copyPose(o.id, false) },
                            { label: "镜像后抄过来", title: "左右镜像后再套上：面对面摆对称的姿势", click: () => st.copyPose(o.id, true) }
                        ])
                    )
                )
            );
        }
        return out;
    }

    private buildList(): void {
        const rig = this.ctx.rig();
        if (!rig) return;
        const ed = this.ctx.editor;
        this.list.replaceChildren();
        this.boneRows.clear();
        const shown = [...rig.shownBones(this.ctx.settings.allBones)];
        // IK bones that move: the feet, so their position can be typed
        for (const b of rig.ikBones()) if (b.posable && !shown.includes(b)) shown.push(b);
        for (const b of shown) {
            const block = el("div", { cls: "bone-block", data: { bone: b.name } });
            const head = el("div", { cls: "head" }, el("span", { cls: "title", textContent: boneLabel(b.name) }), el("span", { cls: "raw", textContent: b.name }));
            const reset = el("button", { textContent: "重置", title: "这根骨骼回到原样" });
            reset.addEventListener("click", (e) => {
                e.stopPropagation();
                ed.begin();
                ed.resetBone(b.name);
                ed.end();
            });
            head.append(reset);
            head.addEventListener("click", () => this.ctx.gizmo.select({ kind: "bone", name: b.name }));
            block.append(head);
            const rot: SliderRow[] = [];
            const pos: SliderRow[] = [];
            if (b.rotatable) {
                ["X", "Y", "Z"].forEach((axis, i) => {
                    const row = slider(axis, this.euler(b.name)[i]!, {
                        min: -180,
                        max: 180,
                        step: 0.5,
                        numberBox: true,
                        format: (v) => v.toFixed(1),
                        begin: () => ed.begin(),
                        end: () => ed.end(),
                        input: (v) => {
                            const e = this.euler(b.name);
                            e[i] = v;
                            const q = Quaternion.RotationYawPitchRoll(e[1]! * DEG, e[0]! * DEG, e[2]! * DEG);
                            ed.setRotation(b.name, toQuat(q));
                        }
                    });
                    rot.push(row);
                    block.append(row.row);
                });
            }
            if (b.movable) {
                const range = rig.height * 1.2;
                ["左右", "上下", "前后"].forEach((axis, i) => {
                    const row = slider(axis, ed.pose.bones[b.name]?.t?.[i] ?? 0, {
                        min: -range,
                        max: range,
                        step: 0.01,
                        numberBox: true,
                        format: (v) => v.toFixed(2),
                        begin: () => ed.begin(),
                        end: () => ed.end(),
                        input: (v) => {
                            const t = [...(ed.pose.bones[b.name]?.t ?? [0, 0, 0])] as [number, number, number];
                            t[i] = v;
                            ed.setOffset(b.name, t);
                        }
                    });
                    row.row.querySelector("label")!.style.width = "30px";
                    pos.push(row);
                    block.append(row.row);
                });
            }
            this.boneRows.set(b.name, { block, rot, pos });
            this.list.append(block);
        }
        this.highlight(this.ctx.gizmo.selected);
    }

    /** Degrees around X, Y, Z (Babylon's yaw-pitch-roll order) */
    private euler(name: string): number[] {
        const p = this.ctx.editor.pose.bones[name];
        if (!p) return [0, 0, 0];
        const e = fromQuat(p.r).toEulerAngles();
        return [e.x / DEG, e.y / DEG, e.z / DEG];
    }

    /** The axis a finger curls around (in its rest frame), from the hand's shape: toward the palm */
    private curlAxis(side: Side, f: Finger): Vector3 | null {
        const rig = this.ctx.rig();
        if (!rig) return null;
        const names = rig.bones.map((b) => b.name);
        const bones = fingerBones(names, side, f).map((n) => rig.bone(n)!);
        if (bones.length < 2) return null;
        const dir = bones[bones.length - 1]!.restWorld.subtract(bones[0]!.restWorld).normalize();
        const wrist = rig.bone(rig.handles.hands[side]?.wrist);
        const index = rig.bone(fingerBones(names, side, "人指")[0]);
        const little = rig.bone(fingerBones(names, side, "小指")[0]);
        const middle = rig.bone(fingerBones(names, side, "中指")[0]);
        let palm = new Vector3(0, -1, 0);
        if (wrist && index && little && middle) {
            const along = middle.restWorld.subtract(wrist.restWorld);
            const across = little.restWorld.subtract(index.restWorld);
            const n = along.cross(across).normalize().scale(side === "左" ? 1 : -1);
            if (n.lengthSquared() > 0.5) palm = n;
        }
        const axis = dir.cross(palm);
        return axis.lengthSquared() > 1e-6 ? axis.normalize() : null;
    }

    private curlOf(side: Side, f: Finger): number {
        const rig = this.ctx.rig();
        const axis = this.curlAxis(side, f);
        if (!rig || !axis) return 0;
        const bones = fingerBones(rig.bones.map((b) => b.name), side, f);
        const mid = bones[Math.min(1, bones.length - 1)]!;
        const p = this.ctx.editor.pose.bones[mid];
        if (!p) return 0;
        const max = CURL_DEGREES[f === "親指" ? "thumb" : "finger"][bones.length >= 3 ? 1 : 2] * DEG;
        return Math.max(0, Math.min(1, angleAround(fromQuat(p.r), axis) / max));
    }

    private setCurl(side: Side, f: Finger, curl: number): void {
        const rig = this.ctx.rig();
        const axis = this.curlAxis(side, f);
        if (!rig || !axis) return;
        const bones = fingerBones(rig.bones.map((b) => b.name), side, f);
        const angles = curlAngles(f, curl, bones.length);
        // the symmetry switch mirrors each bone itself; do both hands' fingers only once
        bones.forEach((name, i) => this.ctx.editor.setRotation(name, toQuat(Quaternion.RotationAxis(axis, angles[i]! * DEG))));
    }

    highlight(sel: Selection | null): void {
        const name = sel?.kind === "bone" ? sel.name : (this.ctx.gizmo.ringBone(sel)?.name ?? null);
        for (const [n, r] of this.boneRows) r.block.classList.toggle("sel", n === name);
        const row = name ? this.boneRows.get(name) : null;
        row?.block.scrollIntoView({ block: "nearest" });
    }

    sync(): void {
        const ed = this.ctx.editor;
        for (const [name, r] of this.boneRows) {
            const e = this.euler(name);
            r.rot.forEach((row, i) => row.set(e[i]!));
            const t = ed.pose.bones[name]?.t ?? [0, 0, 0];
            r.pos.forEach((row, i) => row.set(t[i]!));
        }
        for (const [key, row] of this.fingerRows) row.set(this.curlOf(key.slice(0, 1) as Side, key.slice(1) as Finger) * 100);
        for (const [ik, box] of this.ikBoxes) box.checked = !(ed.pose.ikOff ?? []).includes(ik);
        const p = this.ctx.stage.place();
        if (p) [p.x, -p.z, p.yaw].forEach((v, i) => this.placeRows[i]?.set(v));
        const g = this.ctx.stage.gaze();
        for (const [value, b] of this.gazeButtons) b.classList.toggle("on", value === g);
        this.banner?.sync();
    }
}

// ---------- 模型 ----------

function modelTab(ctx: PanelCtx): Tab {
    const rig = ctx.rig();
    if (!rig) return { el: note("还没有打开模型。"), sync: () => {} };
    const loaded = rig.loaded;
    const path = loaded.path;
    const hidden = new Set(ctx.settings.hiddenParts[path] ?? []);
    let on = new Set(rig.switchesOn);
    const parts = el("div");
    loaded.parts.parts.forEach((part, i) => {
        const box = checkbox(`${part}`, !hidden.has(part), (show) => {
            if (show) hidden.delete(part);
            else hidden.add(part);
            ctx.setPartsHidden([...hidden]);
        });
        box.append(el("span", { cls: "dim small", textContent: ` ${loaded.parts.kinds[i] ?? ""}` }));
        box.dataset["part"] = part;
        parts.append(box);
    });
    const switches = el("div");
    const w = loaded.parts.outfitWardrobe;
    const saved = cleanPartChoice(loaded.parts, { switchesOn: ctx.settings.switchesOn[path], outfit: ctx.settings.outfits?.[path] });
    const drawOutfit = (outfit?: OutfitChoice): void => {
        if (!w) return;
        switches.replaceChildren(outfitControls(w, outfit, next => {
            const selected = cleanPartChoice(loaded.parts, { outfit: next });
            on = new Set(selected.switchesOn);
            ctx.setSwitches(selected.switchesOn, selected.outfit);
            drawOutfit(selected.outfit);
        }));
    };
    drawOutfit(saved.outfit);
    const managed = new Set(w?.rules.map(r => r.morph));
    for (const s of loaded.parts.switches.filter(s => !(w && saved.outfit) && !managed.has(s.name))) {
        const box = checkbox(s.name, on.has(s.name), (yes) => {
            if (yes) on.add(s.name);
            else on.delete(s.name);
            const next = cleanPartChoice(loaded.parts, { switchesOn: [...on] });
            on = new Set(next.switchesOn);
            if (next.outfit) drawOutfit(next.outfit);
            for (const row of Array.from(switches.querySelectorAll<HTMLElement>("[data-switch]"))) {
                row.querySelector("input")!.checked = on.has(row.dataset["switch"]!);
            }
            ctx.setSwitches([...on], next.outfit);
        });
        box.dataset["switch"] = s.name;
        switches.append(box);
    }
    const info = loaded.info;
    const grid = el(
        "div",
        { cls: "info-grid" },
        ...(
            [
                ["名字", info.name],
                ["顶点", info.vertices.toLocaleString()],
                ["面", info.faces.toLocaleString()],
                ["材质", String(info.materials.length)],
                ["骨骼", String(info.bones)],
                ["表情", String(info.morphs)],
                ["物理刚体", String(info.rigidBodies)],
                ["贴图", String(info.textures.length)]
            ] as [string, string][]
        ).flatMap(([k, v]) => [el("span", { cls: "k", textContent: k }), el("span", { textContent: v })])
    );
    const missing = ctx.missing();
    const missingBox =
        missing && (missing.bones.length || missing.morphs.length)
            ? section(
                  "换模型时没套上的",
                  missing.bones.length ? note(`骨骼 ${missing.bones.length} 根：${missing.bones.slice(0, 30).join("、")}${missing.bones.length > 30 ? "……" : ""}`) : null,
                  missing.morphs.length ? note(`表情 ${missing.morphs.length} 个：${missing.morphs.slice(0, 30).join("、")}${missing.morphs.length > 30 ? "……" : ""}`) : null
              )
            : null;
    const root = el(
        "div",
        {},
        w ? section("模型自带的开关", switches) : null,
        section(
            "隐藏部件",
            note("只在工坊里生效，不影响桌宠。"),
            parts,
            buttons([{ label: "全部显示", click: () => { hidden.clear(); ctx.setPartsHidden([]); for (const i of Array.from(parts.querySelectorAll("input"))) i.checked = true; } }])
        ),
        !w && loaded.parts.switches.length ? section("模型自带的开关", switches) : null,
        missingBox,
        section("模型信息", grid, info.physicsFix ? note(`物理：${info.physicsFix}`) : null),
        info.textures.length ? section("贴图", el("div", { cls: "list-box" }, ...info.textures.map((t) => el("div", { textContent: t })))) : null,
        info.comment ? section("作者说明", el("div", { cls: "list-box", style: "white-space: pre-wrap; font-family: inherit", textContent: info.comment })) : null
    );
    return { el: root, sync: () => {} };
}

export function morphsChangedToast(missing: string[]): void {
    if (missing.length) toast(`这个模型没有：${missing.join("、")}`);
}
