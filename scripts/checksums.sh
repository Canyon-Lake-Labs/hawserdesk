#!/usr/bin/env bash
# SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
# Generate SHA-256 checksums for packaged HawserDesk artifacts.
set -euo pipefail
OUT_DIR="${1:-apps/desktop/src-tauri/target/release/bundle}"
if [ ! -d "$OUT_DIR" ]; then
  echo "Bundle directory not found: $OUT_DIR" >&2
  exit 1
fi
cd "$OUT_DIR"
find . -type f \( -name '*.msi' -o -name '*.exe' -o -name '*.AppImage' -o -name '*.deb' -o -name '*.sig' \) -print0 \
  | sort -z | xargs -0 sha256sum > SHA256SUMS.txt
cat SHA256SUMS.txt
