# Thresholds - the canonical table owned by `game-quality-gate`

Stable path: `dsh-skill-game-quality-gate/references/THRESHOLDS.md`
Machine-readable twin: `references/thresholds.json` (version `1.1.0`, published 2026-12-10).

**This file is the authority.** A sibling skill that needs the frame-time threshold, the memory
ceiling rule, the capture method or the CI barrier cites this path. Do not restate these numbers in
another skill or in a client artifact: restating is how two owners drift. `game-client-2d` uses
`perf/quality-gate-capture.md` (generated from a capture record by this gate) as its `ref`; that file
quotes this table, it does not own the numbers.

## 1. The frame-time law

One rule, three percentiles, one declared target:

```
p50 <= 1 frame period
p95 <= 1 frame period
p99 <= 2 frame periods
frame period = 1000 / fps, in milliseconds
```

| Profile | Frame period | p50 ceiling | p95 ceiling | p99 ceiling |
|---|---|---|---|---|
| 30 fps | 33.333 ms | 33.333 ms | 33.333 ms | 66.667 ms |
| 60 fps | 16.667 ms | 16.667 ms | 16.667 ms | 33.333 ms |
| 120 fps | 8.333 ms | 8.333 ms | 8.333 ms | 16.667 ms |

Published to one decimal the 60 fps row is `16.7 / 16.7 / 33.3`. **`33.3 ms` is the p99 ceiling at
60 fps; it is not a 30 fps target.** A 30 fps target has a 33.333 ms frame period, and its p99 ceiling
is 66.667 ms. If another document uses 33.3 ms as "the 30 fps number", that document is wrong and the
number here wins.

The comparison is rounded to 2 decimals on both sides: a 60 fps frame that takes exactly one frame
period (16.667 ms -> 16.67) passes.

## 2. The measurement method

| Requirement | Value | Why |
|---|---|---|
| Build measured | packaged, never the editor | the editor has a debugger attached and different memory |
| Vsync | off | vsync quantises every frame to the refresh boundary and hides the real cost |
| Scene | one fixed benchmark scene, same id and seed on every build | a different scene is a different measurement |
| Window | at least 300 s | a 10 s capture cannot resolve a p99 |
| Raw samples | per-frame times in a CSV, at least 3000 samples, at least 10 samples/s of the window | a histogram or a summary cannot be re-percentiled |
| Unit | milliseconds, wall-clock present-to-present | CPU or GPU time answers a different question |
| Percentiles | nearest-rank on ascending sorted samples: `index = ceil(p/100 * n) - 1`, clamped to `[0, n-1]` | two tools using interpolation disagree by up to a frame, which is the whole margin |
| Hardware | platform and hardware class named in the capture | a capture on a different machine is a different measurement |

The gate recomputes p50/p95/p99 from the raw samples. It does **not** trust the summary the harness
reports: a reported percentile that disagrees with the recomputed one by more than 0.01 ms is a
failure, because a measurement whose own arithmetic cannot be reproduced is not evidence.

## 3. The per-platform budgets

These have **no universal number**. A platform memory ceiling, a build-size ceiling and a load-time
ceiling come from the platform's own specification, the store's limit, or the client's device matrix.
The project file `perf/thresholds.json` must carry, for every platform it ships on:

```json
"memory":     { "ceiling_mb": 1024, "source": "https://... or spec:... or instrument:...", "basis": "what document or measurement produced this number" },
"build_size": { "ceiling_mb": 2048, "source": "...", "basis": "..." },
"load":       { "ceiling_ms": 5000, "source": "...", "basis": "..." }
```

A `TODO`, `unknown`, `guess`, an empty `basis`, or a missing block for a platform the capture names is
a gate failure. The skill does not invent these values and neither does the agent: if no source
exists, the work stops (see the stop conditions in `SKILL.md`).

## 4. Regression tolerances

Against the last green capture on the same platform and hardware class:

- frame time (p50, p95, p99): **+10%** is a failure;
- peak memory: **+15%** is a failure.

These are this skill's own tolerances, not a platform fact. A project may tighten them; the gate
reads the canonical value and refuses a project file that loosens it.

## 5. Golden screenshots

At least 3 fixed camera points. Each point records its file, its declared resolution, the perceptual
diff ratio, the tolerance and the tool command that produced the diff. The gate checks the file
exists, the PNG header matches the declared resolution, `diff_ratio <= tolerance`, and
`0 < tolerance <= 0.01` (1% of pixels). The 1% bound is this skill's own bar: a broken shader or a
moved UI element exceeds it, while driver noise does not. A project may tighten it, never loosen it.

## 6. The CI barrier

The job runs `scripts/game-quality-gate.ps1 -Release` after the harness has written the capture. The
job being present is not the barrier; the job being **required** is. The proof is the branch-protection
payload:

```powershell
gh api repos/OWNER/REPO/branches/main/protection | Out-File -Encoding utf8 ci/protection.json
powershell -File scripts/game-quality-gate.ps1 -Capture perf/captures/<id>.json -Release -ProtectionJson ci/protection.json
```

The gate fails when the required status-check context `game-quality-gate` is absent from that payload.

## 7. What this table does not claim

- It does not claim a 60 fps game is possible on the hardware at hand; it says the build either holds
  the percentiles or it does not.
- It does not claim the capture came from the right scene; the record names the scene and the gate
  checks the record (the harness is the only witness to what was rendered).
- It does not claim the memory number is VRAM or working set; the capture must say which, and the gate
  checks that the scope is named.
