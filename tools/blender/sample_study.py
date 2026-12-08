# A small night-time study, made from code (no downloaded assets), to try the study (书房) pipeline end to end:
# it follows the names study_export.py looks for (座位 / 书桌 / 窗 empties, 灯光_夜里, 道具, 替身 on the furniture
# she sits at). It is a test room, not the finished one.
#   blender -b -P tools/blender/sample_study.py -- <folder>         (writes <folder>/书房小样.blend)
#   blender -b <folder>/书房小样.blend -P tools/blender/study_export.py -- --samples 128
import bpy, bmesh, math, random, sys, os
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = os.path.abspath(argv[0] if argv else os.getcwd())
os.makedirs(OUT, exist_ok=True)
random.seed(7)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# ---------------------------------------------------------------- helpers
def node_mat(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    return m, nt, bsdf

def principled(name, color, rough=0.5, metal=0.0, emit=None, emit_strength=0.0, alpha=1.0, sss=0.0, coat=0.0, sheen=0.0):
    m, nt, b = node_mat(name)
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit is not None:
        b.inputs["Emission Color"].default_value = (*emit, 1)
        b.inputs["Emission Strength"].default_value = emit_strength
    if sss:
        b.inputs["Subsurface Weight"].default_value = sss
    if coat:
        b.inputs["Coat Weight"].default_value = coat
    if sheen:
        b.inputs["Sheen Weight"].default_value = sheen
    if alpha < 1:
        b.inputs["Alpha"].default_value = alpha
    return m

def box(name, size, loc, mat=None, rot=(0, 0, 0), bevel=0.0):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co = Vector((v.co.x * size[0], v.co.y * size[1], v.co.z * size[2]))
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    ob.location = loc
    ob.rotation_euler = rot
    if mat:
        ob.data.materials.append(mat)
    if bevel > 0:
        md = ob.modifiers.new("bevel", "BEVEL")
        md.width = bevel
        md.segments = 2
        md.limit_method = "ANGLE"
    return ob

def cyl(name, r, h, loc, mat=None, rot=(0, 0, 0), verts=32, r2=None, cap=True):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=cap, cap_tris=False, segments=verts, radius1=r, radius2=r if r2 is None else r2, depth=h)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    ob.location = loc
    ob.rotation_euler = rot
    for p in ob.data.polygons:
        p.use_smooth = True
    if mat:
        ob.data.materials.append(mat)
    return ob

def sphere(name, r, loc, mat=None, scale=(1, 1, 1), seg=24):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=seg // 2, radius=r)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    ob.location = loc
    ob.scale = scale
    for p in ob.data.polygons:
        p.use_smooth = True
    if mat:
        ob.data.materials.append(mat)
    return ob

def plane(name, sx, sy, loc, mat=None, rot=(0, 0, 0)):
    return box(name, (sx, sy, 0.0005), loc, mat, rot)

def make_pen(name, loc, rot=(0, 0, 0), seg=32):
    """A pen turned on a lathe along its local Z, its point at -Z: a steel point, a dark grey grip, gold rings, a black
    lacquer barrel with a rounded end, and a gold clip down its back half; one object, several materials"""
    mats = {
        "tip": principled("pen_tip", (0.75, 0.75, 0.78), 0.18, metal=1.0),
        "grip": principled("pen_grip", (0.045, 0.045, 0.05), 0.6),
        "gold": principled("pen_gold", (0.86, 0.62, 0.28), 0.22, metal=1.0),
        "barrel": principled("pen_barrel", (0.012, 0.012, 0.015), 0.08, coat=0.6),
    }
    order = list(mats)
    L = 0.14
    # (distance from the point, radius, what the band up to here is made of); a step is two stations at one height
    prof = [
        (0.0000, 0.0004, "tip"), (0.0012, 0.0008, "tip"), (0.0050, 0.0021, "tip"), (0.0100, 0.0033, "tip"),
        (0.0100, 0.0036, "grip"), (0.0150, 0.0038, "grip"), (0.0240, 0.0036, "grip"), (0.0330, 0.0039, "grip"),
        (0.0340, 0.0040, "grip"),
        (0.0340, 0.0045, "gold"), (0.0380, 0.0045, "gold"),
        (0.0380, 0.0043, "barrel"), (0.0700, 0.0045, "barrel"), (0.1240, 0.0044, "barrel"),
        (0.1240, 0.0046, "gold"), (0.1275, 0.0046, "gold"),
        (0.1275, 0.0043, "barrel"), (0.1330, 0.0040, "barrel"), (0.1370, 0.0030, "barrel"), (0.1392, 0.0014, "barrel"),
    ]
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    rings = []
    for z, r, _ in prof:
        rings.append([bm.verts.new((r * math.cos(2 * math.pi * k / seg), r * math.sin(2 * math.pi * k / seg), z - L / 2)) for k in range(seg)])
    faces = []
    for i in range(1, len(rings)):
        a, b = rings[i - 1], rings[i]
        for k in range(seg):
            f = bm.faces.new((a[k], a[(k + 1) % seg], b[(k + 1) % seg], b[k]))
            f.material_index = order.index(prof[i][2])
    # the point and the end, closed with a fan
    for ring, z, mat, flip in ((rings[0], -L / 2 - 0.0002, "tip", True), (rings[-1], L / 2, "barrel", False)):
        c = bm.verts.new((0, 0, z))
        for k in range(seg):
            vs = (ring[k], c, ring[(k + 1) % seg]) if flip else (ring[(k + 1) % seg], c, ring[k])
            bm.faces.new(vs).material_index = order.index(mat)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    # the clip: a thin strip standing off the barrel, a ball at its lower end, a bridge to the barrel at the top
    def clip_box(z0, z1, r0, r1, w):
        vs = [bm.verts.new((x, y, z)) for z in (z0, z1) for y in (r0, r1) for x in (-w / 2, w / 2)]
        idx = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
        for q in idx:
            bm.faces.new([vs[i] for i in q]).material_index = order.index("gold")
    clip_box(0.093 - L / 2, 0.1335 - L / 2, 0.0050, 0.0059, 0.0026)
    clip_box(0.1295 - L / 2, 0.1335 - L / 2, 0.0040, 0.0051, 0.0026)
    ball = bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=8, radius=0.0011)
    for v in ball["verts"]:
        v.co += Vector((0, 0.0058, 0.094 - L / 2))
    for f in {f for v in ball["verts"] for f in v.link_faces}:
        f.material_index = order.index("gold")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    for m in order:
        ob.data.materials.append(mats[m])
    for p in ob.data.polygons:
        p.use_smooth = True
    me.set_sharp_from_angle(angle=math.radians(40))
    ob.location = loc
    ob.rotation_euler = rot
    return ob

# ---------------------------------------------------------------- materials
def wood_mat(name, c1, c2, scale=6.0, planks=False, rough=0.45):
    m, nt, b = node_mat(name)
    N, L = nt.nodes, nt.links
    tc = N.new("ShaderNodeTexCoord")
    mp = N.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (1, 18 if not planks else 1, 1)
    L.new(tc.outputs["Object"], mp.inputs["Vector"])
    noise = N.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 3.0
    noise.inputs["Detail"].default_value = 6
    wave = N.new("ShaderNodeTexWave")
    wave.inputs["Scale"].default_value = scale
    wave.inputs["Distortion"].default_value = 6.0
    wave.inputs["Detail"].default_value = 3
    wave.bands_direction = "Y"
    L.new(mp.outputs["Vector"], wave.inputs["Vector"])
    L.new(mp.outputs["Vector"], noise.inputs["Vector"])
    ramp = N.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (*c1, 1)
    ramp.color_ramp.elements[1].color = (*c2, 1)
    mix = N.new("ShaderNodeMix")
    mix.data_type = "FLOAT"
    mix.inputs["Factor"].default_value = 0.35
    L.new(wave.outputs["Fac"], mix.inputs["A"])
    L.new(noise.outputs["Fac"], mix.inputs["B"])
    L.new(mix.outputs["Result"], ramp.inputs["Fac"])
    col = ramp.outputs["Color"]
    if planks:
        brick = N.new("ShaderNodeTexBrick")
        brick.inputs["Scale"].default_value = 1.0
        brick.inputs["Brick Width"].default_value = 1.6
        brick.inputs["Row Height"].default_value = 0.16
        brick.inputs["Mortar Size"].default_value = 0.004
        brick.inputs["Color1"].default_value = (1, 1, 1, 1)
        brick.inputs["Color2"].default_value = (0.72, 0.72, 0.72, 1)
        brick.inputs["Mortar"].default_value = (0.08, 0.08, 0.08, 1)
        brick.offset = 0.37
        L.new(tc.outputs["Object"], brick.inputs["Vector"])
        mul = N.new("ShaderNodeMix")
        mul.data_type = "RGBA"
        mul.blend_type = "MULTIPLY"
        mul.inputs["Factor"].default_value = 1.0
        L.new(col, mul.inputs["A"])
        L.new(brick.outputs["Color"], mul.inputs["B"])
        col = mul.outputs["Result"]
        bump = N.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.25
        L.new(brick.outputs["Fac"], bump.inputs["Height"])
        L.new(bump.outputs["Normal"], b.inputs["Normal"])
    L.new(col, b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = rough
    b.inputs["Coat Weight"].default_value = 0.15
    return m

def plaster_mat(name, color):
    m, nt, b = node_mat(name)
    N, L = nt.nodes, nt.links
    noise = N.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 40
    noise.inputs["Detail"].default_value = 8
    bump = N.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.05
    L.new(noise.outputs["Fac"], bump.inputs["Height"])
    L.new(bump.outputs["Normal"], b.inputs["Normal"])
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = 0.85
    return m

def paper_mat(name, lines="ruled"):
    m, nt, b = node_mat(name)
    N, L = nt.nodes, nt.links
    tc = N.new("ShaderNodeTexCoord")
    sep = N.new("ShaderNodeSeparateXYZ")
    L.new(tc.outputs["Object"], sep.inputs["Vector"])
    # stripes along local Y: ruled lines, or staff lines in groups of five
    mathA = N.new("ShaderNodeMath"); mathA.operation = "MULTIPLY"; mathA.inputs[1].default_value = 160 if lines == "ruled" else 260
    L.new(sep.outputs["Y"], mathA.inputs[0])
    frac = N.new("ShaderNodeMath"); frac.operation = "FRACT"
    L.new(mathA.outputs[0], frac.inputs[0])
    lt = N.new("ShaderNodeMath"); lt.operation = "LESS_THAN"; lt.inputs[1].default_value = 0.08
    L.new(frac.outputs[0], lt.inputs[0])
    fac = lt.outputs[0]
    if lines == "staff":
        grp = N.new("ShaderNodeMath"); grp.operation = "MULTIPLY"; grp.inputs[1].default_value = 260 / 9.0
        L.new(sep.outputs["Y"], grp.inputs[0])
        gf = N.new("ShaderNodeMath"); gf.operation = "FRACT"
        L.new(grp.outputs[0], gf.inputs[0])
        gl = N.new("ShaderNodeMath"); gl.operation = "LESS_THAN"; gl.inputs[1].default_value = 5.2 / 9.0
        L.new(gf.outputs[0], gl.inputs[0])
        both = N.new("ShaderNodeMath"); both.operation = "MULTIPLY"
        L.new(fac, both.inputs[0]); L.new(gl.outputs[0], both.inputs[1])
        fac = both.outputs[0]
    mix = N.new("ShaderNodeMix"); mix.data_type = "RGBA"
    mix.inputs["A"].default_value = (0.86, 0.83, 0.76, 1)
    mix.inputs["B"].default_value = (0.35, 0.38, 0.5, 1) if lines == "ruled" else (0.15, 0.14, 0.14, 1)
    L.new(fac, mix.inputs["Factor"])
    L.new(mix.outputs["Result"], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.9
    b.inputs["Subsurface Weight"].default_value = 0.1
    return m

def book_mat(name):
    m, nt, b = node_mat(name)
    N, L = nt.nodes, nt.links
    info = N.new("ShaderNodeObjectInfo")
    ramp = N.new("ShaderNodeValToRGB")
    ramp.color_ramp.interpolation = "CONSTANT"
    pal = [(0.30, 0.05, 0.05), (0.06, 0.10, 0.22), (0.10, 0.20, 0.12), (0.55, 0.38, 0.12), (0.70, 0.64, 0.52),
           (0.28, 0.16, 0.10), (0.42, 0.08, 0.12), (0.16, 0.16, 0.18), (0.50, 0.30, 0.30), (0.20, 0.28, 0.35)]
    els = ramp.color_ramp.elements
    els[0].color = (*pal[0], 1)
    els[1].position = 1.0 / len(pal)
    els[1].color = (*pal[1], 1)
    for i, c in enumerate(pal[2:], start=2):
        e = els.new(i / len(pal))
        e.color = (*c, 1)
    L.new(info.outputs["Random"], ramp.inputs["Fac"])
    L.new(ramp.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.55
    b.inputs["Sheen Weight"].default_value = 0.2
    return m

def emissive(name, color, strength):
    m, nt, b = node_mat(name)
    b.inputs["Base Color"].default_value = (0, 0, 0, 1)
    b.inputs["Emission Color"].default_value = (*color, 1)
    b.inputs["Emission Strength"].default_value = strength
    return m

def glass_mat(name):
    m, nt, b = node_mat(name)
    N, L = nt.nodes, nt.links
    b.inputs["Transmission Weight"].default_value = 1.0
    b.inputs["Roughness"].default_value = 0.0
    b.inputs["IOR"].default_value = 1.45
    b.inputs["Base Color"].default_value = (0.9, 0.95, 1.0, 1)
    # rain drops: voronoi cells as bumps, streaked a little downwards
    tc = N.new("ShaderNodeTexCoord")
    mp = N.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (1.0, 1.0, 0.55)
    L.new(tc.outputs["Object"], mp.inputs["Vector"])
    vor = N.new("ShaderNodeTexVoronoi")
    vor.feature = "F1"
    vor.inputs["Scale"].default_value = 70
    vor.inputs["Randomness"].default_value = 1.0
    L.new(mp.outputs["Vector"], vor.inputs["Vector"])
    mask = N.new("ShaderNodeTexNoise")
    mask.inputs["Scale"].default_value = 18
    L.new(mp.outputs["Vector"], mask.inputs["Vector"])
    r = N.new("ShaderNodeMapRange")
    r.inputs["From Min"].default_value = 0.0
    r.inputs["From Max"].default_value = 0.35
    r.inputs["To Min"].default_value = 1.0
    r.inputs["To Max"].default_value = 0.0
    L.new(vor.outputs["Distance"], r.inputs["Value"])
    pw = N.new("ShaderNodeMath"); pw.operation = "MULTIPLY"
    gt = N.new("ShaderNodeMath"); gt.operation = "GREATER_THAN"; gt.inputs[1].default_value = 0.52
    L.new(mask.outputs["Fac"], gt.inputs[0])
    L.new(r.outputs["Result"], pw.inputs[0]); L.new(gt.outputs[0], pw.inputs[1])
    bump = N.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.6
    bump.inputs["Distance"].default_value = 0.004
    L.new(pw.outputs[0], bump.inputs["Height"])
    L.new(bump.outputs["Normal"], b.inputs["Normal"])
    return m

def city_mat(name, seed):
    m, nt, b = node_mat(name)
    N, L = nt.nodes, nt.links
    tc = N.new("ShaderNodeTexCoord")
    sep = N.new("ShaderNodeSeparateXYZ")
    L.new(tc.outputs["Object"], sep.inputs["Vector"])
    add = N.new("ShaderNodeMath"); add.operation = "ADD"
    L.new(sep.outputs["X"], add.inputs[0]); L.new(sep.outputs["Y"], add.inputs[1])
    comb = N.new("ShaderNodeCombineXYZ")
    L.new(add.outputs[0], comb.inputs["X"]); L.new(sep.outputs["Z"], comb.inputs["Y"])
    comb.inputs["Z"].default_value = seed
    brick = N.new("ShaderNodeTexBrick")
    brick.offset = 0.0
    brick.inputs["Scale"].default_value = 1.0
    brick.inputs["Brick Width"].default_value = 1.1
    brick.inputs["Row Height"].default_value = 0.8
    brick.inputs["Mortar Size"].default_value = 0.35
    brick.inputs["Bias"].default_value = -0.15
    brick.inputs["Color1"].default_value = (0.0, 0.0, 0.0, 1)
    brick.inputs["Color2"].default_value = (1.0, 0.62, 0.30, 1)
    brick.inputs["Mortar"].default_value = (0, 0, 0, 1)
    L.new(comb.outputs["Vector"], brick.inputs["Vector"])
    # some windows cool white instead of warm
    nz = N.new("ShaderNodeTexNoise"); nz.inputs["Scale"].default_value = 0.4
    L.new(comb.outputs["Vector"], nz.inputs["Vector"])
    hue = N.new("ShaderNodeMix"); hue.data_type = "RGBA"
    hue.inputs["B"].default_value = (0.55, 0.75, 1.0, 1)
    gt = N.new("ShaderNodeMath"); gt.operation = "GREATER_THAN"; gt.inputs[1].default_value = 0.56
    L.new(nz.outputs["Fac"], gt.inputs[0])
    L.new(gt.outputs[0], hue.inputs["Factor"])
    L.new(brick.outputs["Color"], hue.inputs["A"])
    mul = N.new("ShaderNodeMix"); mul.data_type = "RGBA"; mul.blend_type = "MULTIPLY"; mul.inputs["Factor"].default_value = 1
    L.new(brick.outputs["Color"], mul.inputs["A"])
    L.new(hue.outputs["Result"], mul.inputs["B"])
    L.new(mul.outputs["Result"], b.inputs["Emission Color"])
    b.inputs["Emission Strength"].default_value = 6.0
    b.inputs["Base Color"].default_value = (0.012, 0.014, 0.02, 1)
    b.inputs["Roughness"].default_value = 0.4
    return m

M = {
    "floor": wood_mat("floor", (0.16, 0.08, 0.04), (0.32, 0.18, 0.09), scale=4, planks=True, rough=0.35),
    "desk": wood_mat("desk", (0.10, 0.05, 0.025), (0.24, 0.12, 0.06), scale=5, rough=0.3),
    "frame": wood_mat("frame", (0.08, 0.05, 0.03), (0.16, 0.09, 0.05), scale=5, rough=0.4),
    "shelf": wood_mat("shelf", (0.13, 0.07, 0.035), (0.25, 0.14, 0.07), scale=5, rough=0.45),
    "wall": plaster_mat("wall", (0.55, 0.47, 0.38)),
    "ceiling": plaster_mat("ceiling", (0.6, 0.55, 0.48)),
    "base": principled("baseboard", (0.08, 0.06, 0.05), 0.4),
    "glass": glass_mat("glass"),
    "paper": paper_mat("paper", "ruled"),
    "score": paper_mat("score", "staff"),
    "book": book_mat("book"),
    "metal_dark": principled("metal_dark", (0.05, 0.18, 0.12), 0.35, metal=0.8),
    "brass": principled("brass", (0.8, 0.55, 0.25), 0.25, metal=1.0),
    "shade_in": principled("shade_in", (0.9, 0.85, 0.75), 0.6),
    "bulb": emissive("bulb", (1.0, 0.72, 0.42), 60.0),
    "ceramic": principled("ceramic", (0.82, 0.8, 0.74), 0.25, coat=0.6),
    "tea": principled("tea", (0.12, 0.05, 0.02), 0.05),
    "leaf": principled("leaf", (0.06, 0.18, 0.06), 0.5, sss=0.2),
    "pot": principled("pot", (0.45, 0.22, 0.14), 0.7),
    "flower": principled("flower", (0.55, 0.02, 0.03), 0.5, sss=0.3),
    "stem": principled("stem", (0.08, 0.2, 0.06), 0.6),
    "fairy": emissive("fairy", (1.0, 0.7, 0.35), 25.0),
    "wire": principled("wire", (0.05, 0.05, 0.05), 0.4),
    "rug": principled("rug", (0.32, 0.10, 0.09), 0.95, sheen=0.8),
    "curtain": principled("curtain", (0.60, 0.55, 0.48), 0.9, sss=0.25, sheen=0.5),
    "chair": wood_mat("chair", (0.12, 0.07, 0.04), (0.22, 0.13, 0.07), scale=5, rough=0.4),
    "cushion": principled("cushion", (0.35, 0.30, 0.42), 0.9, sheen=0.6),
    "clock": principled("clockface", (0.85, 0.82, 0.74), 0.4),
    "vinyl": principled("vinyl", (0.01, 0.01, 0.01), 0.15),
    "sky_glow": emissive("sky_glow", (0.30, 0.14, 0.22), 1.6),
    "poster": principled("poster", (0.25, 0.20, 0.28), 0.7),
    "frame_metal": principled("frame_metal", (0.6, 0.45, 0.25), 0.3, metal=1.0),
}

# ---------------------------------------------------------------- room
WALL_Y, RIGHT_X, LEFT_X, CEIL = 1.6, 1.45, -2.6, 2.75
WIN_X0, WIN_X1, WIN_Z0, WIN_Z1 = -1.0, 0.85, 0.82, 2.45
T = 0.12  # wall thickness

box("floor", (6, 7, 0.02), (0, -0.5, -0.01), M["floor"])
box("ceiling", (6, 7, 0.02), (0, -0.5, CEIL + 0.01), M["ceiling"])
# back wall in four pieces around the window opening
box("wall_back_left", (WIN_X0 - LEFT_X, T, CEIL), ((LEFT_X + WIN_X0) / 2, WALL_Y + T / 2, CEIL / 2), M["wall"])
box("wall_back_right", (RIGHT_X - WIN_X1 + T, T, CEIL), ((WIN_X1 + RIGHT_X + T) / 2, WALL_Y + T / 2, CEIL / 2), M["wall"])
box("wall_back_low", (WIN_X1 - WIN_X0, T, WIN_Z0), ((WIN_X0 + WIN_X1) / 2, WALL_Y + T / 2, WIN_Z0 / 2), M["wall"])
box("wall_back_top", (WIN_X1 - WIN_X0, T, CEIL - WIN_Z1), ((WIN_X0 + WIN_X1) / 2, WALL_Y + T / 2, (CEIL + WIN_Z1) / 2), M["wall"])
box("wall_right", (T, 7, CEIL), (RIGHT_X + T / 2, -0.5, CEIL / 2), M["wall"])
box("wall_left", (T, 7, CEIL), (LEFT_X - T / 2, -0.5, CEIL / 2), M["wall"])
box("baseboard_back", (RIGHT_X - LEFT_X, 0.02, 0.1), ((LEFT_X + RIGHT_X) / 2, WALL_Y - 0.01, 0.05), M["base"])
box("baseboard_right", (0.02, 7, 0.1), (RIGHT_X - 0.01, -0.5, 0.05), M["base"])

# window frame, mullions, glass, sill
fw = 0.06
box("win_frame_l", (fw, 0.16, WIN_Z1 - WIN_Z0), (WIN_X0 + fw / 2, WALL_Y + 0.04, (WIN_Z0 + WIN_Z1) / 2), M["frame"], bevel=0.005)
box("win_frame_r", (fw, 0.16, WIN_Z1 - WIN_Z0), (WIN_X1 - fw / 2, WALL_Y + 0.04, (WIN_Z0 + WIN_Z1) / 2), M["frame"], bevel=0.005)
box("win_frame_t", (WIN_X1 - WIN_X0, 0.16, fw), ((WIN_X0 + WIN_X1) / 2, WALL_Y + 0.04, WIN_Z1 - fw / 2), M["frame"], bevel=0.005)
box("win_frame_b", (WIN_X1 - WIN_X0, 0.16, fw), ((WIN_X0 + WIN_X1) / 2, WALL_Y + 0.04, WIN_Z0 + fw / 2), M["frame"], bevel=0.005)
for i, x in enumerate([WIN_X0 + (WIN_X1 - WIN_X0) * k / 3 for k in (1, 2)]):
    box(f"mullion_v{i}", (0.035, 0.08, WIN_Z1 - WIN_Z0), (x, WALL_Y + 0.06, (WIN_Z0 + WIN_Z1) / 2), M["frame"])
box("mullion_h", (WIN_X1 - WIN_X0, 0.08, 0.035), ((WIN_X0 + WIN_X1) / 2, WALL_Y + 0.06, WIN_Z0 + (WIN_Z1 - WIN_Z0) * 0.68), M["frame"])
g = box("glass", (WIN_X1 - WIN_X0, 0.006, WIN_Z1 - WIN_Z0), ((WIN_X0 + WIN_X1) / 2, WALL_Y + 0.08, (WIN_Z0 + WIN_Z1) / 2), M["glass"])
box("sill", (WIN_X1 - WIN_X0 + 0.2, 0.26, 0.04), ((WIN_X0 + WIN_X1) / 2, WALL_Y - 0.06, WIN_Z0 - 0.02), M["frame"], bevel=0.008)

# curtains: folded sheets at both sides of the window
def curtain(name, x0, width, folds=9):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    nx, nz = 60, 30
    H = CEIL - 0.12 - 0.05
    verts = []
    for j in range(nz + 1):
        row = []
        z = 0.05 + H * j / nz
        for i in range(nx + 1):
            u = i / nx
            x = x0 + width * u
            y = WALL_Y - 0.14 + 0.05 * math.sin(u * folds * 2 * math.pi) * (0.8 + 0.4 * (1 - j / nz))
            row.append(bm.verts.new((x, y, z)))
        verts.append(row)
    for j in range(nz):
        for i in range(nx):
            bm.faces.new((verts[j][i], verts[j][i + 1], verts[j + 1][i + 1], verts[j + 1][i]))
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    for p in ob.data.polygons:
        p.use_smooth = True
    ob.data.materials.append(M["curtain"])
    sol = ob.modifiers.new("sol", "SOLIDIFY"); sol.thickness = 0.004
    return ob

curtain("curtain_l", WIN_X0 - 0.45, 0.5)
curtain("curtain_r", WIN_X1 - 0.08, 0.45)
cyl("curtain_rod", 0.012, WIN_X1 - WIN_X0 + 1.1, ((WIN_X0 + WIN_X1) / 2, WALL_Y - 0.14, CEIL - 0.1), M["brass"], rot=(0, math.pi / 2, 0), verts=16)

# fairy lights along the top of the window, in a sagging curve
pts = []
for k in range(26):
    u = k / 25
    x = WIN_X0 + 0.05 + (WIN_X1 - WIN_X0 - 0.1) * u
    z = WIN_Z1 - 0.06 - 0.12 * math.sin(u * math.pi * 2) ** 2
    pts.append((x, WALL_Y - 0.04, z))
    sphere(f"fairy{k}", 0.009, (x, WALL_Y - 0.04, z - 0.012), M["fairy"], seg=10)

# ---------------------------------------------------------------- outside: night city in the rain
for row in range(6):
    y0 = 8 + row * 11
    x = -40.0
    while x < 40:
        w = random.uniform(4, 10)
        h = random.uniform(8, 18) + row * random.uniform(4, 12)
        d = random.uniform(4, 8)
        me = bpy.data.meshes.new("bld")
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        for v in bm.verts:
            v.co = Vector((x + w / 2 + v.co.x * w, y0 + d / 2 + v.co.y * d, -6 + h / 2 + v.co.z * h))
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new("bld", me)
        bpy.context.collection.objects.link(ob)
        ob.data.materials.append(city_mat(f"city{row}_{x:.0f}", random.uniform(0, 50)))
        x += w + random.uniform(0.5, 3)
# warm glow of the city on low clouds, behind everything
box("sky_glow", (200, 0.1, 60), (0, 60, 10), M["sky_glow"])
box("street_glow", (120, 40, 0.1), (0, 40, -5.5), emissive("street", (1.0, 0.55, 0.25), 2.5))
# rain streaks between the window and the nearest buildings
rain_m = principled("rain", (0.8, 0.85, 0.9), 0.1)
rain_m.node_tree.nodes["Principled BSDF"].inputs["Transmission Weight"].default_value = 1.0
for i in range(700):
    x = random.uniform(-4, 4)
    y = random.uniform(2.4, 8)
    z = random.uniform(-2, 5)
    cyl("rain", 0.0012, random.uniform(0.15, 0.35), (x, y, z), rain_m, rot=(0.0, 0.12, 0), verts=4, cap=False)

# ---------------------------------------------------------------- desk (against the right wall)
DESK_X0, DESK_X1, DESK_Y0, DESK_Y1, DESK_Z = 0.62, RIGHT_X - 0.01, -0.6, 1.2, 0.75
dcx, dcy = (DESK_X0 + DESK_X1) / 2, (DESK_Y0 + DESK_Y1) / 2
desk_top = box("OCC_desk_top", (DESK_X1 - DESK_X0, DESK_Y1 - DESK_Y0, 0.04), (dcx, dcy, DESK_Z - 0.02), M["desk"], bevel=0.006)
for i, (lx, ly) in enumerate([(DESK_X0 + 0.04, DESK_Y0 + 0.04), (DESK_X0 + 0.04, DESK_Y1 - 0.04), (DESK_X1 - 0.04, DESK_Y0 + 0.04), (DESK_X1 - 0.04, DESK_Y1 - 0.04)]):
    box(f"OCC_desk_leg{i}", (0.045, 0.045, DESK_Z - 0.04), (lx, ly, (DESK_Z - 0.04) / 2), M["desk"])
box("OCC_desk_apron", (0.02, DESK_Y1 - DESK_Y0 - 0.1, 0.1), (DESK_X0 + 0.04, dcy, DESK_Z - 0.09), M["desk"])
# drawer unit at the far end
box("OCC_desk_drawers", (DESK_X1 - DESK_X0 - 0.08, 0.42, DESK_Z - 0.06), (dcx + 0.02, DESK_Y1 - 0.25, (DESK_Z - 0.06) / 2), M["desk"], bevel=0.004)
for k in range(3):
    box(f"knob{k}", (0.02, 0.03, 0.015), (DESK_X0 + 0.02, DESK_Y1 - 0.25, 0.15 + k * 0.2), M["brass"])

# chair: she sits on it facing +X (towards the right wall), pulled up to the desk (her knees go under it)
HER = Vector((0.30, 0.22, 0.0))
SEAT_Z = 0.46
box("OCC_chair_seat", (0.44, 0.44, 0.04), (HER.x, HER.y, SEAT_Z - 0.02), M["chair"], bevel=0.01)
box("chair_cushion", (0.40, 0.40, 0.035), (HER.x + 0.01, HER.y, SEAT_Z + 0.012), M["cushion"], bevel=0.015)
for i, (dx, dy) in enumerate([(-0.19, -0.19), (-0.19, 0.19), (0.19, -0.19), (0.19, 0.19)]):
    box(f"OCC_chair_leg{i}", (0.035, 0.035, SEAT_Z - 0.04), (HER.x + dx, HER.y + dy, (SEAT_Z - 0.04) / 2), M["chair"])
for i, dy in enumerate([-0.19, 0.19]):
    box(f"OCC_chair_post{i}", (0.035, 0.035, 0.5), (HER.x - 0.2, HER.y + dy, SEAT_Z + 0.25), M["chair"])
box("OCC_chair_back", (0.025, 0.42, 0.16), (HER.x - 0.205, HER.y, SEAT_Z + 0.4), M["chair"], bevel=0.006)
box("rug", (1.9, 1.4, 0.01), (0.2, 0.3, 0.005), M["rug"], bevel=0.004)

# desk lamp (front-right of her): base, two arms, a shade pointing down at her notebook
def rod(name, a, b, r, mat, verts=12):
    a, b = Vector(a), Vector(b)
    o = cyl(name, r, (b - a).length, (a + b) / 2, mat, verts=verts)
    o.rotation_mode = "QUATERNION"
    o.rotation_quaternion = Vector((0, 0, 1)).rotation_difference((b - a).normalized())
    return o

LAMP = Vector((1.26, -0.36, DESK_Z))
LAMP_ELBOW = LAMP + Vector((0.02, 0.02, 0.36))
LAMP_HEAD = Vector((1.02, -0.12, DESK_Z + 0.50))
LAMP_AIM = Vector((0.86, 0.12, DESK_Z))
cyl("lamp_base", 0.075, 0.022, LAMP + Vector((0, 0, 0.011)), M["metal_dark"])
rod("lamp_arm1", LAMP + Vector((0, 0, 0.02)), LAMP_ELBOW, 0.007, M["brass"])
sphere("lamp_joint", 0.013, LAMP_ELBOW, M["brass"])
rod("lamp_arm2", LAMP_ELBOW, LAMP_HEAD, 0.007, M["brass"])
aim = (LAMP_AIM - LAMP_HEAD).normalized()
shade = cyl("lamp_shade", 0.035, 0.15, LAMP_HEAD + aim * 0.07, M["metal_dark"], r2=0.10, cap=False)
shade.rotation_mode = "QUATERNION"
shade.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(aim)
shade.data.materials.append(M["shade_in"])
shade.modifiers.new("sol", "SOLIDIFY").thickness = 0.004
sphere("lamp_bulb", 0.026, LAMP_HEAD + aim * 0.08, M["bulb"])
lamp_light = bpy.data.lights.new("lamp_light", "SPOT")
lamp_light.energy = 140
lamp_light.color = (1.0, 0.70, 0.42)
lamp_light.spot_size = math.radians(125)
lamp_light.spot_blend = 0.55
lamp_light.shadow_soft_size = 0.035
lo = bpy.data.objects.new("lamp_light", lamp_light)
bpy.context.collection.objects.link(lo)
lo.location = LAMP_HEAD + aim * 0.09
lo.rotation_mode = "QUATERNION"
lo.rotation_quaternion = Vector((0, 0, -1)).rotation_difference(aim)
fill = bpy.data.lights.new("lamp_fill", "POINT"); fill.energy = 8; fill.color = (1.0, 0.72, 0.45); fill.shadow_soft_size = 0.08
fo = bpy.data.objects.new("lamp_fill", fill); bpy.context.collection.objects.link(fo); fo.location = LAMP_HEAD - aim * 0.05
# a small warm lamp on the record cabinet, so the left side is not a black hole
cab_l = bpy.data.lights.new("cabinet_lamp", "POINT"); cab_l.energy = 18; cab_l.color = (1.0, 0.62, 0.35); cab_l.shadow_soft_size = 0.12
cbo = bpy.data.objects.new("cabinet_lamp", cab_l); bpy.context.collection.objects.link(cbo); cbo.location = (-1.92, WALL_Y - 0.20, 0.90)

# desk things: open notebook in front of her, score pages, books, mug with steam, vase with red flowers, plant, clock
nb = HER + Vector((0.50, -0.02, DESK_Z + 0.004))
for side, dy in ((0, -0.11), (1, 0.11)):
    p = plane(f"notebook_page{side}", 0.24, 0.21, nb + Vector((0, dy, 0.002 + 0.004 * side)), M["paper"], rot=(0.04 * (1 if side else -1), 0, math.radians(90)))
box("notebook_cover", (0.25, 0.45, 0.006), nb + Vector((0, 0, -0.001)), principled("cover", (0.12, 0.05, 0.06), 0.6), rot=(0, 0, 0))
make_pen("pen", nb + Vector((-0.06, 0.16, 0.012)), rot=(math.pi / 2, 0, math.radians(30)))
for k in range(4):
    plane(f"score{k}", 0.297, 0.21, Vector((1.12 + 0.01 * k, 0.48 + 0.02 * k, DESK_Z + 0.002 + 0.001 * k)), M["score"], rot=(0, 0, math.radians(80 + 9 * k)))
# book stacks on the desk
stack = Vector((1.25, 0.92, DESK_Z))
zz = 0.0
for k in range(5):
    t = random.uniform(0.025, 0.05)
    box(f"deskbook{k}", (random.uniform(0.17, 0.24), random.uniform(0.24, 0.3), t), stack + Vector((random.uniform(-0.02, 0.02), random.uniform(-0.02, 0.02), zz + t / 2)), M["book"], rot=(0, 0, random.uniform(-0.2, 0.2)), bevel=0.003)
    zz += t
# upright books against the right wall
yy = -0.05
for k in range(9):
    t = random.uniform(0.025, 0.05)
    h = random.uniform(0.2, 0.27)
    box(f"walbook{k}", (random.uniform(0.15, 0.2), t, h), Vector((RIGHT_X - 0.11, yy, DESK_Z + h / 2)), M["book"], rot=(0, 0, 0), bevel=0.003)
    yy += t + 0.002
# mug with tea and steam
MUG = Vector((0.78, 0.50, DESK_Z))
mug = cyl("mug", 0.04, 0.09, MUG + Vector((0, 0, 0.045)), M["ceramic"], cap=False)
mug.modifiers.new("sol", "SOLIDIFY").thickness = 0.004
cyl("mug_bottom", 0.04, 0.005, MUG + Vector((0, 0, 0.003)), M["ceramic"])
cyl("tea", 0.037, 0.004, MUG + Vector((0, 0, 0.075)), M["tea"])
handle = bpy.data.objects.new("mug_handle", bpy.data.meshes.new("h")); bpy.context.collection.objects.link(handle)
tor = bpy.data.meshes.new("torus"); bmt = bmesh.new()
# simple torus by hand
R, r, nu, nv = 0.028, 0.006, 24, 10
vs = []
for i in range(nu):
    a = 2 * math.pi * i / nu
    ring = []
    for j in range(nv):
        b = 2 * math.pi * j / nv
        ring.append(bmt.verts.new(((R + r * math.cos(b)) * math.cos(a), r * math.sin(b), (R + r * math.cos(b)) * math.sin(a))))
    vs.append(ring)
for i in range(nu):
    for j in range(nv):
        bmt.faces.new((vs[i][j], vs[(i + 1) % nu][j], vs[(i + 1) % nu][(j + 1) % nv], vs[i][(j + 1) % nv]))
bmt.to_mesh(tor); bmt.free()
handle.data = tor
for p in handle.data.polygons: p.use_smooth = True
handle.data.materials.append(M["ceramic"])
handle.location = MUG + Vector((0.045, 0, 0.045)); handle.scale = (0.7, 1, 1.0)
steam_m = bpy.data.materials.new("steam"); steam_m.use_nodes = True
snt = steam_m.node_tree; snt.nodes.remove(snt.nodes["Principled BSDF"])
vol = snt.nodes.new("ShaderNodeVolumePrincipled")
nz = snt.nodes.new("ShaderNodeTexNoise"); nz.inputs["Scale"].default_value = 30; nz.inputs["Detail"].default_value = 4
grad = snt.nodes.new("ShaderNodeTexGradient"); grad.gradient_type = "SPHERICAL"
tc = snt.nodes.new("ShaderNodeTexCoord")
snt.links.new(tc.outputs["Object"], grad.inputs["Vector"])
mr = snt.nodes.new("ShaderNodeMapRange"); mr.inputs["From Min"].default_value = 0.5; mr.inputs["From Max"].default_value = 0.75
snt.links.new(nz.outputs["Fac"], mr.inputs["Value"])
mul = snt.nodes.new("ShaderNodeMath"); mul.operation = "MULTIPLY"
snt.links.new(mr.outputs["Result"], mul.inputs[0]); snt.links.new(grad.outputs["Fac"], mul.inputs[1])
mul2 = snt.nodes.new("ShaderNodeMath"); mul2.operation = "MULTIPLY"; mul2.inputs[1].default_value = 14.0
snt.links.new(mul.outputs[0], mul2.inputs[0])
snt.links.new(mul2.outputs[0], vol.inputs["Density"])
vol.inputs["Color"].default_value = (0.9, 0.9, 0.9, 1)
snt.links.new(vol.outputs[0], snt.nodes["Material Output"].inputs["Volume"])
steam = sphere("steam", 0.06, MUG + Vector((0, 0, 0.16)), steam_m, scale=(0.6, 0.6, 1.6), seg=12)

# slim vase with red flowers (her flowers)
VASE = Vector((1.3, 0.25, DESK_Z))
vase = cyl("vase", 0.03, 0.2, VASE + Vector((0, 0, 0.1)), principled("vase", (0.15, 0.25, 0.3), 0.05, coat=1.0), r2=0.018)
for k in range(5):
    ang = random.uniform(0, 2 * math.pi); tilt = random.uniform(0.1, 0.35)
    L = random.uniform(0.18, 0.28)
    base = VASE + Vector((0, 0, 0.18))
    tip = base + Vector((math.cos(ang) * math.sin(tilt) * L, math.sin(ang) * math.sin(tilt) * L, math.cos(tilt) * L))
    mid = (base + tip) / 2
    s = cyl(f"stem{k}", 0.0025, L, mid, M["stem"], verts=6)
    s.rotation_mode = "QUATERNION"; s.rotation_quaternion = Vector((0, 0, 1)).rotation_difference((tip - base).normalized())
    for j in range(7):
        a2 = 2 * math.pi * j / 7
        d = Vector((math.cos(a2), math.sin(a2), 0.6)).normalized()
        pet = sphere(f"petal{k}_{j}", 0.03, tip + d * 0.022, M["flower"], scale=(1.0, 0.22, 0.12), seg=10)
        pet.rotation_mode = "QUATERNION"; pet.rotation_quaternion = Vector((1, 0, 0)).rotation_difference(d)
# plant on the windowsill
POT = Vector((-0.65, WALL_Y - 0.08, WIN_Z0))
cyl("pot", 0.07, 0.12, POT + Vector((0, 0, 0.06)), M["pot"], r2=0.085)
for k in range(16):
    ang = random.uniform(0, 2 * math.pi); tilt = random.uniform(0.2, 0.9)
    d = Vector((math.cos(ang) * math.sin(tilt), math.sin(ang) * math.sin(tilt), math.cos(tilt)))
    lf = sphere(f"leaf{k}", 0.06, POT + Vector((0, 0, 0.12)) + d * 0.08, M["leaf"], scale=(1.0, 0.45, 0.06), seg=12)
    lf.rotation_mode = "QUATERNION"; lf.rotation_quaternion = Vector((1, 0, 0)).rotation_difference(d)
# a record player on a low cabinet by the left of the window
CAB = Vector((-1.6, WALL_Y - 0.25, 0))
box("cabinet", (0.9, 0.42, 0.62), CAB + Vector((0, 0, 0.31)), M["shelf"], bevel=0.008)
box("turntable", (0.42, 0.34, 0.08), CAB + Vector((0.05, 0, 0.66)), principled("tt", (0.45, 0.28, 0.15), 0.35, coat=0.5), bevel=0.01)
cyl("platter", 0.15, 0.012, CAB + Vector((0.0, 0, 0.705)), M["vinyl"])
cyl("label", 0.04, 0.013, CAB + Vector((0.0, 0, 0.706)), M["flower"])
cyl("cab_lamp_base", 0.05, 0.22, CAB + Vector((-0.32, 0.05, 0.73)), M["ceramic"], r2=0.03)
cl = cyl("cab_lamp_shade", 0.11, 0.14, CAB + Vector((-0.32, 0.05, 0.92)), principled("cab_shade", (0.95, 0.85, 0.65), 0.8, sss=0.6, emit=(1.0, 0.65, 0.35), emit_strength=1.5), r2=0.07, cap=False)
# tall bookshelf on the back wall, left
SH_X0, SH_X1 = -2.55, -2.15
box("shelf_side_l", (0.02, 0.32, 2.2), (SH_X0, WALL_Y - 0.17, 1.1), M["shelf"])
box("shelf_side_r", (0.02, 0.32, 2.2), (SH_X1, WALL_Y - 0.17, 1.1), M["shelf"])
for k in range(6):
    z = 0.05 + k * 0.42
    box(f"shelf_board{k}", (SH_X1 - SH_X0, 0.32, 0.02), ((SH_X0 + SH_X1) / 2, WALL_Y - 0.17, z), M["shelf"])
    x = SH_X0 + 0.02
    while x < SH_X1 - 0.05 and k < 5:
        t = random.uniform(0.02, 0.045)
        h = random.uniform(0.2, 0.33)
        lean = random.random() < 0.1
        box("shelfbook", (t, random.uniform(0.17, 0.24), h), (x + t / 2, WALL_Y - 0.2, z + 0.01 + h / 2), M["book"], rot=(0, 0.25 if lean else 0, 0), bevel=0.002)
        x += t + 0.003 + (0.06 if lean else 0)
# wall clock and a small framed print on the right wall
cyl("clock", 0.13, 0.03, Vector((RIGHT_X - 0.02, 0.75, 1.78)), M["clock"], rot=(0, math.pi / 2, 0))
cyl("clock_rim", 0.14, 0.025, Vector((RIGHT_X - 0.015, 0.75, 1.78)), M["frame_metal"], rot=(0, math.pi / 2, 0))
box("print", (0.02, 0.42, 0.56), Vector((RIGHT_X - 0.015, -0.05, 1.55)), M["frame_metal"])
box("print_img", (0.005, 0.36, 0.5), Vector((RIGHT_X - 0.028, -0.05, 1.55)), principled("print_img", (0.10, 0.14, 0.18), 0.8))
box("shelf_wall", (0.22, 0.9, 0.025), Vector((RIGHT_X - 0.11, 0.55, 1.32)), M["shelf"])
xx = 0.15
for k in range(10):
    t = random.uniform(0.02, 0.04); h = random.uniform(0.16, 0.24)
    box("wallshelfbook", (0.15, t, h), Vector((RIGHT_X - 0.1, xx, 1.333 + h / 2)), M["book"], bevel=0.002)
    xx += t + 0.003

# ---------------------------------------------------------------- lights from outside and atmosphere
win_light = bpy.data.lights.new("window_light", "AREA")
win_light.shape = "RECTANGLE"; win_light.size = WIN_X1 - WIN_X0; win_light.size_y = WIN_Z1 - WIN_Z0
win_light.energy = 35; win_light.color = (0.55, 0.68, 1.0)
wo = bpy.data.objects.new("window_light", win_light); bpy.context.collection.objects.link(wo)
wo.location = ((WIN_X0 + WIN_X1) / 2, WALL_Y + 0.35, (WIN_Z0 + WIN_Z1) / 2 + 0.1)
wo.rotation_euler = (math.radians(-80), 0, 0)  # pointing into the room (-Y), a little down
wo.visible_camera = False
wo.visible_glossy = False
wo.visible_transmission = False

world = bpy.data.worlds.new("night"); scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes["Background"]
bg.inputs["Color"].default_value = (0.012, 0.016, 0.035, 1); bg.inputs["Strength"].default_value = 1.0

# soft haze in the room for the lamp's glow
haze = box("haze", (4.0, 3.2, CEIL - 0.05), (-0.55, 0.0, CEIL / 2), None)
hm = bpy.data.materials.new("haze"); hm.use_nodes = True
hnt = hm.node_tree; hnt.nodes.remove(hnt.nodes["Principled BSDF"])
hv = hnt.nodes.new("ShaderNodeVolumePrincipled"); hv.inputs["Density"].default_value = 0.035; hv.inputs["Anisotropy"].default_value = 0.35
hnt.links.new(hv.outputs[0], hnt.nodes["Material Output"].inputs["Volume"])
haze.data.materials.append(hm)
haze.visible_shadow = False

# ---------------------------------------------------------------- camera
cam_data = bpy.data.cameras.new("cam")
cam_data.lens = 30; cam_data.sensor_width = 36
cam_data.dof.use_dof = True
cam = bpy.data.objects.new("书桌旁", cam_data); bpy.context.collection.objects.link(cam)
cam.location = (1.02, -2.55, 1.28)
target = Vector((0.0, 0.55, 0.95))
cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
cam_data.dof.focus_distance = (Vector((HER.x + 0.15, HER.y, 1.0)) - cam.location).length
cam_data.dof.aperture_fstop = 2.2
scene.camera = cam

# ---------------------------------------------------------------- render settings
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.render.resolution_x, scene.render.resolution_y = 1920, 1080
scene.render.resolution_percentage = 100
scene.cycles.samples = 256
scene.cycles.use_denoising = True
scene.cycles.denoiser = "OPENIMAGEDENOISE"
scene.cycles.max_bounces = 8
scene.cycles.volume_bounces = 1
scene.cycles.transmission_bounces = 8
scene.cycles.caustics_reflective = False
scene.cycles.caustics_refractive = False
scene.cycles.blur_glossy = 1.0
scene.cycles.sample_clamp_indirect = 6.0
scene.render.film_transparent = False
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.view_settings.exposure = 1.0
scene["名字"] = "书房小样"

# ---------------------------------------------------------------- what the exporter needs
def coll(name):
    c = bpy.data.collections.new(name)
    scene.collection.children.link(c)
    return c

def move_to(ob, c):
    for old in list(ob.users_collection):
        old.objects.unlink(ob)
    c.objects.link(ob)

# the lights of this lighting (a day one would be another 灯光_ collection with hours = "7-19")
night = coll("灯光_夜里")
for name in ("lamp_light", "lamp_fill", "cabinet_lamp", "window_light"):
    move_to(scene.objects[name], night)

# the furniture she sits at doubles as its own stand-in (hides her legs, catches her shadow)
for ob in scene.objects:
    if ob.name.startswith("OCC_") or ob.name == "floor":
        ob["替身"] = 1

# what she picks up is drawn live: the pen, the cup (one object), a book she reads
props = coll("道具")
pen = scene.objects["pen"]
pen.name = "笔"
move_to(pen, props)
cup_parts = [scene.objects[n] for n in ("mug", "mug_bottom", "tea", "mug_handle")]
for ob in cup_parts:
    move_to(ob, props)
bpy.ops.object.select_all(action="DESELECT")
for ob in cup_parts:
    ob.select_set(True)
bpy.context.view_layer.objects.active = cup_parts[0]
bpy.ops.object.convert(target="MESH")
bpy.ops.object.join()
cup = bpy.context.view_layer.objects.active
cup.name = "杯子"
# an open paperback to her left on the desk: two halves, each a cover and a block of pages, opened in a shallow V
# (so it reads as a book in her hands, not a board)
BOOK = Vector((0.80, -0.22, DESK_Z))
BOOK_YAW = math.radians(90 + 12)
cover_m = principled("book_cover", (0.18, 0.06, 0.07), 0.6)
pages_m = principled("pages", (0.85, 0.82, 0.74), 0.9)
halves = []
for side in (-1, 1):
    tilt = math.radians(6) * -side  # each half's outer edge a little up
    place = Matrix.Translation(BOOK) @ Matrix.Rotation(BOOK_YAW, 4, "Z") @ Matrix.Rotation(tilt, 4, "Y")
    cov = box("书" if side < 0 else "book_cover_r", (0.13, 0.19, 0.003), (0, 0, 0), cover_m)
    cov.matrix_world = place @ Matrix.Translation((side * 0.065, 0, 0.0015))
    pg = box("book_pages_%d" % side, (0.124, 0.182, 0.009), (0, 0, 0), pages_m, bevel=0.002)
    pg.matrix_world = place @ Matrix.Translation((side * 0.063, 0, 0.0075))
    halves += [cov, pg]
spine = cyl("book_spine", 0.006, 0.19, BOOK + Vector((0, 0, 0.004)), cover_m, rot=(math.radians(90), 0, BOOK_YAW))
halves.append(spine)
for ob in halves:
    move_to(ob, props)
bpy.ops.object.select_all(action="DESELECT")
for ob in halves:
    ob.select_set(True)
book_cover = halves[0]
bpy.context.view_layer.objects.active = book_cover
bpy.ops.object.convert(target="MESH")
bpy.ops.object.join()

# her spots: her seat (facing the desk), the middle of her notebook, the window
marks = coll("标记")
def empty(name, loc, yaw=0.0):
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = "ARROWS"
    e.empty_display_size = 0.15
    marks.objects.link(e)
    e.location = loc
    # she faces the empty's -Y: a yaw of 90° turns -Y to +X
    e.rotation_euler = (0, 0, math.radians(yaw))
    return e
empty("座位", (HER.x, HER.y, SEAT_Z), 90)
empty("书桌", (nb.x, nb.y, DESK_Z))
empty("窗", ((WIN_X0 + WIN_X1) / 2, WALL_Y, (WIN_Z0 + WIN_Z1) / 2))

# ---------------------------------------------------------------- mirror the room left to right
# (built with the desk on the right wall; mirrored, the camera sees her left side, which her hair does not cover)
MX = Matrix.Scale(-1, 4, (1, 0, 0))
bpy.context.view_layer.update()  # matrix_world of what was just placed
done = set()
for ob in list(scene.objects):
    if ob.parent:
        continue
    ob.matrix_world = MX @ ob.matrix_world @ MX
    if ob.type == "MESH" and ob.data.name not in done:
        done.add(ob.data.name)
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        for v in bm.verts:
            v.co.x = -v.co.x
        bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
        bm.to_mesh(ob.data)
        bm.free()

bpy.context.view_layer.update()
path = os.path.join(OUT, "书房小样.blend")
bpy.ops.wm.save_as_mainfile(filepath=path)
print("saved", path)
