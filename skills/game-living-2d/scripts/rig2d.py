#!/usr/bin/env python3
"""Owns turning one cut-out cartoon picture into a living 2D body: parts, bones and a mesh that bends.

Usage:
  python rig2d.py --ruler PICTURE.png OUT.png      the picture with a 0-100 grid, to read the joints from
  python rig2d.py RIG.json [RIG.json ...] --out DIR [--check DIR] [--root .]
      RIG.json is written by hand (templates/rig.template.json). Writes DIR/<id>.json and DIR/<id>.png,
      and with --check a picture DIR/<id>.png of the parts and the bones. Look at it before you go on.

Exit codes: 0 written, 2 usage or a missing library, 3 a rig that cannot work (each reason is printed)
"""
import argparse
import hashlib
import json
import math
import os
import sys

try:
    import cv2
    import numpy as np
    from PIL import Image, ImageDraw, ImageFont
    from scipy import ndimage
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import dijkstra
except ImportError as err:  # pragma: no cover - environment check
    print(f"rig2d: {err.name} is missing: python -m pip install numpy scipy opencv-python-headless Pillow", file=sys.stderr)
    sys.exit(2)

VERSION = 1
WORK_HEIGHT = 512           # taller pictures are brought down to this; a game rarely shows more
SOLID = 0.35                # alpha from which a pixel belongs to the body
INK_WALL = 26.0             # how much harder it is to cross a dark line than to walk one pixel
CELL_SHARE = 1 / 30         # mesh cell as a share of the height
WEIGHT_POWER = 5            # higher: stiffer limbs, sharper bends
BONES_PER_POINT = 4
ISLAND_SHARE = 0.02         # a loose bit smaller than this share of its part goes to its neighbour
ROLES = {"body", "head", "arm", "weapon", "leg", "wing", "loose", "tail", "jaw"}
ATTACKS = {"slash", "stab", "bash", "whip", "slam", "bite", "ram", "sting", "flap", "cast", "shoot"}
MOVES = {"walk", "crawl", "fly", "hop"}
COLOURS = [(239, 83, 80), (66, 165, 245), (102, 187, 106), (255, 202, 40), (171, 71, 188), (255, 112, 67), (38, 198, 218), (141, 110, 99), (236, 64, 122), (156, 204, 101)]


def font(size):
    for name in ("arialbd.ttf", "DejaVuSans-Bold.ttf", "Arial Bold.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            pass
    return ImageFont.load_default()


def ruler(src, out):
    img = Image.open(src).convert("RGBA")
    height = 1000
    width = round(img.width * height / img.height)
    img = img.resize((width, height), Image.LANCZOS)
    sheet = Image.new("RGBA", (width + 50, height + 40), (205, 215, 205, 255))
    sheet.alpha_composite(img, (50, 40))
    draw = ImageDraw.Draw(sheet, "RGBA")
    face = font(20)
    for k in range(0, 101, 5):
        x, y, major = 50 + width * k / 100, 40 + height * k / 100, k % 10 == 0
        colour = (220, 0, 0, 170) if k % 50 == 0 else (0, 50, 255, 110) if major else (0, 50, 255, 45)
        draw.line((x, 40, x, 40 + height), fill=colour, width=2 if major else 1)
        draw.line((50, y, 50 + width, y), fill=colour, width=2 if major else 1)
        if major:
            draw.text((x - 12, 10), str(k), fill=(0, 0, 0, 255), font=face)
            draw.text((6, y - 12), str(k), fill=(0, 0, 0, 255), font=face)
    sheet.convert("RGB").save(out)
    print(f"RULER {out}: across and down are percent of the picture")


class Refused(Exception):
    pass


def load_picture(path):
    img = Image.open(path).convert("RGBA")
    if img.height > WORK_HEIGHT:
        img = img.resize((round(img.width * WORK_HEIGHT / img.height), WORK_HEIGHT), Image.LANCZOS)
    return np.asarray(img, dtype=np.float32) / 255


def walls(rgba):
    """The price of stepping on each pixel: dark lines inside the body are walls, so a part ends at its outline."""
    inside = rgba[..., 3] > SOLID  # outside, the rim's own colour goes on: a thin dark limb is not a line
    grey = cv2.cvtColor((spread(rgba[..., :3], inside) * 255).astype(np.uint8), cv2.COLOR_RGB2GRAY)
    size = max(5, round(rgba.shape[0] * 0.045)) | 1
    lines = cv2.morphologyEx(grey, cv2.MORPH_BLACKHAT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (size, size)))
    price = 1 + INK_WALL * np.clip(lines.astype(np.float32) / 90, 0, 1) ** 1.5
    # the outline on the rim is a wall too, or the head walks along it into the hand; a limb that is dark all
    # through has no lighter flesh beside it, so it stays free
    own = cv2.cvtColor((rgba[..., :3] * 255).astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32)
    low, mid = np.percentile(own[inside], [3, 50])
    dark = own < min(low + 35, (low + mid) / 2)
    width = max(1.5, rgba.shape[0] * 0.011)
    if (inside & ~dark).any():
        rim = inside & dark & (ndimage.distance_transform_edt(~(inside & ~dark)) <= 2 * width + 1) & (ndimage.distance_transform_edt(inside) <= 2.4 * width)
        price[rim] = np.maximum(price[rim], 1 + INK_WALL * 0.8)
    return price


def make_graph(solid, price):
    h, w = solid.shape
    ids = np.full((h, w), -1)
    ids[solid] = np.arange(solid.sum())
    rows, cols, vals = [], [], []
    for dy, dx, far in ((0, 1, 1), (1, 0, 1), (1, 1, 1.4142), (1, -1, 1.4142)):
        a = (slice(0, h - dy), slice(max(0, -dx), w - max(0, dx)))
        b = (slice(dy, h), slice(max(0, dx), w - max(0, -dx)))
        ok = solid[a] & solid[b]
        rows.append(ids[a][ok])
        cols.append(ids[b][ok])
        vals.append((price[a][ok] + price[b][ok]) / 2 * far)
    r, c, v = map(np.concatenate, (rows, cols, vals))
    n = int(solid.sum())
    return coo_matrix((np.r_[v, v], (np.r_[r, c], np.r_[c, r])), shape=(n, n)).tocsr(), ids


def along(a, b, shape):
    """How far each pixel is from the line a-b."""
    yy, xx = np.mgrid[0:shape[0], 0:shape[1]].astype(np.float32)
    dx, dy = b[0] - a[0], b[1] - a[1]
    t = np.clip(((xx - a[0]) * dx + (yy - a[1]) * dy) / max(1e-6, dx * dx + dy * dy), 0, 1)
    return np.hypot(xx - a[0] - t * dx, yy - a[1] - t * dy)


def read_rig(path, root):
    rig = json.load(open(path, encoding="utf-8"))
    bad = []
    for key in ("id", "picture", "faces", "moves", "bones", "attack"):
        if key not in rig:
            bad.append(f"{key} is missing")
    if bad:
        raise Refused(bad)
    if rig["faces"] not in ("left", "right"):
        bad.append('faces must be "left" or "right": where the picture looks')
    if rig["moves"] not in MOVES:
        bad.append(f"moves must be one of {', '.join(sorted(MOVES))}")
    if rig["attack"].get("how") not in ATTACKS:
        bad.append(f"attack.how must be one of {', '.join(sorted(ATTACKS))}")
    picture = os.path.join(root, rig["picture"])
    if not os.path.isfile(picture):
        bad.append(f"no picture at {picture}")
    bones = rig["bones"]
    if "body" not in bones:
        bad.append('a bone called "body" is needed; every other bone hangs on it')
    for name, b in bones.items():
        b.setdefault("role", "body" if name == "body" else None)
        if b["role"] not in ROLES:
            bad.append(f"bones.{name}.role must be one of {', '.join(sorted(ROLES))}")
        if name != "body" and b.setdefault("of", "body") not in bones:
            bad.append(f"bones.{name}.of names no bone")
        for key, what in (("area", "around the piece"), ("under", "around the body below the piece (or one number: how far it goes on, in percent)")):
            ring = b.get(key)
            if isinstance(ring, (int, float)) and key == "under":
                continue
            if ring is not None and not (isinstance(ring, list) and len(ring) >= 3 and all(isinstance(p, list) and len(p) == 2 for p in ring)):
                bad.append(f"bones.{name}.{key} must be three or more [across, down] points {what}")
        for end in ("from", "to"):
            if not (isinstance(b.get(end), list) and len(b[end]) == 2 and all(isinstance(v, (int, float)) and -5 <= v <= 105 for v in b[end])):
                bad.append(f"bones.{name}.{end} must be [across, down] in percent")
    using = rig["attack"].get("with")
    if using is not None and using not in bones:
        bad.append("attack.with names no bone")
    if bad:
        raise Refused(bad)
    order, seen = [], set()
    def add(name, chain=()):
        if name in chain:
            raise Refused([f"bones.{name} hangs on itself"])
        if name in seen:
            return
        if name != "body":
            add(bones[name]["of"], (*chain, name))
        seen.add(name)
        order.append(name)
    for name in bones:
        add(name)
    return rig, picture, order


def spread(values, known):
    """Gives every pixel the value of the nearest known one."""
    where = ndimage.distance_transform_edt(~known, return_distances=False, return_indices=True)
    return values[tuple(where)]


def build(path, out, check, root):
    rig, picture, order = read_rig(path, root)
    rgba = load_picture(picture)
    h, w = rgba.shape[:2]
    solid = rgba[..., 3] > SOLID
    labels, count = ndimage.label(solid, np.ones((3, 3)))
    if count > 1:  # bits that float free (a crown, a spark) are joined to the body, so the walk reaches them
        sizes = ndimage.sum(solid, labels, range(1, count + 1))
        main = labels == 1 + int(np.argmax(sizes))
        for k in range(1, count + 1):
            bit = labels == k
            if bit.sum() and not (bit & main).any():
                d, idx = ndimage.distance_transform_edt(~main, return_indices=True)
                ys, xs = np.nonzero(bit)
                i = int(np.argmin(d[ys, xs]))
                cv_mask = np.zeros((h, w), np.uint8)
                cv2.line(cv_mask, (int(xs[i]), int(ys[i])), (int(idx[1][ys[i], xs[i]]), int(idx[0][ys[i], xs[i]])), 1, 2)
                solid |= cv_mask > 0
    price = walls(rgba)
    graph, ids = make_graph(solid, price)
    depth = ndimage.distance_transform_edt(solid)
    px = lambda p: (p[0] / 100 * (w - 1), p[1] / 100 * (h - 1))
    bones = []
    for name in order:
        b = rig["bones"][name]
        a, z = px(b["from"]), px(b["to"])
        length = max(2.0, math.dist(a, z))
        if "thick" in b:
            thick = b["thick"] / 100 * h / 2
        else:
            on = [depth[min(h - 1, max(0, round(a[1] + (z[1] - a[1]) * t))), min(w - 1, max(0, round(a[0] + (z[0] - a[0]) * t)))] for t in np.linspace(0.15, 0.85, 9)]
            thick = float(np.median(on)) * 0.6
            if b.get("cut"):
                thick = min(thick, length * 0.22)
        bones.append({"name": name, "a": a, "z": z, "len": length, "thick": max(1.5, thick), "cut": bool(b.get("cut")), **{k: b.get(k) for k in ("of", "role", "behind", "stiff")}})
    index = {b["name"]: i for i, b in enumerate(bones)}
    lines = np.stack([along(b["a"], b["z"], (h, w)) for b in bones])
    owner = np.argmin(lines / np.array([b["thick"] for b in bones])[:, None, None], axis=0)
    claimed = np.full((h, w), -1)  # an "area" says for certain what belongs to a bone, and what does not
    for i, b in enumerate(bones):
        if rig["bones"][b["name"]].get("area"):
            poly = np.zeros((h, w), np.uint8)
            cv2.fillPoly(poly, [np.array([px(p) for p in rig["bones"][b["name"]]["area"]], np.int32)], 1)
            b["area"] = (poly > 0) & solid
            claimed[b["area"]] = i
    dist = np.full((len(bones), h, w), np.inf, np.float32)
    bad = []
    for i, b in enumerate(bones):
        seeds = solid & (owner == i) & (lines[i] <= b["thick"]) & ((claimed < 0) | (claimed == i))
        if "area" in b:
            seeds = claimed == i
        elif seeds.any() and b["thick"] > h * 0.03:  # a wide head must not claim a blade it only floats beside
            line = solid & (lines[i] <= 2.5)
            if line.any():
                walk = np.full((h, w), np.inf)
                walk[solid] = dijkstra(graph, indices=ids[line], min_only=True, limit=b["thick"] * 1.5)
                seeds &= np.isfinite(walk)
        if not seeds.any():
            seeds = solid & (lines[i] <= 2.5)
        if not seeds.any():
            bad.append(f"bones.{b['name']}: no part of the body lies under this line")
            continue
        d = dijkstra(graph, indices=ids[seeds], min_only=True)
        dist[i][solid] = d
    if bad:
        raise Refused(bad)
    pick = dist.copy()
    for i, b in enumerate(bones):
        if "area" in b:  # nothing outside the area, save the limbs that hang on it
            pick[i][~b["area"]] = np.inf
    for i in range(len(bones)):
        pick[i][(claimed >= 0) & (claimed != i)] = np.inf
    nearest = np.argmin(pick, axis=0)
    group = [0] * len(bones)  # which piece of the picture each bone moves; 0 is the uncut rest
    pieces = [None]
    for i, b in enumerate(bones):
        if b["cut"]:
            group[i] = len(pieces)
            pieces.append(i)
        elif b["of"] is not None:
            group[i] = group[index[b["of"]]]
    group = np.array(group)
    part = np.where(solid, group[nearest], -1)
    for g in range(len(pieces)):  # loose crumbs join the piece around them
        lab, n = ndimage.label(part == g, np.ones((3, 3)))
        if n < 2:
            continue
        sizes = ndimage.sum(part == g, lab, range(1, n + 1))
        for k, s in enumerate(sizes, 1):
            if s < sizes.max() * (0.35 if g else ISLAND_SHARE):
                crumb = lab == k
                ring = ndimage.binary_dilation(crumb, iterations=2) & ~crumb & solid
                around = part[ring]
                if around.size:
                    part[crumb] = np.bincount(around).argmax()
    ink = price > 1 + INK_WALL * 0.25
    ink_colour = np.median(rgba[solid & ink][:, :3], axis=0) if (solid & ink).any() else np.array([0.1, 0.08, 0.08])
    line_width = max(1.5, h * 0.011)
    if len(pieces) > 1:  # every outline goes with the flesh it goes around; a shared one with the piece in front
        far = []
        for g, top in enumerate(pieces):
            flesh = (part == g) & ~ink
            flesh = flesh if flesh.sum() > 12 else part == g
            front = 0 if top is None else -1 if bones[top]["behind"] else 1
            far.append(ndimage.distance_transform_edt(~flesh) - front * line_width * 0.9 if flesh.any() else np.full((h, w), np.inf))
        edge = ink & solid & (claimed < 0)
        part[edge] = np.argmin(far, axis=0)[edge]
    layers = []
    for g, top in enumerate(pieces):
        mask = part == g
        if not mask.any():
            raise Refused([f"bones.{bones[top]['name']}: cutting it leaves nothing; give it a larger \"thick\" or move its line"])
        layers.append({"g": g, "name": "rest" if top is None else bones[top]["name"], "behind": bool(top is not None and bones[top]["behind"]), "mask": mask, "img": np.dstack([rgba[..., :3], rgba[..., 3] * mask])})
    rest = layers[0]
    soft = lambda c: cv2.GaussianBlur(c, (0, 0), max(0.8, h * 0.004))
    for lay in layers[1:]:
        b = bones[pieces[lay["g"]]]
        inner = ndimage.distance_transform_edt(lay["mask"])
        wide = 2 * float(np.median(inner[lay["mask"]]))
        under = rig["bones"][b["name"]].get("under") or 0
        reach = max(3.0, (under / 100 * h if not isinstance(under, list) else 0) or (wide * 1.1 if lay["behind"] else float(inner.max()) * 2.3))
        if lay["behind"]:  # it goes on a little under the body, so no gap opens when it turns
            gap = ndimage.distance_transform_edt(~lay["mask"])
            joint = np.hypot(*(np.mgrid[0:h, 0:w] - np.array([b["a"][1], b["a"][0]])[:, None, None]))
            grown = rest["mask"] & ((gap <= 2) | ((gap <= reach) & (joint <= max(reach * 1.6, wide, b["len"] * 0.6))))
            paint = soft(spread(rgba[..., :3], lay["mask"] & ~ink if (lay["mask"] & ~ink).any() else lay["mask"]))
            lay["img"][grown, :3] = paint[grown]
            lay["img"][grown, 3] = 1
            lay["mask"] = lay["mask"] | grown
        else:  # the body is painted on where this piece covered it
            near = rest["mask"] & ~ink
            hull = cv2.morphologyEx(rest["mask"].astype(np.uint8), cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (int(reach * 2) | 1,) * 2)) > 0
            if isinstance(under, list):  # the owner of the rig drew what the body looks like below it
                drawn = np.zeros((h, w), np.uint8)
                cv2.fillPoly(drawn, [np.array([px(p) for p in under], np.int32)], 1)
                hull = drawn > 0
            bare = lay["mask"] & (hull | (ndimage.distance_transform_edt(~rest["mask"]) <= max(2.0, line_width)))
            paint = soft(spread(rgba[..., :3], near if near.any() else rest["mask"]))
            rest["img"][bare, :3] = paint[bare]
            rest["img"][bare, 3] = 1
            whole = rest["mask"] | bare
            rim = bare & (ndimage.distance_transform_edt(whole) <= line_width)
            rest["img"][rim, :3] = ink_colour
            rest["mask"] = whole
    lids = eyelids(rig, rgba, ink_colour, px, h, w)
    cell = max(4.0, h * CELL_SHARE)
    meshes = []
    for lay in [x for x in layers if x["behind"]] + [rest] + [x for x in layers[1:] if not x["behind"]]:
        mine = np.nonzero(group == lay["g"])[0].tolist()
        if lay["g"]:
            parent = index[bones[pieces[lay["g"]]]["of"]]
            root_at = np.hypot(*(np.mgrid[0:h, 0:w] - np.array([bones[pieces[lay["g"]]]["a"][1], bones[pieces[lay["g"]]]["a"][0]])[:, None, None]))
        meshes.append(mesh(lay, mine, dist, cell, h, w, bones))
    blink = [mesh({"img": im, "mask": im[..., 3] > 0.02, "name": "lid", "g": 0}, np.nonzero(group == 0)[0].tolist(), dist, cell, h, w, bones) for im in lids]
    sheet, where = pack([*meshes, *blink], h, w)
    data = {
        "v": VERSION, "id": rig["id"], "picture": rig["picture"], "sha": hashlib.sha256(open(picture, "rb").read()).hexdigest()[:16],
        "size": [w, h], "faces": rig["faces"], "moves": rig["moves"], "attack": rig["attack"], "weight": rig.get("weight", 1), "hover": rig.get("hover", 0),
        "ground": [round(float(np.median(np.nonzero(solid)[1])), 1), round(float(np.nonzero(solid.any(axis=1))[0].max()), 1)],
        "bones": [{"id": b["name"], "of": -1 if b["of"] is None else index[b["of"]], "role": b["role"], "a": [round(v, 1) for v in b["a"]], "b": [round(v, 1) for v in b["z"]], **({"cut": 1} if b["cut"] or group[i] else {}), **({"stiff": b["stiff"]} if b["stiff"] else {})} for i, b in enumerate(bones)],
        "parts": [pack_part(m, where[k]) for k, m in enumerate(meshes)], "lids": [pack_part(m, where[len(meshes) + k]) for k, m in enumerate(blink)],
        "sheet": [sheet.shape[1], sheet.shape[0]], **where["extra"],
    }
    os.makedirs(out, exist_ok=True)
    base = os.path.join(out, rig["id"])
    Image.fromarray((np.clip(sheet, 0, 1) * 255).astype(np.uint8)).save(base + ".png", optimize=True)
    with open(base + ".json", "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, separators=(",", ":"))
    if check:
        os.makedirs(check, exist_ok=True)
        picture_of(rig, rgba, part, pieces, bones, layers, px, os.path.join(check, rig["id"] + ".png"))
    share = [round(float((part == g).sum() / solid.sum()) * 100) for g in range(len(pieces))]
    print(f"RIG {rig['id']}: {len(bones)} bones, pieces {', '.join(f'{l['name']} {s}%' for l, s in zip(layers, share))}, {sum(len(m['xy']) for m in meshes)} points, {os.path.getsize(base + '.json') // 1024} KB")


def eyelids(rig, rgba, ink, px, h, w):
    out = []
    for e in rig.get("eyes", []):
        (cx, cy), rx, ry = px(e[:2]), max(2.0, e[2] / 200 * w), max(2.0, e[3] / 200 * h)
        yy, xx = np.mgrid[0:h, 0:w]
        inside = ((xx - cx) / (rx * 1.12)) ** 2 + ((yy - cy) / (ry * 1.12)) ** 2
        hole = (inside <= 1) & (rgba[..., 3] > SOLID)
        ring = (inside > 1.05) & (inside <= 1.9) & (rgba[..., 3] > SOLID)
        below = ring & (yy > cy)
        light = rgba[..., :3].sum(axis=2)
        use = below if below.sum() > 6 else ring
        if not use.any() or not hole.any():
            continue
        skin = np.median(rgba[use & (light >= np.median(light[use]))][:, :3], axis=0)
        img = np.zeros((h, w, 4), np.float32)
        img[..., :3] = skin
        img[..., 3] = np.clip((1.0 - np.sqrt(inside)) * min(rx, ry) / 1.2, 0, 1) * (rgba[..., 3] > SOLID)
        line = np.zeros((h * 4, w * 4), np.uint8)
        cv2.ellipse(line, (round(cx * 4), round((cy - ry * 0.05) * 4)), (round(rx * 3.6), round(ry * 1.9)), 0, 18, 162, 255, max(4, round(h * 0.012 * 4)), cv2.LINE_AA)
        stroke = cv2.resize(line, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32)[..., None] / 255
        img[..., :3] = img[..., :3] * (1 - stroke) + ink * stroke
        img[..., 3] = np.maximum(img[..., 3], stroke[..., 0])
        out.append(img)
    return out


def mesh(lay, mine, dist, cell, h, w, bones):
    mask = lay["img"][..., 3] > 0.02
    ys, xs = np.nonzero(mask)
    x0, x1, y0, y1 = xs.min() - 1, xs.max() + 2, ys.min() - 1, ys.max() + 2
    nx, ny = max(1, math.ceil((x1 - x0) / cell)), max(1, math.ceil((y1 - y0) / cell))
    gx, gy = np.linspace(x0, x1, nx + 1), np.linspace(y0, y1, ny + 1)
    used, quads, xy, seat = {}, [], [], []
    d = dist[mine]
    reach = np.isfinite(d).all(axis=0) & lay["mask"] if np.isfinite(d).all(axis=0).any() else lay["mask"]
    if not reach.any():
        reach = np.isfinite(d).all(axis=0)
    near = ndimage.distance_transform_edt(~reach, return_distances=False, return_indices=True)
    def point(i, j):
        if (i, j) not in used:
            used[(i, j)] = len(xy)
            x, y = float(gx[i]), float(gy[j])
            cx, cy = min(w - 1, max(0, round(x))), min(h - 1, max(0, round(y)))
            sy, sx = near[0][cy, cx], near[1][cy, cx]
            v = d[:, sy, sx] + 1.5
            k = (v.min() / v) ** WEIGHT_POWER
            top = np.argsort(-k)[:BONES_PER_POINT]
            k = k[top] / k[top].sum()
            xy.append((x, y))
            seat.append([(mine[t], float(s)) for t, s in zip(top, k) if s > 0.02])
        return used[(i, j)]
    for j in range(ny):
        for i in range(nx):
            if mask[max(0, int(gy[j])):int(math.ceil(gy[j + 1])) + 1, max(0, int(gx[i])):int(math.ceil(gx[i + 1])) + 1].any():
                quads.append([point(i, j), point(i + 1, j), point(i, j + 1), point(i + 1, j + 1)])
    return {"name": lay["name"], "img": lay["img"], "xy": xy, "seat": seat, "quads": quads, "box": (max(0, x0), max(0, y0), min(w, x1), min(h, y1))}


def pack(meshes, h, w):
    """All pieces on one texture, plus the soft shadow and the trail of a blow."""
    pad, boxes = 3, []
    shade = np.zeros((24, 96, 4), np.float32)
    yy, xx = np.mgrid[0:24, 0:96]
    shade[..., 3] = np.clip(1.15 - np.hypot((xx - 47.5) / 47.5, (yy - 11.5) / 11.5), 0, 1) ** 1.2 * 0.42
    trail = np.ones((24, 64, 4), np.float32)
    ty, tx = np.mgrid[0:24, 0:64]
    trail[..., 3] = (tx / 63) ** 1.4 * np.sin(np.pi * np.clip((ty + 0.5) / 24, 0, 1)) ** 0.7
    tiles = [(k, m["img"][m["box"][1]:m["box"][3], m["box"][0]:m["box"][2]]) for k, m in enumerate(meshes)] + [("shade", shade), ("trail", trail)]
    tiles.sort(key=lambda t: -t[1].shape[0])
    width = max(256, 2 ** math.ceil(math.log2(max(t[1].shape[1] for t in tiles) + 2 * pad)), 2 ** math.ceil(math.log2(math.sqrt(sum((t[1].shape[0] + pad) * (t[1].shape[1] + pad) for t in tiles)))))
    x = y = pad
    row = 0
    spots = {}
    for key, tile in tiles:
        if x + tile.shape[1] + pad > width:
            x, y, row = pad, y + row + pad, 0
        spots[key] = (x, y)
        x += tile.shape[1] + pad
        row = max(row, tile.shape[0])
    sheet = np.zeros((y + row + pad, width, 4), np.float32)
    for key, tile in tiles:
        sx, sy = spots[key]
        sheet[sy:sy + tile.shape[0], sx:sx + tile.shape[1]] = tile
    clear = sheet[..., 3] <= 0.004  # the colour next to an edge goes on outside it, so no dark rim shows
    sheet[..., :3][clear] = spread(sheet[..., :3], ~clear)[clear]
    where = {k: spots[k] for k in range(len(meshes))}
    where["extra"] = {"shade": [*spots["shade"], 96, 24], "trail": [*spots["trail"], 64, 24]}
    return sheet, where


def pack_part(m, at):
    xy = [round(v, 1) for p in m["xy"] for v in p]
    move = [round(at[0] - float(m["box"][0]), 2), round(at[1] - float(m["box"][1]), 2)]  # texture position = point + move
    seats = [[v for bone, share in s for v in (bone, round(share, 3))] for s in m["seat"]]
    return {"name": m["name"], "xy": xy, "uv": move, "on": seats, "quads": [i for q in m["quads"] for i in q]}


def picture_of(rig, rgba, part, pieces, bones, layers, px, out):
    h, w = part.shape
    scale = max(1, round(900 / h))
    tint = rgba[..., :3] * rgba[..., 3:] + 0.82 * (1 - rgba[..., 3:])
    for g in range(1, len(pieces)):
        m = part == g
        tint[m] = tint[m] * 0.45 + np.array(COLOURS[(g - 1) % len(COLOURS)]) / 255 * 0.55
    left = Image.fromarray((np.clip(tint, 0, 1) * 255).astype(np.uint8)).resize((w * scale, h * scale), Image.LANCZOS)
    draw = ImageDraw.Draw(left)
    face = font(18)
    for b in bones:
        a, z = [(p[0] * scale, p[1] * scale) for p in (b["a"], b["z"])]
        draw.line((*a, *z), fill=(255, 255, 255), width=7)
        draw.line((*a, *z), fill=(20, 20, 20), width=3)
        draw.ellipse((a[0] - 7, a[1] - 7, a[0] + 7, a[1] + 7), fill=(255, 255, 255), outline=(20, 20, 20), width=3)
    for b in bones:
        mid = ((b["a"][0] + b["z"][0]) / 2 * scale + 8, (b["a"][1] + b["z"][1]) / 2 * scale - 8)
        draw.text(mid, b["name"], fill=(255, 255, 255), font=face, stroke_width=3, stroke_fill=(20, 20, 20))
    for e in rig.get("eyes", []):
        c, rx, ry = px(e[:2]), e[2] / 200 * w, e[3] / 200 * h
        draw.ellipse(((c[0] - rx) * scale, (c[1] - ry) * scale, (c[0] + rx) * scale, (c[1] + ry) * scale), outline=(255, 0, 255), width=3)
    tiles = [left]
    for lay in layers:
        im = lay["img"]
        flat = im[..., :3] * im[..., 3:] + np.array([0.62, 0.72, 0.66]) * (1 - im[..., 3:])
        t = Image.fromarray((np.clip(flat, 0, 1) * 255).astype(np.uint8)).resize((round(w * scale * 0.5), round(h * scale * 0.5)), Image.LANCZOS)
        ImageDraw.Draw(t).text((8, 6), lay["name"] + (" (behind)" if lay["behind"] else ""), fill=(255, 255, 255), font=face, stroke_width=3, stroke_fill=(20, 20, 20))
        tiles.append(t)
    cols = max(1, math.ceil((len(tiles) - 1) / 2))
    sheet = Image.new("RGB", (tiles[0].width + cols * (tiles[1].width + 6) + 6, tiles[0].height + 6), (40, 44, 42))
    sheet.paste(tiles[0], (0, 0))
    for k, t in enumerate(tiles[1:]):
        sheet.paste(t, (tiles[0].width + 6 + (k // 2) * (t.width + 6), (k % 2) * (t.height + 6)))
    sheet.save(out)


def main():
    ap = argparse.ArgumentParser(add_help=True)
    ap.add_argument("--ruler", nargs=2, metavar=("PICTURE", "OUT"))
    ap.add_argument("rigs", nargs="*")
    ap.add_argument("--out")
    ap.add_argument("--check")
    ap.add_argument("--root", default=".")
    args = ap.parse_args()
    if args.ruler:
        ruler(*args.ruler)
        return 0
    if not args.rigs or not args.out:
        print("usage: rig2d.py --ruler PICTURE OUT | rig2d.py RIG.json ... --out DIR [--check DIR]", file=sys.stderr)
        return 2
    code = 0
    for path in args.rigs:
        try:
            build(path, args.out, args.check, args.root)
        except Refused as err:
            code = 3
            for why in err.args[0]:
                print(f"REFUSED {path}: {why}")
    return code


if __name__ == "__main__":
    sys.exit(main())
