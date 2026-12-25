---
name: game-quality-gate
description: "Use when a game has no CI, when \"it runs fine on my machine\" is the claim, or when frame and memory regressions keep shipping. Ships the gate - it recomputes p50/p95/p99 from raw per-frame samples against a pinned threshold table and refuses an editor capture."
---

# Game Quality Gate

A game can pass every unit test and still ship at 22 fps on the target hardware. The gate for a game
measures **frames, memory and load time**, because those are the things players feel and tests do not
see.

**The law:** a gate that has never rejected anything is not a gate. This skill ships the gate, not the
paragraph about the gate. Everything below is an artifact, a command, or a refusal.

This skill owns the frame-time threshold, the percentile method, the capture contract, the memory /
build-size / load ceilings (their source and their refusal), the golden-screenshot record, the
determinism record, the regression baseline, and the CI barrier. It does not own the 3D draw-call
budget (`game-client-3d`), 2D feel (`game-client-2d`), asset licensing (`game-assets`) or the done /
ship block (`project-quality-chain`).

## 0 - The artifacts

| Artifact | Writer | Path |
|---|---|---|
| canonical threshold table (this skill's authority) | this skill | `references/THRESHOLDS.md` |
| the same table, machine-readable | this skill | `references/thresholds.json` |
| capture contract | this skill | `references/HARNESS-CONTRACT.md` |
| the runnable gate | this skill | `scripts/game-quality-gate.ps1` |
| the fixture proof | this skill | `scripts/run-fixtures.ps1` |
| project profile and per-platform ceilings | the project | `perf/thresholds.json` (template: `templates/perf/thresholds.json`) |
| one capture per build | the harness | `perf/captures/<build-id>.json` + `.frames.csv` |
| golden screenshots | the harness | `perf/golden/*.png` |
| last green capture | the gate (`-UpdateBaseline`) | `perf/baseline.json` |
| the human record sibling skills cite | the gate (`-WriteReport`) | `perf/quality-gate-capture.md` |
| the CI job | the project | `.github/workflows/game-quality-gate.yml` (template: `templates/ci/game-quality-gate.yml`) |

`perf/quality-gate-capture.md` is **generated**, never hand-edited. It exists so the number a consumer
quotes is the number the gate enforced.

## 1 - Thresholds: quote the owner, never restate it

The table lives in `references/THRESHOLDS.md` and `references/thresholds.json` (v1.1.0). The law is
frame-relative:

```
p50 <= 1 frame period    p95 <= 1 frame period    p99 <= 2 frame periods
```

A project selects a profile in `perf/thresholds.json` and declares a memory ceiling, a build-size
ceiling and a load-time ceiling **per shipping platform**, each with a `source` and a `basis`. No
universal platform number is published by this skill, because inventing one is the defect:
the numbers come from the platform specification, the store limit or the client's device matrix.

- Profile, schema and owner are checked (`S04`); a `TODO`, `unknown`, a missing platform block or a
  ceiling with no source fails (`S05`, `S06`).
- A project may tighten the +10% / +15% regression tolerances; it may not loosen them (`S04`).
- **Do not restate the numbers in a sibling skill or in a client artifact.** Cite
  `dsh-skill-game-quality-gate/references/THRESHOLDS.md`, and in the repo cite the generated
  `perf/quality-gate-capture.md`. This is how two owners stop drifting.

**EVIDENCE:** `perf/thresholds.json` with every ceiling filled, and
`powershell -File <skill-dir>\scripts\game-quality-gate.ps1 -Capture perf/captures/<id>.json` exiting 0.

## 2 - The capture: raw samples or it is not a measurement

The harness runs the game. The gate reads what it wrote:

1. **Packaged build, never the editor** (`S07`). The editor has a debugger attached and different
   memory; an editor capture is refused by name.
2. **A fixed benchmark scene** — same id and seed on every build (`S10`), vsync off (`S11`), window at
   least 300 s (`S12`).
3. **Raw per-frame samples in a CSV** (`M01`), at least 3000 of them and at least 10 per second of the
   window (`M02`, `M03`), in milliseconds (`M04`). A histogram, an average or a screenshot with an fps
   counter cannot be re-percentiled and is refused.
4. **The gate recomputes p50/p95/p99** with the pinned nearest-rank method and refuses a reported
   summary that disagrees by more than 0.01 ms (`M06`). A measurement whose own arithmetic cannot be
   reproduced is not evidence.
5. The percentiles are compared to the profile (`M07`, `M08`, `M09`). The gate does not average or
   smooth: the p99 is the p99.

`references/HARNESS-CONTRACT.md` lists every field and unit; `templates/perf/capture.json` is the
skeleton, deliberately full of `TODO`, and the gate refuses it as-is (`S03`).

**EVIDENCE:** `perf/captures/<build-id>.frames.csv` plus the capture record, and the gate run on it
with the exit code recorded.

## 3 - The playtest harness contract

The gate cannot press a button. It can refuse a harness that did not record one:

- **scripted input replay** — `run.scripted_input` must resolve on disk (`S13`);
- **determinism** — two runs of the fixed scene, every state hash equal (`S15`); nondeterminism is a
  finding, not a quirk;
- **zero crashes and zero unhandled exceptions** (`S14`);
- **golden screenshots** — at least 3 fixed points (`S16`), each file present, its PNG header matching
  the declared resolution, `diff_ratio <= tolerance`, and `0 < tolerance <= 0.01`; the diff tool is
  named in `golden.tool`.

The gate checks the record and the files. It cannot judge whether the look is right — that is a person,
and the generated record says so in its own text.

**EVIDENCE:** a `perf/captures/<id>.json` whose `golden.points` each resolve, and a deliberate UI
change (move one HUD element) that pushes a point over its tolerance.

## 3b - The playtest loop

The gate measures. It cannot tell that the first minute is confusing or that one trick always wins. Before a game is handed
over, follow `references/playtest-loop.md`: play it with the real controls, fix the one thing that hurts most, play the same
part again, and keep the change only if it helped.

## 4 - Memory, build size, load time: the numbers that are not universal

- **peak memory** is the peak over the capture window, with its scope named (working set, RSS, GPU
  VRAM) and its instrument named (`B01`, `B02`). An unnamed scope is not a ceiling comparison.
- **build size** is the shipping artifact — installer, archive or installed tree, named — and the
  declared MB is checked against the artifact's real bytes within 1% (`B03`, `B04`). Typing a number is
  not measuring it.
- **load time** is a cold packaged start to the first interactive input, with both ends named in
  `load.method` (`B05`, `B06`).
- All three must belong to the same build id as the frame capture (`B01`, `B03`, `B05`): one build,
  one measurement.
- A measured field described as `assumed`, `guess`, `estimated`, `my machine` or `editor` fails (`B07`).

**EVIDENCE:** the three fields filled with their instruments, and `B03` failing when the declared size
is typed wrong.

## 5 - Regression: compare to the last green capture, on the same machine

- `perf/baseline.json` is written by the gate with `-UpdateBaseline` **only after a passing run**
  (`R01`). It is the last green capture, not a number from a month ago.
- Same platform and same hardware class, or it is a different measurement (`R02`).
- Frame time (p50, p95, p99) must stay inside +10% and peak memory inside +15% (`R03`, `R04`).
- A build inside the absolute ceiling but +10% over the baseline still fails: that is the slow drift a
  single-cliff gate never sees.

**EVIDENCE:** two baselines across builds with the delta printed by the gate, and the CI step that
runs it.

## 6 - The gate

The gate is `scripts/game-quality-gate.ps1` in this skill's package (the loaded skill reports its
directory as its resource base; `game-client-2d`/`game-client-3d` use the same `<skill-dir>`
convention). It reads its canonical table from `references/thresholds.json` inside its own package - a
path resolved from the script, never from the project - so a CI runner needs the vendored pair, not the
script alone. Vendor both (`scripts/` + `references/`) at `tools/game-quality-gate/` and commit them,
or run from the installed package.

```powershell
$gate = '<skill-dir>\scripts\game-quality-gate.ps1'   # or tools/game-quality-gate/scripts/game-quality-gate.ps1

# a build
powershell -NoProfile -ExecutionPolicy Bypass -File $gate `
  -Root . -Capture perf/captures/<build-id>.json -WriteReport perf/quality-gate-capture.md

# a release: harness capture, baseline, and the branch protection that requires this job
powershell -NoProfile -ExecutionPolicy Bypass -File $gate `
  -Root . -Capture perf/captures/<build-id>.json -Release `
  -ProtectionJson ci/protection.json -WriteReport perf/quality-gate-capture.md
```

Exit `0` = every check passed; `1` = at least one failed (the summary names the ids); `2` = the root,
capture, thresholds or canonical table is missing or unparseable. `-Json` prints the machine record
(`verdict`, `fail_ids`, `computed`, `ceilings`, `findings`); `-UpdateBaseline` writes
`perf/baseline.json` on a pass; `-WriteReport` writes the generated human record.

| Group | Checks | What it settles |
|---|---|---|
| `S` | 17 | record shape, TODO scan, packaged build, scene, window, harness, determinism, goldens, ceilings and their sources |
| `M` | 9 | raw sample file, sample floor and density, unit, reported-vs-recomputed, the three percentiles |
| `B` | 7 | memory, build size against real bytes, load time, instruments, no assumed numbers |
| `R` | 5 | baseline, same machine, frame delta, memory delta, baseline completeness |
| `C` | 1 | the branch protection actually requires `game-quality-gate` (release only) |
| `G` | 1 | release mode ran every check (added only when a check was skipped) |

39 checks; `G01` is added when a release run skipped something.

## 7 - Prove it blocks

The gate ships its own proof:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File '<skill-dir>\scripts\run-fixtures.ps1'
# -> CASES 12 | MATCH 12 | MISMATCH 0  (exit 0)
```

The case that matters is `fixtures/fail-heavy`: the same distribution as the passing capture,
multiplied by 10. It exits 1 with `M07 M08 M09` — p50, p95 and p99 all over the ceiling. `fixtures/pass`
exits 0. The runner asserts the **expected check ids**, so a gate that starts failing for a wrong
reason fails the proof.

Then do it on your own build, because a fixture proves the gate, not your game:

1. Build a deliberately heavy scene — 10x the props, an unbaked light, a 4K texture on a cube.
2. Capture it and run the gate; it must exit 1 with the metric named.
3. Revert the heavy scene, capture again, and the gate must exit 0.

**EVIDENCE:** both exit codes and both `FAILED:`/summary lines, in the build's notes. A gate that
passes the heavy scene is measuring the editor, the wrong scene, or nothing.

## 8 - The CI barrier

Copy `templates/ci/game-quality-gate.yml` to `.github/workflows/game-quality-gate.yml`. It builds the
package, runs the harness, saves the protection payload and runs the gate with `-Release`.

The workflow file is not the barrier; the **required check** is. Save the protection payload and let
the gate read it:

```powershell
gh api repos/OWNER/REPO/branches/main/protection | Out-File -Encoding utf8 ci/protection.json
powershell -File <skill-dir>\scripts\game-quality-gate.ps1 -Capture perf/captures/<id>.json -Release `
  -ProtectionJson ci/protection.json
```

`C01` fails when `game-quality-gate` is absent from `required_status_checks`. A job that runs while the
branch merges red is a dashboard.

**EVIDENCE:** the saved payload with the context listed, and a pull request whose red check blocks the
merge button.

## Browser games

A Phaser or other web build follows the same gate:

- **The packaged build is the `npx vite build` output (`dist/`), served as static files.** The Vite dev
  server is the editor here, and a capture from it is refused like any editor capture (`S07`).
- **During development, `game-engine-web`'s runtime gate prints frame-time p50 and p95 for each
  scene.** Those come from headless Chrome on a software renderer, so they run slower than a player's
  machine and are never a pass or a fail. Read them only as a smoke signal: a scene that is far
  slower than its neighbours deserves a look.
- **Before a release, capture on the target hardware**, in a normal Chrome window with GPU
  acceleration, playing the fixed benchmark scene (for an idle RPG, a boss fight at speed x1). Record
  per-frame `requestAnimationFrame` deltas to the CSV that sections 2 and 3 require; the thresholds,
  the percentile method and the refusals are unchanged.

## What this gate guarantees, and what it does not

| Claim | Enforced by | Not enforced |
|---|---|---|
| the percentiles hold on the recorded samples | `M01`-`M09`, recomputed from the raw CSV | that the CSV came from the claimed scene — the harness is the witness |
| the build was packaged | `S07` reads `build.packaged` | that the flag is true; the harness sets it |
| no unfilled template ships | `S03`, `S05`, `S06` | a plausible-looking wrong number with a real-looking source |
| a regression is caught | `R01`-`R04` against the committed baseline | that the baseline itself came from a green run |
| UI breakage is caught | `S16` diff <= tolerance, tolerance <= 1% | the perceptual quality of the tolerance |
| the merge is blocked | `C01` reads the saved protection payload | that the payload was not hand-written |

Everything not enforced is a review judgement, and saying so is part of the gate.

## Stop conditions - do not guess past any of these

1. **No packaged build.** Only the editor is available: stop. An editor capture is refused (`S07`);
   do not "adjust" the flag.
2. **No fixed benchmark scene, or the scene id changes between builds.** Stop; a moving scene is not a
   benchmark.
3. **No hardware class.** Stop; a capture on "my machine" is not a measurement (`S08`).
4. **No previous green capture.** Stop the release claim, run `-UpdateBaseline` on a green build first;
   a release without a baseline fails (`R01`).
5. **The engine cannot dump per-frame times.** Stop; a histogram or an fps overlay is not a capture
   (`M01`).
6. **The window is shorter than 300 s.** Re-run; do not lower the floor in the file.
7. **A ceiling has no source.** Stop and get the platform spec or the client's device matrix; a
   `TODO`, `unknown` or invented number fails (`S05`, `S06`).
8. **The golden diff tool is not available.** Stop; `UNVERIFIED` is not `PASS` (`S16`).
9. **Memory or load was measured in the editor.** Stop; re-measure on the packaged build (`B01`, `B05`).
10. **Branch protection cannot be set (no admin).** Stop and say so. The workflow is ready; the gate
    cannot be made required by a non-admin, and `C01` will fail until it is.

## Anti-default table - the field that forbids each default

| Default | The field / check that makes it impossible |
|---|---|
| "it runs at 60 on my machine" | packaged capture + hardware class (`S07`, `S08`) |
| editor measurements | `build.packaged: true`, `S07` |
| one frame, one screenshot | 300 s window, >= 3000 raw samples, p99 (`S12`, `M02`, `M09`) |
| a summary no one can reproduce | the gate recomputes from the CSV and refuses a disagreeing summary (`M06`) |
| "average frame time 16 ms" | p50/p95/p99, each against the profile (`M07`-`M09`) |
| "we buffer input" / "the harness works" | replay path resolves, two equal determinism hashes (`S13`, `S15`) |
| no memory ceiling | per-platform ceiling with a source (`S05`, `S06`) |
| a memory number with no scope | `memory.scope` + instrument (`B01`, `B02`) |
| build size typed by hand | declared MB against the artifact's bytes (`B03`) |
| load time with no definition | `load.method` names cold start and interactive (`B05`) |
| "compared to last month" | the committed `perf/baseline.json` on the same hardware (`R01`, `R02`) |
| a gate that never failed | `fixtures/fail-heavy` exits 1, `run-fixtures.ps1` proves it |
| an advisory CI job | `C01` reads the branch protection payload |
| a paragraph as evidence | every `EVIDENCE:` line above is a path and a command |

## Definition of done

```powershell
$gate = '<skill-dir>\scripts\game-quality-gate.ps1'   # or the vendored tools/game-quality-gate path

# 1. the project profile has no TODO and every platform has three sourced ceilings
#    perf/thresholds.json

# 2. the capture exists and the gate passes on it
powershell -File $gate -Root . -Capture perf/captures/<id>.json `
  -WriteReport perf/quality-gate-capture.md
#    -> CHECKS 39 | PASS 38 | FAIL 0 | SKIP 1 (SKIP 0 under -Release)

# 3. the heavy scene was proven to fail and the revert was proven to pass
#    both exit codes recorded in the build notes

# 4. the fixture proof matches
powershell -File '<skill-dir>\scripts\run-fixtures.ps1'
#    -> CASES 12 | MATCH 12 | MISMATCH 0

# 5. the release run has a baseline and a required check
powershell -File $gate -Root . -Capture perf/captures/<id>.json -Release `
  -ProtectionJson ci/protection.json
#    -> CHECKS 39 | PASS 39 | FAIL 0 | SKIP 0
```

A game is done when those five hold. The `done / ship` evidence block itself is
`project-quality-chain`; this skill supplies the artifacts it reads.

## Siblings - who owns what, and the paths to cite

| Ground | Owner |
|---|---|
| frame-time threshold, percentile method, capture contract, memory/build-size/load ceiling rule, golden record, regression, CI barrier | **this skill** |
| 3D draw calls, triangles, texture memory, LOD, lighting, physics tick, collision matrix | `game-client-3d` |
| 2D feel, input buffering, camera, tilemaps, pixel-perfect | `game-client-2d` |
| a browser game's runtime gate: art on screen, motion, controls, sound, smoke frame numbers | `game-engine-web` |
| asset licence, import settings, atlas, audio buses, fonts | `game-assets` |
| mechanics, balance, progression | `game-design` |
| the done / ship evidence block | `project-quality-chain` |

A consumer that must name this owner writes `game-quality-gate` and a `ref` that resolves on disk.
The ref is that path relative to the consumer's own artifact root:

- the frame-time threshold and the measurement method: `dsh-skill-game-quality-gate/references/THRESHOLDS.md`;
- the per-platform memory, build-size and load ceilings: the project's `perf/thresholds.json`
  (produced from `templates/perf/thresholds.json`; the gate refuses a `TODO` ceiling);
- the measured record: `perf/quality-gate-capture.md`, generated by `-WriteReport` from the capture
  the gate just enforced - commonly cited as `../perf/quality-gate-capture.md` from a `client/` dir.
  Do not hand-write it; do not restate the numbers in the consumer.

## Sink retention

`.work/playtest.md` is fixed gate state, not a dated run, so the successor sweep never removes it. The playtest pictures and the save copy go under `.work/<YYYY-MM-DD>-<slug>/raw/` and are removed with that finished run 24 hours after its newest file.

## Sources

Not re-fetched in this revision: treat these URLs as `unverified` here. They were verified live
2026-10-27 by the previous revision, and nothing in the body depends on a number from them — the
thresholds are this skill's own targets (stated in `references/thresholds.json`), not values quoted
from these pages.

- [Godot performance](https://docs.godotengine.org/en/stable/tutorials/performance/) - the engine's own guidance on measuring.
- [RenderDoc](https://renderdoc.org/) - frame capture and the draw-call breakdown.
- [Nsight Graphics](https://developer.nvidia.com/nsight-graphics) - GPU-side profiling.
- [Godot 2D](https://docs.godotengine.org/en/stable/tutorials/2d/) and [3D](https://docs.godotengine.org/en/stable/tutorials/3d/) - implementation reference.

## Version

Skill `1.1.0`, canonical table `references/thresholds.json` v1.1.0, published 2026-12-10. If either
path moves, every consumer's `ref` must move with it.
