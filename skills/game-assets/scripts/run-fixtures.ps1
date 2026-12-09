#Requires -Version 5.1
<#
.SYNOPSIS
  Runs the game-assets gate against every fixture and asserts the exit code and codes.

.DESCRIPTION
  Each fixture is a case with an expected exit code, an expected number of errors, and
  the exact set of error and warning codes it must produce. The runner compares the
  gate's -Json output against that expectation, so a change that silently stops checking
  something fails here even when a fixture still exits non-zero for another reason.

  Exit code: 0 when every case matches; 1 when any case mismatches.

.EXAMPLE
  powershell -File scripts/run-fixtures.ps1
#>
[CmdletBinding()]
param(
  [string]$FixturesRoot = ''
)

Set-StrictMode -Off
$ErrorActionPreference = 'Stop'

# $PSScriptRoot is not reliable inside a param() default on Windows PowerShell 5.1.
if ([string]::IsNullOrWhiteSpace($FixturesRoot)) {
  $FixturesRoot = Join-Path $PSScriptRoot 'fixtures'
}

$checker = Join-Path $PSScriptRoot 'check-assets.ps1'
if (-not (Test-Path -LiteralPath $checker -PathType Leaf)) {
  Write-Output ('runner error: checker not found at ' + $checker)
  exit 2
}
if (-not (Test-Path -LiteralPath $FixturesRoot -PathType Container)) {
  Write-Output ('runner error: fixtures root not found at ' + $FixturesRoot)
  exit 2
}

$cases = @(
  @{ name = 'pass';                        expectExit = 0; expectErrors = 0; errorCodes = @();                          warningCodes = @();          strict = $false },
  @{ name = 'fail-missing-licence';        expectExit = 1; expectErrors = 3; errorCodes = @('E03', 'E04');             warningCodes = @();          strict = $false },
  @{ name = 'fail-unmanifested-file';      expectExit = 1; expectErrors = 1; errorCodes = @('E27');                    warningCodes = @();          strict = $false },
  @{ name = 'fail-attribution-and-hash';   expectExit = 1; expectErrors = 2; errorCodes = @('E07', 'E14');             warningCodes = @();          strict = $false },
  @{ name = 'fail-audio-and-fonts';        expectExit = 1; expectErrors = 9; errorCodes = @('E20', 'E21', 'E22', 'E24', 'E28'); warningCodes = @(); strict = $false },
  @{ name = 'warn-build-committed';        expectExit = 0; expectErrors = 0; errorCodes = @();                          warningCodes = @('W01');     strict = $false },
  @{ name = 'warn-build-committed';        expectExit = 1; expectErrors = 0; errorCodes = @();                          warningCodes = @('W01');     strict = $true }
)

$bad = 0
$i = 0
foreach ($c in $cases) {
  $i++
  $root = Join-Path $FixturesRoot $c.name
  $cliArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $checker, '-Root', $root, '-Json')
  if ($c.strict) { $cliArgs += '-Strict' }

  $raw = & powershell @cliArgs 2>&1
  $code = $LASTEXITCODE
  $parsed = $null
  try {
    $parsed = ($raw -join [Environment]::NewLine) | ConvertFrom-Json
  }
  catch {
    $parsed = $null
  }

  $problems = @()
  if ($null -eq $parsed) {
    $problems += 'output is not JSON'
  }
  else {
    if ($code -ne $c.expectExit) { $problems += ('exit ' + $code + ', expected ' + $c.expectExit) }
    if ($parsed.errors.Count -ne $c.expectErrors) { $problems += ('error count ' + $parsed.errors.Count + ', expected ' + $c.expectErrors) }
    $gotErr = @($parsed.errors | ForEach-Object { $_.code } | Sort-Object -Unique)
    $wantErr = @($c.errorCodes | Sort-Object -Unique)
    if (($gotErr -join ',') -ne ($wantErr -join ',')) { $problems += ('error codes [' + ($gotErr -join ',') + '], expected [' + ($wantErr -join ',') + ']') }
    $gotWarn = @($parsed.warnings | ForEach-Object { $_.code } | Sort-Object -Unique)
    $wantWarn = @($c.warningCodes | Sort-Object -Unique)
    if (($gotWarn -join ',') -ne ($wantWarn -join ',')) { $problems += ('warning codes [' + ($gotWarn -join ',') + '], expected [' + ($wantWarn -join ',') + ']') }
  }

  $label = $c.name
  if ($c.strict) { $label = $label + ' -Strict' }
  if ($problems.Count -eq 0) {
    Write-Output ('  PASS  ' + $label.PadRight(38) + ' exit ' + $code + '  errors ' + $c.expectErrors + '  codes [' + ($c.errorCodes -join ',') + ']')
  }
  else {
    $bad++
    Write-Output ('  FAIL  ' + $label.PadRight(38) + ' ' + ($problems -join '; '))
  }
}

Write-Output ''
if ($bad -eq 0) {
  Write-Output ('fixture suite: ' + $cases.Count + '/' + $cases.Count + ' cases match. The gate refuses what it claims to refuse.')
  exit 0
}
Write-Output ('fixture suite: ' + $bad + ' of ' + $cases.Count + ' cases do not match.')
exit 1
