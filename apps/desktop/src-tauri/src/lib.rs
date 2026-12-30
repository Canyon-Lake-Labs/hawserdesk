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
            commands::install_update,
            commands::answer_consent,
            commands::export_diagnostics_bundle,
            commands::get_portable_status,
            commands::set_portable_mode,
            commands::set_lan_discovery,
            commands::discover_lan,
            commands::select_monitor,
            commands::set_viewport_mode,
            commands::set_mouse_mapping,
            commands::list_monitors,
            commands::set_recording,
            commands::get_recording_state,
            commands::create_demo_transfer,
            commands::list_transfers,
            commands::pause_transfer,
            commands::resume_transfer,
            commands::set_transfer_bandwidth,
        ])
        .run(tauri::generate_context!())
        .expect("error while running HawserDesk");
}
