# Phrolova's roof terrace (观景台): the flat roof of the same old house, stone balustrades on the two sides that
# look out to sea, a bench against the north balustrade with a little table (tea, a book, a lantern), a lemon tree
# in a pot and a string of café lights; below and beyond, the bay (deck_land.py, with the town's houses from
# deck_town.py and everything that grows from deck_green.py): the open sea to the west where
# the sun goes down, the town across the bay to the north with its bell tower, dome and harbour, the lighthouse on
# the headland to the north-west.
# Built from free Poly Haven assets (CC0: https://polyhaven.com/license) and shapes made here.
#
# The assets are not in the repository: download them as for the study (phrolova_study.py), into the same folder,
# plus these: skies kloofendal_misty_morning_puresky, kloofendal_48d_partly_cloudy_puresky, qwantani_sunset_puresky,
# qwantani_dusk_2_puresky, qwantani_night_puresky, kloofendal_overcast_puresky, kloppenheim_07_puresky (4k .hdr);
# textures patio_tiles, old_sandstone_02, large_sandstone_blocks_01, plastered_wall, white_stucco,
# clay_roof_tiles_02, coast_land_rocks_01, aerial_rocks_02, aerial_grass_rock; models painted_wooden_bench,
# tea_set_01, Lantern_01, planter_pot_clay, potted_plant_04, lemon, island_tree_01, island_tree_02; then:
#   blender -b -P tools/blender/phrolova_deck.py -- <assets> [<out folder>] [--quick]
# It writes <out>/弗洛洛的观景台.blend, one lighting per light of day (灯光_清晨 / 白天 / 黄昏 / 蓝调 / 夜里) and two for
# rain (灯光_雨天 / 雨夜), for study_export.py to render (it also renders each view's mask and night-lights layers):
#   blender -b <out>/弗洛洛的观景台.blend -P tools/blender/study_export.py -- --samples 256
# Her spots: 栏杆 (where she stands at the balustrade, on the floor, facing the sea down its -Y), 扶手 (the top of
# the balustrade in front of her), 座位 / 书桌 (the bench and its table: tea and a book as in the study), 窗 (what
# she looks at from the bench), and the sights 景_灯塔 / 景_钟楼 / 景_教堂 / 景_港口 / 景_小城 / 景_海.
import bpy, math, random, sys, os
import numpy as np
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import home_kit as K
import deck_land as D
from home_kit import box, cyl, sphere, coll, lathe, model, meshes_of, world_bounds, principled, emissive, light, lighting, empty

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
flags = {a for a in argv if a.startswith("--")}
pos = [a for a in argv if not a.startswith("--")]
if not pos:
    sys.exit("usage: blender -b -P phrolova_deck.py -- <assets folder> [<out folder>] [--quick]")
OUT = os.path.abspath(pos[1] if len(pos) > 1 else os.path.dirname(os.path.abspath(pos[0])))
QUICK = "--quick" in flags
os.makedirs(OUT, exist_ok=True)
random.seed(31)

scene = K.init(pos[0], flags)
sights = D.build(K)
G, new_mat = D.G, D.new_mat

# ---------------------------------------------------------------- the terrace
# Metres; the floor at z = 0. The west balustrade (the open sea) runs along y = RAIL_Y, the north one (the bay and
# the town) along x = RAIL_X; the house's upper storey closes the terrace to the south (x = 4.2) and the stair
# tower to the east (y = 5.8).
RAIL_Y, RAIL_X = -0.10, -3.10
X0, X1, Y0, Y1 = -3.30, 4.20, -0.30, 5.80
CAP = 1.00            # the top of the balustrades
deck = coll("露台")
furn = coll("家具")
props = coll("道具")
proxy = coll("替身")


def wettable(mat, darken=0.45, gloss=0.75):
    """Rain makes it darker and shinier: the World's custom property "wet" (0..1) per lighting"""
    nt = mat.node_tree
    g = G(nt)
    b = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if b is None:
        return mat
    wet = g.attr("wet", "VIEW_LAYER")[2]
    bc = b.inputs["Base Color"]
    if bc.is_linked:
        src = bc.links[0].from_socket
        nt.links.remove(bc.links[0])
    else:
        src = tuple(bc.default_value)
    g.set(bc, g.mix(g.math("MULTIPLY", wet, darken), src, (0.0, 0.0, 0.0)))
    r = b.inputs["Roughness"]
    if r.is_linked:
        rs = r.links[0].from_socket
        nt.links.remove(r.links[0])
    else:
        rs = r.default_value
    g.set(r, g.math("MULTIPLY", rs, g.math("SUBTRACT", 1.0, g.math("MULTIPLY", wet, gloss))))
    return mat


tiles = wettable(K.surface("terrace_tiles", "patio_tiles", 1.6, rough_scale=1.0))
stone = wettable(K.surface("balustrade", "old_sandstone_02", 1.2, tint=(0.80, 0.72, 0.58), tint_amount=0.35, bump=0.6))
plaster = wettable(K.surface("house_wall", "plastered_wall", 2.5, tint=(0.82, 0.66, 0.46), tint_amount=0.55, bump=0.5))
cornice = wettable(K.surface("cornice", "large_sandstone_blocks_01", 2.0, tint=(0.78, 0.70, 0.58), tint_amount=0.3))
iron = principled("iron", (0.025, 0.025, 0.028), 0.45, metal=0.8)
wood_door = principled("door", (0.12, 0.06, 0.03), 0.6)

# the floor slab and the house under it, down onto the cliff top
box("地面", (X1 - X0, Y1 - Y0, 0.24), ((X0 + X1) / 2, (Y0 + Y1) / 2, -0.12), tiles, coll=deck)
box("房子_下", (12.5, 12.5, 9.0), (X0 + 6.25 - 0.05, Y0 + 6.25 - 0.05, -4.74), plaster, coll=deck)
box("檐口_西", (X1 - X0 + 0.2, 0.12, 0.22), ((X0 + X1) / 2, Y0 - 0.03, -0.16), cornice, bevel=0.01, coll=deck)
box("檐口_北", (0.12, Y1 - Y0 + 0.2, 0.22), (X0 - 0.03, (Y0 + Y1) / 2, -0.16), cornice, bevel=0.01, coll=deck)
# the upper storey to the south and the stair tower to the east
box("上层_南", (6.0, 12.5, 3.4), (X1 + 3.0, Y0 + 6.25, 1.7), plaster, coll=deck)
box("楼梯间_东", (X1 - X0, 4.0, 3.2), ((X0 + X1) / 2, Y1 + 2.0, 1.6), plaster, coll=deck)
box("门", (1.0, 0.06, 2.1), (1.6, Y1 - 0.02, 1.05), wood_door, coll=deck)
box("门框", (1.24, 0.05, 2.25), (1.6, Y1 - 0.005, 1.12), cornice, coll=deck)

# the balustrades: a plinth, vase-shaped balusters, a moulded top rail; piers between the runs
BAL = [(0.0, 0.074), (0.035, 0.074), (0.045, 0.052), (0.09, 0.048), (0.15, 0.072), (0.25, 0.088), (0.33, 0.072),
       (0.42, 0.044), (0.48, 0.038), (0.52, 0.046), (0.58, 0.060), (0.60, 0.074), (0.64, 0.074)]
PLINTH_H, BAL_H = 0.16, 0.64
baluster = lathe("_baluster", BAL, (0, 0, -100), stone, seg=16, coll_=deck)
PIERS_W = [X0 + 0.20, -1.35, 1.75, X1 - 0.20]       # along the west run (x)
PIERS_N = [Y0 + 0.20, 1.55, 4.15, Y1 - 0.20]         # along the north run (y)


def run(name, a, b, along_x, fixed):
    """One straight balustrade between two piers"""
    L = b - a
    mid = (a + b) / 2
    def P(t, z):
        return (t, fixed, z) if along_x else (fixed, t, z)
    sx, sy = (L, 0.30) if along_x else (0.30, L)
    box(f"{name}_座", (sx, sy, PLINTH_H) if along_x else (sx, sy, PLINTH_H), P(mid, PLINTH_H / 2), stone, coll=deck)
    box(f"{name}_扶手", (L, 0.32, 0.10) if along_x else (0.32, L, 0.10), P(mid, CAP - 0.05), stone, bevel=0.012, coll=deck)
    box(f"{name}_扶手线", (L, 0.36, 0.04) if along_x else (0.36, L, 0.04), P(mid, CAP - 0.12), stone, bevel=0.008, coll=deck)
    n = max(1, int(L / 0.21))
    step = L / n
    for i in range(n):
        o = bpy.data.objects.new(f"{name}_瓶柱", baluster.data)
        o.location = P(a + step * (i + 0.5), PLINTH_H)
        deck.objects.link(o)


def pier(name, x, y):
    box(f"{name}", (0.40, 0.40, CAP + 0.04), (x, y, (CAP + 0.04) / 2), stone, bevel=0.01, coll=deck)
    box(f"{name}_顶", (0.47, 0.47, 0.07), (x, y, CAP + 0.075), stone, bevel=0.012, coll=deck)


for i, px in enumerate(PIERS_W):
    pier(f"墩_西{i}", px, RAIL_Y)
for a, b in zip(PIERS_W, PIERS_W[1:]):
    run("栏杆_西", a + 0.20, b - 0.20, True, RAIL_Y)
for i, py in enumerate(PIERS_N[1:]):
    pier(f"墩_北{i}", RAIL_X, py)
for a, b in zip(PIERS_N, PIERS_N[1:]):
    run("栏杆_北", a + 0.20, b - 0.20, False, RAIL_X)
bpy.data.objects.remove(baluster)
# a stone ball on the corner pier
sphere("角球", 0.15, (RAIL_X, RAIL_Y, CAP + 0.26), stone, seg=24, coll=deck)
cyl("角球座", 0.09, 0.08, (RAIL_X, RAIL_Y, CAP + 0.14), stone, verts=16, coll=deck)

# ---------------------------------------------------------------- the bench and its table, tea, a lantern
BENCH_Y = 2.85
bench = model("painted_wooden_bench", "长椅", (RAIL_X + 0.42, BENCH_Y, 0), 90, coll_=furn)
# a settle with a high seat (65 cm): shorten its sides under the seat so she sits at a chair's height, as in the study
K.squash_below(bench, 0.62, 0.19)
bpy.context.view_layer.update()
blo, bhi = world_bounds(meshes_of(bench))
# how high the seat is: the highest point under the bench's middle, in front of its back
hit, loc, *_ = scene.ray_cast(bpy.context.view_layer.depsgraph, Vector(((blo.x + bhi.x) / 2 + 0.06, BENCH_Y, 2.0)), Vector((0, 0, -1)))
SEAT_Z = loc.z if hit else 0.45
SEAT = Vector(((blo.x + bhi.x) / 2 + 0.04, BENCH_Y, SEAT_Z))
print(f"[观景台] 长椅 {blo} – {bhi}，座面高 {SEAT_Z:.3f}")
DESK_Z = SEAT_Z + 0.29
TABLE = Vector((SEAT.x + 0.58, BENCH_Y, DESK_Z))
TW, TD = 0.62, 1.00          # the table: across her (x) × along the bench (y)
top_m = wettable(K.surface("table_top", "old_sandstone_02", 0.6, tint=(0.86, 0.80, 0.70), tint_amount=0.4, rough_scale=0.6))
box("小桌_面", (TW, TD, 0.035), (TABLE.x, TABLE.y, DESK_Z - 0.0175), top_m, bevel=0.006, coll=furn)
box("小桌_框", (TW - 0.08, TD - 0.08, 0.06), (TABLE.x, TABLE.y, DESK_Z - 0.065), iron, coll=furn)
for sx in (-1, 1):
    for sy in (-1, 1):
        K.rod("小桌_腿", (TABLE.x + sx * (TW / 2 - 0.07), TABLE.y + sy * (TD / 2 - 0.07), DESK_Z - 0.09),
              (TABLE.x + sx * (TW / 2 - 0.04), TABLE.y + sy * (TD / 2 - 0.04), 0.0), 0.014, iron)
# her cup and her book, built as the study has them (her hand poses were tuned on these); no notebook or pen here
M = {"paper": principled("paper", (0.85, 0.83, 0.76), 0.9), "cover": principled("cover", (0.12, 0.05, 0.06), 0.6),
     "ink": principled("ink", (0.01, 0.01, 0.015), 0.05, coat=1.0), "score": principled("score", (0.85, 0.83, 0.76), 0.9)}
things = K.desk_set(DESK_Z, (SEAT.x, SEAT.y), 90, props, furn, M)
for o in list(furn.objects):
    if o.name.startswith(("notebook", "inkwell", "ink")):
        bpy.data.objects.remove(o)
if things.get("pen"):
    bpy.data.objects.remove(things["pen"])
# the teapot and the sugar bowl at the far end of the table
tea = model("tea_set_01", "茶具", (TABLE.x + 0.08, TABLE.y - 0.34, DESK_Z), 200, coll_=furn, only=["teapot", "sugar"])
lantern = model("Lantern_01", "灯笼", (TABLE.x + 0.18, TABLE.y + 0.36, DESK_Z), 15, coll_=furn)
# Her cup and her book stand where the table is free, in front of her between the tea things and the lantern: the
# study's places for them are behind the teapot and behind the lantern as the bench's camera sees them (drawn live
# over the picture, her cup sat on the teapot and her book hung in front of the lantern), and the book's end was
# off the table.
def slide(o, at, to, turn=0.0):
    """What stands at `at` on the table goes to `to` (x, y), turned by `turn` degrees about its middle"""
    o.matrix_world = Matrix.Translation((to[0], to[1], 0)) @ Matrix.Rotation(math.radians(turn), 4, "Z") @ Matrix.Translation((-at.x, -at.y, 0)) @ o.matrix_world
slide(things["cup"], things["cup_at"], (TABLE.x - 0.08, TABLE.y - 0.05))
slide(things["book"], things["book_at"], (TABLE.x - 0.05, TABLE.y + 0.17), turn=7)
lantern2 = model("Lantern_01", "灯笼_墩", (RAIL_X, PIERS_N[2], CAP + 0.11), -20, coll_=furn)

# the lemon tree in a big pot at the corner, pots of green along the north balustrade
LEMON = (RAIL_X + 0.62, 1.05)
pot = model("planter_pot_clay", "柠檬树盆", (LEMON[0], LEMON[1], 0), 0, scale=2.4, coll_=furn)
tree = model("island_tree_02", "柠檬树", (LEMON[0], LEMON[1], 0.50), 40, scale=0.30, coll_=furn, only=["LOD0"])
if tree:
    bpy.context.view_layer.update()
    tlo, thi = world_bounds(meshes_of(tree))
    rng = random.Random(5)
    lem = model("lemon", "_lemon", (0, 0, -50), 0, coll_=furn)
    if lem:
        for i in range(22):
            a = rng.uniform(0, 6.283)
            r = rng.uniform(0.15, 0.48) * (thi.x - tlo.x) / 2
            z = rng.uniform(tlo.z + (thi.z - tlo.z) * 0.45, thi.z - 0.08)
            for o in meshes_of(lem):
                inst = bpy.data.objects.new("柠檬", o.data)
                inst.matrix_world = Matrix.Translation(((tlo.x + thi.x) / 2 + r * math.cos(a), (tlo.y + thi.y) / 2 + r * math.sin(a), z)) @ Matrix.Rotation(rng.uniform(0, 6), 4, "Z") @ Matrix.Rotation(1.4, 4, "X")
                furn.objects.link(inst)
        for o in meshes_of(lem):
            bpy.data.objects.remove(o)
        bpy.data.objects.remove(lem)
for i, (x, y) in enumerate(((RAIL_X + 0.40, 0.30), (RAIL_X + 0.42, 4.55), (RAIL_X + 0.42, 5.2), (X1 - 0.5, 5.3))):
    model("potted_plant_04", f"盆栽_{i}", (x, y, 0), random.uniform(0, 360), scale=random.uniform(2.6, 3.2), coll_=furn)

# a string of café lights: from the stair tower over the bench to an iron pole on the corner pier, and across
bulb_m = new_mat("串灯")[0]
g = G(bulb_m.node_tree)
b = g.node("ShaderNodeBsdfPrincipled", Roughness=0.1)
g.set(b.inputs["Base Color"], (0.8, 0.78, 0.7))
g.set(b.inputs["Emission Color"], (1.0, 0.62, 0.30))
g.set(b.inputs["Emission Strength"], g.math("MULTIPLY", g.attr("festoon", "VIEW_LAYER")[2], 40.0))
g.out(b.outputs[0])
K.rod("灯杆", (RAIL_X, RAIL_Y, CAP + 0.10), (RAIL_X, RAIL_Y, 2.55), 0.018, iron)
STRINGS = [((RAIL_X + 0.1, Y1 - 0.05, 2.85), (RAIL_X, RAIL_Y, 2.55), 0.32)]
BULBS = []
for si, (a, b_, sag) in enumerate(STRINGS):
    a, b_ = Vector(a), Vector(b_)
    n = int((b_ - a).length / 0.42)
    pts = []
    for i in range(n + 1):
        t = i / n
        p = a.lerp(b_, t) - Vector((0, 0, sag * 4 * t * (1 - t)))
        pts.append(p)
    for p, q in zip(pts, pts[1:]):
        K.rod("串灯_线", p, q, 0.004, iron)
    for i, p in enumerate(pts[1:-1]):
        K.rod("串灯_座", p, p - Vector((0, 0, 0.05)), 0.008, iron)
        o = sphere("串灯_泡", 0.026, p - Vector((0, 0, 0.08)), bulb_m, scale=(1, 1, 1.25), seg=12)
        BULBS.append(p - Vector((0, 0, 0.08)))
for o in list(scene.collection.objects):
    if o.name.startswith(("串灯", "灯杆", "小桌_腿")):
        K.move_to(o, furn)

# ---------------------------------------------------------------- stand-ins (her shadow, what hides her)
def P(name, size, loc):
    o = box("_" + name, size, loc, coll=proxy)
    o.name = name
    return o
P("floor", (X1 - X0, Y1 - Y0, 0.02), ((X0 + X1) / 2, (Y0 + Y1) / 2, -0.01))
P("rail_west", (X1 - X0, 0.32, CAP), ((X0 + X1) / 2, RAIL_Y, CAP / 2))
P("rail_north", (0.32, Y1 - Y0, CAP), (RAIL_X, (Y0 + Y1) / 2, CAP / 2))
P("wall_south", (0.1, Y1 - Y0, 3.4), (X1 + 0.05, (Y0 + Y1) / 2, 1.7))
P("wall_east", (X1 - X0, 0.1, 3.2), ((X0 + X1) / 2, Y1 + 0.05, 1.6))
P("bench_seat", (bhi.x - blo.x, bhi.y - blo.y, SEAT_Z), ((blo.x + bhi.x) / 2, (blo.y + bhi.y) / 2, SEAT_Z / 2))
P("bench_back", (0.06, bhi.y - blo.y, bhi.z - SEAT_Z), (blo.x + 0.05, (blo.y + bhi.y) / 2, (bhi.z + SEAT_Z) / 2))
P("desk_top", (TW, TD, 0.05), (TABLE.x, TABLE.y, DESK_Z - 0.025))
P("desk_apron", (TW - 0.08, TD - 0.08, 0.07), (TABLE.x, TABLE.y, DESK_Z - 0.08))
# What stands on the table in the pictures hides her too (her hand behind the teapot, her sleeve and her book behind
# the lantern; from the far camera the lantern is in front of her) and takes her shadow: light copies of them, and
# the table's thin legs as they are. Without these she and her things were drawn over them.
K.stand_in("dress_tea", meshes_of(tea), proxy, ratio=0.35)
K.stand_in("dress_lantern", meshes_of(lantern), proxy, ratio=0.35)
K.stand_in("desk_legs", [o for o in furn.objects if o.name.startswith("小桌_腿")], proxy)
if pot:
    plo, phi = world_bounds(meshes_of(pot))
    P("pot", (phi.x - plo.x, phi.y - plo.y, phi.z), ((plo.x + phi.x) / 2, (plo.y + phi.y) / 2, phi.z / 2))

# ---------------------------------------------------------------- her spots and the sights
marks = coll("标记")
RAIL_SPOT = Vector((0.20, 0.42, 0.0))
empty("栏杆", RAIL_SPOT, 0, marks)
empty("扶手", (RAIL_SPOT.x, RAIL_Y, CAP), 0, marks)
empty("座位", tuple(SEAT), 90, marks)
empty("书桌", tuple(things["move"] @ Vector((things["notebook"].x, things["notebook"].y, DESK_Z))), 90, marks)
# from the bench she looks out to her right, over the sea to the south-west
empty("窗", (40.0, -70.0, -8.0), 0, marks)
for k, at in sights.items():
    empty(f"景_{k}", tuple(at), 0, marks)

# ---------------------------------------------------------------- skies and lightings
def sky_info(path):
    img = bpy.data.images.load(path, check_existing=True)
    w, h = img.size
    px = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)[:, :, :3]
    lum = px @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    iy, ix = np.unravel_index(np.argmax(lum), lum.shape)
    u, v = (ix + 0.5) / w, (iy + 0.5) / h
    band = px[h // 2: h // 2 + max(1, h // 60)].mean(axis=(0, 1))
    return u, (v - 0.5) * 180.0, band


def deck_world(name, hdr, strength, sun_az, *, cap=40.0, haze_dist=3000.0, haze_k=1.0, festoon=0.0, wet=0.0, tint=(1, 1, 1), sun_elev=None):
    """A sky turned so its brightest point (its sun, or its glow) stands at sun_az degrees (0 = +X south, 90 = +Y
    east, -90 = -Y west, ±180 = -X north); its sun clamped (a sun lamp gives that light, and the app's her light);
    the air's colour for the far land taken from its horizon. Returns (world, sun direction)."""
    w = bpy.data.worlds.new(name)
    w.use_fake_user = True
    w.use_nodes = True
    nt = w.node_tree
    N, L = nt.nodes, nt.links
    bg, out = N["Background"], N["World Output"]
    path = os.path.join(K.ASSETS, "hdris", hdr)
    if not os.path.exists(path):
        K.missing.append(f"hdri {hdr}")
        bg.inputs["Color"].default_value = (0.3, 0.35, 0.45, 1)
        w["haze_color"] = (0.3, 0.35, 0.45)
        w["haze_dist"] = haze_dist
        return w, Vector((0, -1, 0.3)).normalized()
    u, elev, band = sky_info(path)
    img_az = (0.5 - u) * 360.0
    rot = img_az - sun_az
    tc, mp = N.new("ShaderNodeTexCoord"), N.new("ShaderNodeMapping")
    mp.inputs["Rotation"].default_value = (0, 0, math.radians(rot))
    env = N.new("ShaderNodeTexEnvironment")
    env.image = bpy.data.images.load(path, check_existing=True)
    L.new(tc.outputs["Generated"], mp.inputs["Vector"])
    L.new(mp.outputs["Vector"], env.inputs["Vector"])
    vm = N.new("ShaderNodeVectorMath")
    vm.operation = "MINIMUM"
    vm.inputs[1].default_value = (cap, cap, cap)
    L.new(env.outputs["Color"], vm.inputs[0])
    col = vm.outputs["Vector"]
    if tint != (1, 1, 1):
        mul = N.new("ShaderNodeMix"); mul.data_type = "RGBA"; mul.blend_type = "MULTIPLY"
        mul.inputs["Factor"].default_value = 1.0
        mul.inputs["B"].default_value = (*tint, 1)
        L.new(col, mul.inputs["A"])
        col = mul.outputs["Result"]
    L.new(col, bg.inputs["Color"])
    bg.inputs["Strength"].default_value = strength
    w["haze_color"] = tuple(float(c) * strength * haze_k * t for c, t in zip(band, tint))
    w["haze_dist"] = haze_dist
    w["festoon"] = festoon
    w["wet"] = wet
    e = math.radians(elev if sun_elev is None else sun_elev)
    a = math.radians(sun_az)
    d = Vector((math.cos(e) * math.cos(a), math.cos(e) * math.sin(a), math.sin(e)))
    print(f"[观景台] {name}: 天空转 {rot:.1f}°，太阳 方位 {sun_az}° 高 {math.degrees(e):.1f}°，霾 {tuple(round(c, 3) for c in w['haze_color'])}")
    return w, d


# where the sun stands in each: west is -90, north-west -142 (the golden sun just right of the lighthouse)
W = {}
W["dawn"] = deck_world("世界_清晨", "kloofendal_misty_morning_puresky_4k.hdr", 0.85, 105, haze_dist=1700, haze_k=0.85, sun_elev=7)
W["day"] = deck_world("世界_白天", "kloofendal_48d_partly_cloudy_puresky_4k.hdr", 1.0, -22, haze_dist=3800, haze_k=1.1)
W["golden"] = deck_world("世界_黄昏", "qwantani_sunset_puresky_4k.hdr", 0.9, -142, haze_dist=4500, haze_k=0.45)
W["blue"] = deck_world("世界_蓝调", "qwantani_dusk_2_puresky_4k.hdr", 0.30, -142, haze_dist=2600, haze_k=0.8, festoon=1.0, tint=(0.82, 0.9, 1.12))
W["night"] = deck_world("世界_夜里", "qwantani_night_puresky_4k.hdr", 0.05, 35, haze_dist=5000, haze_k=0.8, festoon=1.0, tint=(0.68, 0.82, 1.18))
W["rain"] = deck_world("世界_雨天", "kloofendal_overcast_puresky_4k.hdr", 0.75, -60, haze_dist=1000, haze_k=0.85, wet=1.0, tint=(0.92, 0.95, 1.0))
W["rainNight"] = deck_world("世界_雨夜", "kloppenheim_07_puresky_4k.hdr", 0.07, 120, haze_dist=800, haze_k=1.0, festoon=1.0, wet=1.0, tint=(0.8, 0.88, 1.1))
scene.world = W["golden"][0]


def lit(label, key, hours, exposure, ambient, phase, weather=None, lights=False):
    c = lighting(label, hours, W[key][0], exposure, ambient)
    c["id"] = key
    c["phase"] = phase
    if weather:
        c["weather"] = weather
    if lights:
        c["lights"] = 1
    return c


dawn = lit("清晨", "dawn", "5-8", -0.2, [0.30, 0.31, 0.34], "dawn")
day = lit("白天", "day", "8-17", 0.0, [0.42, 0.44, 0.48], "day")
golden = lit("黄昏", "golden", "17-18", -0.7, [0.30, 0.22, 0.17], "golden")
blue = lit("蓝调", "blue", "18-19", 0.4, [0.07, 0.07, 0.10], "blue", lights=True)
night = lit("夜里", "night", "19-5", 1.4, [0.020, 0.022, 0.032], "night", lights=True)
rain = lit("雨天", "rain", "", -0.2, [0.26, 0.27, 0.29], "day", weather="rain")
rain_night = lit("雨夜", "rainNight", "", 1.4, [0.020, 0.021, 0.026], "night", weather="rain", lights=True)


def sun(name, c, key, energy, colour, size):
    d = W[key][1]
    ob = light(name, "SUN", c, (0, 0, 10), energy, colour, size=size, aim=-d)
    # a wide glow (the sky after sunset, the rain's grey light) must not show as a disc on the sea
    if size >= 10:
        ob.visible_glossy = False
    return ob


sun("sun_dawn", dawn, "dawn", 1.6, (1.0, 0.80, 0.66), 3.0)
sun("sun_day", day, "day", 4.2, (1.0, 0.95, 0.88), 0.6)
sun("sun_golden", golden, "golden", 3.0, (1.0, 0.52, 0.26), 0.6)
sun("glow_blue", blue, "blue", 0.12, (0.85, 0.62, 0.72), 25.0)
sun("moon_night", night, "night", 0.035, (0.62, 0.72, 1.0), 0.6)
sun("sky_rain", rain, "rain", 0.45, (0.92, 0.95, 1.0), 30.0)
# the lantern on the table and the café lights warm her at night; the moon or the low sky gives a little cool fill
flame_m = emissive("lantern_flame", (1.0, 0.55, 0.22), 30.0)
for root in (lantern, lantern2):
    if not root:
        continue
    lo, hi = world_bounds(meshes_of(root))
    at = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z + (hi.z - lo.z) * 0.42))
    f = sphere("灯笼_火", 0.009, at, flame_m, scale=(1, 1, 2.0), seg=10)
    K.both(f, blue, night, rain_night)
    for c, e in ((blue, 6.0), (night, 9.0), (rain_night, 9.0)):
        K.flame_point(f"lantern_{c.name}_{root.name}", c, at + Vector((0, 0, 0.012)), e, size=0.02)
    for o in meshes_of(root):
        if "glass" in o.name.lower():
            for s in o.material_slots:
                K.shadow_through(s.material)
for c, e in ((blue, 1.6), (night, 2.4), (rain_night, 2.4)):
    for i, p in enumerate(BULBS[::4]):
        light(f"festoon_{c.name}_{i}", "POINT", c, p, e, (1.0, 0.62, 0.32), size=0.04)
light("fill_rain_night", "POINT", rain_night, (1.5, 2.5, 3.0), 6.0, (0.55, 0.62, 0.8), size=1.0)

# ---------------------------------------------------------------- cameras
# her head while she leans on the coping, looking out (the app measured it: about 0.4 m forward of where she stands)
HEAD = RAIL_SPOT + Vector((0, -0.42, 1.42))
def look(az_from_north_to_west, down=0.03):
    t = math.radians(az_from_north_to_west)
    return Vector((-math.cos(t), -math.sin(t), -down))
# beside her (you lean on the balustrade too, a little to her left, a little out over it): her face in profile on
# the right, the town ahead, the lighthouse and the sun to the left. Out over the coping, or it sees her back.
BESIDE = Vector((1.95, -0.38, 1.46))
cam1 = K.camera("并肩", tuple(BESIDE), BESIDE + look(7, 0.03), lens=26, focus=tuple(HEAD), fstop=8.0)
# from the back of the terrace: her back against the sea and the sunset
K.camera("远景", (2.70, 5.00, 1.68), Vector((2.70, 5.00, 1.68)) + Vector((-0.64, -0.77, -0.07)), lens=28, focus=(0.2, 0.4, 1.3), fstop=8.0)
# close, when she turns to talk to you: her face from out over the balustrade, the lemon tree and the town soft
# behind her
K.camera("近景", (0.95, -0.58, 1.42), HEAD + Vector((0.0, 0.0, 0.02)), lens=38, focus=HEAD, fstop=2.0)
# at the bench: her face, the table in front, the balustrade and the town behind
SEAT_HEAD = SEAT + Vector((0.05, 0, 0.72))
K.camera("长椅", (-0.15, 2.25, 1.22), SEAT_HEAD + Vector((0, 0.12, -0.22)), lens=32, focus=SEAT_HEAD, fstop=4.0)
scene.camera = cam1

K.render_settings(QUICK, name="弗洛洛的观景台")
scene["kind"] = "deck"
# the table's top lies on its frame and the tea things' stand-ins are their own shapes: her shadow on the face the
# camera sees only (see study_export.py)
scene["proxy_shadow"] = "nearest"
# her cup and her notebook lie beside a rendered tea set under a lantern: lit as the table is where they lie, not as
# she is (the light there is measured at export: study_export.py)
scene["prop_light"] = 1
scene["probe"] = "栏杆"
scene["probe_up"] = 1.25
scene["lights"] = 0
scene["light_groups"] = 3
for m in K.missing:
    print("[观景台] 缺少素材：", m)
bpy.context.view_layer.update()
path = os.path.join(OUT, "弗洛洛的观景台.blend")
bpy.ops.wm.save_as_mainfile(filepath=path)
bpy.ops.file.make_paths_relative()
bpy.ops.wm.save_mainfile()
print("saved", path)
