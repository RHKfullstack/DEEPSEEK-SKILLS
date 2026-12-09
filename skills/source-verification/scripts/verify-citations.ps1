<#
  verify-citations.ps1 -- gate for the source-verification skill.

  Validates a citation record (templates/citation-record.json) and refuses the two things that
  make a research answer worthless: a claim with no observation behind it, and a verdict the
  evidence cannot support (a TLS-chain failure reported as a dead URL).

  Exit codes:
    0  every check passed
    1  one or more violations
    2  usage error, missing file, or unparseable JSON

  Runs on Windows PowerShell 5.1 (Desktop) and on PowerShell 7. Verified here on 5.1.26100.9818
  because this host has no `pwsh`. Keep the syntax 5.1-compatible: no ternary, no `??`, no
  `-AsHashtable` on ConvertFrom-Json.

  Usage:
    powershell -NoProfile -File scripts\verify-citations.ps1 -Path <record.json>
    powershell -NoProfile -File scripts\verify-citations.ps1 -Path <record.json> -MaxAgeDays 7
#>
[CmdletBinding()]
param(
    [string]$Path,
    [int]$MaxAgeDays = 30
)

$ErrorActionPreference = 'Stop'
$script:Violations = New-Object System.Collections.ArrayList
$script:CheckCount = 0

function Add-Fail {
    param([string]$Id, [string]$Where, [string]$Message)
    [void]$script:Violations.Add(('FAIL {0} {1} {2}' -f $Id, $Where, $Message))
}

function Add-Check {
    $script:CheckCount = $script:CheckCount + 1
}

function Has-Prop {
    param($Obj, [string]$Name)
    if ($null -eq $Obj) { return $false }
    return ($null -ne $Obj.PSObject.Properties[$Name])
}

function Get-Prop {
    param($Obj, [string]$Name)
    if ($null -eq $Obj) { return $null }
    $p = $Obj.PSObject.Properties[$Name]
    if ($null -eq $p) { return $null }
    return $p.Value
}

function Is-Blank {
    param($Value)
    if ($null -eq $Value) { return $true }
    return ([string]$Value).Trim().Length -eq 0
}

function Test-Int {
    param($Value)
    if ($null -eq $Value) { return $false }
    if ($Value -is [int] -or $Value -is [long] -or $Value -is [int16] -or $Value -is [byte]) { return $true }
    return $false
}

function Test-IsoDate {
    param($Value)
    if (Is-Blank $Value) { return $false }
    $s = [string]$Value
    if ($s -notmatch '^\d{4}-\d{2}-\d{2}$') { return $false }
    $dt = [datetime]::MinValue
    return [datetime]::TryParseExact($s, 'yyyy-MM-dd', [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::None, [ref]$dt)
}

function Test-IsoStamp {
    param($Value)
    if (Is-Blank $Value) { return $false }
    $s = [string]$Value
    if ($s -notmatch '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$') { return $false }
    $dto = [datetimeoffset]::MinValue
    return [datetimeoffset]::TryParse($s, [ref]$dto)
}

function Test-Placeholder {
    param($Value)
    if (Is-Blank $Value) { return $false }
    $s = [string]$Value
    $rx = '(\bTODO\b|\bTBD\b|\bFIXME\b|\bXXX+\b|\bunknown\b|\bn/?a\b|\bit should\b|\bshould work\b|\busually\b|\bprobably\b|\bI think\b|\bseems\b|\blooks like\b|\bplaceholder\b|<[^<>]{0,40}>)'
    return [regex]::IsMatch($s, $rx, [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
}

function Test-Secret {
    param($Value)
    if (Is-Blank $Value) { return $false }
    $s = [string]$Value
    $pats = @(
        'gh[pousr]_[A-Za-z0-9]{16,}',
        'sk-[A-Za-z0-9]{16,}',
        'AKIA[0-9A-Z]{16}',
        'xox[abposr]-[A-Za-z0-9-]{10,}',
        '(?i)bearer\s+[A-Za-z0-9._\-]{16,}',
        '(?i)(password|passwd|secret|token|api[_-]?key)\s*[=:]\s*\S{6,}'
    )
    foreach ($p in $pats) {
        if ([regex]::IsMatch($s, $p)) { return $true }
    }
    return $false
}

# --- usage -------------------------------------------------------------------------------
if (Is-Blank $Path) {
    Write-Output 'usage: verify-citations.ps1 -Path <citation-record.json> [-MaxAgeDays N]'
    Write-Output 'RESULT: FAIL (usage)'
    exit 2
}
if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    Write-Output ('missing file: {0}' -f $Path)
    Write-Output 'RESULT: FAIL (usage)'
    exit 2
}
try {
    $rawText = [System.IO.File]::ReadAllText((Resolve-Path -LiteralPath $Path).ProviderPath)
    $doc = $rawText | ConvertFrom-Json
}
catch {
    Write-Output ('unparseable JSON: {0}' -f $_.Exception.Message)
    Write-Output 'RESULT: FAIL (usage)'
    exit 2
}
if ($null -eq $doc) {
    Write-Output 'record is empty'
    Write-Output 'RESULT: FAIL (usage)'
    exit 2
}

# --- host probe: the record must not lie about the machine its commands ran on ------------
$pwshCmd = Get-Command pwsh -ErrorAction SilentlyContinue
$hostHasPwsh = ($null -ne $pwshCmd)
$hostShellName = 'powershell.exe'
if ($PSVersionTable.PSEdition -eq 'Core') { $hostShellName = 'pwsh' }
$hostShellVersion = $PSVersionTable.PSVersion.ToString()
$pwshLabel = 'absent'
if ($hostHasPwsh) { $pwshLabel = $pwshCmd.Source }

Write-Output ('verify-citations.ps1 - host: {0} {1} (pwsh: {2})' -f $hostShellName, $hostShellVersion, $pwshLabel)
Write-Output ('record: {0}' -f (Resolve-Path -LiteralPath $Path).ProviderPath)

# --- S01 top-level shape -----------------------------------------------------------------
Add-Check
$schema = Get-Prop $doc 'schema'
if ([string]$schema -ne 'dsh-source-verification/citation-record@1') {
    Add-Fail 'S01' 'record' ("schema must be 'dsh-source-verification/citation-record@1', got '{0}'" -f $schema)
}
$rec = Get-Prop $doc 'record'
if ($null -eq $rec) {
    Add-Fail 'S01' 'record' 'missing record object'
} else {
    foreach ($f in @('id', 'title', 'generatedAt')) {
        if (Is-Blank (Get-Prop $rec $f)) { Add-Fail 'S01' 'record' ("missing or blank '{0}'" -f $f) }
    }
    $gen = Get-Prop $rec 'generatedAt'
    if (-not (Test-IsoStamp $gen)) {
        Add-Fail 'S01' 'record.generatedAt' ("'{0}' is not an ISO-8601 timestamp with an offset" -f $gen)
    }
    $envObj = Get-Prop $rec 'environment'
    if ($null -eq $envObj) {
        Add-Fail 'S01' 'record.environment' 'missing environment block (shell, shellVersion, pwsh, probedAt)'
    } else {
        foreach ($f in @('shell', 'shellVersion')) {
            if (Is-Blank (Get-Prop $envObj $f)) { Add-Fail 'S01' 'record.environment' ("missing '{0}'" -f $f) }
        }
        if (-not (Has-Prop $envObj 'pwsh')) {
            Add-Fail 'S01' 'record.environment' "missing boolean 'pwsh'"
        }
        if (-not (Test-IsoDate (Get-Prop $envObj 'probedAt'))) {
            Add-Fail 'S01' 'record.environment.probedAt' 'missing or not a YYYY-MM-DD date'
        }
    }
}

# --- S02 environment truth ---------------------------------------------------------------
Add-Check
$envObj2 = Get-Prop $rec 'environment'
if ($null -ne $envObj2 -and (Has-Prop $envObj2 'pwsh')) {
    $claimedPwsh = Get-Prop $envObj2 'pwsh'
    if ($claimedPwsh -isnot [bool]) {
        Add-Fail 'S02' 'record.environment.pwsh' 'must be a JSON boolean'
    } elseif ($claimedPwsh -ne $hostHasPwsh) {
        Add-Fail 'S02' 'record.environment.pwsh' ('claims pwsh={0} but this host has pwsh={1}' -f $claimedPwsh, $hostHasPwsh)
    }
    $claimedShell = [string](Get-Prop $envObj2 'shell')
    if ($claimedShell -match '^pwsh' -and -not $hostHasPwsh) {
        Add-Fail 'S02' 'record.environment.shell' ("claims shell '{0}' but pwsh is not installed here" -f $claimedShell)
    }
}

# --- claims ------------------------------------------------------------------------------
Add-Check
$claims = Get-Prop $doc 'claims'
if ($null -eq $claims -or @($claims).Count -eq 0) {
    Add-Fail 'S15' 'claims' 'record has no claims; a record with no claim verifies nothing'
    $claims = @()
}
$genDate = $null
if (Test-IsoStamp (Get-Prop $rec 'generatedAt')) {
    $dtoGen = [datetimeoffset]::MinValue
    if ([datetimeoffset]::TryParse([string](Get-Prop $rec 'generatedAt'), [ref]$dtoGen)) {
        $genDate = $dtoGen.Date
    }
}

$seenIds = @{}
$rung1Count = 0
$i = 0
foreach ($c in @($claims)) {
    $i = $i + 1
    $cid = [string](Get-Prop $c 'id')
    if (Is-Blank $cid) { $cid = ('#' + $i) }

    # S03 id
    Add-Check
    if ([string](Get-Prop $c 'id') -notmatch '^C\d+$') {
        Add-Fail 'S03' $cid 'id must match C<number>'
    } elseif ($seenIds.ContainsKey($cid)) {
        Add-Fail 'S03' $cid 'duplicate claim id'
    } else {
        $seenIds[$cid] = $true
    }

    # S04 claim text
    Add-Check
    $claimText = Get-Prop $c 'claim'
    if ((Is-Blank $claimText) -or ([string]$claimText).Trim().Length -lt 8) {
        Add-Fail 'S04' $cid 'claim text missing or shorter than 8 characters'
    } elseif (Test-Placeholder $claimText) {
        Add-Fail 'S04' $cid ("claim contains a placeholder or hedge: '{0}'" -f $claimText)
    }
    $proves = Get-Prop $c 'proves'
    if (Is-Blank $proves) {
        Add-Fail 'S04' $cid 'proves is required: state what this evidence establishes'
    } elseif (Test-Placeholder $proves) {
        Add-Fail 'S04' $cid ("proves contains a placeholder or hedge: '{0}'" -f $proves)
    }

    # S05 rung
    Add-Check
    $rung = Get-Prop $c 'rung'
    if (-not (Test-Int $rung) -or [int]$rung -lt 1 -or [int]$rung -gt 6) {
        Add-Fail 'S05' $cid ("rung must be an integer 1..6, got '{0}'" -f $rung)
        $rung = 0
    }
    if ([int]$rung -eq 6) {
        $v6 = [string](Get-Prop $c 'verdict')
        if ($v6 -eq 'confirmed') {
            Add-Fail 'S05' $cid 'rung 6 is memory: it can never carry verdict confirmed'
        }
    }
    if ([int]$rung -eq 1) { $rung1Count = $rung1Count + 1 }

    # S06 rung 1 needs a command, an exit code and observed output
    Add-Check
    if ([int]$rung -eq 1) {
        $cmd = Get-Prop $c 'cmd'
        $exitCode = Get-Prop $c 'exit'
        $observed = Get-Prop $c 'observed'
        if (Is-Blank $cmd) {
            Add-Fail 'S06' $cid 'rung 1 requires the exact command in cmd'
        } elseif (Test-Placeholder $cmd) {
            Add-Fail 'S06' $cid ("cmd contains a placeholder: '{0}'" -f $cmd)
        }
        if (-not (Test-Int $exitCode)) {
            Add-Fail 'S06' $cid ("rung 1 requires an integer exit code, got '{0}'" -f $exitCode)
        }
        if (Is-Blank $observed) {
            Add-Fail 'S06' $cid 'rung 1 requires the observed output in observed; a command with no output proves nothing'
        } elseif (Test-Placeholder $observed) {
            Add-Fail 'S06' $cid ("observed contains a placeholder or hedge: '{0}'" -f $observed)
        } elseif (-not (Is-Blank $claimText) -and ([string]$observed).Trim() -eq ([string]$claimText).Trim()) {
            Add-Fail 'S06' $cid 'observed repeats the claim instead of quoting output'
        }
        $expectedExit = Get-Prop $c 'expectedExit'
        if ((Has-Prop $c 'expectedExit') -and -not (Test-Int $expectedExit)) {
            Add-Fail 'S06' $cid ('expectedExit must be an integer, got {0}' -f $expectedExit)
        }
        if ((Test-Int $exitCode) -and [int]$exitCode -ne 0 -and ([string](Get-Prop $c 'verdict')) -eq 'confirmed') {
            if (-not ((Test-Int $expectedExit) -and [int]$exitCode -eq [int]$expectedExit)) {
                Add-Fail 'S06' $cid ('exit {0} cannot support verdict confirmed without expectedExit {0}; a failing run is a confirmed finding only when you predicted the failure' -f $exitCode)
            }
        }
    }

    # S07 source + fetched for rungs 2..5
    Add-Check
    $source = [string](Get-Prop $c 'source')
    $fetched = Get-Prop $c 'fetched'
    if ([int]$rung -ge 2 -and [int]$rung -le 5) {
        $isUrl = $source -match '^https?://[^/\s]+/.+'
        $isCommit = $source -match '^[\w.\-]+/[\w.\-]+@[0-9a-fA-F]{7,40}$'
        if (-not ($isUrl -or $isCommit)) {
            Add-Fail 'S07' $cid ("rung {0} needs an exact page URL (scheme, host, path) or owner/repo@commit, got '{1}'" -f $rung, $source)
        }
        if (-not (Test-IsoDate $fetched)) {
            Add-Fail 'S07' $cid ("rung {0} needs fetched as YYYY-MM-DD, got '{1}'" -f $rung, $fetched)
        }
    }

    # S08 date sanity and freshness
    Add-Check
    if (Test-IsoDate $fetched) {
        $dtF = [datetime]::MinValue
        [void][datetime]::TryParseExact([string]$fetched, 'yyyy-MM-dd', [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::None, [ref]$dtF)
        if ($null -ne $genDate) {
            if ($dtF -gt $genDate) {
                Add-Fail 'S08' $cid ("fetched '{0}' is after the record was generated ({1:yyyy-MM-dd})" -f $fetched, $genDate)
            } elseif (($genDate - $dtF).TotalDays -gt $MaxAgeDays) {
                Add-Fail 'S08' $cid ("fetched '{0}' is {1:N0} days before the record; the default freshness window is {2} days" -f $fetched, ($genDate - $dtF).TotalDays, $MaxAgeDays)
            }
        }
    }

    # S09 what the row does not prove
    Add-Check
    $dnp = Get-Prop $c 'doesNotProve'
    if (Is-Blank $dnp) {
        Add-Fail 'S09' $cid 'doesNotProve is required: a source with no stated limit is treated as unlimited'
    } elseif (Test-Placeholder $dnp) {
        Add-Fail 'S09' $cid ("doesNotProve contains a placeholder or hedge: '{0}'" -f $dnp)
    }

    # S10 comparison needs a measure and two values
    Add-Check
    if ([string](Get-Prop $c 'kind') -eq 'comparison') {
        $measure = [string](Get-Prop $c 'measure')
        $va = [string](Get-Prop $c 'valueA')
        $vb = [string](Get-Prop $c 'valueB')
        $adjectives = @('better', 'faster', 'cleaner', 'nicer', 'modern', 'simpler', 'more modern', 'similar', 'good')
        if (Is-Blank $measure) {
            Add-Fail 'S10' $cid 'kind comparison requires measure'
        } elseif ($adjectives -contains $measure.Trim().ToLower()) {
            Add-Fail 'S10' $cid ("measure is an adjective, not a measure: '{0}'" -f $measure)
        }
        foreach ($pair in @(@('valueA', $va), @('valueB', $vb))) {
            $name = $pair[0]
            $val = $pair[1]
            if (Is-Blank $val) {
                Add-Fail 'S10' $cid ("kind comparison requires {0}" -f $name)
            } elseif (-not ($val -match '\d' -or $val -match '^[0-9a-fA-F]{8,}$')) {
                Add-Fail 'S10' $cid ("{0} has no number or hash in it: '{1}'" -f $name, $val)
            }
        }
    }

    # S11 unavailable must say what would settle it
    Add-Check
    $kind = [string](Get-Prop $c 'kind')
    if ($kind -eq 'unavailable') {
        $next = Get-Prop $c 'nextCommand'
        if (Is-Blank $next) {
            Add-Fail 'S11' $cid 'kind unavailable requires nextCommand: the exact command that would settle it'
        } elseif (Test-Placeholder $next) {
            Add-Fail 'S11' $cid ("nextCommand contains a placeholder or hedge: '{0}'" -f $next)
        }
        if ([string](Get-Prop $c 'verdict') -ne 'unavailable') {
            Add-Fail 'S11' $cid ("kind unavailable requires verdict unavailable, got '{0}'" -f (Get-Prop $c 'verdict'))
        }
    }

    # S12 the fetch verdict must match what the probe actually returned
    Add-Check
    $verdict = [string](Get-Prop $c 'verdict')
    $allowed = @('confirmed', 'partial', 'unverified', 'dead', 'inconclusive', 'unavailable', 'blocked')
    if (Is-Blank $verdict) {
        Add-Fail 'S12' $cid 'verdict is required'
    } elseif (-not ($allowed -contains $verdict)) {
        Add-Fail 'S12' $cid ("verdict '{0}' is not one of {1}" -f $verdict, ($allowed -join ', '))
    }

    $fetch = Get-Prop $c 'fetch'
    $needsFetch = ($source -match '^https?://')
    if ($null -eq $fetch -and $needsFetch) {
        Add-Fail 'S12' $cid 'a URL source requires a fetch object with httpStatus and curlExit: a URL nobody probed is a rung-6 memory'
    }
    if ($null -ne $fetch) {
        $httpStatus = Get-Prop $fetch 'httpStatus'
        $curlExit = Get-Prop $fetch 'curlExit'
        $tls = [string](Get-Prop $fetch 'tls')
        if (-not (Test-Int $httpStatus)) { Add-Fail 'S12' $cid 'fetch.httpStatus must be an integer (0 when no HTTP response)' }
        if (-not (Test-Int $curlExit)) { Add-Fail 'S12' $cid 'fetch.curlExit must be an integer' }
        if (-not (Test-Int $httpStatus) -or -not (Test-Int $curlExit)) {
            # nothing further can be trusted about this fetch
        } else {
            $hs = [int]$httpStatus
            $ce = [int]$curlExit
            $hasFollow = $null -ne (Get-Prop $c 'followUp')
            $follow = Get-Prop $c 'followUp'

            if ($tls -eq 'untrusted-root' -or $ce -eq 60) {
                if (-not $hasFollow) {
                    Add-Fail 'S12' $cid 'TLS-chain failure (curl exit 60) requires a followUp probe with -k; without it the URL is neither live nor dead'
                } else {
                    $fInsecure = Get-Prop $follow 'insecure'
                    $fStatus = Get-Prop $follow 'httpStatus'
                    if ($fInsecure -ne $true) {
                        Add-Fail 'S12' $cid 'followUp must set insecure=true; it is the probe that separates a trust-store failure from a dead URL'
                    }
                    if (-not (Test-Int $fStatus)) {
                        Add-Fail 'S12' $cid 'followUp.httpStatus must be an integer'
                    } elseif ($verdict -eq 'dead') {
                        Add-Fail 'S12' $cid ("verdict 'dead' from a TLS-chain failure: the follow-up probe returned {0}, so the host answered. Record fetch.tls 'untrusted-root' with a confirmed or inconclusive verdict instead of dead" -f $fStatus)
                    } elseif ($verdict -eq 'confirmed' -and ([int]$fStatus -lt 200 -or [int]$fStatus -ge 400)) {
                        Add-Fail 'S12' $cid ("verdict confirmed needs a 2xx/3xx follow-up, got {0}" -f $fStatus)
                    }
                }
            } elseif ($ce -eq 6 -or $ce -eq 7 -or $ce -eq 28 -or ($ce -ne 0 -and $hs -eq 0)) {
                if (-not ($verdict -eq 'inconclusive' -or $verdict -eq 'unavailable')) {
                    Add-Fail 'S12' $cid ("curl exit {0} is a local or transport condition, not proof about the URL: verdict must be inconclusive or unavailable, got '{1}'" -f $ce, $verdict)
                }
                if (Is-Blank (Get-Prop $c 'nextCommand')) {
                    Add-Fail 'S12' $cid 'a transport failure requires nextCommand'
                }
                if ($verdict -eq 'dead') {
                    Add-Fail 'S12' $cid 'verdict dead requires an HTTP 404 or 410, not a transport failure'
                }
            } else {
                if ($verdict -eq 'dead') {
                    if (-not ($hs -eq 404 -or $hs -eq 410)) {
                        Add-Fail 'S12' $cid ("verdict dead requires httpStatus 404 or 410, got {0}" -f $hs)
                    }
                    if ($ce -ne 0) {
                        Add-Fail 'S12' $cid 'verdict dead requires curlExit 0'
                    }
                }
                if ($verdict -eq 'confirmed' -and ($hs -lt 200 -or $hs -ge 300)) {
                    Add-Fail 'S12' $cid ("verdict confirmed needs the document itself (HTTP 2xx), got httpStatus {0}; follow redirects with curl -L and record the final status" -f $hs)
                }
                if ($verdict -eq 'confirmed' -and $ce -ne 0) {
                    Add-Fail 'S12' $cid ("verdict confirmed needs curlExit 0, got {0}" -f $ce)
                }
            }
            if ($hs -eq 401 -or $hs -eq 403 -or $hs -eq 429) {
                if ($verdict -eq 'dead') {
                    Add-Fail 'S12' $cid ("httpStatus {0} is a live server refusing this client, not a dead source" -f $hs)
                }
                if ($verdict -eq 'blocked' -and (Is-Blank (Get-Prop $c 'nextCommand'))) {
                    Add-Fail 'S12' $cid 'verdict blocked requires nextCommand: the route that would get past the refusal'
                }
            }
        }
    }

    # S13 no secret material in the record
    Add-Check
    foreach ($fld in @('claim', 'source', 'cmd', 'observed', 'proves', 'doesNotProve', 'nextCommand', 'measure', 'valueA', 'valueB')) {
        $v = Get-Prop $c $fld
        if (Test-Secret $v) {
            Add-Fail 'S13' $cid ("field '{0}' looks like it contains a live credential; record a masked identifier instead" -f $fld)
        }
    }

    # S16 do not cite a shell this host does not have
    Add-Check
    $cmd2 = [string](Get-Prop $c 'cmd')
    if ($cmd2 -match '^\s*pwsh(\.exe)?\s' -and -not $hostHasPwsh) {
        Add-Fail 'S16' $cid ("cmd invokes pwsh, which is not installed here; use powershell.exe or record the interpreter you actually ran: '{0}'" -f $cmd2)
    }
}

# --- S14 artifact identity: algorithm and encoding must agree ----------------------------
Add-Check
$installs = Get-Prop $doc 'installs'
if ($null -ne $installs) {
    $j = 0
    foreach ($ins in @($installs)) {
        $j = $j + 1
        $where = ('installs[{0}]' -f $j)
        $pkg = [string](Get-Prop $ins 'pkg')
        $algo = ([string](Get-Prop $ins 'algo')).ToLower()
        $enc = ([string](Get-Prop $ins 'encoding')).ToLower()
        $regHash = [string](Get-Prop $ins 'registryHash')
        $locHash = [string](Get-Prop $ins 'localHash')
        if (Is-Blank $pkg) { Add-Fail 'S14' $where 'pkg is required' }
        if (-not ($algo -eq 'sha1' -or $algo -eq 'sha256' -or $algo -eq 'sha512')) {
            Add-Fail 'S14' $where ("algo must be sha1, sha256 or sha512, got '{0}'" -f $algo)
        }
        if (-not ($enc -eq 'hex' -or $enc -eq 'base64')) {
            Add-Fail 'S14' $where ("encoding must be hex or base64, got '{0}'" -f $enc)
        }
        if (Is-Blank $regHash) { Add-Fail 'S14' $where 'registryHash is required' }
        if (Is-Blank $locHash) { Add-Fail 'S14' $where 'localHash is required' }
        if (-not (Has-Prop $ins 'match') -or (Get-Prop $ins 'match') -isnot [bool]) {
            Add-Fail 'S14' $where 'match must be a JSON boolean'
        }
        if (-not (Is-Blank $regHash) -and -not (Is-Blank $locHash)) {
            $regBody = $regHash
            $locBody = $locHash
            if ($regBody -match '^sha(1|256|512)-') { $regBody = $regBody.Substring($regBody.IndexOf('-') + 1) }
            if ($locBody -match '^sha(1|256|512)-') { $locBody = $locBody.Substring($locBody.IndexOf('-') + 1) }
            $expectedHexLen = 0
            if ($algo -eq 'sha1') { $expectedHexLen = 40 }
            if ($algo -eq 'sha256') { $expectedHexLen = 64 }
            if ($algo -eq 'sha512') { $expectedHexLen = 128 }
            if ($enc -eq 'hex') {
                if ($regBody -notmatch ('^[0-9a-fA-F]{{{0}}}$' -f $expectedHexLen)) {
                    Add-Fail 'S14' $where ("registryHash is not {0} hex characters, so it is not a {1} hex digest" -f $expectedHexLen, $algo)
                }
                if ($locBody -notmatch ('^[0-9a-fA-F]{{{0}}}$' -f $expectedHexLen)) {
                    Add-Fail 'S14' $where ("localHash is not {0} hex characters, so it is not a {1} hex digest" -f $expectedHexLen, $algo)
                }
            }
            if ($enc -eq 'base64') {
                if ($regBody -match '^[0-9a-fA-F]+$' -and $regBody.Length -ge 40) {
                    Add-Fail 'S14' $where 'registryHash is hex but encoding says base64; hash encodings are not interchangeable'
                }
                if ($locBody -match '^[0-9a-fA-F]+$' -and $locBody.Length -ge 40) {
                    Add-Fail 'S14' $where 'localHash is hex but encoding says base64; hash encodings are not interchangeable'
                }
                $expectedB64Len = 0
                if ($algo -eq 'sha1') { $expectedB64Len = 28 }
                if ($algo -eq 'sha256') { $expectedB64Len = 44 }
                if ($algo -eq 'sha512') { $expectedB64Len = 88 }
                if ($expectedB64Len -gt 0) {
                    if ($regBody.Length -ne $expectedB64Len) {
                        Add-Fail 'S14' $where ("registryHash is {0} base64 characters, but a {1} digest is {2}; the algorithms do not match" -f $regBody.Length, $algo, $expectedB64Len)
                    }
                    if ($locBody.Length -ne $expectedB64Len) {
                        Add-Fail 'S14' $where ("localHash is {0} base64 characters, but a {1} digest is {2}; the algorithms do not match" -f $locBody.Length, $algo, $expectedB64Len)
                    }
                }
            }
            $equal = $false
            if ($enc -eq 'hex') {
                $equal = ($regBody.ToLower() -eq $locBody.ToLower())
            } else {
                # base64 is case-sensitive: comparing it case-insensitively can make two different
                # digests look equal.
                $equal = ($regBody -eq $locBody)
            }
            $claimedMatch = Get-Prop $ins 'match'
            if ($claimedMatch -is [bool]) {
                if ($claimedMatch -and -not $equal) {
                    Add-Fail 'S14' $where 'match=true but the two hashes differ; the artifact is not the registry artifact'
                }
                if (-not $claimedMatch -and $equal) {
                    Add-Fail 'S14' $where 'match=false but the two hashes are equal'
                }
            }
        }
    }
}

# --- S15 at least one earned observation -------------------------------------------------
Add-Check
if (@($claims).Count -eq 0) {
    Add-Fail 'S15' 'claims' 'record has no claims'
} elseif ($rung1Count -eq 0) {
    Add-Fail 'S15' 'claims' 'no rung 1 claim: nothing was actually run. A record of only fetched or remembered sources is BLOCKED, not verified'
}

# --- report ------------------------------------------------------------------------------
$n = $script:Violations.Count
if ($n -eq 0) {
    Write-Output ('checks: {0}' -f $script:CheckCount)
    Write-Output 'RESULT: PASS'
    exit 0
}
foreach ($v in $script:Violations) { Write-Output $v }
Write-Output ('checks: {0}' -f $script:CheckCount)
Write-Output ('RESULT: FAIL ({0} violation(s))' -f $n)
exit 1
