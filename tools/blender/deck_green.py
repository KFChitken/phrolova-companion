# What grows on the far shore of the bay, for deck_land.py: palms along the town's waterfront, trees in its gardens,
# olive groves on the terraced slopes around it, cypresses, umbrella pines and woods on the hills above.
#
# No tree here is a model: a crown is a few lumpy balls of leaves, a cypress a spindle, a palm a trunk and arching
# fronds. From across the bay (300 m and more) that is what trees are, and thousands of them cost little: all the
# crowns are one mesh (树冠), all the trunks another (树干), the palms' fronds a third (棕榈叶). The woods on the
# farther hills are not trees at all but the terrain's material (deck_land.terrain_mat), matched to these.
import bpy, bmesh, math
import numpy as np
import deck_land as L

# the leaves of each kind of tree (sRGB), chosen by the per-face number "sp" = (index + 0.5) / len(LEAVES)
LEAVES = [(50, 70, 38),        # holm oak, laurel: the dark woods
          (64, 88, 42),        # umbrella pine
          (112, 126, 96),      # olive: grey-green, silver in the wind
          (32, 50, 32),        # cypress
          (42, 76, 34),        # orange and lemon trees
          (72, 84, 48),        # scrub: lentisk, myrtle, heather
          (86, 116, 48),       # plane trees on the square
          (188, 48, 118),      # bougainvillea
          (150, 96, 176),      # wisteria
          (118, 88, 50),       # a palm's husk under its crown
          (204, 172, 44),      # broom in flower
          (128, 122, 112)]     # not leaves at all: the boulders of the breakwater
OAK, PINE, OLIVE, CYPRESS, CITRUS, SCRUB, PLANE, BOUGAIN, WISTERIA, HUSK, BROOM, ROCK = range(len(LEAVES))


def leaf_mat():
    """Leaves in the mass: each tree its own shade of its kind's green, mottled, dark underneath"""
    m, g = L.new_mat("树叶")
    pos = g.node("ShaderNodeTexCoord").outputs["Object"]
    hr, sp = g.attr("hr")[2], g.attr("sp")[2]
    mul = lambda a, b: g.math("MULTIPLY", a, b)
    grey = lambda s: g.xyz(s, s, s)
    col = g.mix(1.0, L.ramp(g, sp, LEAVES), grey(g.mixf(hr, 0.72, 1.22)), "MULTIPLY")
    warm = g.math("FRACT", mul(hr, 7.31))
    col = g.mix(mul(warm, 0.30), col, g.mix(1.0, col, (1.30, 1.10, 0.66), "MULTIPLY"))
    n = g.node("ShaderNodeTexNoise", Scale=1.1, Detail=3.0, Roughness=0.6)
    g.set(n.inputs["Vector"], pos)
    col = g.mix(1.0, col, grey(g.mixf(n.outputs["Fac"], 0.55, 1.40)), "MULTIPLY")
    nz = g.sep(g.node("ShaderNodeNewGeometry").outputs["Normal"])[2]
    col = g.mix(1.0, col, grey(g.mixf(g.smooth(-0.7, 0.6, nz), 0.42, 1.0)), "MULTIPLY")
    b = g.node("ShaderNodeBsdfPrincipled", Roughness=0.75)
    g.set(b.inputs["Base Color"], col)
    bump = g.node("ShaderNodeBump", Strength=0.6, Distance=0.5)
    g.set(bump.inputs["Height"], n.outputs["Fac"])
    g.set(b.inputs["Normal"], bump.outputs["Normal"])
    g.out(L.haze(g, b.outputs[0]))
    return m


def frond_mat():
    """Palm fronds: glossy green, the oldest ones (sp = 1) dry straw"""
    m, g = L.new_mat("棕榈叶")
    hr, dry = g.attr("hr")[2], g.attr("sp")[2]
    col = g.mix(hr, (0.030, 0.075, 0.020), (0.065, 0.115, 0.032))
    col = g.mix(dry, col, (0.23, 0.17, 0.08))
    b = g.node("ShaderNodeBsdfPrincipled", Roughness=0.45)
    g.set(b.inputs["Base Color"], col)
    g.out(L.haze(g, b.outputs[0]))
    return m


def ico(sub):
    """A ball of triangles: (unit vertices, faces)"""
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=1.0)
    bm.verts.index_update()
    v = np.array([p.co[:] for p in bm.verts], np.float64)
    f = np.array([[q.index for q in face.verts] for face in bm.faces], np.int64)
    bm.free()
    return v / np.linalg.norm(v, axis=1, keepdims=True), f


def np_mesh(name, verts, faces, mat, coll_, hr, sp, smooth=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts.tolist(), [], faces.tolist())
    for k, a in (("hr", hr), ("sp", sp)):
        me.attributes.new(k, "FLOAT", "FACE").data.foreach_set("value", np.ascontiguousarray(a, np.float32))
    me.materials.append(mat)
    if smooth:
        me.polygons.foreach_set("use_smooth", np.ones(len(me.polygons), bool))
    ob = bpy.data.objects.new(name, me)
    coll_.objects.link(ob)
    ob["far"] = 1
    return ob


class Grove:
    """Gathers trees, then makes the three meshes"""
    def __init__(self, seed):
        self.rs = np.random.RandomState(seed)
        self.lumps = []       # x y z  rx ry rz  hr sp  amp  shape (0 a ball about its centre, 1 a spindle on its foot)
        self.trunks = []      # ax ay az  bx by bz  ra rb
        self.fronds = []      # x y z  azimuth elevation  length droop width  hr dry
        self.count = {}

    def _n(self, kind):
        self.count[kind] = self.count.get(kind, 0) + 1

    def lump(self, x, y, z, r, sp, hr=None, squash=0.8, amp=0.22):
        self.lumps.append((x, y, z, r, r, r * squash, self.rs.rand() if hr is None else hr, sp, amp, 0))

    def crown(self, x, y, z, r, sp, hr, n=(2, 4), squash=0.82, spread=0.55, amp=0.22):
        """A crown about (x, y, z): one big lump and a few smaller ones round it"""
        rs = self.rs
        self.lumps.append((x, y, z, r, r, r * squash, hr, sp, amp, 0))
        for _ in range(rs.randint(n[0], n[1] + 1)):
            a = rs.uniform(0, 2 * math.pi)
            k = rs.uniform(0.5, 0.74)
            off = spread * r * rs.uniform(0.8, 1.2)
            self.lumps.append((x + off * math.cos(a), y + off * math.sin(a), z + rs.uniform(-0.3, 0.25) * r,
                               k * r, k * r, k * r * squash, hr, sp, amp, 0))

    def broadleaf(self, x, y, z, r, sp=OAK):
        """A round-headed tree (holm oak, plane, orange): r is its crown's radius"""
        rs = self.rs
        h = r * rs.uniform(0.55, 0.95)
        self.trunks.append((x, y, z - 0.4, x + rs.uniform(-0.2, 0.2), y + rs.uniform(-0.2, 0.2), z + h + 0.5 * r, 0.07 * r + 0.06, 0.05 * r + 0.04))
        self.crown(x, y, z + h + 0.78 * r, r, sp, rs.rand())
        self._n("阔叶树")

    def olive(self, x, y, z, r):
        rs = self.rs
        self.trunks.append((x, y, z - 0.4, x + rs.uniform(-0.3, 0.3), y + rs.uniform(-0.3, 0.3), z + 1.7, 0.22, 0.15))
        self.crown(x, y, z + 1.3 + 0.6 * r, r, OLIVE, rs.rand(), n=(2, 3), squash=0.68, spread=0.6, amp=0.28)
        self._n("橄榄树")

    def pine(self, x, y, z, H, r):
        """An umbrella pine: a bare leaning trunk that forks, a wide flat crown"""
        rs = self.rs
        hr = rs.rand()
        a = rs.uniform(0, 2 * math.pi)
        lean = rs.uniform(0.02, 0.14) * H
        tx, ty, top = x + lean * math.cos(a), y + lean * math.sin(a), z + H
        fx, fy, fz = x + (tx - x) * 0.7, y + (ty - y) * 0.7, z + H * 0.7
        self.trunks.append((x, y, z - 0.5, fx, fy, fz, 0.032 * H + 0.08, 0.024 * H + 0.05))
        self.trunks.append((fx, fy, fz, tx, ty, top - 0.1 * r, 0.02 * H + 0.05, 0.05))
        self.lumps.append((tx, ty, top, 0.78 * r, 0.78 * r, 0.30 * r, hr, PINE, 0.2, 0))
        for i in range(rs.randint(5, 8)):
            b = a + i * 2 * math.pi / 6 + rs.uniform(-0.4, 0.4)
            off = r * rs.uniform(0.5, 0.72)
            k = rs.uniform(0.42, 0.6)
            px, py, pz = tx + off * math.cos(b), ty + off * math.sin(b), top - rs.uniform(0.05, 0.3) * r
            self.lumps.append((px, py, pz, k * r, k * r, 0.42 * k * r, hr, PINE, 0.22, 0))
            if i % 2 == 0:
                self.trunks.append((fx, fy, fz, px, py, pz - 0.15 * r, 0.018 * H + 0.04, 0.04))
        self._n("伞松")

    def cypress(self, x, y, z, h, r):
        self.lumps.append((x, y, z - 0.3, r, r, h, self.rs.rand(), CYPRESS, 0.10, 1))
        self._n("柏树")

    def palm(self, x, y, z, H, crown=3.4):
        """A date palm: H to the top of its trunk, `crown` the length of its fronds"""
        rs = self.rs
        hr = rs.rand()
        a = rs.uniform(0, 2 * math.pi)
        lean = rs.uniform(0.0, 0.10) * H
        tx, ty, tz = x + lean * math.cos(a), y + lean * math.sin(a), z + H
        self.trunks.append((x, y, z - 0.4, tx, ty, tz, 0.30, 0.23))
        self.lumps.append((tx, ty, tz - 0.3, 0.52, 0.52, 0.8, hr, HUSK, 0.15, 0))
        n = rs.randint(28, 38)
        for i in range(n):
            t = (i + rs.rand()) / n                     # 0 the newest fronds (upright) … 1 the oldest (hanging)
            elev = math.radians(80 - 108 * t ** 1.15 + rs.uniform(-6, 6))
            length = crown * rs.uniform(0.85, 1.1) * (0.7 + 0.3 * min(1.0, t * 3))
            self.fronds.append((tx, ty, tz, rs.uniform(0, 2 * math.pi), elev, length, 0.30 + 0.30 * t, 0.26 * crown, hr, 1.0 if t > 0.94 else 0.0))
        self._n("棕榈")

    def bush(self, x, y, z, r, sp=SCRUB):
        self.lumps.append((x, y, z + 0.35 * r, r, r, 0.62 * r, self.rs.rand(), sp, 0.3, 0))
        self._n("灌木")

    # ---- the meshes
    def _crowns(self):
        A = np.array(self.lumps, np.float64)
        v0, f0 = ico(2)
        N, V, K = len(A), len(v0), 4
        rs = np.random.RandomState(977)
        # each lump its own bumps: a few waves across the ball
        W = rs.normal(size=(N, K, 3))
        W *= rs.uniform(2.0, 4.2, (N, K, 1)) / np.linalg.norm(W, axis=2, keepdims=True)
        P = rs.uniform(0, 2 * math.pi, (N, K))
        wave = np.sin(np.einsum("vc,nkc->nvk", v0, W) + P[:, None, :]).mean(axis=2)
        disp = 1.0 + 1.6 * A[:, 8][:, None] * wave                                  # (N, V)
        ball = v0[None, :, :] * disp[:, :, None]
        # a cypress: a spindle standing on its foot, widest low down, drawn out to a point
        zn = (v0[:, 2] + 1) / 2
        lat = np.sin(np.pi * zn ** 0.55) ** 0.9
        az = v0[:, :2] / np.maximum(np.linalg.norm(v0[:, :2], axis=1, keepdims=True), 1e-6)
        spindle = np.concatenate([az * lat[:, None], zn[:, None]], axis=1)[None, :, :] * np.stack([disp, disp, np.ones_like(disp)], axis=2)
        unit = np.where((A[:, 9] > 0.5)[:, None, None], spindle, ball)
        verts = A[:, None, 0:3] + unit * A[:, None, 3:6]
        faces = f0[None, :, :] + (np.arange(N) * V)[:, None, None]
        return verts.reshape(-1, 3), faces.reshape(-1, 3), np.repeat(A[:, 6], len(f0)), np.repeat((A[:, 7] + 0.5) / len(LEAVES), len(f0))

    def _trunks(self, sides=5):
        T = np.array(self.trunks, np.float64)
        a, b, ra, rb = T[:, 0:3], T[:, 3:6], T[:, 6], T[:, 7]
        d = b - a
        d /= np.linalg.norm(d, axis=1, keepdims=True)
        ref = np.where(np.abs(d[:, 2:3]) < 0.9, np.array([[0.0, 0.0, 1.0]]), np.array([[1.0, 0.0, 0.0]]))
        u = np.cross(d, ref)
        u /= np.linalg.norm(u, axis=1, keepdims=True)
        v = np.cross(d, u)
        th = np.arange(sides) * 2 * math.pi / sides
        ring = np.cos(th)[None, :, None] * u[:, None, :] + np.sin(th)[None, :, None] * v[:, None, :]
        verts = np.concatenate([a[:, None, :] + ra[:, None, None] * ring, b[:, None, :] + rb[:, None, None] * ring], axis=1)
        s = np.arange(sides)
        quad = np.stack([s, (s + 1) % sides, sides + (s + 1) % sides, sides + s], axis=1)
        faces = quad[None, :, :] + (np.arange(len(T)) * 2 * sides)[:, None, None]
        n = len(T) * sides
        return verts.reshape(-1, 3), faces.reshape(-1, 4), np.zeros(n), np.zeros(n)

    def _fronds(self, seg=6):
        F = np.array(self.fronds, np.float64)
        base, az, el, length, droop, width = F[:, 0:3], F[:, 3], F[:, 4], F[:, 5], F[:, 6], F[:, 7]
        s = np.linspace(0, 1, seg + 1)[None, :]                                       # (1, S)
        hx, hy = np.cos(az)[:, None], np.sin(az)[:, None]
        out = length[:, None] * s * np.cos(el)[:, None]
        up = length[:, None] * s * np.sin(el)[:, None] - (droop * length)[:, None] * s ** 2
        rib = base[:, None, :] + np.stack([out * hx, out * hy, up], axis=2)             # (N, S, 3)
        tan = np.gradient(rib, axis=1)
        tan /= np.maximum(np.linalg.norm(tan, axis=2, keepdims=True), 1e-9)
        side = np.stack([-hy, hx, np.zeros_like(hx)], axis=2)                           # (N, 1, 3)
        nrm = np.cross(np.broadcast_to(side, tan.shape), tan)
        nrm *= np.sign(nrm[:, :, 2:3] + 1e-9)
        half = 0.5 * width[:, None] * (4 * s * (1 - s)) ** 0.6                          # (N, S)
        c, k = math.cos(math.radians(24)), math.sin(math.radians(24))
        left = rib + half[:, :, None] * (c * side + k * nrm)
        right = rib + half[:, :, None] * (-c * side + k * nrm)
        verts = np.stack([left, rib, right], axis=2).reshape(len(F), -1, 3)             # per frond: 3 × (S) points
        j = np.arange(seg)
        quads = np.concatenate([np.stack([3 * j, 3 * j + 1, 3 * j + 4, 3 * j + 3], axis=1),
                                np.stack([3 * j + 1, 3 * j + 2, 3 * j + 5, 3 * j + 4], axis=1)])
        faces = quads[None, :, :] + (np.arange(len(F)) * 3 * (seg + 1))[:, None, None]
        return verts.reshape(-1, 3), faces.reshape(-1, 4), np.repeat(F[:, 8], 2 * seg), np.repeat(F[:, 9], 2 * seg)

    def make(self, coll_):
        obs = []
        if self.lumps:
            v, f, hr, sp = self._crowns()
            obs.append(np_mesh("树冠", v, f, leaf_mat(), coll_, hr, sp))
        if self.trunks:
            v, f, hr, sp = self._trunks()
            obs.append(np_mesh("树干", v, f, L.plain_mat("树皮", None, 1, (0.075, 0.058, 0.045), rough=0.9), coll_, hr, sp))
        if self.fronds:
            v, f, hr, sp = self._fronds()
            obs.append(np_mesh("棕榈叶", v, f, frond_mat(), coll_, hr, sp))
        print("[观景台] 树 " + "，".join(f"{k} {n}" for k, n in self.count.items()) + f"；{len(self.lumps)} 团树冠，{len(self.trunks)} 段树干")
        return obs


def scatter(rs, x0, x1, y0, y1, sx, sy):
    """Points on a jittered grid"""
    X, Y = np.meshgrid(np.arange(x0, x1, sx), np.arange(y0, y1, sy), indexing="ij")
    X = X + rs.uniform(-0.45, 0.45, X.shape) * sx
    Y = Y + rs.uniform(-0.45, 0.45, Y.shape) * sy
    return X.ravel(), Y.ravel()


def plant(gv, town, occ, seed=1907):
    """Plants the far shore into the grove `gv`. `town` is what deck_town.build_town returned, `occ` knows where
    its houses and streets are (and learns where the bigger trees stand)"""
    rs = np.random.RandomState(seed)
    Z = L.SEA_Z
    cx, cy = L.CHURCH

    def at(x, y):
        h, d = L.height_at(x, y)
        return Z + h, d

    def garden_tree(x, y, D, big=True):
        """One tree of a garden, of a kind that suits how high up the town it is"""
        z, d = at(x, y)
        if d < 6:
            return
        k = rs.rand()
        low = D < 110
        if k < (0.40 if low else 0.12):
            gv.broadleaf(x, y, z, rs.uniform(1.6, 2.5), CITRUS)
        elif k < (0.62 if low else 0.36):
            gv.broadleaf(x, y, z, rs.uniform(2.6, 4.0) if big else rs.uniform(2.0, 2.8), OAK)
        elif k < (0.72 if low else 0.62):
            gv.olive(x, y, z, rs.uniform(2.0, 2.8))
        elif k < (0.82 if low else 0.78):
            gv.cypress(x, y, z, rs.uniform(8, 14), rs.uniform(0.9, 1.25))
        elif k < (0.90 if low else 0.94) and big:
            gv.pine(x, y, z, rs.uniform(8, 12), rs.uniform(3.4, 5.0))
        else:
            gv.palm(x, y, z, rs.uniform(4, 7), rs.uniform(2.6, 3.4))

    # ---- the promenade: palms along the water, plane trees at the back of the square
    for x, y in town.palms:
        if rs.rand() < 0.8:
            z, _ = at(x, y)
            gv.palm(x, y, z, rs.uniform(4.5, 8.0), rs.uniform(3.0, 3.8))
            occ.disc(x, y, 1.0)
    sq_y, sq_hw = town.square
    for i in range(7):
        yy = sq_y + rs.uniform(-sq_hw + 2, sq_hw - 2)
        D = rs.uniform(30, 44)
        sx, yaw = town.shore_frame(yy)
        x, y = sx - D * math.cos(yaw), yy - D * math.sin(yaw)
        if occ.free(x, y, 2.0):
            z, _ = at(x, y)
            gv.broadleaf(x, y, z, rs.uniform(3.2, 4.4), PLANE)
            occ.disc(x, y, 2.5)

    # ---- the town's gardens: the lots nobody built on
    for x, y, w, d in town.gaps:
        D = L.shore_x(y) - x
        for _ in range(1 + int(w * d / 40.0 * rs.uniform(0.6, 1.4))):
            px, py = x + rs.uniform(-0.4, 0.4) * d, y + rs.uniform(-0.42, 0.42) * w
            if occ.free(px, py, 1.2):
                garden_tree(px, py, D, big=w * d > 60)
                occ.disc(px, py, 1.6)
        if rs.rand() < 0.35:
            # bougainvillea or wisteria over the garden's wall
            px, py = x - 0.45 * d, y + rs.uniform(-0.3, 0.3) * w
            z, dd = at(px, py)
            if dd > 6:
                r = rs.uniform(1.2, 2.2)
                gv.lump(px, py, z + rs.uniform(1.2, 2.6), r, BOUGAIN if rs.rand() < 0.7 else WISTERIA, squash=0.7, amp=0.3)

    # ---- villas: a pair of cypresses, a pine or a palm, something round behind
    for x, y, yaw, w, d in town.villas:
        fx, fy = math.cos(yaw), math.sin(yaw)
        for k in (-1, 1):
            px, py = x + fx * (d / 2 + 2.5) - fy * k * (w / 2 + 1.5), y + fy * (d / 2 + 2.5) + fx * k * (w / 2 + 1.5)
            if occ.free(px, py, 1.0) and rs.rand() < 0.8:
                z, _ = at(px, py)
                gv.cypress(px, py, z, rs.uniform(9, 14), rs.uniform(0.9, 1.2))
                occ.disc(px, py, 1.2)
        for _ in range(rs.randint(2, 5)):
            a, r = rs.uniform(0, 2 * math.pi), rs.uniform(0.75, 1.5) * max(w, d)
            px, py = x + r * math.cos(a), y + r * math.sin(a)
            if occ.free(px, py, 2.0):
                garden_tree(px, py, 200.0)
                occ.disc(px, py, 2.0)

    # ---- cypresses: behind the church, and two rows up the path from the church to the top of the hill
    for i in range(16):
        x, y = cx - rs.uniform(30, 62), cy + rs.uniform(-34, 34)
        if occ.free(x, y, 1.0):
            z, d = at(x, y)
            gv.cypress(x, y, z, rs.uniform(10, 16), rs.uniform(1.0, 1.35))
            occ.disc(x, y, 1.2)
    for px, py in town.avenue:
        z, d = at(px, py)
        gv.cypress(px, py, z, rs.uniform(11, 15), rs.uniform(1.0, 1.3))
        occ.disc(px, py, 1.2)

    # ---- olive groves on the terraces: rows along each wall's top
    X, Y = scatter(rs, -980, -300, -340, 1320, 3.2, 5.5)
    h, d, _ = L.ground(X, Y)
    t, w = L.cover(X, Y, h, d)
    band = np.mod(h / L.TERRACE, 1.0)
    keep = (t > 0.5) & (band > 0.62) & (band < 0.92) & (rs.rand(len(X)) < 0.08 + 0.55 * L.groves(X, Y)) & (np.hypot(X, Y) < 1500)
    for x, y, hh in zip(X[keep], Y[keep], h[keep]):
        if occ.free(x, y, 1.4):
            k = rs.rand()
            if k < 0.93:
                gv.olive(x, y, Z + hh, rs.uniform(1.7, 2.5))
            elif k < 0.97:
                gv.cypress(x, y, Z + hh, rs.uniform(8, 13), rs.uniform(0.9, 1.2))
            else:
                gv.broadleaf(x, y, Z + hh, rs.uniform(1.8, 2.6), CITRUS)

    # ---- woods: pines and holm oaks; whole trees where they are near, a lump of green each farther off
    X, Y = scatter(rs, -1500, -300, -700, 1500, 6.0, 6.0)
    h, d, _ = L.ground(X, Y)
    t, w = L.cover(X, Y, h, d)
    dist = np.hypot(X, Y)
    keep = (w > 0.15 + 0.8 * rs.rand(len(X))) & (dist < 1500) & (d > 25)
    for x, y, hh, dd in zip(X[keep], Y[keep], h[keep], dist[keep]):
        if not occ.free(x, y, 1.5):
            continue
        pine = rs.rand() < 0.42
        if dd < 900:
            if pine:
                gv.pine(x, y, Z + hh, rs.uniform(8, 13), rs.uniform(3.6, 5.4))
            else:
                gv.broadleaf(x, y, Z + hh, rs.uniform(3.0, 4.6), OAK)
        elif pine:
            r = rs.uniform(3.8, 5.6)
            gv.lump(x, y, Z + hh + rs.uniform(7, 11), r, PINE, squash=0.4)
        else:
            r = rs.uniform(3.2, 5.0)
            gv.lump(x, y, Z + hh + 1.1 * r, r, OAK, squash=0.9, amp=0.26)

    # ---- scrub on the open slopes and the cliffs' tops, broom in flower here and there
    X, Y = scatter(rs, -1150, -300, -640, 1150, 4.5, 4.5)
    h, d, paved = L.ground(X, Y)
    t, w = L.cover(X, Y, h, d)
    keep = L.inside(X, Y, L.NORTH_LAND) & (d > 5) & (t < 0.3) & (w < 0.5) & (paved < 0.25) & (rs.rand(len(X)) < 0.13) & (np.hypot(X, Y) < 1250)
    for x, y, hh in zip(X[keep], Y[keep], h[keep]):
        if occ.free(x, y, 1.0):
            k = rs.rand()
            gv.bush(x, y, Z + hh, rs.uniform(0.9, 2.2), BROOM if k < 0.06 else OAK if k < 0.3 else SCRUB)

    # ---- umbrella pines on the headland, about the lighthouse
    for i in range(60):
        x, y = rs.uniform(-800, -470), rs.uniform(-548, -335)
        z, d = at(x, y)
        if d > 12 and (x - L.LIGHTHOUSE[0]) ** 2 + (y - L.LIGHTHOUSE[1]) ** 2 > 18 ** 2:
            gv.pine(x, y, z, rs.uniform(7, 11), rs.uniform(3.4, 5.0))
