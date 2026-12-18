"""Fixture only: builds a test figure out of simple shapes, each part in its own collection, so run-fixtures.mjs can
prove the gates. It is never a reference and never a character of a game.

  blender --background --factory-startup --python figure.py -- --out FILE.blend [--variant NAME]

The finished variants are cut fine (C10 counts vertices); the blockout is a few rough shapes.
Variants: full (the default), blockout (rough grey shapes, no face), bighead, nobun, redhair, horn, stuckeyes.
The face of every variant but stuckeyes is drawn on the head: thin shapes shrinkwrapped onto its surface, the way the
skill tells a face to be made. stuckeyes glues balls onto the face instead, which the side views must refuse.
"""
import math
import sys

import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
out = argv[argv.index("--out") + 1]
variant = argv[argv.index("--variant") + 1] if "--variant" in argv else "full"
rough = variant == "blockout"
seg = 10 if rough else 48

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
cols = {}
for name in ("Head", "Hair", "Body", "Arms", "Legs"):
    c = bpy.data.collections.new(name)
    scene.collection.children.link(c)
    cols[name] = c
mats = {}


def mat(hexstr):
    if rough:
        hexstr = "#b4b4b4"
    if hexstr in mats:
        return mats[hexstr]
    h = hexstr.lstrip("#")
    lin = [(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4) for v in (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))]
    m = bpy.data.materials.new(hexstr)
    m.use_nodes = True
    m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*lin, 1)
    mats[hexstr] = m
    return m


def put(obj, part, colour):
    for c in obj.users_collection:
        c.objects.unlink(obj)
    cols[part].objects.link(obj)
    obj.data.materials.append(mat(colour))
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.shade_smooth()
    return obj


def sphere(part, colour, loc, r, scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=max(6, seg // 2), radius=r, location=loc)
    o = bpy.context.active_object
    o.scale = scale
    return put(o, part, colour)


def cylinder(part, colour, loc, r, depth, rot=(0, 0, 0), r2=None):
    if r2 is None:
        bpy.ops.mesh.primitive_cylinder_add(vertices=seg, radius=r, depth=depth, location=loc, rotation=rot)
    else:
        bpy.ops.mesh.primitive_cone_add(vertices=seg, radius1=r, radius2=r2, depth=depth, location=loc, rotation=rot)
    return put(bpy.context.active_object, part, colour)


SKIN, HAIR, DRESS, SLEEVE, LEG, BOOT, EYE = "#f6d5c3", "#5fd3c6", "#f4efd6", "#9ad8e8", "#2b3a6b", "#4cc9b0", "#3a2418"
if variant == "redhair":
    HAIR = "#d04a4a"
head_r = 0.42 * (1.25 if variant == "bighead" else 1.0)

for x in (-0.14, 0.14):
    cylinder("Legs", BOOT, (x, 0, 0.1), 0.13, 0.2)
    cylinder("Legs", LEG, (x, 0, 0.33), 0.09, 0.3)
cylinder("Body", DRESS, (0, 0, 0.75), 0.46, 0.62, r2=0.2)
for side in (-1, 1):
    cylinder("Arms", SLEEVE, (side * 0.33, 0, 0.86), 0.07, 0.42, rot=(0, side * math.radians(28), 0))
    sphere("Arms", SKIN, (side * 0.44, 0, 0.66), 0.09)
head = sphere("Head", SKIN, (0, 0, 1.42), head_r)


def drawn(colour, x, z, w, h, lift):
    """A mark drawn on the face: a flat ellipse, shrinkwrapped onto the head and lifted a hair above it."""
    bpy.ops.mesh.primitive_circle_add(vertices=40, radius=1, fill_type="TRIFAN", location=(x, -head_r - 0.3, z), rotation=(math.radians(90), 0, 0))
    o = bpy.context.active_object
    o.scale = (w, h, 1)
    put(o, "Head", colour)
    m = o.modifiers.new("onto the face", "SHRINKWRAP")
    m.target, m.wrap_method, m.offset = head, "PROJECT", lift
    m.use_project_z, m.use_negative_direction, m.use_positive_direction = True, True, False  # straight back onto the face
    bpy.ops.object.modifier_apply(modifier=m.name)
    return o


if variant == "stuckeyes":
    for side in (-1, 1):
        sphere("Head", EYE, (side * 0.15, -0.38, 1.40), 0.075, (1, 0.8, 1.25))
        sphere("Head", "#ffffff", (side * 0.13, -0.44, 1.44), 0.03)
    sphere("Head", EYE, (0, -0.42, 1.27), 0.035, (1.6, 0.8, 0.7))
elif not rough:
    for side in (-1, 1):
        drawn(EYE, side * 0.15, 1.40, 0.065, 0.09, 0.006)
        drawn("#ffffff", side * 0.13, 1.44, 0.022, 0.022, 0.009)
    drawn(EYE, 0, 1.27, 0.045, 0.016, 0.002)  # the mouth: a mark on the face, inside its outline from the side too
sphere("Hair", HAIR, (0, 0.06, 1.52), 0.45, (1, 1, 0.95))
for side in (-1, 1):
    if variant == "nobun" and side == 1:
        continue
    sphere("Hair", HAIR, (side * 0.34, 0.08, 1.86), 0.17)
if variant == "horn":
    cylinder("Hair", HAIR, (0, -0.05, 2.02), 0.08, 0.3, r2=0.0)

# a finished model is cut fine, the way an artist's mesh is, so the gate's count of vertices (C10) sees a modelled
# part; the shapes stay exactly as they are. The blockout stays a few rough shapes.
if not rough:
    import bmesh
    for o in bpy.data.objects:
        if o.type == "MESH":
            bm = bmesh.new()
            bm.from_mesh(o.data)
            bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=4, use_grid_fill=True)
            bm.to_mesh(o.data)
            bm.free()

bpy.ops.wm.save_as_mainfile(filepath=out)
print(f"FIGURE {variant} {out}")
