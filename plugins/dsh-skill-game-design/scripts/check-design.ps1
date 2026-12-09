<#
  check-design.ps1 - gate for a game design pack.
  Exit 0 = pass, 1 = refused (errors, or warnings under -Strict), 2 = usage error.
  ASCII only: Windows PowerShell 5.1 reads a BOM-less .ps1 as ANSI.
#>
[CmdletBinding()]
param(
  [string]$Root = '.',
  [Alias('Pack')]
  [string]$PackPath = 'design/game-design.json',
  [switch]$Strict
)

$ErrorActionPreference = 'Stop'

$script:Errors = New-Object System.Collections.ArrayList
$script:Warn   = New-Object System.Collections.ArrayList

function Add-Err  { param($Code, $Where, $Message) [void]$script:Errors.Add([pscustomobject]@{ Code = $Code; Where = $Where; Message = $Message }) }
function Add-Warn { param($Code, $Where, $Message) [void]$script:Warn.Add([pscustomobject]@{ Code = $Code; Where = $Where; Message = $Message }) }
function Stop-Usage { param($Message) Write-Output ("USAGE ERROR: " + $Message); exit 2 }

function Get-Field {
  param($Obj, $Name)
  if ($null -eq $Obj) { return $null }
  $p = $Obj.PSObject.Properties[$Name]
  if ($null -eq $p) { return $null }
  return $p.Value
}
function Test-Num {
  param($V)
  if ($null -eq $V) { return $false }
  return (($V -is [int]) -or ($V -is [long]) -or ($V -is [double]) -or ($V -is [decimal]) -or ($V -is [single]))
}
function Test-Str { param($V) return (($V -is [string]) -and (-not [string]::IsNullOrWhiteSpace($V))) }
function Test-Bool { param($V) return ($V -is [bool]) }

function Req-Str {
  param($Code, $Ctx, $Obj, $Name)
  $v = Get-Field $Obj $Name
  if (-not (Test-Str $v)) {
    Add-Err $Code ($Ctx + '.' + $Name) 'required non-empty string is missing'
    return $null
  }
  return $v.Trim()
}
function Req-Num {
  param($Code, $Ctx, $Obj, $Name)
  $v = Get-Field $Obj $Name
  if (-not (Test-Num $v)) {
    Add-Err $Code ($Ctx + '.' + $Name) 'required number is missing or not numeric'
    return $null
  }
  return [double]$v
}
function Req-Obj {
  param($Code, $Ctx, $Obj, $Name)
  $v = Get-Field $Obj $Name
  if ($null -eq $v -or $v -is [string] -or (Test-Num $v)) {
    Add-Err $Code ($Ctx + '.' + $Name) 'required object is missing'
    return $null
  }
  return $v
}

function Resolve-Inside {
  param($RootFull, $RelPath)
  if (-not (Test-Str $RelPath)) { return $null }
  $clean = $RelPath.Trim().Replace('\', '/')
  if ($clean -match '(^|/)\.\.(/|$)') { return $null }
  $combined = Join-Path $RootFull $clean
  try { $full = [System.IO.Path]::GetFullPath($combined) } catch { return $null }
  $rootWithSep = $RootFull.TrimEnd('\') + '\'
  if (-not $full.StartsWith($rootWithSep, [System.StringComparison]::OrdinalIgnoreCase)) { return $null }
  return $full
}

function Format-Num {
  param($V)
  if ($null -eq $V) { return '-' }
  return ([double]$V).ToString('0.###', [System.Globalization.CultureInfo]::InvariantCulture)
}

# ---------------------------------------------------------------- usage

$rootFull = $null
try { $rootFull = [System.IO.Path]::GetFullPath($Root) } catch { Stop-Usage ("-Root is not a usable path: " + $Root) }
if (-not (Test-Path -LiteralPath $rootFull -PathType Container)) { Stop-Usage ("-Root is not a directory: " + $Root) }
$rootFull = $rootFull.TrimEnd('\')

$packRel = $PackPath.Replace('\', '/')
$packFull = Resolve-Inside $rootFull $packRel
if ($null -eq $packFull) { Stop-Usage ("-Pack escapes the project root: " + $PackPath) }

Write-Output 'CHECK game-design pack'
Write-Output ('  root    ' + $rootFull)
Write-Output ('  pack    ' + $packRel)

if (-not (Test-Path -LiteralPath $packFull -PathType Leaf)) {
  Add-Err 'E01' $packRel 'design pack not found; no loop, numbers or authority are recorded, so nothing may pass'
  Write-Output ''
  Write-Output 'RESULT  FAIL - 1 error(s), 0 warning(s)'
  Write-Output '  E01 design pack not found'
  exit 1
}

$raw = [System.IO.File]::ReadAllText($packFull, [System.Text.Encoding]::UTF8)
$pack = $null
try { $pack = $raw | ConvertFrom-Json } catch {
  Add-Err 'E02' $packRel ('not valid JSON: ' + $_.Exception.Message)
}

if ($null -ne $pack -and -not ($pack -is [pscustomobject])) {
  Add-Err 'E02' $packRel 'top level must be a JSON object'
  $pack = $null
}
if ($null -eq $pack) {
  Write-Output ''
  Write-Output ('RESULT  FAIL - ' + $script:Errors.Count + ' error(s), 0 warning(s)')
  foreach ($e in $script:Errors) { Write-Output ('  ' + $e.Code + ' ' + $e.Where + ': ' + $e.Message) }
  exit 1
}

# ---------------------------------------------------------------- placeholders

$script:PlaceholderPattern = '(?i)(\bTODO\b|\bTBD\b|\bFIXME\b|\bXXX\b|\bREPLACE\b|\bPLACEHOLDER\b|\bLOREM\b|\bUNKNOWN\b|N/A|<[A-Za-z][A-Za-z0-9 _-]{1,30}>)'

function Find-Placeholders {
  param($Node, $Path)
  if ($null -eq $Node) { return }
  if ($Node -is [string]) {
    if ($Node -match $script:PlaceholderPattern) {
      Add-Err 'E04' $Path ("placeholder or undecided value: '" + $Node + "'")
    }
    return
  }
  if ($Node -is [bool]) { return }
  if (Test-Num $Node) { return }
  if ($Node -is [System.Collections.IEnumerable]) {
    $i = 0
    foreach ($item in $Node) { Find-Placeholders $item ($Path + '[' + $i + ']'); $i++ }
    return
  }
  if ($Node -is [pscustomobject]) {
    foreach ($p in $Node.PSObject.Properties) { Find-Placeholders $p.Value ($Path + '.' + $p.Name) }
  }
}
Find-Placeholders $pack 'pack'

# ---------------------------------------------------------------- schemaVersion + game

$schemaVersion = Req-Str 'E03' 'pack' $pack 'schemaVersion'
if ($null -ne $schemaVersion -and $schemaVersion -notmatch '^1\.\d+$') {
  Add-Err 'E03' 'pack.schemaVersion' ("unsupported schema version '" + $schemaVersion + "'; this gate reads 1.x")
}

$game = Req-Obj 'E05' 'pack' $pack 'game'
$gameTitle = $null
$templateFlag = $null
if ($null -ne $game) {
  $gameTitle = Req-Str 'E05' 'game' $game 'title'
  [void](Req-Str 'E05' 'game' $game 'genre')
  [void](Req-Str 'E05' 'game' $game 'engine')
  $gamePlatforms = Get-Field $game 'platforms'
  if ($null -eq $gamePlatforms -or @($gamePlatforms).Count -eq 0) {
    Add-Err 'E05' 'game.platforms' 'required array of platforms is missing or empty'
  } else {
    foreach ($p in @($gamePlatforms)) { if (-not (Test-Str $p)) { Add-Err 'E05' 'game.platforms' 'platform entries must be non-empty strings' } }
  }
  $sessionMinutes = Req-Num 'E05' 'game' $game 'sessionMinutes'
  if ($null -ne $sessionMinutes -and $sessionMinutes -le 0) { Add-Err 'E05' 'game.sessionMinutes' 'must be greater than 0' }
  $tpl = Get-Field $game 'engineTemplate'
  if (-not (Test-Bool $tpl)) {
    Add-Err 'E06' 'game.engineTemplate' 'required boolean is missing; the pack must declare whether the build is still the engine default project'
  } else {
    $templateFlag = [bool]$tpl
    if ($templateFlag) {
      Add-Err 'E06' 'game.engineTemplate' 'declared as the engine default project; a template is not a design and is refused'
    }
  }
}

# ---------------------------------------------------------------- defaults

$defaults = @()
$defaultsRaw = Get-Field $pack 'defaults'
if ($null -eq $defaultsRaw -or @($defaultsRaw).Count -eq 0) {
  Add-Err 'E25' 'pack.defaults' 'no engine defaults recorded; every inherited surface (flow, pause, save, settings, input, camera, HUD) needs a replaced/kept decision'
} else {
  $defaults = @($defaultsRaw)
  $seenSurface = @{}
  $replacedCount = 0
  $i = 0
  foreach ($d in $defaults) {
    $ctx = 'defaults[' + $i + ']'
    $surface = Req-Str 'E25' $ctx $d 'surface'
    $decision = Req-Str 'E25' $ctx $d 'decision'
    if ($null -ne $decision) {
      if ($decision -notin @('replaced', 'kept', 'absent')) {
        Add-Err 'E25' ($ctx + '.decision') ("must be replaced, kept or absent; got '" + $decision + "'")
      }
      if ($decision -eq 'replaced') {
        [void](Req-Str 'E25' $ctx $d 'replacement')
        $replacedCount++
      }
      if ($decision -eq 'kept') {
        $why = Req-Str 'E25' $ctx $d 'why'
        Add-Warn 'W02' ($ctx + '.decision') ("engine default kept" + $(if ($null -ne $surface) { ": '" + $surface + "'" } else { '' }))
      }
    }
    if ($null -ne $surface) {
      if ($seenSurface.ContainsKey($surface.ToLower())) { Add-Err 'E25' ($ctx + '.surface') ("duplicate surface '" + $surface + "'") }
      else { $seenSurface[$surface.ToLower()] = 1 }
    }
    $i++
  }
  if ($replacedCount -eq 0) {
    Add-Err 'E25' 'pack.defaults' 'every inherited surface is kept; a pack that replaces nothing is the engine template with a title'
  }
}

$resourceIds = @{}
$resources = @()
$resourcesRaw = Get-Field $pack 'resources'
if ($null -eq $resourcesRaw -or @($resourcesRaw).Count -eq 0) {
  Add-Err 'E07' 'pack.resources' 'no resources declared; a loop that produces something nobody spends does not close'
} else {
  $resources = @($resourcesRaw)
  $i = 0
  foreach ($r in $resources) {
    $ctx = 'resources[' + $i + ']'
    $id = Req-Str 'E07' $ctx $r 'id'
    [void](Req-Str 'E07' $ctx $r 'kind')
    if ($null -ne $id) {
      if ($resourceIds.ContainsKey($id.ToLower())) { Add-Err 'E26' ($ctx + '.id') ("duplicate resource id '" + $id + "'") }
      else { $resourceIds[$id.ToLower()] = $id }
    }
    $i++
  }
}

$loop = Req-Obj 'E05' 'pack' $pack 'loop'
$steps = @()
$verb = $null
if ($null -ne $loop) {
  $verb = Req-Str 'E05' 'loop' $loop 'verb'
  [void](Req-Str 'E05' 'loop' $loop 'sessionGain')
  [void](Req-Str 'E05' 'loop' $loop 'failureCost')
  [void](Req-Str 'E05' 'loop' $loop 'recovery')
  [void](Req-Str 'E05' 'loop' $loop 'fantasy')
  $stepsRaw = Get-Field $loop 'steps'
  if ($null -eq $stepsRaw -or @($stepsRaw).Count -lt 2) {
    Add-Err 'E07' 'loop.steps' 'a loop needs at least two steps (the verb and what the reward buys)'
  } else {
    $steps = @($stepsRaw)
  }
}

$rewarded = @{}
$spent = @{}
$verbSeen = $false
$i = 0
foreach ($s in $steps) {
  $ctx = 'loop.steps[' + $i + ']'
  $action = Req-Str 'E07' $ctx $s 'action'
  [void](Req-Str 'E07' $ctx $s 'stronger')
  if ($null -ne $verb -and $null -ne $action -and $action.ToLower().Contains($verb.ToLower())) { $verbSeen = $true }
  $reward = Get-Field $s 'reward'
  $spend = Get-Field $s 'spend'
  if ($null -eq $reward -or @($reward).Count -eq 0) {
    Add-Err 'E07' ($ctx + '.reward') 'step produces nothing'
  } else {
    foreach ($q in @($reward)) {
      if (-not (Test-Str $q)) { Add-Err 'E07' ($ctx + '.reward') 'reward entries must be resource ids'; continue }
      $k = $q.Trim().ToLower()
      if (-not $resourceIds.ContainsKey($k)) { Add-Err 'E07' ($ctx + '.reward') ("reward '" + $q + "' is not a declared resource") }
      else { $rewarded[$k] = 1 }
    }
  }
  if ($null -eq $spend -or @($spend).Count -eq 0) {
    Add-Err 'E07' ($ctx + '.spend') 'step consumes nothing; the reward never leaves the player, so the loop does not close'
  } else {
    foreach ($q in @($spend)) {
      if (-not (Test-Str $q)) { Add-Err 'E07' ($ctx + '.spend') 'spend entries must be resource ids'; continue }
      $k = $q.Trim().ToLower()
      if (-not $resourceIds.ContainsKey($k)) { Add-Err 'E07' ($ctx + '.spend') ("spend '" + $q + "' is not a declared resource") }
      else { $spent[$k] = 1 }
    }
  }
  $i++
}
if ($null -ne $verb -and $steps.Count -gt 0 -and -not $verbSeen) {
  Add-Err 'E07' 'loop.verb' ("verb '" + $verb + "' never appears in a step action; the loop is about something else")
}
foreach ($k in $resourceIds.Keys) {
  if (-not $spent.ContainsKey($k)) { Add-Err 'E07' 'loop' ("resource '" + $resourceIds[$k] + "' is produced but never spent; the loop does not close") }
  if (-not $rewarded.ContainsKey($k)) { Add-Err 'E07' 'loop' ("resource '" + $resourceIds[$k] + "' is spent but never produced; the loop cannot run") }
}

# ---------------------------------------------------------------- pillars

$pillarsRaw = Get-Field $pack 'pillars'
$pillars = @()
if ($null -eq $pillarsRaw -or @($pillarsRaw).Count -eq 0) {
  Add-Err 'E08' 'pack.pillars' 'no pillars; nothing states what the game must do well'
} else {
  $pillars = @($pillarsRaw)
  if ($pillars.Count -gt 3) { Add-Err 'E08' 'pack.pillars' ('more than three pillars (' + $pillars.Count + '); a game cannot excel at more than three') }
  $i = 0
  foreach ($p in $pillars) {
    $ctx = 'pillars[' + $i + ']'
    [void](Req-Str 'E08' $ctx $p 'name')
    $ref = Req-Str 'E08' $ctx $p 'referenceGame'
    [void](Req-Str 'E08' $ctx $p 'whatIsMatched')
    [void](Req-Str 'E08' $ctx $p 'probe')
    if ($null -ne $ref -and $null -ne $gameTitle -and $ref.ToLower() -eq $gameTitle.ToLower()) {
      Add-Err 'E08' ($ctx + '.referenceGame') 'a pillar cannot cite this game as its own reference'
    }
    $url = Get-Field $p 'referenceUrl'
    if (Test-Str $url) {
      if ($url -notmatch '^https?://') { Add-Err 'E08' ($ctx + '.referenceUrl') 'must start with http:// or https://' }
    } else {
      Add-Warn 'W01' ($ctx + '.referenceUrl') 'no reference URL; the claim is a memory, not a source'
    }
    $i++
  }
}

# ---------------------------------------------------------------- systems

$systemIds = @{}
$systems = @()
$systemsRaw = Get-Field $pack 'systems'
if ($null -eq $systemsRaw -or @($systemsRaw).Count -eq 0) {
  Add-Err 'E09' 'pack.systems' 'no systems declared; the authority table has nothing to enumerate'
} else {
  $systems = @($systemsRaw)
  $i = 0
  foreach ($sys in $systems) {
    $ctx = 'systems[' + $i + ']'
    $id = Req-Str 'E09' $ctx $sys 'id'
    [void](Req-Str 'E09' $ctx $sys 'kind')
    $rules = Get-Field $sys 'rules'
    if ($null -eq $rules -or @($rules).Count -eq 0) { Add-Err 'E09' ($ctx + '.rules') 'system has no rules; a name is not a system' }
    else { foreach ($r in @($rules)) { if (-not (Test-Str $r)) { Add-Err 'E09' ($ctx + '.rules') 'rule entries must be non-empty strings' } } }
    if ($null -ne $id) {
      if ($systemIds.ContainsKey($id.ToLower())) { Add-Err 'E26' ($ctx + '.id') ("duplicate system id '" + $id + "'") }
      else { $systemIds[$id.ToLower()] = $id }
    }
    $i++
  }
}

# ---------------------------------------------------------------- progression

$progression = Req-Obj 'E05' 'pack' $pack 'progression'
$stages = @()
$maxStageId = $null
if ($null -ne $progression) {
  $curve = Req-Str 'E10' 'progression' $progression 'curve'
  if ($null -ne $curve -and $curve -notin @('linear', 'quadratic', 'exponential', 'stepped', 'table', 'custom')) {
    Add-Err 'E10' 'progression.curve' ("unknown curve '" + $curve + "'; use linear, quadratic, exponential, stepped, table or custom")
  }
  if ($curve -eq 'custom') { [void](Req-Str 'E10' 'progression' $progression 'curveNote') }

  $stagesRaw = Get-Field $progression 'stages'
  if ($null -eq $stagesRaw -or @($stagesRaw).Count -lt 2) {
    Add-Err 'E10' 'progression.stages' 'a progression needs at least two stages; one stage is not a curve'
  } else {
    $stages = @($stagesRaw)
    $expectedOrder = 1
    $lastPower = $null
    $firstPowerMetric = $null
    $sumMinutes = 0.0
    $sumMinutesKnown = $true
    $seenStage = @{}
    $i = 0
    foreach ($st in $stages) {
      $ctx = 'progression.stages[' + $i + ']'
      $sid = Req-Str 'E10' $ctx $st 'id'
      if ($null -ne $sid) {
        if ($seenStage.ContainsKey($sid.ToLower())) { Add-Err 'E26' ($ctx + '.id') ("duplicate stage id '" + $sid + "'") }
        else { $seenStage[$sid.ToLower()] = 1 }
      }
      $order = Req-Num 'E10' $ctx $st 'order'
      if ($null -ne $order) {
        if ([int]$order -ne $expectedOrder) { Add-Err 'E10' ($ctx + '.order') ("order must be contiguous from 1; expected " + $expectedOrder + ", got " + (Format-Num $order)) }
        $expectedOrder = [int]$order + 1
      }
      $cost = Req-Num 'E10' $ctx $st 'unlockCost'
      if ($null -ne $cost -and $cost -le 0) { Add-Err 'E10' ($ctx + '.unlockCost') 'must be greater than 0' }
      $minutes = Req-Num 'E10' $ctx $st 'minutesToNext'
      if ($null -ne $minutes) {
        if ($minutes -le 0) { Add-Err 'E10' ($ctx + '.minutesToNext') 'must be greater than 0' }
        $sumMinutes += $minutes
      } else { $sumMinutesKnown = $false }
      $metricName = Req-Str 'E10' $ctx $st 'powerMetric'
      if ($null -ne $metricName) {
        if ($null -eq $firstPowerMetric) { $firstPowerMetric = $metricName }
        elseif ($metricName.ToLower() -ne $firstPowerMetric.ToLower()) {
          Add-Err 'E10' ($ctx + '.powerMetric') ("powerMetric changes between stages ('" + $firstPowerMetric + "' then '" + $metricName + "'); stronger must be measured on one scale")
        }
      }
      $power = Req-Num 'E10' $ctx $st 'powerValue'
      if ($null -ne $power) {
        if ($null -ne $lastPower -and $power -le $lastPower) {
          Add-Err 'E10' ($ctx + '.powerValue') ('not stronger than the previous stage (' + (Format-Num $lastPower) + '); "stronger" is defined by this metric, so it must rise')
        }
        $lastPower = $power
      }
      $maxStageId = $sid
      $i++
    }
    $total = Req-Num 'E10' 'progression' $progression 'timeToMaxMinutes'
    if ($null -ne $total -and $sumMinutesKnown -and [math]::Abs($total - $sumMinutes) -gt 1.0) {
      Add-Err 'E11' 'progression.timeToMaxMinutes' ('declared ' + (Format-Num $total) + ' min but the stages sum to ' + (Format-Num $sumMinutes) + ' min')
    }
  }
  $cap = Req-Str 'E10' 'progression' $progression 'cap'
  if ($null -ne $cap -and $null -ne $maxStageId -and $cap.ToLower() -ne $maxStageId.ToLower()) {
    Add-Err 'E10' 'progression.cap' ("cap '" + $cap + "' is not the last stage id '" + $maxStageId + "'")
  }
  [void](Req-Str 'E05' 'progression' $progression 'atCap')
}

# ---------------------------------------------------------------- economy

$applies = $null
$currencyIds = @{}
$lootTableCount = 0
$economy = Req-Obj 'E05' 'pack' $pack 'economy'
if ($null -ne $economy) {
  $appliesVal = Get-Field $economy 'applies'
  if (-not (Test-Bool $appliesVal)) {
    Add-Err 'E12' 'economy.applies' 'required boolean is missing; the pack must say whether the game has an economy'
  } else {
    $applies = [bool]$appliesVal
  }
  $currenciesRaw = Get-Field $economy 'currencies'
  $currencies = @()
  if ($null -ne $currenciesRaw) { $currencies = @($currenciesRaw) }
  if ($applies -eq $false) {
    [void](Req-Str 'E12' 'economy' $economy 'notApplicableReason')
    if ($currencies.Count -gt 0) { Add-Err 'E12' 'economy.currencies' 'declared not applicable but still lists currencies' }
  } elseif ($applies -eq $true -and $currencies.Count -eq 0) {
    Add-Err 'E12' 'economy.currencies' 'economy applies but no currency is declared; income and sink cannot be compared'
  }
  $i = 0
  foreach ($c in $currencies) {
    $ctx = 'economy.currencies[' + $i + ']'
    $cid = Req-Str 'E12' $ctx $c 'id'
    if ($null -ne $cid) {
      if ($currencyIds.ContainsKey($cid.ToLower())) { Add-Err 'E26' ($ctx + '.id') ("duplicate currency id '" + $cid + "'") }
      else { $currencyIds[$cid.ToLower()] = $cid }
      if ($resourceIds.Count -gt 0 -and -not $resourceIds.ContainsKey($cid.ToLower())) {
        Add-Err 'E12' ($ctx + '.id') ("currency '" + $cid + "' is not a resource in loop.steps; the loop and the economy disagree")
      }
    }
    $sources = Get-Field $c 'sources'
    $sinks = Get-Field $c 'sinks'
    $income = 0.0
    $outflow = 0.0
    $incomeKnown = $true
    $outflowKnown = $true
    if ($null -eq $sources -or @($sources).Count -eq 0) {
      Add-Err 'E12' ($ctx + '.sources') 'currency has no source; the player can never earn it'
    } else {
      $j = 0
      foreach ($so in @($sources)) {
        $sctx = $ctx + '.sources[' + $j + ']'
        [void](Req-Str 'E12' $sctx $so 'id')
        $amt = Req-Num 'E12' $sctx $so 'amountPerHour'
        if ($null -ne $amt) { if ($amt -le 0) { Add-Err 'E12' ($sctx + '.amountPerHour') 'must be greater than 0' } else { $income += $amt } } else { $incomeKnown = $false }
        $j++
      }
    }
    if ($null -eq $sinks -or @($sinks).Count -eq 0) {
      Add-Err 'E12' ($ctx + '.sinks') 'currency has no sink; income with no sink is inflation the player feels as a broken economy'
    } else {
      $j = 0
      foreach ($si in @($sinks)) {
        $sctx = $ctx + '.sinks[' + $j + ']'
        [void](Req-Str 'E12' $sctx $si 'id')
        $amt = Req-Num 'E12' $sctx $si 'amountPerHour'
        if ($null -ne $amt) { if ($amt -le 0) { Add-Err 'E12' ($sctx + '.amountPerHour') 'must be greater than 0' } else { $outflow += $amt } } else { $outflowKnown = $false }
        $j++
      }
    }
    $tol = Req-Num 'E12' $ctx $c 'netTolerancePerHour'
    if ($null -ne $tol -and $tol -le 0) { Add-Err 'E12' ($ctx + '.netTolerancePerHour') 'declare a positive tolerance; a zero tolerance is not a design decision' }
    if ($incomeKnown -and $outflowKnown -and $null -ne $tol) {
      $net = $income - $outflow
      if ([math]::Abs($net) -gt $tol) {
        Add-Err 'E13' ($ctx) ('net ' + (Format-Num $net) + '/h exceeds the declared tolerance of ' + (Format-Num $tol) + '/h; fix the sources, the sinks or the tolerance')
      }
    }
    $i++
  }
  $lootRaw = Get-Field $economy 'loot'
  if ($null -ne $lootRaw) {
    $loot = @($lootRaw)
    $lootTableCount = $loot.Count
    $i = 0
    foreach ($t in $loot) {
      $ctx = 'economy.loot[' + $i + ']'
      [void](Req-Str 'E14' $ctx $t 'id')
      $totalW = Req-Num 'E14' $ctx $t 'weightTotal'
      $entries = Get-Field $t 'entries'
      $itemNames = @{}
      $weightSum = 0.0
      $weightKnown = $true
      if ($null -eq $entries -or @($entries).Count -eq 0) {
        Add-Err 'E14' ($ctx + '.entries') 'loot table has no entries'
        $weightKnown = $false
      } else {
        $j = 0
        foreach ($e in @($entries)) {
          $ectx = $ctx + '.entries[' + $j + ']'
          $item = Req-Str 'E14' $ectx $e 'item'
          if ($null -ne $item) { $itemNames[$item.ToLower()] = 1 }
          $w = Req-Num 'E14' $ectx $e 'weight'
          if ($null -ne $w) { if ($w -le 0) { Add-Err 'E14' ($ectx + '.weight') 'must be greater than 0' } else { $weightSum += $w } } else { $weightKnown = $false }
          $j++
        }
      }
      if ($null -ne $totalW -and $weightKnown -and [math]::Abs($weightSum - $totalW) -gt 0.01) {
        Add-Err 'E14' ($ctx + '.weightTotal') ('weights sum to ' + (Format-Num $weightSum) + ' but weightTotal is ' + (Format-Num $totalW))
      }
      $farmed = Req-Str 'E14' $ctx $t 'farmedItem'
      if ($null -ne $farmed -and $itemNames.Count -gt 0 -and -not $itemNames.ContainsKey($farmed.ToLower())) {
        Add-Err 'E14' ($ctx + '.farmedItem') ("'" + $farmed + "' is not one of the table's entries")
      }
      $pity = Req-Obj 'E14' $ctx $t 'pity'
      if ($null -ne $pity) {
        $after = Req-Num 'E14' ($ctx + '.pity') $pity 'afterAttempts'
        if ($null -ne $after -and ([int]$after -lt 1 -or [math]::Abs($after - [math]::Round($after)) -gt 0.0001)) {
          Add-Err 'E14' ($ctx + '.pity.afterAttempts') 'must be a whole number of attempts >= 1'
        }
        $guarantee = Req-Str 'E14' ($ctx + '.pity') $pity 'guarantee'
        if ($null -ne $guarantee -and $itemNames.Count -gt 0 -and -not $itemNames.ContainsKey($guarantee.ToLower())) {
          Add-Err 'E14' ($ctx + '.pity.guarantee') ("'" + $guarantee + "' is not one of the table's entries")
        }
      }
      $i++
    }
  }
}

# ---------------------------------------------------------------- balance

$balance = Req-Obj 'E05' 'pack' $pack 'balance'
$balanceRel = 'design/balance.csv'
if ($null -ne $balance) {
  $declaredCsv = Req-Str 'E15' 'balance' $balance 'csv'
  if ($null -ne $declaredCsv) { $balanceRel = $declaredCsv }
  $rowsRaw = Get-Field $balance 'rows'
  $rows = @()
  if ($null -eq $rowsRaw -or @($rowsRaw).Count -eq 0) {
    Add-Err 'E15' 'balance.rows' 'no balance rows; a pack without numbers is a mood board'
  } else { $rows = @($rowsRaw) }
  $rowByMetric = @{}
  $i = 0
  foreach ($row in $rows) {
    $ctx = 'balance.rows[' + $i + ']'
    $metric = Req-Str 'E15' $ctx $row 'metric'
    $unit = Req-Str 'E17' $ctx $row 'unit'
    $formula = Req-Str 'E27' $ctx $row 'formula'
    $source = Req-Str 'E20' $ctx $row 'source'
    $tolPct = Req-Num 'E19' $ctx $row 'tolerancePct'
    if ($null -ne $tolPct -and $tolPct -le 0) { Add-Err 'E19' ($ctx + '.tolerancePct') 'declare a positive tolerance percentage' }
    if ($null -ne $formula) {
      $eq = $formula.IndexOf('=')
      if ($eq -lt 1 -or $eq -ge ($formula.Length - 1)) {
        Add-Err 'E27' ($ctx + '.formula') 'formula must be "<left> = <right>" with both sides present'
      } elseif ($null -ne $metric) {
        $expectedLeft = $metric.Replace('.', '_').ToLower()
        $left = $formula.Substring(0, $eq).Trim().ToLower()
        if ($left -ne $expectedLeft) {
          Add-Err 'E27' ($ctx + '.formula') ("left side must be the metric id with dots as underscores ('" + $expectedLeft + "'), got '" + $left + "'")
        }
      }
    }
    if ($null -ne $source) {
      $srcFull = Resolve-Inside $rootFull $source
      if ($null -eq $srcFull) {
        Add-Err 'E28' ($ctx + '.source') ("'" + $source + "' is not a usable project-relative path (traversal or characters Windows rejects)")
      } elseif (-not (Test-Path -LiteralPath $srcFull -PathType Leaf)) {
        Add-Err 'E20' ($ctx + '.source') ("'" + $source + "' does not exist; the number has no home in the tree")
      } elseif ($source.Replace('\', '/').ToLower() -eq $packRel.ToLower()) {
        Add-Err 'E20' ($ctx + '.source') 'the source is the design pack itself; a number cannot cite the document that claims it'
      } elseif ($source.Replace('\', '/').ToLower() -eq $balanceRel.Replace('\', '/').ToLower()) {
        Add-Err 'E20' ($ctx + '.source') 'the source is the balance table itself; name the file or measurement the value is read from'
      } elseif ($source.Replace('\', '/').ToLower().StartsWith('design/')) {
        Add-Warn 'W04' ($ctx + '.source') 'source is a design note, not a build or measurement artifact'
      }
    }
    if ($null -ne $metric) {
      $key = $metric.ToLower()
      if ($rowByMetric.ContainsKey($key)) { Add-Err 'E26' ($ctx + '.metric') ("duplicate balance metric '" + $metric + "'") }
      else { $rowByMetric[$key] = [pscustomobject]@{ Metric = $metric; Unit = $unit; TolerancePct = $tolPct } }
    }
    $i++
  }

  # ---- CSV
  $balanceFull = Resolve-Inside $rootFull $balanceRel
  Write-Output ('  table   ' + $balanceRel.Replace('\', '/'))
  if ($null -eq $balanceFull) {
    Add-Err 'E28' 'balance.csv' ("'" + $balanceRel + "' is not a usable project-relative path (traversal or characters Windows rejects)")
  } elseif (-not (Test-Path -LiteralPath $balanceFull -PathType Leaf)) {
    Add-Err 'E15' 'balance.csv' ("'" + $balanceRel + "' not found; every row needs a target and a measured value in the editable table")
  } else {
    $csvText = [System.IO.File]::ReadAllText($balanceFull, [System.Text.Encoding]::UTF8)
    $lines = @($csvText -split "`r?`n" | Where-Object { $_.Trim().Length -gt 0 })
    if ($lines.Count -lt 2) {
      Add-Err 'E15' 'balance.csv' 'table is empty; header plus at least one row is required'
    } else {
      $header = @($lines[0] -split ',' | ForEach-Object { $_.Trim().ToLower() })
      if (($header -join ',') -ne 'metric,unit,target,measured,delta_pct') {
        Add-Err 'E15' 'balance.csv' ("header must be exactly 'metric,unit,target,measured,delta_pct'; got '" + ($header -join ',') + "'")
      } else {
        $csvByMetric = @{}
        $lineIndex = 1
        while ($lineIndex -lt $lines.Count) {
          $fields = @($lines[$lineIndex] -split ',' | ForEach-Object { $_.Trim() })
          $lineNo = $lineIndex + 1
          if ($fields.Count -ne 5) {
            Add-Err 'E15' ('balance.csv:' + $lineNo) ('expected 5 fields, got ' + $fields.Count)
            $lineIndex++
            continue
          }
          $metric = $fields[0]
          $unit = $fields[1]
          $target = 0.0
          $measured = 0.0
          $delta = 0.0
          $okTarget = [double]::TryParse($fields[2], [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$target)
          $okMeasured = [double]::TryParse($fields[3], [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$measured)
          $okDelta = [double]::TryParse($fields[4], [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$delta)
          if (-not $okTarget) { Add-Err 'E15' ('balance.csv:' + $lineNo) ("target '" + $fields[2] + "' is not a number") }
          if (-not $okMeasured) { Add-Err 'E15' ('balance.csv:' + $lineNo) ("measured '" + $fields[3] + "' is not a number") }
          if (-not $okDelta) { Add-Err 'E15' ('balance.csv:' + $lineNo) ("delta_pct '" + $fields[4] + "' is not a number") }
          if ([string]::IsNullOrWhiteSpace($metric)) { Add-Err 'E15' ('balance.csv:' + $lineNo) 'metric is empty'; $lineIndex++; continue }
          $key = $metric.ToLower()
          if ($csvByMetric.ContainsKey($key)) { Add-Err 'E16' ('balance.csv:' + $lineNo) ("duplicate metric '" + $metric + "'") }
          else { $csvByMetric[$key] = $true }
          if (-not $rowByMetric.ContainsKey($key)) {
            Add-Err 'E16' ('balance.csv:' + $lineNo) ("metric '" + $metric + "' has a number but no row in balance.rows (no formula, no tolerance, no source)")
          } else {
            $declared = $rowByMetric[$key]
            if ((Test-Str $declared.Unit) -and (Test-Str $unit) -and ($declared.Unit.ToLower() -ne $unit.ToLower())) {
              Add-Err 'E17' ('balance.csv:' + $lineNo) ("unit '" + $unit + "' does not match balance.rows unit '" + $declared.Unit + "'")
            }
            if ($okTarget -and $okMeasured -and $okDelta) {
              $computed = 0.0
              if ([math]::Abs($target) -gt 0.000001) { $computed = (($measured - $target) / [math]::Abs($target)) * 100.0 }
              if ([math]::Abs($delta - $computed) -gt 0.5) {
                Add-Err 'E18' ('balance.csv:' + $lineNo) ('delta_pct ' + (Format-Num $delta) + ' does not equal (measured - target) / |target| = ' + (Format-Num $computed) + ' (tolerance 0.5)')
              }
              if ($null -ne $declared.TolerancePct -and $declared.TolerancePct -gt 0 -and [math]::Abs($computed) -gt $declared.TolerancePct) {
                Add-Err 'E19' ('balance.csv:' + $lineNo) ('measured is ' + (Format-Num $computed) + '% off target, outside the declared ' + (Format-Num $declared.TolerancePct) + '% tolerance')
              }
            }
          }
          $lineIndex++
        }
        foreach ($key in $rowByMetric.Keys) {
          if (-not $csvByMetric.ContainsKey($key)) {
            Add-Err 'E16' 'balance.rows' ("metric '" + $rowByMetric[$key].Metric + "' has a formula and a tolerance but no target/measured row in balance.csv")
          }
        }
      }
    }
  }
}

# ---------------------------------------------------------------- authority

$online = $false
$modeValid = $false
$authority = Req-Obj 'E05' 'pack' $pack 'authority'
if ($null -ne $authority) {
  $mode = Req-Str 'E21' 'authority' $authority 'mode'
  if ($null -ne $mode) {
    if ($mode -notin @('offline', 'online')) {
      Add-Err 'E21' 'authority.mode' ("must be offline or online; got '" + $mode + "'")
    } else {
      $modeValid = $true
      if ($mode -eq 'online') { $online = $true }
    }
  }
  $authRaw = Get-Field $authority 'systems'
  $authRows = @()
  if ($null -eq $authRaw -or @($authRaw).Count -eq 0) {
    Add-Err 'E21' 'authority.systems' 'no authority rows; who owns each system is the whole decision'
  } else { $authRows = @($authRaw) }
  $covered = @{}
  $i = 0
  foreach ($row in $authRows) {
    $ctx = 'authority.systems[' + $i + ']'
    $sys = Req-Str 'E21' $ctx $row 'system'
    $owner = Req-Str 'E21' $ctx $row 'owner'
    [void](Req-Str 'E21' $ctx $row 'onDesync')
    [void](Req-Str 'E21' $ctx $row 'onDisconnect')
    if ($null -ne $owner -and $owner -notin @('server', 'client', 'host', 'peer')) {
      Add-Err 'E21' ($ctx + '.owner') ("must be server, client, host or peer; got '" + $owner + "'")
    }
    if ($sys -ne $null) {
      $key = $sys.ToLower()
      if ($covered.ContainsKey($key)) { Add-Err 'E22' ($ctx + '.system') ("duplicate authority row for '" + $sys + "'") }
      $covered[$key] = $owner
      if ($systemIds.Count -gt 0 -and -not $systemIds.ContainsKey($key)) {
        Add-Err 'E22' ($ctx + '.system') ("'" + $sys + "' is not a declared system id")
      }
    }
    $i++
  }
  foreach ($k in $systemIds.Keys) {
    if (-not $covered.ContainsKey($k)) {
      Add-Err 'E22' 'authority.systems' ("system '" + $systemIds[$k] + "' has no authority row; who owns it and what happens on desync is unstated")
    }
  }

  # value-bearing channels: fixed vocabulary, never owned by a client in online mode
  $channelIds = @{}
  $channelsRaw = Get-Field $authority 'channels'
  $channels = @()
  if ($null -ne $channelsRaw) { $channels = @($channelsRaw) }
  $i = 0
  foreach ($ch in $channels) {
    $ctx = 'authority.channels[' + $i + ']'
    $cid = Req-Str 'E21' $ctx $ch 'id'
    $owner = Req-Str 'E21' $ctx $ch 'owner'
    if ($null -ne $cid) {
      if ($cid -notin @('position', 'damage', 'loot', 'currency')) {
        Add-Err 'E21' ($ctx + '.id') ("unknown channel '" + $cid + "'; the vocabulary is position, damage, loot, currency")
      } elseif ($channelIds.ContainsKey($cid)) {
        Add-Err 'E26' ($ctx + '.id') ("duplicate channel '" + $cid + "'")
      } else {
        $channelIds[$cid] = $owner
      }
    }
    $i++
  }
  $requiredChannels = @()
  if ($null -ne $applies -and $applies -eq $true) { $requiredChannels += 'currency' }
  if ($lootTableCount -gt 0) { $requiredChannels += 'loot' }
  foreach ($k in $systemIds.Keys) {
    if ($k -in @('combat', 'damage', 'attack')) { $requiredChannels += 'damage' }
    if ($k -in @('position', 'movement', 'locomotion')) { $requiredChannels += 'position' }
  }
  $requiredChannels = @($requiredChannels | Select-Object -Unique)
  foreach ($ch in $requiredChannels) {
    if (-not $channelIds.ContainsKey($ch)) {
      Add-Err 'E21' 'authority.channels' ("the pack declares " + $ch + " but no authority channel names its owner; an unowned value channel is a cheat vector")
    }
  }
  foreach ($cid in $channelIds.Keys) {
    $owner = $channelIds[$cid]
    if (-not $modeValid) { continue }
    if ($online) {
      if ($owner -ne 'server') {
        Add-Err 'E21' ('authority.channels[' + $cid + ']') ("online mode but '" + $cid + "' is owned by the " + $owner + "; never trust a client for position, damage, loot or currency")
      }
    } elseif ($null -ne $owner -and $owner -notin @('client', 'host')) {
      Add-Err 'E21' ('authority.channels[' + $cid + ']') ("offline mode but '" + $cid + "' is owned by the " + $owner + "; an offline game has no server")
    }
  }
}

# ---------------------------------------------------------------- content pipeline

$content = Req-Obj 'E05' 'pack' $pack 'contentPipeline'
if ($null -ne $content) {
  $typesRaw = Get-Field $content 'types'
  $types = @()
  if ($null -eq $typesRaw -or @($typesRaw).Count -eq 0) {
    Add-Err 'E23' 'contentPipeline.types' 'no content types; volume is how a bad loop becomes expensive'
  } else { $types = @($typesRaw) }
  $sumContent = 0.0
  $sumKnown = $true
  $seenType = @{}
  $i = 0
  foreach ($t in $types) {
    $ctx = 'contentPipeline.types[' + $i + ']'
    $tid = Req-Str 'E23' $ctx $t 'id'
    [void](Req-Str 'E23' $ctx $t 'authoringTool')
    [void](Req-Str 'E23' $ctx $t 'validation')
    $budget = Req-Num 'E23' $ctx $t 'unitBudget'
    $minutes = Req-Num 'E23' $ctx $t 'minutesPerUnit'
    if ($null -ne $budget) { if ($budget -le 0) { Add-Err 'E23' ($ctx + '.unitBudget') 'must be greater than 0' } }
    if ($null -ne $minutes) {
      if ($minutes -le 0) { Add-Err 'E23' ($ctx + '.minutesPerUnit') 'must be greater than 0' }
      if ($null -ne $budget) { $sumContent += ($budget * $minutes) } else { $sumKnown = $false }
    } else { $sumKnown = $false }
    if ($null -ne $tid) {
      if ($seenType.ContainsKey($tid.ToLower())) { Add-Err 'E26' ($ctx + '.id') ("duplicate content type '" + $tid + "'") }
      else { $seenType[$tid.ToLower()] = 1 }
    }
    $i++
  }
  $totalMinutes = Req-Num 'E23' 'contentPipeline' $content 'totalContentMinutes'
  if ($null -ne $totalMinutes -and $sumKnown -and [math]::Abs($totalMinutes - $sumContent) -gt 1.0) {
    Add-Err 'E23' 'contentPipeline.totalContentMinutes' ('declared ' + (Format-Num $totalMinutes) + ' min but budget x minutesPerUnit sums to ' + (Format-Num $sumContent) + ' min')
  }
}

# ---------------------------------------------------------------- slice

$slice = Req-Obj 'E05' 'pack' $pack 'slice'
if ($null -ne $slice) {
  [void](Req-Str 'E24' 'slice' $slice 'scope')
  [void](Req-Str 'E24' 'slice' $slice 'buildCommand')
  [void](Req-Str 'E24' 'slice' $slice 'playedBy')
  $capture = Req-Str 'E24' 'slice' $slice 'capturePath'
  if ($null -ne $capture) {
    $capFull = Resolve-Inside $rootFull $capture
    if ($null -eq $capFull) {
      Add-Err 'E28' 'slice.capturePath' ("'" + $capture + "' is not a usable project-relative path (traversal or characters Windows rejects)")
    } elseif (-not (Test-Path -LiteralPath $capFull -PathType Leaf)) {
      Add-Err 'E24' 'slice.capturePath' ("'" + $capture + "' does not exist; an unevidenced playtest is a claim")
    } elseif ($capture -notmatch '(?i)\.(png|jpg|jpeg|webp|gif|mp4|webm|mov|mkv)$') {
      Add-Warn 'W03' 'slice.capturePath' 'capture is a note, not a recording or screenshot'
    }
  }
  $playedOn = Req-Str 'E24' 'slice' $slice 'playedOn'
  if ($null -ne $playedOn) {
    $parsed = [datetime]::MinValue
    $ok = [datetime]::TryParseExact($playedOn, 'yyyy-MM-dd', [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::None, [ref]$parsed)
    if (-not $ok) {
      Add-Err 'E24' 'slice.playedOn' ("must be an ISO date (yyyy-MM-dd); got '" + $playedOn + "'")
    } elseif ($parsed.Date -gt (Get-Date).Date) {
      Add-Err 'E24' 'slice.playedOn' 'the playtest date is in the future'
    }
  }
  $session = Req-Num 'E24' 'slice' $slice 'sessionMinutes'
  if ($null -ne $session -and $session -le 0) { Add-Err 'E24' 'slice.sessionMinutes' 'must be greater than 0' }
  $provedRaw = Get-Field $slice 'proved'
  if ($null -eq $provedRaw -or @($provedRaw).Count -lt 3) {
    Add-Err 'E24' 'slice.proved' 'at least three things the slice proved are required'
  } else {
    foreach ($p in @($provedRaw)) { if (-not (Test-Str $p)) { Add-Err 'E24' 'slice.proved' 'proved entries must be non-empty strings' } }
  }
}

# ---------------------------------------------------------------- report

$errors = @($script:Errors)
$warns  = @($script:Warn)
$strictFail = ($Strict -and $warns.Count -gt 0)

Write-Output ''
Write-Output ('  summary ' + $resources.Count + ' resource(s), ' + $steps.Count + ' loop step(s), ' + $pillars.Count + ' pillar(s), ' + $systems.Count + ' system(s), ' + $stages.Count + ' stage(s), ' + $currencyIds.Count + ' currency(ies), ' + $lootTableCount + ' loot table(s)')

if ($errors.Count -eq 0 -and -not $strictFail) {
  Write-Output ('RESULT  PASS - 0 error(s), ' + $warns.Count + ' warning(s)')
  foreach ($w in $warns) { Write-Output ('  ' + $w.Code + ' ' + $w.Where + ': ' + $w.Message) }
  exit 0
}

Write-Output ('RESULT  FAIL - ' + $errors.Count + ' error(s), ' + $warns.Count + ' warning(s)' + $(if ($strictFail) { ' (-Strict: warnings are failures)' } else { '' }))
foreach ($e in $errors) { Write-Output ('  ' + $e.Code + ' ' + $e.Where + ': ' + $e.Message) }
foreach ($w in $warns) { Write-Output ('  ' + $w.Code + ' ' + $w.Where + ': ' + $w.Message) }
if ($errors.Count -eq 0 -and $strictFail) {
  Write-Output '  the design is not refused for a defect; it carries warnings and -Strict was requested'
}
exit 1
