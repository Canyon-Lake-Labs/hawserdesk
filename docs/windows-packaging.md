# HawserDesk Windows Packaging & UAC Boundary

## Variants

| Variant | Config | Notes |
|---|---|---|
| Standard slim installer | `src-tauri/tauri.conf.json` | NSIS `currentUser`, WebView2 `embedBootstrapper`, MSI WiX, updater artifacts |
| Offline / air-gapped | `src-tauri/tauri.offline.conf.json` | WebView2 `offlineInstaller` embeds the full runtime installer |
| Per-user MSI hook | `src-tauri/tauri.per-user.conf.json` + `windows/per-user.wxs` | NSIS currentUser + WiX per-user fragment; invoke MSI with `ALLUSERS=2 MSIINSTALLPERUSER=1` |
| Portable ZIP | `scripts/package-portable.ps1` | `hawserdesk.exe --portable`, data beside EXE or `%LocalAppData%\HawserDesk` |

## NSIS / WiX hooks

- `windows/nsis-hooks.nsh` enforces `SetShellVarContext current`, writes HKCU install metadata, and avoids machine-wide registry writes.
- `windows/per-user.wxs` adds per-user marker properties for the MSI variant.
- `windows/hawserdesk.manifest` embeds `requestedExecutionLevel level="asInvoker"` and `PerMonitorV2` DPI awareness; `build.rs` embeds it on Windows.

## No-UAC install path

- NSIS `installMode: "currentUser"` installs to `%LocalAppData%\Programs\HawserDesk` without elevation; updater uses the same per-user location.
- Portable mode avoids installers entirely.

## Honest UAC boundary

HawserDesk runs as `asInvoker` and does not attempt UAC bypass or elevation tricks. Standard-user builds **cannot**:

- answer or automate UAC prompts;
- inject mouse/keyboard input into elevated/admin windows such as Task Manager, Device Manager, or UAC dialogs.

If a support session truly needs admin-window control, the operator must explicitly relaunch HawserDesk as administrator (or run an intentionally installed elevated helper/service) and accept the security tradeoff. The app does not hide or bypass this boundary.

## SmartScreen / unsigned builds

Unsigned builds may trigger SmartScreen. Do not instruct users to disable Windows security globally. Verify `SHA256SUMS.txt` with `Get-FileHash <artifact> -Algorithm SHA256`; public releases should be code-signed with a real certificate and configured in CI via `bundle.windows.certificateThumbprint` / `timestampUrl`.
