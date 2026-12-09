# Web and API Attacks — the test-class playbook

The online test classes, in the order they pay: identity first, then the boundary, then the parser,
then the logic. Each class states how to probe, what to record, and when to stop.

**The law of this file:** a finding is a *repeatable request* with a recorded response. "The endpoint
looks injectable" is not a finding. One request, one line in `attempts[]`, one claim.

---

## 1. Recon before any attack

| What | How | Record |
|---|---|---|
| Live hosts | `curl -sI https://TARGET`, subdomain wordlist against DNS | status per host |
| Tech + versions | response headers, `Server`, `X-Powered-By`, error pages, `favicon` hash | the header lines verbatim |
| Surface | HAR export from driving the app, plus `OPTIONS` on each path | method+path table |
| Docs | `/openapi.json`, `/swagger`, `/graphql` introspection, `/api-docs` | status + doc byte count |
| CORS posture | `curl -sH 'Origin: https://evil.example' -D- https://TARGET/api/` | whether `*` or the origin is echoed |

## 2. Identity and session — the highest-yield class

**JWT.** Decode without verifying (`base64url` the first two segments). Check, in this order:

1. `alg: none` accepted? Send the token with `alg` set to `none` and the signature stripped.
2. `alg` confusion? If the server accepts RS256, try HS256 signed with the public key bytes.
3. Signature actually verified? Flip one character of the payload and see whether the request still
   answers 200. **That single probe finds the most common auth bug.**
4. Claims trusted? Change `sub`, `role`, `tenant` — does authorization follow the claim?

**Object-level authorization (BOLA/IDOR).** Take a valid session for object A, request object B's id
with A's token. Try the id as integer, as UUID, as a neighbour, as an array (`?id=1&id=2`), and in a
nested route. The test is not "403 or not" — it is **"does the answer contain B's data"**.

**Forced browsing.** With the lowest-privilege session, walk the admin routes from the bundle/HAR.
Record the route, the status, and whether the body differs from the 403 page.

**Session mechanics.** Token in URL? Cookie without `HttpOnly`/`Secure`/`SameSite`? Session id
unchanged after login (fixation)? Logout that does not invalidate server-side?

| Record | Example |
|---|---|
| request | `GET /api/orders/1042` + `Authorization: Bearer <A>` |
| response | `200`, body first 120 bytes, `sha256` of full body |
| the other user's object | `1042` belongs to B, A is user `17` |

## 3. Injection — the parser class

Probe with a **boolean pair and a timing pair**, then confirm with a third method. One anomalous
response is not proof; a difference you can turn on and off is.

- **SQL** — `' AND 1=1` vs `' AND 1=2` in each parameter; then a time-based pair (`SLEEP(5)` vs
  `SLEEP(0)`), then UNION column counting. Record the parameter, the two responses and their
  difference in status/length/time.
- **NoSQL** — a JSON body where `{"user":{"$ne":null}}` changes the response, or `?user[$ne]=1`.
- **Command** — `; sleep 5` vs `; true` where a shell may be involved; confirm with DNS or a timing
  delta, not with an echoed shell.
- **Template (SSTI)** — `${7*7}` → `49` in the response; then `{{7*7}}`, `<%= 7*7 %>`. Arithmetic in
  the output is the proof, not an error page.
- **Header and log injection** — CRLF in a header value; a newline that appears in a returned log.

**Stop at proof.** A timing delta that repeats three times is a finding; dumping the database is not
required and is out of scope unless the owner asked for impact.

## 4. Client-side execution

- **XSS** — reflected: send a marker that is only dangerous if it survives unencoded, then grep the
  response for the *exact* bytes. Stored: write it once, read it back from another session. DOM: the
  sink is in the bundle; find `innerHTML`, `dangerouslySetInnerHTML`, `document.write`, `eval`.
  Record the sink, the source (parameter), and the response bytes that carried it.
- **CSRF** — a state-changing request that succeeds with only the session cookie and no token, from
  a cross-origin form. Record the request without the token and its 200.
- **Open redirect / SSRF pivot** — a redirect parameter that answers `Location:` to your host.

## 5. SSRF — the boundary class

The target fetches a URL you control.

1. Point the parameter at a listener you own and confirm a hit (that is the proof).
2. Then map the boundary: `127.0.0.1`, `[::1]`, `169.254.169.254` (cloud metadata), decimal and octal
   encodings of loopback, DNS rebinding, and a redirect from your host to the internal address.
3. Record: the parameter, the payload shape, whether your listener was hit, and the response time.

**Stop at reachability.** Reading metadata credentials is a different authorisation than proving the
server can be pointed inward; ask before step 2.5.

## 6. File handling

- **Upload** — extension vs content-type vs magic bytes; a double extension; a polyglot that is both
  image and script; where the file lands (path traversal in the filename); whether it is served back
  with the type you chose.
- **Path traversal** — `../../` and its encoded forms in a download parameter; the proof is reading a
  file you did not create.
- **Deserialization** — a cookie or body that looks like a serialized object; the proof is a class
  error naming your own type, or a controlled side effect. Do not chase RCE.

## 7. Logic, race and abuse

| Class | Probe | Proof |
|---|---|---|
| Race / double spend | fire N identical requests in one `Promise.all` / `xargs -P20` | more successes than the invariant allows |
| Negative quantity / price | a negative or zero field the server accepts | the total changes sign or drops |
| Coupon reuse | apply the same code twice in parallel | both accepted |
| State machine skip | call step 3 before step 1 | step 3 answers |
| Enumeration | sweep ids/emails, compare 404 vs 403 vs 200 and timing | a difference you can repeat |
| Rate-limit absence | 100 requests, count 429s | zero 429 with 100 answered |

A race needs a **repeat** (5 runs) before it is a claim; one lucky double is noise.

## 8. GraphQL

- Introspection on? `{"query":"{__schema{types{name}}}"}` → the whole surface.
- Field-level authz: query a field of another user's object with your token.
- Batching / alias abuse: many aliases in one request to bypass a per-request limit.
- Depth / cost: a nested query that returns 200 with a deep `...on` chain and no depth limit.
- Record the query, the response, and the depth that answered.

## 9. What to record, per finding

```json
{ "cmd": "curl -s -H 'Authorization: Bearer A' https://TARGET/api/orders/1042",
  "exit": 0,
  "observed": "200 {\"order\":{\"user_id\":18,...}} - A is user 17",
  "at": "2026-12-10T02:40:00Z" }
```

Then one `claims[]` row: what, state, command, exit, observed. **A finding without that row is a
story.**

## 10. Stop conditions

1. **The response contains another person's data** — stop, record the evidence, do not read further
   than the first line that proves ownership.
2. **The probe would modify state you cannot restore** — ask first; a destructive test is a different
   authorisation.
3. **The target is not the fixture you were pointed at** — stop and say so. `synthetic: false` in the
   record, never a relabel.
4. **A crash or 500 wall appears.** Record it, stop the class, do not push for availability impact.
5. **The finding needs a payload you have not read a source for** — go to `references/sources.md`,
   read it, then run it. Never ship a payload you cannot explain.
