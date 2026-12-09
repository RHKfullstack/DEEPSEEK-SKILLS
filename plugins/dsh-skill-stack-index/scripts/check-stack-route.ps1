<#
  check-stack-route.ps1 - Class B gate for the stack-index skill.

  Validates ONE stack route document (schema "stack-route/1") and refuses it unless every
  phase is honest about whether it was run, every named executor exists on this host, the
  detection rule matches a real manifest, and a sibling-owned stack is routed rather than
  repeated.

  Exit 0 = PASS (no findings).  Exit 1 = FAIL (findings printed).  Exit 2 = usage or IO error.

  Windows PowerShell 5.1 compatible. ASCII only, so it parses identically under 5.1 and 7.
  pwsh is NOT required and is not assumed present.
#>
param(
  [string]$Route = "",
  [string]$ProjectPath = "",
  [switch]$Json
)

$ErrorActionPreference = 'Stop'

$Findings = New-Object System.Collections.ArrayList
$Warnings = New-Object System.Collections.ArrayList

function Add-F([string]$Code, [string]$Where, [string]$Message) {
  [void]$Findings.Add([pscustomobject]@{ code = $Code; where = $Where; message = $Message })
}
function Add-W([string]$Message) { [void]$Warnings.Add($Message) }

function Exit-Usage([string]$Message) {
  [Console]::Error.WriteLine("USAGE-ERROR: " + $Message)
  [Console]::Error.WriteLine("  check-stack-route.ps1 -Route <route.json> [-ProjectPath <dir>] [-Json]")
  exit 2
}

# ---------------------------------------------------------------- argument checks
if ([string]::IsNullOrWhiteSpace($Route)) { Exit-Usage "no -Route given" }
if (-not (Test-Path -LiteralPath $Route -PathType Leaf)) { Exit-Usage "route not found: $Route" }
if (-not [string]::IsNullOrWhiteSpace($ProjectPath)) {
  if (-not (Test-Path -LiteralPath $ProjectPath -PathType Container)) {
    Exit-Usage "project path not found: $ProjectPath"
  }
  $ProjectPath = (Resolve-Path -LiteralPath $ProjectPath).Path
}

# ---------------------------------------------------------------- helpers
$PlaceholderPattern = '(?i)\b(TODO|TBD|FIXME|unknown)\b|\?\?\?'
$DatePattern = '^\d{4}-\d{2}-\d{2}$'
$PhaseNames = @('install', 'test', 'lint', 'type-check', 'build', 'coverage', 'audit')
$States = @('run', 'unverified', 'missing', 'n/a')
$Owners = @('stack-index', 'stack-python', 'stack-php-mysql', 'senior-frontend-engineering')

function Has-Prop($Object, [string]$Name) {
  if ($null -eq $Object) { return $false }
  return ($Object.PSObject.Properties.Name -contains $Name)
}
function Get-Text($Object, [string]$Name) {
  if (Has-Prop $Object $Name) {
    $v = $Object.$Name
    if ($null -ne $v) { return [string]$v }
  }
  return ""
}
function Is-Placeholder([string]$Value) {
  if ([string]::IsNullOrEmpty($Value)) { return $false }
  return [regex]::IsMatch($Value, $PlaceholderPattern)
}
function Check-Placeholder([string]$Code, [string]$Where, [string]$Field, [string]$Value) {
  if (Is-Placeholder $Value) {
    Add-F $Code $Where ("$Field still holds a placeholder ('" + $Value + "'); it must be replaced by a decided value")
    return $false
  }
  return $true
}

# First executable token of a command line. Handles '& "C:\Program Files\x.exe" args'.
function Get-Executor([string]$Command) {
  $t = $Command.Trim()
  if ($t.Length -eq 0) { return [pscustomobject]@{ kind = 'none'; token = '' } }
  $m = [regex]::Match($t, '^(&\s+)?("([^"]+)"|''([^'']+)''|(\S+))')
  if (-not $m.Success) { return [pscustomobject]@{ kind = 'none'; token = '' } }
  $tok = $m.Groups[3].Value
  if ($tok -eq '') { $tok = $m.Groups[4].Value }
  if ($tok -eq '') { $tok = $m.Groups[5].Value }
  $kind = 'tool'
  if ($tok -match '^\.{1,2}[\\/]' -or $tok -match '^[A-Za-z]:[\\/]' -or $tok -match '^[\\/]') { $kind = 'wrapper' }
  return [pscustomobject]@{ kind = $kind; token = $tok }
}

# $true / $false when decidable, $null when it cannot be proven either way.
function Test-ExecutorPresent($Exec) {
  if ($Exec.kind -eq 'none') { return $false }
  if ($Exec.kind -eq 'wrapper') {
    if ([string]::IsNullOrWhiteSpace($ProjectPath)) { return $null }
    $p = $Exec.token
    if (-not [System.IO.Path]::IsPathRooted($p)) { $p = Join-Path $ProjectPath $p }
    return (Test-Path -LiteralPath $p)
  }
  $cmd = Get-Command -Name $Exec.token -ErrorAction SilentlyContinue
  return ($null -ne $cmd)
}

# ---------------------------------------------------------------- load
try {
  $raw = [System.IO.File]::ReadAllText((Resolve-Path -LiteralPath $Route).Path, [System.Text.Encoding]::UTF8)
} catch {
  [Console]::Error.WriteLine("IO-ERROR: cannot read $Route : " + $_.Exception.Message)
  exit 2
}
try {
  $r = $raw | ConvertFrom-Json
} catch {
  [Console]::Error.WriteLine("SCHEMA-ERROR: route is not valid JSON: " + $_.Exception.Message)
  exit 2
}
if ($null -eq $r -or $r -is [string] -or $r -is [array]) {
  [Console]::Error.WriteLine("SCHEMA-ERROR: route root must be a JSON object")
  exit 2
}

# ---------------------------------------------------------------- R001-R003 header
$schema = Get-Text $r 'schema'
if ($schema -ne 'stack-route/1') {
  Add-F 'R001' 'schema' ("schema must be exactly 'stack-route/1', found '" + $schema + "'")
}

$language = Get-Text $r 'language'
if ([string]::IsNullOrWhiteSpace($language)) {
  Add-F 'R002' 'language' 'language is required (the stack being routed, not the product name)'
} elseif (Check-Placeholder 'R002' 'language' 'language' $language) {
  if ($language.Trim().Length -lt 3) { Add-F 'R002' 'language' 'language is too short to identify a stack' }
}

$owner = Get-Text $r 'owner'
if ($Owners -notcontains $owner) {
  Add-F 'R003' 'owner' ("owner must be one of: " + ($Owners -join ', ') + "; found '" + $owner + "'")
}

# ---------------------------------------------------------------- R004-R005 ownership split (kills the duplicate row)
$phaseCount = 0
if (Has-Prop $r 'phases') { $phaseCount = @($r.phases.PSObject.Properties.Name).Count }

if ($owner -ne 'stack-index' -and $owner -ne '') {
  $pointer = Get-Text $r 'pointer'
  if ([string]::IsNullOrWhiteSpace($pointer)) {
    Add-F 'R004' 'pointer' ("owner '$owner' needs a pointer sentence naming what it owns; the route carries no commands of its own")
  } elseif (Check-Placeholder 'R004' 'pointer' 'pointer' $pointer) {
    if ($pointer -notmatch [regex]::Escape($owner)) {
      Add-F 'R004' 'pointer' ("pointer must name the owning skill '$owner' so a reader can follow it")
    }
  }
  if ($phaseCount -gt 0) {
    Add-F 'R004' 'phases' ("stack is owned by '$owner'; the route must not repeat that skill's commands - delete the phases object")
  }
} elseif ($owner -eq 'stack-index' -and $phaseCount -eq 0) {
  Add-F 'R005' 'phases' 'owner is stack-index, so phases with all 7 required entries are mandatory'
}

# A sibling-owned stack must never be routed by stack-index (D6, enforced).
if ($owner -eq 'stack-index') {
  if ($language -match '(?i)\bpython\b|\bpytest\b|\bdjango\b|\bflask\b|\bfastapi\b') {
    Add-F 'R018' 'language' "Python is owned by 'stack-python'; route to it instead of repeating its command set"
  }
  if ($language -match '(?i)\bphp\b|\blaravel\b|\bblade\b|\bmysql\b|\bpest\b') {
    Add-F 'R018' 'language' "PHP/Laravel/MySQL is owned by 'stack-php-mysql'; route to it instead of repeating its command set"
  }
  if ($language -match '(?i)\breact\b|\bvite\b') {
    Add-F 'R018' 'language' "React/Vite browser work is owned by 'senior-frontend-engineering'; route to it instead of repeating its command set"
  }
}

# ---------------------------------------------------------------- R006-R007 detection is sourced, not asserted
$det = $null
if (Has-Prop $r 'detection') { $det = $r.detection }
if ($null -eq $det -or -not (Has-Prop $det 'manifests')) {
  Add-F 'R006' 'detection' 'detection.manifests is required: name the file whose presence proves this stack'
} else {
  $manifests = @($det.manifests) | Where-Object { $null -ne $_ -and ([string]$_).Trim().Length -gt 0 }
  if (@($manifests).Count -eq 0) {
    Add-F 'R006' 'detection.manifests' 'detection.manifests must list at least one manifest file'
  }
  $lockfiles = @()
  if (Has-Prop $det 'lockfiles') { $lockfiles = @($det.lockfiles) | Where-Object { $null -ne $_ -and ([string]$_).Trim().Length -gt 0 } }

  $evidence = Get-Text $det 'evidence'
  if ([string]::IsNullOrWhiteSpace($evidence) -or $evidence.Trim().Length -lt 8) {
    Add-F 'R007' 'detection.evidence' 'detection.evidence must record the command or output that proved the manifest exists'
  } else {
    Check-Placeholder 'R007' 'detection.evidence' 'detection.evidence' $evidence | Out-Null
  }

  $matched = Get-Text $det 'matched'
  if ([string]::IsNullOrWhiteSpace($matched)) {
    Add-F 'R006' 'detection.matched' 'detection.matched must name the file that was actually found'
  } else {
    if (Check-Placeholder 'R006' 'detection.matched' 'detection.matched' $matched) {
      $declared = @(@($manifests) + @($lockfiles)) | ForEach-Object { [string]$_ }
      if ($declared -notcontains $matched) {
        Add-F 'R006' 'detection.matched' ("matched file '" + $matched + "' is not one of the declared manifests/lockfiles")
      }
    }
  }

  if ([string]::IsNullOrWhiteSpace($ProjectPath)) {
    Add-W 'no -ProjectPath given: the detection rule was not checked against a real tree'
  } else {
    $patterns = @(@($manifests) + @($lockfiles)) | ForEach-Object { [string]$_ }
    $hits = @()
    foreach ($pat in $patterns) {
      $found = @(Get-ChildItem -LiteralPath $ProjectPath -Filter $pat -File -ErrorAction SilentlyContinue)
      if ($found.Count -eq 0) {
        $found = @(Get-ChildItem -LiteralPath $ProjectPath -Filter $pat -File -Recurse -Depth 2 -ErrorAction SilentlyContinue)
      }
      foreach ($f in $found) { $hits += $f.FullName }
    }
    if ($hits.Count -eq 0) {
      Add-F 'R006' 'detection' ("the stack is NOT COVERED here: none of [" + ($patterns -join ', ') + "] exists under " + $ProjectPath)
    } else {
      $rootHit = @($hits | Where-Object { (Split-Path -Parent $_) -eq $ProjectPath })
      if ($rootHit.Count -eq 0) {
        Add-W ("no manifest at the project root; detection matched only nested files: " + (($hits | Select-Object -First 3) -join '; '))
      }
      if (-not [string]::IsNullOrWhiteSpace($matched)) {
        $exact = @($hits | Where-Object { (Split-Path -Leaf $_) -eq $matched })
        if ($exact.Count -eq 0) {
          Add-F 'R006' 'detection.matched' ("declared matched file '" + $matched + "' was not found under " + $ProjectPath)
        }
      }
    }
  }
}

# ---------------------------------------------------------------- R008-R017 phases
if ($phaseCount -gt 0) {
  $actual = @($r.phases.PSObject.Properties.Name)
  foreach ($name in $actual) {
    if ($PhaseNames -notcontains $name) {
      Add-F 'R005' ("phases." + $name) ("unknown phase key '" + $name + "'; the 8 decided gates are detection + " + ($PhaseNames -join ', '))
    }
  }
  foreach ($name in $PhaseNames) {
    if ($actual -notcontains $name) {
      Add-F 'R005' ("phases." + $name) ("phase '" + $name + "' is missing; every route carries all 8 gates (detection + " + ($PhaseNames -join ', ') + ")")
    }
  }

  foreach ($name in $PhaseNames) {
    if ($actual -notcontains $name) { continue }
    $p = $r.phases.$name
    $where = "phases.$name"
    if ($null -eq $p) { Add-F 'R008' $where 'phase must be an object with command and state'; continue }

    $command = Get-Text $p 'command'
    $state = Get-Text $p 'state'
    $note = Get-Text $p 'note'

    if ([string]::IsNullOrWhiteSpace($command)) {
      Add-F 'R008' $where 'command is required'
    } elseif (Check-Placeholder 'R008' $where 'command' $command) {
      if ($command.Trim().Length -lt 2) { Add-F 'R008' $where 'command is too short to be executable' }
    }

    if ($States -notcontains $state) {
      Add-F 'R008' $where ("state must be one of: " + ($States -join ', ') + "; found '" + $state + "'. 'passed', 'ok', 'done' are not states")
      continue
    }

    $exec = Get-Executor $command
    $present = $null
    if ($state -eq 'run' -or $state -eq 'unverified') { $present = Test-ExecutorPresent $exec }

    switch ($state) {
      'run' {
        $exitText = Get-Text $p 'exit'
        $exitOk = $false
        if ($exitText -match '^-?\d+$') { $exitOk = $true }
        if (-not $exitOk) {
          Add-F 'R009' $where 'state=run requires an integer exit code in "exit"'
        }
        $date = Get-Text $p 'date'
        if ($date -notmatch $DatePattern) {
          Add-F 'R009' $where 'state=run requires "date" as YYYY-MM-DD'
        } else {
          try {
            $d = [datetime]::ParseExact($date, 'yyyy-MM-dd', $null)
            if ($d -gt (Get-Date).Date) { Add-F 'R009' $where ('state=run date ' + $date + ' is in the future') }
          } catch { Add-F 'R009' $where ('state=run date ' + $date + ' is not a real calendar date') }
        }
        if ([string]::IsNullOrWhiteSpace($note) -or $note.Trim().Length -lt 8) {
          Add-F 'R009' $where 'state=run requires a note quoting the observed output (at least 8 characters)'
        }
        if ($present -eq $false) {
          Add-F 'R011' $where ("cannot be state=run: executor '" + $exec.token + "' is not installed on this host; use 'missing' and record the install command")
        } elseif ($null -eq $present) {
          Add-F 'R011' $where ("cannot be state=run: wrapper '" + $exec.token + "' was not proven to exist (pass -ProjectPath)")
        }
      }
      'unverified' {
        if ($present -eq $false) {
          Add-F 'R010' $where ("executor '" + $exec.token + "' is not installed on this host, so the command is not merely unrun - it is 'missing'. An absent tool must never be presented as runnable")
        } elseif ($null -eq $present) {
          Add-W ("$where wrapper '" + $exec.token + "' not proven to exist; no -ProjectPath given")
        }
        $date = Get-Text $p 'date'
        if ($date -ne '' -and $date -notmatch $DatePattern) {
          Add-F 'R010' $where 'date, when present, must be YYYY-MM-DD'
        }
        if ($date -eq '' -or $date -match $DatePattern) { } # date optional for unverified
        if (Get-Text $p 'exit' -ne '') {
          Add-F 'R010' $where 'state=unverified must not carry an exit code - that would be a run claim'
        }
      }
      'missing' {
        if ([string]::IsNullOrWhiteSpace($note)) {
          Add-F 'R012' $where 'state=missing requires the install command in "note"'
        } elseif (Check-Placeholder 'R012' $where 'note' $note) {
          $words = @($note.Trim() -split '\s+' | Where-Object { $_.Length -gt 0 })
          if ($words.Count -lt 2) { Add-F 'R012' $where 'note must be a runnable install command, not a single word' }
        }
      }
      'n/a' {
        if ([string]::IsNullOrWhiteSpace($note) -or $note.Trim().Length -lt 12) {
          Add-F 'R013' $where 'state=n/a requires a note saying why the gate does not exist in this language (at least 12 characters)'
        } elseif (Check-Placeholder 'R013' $where 'note' $note) {
        }
      }
    }
  }
}

# ---------------------------------------------------------------- report
$ok = ($Findings.Count -eq 0)
if ($Json) {
  [pscustomobject]@{
    ok       = $ok
    route    = (Resolve-Path -LiteralPath $Route).Path
    project  = $ProjectPath
    findings = @($Findings)
    warnings = @($Warnings)
  } | ConvertTo-Json -Depth 6
} else {
  foreach ($f in $Findings) {
    Write-Output ("FAIL " + $f.code + " [" + $f.where + "] " + $f.message)
  }
  foreach ($w in $Warnings) {
    Write-Output ("WARN " + $w)
  }
  if ($ok) {
    Write-Output ("PASS " + (Resolve-Path -LiteralPath $Route).Path + " - 0 findings, " + $Warnings.Count + " warning(s)")
  } else {
    Write-Output ("FAIL " + (Resolve-Path -LiteralPath $Route).Path + " - " + $Findings.Count + " finding(s)")
  }
}

if ($ok) { exit 0 } else { exit 1 }
