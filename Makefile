# SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
SHELL := /usr/bin/env bash
.DEFAULT_GOAL := help

.PHONY: help bootstrap bootstrap-check bootstrap-ci test test-protocol test-server test-rust test-cli \
	dev-web dev-server build-web build-linux build-windows build-windows-offline portable checksums keygen vendor clean

help:
	@printf '%s\n' \
	  'HawserDesk targets:' \
	  '  make bootstrap          Install Linux distro prerequisites, Rust, Node 22, npm deps' \
	  '  make bootstrap-check    Dry-run bootstrap (detect distro + print commands)' \
	  '  make bootstrap-ci       Non-interactive bootstrap for CI' \
	  '  make test               Run protocol, server, Rust core, and CLI tests' \
	  '  make dev-web            Vite UI dev server' \
	  '  make dev-server         Self-hosted rendezvous server' \
	  '  make build-web          Build frontend bundle' \
	  '  make build-linux        Build Tauri AppImage + deb' \
	  '  make build-windows      Build Windows MSI + NSIS EXE (run on Windows)' \
	  '  make build-windows-offline  Windows offline WebView2 profile' \
	  '  make portable           Build portable -win64-portable.zip (run on Windows)' \
	  '  make checksums          Emit SHA256SUMS.txt (+ optional detached signatures)' \
	  '  make keygen             Generate a fresh HawserDesk updater key outside repo' \
	  '  make vendor             Write offline/vendored dependency notes'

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
