<!-- FORM, NOT A HANDOFF. Copy this file to the handoff path, replace every <...>,
     delete this comment, then run scripts/check-handoff.ps1. The gate rejects an
     unfilled copy, so this file can never ship as the handoff itself. -->

# HANDOFF — <project> — <YYYY-MM-DD HH:MM>

## 1. Session identity
- Working directory: <absolute path>
- Repository / branch / HEAD: <repo> / <branch> / <7-40 hex sha, or no-git>
- What the owner asked for, verbatim: "<quote>"

## 2. Goal in one sentence
<one sentence; if there are two goals, say which is the priority>

## 3. Done, with evidence
| # | What | Evidence (command -> observed result) | Committed |
|---|---|---|---|
| 1 | <change> | `<command>` -> `<output copied from the actual run>` | yes <sha> / no |

## 4. In progress
- <file>:<line> — <the exact stopping point>
- State: <what works now / what is half-written or broken>

## 5. Next actions, in order
1. <action> — `<exact command>`
2. <action> — `<exact command>`

## 6. Files touched
| Path | Why | Status |
|---|---|---|
| <path> | <one line> | committed / modified / new / pushed / reverted |

## 7. Decisions made, and why
- <decision>, because <reason>. Do not re-litigate: <what was rejected, and why>.

## 8. Open questions and blockers
- None - all questions answered
- <question only the owner can answer>
- BLOCKER <what is blocked> - tried <what was tried> - needed <what is needed>

## 9. Do not redo, do not touch
- Verified already: `<command>` passed at <sha>
- Protected: <files, secrets, databases, branches>

## 10. How to verify this state
```sh
<command>   # expected: <the exact output the new session must see>
```

## 11. Resume line
Paste this into the new session:

> Read `<path>/HANDOFF.md` first. It is a handoff, not a summary: run its section 10
> commands, compare the result with section 3, then continue at section 5 in order.
> Do not re-plan from scratch and do not redo section 9.
