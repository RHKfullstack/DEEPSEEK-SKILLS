# check-state-model.ps1 - the artifact gate for the game-backend skill.
#
# Validates backend/state-package.json: schema, required fields, cross-reference integrity and the
# arithmetic a dupe breaks (before + delta = after, one idempotency key = one mutation, no negative
# balance, no save outside the supported range, every mutation joined to an audit row).
#
# Exit 0 = every check passed. Exit 1 = at least one FAIL line. Exit 2 = package missing/unparseable.
#
# Windows PowerShell 5.1 compatible. No network, no database, no hidden state.
param(
    [string]$Package,
    [switch]$SelfTest
)

$ErrorActionPreference = 'Continue'

$script:PassCount = 0
$script:FailCount = 0
$script:FailMessages = New-Object System.Collections.ArrayList

function Ok([string]$id, [string]$note) {
    $script:PassCount = $script:PassCount + 1
    Write-Output ("PASS  {0}  {1}" -f $id, $note)
}

function No([string]$id, [string]$note) {
    $script:FailCount = $script:FailCount + 1
    [void]$script:FailMessages.Add(("{0}: {1}" -f $id, $note))
    Write-Output ("FAIL  {0}  {1}" -f $id, $note)
}

# --- safe property access (ConvertFrom-Json returns PSCustomObject; nulls everywhere on a bad package)

function P($o, [string]$name) {
    if ($null -eq $o) { return $null }
    $prop = $o.PSObject.Properties[$name]
    if ($null -eq $prop) { return $null }
    return $prop.Value
}

function HasP($o, [string]$name) {
    if ($null -eq $o) { return $false }
    return ($null -ne $o.PSObject.Properties[$name])
}

function S($o, [string]$name) {
    $v = P $o $name
    if ($null -eq $v) { return "" }
    if ($v -is [string]) { return $v }
    return [string]$v
}

function A($o, [string]$name) {
    $v = P $o $name
    if ($null -eq $v) { return , @() }
    return , @($v)
}

function Num($o, [string]$name) {
    $v = P $o $name
    if ($null -eq $v) { return $null }
    if ($v -is [int] -or $v -is [long] -or $v -is [int64]) { return [double]$v }
    if ($v -is [double] -or $v -is [decimal]) { return [double]$v }
    return $null
}

function IsInt($v) {
    if ($null -eq $v) { return $false }
    if ($v -is [int] -or $v -is [long] -or $v -is [int64]) { return $true }
    if ($v -is [double] -or $v -is [decimal]) { return ([double]$v -eq [math]::Floor([double]$v)) }
    return $false
}

# Returns a double only when the value is an integer; $null otherwise. Never throws on a string,
# so a package full of prose ("TODO integer") fails checks instead of crashing or being skipped.
function NumOf($v) {
    if (-not (IsInt $v)) { return $null }
    return [double]$v
}

function SortNum($item, [string]$field) {
    $k = NumOf (P $item $field)
    if ($null -eq $k) { return [double]::MaxValue }
    return $k
}

function IsIso($v) {
    if (-not ($v -is [string])) { return $false }
    return ($v -match '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$')
}

function InSet([string]$v, [string[]]$set) {
    foreach ($s in $set) { if ($v -ceq $s) { return $true } }
    return $false
}

function InNumSet($arr, [double]$n) {
    foreach ($x in $arr) { if ([double]$x -eq $n) { return $true } }
    return $false
}

# --- self-test: proves the checker itself before anyone trusts it

if ($SelfTest) {
    $fixtureDir = Join-Path (Split-Path -Parent $PSCommandPath) 'fixtures'
    $cases = @(
        @{ File = 'pass.json';                  Expect = 0; Why = 'complete package' },
        @{ File = 'fail-no-idempotency.json';   Expect = 1; Why = 'client-supplied idempotency key' },
        @{ File = 'fail-lost-update.json';      Expect = 1; Why = 'read-then-write guard' },
        @{ File = 'fail-future-save.json';      Expect = 1; Why = 'save from the future' },
        @{ File = 'fail-unaudited-currency.json'; Expect = 1; Why = 'currency mutation with no audit row' },
        @{ File = 'fail-balance-dupe.json';     Expect = 1; Why = 'same idempotency key granted twice' },
        @{ File = 'fail-wallet-fraud.json';     Expect = 1; Why = 'wallet-owned fraud signal in this package' }
    )
    $broken = 0
    foreach ($c in $cases) {
        $path = Join-Path $fixtureDir $c.File
        if (-not (Test-Path -LiteralPath $path)) {
            Write-Host ("SELFTEST MISSING  {0}" -f $c.File)
            $broken = $broken + 1
            continue
        }
        $out = & powershell -NoProfile -ExecutionPolicy Bypass -File $PSCommandPath -Package $path 2>&1
        $code = $LASTEXITCODE
        $fails = @($out | Where-Object { $_ -like 'FAIL  *' })
        if ($code -eq $c.Expect) {
            Write-Host ("SELFTEST OK       {0,-28} exit {1}  ({2} check(s) failed)  {3}" -f $c.File, $code, $fails.Count, $c.Why)
        }
        else {
            Write-Host ("SELFTEST BREAK    {0,-28} exit {1}, expected {2}  {3}" -f $c.File, $code, $c.Expect, $c.Why)
            $broken = $broken + 1
        }
    }
    $out = & powershell -NoProfile -ExecutionPolicy Bypass -File $PSCommandPath 2>&1
    if ($LASTEXITCODE -eq 2) {
        Write-Host ("SELFTEST OK       {0,-28} exit 2  (no package argument)" -f '(usage)')
    }
    else {
        Write-Host ("SELFTEST BREAK    {0,-28} exit {1}, expected 2" -f '(usage)', $LASTEXITCODE)
        $broken = $broken + 1
    }
    $total = $cases.Count + 1
    if ($broken -eq 0) {
        Write-Host ("SELFTEST PASSED ({0}/{0})" -f $total)
        exit 0
    }
    Write-Host ("SELFTEST FAILED ({0} of {1} cases broke)" -f $broken, $total)
    exit 1
}

if ([string]::IsNullOrWhiteSpace($Package)) {
    Write-Output "usage: powershell -NoProfile -File check-state-model.ps1 -Package backend/state-package.json"
    Write-Output "       powershell -NoProfile -File check-state-model.ps1 -SelfTest"
    exit 2
}

$resolved = $null
try { $resolved = (Resolve-Path -LiteralPath $Package -ErrorAction Stop).Path }
catch { Write-Output ("FAIL  pkg.read  package not found: {0}" -f $Package); exit 2 }

$pkg = $null
try {
    $raw = [System.IO.File]::ReadAllText($resolved, [System.Text.Encoding]::UTF8)
    $pkg = $raw | ConvertFrom-Json
}
catch { Write-Output ("FAIL  pkg.read  not valid JSON: {0}" -f $_.Exception.Message); exit 2 }

if ($null -eq $pkg -or $pkg -is [System.Object[]]) {
    Write-Output "FAIL  pkg.read  the package must be one JSON object"
    exit 2
}

Write-Output ("STATE MODEL CHECK  {0}" -f $resolved)
Write-Output ""

# --- pkg.schema -------------------------------------------------------------------------------
$required = @('package_version', 'source', 'currencies', 'identity', 'operations', 'currency_mutations',
    'inventory_events', 'save_schema', 'save_records', 'audit_log', 'rate_limits', 'anomaly_rules',
    'fraud', 'matchmaking', 'shards', 'handoff', 'live_ops')
$missing = @()
foreach ($k in $required) { if (-not (HasP $pkg $k)) { $missing = $missing + $k } }
if ($missing.Count -gt 0) {
    No 'pkg.schema' ("missing top-level key(s): {0}" -f ($missing -join ', '))
}
elseif (-not (IsInt (P $pkg 'package_version'))) {
    No 'pkg.schema' 'package_version must be an integer'
}
else {
    Ok 'pkg.schema' ("all {0} top-level sections present, package_version {1}" -f $required.Count, (P $pkg 'package_version'))
}

# --- pkg.noTodo -------------------------------------------------------------------------------
$todoHits = New-Object System.Collections.ArrayList
function Walk($node, [string]$path) {
    if ($null -eq $node) { return }
    if ($node -is [string]) {
        if ($node.ToUpperInvariant() -match 'TODO|TBD|FIXME|CHANGEME|REPLACE_ME|PLACEHOLDER|FILL_IN|\bUNKNOWN\b') {
            [void]$todoHits.Add($path)
        }
        return
    }
    if ($node -is [int] -or $node -is [long] -or $node -is [double] -or $node -is [bool] -or $node -is [decimal]) { return }
    if ($node -is [System.Object[]]) {
        for ($i = 0; $i -lt $node.Count; $i++) { Walk $node[$i] ("{0}[{1}]" -f $path, $i) }
        return
    }
    if ($node -is [System.Management.Automation.PSCustomObject]) {
        foreach ($prop in $node.PSObject.Properties) { Walk $prop.Value ("{0}.{1}" -f $path, $prop.Name) }
    }
}
Walk $pkg 'package'
if ($todoHits.Count -gt 0) {
    $sample = ($todoHits | Select-Object -First 5) -join '; '
    No 'pkg.noTodo' ("{0} placeholder value(s) found, e.g. {1}" -f $todoHits.Count, $sample)
}
else { Ok 'pkg.noTodo' 'no TODO/TBD/unknown/placeholder values' }

# --- pkg.source -------------------------------------------------------------------------------
$src = P $pkg 'source'
$bad = @()
foreach ($k in @('game', 'stack', 'commit', 'export_command', 'exported_by')) {
    if ([string]::IsNullOrWhiteSpace((S $src $k))) { $bad = $bad + $k }
}
if (-not (IsIso (S $src 'captured_at'))) { $bad = $bad + 'captured_at (ISO-8601 UTC, e.g. 2026-12-10T00:30:00Z)' }
if ($bad.Count -gt 0) { No 'pkg.source' ("provenance incomplete: {0}" -f ($bad -join ', ')) }
else { Ok 'pkg.source' ("{0} @ {1}, exported by {2}" -f (S $src 'game'), (S $src 'commit'), (S $src 'exported_by')) }

# --- pkg.coverage -----------------------------------------------------------------------------
$covMissing = @()
if ((A $pkg 'currency_mutations').Count -lt 1) { $covMissing = $covMissing + 'currency_mutations' }
if ((A $pkg 'inventory_events').Count -lt 1) { $covMissing = $covMissing + 'inventory_events' }
if ((A (P $pkg 'audit_log') 'rows').Count -lt 1) { $covMissing = $covMissing + 'audit_log.rows' }
if ((A $pkg 'save_records').Count -lt 1) { $covMissing = $covMissing + 'save_records' }
if ((A $pkg 'anomaly_rules').Count -lt 1) { $covMissing = $covMissing + 'anomaly_rules' }
if ((A (P $pkg 'fraud') 'signals').Count -lt 1) { $covMissing = $covMissing + 'fraud.signals' }
if ($covMissing.Count -gt 0) { No 'pkg.coverage' ("empty section(s) - a package with no evidence is not evidence: {0}" -f ($covMissing -join ', ')) }
else { Ok 'pkg.coverage' ("{0} currency mutations, {1} inventory events, {2} audit rows, {3} save records" -f (A $pkg 'currency_mutations').Count, (A $pkg 'inventory_events').Count, (A (P $pkg 'audit_log') 'rows').Count, (A $pkg 'save_records').Count) }

# --- reference sets used by several checks -----------------------------------------------------
$ops = A $pkg 'operations'
$mutations = A $pkg 'currency_mutations'
$events = A $pkg 'inventory_events'
$auditRows = A (P $pkg 'audit_log') 'rows'
$accounts = A (P $pkg 'identity') 'accounts'
$migrations = A (P $pkg 'save_schema') 'migrations'
$saveRecords = A $pkg 'save_records'
$limits = A $pkg 'rate_limits'

$opIds = @()
foreach ($o in $ops) { if (-not [string]::IsNullOrWhiteSpace((S $o 'operation_id'))) { $opIds = $opIds + (S $o 'operation_id') } }
$accountIds = @()
foreach ($a in $accounts) { if (-not [string]::IsNullOrWhiteSpace((S $a 'account_id'))) { $accountIds = $accountIds + (S $a 'account_id') } }
$characterIds = @()
foreach ($a in $accounts) { foreach ($c in (A $a 'characters')) { if (-not [string]::IsNullOrWhiteSpace((S $c 'character_id'))) { $characterIds = $characterIds + (S $c 'character_id') } } }
$currencyCodes = @()
foreach ($c in (A $pkg 'currencies')) { if (-not [string]::IsNullOrWhiteSpace((S $c 'code'))) { $currencyCodes = $currencyCodes + (S $c 'code') } }
$auditIds = @()
foreach ($r in $auditRows) { if (-not [string]::IsNullOrWhiteSpace((S $r 'audit_id'))) { $auditIds = $auditIds + (S $r 'audit_id') } }

# --- pkg.refs ---------------------------------------------------------------------------------
$dangling = New-Object System.Collections.ArrayList
foreach ($m in $mutations) {
    if (-not (InSet (S $m 'operation_id') $opIds)) { [void]$dangling.Add(("mutation {0} -> unknown operation {1}" -f (S $m 'mutation_id'), (S $m 'operation_id'))) }
    if (-not (InSet (S $m 'account_id') $accountIds)) { [void]$dangling.Add(("mutation {0} -> unknown account {1}" -f (S $m 'mutation_id'), (S $m 'account_id'))) }
}
foreach ($e in $events) {
    if (-not (InSet (S $e 'operation_id') $opIds)) { [void]$dangling.Add(("event {0} -> unknown operation {1}" -f (S $e 'event_id'), (S $e 'operation_id'))) }
    if (-not (InSet (S $e 'character_id') $characterIds)) { [void]$dangling.Add(("event {0} -> unknown character {1}" -f (S $e 'event_id'), (S $e 'character_id'))) }
}
foreach ($r in $saveRecords) {
    if (-not (InSet (S $r 'character_id') $characterIds)) { [void]$dangling.Add(("save record -> unknown character {0}" -f (S $r 'character_id'))) }
}
if ($dangling.Count -gt 0) { No 'pkg.refs' ("{0} dangling reference(s), first: {1}" -f $dangling.Count, $dangling[0]) }
else { Ok 'pkg.refs' 'every operation/account/character reference resolves inside the package' }

# --- identity.accounts ------------------------------------------------------------------------
$ident = P $pkg 'identity'
$acctBad = @()
$seenAccounts = @()
foreach ($a in $accounts) {
    $aid = S $a 'account_id'
    if ([string]::IsNullOrWhiteSpace($aid)) { $acctBad = $acctBad + 'an account has no account_id' }
    elseif (InSet $aid $seenAccounts) { $acctBad = $acctBad + ("duplicate account_id {0}" -f $aid) }
    else { $seenAccounts = $seenAccounts + $aid }
    if (-not (IsIso (S $a 'created_at'))) { $acctBad = $acctBad + ("{0}: created_at not ISO-8601 UTC" -f $aid) }
    if (-not (InSet (S $a 'ban_state') @('active', 'banned', 'suspended'))) { $acctBad = $acctBad + ("{0}: ban_state must be active|banned|suspended" -f $aid) }
    if ((P $a 'wallet_owner') -ne $true) { $acctBad = $acctBad + ("{0}: wallet_owner must be true - the wallet lives on the account, not the character" -f $aid) }
    $bal = P $a 'balances'
    if ($null -eq $bal) { $acctBad = $acctBad + ("{0}: no balances object" -f $aid) }
    else {
        foreach ($code in $currencyCodes) {
            $bv = P $bal $code
            if ($null -eq $bv) { $acctBad = $acctBad + ("{0}: balances has no entry for {1}" -f $aid, $code) }
            elseif (-not (IsInt $bv)) { $acctBad = $acctBad + ("{0}: balance {1} is not an integer minor-unit value" -f $aid, $code) }
        }
    }
}
if ($accounts.Count -eq 0) { $acctBad = $acctBad + 'identity.accounts is empty' }
if ([string]::IsNullOrWhiteSpace((S $ident 'model'))) { $acctBad = $acctBad + 'identity.model must state where the wallet, entitlements and ban state live' }
if ($acctBad.Count -gt 0) { No 'identity.accounts' ("{0} issue(s), first: {1}" -f $acctBad.Count, $acctBad[0]) }
else { Ok 'identity.accounts' ("{0} accounts, wallet on the account, integer balances for {1}" -f $accounts.Count, ($currencyCodes -join '+')) }

# --- identity.characters ----------------------------------------------------------------------
$charBad = @()
$seenChars = @()
foreach ($a in $accounts) {
    $chars = A $a 'characters'
    if ($chars.Count -lt 1) { $charBad = $charBad + ("{0}: no characters" -f (S $a 'account_id')) }
    foreach ($c in $chars) {
        $cid = S $c 'character_id'
        if ([string]::IsNullOrWhiteSpace($cid)) { $charBad = $charBad + ("{0}: a character has no character_id" -f (S $a 'account_id')) }
        elseif (InSet $cid $seenChars) { $charBad = $charBad + ("duplicate character_id {0} across accounts" -f $cid) }
        else { $seenChars = $seenChars + $cid }
        $sv = P $c 'save_version'
        if (-not (IsInt $sv) -or [double]$sv -lt 1) { $charBad = $charBad + ("{0}: save_version must be an integer >= 1" -f $cid) }
    }
}
if ($charBad.Count -gt 0) { No 'identity.characters' ("{0} issue(s), first: {1}" -f $charBad.Count, $charBad[0]) }
else { Ok 'identity.characters' ("{0} characters, every one carries save_version" -f $seenChars.Count) }

# --- identity.sessions ------------------------------------------------------------------------
$sessions = A $ident 'sessions'
$sessBad = @()
$storageOk = @('memory', 'os_keychain', 'http_only_cookie', 'encrypted_store')
$refreshing = 0
foreach ($s in $sessions) {
    $kind = S $s 'kind'
    $ttl = P $s 'ttl_seconds'
    if (-not (IsInt $ttl) -or [double]$ttl -le 0) { $sessBad = $sessBad + ("{0}: ttl_seconds must be an integer > 0" -f $kind) }
    if (-not (HasP $s 'refresh')) { $sessBad = $sessBad + ("{0}: refresh flag missing" -f $kind) }
    if ((P $s 'refresh') -eq $true) { $refreshing = $refreshing + 1 }
    if ([string]::IsNullOrWhiteSpace((S $s 'rotation'))) { $sessBad = $sessBad + ("{0}: rotation rule missing" -f $kind) }
    $store = S $s 'client_storage'
    if (-not (InSet $store $storageOk)) { $sessBad = $sessBad + ("{0}: client_storage '{1}' is not one of {2} - a save file or plaintext store is a long-lived credential" -f $kind, $store, ($storageOk -join '|')) }
    if ((A $s 'revoked_on').Count -lt 1) { $sessBad = $sessBad + ("{0}: revoked_on is empty" -f $kind) }
    if ([string]::IsNullOrWhiteSpace((S $s 'code_path'))) { $sessBad = $sessBad + ("{0}: code_path missing" -f $kind) }
}
if ($sessions.Count -eq 0) { $sessBad = $sessBad + 'identity.sessions is empty' }
if ($refreshing -lt 1 -and $sessions.Count -gt 0) { $sessBad = $sessBad + 'no session declares a refresh path' }
if ($sessBad.Count -gt 0) { No 'identity.sessions' ("{0} issue(s), first: {1}" -f $sessBad.Count, $sessBad[0]) }
else { Ok 'identity.sessions' ("{0} session kinds, ttl stated, no save-file storage" -f $sessions.Count) }

# --- identity.recovery ------------------------------------------------------------------------
$rec = P $ident 'recovery'
$recBad = @()
if (-not (InSet (S $rec 'method') @('email_plus_support', 'email_only'))) { $recBad = $recBad + 'method must be email_plus_support|email_only' }
if ((P $rec 'security_questions') -ne $false) { $recBad = $recBad + 'security_questions must be false' }
if ([string]::IsNullOrWhiteSpace((S $rec 'code_path'))) { $recBad = $recBad + 'code_path missing' }
if ($recBad.Count -gt 0) { No 'identity.recovery' ($recBad -join '; ') }
else { Ok 'identity.recovery' ("recovery via {0}, no security questions" -f (S $rec 'method')) }

# --- identity.platformLinks -------------------------------------------------------------------
$links = A $ident 'platform_links'
$linkBad = @()
$seenLinks = @()
foreach ($l in $links) {
    $key = "{0}|{1}" -f (S $l 'provider'), (S $l 'external_id')
    if (InSet $key $seenLinks) { $linkBad = $linkBad + ("duplicate platform link {0} - two accounts can own one external id" -f $key) }
    else { $seenLinks = $seenLinks + $key }
    if (-not (InSet (S $l 'account_id') $accountIds)) { $linkBad = $linkBad + ("link {0} -> unknown account {1}" -f (S $l 'link_id'), (S $l 'account_id')) }
    if ([string]::IsNullOrWhiteSpace((S $l 'unique_constraint'))) { $linkBad = $linkBad + ("link {0}: unique_constraint missing" -f (S $l 'link_id')) }
    $un = P $l 'unlink'
    if ($null -eq $un) { $linkBad = $linkBad + ("link {0}: unlink path missing" -f (S $l 'link_id')) }
    else {
        if (-not (HasP $un 'allowed')) { $linkBad = $linkBad + ("link {0}: unlink.allowed missing" -f (S $l 'link_id')) }
        if (-not (InSet (S $un 'effect') @('link_removed_account_kept', 'account_deleted', 'characters_transferred'))) {
            $linkBad = $linkBad + ("link {0}: unlink.effect must state what happens to the account and its characters" -f (S $l 'link_id'))
        }
        if ([string]::IsNullOrWhiteSpace((S $un 'code_path'))) { $linkBad = $linkBad + ("link {0}: unlink.code_path missing" -f (S $l 'link_id')) }
    }
}
if ($linkBad.Count -gt 0) { No 'identity.platformLinks' ("{0} issue(s), first: {1}" -f $linkBad.Count, $linkBad[0]) }
else { Ok 'identity.platformLinks' ("{0} platform link(s), unique per provider+external id, unlink path stated" -f $links.Count) }

# --- ops.coverage -----------------------------------------------------------------------------
$kinds = @()
foreach ($o in $ops) { $kinds = $kinds + (S $o 'kind') }
$needKinds = @('grant_item', 'grant_currency', 'shop_purchase', 'craft_or_consume')
$missingKinds = @()
foreach ($k in $needKinds) { if (-not (InSet $k $kinds)) { $missingKinds = $missingKinds + $k } }
if (-not ((InSet 'trade' $kinds) -or (InSet 'mail_claim' $kinds))) { $missingKinds = $missingKinds + 'trade or mail_claim (at least one more value path)' }
if ($missingKinds.Count -gt 0) { No 'ops.coverage' ("operation kinds not covered: {0}" -f ($missingKinds -join ', ')) }
else { Ok 'ops.coverage' ("{0} operations covering {1}" -f $ops.Count, (($kinds | Sort-Object -Unique) -join ', ')) }

# --- ops.idempotency --------------------------------------------------------------------------
$idemBad = @()
$keySources = @('server_request_id', 'server_generated', 'payment_provider_ref')
foreach ($o in $ops) {
    $oid = S $o 'operation_id'
    $idem = P $o 'idempotency'
    if ($null -eq $idem) { $idemBad = $idemBad + ("{0}: no idempotency block - a retried packet grants twice" -f $oid); continue }
    $src = S $idem 'key_source'
    if ($src -eq 'client_supplied') { $idemBad = $idemBad + ("{0}: key_source is client_supplied - the client chooses the replay key" -f $oid) }
    elseif (-not (InSet $src $keySources)) { $idemBad = $idemBad + ("{0}: key_source '{1}' not one of {2}" -f $oid, $src, ($keySources -join '|')) }
    if ([string]::IsNullOrWhiteSpace((S $idem 'scope'))) { $idemBad = $idemBad + ("{0}: idempotency.scope missing" -f $oid) }
    if ([string]::IsNullOrWhiteSpace((S $idem 'unique_constraint'))) { $idemBad = $idemBad + ("{0}: no unique constraint named - the dupe is prevented by a sentence" -f $oid) }
    if (-not (InSet (S $idem 'replay_response') @('stored_response', '409_conflict'))) { $idemBad = $idemBad + ("{0}: replay_response must be stored_response|409_conflict" -f $oid) }
    if ([string]::IsNullOrWhiteSpace((S $idem 'payload_mismatch'))) { $idemBad = $idemBad + ("{0}: payload_mismatch rule missing" -f $oid) }
    if ([string]::IsNullOrWhiteSpace((S $idem 'code_path'))) { $idemBad = $idemBad + ("{0}: code_path missing" -f $oid) }
    if ((S $o 'kind') -eq 'shop_purchase') {
        $payment = S $o 'payment'
        if ($payment -eq 'real_money' -and $src -ne 'payment_provider_ref') {
            $idemBad = $idemBad + ("{0}: real-money purchase must key on the payment provider reference, not {1}" -f $oid, $src)
        }
        if ($payment -eq 'game_currency' -and $src -eq 'payment_provider_ref') {
            $idemBad = $idemBad + ("{0}: a game-currency purchase has no provider to key on" -f $oid)
        }
        if (-not (InSet $payment @('real_money', 'game_currency'))) { $idemBad = $idemBad + ("{0}: payment must be real_money|game_currency" -f $oid) }
    }
}
if ($idemBad.Count -gt 0) { No 'ops.idempotency' ("{0} issue(s), first: {1}" -f $idemBad.Count, $idemBad[0]) }
else { Ok 'ops.idempotency' ("player cannot choose a key; every operation names its unique constraint ({0} operations)" -f $ops.Count) }

# --- ops.transaction --------------------------------------------------------------------------
$txBad = @()
foreach ($o in $ops) {
    $oid = S $o 'operation_id'
    $tx = P $o 'transaction'
    if ($null -eq $tx) { $txBad = $txBad + ("{0}: no transaction block" -f $oid); continue }
    $boundary = S $tx 'boundary'
    if (-not (InSet $boundary @('single_db_transaction', 'two_phase'))) { $txBad = $txBad + ("{0}: boundary must be single_db_transaction|two_phase, got '{1}'" -f $oid, $boundary) }
    if ($boundary -eq 'two_phase') {
        if ([string]::IsNullOrWhiteSpace((S $tx 'lock_order'))) { $txBad = $txBad + ("{0}: two-phase transaction with no lock order - deadlock or dupe" -f $oid) }
    }
    else {
        if ([string]::IsNullOrWhiteSpace((S $tx 'isolation'))) { $txBad = $txBad + ("{0}: single transaction with no isolation level" -f $oid) }
    }
    $stmts = A $tx 'statements'
    if ($stmts.Count -lt 1) { $txBad = $txBad + ("{0}: no statements listed - the boundary is an opinion" -f $oid) }
    if ((S $o 'kind') -eq 'trade' -and $boundary -ne 'two_phase') { $txBad = $txBad + ("{0}: trade must be two-phase (reserve then commit)" -f $oid) }
}
if ($txBad.Count -gt 0) { No 'ops.transaction' ("{0} issue(s), first: {1}" -f $txBad.Count, $txBad[0]) }
else { Ok 'ops.transaction' ("every operation states its boundary; trade is two-phase" -f 0) }

# --- ops.guard --------------------------------------------------------------------------------
$guardBad = @()
$guardRequired = @('craft_or_consume', 'trade', 'mail_claim', 'deduct')
$qtyDecrement = @('craft_or_consume', 'deduct')
foreach ($o in $ops) {
    $oid = S $o 'operation_id'
    $kind = S $o 'kind'
    $guard = P $o 'guard'
    if ($null -eq $guard) {
        if (InSet $kind $guardRequired) { $guardBad = $guardBad + ("{0}: a {1} operation with no guard - SELECT then UPDATE is the lost update" -f $oid, $kind) }
        continue
    }
    $gk = S $guard 'kind'
    $stmt = S $guard 'statement'
    if ($gk -eq 'read_then_write') { $guardBad = $guardBad + ("{0}: guard is read_then_write - this is the classic dupe" -f $oid) }
    elseif (-not (InSet $gk @('conditional_update', 'row_lock', 'serializable', 'unique_insert'))) {
        $guardBad = $guardBad + ("{0}: guard.kind '{1}' is not one of conditional_update|row_lock|serializable|unique_insert" -f $oid, $gk)
    }
    elseif ($gk -eq 'conditional_update') {
        if ($stmt -notmatch '(?i)\bwhere\b') { $guardBad = $guardBad + ("{0}: conditional_update without a WHERE clause" -f $oid) }
        elseif ((InSet $kind $qtyDecrement) -and ($stmt -notmatch '>=' -and $stmt -notmatch '>')) {
            $guardBad = $guardBad + ("{0}: decrement guard must carry the qty bound (qty >= n) in the same statement" -f $oid)
        }
    }
    elseif ($gk -eq 'row_lock') {
        if ($stmt -notmatch '(?i)for\s+update') { $guardBad = $guardBad + ("{0}: row_lock guard without FOR UPDATE" -f $oid) }
    }
    elseif ($gk -eq 'unique_insert') {
        if ($stmt -notmatch '(?i)(\binsert\b|\bon\s+conflict\b)') { $guardBad = $guardBad + ("{0}: unique_insert guard does not name the insert" -f $oid) }
    }
    if ((InSet $kind $guardRequired) -and -not (InSet $gk @('conditional_update', 'row_lock', 'serializable'))) {
        $guardBad = $guardBad + ("{0}: {1} needs conditional_update|row_lock|serializable, got {2}" -f $oid, $kind, $gk)
    }
}
if ($guardBad.Count -gt 0) { No 'ops.guard' ("{0} issue(s), first: {1}" -f $guardBad.Count, $guardBad[0]) }
else { Ok 'ops.guard' 'no read-then-write; every decrement carries its bound in the statement' }

# --- ops.clientFields -------------------------------------------------------------------------
$clientBad = @()
$bannedField = '(?i)(^|_)(delta|amount|qty|quantity|balance|grant|reward|win|price|value)$'
foreach ($o in $ops) {
    $oid = S $o 'operation_id'
    if ((S $o 'decided_by') -ne 'server') { $clientBad = $clientBad + ("{0}: decided_by must be server" -f $oid) }
    $fields = A $o 'client_sends'
    if ($fields.Count -lt 1) { $clientBad = $clientBad + ("{0}: client_sends is empty - state what the client may ask for" -f $oid) }
    foreach ($f in $fields) {
        $fn = [string]$f
        if ($fn -match $bannedField) { $clientBad = $clientBad + ("{0}: client may send '{1}' - a client-chosen value is a grant" -f $oid, $fn) }
    }
}
if ($clientBad.Count -gt 0) { No 'ops.clientFields' ("{0} issue(s), first: {1}" -f $clientBad.Count, $clientBad[0]) }
else { Ok 'ops.clientFields' 'client sends intents only; no client-chosen delta, qty or balance' }

# --- ops.audit --------------------------------------------------------------------------------
$opAuditBad = @()
$auditTable = S (P $pkg 'audit_log') 'table'
$auditFields = @('at', 'actor', 'action', 'subject', 'before', 'after', 'request_id')
foreach ($o in $ops) {
    $oid = S $o 'operation_id'
    $au = P $o 'audit'
    if ($null -eq $au) { $opAuditBad = $opAuditBad + ("{0}: no audit block" -f $oid); continue }
    if ([string]::IsNullOrWhiteSpace((S $au 'table'))) { $opAuditBad = $opAuditBad + ("{0}: audit.table missing" -f $oid) }
    elseif ($auditTable -ne "" -and (S $au 'table') -ne $auditTable) { $opAuditBad = $opAuditBad + ("{0}: audit.table '{1}' is not audit_log.table '{2}'" -f $oid, (S $au 'table'), $auditTable) }
    $have = A $au 'fields'
    $haveStrings = @()
    foreach ($f in $have) { $haveStrings = $haveStrings + [string]$f }
    foreach ($f in $auditFields) {
        if (-not (InSet $f $haveStrings)) { $opAuditBad = $opAuditBad + ("{0}: audit.fields is missing '{1}'" -f $oid, $f) }
    }
}
if ($opAuditBad.Count -gt 0) { No 'ops.audit' ("{0} issue(s), first: {1}" -f $opAuditBad.Count, $opAuditBad[0]) }
else { Ok 'ops.audit' 'every operation names the audit table and all seven fields (who/what/when/before/after/request)' }

# --- currency.declared ------------------------------------------------------------------------
$curBad = @()
$currencies = A $pkg 'currencies'
$exponents = @{}
foreach ($c in $currencies) {
    $code = S $c 'code'
    if ([string]::IsNullOrWhiteSpace($code)) { $curBad = $curBad + 'a currency has no code'; continue }
    $exp = P $c 'exponent'
    if (-not (IsInt $exp) -or [double]$exp -lt 0 -or [double]$exp -gt 4) { $curBad = $curBad + ("{0}: exponent must be an integer 0..4 (minor units of this currency)" -f $code) }
    else { $exponents[$code] = [double]$exp }
    if (-not (InSet (S $c 'kind') @('soft', 'hard'))) { $curBad = $curBad + ("{0}: kind must be soft|hard" -f $code) }
}
foreach ($m in $mutations) {
    $code = S $m 'currency'
    if (-not (InSet $code $currencyCodes)) { $curBad = $curBad + ("mutation {0}: currency '{1}' is not declared" -f (S $m 'mutation_id'), $code) }
    foreach ($f in @('delta_minor', 'balance_before_minor', 'balance_after_minor', 'sequence')) {
        if (-not (IsInt (P $m $f))) { $curBad = $curBad + ("mutation {0}: {1} must be an integer - float money drifts" -f (S $m 'mutation_id'), $f) }
    }
}
if ($curBad.Count -gt 0) { No 'currency.declared' ("{0} issue(s), first: {1}" -f $curBad.Count, $curBad[0]) }
else { Ok 'currency.declared' ("{0} currencies with exponents, {1} mutations in integer minor units" -f $currencies.Count, $mutations.Count) }

# --- currency.chain ---------------------------------------------------------------------------
$chainBad = @()
$lastAfter = @{}
$groups = $mutations | Group-Object { "{0}|{1}" -f (S $_ 'account_id'), (S $_ 'currency') }
foreach ($g in $groups) {
    $ordered = @($g.Group | Sort-Object { SortNum $_ 'sequence' })
    $expectedSeq = 1
    $prevAfter = $null
    foreach ($m in $ordered) {
        $mid = S $m 'mutation_id'
        $seq = NumOf (P $m 'sequence')
        $before = NumOf (P $m 'balance_before_minor')
        $after = NumOf (P $m 'balance_after_minor')
        $delta = NumOf (P $m 'delta_minor')
        if ($null -eq $seq -or $null -eq $before -or $null -eq $after -or $null -eq $delta) {
            $chainBad = $chainBad + ("{0}: non-integer sequence/delta/balance - the chain cannot be checked" -f $mid)
            continue
        }
        if ($seq -ne $expectedSeq) { $chainBad = $chainBad + ("{0}: sequence {1} in {2}, expected {3} (gapless per account+currency)" -f $mid, $seq, $g.Name, $expectedSeq) }
        $expectedSeq = $seq + 1
        if ($null -eq $prevAfter) {
            if ($before -ne 0) { $chainBad = $chainBad + ("{0}: first mutation starts at {1}, not 0" -f $mid, $before) }
        }
        elseif ($before -ne $prevAfter) {
            $chainBad = $chainBad + ("{0}: balance_before {1} does not equal the previous balance_after {2} - a row is missing or reordered" -f $mid, $before, $prevAfter)
        }
        if (($before + $delta) -ne $after) { $chainBad = $chainBad + ("{0}: {1} + {2} != {3} (balance_after)" -f $mid, $before, $delta, $after) }
        if ($before -lt 0 -or $after -lt 0) { $chainBad = $chainBad + ("{0}: negative balance ({1} -> {2})" -f $mid, $before, $after) }
        $prevAfter = $after
    }
    $lastAfter[$g.Name] = $prevAfter
}
if ($chainBad.Count -gt 0) { No 'currency.chain' ("{0} break(s), first: {1}" -f $chainBad.Count, $chainBad[0]) }
else { Ok 'currency.chain' ("{0} account+currency chain(s) contiguous from 0, before + delta = after everywhere" -f $groups.Count) }

# --- currency.balances ------------------------------------------------------------------------
$balBad = @()
foreach ($a in $accounts) {
    $aid = S $a 'account_id'
    $bal = P $a 'balances'
    foreach ($code in $currencyCodes) {
        $declared = P $bal $code
        if ($null -eq $declared) { continue }
        $key = "{0}|{1}" -f $aid, $code
        $derived = 0
        if ($lastAfter.ContainsKey($key) -and $null -ne $lastAfter[$key]) { $derived = [double]$lastAfter[$key] }
        if (-not (IsInt $declared)) {
            $balBad = $balBad + ("{0}: declared {1} is not an integer minor-unit value" -f $aid, $code)
        }
        elseif ([double]$declared -ne $derived) {
            $balBad = $balBad + ("{0}: declared {1} = {2}, derived from mutations = {3}" -f $aid, $code, $declared, $derived)
        }
    }
}
if ($balBad.Count -gt 0) { No 'currency.balances' ("{0} drift(s), first: {1}" -f $balBad.Count, $balBad[0]) }
else { Ok 'currency.balances' 'every declared balance equals the balance derived from the mutation rows' }

# --- currency.idempotency ---------------------------------------------------------------------
$dupKeys = @()
$seenKeys = @{}
foreach ($m in $mutations) {
    $key = "{0}|{1}|{2}" -f (S $m 'account_id'), (S $m 'currency'), (S $m 'idempotency_key')
    if ([string]::IsNullOrWhiteSpace((S $m 'idempotency_key'))) { $dupKeys = $dupKeys + ("{0}: empty idempotency_key" -f (S $m 'mutation_id')) }
    elseif ($seenKeys.ContainsKey($key)) { $dupKeys = $dupKeys + ("duplicate key '{0}' on {1} and {2} - the grant landed twice" -f $key, $seenKeys[$key], (S $m 'mutation_id')) }
    else { $seenKeys[$key] = (S $m 'mutation_id') }
}
if ($dupKeys.Count -gt 0) { No 'currency.idempotency' ("{0} issue(s), first: {1}" -f $dupKeys.Count, $dupKeys[0]) }
else { Ok 'currency.idempotency' ("{0} keys, one key = one mutation per account+currency" -f $mutations.Count) }

# --- inventory.chain --------------------------------------------------------------------------
$invBad = @()
$invGroups = $events | Group-Object { "{0}|{1}" -f (S $_ 'character_id'), (S $_ 'item_id') }
foreach ($g in $invGroups) {
    $ordered = @($g.Group | Sort-Object { SortNum $_ 'sequence' })
    $expectedSeq = 1
    $prevQty = $null
    foreach ($e in $ordered) {
        $eid = S $e 'event_id'
        $seq = NumOf (P $e 'sequence')
        $before = NumOf (P $e 'qty_before')
        $after = NumOf (P $e 'qty_after')
        $delta = NumOf (P $e 'delta')
        if ($null -eq $seq -or $null -eq $before -or $null -eq $after -or $null -eq $delta) {
            $invBad = $invBad + ("{0}: non-integer sequence/delta/qty - the chain cannot be checked" -f $eid)
            continue
        }
        if ($seq -ne $expectedSeq) { $invBad = $invBad + ("{0}: sequence {1} in {2}, expected {3}" -f $eid, $seq, $g.Name, $expectedSeq) }
        $expectedSeq = $seq + 1
        if ($null -eq $prevQty) { if ($before -ne 0) { $invBad = $invBad + ("{0}: first event starts at qty {1}, not 0" -f $eid, $before) } }
        elseif ($before -ne $prevQty) { $invBad = $invBad + ("{0}: qty_before {1} != previous qty_after {2}" -f $eid, $before, $prevQty) }
        if (($before + $delta) -ne $after) { $invBad = $invBad + ("{0}: {1} + {2} != {3}" -f $eid, $before, $delta, $after) }
        if ($before -lt 0 -or $after -lt 0) { $invBad = $invBad + ("{0}: negative quantity ({1} -> {2})" -f $eid, $before, $after) }
        $prevQty = $after
    }
}
if ($invBad.Count -gt 0) { No 'inventory.chain' ("{0} break(s), first: {1}" -f $invBad.Count, $invBad[0]) }
else { Ok 'inventory.chain' ("{0} character+item chain(s) contiguous, qty never negative" -f $invGroups.Count) }

# --- inventory.idempotency --------------------------------------------------------------------
$invKeys = @()
$seenInv = @{}
foreach ($e in $events) {
    $key = "{0}|{1}|{2}" -f (S $e 'character_id'), (S $e 'item_id'), (S $e 'idempotency_key')
    if ([string]::IsNullOrWhiteSpace((S $e 'idempotency_key'))) { $invKeys = $invKeys + ("{0}: empty idempotency_key" -f (S $e 'event_id')) }
    elseif ($seenInv.ContainsKey($key)) { $invKeys = $invKeys + ("duplicate key '{0}' on {1} and {2} - the item landed twice" -f $key, $seenInv[$key], (S $e 'event_id')) }
    else { $seenInv[$key] = (S $e 'event_id') }
}
if ($invKeys.Count -gt 0) { No 'inventory.idempotency' ("{0} issue(s), first: {1}" -f $invKeys.Count, $invKeys[0]) }
else { Ok 'inventory.idempotency' ("{0} keys, one key = one event per character+item (both craft legs may share a key)" -f $events.Count) }

# --- audit.appendOnly -------------------------------------------------------------------------
$auditLog = P $pkg 'audit_log'
$apBad = @()
if ((P $auditLog 'insert_only') -ne $true) { $apBad = $apBad + 'audit_log.insert_only must be true' }
if ((P $auditLog 'no_update_path') -ne $true) { $apBad = $apBad + 'audit_log.no_update_path must be true - name the revoke' }
$seqInfo = P $auditLog 'sequence'
if ((P $seqInfo 'gapless') -ne $true) { $apBad = $apBad + 'audit_log.sequence.gapless must be true' }
$seqFrom = P $seqInfo 'from'
$seqTo = P $seqInfo 'to'
if (-not (IsInt $seqFrom) -or -not (IsInt $seqTo) -or [double]$seqTo -lt [double]$seqFrom) {
    $apBad = $apBad + 'audit_log.sequence.from/to must be integers with to >= from'
}
else {
    $expectedCount = [double]$seqTo - [double]$seqFrom + 1
    if ($auditRows.Count -ne $expectedCount) { $apBad = $apBad + ("rows {0} != declared range {1}..{2}" -f $auditRows.Count, $seqFrom, $seqTo) }
    $seqSeen = @()
    $idSeen = @()
    foreach ($r in $auditRows) {
        $seq = P $r 'seq'
        if (-not (IsInt $seq)) { $apBad = $apBad + ("row {0}: seq is not an integer" -f (S $r 'audit_id')); continue }
        $seqSeen = $seqSeen + [double]$seq
        $rid = S $r 'audit_id'
        if (InSet $rid $idSeen) { $apBad = $apBad + ("duplicate audit_id {0}" -f $rid) } else { $idSeen = $idSeen + $rid }
        if (-not (IsIso (S $r 'at'))) { $apBad = $apBad + ("row {0}: at is not ISO-8601 UTC" -f $rid) }
        if (-not (InSet (S (P $r 'actor') 'type') @('player', 'system', 'admin'))) { $apBad = $apBad + ("row {0}: actor.type must be player|system|admin" -f $rid) }
        if ([string]::IsNullOrWhiteSpace((S (P $r 'actor') 'id'))) { $apBad = $apBad + ("row {0}: actor.id missing" -f $rid) }
        if ([string]::IsNullOrWhiteSpace((S $r 'request_id'))) { $apBad = $apBad + ("row {0}: request_id missing - the row cannot be joined to a retry" -f $rid) }
        if ([string]::IsNullOrWhiteSpace((S $r 'code_path'))) { $apBad = $apBad + ("row {0}: code_path missing" -f $rid) }
    }
    for ($i = [double]$seqFrom; $i -le [double]$seqTo; $i++) {
        if (-not (InNumSet $seqSeen $i)) { $apBad = $apBad + ("sequence {0} is missing from the rows - the log has a hole" -f $i) }
    }
}
if ($apBad.Count -gt 0) { No 'audit.appendOnly' ("{0} issue(s), first: {1}" -f $apBad.Count, $apBad[0]) }
else { Ok 'audit.appendOnly' ("insert-only, no update path, sequence {0}..{1} gapless over {2} rows" -f $seqFrom, $seqTo, $auditRows.Count) }

# --- audit.rows -------------------------------------------------------------------------------
$rowBad = @()
foreach ($r in $auditRows) {
    $rid = S $r 'audit_id'
    if ([string]::IsNullOrWhiteSpace($rid)) { $rowBad = $rowBad + 'an audit row has no audit_id'; continue }
    if ([string]::IsNullOrWhiteSpace((S $r 'action'))) { $rowBad = $rowBad + ("{0}: action missing" -f $rid) }
    if (-not (InSet (S (P $r 'subject') 'type') @('currency', 'inventory', 'account', 'character'))) { $rowBad = $rowBad + ("{0}: subject.type must be currency|inventory|account|character" -f $rid) }
    if ([string]::IsNullOrWhiteSpace((S (P $r 'subject') 'id'))) { $rowBad = $rowBad + ("{0}: subject.id missing" -f $rid) }
    if (-not (HasP $r 'before')) { $rowBad = $rowBad + ("{0}: before is absent (null is allowed, absence is not)" -f $rid) }
    if ($null -eq (P $r 'after')) { $rowBad = $rowBad + ("{0}: after is null - a value change must record the new value" -f $rid) }
}
if ($rowBad.Count -gt 0) { No 'audit.rows' ("{0} issue(s), first: {1}" -f $rowBad.Count, $rowBad[0]) }
else { Ok 'audit.rows' ("{0} rows carry actor, subject, before, after and the request id" -f $auditRows.Count) }

# --- audit.join -------------------------------------------------------------------------------
$joinBad = @()
foreach ($m in $mutations) {
    if (-not (InSet (S $m 'audit_id') $auditIds)) { $joinBad = $joinBad + ("mutation {0} -> no audit row '{1}'" -f (S $m 'mutation_id'), (S $m 'audit_id')) }
}
foreach ($e in $events) {
    if (-not (InSet (S $e 'audit_id') $auditIds)) { $joinBad = $joinBad + ("event {0} -> no audit row '{1}'" -f (S $e 'event_id'), (S $e 'audit_id')) }
}
if ($joinBad.Count -gt 0) { No 'audit.join' ("{0} unjoined mutation(s), first: {1}" -f $joinBad.Count, $joinBad[0]) }
else { Ok 'audit.join' ("{0} mutation(s) each join to an existing audit row" -f ($mutations.Count + $events.Count)) }

# --- save.chain -------------------------------------------------------------------------------
$saveSchema = P $pkg 'save_schema'
$saveBad = @()
if ((S $saveSchema 'record_field') -ne 'save_version') { $saveBad = $saveBad + "save_schema.record_field must be 'save_version'" }
$curV = P $saveSchema 'current_version'
$minV = P $saveSchema 'min_supported_version'
if (-not (IsInt $curV) -or [double]$curV -lt 1) { $saveBad = $saveBad + 'current_version must be an integer >= 1' }
if (-not (IsInt $minV) -or [double]$minV -lt 1) { $saveBad = $saveBad + 'min_supported_version must be an integer >= 1' }
if ((IsInt $curV) -and (IsInt $minV) -and [double]$minV -gt [double]$curV) { $saveBad = $saveBad + 'min_supported_version is above current_version' }
if ((IsInt $curV) -and (IsInt $minV)) {
    $ordered = @($migrations | Sort-Object { SortNum $_ 'from' })
    if ($ordered.Count -ne ([double]$curV - [double]$minV)) {
        $saveBad = $saveBad + ("{0} migration(s) for a range that needs {1}" -f $ordered.Count, ([double]$curV - [double]$minV))
    }
    $expectFrom = [double]$minV
    foreach ($mg in $ordered) {
        $f = P $mg 'from'
        $t = P $mg 'to'
        if (-not (IsInt $f) -or -not (IsInt $t)) { $saveBad = $saveBad + 'a migration has a non-integer from/to'; continue }
        if ([double]$f -ne $expectFrom) { $saveBad = $saveBad + ("migration from {0} where {1} was expected - the chain has a hole" -f $f, $expectFrom) }
        if ([double]$t -ne ([double]$f + 1)) { $saveBad = $saveBad + ("migration {0}->{1} skips a version" -f $f, $t) }
        if ([string]::IsNullOrWhiteSpace((S $mg 'description'))) { $saveBad = $saveBad + ("migration {0}->{1}: no description" -f $f, $t) }
        if ([string]::IsNullOrWhiteSpace((S $mg 'code_path'))) { $saveBad = $saveBad + ("migration {0}->{1}: no code_path" -f $f, $t) }
        if (-not (HasP $mg 'reversible')) { $saveBad = $saveBad + ("migration {0}->{1}: reversible flag missing" -f $f, $t) }
        $expectFrom = [double]$t
    }
    if ($ordered.Count -gt 0 -and $expectFrom -ne [double]$curV) { $saveBad = $saveBad + ("the chain ends at {0}, current_version is {1}" -f $expectFrom, $curV) }
}
if ($saveBad.Count -gt 0) { No 'save.chain' ("{0} issue(s), first: {1}" -f $saveBad.Count, $saveBad[0]) }
else { Ok 'save.chain' ("contiguous upgrade chain {0}..{1}, every step documented and reversible-flagged" -f $minV, $curV) }

# --- save.records -----------------------------------------------------------------------------
$recBad = @()
$charVersion = @{}
foreach ($a in $accounts) { foreach ($c in (A $a 'characters')) { $charVersion[(S $c 'character_id')] = (P $c 'save_version') } }
$seenRec = @()
foreach ($r in $saveRecords) {
    $cid = S $r 'character_id'
    if (InSet $cid $seenRec) { $recBad = $recBad + ("duplicate save record for {0}" -f $cid) } else { $seenRec = $seenRec + $cid }
    $v = P $r 'save_version'
    if (-not (IsInt $v) -or [double]$v -lt 1) { $recBad = $recBad + ("{0}: save_version must be an integer >= 1" -f $cid) }
    elseif ($charVersion.ContainsKey($cid) -and (IsInt $charVersion[$cid]) -and [double]$charVersion[$cid] -ne [double]$v) {
        $recBad = $recBad + ("{0}: the save record says version {1}, the character field says {2}" -f $cid, $v, $charVersion[$cid])
    }
    if ((HasP $r 'upgraded_from') -and $null -ne (P $r 'upgraded_from') -and -not (IsInt (P $r 'upgraded_from'))) {
        $recBad = $recBad + ("{0}: upgraded_from must be an integer or null" -f $cid)
    }
    if (-not (IsIso (S $r 'at'))) { $recBad = $recBad + ("{0}: at is not ISO-8601 UTC" -f $cid) }
}
foreach ($cid in $characterIds) {
    if (-not (InSet $cid $seenRec)) { $recBad = $recBad + ("character {0} has no save record" -f $cid) }
}
if ($recBad.Count -gt 0) { No 'save.records' ("{0} issue(s), first: {1}" -f $recBad.Count, $recBad[0]) }
else { Ok 'save.records' ("{0} records, every character present and every version agreeing with the character field" -f $saveRecords.Count) }

# --- save.futureRejected ----------------------------------------------------------------------
$futBad = @()
$policy = S $saveSchema 'future_version_policy'
if ($policy -ne 'reject') { $futBad = $futBad + ("future_version_policy is '{0}', not 'reject' - a newer save must be refused, not guessed at" -f $policy) }
if ((IsInt $curV) -and (IsInt $minV)) {
    foreach ($r in $saveRecords) {
        $v = P $r 'save_version'
        if (-not (IsInt $v)) { continue }
        if ([double]$v -gt [double]$curV) { $futBad = $futBad + ("{0}: save version {1} is above current {2} - a future save was loaded" -f (S $r 'character_id'), $v, $curV) }
        if ([double]$v -lt [double]$minV) { $futBad = $futBad + ("{0}: save version {1} is below the supported minimum {2} - it must be refused" -f (S $r 'character_id'), $v, $minV) }
    }
}
if ($futBad.Count -gt 0) { No 'save.futureRejected' ("{0} issue(s), first: {1}" -f $futBad.Count, $futBad[0]) }
else { Ok 'save.futureRejected' ("policy reject; every record inside {0}..{1}" -f $minV, $curV) }

# --- limits.coverage --------------------------------------------------------------------------
$limitBad = @()
$limitActions = @()
foreach ($l in $limits) { $limitActions = $limitActions + (S $l 'action') }
foreach ($oid in $opIds) {
    if (-not (InSet $oid $limitActions)) { $limitBad = $limitBad + ("operation {0} has no rate-limit row" -f $oid) }
}
foreach ($req in @('login_attempt', 'chat')) {
    if (-not (InSet $req $limitActions)) { $limitBad = $limitBad + ("'{0}' has no rate-limit row" -f $req) }
}
if ($limitBad.Count -gt 0) { No 'limits.coverage' ("{0} uncovered action(s), first: {1}" -f $limitBad.Count, $limitBad[0]) }
else { Ok 'limits.coverage' ("{0} actions limited: every operation plus login_attempt and chat" -f $limits.Count) }

# --- limits.shape -----------------------------------------------------------------------------
$shapeBad = @()
foreach ($l in $limits) {
    $act = S $l 'action'
    if (-not (InSet (S $l 'dimension') @('player', 'account', 'character', 'ip', 'device'))) { $shapeBad = $shapeBad + ("{0}: dimension must be player|account|character|ip|device" -f $act) }
    $w = P $l 'window_seconds'
    if (-not (IsInt $w) -or [double]$w -le 0) { $shapeBad = $shapeBad + ("{0}: window_seconds must be an integer > 0" -f $act) }
    $mx = P $l 'max_per_window'
    if (-not (IsInt $mx) -or [double]$mx -le 0) { $shapeBad = $shapeBad + ("{0}: max_per_window must be an integer > 0" -f $act) }
    if ((S $l 'enforced_at') -ne 'server') { $shapeBad = $shapeBad + ("{0}: enforced_at must be server, got '{1}' - a client timer is not a limit" -f $act, (S $l 'enforced_at')) }
    if (-not (InSet (S $l 'on_limit') @('reject_429', 'drop_with_notice', 'queue'))) { $shapeBad = $shapeBad + ("{0}: on_limit must be reject_429|drop_with_notice|queue" -f $act) }
    if ([string]::IsNullOrWhiteSpace((S $l 'code_path'))) { $shapeBad = $shapeBad + ("{0}: code_path missing" -f $act) }
}
if ($shapeBad.Count -gt 0) { No 'limits.shape' ("{0} issue(s), first: {1}" -f $shapeBad.Count, $shapeBad[0]) }
else { Ok 'limits.shape' ("{0} limits carry dimension, window, max, server enforcement and a code path" -f $limits.Count) }

# --- anomaly.noAutoBan ------------------------------------------------------------------------
$anomBad = @()
$anomRules = A $pkg 'anomaly_rules'
foreach ($r in $anomRules) {
    $rid = S $r 'rule_id'
    if (-not (InSet (S $r 'action') @('log', 'review'))) { $anomBad = $anomBad + ("{0}: action '{1}' is not log|review - an anomaly never bans" -f $rid, (S $r 'action')) }
    if ([string]::IsNullOrWhiteSpace((S $r 'metric'))) { $anomBad = $anomBad + ("{0}: metric missing" -f $rid) }
    if ([string]::IsNullOrWhiteSpace((S $r 'unit'))) { $anomBad = $anomBad + ("{0}: unit missing - 'value created per hour' is not a number without one" -f $rid) }
    if ([string]::IsNullOrWhiteSpace((S $r 'owner'))) { $anomBad = $anomBad + ("{0}: owner missing - a rule nobody owns is a dashboard" -f $rid) }
    $w = P $r 'window_seconds'
    if (-not (IsInt $w) -or [double]$w -le 0) { $anomBad = $anomBad + ("{0}: window_seconds must be an integer > 0" -f $rid) }
    $th = P $r 'threshold'
    if ($null -eq $th) { $anomBad = $anomBad + ("{0}: threshold missing" -f $rid) }
}
$pol = P (P $pkg 'fraud') 'review_policy'
if ((P $pol 'auto_ban') -ne $false) { $anomBad = $anomBad + 'fraud.review_policy.auto_ban must be false' }
if ((P $pol 'reviewer_required') -ne $true) { $anomBad = $anomBad + 'fraud.review_policy.reviewer_required must be true' }
if (-not (IsInt (P $pol 'sla_hours')) -or [double](P $pol 'sla_hours') -le 0) { $anomBad = $anomBad + 'fraud.review_policy.sla_hours must be an integer > 0' }
if ($anomBad.Count -gt 0) { No 'anomaly.noAutoBan' ("{0} issue(s), first: {1}" -f $anomBad.Count, $anomBad[0]) }
else { Ok 'anomaly.noAutoBan' ("{0} rules log or review; auto_ban is false; a named reviewer is required" -f $anomRules.Count) }

# --- fraud.ownership --------------------------------------------------------------------------
$fraud = P $pkg 'fraud'
$ownBad = @()
$gameSignals = @('dupe_grant', 'trade_ring', 'rmt', 'account_share', 'economy_anomaly')
$walletSignals = @('bonus_abuse', 'instrument_reuse', 'reversal_pattern', 'chargeback_abuse')
$netcodeSignals = @('speed_hack', 'aim_snap', 'fire_rate')
if ((S $fraud 'owner') -ne 'game-backend') { $ownBad = $ownBad + ("fraud.owner is '{0}', must be game-backend" -f (S $fraud 'owner')) }
foreach ($sig in (A $fraud 'signals')) {
    $name = S $sig 'signal'
    if (InSet $name $walletSignals) { $ownBad = $ownBad + ("signal '{0}' is owned by casino-wallet-ledger (Phase 7) - delete it here and point there" -f $name) }
    elseif (InSet $name $netcodeSignals) { $ownBad = $ownBad + ("signal '{0}' is an in-session check owned by game-netcode (Phase 4) - delete it here" -f $name) }
    elseif (-not (InSet $name $gameSignals)) { $ownBad = $ownBad + ("signal '{0}' is not one of {1}" -f $name, ($gameSignals -join '|')) }
}
if ($ownBad.Count -gt 0) { No 'fraud.ownership' ("{0} issue(s), first: {1}" -f $ownBad.Count, $ownBad[0]) }
else { Ok 'fraud.ownership' ("this skill owns {0} player-facing signals; wallet and netcode signals are refused" -f (A $fraud 'signals').Count) }

# --- fraud.signals ----------------------------------------------------------------------------
$sigBad = @()
foreach ($sig in (A $fraud 'signals')) {
    $name = S $sig 'signal'
    if ([string]::IsNullOrWhiteSpace((S $sig 'query'))) { $sigBad = $sigBad + ("{0}: no query - a signal that cannot be run is an opinion" -f $name) }
    if ([string]::IsNullOrWhiteSpace((S $sig 'threshold'))) { $sigBad = $sigBad + ("{0}: no threshold" -f $name) }
    if ((S $sig 'action') -ne 'review') { $sigBad = $sigBad + ("{0}: action must be review" -f $name) }
}
if ($sigBad.Count -gt 0) { No 'fraud.signals' ("{0} issue(s), first: {1}" -f $sigBad.Count, $sigBad[0]) }
else { Ok 'fraud.signals' 'every signal carries a runnable query, a threshold and a review action' }

# --- fraud.reviews ----------------------------------------------------------------------------
$revBad = @()
$reviewable = @()
foreach ($m in $mutations) { $reviewable = $reviewable + (S $m 'mutation_id') }
foreach ($e in $events) { $reviewable = $reviewable + (S $e 'event_id') }
foreach ($r in $auditRows) { $reviewable = $reviewable + (S $r 'audit_id') }
foreach ($rv in (A $fraud 'reviews')) {
    $rid = S $rv 'review_id'
    $players = A $rv 'player_ids'
    if ($players.Count -lt 1) { $revBad = $revBad + ("{0}: no player_ids" -f $rid) }
    foreach ($p in $players) { if (-not (InSet ([string]$p) $accountIds)) { $revBad = $revBad + ("{0}: unknown account {1}" -f $rid, $p) } }
    $ev = A $rv 'evidence_refs'
    if ($ev.Count -lt 1) { $revBad = $revBad + ("{0}: no evidence_refs - a review without evidence is a hunch" -f $rid) }
    foreach ($x in $ev) { if (-not (InSet ([string]$x) $reviewable)) { $revBad = $revBad + ("{0}: evidence_ref '{1}' does not exist in this package" -f $rid, $x) } }
    if (-not (IsIso (S $rv 'reviewed_at'))) { $revBad = $revBad + ("{0}: reviewed_at is not ISO-8601 UTC" -f $rid) }
    if ([string]::IsNullOrWhiteSpace((S $rv 'reviewer'))) { $revBad = $revBad + ("{0}: no named reviewer - a decision without a person is an auto-ban" -f $rid) }
    if (-not (InSet (S $rv 'decision') @('no_action', 'rollback_grant', 'compensation', 'account_suspend', 'refer_to_legal'))) {
        $revBad = $revBad + ("{0}: decision must be no_action|rollback_grant|compensation|account_suspend|refer_to_legal" -f $rid)
    }
    if ([string]::IsNullOrWhiteSpace((S $rv 'note'))) { $revBad = $revBad + ("{0}: note missing" -f $rid) }
}
if ($revBad.Count -gt 0) { No 'fraud.reviews' ("{0} issue(s), first: {1}" -f $revBad.Count, $revBad[0]) }
else { Ok 'fraud.reviews' ("{0} review(s), each with a reviewer, a decision and evidence that exists" -f (A $fraud 'reviews').Count) }

# --- mm.bands ---------------------------------------------------------------------------------
$mm = P $pkg 'matchmaking'
$mmBad = @()
if ((P $mm 'applicable') -eq $false) {
    if ([string]::IsNullOrWhiteSpace((S $mm 'reason'))) { $mmBad = $mmBad + 'matchmaking is not applicable and no reason is given' }
    else { Ok 'mm.bands' ("not applicable: {0}" -f (S $mm 'reason')) }
}
else {
    $buckets = A $mm 'buckets'
    if ($buckets.Count -lt 1) { $mmBad = $mmBad + 'no matchmaking buckets and no applicable:false reason' }
    foreach ($b in $buckets) {
        $mode = S $b 'mode'
        foreach ($f in @('skill_band', 'latency_band_ms', 'max_wait_s', 'widen_every_s')) {
            $v = P $b $f
            if (-not (IsInt $v) -or [double]$v -le 0) { $mmBad = $mmBad + ("{0}: {1} must be an integer > 0" -f $mode, $f) }
        }
        $widen = P $b 'widen_every_s'
        $wait = P $b 'max_wait_s'
        if ((IsInt $widen) -and (IsInt $wait) -and [double]$widen -gt [double]$wait) { $mmBad = $mmBad + ("{0}: widening every {1}s never fires inside a {2}s wait" -f $mode, $widen, $wait) }
        if ([string]::IsNullOrWhiteSpace((S $b 'code_path'))) { $mmBad = $mmBad + ("{0}: code_path missing" -f $mode) }
    }
    if ($mmBad.Count -gt 0) { No 'mm.bands' ("{0} issue(s), first: {1}" -f $mmBad.Count, $mmBad[0]) }
    else { Ok 'mm.bands' ("{0} bucket(s) with skill band, latency band, max wait and widening cadence" -f $buckets.Count) }
}

# --- mm.lobby ---------------------------------------------------------------------------------
$lobbyBad = @()
if ((P $mm 'applicable') -eq $false) { Ok 'mm.lobby' 'not applicable (no matchmade lobby)' }
else {
    $lobby = P $mm 'lobby'
    if ($null -eq $lobby) { $lobbyBad = $lobbyBad + 'lobby block missing' }
    else {
        if ((S $lobby 'owner') -ne 'server') { $lobbyBad = $lobbyBad + 'lobby.owner must be server - a client-owned lobby is a host-migration outage' }
        $mig = P $lobby 'owner_migration'
        if ($null -eq $mig) { $lobbyBad = $lobbyBad + 'lobby.owner_migration missing' }
        else {
            if ([string]::IsNullOrWhiteSpace((S $mig 'trigger'))) { $lobbyBad = $lobbyBad + 'owner_migration.trigger missing' }
            if ([string]::IsNullOrWhiteSpace((S $mig 'path'))) { $lobbyBad = $lobbyBad + 'owner_migration.path missing' }
            if ([string]::IsNullOrWhiteSpace((S $mig 'code_path'))) { $lobbyBad = $lobbyBad + 'owner_migration.code_path missing' }
        }
    }
    if ($lobbyBad.Count -gt 0) { No 'mm.lobby' ($lobbyBad -join '; ') }
    else { Ok 'mm.lobby' ("server-owned, owner migrates on '{0}'" -f (S (P $lobby 'owner_migration') 'trigger')) }
}

# --- handoff.resumable ------------------------------------------------------------------------
$ho = P $pkg 'handoff'
$shards = A $pkg 'shards'
$hoBad = @()
if ((P $ho 'applicable') -eq $false) {
    if ([string]::IsNullOrWhiteSpace((S $ho 'reason'))) { $hoBad = $hoBad + 'handoff is not applicable and no reason is given' }
    elseif ($shards.Count -gt 1) { $hoBad = $hoBad + ("{0} shards exist, so a handoff path is required" -f $shards.Count) }
    else { Ok 'handoff.resumable' ("not applicable: {0}" -f (S $ho 'reason')) }
}
else {
    if ([string]::IsNullOrWhiteSpace((S $ho 'transaction_scope'))) { $hoBad = $hoBad + 'transaction_scope missing' }
    if ((P $ho 'session_token_rotated') -ne $true) { $hoBad = $hoBad + 'session_token_rotated must be true - a token that survives a shard move crosses trust boundaries' }
    if ((P $ho 'resumable') -ne $true) { $hoBad = $hoBad + 'resumable must be true - a dropped handoff must not lose the character' }
    $to = P $ho 'timeout_s'
    if (-not (IsInt $to) -or [double]$to -le 0) { $hoBad = $hoBad + 'timeout_s must be an integer > 0' }
    if ([string]::IsNullOrWhiteSpace((S $ho 'failure_path'))) { $hoBad = $hoBad + 'failure_path missing' }
    if ([string]::IsNullOrWhiteSpace((S $ho 'code_path'))) { $hoBad = $hoBad + 'code_path missing' }
}
if ($hoBad.Count -gt 0) { No 'handoff.resumable' ("{0} issue(s), first: {1}" -f $hoBad.Count, $hoBad[0]) }
else { Ok 'handoff.resumable' ("{0} shard(s), token rotated, resumable, timeout {1}s" -f $shards.Count, (P $ho 'timeout_s')) }

# --- live.ops ---------------------------------------------------------------------------------
$live = P $pkg 'live_ops'
$liveBad = @()
$rs = S $live 'restart_strategy'
if ($rs -notmatch '(?i)(rolling|drain)') { $liveBad = $liveBad + "restart_strategy must state rolling or drain, got '{0}'" -f $rs }
$ds = P $live 'drain_seconds'
if (-not (IsInt $ds) -or [double]$ds -le 0) { $liveBad = $liveBad + 'drain_seconds must be an integer > 0' }
if ([string]::IsNullOrWhiteSpace((S $live 'rollback_build'))) { $liveBad = $liveBad + 'rollback_build missing - the previous build must stay deployable' }
$ec = P $live 'economy_correction'
if ($null -eq $ec) { $liveBad = $liveBad + 'economy_correction missing' }
else {
    if ((S $ec 'mechanism') -ne 'scripted_audited') { $liveBad = $liveBad + ("economy_correction.mechanism must be scripted_audited, got '{0}' - manual SQL has no audit trail" -f (S $ec 'mechanism')) }
    if ([string]::IsNullOrWhiteSpace((S $ec 'artifact'))) { $liveBad = $liveBad + 'economy_correction.artifact missing' }
    if ([string]::IsNullOrWhiteSpace((S $ec 'approver'))) { $liveBad = $liveBad + 'economy_correction.approver missing' }
}
if ([string]::IsNullOrWhiteSpace((S $live 'incident_status'))) { $liveBad = $liveBad + 'incident_status missing' }
if ([string]::IsNullOrWhiteSpace((S $live 'compensation_policy'))) { $liveBad = $liveBad + 'compensation_policy missing' }
if ($liveBad.Count -gt 0) { No 'live.ops' ("{0} issue(s), first: {1}" -f $liveBad.Count, $liveBad[0]) }
else { Ok 'live.ops' ("{0}; drain {1}s; rollback build kept; corrections scripted and approved by {2}" -f $rs, $ds, (S (P $live 'economy_correction') 'approver')) }

# --- summary ----------------------------------------------------------------------------------
Write-Output ""
Write-Output ("CHECKS: {0} passed, {1} failed, {2} total" -f $script:PassCount, $script:FailCount, ($script:PassCount + $script:FailCount))
if ($script:FailCount -gt 0) {
    Write-Output ""
    Write-Output "FAIL SUMMARY"
    foreach ($m in $script:FailMessages) { Write-Output ("  - {0}" -f $m) }
    Write-Output ""
    Write-Output "STATE MODEL CHECK: FAIL"
    exit 1
}
Write-Output "STATE MODEL CHECK: PASS"
exit 0
