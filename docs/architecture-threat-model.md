# HawserDesk Architecture & Threat Model

## Summary

HawserDesk is a consent-first, end-to-end encrypted remote-help desktop app. It is a clean successor to Towline built with Rust + Tauri 2, with a single-process Node.js 22+ rendezvous server and optional coturn relay.

The fundamental trust boundary is the two desktop endpoints. The signaling server is treated as untrusted for session confidentiality: it sees peer IDs, connection timing, and opaque signaling payloads, but never the pairing code, CPace shared key, screen frames, input events, clipboard contents, chat messages, or transferred files.

## Components

### Desktop app (`apps/desktop`)

- **Tauri 2 shell + Rust backend** (`apps/desktop/src-tauri`):
  - `cpace`: CPace-style PAKE over Ristretto255. Both peers derive a generator from the short code and a 16-byte session ID. Public shares are exchanged through signaling; the shared secret and confirmation tags are derived locally and never sent.
  - `signaling_bridge`: client-side bridge to the rendezvous server (`/ws`) and optional `/relay` WebSocket-to-TURN path. The server relays opaque signaling payloads.
  - `capture` / `input`: capability-isolated host-side capture and input drivers. Input injection is enabled only after explicit host consent and every frame/event is gated by session permission flags.
  - `security`: session permission model, emergency disconnect state, and consent-first checks.
  - `updater`: signed update configuration using a fresh HawserDesk keypair; rollback protection is handled by `tauri-plugin-updater` and versioned manifests.
- **Frontend** (`apps/desktop/src`): dark-first Tauri web UI with Connect / Host / Active Session modes, permission toggles, diagnostics, chat, transfer drawer, and monitor switching.

### Signaling/rendezvous server (`server/`)

- Node.js 22+ single process (`server/server.js`).
- `node:sqlite` runtime store for counters/settings (private data directory; excluded from git). Persistence is isolated for optional Postgres later.
- WebSocket `/ws`: peer registration, ID/code-less call setup (the code is never sent to the server), opaque signal relay, ICE/TURN credential delivery, and session teardown.
- WebSocket `/relay`: validates short-lived TURN tickets and forwards opaque encrypted bytes over TCP to coturn.
- Minimal status page and `/healthz`, `/api/config` endpoints.
- No mandatory accounts, no invite wall, no telemetry, no hardcoded server lock-in.

### Shared protocol (`packages/protocol`)

- CPace Ristretto255 profile and deterministic test vectors shared with Rust tests.
- Short-code alphabet/normalization and WebSocket signaling message schemas.
- The server validates message envelopes but does not need the crypto implementation.

## Data Flow

1. Host opens HawserDesk and creates a 9-digit ID + 8-character pairing code + QR payload. The code never leaves the host UI except inside the QR/display for the human helper.
2. Helper enters the code (or scans QR) and connects to the same rendezvous server.
3. Server introduces the two peers and creates an ephemeral session ID.
4. Both endpoints derive the CPace generator from the code and session ID, exchange public shares via opaque `signal` messages, derive the shared key, and verify confirmation tags.
5. WebRTC SDP and ICE candidates are exchanged through the server. If a direct path fails and TURN is configured, both endpoints receive short-lived TURN credentials; encrypted media/data still passes through coturn without the relay seeing plaintext.
6. Host explicitly allows the incoming request and selects granular permissions: view, input, clipboard, files, audio.
7. Screen video, optional audio, input events, clipboard, chat, and file chunks flow over WebRTC DTLS-SRTP and data channels.
8. Host can disconnect immediately with the global shortcut; either side can terminate and the server drops the session.

## Threat Model

### In scope / defended against

| Threat | Mitigation |
|---|---|
| Signaling server reads session content | All sensitive content is encrypted end-to-end with WebRTC DTLS-SRTP/data channels; server only relays signaling and opaque relay bytes. |
| Server learns the pairing code | Code is never sent to server. CPace public shares are generated locally; confirmation tags are sent only as opaque payloads and cannot be inverted to recover the code. |
| Offline code guessing from transcript | CPace PAKE over Ristretto255 with high-entropy 8-char ~40-bit code and server-side attempt throttling; confirmation tags require CDH-hard shared secret. |
| Unauthorized/unattended control | v1 has no background/unattended agent mode. Explicit Allow/Deny prompt on every incoming request; permission flags gate each capability. |
| Hidden session / shoulder-surfing | Always-on yellow capture border, compact session bar, live indicator, and global emergency disconnect shortcut. |
| Malicious relay/TURN | Relay receives only encrypted DTLS-SRTP/data-channel bytes and cannot decrypt or alter without detection. |
| Credential leakage in repo | `.gitignore` blocks `.env`, keys, certs, tunnel credentials, logs, SQLite files, sessions; `.env.example` uses placeholders only. |
| Malicious update | `tauri-plugin-updater` verifies signatures with a fresh HawserDesk public key; unsigned local builds are clearly marked and never silently auto-update. |
| Container escape via server | Server runs unprivileged, minimal filesystem, no shell execution, bounded message sizes, rate limits, and no dynamic code loading. |

### Explicitly out of scope for v1

- Unattended/background remote access or fleet management.
- Protection against a compromised endpoint (malware/keylogger on host or helper).
- Coercion of a consenting user; the host can always disconnect, but a compromised OS is trusted for local input/capture.
- Denial-of-service against self-hosted servers without an upstream reverse proxy/firewall.
- Metadata privacy from the self-hosted operator (operator sees IPs, peer IDs, timing; docs state this clearly).

## Security invariants to preserve

1. The server never receives the pairing code or CPace shared secret.
2. Default session permissions are least-privilege; input injection requires explicit host Allow + input toggle.
3. No hidden background mode; closing the session UI ends capture/input.
4. No hardcoded production secrets, account walls, telemetry, or forced official-server lock-in.
5. Release artifacts include SHA-256 checksums; updater signatures use a HawserDesk-only keypair.

## Second-wave features & boundaries

- **LAN/mDNS discovery** (`crates/hawserdesk-core/src/lan.rs`) is opt-in and advertises only peer ID, display name, host, port, and protocol version on `_hawserdesk._tcp.local.`. Pairing codes remain required and are never broadcast. Users on untrusted LANs should keep it disabled.
- **Resumable transfers** (`transfer.rs`) hash every chunk with SHA-256; receivers reject mismatched chunks, pause/resume persists acknowledged chunk indexes, and bandwidth caps are configurable.
- **Clipboard & drag-drop** are explicit per-session permissions; clipboard sync is off by default and sensitive-manager content may be withheld.
- **Viewport/mouse mapping** supports per-display selection, fit/1:1/scaled modes, and absolute vs relative mouse mapping for games/sandboxed windows.
- **Local recording** is off by default, requires explicit consent, is watermarked, and displays a visible consent indicator. Storage path stays in per-user/portable data, never in the repo.
- **Diagnostics bundle** exports only sanitized fields (ICE candidate type, RTT, FPS, frame drops, coturn reachability, app/server versions) and scrubs tokens, auth headers, URL queries, passwords, secrets, and private keys.
- **RCP-NET compliance helper** surfaces `SOURCE_REPO_URL` / `SOURCE_TARBALL_URL` / license URL on `/api/config` and the status page so network operators can satisfy Corresponding Source obligations.
- **UAC boundary**: the Windows manifest is `asInvoker`; standard-user builds cannot answer UAC prompts or inject input into elevated/admin windows. Elevated control requires an explicit opt-in elevated launch/helper, never a bypass.
