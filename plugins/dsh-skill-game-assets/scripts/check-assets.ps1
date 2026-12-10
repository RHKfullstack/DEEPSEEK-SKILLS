#Requires -Version 5.1
<#
.SYNOPSIS
  game-assets gate. Validates assets/asset-manifest.json against the repository tree.

.DESCRIPTION
  Class B artifact gate for the game-assets skill. It checks the licence / provenance
  record and its consistency with the files that actually ship. What it can decide:
  required fields, closed licence vocabulary, attribution completeness, licence document
  presence, byte hashes, source/import/build layering, naming, import presets, audio bus
  graph and loudness measurement, font coverage against declared locales, and files that
  sit in the import tree with no record. What it cannot decide: whether a licence is
  legally sufficient for a distribution model, and whether the art is good.

  Exit codes:
    0  all checks pass (warnings allowed unless -Strict)
    1  at least one error: the project must not ship
    2  usage error: -Root is not a directory

.PARAMETER Root
  Project root. Default: current directory.

.PARAMETER Manifest
  Manifest path relative to -Root. Default: assets/asset-manifest.json

.PARAMETER Strict
  Treat warnings as errors.

.PARAMETER NoHash
  Skip sha256 verification against the bytes on disk. Reduced assurance; printed as a
  warning. Use only where binary assets are not fetched (for example an LFS checkout).

.PARAMETER Json
  Machine-readable output.

.EXAMPLE
  powershell -File scripts/check-assets.ps1 -Root .

.EXAMPLE
  powershell -File scripts/check-assets.ps1 -Root . -Strict
#>
[CmdletBinding()]
param(
  [string]$Root = '.',
  [string]$Manifest = 'assets/asset-manifest.json',
  [switch]$Strict,
  [switch]$NoHash,
  [switch]$Json
)

Set-StrictMode -Off
$ErrorActionPreference = 'Stop'

$script:Findings = New-Object 'System.Collections.Generic.List[object]'
$script:RootFull = $null
$script:ImportRoot = ''
$script:SourceRoot = ''
$script:BuildRoot = ''
$script:AssetPaths = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
$script:AssetCount = 0
$script:ImportSettingsCount = 0

# ---------------------------------------------------------------- licence vocabulary
# Closed set. Document = a licence file must exist in the repo.
# Attribution = a credit line is legally required. ShareAlike = adaptation needs review.
# NeedsHolder = the grant must name the party who granted it.
$script:LicenceRules = [ordered]@{
  'CC0-1.0'      = @{ Attribution = $false; Document = $false; ShareAlike = $false; NeedsHolder = $false; Tokens = @('CC0') }
  'CC-BY-4.0'    = @{ Attribution = $true;  Document = $false; ShareAlike = $false; NeedsHolder = $false; Tokens = @('CC-BY', 'CC BY') }
  'CC-BY-3.0'    = @{ Attribution = $true;  Document = $false; ShareAlike = $false; NeedsHolder = $false; Tokens = @('CC-BY', 'CC BY') }
  'CC-BY-SA-4.0' = @{ Attribution = $true;  Document = $true;  ShareAlike = $true;  NeedsHolder = $false; Tokens = @('CC-BY-SA', 'CC BY-SA') }
  'CC-BY-SA-3.0' = @{ Attribution = $true;  Document = $true;  ShareAlike = $true;  NeedsHolder = $false; Tokens = @('CC-BY-SA', 'CC BY-SA') }
  'OGA-BY-3.0'   = @{ Attribution = $true;  Document = $false; ShareAlike = $false; NeedsHolder = $false; Tokens = @('OGA-BY', 'OGA BY') }
  'OFL-1.1'      = @{ Attribution = $true;  Document = $true;  ShareAlike = $false; NeedsHolder = $false; Tokens = @('OFL', 'SIL Open Font License') }
  'MIT'          = @{ Attribution = $true;  Document = $true;  ShareAlike = $false; NeedsHolder = $false; Tokens = @('MIT') }
  'purchased'    = @{ Attribution = $false; Document = $true;  ShareAlike = $false; NeedsHolder = $true;  Tokens = @() }
  'commissioned' = @{ Attribution = $false; Document = $true;  ShareAlike = $false; NeedsHolder = $true;  Tokens = @() }
  'in-house'     = @{ Attribution = $false; Document = $false; ShareAlike = $false; NeedsHolder = $false; Tokens = @() }
  'generated'    = @{ Attribution = $false; Document = $true;  ShareAlike = $false; NeedsHolder = $true;  Tokens = @() }
}

$script:LicenceIndex = @{}
foreach ($k in $script:LicenceRules.Keys) {
  $script:LicenceIndex[$k.ToLowerInvariant()] = $script:LicenceRules[$k]
}

$script:ValidKinds = @('sprite', 'texture', 'model', 'audio', 'font', 'ui')
$script:ValidRoles = @('master', 'music', 'sfx', 'ui', 'voice', 'ambient')

# ---------------------------------------------------------------- output helpers
function Add-F {
  param(
    [ValidateSet('ERROR', 'WARNING')] [string]$Severity,
    [string]$Code,
    [string]$Where,
    [string]$Message
  )
  $script:Findings.Add([pscustomobject]@{
      severity = $Severity
      code     = $Code
      where    = $Where
      message  = $Message
    })
}

function Format-Finding {
  param($Finding)
  $loc = $Finding.where
  if ([string]::IsNullOrWhiteSpace($loc)) { $loc = '-' }
  return ('  {0}  {1}  {2}' -f $Finding.code, $loc, $Finding.message)
}

# ---------------------------------------------------------------- value helpers
function Get-Prop {
  param($Obj, [string]$Name)
  if ($null -eq $Obj) { return $null }
  if ($Obj -is [string]) { return $null }
  $p = $Obj.PSObject.Properties[$Name]
  if ($null -eq $p) { return $null }
  return $p.Value
}

function As-Array {
  param($Value)
  $out = @()
  if ($null -ne $Value) { $out = @($Value) }
  return , $out
}

function Test-Blank {
  param($Value)
  if ($null -eq $Value) { return $true }
  if ($Value -is [string]) { return [string]::IsNullOrWhiteSpace($Value) }
  return $false
}

function Test-Placeholder {
  param($Value)
  if ($null -eq $Value) { return $false }
  if (-not ($Value -is [string])) { return $false }
  $t = $Value.Trim()
  if ($t -eq '') { return $true }
  $low = $t.ToLowerInvariant()
  $exact = @('todo', 'tbd', 'fixme', 'xxx', 'unknown', 'n/a', 'na', 'none', 'null', '-', '?', '...', 'placeholder', 'change me', 'changeme')
  if ($exact -contains $low) { return $true }
  if ($low -match '^replace[: ]') { return $true }
  if ($t -match '^<.+>$') { return $true }
  if ($t -match '\b(TODO|TBD|FIXME)\b') { return $true }
  return $false
}

function Test-RequireText {
  param($Obj, [string]$Field, [string]$Where, [string]$Hint)
  $v = Get-Prop $Obj $Field
  $at = '{0}.{1}' -f $Where, $Field
  if (Test-Blank $v) {
    Add-F ERROR E03 $at ('missing required field. ' + $Hint)
    return $null
  }
  if (-not ($v -is [string])) {
    Add-F ERROR E03 $at 'must be a string'
    return $null
  }
  if (Test-Placeholder $v) {
    Add-F ERROR E03 $at ('placeholder value "' + $v + '". ' + $Hint)
    return $null
  }
  return $v
}

function Test-Number {
  param($Value)
  if ($null -eq $Value) { return $false }
  $t = $Value.GetType()
  return ($t -eq [int] -or $t -eq [long] -or $t -eq [double] -or $t -eq [decimal] -or $t -eq [single])
}

function Test-Integer {
  param($Value)
  if ($null -eq $Value) { return $false }
  $t = $Value.GetType()
  return ($t -eq [int] -or $t -eq [long])
}

# ---------------------------------------------------------------- path helpers
function Normalize-Rel {
  param([string]$Path)
  if ($null -eq $Path) { return '' }
  $q = $Path.Trim() -replace '\\', '/'
  while ($q.StartsWith('./')) { $q = $q.Substring(2) }
  $q = $q -replace '/{2,}', '/'
  while ($q.StartsWith('/')) { $q = $q.Substring(1) }
  return $q
}

function Normalize-RootRel {
  param([string]$Path)
  $q = Normalize-Rel $Path
  if ($q -eq '') { return '' }
  if (-not $q.EndsWith('/')) { $q = $q + '/' }
  return $q
}

function Get-FullFromRel {
  param([string]$Rel)
  $sep = [System.IO.Path]::DirectorySeparatorChar
  $local = $Rel -replace '/', $sep
  return [System.IO.Path]::GetFullPath((Join-Path $script:RootFull $local))
}

function Test-FileExistsRel {
  param([string]$Rel)
  if ([string]::IsNullOrWhiteSpace($Rel)) { return $false }
  try {
    $full = Get-FullFromRel $Rel
  }
  catch {
    return $false
  }
  return (Test-Path -LiteralPath $full -PathType Leaf)
}

function Get-RelFromFull {
  param([string]$Full)
  $sepChars = [char[]]@([System.IO.Path]::DirectorySeparatorChar, [char]'/')
  $rootTrim = $script:RootFull.TrimEnd($sepChars)
  $f = [System.IO.Path]::GetFullPath($Full)
  if ($f.StartsWith($rootTrim, [System.StringComparison]::OrdinalIgnoreCase)) {
    $out = $f.Substring($rootTrim.Length)
    $out = $out.TrimStart($sepChars)
    return ($out -replace '\\', '/')
  }
  return ($Full -replace '\\', '/')
}

function Test-UnderRoot {
  param([string]$Rel, [string]$RootRel)
  if ($RootRel -eq '' -or $Rel -eq '') { return $false }
  return $Rel.StartsWith($RootRel, [System.StringComparison]::OrdinalIgnoreCase)
}

function Test-NameSegment {
  param([string]$Segment)
  if ($Segment -eq '') { return $true }
  return ($Segment -match '^[a-z0-9][a-z0-9_-]*$')
}

function Test-FileName {
  param([string]$Name, [string]$Where)
  if ($Name -cne $Name.ToLowerInvariant()) {
    Add-F ERROR E16 $Where ('"' + $Name + '" has an uppercase character. Lowercase only: rename the file and update the manifest.')
  }
  if ($Name -match '\s') {
    Add-F ERROR E16 $Where ('"' + $Name + '" contains whitespace. Use underscores.')
  }
  if ($Name -notmatch '^[a-z0-9][a-z0-9_]*\.[a-z0-9]{1,8}$') {
    Add-F ERROR E16 $Where ('"' + $Name + '" is not <name>.<lowercase ext> using [a-z0-9_] only.')
  }
  $base = [System.IO.Path]::GetFileNameWithoutExtension($Name)
  if ($base -match '(^|_)(final|fixed|copy|old|new|temp|tmp|backup|untitled)(_|$)') {
    Add-F ERROR E16 $Where ('"' + $Name + '" carries a version-noise token (final/fixed/copy/old/new/temp/backup/untitled). Version lives in the source-control history, not the filename.')
  }
  if ($base -match '_v[0-9]+') {
    Add-F ERROR E16 $Where ('"' + $Name + '" carries a version suffix (_v2). Delete it and re-record the hash.')
  }
}

# ---------------------------------------------------------------- manifest load
function Read-Manifest {
  param([string]$Path)
  $raw = Get-Content -LiteralPath $Path -Raw -Encoding UTF8
  if ([string]::IsNullOrWhiteSpace($raw)) {
    Add-F ERROR E01 '(manifest)' 'file is empty. Create it from templates/asset-manifest.template.json.'
    return $null
  }
  try {
    return ($raw | ConvertFrom-Json)
  }
  catch {
    Add-F ERROR E01 '(manifest)' ('not valid JSON: ' + $_.Exception.Message)
    return $null
  }
}

# ---------------------------------------------------------------- checks: manifest head
function Check-Head {
  param($m)
  if ($null -eq $m) { return }
  $schema = Get-Prop $m 'schemaVersion'
  if (Test-Blank $schema) {
    Add-F ERROR E01 'schemaVersion' 'missing. Required value: game-assets/1'
  }
  elseif (-not ($schema -is [string]) -or $schema -ne 'game-assets/1') {
    Add-F ERROR E01 'schemaVersion' ('is "' + $schema + '", expected game-assets/1. Update the manifest to the current schema.')
  }

  $project = Get-Prop $m 'project'
  if (Test-Blank $project) {
    Add-F ERROR E01 'project' 'missing. Name the project the records belong to.'
  }
  elseif (Test-Placeholder $project) {
    Add-F ERROR E01 'project' ('placeholder value "' + $project + '". Name the project.')
  }

  $assets = As-Array (Get-Prop $m 'assets')
  if ($assets.Count -eq 0) {
    Add-F ERROR E01 'assets' 'empty. A project with assets must record them; an empty manifest shipped as proof is not a record.'
  }
  $script:AssetCount = $assets.Count
}

# ---------------------------------------------------------------- checks: layers
function Check-Layers {
  param($m)
  $layers = Get-Prop $m 'layers'
  if ($null -eq $layers) {
    Add-F ERROR E02 'layers' 'missing. Declare sourceRoot, importRoot, buildRoot.'
    return
  }
  $src = Normalize-RootRel (Get-Prop $layers 'sourceRoot')
  $imp = Normalize-RootRel (Get-Prop $layers 'importRoot')
  $bld = Normalize-RootRel (Get-Prop $layers 'buildRoot')

  foreach ($pair in @(@('sourceRoot', $src), @('importRoot', $imp), @('buildRoot', $bld))) {
    if ($pair[1] -eq '') {
      Add-F ERROR E02 ('layers.' + $pair[0]) 'missing or empty. The three roots must be named.'
    }
  }
  if ($src -ne '' -and $imp -ne '' -and ($src.StartsWith($imp, [System.StringComparison]::OrdinalIgnoreCase) -or $imp.StartsWith($src, [System.StringComparison]::OrdinalIgnoreCase))) {
    Add-F ERROR E02 'layers' ('sourceRoot and importRoot overlap (' + $src + ' vs ' + $imp + '). Editable files and engine-imported files must be separate trees.')
  }
  foreach ($pair in @(@('buildRoot', $bld), @('importRoot', $imp))) {
    if ($pair[1] -ne '' -and $src -ne '' -and $pair[1] -eq $src) {
      Add-F ERROR E02 ('layers.' + $pair[0]) 'is the same as sourceRoot. The three trees must be distinct.'
    }
  }
  if ($bld -ne '' -and $imp -ne '' -and ($bld.StartsWith($imp, [System.StringComparison]::OrdinalIgnoreCase) -or $imp.StartsWith($bld, [System.StringComparison]::OrdinalIgnoreCase))) {
    Add-F ERROR E02 'layers' ('buildRoot and importRoot overlap (' + $bld + ' vs ' + $imp + '). Generated output must not sit in the import tree.')
  }

  $committed = Get-Prop $layers 'buildCommitted'
  if ($committed -is [bool]) {
    if ($committed) {
      Add-F ERROR E02 'layers.buildCommitted' 'is true. Generated atlases and packed audio are rebuilt, never committed.'
    }
  }
  else {
    Add-F ERROR E02 'layers.buildCommitted' 'missing. Declare false: generated output is rebuilt, not committed.'
  }

  $script:SourceRoot = $src
  $script:ImportRoot = $imp
  $script:BuildRoot = $bld
}

# ---------------------------------------------------------------- checks: presets
function Check-ImportPresets {
  param($m, $a, [string]$Where)
  $presets = Get-Prop $m 'importPresets'
  $name = Test-RequireText $a 'importPreset' $Where 'Name a preset declared in the manifest importPresets block; editor-only settings do not ship.'
  if ($null -eq $name) { return }
  if ($null -eq $presets) {
    Add-F ERROR E18 ($Where + '.importPreset') ('is "' + $name + '" but the manifest has no importPresets block. Import settings must live in the repo.')
    return
  }
  $p = Get-Prop $presets $name
  if ($null -eq $p) {
    $known = @()
    foreach ($k in $presets.PSObject.Properties.Name) { $known += $k }
    Add-F ERROR E18 ($Where + '.importPreset') ('is "' + $name + '", not declared. Declared: ' + ($known -join ', '))
    return
  }
  $kind = Get-Prop $a 'kind'
  $kinds = As-Array (Get-Prop $p 'kinds')
  if ($kinds.Count -eq 0) {
    Add-F ERROR E18 ('importPresets.' + $name + '.kinds') 'missing. A preset must say which asset kinds it applies to.'
  }
  elseif (-not ($kinds -contains $kind)) {
    Add-F ERROR E18 ('importPresets.' + $name + '.kinds') ('does not include "' + $kind + '". The preset and the asset kind disagree.')
  }
  $platform = Get-Prop $p 'platform'
  $platformOk = $false
  if ($platform -is [string]) { $platformOk = (-not (Test-Blank $platform)) -and (-not (Test-Placeholder $platform)) }
  elseif ($null -ne $platform) { $platformOk = (As-Array $platform).Count -gt 0 }
  if (-not $platformOk) {
    Add-F ERROR E18 ('importPresets.' + $name + '.platform') 'missing. Name the build target the preset is for.'
  }
  $format = Get-Prop $p 'format'
  if (Test-Blank $format) {
    Add-F ERROR E18 ('importPresets.' + $name + '.format') 'missing. Compression and format are a per-target decision, not an editor default.'
  }
}

# ---------------------------------------------------------------- attribution text
function Check-AttributionText {
  param([string]$Text, [string]$Licence, [string]$Author, [string]$SourceUrl, $Rule, [string]$Where)
  $at = $Where + '.attribution'
  if ((-not (Test-Blank $Author)) -and $Text.IndexOf($Author, [System.StringComparison]::OrdinalIgnoreCase) -lt 0) {
    Add-F ERROR E06 $at ('does not name the author "' + $Author + '". A credit without the author is not attribution.')
  }
  $named = $false
  foreach ($tok in (As-Array $Rule.Tokens)) {
    if ($Text.IndexOf([string]$tok, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) { $named = $true; break }
  }
  if (-not $named) {
    Add-F ERROR E06 $at 'does not name the licence. Include the licence name, for example "CC BY 4.0" or "SIL Open Font License 1.1".'
  }
  $linked = ($Text -match 'https?://')
  if ((-not $linked) -and (-not (Test-Blank $SourceUrl)) -and $SourceUrl -ne 'in-house') {
    try {
      $hostName = ([System.Uri]$SourceUrl).Host
      if (-not [string]::IsNullOrWhiteSpace($hostName) -and $Text.IndexOf($hostName, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
        $linked = $true
      }
    }
    catch { }
  }
  if (-not $linked) {
    Add-F ERROR E06 $at 'is not linked. The credit must carry a URL to the source or the licence, or the source host.'
  }
}

# ---------------------------------------------------------------- checks: one asset
function Check-AssetRecord {
  param($m, $a, [int]$Index)
  $where = 'assets[' + $Index + ']'
  if ($null -eq $a -or $a -is [string] -or $a -is [ValueType]) {
    Add-F ERROR E03 $where 'is not an object. Each record is one shipped file.'
    return
  }

  $rel = Normalize-Rel (Get-Prop $a 'path')
  if ($rel -ne '') { $where = 'assets[' + $Index + '] (' + $rel + ')' }

  if (Test-Blank $rel) {
    Add-F ERROR E03 ('assets[' + $Index + '].path') 'missing. Repo-relative path of the shipped file.'
    return
  }
  if (Test-Placeholder $rel) {
    Add-F ERROR E03 ($where + '.path') ('placeholder value "' + $rel + '"')
    return
  }

  $kind = Get-Prop $a 'kind'
  if ($script:ValidKinds -notcontains $kind) {
    Add-F ERROR E03 ($where + '.kind') ('must be one of: ' + ($script:ValidKinds -join ', '))
    $kind = ''
  }

  $lic = Get-Prop $a 'license'
  $rule = $null
  if (Test-Blank $lic) {
    Add-F ERROR E03 ($where + '.license') 'missing. An asset with no licence record cannot ship.'
  }
  elseif (Test-Placeholder $lic) {
    Add-F ERROR E03 ($where + '.license') ('placeholder value "' + $lic + '". A guessed licence is a licence you do not have.')
  }
  elseif (-not ($lic -is [string])) {
    Add-F ERROR E04 ($where + '.license') 'must be a string licence identifier'
  }
  else {
    $rule = $script:LicenceIndex[$lic.ToLowerInvariant()]
    if ($null -eq $rule) {
      $known = ($script:LicenceRules.Keys -join ', ')
      Add-F ERROR E04 ($where + '.license') ('"' + $lic + '" is not in the closed vocabulary. Allowed: ' + $known + '. A shorthand such as "CC-BY" is not a licence version.')
    }
  }

  $author = Test-RequireText $a 'author' $where 'Name the person or studio who made it; a store review asks.'

  $srcUrl = Get-Prop $a 'sourceUrl'
  if ($null -ne $rule -and $lic -is [string] -and $lic.ToLowerInvariant() -eq 'in-house') {
    if (Test-Blank $srcUrl) {
      Add-F ERROR E03 ($where + '.sourceUrl') 'missing. For in-house work the value is exactly "in-house".'
    }
    elseif ($srcUrl -ne 'in-house') {
      Add-F ERROR E05 ($where + '.sourceUrl') ('is "' + $srcUrl + '" but the licence is in-house, where the value must be exactly "in-house".')
    }
  }
  else {
    $u = Test-RequireText $a 'sourceUrl' $where 'Where you got it: an absolute http(s) URL recorded at download time.'
    if ($null -ne $u -and $u -notmatch '^https?://[^\s/]+\.[^\s/]+') {
      Add-F ERROR E05 ($where + '.sourceUrl') ('"' + $u + '" is not an absolute http(s) URL. A host with no page is not a record.')
    }
  }

  $hash = Get-Prop $a 'sha256'
  if (Test-Blank $hash) {
    Add-F ERROR E03 ($where + '.sha256') 'missing. The record must be tied to bytes; without it a rename launders the file.'
  }
  elseif (-not ($hash -is [string])) {
    Add-F ERROR E12 ($where + '.sha256') 'must be a string of 64 lowercase hex characters'
    $hash = $null
  }
  elseif ($hash -notmatch '^[a-f0-9]{64}$') {
    Add-F ERROR E12 ($where + '.sha256') ('"' + $hash + '" is not 64 lowercase hex characters')
    $hash = $null
  }

  $modified = Get-Prop $a 'modified'
  if (-not ($modified -is [bool])) {
    Add-F ERROR E03 ($where + '.modified') 'must be true or false. "Modified" changes the attribution and share-alike obligations.'
    $modified = $null
  }
  if ($modified -eq $true) {
    $mods = Get-Prop $a 'modifications'
    if (Test-Blank $mods) {
      Add-F ERROR E26 ($where + '.modifications') 'missing. Say what changed; a modified CC-BY-SA or OFL asset carries extra obligations.'
    }
    elseif ((-not ($mods -is [string])) -or (Test-Placeholder $mods)) {
      Add-F ERROR E26 ($where + '.modifications') ('"' + $mods + '" is not a description of the change.')
    }
  }
  elseif ($modified -eq $false) {
    $mods = Get-Prop $a 'modifications'
    if (-not (Test-Blank $mods)) {
      Add-F WARNING W02 ($where + '.modifications') 'is recorded but modified is false. Set modified true or delete the field.'
    }
  }

  if ($null -ne $rule -and $rule.Attribution) {
    $attr = Test-RequireText $a 'attribution' $where ('"' + $lic + '" requires a credit line: author, licence name, and a link.')
    if ($null -ne $attr) {
      Check-AttributionText $attr $lic $author $srcUrl $rule $where
    }
  }

  if ($null -ne $rule -and $rule.Document) {
    $lf = Test-RequireText $a 'licenseFile' $where ('"' + $lic + '" must ship its licence text in the repo, not in an inbox.')
    if ($null -ne $lf) {
      if (-not (Test-FileExistsRel (Normalize-Rel $lf))) {
        Add-F ERROR E09 ($where + '.licenseFile') ('"' + $lf + '" does not exist. Copy the licence document into the repository.')
      }
    }
  }

  if ($null -ne $rule -and $rule.NeedsHolder) {
    $holder = Get-Prop $a 'licenseHolder'
    if (Test-Blank $holder) {
      Add-F ERROR E10 ($where + '.licenseHolder') ('missing. "' + $lic + '" needs the party who granted it, as written in the licence document.')
    }
    elseif ((-not ($holder -is [string])) -or (Test-Placeholder $holder)) {
      Add-F ERROR E10 ($where + '.licenseHolder') ('"' + $holder + '" is not a usable name. Name the grantor.')
    }
  }

  if ($null -ne $rule -and $rule.ShareAlike) {
    $review = Get-Prop $a 'legalReview'
    if ($null -eq $review) {
      Add-F ERROR E11 ($where + '.legalReview') ('missing. "' + $lic + '" is share-alike: record the review of the distribution model before shipping.')
    }
    else {
      $reviewed = Get-Prop $review 'reviewed'
      if (-not ($reviewed -is [bool]) -or $reviewed -ne $true) {
        Add-F ERROR E11 ($where + '.legalReview.reviewed') 'must be true. A pending review is not a review.'
      }
      $ref = Test-RequireText $review 'reference' ($where + '.legalReview') 'Path to the written review in the repo.'
      if ($null -ne $ref) {
        if (-not (Test-FileExistsRel (Normalize-Rel $ref))) {
          Add-F ERROR E11 ($where + '.legalReview.reference') ('"' + $ref + '" does not exist. A review that lives in a chat window is not evidence.')
        }
      }
      $date = Get-Prop $review 'date'
      if ((Test-Blank $date) -or (-not ($date -is [string])) -or $date -notmatch '^\d{4}-\d{2}-\d{2}$') {
        Add-F ERROR E11 ($where + '.legalReview.date') 'must be an ISO date (YYYY-MM-DD)'
      }
    }
  }

  if ($script:ImportRoot -ne '' -and -not (Test-UnderRoot $rel $script:ImportRoot)) {
    Add-F ERROR E15 ($where + '.path') ('is not under importRoot (' + $script:ImportRoot + '). Only engine-imported files ship; editable source and build output have their own roots.')
  }
  if ($script:BuildRoot -ne '' -and (Test-UnderRoot $rel $script:BuildRoot)) {
    Add-F ERROR E15 ($where + '.path') ('is under buildRoot (' + $script:BuildRoot + '). Generated output is rebuilt, never recorded or shipped.')
  }
  if ($script:SourceRoot -ne '' -and (Test-UnderRoot $rel $script:SourceRoot)) {
    Add-F ERROR E15 ($where + '.path') ('is under sourceRoot (' + $script:SourceRoot + '). Editable source does not ship; record the imported file instead.')
  }

  if (-not $script:AssetPaths.Add($rel)) {
    Add-F ERROR E17 ($where + '.path') 'is recorded twice. One file, one record.'
  }

  # the record must describe a file inside the tree it claims
  try {
    $resolved = Get-FullFromRel $rel
    $sepChars = [char[]]@([System.IO.Path]::DirectorySeparatorChar, [char]'/')
    $rootTrim = $script:RootFull.TrimEnd($sepChars)
    if (-not $resolved.StartsWith($rootTrim, [System.StringComparison]::OrdinalIgnoreCase)) {
      Add-F ERROR E15 ($where + '.path') 'resolves outside the project root. A relative path with ".." cannot describe a shipped asset.'
    }
  }
  catch { }

  if ($script:ImportRoot -ne '' -and (Test-UnderRoot $rel $script:ImportRoot)) {
    $sub = $rel.Substring($script:ImportRoot.Length)
    $segments = @($sub -split '/')
    $badSegments = @{}
    for ($s = 0; $s -lt ($segments.Count - 1); $s++) {
      $seg = $segments[$s]
      if (-not (Test-NameSegment $seg)) {
        if (-not $badSegments.ContainsKey($seg)) {
          $badSegments[$seg] = $true
          Add-F ERROR E16 ($where + '.path') ('directory "' + $seg + '" is not lowercase [a-z0-9_-].')
        }
      }
    }
    $fileName = $segments[$segments.Count - 1]
    Test-FileName $fileName $where
    if ($kind -eq 'sprite') {
      $base = [System.IO.Path]::GetFileNameWithoutExtension($fileName)
      if ($base -notmatch '^([a-z0-9]+_)+[a-z0-9]+_[0-9]{2,}$') {
        Add-F ERROR E19 $where ('sprite "' + $fileName + '" is not <name>_<state>_<index> with a two-digit index (hero_run_00.png). Single-frame sprites still carry state and index so the atlas region and the animation are discoverable.')
      }
    }
  }

  if (-not (Test-FileExistsRel $rel)) {
    Add-F ERROR E13 ($where + '.path') ('"' + $rel + '" is not on disk under the project root. The record describes a file that does not exist.')
  }
  elseif ((-not $NoHash) -and ($null -ne $hash)) {
    $full = Get-FullFromRel $rel
    $actual = $null
    try {
      $actual = (Get-FileHash -LiteralPath $full -Algorithm SHA256).Hash.ToLowerInvariant()
    }
    catch {
      Add-F ERROR E13 ($where + '.path') ('cannot be hashed: ' + $_.Exception.Message)
    }
    if ($null -ne $actual -and $actual -ne $hash) {
      Add-F ERROR E14 ($where + '.sha256') ('does not match the file on disk (recorded ' + $hash.Substring(0, 12) + '..., actual ' + $actual.Substring(0, 12) + '...). The bytes changed after the record; re-record only after re-checking the licence and attribution.')
    }
  }

  Check-ImportPresets $m $a $where

  if ($kind -eq 'audio') {
    $bus = Test-RequireText $a 'bus' $where 'Name the bus this clip plays on.'
    $audio = Get-Prop $m 'audio'
    if ($null -ne $bus -and $null -ne $audio) {
      $names = @()
      foreach ($b in (As-Array (Get-Prop $audio 'buses'))) {
        $n = Get-Prop $b 'name'
        if (-not (Test-Blank $n)) { $names += $n }
      }
      if ($names.Count -gt 0 -and -not ($names -contains $bus)) {
        Add-F ERROR E20 ($where + '.bus') ('"' + $bus + '" is not a declared bus. Declared: ' + ($names -join ', '))
      }
    }
    $loop = Get-Prop $a 'loop'
    if (-not ($loop -is [bool])) {
      Add-F ERROR E03 ($where + '.loop') 'must be true or false'
    }
    elseif ($loop -eq $true) {
      $ls = Get-Prop $a 'loopStartSample'
      $le = Get-Prop $a 'loopEndSample'
      if ((-not (Test-Integer $ls)) -or (-not (Test-Integer $le))) {
        Add-F ERROR E23 ($where + '.loopStartSample') 'missing. A looping clip records its loop points, or every platform loops it differently.'
      }
      elseif ([long]$ls -lt 0 -or [long]$le -le [long]$ls) {
        Add-F ERROR E23 ($where + '.loopStartSample') 'loop points are not a valid range (0 <= start < end)'
      }
    }
  }

  if ($kind -eq 'font') {
    $covers = As-Array (Get-Prop $a 'covers')
    if ($covers.Count -eq 0) {
      Add-F ERROR E24 ($where + '.covers') 'missing. List the locales this face covers; an untested glyph set renders boxes in the first translated build.'
    }
    if ($null -ne $rule -and $lic -eq 'OFL-1.1' -and $modified -eq $true) {
      $rfn = Get-Prop $a 'reservedFontName'
      if (-not ($rfn -is [bool])) {
        Add-F ERROR E25 ($where + '.reservedFontName') 'missing. A modified OFL font must declare whether a Reserved Font Name applies (false = this build uses none).'
      }
      elseif ($rfn -eq $true) {
        Add-F ERROR E25 ($where + '.reservedFontName') 'is true. A Modified Version may not use a Reserved Font Name: rename the family, then record the new name.'
      }
    }
  }

  $srcPath = Get-Prop $a 'sourcePath'
  if (-not (Test-Blank $srcPath)) {
    $sp = Normalize-Rel $srcPath
    if ($script:SourceRoot -ne '' -and -not (Test-UnderRoot $sp $script:SourceRoot)) {
      Add-F ERROR E15 ($where + '.sourcePath') ('is not under sourceRoot (' + $script:SourceRoot + ')')
    }
    if (-not (Test-FileExistsRel $sp)) {
      Add-F ERROR E13 ($where + '.sourcePath') ('"' + $srcPath + '" is not on disk')
    }
  }
}

# ---------------------------------------------------------------- checks: audio
function Check-Audio {
  param($m)
  $audio = Get-Prop $m 'audio'
  $hasAudioAsset = $false
  foreach ($a in (As-Array (Get-Prop $m 'assets'))) {
    if ((Get-Prop $a 'kind') -eq 'audio') { $hasAudioAsset = $true; break }
  }
  if ($null -eq $audio) {
    if ($hasAudioAsset) {
      Add-F ERROR E20 'audio' 'missing. Audio assets exist, so the bus layout, loudness target and voice limit must be recorded.'
    }
    return
  }

  $buses = As-Array (Get-Prop $audio 'buses')
  if ($buses.Count -eq 0) {
    Add-F ERROR E20 'audio.buses' 'missing. Declare the bus graph, rooted at master.'
    return
  }

  $names = @()
  $roles = @{}
  $byName = @{}
  $rootCount = 0
  foreach ($b in $buses) {
    $n = Get-Prop $b 'name'
    if (Test-Blank $n) {
      Add-F ERROR E20 'audio.buses[].name' 'missing'
      continue
    }
    if ($names -contains $n) {
      Add-F ERROR E20 ('audio.buses[' + $n + ']') 'duplicate bus name'
      continue
    }
    $names += $n
    $byName[$n] = $b
    $role = Get-Prop $b 'role'
    if ($script:ValidRoles -notcontains $role) {
      Add-F ERROR E20 ('audio.buses[' + $n + '].role') ('must be one of: ' + ($script:ValidRoles -join ', '))
    }
    else {
      $roles[$n] = $role
    }
    $vol = Get-Prop $b 'volumeDb'
    if (-not (Test-Number $vol)) {
      Add-F ERROR E20 ('audio.buses[' + $n + '].volumeDb') 'missing. A bus without a declared level is an editor default.'
    }
    elseif ([double]$vol -gt 0) {
      Add-F ERROR E20 ('audio.buses[' + $n + '].volumeDb') ('is ' + $vol + ' dB. A positive bus level leaves no headroom; trim at the source.')
    }
    $parent = Get-Prop $b 'parent'
    if ($null -eq $parent -or (Test-Blank $parent)) { $rootCount++ }
  }

  if ($rootCount -ne 1) {
    Add-F ERROR E20 'audio.buses' ('has ' + $rootCount + ' root buses. Exactly one bus has no parent: master.')
  }
  $masterName = $null
  foreach ($n in $names) {
    $p = Get-Prop $byName[$n] 'parent'
    if ($null -eq $p -or (Test-Blank $p)) { $masterName = $n }
  }
  if ($null -ne $masterName -and $roles.ContainsKey($masterName) -and $roles[$masterName] -ne 'master') {
    Add-F ERROR E20 ('audio.buses[' + $masterName + '].role') 'is the root bus but its role is not master'
  }

  foreach ($n in $names) {
    $seen = New-Object 'System.Collections.Generic.HashSet[string]'
    $cur = $n
    $terminated = $false
    $missingParent = $null
    $cycle = $false
    for ($step = 0; $step -le ($names.Count + 1); $step++) {
      if ($null -eq $cur -or (Test-Blank $cur)) { $terminated = $true; break }
      if (-not $seen.Add([string]$cur)) { $cycle = $true; break }
      $p = Get-Prop $byName[$cur] 'parent'
      if ($null -eq $p -or (Test-Blank $p)) { $terminated = $true; break }
      if (-not ($names -contains $p)) { $missingParent = $p; break }
      $cur = $p
    }
    if ($cycle) {
      Add-F ERROR E20 ('audio.buses[' + $n + ']') 'is in a parent cycle. The bus graph is a tree rooted at master.'
    }
    elseif ($null -ne $missingParent) {
      Add-F ERROR E20 ('audio.buses[' + $n + '].parent') ('"' + $missingParent + '" is not a declared bus')
    }
    elseif (-not $terminated) {
      Add-F ERROR E20 ('audio.buses[' + $n + ']') 'does not reach the master bus'
    }
  }

  $music = $null
  $voice = $null
  foreach ($n in $names) {
    if ($roles.ContainsKey($n)) {
      if ($roles[$n] -eq 'music') { $music = $n }
      if ($roles[$n] -eq 'voice') { $voice = $n }
    }
  }
  if ($null -ne $music -and $null -ne $voice) {
    $duck = Get-Prop $byName[$music] 'ducking'
    if ($null -eq $duck) {
      Add-F ERROR E20 ('audio.buses[' + $music + ']') ('has no ducking rule under "' + $voice + '". Recorded dialogue must not fight the music.')
    }
    else {
      $under = Get-Prop $duck 'under'
      if ($under -ne $voice) {
        Add-F ERROR E20 ('audio.buses[' + $music + '].ducking.under') ('is "' + $under + '", expected the voice bus "' + $voice + '"')
      }
      $duckDb = Get-Prop $duck 'duckDb'
      if ((-not (Test-Number $duckDb)) -or [double]$duckDb -ge 0) {
        Add-F ERROR E20 ('audio.buses[' + $music + '].ducking.duckDb') 'must be a negative dB value'
      }
      foreach ($t in @('attackMs', 'releaseMs')) {
        $tv = Get-Prop $duck $t
        if ((-not (Test-Number $tv)) -or [double]$tv -lt 0) {
          Add-F ERROR E20 ('audio.buses[' + $music + '].ducking.' + $t) 'must be a non-negative number of milliseconds'
        }
      }
    }
  }

  $loud = Get-Prop $audio 'loudness'
  if ($null -eq $loud) {
    Add-F ERROR E21 'audio.loudness' 'missing. A stated target with no measurement is a wish.'
    return
  }
  $target = Get-Prop $loud 'integratedLufs'
  if (-not (Test-Number $target)) {
    Add-F ERROR E21 'audio.loudness.integratedLufs' 'missing. Declare the integrated target in LUFS for this project, taken from its distribution targets.'
    $target = $null
  }
  $ceiling = Get-Prop $loud 'truePeakDbfs'
  if (-not (Test-Number $ceiling)) {
    Add-F ERROR E21 'audio.loudness.truePeakDbfs' 'missing. Declare the true-peak ceiling in dBTP.'
    $ceiling = $null
  }
  elseif ([double]$ceiling -gt 0) {
    Add-F ERROR E21 'audio.loudness.truePeakDbfs' ('is ' + $ceiling + ' dBTP. Above 0 dBTP the signal clips on decode; set a negative ceiling.')
  }

  $measured = As-Array (Get-Prop $loud 'measured')
  if ($measured.Count -eq 0) {
    Add-F ERROR E21 'audio.loudness.measured' 'missing. Measure at least one track with a named analyser and record the number.'
  }
  foreach ($mm in $measured) {
    $ap = Normalize-Rel (Get-Prop $mm 'assetPath')
    $mw = 'audio.loudness.measured[' + $ap + ']'
    if (Test-Blank $ap) {
      Add-F ERROR E21 'audio.loudness.measured[].assetPath' 'missing'
      continue
    }
    if (-not $script:AssetPaths.Contains($ap)) {
      Add-F ERROR E21 ($mw + '.assetPath') ('"' + $ap + '" is not a recorded asset. A measurement of an unrecorded file proves nothing.')
    }
    $null = Test-RequireText $mm 'analyser' $mw 'Name the tool that produced the numbers (for example "ffmpeg ebur128" or "Youlean LM-2").'
    $mi = Get-Prop $mm 'integratedLufs'
    $mp = Get-Prop $mm 'truePeakDbfs'
    if (-not (Test-Number $mi)) {
      Add-F ERROR E21 ($mw + '.integratedLufs') 'missing'
    }
    elseif ($null -ne $target) {
      $delta = [math]::Abs([double]$mi - [double]$target)
      if ($delta -gt 1.5) {
        Add-F ERROR E21 ($mw + '.integratedLufs') ('is ' + $mi + ' LUFS, ' + [math]::Round($delta, 1) + ' LU from the declared target ' + $target + ' (gate tolerance 1.5 LU). Re-master or re-declare the target.')
      }
    }
    if (-not (Test-Number $mp)) {
      Add-F ERROR E21 ($mw + '.truePeakDbfs') 'missing'
    }
    elseif ([double]$mp -gt 0) {
      Add-F ERROR E21 ($mw + '.truePeakDbfs') ('is ' + $mp + ' dBTP: the signal clips.')
    }
    elseif ($null -ne $ceiling -and [double]$mp -gt [double]$ceiling) {
      Add-F ERROR E21 ($mw + '.truePeakDbfs') ('is ' + $mp + ' dBTP, above the declared ceiling ' + $ceiling + ' dBTP')
    }
  }

  $vl = Get-Prop $audio 'voiceLimit'
  if (-not (Test-Integer $vl)) {
    Add-F ERROR E22 'audio.voiceLimit' 'missing or not an integer. The thirty-third simultaneous sfx must be dropped by design, not by luck.'
  }
  elseif ([long]$vl -lt 1) {
    Add-F ERROR E22 'audio.voiceLimit' 'must be at least 1'
  }
}

# ---------------------------------------------------------------- checks: locales
function Check-Localization {
  param($m)
  $loc = Get-Prop $m 'localization'
  $fonts = @()
  foreach ($a in (As-Array (Get-Prop $m 'assets'))) {
    if ((Get-Prop $a 'kind') -eq 'font') { $fonts += $a }
  }
  if ($null -eq $loc) {
    if ($fonts.Count -gt 0) {
      Add-F ERROR E28 'localization' 'missing. A font is in the build, so the shipped locales and the pseudo-localization run must be recorded.'
    }
    return
  }

  $locales = As-Array (Get-Prop $loc 'locales')
  if ($locales.Count -eq 0) {
    Add-F ERROR E28 'localization.locales' 'missing. List the locale codes this build ships.'
  }
  $clean = @()
  foreach ($l in $locales) {
    if ((Test-Blank $l) -or (-not ($l -is [string])) -or $l -notmatch '^[a-z]{2,3}(-[a-z0-9]{2,8})*$') {
      Add-F ERROR E28 'localization.locales' ('"' + $l + '" is not a lowercase locale code such as en, pt-BR, zh-Hans.')
    }
    else {
      $clean += $l
    }
  }

  $pseudo = Get-Prop $loc 'pseudoLocalization'
  if ($null -eq $pseudo) {
    Add-F ERROR E28 'localization.pseudoLocalization' 'missing. Run it early and record the capture; a translation is not the first time a layout should be tested.'
  }
  else {
    $ran = Get-Prop $pseudo 'ran'
    if ((-not ($ran -is [bool])) -or $ran -ne $true) {
      Add-F ERROR E28 'localization.pseudoLocalization.ran' 'must be true. The screenshot is the evidence that it ran.'
    }
    $cap = Test-RequireText $pseudo 'capture' 'localization.pseudoLocalization' 'Path to the pseudo-localized capture in the repo.'
    if ($null -ne $cap -and -not (Test-FileExistsRel (Normalize-Rel $cap))) {
      Add-F ERROR E28 'localization.pseudoLocalization.capture' ('"' + $cap + '" does not exist')
    }
  }

  if ($fonts.Count -gt 0 -and $clean.Count -gt 0) {
    $covered = @()
    foreach ($f in $fonts) {
      foreach ($c in (As-Array (Get-Prop $f 'covers'))) {
        if ($c -is [string]) { $covered += $c.ToLowerInvariant() }
      }
    }
    foreach ($l in $clean) {
      if ($covered -notcontains $l.ToLowerInvariant()) {
        Add-F ERROR E24 'localization.locales' ('no recorded font covers "' + $l + '". Add the face and its coverage, or drop the locale from the build.')
      }
    }
  }

  $table = Get-Prop $loc 'stringTable'
  if ($clean.Count -gt 1 -and (Test-Blank $table)) {
    Add-F ERROR E28 'localization.stringTable' ('missing. ' + $clean.Count + ' locales ship, so the UI text lives in an external table; record its path. Retrofitting it later is a sweep of every screen.')
  }
  elseif ((-not (Test-Blank $table)) -and ($table -is [string])) {
    if (-not (Test-FileExistsRel (Normalize-Rel $table))) {
      Add-F ERROR E28 'localization.stringTable' ('"' + $table + '" does not exist')
    }
  }
}

# ---------------------------------------------------------------- checks: credits
function Check-Credits {
  param($m)
  $credits = Get-Prop $m 'credits'
  if ($null -eq $credits) {
    Add-F ERROR E08 'credits' 'missing. Declare recordFile and the in-game credits screen path.'
    return
  }
  $recordRel = Normalize-Rel (Get-Prop $credits 'recordFile')
  $text = $null
  if (Test-Blank $recordRel) {
    Add-F ERROR E08 'credits.recordFile' 'missing. The human-readable licence chain must have a path.'
  }
  elseif (-not (Test-FileExistsRel $recordRel)) {
    Add-F ERROR E08 'credits.recordFile' ('"' + $recordRel + '" does not exist. The licence chain is a file in the repo.')
  }
  else {
    $full = Get-FullFromRel $recordRel
    try {
      $text = Get-Content -LiteralPath $full -Raw -Encoding UTF8
    }
    catch {
      Add-F ERROR E08 'credits.recordFile' ('cannot be read: ' + $_.Exception.Message)
    }
  }

  $anyAttribution = $false
  foreach ($a in (As-Array (Get-Prop $m 'assets'))) {
    $lic = Get-Prop $a 'license'
    if (Test-Blank $lic -or (Test-Placeholder $lic) -or (-not ($lic -is [string]))) { continue }
    $rule = $script:LicenceIndex[$lic.ToLowerInvariant()]
    if ($null -ne $rule -and $rule.Attribution) { $anyAttribution = $true; break }
  }
  if ($anyAttribution) {
    $screen = Get-Prop $credits 'inGameScreen'
    if ((Test-Blank $screen) -or (-not ($screen -is [string]))) {
      Add-F ERROR E08 'credits.inGameScreen' 'missing. At least one licence requires an in-game credit; record the path of the credits screen source.'
    }
    elseif (-not (Test-FileExistsRel (Normalize-Rel $screen))) {
      Add-F ERROR E08 'credits.inGameScreen' ('"' + $screen + '" does not exist. Record the real credits screen, not a placeholder path.')
    }
  }

  if ($null -eq $text) { return }
  $norm = ($text -replace '\s+', ' ')
  foreach ($a in (As-Array (Get-Prop $m 'assets'))) {
    $rel = Normalize-Rel (Get-Prop $a 'path')
    if ($rel -eq '') { continue }
    if ($norm.IndexOf($rel, [System.StringComparison]::OrdinalIgnoreCase) -lt 0) {
      Add-F ERROR E07 ('CREDITS: ' + $rel) ('has no row in ' + $recordRel + '. Every shipped file is listed; a folder row is not a record.')
    }
    $lic = Get-Prop $a 'license'
    if (Test-Blank $lic -or (-not ($lic -is [string])) -or (Test-Placeholder $lic)) { continue }
    $rule = $script:LicenceIndex[$lic.ToLowerInvariant()]
    if ($null -eq $rule -or -not $rule.Attribution) { continue }
    $attr = Get-Prop $a 'attribution'
    if (Test-Blank $attr -or (-not ($attr -is [string]))) { continue }
    $attrNorm = ($attr -replace '\s+', ' ').Trim()
    if ($norm.IndexOf($attrNorm, [System.StringComparison]::Ordinal) -lt 0) {
      Add-F ERROR E07 ('CREDITS: ' + $rel) ('does not contain the attribution text verbatim. Required for ' + $lic + ': ' + $attrNorm)
    }
  }
}

# ---------------------------------------------------------------- checks: tree scans
function Check-Tree {
  param($m)
  $allowedSettings = '\.(import|meta|importer|asset)$'

  if ($script:ImportRoot -ne '') {
    $importFull = $null
    try { $importFull = Get-FullFromRel $script:ImportRoot }
    catch { $importFull = $null }
    if ($null -ne $importFull -and (Test-Path -LiteralPath $importFull -PathType Container)) {
      $files = @(Get-ChildItem -LiteralPath $importFull -Recurse -File -Force -ErrorAction SilentlyContinue)
      foreach ($f in $files) {
        $rel = Get-RelFromFull $f.FullName
        if ($rel -match $allowedSettings) { $script:ImportSettingsCount++; continue }
        if (-not $script:AssetPaths.Contains($rel)) {
          Add-F ERROR E27 $rel 'is in the import tree with no manifest record. An unrecorded asset ships with no licence chain.'
        }
      }
    }
  }

  if ($script:BuildRoot -ne '') {
    $buildFull = $null
    try { $buildFull = Get-FullFromRel $script:BuildRoot }
    catch { $buildFull = $null }
    if ($null -ne $buildFull -and (Test-Path -LiteralPath $buildFull -PathType Container)) {
      $files = @(Get-ChildItem -LiteralPath $buildFull -Recurse -File -Force -ErrorAction SilentlyContinue)
      if ($files.Count -gt 0) {
        Add-F WARNING W01 $script:BuildRoot ($files.Count.ToString() + ' generated file(s) present. Rebuilt output must not be committed or shipped from the repo.')
      }
    }
  }

  $byHash = @{}
  foreach ($a in (As-Array (Get-Prop $m 'assets'))) {
    $h = Get-Prop $a 'sha256'
    if ($h -is [string] -and $h -match '^[a-f0-9]{64}$') {
      if ($byHash.ContainsKey($h)) {
        Add-F WARNING W03 (Normalize-Rel (Get-Prop $a 'path')) ('has the same sha256 as ' + $byHash[$h] + '. One file appears twice; record it once or explain the duplication.')
      }
      else {
        $byHash[$h] = Normalize-Rel (Get-Prop $a 'path')
      }
    }
  }
}

# ---------------------------------------------------------------- main
function Invoke-Gate {
  $sep = [System.IO.Path]::DirectorySeparatorChar
  try {
    $rf = [System.IO.Path]::GetFullPath($Root)
  }
  catch {
    Write-Output ('usage error: -Root "' + $Root + '" cannot be resolved')
    exit 2
  }
  if (-not (Test-Path -LiteralPath $rf -PathType Container)) {
    Write-Output ('usage error: -Root "' + $rf + '" is not a directory')
    exit 2
  }
  $trimmed = $rf.TrimEnd([char[]]@($sep, [char]'/'))
  if ($trimmed -eq '' -or $trimmed -match '^[A-Za-z]:$') { $trimmed = $rf }
  $script:RootFull = $trimmed

  if ($NoHash) {
    Add-F WARNING W04 '(gate)' 'sha256 verification skipped by -NoHash. The gate does not prove the bytes match the record.'
  }

  if ([System.IO.Path]::IsPathRooted($Manifest)) { $manifestPath = $Manifest }
  else { $manifestPath = Join-Path $script:RootFull $Manifest }

  $m = $null
  if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
    Add-F ERROR E01 $Manifest 'manifest not found. No asset has a licence record, so nothing may ship. Create it from templates/asset-manifest.template.json.'
  }
  else {
    $m = Read-Manifest $manifestPath
  }

  if ($null -ne $m) {
    Check-Head $m
    Check-Layers $m
    $assets = As-Array (Get-Prop $m 'assets')
    for ($i = 0; $i -lt $assets.Count; $i++) {
      Check-AssetRecord $m $assets[$i] $i
    }
    Check-Audio $m
    Check-Localization $m
    Check-Credits $m
    Check-Tree $m
  }

  $errors = @($script:Findings | Where-Object { $_.severity -eq 'ERROR' })
  $warnings = @($script:Findings | Where-Object { $_.severity -eq 'WARNING' })
  $failed = $errors.Count -gt 0
  if ($Strict -and $warnings.Count -gt 0) { $failed = $true }
  $exitCode = 0
  if ($failed) { $exitCode = 1 }

  if ($Json) {
    $hashMode = 'verified'
    if ($NoHash) { $hashMode = 'skipped' }
    $payload = [pscustomobject]@{
      ok       = (-not $failed)
      exitCode = $exitCode
      root     = $script:RootFull
      manifest = $manifestPath
      assets   = $script:AssetCount
      errors   = @($errors | ForEach-Object { [pscustomobject]@{ code = $_.code; where = $_.where; message = $_.message } })
      warnings = @($warnings | ForEach-Object { [pscustomobject]@{ code = $_.code; where = $_.where; message = $_.message } })
      hashMode = $hashMode
      strict   = [bool]$Strict
    }
    $payload | ConvertTo-Json -Depth 6
    exit $exitCode
  }

  Write-Output 'game-assets gate (class B artifact check)'
  Write-Output ('root     : ' + $script:RootFull)
  Write-Output ('manifest : ' + $manifestPath)
  $mode = 'hashes verified against disk'
  if ($NoHash) { $mode = 'hashes SKIPPED (-NoHash): reduced assurance' }
  Write-Output ('mode     : ' + $mode)
  Write-Output ''

  if ($errors.Count -gt 0) {
    Write-Output ('ERRORS (' + $errors.Count + ')')
    foreach ($f in $errors) { Write-Output (Format-Finding $f) }
    Write-Output ''
  }
  if ($warnings.Count -gt 0) {
    Write-Output ('WARNINGS (' + $warnings.Count + ')')
    foreach ($f in $warnings) { Write-Output (Format-Finding $f) }
    Write-Output ''
  }

  if ($exitCode -eq 0) {
    $note = ''
    if ($warnings.Count -gt 0) { $note = ' (' + $warnings.Count + ' warning(s), not blocking without -Strict)' }
    $hm = 'verified'
    if ($NoHash) { $hm = 'skipped' }
    Write-Output ('PASS  ' + $script:AssetCount + ' asset(s) recorded; hashes ' + $hm + '; import settings ' + $script:ImportSettingsCount + $note)
  }
  else {
    $parts = @()
    if ($errors.Count -gt 0) { $parts += ($errors.Count.ToString() + ' error(s)') }
    if ($Strict -and $warnings.Count -gt 0) { $parts += ($warnings.Count.ToString() + ' warning(s) promoted by -Strict') }
    Write-Output ('FAIL  ' + ($parts -join ' and ') + ' in ' + $script:AssetCount + ' asset(s). The build must not ship until each line above is resolved.')
  }
  exit $exitCode
}

Invoke-Gate
