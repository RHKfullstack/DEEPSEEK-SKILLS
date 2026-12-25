---
name: context-handoff
description: Use before a compaction or new session, when a task runs long, or when the owner says handoff or padayon. Ships a HANDOFF gate that fails a done row with no command, a verify block with no expected output, and a second live handoff beside the first.
---

# Context Handoff

**An unrecorded conversation is work paid for twice.** Model attention degrades as the window fills (context rot), the harness compacts, and the decisions that made the work correct are gone exactly when they are needed. The next session then re-reads the repository, re-derives the decisions, re-runs the checks — or skips them and claims the state from memory.

This skill owns one artifact: the **transfer document** a session that shares none of this conversation can continue from. It ships the template (`templates/transfer-document.template.md`), the schema, and the checker (`scripts/check-handoff.ps1`) that refuses a handoff with no evidence.

**The bar: a `HANDOFF.md` the checker has not passed is a draft, not a handoff.** "Done", "handoff written" and "resumable" are claims; the gate's `RESULT: PASS` and its exit code are the evidence. Write the file, paste the gate output, then say it exists.

`organizer` owns where files live, `plannable` owns the parts and `PLAN_EVIDENCE.md`, `project-quality-chain` owns the completion block, the `senior-*` skills judge the work itself. This body carries only the transfer document and the resume protocol, and points at those owners instead of restating them.

**The write moments are Rule H1 of the always-on `deepseek-harness:handoff-policy` section** (owner asks for a handoff or a new session; a compaction notice; a plan part completed; a long operation about to start; a turn ending mid-task; the work finishing). Rule H2 there forbids a context percentage, and this body does not repeat either rule.

## Where the file lives

| Case | Path |
|---|---|
| Default | `.work/<YYYY-MM-DD>-<slug>/HANDOFF.md` in the current run's sink — one file, rewritten in place |
| The owner named a path | exactly there (`docs/handoff/<date>-<slug>.md` when it must survive the run) |
| Never | repository root, `tmp/`, or `NOTES.md` beside the source |

One live file per directory. A superseded handoff is `HANDOFF-YYYY-MM-DD-<slug>.md` and recorded `keep` in `organizer`'s manifest — never a second `HANDOFF-final.md` beside the real one. The gate fails a directory that holds two.

## The artifact — 11 sections, and what the gate refuses

| § | Section title must contain | Must contain | Refused by |
|---|---|---|---|
| 1 | `identity` | absolute working directory; `repo / branch / HEAD` as 7–40 hex or `no-git`; the owner's request quoted | `S1-NO-WORKDIR`, `S1-NO-HEAD`, `S1-NO-BRANCH` |
| 2 | `goal` | one sentence; the priority when two goals exist | `S2-EMPTY` |
| 3 | `done` | table rows `# · What · Evidence · Committed`; evidence = `` `<command>` `` `->` an observed result; committed = `yes <sha>` or `no` | `S3-EMPTY`, `S3-NO-COMMAND`, `S3-NO-RESULT`, `S3-BAD-COMMITTED` |
| 4 | `progress` | the exact stopping point (`file:line`) and what is half-written | `S4-EMPTY` |
| 5 | `next` | numbered `1..n`, no gaps, every item carrying a backticked command | `S5-EMPTY`, `S5-ORDER`, `S5-NO-COMMAND` |
| 6 | `files` | table `Path · Why · Status`; status one of committed/modified/new/pushed/reverted | `S6-EMPTY`, `S6-NO-PATH`, `S6-BAD-STATUS` |
| 7 | `decision` | every bullet carries its reason after `because` | `S7-EMPTY`, `S7-NO-REASON` |
| 8 | `open` | questions, blockers, or the literal `None - all questions answered` | `S8-EMPTY` |
| 9 | `do not redo` | `Verified already:` with the commands, and `Protected:` with what must not be touched | `S9-EMPTY`, `S9-NO-COMMAND` |
| 10 | `verify` | fenced block, every line `<command>  # expected: <exact output to compare>` | `S10-NO-FENCE`, `S10-NO-COMMAND`, `S10-NO-EXPECTED` |
| 11 | `resume` | backticked path that resolves to this exact file; names section 10 and section 5 | `RESUME-REF` |

Cross-cutting: an unfilled `<slot>`, `TODO`/`TBD`, "as discussed", "see above", "the bug we discussed" -> `PLACEHOLDER` / `RESUME-REF`; a key, token, JWT, private key or assigned password value -> `SECRET`; a malformed title line or a timestamp more than 24h in the future -> `HEADING` / `FUTURE-DATE`; a BOM or U+FFFD -> `ENCODING`.

Section 10 is the stale-handoff detector: a command without a written expectation cannot catch a state that changed, and the next session has nothing to compare against.

## The gate

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File <plugin>\scripts\check-handoff.ps1 -Path <handoff>
```

`<plugin>` is the directory that holds this SKILL.md — the loader reports it as the skill's base
directory (`resourceBase.path`); `<handoff>` is the file being written.

- exit `0` + `RESULT: PASS` -> the file is a handoff; paste the summary line in the reply.
- exit `1` -> fix every `FAIL [CODE] line N` entry and run again. Do not report the handoff as written while a code stands.
- exit `2` -> wrong path; the checker did not validate anything.
- `-CheckPaths` additionally proves that the working directory and every path in section 6 exist **on this machine**. Use it when the handoff describes this machine; leave it off for a handoff written for another machine, whose paths are portable by design.

The checker ships with `scripts/test-gate.ps1`, which runs it against seven cases — one passing fixture, five failing fixtures, and the unfilled template — and requires both the exit code and the rule code. That is the proof the gate can fail:

**EVIDENCE: `powershell -NoProfile -ExecutionPolicy Bypass -File <plugin>\scripts\test-gate.ps1` -> `7/7 cases matched`, `RESULT: PASS`, exit 0.**
**EVIDENCE: `check-handoff.ps1 -Path scripts\fixtures\pass\HANDOFF.md` -> `RESULT: PASS`, exit 0; `check-handoff.ps1 -Path scripts\fixtures\fail-no-command\HANDOFF.md` -> `FAIL [S3-NO-COMMAND]`, exit 1.**

The checker is ASCII-only on purpose: it was verified on Windows PowerShell 5.1 here, and it does not depend on the console code page.

## Writing it

1. Copy `templates/transfer-document.template.md` to the handoff path and fill it from **observed** state only: the real command, the real output, the real sha.
2. An unknown fact does not become prose — it goes to section 8 as a gap, and the Stop conditions below decide whether work continues.
3. Run the gate. Fix until `RESULT: PASS`.
4. Print the section 11 resume line in the reply — that is the paste block, not a summary of it.

## Stop conditions

Stop, state the reason, and do not write a confident handoff around it, when:

1. **A section 10 verify command fails** or returns something other than the written expectation — record the real output in section 8 as a blocker. Never write "passes" over a red run.
2. **A required fact cannot be observed** — the HEAD, the command output, the file the last session edited. Write the gap in section 8 and tell the owner; do not reconstruct it from plausibility.
3. **The gate reports `SECRET`** — redact the value to a masked identifier, tell the owner to rotate it, and do not continue until that is said. A handoff is written to a file that may be committed.
4. **Two live `HANDOFF*.md` exist** — resolve to one (archive with an ISO date or remove under `organizer`'s gate) before writing a third word.
5. **The conversation was already compacted** and the evidence is gone — write only what is observable, put the rest in section 8, and tell the owner the recovery is degraded. A rescue handoff is still a handoff; a fabricated one is not.
6. **The owner names a path outside the workspace** — say the path and stop; writing outside the workspace needs their explicit word (`organizer` O0).
7. **The work has closed and nothing follows** — remove the file inside the sink under `organizer`'s S1 rule, journal it, and say where it went. A closed task must not leave a stale document behind.

## Resume protocol — the new session

1. **Read the handoff first**, before any other file.
2. **Run section 10's commands** and compare the real output with section 3 and the written expectations. A mismatch is information: report the delta before editing anything.
3. **Check section 6 against git** — `git status --porcelain`, `git log --oneline -3`, `git diff --stat`. The file says what the last session believed; git says what is on disk.
4. **Continue at section 5, item 1**, in order — not at whichever item looks more interesting.
5. **Do not re-plan from scratch** and do not redo section 9 unless step 2 failed or step 3 shows the tree moved.

## When the work closes

A finished job does not get an updated handoff; it gets a replaced one. Open the file, delete its content, write the new handoff into the emptied file. Nothing carries over by default — the previous task survives only as a still-binding decision in section 7 or a still-passing verify in section 10. Then say it in the reply: "the handoff at `<path>` was cleared and replaced with the handoff for `<next task>`".

## Handing off to a person, versus a session

| Receiver | What to add |
|---|---|
| A new chat session | the file as-is, plus the section 11 line in the reply |
| A human picking the work up | three lines at the top: what it is, where it stands, what they must decide |
| A subagent or teammate | nothing — they get their own self-contained brief |
| Another machine or repository | the branch and HEAD; section 1 and 6 paths must be portable, so run the gate without `-CheckPaths` |

## Anti-default

| Default | The gate |
|---|---|
| Writing it at the end, as a summary | the write moments are Rule H1, not the end of the session |
| Quoting a context percentage | Rule H2; say what event triggered the write instead |
| `Done: all tests pass` with no command | `S3-NO-COMMAND` / `S3-NO-RESULT` |
| A verify block of bare commands | `S10-NO-EXPECTED` — write the output the next session must see |
| Eleven headings with "-" under them | `S2-EMPTY` … `S10-NO-FENCE`; the template is a form, not a handoff |
| "fixed the bug we discussed" | `PLACEHOLDER` / `RESUME-REF` |
| A pasted key "so the next session can use it" | `SECRET`; masked identifier only |
| `HANDOFF.md` plus `HANDOFF-final.md` | `LIVE-FILE`; archive with an ISO date or keep one |
| Resuming by re-reading the old chat | run section 10 first and quote the output |

## Definition of done

- `check-handoff.ps1` exits `0` with `RESULT: PASS`, and that line is in the reply.
- The section 11 resume line is printed, pointing at the file that was just written.
- One live handoff file; any superseded copy is ISO-dated and recorded in the manifest.
- No secret value in the file; a masked identifier only.
- When the work closed, the file was **cleared and replaced**, or removed and the owner told — and the reply said which.

## Sink retention

A run holds a live handoff only while `HANDOFF.md` sits at its root; the organizer's successor sweep keeps that run. A dated `HANDOFF-YYYY-MM-DD-<name>.md` archive keeps only itself, so a run that must survive on an archive alone is pinned with an empty `.keep` file in the run directory.

## Sources — verified 2026-12-10

- [Anthropic — Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) — context rot as the attention budget depletes; compaction; structured note-taking (a persisted notes file read back after a reset) as the mechanism this skill formalizes.
- [AGENTS.md](https://agents.md/) — the precedent for a dedicated, predictable agent-facing file, separate from the human README.
- This install's compaction configuration makes the conversation a summary at some point; **the rules here do not depend on that number**, so they behave the same on a 128k window and on a million-token one. The figure itself is unverified here and deliberately not quoted.
- The neighbouring skills, named and not duplicated: `organizer` (sink and protected set), `plannable` (parts and evidence), `project-quality-chain` (completion evidence).
