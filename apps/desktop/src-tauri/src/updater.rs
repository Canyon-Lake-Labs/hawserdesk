// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
//! Signed update integration. The updater public key in tauri.conf.json must
//! be generated from a fresh HawserDesk keypair; never reuse Towline keys.

use tauri_plugin_updater::UpdaterExt;

pub async fn check(app: &tauri::AppHandle) -> Result<String, String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    match updater.check().await {
        Ok(Some(update)) => Ok(format!("Update available: v{} (signed)", update.version)),
        Ok(None) => Ok(format!("Up to date · v{}", env!("CARGO_PKG_VERSION"))),
        Err(err) => Ok(format!("Update check unavailable for this build: {err}")),
    }
}
