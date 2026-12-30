// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
//! Signed self-update integration via tauri-plugin-updater.
//! The updater public key in tauri.conf.json must be a fresh HawserDesk key.

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::UpdaterExt;

#[derive(Clone, Debug, Serialize)]
pub struct UpdateCheck {
    pub available: bool,
    pub current_version: String,
    pub version: Option<String>,
    pub notes: Option<String>,
    pub date: Option<String>,
    pub message: String,
}

pub async fn check(app: &AppHandle) -> Result<UpdateCheck, String> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let updater = app.updater().map_err(|e| e.to_string())?;
    match updater.check().await {
        Ok(Some(update)) => Ok(UpdateCheck {
            available: true,
            current_version: current,
            version: Some(update.version.clone()),
            notes: update.body.clone(),
            date: update.date.map(|d| d.to_string()),
            message: format!("Update available: v{} (signed)", update.version),
        }),
        Ok(None) => Ok(UpdateCheck {
            available: false,
            current_version: current.clone(),
            version: None,
            notes: None,
            date: None,
            message: format!("Up to date · v{current}"),
        }),
        Err(err) => Ok(UpdateCheck {
            available: false,
            current_version: current.clone(),
            version: None,
            notes: None,
            date: None,
            message: format!("Update check unavailable for this build: {err}"),
        }),
    }
}

pub async fn install(app: &AppHandle) -> Result<String, String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    let update = updater
        .check()
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "HawserDesk is already up to date.".to_string())?;
    let version = update.version.clone();
    let app_handle = app.clone();
    let mut downloaded = 0usize;
    update
        .download_and_install(
            move |chunk, total| {
                downloaded += chunk;
                let _ = app_handle.emit("update-progress", (downloaded, total));
            },
            || {},
        )
        .await
        .map_err(|e| format!("Update download/install failed: {e}"))?;
    let _ = app.emit("update-installed", &version);
    app.restart();
    #[allow(unreachable_code)]
    Ok(format!("Update v{version} installed; restarting"))
}
