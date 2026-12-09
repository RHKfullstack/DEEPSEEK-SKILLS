# Gate fixtures

Each directory is a small project the gate is run against by `../run-fixtures.ps1`. The bytes under
`assets/imported/` are synthetic on purpose: the gate verifies that a record matches the bytes on
disk, it does not decode media, so a 60-byte text file named `*.png` proves exactly as much as a
real sprite would and keeps the plugin package small.

| Fixture | Exit | What it proves |
|---|---|---|
| `pass` | 0 | seven assets recorded, hashes verified, buses and locales complete |
| `fail-missing-licence` | 1 | `CC-BY` shorthand refused (E04), missing author (E03), `TODO` source (E03) |
| `fail-unmanifested-file` | 1 | a file in the import tree with no record (E27) |
| `fail-attribution-and-hash` | 1 | attribution not verbatim in the credits record (E07), hash not matching the bytes (E14) |
| `fail-audio-and-fonts` | 1 | positive bus level, music not ducking under voice (E20), loudness off target and clipping (E21), missing voice limit (E22), missing string table and pseudo-localization (E28), a locale no font covers (E24) |
| `warn-build-committed` | 0 / 1 with `-Strict` | generated output present (W01), promoted to a failure by `-Strict` |

`run-fixtures.ps1` asserts the exit code, the error count and the exact code set for every case, so
a change that silently stops checking something fails the suite even when a fixture still exits
non-zero for another reason.

The fixture manifests use fictional studios and `.example` hosts where a source is invented. The
Kenney, Quaternius and OpenGameArt URLs are real domains used to show the shape of a record; no
claim is made that those specific pack paths exist.
