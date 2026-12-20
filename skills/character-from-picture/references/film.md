# Filming the character

Part of the `character-from-picture` skill. `<base>` and every other path mean the same as in its SKILL.md.

## Step 8 - filming the character for a video or a turntable

A video shows the character the owner said yes to, in the very look it was judged in. Film it only with `film.py`:

```
blender -b --factory-startup --python-exit-code 1 --python <base>/scripts/film.py -- characters/<id>.json --out .work/film/<shot> [--clip walk] [--orbit 360] [--frames 1-48] [--size 1920x1080] [--background #f4efe6]
```

It refuses a character without `CHARACTER PASS` or a model changed after it, and films with render_views.py's own
cel colour, shadow tone and ink line, at the same line width on the body, with an orthographic camera that follows
the character. `--clip` plays an action of the model's armature, such as the walk the owner asked for, and
`--orbit 360` turns the camera all the way around. Never light the model with studio lights and its raw materials,
never add bloom, soft shadows or ambient occlusion over it, and never film another copy of it: each of those makes
a plastic or clay figure, another character. Lay the frames into the video as they are (`motion-and-video`), and
give that skill's spec the `film.json` next to the frames. Before the video is shown, open frame 1, a middle frame
and the last one and set them beside `refs/<id>/turnaround/sheet.png`: the same face, eyes drawn on the face, the
same colours and the same line.

```
node <base>/scripts/check-character.mjs --verify .work/character/<id>/character-report.json --model models/<id>.blend --film .work/film/<shot>/film.json
```
