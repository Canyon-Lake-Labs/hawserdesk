// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
//! Chunked resumable file/folder transfer helpers.
//! Each chunk carries a SHA-256 digest; receivers verify before acknowledging.
//! Transfer state is serializable so an interrupted session can resume later.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use thiserror::Error;

pub const DEFAULT_CHUNK_SIZE: usize = 256 * 1024;
pub const DEFAULT_BANDWIDTH_CAP_BPS: u64 = 4 * 1024 * 1024;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum TransferError {
    #[error("transfer not found")]
    NotFound,
    #[error("chunk index out of range")]
    BadChunk,
    #[error("chunk checksum mismatch")]
    BadChecksum,
    #[error("chunk size must be greater than zero")]
    BadChunkSize,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct ChunkMeta {
    pub index: u32,
    pub offset: u64,
    pub length: u32,
    pub sha256: String,
    pub acknowledged: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Transfer {
    pub id: String,
    pub name: String,
    pub total_bytes: u64,
    pub total_sha256: String,
    pub chunk_size: u32,
    pub chunks: Vec<ChunkMeta>,
    pub paused: bool,
    pub bandwidth_cap_bps: u64,
    pub bytes_acked: u64,
    pub resumed_from_previous: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ResumeState {
    pub transfer_id: String,
    pub total_bytes: u64,
    pub acknowledged: Vec<u32>,
    pub bandwidth_cap_bps: u64,
}

pub struct TransferManager {
    transfers: HashMap<String, Transfer>,
}

impl Default for TransferManager {
    fn default() -> Self {
        Self::new()
    }
}

impl TransferManager {
    pub fn new() -> Self {
        Self { transfers: HashMap::new() }
    }

    pub fn create(
        &mut self,
        id: impl Into<String>,
        name: impl Into<String>,
        data: &[u8],
        chunk_size: usize,
        bandwidth_cap_bps: u64,
    ) -> Result<Transfer, TransferError> {
        if chunk_size == 0 {
            return Err(TransferError::BadChunkSize);
        }
        let mut chunks = Vec::new();
        let mut offset = 0usize;
        while offset < data.len() || (data.is_empty() && chunks.is_empty()) {
            let end = (offset + chunk_size).min(data.len());
            let slice = &data[offset..end];
            let sha = hex::encode(Sha256::digest(slice));
            chunks.push(ChunkMeta {
                index: chunks.len() as u32,
                offset: offset as u64,
                length: slice.len() as u32,
                sha256: sha,
                acknowledged: false,
            });
            offset = end;
            if data.is_empty() || offset >= data.len() {
                break;
            }
        }
        let transfer = Transfer {
            id: id.into(),
            name: name.into(),
            total_bytes: data.len() as u64,
            total_sha256: hex::encode(Sha256::digest(data)),
            chunk_size: chunk_size as u32,
            chunks,
            paused: false,
            bandwidth_cap_bps: if bandwidth_cap_bps == 0 { DEFAULT_BANDWIDTH_CAP_BPS } else { bandwidth_cap_bps },
            bytes_acked: 0,
            resumed_from_previous: false,
        };
        self.transfers.insert(transfer.id.clone(), transfer.clone());
        Ok(transfer)
    }

    pub fn get(&self, id: &str) -> Option<&Transfer> {
        self.transfers.get(id)
    }

    pub fn list(&self) -> Vec<Transfer> {
        let mut items: Vec<Transfer> = self.transfers.values().cloned().collect();
        items.sort_by(|a, b| a.id.cmp(&b.id));
        items
    }

    pub fn pause(&mut self, id: &str) -> Result<(), TransferError> {
        let t = self.transfers.get_mut(id).ok_or(TransferError::NotFound)?;
        t.paused = true;
        Ok(())
    }

    pub fn resume(
        &mut self,
        id: &str,
        resume: Option<&ResumeState>,
    ) -> Result<Vec<ChunkMeta>, TransferError> {
        let t = self.transfers.get_mut(id).ok_or(TransferError::NotFound)?;
        t.paused = false;
        if let Some(state) = resume {
            if state.transfer_id == t.id {
                for chunk in &mut t.chunks {
                    if state.acknowledged.contains(&chunk.index) {
                        chunk.acknowledged = true;
                    }
                }
                t.resumed_from_previous = true;
                if state.bandwidth_cap_bps > 0 {
                    t.bandwidth_cap_bps = state.bandwidth_cap_bps;
                }
            }
        }
        t.bytes_acked = t
            .chunks
            .iter()
            .filter(|c| c.acknowledged)
            .map(|c| c.length as u64)
            .sum();
        Ok(t.chunks.iter().filter(|c| !c.acknowledged).cloned().collect())
    }

    pub fn acknowledge(
        &mut self,
        id: &str,
        chunk_index: u32,
        received_sha256: &str,
    ) -> Result<u64, TransferError> {
        let t = self.transfers.get_mut(id).ok_or(TransferError::NotFound)?;
        let chunk = t.chunks.get_mut(chunk_index as usize).ok_or(TransferError::BadChunk)?;
        if !chunk.sha256.eq_ignore_ascii_case(received_sha256) {
            return Err(TransferError::BadChecksum);
        }
        if !chunk.acknowledged {
            chunk.acknowledged = true;
            t.bytes_acked += chunk.length as u64;
        }
        Ok(t.bytes_acked)
    }

    pub fn set_bandwidth_cap(&mut self, id: &str, bytes_per_second: u64) -> Result<(), TransferError> {
        let t = self.transfers.get_mut(id).ok_or(TransferError::NotFound)?;
        t.bandwidth_cap_bps = if bytes_per_second == 0 { DEFAULT_BANDWIDTH_CAP_BPS } else { bytes_per_second };
        Ok(())
    }

    pub fn export_resume_state(&self, id: &str) -> Result<ResumeState, TransferError> {
        let t = self.transfers.get(id).ok_or(TransferError::NotFound)?;
        Ok(ResumeState {
            transfer_id: t.id.clone(),
            total_bytes: t.total_bytes,
            acknowledged: t.chunks.iter().filter(|c| c.acknowledged).map(|c| c.index).collect(),
            bandwidth_cap_bps: t.bandwidth_cap_bps,
        })
    }

    pub fn verify_received_bytes(data: &[u8], expected_sha256: &str) -> bool {
        hex::encode(Sha256::digest(data)).eq_ignore_ascii_case(expected_sha256)
    }

    pub fn pending_bytes_by_index(&self, id: &str) -> Result<BTreeMap<u32, u64>, TransferError> {
        let t = self.transfers.get(id).ok_or(TransferError::NotFound)?;
        Ok(t.chunks.iter().filter(|c| !c.acknowledged).map(|c| (c.index, c.length as u64)).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chunked_transfer_verifies_hashes_and_resumes() {
        let data = vec![7u8; 10_000];
        let mut mgr = TransferManager::new();
        let t = mgr.create("t1", "folder/file.bin", &data, 1024, 512_000).unwrap();
        assert_eq!(t.total_bytes, 10_000);
        assert_eq!(t.chunks.len(), 10);
        let first = t.chunks[0].clone();
        assert!(mgr.acknowledge("t1", 0, "deadbeef").is_err());
        assert_eq!(mgr.acknowledge("t1", 0, &first.sha256).unwrap(), 1024);
        mgr.pause("t1").unwrap();
        assert!(mgr.get("t1").unwrap().paused);
        let state = mgr.export_resume_state("t1").unwrap();
        let mut mgr2 = TransferManager::new();
        mgr2.create("t1", "folder/file.bin", &data, 1024, 1_000_000).unwrap();
        let pending = mgr2.resume("t1", Some(&state)).unwrap();
        assert_eq!(pending.len(), 9);
        assert!(pending.iter().all(|c| c.index != 0));
        assert_eq!(mgr2.get("t1").unwrap().bytes_acked, 1024);
    }

    #[test]
    fn bandwidth_cap_updates_and_empty_files_are_valid() {
        let mut mgr = TransferManager::new();
        mgr.create("empty", "empty.txt", b"", 4096, 0).unwrap();
        assert_eq!(mgr.get("empty").unwrap().chunks.len(), 1);
        mgr.set_bandwidth_cap("empty", 250_000).unwrap();
        assert_eq!(mgr.get("empty").unwrap().bandwidth_cap_bps, 250_000);
    }
}
