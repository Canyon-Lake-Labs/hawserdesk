// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
//! HawserDesk headless CLI: verify pairing codes, test signaling connectivity,
//! inspect `/api/config` / RCP-NET metadata, and validate a TURN relay ticket.

use hawserdesk_core::codes::{format_code, normalize_code, validate_code};
use hawserdesk_core::protocol::{ClientMessage, PeerRole, ServerMessage};
use hawserdesk_core::signaling::{ws_url_from_server, SignalingClient};
use serde_json::json;
use std::process::ExitCode;

struct Options {
    flags: std::collections::HashMap<String, String>,
    positionals: Vec<String>,
}

fn parse_options(args: &[String]) -> Options {
    let mut flags = std::collections::HashMap::new();
    let mut positionals = Vec::new();
    let mut i = 0;
    while i < args.len() {
        let arg = &args[i];
        if let Some(rest) = arg.strip_prefix("--") {
            if let Some((k, v)) = rest.split_once('=') {
                flags.insert(k.to_string(), v.to_string());
            } else if i + 1 < args.len() && !args[i + 1].starts_with("--") {
                flags.insert(rest.to_string(), args[i + 1].clone());
                i += 1;
            } else {
                flags.insert(rest.to_string(), "true".to_string());
            }
        } else {
            positionals.push(arg.clone());
        }
        i += 1;
    }
    Options { flags, positionals }
}

fn usage() {
    println!(
        "hawserdesk-cli 0.1.0 — headless diagnostics\n\n\
Usage:\n  hawserdesk-cli verify-code <XXXX-XXXX>\n  hawserdesk-cli signaling-check --server <URL> [--name <label>]\n  hawserdesk-cli config-check --server <http://host:port>\n  hawserdesk-cli relay-check --server <URL> --ticket <ticket>\n  hawserdesk-cli diagnostics --server <URL>\n\n\
Environment: HAWSERDESK_SERVER can supply the default server URL."
    );
}

fn server_from(opts: &Options) -> Result<String, String> {
    opts.flags
        .get("server")
        .cloned()
        .or_else(|| std::env::var("HAWSERDESK_SERVER").ok())
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "missing --server URL (or HAWSERDESK_SERVER)".to_string())
}

fn verify_code_command(code: &str) -> Result<serde_json::Value, String> {
    if !validate_code(code) {
        return Ok(json!({ "ok": false, "valid": false, "normalized": normalize_code(code), "error": "invalid pairing code" }));
    }
    let formatted = format_code(code).ok_or("invalid pairing code")?;
    Ok(json!({ "ok": true, "valid": true, "formatted": formatted, "normalized": normalize_code(code) }))
}

async fn signaling_check(server: &str, name: &str) -> Result<serde_json::Value, String> {
    let mut client = SignalingClient::connect(server).await.map_err(|e| e.to_string())?;
    client
        .send(&ClientMessage::Hello {
            role: PeerRole::Helper,
            id: None,
            name: name.to_string(),
            version: env!("CARGO_PKG_VERSION").to_string(),
        })
        .await
        .map_err(|e| e.to_string())?;
    let welcome = client.recv().await.map_err(|e| e.to_string())?;
    match welcome {
        Some(ServerMessage::Welcome { id, version, protocol, .. }) => {
            let _ = client.send(&ClientMessage::Ping { t: Some(1) }).await;
            let pong = client.recv().await.map_err(|e| e.to_string())?;
            let pong_ok = matches!(pong, Some(ServerMessage::Pong { .. }));
            let _ = client.close().await;
            Ok(json!({
                "ok": pong_ok,
                "endpoint": client.endpoint(),
                "assigned_id": id,
                "server_version": version,
                "protocol": protocol,
                "pong": pong_ok
            }))
        }
        Some(ServerMessage::Error { code, message, .. }) => Err(format!("{code}: {message}")),
        _ => Err("unexpected server response".into()),
    }
}

async fn http_get_json(server: &str, path: &str) -> Result<serde_json::Value, String> {
    let base = url::Url::parse(server).map_err(|e| e.to_string())?;
    if base.scheme() != "http" {
        return Err("config-check expects an http:// URL for the local probe".into());
    }
    let host = base.host_str().ok_or("missing host")?;
    let port = base.port().unwrap_or(80);
    let mut stream = tokio::net::TcpStream::connect((host, port)).await.map_err(|e| e.to_string())?;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let req = format!("GET {path} HTTP/1.1\r\nHost: {host}:{port}\r\nConnection: close\r\n\r\n");
    stream.write_all(req.as_bytes()).await.map_err(|e| e.to_string())?;
    let mut buf = Vec::new();
    stream.read_to_end(&mut buf).await.map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&buf);
    let body = text.split("\r\n\r\n").nth(1).ok_or("malformed HTTP response")?;
    serde_json::from_str(body).map_err(|e| e.to_string())
}

async fn relay_check(server: &str, ticket: &str) -> Result<serde_json::Value, String> {
    let ws = ws_url_from_server(server).map_err(|e| e.to_string())?;
    let relay_url = ws
        .strip_suffix("/ws")
        .map(|base| format!("{base}/relay"))
        .unwrap_or_else(|| ws.clone());
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;
    use tokio_tungstenite::tungstenite::http::HeaderValue;
    let mut req = relay_url
        .as_str()
        .into_client_request()
        .map_err(|e| e.to_string())?;
    req.headers_mut().insert(
        "Authorization",
        HeaderValue::from_str(&format!("Bearer {ticket}")).map_err(|e| e.to_string())?,
    );
    match tokio_tungstenite::connect_async(req).await {
        Ok((mut ws, _)) => {
            let _ = ws.close(None).await;
            Ok(json!({ "ok": true, "relay_url": relay_url, "ticket_accepted": true }))
        }
        Err(e) => Ok(json!({ "ok": false, "relay_url": relay_url, "ticket_accepted": false, "error": e.to_string() })),
    }
}

async fn diagnostics(server: &str) -> Result<serde_json::Value, String> {
    let config = http_get_json(server, "/api/config").await.unwrap_or_else(|e| json!({"error": e}));
    let health = http_get_json(server, "/healthz").await.unwrap_or_else(|e| json!({"error": e}));
    let signaling = signaling_check(server, "hawserdesk-cli").await.unwrap_or_else(|e| json!({"ok": false, "error": e}));
    Ok(json!({
        "format": "hawserdesk-cli-diagnostics-v1",
        "server": server,
        "config": config,
        "health": health,
        "signaling": signaling
    }))
}

#[tokio::main]
async fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() || args[0] == "-h" || args[0] == "--help" {
        usage();
        return ExitCode::SUCCESS;
    }
    let command = args[0].as_str();
    let opts = parse_options(&args[1..]);
    let result: Result<serde_json::Value, String> = match command {
        "verify-code" => match opts.positionals.first() {
            Some(code) => verify_code_command(code),
            None => Err("verify-code needs a code argument".into()),
        },
        "signaling-check" => match server_from(&opts) {
            Ok(server) => {
                let name = opts.flags.get("name").cloned().unwrap_or_else(|| "hawserdesk-cli".into());
                signaling_check(&server, &name).await
            }
            Err(e) => Err(e),
        },
        "config-check" => match server_from(&opts) {
            Ok(server) => http_get_json(&server, "/api/config").await,
            Err(e) => Err(e),
        },
        "relay-check" => match (server_from(&opts), opts.flags.get("ticket")) {
            (Ok(server), Some(ticket)) => relay_check(&server, ticket).await,
            (Err(e), _) => Err(e),
            (_, None) => Err("relay-check needs --ticket".into()),
        },
        "diagnostics" => match server_from(&opts) {
            Ok(server) => diagnostics(&server).await,
            Err(e) => Err(e),
        },
        other => Err(format!("unknown command: {other}")),
    };
    match result {
        Ok(value) => {
            println!("{}", serde_json::to_string_pretty(&value).unwrap_or_else(|_| "{}".into()));
            if value.get("ok").and_then(|v| v.as_bool()) == Some(false) {
                ExitCode::from(1)
            } else {
                ExitCode::SUCCESS
            }
        }
        Err(err) => {
            eprintln!("{}", json!({ "ok": false, "error": err }));
            ExitCode::from(2)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_flags_and_positionals() {
        let args: Vec<String> = vec!["--server".into(), "http://127.0.0.1:21114".into(), "--name=cli".into(), "extra".into()];
        let o = parse_options(&args);
        assert_eq!(o.flags.get("server").unwrap(), "http://127.0.0.1:21114");
        assert_eq!(o.flags.get("name").unwrap(), "cli");
        assert_eq!(o.positionals, vec!["extra"]);
    }

    #[test]
    fn code_verification_rejects_bad_codes() {
        let bad = verify_code_command("short").unwrap();
        assert_eq!(bad["ok"], false);
        let good = verify_code_command("abcd-efgh").unwrap();
        assert_eq!(good["ok"], true);
        assert_eq!(good["formatted"], "ABCD-EFGH");
    }
}
