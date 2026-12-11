// Her look in a rendered room: what makes her part of the picture rather than pasted over it.
//  - Light and shade that turn with the lamp: her toon textures (which barely darken away from the light, the flat
//    anime look) are swapped for soft gradients that keep their own shade's colour (workshop/shading.ts).
//  - The room's own light round her: the picture behind her, blurred, lights her from where it is on the screen
//    (the lamp-lit wall to her left warms her left side, the floor under her her underside, a bright window behind
//    her her outline). It moves with her as she moves in the picture.
//  - Her colours graded towards the picture's: a little less saturated, her darkest darks lifted to the room's own,
//    and her outline (the MMD edge) the colour of the dark round her instead of black.
// The brightness itself is set by her lights (room.ts), measured against the room's grey ball.
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { Material } from "@babylonjs/core/Materials/material";
import type { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import type { MmdStandardMaterial } from "babylon-mmd/esm/Loader/mmdStandardMaterial";

import { type LookGrade } from "../../../shared/study";
import { SoftShading } from "../workshop/shading";

/** How the room's picture lights her, set each frame */
interface LookState {
    on: boolean;
    /** Her middle on the screen (0..1, y up) and her size (a share of the screen's height) */
    centre: [number, number];
    radius: number;
    aspect: number;
    /** The camera's right, up and forward (world) */
    right: Vector3;
    up: Vector3;
    forward: Vector3;
    /** How the picture is fitted to the window: scale, offset (as the backdrop) */
    fit: [number, number, number, number];
    /** The light from behind the camera (the part of the room the picture does not show), gamma space */
    front: Color3;
    /** The light from above and below her: the picture's top and bottom (the sky or the ceiling, the floor) */
    top: Color3;
    bottom: Color3;
    /** The least light from behind the camera (her lamps' strength × a share): she is never a shadow cut out of the picture */
    fill: number;
    /** How strongly the picture lights her; how much of a bright background wraps round her outline */
    env: number;
    wrap: number;
    grade: LookGrade;
    /** The dark of the room round her (her darkest darks go towards it) */
    dark: Color3;
}

class RoomLookPlugin extends MaterialPluginBase {
    env: DynamicTexture | null = null;

    constructor(
        material: Material,
        private readonly state: LookState
    ) {
        super(material, "StudyRoomLook", 310, { ROOM_LOOK: false }, true, true);
    }

    override getClassName(): string {
        return "StudyRoomLookPlugin";
    }

    override isCompatible(shaderLanguage: ShaderLanguage): boolean {
        return shaderLanguage === ShaderLanguage.GLSL;
    }

    override prepareDefines(defines: MaterialDefines): void {
        defines["ROOM_LOOK"] = !!this.env;
    }

    override isReadyForSubMesh(): boolean {
        return !this.env || this.env.isReady();
    }

    override getSamplers(samplers: string[]): void {
        samplers.push("rlEnvMap");
    }

    override getActiveTextures(active: BaseTexture[]): void {
        if (this.env) active.push(this.env);
    }

    override hasTexture(t: BaseTexture): boolean {
        return t === this.env;
    }

    setEnv(t: DynamicTexture | null): void {
        const had = !!this.env;
        this.env = t;
        if (had !== !!t) this.markAllDefinesAsDirty();
    }

    override getUniforms(): { ubo: { name: string; size: number; type: string }[]; fragment: string } {
        return {
            ubo: [
                { name: "rlMap", size: 4, type: "vec4" }, // the picture's fit: xy scale, zw offset
                { name: "rlView", size: 4, type: "vec4" }, // xy 1 / the drawing size, z aspect, w 1 = the window (0 = a mirror …)
                { name: "rlHer", size: 4, type: "vec4" }, // xy her middle on the screen, z her size, w on
                { name: "rlRight", size: 4, type: "vec4" },
                { name: "rlUp", size: 4, type: "vec4" },
                { name: "rlFwd", size: 4, type: "vec4" },
                { name: "rlFront", size: 4, type: "vec4" }, // rgb the light from behind the camera
                { name: "rlTop", size: 4, type: "vec4" }, // rgb the picture's top (sky, ceiling)
                { name: "rlBottom", size: 4, type: "vec4" }, // rgb its bottom (the floor)
                { name: "rlEnv", size: 4, type: "vec4" }, // x the picture's light, y wrap
                { name: "rlGrade", size: 4, type: "vec4" }, // x saturation, y how far her darks go to the room's, z gain
                { name: "rlDark", size: 4, type: "vec4" } // rgb the room's dark
            ],
            fragment:
                "uniform vec4 rlMap;\nuniform vec4 rlView;\nuniform vec4 rlHer;\nuniform vec4 rlRight;\nuniform vec4 rlUp;\nuniform vec4 rlFwd;\n" +
                "uniform vec4 rlFront;\nuniform vec4 rlTop;\nuniform vec4 rlBottom;\nuniform vec4 rlEnv;\nuniform vec4 rlGrade;\nuniform vec4 rlDark;\n"
        };
    }

    override bindForSubMesh(uniformBuffer: UniformBuffer, scene: Scene, engine: AbstractEngine): void {
        const s = this.state;
        const w = engine.getRenderWidth();
        const h = engine.getRenderHeight();
        // drawn into a mirror or behind the frosted glass: the screen is not the room's picture there
        const main = !(scene as unknown as { _isInIntermediateRendering?: () => boolean })._isInIntermediateRendering?.();
        uniformBuffer.updateFloat4("rlMap", s.fit[0], s.fit[1], s.fit[2], s.fit[3]);
        uniformBuffer.updateFloat4("rlView", 1 / Math.max(1, w), 1 / Math.max(1, h), s.aspect, main ? 1 : 0);
        uniformBuffer.updateFloat4("rlHer", s.centre[0], s.centre[1], s.radius, s.on ? 1 : 0);
        uniformBuffer.updateFloat4("rlRight", s.right.x, s.right.y, s.right.z, 0);
        uniformBuffer.updateFloat4("rlUp", s.up.x, s.up.y, s.up.z, 0);
        uniformBuffer.updateFloat4("rlFwd", s.forward.x, s.forward.y, s.forward.z, 0);
        // the light from behind the camera, never less than her fill (its own colour kept)
        const lum = 0.2126 * s.front.r + 0.7152 * s.front.g + 0.0722 * s.front.b;
        const lift = lum > 1e-4 ? Math.max(1, s.fill / lum) : 1;
        const fr = lum > 1e-4 ? s.front.scale(lift) : new Color3(s.fill, s.fill, s.fill);
        uniformBuffer.updateFloat4("rlFront", fr.r, fr.g, fr.b, 0);
        uniformBuffer.updateFloat4("rlTop", s.top.r, s.top.g, s.top.b, 0);
        uniformBuffer.updateFloat4("rlBottom", s.bottom.r, s.bottom.g, s.bottom.b, 0);
        uniformBuffer.updateFloat4("rlEnv", s.on ? s.env : 0, s.on && main ? s.wrap : 0, 0, 0);
        uniformBuffer.updateFloat4("rlGrade", s.on ? s.grade.saturation : 1, s.on ? s.grade.lift : 0, s.on ? s.grade.gain : 1, 0);
        uniformBuffer.updateFloat4("rlDark", s.dark.r, s.dark.g, s.dark.b, 0);
        if (this.env) uniformBuffer.setTexture("rlEnvMap", this.env);
    }

    // called from the base constructor (before the fields are set): fixed code only
    override getCustomCode(shaderType: string): { [pointName: string]: string } | null {
        if (shaderType !== "fragment") return null;
        return {
            CUSTOM_FRAGMENT_DEFINITIONS: `
#ifdef ROOM_LOOK
uniform sampler2D rlEnvMap;
vec3 rlPlate(vec2 screen) {
    return texture2D(rlEnvMap, clamp(screen, 0.0, 1.0) * rlMap.xy + rlMap.zw).rgb;
}
// the light the room's picture gives a surface facing n (gamma space, as the picture shows it): to her sides and
// above and below her, what the picture has there; facing away from the camera, what is behind her; facing it,
// the rest of the room (not in the picture)
vec3 rlRoomLight(vec3 n) {
    vec2 s = vec2(dot(n, rlRight.xyz), dot(n, rlUp.xyz));
    float toCam = -dot(n, rlFwd.xyz);
    vec2 c = rlHer.xy;
    vec2 reach = vec2(rlHer.z / max(rlView.z, 0.1), rlHer.z);
    vec3 side = rlPlate(c + s * reach * 1.15);
    vec3 near = rlPlate(c + s * reach * 0.55);
    vec3 behind = rlPlate(c);
    float ws = length(s);
    float wb = max(-toCam, 0.0);
    float wf = max(toCam, 0.0);
    vec3 l = (mix(near, side, 0.5) * ws + behind * wb + rlFront.rgb * wf) / max(ws + wb + wf, 1e-3);
    // facing up, the sky or the ceiling over the picture, more than what is just above her on the screen; down, the floor
    float up = dot(n, rlUp.xyz);
    l = mix(l, rlTop.rgb, max(up, 0.0) * 0.5);
    l = mix(l, rlBottom.rgb, max(-up, 0.0) * 0.3);
    return rlView.w > 0.5 ? l : rlFront.rgb;
}
#endif
`,
            // after every lamp: the room's own light, from the picture (her toon gradient does not apply to it)
            "!aggShadow=aggShadow\\/numLights;": `aggShadow=aggShadow/numLights;
#ifdef ROOM_LOOK
diffuseBase += rlRoomLight(normalW) * rlEnv.x;
#endif
`,
            CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `
#ifdef ROOM_LOOK
if (rlHer.w > 0.5) {
    // a bright background wraps round her outline (the window behind her, the sunset)
    float rlEdge = 1.0 - clamp(abs(dot(normalW, viewDirectionW)), 0.0, 1.0);
    vec3 rlBack = rlView.w > 0.5 ? rlPlate(gl_FragCoord.xy * rlView.xy) : rlFront.rgb;
    color.rgb += rlBack * rlBack * rlEdge * rlEdge * rlEnv.y;
    // graded towards the picture: less saturated, darks towards the room's dark
    float rlL = dot(color.rgb, vec3(0.2126, 0.7152, 0.0722));
    color.rgb = mix(vec3(rlL), color.rgb, rlGrade.x) * rlGrade.z;
    color.rgb = mix(rlDark.rgb, color.rgb, 1.0 - rlGrade.y * (1.0 - smoothstep(0.0, 0.45, rlL)));
}
#endif
`
        };
    }
}

export interface HerLook {
    /** On (blended into the room) or off (as before: flat, one light for all of her) */
    setOn(on: boolean): void;
    readonly on: boolean;
    /** On, with the room's picture in: the picture lights her (in place of the ambient light) */
    readonly lit: boolean;
    /** The room's picture changed: a blurred copy of it lights her (canvas or image of the picture) */
    setPicture(src: CanvasImageSource | null): void;
    /** How the picture is fitted to the window (as the backdrop) */
    setFit(scale: [number, number], offset: [number, number]): void;
    /**
     * Each frame: where she is on the screen (her chest and the top of her head and her feet, projected; 0..1, y up),
     * the camera, and the light the room gives her
     */
    frame(her: { centre: [number, number]; radius: number }, camera: { right: Vector3; up: Vector3; forward: Vector3; aspect: number }): void;
    /**
     * How strongly the room's picture lights her (with her lamps), the least light from behind the camera (gamma
     * space), how her colours are graded towards the picture, and how dark her body's shade goes
     */
    setLight(env: number, fill: number, grade: LookGrade, depth?: number): void;
    readonly state: Readonly<LookState>;
}

/** The size of the blurred picture that lights her */
const ENV_W = 160;
const ENV_H = 90;
/** The light from behind the camera against the picture's average */
const FRONT = 0.6;

/**
 * Sets her materials up to take the room's light. `flags` are their PMX flags (which shadows they take part in);
 * `materials` her MMD materials.
 */
export function setupHerLook(scene: Scene, materials: MmdStandardMaterial[], flags: Map<unknown, number>): HerLook {
    const state: LookState = {
        on: true,
        centre: [0.5, 0.5],
        radius: 0.3,
        aspect: 16 / 9,
        right: new Vector3(1, 0, 0),
        up: new Vector3(0, 1, 0),
        forward: new Vector3(0, 0, 1),
        fit: [1, 1, 0, 0],
        front: new Color3(0.2, 0.2, 0.2),
        top: new Color3(0.2, 0.2, 0.2),
        bottom: new Color3(0.1, 0.1, 0.1),
        fill: 0,
        env: 0.5,
        wrap: 0.8,
        grade: { saturation: 0.88, lift: 0.5, gain: 1 },
        dark: new Color3(0.03, 0.025, 0.02)
    };
    const plugins = materials.map((m) => new RoomLookPlugin(m, state));
    const canvas = document.createElement("canvas");
    canvas.width = ENV_W;
    canvas.height = ENV_H;
    const env = new DynamicTexture("study-room-light", canvas, scene, false, Texture.BILINEAR_SAMPLINGMODE);
    env.wrapU = Texture.CLAMP_ADDRESSMODE;
    env.wrapV = Texture.CLAMP_ADDRESSMODE;
    let hasPicture = false;
    /**
     * From the blurred picture: the light from behind the camera (the part of the room it does not show: about its
     * average, a little dimmer) and the room's dark (the average of its darkest tenth)
     */
    const measure = (g: CanvasRenderingContext2D): void => {
        let d: Uint8ClampedArray;
        try {
            d = g.getImageData(0, 0, ENV_W, ENV_H).data;
        } catch {
            return;
        }
        const n = ENV_W * ENV_H;
        const lum = new Float32Array(n);
        const sum = [0, 0, 0];
        for (let i = 0; i < n; i++) {
            const r = d[i * 4]! / 255;
            const gg = d[i * 4 + 1]! / 255;
            const b = d[i * 4 + 2]! / 255;
            sum[0] += r;
            sum[1] += gg;
            sum[2] += b;
            lum[i] = 0.2126 * r + 0.7152 * gg + 0.0722 * b;
        }
        state.front.set((sum[0]! / n) * FRONT, (sum[1]! / n) * FRONT, (sum[2]! / n) * FRONT);
        // the top and bottom sixth of the picture
        const band = (from: number, to: number, out: Color3): void => {
            const c = [0, 0, 0];
            for (let y = from; y < to; y++)
                for (let x = 0; x < ENV_W; x++) {
                    const i = (y * ENV_W + x) * 4;
                    c[0] += d[i]! / 255;
                    c[1] += d[i + 1]! / 255;
                    c[2] += d[i + 2]! / 255;
                }
            const m = Math.max(1, (to - from) * ENV_W);
            out.set(c[0]! / m, c[1]! / m, c[2]! / m);
        };
        const rows = Math.round(ENV_H / 6);
        band(0, rows, state.top);
        band(ENV_H - rows, ENV_H, state.bottom);
        const cut = Float32Array.from(lum).sort()[Math.floor(n * 0.1)]!;
        const dark = [0, 0, 0];
        let m = 0;
        for (let i = 0; i < n; i++) {
            if (lum[i]! > cut) continue;
            dark[0] += d[i * 4]! / 255;
            dark[1] += d[i * 4 + 1]! / 255;
            dark[2] += d[i * 4 + 2]! / 255;
            m++;
        }
        if (m) state.dark.set(dark[0]! / m, dark[1]! / m, dark[2]! / m);
        applyOutline();
    };

    // the soft gradients instead of her toon textures; her face takes it more gently (anime faces with real shade
    // across them look bruised)
    const shading = new SoftShading(scene);
    const FACE = /face|顔|颜|脸|eye|目|眉|brow|mouth|口|頬|cheek|blush/i;
    const faces = materials.filter((m) => FACE.test(m.name));
    const body = materials.filter((m) => !FACE.test(m.name));
    let depth = 0.5;
    const shade = (on: boolean): void => {
        shading.apply(body.map((m) => ({ material: m, flag: flags.get(m) ?? 0x1f })), on, 0.75, depth);
    };
    const faceShading = new SoftShading(scene);
    const shadeFace = (on: boolean): void => {
        faceShading.apply(faces.map((m) => ({ material: m, flag: flags.get(m) ?? 0x1f })), on, 0.85, 0.3);
    };
    // the MMD edge: as it was, and the room's dark instead of black when blended in
    const outlines = materials.map((m) => ({ m, color: m.outlineColor.clone(), width: m.outlineWidth, alpha: m.outlineAlpha }));
    const applyOutline = (): void => {
        for (const o of outlines) {
            if (!state.on) {
                o.m.outlineColor.copyFrom(o.color);
                o.m.outlineWidth = o.width;
                o.m.outlineAlpha = o.alpha;
                continue;
            }
            // the edge's own colour, darkened into the room's dark: a line of shadow, not ink
            o.m.outlineColor.copyFrom(Color3.Lerp(o.color, state.dark, 0.7));
            o.m.outlineWidth = o.width * 0.75;
            o.m.outlineAlpha = o.alpha * 0.8;
        }
    };
    const apply = (): void => {
        for (const p of plugins) p.setEnv(state.on && hasPicture ? env : null);
        shade(state.on);
        shadeFace(state.on);
        applyOutline();
    };
    apply();

    return {
        get on() {
            return state.on;
        },
        get lit() {
            return state.on && hasPicture;
        },
        get state() {
            return state;
        },
        setOn(on) {
            if (on === state.on) return;
            state.on = on;
            apply();
        },
        setPicture(src) {
            const g = canvas.getContext("2d");
            if (!g) return;
            if (!src) {
                hasPicture = false;
                apply();
                return;
            }
            // shrink first, then blur: the light round her, not the room's details
            g.filter = "none";
            g.drawImage(src, 0, 0, ENV_W, ENV_H);
            const tmp = document.createElement("canvas");
            tmp.width = ENV_W;
            tmp.height = ENV_H;
            const t = tmp.getContext("2d");
            if (!t) return;
            t.filter = "blur(5px)";
            // the edges: blur pulls black in from outside, so draw the picture a little larger behind it first
            t.drawImage(canvas, -8, -8, ENV_W + 16, ENV_H + 16);
            t.drawImage(canvas, 0, 0);
            g.clearRect(0, 0, ENV_W, ENV_H);
            g.drawImage(tmp, 0, 0);
            try {
                env.update(true);
            } catch (err) {
                // a picture the page may not read back (no CORS): she keeps her plain light
                console.warn("[书房] 房间的光读不了", err);
                hasPicture = false;
                apply();
                return;
            }
            measure(g);
            if (!hasPicture) {
                hasPicture = true;
                apply();
            }
        },
        setFit(scale, offset) {
            state.fit = [scale[0], scale[1], offset[0], offset[1]];
        },
        frame(her, cam) {
            state.centre = her.centre;
            state.radius = her.radius;
            state.aspect = cam.aspect;
            state.right.copyFrom(cam.right);
            state.up.copyFrom(cam.up);
            state.forward.copyFrom(cam.forward);
        },
        setLight(strength, fill, grade, shadeDepth = depth) {
            state.env = strength;
            state.fill = fill;
            state.grade = grade;
            if (shadeDepth !== depth) {
                depth = shadeDepth;
                if (state.on) shade(true);
            }
        }
    };
}
