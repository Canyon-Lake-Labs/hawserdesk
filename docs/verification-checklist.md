# HawserDesk Verification Checklist

## Linux bootstrap
- [ ] `bash scripts/bootstrap-linux.sh --check` detects the distro/package manager (`apt`/`dnf`/`pacman`) and prints commands without modifying the system.
- [ ] `bash scripts/bootstrap-linux.sh --ci` installs Tauri 2 prerequisites (WebKitGTK 4.1, GTK 3, AppIndicator, librsvg, patchelf, NSIS, xvfb), Rust, Node.js 22, and `npm ci`.
- [ ] `make test` passes protocol (JS), server, Rust core, and CLI tests.
- [ ] `make build-linux` produces `.AppImage` and `.deb` under `apps/desktop/src-tauri/target/release/bundle/`.

## Windows offline / no-UAC install
- [ ] `scripts/build-windows.ps1 -Offline` produces MSI + NSIS EXE with WebView2 `offlineInstaller`.
- [ ] Default `scripts/build-windows.ps1` produces slim MSI + NSIS with `embedBootstrapper`.
- [ ] Installing NSIS setup as a standard user shows **no UAC prompt** and installs under `%LocalAppData%\Programs\HawserDesk`.
- [ ] Portable ZIP runs `hawserdesk.exe --portable` without admin; config/peers appear beside EXE or in `%LocalAppData%\HawserDesk`.
- [ ] `hawserdesk.exe` manifest reports `asInvoker` and `PerMonitorV2` (check with `mt.exe -inputresource:hawserdesk.exe;#1 -out:manifest.xml`).
- [ ] `scripts/checksums.sh` emits `SHA256SUMS.txt` covering MSI, EXE, portable ZIP, AppImage, deb; optional detached signatures generated when signing keys are configured.

## High-DPI / 150%+ scaling
- [ ] Set Windows display scaling to 150% and 200%; the Connect, Host, and Active Session views render without clipping, horizontal scroll, or unreadable controls.
- [ ] Multi-monitor selector lists displays with scale factors; Fit / 1:1 / Scaled viewport modes and Relative/Absolute mouse mapping switch correctly.
- [ ] Session dock remains usable at 150% scaling and 860×600 minimum window size.

## Session safety & controls
- [ ] Incoming control request shows explicit Allow/Deny; Deny ends session.
- [ ] Host shows persistent yellow capture border and session bar while connected.
- [ ] Pressing `Ctrl+Alt+Shift+K` immediately disconnects and clears recording/session state.
- [ ] Clipboard sync is off by default and requires explicit per-session enable; sensitive-manager warning is visible.
- [ ] Local recording is off by default; enabling requires explicit consent confirmation and shows `REC · LOCAL · WATERMARKED · CONSENTED`.

## Next-wave features
- [ ] Enable LAN discovery → Scan LAN discovers `_hawserdesk._tcp.local.` hosts without contacting the public server (pairing code still required).
- [ ] Resumable transfer: create sample transfer, pause, resume; bandwidth cap selection persists; per-chunk SHA-256 verification passes.
- [ ] Export diagnostics bundle copies JSON containing ICE candidate type, RTT, FPS, frame drops, coturn reachability, app/server versions, with tokens/secrets/URL queries scrubbed.
- [ ] `hawserdesk-cli verify-code`, `signaling-check`, `config-check`, and `relay-check` return expected JSON.
- [ ] `GET /api/config` and `/` status page show `SOURCE_REPO_URL` / `SOURCE_TARBALL_URL` and `CLL-RCP-NET-A3C-1.0` source offer.
