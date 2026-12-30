# HawserDesk

**Consent-first, end-to-end encrypted remote help — a clean Rust + Tauri 2 successor to Towline.**

> [!IMPORTANT]
> **Successor / modified fork notice.** HawserDesk is an independent successor to Towline and a modified work in the architectural sense. It is **not** the archived [`Canyon-Lake-Labs/towline`](https://github.com/Canyon-Lake-Labs/towline) repository, does not reuse Towline's branding, code, signing keys, or `CLL-PD0-A3C-1.0` archive, and is not an official Towline release. RustDesk and AnyDesk are UX/design references only; HawserDesk does not copy their code, branding, or proprietary protocols and is not affiliated with or endorsed by either project.

HawserDesk is licensed under the **Canyon Lake Labs Reciprocal Network License (`CLL-RCP-NET-A3C-1.0`)** — see [LICENSE](LICENSE). Third-party dependencies stay under their own upstream licenses; see [THIRD-PARTY.md](THIRD-PARTY.md).

**Website:** <https://hawserdesk.canyonlakelabs.com/> (source in `website/`, also mirrored via GitHub Pages). **Release:** <https://github.com/Canyon-Lake-Labs/hawserdesk/releases/tag/v0.1.0>. **API:** <https://hawserdesk-api.canyonlakelabs.com/>.

---

## Architecture & threat model (summary)

- **Desktop app (`apps/desktop`)** — Tauri 2 shell + Rust backend. The UI is a dark-first, DPI-aware three-mode workspace: **Connect**, **Host**, and **Active Session**. Rust modules isolate capture (`capture.rs`), input (`input.rs`), consent/policy (`security.rs`), CPace/signaling (`signaling_bridge.rs`), and signed updates (`updater.rs`) behind explicit capability boundaries.
- **Shared protocol (`packages/protocol`, `crates/hawserdesk-core`)** — matching Rust + JS CPace-style PAKE over Ristretto255 with deterministic cross-language test vectors, unambiguous 8-character pairing codes, 9-digit peer IDs, and JSON signaling envelopes.
- **Signaling/rendezvous server (`server/`)** — single-process Node.js 22+ service using `node:sqlite` by default, with optional accounts (`/api/auth/register`, `/api/auth/login`, `/api/auth/me`, `/api/auth/logout`), profile pictures up to 8 MB (`POST /api/auth/avatar`), and persistence isolated so Postgres can be added later. Provides `/ws` rendezvous, optional TURN-over-WebSocket `/relay` forwarding opaque bytes to `coturn`, `/healthz`, `/api/config`, and a minimal status page. No accounts, invite walls, telemetry, or official-server lockout.
- **Transport** — short code is never sent to the server. Both peers derive a CPace generator from the code + session ID, exchange public shares via opaque signaling, derive a shared secret, and verify HMAC confirmation tags. WebRTC DTLS-SRTP + data channels then carry screen video, optional audio, input, clipboard, chat, and file transfers. Optional TURN relay only sees ciphertext.
- **Consent & transparency** — explicit host Allow/Deny prompt, least-privilege permission toggles (view, input, clipboard, files, audio; clipboard is off by default), always-on yellow capture border, always-visible session bar, and global emergency disconnect shortcut (`Ctrl+Alt+Shift+K`). v1 has no hidden background/unattended agent mode.
- **Second-wave practical features** — optional LAN/mDNS discovery (`_hawserdesk._tcp.local.`), chunked resumable transfers with per-chunk SHA-256 + pause/resume + bandwidth caps, multi-monitor/mouse-mapping ergonomics, opt-in watermarked local recording, sanitized diagnostics bundle export, headless `hawserdesk-cli`, portable `--portable` mode, and RCP-NET source-offer metadata on `/api/config` and the server status page.

Full details: [docs/architecture-threat-model.md](docs/architecture-threat-model.md).

## Repository layout

```text
hawserdesk/
├── apps/desktop/                # Tauri 2 desktop app
│   ├── src/                     # modern dark UI shell (Vite + TypeScript)
│   └── src-tauri/               # Rust backend, capabilities, updater, icons
│       ├── tauri.conf.json      # MSI + NSIS EXE + AppImage/deb + updater
│       ├── Cargo.toml
│       └── src/                 # commands, capture, input, security, signaling, updater
├── crates/hawserdesk-core/      # Rust CPace, codes, protocol, async signaling client
├── packages/protocol/           # shared JS CPace/schemas + parity tests
├── server/                      # Node 22 rendezvous + relay door + status page
│   ├── server.js
│   ├── Dockerfile
│   └── test/
├── deploy/                      # docker-compose, Caddy, nginx examples
├── website/                     # modern static landing site (GitHub Pages)
├── docs/architecture-threat-model.md
├── scripts/                     # checksums, fresh updater key helper
├── .env.example
├── LICENSE                      # CLL-RCP-NET-A3C-1.0
├── THIRD-PARTY.md
└── README.md
```

## Quick start — local development

Requirements: Node.js 22+, Rust stable (`rustc`/`cargo`), and the Tauri 2 system prerequisites for your OS (on Windows: WebView2 + Visual Studio Build Tools + WiX/NSIS via Tauri CLI; on Linux: `webkit2gtk-4.1`, `libgtk-3-dev`, `librsvg2-dev`, `patchelf`, etc.).

Zero-guesswork Linux bootstrap:

```bash
scripts/bootstrap-linux.sh --check    # dry run: detect apt/dnf/pacman and print commands
scripts/bootstrap-linux.sh --ci       # non-interactive install for CI/containers
make bootstrap                        # interactive local install
```

```bash
npm install
npm test                       # JS protocol parity + server tests + Rust core tests

# Terminal 1: run the self-hosted rendezvous server
cp .env.example .env
npm run dev:server

# Terminal 2: run the desktop UI in a browser for UI iteration
npm run dev:web

# Or run the full Tauri desktop app (starts Vite automatically)
npm run tauri:dev
```

## Self-hosting the server

The server works with no account system. Copy `.env.example` to `.env`, set `HAWSERDESK_HOSTS` to your hostname(s), and start it:

```bash
cp .env.example .env
# edit HAWSERDESK_HOSTS, HAWSERDESK_DATA, optional HAWSERDESK_TURN*
node --env-file=.env server/server.js
```

Then point HawserDesk → **Settings → Rendezvous server URL** at your origin (or pass `VITE_DEFAULT_SERVER` when building the frontend). WebSockets `/ws` and `/relay` must be proxied; examples are in `deploy/Caddyfile` and `deploy/nginx.conf`.

### RCP-NET compliance helper

Set `SOURCE_REPO_URL` and `SOURCE_TARBALL_URL` in `.env` so your self-hosted instance surfaces your Corresponding Source offer on `/api/config`, the status page `/`, and `/healthz` consumers:

```bash
SOURCE_REPO_URL=https://example.com/your-hawserdesk-fork
SOURCE_TARBALL_URL=https://example.com/your-hawserdesk-fork-0.1.0.tar.gz
```

`GET /api/config` returns `license`, `license_url`, `source_repo_url`, `source_tarball_url`, and a structured `source_offer` object. See `docs/architecture-threat-model.md` and [LICENSE](LICENSE) (`CLL-RCP-NET-A3C-1.0`).

Docker + coturn:

```bash
cp .env.example .env
# set HAWSERDESK_TURN=203.0.113.10:3478 and a long HAWSERDESK_TURN_KEY
docker compose --env-file .env -f deploy/docker-compose.yml --profile relay up -d --build
```

For TLS, set `HAWSERDESK_HTTPS=1` behind your reverse proxy and restrict `/relay` to the same origin.

## Windows packaging (MSI + NSIS EXE + portable), embedded WebView2, no-UAC

`apps/desktop/src-tauri/tauri.conf.json` bundles:

- Windows: `msi` (WiX) + `nsis` per-user `.exe` setup with HawserDesk-branded artifact names.
- Linux: `appimage` + `deb`.
- Default WebView2 mode: `embedBootstrapper` (slim installer, silently bootstraps missing WebView2).
- Offline/air-gapped profile: `tauri.offline.conf.json` switches to `offlineInstaller` (embeds full WebView2 installer).

Build on Windows (PowerShell):

```powershell
npm install
pwsh -File scripts/build-windows.ps1                 # MSI + NSIS currentUser (no UAC)
pwsh -File scripts/build-windows.ps1 -Offline        # offline WebView2 profile
pwsh -File scripts/package-portable.ps1              # HawserDesk-<ver>-win64-portable.zip
# Or:
npm run tauri:build
```

Per-user/no-UAC details:

- NSIS uses `installMode: "currentUser"` and `windows/nsis-hooks.nsh`, installing under `%LocalAppData%\Programs\HawserDesk` with no admin prompt for install or updater.
- MSI per-user variant is prepared by `windows/per-user.wxs` + `tauri.per-user.conf.json` (use `ALLUSERS=2 MSIINSTALLPERUSER=1` when invoking the MSI; see `docs/windows-packaging.md`).
- Portable ZIP runs `hawserdesk.exe --portable`: config/peers live beside the binary when writable, otherwise `%LocalAppData%\HawserDesk`.
- Manifest/Dpi: `windows/hawserdesk.manifest` sets `asInvoker` (no UAC) and `PerMonitorV2` DPI awareness; `build.rs` embeds it on Windows via `winresource`.

**Honest UAC boundary:** standard-user builds cannot answer UAC prompts or inject input into elevated/admin windows (Task Manager, UAC dialogs). If a helper needs that, explicitly relaunch HawserDesk elevated or use a separate opt-in elevated helper/service — never an exploit or bypass. See `docs/windows-packaging.md`.

Linux:

```bash
npm install
npm run tauri:build -- --bundles appimage,deb
# Artifacts under apps/desktop/src-tauri/target/release/bundle/{appimage,deb}/
```

Generate release checksums + optional detached signatures:

```bash
bash scripts/checksums.sh apps/desktop/src-tauri/target/release/bundle
# -> SHA256SUMS.txt (includes .msi, .exe, .AppImage, .deb, .zip)
# Optional: HAWSERDESK_DETACHED_SIGN_KEY=... or MINISIGN_SECRET_KEY=... or TAURI_SIGNING_PRIVATE_KEY=...
```

CI/Forgejo: `.github/workflows/build.yml` and `.forgejo/workflows/build.yml` matrix Linux tests+bundles and Windows MSI/NSIS/offline/portable builds.


## Self-updates (signed)

The desktop app checks `https://hawserdesk.canyonlakelabs.com/updates/latest.json` for signed updates using `tauri-plugin-updater`. Settings shows **Check for updates** and **Install & restart** when a newer signed version is available.

- Public key: `apps/desktop/src-tauri/tauri.conf.json` (`plugins.updater.pubkey`, fresh HawserDesk keypair).
- Private key: `~/.config/hawserdesk/keys/hawserdesk-updater.key` (CI secret `TAURI_SIGNING_PRIVATE_KEY`; never committed).
- Release manifest generation:
  ```bash
  node scripts/generate-update-manifest.mjs \
    --version 0.1.1 \
    --base-url https://github.com/Canyon-Lake-Labs/hawserdesk/releases/download/v0.1.1 \
    --artifacts /tmp/release --out website/updates/latest.json \
    --notes "Signed HawserDesk release"
  ```
  Deploy `website/updates/latest.json` to `https://hawserdesk.canyonlakelabs.com/updates/latest.json`.

## Platform support

- **Windows 10/11**: MSI + NSIS currentUser EXE, portable ZIP, offline WebView2 profiles.
- **Linux**: AppImage, deb (Debian/Ubuntu/Mint), rpm (Fedora/RHEL/openSUSE).
- **macOS 11+**: universal `.app` + `.dmg` + signed updater `.app.tar.gz`, built on GitHub Actions `macos-latest` (or a macOS VM) with `scripts/build-macos.sh`; `Info.plist` includes screen-capture/audio/accessibility usage descriptions.

## Headless CLI

```bash
cargo run --manifest-path crates/hawserdesk-cli/Cargo.toml -- verify-code "ABCD-EFGH"
cargo run --manifest-path crates/hawserdesk-cli/Cargo.toml -- signaling-check --server http://127.0.0.1:21114
cargo run --manifest-path crates/hawserdesk-cli/Cargo.toml -- config-check --server http://127.0.0.1:21114
cargo run --manifest-path crates/hawserdesk-cli/Cargo.toml -- relay-check --server http://127.0.0.1:21114 --ticket <ticket>
cargo run --manifest-path crates/hawserdesk-cli/Cargo.toml -- diagnostics --server http://127.0.0.1:21114
```

## Verification checklist

See [docs/verification-checklist.md](docs/verification-checklist.md) for Linux bootstrap, Windows offline/no-UAC install, 150%+ DPI, and `Ctrl+Alt+Shift+K` checks.

### Signed updates (fresh HawserDesk keypair)

A fresh keypair is required for HawserDesk. **Never reuse Towline's old update key.**

```bash
bash scripts/generate-updater-key.sh
# Put the printed public key into apps/desktop/src-tauri/tauri.conf.json
# -> plugins.updater.pubkey (generate your own fresh key; never reuse Towline keys)
# Keep the private key outside the repo, e.g. ~/.config/hawserdesk/keys/
```

Build with signing environment variables on the release machine:

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content "$HOME\.config\hawserdesk\keys\hawserdesk-updater.key" -Raw
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ""
npm run tauri:build
```

`tauri-plugin-updater` verifies signed manifests/artifacts and supports version/rollback policy via the updater manifest. Update endpoints in `tauri.conf.json` are placeholders until you host a release manifest; change them to your release origin.

### Unsigned local builds (SmartScreen / checksums)

Local/unsigned builds will trigger Windows SmartScreen. That is expected. Do **not** tell users to disable Windows Defender or system security globally. Instead:

1. Build locally or verify the release `SHA256SUMS.txt` from a trusted channel.
2. On Windows: `Get-FileHash .\HawserDesk_0.1.0_x64-setup.exe -Algorithm SHA256` and compare to the published checksum.
3. For public releases, sign with a real Windows code-signing certificate and configure `bundle.windows.certificateThumbprint` / `timestampUrl` in CI.

## Security notes

- The CPace profile is a starter Ristretto255 implementation with matching Rust/JS fixtures; pin it to final IETF CPace test vectors and obtain an external audit before production use.
- The server never sees the pairing code or shared secret. Signaling payloads and relay bytes are opaque to the server.
- `.gitignore` blocks `.env`, keys, certificates, Cloudflare tunnel credentials, logs, SQLite files, tokens, and sessions. `.env.example` contains placeholders only.
- Report security issues privately to the maintainers; include a minimal reproducer and affected version.

## License

HawserDesk is licensed under the **Canyon Lake Labs Reciprocal License, network trigger (`CLL-RCP-NET-A3C-1.0`)**. See [LICENSE](LICENSE). Third-party dependencies remain under their own upstream licenses and are not relicensed by this project — see [THIRD-PARTY.md](THIRD-PARTY.md).
