// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
//! Host-side mouse/keyboard injection. Nothing is injected unless the host
//! UI has called `input_start`; `input_stop` (or the kill hotkey) releases
//! everything held and drops the backend.
//!
//! All of this runs on the main thread (synchronous commands), which macOS
//! requires and which avoids needing `Enigo: Send`.

#[cfg(not(windows))]
use enigo::Coordinate;
use enigo::{Axis, Button, Direction, Enigo, Key, Keyboard, Mouse, Settings};
use serde::{Deserialize, Serialize};
use std::cell::RefCell;

#[derive(Debug, Deserialize)]
#[serde(tag = "k", rename_all = "lowercase")]
pub enum InputEvent {
    /// Position as a fraction (0..=1) of the shared screen.
    Move { x: f64, y: f64 },
    Button { b: u8, down: bool },
    Wheel { dx: i32, dy: i32 },
    /// A DOM `KeyboardEvent.key` value.
    Key { key: String, down: bool },
    /// Type a string as keystrokes (for fields that refuse paste).
    Text { text: String },
}

/// One monitor, in the coordinate space the pointer is positioned in.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct Screen {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

struct Control {
    enigo: Enigo,
    screen: Screen,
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
}/// Monitors in the order the OS reports them.
#[tauri::command]
pub fn list_screens(app: tauri::AppHandle) -> Result<Vec<Screen>, String> {
    let monitors = app.available_monitors().map_err(|e| e.to_string())?;
    Ok(monitors
        .iter()
        .map(|m| {
            // macOS positions the pointer in points, the others in pixels.
            let scale = if cfg!(target_os = "macos") { m.scale_factor() } else { 1.0 };
            let (p, s) = (m.position(), m.size());
            Screen {
                x: (f64::from(p.x) / scale).round() as i32,
                y: (f64::from(p.y) / scale).round() as i32,
                width: (f64::from(s.width) / scale).round() as i32,
                height: (f64::from(s.height) / scale).round() as i32,
            }
        })
        .collect())
}

/// Enable injection on one monitor (an index into `list_screens`).
#[tauri::command]
pub fn input_start(app: tauri::AppHandle, screen: usize) -> Result<(), String> {
    let screen = *list_screens(app)?.get(screen).ok_or("that screen no longer exists")?;
    let enigo = Enigo::new(&Settings::default()).map_err(|e| format!("Cannot control this computer: {e}"))?;
    CONTROL.with(|c| *c.borrow_mut() = Some(Control { enigo, screen, keys: Vec::new(), buttons: Vec::new() }));
    Ok(())
}

// enigo's absolute move on Windows only reaches the primary monitor.
#[cfg(windows)]
fn place_pointer(_enigo: &mut Enigo, x: i32, y: i32) -> Result<(), String> {
    // SAFETY: SetCursorPos takes two integers and has no memory preconditions.
    if unsafe { windows_sys::Win32::UI::WindowsAndMessaging::SetCursorPos(x, y) } == 0 {
        return Err("could not move the pointer".into());
    }
    Ok(())
}

#[cfg(not(windows))]
fn place_pointer(enigo: &mut Enigo, x: i32, y: i32) -> Result<(), String> {
    enigo.move_mouse(x, y, Coordinate::Abs).map_err(|e| e.to_string())
}

/// Lock the desktop, used when the host asked for it at session end.
#[tauri::command]
pub fn lock_screen() -> Result<(), String> {
    let (program, args): (&str, &[&str]) = if cfg!(windows) {
        ("rundll32.exe", &["user32.dll,LockWorkStation"])
    } else if cfg!(target_os = "macos") {
        ("pmset", &["displaysleepnow"])
    } else {
        ("loginctl", &["lock-session"])
    };
    std::process::Command::new(program).args(args).spawn().map(|_| ()).map_err(|e| e.to_string())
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
                let s = control.screen;
                let px = s.x + (x.clamp(0.0, 1.0) * f64::from(s.width - 1)).round() as i32;
                let py = s.y + (y.clamp(0.0, 1.0) * f64::from(s.height - 1)).round() as i32;
                return place_pointer(&mut control.enigo, px, py);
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
            InputEvent::Text { text } => {
                let text: String = text.chars().filter(|c| !c.is_control() || matches!(c, '\n' | '\t')).take(5000).collect();
                control.enigo.text(&text)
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
