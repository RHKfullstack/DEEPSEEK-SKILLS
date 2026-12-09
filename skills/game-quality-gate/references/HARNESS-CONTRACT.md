# Harness contract - the capture record `game-quality-gate` reads

Stable path: `dsh-skill-game-quality-gate/references/HARNESS-CONTRACT.md`
Template: `templates/perf/capture.json` (deliberately full of `TODO`; the gate refuses it as-is).
Threshold table it is measured against: `references/THRESHOLDS.md`.

The gate cannot run the game. The engine-side harness runs the game; the gate reads what the harness
wrote and recomputes every derived number. This file is the interface between the two, and the gate
refuses a record that does not satisfy it.

## 1. Who writes what

| Artifact | Writer | Path |
|---|---|---|
| the capture record | harness | `perf/captures/<build-id>.json` |
| the raw per-frame samples | harness | `perf/captures/<build-id>.frames.csv` |
| the golden screenshots | harness | `perf/golden/<point>.png` |
| the recorded input replay | harness | `perf/input/<name>.replay` |
| the shipping artifact | build | `dist/<name>` (whatever the build produces) |
| the generated human record | the gate (`-WriteReport`) | `perf/quality-gate-capture.md` |
| the last green baseline | the gate (`-UpdateBaseline`) | `perf/baseline.json` |
| the branch-protection payload | operator / CI | `ci/protection.json` |

`perf/quality-gate-capture.md` is **generated**, never hand-edited. It is the file sibling skills cite
as their `ref`, and it exists so the numbers a consumer quotes are the numbers the gate enforced.

## 2. The capture record

`schema` must be `game-quality-gate/capture@1`. The `TODO` scan runs over the whole record: any
string matching `TODO|TBD|FIXME|unknown|placeholder|N/A|xxx` fails the gate, at any depth.

```json
{
  "schema": "game-quality-gate/capture@1",
  "capture_kind": "harness",
  "captured_at": "2026-12-10T09:14:00Z",
  "build": {
    "id": "lantern-2026-12-10-b117",
    "commit": "b117c0de5f13c8a0d64b19e2f7350aac8e11d2ab",
    "platform": "windows-x64",
    "hardware": "Ryzen 5 5600 / GTX 1650 / 16 GB",
    "packaged": true
  },
  "scene": { "id": "lantern-l3-courtyard-busy", "fixed": true, "seed": 1337 },
  "run": {
    "window_s": 300,
    "vsync": false,
    "crashes": 0,
    "unhandled_exceptions": 0,
    "harness": {
      "name": "godot-bench-harness",
      "version": "0.4.2",
      "command": "godot --headless --path . --script tools/bench.gd --scene res://scenes/bench.tscn"
    },
    "scripted_input": "perf/input/lantern-critical-path.replay"
  },
  "frames": { "file": "perf/captures/lantern-2026-12-10-b117.frames.csv", "column": "frame_ms", "unit": "ms" },
  "reported": { "p50_ms": 16.1, "p95_ms": 16.4, "p99_ms": 18.2 },
  "memory": {
    "peak_mb": 812,
    "scope": "process working set plus GPU VRAM peak over the 300 s capture",
    "instrument": "Windows Performance Recorder 11 + GPU-Z 2.59 sensor log",
    "build_id": "lantern-2026-12-10-b117"
  },
  "build_size": {
    "mb": 640.0,
    "artifact": "dist/lantern-win64.zip",
    "kind": "shipping archive",
    "instrument": "Get-Item dist/lantern-win64.zip | Select-Object Length",
    "build_id": "lantern-2026-12-10-b117"
  },
  "load": {
    "ms": 3100,
    "method": "cold start, packaged build, process start to first interactive input accepted",
    "instrument": "harness markers process_start -> input_ready",
    "build_id": "lantern-2026-12-10-b117"
  },
  "determinism": { "runs": 2, "state_hashes": ["9f2c...a1", "9f2c...a1"] },
  "golden": {
    "tool": "pixelmatch 5.3.0 via node tools/golden.js",
    "points": [
      { "name": "menu", "path": "perf/golden/menu.png", "resolution": "1920x1080", "diff_ratio": 0.0008, "tolerance": 0.002 },
      { "name": "courtyard", "path": "perf/golden/courtyard.png", "resolution": "1920x1080", "diff_ratio": 0.0011, "tolerance": 0.002 },
      { "name": "combat", "path": "perf/golden/combat.png", "resolution": "1920x1080", "diff_ratio": 0.0004, "tolerance": 0.002 }
    ]
  }
}
```

Field rules the gate enforces (check id in brackets):

| Field | Rule |
|---|---|
| `capture_kind` | `harness` for a release run; `self-test` is accepted only outside `-Release` [S09] |
| `captured_at` | ISO-8601, `YYYY-MM-DD...` [S17] |
| `build.packaged` | `true`; an editor build fails [S07] |
| `build.id`, `commit`, `platform`, `hardware` | all named; commit is 7-40 hex characters [S08] |
| `scene.fixed`, `scene.id`, `scene.seed` | fixed is `true`, id named, seed an integer [S10] |
| `run.vsync` | `false` [S11] |
| `run.window_s` | at least 300 [S12] |
| `run.harness` | name, version and command named; `run.scripted_input` resolves under `-Root` [S13] |
| `run.crashes`, `run.unhandled_exceptions` | both exactly 0 [S14] |
| `determinism.runs`, `state_hashes` | at least 2 runs, every hash equal and non-empty [S15] |
| `golden.points` | at least 3; each file resolves, PNG header matches `resolution`, `diff_ratio <= tolerance`, `0 < tolerance <= 0.01`; `golden.tool` named [S16] |
| `frames.file`, `frames.column`, `frames.unit` | file resolves, header contains the column, unit is `ms`; every sample a number > 0 [M01, M04] |
| `frames` sample count | at least 3000, and at least 10 per second of the window [M02, M03] |
| `reported` | p50_ms, p95_ms, p99_ms present; each equals the recomputed nearest-rank value within 0.01 ms [M05, M06] |
| `memory` | `peak_mb` <= the platform ceiling; `scope` and `instrument` named; `build_id` equals the capture build [B01, B02] |
| `build_size` | `mb` <= the platform ceiling; `artifact` resolves and its real size is within 1% of `mb`; `kind` and `instrument` named [B03, B04] |
| `load` | `ms` <= the platform ceiling; `method` names cold start and interactive; `instrument` named [B05, B06] |
| measurement blocks | may not contain `assumed`, `guess`, `estimated`, `my machine` or `editor` as the basis of a number [B07] |

## 3. The raw sample file

CSV, one header row, comma separated, no quoting needed:

```csv
frame_index,frame_ms
1,16.42
2,16.18
```

The gate finds the declared column by name, requires every value to be a positive number, and
computes the percentiles itself with the nearest-rank method in `references/THRESHOLDS.md`. A
histogram, an average, or a screenshot with an fps counter is refused: none of them can be
re-percentiled, so none of them is a measurement.

## 4. The project thresholds file

`perf/thresholds.json`, copied from `templates/perf/thresholds.json`:

```json
{
  "schema": "game-quality-gate/project-thresholds@1",
  "owner": "game-quality-gate",
  "profile": "60",
  "platforms": {
    "windows-x64": {
      "memory":     { "ceiling_mb": 1024, "source": "spec:windows-x64-min-requirements", "basis": "the platform spec's minimum-memory line" },
      "build_size": { "ceiling_mb": 2048, "source": "client:device-matrix-2026-11", "basis": "the store's download limit for the tier" },
      "load":       { "ceiling_ms": 5000, "source": "client:ux-budget", "basis": "the client's cold-start target" }
    }
  }
}
```

`source` must be a URL or one of `spec:`, `instrument:`, `client:` followed by a name. `basis` must be
a sentence a reviewer can follow to the document. `TODO`, `unknown`, a missing platform block or a
missing ceiling fails [S04-S06]. `regression` may tighten the canonical +10% / +15% and may not
loosen it [S04].

## 5. The baseline

`perf/baseline.json`, written by the gate with `-UpdateBaseline` only after a passing run:

```json
{
  "schema": "game-quality-gate/baseline@1",
  "owner": "game-quality-gate",
  "result": "pass",
  "build": { "id": "...", "platform": "windows-x64", "hardware": "Ryzen 5 5600 / GTX 1650 / 16 GB" },
  "metrics": { "p50_ms": 16.1, "p95_ms": 16.2, "p99_ms": 17.0, "memory_peak_mb": 790, "load_ms": 3050, "build_size_mb": 640.0 },
  "captured_at": "2026-12-09T18:04:00Z"
}
```

The gate compares the current run against it: same platform and hardware class [R02], and p50/p95/p99
within +10% and memory within +15% [R03, R04]. A baseline with `result != "pass"` is not a green
baseline and is refused [R01].

## 6. What the harness must not do

- It must not write the capture from an editor build. The gate reads `packaged` and fails `false`.
- It must not summarise percentiles without the raw samples beside them.
- It must not pick the window per run; 300 s is the contract's floor.
- It must not use a different scene id to "get a better number".
- It must not claim a golden screenshot it did not save at the declared resolution.
- It must not write the generated `perf/quality-gate-capture.md`; that file is the gate's output.
