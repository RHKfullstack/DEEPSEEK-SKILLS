<#
  check-code-language.ps1 - the code-language-policy gate.

  Fails when a natural language other than English appears inside source code
  (comments, identifiers, string literals) while allowing a declared locale
  surface to hold the product's language.

  Exit codes
    0  PASS      no blocking finding outside the baseline
    1  FAIL      blocking finding(s): CLP001, CLP002, CLP003, CLP900
    2  REFUSED   config missing/incomplete/invalid, unreadable tree, stale
                 baseline, or a requested mode that cannot run here
    3  SELFTEST  the script's own fixtures did not behave (-SelfTest only)

  Rules
    CLP001  FAIL  non-ASCII letter or digit in code scope
    CLP002  FAIL  declared strong language token in code scope
    CLP003  FAIL  non-ASCII letter inside a string literal (inline UI copy)
    CLP004  WARN  weak/ambiguous token - triage in the report
    CLP007  WARN  typographic character (symbol, punctuation, exotic space)
    CLP900  FAIL  file is not valid UTF-8; the language cannot be judged

  Out of scope, deliberately: bytes, BOM, mojibake, decode repair. That is the
  `encoding-hygiene` skill's ground. CLP900 is handed to it, never repaired
  here, and a leading BOM is reported as a NOTE, not as a finding.

  Limitations, stated so nobody over-trusts the result:
    - Line-local string-literal detection: a literal opened on an earlier line
      is classified as code scope. Read the flagged line before fixing.
    - Non-BMP characters arrive as surrogate pairs and are classified CLP007.
    - The skip list below is fixed on purpose; a generated tree that is not in
      it will produce findings, which is a config conversation, not a pass.

  Requires Windows PowerShell 5.1 or newer. No PowerShell 7 API is used.
#>
[CmdletBinding()]
param(
  [string]$Root = '.',
  [string]$Config,
  [string]$Baseline,
  [string]$CheckMessage,
  [int]$CheckCommits = 0,
  [switch]$Json,
  [switch]$Quiet,
  [switch]$SelfTest,
  [int]$MaxFindings = 200
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$EXIT_PASS = 0
$EXIT_FAIL = 1
$EXIT_REFUSED = 2
$EXIT_SELFTEST = 3

$SkipDirs = @(
  '.git', 'node_modules', 'vendor', 'dist', 'build', '.next', '.nuxt',
  'target', 'obj', '.venv', 'venv', '__pycache__', '.work', 'coverage',
  '.idea', '.gradle', 'Pods', '.terraform', '.turbo', '.cache',
  '.pytest_cache', '.ruff_cache', '.mypy_cache'
)

$script:Findings = New-Object 'System.Collections.Generic.List[object]'
$script:Seen = New-Object 'System.Collections.Generic.HashSet[string]'
$script:Notes = New-Object 'System.Collections.Generic.List[string]'
$script:Refusals = New-Object 'System.Collections.Generic.List[string]'
$script:StrongRegex = $null
$script:WeakRegex = $null

# ---------------------------------------------------------------- helpers

function Write-Line {
  param([string]$Text)
  if (-not $Quiet) { Write-Output $Text }
}

function Add-Finding {
  param(
    [string]$Path, [int]$Line, [int]$Col,
    [string]$Rule, [string]$Severity, [string]$Message, [string]$Token
  )
  $key = $Path + '|' + $Line + '|' + $Rule
  if ($script:Seen.Add($key)) {
    $script:Findings.Add([pscustomobject]@{
      path     = $Path
      line     = $Line
      column   = $Col
      rule     = $Rule
      severity = $Severity
      message  = $Message
      token    = $Token
      baselined = $false
    })
  }
}

function Add-Refusal {
  param([string]$Rule, [string]$Detail)
  $script:Refusals.Add($Rule + ' ' + $Detail)
}

function Get-JsonProp {
  param($Object, [string]$Name, $Default = $null)
  if ($null -eq $Object) { return $Default }
  $p = $Object.PSObject.Properties[$Name]
  if ($null -eq $p) { return $Default }
  return $p.Value
}

function ConvertTo-PathRegex {
  param([string]$Glob)
  $g = $Glob.Replace('\', '/').Trim()
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('^')
  $i = 0
  while ($i -lt $g.Length) {
    $c = $g[$i]
    if ($c -eq '*') {
      if (($i + 1) -lt $g.Length -and $g[$i + 1] -eq '*') {
        $i = $i + 2
        if ($i -lt $g.Length -and $g[$i] -eq '/') {
          [void]$sb.Append('(?:.*/)?')
          $i = $i + 1
        } else {
          [void]$sb.Append('.*')
        }
        continue
      }
      [void]$sb.Append('[^/]*')
      $i = $i + 1
      continue
    }
    if ($c -eq '?') {
      [void]$sb.Append('[^/]')
      $i = $i + 1
      continue
    }
    [void]$sb.Append([regex]::Escape([string]$c))
    $i = $i + 1
  }
  [void]$sb.Append('$')
  return New-Object System.Text.RegularExpressions.Regex($sb.ToString(), 'IgnoreCase')
}

function Get-RelPath {
  param([string]$RootPath, [string]$FullPath)
  $r = $FullPath
  $prefix = $RootPath
  if (-not $prefix.EndsWith('\') -and -not $prefix.EndsWith('/')) { $prefix = $prefix + '\' }
  if ($r.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) {
    $r = $r.Substring($prefix.Length)
  }
  return $r.Replace('\', '/')
}

function Get-ScanFiles {
  param([string]$RootPath)
  $stack = New-Object 'System.Collections.Generic.Stack[string]'
  $stack.Push($RootPath)
  $files = New-Object 'System.Collections.Generic.List[string]'
  while ($stack.Count -gt 0) {
    $dir = $stack.Pop()
    $entries = $null
    try { $entries = [System.IO.Directory]::EnumerateFileSystemEntries($dir) }
    catch { continue }
    foreach ($e in $entries) {
      $name = [System.IO.Path]::GetFileName($e)
      $isDir = $false
      try { $isDir = [System.IO.Directory]::Exists($e) } catch { $isDir = $false }
      if ($isDir) {
        $attrs = $null
        try { $attrs = [System.IO.File]::GetAttributes($e) } catch { $attrs = $null }
        if ($null -ne $attrs -and (($attrs -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)) { continue }
        if ($SkipDirs -notcontains $name) { $stack.Push($e) }
      } else {
        $files.Add($e)
      }
    }
  }
  return $files
}

function Get-Lines {
  param([string]$Text)
  return ($Text -split '\r\n|\n|\r')
}

function Test-InStringLiteral {
  param([string]$Line, [int]$Pos)
  $dq = 0
  $sq = 0
  $bt = 0
  $i = 0
  while ($i -lt $Pos) {
    $c = $Line[$i]
    if ($c -eq '\') { $i = $i + 2; continue }
    if ($c -eq '"') { $dq = $dq + 1 }
    elseif ($c -eq "'") { $sq = $sq + 1 }
    elseif ($c -eq [char]96) { $bt = $bt + 1 }
    $i = $i + 1
  }
  if (($dq % 2) -eq 1) { return $true }
  if (($sq % 2) -eq 1) { return $true }
  if (($bt % 2) -eq 1) { return $true }
  return $false
}

function Get-ScopeWord {
  param([string]$Scope)
  if ($Scope -eq 'commit') { return 'a commit message' }
  return 'code scope (outside the locale surface)'
}

function Invoke-LineScan {
  param([string]$RelPath, [int]$LineNo, [string]$Line, [string]$Scope)
  if ([string]::IsNullOrEmpty($Line)) { return }

  # 1. non-ASCII characters, classified by what they break
  for ($i = 0; $i -lt $Line.Length; $i++) {
    $ch = $Line[$i]
    if ([int]$ch -lt 128) { continue }
    $code = ('U+{0:X4}' -f [int]$ch)
    if ([char]::IsLetter($ch)) {
      $inside = $false
      if ($Scope -eq 'code') { $inside = Test-InStringLiteral -Line $Line -Pos $i }
      if ($inside) {
        Add-Finding $RelPath $LineNo ($i + 1) 'CLP003' 'FAIL' (
          'non-ASCII letter ' + $code + ' inside a string literal; user-facing copy belongs in a locale key') $code
      } else {
        Add-Finding $RelPath $LineNo ($i + 1) 'CLP001' 'FAIL' (
          'non-ASCII letter ' + $code + ' in ' + (Get-ScopeWord $Scope) + '; write English') $code
      }
    } elseif ([char]::IsDigit($ch)) {
      Add-Finding $RelPath $LineNo ($i + 1) 'CLP001' 'FAIL' (
        'non-ASCII digit ' + $code + ' in ' + (Get-ScopeWord $Scope) + '; write ASCII') $code
    } else {
      Add-Finding $RelPath $LineNo ($i + 1) 'CLP007' 'WARN' (
        'typographic character ' + $code + ' (symbol, punctuation or exotic space); ASCII it, or run encoding-hygiene if the bytes are wrong') $code
    }
  }

  # 2. declared lexicon tokens
  if ($null -ne $script:StrongRegex) {
    foreach ($m in $script:StrongRegex.Matches($Line)) {
      $tok = $m.Value.ToLowerInvariant()
      Add-Finding $RelPath $LineNo ($m.Index + 1) 'CLP002' 'FAIL' (
        "declared language token '" + $tok + "' in " + (Get-ScopeWord $Scope) + '; write English') $tok
    }
  }
  if ($null -ne $script:WeakRegex) {
    foreach ($m in $script:WeakRegex.Matches($Line)) {
      $tok = $m.Value.ToLowerInvariant()
      Add-Finding $RelPath $LineNo ($m.Index + 1) 'CLP004' 'WARN' (
        "ambiguous token '" + $tok + "' - triage: translate, exclude with a reason, or baseline") $tok
    }
  }
}

function Invoke-TextScan {
  param([string]$RelPath, [string]$Text, [string]$Scope)
  $no = 0
  foreach ($line in (Get-Lines $Text)) {
    $no = $no + 1
    Invoke-LineScan -RelPath $RelPath -LineNo $no -Line $line -Scope $Scope
  }
}

# ---------------------------------------------------------------- config

function Read-Config {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    Add-Refusal 'CLP005' ('no config at ' + $Path + ' - copy templates/code-language.config.json and fill it; the gate does not guess a language')
    return $null
  }
  try {
    $raw = Get-Content -LiteralPath $Path -Raw -Encoding UTF8
    return ($raw | ConvertFrom-Json)
  } catch {
    Add-Refusal 'CLP005' ('config is not valid JSON: ' + $Path + ' - ' + $_.Exception.Message)
    return $null
  }
}

function Test-ConfigShape {
  param($Cfg)
  $errors = New-Object 'System.Collections.Generic.List[string]'

  $ver = Get-JsonProp $Cfg 'schemaVersion' $null
  if ($null -eq $ver -or [int]$ver -ne 1) {
    $errors.Add('schemaVersion must be 1')
  }

  $owner = [string](Get-JsonProp $Cfg 'ownerLanguage' '')
  if ([string]::IsNullOrWhiteSpace($owner)) {
    $errors.Add("ownerLanguage is required - name the language the owner actually speaks")
  } elseif ($owner.Trim().ToLowerInvariant() -match '^(todo|tbd|unknown|n/a|na|xxx|\?+)' -or $owner -match '(?i)\btodo\b') {
    $errors.Add("ownerLanguage is a placeholder ('" + $owner.Trim() + "') - a real language name is required")
  }

  $include = @(Get-JsonProp $Cfg 'include' @())
  $includeReal = @()
  foreach ($g in $include) {
    if (-not [string]::IsNullOrWhiteSpace([string]$g)) { $includeReal += [string]$g }
  }
  if ($includeReal.Count -eq 0) {
    $errors.Add('include must list at least one source glob (for example app/**/*.php)')
  }

  $lex = Get-JsonProp $Cfg 'lexicon' $null
  $strong = @()
  $weak = @()
  if ($null -ne $lex) {
    $strong = @(Get-JsonProp $lex 'strong' @())
    $weak = @(Get-JsonProp $lex 'weak' @())
  }
  if ($strong.Count -eq 0) {
    $errors.Add('lexicon.strong must name at least one word of the owner language - an ASCII-only foreign language is invisible to a non-ASCII scan')
  }
  foreach ($t in ($strong + $weak)) {
    $ts = [string]$t
    if ($ts -notmatch "^[\p{L}\p{M}\-']+$") {
      $errors.Add("lexicon token '" + $ts + "' is not a single word of letters (one word per token, no spaces)")
    }
  }

  return $errors
}

function Set-LexiconRegex {
  param([string[]]$Strong, [string[]]$Weak)
  if ($Strong.Count -gt 0) {
    $alts = @()
    foreach ($t in $Strong) { $alts += [regex]::Escape([string]$t) }
    $script:StrongRegex = New-Object System.Text.RegularExpressions.Regex(
      ('(?i)\b(?:' + ($alts -join '|') + ')\b'), 'None')
  }
  if ($Weak.Count -gt 0) {
    $alts = @()
    foreach ($t in $Weak) { $alts += [regex]::Escape([string]$t) }
    $script:WeakRegex = New-Object System.Text.RegularExpressions.Regex(
      ('(?i)\b(?:' + ($alts -join '|') + ')\b'), 'None')
  }
}

# ---------------------------------------------------------------- baseline

function Read-Baseline {
  param([string]$Path)
  $map = @{}
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    Add-Refusal 'CLP005' ('baseline file not found: ' + $Path)
    return $map
  }
  $n = 0
  foreach ($line in (Get-Content -LiteralPath $Path -Encoding UTF8)) {
    $n = $n + 1
    $l = $line.Trim()
    if ($l.Length -eq 0 -or $l.StartsWith('#')) { continue }
    $parts = $l.Split('|')
    if ($parts.Length -ne 3) {
      Add-Refusal 'CLP005' ('baseline line ' + $n + ' is not path|rule|token: ' + $l)
      continue
    }
    if ($parts[0].StartsWith('/') -or $parts[0].Contains('..')) {
      Add-Refusal 'CLP005' ('baseline line ' + $n + ' must be relative to the root: ' + $parts[0])
      continue
    }
    $key = $parts[0].Replace('\', '/') + '|' + $parts[1].Trim() + '|' + $parts[2].Trim()
    if (-not $map.ContainsKey($key)) { $map[$key] = $false }
  }
  return $map
}

# ---------------------------------------------------------------- modes

function Invoke-TreeMode {
  param([string]$RootPath, $Cfg)
  $include = @(Get-JsonProp $Cfg 'include' @())
  $locale = @(Get-JsonProp $Cfg 'locale' @())
  $excl = @(Get-JsonProp $Cfg 'exclusions' @())

  $incRe = @()
  foreach ($g in $include) { $incRe += (ConvertTo-PathRegex ([string]$g)) }
  $locRe = @()
  foreach ($g in $locale) { $locRe += (ConvertTo-PathRegex ([string]$g)) }
  $exRe = @()
  foreach ($e in $excl) {
    $exRe += [pscustomobject]@{
      glob   = [string](Get-JsonProp $e 'glob' '')
      reason = [string](Get-JsonProp $e 'reason' '')
      regex  = (ConvertTo-PathRegex ([string](Get-JsonProp $e 'glob' '')))
    }
  }

  # exclusion hygiene: every exclusion must be justified and must match something
  $allFiles = Get-ScanFiles -RootPath $RootPath
  $rels = New-Object 'System.Collections.Generic.List[string]'
  foreach ($f in $allFiles) { $rels.Add((Get-RelPath -RootPath $RootPath -FullPath $f)) }

  # the universe an exclusion is judged against: files the include globs select
  $includedRels = New-Object 'System.Collections.Generic.List[string]'
  foreach ($r in $rels) {
    foreach ($re in $incRe) {
      if ($re.IsMatch($r)) { $includedRels.Add($r); break }
    }
  }

  foreach ($e in $exRe) {
    if ([string]::IsNullOrWhiteSpace($e.reason)) {
      Add-Refusal 'CLP005' ('exclusion ' + $e.glob + ' has no reason - every exclusion states why in the config')
      continue
    }
    if ($e.reason.Trim().ToLowerInvariant() -match '^(todo|tbd|unknown|\?+)' -or $e.reason -match '(?i)\btodo\b') {
      Add-Refusal 'CLP005' ('exclusion ' + $e.glob + ' has a placeholder reason')
      continue
    }
    $hits = 0
    foreach ($r in $includedRels) { if ($e.regex.IsMatch($r)) { $hits = $hits + 1 } }
    if ($hits -eq 0) {
      Add-Refusal 'CLP006' ('exclusion ' + $e.glob + ' matches no file - stale exclusions are removed, not kept')
    } elseif ($hits -eq $includedRels.Count) {
      Add-Refusal 'CLP005' ('exclusion ' + $e.glob + ' covers every included file - the gate would judge nothing')
    }
  }

  $scanned = 0
  foreach ($full in $allFiles) {
    $rel = Get-RelPath -RootPath $RootPath -FullPath $full
    $isIncluded = $false
    foreach ($re in $incRe) { if ($re.IsMatch($rel)) { $isIncluded = $true; break } }
    if (-not $isIncluded) { continue }
    $isLocale = $false
    foreach ($re in $locRe) { if ($re.IsMatch($rel)) { $isLocale = $true; break } }
    if ($isLocale) { continue }
    $isExcluded = $false
    foreach ($e in $exRe) { if ($e.regex.IsMatch($rel)) { $isExcluded = $true; break } }
    if ($isExcluded) { continue }

    $scanned = $scanned + 1
    $bytes = $null
    try { $bytes = [System.IO.File]::ReadAllBytes($full) }
    catch {
      Add-Finding $rel 0 0 'CLP900' 'FAIL' 'file could not be read' 'unreadable'
      continue
    }
    $enc = New-Object System.Text.UTF8Encoding($false, $true)
    $text = $null
    try { $text = $enc.GetString($bytes) }
    catch {
      Add-Finding $rel 1 1 'CLP900' 'FAIL' 'file is not valid UTF-8; the language cannot be judged - run encoding-hygiene, then re-run this gate' 'not-utf8'
      continue
    }
    if ($text.Length -gt 0 -and [int]$text[0] -eq 65279) {
      $script:Notes.Add($rel + ': leading BOM - encoding-hygiene owns that byte; not a language finding')
      $text = $text.Substring(1)
    }
    Invoke-TextScan -RelPath $rel -Text $text -Scope 'code'
  }

  return $scanned
}

function Invoke-MessageMode {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    Add-Refusal 'CLP005' ('message file not found: ' + $Path)
    return 0
  }
  $enc = New-Object System.Text.UTF8Encoding($false, $true)
  $text = $null
  try { $text = $enc.GetString([System.IO.File]::ReadAllBytes($Path)) }
  catch {
    Add-Refusal 'CLP900' ($Path + ' is not valid UTF-8 - run encoding-hygiene first')
    return 0
  }
  if ($text.Length -gt 0 -and [int]$text[0] -eq 65279) { $text = $text.Substring(1) }
  Invoke-TextScan -RelPath ([System.IO.Path]::GetFileName($Path)) -Text $text -Scope 'commit'
  return 1
}

function Invoke-CommitMode {
  param([string]$RootPath, [int]$Count)
  $git = Get-Command git -ErrorAction SilentlyContinue
  if ($null -eq $git) {
    Add-Refusal 'CLP005' '-CheckCommits needs git on PATH'
    return 0
  }
  $prevEnc = [Console]::OutputEncoding
  $prevEap = $ErrorActionPreference
  $fmt = '%h' + [char]31 + '%B' + [char]30
  $out = $null
  $gitExit = 1
  try {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
    # A native command writing to stderr becomes a terminating error under
    # ErrorActionPreference=Stop in Windows PowerShell 5.1. The gate must refuse,
    # never crash, so stderr is captured and discarded for this one call.
    $ErrorActionPreference = 'Continue'
    $out = & git -C $RootPath log ('-n' + $Count) ('--format=' + $fmt) 2>$null
    $gitExit = $LASTEXITCODE
  } catch {
    $gitExit = 1
  } finally {
    $ErrorActionPreference = $prevEap
    try { [Console]::OutputEncoding = $prevEnc } catch { }
  }
  if ($gitExit -ne 0 -or $null -eq $out) {
    Add-Refusal 'CLP005' ('-CheckCommits needs a git working tree: ' + $RootPath)
    return 0
  }
  $text = ($out -join "`n")
  $chunks = $text -split [char]30
  $seenCommits = 0
  foreach ($chunk in $chunks) {
    $c = $chunk.Trim()
    if ($c.Length -eq 0) { continue }
    $parts = $c -split [char]31, 2
    if ($parts.Length -lt 2) { continue }
    $sha = $parts[0].Trim()
    $body = $parts[1]
    $seenCommits = $seenCommits + 1
    Invoke-TextScan -RelPath ('commit:' + $sha) -Text $body -Scope 'commit'
  }
  return $seenCommits
}

# ---------------------------------------------------------------- selftest

function Invoke-SelfTest {
  $here = $PSScriptRoot
  $fx = Join-Path $here 'fixtures'
  $cases = @(
    @{ name = 'pass'; expect = 0; extra = @() },
    @{ name = 'pass-with-baseline'; expect = 0; extra = @() },
    @{ name = 'fail-lexicon'; expect = 1; extra = @() },
    @{ name = 'fail-unicode'; expect = 1; extra = @() },
    @{ name = 'fail-inline-copy'; expect = 1; extra = @() },
    @{ name = 'fail-utf8'; expect = 1; extra = @() },
    @{ name = 'fail-config'; expect = 2; extra = @() },
    @{ name = 'fail-stale-baseline'; expect = 2; extra = @() },
    @{ name = 'fail-broad-exclusion'; expect = 2; extra = @() },
    @{ name = 'fail-empty-include'; expect = 2; extra = @() },
    @{ name = 'fail-commit-message'; expect = 1; extra = @() }
  )
  $shell = (Get-Process -Id $PID).Path
  $bad = 0
  $done = 0
  foreach ($c in $cases) {
    $dir = Join-Path $fx $c.name
    if (-not (Test-Path -LiteralPath $dir -PathType Container)) {
      Write-Host ('fixture=' + $c.name + ' MISSING at ' + $dir)
      $bad = $bad + 1
      continue
    }
    $childArgs = @(
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', $PSCommandPath, '-Root', $dir, '-Quiet'
    )
    $bl = Join-Path $dir '.code-language-baseline'
    if (Test-Path -LiteralPath $bl -PathType Leaf) {
      $childArgs += @('-Baseline', $bl)
    }
    $msg = Join-Path $dir 'message.txt'
    if (Test-Path -LiteralPath $msg -PathType Leaf) {
      $childArgs += @('-CheckMessage', $msg)
    }
    if ($c.extra.Count -gt 0) { $childArgs += $c.extra }

    & $shell @childArgs | Out-Null
    $actual = $LASTEXITCODE
    $done = $done + 1
    $verdict = 'FAIL'
    if ($actual -eq $c.expect) { $verdict = 'PASS' } else { $bad = $bad + 1 }
    Write-Host ('fixture=' + $c.name.PadRight(22) + ' expect=' + $c.expect + ' actual=' + $actual + ' ' + $verdict)
  }
  if ($bad -eq 0) {
    Write-Host ('selftest: ' + $done + '/' + $done + ' fixtures behaved as specified')
    return $EXIT_PASS
  }
  Write-Host ('selftest: ' + $bad + ' fixture(s) did not behave as specified')
  return $EXIT_SELFTEST
}

# ---------------------------------------------------------------- main

if ($SelfTest) {
  $code = Invoke-SelfTest
  exit $code
}

if ([string]::IsNullOrWhiteSpace($Root)) { $Root = '.' }
if (-not (Test-Path -LiteralPath $Root -PathType Container)) {
  Write-Output ('REFUSED CLP005 root is not a directory: ' + $Root)
  exit $EXIT_REFUSED
}
$rootPath = (Resolve-Path -LiteralPath $Root).ProviderPath
if ($rootPath -match '^[A-Za-z]:$') { $rootPath = $rootPath + '\' }
$rootPath = $rootPath.TrimEnd('\', '/')
if ($rootPath -match '^[A-Za-z]:$') { $rootPath = $rootPath + '\' }

if ([string]::IsNullOrWhiteSpace($Config)) { $Config = Join-Path $rootPath '.code-language.json' }
elseif (-not [System.IO.Path]::IsPathRooted($Config)) { $Config = Join-Path $rootPath $Config }

$cfg = Read-Config -Path $Config
$scanned = 0
$commitsChecked = 0

if ($null -ne $cfg) {
  $shapeErrors = Test-ConfigShape -Cfg $cfg
  foreach ($e in $shapeErrors) { Add-Refusal 'CLP005' $e }
}

if ($script:Refusals.Count -eq 0) {
  $strong = @(Get-JsonProp (Get-JsonProp $cfg 'lexicon' $null) 'strong' @())
  $weak = @(Get-JsonProp (Get-JsonProp $cfg 'lexicon' $null) 'weak' @())
  Set-LexiconRegex -Strong $strong -Weak $weak

  if (-not [string]::IsNullOrWhiteSpace($CheckMessage)) {
    $p = $CheckMessage
    if (-not [System.IO.Path]::IsPathRooted($p)) { $p = Join-Path $rootPath $p }
    $scanned = Invoke-MessageMode -Path $p
  } elseif ($CheckCommits -gt 0) {
    $commitsChecked = Invoke-CommitMode -RootPath $rootPath -Count $CheckCommits
    $scanned = $commitsChecked
  } else {
    $scanned = Invoke-TreeMode -RootPath $rootPath -Cfg $cfg
  }
}

# a gate that judged nothing is not a pass: a typo in an include glob must not go green
if ($script:Refusals.Count -eq 0 -and $scanned -eq 0) {
  Add-Refusal 'CLP005' 'no file was scanned - the include globs match no real path, and a gate that judges nothing is not a pass'
}

# baseline application
$baselinedCount = 0
$staleKeys = @()
if (-not [string]::IsNullOrWhiteSpace($Baseline) -and $script:Refusals.Count -eq 0) {
  $bl = $Baseline
  if (-not [System.IO.Path]::IsPathRooted($bl)) { $bl = Join-Path $rootPath $bl }
  $baseMap = Read-Baseline -Path $bl
  if ($baseMap.Count -gt 0 -or (Test-Path -LiteralPath $bl -PathType Leaf)) {
    foreach ($f in $script:Findings) {
      $k = $f.path + '|' + $f.rule + '|' + $f.token
      if ($baseMap.ContainsKey($k)) {
        $f.baselined = $true
        $baseMap[$k] = $true
        $baselinedCount = $baselinedCount + 1
      }
    }
    foreach ($k in $baseMap.Keys) {
      if (-not $baseMap[$k]) { $staleKeys += $k }
    }
    foreach ($k in $staleKeys) {
      Add-Refusal 'CLP006' ('baseline entry matches no finding: ' + $k + ' - baselines shrink, they never persist')
    }
  }
}

$failCount = 0
$warnCount = 0
foreach ($f in $script:Findings) {
  if ($f.baselined) { continue }
  if ($f.severity -eq 'FAIL') { $failCount = $failCount + 1 }
  if ($f.severity -eq 'WARN') { $warnCount = $warnCount + 1 }
}

$exitCode = $EXIT_PASS
if ($script:Refusals.Count -gt 0) { $exitCode = $EXIT_REFUSED }
elseif ($failCount -gt 0) { $exitCode = $EXIT_FAIL }

$printedList = $script:Findings
$truncated = $false
if ($script:Findings.Count -gt $MaxFindings) {
  $printedList = $script:Findings.GetRange(0, $MaxFindings)
  $truncated = $true
}

if ($Json) {
  # PS 5.1: ConvertTo-Json on a generic List of PSObjects throws "Argument types do not
  # match"; a typed array from ToArray() is the supported shape.
  $payload = @{
    tool       = 'code-language-policy'
    root       = $rootPath
    config     = $Config
    exit       = $exitCode
    scanned    = $scanned
    fail       = $failCount
    warn       = $warnCount
    baselined  = $baselinedCount
    truncated  = $truncated
    refused    = $script:Refusals.ToArray()
    notes      = $script:Notes.ToArray()
    findings   = $printedList.ToArray()
  }
  $payload | ConvertTo-Json -Depth 6
  exit $exitCode
}

foreach ($r in $script:Refusals) { Write-Line ('REFUSED ' + $r) }
if ($script:Refusals.Count -gt 0) {
  Write-Line ('REFUSED code-language: ' + $script:Refusals.Count + ' problem(s) - fix the config before the gate can judge anything')
  exit $exitCode
}

foreach ($f in $printedList) {
  if ($f.line -gt 0) {
    $loc = $f.path + ':' + $f.line + ':' + $f.column
  } else {
    $loc = $f.path
  }
  $tag = $f.severity
  if ($f.baselined) { $tag = 'BASELINED' }
  Write-Line ($loc + ' ' + $f.rule + ' ' + $tag + ' ' + $f.message)
}
if ($truncated) {
  Write-Line ('... truncated at ' + $MaxFindings + ' of ' + $script:Findings.Count + ' findings; fix these first, then re-run')
}
foreach ($n in $script:Notes) { Write-Line ('NOTE ' + $n) }

$summary = 'code-language: scanned=' + $scanned + ' FAIL=' + $failCount + ' WARN=' + $warnCount + ' BASELINED=' + $baselinedCount
if ($exitCode -eq $EXIT_PASS) { Write-Line ($summary + ' verdict=PASS') }
else { Write-Line ($summary + ' verdict=FAIL') }
exit $exitCode
