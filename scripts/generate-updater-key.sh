#!/usr/bin/env bash
# SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
# Generate a fresh HawserDesk updater signing key OUTSIDE the repository.
# Never reuse Towline keys and never commit the private key.
set -euo pipefail
KEY_DIR="${HAWSERDESK_KEY_DIR:-$HOME/.config/hawserdesk/keys}"
mkdir -p "$KEY_DIR"
chmod 700 "$KEY_DIR"
if [ -f "$KEY_DIR/hawserdesk-updater.key" ]; then
  echo "Refusing to overwrite existing key at $KEY_DIR/hawserdesk-updater.key" >&2
  exit 1
fi
npx --workspace @hawserdesk/desktop tauri signer generate \
  --write-keys "$KEY_DIR/hawserdesk-updater.key" \
  --ci
chmod 600 "$KEY_DIR/hawserdesk-updater.key"
echo "Fresh key written to $KEY_DIR/hawserdesk-updater.key"
echo "Copy the printed public key into apps/desktop/src-tauri/tauri.conf.json plugins.updater.pubkey."
