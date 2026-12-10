# The town on the far shore of the bay, for deck_land.py: tall narrow plastered houses shoulder to shoulder along
# the waterfront, streets of them stepping up the hill behind, thinning out into villas and gardens above. Ligurian
# in its colours: ochre, orange, brick red, cream and old rose, green shutters, clay roofs.
#
# The houses are one mesh (小城). A wall is one quad: its windows, shutters, doors, shop fronts and arcades are drawn
# by the facade material from the quad's UVs (u counts bays across, v counts storeys up) and a few numbers stored
# per face (FACE_ATTRS). Roofs, chimneys, balconies, awnings and café umbrellas are real geometry, so they catch
# the sun and throw shadows. Windows light up at night in the night-light groups 2 and 3 (see deck_land.py).
import math
from types import SimpleNamespace
import numpy as np
import deck_land as L

# per face: hr   the house's own random number (its colour, its shutters, its details)
#           kind 0 a street front, 1 a side or back wall (a window here and there), 2 plain (gables, chimneys)
#           bal  balconies, where the windows reach the floor: 0 none, 1 the first floor, 2 the middle bay on
#                every floor, 3 every window, 4 the first two floors
#           nb   bays across this wall
#           gf   the ground floor: 0 a door and small windows, 1 shop fronts, 2 an arcade
#           ns   storeys
FACE_ATTRS = ("hr", "kind", "bal", "nb", "gf", "ns")
LAMP_WASH = 0.7      # how bright the street lamps' light lies on the walls at night
FACADE, ROOF, FLAT, TRIM, RAIL, AWNING, DARK = range(7)

# sRGB colours of the plaster, the commoner ones more than once
PLASTER = [(226, 178, 92), (236, 196, 110), (214, 160, 84), (222, 150, 84), (206, 122, 76), (184, 96, 62),
           (166, 74, 56), (224, 164, 142), (236, 222, 188), (240, 232, 212), (208, 176, 126), (232, 206, 150),
           (216, 140, 100), (238, 214, 170)]
SHUTTERS = [(44, 82, 56), (44, 82, 56), (52, 92, 70), (70, 48, 32), (48, 78, 88), (96, 104, 96), (38, 64, 48)]
ROOFS = [(176, 96, 62), (158, 82, 56), (166, 108, 80), (128, 76, 58), (186, 116, 78), (144, 90, 66), (150, 74, 52), (170, 104, 66)]
AWNINGS = [(40, 96, 64), (172, 50, 40), (48, 84, 130), (214, 130, 50), (230, 220, 190), (150, 40, 52), (232, 226, 210)]


def balcony_cells(bal, nb, storeys):
    """Which (bay, storey) windows of a street front open onto a balcony: the same rule as in the facade material"""
    out = []
    for st in range(1, storeys):
        for bay in range(nb):
            if (bal == 1 and st == 1) or (bal == 2 and bay == nb // 2) or bal == 3 or (bal == 4 and st <= 2):
                out.append((bay, st))
    return out


def facade_mat():
    """Plastered house fronts, weathered; each window may glow at night in group 2 or 3"""
    m, g = L.new_mat("房子")
    add = lambda a, b: g.math("ADD", a, b)
    sub = lambda a, b: g.math("SUBTRACT", a, b)
    mul = lambda a, b: g.math("MULTIPLY", a, b)
    gt = lambda a, b: g.math("GREATER_THAN", a, b)
    lt = lambda a, b: g.math("LESS_THAN", a, b)
    mx = lambda a, b: g.math("MAXIMUM", a, b)
    fract = lambda a: g.math("FRACT", a)
    floor = lambda a: g.math("FLOOR", a)
    inv = lambda a: g.math("SUBTRACT", 1.0, a)
    eq = lambda a, b: lt(g.math("ABSOLUTE", sub(a, b)), 0.5)
    between = lambda x, lo, hi: mul(gt(x, lo), lt(x, hi))

    def all_(*xs):
        r = xs[0]
        for x in xs[1:]:
            r = mul(r, x)
        return r

    def any_(*xs):
        r = xs[0]
        for x in xs[1:]:
            r = mx(r, x)
        return r

    def grey(s):
        return g.xyz(s, s, s)

    def noise(scale, detail=3.0, rough=0.55, stretch=None):
        n = g.node("ShaderNodeTexNoise", Scale=scale, Detail=detail, Roughness=rough)
        g.set(n.inputs["Vector"], g.vmath("MULTIPLY", pos, stretch) if stretch else pos)
        return n.outputs["Fac"]

    pos = g.node("ShaderNodeTexCoord").outputs["Object"]
    uv = g.sep(g.node("ShaderNodeUVMap").outputs["UV"])
    u, v = uv[0], uv[1]
    hr, kind, bal, nb, gf, ns = (g.attr(a)[2] for a in FACE_ATTRS)
    bay, st = floor(u), floor(v)
    au = g.math("ABSOLUTE", sub(fract(u), 0.5))       # 0 in the middle of a bay, 0.5 at its edges
    fv = fract(v)                                      # 0 at a storey's floor, 1 at its ceiling
    r1, r2, r3, r4 = (fract(mul(hr, k)) for k in (7.31, 13.7, 29.3, 53.9))

    def dice(du, dv, k):
        wn = g.node("ShaderNodeTexWhiteNoise")
        wn.noise_dimensions = "3D"
        g.set(wn.inputs["Vector"], g.xyz(add(bay, du), add(st, dv), mul(hr, k)))
        return g.sep(wn.outputs["Color"])

    d = dice(0.0, 0.0, 977.0)        # lit at night?, which group, shutters closed?
    e = dice(31.0, 17.0, 613.0)      # a window in a side wall?, curtains?, -
    front = lt(kind, 0.5)
    side = between(kind, 0.5, 1.5)
    upper = mul(gt(v, 1.0), lt(v, ns))
    ground = lt(v, 1.0)

    # ---- the windows of the upper floors
    has = mul(upper, any_(front, mul(side, gt(e[0], 0.62))))
    mid = eq(bay, floor(mul(nb, 0.5)))
    french = all_(front, upper, any_(mul(eq(bal, 1.0), lt(v, 2.0)), mul(eq(bal, 2.0), mid), eq(bal, 3.0), mul(eq(bal, 4.0), lt(v, 3.0))))
    hw = add(0.145, mul(r3, 0.03))                     # half a window's width, in bays
    wbot = g.mixf(french, 0.30, 0.045)
    wtop = 0.80
    in_v = mul(gt(fv, wbot), lt(fv, wtop))
    opening = all_(has, in_v, lt(au, hw))
    framed = lt(r2, 0.65)
    frame = all_(has, framed, lt(au, add(hw, 0.035)), gt(fv, sub(wbot, 0.03)), lt(fv, wtop + 0.04), inv(opening))
    sill = all_(has, inv(french), lt(au, add(hw, 0.06)), gt(fv, sub(wbot, 0.04)), lt(fv, wbot))
    shut = all_(has, front, in_v, gt(au, hw), lt(au, sub(mul(hw, 2.0), 0.012)))
    closed = lt(d[2], 0.26)

    # ---- the ground floor
    is_door = eq(bay, floor(mul(fract(mul(hr, 5.3)), nb)))
    g_res = all_(front, ground, lt(gf, 0.5))
    door = all_(g_res, is_door, lt(au, 0.17), lt(fv, 0.66))
    gwin = all_(g_res, inv(is_door), lt(au, 0.12), between(fv, 0.42, 0.74))
    g_shop = all_(front, ground, between(gf, 0.5, 1.5))
    shop = all_(g_shop, lt(au, 0.37), lt(fv, 0.70))
    sign = all_(g_shop, lt(au, 0.39), between(fv, 0.73, 0.84))
    g_arc = all_(front, ground, gt(gf, 1.5))
    arch_top = add(0.50, mul(g.math("SQRT", mx(sub(0.1296, mul(au, au)), 0.0)), 0.75))
    arch = all_(g_arc, lt(au, 0.36), lt(fv, arch_top))

    # ---- the plaster: the house's colour, sun-bleached and rain-streaked, grimy at the foot, patched here and there
    base = L.ramp(g, hr, PLASTER)
    base = g.mix(1.0, base, grey(add(0.88, mul(r2, 0.22))), "MULTIPLY")
    det = g.tex("plastered_wall", "diff", g.scaled(pos, 3.0)) or (0.7, 0.7, 0.7)
    wall = g.mix(1.0, base, g.mix(0.55, (0.62, 0.62, 0.62), det), "MULTIPLY")
    wall = g.mix(1.0, wall, (1.25, 1.25, 1.25), "MULTIPLY")
    wall = g.mix(1.0, wall, grey(g.mixf(noise(0.22), 0.84, 1.10)), "MULTIPLY")
    streaks = g.smooth(0.50, 0.78, noise(1.0, 2.0, 0.5, (1.1, 1.1, 0.045)))
    wall = g.mix(mul(streaks, 0.16), wall, (0.20, 0.17, 0.14))
    patch = g.smooth(0.66, 0.72, noise(0.55, 2.0))
    wall = g.mix(mul(patch, 0.38), wall, (0.74, 0.70, 0.62))
    wall = g.mix(1.0, wall, grey(g.mixf(g.smooth(0.0, 1.1, v), 0.70, 1.0)), "MULTIPLY")
    frame_col = g.mix(framed, g.mix(0.35, wall, (0.9, 0.88, 0.82)), (0.86, 0.84, 0.78))
    stone = (0.46, 0.43, 0.39)
    col = wall
    # shops and arcades stand on a ground floor of dressed stone, half the time
    col = g.mix(all_(front, ground, gt(gf, 0.5), gt(r4, 0.5), 0.55), col, (0.70, 0.64, 0.55))
    col = g.mix(all_(front, ground, lt(fv, 0.15)), col, stone)
    col = g.mix(all_(front, upper, lt(fv, 0.035), lt(r3, 0.45)), col, frame_col)      # string courses
    col = g.mix(mul(gt(v, ns), 0.6), col, frame_col)                                    # the cornice under the eaves
    col = g.mix(sign, col, (0.16, 0.12, 0.09))
    col = g.mix(frame, col, frame_col)
    col = g.mix(sill, col, (0.62, 0.60, 0.56))
    shutter_col = L.ramp(g, r1, SHUTTERS)
    col = g.mix(shut, col, shutter_col)
    glass = g.mix(gt(e[1], 0.65), (0.012, 0.014, 0.018), (0.10, 0.095, 0.085))
    col = g.mix(opening, col, g.mix(closed, glass, g.mix(0.9, (0, 0, 0), shutter_col)))
    col = g.mix(door, col, g.mix(gt(r4, 0.5), (0.10, 0.06, 0.035), g.mix(0.6, (0, 0, 0), shutter_col)))
    col = g.mix(gwin, col, (0.014, 0.014, 0.016))
    col = g.mix(shop, col, (0.022, 0.019, 0.016))
    col = g.mix(arch, col, (0.012, 0.011, 0.010))
    is_glass = any_(mul(opening, inv(closed)), gwin, shop)
    b = g.node("ShaderNodeBsdfPrincipled")
    g.set(b.inputs["Base Color"], col)
    g.set(b.inputs["Roughness"], g.mixf(is_glass, 0.85, 0.08))
    # ---- at night: lit rooms behind open shutters, shops and arcades (groups 2 and 3)
    group = add(2.0, gt(d[1], 0.5))
    room = all_(opening, inv(closed), lt(d[0], 0.42))
    below = any_(mul(any_(shop, arch), lt(d[0], 0.75)), mul(gwin, lt(d[0], 0.3)))
    lit = mul(any_(room, below), L.lights_on(g, group))
    # each room its own lamp: most amber, a few under a whiter bulb, a very few lit by a television
    # (and none so bright that it burns out to white: the colour is what makes a town look warm from afar)
    warm = g.mix(fract(mul(d[0], 19.0)), (1.0, 0.47, 0.15), (1.0, 0.72, 0.40))
    tint = fract(mul(d[0], 71.0))
    warm = g.mix(gt(tint, 0.86), warm, (1.0, 0.86, 0.68))
    warm = g.mix(mul(gt(tint, 0.955), inv(below)), warm, (0.55, 0.72, 1.0))
    power = mul(lit, g.mixf(below, g.mixf(fract(mul(d[0], 37.0)), 0.40, 1.0), 1.3))
    rooms = g.mix(1.0, warm, grey(power), "MULTIPLY")
    # ---- and the street lamps' light on the walls (group 1): pools of warm light round where a lamp stands,
    # brightest from the pavement to the lamp's height and fading out by the seventh floor (the lanes are narrow, so
    # what the lamps light bounces from wall to wall; and from across the bay it is the upper floors that show).
    # It is painted on: hundreds of real lamps in lanes nobody sees into would only bring noise, and this glow on
    # the walls is what makes a town look warm at night, more than its windows do.
    near = g.node("ShaderNodeTexVoronoi", Scale=1 / 15.0)
    near.feature = "F1"
    g.set(near.inputs["Vector"], g.vmath("MULTIPLY", pos, (1.0, 1.0, 0.0)))
    pool = g.smooth(0.74, 0.25, near.outputs["Distance"])
    # (a gable's triangle has no storeys of its own: it is as high up as the wall under it)
    up = g.mixf(gt(kind, 1.5), v, add(ns, 0.5))
    rise = g.math("POWER", inv(g.smooth(1.0, 7.0, up)), 1.5)
    facing = g.mixf(front, 0.6, 1.0)          # the fronts stand on the street, the other walls on alleys
    # (fewer lamps up the hill, where the houses stand in their gardens)
    town = g.mixf(g.smooth(100.0, 150.0, g.sep(pos)[2]), 1.0, 0.45)
    wash = all_(pool, rise, facing, town, L.lights_on(g, 1.0), LAMP_WASH)
    lamp = g.mix(1.0, g.mix(1.0, col, (1.0, 0.58, 0.26), "MULTIPLY"), grey(wash), "MULTIPLY")
    g.set(b.inputs["Emission Color"], g.mix(1.0, rooms, lamp, "ADD"))
    g.set(b.inputs["Emission Strength"], 1.0)
    g.out(L.haze(g, b.outputs[0]))
    return m


def roof_mat():
    """Clay tiles, each roof its own shade, blotched by weather and lichen, streaked down the slope (the faces'
    UVs are in metres: u along the eaves, v up the slope)"""
    m, g = L.new_mat("瓦屋顶")
    pos = g.node("ShaderNodeTexCoord").outputs["Object"]
    uv = g.sep(g.node("ShaderNodeUVMap").outputs["UV"])
    hr = g.attr("hr")[2]
    grey = lambda s: g.xyz(s, s, s)
    tile = g.tex("clay_roof_tiles_02", "diff", g.scaled(pos, 2.2)) or (0.45, 0.2, 0.12)
    tint = L.ramp(g, g.math("FRACT", g.math("MULTIPLY", hr, 3.17)), ROOFS)
    col = g.mix(0.65, tile, tint)
    col = g.mix(1.0, col, grey(g.mixf(g.math("FRACT", g.math("MULTIPLY", hr, 17.9)), 0.52, 0.98)), "MULTIPLY")
    n = g.node("ShaderNodeTexNoise", Scale=0.35, Detail=4.0, Roughness=0.6)
    g.set(n.inputs["Vector"], pos)
    col = g.mix(1.0, col, grey(g.mixf(n.outputs["Fac"], 0.66, 1.16)), "MULTIPLY")
    st = g.node("ShaderNodeTexNoise", Scale=1.0, Detail=2.0)
    g.set(st.inputs["Vector"], g.xyz(g.math("MULTIPLY", uv[0], 2.6), g.math("MULTIPLY", uv[1], 0.16), g.math("MULTIPLY", hr, 31.0)))
    col = g.mix(g.math("MULTIPLY", g.smooth(0.52, 0.72, st.outputs["Fac"]), 0.34), col, (0.10, 0.075, 0.06))
    n2 = g.node("ShaderNodeTexNoise", Scale=1.7, Detail=2.0)
    g.set(n2.inputs["Vector"], pos)
    col = g.mix(g.math("MULTIPLY", g.smooth(0.62, 0.74, n2.outputs["Fac"]), 0.3), col, (0.36, 0.34, 0.24))
    b = g.node("ShaderNodeBsdfPrincipled", Roughness=0.85)
    g.set(b.inputs["Base Color"], col)
    g.out(L.haze(g, b.outputs[0]))
    return m


def rail_mat():
    """Iron balcony railings: too fine to see the bars from across the bay, so half see-through"""
    m, g = L.new_mat("栏杆")
    b = g.node("ShaderNodeBsdfPrincipled", Roughness=0.5)
    g.set(b.inputs["Base Color"], (0.025, 0.025, 0.028))
    tr = g.node("ShaderNodeBsdfTransparent")
    mix = g.node("ShaderNodeMixShader")
    mix.inputs["Fac"].default_value = 0.55
    g.set(mix.inputs[1], tr.outputs[0])
    g.set(mix.inputs[2], b.outputs[0])
    g.out(L.haze(g, mix.outputs[0]))
    return m


def awning_mat():
    """Canvas awnings and café umbrellas, striped (u runs across the stripes), a little sun-faded"""
    m, g = L.new_mat("遮阳篷")
    uv = g.sep(g.node("ShaderNodeUVMap").outputs["UV"])
    hr = g.attr("hr")[2]
    colour = L.ramp(g, hr, AWNINGS)
    stripe = g.math("LESS_THAN", g.math("FRACT", g.math("MULTIPLY", uv[0], 5.0)), 0.5)
    plain = g.math("GREATER_THAN", g.math("FRACT", g.math("MULTIPLY", hr, 11.3)), 0.6)
    col = g.mix(g.math("MAXIMUM", stripe, plain), (0.82, 0.80, 0.74), colour)
    b = g.node("ShaderNodeBsdfPrincipled", Roughness=0.8)
    g.set(b.inputs["Base Color"], g.mix(0.15, col, (0.75, 0.72, 0.66)))
    g.out(L.haze(g, b.outputs[0]))
    return m


def materials():
    return [facade_mat(), roof_mat(),
            L.plain_mat("平屋顶", "white_stucco", 3.0, (0.66, 0.62, 0.56), amount=0.5),
            L.plain_mat("石边", None, 1, (0.66, 0.63, 0.58), rough=0.8),
            rail_mat(), awning_mat(),
            L.plain_mat("檐板", None, 1, (0.10, 0.07, 0.05), rough=0.7)]


# ---------------------------------------------------------------- one house
def house(M, rng, cx, cy, yaw, w, d, z0, storeys, sh, hr, roof="gable", gf=0, bal=0, bay=2.7, chimneys=True, awnings=False):
    """A plastered house. Its front (w wide) faces local +x, the sea; d is its depth; `storeys` storeys of `sh`
    metres from z0. roof: "gable" (ridge along the street), "front" (a gable to the street), "hip" or "flat" (a
    terrace behind a parapet). Returns the height of its eaves."""
    c, s = math.cos(yaw), math.sin(yaw)

    def P(x, y, z):
        return (cx + c * x - s * y, cy + s * x + c * y, z)

    hx, hy = d / 2, w / 2
    H = storeys * sh
    band = 0.95 if roof == "flat" else 0.32          # the wall above the last ceiling: a parapet, or the eaves' cornice
    top = z0 + H + band
    vt = storeys + band / sh
    nb = max(1, round(w / bay))
    nd = max(1, round(d / 3.3))
    A = dict(hr=hr, ns=storeys)
    M.face([P(hx, -hy, z0), P(hx, hy, z0), P(hx, hy, top), P(hx, -hy, top)], [(0, 0), (nb, 0), (nb, vt), (0, vt)], mat=FACADE, kind=0, bal=bal, nb=nb, gf=gf, **A)
    M.face([P(-hx, hy, z0), P(-hx, -hy, z0), P(-hx, -hy, top), P(-hx, hy, top)], [(0, 0), (nb, 0), (nb, vt), (0, vt)], mat=FACADE, kind=1, nb=nb, **A)
    M.face([P(-hx, -hy, z0), P(hx, -hy, z0), P(hx, -hy, top), P(-hx, -hy, top)], [(0, 0), (nd, 0), (nd, vt), (0, vt)], mat=FACADE, kind=1, nb=nd, **A)
    M.face([P(hx, hy, z0), P(-hx, hy, z0), P(-hx, hy, top), P(hx, hy, top)], [(0, 0), (nd, 0), (nd, vt), (0, vt)], mat=FACADE, kind=1, nb=nd, **A)

    pitch = math.radians(rng.uniform(21, 28))
    tp = math.tan(pitch)
    ov, og = 0.42, 0.18
    R = dict(hr=hr, mat=ROOF)

    def slope(pts):
        """A roof face: its first two points are its eaves; UVs in metres (u along the eaves, v up the slope)"""
        (ax, ay, az), (bx, by, bz) = pts[0], pts[1]
        e = (bx - ax, by - ay, bz - az)
        el = math.sqrt(e[0] ** 2 + e[1] ** 2 + e[2] ** 2) or 1.0
        uvs = []
        for (px, py, pz) in pts:
            q = (px - ax, py - ay, pz - az)
            u = (q[0] * e[0] + q[1] * e[1] + q[2] * e[2]) / el
            v = math.sqrt(max(0.0, q[0] ** 2 + q[1] ** 2 + q[2] ** 2 - u * u))
            uvs.append((u, v))
        M.face(pts, uvs, **R)

    def roof_z(x, y):
        """How high the roof is over a point of the plan (for chimneys)"""
        if roof == "flat":
            return z0 + H + 0.12
        if roof == "gable":
            return top + (hx - abs(x)) * tp
        if roof == "front":
            return top + (hy - abs(y)) * tp
        return top + min(hx - abs(x), hy - abs(y)) * tp

    if roof == "flat":
        zf = z0 + H + 0.12
        M.face([P(-hx, -hy, zf), P(hx, -hy, zf), P(hx, hy, zf), P(-hx, hy, zf)], hr=hr, mat=FLAT)
        M.face([P(-hx, -hy, top), P(hx, -hy, top), P(hx, hy, top), P(-hx, hy, top)][::-1], hr=hr, mat=TRIM)      # (the parapet's coping, seen from below)
        if rng.random() < 0.4 and w > 5 and d > 7:
            # a room on the roof, set back from the street, under a little roof of its own
            rw, rd = min(w - 1.2, rng.uniform(2.8, 3.8)), rng.uniform(3.0, 4.0)
            ry = rng.uniform(-(hy - rw / 2 - 0.4), hy - rw / 2 - 0.4)
            c2x, c2y, _ = P(-hx + rd / 2 + 0.3, ry, 0)
            house(M, rng, c2x, c2y, yaw, rw, rd, zf - 0.1, 1, 2.5, hr, roof="hip", chimneys=False)
    elif roof == "gable":
        ze, zr = top - ov * tp, top + hx * tp
        slope([P(hx + ov, -hy - og, ze), P(hx + ov, hy + og, ze), P(0, hy + og, zr), P(0, -hy - og, zr)])
        slope([P(-hx - ov, hy + og, ze), P(-hx - ov, -hy - og, ze), P(0, -hy - og, zr), P(0, hy + og, zr)])
        M.face([P(-hx, -hy, top), P(hx, -hy, top), P(0, -hy, zr)], mat=FACADE, kind=2, **A)
        M.face([P(hx, hy, top), P(-hx, hy, top), P(0, hy, zr)], mat=FACADE, kind=2, **A)
        M.face([P(hx + ov, -hy - og, ze - 0.16), P(hx + ov, hy + og, ze - 0.16), P(hx + ov, hy + og, ze), P(hx + ov, -hy - og, ze)], hr=hr, mat=DARK)
    elif roof == "front":
        ze, zr = top - ov * tp, top + hy * tp
        slope([P(-hx - og, -hy - ov, ze), P(hx + og, -hy - ov, ze), P(hx + og, 0, zr), P(-hx - og, 0, zr)])
        slope([P(hx + og, hy + ov, ze), P(-hx - og, hy + ov, ze), P(-hx - og, 0, zr), P(hx + og, 0, zr)])
        M.face([P(hx, -hy, top), P(hx, hy, top), P(hx, 0, zr)], mat=FACADE, kind=2, **A)
        M.face([P(-hx, hy, top), P(-hx, -hy, top), P(-hx, 0, zr)], mat=FACADE, kind=2, **A)
        # the eaves' boards up the gable, as two dark strips
        for sgn in (-1, 1):
            M.face([P(hx + og, sgn * (hy + ov), ze - 0.16), P(hx + og, 0, zr - 0.16), P(hx + og, 0, zr), P(hx + og, sgn * (hy + ov), ze)][::sgn], hr=hr, mat=DARK)
    else:
        ax, ay = hx + ov, hy + ov
        ze = top - ov * tp
        rise = min(ax, ay) * tp
        q = [P(-ax, -ay, ze), P(ax, -ay, ze), P(ax, ay, ze), P(-ax, ay, ze)]
        if ax >= ay:
            r1, r2 = P(-(ax - ay), 0, ze + rise), P(ax - ay, 0, ze + rise)
            slope([q[0], q[1], r2, r1])
            slope([q[2], q[3], r1, r2])
            slope([q[1], q[2], r2])
            slope([q[3], q[0], r1])
        else:
            r1, r2 = P(0, -(ay - ax), ze + rise), P(0, ay - ax, ze + rise)
            slope([q[0], q[1], r1])
            slope([q[1], q[2], r2, r1])
            slope([q[2], q[3], r2])
            slope([q[3], q[0], r1, r2])
        M.face([q[3], q[2], q[1], q[0]], hr=hr, mat=DARK)       # the eaves from below

    if chimneys and roof != "flat":
        for _ in range(rng.choice((0, 1, 1, 2))):
            x, y = rng.uniform(-hx * 0.6, hx * 0.6), rng.uniform(-hy * 0.75, hy * 0.75)
            zb = roof_z(x, y) - 0.4
            zc = max(roof_z(x, y), roof_z(0, 0) - 0.2) + rng.uniform(0.5, 1.0)
            a = rng.uniform(0.25, 0.36)
            sq = [(x - a, y - a), (x + a, y - a), (x + a, y + a), (x - a, y + a)]
            for i in range(4):
                (x1, y1), (x2, y2) = sq[i], sq[(i + 1) % 4]
                M.face([P(x1, y1, zb), P(x2, y2, zb), P(x2, y2, zc), P(x1, y1, zc)], mat=FACADE, kind=2, **A)
            k = a + 0.1
            cap = [P(x - k, y - k, zc), P(x + k, y - k, zc), P(x + k, y + k, zc), P(x - k, y + k, zc)]
            apex = P(x, y, zc + 0.28)
            for i in range(4):
                M.face([cap[i], cap[(i + 1) % 4], apex], **R)

    bw = w / nb
    for b, st in balcony_cells(bal, nb, storeys):
        yc = -hy + (b + 0.5) * bw
        half = bw * 0.36
        zb = z0 + st * sh + 0.02
        x0, x1 = hx, hx + 0.72
        y0, y1 = yc - half, yc + half
        M.face([P(x0, y0, zb), P(x1, y0, zb), P(x1, y1, zb), P(x0, y1, zb)], hr=hr, mat=TRIM)
        M.face([P(x0, y1, zb - 0.12), P(x1, y1, zb - 0.12), P(x1, y0, zb - 0.12), P(x0, y0, zb - 0.12)], hr=hr, mat=TRIM)
        M.face([P(x1, y0, zb - 0.12), P(x1, y1, zb - 0.12), P(x1, y1, zb), P(x1, y0, zb)], hr=hr, mat=TRIM)
        zr2 = zb + 0.98
        M.face([P(x1, y0, zb), P(x1, y1, zb), P(x1, y1, zr2), P(x1, y0, zr2)], hr=hr, mat=RAIL)
        M.face([P(x0, y0, zb), P(x1, y0, zb), P(x1, y0, zr2), P(x0, y0, zr2)], hr=hr, mat=RAIL)
        M.face([P(x1, y1, zb), P(x0, y1, zb), P(x0, y1, zr2), P(x1, y1, zr2)], hr=hr, mat=RAIL)

    if awnings and gf == 1:
        for b in range(nb):
            if rng.random() < 0.6:
                yc = -hy + (b + 0.5) * bw
                half = bw * 0.40
                za, zb = z0 + 0.80 * sh, z0 + 0.60 * sh
                ar = rng.random()
                M.face([P(hx + 1.3, yc - half, zb), P(hx + 1.3, yc + half, zb), P(hx + 0.02, yc + half, za), P(hx + 0.02, yc - half, za)],
                       [(0, 0), (1, 0), (1, 1), (0, 1)], hr=ar, mat=AWNING)
    return top


def umbrella(M, rng, x, y, z, r=1.5):
    """A café umbrella: an eight-sided canvas cone, its wedges striped"""
    ar = rng.random()
    apex = (x, y, z + 2.65)
    rim = [(x + r * math.cos(i * math.pi / 4), y + r * math.sin(i * math.pi / 4), z + 2.2) for i in range(8)]
    for i in range(8):
        uu = (i + 0.25) / 10
        M.face([rim[i], rim[(i + 1) % 8], apex], [(uu, 0), (uu, 0), (uu, 1)], hr=ar, mat=AWNING)


def chapel(M, x, y, z0, hr):
    """A small sanctuary at the top of the cypress path: a plain gabled front to the sea with a door and a
    window, a bell-cote on its ridge, a paved terrace before it"""
    A = dict(hr=hr, kind=2, ns=1, mat=FACADE)
    M.box((x - 7, y, z0 + 3.5), (14, 8, 7), **A)
    M.prism([(y - 4.0, z0 + 7.0), (y + 4.0, z0 + 7.0), (y, z0 + 9.4)], x - 0.3, x + 0.02, **A)
    M.prism([(y - 4.5, z0 + 6.85), (y + 4.5, z0 + 6.85), (y, z0 + 9.6)], x - 14.4, x - 0.1, hr=hr, mat=ROOF)
    M.box((x + 0.05, y, z0 + 1.6), (0.12, 1.8, 3.2), hr=hr, mat=DARK)
    M.box((x + 0.05, y, z0 + 5.7), (0.12, 1.3, 1.3), hr=hr, mat=DARK)
    M.box((x - 1.0, y, z0 + 10.5), (0.8, 2.6, 2.6), hr=hr, mat=TRIM)
    M.box((x - 1.0, y, z0 + 10.6), (0.84, 1.1, 1.3), hr=hr, mat=DARK)
    M.prism([(y - 1.7, z0 + 11.8), (y + 1.7, z0 + 11.8), (y, z0 + 12.7)], x - 1.6, x - 0.4, hr=hr, mat=ROOF)
    M.box((x + 4.0, y, z0 - 0.75), (8.0, 15.0, 1.5), hr=hr, mat=TRIM)


# ---------------------------------------------------------------- the town's plan
def shore_frame(y):
    """The waterfront at y: its x, and the yaw of a house facing the sea there"""
    return L.shore_x(y), -math.atan((L.shore_x(y + 6) - L.shore_x(y - 6)) / 12.0)


def split(rng, a, b, wmin, wmax):
    """Lots along a stretch of street from a to b: (start, width)…, none narrower than wmin"""
    out = []
    y = a
    while b - y >= wmin:
        w = rng.uniform(wmin, wmax)
        if b - (y + w) < wmin:
            w = b - y
            if w > wmax * 1.2:
                w /= 2
        out.append((y, w))
        y += w
    return out


def facing(x, y):
    """The yaw of a house at (x, y) that looks down its hill"""
    e = 6.0
    gx = L.height_at(x + e, y)[0] - L.height_at(x - e, y)[0]
    gy = L.height_at(x, y + e)[0] - L.height_at(x, y - e)[0]
    return math.atan2(-gy, -gx)


def build_town(coll_, rng, occ):
    """Builds the town into one mesh (小城) and marks in `occ` what it takes up. Returns where things are, for
    the street lamps and the planting: placed (houses' centres), lamps, gaps (gardens: x, y, w, d), palms (along
    the promenade), villas (x, y, yaw, w, d), avenue (cypresses up the path behind the church), square (y, half
    its width), shore_frame"""
    M = L.Mesh(FACE_ATTRS)
    placed, lamps, gaps, palms, villas, avenue = [], [], [], [], [], []
    Y0, Y1 = L.TOWN_Y
    cx_, cy_ = L.CHURCH
    church_d = L.shore_x(cy_) - (cx_ + 14)             # how far inland the church's front is
    church_back = L.shore_x(cy_) - (cx_ - 30)          # … and its apse

    def clear(x, y, r):
        """Not on the bell tower, the church or its square"""
        return (x - L.CAMPANILE[0]) ** 2 + (y - L.CAMPANILE[1]) ** 2 > (r + 9) ** 2 and \
            not (cx_ - 30 - r < x < cx_ + 34 + r and cy_ - 20 - r < y < cy_ + 20 + r)

    def spot(y, D, side=0.0):
        """The point D metres inland of the waterfront at y (and `side` metres along it), and the yaw facing the sea"""
        sx, yaw = shore_frame(y)
        return sx - D * math.cos(yaw) - side * math.sin(yaw), y - D * math.sin(yaw) + side * math.cos(yaw), yaw

    # lanes of steps climbing the hill: (where each meets the waterfront, half its width, how it slants)
    lanes = []
    y = Y0 + rng.uniform(26, 40)
    while y < Y1 - 22:
        if abs(y - cy_) > 16:
            lanes.append((y, rng.uniform(1.2, 1.9), rng.uniform(-0.10, 0.10)))
        y += rng.uniform(36, 62)
    # the square on the waterfront; the broad steps from the sea up to the church door; the path that goes on
    # behind the church to the top of the hill, between two rows of cypresses
    square = (-66.0, 11.0)
    steps = (cy_, 7.0)
    path = (cy_, 5.0)
    PATH_TOP = 446.0
    x, yy, yaw = spot(cy_, church_d / 2)
    occ.rect(x, yy, yaw, 2 * steps[1], church_d)
    x, yy, yaw = spot(square[0], 29.0)
    occ.rect(x, yy, yaw, 2 * square[1], 32.0)
    x, yy, yaw = spot(cy_, (church_back + PATH_TOP) / 2)
    occ.rect(x, yy, yaw, 3.0, PATH_TOP - church_back)
    occ.rect(cx_ - 8, cy_, 0.0, 36.0, 46.0)
    occ.disc(L.CAMPANILE[0], L.CAMPANILE[1], 7.0)
    for D in np.arange(church_back + 9, PATH_TOP, 7.0):
        for k in (-1, 1):
            if rng.random() < 0.88:
                x, yy, _ = spot(cy_, D + rng.uniform(-1.0, 1.0), k * (3.6 + rng.uniform(-0.3, 0.5)))
                avenue.append((x, yy))
    x, yy, _ = spot(cy_, PATH_TOP + 12.0)
    chapel(M, x, yy, L.SEA_Z + L.height_at(x, yy)[0] - 0.3, 0.63)
    occ.rect(x - 3, yy, 0.0, 16.0, 24.0, pad=2.0)
    for k in (-1, 1):
        avenue.append((x + 3.0, yy + k * 9.5))
        avenue.append((x - 9.0, yy + k * 7.0))
    lamps.append((x + 6.0, yy + 5.0, L.SEA_Z + L.height_at(x + 6.0, yy + 5.0)[0]))

    # streets along the hill, in pairs of rows back to back
    rows = []
    D, k = 13.5, 0
    while D < 335:
        depth = rng.uniform(9.5, 12.5) if D < 110 else rng.uniform(8.5, 11.0)
        rows.append((D, depth, k))
        D += depth + (rng.uniform(4.2, 6.0) if k % 2 == 0 else rng.uniform(0.8, 2.4)) + 0.022 * D
        k += 1

    def density(D, y):
        """How built-up the hill is there: solid by the sea, breaking up into gardens higher and to the sides"""
        n = float(L.fbm(np.array([y / 80.0 + 3.3]), np.array([D / 80.0 + 1.7]), 3, 57)[0])
        edge = min(y - Y0, Y1 - y)
        return 1.08 - 0.95 * float(L.smooth(70, 300, D)) + 0.42 * n - 0.5 * float(L.smooth(60, 0, edge))

    last = -1
    for D, depth, k in rows:
        row0 = k == 0
        wob = (lambda yy: 0.0) if row0 else (lambda yy, k=k: 3.0 * float(L.fbm(np.array([yy / 55.0 + k * 3.1]), np.array([k * 1.7]), 2, 91)[0]))
        ya = Y0 + 0.20 * max(0.0, D - 40) + (0 if row0 else rng.uniform(-8, 8))
        yb = Y1 - 0.30 * max(0.0, D - 40) + (0 if row0 else rng.uniform(-8, 8))
        cuts = [(yc + sl * D, hw) for yc, hw, sl in lanes]
        if D < church_d:
            cuts.append(steps)
        if D + depth > church_back:
            cuts.append(path)
        if D < 45:
            cuts.append(square)
        segs, a = [], ya
        for c, hw in sorted(cuts):
            if c - hw > a + 4.5:
                segs.append((a, c - hw))
            a = max(a, c + hw)
        if yb > a + 4.5:
            segs.append((a, yb))
        wmin, wmax = (4.6, 8.6) if row0 else (5.0, 9.5) if D < 110 else (6.0, 11.0)
        for sa, sb in segs:
            for y, w in split(rng, sa, sb, wmin, wmax):
                yc = y + w / 2
                sx, yaw = shore_frame(yc)
                front = D + wob(yc) + rng.uniform(-0.25, 0.25) * (1 if row0 else 2.4)
                d = depth + rng.uniform(-0.6, 0.6) * (1 if row0 else 1.8)
                nx, ny = math.cos(yaw), math.sin(yaw)
                x = sx - (front + d / 2) * nx
                yw = yc - (front + d / 2) * ny
                p = min(0.93, density(front, yc))
                if not row0 and rng.random() > p:
                    gaps.append((x, yw, w, d))
                    continue
                if not clear(x, yw, max(w, d) / 2):
                    continue
                hf, df = L.height_at(x + d / 2 * nx, yw + d / 2 * ny)
                hb, _ = L.height_at(x - d / 2 * nx, yw - d / 2 * ny)
                if df < 6:
                    continue
                edge = min(yc - Y0, Y1 - yc)
                if row0:
                    storeys = rng.choice((4, 5, 5, 5, 6, 6, 7))
                    gf = rng.choice((2, 2, 1, 1, 1, 0))
                    bal = rng.choice((0, 1, 2, 2, 3, 3, 4))
                    roof = rng.choice(("gable",) * 7 + ("flat", "flat", "front"))
                elif D < 110:
                    storeys = rng.choice((3, 4, 4, 5, 5))
                    gf = rng.choice((1, 0, 0, 0))
                    bal = rng.choice((0, 0, 0, 1, 1, 2, 4))
                    roof = rng.choice(("gable",) * 7 + ("flat", "hip", "front"))
                else:
                    storeys = rng.choice((2, 3, 3, 4))
                    gf = 0
                    bal = rng.choice((0, 0, 0, 0, 1, 2))
                    roof = rng.choice(("gable",) * 6 + ("flat", "hip", "hip", "front"))
                if edge < 45:
                    storeys = max(2, storeys - rng.choice((1, 1, 2)))
                # a colour unlike the neighbour's
                hr = rng.random()
                while int(hr * len(PLASTER)) == last:
                    hr = rng.random()
                last = int(hr * len(PLASTER))
                z0 = L.SEA_Z + min(hf, hb) - 0.4
                storeys += int(max(0.0, hb - hf) / 3.1 + 0.5) if not row0 else 0
                yaw_h = yaw + math.radians(rng.uniform(-1.5, 1.5) * (1 if row0 else 3))
                house(M, rng, x, yw, yaw_h, w, d, z0, storeys, rng.uniform(2.95, 3.35), hr, roof=roof, gf=gf, bal=bal,
                      bay=rng.uniform(2.3, 3.0), awnings=D < 60)
                occ.rect(x, yw, yaw_h, w, d, pad=0.8)
                placed.append((x, yw))
        # lamps along the street in front of every second row
        if k % 2 == 0 and k > 0:
            for yl in np.arange(ya + 8, yb, 27 + 0.05 * D):
                xl, yy, _ = spot(yl, D + wob(yl) - 1.6)
                hl, dl = L.height_at(xl, yy)
                if dl > 3 and clear(xl, yy, 1) and density(D, yl) > 0.25:
                    lamps.append((xl, yy, L.SEA_Z + hl))

    # villas and farmhouses standing apart in their gardens: up the slopes above the town, along the coast east
    # of it, over the harbour to the west
    tries = 0
    while len(villas) < 64 and tries < 700:
        tries += 1
        k = rng.random()
        if k < 0.45:
            y, D = rng.uniform(Y0 + 10, Y1 - 10), rng.uniform(175, 430)
        elif k < 0.85:
            y, D = rng.uniform(Y1 + 15, Y1 + 560), rng.uniform(28, 340)
        else:
            y, D = rng.uniform(Y0 - 105, Y0 - 5), rng.uniform(70, 300)
        x, yw, _ = spot(y, D)
        farm = rng.random() < 0.3
        w, d = (rng.uniform(7, 9.5), rng.uniform(6, 7.5)) if farm else (rng.uniform(9, 14), rng.uniform(8, 10.5))
        if not occ.free(x, yw, max(w, d) / 2 + 5) or not clear(x, yw, max(w, d)):
            continue
        yaw = facing(x, yw) + math.radians(rng.uniform(-12, 12))
        nx, ny = math.cos(yaw), math.sin(yaw)
        hf, df = L.height_at(x + d / 2 * nx, yw + d / 2 * ny)
        hb, _ = L.height_at(x - d / 2 * nx, yw - d / 2 * ny)
        if df < 18 or abs(hb - hf) > 4.5:
            continue
        hr = rng.random()
        house(M, rng, x, yw, yaw, w, d, L.SEA_Z + min(hf, hb) - 0.4, 2 if farm else rng.choice((2, 2, 3)), rng.uniform(3.0, 3.5), hr,
              roof="gable" if farm else rng.choice(("hip",) * 6 + ("gable", "gable", "flat")), gf=0,
              bal=0 if farm else rng.choice((0, 0, 1, 2)), bay=rng.uniform(2.6, 3.2))
        occ.rect(x, yw, yaw, w, d, pad=1.0)
        villas.append((x, yw, yaw, w, d))
        placed.append((x, yw))

    # the promenade: lamps along the water, palms behind them, café umbrellas on the square and before the arcades
    for yl in np.arange(Y0 + 6, Y1 - 6, 22.0):
        x, yy, _ = spot(yl, 3.0)
        lamps.append((x, yy, L.SEA_Z + 2.0))
    for yl in np.arange(Y0 + 14, Y1 - 10, 14.0):
        if abs(yl - steps[0]) < steps[1] + 1:
            continue
        x, yy, _ = spot(yl + rng.uniform(-1.5, 1.5), 6.6 + rng.uniform(-0.4, 0.4))
        palms.append((x, yy))
    spots = [(square[0] + rng.uniform(-8, 8), rng.uniform(13, 30)) for _ in range(9)]
    spots += [(rng.uniform(Y0 + 15, Y1 - 15), rng.uniform(10.2, 11.6)) for _ in range(46)]
    for yl, dd in spots:
        if abs(yl - steps[0]) < steps[1]:
            continue
        x, yy, _ = spot(yl, dd)
        umbrella(M, rng, x, yy, L.SEA_Z + 2.0, rng.uniform(1.2, 1.6))

    ob = M.make("小城", materials(), coll_)
    ob["far"] = 1
    print(f"[观景台] 小城 {len(placed)} 栋房子（其中 {len(villas)} 栋别墅/农舍），{len(M.faces)} 面，{len(lamps)} 盏街灯")
    return SimpleNamespace(placed=placed, lamps=lamps, gaps=gaps, palms=palms, villas=villas, avenue=avenue, square=square,
                           shore_frame=shore_frame)
