#requires -Version 5.1
<#
  check-render-profile.ps1 - Class B artifact gate for the game-client-3d skill.

  Validates a render profile (render/profile.json, schema render-profile/v1) and exits:
    0  every check passed
    1  at least one check failed
    2  usage error, file missing, or JSON unparseable

  What this proves: the record is complete, internally consistent, taken on a packaged build
  with a named counter, inside the limits it declares, and it does not restate the frame-time
  threshold owned by game-quality-gate Phase 1.

  What this cannot prove: that the numbers are true. That evidence is the frame capture named
  in target.counterSource. A profile that passes here and cites no capture is still an
  unverified claim. This script validates the record, never the render.

  ASCII-only on purpose; no PS7-only syntax, so it runs under Windows PowerShell 5.1 as well.
#>
[CmdletBinding()]
param(
  [string]$Path = ''
)

$ErrorActionPreference = 'Stop'

$script:Checks   = 0
$script:Failures = 0
$script:FailIds  = @()

$script:PlaceholderPattern = '(?i)(\btodo\b|\btbd\b|\btba\b|\bunknown\b|\bn/?a\b|\bxxx\b|\?\?\?|fill[ _-]?me|placeholder|^\s*\?\s*$)'
$script:FrameKeyPattern   = '(?i)^(frame_?time(_?ms)?|frame_?ms|frame_?rate|fps|target_?fps|ms_?per_?frame|frame_?budget(_?ms)?|total_?ms|frame_?total(_?ms)?)$'
$script:BasisBlocklist    = @('default', 'skill table', "skill's table", 'industry standard', 'rule of thumb', 'unverified', 'guess')
$script:Metrics           = @('drawCalls', 'triangles', 'textureMemoryMB', 'shadowCastingLights')
$script:AxisSet           = @('-Z', '+Z', '-X', '+X', '-Y', '+Y')
$script:StrategySet       = @('baked', 'realtime', 'hybrid')

function Check {
  param([string]$Id, $Ok, [string]$Detail)
  $script:Checks++
  if ($Ok -eq $true) {
    Write-Output ("PASS  {0,-3} {1}" -f $Id, $Detail)
  } else {
    $script:Failures++
    $script:FailIds += $Id
    Write-Output ("FAIL  {0,-3} {1}" -f $Id, $Detail)
  }
}

function Get-Prop {
  param($Obj, [string]$Name)
  if ($null -eq $Obj) { return $null }
  if ($Obj -is [string]) { return $null }
  if ($Obj -is [System.Collections.IEnumerable]) { return $null }
  $p = $Obj.PSObject.Properties[$Name]
  if ($null -eq $p) { return $null }
  return $p.Value
}

function As-Array {
  param($Value)
  if ($null -eq $Value) { return ,@() }
  if ($Value -is [string]) { return ,@($Value) }
  if ($Value -is [System.Collections.IEnumerable]) { return ,@($Value) }
  return ,@($Value)
}

function Test-Text {
  param($Value)
  if ($null -eq $Value) { return $false }
  if ($Value -isnot [string]) { return $false }
  if (($Value.Trim()) -eq '') { return $false }
  if ($Value.Trim().Length -lt 2) { return $false }
  return $true
}

function Test-Num {
  param($Value)
  if ($null -eq $Value) { return $false }
  if ($Value -is [bool]) { return $false }
  if ($Value -is [string]) { return $false }
  return ($Value -is [int] -or $Value -is [long] -or $Value -is [double] -or $Value -is [decimal] -or $Value -is [single])
}

# Both walks accumulate into a list, never into a returned array: returning an array from a
# recursive PowerShell function unrolls it, and the shapes get lost.
$script:AllStrings = New-Object System.Collections.ArrayList
$script:FrameHits  = New-Object System.Collections.ArrayList

function Add-AllStrings {
  param($Node)
  if ($null -eq $Node) { return }
  if ($Node -is [string]) { [void]$script:AllStrings.Add($Node); return }
  if ($Node -is [System.Collections.IEnumerable]) {
    foreach ($item in $Node) { Add-AllStrings $item }
    return
  }
  foreach ($p in $Node.PSObject.Properties) {
    [void]$script:AllStrings.Add($p.Name)
    Add-AllStrings $p.Value
  }
}

function Add-FrameKeyHits {
  param($Node, [string]$Trail)
  if ($null -eq $Node) { return }
  if ($Node -is [string]) { return }
  if ($Node -is [System.Collections.IEnumerable]) {
    $i = 0
    foreach ($item in $Node) {
      Add-FrameKeyHits $item ("{0}[{1}]" -f $Trail, $i)
      $i++
    }
    return
  }
  foreach ($p in $Node.PSObject.Properties) {
    if ($Trail -eq '') { $t = $p.Name } else { $t = "{0}.{1}" -f $Trail, $p.Name }
    if ($p.Name -match $script:FrameKeyPattern) { [void]$script:FrameHits.Add($t) }
    Add-FrameKeyHits $p.Value $t
  }
}

# ---------------------------------------------------------------- load

Write-Output ("PSVERSION  {0}" -f $PSVersionTable.PSVersion.ToString())

if ($Path -eq '') {
  Write-Output 'USAGE      check-render-profile.ps1 -Path <render/profile.json>'
  exit 2
}

if (-not (Test-Path -LiteralPath $Path)) {
  Write-Output ("FAIL  A0   file not found: {0}" -f $Path)
  exit 2
}

$resolved = (Resolve-Path -LiteralPath $Path).Path
Write-Output ("PROFILE    {0}" -f $resolved)

try {
  $raw = Get-Content -LiteralPath $resolved -Raw -Encoding UTF8
  $doc = $raw | ConvertFrom-Json
}
catch {
  Write-Output ("FAIL  A1   not valid JSON: {0}" -f $_.Exception.Message)
  exit 2
}

if ($doc -is [string] -or $doc -is [System.Collections.IEnumerable]) {
  Write-Output 'FAIL  A1   top level is not a JSON object'
  exit 2
}

Check 'A1' $true 'file parses as a JSON object'

# ---------------------------------------------------------------- A: artifact identity

$schema = Get-Prop $doc 'schema'
Check 'A2' (($schema -eq 'render-profile/v1')) ("schema is render-profile/v1 (found: {0})" -f $schema)

Add-AllStrings $doc
$hits = @($script:AllStrings | Where-Object { $_ -match $script:PlaceholderPattern })
if ($hits.Count -eq 0) {
  Check 'A3' $true 'no TODO / unknown / placeholder token anywhere'
} else {
  Check 'A3' $false ("placeholder token(s) present: {0}" -f (($hits | Select-Object -First 4) -join ' | '))
}

# ---------------------------------------------------------------- B: measurement provenance

$slice = Get-Prop $doc 'slice'
Check 'B1' (Test-Text $slice) ("slice names the measured scene (found: {0})" -f $slice)

$captured = Get-Prop $doc 'captured'
Check 'B2' (($captured -is [string]) -and ($captured -match '^\d{4}-\d{2}-\d{2}')) ("captured is an ISO-8601 date (found: {0})" -f $captured)

$target = Get-Prop $doc 'target'
$build  = Get-Prop $target 'build'
Check 'B3' (($build -eq 'packaged')) ("target.build is 'packaged' (found: {0}) - editor numbers are not shipped numbers; the frame-time threshold itself is game-quality-gate Phase 1" -f $build)

$hardware = Get-Prop $target 'hardware'
Check 'B4' (Test-Text $hardware) ("target.hardware names the machine measured (found: {0})" -f $hardware)

$res = Get-Prop $target 'resolution'
$rw  = Get-Prop $res 'width'
$rh  = Get-Prop $res 'height'
$resOk = (Test-Num $rw) -and (Test-Num $rh) -and ([double]$rw -gt 0) -and ([double]$rh -gt 0)
Check 'B5' $resOk ("target.resolution present - a triangle count with no framebuffer is not a measurement (found: {0}x{1})" -f $rw, $rh)

$counter = Get-Prop $target 'counterSource'
Check 'B6' (Test-Text $counter) ("target.counterSource names the tool and panel behind the counters (found: {0})" -f $counter)

# ---------------------------------------------------------------- C: budget arithmetic

$budget = Get-Prop $doc 'budget'
$budgetOk = $true
$missNum = @()
foreach ($m in $script:Metrics) {
  $entry = Get-Prop $budget $m
  $lim = Get-Prop $entry 'limit'
  $mea = Get-Prop $entry 'measured'
  if (-not (Test-Num $lim)) { $budgetOk = $false; $missNum += ("{0}.limit" -f $m) }
  if (-not (Test-Num $mea)) { $budgetOk = $false; $missNum += ("{0}.measured" -f $m) }
}
if ($budgetOk) {
  Check 'C1' $true 'all four counters have numeric limit and measured'
} else {
  Check 'C1' $false ("missing or non-numeric: {0}" -f ($missNum -join ', '))
}

$over = @()
if ($budgetOk) {
  foreach ($m in $script:Metrics) {
    $entry = Get-Prop $budget $m
    $lim = [double](Get-Prop $entry 'limit')
    $mea = [double](Get-Prop $entry 'measured')
    if ($mea -gt $lim) { $over += ("{0} measured {1} > limit {2}" -f $m, $mea, $lim) }
  }
}
if ($budgetOk -and (@($over).Count -eq 0)) {
  Check 'C2' $true 'every measured counter is within its declared limit'
} elseif (@($over).Count -gt 0) {
  Check 'C2' $false ("over budget: {0}" -f ($over -join '; '))
} else {
  Check 'C2' $false 'not evaluated - C1 failed'
}

$basisBad = @()
foreach ($m in $script:Metrics) {
  $entry = Get-Prop $budget $m
  $basis = Get-Prop $entry 'budgetBasis'
  if (-not (Test-Text $basis)) {
    $basisBad += ("{0}.budgetBasis is empty" -f $m)
    continue
  }
  foreach ($word in $script:BasisBlocklist) {
    if ($basis.ToLower().Contains($word)) { $basisBad += ("{0}.budgetBasis copies '{1}' - the limit must come from the target" -f $m, $word) }
  }
}
if (@($basisBad).Count -eq 0) {
  Check 'C3' $true 'every limit cites where it came from, not this skill reference table'
} else {
  Check 'C3' $false ((@($basisBad) | Select-Object -First 3) -join '; ')
}

# ---------------------------------------------------------------- D: LOD chain honesty

$lod = As-Array (Get-Prop $doc 'lod')
$lodShapeOk = ($lod.Count -ge 1)
$shapeMsg = @()
if (-not $lodShapeOk) { $shapeMsg += 'lod is empty' }
$assetBad = @()
foreach ($entry in $lod) {
  $asset = Get-Prop $entry 'asset'
  $levels = As-Array (Get-Prop $entry 'levels')
  if (-not (Test-Text $asset)) { $assetBad += 'an entry has no asset path' }
  elseif (-not (($asset.Contains('/')) -or ($asset.Contains('\')) -or ($asset.Contains('.')))) { $assetBad += ("asset is not a path: {0}" -f $asset) }
  if ($levels.Count -lt 2) { $assetBad += ("{0} has fewer than 2 LOD levels" -f $asset); $lodShapeOk = $false }
}
if ($lodShapeOk -and (@($assetBad).Count -eq 0)) {
  Check 'D1' $true ("{0} asset chain(s), each with at least 2 levels" -f $lod.Count)
} else {
  Check 'D1' $false ((@($shapeMsg) + @($assetBad) | Select-Object -First 3) -join '; ')
}

$triBad = @()
foreach ($entry in $lod) {
  $asset = Get-Prop $entry 'asset'
  $levels = As-Array (Get-Prop $entry 'levels')
  $prev = $null
  foreach ($lvl in $levels) {
    $t = Get-Prop $lvl 'tris'
    if (-not (Test-Num $t)) { $triBad += ("{0} level {1} has no numeric tris" -f $asset, (Get-Prop $lvl 'level')); continue }
    $t = [double]$t
    if ($null -ne $prev) {
      if ($t -ge $prev) { $triBad += ("{0} level {1} does not reduce tris ({2} after {3}) - LOD levels that do not decimate are copies" -f $asset, (Get-Prop $lvl 'level'), $t, $prev) }
    }
    $prev = $t
  }
}
if (@($triBad).Count -eq 0) {
  Check 'D2' $true 'triangle count strictly decreases down every LOD chain'
} else {
  Check 'D2' $false ((@($triBad) | Select-Object -First 2) -join '; ')
}

$covBad = @()
foreach ($entry in $lod) {
  $asset = Get-Prop $entry 'asset'
  $levels = As-Array (Get-Prop $entry 'levels')
  $prev = $null
  foreach ($lvl in $levels) {
    $c = Get-Prop $lvl 'screenCoveragePct'
    if (-not (Test-Num $c)) { $covBad += ("{0} level {1} has no screenCoveragePct - a switch distance in metres is a guess" -f $asset, (Get-Prop $lvl 'level')); continue }
    $c = [double]$c
    if (($c -le 0) -or ($c -gt 100)) { $covBad += ("{0} level {1} coverage {2} outside (0,100]" -f $asset, (Get-Prop $lvl 'level'), $c) }
    if (($null -ne $prev) -and ($c -ge $prev)) { $covBad += ("{0} level {1} coverage does not decrease ({2} after {3})" -f $asset, (Get-Prop $lvl 'level'), $c, $prev) }
    $prev = $c
  }
}
if (@($covBad).Count -eq 0) {
  Check 'D3' $true 'screen coverage strictly decreases down every LOD chain'
} else {
  Check 'D3' $false ((@($covBad) | Select-Object -First 2) -join '; ')
}

$l0Bad = @()
foreach ($entry in $lod) {
  $levels = As-Array (Get-Prop $entry 'levels')
  if ($levels.Count -eq 0) { continue }
  $c0 = Get-Prop $levels[0] 'screenCoveragePct'
  $asset = Get-Prop $entry 'asset'
  if (-not (Test-Num $c0)) { $l0Bad += ("{0} level 0 has no coverage" -f $asset) }
  elseif ([double]$c0 -lt 50) { $l0Bad += ("{0} L0 coverage is {1}% - a hero chain that is never drawn large is not a hero chain" -f $asset, $c0) }
}
if (@($l0Bad).Count -eq 0) {
  Check 'D4' $true 'every chain starts at 50% screen coverage or more (this skill invariant)'
} else {
  Check 'D4' $false ((@($l0Bad) | Select-Object -First 2) -join '; ')
}

# ---------------------------------------------------------------- E: physics layers

$physics = Get-Prop $doc 'physics'
$hz = Get-Prop $physics 'fixedHz'
$hzOk = (Test-Num $hz) -and ([double]$hz -ge 30)
Check 'E1' $hzOk ("physics.fixedHz stated and at least 30 (found: {0}) - this skill invariant, independent of render rate" -f $hz)

$layers = As-Array (Get-Prop $physics 'layers')
$layerNames = @()
foreach ($l in $layers) {
  $n = Get-Prop $l 'name'
  if (Test-Text $n) { $layerNames += $n }
}
$e2Ok = ($layers.Count -ge 4) -and ($layerNames.Count -eq $layers.Count)
Check 'E2' $e2Ok ("at least 4 named collision layers (found: {0}) - one default layer is the failure mode" -f $layers.Count)

$matrixBad = @()
$edgeCount = 0
$seen = @{}
foreach ($l in $layers) {
  $n = Get-Prop $l 'name'
  if (-not (Test-Text $n)) { $matrixBad += 'a layer has no name'; continue }
  if ($seen.ContainsKey($n)) { $matrixBad += ("duplicate layer name: {0}" -f $n) }
  $seen[$n] = $true
  $cw = As-Array (Get-Prop $l 'collidesWith')
  if ($cw.Count -eq 0) { $matrixBad += ("{0} collides with nothing - a layer nothing collides with is unread" -f $n) }
  foreach ($other in $cw) {
    if (-not (Test-Text $other)) { $matrixBad += ("{0} has a non-text collidesWith entry" -f $n); continue }
    if ($other -eq $n) { $matrixBad += ("{0} collides with itself" -f $n); continue }
    if (-not ($layerNames -contains $other)) { $matrixBad += ("{0} collides with undeclared layer '{1}'" -f $n, $other); continue }
    $edgeCount++
  }
}
if (@($matrixBad).Count -eq 0) {
  Check 'E3' $true 'no duplicate layer, no self-collision, no dangling layer name'
} else {
  Check 'E3' $false ((@($matrixBad) | Select-Object -First 3) -join '; ')
}

$n2 = $layerNames.Count
$maxEdges = $n2 * ($n2 - 1)
$complete = ($n2 -ge 2) -and ($edgeCount -ge $maxEdges) -and (@($matrixBad).Count -eq 0)
Check 'E4' (-not $complete) ("the matrix is not complete ({0} of {1} possible edges) - a complete matrix is one default layer wearing names" -f $edgeCount, $maxEdges)

$rc = Get-Prop $physics 'raycastBudgetPerFrame'
$rcOk = (Test-Num $rc) -and ([double]$rc -ge 1) -and ([double]$rc -le 64)
Check 'E5' $rcOk ("physics.raycastBudgetPerFrame is 1..64 (found: {0}) - this skill invariant, a stated ceiling" -f $rc)

$maxDist = Get-Prop $physics 'maxRaycastDistance'
$units = Get-Prop $doc 'units'
$near = Get-Prop $units 'cameraNear'
$distOk = (Test-Num $maxDist) -and (Test-Num $near) -and ([double]$maxDist -gt [double]$near)
Check 'E6' $distOk ("physics.maxRaycastDistance is a number greater than cameraNear (found: {0})" -f $maxDist)

# ---------------------------------------------------------------- F: units and import scale

$mpu = Get-Prop $units 'metrePerUnit'
$mpuOk = (Test-Num $mpu) -and ([double]$mpu -eq 1)
Check 'F1' $mpuOk ("units.metrePerUnit is 1 (found: {0}) - one unit is one metre, declared here" -f $mpu)

$scale = Get-Prop $units 'importScale'
$scaleNote = Get-Prop $units 'importScaleNote'
$scaleOk = $false
if ((Test-Num $scale) -and ([double]$scale -eq 1)) { $scaleOk = $true }
elseif ((Test-Num $scale) -and (Test-Text $scaleNote)) { $scaleOk = $true }
Check 'F2' $scaleOk ("units.importScale is 1, or a non-1 scale carries importScaleNote explaining why (scale: {0})" -f $scale)

$feet = Get-Prop $units 'originAtFeet'
Check 'F3' (($feet -eq $true)) ("units.originAtFeet is true (found: {0})" -f $feet)

$axis = Get-Prop $units 'forwardAxis'
Check 'F4' (($script:AxisSet -contains $axis)) ("units.forwardAxis is one of the six signed axes (found: {0})" -f $axis)

$far = Get-Prop $units 'cameraFar'
$camBad = @()
if (-not (Test-Num $near)) { $camBad += 'cameraNear is not a number' }
if (-not (Test-Num $far))  { $camBad += 'cameraFar is not a number' }
if ((@($camBad).Count -eq 0)) {
  if ([double]$near -le 0) { $camBad += 'cameraNear must be positive' }
  if ([double]$far -le [double]$near) { $camBad += 'cameraFar must exceed cameraNear' }
  if (([double]$near -lt 0.05) -and (-not (Test-Text (Get-Prop $units 'nearPlaneJustification')))) {
    $camBad += 'cameraNear below 0.05 needs nearPlaneJustification - a tiny near plane costs depth precision everywhere'
  }
}
if (@($camBad).Count -eq 0) {
  Check 'F5' $true ("camera near/far sane, near {0} far {1}" -f $near, $far)
} else {
  Check 'F5' $false (($camBad -join '; '))
}

# ---------------------------------------------------------------- G: lighting

$lighting = Get-Prop $doc 'lighting'
$strategy = Get-Prop $lighting 'strategy'
Check 'G1' (($script:StrategySet -contains $strategy)) ("lighting.strategy is baked, realtime or hybrid (found: {0}) - 'add a light and see' is not a strategy" -f $strategy)

$casters = As-Array (Get-Prop $lighting 'shadowCasters')
$budgetLights = Get-Prop $budget 'shadowCastingLights'
$budgetMeasured = Get-Prop $budgetLights 'measured'
$casterNamesOk = $true
foreach ($c in $casters) { if (-not (Test-Text $c)) { $casterNamesOk = $false } }
$countOk = (Test-Num $budgetMeasured) -and ([double]$budgetMeasured -eq [double]$casters.Count) -and $casterNamesOk
Check 'G2' $countOk ("lighting.shadowCasters has {0} named entries and the budget says {1} - the two places agree" -f $casters.Count, $budgetMeasured)

# ---------------------------------------------------------------- H: ownership boundary

Add-FrameKeyHits $doc ''
$fk = @($script:FrameHits | Where-Object { $_.Trim() -ne '' })
if ($fk.Count -eq 0) {
  Check 'H1' $true 'no frame-time field anywhere - that threshold belongs to game-quality-gate Phase 1'
} else {
  Check 'H1' $false ("frame-time field(s) present: {0} - restating the threshold in two skills makes the two disagree; cite game-quality-gate Phase 1 instead" -f ($fk -join ', '))
}

$gateRef = Get-Prop $doc 'frameGateRef'
Check 'H2' (Test-Text $gateRef) ("frameGateRef points at the owning gate (found: {0})" -f $gateRef)

# ---------------------------------------------------------------- I: culling evidence

$culling = Get-Prop $doc 'culling'
$occ = Get-Prop $culling 'occlusion'
$occBad = @()
$enabled = Get-Prop $occ 'enabled'
$before = Get-Prop $occ 'drawCallsBefore'
$after  = Get-Prop $occ 'drawCallsAfter'
$point  = Get-Prop $occ 'busiestPoint'
if ($enabled -ne $true) { $occBad += 'occlusion.enabled is not true' }
if (-not (Test-Text $point)) { $occBad += 'busiestPoint is not named, so no one can stand there twice' }
if (-not (Test-Num $before)) { $occBad += 'drawCallsBefore is not a number' }
if (-not (Test-Num $after))  { $occBad += 'drawCallsAfter is not a number' }
if ((Test-Num $before) -and (Test-Num $after)) {
  if ([double]$after -le 0) { $occBad += 'drawCallsAfter must be positive' }
  if ([double]$before -le [double]$after) { $occBad += ("before {0} is not greater than after {1} - occlusion is enabled but it culled nothing" -f $before, $after) }
}
if (@($occBad).Count -eq 0) {
  Check 'I1' $true ("occlusion proven at a named point: {0} -> {1} draw calls" -f $before, $after)
} else {
  Check 'I1' $false ((@($occBad) | Select-Object -First 3) -join '; ')
}

$inst = As-Array (Get-Prop $culling 'instancing')
$instBad = @()
if ($inst.Count -eq 0) { $instBad += 'no repeated prop is recorded as instanced' }
foreach ($i in $inst) {
  $mesh = Get-Prop $i 'mesh'
  $count = Get-Prop $i 'instances'
  $draws = Get-Prop $i 'drawCalls'
  if (-not (Test-Text $mesh)) { $instBad += 'an instancing entry has no mesh path'; continue }
  if (-not (Test-Num $count)) { $instBad += ("{0} has no instance count" -f $mesh); continue }
  if (-not (Test-Num $draws)) { $instBad += ("{0} has no draw-call count" -f $mesh); continue }
  if ([double]$count -ge 10) {
    if ([double]$draws -ge [double]$count) { $instBad += ("{0}: {1} instances in {2} draws - instancing is not on, that is one draw per copy" -f $mesh, $count, $draws) }
    elseif ([double]$draws -gt 8) { $instBad += ("{0}: {1} instances in {2} draws - bound by material slots, not by instance count, so this is above the small-constant ceiling" -f $mesh, $count, $draws) }
  }
}
if (@($instBad).Count -eq 0) {
  Check 'I2' $true ("{0} instanced props recorded, repeated props are not one draw each" -f $inst.Count)
} else {
  Check 'I2' $false ((@($instBad) | Select-Object -First 3) -join '; ')
}

# ---------------------------------------------------------------- J: the pass profile

$passes = As-Array (Get-Prop $doc 'renderPasses')
$passBad = @()
if ($passes.Count -eq 0) { $passBad += 'renderPasses is empty - the frame is not attributed to anything' }
foreach ($p in $passes) {
  $nm = Get-Prop $p 'name'
  $cm = Get-Prop $p 'costMs'
  if (-not (Test-Text $nm)) { $passBad += 'a pass has no name'; continue }
  if (-not (Test-Num $cm)) { $passBad += ("{0} has no numeric costMs" -f $nm); continue }
  if ([double]$cm -le 0) { $passBad += ("{0} has costMs {1} - a pass that costs nothing is not in the capture" -f $nm, $cm) }
}
if (@($passBad).Count -eq 0) {
  Check 'J1' $true ("{0} render pass(es) attributed from the capture - attribution, not a threshold" -f $passes.Count)
} else {
  Check 'J1' $false ((@($passBad) | Select-Object -First 3) -join '; ')
}

# ---------------------------------------------------------------- summary

Write-Output ("SUMMARY    checks={0} failed={1}" -f $script:Checks, $script:Failures)
if ($script:Failures -gt 0) {
  Write-Output ("VERDICT    FAIL  ({0})" -f ($script:FailIds -join ','))
  exit 1
}
Write-Output 'VERDICT    PASS'
Write-Output 'NOTE       this gate validated the record, not the render. The numbers are only as good as target.counterSource.'
exit 0
