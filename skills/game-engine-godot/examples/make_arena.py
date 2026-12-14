# An example, not a place to reuse: build the place the owner asked for with the same means.
# Builds a moonlit ruin with a ring for a duel and exports it as one glTF file.
#   blender --background --factory-startup --python-exit-code 1 --python make_arena.py -- models/arena.glb
# Every number is in metres. Empties named Fire_n mark where the game puts a flame and its light.
import math, random, sys
import bmesh, bpy
from mathutils import Matrix, Vector

out = sys.argv[sys.argv.index("--") + 1]
random.seed(7)
bpy.ops.wm.read_factory_settings(use_empty=True)

def material(name, rgb, rough=0.9, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*rgb, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    return m

STONE = [material(f"stone_{i}", c) for i, c in enumerate([(0.20, 0.21, 0.25), (0.25, 0.26, 0.30), (0.165, 0.175, 0.215), (0.225, 0.22, 0.235), (0.27, 0.275, 0.305)])]
MOSS = material("moss", (0.075, 0.13, 0.07))
EARTH = material("earth", (0.055, 0.06, 0.065))
IRON = material("iron", (0.06, 0.06, 0.07), 0.45, 0.9)
CLOTH = material("cloth", (0.30, 0.025, 0.035), 0.95)
GOLD = material("gold", (0.55, 0.36, 0.10), 0.4, 0.8)

meshes = {}
def add(bm, mat, matrix=None, bevel=0.0):
    if bevel:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=1, affect="EDGES", clamp_overlap=True)
    if matrix: bm.transform(matrix)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    me = bpy.data.meshes.new("part"); bm.to_mesh(me); bm.free()
    meshes.setdefault(mat.name, (mat, []))[1].append(me)

def prism(points, z0, z1):
    bm = bmesh.new()
    low = [bm.verts.new((x, y, z0)) for x, y in points]; high = [bm.verts.new((x, y, z1)) for x, y in points]
    bm.faces.new(reversed(low)); bm.faces.new(high)
    for i in range(len(points)):
        j = (i + 1) % len(points); bm.faces.new((low[i], low[j], high[j], high[i]))
    return bm

def box(sx, sy, sz):
    return prism([(-sx / 2, -sy / 2), (sx / 2, -sy / 2), (sx / 2, sy / 2), (-sx / 2, sy / 2)], 0, sz)

def ring_tile(r0, r1, a0, a1, z0, z1):
    n = max(2, round((a1 - a0) * r1 / 0.5)); angle = lambda i: a0 + (a1 - a0) * i / n
    return prism([(r1 * math.cos(angle(i)), r1 * math.sin(angle(i))) for i in range(n + 1)] + [(r0 * math.cos(angle(i)), r0 * math.sin(angle(i))) for i in range(n, -1, -1)], z0, z1)

def column(r, h, sides=10, taper=0.93):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=sides, radius1=r, radius2=r * taper, depth=h)
    bm.transform(Matrix.Translation((0, 0, h / 2)))
    return bm

def ruined_wall(w, h):
    """A standing piece of wall: broken courses along the top and, when it is tall enough, an arched gate."""
    top = []; x = w / 2; y = h * random.uniform(0.75, 1.0)
    while x > -w / 2:
        step = min(random.uniform(0.5, 1.3), x + w / 2); top += [(x, y), (x - step, y)]; x -= step
        y = min(h, max(h * 0.35, y + random.choice([-1.1, -0.6, -0.4, 0.4, 0.7])))
    foot = [(-w / 2, -0.6)]
    if h > 4.5:
        r = min(1.5, w * 0.2); c = random.uniform(-0.15, 0.15) * w; spring = h * 0.28
        foot += [(c - r, -0.6)] + [(c - r * math.cos(t * math.pi / 8), spring + r * math.sin(t * math.pi / 8)) for t in range(9)] + [(c + r, -0.6)]
    foot += [(w / 2, -0.6)]
    bm = bmesh.new(); ring = foot + top; d = random.uniform(0.5, 0.8)
    a = [bm.verts.new((px, -d, py)) for px, py in ring]; b = [bm.verts.new((px, d, py)) for px, py in ring]
    f0 = bm.faces.new(a); f1 = bm.faces.new(list(reversed(b)))
    for i in range(len(ring)):
        j = (i + 1) % len(ring); bm.faces.new((a[i], b[i], b[j], a[j]))
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=0.001)
    bmesh.ops.triangulate(bm, faces=[f for f in (f0, f1) if f.is_valid], ngon_method="EAR_CLIP")
    return bm

def rock(size):
    bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=1, radius=size)
    for v in bm.verts: v.co *= random.uniform(0.72, 1.18); v.co.z *= 0.7
    return bm

# floor: a centre disc and rings of worn slabs, each slab with its own height, tone and gap
add(prism([(1.1 * math.cos(i * math.tau / 16), 1.1 * math.sin(i * math.tau / 16)) for i in range(16)], -0.4, 0.0), STONE[4], bevel=0.03)
for r0, r1, count in [(1.16, 2.5, 9), (2.56, 4.0, 14), (4.06, 5.6, 20), (5.66, 7.3, 26), (7.36, 9.0, 32)]:
    shift = random.random()
    for i in range(count):
        a0, a1 = [(i + shift + e) * math.tau / count for e in (0, 1)]; gap = 0.035 / r0
        add(ring_tile(r0, r1, a0 + gap, a1 - gap, -0.4, random.uniform(-0.022, 0.0)), random.choice(STONE), bevel=0.028)
add(prism([(9.1 * math.cos(i * math.tau / 48), 9.1 * math.sin(i * math.tau / 48)) for i in range(48)], -0.6, -0.1), EARTH)

# two worn steps up around the ring, with slabs missing
for k, (r0, r1, top) in enumerate([(9.1, 10.1, 0.28), (10.15, 11.4, 0.56)]):
    for i in range(30):
        if random.random() < 0.08: continue
        a0, a1 = i * math.tau / 30 + 0.006, (i + 1) * math.tau / 30 - 0.006
        add(ring_tile(r0, r1, a0, a1, -0.4, top + random.uniform(-0.04, 0.02)), random.choice(STONE), bevel=0.04)

# columns: base, drum stack, capital; some are broken and dropped a piece beside them
heights = [5.6, 5.6, 2.3, 5.6, 5.6, 3.4, 5.6, 1.4, 5.6, 5.6]
for i, h in enumerate(heights):
    a = (i + 0.5) * math.tau / len(heights); at = Matrix.Translation((10.8 * math.cos(a), 10.8 * math.sin(a), 0.55)) @ Matrix.Rotation(a, 4, "Z")
    add(box(1.5, 1.5, 0.4), STONE[1], at, 0.05); add(column(0.62, 0.22, 12), STONE[4], at @ Matrix.Translation((0, 0, 0.4)), 0.03)
    z = 0.62
    while z < h:
        d = min(random.uniform(0.85, 1.15), h - z); tilt = random.uniform(-0.012, 0.012)
        if d > 0.15: add(column(0.5, d - 0.02, 12, 0.985), random.choice(STONE), at @ Matrix.Translation((0, 0, z)) @ Matrix.Rotation(tilt, 4, "X"), 0.035)
        z += d
    if h > 5: add(column(0.5, 0.25, 12, 1.35), STONE[4], at @ Matrix.Translation((0, 0, h)), 0.02); add(box(1.45, 1.45, 0.34), STONE[1], at @ Matrix.Translation((0, 0, h + 0.25)), 0.05)
    else:
        b = a + 0.2; add(column(0.5, 1.3, 12, 0.98), random.choice(STONE), Matrix.Translation((11.9 * math.cos(b), 11.9 * math.sin(b), 0.75)) @ Matrix.Rotation(random.random() * 3, 4, "Z") @ Matrix.Rotation(math.pi / 2, 4, "X"), 0.04)
# lintels join neighbouring whole columns
for i in (0, 3, 8):
    a0, a1 = [(i + 0.5 + e) * math.tau / len(heights) for e in (0, 1)]; p, q = [Vector((10.8 * math.cos(a), 10.8 * math.sin(a), 6.74)) for a in (a0, a1)]
    mid, along = (p + q) / 2, q - p; at = Matrix.Translation(mid) @ Matrix.Rotation(math.atan2(along.y, along.x), 4, "Z")
    add(box(along.length + 1.3, 1.1, 0.62), STONE[0], at, 0.06); add(box(along.length + 1.6, 1.35, 0.22), STONE[4], at @ Matrix.Translation((0, 0, 0.62)), 0.04)
    # a torn banner hangs under each lintel
    cloth = bmesh.new(); cols, rows = 8, 12; grid = []
    for y in range(rows + 1):
        row = []
        for x in range(cols + 1):
            drop = y / rows * 3.1 + (0.0 if y < rows else (0.35 if x % 2 else -0.1)); row.append(cloth.verts.new(((x / cols - 0.5) * 1.7, 0.09 * math.sin(x * 1.1 + y * 0.5) * y / rows, -drop)))
        grid.append(row)
    for y in range(rows):
        for x in range(cols): cloth.faces.new((grid[y][x], grid[y][x + 1], grid[y + 1][x + 1], grid[y + 1][x]))
    add(cloth, CLOTH, at); add(box(2.0, 0.1, 0.1), GOLD, at @ Matrix.Translation((0, 0, -0.06)))

# braziers between the steps and the fight
for i in range(5):
    a = (i + 0.15) * math.tau / 5; at = Matrix.Translation((8.9 * math.cos(a), 8.9 * math.sin(a), 0)) @ Matrix.Rotation(a, 4, "Z")
    for leg in range(3): add(box(0.07, 0.07, 1.05), IRON, at @ Matrix.Rotation(leg * math.tau / 3, 4, "Z") @ Matrix.Translation((0.3, 0, 0)) @ Matrix.Rotation(-0.2, 4, "Y"))
    add(column(0.2, 0.32, 10, 2.1), IRON, at @ Matrix.Translation((0, 0, 0.9)), 0.015); add(column(0.36, 0.1, 10, 0.8), EARTH, at @ Matrix.Translation((0, 0, 1.18)))
    e = bpy.data.objects.new(f"Fire_{i}", None); e.location = at @ Vector((0, 0, 1.28)); bpy.context.collection.objects.link(e)

# ground, rubble, moss and a far ring of ruins that closes the horizon
ground = bmesh.new(); bmesh.ops.create_grid(ground, x_segments=48, y_segments=48, size=60)
for v in ground.verts:
    d = v.co.length; v.co.z = -0.35 + (0 if d < 12 else (d - 12) * 0.05 + random.uniform(-0.3, 0.5))
add(ground, EARTH)
for _ in range(95):
    a, r = random.random() * math.tau, random.uniform(11.8, 24); s = random.choice([0.15, 0.22, 0.35, 0.6])
    add(rock(s), random.choice(STONE + [MOSS]), Matrix.Translation((r * math.cos(a), r * math.sin(a), 0.05 + (r - 12) * 0.05)))
for _ in range(34):
    a, r = random.random() * math.tau, random.uniform(8.3, 11.3); z = 0.0 if r < 9.1 else 0.28 if r < 10.15 else 0.56
    add(rock(random.uniform(0.08, 0.2)), random.choice([MOSS, MOSS, STONE[2]]), Matrix.Translation((r * math.cos(a), r * math.sin(a), z)) @ Matrix.Diagonal((1.5, 1.5, 0.45, 1)))
for i in range(22):
    a = (i + random.random() * 0.6) * math.tau / 22; r = random.uniform(24, 34); h = random.uniform(3, 11)
    at = Matrix.Translation((r * math.cos(a), r * math.sin(a), 0)) @ Matrix.Rotation(a + random.uniform(-0.3, 0.3), 4, "Z")
    add(ruined_wall(random.uniform(5, 9), h), STONE[2], at @ Matrix.Rotation(math.pi / 2, 4, "Z"))

total = 0
for name, (mat, parts) in meshes.items():
    bm = bmesh.new()
    for me in parts: bm.from_mesh(me)
    me = bpy.data.meshes.new(f"arena_{name}"); bm.to_mesh(me); bm.free(); me.materials.append(mat)
    total += sum(len(p.vertices) - 2 for p in me.polygons)
    bpy.context.collection.objects.link(bpy.data.objects.new(f"arena_{name}", me))
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_apply=True, export_animations=False, export_extras=True)
print(f"ARENA triangles={total} parts={len(meshes)} -> {out}")
