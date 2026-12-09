<#
  check-provenance.ps1 - gate for a client-supplied code intake record.

  Validates the PROVENANCE.md block against the client-code-intake schema: required fields, enum
  values, placeholder refusal, the rights instrument and SOW extract (file exists, hash matches,
  stays inside the repository, copyright holder named inside the instrument), work_scope inside
  permitted_use, disjoint supplied/contractor roots, and the contractor-additions table against its
  declared count.

  Exit 0 = the record is complete, sourced and internally consistent.
  Exit 1 = at least one FAIL line.

  What it does NOT do: it does not verify title, authorship, signatures or enforceability. It
  proves the record is complete and pinned to files that exist - the warranty itself remains the
  client's statement. See SKILL.md, "Limits".

  Usage:
    powershell -NoProfile -ExecutionPolicy Bypass -File check-provenance.ps1 -Path C:\work\acme
    powershell -NoProfile -ExecutionPolicy Bypass -File check-provenance.ps1 -Path . -Record PROVENANCE.md

  Requires Windows PowerShell 5.1 or PowerShell 7+.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string] $Path,

    [string] $Record = 'PROVENANCE.md'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:PassCount = 0
$script:FailCount = 0
$script:WarnCount = 0

function Check([string] $code, [bool] $ok, [string] $subject, [string] $failure) {
    if ($ok) {
        $script:PassCount++
        Write-Output ('PASS  {0,-30} {1}' -f $code, $subject)
    }
    else {
        $script:FailCount++
        Write-Output ('FAIL  {0,-30} {1}' -f $code, $failure)
    }
}

function Note([string] $code, [string] $detail) {
    $script:WarnCount++
    Write-Output ('WARN  {0,-30} {1}' -f $code, $detail)
}

function Read-Utf8([string] $fullPath) {
    return [System.IO.File]::ReadAllText($fullPath, [System.Text.Encoding]::UTF8)
}

function Get-Sha256([string] $fullPath) {
    return (Get-FileHash -LiteralPath $fullPath -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Split-Acts([string] $value) {
    $out = New-Object System.Collections.ArrayList
    if ([string]::IsNullOrWhiteSpace($value)) { return $out.ToArray() }
    if ($value.Trim().ToLowerInvariant() -eq 'none') { return $out.ToArray() }
    foreach ($part in ($value -split ',')) {
        $token = $part.Trim().ToLowerInvariant()
        if ($token.Length -eq 0) { continue }
        if (-not $out.Contains($token)) { [void]$out.Add($token) }
    }
    return $out.ToArray()
}

function Split-Paths([string] $value) {
    $out = New-Object System.Collections.ArrayList
    if ([string]::IsNullOrWhiteSpace($value)) { return $out.ToArray() }
    if ($value.Trim().ToLowerInvariant() -eq 'none') { return $out.ToArray() }
    foreach ($part in ($value -split ',')) {
        $p = $part.Trim().Replace('\', '/').Trim('/')
        while ($p.Contains('//')) { $p = $p.Replace('//', '/') }
        if ($p.Length -eq 0) { continue }
        [void]$out.Add($p.ToLowerInvariant())
    }
    return $out.ToArray()
}

function Resolve-RepoPath([string] $rootPath, [string] $value) {
    # Returns the full path when the value resolves to something usable, else $null.
    try {
        $full = $value
        if (-not [System.IO.Path]::IsPathRooted($full)) { $full = Join-Path $rootPath $value }
        $full = [System.IO.Path]::GetFullPath($full)
        return $full
    }
    catch {
        return $null
    }
}

$root = $null
try { $root = (Resolve-Path -LiteralPath $Path).ProviderPath } catch { $root = $null }
if (-not $root -or -not (Test-Path -LiteralPath $root -PathType Container)) {
    Write-Output ('FAIL  {0,-30} {1}' -f 'root.exists', ("'{0}' is not a directory" -f $Path))
    Write-Output ''
    Write-Output 'GATE FAILED - no repository root to check'
    exit 1
}
$root = $root.TrimEnd('\', '/')

$recordFull = $Record
if (-not [System.IO.Path]::IsPathRooted($recordFull)) { $recordFull = Join-Path $root $Record }

Write-Output ('check-provenance  root   : {0}' -f $root)
Write-Output ('                  record : {0}' -f $recordFull)
Write-Output ''

if (-not (Test-Path -LiteralPath $recordFull -PathType Leaf)) {
    Write-Output ('FAIL  {0,-30} {1}' -f 'record.exists', ("{0} not found in {1}" -f $Record, $root))
    Write-Output ''
    Write-Output 'GATE FAILED - no intake record'
    exit 1
}

$text = Read-Utf8 $recordFull
$allLines = $text -split "\r?\n"

$beginMarker = '<!-- check-provenance:begin -->'
$endMarker = '<!-- check-provenance:end -->'
$i0 = $text.IndexOf($beginMarker, [System.StringComparison]::Ordinal)
$i1 = $text.IndexOf($endMarker, [System.StringComparison]::Ordinal)
if ($i0 -lt 0 -or $i1 -lt 0 -or $i1 -le $i0) {
    Write-Output ('FAIL  {0,-30} {1}' -f 'record.block', 'the record block delimiters are missing (copy them from templates/PROVENANCE.md)')
    Write-Output ''
    Write-Output 'GATE FAILED - the record cannot be parsed'
    exit 1
}

$blockStart = $i0 + $beginMarker.Length
$block = $text.Substring($blockStart, $i1 - $blockStart)

$fieldMap = @{}
$duplicateKeys = New-Object System.Collections.ArrayList
$syntaxLines = New-Object System.Collections.ArrayList
foreach ($line in ($block -split "\r?\n")) {
    $t = $line.Trim()
    if ($t.Length -eq 0) { continue }
    if ($t.StartsWith('#')) { continue }
    $colon = $t.IndexOf(':')
    if ($colon -lt 1) { [void]$syntaxLines.Add($t); continue }
    $key = $t.Substring(0, $colon).Trim().ToLowerInvariant()
    $val = $t.Substring($colon + 1).Trim()
    if ($fieldMap.ContainsKey($key)) { [void]$duplicateKeys.Add($key) } else { $fieldMap[$key] = $val }
}

$required = @(
    'intake_id', 'supplied_by', 'supplied_on', 'supplied_form', 'source_ref', 'source_sha256',
    'origin', 'rights_instrument', 'rights_instrument_sha256', 'licence_spdx', 'copyright_holder',
    'permitted_use', 'work_scope', 'attribution_required', 'attribution_text',
    'sow_ref', 'sow_sha256', 'q1_answer', 'q2_answer', 'q3_answer',
    're_scope', 're_scope_on', 're_scope_basis',
    'contractor_retains_rights', 'contractor_rights_basis',
    'supplied_roots', 'contractor_roots', 'contractor_additions'
)

$missing = @()
foreach ($k in $required) { if (-not $fieldMap.ContainsKey($k)) { $missing += $k } }

Check 'record.syntax' ($syntaxLines.Count -eq 0) 'every field line reads "key: value"' ('lines that are not "key: value": ' + ($syntaxLines -join ' | '))
Check 'record.noDuplicateKeys' ($duplicateKeys.Count -eq 0) 'no duplicate keys' ('duplicate keys, the last one silently wins: ' + ($duplicateKeys -join ', '))

if ($missing.Count -gt 0) {
    Check 'record.requiredFields' $false '' ('missing: ' + ($missing -join ', '))
    Write-Output ''
    Write-Output ('RESULT  {0} PASS  {1} FAIL  {2} WARN' -f $script:PassCount, $script:FailCount, $script:WarnCount)
    Write-Output 'GATE FAILED - the record is incomplete, nothing else can be checked'
    exit 1
}
Check 'record.requiredFields' $true ('{0} required fields present' -f $required.Count) ''

$unknown = @()
foreach ($k in $fieldMap.Keys) { if ($required -notcontains $k) { $unknown += $k } }
Check 'record.noUnknownFields' ($unknown.Count -eq 0) 'no unknown keys' ('unknown keys (typo?): ' + ($unknown -join ', '))

$placeholders = New-Object System.Collections.ArrayList
foreach ($m in [regex]::Matches($block, '<[A-Za-z][^<>@]*>')) {
    if (-not $placeholders.Contains($m.Value)) { [void]$placeholders.Add($m.Value) }
}
Check 'record.noPlaceholders' ($placeholders.Count -eq 0) 'no placeholder values remain' ('placeholder values remain, fill them: ' + ($placeholders -join ', '))

$F = $fieldMap

# --- identity -------------------------------------------------------------------------------
$intakeId = $F['intake_id']
Check 'record.intakeId' ($intakeId -match '^[a-z0-9][a-z0-9-]{4,60}$') ("intake_id '{0}' is a lowercase slug" -f $intakeId) ("intake_id must be lowercase [a-z0-9-], 5-61 chars (got '{0}')" -f $intakeId)

$suppliedBy = $F['supplied_by']
Check 'record.suppliedBy' ($suppliedBy -match '^[^<>]{2,80}<[^<>@\s]+@[^<>\s]+>$') ("supplied_by names a person with a contact: {0}" -f $suppliedBy) ("supplied_by must be 'Name Surname <email>' - a person, not a company and not 'the client' (got '{0}')" -f $suppliedBy)

$suppliedOn = $F['supplied_on']
$parsedDate = [datetime]::MinValue
$dateOk = $false
if ($suppliedOn -match '^\d{4}-\d{2}-\d{2}$') {
    $dateOk = [datetime]::TryParseExact($suppliedOn, 'yyyy-MM-dd', [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::None, [ref]$parsedDate)
}
Check 'record.suppliedOn' $dateOk ("supplied_on {0} is an ISO date" -f $suppliedOn) ("supplied_on must be YYYY-MM-DD (got '{0}')" -f $suppliedOn)
if ($dateOk) {
    Check 'record.suppliedOnNotFuture' ($parsedDate.Date -le (Get-Date).Date) ("supplied_on {0} is not in the future" -f $suppliedOn) ("supplied_on {0} is in the future - an intake cannot post-date the delivery" -f $suppliedOn)
    Check 'record.intakeIdHasDate' ($intakeId.Contains($suppliedOn)) ("intake_id carries the delivery date {0}" -f $suppliedOn) ("intake_id must contain supplied_on ({0}) so the record is traceable to the delivery" -f $suppliedOn)
}

$form = $F['supplied_form']
$forms = @('git-url', 'archive', 'directory', 'vendor-handover')
Check 'record.suppliedForm' ($forms -contains $form) ("supplied_form is '{0}'" -f $form) ('supplied_form must be one of: ' + ($forms -join ', '))

$sourceRef = $F['source_ref']
$sourceSha = $F['source_sha256']
$shaShape = '^[0-9a-f]{64}$'
if ($form -eq 'archive') {
    Check 'source.archiveSha' ($sourceSha -match $shaShape) 'the archive delivery is pinned by a sha256' 'supplied_form=archive requires source_sha256 as 64 lowercase hex'
    Check 'source.ref' ($sourceRef.Length -ge 3 -and $sourceRef -notmatch '^[A-Za-z][A-Za-z0-9+.-]*://') ("archive named: {0}" -f $sourceRef) ("source_ref must name the archive, not a URL (got '{0}')" -f $sourceRef)
}
elseif ($form -eq 'git-url') {
    Check 'source.ref' ($sourceRef -match '^(https?://|git@|ssh://)') 'source_ref is a delivery URL' ("source_ref must be the delivery URL (got '{0}')" -f $sourceRef)
    if ($sourceRef -notmatch '[0-9a-f]{7,40}') { Note 'source.noCommit' 'source_ref has no commit sha; the record pins a moving branch, not a delivery' }
    if ($sourceSha -ne 'NONE') { Check 'source.shaFormat' ($sourceSha -match $shaShape) 'source_sha256 format is valid' 'source_sha256 must be 64 lowercase hex or NONE' }
}
else {
    Check 'source.ref' ($sourceRef.Length -ge 3) ("handover named: {0}" -f $sourceRef) ("source_ref must name the handover (got '{0}')" -f $sourceRef)
    if ($sourceSha -ne 'NONE') { Check 'source.shaFormat' ($sourceSha -match $shaShape) 'source_sha256 format is valid' 'source_sha256 must be 64 lowercase hex or NONE' }
}

# --- origin and rights ----------------------------------------------------------------------
$origin = $F['origin']
$origins = @('client-owned', 'vendor-purchased', 'open-source', 'unverified')
Check 'record.origin' ($origins -contains $origin) ("origin is '{0}'" -f $origin) ('origin must be one of: ' + ($origins -join ', '))

$allowedActs = @('modify', 'rebrand', 'port', 'extend', 'resell', 'sublicense', 'distribute')
$permitted = @(Split-Acts $F['permitted_use'])
$scope = @(Split-Acts $F['work_scope'])

$badPermitted = @()
foreach ($p in $permitted) { if ($allowedActs -notcontains $p) { $badPermitted += $p } }
Check 'record.permittedUse' ($badPermitted.Count -eq 0) ('permitted_use: ' + ($permitted -join ', ')) ('permitted_use tokens must be from ' + ($allowedActs -join ', ') + '; unknown: ' + ($badPermitted -join ', '))

$badScope = @()
foreach ($s in $scope) { if ($allowedActs -notcontains $s) { $badScope += $s } }
Check 'record.workScope' ($badScope.Count -eq 0) ('work_scope: ' + ($scope -join ', ')) ('work_scope tokens must be from ' + ($allowedActs -join ', ') + '; unknown: ' + ($badScope -join ', '))

$spdx = $F['licence_spdx']
Check 'record.licenceId' ($spdx -match '^(NONE-PROPRIETARY|LicenseRef-[A-Za-z0-9.+-]+|[A-Za-z0-9][A-Za-z0-9.+-]*)$') ("licence_spdx is '{0}'" -f $spdx) ("licence_spdx must be an SPDX id, LicenseRef-<name> or NONE-PROPRIETARY (got '{0}')" -f $spdx)

$holder = $F['copyright_holder']
$instrument = $F['rights_instrument']
$instrumentSha = $F['rights_instrument_sha256']
$rootPrefix = $root + '\'
$sowText = ''

if ($origin -eq 'unverified') {
    Check 'rescope.notBlocked' (($F['re_scope'] -eq 'clean-rebuild') -or ($F['re_scope'] -eq 'decline-specific-work')) 'unverified origin carries a recorded re-scope' 'origin=unverified is blocking: record re_scope as clean-rebuild or decline-specific-work before any work'
    Check 'rescope.scopeNone' ($scope.Count -eq 0) 'nothing from the unverified code is in scope' 'origin=unverified requires work_scope: none - nothing from that code is delivered'
    Check 'rescope.rightsNone' ($instrument.Trim().ToUpperInvariant() -eq 'NONE') 'rights_instrument is NONE for unverified material' 'origin=unverified requires rights_instrument: NONE'
    Check 'rescope.holderUnresolved' ($holder.Trim().ToUpperInvariant() -eq 'UNRESOLVED') 'copyright_holder is UNRESOLVED' 'origin=unverified requires copyright_holder: UNRESOLVED'
    Check 'rescope.licenceNone' ($spdx -eq 'NONE-PROPRIETARY') 'licence_spdx is NONE-PROPRIETARY' 'origin=unverified requires licence_spdx: NONE-PROPRIETARY'
}
elseif ($origins -contains $origin) {
    $instrumentIsPath = ($instrument.Trim().ToUpperInvariant() -ne 'NONE') -and ($instrument -notmatch '^[A-Za-z][A-Za-z0-9+.-]*://') -and ($instrument -notmatch '^git@')

    Check 'record.holder' ($holder.Length -ge 2) ("copyright_holder is '{0}'" -f $holder) ("copyright_holder must name the legal entity on the instrument (got '{0}')" -f $holder)
    Check 'rights.present' ($instrument.Trim().ToUpperInvariant() -ne 'NONE') 'rights_instrument is a document' 'origin is owned/vendor/open-source: rights_instrument cannot be NONE'
    Check 'rights.notAUrl' $instrumentIsPath ('rights_instrument is a file: ' + $instrument) ('a link is not a licence - rights_instrument must be a file: ' + $instrument)

    if ($instrumentIsPath) {
        $instrumentFull = Resolve-RepoPath $root $instrument
        Check 'rights.pathReadable' ($null -ne $instrumentFull) 'rights_instrument resolves to a path' ("rights_instrument is not a usable path: '{0}'" -f $instrument)

        if ($null -ne $instrumentFull) {
            Check 'rights.inRoot' ($instrumentFull.StartsWith($rootPrefix, [System.StringComparison]::OrdinalIgnoreCase)) 'rights_instrument stays inside the repository' ('rights_instrument must stay inside the repository: ' + $instrument)

            $instrumentExists = Test-Path -LiteralPath $instrumentFull -PathType Leaf
            Check 'rights.exists' $instrumentExists ("rights_instrument found: {0}" -f $instrument) ("rights_instrument not found: {0}" -f $instrument)

            if ($instrumentExists) {
                $instrumentText = Read-Utf8 $instrumentFull
                $ext = [System.IO.Path]::GetExtension($instrumentFull).ToLowerInvariant()
                Check 'rights.textReadable' ($ext -ne '.pdf') 'the instrument is text-readable' 'instrument is a PDF; the gate cannot verify a holder inside it - save a text export, point rights_instrument at the export, name the PDF in the prose'

                $realSha = Get-Sha256 $instrumentFull
                Check 'rights.sha256' ($instrumentSha -eq $realSha) ("rights_instrument_sha256 matches {0}" -f $instrument) ("rights_instrument_sha256 mismatch: record {0}, file {1}" -f $instrumentSha, $realSha)

                if ($holder.Length -ge 2 -and $ext -ne '.pdf') {
                    Check 'rights.holderNamed' ($instrumentText.IndexOf($holder, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) ("'{0}' is named in the instrument" -f $holder) ("copyright_holder '{0}' does not appear in {1} - the document does not name the holder" -f $holder, $instrument)
                }

                if ($origin -eq 'open-source') {
                    Check 'licence.openSourceId' ($spdx -ne 'NONE-PROPRIETARY') 'open-source origin carries a licence id' 'origin=open-source requires a licence id or LicenseRef, not NONE-PROPRIETARY'
                    if ($spdx -ne 'NONE-PROPRIETARY' -and -not $spdx.StartsWith('LicenseRef-')) {
                        $stem = ($spdx -split '-')[0]
                        if ($instrumentText -notmatch [regex]::Escape($stem)) {
                            Note 'licence.idInText' ("the id '{0}' does not appear in the instrument; confirm the file really is that licence" -f $spdx)
                        }
                    }
                }
            }
        }
    }

    $over = @()
    foreach ($s in $scope) { if ($permitted -notcontains $s) { $over += $s } }
    Check 'scope.withinRights' ($over.Count -eq 0) 'work_scope sits inside permitted_use' ('work_scope exceeds permitted_use; the instrument does not permit: ' + ($over -join ', '))
}

$attr = $F['attribution_required']
Check 'record.attributionRequired' (($attr -eq 'yes') -or ($attr -eq 'no')) ("attribution_required is '{0}'" -f $attr) 'attribution_required must be yes or no'
if ($attr -eq 'yes') {
    Check 'attribution.text' ($F['attribution_text'].Length -ge 5) 'the attribution notice is recorded' 'attribution_text must contain the notice to reproduce'
}

# --- statement of work ----------------------------------------------------------------------
$sowRef = $F['sow_ref']
$sowSha = $F['sow_sha256']
$sowIsPath = ($sowRef -notmatch '^[A-Za-z][A-Za-z0-9+.-]*://') -and ($sowRef -notmatch '^git@')
Check 'sow.isPath' $sowIsPath ('sow_ref is a file: ' + $sowRef) ('sow_ref must be a file path, not a link: ' + $sowRef)

if ($sowIsPath) {
    $sowFull = Resolve-RepoPath $root $sowRef
    Check 'sow.pathReadable' ($null -ne $sowFull) 'sow_ref resolves to a path' ("sow_ref is not a usable path: '{0}'" -f $sowRef)

    if ($null -ne $sowFull) {
        Check 'sow.inRoot' ($sowFull.StartsWith($rootPrefix, [System.StringComparison]::OrdinalIgnoreCase)) 'sow_ref stays inside the repository' ('sow_ref must stay inside the repository: ' + $sowRef)

        $sowExists = Test-Path -LiteralPath $sowFull -PathType Leaf
        Check 'sow.exists' $sowExists ("SOW extract found: {0}" -f $sowRef) ("sow_ref not found: {0}" -f $sowRef)

        if ($sowExists) {
            $sowText = Read-Utf8 $sowFull
            $sowExt = [System.IO.Path]::GetExtension($sowFull).ToLowerInvariant()
            Check 'sow.textReadable' ($sowExt -ne '.pdf') 'the SOW extract is text-readable' 'SOW is a PDF; the gate cannot read a clause out of it - store a text extract and point sow_ref at it'
            $realSowSha = Get-Sha256 $sowFull
            Check 'sow.sha256' ($sowSha -eq $realSowSha) 'sow_sha256 matches the extract' ("sow_sha256 mismatch: record {0}, file {1}" -f $sowSha, $realSowSha)
            Check 'sow.warranty' ($sowText -match '(?i)warrant') 'the extract contains the warranty sentence' 'the SOW extract has no warranty sentence (marker "warrant")'
            Check 'sow.indemnity' ($sowText -match '(?i)indemnif') 'the extract contains the indemnity sentence' 'the SOW extract has no indemnity sentence (marker "indemnif")'
            Check 'sow.limitation' ($sowText -match '(?i)(limitation of liability|liability[^.\r\n]{0,80}limited|limited to the fees)') 'the extract contains the limitation of liability' 'the SOW extract has no limitation of liability'
        }
    }
}

$retains = $F['contractor_retains_rights']
Check 'record.retainsRights' (($retains -eq 'yes') -or ($retains -eq 'no')) ("contractor_retains_rights is '{0}'" -f $retains) 'contractor_retains_rights must be yes or no'
if ($retains -eq 'yes') {
    $basis = $F['contractor_rights_basis']
    Check 'rights.basis' ($basis.Length -ge 12) 'contractor_rights_basis quotes the retaining sentence' 'contractor_rights_basis must quote the SOW sentence that retains your rights, verbatim on one line'
    if ($basis.Length -ge 12 -and $sowText.Length -gt 0) {
        Check 'rights.basisInSow' ($sowText.IndexOf($basis, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) 'the retaining sentence is in the SOW extract' ("contractor_rights_basis is not found in {0} - the contract does not say it" -f $sowRef)
    }
}

# --- the three questions --------------------------------------------------------------------
$placeholderWords = '(?i)\b(todo|tbd|fixme|unknown|placeholder|n/a|xxx)\b'
foreach ($qk in @('q1_answer', 'q2_answer', 'q3_answer')) {
    $qv = $F[$qk]
    $qOk = ($qv.Length -ge 12) -and ($qv -notmatch $placeholderWords)
    Check ('record.' + $qk) $qOk ("{0} is a written answer ({1} chars)" -f $qk, $qv.Length) ("{0} must be the client's written answer, 12+ chars, not a placeholder (got '{1}')" -f $qk, $qv)
}
if ($scope.Count -gt 0) {
    $q3 = $F['q3_answer'].ToLowerInvariant()
    $mentions = $false
    foreach ($s in $scope) { if ($q3.Contains($s)) { $mentions = $true } }
    Check 'record.q3MentionsScope' $mentions 'q3_answer names at least one scoped act' ('q3_answer does not mention any work_scope act (' + ($scope -join ', ') + ')')
}

# --- re-scope -------------------------------------------------------------------------------
$rescope = $F['re_scope']
$rescopes = @('none', 'rights-obtained', 'clean-rebuild', 'decline-specific-work')
Check 'record.reScope' ($rescopes -contains $rescope) ("re_scope is '{0}'" -f $rescope) ('re_scope must be one of: ' + ($rescopes -join ', '))
if ($rescope -ne 'none') {
    Check 'rescope.dated' ($F['re_scope_on'] -match '^\d{4}-\d{2}-\d{2}$') 're_scope_on is an ISO date' 're_scope is recorded, so re_scope_on must be the ISO date the outcome was agreed'
    Check 'rescope.stated' ($F['re_scope_basis'].Length -ge 12) 're_scope_basis states what is delivered instead' 're_scope is recorded, so re_scope_basis must state what is delivered instead'
}

# --- separability ---------------------------------------------------------------------------
$suppliedRoots = @(Split-Paths $F['supplied_roots'])
$contractorRoots = @(Split-Paths $F['contractor_roots'])

$overlaps = @()
foreach ($s in $suppliedRoots) {
    foreach ($c in $contractorRoots) {
        if ($s -eq $c) { $overlaps += ('{0} == {1}' -f $s, $c) }
        elseif ($s.StartsWith($c + '/') -or $c.StartsWith($s + '/')) { $overlaps += ('{0} overlaps {1}' -f $c, $s) }
    }
}
Check 'scope.rootsDisjoint' ($overlaps.Count -eq 0) 'contractor_roots and supplied_roots are disjoint' ('contractor_roots overlap supplied_roots: ' + ($overlaps -join '; '))

if ($scope.Count -gt 0) {
    Check 'scope.rootsDeclared' (($suppliedRoots.Count -gt 0) -and ($contractorRoots.Count -gt 0)) 'both root lists are declared' 'work_scope is not none: declare both supplied_roots and contractor_roots so the boundary is testable'
}

foreach ($r in $suppliedRoots) {
    $candidate = Resolve-RepoPath $root $r
    if ($null -ne $candidate -and -not (Test-Path -LiteralPath $candidate)) { Note 'roots.missingSupplied' ("supplied_roots entry does not exist yet: {0}" -f $r) }
}
foreach ($r in $contractorRoots) {
    $candidate = Resolve-RepoPath $root $r
    if ($null -ne $candidate -and -not (Test-Path -LiteralPath $candidate)) { Note 'roots.missingContractor' ("contractor_roots entry does not exist yet: {0}" -f $r) }
}

# --- contractor additions table -------------------------------------------------------------
$declaredRaw = $F['contractor_additions']
$declared = $declaredRaw.Trim().ToLowerInvariant()
$declaredCount = -1
$declaredNone = $false
if ($declared -eq 'none') { $declaredNone = $true }
else {
    $parsedCount = 0
    if ([int]::TryParse($declared, [ref]$parsedCount)) { $declaredCount = $parsedCount }
}
Check 'additions.declared' ($declaredNone -or $declaredCount -ge 0) ("contractor_additions is '{0}'" -f $declaredRaw) ("contractor_additions must be 'none' or a non-negative integer (got '{0}')" -f $declaredRaw)

$rows = New-Object System.Collections.ArrayList
$inSection = $false
$seenHeader = $false
foreach ($line in $allLines) {
    $t = $line.Trim()
    if ($t -match '(?i)^##\s+contractor additions\s*$') { $inSection = $true; $seenHeader = $false; continue }
    if ($inSection -and $t -match '^##\s') { $inSection = $false; continue }
    if (-not $inSection) { continue }
    if (-not $t.StartsWith('|')) { continue }
    $cells = @()
    foreach ($c in ($t.Trim('|') -split '\|')) { $cells += $c.Trim() }
    if ($cells.Count -gt 0 -and $cells[0] -match '^:?-+:?$') { continue }
    if (-not $seenHeader) { $seenHeader = $true; continue }
    [void]$rows.Add($cells)
}

$rowProblems = @()
foreach ($cells in $rows) {
    if ($cells.Count -ne 4) { $rowProblems += ('a row has {0} cells, expected 4' -f $cells.Count); continue }
    $empty = $false
    foreach ($c in $cells) { if ($c.Length -eq 0) { $empty = $true } }
    if ($empty) { $rowProblems += ('row "{0}" has an empty cell' -f $cells[0]) }
    if ($cells[2] -match '(?i)^(todo|tbd|unknown|n/a|-)?$') { $rowProblems += ('row "{0}" records no licence' -f $cells[0]) }
}
Check 'additions.table' ($rowProblems.Count -eq 0) ('every additions row has library, version, licence, source ({0} rows)' -f $rows.Count) ('contractor additions: ' + ($rowProblems -join '; '))

if ($declaredNone) {
    Check 'additions.count' ($rows.Count -eq 0) 'no additions recorded against contractor_additions: none' ('contractor_additions is none but the table has {0} rows' -f $rows.Count)
}
elseif ($declaredCount -ge 0) {
    Check 'additions.count' ($declaredCount -eq $rows.Count) ('row count matches contractor_additions ({0})' -f $rows.Count) ('contractor_additions={0} but the table has {1} rows' -f $declaredCount, $rows.Count)
}

# --- record is committed --------------------------------------------------------------------
$git = Get-Command git -ErrorAction SilentlyContinue
if ($null -ne $git -and -not [System.IO.Path]::IsPathRooted($Record) -and (Test-Path -LiteralPath (Join-Path $root '.git'))) {
    $LASTEXITCODE = 0
    $null = & git -C $root ls-files --error-unmatch -- $Record 2>$null
    if ($LASTEXITCODE -ne 0) { Note 'git.tracked' ("{0} exists but is not tracked by git - commit it with the first change" -f $Record) }
}

Write-Output ''
Write-Output ('RESULT  {0} PASS  {1} FAIL  {2} WARN' -f $script:PassCount, $script:FailCount, $script:WarnCount)
if ($script:FailCount -gt 0) {
    Write-Output 'GATE FAILED - the intake record is not complete; do not quote or start'
    exit 1
}
Write-Output 'GATE PASSED - the intake record is complete and internally consistent'
exit 0
