# Source table - the readable half of the citation record

The JSON record (`templates/citation-record.json`) is what the gate checks. This table is what a
human reads in the answer. Both carry the same facts; the row order is the same, and `C1` in the
table is `C1` in the record.

## The table

| ID | Claim | Rung | Source (exact page) | Fetched | Command / probe | Observed | Proves | Does not prove | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| C1 | | | | | | | | | |

Rules that the gate enforces on the JSON side and a reviewer should check here:

- **Rung** is a number 1-6. Rung 1 without a command and real output is a fabrication.
- **Source** is the exact page, not a domain. `https://npmjs.com` is not a source; the version page
  is.
- **Fetched** is `YYYY-MM-DD`, the day you fetched it. Default freshness window: 30 days, override
  with `-MaxAgeDays` only when you say why.
- **Observed** is pasted output, not a summary. If the interesting part is a warning, the warning
  goes in.
- **Does not prove** is never blank and never "nothing". That column is why the table is worth
  keeping.
- **Verdict** is one of `confirmed`, `partial`, `unverified`, `dead`, `inconclusive`,
  `unavailable`. `dead` needs an HTTP 404 or 410 - see the fetch legend below.

## Fetch legend - what a probe result actually proves

| Probe result | Proves | Record it as |
|---|---|---|
| `curl` exit 0, HTTP 200-299 | this server served this URL at this time | `verdict: confirmed` |
| `curl` exit 0, HTTP 404 or 410 | the resource is gone from this server | `verdict: dead`; the claim it supported becomes `unverified` |
| `curl` exit 60, `SEC_E_UNTRUSTED_ROOT`, or PowerShell "Could not establish trust relationship" | this host does not trust the chain; the server did answer the TCP/TLS hello | `fetch.tls: "untrusted-root"` + the `-k` follow-up; verdict `confirmed` if the follow-up is 2xx/3xx, else `inconclusive`. **Not dead** |
| `curl` exit 6 "Could not resolve host" | name resolution failed here | `verdict: inconclusive` + `nextCommand` |
| `curl` exit 28 | no answer inside the timeout | `verdict: inconclusive` + `nextCommand` |
| `curl` exit 7 | nothing listened on that port | `verdict: inconclusive` + `nextCommand` |
| HTTP 401 / 403 / 429 | a live server refused this client | `verdict: blocked` + `nextCommand`, not dead |
| no outbound network at all | nothing about the URL | `verdict: inconclusive` + `nextCommand` |

The distinction is not pedantry. On a host with an incomplete trust store the strict probe fails on
sites that are perfectly alive: on 2026-12-10 `curl.exe` to `https://wizardofodds.com/` exited 60
with `SEC_E_UNTRUSTED_ROOT`, and the same URL with `-k` answered **HTTP 302**. "Dead" would have
recorded a live source as gone, and "unverified" would have thrown away the only evidence.

## Secret rule

Never paste a token, cookie, key or credential into this table or the record. Record the masked
identifier instead: the variable name, the file path, and the first four characters of the value.
The gate fails a record whose free-text fields look like they contain a live credential.
