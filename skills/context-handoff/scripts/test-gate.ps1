# test-gate.ps1 - proves the handoff gate can pass and can fail, on real files.
#
# Runs check-handoff.ps1 against every fixture and the unfilled template, then
# compares BOTH the exit code and the rule code that must appear in the output.
# An exit code alone is not proof: a syntax error also exits non-zero. The rule
# code is what proves the right check fired.
#
# Exit codes: 0 = every case behaved as specified, 1 = at least one mismatch.

[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$pluginRoot = Split-Path -Parent $here
$checker = Join-Path $here 'check-handoff.ps1'

if (-not (Test-Path -LiteralPath $checker)) {
  Write-Output "ERROR: checker not found: $checker"
  exit 2
}

$cases = @(
  @{ Name = 'pass - valid handoff'; File = 'scripts\fixtures\pass\HANDOFF.md'; Exit = 0; Expect = @('RESULT: PASS') },
  @{ Name = 'fail - done row, no command'; File = 'scripts\fixtures\fail-no-command\HANDOFF.md'; Exit = 1; Expect = @('S3-NO-COMMAND') },
  @{ Name = 'fail - verify block, no expected output'; File = 'scripts\fixtures\fail-no-verify\HANDOFF.md'; Exit = 1; Expect = @('S10-NO-EXPECTED') },
  @{ Name = 'fail - empty sections'; File = 'scripts\fixtures\fail-empty-sections\HANDOFF.md'; Exit = 1; Expect = @('S3-EMPTY', 'S4-EMPTY', 'S5-EMPTY') },
  @{ Name = 'fail - secret value in file'; File = 'scripts\fixtures\fail-secret\HANDOFF.md'; Exit = 1; Expect = @('SECRET') },
  @{ Name = 'fail - second handoff beside the live one'; File = 'scripts\fixtures\fail-two-handoffs\HANDOFF.md'; Exit = 1; Expect = @('LIVE-FILE') },
  @{ Name = 'fail - unfilled template'; File = 'templates\transfer-document.template.md'; Exit = 1; Expect = @('PLACEHOLDER') }
)

Write-Output 'HANDOFF GATE TEST'
Write-Output ("checker: {0}" -f $checker)
Write-Output ''

$mismatches = 0
foreach ($case in $cases) {
  $full = Join-Path $pluginRoot $case.File
  if (-not (Test-Path -LiteralPath $full)) {
    Write-Output ("ERROR  missing fixture: {0}" -f $full)
    $mismatches++
    continue
  }
  $output = & $checker -Path $full 2>&1 | Out-String
  $code = $LASTEXITCODE
  $ok = ($code -eq $case.Exit)
  $missing = @()
  foreach ($marker in $case.Expect) {
    if (-not $output.Contains($marker)) {
      $missing += $marker
      $ok = $false
    }
  }
  if ($ok) {
    Write-Output ("PASS   exit {0}  {1}  [{2}]" -f $code, $case.Name, ($case.Expect -join ', '))
  } else {
    Write-Output ("FAIL   exit {0} (wanted {1})  {2}  missing: {3}" -f $code, $case.Exit, $case.Name, ($missing -join ', '))
    $mismatches++
  }
}

Write-Output ''
if ($mismatches -eq 0) {
  Write-Output ("SUMMARY: {0}/{0} cases matched the expected exit code and rule code" -f $cases.Count)
  Write-Output 'RESULT: PASS'
  exit 0
}
Write-Output ("SUMMARY: {0} of {1} cases did not behave as specified" -f $mismatches, $cases.Count)
Write-Output 'RESULT: FAIL'
exit 1
