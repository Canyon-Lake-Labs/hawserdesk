// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
//! Portable mode resolution and no-UAC data directory policy.

use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PortableStatus {
    pub portable: bool,
    pub data_dir: String,
    pub beside_binary: bool,
    pub hint: String,
}

pub fn is_portable_requested(args: &[String], env_portable: Option<&str>) -> bool {
    args.iter().any(|a| a == "--portable")
        || matches!(env_portable.map(|v| v.trim().to_ascii_lowercase()), Some(ref v) if v == "1" || v == "true" || v == "yes")
}

/// Resolve where portable config/peers live: beside the executable if writable,
/// otherwise fall back to `%LocalAppData%\HawserDesk` (Windows) or XDG config.
pub fn resolve_portable_data_dir(
    exe_dir: &Path,
    local_app_data: Option<&Path>,
    xdg_config_home: Option<&Path>,
    can_write_beside_exe: bool,
) -> PortableStatus {
    if can_write_beside_exe {
        return PortableStatus {
            portable: true,
            data_dir: exe_dir.join("HawserDesk-data").to_string_lossy().to_string(),
            beside_binary: true,
            hint: "Portable data stored beside hawserdesk.exe".into(),
        };
    }
    let dir = if let Some(base) = local_app_data {
        base.join("HawserDesk")
    } else if let Some(base) = xdg_config_home {
        base.join("hawserdesk")
    } else {
        exe_dir.join("HawserDesk-data")
    };
    PortableStatus {
        portable: true,
        data_dir: dir.to_string_lossy().to_string(),
        beside_binary: false,
        hint: "EXE directory is read-only; using per-user app data".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn portable_flag_detection_and_fallback() {
        assert!(is_portable_requested(&["app".into(), "--portable".into()], None));
        assert!(is_portable_requested(&[], Some("1")));
        assert!(!is_portable_requested(&[], None));
        let s = resolve_portable_data_dir(
            Path::new("/opt/hawserdesk"),
            Some(Path::new("/home/u/AppData/Local")),
            Some(Path::new("/home/u/.config")),
            false,
        );
        assert!(s.portable);
        assert!(!s.beside_binary);
        assert_eq!(s.data_dir, "/home/u/AppData/Local/HawserDesk");
        let s2 = resolve_portable_data_dir(Path::new("D:/HawserDesk"), None, None, true);
        assert!(s2.beside_binary);
        assert!(s2.data_dir.contains("HawserDesk-data"));
    }
}
