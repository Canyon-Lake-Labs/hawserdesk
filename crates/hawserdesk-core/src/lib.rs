// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
//! HawserDesk core: CPace handshake, short-code helpers, signaling protocol,
//! and a small async WebSocket client bridge used by the Tauri backend.

pub mod codes;
pub mod cpace;
pub mod diagnostics;
pub mod lan;
pub mod portable;
pub mod protocol;
pub mod recording;
pub mod signaling;
pub mod transfer;
pub mod viewport;

pub use codes::{generate_code, generate_peer_id, normalize_code, validate_code};
pub use cpace::{CpaceError, CpaceHandshake, Role, CPACE_DOMAIN};
pub use protocol::{
    ClientMessage, IceConfig, PeerRole, RelayDoor, ServerMessage, TurnConfig, PROTOCOL_VERSION,
};
pub use diagnostics::{build_bundle, redact_url, scrub_secrets, DiagnosticsBundle, DiagnosticsInput};
pub use lan::{LanDiscovery, LanPeer, SERVICE_TYPE};
pub use portable::{is_portable_requested, resolve_portable_data_dir, PortableStatus};
pub use recording::RecordingState;
pub use signaling::{ws_url_from_server, SignalingClient, SignalingError};
pub use transfer::{ChunkMeta, ResumeState, Transfer, TransferError, TransferManager};
pub use viewport::{MonitorDescriptor, MouseMapping, ViewportMode, ViewportState};
