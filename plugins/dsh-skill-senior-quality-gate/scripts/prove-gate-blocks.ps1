#Requires -Version 5.1
<#
.SYNOPSIS
    Feed a violation to a gate and report whether the gate actually rejected it.

.DESCRIPTION
    Phase 3 of senior-quality-gate, automated. It writes a deliberately bad file INSIDE the
    paths the gate lints, runs the gate's own command against it, records the real exit code
    and output, then deletes the probe in a finally block.

    Why the probe cannot go in the artifact sink: a linted file that sits outside the gate's
    configured paths is reported by the tool as ignored and the command exits 0, so the
    "proof" would certify a gate that never fires. The probe therefore lives in the source
    tree for the lifetime of one command and is removed in the same run.

    It refuses to write anywhere it was not pointed at:
      - TargetPath must resolve inside -Root
      - TargetPath must not already exist (never overwrite real source)
      - OutDir must be an existing directory

.OUTPUTS
    Exit 0  the gate rejected the probe (non-zero exit, and the output names the probe unless
            -AllowSilent is given).
    Exit 1  the gate did NOT reject the probe. The rule is not active, the path is excluded,
            or the severity is warn. Do not add another rule until this is fixed.
    Exit 2  setup refused, or the command could not be run. Nothing was proven either way.

.NOTES
    -Command is one string, and {probe} is replaced with the probe path relative to -Root.
    Call this script from a PowerShell session with & (that passes the string intact). If you
    must go through "powershell -File", inner double quotes are re-split by the argument
    parser, so either avoid them (eslint takes a bare path) or pass the whole command as a
    single-quoted string and escape the inner quotes twice.
    The probe is removed in a finally block. A probe left behind means the process was killed.

.EXAMPLE
    powershell -NoProfile -File scripts/prove-gate-blocks.ps1 `
        -Root C:\repo `
        -Command 'npx eslint {probe}' `
        -TargetPath 'src/__gate_probe.ts' `
        -BadInputText 'try { risky(); } catch (e) {}' `
        -OutDir C:\repo\.work\2026-12-10-gate\logs
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)] [string] $Root,
    [Parameter(Mandatory = $true)] [string] $Command,
    [Parameter(Mandatory = $true)] [string] $TargetPath,
    [Parameter(Mandatory = $true)] [string] $OutDir,
    [string] $BadInputText = '',
    [string] $BadInputFile = '',
    [switch] $AllowSilent,
    [switch] $KeepProbe
)

$ErrorActionPreference = 'Stop'

function Write-Note { param([string] $Text) Write-Output ("prove-gate: " + $Text) }

try {
    if (-not (Test-Path -LiteralPath $Root -PathType Container)) {
        Write-Note ("root not found: {0}" -f $Root); exit 2
    }
    $rootFull = (Resolve-Path -LiteralPath $Root).Path

    if (-not (Test-Path -LiteralPath $OutDir -PathType Container)) {
        Write-Note ("OutDir must be an existing directory (sink logs/): {0}" -f $OutDir); exit 2
    }
    $outFull = (Resolve-Path -LiteralPath $OutDir).Path

    # ---- resolve and vet the probe path ----------------------------------------------------
    $sep = [IO.Path]::DirectorySeparatorChar
    $targetFull = if ([IO.Path]::IsPathRooted($TargetPath)) { $TargetPath } else { Join-Path $rootFull $TargetPath }
    $targetFull = [IO.Path]::GetFullPath($targetFull)

    if (-not $targetFull.StartsWith($rootFull.TrimEnd('\', '/') + $sep, [StringComparison]::OrdinalIgnoreCase)) {
        Write-Note ("refused: probe target resolves outside -Root ({0})" -f $targetFull); exit 2
    }
    if (Test-Path -LiteralPath $targetFull) {
        Write-Note ("refused: probe target already exists, will not overwrite it ({0})" -f $targetFull); exit 2
    }

    $content = $BadInputText
    if ($BadInputFile -ne '') {
        if (-not (Test-Path -LiteralPath $BadInputFile -PathType Leaf)) {
            Write-Note ("refused: -BadInputFile not found: {0}" -f $BadInputFile); exit 2
        }
        $content = [IO.File]::ReadAllText($BadInputFile, [Text.Encoding]::UTF8)
    }
    if ($content.Trim() -eq '') {
        Write-Note 'refused: no bad input supplied (-BadInputText or -BadInputFile)'; exit 2
    }

    $targetDir = Split-Path -Parent $targetFull
    if (-not (Test-Path -LiteralPath $targetDir -PathType Container)) {
        Write-Note ("refused: probe directory does not exist ({0}) - point at a directory the gate already lints" -f $targetDir); exit 2
    }

    # ---- run the gate against the probe ----------------------------------------------------
    $stamp = [datetime]::Now.ToString('yyyyMMdd-HHmmss-fff')
    $probeSlug = (Split-Path -Leaf $targetFull) -replace '[^A-Za-z0-9._-]', '_'
    $logFile = Join-Path $outFull ("gate-proof-{0}-{1}.txt" -f $stamp, $probeSlug)
    $probeRel = $targetFull.Substring($rootFull.TrimEnd('\', '/').Length).TrimStart('\', '/') -replace '\\', '/'
    $cmdLine = $Command.Replace('{probe}', $probeRel)

    Write-Note ("probe:  {0}" -f $probeRel)
    Write-Note ("command: {0}" -f $cmdLine)

    [IO.File]::WriteAllText($targetFull, $content, (New-Object Text.UTF8Encoding($false)))

    $output = ''
    $exitCode = -1
    $cmdError = ''
    Push-Location $rootFull
    # Under $ErrorActionPreference = 'Stop', PowerShell 5.1 turns each redirected line of a
    # native program's stderr into a terminating error. A linter writes its findings to
    # stderr, so the preference has to be relaxed for the duration of the invocation.
    $previousEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        # cmd /c keeps arbitrary quoting predictable and returns the child's exit code.
        $output = [string] (& cmd.exe /d /c $cmdLine 2>&1 | Out-String)
        $exitCode = $LASTEXITCODE
    } catch {
        $cmdError = $_.Exception.Message
    } finally {
        $ErrorActionPreference = $previousEap
        Pop-Location
        if (-not $KeepProbe -and (Test-Path -LiteralPath $targetFull)) {
            Remove-Item -LiteralPath $targetFull -Force
            Write-Note ("probe removed: {0}" -f $probeRel)
        }
    }

    if ($cmdError -ne '') {
        Write-Note ("could not run the command: {0}" -f $cmdError); exit 2
    }

    $log = @(
        ("# gate proof {0}" -f $stamp),
        ("probe:    {0}" -f $probeRel),
        ("command:  {0}" -f $cmdLine),
        ("exitCode: {0}" -f $exitCode),
        ('--- output ---'),
        $output
    ) -join [Environment]::NewLine
    [IO.File]::WriteAllText($logFile, $log, (New-Object Text.UTF8Encoding($false)))

    Write-Note ("exit:   {0}" -f $exitCode)
    Write-Note ("log:    {0}" -f $logFile)

    $namesProbe = $output.ToLowerInvariant() -like ('*' + (Split-Path -Leaf $targetFull).ToLowerInvariant() + '*')

    if ($exitCode -ne 0 -and ($namesProbe -or $AllowSilent)) {
        if (-not $namesProbe) {
            Write-Note 'output never named the probe; accepted only because -AllowSilent was given'
        }
        Write-Note 'RESULT: BLOCKED - the gate rejected the probe'
        exit 0
    }

    if ($exitCode -eq 0) {
        Write-Note 'RESULT: NOT BLOCKED - the gate exited 0 on a known-bad file'
        Write-Note 'check: is the rule active, is the path excluded, is the severity warn?'
    } else {
        Write-Note ('RESULT: NOT BLOCKED - exit {0} but the output never names the probe, so the failure is not this probe' -f $exitCode)
    }
    exit 1
}
catch {
    Write-Note ("unexpected error: {0}" -f $_.Exception.Message)
    exit 2
}
