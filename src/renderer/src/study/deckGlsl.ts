// The roof terrace's picture, alive: the shaders that draw its rendered pictures (the room's picture, the town's
// night lights) with the sea moving under them, each light shimmering on its own, the lantern's flame wavering, the
// clouds drifting, the lighthouse's beam going round in the haze, and the night's real stars, the Milky Way and
// shooting stars over it all. Plain strings (no Babylon), so a test page can run them as well.
//
// Everything is worked out from what the room's file already has: the camera each picture was rendered with, a
// picture of what is where (red the sea, green the sky, blue anything far off), and the sea's height.

/** The picture's own coordinates at each pixel of the window (the texture matrix carries the window's fit) */
export const PICTURE_VERTEX = `
precision highp float;
attribute vec2 position;
uniform mat4 textureMatrix;
varying vec2 vUV;
void main(void) {
    vUV = vec2(textureMatrix * vec4(position * 0.5 + 0.5, 1.0, 0.0));
    gl_Position = vec4(position, 0.0, 1.0);
}`;

const COMMON = `
precision highp float;
varying vec2 vUV;
uniform sampler2D maskSampler;
// the picture's size (pixels)
uniform vec2 size;
// seconds
uniform float time;
// the camera the picture was rendered with (metres, Z up): where it is, and the way it looks through the
// picture's (u, v): camF + camX (2u - 1) + camY (2v - 1)
uniform vec3 camPos;
uniform vec3 camF;
uniform vec3 camX;
uniform vec3 camY;
// the sea: x its height (metres), y how much its reflections wobble, z how much its light breaks up, w how fast
uniform vec4 sea;
// the way the waves run (metres, unit) and how rough the water is (1 = a light breeze)
uniform vec3 wind;
#ifdef SOFT
// the picture's far things are out of focus: how many pixels wide a point of light is in it
uniform float blur;
#endif

float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 hash22(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
// a level that drifts smoothly from one random value to the next, one per unit of x
float drift(float x, float seed) {
    float i = floor(x);
    float f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(hash12(vec2(i, seed)), hash12(vec2(i + 1.0, seed)), f);
}
// two levels (-1..1) that change smoothly over the plane, new ones every unit
vec2 field(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(mix(hash22(i), hash22(i + vec2(1.0, 0.0)), f.x), mix(hash22(i + vec2(0.0, 1.0)), hash22(i + vec2(1.0, 1.0)), f.x), f.y) * 2.0 - 1.0;
}

// Where on the sea the picture's (u, v) looks: xy the point (metres), z how far off it is over the water
vec3 seaAt(vec2 uv) {
    vec3 dir = camF + camX * (2.0 * uv.x - 1.0) + camY * (2.0 * uv.y - 1.0);
    float t = max(camPos.z - sea.x, 0.5) / max(-dir.z, 1e-4);
    return vec3(camPos.xy + dir.xy * t, length(dir.xy) * t);
}
// … and where in the picture a point of the sea is
vec2 seaUv(vec2 P) {
    vec3 d = vec3(P, sea.x) - camPos;
    return 0.5 + 0.5 * vec2(dot(d, camX) / dot(camX, camX), dot(d, camY) / dot(camY, camY)) / max(dot(d, camF), 1e-3);
}
// the metres of water under one pixel of the picture, that far off (under what one pixel can show of it, when it
// is out of focus): x along the view, y across it
vec2 footAt(float dist) {
    float H = max(camPos.z - sea.x, 0.5);
    float fpx = 0.5 * size.y / length(camY);
#ifdef SOFT
    fpx /= 1.0 + 0.5 * blur;
#endif
    return vec2((dist * dist + H * H) / (H * fpx), sqrt(dist * dist + H * H) / fpx);
}

// A level (0..1) that flickers on its own in each bit of the picture: a few pixels of one row (every row is cut
// into its own lengths) or, in a picture whose far things are out of focus, a soft patch as wide as its points of
// light are. slow, fast: how often it changes (times a second), from one bit to the next
float flecks(vec2 uv, float slow, float fast, float shift) {
#ifdef SOFT
    vec2 g = mat2(0.891, 0.454, -0.454, 0.891) * (uv * size / (0.55 * blur)) + shift;
    vec2 i = floor(g);
    vec2 f = fract(g);
    f = f * f * (3.0 - 2.0 * f);
    vec4 seed = vec4(hash12(i), hash12(i + vec2(1.0, 0.0)), hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)));
    vec4 rate = mix(vec4(slow), vec4(fast), seed);
    float a = drift(time * rate.x + seed.x * 19.0, seed.x * 7.3 + 1.7);
    float b = drift(time * rate.y + seed.y * 19.0, seed.y * 7.3 + 1.7);
    float c = drift(time * rate.z + seed.z * 19.0, seed.z * 7.3 + 1.7);
    float d = drift(time * rate.w + seed.w * 19.0, seed.w * 7.3 + 1.7);
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
#else
    float row = floor(uv.y * size.y);
    float cut = hash11(row * 0.37 + 3.1 + shift);
    float seed = hash12(vec2(floor(uv.x * size.x / mix(2.5, 6.0, cut) + cut * 23.0), row + shift));
    return drift(time * mix(slow, fast, seed) + seed * 19.0, seed * 7.3 + 1.7);
#endif
}

// One set of waves, len metres from one to the next and longer than that along their crests, running a little to
// one side of the wind (turn): adds its slope to s (and what it could add at most to all), unless it is finer than
// the picture can show from here
void waves(inout vec2 s, inout vec2 kept, vec2 P, vec2 vd, vec2 foot, vec2 turn, float len, float amp, float seed) {
    vec2 d = vec2(wind.x * turn.x - wind.y * turn.y, wind.x * turn.y + wind.y * turn.x);
    vec2 n = vec2(-d.y, d.x);
    float a = abs(dot(d, vd));
    float b = abs(dot(n, vd));
    float fine = max(max(a * foot.x, b * foot.y), max(b * foot.x, a * foot.y) / 2.5) / len;
    float keep = 1.0 - smoothstep(0.35, 1.0, fine);
    kept += vec2(amp * amp * keep, amp * amp);
    if (keep > 0.0) {
        // deep water: the longer the wave, the faster it runs
        vec2 g = field(vec2(dot(P, d) - 1.767 * sqrt(len) * sea.w * time, dot(P, n) / 2.5) / len + seed);
        s += (d * g.x + n * (g.y * 0.4)) * (amp * keep);
    }
}

// The water at a point of the sea (at: seaAt of the picture's uv). off: how far from here to read the picture
// instead (pixels: what the water mirrors wobbles with its waves). glint: how the light on it breaks up (about 1
// on average). seen: how much of its waves the picture can show from here (1 close by … 0 far off, where they are
// finer than its pixels and only flicker). fleck: that flicker, 0..1, of the few pixels here
void water(vec2 uv, vec3 at, out vec2 off, out float glint, out float seen, out float fleck) {
    vec3 dir = camF + camX * (2.0 * uv.x - 1.0) + camY * (2.0 * uv.y - 1.0);
    vec2 vd = normalize(dir.xy);
    vec2 foot = footAt(at.z);
    vec2 s = vec2(0.0);
    vec2 kept = vec2(0.0);
    float rough = wind.z;
    waves(s, kept, at.xy, vd, foot, vec2(0.940, 0.342), 9.0, 0.0156 * rough, 0.0);
    waves(s, kept, at.xy, vd, foot, vec2(0.906, -0.423), 7.4, 0.0156 * rough, 17.3);
    waves(s, kept, at.xy, vd, foot, vec2(0.883, 0.469), 4.2, 0.020 * rough, 31.7);
    waves(s, kept, at.xy, vd, foot, vec2(0.956, -0.292), 3.5, 0.020 * rough, 5.9);
    waves(s, kept, at.xy, vd, foot, vec2(0.857, -0.515), 2.0, 0.025 * rough, 47.1);
    waves(s, kept, at.xy, vd, foot, vec2(0.970, 0.242), 1.65, 0.025 * rough, 23.4);
    waves(s, kept, at.xy, vd, foot, vec2(0.914, 0.407), 0.95, 0.028 * rough, 11.8);
    waves(s, kept, at.xy, vd, foot, vec2(0.809, -0.588), 0.78, 0.028 * rough, 61.2);
    waves(s, kept, at.xy, vd, foot, vec2(0.934, -0.358), 0.45, 0.028 * rough, 37.6);
    waves(s, kept, at.xy, vd, foot, vec2(0.839, 0.545), 0.37, 0.028 * rough, 53.3);
    seen = kept.x / max(kept.y, 1e-6);
    float sv = dot(s, vd);
    float sc = s.x * vd.y - s.y * vd.x;
    // the waves too fine to see from here: the light they throw back flickers, each bit of the picture on its own
    fleck = flecks(uv, 3.5 * sea.w, 6.5 * sea.w, 0.0);
    float px = size.y / 1080.0;
    off = vec2(sc * 34.0, -sv * 150.0) * sea.y * px;
#ifndef SOFT
    // … and what they mirror is a pixel or two higher or lower
    off.y += (flecks(uv, 2.0 * sea.w, 4.0 * sea.w, 41.0) - 0.5) * 5.0 * (1.0 - seen) * sea.y * rough * px;
#endif
    float close = exp(clamp(sv * 22.0 / max(rough, 0.2), -1.2, 1.2));
#ifdef SOFT
    // (out of focus, the points of light that flash on the water are wide and faint)
    float sparkle = 0.55 + 0.9 * fleck;
#else
    float sparkle = 0.38 + 1.86 * fleck * fleck;
#endif
    glint = mix(1.0, mix(sparkle, close, seen), sea.z);
}
`;

/**
 * A picture of the room, or (LIGHTS) one group of the town's lights on black, added over it.
 * Defines: MASK (it has the picture of what is where), LIGHTS, IDS (the lights are cut one from another: living.ts mapLights),
 * SHARE (the picture of how much of the light is the lantern's), SKYPAN (the lighting's whole sky, for its clouds to
 * drift: study.ts StudySky).
 */
export const PICTURE_FRAGMENT = `
${COMMON}
uniform sampler2D textureSampler;
uniform vec4 color;
#ifdef IDS
uniform sampler2D idSampler;
#endif
#ifdef SHARE
uniform sampler2D shareSampler;
#endif
// a group of lights: x how far it is on (0..1), y how much each light shimmers, z how much a light is dimmed
// when it is put out for a while (0 = they all stay on), w how much its bright points shimmer (a group that is
// not cut into its lights: the street lamps)
uniform vec4 lights;
// a picture of the room: x how much its stars twinkle, y the lantern's flame now (round 0: what it lights is that
// much brighter), z how far its sea's own ripples are carried along with the waves (0 = they stay as rendered)
uniform vec4 life;
// LIGHTS, the harbour light: x where it is across the picture (u), y how wide a strip of the picture is its own,
// z how bright it is now (0..1; 1 = as rendered)
uniform vec3 blink;
// a picture of the night: x how far the stars it was rendered with are taken out (the real ones are drawn over it),
// y how much darker its sky is made higher up (so that they show)
uniform vec4 night;
#ifdef SKYPAN
// the lighting's whole sky (study.ts StudySky): straight up at its top, all round across it
uniform sampler2D panSampler;
// x how far round the zenith its clouds have drifted (radians), y how much of the sky drifts, z 1: only its detail
// (a glow round the sun stays where the sun is)
uniform vec4 pan;
// x, y the heights (radians) at its bottom and top, z its pixels to a radian across
uniform vec4 panLat;
// where its sun is (a unit room direction; w 0: it has none): the sky round it stays still
uniform vec4 panSun;
#endif

// The picture at a place worked out here (not the pixel's own). Its level of detail is given, the one the pixel's
// own place has: inside a branch that only some pixels take, the GPU cannot tell it from their neighbours
vec3 picture(vec2 uv, float lod) { return texture2DLodEXT(textureSampler, uv, lod).rgb; }

// how far a place in the picture is open water for soft pixels round it (soft: a level of the picture's smaller
// copies)
float openWater(vec2 uv, float soft) {
#ifdef MASK
    return smoothstep(0.8, 0.98, texture2DLodEXT(maskSampler, uv, soft + 1.0).r);
#else
    return 1.0;
#endif
}

#ifndef LIGHTS
// The picture's ripples at a point of the sea (what stands out from the water round it), and whether it is open
// water there
vec3 ripples(vec2 P, float lod, float soft, out float ok) {
    vec2 uv = seaUv(P);
    // (past the picture's edge: the water just inside it, mirrored, so that no ripple is drawn out along the edge)
    uv = 1.0 - abs(1.0 - abs(uv));
    ok = openWater(uv, soft);
    return picture(uv, lod) - texture2DLodEXT(textureSampler, uv, soft).rgb;
}

const vec3 LUMA = vec3(0.3, 0.6, 0.1);
// The water to one side of a place in the picture, off widths of the picture away: what it looks like there
// without its ripples (rgb), and whether it is open water (a)
vec4 aside(vec2 uv, float off, float soft) {
    vec2 at = vec2(uv.x + off, uv.y);
    return vec4(texture2DLodEXT(textureSampler, at, soft).rgb, openWater(at, soft));
}
// … the darker of two such places (one that is not open water does not count, unless neither is)
vec4 darker(vec4 a, vec4 b) {
    return dot(a.rgb, LUMA) + 9.0 * (1.0 - a.a) < dot(b.rgb, LUMA) + 9.0 * (1.0 - b.a) ? a : b;
}
#endif

void main(void) {
    vec3 m = vec3(0.0);
#ifdef MASK
    m = texture2D(maskSampler, vUV).rgb;
#endif
    vec3 c = texture2D(textureSampler, vUV).rgb;
    // how many of the picture's pixels one pixel of the window covers, as a level of its smaller copies
    vec2 dx = dFdx(vUV) * size;
    vec2 dy = dFdy(vUV) * size;
    float lod = max(0.5 * log2(max(max(dot(dx, dx), dot(dy, dy)), 1e-8)), 0.0);
    float wet = m.r;
    // the water moves (a room that does not say where its sea is keeps it as it was rendered)
    bool moves = wet > 0.004 && sea.y > 0.0;
#ifdef LIGHTS
    // a group's picture is black nearly everywhere: where nothing is lit anywhere near, there is nothing to wobble
    // (its smaller copies tell: one for a lone light close by, one for many further off)
    if (moves) moves = dot(texture2DLodEXT(textureSampler, vUV, 3.0).rgb + texture2DLodEXT(textureSampler, vUV, 5.0).rgb, vec3(1.0)) > 0.0;
#endif
    if (moves) {
        vec3 spot = seaAt(vUV);
        vec2 off;
        float glint;
        float seen;
        float fleck;
        water(vUV, spot, off, glint, seen, fleck);
        vec2 at = vUV + off / size;
#ifdef MASK
        // only water is read: next to the shore, a boat or the balustrade the reflections keep still
        at = mix(vUV, at, smoothstep(0.55, 0.98, texture2DLodEXT(maskSampler, at, lod).r));
#endif
        vec3 w = picture(at, lod);
#ifdef LIGHTS
        w *= glint;
#else
        // The picture's own ripples are frozen. They are taken off the water (what is left is the water without
        // them: the sky and the town it mirrors), and put back a little upwind of where they were rendered, moving
        // on with the waves. Twice over, half a turn apart, one fading in as the other fades out, so that none has
        // to go far from where it belongs (the ripples in a cloud's reflection stay in it)
        float soft = clamp(log2(2.2 / footAt(spot.z).x), 2.5, 4.5);
        vec3 calm = texture2DLodEXT(textureSampler, at, soft).rgb;
        float f = fract(time * sea.w / 3.0 + 0.35 * field(vUV * vec2(4.0, 3.0) + 7.7).x);
        float f2 = fract(f + 0.5);
        vec2 run = wind.xy * 4.5;
        float okA;
        float okB;
        vec3 a = ripples(spot.xy - run * (f - 0.5), lod, soft, okA);
        vec3 b = ripples(spot.xy - run * (f2 - 0.5), lod, soft, okB);
        float wa = (1.0 - abs(2.0 * f - 1.0)) * okA;
        float wb = (1.0 - abs(2.0 * f2 - 1.0)) * okB;
        float open = openWater(at, soft);
        vec3 moving = (a * wa + b * wb) / max(sqrt(wa * wa + wb * wb), 0.5);
        // far off, where they are a pixel or two each, they come and go as well
        moving *= mix(1.0, 0.35 + 1.3 * fleck, (1.0 - seen) * sea.z);
        w = mix(w, calm + moving, open * life.z);
        // Points of light on the water (much brighter than the water round them, or water all but white) flash
        // brighter as the waves turn them our way
        float even = dot(calm, LUMA);
        float lit = max(smoothstep(0.05, 0.22, dot(w, LUMA) - even), 0.6 * smoothstep(0.86, 0.98, even)) * open;
        float more = glint - 1.0;
        float flash = max(more, 0.0);
        w *= 1.0 + lit * min(flash * flash, 1.5);
        // Where the sun lies on the water: a streak up the picture, all but white, brighter than the water on both
        // sides of it. What it adds to that water is the sun mirrored by the waves, so it breaks up as their
        // reflections of the town's lights do: its edges shimmer, and close by, where the picture shows the waves,
        // they part it. Far off its middle stays nearly whole: burnt out, it has more light than the picture can
        // show, and the waves there are too fine to part it
        float glow = smoothstep(0.78, 0.9, even) * open;
        if (glow > 0.0) {
            vec4 left = darker(aside(at, -0.06, soft), aside(at, -0.14, soft));
            vec4 right = darker(aside(at, 0.06, soft), aside(at, 0.14, soft));
            vec3 beside = dot(left.rgb, LUMA) > dot(right.rgb, LUMA) ? left.rgb : right.rgb;
            float rest = dot(beside, LUMA);
            float white = smoothstep(0.75, 1.0, clamp((even - rest) / max(1.0 - rest, 0.02), 0.0, 1.0));
            // (only where the water on both sides is there to tell by: not next to the shore, or between balusters)
            w += max(calm - beside, 0.0) * (glow * left.a * right.a) * (more < 0.0 ? more * (1.0 - 0.8 * white * (1.0 - seen)) : more);
        }
#endif
        c = mix(c, w, wet);
    }
#ifdef LIGHTS
    float level = lights.x;
    float land = 1.0 - wet;
#ifdef IDS
    vec4 id = texture2D(idSampler, vUV);
    if (id.a > 0.5 && land > 0.5) {
        float r = id.r * 0.99609375 + id.g * 0.00389099;
        float r2 = hash11(r * 91.7 + 0.31);
        float r3 = hash11(r * 37.3 + 0.77);
        float small = 1.0 - id.b;
        // each light comes on at its own moment as the evening goes on
        float lit = smoothstep(0.0, 0.07, level - r3 * 0.93);
        // the air between: it shimmers at its own pace, slowly and (less) fast, a small window more than a lit front
        float tw = 1.0 + lights.y * (0.35 + 0.65 * small) * (1.3 * (drift(time * mix(1.1, 3.3, r2) + r * 157.0, r * 13.0) - 0.5) + 0.7 * (drift(time * mix(5.0, 9.0, r3) + r * 91.0, r * 17.0 + 3.0) - 0.5));
        // a television's light jumps about
        if (c.b > c.r * 1.04) tw *= 0.72 + 0.56 * drift(time * 3.1 + r * 77.0, r * 29.0 + 0.5);
        // now and then one is put out, and lit again later
        float span = mix(700.0, 2100.0, r2);
        float x = fract(time / span + r * 7.0);
        float gone = lights.z * step(0.5, small);
        float ramp = 0.9 / span;
        float out_ = smoothstep(0.0, ramp, x) * (1.0 - smoothstep(0.14, 0.14 + ramp, x));
        c *= lit * tw * (1.0 - gone * out_);
    } else {
        c *= level;
    }
#else
    c *= level;
    // A bright point (a street lamp) shimmers in the air between, each on its own. A lit front does not: what
    // shimmers is what stands out from the light round it
    float peak = max(c.r, max(c.g, c.b));
#ifdef SOFT
    vec3 about = texture2DLodEXT(textureSampler, vUV, clamp(log2(max(blur, 1.0)) + 2.0, 3.0, 8.0)).rgb * level;
#else
    vec3 about = texture2DLodEXT(textureSampler, vUV, 3.0).rgb * level;
#endif
    float point = land * lights.w * smoothstep(0.12, 0.4, peak - max(about.r, max(about.g, about.b)));
    if (point > 0.0) {
#ifdef SOFT
        float air = flecks(vUV, 1.3, 3.5, 7.0);
#else
        vec2 g = vUV * size / 4.0;
        vec2 gi = floor(g);
        vec2 gf = fract(g);
        gf = gf * gf * (3.0 - 2.0 * gf);
        vec4 seed = vec4(hash12(gi), hash12(gi + vec2(1.0, 0.0)), hash12(gi + vec2(0.0, 1.0)), hash12(gi + vec2(1.0, 1.0)));
        vec4 rate = 1.3 + 2.2 * seed;
        float air = mix(
            mix(drift(time * rate.x + seed.x * 40.0, seed.x * 9.0), drift(time * rate.y + seed.y * 40.0, seed.y * 9.0), gf.x),
            mix(drift(time * rate.z + seed.z * 40.0, seed.z * 9.0), drift(time * rate.w + seed.w * 40.0, seed.w * 9.0), gf.x),
            gf.y
        );
#endif
        c *= 1.0 + point * 1.6 * (air - 0.5);
    }
#endif
    // the harbour light goes out and comes on again: whatever is red in its strip of the picture is its light
    float red = clamp((c.r - 1.9 * c.g) * 8.0, 0.0, 1.0) * (1.0 - smoothstep(blink.y * 0.6, blink.y, abs(vUV.x - blink.x)));
    c *= mix(1.0, blink.z, red);
#else
    float sky = m.g * (1.0 - wet);
#ifdef SKYPAN
    if (pan.y > 0.0 && sky > 0.0) {
        // The clouds drift: the sky here as it was rendered is swapped for the sky that far round the zenith, in the
        // whole sky's picture (which the room's picture was rendered from: the two are all but the same). Only the
        // difference is added, so where the two pictures differ (the haze in front of the sky) stays as it was
        vec3 d = normalize(camF + camX * (2.0 * vUV.x - 1.0) + camY * (2.0 * vUV.y - 1.0));
        float v = (asin(clamp(d.z, -1.0, 1.0)) - panLat.x) / (panLat.y - panLat.x);
        float u = 0.5 - atan(d.y, d.x) / 6.2831853;
        // its level of detail: how many of its pixels one pixel of the window covers (worked out, not left to the
        // GPU: it would see the jump where its two edges meet)
        float tpp = panLat.z * 2.0 * length(camY) / size.y * exp2(lod);
        float pl = log2(max(tpp, 1.0));
#ifdef SOFT
        pl = max(pl, log2(max(tpp * blur * 0.5, 1.0)));
#endif
        vec2 was = vec2(u, v);
        vec2 from = vec2(u + pan.x / 6.2831853, v);
        vec3 moved = texture2DLodEXT(panSampler, from, pl).rgb - texture2DLodEXT(panSampler, was, pl).rgb;
        if (pan.z > 0.5) moved -= texture2DLodEXT(panSampler, from, pl + 5.0).rgb - texture2DLodEXT(panSampler, was, pl + 5.0).rgb;
        float still = panSun.w * smoothstep(0.94, 0.985, dot(d, panSun.xyz));
        c = max(c + moved * sky * pan.y * (1.0 - still), 0.0);
    }
#endif
    if (night.x > 0.0 && sky > 0.5) {
        // the stars the picture was rendered with are taken out: the real ones are drawn over it
        c = mix(c, min(c, texture2DLodEXT(textureSampler, vUV, 2.5).rgb), night.x);
    } else if (life.x > 0.0 && sky > 0.5) {
        // a star is what stands out from the sky round it: it twinkles
        vec3 about = texture2DLodEXT(textureSampler, vUV, 2.5).rgb;
        vec3 star = max(c - about, 0.0);
        vec2 cell = floor(vUV * size / 4.0);
        float seed = hash12(cell);
        float tw = 1.0 + life.x * 1.5 * (drift(time * (2.5 + 4.0 * seed) + seed * 50.0, seed * 11.0) - 0.5);
        c = min(c, about) + star * max(tw, 0.0);
    }
    // the far hills under it go dark with it, all of them alike (a silhouette against the haze over the sea), but
    // not what the town's lights light
    float hill = m.b * (1.0 - smoothstep(0.25, 0.5, max(c.r, max(c.g, c.b))));
    if (night.y > 0.0 && max(sky, hill) > 0.0) {
        // the night sky darker higher up, away from the haze over the sea (from and to how high: z, w)
        float up = normalize(camF + camX * (2.0 * vUV.x - 1.0) + camY * (2.0 * vUV.y - 1.0)).z;
        // (added up: where the two meet, the picture's mask has some of each)
        c *= 1.0 - night.y * min(1.0, sky * smoothstep(night.z, night.w, up) + hill * 0.9);
    }
#ifdef SHARE
    // The lantern's flame wavers: what it lights wavers with it. That is the terrace and what stands on it, not
    // the sky, the sea or anything far off (the picture of shares gives it those as well: by night nearly all the
    // light in front of them is the haze the lantern lights, and a whole sky going dim with a flame looks wrong)
    c *= 1.0 + life.y * texture2D(shareSampler, vUV).r * (1.0 - max(m.r, max(m.g, m.b)));
#endif
#endif
    gl_FragColor = vec4(c, 1.0) * color;
}`;

/**
 * The night sky, added over the picture of the room: the real stars where you are (deck.ts draws them for the view,
 * each one's own number in the alpha), each twinkling on its own, more and in colours low down where there is more
 * air in the way; the Milky Way; and shooting stars. Only on the sky: the town, the hills and the sea stand in front.
 * Defines: MASK, SOFT.
 */
export const STARS_FRAGMENT = `
${COMMON}
uniform sampler2D textureSampler;
uniform vec4 color;
// x how far the stars are out (0..1: the dusk, clouds), y how much they twinkle, z how bright the Milky Way is
uniform vec4 stars;
// from the room's directions to the galaxy's: (dir * galaxy) has x toward its centre, z toward its north pole
uniform mat3 galaxy;
// two shooting stars: where each runs from (xy) and to (zw), in the picture's (u, v); x, z how far along each is
// (0..1), y, w how bright (0: none)
uniform vec4 meteorA;
uniform vec4 meteorB;
uniform vec4 meteors;

float hash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
// a level (0..1) that changes smoothly through space, a new one every unit
float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(mix(hash13(i), hash13(i + vec3(1.0, 0.0, 0.0)), f.x), mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
        mix(mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), f.x), mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
        f.z
    );
}

// A shooting star running from a to b (the picture's u, v) at the pixel p (pixels): its head along of the way, the
// trail behind it, brightest at the head
float streak(vec4 seg, float along, vec2 p) {
    vec2 a = seg.xy * size;
    vec2 ab = seg.zw * size - a;
    float len = max(length(ab), 1.0);
    vec2 w = ab / len;
    vec2 ap = p - a;
    float t = dot(ap, w);
    float d = ap.x * w.y - ap.y * w.x;
    float head = along * len;
    float tail = head - max(0.5 * len * min(along * 1.8, 1.0), 3.0);
    float wide = 0.75;
#ifdef SOFT
    wide = max(wide, 0.35 * blur);
#endif
    float k = clamp((t - tail) / max(head - tail, 1.0), 0.0, 1.0);
    float trail = k * k * step(tail, t) * step(t, head + wide) * exp(-d * d / (2.0 * wide * wide));
    vec2 h = p - (a + w * head);
    float bloom = exp(-dot(h, h) / (2.0 * 2.6 * wide * wide));
    float life = smoothstep(0.0, 0.12, along) * (1.0 - smoothstep(0.7, 1.0, along));
    return (trail + 0.7 * bloom) * life * min(1.0, 0.75 / wide);
}

void main(void) {
    vec3 m = vec3(0.0, 1.0, 0.0);
#ifdef MASK
    m = texture2D(maskSampler, vUV).rgb;
#endif
    float sky = m.g * (1.0 - m.r);
    vec3 c = vec3(0.0);
    if (sky > 0.0 && stars.x > 0.0) {
        vec3 dir = normalize(camF + camX * (2.0 * vUV.x - 1.0) + camY * (2.0 * vUV.y - 1.0));
        // low down there is more air in the way: the stars twinkle more, faster, and in colours
        float low = 1.0 - smoothstep(0.08, 0.6, dir.z);
        vec4 s = texture2D(textureSampler, vUV);
        if (s.r + s.g + s.b > 0.0) {
            float seed = s.a;
            float rate = mix(1.4, 3.6, seed) * (1.0 + 1.2 * low);
            float amp = stars.y * (0.3 + 0.9 * low);
            float tw = 1.0 + amp * (1.4 * (drift(time * rate + seed * 50.0, seed * 11.0) - 0.5) + 0.8 * (drift(time * rate * 2.3 + seed * 70.0, seed * 13.0 + 5.0) - 0.5));
            vec3 hue = vec3(drift(time * 6.0 + seed * 31.0, seed * 3.0), drift(time * 6.5 + seed * 37.0, seed * 5.0), drift(time * 7.0 + seed * 41.0, seed * 7.0)) - 0.5;
            c = s.rgb * max(tw, 0.0) * (1.0 + hue * (low * stars.y * 0.6));
        }
        // the Milky Way: a band along the galaxy's middle, wider and brighter toward its centre, in clouds, with dark
        // lanes of dust along it
        if (stars.z > 0.0 && dir.z > 0.0) {
            vec3 g = dir * galaxy;
            float b = asin(clamp(g.z, -1.0, 1.0));
            float centre = 0.5 + 0.5 * g.x / max(length(g.xy), 1e-4);
            float w = 0.075 + 0.12 * centre * centre;
            float band = exp(-b * b / (w * w));
            if (band > 0.01) {
                vec3 q = g * 7.0;
                float clouds = 0.5 * noise3(q) + 0.3 * noise3(q * 2.3 + 4.1) + 0.2 * noise3(q * 5.3 + 9.7);
                float dust = smoothstep(0.45, 0.8, noise3(g * 11.0 + 2.3)) * exp(-b * b / (0.0012 + 0.15 * w * w));
                float glow = band * (0.45 + 0.55 * centre) * (0.3 + 1.4 * clouds) * (1.0 - 0.7 * dust);
                c += mix(vec3(0.78, 0.84, 1.0), vec3(1.0, 0.94, 0.84), centre * centre) * glow * smoothstep(0.02, 0.25, dir.z) * stars.z;
            }
        }
        vec2 p = vUV * size;
        if (meteors.y > 0.0) c += vec3(0.86, 1.0, 0.9) * streak(meteorA, meteors.x, p) * meteors.y;
        if (meteors.w > 0.0) c += vec3(0.86, 1.0, 0.9) * streak(meteorB, meteors.z, p) * meteors.w;
        c *= stars.x * sky;
    }
    gl_FragColor = vec4(c, 1.0) * color;
}`;

/**
 * The lighthouse, added over the picture: its lamp flashing as the beam comes round, the glow round it, the beam
 * itself in the haze, and its light on the water. Defines: MASK.
 */
export const BEAM_FRAGMENT = `
${COMMON}
uniform vec4 color;
// the lamp (metres), and where it is in the picture (u, v; z = 1 when it is in front of the camera)
uniform vec3 lampPos;
uniform vec3 lampUv;
// x: the first beam's bearing now (radians), y: the second beam's lead over it, z: how much haze shows the beams,
// w: how bright the whole is (the lamps coming on at dusk)
uniform vec4 beam;

const vec3 LAMP = vec3(1.0, 0.9, 0.74);

// how bright the lamp is in a direction (unit, flat) with a beam on bearing a: the beam itself, and its skirt
float toward(float a, vec2 to) {
    float ang = acos(clamp(cos(a) * to.x + sin(a) * to.y, -1.0, 1.0));
    return exp(-ang * ang / 0.0042) + 0.07 * exp(-ang * ang / 0.11);
}

// A beam on bearing a, seen in the haze along the view v (unit). land: the far shore is behind this pixel (it
// hides the beam beyond it; the part of the beam over the bay still shows in front of it)
float shaft(vec3 v, float a, float land) {
    vec3 d = normalize(vec3(cos(a), sin(a), -0.012));
    vec3 w0 = camPos - lampPos;
    float b = dot(v, d);
    float dv = dot(v, w0);
    float e = dot(d, w0);
    float den = max(1.0 - b * b, 1e-4);
    // where the view and the beam pass closest: tc along the view (not behind the camera), sc along the beam (not
    // behind the lamp)
    float tc = max((b * e - dv) / den, 0.0);
    float sc = max(e + b * tc, 0.0);
    tc = max(dot(sc * d - w0, v), 0.0);
    vec3 gap = w0 + tc * v - sc * d;
    float wide = 1.4 + sc * 0.021;
    float across = exp(-dot(gap, gap) / (wide * wide));
    // haze throws more light on than back: the beam is brighter coming our way
    float fore = 0.33 / pow(1.2025 - 0.9 * (-b), 1.5);
    float through = 1.0 / max(sqrt(den), 0.3);
    float shown = 1.0 - land * smoothstep(140.0, 300.0, tc);
    return across * fore * through * shown * exp(-sc / 2600.0) * 30.0 / (sc + 30.0);
}

void main(void) {
    vec3 m = vec3(0.0, 1.0, 0.0);
#ifdef MASK
    m = texture2D(maskSampler, vUV).rgb;
#endif
    float wet = m.r;
    float sky = m.g * (1.0 - wet);
    float open = max(m.r, max(m.g, m.b));
    vec3 dir = camF + camX * (2.0 * vUV.x - 1.0) + camY * (2.0 * vUV.y - 1.0);
    vec3 v = normalize(dir);
    float a1 = beam.x;
    float a2 = beam.x + beam.y;
    vec3 sum = vec3(0.0);

    // the beams in the haze (against the sky: the land stands in front of them)
    if (open > 0.0 && beam.z > 0.0) sum += LAMP * (shaft(v, a1, 1.0 - max(sky, wet)) + shaft(v, a2, 1.0 - max(sky, wet))) * beam.z * open;

    // the lamp itself: its flash as a beam comes round to us, the glow round it (nothing of it reaches further)
    vec2 q = (vUV - lampUv.xy) * size * (1080.0 / size.y);
    float r = length(q);
    if (lampUv.z > 0.5 && open > 0.0 && r < 640.0) {
        vec2 toCam = normalize(camPos.xy - lampPos.xy);
        float flash = toward(a1, toCam) + toward(a2, toCam);
        float glow = 0.1 + flash;
        float core = exp(-r * r / 2.6) * (0.5 + 1.2 * flash);
        float halo = glow * 0.5 / pow(1.0 + r * r / (16.0 + 40.0 * flash), 1.5);
        float veil = flash * 0.07 * exp(-r / (40.0 + 60.0 * flash));
        // the lens draws fine rays through a point this bright
        vec2 qa = vec2(q.x * 0.978 - q.y * 0.208, q.x * 0.208 + q.y * 0.978);
        float rays = (exp(-qa.y * qa.y / 0.6) * exp(-abs(qa.x) / (6.0 + 26.0 * flash)) + exp(-qa.x * qa.x / 0.6) * exp(-abs(qa.y) / (5.0 + 18.0 * flash))) * flash * 0.4;
        sum += LAMP * (core + halo + veil + rays) * open;
    }

    // its light on the water: a path of glints toward us when a beam points our way
    if (wet > 0.004) {
        float H = max(camPos.z - sea.x, 0.5);
        float t = H / max(-dir.z, 1e-4);
        vec3 P = camPos + dir * t;
        vec3 toLamp = lampPos - P;
        float away = length(toLamp);
        vec3 l = toLamp / away;
        vec3 n = normalize(l - v);
        // how steep a wave has to be here to throw the lamp's light our way
        vec2 need = n.xy / max(n.z, 1e-3);
        float rough = 0.085 * max(wind.z, 0.3);
        float path = exp(-dot(need, need) / (2.0 * rough * rough));
        vec2 from = normalize(P.xy - lampPos.xy);
        float lit = toward(a1, from) + toward(a2, from);
        float reach = exp(-away / 1400.0) * 300.0 / (300.0 + away);
        float amount = lit * reach * path * 2.4 * wet;
        // (the waves are worked out only where the path shows)
        if (amount > 0.0004) {
            vec2 off;
            float glint;
            float seen;
            float fleck;
            water(vUV, seaAt(vUV), off, glint, seen, fleck);
            sum += LAMP * amount * glint;
        }
    }
    gl_FragColor = vec4(sum * beam.w, 1.0) * color;
}`;
