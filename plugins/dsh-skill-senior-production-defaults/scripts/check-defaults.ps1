#Requires -Version 5.1
<#
  check-defaults.ps1 - the senior-production-defaults gate.

  Scans a tree for framework/generator/tutorial defaults that must not ship, then refuses to pass
  unless every remaining hit is covered by a valid, attributable waiver AND the human report is
  complete and free of template placeholders.

  Exit codes
    0  PASS   every rule clear, report complete, every waiver valid
    1  FAIL   at least one open (unwaived) hit
    2  ERROR  bad/unreadable root, or a scan that examined zero files (a vacuous pass is a lie)
    3  FAIL   the report artifact is missing, contains {{placeholders}}, is missing manual rows,
              or claims a waiver the waiver file does not contain (or vice versa)
    4  FAIL   the waiver file is invalid (unknown rule, missing file, reason too short or a
              placeholder, missing owner, bad/expired date, wrong version)

  Usage
    pwsh -NoProfile -File check-defaults.ps1 -Root .
    pwsh -NoProfile -File check-defaults.ps1 -Root . -ScanOnly
    pwsh -NoProfile -File check-defaults.ps1 -ListRules
    pwsh -NoProfile -File check-defaults.ps1 -SelfTest

  The scanner never writes to the tree it scans.
#>
[CmdletBinding()]
param(
  [string]$Root = '',
  [string]$Report = '',
  [string]$Waivers = '',
  [int]$MaxHits = 200,
  [switch]$ScanOnly,
  [switch]$Quiet,
  [switch]$ListRules,
  [switch]$FormatJson,
  [switch]$SelfTest
)

# Version 1.0 on purpose: it still catches an uninitialized variable, but it does not throw on a
# missing optional property, which a hand-written waiver entry legitimately omits.
Set-StrictMode -Version 1.0
$ErrorActionPreference = 'Stop'

# ---------------------------------------------------------------------------------------------
# The rules. Single source of truth: SKILL.md documents exactly these IDs and nothing else.
# ---------------------------------------------------------------------------------------------
function New-Rule {
  param(
    [string]$Id, [string]$Name, [string]$Pattern, [string[]]$Ext,
    [string[]]$Names = @(), [switch]$IgnoreCase, [string]$Why, [string]$Fix
  )
  [pscustomobject]@{
    Id = $Id; Name = $Name; Pattern = $Pattern; Ext = $Ext; Names = $Names
    IgnoreCase = [bool]$IgnoreCase; Why = $Why; Fix = $Fix
  }
}

$script:Rules = @(
  (New-Rule -Id 'PD01' -Name 'debug output left in' `
    -Ext @('.php','.js','.jsx','.ts','.tsx','.vue','.blade.php') `
    -Pattern '(?<![\w$])(?:ddd|dd|dump|var_dump|print_r|var_export)\s*\(|console\s*\.\s*(?:log|debug|dir|trace)\s*\(|DB::enableQueryLog\s*\(' `
    -Why 'request-path dump or query log in a file that ships' `
    -Fix 'delete it; if a record is needed, use the structured logger with level and context')

  (New-Rule -Id 'PD02' -Name 'error swallowed by an empty catch' `
    -Ext @('.php','.js','.jsx','.ts','.tsx') `
    -Pattern 'catch\s*(?:\([^)]*\))?\s*\{(?:\s|//[^\r\n]*(?:\r?\n|\z)|/\*[\s\S]*?\*/)*\}|\.\s*catch\s*\(\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*\{\s*\}\s*\)' `
    -Why 'the failure is discarded, so a red test can go green and the defect stays' `
    -Fix 'handle it, log it with context, or map it to a typed error; never discard')

  (New-Rule -Id 'PD03' -Name 'type error silenced' `
    -Ext @('.ts','.tsx','.js','.jsx') `
    -Pattern ':\s*any\b|\bas\s+any\b|@ts-(?:ignore|expect-error|nocheck)\b|<\s*any\s*[,\[>]' `
    -Why 'the type error is the finding; the cast hides it, and useState<any> hides it for a whole component' `
    -Fix 'write the real type, or take unknown and narrow it at the boundary')

  (New-Rule -Id 'PD04' -Name 'unbounded query' `
    -Ext @('.php') -IgnoreCase `
    -Pattern '::\s*all\s*\(\s*\)|select\s+\*' `
    -Why 'works with 40 rows, falls over at 40000; and select-star breaks on the next column add' `
    -Fix 'explicit columns plus a limit, a pagination call, or a cap the caller must pass')

  (New-Rule -Id 'PD05' -Name 'array index or random value used as a React key' `
    -Ext @('.js','.jsx','.ts','.tsx') `
    -Pattern '\bkey=\{\s*(?:(?:i|j|k|idx|index)|Math\.random\(\))\s*\}' `
    -Why 'reordering or inserting re-associates state with the wrong row; a random key remounts every item on every render' `
    -Fix 'use a stable id from the data')

  (New-Rule -Id 'PD06' -Name 'debug switch shipped' `
    -Ext @('.php','.yml','.yaml','.ini','.js','.ts','.json','.conf') `
    -Names @('.env','.env.*','*.env','config.*') -IgnoreCase `
    -Pattern 'APP_DEBUG\s*=\s*true|display_errors\s*=\s*(?:on|1)\b|[''"]debug[''"]\s*=>\s*true|(?m:^\s*debug\s*:\s*true\b)' `
    -Why 'stack traces, paths and config reach the user on the first real error' `
    -Fix 'default it off; let the environment turn it on locally and never in the shipped file')

  (New-Rule -Id 'PD07' -Name 'wildcard CORS origin' `
    -Ext @('.php','.js','.jsx','.ts','.tsx','.json','.yml','.yaml','.conf','.ini') -IgnoreCase `
    -Pattern 'Access-Control-Allow-Origin\b[^;\r\n]{0,40}?\*|allowed_?origins[''"]?\s*=>\s*\[\s*[''"]\*[''"]|\borigin\s*:\s*[''"]\*[''"]' `
    -Why 'any page can read the response; the scaffold default is not a decision' `
    -Fix 'name the real allowed origin(s) in config; the policy itself belongs to senior-app-security')

  (New-Rule -Id 'PD08' -Name 'synchronous mail on the request path' `
    -Ext @('.php') `
    -Pattern '\bMail::send\s*\(|\bNotification::send\s*\(' `
    -Why 'a slow or failing SMTP hop now sits inside the user request and its latency budget' `
    -Fix 'send it from the queue the project already runs; name the exact API from that code')
)

$script:ManualRows = @('M01','M02','M03','M04','M05','M06','M07','M08')

$script:ManualRowText = @{
  'M01' = 'Outbound call timeout - every external call in the change has an explicit timeout and a bounded retry'
  'M02' = 'N+1 / query in a loop - eager loaded or batched, proven by an observed query count, not a guess'
  'M03' = 'List endpoint pagination cap - the maximum page size is a number in the code'
  'M04' = 'Multi-step write transaction boundary - one transaction, or a named compensating action'
  'M05' = 'Business rule location - outside the controller, with the service or action class named'
  'M06' = 'UI four states - loading, empty, error and unauthorised all exist for the async surface'
  'M07' = 'Idempotency on a non-idempotent write - idempotency key or unique constraint'
  'M08' = 'Server validation is the gate - the client check is UX, never the boundary'
}

$script:SkipSegments = @(
  'node_modules','vendor','.git','dist','build','.work','coverage','.next','__pycache__',
  '.venv','venv','.idea','.cache','.nuxt','.svelte-kit','out','tmp'
)

$script:PlaceholderOnly = '^(?:todo|tbd|tba|unknown|\?+|-+|n/?a|none|for now|fix later|later|see above|same as above)\s*$'
$script:ReportMarker = '<!-- defaults-report v1 -->'

function Get-TextLine {
  param([string]$Text, [int]$Index)
  return ($Text.Substring(0, $Index) -split "`n").Count
}

function Test-FileIncluded {
  param($File, $Rule)
  $name = $File.Name.ToLowerInvariant()
  foreach ($n in $Rule.Names) { if ($name -like $n) { return $true } }
  $ext = [System.IO.Path]::GetExtension($name)
  if ($ext -and ($Rule.Ext -contains $ext)) { return $true }
  return $false
}

function Test-SkippedPath {
  param([string]$FullName)
  $parts = $FullName -split '[\\/]'
  foreach ($p in $parts) {
    if ($script:SkipSegments -contains $p.ToLowerInvariant()) { return $true }
  }
  return $false
}

function Resolve-RelativeUnder {
  param([string]$PathText, [string]$BaseDir)
  $clean = $PathText -replace '\\', '/'
  $clean = $clean.TrimStart('./')
  return [System.IO.Path]::GetFullPath((Join-Path $BaseDir $clean))
}

# ---------------------------------------------------------------------------------------------
# Waiver validation. Returns @{ Valid = bool; Errors = @(); Entries = @() }
# A waiver is matched by rule + path. `line` is documentation for the reviewer, not a match key,
# so a line move does not silently re-open a justified hit.
# ---------------------------------------------------------------------------------------------
function Read-Waivers {
  param([string]$Path, [string]$RootDir)

  $result = @{ Valid = $true; Errors = @(); Entries = @() }
  if ([string]::IsNullOrWhiteSpace($Path)) { return $result }
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $result }

  try {
    $raw = [System.IO.File]::ReadAllText($Path)
    $doc = $raw | ConvertFrom-Json
  } catch {
    $result.Valid = $false
    $result.Errors += "waiver file does not parse as JSON: $($_.Exception.Message)"
    return $result
  }

  if ($null -eq $doc.PSObject.Properties['version'] -or [int]$doc.version -ne 1) {
    $result.Valid = $false
    $result.Errors += 'waiver file must declare "version": 1'
  }
  if ($null -eq $doc.PSObject.Properties['waivers']) {
    $result.Valid = $false
    $result.Errors += 'waiver file must contain a "waivers" array'
    return $result
  }

  $today = (Get-Date).Date
  $i = -1
  foreach ($w in @($doc.waivers)) {
    $i++
    $where = "waivers[$i]"
    $ruleIds = $script:Rules | ForEach-Object { $_.Id }
    if (-not $w.rule -or ($ruleIds -notcontains $w.rule)) {
      $result.Valid = $false
      $result.Errors += "$where rule '$($w.rule)' is not one of $($ruleIds -join ', ')"
      continue
    }
    $where = "waivers[$i] ($($w.rule))"

    if ([string]::IsNullOrWhiteSpace($w.path)) {
      $result.Valid = $false
      $result.Errors += "$where has no path"
      continue
    }
    $full = Resolve-RelativeUnder -PathText $w.path -BaseDir $RootDir
    if (-not (Test-Path -LiteralPath $full -PathType Leaf)) {
      $result.Valid = $false
      $result.Errors += "$where path '$($w.path)' does not resolve to a file under the root"
      continue
    }

    if ([string]::IsNullOrWhiteSpace($w.reason)) {
      $result.Valid = $false
      $result.Errors += "$where has no reason"
    } elseif ($w.reason.Trim().Length -lt 40) {
      $result.Valid = $false
      $result.Errors += "$where reason is $($w.reason.Trim().Length) chars; 40 is the minimum"
    } elseif ($w.reason.Trim() -match $script:PlaceholderOnly) {
      $result.Valid = $false
      $result.Errors += "$where reason is a placeholder ('$($w.reason.Trim())')"
    }

    if ([string]::IsNullOrWhiteSpace($w.owner)) {
      $result.Valid = $false
      $result.Errors += "$where has no owner"
    }

    $expiry = $null
    if ([string]::IsNullOrWhiteSpace($w.expires)) {
      $result.Valid = $false
      $result.Errors += "$where has no expires date; a waiver without an expiry is permanent"
    } else {
      try { $expiry = [datetime]::Parse($w.expires, [cultureinfo]::InvariantCulture) }
      catch {
        $result.Valid = $false
        $result.Errors += "$where expires '$($w.expires)' is not a date"
      }
    }
    if ($null -ne $expiry -and $expiry.Date -lt $today) {
      $result.Valid = $false
      $result.Errors += "$where expired on $($expiry.ToString('yyyy-MM-dd'))"
    }

    if ($null -ne $w.line) {
      $n = 0
      if (-not [int]::TryParse(([string]$w.line), [ref]$n) -or $n -lt 1) {
        $result.Valid = $false
        $result.Errors += "$where line '$($w.line)' is not a positive integer"
      }
    }

    $result.Entries += [pscustomobject]@{
      Rule = $w.rule
      Path = ($w.path -replace '\\', '/').TrimStart('./')
      Full = $full
      Reason = [string]$w.reason
    }
  }

  return $result
}

# ---------------------------------------------------------------------------------------------
# Report validation. Returns @{ Valid = bool; Errors = @(); Note = string }
# ---------------------------------------------------------------------------------------------
function Read-Report {
  param([string]$Path, $WaiverEntries)

  $result = @{ Valid = $true; Errors = @(); Note = 'not supplied' }
  if ([string]::IsNullOrWhiteSpace($Path) -or -not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    $result.Valid = $false
    $result.Errors += "report artifact not found: $Path"
    return $result
  }

  try {
    $text = [System.IO.File]::ReadAllText($Path)
  } catch {
    $result.Valid = $false
    $result.Errors += "report unreadable: $($_.Exception.Message)"
    return $result
  }

  if ($text -notmatch [regex]::Escape($script:ReportMarker)) {
    $result.Valid = $false
    $result.Errors += "report is missing the '$($script:ReportMarker)' marker"
  }

  $openToken = [string]([char]0x7B) + [string]([char]0x7B)
  if ($text.Contains($openToken)) {
    $result.Valid = $false
    $result.Errors += 'report still contains {{placeholders}}; a copied template is not a filled report'
  }

  $lines = $text -split "`r?`n"

  # --- manual rows: every M-row answered, not a placeholder
  $inManual = $false
  $answers = @{}
  foreach ($ln in $lines) {
    if ($ln -match '^##\s+Manual rows\s*$') { $inManual = $true; continue }
    if ($inManual -and $ln -match '^##\s+\S') { $inManual = $false }
    if (-not $inManual) { continue }
    if ($ln -match '^\|\s*(M\d{2})\s*\|(.*)\|\s*$') {
      $id = $Matches[1]
      $answer = $Matches[2].Trim()
      if ($answer.EndsWith('|')) { $answer = $answer.Substring(0, $answer.Length - 1).Trim() }
      $answers[$id] = $answer
    }
  }
  foreach ($id in $script:ManualRows) {
    if (-not $answers.ContainsKey($id)) {
      $result.Valid = $false
      $result.Errors += "report has no answer row for $id"
      continue
    }
    $a = $answers[$id]
    if ($a.Length -lt 12) {
      $result.Valid = $false
      $result.Errors += "report answer for $id is $($a.Length) chars; 12 is the minimum"
    } elseif ($a -match $script:PlaceholderOnly) {
      $result.Valid = $false
      $result.Errors += "report answer for $id is a placeholder ('$a')"
    }
  }

  # --- waivers must be visible in the human artifact, and not invented there
  $inWaivers = $false
  $justified = New-Object System.Collections.ArrayList
  foreach ($ln in $lines) {
    if ($ln -match '^##\s+Waivers\b') { $inWaivers = $true; continue }
    if ($inWaivers -and $ln -match '^##\s+\S') { $inWaivers = $false }
    if (-not $inWaivers) { continue }
    if ($ln -match '^###\s+(PD\d{2})\b') { [void]$justified.Add($Matches[1]) }
  }

  $waivedRules = @($WaiverEntries | ForEach-Object { $_.Rule } | Select-Object -Unique)
  foreach ($r in $waivedRules) {
    if ($justified -notcontains $r) {
      $result.Valid = $false
      $result.Errors += "$r has a waiver entry but no '### $r' justification section under '## Waivers'"
    }
  }
  foreach ($r in @($justified | Select-Object -Unique)) {
    if ($waivedRules -notcontains $r) {
      $result.Valid = $false
      $result.Errors += "'### $r' is justified under '## Waivers' but the waiver file has no such entry"
    }
  }

  $result.Note = "present, $(@($answers.Keys).Count)/$($script:ManualRows.Count) manual rows answered"
  return $result
}

# ---------------------------------------------------------------------------------------------
# The gate proper. Returns an exit code; writes human lines into the pipeline.
# ---------------------------------------------------------------------------------------------
function Invoke-DefaultsGate {
  param(
    [string]$RootPath,
    [string]$ReportPath,
    [string]$WaiversPath,
    [int]$HitCap = 200,
    [switch]$ScanOnlyMode,
    [switch]$AsJson
  )

  $out = New-Object System.Collections.ArrayList
  function Add-Line([string]$s) { [void]$out.Add($s) }

  $rootFull = $null
  try { $rootFull = (Resolve-Path -LiteralPath $RootPath).ProviderPath }
  catch {
    Add-Line "ERROR root not found: $RootPath"
    return @{ Code = 2; Lines = @($out) }
  }
  if (-not (Test-Path -LiteralPath $rootFull -PathType Container)) {
    Add-Line "ERROR root is not a directory: $rootFull"
    return @{ Code = 2; Lines = @($out) }
  }

  if ([string]::IsNullOrWhiteSpace($ReportPath) -and -not $ScanOnlyMode) {
    $candidate = Join-Path $rootFull 'defaults-report.md'
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { $ReportPath = $candidate }
    else { $ReportPath = $candidate }
  }
  if ([string]::IsNullOrWhiteSpace($WaiversPath)) {
    $WaiversPath = Join-Path $rootFull 'defaults-waivers.json'
  }

  # ---- scan
  $files = @()
  try {
    $files = Get-ChildItem -LiteralPath $rootFull -Recurse -File -Force -ErrorAction Stop
  } catch {
    Add-Line "ERROR cannot enumerate the tree: $($_.Exception.Message)"
    return @{ Code = 2; Lines = @($out) }
  }

  $scanned = 0
  $skipped = 0
  $unreadable = 0
  $hits = New-Object System.Collections.ArrayList

  foreach ($f in $files) {
    if ($f.Length -gt 2097152) { $skipped++; continue }
    if ($f.Name -like '*.min.js' -or $f.Name -like '*.min.css' -or $f.Name -like '*.map') { $skipped++; continue }
    if (Test-SkippedPath -FullName $f.FullName) { $skipped++; continue }

    $applicable = @()
    foreach ($rule in $script:Rules) { if (Test-FileIncluded -File $f -Rule $rule) { $applicable += $rule } }
    if ($applicable.Count -eq 0) { continue }

    $scanned++
    try {
      $text = [System.IO.File]::ReadAllText($f.FullName)
    } catch {
      $unreadable++
      continue
    }

    $rel = $f.FullName.Substring($rootFull.Length).TrimStart('\', '/') -replace '\\', '/'

    foreach ($rule in $applicable) {
      $opts = [System.Text.RegularExpressions.RegexOptions]::None
      if ($rule.IgnoreCase) { $opts = [System.Text.RegularExpressions.RegexOptions]::IgnoreCase }
      $rx = New-Object System.Text.RegularExpressions.Regex($rule.Pattern, $opts)
      foreach ($m in $rx.Matches($text)) {
        if ($m.Length -eq 0) { continue }
        # Quote the whole line, not just the matched token: a reader needs the context, and a
        # multi-line match (an empty catch body) would otherwise print as one collapsed fragment.
        $lineStart = $text.LastIndexOf("`n", [Math]::Max(0, $m.Index - 1)) + 1
        $lineEnd = $text.IndexOf("`n", $m.Index)
        if ($lineEnd -lt 0) { $lineEnd = $text.Length }
        $snippet = $text.Substring($lineStart, $lineEnd - $lineStart).Trim()
        if ($snippet.Length -gt 100) { $snippet = $snippet.Substring(0, 100) + '...' }
        [void]$hits.Add([pscustomobject]@{
          Rule = $rule.Id; Path = $rel; Full = $f.FullName
          Line = (Get-TextLine -Text $text -Index $m.Index)
          Snippet = $snippet
        })
      }
    }
  }

  if ($scanned -eq 0) {
    Add-Line "ERROR scanned 0 files under $rootFull - a vacuous pass is a lie, not a pass"
    Add-Line 'HINT   check -Root, or the file extensions this project actually uses'
    return @{ Code = 2; Lines = @($out) }
  }

  # ---- waivers
  $waivers = Read-Waivers -Path $WaiversPath -RootDir $rootFull
  if (-not $waivers.Valid) {
    Add-Line 'FAIL waiver file is invalid'
    foreach ($e in $waivers.Errors) { Add-Line "  - $e" }
    Add-Line "RULE  a waiver needs: known rule, a path that exists, a 40+ char reason, an owner, a future expiry"
    return @{ Code = 4; Lines = @($out) }
  }

  # ---- report
  $reportNote = 'skipped (-ScanOnly)'
  if (-not $ScanOnlyMode) {
    $rp = Read-Report -Path $ReportPath -WaiverEntries $waivers.Entries
    if (-not $rp.Valid) {
      Add-Line 'FAIL report artifact is missing or incomplete'
      foreach ($e in $rp.Errors) { Add-Line "  - $e" }
      Add-Line "PATH  $ReportPath"
      return @{ Code = 3; Lines = @($out) }
    }
    $reportNote = $rp.Note
  }

  # ---- disposition
  $byRule = @{}
  foreach ($rule in $script:Rules) { $byRule[$rule.Id] = @{ Hits = @(); Waived = 0 } }
  foreach ($h in $hits) {
    $w = $null
    foreach ($e in $waivers.Entries) {
      if ($e.Rule -eq $h.Rule -and $e.Full -eq $h.Full) { $w = $e; break }
    }
    if ($null -ne $w) { $byRule[$h.Rule].Waived++ }
    else { $byRule[$h.Rule].Hits += $h }
  }

  $openTotal = 0
  $waivedTotal = 0
  foreach ($id in $byRule.Keys) {
    $openTotal += @($byRule[$id].Hits).Count
    $waivedTotal += $byRule[$id].Waived
  }

  $ruleName = @{}
  foreach ($rule in $script:Rules) { $ruleName[$rule.Id] = $rule }

  Add-Line "RULES   $($script:Rules.Count) implemented ($($script:Rules[0].Id)-$($script:Rules[-1].Id))"
  Add-Line "ROOT    $rootFull"
  Add-Line "FILES   $scanned scanned, $skipped excluded, $unreadable unreadable"
  Add-Line "WAIVERS $(if ($waivers.Entries.Count -eq 0) { 'none' } else { "$($waivers.Entries.Count) entries, all valid" })"
  Add-Line "REPORT  $reportNote"
  Add-Line ''

  $printed = 0
  $suppressed = 0
  foreach ($rule in $script:Rules) {
    $open = @($byRule[$rule.Id].Hits)
    if ($open.Count -eq 0) { continue }
    Add-Line "FAIL $($rule.Id) $($rule.Name) - $($open.Count) open"
    Add-Line "  WHY  $($rule.Why)"
    foreach ($h in $open) {
      if ($printed -ge $HitCap) { $suppressed++; continue }
      Add-Line "  at   $($h.Path):$($h.Line)"
      Add-Line "       $($h.Snippet)"
      $printed++
    }
    Add-Line "  FIX  $($rule.Fix)"
    Add-Line ''
  }

  if ($suppressed -gt 0) { Add-Line "NOTE  $suppressed further open hits not printed (raise -MaxHits)"; Add-Line '' }

  foreach ($id in $byRule.Keys) {
    if ($byRule[$id].Waived -gt 0) {
      Add-Line "WAIVED $id $($byRule[$id].Waived) - covered by a valid waiver"
    }
  }

  if ($openTotal -gt 0) {
    Add-Line ''
    Add-Line "RESULT FAIL - $openTotal open hit(s), $waivedTotal waived"
    return @{ Code = 1; Lines = @($out) }
  }

  Add-Line ''
  Add-Line "RESULT PASS - every rule clear ($waivedTotal waived, $scanned files scanned)"
  return @{ Code = 0; Lines = @($out) }
}

# ---------------------------------------------------------------------------------------------
# Entry points
# ---------------------------------------------------------------------------------------------
if ($ListRules) {
  "ID    NAME                                    APPLIES TO                        PATTERN"
  "----  --------------------------------------  --------------------------------  ------------------------------------------"
  foreach ($r in $script:Rules) {
    $exts = if ($r.Ext.Count -gt 0) { $r.Ext -join ' ' } else { '(names)' }
    if ($r.Names.Count -gt 0) { $exts = "$exts $($r.Names -join ' ')" }
    "{0}  {1,-38}  {2,-32}  {3}" -f $r.Id, $r.Name, $exts, $r.Pattern
  }
  ""
  "Manual rows (not mechanically checkable - the report must answer each):"
  foreach ($id in $script:ManualRows) { "  $id  $($script:ManualRowText[$id])" }
  exit 0
}

if ($SelfTest) {
  $self = $PSCommandPath
  $fxRoot = Join-Path (Split-Path -Parent (Split-Path -Parent $PSCommandPath)) 'tests\fixtures'
  $cases = @(
    @{ Name = 'pass';        Dir = 'pass';        Expect = 0 },
    @{ Name = 'pass-waived'; Dir = 'pass-waived'; Expect = 0 },
    @{ Name = 'fail-hits';   Dir = 'fail-hits';   Expect = 1 },
    @{ Name = 'fail-report'; Dir = 'fail-report'; Expect = 3 },
    @{ Name = 'fail-waiver'; Dir = 'fail-waiver'; Expect = 4 }
  )
  "SELFTEST fixtures: $fxRoot"
  ""
  $bad = 0
  foreach ($c in $cases) {
    $dir = Join-Path $fxRoot $c.Dir
    if (-not (Test-Path -LiteralPath $dir -PathType Container)) {
      "MISSING  $($c.Name) - $dir does not exist"
      $bad++
      continue
    }
    $res = Invoke-DefaultsGate -RootPath $dir -ScanOnlyMode:($false) -HitCap 10
    $ok = ($res.Code -eq $c.Expect)
    if (-not $ok) { $bad++ }
    $state = if ($ok) { 'ok' } else { 'MISMATCH' }
    "{0,-12} expect {1}  got {2}  {3}" -f $c.Name, $c.Expect, $res.Code, $state
    if (-not $ok) {
      foreach ($l in $res.Lines) { "    | $l" }
    }
  }
  ""
  if ($bad -eq 0) { "SELFTEST PASS - $($cases.Count)/$($cases.Count) fixtures behaved"; exit 0 }
  "SELFTEST FAIL - $bad of $($cases.Count) fixtures did not behave"
  exit 1
}

$targetRoot = if ([string]::IsNullOrWhiteSpace($Root)) { '.' } else { $Root }
$result = Invoke-DefaultsGate -RootPath $targetRoot -ReportPath $Report -WaiversPath $Waivers `
  -HitCap $MaxHits -ScanOnlyMode:$ScanOnly -AsJson:$FormatJson

if (-not $Quiet) { foreach ($l in $result.Lines) { Write-Output $l } }
exit $result.Code
