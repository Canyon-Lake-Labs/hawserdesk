// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
use rand::Rng;

/// Unambiguous 31-character alphabet for 8-character pairing codes.
pub const CODE_ALPHABET: &[u8] = b"23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/// Generate a new pairing code in canonical `XXXX-XXXX` display form.
pub fn generate_code() -> String {
    let mut rng = rand::thread_rng();
    let raw: String = (0..8)
        .map(|_| CODE_ALPHABET[rng.gen_range(0..CODE_ALPHABET.len())] as char)
        .collect();
    format!("{}-{}", &raw[..4], &raw[4..])
}

/// Normalize user input by trimming punctuation/spaces and uppercasing.
pub fn normalize_code(input: &str) -> String {
    input
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

/// Validate a pairing code after normalization.
pub fn validate_code(input: &str) -> bool {
    let n = normalize_code(input);
    n.len() == 8 && n.bytes().all(|b| CODE_ALPHABET.contains(&b))
}

/// Display a normalized code as `XXXX-XXXX`.
pub fn format_code(input: &str) -> Option<String> {
    let n = normalize_code(input);
    if n.len() == 8 && n.bytes().all(|b| CODE_ALPHABET.contains(&b)) {
        Some(format!("{}-{}", &n[..4], &n[4..]))
    } else {
        None
    }
}

/// Generate a 9-digit peer ID that starts with a non-zero digit.
pub fn generate_peer_id() -> String {
    let mut rng = rand::thread_rng();
    let first = rng.gen_range(1..=9);
    let rest: String = (0..8)
        .map(|_| char::from_digit(rng.gen_range(0..=9), 10).unwrap())
        .collect();
    format!("{first}{rest}")
}

/// Build the QR payload shown by the host. The code is part of the QR shown
/// locally; it is never included in signaling messages sent to the server.
pub fn pairing_uri(server: &str, peer_id: &str, code: &str) -> String {
    let normalized = normalize_code(code);
    format!(
        "hawserdesk://connect?server={}&id={}&code={}",
        urlencoding_encode(server),
        urlencoding_encode(peer_id),
        urlencoding_encode(&normalized)
    )
}

fn urlencoding_encode(s: &str) -> String {
    // Small dependency-free percent encoder sufficient for query values.
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_are_valid_and_normalize() {
        for _ in 0..100 {
            let code = generate_code();
            assert!(validate_code(&code));
            assert_eq!(normalize_code(&code.to_lowercase()).len(), 8);
            assert_eq!(format_code(&code.replace('-', " ")).unwrap(), code);
        }
        assert!(!validate_code("ABCD"));
        assert!(!validate_code("00000000"));
        assert_eq!(normalize_code(" ab-cd ef12 "), "ABCDEF12");
    }

    #[test]
    fn peer_ids_are_nine_digits() {
        for _ in 0..100 {
            let id = generate_peer_id();
            assert_eq!(id.len(), 9);
            assert!(id.chars().all(|c| c.is_ascii_digit()));
            assert!(!id.starts_with('0'));
        }
    }

    #[test]
    fn pairing_uri_encodes_query_values() {
        let uri = pairing_uri("https://example.test:8443", "123456789", "ABCD-EFGH");
        assert_eq!(
            uri,
            "hawserdesk://connect?server=https%3A%2F%2Fexample.test%3A8443&id=123456789&code=ABCDEFGH"
        );
    }
}
