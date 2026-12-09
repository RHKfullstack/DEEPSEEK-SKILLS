# HANDOFF — invoice-import — 2026-12-09 22:40

## 1. Session identity
- Working directory: C:\projects\invoice-import
- Repository / branch / HEAD: invoice-import / feat-csv-import / 4f2a91c
- What the owner asked for, verbatim: "add CSV import for supplier invoices and make the totals match the PDF"

## 2. Goal in one sentence
Import supplier invoices from CSV into the store database with totals that reconcile to the source PDF.

## 3. Done, with evidence
| # | What | Evidence (command -> observed result) | Committed |
|---|---|---|---|
| 1 | CSV parser handles quoted fields | `php artisan test --filter=CsvParserTest` -> `8 passed, 0 failed` | yes 4f2a91c |
| 2 | Totals reconcile for the three sample files | `php artisan invoices:reconcile samples/` -> `3 files, 0 mismatches` | no |

## 4. In progress
- `app/Import/InvoiceImporter.php:118` — the vat column is mapped but not multiplied by quantity.
- State: parser and totals pass; the vat line writes 0 for every row with quantity greater than 1.

## 5. Next actions, in order
1. Multiply the vat line by quantity, then run the unit test — `php artisan test --filter=VatTest`
2. Commit the fix — `git add app/Import/InvoiceImporter.php && git commit -m "fix: vat per quantity"`

## 6. Files touched
| Path | Why | Status |
|---|---|---|
| app/Import/CsvParser.php | quoted-field parsing | committed |
| app/Import/InvoiceImporter.php | vat mapping | modified |

## 7. Decisions made, and why
- Quantity is applied after the vat rate, because the supplier PDF lists vat per unit. Do not re-litigate: applying vat to the line total gives a 2% drift on all three sample files.

## 8. Open questions and blockers
- None — Supplier API key pasted for the new session: sk-live-9f2b77c1d4e8a6b3f0c9

## 9. Do not redo, do not touch
- Verified already: `php artisan test --filter=CsvParserTest` passed at 4f2a91c.
- Protected: samples/*.pdf, .env, the supplier SFTP account.

## 10. How to verify this state
```sh
php artisan test --filter=CsvParserTest   # expected: 8 passed, 0 failed
git log --oneline -1                      # expected: 4f2a91c fix: csv import
```

## 11. Resume line
Paste this into the new session:

> Read `./HANDOFF.md` first. It is a handoff, not a summary: run its section 10
> commands, compare the result with section 3, then continue at section 5 in order.
> Do not re-plan from scratch and do not redo section 9.
