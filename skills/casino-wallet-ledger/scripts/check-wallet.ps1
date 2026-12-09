#Requires -Version 5.1
<#
  check-wallet.ps1 - validates a casino wallet evidence package.

  Usage:
    powershell -NoProfile -File scripts/check-wallet.ps1 -Package wallet/wallet-package.json
    powershell -NoProfile -File scripts/check-wallet.ps1 -SelfTest

  Exit codes:
    0 = every check passed
    1 = at least one FAIL (the failing check ids are printed)
    2 = package missing, unreadable or not valid JSON (nothing can be checked)

  The package schema is documented in SKILL.md Phase 1..7 and in
  templates/wallet/wallet-package.template.json. This script checks structure,
  required fields, sourcing and the ledger invariants that can be recomputed from
  the export. It cannot prove anything about the live database; that is stated in
  SKILL.md "What this gate does not prove".
#>
[CmdletBinding()]
param(
  [string]$Package,
  [switch]$SelfTest
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }

$KINDS = @('opening', 'deposit', 'deposit_reversal', 'bet', 'settle', 'void', 'bonus_grant',
  'bonus_forfeit', 'bonus_expiry', 'withdrawal', 'withdrawal_reversal', 'fx_conversion', 'correction')
$ACTOR_TYPES = @('user', 'system', 'psp', 'provider')
$BET_STATES = @('open', 'settled', 'voided')
$GRANT_STATES = @('active', 'wagering_complete', 'forfeited', 'expired')
$WD_STATES = @('requested', 'pending_verification', 'approved', 'processing', 'paid', 'rejected', 'cancelled', 'reversed')
$KYC_STATES = @('unverified', 'pending', 'verified', 'rejected', 'expired')
$KYC_TIERS = @('T0', 'T1', 'T2', 'T3', 'T4')
$RECON_CHECK_IDS = @('player_float', 'provider_totals', 'psp_settlement', 'bonus_liability')

$SUBTYPE_TYPE = @{
  player_cash     = 'liability'
  player_bonus    = 'liability'
  game_liability  = 'liability'
  gateway_clearing = 'asset'
  player_receivable = 'asset'
  house_revenue   = 'revenue'
  bonus_expense   = 'expense'
  operator_equity = 'equity'
}

$ALLOWED_TRANSITIONS = @{
  requested            = @('pending_verification', 'approved', 'rejected', 'cancelled')
  pending_verification = @('approved', 'rejected', 'cancelled')
  approved             = @('processing', 'cancelled')
  processing           = @('paid', 'rejected')
  paid                 = @('reversed')
  rejected             = @()
  cancelled            = @()
  reversed             = @()
}

# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
function Get-Prop {
  param([object]$Object, [string]$Name)
  if ($null -eq $Object) { return $null }
  $prop = $Object.PSObject.Properties[$Name]
  if ($null -eq $prop) { return $null }
  return $prop.Value
}

function Get-Text {
  param([object]$Object, [string]$Name, [string]$Where)
  $v = Get-Prop $Object $Name
  if ($v -isnot [string] -or [string]::IsNullOrWhiteSpace($v)) {
    throw "$Where '$Name' must be a non-empty string"
  }
  return [string]$v
}

function Get-Int {
  param([object]$Value, [string]$Where)
  if (($Value -is [int]) -or ($Value -is [long]) -or ($Value -is [int16]) -or
      ($Value -is [uint32]) -or ($Value -is [uint64])) {
    return [long]$Value
  }
  $t = 'null'
  if ($null -ne $Value) { $t = $Value.GetType().Name }
  throw "$Where must be an integer in minor units (got '$Value', type $t)"
}

function Get-Bool {
  param([object]$Value, [string]$Where)
  if ($Value -isnot [bool]) { throw "$Where must be true or false" }
  return [bool]$Value
}

function Get-Time {
  param([object]$Value, [string]$Where)
  if ($Value -is [datetime]) {
    return [datetimeoffset][datetime]::SpecifyKind([datetime]$Value, [System.DateTimeKind]::Utc)
  }
  if ($Value -is [datetimeoffset]) { return [datetimeoffset]$Value }
  if ($Value -is [string]) {
    if ($Value -notmatch '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,7})?Z$') {
      throw "$Where must be an ISO-8601 UTC timestamp like 2026-12-10T00:00:00Z (got '$Value')"
    }
    return [datetimeoffset]::Parse($Value, [System.Globalization.CultureInfo]::InvariantCulture)
  }
  throw "$Where must be an ISO-8601 UTC timestamp"
}

function Get-Ticks {
  param([object]$Value, [string]$Where)
  return (Get-Time $Value $Where).UtcDateTime.Ticks
}

function Get-Section {
  param([object]$Root, [string]$Name, [string]$Where)
  $prop = $Root.PSObject.Properties[$Name]
  if ($null -eq $prop) { throw "$Where is missing section '$Name'" }
  if ($null -eq $prop.Value) { throw "$Where section '$Name' must not be null" }
  return $prop.Value
}

function Get-NormalValue {
  param([string]$AccountType, [long]$Signed)
  if ($AccountType -eq 'asset' -or $AccountType -eq 'expense') { return $Signed }
  return -$Signed
}

function Format-Ticks {
  param([long]$Ticks)
  return ([datetimeoffset]::new($Ticks, [System.TimeSpan]::Zero)).ToString('yyyy-MM-ddTHH:mm:ssZ')
}

function Find-Placeholder {
  param([object]$Node, [string]$Path, $Hits)
  if ($null -eq $Node) { return }
  if ($Node -is [string]) {
    if ($Node -match '(?i)\b(TODO|TBD|FIXME|XXX|PLACEHOLDER|UNKNOWN)\b|\bto be confirmed\b') {
      $Hits.Add("$Path = '$Node'")
    }
    return
  }
  if ($Node -is [System.Management.Automation.PSCustomObject]) {
    foreach ($p in $Node.PSObject.Properties) {
      Find-Placeholder $p.Value "$Path.$($p.Name)" $Hits
    }
    return
  }
  if ($Node -is [System.Collections.IEnumerable]) {
    $i = 0
    foreach ($item in $Node) {
      Find-Placeholder $item "$Path[$i]" $Hits
      $i++
    }
  }
}

function Assert-Check {
  param($Result, [string]$Id, [scriptblock]$Body)
  try {
    & $Body
    $Result.Passes = $Result.Passes + 1
  } catch {
    $Result.Failures.Add([pscustomobject]@{ Id = $Id; Detail = $_.Exception.Message })
  }
}

# ---------------------------------------------------------------------------
# model: accounts, sorted transactions, derived normal balances, negative-run
# ---------------------------------------------------------------------------
function Build-Model {
  param([object]$Pkg)
  $accounts = @{}
  foreach ($a in @(Get-Section $Pkg 'accounts' 'package')) {
    $id = Get-Text $a 'account_id' 'account'
    if ($accounts.ContainsKey($id)) { throw "duplicate account_id '$id'" }
    $type = Get-Text $a 'type' "account '$id'"
    $sub = Get-Text $a 'subtype' "account '$id'"
    if (-not $SUBTYPE_TYPE.ContainsKey($sub)) { throw "account '$id' has unknown subtype '$sub'" }
    if ($SUBTYPE_TYPE[$sub] -ne $type) {
      throw "account '$id' subtype '$sub' requires type '$($SUBTYPE_TYPE[$sub])', got '$type'"
    }
    if ($sub -eq 'player_cash' -or $sub -eq 'player_bonus' -or $sub -eq 'player_receivable') {
      [void](Get-Text $a 'owner' "account '$id'")
    }
    $accounts[$id] = $a
  }
  if ($accounts.Count -eq 0) { throw 'package has no accounts' }

  $txs = @(Get-Section $Pkg 'transactions' 'package')
  if ($txs.Count -eq 0) { throw 'package has no transactions' }

  $byId = @{}
  $pairs = @()
  foreach ($tx in $txs) {
    $id = Get-Text $tx 'transaction_id' 'transaction'
    if ($byId.ContainsKey($id)) { throw "duplicate transaction_id '$id'" }
    $byId[$id] = $tx
    $pairs += [pscustomobject]@{ Seq = (Get-Int (Get-Prop $tx 'sequence') "transaction '$id'.sequence"); Tx = $tx }
  }
  $sorted = @($pairs | Sort-Object Seq)

  $normal = @{}
  $running = @{}
  $subtypeOf = @{}
  foreach ($aid in $accounts.Keys) {
    $normal[$aid] = [long]0
    $running[$aid] = [long]0
    $subtypeOf[$aid] = [string](Get-Text $accounts[$aid] 'subtype' "account '$aid'")
  }

  $negative = $null
  foreach ($pair in $sorted) {
    $tx = $pair.Tx
    $txId = Get-Text $tx 'transaction_id' 'transaction'
    foreach ($e in @(Get-Prop $tx 'entries')) {
      $aid = Get-Text $e 'account_id' "transaction '$txId' entry"
      if (-not $accounts.ContainsKey($aid)) {
        throw "transaction '$txId' references unknown account '$aid'"
      }
      $amt = Get-Int (Get-Prop $e 'amount') "transaction '$txId' entry on '$aid'"
      $running[$aid] = $running[$aid] + $amt
      $type = Get-Text $accounts[$aid] 'type' "account '$aid'"
      $normal[$aid] = Get-NormalValue $type $running[$aid]
      $sub = $subtypeOf[$aid]
      if (($sub -eq 'player_cash' -or $sub -eq 'player_bonus') -and $normal[$aid] -lt 0 -and $null -eq $negative) {
        $negative = "player account '$aid' goes negative ($($normal[$aid])) after transaction '$txId'"
      }
    }
  }

  return @{
    Accounts = $accounts
    Subtype  = $subtypeOf
    Txs      = $sorted
    TxById   = $byId
    Normal   = $normal
    Negative = $negative
  }
}

# ---------------------------------------------------------------------------
# gate
# ---------------------------------------------------------------------------
function Invoke-WalletGate {
  param([string]$Path)

  $R = [pscustomobject]@{
    ExitCode = 0
    Passes   = 0
    Failures = (New-Object System.Collections.Generic.List[object])
    Package  = $Path
  }

  if ([string]::IsNullOrWhiteSpace($Path)) {
    $R.ExitCode = 2
    $R.Failures.Add([pscustomobject]@{ Id = 'pkg.path'; Detail = 'no -Package path given' })
    return $R
  }
  $resolved = $null
  try { $resolved = (Resolve-Path -LiteralPath $Path -ErrorAction Stop).ProviderPath } catch { }
  if ($null -eq $resolved -or -not (Test-Path -LiteralPath $resolved -PathType Leaf)) {
    $R.ExitCode = 2
    $R.Failures.Add([pscustomobject]@{ Id = 'pkg.file'; Detail = "package not found: $Path" })
    return $R
  }
  $pkg = $null
  try {
    $text = [System.IO.File]::ReadAllText($resolved, [System.Text.Encoding]::UTF8)
    $pkg = $text | ConvertFrom-Json
  } catch {
    $R.ExitCode = 2
    $R.Failures.Add([pscustomobject]@{ Id = 'pkg.json'; Detail = "cannot parse JSON: $($_.Exception.Message)" })
    return $R
  }
  if ($null -eq $pkg -or $pkg -isnot [System.Management.Automation.PSCustomObject]) {
    $R.ExitCode = 2
    $R.Failures.Add([pscustomobject]@{ Id = 'pkg.json'; Detail = 'package root must be a JSON object' })
    return $R
  }

  $Model = $null
  $ModelError = $null
  try { $Model = Build-Model $pkg } catch { $ModelError = $_.Exception.Message }

  $currencyCode = Get-Prop (Get-Prop $pkg 'currency') 'code'

  Assert-Check $R 'pkg.sections' {
    foreach ($s in @('schema', 'generated_at', 'source', 'currency', 'accounts', 'transactions',
        'balances', 'bets', 'bonus_terms', 'bonuses', 'wagers', 'withdrawals', 'fraud_reviews', 'reconciliation')) {
      if ($null -eq $pkg.PSObject.Properties[$s]) { throw "missing top-level section '$s'" }
    }
  }

  Assert-Check $R 'pkg.schema' {
    $v = Get-Text $pkg 'schema' 'package'
    if ($v -ne 'casino-wallet-ledger/wallet-package@1') {
      throw "schema must be 'casino-wallet-ledger/wallet-package@1', got '$v'"
    }
    [void](Get-Time (Get-Prop $pkg 'generated_at') 'generated_at')
  }

  Assert-Check $R 'pkg.noTodo' {
    $hits = New-Object System.Collections.Generic.List[string]
    Find-Placeholder $pkg 'package' $hits
    if ($hits.Count -gt 0) {
      $shown = @($hits | Select-Object -First 5) -join '; '
      throw "placeholder value(s) found ($($hits.Count)): $shown"
    }
  }

  Assert-Check $R 'pkg.source' {
    $src = Get-Prop $pkg 'source'
    if ($null -eq $src) { throw "source is missing" }
    [void](Get-Text $src 'system' 'source')
    [void](Get-Text $src 'export_command' 'source')
    [void](Get-Time (Get-Prop $src 'exported_at') 'source.exported_at')
    $from = Get-Int (Get-Prop $src 'sequence_from') 'source.sequence_from'
    $to = Get-Int (Get-Prop $src 'sequence_to') 'source.sequence_to'
    if ($from -lt 1) { throw "source.sequence_from must be >= 1" }
    if ($to -lt $from) { throw "source.sequence_to ($to) must be >= source.sequence_from ($from)" }
  }

  Assert-Check $R 'pkg.currency' {
    $cur = Get-Prop $pkg 'currency'
    if ($null -eq $cur) { throw 'currency is missing' }
    $code = Get-Text $cur 'code' 'currency'
    if ($code -notmatch '^[A-Z]{3}$') { throw "currency.code must be ISO-4217 alpha-3, got '$code'" }
    $exp = Get-Int (Get-Prop $cur 'exponent') 'currency.exponent'
    if ($exp -lt 0 -or $exp -gt 4) { throw "currency.exponent must be 0..4, got $exp" }
  }

  Assert-Check $R 'pkg.coverage' {
    if ($null -eq $Model) { throw "ledger model unavailable: $ModelError" }
    $kinds = @{}
    foreach ($pair in $Model.Txs) {
      $k = Get-Text $pair.Tx 'kind' 'transaction'
      $kinds[$k] = $true
    }
    foreach ($need in @('deposit', 'bet', 'settle', 'withdrawal')) {
      if (-not $kinds.ContainsKey($need)) { throw "package has no '$need' transaction; the lifecycle is not evidenced" }
    }
    $paid = $false
    $rejected = $false
    foreach ($w in @(Get-Section $pkg 'withdrawals' 'package')) {
      $st = Get-Prop $w 'state'
      if ($st -eq 'paid' -or $st -eq 'reversed') { $paid = $true }
      if ($st -eq 'rejected') { $rejected = $true }
    }
    if (-not $paid) { throw "no withdrawal reached paid; the payout path is not evidenced" }
    if (-not $rejected) { throw "no withdrawal ended rejected; the refusal path is not evidenced" }
    $terms = @(Get-Section $pkg 'bonus_terms' 'package')
    $grants = @(Get-Section $pkg 'bonuses' 'package')
    if ($terms.Count -gt 0 -and $grants.Count -eq 0) {
      throw "bonus_terms are configured but no bonus grant exists; the bonus engine is unproven"
    }
  }

  Assert-Check $R 'ledger.model' {
    if ($null -eq $Model) { throw $ModelError }
  }

  Assert-Check $R 'ledger.transactions' {
    if ($null -eq $Model) { throw "ledger model unavailable: $ModelError" }
    $src = Get-Prop $pkg 'source'
    $from = [long](Get-Int (Get-Prop $src 'sequence_from') 'source.sequence_from')
    $to = [long](Get-Int (Get-Prop $src 'sequence_to') 'source.sequence_to')
    if ([long]$Model.Txs[0].Seq -ne $from) {
      throw "export starts at sequence $($Model.Txs[0].Seq), source.sequence_from is $from"
    }
    if ([long]$Model.Txs[$Model.Txs.Count - 1].Seq -ne $to) {
      throw "export ends at sequence $($Model.Txs[$Model.Txs.Count - 1].Seq), source.sequence_to is $to"
    }
    if ($Model.Txs.Count -ne ($to - $from + 1)) {
      throw "export has $($Model.Txs.Count) transactions for the declared range $from..$to (expected $($to - $from + 1))"
    }
    for ($i = 0; $i -lt $Model.Txs.Count; $i++) {
      $tx = $Model.Txs[$i].Tx
      $seq = [long]$Model.Txs[$i].Seq
      if ($seq -ne ($from + $i)) {
        throw "sequence gap: expected $($from + $i), found $seq at transaction '$(Get-Prop $tx 'transaction_id')'"
      }
    }
    foreach ($pair in $Model.Txs) {
      $tx = $pair.Tx
      $id = Get-Text $tx 'transaction_id' 'transaction'
      $kind = Get-Text $tx 'kind' "transaction '$id'"
      if ($KINDS -notcontains $kind) { throw "transaction '$id' has unknown kind '$kind'" }
      [void](Get-Time (Get-Prop $tx 'occurred_at') "transaction '$id'.occurred_at")
      $ref = Get-Prop $tx 'reference'
      if ($null -eq $ref) { throw "transaction '$id' has no reference" }
      [void](Get-Text $ref 'type' "transaction '$id'.reference")
      [void](Get-Text $ref 'id' "transaction '$id'.reference")
      $actor = Get-Prop $tx 'actor'
      if ($null -eq $actor) { throw "transaction '$id' has no actor" }
      $atype = Get-Text $actor 'type' "transaction '$id'.actor"
      if ($ACTOR_TYPES -notcontains $atype) { throw "transaction '$id' actor.type '$atype' is not user|system|psp|provider" }
      [void](Get-Text $actor 'id' "transaction '$id'.actor")
      $rev = Get-Prop $tx 'reverses'
      if ($null -ne $rev -and $rev -isnot [string]) { throw "transaction '$id'.reverses must be a transaction id or null" }
    }
  }

  Assert-Check $R 'ledger.entriesZeroSum' {
    if ($null -eq $Model) { throw "ledger model unavailable: $ModelError" }
    foreach ($pair in $Model.Txs) {
      $tx = $pair.Tx
      $id = Get-Text $tx 'transaction_id' 'transaction'
      $entries = @(Get-Prop $tx 'entries')
      if ($entries.Count -lt 2) { throw "transaction '$id' has $($entries.Count) entries; at least 2 are required" }
      $sum = [long]0
      foreach ($e in $entries) {
        $aid = Get-Text $e 'account_id' "transaction '$id' entry"
        if (-not $Model.Accounts.ContainsKey($aid)) { throw "transaction '$id' references unknown account '$aid'" }
        $sum = $sum + (Get-Int (Get-Prop $e 'amount') "transaction '$id' entry on '$aid'")
      }
      if ($sum -ne 0) { throw "transaction '$id' sums to $sum, not 0" }
    }
  }

  Assert-Check $R 'ledger.idempotency' {
    if ($null -eq $Model) { throw "ledger model unavailable: $ModelError" }
    $seen = @{}
    foreach ($pair in $Model.Txs) {
      $tx = $pair.Tx
      $id = Get-Text $tx 'transaction_id' 'transaction'
      $key = Get-Text $tx 'idempotency_key' "transaction '$id'"
      if ($seen.ContainsKey($key)) { throw "duplicate idempotency_key '$key' on '$($seen[$key])' and '$id'" }
      $seen[$key] = $id
    }
  }

  Assert-Check $R 'ledger.reversals' {
    if ($null -eq $Model) { throw "ledger model unavailable: $ModelError" }
    $reversedTargets = @{}
    foreach ($pair in $Model.Txs) {
      $tx = $pair.Tx
      $id = Get-Text $tx 'transaction_id' 'transaction'
      $kind = Get-Text $tx 'kind' "transaction '$id'"
      $rev = Get-Prop $tx 'reverses'
      $mustReverse = @('void', 'deposit_reversal', 'withdrawal_reversal') -contains $kind
      if ($mustReverse -and $null -eq $rev) { throw "transaction '$id' ($kind) must set 'reverses'" }
      if ($null -eq $rev) {
        if ($kind -eq 'correction') { [void](Get-Text $tx 'note' "correction '$id'") }
        continue
      }
      if (-not $Model.TxById.ContainsKey($rev)) { throw "transaction '$id' reverses unknown transaction '$rev'" }
      $target = $Model.TxById[$rev]
      $targetSeq = [long](Get-Int (Get-Prop $target 'sequence') "transaction '$rev'.sequence")
      if ($targetSeq -ge [long]$pair.Seq) { throw "transaction '$id' reverses '$rev', which does not come before it" }
      if ($reversedTargets.ContainsKey($rev)) { throw "transaction '$rev' is reversed twice ('$($reversedTargets[$rev])' and '$id')" }
      $reversedTargets[$rev] = $id
      $targetKind = Get-Text $target 'kind' "transaction '$rev'"
      if ($kind -eq 'void' -and $targetKind -ne 'bet') { throw "void '$id' must reverse a bet, found '$targetKind'" }
      if ($kind -eq 'deposit_reversal' -and $targetKind -ne 'deposit') { throw "deposit_reversal '$id' must reverse a deposit, found '$targetKind'" }
      if ($kind -eq 'withdrawal_reversal' -and $targetKind -ne 'withdrawal') { throw "withdrawal_reversal '$id' must reverse a withdrawal, found '$targetKind'" }

      $bag = @{}
      foreach ($e in @(Get-Prop $target 'entries')) {
        $key = (Get-Text $e 'account_id' "transaction '$rev' entry") + '|' + [string](Get-Int (Get-Prop $e 'amount') "transaction '$rev' entry")
        if ($bag.ContainsKey($key)) { $bag[$key] = $bag[$key] + 1 } else { $bag[$key] = 1 }
      }
      foreach ($e in @(Get-Prop $tx 'entries')) {
        $key = (Get-Text $e 'account_id' "transaction '$id' entry") + '|' + [string](- (Get-Int (Get-Prop $e 'amount') "transaction '$id' entry"))
        if (-not $bag.ContainsKey($key) -or $bag[$key] -le 0) {
          throw "transaction '$id' is not the exact negation of '$rev' (missing entry $key)"
        }
        $bag[$key] = $bag[$key] - 1
      }
      foreach ($k in $bag.Keys) {
        if ($bag[$k] -ne 0) { throw "transaction '$id' is not the exact negation of '$rev' (unmatched entry $k)" }
      }
    }
  }

  Assert-Check $R 'ledger.balances' {
    if ($null -eq $Model) { throw "ledger model unavailable: $ModelError" }
    $balances = @(Get-Section $pkg 'balances' 'package')
    $seen = @{}
    foreach ($b in $balances) {
      $aid = Get-Text $b 'account_id' 'balances'
      if (-not $Model.Accounts.ContainsKey($aid)) { throw "balances references unknown account '$aid'" }
      if ($seen.ContainsKey($aid)) { throw "balances lists account '$aid' twice" }
      $seen[$aid] = $true
      $reported = Get-Int (Get-Prop $b 'amount') "balance for '$aid'"
      $derived = [long]$Model.Normal[$aid]
      if ($reported -ne $derived) { throw "account '$aid': reported $reported, derived from entries $derived" }
    }
    foreach ($aid in $Model.Accounts.Keys) {
      if (-not $seen.ContainsKey($aid)) { throw "balances is missing account '$aid'" }
    }
  }

  Assert-Check $R 'ledger.noNegativePlayer' {
    if ($null -eq $Model) { throw "ledger model unavailable: $ModelError" }
    if ($null -ne $Model.Negative) { throw $Model.Negative }
  }

  Assert-Check $R 'ledger.legShapes' {
    if ($null -eq $Model) { throw "ledger model unavailable: $ModelError" }
    foreach ($pair in $Model.Txs) {
      $tx = $pair.Tx
      $id = Get-Text $tx 'transaction_id' 'transaction'
      $kind = Get-Text $tx 'kind' "transaction '$id'"
      $ref = Get-Prop $tx 'reference'
      $entries = @(Get-Prop $tx 'entries')
      $by = @{}
      foreach ($e in $entries) {
        $aid = Get-Text $e 'account_id' "transaction '$id' entry"
        $sub = $Model.Subtype[$aid]
        $amt = Get-Int (Get-Prop $e 'amount') "transaction '$id' entry on '$aid'"
        if (-not $by.ContainsKey($sub)) { $by[$sub] = New-Object System.Collections.Generic.List[long] }
        $by[$sub].Add($amt)
      }
      $expect = { param($sub, $count, $where) if (-not $by.ContainsKey($sub)) { throw "$where has no $sub entry" }; if ($by[$sub].Count -ne $count) { throw "$where must have exactly $count $sub entry/entries" } }

      if ($kind -eq 'deposit') {
        & $expect 'gateway_clearing' 1 "deposit '$id'"
        & $expect 'player_cash' 1 "deposit '$id'"
        if ($by.Count -ne 2) { throw "deposit '$id' has unexpected entries" }
        if ($by['gateway_clearing'][0] -le 0) { throw "deposit '$id' must debit gateway_clearing" }
        if ($by['player_cash'][0] -ge 0) { throw "deposit '$id' must credit player_cash" }
        if ($by['gateway_clearing'][0] -ne -$by['player_cash'][0]) { throw "deposit '$id' legs differ in size" }
        if ((Get-Text $ref 'type' "deposit '$id'") -ne 'deposit') { throw "deposit '$id'.reference.type must be deposit" }
      } elseif ($kind -eq 'withdrawal') {
        & $expect 'player_cash' 1 "withdrawal '$id'"
        & $expect 'gateway_clearing' 1 "withdrawal '$id'"
        if ($by.Count -ne 2) { throw "withdrawal '$id' has unexpected entries" }
        if ($by['player_cash'][0] -le 0) { throw "withdrawal '$id' must debit player_cash" }
        if ($by['gateway_clearing'][0] -ge 0) { throw "withdrawal '$id' must credit gateway_clearing" }
        if ($by['player_cash'][0] -ne -$by['gateway_clearing'][0]) { throw "withdrawal '$id' legs differ in size" }
        if ((Get-Text $ref 'type' "withdrawal '$id'") -ne 'withdrawal') { throw "withdrawal '$id'.reference.type must be withdrawal" }
      } elseif ($kind -eq 'bonus_grant') {
        & $expect 'player_bonus' 1 "bonus_grant '$id'"
        & $expect 'bonus_expense' 1 "bonus_grant '$id'"
        if ($by.Count -ne 2) { throw "bonus_grant '$id' has unexpected entries" }
        if ($by['player_bonus'][0] -ge 0) { throw "bonus_grant '$id' must credit player_bonus" }
        if ($by['bonus_expense'][0] -le 0) { throw "bonus_grant '$id' must debit bonus_expense" }
        if ($by['player_bonus'][0] -ne -$by['bonus_expense'][0]) { throw "bonus_grant '$id' legs differ in size" }
        if ((Get-Text $ref 'type' "bonus_grant '$id'") -ne 'bonus') { throw "bonus_grant '$id'.reference.type must be bonus" }
      } elseif ($kind -eq 'bonus_forfeit' -or $kind -eq 'bonus_expiry') {
        & $expect 'player_bonus' 1 "$kind '$id'"
        & $expect 'bonus_expense' 1 "$kind '$id'"
        if ($by.Count -ne 2) { throw "$kind '$id' has unexpected entries" }
        if ($by['player_bonus'][0] -le 0) { throw "$kind '$id' must debit player_bonus" }
        if ($by['bonus_expense'][0] -ge 0) { throw "$kind '$id' must credit bonus_expense" }
        if ($by['player_bonus'][0] -ne -$by['bonus_expense'][0]) { throw "$kind '$id' legs differ in size" }
        if ((Get-Text $ref 'type' "$kind '$id'") -ne 'bonus') { throw "$kind '$id'.reference.type must be bonus" }
      } elseif ($kind -eq 'fx_conversion') {
        [void](Get-Text $tx 'note' "fx_conversion '$id'")
      }
    }
  }

  Assert-Check $R 'bets.lifecycle' {
    if ($null -eq $Model) { throw "ledger model unavailable: $ModelError" }
    $bets = @(Get-Section $pkg 'bets' 'package')
    $betIds = @{}
    foreach ($bet in $bets) {
      $bid = Get-Text $bet 'bet_id' 'bet'
      if ($betIds.ContainsKey($bid)) { throw "duplicate bet_id '$bid'" }
      $betIds[$bid] = $bet
      [void](Get-Text $bet 'player_id' "bet '$bid'")
      [void](Get-Text $bet 'game_id' "bet '$bid'")
      [void](Get-Text $bet 'outcome_ref' "bet '$bid'")
      $stake = Get-Int (Get-Prop $bet 'stake') "bet '$bid'.stake"
      if ($stake -le 0) { throw "bet '$bid'.stake must be > 0" }
      $state = Get-Text $bet 'state' "bet '$bid'"
      if ($BET_STATES -notcontains $state) { throw "bet '$bid' has unknown state '$state'" }

      $btxId = Get-Text $bet 'bet_transaction_id' "bet '$bid'"
      if (-not $Model.TxById.ContainsKey($btxId)) { throw "bet '$bid'.bet_transaction_id '$btxId' is not in the ledger" }
      $btx = $Model.TxById[$btxId]
      if ((Get-Text $btx 'kind' "transaction '$btxId'") -ne 'bet') { throw "bet '$bid'.bet_transaction_id is not kind bet" }
      if ((Get-Text (Get-Prop $btx 'reference') 'id' "transaction '$btxId'.reference") -ne $bid) {
        throw "bet transaction '$btxId' does not reference bet '$bid'"
      }
      $btxSeq = [long](Get-Int (Get-Prop $btx 'sequence') "transaction '$btxId'.sequence")
      $cash = [long]0
      $game = [long]0
      foreach ($e in @(Get-Prop $btx 'entries')) {
        $sub = $Model.Subtype[(Get-Text $e 'account_id' "transaction '$btxId' entry")]
        $amt = Get-Int (Get-Prop $e 'amount') "transaction '$btxId' entry"
        if ($sub -eq 'player_cash') { $cash = $cash + $amt }
        elseif ($sub -eq 'game_liability') { $game = $game + $amt }
        else { throw "bet transaction '$btxId' posts to unexpected account subtype '$sub'" }
      }
      if ($cash -ne $stake -or $game -ne (-$stake)) {
        throw "bet transaction '$btxId' must debit player_cash +$stake and credit game_liability -$stake"
      }

      $settleId = Get-Prop $bet 'settle_transaction_id'
      $voidId = Get-Prop $bet 'void_transaction_id'
      if ($state -eq 'settled') {
        if ($null -eq $settleId) { throw "bet '$bid' is settled but has no settle_transaction_id" }
        if ($null -ne $voidId) { throw "bet '$bid' is settled and cannot be voided" }
        if (-not $Model.TxById.ContainsKey($settleId)) { throw "bet '$bid'.settle_transaction_id '$settleId' is not in the ledger" }
        $stx = $Model.TxById[$settleId]
        if ((Get-Text $stx 'kind' "transaction '$settleId'") -ne 'settle') { throw "settle_transaction_id '$settleId' is not kind settle" }
        if ((Get-Text (Get-Prop $stx 'reference') 'id' "transaction '$settleId'.reference") -ne $bid) {
          throw "settle transaction '$settleId' does not reference bet '$bid'"
        }
        if ([long](Get-Int (Get-Prop $stx 'sequence') "transaction '$settleId'.sequence") -le $btxSeq) {
          throw "settle '$settleId' must come after bet '$btxId'"
        }
      } elseif ($state -eq 'voided') {
        if ($null -eq $voidId) { throw "bet '$bid' is voided but has no void_transaction_id" }
        if ($null -ne $settleId) { throw "bet '$bid' is voided and cannot be settled" }
        if (-not $Model.TxById.ContainsKey($voidId)) { throw "bet '$bid'.void_transaction_id '$voidId' is not in the ledger" }
        $vtx = $Model.TxById[$voidId]
        if ((Get-Text $vtx 'kind' "transaction '$voidId'") -ne 'void') { throw "void_transaction_id '$voidId' is not kind void" }
        if ((Get-Prop $vtx 'reverses') -ne $btxId) { throw "void '$voidId' must reverse bet transaction '$btxId'" }
      } else {
        if ($null -ne $settleId -or $null -ne $voidId) { throw "open bet '$bid' must not reference a settle or void transaction" }
      }
    }

    foreach ($pair in $Model.Txs) {
      $tx = $pair.Tx
      $kind = Get-Text $tx 'kind' "transaction '$(Get-Prop $tx 'transaction_id')'"
      if ($kind -eq 'bet' -or $kind -eq 'settle' -or $kind -eq 'void') {
        $rid = Get-Text (Get-Prop $tx 'reference') 'id' "transaction '$(Get-Prop $tx 'transaction_id')'.reference"
        if (-not $betIds.ContainsKey($rid)) { throw "$kind transaction '$(Get-Prop $tx 'transaction_id')' references unknown bet '$rid'" }
      }
    }
  }

  Assert-Check $R 'bets.settleAmounts' {
    if ($null -eq $Model) { throw "ledger model unavailable: $ModelError" }
    foreach ($bet in @(Get-Section $pkg 'bets' 'package')) {
      if ((Get-Prop $bet 'state') -ne 'settled') { continue }
      $bid = Get-Prop $bet 'bet_id'
      $stake = [long](Get-Prop $bet 'stake')
      $settleId = Get-Prop $bet 'settle_transaction_id'
      $stx = $Model.TxById[$settleId]
      $game = [long]0
      $win = [long]0
      $house = [long]0
      $gameCount = 0
      $cashCount = 0
      $houseCount = 0
      foreach ($e in @(Get-Prop $stx 'entries')) {
        $sub = $Model.Subtype[(Get-Text $e 'account_id' "transaction '$settleId' entry")]
        $amt = Get-Int (Get-Prop $e 'amount') "transaction '$settleId' entry"
        switch ($sub) {
          'game_liability' { $game = $game + $amt; $gameCount++ }
          'player_cash'    { $win = $win - $amt; $cashCount++ }
          'house_revenue'  { $house = $house - $amt; $houseCount++ }
          default { throw "settle '$settleId' posts to unexpected account subtype '$sub'" }
        }
      }
      if ($gameCount -ne 1) { throw "settle '$settleId' must have exactly one game_liability entry" }
      if ($cashCount -gt 1) { throw "settle '$settleId' has more than one player_cash entry" }
      if ($houseCount -gt 1) { throw "settle '$settleId' has more than one house_revenue entry" }
      if ($game -ne $stake) { throw "settle '$settleId' releases $game from game_liability, bet '$bid' stake is $stake" }
      if ($win -lt 0) { throw "settle '$settleId' has a negative win" }
      if (($win + $house) -ne $stake) {
        throw "settle '$settleId' win $win + house share $house does not equal stake $stake (partial settle)"
      }
    }
  }

  Assert-Check $R 'bonus.terms' {
    $code = Get-Text (Get-Prop $pkg 'currency') 'code' 'currency'
    $seen = @{}
    foreach ($t in @(Get-Section $pkg 'bonus_terms' 'package')) {
      $tv = Get-Text $t 'terms_version' 'bonus_terms'
      if ($seen.ContainsKey($tv)) { throw "duplicate terms_version '$tv'" }
      $seen[$tv] = $true
      [void](Get-Text $t 'bonus_id' "bonus_terms '$tv'")
      $base = Get-Text $t 'base' "bonus_terms '$tv'"
      if (@('deposit', 'bonus', 'deposit_plus_bonus') -notcontains $base) {
        throw "bonus_terms '$tv'.base must be deposit|bonus|deposit_plus_bonus, got '$base'"
      }
      $mult = Get-Int (Get-Prop $t 'multiplier') "bonus_terms '$tv'.multiplier"
      if ($mult -lt 1) { throw "bonus_terms '$tv'.multiplier must be >= 1" }
      $cp = Get-Prop $t 'contribution_pct'
      if ($null -eq $cp -or $cp -isnot [System.Management.Automation.PSCustomObject]) {
        throw "bonus_terms '$tv'.contribution_pct must be an object of category: percent"
      }
      $catProps = @($cp.PSObject.Properties)
      if ($catProps.Count -lt 1) { throw "bonus_terms '$tv'.contribution_pct is empty" }
      foreach ($p in $catProps) {
        $pct = Get-Int $p.Value "bonus_terms '$tv'.contribution_pct.$($p.Name)"
        if ($pct -lt 0 -or $pct -gt 100) { throw "bonus_terms '$tv'.contribution_pct.$($p.Name) must be 0..100" }
      }
      $rounding = Get-Text $t 'rounding' "bonus_terms '$tv'"
      if (@('floor', 'half_up') -notcontains $rounding) { throw "bonus_terms '$tv'.rounding must be floor|half_up" }
      $mb = Get-Prop $t 'max_bet'
      if ($null -eq $mb) { throw "bonus_terms '$tv'.max_bet is missing" }
      if ((Get-Int (Get-Prop $mb 'amount') "bonus_terms '$tv'.max_bet.amount") -le 0) {
        throw "bonus_terms '$tv'.max_bet.amount must be > 0"
      }
      if ((Get-Text $mb 'currency' "bonus_terms '$tv'.max_bet") -ne $code) {
        throw "bonus_terms '$tv'.max_bet.currency must equal the ledger currency '$code'"
      }
      $mc = Get-Prop $t 'max_cashout'
      if ($null -eq $mc) { throw "bonus_terms '$tv'.max_cashout is missing" }
      if ((Get-Int (Get-Prop $mc 'amount') "bonus_terms '$tv'.max_cashout.amount") -le 0) {
        throw "bonus_terms '$tv'.max_cashout.amount must be > 0"
      }
      if ((Get-Text $mc 'currency' "bonus_terms '$tv'.max_cashout") -ne $code) {
        throw "bonus_terms '$tv'.max_cashout.currency must equal the ledger currency '$code'"
      }
      if ((Get-Int (Get-Prop $t 'expiry_days') "bonus_terms '$tv'.expiry_days") -lt 1) {
        throw "bonus_terms '$tv'.expiry_days must be >= 1"
      }
      $onExpiry = Get-Text $t 'on_expiry' "bonus_terms '$tv'"
      if (@('forfeit', 'expire_to_house', 'extend') -notcontains $onExpiry) {
        throw "bonus_terms '$tv'.on_expiry must be forfeit|expire_to_house|extend"
      }
      [void](Get-Bool (Get-Prop $t 'forfeit_on_withdrawal') "bonus_terms '$tv'.forfeit_on_withdrawal")
      [void](Get-Text $t 'source' "bonus_terms '$tv'")
      [void](Get-Time (Get-Prop $t 'effective_at') "bonus_terms '$tv'.effective_at")
    }
  }

  Assert-Check $R 'bonus.grants' {
    if ($null -eq $Model) { throw "ledger model unavailable: $ModelError" }
    $terms = @(Get-Section $pkg 'bonus_terms' 'package')
    $termsById = @{}
    foreach ($t in $terms) { $termsById[(Get-Text $t 'terms_version' 'bonus_terms')] = $t }
    $grants = @(Get-Section $pkg 'bonuses' 'package')
    $grantIds = @{}
    foreach ($g in $grants) {
      $gid = Get-Text $g 'grant_id' 'bonus'
      if ($grantIds.ContainsKey($gid)) { throw "duplicate grant_id '$gid'" }
      $grantIds[$gid] = $g
      [void](Get-Text $g 'player_id' "grant '$gid'")
      $tv = Get-Text $g 'terms_version' "grant '$gid'"
      if (-not $termsById.ContainsKey($tv)) { throw "grant '$gid' uses unknown terms_version '$tv'" }
      $t = $termsById[$tv]
      [void](Get-Time (Get-Prop $g 'granted_at') "grant '$gid'.granted_at")
      $amount = Get-Int (Get-Prop $g 'amount') "grant '$gid'.amount"
      if ($amount -le 0) { throw "grant '$gid'.amount must be > 0" }
      $baseAmount = Get-Int (Get-Prop $g 'base_amount') "grant '$gid'.base_amount"
      if ($baseAmount -le 0) { throw "grant '$gid'.base_amount must be > 0" }
      $baseTxId = Get-Text $g 'base_transaction_id' "grant '$gid'"
      if (-not $Model.TxById.ContainsKey($baseTxId)) { throw "grant '$gid'.base_transaction_id '$baseTxId' is not in the ledger" }
      $baseTx = $Model.TxById[$baseTxId]
      $baseKind = Get-Text $baseTx 'kind' "transaction '$baseTxId'"
      $depositAmount = [long]0
      if ($baseKind -eq 'deposit') {
        foreach ($e in @(Get-Prop $baseTx 'entries')) {
          if ($Model.Subtype[(Get-Text $e 'account_id' "transaction '$baseTxId' entry")] -eq 'player_cash') {
            $depositAmount = - (Get-Int (Get-Prop $e 'amount') "transaction '$baseTxId' entry")
          }
        }
      }
      $base = Get-Text $t 'base' "bonus_terms '$tv'"
      if ($base -eq 'deposit') {
        if ($baseKind -ne 'deposit') { throw "grant '$gid' base is deposit but base_transaction_id is '$baseKind'" }
        if ($baseAmount -ne $depositAmount) { throw "grant '$gid'.base_amount $baseAmount does not equal deposit '$baseTxId' amount $depositAmount" }
      } elseif ($base -eq 'bonus') {
        if ($baseAmount -ne $amount) { throw "grant '$gid'.base_amount must equal the grant amount $amount when base is bonus" }
      } else {
        if ($baseKind -ne 'deposit') { throw "grant '$gid' base is deposit_plus_bonus but base_transaction_id is '$baseKind'" }
        if ($baseAmount -ne ($depositAmount + $amount)) {
          throw "grant '$gid'.base_amount must equal deposit $depositAmount + bonus $amount when base is deposit_plus_bonus"
        }
      }
      $required = [long](Get-Int (Get-Prop $g 'wagering_required') "grant '$gid'.wagering_required")
      $expected = [long](Get-Int (Get-Prop $t 'multiplier') "bonus_terms '$tv'.multiplier") * [long]$baseAmount
      if ($required -ne $expected) {
        throw "grant '$gid'.wagering_required $required != multiplier x base_amount = $expected"
      }
      $state = Get-Text $g 'state' "grant '$gid'"
      if ($GRANT_STATES -notcontains $state) { throw "grant '$gid' has unknown state '$state'" }

      $gtxId = Get-Text $g 'grant_transaction_id' "grant '$gid'"
      if (-not $Model.TxById.ContainsKey($gtxId)) { throw "grant '$gid'.grant_transaction_id '$gtxId' is not in the ledger" }
      $gtx = $Model.TxById[$gtxId]
      if ((Get-Text $gtx 'kind' "transaction '$gtxId'") -ne 'bonus_grant') { throw "grant_transaction_id '$gtxId' is not kind bonus_grant" }
      if ((Get-Text (Get-Prop $gtx 'reference') 'id' "transaction '$gtxId'.reference") -ne $gid) {
        throw "bonus_grant transaction '$gtxId' does not reference grant '$gid'"
      }
      $bonusCredit = [long]0
      foreach ($e in @(Get-Prop $gtx 'entries')) {
        if ($Model.Subtype[(Get-Text $e 'account_id' "transaction '$gtxId' entry")] -eq 'player_bonus') {
          $bonusCredit = - (Get-Int (Get-Prop $e 'amount') "transaction '$gtxId' entry")
        }
      }
      if ($bonusCredit -ne $amount) { throw "bonus_grant '$gtxId' credits $bonusCredit, grant amount is $amount" }

      $forfeitId = Get-Prop $g 'forfeit_transaction_id'
      if ($state -eq 'forfeited' -or $state -eq 'expired') {
        if ($null -eq $forfeitId) { throw "grant '$gid' is '$state' but has no forfeit_transaction_id" }
      } elseif ($null -ne $forfeitId) {
        throw "grant '$gid' is '$state' but has a forfeit_transaction_id"
      }
    }
  }

  Assert-Check $R 'bonus.wagering' {
    if ($null -eq $Model) { throw "ledger model unavailable: $ModelError" }
    $termsById = @{}
    foreach ($t in @(Get-Section $pkg 'bonus_terms' 'package')) { $termsById[(Get-Text $t 'terms_version' 'bonus_terms')] = $t }
    $grantById = @{}
    foreach ($g in @(Get-Section $pkg 'bonuses' 'package')) { $grantById[(Get-Text $g 'grant_id' 'bonus')] = $g }
    $betById = @{}
    foreach ($b in @(Get-Section $pkg 'bets' 'package')) { $betById[(Get-Text $b 'bet_id' 'bet')] = $b }

    $sumByGrant = @{}
    foreach ($gid in $grantById.Keys) { $sumByGrant[$gid] = [long]0 }

    foreach ($w in @(Get-Section $pkg 'wagers' 'package')) {
      $bid = Get-Text $w 'bet_id' 'wager'
      $gid = Get-Text $w 'grant_id' 'wager'
      if (-not $betById.ContainsKey($bid)) { throw "wager references unknown bet '$bid'" }
      if (-not $grantById.ContainsKey($gid)) { throw "wager references unknown grant '$gid'" }
      $bet = $betById[$bid]
      $g = $grantById[$gid]
      if ((Get-Prop $bet 'player_id') -ne (Get-Prop $g 'player_id')) { throw "wager '$bid' bet and grant '$gid' belong to different players" }
      if ((Get-Prop $bet 'state') -eq 'voided') { throw "voided bet '$bid' contributes to wagering on grant '$gid'" }
      $stake = Get-Int (Get-Prop $w 'stake') "wager '$bid'"
      if ($stake -le 0) { throw "wager '$bid'.stake must be > 0" }
      if ($stake -ne [long](Get-Prop $bet 'stake')) { throw "wager '$bid'.stake $stake does not equal bet stake $((Get-Prop $bet 'stake'))" }
      $cat = Get-Text $w 'category' "wager '$bid'"
      $t = $termsById[(Get-Text $g 'terms_version' "grant '$gid'")]
      $cp = Get-Prop $t 'contribution_pct'
      $prop = $cp.PSObject.Properties[$cat]
      if ($null -eq $prop) { throw "wager category '$cat' has no contribution in terms '$((Get-Prop $g 'terms_version') )'" }
      $pct = [long]$prop.Value
      $rounding = Get-Text $t 'rounding' "bonus_terms '$(Get-Prop $t 'terms_version')'"
      $exact = [decimal]$stake * [decimal]$pct / [decimal]100
      if ($rounding -eq 'floor') { $expected = [long][math]::Floor($exact) } else { $expected = [long][math]::Floor($exact + [decimal]0.5) }
      $weighted = Get-Int (Get-Prop $w 'weighted') "wager '$bid'.weighted"
      if ($weighted -ne $expected) {
        throw "wager '$bid' weighted $weighted != recomputed $expected (stake $stake x $pct% rounded $rounding)"
      }
      $sumByGrant[$gid] = $sumByGrant[$gid] + $weighted
    }

    foreach ($gid in $grantById.Keys) {
      $g = $grantById[$gid]
      $derived = [long](Get-Int (Get-Prop $g 'wagering_derived') "grant '$gid'.wagering_derived")
      if ($derived -ne $sumByGrant[$gid]) {
        throw "grant '$gid'.wagering_derived $derived != sum of wager rows $($sumByGrant[$gid])"
      }
      $required = [long](Get-Prop $g 'wagering_required')
      $state = Get-Text $g 'state' "grant '$gid'"
      if ($state -eq 'active' -and $derived -ge $required) {
        throw "grant '$gid' is still active but has met its wagering requirement ($derived >= $required)"
      }
      if ($state -eq 'wagering_complete' -and $derived -lt $required) {
        throw "grant '$gid' is wagering_complete with $derived < $required"
      }
    }
  }

  Assert-Check $R 'bonus.forfeit' {
    if ($null -eq $Model) { throw "ledger model unavailable: $ModelError" }
    $termsById = @{}
    foreach ($t in @(Get-Section $pkg 'bonus_terms' 'package')) { $termsById[(Get-Text $t 'terms_version' 'bonus_terms')] = $t }
    $grants = @(Get-Section $pkg 'bonuses' 'package')

    foreach ($g in $grants) {
      $gid = Get-Text $g 'grant_id' 'bonus'
      $state = Get-Text $g 'state' "grant '$gid'"
      if ($state -eq 'forfeited' -or $state -eq 'expired') {
        $fid = Get-Text $g 'forfeit_transaction_id' "grant '$gid'"
        if (-not $Model.TxById.ContainsKey($fid)) { throw "grant '$gid'.forfeit_transaction_id '$fid' is not in the ledger" }
        $ftx = $Model.TxById[$fid]
        $fk = Get-Text $ftx 'kind' "transaction '$fid'"
        if (@('bonus_forfeit', 'bonus_expiry') -notcontains $fk) { throw "forfeit transaction '$fid' has kind '$fk'" }
        if ((Get-Text (Get-Prop $ftx 'reference') 'id' "transaction '$fid'.reference") -ne $gid) {
          throw "forfeit transaction '$fid' does not reference grant '$gid'"
        }
        $gtx = $Model.TxById[(Get-Prop $g 'grant_transaction_id')]
        if ([long](Get-Int (Get-Prop $ftx 'sequence') "transaction '$fid'.sequence") -le [long](Get-Int (Get-Prop $gtx 'sequence') "transaction '$($g.grant_transaction_id)'.sequence")) {
          throw "forfeit '$fid' must come after grant '$($g.grant_transaction_id)'"
        }
      }
    }

    foreach ($wd in @(Get-Section $pkg 'withdrawals' 'package')) {
      $wid = Get-Text $wd 'withdrawal_id' 'withdrawal'
      $player = Get-Text $wd 'player_id' "withdrawal '$wid'"
      $reqTicks = Get-Ticks (Get-Prop $wd 'requested_at') "withdrawal '$wid'.requested_at"
      $approvedTicks = $null
      foreach ($tr in @(Get-Prop $wd 'transitions')) {
        $to = Get-Text $tr 'to' "withdrawal '$wid' transition"
        if (@('approved', 'processing', 'paid') -contains $to) {
          $approvedTicks = Get-Ticks (Get-Prop $tr 'at') "withdrawal '$wid' transition"
          break
        }
      }
      if ($null -eq $approvedTicks) { continue }

      foreach ($g in $grants) {
        if ((Get-Prop $g 'player_id') -ne $player) { continue }
        $gid = Get-Prop $g 'grant_id'
        $tv = Get-Prop $g 'terms_version'
        $t = $termsById[$tv]
        if (-not [bool](Get-Prop $t 'forfeit_on_withdrawal')) { continue }
        if ((Get-Ticks (Get-Prop $g 'granted_at') "grant '$gid'.granted_at") -gt $reqTicks) { continue }
        $derived = [long](Get-Prop $g 'wagering_derived')
        $required = [long](Get-Prop $g 'wagering_required')
        if ($derived -ge $required) { continue }
        $state = Get-Text $g 'state' "grant '$gid'"
        if ($state -ne 'forfeited' -and $state -ne 'expired') {
          throw "withdrawal '$wid' of player '$player' was approved while grant '$gid' is '$state' with $derived/$required wagered"
        }
        $fid = Get-Prop $g 'forfeit_transaction_id'
        if ($null -eq $fid -or -not $Model.TxById.ContainsKey($fid)) { throw "grant '$gid' has no ledger forfeit transaction" }
        if ((Get-Ticks (Get-Prop $Model.TxById[$fid] 'occurred_at') "transaction '$fid'.occurred_at") -gt $approvedTicks) {
          throw "grant '$gid' was forfeited after withdrawal '$wid' was approved"
        }
      }
    }
  }

  Assert-Check $R 'wd.stateMachine' {
    if ($null -eq $Model) { throw "ledger model unavailable: $ModelError" }
    $seen = @{}
    foreach ($wd in @(Get-Section $pkg 'withdrawals' 'package')) {
      $wid = Get-Text $wd 'withdrawal_id' 'withdrawal'
      if ($seen.ContainsKey($wid)) { throw "duplicate withdrawal_id '$wid'" }
      $seen[$wid] = $true
      [void](Get-Text $wd 'player_id' "withdrawal '$wid'")
      if ((Get-Int (Get-Prop $wd 'amount') "withdrawal '$wid'.amount") -le 0) { throw "withdrawal '$wid'.amount must be > 0" }
      [void](Get-Time (Get-Prop $wd 'requested_at') "withdrawal '$wid'.requested_at")
      [void](Get-Text $wd 'psp_idempotency_key' "withdrawal '$wid'")

      $checks = @(Get-Prop $wd 'kyc_checks')
      if ($checks.Count -lt 1) { throw "withdrawal '$wid' has no kyc_checks" }
      $transitions = @(Get-Prop $wd 'transitions')
      if ($transitions.Count -lt 1) { throw "withdrawal '$wid' has no transitions" }

      $state = Get-Text $wd 'state' "withdrawal '$wid'"
      if ($WD_STATES -notcontains $state) { throw "withdrawal '$wid' has unknown state '$state'" }

      $prevTo = $null
      $prevTicks = [long]0
      foreach ($tr in $transitions) {
        $from = Get-Text $tr 'from' "withdrawal '$wid' transition"
        $to = Get-Text $tr 'to' "withdrawal '$wid' transition"
        $at = Get-Ticks (Get-Prop $tr 'at') "withdrawal '$wid' transition"
        [void](Get-Text $tr 'actor' "withdrawal '$wid' transition")
        [void](Get-Text $tr 'reason' "withdrawal '$wid' transition")
        if (-not $ALLOWED_TRANSITIONS.ContainsKey($from)) { throw "withdrawal '$wid' transitions from unknown state '$from'" }
        if ($ALLOWED_TRANSITIONS[$from] -notcontains $to) { throw "withdrawal '$wid' transition '$from' -> '$to' is not allowed" }
        if ($null -eq $prevTo) {
          if ($from -ne 'requested') { throw "withdrawal '$wid' chain must start at requested, starts at '$from'" }
          if ($at -lt (Get-Ticks (Get-Prop $wd 'requested_at') "withdrawal '$wid'.requested_at")) {
            throw "withdrawal '$wid' has a transition before requested_at"
          }
        } else {
          if ($from -ne $prevTo) { throw "withdrawal '$wid' chain breaks: '$prevTo' -> '$from'" }
          if ($at -lt $prevTicks) { throw "withdrawal '$wid' transition timestamps go backwards" }
        }
        $prevTo = $to
        $prevTicks = $at
      }
      if ($prevTo -ne $state) { throw "withdrawal '$wid'.state is '$state' but the last transition ends at '$prevTo'" }
    }
    $keys = @{}
    foreach ($wd in @(Get-Section $pkg 'withdrawals' 'package')) {
      $k = Get-Text $wd 'psp_idempotency_key' "withdrawal '$(Get-Prop $wd 'withdrawal_id')'"
      if ($keys.ContainsKey($k)) { throw "duplicate psp_idempotency_key '$k'" }
      $keys[$k] = $true
    }
  }

  Assert-Check $R 'wd.kycGate' {
    if ($null -eq $Model) { throw "ledger model unavailable: $ModelError" }
    foreach ($wd in @(Get-Section $pkg 'withdrawals' 'package')) {
      $wid = Get-Text $wd 'withdrawal_id' 'withdrawal'
      $checks = @(Get-Prop $wd 'kyc_checks')
      $sorted = @()
      foreach ($c in $checks) {
        $state = Get-Text $c 'state' "withdrawal '$wid' kyc check"
        if ($KYC_STATES -notcontains $state) { throw "withdrawal '$wid' kyc state '$state' not in $($KYC_STATES -join '|')" }
        $tier = Get-Text $c 'tier' "withdrawal '$wid' kyc check"
        if ($KYC_TIERS -notcontains $tier) { throw "withdrawal '$wid' kyc tier '$tier' not in T0..T4" }
        if ((Get-Int (Get-Prop $c 'sla_hours') "withdrawal '$wid' kyc.sla_hours") -lt 1) {
          throw "withdrawal '$wid' kyc check needs sla_hours >= 1"
        }
        [void](Get-Text $c 'policy_ref' "withdrawal '$wid' kyc check")
        $sorted += [pscustomobject]@{ Ticks = (Get-Ticks (Get-Prop $c 'at') "withdrawal '$wid' kyc check"); Check = $c }
      }
      $sorted = @($sorted | Sort-Object Ticks)
      for ($i = 1; $i -lt $sorted.Count; $i++) {
        if ($sorted[$i].Ticks -lt $sorted[$i - 1].Ticks) { throw "withdrawal '$wid' kyc checks are not ordered" }
      }
      $latestAt = {
        param([long]$Ticks)
        $found = $null
        foreach ($s in $sorted) { if ($s.Ticks -le $Ticks) { $found = $s } }
        return $found
      }

      $transitions = @(Get-Prop $wd 'transitions')
      foreach ($tr in $transitions) {
        $to = Get-Text $tr 'to' "withdrawal '$wid' transition"
        $at = Get-Ticks (Get-Prop $tr 'at') "withdrawal '$wid' transition"
        if (@('approved', 'processing', 'paid') -contains $to) {
          $found = & $latestAt $at
          if ($null -eq $found) { throw "withdrawal '$wid' -> '$to' with no KYC check on record before it" }
          if ((Get-Prop $found.Check 'state') -ne 'verified') {
            throw "withdrawal '$wid' -> '$to' used KYC state '$((Get-Prop $found.Check 'state'))' (check at $(Format-Ticks $found.Ticks))"
          }
          $cited = Get-Prop $tr 'kyc_check_at'
          if ($null -eq $cited) { throw "withdrawal '$wid' -> '$to' must set kyc_check_at" }
          if ((Get-Ticks $cited "withdrawal '$wid' transition.kyc_check_at") -ne $found.Ticks) {
            throw "withdrawal '$wid' -> '$to' must cite the latest check at $(Format-Ticks $found.Ticks)"
          }
        } elseif ($to -eq 'pending_verification') {
          $found = & $latestAt $at
          if ($null -eq $found -or (Get-Prop $found.Check 'state') -ne 'pending') {
            throw "withdrawal '$wid' -> pending_verification needs a pending KYC check"
          }
        }
      }

      $reqTicks = Get-Ticks (Get-Prop $wd 'requested_at') "withdrawal '$wid'.requested_at"
      $first = $transitions[0]
      $firstTo = Get-Text $first 'to' "withdrawal '$wid' transition"
      $atRequest = & $latestAt $reqTicks
      if ($null -eq $atRequest) {
        if (@('rejected', 'cancelled') -notcontains $firstTo) {
          throw "withdrawal '$wid' has no KYC check at request time but first transition is '$firstTo'"
        }
      } else {
        $reqState = Get-Prop $atRequest.Check 'state'
        if ($reqState -eq 'pending' -and @('pending_verification', 'rejected', 'cancelled') -notcontains $firstTo) {
          throw "withdrawal '$wid' requested while KYC pending must hold in pending_verification, went to '$firstTo'"
        }
        if (@('unverified', 'rejected', 'expired') -contains $reqState -and @('rejected', 'cancelled') -notcontains $firstTo) {
          throw "withdrawal '$wid' requested while KYC is '$reqState' went to '$firstTo'"
        }
      }

      $approval = $null
      foreach ($tr in $transitions) {
        if ((Get-Prop $tr 'to') -eq 'approved') { $approval = $tr; break }
      }
      if ($null -ne $approval) {
        $used = & $latestAt (Get-Ticks (Get-Prop $approval 'at') "withdrawal '$wid' transition")
        $pending = $null
        foreach ($s in $sorted) {
          if ($s.Ticks -ge $used.Ticks) { break }
          if ((Get-Prop $s.Check 'state') -eq 'pending') { $pending = $s }
        }
        if ($null -ne $pending) {
          $hours = ([datetimeoffset]::new($used.Ticks, [System.TimeSpan]::Zero) - [datetimeoffset]::new($pending.Ticks, [System.TimeSpan]::Zero)).TotalHours
          $sla = [long](Get-Prop $pending.Check 'sla_hours')
          if ($hours -gt $sla) {
            throw "SLA breach: withdrawal '$wid' held $([math]::Round($hours, 1)) h against a $sla h KYC SLA"
          }
        }
      }
    }
  }

  Assert-Check $R 'wd.money' {
    if ($null -eq $Model) { throw "ledger model unavailable: $ModelError" }
    foreach ($wd in @(Get-Section $pkg 'withdrawals' 'package')) {
      $wid = Get-Text $wd 'withdrawal_id' 'withdrawal'
      $amount = [long](Get-Int (Get-Prop $wd 'amount') "withdrawal '$wid'.amount")
      $state = Get-Text $wd 'state' "withdrawal '$wid'"
      $paidId = Get-Prop $wd 'paid_transaction_id'
      $paidCount = 0
      foreach ($tr in @(Get-Prop $wd 'transitions')) { if ((Get-Prop $tr 'to') -eq 'paid') { $paidCount++ } }

      if ($state -eq 'paid' -or $state -eq 'reversed') {
        if ($null -eq $paidId) { throw "withdrawal '$wid' is '$state' but has no paid_transaction_id" }
        if ($paidCount -ne 1) { throw "withdrawal '$wid' reached paid $paidCount times" }
        if (-not $Model.TxById.ContainsKey($paidId)) { throw "withdrawal '$wid'.paid_transaction_id '$paidId' is not in the ledger" }
        $tx = $Model.TxById[$paidId]
        if ((Get-Text $tx 'kind' "transaction '$paidId'") -ne 'withdrawal') { throw "paid transaction '$paidId' is not kind withdrawal" }
        if ((Get-Text (Get-Prop $tx 'reference') 'id' "transaction '$paidId'.reference") -ne $wid) {
          throw "paid transaction '$paidId' does not reference withdrawal '$wid'"
        }
        $cash = [long]0
        $gateway = [long]0
        foreach ($e in @(Get-Prop $tx 'entries')) {
          $sub = $Model.Subtype[(Get-Text $e 'account_id' "transaction '$paidId' entry")]
          if ($sub -eq 'player_cash') { $cash = $cash + (Get-Int (Get-Prop $e 'amount') "transaction '$paidId' entry") }
          elseif ($sub -eq 'gateway_clearing') { $gateway = $gateway + (Get-Int (Get-Prop $e 'amount') "transaction '$paidId' entry") }
        }
        if ($cash -ne $amount) { throw "paid transaction '$paidId' debits player_cash $cash, withdrawal amount is $amount" }
        if ($gateway -ne (-$amount)) { throw "paid transaction '$paidId' credits gateway_clearing $gateway, expected -$amount" }

        $revId = Get-Prop $wd 'reversal_transaction_id'
        if ($state -eq 'reversed') {
          if ($null -eq $revId) { throw "withdrawal '$wid' is reversed but has no reversal_transaction_id" }
          if (-not $Model.TxById.ContainsKey($revId)) { throw "reversal_transaction_id '$revId' is not in the ledger" }
          $rtx = $Model.TxById[$revId]
          if ((Get-Text $rtx 'kind' "transaction '$revId'") -ne 'withdrawal_reversal') { throw "reversal '$revId' is not kind withdrawal_reversal" }
          if ((Get-Prop $rtx 'reverses') -ne $paidId) { throw "reversal '$revId' must reverse paid transaction '$paidId'" }
        } elseif ($null -ne $revId) {
          throw "withdrawal '$wid' is '$state' but has a reversal_transaction_id"
        }
      } else {
        if ($null -ne $paidId) { throw "withdrawal '$wid' is '$state' but has a paid_transaction_id" }
        if ($null -ne (Get-Prop $wd 'reversal_transaction_id')) { throw "withdrawal '$wid' is '$state' but has a reversal_transaction_id" }
      }
    }
  }

  Assert-Check $R 'fraud.reviews' {
    if ($null -eq $Model) { throw "ledger model unavailable: $ModelError" }
    $seen = @{}
    $signals = @('bonus_abuse', 'instrument_reuse', 'reversal_pattern')
    $decisions = @('no_action', 'bonus_voided', 'withdrawal_held', 'account_suspended', 'referred_to_compliance')
    foreach ($r in @(Get-Section $pkg 'fraud_reviews' 'package')) {
      $rid = Get-Text $r 'review_id' 'fraud review'
      if ($seen.ContainsKey($rid)) { throw "duplicate review_id '$rid'" }
      $seen[$rid] = $true
      [void](Get-Text $r 'player_id' "fraud review '$rid'")
      $signal = Get-Text $r 'signal' "fraud review '$rid'"
      if ($signals -notcontains $signal) { throw "fraud review '$rid' signal '$signal' not in $($signals -join '|')" }
      $txIds = @(Get-Section $r 'transaction_ids' "fraud review '$rid'")
      if ($txIds.Count -lt 1) { throw "fraud review '$rid' must name at least one transaction_id" }
      foreach ($tid in $txIds) {
        if (-not $Model.TxById.ContainsKey($tid)) { throw "fraud review '$rid' references unknown transaction '$tid'" }
      }
      [void](Get-Time (Get-Prop $r 'reviewed_at') "fraud review '$rid'.reviewed_at")
      [void](Get-Text $r 'reviewer' "fraud review '$rid'")
      $decision = Get-Text $r 'decision' "fraud review '$rid'"
      if ($decisions -notcontains $decision) { throw "fraud review '$rid' decision '$decision' not in $($decisions -join '|')" }
    }
  }

  Assert-Check $R 'recon.coverage' {
    $recon = Get-Prop $pkg 'reconciliation'
    if ($null -eq $recon) { throw 'reconciliation is missing' }
    $runs = @(Get-Section $recon 'runs' 'reconciliation')
    if ($runs.Count -lt 2) { throw "reconciliation needs at least 2 consecutive daily runs, found $($runs.Count)" }
    $code = Get-Text (Get-Prop $pkg 'currency') 'code' 'currency'
    $ids = @{}
    $dates = @()
    foreach ($run in $runs) {
      $rid = Get-Text $run 'run_id' 'reconciliation run'
      if ($ids.ContainsKey($rid)) { throw "duplicate reconciliation run_id '$rid'" }
      $ids[$rid] = $true
      $date = Get-Text $run 'date' "run '$rid'"
      if ($date -notmatch '^\d{4}-\d{2}-\d{2}$') { throw "run '$rid'.date must be yyyy-MM-dd, got '$date'" }
      try { $dates += [datetime]::ParseExact($date, 'yyyy-MM-dd', [System.Globalization.CultureInfo]::InvariantCulture) }
      catch { throw "run '$rid'.date '$date' is not a calendar date" }
      if ((Get-Text $run 'currency' "run '$rid'") -ne $code) { throw "run '$rid'.currency must equal '$code'" }
      $checks = @(Get-Section $run 'checks' "run '$rid'")
      $found = @{}
      foreach ($c in $checks) { $found[(Get-Text $c 'check_id' "run '$rid' check")] = $true }
      foreach ($need in $RECON_CHECK_IDS) {
        if (-not $found.ContainsKey($need)) { throw "run '$rid' is missing check '$need'" }
      }
      if ($found.Count -ne $RECON_CHECK_IDS.Count) { throw "run '$rid' has unexpected check ids" }
      [void](Get-Prop $run 'exceptions')
    }
    $sortedDates = @($dates | Sort-Object)
    for ($i = 1; $i -lt $sortedDates.Count; $i++) {
      $gap = ($sortedDates[$i] - $sortedDates[$i - 1]).TotalDays
      if ($gap -ne 1) { throw "reconciliation dates are not consecutive calendar days ('$($sortedDates[$i - 1].ToString('yyyy-MM-dd'))' then '$($sortedDates[$i].ToString('yyyy-MM-dd'))')" }
    }
  }

  Assert-Check $R 'recon.tolerance' {
    if ($null -eq $Model) { throw "ledger model unavailable: $ModelError" }
    $recon = Get-Prop $pkg 'reconciliation'
    $runs = @(Get-Section $recon 'runs' 'reconciliation')
    $exceptionIds = @{}
    foreach ($run in $runs) {
      $rid = Get-Prop $run 'run_id'
      $exceptions = @(Get-Prop $run 'exceptions')
      foreach ($ex in $exceptions) {
        $eid = Get-Text $ex 'exception_id' "run '$rid' exception"
        if ($exceptionIds.ContainsKey($eid)) { throw "duplicate exception_id '$eid'" }
        $exceptionIds[$eid] = $true
        $checkId = Get-Text $ex 'check_id' "exception '$eid'"
        if ($RECON_CHECK_IDS -notcontains $checkId) { throw "exception '$eid' references unknown check '$checkId'" }
        [void](Get-Int (Get-Prop $ex 'amount') "exception '$eid'.amount")
        $txIds = @(Get-Section $ex 'transaction_ids' "exception '$eid'")
        if ($txIds.Count -lt 1) { throw "exception '$eid' must name at least one transaction_id" }
        foreach ($tid in $txIds) {
          if (-not $Model.TxById.ContainsKey($tid)) { throw "exception '$eid' references unknown transaction '$tid'" }
        }
        [void](Get-Text $ex 'owner' "exception '$eid'")
        $status = Get-Text $ex 'status' "exception '$eid'"
        $resolution = Get-Text $ex 'resolution' "exception '$eid'"
        if ($resolution -eq 'balance_adjustment' -or $resolution -eq 'adjustment') {
          throw "exception '$eid' resolves by adjusting a balance; use a reversing entry"
        }
        if (@('reversing_entry', 'provider_correction', 'open') -notcontains $resolution) {
          throw "exception '$eid'.resolution must be reversing_entry|provider_correction|open"
        }
        if (@('open', 'resolved') -notcontains $status) { throw "exception '$eid'.status must be open|resolved" }
        if ($status -eq 'open' -and $resolution -ne 'open') { throw "exception '$eid' is open but has resolution '$resolution'" }
        if ($resolution -eq 'open' -and $status -ne 'open') { throw "exception '$eid' has resolution open but status '$status'" }
        $resolvedBy = Get-Prop $ex 'resolved_transaction_id'
        if ($status -eq 'resolved') {
          if ($null -eq $resolvedBy) { throw "exception '$eid' is resolved but has no resolved_transaction_id" }
          if (-not $Model.TxById.ContainsKey($resolvedBy)) { throw "exception '$eid'.resolved_transaction_id '$resolvedBy' is not in the ledger" }
          if ((Get-Text $Model.TxById[$resolvedBy] 'kind' "transaction '$resolvedBy'") -ne 'correction') {
            throw "exception '$eid' must be resolved by a correction transaction, '$resolvedBy' is not one"
          }
        } elseif ($null -ne $resolvedBy) {
          throw "exception '$eid' is open but has a resolved_transaction_id"
        }
      }

      foreach ($c in @(Get-Prop $run 'checks')) {
        $cid = Get-Text $c 'check_id' "run '$rid' check"
        $internal = Get-Int (Get-Prop $c 'internal') "run '$rid'.internal"
        $external = Get-Int (Get-Prop $c 'external') "run '$rid'.external"
        $delta = Get-Int (Get-Prop $c 'delta') "run '$rid'.delta"
        $tolerance = Get-Int (Get-Prop $c 'tolerance') "run '$rid'.tolerance"
        if ($tolerance -lt 0) { throw "run '$rid' check '$cid'.tolerance must be >= 0" }
        [void](Get-Text $c 'tolerance_source' "run '$rid' check '$cid'")
        if ($cid -eq 'bonus_liability' -and $tolerance -ne 0) {
          throw "run '$rid' check 'bonus_liability' must reconcile exactly (tolerance 0), found $tolerance"
        }
        if ($delta -ne ($internal - $external)) {
          throw "run '$rid' check '$cid'.delta $delta != internal $internal - external $external"
        }
        $abs = [math]::Abs([double]$delta)
        if ($abs -gt [double]$tolerance) {
          throw "run '$rid' check '$cid' delta $delta exceeds tolerance $tolerance"
        }
        if ($delta -ne 0) {
          $has = $false
          foreach ($ex in $exceptions) { if ((Get-Prop $ex 'check_id') -eq $cid) { $has = $true } }
          if (-not $has) { throw "run '$rid' check '$cid' has delta $delta but no exception" }
        }
      }
    }
  }

  Assert-Check $R 'recon.ledgerMatch' {
    if ($null -eq $Model) { throw "ledger model unavailable: $ModelError" }
    $recon = Get-Prop $pkg 'reconciliation'
    $runs = @(Get-Section $recon 'runs' 'reconciliation')
    $latest = $null
    $latestDate = $null
    foreach ($run in $runs) {
      $d = [datetime]::ParseExact((Get-Text $run 'date' 'run'), 'yyyy-MM-dd', [System.Globalization.CultureInfo]::InvariantCulture)
      if ($null -eq $latestDate -or $d -gt $latestDate) { $latestDate = $d; $latest = $run }
    }
    if ($null -eq $latest) { throw 'no reconciliation run to compare against the ledger' }
    $cash = [long]0
    $bonus = [long]0
    foreach ($aid in $Model.Accounts.Keys) {
      if ($Model.Subtype[$aid] -eq 'player_cash') { $cash = $cash + [long]$Model.Normal[$aid] }
      if ($Model.Subtype[$aid] -eq 'player_bonus') { $bonus = $bonus + [long]$Model.Normal[$aid] }
    }
    foreach ($c in @(Get-Prop $latest 'checks')) {
      $cid = Get-Prop $c 'check_id'
      $internal = [long](Get-Prop $c 'internal')
      if ($cid -eq 'player_float') {
        if ($internal -ne ($cash + $bonus)) { throw "latest player_float.internal $internal != player liabilities $($cash + $bonus) derived from entries" }
      }
      if ($cid -eq 'bonus_liability') {
        if ($internal -ne $bonus) { throw "latest bonus_liability.internal $internal != bonus balance $bonus derived from entries" }
      }
    }
  }

  if ($R.Failures.Count -gt 0) { $R.ExitCode = 1 } else { $R.ExitCode = 0 }
  return $R
}

function Invoke-SelfTest {
  $dir = Join-Path $PSScriptRoot 'fixtures'
  $cases = @(
    @{ File = 'pass.json'; Expect = 0 },
    @{ File = 'fail-balance-drift.json'; Expect = 1 },
    @{ File = 'fail-duplicate-key.json'; Expect = 1 },
    @{ File = 'fail-kyc-release.json'; Expect = 1 },
    @{ File = 'fail-unbalanced-settle.json'; Expect = 1 }
  )
  $bad = 0
  Write-Host 'WALLET GATE SELF-TEST'
  foreach ($case in $cases) {
    $path = Join-Path $dir $case.File
    $r = Invoke-WalletGate $path
    $ok = ($r.ExitCode -eq $case.Expect)
    $verdict = 'PASS'
    if (-not $ok) { $verdict = 'FAIL'; $bad++ }
    Write-Host ("  {0,-32} expected {1}  actual {2}  {3}" -f $case.File, $case.Expect, $r.ExitCode, $verdict)
    foreach ($f in $r.Failures) { Write-Host ("      {0}: {1}" -f $f.Id, $f.Detail) }
  }
  if ($bad -eq 0) {
    Write-Host ("SELFTEST PASSED ({0}/{0} cases behaved as expected)" -f $cases.Count)
    return 0
  }
  Write-Host ("SELFTEST FAILED ({0}/{1} cases unexpected)" -f $bad, $cases.Count)
  return 1
}

if ($SelfTest) {
  exit (Invoke-SelfTest)
}
if ([string]::IsNullOrWhiteSpace($Package)) {
  Write-Output 'usage: check-wallet.ps1 -Package <wallet-package.json> | -SelfTest'
  exit 2
}

$result = Invoke-WalletGate $Package
Write-Output ("WALLET GATE - {0}" -f $result.Package)
Write-Output ("PASS {0}  FAIL {1}" -f $result.Passes, $result.Failures.Count)
foreach ($f in $result.Failures) { Write-Output ("FAIL {0}: {1}" -f $f.Id, $f.Detail) }
exit $result.ExitCode
