# plan-gate.ps1 — Windows launcher for plan-gate.mjs
# Forwards every argument to the Node implementation and exits with its code,
# so `pwsh -File plan-gate.ps1 ...` returns the same 0 / 1 / 2 the gate produced.

param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$GateArgs
)

$script = Join-Path $PSScriptRoot 'plan-gate.mjs'
if (-not (Test-Path -LiteralPath $script)) {
  Write-Error "plan-gate.mjs is missing beside this launcher: $script"
  exit 2
}

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Error 'node is required (the plannable CLI is an npm package and runs on node).'
  exit 2
}

& node $script @GateArgs
exit $LASTEXITCODE
