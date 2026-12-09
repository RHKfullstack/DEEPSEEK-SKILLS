# Fixtures - the proof that the barriers block

Four miniature repositories. Each has its own `quality-gate.json`; none needs PHPStan, ESLint or a
network connection, because the audit reads the manifest and the filesystem.

| Fixture | Intent | Expected exit |
|---|---|---|
| `pass-complete` | two gates, both required, proven, error-level, one owned exclusion, one recorded ratchet-free `max` threshold | `0` |
| `fail-advisory` | `required: false`, local-only, `requiredEvidence.type: "none"`, `severityPolicy.mode: "warn"` | `1` |
| `fail-unproven` | `proof.exitCode: 0`, probe in `tests/` while the gate lints `app/`, captured output missing | `1` |
| `fail-heavy` | `TODO` threshold, duplicate gate id, exclusions with no owner / bad date / expired, a `paths` entry matching no source file, missing guarantee statement, level 8 with no ratchet | `1` |

## Run them

```powershell
$p = 'C:\Users\admin\.dsh\plugins\dsh-skill-senior-quality-gate'
foreach ($n in 'pass-complete','fail-advisory','fail-unproven','fail-heavy') {
  & "$p\scripts\gate-audit.ps1" -Root "$p\fixtures\$n"
  "$n -> exit $LASTEXITCODE"
}
```

## Prove the second barrier

`prove-gate-blocks.ps1` needs a command that can exit non-zero. `node` is enough - no lint install
required. Record the transcript under the run sink, never in the fixture:

```powershell
New-Item -ItemType Directory -Force .work\quality-gate\logs | Out-Null

# a gate that rejects -> exit 0
& scripts\prove-gate-blocks.ps1 -Root . -TargetPath 'src\__gate_probe.ts' `
    -BadInputText 'try { risky(); } catch (e) {}' `
    -Command 'node -e "console.error(process.argv[1]); process.exit(1)" {probe}' `
    -OutDir .work\quality-gate\logs

# a gate that exits 0 on a known-bad file -> exit 1
& scripts\prove-gate-blocks.ps1 -Root . -TargetPath 'src\__gate_probe2.ts' `
    -BadInputText 'try { risky(); } catch (e) {}' `
    -Command 'node -e "console.log(process.argv[1] + '': 0 problems''); process.exit(0)" {probe}' `
    -OutDir .work\quality-gate\logs

# a probe outside the root is refused -> exit 2
& scripts\prove-gate-blocks.ps1 -Root . -TargetPath '..\escape.ts' `
    -Command 'node -e "process.exit(1)"' -OutDir .work\quality-gate\logs
```

The probe is written, run and deleted inside the same call. If the script is interrupted, the
probe is still removed by its `finally` block; check `git status` before committing.

## What these fixtures are not

They are not a test suite for PHPStan or ESLint, and they do not assert anything about a real
project's gate. They assert one thing only: `gate-audit.ps1` and `prove-gate-blocks.ps1` reject the
states that turn a gate into a decoration, and accept a complete manifest.
