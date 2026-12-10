---
name: game-assets
description: Use when adding art, audio or fonts to a game, or when an asset pack arrives with unclear licensing. Ships a per-file licence and provenance manifest whose gate recomputes sha256 against the bytes that ship and refuses any imported file without a record.
---

# Game Assets

An asset without a licence record is a liability. An asset without a hash is a record about a
filename, not about the bytes that ship. Both arrive through the same door: someone downloads a
pack and puts it in the project.

This skill ships its gate. Every path below is relative to the base directory the loader prints
for this skill.

```
scripts/check-assets.ps1               the gate: exits 1 and refuses the build
scripts/run-fixtures.ps1               proves the gate still refuses what it claims to refuse
templates/asset-manifest.schema.json   the contract, for editors and other tooling
templates/asset-manifest.template.json starting point; every REPLACE: value fails the gate
templates/credits.template.md          the human record a store reviewer reads
```

## Phase 0 - the record is the artifact

`assets/asset-manifest.json` is the licence chain. One entry per shipped file. No entry, no ship.

Run it from the project root:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File <skill>/scripts/check-assets.ps1 -Root .
powershell -NoProfile -ExecutionPolicy Bypass -File <skill>/scripts/check-assets.ps1 -Root . -Strict
```

Exit codes: `0` pass (warnings allowed), `1` at least one error - the build must not ship, `2` the
`-Root` argument is not a directory. `-Json` returns the same findings for CI. `-NoHash` skips byte
verification and says so as warning `W04`; it exists for a tree whose binaries are not fetched
(LFS), and it is never the mode a release is proven in.

The gate runs on Windows PowerShell 5.1, which is the version it was verified on; it uses no
PowerShell 7-only syntax, but it has not been executed on PowerShell 7 in this build. Its own
proof is `scripts/run-fixtures.ps1`: seven cases - one clean project, four refused, one accepted
with a warning, and that same one refused under `-Strict` - with exit 0 only when every case
matches. Run it after any edit to the gate.

### Required fields, one shipped file

| Field | Required | What the gate does |
|---|---|---|
| `path` | always | Must be under `layers.importRoot`, resolve inside the project root, exist on disk, use a lowercase `[a-z0-9_]` filename, and appear once. A file in the import tree with no entry is `E27` - it does not ship. |
| `kind` | always | `sprite`, `texture`, `model`, `audio`, `font`, `ui`. |
| `license` | always | Closed vocabulary in Phase 1. `CC-BY` with no version is `E04`, not a licence. |
| `sourceUrl` | always | Absolute `http(s)` URL recorded at download time, or exactly `in-house`. |
| `author` | always | The person or studio the licence names. |
| `sha256` | always | 64 lowercase hex, recomputed from the bytes. A mismatch is `E14`. Renaming the file is not an edit to the record - it breaks the match, which is the point. |
| `modified` | always | Boolean. `true` requires `modifications` (`E26`). |
| `importPreset` | always | Must be a key in `importPresets`: the committed import settings. |
| `attribution` | licence-dependent | Required wherever a credit is owed; must name the author, the licence, and carry a link (`E06`); must appear verbatim in the credits record (`E07`). |
| `licenseFile` | licence-dependent | Path to the licence text in the repo; the file must exist (`E09`). |
| `licenseHolder` | purchased, commissioned | The party that granted the right, as written in the instrument (`E10`). |
| `legalReview` | CC-BY-SA-3.0, CC-BY-SA-4.0 | `{reviewed: true, reference: <path that exists>, date: YYYY-MM-DD}` (`E11`). |
| `sourcePath` | optional | Editable source under `sourceRoot`; must exist. |
| `bus`, `loop`, loop points | audio | Bus must be declared in `audio.buses`; a looping clip records `loopStartSample` and `loopEndSample` (`E20`, `E23`). |
| `covers` | font | Locale codes the face covers. The union of faces must cover `localization.locales` (`E24`). |
| `reservedFontName` | modified OFL font | Must be `false`: a Modified Version may not use the Reserved Font Name (`E25`). |

Start from `templates/asset-manifest.template.json`. It is intentionally invalid: every `REPLACE:`
value fails with `E03`/`E01` until it is replaced with a real record. A template that passes the
gate would be a template nobody fills in.

**EVIDENCE:** `assets/asset-manifest.json` plus `scripts/check-assets.ps1 -Root .` exiting 0 and
printing `PASS <n> asset(s) recorded; hashes verified`.

### If the repo already has assets and no record

1. `check-assets.ps1 -Root .` fails with `E01` or a list of `E27`. That list is the worklist.
2. For each path, recover the source URL and licence from download history, the pack's own licence
   file, or the purchase record; record it. If none of the three exists, the asset is unusable for
   a shipping build - it is removed, not guessed at.
3. Compute the hash only after the file is final. The hash records what ships, so it is the last
   field written and the first field checked.
4. Re-run until only warnings remain. `-Strict` is what CI runs.

## Phase 1 - the licence chain

Closed vocabulary. The gate rejects anything else (`E04`), including "CC-BY", "free", "see readme"
and every custom label.

| `license` | Credit line | Licence text in repo | Extra |
|---|---|---|---|
| `CC0-1.0` | not required | not required | row still kept: it is the provenance |
| `CC-BY-3.0`, `CC-BY-4.0` | required | not required | - |
| `OGA-BY-3.0` | required | not required | - |
| `OFL-1.1` | required | required | Reserved Font Name rule when modified |
| `MIT` | required | required | - |
| `CC-BY-SA-3.0`, `CC-BY-SA-4.0` | required | required | share-alike review required |
| `purchased` | not required | required | `licenseHolder` required |
| `commissioned` | not required | required | `licenseHolder` required |
| `in-house` | not required | not required | `sourceUrl` is exactly `in-house`; `author` is the team |
| `generated` | not required | required | `licenseHolder` is the image provider; `sourceUrl` is the provider's terms page |

- **A public repository is not a licence.** Visibility grants nothing; the right to use comes from
  a LICENSE file naming a copyright holder. A repo with no LICENSE, a single import commit with a
  blank author, or a "dump" in the description is a leak: the uploader had nothing to grant, so you
  received nothing. Unusable for anything that ships.
- **Before adopting anything from a public repository,** answer in writing in the manifest's
  `author`/`sourceUrl`/`licenseFile` fields - not in a chat: (1) is there a LICENSE file at the
  root, read not assumed? (2) who is the copyright holder in it, and are they plausibly the author?
  (3) is there history - commits, issues, releases, an author with other work? (4) does the licence
  permit the distribution you need: commercial, closed source, store, gambling? (5) does the
  original still exist unmodified? Repo-level provenance belongs to `client-code-intake`; a tool
  or version claim belongs to `source-verification`. This phase owns the asset record.
- **CC-BY** needs the credit in the game's credits screen, with the licence named and linked. The
  gate proves the attribution text is in the record verbatim and that a credits screen source
  exists (`E07`, `E08`). It cannot render your screen: the first build that shows the screen gets a
  screenshot recorded, once, against the manifest entry. Do not claim the screen works because a
  string exists.
- **Purchased / commissioned** keeps the instrument in the repository, named in `licenseFile`, with
  the grantor in `licenseHolder`. An invoice in an inbox is not a repo artifact.
- **Generated** (made with `generate_image` by `game-art-pipeline`) keeps a copy of the image
  provider's terms in the repository as `licenseFile`, names the provider in `licenseHolder`, and
  records the terms page as `sourceUrl`. Whether those terms allow this distribution is the owner's
  call, written down like any other review; the prompt and model live in `content/game-content.json`.
- **CC-BY-SA / GPL - do not adapt without a review.** `legalReview.reference` is a file in the repo
  that says what the share-alike obligation means for this distribution model. Unmodified
  distribution keeps the licence and attribution with the asset. If the review does not exist, the
  asset does not ship (`E11`).
- **OFL** keeps the licence text and, for a Modified Version, declares `reservedFontName: false`
  after checking the family name is not reserved. A rename is the fix; a declaration is not.
- **Never a ripped or leaked asset**, regardless of modification. Renaming a file does not change a
  derivative work, and it does not change the hash the gate recomputes.

**EVIDENCE:** `assets/CREDITS.md` (from `templates/credits.template.md`) with one row per path, the
licence documents under `assets/source/licenses/` and the review under `assets/source/legal/`, and
`check-assets.ps1 -Root .` returning no `E04`, `E06`, `E07`, `E08`, `E09`, `E10` or `E11` finding.

## Phase 2 - source, import, build are three trees

```
assets/source/      .aseprite, .blend, .psd - editable, large, may be out of the build
assets/imported/    what the engine imports (png, glb, ogg), with presets
assets/build/       generated atlases, compressed textures, packed audio - never committed
```

- The three roots are `layers` in the manifest. Overlapping roots, or `buildCommitted: true`, is
  `E02`; an asset path outside `importRoot` is `E15`.
- **Import settings are committed as `importPresets`**: each preset names its `kinds`, `platform`,
  `format` and `compression`. An asset whose preset is not declared is `E18`. This is what makes
  "the build on another machine looks different" impossible: the settings are in the repository,
  not in someone's editor.
- **Generated output is rebuilt.** Any file under `buildRoot` is warning `W01`, which `-Strict`
  turns into a failure. An asset that records a path under `buildRoot` is `E15`.
- Byte-identical rebuilds are a property of the project's build pipeline. That gate belongs to
  `game-quality-gate`; this record proves the layering, not the reproducibility.

**EVIDENCE:** the `layers` block, the `importPresets` keys, and `check-assets.ps1 -Root . -Strict`
returning no `E02`, `E15`, `E18` or `W01` finding.

## Phase 3 - naming and structure

```
assets/imported/sprites/<category>/<name>_<state>_<index>.png
assets/imported/models/<category>/<name>.glb
assets/imported/textures/<category>/<name>_<channel>.png
assets/imported/audio/sfx/<category>/<name>.ogg
assets/imported/audio/music/<name>.ogg
assets/imported/fonts/<name>.ttf
```

- Filenames: lowercase `[a-z0-9_]` plus one lowercase extension (`E16`). Directories: lowercase
  `[a-z0-9_-]`.
- No spaces, no capitals, no version suffix: `final`, `fixed`, `copy`, `old`, `new`, `temp`,
  `backup`, `untitled`, `_v2` are all `E16`. Version lives in source control, not in the name.
- Sprites are exactly `<name>_<state>_<index>` with a two-digit index, single frame or not:
  `companion.png` is `E19`, `companion_idle_00.png` passes. The state and index are how the atlas
  region and the animation stay discoverable after the artist leaves.
- One category per folder, matching the game's systems, not the artist's convenience.

**EVIDENCE:** `check-assets.ps1 -Root .` returning no `E16` or `E19` finding on any recorded path.
That is a regex over the tree, not an opinion about a file listing.

## Phase 4 - audio: buses, loudness, voices

Manifest `audio` block: `sampleRate`, `buses[]`, `loudness`, `voiceLimit`.

- **One root bus, role `master`; every other bus descends from it.** A cycle, a missing parent or a
  detached chain is `E20`. A positive `volumeDb` on any bus is `E20` - headroom is trimmed at the
  source, not added at the mixer.
- **Music ducks under voice.** When a `music` bus and a `voice` bus both exist, the music bus must
  declare `ducking` with `under` naming the voice bus, a negative `duckDb`, and non-negative
  `attackMs`/`releaseMs` (`E20`). Recorded dialogue must not fight the music.
- **Loudness is a number with an analyser, not a sentence.** Declare `integratedLufs` (the
  project's target, taken from its distribution targets) and `truePeakDbfs` (a negative ceiling).
  Record at least one measurement with `assetPath` of a recorded audio asset, `integratedLufs`,
  `truePeakDbfs` and the `analyser` that produced them (`E21`). The gate rejects a measurement more
  than 1.5 LU from the declared target, a true peak above 0 dBTP, and a true peak above the
  declared ceiling. The 1.5 LU is this gate's tolerance, not an industry standard.
- **`voiceLimit` is an integer**: the thirty-third simultaneous sfx is dropped by design, not by
  luck (`E22`). Do not copy a number from this file; declare the project's own budget.
- **Loops record their points.** `loop: true` requires `loopStartSample` and `loopEndSample`
  (`E23`), or every platform loops the clip differently.
- **Format per target lives in the preset** (`format`, `compression`), not in prose.

**EVIDENCE:** the `audio` block and `check-assets.ps1 -Root .` returning no `E20`-`E23` finding; the
`measured` entry names both the analyser and the asset.

## Phase 5 - fonts, strings, localization

- **A font is an asset like any other**: its licence is recorded, OFL keeps its text in the repo,
  and a modified OFL face declares `reservedFontName: false` (`E09`, `E25`). A system font in a
  shipped game is a licensing question with a hash and a row.
- **`localization.locales` lists what ships**, and the union of the fonts' `covers` must include
  every locale (`E24`). An uncovered glyph is a box in the first translated build; the record is
  where coverage is proven, not the screenshot.
- **`localization.stringTable`** is the path of the externalised string table. It is required once
  more than one locale ships, and it must exist (`E28`). Retrofitting externalised strings later is
  a sweep of every screen; that sweep, and the RTL layout work that follows it, belongs to
  `game-client-2d` and `ui-design`. This phase owns the table's existence and the glyph coverage.
- **`pseudoLocalization.ran: true` with a `capture` path that exists** (`E28`). Run it early: 40%
  longer accented strings find the layouts that only fit English. The gate proves the capture
  exists; whether the layout survived is a human look at that image.

**EVIDENCE:** `localization` block with `locales`, `stringTable` and `pseudoLocalization.capture`
all present on disk, and `check-assets.ps1 -Root .` returning no `E24`, `E25` or `E28` finding.

## What the gate refuses

`scripts/run-fixtures.ps1` proves each of these still fails. The full list is in the gate's source;
these are the ones that decide whether a build ships.

| Code | Refusal | Phase |
|---|---|---|
| `E01` | no manifest, invalid JSON, wrong `schemaVersion`, empty `assets`, placeholder `project` | 0 |
| `E02` | missing or overlapping layer roots, `buildCommitted` true | 2 |
| `E03` | missing required field, or a `TODO`/`REPLACE:`/`unknown` placeholder | 0 |
| `E04` | licence outside the closed vocabulary | 1 |
| `E05` | source URL that is not an absolute http(s) URL and not `in-house` | 1 |
| `E06` | attribution that omits the author, omits the licence name, or carries no link | 1 |
| `E07` | asset path with no row in the credits record, or attribution text not verbatim | 1 |
| `E08` | credits record or in-game credits screen missing | 1 |
| `E09` | licence document required and not in the repository | 1 |
| `E10` | purchased/commissioned asset with no named grantor | 1 |
| `E11` | share-alike asset with no review, or a review reference that does not exist | 1 |
| `E12` | `sha256` not 64 lowercase hex characters | 0 |
| `E13` | recorded asset file or source path not on disk, or not hashable | 0 |
| `E14` | hash does not match the bytes | 0 |
| `E15` | path outside `importRoot`, inside `sourceRoot`/`buildRoot`, or resolving outside the project root | 2 |
| `E16` | uppercase, whitespace, version-noise token, bad extension | 3 |
| `E17` | the same path recorded twice | 0 |
| `E18` | import preset not declared, or preset and asset kind disagree | 2 |
| `E19` | sprite not `<name>_<state>_<index>` | 3 |
| `E20` | bus tree broken, positive bus level, music not ducking under voice, audio asset with an undeclared bus | 4 |
| `E21` | loudness target or measurement missing, measurement outside 1.5 LU, true peak above 0 or above the ceiling, unnamed analyser | 4 |
| `E22` | voice limit missing or not a positive integer | 4 |
| `E23` | looping clip with no loop points | 4 |
| `E24` | no font covers a declared locale | 5 |
| `E25` | modified OFL font that keeps a Reserved Font Name, or does not declare clearance | 5 |
| `E26` | `modified: true` with no description of the change | 0 |
| `E27` | file in the import tree with no record | 0 |
| `E28` | localization block, string table, pseudo-localization run or capture missing | 5 |

Warnings, not errors: `W01` generated files present in `buildRoot`, `W02` `modifications` recorded
while `modified` is `false`, `W03` two records with the same hash, `W04` hashes skipped by
`-NoHash`. `-Strict` makes warnings fail.

## Stop conditions

Stop and report; do not guess, do not import, do not "temporarily" widen a field.

1. **The licence is unknown or the pack's page is gone.** Do not pick the most likely licence. The
   asset is removed or replaced. Unlicensed is not "probably CC0".
2. **`E27` - a file is in the import tree with no record.** The build stops. A file that is already
   referenced by code is still unrecorded; record it with a real licence or delete it and its
   references.
3. **The licence document is not in the repository** for a purchased or commissioned asset. Ask the
   owner for the instrument. Do not write "purchased" to unblock a build.
4. **`E14` - the hash does not match.** The bytes changed after recording. Re-record only after
   re-checking the licence and attribution; never update the hash to make the gate green.
5. **Share-alike meets a distribution model nobody has reviewed.** `legalReview.reference` must be
   a real review file. "It is probably fine" is not a review.
6. **An attribution string that cannot be made complete** (no author, no licence name, no link).
   The asset does not ship with a partial credit; find the missing fact or replace the asset.
7. **A public repo with no LICENSE, no history, or a "dump" description.** Unusable. Do not
   negotiate with it.
8. **A modified OFL font whose family name is reserved.** Rename the family, then record it.
9. **Loudness with no measurement.** No "target set" claim. Measure one track with a named analyser
   or the audio work is not done.
10. **A declared locale no font covers.** Either add the face and its coverage, or drop the locale
    from the build. Do not ship boxes.

## Definition of done

- `scripts/check-assets.ps1 -Root . -Strict` exits 0, and its `PASS` line reports the asset count
  and `hashes verified`.
- `assets/asset-manifest.json` and `assets/CREDITS.md` are committed and reviewed like code.
- The manifest's `project` is the real project name, and the credits record has one row per path.
- What the gate cannot decide, stated rather than implied:
  - whether a licence is legally sufficient for this distribution model - that is the signed
    `legalReview` file and the owner's decision;
  - whether the credit text is complete beyond author + licence + link - a human reads the licence;
  - whether the credits screen actually renders the strings - one screenshot, recorded once;
  - whether the art is original beyond the record you wrote - a hash proves identity, not authorship.
- If any of those four is unknown, say so. An honest "not checked" outranks a green gate that
  implies more than it proves.

## Not this skill

- Making the art itself - characters, enemies, world layers - from an art bible: `game-art-pipeline`.
- How a sprite is drawn, packed into an atlas at runtime, or animated: `game-client-2d`, and in a
  browser game `game-engine-web`.
- Model import scale, LOD, lighting, draw calls: `game-client-3d`.
- Transitions, video and GIF output: `motion-and-video`.
- Layout, RTL implementation, UI craft: `game-client-2d` and `ui-design`.
- Whether the tests prove the pipeline change: `senior-test-adequacy`.
- Repo-level provenance of a client codebase: `client-code-intake`.
- Build and performance gates: `game-quality-gate`.

## Sources - live 2026-12-10 (HTTP 200, checked with `Invoke-WebRequest -Method Head`)

- [Kenney assets](https://kenney.nl/assets) - CC0 packs; each file is recorded like any other asset. A
  pack never stands in for art the game's inventory says to generate (`game-art-pipeline`).
- [OpenGameArt](https://opengameart.org/) - mixed licences; each asset states its own.
- [Creative Commons licenses](https://creativecommons.org/licenses/) - what CC0, CC-BY and
  CC-BY-SA require.
- [Quaternius](https://quaternius.com/) - CC0 3D model packs.
- [Godot asset pipeline](https://docs.godotengine.org/en/stable/tutorials/assets_pipeline/) - the
  source/import split and import settings.

No platform loudness figure is adopted here as a project threshold. This skill requires the
project to declare its own target from its own distribution targets and to measure against it.
