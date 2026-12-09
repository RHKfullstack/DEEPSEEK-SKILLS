#Requires -Version 5.1
<#
.SYNOPSIS
  Runs the game-quality-gate against every fixture and asserts the exit code AND the expected FAIL ids.

.DESCRIPTION
  Each case is a fixture tree plus the invocation arguments plus the exit code it must produce and the
  checks that must fail. Comparing the id set as well as the exit code is what stops a change that
  silently stops checking something: a fixture that fails for a different reason than the one it was
  built for fails the runner.

  Exit code: 0 when every case matches; 1 when any case mismatches; 2 when the gate or fixtures are
  missing.

.EXAMPLE
  powershell -File scripts/run-fixtures.ps1
#>
[CmdletBinding()]
param(
  [string]$FixturesRoot = ''
)

Set-StrictMode -Off
$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($FixturesRoot)) {
  $FixturesRoot = Join-Path $PSScriptRoot '..\fixtures'
}
$gate = Join-Path $PSScriptRoot 'game-quality-gate.ps1'

if (-not (Test-Path -LiteralPath $gate -PathType Leaf)) {
  Write-Output ('runner error: gate not found at ' + $gate)
  exit 2
}
if (-not (Test-Path -LiteralPath $FixturesRoot -PathType Container)) {
  Write-Output ('runner error: fixtures root not found at ' + $FixturesRoot)
  exit 2
}
$FixturesRoot = (Resolve-Path -LiteralPath $FixturesRoot).Path

$capture = 'perf/captures/lantern-2026-12-10-b117.json'
$cases = @(
  @{ name = 'pass';                 capture = $capture;                         args = @();                                                    expectExit = 0; fail = @();                  skips = 1; why = 'a complete capture passes' },
  @{ name = 'pass-release';         capture = $capture;                         args = @('-Release', '-ProtectionJson', 'ci/protection.json'); expectExit = 0; fail = @();                  skips = 0; why = 'release mode with the required check and every check run' },
  @{ name = 'pass-release';         capture = $capture;                         args = @('-Release');                                          expectExit = 1; fail = @('C01');             skips = $null; why = 'release without the branch-protection payload is not a barrier' },
  @{ name = 'fail-heavy';           capture = $capture;                         args = @();                                                    expectExit = 1; fail = @('M07', 'M08', 'M09'); skips = $null; why = 'the 10x heavy scene is rejected on all three percentiles' },
  @{ name = 'fail-editor';          capture = $capture;                         args = @();                                                    expectExit = 1; fail = @('S07');             skips = $null; why = 'an editor capture is not shipped performance' },
  @{ name = 'fail-memory';          capture = $capture;                         args = @();                                                    expectExit = 1; fail = @('B01');             skips = $null; why = 'memory above the platform ceiling fails' },
  @{ name = 'fail-template';        capture = $capture;                         args = @();                                                    expectExit = 1; fail = @('S03');             skips = $null; why = 'the shipped template, unfilled, is refused' },
  @{ name = 'fail-liar';            capture = $capture;                         args = @();                                                    expectExit = 1; fail = @('M06');             skips = $null; why = 'a summary that disagrees with the raw samples is refused' },
  @{ name = 'fail-regression';      capture = $capture;                         args = @();                                                    expectExit = 1; fail = @('R03');             skips = $null; why = 'a frame-time regression beyond +10% fails' },
  @{ name = 'fail-thresholds';      capture = $capture;                         args = @();                                                    expectExit = 1; fail = @('S05');             skips = $null; why = 'a TODO memory ceiling is refused' },
  @{ name = 'fail-golden';          capture = $capture;                         args = @();                                                    expectExit = 1; fail = @('S16');             skips = $null; why = 'a golden point whose image is missing fails' },
  @{ name = 'pass';                 capture = 'perf/captures/does-not-exist.json'; args = @();                                                  expectExit = 2; fail = @();                  skips = $null; why = 'a missing capture is a usage error, not a green run' }
)

$matched = 0
$mismatched = 0
$resultLines = New-Object 'System.Collections.Generic.List[string]'

foreach ($c in $cases) {
  $root = Join-Path $FixturesRoot $c.name
  $cliArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $gate, '-Root', $root, '-Capture', $c.capture, '-Json') + $c.args
  $raw = & powershell @cliArgs 2>&1 | Out-String
  $code = $LASTEXITCODE

  $problems = New-Object 'System.Collections.Generic.List[string]'
  if ($code -ne $c.expectExit) { $problems.Add(("exit {0}, expected {1}" -f $code, $c.expectExit)) }

  $parsed = $null
  $jsonText = ([string]$raw).Trim()
  if ($jsonText.StartsWith('{')) {
    try { $parsed = $jsonText | ConvertFrom-Json } catch { $problems.Add('output is not valid JSON') }
  } elseif ($c.expectExit -ne 2) {
    $problems.Add('no JSON output')
  }

  if ($null -ne $parsed) {
    $got = @($parsed.fail_ids)
    foreach ($id in $c.fail) {
      if ($got -notcontains $id) { $problems.Add(("missing FAIL id '{0}' (got: {1})" -f $id, ($got -join ',')) ) }
    }
    if ($c.expectExit -eq 0 -and @($got).Count -ne 0) {
      $problems.Add(('a passing case reported FAIL ids: ' + ($got -join ',')))
    }
    if ($null -ne $c.skips -and ([int]$parsed.checks.skip -ne [int]$c.skips)) {
      $problems.Add(("skip count {0}, expected {1}" -f $parsed.checks.skip, $c.skips))
    }
  }

  if ($problems.Count -eq 0) {
    $matched++
    $resultLines.Add(("PASS  {0,-16} exit {1}  {2}" -f $c.name, $code, $c.why))
    Write-Host ("PASS  {0,-16} exit {1}  {2}" -f $c.name, $code, $c.why) -ForegroundColor DarkGray
  } else {
    $mismatched++
    Write-Host ("FAIL  {0,-16} {1}" -f $c.name, ($problems -join '; ')) -ForegroundColor Red
    $tail = ([string]$raw).Trim()
    if ($tail.Length -gt 1200) { $tail = $tail.Substring($tail.Length - 1200) }
    Write-Host ('  --- output tail ---') -ForegroundColor Red
    Write-Host $tail -ForegroundColor Red
  }
}

$total = $matched + $mismatched
Write-Host ''
Write-Host ("CASES {0} | MATCH {1} | MISMATCH {2}" -f $total, $matched, $mismatched) -ForegroundColor $(if ($mismatched -eq 0) { 'Green' } else { 'Red' })
if ($mismatched -gt 0) {
  Write-Host 'A fixture and its expected check id disagreed. Fix the gate or the fixture; never delete the case.' -ForegroundColor Red
  exit 1
}
Write-Host 'Every fixture produced its expected exit code and its expected FAIL ids.' -ForegroundColor Green
exit 0
