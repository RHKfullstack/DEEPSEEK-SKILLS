# Credits and licence chain - <PROJECT>

Machine-readable record: `assets/asset-manifest.json` (validated by
`scripts/check-assets.ps1`). This file is the human record a store reviewer reads.
One row per shipped file. A folder row is not a record.

Columns are fixed. Do not add a "notes" column in place of a required one; a missing
source or author is the defect the record exists to prevent.

| File | Licence | Source | Author | Modified |
|---|---|---|---|---|
| assets/imported/sprites/<category>/<name>_<state>_<index>.png | CC0-1.0 | https://... | Kenney | no |
| assets/imported/audio/music/<name>.ogg | commissioned | https://... | <composer> | no |
| assets/imported/fonts/<name>.ttf | OFL-1.1 | https://... | <foundry> | no |

## Attribution - verbatim text, as rendered in the credits screen

The gate checks that each attribution string recorded in the manifest appears here
character for character (whitespace collapsed). A paraphrase fails: the licence asks for
the credit, not for a summary of it.

- <Asset title> by <author>, <licence name and version> (<link>)

## Licence documents kept in the repository

- assets/source/licenses/<licence-file>.txt
- assets/source/legal/<review>.md

## Notes

- CC0 assets are listed even though no credit is required. The row is the provenance
  that a store review asks for, and it is what the hash match is checked against.
- An asset whose licence cannot be confirmed does not get a row, it gets removed.
