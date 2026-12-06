import type { CompanionApi } from "../../preload/index";
import { armPoseFor } from "../../shared/config";
import { attachBehavior, type Behavior } from "./behavior";
import { applySnowbreakStyle } from "./renderStyle";
import { createStage, loadIdleMotion, loadModel, type Stage } from "./stage";

declare global {
    interface Window {
        companion: CompanionApi;
    }
}

const api = window.companion;
const canvas = document.getElementById("stage") as HTMLCanvasElement;
const bubble = document.getElementById("bubble") as HTMLDivElement;
const empty = document.getElementById("empty") as HTMLDivElement;

// 点她时随机说一句（第二阶段换成大模型 + 语音）
const POKE_LINES = [
    "……嗯？你在找我吗。",
    "别急，这一乐章还没有结束。",
    "指挥棒可不是用来戳的。",
    "安静一点，听——旋律还在继续。",
    "你今天的节拍，有点乱呢。"
];

let bubbleTimer: number | undefined;
function say(text: string): void {
    bubble.textContent = text;
    bubble.classList.add("show");
    window.clearTimeout(bubbleTimer);
    bubbleTimer = window.setTimeout(() => bubble.classList.remove("show"), 3200);
}

// ---------- 鼠标：在她身上才可点击，否则穿透到下面的窗口 ----------

const pixel = new Uint8Array(4);
function isOverModel(stage: Stage, clientX: number, clientY: number): boolean {
    const gl = (stage.engine as unknown as { _gl: WebGL2RenderingContext })._gl;
    const sx = stage.engine.getRenderWidth() / window.innerWidth;
    const sy = stage.engine.getRenderHeight() / window.innerHeight;
    const x = Math.floor(clientX * sx);
    const y = Math.floor(stage.engine.getRenderHeight() - clientY * sy);
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return pixel[3]! > 20;
}

function setupPointer(stage: Stage | null, behavior: Behavior | null): void {
    let ignoring = true;
    let dragging = false;
    let downAt: { x: number; y: number } | null = null;
    let moved = false;

    const setIgnore = (v: boolean): void => {
        if (v === ignoring) return;
        ignoring = v;
        api.setIgnoreMouse(v);
    };

    window.addEventListener("mousemove", (e) => {
        if (dragging) {
            if (downAt && Math.hypot(e.screenX - downAt.x, e.screenY - downAt.y) > 4) moved = true;
            api.dragMove();
            return;
        }
        const overUi = empty.style.display === "block" && e.target === empty;
        setIgnore(!(overUi || (stage && isOverModel(stage, e.clientX, e.clientY))));
    });
    window.addEventListener("mouseleave", () => {
        if (!dragging) setIgnore(true);
    });
    window.addEventListener("mousedown", (e) => {
        if (e.button !== 0 || ignoring || e.target === empty) return;
        dragging = true;
        moved = false;
        downAt = { x: e.screenX, y: e.screenY };
        api.dragStart();
    });
    window.addEventListener("mouseup", (e) => {
        if (!dragging) return;
        dragging = false;
        api.dragEnd();
        if (!moved && behavior) {
            behavior.poke();
            say(POKE_LINES[Math.floor(Math.random() * POKE_LINES.length)]!);
        }
        setIgnore(!(stage && isOverModel(stage, e.clientX, e.clientY)));
    });
    window.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        api.showMenu();
    });
    empty.addEventListener("click", () => api.pickModel());
}

// ---------- 启动 ----------

async function boot(): Promise<void> {
    const config = await api.getConfig();
    if (!config.currentModel) {
        empty.style.display = "block";
        setupPointer(null, null);
        return;
    }

    const stage = await createStage(canvas, { physics: config.physics });
    try {
        await loadModel(stage, config.currentModel, config.physics);
    } catch (err) {
        console.error(err);
        empty.innerHTML = "模型加载失败：<br />" + String(err) + "<br />右键 →「添加模型」换一个文件";
        empty.style.display = "block";
        setupPointer(null, null);
        return;
    }
    if (config.renderStyle === "snowbreak") {
        try {
            applySnowbreakStyle(stage);
        } catch (err) {
            console.error("尘白禁区游戏风出错，部分材质可能还是 MMD 原版的样子", err);
        }
    }
    if (config.idleMotion) {
        try {
            await loadIdleMotion(stage, config.idleMotion);
        } catch (err) {
            console.error("待机动作加载失败", err);
        }
    }
    const behavior = attachBehavior(stage, { armPose: armPoseFor(config, config.currentModel) });
    setupPointer(stage, behavior);
    say("……你来了。");

    // Tuning panel: apply slider changes live, and report status once a second
    api.onArmPose((pose) => behavior.setArmPose(pose));
    const report = (): void =>
        api.reportStatus({
            fps: Math.round(stage.engine.getFps()),
            armBones: behavior.armBones,
            hasIdleMotion: stage.hasIdleMotion,
            missing: behavior.missing
        });
    report();
    window.setInterval(report, 1000);

    // Debug/tests: let automated tests inspect the live scene
    if (api.debug) (window as unknown as { __phrolova: unknown }).__phrolova = { stage, behavior };

    if (api.debug && stage.hasIdleMotion) {
        // 调试：确认待机动作在循环（时间一直增加，头的转动来回变化）
        let n = 0;
        const timer = window.setInterval(() => {
            const head = stage.model?.runtimeBones.find((b) => b.name === "頭");
            console.info(`[循环] t=${stage.runtime.currentTime.toFixed(1)} 头 y=${head?.linkedBone.rotationQuaternion.y.toFixed(3)}`);
            if (++n >= 12) window.clearInterval(timer);
        }, 500);
    }
}

void boot();
