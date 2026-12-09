## Language of the code

Everything inside this repository is written in English: identifiers, comments, docstrings, test
names, log lines, error messages, commit messages and docs.

The product's language lives in exactly one place: the locale files. A user-facing string that is not
referenced by a locale key is a defect, not a style choice.

The gate, which fails the build:

    powershell -NoProfile -ExecutionPolicy Bypass -File <skill-base>\scripts\check-code-language.ps1 -Root . [-Baseline .code-language-baseline]

Exit `0` pass, `1` language findings, `2` config refused. The lexicon in `.code-language.json` is how
this project declares which language it is protecting against; it is not generated.

Not this check: byte encoding, BOM and mojibake. Those belong to the `encoding-hygiene` skill. A file
that is not valid UTF-8 is reported as `CLP900` here and repaired there.
