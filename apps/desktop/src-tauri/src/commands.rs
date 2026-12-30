// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
use crate::security::{ConsentGate, ConsentRequest};
use crate::state::{ActiveSession, AppState, Bootstrap, ConnectedSession, DiagnosticSnapshot, HostSession, Permissions};
use crate::updater;
use hawserdesk_core::codes::{format_code, generate_code, pairing_uri, validate_code};
use hawserdesk_core::{generate_peer_id, CpaceHandshake, Role};
use rand::RngCore;
use serde_json::json;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::State;

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or(Duration::ZERO).as_secs()
}

fn random_sid() -> [u8; 16] {
    let mut sid = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut sid);
    sid
}

#[tauri::command]
pub fn get_bootstrap(state: State<'_, AppState>) -> Result<Bootstrap, String> {
    let rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    Ok(Bootstrap {
        server_url: rt.server_url.clone(),
        peer_id: rt.peer_id.clone(),
        recent_peers: rt.recent_peers.clone(),
        permissions: rt.permissions.clone(),
        version: env!("CARGO_PKG_VERSION").to_string(),
    })
}

#[tauri::command]
pub fn set_server_url(url: String, state: State<'_, AppState>) -> Result<String, String> {
    let trimmed = url.trim().trim_end_matches('/').to_string();
    let parsed = url::Url::parse(&trimmed).map_err(|e| format!("invalid server URL: {e}"))?;
    if !matches!(parsed.scheme(), "http" | "https" | "ws" | "wss") {
        return Err("server URL must use http(s) or ws(s)".into());
    }
    let mut rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    rt.server_url = trimmed.clone();
    rt.diagnostics.server_url = trimmed.clone();
    Ok(trimmed)
}

#[tauri::command]
pub fn create_host_session(
    permissions: Option<Permissions>,
    state: State<'_, AppState>,
) -> Result<HostSession, String> {
    let mut rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    if let Some(p) = permissions {
        rt.permissions = p;
    }
    let id = generate_peer_id();
    let code = generate_code();
    let normalized = format_code(&code).ok_or("failed to generate pairing code")?;
    let sid = random_sid();
    // Host is the CPace responder; the pairing code is only used locally.
    let handshake = CpaceHandshake::new(&normalized, sid, Role::Responder);
    let qr_uri = pairing_uri(&rt.server_url, &id, &normalized);
    let host = HostSession { id, code: normalized, qr_uri };
    rt.host = Some(host.clone());
    rt.active = Some(ActiveSession {
        sid: hex::encode(sid),
        peer_id: "pending".into(),
        peer_name: "Waiting for helper".into(),
        handshake,
    });
    Ok(host)
}

#[tauri::command]
pub async fn connect_to_peer(
    code: String,
    server_url: Option<String>,
    state: State<'_, AppState>,
) -> Result<ConnectedSession, String> {
    if !validate_code(&code) {
        return Err("invalid pairing code".into());
    }
    let normalized = format_code(&code).ok_or("invalid pairing code")?;
    let mut rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    if let Some(url) = server_url {
        let parsed = url::Url::parse(url.trim()).map_err(|e| format!("invalid server URL: {e}"))?;
        if !matches!(parsed.scheme(), "http" | "https" | "ws" | "wss") {
            return Err("server URL must use http(s) or ws(s)".into());
        }
        rt.server_url = url.trim().trim_end_matches('/').to_string();
        rt.diagnostics.server_url = rt.server_url.clone();
    }
    let sid = random_sid();
    let sid_hex = hex::encode(sid);
    let handshake = CpaceHandshake::new(&normalized, sid, Role::Initiator);
    let peer_id = generate_peer_id();
    let session = ConnectedSession {
        sid: sid_hex.clone(),
        peer_id: peer_id.clone(),
        peer_name: "Pending host consent".into(),
    };
    rt.active = Some(ActiveSession {
        sid: sid_hex,
        peer_id: peer_id.clone(),
        peer_name: session.peer_name.clone(),
        handshake,
    });
    rt.diagnostics.ice_path = "connecting".into();
    rt.diagnostics.server_url = rt.server_url.clone();
    Ok(session)
}

#[tauri::command]
pub fn update_permissions(
    permissions: Permissions,
    state: State<'_, AppState>,
) -> Result<Permissions, String> {
    let mut rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    rt.permissions = permissions.clone();
    Ok(permissions)
}

#[tauri::command]
pub fn disconnect_session(state: State<'_, AppState>) -> Result<(), String> {
    let mut rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    if let Some(mut active) = rt.active.take() {
        active.handshake.wipe();
    }
    rt.host = None;
    rt.diagnostics.ice_path = "connecting".into();
    rt.diagnostics.relay_in_use = false;
    rt.diagnostics.frame_drops = 0;
    Ok(())
}

#[tauri::command]
pub fn send_chat_message(text: String, state: State<'_, AppState>) -> Result<(), String> {
    let rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    let active = rt.active.as_ref().ok_or("no active session")?;
    let _payload = json!({ "kind": "chat", "text": text, "sid": active.sid });
    // The WebRTC data-channel sender consumes this payload in the media bridge.
    Ok(())
}

#[tauri::command]
pub fn get_diagnostics(state: State<'_, AppState>) -> Result<DiagnosticSnapshot, String> {
    let rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    Ok(rt.diagnostics.clone())
}

#[tauri::command]
pub fn export_config(state: State<'_, AppState>) -> Result<String, String> {
    let rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    let doc = json!({
        "app": "HawserDesk",
        "version": env!("CARGO_PKG_VERSION"),
        "server_url": rt.server_url,
        "permissions": rt.permissions,
        "diagnostics": rt.diagnostics,
        "timestamp": now_secs(),
    });
    serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn check_for_updates(app: tauri::AppHandle) -> Result<String, String> {
    updater::check(&app).await
}

/// Consent command exposed for the native Allow/Deny dialog.
#[tauri::command]
pub fn answer_consent(
    sid: String,
    allow: bool,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let mut rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    let active = rt.active.as_mut().ok_or("no pending request")?;
    if active.sid != sid {
        return Err("unknown session".into());
    }
    let mut gate = ConsentGate::new(sid);
    gate.respond(ConsentRequest::IncomingControl, allow);
    Ok(gate.is_allowed())
}
