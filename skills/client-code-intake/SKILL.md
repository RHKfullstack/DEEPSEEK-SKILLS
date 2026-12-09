---
name: client-code-intake
description: Use when a client hands over a repository or archive to modify, rebrand or port, before quoting the work. Ships a hashed rights instrument, a warranty and indemnity clause, and a PROVENANCE record the gate refuses until the holder is named inside it.
---

# Client Code Intake

A client-supplied repository is not just code. It is an asset with a chain of title, and the
contractor is the one who ends up shipping it. This skill turns intake into two artifacts and one
command: a provenance record (`PROVENANCE.md`) that a checker validates, and a warranty / indemnity /
limitation clause inside the signed statement of work. Take the work, record the warranty, scope the
deliverable, and let the gate - not your memory - decide whether the record is complete.

Refusing the client is the last resort. Refusing to start on an incomplete record is the first move.

## The three artifacts

| Artifact | Path | Done when |
|---|---|---|
| Intake record | `PROVENANCE.md` at the root of the working copy | `scripts/check-provenance.ps1 -Path <repo>` exits **0** |
| SOW clause | merged into the signed SOW; the clause text extract is saved and named by `sow_ref` | the extract is hashed in the record and contains the warranty, indemnity and limitation markers |
| Separability | `supplied_roots` and `contractor_roots` in the record | the two root sets are disjoint (`scope.rootsDisjoint`) |

A `PROVENANCE.md` that has not passed the gate is a note, not a record. The gate is the deliverable.

## Phase 0 - Before quoting: the three questions, in writing

Send them in the same message as the scope, worded so the answer is a value and not a feeling. Each
answer is recorded verbatim in `q1_answer`, `q2_answer`, `q3_answer`; the gate refuses an answer
under 12 characters and refuses `TODO`, `TBD`, `unknown`, `n/a`, `placeholder`.

1. **"Whose code is this?"** - owned by you / bought from a vendor (name and date) / open source
   (with its licence) / we do not know where it came from.
2. **"Which document proves it?"** - a licence file, a vendor agreement, an assignment, a receipt, or
   a written confirmation that names the legal entity. Ask for the document, not a link to it.
3. **"What am I being asked to do with it?"** - get the list from `modify, rebrand, port, extend,
   resell, sublicense, distribute`. A sentence like "freshen it up" maps to no act and cannot be
   priced or checked.

| Answer to Q1 | `origin` | Instrument required | Consequence |
|---|---|---|---|
| "It is ours" | `client-owned` | written confirmation naming the entity | `work_scope` must sit inside `permitted_use` |
| "We bought it" | `vendor-purchased` | the vendor agreement, with the permitted acts listed | same, and the agreement's limits are the ceiling |
| "It is open source" | `open-source` | the licence file, read, with its SPDX id | notices kept, `attribution_*` filled |
| "We do not know" | `unverified` | none exists | blocking - Phase 5 before any work |

No answer is not an answer. A client who does not reply, or replies "not sure", is on the
`unverified` row: the record stays open and the gate fails.

## Phase 1 - What counts as an instrument, and what the gate does to it

An instrument is a **file whose text names the rights holder**, pinned by its hash. The gate enforces
exactly that, in this order:

| Gate code | Test | Why |
|---|---|---|
| `rights.notAUrl` | the value is a path, not `https://`, `git@` or `ssh://` | a repository link is not a permission |
| `rights.exists` | the file is in the repository | an instrument nobody can open is not evidence |
| `rights.sha256` | the recorded hash equals the file on disk | pins the document the record was built on |
| `rights.textReadable` | the file is text, not PDF | the holder has to be findable inside it |
| `rights.holderNamed` | `copyright_holder` appears in the file, case-insensitive | a document that never names the holder proves nothing |

Not instruments: a link, a screenshot, a verbal "it's ours", a colleague's email, or a licence that
names a third party as the holder. A PDF fails by design - keep the signed PDF, save a plain-text
export next to it, point `rights_instrument` at the export, and name the PDF in the prose above the
record.

Open source is the one case where reading matters more than filing: record the SPDX id in
`licence_spdx` (the list is at `spdx.org/licenses`; an unlisted licence becomes
`LicenseRef-<name>` with the full text attached), and fill `attribution_required` and
`attribution_text` from the licence's own notice.

## Phase 2 - The clause that lets you take the job

Merge the clause from `templates/SOW-CLAUSE.md` into the statement of work before it is signed, in
the language of the contract. Three parts, three jobs, three markers:

- **Warranty** - the client states the rights are theirs. Marker: `warrant`.
- **Indemnity** - a rights holder sues, the client covers you. Marker: `indemnif`.
- **Limitation** - your exposure is the fee, not the damages. Marker: `limitation of liability`, or
  `liability ... limited`, or `limited to the fees`.

The gate reads the **text extract** named by `sow_ref`, hashes it, and fails if any marker is missing
(`sow.warranty`, `sow.indemnity`, `sow.limitation`). Redlining that removes a part is therefore
visible instead of silent. If you retain your own tooling, put the retaining sentence in the SOW on
one line and quote it verbatim in `contractor_rights_basis` - `rights.basisInSow` looks the quote up
in the hashed extract, so a basis the contract does not actually contain fails.

A lawyer reads this once for your jurisdiction; reusable wording is then kept on file. The clause is
a drafting pattern, not legal advice, and this skill cannot test enforceability anywhere.

**EVIDENCE:** the extract at `sow_ref` (worked example:
`scripts/fixtures/pass-client-owned/legal/sow-acme.md`) + `sow_sha256` in the record + `sow.warranty`,
`sow.indemnity`, `sow.limitation` all `PASS`.

## Phase 3 - The record

Copy `templates/PROVENANCE.md` to the root of the working copy. It carries the 28-field reference and
the delimited record block. Fill every field; two sentinels are legal and mean "does not apply", not
"did not check":

- `NONE` - the field does not apply (for example `re_scope_on` when there was no re-scope).
- `UNRESOLVED` - accepted **only** for `copyright_holder`, **only** when `origin: unverified`.

Angle-bracket placeholders (`<...>`) always fail `record.noPlaceholders`. A field group:

| Group | Fields | Source of the value |
|---|---|---|
| Delivery | `intake_id`, `supplied_by`, `supplied_on`, `supplied_form`, `source_ref`, `source_sha256` | the day the code arrived; archive deliveries need the sha256 |
| Rights | `origin`, `rights_instrument`, `rights_instrument_sha256`, `licence_spdx`, `copyright_holder`, `permitted_use` | Phases 0-1, read out of the instrument |
| Work | `work_scope`, `attribution_required`, `attribution_text` | answer 3, clipped to what the instrument permits |
| Contract | `sow_ref`, `sow_sha256`, `q1_answer`, `q2_answer`, `q3_answer`, `re_scope*`, `contractor_retains_rights`, `contractor_rights_basis` | Phase 2 and the intake thread |
| Boundary | `supplied_roots`, `contractor_roots`, `contractor_additions` | your module plan and the additions table |

`permitted_use` and `work_scope` are comma lists from `modify, rebrand, port, extend, resell,
sublicense, distribute`. `work_scope` must be a subset of `permitted_use` (`scope.withinRights`) -
that comparison is the whole point of the record: a rebrand on a maintenance-only licence fails here,
in writing, before the quote is sent.

`## Contractor additions` lists what **you** brought in - library, version, licence, source - and
`contractor_additions` must equal the row count (`additions.count`). This is a provenance list, not a
risk audit: vulnerability, age and pinning belong to `senior-supply-chain-audit`.

**EVIDENCE:** `PROVENANCE.md` + `legal/` instruments + `git log -- PROVENANCE.md` (the record is
committed with the first change, not carried in chat).

## Phase 4 - Run the gate

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/check-provenance.ps1 -Path . -Record PROVENANCE.md
```

- Exit **0** - the record is complete, sourced and internally consistent. Paste the `RESULT` line
  into the quote thread or the ticket.
- Exit **1** - one `FAIL` line per broken rule, with the field and the value. Fix the record, not the
  gate. The gate asserts the schema, the two hashed documents and the cross-field rules; the passing
  fixture prints `RESULT  49 PASS  0 FAIL  0 WARN`.
- `WARN` never changes the exit code: a `roots.missingSupplied` entry is a directory you have not
  created yet, not a lie in the record.

The checker's own proof ships with it: `scripts/fixtures/pass-client-owned` exits 0, and
`scripts/fixtures/fail-unverified-origin`, `scripts/fixtures/fail-scope-exceeds-rights` and
`scripts/fixtures/fail-link-instead-of-licence` each exit 1 on exactly one rule. Run them before
trusting the gate.

## Phase 5 - When the answer is "we found it online"

Do not start, and do not walk away either. Offer three outcomes, in this order, and **record which
one was agreed before any work starts**:

1. **Get the rights.** The client buys a licence or obtains written permission. Then `origin` moves to
   `client-owned` or `vendor-purchased`, the new document becomes `rights_instrument`, and
   `re_scope: rights-obtained` with `re_scope_on` and `re_scope_basis`.
2. **Clean rebuild.** Reimplement the same behaviour with original code and licensed assets. The
   supplied code is reference only, so `origin: unverified` stays, `rights_instrument: NONE`,
   `copyright_holder: UNRESOLVED`, `permitted_use: none`, `work_scope: none`, and
   `re_scope: clean-rebuild` with a basis naming what is delivered instead. Quote it as its own line
   item, and keep `supplied_roots` disjoint from `contractor_roots`.
3. **Decline the specific work.** `re_scope: decline-specific-work`, dated, with the basis stating
   what you will do instead, so the relationship survives the refusal.

`origin: unverified` with `re_scope: none` fails `rescope.notBlocked`. That is the stop: an unverified
chain of title plus a delivered derivative is the one outcome this skill exists to prevent.

**EVIDENCE:** the `re_scope`, `re_scope_on`, `re_scope_basis` fields, and the `rescope.*` assertions
green on a record that is otherwise complete for the chosen outcome.

## Phase 6 - Keep your work separable

Two root lists, and the gate fails when they overlap (`scope.rootsDisjoint`):

- `supplied_roots` - the directories holding client code: `src, public`.
- `contractor_roots` - the directories holding yours: `contractor, tools`.

New code goes in your own modules, never interleaved into supplied files; a clean rebuild is then a
swap, not a rewrite. Tooling and scripts stay in your root with your own notice when the SOW retains
them. Deliver a change list - the diff summary is the deliverable's boundary - and do not sign over
more than the contract says. File layout and repo conventions belong to `senior-code-craft`; this
skill only fixes the boundary and checks it.

**EVIDENCE:** `supplied_roots`, `contractor_roots`, `scope.rootsDisjoint: PASS`, plus the change list
attached to the invoice.

## Anti-default table

| Default | What this skill ships instead | Proof it happened |
|---|---|---|
| Start work, ask nothing | three questions in writing before the quote | `q1_answer`, `q2_answer`, `q3_answer` |
| "The client said it is fine" | the warranty in the signed SOW | `sow.warranty` on the hashed extract |
| A repository link as proof of rights | a file that names the holder | `rights.notAUrl`, `rights.holderNamed` |
| No record of where the code came from | `PROVENANCE.md` with a hashed instrument | gate exit 0 |
| Rights filed but never compared to the work | `work_scope` subset of `permitted_use` | `scope.withinRights` |
| Refusing the whole client | re-scope: rights, clean rebuild, or decline the specific work | `re_scope` + dated basis |
| Your code mixed into theirs | disjoint root lists | `scope.rootsDisjoint` |
| Liability somewhere in the contract | warranty + indemnity + limitation, markers checked | `sow.indemnity`, `sow.limitation` |
| "We will fix the paperwork later" | the gate fails and the quote is not sent | exit 1 |

## Stop conditions

Stop, do not quote, and do not start when any of these is true:

1. No instrument exists, or the only thing offered is a link (`rights.notAUrl`).
2. `origin: unverified` with no recorded re-scope (`rescope.notBlocked`).
3. `work_scope` contains an act the instrument does not permit (`scope.withinRights`).
4. The client refuses the warranty / indemnity / limitation clause - the title risk would be yours
   personally, and the fee does not cover it.
5. `contractor_roots` overlaps `supplied_roots` (`scope.rootsDisjoint`) - decide the module boundary
   before the first commit, not after.
6. The instrument or the SOW extract is a PDF, or its recorded hash no longer matches
   (`rights.textReadable`, `rights.sha256`, `sow.sha256`).
7. The gate exits non-zero for any other rule. Fix the record; never edit the gate to pass.

A stop is a written outcome, not silence: record it in the thread and, where the client needs it, in
`re_scope_basis`.

## What this skill does not own

| Question | Owner |
|---|---|
| Are these dependencies safe, pinned, licensed per package? | `senior-supply-chain-audit` |
| Is the supplied code any good, and what is wrong with it? | `senior-work-audit` |
| How should the new code be structured and reviewed? | `senior-code-craft`, `senior-code-review` |
| Trust boundaries, auth, data flows of the resulting system | `senior-threat-model` |
| Framework defaults, production readiness | `senior-production-defaults` |
| Where artifacts live, what may be deleted | `organizer` |
| The done/ship evidence block | `project-quality-chain` |

This skill owns exactly one thing: **the record that says where the code came from, who said it may
be used, what the contract permits, and what the gate verified.**

## Definition of done

- The three answers are in the record, in the client's words.
- `rights_instrument` exists, is text, is hashed, and names the recorded holder.
- `work_scope` is a subset of `permitted_use`.
- The SOW extract carries warranty, indemnity and limitation, and its hash matches.
- `contractor_roots` and `supplied_roots` are disjoint.
- `contractor_additions` equals the additions rows.
- `scripts/check-provenance.ps1` exits 0 and the `RESULT` line is quoted where the work is tracked.

Existence is not done: a file named `PROVENANCE.md` copied from the template, with placeholders still
in it, fails every field assertion it contains.

## Limits

The gate proves that the record is complete, sourced and internally consistent, and that the
documents it names have not changed since. It does **not** prove the client's warranty is true, does
not verify authorship, does not search title, does not read a signature, and does not make a
derivative lawful toward a rights holder. That is what the clause is for, and why the record exists:
when a claim arrives two years later, the answer is a committed file with a named holder, a hashed
instrument and a dated clause - not a recollection.

## Sources

- SPDX License List - the identifier namespace accepted by `licence_spdx`
  (https://spdx.org/licenses/, checked 2026-12-10: HTTP 200).
- SPDX project home - the licence-expression standard the `LicenseRef-<name>` form comes from
  (https://spdx.dev/, checked 2026-12-10: HTTP 200). The specification page itself
  (`spdx.github.io/spdx-spec/`) did not respond from the machine this skill was written on, so
  `LicenseRef-` is stated here as the form this gate accepts, not as a fetched quotation.
- The warranty / indemnity / limitation structure is a drafting pattern used by contractors; the
  templates here are wording, not legal advice, and enforceability is a question for a lawyer in the
  relevant jurisdiction.
