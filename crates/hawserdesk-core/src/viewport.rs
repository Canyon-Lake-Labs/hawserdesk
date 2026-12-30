// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
//! Multi-monitor, viewport scaling, and mouse mapping models.

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ViewportMode {
    Fit,
    OneToOne,
    Scaled,
}

impl Default for ViewportMode {
    fn default() -> Self {
        Self::Fit
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MouseMapping {
    Absolute,
    Relative,
}

impl Default for MouseMapping {
    fn default() -> Self {
        Self::Absolute
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MonitorDescriptor {
    pub id: u32,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f32,
    pub primary: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ViewportState {
    pub selected_monitor: u32,
    pub monitors: Vec<MonitorDescriptor>,
    pub mode: ViewportMode,
    pub mouse_mapping: MouseMapping,
    pub scale: f32,
}

impl ViewportState {
    pub fn new(monitors: Vec<MonitorDescriptor>) -> Self {
        let selected = monitors.iter().find(|m| m.primary).map(|m| m.id).unwrap_or(1);
        Self {
            selected_monitor: selected,
            monitors,
            mode: ViewportMode::Fit,
            mouse_mapping: MouseMapping::Absolute,
            scale: 1.0,
        }
    }

    pub fn select_monitor(&mut self, id: u32) -> bool {
        if self.monitors.iter().any(|m| m.id == id) {
            self.selected_monitor = id;
            true
        } else {
            false
        }
    }

    /// Convert remote normalized coordinates into local normalized coordinates.
    /// Relative mapping is useful for games and pointer-locked/sandboxed apps.
    pub fn map_pointer(&self, nx: f64, ny: f64, dx: f64, dy: f64) -> (f64, f64) {
        match self.mouse_mapping {
            MouseMapping::Absolute => (nx.clamp(0.0, 1.0), ny.clamp(0.0, 1.0)),
            MouseMapping::Relative => (dx, dy),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn monitor_selection_and_pointer_mapping() {
        let mut vp = ViewportState::new(vec![
            MonitorDescriptor { id: 1, name: "Primary".into(), width: 1920, height: 1080, scale_factor: 1.5, primary: true },
            MonitorDescriptor { id: 2, name: "Secondary".into(), width: 2560, height: 1440, scale_factor: 1.0, primary: false },
        ]);
        assert_eq!(vp.selected_monitor, 1);
        assert!(vp.select_monitor(2));
        assert!(!vp.select_monitor(99));
        assert_eq!(vp.map_pointer(0.5, 0.4, 3.0, -2.0), (0.5, 0.4));
        vp.mouse_mapping = MouseMapping::Relative;
        assert_eq!(vp.map_pointer(0.5, 0.4, 3.0, -2.0), (3.0, -2.0));
    }
}
