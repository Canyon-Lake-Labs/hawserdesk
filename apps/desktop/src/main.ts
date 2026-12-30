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
// Which monitor is being shared cannot be read from the browser, so match by
// shape and size, and let the host correct it when several screens look alike.
type Screen = { width: number; height: number };
async function chooseScreen(): Promise<number> {
  const screens = await invoke<Screen[]>('list_screens');
  const s = shared?.getVideoTracks()[0]?.getSettings() as MediaTrackSettings & { displaySurface?: string } | undefined;
  if (!s?.width || !s.height || (s.displaySurface && s.displaySurface !== 'monitor')) throw new Error('To allow control, share a whole screen.');
  const { width, height } = s;
  const fits = screens.map((m, i) => ({ i, off: Math.abs(width / height - m.width / m.height), size: Math.abs(width - m.width) }))
    .filter(m => m.off < 0.02).sort((a, b) => a.size - b.size);
  if (!fits.length) throw new Error('To allow control, share a whole screen.');
  const select = $<HTMLSelectElement>('control-screen');
  const previous = select.value;
  select.replaceChildren(...fits.map(m => new Option(`Control screen ${m.i + 1} (${screens[m.i].width}×${screens[m.i].height})`, String(m.i))));
  if (fits.some(m => String(m.i) === previous)) select.value = previous;
  select.hidden = fits.length < 2;
  return Number(select.value);
}

async function hostControl(on: boolean): Promise<void> {
  const button = $('control-toggle');
  try {
    if (on) {
      if (!isTauri) throw new Error('Remote control needs the desktop app.');
      await invoke('input_start', { screen: await chooseScreen() });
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

let startedAt = 0, clock = 0, lockOnEnd = false;
let recorder: MediaRecorder | null = null;

function saveLink(name: string, data: Blob): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(data);
  a.download = name;
  a.textContent = `Save ${name}`;
  logLine('').append(a);
}
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

function stopRecording(): void {
  if (recorder?.state === 'recording') recorder.stop();
  recorder = null;
  $('record').setAttribute('aria-pressed', 'false');
  $('record').textContent = 'Record';
}

function reset(): void {
  stopRecording();
  clearInterval(clock);
  $('recording').hidden = true;
  $('control-screen').hidden = true;
  if (lockOnEnd && isTauri) void invoke('lock_screen').catch(() => notice('Could not lock the screen.'));
  lockOnEnd = false;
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
      navigator.mediaDevices.getDisplayMedia({ video: true, audio: input('share-sound').checked })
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
      lockOnEnd = role === 'host' && input('lock-after').checked;
      for (const id of ['shot', 'record']) $(id).hidden = role === 'host';
      for (const id of ['type-clip', 'swap', 'sound']) $(id).hidden = true;
      startedAt = Date.now();
      $('timer').textContent = '0:00';
      clock = window.setInterval(() => {
        const t = Math.floor((Date.now() - startedAt) / 1000);
        $('timer').textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
      }, 1000);
      statsTimer = window.setInterval(async () => {
        const s = await session?.stats();
        if (s) $('stats').textContent = [s.path === 'relay' ? 'Relayed' : 'Direct', s.rttMs != null && `${s.rttMs} ms`, s.fps != null && `${s.fps} fps`].filter(Boolean).join(' · ');
      }, 2000);
    },
    input: event => { void invoke('input_event', { event }).catch(() => {}); },
    control: on => {
      remote.enable(on);
      for (const id of ['keys', 'type-clip', 'swap']) $(id).hidden = !on;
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
      video.muted = true;
      $('sound').hidden = !stream.getAudioTracks().length;
      $('sound').textContent = 'Unmute';
      void video.play().catch(() => {});
    },
    chat: text => {
      logLine(text);
      if ($('session').classList.contains('no-chat')) $('chat-toggle').textContent = 'Chat (new)';
    },
    file: (name, data) => {
      // Saved only when clicked; nothing lands on disk unasked.
      saveLink(name, data);
    },
    recording: on => {
      $('recording').hidden = !on;
      logLine(on ? 'The helper started recording.' : 'The helper stopped recording.', true);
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
$('control-screen').onchange = () => void hostControl(true);
$('type-clip').onclick = () => void navigator.clipboard.readText().then(
  text => { remote.type(text); logLine(`Typed ${Math.min(text.length, 5000)} characters`, true); },
  () => logLine('Could not read the clipboard.', true));
$('swap').onclick = () => {
  const next = $('swap').getAttribute('aria-pressed') !== 'true';
  $('swap').setAttribute('aria-pressed', String(next));
  remote.swapModifiers(next);
};
$('sound').onclick = () => {
  const video = $<HTMLVideoElement>('screen');
  video.muted = !video.muted;
  $('sound').textContent = video.muted ? 'Unmute' : 'Mute';
};
$('shot').onclick = () => {
  const video = $<HTMLVideoElement>('screen');
  if (!video.videoWidth) return;
  const canvas = Object.assign(document.createElement('canvas'), { width: video.videoWidth, height: video.videoHeight });
  canvas.getContext('2d')!.drawImage(video, 0, 0);
  canvas.toBlob(blob => { if (blob) saveLink(`screenshot-${stamp()}.png`, blob); }, 'image/png');
};
$('record').onclick = () => {
  if (recorder) { stopRecording(); session?.announceRecording(false); return; }
  const stream = $<HTMLVideoElement>('screen').srcObject as MediaStream | null;
  if (!stream || typeof MediaRecorder === 'undefined') { logLine('Recording is not available here.', true); return; }
  const parts: Blob[] = [];
  recorder = new MediaRecorder(stream);
  recorder.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
  const type = recorder.mimeType;
  recorder.onstop = () => saveLink(`session-${stamp()}.${type.includes('mp4') ? 'mp4' : 'webm'}`, new Blob(parts, { type }));
  recorder.start(1000);
  session?.announceRecording(true);
  $('record').setAttribute('aria-pressed', 'true');
  $('record').textContent = 'Stop recording';
};
$('clip').onclick = () => void navigator.clipboard.readText().then(
  text => logLine(text && session?.sendClipboard(text) ? 'Clipboard sent' : 'Nothing sent (empty or over 100,000 characters)', true),
  () => logLine('Could not read the clipboard.', true));
if (isTauri) void listen('kill-session', () => session?.close('Stopped with the emergency shortcut'));

async function checkUpdate(quiet: boolean): Promise<void> {
  if (!isTauri) { if (!quiet) $('update-status').textContent = 'Updates apply to the desktop app.'; return; }
  try {
    const result = await invoke<{ available: boolean; message: string; version: string | null; notes: string | null }>('check_for_updates');
    $('update-status').textContent = result.message;
    $('update-install').hidden = !result.available;
    $('update-banner').hidden = !result.available;
    $('update-banner').textContent = result.version ? `Update to ${result.version}` : 'Update';
  } catch (err) { $('update-status').textContent = String(err); }
}
$('update-check').onclick = () => void checkUpdate(false);
$('update-install').onclick = () => {
  if (session) { $('update-status').textContent = 'End the current session first.'; return; }
  $('update-status').textContent = 'Downloading…';
  $('update-install').setAttribute('disabled', '');
  invoke('install_update').catch(err => {
    $('update-status').textContent = String(err);
    $('update-progress').hidden = true;
    $('update-install').removeAttribute('disabled');
  });
};
$('update-banner').onclick = () => $('settings-open').click();
if (isTauri) void listen<[number, number | null]>('update-progress', ({ payload: [done, total] }) => {
  const bar = $<HTMLProgressElement>('update-progress');
  bar.hidden = false;
  if (total) { bar.value = done / total * 100; $('update-status').textContent = `Downloading… ${Math.floor(bar.value)}%`; }
});
setInterval(() => void checkUpdate(true), 6 * 3600 * 1000);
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

const dark = () => (document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
document.documentElement.dataset.theme = store.get('theme') || '';
$('theme').onclick = () => {
  const next = dark() ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  store.set('theme', next);
};

drawRecent();
if (store.get('token')) void api('/api/auth/me').then(d => { account = d.user; drawAccount(); }, () => {});
