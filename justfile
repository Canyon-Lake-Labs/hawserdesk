# SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
set shell := ["bash", "-ec"]

default: help

help:
  @echo "HawserDesk recipes: bootstrap, bootstrap-check, bootstrap-ci, test, dev-web, dev-server, build-web, build-linux, build-windows, build-windows-offline, portable, checksums, keygen, vendor"

bootstrap:
  bash scripts/bootstrap-linux.sh

bootstrap-check:
  bash scripts/bootstrap-linux.sh --check

bootstrap-ci:
  bash scripts/bootstrap-linux.sh --ci

test: test-protocol test-server test-rust test-cli

test-protocol:
  npm --workspace @hawserdesk/protocol test

test-server:
  npm --workspace @hawserdesk/server test

test-rust:
  cargo test --manifest-path crates/hawserdesk-core/Cargo.toml

test-cli:
  cargo test --manifest-path crates/hawserdesk-cli/Cargo.toml

dev-web:
  npm run dev:web

dev-server:
  node --env-file=.env server/server.js

build-web:
  npm run build:web

build-linux:
  npm run tauri:build -- --bundles appimage,deb

build-windows:
  pwsh -NoProfile -File scripts/build-windows.ps1

build-windows-offline:
  pwsh -NoProfile -File scripts/build-windows.ps1 -Offline

portable:
  pwsh -NoProfile -File scripts/package-portable.ps1

checksums:
  bash scripts/checksums.sh

keygen:
  bash scripts/generate-updater-key.sh

vendor:
  bash scripts/vendor-deps.sh

clean:
  rm -rf apps/desktop/dist apps/desktop/src-tauri/target crates/hawserdesk-core/target crates/hawserdesk-cli/target
