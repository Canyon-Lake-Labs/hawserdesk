// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
use hawserdesk_core::{generate_peer_id, CpaceHandshake, Role};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Permissions {
    pub view: bool,
    pub input: bool,
    pub clipboard: bool,
    pub files: bool,
    pub audio: bool,
}

impl Default for Permissions {
    fn default() -> Self {
        Self {
            view: true,
            input: false,
            clipboard: true,
            files: true,
            audio: false,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RecentPeer {
    pub id: String,
    pub name: String,
    pub last: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Bootstrap {
    pub server_url: String,
    pub peer_id: String,
    pub recent_peers: Vec<RecentPeer>,
    pub permissions: Permissions,
    pub version: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct HostSession {
    pub id: String,
    pub code: String,
    pub qr_uri: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct ConnectedSession {
    pub sid: String,
    pub peer_id: String,
    pub peer_name: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DiagnosticSnapshot {
    pub ice_path: String,
    pub rtt_ms: u32,
    pub fps: u32,
    pub frame_drops: u32,
    pub input_latency_ms: u32,
    pub relay_in_use: bool,
    pub candidates: u32,
    pub server_url: String,
}

pub struct ActiveSession {
    pub sid: String,
    pub peer_id: String,
    pub peer_name: String,
    pub handshake: CpaceHandshake,
}

pub struct RuntimeState {
    pub server_url: String,
    pub peer_id: String,
    pub permissions: Permissions,
    pub recent_peers: Vec<RecentPeer>,
    pub host: Option<HostSession>,
    pub active: Option<ActiveSession>,
    pub diagnostics: DiagnosticSnapshot,
}

impl RuntimeState {
    fn new() -> Self {
        let default_server = option_env!("HAWSERDESK_DEFAULT_SERVER")
            .unwrap_or("http://127.0.0.1:21114")
            .to_string();
        Self {
            server_url: default_server.clone(),
            peer_id: generate_peer_id(),
            permissions: Permissions::default(),
            recent_peers: Vec::new(),
            host: None,
            active: None,
            diagnostics: DiagnosticSnapshot {
                ice_path: "connecting".into(),
                rtt_ms: 0,
                fps: 0,
                frame_drops: 0,
                input_latency_ms: 0,
                relay_in_use: false,
                candidates: 0,
                server_url: default_server,
            },
        }
    }
}

pub struct AppState(pub Mutex<RuntimeState>);

impl AppState {
    pub fn new() -> Self {
        Self(Mutex::new(RuntimeState::new()))
    }
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}

/// Create an initiator CPace handshake for a helper connecting with a code.
pub fn initiator_handshake(code: &str, sid: [u8; 16]) -> Result<CpaceHandshake, String> {
    Ok(CpaceHandshake::new(code, sid, Role::Initiator))
}
