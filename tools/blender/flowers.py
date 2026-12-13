# Small white wild flowers, each kind in a vase that suits it, and a wooden comb: things on her dressing table, drawn
# live by the app (each bunch is one object with its own vase; the app shows the one she picked). Made from scratch
# here, no downloaded models:
#   daisies    white field daisies (雏菊) loosely in a cream stoneware milk jug: a wide mouth, a pinched spout, a
#              handle, a brown rim; a dome of open heads, a few buds and leaves over the lip
#   gypsophila baby's breath (满天星) in a slim pale celadon bottle with a long neck: thin forking stems, clouds of
#              tiny white florets at their tips
#   comb       a wooden comb (木梳): an arched back and fine teeth
# All sizes in metres; a bunch stands on `base` (its vase's bottom centre). The app finds a vase by its material's
# name (vase_…) and puts her hand to its lip (src/renderer/src/study/props.ts).
import math
import random

import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector

from home_kit import link, principled

UP = Vector((0, 0, 1))

# the milk jug for the daisies: (height, radius) from its foot over its rim and down inside
JUG = [(0.0, 0.0), (0.0, 0.026), (0.002, 0.0295), (0.007, 0.031), (0.02, 0.0365), (0.038, 0.0405), (0.056, 0.0400),
       (0.072, 0.0355), (0.085, 0.0310), (0.095, 0.0312), (0.101, 0.0332), (0.1055, 0.0345), (0.1075, 0.0328),
       (0.1050, 0.0302), (0.097, 0.0278), (0.086, 0.0270), (0.070, 0.0315), (0.045, 0.0355), (0.020, 0.0310),
       (0.010, 0.020), (0.008, 0.0)]
JUG_LIP = 0.106
# the bottle for the baby's breath: a round shoulder, a long thin neck, a little flared lip
BOTTLE = [(0.0, 0.0), (0.0, 0.024), (0.002, 0.0265), (0.008, 0.0290), (0.030, 0.0320), (0.060, 0.0325), (0.082, 0.0300),
          (0.098, 0.0225), (0.110, 0.0130), (0.122, 0.0088), (0.140, 0.0082), (0.152, 0.0092), (0.158, 0.0110),
          (0.1605, 0.0114), (0.1610, 0.0100), (0.1585, 0.0076), (0.148, 0.0064), (0.130, 0.0060), (0.118, 0.0)]
BOTTLE_LIP = 0.16


def _frame(t):
    """Two unit vectors square to t and to each other"""
    a = Vector((1, 0, 0)) if abs(t.x) < 0.9 else Vector((0, 1, 0))
    u = t.cross(a).normalized()
    return u, t.cross(u).normalized()


def _tube(bm, pts, r0, r1, mat, sides=5):
    """A tube through pts, its radius going from r0 to r1, its far end closed"""
    rings = []
    n = len(pts)
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]).normalized()
        u, v = _frame(t)
        r = r0 + (r1 - r0) * i / max(1, n - 1)
        rings.append([bm.verts.new(p + (u * math.cos(2 * math.pi * k / sides) + v * math.sin(2 * math.pi * k / sides)) * r) for k in range(sides)])
    for a, b in zip(rings, rings[1:]):
        for k in range(sides):
            f = bm.faces.new((a[k], a[(k + 1) % sides], b[(k + 1) % sides], b[k]))
            f.material_index = mat
            f.smooth = True
    tip = bm.verts.new(pts[-1] + (pts[-1] - pts[-2]).normalized() * r1)
    for k in range(sides):
        f = bm.faces.new((rings[-1][k], rings[-1][(k + 1) % sides], tip))
        f.material_index = mat


def _curve(a, b, bend, n=8):
    """Points on a gentle arc from a to b, its middle pushed `bend` sideways (a vector)"""
    c = (a + b) / 2 + bend
    return [a.lerp(c, t).lerp(c.lerp(b, t), t) for t in (i / (n - 1) for i in range(n))]


def _lathe(bm, prof, at, rot, mat, seg=20):
    """A lathe (profile of (z, r)) turned about its local Z, placed at `at` turned by `rot` (a Quaternion)"""
    m = Matrix.Translation(at) @ rot.to_matrix().to_4x4()
    rings = [[bm.verts.new(m @ Vector((r * math.cos(2 * math.pi * k / seg), r * math.sin(2 * math.pi * k / seg), z))) for k in range(seg)] for z, r in prof]
    for a, b in zip(rings, rings[1:]):
        for k in range(seg):
            f = bm.faces.new((a[k], a[(k + 1) % seg], b[(k + 1) % seg], b[k]))
            f.material_index = mat
            f.smooth = True


def _blob(bm, at, r, mat, squash=1.0, rot=None, sub=1):
    """A little round thing (a floret, a bud)"""
    res = bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
    m = Matrix.Translation(at) @ (rot or Quaternion()).to_matrix().to_4x4() @ Matrix.Diagonal((1, 1, squash, 1))
    bmesh.ops.transform(bm, matrix=m, verts=res["verts"])
    for f in {f for v in res["verts"] for f in v.link_faces}:
        f.material_index = mat
        f.smooth = True


def _finish(bm, name, mats, coll):
    me = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    return link(bpy.data.objects.new(name, me), coll)


def _smooth(prof, n=4):
    """The profile through its points as a smooth curve (Catmull-Rom), n points to each span: no facets in its outline"""
    out = []
    pts = [prof[0]] + list(prof) + [prof[-1]]
    for i in range(1, len(pts) - 2):
        p0, p1, p2, p3 = (Vector(q) for q in pts[i - 1:i + 3])
        for k in range(n):
            t = k / n
            q = 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t)
            out.append((max(0.0, q.x), max(0.0, q.y)))
    out.append(prof[-1])
    return out


def _vessel(bm, prof, mat, seg=64, warp=None, rim=None):
    """A vase turned on a lathe, smooth: `warp(z, a)` gives (radius ×, z +) at a height and angle (a spout); faces
    higher than rim[0] get material rim[1] (a glaze that runs thin at the edge)"""
    rings = []
    for z, r in _smooth(prof):
        ring = []
        for k in range(seg):
            a = 2 * math.pi * k / seg
            f, dz = warp(z, a) if warp else (1.0, 0.0)
            ring.append(bm.verts.new(Vector((r * f * math.cos(a), r * f * math.sin(a), z + dz))))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        for k in range(seg):
            f = bm.faces.new((a[k], a[(k + 1) % seg], b[(k + 1) % seg], b[k]))
            f.material_index = rim[1] if rim and min(a[k].co.z, b[k].co.z) > rim[0] else mat
            f.smooth = True


def _through(pts, n=5):
    """A smooth curve through the points (Catmull-Rom), n points to each span"""
    pts = [Vector(p) for p in pts]
    ext = [pts[0] * 2 - pts[1]] + pts + [pts[-1] * 2 - pts[-2]]
    out = []
    for i in range(1, len(ext) - 2):
        p0, p1, p2, p3 = ext[i - 1:i + 3]
        for k in range(n):
            t = k / n
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t))
    out.append(pts[-1])
    return out


def _stems_from_neck(rng, n, spread, lo, hi, lip):
    """Where n stems stand in a narrow neck, where they come out of it (above its lip, so none goes through its wall)
    and where they go from there: fanned out round it, the middle ones longer"""
    out = []
    for i in range(n):
        a = 2 * math.pi * (i + rng.uniform(-0.3, 0.3)) / n
        lean = spread * rng.uniform(0.35, 1.0)
        d = Vector((math.cos(a) * lean, math.sin(a) * lean, 1)).normalized()
        start = Vector((rng.uniform(-0.0012, 0.0012), rng.uniform(-0.0012, 0.0012), lip - 0.03))
        out_at = Vector((math.cos(a), math.sin(a), 0)) * rng.uniform(0.0008, 0.0022) + Vector((0, 0, lip + 0.005))
        length = rng.uniform(lo, hi) * (1.0 - 0.35 * lean / max(spread, 1e-6))
        out.append((start, out_at, d, length))
    return out


def _stems_from_mouth(rng, n, mouth, lip):
    """Where n stems stand in a wide mouth, where they come out of it (spread over it, above its rim, so none goes
    through the wall) and where they go from there: leaning out the further out they stand, the middle ones longest,
    the outer ones lower and out over the rim: a loose dome"""
    out = []
    golden = math.pi * (3 - math.sqrt(5))
    for i in range(n):
        ring = math.sqrt((i + 0.5) / n)
        a = i * golden + rng.uniform(-0.25, 0.25)
        side = Vector((math.cos(a), math.sin(a), 0))
        start = side * mouth * ring * 0.4 + Vector((0, 0, lip - 0.035))
        out_at = side * mouth * ring * rng.uniform(0.8, 1.0) + Vector((0, 0, lip + 0.006))
        lean = 0.15 + 1.05 * ring ** 1.4 + rng.uniform(-0.08, 0.08)
        d = (side * lean + UP).normalized()
        length = (0.127 - 0.055 * ring) * rng.uniform(0.9, 1.08)
        out.append((start, out_at, d, length))
    return out


def _leaf_over(bm, side, rim_r, rim_top, length, width, mat, droop=0.5, twist=0.0):
    """A narrow leaf on a stem in the vase: up out of the mouth, over the rim (clear of it) and down outside, its
    tip curling down; narrow where it comes out, widest a third along, pointed"""
    up = Vector((0, 0, 1))
    line = _through([side * 0.012 + up * (rim_top - 0.016),
                     side * (rim_r - 0.008) + up * (rim_top + 0.006),
                     side * (rim_r + 0.006 + 0.3 * length) + up * (rim_top + 0.004 - 0.15 * droop * length),
                     side * (rim_r + 0.006 + 0.7 * length) + up * (rim_top - 0.7 * droop * length)], n=6)
    across = side.cross(up).normalized()
    prev = None
    n = len(line)
    for i, p in enumerate(line):
        t = i / (n - 1)
        tangent = (line[min(i + 1, n - 1)] - line[max(i - 1, 0)]).normalized()
        w = Quaternion(tangent, twist * t) @ across
        # a stalk inside the vase, then the blade: widest a third along, to a point
        blade = max(0.0, (t - 0.28) / 0.72)
        half = width * 0.5 * (0.12 if blade == 0 else max(0.12, math.sin(math.pi * min(0.97, blade ** 0.8))))
        pair = (bm.verts.new(p - w * half), bm.verts.new(p + w * half))
        if prev:
            f = bm.faces.new((prev[0], prev[1], pair[1], pair[0]))
            f.material_index = mat
            f.smooth = True
        prev = pair


def daisies(name, base, coll, seed=3, yaw=0.0):
    """White field daisies in a cream milk jug: a loose dome of open heads facing up and out, a few buds, leaves over
    the lip; its handle on local -X, the whole turned `yaw` degrees"""
    rng = random.Random(seed)
    mats = [principled("vase_jug", (0.86, 0.82, 0.72), 0.32, coat=0.35),
            principled("vase_jug_rim", (0.46, 0.34, 0.22), 0.45, coat=0.25),
            principled("daisy_petal", (0.93, 0.93, 0.90), 0.55, sss=0.15),
            principled("daisy_centre", (0.86, 0.62, 0.10), 0.7),
            principled("flower_stem", (0.22, 0.36, 0.12), 0.6)]
    JUG_M, RIM, PETAL, CENTRE, STEM = range(5)
    bm = bmesh.new()

    def spout(z, a):
        # the rim pinched out into a little spout on +X, the handle opposite
        t = min(1.0, max(0.0, (z - 0.092) / 0.0155))
        c = max(0.0, math.cos(a)) ** 6
        return 1 + 0.32 * c * t * t, 0.004 * c * t * t

    _vessel(bm, JUG, JUG_M, seg=64, warp=spout, rim=(0.1035, RIM))
    h0, h1 = Vector((-0.0300, 0, 0.0905)), Vector((-0.0385, 0, 0.032))
    _tube(bm, _curve(h0, h1, Vector((-0.072, 0, 0.083)) - (h0 + h1) / 2, n=14), 0.0048, 0.0042, JUG_M, sides=10)
    # leaves out over the rim, at the sides (not over the spout or into the handle)
    for deg in (55, 90, 125, 235, 270, 305):
        a = math.radians(deg + rng.uniform(-8, 8))
        _leaf_over(bm, Vector((math.cos(a), math.sin(a), 0)), 0.0345, 0.1075, rng.uniform(0.04, 0.055), rng.uniform(0.008, 0.011), STEM,
                   droop=rng.uniform(0.4, 0.65), twist=rng.uniform(-0.6, 0.6))
    for k, (start, out_at, d, length) in enumerate(_stems_from_mouth(rng, 22, 0.019, JUG_LIP)):
        tip = out_at + d * length
        lean = d.xy.length
        bend = Vector((d.x, d.y, 0)) * length * rng.uniform(0.05, 0.11)
        pts = _through([start, out_at, out_at + d * length * 0.5 + bend, tip], n=4)
        _tube(bm, pts, 0.0013, 0.0010, STEM)
        # heads turn out to the light and the room the further out they stand; the middle ones mostly up
        out = Vector((d.x, d.y, 0)).normalized() if lean > 1e-6 else Vector((1, 0, 0))
        face = ((pts[-1] - pts[-2]).normalized() * 0.6 + out * (0.15 + 0.7 * lean) + UP * 0.45).normalized()
        rot = UP.rotation_difference(face)
        if k % 6 == 4:
            # a bud: a closed green-white head
            _blob(bm, tip + face * 0.004, 0.0045, PETAL, squash=1.3, rot=rot)
            continue
        size = rng.uniform(1.0, 1.3)
        # the domed yellow centre
        _lathe(bm, [(0.0, 0.0055 * size), (0.0018 * size, 0.0052 * size), (0.0032 * size, 0.0035 * size), (0.0038 * size, 0.0)], tip, rot, CENTRE, seg=16)
        # the petals: narrow, a little cupped up, slightly uneven
        n = rng.randint(17, 21)
        for i in range(n):
            a = 2 * math.pi * (i + rng.uniform(-0.2, 0.2)) / n
            out = rot @ Vector((math.cos(a), math.sin(a), 0))
            side = rot @ Vector((-math.sin(a), math.cos(a), 0))
            up = rot @ UP
            L = 0.0125 * size * rng.uniform(0.85, 1.1)
            w = 0.0016 * size
            lift = math.radians(rng.uniform(8, 24))
            ring = []
            for s in range(4):
                t = s / 3
                p = tip + up * 0.0012 + out * (0.0045 * size + L * t * math.cos(lift)) + up * (L * t * math.sin(lift) - 0.0015 * t * t)
                half = w * (0.55 + 0.6 * math.sin(math.pi * min(0.95, t * 0.9 + 0.1)))
                ring.append((bm.verts.new(p - side * half), bm.verts.new(p + side * half)))
            for (a0, b0), (a1, b1) in zip(ring, ring[1:]):
                f = bm.faces.new((a0, b0, b1, a1))
                f.material_index = PETAL
                f.smooth = True
    ob = _finish(bm, name, mats, coll)
    ob.location = base
    ob.rotation_euler = (0, 0, math.radians(yaw))
    return ob


def gypsophila(name, base, coll, seed=5):
    """Baby's breath in a slim celadon bottle: thin stems forking five times into a cloud of tiny white florets"""
    rng = random.Random(seed)
    mats = [principled("vase_celadon", (0.70, 0.80, 0.76), 0.22, coat=0.5),
            principled("gyps_floret", (0.95, 0.95, 0.93), 0.6, sss=0.1),
            principled("gyps_stem", (0.42, 0.52, 0.30), 0.6)]
    VASE_M, FLORET, STEM = range(3)
    bm = bmesh.new()
    _vessel(bm, BOTTLE, VASE_M, seg=56)

    def branch(p, d, length, r, depth):
        tip = p + d * length
        bend = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), 0)) * length * 0.08
        _tube(bm, _curve(p, tip, bend, n=4), r, r * 0.8, STEM, sides=4)
        if depth == 0:
            for _ in range(rng.randint(3, 5)):
                off = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-0.3, 1))).normalized() * rng.uniform(0.002, 0.0045)
                _blob(bm, tip + off, rng.uniform(0.0024, 0.0034), FLORET, squash=0.8, sub=0)
            return
        for _ in range(2 if rng.random() < 0.6 else 3):
            u, v = _frame(d)
            a = rng.uniform(0, 2 * math.pi)
            spread = math.radians(rng.uniform(25, 45))
            nd = (d * math.cos(spread) + (u * math.cos(a) + v * math.sin(a)) * math.sin(spread) + UP * 0.1).normalized()
            branch(tip, nd, length * rng.uniform(0.6, 0.72), r * 0.78, depth - 1)

    for start, out_at, d, length in _stems_from_neck(rng, 9, 0.75, 0.042, 0.062, BOTTLE_LIP):
        # up the neck and out of it, then forking
        _tube(bm, _through([start, (start + out_at) / 2, out_at], n=3), 0.0015, 0.0015, STEM, sides=4)
        branch(out_at, d, length, 0.0015, 5)
    ob = _finish(bm, name, mats, coll)
    ob.location = base
    return ob


def comb(name, at, yaw_deg, coll):
    """A wooden comb lying flat: an arched back 11 cm long and fine teeth; `at` is its middle on the table"""
    wood = principled("comb_wood", (0.30, 0.15, 0.07), 0.42, coat=0.3)
    bm = bmesh.new()
    W, T, H_BACK, H_TEETH, N = 0.11, 0.0045, 0.017, 0.026, 26
    # the back: an arch, extruded through its thickness (lying flat: its height runs along local Y)
    arch = [Vector((-W / 2 + W * i / 24, H_BACK * (0.55 + 0.45 * math.sin(math.pi * i / 24)), 0)) for i in range(25)]
    outline = [Vector((W / 2, 0, 0)), Vector((-W / 2, 0, 0))] + arch
    bot = [bm.verts.new(p) for p in outline]
    top = [bm.verts.new(p + Vector((0, 0, T))) for p in outline]
    bm.faces.new(list(reversed(bot)))
    bm.faces.new(top)
    for i in range(len(outline)):
        j = (i + 1) % len(outline)
        bm.faces.new((bot[i], bot[j], top[j], top[i]))
    # the teeth, tapering, a little thinner than the back
    gap = (W - 0.006) / N
    for i in range(N):
        x = -W / 2 + 0.003 + gap * (i + 0.5)
        res = bmesh.ops.create_cube(bm, size=1)
        bmesh.ops.transform(bm, matrix=Matrix.Translation((x, -H_TEETH / 2, T * 0.45)) @ Matrix.Diagonal((gap * 0.5, H_TEETH, T * 0.8, 1)), verts=res["verts"])
        for v in res["verts"]:
            if v.co.y < -H_TEETH * 0.9:
                v.co.x = x + (v.co.x - x) * 0.45
    ob = _finish(bm, name, [wood], coll)
    ob.location = at
    ob.rotation_euler = (0, 0, math.radians(yaw_deg))
    return ob
