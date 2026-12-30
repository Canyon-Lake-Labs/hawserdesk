# SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
# Package HawserDesk as HawserDesk-<version>-win64-portable.zip (no installer/UAC).
param(
  [string]$Version = ""
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
if (-not $Version) { $Version = (Get-Content package.json -Raw | ConvertFrom-Json).version }

$exe = Join-Path $root "apps/desktop/src-tauri/target/release/hawserdesk.exe"
if (-not (Test-Path $exe)) {
  throw "Release binary not found at $exe. Run npm run tauri:build on Windows first."
}
$stage = Join-Path $env:TEMP "hawserdesk-portable-$Version"
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Path $stage | Out-Null
Copy-Item $exe (Join-Path $stage "hawserdesk.exe")
Copy-Item "LICENSE" (Join-Path $stage "LICENSE")
Copy-Item "THIRD-PARTY.md" (Join-Path $stage "THIRD-PARTY.md")
@"
HawserDesk $Version Portable (Windows x64)
==========================================
Run: hawserdesk.exe --portable
Data: config/peers stored beside the EXE when writable, otherwise %LocalAppData%\HawserDesk.
No admin/UAC required. Standard-user build cannot elevate UAC prompts or control elevated windows.
Verify SHA-256 against the release SHA256SUMS.txt.
"@ | Set-Content -Encoding UTF8 (Join-Path $stage "PORTABLE-README.txt")
$outDir = Join-Path $root "apps/desktop/src-tauri/target/release/bundle/portable"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$zip = Join-Path $outDir "HawserDesk-$Version-win64-portable.zip"
if (Test-Path $zip) { Remove-Item $zip }
Compress-Archive -Path (Join-Path $stage "*") -DestinationPath $zip -CompressionLevel Optimal
Write-Host "Wrote $zip"
Get-FileHash $zip -Algorithm SHA256 | Format-List
