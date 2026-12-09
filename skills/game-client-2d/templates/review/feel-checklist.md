# Feel checklist — the part the gate cannot check

`scripts/check-client-2d.ps1` proves that the *decisions* exist, agree with each other, and are
mechanically consistent. It cannot prove the game feels good, the art reads, or the frame actually
fits. Those are graded by a person and by `game-quality-gate` (frame time, golden screenshots).
Fill every row. `UNRESOLVED` is a legal answer **only** with the name of the person who owns the
decision and the date it is due — then the work stops on that row instead of guessing.

| # | Question | Answer in the format stated | Status |
|---|---|---|---|
| 1 | What is the first three seconds of play? Name the exact room/scene id, the first input the player should make, and the feedback within one frame of it. | scene id + input + feedback | |
| 2 | What does the player control the camera with, if anything? Deadzone changed by player input, or follow-only? | `follow-only` or the input that overrides | |
| 3 | Which animation is the longest commitment in the game, in frames, and what can the player do during its recovery? | action name + frames + cancel rule (must match `state-machine.json` → `actions[].cancel`) | |
| 4 | What is the buffer window for the *most important* action, and what evidence shows a press one frame before the deadline still fires? | action + ms + path to `buffer-proof.json` | |
| 5 | On which platform/display does the pixel art scale by a whole number, and what happens on the display where it does not? | display + behaviour (letterbox / nearest-neighbour fractional / scale with UI) | |
| 6 | What is the worst frame in the benchmark scene, in ms, and which system owns it? | ms + stage (must match `frame-budget.json` → `allocation[].measured_ms`) | |
| 7 | Which collision layer answers "can the player stand here", and which file writes it? | layer name + path | |
| 8 | Two sprites at exactly the same y: which one draws in front, and why? | the tie-break rule (must match `camera.json` → `sort.tie_break`) | |

Rows 3, 4, 5, 6, 7, 8 are cross-checked against the JSON artifacts. A checklist row that disagrees
with the artifact is a failure of the artifact, not of the checklist: fix the JSON.

## Stop conditions for this checklist

- Row 1 has no scene id → stop. Do not pick a scene; the vertical slice is a product decision.
- Row 3's answer is a different frame count than the JSON → stop and reconcile; do not edit the JSON
  to match the prose.
- Row 5's answer is "it scales fine" → stop. Name the display and the behaviour.
- Row 6 is `UNRESOLVED` and the build is a release candidate → stop; `game-quality-gate` Phase 1
  owns the measurement and it has not been run.
