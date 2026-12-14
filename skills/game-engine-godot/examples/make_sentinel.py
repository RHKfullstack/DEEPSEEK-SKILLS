"""An example, not a character to reuse: an armoured figure with realistic proportions (7.2 heads tall), made from nothing.
It has a skeleton with Mixamo bone names and skin weights but no clips; "clips_from" in design.json lends it those of another model.
  blender --background --factory-startup --python-exit-code 1 --python make_sentinel.py -- <out.glb> warden|reaver"""
import bpy, bmesh, math, sys
from mathutils import Matrix, Vector
out, kind = sys.argv[sys.argv.index("--") + 1:][:2]; R = kind == "reaver"; B = 1.14 if R else 1.0
bpy.ops.wm.read_factory_settings(use_empty=True)
def mat(n, c, metal, rough, glow=0):
    m = bpy.data.materials.new(n); m.use_nodes = True; p = m.node_tree.nodes["Principled BSDF"]; p.inputs["Base Color"].default_value = (*c, 1); p.inputs["Metallic"].default_value = metal; p.inputs["Roughness"].default_value = rough
    if glow: p.inputs["Emission Color"].default_value = (*c, 1); p.inputs["Emission Strength"].default_value = glow
    return m
M = {"steel": mat("steel", (0.10, 0.10, 0.115) if R else (0.50, 0.54, 0.60), 0.9, 0.42), "trim": mat("trim", (0.35, 0.05, 0.03) if R else (0.75, 0.52, 0.20), 0.9, 0.35), "suit": mat("suit", (0.05, 0.045, 0.05) if R else (0.07, 0.09, 0.14), 0.0, 0.85), "cloth": mat("cloth", (0.22, 0.02, 0.02) if R else (0.05, 0.12, 0.32), 0.0, 0.9), "eye": mat("eye", (1.0, 0.18, 0.05) if R else (0.35, 0.8, 1.0), 0.0, 0.4, 6)}
P = "mixamorig:"; V = Vector
J = {"Hips": ((0, 0, .98), None), "Spine": ((0, 0, 1.10), "Hips"), "Spine1": ((0, 0, 1.22), "Spine"), "Spine2": ((0, 0, 1.34), "Spine1"), "Neck": ((0, 0, 1.53), "Spine2"), "Head": ((0, -.01, 1.60), "Neck")}
for s, x in (("Left", 1), ("Right", -1)):
    J.update({s + "Shoulder": ((.05 * x, 0, 1.47), "Spine2"), s + "Arm": ((.19 * x, 0, 1.47), s + "Shoulder"), s + "ForeArm": ((.47 * x, .0, 1.47), s + "Arm"), s + "Hand": ((.72 * x, 0, 1.47), s + "ForeArm"),
              s + "UpLeg": ((.10 * x, 0, .93), "Hips"), s + "Leg": ((.10 * x, -.01, .50), s + "UpLeg"), s + "Foot": ((.10 * x, .01, .09), s + "Leg"), s + "ToeBase": ((.10 * x, -.13, .03), s + "Foot")})
rig = bpy.data.objects.new("Armature", bpy.data.armatures.new("Armature")); bpy.context.collection.objects.link(rig); bpy.context.view_layer.objects.active = rig; bpy.ops.object.mode_set(mode="EDIT")
for n, (h, p) in J.items():
    kids = [V(c[0]) for c in J.values() if c[1] == n]; e = rig.data.edit_bones.new(P + n); e.head = V(h); e.tail = kids[0] if len(kids) == 1 else V(h) + (V((0, -.07, 0)) if "Toe" in n else V((.1 if "Left" in n else -.1, 0, 0)) if "Hand" in n else V((0, 0, .12)))
    if p: e.parent = rig.data.edit_bones[P + p]
bpy.ops.object.mode_set(mode="OBJECT")
verts, faces, fmat, weights = [], [], [], []
def loft(a, b, rings, m, bones, seg=16, pw=2.4, front=V((0, -1, 0))):
    """A skin over rings (t, across, front-back[, shift to the front]) from a to b; bones: name, or [(t, name)...] blended near each change."""
    a, b = V(a), V(b); d = (b - a).normalized(); f = (front - d * front.dot(d)).normalized(); s = d.cross(f); base = len(verts)
    for r in rings:
        t, rx, ry = r[:3]; c = a.lerp(b, t) + f * (r[3] if len(r) > 3 else 0)
        for i in range(seg):
            q = 2 * math.pi * i / seg; cx, cy = math.cos(q), math.sin(q); k = (abs(cx) ** pw + abs(cy) ** pw) ** (-1 / pw); verts.append(c + s * (cx * k * rx) + f * (cy * k * ry))
            if isinstance(bones, str): weights.append({bones: 1})
            else:
                w = {}
                for (t0, n0), (t1, n1) in zip(bones, bones[1:]):
                    u = min(1, max(0, (t - t1 + .07) / .14)); w = {n0: 1 - u, n1: u} if not w or w.get(n0, 0) > .5 else w
                weights.append(w)
    n = len(rings)
    for i in range(n - 1):
        for j in range(seg): k = (j + 1) % seg; faces.append((base + i * seg + j, base + i * seg + k, base + (i + 1) * seg + k, base + (i + 1) * seg + j)); fmat.append(m)
    faces.append(tuple(base + j for j in reversed(range(seg)))); fmat.append(m); faces.append(tuple(base + (n - 1) * seg + j for j in range(seg))); fmat.append(m)
h = {n: V(c[0]) for n, c in J.items()}
# torso: suit, breastplate, belly plates, belt, skirt plates
loft((0, 0, .90), (0, 0, 1.54), [(0, .135, .095), (.2, .13, .09), (.4, .118, .085), (.7, .15, .10), (.9, .12, .08), (1, .06, .055)], "suit", [(0, "Hips"), (.28, "Spine"), (.5, "Spine1"), (.68, "Spine2")])
loft((0, 0, 1.24), (0, 0, 1.53), [(0, .135 * B, .10), (.12, .155 * B, .118, .008), (.5, .178 * B, .135, .016), (.8, .165 * B, .115, .008), (1, .09, .075)], "steel", "Spine2", 20, 2.8)
loft((0, 0, 1.225), (0, 0, 1.255), [(0, .138 * B, .106), (.5, .146 * B, .114), (1, .140 * B, .106)], "trim", "Spine2", 20, 2.8)
for i, z in enumerate((1.17, 1.105)): loft((0, 0, z - .035), (0, 0, z + .04), [(0, .126 * B, .098), (.6, .134 * B, .106), (1, .122 * B, .094)], "steel", ("Spine1", "Spine")[i], 20, 2.8)
loft((0, 0, 1.0), (0, 0, 1.055), [(0, .140 * B, .108), (.5, .146 * B, .114), (1, .140 * B, .108)], "trim", "Hips", 20, 2.8)
for x in (1, -1):
    S = "Left" if x > 0 else "Right"
    loft((.12 * x, -.06, 1.01), (.135 * x, -.075, .82), [(0, .062, .02), (.5, .075, .026), (.92, .06, .02), (1, .03, .01)], "steel", S + "UpLeg", 12, 3)
    loft((.16 * x, .02, 1.01), (.185 * x, .02, .84), [(0, .02, .06), (.5, .024, .075), (1, .012, .045)], "steel", S + "UpLeg", 12, 3)
    # leg
    loft(h[S + "UpLeg"], h[S + "Foot"], [(0, .082, .085), (.2, .078, .082), (.42, .058, .062), (.51, .052, .056), (.6, .055, .062, -.008), (.75, .05, .058, -.01), (1, .036, .04)], "suit", [(0, S + "UpLeg"), (.51, S + "Leg")])
    loft(h[S + "UpLeg"].lerp(h[S + "Leg"], .30), h[S + "UpLeg"].lerp(h[S + "Leg"], .90), [(0, .082, .086, .004), (.4, .080, .088, .006), (1, .062, .068, .004)], "steel", S + "UpLeg", 16, 2.6)
    loft(h[S + "Leg"] + V((0, -.02, .065)), h[S + "Leg"] + V((0, -.02, -.06)), [(0, .03, .03, .02), (.3, .062, .058, .012), (.6, .062, .06, .014), (1, .03, .03, .02)], "trim", S + "Leg", 14)
    loft(h[S + "Leg"].lerp(h[S + "Foot"], .16), h[S + "Leg"].lerp(h[S + "Foot"], .97), [(0, .060, .064, .004), (.3, .067, .074, -.004), (.7, .052, .056), (1, .050, .056)], "steel", S + "Leg", 16, 2.6)
    loft((.10 * x, .075, .045), (.10 * x, -.115, .04), [(0, .03, .03), (.15, .045, .045), (.45, .05, .062, .012), (.75, .052, .046), (1, .052, .036)], "steel", S + "Foot", 14, 3, V((0, 0, 1)))
    loft((.10 * x, -.112, .036), (.10 * x, -.20, .026), [(0, .051, .035), (.6, .046, .028), (1, .022, .014)], "steel", S + "ToeBase", 14, 3, V((0, 0, 1)))
    # arm
    up = V((0, 0, 1)); loft(h[S + "Arm"] - V((.04 * x, 0, 0)), h[S + "Hand"], [(0, .058, .058), (.2, .052, .054), (.48, .042, .042), (.58, .044, .046), (.75, .04, .042), (1, .028, .03)], "suit", [(0, S + "Arm"), (.53, S + "ForeArm")], front=up)
    for k in range(3 if R else 2):
        o = k * .045; loft(h[S + "Arm"] + V(((-.07 + o) * x, 0, .03 - o * .35)), h[S + "Arm"] + V(((.055 + o) * x, 0, -.012 - o * .3)), [(0, .05, .05), (.25, (.092 - k * .009) * B, (.085 - k * .009) * B), (.8, (.098 - k * .010) * B, (.088 - k * .010) * B), (1, (.094 - k * .010) * B, (.084 - k * .010) * B)], "steel" if k else "trim" if not R else "steel", S + "Arm", 16, 2.3, up)
    loft(h[S + "ForeArm"] - V((.045 * x, 0, 0)), h[S + "ForeArm"] + V((.045 * x, 0, 0)), [(0, .036, .036), (.4, .056, .058), (.7, .056, .056), (1, .038, .038)], "trim", S + "ForeArm", 14, front=up)
    loft(h[S + "ForeArm"].lerp(h[S + "Hand"], .22), h[S + "ForeArm"].lerp(h[S + "Hand"], 1.0), [(0, .050, .052), (.3, .054, .056), (.8, .042, .044), (1, .050, .052)], "steel", S + "ForeArm", 16, 2.5, up)
    loft(h[S + "Hand"] - V((.005 * x, 0, 0)), h[S + "Hand"] + V((.115 * x, 0, 0)), [(0, .032, .026), (.3, .045, .032), (.8, .046, .034), (1, .036, .026)], "steel", S + "Hand", 12, 3, up)
# neck and helmet
loft((0, 0, 1.49), (0, -.005, 1.63), [(0, .062, .062), (1, .05, .052)], "suit", [(0, "Neck"), (.7, "Head")])
loft((0, -.005, 1.485), (0, -.005, 1.545), [(0, .115, .10), (.6, .082, .08), (1, .078, .078)], "steel", "Neck", 18)
loft((0, -.01, 1.595), (0, .0, 1.852), [(0, .045, .052, .03), (.12, .066, .082, .020), (.35, .082, .104, .010), (.6, .088, .110, .0), (.8, .076, .096, -.004), (.93, .046, .062, -.006), (1, .012, .02, -.008)], "steel", "Head", 22, 2.3)
for x in (1, -1): loft((.012 * x, -.117, 1.716), (.066 * x, -.088, 1.726 if not R else 1.738), [(0, .006, .006), (.5, .0085, .008), (1, .004, .006)], "eye", "Head", 8, front=V((0, 0, 1)))
loft((0, -.122, 1.62), (0, -.122, 1.705), [(0, .006, .010), (.5, .012, .013), (1, .009, .010)], "trim", "Head", 10)
crest = []
if R:
    for x in (1, -1):
        pts = [V((.07 * x, 0, 1.80)), V((.12 * x, -.01, 1.83)), V((.155 * x, -.035, 1.89)), V((.15 * x, -.07, 1.95))]
        for i in range(3): crest.append((pts[i], pts[i + 1], [(0, .021 - i * .006, .021 - i * .006), (1, .016 - i * .0065, .016 - i * .0065)], "trim", 10, 2.4))
else:
    for i in range(7):
        q = math.pi * (.16 + .62 * i / 6); p = V((0, -.10 * math.cos(q), 1.745 + .105 * math.sin(q))); crest.append((p, p + V((0, -.035 * math.cos(q) + .02, .06 * math.sin(q) + .01)), [(0, .011, .024), (1, .004, .014)], "cloth", 8, 2.4))
me = bpy.data.meshes.new("Body"); me.from_pydata(verts, [], faces); body = bpy.data.objects.new("Body", me); bpy.context.collection.objects.link(body); names = list(M)
for n in names: me.materials.append(M[n])
for f, m in zip(me.polygons, fmat): f.material_index = names.index(m)
for n in J: body.vertex_groups.new(name=P + n)
for i, w in enumerate(weights):
    for n, x in w.items():
        if x > 0: body.vertex_groups[P + n].add([i], x, "REPLACE")
bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:]); bm.to_mesh(me)
for f in me.polygons: f.use_smooth = True
me.set_sharp_from_angle(angle=math.radians(42)); body.parent = rig; body.modifiers.new("Armature", "ARMATURE").object = rig
def hold(o, bone, at): bpy.context.collection.objects.link(o); o.parent = rig; o.parent_type = "BONE"; o.parent_bone = P + bone; bpy.context.view_layer.update(); o.matrix_world = at
def solid(name, parts):
    global verts, faces, fmat, weights
    verts, faces, fmat, weights = [], [], [], []
    for p in parts: loft(*p[:4], "x", p[4], p[5], V((0, -1, 0)))
    m = bpy.data.meshes.new(name); m.from_pydata(verts, [], faces)
    for n in names: m.materials.append(M[n])
    for f, k in zip(m.polygons, fmat): f.material_index = names.index(k)
    b = bmesh.new(); b.from_mesh(m); bmesh.ops.recalc_face_normals(b, faces=b.faces[:]); b.to_mesh(m); m.set_sharp_from_angle(angle=math.radians(30)); return bpy.data.objects.new(name, m)
hold(solid("Crest", crest), "Head", Matrix.Identity(4))
L = 1.25 if R else 1.0; W = .05 if R else .032
blade = solid("Sword", [((0, 0, .06), (0, 0, L), [(0, W, .008), (.06, W * .92, .009), (.85, W * .72, .007), (1, .002, .001)], "steel", 4, 1.0), ((-.11 * B, 0, .05), (.11 * B, 0, .05), [(0, .012, .016), (.5, .016, .02), (1, .012, .016)], "trim", 8, 2), ((0, 0, -.14), (0, 0, .05), [(0, .016, .016), (1, .014, .014)], "cloth", 10, 2), ((0, 0, -.18), (0, 0, -.135), [(0, .012, .012), (.5, .026, .026), (1, .014, .014)], "trim", 10, 2)])
hold(blade, "RightHand", Matrix.Translation((-.80, 0, 1.465)) @ Matrix.Rotation(math.pi / 2, 4, "X"))
cm = bpy.data.meshes.new("Cape"); cv, cf = [], []; nx, nz = 14, 18
for k in range(nz + 1):
    for i in range(nx + 1): u = i / nx * 2 - 1; t = k / nz; w = .15 + .12 * t; cv.append((u * w, .125 + .045 * t + .016 * math.cos(u * 11) * t - .05 * u * u * (1 - t), -1.14 * t + (.03 if R and i % 3 == 1 and k == nz else 0)))
for k in range(nz):
    for i in range(nx): a = k * (nx + 1) + i; cf.append((a, a + 1, a + nx + 2, a + nx + 1))
cm.from_pydata(cv, [], cf); cm.materials.append(M["cloth"]); [setattr(f, "use_smooth", True) for f in cm.polygons]; hold(bpy.data.objects.new("Cape", cm), "Spine2", Matrix.Translation((0, 0, 1.47)))
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_yup=True, export_animations=False); print("SENTINEL", kind, len(me.polygons), "faces ->", out)
