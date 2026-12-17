import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import test from 'node:test';

import * as webauthn from '../src/webauthn.js';
import { b64u, cbor, coseKey, createAuthenticator } from './helpers/authenticator.js';

const ORIGIN = 'https://studio.example.com';
const RP = 'studio.example.com';
const code = (want) => (err) => {
  assert.equal(err instanceof webauthn.WebAuthnError, true, `${err}`);
  assert.equal(err.code, want, err.message);
  return true;
};

function setUp(options) {
  const device = createAuthenticator(options);
  const handle = webauthn.newUserHandle();
  const challenge = webauthn.newChallenge();
  const make = webauthn.registrationOptions({ rpId: RP, rpName: 'Example', challenge, userHandle: handle, userName: 'Avery' });
  const register = (tweak = {}, expected = {}) => webauthn.verifyRegistration({ credential: device.create(make, ORIGIN, tweak), challenge, origin: ORIGIN, rpId: RP, ...expected });
  return { device, handle, challenge, make, register };
}

function signIn(setup, passkey, tweak = {}, expected = {}) {
  const challenge = webauthn.newChallenge();
  const credential = setup.device.get(webauthn.authenticationOptions({ rpId: RP, challenge }), ORIGIN, tweak);
  return webauthn.verifyAuthentication({ credential, challenge, origin: ORIGIN, rpId: RP, passkey, userHandle: setup.handle, ...expected });
}

for (const name of ['ES256', 'EdDSA', 'RS256']) {
  test(`webauthn: ${name} registers and signs in, and one changed bit does not`, () => {
    const s = setUp({ name });
    const made = s.register();
    assert.deepEqual([made.id, made.alg, made.counter, made.transports], [s.device.id, s.device.alg, 1, ['internal', 'hybrid']]);
    const passkey = { ...made, rpId: RP };
    assert.equal(signIn(s, passkey).counter, 2);
    const other = createAuthenticator({ name });
    const otherKey = b64u(other.keys.publicKey.export({ type: 'spki', format: 'der' }));
    assert.throws(() => signIn(s, { ...passkey, publicKey: otherKey }), code('bad_signature'));
    assert.throws(() => signIn(s, passkey, { sig: crypto.randomBytes(64) }), code('bad_signature'));
    // Self attestation is checked when a browser sends it.
    assert.equal(s.register({ selfAttested: true }).id, s.device.id);
    assert.throws(() => s.register({ selfAttested: true, sig: crypto.randomBytes(64) }), code('bad_signature'));
  });
}

test('webauthn: options ask for a discoverable, user-verified passkey without attestation', () => {
  const { make } = setUp();
  assert.deepEqual(make.pubKeyCredParams.map((p) => p.alg), [-7, -8, -257]);
  assert.deepEqual(make.authenticatorSelection, { residentKey: 'required', requireResidentKey: true, userVerification: 'required' });
  assert.equal(make.attestation, 'none');
  const get = webauthn.authenticationOptions({ rpId: RP, challenge: 'x' });
  assert.deepEqual([get.userVerification, get.allowCredentials, get.rpId], ['required', [], RP]);
  const challenges = new Set(Array.from({ length: 50 }, () => webauthn.newChallenge()));
  assert.equal(challenges.size, 50);
  for (const c of challenges) assert.equal(Buffer.from(c, 'base64url').length, 32);
});

test('webauthn: every registration check refuses', () => {
  const s = setUp();
  const refuses = (want, tweak, expected) => assert.throws(() => s.register(tweak, expected), code(want), JSON.stringify(tweak));
  refuses('wrong_origin', { clientData: { origin: 'https://evil.example' } });
  refuses('wrong_origin', { clientData: { origin: `${ORIGIN}:8443` } });
  refuses('wrong_origin', {}, { origin: '' });
  refuses('wrong_rp_id', { rpId: 'example.com' });
  refuses('wrong_challenge', { clientData: { challenge: webauthn.newChallenge() } });
  refuses('wrong_challenge', { clientData: { challenge: 7 } });
  refuses('wrong_challenge', { clientData: { challenge: '' } }, { challenge: '' });
  refuses('wrong_type', { clientData: { type: 'webauthn.get' } });
  refuses('cross_origin', { clientData: { crossOrigin: true } });
  refuses('cross_origin', { clientData: { topOrigin: 'https://evil.example' } });
  refuses('user_not_verified', { flags: 0x41 });
  refuses('user_not_present', { flags: 0x44 });
  refuses('malformed_auth_data', { flags: 0x05 }); // no new credential
  refuses('malformed_auth_data', { flags: 0x55 }); // backed up, but not able to be
  refuses('malformed_auth_data', { extra: Buffer.from([0]) });
  refuses('malformed_client_data', { clientDataRaw: 'not json' });
  refuses('malformed_client_data', { clientDataRaw: '[]' });
  refuses('not_discoverable', { rk: false });
  refuses('unsupported_attestation', { fmt: 'packed', attStmt: new Map([['alg', -7], ['sig', Buffer.alloc(8)], ['x5c', Buffer.alloc(8)]]) });
  refuses('unsupported_attestation', { fmt: 'none', attStmt: new Map([['sig', Buffer.alloc(8)]]) });
  refuses('unsupported_attestation', { fmt: 'tpm' });
  refuses('malformed', { credential: { id: b64u(crypto.randomBytes(32)), rawId: undefined } });
  refuses('malformed', { credential: { rawId: 'AAAA' } });
  refuses('malformed', { credential: { type: 'password' } });
  refuses('malformed', { credential: { id: 'not+base64url=' } });
});

test('webauthn: keys of another kind, size or shape are refused', () => {
  const s = setUp();
  const refuses = (want, cose) => assert.throws(() => s.register({ cose }), code(want));
  const key = () => coseKey(s.device.keys.publicKey);
  refuses('unsupported_algorithm', key().set(3, -35));
  refuses('malformed_key', key().set(-1, 2)); // P-384
  refuses('malformed_key', key().set(-2, Buffer.alloc(31)));
  refuses('malformed_key', key().set(-2, Buffer.alloc(32, 1)).set(-3, Buffer.alloc(32, 1))); // not on the curve
  refuses('malformed_key', key().set(99, 1));
  refuses('malformed_key', coseKey(createAuthenticator({ name: 'EdDSA' }).keys.publicKey).set(-1, 7));
  refuses('malformed_key', coseKey(createAuthenticator({ name: 'RS256', rsaBits: 1024 }).keys.publicKey));
  refuses('malformed_key', coseKey(createAuthenticator({ name: 'RS256' }).keys.publicKey).set(-2, Buffer.from([1])));
  const withoutY = key();
  withoutY.delete(-3);
  refuses('malformed_key', withoutY);
});

test('webauthn: the CBOR reader refuses anything it does not need', () => {
  const bad = {
    'nothing there': [],
    'cut off number': [0x19, 0x01],
    'cut off bytes': [0x58, 0x20, 1, 2],
    'a huge length': [0x5b, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff],
    'unknown length': [0x5f, 0x41, 1, 0xff],
    'unknown map length': [0xbf, 0xff],
    'the same key twice': [0xa2, 0x01, 0x01, 0x01, 0x02],
    'too deep': Array(40).fill(0x81).concat(0x01),
    'bad UTF-8': [0x61, 0xff],
    'reserved size': [0x1c]
  };
  for (const [what, bytes] of Object.entries(bad)) assert.throws(() => webauthn.decodeCbor(Buffer.from(bytes)), code('malformed_cbor'), what);
  assert.deepEqual(webauthn.decodeCbor(cbor(new Map([[1, 'a'], [-2, Buffer.from('b')]]))).value, new Map([[1, 'a'], [-2, Buffer.from('b')]]));
  // Allowed: some password managers write a length in more bytes than it needs.
  assert.equal(webauthn.decodeCbor(Buffer.from([0x18, 0x01])).value, 1);
  const s = setUp();
  for (const keyBytes of [Buffer.from([0xa1]), Buffer.from([0x5f]), Buffer.alloc(0)]) assert.throws(() => s.register({ keyBytes }), code('malformed_cbor'));
  assert.throws(() => s.register({ attestation: Buffer.concat([cbor(new Map()), Buffer.from([0])]) }), code('malformed_cbor'));
  assert.throws(() => s.register({ attestation: cbor(new Map([['fmt', 'none']])) }), code('malformed'));
  assert.throws(() => s.register({ attestation: Buffer.alloc(20_000) }), code('malformed'));
  // Random and cut-off input never gets past a WebAuthnError.
  for (let i = 0; i < 500; i += 1) {
    assert.throws(() => s.register({ attestation: crypto.randomBytes(1 + (i % 200)) }), (err) => err instanceof webauthn.WebAuthnError);
  }
});

test('webauthn: every sign-in check refuses', () => {
  const s = setUp();
  const passkey = { ...s.register(), rpId: RP };
  const refuses = (want, tweak, expected) => assert.throws(() => signIn(s, passkey, tweak, expected), code(want), JSON.stringify(tweak));
  refuses('wrong_origin', { clientData: { origin: 'https://site.example.com' } });
  refuses('wrong_rp_id', { rpId: 'site.example.com' });
  refuses('wrong_rp_id', {}, { passkey: { ...passkey, rpId: 'old.example.com' } });
  refuses('wrong_challenge', {}, { challenge: webauthn.newChallenge() });
  refuses('wrong_type', { clientData: { type: 'webauthn.create' } });
  refuses('cross_origin', { clientData: { crossOrigin: true } });
  refuses('user_not_verified', { flags: 0x01 });
  refuses('user_not_present', { flags: 0x04 });
  refuses('malformed_auth_data', { extra: Buffer.from([0]) });
  refuses('malformed_auth_data', { flags: 0x45 });
  refuses('wrong_user', { userHandle: webauthn.newUserHandle() });
  refuses('malformed', { userHandle: null });
  refuses('unknown_credential', {}, { passkey: null });
  refuses('unknown_credential', {}, { passkey: { ...passkey, id: 'AAAA' } });
  refuses('backup_eligibility_changed', { flags: 0x0d });
  refuses('backup_eligibility_changed', {}, { passkey: { ...passkey, backupEligible: true } });
  refuses('backup_eligibility_changed', {}, { passkey: { ...passkey, backupEligible: undefined } });
  refuses('counter_not_advanced', { counter: 1 });
  refuses('counter_not_advanced', { counter: 0 });
  refuses('counter_not_advanced', {}, { passkey: { ...passkey, counter: undefined } });
  assert.equal(signIn(s, { ...passkey, counter: 0 }, { counter: 0 }).counter, 0, 'synced passkeys never count');
});

test('webauthn: the relying party id is the exact hostname, and only where passkeys work', () => {
  assert.equal(webauthn.rpIdForOrigin('https://studio.abc.example.com'), 'studio.abc.example.com');
  assert.equal(webauthn.rpIdForOrigin('http://localhost:8080'), 'localhost');
  for (const bad of ['http://studio.example.com', 'https://127.0.0.1', 'http://127.0.0.1:8080', 'https://[::1]', '', 'nonsense']) assert.equal(webauthn.rpIdForOrigin(bad), null, bad);
});

test('webauthn: the module stands alone, so every app can use the same file', async () => {
  const source = await fs.readFile(new URL('../src/webauthn.js', import.meta.url), 'utf8');
  assert.deepEqual(source.match(/^import .*$/gm), ["import crypto from 'node:crypto';"]);
  assert.doesNotMatch(source, /clubhouse|workplane|studio|process\.env|console\./i);
});
