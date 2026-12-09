#requires -Version 5.1
<#
  hardening-gate.ps1 - runnable gate for the senior-system-hardening skill.

  Two halves, one exit code:
    1. SCAN     decides the hardening properties that are readable from files and fails on them.
    2. VERIFY   refuses a run whose hardening-register.json has an unreviewed finding, a claimed
                fix the scanner still reports, an expired acceptance, or an unevidenced live control.

  The live half (effective service config, firewall behaviour, MFA denial, restore drill, drift)
  cannot be decided from a snapshot. This gate records it and requires command + shell + observed
  output + how it was read; it labels those rows "unreplayed" rather than pretending it verified them.

  Exit codes: 0 = pass, 1 = gate failure, 2 = usage or IO error.
  Output: <OutDir>\hardening-gate-result.json and <OutDir>\hardening-report.md (ASCII, no BOM).
  The script never prints a secret value: matched credentials are reported redacted.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true, Position = 0)][string]$Target,
  [string]$Register,
  [string]$OutDir,
  [switch]$InitRegister,
  [switch]$Verify
)

$ErrorActionPreference = 'Stop'
$GATE_VERSION = '1.1.0'
$MAX_FILES    = 8000
$MAX_BYTES    = 1572864

# ---------------------------------------------------------------------------------------------
# Rule catalogue. Severity is fixed here, not in the register: a row cannot be re-tagged to pass.
# ---------------------------------------------------------------------------------------------
$RULES = [ordered]@{
  'SEC-PRIVATE-KEY'    = 'Critical'
  'SEC-DOTENV'         = 'Critical'
  'SEC-TFSTATE'        = 'Critical'
  'SEC-AWS-KEY'        = 'Critical'
  'SEC-LITERAL-CRED'   = 'High'
  'SEC-URL-CRED'       = 'High'
  'CIC-SECRET-PRINT'   = 'Critical'
  'CIC-OIDC-UNSCOPED'  = 'Critical'
  'CIC-IAM-STAR'       = 'High'
  'CIC-SELFHOSTED'     = 'Medium'
  'CIC-DEBUG'          = 'Medium'
  'CTR-PRIVILEGED'     = 'Critical'
  'CTR-DOCKERSOCK'     = 'Critical'
  'CTR-DOCKERD-TCP'    = 'Critical'
  'CTR-HOSTNS'         = 'High'
  'CTR-CAP'            = 'High'
  'CTR-ROOTUSER'       = 'High'
  'CTR-HOSTPATH-ROOT'  = 'High'
  'CTR-DBPORT'         = 'High'
  'CTR-PRIVESC'        = 'Medium'
  'CTR-SECCOMP'        = 'Medium'
  'HOST-SSHD-ROOT'     = 'High'
  'HOST-SSHD-PASSWD'   = 'High'
  'HOST-SSHD-EMPTY'    = 'Critical'
  'HOST-SSHD-WEAK'     = 'Medium'
  'HOST-SUDO-NOPASS'   = 'High'
  'HOST-AUDIT-OFF'     = 'High'
  'TLS-LEGACY'         = 'High'
  'TLS-WEAKCIPHER'     = 'High'
  'TLS-VERIFY-OFF'     = 'Critical'
}

# Live controls: required rows in the register. Order is the order evidence is collected.
$LIVE_CONTROLS = @(
  @{ id = 'LC-BASELINE';  title = 'Asset identity and pre-change state captured before any change'; negative = $false }
  @{ id = 'LC-LISTENERS'; title = 'Listening set enumerated; every socket has a named consumer'; negative = $false }
  @{ id = 'LC-FIREWALL';  title = 'Every layer that can admit traffic enumerated and proven to block'; negative = $true }
  @{ id = 'LC-IDENTITY';  title = 'Privileged accounts enumerated, standing admin reduced, break-glass path documented'; negative = $false }
  @{ id = 'LC-MFA';       title = 'MFA enforced on every administrative path, with a denial transcript'; negative = $false }
  @{ id = 'LC-AUDITLOG';  title = 'Auth, privilege and control-plane events observed arriving at an off-host sink'; negative = $false }
  @{ id = 'LC-RECOVERY';  title = 'A restore drill restored a file and the hash matched'; negative = $false }
  @{ id = 'LC-ROLLBACK';  title = 'Every change has a named rollback command and the smoke suite passed'; negative = $false }
  @{ id = 'LC-DRIFT';     title = 'Hardened state enforced where the next build reads it; running digest matches the reviewed one'; negative = $false }
)

$SKIP_DIR_RX = '(^|/)(\.git|node_modules|vendor|dist|build|\.venv|venv|__pycache__|\.work|coverage|\.next|\.terraform|bin|obj|target|site-packages)(/|$)'
$SKIP_EXT = @('.png', '.jpg', '.jpeg', '.gif', '.ico', '.pdf', '.zip', '.gz', '.tgz', '.7z', '.rar',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.woff', '.woff2', '.ttf', '.eot', '.mp4', '.mp3',
  '.jar', '.class', '.pyc', '.wasm', '.svg', '.lockb', '.xlsx', '.docx', '.pptx', '.sqlite', '.db')
$DOC_RX = '(?i)(^|/)(tests?|specs?|__tests__|fixtures?|samples?|examples?|mocks?|docs?|vendor)/|(^|/)(readme|changelog|license|licence|contributing)[^/]*$'

$PLACEHOLDER_RX = '(?i)(^|\W)(todo|tbd|tba|fixme|xxx+|changeme|placeholder|unknown|n/a)(\W|$)'
$SECRET_VALUE_RX = '(?i)^(changeme|change-?me|example|sample|placeholder|redacted|dummy|fake|test|none|null|true|false|todo|tbd|xxx+|n/a|undefined|secret|password|apikey|changethis|insert|replace|your[_-]?.*)'

# ---------------------------------------------------------------------------------------------
# State
# ---------------------------------------------------------------------------------------------
$script:findings = New-Object System.Collections.ArrayList
$script:warnings = New-Object System.Collections.ArrayList
$script:textCache = @{}
$script:lineCache = @{}
$root = $null

function Fail-Usage([string]$message) {
  Write-Host "hardening-gate: USAGE ERROR - $message" -ForegroundColor Red
  Write-Host "exit 2 (usage/IO). Nothing was scanned or verified; exit 2 is never a pass." -ForegroundColor Red
  exit 2
}

function Write-Utf8([string]$path, [string]$text) {
  $dir = Split-Path -Parent $path
  if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  [System.IO.File]::WriteAllText($path, $text, [System.Text.UTF8Encoding]::new($false))
}

function Get-RelPath([string]$full) {
  $rel = $full.Substring($root.Length)
  $rel = $rel -replace '^[\\/]+', ''
  return ($rel -replace '\\', '/')
}

function Read-TextSafe([string]$full) {
  try { return [System.IO.File]::ReadAllText($full) } catch { return $null }
}

function Get-Text([string]$rel) {
  if ($script:textCache.ContainsKey($rel)) { return $script:textCache[$rel] }
  $full = Join-Path $root ($rel -replace '/', '\')
  $t = Read-TextSafe $full
  $script:textCache[$rel] = $t
  return $t
}

function Get-Lines([string]$rel) {
  # the unary comma keeps PowerShell from unrolling a one-element array into a bare string,
  # which would make $lines[0] a Char and .Trim() fail
  if ($script:lineCache.ContainsKey($rel)) { return ,$script:lineCache[$rel] }
  $t = Get-Text $rel
  if ($null -eq $t) { $script:lineCache[$rel] = @(); return ,$script:lineCache[$rel] }
  $lines = @($t -split "`r?`n")
  $script:lineCache[$rel] = $lines
  return ,$lines
}

function Get-Fingerprint([string]$rule, [string]$file, [string]$key) {
  $s = "$rule|$file|$key"
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $hash = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($s))
  } finally {
    $sha.Dispose()
  }
  $sb = New-Object System.Text.StringBuilder
  for ($i = 0; $i -lt 8; $i++) { [void]$sb.Append($hash[$i].ToString('x2')) }
  return $sb.ToString()
}

# The fingerprint is rule + file + the offending line's text (normalised), not the line number:
# fixing one finding must not re-open every later finding in the same file, and two identical
# defects on one line are one defect. File-level rules key on the file alone.
function Add-Finding {
  param([string]$Rule, [string]$File, [int]$Line, [string]$Evidence, [switch]$FileLevel)
  if (-not $RULES.Contains($Rule)) { throw "internal: unknown rule id $Rule" }
  $ev = $Evidence
  if ($ev.Length -gt 200) { $ev = $ev.Substring(0, 200) + '...' }
  $key = '<file>'
  if (-not $FileLevel) {
    $lines = Get-Lines $File
    if ($Line -ge 1 -and $Line -le $lines.Count) { $key = ($lines[$Line - 1].Trim() -replace '\s+', ' ') }
    if ($key.Length -gt 200) { $key = $key.Substring(0, 200) }
  }
  $fp = Get-Fingerprint $Rule $File $key
  [void]$script:findings.Add([pscustomobject][ordered]@{
      rule        = $Rule
      severity    = $RULES[$Rule]
      file        = $File
      line        = $Line
      evidence    = $ev
      source      = 'scan'
      command     = $null
      fingerprint = $fp
    })
}

function Redact-CredLine([string]$line) {
  $m = [regex]::Match($line, '(?i)^\s*["'']?([A-Za-z0-9_.\-]*(password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|client[_-]?secret|credential)[A-Za-z0-9_.\-]*)["'']?\s*[:=]\s*(.+)$')
  if ($m.Success) { return ($m.Groups[1].Value + ' = <redacted len=' + $m.Groups[3].Value.Trim().Trim('"', "'").Length + '>') }
  return '<redacted>'
}

function Test-Ignored([string]$rel, [string[]]$patterns) {
  if (-not $patterns -or $patterns.Count -eq 0) { return $false }
  $name = ($rel -split '/')[-1]
  foreach ($p in $patterns) {
    $q = $p.Trim()
    if ($q -eq '' -or $q.StartsWith('#') -or $q.StartsWith('!')) { continue }
    $q = $q.TrimEnd('/')
    if ($q -eq '') { continue }
    if ($q -like '*/*') {
      if ($rel -like $q -or $rel -like "$q/*") { return $true }
    } else {
      if ($name -like $q) { return $true }
      if ($rel -like $q) { return $true }
      if ($rel -like "*/$q" -or $rel -like "*/$q/*") { return $true }
    }
  }
  return $false
}

function Test-IsDoc([string]$rel) { return ($rel -match $DOC_RX -or $rel -match '(?i)\.md$') }

# ---------------------------------------------------------------------------------------------
# Scan
# ---------------------------------------------------------------------------------------------
function Invoke-Scan {
  $all = @(Get-ChildItem -LiteralPath $root -Recurse -File -Force -ErrorAction SilentlyContinue |
    Where-Object {
      (Get-RelPath $_.FullName) -notmatch $SKIP_DIR_RX -and
      $SKIP_EXT -notcontains $_.Extension.ToLower() -and
      $_.Length -le $MAX_BYTES
    })
  if ($all.Count -gt $MAX_FILES) {
    [void]$script:warnings.Add("file cap reached: scanned $MAX_FILES of $($all.Count); the scan is incomplete")
    $all = $all[0..($MAX_FILES - 1)]
  }
  $files = @($all | ForEach-Object { Get-RelPath $_.FullName })

  $ignore = @()
  $giPath = Join-Path $root '.gitignore'
  if (Test-Path -LiteralPath $giPath) {
    $ignore = @(Get-Content -LiteralPath $giPath -ErrorAction SilentlyContinue)
  }
  foreach ($rel in $files) {
    $leaf = ($rel -split '/')[-1]
    $text = Get-Text $rel
    if ($null -eq $text) { continue }
    $lines = Get-Lines $rel
    $ignored = Test-Ignored $rel $ignore
    $isDoc = Test-IsDoc $rel

    $isWorkflow = ($rel -match '(?i)^\.github/workflows/.*\.ya?ml$') -or ($leaf -match '(?i)^\.gitlab-ci\.ya?ml$')
    $isCompose = ($leaf -match '(?i)^(docker-)?compose.*\.ya?ml$')
    $isDockerfile = ($leaf -match '(?i)^(Dockerfile|Containerfile)(\..+)?$') -or ($leaf -match '(?i)\.(dockerfile|containerfile)$')
    $isYaml = ($leaf -match '(?i)\.ya?ml$')
    $isK8s = $isYaml -and ($text -match '(?m)^\s*apiVersion\s*:') -and ($text -match '(?m)^\s*kind\s*:')
    $isTerraform = ($leaf -match '(?i)\.tf$') -or ($leaf -match '(?i)\.tfvars$')
    $isJson = ($leaf -match '(?i)\.json$') -or ($leaf -match '(?i)^\.npmrc$')
    $isPlainText = -not ($leaf -match '(?i)\.(md|txt|log)$')

    # ---------------- A. secret material in the tree ----------------
    if (-not $ignored) {
      $privName = $leaf -match '(?i)^id_(rsa|dsa|ecdsa|ed25519)$' -or
        $leaf -match '(?i)\.(key|p12|pfx|jks|keystore|p8|ppk|ovpn|kdbx)$' -or
        $leaf -match '(?i)^(\.pgpass|\.htpasswd|\.netrc|\.npmrc)$' -or
        $leaf -match '(?i)^kubeconfig$'
      $hasPemBlock = $text -match '-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----'
      if ($privName -and $leaf -notmatch '(?i)\.pub$') {
        Add-Finding 'SEC-PRIVATE-KEY' $rel 1 "private key material present and not ignored: $rel" -FileLevel
      } elseif ($hasPemBlock -and -not $isDoc) {
        $ln = 0
        for ($i = 0; $i -lt $lines.Count; $i++) {
          if ($lines[$i] -match '-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----') { $ln = $i + 1; break }
        }
        Add-Finding 'SEC-PRIVATE-KEY' $rel $ln 'inline private key block in a tracked-tree file'
      }
      if ($leaf -match '(?i)^\.env(\..+)?$' -and $leaf -notmatch '(?i)\.(example|sample|template|dist)$') {
        Add-Finding 'SEC-DOTENV' $rel 1 "environment file present and not ignored: $rel" -FileLevel
      }
      if ($leaf -match '(?i)\.tfstate(\.backup)?$') {
        Add-Finding 'SEC-TFSTATE' $rel 1 "terraform state present and not ignored: $rel (plaintext resource attributes and secrets)" -FileLevel
      }
    }

    if (-not $isDoc) {
      $m = [regex]::Match($text, '\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b')
      if ($m.Success) {
        $lineNo = 1
        for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i] -match '\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b') { $lineNo = $i + 1; break } }
        Add-Finding 'SEC-AWS-KEY' $rel $lineNo 'AWS access key id literal (redacted: AKIA<redacted>, 20 chars)'
      }

      if ($isPlainText) {
        for ($i = 0; $i -lt $lines.Count; $i++) {
          $line = $lines[$i]
          if ($line.Length -gt 400) { continue }
          # the trailing lookahead rejects a regex/pattern literal (a real value is not followed by a
          # character class or group opener), which is how a detector string in a scanner source reads
          $mm = [regex]::Match($line, '(?i)["'']?([A-Za-z0-9_.\-]*(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|client[_-]?secret|credential)[A-Za-z0-9_.\-]*)["'']?\s*[:=]\s*["'']?([A-Za-z0-9_./+=\-]{8,})(?![\[\(\{\\])')
          if (-not $mm.Success) { continue }
          $val = $mm.Groups[2].Value
          if ($val -match $SECRET_VALUE_RX) { continue }
          if ($val -match '^\$|^\{|^%|^<|^\{\{|^\*|^\(') { continue }
          if ($val -match '[()]') { continue }
          Add-Finding 'SEC-LITERAL-CRED' $rel ($i + 1) ('literal credential: ' + (Redact-CredLine $line))
        }

        $um = [regex]::Match($text, '(?i)\b[a-z][a-z0-9+.\-]*://[^/\s:@]+:(?!<redacted>)[^/\s@]+@[^\s"'']+')
        if ($um.Success) {
          $lineNo = 1
          for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i] -match '(?i)\b[a-z][a-z0-9+.\-]*://[^/\s:@]+:[^/\s@]+@') { $lineNo = $i + 1; break } }
          Add-Finding 'SEC-URL-CRED' $rel $lineNo 'credential embedded in a URL (userinfo redacted)'
        }
      }
    }

    # ---------------- B. CI/CD trust and pipeline secrets ----------------
    if ($isWorkflow) {
      for ($i = 0; $i -lt $lines.Count; $i++) {
        $line = $lines[$i]
        if ($line -match '(?i)(echo|printf|write-host|write-output|set\s+-x)[^\r\n]*\bsecrets\.') {
          Add-Finding 'CIC-SECRET-PRINT' $rel ($i + 1) 'a pipeline step prints a secret expression to the log'
          continue
        }
        if ($line -match '\$\{\{\s*secrets\.[A-Za-z0-9_]+\s*\}\}[^\r\n]*(>>|>\s)' -or $line -match '\$\{\{\s*secrets\.[A-Za-z0-9_]+\s*\}\}[^\r\n]*\|\s*tee') {
          Add-Finding 'CIC-SECRET-PRINT' $rel ($i + 1) 'a secret expression is written to a file or a tee sink'
          continue
        }
        if ($line -match '(?i)\b(ACTIONS_STEP_DEBUG|ACTIONS_RUNNER_DEBUG)\b\s*[:=]\s*["'']?true') {
          Add-Finding 'CIC-DEBUG' $rel ($i + 1) 'runner step debug logging enabled: step traces can expose expanded values'
          continue
        }
        if ($line -match '(?i)runs-on\s*:\s*.*self-hosted') {
          Add-Finding 'CIC-SELFHOSTED' $rel ($i + 1) 'self-hosted runner declared: a persistent runner is remote code execution as its user'
        }
      }
    }

    $oidc = $text -match '(?i)AssumeRoleWithWebIdentity'
    if ($oidc -and -not $isDoc) {
      $hasSub = $text -match '(?i)(:[a-z0-9]+:sub\b|"sub"\s*:|\bsub\b\s*[:=])'
      $hasRepo = $text -match 'repo:'
      if (-not ($hasSub -and $hasRepo) -or $text -match '"Principal"\s*:\s*"\*"') {
        $lineNo = 1
        for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i] -match '(?i)AssumeRoleWithWebIdentity') { $lineNo = $i + 1; break } }
        Add-Finding 'CIC-OIDC-UNSCOPED' $rel $lineNo 'OIDC trust policy without a repo-scoped sub condition (any repository that can reach the provider may assume it)'
      }
    }

    if (($isJson -or $isTerraform -or $isYaml) -and -not $isDoc) {
      $looksLikePolicy = $text -match '(?i)"Statement"\s*:' -or $text -match '(?i)^\s*statement\s*\{' -or $text -match '(?i)assume_role_policy'
      if ($looksLikePolicy -and ($text -match '(?i)"Action"\s*:\s*\[?\s*"\*"' -or $text -match '(?i)\baction\s*=\s*"\*"')) {
        $lineNo = 1
        for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i] -match '(?i)"Action"\s*:\s*\[?\s*"\*"|\baction\s*=\s*"\*"') { $lineNo = $i + 1; break } }
        Add-Finding 'CIC-IAM-STAR' $rel $lineNo 'IAM statement allows Action "*" (confirm Effect: a Deny statement is a false positive)'
      }
    }

    # ---------------- C. container runtime ----------------
    if ($isYaml -or $isDockerfile -or $isTerraform -or $isJson) {
      for ($i = 0; $i -lt $lines.Count; $i++) {
        $line = $lines[$i]
        if ($line.Length -gt 400) { continue }
        if ($line -match '(?i)\bprivileged\s*:\s*true') {
          Add-Finding 'CTR-PRIVILEGED' $rel ($i + 1) 'container runs privileged: full host device and kernel access'
          continue
        }
        if ($line -match '(?i)docker\.sock') {
          Add-Finding 'CTR-DOCKERSOCK' $rel ($i + 1) 'the container runtime socket is mounted into a container: root-equivalent access'
          continue
        }
        if ($line -match '(?i)(-H\s+tcp://|"hosts"\s*:\s*\[\s*"tcp://|DOCKER_HOST\s*=\s*["'']?tcp://)') {
          Add-Finding 'CTR-DOCKERD-TCP' $rel ($i + 1) 'the container daemon is reachable over TCP: unauthenticated root-equivalent API'
          continue
        }
        if ($line -match '(?i)\b(network_mode|pid|ipc|userns_mode)\s*:\s*["'']?host["'']?\s*$' -or $line -match '(?i)\b(hostNetwork|hostPID|hostIPC)\s*:\s*true') {
          Add-Finding 'CTR-HOSTNS' $rel ($i + 1) 'host namespace shared with the container: the container escapes the namespace boundary'
          continue
        }
        if ($line -match '(?i)\b(SYS_ADMIN|SYS_PTRACE|SYS_MODULE|NET_ADMIN|NET_RAW|DAC_READ_SEARCH)\b' -and $text -match '(?i)(cap_add|capabilities|cap_drop)') {
          Add-Finding 'CTR-CAP' $rel ($i + 1) 'dangerous Linux capability added to the container'
          continue
        }
        if ($line -match '(?i)^\s*user\s*:\s*["'']?(root|0)(:\d+)?["'']?\s*$' -or $line -match '(?i)\brunAsUser\s*:\s*0\s*$' -or $line -match '(?i)\brunAsNonRoot\s*:\s*false') {
          Add-Finding 'CTR-ROOTUSER' $rel ($i + 1) 'the workload is configured to run as uid 0'
          continue
        }
        if ($line -match '(?i)allowPrivilegeEscalation\s*:\s*true') {
          Add-Finding 'CTR-PRIVESC' $rel ($i + 1) 'allowPrivilegeEscalation: true (setuid/setcap binaries can raise privilege)'
          continue
        }
        if ($line -match '(?i)(seccomp|apparmor)\s*[:=]\s*["'']?unconfined') {
          Add-Finding 'CTR-SECCOMP' $rel ($i + 1) 'mandatory access control disabled for the container (unconfined)'
          continue
        }
        if ($line -match '(?i)hostPath\s*:' -and ($text -match '(?i)path\s*:\s*["'']?(/var/run|/etc|/proc|/)(?=\s|["'']|/|$)')) {
          Add-Finding 'CTR-HOSTPATH-ROOT' $rel ($i + 1) 'hostPath mount of a sensitive host directory'
          continue
        }
        if ($isCompose) {
          $pm = [regex]::Match($line, '^\s*-\s*["'']?(?:(\d{1,3}(?:\.\d{1,3}){3}):)?(\d{2,5}):(\d{2,5})["'']?\s*$')
          if ($pm.Success) {
            $hostIp = $pm.Groups[1].Value
            $containerPort = [int]$pm.Groups[3].Value
            $dbPorts = @(5432, 3306, 6379, 27017, 9200, 9300, 5672, 11211, 5984, 9042, 2379, 8500)
            if (($dbPorts -contains $containerPort) -and ($hostIp -eq '' -or $hostIp -eq '0.0.0.0')) {
              Add-Finding 'CTR-DBPORT' $rel ($i + 1) "database port $containerPort published on every interface"
            }
          }
        }
      }
      if ($isDockerfile) {
        $lastFrom = -1
        for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i] -match '(?i)^\s*FROM\s') { $lastFrom = $i } }
        $userLine = -1; $userVal = ''
        for ($i = $lastFrom + 1; $i -lt $lines.Count; $i++) {
          if ($lines[$i] -match '(?i)^\s*USER\s+(.+)$') { $userLine = $i; $userVal = $Matches[1].Trim() }
        }
        if ($userLine -lt 0) {
          Add-Finding 'CTR-ROOTUSER' $rel 1 'final image stage declares no USER directive (the container runs as root)' -FileLevel
        } elseif ($userVal -match '(?i)^(root|0)(:|$)') {
          Add-Finding 'CTR-ROOTUSER' $rel ($userLine + 1) "USER $userVal (the container runs as root)"
        }
      }
    }

    # ---------------- D. remote access, privilege, audit ----------------
    if (-not $isDoc) {
      $isSshd = ($leaf -match '(?i)^sshd(_config)?(\..*)?$') -or ($leaf -match '(?i)sshd.*\.conf$') -or ($text -match '(?m)^\s*(PermitRootLogin|PasswordAuthentication|PermitEmptyPasswords)\s')
      if ($isSshd) {
        for ($i = 0; $i -lt $lines.Count; $i++) {
          $line = $lines[$i]
          if ($line -match '(?im)^\s*PermitRootLogin\s+yes\s*$') { Add-Finding 'HOST-SSHD-ROOT' $rel ($i + 1) 'PermitRootLogin yes'; continue }
          if ($line -match '(?im)^\s*PasswordAuthentication\s+yes\s*$') { Add-Finding 'HOST-SSHD-PASSWD' $rel ($i + 1) 'PasswordAuthentication yes'; continue }
          if ($line -match '(?im)^\s*PermitEmptyPasswords\s+yes\s*$') { Add-Finding 'HOST-SSHD-EMPTY' $rel ($i + 1) 'PermitEmptyPasswords yes'; continue }
          if ($line -match '(?i)\b(KexAlgorithms|Ciphers|MACs)\b' -and $line -match '(?i)(3des-cbc|arcfour|blowfish-cbc|cast128-cbc|diffie-hellman-group1-sha1|diffie-hellman-group14-sha1|hmac-md5|hmac-sha1-96)') {
            Add-Finding 'HOST-SSHD-WEAK' $rel ($i + 1) 'a broken SSH algorithm is enabled'
          }
        }
      }

      $isSudoers = ($leaf -match '(?i)^sudoers') -or ($rel -match '(?i)/sudoers\.d/')
      if ($isSudoers -and $text -match '(?i)NOPASSWD\s*:\s*ALL') {
        $lineNo = 1
        for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i] -match '(?i)NOPASSWD\s*:\s*ALL') { $lineNo = $i + 1; break } }
        Add-Finding 'HOST-SUDO-NOPASS' $rel $lineNo 'passwordless full sudo: any process that lands in that account becomes root'
      }

      $isAudit = ($leaf -match '(?i)^audit\.rules$') -or ($leaf -match '(?i)^auditd\.conf$') -or ($leaf -match '(?i)^auditd?\.rules$')
      if ($isAudit) {
        if ($text -match '(?m)^\s*-e\s+0\b' -or $text -match '(?i)max_log_file_action\s*=\s*ignore') {
          $lineNo = 1
          for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i] -match '(?m)^\s*-e\s+0\b' -or $lines[$i] -match '(?i)max_log_file_action\s*=\s*ignore') { $lineNo = $i + 1; break } }
          Add-Finding 'HOST-AUDIT-OFF' $rel $lineNo 'audit is disabled or its log is discarded'
        }
      }
    }

    # ---------------- E. transport ----------------
    $isTlsConf = ($text -match '(?i)(ssl_protocols|SSLCipherSuite|ssl_ciphers)') -and -not $isDoc
    if ($isTlsConf) {
      for ($i = 0; $i -lt $lines.Count; $i++) {
        $line = $lines[$i]
        if ($line -match '(?i)(ssl_protocols|SSLProtocol)[^;\r\n]*(TLSv1(?!\.\d)|TLSv1\.1|SSLv3|SSLv2)') {
          Add-Finding 'TLS-LEGACY' $rel ($i + 1) 'a deprecated TLS protocol is enabled on the listener'
          continue
        }
        # a leading '!' excludes a suite, so strip exclusions before deciding (HIGH:!aNULL:!MD5 is good)
        $cipherScan = $line -replace '![A-Za-z0-9_\-]+', ''
        if (($cipherScan -match '(?i)(ssl_ciphers|SSLCipherSuite)') -and ($cipherScan -match '(?i)(RC4|3DES|DES-CBC|NULL|EXPORT|MD5|aNULL|eNULL)')) {
          Add-Finding 'TLS-WEAKCIPHER' $rel ($i + 1) 'a broken TLS cipher suite is enabled (enabled, not excluded with !)'
        }
      }
    }

    if (-not $isDoc -and $isPlainText) {
      for ($i = 0; $i -lt $lines.Count; $i++) {
        $line = $lines[$i]
        if ($line.Length -gt 400) { continue }
        if ($line -match '(?i)NODE_TLS_REJECT_UNAUTHORIZED\s*[=:]\s*["'']?0' -or
          $line -match '(?i)\bverify\s*=\s*False\b' -or
          $line -match '(?i)insecure_skip_verify\s*:\s*true' -or
          $line -match '(?i)ssl_verify\s*[=:]\s*(false|no|off)\b' -or
          $line -match '(?i)\bcurl\b[^|\r\n]*\s(-k|--insecure)\b') {
          Add-Finding 'TLS-VERIFY-OFF' $rel ($i + 1) 'certificate verification is disabled in this configuration'
        }
      }
    }
  }

  # stable, de-duplicated order
  $seen = New-Object System.Collections.Generic.HashSet[string]
  $unique = New-Object System.Collections.ArrayList
  foreach ($f in ($script:findings | Sort-Object @{ Expression = { $_.severity } }, file, line)) {
    if ($seen.Add($f.fingerprint)) { [void]$unique.Add($f) }
  }
  $script:findings = $unique
  $script:filesScanned = $files.Count
}

# ---------------------------------------------------------------------------------------------
# Register
# ---------------------------------------------------------------------------------------------
function New-LiveControlRow($spec) {
  return [pscustomobject][ordered]@{
    id                = $spec.id
    title             = $spec.title
    state             = $null
    command           = $null
    shell             = $null
    observed          = $null
    read_from         = $null
    effective_command = $null
    negative_test     = $null
    reason            = $null
  }
}

function New-Register {
  return [pscustomobject][ordered]@{
    schema        = 'hardening-register/1'
    gate_version  = $GATE_VERSION
    meta          = [pscustomobject][ordered]@{
      asset       = $null
      environment = $null
      captured_at = $null
      captured_by = $null
      git_commit  = $null
      note        = $null
    }
    findings      = @()
    live_controls = @($LIVE_CONTROLS | ForEach-Object { New-LiveControlRow $_ })
  }
}

function Merge-Register($existing) {
  $reg = New-Register
  $reg.gate_version = $GATE_VERSION
  if ($existing) {
    if ($existing.meta) {
      foreach ($k in @('asset', 'environment', 'captured_at', 'captured_by', 'git_commit', 'note')) {
        if ($existing.meta.PSObject.Properties[$k]) { $reg.meta.$k = $existing.meta.$k }
      }
    }
    # keep live-control evidence the owner already recorded
    foreach ($row in @($existing.live_controls)) {
      if (-not $row -or -not $row.id) { continue }
      $target = $reg.live_controls | Where-Object { $_.id -eq $row.id } | Select-Object -First 1
      if ($target) {
        foreach ($k in @('state', 'command', 'shell', 'observed', 'read_from', 'effective_command', 'negative_test', 'reason')) {
          if ($row.PSObject.Properties[$k]) { $target.$k = $row.$k }
        }
      }
    }
  }
  # findings: keep existing dispositions, add what the scan just found
  $kept = New-Object System.Collections.ArrayList
  $known = New-Object System.Collections.Generic.HashSet[string]
  foreach ($row in @($existing.findings)) {
    if (-not $row -or -not $row.fingerprint) { continue }
    [void]$known.Add($row.fingerprint)
    [void]$kept.Add($row)
  }
  foreach ($f in $script:findings) {
    if ($known.Contains($f.fingerprint)) { continue }
    [void]$kept.Add([pscustomobject][ordered]@{
        rule        = $f.rule
        severity    = $f.severity
        file        = $f.file
        line        = $f.line
        evidence    = $f.evidence
        source      = $f.source
        command     = $f.command
        fingerprint = $f.fingerprint
        disposition = $null
        owner       = $null
        note        = $null
        control     = $null
        expiry      = $null
      })
  }
  $reg.findings = @($kept | Sort-Object @{ Expression = { $_.severity } }, file, line)
  return $reg
}

function Get-RegisterPath {
  if ($Register) { return $Register }
  return (Join-Path $root 'docs\security\hardening-register.json')
}

function Read-RegisterFile([string]$path) {
  if (-not (Test-Path -LiteralPath $path)) { return $null }
  $raw = Read-TextSafe $path
  if ($null -eq $raw -or $raw.Trim() -eq '') { Fail-Usage "register is empty: $path" }
  try { return ($raw | ConvertFrom-Json) } catch { Fail-Usage "register is not valid JSON: $path ($($_.Exception.Message))" }
}

function Test-Blank([object]$value) {
  if ($null -eq $value) { return $true }
  $s = ([string]$value).Trim()
  if ($s -eq '') { return $true }
  if ($s -match $PLACEHOLDER_RX) { return $true }
  return $false
}

function Test-DateFuture([object]$value) {
  if (Test-Blank $value) { return $false }
  $d = [datetime]::MinValue
  if (-not [datetime]::TryParse([string]$value, [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::AssumeLocal, [ref]$d)) { return $false }
  return ($d.Date -ge (Get-Date).Date)
}

# ---------------------------------------------------------------------------------------------
# Verify
# ---------------------------------------------------------------------------------------------
$script:violations = New-Object System.Collections.ArrayList
$script:notes = New-Object System.Collections.ArrayList

function Add-Violation([string]$code, [string]$message) {
  [void]$script:violations.Add([pscustomobject]@{ code = $code; message = $message })
}

function Invoke-Verify($reg, [string]$registerPath) {
  if (-not $reg) {
    Add-Violation 'V-REGISTER-MISSING' "no register at $registerPath - run with -InitRegister, then disposition every row"
    return
  }
  if ($reg.schema -ne 'hardening-register/1') {
    Add-Violation 'V-SCHEMA' "register schema is '$($reg.schema)', expected hardening-register/1"
  }
  foreach ($k in @('asset', 'environment', 'captured_at', 'captured_by')) {
    $v = $null
    if ($reg.meta -and $reg.meta.PSObject.Properties[$k]) { $v = $reg.meta.$k }
    if (Test-Blank $v) { Add-Violation 'V-META' "meta.$k is empty or a placeholder - name the asset, the environment and who captured the baseline" }
  }
  if ($reg.meta -and -not (Test-Blank $reg.meta.captured_at)) {
    $d = [datetime]::MinValue
    if (-not [datetime]::TryParse([string]$reg.meta.captured_at, [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::AssumeLocal, [ref]$d)) {
      Add-Violation 'V-META-DATE' "meta.captured_at '$($reg.meta.captured_at)' is not a parseable date"
    }
  }

  $current = @{}
  foreach ($f in $script:findings) { $current[$f.fingerprint] = $f }
  $inRegister = @{}
  $today = (Get-Date).Date
  $counts = @{ fix = 0; accept = 0; 'false-positive' = 0; closed = 0; open = 0; expiring = 0 }

  foreach ($row in @($reg.findings)) {
    if (-not $row) { continue }
    $label = "$($row.rule) $($row.file):$($row.line)"
    $inRegister[$row.fingerprint] = $true

    if ($row.source -eq 'manual') {
      if (Test-Blank $row.command) { Add-Violation 'V-MANUAL-COMMAND' "$label is a manual row with no command - record the command that observes it" }
    }

    $disp = ([string]$row.disposition).Trim().ToLowerInvariant()
    if ($current.ContainsKey($row.fingerprint)) {
      # severity belongs to the rule catalogue; a register may not lower it to pass
      $live = $current[$row.fingerprint].severity
      if ($row.severity -and ([string]$row.severity).Trim() -ne [string]$live) {
        Add-Violation 'V-SEVERITY' "$label is recorded as $($row.severity) but the rule is $live - severity is not editable in the register"
      }
    }
    if (Test-Blank $row.disposition) {
      Add-Violation 'V-FIND-DISP' "$label has no disposition (fix | accept | false-positive)"
      $counts.open++
      continue
    }
    if (@('fix', 'accept', 'false-positive') -notcontains $disp) {
      Add-Violation 'V-FIND-DISP' "$label has disposition '$($row.disposition)'; allowed: fix | accept | false-positive"
      $counts.open++
      continue
    }
    if (Test-Blank $row.owner) { Add-Violation 'V-FIND-OWNER' "$label is dispositioned '$disp' with no owner" }

    if ($disp -eq 'fix') {
      if ($row.source -eq 'manual') {
        if (Test-Blank $row.note) { Add-Violation 'V-FIND-NOTE' "$label claims a fix with no note recording what was run" }
        [void]$script:notes.Add("operator-asserted fix: $label")
      } elseif ($current.ContainsKey($row.fingerprint)) {
        Add-Violation 'V-FIND-FIXED-PRESENT' "$label claims fix, but the scan still reports it - the fix is unproven"
        $counts.open++
      } else {
        $counts.fix++
      }
    } elseif ($disp -eq 'accept') {
      if (Test-Blank $row.control) { Add-Violation 'V-FIND-CONTROL' "$label is accepted with no compensating control" }
      if (Test-Blank $row.expiry) {
        Add-Violation 'V-FIND-EXPIRY' "$label is accepted with no expiry date"
      } elseif (-not (Test-DateFuture $row.expiry)) {
        Add-Violation 'V-FIND-EXPIRED' "$label expired on $($row.expiry) - re-review it, do not extend it silently"
      } else {
        $exp = [datetime]::Parse([string]$row.expiry, [System.Globalization.CultureInfo]::InvariantCulture)
        if (($exp.Date - $today).TotalDays -le 30) { $counts.expiring++ }
        $counts.accept++
      }
      if (Test-Blank $row.note) { Add-Violation 'V-FIND-NOTE' "$label is accepted with no note" }
    } else {
      if (Test-Blank $row.note) { Add-Violation 'V-FIND-NOTE' "$label is false-positive with no reason naming the check that cleared it" }
      $counts.'false-positive'++
    }
  }

  foreach ($f in $script:findings) {
    if (-not $inRegister.ContainsKey($f.fingerprint)) {
      Add-Violation 'V-UNREVIEWED' "$($f.rule) $($f.file):$($f.line) is not in the register - re-run -InitRegister and disposition it"
      $counts.open++
    }
  }

  $seen = @{}
  foreach ($spec in $LIVE_CONTROLS) {
    $row = @($reg.live_controls) | Where-Object { $_ -and $_.id -eq $spec.id } | Select-Object -First 1
    if (-not $seen.ContainsKey($spec.id)) { [void]$seen.Add($spec.id, $true) }
    if (-not $row) {
      Add-Violation 'V-LIVE-MISSING' "$($spec.id) is missing from the register - it is required for every target"
      continue
    }
    $state = ([string]$row.state).Trim().ToLowerInvariant()
    if ($state -eq 'verified') {
      foreach ($k in @('command', 'shell', 'observed', 'read_from')) {
        if (Test-Blank $row.$k) { Add-Violation 'V-LIVE-EVIDENCE' "$($spec.id) is verified but $k is empty" }
      }
      $rf = ([string]$row.read_from).Trim().ToLowerInvariant()
      if ($rf -and $rf -ne 'effective' -and $rf -ne 'file') { Add-Violation 'V-LIVE-READFROM' "$($spec.id) read_from must be 'effective' or 'file', not '$($row.read_from)'" }
      if ($rf -eq 'file' -and (Test-Blank $row.effective_command)) {
        Add-Violation 'V-LIVE-EFFECTIVE' "$($spec.id) was read from a file - add effective_command (e.g. 'sshd -T') proving the running service agrees; a file is intent, not state"
      }
      if ($spec.negative -and (Test-Blank $row.negative_test)) {
        Add-Violation 'V-LIVE-NEGATIVE' "$($spec.id) needs negative_test: the attempt that was refused, with its output - a control that never blocked is unverified"
      }
    } elseif ($state -eq 'not-applicable') {
      if (Test-Blank $row.reason) { Add-Violation 'V-LIVE-NA-REASON' "$($spec.id) is not-applicable with no reason naming what does not exist here" }
    } else {
      Add-Violation 'V-LIVE-STATE' "$($spec.id) is unevidenced (state must be 'verified' or 'not-applicable' with a reason)"
    }
  }

  return $counts
}

# ---------------------------------------------------------------------------------------------
# Report
# ---------------------------------------------------------------------------------------------
function Get-ConsoleTable($findings) {
  $out = New-Object System.Collections.ArrayList
  foreach ($f in $findings) {
    [void]$out.Add(("  {0,-8} {1,-20} {2}:{3}" -f $f.severity, $f.rule, $f.file, $f.line))
  }
  return $out
}

function New-ReportMarkdown($reg, $counts, [string]$result, [int]$exitCode, [string]$registerPath) {
  $sb = New-Object System.Text.StringBuilder
  $asset = 'unspecified'
  if ($reg -and $reg.meta -and -not (Test-Blank $reg.meta.asset)) { $asset = [string]$reg.meta.asset }
  $envName = 'unspecified'
  if ($reg -and $reg.meta -and -not (Test-Blank $reg.meta.environment)) { $envName = [string]$reg.meta.environment }

  [void]$sb.AppendLine("# Hardening register - $asset ($envName)")
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine("Generated by hardening-gate.ps1 v$GATE_VERSION. This file is output, not authored: edit the register and re-run the gate.")
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('| Field | Value |')
  [void]$sb.AppendLine('|---|---|')
  [void]$sb.AppendLine("| Result | **$result** (exit $exitCode) |")
  [void]$sb.AppendLine("| Target | ``$root`` |")
  [void]$sb.AppendLine("| Files scanned | $($script:filesScanned) |")
  [void]$sb.AppendLine("| Rules | $($RULES.Count) |")
  [void]$sb.AppendLine("| Register | ``$registerPath`` |")
  if ($reg -and $reg.meta) {
    [void]$sb.AppendLine("| Captured at | $($reg.meta.captured_at) |")
    [void]$sb.AppendLine("| Captured by | $($reg.meta.captured_by) |")
    [void]$sb.AppendLine("| Commit | $($reg.meta.git_commit) |")
  }
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine("## Findings ($($script:findings.Count))")
  [void]$sb.AppendLine('')
  if ($script:findings.Count -eq 0) {
    [void]$sb.AppendLine('No rule fired on the files scanned. This does not clear the live controls below.')
  } else {
    [void]$sb.AppendLine('| Rule | Sev | Location | Evidence |')
    [void]$sb.AppendLine('|---|---|---|---|')
    foreach ($f in $script:findings) {
      $ev = ([string]$f.evidence) -replace '\|', '\|'
      [void]$sb.AppendLine("| $($f.rule) | $($f.severity) | ``$($f.file):$($f.line)`` | $ev |")
    }
  }
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('## Dispositions')
  [void]$sb.AppendLine('')
  if (-not $reg -or @($reg.findings).Count -eq 0) {
    [void]$sb.AppendLine('No register rows.')
  } else {
    [void]$sb.AppendLine('| Rule | Location | Disposition | Owner | Note |')
    [void]$sb.AppendLine('|---|---|---|---|---|')
    foreach ($row in @($reg.findings)) {
      $disp = ([string]$row.disposition).Trim()
      if ($disp -eq '') { $disp = 'UNREVIEWED' }
      $note = ([string]$row.note) -replace '\|', '\|'
      [void]$sb.AppendLine("| $($row.rule) | ``$($row.file):$($row.line)`` | $disp | $($row.owner) | $note |")
    }
  }
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine("## Live controls ($(@($LIVE_CONTROLS).Count) required)")
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('| Control | State | Read from | Command | Observed |')
  [void]$sb.AppendLine('|---|---|---|---|---|')
  foreach ($spec in $LIVE_CONTROLS) {
    $row = $null
    if ($reg) { $row = @($reg.live_controls) | Where-Object { $_ -and $_.id -eq $spec.id } | Select-Object -First 1 }
    $state = 'MISSING'; $rf = ''; $cmd = ''; $obs = ''
    if ($row) {
      $state = ([string]$row.state).Trim()
      if ($state -eq '') { $state = 'UNVERIFIED' }
      $rf = [string]$row.read_from
      $cmd = ([string]$row.command) -replace '\|', '\|'
      $obs = ([string]$row.observed) -replace '\|', '\|'
      if ($obs.Length -gt 120) { $obs = $obs.Substring(0, 120) + '...' }
    }
    [void]$sb.AppendLine("| $($spec.id) | $state | $rf | $cmd | $obs |")
  }
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('## Operator-asserted evidence (not replayed by this gate)')
  [void]$sb.AppendLine('')
  if ($script:notes.Count -eq 0) { [void]$sb.AppendLine('None.') } else { foreach ($n in $script:notes) { [void]$sb.AppendLine("- $n") } }
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('## Gate violations')
  [void]$sb.AppendLine('')
  if ($script:violations.Count -eq 0) { [void]$sb.AppendLine('None.') } else { foreach ($v in $script:violations) { [void]$sb.AppendLine("- **$($v.code)** - $($v.message)") } }
  if ($script:warnings.Count -gt 0) {
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine('## Warnings')
    [void]$sb.AppendLine('')
    foreach ($w in $script:warnings) { [void]$sb.AppendLine("- $w") }
  }
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('## What this gate did not decide')
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('The live-control rows above are recorded, not observed by this process. The gate checks that each row names a command, a shell, how it was read and the output; it cannot prove the output came from the named host. Re-run the command to replay it.')
  return $sb.ToString()
}

# ---------------------------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------------------------
$resolved = $null
try { $resolved = (Resolve-Path -LiteralPath $Target -ErrorAction Stop).ProviderPath } catch { Fail-Usage "target path does not exist: $Target" }
if (-not (Test-Path -LiteralPath $resolved -PathType Container)) { Fail-Usage "target is not a directory: $resolved" }
$root = $resolved.TrimEnd('\', '/')

if (-not $OutDir) { $OutDir = Join-Path $root ('.work\' + (Get-Date -Format 'yyyy-MM-dd') + '-hardening\out') }
$OutDir = [System.IO.Path]::GetFullPath($OutDir)
if (-not (Test-Path -LiteralPath $OutDir)) { New-Item -ItemType Directory -Force -Path $OutDir | Out-Null }

$registerPath = Get-RegisterPath
$registerPath = [System.IO.Path]::GetFullPath($registerPath)

if ($Verify -and -not (Test-Path -LiteralPath $registerPath)) {
  Fail-Usage "no register at $registerPath - run with -InitRegister first, then disposition the rows"
}

Write-Host "hardening-gate v$GATE_VERSION  target=$root  out=$OutDir"

$scanError = $null
try {
  Invoke-Scan
} catch {
  $scanError = $_.Exception.Message
}
if ($scanError) { Fail-Usage "scan failed: $scanError" }

$bySeverity = @{ Critical = 0; High = 0; Medium = 0 }
foreach ($f in $script:findings) { $bySeverity[$f.severity]++ }

Write-Host ("scan: {0} files, {1} rules, findings {2} (Critical {3}, High {4}, Medium {5})" -f `
    $script:filesScanned, $RULES.Count, $script:findings.Count, $bySeverity.Critical, $bySeverity.High, $bySeverity.Medium)
foreach ($line in (Get-ConsoleTable $script:findings)) { Write-Host $line }

$mode = 'scan'
$reg = $null
$counts = $null
$exitCode = 0
$result = 'FAIL'

if ($InitRegister) {
  $mode = 'init'
  $existing = Read-RegisterFile $registerPath
  $reg = Merge-Register $existing
  $json = $reg | ConvertTo-Json -Depth 10
  Write-Utf8 $registerPath $json
  Write-Host "register written: $registerPath ($(@($reg.findings).Count) findings, $(@($reg.live_controls).Count) live controls)"
  $counts = Invoke-Verify $reg $registerPath
  $exitCode = 1
  $result = 'FAIL'
  Write-Host 'register initialised - every row is still owed a disposition and every live control is unevidenced' -ForegroundColor Yellow
} elseif ($Verify) {
  $mode = 'verify'
  $reg = Read-RegisterFile $registerPath
  $counts = Invoke-Verify $reg $registerPath
} else {
  # scan-only: reporting mode, no register consulted
  if ($script:findings.Count -gt 0) { $exitCode = 1 } else { $exitCode = 0 }
  $result = if ($exitCode -eq 0) { 'PASS' } else { 'FAIL' }
}

if ($mode -eq 'verify') {
  # a dispositioned finding is not a failure; an undispositioned one is, and that arrives as a violation
  if ($script:violations.Count -gt 0) { $exitCode = 1 } else { $exitCode = 0 }
  $result = if ($exitCode -eq 0) { 'PASS' } else { 'FAIL' }
}

if ($mode -eq 'init' -or $mode -eq 'verify') {
  if ($counts) {
    Write-Host ("register: fixed {0}, accepted {1} (expiring {2}), false-positive {3}, open {4}" -f `
        $counts.fix, $counts.accept, $counts.expiring, $counts.'false-positive', $counts.open)
  }
  $evidenced = 0
  $verified = 0
  if ($reg) {
    foreach ($spec in $LIVE_CONTROLS) {
      $row = @($reg.live_controls) | Where-Object { $_ -and $_.id -eq $spec.id } | Select-Object -First 1
      if ($row -and ([string]$row.state).Trim() -eq 'verified') { $verified++ }
      if ($row -and (([string]$row.state).Trim() -eq 'verified' -or ([string]$row.state).Trim() -eq 'not-applicable')) { $evidenced++ }
    }
  }
  Write-Host ("live controls: {0}/{1} answered, {2}/{1} verified" -f $evidenced, @($LIVE_CONTROLS).Count, $verified)
}

foreach ($v in $script:violations) { Write-Host ("VIOLATION [{0}] {1}" -f $v.code, $v.message) -ForegroundColor Red }
foreach ($w in $script:warnings) { Write-Host ("WARN {0}" -f $w) -ForegroundColor Yellow }

$reportPath = Join-Path $OutDir 'hardening-report.md'
$resultPath = Join-Path $OutDir 'hardening-gate-result.json'
Write-Utf8 $reportPath (New-ReportMarkdown $reg $counts $result $exitCode $registerPath)

$resultObj = [pscustomobject][ordered]@{
  gate_version   = $GATE_VERSION
  schema         = 'hardening-gate-result/1'
  mode           = $mode
  target         = $root
  register       = $registerPath
  timestamp      = (Get-Date).ToString('o')
  files_scanned  = $script:filesScanned
  rules          = $RULES.Count
  rule_ids       = @($RULES.Keys)
  findings       = $script:findings.Count
  by_severity    = $bySeverity
  live_controls  = @($LIVE_CONTROLS).Count
  violations     = $script:violations.Count
  warnings       = @($script:warnings)
  result         = $result
  exit_code      = $exitCode
  findings_detail = @($script:findings)
}
Write-Utf8 $resultPath ($resultObj | ConvertTo-Json -Depth 8)

Write-Host ("result: {0} (exit {1})  report={2}" -f $result, $exitCode, $reportPath)
if ($exitCode -eq 0) { exit 0 } else { exit 1 }
