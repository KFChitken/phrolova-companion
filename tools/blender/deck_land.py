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
    # paved streets in the lower town; higher up the houses stand apart in gardens
    town_paving = town * smooth(-2, 4, d) * (1 - smooth(70, 190, d)) * north
    return h, d, town_paving


TERRACE = 3.0        # metres up from one terrace wall to the next


def cover(x, y, h, d):
    """What grows on the far shore there, each 0..1: (dry-stone terraces: olive groves, vines; woods). Neither in
    the town's built-up part, nor on our own shore; no terraces on the headland's cliffs; no woods on the high
    tops. The slopes just above and beside the town are mostly terraced, the crest above them wooded."""
    x = np.asarray(x, float)
    y = np.asarray(y, float)
    north = inside(x, y, NORTH_LAND)
    town = smooth(TOWN_Y[0] - 40, TOWN_Y[0] + 20, y) * (1 - smooth(TOWN_Y[1] - 20, TOWN_Y[1] + 60, y))
    built = town * (1 - smooth(110, 300, d))
    about = smooth(TOWN_Y[0] - 150, TOWN_Y[0] - 20, y) * (1 - smooth(TOWN_Y[1] + 80, TOWN_Y[1] + 420, y))     # the town and its flanks
    above = about * smooth(140, 250, d) * (1 - smooth(430, 520, d))
    t = smooth(-0.30, 0.02, fbm(x / 240 + 7.7, y / 240 - 3.1, 3, 71) + 0.50 * above - 0.17)
    t = t * smooth(40, 95, d) * (1 - smooth(440, 600, d)) * (1 - smooth(0.4, 0.8, built))
    t = t * smooth(-330, -250, y) * (1 - smooth(800, 1300, y)) * north
    w = smooth(-0.3, 0.2, fbm(x / 300 - 2.2, y / 300 + 5.1, 4, 83) + 0.9 * smooth(220, 800, d) - 0.25)
    w = w * (1 - t) * smooth(45, 120, d) * (1 - smooth(0.15, 0.45, built)) * (1 - smooth(420, 600, h)) * north
    return t, w


def groves(x, y):
    """Which terraces are olive groves (0..1); the others grow vines and vegetables, or lie fallow"""
    return smooth(-0.12, 0.12, fbm(np.asarray(x, float) / 90 + 1.3, np.asarray(y, float) / 90 - 8.2, 3, 97))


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
    # the cliffs' beds: level bands of paler and darker rock, a little wavy (they show from across the bay)
    beds = g.node("ShaderNodeTexNoise", Scale=1.0, Detail=3.0, Roughness=0.6)
    g.set(beds.inputs["Vector"], g.vmath("MULTIPLY", pos, (0.012, 0.012, 0.42)))
    sb = g.mixf(g.smooth(0.35, 0.65, beds.outputs["Fac"]), 0.66, 1.12)
    rock = g.mix(far, rock, g.mix(1.0, rock, g.xyz(sb, sb, sb), "MULTIPLY"))
    detail = g.mix(far, grass2, grass)
    lum = g.node("ShaderNodeRGBToBW")
    g.set(lum.inputs["Color"], detail)
    # Mediterranean scrub: dark olive maquis in clumps, dry summer grass between, the texture only for its grain
    nm2 = g.node("ShaderNodeTexNoise", Scale=0.018, Detail=7.0, Roughness=0.6)
    g.set(nm2.inputs["Vector"], pos)
    scrub = g.mix(g.smooth(0.44, 0.60, nm2.outputs["Fac"]), (0.028, 0.042, 0.016), g.mix(far, (0.10, 0.092, 0.048), (0.19, 0.165, 0.085)))
    green = g.mix(1.0, scrub, g.vmath("MULTIPLY", g.xyz(lum.outputs[0], lum.outputs[0], lum.outputs[0]), (3.2, 3.2, 3.2)), "MULTIPLY")
    nz = g.sep(g.node("ShaderNodeNewGeometry").outputs["Normal"])[2]
    coast = g.attr("coast")[2]
    nn = g.node("ShaderNodeTexNoise", Scale=0.03, Detail=4.0)
    g.set(nn.inputs["Vector"], pos)
    steep = g.smooth(0.84, 0.64, g.math("ADD", nz, g.math("MULTIPLY", g.math("SUBTRACT", nn.outputs["Fac"], 0.5), 0.25)))
    rocky = g.math("MAXIMUM", steep, g.smooth(7, 2, coast), clamp=True)
    # woods on the hills: crowns side by side (cells), each its own green, dark between them. The same greens as
    # the trees deck_green.py plants on the nearer slopes, so the two run into each other
    xy = g.vmath("MULTIPLY", pos, (1.0, 1.0, 0.0))
    vor = g.node("ShaderNodeTexVoronoi", Scale=1 / 7.5)
    vor.feature = "F1"
    g.set(vor.inputs["Vector"], xy)
    cell = g.sep(vor.outputs["Color"])
    crown = g.smooth(0.62, 0.22, vor.outputs["Distance"])
    leaves = g.mix(cell[0], (0.022, 0.042, 0.015), (0.050, 0.082, 0.026))
    leaves = g.mix(g.math("MULTIPLY", g.math("GREATER_THAN", cell[1], 0.6), 0.8), leaves, (0.060, 0.098, 0.028))      # pines among the oaks
    forest = g.mix(crown, (0.010, 0.016, 0.008), leaves)
    wooded = g.smooth(0.42, 0.58, g.math("ADD", g.attr("wood")[2], g.math("MULTIPLY", g.math("SUBTRACT", nm2.outputs["Fac"], 0.5), 0.5)))
    veg = g.mix(wooded, green, forest)
    # terraces: dry-stone walls one above the other along the hill's contours, a strip of vines, vegetables or dry
    # grass on top of each (from below, as we see them, a terraced hill is mostly its walls). The hill is cut into
    # plots (cells): each has its walls at its own heights and its own crop; brambles and ivy hide a wall here
    # and there
    hgt = g.math("SUBTRACT", g.sep(pos)[2], SEA_Z)
    plot = g.node("ShaderNodeTexVoronoi", Scale=1 / 42.0)
    plot.feature = "F1"
    g.set(plot.inputs["Vector"], xy)
    pc = g.sep(plot.outputs["Color"])
    nw = g.node("ShaderNodeTexNoise", Scale=0.03, Detail=2.0)
    g.set(nw.inputs["Vector"], xy)
    lift = g.math("ADD", g.math("MULTIPLY", nw.outputs["Fac"], 1.5), g.math("MULTIPLY", pc[0], TERRACE))
    band = g.math("FRACT", g.math("DIVIDE", g.math("ADD", hgt, lift), TERRACE))
    ns = g.node("ShaderNodeTexNoise", Scale=0.9, Detail=4.0, Roughness=0.7)
    g.set(ns.inputs["Vector"], pos)
    stones = g.mix(ns.outputs["Fac"], (0.11, 0.098, 0.082), (0.31, 0.275, 0.225))
    ivy = g.node("ShaderNodeTexNoise", Scale=0.11, Detail=3.0)
    g.set(ivy.inputs["Vector"], pos)
    stones = g.mix(g.smooth(0.52, 0.66, ivy.outputs["Fac"]), stones, (0.040, 0.066, 0.028))
    stones = g.mix(g.smooth(0.40, 0.50, band), stones, (0.045, 0.058, 0.030))           # the grass hanging over its top
    crop = g.mix(g.math("GREATER_THAN", pc[1], 0.45), (0.058, 0.105, 0.034), (0.19, 0.165, 0.085))      # vines, or fallow
    crop = g.mix(g.math("GREATER_THAN", pc[1], 0.8), crop, (0.075, 0.115, 0.045))                     # or kitchen gardens
    crop = g.mix(g.math("MULTIPLY", g.smooth(0.3, 0.7, nm2.outputs["Fac"]), 0.5), crop, (0.12, 0.11, 0.06))
    terrace = g.mix(g.math("LESS_THAN", band, 0.50), crop, stones)
    terraced = g.smooth(0.42, 0.58, g.math("ADD", g.attr("terr")[2], g.math("MULTIPLY", g.math("SUBTRACT", nn.outputs["Fac"], 0.5), 0.3)))
    veg = g.mix(terraced, veg, terrace)
    col = g.mix(rocky, veg, rock)
    town = g.attr("town")[2]
    col = g.mix(g.math("MULTIPLY", town, 0.85), col, g.mix(0.4, pave, (0.45, 0.40, 0.33)))
    # dark and wet where the sea reaches
    wet = g.smooth(1.6, 0.1, g.math("ADD", coast, 0.0))
    col = g.mix(g.math("MULTIPLY", wet, 0.7), col, (0.02, 0.02, 0.02), "MULTIPLY")
    b = g.node("ShaderNodeBsdfPrincipled", Roughness=0.9)
    g.set(b.inputs["Base Color"], col)
    g.set(b.inputs["Roughness"], g.mixf(wet, 0.92, 0.25))
    bump = g.node("ShaderNodeBump", Distance=3.0)
    g.set(bump.inputs["Strength"], g.math("MULTIPLY", g.math("MULTIPLY", wooded, g.math("SUBTRACT", 1.0, rocky)), g.smooth(6000, 2500, L)))
    g.set(bump.inputs["Height"], crown)
    nrm = K.tex_file("coast_land_rocks_01", "nor_gl")
    if nrm:
        nm = g.node("ShaderNodeNormalMap", Strength=1.0)
        g.set(nm.inputs["Strength"], g.math("MULTIPLY", g.math("SUBTRACT", 1.0, far), rocky))
        g.set(nm.inputs["Color"], g.tex("coast_land_rocks_01", "nor_gl", g.scaled(pos, 4.0), colour=False))
        g.set(bump.inputs["Normal"], nm.outputs["Normal"])
    g.set(b.inputs["Normal"], bump.outputs["Normal"])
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
    """Collects quads/triangles with per-face UVs and per-face numbers (one mesh attribute each, for the
    materials), then makes one object"""
    def __init__(self, attrs=("hr",)):
        self.attrs = tuple(attrs)
        self.verts, self.faces, self.uvs, self.mats = [], [], [], []
        self.vals = {a: [] for a in self.attrs}

    def face(self, pts, uvs=None, val=0.0, mat=0, **attrs):
        """`val` is the first attribute's value; name the others (or all of them) as keywords"""
        base = len(self.verts)
        self.verts += [tuple(p) for p in pts]
        self.faces.append(tuple(range(base, base + len(pts))))
        self.uvs.append(uvs or [(0, 0)] * len(pts))
        for i, a in enumerate(self.attrs):
            self.vals[a].append(float(attrs.get(a, val if i == 0 else 0.0)))
        self.mats.append(mat)

    def box(self, c, size, mat=0, **attrs):
        """A box: its centre, its sizes along x, y, z"""
        (cx, cy, cz), (sx, sy, sz) = c, size
        x0, x1, y0, y1, z0, z1 = cx - sx / 2, cx + sx / 2, cy - sy / 2, cy + sy / 2, cz - sz / 2, cz + sz / 2
        for q in (((x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (x1, y0, z1)), ((x0, y1, z0), (x0, y0, z0), (x0, y0, z1), (x0, y1, z1)),
                  ((x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1)), ((x1, y1, z0), (x0, y1, z0), (x0, y1, z1), (x1, y1, z1)),
                  ((x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)), ((x0, y1, z0), (x1, y1, z0), (x1, y0, z0), (x0, y0, z0))):
            self.face(q, mat=mat, **attrs)

    def prism(self, outline, a0, a1, mat=0, axis="x", **attrs):
        """A flat shape pushed along an axis from a0 to a1: drawn in (y, z) for axis "x", in (x, z) for axis "y" """
        at = (lambda a, u, z: (a, u, z)) if axis == "x" else (lambda a, u, z: (u, a, z))
        n = len(outline)
        self.face([at(a1, u, z) for u, z in outline], mat=mat, **attrs)
        self.face([at(a0, u, z) for u, z in reversed(outline)], mat=mat, **attrs)
        for i in range(n):
            (ua, za), (ub, zb) = outline[i], outline[(i + 1) % n]
            self.face([at(a1, ua, za), at(a0, ua, za), at(a0, ub, zb), at(a1, ub, zb)], mat=mat, **attrs)

    def make(self, name, mats, coll, smooth=False):
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.verts, [], self.faces)
        uvl = me.uv_layers.new(name="UVMap")
        flat = [c for f in self.uvs for uv in f for c in uv]
        uvl.data.foreach_set("uv", flat)
        for a in self.attrs:
            me.attributes.new(a, "FLOAT", "FACE").data.foreach_set("value", self.vals[a])
        for mt in mats:
            me.materials.append(mt)
        me.polygons.foreach_set("material_index", self.mats)
        if smooth:
            me.polygons.foreach_set("use_smooth", np.ones(len(me.polygons), bool))
        me.validate()
        ob = bpy.data.objects.new(name, me)
        coll.objects.link(ob)
        return ob


class Occ:
    """What stands where on the far shore, on a grid of 1 m: houses, streets and the bigger trees mark it, whatever
    comes later asks it for a free place"""
    def __init__(self, x0, x1, y0, y1, cell=1.0):
        self.x0, self.y0, self.c = x0, y0, cell
        self.nx, self.ny = int((x1 - x0) / cell) + 1, int((y1 - y0) / cell) + 1
        self.g = np.zeros((self.nx, self.ny), bool)

    def _span(self, x, y, r):
        i0, i1 = int(math.floor((x - r - self.x0) / self.c)), int(math.ceil((x + r - self.x0) / self.c)) + 1
        j0, j1 = int(math.floor((y - r - self.y0) / self.c)), int(math.ceil((y + r - self.y0) / self.c)) + 1
        return max(0, i0), min(self.nx, i1), max(0, j0), min(self.ny, j1)

    def rect(self, cx, cy, yaw, w, d, pad=0.0):
        """Marks a rectangle: d deep along its local x (turned by yaw), w wide along its local y"""
        i0, i1, j0, j1 = self._span(cx, cy, math.hypot(w, d) / 2 + pad)
        if i0 >= i1 or j0 >= j1:
            return
        X, Y = np.meshgrid(self.x0 + np.arange(i0, i1) * self.c - cx, self.y0 + np.arange(j0, j1) * self.c - cy, indexing="ij")
        c, s = math.cos(yaw), math.sin(yaw)
        self.g[i0:i1, j0:j1] |= (np.abs(c * X + s * Y) <= d / 2 + pad) & (np.abs(-s * X + c * Y) <= w / 2 + pad)

    def disc(self, x, y, r):
        i0, i1, j0, j1 = self._span(x, y, r)
        if i0 >= i1 or j0 >= j1:
            return
        X, Y = np.meshgrid(self.x0 + np.arange(i0, i1) * self.c - x, self.y0 + np.arange(j0, j1) * self.c - y, indexing="ij")
        self.g[i0:i1, j0:j1] |= X * X + Y * Y <= r * r

    def free(self, x, y, r=0.0):
        """Nothing marked within r (a square about the point); beyond the grid everything is free"""
        i0, i1, j0, j1 = self._span(x, y, r)
        return i0 >= i1 or j0 >= j1 or not self.g[i0:i1, j0:j1].any()


def shore_x(y):
    return float(np.interp(y, [p[0] for p in SHORE], [p[1] for p in SHORE]))


def height_at(x, y):
    h, d, t = ground(np.array([x]), np.array([y]))
    return float(h[0]), float(d[0])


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


def dome_mat():
    """The church's dome: clay tiles between eight ribs of pale stone (by the angle round the dome's own axis)"""
    m, g = new_mat("穹顶")
    pos = g.node("ShaderNodeTexCoord").outputs["Object"]
    p = g.sep(pos)
    turn = g.math("FRACT", g.math("ADD", g.math("MULTIPLY", g.math("ARCTAN2", p[1], p[0]), 8 / (2 * math.pi)), 0.5))
    rib = g.math("LESS_THAN", g.math("ABSOLUTE", g.math("SUBTRACT", turn, 0.5)), 0.055)
    tile = g.tex("clay_roof_tiles_02", "diff", g.scaled(pos, 1.6)) or (0.45, 0.2, 0.12)
    n = g.node("ShaderNodeTexNoise", Scale=0.5, Detail=3.0)
    g.set(n.inputs["Vector"], pos)
    tile = g.mix(g.math("MULTIPLY", n.outputs["Fac"], 0.5), g.mix(0.5, tile, (0.42, 0.15, 0.08)), (0.20, 0.10, 0.07))
    b = g.node("ShaderNodeBsdfPrincipled", Roughness=0.8)
    g.set(b.inputs["Base Color"], g.mix(rib, tile, (0.72, 0.68, 0.58)))
    g.out(haze(g, b.outputs[0]))
    return m


def landmarks(coll_, rng):
    """The bell tower and the church. Returns the floodlights that pick them out at night (group 1)"""
    stone = plain_mat("砂岩", "large_sandstone_blocks_01", 3.0, (0.78, 0.68, 0.52), amount=0.25)
    trim = plain_mat("白石", "white_stucco", 3.0, (0.80, 0.76, 0.66), amount=0.5)
    front = plain_mat("教堂_立面", "plastered_wall", 3.0, (0.66, 0.42, 0.15), amount=0.78)
    wall = plain_mat("教堂_墙", "plastered_wall", 3.0, (0.72, 0.60, 0.44), amount=0.5)
    shade = plain_mat("教堂_门洞", None, 1, (0.035, 0.03, 0.028), rough=0.9)
    copper = plain_mat("铜顶", None, 1, (0.08, 0.16, 0.14), rough=0.45)
    gilt = plain_mat("镀金", None, 1, (0.55, 0.38, 0.10), rough=0.35)
    face = plain_mat("钟面", None, 1, (0.78, 0.76, 0.70), rough=0.5)
    tiles = K.surface("dome_tiles", "clay_roof_tiles_02", 1.6, tint=(0.40, 0.14, 0.07), tint_amount=0.4)
    _haze_existing(tiles)
    parts = []
    quarter = math.radians(90)

    # ---- the bell tower: 7 m square, 34 m to its belfry, a spire of tiles
    cx, cy = CAMPANILE
    h0, _ = height_at(cx, cy)
    z0 = SEA_Z + h0 - 1
    ST, TR, TILE, DARK = range(4)
    M = Mesh()
    M.box((cx, cy, z0 + 17), (7, 7, 34), ST)
    for zz in (9.5, 18.5, 27.5):
        M.box((cx, cy, z0 + zz), (7.5, 7.5, 0.45), TR)
    M.box((cx, cy, z0 + 34.4), (8.2, 8.2, 0.9), TR)
    for zz in (13.5, 22.5):
        for dx, dy, sx, sy in ((3.52, 0, 0.1, 0.9), (-3.52, 0, 0.1, 0.9), (0, 3.52, 0.9, 0.1), (0, -3.52, 0.9, 0.1)):
            M.box((cx + dx, cy + dy, z0 + zz), (sx, sy, 2.6), DARK)
    for sx in (-1, 1):
        for sy in (-1, 1):
            M.box((cx + sx * 2.75, cy + sy * 2.75, z0 + 37.85), (1.5, 1.5, 6.0), ST)
            M.box((cx + sx * 3.3, cy + sy * 3.3, z0 + 42.8), (0.8, 0.8, 1.9), TR)
    for dx, dy in ((3.0, 0), (-3.0, 0), (0, 3.0), (0, -3.0)):
        M.box((cx + dx, cy + dy, z0 + 37.6), (0.5, 0.5, 5.5), TR)
    M.box((cx, cy, z0 + 41.2), (7.6, 7.6, 0.9), ST)
    M.box((cx, cy, z0 + 41.8), (8.2, 8.2, 0.4), TR)
    M.box((cx, cy, z0 + 37.3), (2.0, 2.0, 2.4), DARK)
    parts.append(M.make("钟楼", [stone, trim, tiles, shade], coll_))
    spire = K.cyl("钟楼_尖", 4.3, 7.6, (cx, cy, z0 + 45.8), tiles, verts=8, r2=0.12, coll=coll_)
    spire.rotation_euler = (0, 0, math.radians(22.5))
    parts.append(spire)
    parts.append(K.sphere("钟楼_球", 0.45, (cx, cy, z0 + 49.9), gilt, seg=12, coll=coll_))
    parts.append(K.box("钟楼_十字", (0.16, 0.16, 2.0), (cx, cy, z0 + 51.2), gilt, coll=coll_))
    parts.append(K.box("钟楼_十字横", (0.16, 1.1, 0.16), (cx, cy, z0 + 51.5), gilt, coll=coll_))
    # its clock, to the sea and to the harbour
    for dx, dy, rot in ((3.52, 0, (0, quarter, 0)), (0, -3.52, (quarter, 0, 0))):
        parts.append(K.cyl("钟楼_钟框", 1.85, 0.16, (cx + dx, cy + dy, z0 + 30.9), shade, verts=24, rot=rot, coll=coll_))
        parts.append(K.cyl("钟楼_钟面", 1.6, 0.24, (cx + dx * 1.005, cy + dy * 1.005, z0 + 30.9), face, verts=24, rot=rot, coll=coll_))

    # ---- the church: a baroque front to the sea (two storeys of pilasters under a pediment), a nave between
    # lower aisles, a dome on its drum over the crossing
    x, y = CHURCH
    h1, _ = height_at(x, y)
    z = SEA_Z + h1 - 1
    xf = x + 13.25                                     # the plane of its front
    PL, TR, WALL, TILE, DARK = range(5)
    M = Mesh()
    M.box((x - 8, y, z + 9.5), (40, 15, 19), WALL)
    M.prism([(y - 8, z + 19), (y + 8, z + 19), (y, z + 23.2)], x - 28, xf - 1.5, TILE)
    M.box((x - 14, y, z + 8.5), (15, 32, 17), WALL)
    M.prism([(x - 22, z + 17), (x - 6, z + 17), (x - 14, z + 20.6)], y - 16.3, y + 16.3, TILE, axis="y")
    for k in (-1, 1):
        M.box((x - 5, y + k * 9.9, z + 5.25), (34, 4.8, 10.5), WALL)
        M.prism([(y + k * 12.6, z + 10.3), (y + k * 7.5, z + 13.2), (y + k * 7.5, z + 10.3)], x - 22.2, xf - 1.5, TILE)
        M.box((x - 14, y + k * 16.02, z + 10.0), (2.4, 0.12, 4.5), DARK)
        for i in range(6):
            xi = x - 19 + i * 5.4
            M.box((xi, y + k * 7.52, z + 16.0), (1.3, 0.12, 2.4), DARK)
            M.box((xi, y + k * 12.32, z + 6.0), (1.3, 0.12, 2.8), DARK)
    # the front: plaster …
    M.box((xf - 0.75, y, z + 6.25), (1.5, 25.2, 12.5), PL)
    M.box((xf - 0.75, y, z + 17.0), (1.5, 15.6, 9.0), PL)
    M.prism([(y - 8.3, z + 21.5), (y + 8.3, z + 21.5), (y, z + 25.6)], xf - 1.5, xf, PL)
    for k in (-1, 1):
        M.prism([(y + k * 7.8, z + 12.5), (y + k * 12.6, z + 12.5), (y + k * 7.8, z + 17.6)], xf - 1.5, xf, PL)
        M.prism([(y + k * 8.9, z + 21.5), (y, z + 26.0), (y, z + 25.3), (y + k * 7.6, z + 21.5)], xf - 0.1, xf + 0.5, TR)
    # … and pale stone: plinth, two cornices, six pilasters below and four above
    M.box((xf + 0.15, y, z + 0.6), (0.3, 25.6, 1.2), TR)
    M.box((xf + 0.25, y, z + 12.5), (0.5, 26.0, 0.7), TR)
    M.box((xf + 0.25, y, z + 21.5), (0.5, 16.6, 0.7), TR)
    for yy in (-11.7, -8.4, -3.3, 3.3, 8.4, 11.7):
        M.box((xf + 0.17, y + yy, z + 6.7), (0.34, 0.95, 11.0), TR)
    for yy in (-7.0, -3.3, 3.3, 7.0):
        M.box((xf + 0.17, y + yy, z + 17.0), (0.34, 0.9, 8.3), TR)
    # doors and windows
    M.box((xf + 0.06, y, z + 3.4), (0.12, 3.4, 5.8), DARK)
    M.box((xf + 0.2, y, z + 6.6), (0.4, 4.8, 0.5), TR)
    M.prism([(y - 2.6, z + 6.85), (y + 2.6, z + 6.85), (y, z + 8.1)], xf, xf + 0.4, TR)
    for k in (-1, 1):
        M.box((xf + 0.06, y + k * 5.85, z + 2.6), (0.12, 2.0, 3.8), DARK)
        M.box((xf + 0.2, y + k * 5.85, z + 4.75), (0.4, 2.8, 0.4), TR)
        M.box((xf + 0.06, y + k * 5.85, z + 8.6), (0.12, 1.5, 2.6), DARK)
        M.box((xf + 0.06, y + k * 10.05, z + 7.0), (0.12, 1.3, 3.0), DARK)
    for i in range(4):
        top = z + 1.0 - i * 0.28
        M.box((xf + 0.5 + i, y, (top + z - 1.5) / 2), (1.0, 18.0, top - (z - 1.5)), TR)
    parts.append(M.make("教堂", [front, trim, wall, tiles, shade], coll_))
    for r, zz in ((1.9, 17.0), (0.75, 23.2)):
        parts.append(K.cyl("教堂_圆窗框", r + 0.45, 0.2, (xf + 0.05, y, z + zz), trim, verts=24, rot=(0, quarter, 0), coll=coll_))
        parts.append(K.cyl("教堂_圆窗", r, 0.3, (xf + 0.1, y, z + zz), shade, verts=24, rot=(0, quarter, 0), coll=coll_))
    parts.append(K.box("教堂_十字", (0.18, 0.18, 2.4), (xf - 0.75, y, z + 27.0), gilt, coll=coll_))
    parts.append(K.box("教堂_十字横", (0.18, 1.2, 0.18), (xf - 0.75, y, z + 27.4), gilt, coll=coll_))
    # the dome
    dx = x - 14
    parts.append(K.cyl("教堂_鼓座", 8.3, 8.6, (dx, y, z + 21.2), wall, verts=32, coll=coll_))
    parts.append(K.cyl("教堂_鼓座檐", 8.8, 0.5, (dx, y, z + 25.4), trim, verts=32, coll=coll_))
    for i in range(8):
        a = math.radians(22.5 + i * 45)
        parts.append(K.box("教堂_鼓座窗", (0.2, 1.7, 3.4), (dx + 8.3 * math.cos(a), y + 8.3 * math.sin(a), z + 21.4), shade, rot=(0, 0, a), coll=coll_))
    dome = K.sphere("教堂_穹顶", 8.6, (dx, y, z + 25.4), dome_mat(), seg=32, coll=coll_)
    dome.scale = (1, 1, 1.12)
    parts.append(dome)
    parts.append(K.cyl("教堂_灯亭", 1.5, 4.2, (dx, y, z + 36.6), trim, verts=8, coll=coll_))
    for i in range(4):
        a = math.radians(i * 90)
        parts.append(K.box("教堂_灯亭窗", (0.2, 0.7, 2.6), (dx + 1.45 * math.cos(a), y + 1.45 * math.sin(a), z + 36.7), shade, rot=(0, 0, a), coll=coll_))
    parts.append(K.cyl("教堂_灯亭顶", 1.9, 1.8, (dx, y, z + 39.6), copper, verts=8, r2=0.1, coll=coll_))
    parts.append(K.sphere("教堂_球", 0.45, (dx, y, z + 40.8), gilt, seg=12, coll=coll_))
    parts.append(K.box("教堂_顶十字", (0.16, 0.16, 2.0), (dx, y, z + 42.0), gilt, coll=coll_))
    parts.append(K.box("教堂_顶十字横", (0.16, 1.1, 0.16), (dx, y, z + 42.3), gilt, coll=coll_))
    for o in parts:
        o["far"] = 1

    # ---- at night (group 1): floodlights on the bell tower, on the church's front, on its dome
    flood = []
    def spot(name, at, aim, energy, cone):
        l = K.light(name, "SPOT", coll_, at, energy, (1.0, 0.72, 0.42), size=0.3, aim=Vector(aim) - Vector(at), spot=(math.radians(cone), 0.4))
        l["lights_group"] = 1
        flood.append(l)
    for sx, sy in ((1, -1), (1, 1)):
        spot(f"钟楼_泛光_{sy}", (cx + 22 * sx, cy + 18 * sy, z0 + 2), (cx, cy, z0 + 26), 1.2e4, 32)
    for k in (-1, 1):
        spot(f"教堂_泛光_{k}", (xf + 20, y + k * 9, z + 1.5), (xf, y + k * 2, z + 14), 5.5e3, 52)
        spot(f"穹顶_泛光_{k}", (dx + 13, y + k * 11, z + 19.5), (dx, y, z + 31), 5.0e3, 60)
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


# hulls (sRGB): mostly white, some blue, red, green, yellow
HULLS = [(236, 232, 222), (236, 232, 222), (236, 232, 222), (228, 222, 206), (40, 80, 130), (150, 40, 36), (44, 110, 80),
         (230, 190, 70), (70, 140, 170), (24, 34, 56)]
STRIPES = [(30, 60, 110), (150, 36, 30), (30, 90, 60), (236, 232, 222), (220, 170, 40)]


def hull_mat():
    """Boats' hulls: each its own paint (hr), a stripe of another colour under the gunwale (UV v: 0 keel … 1 gunwale)"""
    m, g = new_mat("船身")
    v = g.sep(g.node("ShaderNodeUVMap").outputs["UV"])[1]
    hr = g.attr("hr")[2]
    col = ramp(g, hr, HULLS)
    stripe = g.math("MULTIPLY", g.math("GREATER_THAN", v, 0.74), g.math("LESS_THAN", v, 0.90))
    col = g.mix(stripe, col, ramp(g, g.math("FRACT", g.math("MULTIPLY", hr, 7.3)), STRIPES))
    b = g.node("ShaderNodeBsdfPrincipled", Roughness=0.35)
    g.set(b.inputs["Base Color"], g.mix(1.0, col, (0.8, 0.8, 0.8), "MULTIPLY"))
    g.out(haze(g, b.outputs[0]))
    return m


def cabin_mat():
    """Boats' cabin windows: dark glass, and at night (with the lamps, group 1) someone aboard in one boat in three"""
    m, g = new_mat("船窗")
    aboard = g.math("LESS_THAN", g.math("FRACT", g.math("MULTIPLY", g.attr("hr")[2], 17.3)), 0.34)
    b = g.node("ShaderNodeBsdfPrincipled", Roughness=0.1)
    g.set(b.inputs["Base Color"], (0.03, 0.04, 0.05))
    g.set(b.inputs["Emission Color"], (1.0, 0.62, 0.30))
    g.set(b.inputs["Emission Strength"], g.math("MULTIPLY", g.math("MULTIPLY", aboard, lights_on(g, 1.0)), 2.2))
    g.out(haze(g, b.outputs[0]))
    return m


def boat(M, rng, x, y, yaw, length, kind):
    """A boat afloat, its bow toward yaw. kind 0: an open fishing boat (a gozzo, pointed at both ends), 1: a motor
    boat with a cabin, 2: a sailing yacht (its mast is what shows over the breakwater)"""
    HULL, WOOD, WHITE, GLASS, SPAR, CANVAS, LAMP = range(7)
    c, s = math.cos(yaw), math.sin(yaw)
    def P(u, v, z):
        return (x + c * u - s * v, y + s * u + c * v, SEA_Z + z)
    hr = rng.random()
    beam = length * (0.36 if kind == 0 else 0.33 if kind == 1 else 0.30)
    free = 0.45 + 0.05 * length
    st = [(-0.5, 0.10 if kind == 0 else 0.72), (-0.36, 0.80), (-0.12, 1.0), (0.14, 0.96), (0.36, 0.58), (0.5, 0.03)]
    ring = []
    for t, k in st:
        zg = free * (1 + 0.45 * (2 * t) ** 2) + (0.22 if t > 0.3 else 0.0)
        ring.append((t * length, k * beam / 2, zg))
    for i in range(len(ring) - 1):
        (ua, ba, za), (ub, bb, zb) = ring[i], ring[i + 1]
        for sg in (1, -1):
            M.face([P(ua, sg * ba, za), P(ua, 0, -0.35), P(ub, 0, -0.35), P(ub, sg * bb, zb)], [(i, 1), (i, 0), (i + 1, 0), (i + 1, 1)], mat=HULL, hr=hr)
        M.face([P(ua, 0.9 * ba, za - 0.16), P(ua, -0.9 * ba, za - 0.16), P(ub, -0.9 * bb, zb - 0.16), P(ub, 0.9 * bb, zb - 0.16)],
               mat=WOOD if kind == 0 else WHITE, hr=hr)
    ua, ba, za = ring[0]
    M.face([P(ua, ba, za), P(ua, -ba, za), P(ua, 0, -0.35)], [(0, 1), (0, 1), (0, 0)], mat=HULL, hr=hr)

    def block(u0, u1, half, z0, z1, mat):
        q = [P(u0, -half, 0), P(u1, -half, 0), P(u1, half, 0), P(u0, half, 0)]
        lo = [(px, py, SEA_Z + z0) for px, py, _ in q]
        hi = [(px, py, SEA_Z + z1) for px, py, _ in q]
        for i in range(4):
            M.face([lo[i], lo[(i + 1) % 4], hi[(i + 1) % 4], hi[i]], mat=mat, hr=hr)
        M.face(hi, mat=mat, hr=hr)

    if kind == 1:
        block(-0.10 * length, 0.20 * length, 0.30 * beam, free - 0.1, free + 1.15, WHITE)
        block(-0.11 * length, 0.21 * length, 0.31 * beam, free + 0.55, free + 0.95, GLASS)
    elif kind == 2:
        block(-0.20 * length, 0.16 * length, 0.26 * beam, free - 0.1, free + 0.45, WHITE)
        mast = 1.1 * length + 1.5
        block(0.08 * length - 0.12, 0.08 * length + 0.12, 0.12, free, free + mast, SPAR if hr < 0.55 else WOOD)
        if (hr * 13.7) % 1.0 < 0.5:        # a riding light at the masthead (it only shines at night, with the lamps)
            block(0.08 * length - 0.16, 0.08 * length + 0.16, 0.16, free + mast, free + mast + 0.32, LAMP)
        block(-0.34 * length, 0.08 * length, 0.14, free + 1.35, free + 1.68, CANVAS)       # the sail furled on its boom
    elif rng.random() < 0.4:
        block(0.10 * length - 0.05, 0.10 * length + 0.05, 0.05, free - 0.1, free + rng.uniform(2.4, 3.4), SPAR)
    elif rng.random() < 0.5:
        block(-0.12 * length, 0.02 * length, 0.2 * beam, free - 0.2, free + 0.25, WOOD)       # the engine's box


def harbour(coll_, rng, boulder):
    """The breakwater and its beacon, the boats in its basin, along the town's quay and at their buoys off it.
    `boulder(x, y, z, r)` piles a rock on the breakwater's seaward side. Returns (the beacon, lamps along the pier)"""
    rock = plain_mat("防波堤", "coast_land_rocks_01", 3.0, (0.55, 0.52, 0.48), amount=0.3)
    quay = plain_mat("码头", "large_sandstone_blocks_01", 2.5, (0.7, 0.64, 0.55), amount=0.3)
    parts = []
    # the breakwater: out from the shore, then along it, a beacon at its end
    a, b, c = Vector((-336, -196, 0)), Vector((-262, -196, 0)), Vector((-252, -56, 0))
    for (p, q), out in (((a, b), Vector((0, -1, 0))), ((b, c), Vector((1, 0, 0)))):
        mid = (p + q) / 2
        L = (q - p).length
        along = (q - p) / L
        yaw = math.atan2(along.y, along.x)
        base = K.box("防波堤_石", (L + 6, 14, 6), (mid.x, mid.y, SEA_Z - 1.5), rock, rot=(0, 0, yaw), coll=coll_)
        top = K.box("防波堤_顶", (L + 2, 6.5, 2.6), (mid.x, mid.y, SEA_Z + 2.4), quay, rot=(0, 0, yaw), coll=coll_)
        wall = K.box("防波堤_胸墙", (L + 2, 0.7, 1.1), (mid.x + out.x * 2.9, mid.y + out.y * 2.9, SEA_Z + 4.25), quay, rot=(0, 0, yaw), coll=coll_)
        parts += [base, top, wall]
        # rocks piled against its seaward side
        n = int(L / 1.5)
        for i in range(n * 2):
            t = (i // 2 + rng.random()) / n
            off = rng.uniform(4.2, 8.2)
            at = p + along * (t * L) + out * off
            boulder(at.x, at.y, SEA_Z + 2.6 - 0.55 * (off - 4.2) + rng.uniform(-0.3, 0.3), rng.uniform(0.9, 1.7))
    tower = K.cyl("防波堤_灯桩", 1.1, 6, (c.x, c.y + 3, SEA_Z + 6.7), plain_mat("灯桩_白", None, 1, (0.8, 0.8, 0.78)), verts=12, coll=coll_)
    band = K.cyl("防波堤_灯桩带", 1.14, 1.4, (c.x, c.y + 3, SEA_Z + 7.2), plain_mat("灯桩_红", None, 1, (0.5, 0.06, 0.05)), verts=12, coll=coll_)
    beacon = K.sphere("防波堤_灯", 0.5, (c.x, c.y + 3, SEA_Z + 10.1), glow_mat("灯桩_灯", (1.0, 0.12, 0.08), 400.0, 1.0), seg=8, coll=coll_)
    parts += [tower, band, beacon]
    lamps = [(b.x + (c.x - b.x) * t - 1.5, b.y + (c.y - b.y) * t, SEA_Z + 3.7) for t in (0.08, 0.22, 0.36, 0.50, 0.64, 0.78, 0.92)]

    M = Mesh()
    quarter = math.pi / 2
    # yachts and motor boats stern-to along the inside of the breakwater, their bows to the basin
    y = b.y + 9
    while y < c.y - 8:
        kind = 2 if rng.random() < 0.62 else 1
        length = rng.uniform(8.5, 12.5) if kind == 2 else rng.uniform(6.5, 9.5)
        xw = b.x + (c.x - b.x) * (y - b.y) / (c.y - b.y) - 3.25
        boat(M, rng, xw - 0.9 - length / 2, y, math.pi + math.radians(rng.uniform(-4, 4)), length, kind)
        y += length * 0.33 + rng.uniform(1.0, 2.2)
    # small boats along the town's quay: in the basin, then all along the waterfront (but not at the church's steps)
    y = -188.0
    while y < TOWN_Y[1] - 6:
        inside_basin = y < -62
        if abs(y - CHURCH[1]) < 9 or rng.random() < (0.25 if inside_basin else 0.42):
            y += rng.uniform(2.5, 6.0)
            continue
        k = rng.random()
        kind = 0 if k < 0.66 else 1 if k < 0.88 else 2
        length = rng.uniform(4.4, 6.6) if kind == 0 else rng.uniform(5.5, 7.5) if kind == 1 else rng.uniform(7.0, 9.0)
        yaw = -math.atan((shore_x(y + 6) - shore_x(y - 6)) / 12.0)
        boat(M, rng, shore_x(y) + 1.6 + length / 2, y, yaw + math.radians(rng.uniform(-6, 6)), length, kind)
        y += length * 0.36 + rng.uniform(0.9, 2.6)
    # boats at their buoys off the waterfront, all swung the same way by the breeze
    wind = math.radians(-115)
    for i in range(16):
        yb = rng.uniform(-40, TOWN_Y[1] - 20)
        xb = shore_x(yb) + rng.uniform(16, 52)
        k = rng.random()
        kind = 0 if k < 0.45 else 1 if k < 0.7 else 2
        length = rng.uniform(4.6, 6.6) if kind == 0 else rng.uniform(6, 9) if kind == 1 else rng.uniform(8, 12)
        boat(M, rng, xb, yb, wind + math.radians(rng.uniform(-14, 14)), length, kind)
    wood = plain_mat("船板", None, 1, (0.30, 0.19, 0.10), rough=0.7)
    white = plain_mat("船舱", None, 1, (0.80, 0.79, 0.76), rough=0.4)
    glass = cabin_mat()
    spar = plain_mat("桅杆", None, 1, (0.62, 0.62, 0.60), rough=0.4)
    canvas = plain_mat("帆罩", None, 1, (0.10, 0.20, 0.42), rough=0.8)
    riding = glow_mat("桅灯", (1.0, 0.93, 0.80), 40.0, 1.0)
    boats = M.make("船", [hull_mat(), wood, white, glass, spar, canvas, riding], coll_)
    parts.append(boats)
    print(f"[观景台] 港口和海边 {len(M.faces)} 面的船")
    for o in parts:
        o["far"] = 1
    return Vector((c.x, c.y + 3, SEA_Z + 10.1)), lamps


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


def near_trees(coll_, rng):
    """Our own shore, below and beside the house: Poly Haven's island trees (seen close, so real models)"""
    obs = []
    roots = []
    for pid in ("island_tree_01", "island_tree_02"):
        r = K.model(pid, f"_{pid}", (0, 0, -500), 0, coll_=coll_, only=["LOD0"])
        if r:
            roots.append(r)
    if not roots:
        return obs
    bpy.context.view_layer.update()
    for x, y in ((-26, 40), (-28, 90), (-34, 150), (12, 14), (24, 20), (-30, 240)):
        root, s, yaw = roots[0], rng.uniform(1.1, 1.5), rng.uniform(0, 6.28)
        h, d = height_at(x, y)
        if d < 4:
            continue
        for o in K.meshes_of(root):
            inst = bpy.data.objects.new(o.name + "_i", o.data)
            inst.matrix_world = Matrix.Translation((x, y, SEA_Z + h - 0.3)) @ Matrix.Rotation(yaw, 4, "Z") @ Matrix.Scale(s, 4) @ Matrix.Translation(-root.location) @ o.matrix_world
            coll_.objects.link(inst)
            inst["far"] = 1
            obs.append(inst)
    for r in roots:
        for o in K.meshes_of(r):
            o.hide_render = True
            o.hide_viewport = True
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
    terr, wood = cover(X.ravel()[used], Y.ravel()[used], h[used], d[used])
    me.attributes.new("terr", "FLOAT", "POINT").data.foreach_set("value", terr.astype(np.float32))
    me.attributes.new("wood", "FLOAT", "POINT").data.foreach_set("value", wood.astype(np.float32))
    me.polygons.foreach_set("use_smooth", np.ones(len(me.polygons), bool))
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
    import deck_town as T          # (here, not at the top: they import this module)
    import deck_green as GR
    rng = random.Random(seed)
    c = K.coll("远景")
    terrain(c)
    sea(c)
    foam(c)
    occ = Occ(-1000, -280, -640, 1340)
    town = T.build_town(c, rng, occ)
    flood = landmarks(c, rng)
    lamp = lighthouse(c)
    grove = GR.Grove(seed + 12)
    beacon, pier_lamps = harbour(c, rng, lambda x, y, z, r: grove.lump(x, y, z, r, GR.ROCK, squash=0.75, amp=0.32))
    GR.plant(grove, town, occ)
    grove.make(c)
    near_trees(c, rng)
    night = K.coll("夜灯", c)
    street_lamps(town.lamps + pier_lamps, night)
    for l in flood:
        K.move_to(l, night)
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
