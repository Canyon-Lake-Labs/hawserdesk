#!/usr/bin/env bash
# SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
# Build universal macOS app + DMG + updater artifact.
set -euo pipefail
if [ "$(uname -s)" != "Darwin" ]; then
  echo "macOS builds require macOS (use GitHub Actions macos-latest / a macOS VM)." >&2
  exit 1
fi
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
npm ci
npm test
rustup target add aarch64-apple-darwin x86_64-apple-darwin
cd apps/desktop
npm run build
npx tauri build --target universal-apple-darwin --bundles app,dmg
echo "Artifacts in apps/desktop/src-tauri/target/universal-apple-darwin/release/bundle/macos"
