"""The Last Crossing: grey-block set of the ferry, the fjord and the harbour, the two characters in colour, and one
camera per shot. Renders a still per camera (Eevee) as the shot's layout reference for the video model.

    blender -b -P scripts/blockout/last_crossing_blockout.py -- <out folder> [SH010 SH020 ...]

Coordinates: metres; the ferry's bow points +Y, starboard +X, up +Z; car deck at z 0, wheelhouse floor at z 7.
Everything on the ship hangs under the empty FERRY, so a shot can move the ship (crossing, landing) and its cameras
come along. Grey block on purpose: shapes, scale, positions and light directions, no textures. Characters are coloured
by their costume so identity and screen position read at a glance.
"""
import math
import os
import sys

import bpy
from mathutils import Euler, Vector

ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = ARGS[0] if ARGS else os.path.join(os.path.dirname(__file__), "out")
ONLY = set(ARGS[1:])
os.makedirs(OUT, exist_ok=True)
rad = math.radians

# ---- scene ---------------------------------------------------------------------------------------------------------
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "BLENDER_EEVEE_NEXT"
scene.eevee.taa_render_samples = 24
scene.render.resolution_x, scene.render.resolution_y = 1472, 832
scene.render.image_settings.file_format = "PNG"
scene.view_settings.view_transform = "AgX"
world = bpy.data.worlds.new("Storm")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes["Background"]
bg.inputs[0].default_value = (0.30, 0.36, 0.44, 1)   # cold slate storm sky
bg.inputs[1].default_value = 0.6    # colour card: cold slate blue, shadows open (lifted blacks), still with direction

MATS = {}


def mat(name, rgb, emit=0.0, alpha=1.0, rough=0.7):
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*rgb, 1)
    p.inputs["Roughness"].default_value = rough
    if emit:
        p.inputs["Emission Color"].default_value = (*rgb, 1)
        p.inputs["Emission Strength"].default_value = emit
    if alpha < 1:
        p.inputs["Alpha"].default_value = alpha
        p.inputs["Specular IOR Level"].default_value = 0.05     # glass that does not mirror the window light
        m.surface_render_method = "BLENDED"
    MATS[name] = m
    return m


GREY = {k: mat("grey_" + k, (v, v, v)) for k, v in {"hull": 0.62, "deck": 0.38, "wall": 0.72, "dark": 0.12, "mid": 0.45,
                                                     "inside": 0.30, "rock": 0.26, "snow": 0.85, "house": 0.70}.items()}
GLASS = mat("glass", (0.02, 0.03, 0.04), alpha=0.07, rough=0.3)   # dark and faint: the faces behind it must read
WARM = mat("lamp_bulb", (1.0, 0.72, 0.38), emit=12)
WATER = mat("water", (0.10, 0.14, 0.17), rough=0.25)
FOAM = mat("foam", (0.80, 0.83, 0.86))


def obj_of(op_result=None):
    return bpy.context.active_object


def place(o, loc, rot=(0, 0, 0), scale=(1, 1, 1), material=None, parent=None, name=None):
    o.location, o.rotation_euler, o.scale = loc, Euler([rad(a) for a in rot]), scale
    if material:
        o.data.materials.append(material)
    if parent:
        o.parent = parent
    if name:
        o.name = name
    return o


def box(size, loc, material, rot=(0, 0, 0), parent=None, bevel=0.0, name=None):
    bpy.ops.mesh.primitive_cube_add(size=1)
    o = place(obj_of(), loc, rot, size, material, parent, name)
    if bevel:
        b = o.modifiers.new("bevel", "BEVEL")
        b.width, b.segments = bevel, 2
    return o


def cyl(r, depth, loc, material, rot=(0, 0, 0), parent=None, verts=24, r2=None, name=None):
    if r2 is None:
        bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=depth, vertices=verts)
    else:
        bpy.ops.mesh.primitive_cone_add(radius1=r, radius2=r2, depth=depth, vertices=verts)
    return place(obj_of(), loc, rot, (1, 1, 1), material, parent, name)


def ball(r, loc, material, scale=(1, 1, 1), parent=None, name=None):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, segments=24, ring_count=12)
    o = place(obj_of(), loc, (0, 0, 0), scale, material, parent, name)
    bpy.ops.object.shade_smooth()
    return o


def ring(R, r, loc, material, rot=(0, 0, 0), parent=None):
    bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=r, major_segments=16, minor_segments=8)
    return place(obj_of(), loc, rot, (1, 1, 1), material, parent)


def empty(name, loc=(0, 0, 0), rot=(0, 0, 0), parent=None):
    o = bpy.data.objects.new(name, None)
    scene.collection.objects.link(o)
    o.location, o.rotation_euler = loc, Euler([rad(a) for a in rot])
    if parent:
        o.parent = parent
    return o


def chain(points, parent, link=0.11, material=None):
    """Links along a polyline, alternate links turned 90 degrees, like a lashing chain."""
    material = material or GREY["dark"]
    for a, b in zip(points, points[1:]):
        a, b = Vector(a), Vector(b)
        d = b - a
        n = max(1, int(d.length / link))
        yaw = math.degrees(math.atan2(d.y, d.x))
        pitch = math.degrees(math.atan2(d.z, math.hypot(d.x, d.y)))
        for i in range(n):
            p = a + d * (i + 0.5) / n
            ring(0.05, 0.016, p, material, rot=(90 if i % 2 else 0, -pitch, yaw), parent=parent)


# ---- the ferry ----------------------------------------------------------------------------------------------------
FERRY = empty("FERRY")
H = GREY
# hull and car deck
box((12.4, 50, 3), (0, 5, -1.5), H["hull"], parent=FERRY, bevel=0.3)
box((9.0, 3.5, 3), (0, 31.6, -1.5), H["hull"], rot=(0, 0, 0), parent=FERRY, bevel=0.6)
box((11.9, 31, 0.1), (0, 14.5, 0.0), H["deck"], parent=FERRY)
for x in (-1.5, 1.5):     # lane lines, a lighter grey
    box((0.12, 29, 0.02), (x, 15, 0.06), H["wall"], parent=FERRY)
# bulwarks with stiffeners and caged deck lamps
for side in (-1, 1):
    box((0.18, 31, 1.3), (side * 6.0, 14.5, 0.65), H["wall"], parent=FERRY)
    for y in range(0, 30, 2):
        box((0.35, 0.08, 1.25), (side * 5.78, y + 0.5, 0.62), H["wall"], parent=FERRY)
    for y in (6, 14, 22):
        box((0.22, 0.3, 0.3), (side * 5.75, y, 1.05), H["mid"], parent=FERRY)
        ball(0.1, (side * 5.7, y, 1.05), WARM, parent=FERRY)
        lamp = bpy.data.lights.new("decklamp", "POINT")
        lamp.energy, lamp.color = 25, (1.0, 0.72, 0.42)   # small warm amber points, never pools
        lo = bpy.data.objects.new("decklamp", lamp)
        scene.collection.objects.link(lo)
        lo.location, lo.parent = (side * 5.4, y, 1.3), FERRY
# bow ramp, raised 72 degrees on its hinge at y 30, and the lashing chains that hold it
hinge = Vector((0, 30, 0.1))
up = Vector((0, math.cos(rad(72)), math.sin(rad(72))))
box((8.2, 4.2, 0.25), hinge + up * 2.1, H["mid"], rot=(72, 0, 0), parent=FERRY, bevel=0.05, name="bow_ramp")
for x in (-3.2, 3.2):
    ring(0.12, 0.03, (x * 0.85, 27.5, 0.08), H["dark"], parent=FERRY)
    top = hinge + up * 3.9 + Vector((x, 0, 0))
    mid = (Vector((x * 0.85, 27.5, 0.1)) + top) / 2 + Vector((0, -0.4, -0.5))
    chain([(x * 0.85, 27.5, 0.1), tuple(mid), tuple(top)], FERRY)
# the loose chain Jonas fights, lying across the deck from its ring toward the ramp
ring(0.12, 0.03, (3.6, 26.6, 0.08), H["dark"], parent=FERRY)
chain([(3.6, 26.6, 0.08), (3.1, 25.4, 0.08), (2.2, 23.8, 0.08), (1.2, 22.9, 0.08)], FERRY)
# bollards with rope coils
for x, y in ((4.6, 0.8), (-4.6, 0.8), (2.4, 28.2), (-2.4, 28.2)):
    cyl(0.24, 0.55, (x, y, 0.3), H["dark"], parent=FERRY)
    cyl(0.32, 0.08, (x, y, 0.6), H["dark"], parent=FERRY)
    ring(0.5, 0.07, (x + 0.2, y - 0.7, 0.08), H["mid"], parent=FERRY)
# superstructure with window rows, funnel and mast
box((11.6, 15, 6.9), (0, -8.5, 3.45), H["wall"], parent=FERRY, bevel=0.15)
for z in (2.4, 5.0):
    for x in range(-5, 6, 2):
        box((1.1, 0.06, 0.8), (x, -0.98, z), H["dark"], parent=FERRY)
cyl(0.9, 3.0, (0, -13, 8.4), H["mid"], parent=FERRY)
cyl(0.08, 3.5, (0, -4.5, 11.3), H["mid"], parent=FERRY)

# The wheelhouse in its own dark materials: the first frames take the blockout's light structure with them (a noisy
# start keeps values), so the room is low-key like the film, bright only at the stormy windows and under the lamp.
WH_MATS = {"inside": mat("wh_floor", (0.06, 0.065, 0.07)), "wall": mat("wh_wall", (0.13, 0.14, 0.15)),
           "mid": mat("wh_console", (0.16, 0.17, 0.18)), "dark": mat("wh_dark", (0.04, 0.04, 0.045))}

# ---- the wheelhouse ------------------------------------------------------------------------------------------------
WH = empty("WHEELHOUSE", (0, 0, 7.0), parent=FERRY)    # floor level
box((9.0, 5.2, 0.12), (0, -3.6, 0), WH_MATS["inside"], parent=WH)
box((9.2, 5.6, 0.18), (0, -3.6, 2.65), WH_MATS["wall"], parent=WH)         # roof
box((9.0, 0.15, 2.6), (0, -6.2, 1.3), WH_MATS["inside"], parent=WH)        # back wall
# front: solid below, five slanted panes, header
FRONT = empty("FRONT", (0, -1.0, 0), rot=(-12, 0, 0), parent=WH)
box((9.0, 0.15, 1.1), (0, 0, 0.55), WH_MATS["wall"], parent=FRONT)
box((9.0, 0.15, 0.3), (0, 0, 2.45), WH_MATS["wall"], parent=FRONT)
for i in range(6):
    box((0.12, 0.17, 1.2), (-4.4 + i * 1.76, 0, 1.7), WH_MATS["wall"], parent=FRONT)
for i in range(5):
    box((1.64, 0.02, 1.2), (-3.52 + i * 1.76, 0, 1.7), GLASS, parent=FRONT)
# sides: solid below, two panes each, header
for side in (-1, 1):
    box((0.15, 5.2, 1.1), (side * 4.5, -3.6, 0.55), WH_MATS["wall"], parent=WH)
    box((0.15, 5.2, 0.3), (side * 4.5, -3.6, 2.45), WH_MATS["wall"], parent=WH)
    for y in (-1.2, -3.6, -6.0):
        box((0.17, 0.12, 1.2), (side * 4.5, y, 1.7), WH_MATS["wall"], parent=WH)
    for y in (-2.4, -4.8):
        box((0.02, 2.3, 1.2), (side * 4.5, y, 1.7), GLASS, parent=WH)
# console under the front windows, screens, wheel on its pedestal, chair
box((6.0, 0.7, 1.0), (0, -1.65, 0.5), WH_MATS["mid"], parent=WH, bevel=0.04)
box((6.0, 0.8, 0.06), (0, -1.6, 1.02), WH_MATS["inside"], parent=WH)
for x in (0.9, 1.8, -1.8):
    box((0.55, 0.05, 0.4), (x, -1.4, 1.25), WH_MATS["dark"], rot=(-20, 0, 0), parent=WH)
cyl(0.09, 0.9, (0, -2.55, 0.45), WH_MATS["dark"], parent=WH)
WHEEL = empty("wheel", (0, -2.62, 1.0), rot=(70, 0, 0), parent=WH)
ring(0.34, 0.035, (0, 0, 0), WH_MATS["mid"], parent=WHEEL)
for a in range(0, 360, 45):
    cyl(0.018, 0.46, (math.cos(rad(a)) * 0.2, math.sin(rad(a)) * 0.2, 0), WH_MATS["mid"], rot=(0, 90, a), parent=WHEEL)
box((0.6, 0.6, 0.5), (1.6, -4.6, 0.45), WH_MATS["dark"], parent=WH)
box((0.6, 0.12, 0.7), (1.6, -4.95, 0.95), WH_MATS["dark"], parent=WH)
# the one chart lamp: a black desk lamp on a two-part arm at the left of the console, shade toward the helm
LAMP = empty("chart_lamp", (-0.85, -1.6, 1.05), parent=WH)
cyl(0.09, 0.04, (0, 0, 0.02), H["dark"], parent=LAMP)
cyl(0.015, 0.38, (0, -0.06, 0.2), H["dark"], rot=(-20, 0, 0), parent=LAMP)
cyl(0.015, 0.36, (0.05, -0.27, 0.42), H["dark"], rot=(-60, 0, 15), parent=LAMP)
SHADE = empty("lamp_shade", (0.1, -0.45, 0.48), rot=(-140, 0, 15), parent=LAMP)
cyl(0.07, 0.24, (0, 0, 0.06), H["dark"], r2=0.18, rot=(180, 0, 0), parent=SHADE)
ball(0.045, (0, 0, -0.03), WARM, parent=SHADE)
bulb = bpy.data.lights.new("chart_lamp", "SPOT")
bulb.energy, bulb.color, bulb.spot_size = 70, (1.0, 0.72, 0.4), rad(80)
lo = bpy.data.objects.new("chart_lamp_light", bulb)
scene.collection.objects.link(lo)
lo.parent, lo.location, lo.rotation_euler = SHADE, (0, 0, -0.05), Euler((0, 0, 0))

win = bpy.data.lights.new("window_light", "AREA")
win.energy, win.size, win.color = 2500, 9.0, (0.75, 0.85, 1.0)
wo = bpy.data.objects.new("window_light", win)
scene.collection.objects.link(wo)
wo.parent, wo.location, wo.rotation_euler = WH, (0, 7.0, 4.5), Euler((rad(-68), 0, 0))

# ---- characters ----------------------------------------------------------------------------------------------------
INGRID = {"coat": mat("ingrid_coat", (0.05, 0.07, 0.16)), "top": mat("ingrid_rollneck", (0.85, 0.80, 0.68)),
          "skin": mat("ingrid_skin", (0.72, 0.50, 0.42)), "hair": mat("ingrid_hair", (0.55, 0.55, 0.56)),
          "legs": mat("ingrid_trousers", (0.15, 0.15, 0.16)), "feet": mat("ingrid_boots", (0.04, 0.04, 0.04)),
          "skirt": True, "cap": None}
JONAS = {"coat": mat("jonas_jacket", (0.80, 0.56, 0.08)), "top": mat("jonas_fleece", (0.10, 0.22, 0.14)),
         "skin": mat("jonas_skin", (0.86, 0.66, 0.56)), "hair": mat("jonas_hair", (0.62, 0.50, 0.30)),
         "legs": mat("jonas_trousers", (0.12, 0.13, 0.15)), "feet": mat("jonas_boots", (0.05, 0.05, 0.05)),
         "skirt": False, "cap": mat("jonas_beanie", (0.22, 0.23, 0.24))}


def limb(parent, length, r, material, end_material=None, end_r=None, end_name=None):
    """A limb hanging down local -Z from its pivot, with a ball at the end (hand or knee)."""
    cyl(r, length, (0, 0, -length / 2), material, parent=parent, verts=12)
    if end_material:
        ball(end_r or r * 1.1, (0, 0, -length), end_material, parent=parent, name=end_name)


def person(name, look, height, loc, yaw, pose, parent):
    """An articulated figure facing local +Y. pose: lean (forward degrees), head (up degrees, + looks up), head_turn,
    arms {"l"|"r": (forward, out, elbow)}, legs "stand" | "kneel" | "run"."""
    s = height / 1.75
    root = empty(name, loc, (0, 0, yaw), parent)
    legs = pose.get("legs", "stand")
    hip_z = {"stand": 0.93, "run": 0.88, "kneel": 0.52}[legs] * s
    hips = empty(name + "_hips", (0, 0, hip_z), (-pose.get("lean", 0), 0, 0), root)
    # legs hang from the root at hip height, so leaning the torso does not swing them
    leg_pose = {"stand": {"l": (0, 0), "r": (0, 0)}, "run": {"l": (35, -40), "r": (-25, -15)},
                "kneel": {"l": (85, -88), "r": (-5, -95)}}[legs]
    for side, x in (("l", -0.1), ("r", 0.1)):
        hp, kn = leg_pose[side]
        hip = empty(name + "_hip_" + side, (x * s, 0, hip_z), (hp, 0, 0), root)
        limb(hip, 0.45 * s, 0.075 * s, look["legs"])
        knee = empty(name + "_knee_" + side, (0, 0, -0.45 * s), (kn, 0, 0), hip)
        limb(knee, 0.44 * s, 0.065 * s, look["legs"])
        box((0.11 * s, 0.26 * s, 0.09 * s), (0, 0.07 * s, -0.47 * s), look["feet"], parent=knee)
    # torso, coat skirt, roll neck
    cyl(0.18 * s, 0.6 * s, (0, 0, 0.3 * s), look["coat"], parent=hips, r2=0.21 * s, rot=(180, 0, 0))
    if look["skirt"]:
        cyl(0.19 * s, 0.42 * s, (0, 0, -0.18 * s), look["coat"], parent=hips, r2=0.25 * s)
    cyl(0.075 * s, 0.12 * s, (0, 0, 0.64 * s), look["top"], parent=hips)
    head = empty(name + "_head", (0, 0, 0.7 * s), (pose.get("head", 0), 0, pose.get("head_turn", 0)), hips)
    ball(0.105 * s, (0, 0.01 * s, 0.12 * s), look["skin"], scale=(0.9, 1.0, 1.18), parent=head, name=name + "_face")
    ball(0.025 * s, (0, 0.115 * s, 0.11 * s), look["skin"], parent=head)           # nose: where the face points
    ball(0.11 * s, (0, -0.02 * s, 0.17 * s), look["cap"] or look["hair"], scale=(0.95, 1.0, 0.8), parent=head)
    ball(0.105 * s, (0, -0.035 * s, 0.1 * s), look["hair"], scale=(0.92, 0.75, 1.05), parent=head)   # the back of the head
    for side, x in (("l", -1), ("r", 1)):
        fwd, out, elbow = pose.get("arms", {}).get(side, (5, 8, 10))
        sh = empty(name + "_shoulder_" + side, (x * 0.22 * s, 0, 0.56 * s), (fwd, x * -out, 0), hips)
        limb(sh, 0.3 * s, 0.055 * s, look["coat"])
        el = empty(name + "_elbow_" + side, (0, 0, -0.3 * s), (elbow, 0, 0), sh)
        limb(el, 0.27 * s, 0.05 * s, look["coat"], look["skin"], 0.05 * s, name + "_hand_" + side)
    return root


POSES = {
    "ingrid_wheel": (INGRID, 1.70, (0, -3.25, 0), 0, {"lean": 8, "head": 0, "arms": {"l": (58, 12, 38), "r": (58, 12, 38)}}),
    "ingrid_window": (INGRID, 1.70, (0.15, -2.05, 0), 0, {"lean": 22, "head": -32, "arms": {"l": (62, 18, 50), "r": (62, 18, 50)}}),
    "jonas_run": (JONAS, 1.82, (1.8, 17.0, 0), 5, {"lean": 30, "head": 18, "legs": "run", "arms": {"l": (-35, 12, 40), "r": (55, 12, 35)}}),
    "jonas_kneel": (JONAS, 1.82, (3.0, 24.9, 0), 160, {"lean": 38, "head": -18, "legs": "kneel", "arms": {"l": (70, 8, 15), "r": (70, 8, 15)}}),
    "jonas_shout": (JONAS, 1.82, (2.9, 24.6, 0), 185, {"lean": -4, "head": 32, "arms": {"l": (25, 15, 20), "r": (55, 10, 10)}}),
    "jonas_lookup": (JONAS, 1.82, (2.9, 24.6, 0), 175, {"lean": -2, "head": 38, "head_turn": 10, "arms": {"l": (20, 12, 25), "r": (45, 10, 15)}}),
    "jonas_armup": (JONAS, 1.82, (2.8, 23.8, 0), 182, {"lean": -3, "head": 25, "arms": {"l": (12, 12, 10), "r": (172, -8, 5)}}),
    "jonas_overboard": (JONAS, 1.82, (5.25, 21.5, 0.15), -90, {"lean": 62, "head": -25, "legs": "run", "arms": {"l": (95, 35, 30), "r": (-70, 30, 20)}}),
}
FIGURES = {}
for key, (look, h, loc, yaw, pose) in POSES.items():
    holder = WH if key.startswith("ingrid") else FERRY
    FIGURES[key] = person(key, look, h, loc, yaw, pose, holder)


def descendants(o):
    out = [o]
    for c in o.children:
        out += descendants(c)
    return out


def show_only(keys):
    for key, root in FIGURES.items():
        for o in descendants(root):
            o.hide_render = key not in keys

# ---- water, fjord, shore, harbour ----------------------------------------------------------------------------------
bpy.ops.mesh.primitive_plane_add(size=1)
sea = place(obj_of(), (0, 300, -2.05), scale=(1600, 2600, 1), material=WATER, name="sea_far")
bpy.ops.mesh.primitive_plane_add(size=1)
ocean = place(obj_of(), (0, 0, -2.0), material=WATER, name="ocean")
mod = ocean.modifiers.new("ocean", "OCEAN")
mod.resolution, mod.spatial_size, mod.wave_scale, mod.choppiness, mod.wind_velocity = 14, 160, 3.2, 1.4, 24
mod.repeat_x = mod.repeat_y = 2
mod.use_foam, mod.foam_coverage = True, 0.3
ocean.parent = FERRY


def mountain(loc, r, h, snow=True):
    bpy.ops.mesh.primitive_cone_add(radius1=r, depth=h, vertices=9)
    m = place(obj_of(), (loc[0], loc[1], h / 2 - 3), (0, 0, loc[2] if len(loc) > 2 else 0), material=GREY["rock"])
    if snow:
        bpy.ops.mesh.primitive_cone_add(radius1=r * 0.32, depth=h * 0.32, vertices=9)
        place(obj_of(), (loc[0], loc[1], h - h * 0.16 - 3 + 0.5), (0, 0, loc[2] if len(loc) > 2 else 0), material=GREY["snow"])
    return m


for y in range(-300, 1300, 170):
    mountain((-260 - (y % 3) * 25, y, y % 40), 150, 380 + (y % 5) * 40)
    mountain((260 + (y % 4) * 20, y + 80, y % 30), 150, 360 + (y % 7) * 30)
# the rocky shore the ferry drifts toward (seen from the wheelhouse), a headland before the landing
for i, (x, y, r) in enumerate(((48, 35, 12), (58, 60, 18), (52, 88, 10), (70, 110, 25))):
    bpy.ops.mesh.primitive_ico_sphere_add(radius=r, subdivisions=2)
    place(obj_of(), (x, y, -2), (i * 20, i * 30, 0), (1.3, 1.0, 0.55), GREY["rock"])
for x, y, r in ((-70, 760, 60), (-120, 820, 80)):
    bpy.ops.mesh.primitive_ico_sphere_add(radius=r, subdivisions=2)
    place(obj_of(), (x, y, -6), (0, 0, 0), (1.4, 1.0, 0.45), GREY["rock"])
# landing village: a few wooden houses with lit windows, a concrete quay
for i, (x, y) in enumerate(((95, 985), (110, 1000), (125, 980), (102, 1015), (135, 1010), (118, 1030))):
    box((7, 9, 5), (x, y, 1.5), GREY["house"], rot=(0, 0, 10 * i))
    box((1.2, 0.1, 1.0), (x, y - 4.6, 1.5), WARM, rot=(0, 0, 10 * i))
    box((7.6, 9.6, 0.6), (x, y, 4.5), GREY["dark"], rot=(0, 30, 10 * i))
box((8, 40, 2.5), (72, 960, -0.8), GREY["mid"])

sun = bpy.data.lights.new("overcast", "SUN")
sun.energy, sun.angle, sun.color = 3.0, rad(25), (0.78, 0.86, 1.0)
so = bpy.data.objects.new("overcast", sun)
scene.collection.objects.link(so)
so.rotation_euler = Euler((rad(55), 0, rad(30)))

# the wave that buries Jonas: a breaking mass of white water over the starboard bulwark near the bow
WAVE = empty("wave", parent=FERRY)
for i, (x, y, z, r, sx, sy, sz) in enumerate(((5.2, 25.2, 1.6, 1.9, 1.4, 1.6, 1.0), (3.6, 25.6, 0.9, 1.6, 1.3, 1.3, 0.7),
                                              (7.4, 24.6, 2.6, 2.4, 1.0, 1.7, 1.2), (2.4, 25.0, 0.4, 1.2, 1.4, 1.2, 0.4))):
    ball(r, (x, y, z), FOAM, scale=(sx, sy, sz), parent=WAVE)
# the rocky shore close ahead to starboard, where the ferry nearly runs aground
NEAR = empty("near_rocks", parent=FERRY)
for i, (x, y, r) in enumerate(((16, 48, 9), (22, 62, 13), (12, 75, 8), (28, 40, 11), (9, 58, 5))):
    bpy.ops.mesh.primitive_ico_sphere_add(radius=r, subdivisions=2)
    place(obj_of(), (x, y, -1.5), (i * 25, i * 40, 0), (1.2, 1.0, 0.75), GREY["rock"], parent=NEAR)
    ball(r * 0.9, (x - r * 0.6, y - r * 0.5, -1.2), FOAM, scale=(1.3, 0.6, 0.25), parent=NEAR)   # surf at its foot


WARM_FACE = bpy.data.lights.new("warm_on_jonas", "SPOT")
WARM_FACE.energy, WARM_FACE.color, WARM_FACE.spot_size = 180, (1.0, 0.7, 0.4), rad(35)
WF = bpy.data.objects.new("warm_on_jonas", WARM_FACE)
scene.collection.objects.link(WF)
WF.parent, WF.location = FERRY, (5.3, 22.0, 2.2)
t = WF.constraints.new("TRACK_TO")
t.target, t.track_axis, t.up_axis = bpy.data.objects["jonas_armup_face"], "TRACK_NEGATIVE_Z", "UP_Y"


def show_props(props):
    WF.hide_render = "warm" not in props
    for root, key in ((WAVE, "wave"), (NEAR, "rocks")):
        for o in descendants(root):
            o.hide_render = key not in props

# ---- cameras -------------------------------------------------------------------------------------------------------
# name: (ferry position, ferry yaw, camera parent ("ferry" moves with the ship), camera, target, lens, figures, ocean)
SHOTS = {
    "SH010": ((0, 0, 0), 8, 0, None, (-190, -170, 115), (0, 25, 0), 24, [], True, {"rocks"}),
    "SH020": ((0, 0, 0), 0, 0, "wh", (0.8, -5.0, 1.8), "lamp_shade", 85, ["ingrid_wheel"], True, set()),
    "SH030": ((0, 0, 0), 0, 0, "wh", (-3.6, -2.4, 1.5), (0.2, -3.0, 1.45), 50, ["ingrid_wheel"], True, {"rocks"}),
    "SH032": ((0, 0, 0), 0, 0, "wh", (0.3, -2.0, 1.95), (0.2, 27.0, -6.6), 40, ["ingrid_wheel"], True, set()),
    "SH035": ((0, 0, 0), 0, 0, "wh", (0.05, 0.4, 1.55), "ingrid_wheel_face", 85, ["ingrid_wheel"], True, set()),
    "SH050": ((0, 0, 0), 0, 0, "ferry", (5.1, -0.4, 0.7), (0.5, 30.0, 2.2), 28, ["jonas_run"], True, set()),
    "SH060": ((0, 0, 0), 0, 0, "ferry", (2.3, 24.2, 0.28), (3.4, 26.4, 0.1), 50, [], True, set()),
    "SH065": ((0, 0, 0), 0, 0, "ferry", ("jonas_kneel_hand_r", (-0.25, -0.95, 0.3)), "jonas_kneel_hand_r", 85, ["jonas_kneel"], True, set()),
    "SH066": ((0, 0, 0), 0, 0, "ferry", (-1.5, 16.5, 1.4), (3.6, 25.3, 0.9), 35, ["jonas_kneel"], True, {"wave"}),
    "SH067": ((0, 0, 0), 0, 0, "wh", (0.7, 0.3, 1.3), "ingrid_window_face", 85, ["ingrid_window"], True, set()),
    "SH068": ((0, 0, 0), 0, 0, "wh", (-0.3, -3.6, 1.75), (14.0, 55.0, -6.0), 35, ["ingrid_wheel"], True, {"rocks"}),
    "SH040": ((0, 0, 0), 0, 0, "wh", (1.15, -2.0, 1.35), "ingrid_wheel_hand_r", 85, ["ingrid_wheel"], True, set()),
    "SH069": ((0, 0, 0), -22, 11, None, (34, 70, 6), (2, 18, 3), 28, [], True, {"rocks"}),
    "SH071": ((0, 0, 0), 0, 11, "ferry", (1.2, 17.8, 1.1), "jonas_overboard_face", 28, ["jonas_overboard"], True, set()),
    "SH075": ((0, 0, 0), 0, 0, "ferry", (3.7, 26.6, 1.25), (0.0, -1.0, 8.6), 35, ["jonas_lookup", "ingrid_window"], True, set()),
    # the whole bridge, empty, from its back corner: the one wheelhouse every interior shot is drawn from
    "WH_MASTER": ((0, 0, 0), 0, 0, "wh", (-3.9, -5.8, 2.3), (0.6, -1.2, 1.2), 18, [], True, {"rocks"}),
    "SH078": ((0, 0, 0), 0, 0, "wh", (0.55, -2.55, 2.1), "jonas_kneel_face", 40, ["ingrid_window", "jonas_kneel"], True, set()),
    "SH080": ((0, 0, 0), 0, 0, "ferry", (1.2, 29.2, 0.6), (0.0, 0.0, 6.5), 35, ["jonas_armup"], True, {"warm"}),
    "SH090": ((0, 680, 0), -10, 0, None, (40, 820, 1.6), (0, 680, 3), 24, [], True, set()),
    "SH095": ((58, 945, 0), 180, 0, None, (-60, 860, 70), (80, 985, 0), 24, [], False, set()),
}


def camera(name, parent, loc, target, lens):
    c = bpy.data.cameras.new(name)
    c.lens, c.sensor_width = lens, 36
    co = bpy.data.objects.new(name, c)
    scene.collection.objects.link(co)
    if isinstance(loc, tuple) and loc and isinstance(loc[0], str):   # (part, offset): a camera placed from a figure's part
        bpy.context.view_layer.update()
        loc, parent = tuple(bpy.data.objects[loc[0]].matrix_world.translation + Vector(loc[1])), None
    if isinstance(target, str):          # a figure's part: "jonas_kneel_hand_r", "ingrid_wheel_face"
        bpy.context.view_layer.update()
        aim = empty(name + "_aim", bpy.data.objects[target].matrix_world.translation.copy())
    else:
        aim = empty(name + "_aim", target)
        if parent is not None:
            aim.parent = parent
    if parent is not None:
        co.parent = parent
    co.location = loc
    t = co.constraints.new("TRACK_TO")
    t.target, t.track_axis, t.up_axis = aim, "TRACK_NEGATIVE_Z", "UP_Y"
    return co


made = []
for name, (fpos, fyaw, roll, holder, loc, target, lens, figures, rough, props) in SHOTS.items():
    if ONLY and name not in ONLY:
        continue
    FERRY.location, FERRY.rotation_euler = fpos, Euler((0, rad(roll), rad(fyaw)))   # roll: the ship heels to starboard
    show_props(props)
    parent = {"wh": WH, "ferry": FERRY, None: None}[holder]
    cam = camera("cam_" + name, parent, loc, target, lens)
    show_only(set(figures))
    ocean.hide_render = not rough
    bg.inputs[1].default_value = 0.22 if holder == "wh" else 0.6
    scene.camera = cam
    bpy.context.view_layer.update()
    scene.render.filepath = os.path.join(OUT, name + ".png")
    bpy.ops.render.render(write_still=True)
    # The shot as facts, for a prompt without the picture (experiment C): camera height, lens, tilt, and where each
    # visible figure and key object sits in the frame (thirds) and how near it is.
    from bpy_extras.object_utils import world_to_camera_view
    cam_w = cam.matrix_world
    fwd = cam_w.to_quaternion() @ Vector((0, 0, -1))
    facts = {"lens": lens, "camera_height": round(cam_w.translation.z - (FERRY.location.z if holder else 0) - (7.0 if holder == "wh" else 0), 2),
             "tilt": round(math.degrees(math.asin(max(-1, min(1, fwd.z)))), 1), "things": []}
    keys = [k + "_face" for k in figures] + ["lamp_shade", "wheel", "bow_ramp"]
    for k in keys:
        o = bpy.data.objects.get(k)
        if o is None:
            continue
        p3 = o.matrix_world.translation
        v = world_to_camera_view(scene, cam, p3)
        if 0 <= v.x <= 1 and 0 <= v.y <= 1 and v.z > 0:
            facts["things"].append({"name": k, "x": round(v.x, 2), "y": round(v.y, 2), "distance": round(v.z, 1)})
    import json as _json
    open(os.path.join(OUT, name + ".json"), "w").write(_json.dumps(facts, indent=1))
    made.append(name)
    print("rendered", name, flush=True)

FERRY.location, FERRY.rotation_euler = (0, 0, 0), Euler((0, 0, 0))
show_only(set(FIGURES))
show_props({"rocks"})
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "last_crossing_blockout.blend"))
print("done", made)
