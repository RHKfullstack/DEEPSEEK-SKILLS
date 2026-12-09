# Supply-chain exception register

Copy to `docs/security/supply-chain-exceptions.md` at the repository root and keep it under review in pull requests. One row per accepted risk. The register is the only legitimate home for "we know, and we accept it".

Header fields (fill in, do not delete):
- Repository:
- Register owner:
- Maximum acceptance lifetime the project allows (state it here; a reviewer enforces it, the verifier only enforces the date):
- Last reviewed:

Column contract — do not rename. `scripts/scan-supply-chain.ps1 -VerifyFindings <findings> -ExceptionRegister <this file>` parses this table: eight columns, `YYYY-MM-DD` expiry, a non-empty owner, and a compensating control of at least 20 characters. An expired or ownerless row exits 1.

The two rows below are examples, and their expiry dates are deliberately in the past: the verifier rejects them until you replace them with real records. Do not ship a copy of this template with the example rows intact.

| ID | Rule | Location | Reason | Compensating control | Owner | Expiry | Review evidence |
|---|---|---|---|---|---|---|---|
| EX-001 | SCA-INSTALL-SCRIPT | package-lock.json [packages] node_modules/sharp | Native image bindings ship prebuilt only through an install script; no registry alternative covers our targets | Build runs in an isolated job with no deploy credentials; artefact is SBOM-diffed before release | @platform-owner | 2026-06-30 | PR #412; scan run 2026-12-10 |
| EX-002 | SCA-VENDORED | third_party/legacy-parser/ | Upstream is unmaintained and the fork carries our PHP 8.4 fix | Diff against upstream tag recorded in third_party/legacy-parser/UPSTREAM.md; no network access in that module | @backend-owner | 2026-09-30 | PR #418 |

If there are no accepted risks, replace the table body with exactly:

No exceptions.

Rules the verifier cannot enforce and a reviewer must:

- One row per rule/location pair. Do not collapse five accepted install scripts into one row.
- `Reason` explains why the fix is not available now, not why it is inconvenient.
- `Compensating control` is a real control (isolation, no credentials, diff review), not "monitoring".
- `Expiry` is a date the owning team will actually meet; renewal is a new review, not an edit of the old date.
- Removing a row requires the finding to be gone from a rescan, referenced in `Review evidence`.
