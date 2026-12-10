# Phrolova's bedroom: the same old house as her study (same wallpaper, wainscot, walnut window, wine velvet), with
# a gothic four-poster bed, nightstands, a wardrobe, a dressing table with an oval mirror (her writing desk here: the
# diary, the tea and the book sit where the study's poses expect them), an armchair and a gramophone by the window.
# Built from free Poly Haven assets (CC0: https://polyhaven.com/license) and shapes made here.
#
# The assets are not in the repository: download them as for the study (phrolova_study.py), into the same folder,
# plus these models: GothicBed_01, ClassicNightstand_01, GothicCabinet_01, ClassicConsole_01, ArmChair_01,
# Ottoman_01, Lantern_01, throw_pillows_01, standing_picture_frame_01, alarm_clock_01, decorative_book_set_01;
# then:
#   blender -b -P tools/blender/phrolova_bedroom.py -- <assets> [<out folder>] [--quick]
# It writes <out>/弗洛洛的卧室.blend, with one lighting per time of day (灯光_早晨 / 午后 / 傍晚 / 夜里) and one for
# when she sleeps (灯光_熄灯: the lamp out, only the night outside), for study_export.py to render:
#   blender -b <out>/弗洛洛的卧室.blend -P tools/blender/study_export.py -- --samples 256
# Her spots: 座位 / 书桌 (the dressing table, as in the study), 床 (where her hips lie on the mattress, -Y towards
# her feet), 枕头 (the middle of the pillow where her head rests), 床边 (sitting on the edge of the bed), 窗.
import bpy, math, random, sys, os
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import home_kit as K
import flowers as F
from home_kit import box, cyl, sphere, plane, rod, coll, lathe, model, snap, meshes_of, world_bounds, squash_below, principled, emissive, light, lighting, both, flame_point, split_flames, shadow_through, hdri_world, empty

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
flags = {a for a in argv if a.startswith("--")}
pos = [a for a in argv if not a.startswith("--")]
if not pos:
    sys.exit("usage: blender -b -P phrolova_bedroom.py -- <assets folder> [<out folder>] [--quick]")
OUT = os.path.abspath(pos[1] if len(pos) > 1 else os.path.dirname(os.path.abspath(pos[0])))
QUICK = "--quick" in flags
os.makedirs(OUT, exist_ok=True)
random.seed(23)

scene = K.init(pos[0], flags)
M = K.standard_materials()

# ---------------------------------------------------------------- the room
# Metres, +Y into the picture. The bed's head against the back wall on the left, the window on the right of it,
# the dressing table on the right wall, the wardrobe on the left wall near the door (where the camera stands).
LEFT_X, RIGHT_X, BACK_Y, FRONT_Y, CEIL = -2.6, 2.3, 2.0, -3.0, 3.0
WIN = (0.45, 2.00, 0.80, 2.60)
DESK_Z = 0.75
shell = K.Shell(M, LEFT_X, RIGHT_X, BACK_Y, FRONT_Y, CEIL, WIN).build()
shell.curtains(left_w=0.38, right_w=0.30)
WX = shell.WX
room = shell.coll
furn = coll("家具")
props = coll("道具")

def placeholder(name, size, loc, mat):
    """A plain box where a model would be, when its asset is missing (so the layout can still be tried)"""
    b = box(name, size, (loc[0], loc[1], size[2] / 2), mat, bevel=0.01, coll=furn)
    root = bpy.data.objects.new(name, None)
    furn.objects.link(root)
    b.parent = root
    b.location = (0, 0, size[2] / 2)
    root.location = (loc[0], loc[1], 0)
    return root

def get(pid, name, loc, yaw, size, mat, **kw):
    return model(pid, name, loc, yaw=yaw, coll_=furn, **kw) or placeholder(name, size, loc, mat)

# ---- the bed: head to the back wall, its right side at x = -0.40
bed = get("GothicBed_01", "床", (-1.25, 0.9, 0), 0, (1.7, 2.2, 1.9), M["walnut"])
snap(bed, "y+", BACK_Y)
lo, hi = world_bounds(meshes_of(bed))
bed.location.x += -0.40 - hi.x
bpy.context.view_layer.update()
BED_LO, BED_HI = world_bounds(meshes_of(bed))
BED_X = (BED_LO.x + BED_HI.x) / 2
# the top of the bedding: the highest point over the middle of the bed (not the posts, the head- or footboard)
pts = [o.matrix_world @ v.co for o in meshes_of(bed) for v in o.data.vertices]
inner = [q for q in pts if BED_LO.x + 0.25 < q.x < BED_HI.x - 0.25 and BED_LO.y + 0.45 < q.y < BED_HI.y - 0.55]
MATTRESS_Z = max((q.z for q in inner if q.z < 0.9), default=0.62)
HEAD_Y = BED_HI.y - 0.12           # the inside of the headboard
print(f"[卧室] 床 {BED_LO} – {BED_HI}，床面 {MATTRESS_Z:.3f}")
# her pillow: a plain cream linen one across the middle of the bed (the cushions that come with throw_pillows_01
# are loud zigzags that fight the room)
pillow_mat = principled("pillow_linen", (0.80, 0.76, 0.68), rough=0.85, sheen=0.35)
pillow = box("枕头_家具", (0.68, 0.40, 0.15), (BED_X, HEAD_Y - 0.25, MATTRESS_Z + 0.065), pillow_mat, bevel=0.06, coll=furn)
sub = pillow.modifiers.new("soft", "SUBSURF")
sub.levels = sub.render_levels = 2

# ---- nightstands either side of the head, a lamp on the window side, books and a clock
NS = []
for side, x in (("左", BED_LO.x - 0.30), ("右", BED_HI.x + 0.30)):
    ns = get("ClassicNightstand_01", f"床头柜_{side}", (x, BACK_Y - 0.25, 0), 0, (0.5, 0.42, 0.62), M["walnut"])
    snap(ns, "y+", BACK_Y)
    nlo, nhi = world_bounds(meshes_of(ns))
    if side == "左" and nlo.x < LEFT_X + 0.02:
        ns.location.x += LEFT_X + 0.02 - nlo.x
    if side == "右":
        ns.location.x += BED_HI.x + 0.05 - nlo.x
    bpy.context.view_layer.update()
    NS.append(world_bounds(meshes_of(ns)))
(NL_LO, NL_HI), (NR_LO, NR_HI) = NS
NR_TOP = NR_HI.z
lamp = model("vintage_oil_lamp", "床头灯", ((NR_LO.x + NR_HI.x) / 2 + 0.04, (NR_LO.y + NR_HI.y) / 2 + 0.03, NR_TOP), yaw=20, scale=0.65, coll_=furn)
if lamp:
    for o in meshes_of(lamp):
        for s in o.material_slots:
            if s.material and "glass" in s.material.name.lower():
                shadow_through(s.material)
model("alarm_clock_01", "闹钟", ((NR_LO.x + NR_HI.x) / 2 - 0.12, (NR_LO.y + NR_HI.y) / 2 - 0.08, NR_TOP), yaw=-25, coll_=furn)
model("decorative_book_set_01", "床头书", ((NL_LO.x + NL_HI.x) / 2, (NL_LO.y + NL_HI.y) / 2, NL_HI.z), yaw=10, scale=0.8, coll_=furn)
vase = model("ceramic_vase_03", "花瓶", ((NL_LO.x + NL_HI.x) / 2 + 0.12, (NL_LO.y + NL_HI.y) / 2 + 0.05, NL_HI.z), yaw=0, scale=0.55, coll_=furn)

def lily(base, height, lean, turn):
    """Red spider lilies (her flower): curled petals round long stamens, on bare stems"""
    tip = base + Vector((math.cos(turn) * lean, math.sin(turn) * lean, height))
    rod("lily_stem", base, tip, 0.0025, M["stem"], verts=6)
    for k in range(6):
        a = turn + k * math.pi / 3 + random.uniform(-0.2, 0.2)
        d = Vector((math.cos(a), math.sin(a), 0.0))
        p1 = tip + d * 0.012 + Vector((0, 0, 0.004))
        p2 = tip + d * 0.035 + Vector((0, 0, -0.006))
        rod("lily_petal", tip, p1, 0.004, M["flower"], verts=5)
        rod("lily_petal", p1, p2, 0.003, M["flower"], verts=5)
        rod("lily_stamen", tip, tip + d * 0.05 + Vector((0, 0, 0.035)), 0.0007, M["flower"], verts=4)

if vase:
    vlo, vhi = world_bounds(meshes_of(vase))
    for k in range(4):
        lily(Vector(((vlo.x + vhi.x) / 2, (vlo.y + vhi.y) / 2, vhi.z - 0.03)), random.uniform(0.13, 0.22), random.uniform(0.02, 0.07), random.uniform(0, 2 * math.pi))

# ---- the wardrobe on the left wall, near the door; a picture over the bed
get("GothicCabinet_01", "衣柜", (LEFT_X + 0.35, -1.85, 0), 90, (0.6, 1.3, 2.1), M["walnut"])
snap(furn.objects.get("衣柜") or bpy.data.objects.get("衣柜"), "x-", LEFT_X)
snap(model("fancy_picture_frame_01", "画_床头", (BED_X, BACK_Y - 0.05, 2.15), yaw=0, coll_=furn, floor=False), "y+", BACK_Y)

# ---- the dressing table on the right wall: her desk here, at the study desk's height, an oval mirror above it
VAN_Y = -0.75
van = get("ClassicConsole_01", "梳妆台", (RIGHT_X - 0.25, VAN_Y, 0), -90, (0.42, 1.1, DESK_Z), M["walnut"])
snap(van, "x+", RIGHT_X)
vlo, vhi = world_bounds(meshes_of(van))
if abs(vhi.z - DESK_Z) > 0.01:
    if vhi.z > DESK_Z:
        squash_below(van, cut=vhi.z * 0.7, drop=vhi.z - DESK_Z)
    else:
        van.scale.z *= DESK_Z / vhi.z
    bpy.context.view_layer.update()
VAN_LO, VAN_HI = world_bounds(meshes_of(van))
print(f"[卧室] 梳妆台 {VAN_LO} – {VAN_HI}")
snap(model("ornate_mirror_01", "梳妆镜", (RIGHT_X - 0.03, VAN_Y, 1.30), yaw=-90, scale=0.85, coll_=furn, floor=False), "x+", RIGHT_X)
# her seat: the study's distance from the desk's front edge (31 cm), facing the mirror (+X)
SEAT = Vector((VAN_LO.x - 0.314, VAN_Y + 0.02, 0.0))
stool = get("Ottoman_01", "梳妆凳", (SEAT.x + 0.04, SEAT.y, 0), 90, (0.45, 0.45, 0.45), M["velvet"])
slo, shi = world_bounds(meshes_of(stool))
# the seated poses are made for the study's chair (seat 46 cm under a 75 cm desk): squash the ottoman to that and
# to a stool's footprint, so her thighs clear the dressing table
fz = 0.46 / max(shi.z, 1e-3)
fxy = min(1.0, 0.52 / max(shi.x - slo.x, shi.y - slo.y, 1e-3))
stool.scale = (stool.scale.x * fxy, stool.scale.y * fxy, stool.scale.z * fz)
bpy.context.view_layer.update()
slo, shi = world_bounds(meshes_of(stool))
SEAT_Z = shi.z
print(f"[卧室] 凳面 {SEAT_Z:.3f}")
# her score (a notebook of staves she revises at night), ink, pen, cup and book where the study's poses expect them
things = K.desk_set(DESK_Z, (SEAT.x, SEAT.y), 90, props, furn, M, page="score")
at = K.seat_frame((SEAT.x, SEAT.y), 90)
model("standing_picture_frame_01", "相框", at(0.777, -0.63, DESK_Z), yaw=-90 - 20, scale=0.8, coll_=furn)
# white wild flowers in a bud vase in front of the mirror's left side, and her wooden comb by her right hand: drawn
# live (the app shows one bunch a day, she touches them, she combs her hair)
F.daisies("花_雏菊", at(0.707, -0.27, DESK_Z), props)
F.gypsophila("花_满天星", at(0.707, -0.27, DESK_Z), props)
F.comb("梳子", at(0.407, 0.52, DESK_Z + 0.0001), 90 + 25, props)
candles = model("brass_candleholders", "烛台", at(0.66, 0.40, DESK_Z), yaw=-90, scale=0.8, coll_=furn, only=["candleholder_01"])

# ---- by the window: an armchair turned to the room, a gramophone on a small table beside it
get("ArmChair_01", "扶手椅", (1.45, 0.95, 0), -40, (0.8, 0.8, 1.0), M["velvet"])
tbl = get("side_table_tall_01", "唱片机桌", (2.0, 1.55, 0), 15, (0.45, 0.45, 0.76), M["walnut"])
tlo, thi = world_bounds(meshes_of(tbl))

def gramophone(base):
    """A walnut box, a turntable with a black record, a tone arm, and a brass horn flaring up and back"""
    parts = [box("gram_box", (0.30, 0.30, 0.12), base + Vector((0, 0, 0.06)), M["walnut_dark"], bevel=0.008, coll=furn)]
    parts.append(cyl("gram_platter", 0.125, 0.008, base + Vector((0, 0, 0.124)), principled("felt", (0.06, 0.02, 0.02), 0.9), coll=furn))
    parts.append(cyl("gram_record", 0.12, 0.004, base + Vector((0, 0, 0.130)), principled("shellac", (0.01, 0.01, 0.01), 0.18, coat=0.6), coll=furn))
    parts.append(cyl("gram_label", 0.035, 0.001, base + Vector((0, 0, 0.1325)), principled("label", (0.35, 0.03, 0.04), 0.6), coll=furn))
    parts.append(cyl("gram_crank", 0.006, 0.08, base + Vector((0.18, 0, 0.07)), M["brass"], rot=(0, math.pi / 2, 0), verts=8, coll=furn))
    arm0 = base + Vector((0.11, 0.11, 0.135))
    parts.append(rod("gram_arm", arm0, arm0 + Vector((-0.06, -0.12, 0.0)), 0.006, M["brass"], verts=8))
    neck = arm0 + Vector((0.0, 0.0, 0.06))
    parts.append(rod("gram_neck", arm0, neck, 0.009, M["brass"], verts=10))
    # the horn: a lathe along its own Z, turned to point up and back
    prof = [(0.0, 0.012), (0.05, 0.014), (0.12, 0.02), (0.20, 0.035), (0.27, 0.065), (0.32, 0.11), (0.345, 0.15), (0.35, 0.16)]
    horn = lathe("gram_horn", prof, (0, 0, 0), principled("horn_brass", (0.80, 0.52, 0.22), 0.3, metal=1.0), coll_=furn)
    horn.matrix_world = Matrix.Translation(neck) @ Matrix.Rotation(math.radians(-50), 4, "X") @ Matrix.Rotation(math.radians(-30), 4, "Z").to_4x4()
    sol = horn.modifiers.new("sol", "SOLIDIFY"); sol.thickness = 0.002
    parts.append(horn)
    return parts

gramophone(Vector(((tlo.x + thi.x) / 2, (tlo.y + thi.y) / 2, thi.z)))
# the window sill: a candle (lit at night)
model("wooden_candlestick", "窗台蜡烛", (WX - 0.50, BACK_Y + 0.08, WIN[2] + 0.005), yaw=0, coll_=furn)

# ---- the rug under the bed's foot, a lantern on the floor by the wardrobe
rug = box("rug", (2.2, 2.6, 0.012), (BED_X + 0.2, BED_LO.y + 0.5, 0.006), M["rug"], bevel=0.004, coll=room)
model("Lantern_01", "提灯", (LEFT_X + 0.45, -0.95, 0), yaw=30, scale=1.0, coll_=furn)

# ---------------------------------------------------------------- stand-ins: hide her where furniture is in front
proxy = coll("替身")
P = lambda name, size, loc: box(name, size, loc, None, coll=proxy)
W, D = RIGHT_X - LEFT_X, BACK_Y - FRONT_Y
P("floor", (W, D, 0.02), ((LEFT_X + RIGHT_X) / 2, (FRONT_Y + BACK_Y) / 2, -0.01))
P("rug", (2.2, 2.6, 0.012), (BED_X + 0.2, BED_LO.y + 0.5, 0.006))
# the bed: the bedding as one slab to its top, the headboard behind it
P("bed_mattress", (BED_HI.x - BED_LO.x - 0.12, BED_HI.y - BED_LO.y - 0.22, MATTRESS_Z), (BED_X, (BED_LO.y + BED_HI.y) / 2 - 0.02, MATTRESS_Z / 2))
P("bed_head", (BED_HI.x - BED_LO.x, 0.10, BED_HI.z), (BED_X, BED_HI.y - 0.05, BED_HI.z / 2))
# the footboard, so it hides her feet from the door the way it does in the pictures (only to its top rail: the
# posts above it are thin spires, and a box for them hides a strip of her where the picture shows the bed)
foot = [q for q in pts if q.y < BED_LO.y + 0.12]
FOOT_Z = max((q.z for q in foot if BED_LO.x + 0.15 < q.x < BED_HI.x - 0.15), default=MATTRESS_Z + 0.25)
P("bed_foot", (BED_HI.x - BED_LO.x, 0.08, FOOT_Z), (BED_X, BED_LO.y + 0.05, FOOT_Z / 2))
print(f"[卧室] 床尾板 {FOOT_Z:.3f}")
for n, (a, b) in (("nightstand_l", (NL_LO, NL_HI)), ("nightstand_r", (NR_LO, NR_HI))):
    P(n, tuple(b - a), tuple((a + b) / 2))
# the mirror's glass, for her reflection (drawn live in it by the app): the mirror's own glass when its material
# says so, else an oval inside its frame, a little in front of the wall
mirror = furn.objects.get("梳妆镜") or bpy.data.objects.get("梳妆镜")
MIR_LO = MIR_HI = None


def glass_by_metal(root, facing, cut=0.5, smooth=0.15):
    """The faces of a mirror that are its silvered glass, as one world-space mesh: metal by its metallic map, near
    mirror-smooth by its roughness map (a gilded frame is metal too, but rough), and facing the room. None when its
    material has no metallic map (ornate_mirror_01: one material, the glass told apart by its maps)"""
    import bmesh
    import numpy as np
    keep = bmesh.new()
    for o in meshes_of(root):
        for slot_i, sl in enumerate(o.material_slots):
            m = sl.material
            imgs = [n.image for n in (m.node_tree.nodes if m and m.use_nodes else []) if n.type == "TEX_IMAGE" and n.image]
            img = next((i for i in imgs if "metal" in i.name.lower()), None)
            if img is None:
                continue

            def channel(i):
                px = np.empty(i.size[0] * i.size[1] * i.channels, dtype=np.float32)
                i.pixels.foreach_get(px)
                return px[0::i.channels].reshape(i.size[1], i.size[0])

            metal = channel(img)
            rimg = next((i for i in imgs if "rough" in i.name.lower()), None)
            rough = channel(rimg) if rimg else None
            bm = bmesh.new()
            bm.from_mesh(o.data)
            bm.transform(o.matrix_world)
            bm.normal_update()
            uv = bm.loops.layers.uv.active
            gone = []
            for f in bm.faces:
                c = sum((l[uv].uv for l in f.loops), Vector((0, 0))) / len(f.loops)
                at = lambda a: a[int(c.y % 1 * (a.shape[0] - 1)), int(c.x % 1 * (a.shape[1] - 1))]
                shiny = rough is None or at(rough) < smooth
                if f.material_index != slot_i or at(metal) < cut or not shiny or f.normal.dot(facing) < 0.9:
                    gone.append(f)
            bmesh.ops.delete(bm, geom=gone, context="FACES")
            if bm.faces:
                me = bpy.data.meshes.new("tmp")
                bm.to_mesh(me)
                keep.from_mesh(me)
                bpy.data.meshes.remove(me)
            bm.free()
    if not keep.faces:
        keep.free()
        return None
    for v in keep.verts:
        v.co += facing * 0.003  # a hair in front of the silvering
    me = bpy.data.meshes.new("镜面")
    keep.to_mesh(me)
    keep.free()
    return me


if mirror:
    glassy = lambda o: any(sl.material and any(w in sl.material.name.lower() for w in ("mirror_glass", "glass", "reflect")) for sl in o.material_slots)
    glass = [o for o in meshes_of(mirror) if glassy(o)]
    how = "镜子自己的玻璃"
    if glass:
        for g in glass:
            c = g.copy()
            c.data = g.data.copy()
            c.parent = None
            c.matrix_world = g.matrix_world.copy()
            c.name = "镜面"
            proxy.objects.link(c)
    else:
        me = glass_by_metal(mirror, Vector((-1, 0, 0)))
        how = "金属贴图里的镜面"
        if me is None:
            mlo, mhi = world_bounds(meshes_of(mirror))
            me = bpy.data.meshes.new("镜面")
            cy, cz = (mlo.y + mhi.y) / 2, (mlo.z + mhi.z) / 2
            ry, rz = (mhi.y - mlo.y) * 0.36, (mhi.z - mlo.z) * 0.36
            ring = [(mlo.x - 0.006, cy + ry * math.cos(2 * math.pi * k / 48), cz + rz * math.sin(2 * math.pi * k / 48)) for k in range(48)]
            me.from_pydata([(mlo.x - 0.006, cy, cz)] + ring, [], [(0, 1 + k, 1 + (k + 1) % 48) for k in range(48)])
            how = "椭圆"
        proxy.objects.link(bpy.data.objects.new("镜面", me))
    bpy.context.view_layer.update()
    MIR_LO, MIR_HI = world_bounds([o for o in proxy.objects if o.name.startswith("镜面")])
    print(f"[卧室] 镜面：{how} {MIR_LO} – {MIR_HI}")
# the dressing table: its top, front apron and legs; the stool's cushion; the wall behind
P("desk_top", (VAN_HI.x - VAN_LO.x, VAN_HI.y - VAN_LO.y, 0.05), ((VAN_LO.x + VAN_HI.x) / 2, (VAN_LO.y + VAN_HI.y) / 2, DESK_Z - 0.025))
P("desk_apron", (0.03, VAN_HI.y - VAN_LO.y - 0.08, 0.12), (VAN_LO.x + 0.03, (VAN_LO.y + VAN_HI.y) / 2, DESK_Z - 0.11))
for i, yy in enumerate((VAN_LO.y + 0.045, VAN_HI.y - 0.045)):
    P(f"desk_leg{i}", (0.05, 0.05, DESK_Z - 0.05), (VAN_LO.x + 0.045, yy, (DESK_Z - 0.05) / 2))
P("stool", (shi.x - slo.x, shi.y - slo.y, SEAT_Z), ((slo.x + shi.x) / 2, (slo.y + shi.y) / 2, SEAT_Z / 2))
P("wall_right", (0.05, D, CEIL), (RIGHT_X + 0.025, (FRONT_Y + BACK_Y) / 2, CEIL / 2))
P("wall_back", (W, 0.05, CEIL), ((LEFT_X + RIGHT_X) / 2, BACK_Y + 0.025, CEIL / 2))

# ---------------------------------------------------------------- her spots
marks = coll("标记")
empty("座位", (SEAT.x, SEAT.y, SEAT_Z), 90, marks)
empty("书桌", tuple(things["move"] @ Vector((things["notebook"].x, things["notebook"].y, DESK_Z))), 0, marks)
empty("窗", (WX, BACK_Y + shell.T / 2, (WIN[2] + WIN[3]) / 2), 0, marks)
# lying on her back: hips 95 cm from the headboard, on the bedding, her feet towards the foot of the bed (-Y)
empty("床", (BED_X, HEAD_Y - 0.95, MATTRESS_Z), 0, marks)
empty("枕头", (BED_X, HEAD_Y - 0.22, MATTRESS_Z + 0.10), 0, marks)
# sitting on the edge of the bed on the window side, facing the window wall's armchair
empty("床边", (BED_HI.x - 0.20, (BED_LO.y + BED_HI.y) / 2 - 0.15, MATTRESS_Z), 90, marks)

# ---------------------------------------------------------------- skies and lightings
sky = shell.sky_rot
worlds = {
    "day": hdri_world("世界_白天", "vignaioli_4k.hdr", 1.0, 0.7, sky(0.47)),
    "dusk": hdri_world("世界_傍晚", "vignaioli_4k.hdr", 0.30, 0.20, sky(0.47), tint=(1.0, 0.52, 0.36)),
    "night": hdri_world("世界_夜里", "vignaioli_night_4k.hdr", 0.28, 0.3, sky(0.53)),
    "dark": hdri_world("世界_熄灯", "vignaioli_night_4k.hdr", 0.30, 0.30, sky(0.53), tint=(0.70, 0.80, 1.0)),
}
scene.world = worlds["night"]
morning = lighting("早晨", "6-10", worlds["day"], 1.0, [0.35, 0.37, 0.40])
noon = lighting("午后", "10-17", worlds["day"], 1.0, [0.42, 0.42, 0.40])
dusk = lighting("傍晚", "17-19", worlds["dusk"], 0.9, [0.16, 0.10, 0.09])
night = lighting("夜里", "19-6", worlds["night"], 0.9, [0.035, 0.035, 0.05])
dark = lighting("熄灯", "", worlds["dark"], 1.6, [0.030, 0.034, 0.055])
dark["when"] = "asleep"

# sun through the window: from the right and low in the morning (onto the bed), high after noon, level at dusk
light("sun_morning", "SUN", morning, (WX, BACK_Y + 2, 3), 4.0, (1.0, 0.80, 0.60), size=1.0, aim=(-0.50, -0.82, -0.28))
light("sun_noon", "SUN", noon, (WX, BACK_Y + 2, 3), 3.0, (1.0, 0.94, 0.86), size=1.0, aim=(0.25, -0.72, -0.64))
light("sun_dusk", "SUN", dusk, (WX, BACK_Y + 2, 3), 2.6, (1.0, 0.42, 0.18), size=1.2, aim=(-0.62, -0.78, -0.08))
shell.window_light("window_morning", morning, 260, (0.82, 0.89, 1.0))
shell.window_light("window_noon", noon, 380, (0.95, 0.97, 1.0))
shell.window_light("window_dusk", dusk, 45, (1.0, 0.62, 0.52))
shell.window_light("window_night", night, 14, (0.45, 0.58, 1.0))
shell.window_light("window_dark", dark, 30, (0.42, 0.55, 1.0))

# the bedside lamp: lit at dusk and at night, out when she sleeps
if lamp:
    flame = next((o for o in meshes_of(lamp) if "flame" in o.name.lower()), None)
    lo, hi = world_bounds([flame]) if flame else world_bounds(meshes_of(lamp))
    at_f = (lo + hi) / 2 if flame else Vector(((NR_LO.x + NR_HI.x) / 2, (NR_LO.y + NR_HI.y) / 2, NR_TOP + 0.28))
    flame_point("lamp_night", night, at_f + Vector((0, 0, 0.01)), 30.0)
    flame_point("lamp_dusk", dusk, at_f + Vector((0, 0, 0.01)), 14.0)
    if flame:
        mw = flame.matrix_world.copy()
        flame.parent = None
        flame.matrix_world = mw
        both(flame, night, dusk)
# candles on the dressing table and the sill: night only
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
            flame_point("candle_night", night, (lo + hi) / 2 + Vector((0, 0, 0.03)), 3.0, size=0.04)
            both(f, night)
    else:
        lo, hi = world_bounds(meshes_of(root))
        tip = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, hi.z))
        f = sphere("candle_flame", 0.006, tip + Vector((0, 0, 0.012)), emissive("flame_glow", (1.0, 0.58, 0.22), 30.0), scale=(1, 1, 2.2), seg=12)
        both(f, night)
        flame_point("candle_night", night, tip + Vector((0, 0, 0.02)), 1.2, size=0.01)
# a dim warm fill from the front (lamplight thrown round the room) so the corners are not black at night
light("fill_night", "POINT", night, (0.3, -1.6, 2.4), 10.0, (1.0, 0.62, 0.38), size=0.5)
# moonlight on the bed when the lamp is out: a cool, weak beam through the window
light("moon_dark", "SUN", dark, (WX, BACK_Y + 2, 3), 0.7, (0.55, 0.65, 1.0), size=0.6, aim=(-0.55, -0.75, -0.38))
# and a faint cool bounce from the room's front, so the far side of her face is not black
light("moon_fill", "POINT", dark, (0.3, -1.6, 2.4), 3.0, (0.55, 0.65, 1.0), size=0.8)

both(shell.glass_dry, morning, noon, dusk)
both(shell.glass_rain, night, dark)
for r in shell.rain:
    both(r, night, dark)

# ---------------------------------------------------------------- cameras
HIPS = Vector((BED_X, HEAD_Y - 0.95, MATTRESS_Z))
PILLOW = Vector((BED_X, HEAD_Y - 0.22, MATTRESS_Z + 0.12))
# from the door: the bed, the window and the dressing table all in the picture
door = K.camera("门口", (0.55, -2.75, 1.50), (-0.35, 0.95, 0.85), lens=24, focus=(BED_X + 0.4, 0.3, 0.8), fstop=4.0)
# beside the bed: her face on the pillow, close
K.camera("床头", (0.45, HIPS.y + 0.35, 1.22), PILLOW + Vector((0.05, -0.30, -0.02)), lens=32, focus=PILLOW, fstop=2.8)
# at the dressing table: over her left shoulder, her face in the mirror (where the app draws her reflection)
MIR = Vector(((MIR_LO.x + MIR_HI.x) / 2, (MIR_LO.y + MIR_HI.y) / 2, (MIR_LO.z + MIR_HI.z) / 2)) if MIR_LO else Vector((RIGHT_X, VAN_Y, 1.4))
HEAD = Vector((SEAT.x, SEAT.y, SEAT_Z + 0.68))
K.camera("梳妆台前", (SEAT.x - 0.95, SEAT.y + 0.22, 1.40), HEAD.lerp(MIR, 0.55) + Vector((0, 0, -0.05)), lens=30, focus=HEAD, fstop=4.0)
scene.camera = door

K.render_settings(QUICK, name="弗洛洛的卧室")
scene["kind"] = "bedroom"
for m in K.missing:
    print("[卧室] 缺少素材：", m)
bpy.context.view_layer.update()
path = os.path.join(OUT, "弗洛洛的卧室.blend")
bpy.ops.wm.save_as_mainfile(filepath=path)
bpy.ops.file.make_paths_relative()
bpy.ops.wm.save_mainfile()
print("saved", path)
