# scan-app-security.ps1 - the artifact gate for the senior-app-security skill.
#
# Two jobs in one file:
#   1. SCAN a Laravel/PHP + React tree for the patterns that carry application-security
#      defects: unguarded object routes, mass assignment, raw SQL, unescaped output,
#      CSRF/CORS/headers, debug mode and committed secrets, auth throttles, the append-only
#      admin trail. It emits leads with file:line - it does not claim to prove authorization.
#   2. VALIDATE a findings artifact (templates/appsec/findings.template.json): schema,
#      required fields, real file:line sources, route coverage, a disposition for every
#      candidate, and claims that the current scan does not contradict.
#
# Exit 0 = gate passed. Exit 1 = at least one FAIL line. Exit 2 = usage or unreadable input.
#
# Windows PowerShell 5.1 compatible. No network, no database, no hidden state.
param(
    [string]$Root = "",
    [string]$Findings = "",
    [ValidateSet('text', 'json')][string]$Format = 'text',
    [switch]$SelfTest
)

$ErrorActionPreference = 'Continue'

$script:Quiet = $false
$script:TreeRoot = ''
$script:Files = @{}
$script:Lines = @{}
$script:Content = @{}
$script:Candidates = New-Object System.Collections.ArrayList
$script:FpSeen = @{}
$script:Skipped = New-Object System.Collections.ArrayList
$script:Routes = New-Object System.Collections.ArrayList
$script:ControllerMap = @{}

$script:TextExt = @('.php', '.js', '.jsx', '.ts', '.tsx', '.vue', '.json', '.yml', '.yaml', '.md', '.html', '.txt')
$script:ExcludeRx = '(^|/)(vendor|node_modules|\.git|\.idea|\.vscode|storage|bootstrap/cache|public/build|dist|build|coverage|\.work|tests?|spec|__tests__)(/|$)'

$script:Catalogue = @(
    @{ Id = 'AS-RTE-01'; Phase = 3; Severity = 'Critical'; Title = 'Route parameter with no object-level authorization token' }
    @{ Id = 'AS-RTE-02'; Phase = 3; Severity = 'High'; Title = 'List/index action with no scope or authorize token' }
    @{ Id = 'AS-RTE-03'; Phase = 3; Severity = 'Medium'; Title = 'Route whose controller action could not be resolved' }
    @{ Id = 'AS-MAS-01'; Phase = 4; Severity = 'Critical'; Title = 'Model with $guarded = []' }
    @{ Id = 'AS-MAS-02'; Phase = 4; Severity = 'High'; Title = 'Request input passed straight into a model write' }
    @{ Id = 'AS-VAL-01'; Phase = 4; Severity = 'High'; Title = 'Store/update action with no validation token' }
    @{ Id = 'AS-XSS-01'; Phase = 5; Severity = 'High'; Title = 'Unescaped Blade output ({!! !!})' }
    @{ Id = 'AS-XSS-02'; Phase = 5; Severity = 'High'; Title = 'React dangerouslySetInnerHTML sink' }
    @{ Id = 'AS-XSS-03'; Phase = 5; Severity = 'Medium'; Title = 'innerHTML assignment from a variable' }
    @{ Id = 'AS-CSP-01'; Phase = 5; Severity = 'Medium'; Title = 'No Content-Security-Policy anywhere in the tree' }
    @{ Id = 'AS-FRAME-01'; Phase = 6; Severity = 'Low'; Title = 'No X-Frame-Options and no frame-ancestors' }
    @{ Id = 'AS-CSRF-01'; Phase = 6; Severity = 'High'; Title = 'CSRF exception entry' }
    @{ Id = 'AS-CORS-01'; Phase = 6; Severity = 'High'; Title = 'Wildcard CORS origin' }
    @{ Id = 'AS-ENV-01'; Phase = 7; Severity = 'Critical'; Title = '.env in public/ or not gitignored' }
    @{ Id = 'AS-DBG-01'; Phase = 7; Severity = 'High'; Title = 'APP_DEBUG=true with APP_ENV=production' }
    @{ Id = 'AS-SESS-01'; Phase = 2; Severity = 'High'; Title = 'Unsafe session cookie literal' }
    @{ Id = 'AS-HASH-01'; Phase = 2; Severity = 'Critical'; Title = 'md5/sha1/sha256 applied to a password' }
    @{ Id = 'AS-REGN-01'; Phase = 2; Severity = 'Medium'; Title = 'Login action with no session regenerate anywhere' }
    @{ Id = 'AS-SQL-01'; Phase = 4; Severity = 'Critical'; Title = 'Raw SQL with variable interpolation' }
    @{ Id = 'AS-UPL-01'; Phase = 4; Severity = 'High'; Title = 'Upload with no mime or size rule' }
    @{ Id = 'AS-SSRF-01'; Phase = 4; Severity = 'High'; Title = 'Outbound HTTP request built from request input' }
    @{ Id = 'AS-THROT-01'; Phase = 8; Severity = 'High'; Title = 'Authentication route with no throttle middleware' }
    @{ Id = 'AS-AUDIT-01'; Phase = 8; Severity = 'High'; Title = 'Privilege write with no audit call in the file' }
    @{ Id = 'AS-AUDIT-02'; Phase = 8; Severity = 'High'; Title = 'Admin/role surface with no audit trail in the tree' }
    @{ Id = 'AS-GATE-01'; Phase = 3; Severity = 'High'; Title = 'Gate::before that returns true' }
    @{ Id = 'AS-SECRET-01'; Phase = 7; Severity = 'Critical'; Title = 'Hardcoded secret literal' }
    @{ Id = 'AS-LOG-01'; Phase = 8; Severity = 'Medium'; Title = 'Credential written to the log' }
)

$script:CheckIds = @($script:Catalogue | ForEach-Object { $_.Id })
$script:Blockers = @('AS-MAS-01', 'AS-SQL-01', 'AS-HASH-01', 'AS-ENV-01', 'AS-SECRET-01')
$script:RequiredClaims = @(
    'AS-RTE-01', 'AS-RTE-02', 'AS-MAS-01', 'AS-XSS-01', 'AS-XSS-02', 'AS-CSRF-01',
    'AS-CORS-01', 'AS-ENV-01', 'AS-DBG-01', 'AS-SQL-01', 'AS-THROT-01',
    'AS-AUDIT-02', 'AS-SECRET-01', 'AS-HASH-01'
)

$script:Rx = @{}
$script:Rx.RouteVerb = @'
Route::(?<verb>get|post|put|patch|delete|options|any)\s*\(\s*['"](?<uri>[^'"]+)['"]\s*,\s*(?<rest>.+)$
'@
$script:Rx.RouteMatch = @'
Route::match\s*\(\s*\[(?<verbs>[^\]]+)\]\s*,\s*['"](?<uri>[^'"]+)['"]\s*,\s*(?<rest>.+)$
'@
$script:Rx.Resource = @'
Route::(?<kind>resource|apiResource)\s*\(\s*['"](?<uri>[^'"]+)['"]\s*,\s*(?<cls>[A-Za-z0-9_\\]+)::class(?<tail>.*)$
'@
$script:Rx.Controller = @'
(?<cls>[A-Za-z0-9_\\]+)::class\s*,\s*['"](?<m>\w+)['"]
'@
$script:Rx.AtAction = @'
['"](?<cls>[A-Za-z0-9_\\]+)@(?<m>\w+)['"]
'@
$script:Rx.Func = @'
^\s*(?:final\s+|abstract\s+|public\s+|protected\s+|private\s+|static\s+)*function\s+(?<name>\w+)\s*\(
'@

# ---------------------------------------------------------------- output helpers

function Emit([string]$line) {
    if (-not $script:Quiet) { Write-Output $line }
}

function Get-Meta([string]$id) {
    foreach ($m in $script:Catalogue) { if ($m.Id -eq $id) { return $m } }
    return $null
}

function Clean-Excerpt([string]$s) {
    if ($null -eq $s) { return '' }
    $x = [regex]::Replace($s, '\s+', ' ').Trim()
    $x = [regex]::Replace($x, '(sk_live_|sk_test_|ghp_|AKIA|AIza)[A-Za-z0-9_\-]{4,}', '$1****')
    if ($x.Length -gt 180) { $x = $x.Substring(0, 180) }
    return $x
}

function Add-Candidate([string]$check, [string]$file, [int]$line, [string]$excerpt, [string]$severity) {
    $meta = Get-Meta $check
    if ($null -eq $meta) { return }
    if ([string]::IsNullOrEmpty($severity)) { $severity = $meta.Severity }
    $ex = Clean-Excerpt $excerpt
    $fp = $check + '|' + $file + '|' + $ex
    if ($script:FpSeen.ContainsKey($fp)) {
        $n = 2
        while ($script:FpSeen.ContainsKey($fp + '#' + $n)) { $n = $n + 1 }
        $fp = $fp + '#' + $n
    }
    $script:FpSeen[$fp] = $true
    [void]$script:Candidates.Add([pscustomobject]@{
            fingerprint = $fp
            check       = $check
            severity    = $severity
            file        = $file
            line        = $line
            excerpt     = $ex
        })
    Emit ("HIT   {0}  {1}:{2}  {3}" -f $check, $file, $line, $ex)
}

function Add-Skip([string]$check, [string]$reason) {
    foreach ($s in $script:Skipped) { if ($s.check -eq $check) { return } }
    [void]$script:Skipped.Add([pscustomobject]@{ check = $check; reason = $reason })
    Emit ("SKIP  {0}  {1}" -f $check, $reason)
}

function Get-CandidatesFor([string]$check) {
    $r = @($script:Candidates | Where-Object { $_.check -eq $check })
    if ($r.Count -eq 0) { return @() }
    return , $r
}

# ---------------------------------------------------------------- file access

function Load-Tree([string]$rootPath) {
    $script:TreeRoot = (Get-Item -LiteralPath $rootPath).FullName.TrimEnd('\', '/')
    $items = @(Get-ChildItem -LiteralPath $script:TreeRoot -Recurse -File -Force -ErrorAction SilentlyContinue)
    foreach ($it in $items) {
        $rel = $it.FullName.Substring($script:TreeRoot.Length).TrimStart('\', '/') -replace '\\', '/'
        if ($rel -match $script:ExcludeRx) { continue }
        if ($it.Length -gt 2097152) { continue }
        $name = $it.Name
        $isEnv = ($name -eq '.env') -or ($name -like '.env.*')
        $isGit = ($name -eq '.gitignore') -or ($name -eq '.gitattributes')
        $ext = $it.Extension.ToLowerInvariant()
        if (-not ($isEnv -or $isGit -or ($script:TextExt -contains $ext))) { continue }
        $script:Files[$rel] = $it.FullName
    }
    foreach ($rel in @($script:Files.Keys)) {
        if ($rel -match '^app/Http/Controllers/.*\.php$') {
            $base = [System.IO.Path]::GetFileNameWithoutExtension($rel)
            if (-not $script:ControllerMap.ContainsKey($base)) { $script:ControllerMap[$base] = $rel }
        }
    }
}

function Get-Lines([string]$rel) {
    if ($script:Lines.ContainsKey($rel)) { return , $script:Lines[$rel] }
    $arr = @()
    if ($script:Files.ContainsKey($rel)) {
        $arr = @(Get-Content -LiteralPath $script:Files[$rel] -Encoding UTF8 -ErrorAction SilentlyContinue)
    }
    $script:Lines[$rel] = $arr
    return , $arr
}

function Get-Text([string]$rel) {
    if ($script:Content.ContainsKey($rel)) { return $script:Content[$rel] }
    $t = ''
    if ($script:Files.ContainsKey($rel)) {
        $t = Get-Content -LiteralPath $script:Files[$rel] -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
        if ($null -eq $t) { $t = '' }
    }
    $script:Content[$rel] = $t
    return $t
}

function Get-PhpFiles {
    return @($script:Files.Keys | Where-Object { $_ -match '\.php$' } | Sort-Object)
}

function Get-BladeFiles {
    return @($script:Files.Keys | Where-Object { $_ -match '\.blade\.php$' } | Sort-Object)
}

function Get-JsFiles {
    return @($script:Files.Keys | Where-Object { $_ -match '\.(js|jsx|ts|tsx|vue)$' } | Sort-Object)
}

# ---------------------------------------------------------------- PHP parsing helpers

function Get-ParsedFunctions([string]$rel) {
    $lines = Get-Lines $rel
    $starts = New-Object System.Collections.ArrayList
    for ($i = 0; $i -lt $lines.Count; $i++) {
        $m = [regex]::Match($lines[$i], $script:Rx.Func)
        if ($m.Success) { [void]$starts.Add([pscustomobject]@{ Name = $m.Groups['name'].Value; Index = $i }) }
    }
    $out = New-Object System.Collections.ArrayList
    for ($k = 0; $k -lt $starts.Count; $k++) {
        $start = $starts[$k].Index
        $end = $lines.Count - 1
        if ($k + 1 -lt $starts.Count) { $end = $starts[$k + 1].Index - 1 }
        if ($end -lt $start) { $end = $start }
        $body = @()
        if ($end -ge $start) { $body = @($lines[$start..$end]) }
        [void]$out.Add([pscustomobject]@{
                name      = $starts[$k].Name
                startLine = $start + 1
                lines     = $body
                text      = ($body -join "`n")
            })
    }
    return , $out
}

function Get-MethodBody([string]$rel, [string]$methodName) {
    foreach ($f in (Get-ParsedFunctions $rel)) {
        if ($f.name -eq $methodName) { return $f }
    }
    return $null
}

function Test-AuthTokens([string]$text) {
    if ([string]::IsNullOrEmpty($text)) { return $false }
    $rx = 'authorize\s*\(|Gate::authorize|Gate::allows|->can\s*\(|->cannot\s*\(|->denies\s*\(|policy\s*\(|abort_unless\s*\(|tenant_id|user_id|owner_id|account_id|ownerId|scopeFor|ownedBy|assertOwned|->user\(\)->id|Auth::id\s*\('
    return [regex]::IsMatch($text, $rx)
}

function Test-ValidateTokens([string]$text) {
    if ([string]::IsNullOrEmpty($text)) { return $false }
    return [regex]::IsMatch($text, 'validate\s*\(|->validated\s*\(|FormRequest|Rule::|->validate\s*\(')
}

function Get-Statement([string]$rel, [int]$index) {
    $lines = Get-Lines $rel
    $end = $index
    $max = [Math]::Min($lines.Count - 1, $index + 6)
    while ($end -lt $max) {
        if ($lines[$end] -match ';\s*$') { break }
        $end = $end + 1
    }
    if ($end -ge $index) {
        return [pscustomobject]@{ start = $index; lines = @($lines[$index..$end]); text = ($lines[$index..$end] -join "`n") }
    }
    return [pscustomobject]@{ start = $index; lines = @($lines[$index]); text = $lines[$index] }
}

# ---------------------------------------------------------------- route scan

function Add-RouteRecord([string]$method, [string]$uri, [string]$action, [string]$file, [int]$line, [string]$statement) {
    foreach ($r in $script:Routes) {
        if ($r.method -eq $method -and $r.uri -eq $uri -and $r.file -eq $file -and $r.line -eq $line) { return }
    }
    [void]$script:Routes.Add([pscustomobject]@{
            method    = $method
            uri       = $uri
            action    = $action
            file      = $file
            line      = $line
            statement = $statement
        })
}

function Get-UriParam([string]$uri) {
    $seg = ($uri.TrimEnd('/') -split '/')[-1]
    if ([string]::IsNullOrEmpty($seg)) { $seg = 'item' }
    if ($seg -match 'ies$') { return ($seg.Substring(0, $seg.Length - 3) + 'y') }
    if ($seg -match 's$') { return $seg.Substring(0, $seg.Length - 1) }
    return $seg
}

function Test-RouteAuthorization([string]$method, [string]$uri, [string]$kind, [string]$cls, [string]$methodName, [string]$file, [int]$line, [string]$statement) {
    $isParam = ($uri -match '\{')
    if ($kind -eq 'closure') {
        if (-not $isParam) { return }
        if (-not (Test-AuthTokens $statement)) {
            Add-Candidate 'AS-RTE-01' $file $line ("{0} {1} -> closure has no authorization token" -f $method, $uri) ''
        }
        return
    }
    if ($kind -ne 'controller') {
        Add-Candidate 'AS-RTE-03' $file $line ("{0} {1} -> route target is not a controller method the scanner can resolve" -f $method, $uri) ''
        return
    }
    $base = ($cls -split '\\')[-1]
    if (-not $script:ControllerMap.ContainsKey($base)) {
        Add-Candidate 'AS-RTE-03' $file $line ("{0} {1} -> controller {2} not found under app/Http/Controllers" -f $method, $uri, $cls) ''
        return
    }
    $ctrlRel = $script:ControllerMap[$base]
    $fn = Get-MethodBody $ctrlRel $methodName
    if ($null -eq $fn) {
        Add-Candidate 'AS-RTE-03' $file $line ("{0} {1} -> method {2} not found in {3}" -f $method, $uri, $methodName, $ctrlRel) ''
        return
    }
    $hasAuth = Test-AuthTokens $fn.text
    if ($isParam -and -not $hasAuth) {
        Add-Candidate 'AS-RTE-01' $file $line ("{0} {1} -> {2}@{3} has no authorize/policy/ownership token in {4}" -f $method, $uri, $base, $methodName, $ctrlRel) ''
        return
    }
    if ((-not $isParam) -and $method -eq 'GET' -and $methodName -match '^(index|list|listing)$' -and -not $hasAuth) {
        Add-Candidate 'AS-RTE-02' $file $line ("{0} {1} -> {2}@{3} lists an owned model with no scope or authorize token" -f $method, $uri, $base, $methodName) ''
    }
}

function Invoke-RouteScan {
    $routeFiles = @($script:Files.Keys | Where-Object { $_ -match '^routes/[^/]+\.php$' } | Sort-Object)
    if ($routeFiles.Count -eq 0) {
        Add-Skip 'AS-RTE-01' 'no routes/*.php in the tree'
        Add-Skip 'AS-RTE-02' 'no routes/*.php in the tree'
        Add-Skip 'AS-RTE-03' 'no routes/*.php in the tree'
        Add-Skip 'AS-THROT-01' 'no routes/*.php in the tree'
        return
    }
    foreach ($rf in $routeFiles) {
        $lines = Get-Lines $rf
        for ($i = 0; $i -lt $lines.Count; $i++) {
            $line = $lines[$i]
            $st = $null
            $verb = ''
            $uri = ''
            $rest = ''

            $m = [regex]::Match($line, $script:Rx.RouteMatch)
            if ($m.Success) {
                $verb = ([regex]::Matches($m.Groups['verbs'].Value, '[A-Za-z]+') | ForEach-Object { $_.Value.ToUpperInvariant() }) -join '|'
                $uri = $m.Groups['uri'].Value
                $rest = $m.Groups['rest'].Value
                $st = Get-Statement $rf $i
            } else {
                $m = [regex]::Match($line, $script:Rx.RouteVerb)
                if ($m.Success) {
                    $verb = $m.Groups['verb'].Value.ToUpperInvariant()
                    $uri = $m.Groups['uri'].Value
                    $rest = $m.Groups['rest'].Value
                    $st = Get-Statement $rf $i
                }
            }

            if ($null -ne $st) {
                if (-not $uri.StartsWith('/')) { $uri = '/' + $uri }
                $uri = $uri.Trim()
                $kind = 'unresolved'
                $cls = ''
                $methodName = ''

                $mc = [regex]::Match($rest, $script:Rx.Controller)
                if ($mc.Success) {
                    $kind = 'controller'
                    $cls = $mc.Groups['cls'].Value
                    $methodName = $mc.Groups['m'].Value
                } else {
                    $ma = [regex]::Match($rest, $script:Rx.AtAction)
                    if ($ma.Success) {
                        $kind = 'controller'
                        $cls = $ma.Groups['cls'].Value
                        $methodName = $ma.Groups['m'].Value
                    } elseif ($rest -match 'function\s*\(') {
                        $kind = 'closure'
                    }
                }

                $actionLabel = $kind
                if ($kind -eq 'controller') { $actionLabel = $cls + '@' + $methodName }
                Add-RouteRecord $verb $uri $actionLabel $rf ($i + 1) $st.text
                Test-RouteAuthorization $verb $uri $kind $cls $methodName $rf ($i + 1) $st.text

                if ($verb -match 'POST' -and $uri -match '(?i)(login|register|password|reset|otp|verify|two-factor)') {
                    if ($st.text -notmatch 'throttle:') {
                        Add-Candidate 'AS-THROT-01' $rf ($i + 1) ("{0} {1} has no throttle: middleware" -f $verb, $uri) ''
                    }
                }
                continue
            }

            $mr = [regex]::Match($line, $script:Rx.Resource)
            if ($mr.Success) {
                $kind = $mr.Groups['kind'].Value
                $base = $mr.Groups['uri'].Value.Trim('/')
                $cls = $mr.Groups['cls'].Value
                $st = Get-Statement $rf $i
                $param = Get-UriParam $base
                $acts = @(
                    @{ a = 'index'; m = 'GET'; u = '/' + $base },
                    @{ a = 'create'; m = 'GET'; u = '/' + $base + '/create' },
                    @{ a = 'store'; m = 'POST'; u = '/' + $base },
                    @{ a = 'show'; m = 'GET'; u = '/' + $base + '/{' + $param + '}' },
                    @{ a = 'edit'; m = 'GET'; u = '/' + $base + '/{' + $param + '}/edit' },
                    @{ a = 'update'; m = 'PUT|PATCH'; u = '/' + $base + '/{' + $param + '}' },
                    @{ a = 'destroy'; m = 'DELETE'; u = '/' + $base + '/{' + $param + '}' }
                )
                if ($kind -eq 'apiResource') {
                    $acts = @($acts | Where-Object { $_.a -ne 'create' -and $_.a -ne 'edit' })
                }
                $only = @()
                $except = @()
                $mo = [regex]::Match($st.text, '->only\s*\(\s*\[(?<list>[^\]]*)\]')
                if ($mo.Success) {
                    $only = @([regex]::Matches($mo.Groups['list'].Value, '[''"](?<a>\w+)[''"]') | ForEach-Object { $_.Groups['a'].Value })
                }
                $me = [regex]::Match($st.text, '->except\s*\(\s*\[(?<list>[^\]]*)\]')
                if ($me.Success) {
                    $except = @([regex]::Matches($me.Groups['list'].Value, '[''"](?<a>\w+)[''"]') | ForEach-Object { $_.Groups['a'].Value })
                }
                foreach ($act in $acts) {
                    if ($only.Count -gt 0 -and -not ($only -contains $act.a)) { continue }
                    if ($except -contains $act.a) { continue }
                    Add-RouteRecord $act.m $act.u ($cls + '@' + $act.a) $rf ($i + 1) $st.text
                    Test-RouteAuthorization $act.m $act.u 'controller' $cls $act.a $rf ($i + 1) $st.text
                }
            }
        }
    }
}

# ---------------------------------------------------------------- pattern scans

function Invoke-ModelScan {
    $files = @(Get-PhpFiles | Where-Object { $_ -match '^app/' })
    if ($files.Count -eq 0) { Add-Skip 'AS-MAS-01' 'no app/*.php in the tree'; return }
    foreach ($rel in $files) {
        $lines = Get-Lines $rel
        for ($i = 0; $i -lt $lines.Count; $i++) {
            if ($lines[$i] -match '\$guarded\s*=\s*\[\s*\]') {
                Add-Candidate 'AS-MAS-01' $rel ($i + 1) $lines[$i] ''
            }
        }
    }
}

function Invoke-ControllerScan {
    $files = @(Get-PhpFiles | Where-Object { $_ -match '^app/Http/Controllers/' })
    if ($files.Count -eq 0) {
        Add-Skip 'AS-MAS-02' 'no app/Http/Controllers/*.php in the tree'
        Add-Skip 'AS-VAL-01' 'no app/Http/Controllers/*.php in the tree'
        Add-Skip 'AS-UPL-01' 'no app/Http/Controllers/*.php in the tree'
        Add-Skip 'AS-SSRF-01' 'no app/Http/Controllers/*.php in the tree'
        return
    }
    foreach ($rel in $files) {
        foreach ($fn in (Get-ParsedFunctions $rel)) {
            $text = $fn.text
            for ($i = 0; $i -lt $fn.lines.Count; $i++) {
                $ln = $fn.lines[$i]
                $absLine = $fn.startLine + $i
                if ($ln -match '(?:create|update|updateOrCreate|firstOrCreate|fill|forceFill|insert|insertGetId|save)\s*\(\s*\$request->(?:all|input)\s*\(\s*\)') {
                    Add-Candidate 'AS-MAS-02' $rel $absLine $ln ''
                }
                if ($ln -match '->file\s*\(|->file\s*$') {
                    if ($text -notmatch 'mimes:|mimetypes:|max:|dimensions:') {
                        Add-Candidate 'AS-UPL-01' $rel $absLine $ln ''
                    }
                }
                if ($ln -match 'Http::(get|post|put|patch|delete|head)\s*\(\s*(?:\$request->|\$data\[|\$url)') {
                    Add-Candidate 'AS-SSRF-01' $rel $absLine $ln ''
                }
                if ($ln -match 'file_get_contents\s*\(\s*\$request->') {
                    Add-Candidate 'AS-SSRF-01' $rel $absLine $ln ''
                }
            }
            $ma = [regex]::Match($text, '\$(?<v>\w+)\s*=\s*\$request->all\s*\(\s*\)')
            if ($ma.Success) {
                $v = [regex]::Escape($ma.Groups['v'].Value)
                $mw = [regex]::Match($text, '(?:create|update|fill|forceFill|save)\s*\(\s*\$' + $v + '\b')
                if ($mw.Success) {
                    Add-Candidate 'AS-MAS-02' $rel ($fn.startLine) ("{0}: request input assigned straight into a model write" -f $fn.name) ''
                }
            }
            if ($fn.name -match '^(store|update|save)$') {
                if ($text -match '\$request->' -and -not (Test-ValidateTokens $text)) {
                    Add-Candidate 'AS-VAL-01' $rel ($fn.startLine) ("{0}() handles request input with no validate()/FormRequest" -f $fn.name) ''
                }
            }
        }
    }
}

function Invoke-OutputScan {
    $blade = Get-BladeFiles
    if ($blade.Count -eq 0) {
        Add-Skip 'AS-XSS-01' 'no resources/views/*.blade.php in the tree'
    } else {
        foreach ($rel in $blade) {
            $lines = Get-Lines $rel
            for ($i = 0; $i -lt $lines.Count; $i++) {
                foreach ($mm in [regex]::Matches($lines[$i], '\{!!(.*?)!!\}')) {
                    $inner = $mm.Groups[1].Value.Trim()
                    if ($inner -match 'csrf_field|method_field|^\$slot$|csrf_token') { continue }
                    Add-Candidate 'AS-XSS-01' $rel ($i + 1) $lines[$i] ''
                }
            }
        }
    }
    $js = Get-JsFiles
    if ($js.Count -eq 0) {
        Add-Skip 'AS-XSS-02' 'no .js/.jsx/.ts/.tsx/.vue in the tree'
        Add-Skip 'AS-XSS-03' 'no .js/.jsx/.ts/.tsx/.vue in the tree'
        return
    }
    foreach ($rel in $js) {
        $lines = Get-Lines $rel
        for ($i = 0; $i -lt $lines.Count; $i++) {
            if ($lines[$i] -match 'dangerouslySetInnerHTML') {
                Add-Candidate 'AS-XSS-02' $rel ($i + 1) $lines[$i] ''
            }
            if ($lines[$i] -match '\.innerHTML\s*=\s*(?![''"]\s*[''"])') {
                Add-Candidate 'AS-XSS-03' $rel ($i + 1) $lines[$i] ''
            }
        }
    }
}

function Invoke-HeaderScan {
    $csp = $false
    $frame = $false
    foreach ($rel in @($script:Files.Keys)) {
        if ($rel -match '\.(md|txt|json)$') { continue }
        $text = Get-Text $rel
        if ([string]::IsNullOrEmpty($text)) { continue }
        if ($text -match '(?i)Content-Security-Policy') { $csp = $true }
        if ($text -match '(?i)X-Frame-Options|frame-ancestors') { $frame = $true }
        if ($csp -and $frame) { break }
    }
    if (-not $csp) {
        Add-Candidate 'AS-CSP-01' '<tree>' 1 'no Content-Security-Policy header found anywhere in the tree' ''
    }
    if (-not $frame) {
        Add-Candidate 'AS-FRAME-01' '<tree>' 1 'no X-Frame-Options header and no frame-ancestors directive found in the tree' ''
    }
}

function Get-QuotedStrings([string]$text) {
    return @([regex]::Matches($text, '[''"](?<s>[^''"]+)[''"]') | ForEach-Object { $_.Groups['s'].Value })
}

function Find-LineOf([string]$rel, [string]$needle) {
    $lines = Get-Lines $rel
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i].IndexOf($needle) -ge 0) { return $i + 1 }
    }
    return 1
}

function Invoke-CsrfScan {
    $files = @(Get-PhpFiles | Where-Object { $_ -match 'VerifyCsrfToken\.php$' -or (Get-Text $_) -match 'validateCsrfTokens' })
    if ($files.Count -eq 0) {
        Add-Skip 'AS-CSRF-01' 'no VerifyCsrfToken/validateCsrfTokens override in the tree'
        return
    }
    foreach ($rel in $files) {
        $text = Get-Text $rel
        $blocks = New-Object System.Collections.ArrayList
        [void]$blocks.Add([regex]::Match($text, '(?s)\$except\s*=\s*\[(.*?)\]\s*;'))
        [void]$blocks.Add([regex]::Match($text, '(?s)validateCsrfTokens\s*\(\s*except\s*:\s*\[(.*?)\]'))
        foreach ($b in $blocks) {
            if ($null -eq $b -or -not $b.Success) { continue }
            foreach ($s in (Get-QuotedStrings $b.Groups[1].Value)) {
                if ($s -match '^[\w\-\*\/\.]+$') {
                    $sev = 'Medium'
                    if ($s -match '\*|^api') { $sev = 'High' }
                    Add-Candidate 'AS-CSRF-01' $rel (Find-LineOf $rel $s) ("CSRF exception: {0}" -f $s) $sev
                }
            }
        }
    }
}

function Invoke-CorsScan {
    if (-not $script:Files.ContainsKey('config/cors.php')) { Add-Skip 'AS-CORS-01' 'no config/cors.php in the tree'; return }
    $rel = 'config/cors.php'
    $lines = Get-Lines $rel
    $text = Get-Text $rel
    $m = [regex]::Match($text, '(?s)[''"]allowed_origins[''"]\s*=>\s*(?<v>\[[^\]]*\]|[''"][^''"]*[''"])')
    if (-not $m.Success) { return }
    $origins = Get-QuotedStrings $m.Groups['v'].Value
    foreach ($o in $origins) {
        if ($o.Trim() -eq '*') {
            Add-Candidate 'AS-CORS-01' $rel (Find-LineOf $rel 'allowed_origins') "allowed_origins contains a wildcard origin" 'High'
            break
        }
    }
}

function Invoke-EnvScan {
    $envFiles = @($script:Files.Keys | Where-Object {
            $name = ($_ -split '/')[-1]
            ($name -eq '.env' -or $name -like '.env.*') -and $name -notmatch '\.(example|sample|dist|defaults)$'
        } | Sort-Object)
    if ($envFiles.Count -eq 0) {
        Add-Skip 'AS-ENV-01' 'no .env file in the tree'
        Add-Skip 'AS-DBG-01' 'no .env file in the tree'
    } else {
        $gitignore = ''
        if ($script:Files.ContainsKey('.gitignore')) { $gitignore = Get-Text '.gitignore' }
        foreach ($rel in $envFiles) {
            if ($rel -match '^public/') {
                Add-Candidate 'AS-ENV-01' $rel 1 '.env file inside the public document root' ''
            } elseif (-not ($gitignore -match '(?m)^\s*/?\.env')) {
                Add-Candidate 'AS-ENV-01' $rel 1 '.env file is not ignored by .gitignore' ''
            }
            $lines = Get-Lines $rel
            $isProd = $false
            foreach ($ln in $lines) { if ($ln -match '^\s*APP_ENV\s*=\s*production') { $isProd = $true } }
            if ($isProd) {
                for ($i = 0; $i -lt $lines.Count; $i++) {
                    if ($lines[$i] -match '^\s*APP_DEBUG\s*=\s*true') {
                        Add-Candidate 'AS-DBG-01' $rel ($i + 1) 'APP_DEBUG=true while APP_ENV=production' ''
                    }
                }
            }
        }
    }
    if ($script:Files.ContainsKey('config/app.php')) {
        $lines = Get-Lines 'config/app.php'
        for ($i = 0; $i -lt $lines.Count; $i++) {
            if ($lines[$i] -match "APP_DEBUG'\s*,\s*true") {
                Add-Candidate 'AS-DBG-01' 'config/app.php' ($i + 1) $lines[$i] ''
            }
        }
    }
}

function Invoke-SecretScan {
    $files = @(Get-PhpFiles | Where-Object { $_ -match '^config/' -or $_ -match '^app/' })
    if ($files.Count -eq 0) { Add-Skip 'AS-SECRET-01' 'no config/ or app/ PHP files in the tree'; return }
    $rxKey = '(?i)(?<key>password|passwd|secret|api_key|apikey|private_key|access_key|auth_token|signing_key)[''"]?\s*(?<op>=>|=)\s*[''"](?<val>[^''"]{10,})[''"]'
    $rxPrefix = '(?<val>sk_live_[A-Za-z0-9]{10,}|sk_test_[A-Za-z0-9]{10,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_\-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)'
    foreach ($rel in $files) {
        $lines = Get-Lines $rel
        for ($i = 0; $i -lt $lines.Count; $i++) {
            $ln = $lines[$i]
            $m = [regex]::Match($ln, $rxKey)
            if ($m.Success) {
                $val = $m.Groups['val'].Value
                if ($val -notmatch '^(env\(|\$|TODO|CHANGEME|changeme|your-|example|password$|null$)') {
                    $masked = '****'
                    if ($val.Length -gt 4) { $masked = $val.Substring(0, 4) + '****' }
                    Add-Candidate 'AS-SECRET-01' $rel ($i + 1) ("{0} literal = '{1}'" -f $m.Groups['key'].Value, $masked) ''
                }
            }
            $mp = [regex]::Match($ln, $rxPrefix)
            if ($mp.Success) {
                $val = $mp.Groups['val'].Value
                $masked = '****'
                if ($val.Length -gt 4) { $masked = $val.Substring(0, 4) + '****' }
                Add-Candidate 'AS-SECRET-01' $rel ($i + 1) ("hardcoded credential prefix: {0}" -f $masked) ''
            }
        }
    }
}

function Invoke-SessionScan {
    if (-not $script:Files.ContainsKey('config/session.php')) { Add-Skip 'AS-SESS-01' 'no config/session.php in the tree'; return }
    $rel = 'config/session.php'
    $lines = Get-Lines $rel
    for ($i = 0; $i -lt $lines.Count; $i++) {
        $ln = $lines[$i]
        if ($ln -match "['`"]secure['`"]\s*=>\s*(?<v>.+)$") {
            $v = $Matches['v']
            if ($v -match '\bfalse\b') { Add-Candidate 'AS-SESS-01' $rel ($i + 1) ($ln.Trim()) '' }
            elseif ($v -match 'env\s*\(' -and $v -notmatch ',\s*true') { Add-Candidate 'AS-SESS-01' $rel ($i + 1) ($ln.Trim()) '' }
        }
        if ($ln -match "['`"]http_only['`"]\s*=>\s*false") { Add-Candidate 'AS-SESS-01' $rel ($i + 1) ($ln.Trim()) '' }
        if ($ln -match "['`"]same_site['`"]\s*=>\s*(['`"]none['`"]|null)") { Add-Candidate 'AS-SESS-01' $rel ($i + 1) ($ln.Trim()) '' }
    }
}

function Invoke-HashScan {
    $files = Get-PhpFiles
    if ($files.Count -eq 0) { Add-Skip 'AS-HASH-01' 'no PHP files in the tree'; Add-Skip 'AS-REGN-01' 'no PHP files in the tree'; return }
    $loginLine = -1
    $loginFile = ''
    $regenerate = $false
    foreach ($rel in $files) {
        $lines = Get-Lines $rel
        for ($i = 0; $i -lt $lines.Count; $i++) {
            $ln = $lines[$i]
            if ($ln -match '(?i)(md5|sha1|sha256|hash)\s*\([^)]*password') {
                Add-Candidate 'AS-HASH-01' $rel ($i + 1) $ln ''
            }
            if ($loginLine -lt 0 -and $ln -match 'function\s+login\s*\(') {
                $loginLine = $i + 1
                $loginFile = $rel
            }
            if ($ln -match '->regenerate\s*\(' -or $ln -match 'session\s*\(\s*\)\s*->\s*regenerate') { $regenerate = $true }
        }
    }
    if ($loginLine -ge 0 -and -not $regenerate) {
        Add-Candidate 'AS-REGN-01' $loginFile $loginLine 'login action exists and no session regenerate call exists anywhere in the tree' ''
    }
}

function Invoke-SqlScan {
    $files = Get-PhpFiles
    if ($files.Count -eq 0) { Add-Skip 'AS-SQL-01' 'no PHP files in the tree'; return }
    $rx = '(?i)(?:DB::raw|whereRaw|selectRaw|orderByRaw|havingRaw|DB::select|DB::statement|DB::unprepared)\s*\('
    foreach ($rel in $files) {
        $lines = Get-Lines $rel
        for ($i = 0; $i -lt $lines.Count; $i++) {
            if ($lines[$i] -match $rx -and $lines[$i] -match '\$[A-Za-z_]') {
                Add-Candidate 'AS-SQL-01' $rel ($i + 1) $lines[$i] ''
            }
        }
    }
}

function Invoke-GateBeforeScan {
    $files = Get-PhpFiles
    if ($files.Count -eq 0) { Add-Skip 'AS-GATE-01' 'no PHP files in the tree'; return }
    foreach ($rel in $files) {
        $text = Get-Text $rel
        $idx = $text.IndexOf('Gate::before')
        if ($idx -lt 0) { continue }
        $slice = $text.Substring($idx, [Math]::Min(500, $text.Length - $idx))
        if ($slice -match 'return\s+true') {
            $lineNo = 1
            $upto = $text.Substring(0, $idx)
            $lineNo = ([regex]::Matches($upto, "`n")).Count + 1
            Add-Candidate 'AS-GATE-01' $rel $lineNo 'Gate::before returns true and bypasses every policy' ''
            break
        }
    }
}

function Invoke-AuditScan {
    $files = Get-PhpFiles
    if ($files.Count -eq 0) {
        Add-Skip 'AS-AUDIT-01' 'no PHP files in the tree'
        Add-Skip 'AS-AUDIT-02' 'no PHP files in the tree'
        return
    }
    $privRx = 'assignRole\s*\(|syncRoles\s*\(|givePermissionTo\s*\(|->role\s*=|[''"]is_admin[''"]\s*=>|->is_admin\s*='
    $auditRx = '(?i)audit|AuditLog|AdminAction|activity\s*\(|Log::|event\s*\(|dispatch\s*\('
    $adminSignal = $false
    $auditTrail = $false
    foreach ($rel in $files) {
        $text = Get-Text $rel
        if ($rel -match '(^|/)(audit|activity|admin_actions)' -or $text -match 'AuditLog|AdminAction|audit_logs|admin_actions') { $auditTrail = $true }
        if ($text -match $privRx) {
            $adminSignal = $true
            $lines = Get-Lines $rel
            $first = -1
            for ($i = 0; $i -lt $lines.Count; $i++) {
                if ($lines[$i] -match $privRx) { $first = $i; break }
            }
            if ($first -ge 0) {
                if (-not ($text -match $auditRx)) {
                    Add-Candidate 'AS-AUDIT-01' $rel ($first + 1) ("privilege write with no audit call in {0}" -f $rel) ''
                }
            }
        }
        if ($text -match 'Gate::before' -or $text -match 'is_admin') { $adminSignal = $true }
    }
    if ($adminSignal -and -not $auditTrail) {
        Add-Candidate 'AS-AUDIT-02' '<tree>' 1 'admin/role surface exists but no audit table, model or migration was found' ''
    }
}

function Invoke-LogScan {
    $files = Get-PhpFiles
    if ($files.Count -eq 0) { Add-Skip 'AS-LOG-01' 'no PHP files in the tree'; return }
    $rx = '(?i)Log::(debug|info|notice|warning|error|critical|alert|emergency)\s*\(.*(password|passwd|token|secret|card_number|cvv|authorization)'
    foreach ($rel in $files) {
        $lines = Get-Lines $rel
        for ($i = 0; $i -lt $lines.Count; $i++) {
            if ($lines[$i] -match $rx) { Add-Candidate 'AS-LOG-01' $rel ($i + 1) $lines[$i] '' }
        }
    }
}

# ---------------------------------------------------------------- scan driver

function Reset-ScanState {
    $script:Files = @{}
    $script:Lines = @{}
    $script:Content = @{}
    $script:Candidates = New-Object System.Collections.ArrayList
    $script:FpSeen = @{}
    $script:Skipped = New-Object System.Collections.ArrayList
    $script:Routes = New-Object System.Collections.ArrayList
    $script:ControllerMap = @{}
}

function Invoke-Scan([string]$rootPath) {
    Reset-ScanState
    Load-Tree $rootPath
    Invoke-RouteScan
    Invoke-ModelScan
    Invoke-ControllerScan
    Invoke-OutputScan
    Invoke-HeaderScan
    Invoke-CsrfScan
    Invoke-CorsScan
    Invoke-EnvScan
    Invoke-SecretScan
    Invoke-SessionScan
    Invoke-HashScan
    Invoke-SqlScan
    Invoke-GateBeforeScan
    Invoke-AuditScan
    Invoke-LogScan
}

# ---------------------------------------------------------------- findings validation

function Get-P($o, [string]$name) {
    if ($null -eq $o) { return $null }
    $p = $o.PSObject.Properties[$name]
    if ($null -eq $p) { return $null }
    $v = $p.Value
    # An empty JSON array comes back as Object[] with no elements; a bare `return $v`
    # emits nothing and the caller sees $null. Preserve arrays as one object.
    if ($v -is [System.Array]) { return , $v }
    return $v
}

function Get-S($o, [string]$name) {
    $v = Get-P $o $name
    if ($null -eq $v) { return '' }
    return [string]$v
}

function Get-A($o, [string]$name) {
    $v = Get-P $o $name
    if ($null -eq $v) { return @() }
    return @($v)
}

function Get-Bool($o, [string]$name) {
    if ($null -eq $o) { return $null }
    $p = $o.PSObject.Properties[$name]
    if ($null -eq $p) { return $null }
    if ($p.Value -is [bool]) { return $p.Value }
    return $null
}

function Get-Int($o, [string]$name) {
    $v = Get-P $o $name
    if ($null -eq $v) { return $null }
    if ($v -is [int] -or $v -is [long] -or $v -is [int64] -or $v -is [double] -or $v -is [decimal]) { return [int]$v }
    return $null
}

function Test-Placeholder([string]$s) {
    if ([string]::IsNullOrEmpty($s)) { return $true }
    $t = $s.Trim()
    if ($t -match '^(?i)(todo|tbd|fixme|unknown|n/a|na|none|null|-|\.\.\.)$') { return $true }
    if ($t -match '^<[^>]{1,40}>$') { return $true }
    if ($t -match '(?i)<\s*(todo|tbd|fill|insert|your|placeholder|value here|reason|name|path)\s*>') { return $true }
    if ($t -match '(?i)\b(todo|tbd|fixme)\b') { return $true }
    return $false
}

function Test-Citation([string]$value) {
    if ($null -eq $value) { return @{ ok = $false; msg = 'citation is empty' } }
    $v = $value.Trim()
    if ($v.Length -eq 0) { return @{ ok = $false; msg = 'citation is empty' } }
    if ($v -match '^(?<kind>host|scan):\s*(?<cmd>.+)$') {
        if ($Matches['cmd'].Trim().Length -lt 3) { return @{ ok = $false; msg = 'citation command is empty' } }
        return @{ ok = $true; msg = '' }
    }
    $m = [regex]::Match($v, '(?<path>[A-Za-z0-9_\-./\\]+\.(?:php|js|jsx|ts|tsx|vue|json|ya?ml|env|md)):(?<line>\d+)')
    if (-not $m.Success) { return @{ ok = $false; msg = "no path:line citation in '$v'" } }
    $p = $m.Groups['path'].Value -replace '\\', '/'
    $p = $p.TrimStart([char[]]'./')
    $lineNo = [int]$m.Groups['line'].Value
    if (-not $script:Files.ContainsKey($p)) { return @{ ok = $false; msg = "cited file '$p' does not exist in the tree" } }
    $n = (Get-Lines $p).Count
    if ($n -lt 1) { $n = 1 }
    if ($lineNo -lt 1 -or $lineNo -gt $n) { return @{ ok = $false; msg = "cited line $lineNo is outside '$p' (1..$n)" } }
    return @{ ok = $true; msg = '' }
}

function Norm-Uri([string]$u) {
    if ([string]::IsNullOrEmpty($u)) { return '' }
    $x = $u.Trim().ToLowerInvariant()
    $x = [regex]::Replace($x, '\{[^}]+\}', '{param}')
    $x = $x.TrimEnd('/')
    if ($x.Length -eq 0) { $x = '/' }
    return $x
}

function Test-MethodMatch([string]$rowMethod, [string]$scanMethod) {
    $a = @($rowMethod.ToUpperInvariant() -split '\|')
    $b = @($scanMethod.ToUpperInvariant() -split '\|')
    foreach ($x in $a) { if ($b -contains $x) { return $true } }
    return $false
}

function Invoke-Gate([string]$rootPath, [string]$findingsPath) {
    $fails = New-Object System.Collections.ArrayList
    $warns = New-Object System.Collections.ArrayList
    $script:GateFails = $fails

    function Set-GateResult([int]$code) {
        $script:GateResult = @{ exit = $code; fails = $fails; warns = $warns }
    }

    function GateFail([string]$id, [string]$msg) {
        [void]$fails.Add(("{0}: {1}" -f $id, $msg))
        Emit ("FAIL  {0}  {1}" -f $id, $msg)
    }
    function GatePass([string]$id, [string]$note) {
        Emit ("PASS  {0}  {1}" -f $id, $note)
    }
    function GateWarn([string]$id, [string]$msg) {
        [void]$warns.Add(("{0}: {1}" -f $id, $msg))
        Emit ("WARN  {0}  {1}" -f $id, $msg)
    }

    if (-not $rootPath) { GateFail 'gate.root' 'no -Root given'; Set-GateResult 2; return }
    if (-not (Test-Path -LiteralPath $rootPath)) { GateFail 'gate.root' "root '$rootPath' does not exist"; Set-GateResult 2; return }
    if (-not $findingsPath) { GateFail 'gate.findings' 'no -Findings given'; Set-GateResult 2; return }
    if (-not (Test-Path -LiteralPath $findingsPath)) { GateFail 'gate.findings' "findings file '$findingsPath' does not exist"; Set-GateResult 2; return }

    Invoke-Scan $rootPath
    $candCount = $script:Candidates.Count

    $rawText = Get-Content -LiteralPath $findingsPath -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
    $doc = $null
    try { $doc = $rawText | ConvertFrom-Json } catch { GateFail 'gate.parse' ("findings JSON does not parse: " + $_.Exception.Message); Set-GateResult 2; return }
    if ($null -eq $doc) { GateFail 'gate.parse' 'findings JSON is empty'; Set-GateResult 2; return }

    # --- top level
    if ((Get-S $doc 'schema') -ne 'appsec-findings/1') { GateFail 'gate.schema' "schema must be 'appsec-findings/1'" } else { GatePass 'gate.schema' 'appsec-findings/1' }
    $gen = Get-S $doc 'generated_at'
    if ($gen -notmatch '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$') { GateFail 'gate.generated_at' "generated_at '$gen' is not an ISO-8601 UTC timestamp" } else { GatePass 'gate.generated_at' $gen }
    $target = Get-P $doc 'target'
    if ([string]::IsNullOrWhiteSpace((Get-S $target 'name'))) { GateFail 'gate.target' 'target.name is empty' } else { GatePass 'gate.target' (Get-S $target 'name') }

    # --- scan block
    $scan = Get-P $doc 'scan'
    if ((Get-S $scan 'tool') -ne 'scan-app-security.ps1') { GateFail 'gate.scan.tool' "scan.tool must be 'scan-app-security.ps1'" }
    $checksRun = @(Get-A $scan 'checks_run')
    $missingChecks = @($script:CheckIds | Where-Object { $checksRun -notcontains $_ })
    $extraChecks = @($checksRun | Where-Object { $script:CheckIds -notcontains $_ })
    if ($missingChecks.Count -gt 0) { GateFail 'gate.scan.checks_run' ("checks_run is missing: " + ($missingChecks -join ', ')) }
    elseif ($extraChecks.Count -gt 0) { GateFail 'gate.scan.checks_run' ("checks_run has unknown ids: " + ($extraChecks -join ', ')) }
    else { GatePass 'gate.scan.checks_run' ("{0} checks" -f $checksRun.Count) }

    $skippedRows = @(Get-A $scan 'skipped')
    $skippedNow = @($script:Skipped | ForEach-Object { $_.check })
    $skipDiff = @()
    foreach ($s in $skippedNow) { if ($skippedRows -notcontains $s) { $skipDiff += $s } }
    foreach ($s in $skippedRows) { if ($skippedNow -notcontains $s) { $skipDiff += $s } }
    if ($skipDiff.Count -gt 0) { GateFail 'gate.scan.skipped' ("skipped set differs from this scan: " + ($skipDiff -join ', ')) } else { GatePass 'gate.scan.skipped' 'matches the current scan' }

    $declared = Get-Int $scan 'candidate_count'
    if ($null -eq $declared) { GateFail 'gate.scan.candidate_count' 'candidate_count must be an integer' }
    elseif ($declared -ne $candCount) { GateFail 'gate.scan.candidate_count' ("artifact says {0}, the scan finds {1}" -f $declared, $candCount) }
    else { GatePass 'gate.scan.candidate_count' ("{0} candidates" -f $candCount) }

    # --- config facts
    $cfg = Get-P $doc 'config'
    $groups = @(
        @{ n = 'hashing'; req = @('driver', 'source'); check = 'AS-HASH-01' },
        @{ n = 'session'; req = @('secure', 'http_only', 'same_site', 'source'); check = 'AS-SESS-01' },
        @{ n = 'app_debug'; req = @('production_value', 'source'); check = 'AS-DBG-01' },
        @{ n = 'csp'; req = @('present', 'source'); check = 'AS-CSP-01' },
        @{ n = 'csrf'; req = @('exceptions', 'source'); check = 'AS-CSRF-01' },
        @{ n = 'cors'; req = @('allowed_origins', 'supports_credentials', 'source'); check = 'AS-CORS-01' },
        @{ n = 'tokens'; req = @('mechanism', 'source'); check = '' },
        @{ n = 'throttle'; req = @('login', 'enabled', 'source'); check = 'AS-THROT-01' },
        @{ n = 'audit'; req = @('table', 'append_only', 'source'); check = 'AS-AUDIT-02' }
    )
    foreach ($g in $groups) {
        $grp = Get-P $cfg $g.n
        $gid = 'gate.config.' + $g.n
        $beforeGroup = $fails.Count
        if ($null -eq $grp) { GateFail $gid 'missing from config'; continue }
        $waiver = Get-S $grp 'waiver'
        if ($waiver.Length -gt 0) {
            $cmd = Get-S $grp 'command'
            if ($waiver.Length -lt 40) { GateFail $gid 'waiver must be at least 40 characters and name the evidence' }
            elseif ($cmd.Length -lt 3) { GateFail $gid 'waiver needs a command that proves the surface is absent' }
            elseif ($g.check.Length -gt 0 -and (Get-CandidatesFor $g.check).Count -gt 0) { GateFail $gid ("waiver invalid: the scan still finds {0}" -f $g.check) }
            else { GatePass $gid ('waived: ' + $waiver.Substring(0, [Math]::Min(60, $waiver.Length))) }
            continue
        }
        foreach ($f in $g.req) {
            if ($null -eq (Get-P $grp $f)) { GateFail $gid ("missing field '$f'") }
        }
        $src = Get-S $grp 'source'
        if ($src.Length -eq 0) { GateFail $gid 'source is empty' }
        else {
            $cit = Test-Citation $src
            if (-not $cit.ok) { GateFail $gid ("source: " + $cit.msg) }
        }
        if ($fails.Count -eq $beforeGroup) { GatePass $gid ('sourced: ' + $src) }
    }

    # hard rules on the config facts
    $appDebug = Get-P $cfg 'app_debug'
    if ($null -ne $appDebug -and $null -ne (Get-P $appDebug 'production_value')) {
        if ((Get-Bool $appDebug 'production_value') -ne $false) { GateFail 'gate.config.app_debug' 'production_value must be false' }
    }
    $sess = Get-P $cfg 'session'
    if ($null -ne $sess -and $null -eq (Get-P $sess 'waiver')) {
        if ((Get-Bool $sess 'secure') -ne $true) { GateFail 'gate.config.session.secure' 'secure must be true' }
        if ((Get-Bool $sess 'http_only') -ne $true) { GateFail 'gate.config.session.http_only' 'http_only must be true' }
        $ss = Get-S $sess 'same_site'
        if ($ss -ne 'lax' -and $ss -ne 'strict') { GateFail 'gate.config.session.same_site' "same_site must be lax or strict, got '$ss'" }
    }
    $cors = Get-P $cfg 'cors'
    if ($null -ne $cors -and $null -eq (Get-P $cors 'waiver')) {
        $origins = @(Get-A $cors 'allowed_origins')
        foreach ($o in $origins) { if ([string]$o -eq '*') { GateFail 'gate.config.cors' 'allowed_origins must be an allowlist, not *' } }
    }
    $tokens = Get-P $cfg 'tokens'
    if ($null -ne $tokens -and $null -eq (Get-P $tokens 'waiver')) {
        $mech = Get-S $tokens 'mechanism'
        if ($mech.Length -eq 0) { GateFail 'gate.config.tokens' 'mechanism is empty' }
        if ($mech -ne 'none') {
            if ((Get-S $tokens 'expiry').Length -eq 0) { GateFail 'gate.config.tokens.expiry' 'expiry is required for a token mechanism' }
            if ((Get-Bool $tokens 'revoked_on_password_change') -ne $true) { GateFail 'gate.config.tokens.revoked' 'revoked_on_password_change must be true' }
            $abilities = @(Get-A $tokens 'abilities')
            if ($abilities -contains '*') {
                $exp = (Get-S $tokens 'expiry').ToLowerInvariant()
                if ($exp -match 'never|none|no expiry|') { GateFail 'gate.config.tokens.abilities' 'a * ability with a non-expiring token is not acceptable' }
            }
        }
    }
    $throttle = Get-P $cfg 'throttle'
    if ($null -ne $throttle -and $null -eq (Get-P $throttle 'waiver')) {
        if ((Get-Bool $throttle 'enabled') -ne $true) { GateFail 'gate.config.throttle' 'enabled must be true' }
        if ((Get-S $throttle 'login').Length -eq 0) { GateFail 'gate.config.throttle.login' 'login rule is empty' }
    }
    $audit = Get-P $cfg 'audit'
    if ($null -ne $audit -and $null -eq (Get-P $audit 'waiver')) {
        $tbl = Get-S $audit 'table'
        if ($tbl.Length -eq 0) { GateFail 'gate.config.audit' 'table is empty' }
        if ((Get-Bool $audit 'append_only') -ne $true) { GateFail 'gate.config.audit.append_only' 'append_only must be true' }
    }

    # --- routes
    $routeRows = @(Get-A $doc 'routes')
    if ($script:Routes.Count -gt 0 -and $routeRows.Count -eq 0) { GateFail 'gate.routes' ("the scan found {0} route endpoints but the artifact has no route rows" -f $script:Routes.Count) }
    foreach ($row in $routeRows) {
        $rm = Get-S $row 'method'
        $ru = Get-S $row 'uri'
        $rmw = Get-S $row 'middleware'
        $pub = Get-Bool $row 'public'
        if ($rm.Length -eq 0) { GateFail 'gate.routes.method' 'a route row has no method' }
        if ($ru.Length -eq 0 -or -not $ru.StartsWith('/')) { GateFail 'gate.routes.uri' ("route uri '$ru' must start with /") }
        if ($rmw.Length -eq 0) { GateFail 'gate.routes.middleware' ("{0} {1} has no middleware recorded" -f $rm, $ru) }
        if ($null -eq $pub) { GateFail 'gate.routes.public' ("{0} {1} must set public true or false" -f $rm, $ru); continue }
        if ($pub) {
            $reason = Get-S $row 'public_reason'
            if (Test-Placeholder $reason) { GateFail 'gate.routes.public_reason' ("{0} {1}: public route needs a reason" -f $rm, $ru) }
            continue
        }
        $authz = Get-S $row 'authz'
        $citA = Test-Citation $authz
        if (-not $citA.ok) { GateFail 'gate.routes.authz' ("{0} {1}: {2}" -f $rm, $ru, $citA.msg) }
        if ($ru -match '\{') {
            $scope = Get-S $row 'scoping'
            if ($scope -match '(?i)^\s*(n/a|none)\b') { GateFail 'gate.routes.scoping' ("{0} {1}: a parameterised route needs a scoping clause" -f $rm, $ru) }
            else {
                $citS = Test-Citation $scope
                if (-not $citS.ok) { GateFail 'gate.routes.scoping' ("{0} {1}: {2}" -f $rm, $ru, $citS.msg) }
            }
        }
    }
    foreach ($sr in $script:Routes) {
        $found = $false
        foreach ($row in $routeRows) {
            if (Test-MethodMatch (Get-S $row 'method') $sr.method) {
                $a = Norm-Uri (Get-S $row 'uri')
                $b = Norm-Uri $sr.uri
                if ($a -eq $b -or $a.EndsWith($b) -or $b.EndsWith($a)) { $found = $true; break }
            }
        }
        if (-not $found) { GateFail 'gate.routes.coverage' ("no artifact row for {0} {1} ({2}:{3})" -f $sr.method, $sr.uri, $sr.file, $sr.line) }
    }
    if ($routeRows.Count -gt 0 -and $script:Routes.Count -gt 0) { GatePass 'gate.routes' ("{0} endpoints scanned, {1} rows" -f $script:Routes.Count, $routeRows.Count) }

    # --- findings
    $findingRows = @(Get-A $doc 'findings')
    $findingIds = @{}
    foreach ($f in $findingRows) {
        $fid = Get-S $f 'id'
        $tag = 'gate.findings'
        if ($fid -notmatch '^AS-\d{4}$') { GateFail $tag ('finding id ' + $fid + ' is not AS-NNNN'); continue }
        if ($findingIds.ContainsKey($fid)) { GateFail $tag ("duplicate finding id $fid"); continue }
        $findingIds[$fid] = $true
        $check = Get-S $f 'check'
        if ($script:CheckIds -notcontains $check) { GateFail $tag ("$fid has unknown check '$check'") }
        if (Test-Placeholder (Get-S $f 'title')) { GateFail $tag ("$fid title is empty or a placeholder") }
        $sev = Get-S $f 'severity'
        if (@('Critical', 'High', 'Medium', 'Low', 'unrated') -notcontains $sev) { GateFail $tag ("$fid severity '$sev' is not valid") }
        $status = Get-S $f 'status'
        if (@('confirmed', 'suspected', 'not-checked') -notcontains $status) { GateFail $tag ("$fid status '$status' is not valid") }
        $res = Get-S $f 'resolution'
        if (@('open', 'fixed', 'accepted-risk', 'dismissed') -notcontains $res) { GateFail $tag ("$fid resolution '$res' is not valid") }
        if ($status -eq 'not-checked') {
            if ($sev -ne 'unrated') { GateFail $tag ("$fid is not-checked and must be severity 'unrated'") }
            if ((Get-S $f 'command').Length -lt 3) { GateFail $tag ("$fid is not-checked and needs the command that would run it") }
        }
        if ($res -eq 'dismissed' -and $status -eq 'confirmed') { GateFail $tag ("$fid is confirmed and dismissed; a confirmed finding is not dismissed") }
        if ($status -eq 'confirmed' -and (Get-S $f 'request').Length -lt 8) { GateFail $tag ("$fid is confirmed and needs a reproduction request") }
        if ((Test-Placeholder (Get-S $f 'evidence')) -or (Get-S $f 'evidence').Length -lt 10) { GateFail $tag ("$fid evidence is empty, too short or a placeholder") }
        if ((Test-Placeholder (Get-S $f 'impact')) -or (Get-S $f 'impact').Length -lt 20) { GateFail $tag ("$fid impact is empty, too short or a placeholder") }
        if ((Test-Placeholder (Get-S $f 'remediation')) -or (Get-S $f 'remediation').Length -lt 20) { GateFail $tag ("$fid remediation is empty, too short or a placeholder") }
        if ((Get-S $f 'owner').Length -eq 0) { GateFail $tag ("$fid has no owner") }
        $ffile = Get-S $f 'file'
        $fline = Get-Int $f 'line'
        if ($ffile.Length -eq 0) { GateFail $tag ("$fid has no file") }
        elseif (-not $script:Files.ContainsKey($ffile)) { GateFail $tag ("$fid file '$ffile' does not exist in the tree") }
        else {
            $n = (Get-Lines $ffile).Count
            if ($n -lt 1) { $n = 1 }
            if ($null -eq $fline -or $fline -lt 1 -or $fline -gt $n) { GateFail $tag ("$fid line is missing or outside '$ffile'") }
        }
        if (($sev -eq 'Critical' -or $sev -eq 'High') -and $status -eq 'confirmed' -and $res -ne 'fixed') {
            GateFail 'gate.findings.blocking' ("$fid is a $sev confirmed finding that is not fixed")
        }
    }
    if ($findingRows.Count -eq 0) { GatePass 'gate.findings' 'no findings recorded' }

    # --- candidate dispositions
    $dispRows = @(Get-A $doc 'candidates')
    $byFp = @{}
    foreach ($d in $dispRows) {
        $fp = Get-S $d 'fingerprint'
        if ($fp.Length -eq 0) { GateFail 'gate.candidates.fingerprint' 'a disposition has no fingerprint'; continue }
        $byFp[$fp] = $d
        $check = Get-S $d 'check'
        if ($script:CheckIds -notcontains $check) { GateFail 'gate.candidates.check' ("$fp has unknown check '$check'") }
        $disp = Get-S $d 'disposition'
        if (@('open', 'fixed', 'manual-verified', 'false-positive', 'accepted-risk') -notcontains $disp) { GateFail 'gate.candidates.disposition' ("$fp has invalid disposition '$disp'"); continue }
        $reason = Get-S $d 'reason'
        if ($disp -ne 'fixed') {
            if ($reason.Length -lt 40) { GateFail 'gate.candidates.reason' ("$fp needs a reason of at least 40 characters") }
            elseif (Test-Placeholder $reason) { GateFail 'gate.candidates.reason' ("$fp reason is a placeholder") }
        }
        $current = $false
        foreach ($c in $script:Candidates) { if ($c.fingerprint -eq $fp) { $current = $true; break } }
        if ($disp -eq 'fixed') {
            if ($current) { GateFail 'gate.candidates.fixed' ("$fp is marked fixed but the scan still finds it") }
            continue
        }
        if (-not $current) { GateFail 'gate.candidates.stale' ("$fp is disposed but the scan no longer finds it; re-run the scan and regenerate"); continue }
        if ($disp -eq 'open') { GateFail 'gate.candidates.open' ("$fp is still open") }
        if ($disp -eq 'manual-verified' -or $disp -eq 'false-positive') {
            $cit = Test-Citation (Get-S $d 'evidence')
            if (-not $cit.ok) { GateFail 'gate.candidates.evidence' ("$fp evidence: " + $cit.msg) }
            if ($disp -eq 'false-positive') {
                $meta = Get-Meta $check
                if ($null -ne $meta -and ($meta.Severity -eq 'Critical' -or $meta.Severity -eq 'High')) {
                    if ((Get-S $d 'reviewer').Length -lt 2) { GateFail 'gate.candidates.reviewer' ("$fp is a $($meta.Severity) candidate dismissed as false positive; name a reviewer") }
                }
            }
        }
        if ($disp -eq 'accepted-risk') {
            $meta = Get-Meta $check
            if ($null -ne $meta -and ($meta.Severity -eq 'Critical' -or $meta.Severity -eq 'High')) { GateFail 'gate.candidates.accepted' ("$fp is $($meta.Severity); a blocker cannot be accepted") }
            if ((Get-S $d 'owner').Length -eq 0) { GateFail 'gate.candidates.owner' ("$fp accepted-risk has no owner") }
            $exp = Get-S $d 'expires_at'
            if ($exp -notmatch '^\d{4}-\d{2}-\d{2}$') { GateFail 'gate.candidates.expires' ("$fp needs expires_at as YYYY-MM-DD") }
            else {
                try {
                    $when = [datetime]::ParseExact($exp, 'yyyy-MM-dd', $null)
                    if ($when -lt (Get-Date).Date) { GateFail 'gate.candidates.expires' ("$fp expired on $exp") }
                } catch { GateFail 'gate.candidates.expires' ("$fp expires_at is not a real date") }
            }
            $link = Get-S $d 'finding_id'
            if ($link.Length -gt 0 -and -not $findingIds.ContainsKey($link)) { GateFail 'gate.candidates.finding' ("$fp links finding_id '$link' which does not exist") }
        }
    }
    $unaddressed = New-Object System.Collections.ArrayList
    foreach ($c in $script:Candidates) {
        if (-not $byFp.ContainsKey($c.fingerprint)) { [void]$unaddressed.Add($c) }
    }
    if ($unaddressed.Count -gt 0) {
        $examples = @($unaddressed | Select-Object -First 3 | ForEach-Object { "$($_.check) $($_.file):$($_.line)" })
        GateFail 'gate.candidates.coverage' ("{0} candidate(s) have no disposition, e.g. {1}" -f $unaddressed.Count, ($examples -join '; '))
    } else { GatePass 'gate.candidates.coverage' ("{0} candidates dispositioned" -f $script:Candidates.Count) }

    # --- claims
    $claims = @(Get-A $doc 'claims')
    $claimChecks = @($claims | ForEach-Object { Get-S $_ 'check' })
    $beforeClaims = $fails.Count
    foreach ($req in $script:RequiredClaims) {
        $hasCand = (Get-CandidatesFor $req).Count -gt 0
        if (-not $hasCand -and $claimChecks -notcontains $req) {
            GateFail 'gate.claims.missing' ("no claim for $req even though the scan finds nothing; assert the clean result")
        }
    }
    foreach ($cl in $claims) {
        $check = Get-S $cl 'check'
        if ($script:CheckIds -notcontains $check) { GateFail 'gate.claims.check' ("claim has unknown check '$check'") }
        if ((Get-S $cl 'assert') -ne 'no-open') { GateFail 'gate.claims.assert' ("claim for $check must assert no-open") }
        if ((Get-S $cl 'evidence').Length -lt 20) { GateFail 'gate.claims.evidence' ("claim for $check has no evidence naming the command and output") }
        elseif (Test-Placeholder (Get-S $cl 'evidence')) { GateFail 'gate.claims.evidence' ("claim for $check evidence is a placeholder") }
        if ((Get-CandidatesFor $check).Count -gt 0) { GateFail 'gate.claims.contradiction' ("claim says $check is clean but the scan finds {0} candidate(s)" -f (Get-CandidatesFor $check).Count) }
    }
    if ($fails.Count -eq $beforeClaims) { GatePass 'gate.claims' ("{0} claims agree with the scan" -f $claims.Count) }

    # --- no live secret in the artifact
    $secretRx = 'sk_live_[A-Za-z0-9]{8,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|eyJ[A-Za-z0-9_\-]{30,}\.'
    if ($rawText -match $secretRx) { GateFail 'gate.artifact.secret' 'the artifact contains a live-looking secret; mask it (first four characters only)' }
    else { GatePass 'gate.artifact.secret' 'no live secret pattern in the artifact' }

    # --- non-dismissible blockers
    $blockers = @($script:Candidates | Where-Object { $script:Blockers -contains $_.check })
    foreach ($b in $blockers) {
        GateFail 'gate.blocker' ("{0} at {1}:{2} must be fixed in code; an artifact cannot clear this class" -f $b.check, $b.file, $b.line)
    }

    $exit = 0
    if ($fails.Count -gt 0 -or $blockers.Count -gt 0) { $exit = 1 }
    Set-GateResult $exit
    return
}

# ---------------------------------------------------------------- reporting

function Write-ScanSummary {
    $scanDone = @($script:CheckIds | Where-Object { (Get-CandidatesFor $_).Count -eq 0 })
    Emit ("SUMMARY checks={0} candidates={1} clean={2} skipped={3}" -f $script:CheckIds.Count, $script:Candidates.Count, $scanDone.Count, $script:Skipped.Count)
}

function Write-JsonResult([string]$rootPath, [string]$findingsPath, $gateResult) {
    $checkRows = @()
    foreach ($meta in $script:Catalogue) {
        $n = (Get-CandidatesFor $meta.Id).Count
        $checkRows += [pscustomobject]@{ id = $meta.Id; phase = $meta.Phase; severity = $meta.Severity; candidates = $n }
    }
    $obj = [pscustomobject]@{
        tool         = 'scan-app-security.ps1'
        root         = $rootPath
        generated_at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
        checks       = $checkRows
        candidates   = @($script:Candidates)
        routes       = @($script:Routes)
        skipped      = @($script:Skipped)
        gate         = $gateResult
    }
    $obj | ConvertTo-Json -Depth 8
}

function Invoke-Cli {
    $script:ExitCode = 0
    $script:Quiet = ($Format -eq 'json')
    if (-not $Root) {
        Emit 'usage: scan-app-security.ps1 -Root <repo> [-Findings <artifact.json>] [-Format text|json] [-SelfTest]'
        $script:ExitCode = 2
        return
    }
    if (-not (Test-Path -LiteralPath $Root)) {
        Emit ("ERROR root '{0}' does not exist" -f $Root)
        $script:ExitCode = 2
        return
    }
    if ($Findings) {
        Invoke-Gate $Root $Findings
        $gateResult = $script:GateResult
        Write-ScanSummary
        if ($Format -eq 'json') { Write-JsonResult $Root $Findings $gateResult }
        else {
            if ($gateResult.exit -eq 0) { Emit 'GATE PASS' } else { Emit ("GATE FAIL ({0} failure line(s))" -f $gateResult.fails.Count) }
        }
        $script:ExitCode = $gateResult.exit
        return
    }
    Invoke-Scan $Root
    Write-ScanSummary
    $blockers = @($script:Candidates | Where-Object { $script:Blockers -contains $_.check })
    if ($Format -eq 'json') { Write-JsonResult $Root '' $null }
    else {
        if ($script:Candidates.Count -gt 0) {
            Emit ("SCAN RESULT: {0} candidate(s), {1} blocker-class; produce a findings artifact or fix the code" -f $script:Candidates.Count, $blockers.Count)
        } else {
            Emit 'SCAN RESULT: no candidates'
        }
    }
    if ($script:Candidates.Count -gt 0) { $script:ExitCode = 1 }
    return
}

# ---------------------------------------------------------------- self-test

function Invoke-SelfTest {
    $script:Quiet = $true
    $fixtures = Join-Path $PSScriptRoot 'fixtures'
    $cases = @(
        @{ n = 'pass tree + valid artifact'; r = 'pass'; f = 'pass/findings.json'; e = 0 },
        @{ n = 'minimal tree + valid artifact'; r = 'minimal'; f = 'minimal/findings.json'; e = 0 },
        @{ n = 'minimal tree + unaddressed candidates'; r = 'minimal'; f = 'minimal/findings-unaddressed.json'; e = 1 },
        @{ n = 'minimal tree + contradiction'; r = 'minimal'; f = 'minimal/findings-contradiction.json'; e = 1 },
        @{ n = 'minimal tree + placeholder'; r = 'minimal'; f = 'minimal/findings-placeholder.json'; e = 1 },
        @{ n = 'patterns tree + schema-complete artifact (blockers)'; r = 'patterns'; f = 'patterns/findings.json'; e = 1 },
        @{ n = 'patterns tree scanned without an artifact'; r = 'patterns'; f = ''; e = 1 }
    )
    $ok = $true
    $n = 0
    foreach ($c in $cases) {
        $n = $n + 1
        $rootPath = Join-Path $fixtures $c.r
        $findingsPath = ''
        if ($c.f.Length -gt 0) { $findingsPath = Join-Path $fixtures $c.f }
        if (-not (Test-Path -LiteralPath $rootPath)) { Write-Output ("SELFTEST {0} MISSING FIXTURE {1}" -f $n, $rootPath); $ok = $false; continue }
        $actual = 0
        if ($findingsPath.Length -gt 0) {
            if (-not (Test-Path -LiteralPath $findingsPath)) { Write-Output ("SELFTEST {0} MISSING FIXTURE {1}" -f $n, $findingsPath); $ok = $false; continue }
            Invoke-Gate $rootPath $findingsPath
            $actual = $script:GateResult.exit
        } else {
            Invoke-Scan $rootPath
            if ($script:Candidates.Count -gt 0) { $actual = 1 }
        }
        if ($actual -ne $c.e) {
            Write-Output ("SELFTEST {0} FAIL  {1}  expected {2} got {3}" -f $n, $c.n, $c.e, $actual)
            $ok = $false
        } else {
            Write-Output ("SELFTEST {0} PASS  {1}  exit {2}" -f $n, $c.n, $actual)
        }
    }

    # every check must fire on the patterns tree
    $rootPath = Join-Path $fixtures 'patterns'
    if (Test-Path -LiteralPath $rootPath) {
        Invoke-Scan $rootPath
        $missing = New-Object System.Collections.ArrayList
        foreach ($id in $script:CheckIds) {
            if ((Get-CandidatesFor $id).Count -eq 0) { [void]$missing.Add($id) }
        }
        if ($missing.Count -gt 0) {
            Write-Output ("SELFTEST CHECKCOVERAGE FAIL  checks that never fired: {0}" -f ($missing -join ', '))
            $ok = $false
        } else {
            Write-Output ("SELFTEST CHECKCOVERAGE PASS  {0}/{0} checks fired on the patterns tree" -f $script:CheckIds.Count)
        }
        $hasResource = $false
        foreach ($r in $script:Routes) { if ($r.uri -match '^/invoices/\{') { $hasResource = $true } }
        if ($hasResource) { Write-Output 'SELFTEST RESOURCE PASS  resource route expanded into endpoint rows' }
        else { Write-Output 'SELFTEST RESOURCE FAIL  Route::resource was not expanded'; $ok = $false }
        $hasTree = $false
        foreach ($c in $script:Candidates) { if ($c.file -eq '<tree>') { $hasTree = $true } }
        if ($hasTree) { Write-Output 'SELFTEST ABSENCE PASS  tree-level checks produced virtual candidates' }
        else { Write-Output 'SELFTEST ABSENCE FAIL  no tree-level candidate'; $ok = $false }
    } else {
        Write-Output 'SELFTEST CHECKCOVERAGE SKIPPED  patterns fixture missing'
        $ok = $false
    }

    $script:Quiet = $false
    if ($ok) { Write-Output 'SELFTEST PASS' } else { Write-Output 'SELFTEST FAIL' }
    $script:SelfTestOk = $ok
    return
}

# ---------------------------------------------------------------- main

$script:ExitCode = 0
$script:SelfTestOk = $false
$script:GateResult = @{ exit = 2; fails = @(); warns = @() }

if ($SelfTest) {
    Invoke-SelfTest
    if ($script:SelfTestOk) { exit 0 } else { exit 1 }
}

Invoke-Cli
exit $script:ExitCode

