// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
//! Opt-in local session recording policy. Off by default; every session must
//! show an explicit local-recording indicator while capture is running.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RecordingState {
    pub enabled: bool,
    pub consented: bool,
    pub encrypted_at_rest: bool,
    pub watermarked: bool,
    pub watermark_text: String,
    pub consent_indicator: String,
    pub output_path: Option<String>,
}

impl Default for RecordingState {
    fn default() -> Self {
        Self {
            enabled: false,
            consented: false,
            encrypted_at_rest: false,
            watermarked: true,
            watermark_text: "HawserDesk LOCAL RECORDING · CONSENTED SESSION".into(),
            consent_indicator: "Local recording is off".into(),
            output_path: None,
        }
    }
}

impl RecordingState {
    pub fn set_enabled(&mut self, enabled: bool, consented: bool, output_dir: Option<PathBuf>) -> Result<(), String> {
        if enabled && !consented {
            return Err("local recording requires explicit consent".into());
        }
        self.enabled = enabled;
        self.consented = consented;
        if enabled {
            let dir = output_dir.unwrap_or_else(|| PathBuf::from("recordings"));
            self.output_path = Some(dir.join("session.hdrec").to_string_lossy().to_string());
            self.consent_indicator = "REC · LOCAL · WATERMARKED · CONSENTED".into();
        } else {
            self.output_path = None;
            self.consent_indicator = "Local recording is off".into();
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recording_is_off_by_default_and_requires_consent() {
        let mut r = RecordingState::default();
        assert!(!r.enabled);
        assert!(r.set_enabled(true, false, None).is_err());
        r.set_enabled(true, true, Some(PathBuf::from("/tmp"))).unwrap();
        assert!(r.enabled);
        assert!(r.watermarked);
        assert!(r.consent_indicator.contains("REC"));
        r.set_enabled(false, false, None).unwrap();
        assert!(!r.enabled);
    }
}
