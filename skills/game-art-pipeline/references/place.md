# Is the built place the one in the picture?

Part of the `game-art-pipeline` skill. `<base>` and every other path mean the same as in its SKILL.md.

## Step 4d — is the built place the one in the picture?

The place the game is played in is built in Blender after the owner's picture of it, never pasted in as a
picture. Seen from the camera the picture was seen from, it is held against that picture as a whole:

```powershell
node <base>/scripts/check-place.mjs --reference refs/<place>.png --render <the place drawn> --out .work/place/<place> --name <place>
```

Both pictures fill their frame. It takes out a small camera difference first, then refuses:

| Code | Refused when |
|---|---|
| W1 | the big shapes and lines of the place match less than 70% |
| W2 | colours are off: median distance above 8 or the worst tenth above 16, or one area has the wrong colour |
| W3 | something is there in one picture and not in the other: a house, a tree, a rock, a path |
| W4 | dirt: noise, scratches or specks where the reference is clean |
| W5 | another shape of picture, or a camera moved, turned or zoomed more than 2% |
| W6 | detail lost: windows, planks or leaves the render left blank |

It writes `compare.png`, `details.png`, `report.json` and a line in `rounds.jsonl`, like Step 4c. Look at
both every round, fix the place in Blender, and show nothing before `PLACE PASS`. After 12 failed rounds,
stop and show the owner the pictures and the problems.

**In a 2D game** the place is rendered into its layers with Blender, all from the same camera:

```powershell
& $blender --background --factory-startup --python-exit-code 1 --python <base>/scripts/render_place.py -- content/places/<place>.json --out public/places
node <base>/scripts/check-place.mjs --reference refs/<place>.png --render public/places/<place>.view.png
```

`content/places/<place>.json` names `model` (the `.blend`), `camera`, `reference`, `reference_given` (the
owner's words when they gave it), `size` (the reference's proportions) and `layers` back to front, each
with an `id` and the `collections` of the `.blend` in it; every object of the place is in one layer.
Each layer becomes an asset of kind `background` (the first) or `layer`, with `"source": "in-house"`,
`"author": "Blender, render_place.py"`, `"sourcePath": "<the .blend>"`, `"file": "public/places/<layer id>.png"`
and `"place": "public/places/<place>.json"`. `check-art` holds the view against the reference again and
checks that the layers stack back into it (`A20`). **In a 3D game** `game-engine-godot` draws its stage
from `stage.view` and holds it against `stage.reference` (`G15`).
