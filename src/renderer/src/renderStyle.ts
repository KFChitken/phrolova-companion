// 渲染风格「尘白禁区游戏风」。
// 只借鉴《尘白禁区》卡通渲染的思路（脸单独着色、边缘光、按部位分材质、同色系描边），
// 不用它的任何贴图或文件，所以对任何 PMX 模型都能用：
//   1. 脸单独着色：脸部法线统一朝向“头的正前方”，低头、转头时不会出现半边脸的阴影
//   2. 主光改到左上前方、去掉补光，身体和衣服的明暗交界更清楚（阴影颜色用模型自带的 toon 贴图）
//   3. 头发、皮肤、衣服加边缘光（菲涅尔，迎光一侧更亮）；头发加一圈高光（天使环）
//   4. 描边换成同色系：原本是纯黑描边的材质，改成贴图平均色的深色版；脸部描边略细
import "@babylonjs/core/Engines/Extensions/engine.readTexture";
import type { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import type { Material } from "@babylonjs/core/Materials/material";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import type { MmdStandardMaterial } from "babylon-mmd/esm/Loader/mmdStandardMaterial";
import type { MmdMesh } from "babylon-mmd/esm/Runtime/mmdMesh";
import type { MmdModel } from "babylon-mmd/esm/Runtime/mmdModel";

export type Part = "face" | "eye" | "hair" | "skin" | "cloth";

export const PART_LABEL: Record<Part, string> = { face: "脸", eye: "五官", hair: "头发", skin: "皮肤", cloth: "衣服/饰品" };

/** 按材质名分部位（日文、中文、英文常见写法）。先排除几个会误中的英文词 */
const PART_RULES: [Part, RegExp][] = [
    [
        "eye",
        /目|眼|瞳|ハイライト|まつ毛|睫|眉|まゆ|口内|口腔|唇|歯|齿|牙|舌|頬|腮|照れ|涙|泪|eye|brow|lash|mouth|tooth|teeth|tongue|blush|tear/i
    ],
    ["face", /顔|颜|脸|臉|face|kao/i],
    ["hair", /髪|发|髮|毛先|アホ毛|hair|ahoge|kami/i],
    ["skin", /肌|皮肤|皮膚|素体|skin|hada/i]
];
const FALSE_FRIENDS = /brown|clip|surface|interface|chair|flash|splash/gi;

export function classifyMaterial(name: string): Part {
    const n = name.replace(FALSE_FRIENDS, "");
    for (const [part, re] of PART_RULES) if (re.test(n)) return part;
    return "cloth";
}

/** 各部位的参数 */
interface PartLook {
    /** 法线朝“头的正前方”混合的比例：1 = 整张脸一个朝向（没有立体阴影） */
    faceFlatten: number;
    /** 边缘光强度（0 = 没有） */
    rim: number;
    /** 头发高光环（天使环）强度（0 = 没有） */
    hairShine: number;
}
const LOOKS: Record<Part, PartLook> = {
    face: { faceFlatten: 0.9, rim: 0, hairShine: 0 },
    eye: { faceFlatten: 0.9, rim: 0, hairShine: 0 },
    hair: { faceFlatten: 0, rim: 0.3, hairShine: 0.2 },
    skin: { faceFlatten: 0, rim: 0.22, hairShine: 0 },
    cloth: { faceFlatten: 0, rim: 0.3, hairShine: 0 }
};
const RIM_COLOR = new Color3(0.86, 0.9, 1.0); // 略偏冷的白光
const RIM_POWER = 4.5; // 越大边缘光越细
const SATURATION = 1.06;
/** 天使环：发丝方向和半角向量接近垂直的地方亮起来；数值越接近 1，环越细 */
const HAIR_SHINE_EDGE = 0.996;
const HAIR_SHINE_SOFT = 0.003;

/**
 * The style's knobs. The pet uses the defaults (the constants above); the workshop turns them with sliders and can
 * switch the whole style off and on again (enabled = false makes the shader add nothing).
 */
export interface StyleTuning {
    enabled: boolean;
    /** Rim strength as a multiple of each part's own */
    rim: number;
    rimColor: Color3;
    rimPower: number;
    /** Face / eye parts: how far normals are pulled to "straight ahead of the head" */
    faceFlatten: number;
    /** Hair highlight ring strength */
    hairShine: number;
    saturation: number;
}

export function defaultTuning(): StyleTuning {
    return {
        enabled: true,
        rim: 1,
        rimColor: RIM_COLOR.clone(),
        rimPower: RIM_POWER,
        faceFlatten: LOOKS.face.faceFlatten,
        hairShine: LOOKS.hair.hairShine,
        saturation: SATURATION
    };
}

/** 每帧更新、所有材质共用的数据 */
interface StyleState {
    /** 世界空间：脸部统一法线 */
    faceNormal: Vector3;
    /** 世界空间：指向主光 */
    toLight: Vector3;
    tuning: StyleTuning;
}

class SnowbreakStylePlugin extends MaterialPluginBase {
    private _state: StyleState | null = null;
    private _part: Part = "cloth";

    constructor(material: Material) {
        // 优先级 200：排在 babylon-mmd 的 MMD 着色插件（100）后面，同一个插入点的代码在它之后执行
        super(material, "PhrolovaSnowbreakStyle", 200, undefined, true, true);
    }

    setup(state: StyleState, part: Part): void {
        this._state = state;
        this._part = part;
    }

    override getClassName(): string {
        return "PhrolovaSnowbreakStylePlugin";
    }

    override isCompatible(shaderLanguage: ShaderLanguage): boolean {
        return shaderLanguage === ShaderLanguage.GLSL;
    }

    override getUniforms(): { ubo: { name: string; size: number; type: string }[]; fragment: string } {
        return {
            ubo: [
                { name: "sbFace", size: 4, type: "vec4" }, // xyz 脸部统一法线，w 混合比例
                { name: "sbLight", size: 4, type: "vec4" }, // xyz 指向主光，w 边缘光指数
                { name: "sbRim", size: 4, type: "vec4" }, // rgb 边缘光颜色 × 强度，a 饱和度
                { name: "sbHair", size: 4, type: "vec4" } // x 天使环强度，y 阈值，z 过渡宽度
            ],
            fragment: "uniform vec4 sbFace;\nuniform vec4 sbLight;\nuniform vec4 sbRim;\nuniform vec4 sbHair;\n"
        };
    }

    override bindForSubMesh(uniformBuffer: UniformBuffer): void {
        const s = this._state;
        if (!s) return;
        const t = s.tuning;
        const look = LOOKS[this._part];
        const on = t.enabled ? 1 : 0;
        // with the default tuning these are exactly the part's LOOKS values
        const flatten = look.faceFlatten > 0 ? t.faceFlatten * on : 0;
        const rim = look.rim * t.rim * on;
        const shine = look.hairShine > 0 ? t.hairShine * on : 0;
        uniformBuffer.updateFloat4("sbFace", s.faceNormal.x, s.faceNormal.y, s.faceNormal.z, flatten);
        uniformBuffer.updateFloat4("sbLight", s.toLight.x, s.toLight.y, s.toLight.z, t.rimPower);
        uniformBuffer.updateFloat4("sbRim", t.rimColor.r * rim, t.rimColor.g * rim, t.rimColor.b * rim, t.enabled ? t.saturation : 1);
        uniformBuffer.updateFloat4("sbHair", shine, HAIR_SHINE_EDGE, HAIR_SHINE_SOFT, 0);
    }

    // 注意：基类构造函数里就会调用这个方法（那时子类字段还没初始化），所以这里只能返回固定的代码
    override getCustomCode(shaderType: string): { [pointName: string]: string } | null {
        if (shaderType !== "fragment") return null;
        return {
            // 光照计算之前：把脸的法线拉向“头的正前方”，整张脸的明暗一致
            CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
normalW = normalize(mix(normalW, sbFace.xyz, sbFace.w));
`,
            // 光照之后、输出之前：边缘光、头发天使环、一点点饱和度
            CUSTOM_FRAGMENT_BEFORE_FOG: `
float sbNdL = dot(normalW, sbLight.xyz);
float sbNdV = clamp(abs(dot(normalW, viewDirectionW)), 0.0, 1.0);
float sbFresnel = pow(1.0 - sbNdV, sbLight.w);
float sbFacing = mix(0.35, 1.0, smoothstep(-0.2, 0.6, sbNdL));
color.rgb += sbRim.rgb * sbFresnel * sbFacing;
if (sbHair.x > 0.0) {
    // 发丝方向近似为“沿表面往下”（Kajiya-Kay 高光）
    vec3 sbT = vec3(0.0, -1.0, 0.0) - normalW * (-normalW.y);
    float sbTLen = length(sbT);
    sbT /= max(sbTLen, 1e-4);
    vec3 sbH = normalize(sbLight.xyz + viewDirectionW);
    float sbTdH = dot(sbT, sbH);
    float sbSinTH = sqrt(max(0.0, 1.0 - sbTdH * sbTdH));
    float sbShine = smoothstep(sbHair.y, sbHair.y + sbHair.z, sbSinTH) * smoothstep(0.25, 0.5, sbTLen) * smoothstep(0.0, 0.3, sbNdL);
    color.rgb += sbHair.x * sbShine * mix(baseColor.rgb, vec3(1.0), 0.6);
}
float sbLuma = dot(color.rgb, vec3(0.299, 0.587, 0.114));
color.rgb = mix(vec3(sbLuma), color.rgb, sbRim.a);
`
        };
    }
}

// ---------- 描边颜色 ----------

function isMmdMaterial(m: Material | null): m is MmdStandardMaterial {
    return !!m && "outlineColor" in m && "renderOutline" in m;
}

async function whenReady(texture: BaseTexture): Promise<void> {
    if (texture.isReady()) return;
    await new Promise<void>((resolve) => BaseTexture.WhenAllReady([texture], resolve));
}

/** 贴图的平均颜色（按不透明度加权）。读一张缩小过的 mipmap，避免把大贴图整张读回来 */
const averageCache = new Map<BaseTexture, Promise<Color3 | null>>();
function averageColor(texture: BaseTexture): Promise<Color3 | null> {
    let p = averageCache.get(texture);
    if (!p) {
        p = (async (): Promise<Color3 | null> => {
            await whenReady(texture);
            const size = texture.getSize();
            let level = 0;
            if (texture.getInternalTexture()?.generateMipMaps) {
                while (size.width >> level > 128 && size.height >> level > 128) level++;
            }
            const data = await texture.readPixels(0, level);
            if (!data) return null;
            const isFloat = data instanceof Float32Array;
            const px = isFloat ? (data as Float32Array) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
            const scale = isFloat ? 1 : 1 / 255;
            let r = 0;
            let g = 0;
            let b = 0;
            let w = 0;
            for (let i = 0; i + 3 < px.length; i += 4) {
                const a = px[i + 3]! * scale;
                r += px[i]! * scale * a;
                g += px[i + 1]! * scale * a;
                b += px[i + 2]! * scale * a;
                w += a;
            }
            return w > 1e-3 ? new Color3(r / w, g / w, b / w) : null;
        })().catch(() => null);
        averageCache.set(texture, p);
    }
    return p;
}

const SKIN_LINE = new Color3(0.42, 0.22, 0.2);
const NEUTRAL_LINE = new Color3(0.2, 0.18, 0.22);

/** 描边颜色：同色系、更深、更饱和；皮肤偏暖棕 */
function lineColorFrom(base: Color3 | null, part: Part): Color3 {
    if (!base) return part === "skin" || part === "face" ? SKIN_LINE.clone() : NEUTRAL_LINE.clone();
    const hsv = base.toHSV();
    const out = Color3.HSVtoRGBToRef(hsv.r, Math.min(1, hsv.g * 1.3 + 0.1), Math.max(0.08, hsv.b * 0.42), new Color3());
    if (part === "skin" || part === "face") return Color3.Lerp(out, SKIN_LINE, 0.5);
    return out;
}

/** Outline settings as the model had them, to put back when the style is switched off */
interface OutlineOriginal {
    color: Color3;
    width: number;
}

async function restyleOutline(material: MmdStandardMaterial, part: Part): Promise<string> {
    if (!material.renderOutline) return "无描边";
    if (part === "face" || part === "eye") material.outlineWidth *= 0.8;
    const c = material.outlineColor;
    if (Math.max(c.r, c.g, c.b) >= 0.1) return "保留模型自带的彩色描边";
    const texture = material.diffuseTexture;
    const avg = texture ? await averageColor(texture) : null;
    material.outlineColor = lineColorFrom(avg, part);
    return "描边 → " + material.outlineColor.toHexString();
}

// ---------- 对外 ----------

const HEAD_NAMES = ["頭", "头", "head", "Head"];

/** 游戏风的主光方向：从她的右上前方（屏幕左上方）照过来 */
const GAME_LIGHT_DIRECTION = new Vector3(0.45, -0.55, 1);

/** What the style needs from a scene: the pet's Stage and the workshop both fit */
export interface StyleTarget {
    scene: Scene;
    mesh: MmdMesh | null;
    model: MmdModel | null;
    sun: DirectionalLight;
    hemi: HemisphericLight;
}

export interface StyleOptions {
    /** Shared knobs (the workshop keeps a reference and changes them live); default: the pet's look */
    tuning?: StyleTuning;
    /** Move the lights to the style's own (the pet). The workshop leaves its lights alone. */
    setLights?: boolean;
}

export interface StyleHandle {
    tuning: StyleTuning;
    /** Switch the whole style on / off without reloading (outlines are put back as the model had them) */
    setEnabled(on: boolean): void;
    /** The outline a material has under the style as it is now (styled when on, the model's own when off) */
    originalOutline(material: MmdStandardMaterial): OutlineOriginal | undefined;
    /** Resolves once the outlines have their style colours (they need the textures' average colours) */
    ready: Promise<void>;
    dispose(): void;
}

/** 给已加载的模型换上「尘白禁区游戏风」 */
export function applySnowbreakStyle(stage: StyleTarget, opts: StyleOptions = {}): StyleHandle | null {
    if (!stage.mesh || !stage.model) return null;
    const setLights = opts.setLights ?? true;
    const tuning = opts.tuning ?? defaultTuning();

    const toLight = GAME_LIGHT_DIRECTION.scale(-1).normalize();
    const state: StyleState = { faceNormal: new Vector3(0, 0, -1), toLight, tuning };

    // 每帧：脸部统一法线 = 头的正前方，略微偏向主光（脸转开时也不会整张掉进阴影）
    const head = stage.model.runtimeBones.find((b) => HEAD_NAMES.includes(b.name)) ?? null;
    const boneWorld = new Matrix();
    const forward = new Vector3();
    const localForward = new Vector3(0, 0, -1); // MMD 模型面朝 -Z
    const observer = stage.scene.onBeforeRenderObservable.add(() => {
        // the workshop moves its main light: follow it
        if (!setLights) stage.sun.direction.scaleToRef(-1, state.toLight).normalize();
        if (!head || !stage.mesh) return;
        head.getWorldMatrixToRef(boneWorld);
        boneWorld.multiplyToRef(stage.mesh.getWorldMatrix(), boneWorld);
        Vector3.TransformNormalToRef(localForward, boneWorld, forward);
        forward.normalize();
        state.faceNormal.copyFrom(forward).addInPlace(state.toLight.scale(0.5)).normalize();
    });

    const materials = new Set<MmdStandardMaterial>();
    for (const m of [stage.mesh, ...stage.mesh.getChildMeshes(false)]) {
        if (isMmdMaterial(m.material)) materials.add(m.material);
    }

    const originals = new Map<MmdStandardMaterial, OutlineOriginal>();
    const styled = new Map<MmdStandardMaterial, OutlineOriginal>();
    const report: string[] = [];
    const jobs: Promise<void>[] = [];
    const plugins: SnowbreakStylePlugin[] = [];
    for (const material of materials) {
        const part = classifyMaterial(material.name);
        originals.set(material, { color: material.outlineColor.clone(), width: material.outlineWidth });
        const plugin = new SnowbreakStylePlugin(material);
        plugin.setup(state, part);
        plugins.push(plugin);
        jobs.push(
            restyleOutline(material, part).then((outline) => {
                styled.set(material, { color: material.outlineColor.clone(), width: material.outlineWidth });
                if (!tuning.enabled) {
                    const o = originals.get(material)!;
                    material.outlineColor = o.color.clone();
                    material.outlineWidth = o.width;
                }
                report.push(`${material.name} → ${PART_LABEL[part]}（${outline}）`);
            })
        );
    }
    const ready = Promise.all(jobs).then(() => {
        console.info("[渲染] 尘白禁区游戏风，材质分类：\n" + report.join("\n"));
    });

    if (setLights) {
        // 灯光：脸已经单独着色，主光可以放到侧上方；去掉补光，让模型自带的 toon 阴影颜色完整地显出来
        stage.hemi.intensity = 0;
        stage.sun.direction = GAME_LIGHT_DIRECTION.clone();
        stage.sun.intensity = 1.0;
    }

    return {
        tuning,
        setEnabled(on: boolean): void {
            tuning.enabled = on;
            for (const [material, o] of on ? styled : originals) {
                material.outlineColor = o.color.clone();
                material.outlineWidth = o.width;
            }
        },
        originalOutline: (material) => (tuning.enabled ? styled : originals).get(material),
        ready,
        dispose(): void {
            stage.scene.onBeforeRenderObservable.remove(observer);
            for (const p of plugins) p.dispose();
        }
    };
}
