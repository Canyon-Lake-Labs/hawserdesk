// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
//! Host-side input driver boundary. Every event must pass the permission and
//! consent gate before reaching a platform backend.

use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum InputEventKind {
    KeyDown,
    KeyUp,
    PointerMove,
    PointerButton,
    Wheel,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct InputEvent {
    pub kind: InputEventKind,
    pub code: u32,
    pub x: f64,
    pub y: f64,
    pub value: f64,
}

#[derive(Clone)]
pub struct InputPermit {
    input_allowed: Arc<AtomicBool>,
    session_active: Arc<AtomicBool>,
}

impl InputPermit {
    pub fn new(session_active: bool, input_allowed: bool) -> Self {
        Self {
            input_allowed: Arc::new(AtomicBool::new(input_allowed)),
            session_active: Arc::new(AtomicBool::new(session_active)),
        }
    }

    pub fn set_input_allowed(&self, allowed: bool) {
        self.input_allowed.store(allowed, Ordering::SeqCst);
    }

    pub fn end_session(&self) {
        self.session_active.store(false, Ordering::SeqCst);
        self.input_allowed.store(false, Ordering::SeqCst);
    }

    pub fn accepts(&self) -> bool {
        self.session_active.load(Ordering::SeqCst) && self.input_allowed.load(Ordering::SeqCst)
    }
}

pub trait InputBackend: Send + Sync {
    fn inject(&self, event: &InputEvent) -> Result<(), String>;
}

pub struct DisabledInput;

impl InputBackend for DisabledInput {
    fn inject(&self, _event: &InputEvent) -> Result<(), String> {
        Err("no platform input backend attached".into())
    }
}

/// Single entry point used by the WebRTC data-channel handler.
pub fn dispatch_input(
    backend: &dyn InputBackend,
    permit: &InputPermit,
    event: &InputEvent,
) -> Result<(), String> {
    if !permit.accepts() {
        return Err("input is locked by host permissions".into());
    }
    backend.inject(event)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Recording;
    impl InputBackend for Recording {
        fn inject(&self, _event: &InputEvent) -> Result<(), String> {
            Ok(())
        }
    }

    #[test]
    fn input_is_refused_until_allowed() {
        let permit = InputPermit::new(true, false);
        let ev = InputEvent { kind: InputEventKind::PointerMove, code: 0, x: 1.0, y: 2.0, value: 0.0 };
        assert!(dispatch_input(&Recording, &permit, &ev).is_err());
        permit.set_input_allowed(true);
        assert!(dispatch_input(&Recording, &permit, &ev).is_ok());
        permit.end_session();
        assert!(dispatch_input(&Recording, &permit, &ev).is_err());
    }
}
