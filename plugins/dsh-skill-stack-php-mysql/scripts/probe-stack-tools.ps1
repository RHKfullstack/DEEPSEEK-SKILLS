<#
  probe-stack-tools.ps1 -- measure which of the twelve stack commands exist on THIS host.

  The skill's rule is that a row of COMMAND-EVIDENCE.md must state whether the command exists and
  whether it was run. This script produces the existence half from a measurement, so "exists=yes"
  is transcribed rather than recalled.

  It prints a markdown table to stdout. It writes no file unless -OutPath names one (an agent that
  wants a file must put it in the run sink, never at the repo root).

  EXIT CODES
    0  the probe completed (a missing tool is a finding in the table, not an error here)
    2  usage error: -ProjectRoot does not exist

  USAGE
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts\probe-stack-tools.ps1 `
      -ProjectRoot C:\path\to\laravel-app
#>

param(
  [string]$ProjectRoot = '',
  [string]$OutPath = ''
)

$ErrorActionPreference = 'Continue'

function Exit-Usage {
  param([string]$Message)
  Write-Output ('USAGE ERROR: ' + $Message)
  exit 2
}

if ($ProjectRoot -eq '') { $ProjectRoot = (Get-Location).Path }
if (-not (Test-Path -LiteralPath $ProjectRoot -PathType Container)) {
  Exit-Usage ('project root is not a directory: ' + $ProjectRoot)
}
$ProjectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path

# id | how it is found | what is looked up
$targets = @(
  @{ Id = 'php-lint';         Kind = 'path'; Name = 'php' },
  @{ Id = 'composer-validate'; Kind = 'path'; Name = 'composer' },
  @{ Id = 'composer-audit';    Kind = 'path'; Name = 'composer' },
  @{ Id = 'artisan-probe';     Kind = 'file'; Name = 'artisan' },
  @{ Id = 'phpunit';           Kind = 'file'; Name = 'vendor\bin\phpunit' },
  @{ Id = 'pest';              Kind = 'file'; Name = 'vendor\bin\pest' },
  @{ Id = 'pint';              Kind = 'file'; Name = 'vendor\bin\pint' },
  @{ Id = 'phpstan';           Kind = 'file'; Name = 'vendor\bin\phpstan' },
  @{ Id = 'npm';               Kind = 'path'; Name = 'npm' },
  @{ Id = 'vite-build';        Kind = 'path'; Name = 'npm' },
  @{ Id = 'mysql';             Kind = 'path'; Name = 'mysql' },
  @{ Id = 'redis-cli';         Kind = 'path'; Name = 'redis-cli' }
)

# Tools whose version is cheap and safe to ask for. Nothing here can hang on input.
$versionable = @('php', 'composer', 'npm', 'node', 'mysql', 'redis-cli')

$probedVersions = @{}

function Get-ToolVersion {
  param([string]$Name, [string]$ResolvedPath)
  if ($probedVersions.ContainsKey($ResolvedPath)) { return $probedVersions[$ResolvedPath] }
  $text = ''
  if ($versionable -contains $Name) {
    try {
      # exit code is captured before any use of the output; Out-String does not truncate the child
      $out = & $ResolvedPath --version 2>&1 | Out-String
      $code = $LASTEXITCODE
      $lines = @($out.Trim() -split "\r?\n")
      if ($lines.Count -gt 0) { $text = $lines[0].Trim() + ' [exit ' + $code + ']' }
    }
    catch {
      $text = 'version probe threw: ' + $_.Exception.Message
    }
  }
  $probedVersions[$ResolvedPath] = $text
  return $text
}

$rows = @()
foreach ($t in $targets) {
  $exists = 'no'
  $detail = ''

  if ($t.Kind -eq 'path') {
    $cmd = Get-Command $t.Name -ErrorAction SilentlyContinue
    if ($null -ne $cmd) {
      $exists = 'yes'
      $where = $cmd.Source
      if ($where -eq '' -or $null -eq $where) { $where = $cmd.Name }
      $ver = Get-ToolVersion -Name $t.Name -ResolvedPath $where
      $detail = 'Get-Command ' + $t.Name + ' -> ' + $where
      if ($ver -ne '') { $detail = $detail + ' ; ' + $ver }
    }
    else {
      $detail = 'Get-Command ' + $t.Name + ' -> not found on PATH'
    }
  }
  else {
    $full = Join-Path $ProjectRoot $t.Name
    if (Test-Path -LiteralPath $full) {
      $exists = 'yes'
      $detail = 'Test-Path ' + $full + ' -> True'
    }
    else {
      $detail = 'Test-Path ' + $full + ' -> False'
    }
  }

  $rows += [pscustomobject]@{
    Id     = $t.Id
    Exists = $exists
    Detail = $detail
  }
}

$nl = "`r`n"
$sb = New-Object System.Text.StringBuilder
[void]$sb.Append('<!-- host probe ' + (Get-Date -Format 'yyyy-MM-dd HH:mm') + ' | project root ' + $ProjectRoot + ' | host ' + $env:COMPUTERNAME + ' | shell PowerShell ' + $PSVersionTable.PSVersion.ToString() + ' -->' + $nl)
[void]$sb.Append($nl)
[void]$sb.Append('| id | exists | probe |' + $nl)
[void]$sb.Append('|---|---|---|' + $nl)
foreach ($r in $rows) {
  [void]$sb.Append('| ' + $r.Id + ' | ' + $r.Exists + ' | ' + $r.Detail + ' |' + $nl)
}
[void]$sb.Append($nl)
[void]$sb.Append('Missing tools above are UNAVAILABLE rows, not application defects. Write each one into' + $nl)
[void]$sb.Append('COMMAND-EVIDENCE.md with the UNAVAILABLE: marker; never delete the row.' + $nl)

$rendered = $sb.ToString()

if ($OutPath -ne '') {
  $parent = Split-Path -Parent $OutPath
  if ($parent -ne '' -and -not (Test-Path -LiteralPath $parent)) {
    New-Item -ItemType Directory -Force -Path $parent | Out-Null
  }
  # NOT Set-Content -Encoding UTF8: on Windows PowerShell 5.1 that writes a UTF-8 BOM, and a file
  # that feeds a JSON parser (composer.json, package.json, .env) fails with "BOM detected".
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($OutPath, $rendered, $utf8NoBom)
  Write-Output ('wrote ' + $OutPath)
}
else {
  Write-Output $rendered
}

exit 0
