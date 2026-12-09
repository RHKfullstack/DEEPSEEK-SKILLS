<#
.SYNOPSIS
    Reproducibility check for a casino-game-math pack: same seed twice, same bytes.

.DESCRIPTION
    Re-runs the pack's own harness twice with the pack's own seed and compares the two
    outputs byte for byte. A math pack that cannot be re-derived from its model, seed and
    harness is not evidence - it is a table of numbers.

    The script proves four things, each with the command output that shows it:
      1. determinism - the two runs hash identically;
      2. provenance - the model file and harness file on disk match the hashes the pack
         publishes;
      3. seed binding - the run used the seed the pack records;
      4. number binding - the exact block the re-run enumerates equals the pack's exact
         block (RTP, hit frequency, net-win rate, SD, theoretical max, P(cap binds)).

    It also prints pack_sha256, the value the certification pack publishes so a lab can
    confirm it reviewed the same bytes.

    The re-run uses -N spins (default 200000). Determinism does not need the full run;
    the exact block is independent of -N because it is enumerated, not sampled.

.PARAMETER PackDir
    The pack directory (conventionally <repo>/math/) holding model.json and rtp-result.json.

.PARAMETER OutDir
    Required scratch directory for the two re-run artifacts. It is created when absent.
    Point it at a run sink, not at the repository tree.

.PARAMETER N
    Spins per re-run. Default 200000.

.PARAMETER Harness
    Optional harness path override, relative to the repository root. Default: the path the
    pack records in engine.harness.path.

.EXAMPLE
    powershell -File scripts/verify-reproducibility.ps1 -PackDir <repo>/math -OutDir <sink>/repro
#>

[CmdletBinding()]
param(
  [string]$PackDir = ".",
  [Parameter(Mandatory = $true)][string]$OutDir,
  [int]$N = 200000,
  [string]$Harness = ""
)

$ErrorActionPreference = "Stop"
$script:Problems = New-Object System.Collections.ArrayList

function Report {
  param([string]$Id, [bool]$Ok, [string]$Message)
  $tag = if ($Ok) { "[PASS]" } else { "[FAIL]" }
  Write-Host ("{0} {1,-22} {2}" -f $tag, $Id, $Message)
  if (-not $Ok) { [void]$script:Problems.Add($Id) }
  return $Ok
}

function Get-Sha256 {
  param([string]$Path)
  return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

Write-Host "casino-game-math reproducibility"
Write-Host ""

$packResolved = $null
try { $packResolved = (Resolve-Path -LiteralPath $PackDir).Path } catch { }
if ($null -eq $packResolved) {
  Report "pack" $false "pack directory not found: $PackDir"
} else {
  $modelPath = Join-Path $packResolved "model.json"
  $resultPath = Join-Path $packResolved "rtp-result.json"
  $repoRoot = Split-Path -Parent $packResolved
}

Write-Host ("pack        {0}" -f $packResolved)
Write-Host ("repo root   {0}" -f $repoRoot)
Write-Host ""

$pack = $null
$filesOk = $true
if ($null -ne $packResolved) {
  if (-not (Test-Path -LiteralPath $modelPath)) { $filesOk = Report "files" $false "model.json missing" }
  if (-not (Test-Path -LiteralPath $resultPath)) { $filesOk = Report "files" $false "rtp-result.json missing" }
  if ($filesOk) {
    try { $pack = Get-Content -LiteralPath $resultPath -Raw -Encoding UTF8 | ConvertFrom-Json }
    catch { $filesOk = Report "files" $false ("rtp-result.json is not valid JSON: " + $_.Exception.Message) }
  }
}

if (-not $filesOk -or $null -eq $pack) {
  Write-Host ""
  Write-Host "RESULT FAIL - pack cannot be read"
  exit 1
}

$seed = [string]$pack.seed.value
$modelRel = [string]$pack.model.path
$harnessRel = if ([string]::IsNullOrWhiteSpace($Harness)) { [string]$pack.engine.harness.path } else { $Harness }
$packModelHash = ([string]$pack.model.sha256).ToLowerInvariant()
$packHarnessHash = ([string]$pack.engine.harness.sha256).ToLowerInvariant()

[void](Report "seed" ($seed -cmatch '^[0-9a-f]{64}$') $(if ($seed -cmatch '^[0-9a-f]{64}$') { "64 hex characters" } else { "seed is not 64 lowercase hex - nothing to reproduce" }))

$modelFull = [System.IO.Path]::GetFullPath((Join-Path $repoRoot $modelRel))
$modelOk = (Test-Path -LiteralPath $modelFull) -and ((Get-Sha256 $modelFull) -eq $packModelHash)
[void](Report "model.hash" $modelOk $(if ($modelOk) { "model.json on disk matches $packModelHash".Substring(0, 44) } else { "model.json on disk does not match the hash the pack publishes" }))

$harnessFull = [System.IO.Path]::GetFullPath((Join-Path $repoRoot $harnessRel))
$harnessOk = (Test-Path -LiteralPath $harnessFull) -and ((Get-Sha256 $harnessFull) -eq $packHarnessHash)
[void](Report "harness.hash" $harnessOk $(if ($harnessOk) { "harness on disk matches $packHarnessHash" } else { "harness on disk does not match the hash the pack publishes" }))

$node = Get-Command node -ErrorAction SilentlyContinue
if ($null -eq $node) {
  [void](Report "node" $false "node is not on PATH - the harness cannot run")
  Write-Host ""
  Write-Host "RESULT FAIL - environment cannot run the harness"
  exit 1
}

if (-not (Test-Path -LiteralPath $OutDir)) { New-Item -ItemType Directory -Force -Path $OutDir | Out-Null }
$run1 = Join-Path $OutDir "repro-run1.json"
$run2 = Join-Path $OutDir "repro-run2.json"
$modelArg = $modelRel

$runOk = $true
for ($i = 1; $i -le 2; $i++) {
  $out = if ($i -eq 1) { $run1 } else { $run2 }
  & node $harnessFull --root $repoRoot --model $modelArg --in $resultPath --out $out --n $N --seed $seed 2>&1 | ForEach-Object { Write-Host ("  run{0}: {1}" -f $i, $_) }
  if ($LASTEXITCODE -ne 0) { $runOk = $false; Write-Host ("  run{0}: harness exit {1}" -f $i, $LASTEXITCODE) }
}
[void](Report "harness.runs" $runOk $(if ($runOk) { "harness exited 0 twice at n=$N" } else { "the harness failed to re-run" }))

if ($runOk) {
  $hash1 = Get-Sha256 $run1
  $hash2 = Get-Sha256 $run2
  $same = ($hash1 -eq $hash2)
  [void](Report "determinism" $same $(if ($same) { "both runs hash $hash1" } else { "same seed produced different bytes: $hash1 vs $hash2" }))

  $rerun = Get-Content -LiteralPath $run1 -Raw -Encoding UTF8 | ConvertFrom-Json
  $seedOk = ([string]$rerun.seed.value -eq $seed)
  [void](Report "seed.binding" $seedOk $(if ($seedOk) { "re-run used the recorded seed" } else { "re-run seed differs from the pack" }))

  $exactFields = @("rtp", "hit_frequency", "net_win_rate", "sd_bet_units", "theoretical_max_win", "p_cap_binds", "states_enumerated")
  $exactOk = $true
  $exactDetail = New-Object System.Collections.ArrayList
  foreach ($field in $exactFields) {
    $a = [double]$pack.exact.$field
    $b = [double]$rerun.exact.$field
    $delta = [math]::Abs($a - $b)
    if ($delta -gt 1e-9) { $exactOk = $false; [void]$exactDetail.Add(("{0} pack {1} vs re-run {2}" -f $field, $a, $b)) }
  }
  [void](Report "exact.binding" $exactOk $(if ($exactOk) { "all 7 exact values re-enumerated identically" } else { ($exactDetail -join "; ") }))

  $packHash = Get-Sha256 $resultPath
  Write-Host ""
  Write-Host ("pack_sha256 {0}" -f $packHash)
  Write-Host ("run1        {0}" -f $run1)
  Write-Host ("run2        {0}" -f $run2)
}

Write-Host ""
if ($script:Problems.Count -gt 0) {
  Write-Host ("RESULT FAIL - {0} problem(s): {1}" -f $script:Problems.Count, ($script:Problems -join ", "))
  exit 1
}
Write-Host "RESULT PASS - same seed, same bytes, same exact numbers"
exit 0
