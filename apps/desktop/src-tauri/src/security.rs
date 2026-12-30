// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
//! Consent-first session policy and emergency disconnect state.

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ConsentState {
    Pending,
    Allowed,
    Denied,
    Ended,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ConsentRequest {
    IncomingControl,
}

#[derive(Clone, Debug)]
pub struct ConsentGate {
    sid: String,
    state: ConsentState,
}

impl ConsentGate {
    pub fn new(sid: impl Into<String>) -> Self {
        Self { sid: sid.into(), state: ConsentState::Pending }
    }

    pub fn sid(&self) -> &str {
        &self.sid
    }

    pub fn state(&self) -> ConsentState {
        self.state
    }

    pub fn respond(&mut self, _request: ConsentRequest, allow: bool) {
        self.state = if allow { ConsentState::Allowed } else { ConsentState::Denied };
    }

    pub fn is_allowed(&self) -> bool {
        self.state == ConsentState::Allowed
    }

    pub fn end(&mut self) {
        self.state = ConsentState::Ended;
    }

    /// Policy check used by capability modules before starting capture/input.
    pub fn require_allowed(&self) -> Result<(), &'static str> {
        if self.state == ConsentState::Allowed {
            Ok(())
        } else {
            Err("host has not allowed this session")
        }
    }
}

/// Global emergency disconnect shortcut: Ctrl + Alt + Shift + Q.
pub const EMERGENCY_SHORTCUT: &str = "Ctrl+Alt+Shift+Q";

/// Session bar metadata shown whenever capture or control is active.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SessionBarState {
    pub visible: bool,
    pub peer_name: String,
    pub relayed: bool,
    pub can_pause: bool,
    pub can_disconnect: bool,
}

impl SessionBarState {
    pub fn active(peer_name: impl Into<String>, relayed: bool) -> Self {
        Self {
            visible: true,
            peer_name: peer_name.into(),
            relayed,
            can_pause: true,
            can_disconnect: true,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn consent_defaults_to_pending_and_can_be_denied() {
        let mut gate = ConsentGate::new("sid-1");
        assert!(!gate.is_allowed());
        assert!(gate.require_allowed().is_err());
        gate.respond(ConsentRequest::IncomingControl, false);
        assert_eq!(gate.state(), ConsentState::Denied);
        gate.respond(ConsentRequest::IncomingControl, true);
        assert!(gate.is_allowed());
        gate.end();
        assert!(!gate.is_allowed());
    }
}
