# Phrolova's study: a Victorian / gothic room for the study (书房) pipeline, built from free Poly Haven assets
# (CC0: https://polyhaven.com/license), with her desk, chair and the things she picks up placed exactly where the
# test room (sample_study.py) had them, so everything the app knows about sitting and writing still fits.
#
# The assets are not in the repository. Download them from Poly Haven (the 2k .blend of each model and texture,
# the 4k .hdr of each sky) into one folder laid out as
#   <assets>/models/<id>/<id>_2k.blend (+ textures/)   <assets>/textures/<id>/textures/<id>_diff_2k.jpg …
#   <assets>/hdris/<id>_4k.hdr
# then:
#   blender -b -P tools/blender/phrolova_study.py -- <assets> [<out folder>] [--quick]
# It writes <out>/弗洛洛的书房.blend (paths to the assets kept relative, so the folder can move as a whole), with one
# lighting per time of day (灯光_早晨 / 灯光_午后 / 灯光_傍晚 / 灯光_夜里, and a rainy-day twin of each daytime one:
# 灯光_早晨下雨 …) and three views (书桌旁, 窗边: her face from the window end of her desk, 门口: the whole room from
# the door) for study_export.py to render:
#   blender -b <out>/弗洛洛的书房.blend -P tools/blender/study_export.py -- --samples 256
# --quick makes the pictures small and fast (for trying a layout).
# --haze adds a thin haze to the air in the daytime lightings (sunbeams; greys the room, slow).
import bpy, bmesh, math, random, sys, os, glob
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
flags = {a for a in argv if a.startswith("--")}
pos = [a for a in argv if not a.startswith("--")]
if not pos:
    sys.exit("usage: blender -b -P phrolova_study.py -- <assets folder> [<out folder>] [--quick]")
ASSETS = os.path.abspath(pos[0])
OUT = os.path.abspath(pos[1] if len(pos) > 1 else os.path.dirname(ASSETS))
QUICK = "--quick" in flags
os.makedirs(OUT, exist_ok=True)
random.seed(11)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
missing = []

# ---------------------------------------------------------------- small helpers (as in sample_study.py)
def link(ob, coll=None):
    (coll or scene.collection).objects.link(ob)
    return ob

def node_mat(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    return m, nt, nt.nodes.get("Principled BSDF")

def principled(name, color, rough=0.5, metal=0.0, emit=None, emit_strength=0.0, alpha=1.0, sss=0.0, coat=0.0, sheen=0.0, transmission=0.0):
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
    if transmission:
        b.inputs["Transmission Weight"].default_value = transmission
    if alpha < 1:
        b.inputs["Alpha"].default_value = alpha
    return m

def emissive(name, color, strength):
    m, nt, b = node_mat(name)
    b.inputs["Base Color"].default_value = (0, 0, 0, 1)
    b.inputs["Emission Color"].default_value = (*color, 1)
    b.inputs["Emission Strength"].default_value = strength
    return m

def box(name, size, loc, mat=None, rot=(0, 0, 0), bevel=0.0, coll=None):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co = Vector((v.co.x * size[0], v.co.y * size[1], v.co.z * size[2]))
    bm.to_mesh(me)
    bm.free()
    ob = link(bpy.data.objects.new(name, me), coll)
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

def cyl(name, r, h, loc, mat=None, rot=(0, 0, 0), verts=32, r2=None, cap=True, coll=None):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=cap, cap_tris=False, segments=verts, radius1=r, radius2=r if r2 is None else r2, depth=h)
    bm.to_mesh(me)
    bm.free()
    ob = link(bpy.data.objects.new(name, me), coll)
    ob.location = loc
    ob.rotation_euler = rot
    for p in ob.data.polygons:
        p.use_smooth = True
    if mat:
        ob.data.materials.append(mat)
    return ob

def sphere(name, r, loc, mat=None, scale=(1, 1, 1), seg=24, coll=None):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=seg // 2, radius=r)
    bm.to_mesh(me)
    bm.free()
    ob = link(bpy.data.objects.new(name, me), coll)
    ob.location = loc
    ob.scale = scale
    for p in ob.data.polygons:
        p.use_smooth = True
    if mat:
        ob.data.materials.append(mat)
    return ob

def plane(name, sx, sy, loc, mat=None, rot=(0, 0, 0), coll=None):
    return box(name, (sx, sy, 0.0005), loc, mat, rot, coll=coll)

def rod(name, a, b, r, mat, verts=12):
    a, b = Vector(a), Vector(b)
    o = cyl(name, r, (b - a).length, (a + b) / 2, mat, verts=verts)
    o.rotation_mode = "QUATERNION"
    o.rotation_quaternion = Vector((0, 0, 1)).rotation_difference((b - a).normalized())
    return o

def coll(name, parent=None):
    c = bpy.data.collections.new(name)
    (parent or scene.collection).children.link(c)
    return c

def move_to(ob, c):
    for old in list(ob.users_collection):
        old.objects.unlink(ob)
    c.objects.link(ob)

# ---------------------------------------------------------------- Poly Haven textures as real-sized surfaces
def tex_file(tid, kind):
    hits = glob.glob(os.path.join(ASSETS, "textures", tid, "textures", f"{tid}_{kind}_*.*"))
    return hits[0] if hits else None

def surface(name, tid, tile, tint=None, tint_amount=0.0, rough_scale=1.0, bump=1.0, box_blend=0.25, rotate=0.0, darken=1.0, mult=None,
            flatten=None):
    """A material from a Poly Haven texture set, projected on the object's own axes (metres) in boxes, one picture
    every `tile` metres; tint mixes its colour towards `tint` (linear RGB) by tint_amount; darken multiplies it"""
    m, nt, b = node_mat(name)
    N, L = nt.nodes, nt.links
    diff = tex_file(tid, "diff")
    if not diff:
        missing.append(f"texture {tid}")
        b.inputs["Base Color"].default_value = (*(tint or (0.5, 0.45, 0.4)), 1)
        return m
    tc = N.new("ShaderNodeTexCoord")
    mp = N.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (1 / tile, 1 / tile, 1 / tile)
    mp.inputs["Rotation"].default_value = (0, 0, rotate)
    L.new(tc.outputs["Object"], mp.inputs["Vector"])

    def img(path, colour):
        n = N.new("ShaderNodeTexImage")
        n.image = bpy.data.images.load(path, check_existing=True)
        n.image.colorspace_settings.name = "sRGB" if colour else "Non-Color"
        n.projection = "BOX"
        n.projection_blend = box_blend
        L.new(mp.outputs["Vector"], n.inputs["Vector"])
        return n

    col = img(diff, True).outputs["Color"]
    if flatten:
        # pull the picture towards its own mean colour: (amount, mean linear RGB)
        fl = N.new("ShaderNodeMix"); fl.data_type = "RGBA"
        fl.inputs["Factor"].default_value = flatten[0]
        fl.inputs["B"].default_value = (*flatten[1], 1)
        L.new(col, fl.inputs["A"])
        col = fl.outputs["Result"]
    if tint is not None and tint_amount > 0:
        mix = N.new("ShaderNodeMix"); mix.data_type = "RGBA"; mix.blend_type = "COLOR"
        mix.inputs["Factor"].default_value = tint_amount
        mix.inputs["B"].default_value = (*tint, 1)
        L.new(col, mix.inputs["A"])
        col = mix.outputs["Result"]
    if darken != 1.0 or mult is not None:
        k = mult or (darken, darken, darken)
        mul = N.new("ShaderNodeMix"); mul.data_type = "RGBA"; mul.blend_type = "MULTIPLY"
        mul.inputs["Factor"].default_value = 1.0
        mul.inputs["B"].default_value = (*k, 1)
        L.new(col, mul.inputs["A"])
        col = mul.outputs["Result"]
    L.new(col, b.inputs["Base Color"])
    rough = tex_file(tid, "rough")
    if rough:
        r = img(rough, False)
        if rough_scale != 1.0:
            mm = N.new("ShaderNodeMath"); mm.operation = "MULTIPLY"; mm.inputs[1].default_value = rough_scale
            L.new(r.outputs["Color"], mm.inputs[0])
            L.new(mm.outputs[0], b.inputs["Roughness"])
        else:
            L.new(r.outputs["Color"], b.inputs["Roughness"])
    nor = tex_file(tid, "nor_gl")
    if nor and bump > 0:
        nm = N.new("ShaderNodeNormalMap")
        nm.inputs["Strength"].default_value = bump
        L.new(img(nor, False).outputs["Color"], nm.inputs["Color"])
        L.new(nm.outputs["Normal"], b.inputs["Normal"])
    return m

# ---------------------------------------------------------------- Poly Haven models
def model(pid, name, loc, yaw=0.0, scale=1.0, coll_=None, only=None, floor=True):
    """Appends a model, groups it under an empty called `name` at its footprint's middle (on the floor, or on what
    loc's z says), turned by yaw degrees: a model faces -Y as it comes, so yaw 90 faces +X, -90 faces -X"""
    files = glob.glob(os.path.join(ASSETS, "models", pid, f"{pid}_*.blend"))
    if not files:
        missing.append(f"model {pid}")
        return None
    with bpy.data.libraries.load(files[0], link=False) as (src, dst):
        dst.objects = src.objects
    obs = []
    for o in dst.objects:
        if o is None:
            continue
        # bone shapes of rigged assets and stashed helper meshes are not part of the thing
        if o.name.startswith("wdg_") or "_stash" in o.name or o.name.startswith("Sphere_stash"):
            bpy.data.objects.remove(o)
            continue
        if only and o.type == "MESH" and not any(k in o.name for k in only):
            bpy.data.objects.remove(o)
            continue
        obs.append(o)
    c = coll_ or scene.collection
    for o in obs:
        c.objects.link(o)
    bpy.context.view_layer.update()
    lo = Vector((1e9,) * 3)
    hi = Vector((-1e9,) * 3)
    for o in obs:
        if o.type != "MESH":
            continue
        for corner in o.bound_box:
            w = o.matrix_world @ Vector(corner)
            lo = Vector(map(min, lo, w))
            hi = Vector(map(max, hi, w))
    root = bpy.data.objects.new(name, None)
    c.objects.link(root)
    root.empty_display_size = 0.2
    base = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z if floor else (lo.z + hi.z) / 2))
    for o in obs:
        if o.parent is None:
            mw = o.matrix_world.copy()
            o.parent = root
            o.matrix_world = Matrix.Translation(-base) @ mw
    root.location = loc
    root.rotation_euler = (0, 0, math.radians(yaw))
    root.scale = (scale, scale, scale)
    root["size"] = list(hi - lo)
    bpy.context.view_layer.update()
    return root

def snap(root, side, wall, gap=0.004):
    """Moves a piece so its back just touches a wall: side "y+" (the back wall), "y-" (the front), "x-" (left) or "x+" (right)"""
    if not root:
        return root
    bpy.context.view_layer.update()
    lo, hi = world_bounds(meshes_of(root))
    if side == "y+":
        root.location.y += (wall - gap) - hi.y
    elif side == "x-":
        root.location.x += (wall + gap) - lo.x
    elif side == "x+":
        root.location.x += (wall - gap) - hi.x
    elif side == "y-":
        root.location.y += (wall + gap) - lo.y
    bpy.context.view_layer.update()
    return root

def meshes_of(root):
    return [o for o in root.children_recursive if o.type == "MESH"] if root else []

def world_bounds(obs):
    lo = Vector((1e9,) * 3)
    hi = Vector((-1e9,) * 3)
    for o in obs:
        for corner in o.bound_box:
            w = o.matrix_world @ Vector(corner)
            lo = Vector(map(min, lo, w))
            hi = Vector(map(max, hi, w))
    return lo, hi

def squash_below(root, cut, drop):
    """Shortens a piece of furniture by `drop` metres in its legs only: everything below `cut` metres (from its
    foot) is squeezed, the top keeps its shape"""
    if not root:
        return
    bpy.context.view_layer.update()
    k = (cut - drop) / cut
    for o in meshes_of(root):
        if o.data.users > 1:
            o.data = o.data.copy()
        to_root = root.matrix_world.inverted() @ o.matrix_world
        back = to_root.inverted()
        for v in o.data.vertices:
            p = to_root @ v.co
            p.z = p.z * k if p.z < cut else p.z - drop
            v.co = back @ p
    bpy.context.view_layer.update()

def shadow_through(mat):
    """Glass that lets the shadow rays through (a lamp inside a glass chimney still lights the room)"""
    if not mat or not mat.use_nodes:
        return
    nt = mat.node_tree
    out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output), None)
    if not out or not out.inputs["Surface"].is_linked:
        return
    src = out.inputs["Surface"].links[0].from_socket
    lp = nt.nodes.new("ShaderNodeLightPath")
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(lp.outputs["Is Shadow Ray"], mix.inputs["Fac"])
    nt.links.new(src, mix.inputs[1])
    nt.links.new(tr.outputs["BSDF"], mix.inputs[2])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])

# ---------------------------------------------------------------- materials made here
def glass_mat(name, rain):
    m, nt, b = node_mat(name)
    N, L = nt.nodes, nt.links
    b.inputs["Transmission Weight"].default_value = 1.0
    b.inputs["Roughness"].default_value = 0.0
    b.inputs["IOR"].default_value = 1.45
    b.inputs["Base Color"].default_value = (0.92, 0.95, 0.95, 1)
    if not rain:
        return m
    # rain drops: voronoi cells as bumps where a noise lets them be, stretched a little downwards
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
    gt = N.new("ShaderNodeMath"); gt.operation = "GREATER_THAN"; gt.inputs[1].default_value = 0.5
    L.new(mask.outputs["Fac"], gt.inputs[0])
    L.new(r.outputs["Result"], pw.inputs[0]); L.new(gt.outputs[0], pw.inputs[1])
    bump = N.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.6
    bump.inputs["Distance"].default_value = 0.004
    L.new(pw.outputs[0], bump.inputs["Height"])
    L.new(bump.outputs["Normal"], b.inputs["Normal"])
    return m

def paper_mat(name, lines="ruled"):
    m, nt, b = node_mat(name)
    N, L = nt.nodes, nt.links
    tc = N.new("ShaderNodeTexCoord")
    sep = N.new("ShaderNodeSeparateXYZ")
    L.new(tc.outputs["Object"], sep.inputs["Vector"])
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
    mix.inputs["A"].default_value = (0.86, 0.82, 0.72, 1)
    mix.inputs["B"].default_value = (0.35, 0.38, 0.5, 1) if lines == "ruled" else (0.15, 0.14, 0.14, 1)
    L.new(fac, mix.inputs["Factor"])
    L.new(mix.outputs["Result"], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = 0.9
    b.inputs["Subsurface Weight"].default_value = 0.1
    return m

def rug_mat(name):
    """A worn wine-red rug: the jacquard's pattern, a dark border and a gold band, frayed a little by noise"""
    m = surface(name, "quatrefoil_jacquard_fabric", 0.45, bump=0.6, darken=0.8)
    nt = m.node_tree
    N, L = nt.nodes, nt.links
    b = nt.nodes["Principled BSDF"]
    base = b.inputs["Base Color"].links[0].from_socket if b.inputs["Base Color"].is_linked else None
    pat = tex_file("floral_jacquard", "diff")
    if base and pat:
        # the field: wine red with faded rose-gold flowers, the damask's pattern used as the mask, woven through
        # the jacquard's own red
        tc0 = N.new("ShaderNodeTexCoord")
        mp = N.new("ShaderNodeMapping"); mp.inputs["Scale"].default_value = (1 / 1.1, 1 / 1.1, 1 / 1.1)
        L.new(tc0.outputs["Object"], mp.inputs["Vector"])
        im = N.new("ShaderNodeTexImage"); im.image = bpy.data.images.load(pat, check_existing=True)
        L.new(mp.outputs["Vector"], im.inputs["Vector"])
        bw = N.new("ShaderNodeRGBToBW"); L.new(im.outputs["Color"], bw.inputs["Color"])
        mr = N.new("ShaderNodeMapRange")
        mr.inputs["From Min"].default_value = 0.04; mr.inputs["From Max"].default_value = 0.09
        L.new(bw.outputs["Val"], mr.inputs["Value"])
        fm = N.new("ShaderNodeMix"); fm.data_type = "RGBA"
        fm.inputs["A"].default_value = (0.028, 0.003, 0.005, 1)
        fm.inputs["B"].default_value = (0.12, 0.032, 0.02, 1)
        L.new(mr.outputs["Result"], fm.inputs["Factor"])
        wv = N.new("ShaderNodeMix"); wv.data_type = "RGBA"; wv.blend_type = "OVERLAY"
        wv.inputs["Factor"].default_value = 0.35
        L.new(fm.outputs["Result"], wv.inputs["A"])
        L.new(base, wv.inputs["B"])
        base = wv.outputs["Result"]
    tc = N.new("ShaderNodeTexCoord")
    sep = N.new("ShaderNodeSeparateXYZ")
    L.new(tc.outputs["Generated"], sep.inputs["Vector"])
    # distance to the nearest edge, 0..0.5 across the rug
    def edge(axis):
        a = N.new("ShaderNodeMath"); a.operation = "SUBTRACT"; a.inputs[1].default_value = 0.5
        L.new(sep.outputs[axis], a.inputs[0])
        ab = N.new("ShaderNodeMath"); ab.operation = "ABSOLUTE"
        L.new(a.outputs[0], ab.inputs[0])
        s = N.new("ShaderNodeMath"); s.operation = "SUBTRACT"; s.inputs[0].default_value = 0.5
        L.new(ab.outputs[0], s.inputs[1])
        return s.outputs[0]
    mn = N.new("ShaderNodeMath"); mn.operation = "MINIMUM"
    L.new(edge("X"), mn.inputs[0]); L.new(edge("Y"), mn.inputs[1])
    ramp = N.new("ShaderNodeValToRGB")
    ramp.color_ramp.interpolation = "CONSTANT"
    els = ramp.color_ramp.elements
    els[0].position = 0.0; els[0].color = (0.03, 0.005, 0.004, 1)    # outer border
    els[1].position = 0.045; els[1].color = (0.16, 0.09, 0.025, 1)     # gold band
    e = els.new(0.06); e.color = (0.045, 0.008, 0.006, 1)              # inner border
    e = els.new(0.12); e.color = (1, 1, 1, 1)                        # the field: the fabric as it is
    L.new(mn.outputs[0], ramp.inputs["Fac"])
    if base:
        mul = N.new("ShaderNodeMix"); mul.data_type = "RGBA"
        gt = N.new("ShaderNodeMath"); gt.operation = "GREATER_THAN"; gt.inputs[1].default_value = 0.12
        L.new(mn.outputs[0], gt.inputs[0])
        L.new(gt.outputs[0], mul.inputs["Factor"])
        L.new(ramp.outputs["Color"], mul.inputs["A"])
        L.new(base, mul.inputs["B"])
        L.new(mul.outputs["Result"], b.inputs["Base Color"])
    # wool pile: matte, a soft red sheen (white sheen and the default gloss had made it look pink)
    for l in list(b.inputs["Roughness"].links):
        L.remove(l)
    b.inputs["Roughness"].default_value = 0.92
    b.inputs["Specular IOR Level"].default_value = 0.1
    b.inputs["Sheen Weight"].default_value = 0.12
    b.inputs["Sheen Tint"].default_value = (0.6, 0.12, 0.1, 1)
    return m

M = {
    "floor": surface("floor", "herringbone_parquet", 2.4, tint=(0.20, 0.10, 0.05), tint_amount=0.25, darken=0.75),
    # above the wainscot: a faded olive-gold damask (the jacquard's flowers, brightened; the plaster was too white
    # where the window light falls on the side wall)
    "wall": surface("wall", "floral_jacquard", 0.75, tint=(0.42, 0.36, 0.20), tint_amount=0.9, bump=0.15,
                    rough_scale=1.4, mult=(3.3, 2.9, 2.2), flatten=(0.4, (0.057, 0.056, 0.064))) if "--plaster" not in flags else
            surface("wall", "plastered_wall", 2.0, tint=(0.62, 0.52, 0.40), tint_amount=0.55, bump=0.5),
    "ceiling": surface("ceiling", "white_stucco", 2.0, tint=(0.66, 0.60, 0.52), tint_amount=0.4, bump=0.4),
    "panel": surface("panel", "dark_paneled_wood", 1.0, darken=0.9),
    "walnut": surface("walnut", "smoked_walnut_veneer", 1.0, rough_scale=0.8, mult=(0.38, 0.27, 0.22)),
    "walnut_dark": surface("walnut_dark", "smoked_walnut_veneer", 1.0, rough_scale=0.9, mult=(0.20, 0.13, 0.10)),
    "trim": surface("trim", "rosewood_veneer1", 1.5, tint=(0.10, 0.05, 0.03), tint_amount=0.5, darken=0.6),
    "velvet": surface("velvet", "velour_velvet", 0.35, tint=(0.33, 0.02, 0.04), tint_amount=0.85, darken=0.8),
    "rug": rug_mat("rug"),
    "glass_dry": glass_mat("glass_dry", rain=False),
    "glass_rain": glass_mat("glass_rain", rain=True),
    "brass": principled("brass", (0.80, 0.56, 0.26), 0.28, metal=1.0),
    "paper": paper_mat("paper", "ruled"),
    "score": paper_mat("score", "staff"),
    "cover": principled("cover", (0.12, 0.05, 0.06), 0.6),
    "flower": principled("flower", (0.55, 0.02, 0.03), 0.5, sss=0.3),
    "stem": principled("stem", (0.08, 0.2, 0.06), 0.6),
    "ink": principled("ink", (0.01, 0.01, 0.015), 0.05, coat=1.0),
}

# ---------------------------------------------------------------- the room
# Final layout (metres, +Y into the picture): her desk along the left wall, the window in the back wall, the camera
# near the left wall looking in. Her seat, desk top and the things she uses are where the test room had them.
LEFT_X, RIGHT_X, BACK_Y, FRONT_Y, CEIL = -1.24, 2.75, 1.6, -3.4, 3.0
WIN_X0, WIN_X1, WIN_Z0, WIN_Z1 = -0.90, 0.80, 0.80, 2.60
T = 0.34  # an old house's thick walls: a deep window recess
WAINSCOT = 0.95
DESK_Z = 0.75
HER = Vector((-0.30, 0.22, 0.0))
WX, WW = (WIN_X0 + WIN_X1) / 2, WIN_X1 - WIN_X0
# the door, in the front wall at the right: open into the room, a lamplit passage beyond
DOOR_X0, DOOR_X1, DOOR_Z = 1.52, 2.40, 2.24
room = coll("房间")

def R(name, size, loc, mat, **kw):
    return box(name, size, loc, mat, coll=room, **kw)

W, D = RIGHT_X - LEFT_X, BACK_Y - FRONT_Y
R("floor", (W + 0.4, D + 0.4, 0.02), ((LEFT_X + RIGHT_X) / 2, (FRONT_Y + BACK_Y) / 2, -0.01), M["floor"])
R("ceiling", (W + 0.4, D + 0.4, 0.02), ((LEFT_X + RIGHT_X) / 2, (FRONT_Y + BACK_Y) / 2, CEIL + 0.01), M["ceiling"])
# back wall around the window opening
R("wall_back_left", (WIN_X0 - LEFT_X + 0.2, T, CEIL), ((LEFT_X - 0.2 + WIN_X0) / 2, BACK_Y + T / 2, CEIL / 2), M["wall"])
R("wall_back_right", (RIGHT_X + 0.2 - WIN_X1, T, CEIL), ((WIN_X1 + RIGHT_X + 0.2) / 2, BACK_Y + T / 2, CEIL / 2), M["wall"])
R("wall_back_low", (WW, T, WIN_Z0), (WX, BACK_Y + T / 2, WIN_Z0 / 2), M["wall"])
R("wall_back_top", (WW, T, CEIL - WIN_Z1), (WX, BACK_Y + T / 2, (CEIL + WIN_Z1) / 2), M["wall"])
R("wall_left", (0.2, D + 0.4, CEIL), (LEFT_X - 0.1, (FRONT_Y + BACK_Y) / 2, CEIL / 2), M["wall"])
R("wall_right", (0.2, D + 0.4, CEIL), (RIGHT_X + 0.1, (FRONT_Y + BACK_Y) / 2, CEIL / 2), M["wall"])
R("wall_front_l", (DOOR_X0 - LEFT_X + 0.2, 0.2, CEIL), ((LEFT_X - 0.2 + DOOR_X0) / 2, FRONT_Y - 0.1, CEIL / 2), M["wall"])
R("wall_front_r", (RIGHT_X + 0.2 - DOOR_X1, 0.2, CEIL), ((DOOR_X1 + RIGHT_X + 0.2) / 2, FRONT_Y - 0.1, CEIL / 2), M["wall"])
R("wall_front_top", (DOOR_X1 - DOOR_X0, 0.2, CEIL - DOOR_Z), ((DOOR_X0 + DOOR_X1) / 2, FRONT_Y - 0.1, (CEIL + DOOR_Z) / 2), M["wall"])

# wainscot: dark panels to the dado rail, a skirting board, a picture rail, a cornice
def along_walls(name, depth, z0, z1, mat, skip_window=True, bevel=0.0):
    h = z1 - z0
    zc = (z0 + z1) / 2
    parts = []
    if skip_window and z1 > WIN_Z0:
        parts.append(R(f"{name}_back_l", (WIN_X0 - LEFT_X, depth, h), ((LEFT_X + WIN_X0) / 2, BACK_Y - depth / 2, zc), mat, bevel=bevel))
        parts.append(R(f"{name}_back_r", (RIGHT_X - WIN_X1, depth, h), ((WIN_X1 + RIGHT_X) / 2, BACK_Y - depth / 2, zc), mat, bevel=bevel))
    else:
        parts.append(R(f"{name}_back", (W, depth, h), ((LEFT_X + RIGHT_X) / 2, BACK_Y - depth / 2, zc), mat, bevel=bevel))
    parts.append(R(f"{name}_left", (depth, D, h), (LEFT_X + depth / 2, (FRONT_Y + BACK_Y) / 2, zc), mat, bevel=bevel))
    parts.append(R(f"{name}_right", (depth, D, h), (RIGHT_X - depth / 2, (FRONT_Y + BACK_Y) / 2, zc), mat, bevel=bevel))
    if z0 < DOOR_Z:
        parts.append(R(f"{name}_front_l", (DOOR_X0 - LEFT_X, depth, h), ((LEFT_X + DOOR_X0) / 2, FRONT_Y + depth / 2, zc), mat, bevel=bevel))
        parts.append(R(f"{name}_front_r", (RIGHT_X - DOOR_X1, depth, h), ((DOOR_X1 + RIGHT_X) / 2, FRONT_Y + depth / 2, zc), mat, bevel=bevel))
    else:
        parts.append(R(f"{name}_front", (W, depth, h), ((LEFT_X + RIGHT_X) / 2, FRONT_Y + depth / 2, zc), mat, bevel=bevel))
    return parts

along_walls("wainscot", 0.018, 0.0, WAINSCOT, M["panel"], skip_window=False)
along_walls("skirting", 0.03, 0.0, 0.16, M["trim"], skip_window=False, bevel=0.006)
along_walls("dado", 0.04, WAINSCOT - 0.02, WAINSCOT + 0.035, M["trim"], skip_window=False, bevel=0.01)
along_walls("picture_rail", 0.025, 2.46, 2.50, M["trim"], skip_window=False, bevel=0.006)
along_walls("cornice", 0.09, CEIL - 0.14, CEIL, M["trim"], skip_window=False, bevel=0.03)

# the window: plastered recess, a walnut frame of two casements with small panes and a transom, a deep sill
GLASS_Y = BACK_Y + T - 0.10
R("reveal_l", (0.02, T, WIN_Z1 - WIN_Z0), (WIN_X0 + 0.01, BACK_Y + T / 2, (WIN_Z0 + WIN_Z1) / 2), M["wall"])
R("reveal_r", (0.02, T, WIN_Z1 - WIN_Z0), (WIN_X1 - 0.01, BACK_Y + T / 2, (WIN_Z0 + WIN_Z1) / 2), M["wall"])
R("reveal_t", (WW, T, 0.02), (WX, BACK_Y + T / 2, WIN_Z1 - 0.01), M["wall"])
# the sill on top of the panelling's rail (the panelling runs on under the window, so that is where the eye takes the
# sill to be, and where her hands go: about her hips in her heels), deep into the recess to the glass
SILL_Z = WAINSCOT + 0.035
R("sill", (WW + 0.16, T + 0.08, 0.05), (WX, BACK_Y + T / 2 - 0.04, SILL_Z - 0.025), M["walnut_dark"], bevel=0.01)
fw = 0.075
TRANSOM = WIN_Z1 - 0.50
for nm, size, loc in [
    ("frame_l", (fw, 0.09, WIN_Z1 - WIN_Z0), (WIN_X0 + fw / 2, GLASS_Y, (WIN_Z0 + WIN_Z1) / 2)),
    ("frame_r", (fw, 0.09, WIN_Z1 - WIN_Z0), (WIN_X1 - fw / 2, GLASS_Y, (WIN_Z0 + WIN_Z1) / 2)),
    ("frame_t", (WW, 0.09, fw), (WX, GLASS_Y, WIN_Z1 - fw / 2)),
    ("frame_b", (WW, 0.11, fw + 0.02), (WX, GLASS_Y, WIN_Z0 + (fw + 0.02) / 2)),
    ("transom", (WW, 0.09, 0.07), (WX, GLASS_Y, TRANSOM)),
    ("meeting_stile", (0.09, 0.10, TRANSOM - WIN_Z0), (WX, GLASS_Y - 0.005, (WIN_Z0 + TRANSOM) / 2)),
]:
    R(nm, size, loc, M["walnut_dark"], bevel=0.006)
# muntins: each casement three panes across, four up; the transom four across (the cross bars a little shallower
# than the upright ones: where faces of both lie in one plane, Cycles shades the crossings black)
for side in (-1, 1):
    x0, x1 = (WIN_X0 + fw, WX - 0.045) if side < 0 else (WX + 0.045, WIN_X1 - fw)
    for k in (1, 2):
        x = x0 + (x1 - x0) * k / 3
        R(f"muntin_v{side}{k}", (0.022, 0.05, TRANSOM - WIN_Z0 - fw), (x, GLASS_Y, (WIN_Z0 + fw + TRANSOM) / 2), M["walnut_dark"])
    for k in (1, 2, 3):
        z = WIN_Z0 + fw + (TRANSOM - 0.035 - WIN_Z0 - fw) * k / 4
        R(f"muntin_h{side}{k}", (x1 - x0, 0.044, 0.022), ((x0 + x1) / 2, GLASS_Y, z), M["walnut_dark"])
for k in (1, 2, 3):
    x = WIN_X0 + fw + (WW - 2 * fw) * k / 4
    R(f"muntin_t{k}", (0.022, 0.05, WIN_Z1 - TRANSOM - fw), (x, GLASS_Y, (TRANSOM + WIN_Z1 - fw) / 2), M["walnut_dark"])
glass_dry = R("glass_dry", (WW, 0.006, WIN_Z1 - WIN_Z0), (WX, GLASS_Y + 0.012, (WIN_Z0 + WIN_Z1) / 2), M["glass_dry"])
glass_rain = R("glass_rain", (WW, 0.006, WIN_Z1 - WIN_Z0), (WX, GLASS_Y + 0.012, (WIN_Z0 + WIN_Z1) / 2), M["glass_rain"])

# curtains: heavy wine-red velvet, pulled to both sides, from a brass pole above the window
ROD_Z = 2.80
def curtain(name, x0, width, folds, gather):
    """A velvet panel hanging from the pole to the floor; folds deepen where it is gathered (gather 0..1 along it)"""
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    nx, nz = 80, 40
    H = ROD_Z - 0.02
    rows = []
    for j in range(nz + 1):
        z = H * j / nz
        row = []
        for i in range(nx + 1):
            u = i / nx
            g = 0.6 + 0.8 * (gather if u > 0.5 else 1 - gather)
            amp = 0.045 * g * (0.85 + 0.3 * (1 - j / nz))
            x = x0 + width * u
            y = BACK_Y - 0.13 + amp * math.sin(u * folds * 2 * math.pi + 0.7 * math.sin(z * 2.1))
            row.append(bm.verts.new((x, y, z + 0.005)))
        rows.append(row)
    for j in range(nz):
        for i in range(nx):
            bm.faces.new((rows[j][i], rows[j][i + 1], rows[j + 1][i + 1], rows[j + 1][i]))
    bm.to_mesh(me)
    bm.free()
    ob = link(bpy.data.objects.new(name, me), room)
    for p in ob.data.polygons:
        p.use_smooth = True
    ob.data.materials.append(M["velvet"])
    sol = ob.modifiers.new("sol", "SOLIDIFY"); sol.thickness = 0.008
    return ob

curtain("curtain_l", LEFT_X + 0.06, WIN_X0 + 0.16 - LEFT_X - 0.06, 6, 0.2)
curtain("curtain_r", WIN_X1 - 0.18, 0.40, 7, 0.8)
cyl("curtain_pole", 0.016, (WIN_X1 + 0.32) - (LEFT_X + 0.03), ((LEFT_X + 0.03 + WIN_X1 + 0.32) / 2, BACK_Y - 0.13, ROD_Z), M["brass"], rot=(0, math.pi / 2, 0), verts=16, coll=room)
sphere("finial_r", 0.03, (WIN_X1 + 0.34, BACK_Y - 0.13, ROD_Z), M["brass"], coll=room)


# rain outside: thin streaks between the glass and the street (only on in the night's lighting)
rain_m = principled("rain", (0.8, 0.85, 0.9), 0.1, transmission=1.0)
rain_objs = []
for i in range(500):
    x = random.uniform(WX - 2.5, WX + 2.5)
    y = random.uniform(BACK_Y + T + 0.4, BACK_Y + 6)
    z = random.uniform(-0.5, 4.0)
    rain_objs.append(cyl("rain", 0.0012, random.uniform(0.15, 0.35), (x, y, z), rain_m, rot=(0.0, 0.10, 0), verts=4, cap=False))

# ---------------------------------------------------------------- furniture
furn = coll("家具")

# her desk, made here to the size her poses were tuned on: walnut, a green leather top with a gilt line, two
# drawers towards her, turned legs
def lathe(name, prof, loc, mat, seg=24, coll_=None):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    rings = [[bm.verts.new((r * math.cos(2 * math.pi * k / seg), r * math.sin(2 * math.pi * k / seg), z)) for k in range(seg)] for z, r in prof]
    for a, b in zip(rings, rings[1:]):
        for k in range(seg):
            bm.faces.new((a[k], a[(k + 1) % seg], b[(k + 1) % seg], b[k]))
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])
    bm.to_mesh(me)
    bm.free()
    ob = link(bpy.data.objects.new(name, me), coll_)
    for f in ob.data.polygons:
        f.use_smooth = True
    ob.location = loc
    ob.data.materials.append(mat)
    return ob

def group(name, parts, coll_):
    root = link(bpy.data.objects.new(name, None), coll_)
    for o in parts:
        o.parent = root
    return root

# the door: a moulded casing round the opening, panelled reveals, a four-panel walnut door standing open against the
# right wall, a brass knob; beyond it a short passage, its walls papered like the room, a lamp on its far wall
DW = DOOR_X1 - DOOR_X0
DXC = (DOOR_X0 + DOOR_X1) / 2
for nm, size, loc in [
    ("casing_l", (0.10, 0.035, DOOR_Z + 0.10), (DOOR_X0 - 0.05, FRONT_Y + 0.0175, (DOOR_Z + 0.10) / 2)),
    ("casing_r", (0.10, 0.035, DOOR_Z + 0.10), (DOOR_X1 + 0.05, FRONT_Y + 0.0175, (DOOR_Z + 0.10) / 2)),
    ("casing_t", (DW + 0.30, 0.05, 0.14), (DXC, FRONT_Y + 0.025, DOOR_Z + 0.10)),
]:
    R(nm, size, loc, M["trim"], bevel=0.008)
for nm, size, loc in [
    ("door_reveal_l", (0.02, 0.2, DOOR_Z), (DOOR_X0 + 0.01, FRONT_Y - 0.1, DOOR_Z / 2)),
    ("door_reveal_r", (0.02, 0.2, DOOR_Z), (DOOR_X1 - 0.01, FRONT_Y - 0.1, DOOR_Z / 2)),
    ("door_reveal_t", (DW, 0.2, 0.02), (DXC, FRONT_Y - 0.1, DOOR_Z - 0.01)),
    ("threshold", (DW, 0.22, 0.012), (DXC, FRONT_Y - 0.1, 0.006)),
]:
    R(nm, size, loc, M["walnut_dark"])
LEAF_W, LEAF_T = DW - 0.02, 0.045
leaf = []
leaf.append(box("door_leaf", (LEAF_W, LEAF_T, DOOR_Z - 0.02), (LEAF_W / 2, 0, (DOOR_Z - 0.02) / 2), M["walnut"], bevel=0.004))
for k, (zc, hh) in enumerate([(0.52, 0.72), (1.55, 1.0)]):
    for sx in (-1, 1):
        for sy in (-1, 1):
            leaf.append(box(f"door_panel{k}", (LEAF_W / 2 - 0.13, 0.012, hh), (LEAF_W / 2 + sx * (LEAF_W / 4 - 0.01), sy * (LEAF_T / 2 + 0.004), zc), M["walnut_dark"], bevel=0.01))
for sy in (-1, 1):
    leaf.append(sphere("door_knob", 0.03, (LEAF_W - 0.07, sy * (LEAF_T / 2 + 0.04), 1.0), M["brass"], seg=16))
    leaf.append(cyl("door_rose", 0.032, 0.012, (LEAF_W - 0.07, sy * (LEAF_T / 2 + 0.006), 1.0), M["brass"], rot=(math.pi / 2, 0, 0), verts=24))
door = group("门", leaf, room)
# hinged at the right of the opening, swung in until it nearly meets the right wall
door.location = (DOOR_X1 - 0.01, FRONT_Y + 0.03, 0.01)
door.rotation_euler = (0, 0, math.radians(180 - 98))
# the passage
PASS_Y0, PASS_Y1 = FRONT_Y - 0.2, FRONT_Y - 2.4
PX0, PX1 = DOOR_X0 - 1.6, DOOR_X1 + 0.3
R("pass_floor", (PX1 - PX0, PASS_Y0 - PASS_Y1, 0.02), ((PX0 + PX1) / 2, (PASS_Y0 + PASS_Y1) / 2, -0.01), M["floor"])
R("pass_ceiling", (PX1 - PX0, PASS_Y0 - PASS_Y1, 0.02), ((PX0 + PX1) / 2, (PASS_Y0 + PASS_Y1) / 2, CEIL + 0.01), M["ceiling"])
R("pass_far", (PX1 - PX0, 0.1, CEIL), ((PX0 + PX1) / 2, PASS_Y1 - 0.05, CEIL / 2), M["wall"])
R("pass_end_l", (0.1, PASS_Y0 - PASS_Y1, CEIL), (PX0 - 0.05, (PASS_Y0 + PASS_Y1) / 2, CEIL / 2), M["wall"])
R("pass_end_r", (0.1, PASS_Y0 - PASS_Y1, CEIL), (PX1 + 0.05, (PASS_Y0 + PASS_Y1) / 2, CEIL / 2), M["wall"])
R("pass_wainscot", (PX1 - PX0, 0.018, WAINSCOT), ((PX0 + PX1) / 2, PASS_Y1 + 0.009, WAINSCOT / 2), M["panel"])
R("pass_dado", (PX1 - PX0, 0.04, 0.055), ((PX0 + PX1) / 2, PASS_Y1 + 0.02, WAINSCOT + 0.0075), M["trim"], bevel=0.01)

leather = principled("desk_leather", (0.012, 0.032, 0.018), 0.86)
leather.node_tree.nodes["Principled BSDF"].inputs["Specular IOR Level"].default_value = 0.3
_ln = leather.node_tree.nodes
_nz = _ln.new("ShaderNodeTexNoise"); _nz.inputs["Scale"].default_value = 180; _nz.inputs["Detail"].default_value = 6
_bp = _ln.new("ShaderNodeBump"); _bp.inputs["Strength"].default_value = 0.08
leather.node_tree.links.new(_nz.outputs["Fac"], _bp.inputs["Height"])
leather.node_tree.links.new(_bp.outputs["Normal"], _ln["Principled BSDF"].inputs["Normal"])
DESK_D, DESK_L, DESK_YC = 0.62, 1.50, 0.20
DX0, DX1 = LEFT_X + 0.006, LEFT_X + 0.006 + DESK_D
DY0, DY1 = DESK_YC - DESK_L / 2, DESK_YC + DESK_L / 2
TOP_T, APRON_H = 0.035, 0.11
dparts = [
    box("desk_top", (DESK_D, DESK_L, TOP_T), ((DX0 + DX1) / 2, DESK_YC, DESK_Z - TOP_T / 2), M["walnut"], bevel=0.008, coll=furn),
    box("desk_leather", (DESK_D - 0.12, DESK_L - 0.14, 0.001), ((DX0 + DX1) / 2, DESK_YC, DESK_Z + 0.0005), leather, coll=furn),
]
for nm, size, loc in [("gilt_a", (0.004, DESK_L - 0.15, 0.0012), (DX0 + 0.065, DESK_YC, DESK_Z + 0.0006)),
                      ("gilt_b", (0.004, DESK_L - 0.15, 0.0012), (DX1 - 0.065, DESK_YC, DESK_Z + 0.0006)),
                      ("gilt_c", (DESK_D - 0.13, 0.004, 0.0012), ((DX0 + DX1) / 2, DY0 + 0.075, DESK_Z + 0.0006)),
                      ("gilt_d", (DESK_D - 0.13, 0.004, 0.0012), ((DX0 + DX1) / 2, DY1 - 0.075, DESK_Z + 0.0006))]:
    dparts.append(box(nm, size, loc, M["brass"], coll=furn))
AZ = DESK_Z - TOP_T - APRON_H / 2
dparts += [
    box("apron_front", (0.022, DESK_L - 0.09, APRON_H), (DX1 - 0.04, DESK_YC, AZ), M["walnut"], bevel=0.003, coll=furn),
    box("apron_back", (0.022, DESK_L - 0.09, APRON_H), (DX0 + 0.04, DESK_YC, AZ), M["walnut"], coll=furn),
    box("apron_l", (DESK_D - 0.09, 0.022, APRON_H), ((DX0 + DX1) / 2, DY0 + 0.04, AZ), M["walnut"], coll=furn),
    box("apron_r", (DESK_D - 0.09, 0.022, APRON_H), ((DX0 + DX1) / 2, DY1 - 0.04, AZ), M["walnut"], coll=furn),
]
for k, yy in enumerate((DESK_YC - 0.33, DESK_YC + 0.33)):
    dparts.append(box(f"drawer{k}", (0.012, 0.50, APRON_H - 0.025), (DX1 - 0.025, yy, AZ), M["walnut"], bevel=0.004, coll=furn))
    dparts.append(sphere(f"drawer_knob{k}", 0.011, (DX1 - 0.012, yy, AZ), M["brass"], seg=12, coll=furn))
LEG_H = DESK_Z - TOP_T - APRON_H
prof = [(0.0, 0.016), (0.012, 0.021), (0.03, 0.023), (0.05, 0.016), (0.09, 0.015), (0.30, 0.019), (0.42, 0.022),
        (0.44, 0.026), (0.46, 0.019), (0.50, 0.024), (0.52, 0.020), (LEG_H - 0.02, 0.022), (LEG_H, 0.022)]
for i, (lx, ly) in enumerate([(DX0 + 0.045, DY0 + 0.045), (DX0 + 0.045, DY1 - 0.045), (DX1 - 0.045, DY0 + 0.045), (DX1 - 0.045, DY1 - 0.045)]):
    dparts.append(lathe(f"desk_leg{i}", prof, (lx, ly, 0), M["walnut"], coll_=furn))
    dparts.append(box(f"leg_block{i}", (0.05, 0.05, APRON_H), (lx, ly, AZ), M["walnut"], bevel=0.003, coll=furn))
desk = group("书桌_desk", dparts, furn)
chair = model("dining_chair_02", "椅子", (HER.x + 0.06, HER.y, 0), yaw=-90, coll_=furn)

# against the back wall, right of the window: a gothic commode (candles on it at night), a portrait above
commode = snap(model("GothicCommode_01", "柜子", (1.68, BACK_Y - 0.31, 0), yaw=0, coll_=furn), "y+", BACK_Y)
snap(model("fancy_picture_frame_02", "画_肖像", (1.68, BACK_Y - 0.05, 1.72), yaw=0, coll_=furn, floor=False), "y+", BACK_Y)

# the right wall, in the corner: a tall walnut bookcase, full
BC_Y0, BC_Y1, BC_D, BC_H = 0.50, 1.56, 0.36, 2.32
BC_X = RIGHT_X - BC_D / 2
SHELVES = [0.13, 0.50, 0.87, 1.24, 1.61, 1.98]
bc = [
    box("bc_side0", (BC_D, 0.03, BC_H), (BC_X, BC_Y0 + 0.015, BC_H / 2), M["walnut"], bevel=0.004, coll=furn),
    box("bc_side1", (BC_D, 0.03, BC_H), (BC_X, BC_Y1 - 0.015, BC_H / 2), M["walnut"], bevel=0.004, coll=furn),
    box("bc_back", (0.012, BC_Y1 - BC_Y0, BC_H), (RIGHT_X - 0.006, (BC_Y0 + BC_Y1) / 2, BC_H / 2), M["walnut"], coll=furn),
    box("bc_plinth", (BC_D + 0.02, BC_Y1 - BC_Y0 + 0.02, 0.11), (BC_X - 0.01, (BC_Y0 + BC_Y1) / 2, 0.055), M["walnut"], bevel=0.006, coll=furn),
    box("bc_cornice", (BC_D + 0.05, BC_Y1 - BC_Y0 + 0.06, 0.07), (BC_X - 0.025, (BC_Y0 + BC_Y1) / 2, BC_H + 0.035), M["walnut"], bevel=0.015, coll=furn),
]
for i, z in enumerate(SHELVES[1:] + [BC_H - 0.02]):
    bc.append(box(f"bc_shelf{i}", (BC_D - 0.01, BC_Y1 - BC_Y0 - 0.06, 0.025), (BC_X, (BC_Y0 + BC_Y1) / 2, z), M["walnut"], bevel=0.003, coll=furn))

def load_books(pid, prefix):
    files = glob.glob(os.path.join(ASSETS, "models", pid, f"{pid}_*.blend"))
    if not files:
        missing.append(f"model {pid}")
        return []
    with bpy.data.libraries.load(files[0], link=False) as (src, dst):
        dst.objects = [n for n in src.objects if n.startswith(prefix)]
    return [o for o in dst.objects if o and o.type == "MESH"]

# rows of old leather-bound volumes: one encyclopedia set, recoloured per run (oxblood, bottle green, navy, tan,
# black) with its gilt lettering kept, standing spine-out; now and then a short pile lying flat or one leaning
BOOK_TINTS = [None, ((0.25, 0.04, 0.03), 0.55), ((0.06, 0.12, 0.07), 0.5), ((0.04, 0.06, 0.16), 0.55),
              ((0.16, 0.07, 0.03), 0.55), ((0.0, 0.0, 0.0), 0.3), ((0.25, 0.04, 0.03), 0.4)]

def book_variants(base):
    """Copies of a book cover material: the diffuse texture pushed to another hue and darkened, gilt (metallic) kept"""
    out = []
    for tint in BOOK_TINTS:
        if tint is None:
            out.append(base)
            continue
        (col, dark) = tint
        m = base.copy()
        nt = m.node_tree
        N, L = nt.nodes, nt.links
        b = next(n for n in N if n.type == "BSDF_PRINCIPLED")
        diff = next((n for n in N if n.type == "TEX_IMAGE" and n.image and "_diff" in n.image.name), None)
        metal = next((n for n in N if n.type == "TEX_IMAGE" and n.image and "metal" in n.image.name), None)
        if diff is None:
            out.append(m)
            continue
        c = N.new("ShaderNodeMix"); c.data_type = "RGBA"; c.blend_type = "COLOR"
        c.inputs["Factor"].default_value = 0.0 if col == (0, 0, 0) else 0.92
        c.inputs["B"].default_value = (*col, 1)
        L.new(diff.outputs["Color"], c.inputs["A"])
        d = N.new("ShaderNodeMix"); d.data_type = "RGBA"; d.blend_type = "MULTIPLY"
        d.inputs["Factor"].default_value = 1.0
        d.inputs["B"].default_value = (dark, dark, dark, 1)
        L.new(c.outputs["Result"], d.inputs["A"])
        res = d.outputs["Result"]
        if metal is not None:
            k = N.new("ShaderNodeMix"); k.data_type = "RGBA"
            L.new(metal.outputs["Color"], k.inputs["Factor"])
            L.new(res, k.inputs["A"])
            L.new(diff.outputs["Color"], k.inputs["B"])
            res = k.outputs["Result"]
        L.new(res, b.inputs["Base Color"])
        out.append(m)
    return out

STAND = Matrix(((0, 1, 0), (-1, 0, 0), (0, 0, 1)))     # local x (thickness) -> -Y, y (spine at -y) -> +X, z up
FLAT = Matrix(((0, 1, 0), (0, 0, 1), (1, 0, 0)))       # thickness up, spine still to the room, height along Y

def put_book(t, mat, rot, s, x_front, y, z):
    """A copy of book t with cover mat, turned by rot and scaled s, its box's low corner at (x_front, y, z)"""
    b = t.copy()
    furn.objects.link(b)
    if mat is not None and b.material_slots:
        b.material_slots[0].link = "OBJECT"
        b.material_slots[0].material = mat
    b.rotation_euler = rot.to_euler()
    b.scale = (s, s, s)
    mw = Matrix.LocRotScale(None, rot.to_quaternion(), Vector((s, s, s)))
    pts = [mw @ Vector(c) for c in t.bound_box]
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    b.location = Vector((x_front, y, z)) - lo
    return hi - lo

def fill_shelf(templates, mats, z, y0, y1, x_front):
    y = y0 + random.uniform(0.0, 0.03)
    while True:
        mat = random.choice(mats)
        s = random.choice([1.0, 1.0, 0.9, 0.8, 0.72])
        run = random.randint(4, 11)
        if random.random() < 0.12:
            # a short pile lying flat, spines out
            if y + 0.24 * s > y1:
                break
            zz = z
            for k in range(random.randint(2, 4)):
                size = put_book(random.choice(templates), random.choice(mats), FLAT, s * random.uniform(0.85, 1.0),
                                x_front + random.uniform(0.0, 0.02), y, zz)
                zz += size.z + 0.001
            y += 0.24 * s + 0.02
            continue
        for k in range(run):
            t = random.choice(templates)
            if y + t.dimensions[0] * s > y1:
                return
            size = put_book(t, mat, STAND, s, x_front + random.uniform(0.0, 0.015), y, z)
            y += size.y + random.uniform(0.0, 0.002)
        if random.random() < 0.25 and y + 0.08 < y1:
            # the last of the run leaning on it
            lean = Matrix.Rotation(math.radians(-random.uniform(10, 18)), 3, "X") @ STAND
            size = put_book(random.choice(templates), mat, lean, s, x_front + 0.01, y + 0.002, z)
            y += size.y + 0.01
        y += random.choice([0.0, 0.0, 0.004, 0.012])

book_t = load_books("book_encyclopedia_set_01", "book_encyclopedia_set_01_book")
if book_t:
    for t in book_t:
        t.location = (0, 0, 0)
        t.rotation_euler = (0, 0, 0)
    mats = book_variants(book_t[0].material_slots[0].material)
    for i, z in enumerate(SHELVES):
        # leave room for the brass vase on the fourth shelf
        fill_shelf(book_t, mats, z + 0.0125, BC_Y0 + 0.035, BC_Y1 - (0.26 if i == 3 else 0.04), RIGHT_X - BC_D + 0.025)
model("brass_vase_04", "铜瓶", (BC_X - 0.06, BC_Y1 - 0.12, SHELVES[3] + 0.0125), yaw=20, coll_=furn)
# a reading chair and a tall side table with tea, between her and the commode
# (far enough from the tea table that she can pass between them to the gramophone)
model("GreenChair_01", "扶手椅", (1.70, 0.02, 0), yaw=-37, coll_=furn)
model("side_table_tall_01", "茶几", (1.02, 0.80, 0), yaw=10, coll_=furn)
# the tea set as it comes is laid out for a bigger table (its plates hung in the air off this one): only the teapot
# and a cup on its saucer, a little smaller, set down on the table top
TEA_AT, TEA_TOP = Vector((1.02, 0.80)), 0.762
tea = model("tea_set_01", "茶具", (TEA_AT.x, TEA_AT.y, TEA_TOP), yaw=30, coll_=furn, only=["teapot_01", "cup_small_01", "saucer_circular_04"])

def set_down(root, part, at, turn=0.0, k=1.0, z=TEA_TOP, also=()):
    """Puts one piece of a set (and what goes with it: a lid) down with the middle of its foot at `at` on the table,
    turned by `turn` degrees and shrunk by k about that middle"""
    pieces = [o for o in meshes_of(root) if o.name.endswith(part) or any(o.name.endswith(a) for a in also)]
    main = [o for o in pieces if o.name.endswith(part)]
    if not main:
        return
    lo, hi = world_bounds(main)
    pivot = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
    M = Matrix.Translation(pivot) @ Matrix.Rotation(math.radians(turn), 4, "Z") @ Matrix.Scale(k, 4) @ Matrix.Translation(-pivot)
    M = Matrix.Translation(Vector((TEA_AT.x + at[0], TEA_AT.y + at[1], z)) - pivot) @ M
    for o in pieces:
        o.matrix_world = M @ o.matrix_world
    bpy.context.view_layer.update()

if tea:
    set_down(tea, "teapot_01", (-0.08, -0.025), k=0.82, also=["teapot_01_lid"])
    set_down(tea, "saucer_circular_04", (0.105, 0.065), k=0.82)
    set_down(tea, "cup_small_01", (0.105, 0.065), turn=-30, k=0.82, z=TEA_TOP + 0.012)
# on the commode: candelabra, mantel clock
TOP = 1.21
model("brass_candleholders", "烛台", (1.28, BACK_Y - 0.28, TOP), yaw=0, coll_=furn, only=["candleholder_02"])
model("mantel_clock_01", "座钟", (2.06, BACK_Y - 0.26, TOP), yaw=-8, coll_=furn)
# ---------------------------------------------------------------- her gramophone and her violin's stand
def sweep(name, pts, radii, mat, seg=48, coll_=None, petals=0):
    """A tube along a path (a list of points), its radius at each point; open at both ends. With petals, its wide end
    is fluted into that many soft lobes (a morning-glory horn). Each vertex gets an attribute "along" (0..1)"""
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    pts = [Vector(p) for p in pts]
    # frames carried along the path (no twist)
    t0 = (pts[1] - pts[0]).normalized()
    n = t0.orthogonal().normalized()
    rings = []
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        n = (n - t * n.dot(t)).normalized()
        b = t.cross(n)
        r = radii[i]
        u = i / (len(pts) - 1)
        flute = (lambda k: 1 + 0.06 * u ** 3 * abs(math.cos(math.pi * petals * k / seg))) if petals else (lambda k: 1)
        rings.append([bm.verts.new(p + (n * math.cos(2 * math.pi * k / seg) + b * math.sin(2 * math.pi * k / seg)) * r * flute(k)) for k in range(seg)])
    for a, c in zip(rings, rings[1:]):
        for k in range(seg):
            bm.faces.new((a[k], a[(k + 1) % seg], c[(k + 1) % seg], c[k]))
    bm.to_mesh(me)
    bm.free()
    along = me.attributes.new("along", "FLOAT", "POINT")
    along.data.foreach_set("value", [i / (len(pts) - 1) for i in range(len(pts)) for _ in range(seg)])
    ob = link(bpy.data.objects.new(name, me), coll_)
    for f in ob.data.polygons:
        f.use_smooth = True
    ob.data.materials.append(mat)
    return ob

def horn_mat():
    """Brass, going dark and dull down into the horn's throat"""
    m, nt, b = node_mat("gram_horn")
    N, L = nt.nodes, nt.links
    at = N.new("ShaderNodeAttribute"); at.attribute_name = "along"
    ramp = N.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.35
    ramp.color_ramp.elements[0].color = (0.06, 0.035, 0.015, 1)
    ramp.color_ramp.elements[1].position = 0.92
    ramp.color_ramp.elements[1].color = (0.80, 0.56, 0.26, 1)
    L.new(at.outputs["Fac"], ramp.inputs["Fac"])
    L.new(ramp.outputs["Color"], b.inputs["Base Color"])
    b.inputs["Metallic"].default_value = 1.0
    rr = N.new("ShaderNodeMapRange")
    rr.inputs["To Min"].default_value = 0.6
    rr.inputs["To Max"].default_value = 0.3
    L.new(at.outputs["Fac"], rr.inputs["Value"])
    L.new(rr.outputs["Result"], b.inputs["Roughness"])
    return m

def bezier(a, b, c, d, k):
    """k points along a cubic curve"""
    out = []
    for i in range(k):
        u = i / (k - 1)
        out.append(a * (1 - u) ** 3 + b * 3 * u * (1 - u) ** 2 + c * 3 * u * u * (1 - u) + d * u ** 3)
    return out

def record_mat():
    """Black shellac: glossy, its grooves as fine rings (a bump and a faint sheen across them)"""
    m, nt, b = node_mat("gram_record")
    N, L = nt.nodes, nt.links
    b.inputs["Base Color"].default_value = (0.008, 0.008, 0.009, 1)
    b.inputs["Roughness"].default_value = 0.22
    b.inputs["Coat Weight"].default_value = 0.4
    tc = N.new("ShaderNodeTexCoord")
    ln = N.new("ShaderNodeVectorMath"); ln.operation = "LENGTH"
    L.new(tc.outputs["Object"], ln.inputs[0])
    mul = N.new("ShaderNodeMath"); mul.operation = "MULTIPLY"; mul.inputs[1].default_value = 2600.0
    L.new(ln.outputs["Value"], mul.inputs[0])
    sn = N.new("ShaderNodeMath"); sn.operation = "SINE"
    L.new(mul.outputs[0], sn.inputs[0])
    bp = N.new("ShaderNodeBump"); bp.inputs["Strength"].default_value = 0.05; bp.inputs["Distance"].default_value = 0.0002
    L.new(sn.outputs[0], bp.inputs["Height"])
    L.new(bp.outputs["Normal"], b.inputs["Normal"])
    b.inputs["Anisotropic"].default_value = 0.6
    return m

def make_gramophone(at, yaw_deg):
    """An old horn gramophone: a walnut case with brass corners and a crank, a felt turntable with a record, a brass
    tone arm, and a brass horn rising from the back corner and flaring out over the record toward the room"""
    parts = []
    W_, D_, H_ = 0.32, 0.32, 0.13
    parts.append(box("gram_plinth", (W_ + 0.024, D_ + 0.024, 0.02), (0, 0, 0.01), M["walnut_dark"], bevel=0.004))
    parts.append(box("gram_case", (W_, D_, H_ - 0.02), (0, 0, 0.02 + (H_ - 0.02) / 2), M["walnut"], bevel=0.005))
    parts.append(box("gram_top", (W_ + 0.01, D_ + 0.01, 0.012), (0, 0, H_ - 0.006), M["walnut_dark"], bevel=0.003))
    for sx in (-1, 1):
        for sy in (-1, 1):
            parts.append(box("gram_corner", (0.014, 0.014, H_ - 0.03), (sx * (W_ / 2 - 0.001), sy * (D_ / 2 - 0.001), 0.02 + (H_ - 0.03) / 2), M["brass"]))
    # its crank, on the right side
    parts.append(cyl("gram_crank_axle", 0.007, 0.04, (W_ / 2 + 0.02, 0.0, 0.075), M["brass"], rot=(0, math.pi / 2, 0), verts=12))
    parts.append(box("gram_crank_arm", (0.008, 0.075, 0.01), (W_ / 2 + 0.04, -0.03, 0.075), M["brass"]))
    parts.append(cyl("gram_crank_knob", 0.009, 0.04, (W_ / 2 + 0.06, -0.065, 0.075), M["walnut_dark"], rot=(0, math.pi / 2, 0), verts=12))
    # the turntable: felt, a record, its label, the spindle
    parts.append(cyl("gram_platter", 0.128, 0.01, (-0.02, -0.02, H_ + 0.005), principled("gram_felt", (0.09, 0.015, 0.02), 0.95), verts=72))
    parts.append(cyl("gram_record", 0.124, 0.002, (-0.02, -0.02, H_ + 0.011), record_mat(), verts=96))
    parts.append(cyl("gram_label", 0.043, 0.0006, (-0.02, -0.02, H_ + 0.0123), principled("gram_label", (0.42, 0.05, 0.05), 0.55), verts=48))
    parts.append(cyl("gram_spindle", 0.0035, 0.018, (-0.02, -0.02, H_ + 0.018), M["brass"], verts=12))
    # the tone arm: a post at the back right, the arm reaching to the record's edge, the sound box on its end
    post = Vector((W_ / 2 - 0.045, D_ / 2 - 0.045, H_))
    parts.append(cyl("gram_post", 0.017, 0.045, post + Vector((0, 0, 0.0225)), M["brass"], verts=24))
    parts.append(cyl("gram_post_cap", 0.021, 0.008, post + Vector((0, 0, 0.049)), M["brass"], verts=24))
    head = Vector((0.06, -0.075, H_ + 0.03))
    parts.append(rod("gram_arm", post + Vector((0, 0, 0.05)), head + Vector((0, 0, 0.012)), 0.0065, M["brass"]))
    sb = cyl("gram_soundbox", 0.027, 0.012, head + Vector((0, 0, 0.004)), M["brass"], verts=32)
    sb.rotation_mode = "QUATERNION"
    sb.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(Vector((0.55, -0.45, 0.7)).normalized())
    parts.append(sb)
    parts.append(cyl("gram_soundbox_face", 0.022, 0.002, head + Vector((0.004, -0.003, 0.008)), principled("gram_mica", (0.55, 0.50, 0.40), 0.2, metal=0.3), verts=32,
                     rot=sb.rotation_quaternion.to_euler()))
    # the horn: up from the post and back, then over and out toward the front left, its bell wide open
    a = post + Vector((0, 0, 0.055))
    path = bezier(a, a + Vector((0, 0.05, 0.20)), a + Vector((-0.12, 0.04, 0.34)), a + Vector((-0.34, -0.10, 0.36)), 40)
    radii = [0.015 + 0.15 * (i / 39) ** 3.2 for i in range(40)]
    horn = sweep("gram_horn", path, radii, horn_mat(), seg=64, petals=10)
    sol = horn.modifiers.new("sol", "SOLIDIFY"); sol.thickness = 0.0015
    parts.append(horn)
    # a rolled rim on the bell
    t_end = (path[-1] - path[-2]).normalized()
    n0 = t_end.orthogonal().normalized()
    b0 = t_end.cross(n0)
    ring = [path[-1] + (n0 * math.cos(2 * math.pi * k / 72) + b0 * math.sin(2 * math.pi * k / 72)) * radii[-1] for k in range(73)]
    parts.append(sweep("gram_horn_rim", ring, [0.0035] * len(ring), M["brass"], seg=12))
    root = group("留声机", parts, furn)
    root.location = at
    root.rotation_euler = (0, 0, math.radians(yaw_deg))
    return root

gramophone = make_gramophone(Vector((1.67, BACK_Y - 0.30, TOP)), 0)

def make_violin_stand(at, yaw_deg):
    """A turned walnut violin stand: three feet, a slim post, a cradle with two padded arms and a neck rest"""
    parts = []
    for k in range(3):
        ang = 2 * math.pi * k / 3 + 0.3
        foot = Vector((math.cos(ang) * 0.19, math.sin(ang) * 0.19, 0.012))
        parts.append(rod("vs_leg", Vector((0, 0, 0.09)), foot, 0.008, M["walnut_dark"]))
        parts.append(sphere("vs_foot", 0.012, foot, M["walnut_dark"], scale=(1, 1, 0.7), seg=12))
    parts.append(lathe("vs_post", [(0.08, 0.014), (0.10, 0.018), (0.13, 0.012), (0.48, 0.010), (0.50, 0.014), (0.52, 0.010)], (0, 0, 0), M["walnut_dark"], coll_=furn))
    # the cradle: a bar across, padded ends turned up, where the violin's lower bout rests
    parts.append(box("vs_bar", (0.24, 0.024, 0.016), (0, 0, 0.53), M["walnut_dark"], bevel=0.004))
    pad = principled("vs_felt", (0.20, 0.03, 0.04), 0.95)
    for sx in (-1, 1):
        parts.append(box("vs_arm", (0.02, 0.05, 0.06), (sx * 0.12, -0.01, 0.56), M["walnut_dark"], bevel=0.004))
        parts.append(box("vs_pad", (0.022, 0.052, 0.02), (sx * 0.12, -0.01, 0.595), pad, bevel=0.006))
    # the neck rest, up behind: a stem leaning back, a padded fork where the violin's neck lies (it leans back
    # VIOLIN_LEAN, its tail on the bar)
    parts.append(rod("vs_stem", Vector((0, 0.01, 0.53)), Vector((0, 0.128, 0.895)), 0.007, M["walnut_dark"]))
    for sx in (-1, 1):
        parts.append(rod("vs_fork", Vector((0, 0.128, 0.895)), Vector((sx * 0.022, 0.124, 0.93)), 0.006, M["walnut_dark"]))
    # the bow's hook, out to the side: the bow hangs there upright, its tip by the feet
    parts.append(rod("vs_hook", Vector((0, 0, 0.62)), Vector((0.145, 0.02, 0.62)), 0.005, M["walnut_dark"]))
    parts.append(rod("vs_hook_end", Vector((0.145, 0.02, 0.62)), Vector((0.152, 0.02, 0.64)), 0.004, M["walnut_dark"]))
    root = group("琴架", parts, furn)
    root.location = at
    root.rotation_euler = (0, 0, math.radians(yaw_deg))
    return root

# by the window, its violin facing into the room: she takes it from there and plays by the window
VIOLIN_AT, VIOLIN_YAW = Vector((0.42, 1.25, 0)), -30
violin_stand = make_violin_stand(VIOLIN_AT, VIOLIN_YAW)

# the front wall, seen behind her from the window end of her desk: a tall clock in the corner, a gothic cabinet with
# a picture over it, the door open to the passage
snap(model("vintage_grandfather_clock_01", "落地钟", (-0.90, FRONT_Y + 0.25, 0), yaw=180, coll_=furn), "y-", FRONT_Y)
snap(model("GothicCabinet_01", "矮柜", (0.42, FRONT_Y + 0.3, 0), yaw=180, coll_=furn), "y-", FRONT_Y)
snap(model("fancy_picture_frame_01", "画_门边", (0.42, FRONT_Y + 0.03, 1.78), yaw=180, coll_=furn, floor=False), "y-", FRONT_Y)
model("marble_bust_01", "半身像", (BC_X - 0.02, (BC_Y0 + BC_Y1) / 2, BC_H + 0.07), yaw=-70, scale=0.75, coll_=furn)
# on the sill: a small plant and a candle
model("potted_plant_04", "多肉", (WX + 0.55, BACK_Y + 0.10, SILL_Z), yaw=0, coll_=furn)
model("wooden_candlestick", "窗台蜡烛", (WX - 0.55, BACK_Y + 0.08, SILL_Z), yaw=0, coll_=furn)
# pictures above her desk
snap(model("fancy_picture_frame_01", "画_风景", (LEFT_X + 0.03, 0.45, 1.62), yaw=90, coll_=furn, floor=False), "x-", LEFT_X)
snap(model("ornate_mirror_01", "镜子", (LEFT_X + 0.02, -0.30, 1.55), yaw=90, scale=0.8, coll_=furn, floor=False), "x-", LEFT_X)

# rug under her chair and desk
rug = R("rug", (2.0, 2.6, 0.012), (-0.25, 0.10, 0.006), M["rug"], bevel=0.004)
rug.location.z = 0.006

# ---------------------------------------------------------------- on the desk
lamp = model("vintage_oil_lamp", "油灯", (-1.10, -0.42, DESK_Z), yaw=0, scale=0.65, coll_=furn)
if lamp:
    for o in meshes_of(lamp):
        for s in o.material_slots:
            if s.material and "glass" in s.material.name.lower():
                shadow_through(s.material)
vase = model("ceramic_vase_03", "花瓶", (-1.06, 0.86, DESK_Z), yaw=0, scale=0.7, coll_=furn)
# red spider lilies in it (her flower): curled petals round long stamens, on bare stems
def lily(base, height, lean, turn):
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
for k in range(5):
    lily(Vector((-1.06, 0.86, DESK_Z + 0.26)), random.uniform(0.16, 0.26), random.uniform(0.03, 0.08), random.uniform(0, 2 * math.pi))
# books and the binder at the back of the desk, scores spread under them
books = model("book_encyclopedia_set_01", "书_一排", (-1.10, 0.52, DESK_Z), yaw=90, scale=0.9, coll_=furn)
model("binder_notebook", "皮本子", (-0.88, 0.70, DESK_Z + 0.002), yaw=70, coll_=furn, only=["binder_notebook_closed"])
for k in range(4):
    plane(f"score{k}", 0.297, 0.21, Vector((-0.98 - 0.01 * k, 0.66 + 0.02 * k, DESK_Z + 0.002 + 0.0008 * k)), M["score"], rot=(0, 0, math.radians(-80 - 9 * k)), coll=furn)
# her open notebook in front of her: two ruled pages on a dark cover
nb = Vector((HER.x - 0.50, 0.20, DESK_Z + 0.004))
for side, dy in ((0, -0.11), (1, 0.11)):
    plane(f"notebook_page{side}", 0.24, 0.21, nb + Vector((0, dy, 0.002 + 0.004 * side)), M["paper"], rot=(0.04 * (1 if side else -1), 0, math.radians(90)), coll=furn)
box("notebook_cover", (0.25, 0.45, 0.006), nb + Vector((0, 0, -0.001)), M["cover"], coll=furn)
cyl("inkwell", 0.025, 0.045, Vector((-1.12, 0.05, DESK_Z + 0.0225)), principled("inkwell_glass", (0.05, 0.05, 0.06), 0.05, transmission=0.6), verts=6, coll=furn)
cyl("ink", 0.021, 0.03, Vector((-1.12, 0.05, DESK_Z + 0.016)), M["ink"], verts=6, coll=furn)

# ---------------------------------------------------------------- her things (drawn live by the app)
# Built exactly as in sample_study.py, in its unmirrored coordinates, then mirrored the same way: the pen, the cup and
# the open paperback, whose shapes and places the hand poses were tuned on.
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
    link(ob)
    for m in order:
        ob.data.materials.append(mats[m])
    for p in ob.data.polygons:
        p.use_smooth = True
    me.set_sharp_from_angle(angle=math.radians(40))
    ob.location = loc
    ob.rotation_euler = rot
    return ob

props = coll("道具")
ceramic = principled("ceramic", (0.82, 0.8, 0.74), 0.25, coat=0.6)
tea_m = principled("tea", (0.12, 0.05, 0.02), 0.05)
# (in the test room's coordinates: x is mirrored at the end)
S_NB = Vector((0.80, 0.20, DESK_Z + 0.004))
pen = make_pen("笔", S_NB + Vector((-0.06, 0.16, 0.012)), rot=(math.pi / 2, 0, math.radians(30)))
S_MUG = Vector((0.78, 0.50, DESK_Z))
def make_mug(name, base, seg=48):
    """The sample's mug (radius 4 cm, 9 cm tall, 4 mm wall: her hand poses were tuned on it) as old porcelain: a wine
    band between gold lines, a gold rim; the bands are faces with their own materials, so they survive the export"""
    mats = {
        "porcelain": ceramic,
        "gold": principled("mug_gold", (0.86, 0.62, 0.28), 0.22, metal=1.0),
        "wine": principled("mug_wine", (0.20, 0.015, 0.025), 0.2, coat=0.6),
    }
    order = list(mats)
    R, r_in, H = 0.04, 0.036, 0.09
    # (height, radius, material of the band up to here): outside up, over the lip, inside down
    prof = [(0.0, 0.034, "porcelain"), (0.0, R, "porcelain"), (0.003, R, "porcelain"), (0.060, R, "porcelain"),
            (0.060, R, "gold"), (0.062, R, "gold"), (0.062, R, "wine"), (0.077, R, "wine"), (0.077, R, "gold"),
            (0.079, R, "gold"), (0.079, R, "porcelain"), (0.085, R, "porcelain"), (0.085, R, "gold"), (H, R, "gold"),
            (H, r_in, "gold"), (H - 0.004, r_in, "porcelain"), (0.006, r_in, "porcelain")]
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    rings = [[bm.verts.new((rr * math.cos(2 * math.pi * k / seg), rr * math.sin(2 * math.pi * k / seg), z)) for k in range(seg)]
             for z, rr, _ in prof]
    for i in range(1, len(rings)):
        a, b = rings[i - 1], rings[i]
        for k in range(seg):
            f = bm.faces.new((a[k], a[(k + 1) % seg], b[(k + 1) % seg], b[k]))
            f.material_index = order.index(prof[i][2])
    # the foot's middle and the inside's floor
    for ring, z, flip in ((rings[0], 0.0, True), (rings[-1], 0.006, False)):
        c = bm.verts.new((0, 0, z))
        for k in range(seg):
            vs = (ring[k], c, ring[(k + 1) % seg]) if flip else (ring[(k + 1) % seg], c, ring[k])
            bm.faces.new(vs).material_index = order.index("porcelain")
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(me)
    bm.free()
    ob = link(bpy.data.objects.new(name, me))
    for m in order:
        ob.data.materials.append(mats[m])
    for pl in ob.data.polygons:
        pl.use_smooth = True
    me.set_sharp_from_angle(angle=math.radians(40))
    ob.location = base
    return ob

mug = make_mug("mug", S_MUG)
cyl("tea", 0.0358, 0.004, S_MUG + Vector((0, 0, 0.075)), tea_m)
handle = link(bpy.data.objects.new("mug_handle", bpy.data.meshes.new("h")))
bmt = bmesh.new()
Rr, rr, nu, nv = 0.028, 0.006, 24, 10
vs = []
for i in range(nu):
    a = 2 * math.pi * i / nu
    ring = []
    for j in range(nv):
        b = 2 * math.pi * j / nv
        ring.append(bmt.verts.new(((Rr + rr * math.cos(b)) * math.cos(a), rr * math.sin(b), (Rr + rr * math.cos(b)) * math.sin(a))))
    vs.append(ring)
for i in range(nu):
    for j in range(nv):
        bmt.faces.new((vs[i][j], vs[(i + 1) % nu][j], vs[(i + 1) % nu][(j + 1) % nv], vs[i][(j + 1) % nv]))
bmt.to_mesh(handle.data)
bmt.free()
for p in handle.data.polygons:
    p.use_smooth = True
handle.data.materials.append(ceramic)
handle.location = S_MUG + Vector((0.045, 0, 0.045))
handle.scale = (0.7, 1, 1.0)

def join(objs, name):
    bpy.ops.object.select_all(action="DESELECT")
    for ob in objs:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.convert(target="MESH")
    bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = name
    return ob

move_to(pen, props)
cup_parts = [scene.objects[n] for n in ("mug", "tea", "mug_handle")]
for ob in cup_parts:
    move_to(ob, props)
cup = join(cup_parts, "杯子")
S_BOOK = Vector((0.80, -0.22, DESK_Z))
BOOK_YAW = math.radians(90 + 12)
cover_m = principled("book_cover", (0.18, 0.06, 0.07), 0.6)
pages_m = principled("pages", (0.85, 0.82, 0.74), 0.9)
halves = []
for side in (-1, 1):
    tilt = math.radians(6) * -side
    place = Matrix.Translation(S_BOOK) @ Matrix.Rotation(BOOK_YAW, 4, "Z") @ Matrix.Rotation(tilt, 4, "Y")
    cov = box("书" if side < 0 else "book_cover_r", (0.13, 0.19, 0.003), (0, 0, 0), cover_m)
    cov.matrix_world = place @ Matrix.Translation((side * 0.065, 0, 0.0015))
    pg = box("book_pages_%d" % side, (0.124, 0.182, 0.009), (0, 0, 0), pages_m, bevel=0.002)
    pg.matrix_world = place @ Matrix.Translation((side * 0.063, 0, 0.0075))
    halves += [cov, pg]
halves.append(cyl("book_spine", 0.006, 0.19, S_BOOK + Vector((0, 0, 0.004)), cover_m, rot=(math.radians(90), 0, BOOK_YAW)))
for ob in halves:
    move_to(ob, props)
book = join(halves, "书")

MX = Matrix.Scale(-1, 4, (1, 0, 0))
bpy.context.view_layer.update()
for ob in (pen, cup, book):
    ob.matrix_world = MX @ ob.matrix_world @ MX
    if ob.data.users > 1:
        ob.data = ob.data.copy()
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    for v in bm.verts:
        v.co.x = -v.co.x
    bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    bm.to_mesh(ob.data)
    bm.free()

# ---------------------------------------------------------------- stand-ins: what hides her legs and catches her shadow
# Plain boxes where the desk, the floor and the wall beside her are (hidden in the pictures); the furniture's own
# meshes are far too detailed for the app. Her chair is the exception (chair_proxies below): she sits in it.
proxy = coll("替身")
desk_lo, desk_hi = world_bounds(meshes_of(desk)) if desk else (Vector((LEFT_X, -0.57, 0)), Vector((-0.63, 0.97, DESK_Z)))
P = lambda name, size, loc: box(name, size, loc, None, coll=proxy)
P("desk_top", (desk_hi.x - desk_lo.x, desk_hi.y - desk_lo.y, 0.05), ((desk_lo.x + desk_hi.x) / 2, (desk_lo.y + desk_hi.y) / 2, DESK_Z - 0.025))
P("desk_apron", (0.03, desk_hi.y - desk_lo.y - 0.08, 0.12), (desk_hi.x - 0.03, (desk_lo.y + desk_hi.y) / 2, DESK_Z - 0.11))
for i, yy in enumerate((desk_lo.y + 0.045, desk_hi.y - 0.045)):
    P(f"desk_leg{i}", (0.05, 0.05, DESK_Z - 0.05), (desk_hi.x - 0.045, yy, (DESK_Z - 0.05) / 2))
def coarse(ob, ratio):
    """A stand-in's mesh made coarse (decimated to `ratio`), baked"""
    if ratio < 1:
        mod = ob.modifiers.new("coarse", "DECIMATE")
        mod.ratio = ratio
        bpy.context.view_layer.update()
        baked = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        ob.modifiers.remove(mod)
        ob.data = baked
    ob.data.materials.clear()
    return ob

def chair_proxies(root, ratio=0.25):
    """
    Her chair's stand-ins, from its own mesh, in three: its seat (chair_seat), its back (chair_back) and its legs
    (chair_legs). Two boxes did not do. The slab that stood for the back was thinner than the upholstered back and
    stood behind its front, with a gap over the seat's box: her two long skirt tails slipped through the gap and
    hung behind the chair, and in the pictures she was drawn over the chair's back where it should hide her.
    The back's stand-in has a frame of its own, leaning as the back leans: what her clothes lie against in the app
    is each stand-in's bounds in its own frame (furniture.ts), the seat's down to the floor.
    The chair faces -X here (its back at +X). Returns the cushion's top.
    """
    bm = bmesh.new()
    dg = bpy.context.evaluated_depsgraph_get()
    for o in ([root] if root.type == "MESH" else []) + meshes_of(root):
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        me.transform(o.matrix_world)
        bm.from_mesh(me)
        ev.to_mesh_clear()
    bm.verts.ensure_lookup_table()
    span = lambda vs: (Vector([min(v.co[k] for v in vs) for k in range(3)]), Vector([max(v.co[k] for v in vs) for k in range(3)]))
    lo, hi = span(bm.verts)
    # the highest point in front of the back is the cushion's top
    seat_top = max((v.co.z for v in bm.verts if v.co.x < hi.x - 0.25 and v.co.z < 0.7), default=0.46)
    # its loose parts: what stands on the floor and ends under the cushion's top is a leg, what ends at the cushion's
    # top and stops short of the back is the seat, the rest is the back
    seen, legs, seat, back = set(), [], [], []
    for v in bm.verts:
        if v.index in seen:
            continue
        part, stack = [], [v]
        seen.add(v.index)
        while stack:
            x = stack.pop()
            part.append(x)
            for e in x.link_edges:
                y = e.other_vert(x)
                if y.index not in seen:
                    seen.add(y.index)
                    stack.append(y)
        plo, phi = span(part)
        (legs if plo.z < 0.05 and phi.z < seat_top else seat if phi.z <= seat_top + 0.01 and phi.x < hi.x - 0.19 else back).extend(part)

    def piece(name, verts, frame=None):
        keep = set(v.index for v in verts)
        nb = bm.copy()
        nb.verts.ensure_lookup_table()
        bmesh.ops.delete(nb, geom=[v for v in nb.verts if v.index not in keep], context="VERTS")
        if frame is not None:
            nb.transform(frame.inverted())
        me = bpy.data.meshes.new(name)
        nb.to_mesh(me)
        nb.free()
        ob = bpy.data.objects.new(name, me)
        proxy.objects.link(ob)
        if frame is not None:
            ob.matrix_world = frame
        return coarse(ob, ratio)

    if seat:
        piece("chair_seat", seat)
    if back:
        # the lean that makes it thinnest front to back is the back's own (its frame: z up along it, from its foot)
        thin = lambda a: (lambda xs: max(xs) - min(xs))([v.co.x * math.cos(a) - v.co.z * math.sin(a) for v in back])
        lean = min((math.radians(i * 0.5) for i in range(61)), key=thin)
        blo, bhi = span(back)
        piece("chair_back", back, Matrix.Translation(((blo.x + bhi.x) / 2, (blo.y + bhi.y) / 2, blo.z)) @ Matrix.Rotation(lean, 4, "Y"))
    if legs:
        piece("chair_legs", legs)
    bm.free()
    return seat_top

if chair:
    chair_proxies(chair)
else:
    P("chair_seat", (0.45, 0.44, 0.12), (HER.x + 0.025, HER.y, 0.41))
    P("chair_back", (0.05, 0.38, 0.47), (HER.x + 0.30, HER.y, 0.735))
P("floor", (W, D, 0.02), ((LEFT_X + RIGHT_X) / 2, (FRONT_Y + BACK_Y) / 2, -0.01))
P("rug", (2.0, 2.6, 0.012), (-0.25, 0.10, 0.006))
P("wall_left", (0.05, D, CEIL), (LEFT_X - 0.025, (FRONT_Y + BACK_Y) / 2, CEIL / 2))

def mesh_proxy(name, roots, ratio):
    """A stand-in made from pieces of furniture's own meshes, joined and made coarse (decimated to `ratio`)"""
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    bm = bmesh.new()
    for root in roots:
        for o in ([root] if root.type == "MESH" else []) + meshes_of(root):
            ev = o.evaluated_get(dg)
            me = ev.to_mesh()
            me.transform(o.matrix_world)
            bm.from_mesh(me)
            ev.to_mesh_clear()
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    proxy.objects.link(ob)
    return coarse(ob, ratio)

# what she walks among when she gets up: the armchair, the tea table, the commode and gramophone, her violin's stand,
# the bookcase (they hide her where they stand in front of her, and take her shadow)
by_name = lambda n: bpy.data.objects.get(n)
for pname, names, ratio in (
    ("armchair", ["扶手椅"], 0.06),
    ("tea_table", ["茶几"], 0.15),
    ("commode", ["柜子", "留声机"], 0.05),
    ("violin_stand", ["琴架"], 0.5),
):
    roots = [by_name(n) for n in names if by_name(n)]
    if roots:
        mesh_proxy(pname, roots, ratio)
P("bookcase", (BC_D, BC_Y1 - BC_Y0, BC_H), (BC_X, (BC_Y0 + BC_Y1) / 2, BC_H / 2))

# her spots: her seat (facing the desk, -X), the middle of her notebook, the window
marks = coll("标记")
def empty(name, loc, yaw=0.0):
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = "ARROWS"
    e.empty_display_size = 0.15
    marks.objects.link(e)
    e.location = loc
    # she faces the empty's -Y: yaw -90 turns -Y to -X
    e.rotation_euler = (0, 0, math.radians(yaw))
    return e
SEAT_Z = 0.46
empty("座位", (HER.x, HER.y, SEAT_Z), -90)
empty("书桌", (nb.x, nb.y, DESK_Z))
empty("窗", (WX, BACK_Y + T / 2, (WIN_Z0 + WIN_Z1) / 2))

# where she goes when she gets up from her desk (she faces each one's -Y): beside her chair, where she gets up and sits
# down again; at the window looking out; at the gramophone (its tone arm and crank, which she reaches for); by her
# violin's stand, where she plays (琴托: the stand's cradle, where the violin rests). "路·<place>·<n>" are the turns of her way
# there from where she gets up, in order (none: straight there).
empty("起身", (HER.x + 0.10, HER.y + 0.48, 0), 180)
empty("窗前", (WX, BACK_Y - 0.45, 0), 180)
# the middle of the sill's front edge, on its top
empty("窗台", (WX, BACK_Y - 0.08, SILL_Z))
gram = gramophone.matrix_world
empty("唱片机", (gram.translation.x - 0.07, BACK_Y - 0.84, 0), 180)
empty("唱臂", gram @ Vector((0.06, -0.075, 0.16)))
empty("唱片", gram @ Vector((-0.02, -0.02, 0.141)))
empty("摇柄", gram @ Vector((0.22, -0.065, 0.075)))
# the commode's top at its front edge, on her left of the gramophone: her other hand rests there while she leans in
c_lo, c_hi = world_bounds(meshes_of(commode))
empty("柜沿", (gram.translation.x - 0.26, c_lo.y + 0.03, TOP))
empty("路·唱片机·1", (0.40, 0.32, 0))
empty("路·唱片机·2", (1.30, 0.40, 0))
stand_m = violin_stand.matrix_world
empty("琴托", stand_m @ Vector((0, -0.01, 0.58)), VIOLIN_YAW)
# a little way out from the stand into the room (clear of her chair, as seen from her desk), facing the door
empty("小提琴", (VIOLIN_AT.x + 0.08, VIOLIN_AT.y - 0.36, 0), 25)

# ---------------------------------------------------------------- her violin and its bow, on the stand
# The violin is a downloaded model (glTF/GLB) in <assets>/violin or beside the assets folder (书房素材/violin), e.g.
# "Violin" by Voldepreuss, https://sketchfab.com/3d-models/violin-0162dea1b1044cd281c57af5e5fc2046 (CC BY 4.0: say
# so wherever the room is shared). Without one, no violin (she does not play). The bow is made here. Both are her
# things (道具): drawn live by the app, which takes them off the stand when she plays.
VIOLIN_LEN, VIOLIN_LEAN = 0.59, math.radians(17)

def find_violin():
    for d in (os.path.join(ASSETS, "violin"), os.path.join(os.path.dirname(ASSETS), "violin"), os.path.join(os.path.dirname(ASSETS), "小提琴")):
        for pat in ("*.glb", "*.gltf"):
            hits = sorted(glob.glob(os.path.join(d, pat)))
            if hits:
                return hits[0]
    return None

def import_violin(path):
    """The model as one mesh in world space, laid in the stand's cradle: its tail on the bar, leaning back into the
    fork, the strings toward the room. Which way is which comes from its shape: the longest side is its length, the
    wider end the body, and the bridge stands out on the strings side."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new if o.type == "MESH"]
    if not meshes:
        return None
    bpy.context.view_layer.update()
    for o in meshes:
        mw = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = mw
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    if ob.data.users > 1:
        ob.data = ob.data.copy()
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for o in new:
        if o is not ob and o.name in bpy.data.objects:
            bpy.data.objects.remove(o, do_unlink=True)
    ob.name = "小提琴"
    move_to(ob, props)
    co = [v.co.copy() for v in ob.data.vertices]
    mn = Vector((min(c[i] for c in co) for i in range(3)))
    mx = Vector((max(c[i] for c in co) for i in range(3)))
    size = mx - mn
    ax = max(range(3), key=lambda i: size[i])
    dep = min(range(3), key=lambda i: size[i])
    wid = 3 - ax - dep
    L = size[ax]
    t = [(c[ax] - mn[ax]) / L for c in co]
    spread = lambda pts: (max(pts) - min(pts)) if pts else 0.0
    low_wide = spread([c[wid] for c, k in zip(co, t) if k < 0.25]) > spread([c[wid] for c, k in zip(co, t) if k > 0.75])
    along = Vector([1.0 if i == ax else 0.0 for i in range(3)]) * (1 if low_wide else -1)
    # the strings side: along the neck (two thirds of the way up) the fingerboard lies flat and wide on it, the
    # neck's back is round and narrow
    neck = [c for c, k in zip(co, t) if abs((k if low_wide else 1 - k) - 0.70) < 0.05]
    lo, hi = min(c[dep] for c in neck), max(c[dep] for c in neck)
    near = lambda edge: spread([c[wid] for c in neck if abs(c[dep] - edge) < 0.2 * (hi - lo)])
    front = Vector([1.0 if i == dep else 0.0 for i in range(3)]) * (1 if near(hi) > near(lo) else -1)
    # the middle of the body's depth, at its lower bout
    bout = [c[dep] for c, k in zip(co, t) if abs((k if low_wide else 1 - k) - 0.15) < 0.05]
    mid = (min(bout) + max(bout)) / 2
    tail = Vector(((mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2))
    tail[ax] = mn[ax] if low_wide else mx[ax]
    tail[dep] = mid
    def basis(x, y):
        z = x.cross(y).normalized()
        return Matrix((x, y, z)).transposed().to_4x4()
    # in the stand's space: up and back along its length, the strings forward (-Y) and a little up
    to_along = Vector((0, math.sin(VIOLIN_LEAN), math.cos(VIOLIN_LEAN)))
    to_front = Vector((0, -math.cos(VIOLIN_LEAN), math.sin(VIOLIN_LEAN)))
    turn = basis(to_along, to_front) @ basis(along, front).inverted()
    k = VIOLIN_LEN / L
    place = violin_stand.matrix_world @ Matrix.Translation((0, -0.01, 0.548)) @ turn @ Matrix.Scale(k, 4) @ Matrix.Translation(-tail)
    ob.data.transform(place)
    ob.data.update()
    ob.matrix_world = Matrix.Identity(4)
    print(f"[书房] 小提琴：{os.path.basename(path)}，{len(ob.data.polygons)} 面，原长 {L:.3f} → {VIOLIN_LEN} m")
    return ob

def make_bow(name, L=0.745):
    """A violin bow, frog end at the origin, along +Z to its tip, the hair on the -Y side: a pernambuco stick bent a
    little toward the hair, an ebony frog with a silver button, a pale ribbon of hair"""
    wood = principled("bow_stick", (0.20, 0.07, 0.03), 0.35, coat=0.5)
    ebony = principled("bow_frog", (0.02, 0.018, 0.016), 0.3, coat=0.4)
    silver = principled("bow_silver", (0.8, 0.8, 0.78), 0.25, metal=1.0)
    hair = principled("bow_hair", (0.86, 0.83, 0.74), 0.7, sheen=0.3)
    parts = []
    n = 14
    pts = []
    for i in range(n + 1):
        z = 0.012 + (L - 0.012) * i / n
        pts.append(Vector((0, -0.006 * math.sin(math.pi * i / n), z)))
    for i in range(n):
        r = 0.0043 - 0.0015 * (i + 0.5) / n
        parts.append(rod(f"{name}_stick", pts[i], pts[i + 1], r, wood, verts=10))
    parts.append(cyl(f"{name}_button", 0.0042, 0.02, (0, 0, 0.01), silver, verts=16))
    parts.append(box(f"{name}_frog", (0.011, 0.017, 0.048), (0, -0.0105, 0.045), ebony, bevel=0.002))
    parts.append(box(f"{name}_head", (0.008, 0.013, 0.022), (0, -0.006, L - 0.008), wood, bevel=0.002))
    a, b = Vector((0, -0.0185, 0.07)), Vector((0, -0.0115, L - 0.02))
    rib = box(f"{name}_hair", (0.010, 0.0012, (b - a).length), (a + b) / 2, hair)
    rib.rotation_mode = "QUATERNION"
    rib.rotation_quaternion = Vector((0, 0, 1)).rotation_difference((b - a).normalized())
    parts.append(rib)
    for ob in parts:
        move_to(ob, props)
    ob = join(parts, name)
    # its own space the bow's (frog at the origin), whatever the first part's was
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return ob

violin_file = find_violin()
violin = import_violin(violin_file) if violin_file else None
if violin:
    bow = make_bow("琴弓")
    # hanging on the stand's hook, frog up, tip down by the feet, the hair toward the post
    bpy.context.view_layer.update()
    bow.matrix_world = violin_stand.matrix_world @ Matrix.Translation((0.152, 0.02, 0.785)) @ Matrix.Rotation(math.pi, 4, "X") @ Matrix.Rotation(-math.pi / 2, 4, "Z")
    # its credit (a license.txt beside the model, as Sketchfab gives it), kept beside the room it is part of
    lic = os.path.join(os.path.dirname(violin_file), "license.txt")
    credit = ""
    if os.path.exists(lic):
        credit = next((l.strip() for l in open(lic, encoding="utf-8", errors="replace") if l.startswith("This work is based on")), "")
    with open(os.path.join(OUT, "来源.txt"), "w", encoding="utf-8") as f:
        f.write("书房的家具、墙地面和天空：Poly Haven（CC0，https://polyhaven.com/license）\n")
        f.write("小提琴：" + (credit or os.path.basename(violin_file) + "（见同一文件夹里的说明）") + "\n")
        f.write("琴弓：这个脚本自己做的\n")
else:
    print("[书房] 没找到小提琴模型（书房素材/violin 里的 .glb/.gltf）：她不拉琴")

# ---------------------------------------------------------------- glass the light comes through
# Shadow rays and the bounced light from the room pass the panes as if they were open (no caustics to wait for);
# the camera and reflections still see glass (and the rain on it).
def architectural(mat):
    nt = mat.node_tree
    out = next(n for n in nt.nodes if n.type == "OUTPUT_MATERIAL")
    src = out.inputs["Surface"].links[0].from_socket
    lp = nt.nodes.new("ShaderNodeLightPath")
    mx = nt.nodes.new("ShaderNodeMath"); mx.operation = "MAXIMUM"
    nt.links.new(lp.outputs["Is Shadow Ray"], mx.inputs[0])
    nt.links.new(lp.outputs["Is Diffuse Ray"], mx.inputs[1])
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(mx.outputs[0], mix.inputs["Fac"])
    nt.links.new(src, mix.inputs[1])
    nt.links.new(tr.outputs["BSDF"], mix.inputs[2])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])
architectural(M["glass_dry"])
architectural(M["glass_rain"])

# ---------------------------------------------------------------- skies
def hdri_world(name, hdr, view, light, rot_deg, tint=(1, 1, 1), overcast=False):
    """The sky seen through the window at `view` strength, lighting the room at `light` (a camera ray, or one that
    only passed through glass, sees the view). Overcast: the sun and the bright sky capped and the colours drained
    (the same street under cloud)"""
    w = bpy.data.worlds.new(name)
    w.use_fake_user = True  # only one is the scene's: keep the others in the file
    w.use_nodes = True
    nt = w.node_tree
    N, L = nt.nodes, nt.links
    bg = N["Background"]
    out = N["World Output"]
    path = os.path.join(ASSETS, "hdris", hdr)
    if not os.path.exists(path):
        missing.append(f"hdri {hdr}")
        bg.inputs["Color"].default_value = (0.02, 0.025, 0.04, 1)
        return w
    tc = N.new("ShaderNodeTexCoord")
    mp = N.new("ShaderNodeMapping")
    mp.inputs["Rotation"].default_value = (0, 0, math.radians(rot_deg))
    env = N.new("ShaderNodeTexEnvironment")
    env.image = bpy.data.images.load(path, check_existing=True)
    L.new(tc.outputs["Generated"], mp.inputs["Vector"])
    L.new(mp.outputs["Vector"], env.inputs["Vector"])
    col = env.outputs["Color"]
    if overcast:
        cap = N.new("ShaderNodeMix"); cap.data_type = "RGBA"; cap.blend_type = "DARKEN"
        cap.inputs["Factor"].default_value = 1.0
        cap.inputs["B"].default_value = (0.9, 0.9, 0.9, 1)
        L.new(col, cap.inputs["A"])
        hs = N.new("ShaderNodeHueSaturation")
        hs.inputs["Saturation"].default_value = 0.3
        L.new(cap.outputs["Result"], hs.inputs["Color"])
        # the sky itself (bright, high up) evened out to a grey cloud cover
        sky = N.new("ShaderNodeMix"); sky.data_type = "RGBA"
        sep = N.new("ShaderNodeSeparateXYZ")
        L.new(mp.outputs["Vector"], sep.inputs["Vector"])
        up = N.new("ShaderNodeMapRange")
        up.inputs["From Min"].default_value = 0.02
        up.inputs["From Max"].default_value = 0.25
        L.new(sep.outputs["Z"], up.inputs["Value"])
        L.new(up.outputs["Result"], sky.inputs["Factor"])
        L.new(hs.outputs["Color"], sky.inputs["A"])
        sky.inputs["B"].default_value = (0.62, 0.64, 0.66, 1)
        col = sky.outputs["Result"]
    if tint != (1, 1, 1):
        mul = N.new("ShaderNodeMix"); mul.data_type = "RGBA"; mul.blend_type = "MULTIPLY"
        mul.inputs["Factor"].default_value = 1.0
        mul.inputs["B"].default_value = (*tint, 1)
        L.new(col, mul.inputs["A"])
        col = mul.outputs["Result"]
    L.new(col, bg.inputs["Color"])
    bg.inputs["Strength"].default_value = light
    bgv = N.new("ShaderNodeBackground")
    L.new(col, bgv.inputs["Color"])
    bgv.inputs["Strength"].default_value = view
    lp = N.new("ShaderNodeLightPath")
    lt = N.new("ShaderNodeMath"); lt.operation = "LESS_THAN"; lt.inputs[1].default_value = 0.5
    L.new(lp.outputs["Diffuse Depth"], lt.inputs[0])
    mix = N.new("ShaderNodeMixShader")
    L.new(lt.outputs[0], mix.inputs["Fac"])
    L.new(bg.outputs["Background"], mix.inputs[1])
    L.new(bgv.outputs["Background"], mix.inputs[2])
    L.new(mix.outputs["Shader"], out.inputs["Surface"])
    return w

# Which part of a sky the window shows: the picture's u (0..1 across) straight out of the window is
# (90 + 12 - rotation) / 360 (the camera looks 12° right of +Y; Blender's u = 0.5 - azimuth / 360)
def sky_rot(u):
    return 102 - 360 * u
worlds = {
    # by day: down the lane between the houses to the sea; at night: the wet square with its lit houses
    "day": hdri_world("世界_白天", "vignaioli_4k.hdr", 1.0, 0.7, sky_rot(0.47)),
    "dusk": hdri_world("世界_傍晚", "vignaioli_4k.hdr", 0.30, 0.20, sky_rot(0.47), tint=(1.0, 0.52, 0.36)),
    "night": hdri_world("世界_夜里", "vignaioli_night_4k.hdr", 0.28, 0.3, sky_rot(0.53)),
    # rainy days: the same lane under low cloud
    "rain": hdri_world("世界_雨天", "vignaioli_4k.hdr", 0.85, 0.55, sky_rot(0.47), tint=(0.80, 0.86, 0.95), overcast=True),
    "rain_dusk": hdri_world("世界_雨傍晚", "vignaioli_4k.hdr", 0.22, 0.14, sky_rot(0.47), tint=(0.62, 0.55, 0.60), overcast=True),
}
scene.world = worlds["night"]

# ---------------------------------------------------------------- lightings: one collection each, with the hours it shows
def lighting(label, hours, world, exposure, ambient):
    c = coll(f"灯光_{label}")
    c["hours"] = hours
    c["world"] = world.name
    c["exposure"] = exposure
    c["ambient"] = ambient
    return c

def light(name, kind, c, loc, energy, color, size=0.05, aim=None, spot=None):
    d = bpy.data.lights.new(name, kind)
    d.energy = energy
    d.color = color
    if kind == "AREA":
        d.shape = "RECTANGLE"
        d.size, d.size_y = size
    elif kind == "SUN":
        d.angle = math.radians(size)
    else:
        d.shadow_soft_size = size
    if spot:
        d.spot_size, d.spot_blend = spot
    ob = bpy.data.objects.new(name, d)
    c.objects.link(ob)
    ob.location = loc
    if aim is not None:
        ob.rotation_mode = "QUATERNION"
        ob.rotation_quaternion = Vector((0, 0, -1)).rotation_difference(Vector(aim).normalized())
    return ob

def window_light(name, c, energy, color):
    ob = light(name, "AREA", c, (WX, BACK_Y + 0.08, (WIN_Z0 + WIN_Z1) / 2), energy, color, size=(WW - 0.1, WIN_Z1 - WIN_Z0 - 0.1), aim=(0, -1, -0.12))
    ob.visible_camera = False
    ob.visible_glossy = False
    ob.visible_transmission = False
    return ob

def both(ob, *cs):
    """Puts an object (a flame, the rain) in these lightings only"""
    for old in list(ob.users_collection):
        old.objects.unlink(ob)
    for c in cs:
        c.objects.link(ob)

morning = lighting("早晨", "6-10", worlds["day"], 1.0, [0.35, 0.37, 0.40])
noon = lighting("午后", "10-17", worlds["day"], 1.0, [0.42, 0.42, 0.40])
dusk = lighting("傍晚", "17-19", worlds["dusk"], 0.9, [0.16, 0.10, 0.09])
night = lighting("夜里", "19-6", worlds["night"], 0.9, [0.035, 0.035, 0.05])
# the same hours on a rainy day: grey light from the window, the rain on the glass and in the lane, her lamp lit
morning_rain = lighting("早晨下雨", "6-10", worlds["rain"], 1.1, [0.22, 0.24, 0.27])
noon_rain = lighting("午后下雨", "10-17", worlds["rain"], 1.05, [0.26, 0.27, 0.29])
dusk_rain = lighting("傍晚下雨", "17-19", worlds["rain_dusk"], 0.95, [0.10, 0.08, 0.08])
for c in (morning_rain, noon_rain, dusk_rain):
    c["weather"] = "rain"

# sunlight through the window: low and warm in the morning from the right, higher and whiter after noon from the
# left, nearly level and orange at dusk
light("sun_morning", "SUN", morning, (WX, BACK_Y + 2, 3), 4.0, (1.0, 0.80, 0.60), size=1.0, aim=(-0.42, -0.87, -0.26))
light("sun_noon", "SUN", noon, (WX, BACK_Y + 2, 3), 3.2, (1.0, 0.94, 0.86), size=1.0, aim=(0.32, -0.72, -0.62))
light("sun_dusk", "SUN", dusk, (WX, BACK_Y + 2, 3), 2.6, (1.0, 0.42, 0.18), size=1.2, aim=(-0.55, -0.83, -0.08))
window_light("window_morning", morning, 260, (0.82, 0.89, 1.0))
window_light("window_noon", noon, 380, (0.95, 0.97, 1.0))
window_light("window_dusk", dusk, 45, (1.0, 0.62, 0.52))
window_light("window_night", night, 14, (0.45, 0.58, 1.0))
window_light("window_morning_rain", morning_rain, 150, (0.78, 0.84, 0.95))
window_light("window_noon_rain", noon_rain, 200, (0.84, 0.88, 0.95))
window_light("window_dusk_rain", dusk_rain, 22, (0.55, 0.60, 0.80))

# the oil lamp: lit at dusk and at night; its flame shows only then
def flame_point(name, c, at, energy, size=0.02, color=(1.0, 0.55, 0.24)):
    return light(name, "POINT", c, at, energy, color, size=size)

if lamp:
    flame = next((o for o in meshes_of(lamp) if "flame" in o.name.lower()), None)
    lo, hi = world_bounds([flame]) if flame else world_bounds(meshes_of(lamp))
    at = (lo + hi) / 2 if flame else Vector((-1.10, -0.42, DESK_Z + 0.28))
    flame_point("lamp_night", night, at + Vector((0, 0, 0.01)), 30.0)
    flame_point("lamp_dusk", dusk, at + Vector((0, 0, 0.01)), 16.0)
    # a grey day: she has lit it
    flame_point("lamp_morning_rain", morning_rain, at + Vector((0, 0, 0.01)), 10.0)
    flame_point("lamp_noon_rain", noon_rain, at + Vector((0, 0, 0.01)), 10.0)
    flame_point("lamp_dusk_rain", dusk_rain, at + Vector((0, 0, 0.01)), 22.0)
    if flame:
        mw = flame.matrix_world.copy()
        flame.parent = None
        flame.matrix_world = mw
        both(flame, night, dusk, morning_rain, noon_rain, dusk_rain)

# candles on the commode and the sill: their flames split off so they can be lit only at night
def split_flames(root):
    """Separates the faces of flame materials into their own objects; returns them"""
    found = []
    for o in meshes_of(root):
        idx = [i for i, s in enumerate(o.material_slots) if s.material and "flame" in s.material.name.lower()]
        if not idx:
            continue
        bpy.ops.object.select_all(action="DESELECT")
        bpy.context.view_layer.objects.active = o
        o.select_set(True)
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="DESELECT")
        for i in idx:
            o.active_material_index = i
            bpy.ops.object.material_slot_select()
        bpy.ops.mesh.separate(type="SELECTED")
        bpy.ops.object.mode_set(mode="OBJECT")
        for s in bpy.context.selected_objects:
            if s is not o:
                found.append(s)
    return found

candles = scene.objects.get("烛台")
candle_flames = split_flames(candles) if candles else []
for f in candle_flames:
    mw = f.matrix_world.copy()
    f.parent = None
    f.matrix_world = mw
    lo, hi = world_bounds([f])
    flame_point("candles_night", night, (lo + hi) / 2 + Vector((0, 0, 0.03)), 6.0, size=0.06)
    both(f, night)
# the sill candle: a small flame of its own
sill = scene.objects.get("窗台蜡烛")
if sill:
    lo, hi = world_bounds(meshes_of(sill))
    tip = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, hi.z))
    fl = sphere("sill_flame", 0.006, tip + Vector((0, 0, 0.012)), emissive("flame_glow", (1.0, 0.58, 0.22), 30.0), scale=(1, 1, 2.2), seg=12)
    both(fl, night)
    flame_point("sill_candle_night", night, tip + Vector((0, 0, 0.02)), 1.2, size=0.01)

# a dim warm fill from the back right (light thrown round the room), so the corner is not a black hole at night
light("fill_night", "POINT", night, (2.1, 0.9, 2.2), 14.0, (1.0, 0.62, 0.38), size=0.4)

# the right glass and the rain for each lighting
both(glass_dry, morning, noon, dusk)
both(glass_rain, night, morning_rain, noon_rain, dusk_rain)
for r in rain_objs:
    both(r, night, morning_rain, noon_rain, dusk_rain)

# a little haze in the air for the sunbeams: only with --haze (it greyed the whole room in a test, and the room as
# Breeze approved it has none; slow on a CPU)
if "--haze" in flags:
    haze = box("haze", (W - 0.1, D - 0.1, CEIL - 0.05), ((LEFT_X + RIGHT_X) / 2, (FRONT_Y + BACK_Y) / 2, CEIL / 2), None)
    hm = bpy.data.materials.new("haze")
    hm.use_nodes = True
    hnt = hm.node_tree
    hnt.nodes.remove(hnt.nodes["Principled BSDF"])
    hv = hnt.nodes.new("ShaderNodeVolumePrincipled")
    hv.inputs["Density"].default_value = 0.012
    hv.inputs["Anisotropy"].default_value = 0.5
    hnt.links.new(hv.outputs[0], hnt.nodes["Material Output"].inputs["Volume"])
    haze.data.materials.append(hm)
    haze.visible_shadow = False
    both(haze, morning, noon, dusk)

# ---------------------------------------------------------------- camera (the test room's, mirrored)
cam_data = bpy.data.cameras.new("cam")
cam_data.lens = 30
cam_data.sensor_width = 36
cam_data.dof.use_dof = True
cam = link(bpy.data.objects.new("书桌旁", cam_data))
cam.location = (-1.02, -2.55, 1.28)
target = Vector((0.0, 0.55, 0.95))
cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
cam_data.dof.focus_distance = (Vector((HER.x - 0.15, HER.y, 1.0)) - cam.location).length
cam_data.dof.aperture_fstop = 2.8
scene.camera = cam

# two more views: from the window end of her desk (her face as she works; the app cuts here when you talk), and from
# the doorway (the whole room, for when she gets up and goes to the window, the gramophone or her violin)
def view(name, at, look, lens, focus, fstop):
    d = bpy.data.cameras.new(name)
    d.lens = lens
    d.sensor_width = 36
    d.dof.use_dof = True
    d.dof.focus_distance = (Vector(focus) - Vector(at)).length
    d.dof.aperture_fstop = fstop
    c = link(bpy.data.objects.new(name, d))
    c.location = at
    c.rotation_euler = (Vector(look) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
    return c

view("窗边", (-0.98, 1.08, 1.10), (-0.40, 0.22, 0.98), 30, (HER.x - 0.15, HER.y, 1.08), 2.8)
view("门口", (DXC - 0.05, FRONT_Y + 0.50, 1.62), (-0.10, 0.80, 0.95), 22, (HER.x, HER.y, 1.0), 5.6)

# ---------------------------------------------------------------- render settings
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.render.resolution_x, scene.render.resolution_y = 1920, 1080
scene.render.resolution_percentage = 50 if QUICK else 100
scene.cycles.samples = 32 if QUICK else 256
scene.cycles.use_denoising = True
scene.cycles.denoiser = "OPENIMAGEDENOISE"
scene.cycles.max_bounces = 8
scene.cycles.diffuse_bounces = 4
scene.cycles.glossy_bounces = 4
scene.cycles.transmission_bounces = 8
scene.cycles.transparent_max_bounces = 16
scene.cycles.volume_bounces = 1
scene.cycles.caustics_reflective = False
scene.cycles.caustics_refractive = False
scene.cycles.blur_glossy = 1.0
scene.cycles.sample_clamp_indirect = 6.0
scene.render.film_transparent = False
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.view_settings.exposure = 0.9
scene["名字"] = "弗洛洛的书房"
scene["floor"] = 0.0
# her chair's stand-ins are its own shape (chair_proxies): her shadow on the face the camera sees only (see
# study_export.py). Every face darkening the picture left dark triangles on the chair's back, and her shadow showed
# through the desk.
scene["proxy_shadow"] = "nearest"

for m in missing:
    print("[书房] 缺少素材：", m)
bpy.context.view_layer.update()
path = os.path.join(OUT, "弗洛洛的书房.blend")
bpy.ops.wm.save_as_mainfile(filepath=path)
bpy.ops.file.make_paths_relative()
bpy.ops.wm.save_mainfile()
print("saved", path)
