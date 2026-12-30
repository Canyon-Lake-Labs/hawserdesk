// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
//! Self-update signature enforcement is disabled in this unsigned build.
//! Commands remain registered so the UI does not error.

use serde::Serialize;
use tauri::AppHandle;

#[derive(Clone, Debug, Serialize)]
pub struct UpdateCheck {
    pub available: bool,
    pub current_version: String,
    pub version: Option<String>,
    pub notes: Option<String>,
    pub date: Option<String>,
    pub message: String,
}

pub async fn check(_app: &AppHandle) -> Result<UpdateCheck, String> {
    Ok(UpdateCheck {
        available: false,
        current_version: env!("CARGO_PKG_VERSION").to_string(),
        version: None,
        notes: None,
        date: None,
        message: format!("Self-updates disabled in this unsigned build · v{}", env!("CARGO_PKG_VERSION")),
    })
}

pub async fn install(_app: &AppHandle) -> Result<String, String> {
    Err("Self-updates are disabled in this unsigned build.".into())
}
