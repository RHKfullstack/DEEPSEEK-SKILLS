#requires -Version 5.1
<#
  selftest.ps1 - proves the hardening gate still fails.

  A gate that has never failed has not been tested. This runs the gate against bundled fixtures
  and crafted registers, and exits 0 only when every case matches its expected exit code.

  It also asserts RULE COVERAGE: every rule in the gate's catalogue must fire in at least one
  fixture. A rule with no fixture is an untested rule.

  Usage:
    <powershell or pwsh> -NoProfile -File selftest.ps1 -OutDir .work/<run>/out
  Exit codes: 0 = all cases matched, 1 = a case regressed, 2 = usage error.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$OutDir
)

$ErrorActionPreference = 'Stop'
$GATE = Join-Path $PSScriptRoot 'hardening-gate.ps1'
$FX = Join-Path $PSScriptRoot 'fixtures'
$UTF8 = [System.Text.UTF8Encoding]::new($false)

if (-not (Test-Path -LiteralPath $GATE)) { Write-Host "selftest: gate not found at $GATE"; exit 2 }
if (-not (Test-Path -LiteralPath $FX)) { Write-Host "selftest: fixtures not found at $FX"; exit 2 }
if (-not (Test-Path -LiteralPath $OutDir)) { New-Item -ItemType Directory -Force -Path $OutDir | Out-Null }
$OutDir = (Resolve-Path -LiteralPath $OutDir).ProviderPath

$HOST_EXE = (Get-Process -Id $PID).Path
if (-not $HOST_EXE -or -not (Test-Path -LiteralPath $HOST_EXE)) { $HOST_EXE = 'powershell.exe' }

$script:cases = New-Object System.Collections.ArrayList
$script:failures = 0

function Assert-Case([string]$name, [int]$expected, [int]$actual) {
  $ok = ($expected -eq $actual)
  if (-not $ok) { $script:failures++ }
  [void]$script:cases.Add([pscustomobject]@{ case = $name; expected = $expected; actual = $actual; ok = $ok })
  if ($ok) {
    Write-Host ("PASS   {0,-62} expected {1} got {2}" -f $name, $expected, $actual) -ForegroundColor Green
  } else {
    Write-Host ("FAIL   {0,-62} expected {1} got {2}" -f $name, $expected, $actual) -ForegroundColor Red
  }
}

function Invoke-Gate([string]$target, [string]$out, [string[]]$extra) {
  $argv = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $GATE, '-Target', $target, '-OutDir', $out)
  if ($extra) { $argv += $extra }
  if (-not (Test-Path -LiteralPath $out)) { New-Item -ItemType Directory -Force -Path $out | Out-Null }
  $text = (& $HOST_EXE @argv 2>&1 | Out-String)
  $code = $LASTEXITCODE
  [System.IO.File]::WriteAllText((Join-Path $out 'console.log'), $text, $UTF8)
  return $code
}

function Read-JsonFile([string]$path) {
  if (-not (Test-Path -LiteralPath $path)) { return $null }
  return ([System.IO.File]::ReadAllText($path) | ConvertFrom-Json)
}

function Write-JsonFile([string]$path, $obj) {
  $dir = Split-Path -Parent $path
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  [System.IO.File]::WriteAllText($path, ($obj | ConvertTo-Json -Depth 10), $UTF8)
}

function Set-RegisterMeta($r, [string]$asset) {
  $r.meta.asset = $asset
  $r.meta.environment = 'test'
  $r.meta.captured_at = (Get-Date).ToString('s')
  $r.meta.captured_by = 'selftest'
  $r.meta.git_commit = 'fixture'
  $r.gate_version = '1.1.0'
}

function Set-LiveControlsVerified($r) {
  foreach ($c in @($r.live_controls)) {
    $c.state = 'verified'
    $c.command = 'fixture command for ' + $c.id
    $c.shell = 'pwsh'
    $c.observed = 'fixture observed output line, not a real transcript'
    $c.read_from = 'effective'
    if ($c.id -eq 'LC-FIREWALL') { $c.negative_test = 'fixture: connection to :2375 refused' }
  }
}

function Save-Variant([string]$source, [string]$name, [scriptblock]$mutate) {
  $obj = Read-JsonFile $source
  & $mutate $obj
  $path = Join-Path (Join-Path $OutDir 'registers') "$name.json"
  Write-JsonFile $path $obj
  return $path
}

Write-Host "hardening-gate selftest  gate=$GATE" -ForegroundColor Cyan
Write-Host "out=$OutDir  host=$HOST_EXE" -ForegroundColor Cyan
Write-Host ''

# ---------------------------------------------------------------------------------------------
# 1-6. the scanner fails on bad fixtures and passes the clean one
# ---------------------------------------------------------------------------------------------
$scanCases = @(
  @{ name = 'scan: pass fixture is clean'; dir = 'pass\minimal'; expect = 0 }
  @{ name = 'scan: one sudo NOPASSWD finding'; dir = 'fail\single'; expect = 1 }
  @{ name = 'scan: secret material in the tree'; dir = 'fail\secrets'; expect = 1 }
  @{ name = 'scan: container runtime privileges'; dir = 'fail\container'; expect = 1 }
  @{ name = 'scan: pipeline trust, sshd, tls, audit'; dir = 'fail\ci-oidc'; expect = 1 }
  @{ name = 'scan: exposure and verification-off'; dir = 'fail\exposure'; expect = 1 }
)
$rulesSeen = @{}
$ruleIds = @()
foreach ($c in $scanCases) {
  $out = Join-Path $OutDir ('scan\' + ($c.dir -replace '\\', '-'))
  $code = Invoke-Gate (Join-Path $FX $c.dir) $out @()
  Assert-Case $c.name $c.expect $code
  $res = Read-JsonFile (Join-Path $out 'hardening-gate-result.json')
  if ($res) {
    $ruleIds = @($res.rule_ids)
    foreach ($f in @($res.findings_detail)) { if ($f) { $rulesSeen[[string]$f.rule] = $true } }
  }
}

# ---------------------------------------------------------------------------------------------
# 7. rule coverage: every declared rule is exercised by a fixture
# ---------------------------------------------------------------------------------------------
if ($ruleIds.Count -eq 0) {
  Assert-Case 'coverage: gate result lists its rule ids' 1 0
} else {
  $missing = @($ruleIds | Where-Object { -not $rulesSeen.ContainsKey($_) })
  if ($missing.Count -gt 0) { Write-Host ("       rules with no fixture: " + ($missing -join ', ')) -ForegroundColor Yellow }
  Assert-Case ("coverage: all $($ruleIds.Count) rules fire in a fixture (missing $($missing.Count))") 0 $missing.Count
}

# ---------------------------------------------------------------------------------------------
# 8-14. register verification on the clean target
# ---------------------------------------------------------------------------------------------
$regInitDir = Join-Path $OutDir 'register-init'
$regInit = Join-Path $regInitDir 'hardening-register.json'
$code = Invoke-Gate (Join-Path $FX 'pass\minimal') $regInitDir @('-InitRegister', '-Register', $regInit)
Assert-Case 'register: -InitRegister on a clean target still fails (live controls owed)' 1 $code

$regFull = Join-Path (Join-Path $OutDir 'registers') 'pass-full.json'
$r = Read-JsonFile $regInit
Set-RegisterMeta $r 'fixture-pass-minimal'
Set-LiveControlsVerified $r
Write-JsonFile $regFull $r
$code = Invoke-Gate (Join-Path $FX 'pass\minimal') (Join-Path $OutDir 'verify-pass') @('-Verify', '-Register', $regFull)
Assert-Case 'register: clean target + complete register passes' 0 $code

$p = Save-Variant $regFull 'pass-meta-missing' { param($x) $x.meta.asset = $null }
$code = Invoke-Gate (Join-Path $FX 'pass\minimal') (Join-Path $OutDir 'v1') @('-Verify', '-Register', $p)
Assert-Case 'register: missing meta.asset fails' 1 $code

$p = Save-Variant $regFull 'pass-live-null' { param($x) (@($x.live_controls) | Where-Object { $_.id -eq 'LC-MFA' }).state = $null }
$code = Invoke-Gate (Join-Path $FX 'pass\minimal') (Join-Path $OutDir 'v2') @('-Verify', '-Register', $p)
Assert-Case 'register: an unevidenced live control fails' 1 $code

$p = Save-Variant $regFull 'pass-live-file-read' {
  param($x)
  $c = @($x.live_controls) | Where-Object { $_.id -eq 'LC-LISTENERS' }
  $c.read_from = 'file'
  $c.effective_command = $null
}
$code = Invoke-Gate (Join-Path $FX 'pass\minimal') (Join-Path $OutDir 'v3') @('-Verify', '-Register', $p)
Assert-Case 'register: read_from=file without effective_command fails' 1 $code

$p = Save-Variant $regFull 'pass-live-no-negative' { param($x) (@($x.live_controls) | Where-Object { $_.id -eq 'LC-FIREWALL' }).negative_test = $null }
$code = Invoke-Gate (Join-Path $FX 'pass\minimal') (Join-Path $OutDir 'v4') @('-Verify', '-Register', $p)
Assert-Case 'register: firewall claimed without a negative test fails' 1 $code

$p = Save-Variant $regFull 'pass-live-na' {
  param($x)
  $c = @($x.live_controls) | Where-Object { $_.id -eq 'LC-DRIFT' }
  $c.state = 'not-applicable'
  $c.reason = $null
}
$code = Invoke-Gate (Join-Path $FX 'pass\minimal') (Join-Path $OutDir 'v5') @('-Verify', '-Register', $p)
Assert-Case 'register: not-applicable without a reason fails' 1 $code

# ---------------------------------------------------------------------------------------------
# 15-19. findings: a claimed fix must be gone from the rescan
# ---------------------------------------------------------------------------------------------
$singleDir = Join-Path $OutDir 'register-single'
$regSingle = Join-Path $singleDir 'hardening-register.json'
$code = Invoke-Gate (Join-Path $FX 'fail\single') $singleDir @('-InitRegister', '-Register', $regSingle)
Assert-Case 'register: -InitRegister on a failing target exits 1' 1 $code

$r = Read-JsonFile $regSingle
Set-RegisterMeta $r 'fixture-fail-single'
Set-LiveControlsVerified $r
$f = @($r.findings)[0]
$f.disposition = 'fix'
$f.owner = 'selftest'
$f.note = 'removed the passwordless sudo rule'
$regSingleFix = Join-Path (Join-Path $OutDir 'registers') 'single-fix.json'
Write-JsonFile $regSingleFix $r

$code = Invoke-Gate (Join-Path $FX 'fail\single') (Join-Path $OutDir 's1') @('-Verify', '-Register', $regSingleFix)
Assert-Case 'findings: fix claimed while the scan still reports it fails' 1 $code

$fixedTarget = Join-Path $OutDir 'tmp\single-fixed'
if (Test-Path -LiteralPath $fixedTarget) { Remove-Item -LiteralPath $fixedTarget -Recurse -Force }
Copy-Item -LiteralPath (Join-Path $FX 'fail\single') -Destination $fixedTarget -Recurse
Remove-Item -LiteralPath (Join-Path $fixedTarget 'deploy\sudoers.d\app') -Force
$code = Invoke-Gate $fixedTarget (Join-Path $OutDir 's2') @('-Verify', '-Register', $regSingleFix)
Assert-Case 'findings: the same fix passes once the rescan no longer reports it' 0 $code

$p = Save-Variant $regSingle 'single-accept-no-expiry' {
  param($x)
  $f = @($x.findings)[0]
  $f.disposition = 'accept'; $f.control = 'login required on the deploy host'
}
$code = Invoke-Gate (Join-Path $FX 'fail\single') (Join-Path $OutDir 's3') @('-Verify', '-Register', $p)
Assert-Case 'findings: accept without an expiry fails' 1 $code

$p = Save-Variant $regSingle 'single-accept-expired' {
  param($x)
  $f = @($x.findings)[0]
  $f.disposition = 'accept'; $f.control = 'login required on the deploy host'; $f.expiry = '2020-01-01'
}
$code = Invoke-Gate (Join-Path $FX 'fail\single') (Join-Path $OutDir 's4') @('-Verify', '-Register', $p)
Assert-Case 'findings: an expired acceptance fails' 1 $code

$p = Save-Variant $regSingle 'single-todo' { param($x) (@($x.findings)[0]).disposition = 'TODO' }
$code = Invoke-Gate (Join-Path $FX 'fail\single') (Join-Path $OutDir 's5') @('-Verify', '-Register', $p)
Assert-Case 'findings: a TODO disposition is refused, not read as a pass' 1 $code

$p = Save-Variant $regSingle 'single-severity-downgrade' {
  param($x)
  $f = @($x.findings)[0]
  $f.disposition = 'accept'; $f.control = 'login required on the deploy host'; $f.expiry = (Get-Date).AddDays(90).ToString('yyyy-MM-dd')
  $f.severity = 'Medium'
}
$code = Invoke-Gate (Join-Path $FX 'fail\single') (Join-Path $OutDir 's6') @('-Verify', '-Register', $p)
Assert-Case 'findings: a severity downgraded in the register fails' 1 $code

# ---------------------------------------------------------------------------------------------
# 20-21. usage errors are never a pass
# ---------------------------------------------------------------------------------------------
$code = Invoke-Gate (Join-Path $FX 'pass\minimal') (Join-Path $OutDir 'u1') @('-Verify', '-Register', (Join-Path $OutDir 'nope\missing.json'))
Assert-Case 'usage: -Verify with no register exits 2' 2 $code

$code = Invoke-Gate (Join-Path $OutDir 'does-not-exist') (Join-Path $OutDir 'u2') @()
Assert-Case 'usage: a missing target exits 2' 2 $code

# ---------------------------------------------------------------------------------------------
# summary
# ---------------------------------------------------------------------------------------------
$total = $script:cases.Count
$passed = $total - $script:failures
Write-Host ''
$summary = [pscustomobject][ordered]@{
  selftest_version = '1.1.0'
  gate_version     = '1.1.0'
  host             = $HOST_EXE
  cases_total      = $total
  cases_passed     = $passed
  cases_failed     = $script:failures
  rules_declared   = $ruleIds.Count
  rules_exercised  = $rulesSeen.Count
  result           = $(if ($script:failures -eq 0) { 'PASS' } else { 'FAIL' })
  cases            = @($script:cases)
}
[System.IO.File]::WriteAllText((Join-Path $OutDir 'selftest-result.json'), ($summary | ConvertTo-Json -Depth 6), $UTF8)

if ($script:failures -eq 0) {
  Write-Host ("SELFTEST PASS {0}/{1} cases, {2}/{3} rules exercised" -f $passed, $total, $rulesSeen.Count, $ruleIds.Count) -ForegroundColor Green
  exit 0
} else {
  Write-Host ("SELFTEST FAIL {0}/{1} cases passed, {2} failed" -f $passed, $total, $script:failures) -ForegroundColor Red
  exit 1
}
