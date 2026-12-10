#!/usr/bin/env python3
"""Owns the proof of key_sprite.py's exit codes on three synthetic inputs built in a temp dir.

flat key background (JPEG, like seedream output) -> 0 and transparent corners
gradient background (not keyable)                -> 3
subject filling the whole frame                  -> 4
"""
import os
import subprocess
import sys
import tempfile

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
KEYER = os.path.join(HERE, "key_sprite.py")
SIDE = 512


def figure_on(background):
    img = background.copy()
    d = ImageDraw.Draw(img)
    d.ellipse((150, 260, 360, 470), fill=(60, 110, 200))
    d.ellipse((140, 60, 370, 300), fill=(250, 214, 180))
    d.ellipse((200, 150, 230, 200), fill=(30, 30, 40))
    d.ellipse((280, 150, 310, 200), fill=(30, 30, 40))
    return img


def run(raw, out):
    return subprocess.run([sys.executable, KEYER, raw, out, "--height", "200"], capture_output=True, text=True).returncode


def main():
    failures = 0
    with tempfile.TemporaryDirectory() as tmp:
        flat = figure_on(Image.new("RGB", (SIDE, SIDE), (255, 0, 255)))
        flat.save(os.path.join(tmp, "flat.jpg"), "JPEG", quality=85)
        grad = Image.new("RGB", (SIDE, SIDE))
        grad.putdata([(x // 2, 255 - y // 2, (x + y) // 4) for y in range(SIDE) for x in range(SIDE)])
        figure_on(grad).save(os.path.join(tmp, "gradient.png"))
        full = Image.new("RGB", (SIDE, SIDE), (255, 0, 255))
        ImageDraw.Draw(full).rectangle((2, 2, SIDE - 3, SIDE - 3), fill=(60, 110, 200))
        full.save(os.path.join(tmp, "full.png"))

        cases = [("flat-key-jpeg", "flat.jpg", 0), ("gradient-background", "gradient.png", 3), ("subject-fills-frame", "full.png", 4)]
        for name, src, want in cases:
            out = os.path.join(tmp, name + ".png")
            got = run(os.path.join(tmp, src), out)
            ok = got == want
            if ok and want == 0:
                im = Image.open(out)
                a = im.getchannel("A")
                corners = [a.getpixel((0, 0)), a.getpixel((im.width - 1, 0)), a.getpixel((0, im.height - 1)), a.getpixel((im.width - 1, im.height - 1))]
                ok = im.mode == "RGBA" and corners == [0, 0, 0, 0]
            failures += 0 if ok else 1
            print(f"{'MATCH   ' if ok else 'MISMATCH'} keyer:{name:<20} exit={got} expected={want}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
