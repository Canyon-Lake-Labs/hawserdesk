// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
//! HawserDesk core: CPace handshake, short-code helpers, signaling protocol,
//! and a small async WebSocket client bridge used by the Tauri backend.

pub mod codes;
pub mod cpace;
pub mod protocol;
pub mod signaling;

pub use codes::{generate_code, generate_peer_id, normalize_code, validate_code};
pub use cpace::{CpaceError, CpaceHandshake, Role, CPACE_DOMAIN};
pub use protocol::{
    ClientMessage, IceConfig, PeerRole, RelayDoor, ServerMessage, TurnConfig, PROTOCOL_VERSION,
};
pub use signaling::{ws_url_from_server, SignalingClient, SignalingError};
