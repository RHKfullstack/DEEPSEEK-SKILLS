"""A method example: a bright garden for a toon or soft game, built from code. Do not reuse this garden; build the place
the owner asked for the same way: big shapes first, then a middle ground, then small things that repeat with variation.

  blender --background --factory-startup --python-exit-code 1 --python make_garden.py -- <out.glb>

The fight happens on the flat middle (about 14 x 6 m, seen from the front, -Y). Everything tall stands behind it or at the
sides, so the camera never looks at the fighters through a tree. All colours are plain materials: the game's own shader draws them.
"""
import bpy, bmesh, math, random, sys
from mathutils import Matrix, Vector, noise

random.seed(7); bpy.ops.wm.read_factory_settings(use_empty=True); mats = {}; batch = {}


def mat(c):
    if c not in mats:
        m = mats[c] = bpy.data.materials.new(c); m.use_nodes = True; rgb = [int(c[i:i + 2], 16) / 255 for i in (1, 3, 5)]
        b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"); b.inputs["Base Color"].default_value = (*[((v + 0.055) / 1.055) ** 2.4 if v > 0.04 else v / 12.92 for v in rgb], 1); b.inputs["Roughness"].default_value = 1
    return mats[c]


def put(kind, at, size, color, turn=(0, 0, 0), rough=0.0, seg=2):
    """Adds one shape to the mesh of its colour: one draw call for each colour, however many leaves there are."""
    bm = batch.setdefault(color, bmesh.new()); m = Matrix.Translation(at) @ Matrix.Rotation(turn[2], 4, "Z") @ Matrix.Rotation(turn[1], 4, "Y") @ Matrix.Rotation(turn[0], 4, "X") @ Matrix.Diagonal((*size, 1))
    if kind == "ball": new = bmesh.ops.create_icosphere(bm, subdivisions=seg, radius=0.5, matrix=m)["verts"]
    elif kind == "cone": new = bmesh.ops.create_cone(bm, cap_ends=True, segments=10, radius1=0.5, radius2=0.12, depth=1, matrix=m)["verts"]
    else: new = bmesh.ops.create_cone(bm, cap_ends=True, segments=12, radius1=0.5, radius2=0.42, depth=1, matrix=m)["verts"]
    for v in new: v.co += (v.co - Vector(at)) * noise.noise(v.co * 1.7) * rough


def tree(x, y, s, leaf):
    put("post", (x, y, s * 0.8), (s * 0.34, s * 0.34, s * 1.7), "#8a5a3a")
    for dx, dy, dz, r in ((0, 0, 2.1, 1.7), (0.6, 0.1, 1.75, 1.1), (-0.6, -0.1, 1.8, 1.15), (0.05, 0.2, 2.75, 1.05)): put("ball", (x + dx * s, y + dy * s, dz * s), (r * s,) * 3, leaf, rough=0.25)


# The ground: flat where they fight, rising behind.
grid = bmesh.new(); bmesh.ops.create_grid(grid, x_segments=70, y_segments=50, size=1, matrix=Matrix.Translation((0, 9, 0)) @ Matrix.Diagonal((34, 24, 1, 1)))
for v in grid.verts:
    far = max(0.0, v.co.y - 3.5) / 8 + max(0.0, abs(v.co.x) - 8) / 14; v.co.z = min(far, 1.6) ** 2 * (1.0 + noise.noise(v.co * 0.16) * 0.9) + (noise.noise(v.co * 0.5) * 0.25 * min(1, far))
batch["#7ccb55"] = grid
for i in range(26): t = i / 25; put("ball", (-13 + 26 * t, -0.1 + math.sin(t * 5) * 0.35, 0.0), (1.9, 2.1 + random.random() * 0.5, 0.05), "#e8cf96", rough=0.05)      # the path they fight on
for x, y, s in ((-20, 24, 11), (-6, 29, 14), (9, 27, 12), (23, 25, 12)): put("ball", (x, y, -1), (s * 1.7, s, s), "#5fb07a", seg=3)      # hills far away
for i in range(15): x = -15 + i * 2.2 + random.uniform(-0.5, 0.5); tree(x, 6.2 + random.random() * 4 + (abs(x) < 4) * 3.5, random.uniform(0.85, 1.45), random.choice(("#4fae4a", "#62bd4f", "#3f9c58", "#f0a3c0")))
for i in range(24): x = random.uniform(-13, 13); y = random.uniform(3.0, 4.6); r = random.uniform(0.5, 1.1); put("ball", (x, y, r * 0.25), (r, r, r * 0.8), random.choice(("#4fae4a", "#62bd4f", "#3f9c58")), rough=0.3)
for i in range(13):      # a fence behind the path
    x = -9.6 + i * 1.6; put("post", (x, 2.55, 0.42), (0.16, 0.16, 0.9), "#c99762"); put("ball", (x, 2.55, 0.9), (0.2, 0.2, 0.14), "#c99762")
    if i < 12:
        for z in (0.32, 0.64): put("post", (x + 0.8, 2.55, z), (0.09, 0.09, 1.6), "#d8ab78", turn=(0, math.pi / 2, 0))
for i in range(70):      # flowers and grass, on both sides of the path, never on it
    x = random.uniform(-9, 9); y = random.choice((random.uniform(1.5, 2.4), random.uniform(-2.9, -1.9))); h = random.uniform(0.12, 0.26); c = random.choice(("#ff8fb4", "#ffd35a", "#ffffff", "#b79bff"))
    if i % 2: put("ball", (x, y, h), (0.13, 0.13, 0.09), c, seg=1); put("cone", (x, y, h / 2), (0.03, 0.03, h), "#4fae4a")
    else:
        for k in range(3): put("cone", (x + k * 0.05, y, h * 0.6), (0.05, 0.05, h * 1.4), "#5fba45", turn=(0, (k - 1) * 0.35, 0))
put("ball", (0.6, 6.0, 1.75), (2.0, 1.8, 2.7), "#e9b44c", seg=3); put("cone", (0.6, 6.0, 3.3), (0.8, 0.8, 1.0), "#c98a34")      # the great seed that the story is about
for a in range(5): put("ball", (0.6 + math.cos(a * 1.26) * 1.5, 6.0 + math.sin(a * 1.26) * 1.3, 0.35), (1.5, 1.1, 0.5), "#4fae4a", turn=(0, 0, a * 1.26), rough=0.2)
for c, bm in batch.items():
    me = bpy.data.meshes.new(c); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); me.materials.append(mat(c)); o = bpy.data.objects.new("Garden_" + c[1:], me); bpy.context.collection.objects.link(o)
    for p in me.polygons: p.use_smooth = True
out = sys.argv[sys.argv.index("--") + 1]; bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_yup=True); print("GARDEN", out, sum(len(o.data.polygons) for o in bpy.data.objects), "faces,", len(batch), "colours")
