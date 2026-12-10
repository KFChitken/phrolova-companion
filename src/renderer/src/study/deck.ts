// What moves in the roof terrace's view, drawn live over its rendered picture: the town's lights coming on as it
// gets dark (each group its own rendered picture, added to the room's), the lighthouse's beam going round and its
// flash when it points your way, gulls over the bay by day, and rain falling in front of her when it rains.
import "@babylonjs/core/Layers/layerSceneComponent";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Layer } from "@babylonjs/core/Layers/layer";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";

import { cameraPose, plateUv, type StudyView, type V3 } from "../../../shared/study";
import { toLocalUrl } from "../stage";

/** The lighthouse: one turn in this many seconds, two beams this far apart (a double flash) */
const TURN_SECONDS = 12;
const BEAM_GAP = 0.42;

export interface DeckState {
    view: StudyView;
    /** How far each group of the town's lights is on (0..1) */
    lights: [number, number, number];
    /** 0..1: gulls about (day, dry), rain falling */
    gulls: number;
    rain: number;
    /** The wind's push (stirs the rain's slant) */
    wind: number;
}

export interface DeckFx {
    /** The view's night-light pictures (one per group, as the plate lists them), faded over `ms` */
    showLights(files: string[], ms: number): void;
    fit(scale: [number, number], offset: [number, number]): void;
    update(dt: number, state: DeckState): void;
    /** Tests: what is drawn now */
    readonly debug: { lights: (string | null)[]; levels: number[]; flare: number; gulls: number; drops: number };
}

interface Lit {
    layer: Layer;
    file: string;
    /** How far faded in (0..1), and which way it is going */
    k: number;
    dir: 1 | -1;
    ms: number;
}

const rand = (a: number, b: number): number => a + Math.random() * (b - a);

export function createDeckFx(scene: Scene, dir: string, lighthouse: V3 | null): DeckFx {
    const url = (file: string): string => toLocalUrl(dir.replace(/[\\/]+$/, "") + "/" + file);
    let scale: [number, number] = [1, 1];
    let offset: [number, number] = [0, 0];
    const fitTex = (t: Texture | null): void => {
        if (!t) return;
        t.uScale = scale[0];
        t.vScale = scale[1];
        t.uOffset = offset[0];
        t.vOffset = offset[1];
    };

    // ---------- the town's lights: a layer per group, added to the picture ----------
    const groups: Lit[][] = [[], [], []];
    const wanted: (string | null)[] = [null, null, null];
    let levels = [0, 0, 0];
    const addLayer = (name: string, blend: number, background = true): Layer => {
        const l = new Layer(name, null, scene, background);
        l.alphaBlendingMode = blend;
        l.color = new Color4(1, 1, 1, 0);
        l.isEnabled = false;
        return l;
    };
    const load = (g: number, file: string, ms: number): void => {
        const layer = addLayer(`deck-lights-${g}`, Constants.ALPHA_ADD);
        const tex = new Texture(url(file), scene, {
            noMipmap: false,
            invertY: true,
            onLoad: () => {
                if (wanted[g] !== file) {
                    tex.dispose();
                    layer.dispose();
                    return;
                }
                layer.texture = tex;
                fitTex(tex);
                for (const o of groups[g]!) o.dir = -1;
                groups[g]!.push({ layer, file, k: ms <= 0 ? 1 : 0, dir: 1, ms });
                if (ms <= 0) for (const o of groups[g]!) if (o.dir < 0) o.k = 0;
            },
            onError: () => layer.dispose()
        });
    };

    // ---------- what is drawn: the lighthouse (added light), gulls (over the picture), rain (in front of her) ----------
    const W = 640;
    const H = 360;
    const glowTex = new DynamicTexture("deck-glow", { width: W, height: H }, scene, false);
    glowTex.hasAlpha = true;
    const glow = addLayer("deck-glow", Constants.ALPHA_ADD);
    glow.texture = glowTex;
    const birdTex = new DynamicTexture("deck-birds", { width: 960, height: 540 }, scene, false);
    birdTex.hasAlpha = true;
    const birds = addLayer("deck-birds", Constants.ALPHA_COMBINE);
    birds.texture = birdTex;
    const rainTex = new DynamicTexture("deck-rain", { width: 960, height: 540 }, scene, false);
    rainTex.hasAlpha = true;
    const rainLayer = addLayer("deck-rain", Constants.ALPHA_COMBINE, false);
    rainLayer.texture = rainTex;
    for (const t of [glowTex, birdTex, rainTex]) {
        t.wrapU = Texture.CLAMP_ADDRESSMODE;
        t.wrapV = Texture.CLAMP_ADDRESSMODE;
    }

    let time = 0;
    let drawn = 0;
    let flare = 0;
    /** Whether each canvas had anything on it last time (an empty one is not sent to the GPU again) */
    const had = { glow: false, birds: false, rain: false };
    interface Gull {
        u: number;
        v: number;
        vu: number;
        size: number;
        phase: number;
        flap: number;
        glide: number;
    }
    const gulls: Gull[] = [];
    interface Drop {
        x: number;
        y: number;
        speed: number;
        len: number;
    }
    const drops: Drop[] = [];

    /** Where a point is on a canvas of this size (null: behind the camera) */
    const onCanvas = (view: StudyView, p: V3, w: number, h: number): [number, number] | null => {
        const uv = plateUv(view, p);
        return uv ? [uv[0] * w, (1 - uv[1]) * h] : null;
    };

    const drawGlow = (s: DeckState): void => {
        const g = glowTex.getContext() as CanvasRenderingContext2D;
        g.clearRect(0, 0, W, H);
        const lamps = s.lights[0];
        flare = 0;
        if (!lighthouse || lamps < 0.02) return;
        const at = onCanvas(s.view, lighthouse, W, H);
        if (!at) return;
        const cam = cameraPose(s.view.camera).pos;
        const tx = cam[0] - lighthouse[0];
        const tz = cam[2] - lighthouse[2];
        const tl = Math.hypot(tx, tz) || 1;
        const turn = (time / TURN_SECONDS) * Math.PI * 2;
        let sharp = 0;
        let soft = 0;
        g.globalCompositeOperation = "lighter";
        for (const a of [turn, turn + BEAM_GAP]) {
            const dx = Math.cos(a);
            const dz = Math.sin(a);
            const facing = Math.max(0, (dx * tx + dz * tz) / tl);
            sharp += facing ** 90;
            soft += facing ** 6;
            // the beam in the haze: from the lamp out, as far as it stays in front of the camera
            let reach = 2600 * 12.5;
            let far: [number, number] | null = null;
            let side: [number, number] | null = null;
            for (let i = 0; i < 6 && !far; i++, reach /= 2) {
                const end: V3 = [lighthouse[0] + dx * reach, lighthouse[1] - 30, lighthouse[2] + dz * reach];
                far = onCanvas(s.view, end, W, H);
                side = far ? onCanvas(s.view, [end[0] - dz * reach * 0.05, end[1], end[2] + dx * reach * 0.05], W, H) : null;
            }
            if (!far || !side) continue;
            const strength = 0.1 * lamps * (1 - 0.7 * facing);
            const grad = g.createLinearGradient(at[0], at[1], far[0], far[1]);
            grad.addColorStop(0, `rgba(255,236,200,${strength})`);
            grad.addColorStop(1, "rgba(255,236,200,0)");
            g.fillStyle = grad;
            const ox = side[0] - far[0];
            const oy = side[1] - far[1];
            g.beginPath();
            g.moveTo(at[0], at[1]);
            g.lineTo(far[0] + ox, far[1] + oy);
            g.lineTo(far[0] - ox, far[1] - oy);
            g.closePath();
            g.fill();
        }
        flare = Math.min(1.5, sharp + 0.12 * soft) * lamps;
        const r = 2 + 12 * flare + 3 * lamps;
        const halo = g.createRadialGradient(at[0], at[1], 0, at[0], at[1], r);
        halo.addColorStop(0, `rgba(255,244,220,${Math.min(1, 0.5 * lamps + flare)})`);
        halo.addColorStop(0.25, `rgba(255,226,170,${Math.min(1, 0.25 * lamps + 0.6 * flare)})`);
        halo.addColorStop(1, "rgba(255,210,150,0)");
        g.fillStyle = halo;
        g.beginPath();
        g.arc(at[0], at[1], r, 0, Math.PI * 2);
        g.fill();
        g.globalCompositeOperation = "source-over";
    };

    const drawBirds = (s: DeckState, dt: number): void => {
        const g = birdTex.getContext() as CanvasRenderingContext2D;
        g.clearRect(0, 0, 960, 540);
        const want = Math.round(5 * s.gulls);
        if (gulls.length < want && Math.random() < dt * 0.25) {
            const fromLeft = Math.random() < 0.5;
            gulls.push({ u: fromLeft ? -0.03 : 1.03, v: rand(0.55, 0.82), vu: (fromLeft ? 1 : -1) * rand(0.006, 0.018), size: rand(3, 7), phase: rand(0, 6), flap: rand(5, 8), glide: rand(0, 10) });
        }
        for (let i = gulls.length - 1; i >= 0; i--) {
            const b = gulls[i]!;
            b.u += b.vu * dt;
            b.v += 0.004 * Math.sin(time * 0.4 + b.phase) * dt;
            if (b.u < -0.06 || b.u > 1.06 || (gulls.length > want && Math.random() < dt * 0.05)) {
                gulls.splice(i, 1);
                continue;
            }
            // flapping, then gliding a while
            const gliding = Math.sin(time * 0.3 + b.glide) > 0.35;
            const w = gliding ? 0.25 : Math.sin(time * b.flap + b.phase);
            const x = b.u * 960;
            const y = (1 - b.v) * 540;
            const sz = b.size;
            g.strokeStyle = "rgba(38,40,46,0.75)";
            g.lineWidth = Math.max(1, sz * 0.22);
            g.beginPath();
            g.moveTo(x - sz, y - sz * 0.45 * w);
            g.quadraticCurveTo(x - sz * 0.45, y - sz * 0.35 - sz * 0.25 * w, x, y);
            g.quadraticCurveTo(x + sz * 0.45, y - sz * 0.35 - sz * 0.25 * w, x + sz, y - sz * 0.45 * w);
            g.stroke();
        }
    };

    const drawRain = (s: DeckState, dt: number): void => {
        const g = rainTex.getContext() as CanvasRenderingContext2D;
        g.clearRect(0, 0, 960, 540);
        const want = Math.round(420 * s.rain);
        while (drops.length < want) drops.push({ x: rand(-60, 1000), y: rand(-540, 540), speed: rand(700, 1100), len: rand(10, 26) });
        if (drops.length > want) drops.length = want;
        if (!drops.length) return;
        const slant = 0.12 + 0.6 * s.wind;
        g.strokeStyle = "rgba(205,215,228,0.28)";
        g.lineWidth = 1;
        g.beginPath();
        for (const d of drops) {
            d.y += d.speed * dt;
            d.x += d.speed * slant * dt;
            if (d.y > 560 || d.x > 1010) {
                d.y = rand(-80, -10);
                d.x = rand(-200, 960);
            }
            g.moveTo(d.x, d.y);
            g.lineTo(d.x - d.len * slant, d.y - d.len);
        }
        g.stroke();
    };

    const keepOrder = (): void => {
        // the picture's own layers are added as it changes: the lights and the gulls go over it, the rain last
        const mine = [...groups.flat().map((x) => x.layer), glow, birds, rainLayer];
        for (const l of mine) {
            const i = scene.layers.indexOf(l);
            if (i >= 0) scene.layers.splice(i, 1);
        }
        scene.layers.push(...mine);
    };

    return {
        get debug() {
            return { lights: [...wanted], levels: [...levels], flare, gulls: gulls.length, drops: drops.length };
        },
        showLights(files, ms) {
            for (let g = 0; g < 3; g++) {
                const file = files[g] ?? null;
                if (file === wanted[g]) continue;
                wanted[g] = file;
                if (file) load(g, file, ms);
                else for (const o of groups[g]!) o.dir = -1;
            }
            for (const list of groups) for (const o of list) o.ms = Math.max(1, ms);
        },
        fit(s, o) {
            scale = s;
            offset = o;
            for (const list of groups) for (const x of list) fitTex(x.layer.texture as Texture | null);
            for (const t of [glowTex, birdTex, rainTex]) fitTex(t);
        },
        update(dt, s) {
            time += dt;
            levels = [...s.lights];
            for (let g = 0; g < 3; g++) {
                const list = groups[g]!;
                for (let i = list.length - 1; i >= 0; i--) {
                    const o = list[i]!;
                    o.k = Math.max(0, Math.min(1, o.k + (o.dir * dt * 1000) / o.ms));
                    if (o.dir < 0 && o.k <= 0) {
                        o.layer.texture?.dispose();
                        o.layer.dispose();
                        list.splice(i, 1);
                        continue;
                    }
                    o.layer.color.a = o.k * levels[g]!;
                    o.layer.isEnabled = o.layer.color.a > 0.002;
                }
            }
            // the drawn things at 30 frames a second at most
            drawn += dt;
            if (drawn >= 1 / 31) {
                const step = drawn;
                drawn = 0;
                const glowing = !!lighthouse && s.lights[0] > 0.02;
                if (glowing || had.glow) {
                    drawGlow(s);
                    glowTex.update();
                }
                had.glow = glowing;
                glow.isEnabled = glowing;
                glow.color.a = 1;
                const flying = gulls.length > 0 || s.gulls > 0;
                if (flying || had.birds) {
                    drawBirds(s, step);
                    birdTex.update();
                }
                had.birds = gulls.length > 0;
                birds.isEnabled = gulls.length > 0;
                birds.color.a = 1;
                const raining = drops.length > 0 || s.rain > 0;
                if (raining || had.rain) {
                    drawRain(s, step);
                    rainTex.update();
                }
                had.rain = drops.length > 0;
                rainLayer.isEnabled = drops.length > 0;
                rainLayer.color.a = 1;
            }
            keepOrder();
        }
    };
}
