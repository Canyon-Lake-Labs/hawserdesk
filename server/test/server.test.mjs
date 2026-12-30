// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hawserdesk-srv-'));
const PORT = 19490;
let sourceUp = true;
const source = http.createServer((req, res) => { res.statusCode = sourceUp ? 200 : 500; res.end(JSON.stringify({ version: '9.9.9', platforms: {} })); });
await new Promise(r => source.listen(19491, '127.0.0.1', r));
test.after(() => source.close());
const env = {
  ...process.env,
  HAWSERDESK_PORT: String(PORT),
  HAWSERDESK_UPDATE_SOURCE: 'http://127.0.0.1:19491/latest.json',
  HAWSERDESK_DATA: dataDir,
  HAWSERDESK_HOSTS: '127.0.0.1',
  HAWSERDESK_ADMIN_HOSTS: 'admin.test',
  HAWSERDESK_TURN: '127.0.0.1:3478',
  HAWSERDESK_TURN_KEY: 'test-turn-secret',
};
const srv = spawn(process.execPath, ['server.js'], { cwd: path.join(here, '..'), env, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('server start timeout')), 8000);
  srv.stdout.on('data', d => { if (String(d).includes('listening')) { clearTimeout(t); resolve(); } });
});
test.after(() => { srv.kill('SIGTERM'); });

const request = (p, method = 'GET', headers = {}, payload = undefined) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: { Host: '127.0.0.1', ...headers } }, res => {
    const chunks = [];
    res.on('data', x => chunks.push(x)).on('end', () => {
      const raw = Buffer.concat(chunks);
      const body = raw.toString('utf8');
      let json; try { json = JSON.parse(body); } catch {}
      resolve({ status: res.statusCode, headers: res.headers, body, json });
    });
  });
  req.on('error', reject);
  if (payload !== undefined) req.end(payload); else req.end();
});

class Client {
  constructor() {
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { Host: '127.0.0.1' } });
    this.queue = [];
    this.waiters = [];
    this.ws.on('message', raw => {
      const msg = JSON.parse(raw.toString());
      const w = this.waiters.shift();
      if (w) w(msg); else this.queue.push(msg);
    });
    this.closed = new Promise(resolve => this.ws.on('close', code => resolve(code)));
    this.open = new Promise((resolve, reject) => { this.ws.once('open', resolve); this.ws.once('error', reject); });
  }
  async send(msg) { await this.open; this.ws.send(JSON.stringify(msg)); }
  next() {
    if (this.queue.length) return Promise.resolve(this.queue.shift());
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('message timeout')), 4000);
      this.waiters.push(msg => { clearTimeout(t); resolve(msg); });
    });
  }
  async hello(msg) { await this.send({ type: 'hello', version: '0.1.0', ...msg }); return this.next(); }
  close() { this.ws.close(); }
}

test('status, health, and public config', async () => {
  const health = await request('/healthz');
  assert.equal(health.status, 200);
  assert.equal(health.json.ok, true);
  assert.equal(health.json.service, 'hawserdesk');
  assert.equal(health.json.relayEnabled, true);
  assert.match(health.headers['content-security-policy'], /default-src 'none'/);
  const cfg = await request('/api/config');
  assert.equal(cfg.json.websocket, '/ws');
  assert.equal(cfg.json.relay, '/relay');
  assert.equal(cfg.json.turnEnabled, true);
  assert.equal(cfg.json.license, 'CLL-RCP-NET-A3C-1.0');
  assert.ok(cfg.json.source_repo_url.length > 0);
  assert.ok(cfg.json.source_tarball_url.length > 0);
  assert.equal(cfg.json.source_offer.license, 'CLL-RCP-NET-A3C-1.0');
  const home = await request('/', 'GET', { Host: '127.0.0.1' });
  assert.match(home.body, /RCP-NET source offer/);
  assert.match(home.body, /SOURCE_REPO_URL|github.com/);
  assert.equal((await request('/', 'GET', { Host: 'evil.test' })).status, 404);
  assert.equal((await request('/', 'GET', { Host: '127.0.0.1' })).status, 200);
});

test('rendezvous, accept, opaque signal relay, ICE ticket, and bye', async () => {
  const host = new Client();
  const helper = new Client();
  const hw = await host.hello({ role: 'host', id: '123456789', name: 'Studio PC' });
  assert.equal(hw.type, 'welcome');
  assert.equal(hw.id, '123456789');
  assert.equal(hw.protocol, '1');
  const hw2 = await helper.hello({ role: 'helper', name: 'Helper' });
  assert.equal(hw2.type, 'welcome');
  assert.match(hw2.id, /^[1-9]\d{8}$/);

  await helper.send({ type: 'call', to: '123456789' });
  const ringing = await helper.next();
  const incoming = await host.next();
  assert.equal(ringing.type, 'ringing');
  assert.equal(incoming.type, 'incoming');
  assert.equal(incoming.from, hw2.id);
  assert.equal(ringing.sid, incoming.sid);

  await host.send({ type: 'accept', sid: incoming.sid });
  const ha = await host.next();
  const hla = await helper.next();
  assert.equal(ha.type, 'accepted');
  assert.equal(hla.type, 'accepted');

  const opaque = { kind: 'cpace_share', share: 'aa'.repeat(32) };
  await host.send({ type: 'signal', sid: incoming.sid, payload: opaque });
  const relayed = await helper.next();
  assert.equal(relayed.type, 'signal');
  assert.equal(relayed.from, '123456789');
  assert.deepEqual(relayed.payload, opaque);

  await helper.send({ type: 'get_ice', sid: incoming.sid });
  const ice = await helper.next();
  assert.equal(ice.type, 'ice');
  assert.equal(ice.config.turn.length, 1);
  assert.match(ice.config.turn[0].credential, /^[A-Za-z0-9+/=]+$/);
  assert.equal(ice.relay.url, '/relay');
  assert.ok(ice.relay.ticket.length > 20);

  await host.send({ type: 'bye', sid: incoming.sid, reason: 'Done' });
  const bye = await helper.next();
  assert.equal(bye.type, 'bye');
  assert.equal(bye.reason, 'Done');

  host.close();
  helper.close();
});


test('account auth, profile pictures up to 8 MB, and avatar serving', async () => {
  const reg = await request('/api/auth/register', 'POST', { 'Content-Type': 'application/json' }, JSON.stringify({ name: 'Friend', email: 'friend@example.com', password: 'a good password 1' }));
  assert.equal(reg.status, 201);
  assert.match(reg.json.token, /^hd_/);
  assert.match(reg.json.user.peer_id, /^[1-9]\d{8}$/);
  const dup = await request('/api/auth/register', 'POST', { 'Content-Type': 'application/json' }, JSON.stringify({ name: 'Friend 2', email: 'friend@example.com', password: 'a good password 1' }));
  assert.equal(dup.status, 409);
  const wrong = await request('/api/auth/login', 'POST', { 'Content-Type': 'application/json' }, JSON.stringify({ email: 'friend@example.com', password: 'wrong password' }));
  assert.equal(wrong.status, 403);
  const login = await request('/api/auth/login', 'POST', { 'Content-Type': 'application/json' }, JSON.stringify({ email: 'friend@example.com', password: 'a good password 1' }));
  assert.equal(login.status, 200);
  const token = login.json.token;
  const me = await request('/api/auth/me', 'GET', { Authorization: 'Bearer ' + token });
  assert.equal(me.status, 200);
  assert.equal(me.json.user.email, 'friend@example.com');

  // Valid 1x1 PNG payload (magic + minimal body is enough for starter validation).
  const png = Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), Buffer.from('profile-picture')]);
  const up = await request('/api/auth/avatar', 'POST', { Authorization: 'Bearer ' + token, 'Content-Type': 'image/png' }, png);
  assert.equal(up.status, 200);
  assert.match(up.json.user.avatar_url, /^\/avatars\/\d+\.png$/);
  const av = await request(up.json.user.avatar_url);
  assert.equal(av.status, 200);
  assert.equal(av.headers['content-type'], 'image/png');

  const bad = await request('/api/auth/avatar', 'POST', { Authorization: 'Bearer ' + token, 'Content-Type': 'text/plain' }, Buffer.from('not an image'));
  assert.equal(bad.status, 415);
  const tooBig = await request('/api/auth/avatar', 'POST', { Authorization: 'Bearer ' + token, 'Content-Type': 'image/png' }, Buffer.concat([png, Buffer.alloc(8 * 1024 * 1024)]));
  assert.equal(tooBig.status, 413);
  const preflight = await request('/api/auth/login', 'OPTIONS', { Origin: 'http://tauri.localhost', 'Access-Control-Request-Headers': 'content-type,authorization' });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers['access-control-allow-origin'], '*');
  const del = await request('/api/auth/me', 'DELETE', { Authorization: 'Bearer ' + token });
  assert.equal(del.status, 200);
  assert.equal((await request('/api/auth/me', 'GET', { Authorization: 'Bearer ' + token })).status, 401);
});

test('online errors and host rejection', async () => {
  const host = new Client();
  const helper = new Client();
  await host.hello({ role: 'host', id: '223456789', name: 'Host' });
  await helper.hello({ role: 'helper', name: 'Helper' });
  await helper.send({ type: 'call', to: '999999999' });
  assert.equal((await helper.next()).code, 'peer_offline');

  await helper.send({ type: 'call', to: '223456789' });
  const incoming = await host.next();
  await helper.next();
  await host.send({ type: 'reject', sid: incoming.sid, reason: 'Not now' });
  const rejected = await helper.next();
  assert.equal(rejected.type, 'rejected');
  assert.equal(rejected.reason, 'Not now');

  // Duplicate host IDs are refused.
  const dup = new Client();
  assert.equal((await dup.hello({ role: 'host', id: '223456789', name: 'Dup' })).code, 'id_in_use');
  host.close(); helper.close(); dup.close();
});

test('update manifest is mirrored and kept when the source fails', async () => {
  assert.equal((await request('/updates/latest.json')).json.version, '9.9.9');
  sourceUp = false;
  assert.equal((await request('/updates/latest.json')).json.version, '9.9.9');
});
