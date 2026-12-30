// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
// HawserDesk rendezvous server: optional accounts + profiles, no code storage, no telemetry.
//   node server.js
//   GET  /              minimal status page
//   GET  /healthz       health JSON
//   GET  /api/config    public transport config
//   WS   /ws            signaling rendezvous
//   WS   /relay         opaque TURN-over-WebSocket door (requires ticket)
'use strict';

const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { WebSocketServer } = require('ws');

const E = process.env;
const VERSION = require('./package.json').version;
const PROTOCOL = '1';
const PORT = +(E.HAWSERDESK_PORT || 21114);
const BIND = E.HAWSERDESK_BIND || '127.0.0.1';
const DIR = E.HAWSERDESK_DATA || path.join(__dirname, 'data');
const HOSTS = (E.HAWSERDESK_HOSTS || 'localhost,127.0.0.1').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const ADMIN = (E.HAWSERDESK_ADMIN_HOSTS || 'admin.localhost').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const HTTPS = E.HAWSERDESK_HTTPS === '1';
// The desktop webview always sends an Origin. Only the app's own origins (plus any
// listed here) may open sockets, so random web pages still can't.
const ORIGINS = new Set(['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost',
  ...(E.HAWSERDESK_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)]);
const TURN = (E.HAWSERDESK_TURN || '').trim();
const TURN_KEY = E.HAWSERDESK_TURN_KEY || '';
const TURN_REALM = E.HAWSERDESK_TURN_REALM || 'hawserdesk';
const TURN_TTL = Math.max(60, +(E.HAWSERDESK_TURN_TTL || 3600));
const DAY = 86400;
// Update manifest mirror. Installers are signed, so clients verify whatever this returns.
const UPDATE_SOURCE = E.HAWSERDESK_UPDATE_SOURCE || 'https://github.com/Canyon-Lake-Labs/hawserdesk/releases/latest/download/latest.json';
const UPDATE_TTL = 600000;
// RCP-NET source-offer metadata for self-hosters (Corresponding Source offer).
const SOURCE_REPO_URL = (E.SOURCE_REPO_URL || 'https://github.com/Canyon-Lake-Labs/hawserdesk').replace(/\/+$/, '');
const SOURCE_TARBALL_URL = (E.SOURCE_TARBALL_URL || `${SOURCE_REPO_URL}/archive/refs/heads/main.tar.gz`).trim();
const LICENSE_URL = (E.HAWSERDESK_LICENSE_URL || 'https://licenses.canyonlakelabs.com/text/LICENSE-CLL-RCP-NET-A3C-1.0.txt').trim();
const LICENSE_ID = 'CLL-RCP-NET-A3C-1.0';
const MAX_AVATAR_BYTES = 8 * 1024 * 1024;
const AVATAR_DIR = path.join(DIR, 'avatars');

if (TURN && !TURN_KEY) throw new Error('HAWSERDESK_TURN_KEY is required when HAWSERDESK_TURN is set');

fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
fs.mkdirSync(AVATAR_DIR, { recursive: true, mode: 0o700 });
const db = new DatabaseSync(path.join(DIR, 'hawserdesk.sqlite'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=4000;
CREATE TABLE IF NOT EXISTS stats(k TEXT PRIMARY KEY, v INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS accounts(
  id INTEGER PRIMARY KEY,
  peer_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pw TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '',
  avatar_mime TEXT NOT NULL DEFAULT '',
  made INTEGER NOT NULL,
  last INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS account_tokens(
  token_hash TEXT PRIMARY KEY,
  user INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  made INTEGER NOT NULL,
  used INTEGER NOT NULL
);`);
const statStmt = db.prepare('INSERT INTO stats(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=v+excluded.v');
const getStatStmt = db.prepare('SELECT v FROM stats WHERE k=?');
const bump = (key, n = 1) => { try { statStmt.run(key, n); } catch {} };
const stat = key => getStatStmt.get(key)?.v || 0;
const now = () => Math.floor(Date.now() / 1000);
const nowMs = () => Date.now();

const log = (what, detail = '') => console.log(`[${new Date().toISOString()}] ${what}${detail ? ' ' + detail : ''}`);
const text = (s, n) => String(s ?? '').replace(/[\p{C}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, n);

// ---- optional account auth + profile helpers
const hashToken = token => crypto.createHash('sha256').update(String(token)).digest('hex');
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(password).normalize('NFKC'), salt, 32, { N: 1 << 14, r: 8, p: 1, maxmem: 64 << 20 });
  return salt.toString('hex') + '$' + key.toString('hex');
}
function verifyPassword(password, stored) {
  try {
    const [saltHex, keyHex] = String(stored || '').split('$');
    if (!saltHex || !keyHex) return false;
    const expected = Buffer.from(keyHex, 'hex');
    const actual = crypto.scryptSync(String(password).normalize('NFKC'), Buffer.from(saltHex, 'hex'), expected.length, { N: 1 << 14, r: 8, p: 1, maxmem: 64 << 20 });
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch { return false; }
}
function newAccountPeerId() {
  let id;
  do {
    id = String(crypto.randomInt(1, 10));
    for (let i = 0; i < 8; i++) id += String(crypto.randomInt(0, 10));
  } while (peers.has(id) || db.prepare('SELECT 1 FROM accounts WHERE peer_id=?').get(id));
  return id;
}
function publicAccount(row) {
  if (!row) return null;
  return {
    id: row.id,
    peer_id: row.peer_id,
    name: row.name,
    email: row.email,
    avatar_url: row.avatar ? `/avatars/${row.avatar}` : null,
    created_at: row.made,
  };
}
function createAccountToken(userId) {
  const token = 'hd_' + crypto.randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO account_tokens(token_hash,user,made,used) VALUES(?,?,?,?)').run(hashToken(token), userId, now(), now());
  return token;
}
function accountByToken(token) {
  if (typeof token !== 'string' || !token.startsWith('hd_') || token.length > 100) return null;
  const row = db.prepare('SELECT a.* FROM account_tokens t JOIN accounts a ON a.id=t.user WHERE t.token_hash=?').get(hashToken(token));
  if (!row) return null;
  if (now() - row.used > 30 * DAY) return null;
  try {
    db.prepare('UPDATE account_tokens SET used=? WHERE token_hash=?').run(now(), hashToken(token));
    db.prepare('UPDATE accounts SET last=? WHERE id=?').run(now(), row.id);
  } catch {}
  return row;
}
function bearerToken(req) {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '');
  return m ? m[1] : null;
}
function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const parts = []; let total = 0; let done = false;
    req.on('data', chunk => {
      if (done) return;
      total += chunk.length;
      if (total > maxBytes) {
        done = true;
        reject(new No(413, 'too_big', `Request body exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit.`));
        req.resume();
        return;
      }
      parts.push(chunk);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(parts)); } });
    req.on('error', err => { if (!done) { done = true; reject(err); } });
  });
}
async function readJson(req, maxBytes = 32 * 1024) {
  const raw = await readBody(req, maxBytes);
  try {
    const value = JSON.parse(raw.toString('utf8') || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('bad body');
    return value;
  } catch {
    throw new No(400, 'bad_json', 'Please send a valid JSON body.');
  }
}
function detectImage(buf) {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return { ext: 'png', mime: 'image/png' };
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  if (buf.length >= 6 && (buf.toString('ascii', 0, 6) === 'GIF87a' || buf.toString('ascii', 0, 6) === 'GIF89a')) return { ext: 'gif', mime: 'image/gif' };
  return null;
}
function avatarsMime(name) {
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.jpg')) return 'image/jpeg';
  if (name.endsWith('.webp')) return 'image/webp';
  if (name.endsWith('.gif')) return 'image/gif';
  return 'application/octet-stream';
}
async function handleAuthHttp(req, res, p) {
  if (p === '/api/auth/register' && req.method === 'POST') {
    limit('register ' + ipOf(req), 20, 3600);
    const body = await readJson(req);
    const name = text(body.name, 40);
    const email = text(body.email, 120).toLowerCase();
    const password = String(body.password ?? '');
    if (name.length < 2) throw new No(400, 'name', 'Please enter your name.');
    if (!/^[^\s@"<>]+@[^\s@"<>]+\.[^\s@"<>]{2,}$/.test(email)) throw new No(400, 'email', 'Please enter a full email address.');
    if (password.length < 8 || password.length > 200) throw new No(400, 'password', 'Password must be 8 to 200 characters.');
    if (db.prepare('SELECT 1 FROM accounts WHERE email=?').get(email)) throw new No(409, 'email_taken', 'There is already an account with this email.');
    const peerId = newAccountPeerId();
    const info = db.prepare('INSERT INTO accounts(peer_id,name,email,pw,made,last) VALUES(?,?,?,?,?,?)').run(peerId, name, email, hashPassword(password), now(), now());
    const id = Number(info.lastInsertRowid);
    const token = createAccountToken(id);
    const user = db.prepare('SELECT * FROM accounts WHERE id=?').get(id);
    bump('accounts_registered');
    log('account registered', peerId);
    return json(res, 201, { ok: true, token, user: publicAccount(user) });
  }
  if (p === '/api/auth/login' && req.method === 'POST') {
    limit('login ' + ipOf(req), 30, 900);
    const body = await readJson(req);
    const email = text(body.email, 120).toLowerCase();
    const password = String(body.password ?? '');
    limit('login@' + email, 10, 900);
    const user = db.prepare('SELECT * FROM accounts WHERE email=?').get(email);
    if (!user || !verifyPassword(password, user.pw)) throw new No(403, 'wrong', 'The email or password is wrong.');
    const token = createAccountToken(user.id);
    return json(res, 200, { ok: true, token, user: publicAccount(user) });
  }
  if (p === '/api/auth/logout' && req.method === 'POST') {
    const token = bearerToken(req);
    if (token) db.prepare('DELETE FROM account_tokens WHERE token_hash=?').run(hashToken(token));
    return json(res, 200, { ok: true });
  }
  if (p === '/api/auth/me' && req.method === 'GET') {
    const user = accountByToken(bearerToken(req));
    if (!user) throw new No(401, 'signin', 'Please sign in.');
    return json(res, 200, { ok: true, user: publicAccount(user) });
  }
  if (p === '/api/auth/me' && req.method === 'DELETE') {
    const user = accountByToken(bearerToken(req));
    if (!user) throw new No(401, 'signin', 'Please sign in.');
    if (user.avatar) { try { fs.rmSync(path.join(AVATAR_DIR, user.avatar), { force: true }); } catch {} }
    db.prepare('DELETE FROM accounts WHERE id=?').run(user.id);
    return json(res, 200, { ok: true });
  }
  if (p === '/api/auth/avatar' && req.method === 'POST') {
    const user = accountByToken(bearerToken(req));
    if (!user) throw new No(401, 'signin', 'Please sign in.');
    const raw = await readBody(req, MAX_AVATAR_BYTES);
    if (!raw.length) throw new No(400, 'empty', 'Empty image.');
    const kind = detectImage(raw);
    if (!kind) throw new No(415, 'type', 'Avatar must be PNG, JPEG, WebP, or GIF.');
    if (raw.length > MAX_AVATAR_BYTES) throw new No(413, 'too_big', 'Profile picture must be 8 MB or smaller.');
    const filename = `${user.id}.${kind.ext}`;
    const target = path.join(AVATAR_DIR, filename);
    fs.writeFileSync(target, raw, { mode: 0o600 });
    if (user.avatar && user.avatar !== filename) {
      try { fs.rmSync(path.join(AVATAR_DIR, user.avatar), { force: true }); } catch {}
    }
    db.prepare('UPDATE accounts SET avatar=?, avatar_mime=? WHERE id=?').run(filename, kind.mime, user.id);
    const updated = db.prepare('SELECT * FROM accounts WHERE id=?').get(user.id);
    bump('avatars_uploaded');
    return json(res, 200, { ok: true, user: publicAccount(updated) });
  }
  if (p === '/api/auth/avatar' && req.method === 'DELETE') {
    const user = accountByToken(bearerToken(req));
    if (!user) throw new No(401, 'signin', 'Please sign in.');
    if (user.avatar) { try { fs.rmSync(path.join(AVATAR_DIR, user.avatar), { force: true }); } catch {} }
    db.prepare("UPDATE accounts SET avatar='', avatar_mime='' WHERE id=?").run(user.id);
    const updated = db.prepare('SELECT * FROM accounts WHERE id=?').get(user.id);
    return json(res, 200, { ok: true, user: publicAccount(updated) });
  }
  if (p === '/api/auth/me' && req.method === 'PATCH') {
    const user = accountByToken(bearerToken(req));
    if (!user) throw new No(401, 'signin', 'Please sign in.');
    const body = await readJson(req);
    const name = text(body.name, 40);
    if (name.length < 2) throw new No(400, 'name', 'Please enter your name.');
    db.prepare('UPDATE accounts SET name=? WHERE id=?').run(name, user.id);
    return json(res, 200, { ok: true, user: publicAccount(db.prepare('SELECT * FROM accounts WHERE id=?').get(user.id)) });
  }
  if (p.startsWith('/avatars/')) {
    if (!['GET', 'HEAD'].includes(req.method)) throw new No(405, 'method', 'Method not allowed.');
    const filename = p.slice('/avatars/'.length);
    if (!/^\d+\.(png|jpg|webp|gif)$/.test(filename)) throw new No(404, 'none', 'Not found.');
    const target = path.join(AVATAR_DIR, filename);
    if (!fs.existsSync(target)) throw new No(404, 'none', 'Not found.');
    const body = fs.readFileSync(target);
    res.writeHead(200, { ...HEAD, ...CORS, 'Content-Type': avatarsMime(filename), 'Content-Length': body.length, 'Cache-Control': 'no-cache' });
    return res.end(req.method === 'HEAD' ? '' : body);
  }
  return false;
}

class No extends Error {
  constructor(status, code, message, sid = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.sid = sid;
  }
}

// Small in-memory limiter for connection/signaling abuse.
const attempts = new Map();
function limit(key, max, windowSeconds) {
  const t = Date.now();
  if (attempts.size > 20000) {
    for (const [k, arr] of attempts) if (t - arr.at(-1) > windowSeconds * 1000) attempts.delete(k);
  }
  const arr = (attempts.get(key) || []).filter(x => t - x < windowSeconds * 1000);
  if (arr.length >= max) throw new No(429, 'slow_down', 'Too many requests. Please wait a moment.');
  arr.push(t);
  attempts.set(key, arr);
}

const peers = new Map();       // peer id -> connection context
const sessions = new Map();    // sid -> session
const tickets = new Map();     // relay ticket -> { sid, expires }
const started = now();

function newPeerId() {
  let id;
  do {
    id = String(crypto.randomInt(1, 10));
    for (let i = 0; i < 8; i++) id += String(crypto.randomInt(0, 10));
  } while (peers.has(id));
  return id;
}

function send(ctx, obj) {
  if (ctx?.ws?.readyState === 1) {
    try { ctx.ws.send(JSON.stringify(obj)); } catch {}
  }
}

function removeTicketsFor(sid) {
  for (const [ticket, info] of tickets) if (info.sid === sid) tickets.delete(ticket);
}

function endSession(sid, reason, by, notify = true) {
  const s = sessions.get(sid);
  if (!s) return;
  sessions.delete(sid);
  removeTicketsFor(sid);
  for (const pipe of s.pipes) { try { pipe.destroy(); } catch {} }
  for (const c of [s.host, s.helper]) {
    if (c && c.sid === sid) c.sid = null;
    if (notify && c && c !== by) send(c, { type: 'bye', sid, from: by?.id || 'server', reason });
  }
  log('session ended', `${sid.slice(0, 8)} ${reason}`);
}

function iceConfig(ctx) {
  const config = { stun: ['stun:stun.cloudflare.com:3478'], turn: [] };
  let relay = null;
  if (TURN && TURN_KEY) {
    const expiry = now() + TURN_TTL;
    const username = `${expiry}:${ctx.id}`;
    const credential = crypto.createHmac('sha1', TURN_KEY).update(username).digest('base64');
    const urls = TURN.startsWith('turn:') || TURN.startsWith('turns:')
      ? [TURN]
      : [`turn:${TURN}?transport=udp`, `turn:${TURN}?transport=tcp`];
    config.turn.push({ urls, username, credential });
    const ticket = crypto.randomBytes(24).toString('base64url');
    tickets.set(ticket, { sid: ctx.sid, expires: nowMs() + TURN_TTL * 1000 });
    relay = { url: '/relay', ticket, transport: 'tcp', realm: TURN_REALM };
  }
  return { config, relay };
}

function parseTurnHostPort(value) {
  let raw = value.replace(/^turns?:/, '').replace(/^\/\//, '');
  const q = raw.indexOf('?');
  if (q >= 0) raw = raw.slice(0, q);
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    if (end < 0) throw new Error('bad TURN address');
    const host = raw.slice(1, end);
    const port = raw.slice(end + 2);
    return { host, port: +port || 3478 };
  }
  const idx = raw.lastIndexOf(':');
  if (idx < 0) return { host: raw, port: 3478 };
  return { host: raw.slice(0, idx), port: +raw.slice(idx + 1) || 3478 };
}

// ---- WebSocket signaling
const wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });
const relayWss = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024, perMessageDeflate: false });

wss.on('connection', (ws, req) => {
  const ctx = {
    ws, id: null, role: null, name: '', version: '', ip: req.ip,
    sid: null, helloDone: false, alive: true, count: 0,
  };
  const helloTimer = setTimeout(() => ws.close(4000, 'hello timeout'), 10000);
  const beat = setInterval(() => {
    if (!ctx.alive) return ws.terminate();
    ctx.alive = false;
    try { ws.ping(); } catch {}
  }, 25000);
  ws.on('pong', () => { ctx.alive = true; });
  ws.on('error', () => {});

  ws.on('message', (raw, isBinary) => {
    if (isBinary || ++ctx.count > 4000) return ws.close(4002, 'invalid frame');
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return ws.close(4002, 'bad json'); }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return ws.close(4002, 'bad message');
    try {
      if (!ctx.helloDone) return handleHello(ctx, msg, helloTimer);
      handleMessage(ctx, msg);
    } catch (err) {
      if (err instanceof No) {
        send(ctx, { type: 'error', code: err.code, message: err.message, sid: err.sid || undefined });
      } else {
        console.error(err);
        send(ctx, { type: 'error', code: 'server_error', message: 'Server error.' });
      }
    }
  });

  ws.on('close', () => {
    clearTimeout(helloTimer);
    clearInterval(beat);
    if (ctx.sid) endSession(ctx.sid, 'peer_disconnected', ctx, true);
    if (ctx.id && peers.get(ctx.id) === ctx) peers.delete(ctx.id);
  });
});

function handleHello(ctx, msg, helloTimer) {
  if (msg.type !== 'hello') throw new No(400, 'hello_required', 'First message must be hello.');
  limit('hello ' + ctx.ip, 120, 300);
  const role = msg.role;
  if (role !== 'host' && role !== 'helper') throw new No(400, 'bad_role', 'Role must be host or helper.');
  const name = text(msg.name, 40) || (role === 'host' ? 'Host' : 'Helper');
  const version = text(msg.version, 24) || '0.0.0';
  const account = msg.token ? accountByToken(msg.token) : null;
  let id = role === 'host' ? text(msg.id, 12) : '';
  if (role === 'host') {
    if (!id && account) id = account.peer_id;
    if (!/^[1-9]\d{8}$/.test(id)) throw new No(400, 'bad_id', 'Host ID must be 9 digits and not start with 0.');
    if (account && id !== account.peer_id) throw new No(403, 'id_mismatch', 'Signed-in hosts must use their account peer ID.', null);
    if (peers.has(id)) throw new No(409, 'id_in_use', 'That ID is already online. Generate a new one.', null);
  } else {
    id = newPeerId();
  }
  ctx.id = id;
  ctx.role = role;
  ctx.name = name;
  ctx.version = version;
  ctx.helloDone = true;
  clearTimeout(helloTimer);
  peers.set(id, ctx);
  bump(role === 'host' ? 'hosts_registered' : 'helpers_connected');
  send(ctx, { type: 'welcome', id, role, name, version, protocol: PROTOCOL });
}

function requireSession(ctx, sid) {
  const s = sessions.get(String(sid || ''));
  if (!s) throw new No(404, 'no_session', 'That session is no longer available.', String(sid || ''));
  if (s.host !== ctx && s.helper !== ctx) throw new No(403, 'not_in_session', 'You are not part of that session.');
  return s;
}

function handleMessage(ctx, msg) {
  const type = msg.type;
  if (type === 'ping') return send(ctx, { type: 'pong', t: msg.t ?? null });

  if (type === 'call') {
    limit('call ' + ctx.id, 30, 120);
    const to = String(msg.to ?? '');
    if (!/^[1-9]\d{8}$/.test(to)) throw new No(400, 'bad_id', 'Peer ID must be 9 digits.');
    if (to === ctx.id) throw new No(400, 'self_call', 'That is your own ID.');
    if (ctx.sid) throw new No(409, 'busy', 'Finish the current session first.');
    const host = peers.get(to);
    if (!host || host.role !== 'host') throw new No(404, 'peer_offline', 'That host is not online.');
    if (host.sid) throw new No(409, 'peer_busy', 'That host is busy with another session.');
    const sid = crypto.randomBytes(16).toString('hex');
    const s = { sid, host, helper: ctx, state: 'ringing', made: nowMs(), pipes: new Set() };
    sessions.set(sid, s);
    ctx.sid = sid;
    host.sid = sid;
    bump('calls_ringing');
    send(host, { type: 'incoming', sid, from: ctx.id, name: ctx.name, version: ctx.version });
    return send(ctx, { type: 'ringing', sid, to: host.id, name: host.name });
  }

  if (type === 'accept') {
    const s = requireSession(ctx, msg.sid);
    if (s.host !== ctx) throw new No(403, 'host_only', 'Only the host can accept.', s.sid);
    if (s.state !== 'ringing') throw new No(409, 'already_answered', 'That request is already answered.', s.sid);
    s.state = 'accepted';
    s.accepted = nowMs();
    bump('sessions_accepted');
    send(s.host, { type: 'accepted', sid: s.sid, peer: s.helper.id, name: s.helper.name });
    return send(s.helper, { type: 'accepted', sid: s.sid, peer: s.host.id, name: s.host.name });
  }

  if (type === 'reject') {
    const s = requireSession(ctx, msg.sid);
    if (s.host !== ctx && s.state === 'ringing') throw new No(403, 'host_only', 'Only the host can reject.', s.sid);
    const reason = text(msg.reason, 120) || 'Declined by host';
    send(s.helper === ctx ? s.host : s.helper, { type: 'rejected', sid: s.sid, reason });
    sessions.delete(s.sid);
    removeTicketsFor(s.sid);
    for (const c of [s.host, s.helper]) if (c.sid === s.sid) c.sid = null;
    bump('sessions_rejected');
    return;
  }

  if (type === 'signal') {
    const s = requireSession(ctx, msg.sid);
    if (s.state !== 'accepted') throw new No(409, 'not_accepted', 'Session is not accepted yet.', s.sid);
    const payload = msg.payload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new No(400, 'bad_payload', 'Signal payload must be an object.', s.sid);
    const other = s.host === ctx ? s.helper : s.host;
    bump('signals_relayed');
    return send(other, { type: 'signal', sid: s.sid, from: ctx.id, payload });
  }

  if (type === 'get_ice') {
    const sid = msg.sid ? requireSession(ctx, msg.sid).sid : ctx.sid;
    const { config, relay } = iceConfig({ id: ctx.id, sid });
    return send(ctx, { type: 'ice', sid: sid || null, config, ...(relay ? { relay } : {}) });
  }

  if (type === 'bye') {
    const s = requireSession(ctx, msg.sid);
    const reason = text(msg.reason, 120) || 'Session ended';
    endSession(s.sid, reason, ctx, true);
    return;
  }

  throw new No(400, 'unknown_type', 'Unknown message type.');
}

// ---- TURN-over-WebSocket relay door
relayWss.on('connection', (ws, req, ticketInfo) => {
  const s = sessions.get(ticketInfo.sid);
  if (!s) { ws.close(4004, 'no session'); return; }
  let hostPort;
  try { hostPort = parseTurnHostPort(TURN); } catch { ws.close(1011, 'bad turn target'); return; }
  const upstream = net.connect(hostPort.port, hostPort.host);
  s.pipes.add(ws);
  let alive = true;
  const beat = setInterval(() => {
    if (!alive) return ws.terminate();
    alive = false;
    try { ws.ping(); } catch {}
  }, 25000);
  ws.on('pong', () => { alive = true; });
  ws.on('message', data => {
    bump('relay_bytes_ws', Buffer.byteLength(data));
    if (!upstream.write(data)) ws.pause();
  });
  upstream.on('data', chunk => {
    bump('relay_bytes_up', chunk.length);
    if (ws.readyState !== 1) return;
    ws.send(chunk, () => { if (upstream.isPaused() && ws.bufferedAmount < 262144) upstream.resume(); });
    if (ws.bufferedAmount > (1 << 20)) upstream.pause();
  });
  upstream.on('drain', () => { try { ws.resume(); } catch {} });
  const end = () => {
    clearInterval(beat);
    s.pipes.delete(ws);
    upstream.destroy();
    try { ws.terminate(); } catch {}
  };
  ws.on('close', end);
  ws.on('error', end);
  upstream.on('close', end);
  upstream.on('error', end);
});

// ---- update manifest: fetched from the release, cached, served stale if the source is down
let manifest = { body: null, checked: 0, pending: null };
async function refreshManifest() {
  try {
    const res = await fetch(UPDATE_SOURCE, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const raw = await res.text();
    const parsed = JSON.parse(raw);
    if (raw.length > 65536 || typeof parsed.version !== 'string' || !parsed.platforms) throw new Error('not an update manifest');
    manifest.body = parsed;
  } catch (err) {
    log('update manifest unavailable', err.message);
  }
  manifest.checked = nowMs();
  manifest.pending = null;
}
async function updateManifest() {
  if (nowMs() - manifest.checked > (manifest.body ? UPDATE_TTL : 30000)) manifest.pending ||= refreshManifest();
  if (manifest.pending) await manifest.pending;
  return manifest.body;
}

// ---- HTTP status/config server
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
};
const PUBLIC = new Map();
for (const file of fs.readdirSync(path.join(__dirname, 'public'))) {
  const ext = path.extname(file);
  if (TYPES[ext]) PUBLIC.set('/' + file, { type: TYPES[ext], body: fs.readFileSync(path.join(__dirname, 'public', file)) });
}
const HEAD = {
  'Content-Security-Policy': "default-src 'none'; style-src 'self'; img-src 'self'; script-src 'none'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  ...(HTTPS ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
};
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Max-Age': '600',
};
const json = (res, status, obj) => {
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, { ...HEAD, ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Content-Length': body.length });
  res.end(body);
};
const hostOf = req => (req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
const ipOf = req => HTTPS ? text(req.headers['cf-connecting-ip'], 60) || 'none' : (req.socket.remoteAddress || 'none');

const server = http.createServer({ requestTimeout: 30000, headersTimeout: 10000 }, async (req, res) => {
  try {
    const host = hostOf(req);
    if (!HOSTS.includes(host) && !ADMIN.includes(host)) { res.writeHead(404); return res.end(); }
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    if (req.method === 'OPTIONS' && (p.startsWith('/api/') || p.startsWith('/avatars/'))) {
      res.writeHead(204, { ...HEAD, ...CORS, 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (p.startsWith('/api/auth/') || p.startsWith('/avatars/')) {
      const handled = await handleAuthHttp(req, res, p);
      if (handled !== false) return;
    }
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, HEAD); return res.end(); }
    if (p === '/healthz') {
      return json(res, 200, {
        ok: true, service: 'hawserdesk', version: VERSION, protocol: PROTOCOL,
        uptime: now() - started, peers: peers.size, sessions: sessions.size,
        relayEnabled: Boolean(TURN), sessionsAccepted: stat('sessions_accepted'), accounts: stat('accounts_registered'),
      });
    }
    if (p === '/updates/latest.json') {
      const body = await updateManifest();
      return body ? json(res, 200, body) : json(res, 503, { error: 'no_manifest', text: 'No update information yet.' });
    }
    if (p === '/api/config') {
      return json(res, 200, {
        name: 'HawserDesk', version: VERSION, protocol: PROTOCOL,
        websocket: '/ws', relay: TURN ? '/relay' : null, turnEnabled: Boolean(TURN),
        stun: ['stun:stun.cloudflare.com:3478'],
        accounts: { optional: true, register: '/api/auth/register', login: '/api/auth/login', me: '/api/auth/me', avatar: '/api/auth/avatar', maxAvatarBytes: MAX_AVATAR_BYTES },
        license: LICENSE_ID,
        license_url: LICENSE_URL,
        source_repo_url: SOURCE_REPO_URL,
        source_tarball_url: SOURCE_TARBALL_URL,
        source_offer: {
          license: LICENSE_ID,
          licenseUrl: LICENSE_URL,
          repositoryUrl: SOURCE_REPO_URL,
          tarballUrl: SOURCE_TARBALL_URL,
          notice: 'Network operators must offer Corresponding Source to Remote Users under CLL-RCP-NET-A3C-1.0. Point SOURCE_REPO_URL and SOURCE_TARBALL_URL at your fork/source bundle.',
        },
      });
    }
    const isIndex = p === '/';
    const file = isIndex ? PUBLIC.get('/index.html') : PUBLIC.get(p);
    if (!file) { res.writeHead(404, HEAD); return res.end('Not found'); }
    let body = file.body;
    if (isIndex) {
      body = Buffer.from(file.body.toString('utf8')
        .replaceAll('{{VERSION}}', VERSION)
        .replaceAll('{{SOURCE_REPO_URL}}', SOURCE_REPO_URL)
        .replaceAll('{{SOURCE_TARBALL_URL}}', SOURCE_TARBALL_URL)
        .replaceAll('{{LICENSE_URL}}', LICENSE_URL)
        .replaceAll('{{LICENSE_ID}}', LICENSE_ID));
    }
    res.writeHead(200, {
      ...HEAD, 'Content-Type': file.type, 'Content-Length': body.length,
      'Cache-Control': 'no-cache',
    });
    return res.end(req.method === 'HEAD' ? '' : body);
  } catch (err) {
    if (err instanceof No) {
      if (!res.headersSent) json(res, err.status, { error: err.code, text: err.message });
      return;
    }
    console.error(err);
    if (!res.headersSent) res.writeHead(500, HEAD);
    res.end('Server error');
  }
});

server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => {});
  const reject = () => { try { socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'); } catch {} };
  try {
    const host = hostOf(req);
    if (!HOSTS.includes(host) && !ADMIN.includes(host)) return reject();
    if (req.headers.origin && !ORIGINS.has(req.headers.origin)) return reject();
    const url = new URL(req.url, 'http://localhost');
    req.ip = ipOf(req);
    if (url.pathname === '/ws') {
      limit('ws ' + req.ip, 120, 300);
      return wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
    }
    if (url.pathname === '/relay' && TURN) {
      const ticket = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const info = tickets.get(ticket);
      if (!info || info.expires < nowMs() || !sessions.has(info.sid)) return reject();
      const s = sessions.get(info.sid);
      if (s.pipes.size >= 16) return reject();
      return relayWss.handleUpgrade(req, socket, head, ws => relayWss.emit('connection', ws, req, info));
    }
    return reject();
  } catch {
    reject();
  }
});

const prune = setInterval(() => {
  const t = nowMs();
  for (const [ticket, info] of tickets) if (info.expires < t) tickets.delete(ticket);
  for (const [sid, s] of sessions) {
    if (s.state === 'ringing' && t - s.made > 120000) endSession(sid, 'No answer', null, true);
    if (t - s.made > 12 * 3600 * 1000) endSession(sid, 'Session expired', null, true);
  }
  db.exec("DELETE FROM stats WHERE k LIKE 'relay_bytes_%' AND 0"); // keep stats minimal; no-op placeholder
}, 60000);
prune.unref();

server.listen(PORT, BIND, () => {
  log('HawserDesk server listening', `${BIND}:${PORT} protocol=${PROTOCOL} relay=${TURN ? 'enabled' : 'off'}`);
  console.log(`  status: http://${BIND === '0.0.0.0' ? '127.0.0.1' : BIND}:${PORT}/`);
});

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    clearInterval(prune);
    for (const sid of [...sessions.keys()]) endSession(sid, 'Server shutting down', null, true);
    server.close(() => { try { db.close(); } catch {} process.exit(0); });
    setTimeout(() => process.exit(0), 1500).unref();
  });
}
