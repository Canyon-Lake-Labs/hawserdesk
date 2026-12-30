#!/usr/bin/env bash
# SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
# Copyright (c) 2026 Canyon Lake Labs.
# Emit SHA256SUMS.txt for every release artifact and optional detached signatures.
#
# Optional signing:
#   HAWSERDESK_DETACHED_SIGN_KEY=/path/to/private.pem   -> OpenSSL RSA/EC signatures (.sig)
#   MINISIGN_SECRET_KEY=/path/to/minisign.key           -> minisign -Sm detached signatures (.minisig)
#   TAURI_SIGNING_PRIVATE_KEY=...                       -> Tauri signer signatures (.sig)
set -euo pipefail
OUT_DIR="${1:-apps/desktop/src-tauri/target/release/bundle}"
if [ ! -d "$OUT_DIR" ]; then
  echo "Bundle directory not found: $OUT_DIR" >&2
  exit 1
fi
ROOT_DIR="$(pwd)"
cd "$OUT_DIR"
ARTIFACTS=()
while IFS= read -r artifact; do ARTIFACTS+=("$artifact"); done < <(find . -maxdepth 4 -type f \( \
  -name '*.msi' -o -name '*.exe' -o -name '*.AppImage' -o -name '*.deb' \
  -o -name '*.rpm' -o -name '*.dmg' -o -name '*.zip' -o -name '*.tar.gz' \) \
  ! -name '*.sig' ! -name '*.minisig' \
  ! -path '*/tools/*' ! -path './deb/*_amd64/*' ! -path './rpm/*/usr/*' -print | sort)
if [ "${#ARTIFACTS[@]}" -eq 0 ]; then
  echo "No release artifacts found in $OUT_DIR" >&2
  exit 1
fi
sha256sum "${ARTIFACTS[@]}" > SHA256SUMS.txt
printf 'Wrote %s (%d artifacts)\n' "$OUT_DIR/SHA256SUMS.txt" "${#ARTIFACTS[@]}"
cat SHA256SUMS.txt

if [ -n "${HAWSERDESK_DETACHED_SIGN_KEY:-}" ]; then
  if ! command -v openssl >/dev/null 2>&1; then
    echo "openssl is required for HAWSERDESK_DETACHED_SIGN_KEY" >&2; exit 1
  fi
  for f in "${ARTIFACTS[@]}"; do
    openssl dgst -sha256 -sign "$HAWSERDESK_DETACHED_SIGN_KEY" -out "$f.sig" "$f"
    echo "signed $f -> $f.sig"
  done
fi

if [ -n "${MINISIGN_SECRET_KEY:-}" ]; then
  if ! command -v minisign >/dev/null 2>&1; then
    echo "minisign is required for MINISIGN_SECRET_KEY" >&2; exit 1
  fi
  for f in "${ARTIFACTS[@]}"; do
    minisign -Sm "$f" -s "$MINISIGN_SECRET_KEY"
    echo "signed $f -> $f.minisig"
  done
fi

if [ -n "${TAURI_SIGNER_SIGN_ARTIFACTS:-}" ] && [ -n "${TAURI_SIGNING_PRIVATE_KEY:-}" ]; then
  for f in "${ARTIFACTS[@]}"; do
    abs="$OUT_DIR/$f"
    (cd "$ROOT_DIR" && npx --yes --workspace @hawserdesk/desktop tauri signer sign "$abs" >/dev/null)
    echo "signed $f -> $f.sig"
  done
fi

if [ -n "${HAWSERDESK_DETACHED_SIGN_KEY:-}${MINISIGN_SECRET_KEY:-}" ]; then
  sha256sum SHA256SUMS.txt > SHA256SUMS.txt.sha256
  echo "Wrote SHA256SUMS.txt.sha256"
fi
