// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
// Copyright (c) 2026 Canyon Lake Labs.
// CPace-style Ristretto255 PAKE profile matching crates/hawserdesk-core.
import { ristretto255 } from '@noble/curves/ed25519.js';
import { sha512 } from '@noble/hashes/sha2.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes, bytesToHex } from '@noble/hashes/utils.js';

export const CPACE_DOMAIN = new TextEncoder().encode('HawserDesk/CPace/Ristretto255/v1');
export const SESSION_ID_LEN = 16;
const Point = ristretto255.Point;
const ORDER = Point.Fn.ORDER;

const enc = new TextEncoder();

function concat(...parts) {
  const arrays = parts.map(p => (typeof p === 'string' ? enc.encode(p) : p));
  const total = arrays.reduce((n, a) => n + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) { out.set(a, off); off += a.length; }
  return out;
}

function bytesToBigIntLE(bytes) {
  let n = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(bytes[i]);
  return n;
}

function hexToBytes(hex) {
  if (!/^[0-9a-fA-F]*$/.test(hex) || hex.length % 2) throw new Error('invalid hex');
  return Uint8Array.from({ length: hex.length / 2 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));
}

function scalarFromWide(bytes) {
  return (bytesToBigIntLE(bytes) % ORDER) || 1n;
}

function deriveGenerator(password, sid) {
  const digest = sha512(concat(CPACE_DOMAIN, sid, enc.encode(password)));
  const w = scalarFromWide(digest);
  return Point.BASE.multiply(w);
}

function confirmationTag(key, role, sid, initiatorShare, responderShare) {
  const label = role === 'initiator' ? 'initiator' : 'responder';
  const data = concat(CPACE_DOMAIN, '/confirm/', label, sid, initiatorShare, responderShare);
  return hmac(sha256, Uint8Array.from(key), data);
}

export function parseSid(sid) {
  const bytes = typeof sid === 'string' ? hexToBytes(sid) : Uint8Array.from(sid);
  if (bytes.length !== SESSION_ID_LEN) throw new Error('session id must be 16 bytes');
  return bytes;
}

export class CpaceHandshake {
  constructor(password, sid, role, secretScalar = null) {
    if (!['initiator', 'responder'].includes(role)) throw new Error('bad role');
    this.role = role;
    this.sid = parseSid(sid);
    const generator = deriveGenerator(password, this.sid);
    let secret;
    if (secretScalar !== null) {
      secret = typeof secretScalar === 'bigint' ? secretScalar : bytesToBigIntLE(secretScalar);
      secret = Point.Fn.create(secret);
    } else {
      // Draw uniform scalar via wide reduction.
      do { secret = scalarFromWide(randomBytes(64)); } while (secret === 0n);
    }
    if (secret === 0n) throw new Error('zero scalar');
    this.secret = secret;
    this.publicPoint = generator.multiply(secret);
    this.publicShare = this.publicPoint.toBytes();
    this.peerPoint = null;
    this.peerShare = null;
    this.key = null;
  }

  publicShareHex() {
    return bytesToHex(this.publicShare);
  }

  finish(peerShare) {
    if (this.key) throw new Error('already finished');
    const bytes = typeof peerShare === 'string' ? hexToBytes(peerShare) : Uint8Array.from(peerShare);
    if (bytes.length !== 32) throw new Error('invalid share');
    const peer = Point.fromBytes(bytes);
    if (peer.equals(Point.ZERO)) throw new Error('invalid share');
    const shared = peer.multiply(this.secret).toBytes();
    const digest = sha512(concat(CPACE_DOMAIN, '/shared', this.sid, shared));
    this.key = digest.slice(0, 32);
    this.peerPoint = peer;
    this.peerShare = bytes;
    return this;
  }

  sharedKey() {
    return this.key ? Uint8Array.from(this.key) : null;
  }

  sharedKeyHex() {
    return this.key ? bytesToHex(this.key) : null;
  }

  localConfirmationTag() {
    if (!this.key || !this.peerShare) throw new Error('not finished');
    const isInitiator = this.role === 'initiator';
    const initiator = isInitiator ? this.publicShare : this.peerShare;
    const responder = isInitiator ? this.peerShare : this.publicShare;
    return confirmationTag(this.key, this.role, this.sid, initiator, responder);
  }

  localConfirmationTagHex() {
    return bytesToHex(this.localConfirmationTag());
  }

  verifyPeerTag(peerTag) {
    if (!this.key || !this.peerShare) throw new Error('not finished');
    const tag = typeof peerTag === 'string' ? hexToBytes(peerTag) : Uint8Array.from(peerTag);
    if (tag.length !== 32) return false;
    const peerRole = this.role === 'initiator' ? 'responder' : 'initiator';
    const isPeerInitiator = peerRole === 'initiator';
    const initiator = isPeerInitiator ? this.peerShare : this.publicShare;
    const responder = isPeerInitiator ? this.publicShare : this.peerShare;
    const expected = confirmationTag(this.key, peerRole, this.sid, initiator, responder);
    let diff = 0;
    for (let i = 0; i < 32; i++) diff |= expected[i] ^ tag[i];
    return diff === 0;
  }

  wipe() {
    this.key = null;
    this.secret = 0n;
  }
}

export function deterministicHandshake(password, sid, role, scalarLE32) {
  const scalar = bytesToBigIntLE(scalarLE32);
  return new CpaceHandshake(password, sid, role, scalar);
}
