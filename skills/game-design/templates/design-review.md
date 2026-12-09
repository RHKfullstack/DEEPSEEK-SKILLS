# Design review — the half a checker cannot decide

`scripts/check-design.ps1` proves the pack is complete, internally consistent and traceable. It
cannot decide whether the game is any good. This file is the signed human half; fill it once per
slice and keep it beside the capture. A row with no evidence path is a claim, not a review.

Reviewer: ______________________   Date: ______________   Pack: design/game-design.json

| # | Question the gate cannot answer | Evidence path or note | Pass? |
|---|---|---|---|
| 1 | Did someone who had not seen the design play the slice, and did they clear the first encounter without being told what to dodge? | capture + playtest notes | |
| 2 | Was each pillar's `probe` actually run, by name, with the result recorded? | one line per pillar | |
| 3 | Do the per-hour economy figures come from a build or a measured run, not from arithmetic done in the document? | the run that produced `design/balance.csv` | |
| 4 | Is every `defaults[]` row `replaced` genuinely gone from the build — no template menu, HUD, save dialog or settings screen reachable by a player? | screenshot of each surface | |
| 5 | Does the authority table match the per-system netcode matrix owned by `game-netcode` (tick, prediction window, reconciliation)? | link to that artifact | |
| 6 | Are the reference games' mechanics studied and reimplemented, with nothing copied but the idea? | notes + `game-assets` licence record | |
| 7 | Was the slice built with the command recorded in `slice.buildCommand`, on a machine that is not the author's? | build log | |
| 8 | If the economy does not apply, is `notApplicableReason` true of the design rather than a way to skip the work? | the systems that would have needed one | |

**Sign-off:** the pack passes the gate, and the eight answers above are mine to defend.
Name: ______________________  Date: ______________
