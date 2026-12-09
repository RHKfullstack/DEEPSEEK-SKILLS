#!/usr/bin/env pwsh
<#
  check-client-2d.ps1 - Class B gate for the game-client-2d skill.

  What it proves: the seven client artifacts exist, parse, carry the right schema tag, hold real
  values (no TODO), name an owner for every threshold they did not invent, are internally
  consistent (arithmetic, windows, rectangle geometry, graph reachability), agree with each other
  (buffer proof vs declared buffer vs frame budget; state clips vs atlas regions), and that the two
  engine defaults this domain actually ships do not appear unwaived in the source tree.

  What it does not prove, and never will: that the game feels good, that the art reads, or that the
  frame actually fits. Frame time and golden screenshots belong to game-quality-gate Phase 1-3.

  Usage:
    pwsh -File scripts/check-client-2d.ps1 -ClientDir <path to the dir holding frame-budget.json>
  Opt-out of the source scan: -NoScan

  Exit: 0 all checks passed | 1 at least one check failed | 2 usage error (client dir missing)
#>
[CmdletBinding()]
param(
  [string]$ClientDir = "client",
  [string]$SourceDir = "",
  [switch]$NoScan
)

$ErrorActionPreference = "Stop"

$script:PassCount = 0
$script:FailCount = 0
$script:SkipCount = 0
$script:FailIds = New-Object System.Collections.Generic.List[string]

function Out-Line {
  param([string]$Tag, [string]$Id, [string]$Message, [string]$Color)
  Write-Host ("[{0}] {1} {2}" -f $Tag.PadRight(4), $Id.PadRight(4), $Message) -ForegroundColor $Color
}

function Check {
  param([string]$Id, [bool]$Ok, [string]$OkMessage, [string]$FailMessage)
  if ($Ok) {
    $script:PassCount++
    Out-Line "PASS" $Id $OkMessage "DarkGray"
  } else {
    $script:FailCount++
    $script:FailIds.Add($Id)
    Out-Line "FAIL" $Id $FailMessage "Red"
  }
}

function Skip {
  param([string]$Id, [string]$Message)
  $script:SkipCount++
  Out-Line "SKIP" $Id $Message "DarkYellow"
}

# ---------------------------------------------------------------- helpers

function Is-Num {
  param($v)
  if ($null -eq $v) { return $false }
  if ($v -is [bool]) { return $false }
  if ($v -is [char]) { return $false }
  return ($v -is [System.ValueType])
}

function Is-Int {
  param($v)
  if (-not (Is-Num $v)) { return $false }
  return ([double]$v -eq [math]::Floor([double]$v))
}

function Num {
  param($v)
  if (Is-Num $v) { return [double]$v }
  return $null
}

function NonEmptyStr {
  param($v)
  return (($v -is [string]) -and -not [string]::IsNullOrWhiteSpace($v))
}

function As-Array {
  param($v)
  # the leading comma stops PowerShell from enumerating the array on return, which would flatten
  # an array-of-windows ([[3,4]]) into its scalars and silently pass malformed frame data
  if ($null -eq $v) { return ,@() }
  if ($v -is [System.Array]) { return ,$v }
  return ,@($v)
}

function Prop {
  param($obj, [string]$name)
  # the leading comma is load-bearing: a bare `return $array` lets the pipeline enumerate it,
  # flattening [[3,4]] into 3,4 and hiding malformed frame data behind a passing check
  if ($null -eq $obj) { return $null }
  if ($obj -is [System.Management.Automation.PSCustomObject]) {
    $p = $obj.PSObject.Properties[$name]
    if ($null -ne $p) { return ,$p.Value }
  }
  if ($obj -is [System.Collections.IDictionary]) {
    if ($obj.Contains($name)) { return ,$obj[$name] }
  }
  return $null
}

function Deep {
  param($obj, [string]$path)
  $cur = $obj
  foreach ($seg in $path.Split(".")) {
    $cur = Prop $cur $seg
    if ($null -eq $cur) { return $null }
  }
  return ,$cur
}

function Find-Placeholder {
  param($Node, [string]$Path)
  $found = New-Object System.Collections.Generic.List[string]
  if ($null -eq $Node) { return ,$found.ToArray() }
  if ($Node -is [string]) {
    if ($Node -match '(?i)^\s*(todo|tbd|fixme|unknown|n/?a|xxx|placeholder)\b') { $found.Add("$Path='$Node'") }
    return ,$found.ToArray()
  }
  if ($Node -is [System.Management.Automation.PSCustomObject]) {
    foreach ($p in $Node.PSObject.Properties) {
      foreach ($f in (Find-Placeholder $p.Value "$Path.$($p.Name)")) { $found.Add($f) }
    }
    return ,$found.ToArray()
  }
  if (($Node -is [System.Collections.IEnumerable]) -and -not ($Node -is [string])) {
    $i = 0
    foreach ($item in $Node) {
      foreach ($f in (Find-Placeholder $item "$Path[$i]")) { $found.Add($f) }
      $i++
    }
    return ,$found.ToArray()
  }
  return ,$found.ToArray()
}

function Load-Json {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    return @{ ok = $false; doc = $null; err = "missing file: $Path" }
  }
  try {
    $raw = Get-Content -LiteralPath $Path -Raw -Encoding UTF8
    $doc = $raw | ConvertFrom-Json -ErrorAction Stop
    return @{ ok = $true; doc = $doc; err = $null }
  } catch {
    return @{ ok = $false; doc = $null; err = "does not parse: $($_.Exception.Message)" }
  }
}

function Window-Range {
  param($w)
  # a window is a 2-element array [start, end] inclusive, in action frames
  $a = As-Array $w
  if ($a.Count -ne 2) { return $null }
  if (-not (Is-Int $a[0]) -or -not (Is-Int $a[1])) { return $null }
  if ([double]$a[0] -gt [double]$a[1]) { return $null }
  return @{ start = [double]$a[0]; end = [double]$a[1] }
}

function Resolve-Rel {
  param([string]$Root, [string]$Rel)
  if (-not (NonEmptyStr $Rel)) { return $null }
  $candidate = Join-Path $Root $Rel
  if (Test-Path -LiteralPath $candidate) { return (Resolve-Path -LiteralPath $candidate).Path }
  return $null
}

function Get-RelPath {
  param([string]$BaseDir, [string]$FullPath)
  # [System.IO.Path]::GetRelativePath does not exist on .NET Framework (Windows PowerShell 5.1)
  $b = $BaseDir.TrimEnd([char[]]@('\', '/'))
  $f = $FullPath.Replace('/', '\')
  if ($f.StartsWith($b, [System.StringComparison]::OrdinalIgnoreCase)) {
    return $f.Substring($b.Length).TrimStart([char[]]@('\', '/')).Replace('\', '/')
  }
  return $FullPath.Replace('\', '/')
}

# ---------------------------------------------------------------- setup

if (-not (Test-Path -LiteralPath $ClientDir -PathType Container)) {
  Write-Host "usage error: client dir not found: $ClientDir" -ForegroundColor Red
  Write-Host "  the dir must contain frame-budget.json, anim/, render/, input/, tilemap/"
  exit 2
}
$root = (Resolve-Path -LiteralPath $ClientDir).Path
Write-Host ""
Write-Host "check-client-2d  client-dir: $root" -ForegroundColor Cyan
Write-Host ""

# ---------------------------------------------------------------- A: artifacts exist and parse

$artifacts = [ordered]@{
  budget = @{ Path = "frame-budget.json"; Label = "frame budget"; Tag = "game-client-2d/frame-budget@1" }
  anim   = @{ Path = "anim/state-machine.json"; Label = "animation state machine"; Tag = "game-client-2d/anim-state-machine@1" }
  atlas  = @{ Path = "render/atlas.json"; Label = "atlas manifest"; Tag = "game-client-2d/atlas@1" }
  camera = @{ Path = "render/camera.json"; Label = "camera constants"; Tag = "game-client-2d/camera@1" }
  input  = @{ Path = "input/input-map.json"; Label = "input map"; Tag = "game-client-2d/input@1" }
  proof  = @{ Path = "input/buffer-proof.json"; Label = "buffered-input proof"; Tag = "game-client-2d/buffer-proof@1" }
  tile   = @{ Path = "tilemap/map-meta.json"; Label = "tilemap metadata"; Tag = "game-client-2d/tilemap@1" }
}

$ids = [ordered]@{ budget = "A01"; anim = "A02"; atlas = "A03"; camera = "A04"; input = "A05"; proof = "A06"; tile = "A07" }
$D = @{}
$badLoad = @()
foreach ($k in $artifacts.Keys) {
  $meta = $artifacts[$k]
  $full = Join-Path $root $meta.Path
  $res = Load-Json $full
  $D[$k] = $res.doc
  Check $ids[$k] $res.ok ("{0} present and parses ({1})" -f $meta.Path, $meta.Label) ("{0} {1}" -f $meta.Path, $res.err)
  if (-not $res.ok) { $badLoad += $meta.Path }
}

if ($badLoad.Count -gt 0) {
  Write-Host ""
  Write-Host "STOP: artifacts missing or unparsable - the remaining checks would only restate that." -ForegroundColor Red
  Write-Host ("CHECKS {0} | PASS {1} | FAIL {2} | SKIP {3}" -f ($script:PassCount + $script:FailCount + $script:SkipCount), $script:PassCount, $script:FailCount, $script:SkipCount)
  Write-Host ("FAILED: {0}" -f ($script:FailIds -join ", "))
  exit 1
}

$tagOffenders = @()
foreach ($k in $artifacts.Keys) {
  $tag = Prop $D[$k] "schema"
  if ($tag -ne $artifacts[$k].Tag) { $tagOffenders += ("{0}={1}" -f $artifacts[$k].Path, $tag) }
}
Check "A08" ($tagOffenders.Count -eq 0) "all seven artifacts carry their expected schema tag" ("schema tag wrong or missing: " + ($tagOffenders -join "; "))

$budget = $D["budget"]; $anim = $D["anim"]; $atlas = $D["atlas"]
$camera = $D["camera"]; $inputMap = $D["input"]; $proof = $D["proof"]; $tile = $D["tile"]

# ---------------------------------------------------------------- F: frame budget

$fps = Num (Deep $budget "target.fps")
$totalMs = Num (Deep $budget "target.total_ms")

Check "F01" ((NonEmptyStr (Deep $budget "build.id")) -and (NonEmptyStr (Deep $budget "build.commit")) -and (NonEmptyStr (Deep $budget "build.hardware")) -and ((Deep $budget "build.packaged") -eq $true)) `
  "build id, commit, hardware named and the build is packaged" `
  "build.id / build.commit / build.hardware must be non-empty and build.packaged must be true (an editor measurement is not shipped performance)"

$fpsOk = ((Is-Int (Deep $budget "target.fps")) -and ($null -ne $fps) -and ($fps -gt 0))
$totalOk = ($null -ne $totalMs -and $totalMs -gt 0)
Check "F02" ($fpsOk -and $totalOk) ("target fps {0}, total budget {1} ms" -f $fps, $totalMs) "target.fps must be a positive integer and target.total_ms a positive number"

$arithOk = $false
if ($fpsOk -and $totalOk) { $arithOk = ($totalMs -le ((1000.0 / $fps) + 0.000001)) }
Check "F03" $arithOk ("total_ms {0} <= one frame at {1} fps ({2:N4} ms)" -f $totalMs, $fps, (1000.0 / [math]::Max($fps, 1))) "total_ms is larger than one frame at the declared fps - the budget cannot be spent twice"

$ownerOk = ((Deep $budget "target.threshold_source.owner") -eq "game-quality-gate")
$srcRef = Resolve-Rel $root ([string](Deep $budget "target.threshold_source.ref"))
Check "F04" ($ownerOk -and ($null -ne $srcRef)) ("threshold owned by game-quality-gate, ref resolves: {0}" -f (Deep $budget "target.threshold_source.ref")) ("target.threshold_source must name owner 'game-quality-gate' and a ref that exists on disk (got owner='{0}', ref='{1}')" -f (Deep $budget "target.threshold_source.owner"), (Deep $budget "target.threshold_source.ref"))

$meas = Deep $budget "target.measurement"
$measArt = Resolve-Rel $root ([string](Prop $meas "artifact"))
$measOk = ((NonEmptyStr (Prop $meas "method")) -and ($null -ne $measArt) -and (NonEmptyStr (Prop $meas "scene")) -and (Is-Int (Prop $meas "capture_window_s")) -and ((Num (Prop $meas "capture_window_s")) -gt 0))
Check "F05" $measOk ("measurement: method named, artifact present, scene '{0}', {1} s window" -f (Prop $meas "scene"), (Prop $meas "capture_window_s")) ("target.measurement needs method, an artifact path that exists, a named scene and an integer capture_window_s > 0 (artifact='{0}')" -f (Prop $meas "artifact"))

$alloc = As-Array (Prop $budget "allocation")
$allowedStages = @("update", "physics", "render_submit", "audio", "gc", "other")
$stageNames = @()
$stageDup = $false
foreach ($row in $alloc) {
  $s = [string](Prop $row "stage")
  if ($stageNames -contains $s) { $stageDup = $true }
  $stageNames += $s
}
$stageBad = @($stageNames | Where-Object { $allowedStages -notcontains $_ })
Check "F06" (($alloc.Count -ge 1) -and -not $stageDup -and ($stageBad.Count -eq 0)) ("allocation covers {0} stages: {1}" -f $alloc.Count, ($stageNames -join ", ")) ("allocation rows must be unique and staged in {0} (got {1})" -f ($allowedStages -join "|"), ($stageNames -join ", "))

$allocMs = 0.0
$allocOk = $true
$measMs = 0.0
$measOk2 = $true
foreach ($row in $alloc) {
  $m = Num (Prop $row "ms")
  if ($null -eq $m -or $m -lt 0) { $allocOk = $false } else { $allocMs += $m }
  $mm = Num (Prop $row "measured_ms")
  if ($null -eq $mm -or $mm -lt 0) { $measOk2 = $false } else { $measMs += $mm }
}
Check "F07" $allocOk ("every stage has an allocated ms (sum {0:N2} ms)" -f $allocMs) "every allocation row needs a numeric ms >= 0"
Check "F08" $measOk2 ("every stage has a measured ms (sum {0:N2} ms)" -f $measMs) "every allocation row needs a numeric measured_ms - 'measured not assumed' is a field, not a promise"
$f09Ok = $allocOk -and $totalOk -and ($allocMs -le ($totalMs + 0.000001))
$f09Msg = if ($allocOk -and $totalOk) { "allocated {0:N2} ms of {1:N2} ms" -f $allocMs, $totalMs } elseif (-not $allocOk) { "an allocation row has no numeric ms" } else { "total_ms is not a number" }
$f09Bad = if (-not $allocOk) { "an allocation row has no numeric ms - the split is incomplete, so it cannot be compared to the frame" } elseif ($totalOk) { "allocated {0:N2} ms exceeds the {1:N2} ms total - the split does not fit the frame" -f $allocMs, $totalMs } else { "total_ms is not a number, so the allocation cannot be checked" }
Check "F09" $f09Ok $f09Msg $f09Bad

$f10Ok = $measOk2 -and $totalOk -and ($measMs -le ($totalMs + 0.000001))
$f10Msg = if ($measOk2 -and $totalOk) { "measured {0:N2} ms of {1:N2} ms" -f $measMs, $totalMs } elseif (-not $measOk2) { "a stage has no measured_ms - the profile does not cover the frame" } else { "total_ms is not a number" }
$f10Bad = if (-not $measOk2) { "a stage has no numeric measured_ms - 'measured not assumed' is a field, and this one is empty" } elseif ($totalOk) { "the measured stage times sum to {0:N2} ms, over the {1:N2} ms frame" -f $measMs, $totalMs } else { "total_ms is not a number, so the measurement cannot be compared to it" }
Check "F10" $f10Ok $f10Msg $f10Bad

$ph = Find-Placeholder $budget "budget"
Check "F11" ($ph.Count -eq 0) "no TODO/unknown left in the frame budget" ("unresolved placeholder(s): " + ($ph -join "; "))

# ---------------------------------------------------------------- S: animation state machine

$frameUnit = Prop $anim "frame_unit"
$srate = Num (Prop $anim "sample_rate")
Check "S01" (($frameUnit -in @("frames", "ms")) -and ($frameUnit -ne "frames" -or (Is-Int (Prop $anim "sample_rate")) -and $srate -gt 0)) ("frame data counted in {0} (sample_rate {1})" -f $frameUnit, $srate) "frame_unit must be 'frames' or 'ms'; when 'frames', sample_rate must be a positive integer - a frame number with no rate is not a duration"

$states = As-Array (Prop $anim "states")
$stateNames = @()
foreach ($s in $states) { $stateNames += [string](Prop $s "name") }
$initial = [string](Prop $anim "initial")
$hasInitial = ($stateNames -contains $initial)
$uniqueStates = (($stateNames | Select-Object -Unique).Count -eq $stateNames.Count)
Check "S02" (($states.Count -ge 1) -and $hasInitial -and $uniqueStates) ("{0} states, initial '{1}', names unique" -f $states.Count, $initial) ("initial state '{0}' must name a declared state and every state name must be unique" -f $initial)

$termFlagOk = $true
foreach ($s in $states) {
  if (-not (NonEmptyStr (Prop $s "name"))) { $termFlagOk = $false }
  if (-not ((Prop $s "terminal") -is [bool])) { $termFlagOk = $false }
}
Check "S03" $termFlagOk "every state has a name and an explicit boolean terminal flag" "each state needs a non-empty name and terminal: true|false - an implied terminal is how a state machine grows a dead end"

$trans = As-Array (Prop $anim "transitions")
$outByState = @{}
foreach ($n in $stateNames) { $outByState[$n] = New-Object System.Collections.Generic.List[object] }
foreach ($t in $trans) {
  $from = [string](Prop $t "from")
  if ($outByState.ContainsKey($from)) { $outByState[$from].Add($t) }
}

$noExit = @()
foreach ($s in $states) {
  $n = [string](Prop $s "name")
  $isTerm = ((Prop $s "terminal") -eq $true)
  $count = 0
  if ($outByState.ContainsKey($n)) { $count = $outByState[$n].Count }
  if (-not $isTerm -and $count -eq 0) { $noExit += $n }
}
Check "S04" ($noExit.Count -eq 0) "every non-terminal state has at least one outbound transition" ("dead-end state(s), the freeze bug: " + ($noExit -join ", "))

$termExits = @()
foreach ($s in $states) {
  if ((Prop $s "terminal") -eq $true) {
    $n = [string](Prop $s "name")
    if ($outByState.ContainsKey($n) -and $outByState[$n].Count -gt 0) { $termExits += $n }
  }
}
Check "S05" ($termExits.Count -eq 0) "terminal states have no outbound transitions" ("terminal state(s) also declare exits: " + ($termExits -join ", "))

$kinds = @("input", "condition", "timer", "clip_event", "cancel")
$transBad = @()
foreach ($t in $trans) {
  $from = [string](Prop $t "from"); $to = [string](Prop $t "to")
  if (($stateNames -notcontains $from) -or ($stateNames -notcontains $to)) { $transBad += ("{0}->{1} names an undeclared state" -f $from, $to); continue }
  if (-not (NonEmptyStr (Prop $t "trigger"))) { $transBad += ("{0}->{1} has no trigger" -f $from, $to) }
  if (-not (NonEmptyStr (Prop $t "exit_condition"))) { $transBad += ("{0}->{1} has no exit_condition" -f $from, $to) }
  if ($kinds -notcontains [string](Prop $t "kind")) { $transBad += ("{0}->{1} kind '{2}' not in {3}" -f $from, $to, (Prop $t "kind"), ($kinds -join "|")) }
}
Check "S06" ($transBad.Count -eq 0) ("{0} transitions: endpoints declared, trigger and exit_condition written, kind classified" -f $trans.Count) ("transition defect(s): " + (($transBad | Select-Object -First 6) -join "; "))

$reach = @{}
if ($hasInitial) {
  $queue = New-Object System.Collections.Queue
  $reach[$initial] = $true
  $queue.Enqueue($initial)
  while ($queue.Count -gt 0) {
    $cur = [string]$queue.Dequeue()
    foreach ($t in $trans) {
      if ([string](Prop $t "from") -eq $cur) {
        $to = [string](Prop $t "to")
        if (-not $reach.ContainsKey($to)) { $reach[$to] = $true; $queue.Enqueue($to) }
      }
    }
  }
}
$unreachable = @($stateNames | Where-Object { $stateNames -contains $_ -and -not $reach.ContainsKey($_) })
Check "S07" ($unreachable.Count -eq 0) "every state is reachable from the initial state" ("unreachable state(s) - declared, drawn, never entered: " + ($unreachable -join ", "))

$clipOnlyNoTimeout = @()
foreach ($s in $states) {
  if ((Prop $s "terminal") -eq $true) { continue }
  $n = [string](Prop $s "name")
  $outs = @()
  if ($outByState.ContainsKey($n)) { $outs = $outByState[$n].ToArray() }
  $nonClip = @($outs | Where-Object { [string](Prop $_ "kind") -ne "clip_event" })
  if ($nonClip.Count -eq 0) {
    $tf = Prop $s "timeout_frames"
    if (-not (Is-Int $tf) -or (Num $tf) -lt 1) { $clipOnlyNoTimeout += $n }
  }
}
Check "S08" ($clipOnlyNoTimeout.Count -eq 0) "no state exits only on a clip-end signal (every one has a frame-bounded fallback)" ("clip-only exit(s) with no timeout_frames: " + ($clipOnlyNoTimeout -join ", ") + " - a missing clip freezes the player here")

$regions = As-Array (Prop $atlas "regions")
$regionNames = @()
foreach ($r in $regions) { $regionNames += [string](Prop $r "name") }
$badClips = @()
foreach ($s in $states) {
  $clip = Prop $s "clip"
  if ($null -eq $clip) { continue }
  if ($regionNames -notcontains [string]$clip) { $badClips += ("{0}:{1}" -f (Prop $s "name"), $clip) }
}
Check "S09" ($badClips.Count -eq 0) ("every state clip resolves to an atlas region ({0} regions)" -f $regionNames.Count) ("clip(s) with no atlas region: " + ($badClips -join ", "))

$actions = As-Array (Prop $anim "actions")
$actNames = @()
$actBad = @()
foreach ($a in $actions) {
  $n = [string](Prop $a "name")
  $actNames += $n
  foreach ($k in @("startup", "active", "recovery")) {
    if (-not (Is-Int (Prop $a $k)) -or (Num (Prop $a $k)) -lt 0) { $actBad += ("{0}.{1} must be an integer >= 0" -f $n, $k) }
  }
  $su = Num (Prop $a "startup"); $ac = Num (Prop $a "active"); $rc = Num (Prop $a "recovery")
  if ($null -ne $su -and $null -ne $ac -and $null -ne $rc) {
    if (($ac + $rc) -le 0) { $actBad += ("{0} has active+recovery = 0 (a no-op action)" -f $n) }
  }
}
$uniqueActs = (($actNames | Select-Object -Unique).Count -eq $actNames.Count)
Check "S10" (($actBad.Count -eq 0) -and $uniqueActs -and $actNames.Count -ge 1) ("{0} actions with integer startup/active/recovery frame counts" -f $actions.Count) (("action defect(s): " + ($actBad -join "; ")) + $(if (-not $uniqueActs) { " duplicate action names" } else { "" }))

$hbBad = @()
foreach ($a in $actions) {
  $n = [string](Prop $a "name")
  $su = Num (Prop $a "startup"); $ac = Num (Prop $a "active")
  $hb = As-Array (Prop $a "hitbox_frames")
  $hbList = @()
  if ($hb.Count -eq 2 -and (Is-Int $hb[0]) -and (Is-Int $hb[1]) -and $null -ne $su -and $null -ne $ac) {
    $hbList = @([double]$hb[0], [double]$hb[1])
    if ($ac -le 0) { $hbBad += ("{0} has a hitbox but zero active frames" -f $n) }
    elseif (($hbList[0] -lt $su) -or ($hbList[1] -gt ($su + $ac - 1)) -or ($hbList[0] -gt $hbList[1])) {
      $hbBad += ("{0} hitbox [{1},{2}] outside the active window [{3},{4}]" -f $n, $hbList[0], $hbList[1], $su, ($su + $ac - 1))
    }
  } elseif ($hb.Count -ne 0) {
    $hbBad += ("{0} hitbox_frames must be [] or [start,end]" -f $n)
  }
}
Check "S11" ($hbBad.Count -eq 0) "every hitbox window falls inside its action's active frames" (($hbBad | Select-Object -First 6) -join "; ")

$boxBad = @()
foreach ($a in $actions) {
  $n = [string](Prop $a "name")
  $su = Num (Prop $a "startup"); $ac = Num (Prop $a "active"); $rc = Num (Prop $a "recovery")
  if ($null -eq $su -or $null -eq $ac -or $null -eq $rc) { continue }
  $last = $su + $ac + $rc - 1
  $hurt = Window-Range (Prop $a "hurtbox_frames")
  $hit = As-Array (Prop $a "hitbox_frames")
  $inv = As-Array (Prop $a "invuln_frames")
  if ($null -ne $hurt) {
    if ($hurt.start -lt 0 -or $hurt.end -gt $last) { $boxBad += ("{0} hurtbox [{1},{2}] outside [0,{3}]" -f $n, $hurt.start, $hurt.end, $last) }
  } elseif ($hurt.Count -ne 0) { $boxBad += ("{0} hurtbox_frames malformed" -f $n) }
  foreach ($iv in $inv) {
    $wr = Window-Range $iv
    if ($null -eq $wr) { $boxBad += ("{0} invuln window malformed" -f $n); continue }
    if ($wr.start -lt 0 -or $wr.end -gt $last) { $boxBad += ("{0} invuln [{1},{2}] outside [0,{3}]" -f $n, $wr.start, $wr.end, $last) }
  }
  if ($hit.Count -gt 0 -and ($hurt.Count -eq 0) -and ($inv.Count -eq 0)) {
    $boxBad += ("{0} has a hitbox and no declared hurtbox or invuln window" -f $n)
  }
}
Check "S12" ($boxBad.Count -eq 0) "hurtbox and invuln windows stay inside the action, and every hitter states what it exposes" (($boxBad | Select-Object -First 6) -join "; ")

$cancelBad = @()
foreach ($a in $actions) {
  $n = [string](Prop $a "name")
  $c = Prop $a "cancel"
  if ($null -eq $c) { $cancelBad += ("{0} has no cancel block (recovery cancellation is a decision, not an omission)" -f $n); continue }
  $rc = Prop $c "recovery_cancellable"
  if (-not ($rc -is [bool])) { $cancelBad += ("{0}.cancel.recovery_cancellable must be true|false" -f $n); continue }
  $wins = As-Array (Prop $c "windows")
  if ((-not $rc) -and $wins.Count -gt 0) { $cancelBad += ("{0} says recovery is not cancellable but declares cancel windows" -f $n) }
  $su = Num (Prop $a "startup"); $ac = Num (Prop $a "active"); $rr = Num (Prop $a "recovery")
  if ($null -ne $su -and $null -ne $ac -and $null -ne $rr) {
    $last = $su + $ac + $rr - 1
    foreach ($w in $wins) {
      $wr = Window-Range $w
      if ($null -eq $wr) { $cancelBad += ("{0} cancel window malformed" -f $n); continue }
      if ($wr.start -lt 0 -or $wr.end -gt $last) { $cancelBad += ("{0} cancel window [{1},{2}] outside [0,{3}]" -f $n, $wr.start, $wr.end, $last) }
    }
  }
}
Check "S13" ($cancelBad.Count -eq 0) "every action records whether recovery is cancellable, and its cancel windows stay in range" (($cancelBad | Select-Object -First 6) -join "; ")

$ph = Find-Placeholder $anim "anim"
Check "S14" ($ph.Count -eq 0) "no TODO/unknown left in the state machine" ("unresolved placeholder(s): " + ($ph -join "; "))

# ---------------------------------------------------------------- T: atlas and integer scale

$pixelArt = Prop $atlas "pixel_art"
$iw = Deep $atlas "internal.width"; $ih = Deep $atlas "internal.height"
$tw = Deep $atlas "target.width"; $th = Deep $atlas "target.height"
Check "T01" ((($pixelArt -is [bool])) -and (Is-Int $iw) -and (Num $iw) -gt 0 -and (Is-Int $ih) -and (Num $ih) -gt 0 -and (Is-Int $tw) -and (Num $tw) -gt 0 -and (Is-Int $th) -and (Num $th) -gt 0) `
  ("internal {0}x{1}, target {2}x{3}, pixel_art {4}" -f $iw, $ih, $tw, $th, $pixelArt) `
  "pixel_art must be true|false and internal/target width and height positive integers"

$scaleMode = [string](Deep $atlas "scale.mode")
$modeOk = ($scaleMode -in @("integer", "fractional", "nearest", "bilinear"))
Check "T02" ((-not $pixelArt) -or ($scaleMode -eq "integer")) ("scale mode '{0}'" -f $scaleMode) ("pixel art with scale.mode '{0}' - non-integer scaling on pixel art is the shimmer bug" -f $scaleMode)

$dimsOk = (Is-Int $iw) -and (Is-Int $ih) -and (Is-Int $tw) -and (Is-Int $th) -and (Num $iw) -gt 0 -and (Num $ih) -gt 0
$factorMsg = ""
if (-not $pixelArt) {
  $factorOk = $true
  $factorMsg = "not pixel art - integer factor not required"
} elseif ($scaleMode -ne "integer") {
  $factorOk = $false
  $factorMsg = "pixel art with scale.mode '$scaleMode' - integer scaling is not declared"
} elseif (-not $dimsOk) {
  $factorOk = $false
  $factorMsg = "internal/target dimensions are missing or not integers - the factor cannot be computed"
} else {
  $wExact = (($tw % $iw) -eq 0)
  $hExact = (($th % $ih) -eq 0)
  $declared = Num (Deep $atlas "scale.factor")
  $fx = if ($wExact) { $tw / $iw } else { $null }
  $fy = if ($hExact) { $th / $ih } else { $null }
  $factorOk = ($null -ne $declared) -and $wExact -and $hExact -and ([math]::Abs($declared - $fx) -lt 0.000001) -and ([math]::Abs($fx - $fy) -lt 0.000001)
  $factorMsg = "target/internal = {0}:{1}; scale.factor {2}" -f $fx, $fy, $declared
}
Check "T03" $factorOk $factorMsg "target/internal must be a whole number on both axes and equal to scale.factor - otherwise 'integer scaling' is a claim, not a setting"

$pages = As-Array (Prop $atlas "pages")
$pageIds = @()
$materials = @()
$pageBad = @()
foreach ($p in $pages) {
  $id = [string](Prop $p "id")
  $pageIds += $id
  $mat = [string](Prop $p "material")
  if (NonEmptyStr $mat) { $materials += $mat } else { $pageBad += ("page {0} has no material" -f $id) }
  $sz = As-Array (Prop $p "size")
  if ($sz.Count -ne 2 -or -not (Is-Int $sz[0]) -or -not (Is-Int $sz[1]) -or (Num $sz[0]) -le 0 -or (Num $sz[1]) -le 0) { $pageBad += ("page {0} size must be [w,h] positive integers" -f $id) }
}
$uniquePages = (($pageIds | Select-Object -Unique).Count -eq $pageIds.Count)
Check "T04" (($pages.Count -ge 1) -and $uniquePages -and $pageBad.Count -eq 0) ("{0} atlas pages, each with size and material" -f $pages.Count) (("page defect(s): " + ($pageBad -join "; ")) + $(if (-not $uniquePages) { " duplicate page ids" } else { "" }))

$distinctMat = ($materials | Select-Object -Unique)
$declaredBreaks = Num (Prop $atlas "material_breaks")
Check "T05" (($null -ne $declaredBreaks) -and (Is-Int $declaredBreaks) -and ($declaredBreaks -eq $distinctMat.Count)) ("material_breaks {0} matches {1} distinct materials across {2} pages (the draw-submission number, not a wish)" -f $declaredBreaks, $distinctMat.Count, $pages.Count) ("material_breaks is {0} but the pages name {1} distinct materials" -f $declaredBreaks, $distinctMat.Count)

$regBad = @()
$boxes = @{}
foreach ($r in $regions) {
  $n = [string](Prop $r "name")
  $pg = [string](Prop $r "page")
  if ($pageIds -notcontains $pg) { $regBad += ("{0} on unknown page {1}" -f $n, $pg); continue }
  $x = Num (Prop $r "x"); $y = Num (Prop $r "y"); $w = Num (Prop $r "w"); $h = Num (Prop $r "h")
  if ($null -eq $x -or $null -eq $y -or $null -eq $w -or $null -eq $h -or $w -le 0 -or $h -le 0 -or $x -lt 0 -or $y -lt 0) {
    $regBad += ("{0} needs numeric x,y >= 0 and w,h > 0" -f $n); continue
  }
  $pageObj = $pages | Where-Object { [string](Prop $_ "id") -eq $pg } | Select-Object -First 1
  $sz = As-Array (Prop $pageObj "size")
  if ((Is-Int $sz[0]) -and (Is-Int $sz[1])) {
    if (($x + $w) -gt (Num $sz[0]) -or ($y + $h) -gt (Num $sz[1])) { $regBad += ("{0} box exceeds page {1} {2}x{3}" -f $n, $pg, $sz[0], $sz[1]) }
  }
  if (-not $boxes.ContainsKey($pg)) { $boxes[$pg] = New-Object System.Collections.Generic.List[object] }
  $boxes[$pg].Add(@{ name = $n; x = $x; y = $y; w = $w; h = $h })
}
$uniqueRegions = (($regionNames | Select-Object -Unique).Count -eq $regionNames.Count)
Check "T06" (($regions.Count -ge 1) -and $uniqueRegions -and $regBad.Count -eq 0) ("{0} regions, unique names, every box inside its page" -f $regions.Count) (("region defect(s): " + ($regBad -join "; ")) + $(if (-not $uniqueRegions) { " duplicate region names" } else { "" }))

$overlaps = @()
foreach ($pg in $boxes.Keys) {
  $list = $boxes[$pg].ToArray()
  for ($i = 0; $i -lt $list.Count; $i++) {
    for ($j = $i + 1; $j -lt $list.Count; $j++) {
      $a = $list[$i]; $b = $list[$j]
      $hit = ($a.x -lt ($b.x + $b.w)) -and ($b.x -lt ($a.x + $a.w)) -and ($a.y -lt ($b.y + $b.h)) -and ($b.y -lt ($a.y + $a.h))
      if ($hit) { $overlaps += ("{0} overlaps {1} on page {2}" -f $a.name, $b.name, $pg) }
    }
  }
}
Check "T07" ($overlaps.Count -eq 0) "no two atlas regions overlap on the same page" ("overlapping region(s), one sprite bleeding into another: " + (($overlaps | Select-Object -First 6) -join "; "))

$ph = Find-Placeholder $atlas "atlas"
Check "T08" ($ph.Count -eq 0) "no TODO/unknown left in the atlas manifest" ("unresolved placeholder(s): " + ($ph -join "; "))

# ---------------------------------------------------------------- M: camera constants

$dz = Deep $camera "follow.deadzone_px"
Check "M01" ((Num (Prop $dz "x")) -gt 0 -and (Num (Prop $dz "y")) -gt 0) ("deadzone {0}x{1} px" -f (Prop $dz "x"), (Prop $dz "y")) "follow.deadzone_px must be two positive numbers - a camera with no deadzone is 'attached to the player'"

$la = Deep $camera "follow.lookahead"
Check "M02" ((Num (Prop $la "max_px")) -gt 0 -and (Num (Prop $la "time_ms")) -gt 0) ("lookahead {0} px over {1} ms" -f (Prop $la "max_px"), (Prop $la "time_ms")) "follow.lookahead needs max_px > 0 and time_ms > 0 - 'look-ahead' without a bound is a camera that outruns the player"

$sm = Deep $camera "follow.smoothing"
$smMode = [string](Prop $sm "mode")
$smModes = @("none", "lerp", "exponential", "critically_damped", "spring")
$smValueOk = $true
if ($smMode -eq "none") { $smValueOk = $true }
elseif ($smMode -eq "lerp") { $smValueOk = ((Num (Prop $sm "factor")) -gt 0) -and ((Num (Prop $sm "factor")) -le 1) }
else { $smValueOk = (Num (Prop $sm "halflife_ms")) -gt 0 }
Check "M03" (($smModes -contains $smMode) -and $smValueOk) ("smoothing {0} (halflife {1} ms)" -f $smMode, (Prop $sm "halflife_ms")) ("smoothing.mode must be one of {0} and carry its own value (lerp: factor 0-1; exponential/critically_damped/spring: halflife_ms > 0)" -f ($smModes -join "|"))

Check "M04" (NonEmptyStr (Deep $camera "bounds.mode")) ("bounds mode '{0}'" -f (Deep $camera "bounds.mode")) "bounds.mode must be declared (level_clamp | world_clamp | custom) - an unclamped camera shows the void"

Check "M05" ((Deep $camera "shake.respects_reduced_motion") -eq $true) "shake respects the user's reduced-motion setting" "shake.respects_reduced_motion must be true"

$pixelSnapOk = ((-not $pixelArt) -or ((Deep $camera "follow.pixel_snap") -eq $true))
Check "M06" $pixelSnapOk ("pixel_snap {0} for pixel_art {1}" -f (Deep $camera "follow.pixel_snap"), $pixelArt) "pixel_art is true but the camera does not snap to the pixel grid - every edge shimmers"

$sortMode = [string](Deep $camera "sort.mode")
$tieBreak = Deep $camera "sort.tie_break"
Check "M07" ((NonEmptyStr $sortMode) -and (($sortMode -ne "y_sort") -or (NonEmptyStr $tieBreak))) ("sort '{0}' with tie-break '{1}'" -f $sortMode, $tieBreak) "sort.mode must be declared; y_sort needs an explicit tie_break for two sprites at the same y"

$ph = Find-Placeholder $camera "camera"
Check "M08" ($ph.Count -eq 0) "no TODO/unknown left in the camera constants" ("unresolved placeholder(s): " + ($ph -join "; "))

# ---------------------------------------------------------------- I: input map

$poll = Deep $inputMap "poll"
$pollLoc = Resolve-Rel $root ([string](Prop $poll "location"))
Check "I01" (((Prop $poll "mode") -eq "per_frame") -and ($null -ne $pollLoc)) ("input polled once per frame in {0}" -f (Prop $poll "location")) ("poll.mode must be 'per_frame' and poll.location must be a file that exists (got '{0}')" -f (Prop $poll "location"))

Check "I02" ((Prop $inputMap "rebindable") -eq $true) "actions are rebindable through the input map" "rebindable must be true - a shipped 2D client without rebinding fails certification on every platform"

$actionsIn = As-Array (Prop $inputMap "actions")
$actInNames = @()
$actInBad = @()
foreach ($a in $actionsIn) {
  $n = [string](Prop $a "name")
  $actInNames += $n
  $cls = [string](Prop $a "class")
  if ($cls -notin @("edge", "axis", "hold")) { $actInBad += ("{0} class '{1}' not edge|axis|hold" -f $n, $cls) }
  $bind = As-Array (Prop $a "bindings")
  $named = @($bind | Where-Object { NonEmptyStr ([string]$_) })
  if ($named.Count -lt 1) { $actInBad += ("{0} has no named binding" -f $n) }
  if (-not (Is-Int (Prop $a "buffer_ms"))) { $actInBad += ("{0} buffer_ms must be an integer" -f $n) }
}
$uniqueActsIn = (($actInNames | Select-Object -Unique).Count -eq $actInNames.Count)
Check "I03" (($actionsIn.Count -ge 1) -and $uniqueActsIn -and $actInBad.Count -eq 0) ("{0} actions, classified and bound by name" -f $actionsIn.Count) (($actInBad | Select-Object -First 6) -join "; ")

$edgeNoBuffer = @()
foreach ($a in $actionsIn) {
  if ([string](Prop $a "class") -eq "edge") {
    $b = Num (Prop $a "buffer_ms")
    if ($null -eq $b -or $b -le 0) { $edgeNoBuffer += [string](Prop $a "name") }
  }
}
Check "I04" ($edgeNoBuffer.Count -eq 0) "every edge action declares a positive buffer window" ("edge action(s) with buffer_ms <= 0, the dropped-input bug: " + ($edgeNoBuffer -join ", "))

$scanCfg = Prop $inputMap "scan"
$scanRoots = As-Array (Prop $scanCfg "roots")
$scanExts = As-Array (Prop $scanCfg "extensions")
Check "I05" (($scanRoots.Count -ge 1) -and ($scanExts.Count -ge 1)) ("source scan configured: roots {0}, extensions {1}" -f ($scanRoots -join ", "), ($scanExts -join " ")) "input.scan.roots and input.scan.extensions must each name at least one entry - the scan has to know where the code is"

$ph = Find-Placeholder $inputMap "input"
Check "I06" ($ph.Count -eq 0) "no TODO/unknown left in the input map" ("unresolved placeholder(s): " + ($ph -join "; "))

# ---------------------------------------------------------------- B: buffered-input proof

$proofAction = [string](Prop $proof "action")
$actObj = $actionsIn | Where-Object { [string](Prop $_ "name") -eq $proofAction } | Select-Object -First 1
$isEdge = ($null -ne $actObj) -and ([string](Prop $actObj "class") -eq "edge")
Check "B01" ($isEdge) ("proof covers edge action '{0}'" -f $proofAction) ("buffer-proof.action '{0}' must be an edge action declared in input-map.json" -f $proofAction)

$replayPath = Resolve-Rel $root ([string](Prop $proof "replay"))
Check "B02" ($null -ne $replayPath) ("replay log present: {0}" -f (Prop $proof "replay")) ("buffer-proof.replay must be a recorded input log that exists (got '{0}')" -f (Prop $proof "replay"))

$pf = Num (Prop $proof "press_frame"); $lf = Num (Prop $proof "land_frame"); $af = Num (Prop $proof "activate_frame")
$framesOk = ((Is-Int (Prop $proof "press_frame")) -and (Is-Int (Prop $proof "land_frame")) -and (Is-Int (Prop $proof "activate_frame")) -and ($null -ne $pf) -and ($null -ne $lf) -and ($null -ne $af) -and ($pf -lt $lf) -and ($af -ge $lf) -and ($af -gt $pf))
Check "B03" $framesOk ("press {0}, land {1}, fired {2} - pressed before landing, fired after" -f $pf, $lf, $af) "press/land/activate must be integers with press < land and activate >= land: the claim is a frame sequence, not an adjective"

$windowOk = $false
$windowMsg = ""
$fms = Num (Prop $proof "frame_ms")
$bufferMs = if ($null -ne $actObj) { Num (Prop $actObj "buffer_ms") } else { $null }
if ($framesOk -and $null -ne $fms -and $fms -gt 0 -and $null -ne $bufferMs) {
  $windowFrames = [math]::Ceiling($bufferMs / $fms)
  $pressGap = $lf - $pf
  $fireGap = $af - $pf
  $windowOk = ($pressGap -le $windowFrames) -and ($fireGap -le $windowFrames)
  $windowMsg = "press {0} frame(s) before landing; fired {1} frame(s) after press; window {2} frames ({3} ms / {4} ms)" -f $pressGap, $fireGap, $windowFrames, $bufferMs, $fms
} else {
  $windowMsg = "cannot compute the window: frame_ms or the action buffer_ms is missing"
}
Check "B04" $windowOk $windowMsg ("the press/activate gap exceeds the declared buffer window - either the buffer is not implemented or the proof is from a different build ({0})" -f $windowMsg)

$fmsOk = $false
if ($null -ne $fms -and $fms -gt 0 -and $null -ne $fps -and $fps -gt 0) {
  $expected = 1000.0 / $fps
  $fmsOk = ([math]::Abs($fms - $expected) -le (0.02 * $expected))
}
Check "B05" $fmsOk ("frame_ms {0} agrees with frame-budget fps {1}" -f $fms, $fps) ("frame_ms {0} disagrees with {1} fps - one of the two numbers is from a different build" -f $fms, $fps)

$ph = Find-Placeholder $proof "proof"
Check "B06" ($ph.Count -eq 0) "no TODO/unknown left in the buffered-input proof" ("unresolved placeholder(s): " + ($ph -join "; "))

# ---------------------------------------------------------------- L: tilemap, collision, streaming

$tileSz = As-Array (Deep $tile "tile.size")
$origin = [string](Deep $tile "tile.origin")
$mapOrigin = As-Array (Deep $tile "tile.map_origin_px")
$tileOk = ($tileSz.Count -eq 2) -and (Is-Int $tileSz[0]) -and (Is-Int $tileSz[1]) -and (Num $tileSz[0]) -gt 0 -and (Num $tileSz[1]) -gt 0
$alignOk = $false
if ($tileOk -and $mapOrigin.Count -eq 2 -and (Is-Int $mapOrigin[0]) -and (Is-Int $mapOrigin[1])) {
  $alignOk = (((Num $mapOrigin[0]) % (Num $tileSz[0])) -eq 0) -and (((Num $mapOrigin[1]) % (Num $tileSz[1])) -eq 0)
}
Check "L01" ($tileOk -and $alignOk -and ($origin -in @("top_left", "center", "bottom_left", "bottom_center"))) ("tile {0}x{1}, origin {2}, map origin {3} (grid-aligned)" -f $tileSz[0], $tileSz[1], $origin, ($mapOrigin -join ",")) ("tile size must be positive integers, origin declared, and tile.map_origin_px divisible by the tile size - this is the half-tile offset that becomes a rewrite")

$layers = As-Array (Prop $tile "layers")
$layerNames = @()
$layerBad = @()
$visualLayers = @()
foreach ($l in $layers) {
  $n = [string](Prop $l "name")
  $k = [string](Prop $l "kind")
  $layerNames += $n
  if ($k -eq "visual") { $visualLayers += $n }
  if ($k -notin @("visual", "collision", "decoration", "foreground")) { $layerBad += ("{0} kind '{1}'" -f $n, $k) }
}
Check "L02" (($layers.Count -ge 2) -and $layerBad.Count -eq 0) ("{0} layers: {1}" -f $layers.Count, ($layerNames -join ", ")) (($layerBad -join "; ") + " - every layer needs a kind in visual|collision|decoration|foreground")

$colLayer = [string](Deep $tile "collision.layer")
$colSource = [string](Deep $tile "collision.source")
$colFrom = [string](Deep $tile "collision.derived_from")
$layerKinds = @{}
foreach ($l in $layers) { $layerKinds[[string](Prop $l "name")] = [string](Prop $l "kind") }
$colLayerOk = ($layerKinds.ContainsKey($colLayer)) -and ($layerKinds[$colLayer] -eq "collision")
$derivedFromVisual = $false
$derivedHit = ""
foreach ($v in $visualLayers) {
  if ($colFrom -eq $v -or $colFrom -like "*$v*") { $derivedFromVisual = $true; $derivedHit = $v }
}
$colReasons = @()
if (-not ($layerKinds.ContainsKey($colLayer))) { $colReasons += ("collision.layer '{0}' is not a declared layer" -f $colLayer) }
elseif ($layerKinds[$colLayer] -ne "collision") { $colReasons += ("collision.layer '{0}' has kind '{1}', not 'collision'" -f $colLayer, $layerKinds[$colLayer]) }
if (-not (NonEmptyStr $colFrom)) { $colReasons += "collision.derived_from is empty" }
if ($derivedFromVisual) { $colReasons += ("collision.derived_from names the visual layer '{0}' - collision is being read off the artwork" -f $derivedHit) }
if ($colSource -notin @("tile_properties", "separate_layer", "shapes_only")) { $colReasons += ("collision.source '{0}' is not tile_properties|separate_layer|shapes_only" -f $colSource) }
Check "L03" ($colReasons.Count -eq 0) ("collision from {0}, layer '{1}', derived from '{2}'" -f $colSource, $colLayer, $colFrom) (($colReasons -join "; ") + $(if ($derivedFromVisual) { "" } else { " (visual layer(s): " + ($visualLayers -join ", ") + ")" }))

$shapes = Prop $tile "shapes"
$shapeBad = @()
$shapeCount = 0
if ($null -ne $shapes) {
  foreach ($p in $shapes.PSObject.Properties) {
    $shapeCount++
    $v = [string]$p.Value
    if ($v -notin @("aabb", "capsule", "circle", "polygon")) { $shapeBad += ("{0}:'{1}'" -f $p.Name, $v) }
  }
}
Check "L04" (($shapeCount -ge 1) -and ($shapeBad.Count -eq 0)) ("{0} entity classes collided by design ({1})" -f $shapeCount, (($shapes.PSObject.Properties.Name) -join ", ")) (($shapeBad -join "; ") + " - a shape must be aabb|capsule|circle|polygon; a sprite-shaped collider is a bug generator, and no shape at all means the collider came from the art")

$st = Prop $tile "streaming"
$loadR = Num (Prop $st "load_radius"); $unloadR = Num (Prop $st "unload_radius")
$chunkTiles = As-Array (Prop $st "chunk_tiles")
$streamOk = ((Is-Int (Prop $st "load_radius")) -and (Is-Int (Prop $st "unload_radius")) -and $null -ne $loadR -and $null -ne $unloadR -and $loadR -ge 1 -and $unloadR -gt $loadR -and $chunkTiles.Count -eq 2 -and (Is-Int $chunkTiles[0]) -and (Is-Int $chunkTiles[1]))
Check "L05" $streamOk ("chunks {0} tiles, load radius {1}, unload radius {2} (hysteresis)" -f ($chunkTiles -join "x"), $loadR, $unloadR) ("load_radius must be an integer >= 1 and unload_radius greater than it - equal radii thrash the chunk loader every frame at the edge")

$resident = 0
if ($null -ne $loadR -and $loadR -ge 1) { $resident = [math]::Pow(2 * $loadR + 1, 2) }
$declaredResident = Num (Prop $st "chunks_resident")
$memPer = Num (Prop $st "mem_kb_per_chunk")
$ceiling = Num (Prop $st "mem_ceiling_kb")
$residentOk = ($null -ne $declaredResident) -and ([math]::Abs($declaredResident - $resident) -lt 0.000001)
$memOk = ($null -ne $memPer) -and ($memPer -gt 0) -and ($null -ne $ceiling) -and (($resident * $memPer) -le $ceiling)
Check "L06" ($residentOk -and $memOk) ("{0} resident chunks x {1} KB = {2} KB, ceiling {3} KB" -f $resident, $memPer, ($resident * $memPer), $ceiling) ("chunks_resident must equal (2*load_radius+1)^2 = {0} and resident memory ({1} KB) must fit the declared ceiling ({2} KB)" -f $resident, ($resident * $memPer), $ceiling)

$ceilOwnerOk = ((Deep $tile "streaming.ceiling_source.owner") -eq "game-quality-gate")
$ceilRef = Resolve-Rel $root ([string](Deep $tile "streaming.ceiling_source.ref"))
Check "L07" ($ceilOwnerOk -and ($null -ne $ceilRef)) ("memory ceiling owned by game-quality-gate, ref resolves: {0}" -f (Deep $tile "streaming.ceiling_source.ref")) "streaming.ceiling_source must name owner 'game-quality-gate' and a ref that exists - the ceiling is the quality gate's number, not a local guess"

$tp = Prop $tile "tile_properties"
$tpOk = ($null -ne $tp) -and ($null -ne (Prop $tp "one_way")) -and ($null -ne (Prop $tp "slope"))
Check "L08" $tpOk "one-way and slope behaviour declared as tile properties" "tile_properties.one_way and .slope must both be present as arrays ([] is a valid answer) - special-cased slope code paths are how a tilemap grows two collision systems"

$ph = Find-Placeholder $tile "tile"
Check "L09" ($ph.Count -eq 0) "no TODO/unknown left in the tilemap metadata" ("unresolved placeholder(s): " + ($ph -join "; "))

# ---------------------------------------------------------------- X: source scan for the two shipped defaults

if ($NoScan) {
  Skip "X01" "source scan disabled by -NoScan"
  Skip "X02" "source scan disabled by -NoScan"
  Skip "X03" "source scan disabled by -NoScan"
  Skip "X04" "source scan disabled by -NoScan"
} else {
  $rawKeyPatterns = @(
    '\bKEY_[A-Z0-9_]+\b',
    '\bKeyCode\.[A-Za-z]',
    '\bInput\.GetKey',
    '\bevent\.keyCode\b',
    '\bis_key_pressed\s*\(',
    '\bInputEventKey\b',
    '\bpygame\.K_[a-z0-9]'
  )
  $animPatterns = @(
    '\banimation_finished\b',
    '\bIsAnimationFinished\b',
    '\bon_anim_end\b',
    '\bAnimatorStateInfo\b',
    '\bis_playing\(\)\s*==\s*false',
    '\b(anim|animation|mixer|animator)\.finished\b',
    '\.addEventListener\(\s*[''"]finished[''"]'
  )

  $scanDirs = @()
  if (NonEmptyStr $SourceDir) {
    if (Test-Path -LiteralPath $SourceDir -PathType Container) { $scanDirs += (Resolve-Path -LiteralPath $SourceDir).Path }
  } else {
    foreach ($r in $scanRoots) {
      $p = Join-Path $root ([string]$r)
      if (Test-Path -LiteralPath $p -PathType Container) { $scanDirs += (Resolve-Path -LiteralPath $p).Path }
    }
  }

  if ($scanDirs.Count -eq 0) {
    Skip "X01" "no source dir found (roots: $($scanRoots -join ', ')) - nothing to scan"
    Skip "X02" "source scan had no input"
    Skip "X03" "source scan had no input"
    Skip "X04" "source scan had no input"
  } else {
    $exts = @()
    foreach ($e in $scanExts) { $exts += ([string]$e).ToLowerInvariant() }
    $files = @()
    foreach ($d in $scanDirs) {
      $files += Get-ChildItem -LiteralPath $d -Recurse -File | Where-Object { $exts -contains $_.Extension.ToLowerInvariant() }
    }
    Check "X01" ($files.Count -ge 1) ("scanned {0} source file(s) under {1}" -f $files.Count, ($scanDirs -join ", ")) ("no file matched extensions {0} under {1} - the scan is pointed at the wrong tree" -f ($exts -join " "), ($scanDirs -join ", "))

    $waiverList = @()
    foreach ($w in (As-Array (Prop $scanCfg "waivers"))) { $waiverList += $w }
    foreach ($w in (As-Array (Prop $anim "scan_waivers"))) { $waiverList += $w }

    $keyHits = @()
    $animHits = @()
    foreach ($f in $files) {
      $rel = Get-RelPath $root $f.FullName
      $lineNo = 0
      foreach ($line in (Get-Content -LiteralPath $f.FullName -Encoding UTF8)) {
        $lineNo++
        $t = $line.Trim()
        if ($t.StartsWith("#") -or $t.StartsWith("//") -or $t.StartsWith("*") -or $t.StartsWith("--") -or $t.StartsWith("/*")) { continue }
        foreach ($pat in $rawKeyPatterns) {
          if ($line -match $pat) { $keyHits += @{ file = $rel; line = $lineNo; text = $t }; break }
        }
        foreach ($pat in $animPatterns) {
          if ($line -match $pat) { $animHits += @{ file = $rel; line = $lineNo; text = $t }; break }
        }
      }
    }

    $keyUnwaived = @()
    $animUnwaived = @()
    $usedWaivers = @()
    foreach ($h in $keyHits) {
      $match = $waiverList | Where-Object { ([string](Prop $_ "file")).Replace('\', '/') -eq $h.file -and (Num (Prop $_ "line")) -eq $h.line }
      if ($null -eq $match) { $keyUnwaived += ("{0}:{1} {2}" -f $h.file, $h.line, $h.text) } else { $usedWaivers += ("{0}:{1}" -f $h.file, $h.line) }
    }
    foreach ($h in $animHits) {
      $match = $waiverList | Where-Object { ([string](Prop $_ "file")).Replace('\', '/') -eq $h.file -and (Num (Prop $_ "line")) -eq $h.line }
      if ($null -eq $match) { $animUnwaived += ("{0}:{1} {2}" -f $h.file, $h.line, $h.text) } else { $usedWaivers += ("{0}:{1}" -f $h.file, $h.line) }
    }

    Check "X02" ($keyUnwaived.Count -eq 0) ("no unwaived raw key read in gameplay code ({0} hit(s), all waived)" -f $keyHits.Count) ("raw key read(s) outside the input map - gameplay must not know a key name: " + (($keyUnwaived | Select-Object -First 5) -join " | "))

    Check "X03" ($animHits.Count -eq 0 -or $animUnwaived.Count -eq 0) ("no unwaived logic gated on an animation-finished signal ({0} hit(s), all waived)" -f $animHits.Count) ("logic waiting on an animation signal - a missing clip freezes this state: " + (($animUnwaived | Select-Object -First 5) -join " | "))

    $stale = @()
    foreach ($w in $waiverList) {
      $f = ([string](Prop $w "file")).Replace('\', '/')
      $ln = Num (Prop $w "line")
      if ($null -eq $ln -or -not (NonEmptyStr (Prop $w "reason"))) { $stale += ("{0}:{1} has no reason" -f $f, $ln); continue }
      $key = "{0}:{1}" -f $f, $ln
      if ($usedWaivers -notcontains $key) { $stale += ("{0} matches no hit any more" -f $key) }
    }
    Check "X04" ($stale.Count -eq 0) ("{0} waiver(s), each matching a current hit and carrying a reason" -f $waiverList.Count) ("stale or unexplained waiver(s): " + (($stale | Select-Object -First 5) -join "; "))
  }
}

# ---------------------------------------------------------------- summary

$total = $script:PassCount + $script:FailCount + $script:SkipCount
Write-Host ""
Write-Host ("CHECKS {0} | PASS {1} | FAIL {2} | SKIP {3}" -f $total, $script:PassCount, $script:FailCount, $script:SkipCount) -ForegroundColor $(if ($script:FailCount -eq 0) { "Green" } else { "Red" })
if ($script:FailCount -gt 0) {
  Write-Host ("FAILED: {0}" -f ($script:FailIds -join ", ")) -ForegroundColor Red
  Write-Host "The artifacts are not ready. Fix the named checks; do not edit a check to match the artifact." -ForegroundColor Red
  exit 1
}
Write-Host "All client artifacts pass. Feel, art and the actual frame time are graded by a person and by game-quality-gate." -ForegroundColor Green
exit 0
