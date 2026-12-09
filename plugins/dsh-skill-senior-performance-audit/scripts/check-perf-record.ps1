# check-perf-record.ps1 - Windows/CI entry point for the Class B performance-record gate.
# Runs on Windows PowerShell 5.1 and PowerShell 7+ (no PS7-only syntax is used).
# The checker is check-perf-record.mjs; this wrapper exists so a PowerShell CI step or a
# pre-commit hook can call the gate without depending on how node is invoked, and so the
# exit code is propagated verbatim instead of being swallowed by the pipeline.
#
#   .\check-perf-record.ps1 -Record .work\<run>\out\perf-record.json -Stage claim
#
# exit 0 = usable at the requested stage - 1 = invalid - 2 = usage or I/O problem

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string] $Record,

    [ValidateSet('baseline', 'claim')]
    [string] $Stage = 'claim',

    [string] $Root
)

$checker = Join-Path $PSScriptRoot 'check-perf-record.mjs'
if (-not (Test-Path -LiteralPath $checker -PathType Leaf)) {
    Write-Host "GATE USAGE ERROR: checker not found at $checker"
    exit 2
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "GATE USAGE ERROR: node is not on PATH; the checker cannot run"
    exit 2
}

$nodeArgs = @($checker, $Record, "--stage=$Stage")
if ($Root) { $nodeArgs += "--root=$Root" }

& node @nodeArgs
exit $LASTEXITCODE
