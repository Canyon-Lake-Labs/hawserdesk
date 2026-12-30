# Offline / Reproducible Build Notes

Committed lockfiles: `package-lock.json`, `crates/hawserdesk-core/Cargo.lock`,
`crates/hawserdesk-cli/Cargo.lock`, and `apps/desktop/src-tauri/Cargo.lock` when present.

## Artifact cache layout

- npm: `npm ci --cache ~/.cache/hawserdesk/npm --prefer-offline`
- Rust core + CLI: `cargo fetch --locked --manifest-path crates/hawserdesk-core/Cargo.toml`
  and `cargo fetch --locked --manifest-path crates/hawserdesk-cli/Cargo.toml`
- Tauri desktop: `cargo fetch --locked --manifest-path apps/desktop/src-tauri/Cargo.toml`
- Optional vendoring: `cargo vendor --locked vendor/` and `.cargo/config.toml` source replacement.

## Signing key separation

- Private updater key: `~/.config/hawserdesk/keys/hawserdesk-updater.key` (never committed).
- Public key: `apps/desktop/src-tauri/tauri.conf.json` (`plugins.updater.pubkey`).
- Optional detached signatures: `HAWSERDESK_DETACHED_SIGN_KEY` or `MINISIGN_SECRET_KEY`.
- Archived Towline keys are never reused for HawserDesk.
