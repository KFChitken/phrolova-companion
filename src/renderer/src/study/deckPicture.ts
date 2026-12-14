// The roof terrace's living picture on the screen: full-window layers that draw a rendered picture (the room's, or
// one group of the town's lights), the lighthouse or the night sky with deckGlsl's shaders in place of Babylon's plain
// one, and the pictures' pixels read back for what the shaders need to know of them.
import "@babylonjs/core/Layers/layerSceneComponent";

import type { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { DataBuffer } from "@babylonjs/core/Buffers/dataBuffer";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Layer } from "@babylonjs/core/Layers/layer";
import { DrawWrapper } from "@babylonjs/core/Materials/drawWrapper";
import { Effect } from "@babylonjs/core/Materials/effect";
import { Material } from "@babylonjs/core/Materials/material";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { Scene } from "@babylonjs/core/scene";

import { isSoft, type Sight } from "../../../shared/living";
import type { V3 } from "../../../shared/study";
import { BEAM_FRAGMENT, PICTURE_FRAGMENT, PICTURE_VERTEX, STARS_FRAGMENT } from "./deckGlsl";

Effect.ShadersStore["deckPictureVertexShader"] = PICTURE_VERTEX;
Effect.ShadersStore["deckPictureFragmentShader"] = PICTURE_FRAGMENT;
Effect.ShadersStore["deckBeamFragmentShader"] = BEAM_FRAGMENT;
Effect.ShadersStore["deckStarsFragmentShader"] = STARS_FRAGMENT;

/** A picture of the room, one group of the town's lights (added to it), the lighthouse's light or the night sky (added too) */
export type LivingKind = "picture" | "lights" | "beam" | "stars";

/** A view's camera and what all its pictures share: read by every layer that draws one of them, as it is then */
export interface LivingView {
    sight: Sight;
    /** Its picture of what is where: red the sea, green the sky, blue far land */
    mask: BaseTexture | null;
    /** How far out of focus its far things are (living.ts farBlur: pixels) */
    blur: number;
}

/** The sea and the air now, the same for every picture */
export interface SeaNow {
    /** Seconds */
    time: number;
    /** The sea's height (metres) */
    level: number;
    /** How much its reflections wobble (0: the sea keeps as still as it was rendered) and how fast its waves run */
    wobble: number;
    speed: number;
    /** How much the light on it breaks up into flashing points, in a picture of the room */
    glint: number;
    /** The way its waves run (a unit vector in the room's X-Y) and how rough it is (1 = a light breeze) */
    run: [number, number];
    rough: number;
}

const UNIFORMS = [
    "textureMatrix",
    "color",
    "size",
    "time",
    "camPos",
    "camF",
    "camX",
    "camY",
    "sea",
    "wind",
    "blur",
    "lights",
    "life",
    "blink",
    "night",
    "pan",
    "panLat",
    "panSun",
    "lampPos",
    "lampUv",
    "beam",
    "stars",
    "galaxy",
    "meteorA",
    "meteorB",
    "meteors"
];
const SAMPLERS = ["textureSampler", "maskSampler", "idSampler", "shareSampler", "panSampler"];

export interface LivingWants {
    kind: LivingKind;
    mask: boolean;
    soft: boolean;
    /** lights: they are cut one from another; picture: it has the lantern's share of its light */
    ids?: boolean;
    share?: boolean;
    /** picture: it has its lighting's whole sky, for the clouds to drift */
    pan?: boolean;
}

function definesOf(w: LivingWants): string {
    const d: string[] = [];
    if (w.kind === "lights") d.push("LIGHTS");
    if (w.mask) d.push("MASK");
    if (w.kind === "lights" && w.ids) d.push("IDS");
    if (w.kind === "picture" && w.share) d.push("SHARE");
    if (w.kind === "picture" && w.pan) d.push("SKYPAN");
    if (w.mask && w.soft) d.push("SOFT");
    return d.map((x) => `#define ${x}`).join("\n");
}

/** Shaders this machine could not compile: what they would draw is drawn plain (as it was rendered) */
const broken = new WeakSet<Effect>();

function effectFor(engine: AbstractEngine, kind: LivingKind, defines: string): Effect {
    return engine.createEffect(
        { vertex: "deckPicture", fragment: kind === "beam" ? "deckBeam" : kind === "stars" ? "deckStars" : "deckPicture" },
        {
            attributes: ["position"],
            uniformsNames: UNIFORMS,
            samplers: SAMPLERS,
            defines,
            fallbacks: null,
            onCompiled: null,
            onError: (effect, errors) => {
                broken.add(effect);
                console.warn("[观景台] a shader of the living picture did not compile: the picture stays as rendered", errors);
            },
            shaderLanguage: ShaderLanguage.GLSL
        },
        engine
    );
}

/** Compiles ahead the shaders a room's pictures will be drawn with, so that a cut to another view finds them ready */
export function warmLiving(scene: Scene, wants: LivingWants[]): void {
    const engine = scene.getEngine();
    const seen = new Set<string>();
    for (const w of wants) {
        const key = `${w.kind === "beam" || w.kind === "stars" ? w.kind : "picture"}|${definesOf(w)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        effectFor(engine, w.kind, definesOf(w));
    }
}

/** What Babylon's Layer keeps to itself, and drawing in its place needs */
interface LayerInside {
    _scene: Scene;
    _vertexBuffers: Record<string, VertexBuffer>;
    _indexBuffer: DataBuffer | null;
}

export class LivingLayer extends Layer {
    /** The view its picture was rendered for (null: it is drawn as it is) */
    view: LivingView | null = null;
    /** picture: how much of its light is the lantern's, place by place */
    share: BaseTexture | null = null;
    /** lights: the lights cut one from another (living.ts mapLights), rows bottom first; not used in a view whose far things are out of focus */
    ids: BaseTexture | null = null;
    /** picture: how much its stars twinkle, the lantern's flame now (round 0), how far its sea's ripples travel */
    readonly life: [number, number, number, number] = [0, 0, 0, 0];
    /** picture of the night: how far its own stars are taken out (the real ones are drawn over it), how much darker its sky is made higher up */
    readonly night: [number, number, number, number] = [0, 0, 0, 0];
    /** picture: its lighting's whole sky (null: its clouds stay as rendered) */
    pan: BaseTexture | null = null;
    /** picture: how far round its clouds have drifted (radians), how much of its sky drifts, 1 = only its detail */
    readonly panNow: [number, number, number, number] = [0, 0, 0, 0];
    /** picture: the whole sky's heights at its bottom and top (radians), its pixels to a radian across */
    readonly panLat: [number, number, number, number] = [0, Math.PI / 2, 4096 / (2 * Math.PI), 0];
    /** picture: where the whole sky's sun is (w 0: none) */
    readonly panSun: [number, number, number, number] = [0, 0, 1, 0];
    /** stars: how far they are out, how much they twinkle, how bright the Milky Way is */
    readonly stars: [number, number, number, number] = [0, 0, 0, 0];
    /** stars: the turn from the room's directions to the galaxy's (its three axes, one after another) */
    readonly galaxy = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    /** stars: two shooting stars (from and to in the picture's u, v), how far along each is and how bright */
    readonly meteorA: [number, number, number, number] = [0, 0, 0, 0];
    readonly meteorB: [number, number, number, number] = [0, 0, 0, 0];
    readonly meteors: [number, number, number, number] = [0, 0, 0, 0];
    /** lights: how far the group is on, how much each light shimmers, how much one is dimmed when put out, how much the bright points of an uncut group shimmer */
    readonly lights: [number, number, number, number] = [1, 0, 0, 0];
    /** lights: the harbour light: where it is across the picture, how wide a strip is its own, how bright it is now */
    readonly blink: V3 = [-9, 0.01, 1];
    /** beam: the lamp (metres); where it is in the picture (z = 1 in front of the camera); the first beam's bearing, the second's lead, how much haze shows them, how bright it all is */
    readonly lampPos: V3 = [0, 0, 0];
    readonly lampUv: V3 = [0, 0, 0];
    readonly beam: [number, number, number, number] = [0, 0, 0, 0];

    private readonly wrapper: DrawWrapper;
    private defines: string | null = null;
    private ready: Effect | null = null;
    private coming: Effect | null = null;
    private failed = false;

    constructor(
        name: string,
        scene: Scene,
        readonly kind: LivingKind,
        readonly sea: SeaNow,
        background = true
    ) {
        super(name, null, scene, background);
        this.wrapper = new DrawWrapper(scene.getEngine());
    }

    private get inside(): LayerInside {
        return this as unknown as LayerInside;
    }

    /** The shader for what it has now; while a new one is compiled, the one before */
    private pick(): Effect | null {
        const v = this.view;
        const mask = !!v?.mask?.isReady();
        const soft = mask && isSoft(v!.blur, v!.sight.size[0]);
        // (lights that are out of focus run into one another: they are not told apart)
        const defines = definesOf({ kind: this.kind, mask, soft, ids: !soft && !!this.ids?.isReady(), share: !!this.share?.isReady(), pan: !!this.pan?.isReady() });
        if (defines !== this.defines) {
            this.defines = defines;
            this.coming = effectFor(this.inside._scene.getEngine(), this.kind, defines);
        }
        if (this.coming && broken.has(this.coming)) {
            this.coming = null;
            this.ready = null;
            this.failed = true;
        } else if (this.coming?.isReady()) {
            this.ready = this.coming;
            this.coming = null;
            this.failed = false;
        }
        return this.ready;
    }

    /** Whether it is drawn with its own shader now (not yet: a picture is drawn plain, lights and beams wait) */
    get alive(): boolean {
        return !!this.pick();
    }

    /**
     * Its shader could not be compiled on this machine: a picture or a group of lights is drawn plain, as before
     * there were any (the lights' level is then for whoever fades the layer to put into its colour). A beam or the
     * stars are not drawn at all
     */
    get plain(): boolean {
        return this.failed && (this.kind === "picture" || this.kind === "lights");
    }

    /** beam: where the lamp is, in the room and in this view's picture (null: behind the camera) */
    setLamp(pos: V3, uv: [number, number] | null): void {
        this.lampPos[0] = pos[0];
        this.lampPos[1] = pos[1];
        this.lampPos[2] = pos[2];
        this.lampUv[0] = uv?.[0] ?? 0;
        this.lampUv[1] = uv?.[1] ?? 0;
        this.lampUv[2] = uv ? 1 : 0;
    }

    override isReady(): boolean {
        if (this.pick()) return this.kind === "beam" || !!this.texture?.isReady();
        return (this.kind === "picture" || this.plain) && super.isReady();
    }

    override render(): void {
        if (!this.isEnabled) return;
        const effect = this.pick();
        if (!effect) {
            // a picture of the room is drawn plain until its shader is compiled (lights would come out at full
            // strength: they wait), and so is whatever this machine cannot compile a shader for
            if (this.kind === "picture" || this.plain) super.render();
            return;
        }
        const tex = this.texture;
        if (this.kind !== "beam" && !tex?.isReady()) return;
        // the water is read a little to one side of each pixel: past the picture's edge that must not be its other side
        if (tex && tex.wrapU !== Constants.TEXTURE_CLAMP_ADDRESSMODE) tex.wrapU = Constants.TEXTURE_CLAMP_ADDRESSMODE;
        if (tex && tex.wrapV !== Constants.TEXTURE_CLAMP_ADDRESSMODE) tex.wrapV = Constants.TEXTURE_CLAMP_ADDRESSMODE;
        const engine = this.inside._scene.getEngine();
        this.onBeforeRenderObservable.notifyObservers(this);
        this.wrapper.effect = effect;
        engine.enableEffect(this.wrapper);
        engine.setState(false);
        if (tex) {
            if (this.kind !== "beam") effect.setTexture("textureSampler", tex);
            effect.setMatrix("textureMatrix", tex.getTextureMatrix());
        }
        effect.setFloat4("color", this.color.r, this.color.g, this.color.b, this.color.a);
        const v = this.view;
        const sea = this.sea;
        if (v) {
            const s = v.sight;
            effect.setFloat2("size", s.size[0], s.size[1]);
            effect.setFloat3("camPos", s.pos[0], s.pos[1], s.pos[2]);
            effect.setFloat3("camF", s.f[0], s.f[1], s.f[2]);
            effect.setFloat3("camX", s.x[0], s.x[1], s.x[2]);
            effect.setFloat3("camY", s.y[0], s.y[1], s.y[2]);
            effect.setFloat("blur", v.blur);
            if (v.mask) effect.setTexture("maskSampler", v.mask);
        } else {
            const size = tex?.getSize();
            effect.setFloat2("size", size?.width || 1920, size?.height || 1080);
        }
        effect.setFloat("time", sea.time);
        effect.setFloat4("sea", sea.level, sea.wobble, this.kind === "picture" ? sea.glint : 1, sea.speed);
        effect.setFloat3("wind", sea.run[0], sea.run[1], sea.rough);
        if (this.kind === "picture") {
            effect.setFloat4("life", this.life[0], this.life[1], this.life[2], this.life[3]);
            effect.setFloat4("night", this.night[0], this.night[1], this.night[2], this.night[3]);
            if (this.share) effect.setTexture("shareSampler", this.share);
            if (this.pan) {
                effect.setTexture("panSampler", this.pan);
                effect.setFloat4("pan", this.panNow[0], this.panNow[1], this.panNow[2], this.panNow[3]);
                effect.setFloat4("panLat", this.panLat[0], this.panLat[1], this.panLat[2], this.panLat[3]);
                effect.setFloat4("panSun", this.panSun[0], this.panSun[1], this.panSun[2], this.panSun[3]);
            }
        } else if (this.kind === "stars") {
            effect.setFloat4("stars", this.stars[0], this.stars[1], this.stars[2], this.stars[3]);
            effect.setMatrix3x3("galaxy", this.galaxy);
            effect.setFloat4("meteorA", this.meteorA[0], this.meteorA[1], this.meteorA[2], this.meteorA[3]);
            effect.setFloat4("meteorB", this.meteorB[0], this.meteorB[1], this.meteorB[2], this.meteorB[3]);
            effect.setFloat4("meteors", this.meteors[0], this.meteors[1], this.meteors[2], this.meteors[3]);
        } else if (this.kind === "lights") {
            effect.setFloat4("lights", this.lights[0], this.lights[1], this.lights[2], this.lights[3]);
            effect.setFloat3("blink", this.blink[0], this.blink[1], this.blink[2]);
            if (this.ids) effect.setTexture("idSampler", this.ids);
        } else {
            effect.setFloat3("lampPos", this.lampPos[0], this.lampPos[1], this.lampPos[2]);
            effect.setFloat3("lampUv", this.lampUv[0], this.lampUv[1], this.lampUv[2]);
            effect.setFloat4("beam", this.beam[0], this.beam[1], this.beam[2], this.beam[3]);
        }
        engine.bindBuffers(this.inside._vertexBuffers, this.inside._indexBuffer, effect);
        engine.setAlphaMode(this.alphaBlendingMode);
        engine.drawElementsType(Material.TriangleFillMode, 0, 6);
        engine.setAlphaMode(Constants.ALPHA_DISABLE);
        this.onAfterRenderObservable.notifyObservers(this);
    }

    override dispose(): void {
        super.dispose();
        // (its shaders stay compiled: the next picture is drawn with the same ones)
        this.wrapper.effect = null;
        this.wrapper.dispose();
    }
}

/** A picture's pixels (RGBA, row by row from the top); null when it cannot be read */
export async function pixelsOf(src: string): Promise<{ data: Uint8ClampedArray; width: number; height: number } | null> {
    const img = new Image();
    // (the room's files come from the app's own address, not the page's: without this the canvas may not be read)
    img.crossOrigin = "anonymous";
    img.src = src;
    try {
        await img.decode();
    } catch {
        return null;
    }
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const g = c.getContext("2d", { willReadFrequently: true });
    if (!g || !c.width || !c.height) return null;
    g.drawImage(img, 0, 0);
    try {
        return { data: g.getImageData(0, 0, c.width, c.height).data, width: c.width, height: c.height };
    } catch {
        return null;
    }
}
