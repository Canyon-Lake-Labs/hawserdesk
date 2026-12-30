// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
//! Host-side mouse/keyboard injection. Nothing is injected unless the host
//! UI has called `input_start`; `input_stop` (or the kill hotkey) releases
//! everything held and drops the backend.
//!
//! All of this runs on the main thread (synchronous commands), which macOS
//! requires and which avoids needing `Enigo: Send`.

use enigo::{Axis, Button, Coordinate, Direction, Enigo, Key, Keyboard, Mouse, Settings};
use serde::Deserialize;
use std::cell::RefCell;

#[derive(Debug, Deserialize)]
#[serde(tag = "k", rename_all = "lowercase")]
pub enum InputEvent {
    /// Position as a fraction (0..=1) of the primary screen.
    Move { x: f64, y: f64 },
    Button { b: u8, down: bool },
    Wheel { dx: i32, dy: i32 },
    /// A DOM `KeyboardEvent.key` value.
    Key { key: String, down: bool },
}

struct Control {
    enigo: Enigo,
    keys: Vec<Key>,
    buttons: Vec<Button>,
}

impl Drop for Control {
    fn drop(&mut self) {
        for key in self.keys.drain(..) {
            let _ = self.enigo.key(key, Direction::Release);
        }
        for button in self.buttons.drain(..) {
            let _ = self.enigo.button(button, Direction::Release);
        }
    }
}

thread_local! {
    static CONTROL: RefCell<Option<Control>> = const { RefCell::new(None) };
}

fn direction(down: bool) -> Direction {
    if down { Direction::Press } else { Direction::Release }
}

fn map_key(name: &str) -> Option<Key> {
    Some(match name {
        "Enter" => Key::Return,
        "Tab" => Key::Tab,
        "Backspace" => Key::Backspace,
        "Delete" => Key::Delete,
        "Escape" => Key::Escape,
        " " => Key::Space,
        "Shift" => Key::Shift,
        "Control" => Key::Control,
        "Alt" => Key::Alt,
        "Meta" => Key::Meta,
        "CapsLock" => Key::CapsLock,
        "ArrowUp" => Key::UpArrow,
        "ArrowDown" => Key::DownArrow,
        "ArrowLeft" => Key::LeftArrow,
        "ArrowRight" => Key::RightArrow,
        "Home" => Key::Home,
        "End" => Key::End,
        "PageUp" => Key::PageUp,
        "PageDown" => Key::PageDown,
        "F1" => Key::F1,
        "F2" => Key::F2,
        "F3" => Key::F3,
        "F4" => Key::F4,
        "F5" => Key::F5,
        "F6" => Key::F6,
        "F7" => Key::F7,
        "F8" => Key::F8,
        "F9" => Key::F9,
        "F10" => Key::F10,
        "F11" => Key::F11,
        "F12" => Key::F12,
        other => {
            let mut chars = other.chars();
            let c = chars.next()?;
            if chars.next().is_some() || c.is_control() {
                return None;
            }
            // Shift is forwarded separately, so press the base letter.
            Key::Unicode(c.to_lowercase().next().unwrap_or(c))
        }
    })
}

/// Enable injection. Returns the primary screen size.
#[tauri::command]
pub fn input_start() -> Result<(i32, i32), String> {
    let enigo = Enigo::new(&Settings::default()).map_err(|e| format!("Cannot control this computer: {e}"))?;
    let size = enigo.main_display().map_err(|e| e.to_string())?;
    CONTROL.with(|c| *c.borrow_mut() = Some(Control { enigo, keys: Vec::new(), buttons: Vec::new() }));
    Ok(size)
}

#[tauri::command]
pub fn input_stop() {
    CONTROL.with(|c| c.borrow_mut().take());
}

#[tauri::command]
pub fn input_event(event: InputEvent) -> Result<(), String> {
    CONTROL.with(|c| {
        let mut slot = c.borrow_mut();
        let control = slot.as_mut().ok_or("remote control is off")?;
        let result = match event {
            InputEvent::Move { x, y } => {
                let (w, h) = control.enigo.main_display().map_err(|e| e.to_string())?;
                let px = (x.clamp(0.0, 1.0) * f64::from(w - 1)).round() as i32;
                let py = (y.clamp(0.0, 1.0) * f64::from(h - 1)).round() as i32;
                control.enigo.move_mouse(px, py, Coordinate::Abs)
            }
            InputEvent::Button { b, down } => {
                let button = match b {
                    0 => Button::Left,
                    1 => Button::Middle,
                    2 => Button::Right,
                    _ => return Ok(()),
                };
                control.buttons.retain(|held| *held != button);
                if down {
                    control.buttons.push(button);
                }
                control.enigo.button(button, direction(down))
            }
            InputEvent::Wheel { dx, dy } => {
                if dy != 0 {
                    control.enigo.scroll(dy.clamp(-10, 10), Axis::Vertical).map_err(|e| e.to_string())?;
                }
                if dx != 0 {
                    control.enigo.scroll(dx.clamp(-10, 10), Axis::Horizontal).map_err(|e| e.to_string())?;
                }
                Ok(())
            }
            InputEvent::Key { key, down } => {
                let Some(key) = map_key(&key) else { return Ok(()) };
                control.keys.retain(|held| *held != key);
                if down {
                    control.keys.push(key);
                }
                control.enigo.key(key, direction(down))
            }
        };
        result.map_err(|e| e.to_string())
    })
}
