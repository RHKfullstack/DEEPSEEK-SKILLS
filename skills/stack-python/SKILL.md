---
name: stack-python
description: Use when the target is a Python project, or when a Python command must be reported as evidence. Ships a required evidence sheet whose gate refuses a row claiming a run with no exit code, no quoted output, or output that is not in the log behind it.
---

# Stack Python

Load with `stack-index` and the senior-* skill whose phase you are in. This adapter supplies the
commands and the evidence gate; the senior skill supplies the bar. Every relative path in this file
(`scripts/...`, `templates/...`, `tests/...`) resolves against this plugin's own directory, which the
loader reports as the skill's `resourceBase`.

**This file does not tell you whether a tool is installed on the project you are looking at.** The
table below is a snapshot of one host, dated, and the only badge that counts is the one you produce by
running the command in the project's own interpreter. A row in the skill is a hypothesis; a row in the
evidence sheet with a log behind it is proof.

## The required artifact - without it there is no Python evidence

Every Python phase produces one file: the evidence sheet.

    <run-sink>/out/<project>-python-evidence.md      # copy of templates/PYTHON-EVIDENCE.md, filled
    <run-sink>/logs/<command>.txt                    # the captured stdout+stderr for every row

    python -B scripts/check_python_evidence.py <sheet.md>            # validates the sheet
    python -B scripts/check_python_evidence.py <sheet.md> --live      # + re-probes this interpreter

Exit 0 means **the sheet is sound**, not that the project passes: an honest `FAILED` row still exits 0.
The checker refuses a row that claims a run without an integer exit code, a quoted output line, and a
log file that contains that exact line. It also refuses `PASSED` with a non-zero exit, `FAILED` with
exit 0, `PASSED` for a tool marked absent, `no tests ran` under `pytest`, and a `coverage` command with
no `--fail-under`. The unfilled template fails on purpose - copy it, fill it, then run the checker.

A `FAILED` row is not a defect in the sheet. Keep it, and the phase it blocks is not complete until
that row turns `PASSED` or the block is named in the report.

## Verified on this host - 2026-12-10

Interpreter: `%PYTHON_HOME%\python.exe` (3.14.4). `python` resolves to it. `locale.getencoding()` is
`cp1252`. `pwsh` is absent; Windows PowerShell 5.1.26100.9818 is the shell.

| Check | Command | Observed | Exit |
|---|---|---|---|
| Interpreter | `python -B --version` | `Python 3.14.4` | 0 |
| pip | `python -m pip --version` | `pip 26.0.1 from %PYTHON_HOME%\Lib\site-packages\pip` | 0 |
| Gate tools, system interpreter | `python -m <tool> --version` for pytest, ruff, mypy, coverage, pip_audit | `%PYTHON_HOME%\python.exe: No module named <tool>` | 1 each |
| build | `python -m build --version` | `No module named build` | 1 |
| uv | `uv --version` | `The term 'uv' is not recognized as the name of a cmdlet` | 1 |
| venv | `python -B -m venv <dir>` then `<dir>\Scripts\python.exe --version` | `Python 3.14.4` | 0 |
| Tools inside a venv | `pip install pytest ruff mypy coverage pip-audit` | `pytest 9.2.0`, `ruff 0.17.6`, `mypy 2.4.1`, `Coverage.py 7.18.0`, `pip-audit 2.10.1` | 0 |
| pytest, 1 test | `python -m pytest -q` | `1 passed in 0.01s` | 0 |
| pytest, 0 tests | `python -m pytest -q <empty dir>` | `no tests ran in 0.02s` | **5** |
| coverage, no gate | `python -m coverage report` at 0% | `TOTAL 4 4 0%` | **0** |
| coverage, gated | `python -m coverage report --fail-under=80` at 75% | `Coverage failure: total of 75 is less than fail-under=80` | 2 |
| ruff | `python -m ruff check <dir>` clean / with defects | `All checks passed!` / `Found 2 errors.` | 0 / 1 |
| mypy | `python -m mypy <dir>` clean / with an error | `Success: no issues found in 1 source file` / `Found 1 error in 1 file (checked 1 source file)` | 0 / 1 |
| pip-audit | `python -m pip_audit` | `Found 8 known vulnerabilities in 1 package` | 1 |
| editable install | `python -m pip install -e .` | `Successfully installed proj-probe-0.1.0` | 0 |
| cProfile (stdlib) | `python -m cProfile -o out.prof <script>` | wrote a 393-byte `.prof` | 0 |

**Consequence for the badge:** on the *system* interpreter the gate tools are `UNAVAILABLE`, not
passing. The install command is part of the finding, and it goes in the sheet's `remedy` column:

```powershell
python -B -m pip install pytest ruff mypy coverage pip-audit
```

Install into the project's venv, never into the system interpreter - a test that passes because a
package was installed globally months ago is the first failure mode below.

## The command set - one interpreter, named explicitly

Create the venv once, then address `.venv` by path. Never rely on `python` after activation: it is the
same token in the system interpreter and the venv one, and the sheet cannot tell them apart.

```powershell
# Windows - PowerShell 5.1 (no pwsh on this host)
python -B -m venv .venv
.venv\Scripts\python.exe -B -m pip install -e .
.venv\Scripts\python.exe -B -m pip install pytest ruff mypy coverage pip-audit
.venv\Scripts\python.exe -B -m pytest -q
.venv\Scripts\python.exe -B -m pytest -q -x
.venv\Scripts\python.exe -B -m ruff check .
.venv\Scripts\python.exe -B -m ruff format --check .
.venv\Scripts\python.exe -B -m mypy .
.venv\Scripts\python.exe -B -m coverage run -m pytest -q
.venv\Scripts\python.exe -B -m coverage report --fail-under=<N> --show-missing
.venv\Scripts\python.exe -B -m pip_audit
```

```text
# POSIX
python3 -B -m venv .venv
.venv/bin/python -B -m pytest -q
.venv/bin/python -B -m coverage report --fail-under=<N>
```

Capture every row - PowerShell 5.1:

```powershell
$runSink = "<run-sink>"      # e.g. .work\2026-12-10-my-run
.venv\Scripts\python.exe -B -m pytest -q 2>&1 | Tee-Object -FilePath "$runSink\logs\pytest.txt"
"exit=$LASTEXITCODE"
```

`$LASTEXITCODE` is the exit code the sheet's `exit` column must carry; the console text after the pipe
is not the code. PowerShell 5.1 writes that log as UTF-16LE; the checker reads UTF-8, UTF-16 and cp1252,
and names the encoding it used when it reports a mismatch. Two rules for anything you write from
Python: `open(path, "w", encoding="utf-8")` - this host's default is cp1252 and a lone `0x97` byte is
what an unencoded write produces - and run the interpreter with `-B` so no `__pycache__` appears in a
tree you are about to ship.

`<N>` in `--fail-under` is the project's own threshold, taken from its gate config. If the project has
none, set it to what the current tree already passes and ratchet it up (that is
`senior-quality-gate` Phase 2), and record the number in the sheet's `command` cell.

## Mapping to the senior-* phases

| Phase | Row the sheet must carry | Judgement owned by |
|---|---|---|
| `senior-test-adequacy` | `pytest` PASSED with `N passed`, plus `coverage` with `--fail-under=N` | that skill - whether the tests prove the change |
| `senior-code-review` | `ruff check` and `mypy` exit codes | `senior-code-review` |
| `senior-performance-audit` | `python -m cProfile -o out.prof <script>` | `senior-performance-audit` - the number and its measurement |
| `senior-supply-chain-audit` | `pip-audit` row with the advisory IDs that remain | `senior-supply-chain-audit` |
| `senior-release-gate` | all nine rows, `--live` included | `senior-release-gate` |
| `senior-work-audit` | `pytest` and `ruff` on a clean checkout | `senior-work-audit` |

## Failure modes, and the check that catches each

| Failure | Caught by |
|---|---|
| System-interpreter contamination: passes because a package is installed globally | the sheet's `python_path` names one interpreter, and `--live` re-probes under the checker's own |
| `pytest` collects nothing and exits 5, then gets reported as a run | G18: `no tests ran` refused; `N passed` required |
| `coverage` run without `--fail-under` - exits 0 at 0% coverage | G19/G20; measured above at `TOTAL 4 4 0%`, exit 0 |
| A tool is missing and the row says `PASSED` | G9 (`tool: no` with PASSED) and G22 (`--live` disagreement) |
| The output line was written from memory, not from the log | G15: `observed` must appear verbatim in the log file |
| `mypy` configured with `ignore_errors` / `ruff` configured to ignore its own findings | not checked by this gate - read the config and say so in the sheet |
| A default argument or `datetime.now()` without `tz` | `ruff` exit code, if the project's ruff config enables those rules; the gate checks the exit code, not the rule set |
| cp1252 write corrupting a non-ASCII file | explicit `encoding="utf-8"` in the script; the checker refuses a BOM (G1) and exits 2 on a sheet that is not UTF-8 |

## Unverified - do not repeat these as fact

| Item | Status |
|---|---|
| `pip-audit` clean-run success line | **unverified** - every resolvable package on 2026-12-10 had an advisory; only `Found N known vulnerabilities` observed. Run it on a clean tree and record the line. |
| `uv` behaviour and output | **unverified** - `uv` is absent here. Record `uv --version` when it is present; until then the row is `UNAVAILABLE`. |
| `python -m build` output | **unverified** - `build` is absent here (exit 1). Install it before claiming a distributable. |
| `python -m mutmut run`, `snakeviz` | **unverified** - neither is installed here. Mutation testing is `senior-test-adequacy`; profiling is `senior-performance-audit`. |
| The `★` 1-5 badge scale used by the previous version of this file | **removed** - it had no definition anywhere in the pack. PASSED / FAILED / UNAVAILABLE against a log replaces it. |

## Stop conditions - stop and report, do not guess

1. **Two interpreters, one row.** Stop if the command ran in the system interpreter and the sheet names
   the venv one (or the reverse). Re-run in the named interpreter; a row is never merged across both.
2. **A `PASSED` row with nothing to quote.** A command that printed nothing is not evidence. Capture it
   with `2>&1` and an exit code, or record it as `FAILED`.
3. **Zero collected tests.** Do not report a green test gate. Fix the collection path, or record the
   `FAILED` row and name the phase it blocks.
4. **A missing tool the phase needs.** Record `UNAVAILABLE` with the real blocker line and the install
   command; do not install into the system interpreter to make the row green.
5. **The checker reports any `G` code.** Stop. The sheet is not evidence until the code is cleared;
   clearing it by deleting the row is the defect the gate exists to catch.
6. **A project gate config that disables the check** (`ignore_errors`, ruff `select` narrowed to
   nothing, `--no-cov`). Report the config and treat the row as `UNAVAILABLE`: a gate that ignores its
   own findings is a badge, not a gate.

## EVIDENCE

| Path | Proves | Command |
|---|---|---|
| `scripts/check_python_evidence.py` | the gate itself; exit 1 on an unprovable row | `python -B scripts/check_python_evidence.py <sheet>` |
| `templates/PYTHON-EVIDENCE.md` | the required artifact shape; refused until filled | same command on the template -> exit 1 |
| `tests/run_gate_tests.py` | 1 conforming fixture + 4 defective fixtures + the template | `python -B tests/run_gate_tests.py` -> exit 0, 6/6 |
| `tests/fixtures/pass/evidence.md` | the accepting case, with logs captured on this host | `python -B scripts/check_python_evidence.py tests/fixtures/pass/evidence.md` -> exit 0 |

`__pycache__` must not exist under this plugin directory after any run; every documented command
passes `-B` for that reason.
