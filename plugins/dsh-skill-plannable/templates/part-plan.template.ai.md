@PlannablePlan v0.1
# TEMPLATE — copy into plans/PART<N>_PLAN.ai.md and replace every REPLACE marker.
# The gate fails on any remaining REPLACE. Required shape, by example:
#   G  -> - A guest books a room for a date range and receives a confirmation code
#   T  -> 1 Add POST /bookings with room, check-in and check-out validation
#   AC -> - A booking with a past check-in date is rejected with 422 and an inline error
#   V  -> - `npm test -- bookings` (the new rejection case must pass)
# F must name files, V must run something, AC must include a failure case.

ID=REPLACE: PART-001
PH=REPLACE: CORE
SCN=REPLACE: SCN-001
OUT=REPLACE: what becomes observably true when this part is done
DEP=[]

DICT:
G=goal; CTX=context; C=constraint; F=file; T=task; AC=acceptance; V=verify; DONE=completion; S=stop

G:
- REPLACE: the user's goal in product terms (actor + action + observable result), not "User creates a booking"

CTX:
- product: REPLACE: product name and what it does
- phase: REPLACE: phase name (part N of M)
- prior: REPLACE: PART-00n: its outcome, or "none (first part)"
- next: REPLACE: PART-00n: its outcome, or "COMPLETE"
- stack: REPLACE: the real stack and conventions found in the project

C:
- preserve-existing-work
- avoid-unrelated-edits
- ask-before-new-deps

F:
- REPLACE: path/to/file-this-part-changes

T:
1 REPLACE: one concrete action naming the module, endpoint or screen it touches
2 REPLACE: the next concrete action

AC:
- REPLACE: the positive observable result
- REPLACE: the failure or boundary case and the observable response it must give

V:
- `REPLACE: the exact command that proves the AC above`
- manual: REPLACE: what to open or read, and what it must show

DONE:
- append PLAN_EVIDENCE.md#PART-001: label + command + observed result
- run plannable complete PART-001

S:
- if REPLACE: the fact this part depends on is unknown, stop and ask
- if the plan gate exits non-zero, stop and fix the plan
