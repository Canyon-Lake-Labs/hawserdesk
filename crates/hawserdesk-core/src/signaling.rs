// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
//! Async WebSocket client bridge for the HawserDesk rendezvous server.

use crate::protocol::{ClientMessage, ServerMessage};
use futures_util::{SinkExt, StreamExt};
use thiserror::Error;
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{connect_async, MaybeTlsStream, WebSocketStream};
use url::Url;

#[derive(Debug, Error)]
pub enum SignalingError {
    #[error("invalid server URL: {0}")]
    InvalidUrl(String),
    #[error("websocket transport error: {0}")]
    Transport(String),
    #[error("serialization error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("server sent a non-text message")]
    UnexpectedMessage,
}

pub type SignalingSocket = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// Convert `http(s)://host:port` or `ws(s)://host:port` into the `/ws` URL.
pub fn ws_url_from_server(server: &str) -> Result<String, SignalingError> {
    let trimmed = server.trim().trim_end_matches('/');
    let mut url = Url::parse(trimmed).map_err(|e| SignalingError::InvalidUrl(e.to_string()))?;
    let scheme = match url.scheme() {
        "http" | "ws" => "ws",
        "https" | "wss" => "wss",
        other => return Err(SignalingError::InvalidUrl(format!("unsupported scheme {other}"))),
    };
    url.set_scheme(scheme)
        .map_err(|_| SignalingError::InvalidUrl("could not set websocket scheme".into()))?;
    if url.path().trim_end_matches('/').is_empty() {
        url.set_path("/ws");
    } else if !url.path().ends_with("/ws") {
        let path = format!("{}/ws", url.path().trim_end_matches('/'));
        url.set_path(&path);
    }
    Ok(url.to_string())
}

pub struct SignalingClient {
    socket: SignalingSocket,
    endpoint: String,
}

impl SignalingClient {
    pub async fn connect(server: &str) -> Result<Self, SignalingError> {
        let endpoint = ws_url_from_server(server)?;
        let (socket, _) = connect_async(&endpoint)
            .await
            .map_err(|e| SignalingError::Transport(e.to_string()))?;
        Ok(Self { socket, endpoint })
    }

    pub fn endpoint(&self) -> &str {
        &self.endpoint
    }

    pub async fn send(&mut self, message: &ClientMessage) -> Result<(), SignalingError> {
        let text = serde_json::to_string(message)?;
        self.socket
            .send(Message::Text(text.into()))
            .await
            .map_err(|e| SignalingError::Transport(e.to_string()))
    }

    pub async fn recv(&mut self) -> Result<Option<ServerMessage>, SignalingError> {
        loop {
            match self.socket.next().await {
                None => return Ok(None),
                Some(Err(e)) => return Err(SignalingError::Transport(e.to_string())),
                Some(Ok(Message::Text(text))) => {
                    let msg: ServerMessage = serde_json::from_str(text.as_str())?;
                    return Ok(Some(msg));
                }
                Some(Ok(Message::Ping(payload))) => {
                    self.socket
                        .send(Message::Pong(payload))
                        .await
                        .map_err(|e| SignalingError::Transport(e.to_string()))?;
                }
                Some(Ok(Message::Pong(_))) => continue,
                Some(Ok(Message::Close(_))) => return Ok(None),
                Some(Ok(Message::Binary(_))) => return Err(SignalingError::UnexpectedMessage),
                Some(Ok(_)) => continue,
            }
        }
    }

    pub async fn close(&mut self) -> Result<(), SignalingError> {
        self.socket
            .close(None)
            .await
            .map_err(|e| SignalingError::Transport(e.to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_server_urls_to_ws_endpoint() {
        assert_eq!(
            ws_url_from_server("http://127.0.0.1:21114").unwrap(),
            "ws://127.0.0.1:21114/ws"
        );
        assert_eq!(
            ws_url_from_server("https://rd.example.com/").unwrap(),
            "wss://rd.example.com/ws"
        );
        assert_eq!(
            ws_url_from_server("wss://rd.example.com/ws").unwrap(),
            "wss://rd.example.com/ws"
        );
        assert!(ws_url_from_server("ftp://example.com").is_err());
    }
}
