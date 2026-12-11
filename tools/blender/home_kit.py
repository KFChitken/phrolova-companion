# Shared building blocks for the rooms of her home made from Poly Haven assets (CC0: https://polyhaven.com/license):
# primitives, real-sized texture surfaces, appended models, her pen / cup / book, skies, lightings, render settings.
# The study (phrolova_study.py) keeps its own copy of these; the newer rooms (bedroom, …) import this file:
#   import home_kit as K; K.init(assets_folder, flags)
# Everything works in Blender's own units (metres, Z up).
import bpy, bmesh, math, random, os, glob
from mathutils import Matrix, Vector

scene = None
ASSETS = ""
flags = set()
missing = []


def init(assets, flag_set=()):
    """Starts an empty scene; models and textures are looked up in `assets` (laid out as Poly Haven downloads)"""
    global scene, ASSETS, flags
    ASSETS = os.path.abspath(assets)
    flags = set(flag_set)
    missing.clear()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    return scene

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
        # some assets ship their preview cameras and lights; the export would take those as views
        if o.type in ("CAMERA", "LIGHT", "LIGHT_PROBE", "SPEAKER"):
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
    """Moves a piece so its back just touches a wall: side "y+" (the back wall), "x-" (left) or "x+" (right)"""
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

def stand_in(name, obs, c, ratio=1.0):
    """A plain copy of things that are in the pictures (their meshes as they stand, joined, no materials), for the
    stand-ins' collection `c`: where it is in front of her it hides her and what she holds, and it takes her shadow.
    `ratio` < 1 thins its faces (Decimate, collapse). None when there is nothing to copy."""
    obs = [o for o in obs if o and o.type == "MESH"]
    if not obs:
        return None
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    bm = bmesh.new()
    for o in obs:
        ev = o.evaluated_get(deps)
        me = ev.to_mesh()
        me.transform(o.matrix_world)
        bm.from_mesh(me)
        ev.to_mesh_clear()
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    c.objects.link(ob)
    if ratio < 1.0:
        mod = ob.modifiers.new("thin", "DECIMATE")
        mod.ratio = ratio
        bpy.context.view_layer.update()
        thin = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        ob.modifiers.clear()
        ob.data = thin
        bpy.data.meshes.remove(me)
        thin.name = name
    return ob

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

def put_book(t, mat, rot, s, x_front, y, z, into=None):
    """A copy of book t with cover mat, turned by rot and scaled s, its box's low corner at (x_front, y, z)"""
    b = t.copy()
    (into or scene.collection).objects.link(b)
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

def fill_shelf(templates, mats, z, y0, y1, x_front, into=None):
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
                                x_front + random.uniform(0.0, 0.02), y, zz, into)
                zz += size.z + 0.001
            y += 0.24 * s + 0.02
            continue
        for k in range(run):
            t = random.choice(templates)
            if y + t.dimensions[0] * s > y1:
                return
            size = put_book(t, mat, STAND, s, x_front + random.uniform(0.0, 0.015), y, z, into)
            y += size.y + random.uniform(0.0, 0.002)
        if random.random() < 0.25 and y + 0.08 < y1:
            # the last of the run leaning on it
            lean = Matrix.Rotation(math.radians(-random.uniform(10, 18)), 3, "X") @ STAND
            size = put_book(random.choice(templates), mat, lean, s, x_front + 0.01, y + 0.002, z, into)
            y += size.y + 0.01
        y += random.choice([0.0, 0.0, 0.004, 0.012])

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

def make_mug(name, base, ceramic, seg=48):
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

# ---------------------------------------------------------------- skies
def hdri_world(name, hdr, view, light, rot_deg, tint=(1, 1, 1)):
    """The sky seen through the window at `view` strength, lighting the room at `light` (a camera ray, or one that
    only passed through glass, sees the view)"""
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

def both(ob, *cs):
    """Puts an object (a flame, the rain) in these lightings only"""
    for old in list(ob.users_collection):
        old.objects.unlink(ob)
    for c in cs:
        c.objects.link(ob)
def flame_point(name, c, at, energy, size=0.02, color=(1.0, 0.55, 0.24)):
    return light(name, "POINT", c, at, energy, color, size=size)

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


def claim(name):
    """The name for one of her spots or a camera: a piece of furniture that has it gets "<name>_家具" instead"""
    o = bpy.data.objects.get(name)
    if o is not None:
        o.name = name + "_家具"


def empty(name, loc, yaw=0.0, into=None):
    """One of her spots: an empty she faces down the -Y of (yaw -90 turns -Y to -X)"""
    claim(name)
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = "ARROWS"
    e.empty_display_size = 0.15
    (into or scene.collection).objects.link(e)
    e.location = loc
    e.rotation_euler = (0, 0, math.radians(yaw))
    return e

# ---------------------------------------------------------------- the materials the rooms share (as in the study)
def standard_materials():
    return {
        "floor": surface("floor", "herringbone_parquet", 2.4, tint=(0.20, 0.10, 0.05), tint_amount=0.25, darken=0.75),
        "wall": surface("wall", "floral_jacquard", 0.75, tint=(0.42, 0.36, 0.20), tint_amount=0.9, bump=0.15,
                        rough_scale=1.4, mult=(3.3, 2.9, 2.2), flatten=(0.4, (0.057, 0.056, 0.064))),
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

# ---------------------------------------------------------------- a room: four walls, a window in the back one
class Shell:
    """Walls, floor, ceiling, wainscot and rails of a rectangular room (+Y into the room's back), one window in the
    back wall: x0..x1 wide, z0..z1 high, in a recess `depth` deep; curtains of `velvet` either side"""

    def __init__(self, M, left, right, back, front, ceil, win, depth=0.34, wainscot=0.95, into=None):
        self.M, self.L, self.R, self.B, self.F, self.C = M, left, right, back, front, ceil
        self.wx0, self.wx1, self.wz0, self.wz1 = win
        self.T = depth
        self.coll = into or coll("房间")
        self.WX = (self.wx0 + self.wx1) / 2
        self.WW = self.wx1 - self.wx0
        self.W = right - left
        self.D = back - front
        self.wainscot = wainscot
        self.glass_y = back + depth - 0.10

    def box(self, name, size, loc, mat, **kw):
        return box(name, size, loc, mat, coll=self.coll, **kw)

    def build(self):
        M, L_, R_, B, F, C = self.M, self.L, self.R, self.B, self.F, self.C
        W, D, T, WX, WW = self.W, self.D, self.T, self.WX, self.WW
        x0, x1, z0, z1 = self.wx0, self.wx1, self.wz0, self.wz1
        self.box("floor", (W + 0.4, D + 0.4, 0.02), ((L_ + R_) / 2, (F + B) / 2, -0.01), M["floor"])
        self.box("ceiling", (W + 0.4, D + 0.4, 0.02), ((L_ + R_) / 2, (F + B) / 2, C + 0.01), M["ceiling"])
        self.box("wall_back_left", (x0 - L_ + 0.2, T, C), ((L_ - 0.2 + x0) / 2, B + T / 2, C / 2), M["wall"])
        self.box("wall_back_right", (R_ + 0.2 - x1, T, C), ((x1 + R_ + 0.2) / 2, B + T / 2, C / 2), M["wall"])
        self.box("wall_back_low", (WW, T, z0), (WX, B + T / 2, z0 / 2), M["wall"])
        self.box("wall_back_top", (WW, T, C - z1), (WX, B + T / 2, (C + z1) / 2), M["wall"])
        self.box("wall_left", (0.2, D + 0.4, C), (L_ - 0.1, (F + B) / 2, C / 2), M["wall"])
        self.box("wall_right", (0.2, D + 0.4, C), (R_ + 0.1, (F + B) / 2, C / 2), M["wall"])
        self.box("wall_front", (W + 0.4, 0.2, C), ((L_ + R_) / 2, F - 0.1, C / 2), M["wall"])
        self.along_walls("wainscot", 0.018, 0.0, self.wainscot, M["panel"])
        self.along_walls("skirting", 0.03, 0.0, 0.16, M["trim"], bevel=0.006)
        self.along_walls("dado", 0.04, self.wainscot - 0.02, self.wainscot + 0.035, M["trim"], bevel=0.01)
        self.along_walls("picture_rail", 0.025, 2.46, 2.50, M["trim"], bevel=0.006)
        self.along_walls("cornice", 0.09, C - 0.14, C, M["trim"], bevel=0.03)
        self.window()
        return self

    def along_walls(self, name, depth, z0, z1, mat, bevel=0.0, skip=()):
        L_, R_, B, F = self.L, self.R, self.B, self.F
        W, D = self.W, self.D
        h, zc = z1 - z0, (z0 + z1) / 2
        parts = []
        if z1 > self.wz0 and z0 < self.wz1:
            parts.append(self.box(f"{name}_back_l", (self.wx0 - L_, depth, h), ((L_ + self.wx0) / 2, B - depth / 2, zc), mat, bevel=bevel))
            parts.append(self.box(f"{name}_back_r", (R_ - self.wx1, depth, h), ((self.wx1 + R_) / 2, B - depth / 2, zc), mat, bevel=bevel))
        elif "back" not in skip:
            parts.append(self.box(f"{name}_back", (W, depth, h), ((L_ + R_) / 2, B - depth / 2, zc), mat, bevel=bevel))
        if "left" not in skip:
            parts.append(self.box(f"{name}_left", (depth, D, h), (L_ + depth / 2, (F + B) / 2, zc), mat, bevel=bevel))
        if "right" not in skip:
            parts.append(self.box(f"{name}_right", (depth, D, h), (R_ - depth / 2, (F + B) / 2, zc), mat, bevel=bevel))
        if "front" not in skip:
            parts.append(self.box(f"{name}_front", (W, depth, h), ((L_ + R_) / 2, F + depth / 2, zc), mat, bevel=bevel))
        return parts

    def window(self):
        """Plastered recess, a walnut frame of two casements with small panes and a transom, a deep sill, the glass
        twice (dry; with rain drops) for the lightings to choose from"""
        M, B, T, WX, WW = self.M, self.B, self.T, self.WX, self.WW
        x0, x1, z0, z1 = self.wx0, self.wx1, self.wz0, self.wz1
        GY = self.glass_y
        self.box("reveal_l", (0.02, T, z1 - z0), (x0 + 0.01, B + T / 2, (z0 + z1) / 2), M["wall"])
        self.box("reveal_r", (0.02, T, z1 - z0), (x1 - 0.01, B + T / 2, (z0 + z1) / 2), M["wall"])
        self.box("reveal_t", (WW, T, 0.02), (WX, B + T / 2, z1 - 0.01), M["wall"])
        self.box("sill", (WW + 0.16, T + 0.08, 0.05), (WX, B + T / 2 - 0.04, z0 - 0.02), M["walnut_dark"], bevel=0.01)
        fw = 0.075
        TR = z1 - 0.50
        for nm, size, loc in [
            ("frame_l", (fw, 0.09, z1 - z0), (x0 + fw / 2, GY, (z0 + z1) / 2)),
            ("frame_r", (fw, 0.09, z1 - z0), (x1 - fw / 2, GY, (z0 + z1) / 2)),
            ("frame_t", (WW, 0.09, fw), (WX, GY, z1 - fw / 2)),
            ("frame_b", (WW, 0.11, fw + 0.02), (WX, GY, z0 + (fw + 0.02) / 2)),
            ("transom", (WW, 0.09, 0.07), (WX, GY, TR)),
            # from the bottom rail up (down into it, its front face shared the rail's: black in Cycles)
            ("meeting_stile", (0.09, 0.10, TR - z0 - fw - 0.02), (WX, GY - 0.005, (z0 + fw + 0.02 + TR) / 2)),
        ]:
            self.box(nm, size, loc, M["walnut_dark"], bevel=0.006)
        # cross bars a little shallower than the upright ones: coplanar faces shade black in Cycles
        for side in (-1, 1):
            a, b = (x0 + fw, WX - 0.045) if side < 0 else (WX + 0.045, x1 - fw)
            for k in (1, 2):
                x = a + (b - a) * k / 3
                self.box(f"muntin_v{side}{k}", (0.022, 0.05, TR - z0 - fw), (x, GY, (z0 + fw + TR) / 2), M["walnut_dark"])
            for k in (1, 2, 3):
                z = z0 + fw + (TR - 0.035 - z0 - fw) * k / 4
                self.box(f"muntin_h{side}{k}", (b - a, 0.044, 0.022), ((a + b) / 2, GY, z), M["walnut_dark"])
        for k in (1, 2, 3):
            x = x0 + fw + (WW - 2 * fw) * k / 4
            self.box(f"muntin_t{k}", (0.022, 0.05, z1 - TR - fw), (x, GY, (TR + z1 - fw) / 2), M["walnut_dark"])
        self.glass_dry = self.box("glass_dry", (WW, 0.006, z1 - z0), (WX, GY + 0.012, (z0 + z1) / 2), M["glass_dry"])
        self.glass_rain = self.box("glass_rain", (WW, 0.006, z1 - z0), (WX, GY + 0.012, (z0 + z1) / 2), M["glass_rain"])
        architectural(M["glass_dry"])
        architectural(M["glass_rain"])
        # rain outside: thin streaks between the glass and the street (put in the night's lighting by the caller)
        rain_m = principled("rain", (0.8, 0.85, 0.9), 0.1, transmission=1.0)
        self.rain = []
        for i in range(500):
            x = random.uniform(WX - 2.5, WX + 2.5)
            y = random.uniform(B + T + 0.4, B + 6)
            z = random.uniform(-0.5, 4.0)
            self.rain.append(cyl("rain", 0.0012, random.uniform(0.15, 0.35), (x, y, z), rain_m, rot=(0.0, 0.10, 0), verts=4, cap=False, coll=self.coll))

    def curtain(self, name, x0, width, folds, gather, rod_z=2.80, mat=None):
        """A velvet panel hanging from the pole to the floor; folds deepen where it is gathered (gather 0..1)"""
        me = bpy.data.meshes.new(name)
        bm = bmesh.new()
        nx, nz = 80, 40
        H = rod_z - 0.02
        rows = []
        for j in range(nz + 1):
            z = H * j / nz
            row = []
            for i in range(nx + 1):
                u = i / nx
                g = 0.6 + 0.8 * (gather if u > 0.5 else 1 - gather)
                amp = 0.045 * g * (0.85 + 0.3 * (1 - j / nz))
                x = x0 + width * u
                y = self.B - 0.13 + amp * math.sin(u * folds * 2 * math.pi + 0.7 * math.sin(z * 2.1))
                row.append(bm.verts.new((x, y, z + 0.005)))
            rows.append(row)
        for j in range(nz):
            for i in range(nx):
                bm.faces.new((rows[j][i], rows[j][i + 1], rows[j + 1][i + 1], rows[j + 1][i]))
        bm.to_mesh(me)
        bm.free()
        ob = link(bpy.data.objects.new(name, me), self.coll)
        for p in ob.data.polygons:
            p.use_smooth = True
        ob.data.materials.append(mat or self.M["velvet"])
        sol = ob.modifiers.new("sol", "SOLIDIFY"); sol.thickness = 0.008
        return ob

    def curtains(self, left_w=0.42, right_w=0.42, rod_z=2.80, gap=0.16):
        """Two panels pulled to the sides of the window, on a brass pole"""
        a = self.curtain("curtain_l", self.wx0 + gap - left_w, left_w, 7, 0.2, rod_z)
        b = self.curtain("curtain_r", self.wx1 - gap, right_w, 7, 0.8, rod_z)
        p0, p1 = self.wx0 + gap - left_w - 0.12, self.wx1 - gap + right_w + 0.12
        cyl("curtain_pole", 0.016, p1 - p0, ((p0 + p1) / 2, self.B - 0.13, rod_z), self.M["brass"], rot=(0, math.pi / 2, 0), verts=16, coll=self.coll)
        sphere("finial_l", 0.03, (p0 - 0.02, self.B - 0.13, rod_z), self.M["brass"], coll=self.coll)
        sphere("finial_r", 0.03, (p1 + 0.02, self.B - 0.13, rod_z), self.M["brass"], coll=self.coll)
        return a, b

    def window_light(self, name, c, energy, color):
        x0, x1, z0, z1 = self.wx0, self.wx1, self.wz0, self.wz1
        ob = light(name, "AREA", c, (self.WX, self.B + 0.08, (z0 + z1) / 2), energy, color, size=(self.WW - 0.1, z1 - z0 - 0.1), aim=(0, -1, -0.12))
        ob.visible_camera = False
        ob.visible_glossy = False
        ob.visible_transmission = False
        return ob

    def sky_rot(self, u, look_deg=12.0):
        """The HDRI's rotation that puts picture column u (0..1) straight out of the window (for a camera that looks
        look_deg right of +Y, as the study's does: Blender's u = 0.5 - azimuth / 360)"""
        return 90 + look_deg - 360 * u

# ---------------------------------------------------------------- her pen, cup and book at a desk
def desk_set(desk_z, seat_xy, seat_yaw_deg, props_coll, furn_coll, M, page="paper"):
    """Builds her open notebook, inkwell, pen, cup and paperback exactly as the study has them in front of her seat
    (her hand poses were tuned on these shapes and places), then moves the lot, as one rigid piece, to a seat at
    seat_xy facing seat_yaw_deg (0 = facing -Y, -90 = facing -X as in the study). `page`: the notebook's paper
    (M["paper"] ruled, M["score"] staves). Returns {pen, cup, book}, the notebook's middle before the move, the move,
    and where the cup's and the book's middles end up on the desk (cup_at, book_at: to slide them elsewhere)."""
    HER = Vector((-0.30, 0.22, 0.0))
    made = []
    # the notebook and the inkwell (in the study's own places)
    nb = Vector((HER.x - 0.50, 0.20, desk_z + 0.004))
    for side, dy in ((0, -0.11), (1, 0.11)):
        made.append(plane(f"notebook_page{side}", 0.24, 0.21, nb + Vector((0, dy, 0.002 + 0.004 * side)), M[page], rot=(0.04 * (1 if side else -1), 0, math.radians(90)), coll=furn_coll))
    made.append(box("notebook_cover", (0.25, 0.45, 0.006), nb + Vector((0, 0, -0.001)), M["cover"], coll=furn_coll))
    made.append(cyl("inkwell", 0.025, 0.045, Vector((-1.12, 0.05, desk_z + 0.0225)), principled("inkwell_glass", (0.05, 0.05, 0.06), 0.05, transmission=0.6), verts=6, coll=furn_coll))
    made.append(cyl("ink", 0.021, 0.03, Vector((-1.12, 0.05, desk_z + 0.016)), M["ink"], verts=6, coll=furn_coll))
    # her things, built in the test room's unmirrored coordinates and mirrored the way the study does it
    ceramic = principled("ceramic", (0.82, 0.8, 0.74), 0.25, coat=0.6)
    tea_m = principled("tea", (0.12, 0.05, 0.02), 0.05)
    S_NB = Vector((0.80, 0.20, desk_z + 0.004))
    pen = make_pen("笔", S_NB + Vector((-0.06, 0.16, 0.012)), rot=(math.pi / 2, 0, math.radians(30)))
    S_MUG = Vector((0.78, 0.50, desk_z))
    mug = make_mug("mug", S_MUG, ceramic)
    tea = cyl("tea", 0.0358, 0.004, S_MUG + Vector((0, 0, 0.075)), tea_m)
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
    move_to(pen, props_coll)
    for ob in (mug, tea, handle):
        move_to(ob, props_coll)
    cup = join([mug, tea, handle], "杯子")
    S_BOOK = Vector((0.80, -0.22, desk_z))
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
        move_to(ob, props_coll)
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
    # the study's seat faces -X (yaw -90): turn and move everything to the new seat
    move = Matrix.Translation((seat_xy[0], seat_xy[1], 0)) @ Matrix.Rotation(math.radians(seat_yaw_deg + 90), 4, "Z") @ Matrix.Translation((-HER.x, -HER.y, 0))
    bpy.context.view_layer.update()
    for ob in made + [pen, cup, book]:
        ob.matrix_world = move @ ob.matrix_world
    bpy.context.view_layer.update()
    at = lambda p: move @ Vector((-p.x, p.y, desk_z))  # mirrored as the things were
    return {"pen": pen, "cup": cup, "book": book, "notebook": nb, "move": move, "cup_at": at(S_MUG), "book_at": at(S_BOOK)}

def seat_frame(seat_xy, seat_yaw_deg):
    """Point (forward, right, up) metres, seen from a seat facing seat_yaw_deg (0 = -Y), to world"""
    t = math.radians(seat_yaw_deg)
    fwd = Vector((math.sin(t), -math.cos(t), 0.0))      # -Y turned by yaw
    right = Vector((-math.cos(t), -math.sin(t), 0.0))   # forward × up
    def f(a, r, z):
        return Vector((seat_xy[0], seat_xy[1], 0.0)) + fwd * a + right * r + Vector((0, 0, z))
    return f

# ---------------------------------------------------------------- render settings (as the study's)
def render_settings(quick=False, exposure=0.9, name="房间"):
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.render.resolution_x, scene.render.resolution_y = 1920, 1080
    scene.render.resolution_percentage = 50 if quick else 100
    scene.cycles.samples = 32 if quick else 256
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
    scene.view_settings.exposure = exposure
    scene["名字"] = name
    scene["floor"] = 0.0

def camera(name, loc, target, lens=30, focus=None, fstop=2.8):
    d = bpy.data.cameras.new(name)
    d.lens = lens
    d.sensor_width = 36
    if focus is not None:
        d.dof.use_dof = True
        d.dof.focus_distance = (Vector(focus) - Vector(loc)).length
        d.dof.aperture_fstop = fstop
    claim(name)
    ob = link(bpy.data.objects.new(name, d))
    ob.location = loc
    ob.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    return ob
