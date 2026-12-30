// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
use hawserdesk_core::{
    generate_peer_id, is_portable_requested, resolve_portable_data_dir, CpaceHandshake, LanPeer,
    MonitorDescriptor, PortableStatus, RecordingState, Role, TransferManager, ViewportState,
};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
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
            // Clipboard is off by default and must be explicitly enabled per session.
            clipboard: false,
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
    pub portable: PortableStatus,
    pub lan_discovery_enabled: bool,
    pub viewport: ViewportState,
    pub recording: RecordingState,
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
    pub ice_candidate_type: String,
    pub rtt_ms: u32,
    pub fps: u32,
    pub frame_drops: u32,
    pub input_latency_ms: u32,
    pub relay_in_use: bool,
    pub candidates: u32,
    pub coturn_reachable: bool,
    pub server_version: String,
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
    pub portable: PortableStatus,
    pub lan_discovery_enabled: bool,
    pub lan_peers: Vec<LanPeer>,
    pub viewport: ViewportState,
    pub recording: RecordingState,
    pub transfers: TransferManager,
    pub recent_logs: Vec<String>,
}

fn default_monitors() -> Vec<MonitorDescriptor> {
    vec![
        MonitorDescriptor {
            id: 1,
            name: "Primary display".into(),
            width: 1920,
            height: 1080,
            scale_factor: 1.0,
            primary: true,
        },
        MonitorDescriptor {
            id: 2,
            name: "Secondary display".into(),
            width: 2560,
            height: 1440,
            scale_factor: 1.0,
            primary: false,
        },
    ]
}

fn detect_portable() -> PortableStatus {
    let args: Vec<String> = std::env::args().collect();
    let env_flag = std::env::var("HAWSERDESK_PORTABLE").ok();
    let requested = is_portable_requested(&args, env_flag.as_deref());
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(PathBuf::from))
        .unwrap_or_else(|| PathBuf::from("."));
    let local_app_data = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    let xdg_config = std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from);
    let mut status = if requested {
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
        resolve_portable_data_dir(
            &exe_dir,
            local_app_data.as_deref(),
            xdg_config.as_deref(),
            writable,
        )
    } else {
        let dir = local_app_data
            .or(xdg_config)
            .unwrap_or_else(|| exe_dir.clone())
            .join("HawserDesk");
        PortableStatus {
            portable: false,
            data_dir: dir.to_string_lossy().to_string(),
            beside_binary: false,
            hint: "Standard per-user config (pass --portable for portable mode)".into(),
        }
    };
    status.portable = requested;
    status
}

impl RuntimeState {
    fn new() -> Self {
        let default_server = option_env!("HAWSERDESK_DEFAULT_SERVER")
            .unwrap_or("https://hawserdesk-api.canyonlakelabs.com")
            .to_string();
        let portable = detect_portable();
        Self {
            server_url: default_server.clone(),
            peer_id: generate_peer_id(),
            permissions: Permissions::default(),
            recent_peers: Vec::new(),
            host: None,
            active: None,
            diagnostics: DiagnosticSnapshot {
                ice_path: "connecting".into(),
                ice_candidate_type: "host".into(),
                rtt_ms: 0,
                fps: 0,
                frame_drops: 0,
                input_latency_ms: 0,
                relay_in_use: false,
                candidates: 0,
                coturn_reachable: false,
                server_version: "unknown".into(),
                server_url: default_server,
            },
            portable,
            lan_discovery_enabled: false,
            lan_peers: Vec::new(),
            viewport: ViewportState::new(default_monitors()),
            recording: RecordingState::default(),
            transfers: TransferManager::new(),
            recent_logs: Vec::new(),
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
