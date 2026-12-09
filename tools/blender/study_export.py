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
#   --samples N       Cycles samples per picture (default: what the .blend says)
#   --percent N       render at N % of the size the .blend says (a quick test at 50)
#   --views a,b       only these cameras;  --lightings x,y  only these lightings
#   --loops           render the frame range as a looping video (rain on the window …); default: one still each
#   --force           render pictures again that are already there (default: skip them, so a night can resume)
#
# How the .blend tells it what is what (names can be Chinese or English):
#   Cameras        every camera is a view (机位); the scene's active camera comes first.
#   Lightings      collections named "灯光_<名字>" (e.g. 灯光_夜里, 灯光_白天): one picture per camera for each,
#                  with only that collection's lights on. Custom properties on the collection:
#                  hours = "19-7" (when it shows, by the clock), world = name of a World to use for it,
#                  exposure = the picture's exposure for it, ambient = [r, g, b] the light round her (linear; the
#                  app's guess from the World otherwise).
#                  Lights outside these collections are on in every lighting. No such collection = one lighting.
#   Stand-ins      collection "替身" (or "proxy"): low-poly boxes where the desk, chair, floor … are. They are
#                  hidden in the pictures. An object with the custom property 替身 = 1 is exported as one as well
#                  (and stays visible in the pictures).
#   Her things     collection "道具" (or "props"): hidden in the pictures, drawn live by the app. Names the app
#                  knows: 笔 (pen), 书 (book), 杯子 (cup).
#   Her spots      empties named 座位 (where her hips sit, on the seat, facing the empty's -Y: required),
#                  书桌 (the middle of where she writes, on the desk top), 窗 (what she looks at by the window),
#                  你 (where she looks when she looks at you; default: the camera). Any empty in a collection
#                  "标记" is exported too.
#   Floor height   scene custom property floor (metres; default 0).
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
ANCHOR_NAMES = {"座位", "seat", "书桌", "桌面", "desk", "窗", "窗边", "window", "你", "you"}


def args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out = {"out": None, "only": None, "samples": None, "percent": None, "views": None, "lightings": None, "loops": False, "force": False}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a in ("--loops", "--force"):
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
    if not any(n in anchors for n in ("座位", "seat")):
        print("[书房] 警告：没有叫「座位」的空物体，程序会打不开这个书房。")

    variants = []
    for c in variants_colls:
        label = re.sub(r"^(灯光_|lighting_)", "", c.name, flags=re.I) or c.name
        variants.append({
            "id": str(c.get("id") or label),
            "name": label,
            "hours": parse_hours(c.get("hours")),
            "world": c.get("world"),
            "collection": c,
        })
    if not variants:
        variants.append({"id": "default", "name": "默认", "hours": None, "world": None, "collection": None})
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
    if opt["samples"] and render.engine == "CYCLES":
        scene.cycles.samples = int(opt["samples"])
    render.resolution_percentage = pct
    loops = opt["loops"] and scene.frame_end > scene.frame_start
    lightings = set(opt["lightings"].split(",")) if opt["lightings"] else None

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
            if opt["only"] == "json" or (lightings and v["id"] not in lightings):
                continue
            if os.path.exists(base + ext) and not opt["force"]:
                print(f"[书房] 已经有了，跳过：{rel}")
                continue
            for other in variants:
                if other["id"] in excluded:
                    excluded[other["id"]][0].exclude = other["id"] != v["id"]
            scene.world = bpy.data.worlds.get(v["world"]) if v["world"] else world0
            scene.view_settings.exposure = v["exposure"] if v["exposure"] is not None else exposure0
            scene.camera = cam
            print(f"[书房] 渲染 {cam.name} · {v['name']} …", flush=True)
            if loops:
                render_loop(scene, base)
            else:
                set_still(scene)
                render.filepath = base + ".png"
                bpy.ops.render.render(write_still=True)
        views.append({
            "id": safe(cam.name),
            "name": str(cam.get("名字") or cam.name),
            "camera": {
                "matrix": matrix_rows(cam),
                "lens": round(d.lens, 4),
                "sensorWidth": round(d.sensor_width, 4),
                "sensorHeight": round(d.sensor_height, 4),
                "sensorFit": d.sensor_fit,
            },
            "width": width,
            "height": height,
            "plates": plates,
        })

    for c, h in hidden_colls:
        c.hide_render = h
    for lc, ex in excluded.values():
        lc.exclude = ex
    scene.world = world0
    scene.camera = camera0
    scene.view_settings.exposure = exposure0

    # ---- stand-ins, her things, the file ----
    has_proxies = export_glb(proxies, os.path.join(out, "proxies.glb"), materials=False)
    has_props = export_glb(props, os.path.join(out, "props.glb"), materials=True)
    data = {
        "version": VERSION,
        "name": name,
        "views": views,
        "variants": [{k: v[k] for k in ("id", "name", "hours", "ambient")} for v in variants],
        "lights": lights,
        "anchors": anchors,
        "proxies": "proxies.glb" if has_proxies else None,
        "props": "props.glb" if has_props else None,
        "floor": float(scene.get("floor", 0.0)),
    }
    path = os.path.join(out, f"{safe(name)}.study.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    print(f"[书房] 写好了：{path}")
    print(f"[书房] {len(views)} 个机位 · {len(variants)} 种灯光 · {len(lights)} 盏灯 · 替身 {len(proxies)} · 道具 {len(props)} · 标记 {', '.join(anchors) or '无'}")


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


main()
