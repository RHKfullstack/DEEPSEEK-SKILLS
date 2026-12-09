#requires -Version 5.1
<#
.SYNOPSIS
    Mechanically checks the supply-chain properties of a repository's build inputs.

.DESCRIPTION
    Scans a repository for the properties this skill treats as facts rather than opinions:
    a lockfile that exists and is committed, an integrity field per resolved entry, a
    registry host that is the expected one, install-time scripts, non-registry sources,
    action references pinned to a 40-hex commit, token permissions, untrusted triggers,
    Docker base-image pinning, and remote code fetched at build time.

    It writes a findings artefact (markdown + JSON) whose rows must be dispositioned by
    the auditor, and it can verify that artefact later: every row needs an owner and a
    disposition; an accepted risk needs an unexpired ISO date and a compensating control;
    a claimed fix needs a second scan proving the finding is gone.

    Exit codes: 0 = no finding at or above -FailOn, 1 = gate failed or verification
    failed, 2 = usage error (missing path, unreadable input).

.PARAMETER RepoPath
    Repository root to scan.

.PARAMETER OutDir
    Directory that receives supply-chain-findings.md and supply-chain-findings.json.
    Required in scan mode so the artefact has one owner-chosen home.

.PARAMETER ExpectedRegistry
    Registry host(s) that are legitimate for this repository. Defaults to the public npm
    registry and its yarn mirror. Pass this explicitly for a private or vendored mirror.

.PARAMETER FailOn
    Lowest severity that makes the scan exit 1. Default High.

.PARAMETER VerifyFindings
    Verifies a findings markdown file produced by this scanner (or by hand in the same
    format). Every row must be dispositioned; see the notes in the template.

.PARAMETER RescanJson
    JSON produced by a later scan. Required to prove any row dispositioned as `fix`.

.PARAMETER ExceptionRegister
    Optional exception register markdown (templates/EXCEPTION-REGISTER.md). Expired
    entries and entries without an owner fail verification.

.EXAMPLE
    powershell -NoProfile -File scan-supply-chain.ps1 -RepoPath . -OutDir .work/2026-12-10-audit/out

.EXAMPLE
    powershell -NoProfile -File scan-supply-chain.ps1 -VerifyFindings .work/2026-12-10-audit/out/supply-chain-findings.md -RescanJson .work/2026-12-10-audit/out/after/supply-chain-findings.json
#>
param(
    [string]$RepoPath = "",
    [string]$OutDir = "",
    [string[]]$ExpectedRegistry = @("registry.npmjs.org", "registry.yarnpkg.com"),
    [ValidateSet("Critical", "High", "Medium", "Low", "Info", "None")]
    [string]$FailOn = "High",
    [string]$VerifyFindings = "",
    [string]$RescanJson = "",
    [string]$ExceptionRegister = "",
    [int]$MaxFiles = 50000,
    [switch]$Help
)

$script:Skill = "senior-supply-chain-audit"
$script:Version = "1.1.0"
$script:Rank = @{ "None" = -1; "Info" = 0; "Low" = 1; "Medium" = 2; "High" = 3; "Critical" = 4 }
$script:SeverityOrder = @("Critical", "High", "Medium", "Low", "Info")
$script:Findings = New-Object System.Collections.Generic.List[object]
$script:Files = @()
$script:Utf8 = New-Object System.Text.UTF8Encoding($false)

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

function Write-Usage {
    param([string]$Message)
    if ($Message) { [Console]::Error.WriteLine("ERROR: $Message") }
    [Console]::Error.WriteLine(@"
senior-supply-chain-audit scanner $script:Version
Usage:
  scan-supply-chain.ps1 -RepoPath <dir> -OutDir <dir> [-ExpectedRegistry <host[,host]>] [-FailOn Critical|High|Medium|Low|Info|None]
  scan-supply-chain.ps1 -VerifyFindings <file.md> [-RescanJson <file.json>] [-ExceptionRegister <file.md>]
Exit codes: 0 pass, 1 gate or verification failure, 2 usage error.
"@)
    exit 2
}

function Get-Prop {
    param($Obj, [string]$Name)
    if ($null -eq $Obj) { return $null }
    $prop = $Obj.PSObject.Properties[$Name]
    if ($null -eq $prop) { return $null }
    return $prop.Value
}

function Read-JsonFile {
    param([string]$Path, [switch]$TolerateEmptyKeys)
    $raw = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
    if ($TolerateEmptyKeys) {
        # Windows PowerShell 5.1 ConvertFrom-Json rejects an empty property name, and npm
        # lockfile v2/v3 always writes the project itself as "": { ... } under "packages".
        # Rename only that key; it is the project entry and is skipped by the scanner.
        $raw = [regex]::Replace($raw, '""\s*:', '"__root__":')
    }
    return ($raw | ConvertFrom-Json)
}

function Get-UrlHost {
    param([string]$Url)
    if ([string]::IsNullOrWhiteSpace($Url)) { return "" }
    try {
        $u = New-Object System.Uri($Url)
        return $u.Host.ToLowerInvariant()
    } catch {
        return ""
    }
}

function Test-RegistryHost {
    param([string]$HostName)
    if ([string]::IsNullOrWhiteSpace($HostName)) { return $false }
    $h = $HostName.ToLowerInvariant()
    foreach ($r in $script:ExpectedRegistry) {
        if ($h -eq ([string]$r).ToLowerInvariant()) { return $true }
    }
    return $false
}

function Get-RelPath {
    param([string]$FullPath)
    if ($FullPath.StartsWith($script:RepoFull, [System.StringComparison]::OrdinalIgnoreCase)) {
        return $FullPath.Substring($script:RepoFull.Length).TrimStart([char[]]@('\', '/'))
    }
    return $FullPath
}

function Get-LocationFile {
    param([string]$Location)
    if ($Location -match '^([^:]+):\d+') { return $Matches[1] }
    if ($Location -match '^(.+?)\s\[') { return $Matches[1] }
    return $Location
}

function Add-Finding {
    param(
        [Parameter(Mandatory = $true)][string]$Rule,
        [Parameter(Mandatory = $true)][ValidateSet("Critical", "High", "Medium", "Low", "Info")][string]$Severity,
        [Parameter(Mandatory = $true)][string]$Location,
        [Parameter(Mandatory = $true)][string]$Evidence,
        [ValidateSet("confirmed", "suspected", "not-checked")][string]$Class = "confirmed"
    )
    $script:Findings.Add([pscustomobject]@{
        rule     = $Rule
        severity = $Severity
        location = $Location
        evidence = $Evidence
        class    = $Class
    })
}

function Clean-Cell {
    param([string]$Text)
    if ($null -eq $Text) { return "none" }
    $t = $Text -replace '\r?\n', ' '
    $t = $t -replace '\|', '&#124;'
    $t = $t.Trim()
    if ($t.Length -eq 0) { return "none" }
    if ($t.Length -gt 400) { return $t.Substring(0, 397) + "..." }
    return $t
}

function Get-FirstTokens {
    param($Items, [int]$Count = 5)
    $arr = @($Items)
    if ($arr.Count -eq 0) { return "none" }
    $take = $arr | Select-Object -First $Count
    $text = ($take -join "; ")
    if ($arr.Count -gt $Count) { $text = "$text (+$($arr.Count - $Count) more)" }
    return $text
}

# ---------------------------------------------------------------------------
# Inventory
# ---------------------------------------------------------------------------

function Get-RepoFiles {
    $excludeRx = '(?i)[\\/](\.git|node_modules|vendor|dist|build|coverage|\.venv|venv|__pycache__|\.next|target|obj|bin|\.work|\.terraform|\.gradle|\.idea|\.vs)([\\/]|$)'
    # The exclusion is matched against the path RELATIVE to the repo root, never the absolute path.
    # Matching the absolute path skips the whole repository when it merely LIVES inside a directory
    # named node_modules (an installed plugin, a checkout under a workspace) and reports
    # "no readable files" on a tree that is perfectly scannable.
    $rootLen = $script:RepoFull.TrimEnd('\', '/').Length + 1
    $all = @(Get-ChildItem -LiteralPath $script:RepoFull -Recurse -File -Force -ErrorAction SilentlyContinue |
        Where-Object {
            $rel = if ($_.FullName.Length -ge $rootLen) { $_.FullName.Substring($rootLen) } else { $_.FullName }
            ('\' + $rel) -notmatch $excludeRx
        })
    if ($all.Count -gt $MaxFiles) {
        Write-Usage "repository has more than $MaxFiles readable files; raise -MaxFiles deliberately rather than scanning blind"
    }
    return $all
}

function Test-IsGitRepo {
    return (Test-Path -LiteralPath (Join-Path $script:RepoFull ".git"))
}

function Test-GitIgnoredPath {
    param([string]$RelPath)
    if (-not $script:GitAvailable) { return $false }
    try {
        $null = & $script:GitExe -C $script:RepoFull check-ignore -q -- $RelPath 2>$null
        return ($LASTEXITCODE -eq 0)
    } catch {
        return $false
    }
}

# ---------------------------------------------------------------------------
# npm / manifest / lockfile
# ---------------------------------------------------------------------------

function Get-NpmDependencyEntries {
    param($Package)
    $result = New-Object System.Collections.Generic.List[object]
    foreach ($block in @("dependencies", "devDependencies", "optionalDependencies")) {
        $depBlock = Get-Prop $Package $block
        if ($null -eq $depBlock) { continue }
        foreach ($prop in $depBlock.PSObject.Properties) {
            $result.Add([pscustomobject]@{ name = $prop.Name; spec = [string]$prop.Value; block = $block })
        }
    }
    return $result
}

function Get-SpecClass {
    param([string]$Spec)
    $s = ([string]$Spec).Trim()
    if ($s.Length -eq 0) { return "untethered" }
    if ($s -match '^(?i)workspace:') { return "workspace" }
    if ($s -match '^(?i)(file|link):' -or $s -match '^(\.\.?/|/)') { return "local" }
    if ($s -match '^(?i)git(\+|:)') { return "git" }
    if ($s -match '^(?i)(github|gitlab|bitbucket):') { return "git" }
    if ($s -match '^(?i)http://') { return "cleartext" }
    if ($s -match '^(?i)https://') { return "url" }
    if ($s -match '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+(#.*)?$') { return "shorthand" }
    if ($s -match '^(?i)(\*|latest|x)$' -or $s -match '^>=') { return "untethered" }
    return "range"
}

function Invoke-NpmManifests {
    param($Files)
    $manifests = @($Files | Where-Object { $_.Name -eq "package.json" })
    $lockNames = @("package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb")
    $lockFiles = @($Files | Where-Object { $lockNames -contains $_.Name })
    $hasLock = ($lockFiles.Count -gt 0)

    foreach ($m in $manifests) {
        $rel = Get-RelPath $m.FullName
        try {
            $pkg = Read-JsonFile $m.FullName
        } catch {
            Add-Finding -Rule "SCA-MANIFEST-INVALID" -Severity "High" -Location $rel -Evidence "package.json is not parseable JSON: $($_.Exception.Message)"
            continue
        }
        $deps = Get-NpmDependencyEntries $pkg
        $prodCount = 0
        $prodBlock = Get-Prop $pkg "dependencies"
        if ($null -ne $prodBlock) { $prodCount = @($prodBlock.PSObject.Properties).Count }

        $untethered = New-Object System.Collections.Generic.List[string]
        $nonRegistry = New-Object System.Collections.Generic.List[string]
        $cleartext = New-Object System.Collections.Generic.List[string]
        $local = New-Object System.Collections.Generic.List[string]

        foreach ($dep in $deps) {
            $class = Get-SpecClass $dep.spec
            $label = "$($dep.name)@$($dep.spec) [$($dep.block)]"
            switch ($class) {
                "untethered" { $untethered.Add($label) }
                "git" { $nonRegistry.Add($label) }
                "url" { $nonRegistry.Add($label) }
                "shorthand" { $nonRegistry.Add($label) }
                "cleartext" { $cleartext.Add($label) }
                "local" { $local.Add($label) }
            }
        }
        if ($untethered.Count -gt 0) {
            Add-Finding -Rule "SCA-RANGE-UNTETHERED" -Severity "High" -Location $rel `
                -Evidence ("range(s) that resolve to whatever is newest: " + (Get-FirstTokens $untethered))
        }
        if ($nonRegistry.Count -gt 0) {
            Add-Finding -Rule "SCA-NONREGISTRY" -Severity "High" -Location $rel `
                -Evidence ("non-registry source(s): " + (Get-FirstTokens $nonRegistry))
        }
        if ($cleartext.Count -gt 0) {
            Add-Finding -Rule "SCA-NONREGISTRY-CLEARTEXT" -Severity "Critical" -Location $rel `
                -Evidence ("cleartext http source(s): " + (Get-FirstTokens $cleartext))
        }
        if ($local.Count -gt 0) {
            Add-Finding -Rule "SCA-LOCAL-SOURCE" -Severity "Medium" -Location $rel `
                -Evidence ("path/link source(s) with no registry provenance: " + (Get-FirstTokens $local))
        }
        if ($prodCount -gt 0 -and -not $hasLock) {
            Add-Finding -Rule "SCA-LOCK-MISSING" -Severity "High" -Location $rel `
                -Evidence "$prodCount production dependencies declared; no package-lock.json, npm-shrinkwrap.json, pnpm-lock.yaml, yarn.lock or bun.lockb in the repository"
        }
    }

    foreach ($lf in $lockFiles) {
        $rel = Get-RelPath $lf.FullName
        if (Test-GitIgnoredPath $rel) {
            Add-Finding -Rule "SCA-LOCK-IGNORED" -Severity "High" -Location $rel `
                -Evidence "git check-ignore accepts this lockfile, so it is not part of the reviewed tree: git check-ignore -q -- $rel"
        }
    }

    $gitignore = @($Files | Where-Object { $_.Name -eq ".gitignore" })
    foreach ($gi in $gitignore) {
        $rel = Get-RelPath $gi.FullName
        $lines = [System.IO.File]::ReadAllLines($gi.FullName)
        for ($i = 0; $i -lt $lines.Count; $i++) {
            $line = $lines[$i].Trim()
            if ($line.Length -eq 0 -or $line.StartsWith("#") -or $line.StartsWith("!")) { continue }
            if ($line -match '(?i)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|poetry\.lock|Pipfile\.lock|Cargo\.lock|go\.sum|composer\.lock)$' -or $line -eq "*.lock") {
                Add-Finding -Rule "SCA-LOCK-IGNORED" -Severity "High" -Location "${rel}:$($i + 1)" `
                    -Evidence "ignore rule '$line' excludes a lockfile from the reviewed tree"
            }
        }
    }

    foreach ($lf in @($Files | Where-Object { $_.Name -eq "package-lock.json" -or $_.Name -eq "npm-shrinkwrap.json" })) {
        Invoke-NpmLockfile $lf
    }
    foreach ($lf in @($Files | Where-Object { $_.Name -eq "pnpm-lock.yaml" })) {
        Invoke-PnpmLockfile $lf
    }
    foreach ($lf in @($Files | Where-Object { $_.Name -eq "yarn.lock" })) {
        Invoke-YarnLockfile $lf
    }
    foreach ($rc in @($Files | Where-Object { $_.Name -eq ".npmrc" })) {
        Invoke-Npmrc $rc
    }
}

function Invoke-NpmLockfile {
    param($File)
    $rel = Get-RelPath $File.FullName
    try {
        $lock = Read-JsonFile $File.FullName -TolerateEmptyKeys
    } catch {
        Add-Finding -Rule "SCA-MANIFEST-INVALID" -Severity "High" -Location $rel -Evidence "lockfile is not parseable JSON: $($_.Exception.Message)"
        return
    }
    $noIntegrity = New-Object System.Collections.Generic.List[string]
    $badHost = New-Object System.Collections.Generic.List[string]
    $installScripts = New-Object System.Collections.Generic.List[string]
    $nonRegistry = New-Object System.Collections.Generic.List[string]

    $packages = Get-Prop $lock "packages"
    if ($null -ne $packages) {
        foreach ($p in $packages.PSObject.Properties) {
            if ([string]::IsNullOrEmpty($p.Name) -or $p.Name -eq "__root__") { continue }
            $entry = $p.Value
            if ((Get-Prop $entry "link") -eq $true) { continue }
            $resolved = [string](Get-Prop $entry "resolved")
            $integrity = [string](Get-Prop $entry "integrity")
            if ([string]::IsNullOrEmpty($integrity) -and -not ($resolved -match '^(?i)(file|link):')) {
                $noIntegrity.Add($p.Name)
            }
            if ($resolved -match '^(?i)https?://') {
                $hostName = Get-UrlHost $resolved
                if (-not (Test-RegistryHost $hostName)) { $badHost.Add("$($p.Name) -> $hostName") }
            } elseif ($resolved -match '^(?i)(git\+|git:|github:)') {
                $nonRegistry.Add($p.Name)
            }
            if ((Get-Prop $entry "hasInstallScript") -eq $true) { $installScripts.Add($p.Name) }
        }
    } else {
        $legacy = Get-Prop $lock "dependencies"
        if ($null -ne $legacy) {
            $script:NpmV1Collections = @{
                NoIntegrity = $noIntegrity; BadHost = $badHost; Install = $installScripts; NonRegistry = $nonRegistry
            }
            Walk-NpmV1 $legacy
        }
    }

    if ($noIntegrity.Count -gt 0) {
        Add-Finding -Rule "SCA-LOCK-NO-INTEGRITY" -Severity "High" -Location "$rel [packages]" `
            -Evidence ("resolved entries without an integrity hash: " + (Get-FirstTokens $noIntegrity))
    }
    if ($badHost.Count -gt 0) {
        Add-Finding -Rule "SCA-REGISTRY-MISMATCH" -Severity "High" -Location "$rel [packages]" `
            -Evidence ("entries resolved from a registry that is not the expected one (" + ($script:ExpectedRegistry -join ", ") + "): " + (Get-FirstTokens $badHost))
    }
    if ($installScripts.Count -gt 0) {
        Add-Finding -Rule "SCA-INSTALL-SCRIPT" -Severity "Medium" -Location "$rel [packages]" `
            -Evidence ("dependencies that execute code at install time (hasInstallScript): " + (Get-FirstTokens $installScripts))
    }
    if ($nonRegistry.Count -gt 0) {
        Add-Finding -Rule "SCA-NONREGISTRY" -Severity "High" -Location "$rel [packages]" `
            -Evidence ("entries resolved from a git source: " + (Get-FirstTokens $nonRegistry))
    }
}

function Walk-NpmV1 {
    param($Deps)
    foreach ($p in $Deps.PSObject.Properties) {
        $entry = $p.Value
        $resolved = [string](Get-Prop $entry "resolved")
        $integrity = [string](Get-Prop $entry "integrity")
        if ([string]::IsNullOrEmpty($integrity) -and -not ($resolved -match '^(?i)(file|link):')) {
            $script:NpmV1Collections.NoIntegrity.Add($p.Name)
        }
        if ($resolved -match '^(?i)https?://') {
            $hostName = Get-UrlHost $resolved
            if (-not (Test-RegistryHost $hostName)) { $script:NpmV1Collections.BadHost.Add("$($p.Name) -> $hostName") }
        } elseif ($resolved -match '^(?i)(git\+|git:|github:)') {
            $script:NpmV1Collections.NonRegistry.Add($p.Name)
        }
        $nested = Get-Prop $entry "dependencies"
        if ($null -ne $nested) { Walk-NpmV1 $nested }
    }
}

function Invoke-PnpmLockfile {
    param($File)
    $rel = Get-RelPath $File.FullName
    $lines = [System.IO.File]::ReadAllLines($File.FullName)
    $noIntegrity = New-Object System.Collections.Generic.List[string]
    $nonRegistry = New-Object System.Collections.Generic.List[string]
    $installScripts = New-Object System.Collections.Generic.List[string]
    $inPackages = $false
    $currentKey = ""
    $currentHasIntegrity = $false
    $currentResolution = ""
    $currentRequiresBuild = $false

    $flush = {
        if ($currentKey.Length -eq 0) { return }
        if ($currentKey -match '^(?i)(file|link|https?|git|workspace)') { return }
        if ($currentResolution.Length -eq 0) { return }
        if (-not $currentHasIntegrity) { $noIntegrity.Add($currentKey) }
        if ($currentResolution -match '(?i)tarball:\s*(git\+|git:|http://|https://|github:)') {
            $nonRegistry.Add("$currentKey [$($currentResolution)]")
        }
        if ($currentRequiresBuild) { $installScripts.Add($currentKey) }
    }

    for ($i = 0; $i -lt $lines.Count; $i++) {
        $line = $lines[$i]
        if ($line -match '^packages:\s*$') { & $flush; $inPackages = $true; continue }
        if ($line -match '^[^\s]') { if ($inPackages) { & $flush; $inPackages = $false }; continue }
        if (-not $inPackages) { continue }
        if ($line -match '^  (\S.*?):\s*$') {
            & $flush
            $currentKey = $Matches[1].Trim([char[]]@("'", '"'))
            $currentHasIntegrity = $false
            $currentResolution = ""
            $currentRequiresBuild = $false
            continue
        }
        if ($line -match '^\s+resolution:\s*\{(.*)\}') {
            $currentResolution = $Matches[1]
            if ($currentResolution -match 'integrity:') { $currentHasIntegrity = $true }
        }
        if ($line -match '^\s+requiresBuild:\s*true') { $currentRequiresBuild = $true }
    }
    & $flush

    if ($noIntegrity.Count -gt 0) {
        Add-Finding -Rule "SCA-LOCK-NO-INTEGRITY" -Severity "High" -Location "$rel [packages]" `
            -Evidence ("resolved entries without an integrity hash: " + (Get-FirstTokens $noIntegrity))
    }
    if ($nonRegistry.Count -gt 0) {
        Add-Finding -Rule "SCA-NONREGISTRY" -Severity "High" -Location "$rel [packages]" `
            -Evidence ("entries resolved from git or a remote tarball: " + (Get-FirstTokens $nonRegistry))
    }
    if ($installScripts.Count -gt 0) {
        Add-Finding -Rule "SCA-INSTALL-SCRIPT" -Severity "Medium" -Location "$rel [packages]" `
            -Evidence ("dependencies with requiresBuild (install-time execution): " + (Get-FirstTokens $installScripts))
    }
}

function Invoke-YarnLockfile {
    param($File)
    $rel = Get-RelPath $File.FullName
    $lines = [System.IO.File]::ReadAllLines($File.FullName)
    $badHost = New-Object System.Collections.Generic.List[string]
    $nonRegistry = New-Object System.Collections.Generic.List[string]
    $entry = ""
    $resolved = ""

    $flush = {
        if ($entry.Length -eq 0 -or $resolved.Length -eq 0) { return }
        if ($resolved -match '^(?i)https?://') {
            $hostName = Get-UrlHost $resolved
            if (-not (Test-RegistryHost $hostName)) { $badHost.Add("$entry -> $hostName") }
        } elseif ($resolved -match '^(?i)(git\+|git:|github:|file:)') {
            $nonRegistry.Add("$entry [$(($resolved -split '#')[0])]")
        }
    }

    for ($i = 0; $i -lt $lines.Count; $i++) {
        $line = $lines[$i]
        if ($line -match '^\S.*:\s*$' -and -not $line.StartsWith("#")) {
            & $flush
            $entry = $line.TrimEnd([char[]]@(':'))
            $resolved = ""
            continue
        }
        if ($line -match '^\s+resolved\s+"([^"]+)"') { $resolved = $Matches[1] }
    }
    & $flush

    if ($badHost.Count -gt 0) {
        Add-Finding -Rule "SCA-REGISTRY-MISMATCH" -Severity "High" -Location "$rel [entries]" `
            -Evidence ("entries resolved from a registry that is not the expected one (" + ($script:ExpectedRegistry -join ", ") + "): " + (Get-FirstTokens $badHost))
    }
    if ($nonRegistry.Count -gt 0) {
        Add-Finding -Rule "SCA-NONREGISTRY" -Severity "High" -Location "$rel [entries]" `
            -Evidence ("entries resolved from git or a local file: " + (Get-FirstTokens $nonRegistry))
    }
}

function Invoke-Npmrc {
    param($File)
    $rel = Get-RelPath $File.FullName
    $lines = [System.IO.File]::ReadAllLines($File.FullName)
    for ($i = 0; $i -lt $lines.Count; $i++) {
        $line = $lines[$i].Trim()
        if ($line.StartsWith("#") -or $line.Length -eq 0) { continue }
        if ($line -match '^(?i)registry\s*=\s*(\S+)') {
            $hostName = Get-UrlHost $Matches[1]
            if (-not (Test-RegistryHost $hostName)) {
                Add-Finding -Rule "SCA-REGISTRY-MISMATCH" -Severity "High" -Location "${rel}:$($i + 1)" `
                    -Evidence "npm registry configured as '$hostName', not in expected set ($($script:ExpectedRegistry -join ', '))"
            }
        }
        if ($line -match '^(?i)strict-ssl\s*=\s*false') {
            Add-Finding -Rule "SCA-STRICTSSL-OFF" -Severity "High" -Location "${rel}:$($i + 1)" `
                -Evidence "strict-ssl=false disables TLS certificate verification for every package fetch"
        }
    }
}

# ---------------------------------------------------------------------------
# Python
# ---------------------------------------------------------------------------

function Invoke-Python {
    param($Files)
    $reqs = @($Files | Where-Object { $_.Name -match '^(?i)requirements.*\.txt$' })
    foreach ($f in $reqs) {
        $rel = Get-RelPath $f.FullName
        $lines = [System.IO.File]::ReadAllLines($f.FullName)
        $hasAnyHash = $false
        foreach ($l in $lines) { if ($l -match '--hash=') { $hasAnyHash = $true } }
        $unpinned = New-Object System.Collections.Generic.List[string]
        $nohash = New-Object System.Collections.Generic.List[string]
        $nonRegistry = New-Object System.Collections.Generic.List[string]
        $pinnedCount = 0

        for ($i = 0; $i -lt $lines.Count; $i++) {
            $line = $lines[$i].Trim()
            if ($line.Length -eq 0 -or $line.StartsWith("#")) { continue }
            if ($line -match '^(?i)(-r|--requirement|-c|--constraint)\s') { continue }
            if ($line -match '^(?i)(-e|--editable)\s') { $nonRegistry.Add("line $($i + 1): editable install"); continue }
            if ($line -match '^(?i)(--index-url|--extra-index-url|-i)\s+(\S+)') {
                $url = $Matches[2]
                if ($url -match '^(?i)http://') {
                    Add-Finding -Rule "SCA-NONREGISTRY-CLEARTEXT" -Severity "Critical" -Location "${rel}:$($i + 1)" `
                        -Evidence "package index over cleartext http: $url"
                } else {
                    $hostName = Get-UrlHost $url
                    if ($hostName -ne "pypi.org" -and $hostName -ne "files.pythonhosted.org" -and $hostName -ne "pypi.python.org") {
                        Add-Finding -Rule "SCA-PY-INDEX-MISMATCH" -Severity "Medium" -Location "${rel}:$($i + 1)" `
                            -Evidence "index host '$hostName' is not the public PyPI; a private mirror is a supply-chain decision that needs a recorded owner"
                    }
                }
                continue
            }
            $clean = ($line -split '\s+#')[0].Trim()
            if ($clean -match '\s@\s' -or $clean -match '^(?i)git\+') {
                $nonRegistry.Add("line $($i + 1): $clean")
                continue
            }
            if ($clean -match '==') {
                $pinnedCount++
                if ($hasAnyHash -and -not ($clean -match '--hash=')) { $nohash.Add("line $($i + 1): $(($clean -split '\s+--hash=')[0])") }
            } else {
                $unpinned.Add("line $($i + 1): $clean")
            }
        }
        if ($unpinned.Count -gt 0) {
            Add-Finding -Rule "SCA-PY-UNPINNED" -Severity "High" -Location $rel `
                -Evidence ("requirements without an exact == pin: " + (Get-FirstTokens $unpinned))
        }
        if ($nonRegistry.Count -gt 0) {
            Add-Finding -Rule "SCA-NONREGISTRY" -Severity "High" -Location $rel `
                -Evidence ("editable, direct-URL or VCS requirement(s): " + (Get-FirstTokens $nonRegistry))
        }
        if ($nohash.Count -gt 0) {
            Add-Finding -Rule "SCA-PY-NOHASH" -Severity "High" -Location $rel `
                -Evidence ("hash-enforced requirements file has pinned lines without --hash: " + (Get-FirstTokens $nohash))
        } elseif (-not $hasAnyHash -and $pinnedCount -gt 0) {
            Add-Finding -Rule "SCA-PY-UNHASHED" -Severity "Medium" -Location $rel `
                -Evidence "$pinnedCount pinned requirement(s) with no --hash values; installs are not content-addressed"
        }
    }

    $pyprojects = @($Files | Where-Object { $_.Name -eq "pyproject.toml" })
    foreach ($f in $pyprojects) {
        $rel = Get-RelPath $f.FullName
        $text = [System.IO.File]::ReadAllText($f.FullName, [System.Text.Encoding]::UTF8)
        $untethered = New-Object System.Collections.Generic.List[string]
        $nonRegistry = New-Object System.Collections.Generic.List[string]
        $lines = $text -split "`r?`n"
        for ($i = 0; $i -lt $lines.Count; $i++) {
            $line = $lines[$i].Trim()
            if ($line -match '.*["''](\*|>=.*)["''].*' -and $line -match '@|dependencies|=') {
                if ($line -match '^\s*[A-Za-z0-9_.-]+\s*=') {
                    if ($line -match '["'']\*["'']' -or $line -match '>=|~=') { $untethered.Add("line $($i + 1): $line") }
                }
            }
            if ($line -match '^\s*[A-Za-z0-9_.-]+\s*=\s*\{.*(git|path|url)\s*=' -or $line -match '["''][^"'']+\s@\s') {
                $nonRegistry.Add("line $($i + 1): $line")
            }
            if ($line -match '(?i)(git\+|https?://|path\s*=)' -and $line -match '=') {
                if ($line -match '(?i)git\+|https?://') { $nonRegistry.Add("line $($i + 1): $line") }
            }
        }
        if ($untethered.Count -gt 0) {
            Add-Finding -Rule "SCA-RANGE-UNTETHERED" -Severity "High" -Location $rel `
                -Evidence ("declared range(s) with no lower bound or wildcard: " + (Get-FirstTokens $untethered))
        }
        if ($nonRegistry.Count -gt 0) {
            Add-Finding -Rule "SCA-NONREGISTRY" -Severity "High" -Location $rel `
                -Evidence ("direct URL, VCS or path dependency: " + (Get-FirstTokens $nonRegistry))
        }
        $pyLocks = @($Files | Where-Object { @("poetry.lock", "pdm.lock", "uv.lock", "requirements.txt") -contains $_.Name })
        if ($pyLocks.Count -eq 0 -and ($text -match '(?m)^\s*dependencies\s*=' -or $text -match '(?m)^\[tool\.poetry\.dependencies\]')) {
            Add-Finding -Rule "SCA-PY-UNLOCKED" -Severity "Medium" -Location $rel `
                -Evidence "declared Python dependencies with no poetry.lock, pdm.lock, uv.lock or requirements.txt in the repository"
        }
    }
}

# ---------------------------------------------------------------------------
# Go / Rust / Composer
# ---------------------------------------------------------------------------

function Invoke-Go {
    param($Files)
    $gomods = @($Files | Where-Object { $_.Name -eq "go.mod" })
    $gosums = @($Files | Where-Object { $_.Name -eq "go.sum" })
    foreach ($f in $gomods) {
        $rel = Get-RelPath $f.FullName
        $lines = [System.IO.File]::ReadAllLines($f.FullName)
        $requires = 0
        foreach ($l in $lines) {
            if ($l -match '^\s*require\s+[a-zA-Z0-9.]') { $requires++ }
            if ($l -match '^\s+[a-zA-Z0-9.\-]+\.[a-zA-Z0-9.\-]+/[^\s]+\s+v[0-9]') { $requires++ }
        }
        if ($requires -gt 0 -and $gosums.Count -eq 0) {
            Add-Finding -Rule "SCA-LOCK-MISSING" -Severity "High" -Location $rel `
                -Evidence "$requires required module(s) with no go.sum in the repository"
        }
        for ($i = 0; $i -lt $lines.Count; $i++) {
            $line = $lines[$i].Trim()
            if ($line -match '^(?i)replace\s+\S+\s*=>\s*(\S+)') {
                $target = $Matches[1]
                if ($target -match '^(?i)http://') {
                    Add-Finding -Rule "SCA-NONREGISTRY-CLEARTEXT" -Severity "Critical" -Location "${rel}:$($i + 1)" `
                        -Evidence "replace directive resolves over cleartext http: $target"
                } elseif ($target -match '^(?i)(git\+|git:|github:|https://)') {
                    Add-Finding -Rule "SCA-NONREGISTRY" -Severity "High" -Location "${rel}:$($i + 1)" `
                        -Evidence "replace directive resolves outside the module proxy: $target"
                } elseif ($target -match '^(\.\.?/|/)') {
                    Add-Finding -Rule "SCA-LOCAL-SOURCE" -Severity "Medium" -Location "${rel}:$($i + 1)" `
                        -Evidence "replace directive points at a local path: $target"
                }
            }
        }
    }
}

function Invoke-Rust {
    param($Files)
    $cargos = @($Files | Where-Object { $_.Name -eq "Cargo.toml" })
    $cargoLocks = @($Files | Where-Object { $_.Name -eq "Cargo.lock" })
    foreach ($f in $cargos) {
        $rel = Get-RelPath $f.FullName
        $lines = [System.IO.File]::ReadAllLines($f.FullName)
        for ($i = 0; $i -lt $lines.Count; $i++) {
            $line = $lines[$i].Trim()
            if ($line -match '^(?i)git\s*=\s*"http://') {
                Add-Finding -Rule "SCA-NONREGISTRY-CLEARTEXT" -Severity "Critical" -Location "${rel}:$($i + 1)" `
                    -Evidence "crate fetched over cleartext http"
            } elseif ($line -match '^(?i)git\s*=\s*"(.*)"') {
                Add-Finding -Rule "SCA-NONREGISTRY" -Severity "High" -Location "${rel}:$($i + 1)" `
                    -Evidence "crate dependency resolved from git instead of a registry"
            } elseif ($line -match '^(?i)path\s*=\s*"') {
                Add-Finding -Rule "SCA-LOCAL-SOURCE" -Severity "Medium" -Location "${rel}:$($i + 1)" `
                    -Evidence "crate dependency resolved from a local path"
            } elseif ($line -match '^[A-Za-z0-9_\-]+\s*=\s*"\*"') {
                Add-Finding -Rule "SCA-RANGE-UNTETHERED" -Severity "High" -Location "${rel}:$($i + 1)" `
                    -Evidence "crate dependency declared as a wildcard"
            }
        }
        if ($cargoLocks.Count -eq 0 -and $lines -match '(?m)^\s*\[dependencies\]') {
            Add-Finding -Rule "SCA-LOCK-MISSING" -Severity "Medium" -Location $rel `
                -Evidence "Cargo.toml declares dependencies with no Cargo.lock in the repository (correct for a published library, a finding for a deployed application)"
        }
    }
}

function Invoke-Composer {
    param($Files)
    $composers = @($Files | Where-Object { $_.Name -eq "composer.json" })
    $composerLocks = @($Files | Where-Object { $_.Name -eq "composer.lock" })
    foreach ($f in $composers) {
        $rel = Get-RelPath $f.FullName
        try { $composer = Read-JsonFile $f.FullName } catch {
            Add-Finding -Rule "SCA-MANIFEST-INVALID" -Severity "High" -Location $rel -Evidence "composer.json is not parseable JSON"
            continue
        }
        $untethered = New-Object System.Collections.Generic.List[string]
        foreach ($block in @("require", "require-dev")) {
            $deps = Get-Prop $composer $block
            if ($null -eq $deps) { continue }
            foreach ($p in $deps.PSObject.Properties) {
                $spec = [string]$p.Value
                if ($spec -eq "*" -or $spec -eq "dev-master" -or $spec -match '^(?i)dev-') { $untethered.Add("$($p.Name):$spec") }
            }
        }
        if ($untethered.Count -gt 0) {
            Add-Finding -Rule "SCA-RANGE-UNTETHERED" -Severity "High" -Location $rel `
                -Evidence ("unbounded or branch-tracking requirement(s): " + (Get-FirstTokens $untethered))
        }
        if ($composerLocks.Count -eq 0) {
            Add-Finding -Rule "SCA-LOCK-MISSING" -Severity "Medium" -Location $rel `
                -Evidence "composer.json present with no composer.lock; a deployed application ships the resolved set"
        }
    }
}

# ---------------------------------------------------------------------------
# GitHub Actions workflows
# ---------------------------------------------------------------------------

function Invoke-Workflows {
    param($Files)
    $wfs = @($Files | Where-Object { $_.FullName -match '[\\/]\.github[\\/]workflows[\\/][^\\/]+\.ya?ml$' })
    foreach ($f in $wfs) {
        $rel = Get-RelPath $f.FullName
        $text = [System.IO.File]::ReadAllText($f.FullName, [System.Text.Encoding]::UTF8)
        $lines = $text -split "`r?`n"

        for ($i = 0; $i -lt $lines.Count; $i++) {
            $line = $lines[$i]
            if ($line -match '^\s*(?:-\s+)?uses:\s*([^\s#]+)') {
                $use = $Matches[1].Trim([char[]]@("'", '"'))
                if ($use.StartsWith("./")) { continue }
                if ($use -match '^(?i)docker://') {
                    $image = $use.Substring(9)
                    if ($image -notmatch '@sha256:[0-9a-fA-F]{64}$') {
                        Add-Finding -Rule "SCA-IMAGE-NODIGEST" -Severity "Medium" -Location "${rel}:$($i + 1)" `
                            -Evidence "container action reference is not pinned by digest: $use"
                    }
                    continue
                }
                $at = $use.LastIndexOf("@")
                if ($at -lt 0) {
                    Add-Finding -Rule "SCA-ACTION-TAG" -Severity "High" -Location "${rel}:$($i + 1)" `
                        -Evidence "action reference has no commit ref at all: $use"
                    continue
                }
                $ref = $use.Substring($at + 1)
                if ($ref -notmatch '^[0-9a-fA-F]{40}$') {
                    Add-Finding -Rule "SCA-ACTION-TAG" -Severity "High" -Location "${rel}:$($i + 1)" `
                        -Evidence "action pinned to a mutable ref '$ref' instead of a 40-hex commit: $use"
                }
            }
        }

        $hasPrt = ($text -match '(?i)pull_request_target')
        if ($hasPrt) {
            Add-Finding -Rule "SCA-PRTARGET" -Severity "Medium" -Location $rel `
                -Evidence "pull_request_target trigger present; it runs in the base-repository context with secrets available"
            if ($text -match '(?i)github\.event\.pull_request\.head\.(sha|ref)' -or $text -match '(?i)ref:\s*\$\{\{\s*github\.event\.pull_request\.head') {
                Add-Finding -Rule "SCA-PRTARGET-HEAD" -Severity "Critical" -Location $rel `
                    -Evidence "pull_request_target workflow checks out the fork head ref; untrusted code runs with base-repository secrets and token"
            }
        }
        if ($text -match '(?i)workflow_run') {
            Add-Finding -Rule "SCA-WORKFLOW-RUN" -Severity "Medium" -Location $rel `
                -Evidence "workflow_run trigger present; a run from the base repo context is privileged and must not execute fork-controlled content"
        }

        $hasPermissions = ($text -match '(?m)^\s*permissions:\s*')
        if (-not $hasPermissions) {
            Add-Finding -Rule "SCA-PERM-ABSENT" -Severity "Medium" -Location $rel `
                -Evidence "no permissions: block; the job inherits the repository default token scope"
        } else {
            if ($text -match '(?m)^\s*permissions:\s*write-all\s*$') {
                Add-Finding -Rule "SCA-PERM-WRITEALL" -Severity "High" -Location $rel `
                    -Evidence "permissions: write-all grants every scope to the workflow token"
            }
            $wl = @()
            for ($i = 0; $i -lt $lines.Count; $i++) {
                if ($lines[$i] -match '^\s{2}([a-z-]+):\s*write\s*$') { $wl += "$($Matches[1]):write at line $($i + 1)" }
            }
            if ($wl.Count -gt 0) {
                Add-Finding -Rule "SCA-PERM-WRITE" -Severity "Medium" -Location $rel `
                    -Evidence ("workflow-level write scope(s): " + (Get-FirstTokens $wl))
            }
        }

        for ($i = 0; $i -lt $lines.Count; $i++) {
            $line = $lines[$i]
            if ($line -match '^\s*#' -or $line -notmatch '(?i)(npm|pnpm|yarn|pip|curl|wget)') { continue }
            $frozenOk = ($line -match '(?i)--frozen-lockfile|--immutable|--require-hashes')
            if ($line -match '(?i)npm\s+(install|i)(\s|$)' -and $line -notmatch '(?i)-g\b|--global' -and -not $frozenOk) {
                Add-Finding -Rule "SCA-CI-UNFROZEN" -Severity "High" -Location "${rel}:$($i + 1)" `
                    -Evidence "CI resolves dependencies with npm install instead of npm ci: $($line.Trim())"
            }
            if ($line -match '(?i)pnpm\s+(install|i)(\s|$)' -and -not $frozenOk) {
                Add-Finding -Rule "SCA-CI-UNFROZEN" -Severity "High" -Location "${rel}:$($i + 1)" `
                    -Evidence "CI resolves dependencies without --frozen-lockfile: $($line.Trim())"
            }
            if ($line.TrimEnd() -match '(?i)\byarn(\.cmd)?(\s+install)?(\s+--?\S+)*\s*$' -and -not $frozenOk) {
                Add-Finding -Rule "SCA-CI-UNFROZEN" -Severity "High" -Location "${rel}:$($i + 1)" `
                    -Evidence "CI runs yarn install without --frozen-lockfile: $($line.Trim())"
            }
            if ($line -match '(?i)pip3?\s+install' -and $line -match '(?i)-r\s' -and -not $frozenOk) {
                Add-Finding -Rule "SCA-CI-UNFROZEN" -Severity "Medium" -Location "${rel}:$($i + 1)" `
                    -Evidence "CI installs Python requirements without hash enforcement or a frozen resolution: $($line.Trim())"
            }
            if ($line -match '(?i)(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba|z|k)?sh\b') {
                Add-Finding -Rule "SCA-REMOTE-SCRIPT" -Severity "Critical" -Location "${rel}:$($i + 1)" `
                    -Evidence "build fetches a script over the network and pipes it into a shell with no checksum: $($line.Trim())"
            }
            if ($line -match '(?i)\bnpx\s+[^\s-]' -and $line -notmatch '(?i)npx\s+--no-install') {
                Add-Finding -Rule "SCA-ADHOC-EXEC" -Severity "Medium" -Location "${rel}:$($i + 1)" `
                    -Evidence "CI executes an unpinned package through npx: $($line.Trim())"
            }
        }
    }
}

# ---------------------------------------------------------------------------
# Containers / hidden code
# ---------------------------------------------------------------------------

function Invoke-Dockerfiles {
    param($Files)
    $dockerfiles = @($Files | Where-Object { $_.Name -eq "Dockerfile" -or $_.Name -match '^(?i)Dockerfile\.' -or $_.Name -match '\.dockerfile$' })
    foreach ($f in $dockerfiles) {
        $rel = Get-RelPath $f.FullName
        $lines = [System.IO.File]::ReadAllLines($f.FullName)
        for ($i = 0; $i -lt $lines.Count; $i++) {
            $line = $lines[$i].Trim()
            if ($line -match '^(?i)FROM\s+(.+)$') {
                $rest = $Matches[1].Trim()
                $tokens = $rest -split '\s+'
                foreach ($tok in $tokens) {
                    if ($tok.StartsWith("--") -or $tok -eq "AS" -or $tok -eq "as") { continue }
                    $image = $tok
                    break
                }
                if ([string]::IsNullOrEmpty($image)) { continue }
                if ($image -eq "scratch" -or $image.StartsWith("$")) { continue }
                if ($image -match '@sha256:[0-9a-fA-F]{64}$') { continue }
                $lastSlash = $image.LastIndexOf("/")
                $lastColon = $image.LastIndexOf(":")
                if ($image -match ':latest$' -or $lastColon -lt $lastSlash) {
                    Add-Finding -Rule "SCA-IMAGE-FLOAT" -Severity "High" -Location "${rel}:$($i + 1)" `
                        -Evidence "base image tracks a floating tag (implicit or explicit latest): $image"
                } else {
                    Add-Finding -Rule "SCA-IMAGE-NODIGEST" -Severity "Medium" -Location "${rel}:$($i + 1)" `
                        -Evidence "base image tag is mutable and not pinned by digest: $image"
                }
            }
            if ($line -match '^(?i)ADD\s+https?://' -and $line -notmatch '--checksum=') {
                Add-Finding -Rule "SCA-REMOTE-ADD" -Severity "High" -Location "${rel}:$($i + 1)" `
                    -Evidence "ADD fetches a remote URL with no checksum: $line"
            }
        }
    }

    foreach ($f in @($Files | Where-Object { $_.Name -eq ".gitmodules" })) {
        $rel = Get-RelPath $f.FullName
        $lines = [System.IO.File]::ReadAllLines($f.FullName)
        for ($i = 0; $i -lt $lines.Count; $i++) {
            if ($lines[$i] -match '^\s*url\s*=\s*(?i)http://') {
                Add-Finding -Rule "SCA-NONREGISTRY-CLEARTEXT" -Severity "Critical" -Location "${rel}:$($i + 1)" `
                    -Evidence "submodule is fetched over cleartext http"
            }
        }
    }
}

function Invoke-VendoredCheck {
    foreach ($dirName in @("vendor", "third_party", "third-party")) {
        $dir = Join-Path $script:RepoFull $dirName
        if (-not (Test-Path -LiteralPath $dir)) { continue }
        $first = $null
        try {
            $enumerator = [System.IO.Directory]::EnumerateFiles($dir, "*", [System.IO.SearchOption]::AllDirectories).GetEnumerator()
            if ($enumerator.MoveNext()) { $first = $enumerator.Current }
        } catch { $first = $null }
        if ($null -ne $first) {
            Add-Finding -Rule "SCA-VENDORED" -Severity "Medium" -Location "$dirName/" `
                -Evidence "vendored dependency tree is committed; its upstream version and update path must be recorded per release"
        }
    }

    if ($script:GitAvailable -and (Test-IsGitRepo)) {
        try {
            $tracked = @(& $script:GitExe -C $script:RepoFull ls-files -- "node_modules" 2>$null | Select-Object -First 1)
            if ($tracked.Count -gt 0 -and $tracked[0]) {
                Add-Finding -Rule "SCA-VENDORED" -Severity "Medium" -Location "node_modules/" `
                    -Evidence "node_modules is tracked by git; installed code is shipped without a lockfile review surface"
            }
        } catch { }
    }
}

# ---------------------------------------------------------------------------
# Scan orchestration and report
# ---------------------------------------------------------------------------

function Invoke-Scan {
    if ([string]::IsNullOrWhiteSpace($RepoPath)) { Write-Usage "RepoPath is required in scan mode" }
    if ([string]::IsNullOrWhiteSpace($OutDir)) { Write-Usage "OutDir is required in scan mode: the findings artefact needs one owner-chosen home" }

    $resolved = Resolve-Path -LiteralPath $RepoPath -ErrorAction SilentlyContinue
    if ($null -eq $resolved) { Write-Usage "RepoPath not found: $RepoPath" }
    $script:RepoFull = $resolved.ProviderPath.TrimEnd([char[]]@('\', '/'))
    $script:ExpectedRegistry = @($ExpectedRegistry | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })

    $script:GitExe = $null
    $script:GitAvailable = $false
    $gitCmd = Get-Command git -ErrorAction SilentlyContinue
    if ($null -ne $gitCmd) { $script:GitExe = $gitCmd.Source; $script:GitAvailable = $true }

    $script:Files = Get-RepoFiles
    if ($script:Files.Count -eq 0) { Write-Usage "no readable files under $script:RepoFull" }

    Invoke-NpmManifests $script:Files
    Invoke-Python $script:Files
    Invoke-Go $script:Files
    Invoke-Rust $script:Files
    Invoke-Composer $script:Files
    Invoke-Workflows $script:Files
    Invoke-Dockerfiles $script:Files
    Invoke-VendoredCheck

    $sorted = @($script:Findings | Sort-Object `
            @{ Expression = { $script:Rank[$_.severity] }; Descending = $true }, `
            @{ Expression = { $_.rule }; Descending = $false }, `
            @{ Expression = { $_.location }; Descending = $false })

    for ($i = 0; $i -lt $sorted.Count; $i++) {
        $id = "SC-{0:000}" -f ($i + 1)
        $sorted[$i] | Add-Member -NotePropertyName id -NotePropertyValue $id
    }

    $counts = @{ Critical = 0; High = 0; Medium = 0; Low = 0; Info = 0 }
    $maxRank = -1
    foreach ($f in $sorted) {
        $counts[$f.severity] = $counts[$f.severity] + 1
        if ($script:Rank[$f.severity] -gt $maxRank) { $maxRank = $script:Rank[$f.severity] }
    }
    $thresholdRank = $script:Rank[$FailOn]
    $gateFailed = ($maxRank -ge $thresholdRank -and $thresholdRank -ge 0)
    $gateResult = "PASS"
    if ($gateFailed) { $gateResult = "FAIL" }

    if (-not (Test-Path -LiteralPath $OutDir)) {
        $null = New-Item -ItemType Directory -Path $OutDir -Force
    }
    $outFull = (Resolve-Path -LiteralPath $OutDir).ProviderPath
    $mdPath = Join-Path $outFull "supply-chain-findings.md"
    $jsonPath = Join-Path $outFull "supply-chain-findings.json"
    $generated = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")

    $sb = New-Object System.Text.StringBuilder
    $null = $sb.AppendLine("# Supply Chain Findings")
    $null = $sb.AppendLine("")
    $null = $sb.AppendLine("Repo: $script:RepoFull")
    $null = $sb.AppendLine("")
    $null = $sb.AppendLine("Generated: $generated")
    $null = $sb.AppendLine("")
    $null = $sb.AppendLine("Scanner: $script:Skill / scan-supply-chain.ps1 $script:Version")
    $null = $sb.AppendLine("")
    $null = $sb.AppendLine("Expected registries: $($script:ExpectedRegistry -join ', ')")
    $null = $sb.AppendLine("")
    $null = $sb.AppendLine("Files scanned: $($script:Files.Count)")
    $null = $sb.AppendLine("")
    $null = $sb.AppendLine("Findings: $($sorted.Count) (Critical $($counts['Critical']) / High $($counts['High']) / Medium $($counts['Medium']) / Low $($counts['Low']) / Info $($counts['Info']))")
    $null = $sb.AppendLine("")
    $null = $sb.AppendLine("Gate: FailOn=$FailOn -> $gateResult")
    $null = $sb.AppendLine("")
    $null = $sb.AppendLine("## Findings")
    $null = $sb.AppendLine("")
    $null = $sb.AppendLine("| ID | Rule | Severity | Location | Evidence | Class | Disposition | Owner | Expiry | Note |")
    $null = $sb.AppendLine("|---|---|---|---|---|---|---|---|---|---|")
    if ($sorted.Count -eq 0) {
        $null = $sb.AppendLine("")
        $null = $sb.AppendLine("No findings.")
    } else {
        foreach ($f in $sorted) {
            $cells = @(
                $f.id,
                (Clean-Cell $f.rule),
                $f.severity,
                (Clean-Cell $f.location),
                (Clean-Cell $f.evidence),
                $f.class,
                "TODO",
                "TODO",
                "TODO",
                "TODO"
            )
            $null = $sb.AppendLine("| " + ($cells -join " | ") + " |")
        }
    }
    $null = $sb.AppendLine("")
    $null = $sb.AppendLine("## How to complete this artefact")
    $null = $sb.AppendLine("")
    $null = $sb.AppendLine("1. Set Disposition to fix | accept | not-applicable on every row; TODO fails verification.")
    $null = $sb.AppendLine("2. Every row carries an Owner. A finding whose owner is unknown is not dispositioned.")
    $null = $sb.AppendLine("3. accept requires an Expiry (YYYY-MM-DD) after today and a Note naming the compensating control.")
    $null = $sb.AppendLine("4. fix requires a Note and a later scan passed with -RescanJson; the verifier proves the rule is gone from that file.")
    $null = $sb.AppendLine("5. not-applicable requires a Note explaining why the location does not apply to this repository.")
    $null = $sb.AppendLine("")
    $null = $sb.AppendLine("Verify with: scan-supply-chain.ps1 -VerifyFindings <this file> -RescanJson <later scan json>")
    $null = $sb.AppendLine("")
    [System.IO.File]::WriteAllText($mdPath, $sb.ToString(), $script:Utf8)

    $payload = [pscustomobject]@{
        scanner          = "scan-supply-chain.ps1"
        skill            = $script:Skill
        version          = $script:Version
        repo             = $script:RepoFull
        generatedUtc     = $generated
        expectedRegistry = $script:ExpectedRegistry
        filesScanned     = $script:Files.Count
        failOn           = $FailOn
        gate             = [pscustomobject]@{ threshold = $FailOn; highest = $maxRank; result = $gateResult }
        counts           = $counts
        findings         = $sorted
    }
    $json = $payload | ConvertTo-Json -Depth 8
    [System.IO.File]::WriteAllText($jsonPath, $json, $script:Utf8)

    Write-Host "scanned $($script:Files.Count) files; findings: $($sorted.Count) (Critical $($counts['Critical']), High $($counts['High']), Medium $($counts['Medium']), Low $($counts['Low']))"
    Write-Host "gate: FailOn=$FailOn -> $gateResult"
    Write-Host "findings: $mdPath"
    Write-Host "json:     $jsonPath"

    if ($gateFailed) { exit 1 }
    exit 0
}

# ---------------------------------------------------------------------------
# Verify mode
# ---------------------------------------------------------------------------

function Split-TableRow {
    param([string]$Line)
    $raw = $Line.Split('|')
    $cells = New-Object System.Collections.Generic.List[string]
    for ($i = 1; $i -lt ($raw.Count - 1); $i++) { $cells.Add($raw[$i].Trim()) }
    return , $cells.ToArray()
}

function Invoke-Verify {
    if (-not (Test-Path -LiteralPath $VerifyFindings)) { Write-Usage "VerifyFindings not found: $VerifyFindings" }

    $failures = New-Object System.Collections.Generic.List[string]
    $lines = [System.IO.File]::ReadAllLines($VerifyFindings)
    $hasHeader = $false
    $zeroFindings = $false
    $rows = New-Object System.Collections.Generic.List[object]

    foreach ($line in $lines) {
        if ($line -match '^\|\s*ID\s*\|\s*Rule\s*\|') { $hasHeader = $true; continue }
        if ($line -match '^No findings\.\s*$') { $zeroFindings = $true; continue }
        if ($line -match '^\|\s*SC-\d{3}\s*\|') {
            $cells = Split-TableRow $line
            if ($cells.Count -ne 10) {
                $failures.Add("row has $($cells.Count) columns, expected 10: $line")
                continue
            }
            $rows.Add([pscustomobject]@{
                id          = $cells[0]
                rule        = $cells[1]
                severity    = $cells[2]
                location    = $cells[3]
                evidence    = $cells[4]
                class       = $cells[5]
                disposition = $cells[6]
                owner       = $cells[7]
                expiry      = $cells[8]
                note        = $cells[9]
            })
        }
    }

    if (-not $hasHeader) { $failures.Add("no findings table header found; this is not a scanner artefact") }
    if ($rows.Count -eq 0 -and -not $zeroFindings) { $failures.Add("no SC- rows and no 'No findings.' marker; the artefact is empty or truncated") }
    if ($zeroFindings -and $rows.Count -gt 0) { $failures.Add("artefact claims 'No findings.' and also lists rows") }

    $rescanKeys = @{}
    if (-not [string]::IsNullOrWhiteSpace($RescanJson)) {
        if (-not (Test-Path -LiteralPath $RescanJson)) { Write-Usage "RescanJson not found: $RescanJson" }
        try {
            $rj = Read-JsonFile $RescanJson
        } catch {
            Write-Usage "RescanJson is not parseable JSON: $($_.Exception.Message)"
        }
        foreach ($rf in @(Get-Prop $rj "findings")) {
            if ($null -eq $rf) { continue }
            $file = Get-LocationFile ([string](Get-Prop $rf "location"))
            $rescanKeys["$([string](Get-Prop $rf 'rule'))|$file"] = $true
        }
    }

    $validSeverity = @("Critical", "High", "Medium", "Low", "Info")
    $validClass = @("confirmed", "suspected", "not-checked")
    $validDisposition = @("fix", "accept", "not-applicable")
    $unprovenFix = 0
    $acceptCount = 0

    foreach ($row in $rows) {
        $tag = $row.id
        if ($row.rule.Length -eq 0) { $failures.Add("${tag}: empty Rule") }
        if ($validSeverity -notcontains $row.severity) { $failures.Add("${tag}: severity '$($row.severity)' is not one of $($validSeverity -join '/')") }
        if ($validClass -notcontains $row.class) { $failures.Add("${tag}: class '$($row.class)' is not one of $($validClass -join '/')") }
        if ($row.location.Length -eq 0) { $failures.Add("${tag}: empty Location") }
        if ($row.evidence.Length -eq 0 -or $row.evidence -eq "TODO") { $failures.Add("${tag}: empty Evidence") }
        if ($row.owner.Length -eq 0 -or $row.owner -eq "TODO") { $failures.Add("${tag}: Owner is unset") }
        if ($validDisposition -notcontains $row.disposition) {
            $failures.Add("${tag}: disposition '$($row.disposition)' is not one of fix/accept/not-applicable")
            continue
        }
        if ($row.note.Length -lt 20 -or $row.note -eq "TODO") {
            $failures.Add("${tag}: Note must justify the disposition (at least 20 characters)")
        }
        if ($row.disposition -eq "accept") {
            $acceptCount++
            $expiryOk = $false
            try {
                $parsed = [datetime]::ParseExact($row.expiry, "yyyy-MM-dd", [System.Globalization.CultureInfo]::InvariantCulture)
                $expiryOk = $true
                if ($parsed.Date -lt (Get-Date).Date) {
                    $failures.Add("${tag}: accepted risk expired on $($row.expiry)")
                }
            } catch { }
            if (-not $expiryOk) { $failures.Add("${tag}: accept requires Expiry as YYYY-MM-DD, got '$($row.expiry)'") }
        }
        if ($row.disposition -eq "fix") {
            if ([string]::IsNullOrWhiteSpace($RescanJson)) {
                $failures.Add("${tag}: fix is unproven without -RescanJson (a second scan showing the rule gone from that file)")
                $unprovenFix++
            } else {
                $file = Get-LocationFile $row.location
                $key = "$($row.rule)|$file"
                if ($rescanKeys.ContainsKey($key)) {
                    $failures.Add("${tag}: rescan still reports $($row.rule) in $file, so the fix is not in place")
                }
            }
        }
    }

    if ($acceptCount -gt 0 -and [string]::IsNullOrWhiteSpace($ExceptionRegister)) {
        $failures.Add("$acceptCount accepted risk(s) recorded without -ExceptionRegister; an accept is only valid in the register")
    }

    if (-not [string]::IsNullOrWhiteSpace($ExceptionRegister)) {
        if (-not (Test-Path -LiteralPath $ExceptionRegister)) { Write-Usage "ExceptionRegister not found: $ExceptionRegister" }
        $regLines = [System.IO.File]::ReadAllLines($ExceptionRegister)
        $regRows = 0
        foreach ($line in $regLines) {
            if ($line -notmatch '^\|\s*EX-\d{3}\s*\|') { continue }
            $regRows++
            $cells = Split-TableRow $line
            if ($cells.Count -ne 8) { $failures.Add("exception register row has $($cells.Count) columns, expected 8: $line"); continue }
            if ($cells[5].Length -eq 0 -or $cells[5] -eq "TODO") { $failures.Add("$($cells[0]): exception Owner is unset") }
            if ($cells[4].Length -lt 20) { $failures.Add("$($cells[0]): compensating control is not described") }
            $expiryOk = $false
            try {
                $parsed = [datetime]::ParseExact($cells[6], "yyyy-MM-dd", [System.Globalization.CultureInfo]::InvariantCulture)
                $expiryOk = $true
                if ($parsed.Date -lt (Get-Date).Date) { $failures.Add("$($cells[0]): exception expired on $($cells[6])") }
            } catch { }
            if (-not $expiryOk) { $failures.Add("$($cells[0]): exception Expiry must be YYYY-MM-DD, got '$($cells[6])'") }
        }
        if ($regRows -eq 0 -and ($regLines -join "`n") -notmatch '(?m)^No exceptions\.\s*$') {
            $failures.Add("exception register has no EX- rows and no 'No exceptions.' marker")
        }
    }

    Write-Host "verified $($rows.Count) finding row(s), $unprovenFix unproven fix row(s)"
    if ($failures.Count -eq 0) {
        Write-Host "verification: PASS"
        exit 0
    }
    Write-Host "verification: FAIL ($($failures.Count) problem(s))"
    foreach ($f in $failures) { Write-Host "  - $f" }
    exit 1
}

# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

if ($Help) {
    Write-Host "senior-supply-chain-audit scanner $script:Version"
    Write-Host "Scan:   scan-supply-chain.ps1 -RepoPath <dir> -OutDir <dir> [-ExpectedRegistry host[,host]] [-FailOn High]"
    Write-Host "Verify: scan-supply-chain.ps1 -VerifyFindings <file.md> [-RescanJson <file.json>] [-ExceptionRegister <file.md>]"
    Write-Host "Exit:   0 pass, 1 gate or verification failure, 2 usage error"
    exit 0
}

if (-not [string]::IsNullOrWhiteSpace($VerifyFindings)) {
    Invoke-Verify
} else {
    Invoke-Scan
}
