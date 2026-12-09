# SOW clause - client-supplied materials

Paste this into the statement of work **before it is signed**, in the language of the contract.
Save the signed document, and save a plain-text extract of the clause at the path recorded in
`sow_ref` - the gate reads that extract and hashes it.

## The clause

> **Client-supplied materials.** The Client warrants that it owns, or holds sufficient rights to,
> all code, assets and documentation it supplies, and that the Work may be performed and delivered
> without infringing any third party's rights. The Contractor relies on that warranty and performs
> no independent title search. The Client shall indemnify the Contractor against any claim arising
> from the Client-supplied materials. The Contractor's liability for the Client-supplied materials
> is limited to the fees paid for the Work.

## The three parts, and the three markers the gate looks for

Each part exists because a different thing goes wrong. Redlining usually removes one of them, and
the removal is silent - which is why the gate greps the extract.

| Part | What it does | Text marker the gate requires |
|---|---|---|
| Warranty | the client states the rights are theirs, on the record | `warrant` |
| Indemnity | if a rights holder sues, the client covers the contractor | `indemnif` |
| Limitation | the contractor's exposure is capped at the fee, not the damages | `limitation of liability` or `liability ... limited` or `limited to the fees` |

A SOW that says only "IP in the deliverables vests in the Client" contains none of the three and
fails `sow.warranty`, `sow.indemnity` and `sow.limitation`.

## Contractor rights (only when you retain your own code)

If your tooling, framework or boilerplate stays yours, say so in the SOW, on **one line**, and
quote that line verbatim in `contractor_rights_basis`. The gate looks the quote up in the hashed
extract, so a basis you did not actually put in the contract fails:

> The Contractor retains ownership of its own tooling and framework code identified in Schedule B.

If the contract transfers everything, set `contractor_retains_rights: no` and
`contractor_rights_basis: NONE`.

## When the client refuses the clause

That is a stop condition, not a negotiation to route around. The refusal means the title risk is
yours personally, and the fee does not cover it. Record the refusal and the re-scope
(`re_scope: decline-specific-work` plus a dated basis) or do not take the job.

## Cost and limits

- A lawyer reads this once for your jurisdiction and reusable wording is kept on file. The gate
  checks that the text is present in the hashed extract; it does not check that the wording is
  enforceable where you work, and it is not legal advice.
- The gate cannot see a signature. Keep the signed original with the contract, and name its path
  in the prose above the record so the link from record to signature is explicit even though it is
  not machine-checked.
