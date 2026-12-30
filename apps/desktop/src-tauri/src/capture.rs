// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
//! Host-side capture boundary. Platform capture implementations live behind
//! this module and are only started after explicit host consent.

use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MonitorInfo {
    pub id: u32,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub primary: bool,
    pub scale_factor: f32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CaptureConfig {
    pub monitor_id: u32,
    pub max_width: u32,
    pub max_fps: u32,
    pub include_audio: bool,
    pub show_yellow_border: bool,
}

impl Default for CaptureConfig {
    fn default() -> Self {
        Self {
            monitor_id: 1,
            max_width: 1920,
            max_fps: 60,
            include_audio: false,
            show_yellow_border: true,
        }
    }
}

/// Capability token proving the host explicitly allowed viewing.
#[derive(Clone)]
pub struct CapturePermit {
    active: Arc<AtomicBool>,
}

impl CapturePermit {
    pub fn new(consented: bool) -> Self {
        Self { active: Arc::new(AtomicBool::new(consented)) }
    }

    pub fn is_active(&self) -> bool {
        self.active.load(Ordering::SeqCst)
    }

    pub fn revoke(&self) {
        self.active.store(false, Ordering::SeqCst);
    }
}

/// Platform capture backend contract (Windows DXGI/WGC, Linux PipeWire/X11).
pub trait ScreenCaptureBackend: Send + Sync {
    fn list_monitors(&self) -> Result<Vec<MonitorInfo>, String>;
    fn start(&mut self, config: &CaptureConfig, permit: &CapturePermit) -> Result<(), String>;
    fn stop(&mut self) -> Result<(), String>;
}

/// Safe starter backend used until a platform driver is attached.
pub struct PlaceholderCapture {
    running: bool,
}

impl Default for PlaceholderCapture {
    fn default() -> Self {
        Self { running: false }
    }
}

impl ScreenCaptureBackend for PlaceholderCapture {
    fn list_monitors(&self) -> Result<Vec<MonitorInfo>, String> {
        Ok(vec![MonitorInfo {
            id: 1,
            name: "Primary display".into(),
            width: 1920,
            height: 1080,
            primary: true,
            scale_factor: 1.0,
        }])
    }

    fn start(&mut self, config: &CaptureConfig, permit: &CapturePermit) -> Result<(), String> {
        if !permit.is_active() {
            return Err("capture requires explicit host consent".into());
        }
        if !config.show_yellow_border {
            return Err("capture border cannot be disabled".into());
        }
        self.running = true;
        Ok(())
    }

    fn stop(&mut self) -> Result<(), String> {
        self.running = false;
        Ok(())
    }
}

/// Always-on yellow border state is enforced separately from capture frame
/// delivery so a paused stream still shows the host that capture is armed.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct BorderState {
    pub visible: bool,
    pub monitor_id: u32,
    pub peer_label: String,
}

impl BorderState {
    pub fn for_session(monitor_id: u32, peer_label: impl Into<String>) -> Self {
        Self { visible: true, monitor_id, peer_label: peer_label.into() }
    }
}
