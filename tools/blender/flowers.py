# Small white wild flowers in a bud vase, and a wooden comb: things on her dressing table, drawn live by the app
# (each bunch is one object; the app shows one bunch a day). Made from scratch here, no downloaded models:
#   bud_vase   a small pale celadon porcelain vase, turned on a lathe
#   daisies    white field daisies (雏菊): a yellow domed centre, a ring of narrow white petals, a few buds
#   gypsophila baby's breath (满天星): thin forking stems, clouds of tiny white florets at their tips
#   comb       a wooden comb (木梳): an arched back and fine teeth
# All sizes in metres; a bunch stands on `base` (the vase's bottom centre).
import math
import random

import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector

from home_kit import link, principled

UP = Vector((0, 0, 1))

# the vase: (height, radius) from its foot to its lip
VASE = [(0.0, 0.0), (0.0, 0.026), (0.004, 0.029), (0.02, 0.037), (0.042, 0.041), (0.066, 0.036), (0.088, 0.022),
        (0.104, 0.0125), (0.118, 0.0115), (0.128, 0.0145), (0.132, 0.0155), (0.133, 0.0135), (0.124, 0.0105), (0.11, 0.0)]
VASE_LIP = 0.13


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


def _vase(bm, mat):
    _lathe(bm, VASE, Vector((0, 0, 0)), Quaternion(), mat, seg=28)


def _stems_from_neck(rng, n, spread, lo, hi):
    """Where n stems leave the vase's neck and where they end: fanned out round it, the middle ones taller"""
    out = []
    for i in range(n):
        a = 2 * math.pi * (i + rng.uniform(-0.3, 0.3)) / n
        lean = spread * rng.uniform(0.35, 1.0)
        d = Vector((math.cos(a) * lean, math.sin(a) * lean, 1)).normalized()
        start = Vector((rng.uniform(-0.004, 0.004), rng.uniform(-0.004, 0.004), VASE_LIP - 0.03))
        length = rng.uniform(lo, hi) * (1.0 - 0.35 * lean / max(spread, 1e-6))
        out.append((start, d, length))
    return out


def daisies(name, base, coll, seed=3):
    """White field daisies in the vase: a loose dome of a dozen open heads facing up and out, three buds"""
    rng = random.Random(seed)
    mats = [principled("vase_celadon", (0.70, 0.80, 0.76), 0.22, coat=0.5),
            principled("daisy_petal", (0.93, 0.93, 0.90), 0.55, sss=0.15),
            principled("daisy_centre", (0.86, 0.62, 0.10), 0.7),
            principled("flower_stem", (0.22, 0.36, 0.12), 0.6)]
    VASE_M, PETAL, CENTRE, STEM = range(4)
    bm = bmesh.new()
    _vase(bm, VASE_M)
    for k, (start, d, length) in enumerate(_stems_from_neck(rng, 15, 1.0, 0.13, 0.21)):
        tip = start + d * length
        bend = Vector((d.x, d.y, 0)) * length * rng.uniform(0.12, 0.28)
        pts = _curve(start, tip, bend)
        _tube(bm, pts, 0.0013, 0.0010, STEM)
        # heads turn out to the light and the room, few straight up
        out = Vector((d.x, d.y, 0)).normalized() if d.xy.length > 1e-6 else Vector((1, 0, 0))
        face = ((pts[-1] - pts[-2]).normalized() * 0.5 + out * 1.1 + UP * 0.25).normalized()
        rot = UP.rotation_difference(face)
        if k >= 12:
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
    return ob


def gypsophila(name, base, coll, seed=5):
    """Baby's breath in the vase: thin stems forking five times into a cloud of tiny white florets"""
    rng = random.Random(seed)
    mats = [principled("vase_celadon", (0.70, 0.80, 0.76), 0.22, coat=0.5),
            principled("gyps_floret", (0.95, 0.95, 0.93), 0.6, sss=0.1),
            principled("gyps_stem", (0.42, 0.52, 0.30), 0.6)]
    VASE_M, FLORET, STEM = range(3)
    bm = bmesh.new()
    _vase(bm, VASE_M)

    def branch(p, d, length, r, depth):
        tip = p + d * length
        bend = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), 0)) * length * 0.08
        _tube(bm, _curve(p, tip, bend, n=4), r, r * 0.8, STEM, sides=4)
        if depth == 0:
            for _ in range(rng.randint(3, 6)):
                off = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-0.3, 1))).normalized() * rng.uniform(0.002, 0.0045)
                _blob(bm, tip + off, rng.uniform(0.0024, 0.0034), FLORET, squash=0.8, sub=0)
            return
        for _ in range(2 if rng.random() < 0.6 else 3):
            u, v = _frame(d)
            a = rng.uniform(0, 2 * math.pi)
            spread = math.radians(rng.uniform(25, 45))
            nd = (d * math.cos(spread) + (u * math.cos(a) + v * math.sin(a)) * math.sin(spread) + UP * 0.1).normalized()
            branch(tip, nd, length * rng.uniform(0.6, 0.72), r * 0.78, depth - 1)

    for start, d, length in _stems_from_neck(rng, 7, 0.7, 0.07, 0.1):
        branch(start, d, length, 0.0015, 5)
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
