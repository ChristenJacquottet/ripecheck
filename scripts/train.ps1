# Run a RipeCheck training plan (resumable — just run it again after a crash/reboot).
#   powershell -ExecutionPolicy Bypass -File scripts\train.ps1 [-Plan hass-v1] [-- extra ripecheck-ml run args]
param([string]$Plan = "hass-v1", [Parameter(ValueFromRemainingArguments = $true)][string[]]$Rest)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$env:PYTHONUTF8 = "1"
Push-Location "$Root\ml"
try {
  uv run ripecheck-ml run --plan "configs/plans/$Plan.toml" @Rest
  exit $LASTEXITCODE
} finally { Pop-Location }
