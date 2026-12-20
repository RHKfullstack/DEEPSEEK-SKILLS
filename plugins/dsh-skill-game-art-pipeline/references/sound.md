# Sound for the game

Part of the `game-art-pipeline` skill. `<base>` and every other path mean the same as in its SKILL.md.

## Step 4b — sound

A game with no sound feels unfinished, and a game whose every sword, whip and sting makes the same beep
feels cheap. There are no presets here: the sound is designed for this game, from the owner's words.

**1. Ask.** What should the game sound like, which instruments, how should the attacks and the bosses
feel? If the owner gives only a few words, write three short directions and let them choose. Write their
words in `owner.words`.

**2. Design it** in `content/sound.json`. Copy the maker first; `--list` prints every name you can use:

```powershell
Copy-Item -Recurse <base>/scripts/sound tools/sound
node tools/sound/make.mjs --list
```

| Field | Meaning |
|---|---|
| `owner` | `{ words, approved }`: what they asked for, and what they said after listening |
| `title`, `identity` | the game, and one sentence on what its world sounds like: its materials and instruments |
| `space` | `{ size, wet, bright }` from 0 to 1: the room everything is heard in |
| `music.<id>` | `{ name, about, tempo, beats?, swing?, order, sections, bed? }` |
| `sections.<name>` | `{ bars, chords: "Em \| C G \| Am \| B7", parts: [...] }` |
| a part | `{ play: "flute", notes: "D5:1 G5:0.5 r:0.5" }` a tune, as note:beats; `as: "hold"` chords; `as: "broken", pattern: "1 3 5 3"` chord notes one by one; `as: "bass"` or `"pulse"` or a drum, with `rhythm: "X..x..o."` for one bar. Also `around`, `gain`, `swell: [0.4, 1]`, `fill` |
| `sfx.<id>` | `{ who?, name, about, layers: [...], loud?, room? }` |
| a layer | `{ do: "hit", on: "bark", size: 1.5, hard: 1, at: 0.02, gain: 0.8 }`. `swing` air, `crack` whip, `hit` a material, `thump` weight, `scatter` bits that fly, `squelch` slime, `buzz` wings, `cry` a voice, `sparkle` and `tune` notes, `rise`, `rumble`. Their own words are in `effects.mjs` |

Rules that make it sound like one real game:

- **One theme.** Write a tune of 4 to 8 bars that can be hummed. The hub plays it whole; the battle plays it
  in minor and faster; the boss turns it over, low and slow; level-up plays its first notes.
- **At least two sections and four parts**, and 45 seconds or more before the loop repeats.
- **Build a blow from what really happens:** what swings, what it hits, what flies off, and weight. A vine
  cracks and drops leaves; a slug slaps wet; a trunk shakes the ground. Two fighters never share one.
- **A fighter has** `attack` (it starts with the contact, because it plays when the blow lands), `voice`
  (hurt and fall) and, for a weapon or wings, `swing`. Name them on its picture's asset:
  `"sounds": { "attack": "atk_x", "voice": "vox_x", "swing": "swing_x" }`.
- Bosses are louder (`loud: -13`), larger (`size` 3 or more) and longer than others (`loud` is -15 if not given).
- Coins, buttons and rewards are notes of the key the music is in.

**3. Make it and let the owner listen.** You cannot hear. Never say that it sounds good; say what you made:

```powershell
node tools/sound/make.mjs --design content/sound.json
node tools/sound/make.mjs --design content/sound.json --board .work/sound-board.html
```

The page has a button for every sound, beside the picture of the one who makes it. Give it to the owner
and wait. Change what they name, with `--only <id>`, and make the page again: a sound that changed needs
a new yes (`A16`). Write their answer in `owner.approved`.

**4. List it.** One asset for each sound:

```json
{ "id": "atk_fernwhip", "kind": "sfx", "description": "a long vine that cracks and slaps, with leaves shaken loose",
  "source": "procedural", "generator": "tools/sound/make.mjs",
  "command": "node tools/sound/make.mjs --design content/sound.json --only atk_fernwhip",
  "file": "public/audio/atk_fernwhip.ogg", "alt": "public/audio/atk_fernwhip.mp3" }
```

If the owner wants real recorded instruments or sounds, use one of the next two ways for those and keep
the rest. Ask first: one costs money, the other downloads files.

**Music from `generate_video`.** The video tool writes a clip with native audio:
`wan3.0-video` makes up to 30 s, h264 + AAC. Every call is billed per second and cannot be
cancelled. **Ask the owner before each call**, and state the model, `seconds` and `size` (`480P` is
the cheapest; the picture is thrown away). Write the prompt for sound, not picture, and include the
asset description verbatim, for example: "Instrumental background music only, no voices, no
dialogue, no sound effects: a calm major-key village loop with a warm pad and a bouncy lead. A
still, softly lit village square."

Then cut the audio out:

```powershell
node <base>/scripts/music-from-video.mjs --in art/raw/music_town.mp4 --out public/audio/music_town.ogg --seconds 24
```

It cuts the audio, normalises it to -16 LUFS, fades both ends so the loop point does not click, and
writes `.ogg` plus `.mp3`. Record the asset as `source: "generated"`, with:

- `model`
- `prompt`: exactly as sent
- `raw`: the `.mp4`, which is the proof of generation
- `file` and `alt`

Listen to the result, or say in the report that you could not.

**A licensed track** (CC0 or bought) goes through `game-assets` like any licensed file.

Each scene names its sounds:

| Field | Meaning |
|---|---|
| `music` | the loop that plays when the scene opens; the runtime gate checks that it is playing (`R12`) |
| `altMusic` | loops the scene switches to from game data, such as boss music |
| `sfx` | the effects the scene plays |

A sound that no scene and no fighter lists is refused (`A11`). The gate decodes every sound with ffprobe and ffmpeg,
which must be on PATH (`winget install Gyan.FFmpeg`).
