#Requires -Version 5.1
<#
.SYNOPSIS
    Decide whether every gate declared in quality-gate.json is actually a gate.

.DESCRIPTION
    A gate that has never rejected anything is a decoration. This script refuses the three
    states that produce a decoration, by reading the manifest AND the repository:

      - advisory        -> required false, or the check is not a required status check
      - unproven        -> no non-zero exit code, no captured output, or a probe that
                           lives outside the paths the gate actually lints
      - green-because-empty -> a path that matches no source file

    It writes nothing. Every finding prints one line: FAIL <gate-id> <check> <detail>.

.PARAMETER Root
    Repository root. Defaults to the current directory.

.PARAMETER Manifest
    Manifest file name or path, relative to -Root. Default quality-gate.json.

.PARAMETER Json
    Emit one JSON object instead of the text report.

.PARAMETER MaxAgeDays
    When greater than 0, a manifest whose capturedAt is older than this fails. Default 0 (off);
    no freshness threshold is invented here.

.OUTPUTS
    Exit 0  every declared gate is a gate.
    Exit 1  at least one gate is not a gate.
    Exit 2  the manifest is missing, unparsable, or not quality-gate/1.

.EXAMPLE
    powershell -NoProfile -File scripts/gate-audit.ps1 -Root C:\repo

.EXAMPLE
    powershell -NoProfile -File scripts/gate-audit.ps1 -Root C:\repo -Json | ConvertFrom-Json
#>
[CmdletBinding()]
param(
    [string] $Root = (Get-Location).Path,
    [string] $Manifest = 'quality-gate.json',
    [switch] $Json,
    [int]    $MaxAgeDays = 0
)

$ErrorActionPreference = 'Stop'

# PHPStan documents 11 rule levels, 0 (loosest) to 10 (strictest), with --level max as an
# alias for the highest: https://phpstan.org/user-guide/rule-levels
$script:PhpstanMaxLevel = 10

$script:Failures = New-Object System.Collections.ArrayList
$script:GateCount = 0
$script:Schema = 'quality-gate/1'

function Add-Fail {
    param([string] $Gate = '-', [string] $Check, [string] $Detail)
    [void] $script:Failures.Add([pscustomobject]@{ gate = $Gate; check = $Check; detail = $Detail })
}

function Get-Str {
    param($Object, [string] $Name)
    if ($null -eq $Object) { return '' }
    $p = $Object.PSObject.Properties[$Name]
    if ($null -eq $p -or $null -eq $p.Value) { return '' }
    return ([string] $p.Value).Trim()
}

function Get-Prop {
    param($Object, [string] $Name)
    if ($null -eq $Object) { return $null }
    $p = $Object.PSObject.Properties[$Name]
    if ($null -eq $p) { return $null }
    return $p.Value
}

function Test-Placeholder {
    param([string] $Value)
    $v = $Value.Trim()
    if ($v -eq '') { return $true }
    # U+2026 is built from its code point so this file stays pure ASCII.
    $ellipsis = [string] [char] 0x2026
    foreach ($bad in @('TODO', 'TBD', 'unknown', 'n/a', 'na', '-', '?', 'fixme', $ellipsis)) {
        if ($v.Equals($bad, [StringComparison]::OrdinalIgnoreCase)) { return $true }
    }
    if ($v -match '^<[^>]+>$') { return $true }
    return $false
}

function Test-UnderPath {
    param([string] $Child, [string] $Parent)
    if ($Child -eq '' -or $Parent -eq '') { return $false }
    $sep = [IO.Path]::DirectorySeparatorChar
    $c = [IO.Path]::GetFullPath($Child).TrimEnd('\', '/')
    $p = [IO.Path]::GetFullPath($Parent).TrimEnd('\', '/')
    if ($c.Equals($p, [StringComparison]::OrdinalIgnoreCase)) { return $true }
    return $c.StartsWith($p + $sep, [StringComparison]::OrdinalIgnoreCase)
}

function Test-IsoDate {
    param([string] $Value)
    if ($Value -notmatch '^\d{4}-\d{2}-\d{2}$') { return $null }
    try {
        return [datetime]::ParseExact($Value, 'yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture)
    } catch {
        return $null
    }
}

function Get-SourceExtensions {
    param([string] $Tool)
    switch -Regex ($Tool.ToLowerInvariant()) {
        'phpstan|psalm|pint|phpunit|phpcs' { return @('.php') }
        'eslint|typescript|tsc|biome'      { return @('.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte') }
        'ruff|mypy|pytest|flake8'          { return @('.py') }
        'golangci|go ?vet|staticcheck'     { return @('.go') }
        'cargo|clippy'                     { return @('.rs') }
        default                            { return @('*') }
    }
}

$skipDirs = @('node_modules', '.git', 'vendor', '.work', 'dist', 'build', 'coverage', '.venv', 'venv')

function Get-SourceFileCount {
    param([string] $Path, [string[]] $Extensions)
    if (-not (Test-Path -LiteralPath $Path -PathType Container)) { return 0 }
    # Skip directories by their position INSIDE the scanned tree, never in the absolute path.
    # Matching the absolute path reports "matches no source file" for any project that merely
    # lives under a directory named node_modules - an installed plugin being the obvious case.
    $baseLen = (Resolve-Path -LiteralPath $Path).Path.TrimEnd('\', '/').Length + 1
    $files = @(Get-ChildItem -LiteralPath $Path -Recurse -File -Force -ErrorAction SilentlyContinue)
    $n = 0
    foreach ($f in $files) {
        $rel = if ($f.FullName.Length -ge $baseLen) { '\' + $f.FullName.Substring($baseLen) } else { $f.FullName }
        $skipped = $false
        foreach ($d in $skipDirs) {
            if ($rel -match ('[\\/]' + [regex]::Escape($d) + '[\\/]')) { $skipped = $true; break }
        }
        if ($skipped) { continue }
        if ($Extensions[0] -eq '*') { $n++; continue }
        if ($Extensions -contains $f.Extension.ToLowerInvariant()) { $n++ }
    }
    return $n
}

function Exit-WithResult {
    param([int] $Code)
    $result = if ($Code -eq 0) { 'PASS' } elseif ($Code -eq 1) { 'FAIL' } else { 'UNUSABLE' }
    if ($Json) {
        $payload = [pscustomobject]@{
            result   = $result
            schema   = $script:Schema
            gates    = $script:GateCount
            failures = @($script:Failures)
        }
        $payload | ConvertTo-Json -Depth 6
    } else {
        foreach ($f in $script:Failures) {
            Write-Output ("FAIL {0} [{1}] {2}" -f $f.gate, $f.check, $f.detail)
        }
        Write-Output ("gate-audit: {0} gate(s) declared, {1} finding(s)" -f $script:GateCount, $script:Failures.Count)
        Write-Output ("RESULT: {0}" -f $result)
    }
    exit $Code
}

try {
    # ---- G0: locate and parse the manifest -------------------------------------------------
    if (-not (Test-Path -LiteralPath $Root -PathType Container)) {
        Add-Fail -Check 'G0-manifest' -Detail ("root not found: {0}" -f $Root)
        Exit-WithResult 2
    }
    $rootFull = (Resolve-Path -LiteralPath $Root).Path
    $manifestPath = if ([IO.Path]::IsPathRooted($Manifest)) { $Manifest } else { Join-Path $rootFull $Manifest }

    if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
        Add-Fail -Check 'G0-manifest' -Detail ("no manifest at {0} - a gate with no record is a claim, not a gate" -f $manifestPath)
        Exit-WithResult 2
    }

    $raw = [IO.File]::ReadAllText($manifestPath, [Text.Encoding]::UTF8)
    try {
        $m = $raw | ConvertFrom-Json
    } catch {
        Add-Fail -Check 'G0-manifest' -Detail ("unparsable JSON: {0}" -f $_.Exception.Message)
        Exit-WithResult 2
    }
    if ($null -eq $m) {
        Add-Fail -Check 'G0-manifest' -Detail 'manifest parsed to null'
        Exit-WithResult 2
    }

    $schema = Get-Str $m '$schema'
    if ($schema -ne $script:Schema) {
        Add-Fail -Check 'G0-manifest' -Detail ("schema must be '{0}' (found '{1}')" -f $script:Schema, $schema)
        Exit-WithResult 2
    }

    $capturedAtRaw = Get-Str $m 'capturedAt'
    $capturedAt = Test-IsoDate $capturedAtRaw
    if ($null -eq $capturedAt) {
        Add-Fail -Check 'G0-manifest' -Detail ("capturedAt must be an ISO date YYYY-MM-DD (found '{0}')" -f $capturedAtRaw)
        Exit-WithResult 2
    }
    if ($MaxAgeDays -gt 0) {
        $age = ([datetime]::Now.Date - $capturedAt.Date).Days
        if ($age -gt $MaxAgeDays) {
            Add-Fail -Check 'G0-freshness' -Detail ("manifest is {0} days old (max {1}); re-run the proof" -f $age, $MaxAgeDays)
        }
    }

    # ---- G14: the guarantee statement exists ----------------------------------------------
    $guarantees = Get-Str $m 'guarantees'
    if (Test-Placeholder $guarantees) {
        Add-Fail -Check 'G14-guarantees' -Detail 'guarantees is missing or a placeholder; the not-enforced half must be written down next to the CI config'
    } else {
        $gPath = if ([IO.Path]::IsPathRooted($guarantees)) { $guarantees } else { Join-Path $rootFull $guarantees }
        if (-not (Test-Path -LiteralPath $gPath -PathType Leaf)) {
            Add-Fail -Check 'G14-guarantees' -Detail ("guarantees names a file that does not exist: {0}" -f $guarantees)
        } elseif ((Get-Item -LiteralPath $gPath).Length -eq 0) {
            Add-Fail -Check 'G14-guarantees' -Detail ("guarantees file is empty: {0}" -f $guarantees)
        }
    }

    # ---- G1: at least one gate, unique ids -------------------------------------------------
    $gates = @(Get-Prop $m 'gates')
    $gates = @($gates | Where-Object { $null -ne $_ })
    $script:GateCount = $gates.Count
    if ($script:GateCount -eq 0) {
        Add-Fail -Check 'G1-gates' -Detail 'gates is empty - zero gates is not a gate matrix'
    }
    $seen = @{}
    foreach ($g in $gates) {
        $id = Get-Str $g 'id'
        if (Test-Placeholder $id) {
            Add-Fail -Check 'G1-gates' -Detail 'a gate has no id'
            continue
        }
        if ($seen.ContainsKey($id.ToLowerInvariant())) {
            Add-Fail -Gate $id -Check 'G1-duplicate' -Detail ("id '{0}' is declared twice - the second row hides the first" -f $id)
        } else {
            $seen[$id.ToLowerInvariant()] = $true
        }
    }

    # ---- G13: exclusions carry an owner and a date -----------------------------------------
    $exclusions = @(Get-Prop $m 'exclusions')
    foreach ($ex in @($exclusions | Where-Object { $null -ne $_ })) {
        $exPath = Get-Str $ex 'path'
        if (Test-Placeholder $exPath) {
            Add-Fail -Check 'G13-exclusion' -Detail 'an exclusion has no path'
            continue
        }
        if (Test-Placeholder (Get-Str $ex 'owner')) {
            Add-Fail -Gate $exPath -Check 'G13-exclusion' -Detail 'exclusion has no owner - record who owns it'
        }
        $exDate = Get-Str $ex 'date'
        if ($null -eq (Test-IsoDate $exDate)) {
            Add-Fail -Gate $exPath -Check 'G13-exclusion' -Detail ("exclusion date must be ISO YYYY-MM-DD (found '{0}')" -f $exDate)
        }
        if (Test-Placeholder (Get-Str $ex 'reason')) {
            Add-Fail -Gate $exPath -Check 'G13-exclusion' -Detail 'exclusion has no reason - an exclusion with no reason grows until it covers the app'
        }
        $expiresRaw = Get-Str $ex 'expires'
        if ($expiresRaw -ne '') {
            $expires = Test-IsoDate $expiresRaw
            if ($null -eq $expires) {
                Add-Fail -Gate $exPath -Check 'G13-exclusion' -Detail ("expires must be ISO YYYY-MM-DD (found '{0}')" -f $expiresRaw)
            } elseif ($expires.Date -lt $capturedAt.Date) {
                Add-Fail -Gate $exPath -Check 'G13-exclusion' -Detail ("exclusion expired on {0} - remove it or renew it with a new date" -f $expiresRaw)
            }
        }
    }

    # ---- per-gate checks -------------------------------------------------------------------
    foreach ($g in $gates) {
        $id = Get-Str $g 'id'
        if (Test-Placeholder $id) { $id = '<no-id>' }

        $tool = Get-Str $g 'tool'
        if (Test-Placeholder $tool) {
            Add-Fail -Gate $id -Check 'G11-placeholder' -Detail 'tool is missing or a placeholder'
        }

        # G2 required
        $required = Get-Prop $g 'required'
        if (-not ($required -is [bool]) -or $required -ne $true) {
            Add-Fail -Gate $id -Check 'G2-advisory' -Detail 'required is not true - an advisory check is not a gate'
        }

        # G3 runs in CI
        $runsIn = @(Get-Prop $g 'runsIn')
        $runsIn = @($runsIn | Where-Object { $null -ne $_ } | ForEach-Object { ([string] $_).Trim().ToLowerInvariant() })
        if ($runsIn.Count -eq 0) {
            Add-Fail -Gate $id -Check 'G3-runsIn' -Detail 'runsIn is empty - record where the gate runs (local, ci, precommit)'
        } elseif (-not ($runsIn -contains 'ci')) {
            Add-Fail -Gate $id -Check 'G3-runsIn' -Detail 'runsIn has no ci - a local-only gate protects nobody else'
        }

        # G4 required status check
        $ev = Get-Prop $g 'requiredEvidence'
        $evType = (Get-Str $ev 'type').ToLowerInvariant()
        $evRef = Get-Str $ev 'ref'
        $okTypes = @('required-status-check', 'ruleset', 'branch-protection')
        if ($okTypes -notcontains $evType) {
            Add-Fail -Gate $id -Check 'G4-required-evidence' -Detail ("requiredEvidence.type is '{0}' - must name the setting that blocks the merge" -f $evType)
        }
        if (Test-Placeholder $evRef) {
            Add-Fail -Gate $id -Check 'G4-required-evidence' -Detail 'requiredEvidence.ref is empty - name the exact required check context'
        }

        # G8 config path exists; paths exist and hold at least one source file
        $configPath = Get-Str $g 'configPath'
        if (Test-Placeholder $configPath) {
            Add-Fail -Gate $id -Check 'G8-config' -Detail 'configPath is missing - a gate with no config nobody can point at'
        } else {
            $cfgFull = if ([IO.Path]::IsPathRooted($configPath)) { $configPath } else { Join-Path $rootFull $configPath }
            if (-not (Test-Path -LiteralPath $cfgFull -PathType Leaf)) {
                Add-Fail -Gate $id -Check 'G8-config' -Detail ("configPath does not exist: {0}" -f $configPath)
            }
        }

        $paths = @(Get-Prop $g 'paths')
        $paths = @($paths | Where-Object { $null -ne $_ } | ForEach-Object { ([string] $_).Trim() } | Where-Object { $_ -ne '' })
        if ($paths.Count -eq 0) {
            Add-Fail -Gate $id -Check 'G8-paths' -Detail 'paths is empty - the tool will find no files and exit 0'
        }
        $exts = Get-SourceExtensions $tool
        $totalFiles = 0
        foreach ($p in $paths) {
            $pFull = if ([IO.Path]::IsPathRooted($p)) { $p } else { Join-Path $rootFull $p }
            if (-not (Test-Path -LiteralPath $pFull)) {
                Add-Fail -Gate $id -Check 'G8-paths' -Detail ("path does not exist: {0}" -f $p)
                continue
            }
            $n = Get-SourceFileCount $pFull $exts
            if ($n -eq 0) {
                Add-Fail -Gate $id -Check 'G8-green-because-empty' -Detail ("path matches no source file ({0}) - the gate exits 0 because it found nothing" -f $p)
            }
            $totalFiles += $n
        }

        # G9 severity policy
        $sev = Get-Prop $g 'severityPolicy'
        if ($null -eq $sev) {
            Add-Fail -Gate $id -Check 'G9-severity' -Detail 'severityPolicy is missing - record the mode and the rules'
        } else {
            $mode = (Get-Str $sev 'mode').ToLowerInvariant()
            if ($mode -ne 'error') {
                Add-Fail -Gate $id -Check 'G9-severity' -Detail ("severityPolicy.mode is '{0}' - a warning is a comment" -f $mode)
            }
            $rules = @(Get-Prop $sev 'rules')
            foreach ($r in @($rules | Where-Object { $null -ne $_ })) {
                $rName = Get-Str $r 'rule'
                $rMode = (Get-Str $r 'mode').ToLowerInvariant()
                if ($rMode -eq 'warn') {
                    Add-Fail -Gate $id -Check 'G9-severity' -Detail ("rule '{0}' is set to warn - it has never failed a build" -f $rName)
                }
            }
        }

        # G10 the gate passes today
        $passedToday = Get-Prop $g 'passedToday'
        if (-not ($passedToday -is [bool]) -or $passedToday -ne $true) {
            Add-Fail -Gate $id -Check 'G10-passes-today' -Detail 'passedToday is not true - a gate set to a failing threshold is disabled on day two'
        }

        # G11 threshold, and G12 the ratchet record for a sub-max PHPStan level
        $threshold = Get-Str $g 'threshold'
        if (Test-Placeholder $threshold) {
            Add-Fail -Gate $id -Check 'G11-placeholder' -Detail 'threshold is missing or a placeholder - say what value makes this a gate'
        } elseif ($tool.ToLowerInvariant() -match 'phpstan') {
            $levelText = ($threshold -replace '(?i)^\s*level\s*[:=]?\s*', '').Trim()
            if ($levelText.ToLowerInvariant() -eq 'max') {
                # highest documented level - nothing to ratchet
            } elseif ($levelText -match '^(\d+)$') {
                $level = [int] $Matches[1]
                if ($level -ne $script:PhpstanMaxLevel) {
                    $ratchet = Get-Prop $g 'ratchet'
                    $from = Get-Str $ratchet 'from'
                    $to = Get-Str $ratchet 'to'
                    $rDate = Get-Str $ratchet 'date'
                    if (Test-Placeholder $from -or Test-Placeholder $to -or $null -eq (Test-IsoDate $rDate)) {
                        Add-Fail -Gate $id -Check 'G12-phpstan-ratchet' -Detail ("threshold is level {0}; PHPStan's strictest is {1}/max and no ratchet plan is recorded (from, to, date)" -f $level, $script:PhpstanMaxLevel)
                    } elseif (($from -match '^\d+$') -and ($to -match '^\d+$') -and ([int] $to -le [int] $from)) {
                        Add-Fail -Gate $id -Check 'G12-phpstan-ratchet' -Detail ("ratchet does not rise: from {0} to {1}" -f $from, $to)
                    }
                }
            } else {
                Add-Fail -Gate $id -Check 'G12-phpstan-ratchet' -Detail ("threshold '{0}' is neither a level number nor max" -f $threshold)
            }
        }

        # G5/G6/G7 the rejection proof
        $proof = Get-Prop $g 'proof'
        if ($null -eq $proof) {
            Add-Fail -Gate $id -Check 'G5-proof' -Detail 'proof is missing - a gate that has never rejected anything is a decoration'
        } else {
            $exitRaw = Get-Prop $proof 'exitCode'
            $exitCode = $null
            if ($exitRaw -is [int] -or $exitRaw -is [long]) { $exitCode = [int] $exitRaw }
            elseif ($exitRaw -is [string] -and $exitRaw -match '^\d+$') { $exitCode = [int] $exitRaw }
            if ($null -eq $exitCode) {
                Add-Fail -Gate $id -Check 'G5-proof' -Detail 'proof.exitCode is missing or not an integer'
            } elseif ($exitCode -eq 0) {
                Add-Fail -Gate $id -Check 'G5-proof' -Detail 'proof.exitCode is 0 - exit 0 is not a rejection'
            } elseif ($exitCode -lt 0 -or $exitCode -gt 255) {
                Add-Fail -Gate $id -Check 'G5-proof' -Detail ("proof.exitCode {0} is not a process exit code" -f $exitCode)
            }

            $badInput = Get-Str $proof 'badInput'
            if (Test-Placeholder $badInput) {
                Add-Fail -Gate $id -Check 'G7-probe-scope' -Detail 'proof.badInput is missing - name the file that was fed to the gate'
            } else {
                $badFull = if ([IO.Path]::IsPathRooted($badInput)) { $badInput } else { Join-Path $rootFull $badInput }
                $inside = $false
                foreach ($p in $paths) {
                    $pFull = if ([IO.Path]::IsPathRooted($p)) { $p } else { Join-Path $rootFull $p }
                    if (Test-UnderPath $badFull $pFull) { $inside = $true; break }
                }
                if (-not $inside) {
                    Add-Fail -Gate $id -Check 'G7-probe-scope' -Detail ("probe {0} is outside the gate's paths - a rejection there proves nothing about the code the gate lints" -f $badInput)
                }
            }

            $captured = Get-Str $proof 'capturedOutput'
            if (Test-Placeholder $captured) {
                Add-Fail -Gate $id -Check 'G6-captured-output' -Detail 'proof.capturedOutput is missing - a rejection you did not keep is a claim'
            } else {
                $capFull = if ([IO.Path]::IsPathRooted($captured)) { $captured } else { Join-Path $rootFull $captured }
                if (-not (Test-Path -LiteralPath $capFull -PathType Leaf)) {
                    Add-Fail -Gate $id -Check 'G6-captured-output' -Detail ("captured output does not exist: {0}" -f $captured)
                } else {
                    $capText = [IO.File]::ReadAllText($capFull, [Text.Encoding]::UTF8)
                    if ($capText.Trim() -eq '') {
                        Add-Fail -Gate $id -Check 'G6-captured-output' -Detail ("captured output is empty: {0}" -f $captured)
                    } else {
                        # A transcript written by prove-gate-blocks.ps1 carries a header naming the
                        # probe. Only the tool's own output may satisfy this check, so the header
                        # above the --- output --- marker is discarded before looking.
                        $marker = '--- output ---'
                        $mIdx = $capText.LastIndexOf($marker)
                        $evidenceText = if ($mIdx -ge 0) { $capText.Substring($mIdx + $marker.Length) } else { $capText }
                        if ($badInput -ne '' -and $badInput -notmatch '^<') {
                            $basename = Split-Path -Leaf $badInput
                            if ($evidenceText.ToLowerInvariant() -notlike ('*' + $basename.ToLowerInvariant() + '*')) {
                                Add-Fail -Gate $id -Check 'G6-captured-output' -Detail ("the tool's output never names {0} - it did not come from this probe" -f $basename)
                            }
                        }
                    }
                }
            }

            $obs = Get-Str $proof 'observedAt'
            if ($null -eq (Test-IsoDate $obs)) {
                Add-Fail -Gate $id -Check 'G11-placeholder' -Detail ("proof.observedAt must be an ISO date (found '{0}')" -f $obs)
            }
        }

    }

    if ($script:Failures.Count -gt 0) { Exit-WithResult 1 }
    Exit-WithResult 0
}
catch {
    Add-Fail -Check 'G0-internal' -Detail ("unexpected error: {0}" -f $_.Exception.Message)
    Exit-WithResult 2
}
