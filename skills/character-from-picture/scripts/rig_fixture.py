"""Fixture only: a plain figure of one skinned tube body, to prove rig_check.py refuses what it says.
Never a character, a reference or a sample for a game.

  blender -b --factory-startup --python-exit-code 1 --python rig_fixture.py -- CASE OUT_DIR
"""
import math
import os
import sys

import bpy
from mathutils import Vector

case, out = sys.argv[sys.argv.index("--") + 1:][:2]
os.makedirs(out, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 24

BONES = {  # name: head, tail, parent, radius
    "hips": ((0, 0, .85), (0, 0, 1.0), None, .15), "spine": ((0, 0, 1.0), (0, 0, 1.4), "hips", .15),
    "head": ((0, 0, 1.45), (0, 0, 1.8), "spine", .13),
}
for s, x in (("L", 1), ("R", -1)):
    BONES[f"upper_arm.{s}"] = ((x * .2, 0, 1.36), (x * .48, 0, 1.36), "spine", .05)
    BONES[f"forearm.{s}"] = ((x * .48, 0, 1.36), (x * .76, 0, 1.36), f"upper_arm.{s}", .045)
    BONES[f"thigh.{s}"] = ((x * .09, 0, .85), (x * .09, 0, .45), "hips", .075)
    BONES[f"shin.{s}"] = ((x * .09, 0, .45), (x * .09, 0, .04), f"thigh.{s}", .06)

arm = bpy.data.objects.new("rig", bpy.data.armatures.new("rig"))
scene.collection.objects.link(arm)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode="EDIT")
for n, (h, t, p, _) in BONES.items():
    b = arm.data.edit_bones.new(n)
    b.head, b.tail = h, t
    if p:
        b.parent = arm.data.edit_bones[p]
bpy.ops.object.mode_set(mode="OBJECT")


def tube(name, chain):
    """One tube along a chain of bones. Weights cross over softly at each joint."""
    pts, verts, faces, weights = [], [], [], []
    for b in chain:
        h, t, _, r = BONES[b]
        n = 12
        for i in range(n + (b == chain[-1])):
            f = i / n
            w = {b: 1.0}
            k = chain.index(b)
            if f < .25 and k:
                w = {b: .5 + 2 * f, chain[k - 1]: .5 - 2 * f}
            elif f > .75 and k + 1 < len(chain):
                w = {b: 1 - 2 * (f - .75), chain[k + 1]: 2 * (f - .75)}
            pts.append((Vector(h).lerp(Vector(t), f), r, w))
    d = (pts[-1][0] - pts[0][0]).normalized()
    u = d.orthogonal().normalized()
    v = d.cross(u)
    for p, r, w in pts:
        for i in range(12):
            a = math.tau * i / 12
            verts.append(p + (u * math.cos(a) + v * math.sin(a)) * r)
            weights.append(w)
    for j in range(len(pts) - 1):
        for i in range(12):
            faces.append((j * 12 + i, j * 12 + (i + 1) % 12, j * 12 + 12 + (i + 1) % 12, j * 12 + 12 + i))
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    for i, w in enumerate(weights):
        for bone, x in w.items():
            if x > 1e-6:
                (ob.vertex_groups.get(bone) or ob.vertex_groups.new(name=bone)).add([i], x, "REPLACE")
    ob.parent = arm
    ob.modifiers.new("Armature", "ARMATURE").object = arm
    return ob


parts = {"trunk": tube("trunk", ["hips", "spine", "head"])}
for s in "LR":
    parts[f"arm{s}"] = tube(f"arm{s}", [f"upper_arm.{s}", f"forearm.{s}"])
    parts[f"leg{s}"] = tube(f"leg{s}", [f"thigh.{s}", f"shin.{s}"])


def clip(name, broken=None):
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    arm.animation_data_create().action = act
    for f in range(0, 25):
        t = f / 24
        for s, x in (("L", 1), ("R", -1)):
            for bone, size in ((f"thigh.{s}", 28), (f"upper_arm.{s}", 18)):
                pb = arm.pose.bones[bone]
                pb.rotation_mode = "XYZ"
                a = math.sin(math.tau * t) * size * x
                if broken == "pop":
                    a = math.sin(math.tau * t * .8) * size * x
                if broken == "hitch":
                    a = abs(math.sin(math.pi * t)) ** 1.0 * size * 1.8 * x
                pb.rotation_euler = (math.radians(a), 0, 0)
                pb.keyframe_insert("rotation_euler", frame=f)
    return act


def rebind(ob, ids, groups):
    for g in ob.vertex_groups:
        g.remove(ids)
    for bone, w in groups.items():
        (ob.vertex_groups.get(bone) or ob.vertex_groups.new(name=bone)).add(ids, w, "REPLACE")


arm_l = parts["armL"]
if case == "unweighted":
    rebind(arm_l, list(range(40, 52)), {})
elif case == "influences":
    rebind(parts["trunk"], [30], {"hips": .2, "spine": .2, "head": .2, "thigh.L": .2, "thigh.R": .2})
elif case == "unnormal":
    rebind(arm_l, [5, 6, 7], {"upper_arm.L": .5})
elif case == "spike":
    rebind(arm_l, [290, 291], {"shin.R": 1})
elif case == "tear":
    bpy.context.view_layer.objects.active = arm_l
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(arm_l.data)
    bm.verts.ensure_lookup_table()
    ring = {i for i in range(144, 156)}
    edges = [e for e in bm.edges if {v.index for v in e.verts} <= ring]
    bmesh.ops.split_edges(bm, edges=edges)
    bm.to_mesh(arm_l.data)
    bm.free()
    hard = [v.index for v in arm_l.data.vertices]
    faces = {v: [] for v in hard}
    for p in arm_l.data.polygons:
        for v in p.vertices:
            faces[v].append(p.center.x)
    rebind(arm_l, [v for v in hard if faces[v] and max(faces[v]) < .48], {"upper_arm.L": 1})
    rebind(arm_l, [v for v in hard if faces[v] and max(faces[v]) >= .48], {"upper_arm.R": .0001, "forearm.L": .9999})
    for v in arm_l.data.vertices:  # a wrong side: the lower half follows the other arm a little
        if max(faces[v.index]) >= .48:
            rebind(arm_l, [v.index], {"forearm.L": .8, "spine": .2})
elif case == "still":
    rebind(arm_l, list(range(len(arm_l.data.vertices))), {"spine": 1})
elif case == "loose":
    arm_l.modifiers.clear()
    arm_l.parent = None
elif case == "scale":
    arm.scale = (1.4, 1.4, 1.4)
elif case == "bones":
    arm.data.bones["forearm.L"].name = "Bone.007"

if case == "skeleton":
    bpy.data.objects.remove(arm)
else:
    clip("Walk", case if case in ("pop", "hitch") else None)
    clip("Wave")
    arm.animation_data.action = None
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(os.path.abspath(out), "model.blend"))
if case in ("good", "glb-clip", "glb-size", "glb-move"):
    if case == "glb-clip":
        bpy.data.actions.remove(bpy.data.actions["Wave"])
    if case == "glb-size":
        for v in parts["trunk"].data.vertices:
            if v.co.z > 1.7:
                v.co.z += .2
    if case == "glb-move":
        bag = bpy.data.actions["Walk"].layers[0].strips[0].channelbags[0]
        for fc in bag.fcurves:
            for k in fc.keyframe_points:
                k.co.y *= 1.5
            fc.update()
    bpy.ops.export_scene.gltf(filepath=os.path.join(os.path.abspath(out), "model.glb"), export_format="GLB", export_animations=True)
