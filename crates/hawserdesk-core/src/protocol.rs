// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
//! Shared JSON signaling envelope for HawserDesk `/ws`.
//! The server routes these messages and enforces limits; payloads inside
//! `Signal` are opaque to the server.

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const PROTOCOL_VERSION: &str = "1";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PeerRole {
    Host,
    Helper,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TurnConfig {
    pub urls: Vec<String>,
    pub username: String,
    pub credential: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RelayDoor {
    pub url: String,
    pub ticket: String,
    pub transport: String,
    pub realm: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct IceConfig {
    pub stun: Vec<String>,
    pub turn: Vec<TurnConfig>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ClientMessage {
    Hello {
        role: PeerRole,
        id: Option<String>,
        name: String,
        version: String,
    },
    Call {
        to: String,
        #[serde(default)]
        name: Option<String>,
    },
    Accept {
        sid: String,
    },
    Reject {
        sid: String,
        #[serde(default)]
        reason: Option<String>,
    },
    Signal {
        sid: String,
        payload: Value,
    },
    GetIce {
        #[serde(default)]
        sid: Option<String>,
    },
    Bye {
        sid: String,
        #[serde(default)]
        reason: Option<String>,
    },
    Ping {
        #[serde(default)]
        t: Option<u64>,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerMessage {
    Welcome {
        id: String,
        role: PeerRole,
        name: String,
        version: String,
        protocol: String,
    },
    Incoming {
        sid: String,
        from: String,
        name: String,
        version: String,
    },
    Ringing {
        sid: String,
        to: String,
        name: String,
    },
    Accepted {
        sid: String,
        peer: String,
        name: String,
    },
    Rejected {
        sid: String,
        reason: String,
    },
    Signal {
        sid: String,
        from: String,
        payload: Value,
    },
    Ice {
        #[serde(default)]
        sid: Option<String>,
        config: IceConfig,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        relay: Option<RelayDoor>,
    },
    Bye {
        sid: String,
        from: String,
        reason: String,
    },
    Pong {
        #[serde(default)]
        t: Option<u64>,
    },
    Error {
        code: String,
        message: String,
        #[serde(default)]
        sid: Option<String>,
    },
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn client_messages_use_type_tag() {
        let hello = ClientMessage::Hello {
            role: PeerRole::Host,
            id: Some("123456789".into()),
            name: "Studio PC".into(),
            version: "0.1.0".into(),
        };
        let v = serde_json::to_value(&hello).unwrap();
        assert_eq!(v["type"], "hello");
        assert_eq!(v["role"], "host");
        assert_eq!(v["id"], "123456789");

        let sig = ClientMessage::Signal {
            sid: "sess".into(),
            payload: json!({"kind": "cpace_share", "share": "abcd"}),
        };
        let v = serde_json::to_value(&sig).unwrap();
        assert_eq!(v["type"], "signal");
        assert_eq!(v["payload"]["kind"], "cpace_share");
    }

    #[test]
    fn server_messages_round_trip() {
        let msg = ServerMessage::Accepted {
            sid: "abc".into(),
            peer: "987654321".into(),
            name: "Helper".into(),
        };
        let text = serde_json::to_string(&msg).unwrap();
        let back: ServerMessage = serde_json::from_str(&text).unwrap();
        assert_eq!(msg, back);

        let ice = ServerMessage::Ice {
            sid: Some("abc".into()),
            config: IceConfig {
                stun: vec!["stun:stun.cloudflare.com:3478".into()],
                turn: vec![],
            },
            relay: Some(RelayDoor {
                url: "/relay".into(),
                ticket: "ticket".into(),
                transport: "tcp".into(),
                realm: "hawserdesk".into(),
            }),
        };
        let v = serde_json::to_value(&ice).unwrap();
        assert_eq!(v["type"], "ice");
        assert_eq!(v["config"]["stun"][0], "stun:stun.cloudflare.com:3478");
    }
}
