# Encoding audit — <scope>

Every number in this record is pasted from a `scan.mjs` run. A number typed from memory, or a line
left as `TODO` or `unknown`, means the audit did not happen: fill it, or delete the row and say why it
cannot be measured.

The machine artifact for section 2 is the JSON this record was built from. Keep both; section 6
re-checks one against the other.

## 1. Scope and host

- Tree scanned: `<path>`
- Scan command: `node tools/encoding/scan.mjs --out out/encoding-scan.json <tree>`
- Scan exit code: `<0 or 1>`
- Writer used for the files this run produced: `<Windows PowerShell 5.1 | PowerShell 7 | node | python>`
- Encoder, exactly as written: `<the call, e.g. [IO.File]::WriteAllText($p,$t,[Text.UTF8Encoding]::new($false))>`
- First bytes of one file this run wrote: `<ef bb bf? 64 61 73 68?>`

The report is written with `--out` rather than a shell redirect on purpose: in Windows PowerShell 5.1
`--json . > out/encoding-scan.json` produces a UTF-16LE file that no parser will accept.

## 2. Scan totals — from `out/encoding-scan.json`

| field | value |
|---|---|
| `totals.scanned` | |
| `totals.skipped` | |
| `totals.exempt` | |
| `totals.findings` | |

## 3. Exemptions, by name

The gate lists these files and stops counting them. Each one is a decision, so each one is justified
here — an unjustified row is how the exemption stops meaning anything.

| file | finding kinds hidden | counts | why the marker is legitimate |
|---|---|---|---|
| | | | |

If this table is empty, write `none`.

## 4. The inclusive run — what the exemptions hide

`node tools/encoding/scan.mjs --include-exempt <tree>` → exit `<0 or 1>`

| file | kind | count | first hit (line:column) |
|---|---|---|---|
| | | | |

A finding in this table is expected on a documenting file and is still a fact about the bytes. A
finding in this table on a file that is **not** documentation is corruption the default run was
hiding.

## 5. Repairs

| file | sequence replaced (codepoints) | intended character | count before | count after | U+FFFD before | U+FFFD after | rescan exit |
|---|---|---|---|---|---|---|---|
| | | | | | | | |

Two columns are not optional. The character count alone cannot detect the destructive round trip: a
file with one correct and one corrupted em dash has **the same count** before and after a cp1252 round
trip that turned the correct one into U+FFFD. The U+FFFD pair is what catches it.

## 6. Report verification

`node tools/encoding/scan.mjs --verify-report out/encoding-scan.json` → exit `<0 or 3>`

Exit 3 means the record and the tree disagree — the tree changed, or the numbers were not taken from a
run. Either way the record is wrong until it is regenerated.

## 7. Handoff

- Files received from `code-language-policy` as `CLP900`: `<list, or none>`
- Repair performed on each: `<targeted replacement, or "container fixed", or "could not repair — stop condition 3">`
- Returned: re-ran the code-language gate on each file, exit `<n>`

A file handed over as `CLP900` is not closed until the code-language gate has been re-run on it.

## 8. Not verified here

Anything this run could not measure, with the reason and the check that would settle it. An empty
section is a claim that nothing was left out — make it true.
