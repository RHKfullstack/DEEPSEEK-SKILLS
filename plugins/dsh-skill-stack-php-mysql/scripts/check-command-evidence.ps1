<#
  check-command-evidence.ps1 -- the gate for a stack-php-mysql COMMAND-EVIDENCE table.

  WHY THIS EXISTS
  A command quoted into a report is not evidence. A row that says "run=yes" with no exit code and
  no output excerpt is a claim, and this script refuses it. That is the whole point: the skill's
  rule was "never mark PASSED something you could not run", and nothing checked it.

  EXIT CODES
    0  the table passes every rule
    1  the table violates at least one rule (every violation is printed with its line and rule id)
    2  usage error: evidence file missing, required-commands.json missing or unparseable

  USAGE
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts\check-command-evidence.ps1 `
      -EvidencePath path\to\COMMAND-EVIDENCE.md

  REQUIRED TABLE (the seven columns, in this order)
    | id | command | exists | probe | run | exit | evidence |

  RULES
    R01  a markdown table with the exact header must exist, with at least one data row
    R02  every data row has exactly seven cells
    R03  every id in required-commands.json appears exactly once; no unknown id
    R04  exists is exactly "yes" or "no"
    R05  exists=yes requires a recorded probe (Get-Command / Test-Path / --version / -v ...),
         because existence is measured, never recalled
    R06  exists=no forces run=no, exit="-", and an UNAVAILABLE:/NOT-APPLICABLE: marker
    R07  run=yes requires a real integer exit code AND an output excerpt of 20+ chars;
         a run marker in the evidence cell of a run=yes row is a contradiction
    R08  run=no requires exit="-" and one of UNAVAILABLE: / NOT-APPLICABLE: / MANUAL:
    R09  the command must not name a tool this host does not have
         (pwsh, sed, head, uniq, cmp, grep, or the sort alias with flags)
    R10  one command, one exit code: no unquoted ; && || chain inside a command cell
    R11  the command must not discard or truncate its own output
         (Out-Null, Select-Object -First/-Last) -- R07 needs that output, and a truncated
         native pipeline can end the child before it reports its real exit code
    R12  no unfilled template placeholder survives in a cell (TODO, TBD, unknown, ?, <name>)

  This script runs no native command, so no exit code of its own can be swallowed by a pipeline.
#>

param(
  [string]$EvidencePath = '',
  [string]$RequiredPath = ''
)

$ErrorActionPreference = 'Stop'

$script:Failures = @()
$script:RowsChecked = 0

function Add-Failure {
  param([string]$Rule, [int]$Line, [string]$Id, [string]$Message)
  $script:Failures += [pscustomobject]@{
    Rule    = $Rule
    Line    = $Line
    Id      = $Id
    Message = $Message
  }
}

function Exit-Usage {
  param([string]$Message)
  Write-Output ('USAGE ERROR: ' + $Message)
  Write-Output 'GATE: ERROR'
  exit 2
}

function Split-TableRow {
  param([string]$Line)
  $t = $Line.Trim()
  $t = $t -replace '^\|', ''
  $t = $t -replace '\|$', ''
  # a markdown table escapes a literal pipe as \| ; split only on unescaped pipes, then unescape,
  # so a command cell may legitimately contain a pipeline (Get-Content x | Select-String y)
  $cells = @($t -split '(?<!\\)\|')
  $out = @()
  foreach ($c in $cells) {
    $v = ($c -replace '\\\|', '|').Trim()
    # a command is conventionally written in inline code; compare the value, not the markup
    if ($v.Length -ge 2 -and $v.StartsWith('`') -and $v.EndsWith('`')) {
      $v = $v.Substring(1, $v.Length - 2).Trim()
    }
    $out += $v
  }
  return ,$out
}

function Test-UnquotedChain {
  param([string]$Text)
  $inDouble = $false
  $inSingle = $false
  for ($i = 0; $i -lt $Text.Length; $i++) {
    $ch = $Text[$i]
    if ($ch -eq [char]34 -and (-not $inSingle)) { $inDouble = -not $inDouble; continue }
    if ($ch -eq [char]39 -and (-not $inDouble)) { $inSingle = -not $inSingle; continue }
    if ($inDouble -or $inSingle) { continue }
    if ($ch -eq [char]59) { return $true }
    if ($ch -eq [char]38 -and ($i + 1) -lt $Text.Length -and $Text[$i + 1] -eq [char]38) { return $true }
    if ($ch -eq [char]124 -and ($i + 1) -lt $Text.Length -and $Text[$i + 1] -eq [char]124) { return $true }
  }
  return $false
}

# ---- argument resolution -------------------------------------------------------------------

if ($EvidencePath -eq '') { $EvidencePath = Join-Path (Get-Location).Path 'COMMAND-EVIDENCE.md' }
if (-not (Test-Path -LiteralPath $EvidencePath)) {
  Exit-Usage ('evidence file not found: ' + $EvidencePath)
}
$EvidencePath = (Resolve-Path -LiteralPath $EvidencePath).Path

if ($RequiredPath -eq '') { $RequiredPath = Join-Path $PSScriptRoot 'required-commands.json' }
if (-not (Test-Path -LiteralPath $RequiredPath)) {
  Exit-Usage ('required-commands.json not found: ' + $RequiredPath)
}

$requiredIds = @()
try {
  $reqRaw = Get-Content -LiteralPath $RequiredPath -Raw -Encoding UTF8
  $reqObj = ConvertFrom-Json $reqRaw
  foreach ($c in $reqObj.commands) { $requiredIds += [string]$c.id }
}
catch {
  Exit-Usage ('required-commands.json is not valid JSON: ' + $_.Exception.Message)
}
if ($requiredIds.Count -eq 0) { Exit-Usage 'required-commands.json lists no command ids' }

# ---- read the evidence file ----------------------------------------------------------------

$raw = @(Get-Content -LiteralPath $EvidencePath -Encoding UTF8)
$lineCount = $raw.Count

$headerIndex = -1
for ($i = 0; $i -lt $lineCount; $i++) {
  if ($raw[$i] -match '^\s*\|') { $headerIndex = $i; break }
}

if ($headerIndex -lt 0) {
  Add-Failure 'R01' 1 '' 'no markdown table found: no line starts with "|"'
}

$expectedHeader = @('id', 'command', 'exists', 'probe', 'run', 'exit', 'evidence')
$tableStart = -1
$dataStart = -1

if ($headerIndex -ge 0) {
  $headerCells = Split-TableRow $raw[$headerIndex]
  $headerOk = $true
  if ($headerCells.Count -ne 7) { $headerOk = $false }
  else {
    for ($h = 0; $h -lt 7; $h++) {
      if ($headerCells[$h].ToLower() -ne $expectedHeader[$h]) { $headerOk = $false }
    }
  }
  if (-not $headerOk) {
    Add-Failure 'R01' ($headerIndex + 1) '' ('table header must be exactly: | ' + ($expectedHeader -join ' | ') + ' |')
  }
  else {
    $tableStart = $headerIndex
    # the row after the header must be the markdown delimiter row
    if (($headerIndex + 1) -lt $lineCount -and $raw[$headerIndex + 1] -match '^\s*\|[\s:\-\|]+\|\s*$') {
      $dataStart = $headerIndex + 2
    }
    else {
      Add-Failure 'R01' ($headerIndex + 2) '' 'header is not followed by a markdown delimiter row'
    }
  }
}

$seenIds = @{}
$rowCount = 0

if ($dataStart -ge 0) {
  for ($i = $dataStart; $i -lt $lineCount; $i++) {
    $line = $raw[$i]
    if ($line -notmatch '^\s*\|') { break }

    $lineNo = $i + 1
    $cells = Split-TableRow $line

    if ($cells.Count -ne 7) {
      Add-Failure 'R02' $lineNo '' ('row has ' + $cells.Count + ' cells, expected 7')
      continue
    }

    $rowCount++
    $script:RowsChecked++
    $id       = $cells[0]
    $command  = $cells[1]
    $exists   = $cells[2]
    $probe    = $cells[3]
    $run      = $cells[4]
    $exitCell = $cells[5]
    $evidence = $cells[6]

    # R03 -- id coverage
    if ($id -eq '') {
      Add-Failure 'R03' $lineNo '(none)' 'empty id cell'
    }
    elseif ($requiredIds -notcontains $id) {
      Add-Failure 'R03' $lineNo $id 'id is not one of the twelve required command ids (leave no example rows behind)'
    }
    elseif ($seenIds.ContainsKey($id)) {
      Add-Failure 'R03' $lineNo $id ('id appears more than once; first seen on line ' + $seenIds[$id])
    }
    else {
      $seenIds[$id] = $lineNo
    }

    # R12 -- unfilled placeholders. One finding per row, naming every column still unfilled: a row
    # that has not been filled cannot also be judged on its values, so R04..R08 skip it.
    $placeholderCols = @()
    $placeholderCells = @(1, 2, 3, 4, 6)
    foreach ($ci in $placeholderCells) {
      $cellValue = $cells[$ci]
      if ($cellValue -eq '') { $placeholderCols += ($expectedHeader[$ci] + ' is empty'); continue }
      if ($cellValue -match '^(?i)(todo|tbd|unknown|\?|n/?a)$') {
        $placeholderCols += ($expectedHeader[$ci] + '="' + $cellValue + '"')
        continue
      }
      if ($cellValue -match '<[A-Za-z_][^>]*>') {
        $placeholderCols += ($expectedHeader[$ci] + '="' + $cellValue + '"')
      }
    }
    $rowUnfilled = ($placeholderCols.Count -gt 0)
    if ($rowUnfilled) {
      Add-Failure 'R12' $lineNo $id ('row is not filled in: ' + ($placeholderCols -join '; '))
    }

    # R09 -- a tool this host does not have
    $bannedPatterns = @(
      @{ Pat = '(?i)\bpwsh\b';        Why = 'pwsh is not installed on this host; the shell is Windows PowerShell 5.1 or powershell.exe' },
      @{ Pat = '(?i)(^|[\s;&|(])sed\s';  Why = 'sed is not installed on this host' },
      @{ Pat = '(?i)(^|[\s;&|(])head\s'; Why = 'head is not installed on this host' },
      @{ Pat = '(?i)(^|[\s;&|(])uniq\b'; Why = 'uniq is not installed on this host' },
      @{ Pat = '(?i)(^|[\s;&|(])cmp\s';  Why = 'cmp is not installed on this host' },
      @{ Pat = '(?i)(^|[\s;&|(])grep\s'; Why = 'grep is not installed on this host (git grep is fine)' },
      @{ Pat = '(?i)\bsort\s+-[a-z]';    Why = 'sort resolves to the Sort-Object alias; "sort -k1 -nr" fails with NamedParameterNotFound' },
      @{ Pat = '(?i)\$\(seq';            Why = '$(seq ...) is expanded by PowerShell before any child process sees it' }
    )
    foreach ($b in $bannedPatterns) {
      if ($command -match $b.Pat) { Add-Failure 'R09' $lineNo $id ('command uses a tool this host does not have: ' + $b.Why) }
      if ($probe -match $b.Pat)   { Add-Failure 'R09' $lineNo $id ('probe uses a tool this host does not have: ' + $b.Why) }
    }

    # R10 -- one command, one exit code
    if (Test-UnquotedChain $command) {
      Add-Failure 'R10' $lineNo $id 'command chains two or more commands with ; && or || -- one exit code cannot cover both; split into separate rows'
    }

    # R11 -- output discarded or truncated
    if ($command -match '(?i)\bOut-Null\b') {
      Add-Failure 'R11' $lineNo $id 'command discards its output with Out-Null; the evidence cell needs that output'
    }
    if ($command -match '(?i)\bSelect-Object\s+-(First|Last)\b') {
      Add-Failure 'R11' $lineNo $id 'command truncates a native pipeline with Select-Object -First/-Last; a truncated child can report -1 instead of its real exit code'
    }

    # R04..R08 judge the VALUES of a row, which is meaningless while the row is still a template
    if (-not $rowUnfilled) {
    # R04 -- exists
    if ($exists -ne 'yes' -and $exists -ne 'no') {
      Add-Failure 'R04' $lineNo $id ('exists must be exactly "yes" or "no", got "' + $exists + '"')
    }

    # R05 -- a recorded probe
    if ($exists -eq 'yes') {
      if ($probe -eq '') {
        Add-Failure 'R05' $lineNo $id 'exists=yes with an empty probe: existence must be measured, not recalled'
      }
      elseif ($probe -notmatch '(?i)(Get-Command|Test-Path|--version|\s-v\s|\s-V\s|where\.exe|Get-ChildItem|Get-Item)') {
        Add-Failure 'R05' $lineNo $id ('exists=yes but the probe records no measurement: "' + $probe + '"')
      }
    }

    # R06 -- a tool that is absent
    if ($exists -eq 'no') {
      if ($run -ne 'no') { Add-Failure 'R06' $lineNo $id ('exists=no requires run=no, got run="' + $run + '"') }
      if ($exitCell -ne '-') { Add-Failure 'R06' $lineNo $id ('exists=no requires exit="-", got "' + $exitCell + '"') }
      if ($evidence -notmatch '^(UNAVAILABLE|NOT-APPLICABLE):\s+\S') {
        Add-Failure 'R06' $lineNo $id 'exists=no requires an "UNAVAILABLE: <why>" or "NOT-APPLICABLE: <why>" marker'
      }
    }

    # R07 / R08 -- did it run, and is there a receipt
    if ($run -eq 'yes') {
      if ($exitCell -notmatch '^-?\d+$') {
        Add-Failure 'R07' $lineNo $id ('run=yes claims a run with no exit code (exit="' + $exitCell + '")')
      }
      if ($evidence.Length -lt 20) {
        Add-Failure 'R07' $lineNo $id 'run=yes claims a run with no output excerpt (evidence shorter than 20 characters)'
      }
      if ($evidence -match '^(UNAVAILABLE|NOT-APPLICABLE|MANUAL):') {
        Add-Failure 'R07' $lineNo $id 'contradiction: run=yes but the evidence cell says the check did not run'
      }
    }
    elseif ($run -eq 'no') {
      if ($exitCell -ne '-') {
        Add-Failure 'R08' $lineNo $id ('run=no requires exit="-", got "' + $exitCell + '"')
      }
      if ($evidence -notmatch '^(UNAVAILABLE|NOT-APPLICABLE|MANUAL):\s+\S') {
        Add-Failure 'R08' $lineNo $id 'run=no requires a reason marker: UNAVAILABLE: / NOT-APPLICABLE: / MANUAL:'
      }
    }
    else {
      Add-Failure 'R08' $lineNo $id ('run must be exactly "yes" or "no", got "' + $run + '"')
    }
    }
  }
}

# R03 -- ids the table never mentions at all
foreach ($rid in $requiredIds) {
  if (-not $seenIds.ContainsKey($rid)) {
    Add-Failure 'R03' 0 $rid 'required command id is missing from the table; an inapplicable command is dismissed with NOT-APPLICABLE, never deleted'
  }
}

if ($dataStart -ge 0 -and $rowCount -eq 0) {
  Add-Failure 'R01' ($dataStart) '' 'the table has a header and no data rows'
}

# ---- report --------------------------------------------------------------------------------

Write-Output 'stack-php-mysql :: command-evidence gate'
Write-Output ('evidence : ' + $EvidencePath)
Write-Output ('required : ' + $requiredIds.Count + ' command ids')
Write-Output ('rows     : ' + $rowCount)
Write-Output ''

if ($script:Failures.Count -eq 0) {
  Write-Output ('SUMMARY rows=' + $rowCount + ' failures=0')
  Write-Output 'GATE: PASS'
  exit 0
}

$ordered = @($script:Failures | Sort-Object -Property Line, Rule)
foreach ($f in $ordered) {
  Write-Output ('FAIL ' + $f.Rule + ' line ' + $f.Line + ' [' + $f.Id + '] ' + $f.Message)
}
Write-Output ''
Write-Output ('SUMMARY rows=' + $rowCount + ' failures=' + $script:Failures.Count)
Write-Output 'GATE: FAIL'
exit 1
