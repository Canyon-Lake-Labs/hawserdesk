# SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
# Build HawserDesk Windows MSI + NSIS EXE (per-user/no-UAC) and optional offline WebView2 profile.
param(
  [switch]$Offline,
  [switch]$PerUser,
  [switch]$Portable,
  [switch]$SkipTests
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not $SkipTests) {
  npm test
}

$configArgs = @()
if ($Offline) {
  $configArgs += @("--config", "src-tauri/tauri.offline.conf.json")
}
if ($PerUser) {
  $configArgs += @("--config", "src-tauri/tauri.per-user.conf.json")
}
if ($Portable) {
  $configArgs += @("--config", "src-tauri/tauri.portable.conf.json")
}

Push-Location "apps/desktop"
try {
  npm run build
  if ($LASTEXITCODE -ne 0) { throw "frontend build failed" }
  npx tauri build --bundles msi,nsis @configArgs
  if ($LASTEXITCODE -ne 0) { throw "tauri build failed with exit code $LASTEXITCODE" }
} finally {
  Pop-Location
}

$bundle = Join-Path $root "apps/desktop/src-tauri/target/release/bundle"
Write-Host "Artifacts in $bundle"
if ($Offline) {
  Write-Host "Built offline WebView2 installer profile (embedBootstrapper disabled; offlineInstaller used)."
}
