---
evidence_version: 1
python_version: 3.14.4
python_path: C:\Python314\python.exe
project: tests\fixtures\fail-no-log
host: Windows 10.0.26100 / PowerShell 5.1.26100.9818
run_date: 2026-12-10
sink: logs
---

# FAIL fixture - a claimed run with no log to show

The `mypy` row points at `logs/mypy-missing.txt`, which does not exist. The gate must refuse this sheet
(exit 1, G14): a claim whose evidence file is missing is not evidence.

| id | command | tool | status | exit | observed | evidence | remedy |
|---|---|---|---|---|---|---|---|
| python | `python -B --version` | yes | PASSED | 0 | Python 3.14.4 | `../pass/logs/python.txt` | - |
| venv | `python -B -m venv .venv` then `.venv\Scripts\python.exe -B --version` | yes | PASSED | 0 | .venv\Scripts\python.exe -> Python 3.14.4 | `../pass/logs/venv.txt` | - |
| pip | `.venv\Scripts\python.exe -B -m pip install -e .` | yes | PASSED | 0 | Successfully installed proj-probe-0.1.0 | `../pass/logs/pip.txt` | - |
| uv | `uv --version` | no | UNAVAILABLE | 1 | uv : The term 'uv' is not recognized as the name of a cmdlet | - | python -m pip install uv |
| pytest | `.venv\Scripts\python.exe -B -m pytest -q` | yes | PASSED | 0 | 1 passed in 0.01s | `../pass/logs/pytest.txt` | - |
| ruff | `.venv\Scripts\python.exe -B -m ruff check .` | yes | PASSED | 0 | All checks passed! | `../pass/logs/ruff.txt` | - |
| mypy | `.venv\Scripts\python.exe -B -m mypy src` | yes | PASSED | 0 | Success: no issues found in 1 source file | `logs/mypy-missing.txt` | - |
| coverage | `.venv\Scripts\python.exe -B -m coverage report --fail-under=60` | yes | PASSED | 0 | TOTAL  4  1  75% | `../pass/logs/coverage.txt` | - |
| pip-audit | `.venv\Scripts\python.exe -B -m pip_audit` | yes | FAILED | 1 | Found 8 known vulnerabilities in 1 package | `../pass/logs/pip-audit.txt` | - |
