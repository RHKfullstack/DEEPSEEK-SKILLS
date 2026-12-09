<#
  run-fixtures.ps1 - prove the game-design gate refuses what it claims to refuse.
  Each case asserts the exit code, the error count, the warning count and the exact
  set of error codes. A check that silently stops firing therefore fails the suite
  even when a fixture still exits non-zero for another reason.
  ASCII only: Windows PowerShell 5.1 reads a BOM-less .ps1 as ANSI.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$gate = Join-Path $here 'check-design.ps1'
$fixtures = Join-Path $here 'fixtures'
$psExe = Join-Path $PSHOME 'powershell.exe'

if (-not (Test-Path -LiteralPath $gate -PathType Leaf)) { Write-Output ('MISSING gate: ' + $gate); exit 1 }
if (-not (Test-Path -LiteralPath $fixtures -PathType Container)) { Write-Output ('MISSING fixtures: ' + $fixtures); exit 1 }

# The "template as shipped" fixture is a copy of the shipped template. If the template changes and
# the copy does not, the case would keep passing against a stale object; compare hashes instead.
$plugin = Split-Path -Parent $here
$template = Join-Path $plugin 'templates\game-design.template.json'
$templateFixture = Join-Path $fixtures 'fail-template-as-is\design\game-design.json'
$templateStale = $true
if ((Test-Path -LiteralPath $template -PathType Leaf) -and (Test-Path -LiteralPath $templateFixture -PathType Leaf)) {
  $h1 = (Get-FileHash -LiteralPath $template -Algorithm SHA256).Hash
  $h2 = (Get-FileHash -LiteralPath $templateFixture -Algorithm SHA256).Hash
  $templateStale = ($h1 -ne $h2)
}

$cases = @(
  [pscustomobject]@{ Name = 'pass'; Fixture = 'pass'; Strict = $false; Exit = 0; Errors = 0; Warnings = 2; Codes = @(); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'pass -Strict'; Fixture = 'pass'; Strict = $true; Exit = 1; Errors = 0; Warnings = 2; Codes = @(); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'pass-offline'; Fixture = 'pass-offline'; Strict = $false; Exit = 0; Errors = 0; Warnings = 0; Codes = @(); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'pass-offline -Strict'; Fixture = 'pass-offline'; Strict = $true; Exit = 0; Errors = 0; Warnings = 0; Codes = @(); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'warn-notes'; Fixture = 'warn-notes'; Strict = $false; Exit = 0; Errors = 0; Warnings = 4; Codes = @(); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'fail-pack-missing'; Fixture = 'fail-pack-missing'; Strict = $false; Exit = 1; Errors = 1; Warnings = 0; Codes = @('E01'); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'fail-invalid-json'; Fixture = 'fail-invalid-json'; Strict = $false; Exit = 1; Errors = 1; Warnings = 0; Codes = @('E02'); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'fail-schema-version'; Fixture = 'fail-schema-version'; Strict = $false; Exit = 1; Errors = 1; Warnings = 2; Codes = @('E03'); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'fail-no-loop'; Fixture = 'fail-no-loop'; Strict = $false; Exit = 1; Errors = 7; Warnings = 2; Codes = @('E07'); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'fail-pillar-count'; Fixture = 'fail-pillar-count'; Strict = $false; Exit = 1; Errors = 3; Warnings = 3; Codes = @('E08'); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'fail-systems-empty'; Fixture = 'fail-systems-empty'; Strict = $false; Exit = 1; Errors = 1; Warnings = 2; Codes = @('E09'); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'fail-progression'; Fixture = 'fail-progression'; Strict = $false; Exit = 1; Errors = 2; Warnings = 2; Codes = @('E10', 'E11'); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'fail-economy-no-sink'; Fixture = 'fail-economy-no-sink'; Strict = $false; Exit = 1; Errors = 2; Warnings = 2; Codes = @('E12', 'E13'); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'fail-loot'; Fixture = 'fail-loot'; Strict = $false; Exit = 1; Errors = 3; Warnings = 2; Codes = @('E14'); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'fail-bad-table'; Fixture = 'fail-bad-table'; Strict = $false; Exit = 1; Errors = 1; Warnings = 2; Codes = @('E15'); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'fail-balance'; Fixture = 'fail-balance'; Strict = $false; Exit = 1; Errors = 5; Warnings = 2; Codes = @('E16', 'E18', 'E19', 'E20'); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'fail-unit'; Fixture = 'fail-unit'; Strict = $false; Exit = 1; Errors = 1; Warnings = 2; Codes = @('E17'); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'fail-authority-client'; Fixture = 'fail-authority-client'; Strict = $false; Exit = 1; Errors = 2; Warnings = 2; Codes = @('E21', 'E22'); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'fail-content'; Fixture = 'fail-content'; Strict = $false; Exit = 1; Errors = 1; Warnings = 2; Codes = @('E23'); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'fail-slice-capture'; Fixture = 'fail-slice-capture'; Strict = $false; Exit = 1; Errors = 1; Warnings = 2; Codes = @('E24'); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'fail-duplicate-id'; Fixture = 'fail-duplicate-id'; Strict = $false; Exit = 1; Errors = 2; Warnings = 2; Codes = @('E26'); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'fail-traversal'; Fixture = 'fail-traversal'; Strict = $false; Exit = 1; Errors = 1; Warnings = 2; Codes = @('E28'); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'fail-placeholder'; Fixture = 'fail-placeholder'; Strict = $false; Exit = 1; Errors = 1; Warnings = 2; Codes = @('E04'); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'fail-all-kept'; Fixture = 'fail-all-kept'; Strict = $false; Exit = 1; Errors = 1; Warnings = 5; Codes = @('E25'); Contains = @(); MinErrors = $null },
  [pscustomobject]@{ Name = 'fail-template-as-is'; Fixture = 'fail-template-as-is'; Strict = $false; Exit = 1; Errors = $null; Warnings = 1; Codes = @(); Contains = @('E04', 'E05', 'E06', 'E07', 'E27'); MinErrors = 100 },
  [pscustomobject]@{ Name = 'usage: missing root'; Fixture = $null; Strict = $false; Exit = 2; Errors = $null; Warnings = $null; Codes = @(); Contains = @(); MinErrors = $null; Root = 'Z:\does-not-exist\game-design' }
)

$failCount = 0
$ran = 0
foreach ($c in $cases) {
  $ran++
  if ($c.Fixture) { $root = Join-Path $fixtures $c.Fixture } else { $root = $c.Root }
  $callArgs = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', $gate, '-Root', $root)
  if ($c.Strict) { $callArgs += '-Strict' }
  $out = & $psExe @callArgs 2>&1 | Out-String
  $code = $LASTEXITCODE

  $problems = @()
  if ($code -ne $c.Exit) { $problems += ('exit ' + $code + ' expected ' + $c.Exit) }

  $errorCount = $null
  $warnCount = $null
  $m = [regex]::Match($out, 'RESULT\s+(PASS|FAIL)\s+-\s+(\d+)\s+error\(s\),\s+(\d+)\s+warning\(s\)')
  if ($m.Success) {
    $errorCount = [int]$m.Groups[2].Value
    $warnCount = [int]$m.Groups[3].Value
  } elseif ($c.Exit -ne 2) {
    $problems += 'no RESULT line'
  }
  if ($c.Exit -eq 2 -and $out -notmatch 'USAGE ERROR') { $problems += 'expected USAGE ERROR text' }

  if ($null -ne $c.Errors -and $null -ne $errorCount -and $errorCount -ne $c.Errors) {
    $problems += ('errors ' + $errorCount + ' expected ' + $c.Errors)
  }
  if ($null -ne $c.MinErrors -and $null -ne $errorCount -and $errorCount -lt $c.MinErrors) {
    $problems += ('errors ' + $errorCount + ' expected at least ' + $c.MinErrors)
  }
  if ($null -ne $c.Warnings -and $null -ne $warnCount -and $warnCount -ne $c.Warnings) {
    $problems += ('warnings ' + $warnCount + ' expected ' + $c.Warnings)
  }

  $codes = @([regex]::Matches($out, '(?m)^  ([EW]\d{2}) ') | ForEach-Object { $_.Groups[1].Value } | Where-Object { $_ -like 'E*' } | Sort-Object -Unique)
  $expected = @($c.Codes | Sort-Object -Unique)
  if (@($c.Contains).Count -eq 0) {
    if (($codes -join ',') -ne ($expected -join ',')) {
      $problems += ('codes [' + ($codes -join ',') + '] expected [' + ($expected -join ',') + ']')
    }
  }
  foreach ($need in @($c.Contains)) {
    if (-not ($codes -contains $need)) { $problems += ('missing code ' + $need) }
  }
  if ($c.Name -eq 'fail-template-as-is' -and $templateStale) {
    $problems += 'template fixture is a stale copy; copy templates/game-design.template.json over scripts/fixtures/fail-template-as-is/design/game-design.json'
  }
  if ($c.Name -like '*Strict' -and $c.Exit -eq 1 -and $out -notmatch '-Strict: warnings are failures') {
    $problems += 'strict banner missing'
  }

  $label = $c.Name.PadRight(28)
  if ($problems.Count -eq 0) {
    Write-Output ('  PASS  ' + $label + ' exit ' + $code + '  errors ' + $(if ($null -eq $errorCount) { '-' } else { $errorCount }) + '  warnings ' + $(if ($null -eq $warnCount) { '-' } else { $warnCount }) + '  codes [' + ($codes -join ',') + ']')
  } else {
    $failCount++
    Write-Output ('  FAIL  ' + $label + ' exit ' + $code + '  codes [' + ($codes -join ',') + ']')
    foreach ($p in $problems) { Write-Output ('        - ' + $p) }
  }
}

Write-Output ''
if ($failCount -eq 0) {
  Write-Output ('fixture suite: ' + $ran + '/' + $ran + ' cases match. The gate refuses what it claims to refuse.')
  exit 0
}
Write-Output ('fixture suite: ' + ($ran - $failCount) + '/' + $ran + ' cases match, ' + $failCount + ' mismatch(es).')
exit 1
