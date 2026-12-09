<#
.SYNOPSIS
  Gate for the windows-vm-studio skill: validates a capture record and every artefact it names.

.DESCRIPTION
  A take is not a take because a report says so. This script opens the record, resolves the artefacts
  it names (capture file, frames, input timeline, guest-state capture, ISO header capture), verifies
  their hashes and their real pixel dimensions, re-derives the timeline facts, and refuses any command
  that is still the skill's template (<vm>, <iso>, TODO, __FILL__).

  Exit 0  the record is proven by its artefacts
  Exit 1  at least one validation failed, including an unreadable or unparseable record (every failure is
          printed with a code)
  Exit 2  the script was called without usable arguments

  Windows PowerShell 5.1 compatible, cmdlet-only: no [System.IO.*], no Add-Type, no pwsh, no
  Hyper-V/VirtualBox module import. VBoxManage is located by path and used only if present.

.PARAMETER RecordPath
  Path to capture-record.json.

.PARAMETER VBoxManage
  Optional explicit VBoxManage path. When omitted the standard install path is probed, then PATH.

.PARAMETER SelfTest
  Runs the shipped fixtures and asserts the documented exit code for each one.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Test-CaptureRecord.ps1 -RecordPath .\record.json

.EXAMPLE
  .\scripts\Test-CaptureRecord.ps1 -SelfTest
#>
[CmdletBinding()]
param(
  [string]$RecordPath,
  [string]$VBoxManage,
  [switch]$SelfTest
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$script:Failures = New-Object System.Collections.ArrayList
$script:Passes   = New-Object System.Collections.ArrayList

# Gate tolerances. These are checker rules, not measurements of the world.
$ActionEventToleranceSec = 0.25   # a listed action must own a timeline event within this window
$TimelineFactsTolerance  = 0.01   # declared first_t/last_t vs re-derived values (JSON precision)
$MinFramesVerified       = 3      # first, middle, last frame at minimum
$PngSignature            = @(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)

$PlaceholderPattern = '\bTODO\b|\bTBD\b|__FILL__|\{\{[^}]*\}\}|<[A-Za-z0-9][A-Za-z0-9 _\-]{0,30}>'
$Iso8601Pattern     = '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+\-]\d{2}:\d{2})$'
$Sha256Pattern      = '^[A-Fa-f0-9]{64}$'
$VmNamePattern      = '^[A-Za-z0-9._\-]{1,64}$'
$RunDirPattern      = '[\\/]\.work[\\/]\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9\-]{2,39}$'
$AbsolutePathPattern = '^[A-Za-z]:[\\/]'
$UrlPattern         = '^https://'

function Add-Failure {
  param([string]$Code, [string]$Message)
  [void]$script:Failures.Add([pscustomobject]@{ Code = $Code; Message = $Message })
}

function Add-Pass {
  param([string]$Message)
  [void]$script:Passes.Add($Message)
}

function New-CheckedRecord {
  # Fresh state per validation run so -SelfTest can loop.
  $script:Failures = New-Object System.Collections.ArrayList
  $script:Passes   = New-Object System.Collections.ArrayList
}

function Get-Field {
  param($Object, [string]$Name, [string]$Label)
  if ($null -eq $Object) { Add-Failure 'E002' "$Label is missing (parent object absent)"; return $null }
  $prop = $Object.PSObject.Properties[$Name]
  if ($null -eq $prop) { Add-Failure 'E002' "$Label.$Name is missing"; return $null }
  return $prop.Value
}

function Test-RequiredString {
  param($Object, [string]$Name, [string]$Label, [int]$MinLength = 1)
  $v = Get-Field $Object $Name $Label
  if ($null -eq $v) { return $null }
  $s = [string]$v
  if ($s.Trim().Length -lt $MinLength) { Add-Failure 'E002' "$Label.$Name is empty (min $MinLength char)"; return $null }
  if ($s -match $PlaceholderPattern) { Add-Failure 'E003' "$Label.$Name still contains a template placeholder: '$s'"; return $null }
  return $s
}

function Test-RequiredInt {
  param($Object, [string]$Name, [string]$Label, [int64]$Minimum = 0)
  $v = Get-Field $Object $Name $Label
  if ($null -eq $v) { return $null }
  $s = [string]$v
  if ($s -notmatch '^\d+$') { Add-Failure 'E004' "$Label.$Name must be a non-negative integer, got '$s'"; return $null }
  $i = [int64]$s
  if ($i -lt $Minimum) { Add-Failure 'E004' "$Label.$Name must be >= $Minimum, got $i"; return $null }
  return $i
}

function Get-FileHeadBytes {
  param([string]$Path, [int]$Count)
  if ($PSVersionTable.PSVersion.Major -ge 7) {
    return ,(Get-Content -LiteralPath $Path -AsByteStream -TotalCount $Count)
  }
  return ,(Get-Content -LiteralPath $Path -Encoding Byte -TotalCount $Count)
}

function Get-PngSize {
  param([string]$Path)
  try { $b = Get-FileHeadBytes -Path $Path -Count 24 } catch { return $null }
  if ($null -eq $b -or $b.Count -lt 24) { return $null }
  for ($i = 0; $i -lt 8; $i++) { if ([int]$b[$i] -ne $PngSignature[$i]) { return $null } }
  $w = ([int64][int]$b[16] -shl 24) -bor ([int64][int]$b[17] -shl 16) -bor ([int64][int]$b[18] -shl 8) -bor [int64][int]$b[19]
  $h = ([int64][int]$b[20] -shl 24) -bor ([int64][int]$b[21] -shl 16) -bor ([int64][int]$b[22] -shl 8) -bor [int64][int]$b[23]
  return @{ width = [int]$w; height = [int]$h }
}

function Resolve-RecordPath {
  param([string]$RecordDirectory, [string]$Value)
  if ([string]::IsNullOrWhiteSpace($Value)) { return $null }
  if ($Value -match $AbsolutePathPattern) { return $Value }
  return (Join-Path -Path $RecordDirectory -ChildPath $Value)
}

function Test-UnderPath {
  param([string]$Child, [string]$Parent)
  if (-not $Child -or -not $Parent) { return $false }
  $p = $Parent.TrimEnd('\', '/')
  return ($Child -like ($p + '\*') -or $Child -like ($p + '/*'))
}

function Find-VBoxManage {
  param([string]$Explicit)
  if ($Explicit) { if (Test-Path -LiteralPath $Explicit) { return $Explicit } else { return $null } }
  $standard = Join-Path $env:ProgramFiles 'Oracle\VirtualBox\VBoxManage.exe'
  if (Test-Path -LiteralPath $standard) { return $standard }
  $cmd = Get-Command VBoxManage -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  return $null
}

function Invoke-RecordValidation {
  param([string]$Path)

  New-CheckedRecord

  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    Add-Failure 'E001' "record not found: $Path"
    return
  }
  try { $raw = Get-Content -LiteralPath $Path -Raw -Encoding UTF8 } catch { Add-Failure 'E001' "record unreadable: $($_.Exception.Message)"; return }
  try { $record = $raw | ConvertFrom-Json } catch { Add-Failure 'E001' "record is not valid JSON: $($_.Exception.Message)"; return }
  if ($null -eq $record) { Add-Failure 'E001' 'record parsed to nothing'; return }

  $recordDir = Split-Path -Parent (Resolve-Path -LiteralPath $Path).ProviderPath

  # ---- version -------------------------------------------------------------------------------
  $version = Test-RequiredString $record 'record_version' 'record'
  if ($version -and $version -ne '1.0') { Add-Failure 'E004' "record_version must be '1.0', got '$version'" }

  # ---- take ----------------------------------------------------------------------------------
  $take = Get-Field $record 'take' 'record'
  $kind = Test-RequiredString $take 'kind' 'take'
  if ($kind -and ($kind -ne 'stills' -and $kind -ne 'video')) { Add-Failure 'E004' "take.kind must be 'stills' or 'video', got '$kind'" }
  [void](Test-RequiredString $take 'id' 'take')
  [void](Test-RequiredString $take 'scene' 'take')
  $capturedAt = Test-RequiredString $take 'captured_at' 'take'
  if ($capturedAt -and $capturedAt -notmatch $Iso8601Pattern) { Add-Failure 'E004' "take.captured_at is not ISO-8601 with an offset: '$capturedAt'" }

  $width  = Test-RequiredInt $take 'width'  'take' 2
  $height = Test-RequiredInt $take 'height' 'take' 2

  $cursorInPixels = Get-Field $take 'cursor_in_pixels' 'take'
  if ($null -eq $cursorInPixels) { }
  elseif ($cursorInPixels -isnot [bool]) { Add-Failure 'E004' 'take.cursor_in_pixels must be a boolean' }
  elseif ($cursorInPixels -ne $false) { Add-Failure 'E009' 'take.cursor_in_pixels is true: a visible cursor in the capture is a failed take' }

  $framesVerified = Test-RequiredInt $take 'frames_verified' 'take' 1
  if ($framesVerified -and $framesVerified -lt $MinFramesVerified) {
    Add-Failure 'E004' "take.frames_verified is $framesVerified; at least $MinFramesVerified stills (first, middle, last) must be read"
  }

  $outputRel = Test-RequiredString $take 'output' 'take'
  $outputHash = Test-RequiredString $take 'output_sha256' 'take'
  if ($outputHash -and $outputHash -notmatch $Sha256Pattern) { Add-Failure 'E004' "take.output_sha256 is not 64 hex chars: '$outputHash'" }

  # ---- guest ---------------------------------------------------------------------------------
  $guest = Get-Field $record 'guest' 'record'
  $engine = Test-RequiredString $guest 'engine' 'guest'
  if ($engine -and (@('virtualbox', 'hyperv', 'qemu') -notcontains $engine)) {
    Add-Failure 'E004' "guest.engine must be virtualbox|hyperv|qemu, got '$engine'"
  }
  $vmName = Test-RequiredString $guest 'vm_name' 'guest'
  if ($vmName -and $vmName -notmatch $VmNamePattern) { Add-Failure 'E004' "guest.vm_name has characters a hypervisor would reject: '$vmName'" }
  $ostype = Test-RequiredString $guest 'ostype' 'guest'
  $snapshot = Test-RequiredString $guest 'snapshot' 'guest'
  $resolution = Test-RequiredString $guest 'resolution' 'guest'
  $stateAfter = Test-RequiredString $guest 'state_after' 'guest'
  if ($stateAfter -and $stateAfter -ne 'poweroff') {
    Add-Failure 'E009' "guest.state_after must be 'poweroff' (the VM is a tool that boots when needed), got '$stateAfter'"
  }
  $credRef = Test-RequiredString $guest 'credential_ref' 'guest'
  if ($credRef) {
    $credAbs = Resolve-RecordPath $recordDir $credRef
    if (-not (Test-Path -LiteralPath $credAbs)) { Add-Failure 'E005' "guest.credential_ref does not exist: $credAbs" }
  }
  if ($engine -eq 'virtualbox') {
    $vboxVersion = Test-RequiredString $guest 'vbox_version' 'guest'
    $exe = Find-VBoxManage -Explicit $VBoxManage
    if (-not $exe) {
      Add-Failure 'E004' 'guest.engine is virtualbox but VBoxManage was not found; pass -VBoxManage <path>. ostype cannot be verified.'
    } elseif ($ostype) {
      $known = (& $exe list ostypes 2>&1 | Out-String)
      $knownIds = @()
      foreach ($line in ($known -split "`r?`n")) {
        if ($line -match '^ID / Description:\s+(\S+)') { $knownIds += $matches[1] }
      }
      if ($knownIds -notcontains $ostype) {
        Add-Failure 'E004' "guest.ostype '$ostype' is not an ostype id this VBoxManage knows; run '$exe list ostypes'"
      } else { Add-Pass "ostype '$ostype' exists in VBoxManage $vboxVersion" }
    }
  }

  # ---- paths and sink containment --------------------------------------------------------------
  $host_ = Get-Field $record 'host' 'record'
  $sinkRel = Test-RequiredString $host_ 'sink_root' 'host'
  $sinkAbs = $null
  if ($sinkRel) {
    $sinkAbs = Resolve-RecordPath $recordDir $sinkRel
    if (Test-Path -LiteralPath $sinkAbs) { $sinkAbs = (Resolve-Path -LiteralPath $sinkAbs).ProviderPath }
    $sinkAbs = $sinkAbs.TrimEnd('\', '/')
    if ($sinkAbs -notmatch $RunDirPattern) {
      Add-Failure 'E008' "host.sink_root is not a run sink '<...>/.work/<YYYY-MM-DD>-<slug>': $sinkAbs"
    } else { Add-Pass "sink root is a dated run dir: $sinkAbs" }
  }

  function Resolve-Artefact {
    param([string]$Value, [string]$Label)
    $abs = Resolve-RecordPath $recordDir $Value
    if (-not (Test-Path -LiteralPath $abs)) { Add-Failure 'E005' "$Label does not exist: $abs"; return $null }
    $abs = (Resolve-Path -LiteralPath $abs).ProviderPath
    if ($sinkAbs -and -not (Test-UnderPath $abs $sinkAbs)) {
      Add-Failure 'E008' "$Label lives outside the run sink ($sinkAbs): $abs"
    }
    return $abs
  }

  # ---- capture artefact ------------------------------------------------------------------------
  $outputAbs = $null
  if ($outputRel) {
    $outputAbs = Resolve-Artefact $outputRel 'take.output'
    if ($outputAbs -and $outputHash -match $Sha256Pattern) {
      $h = (Get-FileHash -LiteralPath $outputAbs -Algorithm SHA256).Hash
      if ($h -ne $outputHash) { Add-Failure 'E006' "take.output_sha256 does not match the file: recorded $outputHash, actual $h" }
      else { Add-Pass "capture hash matches: $h" }
    }
    if ($outputAbs -and $width -and $height) {
      if ($kind -eq 'stills') {
        $size = Get-PngSize $outputAbs
        if (-not $size) { Add-Failure 'E007' "take.output is not a readable PNG: $outputAbs" }
        elseif ($size.width -ne $width -or $size.height -ne $height) {
          Add-Failure 'E007' "take.output measures $($size.width)x$($size.height), record claims ${width}x${height}"
        } else { Add-Pass "capture measures $($size.width)x$($size.height) as declared" }
      }
      if ($kind -eq 'video') {
        $probeRel = Test-RequiredString $take 'video_probe' 'take'
        if ($probeRel) {
          $probeAbs = Resolve-Artefact $probeRel 'take.video_probe'
          if ($probeAbs) {
            $probeText = Get-Content -LiteralPath $probeAbs -Raw -Encoding UTF8
            if (($probeText -notmatch ('(?m)^\s*width=' + $width + '\s*$')) -or ($probeText -notmatch ('(?m)^\s*height=' + $height + '\s*$'))) {
              Add-Failure 'E007' "take.video_probe does not report width=$width height=$height; re-run ffprobe and capture the output"
            } else { Add-Pass "video probe reports ${width}x${height}" }
          }
        }
      }
    }
  }

  # ---- frames -----------------------------------------------------------------------------------
  $framesRel = Test-RequiredString $take 'frames_dir' 'take'
  $frameCount = 0
  if ($framesRel) {
    $framesAbs = Resolve-Artefact $framesRel 'take.frames_dir'
    if ($framesAbs) {
      $frames = @(Get-ChildItem -LiteralPath $framesAbs -File -Filter '*.png')
      $frameCount = $frames.Count
      if ($frameCount -eq 0) { Add-Failure 'E005' "take.frames_dir contains no PNG stills: $framesAbs" }
      elseif ($framesVerified -and $frameCount -lt $framesVerified) {
        Add-Failure 'E005' "take.frames_verified claims $framesVerified but only $frameCount stills exist in $framesAbs"
      }
      foreach ($f in $frames) {
        $size = Get-PngSize $f.FullName
        if (-not $size) { Add-Failure 'E007' "frame is not a readable PNG: $($f.Name)" ; continue }
        if ($width -and $height -and ($size.width -ne $width -or $size.height -ne $height)) {
          Add-Failure 'E007' "frame $($f.Name) measures $($size.width)x$($size.height), record claims ${width}x${height}"
        }
      }
      if ($frameCount -gt 0 -and $script:Failures.Count -eq 0) { Add-Pass "$frameCount frames read at ${width}x${height}" }
    }
  }

  # ---- ISO provenance --------------------------------------------------------------------------
  $image = Get-Field $record 'image' 'record'
  $sourceUrl = Test-RequiredString $image 'source_url' 'image'
  if ($sourceUrl -and $sourceUrl -notmatch $UrlPattern) { Add-Failure 'E004' "image.source_url must be https, got '$sourceUrl'" }
  $verifiedAt = Test-RequiredString $image 'verified_at' 'image'
  if ($verifiedAt -and $verifiedAt -notmatch $Iso8601Pattern) { Add-Failure 'E004' "image.verified_at is not ISO-8601: '$verifiedAt'" }
  $contentLength = Test-RequiredInt $image 'content_length' 'image' 1
  $headRel = Test-RequiredString $image 'head_capture' 'image'
  if ($headRel) {
    $headAbs = Resolve-Artefact $headRel 'image.head_capture'
    if ($headAbs) {
      $headText = Get-Content -LiteralPath $headAbs -Raw -Encoding UTF8
      if ($headText -notmatch 'HTTP/\d\.\d\s+200') { Add-Failure 'E013' 'image.head_capture contains no HTTP 200 response line' }
      if ($contentLength -and ($headText -notmatch ('Content-Length:\s*' + $contentLength + '\b'))) {
        Add-Failure 'E013' "image.head_capture does not contain 'Content-Length: $contentLength'"
      }
      if ($headText -match 'HTTP/\d\.\d\s+200' -and $contentLength) { Add-Pass "ISO source re-probed: 200 with Content-Length $contentLength" }
    }
  }
  $isoRel = $image.PSObject.Properties['iso_path']
  if ($isoRel -and $isoRel.Value) {
    $isoValue = [string]$isoRel.Value
    if ($isoValue -notmatch $PlaceholderPattern) {
      $isoAbs = Resolve-RecordPath $recordDir $isoValue
      $isoSha = $image.PSObject.Properties['iso_sha256']
      if (-not (Test-Path -LiteralPath $isoAbs)) {
        Add-Failure 'E005' "image.iso_path is declared but absent: $isoAbs (drop the field or keep the ISO)"
      } elseif (-not $isoSha -or [string]$isoSha.Value -notmatch $Sha256Pattern) {
        Add-Failure 'E004' 'image.iso_path is declared without a 64-hex image.iso_sha256'
      } else {
        $actual = (Get-FileHash -LiteralPath $isoAbs -Algorithm SHA256).Hash
        if ($actual -ne [string]$isoSha.Value) { Add-Failure 'E006' 'image.iso_sha256 does not match the ISO on disk' }
        else { Add-Pass "ISO hash matches: $actual" }
        if ($contentLength) {
          $isoLength = (Get-Item -LiteralPath $isoAbs).Length
          if ($isoLength -ne $contentLength) {
            Add-Failure 'E013' "image.iso_path is $isoLength bytes but image.content_length says $contentLength"
          } else { Add-Pass "ISO length matches the probed Content-Length: $isoLength" }
        }
      }
    }
  }

  # ---- input timeline --------------------------------------------------------------------------
  $timeline = Get-Field $record 'input_timeline' 'record'
  $tlRel = Test-RequiredString $timeline 'path' 'input_timeline'
  $tlCount = Test-RequiredInt $timeline 'event_count' 'input_timeline' 1
  $tlFirst = Get-Field $timeline 'first_t' 'input_timeline'
  $tlLast = Get-Field $timeline 'last_t' 'input_timeline'
  $events = New-Object System.Collections.ArrayList
  if ($tlRel) {
    $tlAbs = Resolve-Artefact $tlRel 'input_timeline.path'
    if ($tlAbs) {
      $lineNo = 0
      foreach ($line in (Get-Content -LiteralPath $tlAbs -Encoding UTF8)) {
        $lineNo++
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        try { $ev = $line | ConvertFrom-Json } catch { Add-Failure 'E011' "timeline line $lineNo is not JSON"; continue }
        $tProp = $ev.PSObject.Properties['t']
        if (-not $tProp) { Add-Failure 'E011' "timeline line $lineNo has no 't'"; continue }
        $t = [double]$tProp.Value
        $kProp = $ev.PSObject.Properties['kind']
        if (-not $kProp -or (@('move', 'click', 'key') -notcontains [string]$kProp.Value)) {
          Add-Failure 'E011' "timeline line $lineNo kind must be move|click|key"; continue
        }
        if ([string]$kProp.Value -ne 'key') {
          if (-not $ev.PSObject.Properties['x'] -or -not $ev.PSObject.Properties['y']) {
            Add-Failure 'E011' "timeline line $lineNo ($([string]$kProp.Value)) has no x/y"; continue
          }
        }
        [void]$events.Add([pscustomobject]@{ t = $t; kind = [string]$kProp.Value })
      }
      if ($events.Count -eq 0) { Add-Failure 'E011' 'timeline has no usable events' }
      else {
        $prev = -1.0
        $nonMonotonic = 0
        foreach ($e in $events) { if ($e.t -lt $prev) { $nonMonotonic++ }; $prev = $e.t }
        if ($nonMonotonic -gt 0) { Add-Failure 'E011' "timeline is not monotonic in 't' ($nonMonotonic out-of-order events)" }
        if ($tlCount -and $events.Count -ne $tlCount) { Add-Failure 'E011' "input_timeline.event_count says $tlCount, file has $($events.Count)" }
        $minT = ($events | Measure-Object -Property t -Minimum).Minimum
        $maxT = ($events | Measure-Object -Property t -Maximum).Maximum
        if ($null -eq $tlFirst -or [string]$tlFirst -eq '') { Add-Failure 'E002' 'input_timeline.first_t is missing' }
        elseif ([double]$tlFirst -gt ([double]$minT + $TimelineFactsTolerance) -or [double]$tlFirst -lt ([double]$minT - $TimelineFactsTolerance)) {
          Add-Failure 'E011' "input_timeline.first_t is $tlFirst, timeline starts at $minT"
        }
        if ($null -eq $tlLast -or [string]$tlLast -eq '') { Add-Failure 'E002' 'input_timeline.last_t is missing' }
        elseif ([double]$tlLast -gt ([double]$maxT + $TimelineFactsTolerance) -or [double]$tlLast -lt ([double]$maxT - $TimelineFactsTolerance)) {
          Add-Failure 'E011' "input_timeline.last_t is $tlLast, timeline ends at $maxT"
        }
        if ($script:Failures.Count -eq 0) { Add-Pass "timeline re-derived: $($events.Count) events, $minT -> $maxT s" }

        # Every listed action must own an event: the timeline has to belong to this take.
        $actions = $take.PSObject.Properties['actions']
        if (-not $actions -or -not $actions.Value -or @($actions.Value).Count -eq 0) {
          Add-Failure 'E011' 'take.actions is empty: a take must list the actions it was supposed to perform'
        } else {
          foreach ($a in @($actions.Value)) {
            $label = [string]$a.label
            if (-not $label) { Add-Failure 'E011' 'take.actions entry has no label'; continue }
            if ($null -eq $a.PSObject.Properties['at']) { Add-Failure 'E011' "take.actions '$label' has no 'at' timestamp"; continue }
            $at = [double]$a.at
            $matched = $false
            foreach ($e in $events) {
              $delta = $e.t - $at
              if ($delta -lt 0) { $delta = -$delta }
              if ($delta -le $ActionEventToleranceSec) { $matched = $true; break }
            }
            if (-not $matched) {
              Add-Failure 'E011' "take.actions '$label' at $at s has no timeline event within ${ActionEventToleranceSec}s: the timeline cannot be tied to this take"
            }
          }
        }
      }
    }
  }

  # ---- secret scan -----------------------------------------------------------------------------
  $scan = Get-Field $record 'secret_scan' 'record'
  [void](Test-RequiredString $scan 'method' 'secret_scan' 8)
  $framesScanned = Test-RequiredInt $scan 'frames_scanned' 'secret_scan' 0
  $hits = Test-RequiredInt $scan 'hits' 'secret_scan' 0
  if ($hits -and $hits -gt 0) {
    Add-Failure 'E010' "secret_scan.hits is ${hits}: a frame, log or record contained secret material. Purge every copy and have the owner rotate the key before re-shooting"
  }
  if ($framesScanned -and $framesVerified -and $framesScanned -lt $framesVerified) {
    Add-Failure 'E010' "secret_scan.frames_scanned ($framesScanned) is below take.frames_verified ($framesVerified)"
  }
  $pathsScanned = $scan.PSObject.Properties['paths_scanned']
  if (-not $pathsScanned -or @($pathsScanned.Value).Count -eq 0) {
    Add-Failure 'E010' 'secret_scan.paths_scanned is empty: a scan that names no path proves nothing'
  } else {
    foreach ($p in @($pathsScanned.Value)) {
      [void](Resolve-Artefact ([string]$p) 'secret_scan.paths_scanned[]')
    }
  }
  $hitsDetail = $scan.PSObject.Properties['hits_detail']
  if ($hitsDetail -and @($hitsDetail.Value).Count -gt 0) {
    Add-Failure 'E010' 'secret_scan.hits_detail is not empty'
  }

  # ---- guest state capture ---------------------------------------------------------------------
  # The VM's own configuration dump is the artefact behind every "the guest was clean" claim.
  $showRel = Test-RequiredString $guest 'showvminfo_capture' 'guest'
  if ($showRel) {
    $showAbs = Resolve-Artefact $showRel 'guest.showvminfo_capture'
    if ($showAbs) {
      $showText = Get-Content -LiteralPath $showAbs -Raw -Encoding UTF8
      if ($vmName -and ($showText -notmatch ('(?m)^\s*name\s*=\s*"?' + $vmName))) {
        Add-Failure 'E009' "guest.showvminfo_capture does not contain name=$vmName : it is not this VM's output"
      }
      if ($ostype -and ($showText -notmatch ('(?m)^\s*ostype\s*=\s*"?' + $ostype))) {
        Add-Failure 'E009' "guest.showvminfo_capture does not contain ostype=$ostype"
      }
      if ($vmName -and $ostype) { Add-Pass "guest-state capture is this VM (name=$vmName, ostype=$ostype)" }
    }
  }

  # ---- guest laws (the "no owner data" claim, item by item) -------------------------------------
  $laws = $guest.PSObject.Properties['laws']
  if (-not $laws -or -not $laws.Value) {
    Add-Failure 'E009' 'guest.laws is missing: clipboard, drag_and_drop, nic1, shared_hostpaths and snapshot must each be stated with the command that produced them'
  } else {
    $lawMap = @{
      'clipboard'        = @('disabled')
      'drag_and_drop'    = @('disabled')
      'nic1'             = @('nat', 'natnetwork', 'none')
    }
    foreach ($key in $lawMap.Keys) {
      $entry = $laws.Value.PSObject.Properties[$key]
      if (-not $entry -or -not $entry.Value) { Add-Failure 'E009' "guest.laws.$key is missing"; continue }
      $value = [string]$entry.Value.value
      $cmd = Test-RequiredString $entry.Value 'cmd' "guest.laws.$key"
      if ($value -and ($lawMap[$key] -notcontains $value)) {
        Add-Failure 'E009' "guest.laws.$key is '$value'; allowed: $($lawMap[$key] -join ', ')"
      }
      if ($cmd -and $vmName -and ($cmd -notlike ('*' + $vmName + '*'))) {
        Add-Failure 'E003' "guest.laws.$key.cmd does not name the VM ('$vmName'): record the literal command you ran, not the template"
      }
      if ($value -and $cmd -and ($lawMap[$key] -contains $value)) { Add-Pass "law $key=$value with the command that produced it" }
    }
    $shared = $laws.Value.PSObject.Properties['shared_hostpaths']
    if (-not $shared -or -not $shared.Value) { Add-Failure 'E009' 'guest.laws.shared_hostpaths is missing' }
    else {
      $cmd = Test-RequiredString $shared.Value 'cmd' 'guest.laws.shared_hostpaths'
      if ($null -eq $shared.Value.PSObject.Properties['value']) { Add-Failure 'E009' 'guest.laws.shared_hostpaths.value is missing' }
      else {
        $hostPaths = @($shared.Value.value)
        if ($hostPaths.Count -gt 1) {
          Add-Failure 'E009' "guest.laws.shared_hostpaths lists $($hostPaths.Count) host paths; one exchange folder is the maximum"
        }
        foreach ($hp in $hostPaths) {
          $hpAbs = Resolve-RecordPath $recordDir ([string]$hp)
          if ($sinkAbs -and -not (Test-UnderPath ($hpAbs.TrimEnd('\', '/')) $sinkAbs)) {
            Add-Failure 'E009' "a shared folder exposes a host path outside the run sink: $hpAbs"
          }
          if (-not (Test-Path -LiteralPath $hpAbs)) { Add-Failure 'E005' "shared host path does not exist: $hpAbs" }
        }
        if (@($hostPaths).Count -le 1) { Add-Pass "shared host paths stay inside the sink" }
      }
    }
    $snapLaw = $laws.Value.PSObject.Properties['snapshot']
    if (-not $snapLaw -or -not $snapLaw.Value) { Add-Failure 'E009' 'guest.laws.snapshot is missing' }
    else {
      $snapValue = [string]$snapLaw.Value.value
      $snapCmd = Test-RequiredString $snapLaw.Value 'cmd' 'guest.laws.snapshot'
      if ($snapshot -and $snapValue -and $snapValue -ne $snapshot) {
        Add-Failure 'E009' "guest.laws.snapshot is '$snapValue' but guest.snapshot is '$snapshot'"
      }
    }
  }

  # ---- host evidence ---------------------------------------------------------------------------
  $interaction = Test-RequiredString $host_ 'interaction' 'host'
  $windows = $host_.PSObject.Properties['windows_restored']
  if ($interaction -and (@('none', 'minimize-restore') -notcontains $interaction)) {
    Add-Failure 'E014' "host.interaction must be 'none' or 'minimize-restore', got '$interaction'"
  }
  if ($interaction -eq 'none') {
    if ($windows -and @($windows.Value).Count -gt 0) {
      Add-Failure 'E014' 'host.interaction is none but windows_restored is not empty'
    }
  }
  if ($interaction -eq 'minimize-restore') {
    if (-not $windows -or @($windows.Value).Count -eq 0) {
      Add-Failure 'E014' 'host.interaction is minimize-restore but windows_restored is empty: list every window and its restore result'
    } else {
      foreach ($w in @($windows.Value)) {
        if (-not $w.title) { Add-Failure 'E014' 'windows_restored entry has no title' }
        if ($w.PSObject.Properties['restored'] -and $w.restored -ne $true) {
          Add-Failure 'E014' "window '$($w.title)' was not restored"
        }
      }
    }
  }
  $outside = Test-RequiredInt $host_ 'files_written_outside_sink' 'host' 0
  if ($null -ne $outside -and $outside -ne 0) {
    Add-Failure 'E008' "host.files_written_outside_sink is ${outside}: every artefact belongs under the sink"
  }
  $vmHome = Test-RequiredString $host_ 'vm_home' 'host'
  if ($vmHome) {
    if ($vmHome -notmatch $AbsolutePathPattern) { Add-Failure 'E004' "host.vm_home must be an absolute path the owner named, got '$vmHome'" }
    if ($sinkAbs -and (Test-UnderPath ($vmHome.TrimEnd('\', '/')) $sinkAbs)) {
      Add-Failure 'E008' 'host.vm_home is inside the disposable run sink: the next sink sweep would reclaim the VM disk'
    }
  }
  $idle = $host_.PSObject.Properties['idle_probe']
  if (-not $idle -or -not $idle.Value) { Add-Failure 'E014' 'host.idle_probe is missing: nothing proves the owner was not typing during the take' }
  else {
    [void](Test-RequiredString $idle.Value 'cmd' 'host.idle_probe' 8)
    $idleOutput = Test-RequiredString $idle.Value 'output' 'host.idle_probe' 1
    $idleExit = Test-RequiredInt $idle.Value 'exit_code' 'host.idle_probe' 0
    if ($null -ne $idleExit -and $idleExit -ne 0) { Add-Failure 'E014' "host.idle_probe.exit_code is $idleExit" }
    if ($idleOutput -and ($idleOutput -notmatch '(?i)idle')) {
      Add-Failure 'E014' "host.idle_probe.output does not look like an idle measurement: '$idleOutput'"
    }
    if ($idleOutput -match '(?i)idle') { Add-Pass 'host idle probe recorded with its output' }
  }

  # ---- commands and honesty list ---------------------------------------------------------------
  $cmds = Get-Field $record 'commands' 'record'
  if (-not $cmds -or @($cmds).Count -eq 0) {
    Add-Failure 'E002' 'commands is empty: the route must be reproducible from the literal commands'
  } else {
    $usable = 0
    foreach ($c in @($cmds)) {
      $s = [string]$c
      if (-not $s.Trim()) { Add-Failure 'E002' 'commands contains an empty entry'; continue }
      if ($s -match $PlaceholderPattern) { Add-Failure 'E003' "commands entry is still a template: '$s'"; continue }
      $usable++
    }
    if ($usable -gt 0) { Add-Pass "$usable literal commands recorded" }
    if ($engine -eq 'virtualbox') {
      $mentions = 0
      foreach ($c in @($cmds)) { if ([string]$c -match '(?i)vboxmanage') { $mentions++ } }
      if ($mentions -eq 0) { Add-Failure 'E003' 'no recorded command invokes VBoxManage: the command list is not this route' }
    }
  }

  $unverified = Get-Field $record 'unverified' 'record'
  if ($null -eq $unverified) { }
  elseif (@($unverified).Count -gt 0) {
    $n = 0
    foreach ($u in @($unverified)) {
      $n++
      [void](Test-RequiredString $u 'claim' "unverified[$n]" 4)
      $settle = Test-RequiredString $u 'settle_cmd' "unverified[$n]" 4
      if ($settle -and $settle -match $PlaceholderPattern) { Add-Failure 'E012' "unverified[$n].settle_cmd is a template: '$settle'" }
    }
    if ($script:Failures.Count -eq 0) { Add-Pass "$(@($unverified).Count) unverified claims each carry the command that would settle them" }
  }
}

function Write-Verdict {
  param([string]$Label)
  foreach ($p in $script:Passes) { Write-Host ("  PASS  " + $p) }
  foreach ($f in $script:Failures) { Write-Host ("  FAIL  " + $f.Code + "  " + $f.Message) }
  if ($script:Failures.Count -eq 0) {
    Write-Host ""
    Write-Host ("VERDICT: PASS  " + $Label)
    return 0
  }
  Write-Host ""
  Write-Host ("VERDICT: FAIL  " + $Label + "  failures=" + $script:Failures.Count + "  codes=" + (($script:Failures | ForEach-Object { $_.Code } | Sort-Object -Unique) -join ','))
  return 1
}

# ------------------------------------------------------------------------------------------------
# Entry point
# ------------------------------------------------------------------------------------------------

if ($SelfTest) {
  $fixtures = Join-Path $PSScriptRoot 'fixtures'
  if (-not (Test-Path -LiteralPath $fixtures)) {
    Write-Host "SELFTEST: FAIL  fixtures directory not found: $fixtures"
    exit 2
  }
  $cases = @(
    @{ Name = 'pass';                        Expect = 0 },
    @{ Name = 'pass-iso';                    Expect = 0 },
    @{ Name = 'fail-missing-artifact';       Expect = 1 },
    @{ Name = 'fail-placeholder';            Expect = 1 },
    @{ Name = 'fail-leaky-guest';            Expect = 1 },
    @{ Name = 'fail-secret-hit';             Expect = 1 }
  )
  $bad = 0
  foreach ($case in $cases) {
    $candidate = Get-ChildItem -LiteralPath $fixtures -Directory -Filter $case.Name -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $candidate) { Write-Host ("SELFTEST: case '" + $case.Name + "' missing under " + $fixtures); $bad++; continue }
    $record = Get-ChildItem -LiteralPath $candidate.FullName -Recurse -File -Filter 'record.json' | Select-Object -First 1
    if (-not $record) { Write-Host ("SELFTEST: case '" + $case.Name + "' has no record.json"); $bad++; continue }
    Write-Host ("--- case: " + $case.Name + "  record: " + $record.FullName)
    Invoke-RecordValidation -Path $record.FullName
    $failed = $script:Failures.Count
    $actual = 0
    if ($failed -gt 0) { $actual = 1 }
    foreach ($p in $script:Passes) { Write-Host ("  PASS  " + $p) }
    foreach ($f in $script:Failures) { Write-Host ("  FAIL  " + $f.Code + "  " + $f.Message) }
    if ($actual -ne $case.Expect) {
      Write-Host ("  EXPECTED exit " + $case.Expect + ", GOT " + $actual + "  <-- fixture drifted")
      $bad++
    } else {
      Write-Host ("  exit " + $actual + " as expected")
    }
  }
  if ($bad -gt 0) { Write-Host ("SELFTEST: FAIL  " + $bad + " case(s) did not match"); exit 1 }
  Write-Host ("SELFTEST: PASS  " + $cases.Count + "/" + $cases.Count + " fixture exit codes matched")
  exit 0
}

if (-not $RecordPath) {
  Write-Host 'USAGE: Test-CaptureRecord.ps1 -RecordPath <capture-record.json> [-VBoxManage <path>]'
  Write-Host '       Test-CaptureRecord.ps1 -SelfTest'
  exit 2
}

Invoke-RecordValidation -Path $RecordPath
$code = Write-Verdict -Label $RecordPath
exit $code
