# check-handoff.ps1 - Class B artifact gate for the context-handoff skill.
#
# Validates one HANDOFF.md against the schema the skill ships
# (templates/transfer-document.template.md): 11 numbered sections, an evidence
# command and an observed result on every "done" row, a verify block whose
# expected output is written down, a resume line that resolves to the file it
# sits in, no placeholder left unfilled, no secret value, one live file per
# directory.
#
# Exit codes: 0 = PASS, 1 = gate failure, 2 = usage error (no such file).
# ASCII only on purpose: the script must survive Windows PowerShell 5.1 and pwsh.

[CmdletBinding()]
param(
  [Parameter(Mandatory = $true, Position = 0)]
  [string] $Path,

  # Verify that the paths the handoff names exist on THIS machine. Off by
  # default: a handoff written for another machine carries portable paths.
  [switch] $CheckPaths
)

$ErrorActionPreference = 'Stop'

$problems = New-Object 'System.Collections.Generic.List[string]'

function Add-Problem {
  param([string] $Code, [int] $LineNumber, [string] $Message)
  # Line 0 means "point at the heading of the section this code belongs to".
  if ($LineNumber -eq 0) {
    $sectionNum = 0
    if ($Code -match '^S(\d+)') { $sectionNum = [int] $Matches[1] }
    elseif ($Code -eq 'RESUME-REF') { $sectionNum = 11 }
    if ($sectionNum -gt 0) {
      $h = $script:headings | Where-Object { $_.Num -eq $sectionNum } | Select-Object -First 1
      if ($null -ne $h) { $LineNumber = $h.Index + 1 }
    }
    if ($LineNumber -eq 0) { $LineNumber = 1 }
  }
  $script:problems.Add(('FAIL [{0}] line {1}: {2}' -f $Code, $LineNumber, $Message))
}

if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
  Write-Output "ERROR: no such file: $Path"
  exit 2
}

$resolved = (Resolve-Path -LiteralPath $Path).ProviderPath
$raw = [System.IO.File]::ReadAllText($resolved, [System.Text.Encoding]::UTF8)

if ($raw.Length -eq 0) {
  Add-Problem 'EMPTY' 1 'file is empty'
}
if ($raw.Length -gt 0 -and [int] $raw[0] -eq 0xFEFF) {
  Add-Problem 'ENCODING' 1 'file starts with a UTF-8 BOM; write it as UTF-8 without BOM'
  $raw = $raw.Substring(1)
}
if ($raw.Contains([string][char]0xFFFD)) {
  Add-Problem 'ENCODING' 1 'file contains U+FFFD (mojibake); re-save it as UTF-8'
}

$lines = @($raw -split "`r`n|`n|`r")
$lineCount = $lines.Count

# ---------------------------------------------------------------- title line

$titleLine = ''
if ($lineCount -gt 0) { $titleLine = $lines[0] }

$titleRx = '^# HANDOFF [\u2013\u2014-] (.+?) [\u2013\u2014-] (\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})\s*$'
if ($titleLine -notmatch $titleRx) {
  Add-Problem 'HEADING' 1 'line 1 must be: # HANDOFF <project> <dash> <YYYY-MM-DD HH:MM>'
} else {
  $stampText = '{0}-{1}-{2} {3}:{4}' -f $Matches[2], $Matches[3], $Matches[4], $Matches[5], $Matches[6]
  $stamp = [datetime]::MinValue
  $ok = [datetime]::TryParseExact(
    $stampText, 'yyyy-MM-dd HH:mm', [System.Globalization.CultureInfo]::InvariantCulture,
    [System.Globalization.DateTimeStyles]::None, [ref] $stamp)
  if (-not $ok) {
    Add-Problem 'HEADING' 1 "the timestamp '$stampText' is not a real date/time"
  } elseif ($stamp -gt (Get-Date).AddHours(24)) {
    Add-Problem 'FUTURE-DATE' 1 "timestamp '$stampText' is more than 24h in the future"
  }
}

# ---------------------------------------------------------------- sections

$headings = @()
for ($i = 0; $i -lt $lineCount; $i++) {
  if ($lines[$i] -match '^##\s+(\d{1,2})\.\s+(.+?)\s*$') {
    $headings += [pscustomobject]@{
      Num   = [int] $Matches[1]
      Title = $Matches[2]
      Index = $i
    }
  }
}

$requiredTitles = @(
  'identity', 'goal', 'done', 'progress', 'next', 'files', 'decision', 'open', 'do not redo', 'verify', 'resume'
)

if ($headings.Count -eq 0) {
  Add-Problem 'SECTIONS' 1 'no "## <n>. <title>" headings found'
}

$seen = @{}
$lastNum = 0
foreach ($h in $headings) {
  if ($seen.ContainsKey($h.Num)) {
    Add-Problem 'SECTIONS' ($h.Index + 1) "section $($h.Num) appears more than once"
  }
  $seen[$h.Num] = $true
  if ($h.Num -lt 1 -or $h.Num -gt 11) {
    Add-Problem 'SECTIONS' ($h.Index + 1) "section number $($h.Num) is outside 1..11"
  } elseif ($h.Num -le $lastNum) {
    Add-Problem 'SECTIONS' ($h.Index + 1) "section $($h.Num) is out of order"
  }
  $lastNum = [math]::Max($lastNum, $h.Num)
}

for ($k = 0; $k -lt $requiredTitles.Count; $k++) {
  $num = $k + 1
  if (-not $seen.ContainsKey($num)) {
    Add-Problem 'SECTIONS' 1 ("missing required section {0} ({1})" -f $num, $requiredTitles[$k])
  } else {
    $h = $headings | Where-Object { $_.Num -eq $num } | Select-Object -First 1
    $t = $h.Title.ToLowerInvariant()
    if (-not $t.Contains($requiredTitles[$k])) {
      Add-Problem 'SECTIONS' ($h.Index + 1) ("section {0} title should contain '{1}', found '{2}'" -f $num, $requiredTitles[$k], $h.Title)
    }
  }
}

function Get-SectionLines {
  param([int] $Num)
  $h = $headings | Where-Object { $_.Num -eq $Num } | Select-Object -First 1
  if ($null -eq $h) { return @() }
  $next = $headings | Where-Object { $_.Index -gt $h.Index } | Select-Object -First 1
  $start = $h.Index + 1
  if ($null -ne $next) { $end = $next.Index - 1 } else { $end = $lineCount - 1 }
  if ($end -lt $start) { return @() }
  return @($lines[$start..$end])
}

function Get-FilledLines {
  param([int] $Num)
  return @(Get-SectionLines $Num | Where-Object { $_.Trim().Length -gt 0 })
}

# True when a section body carries no decision: empty, a bare dash, or the word
# none / n/a. A heading followed by "-" is not content.
function Test-EmptyBody {
  param([object[]] $BodyLines)
  $filled = @($BodyLines | Where-Object { $_.Trim().Length -gt 0 })
  if ($filled.Count -eq 0) { return $true }
  $meaningful = @($filled | ForEach-Object {
      $v = ($_ -replace '^\s*[-*]\s*', '').Trim()
      $v
    } | Where-Object { $_.Length -gt 0 -and $_ -notmatch '(?i)^(none|n/a|-|nothing)\.?$' })
  return ($meaningful.Count -eq 0)
}

# ---------------------------------------------------------------- placeholders

$placeholderRules = @(
  @{ Code = 'PLACEHOLDER'; Rx = '(?<![!\w])<[A-Za-z_][^>\r\n]{0,80}>' },
  @{ Code = 'PLACEHOLDER'; Rx = '\b(TODO|TBD|FIXME|XXX)\b' },
  @{ Code = 'PLACEHOLDER'; Rx = '^\s*(\.\.\.|\u2026)\s*$' },
  @{ Code = 'RESUME-REF'; Rx = '(?i)\b(as discussed|see above|as mentioned earlier|per our conversation|the bug we discussed|same as before|as before)\b' }
)

for ($i = 0; $i -lt $lineCount; $i++) {
  $text = $lines[$i]
  foreach ($rule in $placeholderRules) {
    if ($text -match $rule.Rx) {
      Add-Problem $rule.Code ($i + 1) ("unresolved text: '{0}'" -f $Matches[0])
    }
  }
}

# ---------------------------------------------------------------- secrets

$secretRules = @(
  @{ Name = 'private key block'; Rx = '-----BEGIN [A-Z ]*PRIVATE KEY-----' },
  @{ Name = 'OpenAI-style key'; Rx = '\bsk-[A-Za-z0-9_-]{20,}' },
  @{ Name = 'GitHub token'; Rx = '\bgh[pousr]_[A-Za-z0-9]{20,}' },
  @{ Name = 'AWS access key id'; Rx = '\bAKIA[0-9A-Z]{16}\b' },
  @{ Name = 'Slack token'; Rx = '\bxox[abprs]-[A-Za-z0-9-]{10,}' },
  @{ Name = 'JWT'; Rx = '\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}' },
  @{ Name = 'assigned secret value'; Rx = '(?i)\b(password|passwd|secret|api[_-]?key|access[_-]?token|client[_-]?secret)\s*[:=]\s*["'']?[A-Za-z0-9_\-\.!@#$%^&*+/]{16,}' }
)

for ($i = 0; $i -lt $lineCount; $i++) {
  $text = $lines[$i]
  foreach ($rule in $secretRules) {
    if ($text -match $rule.Rx) {
      $hit = $Matches[0]
      $prefix = ''
      if ($hit.Length -ge 4) { $prefix = $hit.Substring(0, 4) }
      Add-Problem 'SECRET' ($i + 1) ("possible {0} in the handoff: {1}... ({2} chars, masked) - masked identifier only, and rotate the value" -f $rule.Name, $prefix, $hit.Length)
    }
  }
}

# ---------------------------------------------------------------- section 1

$s1 = Get-FilledLines 1

$workDir = ''
foreach ($l in $s1) {
  if ($l -match '(?i)^\s*-\s*Working directory\s*:\s*(\S.*?)\s*$') {
    $workDir = $Matches[1]
    break
  }
}
if ($workDir.Length -eq 0) {
  Add-Problem 'S1-NO-WORKDIR' 0 'section 1 needs: - Working directory: <absolute path>'
} elseif ($workDir -notmatch '^(?:[A-Za-z]:\\|/)') {
  Add-Problem 'S1-NO-WORKDIR' 0 "working directory '$workDir' is not absolute"
}

$idLine = ''
foreach ($l in $s1) {
  if ($l -match '(?i)^\s*-\s*Repository / branch / HEAD\s*:\s*(\S.*?)\s*$') {
    $idLine = $Matches[1]
    break
  }
}
if ($idLine.Length -eq 0) {
  Add-Problem 'S1-NO-HEAD' 0 'section 1 needs: - Repository / branch / HEAD: <repo> / <branch> / <sha-or-no-git>'
} else {
  $parts = @($idLine -split '\s+/\s+')
  if ($parts.Count -lt 3) {
    Add-Problem 'S1-NO-HEAD' 0 "repository line needs three parts split by '/', found '$idLine'"
  } else {
    $head = $parts[$parts.Count - 1]
    $branch = $parts[$parts.Count - 2]
    if ($head -notmatch '^(?:[0-9a-fA-F]{7,40}|no-git)$') {
      Add-Problem 'S1-NO-HEAD' 0 "HEAD '$head' is not 7-40 hex chars or the literal no-git"
    }
    if ($branch.Length -eq 0 -or $branch -match '(?i)^(none|n/a|-)$') {
      Add-Problem 'S1-NO-BRANCH' 0 'branch is empty'
    }
  }
}

# ---------------------------------------------------------------- section 2

$s2 = Get-SectionLines 2
if (Test-EmptyBody $s2) {
  Add-Problem 'S2-EMPTY' 0 'section 2 (goal in one sentence) has no content'
}

# ---------------------------------------------------------------- section 3

$s3 = Get-SectionLines 3
$tableRows = @()
foreach ($l in $s3) {
  if ($l.Trim().StartsWith('|')) { $tableRows += $l }
}
if ($tableRows.Count -lt 3) {
  Add-Problem 'S3-EMPTY' 0 'section 3 needs a table with a header, a separator and at least one done row'
} else {
  $headerCells = @($tableRows[0].Trim().Trim('|') -split '\|' | ForEach-Object { $_.Trim() })
  for ($r = 2; $r -lt $tableRows.Count; $r++) {
    $cells = @($tableRows[$r].Trim().Trim('|') -split '\|' | ForEach-Object { $_.Trim() })
    if ($cells.Count -ne $headerCells.Count) {
      Add-Problem 'S3-BAD-ROW' 0 "done row $($r - 1) has $($cells.Count) cells, header has $($headerCells.Count)"
      continue
    }
    $evidence = $cells[2]
    $committed = $cells[3]
    if ($evidence -notmatch '`[^`]{3,}`') {
      Add-Problem 'S3-NO-COMMAND' 0 "done row $($r - 1) evidence has no backticked command: '$evidence'"
    }
    if ($evidence -notmatch '(->|\u2192)\s*\S.{2,}') {
      Add-Problem 'S3-NO-RESULT' 0 "done row $($r - 1) evidence has no '-> <observed result>': '$evidence'"
    }
    if ($committed -notmatch '^(?:[Yy]es\s+[0-9a-fA-F]{7,40}|[Nn]o)$') {
      Add-Problem 'S3-BAD-COMMITTED' 0 "done row $($r - 1) committed cell must be 'yes <7-40 hex sha>' or 'no', found '$committed'"
    }
  }
}

# ---------------------------------------------------------------- section 4

$s4 = Get-SectionLines 4
if (Test-EmptyBody $s4) {
  Add-Problem 'S4-EMPTY' 0 'section 4 must state the exact stopping point; a live handoff always has one (if the work closed, replace the file)'
}

# ---------------------------------------------------------------- section 5

$s5 = Get-FilledLines 5
$actionItems = @()
foreach ($l in $s5) {
  if ($l -match '^\s*(\d+)\.\s+(.+?)\s*$') {
    $actionItems += [pscustomobject]@{ Num = [int] $Matches[1]; Text = $Matches[2]; Line = $l }
  }
}
if ($actionItems.Count -eq 0) {
  Add-Problem 'S5-EMPTY' 0 'section 5 needs a numbered list of next actions'
} else {
  for ($a = 0; $a -lt $actionItems.Count; $a++) {
    if ($actionItems[$a].Num -ne ($a + 1)) {
      Add-Problem 'S5-ORDER' 0 "next action $($a + 1) is numbered $($actionItems[$a].Num); numbering must run 1..n without gaps"
    }
    if ($actionItems[$a].Text -notmatch '`[^`]{3,}`') {
      Add-Problem 'S5-NO-COMMAND' 0 "next action $($actionItems[$a].Num) carries no backticked command: '$($actionItems[$a].Text)'"
    }
  }
}

# ---------------------------------------------------------------- section 6

$s6 = Get-SectionLines 6
$s6Text = (@($s6 | Where-Object { $_.Trim().Length -gt 0 }) -join ' ').Trim()
$readOnly = $s6Text -match '(?i)^none\b.*read-only'

if (-not $readOnly) {
  $fileRows = @()
  foreach ($l in $s6) {
    if ($l.Trim().StartsWith('|')) { $fileRows += $l }
  }
  if ($fileRows.Count -lt 3) {
    Add-Problem 'S6-EMPTY' 0 'section 6 needs a table of touched files, or a single row stating none (read-only session)'
  } else {
    for ($r = 2; $r -lt $fileRows.Count; $r++) {
      $cells = @($fileRows[$r].Trim().Trim('|') -split '\|' | ForEach-Object { $_.Trim() })
      if ($cells.Count -lt 3) {
        Add-Problem 'S6-NO-PATH' 0 "file row $($r - 1) does not have path / why / status"
        continue
      }
      $p = $cells[0].Trim('`')
      if (-not (($p -match '[\\/]') -or ($p -match '^[A-Za-z0-9_.-]*\.[A-Za-z0-9]{1,8}$'))) {
        Add-Problem 'S6-NO-PATH' 0 "file row $($r - 1) path '$p' is not a path"
      }
      if ($cells[2] -notmatch '(?i)^(committed|modified|new|pushed|reverted)$') {
        Add-Problem 'S6-BAD-STATUS' 0 "file row $($r - 1) status '$($cells[2])' is not committed/modified/new/pushed/reverted"
      }
    }
  }
}

# ---------------------------------------------------------------- section 7

$s7 = Get-FilledLines 7
$decisionItems = @($s7 | Where-Object { $_ -match '^\s*-\s+' })
if ($decisionItems.Count -eq 0) {
  Add-Problem 'S7-EMPTY' 0 'section 7 needs at least one decision bullet'
} else {
  foreach ($d in $decisionItems) {
    if ($d -notmatch '(?i)(because|Reason\s*:)') {
      Add-Problem 'S7-NO-REASON' 0 "decision carries no reason marker (use 'because'): '$d'"
    }
  }
}

# ---------------------------------------------------------------- section 8

$s8 = Get-SectionLines 8
if (Test-EmptyBody $s8) {
  Add-Problem 'S8-EMPTY' 0 'section 8 needs content; when nothing is open write: None - all questions answered'
}

# ---------------------------------------------------------------- section 9

$s9 = Get-FilledLines 9
$verifiedLine = ''
$protectedLine = ''
foreach ($l in $s9) {
  if ($l -match '(?i)^\s*-\s*Verified already\s*:\s*(.*?)\s*$') { $verifiedLine = $Matches[1] }
  if ($l -match '(?i)^\s*-\s*Protected\s*:\s*(.*?)\s*$') { $protectedLine = $Matches[1] }
}
if ($verifiedLine.Length -eq 0) {
  Add-Problem 'S9-EMPTY' 0 'section 9 needs: - Verified already: <checks and their commands>'
} elseif ($verifiedLine -notmatch '(?i)^none\b') {
  if ($verifiedLine -notmatch '`[^`]{3,}`') {
    Add-Problem 'S9-NO-COMMAND' 0 "Verified already carries no backticked command: '$verifiedLine'"
  }
}
if ($protectedLine.Length -eq 0) {
  Add-Problem 'S9-EMPTY' 0 'section 9 needs: - Protected: <files, secrets, databases, branches>'
}

# ---------------------------------------------------------------- section 10

$s10 = Get-SectionLines 10
$fenceOpen = $false
$block = @()
foreach ($l in $s10) {
  if ($l -match '^\s*```') {
    $fenceOpen = -not $fenceOpen
    continue
  }
  if ($fenceOpen) { $block += $l }
}
if ($block.Count -eq 0) {
  Add-Problem 'S10-NO-FENCE' 0 'section 10 needs a fenced block (```sh) with verify commands'
} else {
  $verifyLines = 0
  foreach ($l in $block) {
    if ($l.Trim().Length -eq 0) { continue }
    if ($l.Trim().StartsWith('#')) { continue }
    if ($l -notmatch '(?i)#\s*expected\s*:\s*(.+)$') { continue }
    $expected = $Matches[1].Trim()
    $head = $l.Substring(0, $l.Length - $Matches[0].Length).Trim()
    if ($head.Length -lt 3) {
      Add-Problem 'S10-NO-COMMAND' 0 "verify line has an expected result but no command: '$l'"
    }
    if ($expected.Length -lt 3) {
      Add-Problem 'S10-NO-EXPECTED' 0 "verify line has an empty expected result: '$l'"
    } else {
      $verifyLines++
    }
  }
  if ($verifyLines -eq 0) {
    Add-Problem 'S10-NO-EXPECTED' 0 'no verify line carries an expected result; format: <command>  # expected: <observable output>'
  }
}

# ---------------------------------------------------------------- section 11

$s11 = Get-SectionLines 11
$s11Text = (@($s11) -join "`n")
$candidate = ''
if ($s11Text -match '`([^`]*HANDOFF\.md)`') { $candidate = $Matches[1].Trim() }
if ($candidate.Length -eq 0) {
  Add-Problem 'RESUME-REF' 0 'section 11 must name the handoff file in backticks, e.g. `./HANDOFF.md`'
} elseif ($candidate -match '[<>|"?*]') {
  Add-Problem 'RESUME-REF' 0 ("resume line path is not a usable file path: '{0}'" -f $candidate)
} else {
  if (-not [System.IO.Path]::IsPathRooted($candidate)) {
    $candidate = Join-Path (Split-Path -Parent $resolved) $candidate
  }
  $candidateFull = ''
  try { $candidateFull = [System.IO.Path]::GetFullPath($candidate) } catch { $candidateFull = '' }
  if ($candidateFull -eq '' -or -not ($candidateFull -ieq $resolved)) {
    Add-Problem 'RESUME-REF' 0 "resume line points at '$candidate', which is not this file ($resolved)"
  }
  if ($s11Text -notmatch '(?i)section 10' -or $s11Text -notmatch '(?i)section 5') {
    Add-Problem 'RESUME-REF' 0 'resume line must reference section 10 (verify) and section 5 (next actions)'
  }
}

# ---------------------------------------------------------------- one live file

$dir = Split-Path -Parent $resolved
if ($dir) {
  $siblings = @(Get-ChildItem -LiteralPath $dir -Filter 'HANDOFF*.md' -File -ErrorAction SilentlyContinue)
  foreach ($s in $siblings) {
    if ($s.FullName -ieq $resolved) { continue }
    if ($s.Name -match '^HANDOFF-\d{4}-\d{2}-\d{2}') { continue }
    Add-Problem 'LIVE-FILE' 1 ("second handoff file beside the live one: '{0}' - one live file, or rename it HANDOFF-YYYY-MM-DD-<slug>.md as an archived copy" -f $s.Name)
  }
}

# ---------------------------------------------------------------- optional path check

if ($CheckPaths -and $workDir.Length -gt 0 -and $workDir -match '^(?:[A-Za-z]:\\|/)') {
  if (-not (Test-Path -LiteralPath $workDir -PathType Container)) {
    Add-Problem 'PATHS' 1 "working directory does not exist on this machine: $workDir"
  } else {
    $s6rows = @(Get-SectionLines 6 | Where-Object { $_.Trim().StartsWith('|') })
    for ($r = 2; $r -lt $s6rows.Count; $r++) {
      $cells = @($s6rows[$r].Trim().Trim('|') -split '\|' | ForEach-Object { $_.Trim() })
      if ($cells.Count -lt 1) { continue }
      $p = $cells[0].Trim('`')
      if ($p -notmatch '[\\/]') { continue }
      $full = $p
      if (-not [System.IO.Path]::IsPathRooted($p)) { $full = Join-Path $workDir $p }
      if (-not (Test-Path -LiteralPath $full)) {
        Add-Problem 'PATHS' 1 "file named in section 6 does not exist: $full"
      }
    }
  }
}

# ---------------------------------------------------------------- output

Write-Output ("HANDOFF GATE - {0}" -f $resolved)
if ($problems.Count -eq 0) {
  Write-Output ("SUMMARY: {0} sections, {1} lines, 0 problems" -f $headings.Count, $lineCount)
  Write-Output 'RESULT: PASS'
  exit 0
}
foreach ($p in $problems) { Write-Output $p }
Write-Output ("SUMMARY: {0} sections, {1} lines, {2} problems" -f $headings.Count, $lineCount, $problems.Count)
Write-Output 'RESULT: FAIL'
exit 1
