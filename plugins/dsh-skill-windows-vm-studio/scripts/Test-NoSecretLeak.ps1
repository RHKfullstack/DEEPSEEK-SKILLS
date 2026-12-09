<#
.SYNOPSIS
  Gate for the windows-vm-studio skill: proves the run's guest credential was never printed.

.DESCRIPTION
  "The password never appeared in a log" is a claim until something greps for it. This script reads the
  credential the run stored (one value, from a file the skill keeps under the sink), then scans every
  text artefact the run emitted for that literal value. A hit fails the gate.

  The credential's value is never printed. A hit is reported as file:line only, because the report
  itself is one of the files that could leak it.

  Exit 0  no file outside the credential store contains the value
  Exit 1  at least one file contains it
  Exit 2  the credential file is missing, empty, or too short to grep for

.PARAMETER CredentialFile
  The file that holds the guest password (for example <sink>\secrets\credential.txt). Only its first
  non-empty line is used. The file itself is always excluded from the scan.

.PARAMETER ScanRoot
  One or more directories to scan. Typically the run sink.

.PARAMETER ExcludePath
  Wildcard paths to skip (for example 'C:\out\*.png' or a directory of vendored logs).

.PARAMETER SelfTest
  Runs the shipped leak fixtures and asserts exit 0 / exit 1.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Test-NoSecretLeak.ps1 -CredentialFile .\.work\2026-12-10-win-studio\secrets\credential.txt -ScanRoot .\.work\2026-12-10-win-studio
#>
[CmdletBinding()]
param(
  [string]$CredentialFile,
  [string[]]$ScanRoot,
  [string[]]$ExcludePath = @(),
  [switch]$SelfTest
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

# A secret shorter than this cannot be distinguished from ordinary text; refuse instead of pretending.
$MinimumSecretLength = 8

$TextExtensions = @('.md', '.txt', '.log', '.json', '.jsonl', '.csv', '.yml', '.yaml', '.ps1', '.psm1',
                    '.js', '.mjs', '.ts', '.py', '.sh', '.bat', '.cmd', '.xml', '.ini', '.config', '.diff', '.patch')

function Read-CredentialValue {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $null }
  foreach ($line in (Get-Content -LiteralPath $Path -Encoding UTF8)) {
    if (-not [string]::IsNullOrWhiteSpace($line)) { return $line.Trim() }
  }
  return $null
}

function Test-IsExcluded {
  param([string]$FullPath, [string[]]$Patterns, [string]$CredentialPath)
  if ($CredentialPath -and ($FullPath -eq $CredentialPath)) { return $true }
  foreach ($p in $Patterns) {
    if ($p -and ($FullPath -like $p)) { return $true }
  }
  return $false
}

function Invoke-LeakScan {
  param([string]$Credential, [string[]]$Roots, [string[]]$Excludes, [string]$CredentialPath)

  $hits = New-Object System.Collections.ArrayList
  $scanned = 0

  foreach ($root in $Roots) {
    if (-not (Test-Path -LiteralPath $root)) { continue }
    $rootAbs = (Resolve-Path -LiteralPath $root).ProviderPath
    $files = @(Get-ChildItem -LiteralPath $rootAbs -Recurse -File -ErrorAction SilentlyContinue)
    foreach ($f in $files) {
      if (Test-IsExcluded -FullPath $f.FullName -Patterns $Excludes -CredentialPath $CredentialPath) { continue }
      $ext = $f.Extension.ToLower()
      if ($TextExtensions -notcontains $ext) { continue }
      $scanned++
      $lineNo = 0
      foreach ($line in (Get-Content -LiteralPath $f.FullName -Encoding UTF8 -ErrorAction SilentlyContinue)) {
        $lineNo++
        if ($line -and ($line.IndexOf($Credential) -ge 0)) { [void]$hits.Add(($f.FullName + ':' + $lineNo)) }
      }
    }
  }

  return @{ Hits = $hits; Scanned = $scanned }
}

if ($SelfTest) {
  $fixtures = Join-Path $PSScriptRoot 'fixtures\leak'
  if (-not (Test-Path -LiteralPath $fixtures)) {
    Write-Host "SELFTEST: FAIL  leak fixtures directory not found: $fixtures"
    exit 2
  }
  $cases = @(@{ Name = 'pass'; Expect = 0 }, @{ Name = 'fail'; Expect = 1 })
  $bad = 0
  foreach ($case in $cases) {
    $dir = Join-Path $fixtures $case.Name
    $cred = Join-Path $dir 'secrets\credential.txt'
    $value = Read-CredentialValue $cred
    if (-not $value -or $value.Length -lt $MinimumSecretLength) {
      Write-Host ("SELFTEST: case '" + $case.Name + "' has no usable credential file: " + $cred)
      $bad++
      continue
    }
    $credAbs = (Resolve-Path -LiteralPath $cred).ProviderPath
    $result = Invoke-LeakScan -Credential $value -Roots @($dir) -Excludes @() -CredentialPath $credAbs
    $actual = 0
    if ($result.Hits.Count -gt 0) { $actual = 1 }
    Write-Host ("--- case: " + $case.Name + "  scanned " + $result.Scanned + " text file(s)")
    foreach ($h in $result.Hits) { Write-Host ("  HIT   " + $h) }
    if ($actual -ne $case.Expect) {
      Write-Host ("  EXPECTED exit " + $case.Expect + ", GOT " + $actual + "  <-- fixture drifted")
      $bad++
    } else {
      Write-Host ("  exit " + $actual + " as expected")
    }
  }
  if ($bad -gt 0) { Write-Host ("SELFTEST: FAIL  " + $bad + " case(s) did not match"); exit 1 }
  Write-Host "SELFTEST: PASS  2/2 leak fixture exit codes matched"
  exit 0
}

if (-not $CredentialFile -or -not $ScanRoot) {
  Write-Host 'USAGE: Test-NoSecretLeak.ps1 -CredentialFile <file> -ScanRoot <dir> [-ScanRoot <dir2>] [-ExcludePath <wildcard>] [-SelfTest]'
  exit 2
}

$credential = Read-CredentialValue $CredentialFile
if (-not $credential) {
  Write-Host ("VERDICT: FAIL  credential file is missing or empty: " + $CredentialFile)
  exit 2
}
if ($credential.Length -lt $MinimumSecretLength) {
  Write-Host ("VERDICT: FAIL  credential is shorter than " + $MinimumSecretLength + " characters; a scan for it proves nothing")
  exit 2
}

$credentialAbs = (Resolve-Path -LiteralPath $CredentialFile).ProviderPath
$result = Invoke-LeakScan -Credential $credential -Roots $ScanRoot -Excludes $ExcludePath -CredentialPath $credentialAbs

foreach ($h in $result.Hits) { Write-Host ("  HIT   " + $h) }
Write-Host ""
if ($result.Hits.Count -gt 0) {
  Write-Host ("VERDICT: FAIL  the stored credential appears in " + $result.Hits.Count + " file(s); scanned " + $result.Scanned +
              ". Purge the copy, then have the owner rotate the credential.")
  exit 1
}
Write-Host ("VERDICT: PASS  no occurrence of the stored credential in " + $result.Scanned + " text file(s) under: " + ($ScanRoot -join '; '))
exit 0
