"""Builds each part of the character straight from the owner's sheet, the way an artist models over the drawing in
Blender: the front, left, right and back views are the reference planes, and every part takes the shape its outlines
give it in all four views at once. The paint comes from the owner's own drawing, projected from the view that faces
each side of the part, so the eyes, mouth and lines are the ones the owner drew, never ellipses or boxes painted on.

  blender -b --factory-startup --python-exit-code 1 --python hull.py -- CHARACTER.json
          [--root DIR] [--parts head,hair] [--voxel 3] [--smooth 0.8] [--height 1.8] [--no-paint] [--keep]

  CHARACTER.json  the character file (id, model, turnaround, parts, outline)
  --parts         the parts to build; default every part of parts.json. Other parts' hulls are left as they are.
  --voxel         canvas pixels per voxel, 2 to 6; default 3. Smaller is closer to the sheet and slower.
  --smooth        how much the surface is rounded, in voxels, 0 to 2; default 0.8
  --height        the character's height in Blender units; default the model's current height, else 1.8
  --no-paint      give each part one flat colour (the sheet's median colour of the part) instead of the drawing
  --keep          keep the other meshes in the collections of the parts it builds; by default the blockout's
                  boxes, balls and tubes of those parts are removed, since the part now starts from the sheet
It opens the model CHARACTER.json names and saves it (Blender keeps the previous file as .blend1).

How it works. The part map paints each view of the sheet with one flat colour per part. A grid of voxels fills the
space the four outlines allow (the shape the front and back views see from the front, and the left and right views
from the side). Then, view by view, the first voxel each pixel's line of sight meets must belong to the part the
sheet shows at that pixel: voxels in front of it are carved away, as a sculptor removes clay that hides the drawing.
Voxels no view sees take the part of the nearest voxel that a view sees. Each part becomes one smooth, closed mesh,
`<Collection>_Hull` in the first collection of the part, in place of the part's blockout shapes.

The ink line of the sheet is outside the model: the outlines are taken `outline` pixels inside the drawn edge, so the
render's own ink line lands where the owner's line is. The camera of render_views.py centres each view on the model,
and the sheet centres each view on the figure, so the hull is centred the same way.

This is where a part starts, after the blockout: it is not the end. Look at check-part.mjs's compare picture and
sculpt what the outlines cannot show (the hollow under the bangs, the parting, the nose), then judge the part again.
Exit 1 with HULL REFUSED when the sheet, the part map or the character file is missing or does not fit.
"""
import json
import math
import os
import sys

import bmesh
import bpy
import numpy as np

CANVAS = {"width": 768, "height": 640, "body": 576, "feet": 608}
VIEWS = ("front", "left", "right", "back")


def die(msg):
    print(f"HULL REFUSED {msg}")
    sys.exit(1)


def options():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if not argv or argv[0].startswith("--"):
        die("usage: hull.py -- CHARACTER.json [--root DIR] [--parts a,b] [--voxel 3] [--smooth 0.8] [--height H] [--no-paint]")
    o = {"spec": argv[0], "root": os.getcwd(), "parts": None, "voxel": "3", "smooth": "0.8", "height": None, "paint": True, "keep": False}
    i = 1
    while i < len(argv):
        a = argv[i]
        if a in ("--no-paint", "--keep"):
            o["paint" if a == "--no-paint" else "keep"] = a == "--keep"
            i += 1
            continue
        key = a[2:] if a.startswith("--") else None
        if key in ("root", "parts", "voxel", "smooth", "height") and i + 1 < len(argv):
            o[key] = argv[i + 1]
            i += 2
            continue
        die(f"unknown argument {a}")
    return o


def read_rgba(path):
    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    px = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(px)
    cs = img.colorspace_settings.name
    bpy.data.images.remove(img)
    rgba = px.reshape(h, w, 4)[::-1]
    if cs.lower().startswith("srgb") or cs == "sRGB":
        pass  # Blender returns the stored bytes for 8-bit PNGs, so these are already the sRGB values
    return (rgba * 255 + 0.5).clip(0, 255).astype(np.uint8)


def on_canvas(rgba):
    """The same placement as lib/picture.mjs onCanvas: body tall, feet on the feet row, centred."""
    W, H, body, feet = CANVAS["width"], CANVAS["height"], CANVAS["body"], CANVAS["feet"]
    a = rgba[..., 3] >= 128
    ys, xs = np.nonzero(a)
    if not len(ys):
        return None
    y0, y1, x0, x1 = ys.min(), ys.max(), xs.min(), xs.max()
    tall = y1 - y0 + 1
    out = np.zeros((H, W, 4), np.uint8)
    if abs(tall - body) <= 2:
        w = x1 - x0 + 1
        ox, oy = int(round((W - w) / 2 - x0)), feet - (y1 + 1)
        sy0, sx0 = max(0, -oy), max(0, -ox)
        sy1, sx1 = min(rgba.shape[0], H - oy), min(rgba.shape[1], W - ox)
        out[sy0 + oy:sy1 + oy, sx0 + ox:sx1 + ox] = rgba[sy0:sy1, sx0:sx1]
        return out
    k = body / tall
    w = (x1 - x0 + 1) * k
    ox, oy = (W - w) / 2 - x0 * k, feet - body - y0 * k
    yy, xx = np.mgrid[0:H, 0:W]
    sx = np.clip(((xx + 0.5 - ox) / k - 0.5).round().astype(int), 0, rgba.shape[1] - 1)
    sy = np.clip(((yy + 0.5 - oy) / k - 0.5).round().astype(int), 0, rgba.shape[0] - 1)
    inside = ((xx + 0.5 - ox) / k >= 0) & ((xx + 0.5 - ox) / k < rgba.shape[1]) & ((yy + 0.5 - oy) / k >= 0) & ((yy + 0.5 - oy) / k < rgba.shape[0])
    out[inside] = rgba[sy[inside], sx[inside]]
    return out


def erode(mask, r):
    m = mask.copy()
    for _ in range(int(r)):
        n = m.copy()
        n[1:, :] &= m[:-1, :]
        n[:-1, :] &= m[1:, :]
        n[:, 1:] &= m[:, :-1]
        n[:, :-1] &= m[:, 1:]
        m = n
    return m


def majority(code, n_parts, r=2):
    """Each part pixel takes the part most of its neighbours have: specks and single ink strokes inside a part do
    not drill holes through the model."""
    H, W = code.shape
    best = np.zeros((H, W), np.float32)
    out = code.copy()
    for n in range(1, n_parts + 1):
        m = np.pad((code == n).astype(np.float32), r)
        c = m.cumsum(0).cumsum(1)
        c = np.pad(c, ((1, 0), (1, 0)))
        k = 2 * r + 1
        box = c[k:, k:] - c[:-k, k:] - c[k:, :-k] + c[:-k, :-k]
        take = (code > 0) & (box > best)
        out[take] = n
        best = np.maximum(best, np.where(code > 0, box, 0))
    return out


def blur3(a, sigma):
    if sigma <= 0:
        return a
    r = max(1, int(math.ceil(sigma * 3)))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    for ax in range(3):
        pad = [(0, 0)] * 3
        pad[ax] = (r, r)
        p = np.pad(a, pad, mode="edge")
        acc = np.zeros_like(a)
        for i, w in enumerate(k):
            sl = [slice(None)] * 3
            sl[ax] = slice(i, i + a.shape[ax])
            acc += w * p[tuple(sl)]
        a = acc
    return a


def surface_nets(field, level):
    """A closed, smooth surface through `level` of a 3D field (naive surface nets): one vertex per cell the surface
    crosses, at the mean of its edge crossings, and one quad per grid edge the surface crosses."""
    f = np.pad(field, 1, mode="constant", constant_values=0.0)
    inside = f > level
    nx, ny, nz = f.shape
    corners = [(i, j, k) for i in (0, 1) for j in (0, 1) for k in (0, 1)]
    cin = np.stack([inside[i:nx - 1 + i, j:ny - 1 + j, k:nz - 1 + k] for i, j, k in corners])
    crossing = cin.any(0) & ~cin.all(0)
    idx = np.argwhere(crossing)
    if not len(idx):
        return np.zeros((0, 3)), []
    vid = -np.ones(crossing.shape, np.int64)
    vid[tuple(idx.T)] = np.arange(len(idx))
    edges = [((0, 0, 0), (1, 0, 0)), ((0, 1, 0), (1, 1, 0)), ((0, 0, 1), (1, 0, 1)), ((0, 1, 1), (1, 1, 1)),
             ((0, 0, 0), (0, 1, 0)), ((1, 0, 0), (1, 1, 0)), ((0, 0, 1), (0, 1, 1)), ((1, 0, 1), (1, 1, 1)),
             ((0, 0, 0), (0, 0, 1)), ((1, 0, 0), (1, 0, 1)), ((0, 1, 0), (0, 1, 1)), ((1, 1, 0), (1, 1, 1))]
    acc = np.zeros((len(idx), 3))
    cnt = np.zeros(len(idx))
    ci, cj, ck = idx.T
    for a, b in edges:
        fa = f[ci + a[0], cj + a[1], ck + a[2]]
        fb = f[ci + b[0], cj + b[1], ck + b[2]]
        cross = (fa > level) != (fb > level)
        t = np.where(cross, (level - fa) / np.where(fb - fa == 0, 1e-9, fb - fa), 0.0)
        p = np.stack([ci + a[0] + t * (b[0] - a[0]), cj + a[1] + t * (b[1] - a[1]), ck + a[2] + t * (b[2] - a[2])], 1)
        acc[cross] += p[cross]
        cnt[cross] += 1
    verts = acc / np.maximum(cnt, 1)[:, None] - 1.0  # undo the padding
    faces = []
    for axis in range(3):
        o1, o2 = [(1, 2), (0, 2), (0, 1)][axis]
        shp = list(inside.shape)
        # grid edge from point p to p + e_axis, both points inside the padded grid
        lo = [slice(0, shp[d] - (1 if d == axis else 0)) for d in range(3)]
        hi = [slice(1 if d == axis else 0, shp[d]) for d in range(3)]
        ein = inside[tuple(lo)]
        eout = inside[tuple(hi)]
        flip = ein != eout
        pts = np.argwhere(flip)
        for p in pts:
            # the four cells around the edge: offsets -1/0 along the other two axes
            quad = []
            ok = True
            for d1, d2 in ((0, 0), (-1, 0), (-1, -1), (0, -1)):
                q = p.copy()
                q[o1] += d1
                q[o2] += d2
                if q.min() < 0 or q[0] >= vid.shape[0] or q[1] >= vid.shape[1] or q[2] >= vid.shape[2] or vid[tuple(q)] < 0:
                    ok = False
                    break
                quad.append(int(vid[tuple(q)]))
            if not ok:
                continue
            if ein[tuple(p)] == (axis == 1):
                quad.reverse()
            faces.append(quad)
    return verts, faces


def main():
    o = options()
    root = os.path.abspath(o["root"])
    at = lambda p: p if os.path.isabs(p) else os.path.join(root, p)
    with open(at(o["spec"]), encoding="utf-8") as f:
        spec = json.load(f)
    for key in ("id", "model", "turnaround", "parts"):
        if not spec.get(key):
            die(f"{o['spec']} has no {key}")
    model = at(spec["model"])
    if not model.lower().endswith(".blend") or not os.path.exists(model):
        die(f"the model {spec['model']} must be the .blend the character is built in, with the blockout in it")
    bpy.ops.wm.open_mainfile(filepath=model)
    with open(at(spec["parts"]), encoding="utf-8") as f:
        pmap = json.load(f)
    if pmap.get("tool") != "part-map.mjs" or not pmap.get("pass"):
        die(f"{spec['parts']} is not a part map that passed part-map.mjs: run it first")
    with open(at(spec["turnaround"]), encoding="utf-8") as f:
        turn = json.load(f)
    if not turn.get("pass"):
        die(f"{spec['turnaround']} does not pass: the sheet comes first, with the owner's yes")
    turn_dir = os.path.dirname(at(spec["turnaround"]))
    sheet = next((p for p in (at(turn.get("sheet") or ""), os.path.join(turn_dir, turn.get("sheet") or "")) if turn.get("sheet") and os.path.isfile(p)), None)
    if sheet is None:
        die(f"the sheet {turn.get('sheet')} named by {spec['turnaround']} does not exist")
    with open(sheet, encoding="utf-8") as f:
        sheet_spec = json.load(f)
    sheet_dir = os.path.dirname(sheet)
    def view_file(v):
        name = sheet_spec["views"][v]
        for p in (name, at(name), os.path.join(sheet_dir, name)):
            if os.path.isabs(p) and os.path.isfile(p):
                return p
        die(f"the {v} view {name} of the sheet does not exist")
    pdir = os.path.dirname(at(spec["parts"]))
    parts_dir = os.path.join(pdir, "parts") if os.path.isdir(os.path.join(pdir, "parts")) else pdir

    ids = [p["id"] for p in pmap["list"]]
    colours = {p["id"]: p["colour"] for p in pmap["list"]}
    collections = {p["id"]: (p.get("collections") or [None])[0] for p in pmap["list"]}
    want = o["parts"].split(",") if o["parts"] else ids
    for w in want:
        if w not in ids:
            die(f"part {w} is not in {spec['parts']}")
        if not collections[w]:
            die(f"part {w} names no collection in parts.json")
    if len(ids) > 15:
        die("more than 15 parts: join small ones")

    vox = float(o["voxel"])
    smooth = float(o["smooth"])
    if not (2 <= vox <= 6) or not (0 <= smooth <= 2):
        die("--voxel is 2 to 6 and --smooth 0 to 2")
    line = max(0.0, float(spec.get("outline", 2)))

    # the label map and the drawing of each view, on the sheet canvas
    labels, paint = {}, {}
    rgb_of = lambda h: tuple(int(h.lstrip("#")[i:i + 2], 16) for i in (0, 2, 4))
    for v in VIEWS:
        info = pmap["views"].get(v)
        if not info:
            die(f"the part map has no {v} view")
        lab = read_rgba(os.path.join(parts_dir, info["file"]))
        if lab.shape[:2] != (CANVAS["height"], CANVAS["width"]):
            die(f"{info['file']} is not on the sheet canvas")
        sil = lab[..., 3] >= 128
        code = np.zeros(sil.shape, np.int16)  # 0 outside, -1 inside but no part (left over), n+1 part n
        code[sil] = -1
        for n, pid in enumerate(ids):
            c = rgb_of(colours[pid])
            m = sil & (lab[..., 0] == c[0]) & (lab[..., 1] == c[1]) & (lab[..., 2] == c[2])
            code[m] = n + 1
        inner = erode(sil, round(line))
        code[~inner] = 0
        code = majority(code, len(ids))
        labels[v] = code
        paint[v] = on_canvas(read_rgba(view_file(v)))

    # the grid, in canvas pixels: x across the front view (+x the character's left), y front to back (-y the
    # front), z up from the feet row. Each view is centred on its own figure, as the sheet and the camera are.
    def extent(code, axis):
        cols = np.nonzero((code != 0).any(axis))[0]
        return cols.min(), cols.max()

    fx0, fx1 = extent(labels["front"], 0)
    lx0, lx1 = extent(labels["left"], 0)
    rows = np.nonzero((labels["front"] != 0).any(1) | (labels["left"] != 0).any(1))[0]
    half_w = max(fx1 - fx0, *(lambda a: (a[1] - a[0],))(extent(labels["back"], 0))) / 2 + vox
    half_d = max(lx1 - lx0, *(lambda a: (a[1] - a[0],))(extent(labels["right"], 0))) / 2 + vox
    zr0, zr1 = rows.min(), rows.max()
    nx, ny, nz = int(2 * half_w / vox) + 2, int(2 * half_d / vox) + 2, int((zr1 - zr0) / vox) + 3
    xs = (np.arange(nx) - (nx - 1) / 2) * vox  # canvas pixels from the figure's middle
    ys = (np.arange(ny) - (ny - 1) / 2) * vox
    zs = (CANVAS["feet"] - zr1) + np.arange(nz) * vox - vox  # pixels above the feet row
    centre = {v: (lambda e: (e[0] + e[1]) / 2)(extent(labels[v], 0)) for v in VIEWS}

    def sample(v, a, b):
        """The label of view v at the across-coordinate a (pixels) and height b (pixels above the feet row)."""
        code = labels[v]
        col = np.clip(np.round(centre[v] + a).astype(int), 0, CANVAS["width"] - 1)
        row = np.clip(np.round(CANVAS["feet"] - b).astype(int), 0, CANVAS["height"] - 1)
        return code[row, col]

    # how each view's across-coordinate follows the grid: front +x, back -x, left +y (camera at +x), right -y
    Z = zs[None, :]
    front = sample("front", xs[:, None], Z)    # (nx, nz)
    back = sample("back", -xs[:, None], Z)     # (nx, nz)
    left = sample("left", ys[:, None], Z)      # (ny, nz)
    right = sample("right", -ys[:, None], Z)   # (ny, nz)

    occ = (front != 0)[:, None, :] & (back != 0)[:, None, :] & (left != 0)[None, :, :] & (right != 0)[None, :, :]
    allowed = np.full(occ.shape, (1 << len(ids)) - 1, np.int32)
    full = allowed.copy()

    def visible_pass(view_codes, axis, reverse):
        """Carve along one view's lines of sight until the first voxel met can be the part the sheet shows."""
        nonlocal occ, allowed
        changed = 0
        code = view_codes
        want_bit = np.where(code > 0, 1 << (np.maximum(code, 1) - 1), 0).astype(np.int32)
        shape = occ.shape
        if axis == 1:
            wb = np.broadcast_to(want_bit[:, None, :], shape)
        else:
            wb = np.broadcast_to(want_bit[None, :, :], shape)
        o_ = occ if not reverse else np.flip(occ, axis)
        al = allowed if not reverse else np.flip(allowed, axis)
        w_ = wb if not reverse else np.flip(wb, axis)
        ok = o_ & ((al & w_) != 0)
        has_ok = ok.any(axis)
        first_ok = np.argmax(ok, axis)
        first_occ = np.argmax(o_, axis)
        has_occ = o_.any(axis)
        need = (w_.max(axis) > 0) & has_occ
        idx = np.arange(shape[axis])
        if axis == 1:
            before = idx[None, :, None] < first_ok[:, None, :]
            cut = before & o_ & (need & has_ok)[:, None, :]
        else:
            before = idx[:, None, None] < first_ok[None, :, :]
            cut = before & o_ & (need & has_ok)[None, :, :]
        changed += int(cut.sum())
        o_ = o_ & ~cut
        # the first voxel met is now the part the sheet shows
        sel = need & has_ok
        if axis == 1:
            ii, kk = np.nonzero(sel)
            jj = first_ok[ii, kk]
            al[ii, jj, kk] = w_[ii, jj, kk]
        else:
            jj, kk = np.nonzero(sel)
            ii = first_ok[jj, kk]
            al[ii, jj, kk] = w_[ii, jj, kk]
        if reverse:
            occ, allowed = np.ascontiguousarray(np.flip(o_, axis)), np.ascontiguousarray(np.flip(al, axis))
        else:
            occ, allowed = o_, al
        return changed

    for rnd in range(40):
        n = visible_pass(front, 1, False) + visible_pass(back, 1, True) + visible_pass(left, 0, True) + visible_pass(right, 0, False)
        if n == 0:
            break
    print(f"HULL carve rounds={rnd + 1} voxels={int(occ.sum())}")

    # a part for every voxel: the one a view saw, else the nearest one seen
    single = (allowed != full) & occ & ((allowed & (allowed - 1)) == 0)
    lab = np.full(occ.shape, -1, np.int16)
    for n in range(len(ids)):
        lab[single & (allowed == (1 << n))] = n
    for _ in range(400):
        todo = lab < 0
        if not todo.any():
            break
        grown = lab.copy()
        for ax in range(3):
            for sh in (1, -1):
                nb = np.roll(lab, sh, ax)
                take = (grown < 0) & todo & (nb >= 0)
                grown[take] = nb[take]
        lab = grown


    # the model's height and the scale the views are rendered at
    height = float(o["height"]) if o["height"] else None
    if height is None:
        meshes = [ob for ob in bpy.context.scene.objects if ob.type == "MESH" and not ob.name.endswith("_Hull")]
        zs_m = [(ob.matrix_world @ v.co).z for ob in meshes for v in ob.data.vertices] if meshes else []
        height = (max(zs_m) - min(zs_m)) if zs_m and max(zs_m) - min(zs_m) > 1e-3 else 1.8
    s = (CANVAS["body"] - 2 * line) / height       # canvas pixels per Blender unit, as render_views.py films
    z_base = line                                   # the inner outline's bottom sits `line` above the feet row

    # an atlas of the four drawings, so each face is painted from the view that faces it
    atlas_img = None
    if o["paint"]:
        W, H = CANVAS["width"], CANVAS["height"]
        atlas = np.zeros((2 * H, 2 * W, 4), np.uint8)
        slots = {"front": (0, 0), "left": (0, 1), "right": (1, 0), "back": (1, 1)}
        for v, (r_, c_) in slots.items():
            pic = paint[v].copy()
            # keep the owner's ink line off the surface edge: fill the outer band from inside
            sil = pic[..., 3] >= 128
            inner = erode(sil, round(line) + 2)
            band = sil & ~inner
            src = pic.copy()
            filled = inner.copy()
            for _ in range(int(line) + 6):
                if not (band & ~filled).any():
                    break
                for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    nb = np.roll(np.roll(src, dy, 0), dx, 1)
                    nbf = np.roll(np.roll(filled, dy, 0), dx, 1)
                    take = band & ~filled & nbf
                    src[take] = nb[take]
                    filled |= take
            src[..., 3] = 255
            atlas[r_ * H:(r_ + 1) * H, c_ * W:(c_ + 1) * W] = src
        name = f"{spec['id']}_SheetPaint"
        old = bpy.data.images.get(name)
        if old:
            bpy.data.images.remove(old)
        atlas_img = bpy.data.images.new(name, 2 * W, 2 * H, alpha=True)
        atlas_img.pixels.foreach_set((atlas[::-1].astype(np.float32) / 255).ravel())
        atlas_img.pack()

    # how deep each view first meets the model: a face is painted only from a view that sees it
    BIG = 1 << 20
    seen = {
        "front": np.where(occ.any(1), np.argmax(occ, 1), BIG),                                   # (nx, nz) along +y
        "back": np.where(occ.any(1), occ.shape[1] - 1 - np.argmax(np.flip(occ, 1), 1), -BIG),     # along -y
        "right": np.where(occ.any(0), np.argmax(occ, 0), BIG),                                   # (ny, nz) along +x
        "left": np.where(occ.any(0), occ.shape[0] - 1 - np.argmax(np.flip(occ, 0), 0), -BIG),     # along -x
    }

    def sees(v, g):
        i, j, k = (int(round(c)) for c in g)
        i, j, k = min(max(i, 0), nx - 1), min(max(j, 0), ny - 1), min(max(k, 0), nz - 1)
        if v == "front":
            return j - seen[v][i, k] <= 2
        if v == "back":
            return seen[v][i, k] - j <= 2
        if v == "right":
            return i - seen[v][j, k] <= 2
        return seen[v][j, k] - i <= 2

    # one skin for the whole figure, as an artist models it, then split into parts: no part pokes through another
    field = blur3(occ.astype(np.float32), smooth) if smooth > 0 else occ.astype(np.float32)
    # rounding pulls a surface in a little; the level below one half gives that back, so the outline stays on the sheet's
    verts_all, faces_all = surface_nets(field, 0.5 - 0.1 * min(smooth, 1.5) / 0.8 if smooth > 0 else 0.5)
    if not faces_all:
        die("the outlines leave nothing to build: check the part map")
    fa = np.array(faces_all)
    centres = verts_all[fa].mean(1)
    ci = np.clip(np.round(centres).astype(int), 0, np.array([nx - 1, ny - 1, nz - 1]))
    # each face's outward direction from the shape itself, the view that sees it best, and the part that view's
    # drawing shows there: the part comes from the owner's drawing, not from a guess inside the model
    g = np.stack(np.gradient(field), -1)
    nrm = -g[ci[:, 0], ci[:, 1], ci[:, 2]]
    nrm /= np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-9)
    gi, gj, gk = ci[:, 0], ci[:, 1], ci[:, 2]
    facing = {"front": -nrm[:, 1], "back": nrm[:, 1], "left": nrm[:, 0], "right": -nrm[:, 0]}
    visible = {
        "front": gj - seen["front"][gi, gk] <= 2,
        "back": seen["back"][gi, gk] - gj <= 2,
        "right": gi - seen["right"][gj, gk] <= 2,
        "left": seen["left"][gj, gk] - gi <= 2,
    }
    order = list(VIEWS)
    score = np.stack([np.where(visible[v] & (facing[v] > 0.05), facing[v] + 2, facing[v]) for v in order], 1)
    face_view = np.argmax(score, 1)
    cpx = np.empty_like(centres)
    cpx[:, 0] = np.interp(centres[:, 0], np.arange(nx), xs)
    cpx[:, 1] = np.interp(centres[:, 1], np.arange(ny), ys)
    cpx[:, 2] = np.interp(centres[:, 2], np.arange(nz), zs)
    across = {"front": cpx[:, 0], "back": -cpx[:, 0], "left": cpx[:, 1], "right": -cpx[:, 1]}
    face_part = lab[gi, gj, gk].astype(np.int32)
    for vi, v in enumerate(order):
        sel_v = face_view == vi
        code = sample(v, across[v][sel_v], cpx[sel_v, 2])
        fp = face_part[sel_v]
        fp[code > 0] = code[code > 0] - 1
        face_part[sel_v] = fp
    px_all = np.empty_like(verts_all)
    px_all[:, 0] = np.interp(verts_all[:, 0], np.arange(nx), xs)
    px_all[:, 1] = np.interp(verts_all[:, 1], np.arange(ny), ys)
    px_all[:, 2] = np.interp(verts_all[:, 2], np.arange(nz), zs)
    world_all = np.stack([px_all[:, 0] / s, px_all[:, 1] / s, (px_all[:, 2] - z_base) / s], 1)

    built = []
    for pid in want:
        n = ids.index(pid)
        pick = face_part == n
        sel = fa[pick]
        sel_view = face_view[pick]
        if len(sel) < 4:
            print(f"HULL {pid}: the sheet shows too little of it to build; model it by hand")
            continue
        used, inv = np.unique(sel.ravel(), return_inverse=True)
        world = world_all[used]
        faces = inv.reshape(sel.shape).tolist()
        col_name = collections[pid]
        col = bpy.data.collections.get(col_name)
        if col is None:
            col = bpy.data.collections.new(col_name)
            bpy.context.scene.collection.children.link(col)
        if not o["keep"]:
            for p_name in [c for c in (pmap["list"][n].get("collections") or [])]:
                c_ = bpy.data.collections.get(p_name)
                for ob_ in list(c_.all_objects) if c_ else []:
                    if ob_.type == "MESH" and ob_.name != f"{col_name}_Hull":
                        bpy.data.objects.remove(ob_, do_unlink=True)
        obj_name = f"{col_name}_Hull"
        old = bpy.data.objects.get(obj_name)
        if old is not None:
            bpy.data.objects.remove(old, do_unlink=True)
        me = bpy.data.meshes.new(obj_name)
        me.from_pydata([tuple(map(float, p)) for p in world], [], faces)
        me.validate()
        att = me.attributes.new("sheet_view", "INT", "FACE")
        att.data.foreach_set("value", np.asarray(sel_view, np.int32))
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        inner = [v for v in bm.verts if not v.is_boundary]  # the seams between parts stay shared
        for _ in range(2):  # relax the voxel steps without losing the outline
            bmesh.ops.smooth_vert(bm, verts=inner, factor=0.4, use_axis_x=True, use_axis_y=True, use_axis_z=True)
        bm.to_mesh(me)
        bm.free()
        for poly in me.polygons:
            poly.use_smooth = True
        ob = bpy.data.objects.new(obj_name, me)
        col.objects.link(ob)
        mat = bpy.data.materials.new(f"{obj_name}_Paint")
        mat.use_nodes = True
        # the owner's drawing already has its shading: render_views.py and film.py show it as drawn, never shaded twice
        mat["sheet_paint"] = atlas_img is not None
        bsdf = next(nd for nd in mat.node_tree.nodes if nd.type == "BSDF_PRINCIPLED")
        if atlas_img is not None:
            uv = me.uv_layers.new(name="Sheet")
            W, H = CANVAS["width"], CANVAS["height"]
            slots = {"front": (0, 0), "left": (0, 1), "right": (1, 0), "back": (1, 1)}
            centre_w = {v: centre[v] for v in VIEWS}
            views_of = np.zeros(len(me.polygons), np.int32)
            me.attributes["sheet_view"].data.foreach_get("value", views_of)
            for pi, poly in enumerate(me.polygons):
                v = order[int(views_of[pi])]
                r_, c_ = slots[v]
                for li in poly.loop_indices:
                    co = me.vertices[me.loops[li].vertex_index].co
                    a = {"front": co.x, "back": -co.x, "left": co.y, "right": -co.y}[v] * s
                    col_px = centre_w[v] + a
                    row_px = CANVAS["feet"] - (co.z * s + z_base)
                    uv.data[li].uv = ((c_ * W + col_px) / (2 * W), 1 - (r_ * H + row_px) / (2 * H))
            tex = mat.node_tree.nodes.new("ShaderNodeTexImage")
            tex.image = atlas_img
            tex.interpolation = "Closest"
            mat.node_tree.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        else:
            sel = [labels[v] == n + 1 for v in VIEWS]
            pix = np.concatenate([paint[v][..., :3][m_] for v, m_ in zip(VIEWS, sel)]) if any(m_.any() for m_ in sel) else np.array([[200, 200, 200]])
            med = np.median(pix, 0) / 255
            lin = [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in med]
            bsdf.inputs["Base Color"].default_value = (*lin, 1.0)
        me.materials.append(mat)
        built.append(f"{pid}={len(me.vertices)}v")
    bpy.ops.wm.save_mainfile()
    print(f"HULL built {' '.join(built)} scale={s:.1f}px/unit height={height:.3f} voxel={vox}px")


main()
