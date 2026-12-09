# Defaults report - invoice list and create

<!-- defaults-report v1 -->

## Scope

- Target: `tests/fixtures/pass` (this is a fixture; a real report names the repository root)
- Layer: both
- Changed paths: 3 - `InvoiceController.php`, `InvoiceTotals.php`, `InvoiceList.tsx`

## Conventions

- Owner: `senior-code-craft` Phase 0 (`convention_source`). Not restated here.
- Source: the code-craft artifact for this branch.

## Manual rows

| Row | Answer |
|---|---|
| M01 | `Http::timeout(5)` with `->retry(2, 200)` on the tax call; it is the only outbound call in the change. |
| M02 | One `paginate(25)` call builds the list; no query inside a loop in either backend file. |
| M03 | Page size is 25, a literal passed to `paginate(perPage: 25)` in `InvoiceController::index`. |
| M04 | The write is one `DB::transaction` closure covering the insert and the totals update. |
| M05 | Totals live in `App\Services\InvoiceTotals`; the controller only orchestrates. |
| M06 | Loading, error and empty are separate returns in `InvoiceList`; unauthorised arrives as a failed response and renders the error state. |
| M07 | The client does not retry the write, and `invoices.number` carries a unique index. |
| M08 | `StoreInvoiceRequest` validates on the server; the form check is UX only. |

## Waivers

None. Every rule is clear.

## Empty-file test

| New file | What a reviewer could delete | Verdict |
|---|---|---|
| `InvoiceController.php` | nothing - four statements, each reachable | kept |
| `InvoiceTotals.php` | nothing - the log and the throw are the failure path | kept |
| `InvoiceList.tsx` | nothing - each branch renders a distinct state | kept |

## Stop conditions hit

- none
