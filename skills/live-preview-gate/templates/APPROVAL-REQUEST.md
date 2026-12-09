# Approval request — the one message that makes silence distinguishable from a missed question

Send this as the message, not as a summary buried in a status report. Every field below is filled
from a record that already passed:

```powershell
node <skill-base>\scripts\preview-gate.mjs preview\PREVIEW.json --stage preview
```

---

**Preview ready — `<change.summary>`**

- Open: <preview.url>
- What to click:
  1. <clickPath[0]>
  2. <clickPath[1]>
  3. ...
- What to look for:
  - <acceptanceCriteria[0].criterion> — <result>
  - ...
- Not done yet: <knownGaps, or "nothing known">
- Diff: <diffStat.files> file(s), +<insertions>/-<deletions>, sha256 `<artifact.sha256 first 12>…`
- Screenshot: attached, sha256 `<screenshot.sha256 first 12>…`

**Do you approve shipping this exact build to production — yes or no?**

No answer is not a yes. A rewording, a compliment, or a question is not a yes: this gate accepts
only a decision that names you and carries your words, so reply with the decision itself.

---

When the answer arrives, record it in `PREVIEW.json` → `approval` (status, approver.name,
decidedAt, quote verbatim, artifactHash, scope, notCovered) and run `--stage ship`. If the answer
is anything other than an unambiguous yes, the record stays `pending` or becomes `rejected`; it
never becomes `approved` by inference.
