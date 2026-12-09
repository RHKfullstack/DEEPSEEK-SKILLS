<#
.SYNOPSIS
Proves the senior-code-craft gate rejects what it claims, and passes real code.

.DESCRIPTION
Runs five committed cases plus one generated case:
  pass          clean code, real convention sources                  -> exit 0
  pass-waived   a magic number and a 4-parameter function, justified -> exit 0
  fail-residue  magic number, dead comments, orphan TODO, 4 params,
                no header                                            -> exit 1, G3..G8
  fail-shape    restating comment, junk file name, half-done rename   -> exit 1, G4 G9 G10
  fail-artifact undeclared diff file, ghost file, empty reader        -> exit 1, G1 G2
  generated     a 421-line module with no justification               -> exit 1, G7
  usage         a missing artifact                                    -> exit 2
  empty-scope   no files at all                                       -> exit 1, G1

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\selftest.ps1
#>
$ErrorActionPreference = 'Stop'
$plugin = Split-Path -Parent $PSScriptRoot
Push-Location $plugin
if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
    Pop-Location
    Write-Host 'SELFTEST UNAVAILABLE - no python on PATH; the gate needs python 3.8 or newer'
    exit 2
}
$results = New-Object System.Collections.Generic.List[string]
$failures = 0

function Invoke-Gate {
    param([string]$Artifact, [string[]]$Files, [switch]$NoFiles)
    $arguments = @('scripts\craft_gate.py', '--artifact', $Artifact, '--root', $plugin)
    if (-not $NoFiles) {
        $arguments += '--files'
        $arguments += $Files
    }
    $output = & python @arguments 2>&1 | Out-String
    return @{ Code = $LASTEXITCODE; Output = $output }
}

function Assert-Case {
    param(
        [string]$Name,
        [string]$Artifact,
        [string[]]$Files,
        [int]$ExpectedExit,
        [string[]]$ExpectChecks = @(),
        [switch]$NoFiles
    )
    $run = Invoke-Gate -Artifact $Artifact -Files $Files -NoFiles:$NoFiles
    $problems = @()
    if ($run.Code -ne $ExpectedExit) {
        $problems += "exit $($run.Code), expected $ExpectedExit"
    }
    foreach ($check in $ExpectChecks) {
        if ($run.Output -notmatch "\b$check\b") {
            $problems += "missing $check in output"
        }
    }
    if ($ExpectedExit -eq 0 -and $run.Output -notmatch '^PASS' ) {
        $problems += 'no PASS line'
    }
    if ($problems.Count -eq 0) {
        $results.Add(("PASS  {0,-14} exit {1}" -f $Name, $run.Code))
        Write-Host ("PASS  {0,-14} exit {1}  {2}" -f $Name, $run.Code, ($ExpectChecks -join ' '))
    }
    else {
        $script:failures += 1
        $results.Add(("FAIL  {0,-14} {1}" -f $Name, ($problems -join '; ')))
        Write-Host ("FAIL  {0,-14} {1}" -f $Name, ($problems -join '; '))
        Write-Host $run.Output
    }
}

Assert-Case -Name 'pass' -Artifact 'scripts\cases\pass\CRAFT.json' `
    -Files 'scripts/cases/pass/src/invoice/settle_invoice.py' -ExpectedExit 0
Assert-Case -Name 'pass-waived' -Artifact 'scripts\cases\pass-waived\CRAFT.json' `
    -Files 'scripts/cases/pass-waived/src/queue/retry_policy.js' -ExpectedExit 0
Assert-Case -Name 'fail-residue' -Artifact 'scripts\cases\fail-residue\CRAFT.json' `
    -Files 'scripts/cases/fail-residue/src/order/process_order.js' -ExpectedExit 1 `
    -ExpectChecks @('G3', 'G4', 'G5', 'G6', 'G8')
Assert-Case -Name 'fail-shape' -Artifact 'scripts\cases\fail-shape\CRAFT.json' `
    -Files 'scripts/cases/fail-shape/src/helpers.js' -ExpectedExit 1 `
    -ExpectChecks @('G4', 'G9', 'G10')
Assert-Case -Name 'fail-artifact' -Artifact 'scripts\cases\fail-artifact\CRAFT.json' `
    -Files 'scripts/cases/fail-artifact/src/load_config.py' -ExpectedExit 1 `
    -ExpectChecks @('G1', 'G2')
Assert-Case -Name 'usage' -Artifact 'scripts\cases\does-not-exist.json' `
    -Files 'scripts/cases/pass/src/invoice/settle_invoice.py' -ExpectedExit 2 `
    -ExpectChecks @('FAIL')
Assert-Case -Name 'empty-scope' -Artifact 'scripts\cases\pass\CRAFT.json' -Files @() -ExpectedExit 1 `
    -ExpectChecks @('G1')

$generated = Join-Path $plugin 'scripts\cases\.generated'
try {
    New-Item -ItemType Directory -Force -Path (Join-Path $generated 'src') | Out-Null
    $lines = @('"""Generated module that exists only to prove the file-length check."""', '')
    for ($index = 0; $index -lt 210; $index++) {
        $lines += "def step_$index():"
        $lines += '    return None'
        $lines += ''
    }
    Set-Content -Path (Join-Path $generated 'src\long_module.py') -Value $lines -Encoding ascii
    $artifact = Join-Path $generated 'CRAFT.json'
    @'
{
  "schema": "senior-code-craft/craft@1",
  "change": "Prove the file length check fires on a module with no declared reason",
  "new_layer": true,
  "convention": "Generated for the self test only: one header, then one trivial function per line pair.",
  "files": [
    {
      "path": "scripts/cases/.generated/src/long_module.py",
      "owns": "existing only to prove the file length check fires",
      "surface": "exports step_N functions and nothing else, which is exactly the smell",
      "justifications": []
    }
  ],
  "reader": {
    "owns": "This module exists only to trip the file length check in the self test.",
    "starts": "Execution starts nowhere, because every function is a stub that returns None.",
    "error_path": "There is no error path, and the gate does not need one for this case.",
    "breaks": "Nothing imports it, so deleting it at the end of the run breaks nothing at all."
  }
}
'@ | Set-Content -Path $artifact -Encoding ascii
    Assert-Case -Name 'generated-long' -Artifact $artifact `
        -Files 'scripts/cases/.generated/src/long_module.py' -ExpectedExit 1 -ExpectChecks @('G7')
}
finally {
    if (Test-Path -LiteralPath $generated) {
        Remove-Item -LiteralPath $generated -Recurse -Force
    }
}

Pop-Location
Write-Host ''
if ($failures -gt 0) {
    Write-Host ("SELFTEST FAILED - {0} case(s) did not meet their contract" -f $failures)
    exit 1
}
Write-Host 'SELFTEST PASS - every case met its exit code and expected checks'
exit 0
