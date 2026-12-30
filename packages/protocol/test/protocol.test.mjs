// SPDX-License-Identifier: LicenseRef-CLL-RCP-NET-A3C-1.0
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CpaceHandshake,
  deterministicHandshake,
  normalizeCode,
  validateCode,
  formatCode,
  generateCode,
  generatePeerId,
  pairingUri,
  validateClientMessage,
  validateServerMessage,
} from '../src/index.js';

const SID = '00112233445566778899aabbccddeeff';

test('Rust/JS CPace parity fixture', () => {
  const aScalar = new Uint8Array(32); aScalar[0] = 1;
  const bScalar = new Uint8Array(32); bScalar[0] = 2;
  const a = deterministicHandshake('HAWS-ERDE-SK01', SID, 'initiator', aScalar);
  const b = deterministicHandshake('HAWS-ERDE-SK01', SID, 'responder', bScalar);
  assert.equal(a.publicShareHex(), 'ec733ad7e6485798ced4c70e5b86c2501ed2fb7fa137eb00106fb383769ac946');
  assert.equal(b.publicShareHex(), 'cceac7d5724556a50f0297db3ae5b64c9c333526c800dd803a0237c559ab9c2e');
  a.finish(b.publicShareHex());
  b.finish(a.publicShareHex());
  assert.equal(a.sharedKeyHex(), '25fdc020a46e2961f0d7c720c66b04bc1479ef6a8dda2b33136c543de0600536');
  assert.equal(b.sharedKeyHex(), a.sharedKeyHex());
  assert.equal(a.localConfirmationTagHex(), 'd20ac3be7f8ae0fe437b83aac35a8fdba9fffff3c2cdccc510227d161735b8af');
  assert.equal(b.localConfirmationTagHex(), '3b3dbcb66ad041436a0e6b3638603743b5b87173478471abe8660fb4b9636789');
  assert.equal(a.verifyPeerTag(b.localConfirmationTagHex()), true);
  assert.equal(b.verifyPeerTag(a.localConfirmationTagHex()), true);
});

test('wrong code fails CPace confirmation', () => {
  const a = new CpaceHandshake('HAWS-ERDE-SK01', SID, 'initiator');
  const b = new CpaceHandshake('HAWS-ERDE-SK02', SID, 'responder');
  a.finish(b.publicShareHex());
  b.finish(a.publicShareHex());
  assert.notEqual(a.sharedKeyHex(), b.sharedKeyHex());
  assert.equal(a.verifyPeerTag(b.localConfirmationTagHex()), false);
});

test('codes and peer IDs follow the shared alphabet', () => {
  for (let i = 0; i < 50; i++) {
    const code = generateCode();
    assert.equal(validateCode(code), true);
    assert.equal(normalizeCode(code.toLowerCase()).length, 8);
    assert.equal(formatCode(code.replace('-', ' ')), code);
    assert.match(generatePeerId(), /^[1-9]\d{8}$/);
  }
  assert.equal(validateCode('short'), false);
  assert.equal(validateCode('00000000'), false);
});

test('pairing URI and signaling schema validation', () => {
  assert.equal(
    pairingUri('https://example.test:8443', '123456789', 'ABCD-EFGH'),
    'hawserdesk://connect?server=https%3A%2F%2Fexample.test%3A8443&id=123456789&code=ABCDEFGH'
  );
  assert.equal(validateClientMessage({ type: 'hello', role: 'host', id: '123456789', name: 'Studio', version: '0.1.0' }), true);
  assert.equal(validateClientMessage({ type: 'call', to: '123456789' }), true);
  assert.equal(validateClientMessage({ type: 'call', to: 'bad' }), false);
  assert.equal(validateClientMessage({ type: 'signal', sid: 's', payload: { kind: 'cpace_share', share: 'aa' } }), true);
  assert.equal(validateServerMessage({ type: 'accepted', sid: 's', peer: '123456789', name: 'Host' }), true);
  assert.equal(validateServerMessage({ type: 'signal', sid: 's', from: '1', payload: {} }), true);
  assert.equal(validateServerMessage({ type: 'nope' }), false);
});
