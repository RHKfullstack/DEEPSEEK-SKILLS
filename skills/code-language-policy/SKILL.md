---
name: code-language-policy
description: Use whenever code is written or committed in a repo whose owner speaks another language, or comments and identifiers drift out of English. Ships a language gate (CLP001-900) that exits 2 rather than pass while the declared language is still a placeholder.
---

# Code Language Policy

**The conversation has one language; the code has another.** The owner may speak Bisaya and still need
English inside the repository. Two surfaces, two languages, one gate that decides:

- **the reply** - the owner's language, always;
- **inside the code** - English: identifiers, comments, docstrings, test names, log lines, error
  messages, commit messages, docs;
- **the product's copy** - the locale files, referenced by key, never inlined.

A paragraph restating that is not a delivery of this skill. The delivery is a config, a report and an
exit code.

## The gate

Resolve these paths against **this skill's base directory** (the loader reports it), and run against
the repository root:

    powershell -NoProfile -ExecutionPolicy Bypass -File <skill-base>\scripts\check-code-language.ps1 -Root .

| Exit | Meaning |
|---|---|
| `0` | PASS - no blocking finding outside the baseline |
| `1` | FAIL - `CLP001` / `CLP002` / `CLP003` / `CLP900` present |
| `2` | REFUSED - config missing or incomplete, unreadable tree, stale or over-broad exclusion, or nothing to scan |
| `3` | SELF-TEST mismatch (`-SelfTest` only) |

| Rule | Meaning | Verdict |
|---|---|---|
| `CLP001` | non-ASCII letter or digit in code scope | FAIL |
| `CLP002` | a declared `lexicon.strong` token in code scope | FAIL |
| `CLP003` | non-ASCII letter inside a string literal - the inline-copy defect | FAIL |
| `CLP004` | ambiguous token (`lexicon.weak`) | WARN, triaged in the report |
| `CLP007` | typographic character (curly quote, NBSP, euro sign) | WARN, ASCII it |
| `CLP900` | file is not valid UTF-8 | FAIL, handed to `encoding-hygiene` |

Commit messages use the same rules: `-CheckCommits 3` over the last three `git log` bodies,
`-CheckMessage <file>` for a file about to go through `git commit -F`.

Prove the gate itself before trusting it - `-SelfTest` runs 11 fixtures (2 pass, 9 failing or
refusing) and asserts every exit code:

    powershell -NoProfile -ExecutionPolicy Bypass -File <skill-base>\scripts\check-code-language.ps1 -SelfTest

**EVIDENCE: the exit code of the `-Root .` run, and
`.work/<YYYY-MM-DD>-code-language/out/gate-run.txt` holding its stdout.**

## The config - what makes a generic answer impossible

`<repo>/.code-language.json`, copied from `templates/code-language.config.json`. The gate **refuses**
it until two fields are real:

- `ownerLanguage` - the language the owner actually speaks. Empty, `TODO`, `unknown` -> exit `2`.
- `lexicon.strong` - at least one real word of that language. Empty -> exit `2`.

That refusal is the point. A non-ASCII scan cannot see an ASCII-only foreign language - Indonesian
`yang`, `tidak`, or a Bisaya sentence typed without diacritics is pure ASCII and passes a byte scan
while being exactly the violation this skill exists to stop. Only a declared lexicon catches it, and
the lexicon cannot be guessed honestly. So the gate forces the language to be named, and a prose
answer produces no exit code at all.

Other fields: `include` (source globs, required), `locale` (the one surface where the product's
language belongs), `exclusions` (each needs a `reason`; an exclusion matching nothing is exit `2`, and
one covering every included file is exit `2`). No brace expansion in globs - one glob per pattern.

## Triage - one decision per finding

| Finding | Decision |
|---|---|
| `CLP001` in a comment or docstring | translate to English, keep the meaning; a comment that loses its reason in translation is deleted, not kept |
| `CLP001` in an identifier | rename only when the rename is contained - no public, exported, route or database name (see below) |
| `CLP002` | same as `CLP001`, for the token's context; the token list is the project's, not the agent's |
| `CLP003` | move the string to a locale key and reference the key |
| `CLP004` | translate / exclude with a reason / baseline - one of the three, recorded in the report |
| `CLP007` | replace with the ASCII character; if the bytes themselves are wrong that is `encoding-hygiene` |
| `CLP900` | stop: run `encoding-hygiene`, then re-run this gate. Never repair encoding here |

The gate reports one finding per `file:line:rule`, and its string-literal classifier is line-local - a
literal opened on an earlier line is reported as code scope. Read the flagged line; do not bulk-edit
from the report.

## Renames are their own change

A finding in a public function, exported symbol, route name, database column or serialized key is not
fixed in the same change as a comment cleanup. Put it in the report's PLANNED table with the symbol,
the call sites and the test that will prove the rename. A language cleanup stays reviewable; a rename
that breaks a client is a separate, tested change.

## The locale surface

The product's language is allowed in exactly the files matched by `locale` in the config - one file per
locale, keyed. A user-facing string in a component is `CLP003`. Bisaya UI copy is correct in the locale
file and wrong in the component.

## Legacy trees - the baseline only shrinks

A tree with hundreds of hits cannot be fixed in one change, and cannot be allowed to disable the gate.
Record the survivors, with the owner's acceptance, in `.code-language-baseline`:

    src/cart.js|CLP002|dili

One entry per line, `path|rule|token`. Matching findings print `BASELINED` and do not fail. An entry
that matches nothing is exit `2` (`CLP006`), so the file can only shrink; every run prints the accepted
count, and that count belongs in the report.

## Stop conditions

Stop, and say which one fired - do not guess:

1. No `.code-language.json`, and the owner's language is not established in this session. Ask exactly
   one question (which language, plus three words from it). Never invent a lexicon.
2. `powershell` / `pwsh` is not available. Mark the gate **UNAVAILABLE**; do not report PASS.
3. The gate exits `2`. Fix the config - never with a broader exclusion (the gate refuses that too), and
   never by deleting a rule to get green.
4. More than 25 blocking findings, or any in files this change did not touch. Report the count, then
   choose baseline versus separate change with the owner. No mass rename.
5. A finding sits in a public identifier, export, route, column or serialized key. PLANNED table; its
   own change, with tests.
6. A finding is in a file matched by `locale`. The config is wrong, not the file.
7. `CLP900`. Stop this gate, run `encoding-hygiene`, re-run. Bytes are not this skill's to repair.
8. The owner asks to translate the chat reply, or to rewrite pushed history. Refuse both: the reply
   stays in the owner's language, and rewriting pushed history is a worse change than the comment.

## Boundary with `encoding-hygiene`

Same territory, different question - keep the delta and do not duplicate the sibling:

| Question | Owner |
|---|---|
| Which natural language is this token? | this skill |
| Is the file valid UTF-8, does it carry a BOM, is the text mojibake? | `encoding-hygiene` |
| How do I rewrite a file without corrupting it? | `encoding-hygiene` |
| Is the English comment worth keeping, is the name good? | `senior-code-craft` |

A non-ASCII letter here is a *language* signal: either a foreign word or a localisable string. `CLP900`,
a BOM note or a repair of broken bytes is handed over, never reimplemented - no second byte-level scan,
no second CI snippet.

## Kill list - every row is mechanical

| The lazy move | What happens |
|---|---|
| Answer with the rule table and no config | exit `2` (`CLP005`): there is nothing to run |
| `"ownerLanguage": "unknown"` or a `TODO` | exit `2`: a real language name is required |
| Empty `lexicon.strong` | exit `2`: the gate will not pretend an ASCII-only language is English |
| Exclude the tree so it passes | exit `2`: an exclusion covering every included file is refused |
| Typo in an `include` glob so nothing is scanned | exit `2`: a gate that judged nothing is not a pass |
| Leave an old exclusion behind | exit `2` (`CLP006`): stale entries are removed, not kept |
| Baseline everything and never shrink | every run prints the accepted count, and a stale entry fails |
| "The CI step is optional" | deleted - the gate is the artifact, not the advice |

## Definition of done - all five, or not done

1. `<repo>/.code-language.json` exists with a real `ownerLanguage` and a non-empty `lexicon.strong`.
2. The gate was run and its **exit code** recorded: `0`, or `1` with every finding either fixed or in
   the report's PLANNED / baseline tables.
3. `.work/<YYYY-MM-DD>-code-language/out/code-language-report.md` exists, written from
   `templates/code-language-report.md`, with a row per finding.
4. Deferred renames name each symbol and the test that will prove it.
5. `CONTRIBUTING.md` carries the block from `templates/CONTRIBUTING-language-block.md` - it names the
   command, the exit codes and the `encoding-hygiene` boundary. Check it with
   `Select-String -Pattern 'check-code-language' CONTRIBUTING.md`; at least one line must match.

**EVIDENCE: that report, `.work/<YYYY-MM-DD>-code-language/out/gate-run.txt`, and the exit code of
`powershell -NoProfile -ExecutionPolicy Bypass -File <skill-base>\scripts\check-code-language.ps1 -Root .`**

There is no external standard being cited here: this is a project convention and the owner sets it.
What is not a convention is the mechanism - one declared language, one gate, one recorded exit code.

## Sink retention

The deferred-rename list in `.work/<run>/out/code-language-report.md` is copied into a tracked file in the project before the run ends, or its run is pinned with an empty `.keep` file in the run directory. The organizer's successor sweep purges a finished run 24 hours after its newest file, and a `keep` row does not stop it.
