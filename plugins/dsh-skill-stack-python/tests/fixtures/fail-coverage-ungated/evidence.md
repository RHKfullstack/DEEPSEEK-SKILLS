---
evidence_version: 1
python_version: 3.14.4
python_path: C:\Python314\python.exe
project: tests\fixtures\fail-coverage-ungated
host: Windows 10.0.26100 / PowerShell 5.1.26100.9818
run_date: 2026-12-10
sink: logs
---

# FAIL fixture - coverage reported without a threshold

The `coverage` command has no `--fail-under`, so it exits 0 at 0% coverage. Measured on this host:
`coverage report` over an untested module prints `TOTAL 4 4 0%` and exits 0. The gate must refuse this
row (exit 1, G19) even though the quoted TOTAL line is real and the exit code is honest.

| id | command | tool | status | exit | observed | evidence | remedy |
|---|---|---|---|---|---|---|---|
| python | `python -B --version` | yes | PASSED | 0 | Python 3.14.4 | `../pass/logs/python.txt` | - |
| venv | `python -B -m venv .venv` then `.venv\Scripts\python.exe -B --version` | yes | PASSED | 0 | .venv\Scripts\python.exe -> Python 3.14.4 | `../pass/logs/venv.txt` | - |
| pip | `.venv\Scripts\python.exe -B -m pip install -e .` | yes | PASSED | 0 | Successfully installed proj-probe-0.1.0 | `../pass/logs/pip.txt` | - |
| uv | `uv --version` | no | UNAVAILABLE | 1 | uv : The term 'uv' is not recognized as the name of a cmdlet | - | python -m pip install uv |
| pytest | `.venv\Scripts\python.exe -B -m pytest -q` | yes | PASSED | 0 | 1 passed in 0.01s | `../pass/logs/pytest.txt` | - |
| ruff | `.venv\Scripts\python.exe -B -m ruff check .` | yes | PASSED | 0 | All checks passed! | `../pass/logs/ruff.txt` | - |
| mypy | `.venv\Scripts\python.exe -B -m mypy src` | yes | PASSED | 0 | Success: no issues found in 1 source file | `../pass/logs/mypy.txt` | - |
| coverage | `.venv\Scripts\python.exe -B -m coverage report` | yes | PASSED | 0 | TOTAL  4  1  75% | `../pass/logs/coverage.txt` | - |
| pip-audit | `.venv\Scripts\python.exe -B -m pip_audit` | yes | FAILED | 1 | Found 8 known vulnerabilities in 1 package | `../pass/logs/pip-audit.txt` | - |
