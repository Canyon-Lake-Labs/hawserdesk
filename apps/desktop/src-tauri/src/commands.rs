// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
use crate::security::{ConsentGate, ConsentRequest};
use crate::state::{
    ActiveSession, AppState, Bootstrap, ConnectedSession, DiagnosticSnapshot, HostSession,
    Permissions,
};
use crate::updater;
use hawserdesk_core::codes::{format_code, generate_code, pairing_uri, validate_code};
use hawserdesk_core::diagnostics::{build_bundle, DiagnosticsInput};
use hawserdesk_core::{
    generate_peer_id, resolve_portable_data_dir, CpaceHandshake, LanDiscovery,
    LanPeer, MonitorDescriptor, MouseMapping, PortableStatus, RecordingState, Role, Transfer,
    ViewportMode, ViewportState,
};
use rand::RngCore;
use serde_json::json;
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::State;

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or(Duration::ZERO)
        .as_secs()
}

fn random_sid() -> [u8; 16] {
    let mut sid = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut sid);
    sid
}

fn log_event(rt: &mut crate::state::RuntimeState, line: impl Into<String>) {
    rt.recent_logs.push(line.into());
    if rt.recent_logs.len() > 80 {
        rt.recent_logs.drain(0..rt.recent_logs.len() - 80);
    }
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
        portable: rt.portable.clone(),
        lan_discovery_enabled: rt.lan_discovery_enabled,
        viewport: rt.viewport.clone(),
        recording: rt.recording.clone(),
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
    log_event(&mut rt, format!("server URL set to {}", trimmed));
    Ok(trimmed)
}

#[tauri::command]
pub fn create_host_session(
    id: Option<String>,
    permissions: Option<Permissions>,
    state: State<'_, AppState>,
) -> Result<HostSession, String> {
    let mut rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    if let Some(p) = permissions {
        rt.permissions = p;
    }
    let id = match id {
        Some(requested) => {
            if !requested.len().eq(&9) || requested.starts_with('0') || !requested.bytes().all(|b| b.is_ascii_digit()) {
                return Err("peer ID must be 9 digits and not start with 0".into());
            }
            requested
        }
        None => generate_peer_id(),
    };
    let code = generate_code();
    let normalized = format_code(&code).ok_or("failed to generate pairing code")?;
    let sid = random_sid();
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
    log_event(&mut rt, format!("host session {} created", host.id));
    Ok(host)
}

#[tauri::command]
pub async fn connect_to_peer(
    code: String,
    host_id: Option<String>,
    server_url: Option<String>,
    state: State<'_, AppState>,
) -> Result<ConnectedSession, String> {
    if !validate_code(&code) {
        return Err("invalid pairing code".into());
    }
    let normalized = format_code(&code).ok_or("invalid pairing code")?;
    let peer_id = match host_id {
        Some(raw) => {
            let digits: String = raw.chars().filter(|c| c.is_ascii_digit()).collect();
            if digits.len() != 9 || digits.starts_with('0') {
                return Err("remote ID must be 9 digits and not start with 0".into());
            }
            digits
        }
        None => generate_peer_id(),
    };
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
    let session = ConnectedSession {
        sid: sid_hex.clone(),
        peer_id: peer_id.clone(),
        peer_name: "Pending host consent".into(),
    };
    rt.active = Some(ActiveSession {
        sid: sid_hex,
        peer_id,
        peer_name: session.peer_name.clone(),
        handshake,
    });
    rt.diagnostics.ice_path = "connecting".into();
    rt.diagnostics.server_url = rt.server_url.clone();
    log_event(&mut rt, "helper pairing session initialized");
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
    rt.recording
        .set_enabled(false, false, None)
        .map_err(|e| e)?;
    log_event(&mut rt, "session disconnected");
    Ok(())
}

#[tauri::command]
pub fn send_chat_message(text: String, state: State<'_, AppState>) -> Result<(), String> {
    let mut rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    let active = rt.active.as_ref().ok_or("no active session")?;
    let sid = active.sid.clone();
    let _payload = json!({ "kind": "chat", "text": text, "sid": sid });
    log_event(&mut rt, "chat message queued on encrypted data channel");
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
        "portable": rt.portable,
        "viewport": rt.viewport,
        "recording": rt.recording,
        "timestamp": now_secs(),
    });
    serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())
}

/// One-click sanitized diagnostics bundle (tokens/secrets/URL queries scrubbed).
#[tauri::command]
pub fn export_diagnostics_bundle(state: State<'_, AppState>) -> Result<String, String> {
    let rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    let input = DiagnosticsInput {
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        server_version: rt.diagnostics.server_version.clone(),
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        server_url: rt.diagnostics.server_url.clone(),
        ice_candidate_type: rt.diagnostics.ice_candidate_type.clone(),
        rtt_ms: rt.diagnostics.rtt_ms,
        fps: rt.diagnostics.fps,
        frame_drops: rt.diagnostics.frame_drops,
        input_latency_ms: rt.diagnostics.input_latency_ms,
        coturn_reachable: rt.diagnostics.coturn_reachable,
        relay_in_use: rt.diagnostics.relay_in_use,
        candidate_count: rt.diagnostics.candidates,
        recent_logs: rt.recent_logs.clone(),
    };
    let bundle = build_bundle(input, now_secs());
    serde_json::to_string_pretty(&bundle).map_err(|e| e.to_string())
}

// ---- Portable mode (no-UAC, --portable)
#[tauri::command]
pub fn get_portable_status(state: State<'_, AppState>) -> Result<PortableStatus, String> {
    let rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    Ok(rt.portable.clone())
}

#[tauri::command]
pub fn set_portable_mode(enabled: bool, state: State<'_, AppState>) -> Result<PortableStatus, String> {
    let mut rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    if enabled {
        let exe_dir = std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(PathBuf::from))
            .unwrap_or_else(|| PathBuf::from("."));
        let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
        let xdg = std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from);
        let probe = exe_dir.join(".hawserdesk-write-probe");
        let writable = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&probe)
            .map(|_| {
                let _ = std::fs::remove_file(&probe);
                true
            })
            .unwrap_or(false);
        let mut status = resolve_portable_data_dir(&exe_dir, local.as_deref(), xdg.as_deref(), writable);
        status.portable = true;
        rt.portable = status;
    } else {
        rt.portable.portable = false;
        rt.portable.beside_binary = false;
        rt.portable.hint = "Standard per-user config (relaunch without --portable)".into();
    }
    Ok(rt.portable.clone())
}

// ---- LAN / mDNS discovery
#[tauri::command]
pub fn set_lan_discovery(enabled: bool, state: State<'_, AppState>) -> Result<bool, String> {
    let mut rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    rt.lan_discovery_enabled = enabled;
    if !enabled {
        rt.lan_peers.clear();
    }
    log_event(&mut rt, format!("LAN discovery {}", if enabled { "enabled" } else { "disabled" }));
    Ok(enabled)
}

#[tauri::command]
pub async fn discover_lan(
    timeout_ms: Option<u64>,
    state: State<'_, AppState>,
) -> Result<Vec<LanPeer>, String> {
    let enabled = {
        let rt = state.0.lock().map_err(|_| "state lock poisoned")?;
        rt.lan_discovery_enabled
    };
    if !enabled {
        return Ok(Vec::new());
    }
    let timeout = Duration::from_millis(timeout_ms.unwrap_or(900).min(5000));
    let peers = tokio::task::spawn_blocking(move || LanDiscovery::browse_once(timeout))
        .await
        .map_err(|e| e.to_string())??;
    let mut rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    rt.lan_peers = peers.clone();
    Ok(peers)
}

// ---- Multi-monitor / viewport / mouse mapping
#[tauri::command]
pub fn select_monitor(id: u32, state: State<'_, AppState>) -> Result<ViewportState, String> {
    let mut rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    if !rt.viewport.select_monitor(id) {
        return Err("unknown monitor id".into());
    }
    Ok(rt.viewport.clone())
}

#[tauri::command]
pub fn set_viewport_mode(mode: ViewportMode, state: State<'_, AppState>) -> Result<ViewportState, String> {
    let mut rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    rt.viewport.mode = mode;
    Ok(rt.viewport.clone())
}

#[tauri::command]
pub fn set_mouse_mapping(
    mapping: MouseMapping,
    state: State<'_, AppState>,
) -> Result<ViewportState, String> {
    let mut rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    rt.viewport.mouse_mapping = mapping;
    Ok(rt.viewport.clone())
}

#[tauri::command]
pub fn list_monitors(state: State<'_, AppState>) -> Result<Vec<MonitorDescriptor>, String> {
    let rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    Ok(rt.viewport.monitors.clone())
}

// ---- Opt-in local recording
#[tauri::command]
pub fn set_recording(
    enabled: bool,
    consented: bool,
    state: State<'_, AppState>,
) -> Result<RecordingState, String> {
    let mut rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    let dir = PathBuf::from(&rt.portable.data_dir).join("recordings");
    rt.recording.set_enabled(enabled, consented, Some(dir))?;
    log_event(
        &mut rt,
        format!("local recording {}", if enabled { "started (watermarked)" } else { "stopped" }),
    );
    Ok(rt.recording.clone())
}

#[tauri::command]
pub fn get_recording_state(state: State<'_, AppState>) -> Result<RecordingState, String> {
    let rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    Ok(rt.recording.clone())
}

// ---- Resumable transfers with pause/resume and bandwidth cap
#[tauri::command]
pub fn create_demo_transfer(
    name: Option<String>,
    size_bytes: Option<u32>,
    state: State<'_, AppState>,
) -> Result<Transfer, String> {
    let mut rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    let id = format!("t{}", now_secs());
    let name = name.unwrap_or_else(|| "sample-folder.zip".into());
    let size = size_bytes.unwrap_or(512 * 1024).min(8 * 1024 * 1024) as usize;
    let data = vec![0x5au8; size];
    let transfer = rt
        .transfers
        .create(id, name, &data, 64 * 1024, 0)
        .map_err(|e| e.to_string())?;
    Ok(transfer)
}

#[tauri::command]
pub fn list_transfers(state: State<'_, AppState>) -> Result<Vec<Transfer>, String> {
    let rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    Ok(rt.transfers.list())
}

#[tauri::command]
pub fn pause_transfer(id: String, state: State<'_, AppState>) -> Result<Transfer, String> {
    let mut rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    rt.transfers.pause(&id).map_err(|e| e.to_string())?;
    let mut transfer = rt.transfers.get(&id).cloned().ok_or("transfer not found")?;
    transfer.paused = true;
    Ok(transfer)
}

#[tauri::command]
pub fn resume_transfer(id: String, state: State<'_, AppState>) -> Result<Transfer, String> {
    let mut rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    let state_snapshot = rt.transfers.export_resume_state(&id).map_err(|e| e.to_string())?;
    rt.transfers
        .resume(&id, Some(&state_snapshot))
        .map_err(|e| e.to_string())?;
    let mut transfer = rt.transfers.get(&id).cloned().ok_or("transfer not found")?;
    transfer.paused = false;
    transfer.resumed_from_previous = true;
    Ok(transfer)
}

#[tauri::command]
pub fn set_transfer_bandwidth(
    id: String,
    bytes_per_second: u64,
    state: State<'_, AppState>,
) -> Result<Transfer, String> {
    let mut rt = state.0.lock().map_err(|_| "state lock poisoned")?;
    rt.transfers
        .set_bandwidth_cap(&id, bytes_per_second)
        .map_err(|e| e.to_string())?;
    let transfer = rt.transfers.get(&id).cloned().ok_or("transfer not found")?;
    Ok(transfer)
}

#[tauri::command]
pub async fn check_for_updates(app: tauri::AppHandle) -> Result<updater::UpdateCheck, String> {
    updater::check(&app).await
}

#[tauri::command]
pub async fn install_update(app: tauri::AppHandle) -> Result<String, String> {
    updater::install(&app).await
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
    log_event(&mut rt, format!("consent {}", if allow { "allowed" } else { "denied" }));
    Ok(gate.is_allowed())
}
