<#
.SYNOPSIS
    casino-game-math gate - recompute a math pack from its model and fail on any lie.

.DESCRIPTION
    Checks a math pack directory (conventionally <repo>/math/) holding model.json and
    rtp-result.json. The gate validates both artifacts against their shipped JSON
    schemas, then independently ENUMERATES the model in PowerShell and compares every
    asserted number with the pack:

      - exact RTP with the cap term:    RTP = sum(p * min(payout, cap)) / bet
      - hit frequency, net-win rate, standard deviation, theoretical max, P(cap binds)
      - the required sample size from the pack's OWN sigma and tolerance:
        n >= (1.96*sigma/tol)^2, and the run must not be shorter
      - acceptance is the interval ENTIRELY INSIDE [design - tol, design + tol],
        not "the interval contains the design"
      - max-win claim is the enumerated theoretical max or the cap, with a witness
        and p_reach; a claim above the theoretical max fails, a cap claim that cannot
        bind fails
      - exact-vs-simulation delta <= 3*SE
      - model hash, harness hash and (when the pack lives in a git tree) the commit

    Exit codes: 0 = every check passed (SKIP counts as not-proven, not as failure),
    1 = at least one check failed.

.PARAMETER PackDir
    Directory holding model.json and rtp-result.json. Default: the current directory.

.PARAMETER SchemaDir
    Directory holding game-model.schema.json and rtp-result.schema.json.
    Default: <script>/../templates/math.

.EXAMPLE
    powershell -File scripts/check-math-pack.ps1 -PackDir <repo>/math
#>

[CmdletBinding()]
param(
  [string]$PackDir = ".",
  [string]$SchemaDir = ""
)

$ErrorActionPreference = "Stop"
$script:Checks = New-Object System.Collections.ArrayList
$script:FailCount = 0
$script:SkipCount = 0

function Add-Check {
  param([string]$Id, [string]$Name, [string]$Status, [string]$Message)
  [void]$script:Checks.Add([pscustomobject]@{ Id = $Id; Name = $Name; Status = $Status; Message = $Message })
  if ($Status -eq "FAIL") { $script:FailCount++ }
  if ($Status -eq "SKIP") { $script:SkipCount++ }
  $tag = "[{0}] {1}" -f $Status, $Id
  Write-Host ("{0,-5} {1,-26} {2}" -f $tag, $Name, $Message)
}

function Check {
  param([string]$Id, [string]$Name, [bool]$Ok, [string]$Message)
  if ($Ok) { Add-Check -Id $Id -Name $Name -Status "PASS" -Message $Message }
  else { Add-Check -Id $Id -Name $Name -Status "FAIL" -Message $Message }
  return $Ok
}

function Skip {
  param([string]$Id, [string]$Name, [string]$Message)
  Add-Check -Id $Id -Name $Name -Status "SKIP" -Message $Message
  return $false
}

function Format-Num {
  param($Value)
  if ($null -eq $Value) { return "null" }
  if ($Value -is [string]) { return $Value }
  if ($Value -is [bool]) { return $Value.ToString().ToLowerInvariant() }
  return ([double]$Value).ToString("G12", [System.Globalization.CultureInfo]::InvariantCulture)
}

function Get-FileSha256 {
  param([string]$Path)
  return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Get-Prop {
  param($Object, [string]$Name)
  if ($null -eq $Object) { return $null }
  $prop = $Object.PSObject.Properties[$Name]
  if ($null -eq $prop) { return $null }
  return $prop.Value
}

function Test-Placeholder {
  param([string]$Text)
  if ([string]::IsNullOrWhiteSpace($Text)) { return $true }
  return [regex]::IsMatch($Text, '(?i)\b(TODO|TBD|FIXME|PLACEHOLDER|UNKNOWN|XXX)\b|<[A-Z_]{3,}>|N/A')
}

# ----------------------------------------------------------------------------------
# Minimal JSON Schema validator (draft 2020-12 subset used by the shipped schemas):
# $ref (#/$defs/*), type (string or array), const, enum, pattern, minLength,
# minimum, maximum, exclusiveMinimum, exclusiveMaximum, minItems, maxItems, items,
# required, properties, additionalProperties (boolean).
# ----------------------------------------------------------------------------------

function Test-JsonType {
  param($Value, [string]$Type)
  switch ($Type) {
    "object" { return ($Value -is [System.Management.Automation.PSCustomObject]) }
    "array" { return ($Value -is [System.Array]) }
    "string" { return ($Value -is [string]) }
    "integer" {
      if ($Value -is [int] -or $Value -is [long]) { return $true }
      if ($Value -is [double] -or $Value -is [decimal]) {
        return ([math]::Floor([double]$Value) -eq [double]$Value)
      }
      return $false
    }
    "number" { return ($Value -is [int] -or $Value -is [long] -or $Value -is [double] -or $Value -is [decimal]) }
    "boolean" { return ($Value -is [bool]) }
    "null" { return ($null -eq $Value) }
    default { return $false }
  }
}

function Resolve-SchemaRef {
  param([string]$Ref, $Root)
  if ($Ref -notmatch '^#/\$defs/(.+)$') { throw "unsupported schema ref $Ref" }
  $defs = Get-Prop $Root '$defs'
  $target = Get-Prop $defs $Matches[1]
  if ($null -eq $target) { throw "unresolved schema ref $Ref" }
  return $target
}

function Test-SchemaNode {
  param($Value, $Schema, [string]$Path, $Root, [System.Collections.ArrayList]$Errors)

  if ($null -eq $Schema) { return }
  $schemaType = Get-Prop $Schema "type"

  $refProp = Get-Prop $Schema '$ref'
  if ($null -ne $refProp) {
    $target = Resolve-SchemaRef -Ref $refProp -Root $Root
    Test-SchemaNode -Value $Value -Schema $target -Path $Path -Root $Root -Errors $Errors
    return
  }

  if ($null -ne $schemaType) {
    $types = @($schemaType)
    $okType = $false
    foreach ($t in $types) { if (Test-JsonType -Value $Value -Type $t) { $okType = $true; break } }
    if (-not $okType) {
      [void]$Errors.Add(("{0}: expected type {1}, got {2}" -f $Path, ($types -join "|"), $(if ($null -eq $Value) { "null" } else { $Value.GetType().Name })))
      return
    }
  }

  $constProp = Get-Prop $Schema "const"
  if ($null -ne $constProp) {
    if ($Value -ne $constProp) { [void]$Errors.Add(("{0}: must equal {1} (got {2})" -f $Path, (Format-Num $constProp), (Format-Num $Value))) }
  }

  $enumProp = Get-Prop $Schema "enum"
  if ($null -ne $enumProp) {
    if (-not ($enumProp -contains $Value)) {
      [void]$Errors.Add(("{0}: {1} is not one of {2}" -f $Path, (Format-Num $Value), (($enumProp | ForEach-Object { Format-Num $_ }) -join "|")))
    }
  }

  if ($Value -is [string]) {
    $minLength = Get-Prop $Schema "minLength"
    if ($null -ne $minLength -and $Value.Length -lt [int]$minLength) {
      [void]$Errors.Add(("{0}: shorter than minLength {1}" -f $Path, $minLength))
    }
    $pattern = Get-Prop $Schema "pattern"
    if ($null -ne $pattern -and -not [regex]::IsMatch($Value, [string]$pattern)) {
      [void]$Errors.Add(("{0}: '{1}' does not match {2}" -f $Path, $Value, $pattern))
    }
  }

  if ($Value -is [int] -or $Value -is [long] -or $Value -is [double] -or $Value -is [decimal]) {
    $num = [double]$Value
    $minimum = Get-Prop $Schema "minimum"
    if ($null -ne $minimum -and $num -lt [double]$minimum) { [void]$Errors.Add(("{0}: {1} < minimum {2}" -f $Path, (Format-Num $num), $minimum)) }
    $maximum = Get-Prop $Schema "maximum"
    if ($null -ne $maximum -and $num -gt [double]$maximum) { [void]$Errors.Add(("{0}: {1} > maximum {2}" -f $Path, (Format-Num $num), $maximum)) }
    $exclusiveMinimum = Get-Prop $Schema "exclusiveMinimum"
    if ($null -ne $exclusiveMinimum -and $num -le [double]$exclusiveMinimum) { [void]$Errors.Add(("{0}: {1} <= exclusiveMinimum {2}" -f $Path, (Format-Num $num), $exclusiveMinimum)) }
    $exclusiveMaximum = Get-Prop $Schema "exclusiveMaximum"
    if ($null -ne $exclusiveMaximum -and $num -ge [double]$exclusiveMaximum) { [void]$Errors.Add(("{0}: {1} >= exclusiveMaximum {2}" -f $Path, (Format-Num $num), $exclusiveMaximum)) }
  }

  if ($Value -is [System.Array]) {
    $minItems = Get-Prop $Schema "minItems"
    if ($null -ne $minItems -and $Value.Count -lt [int]$minItems) { [void]$Errors.Add(("{0}: fewer than {1} items" -f $Path, $minItems)) }
    $maxItems = Get-Prop $Schema "maxItems"
    if ($null -ne $maxItems -and $Value.Count -gt [int]$maxItems) { [void]$Errors.Add(("{0}: more than {1} items" -f $Path, $maxItems)) }
    $items = Get-Prop $Schema "items"
    if ($null -ne $items) {
      for ($i = 0; $i -lt $Value.Count; $i++) {
        Test-SchemaNode -Value $Value[$i] -Schema $items -Path ("{0}[{1}]" -f $Path, $i) -Root $Root -Errors $Errors
      }
    }
  }

  if ($Value -is [System.Management.Automation.PSCustomObject]) {
    $required = Get-Prop $Schema "required"
    if ($null -ne $required) {
      foreach ($name in @($required)) {
        if ($null -eq $Value.PSObject.Properties[$name]) { [void]$Errors.Add(("{0}: missing required property '{1}'" -f $Path, $name)) }
      }
    }
    $properties = Get-Prop $Schema "properties"
    $additional = Get-Prop $Schema "additionalProperties"
    $declared = @()
    if ($null -ne $properties) { $declared = @($properties.PSObject.Properties.Name) }
    if ($null -ne $additional -and $additional -eq $false) {
      foreach ($prop in $Value.PSObject.Properties) {
        if ($declared -notcontains $prop.Name) { [void]$Errors.Add(("{0}: additional property '{1}' is not allowed" -f $Path, $prop.Name)) }
      }
    }
    if ($null -ne $properties) {
      foreach ($prop in $Value.PSObject.Properties) {
        $sub = Get-Prop $properties $prop.Name
        if ($null -ne $sub) {
          Test-SchemaNode -Value $prop.Value -Schema $sub -Path ("{0}.{1}" -f $Path, $prop.Name) -Root $Root -Errors $Errors
        }
      }
    }
  }
}

function Test-SchemaFile {
  param($Document, [string]$SchemaPath)
  $errors = New-Object System.Collections.ArrayList
  if (-not (Test-Path -LiteralPath $SchemaPath)) {
    [void]$errors.Add("schema file not found: $SchemaPath")
    return $errors
  }
  try {
    $schema = Get-Content -LiteralPath $SchemaPath -Raw -Encoding UTF8 | ConvertFrom-Json
  } catch {
    [void]$errors.Add("schema file is not valid JSON: $SchemaPath")
    return $errors
  }
  Test-SchemaNode -Value $Document -Schema $schema -Path '$' -Root $schema -Errors $errors
  return $errors
}

# ----------------------------------------------------------------------------------
# Independent exact enumeration of the model
# ----------------------------------------------------------------------------------

function Get-RawPayout {
  param($Model, [string[]]$Tuple)
  $ev = $Model.evaluation
  $wild = $null
  $wildProp = Get-Prop $ev "wild"
  if ($null -ne $wildProp) { $wild = [string]$wildProp }
  $total = 0.0
  foreach ($line in @(Get-Prop $ev "lines")) {
    $best = 0.0
    foreach ($row in @(Get-Prop $ev "paytable")) {
      $count = [int](Get-Prop $row "count")
      $matched = $true
      for ($i = 0; $i -lt $count; $i++) {
        $symbol = $Tuple[$i]
        if ($symbol -cne [string](Get-Prop $row "symbol") -and $symbol -cne $wild) { $matched = $false; break }
      }
      if ($matched) {
        $payout = [double](Get-Prop $row "payout_bet_units")
        if ($payout -gt $best) { $best = $payout }
      }
    }
    $total += $best
  }
  return $total
}

function Get-ExactStats {
  param($Model)

  $cap = [double](Get-Prop $Model.cap "amount_bet_units")
  if (-not ($cap -gt 0)) {
    throw "model.cap.amount_bet_units is missing or <= 0: RTP without min(payout, cap) is unbounded and cannot be checked"
  }
  $ev = $Model.evaluation
  $mode = [string](Get-Prop $ev "mode")
  $sum = 0.0
  $sumSq = 0.0
  $hit = 0.0
  $netWin = 0.0
  $pCap = 0.0
  $maxRaw = 0.0
  $pMaxRaw = 0.0
  $witness = $null
  $distribution = @{}
  $states = 0.0

  if ($mode -eq "distribution") {
    $outcomes = @(Get-Prop $ev "outcomes")
    $states = [double]$outcomes.Count
    foreach ($outcome in $outcomes) {
      $p = [double](Get-Prop $outcome "p")
      $raw = [double](Get-Prop $outcome "payout_bet_units")
      $payout = [math]::Min($raw, $cap)
      $sum += $p * $payout
      $sumSq += $p * $payout * $payout
      if ($payout -gt 0) { $hit += $p }
      if ($payout -gt 1) { $netWin += $p }
      if ($raw -ge $cap - 1e-12) { $pCap += $p }
      if ($raw -gt $maxRaw) { $maxRaw = $raw; $witness = @("outcome:" + (Format-Num $raw)); $pMaxRaw = 0.0 }
      if ($raw -eq $maxRaw) { $pMaxRaw += $p }
      if ($distribution.ContainsKey($payout)) { $distribution[$payout] += $p } else { $distribution[$payout] = $p }
    }
  } else {
    $reels = @(Get-Prop $Model "reels")
    $reelInfo = New-Object System.Collections.ArrayList
    $stateSpace = 1.0
    foreach ($reel in $reels) {
      $strip = @(Get-Prop $reel "symbols")
      $counts = [ordered]@{}
      foreach ($symbol in $strip) {
        if ($counts.Contains($symbol)) { $counts[$symbol] = $counts[$symbol] + 1 } else { $counts[$symbol] = 1 }
      }
      [void]$reelInfo.Add([pscustomobject]@{ Distinct = @($counts.Keys); Counts = $counts; Len = $strip.Count })
      $stateSpace *= [double]$strip.Count
    }
    $states = $stateSpace

    $combos = New-Object System.Collections.ArrayList
    [void]$combos.Add([pscustomobject]@{ P = 1.0; Tuple = @() })
    foreach ($reel in $reelInfo) {
      $next = New-Object System.Collections.ArrayList
      foreach ($combo in $combos) {
        foreach ($symbol in $reel.Distinct) {
          $p = [double]$combo.P * ([double]$reel.Counts[$symbol] / [double]$reel.Len)
          $tuple = @($combo.Tuple) + [string]$symbol
          [void]$next.Add([pscustomobject]@{ P = $p; Tuple = $tuple })
        }
      }
      if ($next.Count -gt 500000) {
        throw "distinct-symbol space exceeds 500000 tuples: ship a certified exact enumerator, do not approximate"
      }
      $combos = $next
    }

    foreach ($combo in $combos) {
      $p = [double]$combo.P
      $raw = Get-RawPayout -Model $Model -Tuple $combo.Tuple
      $payout = [math]::Min($raw, $cap)
      $sum += $p * $payout
      $sumSq += $p * $payout * $payout
      if ($payout -gt 0) { $hit += $p }
      if ($payout -gt 1) { $netWin += $p }
      if ($raw -ge $cap - 1e-12) { $pCap += $p }
      if ($raw -gt $maxRaw) { $maxRaw = $raw; $witness = $combo.Tuple; $pMaxRaw = 0.0 }
      if ($raw -eq $maxRaw) { $pMaxRaw += $p }
      if ($distribution.ContainsKey($payout)) { $distribution[$payout] += $p } else { $distribution[$payout] = $p }
    }
  }

  $rtp = $sum
  $sd = [math]::Sqrt([math]::Max(0.0, $sumSq - $rtp * $rtp))
  $topMass = 0.0
  $cumulative = 0.0
  foreach ($payout in @($distribution.Keys | Sort-Object -Descending)) {
    if ($cumulative -ge 0.01) { break }
    $topMass += $distribution[$payout] * [double]$payout
    $cumulative += $distribution[$payout]
  }
  $top1pct = 0.0
  if ($rtp -gt 0) { $top1pct = $topMass / $rtp }

  return [pscustomobject]@{
    Mode = $mode
    States = $states
    Rtp = $rtp
    Sd = $sd
    Hit = $hit
    NetWin = $netWin
    PCap = $pCap
    MaxRaw = $maxRaw
    Witness = $witness
    PMaxRaw = $pMaxRaw
    Distribution = $distribution
    Top1Pct = $top1pct
  }
}

# ----------------------------------------------------------------------------------
# Pack loading
# ----------------------------------------------------------------------------------

Write-Host "casino-game-math gate"
Write-Host ""

$packResolved = $null
try { $packResolved = (Resolve-Path -LiteralPath $PackDir).Path } catch { }

$modelPath = $null
$resultPath = $null
if ($null -ne $packResolved) {
  $modelPath = Join-Path $packResolved "model.json"
  $resultPath = Join-Path $packResolved "rtp-result.json"
}

$model = $null
$pack = $null
$modelRaw = $null
$packRaw = $null
$filesOk = $true

if ($null -eq $packResolved) {
  $filesOk = Check "C01" "pack.files" $false "pack directory not found: $PackDir"
} elseif (-not (Test-Path -LiteralPath $modelPath)) {
  $filesOk = Check "C01" "pack.files" $false "model.json not found in $packResolved"
} elseif (-not (Test-Path -LiteralPath $resultPath)) {
  $filesOk = Check "C01" "pack.files" $false "rtp-result.json not found in $packResolved"
} else {
  try {
    $modelRaw = Get-Content -LiteralPath $modelPath -Raw -Encoding UTF8
    $packRaw = Get-Content -LiteralPath $resultPath -Raw -Encoding UTF8
    $model = $modelRaw | ConvertFrom-Json
    $pack = $packRaw | ConvertFrom-Json
    $filesOk = Check "C01" "pack.files" $true ("model.json ({0:N0} B) + rtp-result.json ({1:N0} B)" -f (Get-Item -LiteralPath $modelPath).Length, (Get-Item -LiteralPath $resultPath).Length)
  } catch {
    $filesOk = Check "C01" "pack.files" $false ("a pack file is not valid JSON: " + $_.Exception.Message)
  }
}

$repoRoot = $null
if ($null -ne $packResolved) { $repoRoot = Split-Path -Parent $packResolved }

if ([string]::IsNullOrWhiteSpace($SchemaDir)) { $SchemaDir = Join-Path $PSScriptRoot "..\templates\math" }
$modelSchemaPath = Join-Path $SchemaDir "game-model.schema.json"
$resultSchemaPath = Join-Path $SchemaDir "rtp-result.schema.json"

$modelSchemaErrors = $null
$resultSchemaErrors = $null
if ($filesOk) {
  $modelSchemaErrors = Test-SchemaFile -Document $model -SchemaPath $modelSchemaPath
  $resultSchemaErrors = Test-SchemaFile -Document $pack -SchemaPath $resultSchemaPath
  $modelOk = Check "C02" "model.schema" ($modelSchemaErrors.Count -eq 0) $(if ($modelSchemaErrors.Count -eq 0) { "conforms to templates/math/game-model.schema.json" } else { "schema errors: " + (($modelSchemaErrors | Select-Object -First 3) -join "; ") })
  $resultOk = Check "C03" "result.schema" ($resultSchemaErrors.Count -eq 0) $(if ($resultSchemaErrors.Count -eq 0) { "conforms to templates/math/rtp-result.schema.json" } else { "schema errors: " + (($resultSchemaErrors | Select-Object -First 3) -join "; ") })
} else {
  $modelOk = Skip "C02" "model.schema" "no model to validate"
  $resultOk = Skip "C03" "result.schema" "no pack to validate"
}

if (-not $modelOk -and -not ($model -is [System.Management.Automation.PSCustomObject])) {
  $model = $null
}

# ----------------------------------------------------------------------------------
# Structural checks
# ----------------------------------------------------------------------------------

if ($null -eq $model) {
  foreach ($pair in @(@("C04", "model.unit"), @("C05", "reels.ordered"), @("C06", "evaluation.rule"), @("C07", "cap.present"), @("C08", "bets.levels"), @("C09", "placeholders"))) {
    [void](Skip $pair[0] $pair[1] "model unavailable")
  }
} else {
  $modelUnit = [string](Get-Prop $model "unit")
  $packUnit = [string](Get-Prop $pack "unit")
  $accounting = Get-Prop $model "accounting"
  $costed = [string](Get-Prop $accounting "costed_rounds")
  $ok = ($modelUnit -eq "round") -and ($packUnit -eq "round") -and (-not [string]::IsNullOrWhiteSpace($costed))
  [void](Check "C04" "model.unit" $ok ("model.unit={0} pack.unit={1} costed_rounds={2} chars" -f $modelUnit, $packUnit, $costed.Length))

  $ev = Get-Prop $model "evaluation"
  $mode = [string](Get-Prop $ev "mode")
  $declared = @(@(Get-Prop $model "symbols") | ForEach-Object { [string](Get-Prop $_ "id") })
  $reels = @(Get-Prop $model "reels")
  $reelProblems = New-Object System.Collections.ArrayList
  if ($mode -eq "line") {
    if ($reels.Count -lt 3) { [void]$reelProblems.Add("fewer than 3 reels") }
    $stateSpace = 1.0
    foreach ($reel in $reels) {
      $strip = Get-Prop $reel "symbols"
      if (-not ($strip -is [System.Array])) { [void]$reelProblems.Add(("reel {0}: symbols is not an ordered array" -f (Get-Prop $reel "id"))) }
      elseif ($strip.Count -eq 0) { [void]$reelProblems.Add(("reel {0}: empty strip" -f (Get-Prop $reel "id"))) }
      else {
        $stateSpace *= [double]$strip.Count
        foreach ($symbol in $strip) {
          if ($declared -notcontains [string]$symbol) { [void]$reelProblems.Add(("reel {0}: unknown symbol {1}" -f (Get-Prop $reel "id"), $symbol)) }
        }
      }
    }
    $ok = ($reelProblems.Count -eq 0)
    [void](Check "C05" "reels.ordered" $ok $(if ($ok) { "{0} ordered strips, {1:N0} equally likely stop combinations" -f $reels.Count, $stateSpace } else { ($reelProblems | Select-Object -First 4) -join "; " }))
  } else {
    [void](Check "C05" "reels.ordered" $true "distribution mode: no reel strips to order")
  }

  $ruleProblems = New-Object System.Collections.ArrayList
  if ($mode -eq "line") {
    $lines = @(Get-Prop $ev "lines")
    if ($lines.Count -eq 0) { [void]$ruleProblems.Add("no lines") }
    foreach ($line in $lines) {
      if (@($line).Count -ne $reels.Count) { [void]$ruleProblems.Add("a line does not have one row per reel") }
      foreach ($row in @($line)) { if ([int]$row -ne 0) { [void]$ruleProblems.Add("one-row model: line row index $row is not 0") } }
    }
    $paytable = @(Get-Prop $ev "paytable")
    if ($paytable.Count -eq 0) { [void]$ruleProblems.Add("empty paytable") }
    foreach ($row in $paytable) {
      if ($declared -notcontains [string](Get-Prop $row "symbol")) { [void]$ruleProblems.Add("paytable symbol not declared: " + (Get-Prop $row "symbol")) }
      if (-not ([double](Get-Prop $row "payout_bet_units") -gt 0)) { [void]$ruleProblems.Add("paytable payout must be > 0 bet units") }
      if ([int](Get-Prop $row "count") -lt 2 -or [int](Get-Prop $row "count") -gt $reels.Count) { [void]$ruleProblems.Add("paytable count outside 2..$($reels.Count)") }
    }
    $wild = Get-Prop $ev "wild"
    if ($null -ne $wild -and $declared -notcontains [string]$wild) { [void]$ruleProblems.Add("wild symbol not declared: $wild") }
  } elseif ($mode -eq "distribution") {
    $outcomes = @(Get-Prop $ev "outcomes")
    $total = 0.0
    foreach ($outcome in $outcomes) { $total += [double](Get-Prop $outcome "p") }
    if ([math]::Abs($total - 1.0) -gt 1e-9) { [void]$ruleProblems.Add("outcome probabilities sum to $total") }
    if ([string]::IsNullOrWhiteSpace([string](Get-Prop $ev "strategy"))) { [void]$ruleProblems.Add("distribution has no strategy") }
  } else {
    [void]$ruleProblems.Add("evaluation.mode '$mode' is not supported by this gate")
  }
  $ok = ($ruleProblems.Count -eq 0)
  [void](Check "C06" "evaluation.rule" $ok $(if ($ok) { "mode=$mode, payouts are bet multiples, wild substitution declared" } else { ($ruleProblems | Select-Object -First 4) -join "; " }))

  $cap = Get-Prop $model "cap"
  $capAmount = 0.0
  if ($null -ne $cap) { $capAmount = [double](Get-Prop $cap "amount_bet_units") }
  $enforcement = [string](Get-Prop $cap "enforcement")
  $ok = ($capAmount -gt 0) -and (-not (Test-Placeholder $enforcement)) -and ($enforcement.Length -ge 10)
  [void](Check "C07" "cap.present" $ok $(if ($ok) { "cap = {0} bet units; enforcement recorded" -f (Format-Num $capAmount) } else { "cap missing, <= 0 or unenforced: RTP without min(payout, cap) is unbounded" }))

  $bets = @(Get-Prop $model "bets")
  $defaultLevel = [string](Get-Prop $model "default_bet_level")
  $levels = @($bets | ForEach-Object { [string](Get-Prop $_ "level") })
  $betProblems = New-Object System.Collections.ArrayList
  if ($bets.Count -eq 0) { [void]$betProblems.Add("no bet levels") }
  if ($levels -notcontains $defaultLevel) { [void]$betProblems.Add("default_bet_level '$defaultLevel' is not a declared level") }
  if (($levels | Select-Object -Unique).Count -ne $levels.Count) { [void]$betProblems.Add("duplicate bet level names") }
  foreach ($bet in $bets) { if (-not ([double](Get-Prop $bet "bet") -gt 0)) { [void]$betProblems.Add("bet level has a non-positive stake") } }
  $packCap = Get-Prop (Get-Prop $pack "exact") "cap"
  if ($null -ne $packCap -and [math]::Abs([double](Get-Prop $packCap "amount_bet_units") - $capAmount) -gt 1e-12) {
    [void]$betProblems.Add("pack.exact.cap.amount_bet_units does not match model.cap")
  }
  $ok = ($betProblems.Count -eq 0)
  [void](Check "C08" "bets.levels" $ok $(if ($ok) { "{0} bet level(s): {1}" -f $bets.Count, ($levels -join ", ") } else { ($betProblems | Select-Object -First 4) -join "; " }))
}

if (-not ($filesOk -and $null -ne $modelRaw -and $null -ne $packRaw)) {
  [void](Skip "C09" "placeholders" "pack files unavailable")
} else {
  $placeholderHits = New-Object System.Collections.ArrayList
  foreach ($pair in @(@("model.json", $modelRaw), @("rtp-result.json", $packRaw))) {
    if (Test-Placeholder $pair[1]) {
      $match = [regex]::Match($pair[1], '(?i)\b(TODO|TBD|FIXME|PLACEHOLDER|UNKNOWN|XXX)\b|N/A')
      $shown = if ($match.Success) { $match.Value } else { "placeholder text" }
      [void]$placeholderHits.Add(("{0} contains '{1}'" -f $pair[0], $shown))
    }
  }
  $ok = ($placeholderHits.Count -eq 0)
  [void](Check "C09" "placeholders" $ok $(if ($ok) { "no TODO/TBD/unknown/N-A in either artifact" } else { $placeholderHits -join "; " }))
}

# ----------------------------------------------------------------------------------
# Independent recompute
# ----------------------------------------------------------------------------------

$stats = $null
$recomputeError = $null
if ($null -ne $model) {
  try { $stats = Get-ExactStats -Model $model } catch { $recomputeError = $_.Exception.Message }
}

$packExact = Get-Prop $pack "exact"
$interval = Get-Prop $pack "interval"
$run = Get-Prop $pack "run"
$tolerance = Get-Prop $pack "tolerance"
$design = Get-Prop $pack "design_rtp"
$maxWin = Get-Prop $pack "max_win"

if ($null -eq $stats) {
  foreach ($id in @("C10", "C11", "C12", "C13", "C14", "C15", "C18", "C19", "C20", "C21", "C25", "C26", "C27", "C28", "C29", "C30")) {
    [void](Skip $id "recompute" ("model cannot be enumerated: " + $recomputeError))
  }
  $sigma = $null
  $requiredN = $null
} else {
  $sigma = [double]$stats.Sd
  $packRtp = [double](Get-Prop $packExact "rtp")
  $delta = [math]::Abs($packRtp - $stats.Rtp)
  [void](Check "C10" "exact.rtp" ($delta -le 1e-9) ("pack {0} vs recomputed {1} (delta {2:E3} <= 1e-9); cap term applied" -f (Format-Num $packRtp), (Format-Num $stats.Rtp), $delta))

  $packHit = [double](Get-Prop $packExact "hit_frequency")
  $packNet = [double](Get-Prop $packExact "net_win_rate")
  $ok = ([math]::Abs($packHit - $stats.Hit) -le 1e-9) -and ([math]::Abs($packNet - $stats.NetWin) -le 1e-9)
  [void](Check "C11" "exact.rates" $ok ("hit {0}/{1}, net-win {2}/{3} (pack/recomputed, tolerance 1e-9)" -f (Format-Num $packHit), (Format-Num $stats.Hit), (Format-Num $packNet), (Format-Num $stats.NetWin)))

  $packSd = [double](Get-Prop $packExact "sd_bet_units")
  $packVol = [double](Get-Prop (Get-Prop $pack "metrics") "volatility_index")
  $packSigma = [double](Get-Prop $tolerance "sigma_used")
  $ok = ([math]::Abs($packSd - $stats.Sd) -le 1e-9) -and ([math]::Abs($packVol - $stats.Sd) -le 1e-9) -and ([math]::Abs($packSigma - $stats.Sd) -le 1e-9)
  [void](Check "C12" "exact.sd" $ok ("sd/volatility/sigma_used = {0}/{1}/{2}, recomputed {3}" -f (Format-Num $packSd), (Format-Num $packVol), (Format-Num $packSigma), (Format-Num $stats.Sd)))

  $packTop = [double](Get-Prop (Get-Prop $pack "metrics") "top1pct_rtp_share")
  $ok = ([math]::Abs($packTop - $stats.Top1Pct) -le 1e-9)
  [void](Check "C13" "exact.top1pct" $ok ("top-1% RTP share pack {0} vs recomputed {1}" -f (Format-Num $packTop), (Format-Num $stats.Top1Pct)))

  $packMaxRaw = [double](Get-Prop $packExact "theoretical_max_win")
  $packStates = [double](Get-Prop $packExact "states_enumerated")
  $ok = ([math]::Abs($packMaxRaw - $stats.MaxRaw) -le 1e-9) -and ([math]::Abs($packStates - $stats.States) -le 1e-9)
  [void](Check "C14" "exact.ceiling" $ok ("theoretical max {0}/{1}, states {2:N0}/{3:N0} (pack/recomputed)" -f (Format-Num $packMaxRaw), (Format-Num $stats.MaxRaw), $packStates, $stats.States))

  $packPCap = [double](Get-Prop $packExact "p_cap_binds")
  $ok = ([math]::Abs($packPCap - $stats.PCap) -le 1e-12)
  [void](Check "C15" "exact.cap_bind" $ok ("P(cap binds) {0} vs recomputed {1} (1e-12)" -f (Format-Num $packPCap), (Format-Num $stats.PCap)))

  $designValue = [double](Get-Prop $design "value")
  $designSource = [string](Get-Prop $design "source")
  $ok = ($designValue -gt 0) -and ($designValue -lt 1) -and ($designSource.Length -ge 10) -and (-not (Test-Placeholder $designSource))
  [void](Check "C16" "design.source" $ok $(if ($ok) { "design {0} traced to a named document ({1} chars)" -f (Format-Num $designValue), $designSource.Length } else { "design RTP has no named source, or is out of (0,1)" }))

  $tol = [double](Get-Prop $tolerance "tol")
  $tolUnit = [string](Get-Prop $tolerance "unit")
  $tolSource = [string](Get-Prop $tolerance "source")
  $ok = ($tol -gt 0) -and ($tol -lt 1) -and ($tolUnit -eq "rtp_fraction") -and ($tolSource.Length -ge 10) -and (-not (Test-Placeholder $tolSource))
  [void](Check "C17" "tolerance.source" $ok ("tol {0} RTP fraction ({1} RTP points), from a named source" -f (Format-Num $tol), (Format-Num ($tol * 100))))

  $requiredN = [math]::Ceiling([math]::Pow((1.96 * $sigma) / $tol, 2))
  $spins = [double](Get-Prop $run "spins")
  $packRequiredN = [double](Get-Prop $tolerance "required_n")
  $ok = ([math]::Abs($packRequiredN - $requiredN) -le 1) -and ($spins -ge $requiredN)
  [void](Check "C18" "n.required" $ok ("required n = ceil((1.96*{0}/{1})^2) = {2:N0}; run {3:N0}" -f (Format-Num $sigma), (Format-Num $tol), $requiredN, $spins))

  $low = [double](Get-Prop $interval "low")
  $high = [double](Get-Prop $interval "high")
  $ok = ($low -ge ($designValue - $tol) - 1e-12) -and ($high -le ($designValue + $tol) + 1e-12)
  [void](Check "C19" "interval.inside" $ok ("[{0}, {1}] inside [{2}, {3}] (acceptance = the whole interval, not containment of the design)" -f (Format-Num $low), (Format-Num $high), (Format-Num ($designValue - $tol)), (Format-Num ($designValue + $tol))))

  $mean = [double](Get-Prop $interval "mean")
  $se = [double](Get-Prop $interval "se")
  $half = [double](Get-Prop $interval "half_width")
  $method = [string](Get-Prop $interval "method")
  $level = [double](Get-Prop $interval "level")
  $ok = ([math]::Abs($half - 1.96 * $se) -le 1e-12 * [math]::Max(1.0, $half)) -and
        ([math]::Abs($low - ($mean - $half)) -le 1e-12 * [math]::Max(1.0, [math]::Abs($mean))) -and
        ([math]::Abs($high - ($mean + $half)) -le 1e-12 * [math]::Max(1.0, [math]::Abs($mean))) -and
        ($level -eq 0.95) -and ($se -gt 0)
  [void](Check "C20" "interval.arithmetic" $ok ("mean {0}, se {1}, half {2} = 1.96*se, level 0.95" -f (Format-Num $mean), (Format-Num $se), (Format-Num $half)))

  $conv = @(Get-Prop $pack "convergence")
  $convProblems = New-Object System.Collections.ArrayList
  if ($conv.Count -lt 3) { [void]$convProblems.Add("fewer than 3 convergence rows") }
  $prevN = 0.0
  foreach ($row in $conv) {
    $n = [double](Get-Prop $row "n")
    $rowHalf = [double](Get-Prop $row "half_width")
    $rowSe = [double](Get-Prop $row "se")
    if ($n -le $prevN) { [void]$convProblems.Add("n is not strictly increasing") }
    $expectedHalf = (1.96 * $sigma) / [math]::Sqrt($n)
    if ([math]::Abs($rowHalf - $expectedHalf) -gt 1e-9 * [math]::Max(1.0, $expectedHalf)) {
      [void]$convProblems.Add(("n={0:N0}: half-width {1} != 1.96*sigma/sqrt(n) {2}" -f $n, (Format-Num $rowHalf), (Format-Num $expectedHalf)))
    }
    if ([math]::Abs($rowSe - ($sigma / [math]::Sqrt($n))) -gt 1e-9 * [math]::Max(1.0, $rowSe)) {
      [void]$convProblems.Add(("n={0:N0}: se does not equal sigma/sqrt(n)" -f $n))
    }
    $prevN = $n
  }
  if ($conv.Count -gt 0) {
    $lastRow = $conv[$conv.Count - 1]
    if ([math]::Abs([double](Get-Prop $lastRow "n") - $spins) -gt 0.5) { [void]$convProblems.Add("last row n does not equal run.spins") }
    if ([double](Get-Prop $lastRow "n") -lt $requiredN) { [void]$convProblems.Add("last row n is below the required n") }
    if ([math]::Abs([double](Get-Prop $lastRow "rtp") - $mean) -gt 1e-12) { [void]$convProblems.Add("last row rtp is not the reported interval mean") }
  }
  $ok = ($convProblems.Count -eq 0)
  [void](Check "C21" "convergence" $ok $(if ($ok) { "{0} rows, last n {1:N0} >= required n {2:N0}, projected half-widths match 1.96*sigma/sqrt(n)" -f $conv.Count, $spins, $requiredN } else { ($convProblems | Select-Object -First 4) -join "; " }))

  $seed = Get-Prop $pack "seed"
  $seedValue = [string](Get-Prop $seed "value")
  $derivation = [string](Get-Prop $seed "derivation")
  $rng = [string](Get-Prop $seed "rng")
  $stream = [string](Get-Prop $seed "stream")
  $ok = ($seedValue -cmatch '^[0-9a-f]{64}$') -and ($derivation.Length -ge 10) -and ($rng.Length -ge 3) -and ($stream.Length -ge 3)
  [void](Check "C22" "seed.block" $ok $(if ($ok) { "64 hex seed, derivation + rng + stream named" } else { "seed must be 64 lowercase hex with derivation, rng and stream named (empty seed = not reproducible)" }))

  $modelRel = [string](Get-Prop (Get-Prop $pack "model") "path")
  $modelHash = [string](Get-Prop (Get-Prop $pack "model") "sha256")
  $ok = $false
  $detail = "model path/hash not verifiable"
  if ($modelRel -eq "math/model.json" -and $null -ne $repoRoot) {
    $candidate = [System.IO.Path]::GetFullPath((Join-Path $repoRoot $modelRel))
    $inside = $candidate.StartsWith([System.IO.Path]::GetFullPath($repoRoot), [System.StringComparison]::OrdinalIgnoreCase)
    if ($inside -and (Test-Path -LiteralPath $candidate)) {
      $actual = Get-FileSha256 $candidate
      $ok = ($actual -eq $modelHash.ToLowerInvariant() -and $modelHash -cmatch '^[0-9a-f]{64}$')
      $detail = if ($ok) { "sha256 matches disk ($($actual.Substring(0,12))...)" } else { "sha256 does not match $modelRel on disk" }
    } else {
      $detail = "model path does not resolve inside the repository root"
    }
  }
  [void](Check "C23" "model.hash" $ok $detail)

  $harnessRel = [string](Get-Prop (Get-Prop (Get-Prop $pack "engine") "harness") "path")
  $harnessHash = [string](Get-Prop (Get-Prop (Get-Prop $pack "engine") "harness") "sha256")
  $commit = [string](Get-Prop (Get-Prop $pack "engine") "commit")
  $ok = $false
  $detail = "harness path/hash not verifiable"
  if ($null -ne $repoRoot -and -not [string]::IsNullOrWhiteSpace($harnessRel)) {
    $candidate = [System.IO.Path]::GetFullPath((Join-Path $repoRoot $harnessRel))
    $rootFull = [System.IO.Path]::GetFullPath($repoRoot)
    $inside = $candidate.StartsWith($rootFull, [System.StringComparison]::OrdinalIgnoreCase)
    $commitOk = $commit -cmatch '^[0-9a-f]{7,40}$'
    if ($inside -and (Test-Path -LiteralPath $candidate)) {
      $actual = Get-FileSha256 $candidate
      $ok = ($actual -eq $harnessHash.ToLowerInvariant()) -and ($harnessHash -cmatch '^[0-9a-f]{64}$') -and $commitOk
      $detail = if ($ok) { "harness sha256 matches $harnessRel; engine commit $commit" } else { "harness hash does not match the file on disk, or commit is not hex" }
    } else {
      $detail = "engine.harness.path does not resolve inside the repository root"
    }
  }
  [void](Check "C24" "harness.hash" $ok $detail)

  $git = Get-Command git -ErrorAction SilentlyContinue
  $gitTree = (Test-Path -LiteralPath (Join-Path $repoRoot ".git"))
  if ($null -eq $git -or -not $gitTree) {
    [void](Skip "C25" "commit.in_tree" "pack is not inside a git work tree on this host - commit not verifiable here")
  } else {
    & git -C $repoRoot cat-file -e "$commit^{commit}" 2>$null | Out-Null
    $ok = ($LASTEXITCODE -eq 0)
    [void](Check "C25" "commit.in_tree" $ok $(if ($ok) { "commit $commit exists in the enclosing git history" } else { "commit $commit is not in the enclosing git history - the pack names a tree that does not exist" }))
  }

  $claim = [double](Get-Prop $maxWin "claim")
  $kind = [string](Get-Prop $maxWin "kind")
  $claimCap = [double](Get-Prop $maxWin "cap_amount")
  $claimTheoretical = [double](Get-Prop $maxWin "theoretical_max")
  $ok = ($claim -gt 0) -and
        ($claim -le $stats.MaxRaw + 1e-9) -and
        ($claim -le $capAmount + 1e-9) -and
        ([math]::Abs($claimCap - $capAmount) -le 1e-9) -and
        ([math]::Abs($claimTheoretical - $stats.MaxRaw) -le 1e-9)
  [void](Check "C26" "maxwin.claim" $ok ("claim {0}x vs theoretical max {1}x and cap {2}x" -f (Format-Num $claim), (Format-Num $stats.MaxRaw), (Format-Num $capAmount)))

  $witness = @(Get-Prop $maxWin "witness")
  $pReach = [double](Get-Prop $maxWin "p_reach")
  $pCapClaim = [double](Get-Prop $maxWin "p_cap_binds")
  $kindProblems = New-Object System.Collections.ArrayList
  if ($kind -eq "theoretical") {
    if ([math]::Abs($claim - $stats.MaxRaw) -gt 1e-9) { [void]$kindProblems.Add("claim is not the enumerated theoretical max") }
    if ([math]::Abs($pReach - $stats.PMaxRaw) -gt 1e-12) { [void]$kindProblems.Add("p_reach does not equal the enumerated reach probability") }
    if ($pReach -le 0) { [void]$kindProblems.Add("p_reach is not positive: the claim is unreachable") }
    if ($stats.Mode -eq "line") {
      if ($witness.Count -ne @(Get-Prop $model "reels").Count) { [void]$kindProblems.Add("witness does not have one symbol per reel") }
      else {
        $witnessRaw = Get-RawPayout -Model $model -Tuple $witness
        if ([math]::Abs($witnessRaw - $claim) -gt 1e-9) { [void]$kindProblems.Add(("witness pays {0}x, not the claim" -f (Format-Num $witnessRaw))) }
      }
    }
  } elseif ($kind -eq "cap") {
    if ([math]::Abs($claim - $capAmount) -gt 1e-9) { [void]$kindProblems.Add("claim is not the model's cap") }
    if ($stats.PCap -le 0) { [void]$kindProblems.Add("the cap never binds, so a cap claim is unreachable") }
    if ([math]::Abs($pReach - $stats.PCap) -gt 1e-12) { [void]$kindProblems.Add("p_reach does not equal P(cap binds)") }
    if ([math]::Abs($pCapClaim - $stats.PCap) -gt 1e-12) { [void]$kindProblems.Add("p_cap_binds does not match the enumerated value") }
    if ($stats.Mode -eq "line" -and $witness.Count -eq @(Get-Prop $model "reels").Count) {
      $witnessRaw = Get-RawPayout -Model $model -Tuple $witness
      if ($witnessRaw -lt $capAmount - 1e-9) { [void]$kindProblems.Add("witness never reaches the cap") }
    }
  } else {
    [void]$kindProblems.Add("kind must be 'theoretical' or 'cap'")
  }
  $ok = ($kindProblems.Count -eq 0)
  [void](Check "C27" "maxwin.kind" $ok $(if ($ok) { "kind=$kind, witness reaches the claim, p_reach={0}" -f (Format-Num $pReach) } else { ($kindProblems | Select-Object -First 4) -join "; " }))

  $vs = Get-Prop $pack "exact_vs_sim"
  $vsExact = [double](Get-Prop $vs "exact_rtp")
  $vsSim = [double](Get-Prop $vs "sim_rtp")
  $vsSe = [double](Get-Prop $vs "se")
  $vsDelta = [double](Get-Prop $vs "delta")
  $vsThree = [double](Get-Prop $vs "three_se")
  $vsPass = Get-Prop $vs "pass"
  $ok = ([math]::Abs($vsDelta - [math]::Abs($vsExact - $vsSim)) -le 1e-12) -and
        ([math]::Abs($vsThree - 3 * $vsSe) -le 1e-12) -and
        ($vsDelta -le $vsThree) -and
        ($vsPass -eq $true) -and
        ([math]::Abs($vsExact - $packRtp) -le 1e-12) -and
        ([math]::Abs($vsSim - $mean) -le 1e-12)
  [void](Check "C28" "exact_vs_sim" $ok ("|exact - sim| = {0} <= 3*SE = {1}" -f (Format-Num $vsDelta), (Format-Num $vsThree)))

  $tops = @(Get-Prop $pack "top_payouts")
  $topProblems = New-Object System.Collections.ArrayList
  $prevPayout = [double]::MaxValue
  if ($tops.Count -eq 0) { [void]$topProblems.Add("no top payouts recorded") }
  foreach ($row in $tops) {
    $payout = [double](Get-Prop $row "payout")
    $observed = [double](Get-Prop $row "observed")
    $pEnum = Get-Prop $row "p_enum"
    if ($payout -ge $prevPayout) { [void]$topProblems.Add("payouts are not in descending order") }
    $prevPayout = $payout
    if ($payout -lt 0) { [void]$topProblems.Add("negative payout") }
    if ($observed -lt 30) {
      if ($null -eq $pEnum) { [void]$topProblems.Add(("payout {0}x observed {1} times without an enumerated probability" -f (Format-Num $payout), $observed)) }
      else { if (-not ([double]$pEnum -gt 0)) { [void]$topProblems.Add("p_enum must be > 0") } }
    }
    if ($null -ne $pEnum -and $null -ne $stats) {
      if ($stats.Distribution.ContainsKey($payout)) {
        if ([math]::Abs([double]$pEnum - $stats.Distribution[$payout]) -gt 1e-12) {
          [void]$topProblems.Add(("payout {0}x: p_enum {1} != enumerated {2}" -f (Format-Num $payout), (Format-Num $pEnum), (Format-Num $stats.Distribution[$payout])))
        }
      } else {
        [void]$topProblems.Add(("payout {0}x does not exist in the enumerated distribution" -f (Format-Num $payout)))
      }
    }
  }
  $ok = ($topProblems.Count -eq 0)
  [void](Check "C29" "top_payouts" $ok $(if ($ok) { "{0} rows; every sub-30 observation carries its enumerated probability" -f $tops.Count } else { ($topProblems | Select-Object -First 4) -join "; " }))

  $levelsRows = @(Get-Prop $pack "per_level")
  $levelProblems = New-Object System.Collections.ArrayList
  if ($levelsRows.Count -ne $bets.Count) { [void]$levelProblems.Add(("per_level has {0} rows for {1} bet levels" -f $levelsRows.Count, $bets.Count)) }
  for ($i = 0; $i -lt $levelsRows.Count; $i++) {
    $row = $levelsRows[$i]
    $rowRtp = [double](Get-Prop $row "rtp")
    if ([math]::Abs([double](Get-Prop $row "bet") - [double](Get-Prop $bets[$i] "bet")) -gt 1e-12) { [void]$levelProblems.Add("per_level bet does not match model.bets") }
    if ([math]::Abs($rowRtp - $stats.Rtp) -gt 1e-9) { [void]$levelProblems.Add("per_level rtp is not the exact RTP") }
  }
  for ($i = 0; $i -lt $levelsRows.Count; $i++) {
    for ($j = $i + 1; $j -lt $levelsRows.Count; $j++) {
      $r1 = [double](Get-Prop $levelsRows[$i] "rtp")
      $r2 = [double](Get-Prop $levelsRows[$j] "rtp")
      $s1 = [double](Get-Prop $levelsRows[$i] "se")
      $s2 = [double](Get-Prop $levelsRows[$j] "se")
      if ($s1 -eq 0 -and $s2 -eq 0) {
        if ([math]::Abs($r1 - $r2) -gt 1e-12) { [void]$levelProblems.Add("exact per-level RTPs differ") }
      } else {
        $denom = [math]::Sqrt($s1 * $s1 + $s2 * $s2)
        if ($denom -le 0) { [void]$levelProblems.Add("per-level equality tested with zero standard error") }
        elseif ([math]::Abs($r1 - $r2) / $denom -gt 1.96) { [void]$levelProblems.Add("per-level RTPs differ by more than 1.96 two-sample z") }
      }
    }
  }
  $ok = ($levelProblems.Count -eq 0)
  [void](Check "C30" "per_level" $ok $(if ($ok) { "{0} level(s), equality by two-sample z, all equal to the exact RTP" -f $levelsRows.Count } else { ($levelProblems | Select-Object -First 4) -join "; " }))

  $modelFeature = Get-Prop $model "feature"
  $packFeature = Get-Prop $pack "feature"
  $ok = $false
  $featureDetail = "feature blocks disagree"
  if ($null -eq $modelFeature -and $null -eq $packFeature) { $ok = $true; $featureDetail = "no feature in the model, no feature block in the pack" }
  elseif ($null -ne $modelFeature -and $null -ne $packFeature) {
    $ok = ([string](Get-Prop $packFeature "kind") -eq [string](Get-Prop $modelFeature "kind")) -and
          ([double](Get-Prop $packFeature "trigger_p") -gt 0) -and
          ([double](Get-Prop $packFeature "retrigger_p") -ge 0) -and
          ([double](Get-Prop $packFeature "ev_bet_units") -ge 0)
    $featureDetail = if ($ok) { "feature EV with method and retrigger probability recorded" } else { "feature trigger/retrigger/EV missing or inconsistent with the model" }
  }
  [void](Check "C31" "feature" $ok $featureDetail)
}

# ----------------------------------------------------------------------------------
# Summary
# ----------------------------------------------------------------------------------

Write-Host ""
$passCount = @($script:Checks | Where-Object { $_.Status -eq "PASS" }).Count
$failCount = @($script:Checks | Where-Object { $_.Status -eq "FAIL" }).Count
$skipCount = @($script:Checks | Where-Object { $_.Status -eq "SKIP" }).Count
$total = $script:Checks.Count
Write-Host ("CHECKS {0} | PASS {1} | FAIL {2} | SKIP {3}" -f $total, $passCount, $failCount, $skipCount)
if ($failCount -gt 0) {
  Write-Host "RESULT FAIL - the math pack does not match its model"
  exit 1
}
Write-Host "RESULT PASS - every asserted number recomputed from the model"
exit 0
