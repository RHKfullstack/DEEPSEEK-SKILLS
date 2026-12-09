---
name: source-verification
description: Use when choosing a library or tool, when citing a version, flag or API, when a package arrives outside a registry, when comparing two tools, or whenever a claim is about to be repeated without observation - run the command, record the exit code, output and fetch status in a citation record, and let the gate check it.
---

# Source Verification

**A README is a claim. A blog post is a claim. A model's memory is a claim with better manners.**
None of them are a tool that works on this machine, and the expensive failures in agent work come
from a confident sentence built on a page nobody fetched.

The rule: **nothing goes in a report as "it does X" unless a command in this session showed it
doing X, and that command, its exit code and its output are in the citation record.** Anything you
could not observe is labelled, never asserted.

This skill answers one question: **is this claim true, here, today?** It does not ask whether a
dependency is safe to trust - `senior-supply-chain-audit` owns that, and this hands over at the
boundary stated under "Overlap".

---

## The deliverable - one record, one gate

| Artifact | Path | What it is |
|---|---|---|
| Citation record | `.work/<run>/out/citation-record.json` (or `docs/verification/<slug>.json` when the owner asked for it in the repo) | the machine-checked evidence: rung, command, exit code, output, fetch status, verdict |
| Source table | the answer itself, columns from `templates/source-table.md` | the readable half; `C1` in the table is `C1` in the record |
| Gate | `scripts/verify-citations.ps1` | exits 0 only when the record's claims match their evidence |

```
powershell -NoProfile -File scripts\verify-citations.ps1 -Path .work\<run>\out\citation-record.json
```

- **exit 0** - the record passes; the answer may ship.
- **exit 1** - the violations are printed with a check id (`S06`, `S12`, `S14`); fix or downgrade
  the claim.
- **exit 2** - the file is missing or does not parse.

The gate probes the host as well: a record that claims `pwsh` on a machine without it fails `S02`
and `S16`, because a citation that names a shell the machine does not have is a false statement
about the run.

`templates/citation-record.json` **fails the gate as shipped** - its TODOs are the point. Copy it,
fill it, and the same command turns green.

---

## Rule V1 - The source ladder

Rank every fact by what it can prove, and record which rung you used. The gate reads the rung and
enforces what that rung requires.

| Rung | Source | Proves | Does not prove | Required by the gate |
|---|---|---|---|---|
| 1 | a command you ran here | this binary, at this version, did this | that it works on your data, well | `cmd`, `exit`, `observed` |
| 2 | the registry, fetched now | this version exists, its publish time, its hash | that it installs or runs | `source` (exact URL), `fetched`, `fetch` |
| 3 | the project's repository at a commit | what the code is meant to do | that the release matches it | `source` as `owner/repo@commit` |
| 4 | fetched official docs | what the maintainer promises | anything about this machine | `source` (exact page), `fetched`, `fetch` |
| 5 | a blog, a tutorial, an answer | one person's past experience | version, flags, existence | `source`, `fetched` |
| 6 | memory, yours or another model's | nothing | everything | nothing may be `confirmed` |

The failure pattern is a rung-6 sentence wearing rung-1 clothing: "ImageMagick's `convert` will
resize it" - on a machine where `convert` is the Windows disk tool (verified true on this host
2026-12-10, `%WINDIR%\system32\convert.exe`). The gate cannot detect a confident tone. It does
detect the missing `cmd` and the missing `observed`, which is the shape of that failure.

---

## Rule V2 - What the record must contain

Top level: `schema` = `dsh-source-verification/citation-record@1`, and `record` with `id`, `title`,
`generatedAt` (ISO-8601 with offset), and `environment`:

```json
{ "os": "...", "shell": "powershell.exe", "shellVersion": "5.1.26100.9818",
  "pwsh": false, "probedAt": "2026-12-10" }
```

`environment.pwsh` is a claim like any other: the gate compares it with `Get-Command pwsh` on the
machine it runs on.

Each entry in `claims`:

| Field | Required when | Rule |
|---|---|---|
| `id` | always | `C1`, `C2`, ... unique |
| `claim` | always | one sentence, stated so it could be wrong; no `TODO`, no hedge |
| `kind` | always | `fact`, `comparison` or `unavailable` |
| `rung` | always | 1-6 |
| `source` | always | rung 2-5: the exact page (scheme + host + path), or `owner/repo@commit` |
| `fetched` | rung 2-5 | `YYYY-MM-DD`, not in the future, within the freshness window (default 30 days) |
| `cmd`, `exit`, `observed` | rung 1 | the exact command, the integer exit code, and the real output pasted in |
| `expectedExit` | optional | set it only when you predicted the failure; without it a non-zero exit cannot be `confirmed` |
| `proves` | always | what this observation establishes |
| `doesNotProve` | always | non-empty, never "nothing": the limit of the evidence |
| `verdict` | always | `confirmed`, `partial`, `unverified`, `dead`, `inconclusive`, `unavailable`, `blocked` |
| `fetch` | any URL source | `{httpStatus, curlExit, tls}`, see Rule V6 |
| `followUp` | a TLS-chain failure | the insecure re-probe, see Rule V6 |
| `nextCommand` | `unavailable`, or a transport failure | the exact command that would settle it |
| `measure`, `valueA`, `valueB` | `kind: comparison` | the measure, and two values each containing a number or a hash |

A blank `observed`, a `cmd` that was not run, or a `verdict: confirmed` with no rung-1 row behind
it is a failed record, not a wording problem.

---

## Rule V3 - Registry truth before the first install

A downloaded archive is not a package. Before a dependency enters a project, confirm from the
registry, and write the result into `installs`.

```powershell
# version, publish time, maintainer identity, hashes
npm view <pkg> version dist-tags.latest time.modified maintainers dist.shasum dist.integrity --json

# pub.dev
curl.exe -sS https://pub.dev/api/packages/<name>   # latest.version, latest.archive_sha256, latest.published
```

**The encoding is part of the fact.** `dist.shasum` is hex SHA1. `dist.integrity` is
`sha512-<base64>`. `Get-FileHash` returns **hex** for every algorithm, so it is directly comparable
only with the hex digest:

```powershell
(Get-FileHash .\pkg.tgz -Algorithm SHA1).Hash.ToLower()          # compare with dist.shasum

# compare with dist.integrity: produce base64, the same encoding the registry used
node -e "const c=require('crypto'),f=require('fs');console.log('sha512-'+c.createHash('sha512').update(f.readFileSync(process.argv[1])).digest('base64'))" .\pkg.tgz
```

Comparing a hex digest with a base64 digest "fails" a good package, and a normalisation that
strips punctuation to force a match accepts a wrong one. `installs[].algo` and
`installs[].encoding` make the pair explicit, and `S14` refuses a hex-vs-base64 pairing or a
digest whose length does not match its algorithm.

Verified on this host 2026-12-10 with `npm:http@0.0.1-security`: both digests matched, 409-byte
tarball, `3aac09129d12dc2747bbce4157afde20ad1f7995` (sha1 hex) and
`sha512-RnDvP10...` (sha512 base64). Real numbers, recorded - not an illustration.

If the hashes do not match, the file is not the artifact: stop (see Stop conditions) and hand the
provenance question to `senior-supply-chain-audit` / `client-code-intake`.

The honest limit of this gate: it validates an `installs` entry you write, and it cannot see a
dependency you never recorded. A missing block is not a check the script can fail - that one is on
the completeness of the record, which is why the owner reads the table beside it.

---

## Rule V4 - The smallest real run, and the boundary that matters

A tool that installs is not a tool that works. Run it on the smallest real input, capture the
invocation, the exit code and the output, then run **the boundary case that matters** - chosen by
input type, not by what is cheap:

| The input is | The boundary is |
|---|---|
| text, a title, a filename | empty, then maximum length, then a space and a non-ASCII character in the name |
| an image or video | 1x1, odd dimensions, an alpha channel, the container the docs do not mention |
| a collection | zero items, one item, duplicate keys |
| a number or a size | 0, negative, and the value just over the documented limit |
| a path | a path with a space, a path at the length limit, a path that does not exist |
| a network call | the failure: refused, timeout, and a 4xx body rather than only the happy 200 |

A tool that works on the happy path and silently mangles the boundary is a finding, not a pass.
Record the boundary run as its own claim, with `expectedExit` if the boundary is *supposed* to fail.

Host traps, each verified here on 2026-12-10:

| Trap | What happens | Use instead |
|---|---|---|
| `fc /b a b` in PowerShell | `fc` is an alias for `Format-Custom`: "A positional parameter cannot be found". It never compares bytes | `fc.exe /b a b` (verified: 0 identical, 1 differing), or `git diff --no-index --quiet a b` (verified: 0 identical, 1 differing) |
| piping a native command into `Select-Object -First N` | stops the command early and destroys the exit code: a real exit 1 was reported as `-1` when the output was trimmed this way | capture to a variable or a file, then trim: `$out = fc.exe /b a b 2>&1; $code = $LASTEXITCODE` |
| `cmp -l` "on a POSIX shell" | `cmp` is ABSENT here, and `bash` on `PATH` is the WSL stub with no distribution installed | `git diff --no-index`, or Git Bash at `%ProgramFiles%\Git\bin\bash.exe` |
| `& ffmpeg -version` | throws command-not-found before printing an exit code | `Get-Command ffmpeg` first; if absent the row is `unavailable` with `nextCommand` |
| `pwsh -File x.ps1` | `pwsh` is ABSENT; the installed shell is Windows PowerShell 5.1 | `powershell -NoProfile -File x.ps1` |
| `npx --yes <pkg>` | an install: it downloads and caches. If the package ships no `bin` it fails with "could not determine executable to run" | `npm exec --yes --package=<pkg> -- <bin>`, and record in the claim that the machine changed |
| `curl.exe -o out.bin` with no path | writes into the process directory | pass an explicit path under the run sink (`organizer` owns placement) |

---

## Rule V5 - Comparing two things needs a measure, not an adjective

"X is better than Y" is not a finding. Define the measure, produce two numbers, and put them in
`measure`, `valueA`, `valueB`.

| Question | The measure | The command's shape |
|---|---|---|
| are these two outputs identical? | bytes: a hash, or a diff exit code | `git diff --no-index --quiet a b` / `Get-FileHash` |
| which is smaller? | output bytes | `(Get-Item out).Length` on both |
| is this API current? | installed version against the registry version, today | `npm ls <pkg> --depth=0` and `npm view <pkg> version` |
| is this library maintained? | publish dates: `time.modified` / `pushed_at`, not an impression | the registry call in Rule V3 |
| is this result correct? | equality against a known-good artifact, by hash | `Get-FileHash` on both |

The command column is the shape, not a transcript: put the command you actually ran in `cmd`, and if
you did not run it, the row is `unavailable`.

The gate refuses a comparison with no `valueA`/`valueB`, a value with no number or hash in it, and
a `measure` that is one of `better`, `faster`, `cleaner`, `nicer`, `modern`, `simpler`, `similar`,
`good`.

Two measures are owned elsewhere and this skill only points at them: icon-set geometry and optical
size belong to `icon-design`; page speed (LCP/INP) and any performance number belong to
`senior-performance-audit`. Do not reimplement a sibling's measurement badly here.

When the answer is a preference, say "preference" - it is a legitimate verdict, and it is not
`confirmed`.

---

## Rule V6 - When the probe fails: a trust store is not a dead URL

This is the rule that decides whether a source you cannot reach was ever there. The probe:

```powershell
curl.exe -sS -o NUL -w "%{http_code}" --max-time 15 $url; "curl_exit=$LASTEXITCODE"
```

| Probe result | What it proves | Record as |
|---|---|---|
| exit 0, HTTP 200-299 | this server served this URL now | `verdict: confirmed` |
| exit 0, HTTP 404 or 410 | gone from this server | `verdict: dead`; the claim it supported becomes `unverified` |
| **exit 60, `SEC_E_UNTRUSTED_ROOT`, or PowerShell "Could not establish trust relationship"** | **this host does not accept the chain; the server answered** | `fetch.tls: "untrusted-root"` + the follow-up; verdict `confirmed` if the follow-up is 2xx/3xx, else `inconclusive`. **Never `dead`** |
| exit 6 "Could not resolve host" | resolution failed here | `verdict: inconclusive` + `nextCommand` |
| exit 28 | no answer inside the timeout | `verdict: inconclusive` + `nextCommand` |
| exit 7 | nothing listening on that port | `verdict: inconclusive` + `nextCommand` |
| HTTP 401 / 403 / 429 | a live server refused this client | `verdict: blocked` + `nextCommand`, never `dead` |
| no outbound network at all | nothing about the URL | `verdict: inconclusive` + `nextCommand` |

The decisive second probe for a chain failure - it separates "not trusted here" from "not there":

```powershell
curl.exe -k -sS -o NUL -w "%{http_code}" --max-time 15 $url; "insecure_exit=$LASTEXITCODE"
```

Live case, 2026-12-10, this host: the strict probe of `https://wizardofodds.com/` returned `000`
and exit 60 with `SEC_E_UNTRUSTED_ROOT (0x80090325)`; `Invoke-WebRequest` said "Could not establish
trust relationship for the SSL/TLS secure channel"; and the same URL with `-k` answered **HTTP
302, exit 0**. The site was alive the whole time. A record that wrote `dead` would have deleted a
live source; a record that wrote "unverified" would have thrown away the only evidence it had.

So: **a fetch that failed for a local reason is not a finding about the URL.** Write the reason
into `fetch.error`, the follow-up into `followUp` (`insecure: true`), and let `S12` hold the line -
it refuses `dead` from a TLS failure, refuses `confirmed` without a 2xx/3xx probe, and refuses any
transport failure that is not labelled `inconclusive`.

A source that is genuinely dead is recorded as `dead` and the claim it supported moves to
`unverified`. It is never quietly dropped.

---

## Rule V7 - The shell facts this skill was verified on

Every fact in this table was checked on this host on 2026-12-10. If you are on a different machine,
verify these first and record the result in `environment` - the numbers change, the method does not.
The commands in Rule V5 are shapes, and the ladder rows are rules; the probes in Rule V6 and the
traps in Rule V4 are the ones that were executed here.

| Fact | Value here | How it was checked |
|---|---|---|
| shell | Windows PowerShell 5.1.26100.9818 (Desktop) | `$PSVersionTable` |
| `pwsh` | ABSENT | `Get-Command pwsh` |
| HTTP client | `%WINDIR%\system32\curl.exe`, exit codes 0/6/7/28/60 | the probes in Rule V6 |
| `fc` | alias for `Format-Custom`; `fc.exe` exists separately | `Get-Alias fc`, `Get-Command fc.exe` |
| `cmp` | ABSENT | `Get-Command cmp` |
| `bash` on PATH | WSL stub, no distribution installed | `bash.exe -lc "echo hi"` returned nothing |
| git | 2.53.0.windows.3 | `git --version` |
| node / npm | v24.15.0 / 11.12.1 | `node --version`, `npm --version` |
| root CAs | 133 in `Cert:\LocalMachine\Root` | `Get-ChildItem Cert:\LocalMachine\Root` |

---

## Stop conditions

The work stops - report BLOCKED with the record and the exact command - when any of these is true.
Stopping is a result; guessing is not.

1. **No rung-1 claim and the question is about a tool, version or flag.** The record has nothing
   observed in it. `S15` fails it. Report what you tried and the command that would settle it;
   never answer from memory.
2. **A URL probe failed for a local reason and you cannot re-probe.** No outbound network, no `-k`
   allowed, no second route: the verdict is `inconclusive` and the claim is `unverified`. It is
   never `dead`, and it is never restated without the label.
3. **Two sources disagree about a flag, a version or a signature.** The contradiction is the
   finding. Do not pick the friendlier one and do not average them.
4. **The artifact hash does not match.** The file is not the package. Do not extract it, do not
   install it, do not "check it later".
5. **The gate exits non-zero.** Nothing ships until the record passes or the failing claim is
   downgraded to `unverified`/`unavailable` with its `nextCommand` written down.
6. **You are asked for a version, flag or API you cannot observe on this machine.** Say
   `unverified` and give the command. A remembered value is rung 6 and may never be `confirmed`.

---

## Anti-default table

| Default | The gate |
|---|---|
| quoting a flag, version or API from memory | rung 1 with `cmd` + `exit` + `observed`, or `unavailable` + `nextCommand` (`S06`, `S11`) |
| citing a URL never opened | `fetch` with a real status, `fetched` date, exact page (`S07`, `S12`) |
| "it is a popular library, it will work" | the smallest real run, exit code recorded (`S15`) |
| installing from a tarball or a chat link | `installs` with matching algorithm and encoding (`S14`) |
| believing a tutorial written for another OS | the host trap table; `Get-Command` the tool and confirm it is the one you think |
| "X is better than Y" | `measure` + two numeric values (`S10`) |
| reporting success without the output | `observed` pasted in; a hedge is rejected (`S06`) |
| a link that failed to load, quietly dropped | the Rule V6 table: label the failure, keep the claim labelled (`S12`) |
| calling a TLS error a dead site | `-k` follow-up required; `dead` only from 404/410 (`S12`) |
| pasting a token into the record | masked identifier; `S13` rejects credential-shaped strings |
| labelling everything `unavailable` and calling it done | `S15`: a record with no rung-1 row fails |

## Definition of done

Not a paragraph - these are fields, and the gate is the check:

- `scripts/verify-citations.ps1` exits **0** on the record, and the record path is in the answer.
- At least one rung-1 claim with its command, exit code and pasted output.
- Every URL claim has `fetch` with a real `httpStatus` and `curlExit`; every TLS failure has its
  `followUp`.
- Every dependency has an `installs` entry whose algorithm and encoding agree and whose `match` is
  consistent with the two digests.
- Every comparison has `measure`, `valueA`, `valueB`.
- Every claim has `doesNotProve` filled in.
- Anything unverified is labelled `unverified` or `unavailable` with `nextCommand`. `project-quality-chain`
  owns the project-level done block; this list is the evidence it consumes.

## Failure modes

1. **The remembered flag** - confident, wrong, and the command fails in the owner's terminal.
2. **The unopened citation** - a URL that 404s, or says the opposite.
3. **The OS mismatch** - a POSIX recipe on Windows, or `fc` where `Format-Custom` lives.
4. **The registry gap** - a hash compared across encodings, and a wrong artifact accepted.
5. **The happy-path pass** - works on the demo input, mangles the boundary.
6. **The adjective comparison** - "cleaner", "faster", "more modern", no number.
7. **The silent dead source** - the claim stays, the evidence went.
8. **The guessed success** - reported as done because the tool is popular.
9. **The false death** - a live URL marked dead because this host's trust store is incomplete.
10. **The labelled-nothing report** - every row `unavailable`, so nothing was ever run.

## Overlap - what this skill does not own

- `senior-supply-chain-audit` owns whether a dependency is safe: lockfiles, SBOM, CI trust,
  maintainer risk, signing. This skill owns the question before it - **is the artifact what it says
  it is, and does it run here** - and hands over the moment the answer is "yes, and now judge it".
- `client-code-intake` owns the provenance of a client-supplied repository.
- `encoding-hygiene` owns the bytes of what you downloaded; this owns whether it is the right
  artifact at all.
- `senior-quality-gate` owns turning a check into a build gate; this skill produces the check and
  the exit codes it should gate on.
- `icon-design` owns icon geometry and optical size; `senior-performance-audit` owns performance
  numbers. This skill only insists that a comparison has a measure.
- `organizer` owns where the record lives; `project-quality-chain` owns the project done block.

## Sources - status checked 2026-12-10

A redirect is not a 200, so each row gives the status that was actually returned, and the canonical
URL when the probe followed one.

- [npm registry API](https://github.com/npm/registry/blob/main/docs/REGISTRY-API.md) - `dist.shasum`,
  `dist.integrity`, `time`, `maintainers`; HTTP 200 at that URL.
- [pub.dev package API](https://pub.dev/api/packages/http) - `latest.version` 1.6.0,
  `latest.archive_sha256`, `latest.published` 2025-11-10T18:27:56Z; HTTP 200.
- [GitHub REST API - releases docs](https://docs.github.com/en/rest/releases/releases) - HTTP 200.
  The endpoint `https://api.github.com/repos/nodejs/node/releases/latest` also returned 200.
- [SLSA provenance](https://slsa.dev/spec/v1.2/provenance) - canonical after
  `https://slsa.dev/provenance` returned 302; HTTP 200. Why an artifact hash plus a build record is
  the claim worth trusting, and what a bare download proves.
- [MDN - HTTP caching](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Caching) - canonical
  after `.../Web/HTTP/Caching` returned 301; HTTP 200. Why a fetch carries the date it happened: the
  same URL reads differently later.
