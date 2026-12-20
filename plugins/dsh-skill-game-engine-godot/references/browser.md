# A 3D game in a browser

Part of the `game-engine-godot` skill. `<base>` and every other path mean the same as in its SKILL.md.

## A game in a browser

The rules and the menus stay in the page (`game-engine-web`, and `game-genre-idle-rpg` for an idle RPG).
The living world is a Godot stage under the page's see-through canvas.

1. Make the Godot project in `stage3d/` and set `run/main_scene` to `res://battle.tscn`. The stage has no
   rules: the page tells it what happened, and it answers when the blow has been seen.
2. Name every entry in `cast` after the inventory id of its picture. List everyone under `player`,
   `allies`, `pets` or `foes`, and leave `controls` empty.
3. Export the preset "Web" to `public/stage/index.html` and copy `templates/web/living-stage.js` to `src/`.
   Its header lists the commands.
4. In `content/game-content.json`, give each scene played on the stage `"living": "stage3d/design.json"`.
5. Run the gate on the exported folder: `check-godot.mjs --root stage3d --web public/stage`.

The browser uses a plainer renderer. Keep `look.gd`, fade added light to black and not to transparent,
and put a font file in `look.font_file` when Godot draws words.
