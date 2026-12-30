// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
//! Sanitized, one-click diagnostics bundle generation.

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct DiagnosticsInput {
    pub app_version: String,
    pub server_version: String,
    pub os: String,
    pub arch: String,
    pub server_url: String,
    pub ice_candidate_type: String,
    pub rtt_ms: u32,
    pub fps: u32,
    pub frame_drops: u32,
    pub input_latency_ms: u32,
    pub coturn_reachable: bool,
    pub relay_in_use: bool,
    pub candidate_count: u32,
    pub recent_logs: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DiagnosticsBundle {
    pub format: String,
    pub generated_at_unix: u64,
    pub app_version: String,
    pub server_version: String,
    pub os: String,
    pub arch: String,
    pub server_url: String,
    pub ice_candidate_type: String,
    pub rtt_ms: u32,
    pub fps: u32,
    pub frame_drops: u32,
    pub input_latency_ms: u32,
    pub coturn_reachable: bool,
    pub relay_in_use: bool,
    pub candidate_count: u32,
    pub logs: Vec<String>,
    pub redaction: String,
}

/// Scrub tokens, bearer headers, passwords, invite codes, and private keys.
pub fn scrub_secrets(input: &str) -> String {
    let mut out = Vec::new();
    for raw_line in input.lines() {
        let lower = raw_line.to_ascii_lowercase();
        if lower.contains("authorization:")
            || lower.contains("bearer ")
            || lower.contains("password=")
            || lower.contains("passwd=")
            || lower.contains("token=")
            || lower.contains("secret=")
            || lower.contains("api_key")
            || lower.contains("private key")
            || lower.contains("ticket=")
        {
            out.push("[REDACTED sensitive line]".to_string());
            continue;
        }
        let mut line = raw_line.to_string();
        for prefix in ["tl_", "gho_", "ghp_", "github_pat_"] {
            while let Some(pos) = line.find(prefix) {
                let end = line[pos..]
                    .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '-'))
                    .map(|i| pos + i)
                    .unwrap_or(line.len());
                line.replace_range(pos..end, "[REDACTED_TOKEN]");
            }
        }
        out.push(line);
    }
    out.join("\n")
}

pub fn redact_url(url: &str) -> String {
    let no_fragment = url.split('#').next().unwrap_or(url);
    let no_query = no_fragment.split('?').next().unwrap_or(no_fragment);
    no_query.trim().to_string()
}

pub fn build_bundle(input: DiagnosticsInput, now_unix: u64) -> DiagnosticsBundle {
    let logs = input
        .recent_logs
        .iter()
        .map(|line| scrub_secrets(line))
        .collect();
    DiagnosticsBundle {
        format: "hawserdesk-diagnostics-v1".into(),
        generated_at_unix: now_unix,
        app_version: input.app_version,
        server_version: input.server_version,
        os: input.os,
        arch: input.arch,
        server_url: redact_url(&input.server_url),
        ice_candidate_type: input.ice_candidate_type,
        rtt_ms: input.rtt_ms,
        fps: input.fps,
        frame_drops: input.frame_drops,
        input_latency_ms: input.input_latency_ms,
        coturn_reachable: input.coturn_reachable,
        relay_in_use: input.relay_in_use,
        candidate_count: input.candidate_count,
        logs,
        redaction: "tokens, authorization headers, URLs queries, passwords, secrets and private keys scrubbed".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diagnostics_scrub_tokens_and_url_queries() {
        let input = DiagnosticsInput {
            app_version: "0.1.0".into(),
            server_version: "0.1.0".into(),
            os: "linux".into(),
            arch: "x86_64".into(),
            server_url: "https://help.example.com?token=abc#frag".into(),
            ice_candidate_type: "srflx".into(),
            rtt_ms: 14,
            fps: 60,
            frame_drops: 2,
            input_latency_ms: 4,
            coturn_reachable: true,
            relay_in_use: false,
            candidate_count: 3,
            recent_logs: vec![
                "Authorization: Bearer abc123".into(),
                "peer token tl_supersecretvalue failed".into(),
                "ICE candidate type srflx rtt=14ms".into(),
            ],
        };
        let b = build_bundle(input, 1_700_000_000);
        assert_eq!(b.server_url, "https://help.example.com");
        let joined = b.logs.join("\n");
        assert!(!joined.contains("supersecret"));
        assert!(!joined.contains("Bearer abc123"));
        assert!(joined.contains("ICE candidate type srflx"));
    }
}
