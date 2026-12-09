# Dependency approval record

Copy to `docs/security/dependency-approvals.md` at the repository root. One row per **newly added direct dependency**, in the same pull request that adds it. A lockfile diff that adds a package without a row here is a stop condition, not a review comment.

Why this exists: a lockfile diff is unreadable at review speed. The approval row forces the four facts a reviewer needs — what it is, why it is needed, what it replaces, and whether it runs code at install time.

Column contract — keep these columns; the scanner cannot check this file, a reviewer does, so the diff is the audit trail.

The row below is an example; replace it. A shipped copy with the example row intact is a fabricated approval, and the reviewer cannot tell it from a real one.

| Date | Dependency | Version (resolved) | Source / registry | Integrity (sha512 or hash) | Install scripts | Why needed | What it replaces | Maintainer / repo signal | Approved by | Evidence |
|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-10 | example-lib | 2.4.1 | registry.npmjs.org | sha512-… (copy from lockfile entry) | none | Parses the vendor CSV format we currently hand-roll | (new capability) | Repo linked in package metadata, >2 maintainers, releases signed | @tech-lead | scan run 2026-12-10, row absent |

Rules:

1. **Resolved version, not the range.** Copy the version and integrity from the lockfile entry, not from the manifest.
2. **Source is a host.** `registry.npmjs.org`, a named private mirror, or `git+…` with the commit pinned. "npm" is not a source.
3. **Install scripts: `none` is a claim.** If the lockfile entry has `hasInstallScript: true` (npm) or `requiresBuild` (pnpm), say what the script does and which job it runs in.
4. **What it replaces** is either an existing package (name it) or `(new capability)`. A dependency that replaces nothing needs the strongest justification.
5. **Maintainer/repo signal** is observed, not assumed: linked repository, release history, number of maintainers, signing. Write `unverified` if you did not look.
6. **Approved by** is a person or role that exists in the repository's ownership file — not "the team".
7. **Evidence** is the scanner run or PR that shows the entry. For a removed or replaced dependency, reference the rescan that shows it gone.
