// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
//! Optional LAN/mDNS peer discovery using DNS-SD service type
//! `_hawserdesk._tcp.local.`. Disabled by default in settings.

use mdns_sd::{ServiceDaemon, ServiceEvent, ServiceInfo};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use std::time::Duration;

pub const SERVICE_TYPE: &str = "_hawserdesk._tcp.local.";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct LanPeer {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub addresses: Vec<String>,
    pub server_url: String,
}

#[derive(Clone, Default)]
pub struct LanDiscovery {
    peers: Arc<Mutex<HashSet<LanPeer>>>,
}

impl LanDiscovery {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn service_info(id: &str, name: &str, port: u16, addresses: Vec<String>) -> Result<ServiceInfo, String> {
        let host = format!("{id}.local.");
        let props = [("id", id), ("name", name), ("proto", "1")];
        let ip_strs: Vec<String> = addresses.clone();
        ServiceInfo::new(SERVICE_TYPE, id, &host, ip_strs.join(","), port, &props[..])
            .map_err(|e| e.to_string())
    }

    /// Register this host for LAN discovery and return a daemon handle.
    pub fn advertise(id: &str, name: &str, port: u16, addresses: Vec<String>) -> Result<ServiceDaemon, String> {
        let daemon = ServiceDaemon::new().map_err(|e| e.to_string())?;
        let info = Self::service_info(id, name, port, addresses)?;
        daemon.register(info).map_err(|e| e.to_string())?;
        Ok(daemon)
    }

    /// Browse for LAN hosts for a bounded duration and return deduplicated peers.
    pub fn browse_once(timeout: Duration) -> Result<Vec<LanPeer>, String> {
        let daemon = ServiceDaemon::new().map_err(|e| e.to_string())?;
        let receiver = daemon.browse(SERVICE_TYPE).map_err(|e| e.to_string())?;
        let mut peers = Vec::new();
        let deadline = std::time::Instant::now() + timeout;
        while std::time::Instant::now() < deadline {
            let remaining = deadline.saturating_duration_since(std::time::Instant::now());
            match receiver.recv_timeout(remaining.min(Duration::from_millis(250))) {
                Ok(ServiceEvent::ServiceResolved(info)) => {
                    let props = info.get_properties();
                    let id = props.get_property_val_str("id").unwrap_or(info.get_fullname()).to_string();
                    let name = props.get_property_val_str("name").unwrap_or("LAN host").to_string();
                    let addresses: Vec<String> = info.get_addresses().iter().map(|a| a.to_string()).collect();
                    let host = info.get_hostname().trim_end_matches('.').to_string();
                    if let Some(ip) = addresses.first() {
                        peers.push(LanPeer {
                            id: id.clone(),
                            name,
                            host,
                            port: info.get_port(),
                            server_url: format!("http://{ip}:{}", info.get_port()),
                            addresses,
                        });
                    }
                }
                Ok(_) => {}
                Err(_) => {}
            }
        }
        let _ = daemon.shutdown();
        peers.sort_by(|a, b| a.id.cmp(&b.id));
        peers.dedup_by(|a, b| a.id == b.id);
        Ok(peers)
    }

    pub fn update_from_event(&self, event: ServiceEvent) {
        if let ServiceEvent::ServiceResolved(info) = event {
            let props = info.get_properties();
            let id = props.get_property_val_str("id").unwrap_or(info.get_fullname()).to_string();
            let name = props.get_property_val_str("name").unwrap_or("LAN host").to_string();
            let addresses: Vec<String> = info.get_addresses().iter().map(|a| a.to_string()).collect();
            if let Some(ip) = addresses.first() {
                let peer = LanPeer {
                    id,
                    name,
                    host: info.get_hostname().trim_end_matches('.').to_string(),
                    port: info.get_port(),
                    server_url: format!("http://{ip}:{}", info.get_port()),
                    addresses,
                };
                if let Ok(mut set) = self.peers.lock() {
                    set.insert(peer);
                }
            }
        }
    }

    pub fn peers(&self) -> Vec<LanPeer> {
        self.peers.lock().map(|set| set.iter().cloned().collect()).unwrap_or_default()
    }
}
