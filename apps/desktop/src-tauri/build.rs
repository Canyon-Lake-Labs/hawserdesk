// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
fn main() {
    #[cfg(windows)]
    {
        let mut res = winresource::WindowsResource::new();
        res.set_manifest_file("windows/hawserdesk.manifest");
        res.set("ProductName", "HawserDesk");
        res.set("FileDescription", "HawserDesk encrypted remote help");
        res.set("CompanyName", "Canyon Lake Labs");
        res.set("LegalCopyright", "Copyright (c) 2026 Canyon Lake Labs");
        res.compile().expect("failed to embed HawserDesk Windows manifest");
    }
    tauri_build::build()
}
