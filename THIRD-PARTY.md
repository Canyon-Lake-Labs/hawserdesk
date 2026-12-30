# Third-Party Components

HawserDesk is licensed under the Canyon Lake Labs Reciprocal License, network trigger (`CLL-RCP-NET-A3C-1.0`). Third-party components remain under their own upstream licenses and copyright notices. This license does not relicense them or restrict rights you already hold under their licenses.

| Component | Used for | License |
|---|---|---|
| Tauri 2 | Desktop app shell and bundling | Apache-2.0 / MIT |
| Electron-free Rust stack: Tokio, serde, curve25519-dalek, sha2, hmac, rand | Runtime, CPace, protocol | MIT / Apache-2.0 / BSD-3-Clause |
| `@noble/curves`, `@noble/hashes` | Shared JS CPace protocol package and tests | MIT |
| Vite + TypeScript | Desktop UI development/build | MIT / Apache-2.0 |
| `ws` | Node.js signaling server WebSockets | MIT |
| `mdns-sd` | Optional LAN/mDNS peer discovery | MIT / Apache-2.0 |
| `winresource` | Windows manifest/resource embedding | MIT |
| `qrcode` | Host pairing QR rendering | MIT |
| coturn | Optional TURN relay (separate program) | BSD-3-Clause |
| Inter | UI typography (bundled via system fallback or local asset) | OFL-1.1 |

Design and UX references: RustDesk, AnyDesk, MeshCentral, Apache Guacamole, Sunshine + Moonlight, HopToDesk, TigerVNC, and Xpra. These were used only as practical workflow/layout references (pairing flow, device lists, session toolbar, web console density, streaming controls). HawserDesk does not copy their source code, branding, logos, or protocols, and is not affiliated with or endorsed by any of them.

Full license texts for npm/Rust dependencies are available in their upstream packages and lockfiles.
