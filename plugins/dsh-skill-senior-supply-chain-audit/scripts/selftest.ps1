#requires -Version 5.1
<#
.SYNOPSIS
    Proves the supply-chain gate: one passing fixture, three failing fixtures, and the
    findings verifier's pass/fail behaviour.

.DESCRIPTION
    Runs scan-supply-chain.ps1 as a child process for every case and asserts the real exit
    code, then asserts the expected rule IDs appear in the emitted JSON. Also proves the
    verifier: a findings file left at TODO fails, a claimed fix without a rescan fails, a
    claimed fix with a clean rescan passes, and a claimed fix whose rescan still reports the
    rule fails.

    Scratch output is written under <OutDir>/.selftest-out-<timestamp> and removed at the
    end unless -Keep is passed. Nothing outside that directory is touched.

.PARAMETER OutDir
    Parent directory for scratch output. Defaults to this script's directory.

.PARAMETER Keep
    Keep the scratch output instead of removing it.

Exit codes: 0 all cases passed, 1 any case failed, 2 usage error.
#>
param(
    [string]$OutDir = "",
    [switch]$Keep
)

$ErrorActionPreference = "Continue"
$scriptScriptDir = $PSScriptRoot
$scanScript = Join-Path $scriptScriptDir "scan-supply-chain.ps1"
$fixtures = Join-Path $scriptScriptDir "fixtures"

if (-not (Test-Path -LiteralPath $scanScript)) {
    [Console]::Error.WriteLine("ERROR: scanner not found: $scanScript")
    exit 2
}
if (-not (Test-Path -LiteralPath $fixtures)) {
    [Console]::Error.WriteLine("ERROR: fixtures not found: $fixtures")
    exit 2
}
if ([string]::IsNullOrWhiteSpace($OutDir)) { $OutDir = $scriptScriptDir }
if (-not (Test-Path -LiteralPath $OutDir)) {
    $null = New-Item -ItemType Directory -Path $OutDir -Force
}
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$runRoot = Join-Path $OutDir ".selftest-out-$stamp"
$null = New-Item -ItemType Directory -Path $runRoot -Force

$hostExe = (Get-Process -Id $PID).Path
$results = New-Object System.Collections.Generic.List[object]

function Invoke-Gate {
    param([string[]]$GateArgs)
    $raw = & $hostExe -NoProfile -ExecutionPolicy Bypass -File $scanScript @GateArgs 2>&1
    $code = $LASTEXITCODE
    return [pscustomobject]@{ code = $code; output = (($raw | Out-String).Trim()) }
}

function Get-FindingRules {
    param([string]$JsonPath)
    if (-not (Test-Path -LiteralPath $JsonPath)) { return @() }
    try {
        $j = ([System.IO.File]::ReadAllText($JsonPath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json)
    } catch {
        return @()
    }
    $rules = @()
    foreach ($f in @($j.findings)) {
        if ($null -ne $f) { $rules += [string]$f.rule }
    }
    return $rules
}

function Add-Case {
    param(
        [string]$Name,
        [int]$ExpectedExit,
        $Run,
        [string]$Expected = "",
        [string[]]$ExpectedRules = @(),
        [string]$JsonPath = ""
    )
    $problems = New-Object System.Collections.Generic.List[string]
    if ($Run.code -ne $ExpectedExit) { $problems.Add("exit $($Run.code), expected $ExpectedExit") }
    $rules = @()
    if (-not [string]::IsNullOrWhiteSpace($JsonPath)) {
        $rules = @(Get-FindingRules $JsonPath)
        foreach ($r in $ExpectedRules) {
            if ($rules -notcontains $r) { $problems.Add("missing rule $r") }
        }
    }
    $ok = ($problems.Count -eq 0)
    $results.Add([pscustomobject]@{
            case     = $Name
            ok       = $ok
            expected = "exit $ExpectedExit"
            actual   = "exit $($Run.code)"
            detail   = if ($ok) { "" } else { ($problems -join "; ") }
        })
    if (-not $ok) {
        Write-Host ""
        Write-Host "--- $Name FAILED: $($problems -join '; ')"
        Write-Host "rules seen: $(($rules | Sort-Object -Unique) -join ', ')"
        Write-Host "scanner output (tail):"
        Write-Host ($Run.output -split "`r?`n" | Select-Object -Last 12 | Out-String)
    }
}

function New-AnnotatedFindings {
    param([string]$SourcePath, [string]$TargetPath, [string]$Disposition = "fix")
    $note = "repaired; the later scan no longer reports this rule in this file"
    if ($Disposition -eq "accept") { $note = "accepted until the vendor publishes a fixed release" }
    $lines = [System.IO.File]::ReadAllLines($SourcePath)
    $out = New-Object System.Collections.Generic.List[string]
    foreach ($line in $lines) {
        if ($line -match '^\|\s*SC-\d{3}\s*\|') {
            $raw = $line.Split('|')
            if ($raw.Count -ge 12) {
                $raw[7] = " $Disposition "
                $raw[8] = " supply-chain-owner "
                $raw[9] = " 2099-12-31 "
                $raw[10] = " $note "
                $out.Add(($raw -join '|'))
                continue
            }
        }
        $out.Add($line)
    }
    [System.IO.File]::WriteAllText($TargetPath, ($out -join "`r`n"), (New-Object System.Text.UTF8Encoding($false)))
}

function New-RegisterFile {
    param([string]$Path, [string]$Expiry)
    $lines = @(
        "# Supply-chain exception register",
        "",
        "| ID | Rule | Location | Reason | Compensating control | Owner | Expiry | Review evidence |",
        "|---|---|---|---|---|---|---|---|",
        "| EX-001 | SCA-INSTALL-SCRIPT | package-lock.json [packages] | native bindings need the install script | build job holds no deploy credentials | @platform-owner | $Expiry | PR #1 |"
    )
    [System.IO.File]::WriteAllText($Path, ($lines -join "`r`n"), (New-Object System.Text.UTF8Encoding($false)))
}

# --- scan cases -------------------------------------------------------------

$passDir = Join-Path $fixtures "pass\minimal"
$passOut = Join-Path $runRoot "scan-pass"
$run = Invoke-Gate @("-RepoPath", $passDir, "-OutDir", $passOut, "-FailOn", "High")
Add-Case -Name "scan/pass" -ExpectedExit 0 -Run $run -JsonPath (Join-Path $passOut "supply-chain-findings.json")

$lockDir = Join-Path $fixtures "fail\lockfile"
$lockOut = Join-Path $runRoot "scan-fail-lockfile"
$run = Invoke-Gate @("-RepoPath", $lockDir, "-OutDir", $lockOut)
Add-Case -Name "scan/fail-lockfile" -ExpectedExit 1 -Run $run -ExpectedRules @("SCA-LOCK-NO-INTEGRITY", "SCA-INSTALL-SCRIPT", "SCA-REGISTRY-MISMATCH") -JsonPath (Join-Path $lockOut "supply-chain-findings.json")

$thresholdOut = Join-Path $runRoot "scan-fail-lockfile-critical"
$run = Invoke-Gate @("-RepoPath", $lockDir, "-OutDir", $thresholdOut, "-FailOn", "Critical")
Add-Case -Name "scan/threshold-critical" -ExpectedExit 0 -Run $run -ExpectedRules @("SCA-LOCK-NO-INTEGRITY") -JsonPath (Join-Path $thresholdOut "supply-chain-findings.json")

$manifestDir = Join-Path $fixtures "fail\manifest"
$manifestOut = Join-Path $runRoot "scan-fail-manifest"
$run = Invoke-Gate @("-RepoPath", $manifestDir, "-OutDir", $manifestOut)
Add-Case -Name "scan/fail-manifest" -ExpectedExit 1 -Run $run -ExpectedRules @("SCA-LOCK-MISSING", "SCA-RANGE-UNTETHERED", "SCA-NONREGISTRY", "SCA-NONREGISTRY-CLEARTEXT", "SCA-PY-UNPINNED", "SCA-PY-UNHASHED") -JsonPath (Join-Path $manifestOut "supply-chain-findings.json")

$pipelineDir = Join-Path $fixtures "fail\pipeline"
$pipelineOut = Join-Path $runRoot "scan-fail-pipeline"
$run = Invoke-Gate @("-RepoPath", $pipelineDir, "-OutDir", $pipelineOut)
Add-Case -Name "scan/fail-pipeline" -ExpectedExit 1 -Run $run -ExpectedRules @("SCA-ACTION-TAG", "SCA-PRTARGET-HEAD", "SCA-PERM-ABSENT", "SCA-PERM-WRITEALL", "SCA-CI-UNFROZEN", "SCA-REMOTE-SCRIPT", "SCA-IMAGE-FLOAT") -JsonPath (Join-Path $pipelineOut "supply-chain-findings.json")

# --- verifier cases --------------------------------------------------------

$lockFindings = Join-Path $lockOut "supply-chain-findings.md"
$run = Invoke-Gate @("-VerifyFindings", $lockFindings)
Add-Case -Name "verify/todo-dispositions" -ExpectedExit 1 -Run $run

$annotated = Join-Path $runRoot "fail-lockfile-annotated.md"
New-AnnotatedFindings -SourcePath $lockFindings -TargetPath $annotated
$run = Invoke-Gate @("-VerifyFindings", $annotated)
Add-Case -Name "verify/fix-without-rescan" -ExpectedExit 1 -Run $run

$passJson = Join-Path $passOut "supply-chain-findings.json"
$run = Invoke-Gate @("-VerifyFindings", $annotated, "-RescanJson", $passJson)
Add-Case -Name "verify/fix-proved-by-rescan" -ExpectedExit 0 -Run $run

$staleJson = Join-Path $lockOut "supply-chain-findings.json"
$run = Invoke-Gate @("-VerifyFindings", $annotated, "-RescanJson", $staleJson)
Add-Case -Name "verify/fix-still-present" -ExpectedExit 1 -Run $run

$passFindings = Join-Path $passOut "supply-chain-findings.md"
$run = Invoke-Gate @("-VerifyFindings", $passFindings)
Add-Case -Name "verify/clean-artifact" -ExpectedExit 0 -Run $run

$expiredRegister = Join-Path $runRoot "register-expired.md"
New-RegisterFile -Path $expiredRegister -Expiry "2020-01-01"
$run = Invoke-Gate @("-VerifyFindings", $passFindings, "-ExceptionRegister", $expiredRegister)
Add-Case -Name "verify/exception-expired" -ExpectedExit 1 -Run $run

$validRegister = Join-Path $runRoot "register-valid.md"
New-RegisterFile -Path $validRegister -Expiry "2099-12-31"
$run = Invoke-Gate @("-VerifyFindings", $passFindings, "-ExceptionRegister", $validRegister)
Add-Case -Name "verify/exception-valid" -ExpectedExit 0 -Run $run

$accepted = Join-Path $runRoot "fail-lockfile-accepted.md"
New-AnnotatedFindings -SourcePath $lockFindings -TargetPath $accepted -Disposition "accept"
$run = Invoke-Gate @("-VerifyFindings", $accepted)
Add-Case -Name "verify/accept-without-register" -ExpectedExit 1 -Run $run

# --- report ----------------------------------------------------------------

Write-Host ""
Write-Host ("{0,-28} {1,-12} {2,-12} {3}" -f "CASE", "EXPECTED", "ACTUAL", "RESULT")
Write-Host ("{0,-28} {1,-12} {2,-12} {3}" -f "----", "--------", "------", "------")
foreach ($r in $results) {
    $verdict = "PASS"
    if (-not $r.ok) { $verdict = "FAIL" }
    Write-Host ("{0,-28} {1,-12} {2,-12} {3}" -f $r.case, $r.expected, $r.actual, $verdict)
    if (-not $r.ok) { Write-Host ("  reason: " + $r.detail) }
}

$failed = @($results | Where-Object { -not $_.ok })
Write-Host ""
Write-Host "$($results.Count) cases, $($failed.Count) failed"

if (-not $Keep) {
    $resolvedRun = (Resolve-Path -LiteralPath $runRoot).ProviderPath
    $resolvedParent = (Resolve-Path -LiteralPath $OutDir).ProviderPath
    if ($resolvedRun -match '\.selftest-out-\d{8}-\d{6}$' -and $resolvedRun.StartsWith($resolvedParent, [System.StringComparison]::OrdinalIgnoreCase)) {
        Remove-Item -Recurse -Force -LiteralPath $resolvedRun
        Write-Host "removed scratch output: $resolvedRun"
    } else {
        Write-Host "kept scratch output (safety check did not match): $resolvedRun"
    }
}

if ($failed.Count -gt 0) { exit 1 }
exit 0
