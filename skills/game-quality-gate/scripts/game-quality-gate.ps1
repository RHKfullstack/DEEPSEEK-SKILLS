#Requires -Version 5.1
<#
.SYNOPSIS
  game-quality-gate - fails a game build on frame-time percentiles, memory, build size, load time,
  golden screenshots, determinism or a regression against the last green capture.

.DESCRIPTION
  Class A runnable gate for the game-quality-gate skill.

  What it decides: the capture record is complete and consistent with the harness contract
  (references/HARNESS-CONTRACT.md); the build was packaged, not the editor; the scene was fixed; the
  window is at least 300 s; the raw per-frame CSV is present; and the p50/p95/p99 computed by THIS
  script (nearest-rank, ascending) from those raw samples are inside the canonical profile in
  references/thresholds.json. It also checks the per-platform memory, build-size and load ceilings,
  the golden record, two-run determinism, the zero-crash assertion, the regression against the last
  green baseline, and - with -Release - that the branch protection actually requires this job.

  What it cannot decide: whether the harness rendered the scene it claims, whether the packaged flag
  is true, or whether the numbers were typed by hand. Those are named in the "What this guarantees"
  table in SKILL.md; the gate recomputes every number it can and rejects a summary that disagrees with
  the raw samples.

  Exit codes:
    0  every check passed
    1  at least one check failed, or -Release left a check skipped
    2  usage or input error: root, capture, thresholds or the canonical table missing/unparseable

.PARAMETER Capture
  Capture record path, relative to -Root (for example perf/captures/<id>.json). Required.

.PARAMETER Thresholds
  Project thresholds path relative to -Root. Default: perf/thresholds.json

.PARAMETER Baseline
  Last green baseline path relative to -Root. Default: perf/baseline.json

.PARAMETER Root
  Project root. Default: current directory.

.PARAMETER Release
  Release mode: capture_kind must be "harness", a baseline is required, a protection payload is
  required, and any skipped check fails the run.

.PARAMETER ProtectionJson
  A saved `gh api repos/OWNER/REPO/branches/BRANCH/protection` payload. Required by -Release.

.PARAMETER UpdateBaseline
  Write the current run as the new baseline, only when every check passed.

.PARAMETER WriteReport
  Write the generated human record (perf/quality-gate-capture.md) to this path, relative to -Root.

.PARAMETER Json
  Machine-readable output only.

.EXAMPLE
  powershell -File scripts/game-quality-gate.ps1 -Capture perf/captures/lantern-b117.json

.EXAMPLE
  powershell -File scripts/game-quality-gate.ps1 -Capture perf/captures/lantern-b117.json -Release -ProtectionJson ci/protection.json
#>
[CmdletBinding()]
param(
  [string]$Capture = '',
  [string]$Thresholds = 'perf/thresholds.json',
  [string]$Baseline = 'perf/baseline.json',
  [string]$Root = '.',
  [switch]$Release,
  [string]$ProtectionJson = '',
  [switch]$UpdateBaseline,
  [string]$WriteReport = '',
  [switch]$Json
)

Set-StrictMode -Off
$ErrorActionPreference = 'Stop'

# ---------------------------------------------------------------- state

$script:Findings = New-Object 'System.Collections.Generic.List[object]'
$script:PassCount = 0
$script:FailCount = 0
$script:SkipCount = 0
$script:FailIds = New-Object 'System.Collections.Generic.List[string]'

$script:MinWindowS = 300
$script:MinSamples = 3000
$script:MinDensityPerS = 10
$script:GoldMinPoints = 3
$script:GoldToleranceMax = 0.01
$script:FrameDeltaPct = 10
$script:MemoryDeltaPct = 15
$script:CiContext = 'game-quality-gate'

# ---------------------------------------------------------------- output

function Out-Line {
  param([string]$Tag, [string]$Id, [string]$Message, [string]$Color)
  if (-not $Json) {
    Write-Host ("[{0}] {1} {2}" -f $Tag.PadRight(4), $Id.PadRight(4), $Message) -ForegroundColor $Color
  }
}

function Check {
  param([string]$Id, [bool]$Ok, [string]$OkMessage, [string]$FailMessage)
  if ($Ok) {
    $script:PassCount++
    $script:Findings.Add([pscustomobject]@{ id = $Id; status = 'PASS'; message = $OkMessage })
    Out-Line 'PASS' $Id $OkMessage 'DarkGray'
  } else {
    $script:FailCount++
    $script:FailIds.Add($Id)
    $script:Findings.Add([pscustomobject]@{ id = $Id; status = 'FAIL'; message = $FailMessage })
    Out-Line 'FAIL' $Id $FailMessage 'Red'
  }
}

function Skip-Check {
  param([string]$Id, [string]$Message)
  $script:SkipCount++
  $script:Findings.Add([pscustomobject]@{ id = $Id; status = 'SKIP'; message = $Message })
  Out-Line 'SKIP' $Id $Message 'DarkYellow'
}

# ---------------------------------------------------------------- parsing helpers

function Get-Prop {
  param($Obj, [string]$Name)
  if ($null -eq $Obj) { return $null }
  if ($Obj -isnot [System.Management.Automation.PSCustomObject]) { return $null }
  $p = $Obj.PSObject.Properties[$Name]
  if ($null -eq $p) { return $null }
  return $p.Value
}

function Deep {
  param($Obj, [string]$Path)
  $cur = $Obj
  foreach ($seg in $Path.Split('.')) {
    $cur = Get-Prop $cur $seg
    if ($null -eq $cur) { return $null }
  }
  return $cur
}

function Is-Num {
  param($V)
  if ($null -eq $V) { return $false }
  return (($V -is [int]) -or ($V -is [long]) -or ($V -is [double]) -or ($V -is [decimal]) -or ($V -is [single]))
}

function Num {
  param($V)
  if (Is-Num $V) { return [double]$V }
  return $null
}

function NonEmpty {
  param($V)
  if ($V -is [string]) { return -not [string]::IsNullOrWhiteSpace($V) }
  return $false
}

function Resolve-Under {
  param([string]$Base, [string]$Rel)
  if ([string]::IsNullOrWhiteSpace($Rel)) { return $null }
  # A TODO sentence from an unfilled template is not a path; never let it throw.
  try {
    if ([System.IO.Path]::IsPathRooted($Rel)) { $candidate = $Rel } else { $candidate = Join-Path $Base $Rel }
    if (Test-Path -LiteralPath $candidate) { return (Resolve-Path -LiteralPath $candidate).Path }
  } catch {
    return $null
  }
  return $null
}

function Read-JsonFile {
  param([string]$Path)
  try {
    $raw = Get-Content -LiteralPath $Path -Raw -ErrorAction Stop
    return ($raw | ConvertFrom-Json -ErrorAction Stop)
  } catch {
    return $null
  }
}

# Recursive TODO scan. Returns a list of "path='value'" strings.
function Find-Todo {
  param($Node, [string]$Path)
  $found = New-Object 'System.Collections.Generic.List[string]'
  if ($null -eq $Node) { return ,$found.ToArray() }
  if ($Node -is [string]) {
    if ($Node -match '(?i)\b(todo|tbd|fixme|unknown|placeholder|n/?a|xxx)\b') { $found.Add("$Path='$Node'") }
    return ,$found.ToArray()
  }
  if ($Node -is [bool]) { return ,$found.ToArray() }
  if (Is-Num $Node) { return ,$found.ToArray() }
  if ($Node -is [System.Management.Automation.PSCustomObject]) {
    foreach ($p in $Node.PSObject.Properties) {
      $sub = Find-Todo $p.Value ("$Path." + $p.Name)
      foreach ($s in $sub) { $found.Add($s) }
    }
    return ,$found.ToArray()
  }
  if ($Node -is [System.Collections.IEnumerable]) {
    $i = 0
    foreach ($item in $Node) {
      $sub = Find-Todo $item ("$Path[$i]")
      foreach ($s in $sub) { $found.Add($s) }
      $i++
    }
    return ,$found.ToArray()
  }
  return ,$found.ToArray()
}

# PNG dimensions from the IHDR header, no image library required.
function Get-PngSize {
  param([string]$Path)
  try {
    $stream = [System.IO.File]::OpenRead($Path)
    $buf = New-Object byte[] 33
    $read = $stream.Read($buf, 0, 33)
    $stream.Close()
    if ($read -lt 24) { return $null }
    if (-not ($buf[0] -eq 0x89 -and $buf[1] -eq 0x50 -and $buf[2] -eq 0x4E -and $buf[3] -eq 0x47)) { return $null }
    $w = [long]$buf[16] * 16777216 + [long]$buf[17] * 65536 + [long]$buf[18] * 256 + [long]$buf[19]
    $h = [long]$buf[20] * 16777216 + [long]$buf[21] * 65536 + [long]$buf[22] * 256 + [long]$buf[23]
    return @{ width = [int]$w; height = [int]$h }
  } catch {
    return $null
  }
}

function Get-ArtifactMb {
  param([string]$Path)
  try {
    if (Test-Path -LiteralPath $Path -PathType Leaf) {
      return ((Get-Item -LiteralPath $Path).Length / 1MB)
    }
    if (Test-Path -LiteralPath $Path -PathType Container) {
      $sum = (Get-ChildItem -LiteralPath $Path -Recurse -File | Measure-Object -Property Length -Sum).Sum
      if ($null -eq $sum) { return 0.0 }
      return ($sum / 1MB)
    }
  } catch {
    return $null
  }
  return $null
}

function Get-Percentile {
  param([double[]]$Sorted, [double]$P)
  $n = $Sorted.Count
  if ($n -eq 0) { return $null }
  $rank = [math]::Ceiling(($P / 100.0) * $n)
  $idx = [int]$rank - 1
  if ($idx -lt 0) { $idx = 0 }
  if ($idx -gt ($n - 1)) { $idx = $n - 1 }
  return [double]$Sorted[$idx]
}

# Reads a CSV whose header contains the named column; every value must be a positive number.
function Read-Frames {
  param([string]$Path, [string]$Column)
  $result = @{ ok = $false; error = ''; values = $null }
  try {
    $lines = Get-Content -LiteralPath $Path -ErrorAction Stop
  } catch {
    $result.error = "cannot read: $($_.Exception.Message)"
    return $result
  }
  if ($lines.Count -lt 2) {
    $result.error = 'the file has no data rows'
    return $result
  }
  $header = ([string]$lines[0]).Split(',')
  $col = -1
  for ($i = 0; $i -lt $header.Count; $i++) {
    if ($header[$i].Trim() -eq $Column) { $col = $i; break }
  }
  if ($col -lt 0) {
    $result.error = "the header has no '$Column' column"
    return $result
  }
  $values = New-Object 'System.Collections.Generic.List[double]'
  for ($i = 1; $i -lt $lines.Count; $i++) {
    $line = ([string]$lines[$i]).Trim()
    if ($line -eq '') { continue }
    $parts = $line.Split(',')
    if ($col -ge $parts.Count) {
      $result.error = "row $($i + 1) has no column $col"
      return $result
    }
    $v = 0.0
    if (-not [double]::TryParse($parts[$col].Trim(), [ref]$v)) {
      $result.error = "row $($i + 1) is not a number: '$($parts[$col])'"
      return $result
    }
    if ($v -le 0) {
      $result.error = "row $($i + 1) is not a positive frame time: $v"
      return $result
    }
    $values.Add($v)
  }
  $result.ok = $true
  $result.values = $values
  return $result
}

function Test-Source {
  param($Block)
  $src = [string](Get-Prop $Block 'source')
  $basis = [string](Get-Prop $Block 'basis')
  if ([string]::IsNullOrWhiteSpace($src) -or [string]::IsNullOrWhiteSpace($basis)) { return $false }
  if ($basis.Trim().Length -lt 8) { return $false }
  return ($src -match '^(https?://\S+|spec:\S+|instrument:\S+|client:\S+)$')
}

function Write-TextFile {
  param([string]$Path, [string]$Text)
  $dir = Split-Path -Parent $Path
  if (-not [string]::IsNullOrWhiteSpace($dir) -and -not (Test-Path -LiteralPath $dir)) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
  }
  $enc = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Path, $Text, $enc)
}

# ---------------------------------------------------------------- inputs

if (-not (Test-Path -LiteralPath $Root -PathType Container)) {
  Write-Host "usage error: project root not found: $Root" -ForegroundColor Red
  exit 2
}
$rootFull = (Resolve-Path -LiteralPath $Root).Path

if ([string]::IsNullOrWhiteSpace($Capture)) {
  Write-Host 'usage error: -Capture is required (for example perf/captures/<build-id>.json)' -ForegroundColor Red
  exit 2
}
$capturePath = Resolve-Under $rootFull $Capture
if ($null -eq $capturePath) {
  Write-Host "usage error: capture record not found: $Capture (under $rootFull)" -ForegroundColor Red
  exit 2
}
$thresholdsPath = Resolve-Under $rootFull $Thresholds
if ($null -eq $thresholdsPath) {
  Write-Host "usage error: thresholds file not found: $Thresholds (copy templates/perf/thresholds.json)" -ForegroundColor Red
  exit 2
}

# The canonical table is read from this package, never from the project: a project cannot widen its own gate.
$canonicalPath = Join-Path $PSScriptRoot '..\references\thresholds.json'
if (-not (Test-Path -LiteralPath $canonicalPath -PathType Leaf)) {
  Write-Host "usage error: canonical threshold table missing beside this script: $canonicalPath" -ForegroundColor Red
  exit 2
}
$canonicalPath = (Resolve-Path -LiteralPath $canonicalPath).Path
$canonical = Read-JsonFile $canonicalPath
$thresholdsDoc = Read-JsonFile $thresholdsPath
$captureDoc = Read-JsonFile $capturePath
if ($null -eq $canonical) {
  Write-Host "usage error: canonical threshold table is not valid JSON: $canonicalPath" -ForegroundColor Red
  exit 2
}
if ($null -eq $thresholdsDoc) {
  Write-Host "usage error: thresholds file is not valid JSON: $thresholdsPath" -ForegroundColor Red
  exit 2
}
if ($null -eq $captureDoc) {
  Write-Host "usage error: capture record is not valid JSON: $capturePath" -ForegroundColor Red
  exit 2
}

if (-not $Json) {
  Write-Host ''
  Write-Host 'game-quality-gate' -ForegroundColor Cyan
  Write-Host ("  root      {0}" -f $rootFull)
  Write-Host ("  capture   {0}" -f $capturePath)
  Write-Host ("  canonical {0}" -f $canonicalPath)
  Write-Host ("  mode      {0}" -f $(if ($Release) { 'release' } else { 'self-test allowed' }))
  Write-Host ''
}

# ---------------------------------------------------------------- S: record and provenance

$canonOwner = [string](Get-Prop $canonical 'owner')
$canonSchema = [string](Get-Prop $canonical 'schema')
$canonMethod = Get-Prop $canonical 'method'
$canonWindow = Num (Get-Prop $canonMethod 'window_s_min')
$canonSamples = Num (Get-Prop $canonMethod 'samples_min')
$canonDensity = Num (Get-Prop $canonMethod 'sample_density_per_s_min')
$canonGoldPoints = Num (Get-Prop (Get-Prop $canonical 'golden') 'min_points')
$canonGoldTol = Num (Get-Prop (Get-Prop $canonical 'golden') 'tolerance_max')
$canonCi = [string](Get-Prop (Get-Prop $canonical 'ci') 'context')
$canonOk = (($canonOwner -eq 'game-quality-gate') -and ($canonSchema -eq 'game-quality-gate/thresholds@1') -and ($null -ne $canonWindow) -and ($null -ne $canonSamples) -and ($null -ne $canonDensity) -and ($null -ne $canonGoldPoints) -and ($null -ne $canonGoldTol) -and (NonEmpty $canonCi))
if ($canonOk) {
  # The floors come from the canonical table, not from duplicates in this script: one truth.
  $script:MinWindowS = [int]$canonWindow
  $script:MinSamples = [int]$canonSamples
  $script:MinDensityPerS = [double]$canonDensity
  $script:GoldMinPoints = [int]$canonGoldPoints
  $script:GoldToleranceMax = [double]$canonGoldTol
  $script:CiContext = $canonCi
}
Check 'S01' $canonOk `
  ("canonical threshold table from the package (owner '{0}', {1}; window floor {2} s, sample floor {3}, golden tolerance max {4})" -f $canonOwner, $canonSchema, $script:MinWindowS, $script:MinSamples, $script:GoldToleranceMax) `
  ("canonical threshold table is not usable (owner='{0}', schema='{1}', method constants present={2}) - restore references/thresholds.json from the package; do not replace it" -f $canonOwner, $canonSchema, ($null -ne $canonWindow))

$capSchema = [string](Deep $captureDoc 'schema')
Check 'S02' ($capSchema -eq 'game-quality-gate/capture@1') `
  ("capture record schema {0}" -f $capSchema) `
  ("capture schema is '{0}', expected 'game-quality-gate/capture@1' - copy templates/perf/capture.json" -f $capSchema)

$todos = Find-Todo $captureDoc 'capture'
Check 'S03' ($todos.Count -eq 0) `
  'the capture record carries no TODO/unknown/placeholder value' `
  ("the capture record still carries {0} unfilled value(s): {1}" -f $todos.Count, (($todos | Select-Object -First 3) -join '; '))

$thSchema = [string](Deep $thresholdsDoc 'schema')
$thOwner = [string](Deep $thresholdsDoc 'owner')
$profileId = [string](Deep $thresholdsDoc 'profile')
$profiles = Get-Prop $canonical 'profiles'
$profile = Get-Prop $profiles $profileId
$regFrame = [double](Deep $canonical 'regression.frame_pct')
$regMem = [double](Deep $canonical 'regression.memory_pct')
$regOk = $true
$regNote = 'canonical tolerances (+10% frame, +15% memory)'
$projReg = Get-Prop $thresholdsDoc 'regression'
if ($null -ne $projReg) {
  $pf = Num (Get-Prop $projReg 'frame_pct')
  $pm = Num (Get-Prop $projReg 'memory_pct')
  if ($null -ne $pf) { if ($pf -gt $regFrame) { $regOk = $false } else { $regFrame = $pf } }
  if ($null -ne $pm) { if ($pm -gt $regMem) { $regOk = $false } else { $regMem = $pm } }
  $regNote = ("project tolerances (+{0}% frame, +{1}% memory)" -f $regFrame, $regMem)
}
Check 'S04' (($thSchema -eq 'game-quality-gate/project-thresholds@1') -and ($thOwner -eq 'game-quality-gate') -and ($null -ne $profile) -and $regOk) `
  ("project thresholds owned by game-quality-gate, profile '{0}', {1}" -f $profileId, $regNote) `
  ("project thresholds invalid: schema='{0}', owner='{1}', profile='{2}', tolerances-loosened={3} - copy templates/perf/thresholds.json and keep the canonical tolerances" -f $thSchema, $thOwner, $profileId, (-not $regOk))

$platform = [string](Deep $captureDoc 'build.platform')
$platformBlocks = Get-Prop $thresholdsDoc 'platforms'
$platformBlock = Get-Prop $platformBlocks $platform
$memBlock = Get-Prop $platformBlock 'memory'
$sizeBlock = Get-Prop $platformBlock 'build_size'
$loadBlock = Get-Prop $platformBlock 'load'
$memCeil = Num (Get-Prop $memBlock 'ceiling_mb')
$sizeCeil = Num (Get-Prop $sizeBlock 'ceiling_mb')
$loadCeil = Num (Get-Prop $loadBlock 'ceiling_ms')
Check 'S05' (($null -ne $platformBlock) -and ($null -ne $memCeil) -and ($null -ne $sizeCeil) -and ($null -ne $loadCeil) -and ($memCeil -gt 0) -and ($sizeCeil -gt 0) -and ($loadCeil -gt 0)) `
  ("platform '{0}' has memory/build-size/load ceilings ({1} MB / {2} MB / {3} ms)" -f $platform, $memCeil, $sizeCeil, $loadCeil) `
  ("platform '{0}' has no complete ceiling block (memory={1}, build_size={2}, load={3}) - every shipping platform needs all three from a named source" -f $platform, $memCeil, $sizeCeil, $loadCeil)

$srcOk = (Test-Source $memBlock) -and (Test-Source $sizeBlock) -and (Test-Source $loadBlock)
Check 'S06' $srcOk `
  'every ceiling names a source (URL/spec:/instrument:/client:) and a basis' `
  'a ceiling has no acceptable source or basis - values come from the platform spec or the client device matrix, never from the agent'

$buildPackaged = Get-Prop (Get-Prop $captureDoc 'build') 'packaged'
Check 'S07' ($buildPackaged -eq $true) `
  'the capture is from a packaged build' `
  ("build.packaged is '{0}' - editor performance is not shipped performance; package the build and capture again" -f $buildPackaged)

$buildId = [string](Deep $captureDoc 'build.id')
$commit = [string](Deep $captureDoc 'build.commit')
$hardware = [string](Deep $captureDoc 'build.hardware')
$procOk = (NonEmpty $buildId) -and (NonEmpty $platform) -and (NonEmpty $hardware) -and ($commit -match '^[0-9a-fA-F]{7,40}$')
Check 'S08' $procOk `
  ("build {0} at {1} on {2}" -f $buildId, $commit.Substring(0, [math]::Min(8, $commit.Length)), $hardware) `
  ("build identity incomplete: id='{0}', commit='{1}', platform='{2}', hardware='{3}' - a capture that does not name the build and the machine is not a measurement" -f $buildId, $commit, $platform, $hardware)

$captureKind = [string](Deep $captureDoc 'capture_kind')
$kindOk = ($captureKind -eq 'harness') -or ((-not $Release) -and ($captureKind -eq 'self-test'))
Check 'S09' $kindOk `
  ("capture_kind '{0}' is allowed here" -f $captureKind) `
  ("capture_kind is '{0}' - a release run needs a 'harness' capture; a self-test fixture is not a measurement of your game" -f $captureKind)

$sceneFixed = Get-Prop (Get-Prop $captureDoc 'scene') 'fixed'
$sceneId = [string](Deep $captureDoc 'scene.id')
$sceneSeed = Get-Prop (Get-Prop $captureDoc 'scene') 'seed'
$sceneOk = ($sceneFixed -eq $true) -and (NonEmpty $sceneId) -and (Is-Num $sceneSeed) -and ([double]$sceneSeed -eq [math]::Floor([double]$sceneSeed))
Check 'S10' $sceneOk `
  ("fixed scene '{0}' with seed {1}" -f $sceneId, $sceneSeed) `
  ("scene is not fixed: fixed='{0}', id='{1}', seed='{2}' - a run that measures different content every time cannot be compared" -f $sceneFixed, $sceneId, $sceneSeed)

$vsync = Get-Prop (Get-Prop $captureDoc 'run') 'vsync'
Check 'S11' ($vsync -eq $false) `
  'vsync is off, so the frame time is the real cost' `
  ("run.vsync is '{0}' - vsync quantises every frame to the refresh boundary and hides the cost; capture again with vsync off" -f $vsync)

$windowS = Num (Get-Prop (Get-Prop $captureDoc 'run') 'window_s')
Check 'S12' (($null -ne $windowS) -and ($windowS -ge $script:MinWindowS)) `
  ("capture window {0} s (floor {1} s)" -f $windowS, $script:MinWindowS) `
  ("capture window is {0} s, the floor is {1} s - a short capture cannot resolve a p99" -f $windowS, $script:MinWindowS)

$harnessName = [string](Deep $captureDoc 'run.harness.name')
$harnessVersion = [string](Deep $captureDoc 'run.harness.version')
$harnessCommand = [string](Deep $captureDoc 'run.harness.command')
$replayRel = [string](Deep $captureDoc 'run.scripted_input')
$replayPath = Resolve-Under $rootFull $replayRel
$harnessOk = (NonEmpty $harnessName) -and (NonEmpty $harnessVersion) -and (NonEmpty $harnessCommand) -and ($null -ne $replayPath)
Check 'S13' $harnessOk `
  ("harness {0} {1}, scripted input {2}" -f $harnessName, $harnessVersion, $replayRel) `
  ("harness record incomplete: name='{0}', version='{1}', command='{2}', scripted_input='{3}' (resolves={4}) - the harness command and a recorded replay are the only witness to what was run" -f $harnessName, $harnessVersion, $harnessCommand, $replayRel, ($null -ne $replayPath))

$crashes = Get-Prop (Get-Prop $captureDoc 'run') 'crashes'
$exceptions = Get-Prop (Get-Prop $captureDoc 'run') 'unhandled_exceptions'
Check 'S14' (($crashes -eq 0) -and ($exceptions -eq 0)) `
  'zero crashes and zero unhandled exceptions in the capture' `
  ("the run recorded {0} crash(es) and {1} unhandled exception(s) - a capture with a crash is not a measurement" -f $crashes, $exceptions)

$detRuns = Num (Deep $captureDoc 'determinism.runs')
$detHashes = Get-Prop (Get-Prop $captureDoc 'determinism') 'state_hashes'
$detOk = $false
$detNote = 'no determinism record'
if (($null -ne $detRuns) -and ($detRuns -ge 2) -and ($null -ne $detHashes)) {
  $hashes = @($detHashes)
  $detOk = $hashes.Count -ge 2
  if ($detOk) {
    $first = [string]$hashes[0]
    if ([string]::IsNullOrWhiteSpace($first)) { $detOk = $false }
    foreach ($h in $hashes) {
      if ([string]$h -ne $first) { $detOk = $false }
    }
    $detNote = ("{0} runs, {1} distinct state hash(es)" -f $detRuns, (@($hashes | ForEach-Object { [string]$_ } | Sort-Object -Unique).Count))
  }
}
Check 'S15' $detOk `
  ("determinism proven: {0}" -f $detNote) `
  ("determinism not proven: {0} - run the fixed scene twice with the same seed and inputs and record equal state hashes" -f $detNote)

$golden = Get-Prop $captureDoc 'golden'
$goldenTool = [string](Get-Prop $golden 'tool')
$points = Get-Prop $golden 'points'
$goldProblems = New-Object 'System.Collections.Generic.List[string]'
if (-not (NonEmpty $goldenTool)) { $goldProblems.Add('golden.tool is not named') }
$pointCount = 0
if ($null -ne $points) {
  foreach ($pt in @($points)) {
    $pointCount++
    $pname = [string](Get-Prop $pt 'name')
    $ppath = [string](Get-Prop $pt 'path')
    $pres = [string](Get-Prop $pt 'resolution')
    $pdiff = Num (Get-Prop $pt 'diff_ratio')
    $ptol = Num (Get-Prop $pt 'tolerance')
    $full = Resolve-Under $rootFull $ppath
    if (-not (NonEmpty $pname)) { $goldProblems.Add("point $pointCount has no name") }
    if ($null -eq $full) { $goldProblems.Add("$pname image missing: $ppath"); continue }
    if ($pres -notmatch '^(\d+)x(\d+)$') { $goldProblems.Add("$pname resolution '$pres' is not WxH"); continue }
    $wantW = [int]$Matches[1]
    $wantH = [int]$Matches[2]
    $size = Get-PngSize $full
    if ($null -eq $size) { $goldProblems.Add("$pname is not a readable PNG: $ppath"); continue }
    if (($size.width -ne $wantW) -or ($size.height -ne $wantH)) {
      $goldProblems.Add(("{0} is {1}x{2}, declared {3}" -f $pname, $size.width, $size.height, $pres))
    }
    if ($null -eq $pdiff) { $goldProblems.Add("$pname has no diff_ratio") }
    if ($null -eq $ptol) {
      $goldProblems.Add("$pname has no tolerance")
    } else {
      if (($ptol -le 0) -or ($ptol -gt $script:GoldToleranceMax)) { $goldProblems.Add(("$pname tolerance {0} outside (0, {1}]" -f $ptol, $script:GoldToleranceMax)) }
      if (($null -ne $pdiff) -and ([math]::Round($pdiff, 4) -gt [math]::Round($ptol, 4))) { $goldProblems.Add(("$pname diff {0} > tolerance {1}" -f $pdiff, $ptol)) }
    }
  }
} else {
  $goldProblems.Add('no golden.points array')
}
if ($pointCount -lt $script:GoldMinPoints) { $goldProblems.Add(("only {0} golden point(s), floor {1}" -f $pointCount, $script:GoldMinPoints)) }
Check 'S16' ($goldProblems.Count -eq 0) `
  ("{0} golden points saved at their declared resolution, each within tolerance" -f $pointCount) `
  ("golden record invalid: {0}" -f (($goldProblems | Select-Object -First 4) -join '; '))

$capturedAt = [string](Get-Prop $captureDoc 'captured_at')
Check 'S17' ($capturedAt -match '^\d{4}-\d{2}-\d{2}') `
  ("captured at {0}" -f $capturedAt) `
  ("captured_at is '{0}' - use ISO-8601 (YYYY-MM-DDThh:mm:ssZ); an undated capture cannot be placed in the regression history" -f $capturedAt)

# ---------------------------------------------------------------- M: measurement from raw samples

$framesFileRel = [string](Deep $captureDoc 'frames.file')
$framesColumn = [string](Deep $captureDoc 'frames.column')
$framesUnit = [string](Deep $captureDoc 'frames.unit')
$framesPath = Resolve-Under $rootFull $framesFileRel
$frames = $null
$framesOk = $false
if (($null -ne $framesPath) -and (NonEmpty $framesColumn)) {
  $frames = Read-Frames $framesPath $framesColumn
  $framesOk = $frames.ok
}
Check 'M01' $framesOk `
  ("raw per-frame samples read from {0} (column '{1}')" -f $framesFileRel, $framesColumn) `
  ("raw samples unreadable: file='{0}' (resolves={1}), column='{2}', error='{3}' - the gate recomputes percentiles; a summary or a histogram is refused" -f $framesFileRel, ($null -ne $framesPath), $framesColumn, $(if ($null -ne $frames) { $frames.error } else { 'frames path missing' }))

$sampleCount = 0
if ($framesOk) { $sampleCount = $frames.values.Count }

Check 'M02' ($sampleCount -ge $script:MinSamples) `
  ("{0} raw samples (floor {1})" -f $sampleCount, $script:MinSamples) `
  ("only {0} raw samples, floor is {1} - a capture with too few samples cannot resolve p99" -f $sampleCount, $script:MinSamples)

$densityOk = $false
$density = $null
if ($framesOk -and ($null -ne $windowS) -and ($windowS -gt 0)) {
  $density = $sampleCount / $windowS
  $densityOk = ($density -ge $script:MinDensityPerS)
}
Check 'M03' $densityOk `
  ("sample density {0:N1}/s over {1} s" -f $density, $windowS) `
  ("sample density is {0} per second, floor is {1} - the samples do not cover the window that was claimed" -f $density, $script:MinDensityPerS)

Check 'M04' ($framesUnit -eq 'ms') `
  'frame times are in milliseconds' `
  ("frames.unit is '{0}', expected 'ms' - seconds or a normalised ratio is a different measurement" -f $framesUnit)

$p50 = $null
$p95 = $null
$p99 = $null
if ($framesOk -and ($sampleCount -gt 0)) {
  $sorted = $frames.values.ToArray()
  [Array]::Sort($sorted)
  $p50 = Get-Percentile $sorted 50
  $p95 = Get-Percentile $sorted 95
  $p99 = Get-Percentile $sorted 99
  # One rounding for the comparison, the printed record and the stored baseline. Midpoint away from
  # zero matches the {N2} formatting, so the report a reviewer reads and the baseline the next build
  # is compared against are the same number.
  $p50 = [math]::Round($p50, 2, [System.MidpointRounding]::AwayFromZero)
  $p95 = [math]::Round($p95, 2, [System.MidpointRounding]::AwayFromZero)
  $p99 = [math]::Round($p99, 2, [System.MidpointRounding]::AwayFromZero)
}

$repP50 = Num (Deep $captureDoc 'reported.p50_ms')
$repP95 = Num (Deep $captureDoc 'reported.p95_ms')
$repP99 = Num (Deep $captureDoc 'reported.p99_ms')
$reportedOk = (($null -ne $repP50) -and ($null -ne $repP95) -and ($null -ne $repP99))
Check 'M05' $reportedOk `
  'the harness reported its own p50/p95/p99' `
  'reported.p50_ms / p95_ms / p99_ms are missing - the harness must state the numbers it believes it measured so the gate can reproduce them'

$matchesOk = $false
$matchNote = 'nothing to reproduce'
if ($reportedOk -and ($null -ne $p50)) {
  $matchOk = (([math]::Round($repP50, 2) -eq [math]::Round($p50, 2)) -and
              ([math]::Round($repP95, 2) -eq [math]::Round($p95, 2)) -and
              ([math]::Round($repP99, 2) -eq [math]::Round($p99, 2)))
  $matchNote = ("reported {0:N2}/{1:N2}/{2:N2} vs recomputed {3:N2}/{4:N2}/{5:N2}" -f $repP50, $repP95, $repP99, $p50, $p95, $p99)
  $matchesOk = $matchOk
}
Check 'M06' $matchesOk `
  ("the reported percentiles reproduce from the raw samples ({0})" -f $matchNote) `
  ("a measurement whose own arithmetic does not reproduce is not evidence: {0}; the gate computes nearest-rank from the raw samples" -f $matchNote)

$ceilingNote = 'no profile'
$p50Ceil = $null
$p95Ceil = $null
$p99Ceil = $null
if ($null -ne $profile) {
  $frameMs = Num (Get-Prop $profile 'frame_ms')
  $p50Ceil = [double]$frameMs * [double](Get-Prop $profile 'p50_frames')
  $p95Ceil = [double]$frameMs * [double](Get-Prop $profile 'p95_frames')
  $p99Ceil = [double]$frameMs * [double](Get-Prop $profile 'p99_frames')
  $ceilingNote = ("{0} fps: {1:N2} / {2:N2} / {3:N2} ms" -f (Get-Prop $profile 'fps'), $p50Ceil, $p95Ceil, $p99Ceil)
}

$c50Ok = (($null -ne $p50) -and ($null -ne $p50Ceil) -and ([math]::Round($p50, 2) -le [math]::Round($p50Ceil, 2)))
Check 'M07' $c50Ok `
  ("p50 {0:N2} ms <= {1:N2} ms ({2})" -f $p50, $p50Ceil, $ceilingNote) `
  ("p50 {0:N2} ms exceeds the {1:N2} ms ceiling ({2}) - half the frames are slower than one frame period" -f $p50, $p50Ceil, $ceilingNote)

$c95Ok = (($null -ne $p95) -and ($null -ne $p95Ceil) -and ([math]::Round($p95, 2) -le [math]::Round($p95Ceil, 2)))
Check 'M08' $c95Ok `
  ("p95 {0:N2} ms <= {1:N2} ms ({2})" -f $p95, $p95Ceil, $ceilingNote) `
  ("p95 {0:N2} ms exceeds the {1:N2} ms ceiling ({2}) - more than one frame in twenty misses the target" -f $p95, $p95Ceil, $ceilingNote)

$c99Ok = (($null -ne $p99) -and ($null -ne $p99Ceil) -and ([math]::Round($p99, 2) -le [math]::Round($p99Ceil, 2)))
Check 'M09' $c99Ok `
  ("p99 {0:N2} ms <= {1:N2} ms ({2})" -f $p99, $p99Ceil, $ceilingNote) `
  ("p99 {0:N2} ms exceeds the {1:N2} ms ceiling ({2}) - one frame in a hundred is longer than two frame periods" -f $p99, $p99Ceil, $ceilingNote)

# ---------------------------------------------------------------- B: budgets

$memPeak = Num (Deep $captureDoc 'memory.peak_mb')
$memBuildId = [string](Deep $captureDoc 'memory.build_id')
$memScope = [string](Deep $captureDoc 'memory.scope')
$memInstrument = [string](Deep $captureDoc 'memory.instrument')
$memOk = (($null -ne $memPeak) -and ($memPeak -gt 0) -and ($null -ne $memCeil) -and ($memPeak -le $memCeil) -and ($memBuildId -eq $buildId) -and (NonEmpty $memScope))
Check 'B01' $memOk `
  ("peak memory {0} MB <= {1} MB ceiling, scope: {2}" -f $memPeak, $memCeil, $memScope) `
  ("memory budget failed: peak={0} MB, ceiling={1} MB, build_id='{2}' (capture build '{3}'), scope='{4}' - one build, one measurement; an unnamed scope is not a ceiling comparison" -f $memPeak, $memCeil, $memBuildId, $buildId, $memScope)

Check 'B02' (NonEmpty $memInstrument) `
  ("memory measured with: {0}" -f $memInstrument) `
  'memory.instrument is not named - a number with no instrument is a guess'

$sizeMb = Num (Deep $captureDoc 'build_size.mb')
$sizeArtifactRel = [string](Deep $captureDoc 'build_size.artifact')
$sizeArtifactPath = Resolve-Under $rootFull $sizeArtifactRel
$sizeKind = [string](Deep $captureDoc 'build_size.kind')
$sizeBuildId = [string](Deep $captureDoc 'build_size.build_id')
$actualMb = $null
$sizeBytesOk = $false
$sizeNote = 'artifact missing'
if ($null -ne $sizeArtifactPath) { $actualMb = Get-ArtifactMb $sizeArtifactPath }
if (($null -ne $actualMb) -and ($null -ne $sizeMb)) {
  $sizeNote = ("declared {0:N3} MB vs {1:N3} MB on disk" -f $sizeMb, $actualMb)
  $allowed = [math]::Max(0.01, $sizeMb * 0.01)
  $sizeBytesOk = ([math]::Abs($actualMb - $sizeMb) -le $allowed)
}
$sizeOk = (($null -ne $sizeMb) -and ($null -ne $sizeCeil) -and ($sizeMb -le $sizeCeil) -and ($sizeBuildId -eq $buildId) -and $sizeBytesOk)
Check 'B03' $sizeOk `
  ("build size {0:N2} MB <= {1:N2} MB ceiling ({2})" -f $sizeMb, $sizeCeil, $sizeNote) `
  ("build-size budget failed: declared={0} MB, ceiling={1} MB, artifact='{2}', build_id='{3}', {4} - the declared size must be the shipping artifact's own size" -f $sizeMb, $sizeCeil, $sizeArtifactRel, $sizeBuildId, $sizeNote)

$sizeInstrument = [string](Deep $captureDoc 'build_size.instrument')
Check 'B04' ((NonEmpty $sizeInstrument) -and (NonEmpty $sizeKind)) `
  ("build size measured on '{0}' with: {1}" -f $sizeKind, $sizeInstrument) `
  ('build_size.kind and .instrument must both be named - "installer" and "extracted tree" are different numbers')

$loadMs = Num (Deep $captureDoc 'load.ms')
$loadMethod = [string](Deep $captureDoc 'load.method')
$loadBuildId = [string](Deep $captureDoc 'load.build_id')
$loadMethodOk = (NonEmpty $loadMethod) -and ($loadMethod -match '(?i)cold') -and ($loadMethod -match '(?i)interactive')
$loadOk = (($null -ne $loadMs) -and ($null -ne $loadCeil) -and ($loadMs -le $loadCeil) -and ($loadBuildId -eq $buildId) -and $loadMethodOk)
Check 'B05' $loadOk `
  ("load {0} ms <= {1} ms ceiling, method: {2}" -f $loadMs, $loadCeil, $loadMethod) `
  ("load budget failed: {0} ms vs ceiling {1} ms, build_id='{2}', method='{3}' - the method must name a cold packaged start and the interactive moment it stopped at" -f $loadMs, $loadCeil, $loadBuildId, $loadMethod)

$loadInstrument = [string](Deep $captureDoc 'load.instrument')
Check 'B06' (NonEmpty $loadInstrument) `
  ("load measured with: {0}" -f $loadInstrument) `
  'load.instrument is not named - a number with no instrument is a guess'

$measuredText = (@($memScope, $memInstrument, $sizeKind, $sizeInstrument, $loadMethod, $loadInstrument) -join ' | ')
$vague = ($measuredText -match '(?i)\b(assumed|assume|guess|guessed|estimated|my machine|editor)\b')
Check 'B07' (-not $vague) `
  'no measured field is described as assumed, guessed, estimated, "my machine" or the editor' `
  ("a measured field is described as assumed/guessed/estimated/'my machine'/editor: {0}" -f $measuredText)

# ---------------------------------------------------------------- R: regression against the last green baseline

$baselinePath = Resolve-Under $rootFull $Baseline
$baselineDoc = $null
if ($null -ne $baselinePath) { $baselineDoc = Read-JsonFile $baselinePath }
$baselineOk = $false
$baselineNote = 'missing'
if ($null -ne $baselineDoc) {
  $baseSchema = [string](Get-Prop $baselineDoc 'schema')
  $baseResult = [string](Get-Prop $baselineDoc 'result')
  $baseMetrics = Get-Prop $baselineDoc 'metrics'
  $baseP50 = Num (Get-Prop $baseMetrics 'p50_ms')
  $baseP95 = Num (Get-Prop $baseMetrics 'p95_ms')
  $baseP99 = Num (Get-Prop $baseMetrics 'p99_ms')
  $baselineOk = ($baseSchema -eq 'game-quality-gate/baseline@1') -and ($baseResult -eq 'pass') -and ($null -ne $baseP50) -and ($null -ne $baseP95) -and ($null -ne $baseP99)
  if ($baselineOk) { $baselineNote = ("last green capture, p95 {0:N2} ms" -f $baseP95) }
  else { $baselineNote = "baseline exists but is not a green game-quality-gate baseline (schema='$baseSchema', result='$baseResult')" }
} else {
  $baselineNote = 'no baseline file'
}
if ($null -eq $baselinePath) {
  if ($Release) {
    Check 'R01' $false '' ("no baseline at '{0}' - a release cannot be compared to nothing; make a green run with -UpdateBaseline first" -f $Baseline)
  } else {
    Skip-Check 'R01' ("no baseline at '{0}' - this run can pass but cannot be a release; create one with -UpdateBaseline after a green run" -f $Baseline)
  }
} else {
  Check 'R01' $baselineOk `
    ("baseline: {0}" -f $baselineNote) `
    ("baseline is not usable: {0} - only a passing run written by this gate is a regression reference" -f $baselineNote)
}

$basePlatform = [string](Deep $baselineDoc 'build.platform')
$baseHardware = [string](Deep $baselineDoc 'build.hardware')
$sameMachine = ($basePlatform -eq $platform) -and ($baseHardware -eq $hardware)
if ($baselineOk) {
  Check 'R02' $sameMachine `
    ("baseline and current capture are the same platform/hardware: {0} / {1}" -f $basePlatform, $baseHardware) `
    ("baseline is {0} / {1}, current is {2} / {3} - a capture on a different machine is a different measurement, not a regression" -f $basePlatform, $baseHardware, $platform, $hardware)
} else {
  Skip-Check 'R02' 'no usable baseline to compare platform/hardware against'
}

if (($null -ne $p50) -and ($null -ne $p95) -and ($null -ne $p99) -and $baselineOk) {
  $baseMetrics = Get-Prop $baselineDoc 'metrics'
  $limit = 1 + ($regFrame / 100)
  $deltaOk = (($p50 -le ((Num (Get-Prop $baseMetrics 'p50_ms')) * $limit)) -and
              ($p95 -le ((Num (Get-Prop $baseMetrics 'p95_ms')) * $limit)) -and
              ($p99 -le ((Num (Get-Prop $baseMetrics 'p99_ms')) * $limit)))
  $deltaNote = ("p50 {0:N2} (base {1:N2}), p95 {2:N2} (base {3:N2}), p99 {4:N2} (base {5:N2}), tolerance +{6}%" -f $p50, (Num (Get-Prop $baseMetrics 'p50_ms')), $p95, (Num (Get-Prop $baseMetrics 'p95_ms')), $p99, (Num (Get-Prop $baseMetrics 'p99_ms')), $regFrame)
  Check 'R03' $deltaOk `
    ("frame-time delta inside +{0}%: {1}" -f $regFrame, $deltaNote) `
    ("frame time regressed beyond +{0}%: {1}" -f $regFrame, $deltaNote)
} else {
  Skip-Check 'R03' 'no usable baseline or no computed percentiles'
}

$baseMem = $null
if ($baselineOk) { $baseMem = Num (Deep $baselineDoc 'metrics.memory_peak_mb') }
$memDeltaOk = $false
$memDeltaNote = 'no usable baseline'
if (($null -ne $memPeak) -and ($null -ne $baseMem) -and ($baseMem -gt 0)) {
  $memDeltaOk = ($memPeak -le ($baseMem * (1 + ($regMem / 100))))
  $memDeltaNote = ("peak {0} MB vs baseline {1} MB, tolerance +{2}%" -f $memPeak, $baseMem, $regMem)
}
if ($baselineOk) {
  Check 'R04' $memDeltaOk `
    ("memory delta inside +{0}%: {1}" -f $regMem, $memDeltaNote) `
    ("memory regressed beyond +{0}%: {1} - even under the absolute ceiling, the drift is a finding" -f $regMem, $memDeltaNote)
} else {
  Skip-Check 'R04' 'no usable baseline to compare memory against'
}

if ($baselineOk) {
  $hasAll = ($null -ne (Num (Deep $baselineDoc 'metrics.p50_ms'))) -and ($null -ne (Num (Deep $baselineDoc 'metrics.p95_ms'))) -and ($null -ne (Num (Deep $baselineDoc 'metrics.p99_ms'))) -and ($null -ne (Num (Deep $baselineDoc 'metrics.memory_peak_mb')))
  Check 'R05' $hasAll `
    'the baseline carries the five regression metrics' `
    'the baseline is missing one of p50_ms/p95_ms/p99_ms/memory_peak_mb - regenerate it with -UpdateBaseline'
} else {
  Skip-Check 'R05' 'no usable baseline'
}

# ---------------------------------------------------------------- C: the CI barrier (release only)

if (-not $Release) {
  Skip-Check 'C01' 'protection payload is a release check; pass -Release -ProtectionJson <saved gh api payload> to run it'
} else {
  $protPath = Resolve-Under $rootFull $ProtectionJson
  $prot = $null
  if ($null -ne $protPath) { $prot = Read-JsonFile $protPath }
  $contexts = New-Object 'System.Collections.Generic.List[string]'
  $checksObj = Get-Prop $prot 'required_status_checks'
  if ($null -ne $checksObj) {
    $ctx = Get-Prop $checksObj 'contexts'
    if ($null -ne $ctx) { foreach ($c in @($ctx)) { $contexts.Add([string]$c) } }
    $checksArr = Get-Prop $checksObj 'checks'
    if ($null -ne $checksArr) { foreach ($c in @($checksArr)) { $contexts.Add([string](Get-Prop $c 'context')) } }
  }
  $hasContext = $contexts.Contains($script:CiContext)
  Check 'C01' $hasContext `
    ("branch protection requires the status check '{0}'" -f $script:CiContext) `
    ("branch protection does not require '{0}' (found: {1}) - an advisory job is a dashboard, not a gate; run: gh api repos/OWNER/REPO/branches/main/protection | Out-File ci/protection.json" -f $script:CiContext, (($contexts | Sort-Object -Unique) -join ', '))
}

# ---------------------------------------------------------------- release requires every check to run

if ($Release -and ($script:SkipCount -gt 0)) {
  Check 'G01' $false '' ("release mode has {0} skipped check(s) - every check must run for a release, see the SKIP lines above" -f $script:SkipCount)
}

# ---------------------------------------------------------------- summary

$total = $script:PassCount + $script:FailCount + $script:SkipCount
$verdict = 'FAIL'
if ($script:FailCount -eq 0) { $verdict = 'PASS' }

if (-not $Json) {
  Write-Host ''
  Write-Host ("CHECKS {0} | PASS {1} | FAIL {2} | SKIP {3}" -f $total, $script:PassCount, $script:FailCount, $script:SkipCount) -ForegroundColor $(if ($script:FailCount -eq 0) { 'Green' } else { 'Red' })
  if ($script:FailCount -gt 0) {
    Write-Host ("FAILED: {0}" -f ($script:FailIds -join ', ')) -ForegroundColor Red
    Write-Host 'The build is not shippable. Fix the named checks; do not edit a check to match the capture.' -ForegroundColor Red
  }
}

# ---------------------------------------------------------------- generated human record

$reportPath = $null
if (-not [string]::IsNullOrWhiteSpace($WriteReport)) {
  $reportTarget = Resolve-Under $rootFull $WriteReport
  if ($null -eq $reportTarget) { $reportTarget = Join-Path $rootFull $WriteReport }
  $lines = New-Object 'System.Collections.Generic.List[string]'
  $lines.Add('# Quality gate record - ' + $buildId)
  $lines.Add('')
  $lines.Add('> Generated by `scripts/game-quality-gate.ps1`. Do not hand-edit: the capture record and the')
  $lines.Add('> canonical table are the sources of truth. Threshold table:')
  $lines.Add('> `dsh-skill-game-quality-gate/references/THRESHOLDS.md` (v' + [string](Get-Prop $canonical 'version') + ').')
  $lines.Add('')
  $lines.Add('| Fact | Value |')
  $lines.Add('|---|---|')
  $lines.Add(("| capture | `{0}` |" -f $Capture))
  $lines.Add(("| build | {0} at {1} |" -f $buildId, $commit))
  $lines.Add(("| platform / hardware | {0} / {1} |" -f $platform, $hardware))
  $lines.Add(("| scene | {0} (seed {1}) |" -f $sceneId, $sceneSeed))
  $lines.Add(("| window / samples | {0} s / {1} |" -f $windowS, $sampleCount))
  $lines.Add(("| profile | {0} |" -f $profileId))
  $lines.Add('')
  $lines.Add('| Metric | Measured | Ceiling | Result |')
  $lines.Add('|---|---|---|---|')
  $lines.Add(("| frame p50 | {0:N2} ms | {1:N2} ms | {2} |" -f $p50, $p50Ceil, $(if ($c50Ok) { 'PASS' } else { 'FAIL' })))
  $lines.Add(("| frame p95 | {0:N2} ms | {1:N2} ms | {2} |" -f $p95, $p95Ceil, $(if ($c95Ok) { 'PASS' } else { 'FAIL' })))
  $lines.Add(("| frame p99 | {0:N2} ms | {1:N2} ms | {2} |" -f $p99, $p99Ceil, $(if ($c99Ok) { 'PASS' } else { 'FAIL' })))
  $lines.Add(("| peak memory | {0} MB | {1} MB | {2} |" -f $memPeak, $memCeil, $(if ($memOk) { 'PASS' } else { 'FAIL' })))
  $lines.Add(("| build size | {0:N2} MB | {1:N2} MB | {2} |" -f $sizeMb, $sizeCeil, $(if ($sizeOk) { 'PASS' } else { 'FAIL' })))
  $lines.Add(("| load to interactive | {0} ms | {1} ms | {2} |" -f $loadMs, $loadCeil, $(if ($loadOk) { 'PASS' } else { 'FAIL' })))
  $lines.Add('')
  $lines.Add(("Verdict: **{0}** - CHECKS {1} | PASS {2} | FAIL {3} | SKIP {4}" -f $verdict, $total, $script:PassCount, $script:FailCount, $script:SkipCount))
  if ($script:FailIds.Count -gt 0) {
    $lines.Add('')
    $lines.Add('Failing checks: ' + ($script:FailIds -join ', '))
  }
  Write-TextFile $reportTarget ($lines -join "`r`n")
  $reportPath = $reportTarget
}

# ---------------------------------------------------------------- baseline write (only on a pass)

$baselineWritten = $null
if ($UpdateBaseline) {
  if ($verdict -eq 'PASS') {
    $baseTarget = Resolve-Under $rootFull $Baseline
    if ($null -eq $baseTarget) { $baseTarget = Join-Path $rootFull $Baseline }
    $baselineDoc = [pscustomobject]@{
      schema      = 'game-quality-gate/baseline@1'
      owner       = 'game-quality-gate'
      result      = 'pass'
      build       = [pscustomobject]@{ id = $buildId; platform = $platform; hardware = $hardware }
      metrics     = [pscustomobject]@{
        p50_ms          = [math]::Round($p50, 2)
        p95_ms          = [math]::Round($p95, 2)
        p99_ms          = [math]::Round($p99, 2)
        memory_peak_mb  = $memPeak
        load_ms         = $loadMs
        build_size_mb   = $sizeMb
      }
      captured_at = $capturedAt
    }
    Write-TextFile $baseTarget ($baselineDoc | ConvertTo-Json -Depth 5)
    $baselineWritten = $baseTarget
  } else {
    if (-not $Json) { Write-Host 'baseline not written: the run failed.' -ForegroundColor Red }
  }
}

# ---------------------------------------------------------------- machine output

if ($Json) {
  $out = [pscustomobject]@{
    gate        = 'game-quality-gate'
    version     = [string](Get-Prop $canonical 'version')
    release     = [bool]$Release
    root        = $rootFull
    capture     = $capturePath
    profile     = $profileId
    verdict     = $verdict
    checks      = [pscustomobject]@{ total = $total; pass = $script:PassCount; fail = $script:FailCount; skip = $script:SkipCount }
    fail_ids    = $script:FailIds.ToArray()
    computed    = [pscustomobject]@{ p50_ms = $(if ($null -eq $p50) { $null } else { [math]::Round($p50, 3) }); p95_ms = $(if ($null -eq $p95) { $null } else { [math]::Round($p95, 3) }); p99_ms = $(if ($null -eq $p99) { $null } else { [math]::Round($p99, 3) }) }
    ceilings    = [pscustomobject]@{ p50_ms = $p50Ceil; p95_ms = $p95Ceil; p99_ms = $p99Ceil; memory_mb = $memCeil; build_size_mb = $sizeCeil; load_ms = $loadCeil }
    report_path = $reportPath
    baseline_path = $baselineWritten
    findings    = $script:Findings.ToArray()
  }
  $out | ConvertTo-Json -Depth 8
}

if ($script:FailCount -gt 0) { exit 1 }
exit 0
