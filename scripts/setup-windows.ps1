# RipeCheck — one-time setup on Windows (PowerShell). Safe to re-run.
#   powershell -ExecutionPolicy Bypass -File scripts\setup-windows.ps1 [-Torch cu132|cu126|cpu] [-Python 3.13]
param(
  [ValidateSet("cu132", "cu126", "cpu")][string]$Torch = "cu132",
  [string]$Python = "3.13"
)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$env:PYTHONUTF8 = "1"

function Need($cmd, $hint) {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
    Write-Host "Missing '$cmd'. Install it with:`n  $hint" -ForegroundColor Yellow
    return $false
  }
  return $true
}

function Invoke-Checked($cmd, [string[]]$cmdArgs) {
  & $cmd @cmdArgs
  if ($LASTEXITCODE -ne 0) { throw "'$cmd $($cmdArgs -join ' ')' failed with exit code $LASTEXITCODE" }
}

$ok = $true
$ok = (Need "uv" "winget install --id=astral-sh.uv -e") -and $ok
$ok = (Need "node" "winget install OpenJS.NodeJS.LTS") -and $ok
$ok = (Need "git" "winget install Git.Git") -and $ok
if (-not $ok) { Write-Host "Install the tools above, open a NEW terminal, re-run this script."; exit 1 }
$nodeVersion = [version]((node --version).TrimStart('v'))
if ($LASTEXITCODE -ne 0 -or $nodeVersion -lt [version]'22.12.0') {
  throw "Node >= 22.12 is required; found $nodeVersion. Put a compatible Node on this process's PATH."
}

if ($Torch -ne "cpu") {
  if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) { nvidia-smi --query-gpu=name,driver_version,memory.total --format=csv }
  else { Write-Host "nvidia-smi not found: install/update the NVIDIA driver, or re-run with -Torch cpu" -ForegroundColor Yellow }
}

Push-Location "$Root\ml"
try {
  Invoke-Checked uv @('sync', '--python', $Python, '--managed-python', '--locked', '--extra', $Torch, '--group', 'dev')
  # Import native extensions too: CUDA discovery alone does not verify ONNX Runtime.
  Invoke-Checked uv @('run', 'python', '-c', 'import torch, torchvision, onnxruntime; print(torch.__version__, torchvision.__version__, onnxruntime.__version__)')
} finally { Pop-Location }

Push-Location "$Root\web"
try {
  Invoke-Checked npm.cmd @('ci')
  Invoke-Checked npx.cmd @('playwright', 'install', 'chromium')
  Invoke-Checked npm.cmd @('run', 'build')
} finally { Pop-Location }

Push-Location "$Root\ml"
try {
  if ($Torch -ne "cpu") { Invoke-Checked uv @('run', 'ripecheck-ml', 'doctor', '--gpu') }
  else { Invoke-Checked uv @('run', 'ripecheck-ml', 'doctor') }
} finally { Pop-Location }
Write-Host "`nNext: scripts\train.ps1 (or tell your agent: Train RipeCheck.)" -ForegroundColor Green
