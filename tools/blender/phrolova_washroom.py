# Phrolova's washroom: the same old house (walnut, brass, the sea out of the window), done as a bathroom: white
# subway tiles to shoulder height and deep green plaster above, a black and white marble floor, a walnut washstand
# with a porcelain bowl and a brass tap under an oval mirror, and in the far corner a shower behind frosted glass
# in a brass frame. Nobody ever sees into the shower: its glass is frosted in every picture and the app draws her
# behind it only as a blur (the door has no way to open; no camera stands inside).
# Built from free Poly Haven assets (CC0: https://polyhaven.com/license) and shapes made here.
#
# The assets are not in the repository: download them as for the study (phrolova_study.py), into the same folder,
# plus these models: ornate_mirror_01, potted_plant_04, wooden_candlestick, brass_candleholders, and the textures
# plastered_wall, terry_cloth; then:
#   blender -b -P tools/blender/phrolova_washroom.py -- <assets> [<out folder>] [--quick]
# It writes <out>/弗洛洛的洗漱间.blend, with one lighting per time of day (灯光_早晨 / 午后 / 傍晚 / 夜里) and a
# steamed-up twin of each (灯光_早晨_水汽 …: steam = 1; fogged glass and mirror, haze over the shower), for
# study_export.py to render:
#   blender -b <out>/弗洛洛的洗漱间.blend -P tools/blender/study_export.py -- --samples 256
# Her spots: 洗手台 (where she stands at the basin, facing it), 水池 (the bowl's middle at its rim), 淋浴 (where she
# stands under the shower, on the tray), 花洒 (the shower head), 毛巾 (the towel on its rail), 窗.
# Stand-ins the app knows: 镜面 (the mirror's glass: her reflection), 磨砂_… (the shower's frosted panes: her blurred
# shape, the water, the drops and the steam on them).
import bpy, math, random, sys, os
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import home_kit as K
from home_kit import box, cyl, sphere, plane, rod, coll, lathe, model, snap, meshes_of, world_bounds, principled, emissive, light, lighting, both, flame_point, split_flames, shadow_through, hdri_world, empty, glass_by_metal, node_mat

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
flags = {a for a in argv if a.startswith("--")}
pos = [a for a in argv if not a.startswith("--")]
if not pos:
    sys.exit("usage: blender -b -P phrolova_washroom.py -- <assets folder> [<out folder>] [--quick]")
OUT = os.path.abspath(pos[1] if len(pos) > 1 else os.path.dirname(os.path.abspath(pos[0])))
QUICK = "--quick" in flags
os.makedirs(OUT, exist_ok=True)
random.seed(31)

scene = K.init(pos[0], flags)
M = K.standard_materials()


# ---------------------------------------------------------------- materials of a bathroom
def position_uv(nt, wall=True):
    """World position as a flat picture coordinate: (x or y, z) on walls (whichever runs along the wall), (x, y) on
    floors; so tiles line up across separate pieces"""
    N, L = nt.nodes, nt.links
    geo = N.new("ShaderNodeNewGeometry")
    p = N.new("ShaderNodeSeparateXYZ")
    L.new(geo.outputs["Position"], p.inputs[0])
    if not wall:
        c = N.new("ShaderNodeCombineXYZ")
        L.new(p.outputs["X"], c.inputs["X"])
        L.new(p.outputs["Y"], c.inputs["Y"])
        c.inputs["Z"].default_value = 0.5
        return c.outputs[0]
    n = N.new("ShaderNodeSeparateXYZ")
    L.new(geo.outputs["Normal"], n.inputs[0])
    ax = N.new("ShaderNodeMath"); ax.operation = "ABSOLUTE"
    L.new(n.outputs["X"], ax.inputs[0])
    side = N.new("ShaderNodeMath"); side.operation = "GREATER_THAN"; side.inputs[1].default_value = 0.5
    L.new(ax.outputs[0], side.inputs[0])
    u = N.new("ShaderNodeMix"); u.data_type = "FLOAT"
    L.new(side.outputs[0], u.inputs["Factor"])
    L.new(p.outputs["X"], u.inputs["A"])
    L.new(p.outputs["Y"], u.inputs["B"])
    c = N.new("ShaderNodeCombineXYZ")
    L.new(u.outputs["Result"], c.inputs["X"])
    L.new(p.outputs["Z"], c.inputs["Y"])
    return c.outputs[0]


def tile_mat(name, w=0.15, h=0.075, c1=(0.80, 0.79, 0.75), c2=(0.73, 0.73, 0.69), mortar=(0.42, 0.42, 0.40)):
    """Glazed subway tiles in a running bond with grey grout: shiny tiles, matt sunken joints"""
    m, nt, b = node_mat(name)
    N, L = nt.nodes, nt.links
    br = N.new("ShaderNodeTexBrick")
    br.offset = 0.5
    br.inputs["Scale"].default_value = 1.0
    br.inputs["Brick Width"].default_value = w
    br.inputs["Row Height"].default_value = h
    br.inputs["Mortar Size"].default_value = 0.0022
    br.inputs["Mortar Smooth"].default_value = 0.35
    br.inputs["Bias"].default_value = 0.0
    br.inputs["Color1"].default_value = (*c1, 1)
    br.inputs["Color2"].default_value = (*c2, 1)
    br.inputs["Mortar"].default_value = (*mortar, 1)
    L.new(position_uv(nt), br.inputs["Vector"])
    L.new(br.outputs["Color"], b.inputs["Base Color"])
    rough = N.new("ShaderNodeMapRange")
    rough.inputs["To Min"].default_value = 0.07
    rough.inputs["To Max"].default_value = 0.85
    L.new(br.outputs["Fac"], rough.inputs["Value"])
    L.new(rough.outputs["Result"], b.inputs["Roughness"])
    inv = N.new("ShaderNodeMath"); inv.operation = "SUBTRACT"; inv.inputs[0].default_value = 1.0
    L.new(br.outputs["Fac"], inv.inputs[1])
    bump = N.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.5
    bump.inputs["Distance"].default_value = 0.0015
    L.new(inv.outputs[0], bump.inputs["Height"])
    L.new(bump.outputs["Normal"], b.inputs["Normal"])
    b.inputs["Coat Weight"].default_value = 0.4
    return m


def checker_floor(name, size=0.30):
    """Black and white marble squares set on the diagonal, with a faint cloud in the white ones"""
    m, nt, b = node_mat(name)
    N, L = nt.nodes, nt.links
    uv = position_uv(nt, wall=False)
    mp = N.new("ShaderNodeMapping")
    mp.inputs["Rotation"].default_value = (0, 0, math.radians(45))
    L.new(uv, mp.inputs["Vector"])
    ch = N.new("ShaderNodeTexChecker")
    ch.inputs["Scale"].default_value = 1.0 / size
    L.new(mp.outputs["Vector"], ch.inputs["Vector"])
    cloud = N.new("ShaderNodeTexNoise")
    cloud.inputs["Scale"].default_value = 6.0
    cloud.inputs["Detail"].default_value = 8.0
    cloud.inputs["Distortion"].default_value = 2.0
    L.new(uv, cloud.inputs["Vector"])
    white = N.new("ShaderNodeMix"); white.data_type = "RGBA"
    white.inputs["A"].default_value = (0.78, 0.76, 0.72, 1)
    white.inputs["B"].default_value = (0.58, 0.57, 0.55, 1)
    vein = N.new("ShaderNodeMapRange")
    vein.inputs["From Min"].default_value = 0.55
    vein.inputs["From Max"].default_value = 0.75
    vein.inputs["To Max"].default_value = 0.6
    L.new(cloud.outputs["Fac"], vein.inputs["Value"])
    L.new(vein.outputs["Result"], white.inputs["Factor"])
    L.new(white.outputs["Result"], ch.inputs["Color1"])
    ch.inputs["Color2"].default_value = (0.022, 0.022, 0.026, 1)
    L.new(ch.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.22
    b.inputs["Coat Weight"].default_value = 0.35
    return m


def marble(name):
    m, nt, b = node_mat(name)
    N, L = nt.nodes, nt.links
    tc = N.new("ShaderNodeTexCoord")
    nz = N.new("ShaderNodeTexNoise")
    nz.inputs["Scale"].default_value = 3.0
    nz.inputs["Detail"].default_value = 10.0
    nz.inputs["Distortion"].default_value = 3.5
    L.new(tc.outputs["Object"], nz.inputs["Vector"])
    mix = N.new("ShaderNodeMix"); mix.data_type = "RGBA"
    mix.inputs["A"].default_value = (0.80, 0.79, 0.76, 1)
    mix.inputs["B"].default_value = (0.50, 0.50, 0.50, 1)
    r = N.new("ShaderNodeMapRange")
    r.inputs["From Min"].default_value = 0.6
    r.inputs["From Max"].default_value = 0.8
    r.inputs["To Max"].default_value = 0.7
    L.new(nz.outputs["Fac"], r.inputs["Value"])
    L.new(r.outputs["Result"], mix.inputs["Factor"])
    L.new(mix.outputs["Result"], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.12
    b.inputs["Coat Weight"].default_value = 0.6
    return m


def frosted(name, rough=0.42, fog=0.0):
    """Frosted glass: light gets through, shapes do not. fog > 0: misted over with steam (whiter, flatter)"""
    m, nt, b = node_mat(name)
    N, L = nt.nodes, nt.links
    b.inputs["Base Color"].default_value = (0.90, 0.95, 0.93, 1)
    b.inputs["Transmission Weight"].default_value = 1.0
    b.inputs["Roughness"].default_value = rough
    b.inputs["IOR"].default_value = 1.5
    out = next(n for n in N if n.type == "OUTPUT_MATERIAL")
    if fog > 0:
        d = N.new("ShaderNodeBsdfTranslucent")
        d.inputs["Color"].default_value = (0.92, 0.93, 0.93, 1)
        mix = N.new("ShaderNodeMixShader")
        mix.inputs["Fac"].default_value = fog
        L.new(b.outputs["BSDF"], mix.inputs[1])
        L.new(d.outputs["BSDF"], mix.inputs[2])
        L.new(mix.outputs["Shader"], out.inputs["Surface"])
    shadow_through(m)
    return m


def steam_volume(name, density, wisps=0.0, scale=2.5):
    """Steam: white scattering, thinned by a cloud where wisps > 0"""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    N, L = nt.nodes, nt.links
    for n in list(N):
        if n.type == "BSDF_PRINCIPLED":
            N.remove(n)
    out = next(n for n in N if n.type == "OUTPUT_MATERIAL")
    v = N.new("ShaderNodeVolumePrincipled")
    v.inputs["Color"].default_value = (0.96, 0.96, 0.96, 1)
    v.inputs["Anisotropy"].default_value = 0.25
    v.inputs["Density"].default_value = density
    if wisps > 0:
        tc = N.new("ShaderNodeTexCoord")
        nz = N.new("ShaderNodeTexNoise")
        nz.inputs["Scale"].default_value = scale
        nz.inputs["Detail"].default_value = 4.0
        L.new(tc.outputs["Object"], nz.inputs["Vector"])
        r = N.new("ShaderNodeMapRange")
        r.inputs["From Min"].default_value = 0.35
        r.inputs["From Max"].default_value = 0.75
        r.inputs["To Min"].default_value = density * (1 - wisps)
        r.inputs["To Max"].default_value = density
        L.new(nz.outputs["Fac"], r.inputs["Value"])
        L.new(r.outputs["Result"], v.inputs["Density"])
    L.new(v.outputs["Volume"], out.inputs["Volume"])
    return m


TILE = tile_mat("tile")
TILE_FLOOR = checker_floor("floor_marble")
GREEN = K.surface("wall_green", "plastered_wall", 1.4, tint=(0.04, 0.20, 0.12), tint_amount=0.95, bump=0.3,
                  mult=(0.13, 0.085, 0.085))
PORCELAIN = principled("porcelain", (0.86, 0.86, 0.83), 0.10, coat=1.0)
MARBLE = marble("marble_top")
TOWEL = K.surface("towel", "terry_cloth", 0.25, tint=(0.80, 0.74, 0.64), tint_amount=0.8)
TOWEL_WINE = K.surface("towel_wine", "terry_cloth", 0.25, tint=(0.33, 0.03, 0.05), tint_amount=0.9, darken=0.8)
GLASS = frosted("glass_frosted")
GLASS_FOG = frosted("glass_fogged", rough=0.55, fog=0.38)

# the room's own walls: tiles to the dado, green above (the shared shell puts M["panel"] below, M["wall"] above)
M = dict(M, panel=TILE, wall=GREEN, floor=TILE_FLOOR)

# ---------------------------------------------------------------- the room
# Metres, +Y into the picture (the door, where the camera stands, is at the front). Along the back wall: the
# shower in the left corner, the window, the washstand under its mirror on the right.
LEFT_X, RIGHT_X, BACK_Y, FRONT_Y, CEIL = -1.75, 1.65, 1.60, -2.30, 2.90
WIN = (-0.52, 0.28, 1.42, 2.45)
shell = K.Shell(M, LEFT_X, RIGHT_X, BACK_Y, FRONT_Y, CEIL, WIN, wainscot=1.35).build()
WX = shell.WX
room = shell.coll
furn = coll("家具")
props = coll("道具")

# ---- the shower: 1.0 × 1.0 m in the back left corner, a porcelain tray, tiled to 2.15 m inside, frosted glass on
# the two open sides in a slim brass frame; the door is the right part of the front pane (hinged, closed, no handle
# that turns: it does not open)
SH_X0, SH_X1, SH_Y0, SH_Y1 = LEFT_X, LEFT_X + 1.0, BACK_Y - 1.0, BACK_Y
TRAY_Z = 0.06
GLASS_Z0, GLASS_Z1 = TRAY_Z + 0.01, 2.05
box("shower_tray", (SH_X1 - SH_X0, SH_Y1 - SH_Y0, TRAY_Z), ((SH_X0 + SH_X1) / 2, (SH_Y0 + SH_Y1) / 2, TRAY_Z / 2), PORCELAIN, bevel=0.01, coll=furn)
cyl("shower_drain", 0.045, 0.004, ((SH_X0 + SH_X1) / 2, SH_Y1 - 0.30, TRAY_Z + 0.001), M["brass"], verts=24, coll=furn)
# tiles inside, from the dado up to 2.15 m (they cover the shell's wooden rail there)
box("shower_tiles_back", (SH_X1 - SH_X0, 0.05, 2.15 - 0.85), ((SH_X0 + SH_X1) / 2, BACK_Y - 0.025, (0.85 + 2.15) / 2), TILE, coll=room)
box("shower_tiles_left", (0.05, SH_Y1 - SH_Y0, 2.15 - 0.85), (LEFT_X + 0.025, (SH_Y0 + SH_Y1) / 2, (0.85 + 2.15) / 2), TILE, coll=room)
box("shower_tiles_cap", (SH_X1 - SH_X0, 0.07, 0.03), ((SH_X0 + SH_X1) / 2, BACK_Y - 0.035, 2.165), TILE, coll=room)
box("shower_tiles_cap_l", (0.07, SH_Y1 - SH_Y0, 0.03), (LEFT_X + 0.035, (SH_Y0 + SH_Y1) / 2, 2.165), TILE, coll=room)
# the panes: fixed on the left of the front, the door on its right, one along the side
FIX_X1 = SH_X0 + 0.38
DOOR_X0 = FIX_X1 + 0.015
panes = {
    "磨砂_定扇": ((FIX_X1 - SH_X0 - 0.05, 0.008, GLASS_Z1 - GLASS_Z0), ((SH_X0 + 0.05 + FIX_X1) / 2, SH_Y0, (GLASS_Z0 + GLASS_Z1) / 2)),
    "磨砂_门": ((SH_X1 - DOOR_X0 - 0.01, 0.008, GLASS_Z1 - GLASS_Z0), ((DOOR_X0 + SH_X1 - 0.01) / 2, SH_Y0, (GLASS_Z0 + GLASS_Z1) / 2)),
    "磨砂_侧": ((0.008, SH_Y1 - SH_Y0 - 0.05, GLASS_Z1 - GLASS_Z0), (SH_X1, (SH_Y0 + SH_Y1 - 0.05) / 2, (GLASS_Z0 + GLASS_Z1) / 2)),
}
glass_clear, glass_fog = [], []
for nm, (size, loc) in panes.items():
    glass_clear.append(box(nm + "_glass", size, loc, GLASS, coll=furn))
    glass_fog.append(box(nm + "_fog", size, loc, GLASS_FOG, coll=furn))
# the brass frame: a top rail over both panes, the corner post, the door's edges, a stay to the back wall
F = 0.011
rail = lambda a, b: rod("frame", a, b, F, M["brass"], verts=8)
for o in [
    rail((SH_X0 + 0.04, SH_Y0, GLASS_Z1 + 0.012), (SH_X1, SH_Y0, GLASS_Z1 + 0.012)),
    rail((SH_X1, SH_Y0, GLASS_Z1 + 0.012), (SH_X1, SH_Y1 - 0.04, GLASS_Z1 + 0.012)),
    rail((SH_X1, SH_Y0, GLASS_Z0), (SH_X1, SH_Y0, GLASS_Z1 + 0.012)),
    rail((SH_X0 + 0.03, SH_Y0, GLASS_Z0), (SH_X0 + 0.03, SH_Y0, GLASS_Z1)),
    rail((SH_X1, SH_Y1 - 0.03, GLASS_Z0), (SH_X1, SH_Y1 - 0.03, GLASS_Z1)),
    rail((FIX_X1 + 0.006, SH_Y0, GLASS_Z0), (FIX_X1 + 0.006, SH_Y0, GLASS_Z1)),
    rail((SH_X0 + 0.04, SH_Y0, GLASS_Z0), (SH_X1, SH_Y0, GLASS_Z0)),
    rail((SH_X1, SH_Y0, GLASS_Z0), (SH_X1, SH_Y1 - 0.04, GLASS_Z0)),
    rod("frame_stay", (SH_X1, SH_Y0, GLASS_Z1 + 0.012), (SH_X1 - 0.30, BACK_Y, GLASS_Z1 + 0.25), 0.008, M["brass"], verts=8),
]:
    K.move_to(o, furn)
# the door's hinges on the fixed pane's side and a fixed pull (a bar, nothing that turns)
for z in (GLASS_Z0 + 0.25, GLASS_Z1 - 0.25):
    K.move_to(box("door_hinge", (0.05, 0.03, 0.08), (DOOR_X0 + 0.01, SH_Y0, z), M["brass"], bevel=0.004), furn)
pull_x = SH_X1 - 0.09
for o in (rod("door_pull", (pull_x, SH_Y0 - 0.05, 0.95), (pull_x, SH_Y0 - 0.05, 1.30), 0.009, M["brass"], verts=10),
          rod("door_pull_a", (pull_x, SH_Y0 - 0.05, 0.97), (pull_x, SH_Y0, 0.97), 0.006, M["brass"], verts=8),
          rod("door_pull_b", (pull_x, SH_Y0 - 0.05, 1.28), (pull_x, SH_Y0, 1.28), 0.006, M["brass"], verts=8)):
    K.move_to(o, furn)
# the shower head: a riser up the back wall, an arm out over the middle, a wide brass rose; the mixer below
SH_C = Vector(((SH_X0 + SH_X1) / 2, (SH_Y0 + SH_Y1) / 2 + 0.05, 0))
HEAD = Vector((SH_C.x, SH_C.y, 2.12))
riser_x = SH_C.x + 0.18
for o in (rod("shower_riser", (riser_x, BACK_Y - 0.06, 1.05), (riser_x, BACK_Y - 0.06, 2.22), 0.012, M["brass"], verts=12),
          rod("shower_arm", (riser_x, BACK_Y - 0.06, 2.22), (HEAD.x, HEAD.y, 2.22), 0.010, M["brass"], verts=12),
          rod("shower_drop", (HEAD.x, HEAD.y, 2.22), (HEAD.x, HEAD.y, HEAD.z + 0.01), 0.010, M["brass"], verts=12)):
    K.move_to(o, furn)
cyl("shower_rose", 0.11, 0.018, HEAD, M["brass"], verts=40, coll=furn)
cyl("shower_mixer", 0.04, 0.03, (riser_x, BACK_Y - 0.06, 1.05), M["brass"], rot=(math.pi / 2, 0, 0), coll=furn)
for side in (-1, 1):
    cyl("shower_tap", 0.022, 0.05, (riser_x + side * 0.12, BACK_Y - 0.065, 1.05), M["brass"], rot=(math.pi / 2, 0, 0), verts=6, coll=furn)
# a brass soap shelf on the side wall with a bottle and a bar of soap
cyl("soap_shelf", 0.09, 0.012, (LEFT_X + 0.10, SH_Y1 - 0.35, 1.20), M["brass"], verts=24, coll=furn)
box("soap", (0.07, 0.045, 0.025), (LEFT_X + 0.10, SH_Y1 - 0.33, 1.219), principled("soap", (0.85, 0.78, 0.86), 0.4, sss=0.3), bevel=0.01, coll=furn)
cyl("shampoo", 0.028, 0.17, (LEFT_X + 0.11, SH_Y1 - 0.42, 1.291), principled("bottle", (0.10, 0.22, 0.18), 0.15, transmission=0.5), coll=furn)

# ---- the washstand on the back wall, right: walnut cupboard, marble top, a porcelain bowl standing on it, a brass
# gooseneck tap; the oval mirror over it; a frosted-globe sconce either side
VAN_X, VAN_W, VAN_D, VAN_Z = 0.98, 0.92, 0.50, 0.84
VAN_Y0 = BACK_Y - VAN_D
box("washstand", (VAN_W, VAN_D - 0.02, VAN_Z - 0.10), (VAN_X, BACK_Y - (VAN_D - 0.02) / 2, (VAN_Z - 0.10) / 2 + 0.06), M["walnut"], bevel=0.008, coll=furn)
box("washstand_plinth", (VAN_W - 0.06, VAN_D - 0.08, 0.06), (VAN_X, BACK_Y - VAN_D / 2, 0.03), M["walnut_dark"], coll=furn)
for side in (-1, 1):
    box("washstand_door", (VAN_W / 2 - 0.05, 0.012, VAN_Z - 0.26), (VAN_X + side * VAN_W / 4, VAN_Y0 + 0.01, (VAN_Z - 0.04) / 2 + 0.02), M["walnut_dark"], bevel=0.006, coll=furn)
    sphere("washstand_knob", 0.014, (VAN_X + side * 0.05, VAN_Y0 - 0.002, VAN_Z - 0.26), M["brass"], coll=furn)
box("washstand_top", (VAN_W + 0.04, VAN_D + 0.02, 0.04), (VAN_X, BACK_Y - VAN_D / 2 - 0.01, VAN_Z - 0.02), MARBLE, bevel=0.006, coll=furn)
box("washstand_splash", (VAN_W + 0.04, 0.02, 0.12), (VAN_X, BACK_Y - 0.01, VAN_Z + 0.06), MARBLE, bevel=0.004, coll=furn)
BOWL_R, BOWL_H = 0.21, 0.13
BOWL = Vector((VAN_X, BACK_Y - VAN_D / 2 - 0.02, VAN_Z))
lathe("basin", [(0.0, 0.07), (0.02, 0.12), (0.05, 0.17), (0.09, 0.20), (BOWL_H, BOWL_R), (BOWL_H, BOWL_R - 0.012), (0.10, 0.188), (0.06, 0.155), (0.035, 0.10), (0.03, 0.0)],
      BOWL, PORCELAIN, seg=48, coll_=furn)
cyl("basin_drain", 0.022, 0.003, BOWL + Vector((0, 0, 0.032)), M["brass"], verts=20, coll=furn)
# the tap: up from the back of the top, a gooseneck over the bowl, two cross handles
TAP0 = Vector((VAN_X, BACK_Y - 0.06, VAN_Z))
spout_tip = Vector((VAN_X, BOWL.y + 0.02, VAN_Z + 0.24))
pts = [TAP0, TAP0 + Vector((0, 0, 0.26))]
for k in range(1, 9):
    a = math.pi * k / 8
    r = (TAP0.y - spout_tip.y) / 2
    pts.append(Vector((VAN_X, TAP0.y - r + r * math.cos(a), TAP0.z + 0.26 + r * math.sin(a) * 0.9)))
pts.append(spout_tip)
for a, b in zip(pts, pts[1:]):
    K.move_to(rod("tap", a, b, 0.012, M["brass"], verts=12), furn)
for side in (-1, 1):
    hx = VAN_X + side * 0.14
    K.move_to(rod("tap_valve", (hx, TAP0.y, VAN_Z), (hx, TAP0.y, VAN_Z + 0.07), 0.013, M["brass"], verts=12), furn)
    for a in range(4):
        d = Vector((math.cos(a * math.pi / 2 + math.pi / 4), math.sin(a * math.pi / 2 + math.pi / 4), 0)) * 0.035
        K.move_to(rod("tap_cross", (hx, TAP0.y, VAN_Z + 0.07), Vector((hx, TAP0.y, VAN_Z + 0.07)) + d, 0.005, M["brass"], verts=6), furn)
        sphere("tap_cross_end", 0.008, Vector((hx, TAP0.y, VAN_Z + 0.07)) + d, PORCELAIN, coll=furn)
# on the top: a glass with her toothbrush (drawn live: she uses it), a small jar of hand cream (live), a soap dish
cup_at = Vector((VAN_X - 0.33, BACK_Y - 0.13, VAN_Z))
cyl("刷牙杯", 0.034, 0.10, cup_at + Vector((0, 0, 0.05)), principled("tumbler", (0.88, 0.92, 0.90), 0.05, transmission=0.9), r2=0.038, coll=furn)
brush_handle = box("牙刷", (0.011, 0.007, 0.175), (0, 0, 0), principled("brush_handle", (0.62, 0.42, 0.26), 0.35, coat=0.5), bevel=0.003, coll=props)
bristles = box("brush_bristles", (0.010, 0.012, 0.026), (0, -0.009, 0.070), principled("bristles", (0.92, 0.92, 0.90), 0.6), coll=props)
bristles.parent = brush_handle
brush_handle.location = cup_at + Vector((0.008, 0.0, 0.135))
brush_handle.rotation_euler = (0.18, -0.15, 0)
cyl("护手霜", 0.028, 0.03, Vector((VAN_X + 0.32, BACK_Y - 0.16, VAN_Z + 0.015)), principled("cream_jar", (0.30, 0.04, 0.06), 0.25, coat=0.6), coll=furn)
cyl("soap_dish", 0.05, 0.012, Vector((VAN_X + 0.30, BACK_Y - 0.33, VAN_Z + 0.006)), M["brass"], verts=24, coll=furn)
box("soap_bar", (0.07, 0.045, 0.022), Vector((VAN_X + 0.30, BACK_Y - 0.33, VAN_Z + 0.023)), principled("soap2", (0.92, 0.88, 0.80), 0.4, sss=0.3), bevel=0.01, coll=furn)
# the mirror (her reflection is drawn live in its glass)
mirror = snap(model("ornate_mirror_01", "镜子", (VAN_X, BACK_Y - 0.03, 1.78), yaw=0, scale=1.05, coll_=furn, floor=False), "y+", BACK_Y)
# sconces: a brass plate and arm, a milk-glass globe (lit from dusk)
SCONCES = []
for side in (-1, 1):
    at = Vector((VAN_X + side * 0.52, BACK_Y, 1.78))
    cyl("sconce_plate", 0.045, 0.012, at + Vector((0, -0.006, 0)), M["brass"], rot=(math.pi / 2, 0, 0), verts=24, coll=furn)
    K.move_to(rod("sconce_arm", at + Vector((0, -0.01, -0.02)), at + Vector((0, -0.14, 0.04)), 0.008, M["brass"], verts=8), furn)
    cyl("sconce_cup", 0.035, 0.03, at + Vector((0, -0.14, 0.055)), M["brass"], r2=0.025, verts=20, coll=furn)
    SCONCES.append(at + Vector((0, -0.14, 0.13)))
milk = principled("milk_glass", (0.90, 0.88, 0.84), 0.35, transmission=0.4, sss=0.2)
milk_lit = emissive("milk_glass_lit", (1.0, 0.74, 0.46), 6.0)
globes_off = [sphere("sconce_globe", 0.07, c, milk, coll=furn) for c in SCONCES]
globes_on = [sphere("sconce_globe_lit", 0.07, c, milk_lit, coll=furn) for c in SCONCES]
for g in globes_on:
    g.visible_shadow = False

# ---- the window: a candle and a little plant on the sill
model("wooden_candlestick", "窗台蜡烛", (WX - 0.24, BACK_Y + 0.08, WIN[2] + 0.005), yaw=0, coll_=furn)
plant = model("potted_plant_04", "盆栽", (WX + 0.22, BACK_Y + 0.08, WIN[2] + 0.005), yaw=30, scale=1.3, coll_=furn)
candles = model("brass_candleholders", "烛台", (VAN_X + 0.40, BACK_Y - 0.07, VAN_Z), yaw=0, scale=0.75, coll_=furn, only=["candleholder_01"])

# ---- towels: a brass rail on the left wall in front of the shower, a big towel folded over it; a hand towel on a
# ring by the washstand; a mat in front of the shower door
RAIL_Z, RAIL_Y0, RAIL_Y1 = 1.12, -0.85, -0.05
RAIL_X = LEFT_X + 0.09
for o in (rod("towel_rail", (RAIL_X, RAIL_Y0, RAIL_Z), (RAIL_X, RAIL_Y1, RAIL_Z), 0.011, M["brass"], verts=12),
          rod("towel_rail_l", (LEFT_X, RAIL_Y0 + 0.03, RAIL_Z), (RAIL_X, RAIL_Y0 + 0.03, RAIL_Z), 0.008, M["brass"], verts=8),
          rod("towel_rail_r", (LEFT_X, RAIL_Y1 - 0.03, RAIL_Z), (RAIL_X, RAIL_Y1 - 0.03, RAIL_Z), 0.008, M["brass"], verts=8)):
    K.move_to(o, furn)


def draped(name, x, y0, y1, z, drop_front, drop_back, mat):
    """A towel hung over a rail along Y: a soft fold over the bar, falling either side"""
    import bmesh
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    ny, nv = 24, 40
    prof = []
    for j in range(nv + 1):
        t = j / nv
        L_ = drop_front + drop_back + math.pi * 0.02
        s = t * L_
        if s < drop_front:
            prof.append((x - 0.022 - 0.004 * math.sin(s * 9), z - drop_front + s))
        elif s < drop_front + math.pi * 0.02:
            a = (s - drop_front) / 0.02
            prof.append((x - 0.022 * math.cos(a), z + 0.022 * math.sin(a)))
        else:
            s2 = s - drop_front - math.pi * 0.02
            prof.append((x + 0.022 + 0.003 * math.sin(s2 * 7), z - s2))
    rows = []
    for i in range(ny + 1):
        yy = y0 + (y1 - y0) * i / ny
        wave = 0.006 * math.sin(i * 1.3)
        rows.append([bm.verts.new((px + wave, yy, pz)) for px, pz in prof])
    for i in range(ny):
        for j in range(nv):
            bm.faces.new((rows[i][j], rows[i + 1][j], rows[i + 1][j + 1], rows[i][j + 1]))
    bm.to_mesh(me)
    bm.free()
    ob = K.link(bpy.data.objects.new(name, me), furn)
    for p in ob.data.polygons:
        p.use_smooth = True
    ob.data.materials.append(mat)
    sol = ob.modifiers.new("sol", "SOLIDIFY"); sol.thickness = 0.008
    sub = ob.modifiers.new("soft", "SUBSURF"); sub.levels = sub.render_levels = 1
    return ob


draped("浴巾", RAIL_X, RAIL_Y0 + 0.08, RAIL_Y1 - 0.08, RAIL_Z, 0.55, 0.42, TOWEL)
# the hand towel on a short rail on the right wall, by the washstand
HR_Y, HR_Z = VAN_Y0 - 0.30, 1.05
HR_X = RIGHT_X - 0.07
for o in (rod("hand_rail", (HR_X, HR_Y - 0.16, HR_Z), (HR_X, HR_Y + 0.16, HR_Z), 0.009, M["brass"], verts=10),
          rod("hand_rail_a", (RIGHT_X, HR_Y - 0.14, HR_Z), (HR_X, HR_Y - 0.14, HR_Z), 0.007, M["brass"], verts=8),
          rod("hand_rail_b", (RIGHT_X, HR_Y + 0.14, HR_Z), (HR_X, HR_Y + 0.14, HR_Z), 0.007, M["brass"], verts=8)):
    K.move_to(o, furn)
draped("手巾", HR_X, HR_Y - 0.12, HR_Y + 0.12, HR_Z, 0.30, 0.26, TOWEL_WINE)
box("bath_mat", (0.70, 0.45, 0.012), ((SH_X0 + SH_X1) / 2 + 0.12, SH_Y0 - 0.34, 0.006), TOWEL, bevel=0.004, coll=furn)
# a low walnut stool by the right wall with folded towels on it
st = Vector((RIGHT_X - 0.30, -0.95, 0))
box("stool_top", (0.36, 0.36, 0.035), st + Vector((0, 0, 0.44)), M["walnut"], bevel=0.008, coll=furn)
for dx in (-0.14, 0.14):
    for dy in (-0.14, 0.14):
        cyl("stool_leg", 0.018, 0.43, st + Vector((dx, dy, 0.215)), M["walnut_dark"], verts=10, coll=furn)
for k, mat in enumerate((TOWEL, TOWEL_WINE, TOWEL)):
    box("folded_towel", (0.30, 0.24, 0.045), st + Vector((0.0, 0.0, 0.4805 + 0.046 * k)), mat, rot=(0, 0, 0.06 * (k - 1)), bevel=0.018, coll=furn)

# ---------------------------------------------------------------- steam (only in the steamed-up lightings)
steam_objs = []
# thick inside the shower, up past the glass
sv = box("steam_shower", (SH_X1 - SH_X0 - 0.02, SH_Y1 - SH_Y0 - 0.02, 2.55 - TRAY_Z), ((SH_X0 + SH_X1) / 2, (SH_Y0 + SH_Y1) / 2, (2.55 + TRAY_Z) / 2), steam_volume("steam_thick", 1.1, wisps=0.5, scale=3.0), coll=furn)
# a cloud spilling over the top of the shower and under the ceiling
sc = box("steam_cloud", (2.2, 2.3, CEIL - 1.85), (SH_X1 - 0.20, BACK_Y - 1.10, (CEIL + 1.85) / 2), steam_volume("steam_cloud", 0.30, wisps=0.85, scale=1.6), coll=furn)
# a light haze through the whole room
sh = box("steam_haze", (RIGHT_X - LEFT_X - 0.02, BACK_Y - FRONT_Y - 0.4, CEIL - 0.02), ((LEFT_X + RIGHT_X) / 2, (BACK_Y + FRONT_Y + 0.4) / 2, CEIL / 2), steam_volume("steam_haze", 0.035), coll=furn)
steam_objs += [sv, sc, sh]
for o in (sv, sc, sh):
    o.visible_shadow = False

# ---------------------------------------------------------------- stand-ins
proxy = coll("替身")
P = lambda name, size, loc: box(name, size, loc, None, coll=proxy)
W, D = RIGHT_X - LEFT_X, BACK_Y - FRONT_Y
P("floor", (W, D, 0.02), ((LEFT_X + RIGHT_X) / 2, (FRONT_Y + BACK_Y) / 2, -0.01))
P("wall_back", (W, 0.05, CEIL), ((LEFT_X + RIGHT_X) / 2, BACK_Y + 0.025, CEIL / 2))
P("wall_right", (0.05, D, CEIL), (RIGHT_X + 0.025, (FRONT_Y + BACK_Y) / 2, CEIL / 2))
P("wall_left", (0.05, D, CEIL), (LEFT_X - 0.025, (FRONT_Y + BACK_Y) / 2, CEIL / 2))
P("washstand", (VAN_W + 0.04, VAN_D + 0.02, VAN_Z), (VAN_X, BACK_Y - VAN_D / 2 - 0.01, VAN_Z / 2))
P("basin", (2 * BOWL_R, 2 * BOWL_R, BOWL_H), (BOWL.x, BOWL.y, VAN_Z + BOWL_H / 2))
P("bath_mat", (0.70, 0.45, 0.012), ((SH_X0 + SH_X1) / 2 + 0.12, SH_Y0 - 0.34, 0.006))
# the shower's panes as flat quads (the app draws her blur, the water and the steam on them); the glass itself is
# in the pictures
import bmesh as _bm
for nm, (size, loc) in panes.items():
    me = bpy.data.meshes.new(nm)
    sx, sy, sz = size
    if sx > sy:
        q = [(-sx / 2, 0, -sz / 2), (sx / 2, 0, -sz / 2), (sx / 2, 0, sz / 2), (-sx / 2, 0, sz / 2)]
    else:
        q = [(0, -sy / 2, -sz / 2), (0, sy / 2, -sz / 2), (0, sy / 2, sz / 2), (0, -sy / 2, sz / 2)]
    me.from_pydata([Vector(loc) + Vector(v) for v in q], [], [(0, 1, 2, 3)])
    proxy.objects.link(bpy.data.objects.new(nm, me))
# the mirror's glass, for her reflection (and its fog)
MIR_LO = MIR_HI = None
if mirror:
    me = glass_by_metal(mirror, Vector((0, -1, 0)))
    how = "金属贴图里的镜面"
    if me is None:
        mlo, mhi = world_bounds(meshes_of(mirror))
        me = bpy.data.meshes.new("镜面")
        cx, cz = (mlo.x + mhi.x) / 2, (mlo.z + mhi.z) / 2
        rx, rz = (mhi.x - mlo.x) * 0.36, (mhi.z - mlo.z) * 0.36
        ring_ = [(cx + rx * math.cos(2 * math.pi * k / 48), mlo.y - 0.006, cz + rz * math.sin(2 * math.pi * k / 48)) for k in range(48)]
        me.from_pydata([(cx, mlo.y - 0.006, cz)] + ring_, [], [(0, 1 + k, 1 + (k + 1) % 48) for k in range(48)])
        how = "椭圆"
    glass_ob = bpy.data.objects.new("镜面", me)
    proxy.objects.link(glass_ob)
    bpy.context.view_layer.update()
    MIR_LO, MIR_HI = world_bounds([glass_ob])
    print(f"[洗漱间] 镜面：{how} {MIR_LO} – {MIR_HI}")
    # the mirror misted over (steamed-up lightings): the same glass a hair in front, milky
    fog_me = me.copy()
    fog_ob = bpy.data.objects.new("mirror_fog", fog_me)
    furn.objects.link(fog_ob)
    fog_ob.location = (0, -0.002, 0)
    fog_m, fnt, fb = node_mat("mirror_fog")
    fb.inputs["Base Color"].default_value = (0.80, 0.81, 0.80, 1)
    fb.inputs["Roughness"].default_value = 0.65
    fb.inputs["Alpha"].default_value = 0.82
    fog_ob.data.materials.append(fog_m)
    steam_objs.append(fog_ob)

# ---------------------------------------------------------------- her spots
marks = coll("标记")
STAND = Vector((VAN_X, VAN_Y0 - 0.22, 0.0))
empty("洗手台", tuple(STAND), 180, marks)
empty("水池", (BOWL.x, BOWL.y, VAN_Z + BOWL_H), 180, marks)
empty("淋浴", (SH_C.x, SH_C.y - 0.05, TRAY_Z), 0, marks)
empty("花洒", tuple(HEAD), 0, marks)
empty("毛巾", (RAIL_X + 0.02, (RAIL_Y0 + RAIL_Y1) / 2, RAIL_Z), -90, marks)
# the tap: where the water comes out, and the top of the cross handle on her right (she faces +Y here: her right is +X)
empty("水龙头", tuple(spout_tip + Vector((0, 0, -0.015))), 180, marks)
empty("把手", (VAN_X + 0.14, TAP0.y, VAN_Z + 0.08), 180, marks)
# the shower's mixer, on the back wall (she turns the water on and off there)
empty("淋浴开关", (riser_x, BACK_Y - 0.09, 1.05), 0, marks)
empty("护手霜", (VAN_X + 0.32, BACK_Y - 0.16, VAN_Z + 0.03), 180, marks)
empty("窗", (WX, BACK_Y + shell.T / 2, (WIN[2] + WIN[3]) / 2), 0, marks)

# ---------------------------------------------------------------- skies and lightings
sky = shell.sky_rot
worlds = {
    "day": hdri_world("世界_白天", "vignaioli_4k.hdr", 1.0, 0.7, sky(0.47)),
    "dusk": hdri_world("世界_傍晚", "vignaioli_4k.hdr", 0.30, 0.20, sky(0.47), tint=(1.0, 0.52, 0.36)),
    "night": hdri_world("世界_夜里", "vignaioli_night_4k.hdr", 0.28, 0.3, sky(0.53)),
}
scene.world = worlds["night"]
L = {}
for label, hours, world, exp, amb in (
    ("早晨", "6-10", "day", 1.0, [0.36, 0.38, 0.40]),
    ("午后", "10-17", "day", 1.0, [0.42, 0.42, 0.40]),
    ("傍晚", "17-19", "dusk", 0.9, [0.18, 0.11, 0.09]),
    ("夜里", "19-6", "night", 0.9, [0.06, 0.05, 0.05]),
):
    L[label] = lighting(label, hours, worlds[world], exp, amb)
    s = lighting(label + "_水汽", hours, worlds[world], exp, [min(1.0, a * 1.12 + 0.01) for a in amb])
    s["steam"] = 1
    L[label + "_水汽"] = s
pairs = lambda label: (L[label], L[label + "_水汽"])

# sun through the window: low from the right in the morning, high after noon, level and red at dusk
for label, energy, color, aim in (
    ("早晨", 3.5, (1.0, 0.82, 0.62), (-0.45, -0.85, -0.28)),
    ("午后", 2.6, (1.0, 0.94, 0.86), (0.20, -0.72, -0.66)),
    ("傍晚", 2.2, (1.0, 0.44, 0.20), (-0.60, -0.79, -0.10)),
):
    for c in pairs(label):
        light(f"sun_{label}", "SUN", c, (WX, BACK_Y + 2, 3), energy, color, size=1.0, aim=aim)
for label, energy, color in (("早晨", 200, (0.82, 0.89, 1.0)), ("午后", 300, (0.95, 0.97, 1.0)), ("傍晚", 40, (1.0, 0.62, 0.52)), ("夜里", 12, (0.45, 0.58, 1.0))):
    for c in pairs(label):
        shell.window_light(f"window_{label}", c, energy, color)
# the sconces: on from dusk; at night they and the candles light the room, with a soft warm fill from the door
for label, energy in (("傍晚", 12.0), ("夜里", 22.0)):
    for c in pairs(label):
        for k, at in enumerate(SCONCES):
            light(f"sconce_{label}_{k}", "POINT", c, at, energy, (1.0, 0.70, 0.42), size=0.07)
for g in globes_on:
    both(g, *pairs("傍晚"), *pairs("夜里"))
for g in globes_off:
    both(g, *pairs("早晨"), *pairs("午后"))
for c in pairs("夜里"):
    light("fill_night", "POINT", c, (0.2, -1.6, 2.4), 8.0, (1.0, 0.64, 0.40), size=0.5)
    # a lamp over the shower (inside, so the frosted glass glows a little)
    light("shower_lamp_night", "POINT", c, (SH_C.x, SH_C.y, 2.45), 10.0, (1.0, 0.80, 0.58), size=0.12)
for label in ("早晨", "午后", "傍晚"):
    for c in pairs(label):
        light(f"shower_lamp_{label}", "POINT", c, (SH_C.x, SH_C.y, 2.45), 4.0, (1.0, 0.86, 0.70), size=0.12)
# candles: at night only
for root in (candles, scene.objects.get("窗台蜡烛")):
    if not root:
        continue
    fl = split_flames(root)
    if fl:
        for f in fl:
            mw = f.matrix_world.copy()
            f.parent = None
            f.matrix_world = mw
            lo, hi = world_bounds([f])
            for c in pairs("夜里"):
                flame_point("candle_night", c, (lo + hi) / 2 + Vector((0, 0, 0.03)), 3.0, size=0.04)
            both(f, *pairs("夜里"))
    else:
        lo, hi = world_bounds(meshes_of(root))
        tip = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, hi.z))
        f = sphere("candle_flame", 0.006, tip + Vector((0, 0, 0.012)), emissive("flame_glow", (1.0, 0.58, 0.22), 30.0), scale=(1, 1, 2.2), seg=12)
        both(f, *pairs("夜里"))
        for c in pairs("夜里"):
            flame_point("candle_night", c, tip + Vector((0, 0, 0.02)), 1.2, size=0.01)

# the window's glass: dry by day, rain on it at night; the shower's glass: clear-frosted, or fogged with steam
both(shell.glass_dry, *pairs("早晨"), *pairs("午后"), *pairs("傍晚"))
both(shell.glass_rain, *pairs("夜里"))
for r in shell.rain:
    both(r, *pairs("夜里"))
steamy = [L[k] for k in L if k.endswith("_水汽")]
clear = [L[k] for k in L if not k.endswith("_水汽")]
for g in glass_clear:
    both(g, *clear)
for g in glass_fog + steam_objs:
    both(g, *steamy)

# ---------------------------------------------------------------- cameras
# from the door: the shower's frosted glass on the left, the window, the washstand and mirror on the right
door = K.camera("门口", (0.30, FRONT_Y + 0.30, 1.52), (-0.20, BACK_Y - 0.30, 1.12), lens=24, focus=(SH_X1 - 0.3, SH_Y0, 1.2), fstop=5.6)
# at the washstand: over her shoulder, her face in the mirror
MIR = Vector(((MIR_LO.x + MIR_HI.x) / 2, (MIR_LO.y + MIR_HI.y) / 2, (MIR_LO.z + MIR_HI.z) / 2)) if MIR_LO else Vector((VAN_X, BACK_Y, 1.6))
HEAD_AT = STAND + Vector((0, 0, 1.50))
# (wide enough for the counter and the mirror's top: her from the waist up, her face in the glass beside her head)
K.camera("洗手台前", (STAND.x - 0.40, STAND.y - 1.05, 1.62), Vector((STAND.x - 0.05, BACK_Y, 1.42)), lens=24, focus=HEAD_AT, fstop=4.0)
scene.camera = door

K.render_settings(QUICK, name="弗洛洛的洗漱间")
scene.cycles.volume_bounces = 1
scene["kind"] = "washroom"
for m in K.missing:
    print("[洗漱间] 缺少素材：", m)
bpy.context.view_layer.update()
path = os.path.join(OUT, "弗洛洛的洗漱间.blend")
bpy.ops.wm.save_as_mainfile(filepath=path)
bpy.ops.file.make_paths_relative()
bpy.ops.wm.save_mainfile()
print("saved", path)
