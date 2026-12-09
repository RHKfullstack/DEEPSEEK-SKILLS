# check-compliance.ps1 - the casino-compliance release gate
#
# Exits 0 only when the compliance artifact set is complete and sourced.
# Exits 1 when any requirement is missing, unsourced, or still marked unverified.
#
# Usage:
#   powershell -File scripts/check-compliance.ps1 -ComplianceDir compliance
#   powershell -File scripts/check-compliance.ps1 -ComplianceDir compliance -Json
#
# Why this exists: every gate in the prose was self-graded. A 3-row matrix plus
# "if (country === 'US') return 403" used to satisfy the skill. This script cannot
# judge legal truth, but it can refuse an unsourced claim.

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$ComplianceDir,
    [switch]$Json,
    [int]$MinMarkets = 1,
    [int]$MinJurisdictionCases = 9
)

$script:results = New-Object System.Collections.ArrayList
$script:failed = 0

function Add-Result {
    param([string]$Name, [bool]$Pass, [string]$Detail)
    [void]$script:results.Add([pscustomobject]@{ check = $Name; pass = $Pass; detail = $Detail })
    if (-not $Pass) { $script:failed++ }
}

$empty = { param($v) $null -eq $v -or ($v -is [string] -and ($v.Trim() -eq "" -or $v.Trim().ToLower() -in @("unknown", "todo", "tbd", "n/a?"))) }

# ---------------------------------------------------------------- markets.json
$marketsPath = Join-Path $ComplianceDir "markets.json"
$required = @(
    "iso", "market", "regulator", "licence_instrument", "licence_class", "b2b_b2c",
    "products", "min_age", "age_proof", "player_funds_regime", "kyc_trigger",
    "sof_threshold", "retention_years", "exclusion_scheme", "advertising_ruleset",
    "bonus_permitted", "geo_check_points", "licence_number", "licence_expiry",
    "source_url", "accessed_at", "verified"
)

if (-not (Test-Path -LiteralPath $marketsPath)) {
    Add-Result "markets.file" $false "not found: $marketsPath"
} else {
    Add-Result "markets.file" $true $marketsPath
    $j = $null
    try { $j = Get-Content -LiteralPath $marketsPath -Raw | ConvertFrom-Json } catch { }
    if ($null -eq $j) {
        Add-Result "markets.json" $false "not valid JSON"
    } else {
        $markets = @($j.markets)
        Add-Result "markets.count" ($markets.Count -ge $MinMarkets) ("{0} market(s), min {1}" -f $markets.Count, $MinMarkets)

        $missing = New-Object System.Collections.ArrayList
        $unsourced = New-Object System.Collections.ArrayList
        $unverified = New-Object System.Collections.ArrayList
        $badAge = New-Object System.Collections.ArrayList
        $badIso = New-Object System.Collections.ArrayList
        $seen = @{}

        foreach ($m in $markets) {
            $iso = [string]$m.iso
            if ($iso -eq "") { [void]$badIso.Add("<no iso>") } elseif ($seen.ContainsKey($iso)) { [void]$badIso.Add("$iso duplicate") } else { $seen[$iso] = $true }

            foreach ($k in $required) {
                $val = $m.$k
                if (& $empty $val) { [void]$missing.Add(("{0}.{1}" -f $iso, $k)); continue }
                if ($val -is [string] -and $val.Trim().ToLower() -eq "unknown") { [void]$missing.Add(("{0}.{1}=unknown" -f $iso, $k)) }
            }
            if (-not (& $empty $m.source_url) -and ([string]$m.source_url) -notmatch '^https?://') {
                [void]$unsourced.Add(("{0}: source_url not http(s)" -f $iso))
            }
            if ($m.verified -ne $true) { [void]$unverified.Add($iso) }
            if (-not (& $empty $m.min_age) -and ([int]$m.min_age -lt 18 -or [int]$m.min_age -gt 21)) {
                [void]$badAge.Add(("{0}: min_age={1}" -f $iso, $m.min_age))
            }
        }

        Add-Result "markets.fields" ($missing.Count -eq 0) ("missing/empty: " + (($missing | Select-Object -First 8) -join ", "))
        Add-Result "markets.isoUnique" ($badIso.Count -eq 0) (($badIso | Select-Object -First 5) -join ", ")
        Add-Result "markets.sourced" ($unsourced.Count -eq 0) (($unsourced | Select-Object -First 5) -join ", ")
        Add-Result "markets.verified" ($unverified.Count -eq 0) ("unverified: " + (($unverified) -join ", "))
        Add-Result "markets.age" ($badAge.Count -eq 0) (($badAge | Select-Object -First 5) -join ", ")

        $blocked = @($j.blocked_markets)
        Add-Result "markets.blockedList" ($blocked.Count -ge 1) ("{0} blocked market(s)" -f $blocked.Count)

        $classes = @($markets | ForEach-Object { ([string]$_.licence_class).ToLower() } | Sort-Object -Unique)
        Add-Result "markets.licenceClasses" (-not ($classes -contains "")) (($classes) -join ", ")
    }
}

# ---------------------------------------------------------------- audit map
$auditPath = Join-Path $ComplianceDir "audit-map.md"
$questions = @(
    "registered", "deposit", "bet", "limit", "bonus", "admin", "complaint"
)
if (-not (Test-Path -LiteralPath $auditPath)) {
    Add-Result "audit.file" $false "not found: $auditPath"
} else {
    $at = Get-Content -LiteralPath $auditPath -Raw
    $missingQ = @()
    foreach ($q in $questions) { if ($at -notmatch ("(?i)" + [regex]::Escape($q))) { $missingQ += $q } }
    Add-Result "audit.questions" ($missingQ.Count -eq 0) ("missing: " + ($missingQ -join ","))
    $queries = ([regex]::Matches($at, '(?i)\bSELECT\b')).Count
    Add-Result "audit.queries" ($queries -ge 7) ("{0} query line(s), need >= 7" -f $queries)
}

# ---------------------------------------------------------------- sign-off
$signPath = Join-Path $ComplianceDir "sign-off.md"
if (-not (Test-Path -LiteralPath $signPath)) {
    Add-Result "signoff.file" $false "not found: $signPath"
} else {
    $so = Get-Content -LiteralPath $signPath -Raw
    $rows = @([regex]::Matches($so, '(?m)^\s*\|[^|]*\|[^|]*\|[^|]*\|[^|]*\|[^|]*\|')).Count
    Add-Result "signoff.rows" ($rows -ge 6) ("{0} requirement row(s)" -f $rows)
    $notMet = @([regex]::Matches($so, '(?im)^\s*\|[^\n]*\bNOT\s*MET\b[^\n]*\|')).Count
    Add-Result "signoff.noNotMet" ($notMet -eq 0) ("{0} NOT MET row(s)" -f $notMet)
    Add-Result "signoff.verifiedBy" (($so -match '(?i)verified by') -and ($so -match '(?i)artifact')) "columns: verified by + artifact"
}

# ---------------------------------------------------------------- jurisdiction gate tests
$jPath = Join-Path $ComplianceDir "jurisdiction-gate-tests.md"
if (-not (Test-Path -LiteralPath $jPath)) {
    Add-Result "jurisdiction.file" $false "not found: $jPath"
} else {
    $jt = Get-Content -LiteralPath $jPath -Raw
    $cases = @([regex]::Matches($jt, '(?m)^\s*\|\s*[^|]+\|\s*[^|]+\|\s*(allow|deny|suppress|ALLOW|DENY|SUPPRESS)\s*\|')).Count
    Add-Result "jurisdiction.cases" ($cases -ge $MinJurisdictionCases) ("{0} allow/deny case(s), need >= {1}" -f $cases, $MinJurisdictionCases)
    $must = @("unlicensed", "expired", "unknown", "self-excluded", "product")
    $miss = @()
    foreach ($k in $must) { if ($jt -notmatch ("(?i)" + [regex]::Escape($k))) { $miss += $k } }
    Add-Result "jurisdiction.covers" ($miss.Count -eq 0) ("missing case kinds: " + ($miss -join ","))
}

# ---------------------------------------------------------------- exclusions + retention
$exPath = Join-Path $ComplianceDir "exclusions.md"
if (-not (Test-Path -LiteralPath $exPath)) {
    Add-Result "exclusions.file" $false "not found: $exPath"
} else {
    $ex = Get-Content -LiteralPath $exPath -Raw
    $schemes = @("GAMSTOP", "OASIS", "CRUKS", "Spelpaus", "ROFUS", "RGIAJ", "EPIS", "BetStop")
    $found = @($schemes | Where-Object { $ex -match [regex]::Escape($_) })
    Add-Result "exclusions.schemes" ($found.Count -ge 5) ("{0}/8 known schemes present" -f $found.Count)
}

$retPath = Join-Path $ComplianceDir "record-retention.md"
if (-not (Test-Path -LiteralPath $retPath)) {
    Add-Result "retention.file" $false "not found: $retPath"
} else {
    $rt = Get-Content -LiteralPath $retPath -Raw
    $rows = @([regex]::Matches($rt, '(?m)^\s*\|\s*[^|]+\|\s*\d+\s*\|')).Count
    Add-Result "retention.rows" ($rows -ge 6) ("{0} record class(es) with a year value" -f $rows)
    Add-Result "retention.immutable" ($rt -match '(?i)immutable|append-only|WORM|hash chain') "immutability stated"
}

# ---------------------------------------------------------------- required artifact set
$requiredFiles = @("licence-classes.md", "kyc-tiers.md", "rg-controls.md", "exclusions.md", "record-retention.md", "audit-map.md", "sign-off.md", "jurisdiction-gate-tests.md")
$absent = @()
foreach ($f in $requiredFiles) { if (-not (Test-Path -LiteralPath (Join-Path $ComplianceDir $f))) { $absent += $f } }
Add-Result "artifacts.complete" ($absent.Count -eq 0) ("missing: " + ($absent -join ", "))

# ---------------------------------------------------------------- report
if ($Json) {
    $script:results | ConvertTo-Json -Depth 3
} else {
    foreach ($r in $script:results) {
        $w = "PASS"; if (-not $r.pass) { $w = "FAIL" }
        "{0}  {1,-24} {2}" -f $w, $r.check, $r.detail
    }
    ""
    if ($script:failed -gt 0) {
        "COMPLIANCE GATE FAILED - {0} of {1}. Real-money launch is blocked." -f $script:failed, $script:results.Count
    } else {
        "COMPLIANCE GATE PASSED - {0} checks." -f $script:results.Count
    }
}
if ($script:failed -gt 0) { exit 1 }
exit 0
