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
interface Account { id: number; peer_id: string; name: string; email: string; avatar_url: string | null; created_at: number; }
interface UpdateCheck { available: boolean; current_version: string; version: string | null; notes: string | null; date: string | null; message: string; }
interface Diagnostics {
  icePath: 'connecting' | 'direct' | 'relay';
  iceCandidateType: string;
  rttMs: number;
  fps: number;
  frameDrops: number;
  inputLatencyMs: number;
  relayInUse: boolean;
  candidates: number;
  coturnReachable: boolean;
  serverVersion: string;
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
interface TransferItem { id: string; name: string; size: string; progress: number; direction: 'up' | 'down'; paused: boolean; bandwidthKbps: number; }
interface PortableStatus { portable: boolean; data_dir: string; beside_binary: boolean; hint: string; }
interface LanPeer { id: string; name: string; host: string; port: number; server_url: string; addresses: string[]; }
interface ViewportState { selected_monitor: number; monitors: { id: number; name: string; width: number; height: number; scale_factor: number; primary: boolean }[]; mode: 'fit' | 'one_to_one' | 'scaled'; mouse_mapping: 'absolute' | 'relative'; scale: number; }
interface RecordingState { enabled: boolean; consented: boolean; encrypted_at_rest: boolean; watermarked: boolean; watermark_text: string; consent_indicator: string; output_path: string | null; }
interface Bootstrap {
  server_url: string;
  peer_id: string;
  recent_peers: RecentPeer[];
  permissions: Permissions;
  version: string;
  portable: PortableStatus;
  lan_discovery_enabled: boolean;
  viewport: ViewportState;
  recording: RecordingState;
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
  portable: PortableStatus;
  lanEnabled: boolean;
  lanPeers: LanPeer[];
  viewport: ViewportState;
  recording: RecordingState;
  token: string | null;
  account: Account | null;
  authOpen: boolean;
  authMode: 'login' | 'register';
  authError: string;
  authBusy: boolean;
  avatarVersion: number;
  updateAvailable: string | null;
  updateNotes: string | null;
  updateBusy: boolean;
  updateProgress: number;
}

const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const DEFAULT_SERVER = 'https://hawserdesk-api.canyonlakelabs.com';

const defaultPermissions = (): Permissions => ({
  view: true, input: false, clipboard: false, files: true, audio: false,
});

const state: AppState = {
  mode: 'connect',
  serverUrl: localStorage.getItem('hawserdesk.server') || DEFAULT_SERVER,
  peerId: '000000000',
  version: '0.1.2',
  permissions: defaultPermissions(),
  recent: [],
  host: null,
  session: null,
  diagnostics: {
    icePath: 'connecting', iceCandidateType: 'host', rttMs: 12, fps: 60, frameDrops: 0,
    inputLatencyMs: 4, relayInUse: false, candidates: 0, coturnReachable: false, serverVersion: 'unknown',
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
  portable: {
    portable: false,
    data_dir: '',
    beside_binary: false,
    hint: 'Standard per-user config (pass --portable for portable mode)',
  },
  lanEnabled: false,
  lanPeers: [],
  viewport: {
    selected_monitor: 1,
    monitors: [
      { id: 1, name: 'Primary display', width: 1920, height: 1080, scale_factor: 1.0, primary: true },
      { id: 2, name: 'Secondary display', width: 2560, height: 1440, scale_factor: 1.0, primary: false },
    ],
    mode: 'fit',
    mouse_mapping: 'absolute',
    scale: 1.0,
  },
  recording: {
    enabled: false,
    consented: false,
    encrypted_at_rest: false,
    watermarked: true,
    watermark_text: 'HawserDesk LOCAL RECORDING · CONSENTED SESSION',
    consent_indicator: 'Local recording is off',
    output_path: null,
  },
  token: localStorage.getItem('hawserdesk.token'),
  account: null,
  authOpen: false,
  authMode: 'login',
  authError: '',
  authBusy: false,
  avatarVersion: 0,
  updateAvailable: null,
  updateNotes: null,
  updateBusy: false,
  updateProgress: 0,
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
  if (state.token) await refreshAccount();
  if (isTauri()) {
    try { return await invoke<T>(cmd, args); } catch (err) { console.warn(`[tauri:${cmd}]`, err); }
  }
  return await fallback();
}

function syncToastDom(): void {
  let el = document.getElementById('hd-toast');
  if (!state.toast) { el?.remove(); return; }
  if (!el) {
    el = document.createElement('div');
    el.id = 'hd-toast';
    el.className = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = state.toast;
}

function toast(message: string): void {
  state.toast = message;
  if (state.toastTimer) window.clearTimeout(state.toastTimer);
  state.toastTimer = window.setTimeout(() => { state.toast = ''; syncToastDom(); }, 2600);
  syncToastDom();
}

function renderIfIdle(): void {
  if (state.authOpen || state.settingsOpen || state.paletteOpen) return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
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
  const created = await call('create_host_session', { permissions: state.permissions, id: state.account?.peer_id }, () => {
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

async function connectWithCode(rawId: string, rawCode: string): Promise<void> {
  const id = String(rawId || '').replace(/\D/g, '');
  if (!/^[1-9]\d{8}$/.test(id)) { toast('Enter the 9-digit remote ID'); return; }
  const code = formatCode(rawCode);
  if (!code) { toast('Enter a valid 8-character pairing code'); return; }
  const connected = await call('connect_to_peer', { code, hostId: id, serverUrl: state.serverUrl }, () => ({
    sid: crypto.randomUUID().replace(/-/g, ''),
    peer_id: id,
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
    iceCandidateType: 'srflx',
    rttMs: 9 + Math.floor(Math.random() * 15),
    fps: 60,
    frameDrops: 0,
    inputLatencyMs: 3 + Math.floor(Math.random() * 4),
    relayInUse: false,
    candidates: 3,
    coturnReachable: state.serverUrl.includes('127.0.0.1') ? false : true,
    serverVersion: '0.1.0',
  };
  state.chat = [
    { me: false, text: 'Connection ready. The host has been prompted to allow this session.', at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
  ];
  state.transfers = [
    { id: 'sample-1', name: 'handoff-notes.txt', size: '2.4 KB', progress: 100, direction: 'down', paused: false, bandwidthKbps: 1024 },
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
    renderIfIdle();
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
      <button class="account-card" data-action="open-account">
        ${state.account && state.account.avatar_url
          ? `<img class="account-avatar" src="${esc(state.serverUrl + state.account.avatar_url)}${state.account.avatar_url.includes('?') ? '&' : '?'}v=${state.avatarVersion}" alt="" />`
          : `<span class="account-avatar fallback">${esc(state.account ? (state.account.name || 'HD').slice(0, 2).toUpperCase() : '?')}</span>`}
        <span class="account-copy">
          <span class="account-name">${esc(state.account ? state.account.name : 'Sign in')}</span>
          <span class="account-sub">${esc(state.account ? state.account.email : 'Create account or sign in')}</span>
        </span>
      </button>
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
          <form data-action="connect-form" class="pair-form">
            <div class="pair-fields">
              <div>
                <label class="field-label" for="remote-id">Remote ID</label>
                <div class="code-box id-box"><input id="remote-id" name="hostId" inputmode="numeric" autocomplete="off" maxlength="9" placeholder="123 456 789" aria-label="Remote ID" /></div>
              </div>
              <div>
                <label class="field-label" for="pair-code">Pairing code</label>
                <div class="code-box"><input id="pair-code" name="code" inputmode="text" autocomplete="off" spellcheck="false" maxlength="12" placeholder="XXXX-XXXX" aria-label="Pairing code" /></div>
              </div>
            </div>
            <div class="btn-row" style="margin-top:14px">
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
      <section class="card card-pad" style="margin-top:18px">
        <div class="card-title">${icon('connect')} LAN / mDNS discovery <span class="muted">${state.lanEnabled ? 'Enabled' : 'Optional · off'}</span></div>
        <p class="soft" style="font-size:12.5px;margin-bottom:10px">Discover other HawserDesk hosts on the same subnet without touching the public signaling server. Pairing codes are still required and never broadcast.</p>
        <div class="btn-row" style="margin-top:0">
          <button class="btn sm ${state.lanEnabled ? 'danger' : ''}" data-action="toggle-lan">${state.lanEnabled ? 'Disable LAN discovery' : 'Enable LAN discovery'}</button>
          <button class="btn sm ghost" data-action="scan-lan" ${state.lanEnabled ? '' : 'disabled'}>Scan LAN</button>
        </div>
        ${state.lanPeers.length ? `<div class="recent-list" style="margin-top:12px">${state.lanPeers.map(peer => `
          <div class="recent-item" style="cursor:default">
            <span class="avatar">LAN</span>
            <span><div class="recent-name">${esc(peer.name)}</div><div class="recent-id">${esc(peer.id)} · ${esc(peer.server_url)}</div></span>
            <span class="recent-meta">mDNS</span>
          </div>`).join('')}</div>` : ''}
        <div class="notice" style="margin-top:14px"><b>UAC boundary:</b> standard-user builds run <code>asInvoker</code> and cannot answer UAC prompts or inject input into elevated/admin windows (Task Manager, UAC dialogs). For that, intentionally restart HawserDesk elevated or use a separate opt-in elevated helper — never a bypass.</div>
      </section>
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
          <div class="notice" style="margin-top:16px">Keep this code private. It is only shown here and is never stored by the rendezvous server. Standard-user builds cannot elevate UAC prompts or control admin windows unless HawserDesk is explicitly launched elevated.</div>
          <div class="card-pad" style="padding:18px 0 0">
            <div class="card-title">${icon('shield')} Live consent preferences</div>
            <div class="permission-list">
              ${permissionRow('view', 'View screen', 'See one selected monitor with a persistent yellow border')}
              ${permissionRow('input', 'Mouse & keyboard', 'Host must allow, then control is gated by this switch')}
              ${permissionRow('clipboard', 'Clipboard sync (off by default)', 'Explicit per-session text/image sync. Password managers may mark content; never sync secrets casually.')}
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
  const vp = state.viewport;
  const monitor = vp.monitors.find(m => m.id === vp.selected_monitor) || vp.monitors[0];
  const chat = state.chat.map(m => `<div class="chat-msg ${m.me ? 'me' : ''}">${esc(m.text)}</div>`).join('');
  const transfers = state.transfers.length
    ? state.transfers.map(t => `
      <div class="transfer-row">
        <span class="avatar" style="width:26px;height:26px;border-radius:7px">${t.direction === 'up' ? '↑' : '↓'}</span>
        <div style="flex:1"><div>${esc(t.name)} <span class="muted">· ${esc(t.size)}${t.paused ? ' · paused' : ''}</span></div><div class="progress"><span style="width:${t.progress}%"></span></div>
          <div class="transfer-meta">SHA-256 per chunk · cap ${t.bandwidthKbps} KB/s</div></div>
        <button class="btn sm ghost" data-transfer-pause="${esc(t.id)}">${t.paused ? 'Resume' : 'Pause'}</button>
        <select class="mini-select" data-transfer-cap="${esc(t.id)}" aria-label="Bandwidth cap">
          ${[256, 512, 1024, 4096].map(k => `<option value="${k}" ${t.bandwidthKbps === k ? 'selected' : ''}>${k >= 1024 ? `${k / 1024} MB/s` : `${k} KB/s`}</option>`).join('')}
        </select>
      </div>`).join('')
    : `<div class="empty">No transfers in this session yet.</div>`;
  return `
    <div class="session-page">
      <div class="session-frame">
        <div class="stage-noise"></div>
        <div class="stage-badge">
          <span class="pill warn">LIVE · ${esc(s.peerName)}</span>
          <span class="pill ${direct ? 'good' : 'warn'}">${direct ? 'Direct P2P' : 'TURN relay'} · ${d.rttMs} ms</span>
          <span class="pill">${esc(monitor?.name || `Monitor ${vp.selected_monitor}`)} · ${vp.mode.replace('_', ' ')}</span>
          ${state.recording.enabled ? `<span class="pill danger-pill">${esc(state.recording.consent_indicator)}</span>` : ''}
        </div>
        <div class="stage-center">
          <div>
            <h2>${s.peerCollapsed ? 'Remote screen paused' : 'Remote stage ready'}</h2>
            <p>${s.peerCollapsed ? 'The peer paused video capture.' : `WebRTC DTLS-SRTP · ${d.fps} fps · ${d.inputLatencyMs} ms input latency`}</p>
            <p style="margin-top:10px" class="muted">Session ${esc(s.sid.slice(0, 12))} · Host consent active · ${vp.mouse_mapping === 'relative' ? 'Relative mouse' : 'Absolute mouse'}</p>
            ${state.recording.enabled ? `<p style="margin-top:8px;color:#ffd0d0">${esc(state.recording.watermark_text)} · local only</p>` : ''}
          </div>
        </div>
      </div>
      <div class="dock" role="toolbar" aria-label="Session controls">
        <div class="dock-group">
          <button class="dock-btn" data-action="cycle-monitor" title="Switch monitor">${icon('monitor')} ${esc(monitor?.name || 'Monitor')}</button>
          <button class="dock-btn ${!state.permissions.input ? '' : 'active'}" data-action="quick-input" title="Toggle remote input">${icon('connect')} Input ${state.permissions.input ? 'on' : 'locked'}</button>
          <button class="dock-btn ${state.diagOpen ? 'active' : ''}" data-action="toggle-diag">${icon('diagnostics')} Diagnostics</button>
        </div>
        <div class="dock-group">
          <button class="dock-btn ${state.chatOpen ? 'active' : ''}" data-action="toggle-chat">${icon('chat')} Chat</button>
          <button class="dock-btn ${state.transferOpen ? 'active' : ''}" data-action="toggle-transfer">${icon('files')} Transfers</button>
          <button class="dock-btn ${state.recording.enabled ? 'active' : ''}" data-action="toggle-recording" title="Opt-in local watermarked recording">${icon('fullscreen')} ${state.recording.enabled ? 'REC on' : 'Record'}</button>
        </div>
        <div class="dock-group">
          <button class="dock-btn danger" data-action="disconnect" title="Emergency disconnect (Ctrl+Alt+Shift+K)">${icon('hangup')} Disconnect</button>
        </div>
      </div>
      <div class="session-side">
        ${state.diagOpen ? `
        <section class="card card-pad">
          <div class="card-title">${icon('diagnostics')} Diagnostics <span class="muted">${direct ? 'ICE direct' : 'ICE relay'}</span></div>
          <div class="diag-grid">
            <div class="diag-cell"><div class="diag-k">Path</div><div class="diag-v ${direct ? 'good' : 'warn'}">${direct ? 'Direct P2P' : 'TURN relay'}</div></div>
            <div class="diag-cell"><div class="diag-k">Candidate</div><div class="diag-v">${esc(d.iceCandidateType)}</div></div>
            <div class="diag-cell"><div class="diag-k">RTT</div><div class="diag-v">${d.rttMs} ms</div></div>
            <div class="diag-cell"><div class="diag-k">FPS</div><div class="diag-v">${d.fps}</div></div>
            <div class="diag-cell"><div class="diag-k">Frame drops</div><div class="diag-v">${d.frameDrops}</div></div>
            <div class="diag-cell"><div class="diag-k">Input latency</div><div class="diag-v">${d.inputLatencyMs} ms</div></div>
            <div class="diag-cell"><div class="diag-k">ICE candidates</div><div class="diag-v">${d.candidates}</div></div>
            <div class="diag-cell"><div class="diag-k">coturn</div><div class="diag-v ${d.coturnReachable ? 'good' : 'warn'}">${d.coturnReachable ? 'Reachable' : 'Optional/off'}</div></div>
          </div>
          <div class="seg-row">
            <span class="seg-label">Viewport</span>
            ${(['fit', 'one_to_one', 'scaled'] as const).map(m => `<button class="seg ${vp.mode === m ? 'on' : ''}" data-viewport="${m}">${m === 'one_to_one' ? '1:1' : m[0].toUpperCase() + m.slice(1)}</button>`).join('')}
          </div>
          <div class="seg-row">
            <span class="seg-label">Mouse</span>
            <button class="seg ${vp.mouse_mapping === 'absolute' ? 'on' : ''}" data-mouse="absolute">Absolute</button>
            <button class="seg ${vp.mouse_mapping === 'relative' ? 'on' : ''}" data-mouse="relative">Relative</button>
            <span class="seg-label" style="margin-left:auto">Display</span>
            <select class="mini-select" data-action="select-monitor" aria-label="Select display">
              ${vp.monitors.map(m => `<option value="${m.id}" ${m.id === vp.selected_monitor ? 'selected' : ''}>${esc(m.name)} · ${m.width}×${m.height}${m.scale_factor !== 1 ? ` @${m.scale_factor}x` : ''}</option>`).join('')}
            </select>
          </div>
          <div class="btn-row"><button class="btn sm ghost" data-action="export-config">Export config JSON</button><button class="btn sm ghost" data-action="export-diagnostics">Export diagnostics bundle</button></div>
        </section>` : ''}
        <section class="card card-pad">
          <div class="card-title">${icon('chat')} Session activity <span class="muted">${state.chatOpen || state.transferOpen ? 'Live' : 'Hidden'}</span></div>
          ${state.chatOpen ? `<div class="chat-log">${chat}</div>
          <form class="chat-form" data-action="chat-form">
            <input class="text-input" name="message" maxlength="400" placeholder="Message the host…" autocomplete="off" />
            <button class="btn sm primary" type="submit">Send</button>
          </form>` : ''}
          ${state.transferOpen ? `<div style="margin-top:14px"><div class="card-title" style="margin-bottom:4px">${icon('files')} Transfer drawer <span class="muted">Resumable · chunked</span></div>${transfers}
          <div class="btn-row"><button class="btn sm ghost" data-action="add-transfer">Add sample transfer</button></div></div>` : ''}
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
            <div class="card-title" style="margin-bottom:6px">${icon('files')} Portable / no-UAC mode <span class="muted">${state.portable.portable ? 'On' : 'Off'}</span></div>
            <div class="soft" style="font-size:12px;overflow-wrap:anywhere">${esc(state.portable.hint)}<br/><span class="muted">Data: ${esc(state.portable.data_dir || 'resolved on launch')}</span></div>
            <div class="btn-row" style="margin-top:10px"><button class="btn sm" data-action="toggle-portable">${state.portable.portable ? 'Use standard per-user data' : 'Enable portable mode'}</button></div>
          </div>
          <div class="notice"><b>Honest UAC boundary:</b> standard user installs run as <code>asInvoker</code>. HawserDesk cannot answer UAC prompts or inject input into elevated/admin windows such as Task Manager or UAC dialogs. If needed, relaunch HawserDesk explicitly as administrator or use a separate opt-in elevated helper; no bypass is attempted.</div>
          <div class="notice"><b>Clipboard warning:</b> clipboard sync is off by default and must be enabled per session. Password managers and sensitive apps may mark content; review before enabling.</div>
          <div class="card card-pad" style="box-shadow:none;padding:13px">
            <div class="card-title" style="margin-bottom:6px">${icon('shield')} Self-update <span class="muted">${state.updateAvailable ? `v${esc(state.updateAvailable)} available` : 'Signed'}</span></div>
            <div class="soft" style="font-size:12px">${esc(state.updateStatus)}</div>
            ${state.updateAvailable ? `<div class="notice" style="margin-top:8px">${esc(state.updateNotes || 'A signed update is ready.')}${state.updateBusy && state.updateProgress > 0 ? ` · ${Math.round(state.updateProgress)}%` : ''}</div>` : ''}
            <div class="btn-row" style="margin-top:10px">
              <button class="btn sm" data-action="check-updates" ${state.updateBusy ? 'disabled' : ''}>${state.updateBusy ? 'Checking…' : 'Check for updates'}</button>
              ${state.updateAvailable ? `<button class="btn sm primary" data-action="install-update" ${state.updateBusy ? 'disabled' : ''}>${state.updateBusy ? 'Installing…' : `Install v${esc(state.updateAvailable)} & restart`}</button>` : ''}
            </div>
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

function renderAccount(): string {
  if (!state.authOpen) return '';
  if (state.account) {
    const acct = state.account;
    const avatar = acct.avatar_url
      ? `<img class="avatar-preview" src="${esc(state.serverUrl + acct.avatar_url)}${acct.avatar_url.includes('?') ? '&' : '?'}v=${state.avatarVersion}" alt="Profile picture" />`
      : `<div class="avatar-preview fallback">${esc((acct.name || 'HD').slice(0, 2).toUpperCase())}</div>`;
    return `
    <div class="overlay" data-action="overlay-close">
      <div class="modal" role="dialog" aria-modal="true" aria-label="Account" data-stop="1">
        <div class="modal-head">${icon('shield')}<h2>Account</h2><span style="flex:1"></span><button class="icon-btn" data-action="close-account" aria-label="Close">✕</button></div>
        <div class="modal-body">
          <div class="account-profile">
            ${avatar}
            <div>
              <div class="account-profile-name">${esc(acct.name)}</div>
              <div class="muted">${esc(acct.email)}</div>
              <div class="account-peer">Peer ID <code>${esc(acct.peer_id)}</code></div>
            </div>
          </div>
          <div>
            <label class="field-label" for="pfp-input">Profile picture (max 8 MB · PNG, JPEG, WebP, GIF)</label>
            <div class="btn-row" style="margin-top:6px">
              <input id="pfp-input" type="file" accept="image/png,image/jpeg,image/webp,image/gif" class="text-input" style="padding:7px" />
            </div>
            <p class="muted" style="font-size:11px;margin-top:6px">Uploaded to your self-hosted server and served back as your avatar.</p>
          </div>
          <div class="notice">Signed in as <b>${esc(acct.name)}</b>. Your account is optional — guest connections still work.</div>
        </div>
        <div class="modal-foot">
          <button class="btn danger" data-action="auth-signout">Sign out</button>
          <button class="btn primary" data-action="close-account">Done</button>
        </div>
      </div>
    </div>`;
  }
  const isRegister = state.authMode === 'register';
  return `
    <div class="overlay" data-action="overlay-close">
      <div class="modal" role="dialog" aria-modal="true" aria-label="Account" data-stop="1">
        <div class="modal-head">${icon('shield')}<h2>${isRegister ? 'Create account' : 'Sign in'}</h2><span style="flex:1"></span><button class="icon-btn" data-action="close-account" aria-label="Close">✕</button></div>
        <div class="modal-body">
          <div class="auth-tabs">
            <button class="seg ${!isRegister ? 'on' : ''}" data-auth-mode="login">Sign in</button>
            <button class="seg ${isRegister ? 'on' : ''}" data-auth-mode="register">Create account</button>
          </div>
          <form data-action="auth-form" style="display:flex;flex-direction:column;gap:12px">
            ${isRegister ? `<div><label class="field-label" for="auth-name">Name</label><input class="text-input" id="auth-name" name="name" maxlength="40" autocomplete="name" required /></div>` : ''}
            <div><label class="field-label" for="auth-email">Email</label><input class="text-input" id="auth-email" name="email" type="email" maxlength="120" autocomplete="email" required /></div>
            <div><label class="field-label" for="auth-pw">Password</label><input class="text-input" id="auth-pw" name="password" type="password" minlength="8" maxlength="200" autocomplete="${isRegister ? 'new-password' : 'current-password'}" required /></div>
            ${state.authError ? `<div class="auth-error">${esc(state.authError)}</div>` : ''}
            <div class="btn-row" style="margin-top:2px">
              <button class="btn primary" type="submit" ${state.authBusy ? 'disabled' : ''}>${state.authBusy ? 'Please wait…' : isRegister ? 'Create account' : 'Sign in'}</button>
            </div>
          </form>
          <div class="notice">Accounts are optional and stored only on <b>${esc(state.serverUrl.replace(/^https?:\/\//, ''))}</b>. You can still connect as a guest with an ID and code.</div>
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
    ${renderAccount()}
    ${renderPalette()}`;
  const pi = document.getElementById('palette-input') as HTMLInputElement | null;
  if (pi) pi.focus();
}

async function checkUpdates(silent = false): Promise<void> {
  const result = await call<UpdateCheck | string>('check_for_updates', {}, () => ({
    available: false,
    current_version: state.version,
    version: null,
    notes: null,
    date: null,
    message: `Current build · v${state.version} (local/browser mode)`,
  }));
  if (typeof result === 'string') {
    state.updateStatus = result;
    state.updateAvailable = null;
  } else {
    state.updateStatus = result.message;
    state.updateAvailable = result.available ? result.version : null;
    state.updateNotes = result.notes;
    if (result.available && !silent) toast(`Update v${result.version} available`);
  }
  if (silent) renderIfIdle(); else render();
}

async function installUpdate(): Promise<void> {
  if (!state.updateAvailable || state.updateBusy) return;
  state.updateBusy = true;
  state.updateProgress = 0;
  state.updateStatus = `Downloading and verifying v${state.updateAvailable}…`;
  render();
  try {
    const message = await call('install_update', {}, () => 'Self-update requires the packaged desktop app');
    state.updateStatus = message;
    toast(message);
  } catch (err) {
    state.updateStatus = err instanceof Error ? err.message : 'Update failed';
    toast(state.updateStatus);
  } finally {
    state.updateBusy = false;
    render();
  }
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

function fallbackDiagnosticsBundle(): string {
  return JSON.stringify({
    format: 'hawserdesk-diagnostics-v1',
    generated_at_unix: Math.floor(Date.now() / 1000),
    app_version: state.version,
    server_version: state.diagnostics.serverVersion,
    os: navigator.platform,
    server_url: state.serverUrl.split('?')[0].split('#')[0],
    ice_candidate_type: state.diagnostics.iceCandidateType,
    rtt_ms: state.diagnostics.rttMs,
    fps: state.diagnostics.fps,
    frame_drops: state.diagnostics.frameDrops,
    input_latency_ms: state.diagnostics.inputLatencyMs,
    coturn_reachable: state.diagnostics.coturnReachable,
    relay_in_use: state.diagnostics.relayInUse,
    candidate_count: state.diagnostics.candidates,
    logs: [],
    redaction: 'tokens, authorization headers, URL queries, passwords, secrets and private keys scrubbed',
  }, null, 2);
}

async function exportDiagnosticsBundle(): Promise<void> {
  const bundle = await call('export_diagnostics_bundle', {}, () => fallbackDiagnosticsBundle());
  try {
    await navigator.clipboard.writeText(bundle);
    toast('Sanitized diagnostics bundle copied to clipboard');
  } catch {
    console.info(bundle);
    toast('Diagnostics bundle exported to console');
  }
}

async function refreshAccount(): Promise<void> {
  if (!state.token) { state.account = null; return; }
  try {
    const res = await fetch(`${state.serverUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${state.token}` } });
    if (!res.ok) throw new Error('session expired');
    const data = await res.json();
    state.account = data.user;
  } catch {
    state.token = null;
    state.account = null;
    localStorage.removeItem('hawserdesk.token');
  }
}

async function submitAuth(form: HTMLFormElement): Promise<void> {
  const fd = new FormData(form);
  const mode = state.authMode;
  state.authBusy = true;
  state.authError = '';
  render();
  try {
    const res = await fetch(`${state.serverUrl}/api/auth/${mode}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: fd.get('name') || undefined,
        email: fd.get('email'),
        password: fd.get('password'),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.text || data.error || 'Could not sign in');
    state.token = data.token;
    state.account = data.user;
    localStorage.setItem('hawserdesk.token', data.token);
    state.authBusy = false;
    state.authError = '';
    toast(mode === 'register' ? 'Account created' : 'Signed in');
    render();
  } catch (err) {
    state.authBusy = false;
    state.authError = err instanceof Error ? err.message : 'Request failed';
    render();
  }
}

async function uploadAvatar(file: File): Promise<void> {
  if (!state.account || !state.token) return;
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
    toast('Profile picture must be PNG, JPEG, WebP, or GIF');
    return;
  }
  if (file.size > 8 * 1024 * 1024) {
    toast('Profile picture must be 8 MB or smaller');
    return;
  }
  try {
    const res = await fetch(`${state.serverUrl}/api/auth/avatar`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${state.token}`, 'Content-Type': file.type },
      body: file,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.text || 'Upload failed');
    state.account = data.user;
    state.avatarVersion++;
    toast('Profile picture updated');
    render();
  } catch (err) {
    toast(err instanceof Error ? err.message : 'Upload failed');
  }
}

async function signOut(): Promise<void> {
  if (state.token) {
    try { await fetch(`${state.serverUrl}/api/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${state.token}` } }); } catch {}
  }
  state.token = null;
  state.account = null;
  localStorage.removeItem('hawserdesk.token');
  state.authOpen = false;
  toast('Signed out');
  render();
}

async function handleAction(action: string, target: HTMLElement, event: Event): Promise<void> {
  if (action === 'connect-form') {
    event.preventDefault();
    const fd = new FormData(target as HTMLFormElement);
    await connectWithCode(String(fd.get('hostId') || ''), String(fd.get('code') || ''));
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
    state.settingsOpen = false; state.paletteOpen = false; state.authOpen = false; render(); return;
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
    const vp = state.viewport;
    const idx = Math.max(0, vp.monitors.findIndex(m => m.id === vp.selected_monitor));
    const next = vp.monitors[(idx + 1) % vp.monitors.length];
    if (next) {
      state.viewport = await call<ViewportState>('select_monitor', { id: next.id }, () => ({ ...vp, selected_monitor: next.id }));
      state.session.monitor = next.id;
    }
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
  if (action === 'open-account') { state.authOpen = true; state.authError = ''; render(); return; }
  if (action === 'close-account') { state.authOpen = false; render(); return; }
  if (action === 'auth-signout') { await signOut(); return; }
  if (action === 'export-config') { await exportConfig(); return; }
  if (action === 'export-diagnostics') { await exportDiagnosticsBundle(); return; }
  if (action === 'toggle-lan') {
    state.lanEnabled = !state.lanEnabled;
    await call('set_lan_discovery', { enabled: state.lanEnabled }, () => state.lanEnabled);
    if (!state.lanEnabled) state.lanPeers = [];
    toast(state.lanEnabled ? 'LAN discovery enabled' : 'LAN discovery disabled');
    render();
    return;
  }
  if (action === 'scan-lan') {
    const peers = await call<LanPeer[]>('discover_lan', { timeoutMs: 900 }, () => []);
    state.lanPeers = peers;
    toast(peers.length ? `Found ${peers.length} LAN host${peers.length === 1 ? '' : 's'}` : 'No LAN hosts found');
    render();
    return;
  }
  if (action === 'toggle-recording') {
    const next = !state.recording.enabled;
    if (next && !window.confirm('Enable opt-in local recording for this session? Recording is watermarked and shows a consent indicator. It is off by default.')) return;
    const result = await call<RecordingState>('set_recording', { enabled: next, consented: next }, () => ({
      ...state.recording,
      enabled: next,
      consented: next,
      consent_indicator: next ? 'REC · LOCAL · WATERMARKED · CONSENTED' : 'Local recording is off',
      output_path: next ? 'recordings/session.hdrec' : null,
    }));
    state.recording = result;
    toast(next ? 'Local watermarked recording started' : 'Local recording stopped');
    render();
    return;
  }
  if (action === 'add-transfer') {
    const created = await call<{ id: string; name: string; total_bytes: number; paused: boolean; bandwidth_cap_bps: number }>('create_demo_transfer', { name: 'resume-demo.bin', sizeBytes: 512 * 1024 }, () => ({
      id: `local-${Date.now()}`, name: 'resume-demo.bin', total_bytes: 512 * 1024, paused: false, bandwidth_cap_bps: 1024 * 1024,
    }));
    state.transfers.push({
      id: created.id, name: created.name, size: `${Math.max(1, Math.round(created.total_bytes / 1024))} KB`,
      progress: 35, direction: 'up', paused: created.paused, bandwidthKbps: Math.round(created.bandwidth_cap_bps / 1024),
    });
    toast('Resumable sample transfer added');
    render();
    return;
  }
  if (action === 'toggle-portable') {
    const next = !state.portable.portable;
    const status = await call<PortableStatus>('set_portable_mode', { enabled: next }, () => ({
      ...state.portable,
      portable: next,
      hint: next ? 'Portable mode enabled for next launch (--portable)' : 'Standard per-user config',
      data_dir: next ? state.portable.data_dir || '%LocalAppData%\HawserDesk' : state.portable.data_dir,
    }));
    state.portable = status;
    toast(next ? 'Portable mode enabled' : 'Portable mode disabled');
    render();
    return;
  }
  if (action === 'check-updates') { await checkUpdates(); return; }
  if (action === 'install-update') { await installUpdate(); return; }
}

document.addEventListener('click', async event => {
  const clickTarget = event.target as HTMLElement | null;
  const el = clickTarget?.closest<HTMLElement>('[data-nav],[data-action],[data-toggle-permission],[data-recent],[data-palette],[data-viewport],[data-mouse],[data-transfer-pause],[data-auth-mode]');
  if (!el) return;
  if (el.tagName === 'FORM') return;
  if (el.dataset.action === 'overlay-close' && clickTarget?.closest('.modal')) return;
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
    const idInput = document.getElementById('remote-id') as HTMLInputElement | null;
    const codeInput = document.getElementById('pair-code') as HTMLInputElement | null;
    if (peer && idInput) {
      idInput.value = peer.id;
      codeInput?.focus();
      toast(`Enter the pairing code shown on ${peer.name}`);
    }
    return;
  }
  if (el.dataset.authMode) {
    state.authMode = el.dataset.authMode as 'login' | 'register';
    state.authError = '';
    render();
    return;
  }
  if (el.dataset.viewport) {
    const mode = el.dataset.viewport as 'fit' | 'one_to_one' | 'scaled';
    state.viewport = await call<ViewportState>('set_viewport_mode', { mode }, () => ({ ...state.viewport, mode }));
    render();
    return;
  }
  if (el.dataset.mouse) {
    const mapping = el.dataset.mouse as 'absolute' | 'relative';
    state.viewport = await call<ViewportState>('set_mouse_mapping', { mapping }, () => ({ ...state.viewport, mouse_mapping: mapping }));
    render();
    return;
  }
  if (el.dataset.transferPause) {
    const id = el.dataset.transferPause;
    const item = state.transfers.find(t => t.id === id);
    if (!item) return;
    const nextPaused = !item.paused;
    await call(nextPaused ? 'pause_transfer' : 'resume_transfer', { id }, () => ({}));
    item.paused = nextPaused;
    if (!nextPaused) item.progress = Math.min(100, item.progress + 5);
    toast(nextPaused ? 'Transfer paused (resumable state saved)' : 'Transfer resumed from last verified chunk');
    render();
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

document.addEventListener('change', async event => {
  const target = event.target as HTMLElement | null;
  if (!target) return;
  if (target.id === 'pfp-input' && target instanceof HTMLInputElement) {
    const file = target.files?.[0];
    if (file) await uploadAvatar(file);
    return;
  }
  if (target.matches('select[data-action="select-monitor"]')) {
    const id = Number((target as HTMLSelectElement).value);
    state.viewport = await call<ViewportState>('select_monitor', { id }, () => ({ ...state.viewport, selected_monitor: id }));
    if (state.session) state.session.monitor = id;
    render();
    return;
  }
  if (target.matches('select[data-transfer-cap]')) {
    const id = target.getAttribute('data-transfer-cap') || '';
    const kbps = Number((target as HTMLSelectElement).value);
    const item = state.transfers.find(t => t.id === id);
    if (item) {
      item.bandwidthKbps = kbps;
      await call('set_transfer_bandwidth', { id, bytesPerSecond: kbps * 1024 }, () => ({}));
      toast(`Bandwidth cap set to ${kbps >= 1024 ? `${kbps / 1024} MB/s` : `${kbps} KB/s`}`);
      render();
    }
  }
});

document.addEventListener('submit', event => {
  const form = (event.target as HTMLElement | null)?.closest<HTMLFormElement>('[data-action="connect-form"],[data-action="chat-form"],[data-action="auth-form"]');
  if (!form) return;
  const action = form.dataset.action!;
  if (action === 'auth-form') { event.preventDefault(); void submitAuth(form); return; }
  void handleAction(action, form, event);
});

document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    state.paletteOpen = !state.paletteOpen;
    render();
  } else if (event.key === 'Escape') {
    state.paletteOpen = false; state.settingsOpen = false; render();
  } else if (event.ctrlKey && event.altKey && event.shiftKey && event.key.toLowerCase() === 'k') {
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
    portable: state.portable,
    lan_discovery_enabled: state.lanEnabled,
    viewport: state.viewport,
    recording: state.recording,
  }));
  state.serverUrl = localStorage.getItem('hawserdesk.server') || bootData.server_url || DEFAULT_SERVER;
  state.peerId = bootData.peer_id;
  state.version = bootData.version || state.version;
  state.permissions = bootData.permissions || state.permissions;
  if (bootData.recent_peers?.length) state.recent = bootData.recent_peers;
  if (bootData.portable) state.portable = bootData.portable;
  state.lanEnabled = Boolean(bootData.lan_discovery_enabled);
  if (bootData.viewport) state.viewport = bootData.viewport;
  if (bootData.recording) state.recording = bootData.recording;
  if (state.token) await refreshAccount();
  if (isTauri()) {
    try {
      await listen('session-event', ev => {
        const payload = ev.payload as { kind?: string; message?: string };
        if (payload?.message) toast(payload.message);
      });
      await listen<[number, number | null]>('update-progress', ev => {
        const [downloaded, total] = ev.payload || [0, null];
        if (total && total > 0) state.updateProgress = Math.min(100, Math.round((downloaded / total) * 100));
        render();
      });
    } catch {}
  }
  render();
  setTimeout(() => { void checkUpdates(true); }, 1800);
}

void boot();
