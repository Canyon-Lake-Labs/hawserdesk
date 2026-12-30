// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
import './styles.css';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Session, type Events, type Quality, type Role } from './net';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { attachRemoteInput } from './remote-input';

const DEFAULT_SERVER = 'https://hawserdesk-api.canyonlakelabs.com';
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => $<HTMLInputElement>(id);
const store = {
  get: (k: string) => localStorage.getItem(`hawserdesk.${k}`),
  set: (k: string, v: string | null) => v === null ? localStorage.removeItem(`hawserdesk.${k}`) : localStorage.setItem(`hawserdesk.${k}`, v),
};

let session: Session | null = null;
let account: { name: string; email: string; peer_id: string } | null = null;
let statsTimer = 0;

const isTauri = '__TAURI_INTERNALS__' in window;
let shared: MediaStream | null = null;
const server = () => store.get('server') || DEFAULT_SERVER;
const random = (n: number) => crypto.getRandomValues(new Uint32Array(1))[0] % n;
const newCode = () => Array.from({ length: 8 }, () => ALPHABET[random(ALPHABET.length)]).join('');
const pretty = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;
const myId = (): string => {
  if (account) return account.peer_id;
  let id = store.get('id');
  if (!id) store.set('id', id = String(1 + random(9)) + Array.from({ length: 8 }, () => random(10)).join(''));
  return id;
};

function notice(text: string): void {
  $('notice').textContent = text;
  $('notice').hidden = !text;
}

function logLine(text: string, mine = false): HTMLLIElement {
  const li = document.createElement('li');
  li.textContent = text;
  if (mine) li.className = 'me';
  $('log').append(li);
  li.scrollIntoView({ block: 'end' });
  return li;
}

async function setFullscreen(on: boolean): Promise<void> {
  try {
    if ('__TAURI_INTERNALS__' in window) await getCurrentWindow().setFullscreen(on);
    else if (on) await document.documentElement.requestFullscreen();
    else if (document.fullscreenElement) await document.exitFullscreen();
  } catch { return; }
  document.body.classList.toggle('full', on);
  $('fullscreen').textContent = on ? 'Exit full screen' : 'Full screen';
}
const isFull = () => document.body.classList.contains('full');

// Host side of remote control. The screen we inject into is the primary one, so
// only allow it when the shared picture has that screen's shape.
async function hostControl(on: boolean): Promise<void> {
  const button = $('control-toggle');
  try {
    if (on) {
      if (!isTauri) throw new Error('Remote control needs the desktop app.');
      const [w, h] = await invoke<[number, number]>('input_start');
      const s = shared?.getVideoTracks()[0]?.getSettings() as MediaTrackSettings & { displaySurface?: string } | undefined;
      if (!s?.width || !s.height || (s.displaySurface && s.displaySurface !== 'monitor') || Math.abs(s.width / s.height - w / h) > 0.02) {
        await invoke('input_stop');
        throw new Error('To allow control, share your whole main screen.');
      }
    } else if (isTauri) await invoke('input_stop');
  } catch (err) {
    on = false;
    logLine(err instanceof Error ? err.message : String(err), true);
  }
  session?.setControl(on);
  button.setAttribute('aria-pressed', String(on));
  button.textContent = on ? 'Stop control' : 'Allow control';
  $('sharing-detail').textContent = on ? 'They can see your screen and use your mouse and keyboard. Ctrl+Alt+Shift+K ends the session.' : 'They can watch, chat and send files. They cannot control your mouse or keyboard.';
}

const remote = attachRemoteInput($('stage'), $<HTMLVideoElement>('screen'), e => session?.sendInput(e));

function reset(): void {
  remote.enable(false);
  if (isTauri) void invoke('input_stop');
  shared = null;
  if (isFull()) void setFullscreen(false);
  session = null;
  clearInterval(statsTimer);
  $<HTMLDialogElement>('consent').close();
  $<HTMLVideoElement>('screen').srcObject = null;
  $('session').hidden = true;
  $('home').hidden = false;
  for (const id of ['creds', 'host-copy', 'host-stop', 'connect-stop']) $(id).hidden = true;
  $('host-start').hidden = false;
  $<HTMLButtonElement>('host-start').disabled = false;
  $<HTMLButtonElement>('connect-go').disabled = false;
  for (const id of ['host-status', 'connect-status', 'progress', 'stats']) $(id).textContent = '';
}

function askConsent(name: string): Promise<MediaStream | null> {
  const dialog = $<HTMLDialogElement>('consent');
  $('consent-title').textContent = `${name} wants to see your screen`;
  return new Promise((resolve, reject) => {
    $('consent-yes').onclick = () => {
      // Must run directly in the click: screen capture requires a user gesture.
      navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
        .then(stream => { shared = stream; resolve(stream); }, () => reject(new Error('Screen sharing was cancelled or is not available.')));
      dialog.close();
    };
    $('consent-no').onclick = () => { dialog.close(); resolve(null); };
    dialog.oncancel = () => resolve(null);
    $<HTMLDialogElement>('settings').close();
    dialog.showModal();
  });
}

function start(role: Role, hostId: string, code: string): void {
  notice('');
  if (typeof RTCPeerConnection === 'undefined') { notice('This system webview has no WebRTC support, so sessions cannot run here.'); return; }
  if (role === 'host' && !navigator.mediaDevices?.getDisplayMedia) { notice('This system webview cannot capture the screen.'); return; }
  $<HTMLButtonElement>('host-start').disabled = true;
  $<HTMLButtonElement>('connect-go').disabled = true;
  $(role === 'host' ? 'host-stop' : 'connect-stop').hidden = false;
  $('log').replaceChildren();

  const events: Events = {
    status: text => { $(role === 'host' ? 'host-status' : 'connect-status').textContent = text; },
    online: () => {
      $('my-id').textContent = hostId.replace(/(\d{3})(?=\d)/g, '$1 ');
      $('my-code').textContent = pretty(code);
      $('creds').hidden = $('host-copy').hidden = false;
      $('host-start').hidden = true;
    },
    incoming: askConsent,
    connected: name => {
      $('home').hidden = true;
      $('session').hidden = false;
      $('peer-name').textContent = role === 'host' ? `Sharing with ${name}` : `Viewing ${name}`;
      $('screen').hidden = role === 'host';
      $('zoom').hidden = role === 'host';
      for (const id of ['keys', 'quality']) $(id).hidden = role === 'host';
      for (const id of ['control-toggle', 'screen-change']) $(id).hidden = role !== 'host';
      $('keys').hidden = true;
      $<HTMLSelectElement>('quality').value = 'auto';
      if (role === 'host') void hostControl(input('allow-control').checked);
      $('sharing').hidden = role !== 'host';
      if (role === 'helper') remember(hostId, name);
      statsTimer = window.setInterval(async () => {
        const s = await session?.stats();
        if (s) $('stats').textContent = [s.path === 'relay' ? 'Relayed' : 'Direct', s.rttMs != null && `${s.rttMs} ms`, s.fps != null && `${s.fps} fps`].filter(Boolean).join(' · ');
      }, 2000);
    },
    input: event => { void invoke('input_event', { event }).catch(() => {}); },
    control: on => {
      remote.enable(on);
      $('keys').hidden = !on;
      logLine(on ? 'You can now control their computer. Click the screen to type.' : 'Remote control is off.', true);
      if (on) $('stage').focus();
    },
    clipboard: text => {
      const b = document.createElement('button');
      b.textContent = `Copy their clipboard (${text.length} characters)`;
      b.onclick = () => void navigator.clipboard.writeText(text).then(() => { b.textContent = 'Copied'; });
      logLine('').append(b);
    },
    video: stream => {
      const video = $<HTMLVideoElement>('screen');
      video.srcObject = stream;
      void video.play().catch(() => {});
    },
    chat: text => {
      logLine(text);
      if ($('session').classList.contains('no-chat')) $('chat-toggle').textContent = 'Chat (new)';
    },
    file: (name, data) => {
      // Saved only when clicked; nothing lands on disk unasked.
      const a = document.createElement('a');
      a.href = URL.createObjectURL(data);
      a.download = name;
      a.textContent = `Save ${name}`;
      logLine('').append(a);
    },
    progress: text => { $('progress').textContent = text; },
    ended: reason => { reset(); notice(reason); },
  };
  try {
    session = new Session(role, { server: server(), code, hostId, name: store.get('name') || account?.name || (role === 'host' ? 'Host' : 'Helper'), allowFiles: role === 'helper' || input('allow-files').checked, token: role === 'host' ? store.get('token') : null }, events);
  } catch {
    reset();
    notice('The server address is not valid. Check Settings.');
  }
}

function recents(): { id: string; name: string }[] {
  try { return JSON.parse(store.get('recent') || '[]'); } catch { return []; }
}
function remember(id: string, name: string): void {
  store.set('recent', JSON.stringify([{ id, name }, ...recents().filter(p => p.id !== id)].slice(0, 4)));
  drawRecent();
}
function drawRecent(): void {
  $('recent').replaceChildren(...recents().map(peer => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = `${peer.name} · ${peer.id}`;
    b.onclick = () => { input('peer-id').value = peer.id; input('peer-code').focus(); };
    li.append(b);
    return li;
  }));
}

async function api(path: string, init: RequestInit = {}): Promise<any> {
  const token = store.get('token');
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(server() + path, { ...init, headers, signal: AbortSignal.timeout(20000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) store.set('token', null);
    throw new Error(data.text || `Server error ${res.status}`);
  }
  return data;
}
function drawAccount(): void {
  $('auth').hidden = !!account;
  $('signed-in').hidden = !account;
  $('who').textContent = account ? `${account.name} (${account.email})` : '';
}
async function authTask(task: () => Promise<void>): Promise<void> {
  $('auth-status').textContent = 'Working…';
  try { await task(); $('auth-status').textContent = ''; }
  catch (err) { $('auth-status').textContent = err instanceof Error ? err.message : 'Request failed'; }
  drawAccount();
}

$('host-start').onclick = () => start('host', myId(), newCode());
$('host-stop').onclick = $('connect-stop').onclick = $('disconnect').onclick = () => session?.close();
$('host-copy').onclick = () => void navigator.clipboard.writeText(`ID: ${$('my-id').textContent}\nCode: ${$('my-code').textContent}`)
  .then(() => { $('host-status').textContent = 'Copied'; }, () => notice('Clipboard unavailable.'));

$<HTMLFormElement>('connect').onsubmit = e => {
  e.preventDefault();
  const id = input('peer-id').value.replace(/\D/g, '');
  const code = input('peer-code').value.toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (!/^[1-9]\d{8}$/.test(id)) return notice('The ID is 9 digits.');
  if (code.length !== 8 || [...code].some(c => !ALPHABET.includes(c))) return notice('The code is 8 characters. It never contains 0, 1, I, L or O.');
  start('helper', id, code);
};

$<HTMLFormElement>('chat').onsubmit = e => {
  e.preventDefault();
  const text = input('message').value.trim();
  if (text && session?.chat(text)) { logLine(text, true); input('message').value = ''; }
};
input('file').onchange = async () => {
  const file = input('file').files?.[0];
  input('file').value = '';
  if (!file) return;
  try { await session?.sendFile(file); logLine(`Sent ${file.name}`, true); }
  catch (err) { logLine(err instanceof Error ? err.message : 'Send failed', true); }
};
$('control-toggle').onclick = () => void hostControl($('control-toggle').getAttribute('aria-pressed') !== 'true');
$('screen-change').onclick = () => {
  navigator.mediaDevices.getDisplayMedia({ video: true, audio: false }).then(async stream => {
    const controlling = $('control-toggle').getAttribute('aria-pressed') === 'true';
    if (controlling) await hostControl(false);
    shared = stream;
    await session?.replaceScreen(stream);
    if (controlling) await hostControl(true);
  }).catch(() => logLine('Screen was not changed.', true));
};
$<HTMLSelectElement>('quality').onchange = e => session?.requestQuality((e.target as HTMLSelectElement).value as Quality);
$<HTMLSelectElement>('keys').onchange = e => {
  const select = e.target as HTMLSelectElement;
  if (select.value) remote.combo(select.value.split('+'));
  select.value = '';
  $('stage').focus();
};
$('clip').onclick = () => void navigator.clipboard.readText().then(
  text => logLine(text && session?.sendClipboard(text) ? 'Clipboard sent' : 'Nothing sent (empty or over 100,000 characters)', true),
  () => logLine('Could not read the clipboard.', true));
if (isTauri) void listen('kill-session', () => session?.close('Stopped with the emergency shortcut'));

async function checkUpdate(quiet: boolean): Promise<void> {
  if (!isTauri) { if (!quiet) $('update-status').textContent = 'Updates apply to the desktop app.'; return; }
  try {
    const result = await invoke<{ available: boolean; message: string }>('check_for_updates');
    $('update-status').textContent = result.message;
    $('update-install').hidden = !result.available;
    if (result.available) $('settings-open').textContent = 'Settings (update available)';
  } catch (err) { $('update-status').textContent = String(err); }
}
$('update-check').onclick = () => void checkUpdate(false);
$('update-install').onclick = () => {
  if (session) { $('update-status').textContent = 'End the current session first.'; return; }
  $('update-status').textContent = 'Downloading…';
  invoke('install_update').catch(err => { $('update-status').textContent = String(err); });
};
void checkUpdate(true);

$('fullscreen').onclick = () => void setFullscreen(!isFull());
$('zoom').onclick = () => $('zoom').setAttribute('aria-pressed', String($('screen').parentElement!.classList.toggle('actual')));
$('chat-toggle').onclick = () => {
  const hidden = $('session').classList.toggle('no-chat');
  $('chat-toggle').setAttribute('aria-pressed', String(!hidden));
  $('chat-toggle').textContent = 'Chat';
};
// Browser-level exit (Esc) must restore the header too.
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && isFull()) void setFullscreen(false); });
document.addEventListener('keydown', e => {
  if (e.defaultPrevented) return; // already forwarded to the remote computer
  if (e.key === 'F11') { e.preventDefault(); void setFullscreen(!isFull()); }
  if (e.key === 'Escape' && isFull()) void setFullscreen(false);
  if (e.ctrlKey && e.altKey && e.shiftKey && e.key.toLowerCase() === 'k') session?.close();
});

$('settings-open').onclick = () => {
  input('set-name').value = store.get('name') || '';
  input('set-server').value = server();
  $<HTMLDialogElement>('settings').showModal();
};
$('settings-close').onclick = () => $<HTMLDialogElement>('settings').close();
$<HTMLFormElement>('settings-form').onsubmit = e => {
  e.preventDefault();
  const url = input('set-server').value.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//.test(url)) { $('auth-status').textContent = 'Server must start with http:// or https://'; return; }
  if (url !== server()) { store.set('token', null); account = null; drawAccount(); session?.close(); }
  store.set('server', url);
  store.set('name', input('set-name').value.trim() || null);
  $<HTMLDialogElement>('settings').close();
};
$<HTMLFormElement>('auth').onsubmit = e => {
  e.preventDefault();
  const mode = (e.submitter as HTMLButtonElement | null)?.value || 'login';
  const body = JSON.stringify(Object.fromEntries(new FormData(e.target as HTMLFormElement)));
  void authTask(async () => {
    const data = await api(`/api/auth/${mode}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    store.set('token', data.token);
    account = data.user;
  });
};
$('signout').onclick = () => void authTask(async () => {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  store.set('token', null);
  account = null;
});
input('avatar').onchange = () => {
  const file = input('avatar').files?.[0];
  if (file) void authTask(async () => { await api('/api/auth/avatar', { method: 'POST', headers: { 'Content-Type': file.type }, body: file }); });
};

drawRecent();
if (store.get('token')) void api('/api/auth/me').then(d => { account = d.user; drawAccount(); }, () => {});
