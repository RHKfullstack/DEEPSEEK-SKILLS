---
evidence_version: 1
python_version: {{3.14.4 - the interpreter named in python_path}}
python_path: {{absolute path of the interpreter that ran the PASSED rows}}
project: {{absolute path of the project under test}}
host: {{Windows 10.0.26100 / PowerShell 5.1.26100.9818}}
run_date: {{YYYY-MM-DD}}
sink: {{path of the run sink that holds logs/}}
---

# Python gate evidence - TEMPLATE

This file is a template, not evidence. Copy it to `<run-sink>/out/<project>-python-evidence.md`, log
every command under `<run-sink>/logs/`, fill every `{{...}}` cell, then run the gate. The checker
refuses this file as shipped: the `{{...}}` cells are template text, not observations.

```powershell
python -B C:\Users\admin\.dsh\plugins\dsh-skill-stack-python\scripts\check_python_evidence.py <sheet.md>
python -B C:\Users\admin\.dsh\plugins\dsh-skill-stack-python\scripts\check_python_evidence.py <sheet.md> --live
```

`--live` re-probes tool presence with the interpreter running the checker and refuses a row that
disagrees with the machine. Use `python -B` throughout: it stops `__pycache__` appearing inside a
project or a shipped directory.

## Rules this sheet must satisfy

1. `observed` is **one line copied from the log file**, never retyped and never a summary. The
   checker refuses a row whose `observed` text is not in its `evidence` file. Backticks around the
   cell are formatting and are ignored; anything else must match byte for byte.
2. `evidence` is a path to the captured log, relative to this sheet's directory (normally
   `../logs/<name>.txt`). `-` is allowed only on `UNAVAILABLE` rows, which never ran.
3. A tool that is not installed is `tool: no`, `status: UNAVAILABLE`, with the real blocker line in
   `observed` and the exact install command in `remedy`. It is never `PASSED`.
4. `pytest` counts: a run that collected nothing is not evidence. The checker refuses
   `no tests ran` and requires a `N passed` summary.
5. `coverage` needs `--fail-under=N` in the command and the `TOTAL` line in `observed`; without a
   threshold `coverage report` exits 0 at 0% coverage.
6. No `|` inside a cell: it splits the row and the checker refuses it.
7. A `FAILED` row is legitimate evidence. Keep it, quote its output, and say which phase cannot
   close - do not delete the row to make the sheet green.

## Evidence table

| id | command | tool | status | exit | observed | evidence | remedy |
|---|---|---|---|---|---|---|---|
| python | `python -B --version` | yes | PASSED | 0 | {{Python 3.14.4}} | `../logs/python-version.txt` | - |
| venv | `python -B -m venv .venv` then `.venv\Scripts\python.exe -B --version` | yes | PASSED | 0 | {{.venv\Scripts\python.exe -> Python 3.14.4}} | `../logs/venv.txt` | - |
| pip | `.venv\Scripts\python.exe -B -m pip install -e .` | yes | PASSED | 0 | {{Successfully installed <name>-<version>}} | `../logs/pip-install.txt` | - |
| uv | `uv --version` | no | UNAVAILABLE | 1 | {{uv : The term 'uv' is not recognized as the name of a cmdlet}} | - | {{python -m pip install uv}} |
| pytest | `.venv\Scripts\python.exe -B -m pytest -q` | yes | PASSED | 0 | {{N passed in X.XXs}} | `../logs/pytest.txt` | - |
| ruff | `.venv\Scripts\python.exe -B -m ruff check .` | yes | PASSED | 0 | {{All checks passed!}} | `../logs/ruff.txt` | - |
| mypy | `.venv\Scripts\python.exe -B -m mypy .` | yes | PASSED | 0 | {{Success: no issues found in N source files}} | `../logs/mypy.txt` | - |
| coverage | `.venv\Scripts\python.exe -B -m coverage run -m pytest -q` then `.venv\Scripts\python.exe -B -m coverage report --fail-under=90 --show-missing` | yes | PASSED | 0 | {{TOTAL N N NN%}} | `../logs/coverage.txt` | - |
| pip-audit | `.venv\Scripts\python.exe -B -m pip_audit` | yes | FAILED | 1 | {{Found N known vulnerabilities in M package}} | `../logs/pip-audit.txt` | - |

Rows beyond the nine required ids are allowed; they are validated the same way.

## Stop conditions - stop and report, do not fill the row

- The interpreter that ran the command is not the one in `python_path`.
- The same command was run in two interpreters and only one version is recorded.
- A `PASSED` row cannot quote its output because the command printed nothing.
- `pytest` collected zero tests.
- A tool is missing and the project needs it for the phase: record `UNAVAILABLE` with the blocker and
  the install command, and name the senior-* phase that cannot close.
