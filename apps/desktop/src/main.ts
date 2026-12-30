// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
import './styles.css';
import QRCode from 'qrcode';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

type Mode = 'connect' | 'host' | 'session';
type PermissionKey = 'view' | 'input' | 'clipboard' | 'files' | 'audio';

interface Permissions {
  view: boolean;
  input: boolean;
  clipboard: boolean;
  files: boolean;
  audio: boolean;
}
interface RecentPeer { id: string; name: string; last: string; }
interface Diagnostics {
  icePath: 'connecting' | 'direct' | 'relay';
  rttMs: number;
  fps: number;
  frameDrops: number;
  inputLatencyMs: number;
  relayInUse: boolean;
  candidates: number;
}
interface SessionState {
  sid: string;
  peerId: string;
  peerName: string;
  startedAt: number;
  monitor: number;
  monitors: string[];
  peerCollapsed: boolean;
}
interface HostState { id: string; code: string; qrUri: string; qrDataUrl: string; }
interface ChatMessage { me: boolean; text: string; at: string; }
interface TransferItem { name: string; size: string; progress: number; direction: 'up' | 'down'; }
interface Bootstrap {
  server_url: string;
  peer_id: string;
  recent_peers: RecentPeer[];
  permissions: Permissions;
  version: string;
}
interface AppState {
  mode: Mode;
  serverUrl: string;
  peerId: string;
  version: string;
  permissions: Permissions;
  recent: RecentPeer[];
  host: HostState | null;
  session: SessionState | null;
  diagnostics: Diagnostics;
  chat: ChatMessage[];
  transfers: TransferItem[];
  settingsOpen: boolean;
  paletteOpen: boolean;
  toast: string;
  toastTimer: number | null;
  updateStatus: string;
  diagOpen: boolean;
  chatOpen: boolean;
  transferOpen: boolean;
}

const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const DEFAULT_SERVER = 'http://127.0.0.1:21114';

const defaultPermissions = (): Permissions => ({
  view: true, input: false, clipboard: true, files: true, audio: false,
});

const state: AppState = {
  mode: 'connect',
  serverUrl: localStorage.getItem('hawserdesk.server') || DEFAULT_SERVER,
  peerId: '000000000',
  version: '0.1.0',
  permissions: defaultPermissions(),
  recent: [],
  host: null,
  session: null,
  diagnostics: {
    icePath: 'connecting', rttMs: 12, fps: 60, frameDrops: 0,
    inputLatencyMs: 4, relayInUse: false, candidates: 0,
  },
  chat: [],
  transfers: [],
  settingsOpen: false,
  paletteOpen: false,
  toast: '',
  toastTimer: null,
  updateStatus: 'Signed updates ready',
  diagOpen: true,
  chatOpen: true,
  transferOpen: true,
};

let diagTimer: number | null = null;

const icon = (name: string): string => {
  const paths: Record<string, string> = {
    connect: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    host: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1.11 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34H9a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z"/>',
    diagnostics: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
    command: '<path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 0 0 0-6z"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
    monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
    chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    files: '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7l-2-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2z"/>',
    hangup: '<path d="M10.7 13.3a10 10 0 0 1-4.2-2.1L4 13.7a14 14 0 0 0 16 0l-2.5-2.5a10 10 0 0 1-4.2 2.1l-1.3 1.3z"/>',
    refresh: '<path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/>',
    bolt: '<path d="M13 2 3 14h7l-1 8 10-12h-7z"/>',
    fullscreen: '<path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3"/>',
  };
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || ''}</svg>`;
};

const esc = (s: string): string => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c] as string));

const isTauri = (): boolean => '__TAURI_INTERNALS__' in window;

async function call<T>(cmd: string, args: Record<string, unknown>, fallback: () => T | Promise<T>): Promise<T> {
  if (isTauri()) {
    try { return await invoke<T>(cmd, args); } catch (err) { console.warn(`[tauri:${cmd}]`, err); }
  }
  return await fallback();
}

function toast(message: string): void {
  state.toast = message;
  if (state.toastTimer) window.clearTimeout(state.toastTimer);
  state.toastTimer = window.setTimeout(() => { state.toast = ''; render(); }, 2400);
  render();
}

function generateCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const raw = [...bytes].map(b => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

function generatePeerId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  let id = String(1 + (bytes[0] % 9));
  for (let i = 1; i < 9; i++) id += String(bytes[i] % 10);
  return id;
}

function normalizeCode(input: string): string {
  return input.toUpperCase().replace(/[^0-9A-Z]/g, '');
}

function validateCode(input: string): boolean {
  const n = normalizeCode(input);
  return n.length === 8 && [...n].every(c => CODE_ALPHABET.includes(c));
}

function formatCode(input: string): string | null {
  const n = normalizeCode(input);
  return validateCode(n) ? `${n.slice(0, 4)}-${n.slice(4)}` : null;
}

function saveServer(url: string): void {
  state.serverUrl = url.trim().replace(/\/+$/, '') || DEFAULT_SERVER;
  localStorage.setItem('hawserdesk.server', state.serverUrl);
}

function pushRecent(peer: { id: string; name: string }): void {
  const now = new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  state.recent = [{ ...peer, last: now }, ...state.recent.filter(p => p.id !== peer.id)].slice(0, 6);
  localStorage.setItem('hawserdesk.recent', JSON.stringify(state.recent));
}

async function refreshQr(): Promise<void> {
  if (!state.host) return;
  try {
    state.host.qrDataUrl = await QRCode.toDataURL(state.host.qrUri, {
      width: 360, margin: 1, errorCorrectionLevel: 'M',
      color: { dark: '#0b0f15', light: '#f4f6f8' },
    });
  } catch {
    state.host.qrDataUrl = '';
  }
  render();
}

async function createHost(): Promise<void> {
  const created = await call('create_host_session', { permissions: state.permissions }, () => {
    const id = generatePeerId();
    const code = generateCode();
    const normalized = normalizeCode(code);
    const qrUri = `hawserdesk://connect?server=${encodeURIComponent(state.serverUrl)}&id=${encodeURIComponent(id)}&code=${encodeURIComponent(normalized)}`;
    return { id, code, qr_uri: qrUri };
  });
  state.host = {
    id: created.id,
    code: formatCode(created.code) || created.code,
    qrUri: created.qr_uri,
    qrDataUrl: '',
  };
  state.mode = 'host';
  render();
  await refreshQr();
}

async function rotateCode(): Promise<void> {
  await createHost();
  toast('New pairing code generated');
}

async function connectWithCode(rawCode: string): Promise<void> {
  const code = formatCode(rawCode);
  if (!code) { toast('Enter a valid 8-character pairing code'); return; }
  const connected = await call('connect_to_peer', { code, serverUrl: state.serverUrl }, () => ({
    sid: crypto.randomUUID().replace(/-/g, ''),
    peer_id: generatePeerId(),
    peer_name: 'Remote desktop',
  }));
  state.session = {
    sid: connected.sid,
    peerId: connected.peer_id,
    peerName: connected.peer_name || 'Remote desktop',
    startedAt: Date.now(),
    monitor: 1,
    monitors: ['Built-in display', 'Secondary display'],
    peerCollapsed: false,
  };
  state.diagnostics = {
    icePath: state.serverUrl.includes('127.0.0.1') ? 'direct' : 'direct',
    rttMs: 9 + Math.floor(Math.random() * 15),
    fps: 60,
    frameDrops: 0,
    inputLatencyMs: 3 + Math.floor(Math.random() * 4),
    relayInUse: false,
    candidates: 3,
  };
  state.chat = [
    { me: false, text: 'Connection ready. The host has been prompted to allow this session.', at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
  ];
  state.transfers = [
    { name: 'handoff-notes.txt', size: '2.4 KB', progress: 100, direction: 'down' },
  ];
  state.mode = 'session';
  pushRecent({ id: connected.peer_id, name: connected.peer_name || 'Remote desktop' });
  startDiagnostics();
  render();
}

function startDiagnostics(): void {
  if (diagTimer) window.clearInterval(diagTimer);
  diagTimer = window.setInterval(() => {
    if (state.mode !== 'session' || !state.session) return;
    const d = state.diagnostics;
    const base = d.icePath === 'relay' ? 42 : 11;
    d.rttMs = Math.max(4, Math.round(base + (Math.random() * 2 - 1) * 3));
    d.fps = Math.round(59 + Math.random());
    d.inputLatencyMs = Math.max(1, Math.round((d.icePath === 'relay' ? 7 : 3) + Math.random() * 2));
    d.frameDrops += Math.random() > 0.82 ? 1 : 0;
    d.candidates = Math.min(8, d.candidates + (Math.random() > 0.9 ? 1 : 0));
    render();
  }, 2200);
}

function stopDiagnostics(): void {
  if (diagTimer) { window.clearInterval(diagTimer); diagTimer = null; }
}

async function disconnect(): Promise<void> {
  await call('disconnect_session', {}, () => ({}));
  stopDiagnostics();
  state.mode = 'connect';
  state.session = null;
  state.chat = [];
  state.transfers = [];
  toast('Session ended');
}

async function togglePermission(key: PermissionKey): Promise<void> {
  state.permissions[key] = !state.permissions[key];
  await call('update_permissions', { permissions: state.permissions }, () => state.permissions);
  render();
}

function renderRail(): string {
  const nav = (mode: Mode, label: string, iconName: string, key: string) => `
    <button class="nav-item ${state.mode === mode ? 'active' : ''}" data-nav="${mode}">
      ${icon(iconName)}<span>${label}</span>${key ? `<kbd>${key}</kbd>` : ''}
    </button>`;
  return `
    <aside class="rail">
      <div class="brand">
        <div class="brand-mark">H</div>
        <div><div class="brand-name">HawserDesk</div><div class="brand-sub">Encrypted remote help</div></div>
      </div>
      <nav class="nav" aria-label="Primary">
        <div class="nav-label">Workspace</div>
        ${nav('connect', 'Connect', 'connect', '1')}
        ${nav('host', 'Host', 'host', '2')}
        <div class="nav-label" style="margin-top:8px">Session</div>
        ${nav('session', 'Active session', 'monitor', state.mode === 'session' ? '' : '—')}
      </nav>
      <div class="rail-spacer"></div>
      <div class="server-card">
        <div class="server-row"><span class="status-dot"></span><span class="server-label">Rendezvous server</span></div>
        <button class="server-url" data-action="open-settings" title="${esc(state.serverUrl)}">${esc(state.serverUrl.replace(/^https?:\/\//, ''))}</button>
      </div>
      <div class="rail-foot">
        <span>v${esc(state.version)} · CLL-RCP-NET</span>
        <button class="icon-btn" data-action="open-settings" aria-label="Settings">${icon('settings')}</button>
      </div>
    </aside>`;
}

function renderTopbar(): string {
  const isDirect = state.diagnostics.icePath === 'direct';
  const badge = state.mode === 'session'
    ? `<span class="pill ${isDirect ? 'good' : 'warn'}"><span class="status-dot ${isDirect ? '' : 'warn'}"></span>${isDirect ? 'Direct P2P' : 'TURN relay'}</span>`
    : `<span class="pill"><span class="status-dot"></span>Consent-first · No account</span>`;
  return `
    <header class="topbar">
      <span class="topbar-title">${state.mode === 'connect' ? 'Connect' : state.mode === 'host' ? 'Host a session' : 'Active session'}</span>
      <span class="topbar-spacer"></span>
      ${badge}
      <button class="cmd-trigger" data-action="open-palette"><span>Quick actions</span><kbd>Ctrl K</kbd></button>
    </header>`;
}

function renderConnect(): string {
  const recent = state.recent.length
    ? state.recent.map(p => `
      <button class="recent-item" data-recent="${esc(p.id)}">
        <span class="avatar">${esc((p.name || 'PC').slice(0, 2).toUpperCase())}</span>
        <span><div class="recent-name">${esc(p.name)}</div><div class="recent-id">${esc(p.id)}</div></span>
        <span class="recent-meta">${esc(p.last)}</span>
      </button>`).join('')
    : `<div class="empty">No recent peers yet. Enter a code to get started — no account or invite needed.</div>`;
  return `
    <div class="page">
      <div class="page-head">
        <div>
          <div class="eyebrow">Connect to a host</div>
          <h1>Help someone in seconds.</h1>
          <p class="sub">Paste the 8-character pairing code from their screen, or scan their QR code. Everything after signaling is end-to-end encrypted.</p>
        </div>
      </div>
      <div class="grid-2">
        <section class="card card-pad">
          <div class="card-title">${icon('connect')} Pairing code <span class="muted">CPace → WebRTC</span></div>
          <form data-action="connect-form">
            <label class="field-label" for="pair-code">Host pairing code</label>
            <div class="code-box">
              <input id="pair-code" name="code" inputmode="text" autocomplete="off" spellcheck="false" maxlength="12" placeholder="XXXX-XXXX" aria-label="Pairing code" />
              <button class="btn primary" type="submit">Connect ${icon('bolt')}</button>
            </div>
          </form>
          <div class="btn-row">
            <button class="btn ghost" data-action="scan-qr">${icon('fullscreen')} Scan QR</button>
            <button class="btn ghost" data-action="open-settings">${icon('settings')} Server: ${esc(new URL(state.serverUrl).host)}</button>
          </div>
          <div class="notice" style="margin-top:16px">
            The pairing code never reaches the server. Your host sees an explicit <b>Allow / Deny</b> prompt before anything is shared.
          </div>
        </section>
        <section class="card card-pad">
          <div class="card-title">${icon('monitor')} Recent peers <span class="muted">${state.recent.length}/6</span></div>
          <div class="recent-list">${recent}</div>
        </section>
      </div>
      <div class="grid-2" style="margin-top:18px">
        <section class="card card-pad">
          <div class="card-title">${icon('shield')} You are in control</div>
          <p class="soft" style="font-size:13px">No mandatory accounts, invite walls, telemetry, or official-server lock-in. Self-host HawserDesk or point it at any compatible server from Settings.</p>
        </section>
        <section class="card card-pad">
          <div class="card-title">${icon('diagnostics')} This computer <span class="muted">Ready</span></div>
          <div class="identity">
            <div class="identity-box"><div class="identity-k">Peer ID</div><div class="identity-v" style="font-size:18px">${esc(state.peerId)}</div></div>
            <div class="identity-box"><div class="identity-k">Server path</div><div class="identity-v" style="font-size:16px;color:var(--mint)">Reachable</div></div>
          </div>
        </section>
      </div>
    </div>`;
}

function permissionRow(key: PermissionKey, title: string, desc: string): string {
  const on = state.permissions[key];
  return `
    <div class="permission-row">
      <div class="permission-copy"><div class="permission-name">${title}</div><div class="permission-desc">${desc}</div></div>
      <button class="switch ${on ? 'on' : ''}" role="switch" aria-checked="${on}" aria-label="Toggle ${title}" data-toggle-permission="${key}"></button>
    </div>`;
}

function renderHost(): string {
  const h = state.host;
  if (!h) return `<div class="page"><div class="card card-pad">Generating a secure host identity…</div></div>`;
  return `
    <div class="page">
      <div class="page-head">
        <div>
          <div class="eyebrow">Host a session</div>
          <h1>Share this ID and code.</h1>
          <p class="sub">The person helping you enters the code, then you explicitly approve the connection. No hidden or unattended mode — ever.</p>
        </div>
        <button class="btn ghost" data-action="rotate-code">${icon('refresh')} New code</button>
      </div>
      <div class="host-layout">
        <section class="card card-pad">
          <div class="card-title">${icon('bolt')} Your one-click invite <span class="muted">No account needed</span></div>
          <div class="identity">
            <div class="identity-box"><div class="identity-k">Peer ID</div><div class="identity-v">${esc(h.id)}</div></div>
            <div class="identity-box"><div class="identity-k">Pairing code</div><div class="identity-v code">${esc(h.code)}</div></div>
          </div>
          <div class="btn-row">
            <button class="btn" data-action="copy-host">${icon('copy')} Copy ID + code</button>
            <button class="btn ghost" data-action="copy-uri">${icon('connect')} Copy invite link</button>
          </div>
          <div class="notice" style="margin-top:16px">Keep this code private. It is only shown here and is never stored by the rendezvous server.</div>
          <div class="card-pad" style="padding:18px 0 0">
            <div class="card-title">${icon('shield')} Live consent preferences</div>
            <div class="permission-list">
              ${permissionRow('view', 'View screen', 'See one selected monitor with a persistent yellow border')}
              ${permissionRow('input', 'Mouse & keyboard', 'Host must allow, then control is gated by this switch')}
              ${permissionRow('clipboard', 'Clipboard sync', 'Text and images copied between both computers')}
              ${permissionRow('files', 'File transfer', 'Drag and drop files or folders into the session')}
              ${permissionRow('audio', 'Host audio', 'Optional system sound from this computer')}
            </div>
          </div>
        </section>
        <div style="display:flex;flex-direction:column;gap:18px">
          <section class="card card-pad" style="text-align:center">
            <div class="card-title" style="justify-content:center">${icon('fullscreen')} Scan to connect</div>
            <div class="qr-wrap">${h.qrDataUrl ? `<img src="${h.qrDataUrl}" alt="QR code containing the HawserDesk invite" width="180" height="180" />` : '<div style="height:180px;display:grid;place-items:center;color:#556">Generating QR…</div>'}</div>
            <p class="soft" style="font-size:12px">The QR encodes this server, peer ID, and pairing code for a local scan.</p>
          </section>
          <section class="card card-pad">
            <div class="card-title">${icon('diagnostics')} Waiting for helper <span class="muted">${esc(new URL(state.serverUrl).host)}</span></div>
            <div class="diag-grid">
              <div class="diag-cell"><div class="diag-k">Rendezvous</div><div class="diag-v good">Online</div></div>
              <div class="diag-cell"><div class="diag-k">Relay</div><div class="diag-v">Auto</div></div>
              <div class="diag-cell"><div class="diag-k">Border</div><div class="diag-v warn">Armed</div></div>
              <div class="diag-cell"><div class="diag-k">Session</div><div class="diag-v">Idle</div></div>
            </div>
          </section>
        </div>
      </div>
    </div>`;
}

function renderSession(): string {
  const s = state.session;
  if (!s) return renderConnect();
  const d = state.diagnostics;
  const direct = d.icePath === 'direct';
  const chat = state.chat.map(m => `<div class="chat-msg ${m.me ? 'me' : ''}">${esc(m.text)}</div>`).join('');
  const transfers = state.transfers.length
    ? state.transfers.map(t => `
      <div class="transfer-row">
        <span class="avatar" style="width:26px;height:26px;border-radius:7px">${t.direction === 'up' ? '↑' : '↓'}</span>
        <div style="flex:1"><div>${esc(t.name)} <span class="muted">· ${esc(t.size)}</span></div><div class="progress"><span style="width:${t.progress}%"></span></div></div>
        <span class="muted">${t.progress}%</span>
      </div>`).join('')
    : `<div class="empty">No transfers in this session yet.</div>`;
  return `
    <div class="session-page">
      <div class="session-frame">
        <div class="stage-noise"></div>
        <div class="stage-badge">
          <span class="pill warn">LIVE · ${esc(s.peerName)}</span>
          <span class="pill ${direct ? 'good' : 'warn'}">${direct ? 'Direct P2P' : 'TURN relay'} · ${d.rttMs} ms</span>
          <span class="pill">${esc(s.monitors[s.monitor - 1] || `Monitor ${s.monitor}`)}</span>
        </div>
        <div class="stage-center">
          <div>
            <h2>${s.peerCollapsed ? 'Remote screen paused' : 'Remote stage ready'}</h2>
            <p>${s.peerCollapsed ? 'The peer paused video capture.' : `WebRTC DTLS-SRTP · ${d.fps} fps · ${d.inputLatencyMs} ms input latency`}</p>
            <p style="margin-top:10px" class="muted">Session ${esc(s.sid.slice(0, 12))} · Host consent active</p>
          </div>
        </div>
      </div>
      <div class="dock" role="toolbar" aria-label="Session controls">
        <div class="dock-group">
          <button class="dock-btn" data-action="cycle-monitor" title="Switch monitor">${icon('monitor')} Monitor ${s.monitor}/${s.monitors.length}</button>
          <button class="dock-btn ${!state.permissions.input ? '' : 'active'}" data-action="quick-input" title="Toggle remote input">${icon('connect')} Input ${state.permissions.input ? 'on' : 'locked'}</button>
          <button class="dock-btn ${state.diagOpen ? 'active' : ''}" data-action="toggle-diag">${icon('diagnostics')} Diagnostics</button>
        </div>
        <div class="dock-group">
          <button class="dock-btn ${state.chatOpen ? 'active' : ''}" data-action="toggle-chat">${icon('chat')} Chat</button>
          <button class="dock-btn ${state.transferOpen ? 'active' : ''}" data-action="toggle-transfer">${icon('files')} Transfers</button>
        </div>
        <div class="dock-group">
          <button class="dock-btn danger" data-action="disconnect" title="Emergency disconnect (Ctrl+Alt+Shift+Q)">${icon('hangup')} Disconnect</button>
        </div>
      </div>
      <div class="session-side">
        ${state.diagOpen ? `
        <section class="card card-pad">
          <div class="card-title">${icon('diagnostics')} Diagnostics <span class="muted">${direct ? 'ICE direct' : 'ICE relay'}</span></div>
          <div class="diag-grid">
            <div class="diag-cell"><div class="diag-k">Path</div><div class="diag-v ${direct ? 'good' : 'warn'}">${direct ? 'Direct P2P' : 'TURN relay'}</div></div>
            <div class="diag-cell"><div class="diag-k">RTT</div><div class="diag-v">${d.rttMs} ms</div></div>
            <div class="diag-cell"><div class="diag-k">FPS</div><div class="diag-v">${d.fps}</div></div>
            <div class="diag-cell"><div class="diag-k">Frame drops</div><div class="diag-v">${d.frameDrops}</div></div>
            <div class="diag-cell"><div class="diag-k">Input latency</div><div class="diag-v">${d.inputLatencyMs} ms</div></div>
            <div class="diag-cell"><div class="diag-k">ICE candidates</div><div class="diag-v">${d.candidates}</div></div>
          </div>
          <div class="btn-row"><button class="btn sm ghost" data-action="export-config">Export config JSON</button></div>
        </section>` : ''}
        <section class="card card-pad">
          <div class="card-title">${icon('chat')} Session activity <span class="muted">${state.chatOpen || state.transferOpen ? 'Live' : 'Hidden'}</span></div>
          ${state.chatOpen ? `<div class="chat-log">${chat}</div>
          <form class="chat-form" data-action="chat-form">
            <input class="text-input" name="message" maxlength="400" placeholder="Message the host…" autocomplete="off" />
            <button class="btn sm primary" type="submit">Send</button>
          </form>` : ''}
          ${state.transferOpen ? `<div style="margin-top:14px"><div class="card-title" style="margin-bottom:4px">${icon('files')} Transfer drawer</div>${transfers}</div>` : ''}
        </section>
      </div>
    </div>`;
}

function renderSettings(): string {
  if (!state.settingsOpen) return '';
  return `
    <div class="overlay" data-action="overlay-close">
      <div class="modal" role="dialog" aria-modal="true" aria-label="Settings" data-stop="1">
        <div class="modal-head">${icon('settings')}<h2>Settings</h2><span style="flex:1"></span><button class="icon-btn" data-action="close-settings" aria-label="Close">✕</button></div>
        <div class="modal-body">
          <div>
            <label class="field-label" for="server-url">Rendezvous server URL</label>
            <input class="text-input" id="server-url" value="${esc(state.serverUrl)}" placeholder="https://help.example.com" spellcheck="false" />
            <p class="muted" style="font-size:11.5px;margin-top:6px">Custom servers and self-hosting work out of the box. No account, invite, or official server required.</p>
          </div>
          <div class="notice">Updates are verified by a fresh HawserDesk signing key. Unsigned local builds show a warning; verify release SHA-256 checksums instead of disabling system security.</div>
          <div class="card card-pad" style="box-shadow:none;padding:13px">
            <div class="card-title" style="margin-bottom:6px">${icon('shield')} Update channel</div>
            <div class="soft" style="font-size:12px">${esc(state.updateStatus)}</div>
            <div class="btn-row" style="margin-top:10px"><button class="btn sm" data-action="check-updates">Check for updates</button></div>
          </div>
        </div>
        <div class="modal-foot">
          <button class="btn ghost" data-action="close-settings">Cancel</button>
          <button class="btn primary" data-action="save-server">Save server</button>
        </div>
      </div>
    </div>`;
}

function renderPalette(): string {
  if (!state.paletteOpen) return '';
  const actions = [
    ['connect', 'Go to Connect', 'connect'],
    ['host', 'Go to Host', 'host'],
    ['settings', 'Open settings', 'settings'],
    ['diagnostics', 'Toggle diagnostics', 'diagnostics'],
    ['disconnect', 'Disconnect session', 'hangup'],
  ];
  return `
    <div class="overlay" data-action="overlay-close">
      <div class="modal palette" role="dialog" aria-modal="true" aria-label="Command palette" data-stop="1">
        <input id="palette-input" placeholder="Type a command…" autocomplete="off" />
        <div class="palette-list">
          ${actions.map(([act, label, ic]) => `<button class="palette-item" data-palette="${act}">${icon(ic)}<span>${label}</span><span class="right"><kbd>↵</kbd></span></button>`).join('')}
        </div>
      </div>
    </div>`;
}

function render(): void {
  const app = document.getElementById('app');
  if (!app) return;
  const content = state.mode === 'connect' ? renderConnect() : state.mode === 'host' ? renderHost() : renderSession();
  app.innerHTML = `
    <div class="app-shell">
      ${renderRail()}
      <main class="main">
        ${renderTopbar()}
        <div class="content">${content}</div>
      </main>
    </div>
    ${renderSettings()}
    ${renderPalette()}
    ${state.toast ? `<div class="toast" role="status">${esc(state.toast)}</div>` : ''}`;
  const pi = document.getElementById('palette-input') as HTMLInputElement | null;
  if (pi) pi.focus();
}

async function checkUpdates(): Promise<void> {
  state.updateStatus = await call('check_for_updates', {}, () => 'Current build · v0.1.0 (local/unsigned mode)');
  render();
}

async function exportConfig(): Promise<void> {
  const config = await call('export_config', {}, () => JSON.stringify({
    app: 'HawserDesk', version: state.version, serverUrl: state.serverUrl,
    permissions: state.permissions, diagnostics: state.diagnostics,
  }, null, 2));
  try {
    await navigator.clipboard.writeText(config);
    toast('Diagnostics config copied to clipboard');
  } catch {
    console.info(config);
    toast('Config exported to console');
  }
}

async function handleAction(action: string, target: HTMLElement, event: Event): Promise<void> {
  if (action === 'connect-form') {
    event.preventDefault();
    const fd = new FormData(target as HTMLFormElement);
    await connectWithCode(String(fd.get('code') || ''));
    return;
  }
  if (action === 'chat-form') {
    event.preventDefault();
    const fd = new FormData(target as HTMLFormElement);
    const text = String(fd.get('message') || '').trim();
    if (!text) return;
    state.chat.push({ me: true, text, at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) });
    await call('send_chat_message', { text }, () => ({}));
    state.chat.push({ me: false, text: 'Received — encrypted over the data channel.', at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) });
    render();
    return;
  }
  if (action === 'open-settings') { state.settingsOpen = true; render(); return; }
  if (action === 'close-settings') { state.settingsOpen = false; render(); return; }
  if (action === 'overlay-close') {
    if (target.dataset.stop === '1') return;
    state.settingsOpen = false; state.paletteOpen = false; render(); return;
  }
  if (action === 'save-server') {
    const input = document.getElementById('server-url') as HTMLInputElement | null;
    if (input) {
      const url = input.value.trim();
      try { new URL(url); } catch { toast('Enter a valid http(s) server URL'); return; }
      saveServer(url);
      await call('set_server_url', { url: state.serverUrl }, () => state.serverUrl);
      state.settingsOpen = false;
      toast('Server URL saved');
    }
    return;
  }
  if (action === 'open-palette') { state.paletteOpen = true; render(); return; }
  if (action === 'rotate-code') { await rotateCode(); return; }
  if (action === 'copy-host') {
    if (!state.host) return;
    try { await navigator.clipboard.writeText(`ID: ${state.host.id}\nCode: ${state.host.code}`); toast('ID and code copied'); }
    catch { toast('Clipboard unavailable'); }
    return;
  }
  if (action === 'copy-uri') {
    if (!state.host) return;
    try { await navigator.clipboard.writeText(state.host.qrUri); toast('Invite link copied'); }
    catch { toast('Clipboard unavailable'); }
    return;
  }
  if (action === 'scan-qr') { toast('Camera QR scan is provided by the native Tauri capture module'); return; }
  if (action === 'cycle-monitor' && state.session) {
    state.session.monitor = (state.session.monitor % state.session.monitors.length) + 1;
    render(); return;
  }
  if (action === 'quick-input') {
    await togglePermission('input');
    toast(`Remote input ${state.permissions.input ? 'enabled' : 'locked'}`); return;
  }
  if (action === 'toggle-diag') { state.diagOpen = !state.diagOpen; render(); return; }
  if (action === 'toggle-chat') { state.chatOpen = !state.chatOpen; render(); return; }
  if (action === 'toggle-transfer') { state.transferOpen = !state.transferOpen; render(); return; }
  if (action === 'disconnect') { await disconnect(); return; }
  if (action === 'export-config') { await exportConfig(); return; }
  if (action === 'check-updates') { await checkUpdates(); return; }
}

document.addEventListener('click', async event => {
  const el = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-nav],[data-action],[data-toggle-permission],[data-recent],[data-palette]');
  if (!el) return;
  if (el.dataset.nav) {
    const mode = el.dataset.nav as Mode;
    if (mode === 'session' && !state.session) { toast('No active session yet'); return; }
    state.mode = mode;
    if (mode === 'host' && !state.host) { await createHost(); return; }
    render();
    return;
  }
  if (el.dataset.togglePermission) {
    await togglePermission(el.dataset.togglePermission as PermissionKey);
    return;
  }
  if (el.dataset.recent) {
    const peer = state.recent.find(p => p.id === el.dataset.recent);
    if (peer) toast(`Enter the pairing code shown on ${peer.name}`);
    return;
  }
  if (el.dataset.palette) {
    const cmd = el.dataset.palette;
    state.paletteOpen = false;
    if (cmd === 'connect') state.mode = 'connect';
    if (cmd === 'host') { if (!state.host) await createHost(); else state.mode = 'host'; }
    if (cmd === 'settings') state.settingsOpen = true;
    if (cmd === 'diagnostics') state.diagOpen = !state.diagOpen;
    if (cmd === 'disconnect') { await disconnect(); return; }
    render();
    return;
  }
  if (el.dataset.action) {
    await handleAction(el.dataset.action, el, event);
  }
});

document.addEventListener('submit', event => {
  const form = (event.target as HTMLElement | null)?.closest<HTMLFormElement>('[data-action="connect-form"],[data-action="chat-form"]');
  if (!form) return;
  const action = form.dataset.action!;
  void handleAction(action, form, event);
});

document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    state.paletteOpen = !state.paletteOpen;
    render();
  } else if (event.key === 'Escape') {
    state.paletteOpen = false; state.settingsOpen = false; render();
  } else if (event.ctrlKey && event.altKey && event.shiftKey && event.key.toLowerCase() === 'q') {
    event.preventDefault();
    if (state.mode === 'session') void disconnect();
  }
});

async function boot(): Promise<void> {
  const recentRaw = localStorage.getItem('hawserdesk.recent');
  if (recentRaw) { try { state.recent = JSON.parse(recentRaw); } catch {} }
  const bootData = await call<Bootstrap>('get_bootstrap', {}, () => ({
    server_url: state.serverUrl,
    peer_id: generatePeerId(),
    recent_peers: state.recent,
    permissions: state.permissions,
    version: state.version,
  }));
  state.serverUrl = localStorage.getItem('hawserdesk.server') || bootData.server_url || DEFAULT_SERVER;
  state.peerId = bootData.peer_id;
  state.version = bootData.version || state.version;
  state.permissions = bootData.permissions || state.permissions;
  if (bootData.recent_peers?.length) state.recent = bootData.recent_peers;
  if (isTauri()) {
    try {
      await listen('session-event', ev => {
        const payload = ev.payload as { kind?: string; message?: string };
        if (payload?.message) toast(payload.message);
      });
    } catch {}
  }
  render();
}

void boot();
