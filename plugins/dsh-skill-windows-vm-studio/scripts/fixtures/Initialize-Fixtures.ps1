<#
.SYNOPSIS
  Regenerates the gate fixtures under scripts\fixtures. Proof data, not production code.

.DESCRIPTION
  Each fixture is a complete, sink-shaped run directory with a capture-record.json and the artefacts
  the record names. One fixture must PASS the gate; each failing fixture must break exactly one rule so
  that the gate's failure can be attributed:

    pass                    every rule satisfied                              -> exit 0
    fail-missing-artifact   take.output names a file that does not exist       -> exit 1 (E005)
    fail-placeholder        commands still contain the skill's <vm> template   -> exit 1 (E003)
    fail-leaky-guest        clipboard is bidirectional                         -> exit 1 (E009)
    fail-secret-hit         secret_scan.hits is 3                              -> exit 1 (E010)
    leak\pass, leak\fail    fixtures for Test-NoSecretLeak.ps1

  No VM, no network, no VBoxManage run is needed: 640x360 stills are drawn locally.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\fixtures\Initialize-Fixtures.ps1
#>
[CmdletBinding()]
param()

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Drawing

$fixturesRoot = $PSScriptRoot
$runDirName   = '2026-12-10-gate-proof'
$fixtureNames = @('pass', 'pass-iso', 'fail-missing-artifact', 'fail-placeholder', 'fail-leaky-guest', 'fail-secret-hit')

function New-SolidPng {
  param([string]$Path, [int]$Width, [int]$Height, [int]$Red, [int]$Green, [int]$Blue)
  $dir = Split-Path -Parent $Path
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $bmp = New-Object System.Drawing.Bitmap($Width, $Height)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $color = [System.Drawing.Color]::FromArgb($Red, $Green, $Blue)
  $g.Clear($color)
  $g.Dispose()
  $bmp.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

function Write-TextFile {
  param([string]$Path, [string]$Content)
  $dir = Split-Path -Parent $Path
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  Set-Content -LiteralPath $Path -Value $Content -Encoding UTF8
}

$timelineEvents = @(
  @{ t = 0.0; kind = 'move'; x = 320; y = 180 },
  @{ t = 0.5; kind = 'move'; x = 300; y = 200 },
  @{ t = 1.0; kind = 'click'; x = 300; y = 200 },
  @{ t = 1.5; kind = 'move'; x = 310; y = 210 },
  @{ t = 2.0; kind = 'move'; x = 320; y = 220 },
  @{ t = 3.0; kind = 'click'; x = 320; y = 220 },
  @{ t = 3.5; kind = 'key'; key = 'c' },
  @{ t = 4.0; kind = 'key'; key = 'm' },
  @{ t = 5.0; kind = 'key'; key = 'Return' },
  @{ t = 6.0; kind = 'move'; x = 400; y = 260 },
  @{ t = 8.0; kind = 'move'; x = 420; y = 280 },
  @{ t = 9.5; kind = 'click'; x = 420; y = 280 }
)

$timelineLines = @()
foreach ($e in $timelineEvents) { $timelineLines += ($e | ConvertTo-Json -Compress) }
$timelineText = ($timelineLines -join "`r`n") + "`r`n"

$actions = @(
  @{ label = 'open-run-dialog'; at = 1.0 },
  @{ label = 'type-app-name';   at = 3.0 },
  @{ label = 'press-enter';     at = 5.0 }
)

$showVmInfo = @"
name="winstudio-01"
groups="/"
ostype="Windows11_64"
UUID="7f3c1a52-0000-4000-8000-000000000001"
CfgFile="C:\VMs\winstudio-01\winstudio-01.vbox"
memory=8192
cpus=8
firmware="efi"
tpm-type="2.0"
clipboard="disabled"
draganddrop="disabled"
nic1="nat"
sharedfolder0_hostpath="raw\exchange"
snapshot="equipped"
VMState="poweroff"
"@

$isoHeadBase = @"
HTTP/1.1 302 Moved Temporarily
Location: https://software-static.download.prss.microsoft.com/dbazure/26300.9457.260913-1737.26h2_ge_release_svc_refresh_CLIENTENTERPRISEEVAL_OEMRET_x64FRE_en-us.iso

HTTP/1.1 200 OK
Content-Length: 8225329152
Content-Type: application/octet-stream
Last-Modified: Thu, 17 Sep 2026 19:32:20 GMT
"@

$idleProbeCmd = 'Add-Type -TypeDefinition $IdleProbeSource; [IdleProbe]::IdleMs()'

$credentialValue = 'Fixture-Only-Passphrase-0042'

foreach ($name in $fixtureNames) {
  $fixtureRoot = Join-Path $fixturesRoot $name
  $runDir = Join-Path (Join-Path $fixtureRoot '.work') $runDirName
  if (Test-Path -LiteralPath $fixtureRoot) { Remove-Item -LiteralPath $fixtureRoot -Recurse -Force }
  $isoHead = $isoHeadBase

  New-Item -ItemType Directory -Force -Path (Join-Path $runDir 'raw\frames') | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $runDir 'secrets') | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $runDir 'raw\exchange') | Out-Null

  $outputName = 'take-001.png'
  if ($name -eq 'fail-missing-artifact') { $outputName = 'take-999.png' }

  New-SolidPng -Path (Join-Path $runDir 'raw\take-001.png') -Width 640 -Height 360 -Red 40 -Green 60 -Blue 90
  New-SolidPng -Path (Join-Path $runDir 'raw\frames\f-001.png') -Width 640 -Height 360 -Red 40 -Green 60 -Blue 90
  New-SolidPng -Path (Join-Path $runDir 'raw\frames\f-002.png') -Width 640 -Height 360 -Red 50 -Green 70 -Blue 100
  New-SolidPng -Path (Join-Path $runDir 'raw\frames\f-003.png') -Width 640 -Height 360 -Red 60 -Green 80 -Blue 110

  Write-TextFile -Path (Join-Path $runDir 'raw\timeline.jsonl') -Content $timelineText
  Write-TextFile -Path (Join-Path $runDir 'raw\showvminfo.txt') -Content $showVmInfo
  Write-TextFile -Path (Join-Path $runDir 'raw\iso-head.txt') -Content $isoHead
  Write-TextFile -Path (Join-Path $runDir 'secrets\credential.txt') -Content $credentialValue
  Write-TextFile -Path (Join-Path $runDir 'raw\exchange\README.txt') -Content 'Sink exchange folder for this run. Nothing else is shared with the guest.'

  $contentLength = 8225329152
  if ($name -eq 'pass-iso') {
    # A small stand-in ISO plus a probe that agrees with it, so the iso_path/iso_sha256 branch is exercised
    # and the length cross-check has something honest to compare.
    $isoBytes = New-Object 'byte[]' 4096
    for ($i = 0; $i -lt $isoBytes.Length; $i++) { $isoBytes[$i] = [byte](($i * 7) % 251) }
    [System.IO.File]::WriteAllBytes((Join-Path $runDir 'raw\win11-eval.iso'), $isoBytes)
    $contentLength = 4096
    $isoHead = "HTTP/1.1 200 OK`r`nContent-Length: 4096`r`nContent-Type: application/octet-stream`r`n"
    Write-TextFile -Path (Join-Path $runDir 'raw\iso-head.txt') -Content $isoHead
  }

  $takeHash = (Get-FileHash -LiteralPath (Join-Path $runDir 'raw\take-001.png') -Algorithm SHA256).Hash

  $clipboard = 'disabled'
  if ($name -eq 'fail-leaky-guest') { $clipboard = 'bidirectional' }

  $commands = @(
    "VBoxManage createvm --name winstudio-01 --ostype Windows11_64 --register",
    "VBoxManage storagectl winstudio-01 --name SATA --add=sata --controller=IntelAhci",
    "VBoxManage unattended install winstudio-01 --iso=C:\VMs\iso\win11.iso --user=studio --user-password-file=C:\VMs\iso\pw.txt --start-vm=headless"
  )
  if ($name -eq 'fail-placeholder') {
    $commands = @(
      "VBoxManage createvm --name <vm> --ostype Windows11_64 --register",
      "VBoxManage storagectl winstudio-01 --name SATA --add=sata --controller=IntelAhci"
    )
  }

  $hits = 0
  $hitsDetail = @()
  if ($name -eq 'fail-secret-hit') {
    $hits = 3
  }

  $record = [ordered]@{
    record_version = '1.0'
    take = [ordered]@{
      id               = 'take-001'
      scene            = 'gate-proof'
      kind             = 'stills'
      captured_at      = '2026-12-10T02:14:00+08:00'
      output           = "raw\$outputName"
      output_sha256    = $takeHash
      width            = 640
      height           = 360
      cursor_in_pixels = $false
      frames_verified  = 3
      frames_dir       = 'raw\frames'
      actions          = $actions
    }
    guest = [ordered]@{
      engine               = 'virtualbox'
      vm_name              = 'winstudio-01'
      vbox_version         = '7.2.20r175154'
      ostype               = 'Windows11_64'
      snapshot             = 'equipped'
      state_after          = 'poweroff'
      resolution           = '640x360'
      credential_ref       = 'secrets\credential.txt'
      showvminfo_capture   = 'raw\showvminfo.txt'
      laws = [ordered]@{
        clipboard       = [ordered]@{ value = $clipboard; cmd = 'VBoxManage showvminfo winstudio-01 --machinereadable | Select-String clipboard' }
        drag_and_drop   = [ordered]@{ value = 'disabled';  cmd = 'VBoxManage showvminfo winstudio-01 --machinereadable | Select-String draganddrop' }
        nic1            = [ordered]@{ value = 'nat';       cmd = 'VBoxManage showvminfo winstudio-01 --machinereadable | Select-String nic1' }
        shared_hostpaths = [ordered]@{ value = @('raw\exchange'); cmd = 'VBoxManage showvminfo winstudio-01 --machinereadable | Select-String sharedfolder' }
        snapshot        = [ordered]@{ value = 'equipped';  cmd = 'VBoxManage snapshot winstudio-01 list' }
      }
    }
    image = [ordered]@{
      source_url     = 'https://go.microsoft.com/fwlink/?linkid=2382600'
      verified_at    = '2026-12-09T18:00:36Z'
      content_length = $contentLength
      head_capture   = 'raw\iso-head.txt'
    }
    input_timeline = [ordered]@{
      path        = 'raw\timeline.jsonl'
      event_count = 12
      first_t     = 0.0
      last_t      = 9.5
    }
    secret_scan = [ordered]@{
      method        = 'per-frame read plus literal credential grep over the exchange folder'
      frames_scanned = 3
      hits          = $hits
      hits_detail   = $hitsDetail
      paths_scanned = @('raw\frames', 'raw\exchange')
    }
    host = [ordered]@{
      sink_root                  = '.'
      vm_home                    = 'C:\VMs\winstudio-01'
      interaction                = 'none'
      windows_restored           = @()
      files_written_outside_sink = 0
      idle_probe                 = [ordered]@{ cmd = $idleProbeCmd; output = 'idle_seconds: 43.9'; exit_code = 0 }
    }
    commands   = $commands
    unverified = @(@{ claim = 'the guest resolution after Guest Additions'; settle_cmd = 'Get-DisplayResolution (in guest)' })
  }

  if ($name -eq 'pass-iso') {
    $record.image['iso_path'] = 'raw\win11-eval.iso'
    $record.image['iso_sha256'] = (Get-FileHash -LiteralPath (Join-Path $runDir 'raw\win11-eval.iso') -Algorithm SHA256).Hash
  }

  $json = $record | ConvertTo-Json -Depth 12
  Set-Content -LiteralPath (Join-Path $runDir 'record.json') -Value $json -Encoding UTF8
  Write-Host ("built fixture: " + $fixtureRoot)
}

# --- leak-gate fixtures --------------------------------------------------------------------------
$leakRoot = Join-Path $fixturesRoot 'leak'
$leakCredential = 'Fixture-Only-Passphrase-0042'

$leakPassLogs = @(
  'run 2026-12-10T02:14:00+08:00',
  'guest booted headless, desktop reached',
  'ffmpeg capture started, draw_mouse 0',
  'credential loaded from secrets/credential.txt (value not printed)'
) -join "`r`n"

$leakFailLogs = @(
  'run 2026-12-10T02:14:00+08:00',
  'guest booted headless, desktop reached',
  ('unattended install completed with password ' + $leakCredential),
  'ffmpeg capture started, draw_mouse 0'
) -join "`r`n"

foreach ($variant in @('pass', 'fail')) {
  $dir = Join-Path $leakRoot $variant
  if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }
  Write-TextFile -Path (Join-Path $dir 'secrets\credential.txt') -Content $leakCredential
  $logs = $leakPassLogs
  if ($variant -eq 'fail') { $logs = $leakFailLogs }
  Write-TextFile -Path (Join-Path $dir 'logs\run.log') -Content $logs
  Write-Host ("built leak fixture: " + $dir)
}

Write-Host ''
Write-Host 'Fixtures written. Run: scripts\Test-CaptureRecord.ps1 -SelfTest  and  scripts\Test-NoSecretLeak.ps1 -SelfTest'
