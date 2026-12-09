# Reachability record

Copy to `.work/<YYYY-MM-DD>-supply-chain-audit/out/reachability.md` for the audit run. One row per advisory that entered the report — including the ones you close. This file is the evidence that "not reachable" was established rather than asserted; the scanner cannot produce it.

Why this exists: the scanner finds the advisory, not the call path. A verdict without the method and the path is prose, and prose is what this skill exists to replace.

Column contract — keep these columns.

| Advisory | Package@version (resolved) | Database | Vulnerable symbol / API | Call path (file:line) | Reachable | Method | Preconditions | Disposition | Owner |
|---|---|---|---|---|---|---|---|---|---|
| GHSA-xxxx-xxxx-xxxx | example-lib@2.4.1 | OSV | `decodeHeader()` | `src/ingest/reader.ts:118` → `example-lib.decodeHeader` | yes | `rg "decodeHeader" src/` plus call graph | Attacker controls the uploaded CSV header; upload endpoint is authenticated but not tenant-scoped | fix: upgrade to 2.4.3 | @backend-owner |
| CVE-2025-00000 | log-lib@1.0.0 | OSV | XML parser in `parse()` | none — package included by the test runner only | no | `npm ls log-lib` shows dev-only; `rg "log-lib" src/` returns nothing | Not in the production artefact | not-applicable | @platform-owner |
| GHSA-yyyy-yyyy-yyyy | native-crypto@3.1.0 | OSV | key derivation on 32-bit only | unknown — prebuilt binary, symbols stripped | unknown | read release notes; no symbol table to confirm | Deployment is 64-bit only, but that is a deployment fact, not a package fact | accept until 2026-03-31, see EX-003 | @security-owner |

Rules a reviewer enforces:

1. **`Reachable` has three values** — `yes`, `no`, `unknown`. `unknown` is not `not-applicable`; it blocks closure unless an `accept` with an owner and expiry is recorded in the exception register.
2. **`no` needs absence evidence** — the grep, the dev-only resolution, the call graph — quoted in `Method`, not a claim.
3. **`yes` needs the path** — at least one `file:line` in your code that reaches the vulnerable symbol, plus the preconditions that make it exploitable.
4. **`Method` names the tool and the query**, so a later reader can rerun it.
5. **Every row ends in a disposition** that also appears in `supply-chain-findings.md` for the same package, or in the exception register by ID.
6. **Rescan correlation:** if the fix is an upgrade, the rescan JSON must show the advisory gone; a version bump that still resolves the vulnerable transitive version is not a fix.
