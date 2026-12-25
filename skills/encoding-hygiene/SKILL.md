---
name: encoding-hygiene
description: Use whenever writing files from a shell or script, when text shows a-circumflex-euro or a-dash, when a skill or config silently fails to parse, or when a validator reports a BOM. Ships a byte-level gate (scripts/scan.mjs) that fails the build on a BOM, invalid UTF-8 or a mojibake signature.
---

# Encoding Hygiene

<!-- deliberate-mojibake-examples -->

<!-- The marker line above is this skill's exemption marker: the gate skips a file that carries it.
     This file has to show corrupted sequences, so it declares itself rather than pretending to be
     clean. Phase 4 states the rules that keep the marker from becoming a hiding place. -->

Mojibake is silent corruption, not a cosmetic bug. The file opens, the tests pass, the feature works,
and every em dash, quotation mark, arrow and accented letter in it is wrong. Nothing throws. The
corrupted text then goes into a commit, gets read by a model, and becomes part of the next author's
source of truth. In this pack it survived **36 days** across 11 skill bodies and one always-on prompt
file, because the only check anyone ran was a console print — and the console lied.

Three facts from that incident shape everything below:

- The **console is not an instrument**. Windows PowerShell 5.1 prints a correct em dash and a
  corrupted one identically, so three separate inspections concluded "the file is fine".
- The **whole-file round trip destroys the text it is meant to save**, and the character count can
  read identical before and after.
- A **repair without a gate** is a delay, not a fix.

## The gate ships with this skill

```
node <skill-base>/scripts/scan.mjs .
```

Exit `0` clean, `1` findings, `2` usage or I/O error, `3` a report does not describe the tree.
It reads bytes from disk and never asks a console. `--help` lists the flags; these three carry the
skill: `--out`, `--include-exempt`, `--verify-report`.

```powershell
# the report, written by the tool - not by a shell redirect
node <skill-base>/scripts/scan.mjs --out out\encoding-scan.json .
node <skill-base>/scripts/scan.mjs --include-exempt .                  # what the exemptions hide
node <skill-base>/scripts/scan.mjs --verify-report out\encoding-scan.json
```

`--out` writes the JSON with `writeFileSync`, because redirection is not encoding-neutral: in Windows
PowerShell 5.1 `node scan.mjs --json . > report.json` produces a **UTF-16LE** file starting `ff fe`,
and the next tool cannot parse it. (Observed while building this skill, in the very step that was
supposed to prove the tree was clean.) Use `--out`, or a redirect from a shell whose redirection is
byte-exact.

**No paragraph closes this skill.** The only accepted closure is an exit code, the JSON that produced
it, and a `--verify-report` exit `0` on that JSON. "I checked the encoding" without those three is an
unanswered task, and it is the exact answer that let the original corruption live for a month.

## Phase 0 — the three ways text rots

| # | What happened | What you see | What it breaks |
|---|---|---|---|
| 1 | UTF-8 bytes were decoded as cp1252/ANSI, then saved as UTF-8 | `â€”` (codepoints `00e2 20ac 201d`) for an em dash; `Ã©` (`00c3 00a9`) for é | every renderer shows the wrong characters |
| 2 | Text was written as UTF-16 where UTF-8 was expected | `ff fe` (LE) or `fe ff` (BE) at byte 0, or a `00` between ASCII bytes | shells, git, YAML and most parsers read garbage or refuse |
| 3 | A BOM was written at byte 0 of a UTF-8 file | `ef bb bf` | a leading `---` is no longer line 1: YAML frontmatter is invisible and a skill or config silently does not register |

Case 1 spreads because it is a round trip through a tool that guessed the encoding. Case 3 fails
quietly: the entry is simply not there. **All three are findings of the gate** — `mojibake`,
`utf16-bom`/`nul-bytes`, `utf8-bom`.

## Phase 1 — write with no BOM, on every path

Measured on this host on 2026-12-10 (Windows PowerShell **5.1.26100.9818**; there is no PowerShell 7
here; node v24.15.0; Python 3.14.4 with `locale.getencoding()` = `cp1252`). Bytes are what landed on
disk.

| Surface | Correct write | The trap, as bytes |
|---|---|---|
| PowerShell 5.1 (any) | `[IO.File]::WriteAllText($p,$s,[Text.UTF8Encoding]::new($false))` | — this is the path every file in this run was written through |
| PowerShell 5.1 | — | `Set-Content -Encoding UTF8` → `ef bb bf 64 61 73 68 3a`; `Out-File -Encoding utf8` → same BOM |
| PowerShell 5.1 | — | `Out-File` with no `-Encoding`, and `>` → `ff fe 64 00 61 00`, UTF-16LE |
| PowerShell 7 | `Set-Content -Encoding utf8NoBOM` | `unverified` — no PowerShell 7 on this host; in 7 `-Encoding utf8` means no BOM, the opposite of 5.1 |
| node | `fs.writeFileSync(p, text, "utf8")` | writes exactly the bytes of the string; a `ef bb bf` appears only if the string starts with U+FEFF |
| Python | `open(p, "w", encoding="utf-8", newline="\n")` | `open(p,"w")` wrote `64 61 73 68 3a 20 97 20` — a lone `0x97`, **invalid UTF-8**, because the locale decided |
| Windows PowerShell 5.1 script files | a `.ps1` with non-ASCII is saved **UTF-8 with BOM** | UTF-8 without BOM is read as cp1252: `c3 a9` executes as `00c3 00a9`; an em dash becomes `â€”` and the `U+201D` terminates the string → the script does not parse |
| MySQL, HTTP charset, PHP | `unverified` — not exercised on this host; do not repeat these from memory, measure them with the gate | — |

Three rules hold across every surface:

- **Read as UTF-8 too, and name the call.** A reader that guesses is how a *correct* file gets
  reported as corrupt: `Get-Content -Raw` on bytes `e2 80 94` returns codepoints `00e2 20ac 201d`,
  while `Get-Content -Raw -Encoding UTF8` returns `2014`. In Python the defensive read is
  `encoding="utf-8-sig"`: with `utf-8`, `json.load` raises `Unexpected UTF-8 BOM (decode using
  utf-8-sig)`; with `utf-8-sig` it parses.
- **The only sanctioned BOM is on a Windows PowerShell 5.1 script that contains non-ASCII.** It is a
  parse signal, not text. Data, documents, config, source, JSON and YAML get no BOM, ever.
- **Never verify an encoding claim through a console.** Phase 2.

## Phase 2 — detect by bytes; the console is not evidence

Same file, same bytes, three readers — the em dash in a **correct** file:

| reader | codepoints |
|---|---|
| `[IO.File]::ReadAllText($p, UTF8Encoding($false,$true))` | `… 0020 2014 0020 …` |
| `Get-Content -Raw` (5.1 default) | `… 0020 00e2 20ac 201d 0020 …` |
| `Get-Content -Raw -Encoding UTF8` | `… 0020 2014 0020 …` |

That is why the check is `scan.mjs` and not an eyeball. What it decides, and what each finding means:

| finding | meaning |
|---|---|
| `utf8-bom` / `utf8-bom-repeated` | `ef bb bf` at byte 0, or twice |
| `utf16-bom` | `ff fe` / `fe ff`: not UTF-8 at all. **No exemption can apply** — in UTF-16 an ASCII marker is never contiguous, so fix the container |
| `nul-bytes` | a `00` in the first kilobyte: UTF-16 without a BOM, or a binary with a text extension |
| `invalid-utf8` | the first byte that proves the file is not UTF-8, with its offset, line and column |
| `replacement-char` | literal `ef bf bd` (U+FFFD) in the file: a character was already lost |
| `mojibake` | a cp1252 render of a UTF-8 lead byte followed by the render of a continuation byte |

**The mojibake signature is a pair, not a single character.** A lone `â` is not evidence: legitimate
French `l'âme` is `6c 27 c3 a2 6d 65` and contains `c3a2`. What distinguishes corruption is the
**two-character** pattern — the render of a lead byte (`U+00C2–U+00FF`) immediately followed by the
render of a continuation byte (`U+0080–U+00BF`, whose cp1252 values are `U+00A0–U+00BF` plus the
Windows-1252 block `€ ‚ ƒ „ … † ‡ ˆ ‰ Š ‹ Œ Ž ‘ ’ “ ” • – — ˜ ™ š › œ ž Ÿ`):

| text | codepoints | verdict |
|---|---|---|
| `l'âme`, `Über`, `¡Hola!`, `« texte »` | `00e2 006d`, `00dc 0062`, `00a1 0048`, … | clean — no continuation render follows |
| `â€”` | `00e2 20ac` | mojibake |
| `Ã©` | `00c3 00a9` | mojibake |
| `ï»¿` | `00ef 00bb` | a BOM that was decoded as text and re-encoded |
| `ðŸ˜€` | `00f0 0178` | a 4-byte emoji taken apart the same way |

Two implementation rules that a hand-written scan gets wrong:

- **Byte alignment, not substring luck.** A hit at an odd index of a hex string is nibble-shifted
  across a byte boundary. A hit at an odd *byte* offset is completely normal — `31 c3 a2 …` puts a
  real `â` at offset 1. The unit is the byte, and `scan.mjs` searches bytes and decoded text, never a
  hex string with a step.
- **Check the whole tree.** Corruption arrives in bulk; the file you opened is rarely the only one.

## Phase 3 — repair surgically; the whole-file round trip destroys good text

| Method | When | What it does |
|---|---|---|
| **Targeted replacement** of the exact sequence | always, when the intended character is known | `â€”` → `—`; touches only what you named |
| **Whole-file cp1252 round trip** (encode as cp1252, decode as UTF-8) | **never** on a file that may mix correct and corrupted characters | repairs the mojibake **and** destroys what was already correct |

Measured, on a file holding one correct em dash and one corrupted one:

```
before          0061 0020 2014 0020 0062 0020 00e2 20ac 201d 0020 0063
after round trip 0061 0020 fffd 0020 0062 0020 2014 0020 0063
em dashes        1 before / 1 after        U+FFFD  0 before / 1 after
```

**The em-dash count is unchanged and the file is destroyed.** The original one became U+FFFD and the
corrupted one became correct. This is why a single-character count is not the check:

1. **Snapshot before touching anything.** The bytes are the only record of what was there.
2. **Replace one known sequence at a time**, then re-scan. Ten small replacements beat one clever one.
3. **Count the character *and* U+FFFD, before and after.** Equal character counts with a new U+FFFD is
   a destroyed file. Equal counts and zero U+FFFD is a clean repair; a lower count means the repair
   ate something — stop and restore the snapshot.
4. **Re-run the gate** (`scan.mjs`, exit `0`) and any test that asserts a literal string.
5. **Record the before/after pairs** in `templates/encoding-audit.md`. Not "fixed".

Under `errors='strict'` the same round trip raises `UnicodeDecodeError: 'utf-8' codec can't decode
byte 0x97` instead — the lenient variant is the more dangerous one, because it also repairs the
symptom and leaves the evidence as a single U+FFFD.

## Phase 4 — make it a gate, or it comes back

1. **Put the scanner in the repository.** `tools/encoding/scan.mjs` — a CI job cannot read a file that
   exists only in one machine's plugin directory, and a gate that cannot run on a clean clone is a
   local preference. `templates/gate-step.yml` is the step, with no `continue-on-error`.
2. **Fail, do not warn.** The exit code is the decision. A check that prints a warning is a check
   someone scrolls past.
3. **Cover the files nobody reads**: prompt files, adapter output, manifests and workflow YAML. They
   are the ones that ship outside the tree you think of as source.
4. **Keep the report.** `--out` (or `--json`) gives per-file `sha256`, the finding kinds, counts and
   first hit. `templates/encoding-audit.md` is the record built from it, and section 6 of that record
   re-checks it with `--verify-report`. A report an agent typed cannot survive that check.

### The exemption, and why it is a marker rather than a path

A file that documents corruption has to contain it — this one does. The exemption is a line **inside**
the file:

```html
<!-- deliberate-mojibake-examples -->
```

- The marker is visible in the file, in a diff and in review. A path exclusion (`!docs/**`) is
  invisible and silently covers every future corruption under that path.
- It exempts one file, never a directory, and it is listed by name in every scan report, with counts.
- **`--include-exempt` is the audit of that list.** The marker hides a file from the exit code, never
  from the operator: every audit record carries the inclusive run, and a hit on a paragraph that is
  not a deliberate example is real corruption hiding behind the marker.
- A marker on a file that is not documentation is a **stop condition**, not a fix.

## Stop conditions

Stop and report, do not guess, when any of these is true. Guessing here produces a file that is
wrong in a way no scan can detect, because the scan only knows the bytes it was given.

1. **The original bytes are gone** and the intended character is not recoverable from git or the
   source. Report the offset, the line and the two likely characters; ask.
2. **Two repairs are plausible** for the same sequence (a mangled byte could have been `'`, `"`, `—`
   or a space) — the sequence does not decide which.
3. **A `CLP900` file cannot be made valid without knowing its content** — fix the container, never
   invent the text.
4. **A signature hit is legitimate text.** Some languages use `â`, `Ã`, `Â`. Read the line; if the
   text is correct, record it in the audit's "not verified here" section and do not "fix" it. Adding
   an exception list is not the answer — the pair rule exists to make this rare.
5. **The corruption is already in git history.** Repairing the working copy does not repair the
   commits. Name the commits; do not rewrite history without the owner's decision.
6. **A finding is on a file you cannot classify** (a binary with a text extension). Use `--skip-ext`
   deliberately, and record it in the report's skip list — never delete the finding.
7. **Someone wants the marker on a production file.** That removes the only check that would catch the
   next corruption.

## Definition of done

Every line is a command with an exit code. `0` unless the line says otherwise.

```powershell
node tools/encoding/scan.mjs --out out/encoding-scan.json <tree>       # exit 0
node tools/encoding/scan.mjs --include-exempt <tree>                   # exit 1 is expected here
node tools/encoding/scan.mjs --verify-report out/encoding-scan.json    # exit 0
```

- Clean scan: exit `0`, `totals.findings` `0`.
- Inclusive scan: every failing file appears in the audit's exemption table with a reason, and no
  finding on a file that is not documentation. **An exemption nobody explained fails the audit.**
- `--verify-report` exit `0`: the record and the tree agree.
- Every repair has a before/after pair for the character **and** for U+FFFD, and the rescan is clean.
- The gate runs in the repository's build with no `continue-on-error`, on the committed copy.
- `templates/encoding-audit.md` is filled with pasted output; no line says `TODO` or `unknown`.
- The report says what was corrupted and which commits it reached — not just that it is fixed now.

## What this gate does not check

Stated so nobody assumes coverage that does not exist:

- **Line endings.** CRLF vs LF is not corruption; `git` and `.gitattributes` own it. A file that is
  correct UTF-8 with CRLF passes, and that is deliberate.
- **Language, spelling, or i18n.** `code-language-policy` and `senior-frontend-engineering` own those.
- **Binary formats** (list in `--help`), files over `--max-bytes` (default 8 MiB), and symlinks — all
  appear in the report's `skippedFiles` with a reason. A silent skip would be the defect, so the
  reason is printed.

## Anti-default table

| Default | The gate |
|---|---|
| Reading the file in a console to judge its encoding | `scan.mjs`, which reads bytes; the console cannot see the difference |
| `Out-File` / `>` / `Set-Content -Encoding UTF8` from PowerShell 5.1 | `[IO.File]::WriteAllText` with `UTF8Encoding($false)` — the others write a BOM or UTF-16 |
| `open(p, "w")` in Python | `encoding="utf-8"` explicitly: this host's default wrote a lone `0x97` |
| Reading with the default encoding | name it: `-Encoding UTF8`, `utf-8-sig`, `TextDecoder` |
| "It looks fine on screen" | a correct em dash and a corrupted one are identical in an ANSI console |
| Whole-file cp1252 round trip to fix mojibake | targeted replacement, then count the character **and** U+FFFD |
| Fixing the file you opened | scan the tree; corruption arrives in bulk |
| Fixing the mojibake and stopping there | wire the exit code into the build, on a committed copy |
| Comparing bodies with `git diff --stat` | normalise or compare bytes; corruption is invisible to a stat |
| Treating a BOM as harmless | `JSON.parse` throws on it, `json.load` throws on it, `ConvertFrom-Json` does not — the build that breaks is the other one |
| A paragraph saying the tree is clean | exit code + JSON + `--verify-report` exit `0` |

## Overlap, and the CLP900 handoff

`code-language-policy` owns **which language** the text is in. It hands invalid bytes here by name:
its gate reports `CLP900` ("file is not valid UTF-8"), and its instructions are to stop, run this
skill, and re-run. That is a handoff, not a duplicate, and it works in both directions:

1. **Intake.** `node scripts/scan.mjs --json <file> --include-exempt` → exit `1`, with the finding
   (`invalid-utf8` with a byte offset, or a BOM, or mojibake).
2. **Repair.** Container first (BOM, UTF-16, encoding of the write), then targeted replacement from
   Phase 3. Never the language — not one word of it.
3. **Return.** Re-run this scan (exit `0`), then re-run the code-language gate; `CLP900` must be gone.
   That exit code is the receipt, and it is recorded in section 7 of the audit record.

Do not evaluate `CLP001`–`CLP003` here: whether a non-ASCII letter is a foreign word or a missing
locale string is not a decision about bytes.

Also not this skill's: `senior-frontend-engineering` owns browser i18n behaviour, `organizer` owns
where a file lives (a BOM is not a placement problem), and the repository's own validator owns its
checks — this adds a step to it rather than a second validator.

## Unverified in this body

Marked rather than asserted. Each is checkable on the host that uses it; none is a measurement from
this machine.

- **PowerShell 7** `-Encoding utf8` / `utf8NoBOM` behaviour: no PowerShell 7 is installed here
  (`$PSVersionTable.PSVersion` = 5.1.26100.9818). Verify before relying on it.
- **MySQL `utf8mb4`** column/table/connection charset, **HTTP `charset=utf-8`**, and **PHP**
  `file_put_contents` / `utf8_encode`: no MySQL, web server or PHP on this host. Any of them is a
  five-minute scan away: write one file with the surface under test, then `scan.mjs` it.
- The incident figures (**36 days**, 11 bodies, 2026-11-25) are the owner's record, not a
  measurement this audit can reproduce.

## Sink retention

The scan report, the repair snapshot and the audit record are written under `.work/<YYYY-MM-DD>-<slug>/`; `out\encoding-scan.json` is relative to that run, never to the shell's current directory. The successor sweep purges that run 24 hours after its newest file.

## Sources

- [WHATWG Encoding Standard](https://encoding.spec.whatwg.org/) — the windows-1252 byte-to-codepoint
  table this gate's signature detection is built on; it is also why `"latin1"` and `"ascii"` are
  labels for windows-1252 in software that follows it. **Fetched 2026-12-10, HTTP 200.**
- [RFC 3629 — UTF-8, a transformation format of ISO 10646](https://www.rfc-editor.org/rfc/rfc3629) —
  the 2-, 3- and 4-byte lead/continuation structure that decides which bytes are a character and
  which are an error. Carried from the 1.0.0 body; not re-fetched in this run.
- [Microsoft — about_Character_Encoding](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_character_encoding)
  — the documented 5.1-vs-7 `-Encoding utf8` difference. Carried; the 5.1 half was measured here.
- [Python — `open()` and the `encoding` argument](https://docs.python.org/3/library/functions.html#open)
  — the locale default that produced `0x97` on this host. Carried; measured here.
- [Python — codecs, `utf-8-sig`](https://docs.python.org/3/library/codecs.html#text-encodings) — the
  defensive read that survives a BOM. Carried; measured here.
