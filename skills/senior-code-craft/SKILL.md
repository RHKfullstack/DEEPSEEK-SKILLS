---
name: senior-code-craft
description: Use when writing or restructuring code, when a file has grown confusing, or before reporting an implementation complete. Ships a craft gate that rejects undeclared files, duplicate owner sentences, magic numbers, restating comments, orphan TODOs and half-done renames.
---

# Senior Code Craft

Code is read far more often than it is written, and the reader arrives with **no memory of what you were thinking**. This skill owns the layout that makes the code obvious, and it ships a gate that refuses the residue a reader trips over.

| Owner | Ground |
|---|---|
| `senior-production-defaults` | what the code must do |
| `senior-code-review` | judging a diff before it lands |
| `senior-quality-gate` | the project's linter, PHPStan, ESLint, CI |
| `senior-test-adequacy` | whether the tests prove the change |
| `senior-architecture-review` | module and service boundaries as a design decision |
| `code-language-policy` | English inside the code |
| `organizer` | where the artifact lives |
| `project-quality-chain` | the done/ship block |
| **this skill** | **how the code reads, and the artifact that proves it** |

## The contract — one artifact, one command

Every change with code in it ships one artifact, filled from `templates/CRAFT.example.json` (or `templates/CRAFT.new-layer.json` when the layer is new), and this command exits **0**:

```powershell
python "<skill-base>/scripts\craft_gate.py" `
  --artifact .work/<YYYY-MM-DD>-<slug>/out/craft.json --diff HEAD
```

- The path above is this install's resource base; on another machine it is the directory the skill loads from. `scripts/`, `templates/` and `scripts/cases/` all sit there.
- `--diff HEAD` covers staged, unstaged and untracked files against HEAD. Use `--files src/a.ts src/b.ts` when the scope is not a git diff.
- Exit **0** pass · **1** violations · **2** the artifact itself is malformed. Exit 2 means the code has **not** been judged — fix the artifact and run again. Never report a change done on exit 2.
- The artifact lives in the run sink, or wherever the project keeps review artifacts. Never the repo root (`organizer` owns placement).
- A hit is fixed in the code, or waived in `files[].justifications` with `check`, `value`, `why`. A `why` under six words is ignored by the gate, and a reason you cannot source is a stop condition, not a shortcut.
- The gate's own contract is testable: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\selftest.ps1` runs eight cases — a clean pass, a waived pass, four failing cases, one generated oversized file and one usage error — and exits non-zero if any case stops meeting its claim.

**A paragraph cannot pass this.** G1 needs two real files of the same layer that exist on disk; G2 needs one owner sentence per file that no other file duplicates; G3–G10 run against the code itself; an empty scope fails G1. Prose about craft satisfies none of them.

## What the gate checks

| ID | It rejects | The fix |
|---|---|---|
| **G1** | a code file in the diff that `files[]` does not declare; a declared file missing on disk; a `convention_source` that does not exist, is listed twice, or is the file you are writing; an empty scope | declare every code file in scope, and cite two neighbours that exist |
| **G2** | a file with no `owns` sentence; two files claiming the same `owns`; no `surface`; fewer than four reader answers, or two that repeat | one owner sentence per file, one surface sentence, four different answers |
| **G3** | a numeric literal in production code that is not named, not `0`/`1`/`2`, and not justified | name the constant with its unit, or justify the value |
| **G4** | a whole-line comment that restates the next line; commented-out code | delete it — git remembers |
| **G5** | `TODO`/`FIXME`/`XXX`/`HACK` with no ticket, issue URL or owner within 60 characters | add the reference, or delete the note |
| **G6** | a function signature with more than three parameters | one options object with named keys |
| **G7** | a file over 400 non-blank lines with no declared reason | split by responsibility, or justify the size |
| **G8** | no module header in the first 15 lines, before the first declaration | one sentence, line 1: what this module owns |
| **G9** | a junk-drawer file name — `utils`, `helpers`, `misc`, `common`, `temp`, `_old`, `-final`, `_v2` | name the responsibility, or justify the drawer |
| **G10** | a declared rename whose old name still appears, or whose new name never appears | finish the rename, or drop the claim |

G3 skips test files (`tests/`, `*.test.*`, `*.spec.*`, `__tests__/`, `fixtures/`) and config paths, because a literal there is the point. The other nine checks run everywhere.

## What the gate does **not** check

It is a residue screen, not a style judge — and not a replacement for the project's linter. It cannot judge abstraction level, nesting, whether a name is truly intention-revealing, whether a comment's reason is true, or whether a 401-line file really needs splitting. Those stay a reviewer's call, which is why G2 makes you write the sentences and G7 makes you defend the size. If the gate passes, the residue is gone; it does not follow that the code is good.

## Phase 0 — Read the layer before you write

Open two files of the same layer. Copy their conventions:

1. Import order and grouping.
2. Naming style (`camelCase`, `snake_case`, suffixes like `Repository`, `Service`).
3. Where types live — inline or separate.
4. Comment density, and whether public APIs get doc comments.
5. File length and how responsibilities are split.

**The codebase's convention beats your preference.** A third pattern is a defect even when it is prettier. Record both files in `convention_source` with what you took from each: G1 checks that they exist, that they are not the file you are writing, and that the sentence names something.

If the layer is genuinely new, set `new_layer: true` and write the pattern you are starting in `convention`, one sentence.

**EVIDENCE:** `scripts/craft_gate.py --artifact <artifact> --diff HEAD` exits 0 with G1 satisfied.

## Phase 1 — The file skeleton

Every file reads top to bottom in a predictable order:

```text
1. Module header        one sentence: what this file owns          (G8)
2. Imports              external, then internal, then types
3. Constants            named, with the unit in the name          (G3)
4. Types / interfaces   the shape of what flows through the file
5. Public functions     reading order: entry point first, then what it calls
6. Private helpers      directly below their first caller
7. Exports              inline or at the end - pick one and keep it
```

Rules:

- **One reason to change per file.** It is the `owns` sentence; G2 rejects two files with the same one.
- **No dead code.** No commented-out blocks, no unused imports, no `_old` suffixes — G4.
- **No orphan notes.** A `TODO` carries a ticket, an issue URL or an owner — G5.
- **No side effects at import time** except a deliberate entrypoint.
- A file past roughly 300–400 lines is a prompt to look for the second responsibility; past 400 it needs a declared reason — G7.

**EVIDENCE:** gate exit 0, G7 and G8 clean.

## Phase 2 — Names carry the meaning

A name answers "what is this and why does it exist" without reading the body.

| Rule | Bad | Good |
|---|---|---|
| Domain words, not types | `stringList`, `obj`, `data` | `pendingInvoices`, `parsedConfig` |
| Unit in the name | `timeout`, `price` | `timeoutMs`, `priceCents` |
| Boolean reads as a question | `flag`, `status` | `isVerified`, `hasAccess` |
| Verb for actions, noun for values | `userData()` returning a user | `getUser()` / `user` |
| No invented abbreviations | `usr`, `cfg`, `btn` | `user`, `config`, `button` |
| Pronounceable, searchable | `hndlClk`, `x2` | `handleClick`, `retryCount` |
| One verb per intent across the layer | `fetchUser` here, `getUser` there | one verb, recorded in `convention_source` |

Two residues the gate can prove:

- **Magic numbers.** A number in production code carries a unit and a name, or a justification. `86400` becomes `SECONDS_PER_DAY = 86_400`; a value from a provider spec is named in `justifications` with the spec section — G3.
- **A lying or lazy name.** A file called `helpers` or `utils` is a drawer, not a responsibility — G9. A rename is complete in the same change: declare `{"from": "applyInvoice", "to": "settleInvoice"}` in `renames[]` and the gate proves the old name is gone and the new one exists — G10.

**The test:** cover the body, read the signature and the call site. If the name does not say what happens, rename it before writing the body.

**Language:** the code is English — identifiers, comments, commit messages, test names — even when the conversation is not. The reply stays in the owner's language, and user-facing copy belongs in a locale file. `code-language-policy` owns that rule; this skill only repeats the boundary.

**EVIDENCE:** gate exit 0, G3, G9 and G10 clean, `renames[]` empty or complete.

## Phase 3 — Function shape

- **One level of abstraction.** A function orchestrates calls or does one concrete thing — not both.
- **Guard clauses, not nesting.** Return early; never `else` after a `return`. Two levels of indentation is the ceiling.
- **Three parameters maximum** — G6. Beyond that, one options object with named keys.
- **No boolean parameters.** `render(true)` says nothing; `render({ compact: true })` does.
- **Side effects are named.** `saveInvoice`, `sendReceipt`, `writeAudit` — never `processInvoice` when it writes to the database.
- **Pure where it can be.** A calculation that touches IO cannot be tested without a fixture; a pure one can be tested from a table.

```js
// bad: the happy path is buried
function settle(order) {
  if (order) {
    if (order.items.length) {
      if (order.isPaid) {
        if (!order.settled) {
          return runSettlement(order);
        }
      }
    }
  }
}

// good: the guards are the documentation
function settle(order) {
  if (!order?.items.length) throw new Error("empty order");
  if (!order.isPaid) throw new Error("unpaid order");
  if (order.settled) return order;          // idempotent
  return runSettlement(order);
}
```

**EVIDENCE:** gate exit 0 for G6, and the `reader.error_path` answer names what the guards throw.

## Phase 4 — Comments that earn their place

Four kinds survive review:

1. **Why.** The reason behind a non-obvious decision — a constraint, a workaround, a business rule.
2. **A warning.** "Must run before `X`", "O(n²) on purpose, n < 10", "do not call this in a loop".
3. **A source.** The ticket, spec, regulation or upstream issue that justifies the code.
4. **A public API doc.** Parameters, return, errors thrown — for anything another module calls.

Never: a comment that restates the code (G4), commented-out code (G4), a `TODO` without an owner and an issue (G5), or a decorative banner — the function names already do that job.

**EVIDENCE:** gate exit 0, G4 and G5 clean. Every waiver names the ticket or spec it came from.

## Phase 5 — Module boundaries

- **Imports only at the top**, grouped, no circular imports.
- **An explicit public surface**, written in the file's `surface` sentence: where the module's contract ends and its internals begin — G2. A barrel file only where a package boundary needs one.
- **Types next to what they describe**, or in one shared types module — one policy for the whole project.
- **Configuration in one place.** Environment reads belong in the config module, not scattered through the call stack.
- **A shared helper moves only at the third use.** Two copies is a coincidence; three is a pattern.

**EVIDENCE:** gate exit 0 with `surface` filled for every file.

## Phase 6 — The declared scope

`files[]` **is** the scope. Every file the change touches is declared and owned; anything else the diff contains is a drive-by and fails G1. Name the change in `change`, in the domain's words.

The reviewer-side rules stay yours to keep: one change per commit, formatting and renames in their own commits, each commit revertible alone, and a commit message that says what and why. The gate cannot see commit granularity — `senior-code-review` judges that, and this section does not pretend otherwise.

**EVIDENCE:** gate exit 0, G1 clean against the real diff.

## Phase 7 — The five-minute test

Hand the file to someone who has never seen the project. Within five minutes they should answer:

1. **What does this file own?**
2. **Where does execution start?**
3. **What happens on the error path?**
4. **What would break if I changed X?**

Write those four answers into `reader{}`, eight words each, four different answers — G2. If any answer needs a guided tour, the file is organised for the author's memory rather than the reader's lack of it.

**EVIDENCE:** gate exit 0 for G2; the four answers are the ones a stranger would give, not the ones you would.

## Anti-default table

| Tutorial default | The craft | Check |
|---|---|---|
| `function doStuff(a, b, c)` | `settleInvoice(invoice, { at })` | G6 |
| Four levels of nesting | guard clauses, two levels maximum | reviewer |
| A comment above every line | a comment where the *why* is non-obvious | G4 |
| An 800-line file | split by responsibility, named for it | G7 |
| `data`, `temp`, `flag`, `arr` | domain words with units | reviewer |
| Commented-out code | deleted — git has it | G4 |
| Magic number `86400` | `SECONDS_PER_DAY = 86_400` | G3 |
| `// TODO later` | `// TODO(PAY-441): ...` | G5 |
| `utils.js`, `helpers.js` | `invoice_totals.js` | G9 |
| A rename in a later commit | `renames[]`, proven complete now | G10 |
| A file with no header | one sentence saying what it owns | G8 |

## Stop conditions

Stop and report — do not guess, invent, or quietly widen scope:

1. **Two files of the layer disagree on a convention.** Name both and the conflict; do not invent a third pattern.
2. **The `owns` sentence needs "and".** The file has two responsibilities: split it, or report the split as out of scope.
3. **A hit needs a waiver whose reason you cannot source.** An invented reason is worse than a reported violation.
4. **The gate exits 2.** The artifact is malformed and the code has not been judged.
5. **A rename required by G10 reaches a file outside your write scope.** Report the half-done rename; do not edit outside scope, and do not silently drop the `renames[]` entry.
6. **A file is over 400 lines and the second responsibility is real but out of scope.** Waive with the ticket that owns the split; if no ticket exists, report it.
7. **No diff and no `--files` list.** You cannot prove scope; get the list before running anything.

## Definition of done

- `.work/<run>/out/craft.json` exists, filled, with no placeholder sentences.
- `scripts/craft_gate.py --artifact <artifact> --diff HEAD` exits **0** on the real diff.
- Every code file in the diff is declared; every `owns` sentence is unique to its file.
- Every waiver names a ticket, a spec section, or an existing convention.
- The four `reader` answers are ones a stranger could give after five minutes.
- The commit log reads as one named change, not "fix" or "update" — a reviewer's check; the gate cannot see commit granularity.

## Sink retention

`craft.json` lives at `.work/<YYYY-MM-DD>-<slug>/out/craft.json`. When a later review must read its waiver reasons, the file is copied into the project tree, or its run is pinned with an empty `.keep` file in the run directory.

## Sources — verified live 2026-10-29, re-checked 2026-12-10

- [Google style guides](https://google.github.io/styleguide/) — per-language conventions with rationale.
- [Airbnb JavaScript style guide](https://github.com/airbnb/javascript) — the most cited JS conventions, with examples.
- [PEP 8](https://peps.python.org/pep-0008/) — Python layout, naming and import rules.
- [The Zen of Python (PEP 20)](https://peps.python.org/pep-0020/) — the principles the rules serve.
- [Laravel contribution guide](https://laravel.com/docs/11.x/contributions) — the conventions a Laravel codebase already expects.
- [Refactoring Guru — code smells](https://refactoring.guru/refactoring/smells) — the named symptoms, with fixes.
- [Naming cheatsheet](https://github.com/kettanaito/naming-cheatsheet) — a compact naming reference across paradigms.
- [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) — the commit-message format when a project uses it.
