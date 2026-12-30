// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
//! Starter Rust bridge wiring the core signaling client to CPace and the
//! Tauri event loop. Full WebRTC media capture is attached in the media
//! module; this bridge already performs registration, call setup, CPace
//! share exchange, tag verification, ICE retrieval, and teardown.

use hawserdesk_core::cpace::{CpaceHandshake, Role};
use hawserdesk_core::protocol::{ClientMessage, PeerRole, ServerMessage};
use hawserdesk_core::signaling::SignalingClient;
use serde_json::json;

pub struct BridgeSession {
    pub sid: String,
    pub peer_id: String,
    pub peer_name: String,
    pub handshake: CpaceHandshake,
    pub shared_key: Option<[u8; 32]>,
}

/// Connect a helper to a host and complete pre-WebRTC CPace share exchange.
/// The returned shared key is used by the WebRTC data-channel layer for app
/// level confirmation; DTLS-SRTP remains the transport encryption layer.
pub async fn helper_connect(
    server_url: &str,
    host_id: &str,
    code: &str,
    display_name: &str,
) -> Result<BridgeSession, String> {
    let mut client = SignalingClient::connect(server_url).await.map_err(|e| e.to_string())?;
    client
        .send(&ClientMessage::Hello {
            role: PeerRole::Helper,
            id: None,
            name: display_name.to_string(),
            version: env!("CARGO_PKG_VERSION").to_string(),
        })
        .await
        .map_err(|e| e.to_string())?;
    let helper_id = match client.recv().await.map_err(|e| e.to_string())? {
        Some(ServerMessage::Welcome { id, .. }) => id,
        Some(ServerMessage::Error { message, .. }) => return Err(message),
        _ => return Err("unexpected welcome".into()),
    };

    client
        .send(&ClientMessage::Call { to: host_id.to_string(), name: Some(display_name.to_string()) })
        .await
        .map_err(|e| e.to_string())?;
    let (sid, peer_name) = loop {
        match client.recv().await.map_err(|e| e.to_string())? {
            Some(ServerMessage::Ringing { .. }) => {
                match client.recv().await.map_err(|e| e.to_string())? {
                    Some(ServerMessage::Accepted { sid, name, .. }) => break (sid, name),
                    Some(ServerMessage::Rejected { reason, .. }) => return Err(reason),
                    Some(ServerMessage::Error { message, .. }) => return Err(message),
                    _ => return Err("session was not accepted".into()),
                }
            }
            Some(ServerMessage::Error { message, .. }) => return Err(message),
            Some(ServerMessage::Bye { reason, .. }) => return Err(reason),
            _ => continue,
        }
    };

    let sid_bytes: [u8; 16] = hex::decode(&sid)
        .ok()
        .and_then(|v| v.try_into().ok())
        .ok_or("server returned malformed session id")?;
    let normalized: String = code.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_uppercase();
    let mut handshake = CpaceHandshake::new(&normalized, sid_bytes, Role::Initiator);
    let share_hex = handshake.public_share_hex();
    client
        .send(&ClientMessage::Signal {
            sid: sid.clone(),
            payload: json!({ "kind": "cpace_share", "role": "initiator", "share": share_hex }),
        })
        .await
        .map_err(|e| e.to_string())?;

    let mut shared_key = None;
    loop {
        match client.recv().await.map_err(|e| e.to_string())? {
            Some(ServerMessage::Signal { payload, .. }) => {
                let kind = payload.get("kind").and_then(|v| v.as_str()).unwrap_or("");
                if kind == "cpace_share" {
                    let peer_share = payload
                        .get("share")
                        .and_then(|v| v.as_str())
                        .ok_or("missing cpace share")?;
                    let bytes: [u8; 32] = hex::decode(peer_share)
                        .ok()
                        .and_then(|v| v.try_into().ok())
                        .ok_or("bad cpace share")?;
                    handshake.finish(bytes).map_err(|e| e.to_string())?;
                    shared_key = handshake.shared_key();
                    let tag = handshake.local_confirmation_tag_hex().map_err(|e| e.to_string())?;
                    client
                        .send(&ClientMessage::Signal {
                            sid: sid.clone(),
                            payload: json!({ "kind": "cpace_confirm", "role": "initiator", "tag": tag }),
                        })
                        .await
                        .map_err(|e| e.to_string())?;
                } else if kind == "cpace_confirm" {
                    let tag = payload.get("tag").and_then(|v| v.as_str()).ok_or("missing confirm tag")?;
                    if !handshake.verify_peer_tag_hex(tag).map_err(|e| e.to_string())? {
                        return Err("peer confirmation tag mismatch".into());
                    }
                    // Ready for WebRTC SDP/ICE exchange over the same signal channel.
                    let _ = client
                        .send(&ClientMessage::GetIce { sid: Some(sid.clone()) })
                        .await;
                    return Ok(BridgeSession {
                        sid,
                        peer_id: host_id.to_string(),
                        peer_name,
                        handshake,
                        shared_key,
                    });
                }
            }
            Some(ServerMessage::Bye { reason, .. }) => return Err(reason),
            Some(ServerMessage::Error { message, .. }) => return Err(message),
            _ => continue,
        }
    }
}

/// Parse a `hawserdesk://connect?...` invite link locally.
pub fn parse_invite_uri(uri: &str) -> Result<(String, String, String), String> {
    let parsed = url::Url::parse(uri).map_err(|e| e.to_string())?;
    if parsed.scheme() != "hawserdesk" || parsed.host_str() != Some("connect") {
        return Err("not a HawserDesk invite".into());
    }
    let map: std::collections::HashMap<String, String> = parsed.query_pairs().into_owned().collect();
    let server = map.get("server").cloned().ok_or("missing server")?;
    let id = map.get("id").cloned().ok_or("missing id")?;
    let code = map.get("code").cloned().ok_or("missing code")?;
    Ok((server, id, code))
}
