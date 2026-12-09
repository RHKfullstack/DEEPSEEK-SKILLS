<#
.SYNOPSIS
    Validate a senior-work-audit report against the audit contract.

.DESCRIPTION
    Checks the DOCUMENT, never the judgement. It verifies:
      - the eight required sections exist and are non-empty;
      - the Verdict block carries Verdict / Target / Revision / Claim / Top finding;
      - every table has the exact required column order and no ragged rows;
      - every finding carries a locator, an observation with a quoted fragment, an
        impact, a severity, a grade and a grade-appropriate Repro;
      - severity equals the matrix lookup of Reach x Blast (the ranking rule);
      - every confirmed finding resolves to a command-log row that exists and has a
        real numeric exit code;
      - findings are sorted by severity, then Reach, then Blast, then ID;
      - every gate the work claims green was re-run and was exercised through a
        variant invocation the author's harness does not use;
      - the verdict is consistent with the findings, gates and coverage ledger.

    It cannot tell whether an observation is true. It makes a fabricated audit
    look like the work it claims to be, which is the point.

.PARAMETER Path
    Path to AUDIT-REPORT.md

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts/check-audit-report.ps1 -Path .work/2026-12-10-x/out/AUDIT-REPORT.md

.NOTES
    Exit 0 = pass. Exit 1 = one or more violations. Exit 2 = usage or read error.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string]$Path
)

# ---------------------------------------------------------------- vocabulary --
$V_VERDICT = @('VERIFIED', 'VERIFIED WITH CAVEATS', 'UNVERIFIED', 'REGRESSION FOUND')
$V_SEV     = @('Critical', 'High', 'Medium', 'Low')
$V_REACH   = @('R0', 'R1', 'R2', 'R3')
$V_BLAST   = @('B0', 'B1', 'B2', 'B3')
$V_GRADE   = @('confirmed', 'suspected', 'not-checked')
$V_RESULT  = @('proven', 'unproven', 'false-pass', 'not-run')
$V_LIKELY  = @('likely', 'possible', 'unlikely')

$M_SEV   = @{ 'Critical' = 0; 'High' = 1; 'Medium' = 2; 'Low' = 3 }
$M_REACH = @{ 'R0' = 0; 'R1' = 1; 'R2' = 2; 'R3' = 3 }
$M_BLAST = @{ 'B0' = 0; 'B1' = 1; 'B2' = 2; 'B3' = 3 }

# Severity = f(Reach, Blast). The checker recomputes it; a hand-written severity
# that disagrees with the axes is a structural violation of the report.
$MATRIX = @{
    'R0|B0' = 'Critical'; 'R0|B1' = 'Critical'; 'R0|B2' = 'High';   'R0|B3' = 'Medium'
    'R1|B0' = 'Critical'; 'R1|B1' = 'High';     'R1|B2' = 'High';   'R1|B3' = 'Medium'
    'R2|B0' = 'High';     'R2|B1' = 'Medium';   'R2|B2' = 'Medium'; 'R2|B3' = 'Low'
    'R3|B0' = 'Medium';   'R3|B1' = 'Low';      'R3|B2' = 'Low';    'R3|B3' = 'Low'
}

# Narrative that carries no observation. A finding whose Observation contains one of
# these is a paragraph, not a finding.
$GENERIC = @(
    'looks good', 'looks fine', 'looks ok', 'looks okay', 'seems fine', 'seems correct',
    'seems okay', 'appears correct', 'appears fine', 'no major issues', 'no significant issues',
    'minor issues', 'generally well', 'well written', 'well-written', 'should be fine',
    'probably fine', 'works as expected', 'standard practice', 'best practice',
    'various issues', 'several issues', 'some issues', 'multiple issues', 'needs improvement',
    'not ideal', 'acceptable overall', 'overall good', 'good shape'
)

# ------------------------------------------------ report parsing primitives --
$script:violations = New-Object System.Collections.Generic.List[string]
function Add-V([string]$m) { [void]$script:violations.Add($m) }

function Split-Row([string]$line) {
    $t = $line.Trim()
    if ($t.StartsWith('|')) { $t = $t.Substring(1) }
    if ($t.EndsWith('|')) { $t = $t.Substring(0, $t.Length - 1) }
    return , ($t -split '\|' | ForEach-Object { $_.Trim() })
}

function Get-SectionLines([string[]]$all, [string]$name) {
    $start = -1
    for ($i = 0; $i -lt $all.Count; $i++) {
        if ($all[$i] -match '^##\s+(.+?)\s*$') {
            if ($start -ge 0) {
                $n = $i - $start - 1
                if ($n -le 0) { return , @() }
                return , ($all[($start + 1)..($i - 1)])
            }
            if ($Matches[1] -eq $name) { $start = $i }
        }
    }
    if ($start -ge 0) {
        $n = $all.Count - $start - 1
        if ($n -le 0) { return , @() }
        return , ($all[($start + 1)..($all.Count - 1)])
    }
    return $null
}

function Has-Content([string[]]$sectionLines) {
    foreach ($l in $sectionLines) {
        $t = $l.Trim()
        if ($t -eq '') { continue }
        if ($t.StartsWith('<!--')) { continue }
        return $true
    }
    return $false
}

function Get-Table([string[]]$sectionLines, [string]$name, [string[]]$expectHeader) {
    $rows = New-Object System.Collections.Generic.List[string]
    foreach ($l in $sectionLines) { if ($l.TrimStart().StartsWith('|')) { [void]$rows.Add($l.Trim()) } }
    if ($rows.Count -lt 2) { Add-V "$name : no markdown table found"; return $null }

    $header = Split-Row $rows[0]
    if ((($header -join '|')) -ne ($expectHeader -join '|')) {
        Add-V "$name : header must be exactly '$($expectHeader -join ' | ')' - found '$($header -join ' | ')'"
    }

    $data = New-Object System.Collections.Generic.List[object]
    $first = 1
    if ($rows[1] -match '^\|[\s:|-]+\|$') { $first = 2 }
    for ($i = $first; $i -lt $rows.Count; $i++) {
        $cells = Split-Row $rows[$i]
        if ($cells.Count -ne $header.Count) {
            Add-V "$name : row $( $i + 1 ) is ragged - $($cells.Count) cells against a $($header.Count)-column header"
            continue
        }
        $o = [ordered]@{}
        for ($c = 0; $c -lt $header.Count; $c++) { $o[$header[$c]] = $cells[$c] }
        [void]$data.Add([pscustomobject]$o)
    }
    return [pscustomobject]@{ Header = $header; Rows = $data }
}

function Test-Placeholder([string]$s, [string]$where) {
    if ($null -eq $s) { Add-V "$where : missing"; return $true }
    $t = $s.Trim()
    if ($t -eq '') { Add-V "$where : empty"; return $true }
    if ($t -match '^[\-\u2013\u2014]+$') { Add-V "$where : bare dash is not a value"; return $true }
    $u = $t.ToLowerInvariant()
    foreach ($p in @('todo', 'tbd', 'fixme', 'xxx', '<insert', '<your', 'lorem ipsum', 'placeholder', 'n/a')) {
        if ($u.Contains($p)) { Add-V "$where : placeholder '$p' in '$t'"; return $true }
    }
    if ($u.Contains([string][char]0x2026)) { Add-V "$where : ellipsis placeholder in '$t'"; return $true }
    if ($t -match '<[A-Za-z][^>]*>') { Add-V "$where : unfilled placeholder '$t'"; return $true }
    return $false
}

function Test-Locator([string]$s) {
    if ([string]::IsNullOrWhiteSpace($s)) { return $false }
    $t = $s.Trim().Trim('`')
    if ($t -match '^[^\s|]+:\d+(-\d+)?$') { return $true }              # path:line or path:line-line
    if ($t -match '^[A-Za-z0-9][A-Za-z0-9._\-]*@[0-9][^\s|]*$') { return $true }   # package@version
    if ($t -match '^[A-Za-z][A-Za-z0-9+.\-]*://[^\s|]+$') { return $true }         # url
    return $false
}

function Test-Quoted([string]$s) {
    # A quoted fragment of the artefact: a backticked span, or a "..." / '...' span.
    if ($s -match '`[^`]+`') { return $true }
    if ($s -match '"[^"]{2,}"') { return $true }
    if ($s -match "'[^']{2,}'") { return $true }
    return $false
}

# ------------------------------------------------------------------ read in --
if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    Write-Host "ERROR  report not found: $Path"
    exit 2
}
try {
    $resolved = (Resolve-Path -LiteralPath $Path).Path
    $raw = [System.IO.File]::ReadAllText($resolved)
}
catch {
    Write-Host "ERROR  cannot read '$Path': $($_.Exception.Message)"
    exit 2
}
$lines = $raw -split "`r?`n"

# ----------------------------------------------------- 1. required sections --
$SECTIONS = @('Verdict', 'Scope coverage', 'Gate re-execution', 'Findings',
              'Command log', 'Proven vs claimed', 'Residual risk', 'Environment')
$sec = @{}
foreach ($s in $SECTIONS) {
    $got = Get-SectionLines $lines $s
    if ($null -eq $got) { Add-V "structure : missing section '## $s'"; $sec[$s] = @(); continue }
    if (-not (Has-Content $got)) { Add-V "structure : section '## $s' is empty" }
    $sec[$s] = $got
}

# ---------------------------------------------------------- 2. verdict block --
$vb = [ordered]@{}
foreach ($l in $sec['Verdict']) {
    if ($l -match '^\s*[-*]\s*\*\*(?<k>[^*]+?)\s*:?\*\*\s*(?<v>.*)$') {
        $vb[$Matches['k'].Trim().TrimEnd(':')] = $Matches['v'].Trim()
    }
}
foreach ($k in @('Verdict', 'Target', 'Revision', 'Claim', 'Top finding')) {
    if (-not $vb.Contains($k)) { Add-V "verdict : missing '- **$($k):** ...' line" }
}

$verdict = ''
if ($vb.Contains('Verdict')) {
    if ((Test-Placeholder $vb['Verdict'] 'verdict : Verdict')) { }
    elseif ($V_VERDICT -notcontains $vb['Verdict'].ToUpperInvariant()) {
        Add-V "verdict : '$($vb['Verdict'])' is not one of $($V_VERDICT -join ' / ')"
    }
    else { $verdict = $vb['Verdict'].ToUpperInvariant() }
}
if ($vb.Contains('Target')) {
    if (-not (Test-Placeholder $vb['Target'] 'verdict : Target')) {
        if ($vb['Target'] -notmatch '^(diff|branch|service|package|repository)\s*:\s*\S') {
            Add-V "verdict : Target must name the unit type - 'repository: <name>', 'diff: <base>...<head>', 'branch:', 'service:' or 'package:' - found '$($vb['Target'])'"
        }
    }
}
if ($vb.Contains('Revision')) {
    if (-not (Test-Placeholder $vb['Revision'] 'verdict : Revision')) {
        if ($vb['Revision'] -notmatch '^[0-9a-f]{7,40}$' -and $vb['Revision'] -notmatch '^uncommitted') {
            Add-V "verdict : Revision must be a 7-40 char lowercase hex SHA or start with 'uncommitted' - found '$($vb['Revision'])'"
        }
    }
}
if ($vb.Contains('Claim')) {
    if (-not (Test-Placeholder $vb['Claim'] 'verdict : Claim')) {
        if ($vb['Claim'].Length -lt 20) { Add-V "verdict : Claim is $($vb['Claim'].Length) chars - it must be a falsifiable sentence, not a label" }
    }
}

# ------------------------------------------------------------ 3. coverage --
$cov = Get-Table $sec['Scope coverage'] 'coverage' @('Target', 'Audited', 'Phase', 'Evidence')
$covYes = 0; $covNo = 0
if ($null -ne $cov) {
    if ($cov.Rows.Count -eq 0) { Add-V 'coverage : no ledger rows - the scope was never enumerated' }
    foreach ($r in $cov.Rows) {
        if ((Test-Placeholder $r.Target 'coverage : Target')) { }
        $a = $r.Audited.ToLowerInvariant()
        if ($a -ne 'yes' -and $a -ne 'no') { Add-V "coverage : Audited must be 'yes' or 'no' - found '$($r.Audited)' for '$($r.Target)'" }
        elseif ($a -eq 'yes') {
            $covYes++
            if ($r.Phase -notmatch '^P[1-6]$') { Add-V "coverage : '$($r.Target)' is audited but Phase '$($r.Phase)' is not P1..P6" }
        }
        else {
            $covNo++
            if (-not $r.Evidence.ToLowerInvariant().StartsWith('owner:')) {
                Add-V "coverage : '$($r.Target)' is Audited: no but Evidence is '$($r.Evidence)' - it must start 'owner:' and name who checks it"
            }
        }
    }
}

# ------------------------------------------------------------- 4. command log --
$log = Get-Table $sec['Command log'] 'command log' @('C-ID', 'Command', 'Exit', 'Output')
$cmdIds = @{}
$cmdRows = 0
if ($null -ne $log) {
    $cmdRows = $log.Rows.Count
    if ($cmdRows -eq 0) { Add-V 'command log : empty - an audit with no command executed is a review, hand off to senior-code-review' }
    foreach ($r in $log.Rows) {
        if ($r.'C-ID' -notmatch '^C-\d+$') { Add-V "command log : '$($r.'C-ID')' is not C-<n>"; continue }
        if ($cmdIds.ContainsKey($r.'C-ID')) { Add-V "command log : duplicate $($r.'C-ID')" }
        $cmdIds[$r.'C-ID'] = $r.Exit
        if ($r.Exit -notmatch '^-?\d+$') {
            Add-V "command log : $($r.'C-ID') Exit '$($r.Exit)' is not a numeric exit code - a quoted command that was never run is not evidence"
        }
        if (-not (Test-Placeholder $r.Command "command log : $($r.'C-ID') Command")) {
            if ($r.Command.Length -lt 3) { Add-V "command log : $($r.'C-ID') Command is too short to be a command" }
        }
        if ($r.Output.Trim() -eq '' ) { Add-V "command log : $($r.'C-ID') Output is empty - write '(no output)' when the command printed nothing" }
    }
}

# ------------------------------------------------------------ 5. findings --
$find = Get-Table $sec['Findings'] 'findings' @('ID', 'Severity', 'Reach', 'Blast', 'Grade', 'Locator', 'Observation', 'Impact', 'Repro')
$findCount = 0
$confirmedCrit = 0
$gradeCount = @{ 'confirmed' = 0; 'suspected' = 0; 'not-checked' = 0 }
$sevCount = @{ 'Critical' = 0; 'High' = 0; 'Medium' = 0; 'Low' = 0 }
if ($null -ne $find) {
    $findCount = $find.Rows.Count
    $ids = @{}
    $prevKey = $null
    foreach ($r in $find.Rows) {
        $id = $r.ID
        if ($id -notmatch '^F-\d{3}$') { Add-V "findings : '$id' is not F-<nnn>"; continue }
        if ($ids.ContainsKey($id)) { Add-V "findings : duplicate $id" }
        $ids[$id] = $true
        $where = "findings : $id"

        if ($V_SEV   -notcontains $r.Severity) { Add-V "$where Severity '$($r.Severity)' is not one of $($V_SEV -join ' / ')" }
        if ($V_REACH -notcontains $r.Reach)    { Add-V "$where Reach '$($r.Reach)' is not one of $($V_REACH -join ' / ')" }
        if ($V_BLAST -notcontains $r.Blast)    { Add-V "$where Blast '$($r.Blast)' is not one of $($V_BLAST -join ' / ')" }
        if ($V_GRADE -notcontains $r.Grade)    { Add-V "$where Grade '$($r.Grade)' is not one of $($V_GRADE -join ' / ')" }

        # severity must be the matrix lookup, not a feeling
        if ($MATRIX.ContainsKey("$($r.Reach)|$($r.Blast)") -and $V_SEV -contains $r.Severity) {
            $want = $MATRIX["$($r.Reach)|$($r.Blast)"]
            if ($want -ne $r.Severity) {
                Add-V "$where Severity '$($r.Severity)' contradicts the matrix: $($r.Reach) x $($r.Blast) is '$want'"
            }
        }
        if ($V_SEV -contains $r.Severity) { $sevCount[$r.Severity]++ }
        if ($V_GRADE -contains $r.Grade) { $gradeCount[$r.Grade]++ }

        # locator
        if (-not (Test-Locator $r.Locator)) {
            Add-V "$where Locator '$($r.Locator)' is not path:line, path:line-line, package@version or a URL - 'the auth module' is not a locator"
        }

        # observation: must quote the artefact, must not be narrative
        if ($r.Observation.Length -lt 24) { Add-V "$where Observation is $($r.Observation.Length) chars - too short to be an observation" }
        if (-not (Test-Quoted $r.Observation)) {
            Add-V "$where Observation quotes nothing - put the code line, the output line or the header in backticks"
        }
        $low = $r.Observation.ToLowerInvariant()
        foreach ($g in $GENERIC) { if ($low.Contains($g)) { Add-V "$where Observation contains narrative phrase '$g'" ; break } }

        # impact: must name a party
        if ($r.Impact.Length -lt 12) { Add-V "$where Impact is $($r.Impact.Length) chars - say what breaks and for whom" }
        $lowI = $r.Impact.ToLowerInvariant()
        foreach ($g in $GENERIC) { if ($lowI.Contains($g)) { Add-V "$where Impact contains narrative phrase '$g'"; break } }

        # repro depends on grade
        if ($r.Grade -eq 'confirmed') {
            $refs = [regex]::Matches($r.Repro, 'C-\d+') | ForEach-Object { $_.Value }
            if ($r.Repro.StartsWith('code:')) {
                if (-not (Test-Locator $r.Repro.Substring(5))) { Add-V "$where Repro '$($r.Repro)' - code: must be followed by a valid locator" }
            }
            elseif ($refs.Count -eq 0) {
                Add-V "$where confirmed finding has Repro '$($r.Repro)' - it must cite a C-<n> command-log row or code:<locator>"
            }
            else {
                foreach ($cId in $refs) {
                    if (-not $cmdIds.ContainsKey($cId)) { Add-V "$where Repro cites $cId which is not in the command log" }
                }
            }
            if ($r.Severity -eq 'Critical') { $confirmedCrit++ }
        }
        elseif ($r.Grade -eq 'suspected') {
            if (-not $r.Repro.ToLowerInvariant().StartsWith('check:')) {
                Add-V "$where is suspected, so Repro must start 'check:' and name the one command or read that settles it - found '$($r.Repro)'"
            }
        }
        elseif ($r.Grade -eq 'not-checked') {
            if (-not $r.Repro.ToLowerInvariant().StartsWith('owner:')) {
                Add-V "$where is not-checked, so Repro must start 'owner:' and name who checks it - found '$($r.Repro)'"
            }
        }

        # ranking order
        if ($V_SEV -contains $r.Severity -and $V_REACH -contains $r.Reach -and $V_BLAST -contains $r.Blast) {
            $key = ($M_SEV[$r.Severity] * 100) + ($M_REACH[$r.Reach] * 10) + $M_BLAST[$r.Blast]
            if ($null -ne $prevKey -and $key -lt $prevKey) {
                Add-V "$where is out of rank order - sort by Severity, then Reach R0->R3, then Blast B0->B3, then ID"
            }
            if ($null -eq $prevKey -or $key -ge $prevKey) { $prevKey = $key }
        }
    }

    # top finding must be the first row and must be the highest severity present
    if ($findCount -gt 0 -and $vb.Contains('Top finding')) {
        $top = $vb['Top finding']
        if ($top -notmatch '^F-\d{3}$') { Add-V "verdict : Top finding '$top' is not F-<nnn>" }
        elseif ($top -ne $find.Rows[0].ID) { Add-V "verdict : Top finding is '$top' but the first findings row is '$($find.Rows[0].ID)' - the register must lead with it" }
    }
}

# -------------------------------------------------------------- 6. gates --
$gate = Get-Table $sec['Gate re-execution'] 'gate re-execution' @('Gate', 'Author form', 'Re-run', 'Exit', 'Variant', 'Variant exit', 'Result')
$gateRows = 0; $gateProven = 0; $gateUnproven = 0; $gateNotRun = 0; $gateFalsePass = 0
if ($null -ne $gate) {
    $gateRows = $gate.Rows.Count
    foreach ($r in $gate.Rows) {
        $where = "gate re-execution : '$($r.Gate)'"
        if (Test-Placeholder $r.Gate 'gate re-execution : Gate') { continue }
        $rr = $r.'Re-run'.ToLowerInvariant()
        if ($rr -ne 'yes' -and $rr -ne 'no') { Add-V "$where Re-run must be 'yes' or 'no' - found '$($r.'Re-run')'" }
        if ($rr -eq 'no' -and $r.Exit -match '^-?\d+$') {
            Add-V "$where says Re-run: no but records Exit '$($r.Exit)' - a gate you did not run has no exit code"
        }
        if ($rr -eq 'yes' -and $r.Exit -notmatch '^-?\d+$') {
            Add-V "$where says Re-run: yes but Exit '$($r.Exit)' is not numeric"
        }
        if ($V_RESULT -notcontains $r.Result) {
            Add-V "$where Result '$($r.Result)' is not one of $($V_RESULT -join ' / ')"
        }
        switch ($r.Result) {
            'proven' {
                $gateProven++
                if ($rr -ne 'yes') { Add-V "$where is 'proven' without Re-run: yes - reading a gate's report never proves it" }
                if (Test-Placeholder $r.Variant 'gate re-execution : Variant') {
                    Add-V "$where is 'proven' with no variant invocation - a gate is proven only by a form its author did not use"
                }
                elseif (@('none', 'no', 'na', 'n-a', 'n/a', 'same', 'documented only', 'documented') -contains $r.Variant.Trim().ToLowerInvariant()) {
                    Add-V "$where is 'proven' but Variant is '$($r.Variant)' - that is the documented form, not a variant"
                }
                if ($r.'Variant exit' -notmatch '^-?\d+$') {
                    Add-V "$where Variant exit '$($r.'Variant exit')' is not numeric"
                }
            }
            'unproven' {
                $gateUnproven++
                if (Test-Placeholder $r.Variant 'gate re-execution : Variant') {
                    Add-V "$where is 'unproven' and does not say which form was missing"
                }
            }
            'not-run' { $gateNotRun++; if ($rr -ne 'no') { Add-V "$where is 'not-run' but says Re-run: $($r.'Re-run')" } }
            'false-pass' { $gateFalsePass++ }
        }
    }
}

# ------------------------------------------------------- 7. residual risk --
$risk = Get-Table $sec['Residual risk'] 'residual risk' @('Risk', 'Likelihood', 'Impact', 'Detection')
if ($null -ne $risk) {
    if ($risk.Rows.Count -eq 0) { Add-V 'residual risk : empty - say what you could not rule out' }
    foreach ($r in $risk.Rows) {
        if ($V_LIKELY -notcontains $r.Likelihood.ToLowerInvariant()) {
            Add-V "residual risk : Likelihood '$($r.Likelihood)' is not one of $($V_LIKELY -join ' / ')"
        }
        if (-not (Test-Placeholder $r.Risk "residual risk : '$($r.Risk)' Risk")) {
            if ($r.Risk.Length -lt 8) { Add-V "residual risk : '$($r.Risk)' is too short to be a risk" }
        }
        if ((Test-Placeholder $r.Detection "residual risk : '$($r.Risk)' Detection")) { }
        elseif ($r.Detection.Length -lt 8) { Add-V "residual risk : '$($r.Risk)' Detection is too short to be a signal" }
    }
}

# the clean-checkout answer is the one fact local-only-green depends on
$envLines = $sec['Environment']
if ($null -ne $envLines -and (Has-Content $envLines)) {
    $joined = ($envLines -join "`n")
    if ($joined -notmatch '(?im)clean checkout\s*:\s*(yes|no)\b') {
        Add-V "environment : no 'Clean checkout: yes|no' line - state whether the run was on a clean checkout; local-only green is the failure mode this audit exists to catch"
    }
}

# ---------------------------------------- 8. cross-checks and consistency --
# a false-pass gate is a Critical finding, or the report is hiding the finding
if ($gateFalsePass -gt 0 -and $confirmedCrit -eq 0) {
    Add-V "consistency : $gateFalsePass gate(s) marked 'false-pass' but no confirmed Critical finding in the register - a false PASS is a Critical finding"
}

if ($verdict -ne '') {
    switch ($verdict) {
        'VERIFIED' {
            if ($sevCount['Critical'] -gt 0) { Add-V "consistency : verdict VERIFIED with $($sevCount['Critical']) Critical finding(s)" }
            if ($sevCount['High'] -gt 0)     { Add-V "consistency : verdict VERIFIED with $($sevCount['High']) High finding(s)" }
            if ($gradeCount['not-checked'] -gt 0) { Add-V "consistency : verdict VERIFIED with $($gradeCount['not-checked']) not-checked finding(s) - that is what UNVERIFIED is for" }
            if ($gateRows -gt 0 -and ($gateUnproven -gt 0 -or $gateFalsePass -gt 0)) { Add-V "consistency : verdict VERIFIED with $($gateUnproven + $gateFalsePass) gate(s) that are not proven" }
            if ($gateRows -eq 0) { Add-V "consistency : verdict VERIFIED with no gate re-execution row - nothing was re-run" }
            if ($findCount -eq 0) {
                if ($covNo -gt 0) { Add-V "consistency : verdict VERIFIED with $covNo un-audited ledger row(s)" }
                if ($cmdRows -lt 3) { Add-V "consistency : verdict VERIFIED with $cmdRows command(s) - a clean sweep of any real target costs more than three commands" }
            }
        }
        'VERIFIED WITH CAVEATS' {
            if ($findCount -eq 0) { Add-V "consistency : verdict VERIFIED WITH CAVEATS with no findings - the caveats are the findings" }
        }
        'REGRESSION FOUND' {
            if ($gradeCount['confirmed'] -eq 0) { Add-V "consistency : verdict REGRESSION FOUND with no confirmed finding - a regression is reproduced, not suspected" }
        }
        'UNVERIFIED' {
            $why = 0
            if ($gradeCount['not-checked'] -gt 0) { $why++ }
            if ($gateNotRun -gt 0 -or $gateUnproven -gt 0) { $why++ }
            if ($covNo -gt 0) { $why++ }
            if ($why -eq 0) { Add-V "consistency : verdict UNVERIFIED without a not-checked finding, an unproven/not-run gate or an un-audited ledger row - say which check could not run" }
        }
    }
    if ($gateNotRun -gt 0 -and $verdict -ne 'UNVERIFIED') {
        Add-V "consistency : $gateNotRun gate(s) marked 'not-run' force verdict UNVERIFIED, found '$verdict'"
    }
    if ($gateUnproven -gt 0 -and $verdict -eq 'VERIFIED') {
        Add-V "consistency : $gateUnproven gate(s) 'unproven' - VERIFIED is not available"
    }
}

# ------------------------------------------------------------------ report --
Write-Host ''
foreach ($v in $script:violations) { Write-Host "FAIL  $v" -ForegroundColor Red }

if ($script:violations.Count -gt 0) {
    Write-Host ''
    Write-Host "FAILED  $($script:violations.Count) violation(s) in $Path" -ForegroundColor Red
    exit 1
}

$fLine = @()
foreach ($s in $V_SEV) { if ($sevCount[$s] -gt 0) { $fLine += "$($sevCount[$s]) $s" } }
if ($fLine.Count -eq 0) { $fLine = 'none' } else { $fLine = $fLine -join ', ' }
Write-Host "PASS  $findCount finding(s) [$fLine]"
Write-Host "PASS  $cmdRows command(s) logged, $covYes ledger row(s) audited, $covNo not audited"
Write-Host "PASS  $gateRows gate(s): $gateProven proven, $gateUnproven unproven, $gateNotRun not-run, $gateFalsePass false-pass"
Write-Host "PASS  verdict $verdict"
exit 0
