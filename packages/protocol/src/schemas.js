// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
import { randomInt } from 'node:crypto';

export const PROTOCOL_VERSION = '1';
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function normalizeCode(input) {
  return String(input ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
}

export function validateCode(input) {
  const n = normalizeCode(input);
  return n.length === 8 && [...n].every(c => CODE_ALPHABET.includes(c));
}

export function formatCode(input) {
  const n = normalizeCode(input);
  return validateCode(n) ? `${n.slice(0, 4)}-${n.slice(4)}` : null;
}

export function generateCode() {
  let raw = '';
  for (let i = 0; i < 8; i++) raw += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

export function generatePeerId() {
  let id = String(randomInt(1, 10));
  for (let i = 0; i < 8; i++) id += String(randomInt(0, 10));
  return id;
}

export function pairingUri(server, peerId, code) {
  const q = new URLSearchParams({ server, id: String(peerId), code: normalizeCode(code) });
  return `hawserdesk://connect?${q.toString().replace(/\+/g, '%20')}`;
}

const PEER_ROLES = new Set(['host', 'helper']);
const CLIENT_TYPES = new Set(['hello', 'call', 'accept', 'reject', 'signal', 'get_ice', 'bye', 'ping']);
const SERVER_TYPES = new Set(['welcome', 'incoming', 'ringing', 'accepted', 'rejected', 'signal', 'ice', 'bye', 'pong', 'error']);

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = v => typeof v === 'string';
const isOptStr = v => v === undefined || v === null || typeof v === 'string';

export function validateClientMessage(msg) {
  if (!isObj(msg) || !CLIENT_TYPES.has(msg.type)) return false;
  if (msg.type === 'hello') {
    return PEER_ROLES.has(msg.role) && isOptStr(msg.id) && isStr(msg.name) && isStr(msg.version);
  }
  if (msg.type === 'call') return isStr(msg.to) && /^\d{9}$/.test(msg.to) && isOptStr(msg.name);
  if (msg.type === 'accept') return isStr(msg.sid) && msg.sid.length <= 64;
  if (msg.type === 'reject') return isStr(msg.sid) && msg.sid.length <= 64 && isOptStr(msg.reason);
  if (msg.type === 'signal') return isStr(msg.sid) && msg.sid.length <= 64 && isObj(msg.payload);
  if (msg.type === 'get_ice') return isOptStr(msg.sid);
  if (msg.type === 'bye') return isStr(msg.sid) && msg.sid.length <= 64 && isOptStr(msg.reason);
  if (msg.type === 'ping') return msg.t === undefined || typeof msg.t === 'number';
  return false;
}

export function validateServerMessage(msg) {
  if (!isObj(msg) || !SERVER_TYPES.has(msg.type)) return false;
  if (msg.type === 'welcome') return isStr(msg.id) && PEER_ROLES.has(msg.role) && isStr(msg.protocol);
  if (msg.type === 'incoming') return isStr(msg.sid) && isStr(msg.from);
  if (msg.type === 'ringing') return isStr(msg.sid) && isStr(msg.to);
  if (msg.type === 'accepted') return isStr(msg.sid) && isStr(msg.peer);
  if (msg.type === 'rejected' || msg.type === 'bye') return isStr(msg.sid) && isStr(msg.reason);
  if (msg.type === 'signal') return isStr(msg.sid) && isStr(msg.from) && isObj(msg.payload);
  if (msg.type === 'ice') return isObj(msg.config) && Array.isArray(msg.config.stun);
  if (msg.type === 'pong') return true;
  if (msg.type === 'error') return isStr(msg.code) && isStr(msg.message);
  return false;
}
