---
evidence_version: 1
python_version: 3.14.4
python_path: C:\Python314\python.exe
project: tests\fixtures\pass
host: Windows 10.0.26100 / PowerShell 5.1.26100.9818
run_date: 2026-12-10
sink: logs
---

# Python gate evidence - proj-typed

Fixture: a well-formed sheet. Every PASSED row quotes a line that is in its log, the `uv` row is
`UNAVAILABLE` with the real blocker, and `pip-audit` is `FAILED` because the audit found advisories.
The gate must accept this file (exit 0) - a FAILED row is evidence, not a defect.

| id | command | tool | status | exit | observed | evidence | remedy |
|---|---|---|---|---|---|---|---|
| python | `python -B --version` | yes | PASSED | 0 | Python 3.14.4 | `logs/python.txt` | - |
| venv | `python -B -m venv .venv` then `.venv\Scripts\python.exe -B --version` | yes | PASSED | 0 | .venv\Scripts\python.exe -> Python 3.14.4 | `logs/venv.txt` | - |
| pip | `.venv\Scripts\python.exe -B -m pip install -e .` | yes | PASSED | 0 | Successfully installed proj-probe-0.1.0 | `logs/pip.txt` | - |
| uv | `uv --version` | no | UNAVAILABLE | 1 | uv : The term 'uv' is not recognized as the name of a cmdlet, function, script file, or operable program. | - | python -m pip install uv |
| pytest | `.venv\Scripts\python.exe -B -m pytest -q` | yes | PASSED | 0 | 1 passed in 0.01s | `logs/pytest.txt` | - |
| ruff | `.venv\Scripts\python.exe -B -m ruff check .` | yes | PASSED | 0 | All checks passed! | `logs/ruff.txt` | - |
| mypy | `.venv\Scripts\python.exe -B -m mypy src` | yes | PASSED | 0 | Success: no issues found in 1 source file | `logs/mypy.txt` | - |
| coverage | `.venv\Scripts\python.exe -B -m coverage run -m pytest -q` then `.venv\Scripts\python.exe -B -m coverage report --fail-under=60 --show-missing` | yes | PASSED | 0 | TOTAL  4  1  75% | `logs/coverage.txt` | - |
| pip-audit | `.venv\Scripts\python.exe -B -m pip_audit` | yes | FAILED | 1 | Found 8 known vulnerabilities in 1 package | `logs/pip-audit.txt` | - |
