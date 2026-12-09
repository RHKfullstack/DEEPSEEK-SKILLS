# Frame capture — lantern-2026-12-08-a41f

Threshold and measurement method: **owned by `game-quality-gate` Phase 1**. Quoted at build time from
that skill's table for `windows-x64`; not restated here on purpose, so this file has exactly one
authority.

Build measured: `lantern-2026-12-08-a41f`, packaged, vsync off, hardware
`Ryzen 5 5600 / GTX 1650 / 16 GB`.
Scene: `lantern-l3-courtyard-busy` (fixed benchmark scene, 300 s, scripted loop).

| Metric | Measured |
|---|---|
| frame time p50 | 11.8 ms |
| frame time p95 | 14.2 ms |
| frame time p99 | 19.8 ms |
| peak memory (RSS) | 612 MB |
| draw calls | 41 |

p99 exceeds a single 60 fps frame — recorded here as an open finding for `game-quality-gate`
Phase 4, not silently rounded to p95.
