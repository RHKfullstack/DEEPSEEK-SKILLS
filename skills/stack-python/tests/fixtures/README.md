# Gate fixtures

Test vectors for `scripts/check_python_evidence.py`. `tests/run_gate_tests.py` runs every case and
compares the exit code and the error code the checker must raise.

| case | sheet | expected | what it proves |
|---|---|---|---|
| pass | `pass/evidence.md` | exit 0 | a sound sheet is accepted, including a legitimate FAILED row |
| fail-fabricated | `fail-fabricated/evidence.md` | exit 1, G15 | a quoted line that is not in its log is refused |
| fail-zero-tests | `fail-zero-tests/evidence.md` | exit 1, G18 | a green row over `no tests ran` is refused |
| fail-no-log | `fail-no-log/evidence.md` | exit 1, G14 | a claimed run with a missing log is refused |
| fail-coverage-ungated | `fail-coverage-ungated/evidence.md` | exit 1, G19 | `coverage report` without `--fail-under` proves nothing |
| unfilled-template | `templates/PYTHON-EVIDENCE.md` | exit 1, G6 | copying the template without filling it is refused |

## The log files

The quoted lines are real output captured on 2026-12-10 from `pytest 9.2.0`, `ruff 0.17.6`,
`mypy 2.4.1`, `coverage 7.18.0` and `pip-audit 2.10.1`, installed into a disposable venv on
`C:\Python314\python.exe` (3.14.4).

- `pass/logs/pytest.txt` is the **raw capture**, UTF-16LE with a BOM, because that is what PowerShell
  5.1 `Tee-Object` writes. The checker's multi-encoding reader is tested by it. Do not resave this file.
- `pass/logs/coverage.txt`, `mypy.txt` and `pip-audit.txt` are the same captures transcoded to UTF-8 so
  that ordinary diff tooling can read them. The text is unchanged.

The four `fail-*` sheets point at `../pass/logs/` for the rows they do not break, so the fixtures stay
in sync with one copy of each log.
