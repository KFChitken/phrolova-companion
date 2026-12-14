# Renders a Blender room for her study (书房) and writes what the app needs next to the pictures:
#   <out>/<name>.study.json   cameras, lights, her spots, which picture is which
#   <out>/plates/<camera>-<lighting>.png (or .mp4 for a moving loop)
#   <out>/proxies.glb         simple stand-ins for the furniture (hide her legs behind the desk, catch her shadow)
#   <out>/props.glb           things she picks up or touches, drawn live (pen, book, cup …)
#
# Run it with the room open in Blender, from a terminal (it can take a night for many pictures):
#   blender -b 书房.blend -P tools/blender/study_export.py -- [options]
# Options:
#   --out DIR         where to write (default: a folder "<blend name>-书房" next to the .blend)
#   --only json       write the .study.json and the .glb files, render nothing (quick, to try a layout)
#   --only skies      render only the skies all round (below; quick), then write the files
#   --samples N       Cycles samples per picture (default: what the .blend says)
#   --percent N       render at N % of the size the .blend says (a quick test at 50)
#   --views a,b       only these cameras;  --lightings x,y  only these lightings
#   --loops           render the frame range as a looping video (rain on the window …); default: one still each
#   --force           render pictures again that are already there (default: skip them, so a night can resume)
#   --gpu             render on the graphics card (Metal on a Mac, else OptiX / CUDA / HIP / oneAPI, whichever
#                     Blender finds); the CPU if there is none
#
# How the .blend tells it what is what (names can be Chinese or English):
#   Cameras        every camera is a view (机位); the scene's active camera comes first. A camera with depth of
#                  field writes how far it is focused and its f-stop: the app does not draw her things lying sharp
#                  where the picture is out of focus.
#   Lightings      collections named "灯光_<名字>" (e.g. 灯光_夜里, 灯光_白天): one picture per camera for each,
#                  with only that collection's lights on. Custom properties on the collection:
#                  hours = "19-7" (when it shows, by the clock), world = name of a World to use for it,
#                  exposure = the picture's exposure for it, ambient = [r, g, b] the light round her (linear; the
#                  app's guess from the World otherwise). After each lighting's picture from the first camera, a
#                  grey ball where her chest will be is rendered in a small crop: how bright it looks ("grey" in
#                  the file) sets how strongly the app lights her in that lighting.
#                  Each picture also gets a small "share map" (<camera>-<lighting>-share.png): how much of the light
#                  at each spot comes straight from the light that lights her most, so her shadow on the stand-ins
#                  takes away just that.
#                  Lights outside these collections are on in every lighting. No such collection = one lighting.
#   Stand-ins      collection "替身" (or "proxy"): low-poly boxes where the desk, chair, floor … are. They are
#                  hidden in the pictures. An object with the custom property 替身 = 1 is exported as one as well
#                  (and stays visible in the pictures).
#                  A room with stand-ins that are more than plain boxes side by side (a copy of a teapot that stands
#                  in the pictures, a table top on its frame) sets the scene custom property proxy_shadow =
#                  "nearest": her shadow then darkens only the stand-in face the camera sees. Without it every
#                  face it falls on darkens the picture, hidden ones too (such stand-ins go black).
#   Her things     collection "道具" (or "props"): hidden in the pictures, drawn live by the app. Names the app
#                  knows: 笔 (pen), 书 (book), 杯子 (cup).
#                  With the scene custom property prop_light = 1 the light where each of them rests is measured in
#                  every lighting ("propLight" in the file): a small matt white cube there, each of its six sides
#                  rendered in a few pixels, with all the light and without the lamp that lights that spot most. The
#                  app lights the thing by it while it lies there, so it sits in the picture like what was rendered
#                  beside it (her own light is far brighter than a room at night: that is for her and what she holds).
#   Her spots      empties named 座位 (where her hips sit, on the seat, facing the empty's -Y: required),
#                  书桌 (the middle of where she writes, on the desk top), 窗 (what she looks at by the window),
#                  你 (where she looks when she looks at you; default: the camera). Any empty in a collection
#                  "标记" is exported too.
#                  A bedroom also has 床 (where her hips lie on the bed, on the bedding, the empty's -Y toward her
#                  feet), 枕头 (the pillow's top, under her head) and 床边 (sitting on the bed's edge).
#                  A washroom has 洗手台 (where she stands at the basin, on the floor, facing the empty's -Y: needed
#                  instead of 座位), 水池 (the basin's middle, at its rim), 淋浴 (where she stands in the shower, on
#                  the tray) and 花洒 (the shower head).
#   Skies          a lighting whose World is a picture of a sky (an Environment Texture) and that has a phase (out of
#                  doors: a roof terrace) also gets its sky alone, all round: plates/sky-<lighting>.jpg, a band from
#                  5° under the horizon up to the zenith, tone-mapped as its pictures are. The app turns it slowly
#                  so that the clouds drift past (where the picture of what is where is green), and keeps the sun
#                  where it was rendered.
#   Kind           scene custom property kind = "bedroom" for a bedroom (else one with a 床 is one too), "washroom"
#                  for a washroom (else one with a 洗手台 is one too).
#   A lighting for a moment, not an hour: the collection's custom property when = "asleep" (the lamps out while
#                  she sleeps at night); it has no hours.
#   Steam          a lighting with the custom property steam = 1 is the same hours with the room steamed up (the
#                  shower running a while: fogged glass and mirror, haze); the app fades to it and back.
#   Floor height   scene custom property floor (metres; default 0).
#   What is in it  every object's name (without .001; not cameras, lights or stand-ins) goes into the .study.json as
#                  "things": she is told only of what is really in the room (src/shared/roomAbout.ts). Re-export an
#                  older room with --only json to add it (nothing is rendered again).
#   Light of day   a lighting's custom properties phase = "dawn" / "day" / "golden" / "blue" / "night" (the app picks
#                  it by where the sun really is, not by the clock) and weather = "rain" (picked when it rains there).
#   Grey ball      by default where her chest is on the 座位; scene custom properties probe = the name of another of
#                  her spots and probe_up = how far above it (metres) put it elsewhere (at a balustrade she stands at).
#   Masks          a room with things far away (objects with the custom property far = 1, the sea with sea = 1, or
#                  scene custom property masks = 1) gets one more small picture per camera, <camera>-mask.png:
#                  red = the sea, green = the sky, blue = anything farther than 40 m. The app puts its live sea
#                  glints, gulls and lighthouse beam only there.
#   Night lights   scene custom property light_groups = N, and a lighting with the custom property lights = 1: for
#                  each camera in that lighting, N more pictures <camera>-<lighting>-lights<k>.png with only group k
#                  of the night lights on, on black (the scene custom property "lights" is set to k while it renders:
#                  emissive materials read it with an Attribute node; lamps with the custom property lights_group = k
#                  are on, every other lamp, the sky and the lightings' own lights are off). The plates themselves
#                  are rendered with lights = 0 and those lamps off. The app adds the layers over the plate, one group
#                  after another, as the evening goes on.
#   Sounds         the room's "sounds" (and each lighting's) are written into the .study.json by hand; a new
#                  export keeps them.
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile

import bpy

VERSION = 1
ANCHOR_NAMES = {"座位", "seat", "书桌", "桌面", "desk", "窗", "窗边", "window", "你", "you", "床", "bed", "枕头", "pillow", "床边", "bedside",
                "洗手台", "sink", "水池", "basin", "淋浴", "shower", "花洒", "showerhead", "栏杆", "rail", "扶手", "railing"}


def args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out = {"out": None, "only": None, "samples": None, "percent": None, "views": None, "lightings": None, "loops": False, "force": False, "gpu": False}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a in ("--loops", "--force", "--gpu"):
            out[a[2:]] = True
        elif a in ("--out", "--only", "--samples", "--percent", "--views", "--lightings") and i + 1 < len(argv):
            out[a[2:]] = argv[i + 1]
            i += 1
        else:
            print(f"[书房] 不认识的选项：{a}")
        i += 1
    return out


def safe(name):
    """A name usable as a file name on every system"""
    s = re.sub(r'[\\/:*?"<>|\s]+', "_", name).strip("._")
    return s or "x"


def matrix_rows(ob):
    return [round(v, 6) for row in ob.matrix_world for v in row]


def collections_named(*prefixes):
    found = []
    for c in bpy.data.collections:
        low = c.name.lower()
        if any(low == p or low.startswith(p) for p in prefixes):
            found.append(c)
    return found


def all_objects(coll):
    return list(coll.all_objects)


def layer_collection(coll, lc=None):
    lc = lc or bpy.context.view_layer.layer_collection
    if lc.collection == coll:
        return lc
    for child in lc.children:
        hit = layer_collection(coll, child)
        if hit:
            return hit
    return None


def parse_hours(v):
    if not isinstance(v, str):
        return None
    m = re.match(r"^\s*(\d{1,2})\s*[-~到至]\s*(\d{1,2})\s*$", v)
    return [int(m.group(1)) % 24, int(m.group(2)) % 24] if m else None


def world_ambient(world):
    """The world's colour × strength (linear), or a dim guess when it is a picture or a sky"""
    if not world:
        return [0.05, 0.05, 0.06]
    if world.use_nodes and world.node_tree:
        bg = next((n for n in world.node_tree.nodes if n.type == "BACKGROUND"), None)
        if bg:
            col, strength = bg.inputs["Color"], bg.inputs["Strength"].default_value
            if not col.is_linked:
                c = col.default_value
                return [round(c[0] * strength, 5), round(c[1] * strength, 5), round(c[2] * strength, 5)]
            return [0.08 * strength, 0.08 * strength, 0.09 * strength]
    c = world.color
    return [c[0], c[1], c[2]]


def export_glb(objects, path, materials):
    """Only these objects, transforms and modifiers applied; nothing when there are none"""
    if not objects:
        if os.path.exists(path):
            os.remove(path)
        return False
    view_layer = bpy.context.view_layer
    for ob in view_layer.objects:
        ob.select_set(False)
    hidden = []
    for ob in objects:
        if ob.name not in view_layer.objects:
            print(f"[书房] {ob.name} 不在当前视图层里（集合被排除了？），跳过")
            continue
        if ob.hide_get() or ob.hide_viewport:
            hidden.append((ob, ob.hide_get(), ob.hide_viewport))
            ob.hide_set(False)
            ob.hide_viewport = False
        ob.select_set(True)
    view_layer.objects.active = objects[0] if objects[0].name in view_layer.objects else None
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_materials="EXPORT" if materials else "NONE",
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_yup=True,
    )
    for ob, h, hv in hidden:
        ob.hide_set(h)
        ob.hide_viewport = hv
    return True


def main():
    opt = args()
    scene = bpy.context.scene
    bpy.context.view_layer.update()
    blend = bpy.data.filepath
    stem = os.path.splitext(os.path.basename(blend))[0] if blend else "书房"
    out = os.path.abspath(opt["out"] or os.path.join(os.path.dirname(blend) or os.getcwd(), f"{stem}-书房"))
    plates_dir = os.path.join(out, "plates")
    os.makedirs(plates_dir, exist_ok=True)
    name = str(scene.get("名字") or scene.get("name") or stem)

    # ---- what is what ----
    variants_colls = sorted(collections_named("灯光_", "lighting_"), key=lambda c: c.name)
    proxy_colls = collections_named("替身", "proxy", "proxies")
    prop_colls = collections_named("道具", "props")
    mark_colls = collections_named("标记", "marks")

    proxies = []
    for c in proxy_colls:
        proxies += [o for o in all_objects(c) if o.type == "MESH"]
    proxies += [o for o in scene.objects if o.type == "MESH" and (o.get("替身") or o.get("proxy")) and o not in proxies]
    props = []
    for c in prop_colls:
        props += [o for o in all_objects(c) if o.type in ("MESH", "EMPTY")]
    anchors = {}
    marked = set()
    for c in mark_colls:
        marked |= {o.name for o in all_objects(c) if o.type == "EMPTY"}
    for o in scene.objects:
        if o.type == "EMPTY" and (o.name in ANCHOR_NAMES or o.name in marked):
            anchors[o.name] = {"matrix": matrix_rows(o)}
    if not any(n in anchors for n in ("座位", "seat", "洗手台", "sink")):
        print("[书房] 警告：没有叫「座位」（洗漱间是「洗手台」）的空物体，程序会打不开这个房间。")

    variants = []
    for c in variants_colls:
        label = re.sub(r"^(灯光_|lighting_)", "", c.name, flags=re.I) or c.name
        variants.append({
            "id": str(c.get("id") or label),
            "name": label,
            "hours": parse_hours(c.get("hours")),
            "when": str(c.get("when")) if c.get("when") else None,
            "steam": bool(c.get("steam")),
            "world": c.get("world"),
            "collection": c,
            "phase": str(c.get("phase")) if c.get("phase") else None,
            "weather": str(c.get("weather")) if c.get("weather") else None,
            "lights": bool(c.get("lights")),
        })
    if not variants:
        variants.append({"id": "default", "name": "默认", "hours": None, "when": None, "steam": False, "world": None,
                         "collection": None, "phase": None, "weather": None, "lights": False})
    for v in variants:
        w = bpy.data.worlds.get(v["world"]) if v["world"] else scene.world
        given = v["collection"].get("ambient") if v["collection"] else None
        v["ambient"] = [round(float(x), 5) for x in given] if given is not None and len(given) == 3 else world_ambient(w)
        e = v["collection"].get("exposure") if v["collection"] else None
        v["exposure"] = float(e) if e is not None else None

    lights = []
    for o in scene.objects:
        if o.type != "LIGHT":
            continue
        if o.data.type == "AREA" and getattr(o.data, "is_portal", False):
            continue  # a portal only guides Cycles' sampling of the sky; it gives no light of its own
        variant = None
        for v in variants:
            if v["collection"] and o.name in v["collection"].all_objects:
                variant = v["id"]
        d = o.data
        energy = d.energy
        lights.append({
            "name": o.name,
            "type": d.type,
            "variant": variant,
            "matrix": matrix_rows(o),
            "color": [round(c, 5) for c in d.color],
            "energy": round(energy, 4),
            "spotSize": round(getattr(d, "spot_size", math.pi / 4), 5),
            "spotBlend": round(getattr(d, "spot_blend", 0.15), 5),
            "radius": round(getattr(d, "shadow_soft_size", 0.1) if d.type != "AREA" else d.size / 2, 5),
        })

    cams = [o for o in scene.objects if o.type == "CAMERA" and not o.hide_render]
    cams.sort(key=lambda o: (o != scene.camera, o.name))
    if opt["views"]:
        wanted = set(opt["views"].split(","))
        cams = [c for c in cams if c.name in wanted]
    if not cams:
        print("[书房] 没有相机，没东西可渲。")
    render = scene.render
    pct = int(opt["percent"]) if opt["percent"] else render.resolution_percentage
    width = round(render.resolution_x * pct / 100)
    height = round(render.resolution_y * pct / 100)
    if opt["gpu"] and render.engine == "CYCLES":
        use_gpu(scene)
    if opt["samples"] and render.engine == "CYCLES":
        scene.cycles.samples = int(opt["samples"])
    render.resolution_percentage = pct
    loops = opt["loops"] and scene.frame_end > scene.frame_start
    lightings = set(opt["lightings"].split(",")) if opt["lightings"] else None

    # how bright a grey ball where her chest will be looks in each lighting (her light follows it in the app);
    # kept from an earlier export when this run renders nothing or not that lighting
    greys = {}
    # the light where her things rest (scene prop_light = 1), kept the same way while they lie where they did
    things = thing_spots(props) if scene.get("prop_light") and render.engine == "CYCLES" else []
    # the sounds written into the file by hand (the room's, and how loud each is in each lighting) are kept too
    kept_sounds = None
    variant_sounds = {}
    json_path = os.path.join(out, f"{safe(name)}.study.json")
    if os.path.exists(json_path):
        try:
            with open(json_path, encoding="utf-8") as f:
                before = json.load(f)
            kept_sounds = before.get("sounds")
            for pv in before.get("variants", []):
                if isinstance(pv.get("grey"), (int, float)):
                    greys[str(pv.get("id"))] = float(pv["grey"])
                if isinstance(pv.get("sounds"), dict):
                    variant_sounds[str(pv.get("id"))] = pv["sounds"]
            for pt in before.get("propLight") or []:
                t = next((x for x in things if x["name"] == pt.get("name")), None)
                if t and pt.get("size") == t["size"] and max(abs(a - b) for a, b in zip(pt.get("at") or (9e9,) * 3, t["at"])) < 1e-3:
                    t["lights"] = dict(pt.get("lights") or {})
        except (OSError, ValueError, AttributeError, TypeError):
            pass
    if opt["force"]:
        greys = {k: g for k, g in greys.items() if lightings and k not in lightings}
        for t in things:
            t["lights"] = {k: x for k, x in t["lights"].items() if lightings and k not in lightings}
    # where her chest will be (the app works out her key light from there, and so does this): 40 cm over her seat,
    # or 1.25 m over the floor where she stands at the basin; a room may name its own spot (scene "probe", "probe_up")
    probe_name = str(scene.get("probe") or "")
    probe = next((o for o in scene.objects if o.type == "EMPTY" and o.name == probe_name), None) if probe_name else None
    seat = next((o for o in scene.objects if o.type == "EMPTY" and o.name in ("座位", "seat")), None)
    stand = next((o for o in scene.objects if o.type == "EMPTY" and o.name in ("洗手台", "sink")), None)
    spot, up = (probe, float(scene.get("probe_up", 0.40))) if probe else (seat, 0.40) if seat else (stand, 1.25)
    chest = (spot.matrix_world.translation.x, spot.matrix_world.translation.y, spot.matrix_world.translation.z + up) if spot else None
    groups = int(scene.get("light_groups", 0) or 0)
    want_masks = bool(scene.get("masks")) or any(o.get("far") or o.get("sea") for o in scene.objects)
    # lamps that belong to the night lights: off in the plates, on in their own layer
    group_lamps = [(o, o.hide_render) for o in scene.objects if o.type == "LIGHT" and o.get("lights_group")]
    for o, _ in group_lamps:
        o.hide_render = True
    lights0 = scene.get("lights", 0)
    scene["lights"] = 0

    # ---- the pictures ----
    hidden_colls = [(c, c.hide_render) for c in proxy_colls + prop_colls]
    for c, _ in hidden_colls:
        c.hide_render = True
    excluded = {}
    for v in variants:
        if v["collection"]:
            lc = layer_collection(v["collection"])
            if lc:
                excluded[v["id"]] = (lc, lc.exclude)
    world0 = scene.world
    camera0 = scene.camera
    exposure0 = scene.view_settings.exposure

    views = []
    for cam in cams:
        d = cam.data
        if abs(d.shift_x) > 1e-4 or abs(d.shift_y) > 1e-4:
            print(f"[书房] 警告：相机 {cam.name} 用了镜头偏移（shift），程序里的她会对不准；请把 shift 设为 0。")
        if d.type != "PERSP":
            print(f"[书房] 警告：相机 {cam.name} 不是透视相机，跳过。")
            continue
        plates = []
        for v in variants:
            base = os.path.join(plates_dir, f"{safe(cam.name)}-{safe(v['id'])}")
            ext = ".mp4" if loops else ".png"
            rel = os.path.relpath(base + ext, out).replace(os.sep, "/")
            plates.append({"variant": v["id"], "file": rel})
            if opt["only"] in ("json", "skies") or (lightings and v["id"] not in lightings):
                continue
            have = os.path.exists(base + ext) and not opt["force"]
            need_share = render.engine == "CYCLES" and chest and key_light(lights, v["id"], chest) and (not os.path.exists(base + "-share.png") or opt["force"])
            need_lights = bool(groups and v["lights"] and not loops and (opt["force"] or any(not os.path.exists(f"{base}-lights{k}.png") for k in range(1, groups + 1))))
            need_things = cam == cams[0] and any(v["id"] not in t["lights"] for t in things)
            if have and (cam != cams[0] or v["id"] in greys) and not need_share and not need_lights and not need_things:
                print(f"[书房] 已经有了，跳过：{rel}")
                continue
            for other in variants:
                if other["id"] in excluded:
                    excluded[other["id"]][0].exclude = other["id"] != v["id"]
            scene.world = bpy.data.worlds.get(v["world"]) if v["world"] else world0
            scene.view_settings.exposure = v["exposure"] if v["exposure"] is not None else exposure0
            scene.camera = cam
            if have:
                print(f"[书房] 已经有了，跳过：{rel}")
            else:
                print(f"[书房] 渲染 {cam.name} · {v['name']} …", flush=True)
                if loops:
                    render_loop(scene, base)
                else:
                    set_still(scene)
                    render.filepath = base + ".png"
                    bpy.ops.render.render(write_still=True)
            key = key_light(lights, v["id"], chest) if chest else None
            share_file = base + "-share.png"
            if key and render.engine == "CYCLES" and (not os.path.exists(share_file) or opt["force"]):
                print(f"[书房] 影子图 {cam.name} · {v['name']}（{key['name']}）…", flush=True)
                share_map(scene, key["name"], share_file)
            # (a picture that was there keeps the grey measured with it: this run is here for something else)
            if cam == cams[0] and spot is not None and not (have and v["id"] in greys):
                g = grey_probe(scene, cam, spot, plates_dir, up)
                if g is not None:
                    greys[v["id"]] = g
                    print(f"[书房] 灰球亮度 {v['name']}：{g}", flush=True)
            if cam == cams[0]:
                for t in things:
                    if v["id"] in t["lights"]:
                        continue
                    near = key_light(lights, v["id"], t["at"])
                    print(f"[书房] 量光 {t['name']} · {v['name']}（{near['name'] if near else '没有灯'}）…", flush=True)
                    t["lights"][v["id"]] = thing_light(scene, t["at"], t["size"], near["name"] if near else None, plates_dir)
            if groups and v["lights"] and not loops:
                light_layers(scene, v, base, groups, excluded, opt["force"])
        mask_rel = None
        if want_masks and opt["only"] not in ("json", "skies"):
            mbase = os.path.join(plates_dir, f"{safe(cam.name)}-mask.png")
            if not os.path.exists(mbase) or opt["force"]:
                scene.camera = cam
                print(f"[书房] 遮罩 {cam.name} …", flush=True)
                mask_render(scene, mbase)
            mask_rel = os.path.relpath(mbase, out).replace(os.sep, "/")
        elif want_masks and os.path.exists(os.path.join(plates_dir, f"{safe(cam.name)}-mask.png")):
            mask_rel = os.path.relpath(os.path.join(plates_dir, f"{safe(cam.name)}-mask.png"), out).replace(os.sep, "/")
        if groups:
            for plate in plates:
                v = next(x for x in variants if x["id"] == plate["variant"])
                if not v["lights"]:
                    continue
                stem_ = re.sub(r"\.(png|mp4)$", "", plate["file"])
                files = [f"{stem_}-lights{k}.png" for k in range(1, groups + 1)]
                if all(os.path.exists(os.path.join(out, f)) for f in files):
                    plate["lights"] = files
        views.append({
            "id": safe(cam.name),
            **({"mask": mask_rel} if mask_rel else {}),
            "name": str(cam.get("名字") or cam.name),
            "camera": {
                "matrix": matrix_rows(cam),
                "lens": round(d.lens, 4),
                "sensorWidth": round(d.sensor_width, 4),
                "sensorHeight": round(d.sensor_height, 4),
                "sensorFit": d.sensor_fit,
                **({"focus": round(focus_distance(cam), 4), "fstop": round(d.dof.aperture_fstop, 3)} if d.dof.use_dof else {}),
            },
            "width": width,
            "height": height,
            "plates": plates,
        })

    # each picture's share map, where there is one (made now or by an earlier run)
    for view in views:
        for plate in view["plates"]:
            key = key_light(lights, plate["variant"], chest) if chest else None
            share = re.sub(r"\.(png|mp4)$", "", plate["file"]) + "-share.png"
            if key and os.path.exists(os.path.join(out, share)):
                plate["share"] = share
                plate["shareLight"] = key["name"]

    # each outdoor lighting's sky alone, all round (the app moves its clouds)
    skies = {}
    for v in variants:
        w = bpy.data.worlds.get(v["world"]) if v["world"] else world0
        if not v["phase"] or not sky_picture(w) or (lightings and v["id"] not in lightings and opt["only"] != "skies"):
            continue
        path = os.path.join(plates_dir, f"sky-{safe(v['id'])}.jpg")
        if opt["only"] != "json" and (not os.path.exists(path) or opt["force"]):
            print(f"[书房] 天空 {v['name']} …", flush=True)
            sky_render(scene, w, v["exposure"] if v["exposure"] is not None else exposure0, path)
        if os.path.exists(path):
            skies[v["id"]] = {"file": os.path.relpath(path, out).replace(os.sep, "/"), "lat": list(SKY_LAT), **sky_sun(path)}

    for c, h in hidden_colls:
        c.hide_render = h
    for lc, ex in excluded.values():
        lc.exclude = ex
    for o, h in group_lamps:
        o.hide_render = h
    scene["lights"] = lights0
    scene.world = world0
    scene.camera = camera0
    scene.view_settings.exposure = exposure0

    # ---- stand-ins, her things, the file ----
    has_proxies = export_glb(proxies, os.path.join(out, "proxies.glb"), materials=False)
    has_props = export_glb(props, os.path.join(out, "props.glb"), materials=True)
    def variant_out(v):
        d = {k: v[k] for k in ("id", "name", "hours", "ambient")}
        if v["when"]:
            d["when"] = v["when"]
        for k in ("phase", "weather"):
            if v[k]:
                d[k] = v[k]
        if v["steam"]:
            d["steam"] = True
        if v["id"] in greys:
            d["grey"] = greys[v["id"]]
        if v["id"] in variant_sounds:
            d["sounds"] = variant_sounds[v["id"]]
        if v["id"] in skies:
            d["sky"] = skies[v["id"]]
        return d

    # what is in the room, by name: the app tells her only of what is really here (src/shared/roomAbout.ts)
    # (not `things`: that is the light where her things rest, above)
    names = sorted({re.sub(r"\.\d{3}$", "", o.name) for o in scene.objects if o.type not in ("CAMERA", "LIGHT") and o not in proxies})
    kind = scene.get("kind")
    data = {
        "version": VERSION,
        "name": name,
        **({"kind": str(kind)} if kind else {}),
        "views": views,
        "variants": [variant_out(v) for v in variants],
        "lights": lights,
        "anchors": anchors,
        "proxies": "proxies.glb" if has_proxies else None,
        **({"proxyShadow": "nearest"} if has_proxies and str(scene.get("proxy_shadow") or "") == "nearest" else {}),
        "props": "props.glb" if has_props else None,
        **({"propLight": [t for t in things if t["lights"]]} if has_props and any(t["lights"] for t in things) else {}),
        "floor": float(scene.get("floor", 0.0)),
        **({"sounds": kept_sounds} if kept_sounds else {}),
        "things": names,
    }
    path = json_path
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    print(f"[书房] 写好了：{path}")
    print(f"[书房] {len(views)} 个机位 · {len(variants)} 种灯光 · {len(lights)} 盏灯 · 替身 {len(proxies)} · 道具 {len(props)} · 标记 {', '.join(anchors) or '无'}")


def light_at(l, at):
    """How much light reaches a spot from an exported light (as the app reckons it, shared/study.ts lightAt)"""
    if l["type"] == "SUN":
        return l["energy"]
    m = l["matrix"]
    pos = (m[3], m[7], m[11])
    d = (-m[2], -m[6], -m[10])
    dl = math.sqrt(sum(x * x for x in d)) or 1.0
    d = tuple(x / dl for x in d)
    to = tuple(a - b for a, b in zip(at, pos))
    d2 = max(0.01, sum(x * x for x in to))
    tl = math.sqrt(d2)
    along = sum(a / tl * b for a, b in zip(to, d))
    if l["type"] == "SPOT":
        return 0.0 if along < math.cos(l["spotSize"] / 2) else l["energy"] / (4 * math.pi * d2)
    if l["type"] == "AREA":
        return 0.0 if along <= 0 else l["energy"] * along / (math.pi * d2)
    return l["energy"] / (4 * math.pi * d2)


def key_light(lights, variant, at):
    """The light that lights her most in a lighting (the app gives it her shadow), or None"""
    best, most = None, 0.0
    for l in lights:
        if l["variant"] not in (None, variant):
            continue
        e = light_at(l, at)
        if e > most:
            best, most = l, e
    return best


def share_map(scene, key, path):
    """Where the key light lights the room directly, as a share of all the light there (0..1, a small grey
    picture): two small renders, everything and the key light alone without bounces. The app darkens her shadow
    on the stand-ins by it (a shadow only takes away the light that one lamp gives)."""
    render = scene.render
    tmp = tempfile.mkdtemp(prefix="study-share-")
    saved = (render.resolution_percentage, render.filepath, scene.world, scene.cycles.samples, scene.cycles.max_bounces)
    lamps = [(o, o.hide_render) for o in scene.objects if o.type == "LIGHT"]
    black = bpy.data.worlds.new("_黑")
    try:
        render.resolution_percentage = max(5, round(48000 / max(1, render.resolution_x)))  # about 480 wide
        scene.cycles.samples = min(saved[3], 48)
        s = render.image_settings
        if hasattr(s, "media_type"):
            s.media_type = "IMAGE"
        s.file_format = "OPEN_EXR"
        s.color_mode = "RGB"
        s.color_depth = "16"
        out = []
        for alone in (False, True):
            if alone:
                for o, _ in lamps:
                    o.hide_render = o.name != key
                scene.world = black
                scene.cycles.max_bounces = 0
            render.filepath = os.path.join(tmp, "key.exr" if alone else "all.exr")
            bpy.ops.render.render(write_still=True)
            img = bpy.data.images.load(render.filepath)
            out.append((img.size[0], img.size[1], img.pixels[:]))
            bpy.data.images.remove(img)
        (w, h, every), (_, _, mine) = out
        pic = bpy.data.images.new("_share", w, h, alpha=False)
        pic.colorspace_settings.name = "Non-Color"
        px = [0.0] * (w * h * 4)
        for i in range(0, w * h * 4, 4):
            a = 0.2126 * every[i] + 0.7152 * every[i + 1] + 0.0722 * every[i + 2]
            k = 0.2126 * mine[i] + 0.7152 * mine[i + 1] + 0.0722 * mine[i + 2]
            v = min(1.0, max(0.0, k / a)) if a > 1e-5 else 0.0
            px[i] = px[i + 1] = px[i + 2] = v
            px[i + 3] = 1.0
        pic.pixels[:] = px
        pic.filepath_raw = path
        pic.file_format = "PNG"
        pic.save()
        bpy.data.images.remove(pic)
    finally:
        for o, hr in lamps:
            o.hide_render = hr
        render.resolution_percentage, render.filepath, scene.world, scene.cycles.samples, scene.cycles.max_bounces = saved
        bpy.data.worlds.remove(black)
        shutil.rmtree(tmp, ignore_errors=True)


def grey_probe(scene, cam, seat, folder, up=0.40):
    """How bright a grey ball (18 % grey, matt) where her chest will be, 40 cm over her seat, looks from the camera
    in the lighting that is on: rendered in a small crop of the picture with everything else hidden from the camera
    (but still lighting it and casting shadows), the mean brightness of its middle as shown, 0..1. None if the
    camera cannot see that spot."""
    from bpy_extras.object_utils import world_to_camera_view
    from mathutils import Vector
    import bmesh

    r = 0.07
    at = seat.matrix_world.translation + Vector((0, 0, up))
    c = world_to_camera_view(scene, cam, at)
    if c.z <= 0 or not (0 < c.x < 1 and 0 < c.y < 1):
        return None
    right = cam.matrix_world.to_3x3() @ Vector((1, 0, 0))
    rx = abs(world_to_camera_view(scene, cam, at + right * r).x - c.x)
    ry = rx * scene.render.resolution_x / scene.render.resolution_y
    box = (max(0.0, c.x - 1.4 * rx), min(1.0, c.x + 1.4 * rx), max(0.0, c.y - 1.4 * ry), min(1.0, c.y + 1.4 * ry))

    me = bpy.data.meshes.new("_灰球")
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=32, v_segments=16, radius=r)
    bm.to_mesh(me)
    bm.free()
    for poly in me.polygons:
        poly.use_smooth = True
    mat = bpy.data.materials.new("_灰球")
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (0.18, 0.18, 0.18, 1)
    bsdf.inputs["Roughness"].default_value = 1.0
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.0
    me.materials.append(mat)
    ball = bpy.data.objects.new("_灰球", me)
    scene.collection.objects.link(ball)
    ball.location = at

    render = scene.render
    hidden = [(o, o.visible_camera) for o in scene.objects if o != ball and hasattr(o, "visible_camera")]
    for o, _ in hidden:
        o.visible_camera = False
    saved = (render.use_border, render.use_crop_to_border, render.border_min_x, render.border_max_x,
             render.border_min_y, render.border_max_y, render.filepath, scene.camera)
    samples = scene.cycles.samples if render.engine == "CYCLES" else None
    path = os.path.join(folder, "_grey.png")
    try:
        render.use_border = True
        render.use_crop_to_border = True
        render.border_min_x, render.border_max_x, render.border_min_y, render.border_max_y = box
        if samples is not None:
            scene.cycles.samples = min(samples, 64)
        scene.camera = cam
        set_still(scene)
        render.filepath = path
        bpy.ops.render.render(write_still=True)
        img = bpy.data.images.load(path)
        w, h = img.size
        px = img.pixels[:]
        bpy.data.images.remove(img)
        # the ball's middle in the crop (images count rows from the bottom, as the camera's view does)
        cx = (c.x - box[0]) / (box[1] - box[0]) * w
        cy = (c.y - box[2]) / (box[3] - box[2]) * h
        rad = 0.7 * rx / (box[1] - box[0]) * w
        total, n = 0.0, 0
        for y in range(max(0, int(cy - rad)), min(h, int(cy + rad) + 1)):
            for x in range(max(0, int(cx - rad)), min(w, int(cx + rad) + 1)):
                if (x - cx) ** 2 + (y - cy) ** 2 <= rad * rad:
                    i = 4 * (y * w + x)
                    total += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]
                    n += 1
        return round(total / n, 4) if n else None
    finally:
        for o, v in hidden:
            o.visible_camera = v
        (render.use_border, render.use_crop_to_border, render.border_min_x, render.border_max_x,
         render.border_min_y, render.border_max_y, render.filepath, scene.camera) = saved
        if samples is not None:
            scene.cycles.samples = samples
        bpy.data.objects.remove(ball)
        bpy.data.meshes.remove(me)
        bpy.data.materials.remove(mat)
        if os.path.exists(path):
            os.remove(path)


def focus_distance(cam):
    """How far a camera with depth of field is focused (metres along its view)"""
    d = cam.data
    if d.dof.focus_object is None:
        return d.dof.focus_distance
    to = d.dof.focus_object.matrix_world.translation - cam.matrix_world.translation
    return abs(to.dot(cam.matrix_world.to_3x3().col[2].normalized()))


def thing_spots(props):
    """Where each of her things rests: its name, the middle of its bounds and the size of the cube its light is
    measured with there (3 cm, or as thin as the thing is: a book lying flat)"""
    from mathutils import Vector

    out = []
    for o in props:
        if o.parent in props:
            continue
        pts = [m.matrix_world @ Vector(c) for m in [o] + list(o.children_recursive) if m.type == "MESH" for c in m.bound_box]
        if not pts:
            continue
        lo = [min(p[i] for p in pts) for i in range(3)]
        hi = [max(p[i] for p in pts) for i in range(3)]
        size = round(max(0.004, min(0.03, 0.9 * min(h - l for l, h in zip(lo, hi)))), 4)
        out.append({"name": o.name, "at": [round((l + h) / 2, 4) for l, h in zip(lo, hi)], "size": size, "lights": {}})
    return out


def thing_light(scene, at, size, key, folder):
    """How a small matt white cube (it reflects 80 % of the light) where one of her things rests looks, as shown,
    on each of its six sides (+x, -x, +y, -y, +z, -z) in the lighting that is on: with all the light ("all"), and
    with the lamp that lights that spot most turned off ("rest"; `key` is that lamp's name, None when no lamp reaches
    it). Each side is rendered straight on in a few pixels; the numbers are their mean as shown, linear 0..1."""
    from mathutils import Vector
    import bmesh

    render = scene.render
    me = bpy.data.meshes.new("_量光")
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=size)
    bm.to_mesh(me)
    bm.free()
    mat = bpy.data.materials.new("_量光")
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (0.8, 0.8, 0.8, 1)
    bsdf.inputs["Roughness"].default_value = 1.0
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.0
    me.materials.append(mat)
    cube = bpy.data.objects.new("_量光", me)
    scene.collection.objects.link(cube)
    cube.location = at
    lens = bpy.data.cameras.new("_量光")
    lens.type = "ORTHO"
    lens.ortho_scale = size * 0.6
    lens.clip_start = 0.001
    lens.clip_end = 1.0
    eye = bpy.data.objects.new("_量光机", lens)
    scene.collection.objects.link(eye)
    lamp = bpy.data.objects.get(key) if key else None

    s = render.image_settings
    saved = (render.resolution_x, render.resolution_y, render.resolution_percentage, render.use_border, render.filepath,
             scene.camera, scene.cycles.samples, scene.cycles.use_denoising, s.file_format, s.color_mode, s.color_depth,
             lamp.hide_render if lamp else None)
    path = os.path.join(folder, "_light.png")

    def six():
        out = []
        for n in ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)):
            n = Vector(n)
            eye.location = Vector(at) + n * (size / 2 + 0.01)
            eye.rotation_euler = (-n).to_track_quat("-Z", "Y").to_euler()
            bpy.ops.render.render(write_still=True)
            img = bpy.data.images.load(path)
            px = img.pixels[:]
            bpy.data.images.remove(img)
            count = len(px) // 4
            out.append([round(sum(px[c::4]) / count, 5) for c in range(3)])
        return out

    try:
        render.resolution_x = render.resolution_y = 8
        render.resolution_percentage = 100
        render.use_border = False
        scene.cycles.samples = 128
        scene.cycles.use_denoising = False
        scene.camera = eye
        if hasattr(s, "media_type"):
            s.media_type = "IMAGE"
        s.file_format = "PNG"
        s.color_mode = "RGB"
        s.color_depth = "16"
        render.filepath = path
        out = {"key": key if lamp else None, "all": six()}
        if lamp:
            lamp.hide_render = True
            out["rest"] = six()
        return out
    finally:
        if lamp:
            lamp.hide_render = saved[11]
        (render.resolution_x, render.resolution_y, render.resolution_percentage, render.use_border, render.filepath,
         scene.camera, scene.cycles.samples, scene.cycles.use_denoising, s.file_format, s.color_mode, s.color_depth) = saved[:11]
        bpy.data.objects.remove(cube)
        bpy.data.objects.remove(eye)
        bpy.data.meshes.remove(me)
        bpy.data.cameras.remove(lens)
        bpy.data.materials.remove(mat)
        if os.path.exists(path):
            os.remove(path)


def light_layers(scene, v, base, groups, excluded, force):
    """The night lights of one lighting from the current camera, one group at a time, on black (see the top)"""
    render = scene.render
    todo = [k for k in range(1, groups + 1) if force or not os.path.exists(f"{base}-lights{k}.png")]
    if not todo:
        return
    lamps = [(o, o.hide_render) for o in scene.objects if o.type == "LIGHT"]
    src = bpy.data.worlds.get(v["world"]) if v["world"] else scene.world
    black = bpy.data.worlds.new("_夜灯")
    black.use_nodes = True
    bg = next(n for n in black.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs["Color"].default_value = (0, 0, 0, 1)
    # the air still dims faraway lights as much as in the plate, but adds no light of its own
    if src is not None and "haze_dist" in src:
        black["haze_dist"] = src["haze_dist"]
    black["haze_color"] = (0.0, 0.0, 0.0)
    saved = (scene.world, scene.cycles.samples, render.filepath, scene.get("lights", 0))
    states = {k: (lc, lc.exclude) for k, (lc, _) in excluded.items()}
    try:
        for lc, _ in states.values():
            lc.exclude = True
        scene.world = black
        scene.cycles.samples = min(saved[1], 64)
        set_still(scene)
        for k in todo:
            for o, _ in lamps:
                o.hide_render = int(o.get("lights_group") or 0) != k
            scene["lights"] = k
            render.filepath = f"{base}-lights{k}.png"
            print(f"[书房] 夜灯 {scene.camera.name} · {v['name']} · 第 {k} 组 …", flush=True)
            bpy.ops.render.render(write_still=True)
    finally:
        for o, h in lamps:
            o.hide_render = h
        for lc, ex in states.values():
            lc.exclude = ex
        scene.world, scene.cycles.samples, render.filepath, scene["lights"] = saved
        bpy.data.worlds.remove(black)


def mask_render(scene, path):
    """Red = the sea (objects with sea = 1), green = the sky, blue = farther than 40 m (or objects with far = 1)"""
    render = scene.render
    vl = bpy.context.view_layer
    mat = bpy.data.materials.new("_遮罩")
    mat.use_nodes = True
    nt = mat.node_tree
    N, L = nt.nodes, nt.links
    for n in list(N):
        if n.type != "OUTPUT_MATERIAL":
            N.remove(n)
    out = next(n for n in N if n.type == "OUTPUT_MATERIAL")
    sea = N.new("ShaderNodeAttribute"); sea.attribute_type = "OBJECT"; sea.attribute_name = "sea"
    lp = N.new("ShaderNodeLightPath")
    far = N.new("ShaderNodeMath"); far.operation = "GREATER_THAN"; far.inputs[1].default_value = 40.0
    L.new(lp.outputs["Ray Length"], far.inputs[0])
    comb = N.new("ShaderNodeCombineColor")
    L.new(sea.outputs["Fac"], comb.inputs[0])
    L.new(far.outputs[0], comb.inputs[2])
    em = N.new("ShaderNodeEmission")
    L.new(comb.outputs[0], em.inputs["Color"])
    L.new(em.outputs[0], out.inputs["Surface"])
    sky = bpy.data.worlds.new("_遮罩天")
    sky.use_nodes = True
    bg = next(n for n in sky.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs["Color"].default_value = (0, 1, 0, 1)
    vs = scene.view_settings
    saved = (vl.material_override, scene.world, vs.view_transform, vs.look, vs.exposure, vs.gamma, scene.cycles.samples,
             scene.cycles.use_denoising, render.filepath, render.film_transparent)
    try:
        vl.material_override = mat
        scene.world = sky
        vs.view_transform = "Standard"
        vs.look = "None"
        vs.exposure = 0.0
        vs.gamma = 1.0
        scene.cycles.samples = 16
        scene.cycles.use_denoising = False
        render.film_transparent = False
        set_still(scene)
        render.filepath = path
        bpy.ops.render.render(write_still=True)
    finally:
        (vl.material_override, scene.world, vs.view_transform, vs.look, vs.exposure, vs.gamma, scene.cycles.samples,
         scene.cycles.use_denoising, render.filepath, render.film_transparent) = saved
        bpy.data.materials.remove(mat)
        bpy.data.worlds.remove(sky)


# The skies all round: from 5° under the horizon to the zenith, as wide as the 4k skies are (11.4 pixels a degree)
SKY_LAT = (-5.0, 90.0)
SKY_WIDTH = 4096


def sky_picture(world):
    """Whether a World is a picture of a sky (it has an Environment Texture with an image)"""
    if not world or not world.node_tree:
        return False
    return any(n.type == "TEX_ENVIRONMENT" and n.image for n in world.node_tree.nodes)


def sky_render(scene, world, exposure, path):
    """The World alone all round, tone-mapped as the pictures are (the scene's view transform and look, the
    lighting's exposure): an equirectangular band, SKY_LAT degrees, the top row the zenith, and across it
    u = 0.5 - atan2(y, x) / 2π (x, y the room's). Rendered in a scene of its own that holds only the camera."""
    tmp = bpy.data.scenes.new("_天空")
    cd = bpy.data.cameras.new("_天空相机")
    co = bpy.data.objects.new("_天空相机", cd)
    try:
        tmp.world = world
        vs, ts = scene.view_settings, tmp.view_settings
        for p in vs.bl_rna.properties:
            if not p.is_readonly and p.type in ("BOOLEAN", "INT", "FLOAT", "ENUM", "STRING") and p.identifier != "exposure":
                try:
                    setattr(ts, p.identifier, getattr(vs, p.identifier))
                except (TypeError, AttributeError):
                    pass
        ts.exposure = exposure
        tmp.display_settings.display_device = scene.display_settings.display_device
        r = tmp.render
        r.engine = "CYCLES"
        tmp.cycles.device = scene.cycles.device
        tmp.cycles.samples = 16
        tmp.cycles.use_denoising = False
        if hasattr(scene.cycles, "film_exposure"):
            tmp.cycles.film_exposure = scene.cycles.film_exposure
        # (the sky picture's own pixels are its detail: no softening on top)
        r.filter_size = 0.3
        r.resolution_x = SKY_WIDTH
        r.resolution_y = round(SKY_WIDTH * (SKY_LAT[1] - SKY_LAT[0]) / 360)
        r.resolution_percentage = 100
        r.film_transparent = False
        cd.type = "PANO"
        cd.panorama_type = "EQUIRECTANGULAR"
        cd.latitude_min, cd.latitude_max = math.radians(SKY_LAT[0]), math.radians(SKY_LAT[1])
        cd.longitude_min, cd.longitude_max = -math.pi, math.pi
        # (turned so that the middle of the picture looks along the room's +X and its two edges along -X: u as above)
        co.rotation_euler = (math.radians(90), 0, math.radians(-90))
        tmp.collection.objects.link(co)
        tmp.camera = co
        s = r.image_settings
        if hasattr(s, "media_type"):
            s.media_type = "IMAGE"
        s.file_format = "JPEG"
        s.color_mode = "RGB"
        s.quality = 92
        r.filepath = path
        bpy.ops.render.render(write_still=True, scene=tmp.name)
    finally:
        bpy.data.objects.remove(co)
        bpy.data.cameras.remove(cd)
        bpy.data.scenes.remove(tmp)


def sky_sun(path):
    """Where a sky picture's sun is (its brightest point, when it is all but white): {"sun": [x, y, z]} or {}"""
    img = bpy.data.images.load(path, check_existing=False)
    try:
        w, h = img.size
        import numpy as np
        px = np.empty(w * h * 4, np.float32)
        img.pixels.foreach_get(px)
        lum = px.reshape(h, w, 4)[:, :, :3] @ np.array([0.2126, 0.7152, 0.0722], np.float32)
        i = int(np.argmax(lum))
        if lum.flat[i] < 0.9:
            return {}
        row, col = divmod(i, w)
        # (Blender's pixels run from the bottom row up)
        alt = math.radians(SKY_LAT[0] + (row + 0.5) / h * (SKY_LAT[1] - SKY_LAT[0]))
        az = math.pi - 2 * math.pi * (col + 0.5) / w
        return {"sun": [round(math.cos(alt) * math.cos(az), 4), round(math.cos(alt) * math.sin(az), 4), round(math.sin(alt), 4)]}
    finally:
        bpy.data.images.remove(img)


def use_gpu(scene):
    """Cycles on the graphics card, the first kind of device Blender finds; says so, or that it stays on the CPU"""
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
    except KeyError:
        print("[书房] 没有 Cycles 设置，用 CPU 渲。")
        return
    for kind in ("METAL", "OPTIX", "CUDA", "HIP", "ONEAPI"):
        try:
            prefs.compute_device_type = kind
        except TypeError:
            continue
        prefs.refresh_devices()
        gpus = [d for d in prefs.devices if d.type == kind]
        if gpus:
            for d in prefs.devices:
                d.use = d.type == kind
            scene.cycles.device = "GPU"
            print(f"[书房] 用显卡渲：{kind}（{', '.join(d.name for d in gpus)}）")
            return
    print("[书房] 没找到能用的显卡，用 CPU 渲。")


def set_still(scene):
    s = scene.render.image_settings
    if hasattr(s, "media_type"):
        s.media_type = "IMAGE"
    s.file_format = "PNG"
    s.color_mode = "RGB"
    s.color_depth = "8"


def render_loop(scene, base):
    """The frame range as an H.264 video (a loop: the last frame should lead back into the first)"""
    render = scene.render
    s = render.image_settings
    if bpy.app.build_options.codec_ffmpeg:
        if hasattr(s, "media_type"):
            s.media_type = "VIDEO"
        s.file_format = "FFMPEG"
        render.ffmpeg.format = "MPEG4"
        render.ffmpeg.codec = "H264"
        render.ffmpeg.constant_rate_factor = "HIGH"
        render.ffmpeg.ffmpeg_preset = "GOOD"
        render.ffmpeg.audio_codec = "NONE"
        render.use_file_extension = True
        folder = os.path.dirname(base)
        before = set(os.listdir(folder))
        render.filepath = base + "_"
        bpy.ops.render.render(animation=True)
        made = [f for f in set(os.listdir(folder)) - before if f.startswith(os.path.basename(base) + "_") and f.endswith(".mp4")]
        if made:
            shutil.move(os.path.join(folder, made[0]), base + ".mp4")
        return
    # no video support in this Blender: frames, then the system's ffmpeg
    frames = tempfile.mkdtemp(prefix="study-frames-")
    set_still(scene)
    render.filepath = os.path.join(frames, "f_####")
    bpy.ops.render.render(animation=True)
    fps = scene.render.fps / scene.render.fps_base
    ff = shutil.which("ffmpeg")
    if not ff:
        print(f"[书房] 这个 Blender 不能直接出视频，电脑上也没有 ffmpeg；帧留在 {frames}")
        return
    subprocess.run([ff, "-y", "-framerate", str(fps), "-i", os.path.join(frames, "f_%04d.png"), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", base + ".mp4"], check=True)
    shutil.rmtree(frames, ignore_errors=True)


if __name__ == "__main__":
    main()
