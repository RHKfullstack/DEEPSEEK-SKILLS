# check-engagement.ps1 - refuse a sandbox claim that carries no evidence.
#
# The doctrine in SKILL.md says "never fabricate results" and "never stop until PASSED". This
# gate is what makes those two sentences checkable: every PASSED claim must carry the command,
# the exit code and the observed output, and an UNAVAILABLE must say what blocked it.
#
# Exit 0 = the record is complete and internally consistent. 1 = violations. 2 = cannot run.
#
# What it does NOT prove: that a command was really executed. It proves the record could be true
# and that a typed result is distinguishable from a claimed one. A person who watched the run is
# still the only witness to the run itself.

[CmdletBinding()]
param(
    [string] $Record = '',
    [switch] $Probe,
    [switch] $SelfTest
)

$ErrorActionPreference = 'Stop'
$checks = 0
$fails  = @()

function Add-Fail([string]$code, [string]$msg) { $script:fails += "[$code] $msg" }
function Count-Check { $script:checks++ }

$PLACEHOLDER = '(?i)^(TARGET|HOST|TOKEN|PAYLOAD|SERIAL|example\.com|.*\.example\.com|127\.0\.0\.1|localhost)$'

function Test-Record([string]$Path) {
    $script:checks = 0
    $script:fails  = @()

    if (-not (Test-Path -LiteralPath $Path)) { Add-Fail 'E00' "record not found: $Path"; return }
    $raw = Get-Content -LiteralPath $Path -Raw
    try { $r = $raw | ConvertFrom-Json } catch { Add-Fail 'E01' "record is not valid JSON: $($_.Exception.Message)"; return }

    Count-Check
    foreach ($f in @('target', 'synthetic', 'scope', 'attempts', 'claims', 'source_probes')) {
        if (-not ($r.PSObject.Properties.Name -contains $f)) { Add-Fail 'E01' "missing field '$f'" }
    }

    Count-Check
    if ($raw -match '(?i)\b(TODO|TBD|REPLACE_ME|__FILL__|XXX)\b') { Add-Fail 'E02' 'a field still holds a placeholder; the template is not a record' }

    Count-Check
    if ($r.synthetic -eq $true) {
        if ($r.target -notmatch $PLACEHOLDER) {
            Add-Fail 'E03' "synthetic=true but target '$($r.target)' is not a placeholder; label the target honestly"
        }
    } elseif ($r.target -match $PLACEHOLDER) {
        Add-Fail 'E03' "target is a placeholder but synthetic is '$($r.synthetic)'; state which it is"
    }

    Count-Check
    $attempts = @($r.attempts | Where-Object { $_ })
    foreach ($a in $attempts) {
        if (-not $a.cmd) { Add-Fail 'E04' 'an attempt has no command'; continue }
        if ($null -eq $a.exit) { Add-Fail 'E04' "attempt '$($a.cmd)' has no exit code; a run without an exit code is not a run" }
        elseif ([int]$a.exit -lt 0 -or [int]$a.exit -gt 255) { Add-Fail 'E04' "attempt '$($a.cmd)' has an impossible exit code $($a.exit)" }
        if (-not $a.at) { Add-Fail 'E04' "attempt '$($a.cmd)' has no timestamp" }
    }

    Count-Check
    $claims = @($r.claims | Where-Object { $_ })
    if ($claims.Count -gt 0 -and $attempts.Count -eq 0) { Add-Fail 'E05' 'claims exist but attempts is empty; nothing was run' }
    foreach ($c in $claims) {
        switch ($c.state) {
            'PASSED' {
                if (-not $c.command) { Add-Fail 'E06' "claim '$($c.what)' is PASSED but names no command" }
                if ($null -eq $c.exit -or [int]$c.exit -ne 0) { Add-Fail 'E06' "claim '$($c.what)' is PASSED but its exit is '$($c.exit)'" }
                if (-not $c.observed) { Add-Fail 'E06' "claim '$($c.what)' is PASSED but carries no observed output" }
            }
            'UNAVAILABLE' {
                if (-not $c.install -and -not $c.blocked_by) { Add-Fail 'E07' "claim '$($c.what)' is UNAVAILABLE but says neither what blocked it nor how to install it; that is a dead end, not a state" }
            }
            'PARTIAL' {
                if (-not $c.passed -or -not $c.failed) { Add-Fail 'E08' "claim '$($c.what)' is PARTIAL but does not say what passed and what failed" }
            }
            'PLANNED' { }
            'IMPLEMENTED' { }
            default { Add-Fail 'E09' "claim '$($c.what)' has unknown state '$($c.state)'" }
        }
    }

    Count-Check
    foreach ($b in @($r.blocks | Where-Object { $_ })) {
        if (-not $b.layer) { Add-Fail 'E10' "block '$($b.kind)' records no layer that was tried" }
        if (-not $b.next) { Add-Fail 'E10' "block '$($b.kind)' records no next layer; the ladder stopped without saying so" }
    }

    Count-Check
    foreach ($p in @($r.source_probes | Where-Object { $_ })) {
        if (-not $p.url) { Add-Fail 'E11' 'a source probe has no url' }
        if ($null -eq $p.status) { Add-Fail 'E11' "probe '$($p.url)' has no status; 'verified live' without a status is a claim" }
        if (-not $p.at) { Add-Fail 'E11' "probe '$($p.url)' has no timestamp" }
    }

    if ($Probe) {
        Count-Check
        foreach ($p in @($r.source_probes | Where-Object { $_ -and $_.url })) {
            $code = $null
            try {
                $resp = Invoke-WebRequest -Uri $p.url -Method Head -MaximumRedirection 5 -TimeoutSec 20 -UseBasicParsing -ErrorAction Stop
                $code = [int]$resp.StatusCode
            } catch {
                $code = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
            }
            if ($code -ne [int]$p.status) { Add-Fail 'E12' "probe '$($p.url)' recorded $($p.status) but answered $code now" }
        }
    }
}

function Invoke-SelfTest {
    $root = Split-Path -Parent $PSScriptRoot
    $cases = Join-Path $root 'fixtures\engagement'
    if (-not (Test-Path $cases)) { Write-Host "SELFTEST cannot run: $cases missing"; exit 2 }
    $expected = @{ 'pass' = 0; 'neg1-passed-without-exit' = 1; 'neg2-synthetic-real-host' = 1; 'neg3-unavailable-no-reason' = 1; 'neg4-partial-no-detail' = 1; 'neg5-placeholder' = 1 }
    $bad = 0
    foreach ($name in $expected.Keys) {
        $file = Join-Path $cases "$name.json"
        Test-Record $file
        $want = $expected[$name]
        $got  = if ($script:fails.Count -eq 0) { 0 } else { 1 }
        $ok   = ($got -eq $want)
        if (-not $ok) { $bad++ }
        $first = if ($script:fails.Count) { $script:fails[0] } else { 'clean' }
        Write-Host ("{0,-32} want={1} got={2} {3}  {4}" -f $name, $want, $got, $(if ($ok) { 'PASS' } else { 'FAIL' }), $first)
    }
    if ($bad -eq 0) { Write-Host "SELFTEST PASS $($expected.Count)/$($expected.Count)"; exit 0 }
    Write-Host "SELFTEST FAIL $bad"; exit 1
}

if ($SelfTest) { Invoke-SelfTest; exit }

if (-not $Record) {
    Write-Host 'usage: check-engagement.ps1 -Record <sandbox/ENGAGEMENT.json> [-Probe] [-SelfTest]'
    exit 2
}

Test-Record $Record
foreach ($f in $script:fails) { Write-Host "FAIL $f" }
Write-Host ("CHECKS {0} | VIOLATIONS {1}" -f $script:checks, $script:fails.Count)
if ($script:fails.Count -eq 0) { Write-Host 'RESULT: PASS - the record carries evidence for every claim'; exit 0 }
Write-Host 'RESULT: FAIL - fix the record; do not delete the claim'
exit 1
