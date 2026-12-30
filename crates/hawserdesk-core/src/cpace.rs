// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
//! CPace-style Password-Authenticated Key Exchange over Ristretto255.
//!
//! Profile (v1):
//! - generator G = BASE * SHA512(DOMAIN || sid || password) reduced modulo order
//! - initiator picks ya, sends Ya = G * ya (32-byte compressed Ristretto point)
//! - responder picks yb, sends Yb = G * yb
//! - shared point K = Yb * ya = Ya * yb
//! - key = SHA512(DOMAIN || "/shared" || sid || compress(K))[0..32]
//! - confirmation tags = HMAC-SHA256(key, DOMAIN || "/confirm/" || role || sid
//!   || initiator_share || responder_share)
//!
//! The pairing code is never sent over signaling; the server only sees the
//! public shares and opaque confirmation tags.

use curve25519_dalek::constants::RISTRETTO_BASEPOINT_POINT;
use curve25519_dalek::ristretto::{CompressedRistretto, RistrettoPoint};
use curve25519_dalek::scalar::Scalar;
use hmac::{Hmac, Mac};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha512};
use subtle::ConstantTimeEq;
use thiserror::Error;
use zeroize::Zeroize;

pub const CPACE_DOMAIN: &[u8] = b"HawserDesk/CPace/Ristretto255/v1";
pub const SESSION_ID_LEN: usize = 16;
const KEY_LEN: usize = 32;

type HmacSha256 = Hmac<sha2::Sha256>;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum CpaceError {
    #[error("invalid Ristretto public share")]
    InvalidShare,
    #[error("invalid or zero secret scalar")]
    InvalidScalar,
    #[error("handshake has not been completed")]
    NotFinished,
    #[error("peer confirmation tag did not match")]
    ConfirmationFailed,
    #[error("handshake already finished")]
    AlreadyFinished,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    Initiator,
    Responder,
}

impl Role {
    pub fn label(self) -> &'static [u8] {
        match self {
            Role::Initiator => b"initiator",
            Role::Responder => b"responder",
        }
    }

    pub fn peer(self) -> Role {
        match self {
            Role::Initiator => Role::Responder,
            Role::Responder => Role::Initiator,
        }
    }
}

pub struct CpaceHandshake {
    role: Role,
    sid: [u8; SESSION_ID_LEN],
    secret: Scalar,
    public_share: RistrettoPoint,
    peer_share: Option<RistrettoPoint>,
    key: Option<[u8; KEY_LEN]>,
}

impl CpaceHandshake {
    /// Create a fresh handshake using the OS RNG for the ephemeral scalar.
    pub fn new(password: &str, sid: [u8; SESSION_ID_LEN], role: Role) -> Self {
        let mut bytes = [0u8; 32];
        loop {
            rand::thread_rng().fill_bytes(&mut bytes);
            let scalar = Scalar::from_bytes_mod_order(bytes);
            if scalar != Scalar::ZERO {
                return Self::from_scalar(password, sid, role, scalar);
            }
        }
    }

    /// Deterministic constructor used by parity tests and fixtures.
    pub fn from_scalar_bytes(
        password: &str,
        sid: [u8; SESSION_ID_LEN],
        role: Role,
        scalar_le: [u8; 32],
    ) -> Result<Self, CpaceError> {
        let scalar = Scalar::from_bytes_mod_order(scalar_le);
        if scalar == Scalar::ZERO {
            return Err(CpaceError::InvalidScalar);
        }
        Ok(Self::from_scalar(password, sid, role, scalar))
    }

    fn from_scalar(password: &str, sid: [u8; SESSION_ID_LEN], role: Role, scalar: Scalar) -> Self {
        let generator = derive_generator(password, &sid);
        let public_share = generator * scalar;
        Self {
            role,
            sid,
            secret: scalar,
            public_share,
            peer_share: None,
            key: None,
        }
    }

    pub fn role(&self) -> Role {
        self.role
    }

    pub fn sid(&self) -> [u8; SESSION_ID_LEN] {
        self.sid
    }

    /// 32-byte compressed public share to send to the peer.
    pub fn public_share(&self) -> [u8; 32] {
        self.public_share.compress().to_bytes()
    }

    pub fn public_share_hex(&self) -> String {
        hex::encode(self.public_share())
    }

    /// Consume the peer's public share and derive the shared key.
    pub fn finish(&mut self, peer_share: [u8; 32]) -> Result<(), CpaceError> {
        if self.key.is_some() {
            return Err(CpaceError::AlreadyFinished);
        }
        let peer = CompressedRistretto(peer_share)
            .decompress()
            .ok_or(CpaceError::InvalidShare)?;
        if peer == RistrettoPoint::default() {
            return Err(CpaceError::InvalidShare);
        }
        let shared = peer * self.secret;
        let shared_bytes = shared.compress().to_bytes();
        let mut hasher = Sha512::new();
        hasher.update(CPACE_DOMAIN);
        hasher.update(b"/shared");
        hasher.update(self.sid);
        hasher.update(shared_bytes);
        let digest = hasher.finalize();
        let mut key = [0u8; KEY_LEN];
        key.copy_from_slice(&digest[..KEY_LEN]);
        self.peer_share = Some(peer);
        self.key = Some(key);
        Ok(())
    }

    /// Shared 32-byte key. Available after `finish`.
    pub fn shared_key(&self) -> Option<[u8; KEY_LEN]> {
        self.key
    }

    /// Local confirmation tag to send to the peer.
    pub fn local_confirmation_tag(&self) -> Result<[u8; 32], CpaceError> {
        let key = self.key.as_ref().ok_or(CpaceError::NotFinished)?;
        let peer = self.peer_share.ok_or(CpaceError::NotFinished)?;
        let (initiator, responder) = match self.role {
            Role::Initiator => (self.public_share, peer),
            Role::Responder => (peer, self.public_share),
        };
        Ok(confirmation_tag(*key, self.role, &self.sid, initiator, responder))
    }

    pub fn local_confirmation_tag_hex(&self) -> Result<String, CpaceError> {
        Ok(hex::encode(self.local_confirmation_tag()?))
    }

    /// Verify the confirmation tag received from the peer.
    pub fn verify_peer_tag(&self, peer_tag: &[u8]) -> Result<bool, CpaceError> {
        let key = self.key.as_ref().ok_or(CpaceError::NotFinished)?;
        let peer = self.peer_share.ok_or(CpaceError::NotFinished)?;
        let peer_role = self.role.peer();
        let (initiator, responder) = match peer_role {
            Role::Initiator => (peer, self.public_share),
            Role::Responder => (self.public_share, peer),
        };
        let expected = confirmation_tag(*key, peer_role, &self.sid, initiator, responder);
        if peer_tag.len() != expected.len() {
            return Ok(false);
        }
        Ok(bool::from(expected.ct_eq(peer_tag)))
    }

    pub fn verify_peer_tag_hex(&self, peer_tag_hex: &str) -> Result<bool, CpaceError> {
        let bytes = hex::decode(peer_tag_hex).map_err(|_| CpaceError::ConfirmationFailed)?;
        self.verify_peer_tag(&bytes)
    }

    /// Wipe the derived key material when a session ends.
    pub fn wipe(&mut self) {
        if let Some(mut key) = self.key.take() {
            key.zeroize();
        }
    }
}

fn derive_generator(password: &str, sid: &[u8; SESSION_ID_LEN]) -> RistrettoPoint {
    let mut hasher = Sha512::new();
    hasher.update(CPACE_DOMAIN);
    hasher.update(sid);
    hasher.update(password.as_bytes());
    let wide = hasher.finalize();
    let mut wide_bytes = [0u8; 64];
    wide_bytes.copy_from_slice(&wide);
    let mut scalar = Scalar::from_bytes_mod_order_wide(&wide_bytes);
    if scalar == Scalar::ZERO {
        scalar = Scalar::ONE;
    }
    RISTRETTO_BASEPOINT_POINT * scalar
}

fn confirmation_tag(
    key: [u8; KEY_LEN],
    role: Role,
    sid: &[u8; SESSION_ID_LEN],
    initiator: RistrettoPoint,
    responder: RistrettoPoint,
) -> [u8; 32] {
    let mut mac = HmacSha256::new_from_slice(&key).expect("HMAC accepts 32-byte key");
    mac.update(CPACE_DOMAIN);
    mac.update(b"/confirm/");
    mac.update(role.label());
    mac.update(sid);
    mac.update(&initiator.compress().to_bytes());
    mac.update(&responder.compress().to_bytes());
    let out = mac.finalize().into_bytes();
    let mut tag = [0u8; 32];
    tag.copy_from_slice(&out);
    tag
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sid() -> [u8; 16] {
        *b"hawserdesk-sess!"
    }

    #[test]
    fn initiator_and_responder_derive_same_key_and_verify_tags() {
        let mut a = CpaceHandshake::new("ABCD-EFGH", sid(), Role::Initiator);
        let mut b = CpaceHandshake::new("ABCD-EFGH", sid(), Role::Responder);
        let a_pub = a.public_share();
        let b_pub = b.public_share();
        a.finish(b_pub).unwrap();
        b.finish(a_pub).unwrap();
        assert_eq!(a.shared_key(), b.shared_key());
        let a_tag = a.local_confirmation_tag().unwrap();
        let b_tag = b.local_confirmation_tag().unwrap();
        assert!(a.verify_peer_tag(&b_tag).unwrap());
        assert!(b.verify_peer_tag(&a_tag).unwrap());
    }

    #[test]
    fn wrong_code_fails_confirmation() {
        let mut a = CpaceHandshake::new("ABCD-EFGH", sid(), Role::Initiator);
        let mut b = CpaceHandshake::new("ABCD-EGHH", sid(), Role::Responder);
        a.finish(b.public_share()).unwrap();
        b.finish(a.public_share()).unwrap();
        assert_ne!(a.shared_key(), b.shared_key());
        assert!(!a.verify_peer_tag(&b.local_confirmation_tag().unwrap()).unwrap());
    }

    #[test]
    fn deterministic_fixture_matches_shared_protocol_vector() {
        // Vector is also asserted by packages/protocol/test/protocol.test.mjs.
        let sid: [u8; 16] = hex::decode("00112233445566778899aabbccddeeff")
            .unwrap()
            .try_into()
            .unwrap();
        let mut a_scalar = [0u8; 32];
        a_scalar[0] = 1;
        let mut b_scalar = [0u8; 32];
        b_scalar[0] = 2;
        let mut a =
            CpaceHandshake::from_scalar_bytes("HAWS-ERDE-SK01", sid, Role::Initiator, a_scalar)
                .unwrap();
        let mut b =
            CpaceHandshake::from_scalar_bytes("HAWS-ERDE-SK01", sid, Role::Responder, b_scalar)
                .unwrap();
        assert_eq!(
            a.public_share_hex(),
            "ec733ad7e6485798ced4c70e5b86c2501ed2fb7fa137eb00106fb383769ac946"
        );
        assert_eq!(
            b.public_share_hex(),
            "cceac7d5724556a50f0297db3ae5b64c9c333526c800dd803a0237c559ab9c2e"
        );
        a.finish(b.public_share()).unwrap();
        b.finish(a.public_share()).unwrap();
        assert_eq!(
            hex::encode(a.shared_key().unwrap()),
            "25fdc020a46e2961f0d7c720c66b04bc1479ef6a8dda2b33136c543de0600536"
        );
        assert_eq!(
            a.local_confirmation_tag_hex().unwrap(),
            "d20ac3be7f8ae0fe437b83aac35a8fdba9fffff3c2cdccc510227d161735b8af"
        );
        assert_eq!(
            b.local_confirmation_tag_hex().unwrap(),
            "3b3dbcb66ad041436a0e6b3638603743b5b87173478471abe8660fb4b9636789"
        );
    }
}
