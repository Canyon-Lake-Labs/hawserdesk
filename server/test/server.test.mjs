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
const env = {
  ...process.env,
  HAWSERDESK_PORT: String(PORT),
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

const request = (p, method = 'GET', headers = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: { Host: '127.0.0.1', ...headers } }, res => {
    let body = '';
    res.on('data', x => body += x).on('end', () => {
      let json; try { json = JSON.parse(body); } catch {}
      resolve({ status: res.statusCode, headers: res.headers, body, json });
    });
  });
  req.on('error', reject); req.end();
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
