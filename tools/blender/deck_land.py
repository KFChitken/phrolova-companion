# What she sees from the roof terrace (观景台): a bay on the sea in the style of Rinascita's coast, built here from
# numbers and free Poly Haven textures (CC0). Used by phrolova_deck.py:
#   import deck_land as D; D.build(K)       (K = home_kit, already init'ed)
#
# Metres, Z up; the terrace floor is at z = 0, the sea 14 m below. Compass, as the pictures have it: -Y is west (the
# open sea, where the sun sets), -X is north (the far shore of the bay with the town, its bell tower, its church and
# its harbour, ~0.5–0.9 km away), and the headland with the lighthouse is north-west, 1.4 km away.
#
# Night lights: windows, street lamps, the lighthouse and the floodlit bell tower glow only when the scene's custom
# property "lights" names their group (1 = lamps, lighthouse, harbour; 2 and 3 = half the windows each). The plates
# are rendered with lights = 0; study_export.py renders each group alone (lights = 1, 2, 3) into a "lights layer"
# the app adds over the plate, one group after another, as dusk turns to night.
import bpy, bmesh, math, random
import numpy as np
from mathutils import Vector, Matrix

SEA_Z = -14.0
K = None

# ---------------------------------------------------------------- the coast
# the far (north) shore, west to east: the open coast, the headland with the lighthouse, the town's waterfront
NORTH_COAST = [(-6000, -470), (-3000, -482), (-2000, -500), (-1200, -532), (-930, -560), (-858, -574), (-818, -580),
               (-790, -558), (-745, -522), (-625, -472), (-484, -392), (-382, -302), (-332, -200), (-313, -100),
               (-306, 0), (-312, 200), (-305, 600), (-300, 3700)]
NORTH_LAND = NORTH_COAST + [(-30000, 3700), (-30000, -470)]
# our shore (south): the bay's south side, round the point the house stands on, then the open coast going south
SOUTH_COAST = [(-30, 3700), (-32, 200), (-31, 40), (-25, 6), (-15, -16), (2, -27), (40, -31), (200, -40), (600, -60),
               (2000, -100), (30000, -150)]
SOUTH_LAND = SOUTH_COAST + [(30000, 3700)]
# the town's waterfront, as x along y (for placing rows of houses parallel to it)
SHORE = sorted((y, x) for x, y in NORTH_COAST if x > -500)

LIGHTHOUSE = (-808.0, -552.0)
CAMPANILE = (-372.0, -34.0)
CHURCH = (-404.0, 18.0)
TOWN_Y = (-262.0, 230.0)          # the town's stretch of waterfront


def inside(px, py, poly):
    res = np.zeros(px.shape, bool)
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        cond = (y1 > py) != (y2 > py)
        with np.errstate(divide="ignore", invalid="ignore"):
            xint = (x2 - x1) * (py - y1) / (y2 - y1) + x1
        res ^= cond & (px < xint)
    return res


def line_dist(px, py, line):
    d = np.full(px.shape, np.inf)
    for (ax, ay), (bx, by) in zip(line, line[1:]):
        vx, vy = bx - ax, by - ay
        t = np.clip(((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy), 0, 1)
        d = np.minimum(d, np.hypot(px - (ax + t * vx), py - (ay + t * vy)))
    return d


def smooth(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


_lattice = {}
def vnoise(x, y, seed):
    if seed not in _lattice:
        _lattice[seed] = np.random.RandomState(seed).rand(256, 256)
    G = _lattice[seed]
    xi = np.floor(x).astype(np.int64)
    yi = np.floor(y).astype(np.int64)
    fx, fy = x - xi, y - yi
    sx, sy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    x0, y0, x1, y1 = xi % 256, yi % 256, (xi + 1) % 256, (yi + 1) % 256
    a = G[x0, y0] + (G[x1, y0] - G[x0, y0]) * sx
    b = G[x0, y1] + (G[x1, y1] - G[x0, y1]) * sx
    return a + (b - a) * sy


def fbm(x, y, octaves=5, seed=0):
    total, amp, norm = 0.0, 1.0, 0.0
    for i in range(octaves):
        total = total + amp * vnoise(x * 2 ** i + 17.3 * i, y * 2 ** i - 9.1 * i, seed + i)
        norm += amp
        amp *= 0.5
    return total / norm * 2 - 1      # about -1..1


def ground(x, y):
    """Height above the sea (m), signed distance to the coast (m, + on land) and how much of the town is there"""
    x = np.asarray(x, float)
    y = np.asarray(y, float)
    north = inside(x, y, NORTH_LAND)
    south = inside(x, y, SOUTH_LAND)
    dn = line_dist(x, y, NORTH_COAST)
    ds = line_dist(x, y, SOUTH_COAST)
    d = np.where(north, dn, np.where(south, ds, -np.minimum(dn, ds)))
    n1 = fbm(x / 700, y / 700, 5, 3)
    n2 = fbm(x / 90, y / 90, 4, 11)
    n3 = fbm(x / 14, y / 14, 3, 23)
    h = np.zeros_like(x)
    # under the sea: shelves down from the shore (hidden by the water)
    sea = d < 0
    h[sea] = -1.0 - 0.35 * np.minimum(-d[sea], 80)
    # the far shore: a waterfront quay in the town, cliffs on the headland, low rocks to the east; hills behind
    town = smooth(TOWN_Y[0] - 40, TOWN_Y[0] + 20, y) * (1 - smooth(TOWN_Y[1] - 20, TOWN_Y[1] + 60, y))
    # (the town climbs its hillside to the top of the houses; above them the hills go on as everywhere else)
    quay = np.where(d < 1.2, 2.0 * smooth(0, 1.2, d), 2.0) + 0.23 * np.clip(d - 14, 0, 420) + 0.06 * np.clip(d - 120, 0, 300) + 0.8 * n3 * smooth(16, 40, d)
    cliff = 17 * smooth(0, 11, d) + 0.05 * d + 2.5 * n3 * smooth(2, 12, d) + 6 * n2 * smooth(10, 60, d)
    east = 5 * smooth(0, 8, d) + 0.09 * d + 2 * n3 + 4 * n2 * smooth(10, 60, d)
    near = np.where(y < 0, cliff, east)
    hills = 200 * smooth(260, 1300, d) + 70 * n1 * smooth(150, 900, d)
    # the mountains behind: a range along the coast, well inland (by the distance from the shore, so it is a
    # rolling ridge and not one peak where two slopes meet), peaks and saddles along it, gullies down its sides
    ridge = 1 - np.abs(fbm(x / 1500, y / 1500, 4, 31))
    rough = fbm(x / 420, y / 420, 4, 41)
    # (they go down again toward the land's far edge, so its end is never seen against the sky)
    away = 1 - smooth(4300, 6600, -x)
    far = (280 * smooth(1200, 4200, d) * (0.3 + 0.7 * ridge ** 1.5) + 55 * rough * smooth(500, 1800, d)) * away
    hills = hills * (0.35 + 0.65 * away)
    hn = town * quay + (1 - town) * near + hills + far
    hn = np.maximum(hn, 0.3 * smooth(0, 3, d))
    # our side: the cliff the house stands on (10 m), rising gently behind
    hs = 10.5 * smooth(0, 9, d) + 0.05 * np.maximum(0, d - 9) + 1.6 * n3 * smooth(1, 8, d) + 5 * n2 * smooth(60, 200, d) \
        + 40 * smooth(150, 900, d) * (0.6 + 0.4 * n1)
    h = np.where(north & ~sea, hn, h)
    h = np.where(south & ~sea, hs, h)
    town_paving = town * smooth(-2, 4, d) * (1 - smooth(300, 380, d)) * north
    return h, d, town_paving


def axis(lo, hi, s0=0.6, k=0.014, smax=24.0):
    def side(limit):
        pts = [0.0]
        while pts[-1] < limit:
            pts.append(pts[-1] + min(smax, s0 + k * pts[-1]))
        return np.array(pts)
    return np.concatenate([-side(-lo)[1:][::-1], side(hi)])


# ---------------------------------------------------------------- shader helpers
class G:
    """A small helper to wire node trees"""
    def __init__(self, nt):
        self.nt, self.N, self.L = nt, nt.nodes, nt.links

    def node(self, kind, **inputs):
        n = self.N.new(kind)
        for k, v in inputs.items():
            self.set(n.inputs[k], v)
        return n

    def set(self, sock, v):
        if hasattr(v, "is_output") or hasattr(v, "links"):
            self.L.new(v, sock)
        elif isinstance(v, (tuple, list)):
            sock.default_value = tuple(v) if len(sock.default_value) == len(v) else (*v, 1.0)
        else:
            sock.default_value = v

    def math(self, op, a, b=None, clamp=False):
        n = self.N.new("ShaderNodeMath")
        n.operation = op
        n.use_clamp = clamp
        self.set(n.inputs[0], a)
        if b is not None:
            self.set(n.inputs[1], b)
        return n.outputs[0]

    def vmath(self, op, a, b=None):
        n = self.N.new("ShaderNodeVectorMath")
        n.operation = op
        self.set(n.inputs[0], a)
        if b is not None:
            self.set(n.inputs[1], b)
        return n.outputs["Value"] if op in ("DOT_PRODUCT", "LENGTH", "DISTANCE") else n.outputs["Vector"]

    def mix(self, fac, a, b, blend="MIX"):
        n = self.N.new("ShaderNodeMix")
        n.data_type = "RGBA"
        n.blend_type = blend
        self.set(n.inputs["Factor"], fac)
        self.set(n.inputs["A"], a)
        self.set(n.inputs["B"], b)
        return n.outputs["Result"]

    def mixf(self, fac, a, b):
        n = self.N.new("ShaderNodeMix")
        n.data_type = "FLOAT"
        self.set(n.inputs["Factor"], fac)
        self.set(n.inputs["A"], a)
        self.set(n.inputs["B"], b)
        return n.outputs["Result"]

    def sep(self, v):
        n = self.N.new("ShaderNodeSeparateXYZ")
        self.set(n.inputs[0], v)
        return n.outputs

    def xyz(self, x, y, z):
        n = self.N.new("ShaderNodeCombineXYZ")
        self.set(n.inputs[0], x)
        self.set(n.inputs[1], y)
        self.set(n.inputs[2], z)
        return n.outputs[0]

    def attr(self, name, kind="GEOMETRY"):
        n = self.N.new("ShaderNodeAttribute")
        n.attribute_type = kind
        n.attribute_name = name
        return n.outputs

    def smooth(self, e0, e1, x):
        n = self.N.new("ShaderNodeMapRange")
        n.interpolation_type = "SMOOTHSTEP"
        self.set(n.inputs["Value"], x)
        n.inputs["From Min"].default_value = e0
        n.inputs["From Max"].default_value = e1
        return n.outputs["Result"]

    def tex(self, tid, kind, vec, colour=True, blend=0.3):
        path = K.tex_file(tid, kind)
        if not path:
            K.missing.append(f"texture {tid}")
            return None
        n = self.N.new("ShaderNodeTexImage")
        n.image = bpy.data.images.load(path, check_existing=True)
        n.image.colorspace_settings.name = "sRGB" if colour else "Non-Color"
        n.projection = "BOX"
        n.projection_blend = blend
        self.set(n.inputs["Vector"], vec)
        return n.outputs["Color"]

    def scaled(self, vec, s):
        return self.vmath("SCALE", vec, None) if False else self.vmath("MULTIPLY", vec, (1 / s, 1 / s, 1 / s))

    def out(self, shader):
        out = next(n for n in self.N if n.type == "OUTPUT_MATERIAL")
        self.L.new(shader, out.inputs["Surface"])


def new_mat(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    g = G(m.node_tree)
    for n in list(g.N):
        if n.type != "OUTPUT_MATERIAL":
            g.N.remove(n)
    return m, g


def haze(g, shader):
    """Far things fade into the air's colour: the World's custom properties haze_color / haze_dist (per lighting)"""
    L = g.node("ShaderNodeLightPath").outputs["Ray Length"]
    dist = g.math("MAXIMUM", g.attr("haze_dist", "VIEW_LAYER")[2], 1.0)
    k = g.math("SUBTRACT", 1.0, g.math("EXPONENT", g.math("DIVIDE", g.math("MULTIPLY", L, -1.0), dist)))
    k = g.math("MULTIPLY", k, 0.97)
    em = g.node("ShaderNodeEmission", Strength=1.0)
    g.set(em.inputs["Color"], g.attr("haze_color", "VIEW_LAYER")[0])
    mix = g.node("ShaderNodeMixShader")
    g.set(mix.inputs["Fac"], k)
    g.set(mix.inputs[1], shader)
    g.set(mix.inputs[2], em.outputs[0])
    return mix.outputs[0]


def lights_on(g, group):
    """1 when the scene's "lights" property names this group (a number, or a socket for per-window groups)"""
    cur = g.attr("lights", "VIEW_LAYER")[2]
    return g.math("LESS_THAN", g.math("ABSOLUTE", g.math("SUBTRACT", cur, group)), 0.5)


# ---------------------------------------------------------------- materials
def terrain_mat():
    m, g = new_mat("地形")
    tc = g.node("ShaderNodeTexCoord")
    pos = tc.outputs["Object"]
    L = g.node("ShaderNodeLightPath").outputs["Ray Length"]
    far = g.smooth(90, 260, L)
    rock_n = g.tex("coast_land_rocks_01", "diff", g.scaled(pos, 4.0)) or (0.3, 0.28, 0.25)
    rock_f = g.tex("aerial_rocks_02", "diff", g.scaled(pos, 45.0)) or (0.3, 0.28, 0.25)
    grass = g.tex("aerial_grass_rock", "diff", g.scaled(pos, 55.0)) or (0.12, 0.15, 0.06)
    grass2 = g.tex("aerial_grass_rock", "diff", g.scaled(pos, 9.0)) or (0.12, 0.15, 0.06)
    pave = g.tex("old_sandstone_02", "diff", g.scaled(pos, 3.0)) or (0.5, 0.45, 0.38)
    rock = g.mix(0.45, g.mix(far, rock_n, rock_f), (0.42, 0.40, 0.36), "MULTIPLY")
    detail = g.mix(far, grass2, grass)
    lum = g.node("ShaderNodeRGBToBW")
    g.set(lum.inputs["Color"], detail)
    # Mediterranean scrub: dark olive maquis in clumps, dry summer grass between, the texture only for its grain
    nm2 = g.node("ShaderNodeTexNoise", Scale=0.018, Detail=7.0, Roughness=0.6)
    g.set(nm2.inputs["Vector"], pos)
    scrub = g.mix(g.smooth(0.44, 0.60, nm2.outputs["Fac"]), (0.028, 0.042, 0.016), (0.10, 0.092, 0.048))
    green = g.mix(1.0, scrub, g.vmath("MULTIPLY", g.xyz(lum.outputs[0], lum.outputs[0], lum.outputs[0]), (3.2, 3.2, 3.2)), "MULTIPLY")
    nz = g.sep(g.node("ShaderNodeNewGeometry").outputs["Normal"])[2]
    coast = g.attr("coast")[2]
    nn = g.node("ShaderNodeTexNoise", Scale=0.03, Detail=4.0)
    g.set(nn.inputs["Vector"], pos)
    steep = g.smooth(0.84, 0.64, g.math("ADD", nz, g.math("MULTIPLY", g.math("SUBTRACT", nn.outputs["Fac"], 0.5), 0.25)))
    rocky = g.math("MAXIMUM", steep, g.smooth(7, 2, coast), clamp=True)
    col = g.mix(rocky, green, rock)
    town = g.attr("town")[2]
    col = g.mix(g.math("MULTIPLY", town, 0.85), col, g.mix(0.4, pave, (0.45, 0.40, 0.33)))
    # dark and wet where the sea reaches
    wet = g.smooth(1.6, 0.1, g.math("ADD", coast, 0.0))
    col = g.mix(g.math("MULTIPLY", wet, 0.7), col, (0.02, 0.02, 0.02), "MULTIPLY")
    b = g.node("ShaderNodeBsdfPrincipled", Roughness=0.9)
    g.set(b.inputs["Base Color"], col)
    g.set(b.inputs["Roughness"], g.mixf(wet, 0.92, 0.25))
    nrm = K.tex_file("coast_land_rocks_01", "nor_gl")
    if nrm:
        nm = g.node("ShaderNodeNormalMap", Strength=1.0)
        g.set(nm.inputs["Strength"], g.math("MULTIPLY", g.math("SUBTRACT", 1.0, far), rocky))
        g.set(nm.inputs["Color"], g.tex("coast_land_rocks_01", "nor_gl", g.scaled(pos, 4.0), colour=False))
        g.set(b.inputs["Normal"], nm.outputs["Normal"])
    g.out(haze(g, b.outputs[0]))
    return m


def sea_mat():
    m, g = new_mat("海")
    pos = g.node("ShaderNodeTexCoord").outputs["Object"]
    L = g.node("ShaderNodeLightPath").outputs["Ray Length"]
    fade = g.smooth(2500, 300, L)      # waves flatten into the distance (and stop shimmering)
    h = None
    for scale, amp, det in ((1 / 60.0, 1.0, 2.0), (1 / 9.0, 0.45, 3.0), (1 / 1.6, 0.18, 2.0)):
        n = g.node("ShaderNodeTexNoise", Scale=1.0, Detail=det, Roughness=0.55)
        n.noise_dimensions = "3D"
        g.set(n.inputs["Vector"], g.vmath("MULTIPLY", pos, (scale, scale * 1.8, scale)))
        v = g.math("MULTIPLY", n.outputs["Fac"], amp)
        h = v if h is None else g.math("ADD", h, v)
    bump = g.node("ShaderNodeBump", Distance=0.35)
    g.set(bump.inputs["Strength"], g.math("MULTIPLY", fade, 0.55))
    g.set(bump.inputs["Height"], h)
    b = g.node("ShaderNodeBsdfPrincipled", Roughness=0.035, IOR=1.333)
    g.set(b.inputs["Base Color"], (0.004, 0.022, 0.03))
    g.set(b.inputs["Normal"], bump.outputs["Normal"])
    g.out(b.outputs[0])
    return m


def foam_mat():
    m, g = new_mat("浪花")
    pos = g.node("ShaderNodeTexCoord").outputs["Object"]
    uv = g.sep(g.node("ShaderNodeUVMap").outputs["UV"])
    n = g.node("ShaderNodeTexNoise", Scale=0.6, Detail=6.0, Roughness=0.6)
    g.set(n.inputs["Vector"], pos)
    v = g.node("ShaderNodeTexVoronoi", Scale=1.3)
    v.feature = "DISTANCE_TO_EDGE"
    g.set(v.inputs["Vector"], pos)
    lace = g.smooth(0.12, 0.0, v.outputs["Distance"])
    edge = g.smooth(1.0, 0.0, uv[1])        # thick at the rocks, thinning out to sea
    a = g.math("MULTIPLY", g.math("MAXIMUM", g.math("MULTIPLY", edge, g.smooth(0.42, 0.62, n.outputs["Fac"])), g.math("MULTIPLY", lace, g.math("MULTIPLY", edge, 0.8))), 0.9)
    w = g.node("ShaderNodeBsdfPrincipled", Roughness=0.6)
    g.set(w.inputs["Base Color"], (0.75, 0.78, 0.78))
    tr = g.node("ShaderNodeBsdfTransparent")
    mix = g.node("ShaderNodeMixShader")
    g.set(mix.inputs["Fac"], a)
    g.set(mix.inputs[1], tr.outputs[0])
    g.set(mix.inputs[2], w.outputs[0])
    g.out(haze(g, mix.outputs[0]))
    return m


# sRGB colours of the town's plaster: ochre, salmon, cream, butter, terracotta, white, rose, sand
PLASTER = [(214, 160, 84), (218, 132, 98), (232, 214, 172), (236, 196, 110), (176, 92, 58), (236, 232, 220),
           (226, 160, 150), (205, 172, 122)]
SHUTTERS = [(46, 84, 56), (74, 50, 32), (40, 84, 92), (60, 70, 52)]


def srgb(c):
    return tuple(((v / 255 + 0.055) / 1.055) ** 2.4 if v / 255 > 0.04045 else v / 255 / 12.92 for v in c)


def ramp(g, fac, colours):
    r = g.N.new("ShaderNodeValToRGB")
    r.color_ramp.interpolation = "CONSTANT"
    els = r.color_ramp.elements
    n = len(colours)
    els[0].position = 0.0
    els[1].position = 1.0 / n
    for i in range(2, n):
        els.new(i / n)
    for e, c in zip(sorted(els, key=lambda e: e.position), colours):
        e.color = (*srgb(c), 1.0)
    g.set(r.inputs["Fac"], fac)
    return r.outputs["Color"]


def facade_mat():
    """Plastered house fronts with a grid of windows and shutters, from the faces' UVs (u counts windows across,
    v counts storeys up); each window may glow at night in group 2 or 3"""
    m, g = new_mat("房子")
    pos = g.node("ShaderNodeTexCoord").outputs["Object"]
    uv = g.sep(g.node("ShaderNodeUVMap").outputs["UV"])
    u, v = uv[0], uv[1]
    hr = g.attr("hr")[2]
    plaster = ramp(g, hr, PLASTER)
    det = g.tex("plastered_wall", "diff", g.scaled(pos, 3.0)) or (0.7, 0.7, 0.7)
    wall = g.mix(1.0, plaster, g.mix(0.55, (0.62, 0.62, 0.62), det), "MULTIPLY")
    wall = g.mix(1.0, wall, (1.6, 1.6, 1.6), "MULTIPLY")
    fu = g.math("ABSOLUTE", g.math("SUBTRACT", g.math("FRACT", u), 0.5))
    fv = g.math("FRACT", v)
    band = g.math("MULTIPLY", g.math("GREATER_THAN", fv, 0.30), g.math("LESS_THAN", fv, 0.80))
    band = g.math("MULTIPLY", band, g.math("GREATER_THAN", v, 0.3))
    win = g.math("MULTIPLY", band, g.math("LESS_THAN", fu, 0.15))
    shut = g.math("MULTIPLY", band, g.math("MULTIPLY", g.math("GREATER_THAN", fu, 0.15), g.math("LESS_THAN", fu, 0.29)))
    # each window's own dice: lit at night?, which group, shutters closed?
    cell = g.xyz(g.math("FLOOR", u), g.math("FLOOR", v), g.math("MULTIPLY", hr, 977.0))
    wn = g.node("ShaderNodeTexWhiteNoise")
    wn.noise_dimensions = "3D"
    g.set(wn.inputs["Vector"], cell)
    dice = g.sep(wn.outputs["Color"])
    closed = g.math("LESS_THAN", dice[2], 0.28)
    shutter_col = ramp(g, g.math("FRACT", g.math("MULTIPLY", hr, 7.31)), SHUTTERS)
    glass = (0.012, 0.014, 0.018)
    col = g.mix(shut, wall, shutter_col)
    col = g.mix(win, col, g.mix(closed, glass, shutter_col))
    # a stone plinth at the foot and a shadowed eave line at the top
    col = g.mix(g.math("LESS_THAN", v, 0.18), col, g.mix(0.5, col, (0.35, 0.32, 0.28), "MULTIPLY"))
    is_glass = g.math("MULTIPLY", win, g.math("SUBTRACT", 1.0, closed))
    b = g.node("ShaderNodeBsdfPrincipled")
    g.set(b.inputs["Base Color"], col)
    g.set(b.inputs["Roughness"], g.mixf(is_glass, 0.85, 0.08))
    group = g.math("ADD", 2.0, g.math("GREATER_THAN", dice[1], 0.5))
    lit = g.math("MULTIPLY", g.math("MULTIPLY", is_glass, g.math("LESS_THAN", dice[0], 0.42)), lights_on(g, group))
    warm = g.mix(g.math("FRACT", g.math("MULTIPLY", dice[0], 19.0)), (1.0, 0.56, 0.24), (1.0, 0.78, 0.52))
    g.set(b.inputs["Emission Color"], warm)
    g.set(b.inputs["Emission Strength"], g.math("MULTIPLY", lit, 6.0))
    g.out(haze(g, b.outputs[0]))
    return m


def plain_mat(name, tid, tile, tint, amount=0.6, rough=0.8, mult=None):
    m, g = new_mat(name)
    pos = g.node("ShaderNodeTexCoord").outputs["Object"]
    c = g.tex(tid, "diff", g.scaled(pos, tile)) if tid else None
    col = g.mix(amount, c, tint) if c is not None else tint
    if mult:
        col = g.mix(1.0, col, mult, "MULTIPLY")
    b = g.node("ShaderNodeBsdfPrincipled", Roughness=rough)
    g.set(b.inputs["Base Color"], col)
    g.out(haze(g, b.outputs[0]))
    return m


def glow_mat(name, colour, strength, group):
    """A lamp: dark glass by day, glowing when its group's lights render"""
    m, g = new_mat(name)
    b = g.node("ShaderNodeBsdfPrincipled", Roughness=0.2)
    g.set(b.inputs["Base Color"], (0.05, 0.05, 0.05))
    g.set(b.inputs["Emission Color"], colour)
    g.set(b.inputs["Emission Strength"], g.math("MULTIPLY", lights_on(g, group), strength))
    g.out(haze(g, b.outputs[0]))
    return m


# ---------------------------------------------------------------- building pieces into one mesh
class Mesh:
    """Collects quads/triangles with per-face UVs and a per-face value, then makes one object"""
    def __init__(self):
        self.verts, self.faces, self.uvs, self.vals, self.mats = [], [], [], [], []

    def face(self, pts, uvs=None, val=0.0, mat=0):
        base = len(self.verts)
        self.verts += [tuple(p) for p in pts]
        self.faces.append(tuple(range(base, base + len(pts))))
        self.uvs.append(uvs or [(0, 0)] * len(pts))
        self.vals.append(val)
        self.mats.append(mat)

    def make(self, name, mats, coll, attr="hr", smooth=False):
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.verts, [], self.faces)
        uvl = me.uv_layers.new(name="UVMap")
        flat = [c for f in self.uvs for uv in f for c in uv]
        uvl.data.foreach_set("uv", flat)
        a = me.attributes.new(attr, "FLOAT", "FACE")
        a.data.foreach_set("value", self.vals)
        for mt in mats:
            me.materials.append(mt)
        me.polygons.foreach_set("material_index", self.mats)
        if smooth:
            me.shade_smooth()
        me.validate()
        ob = bpy.data.objects.new(name, me)
        coll.objects.link(ob)
        return ob


def house(M, cx, cy, yaw, w, d, z0, storeys, roof, hr, flat_roof):
    """A plastered house: footprint w (along its local x) × d, from z0 up `storeys` storeys of 3.1 m; windows on all
    four sides; a hipped terracotta roof (or a flat one behind a parapet)"""
    c, s = math.cos(yaw), math.sin(yaw)
    def P(x, y, z):
        return (cx + c * x - s * y, cy + s * x + c * y, z)
    H = storeys * 3.1 + 0.35
    top = z0 + H
    hx, hy = w / 2, d / 2
    corners = [(-hx, -hy), (hx, -hy), (hx, hy), (-hx, hy)]
    for i in range(4):
        (x1, y1), (x2, y2) = corners[i], corners[(i + 1) % 4]
        L = math.hypot(x2 - x1, y2 - y1)
        n = max(1, round(L / 2.9))
        M.face([P(x1, y1, z0), P(x2, y2, z0), P(x2, y2, top), P(x1, y1, top)],
               [(0, 0), (n, 0), (n, H / 3.1), (0, H / 3.1)], hr, 0)
    if flat_roof:
        M.face([P(-hx, -hy, top), P(hx, -hy, top), P(hx, hy, top), P(-hx, hy, top)], None, hr, 2)
        return
    o = 0.35
    ax, ay = hx + o, hy + o
    rise = min(ax, ay) * math.tan(math.radians(21))
    zt = top - 0.12
    if ax >= ay:
        r1, r2 = P(-(ax - ay), 0, zt + rise), P(ax - ay, 0, zt + rise)
        q = [P(-ax, -ay, zt), P(ax, -ay, zt), P(ax, ay, zt), P(-ax, ay, zt)]
        roof.face([q[0], q[1], r2, r1], None, hr, 1)
        roof.face([q[2], q[3], r1, r2], None, hr, 1)
        roof.face([q[1], q[2], r2], None, hr, 1)
        roof.face([q[3], q[0], r1], None, hr, 1)
    else:
        r1, r2 = P(0, -(ay - ax), zt + rise), P(0, ay - ax, zt + rise)
        q = [P(-ax, -ay, zt), P(ax, -ay, zt), P(ax, ay, zt), P(-ax, ay, zt)]
        roof.face([q[0], q[1], r1], None, hr, 1)
        roof.face([q[1], q[2], r2, r1], None, hr, 1)
        roof.face([q[2], q[3], r2], None, hr, 1)
        roof.face([q[3], q[0], r1, r2], None, hr, 1)
    # the eave's underside, so the overhang is not see-through from below
    roof.face([q[3], q[2], q[1], q[0]], None, hr, 1)


def shore_x(y):
    return float(np.interp(y, [p[0] for p in SHORE], [p[1] for p in SHORE]))


def height_at(x, y):
    h, d, t = ground(np.array([x]), np.array([y]))
    return float(h[0]), float(d[0])


def build_town(coll_, rng):
    M, R = Mesh(), Mesh()
    placed = []
    gaps = []
    # keep clear: the bell tower, the church and its square, the harbour's slipway
    def clear(x, y, r):
        return (x - CAMPANILE[0]) ** 2 + (y - CAMPANILE[1]) ** 2 > (r + 9) ** 2 and \
               not (CHURCH[0] - 30 - r < x < CHURCH[0] + 34 + r and CHURCH[1] - 20 - r < y < CHURCH[1] + 20 + r)
    lamps = []
    # rows parallel to the shore (along y), stepping up the hill (towards -x); a street every few rows
    xs = np.linspace(TOWN_Y[0], TOWN_Y[1], 200)
    rows = []
    off = 15.0
    k = 0
    while off < 340:
        depth = rng.uniform(9, 13)
        rows.append((off + depth / 2, depth))
        off += depth + (rng.uniform(5, 7) if k % 3 == 2 else rng.uniform(1.5, 2.5))
        k += 1
    for ri, (dist, depth) in enumerate(rows):
        y = TOWN_Y[0] + rng.uniform(0, 8)
        while y < TOWN_Y[1]:
            w = rng.uniform(6.0, 11.0)
            yc = y + w / 2
            y += w + (rng.uniform(4, 9) if rng.random() < 0.08 else 0.0)
            # the shore is at about x = -472 … -500 here: find it along this y and go inland by `dist`
            sx0 = shore_x(yc)
            xc = sx0 - dist + rng.uniform(-1.4, 1.4)
            inland = dist / 340
            if rng.random() < 0.05 + 0.30 * inland:
                gaps.append((xc, yc, w, depth))
                continue
            if not clear(xc, yc, max(w, depth) / 2):
                continue
            hf, df = height_at(xc + depth / 2, yc)       # its seaward foot
            hb, _ = height_at(xc - depth / 2, yc)
            if df < 6:
                continue
            storeys = int(rng.choice([2, 3, 3, 4, 4, 5] if dist < 100 else [2, 2, 3, 3, 4]))
            z0 = SEA_Z + min(hf, hb) - 0.5
            yaw = math.radians(rng.uniform(-5, 5))
            hr = rng.random()
            house(M, xc, yc, yaw, depth, w, z0, storeys + int(max(0, hb - hf) / 3.1 + 0.5), R, hr, rng.random() < 0.18)
            placed.append((xc, yc))
        # a street lamp now and then along the street in front of this row
        if ri % 3 == 0:
            for yl in np.arange(TOWN_Y[0] + 10, TOWN_Y[1], 34 + ri):
                sx0 = shore_x(yl)
                xl = sx0 - dist + depth / 2 + 1.0
                hl, dl = height_at(xl, yl)
                if dl > 3 and clear(xl, yl, 1):
                    lamps.append((xl, yl, SEA_Z + hl))
    mats = [facade_mat(), K.surface("roof", "clay_roof_tiles_02", 2.2, tint=(0.42, 0.13, 0.06), tint_amount=0.35),
            plain_mat("flat_roof", "white_stucco", 3.0, (0.75, 0.72, 0.66))]
    _haze_existing(mats[1])
    houses = M.make("小城_房子", mats, coll_)
    # roofs: same object list but roof material at slot 1
    roofs = R.make("小城_屋顶", mats, coll_)
    # the waterfront: lamps every 22 m along the quay
    for yl in np.arange(TOWN_Y[0] + 6, TOWN_Y[1] - 6, 22.0):
        sx0 = shore_x(yl)
        xl = sx0 - 3.0
        lamps.append((xl, yl, SEA_Z + 2.0))
    return placed, lamps, gaps


def _haze_existing(mat):
    """Puts haze on a material made by home_kit.surface"""
    g = G(mat.node_tree)
    out = next(n for n in g.N if n.type == "OUTPUT_MATERIAL")
    src = out.inputs["Surface"].links[0].from_socket
    g.L.new(haze(g, src), out.inputs["Surface"])


def street_lamps(lamps, coll_):
    post_m = plain_mat("lamp_post", None, 1, (0.03, 0.03, 0.03), rough=0.5)
    glow = glow_mat("lamp_glow", (1.0, 0.66, 0.34), 60.0, 1.0)
    post = K.cyl("_lamp_post", 0.08, 3.6, (0, 0, 1.8), post_m, verts=6)
    bulb = K.sphere("_lamp_bulb", 0.28, (0, 0, 3.75), glow, seg=8)
    for o in (post, bulb):
        o.data.transform(Matrix.Translation(o.location))
        o.location = (0, 0, 0)
    obs = []
    for i, (x, y, z) in enumerate(lamps):
        for src in (post, bulb):
            ob = bpy.data.objects.new(f"街灯_{i}_{src.name[1:]}", src.data)
            ob.location = (x, y, z)
            coll_.objects.link(ob)
            obs.append(ob)
    for o in (post, bulb):
        bpy.data.objects.remove(o)
    return obs


def prism(name, tri, x0, x1, z, y, mat, coll_):
    """A triangular prism along x from x0 to x1: tri = [(y, z) …] offsets from (y, z)"""
    me = bpy.data.meshes.new(name)
    v = [(x0, y + a, z + b) for a, b in tri] + [(x1, y + a, z + b) for a, b in tri]
    me.from_pydata(v, [], [(0, 2, 1), (3, 4, 5), (0, 1, 4, 3), (1, 2, 5, 4), (2, 0, 3, 5)])
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    coll_.objects.link(ob)
    return ob


def landmarks(coll_, rng):
    stone = plain_mat("砂岩", "large_sandstone_blocks_01", 3.0, (0.78, 0.68, 0.52), amount=0.25)
    white = plain_mat("白墙", "white_stucco", 3.0, (0.85, 0.82, 0.74), amount=0.4)
    dark = plain_mat("铜顶", None, 1, (0.08, 0.16, 0.14), rough=0.45)
    tiles = K.surface("dome_tiles", "clay_roof_tiles_02", 1.6, tint=(0.40, 0.14, 0.07), tint_amount=0.4)
    _haze_existing(tiles)
    # the bell tower: 7 m square, 44 m to the top of its spire
    cx, cy = CAMPANILE
    h0, _ = height_at(cx, cy)
    z0 = SEA_Z + h0 - 1
    parts = [K.box("钟楼_身", (7, 7, 34), (cx, cy, z0 + 17), stone, coll=coll_)]
    parts.append(K.box("钟楼_檐", (8, 8, 0.8), (cx, cy, z0 + 34.4), stone, coll=coll_))
    # the belfry: four corner piers and arches open to the sky
    for sx in (-1, 1):
        for sy in (-1, 1):
            parts.append(K.box("钟楼_柱", (1.6, 1.6, 6.0), (cx + sx * 2.7, cy + sy * 2.7, z0 + 37.8), stone, coll=coll_))
    parts.append(K.box("钟楼_顶座", (7.6, 7.6, 1.0), (cx, cy, z0 + 41.3), stone, coll=coll_))
    spire = K.cyl("钟楼_尖", 4.6, 7.0, (cx, cy, z0 + 45.3), tiles, verts=4, r2=0.15, coll=coll_)
    spire.rotation_euler = (0, 0, math.radians(45))
    parts.append(spire)
    parts.append(K.box("钟楼_钟", (2.2, 2.2, 2.4), (cx, cy, z0 + 37.4), dark, coll=coll_))
    # the church: a nave facing the sea, a drum and dome over the crossing, a lantern on top
    x, y = CHURCH
    h1, _ = height_at(x, y)
    zc = SEA_Z + h1 - 1
    parts.append(K.box("教堂_中殿", (40, 15, 19), (x - 8, y, zc + 9.5), white, coll=coll_))
    parts.append(K.box("教堂_立面", (1.5, 18, 24), (x + 12.5, y, zc + 12), stone, coll=coll_))
    parts.append(prism("教堂_山墙", [(-9, 0), (9, 0), (0, 5)], x + 11.75, x + 13.25, zc + 24, y, stone, coll_))
    shade = plain_mat("教堂_门洞", None, 1, (0.04, 0.035, 0.03), rough=0.9)
    parts.append(K.box("教堂_门", (0.3, 3.6, 6.5), (x + 13.3, y, zc + 3.25), shade, coll=coll_))
    rose = K.cyl("教堂_玫瑰窗", 2.2, 0.3, (x + 13.3, y, zc + 15.5), shade, verts=24, rot=(0, math.radians(90), 0), coll=coll_)
    parts.append(rose)
    for k in (-1, 1):
        parts.append(K.box("教堂_壁柱", (0.6, 1.2, 23), (x + 13.4, y + k * 8.2, zc + 11.5), white, coll=coll_))
        parts.append(K.box("教堂_侧窗", (0.3, 1.4, 3.2), (x + 13.3, y + k * 4.8, zc + 9.0), shade, coll=coll_))
    parts.append(prism("教堂_屋脊", [(-8, 0), (8, 0), (0, 4.2)], x - 28, x + 11.75, zc + 19, y, tiles, coll_))
    parts.append(K.box("教堂_耳堂", (15, 32, 17), (x - 14, y, zc + 8.5), white, coll=coll_))
    parts.append(K.cyl("教堂_鼓座", 8.5, 8, (x - 14, y, zc + 21), white, verts=24, coll=coll_))
    dome = K.sphere("教堂_穹顶", 8.6, (x - 14, y, zc + 25), tiles, seg=32, coll=coll_)
    dome.scale = (1, 1, 1.15)
    parts.append(dome)
    parts.append(K.cyl("教堂_灯亭", 1.6, 4.5, (x - 14, y, zc + 36.5), white, verts=8, coll=coll_))
    parts.append(K.cyl("教堂_灯亭顶", 1.9, 1.6, (x - 14, y, zc + 39.4), dark, verts=8, r2=0.1, coll=coll_))
    for o in parts:
        o["far"] = 1
    # the floodlights on the bell tower at night (group 1)
    flood = []
    for sx, sy in ((1, -1), (1, 1)):
        at = Vector((cx + 22 * sx, cy + 18 * sy, z0 + 2))
        aim = Vector((cx, cy, z0 + 26)) - at
        l = K.light(f"钟楼_泛光_{sy}", "SPOT", coll_, at, 1.2e4, (1.0, 0.72, 0.42), size=0.3, aim=aim, spot=(math.radians(32), 0.4))
        l["lights_group"] = 1
        flood.append(l)
    return flood


def lighthouse(coll_):
    white = plain_mat("灯塔_白", "white_stucco", 2.0, (0.86, 0.85, 0.82), amount=0.5)
    band = plain_mat("灯塔_红", None, 1, (0.45, 0.05, 0.04), rough=0.5)
    dark = plain_mat("灯塔_黑", None, 1, (0.03, 0.03, 0.035), rough=0.35)
    glass = plain_mat("灯塔_玻璃", None, 1, (0.2, 0.22, 0.2), rough=0.05)
    lamp = glow_mat("灯塔_灯", (1.0, 0.86, 0.62), 900.0, 1.0)
    x, y = LIGHTHOUSE
    h, d = height_at(x, y)
    z0 = SEA_Z + h - 0.5
    T = 29.0
    parts = [K.cyl("灯塔_身", 3.6, T, (x, y, z0 + T / 2), white, verts=24, r2=2.6, coll=coll_)]
    parts.append(K.cyl("灯塔_红带", 3.2, 3.6, (x, y, z0 + T * 0.55), band, verts=24, r2=3.05, coll=coll_))
    parts.append(K.cyl("灯塔_平台", 3.5, 0.6, (x, y, z0 + T + 0.3), dark, verts=24, coll=coll_))
    parts.append(K.cyl("灯塔_灯室", 2.0, 3.0, (x, y, z0 + T + 2.1), glass, verts=16, coll=coll_))
    parts.append(K.sphere("灯塔_灯", 1.0, (x, y, z0 + T + 2.1), lamp, seg=12, coll=coll_))
    cap = K.sphere("灯塔_顶", 2.2, (x, y, z0 + T + 3.6), dark, seg=16, coll=coll_)
    cap.scale = (1, 1, 0.7)
    parts.append(cap)
    parts.append(K.box("灯塔_小屋", (9, 7, 4.5), (x - 9, y + 4, z0 + 2.25), white, coll=coll_))
    roof = K.box("灯塔_小屋顶", (9.6, 7.6, 0.4), (x - 9, y + 4, z0 + 4.7), band, coll=coll_)
    parts.append(roof)
    for o in parts:
        o["far"] = 1
    return Vector((x, y, z0 + T + 2.1))


def harbour(coll_, rng):
    rock = plain_mat("防波堤", "coast_land_rocks_01", 3.0, (0.55, 0.52, 0.48), amount=0.3)
    quay = plain_mat("码头", "large_sandstone_blocks_01", 2.5, (0.7, 0.64, 0.55), amount=0.3)
    parts = []
    # the breakwater: out from the shore, then along it, a beacon at its end
    a, b, c = Vector((-336, -196, 0)), Vector((-262, -196, 0)), Vector((-252, -56, 0))
    for p, q in ((a, b), (b, c)):
        mid = (p + q) / 2
        L = (q - p).length
        yaw = math.atan2(q.y - p.y, q.x - p.x)
        base = K.box("防波堤_石", (L + 6, 14, 6), (mid.x, mid.y, SEA_Z - 1.5), rock, rot=(0, 0, yaw), coll=coll_)
        top = K.box("防波堤_顶", (L + 2, 6.5, 2.6), (mid.x, mid.y, SEA_Z + 2.4), quay, rot=(0, 0, yaw), coll=coll_)
        parts += [base, top]
    tower = K.cyl("防波堤_灯桩", 1.1, 6, (c.x, c.y + 3, SEA_Z + 6.7), plain_mat("灯桩_白", None, 1, (0.8, 0.8, 0.78)), verts=12, coll=coll_)
    beacon = K.sphere("防波堤_灯", 0.5, (c.x, c.y + 3, SEA_Z + 10.1), glow_mat("灯桩_灯", (1.0, 0.12, 0.08), 400.0, 1.0), seg=8, coll=coll_)
    parts += [tower, beacon]
    # boats in the basin
    hulls = [plain_mat(f"船_{i}", None, 1, c, rough=0.4) for i, c in enumerate(((0.8, 0.8, 0.78), (0.1, 0.22, 0.45), (0.6, 0.12, 0.08), (0.75, 0.7, 0.55)))]
    for i in range(16):
        x = rng.uniform(-300, -272)
        y = rng.uniform(-185, -70)
        L = rng.uniform(5, 9)
        yaw = math.radians(rng.uniform(-20, 20) + (90 if rng.random() < 0.5 else 0))
        h = K.cyl(f"船_{i}", 1.0, L, (x, y, SEA_Z + 0.35), hulls[i % 4], verts=8, r2=0.35, rot=(math.radians(90), 0, yaw), coll=coll_)
        h.scale = (L / 6.0 * 0.45, 0.6, 1)
        cab = K.box(f"船舱_{i}", (1.2, L * 0.25, 1.0), (x, y, SEA_Z + 1.1), hulls[0], rot=(0, 0, yaw + math.radians(90)), coll=coll_)
        parts += [h, cab]
    for o in parts:
        o["far"] = 1
    return Vector((c.x, c.y + 3, SEA_Z + 10.1))


def foam(coll_):
    """A ribbon of surf along every shore, 0–5 m out to sea"""
    M = Mesh()
    for line, land in ((NORTH_COAST, NORTH_LAND), (SOUTH_COAST, SOUTH_LAND)):
        pts = []
        for (ax, ay), (bx, by) in zip(line, line[1:]):
            L = math.hypot(bx - ax, by - ay)
            n = max(1, int(L / (3.0 if math.hypot(ax, ay) < 400 else 12.0)))
            for i in range(n):
                t = i / n
                pts.append((ax + (bx - ax) * t, ay + (by - ay) * t))
        pts.append(line[-1])
        pts = [p for p in pts if -4000 < p[0] < 3000 and -3000 < p[1] < 3700]
        P = np.array(pts)
        # find where the shore actually meets the water: walk each point to the 0 m contour of the terrain
        for i in range(len(P) - 1):
            (ax, ay), (bx, by) = P[i], P[i + 1]
            tx, ty = bx - ax, by - ay
            L = math.hypot(tx, ty) or 1
            nx, ny = ty / L, -tx / L
            # the normal pointing to sea
            if inside(np.array([ax + nx * 3]), np.array([ay + ny * 3]), land)[0]:
                nx, ny = -nx, -ny
            w = 5.0
            z = SEA_Z + 0.04
            M.face([(ax - nx * 1.5, ay - ny * 1.5, z), (bx - nx * 1.5, by - ny * 1.5, z), (bx + nx * w, by + ny * w, z), (ax + nx * w, ay + ny * w, z)],
                   [(0, 0), (1, 0), (1, 1), (0, 1)], 0, 0)
    ob = M.make("浪花", [foam_mat()], coll_)
    ob["far"] = 1
    return ob


def trees(coll_, rng, placed, gaps=()):
    """Umbrella pines and olives (Poly Haven island trees) on the headland and among the upper houses, and dark
    cypresses by the church and up the hill"""
    roots = []
    for pid in ("island_tree_01", "island_tree_02"):
        r = K.model(pid, f"_{pid}", (0, 0, -500), 0, coll_=coll_, only=["LOD0"])
        if r:
            roots.append(r)
    cyp_m = plain_mat("柏树", None, 1, (0.03, 0.06, 0.025), rough=0.9)
    cyp = K.sphere("_柏树", 1.0, (0, 0, 0), cyp_m, seg=10, coll=coll_)
    obs = []
    def put(root, x, y, s, yaw):
        h, d = height_at(x, y)
        if d < 4:
            return
        for o in K.meshes_of(root):
            inst = bpy.data.objects.new(o.name + "_i", o.data)
            inst.matrix_world = Matrix.Translation((x, y, SEA_Z + h - 0.3)) @ Matrix.Rotation(yaw, 4, "Z") @ Matrix.Scale(s, 4) @ Matrix.Translation(-root.location) @ o.matrix_world
            coll_.objects.link(inst)
            inst["far"] = 1
            obs.append(inst)
    if roots:
        bpy.context.view_layer.update()
        # the headland
        for i in range(70):
            x = rng.uniform(-790, -470)
            y = rng.uniform(-540, -330)
            put(roots[i % len(roots)], x, y, rng.uniform(1.4, 2.4), rng.uniform(0, 6.28))
        # the upper town and the hill above it
        for i in range(150):
            x = rng.uniform(-760, -560)
            y = rng.uniform(-262, 330)
            if any((x - px) ** 2 + (y - py) ** 2 < 64 for px, py in placed):
                continue
            put(roots[i % len(roots)], x, y, rng.uniform(1.3, 2.2), rng.uniform(0, 6.28))
        # gardens in the gaps between the houses
        for x, y, w, dd in gaps:
            for k in range(1 + int(w * dd / 60)):
                put(roots[k % len(roots)], x + rng.uniform(-dd / 3, dd / 3), y + rng.uniform(-w / 3, w / 3), rng.uniform(0.9, 1.5), rng.uniform(0, 6.28))
        # our own shore, below and beside the house
        for x, y in ((-26, 40), (-28, 90), (-34, 150), (12, 14), (24, 20), (-30, 240)):
            put(roots[0], x, y, rng.uniform(1.1, 1.5), rng.uniform(0, 6.28))
        for r in roots:
            for o in K.meshes_of(r):
                o.hide_render = True
                o.hide_viewport = True
    for i in range(60):
        if i < 14:
            x = CHURCH[0] - rng.uniform(30, 70)
            y = CHURCH[1] + rng.uniform(-40, 40)
        else:
            x = rng.uniform(-800, -600)
            y = rng.uniform(-250, 300)
        h, d = height_at(x, y)
        if d < 8 or any((x - px) ** 2 + (y - py) ** 2 < 40 for px, py in placed):
            continue
        s = rng.uniform(0.9, 1.3)
        o = bpy.data.objects.new("柏树", cyp.data)
        o.location = (x, y, SEA_Z + h + 6 * s)
        o.scale = (1.3 * s, 1.3 * s, 7.5 * s)
        coll_.objects.link(o)
        o["far"] = 1
        obs.append(o)
    bpy.data.objects.remove(cyp)
    return obs


def terrain(coll_):
    xs = axis(-7000, 900)
    ys = axis(-2600, 3600)
    X, Y = np.meshgrid(xs, ys, indexing="ij")
    h, d, town = ground(X.ravel(), Y.ravel())
    nx, ny = len(xs), len(ys)
    Z = SEA_Z + h
    verts = np.stack([X.ravel(), Y.ravel(), Z], 1)
    idx = np.arange(nx * ny).reshape(nx, ny)
    quads = np.stack([idx[:-1, :-1], idx[1:, :-1], idx[1:, 1:], idx[:-1, 1:]], -1).reshape(-1, 4)
    # drop the sea floor far from any shore (under opaque water)
    keep = (h[quads] > -6).any(axis=1)
    quads = quads[keep]
    used = np.unique(quads)
    remap = np.full(nx * ny, -1)
    remap[used] = np.arange(len(used))
    me = bpy.data.meshes.new("地形")
    me.from_pydata(verts[used].tolist(), [], remap[quads].tolist())
    me.attributes.new("coast", "FLOAT", "POINT").data.foreach_set("value", np.clip(d[used], -60, 400).astype(np.float32))
    me.attributes.new("town", "FLOAT", "POINT").data.foreach_set("value", town[used].astype(np.float32))
    me.shade_smooth()
    me.materials.append(terrain_mat())
    ob = bpy.data.objects.new("地形", me)
    coll_.objects.link(ob)
    ob["far"] = 1
    print(f"[观景台] 地形 {len(used)} 点 {len(quads)} 面")
    return ob


def sea(coll_):
    me = bpy.data.meshes.new("海")
    R = 120000.0
    me.from_pydata([(-R, -R, SEA_Z), (R, -R, SEA_Z), (R, R, SEA_Z), (-R, R, SEA_Z)], [], [(0, 1, 2, 3)])
    me.materials.append(sea_mat())
    ob = bpy.data.objects.new("海", me)
    coll_.objects.link(ob)
    ob["sea"] = 1
    ob["far"] = 1
    return ob


def build(kit, seed=7):
    """Everything beyond the terrace; returns where the sights are (for her and for the chat)"""
    global K
    K = kit
    rng = random.Random(seed)
    c = K.coll("远景")
    terrain(c)
    sea(c)
    foam(c)
    placed, lamps, gaps = build_town(c, rng)
    night = K.coll("夜灯", c)
    street_lamps(lamps, night)
    flood = landmarks(c, rng)
    for l in flood:
        K.move_to(l, night)
    lamp = lighthouse(c)
    beacon = harbour(c, rng)
    trees(c, rng, placed, gaps)
    hc, _ = height_at(*CAMPANILE)
    hh, _ = height_at(*CHURCH)
    return {
        "灯塔": lamp,
        "钟楼": Vector((CAMPANILE[0], CAMPANILE[1], SEA_Z + hc + 38)),
        "教堂": Vector((CHURCH[0] - 14, CHURCH[1], SEA_Z + hh + 28)),
        "港口": Vector((-290, -130, SEA_Z + 1)),
        "灯桩": beacon,
        "小城": Vector((-460, -20, SEA_Z + 40)),
        "海": Vector((0, -4000, SEA_Z)),
    }
