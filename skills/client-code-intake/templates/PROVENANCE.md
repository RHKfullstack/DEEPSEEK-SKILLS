# PROVENANCE.md - intake record for a client-supplied codebase

Copy this file to the **root of the client-supplied repository**, fill every field, and run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File <plugin>/scripts/check-provenance.ps1 -Path .
```

Exit 0 means the record is complete, sourced and internally consistent. Exit 1 prints one `FAIL`
line per broken rule - fix the record, not the gate. Nothing below the delimiter lines is optional:
an empty field is a failed field, and `<angle brackets>` are placeholders that always fail.

Two values are legal sentinels and mean "this field does not apply", not "I did not check":

- `NONE` - the field does not apply to this engagement (for example `re_scope_on` when there was
  no re-scope).
- `UNRESOLVED` - accepted **only** for `copyright_holder`, and **only** when
  `origin: unverified`, where no holder is known because no title exists.

## Field reference

| Field | Value | Where it comes from |
|---|---|---|
| `intake_id` | lowercase `[a-z0-9-]`, must contain `supplied_on` | your engagement slug |
| `supplied_by` | `Name <email>` - a person, not a company, not "the client" | the client's intake answer |
| `supplied_on` | `YYYY-MM-DD`, not in the future | the day the code arrived |
| `supplied_form` | `git-url` \| `archive` \| `directory` \| `vendor-handover` | how it was delivered |
| `source_ref` | the URL with the commit, the archive name, or the handover path | the delivery |
| `source_sha256` | 64 lowercase hex - **required** when `supplied_form: archive` | `Get-FileHash <archive> -Algorithm SHA256` |
| `origin` | `client-owned` \| `vendor-purchased` \| `open-source` \| `unverified` | answer to question 1 |
| `rights_instrument` | repo-relative path to the **text** document (or `NONE` when `unverified`) | answer to question 2 |
| `rights_instrument_sha256` | 64 lowercase hex of that file | `Get-FileHash legal/<instrument> -Algorithm SHA256` |
| `licence_spdx` | SPDX id (`MIT`, `Apache-2.0`), `LicenseRef-<name>`, or `NONE-PROPRIETARY` | the licence text, or the agreement |
| `copyright_holder` | the legal entity or person **named in the instrument** | the instrument's copyright line / parties clause |
| `permitted_use` | comma list from `modify, rebrand, port, extend, resell, sublicense, distribute`, or `none` | what the instrument permits |
| `work_scope` | comma list from the same set, or `none`; must be a subset of `permitted_use` | answer to question 3 |
| `attribution_required` | `yes` \| `no` | the licence terms |
| `attribution_text` | the exact notice to reproduce, or `NONE` | the licence terms |
| `sow_ref` | repo-relative path to the SOW clause **text extract**, hash-checked | your contract file |
| `sow_sha256` | 64 lowercase hex of that file | `Get-FileHash legal/<sow> -Algorithm SHA256` |
| `q1_answer` | the client's written answer to "whose code is this", verbatim | the intake message |
| `q2_answer` | the client's written answer to "which document proves it", verbatim | the intake message |
| `q3_answer` | the client's written answer to "what am I asked to do", verbatim; must name at least one `work_scope` act | the intake message |
| `re_scope` | `none` \| `rights-obtained` \| `clean-rebuild` \| `decline-specific-work` | Phase 4 of the skill |
| `re_scope_on` | `YYYY-MM-DD` when `re_scope` is not `none`, else `NONE` | the agreement date |
| `re_scope_basis` | one line: what is delivered instead, or `NONE` | your scope change |
| `contractor_retains_rights` | `yes` \| `no` | the SOW |
| `contractor_rights_basis` | **verbatim, on one line**, the SOW sentence that retains your rights, or `NONE` | the SOW |
| `supplied_roots` | comma list of repo-relative directories holding client code, or `none` | your inspection |
| `contractor_roots` | comma list of repo-relative directories holding your code, or `none`; must not overlap `supplied_roots` | your module plan |
| `contractor_additions` | `none` or an integer that equals the number of rows in the additions table below | that table |

## Record

<!-- check-provenance:begin -->
intake_id: <client>-<YYYY-MM-DD>-<slug>
supplied_by: <Name Surname> <email@example.com>
supplied_on: <YYYY-MM-DD>
supplied_form: <git-url|archive|directory|vendor-handover>
source_ref: <url@commit | archive-name | handover-path>
source_sha256: <64 hex, required for archive, else NONE>
origin: <client-owned|vendor-purchased|open-source|unverified>
rights_instrument: <repo-relative path | NONE>
rights_instrument_sha256: <64 hex | NONE>
licence_spdx: <SPDX id | LicenseRef-<name> | NONE-PROPRIETARY>
copyright_holder: <legal entity named in the instrument | UNRESOLVED>
permitted_use: <acts the instrument permits, or none>
work_scope: <acts this engagement needs, or none>
attribution_required: <yes|no>
attribution_text: <exact notice to reproduce | NONE>
sow_ref: <repo-relative path to the clause text extract>
sow_sha256: <64 hex>
q1_answer: <client's written answer about ownership>
q2_answer: <client's written answer naming the document>
q3_answer: <client's written answer naming the work>
re_scope: <none|rights-obtained|clean-rebuild|decline-specific-work>
re_scope_on: <YYYY-MM-DD | NONE>
re_scope_basis: <what is delivered instead | NONE>
contractor_retains_rights: <yes|no>
contractor_rights_basis: <verbatim SOW sentence | NONE>
supplied_roots: <comma list | none>
contractor_roots: <comma list | none>
contractor_additions: <none | integer>
<!-- check-provenance:end -->

## Contractor additions

One row per library, asset pack or snippet the contractor added. `contractor_additions` must equal
the row count. Risk review of these dependencies is **not** this record's job - that belongs to
`senior-supply-chain-audit`; this table only proves you know what you brought in and under what
licence.

| Library | Version | Licence | Source |
|---|---|---|---|
| <name> | <version> | <SPDX id or licence name> | <registry URL or "vendored"> |

## Notes

- `rights_instrument` and `sow_ref` must be **text** files (`.md`, `.txt`, `.html`, a licence file).
  A PDF fails the gate: the checker cannot confirm that a holder is named inside a PDF. Keep the
  signed PDF next to a plain-text export, point the field at the export, and name the PDF in the
  prose above the record.
- Editing the instrument after the record is written changes its hash and fails `rights.sha256`.
  That is deliberate: the record pins the document it was built on.
- The gate reads the `sow_ref` extract. It proves the clause text is in the file you hashed; it
  does **not** prove the file was signed.
