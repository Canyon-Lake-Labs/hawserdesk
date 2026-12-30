// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
mod capture;
mod commands;
mod input;
mod security;
mod signaling_bridge;
mod state;
mod updater;

use state::AppState;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::new())
        .invoke_handler(tauri::generate_handler![
            commands::get_bootstrap,
            commands::set_server_url,
            commands::create_host_session,
            commands::connect_to_peer,
            commands::update_permissions,
            commands::disconnect_session,
            commands::send_chat_message,
            commands::get_diagnostics,
            commands::export_config,
            commands::check_for_updates,
            commands::answer_consent,
        ])
        .run(tauri::generate_context!())
        .expect("error while running HawserDesk");
}
