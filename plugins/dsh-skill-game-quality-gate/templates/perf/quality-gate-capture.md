# Quality gate record - <build id>

> This file is **generated** by `scripts/game-quality-gate.ps1 -WriteReport perf/quality-gate-capture.md`.
> Do not hand-edit it. The capture record and the canonical table are the sources of truth:
> `dsh-skill-game-quality-gate/references/THRESHOLDS.md` (v1.1.0). Sibling skills cite this path as
> their `ref`; the numbers below are the numbers the gate enforced.

| Fact | Value |
|---|---|
| capture | `perf/captures/<build-id>.json` |
| build | `<build id>` at `<commit>` |
| platform / hardware | `<platform>` / `<hardware class>` |
| scene | `<fixed scene id>` (seed `<seed>`) |
| window / samples | `<seconds>` s / `<count>` |
| profile | `<60>` |

| Metric | Measured | Ceiling | Result |
|---|---|---|---|
| frame p50 | `<x>` ms | `<x>` ms | PASS |
| frame p95 | `<x>` ms | `<x>` ms | PASS |
| frame p99 | `<x>` ms | `<x>` ms | PASS |
| peak memory | `<x>` MB | `<x>` MB | PASS |
| build size | `<x>` MB | `<x>` MB | PASS |
| load to interactive | `<x>` ms | `<x>` ms | PASS |

Verdict: **PASS** - CHECKS `<n>` | PASS `<n>` | FAIL 0 | SKIP 0

The shape above is what a caller receives. A failing run writes the same record with the failing
lines and the check ids, so the artifact that a reviewer keeps is the artifact that failed.

The look itself is a person's judgement: this record proves the numbers, not the art.
