/**
 * Passkeys (WebAuthn Level 3) for a single-hostname web app: makes the options a browser needs and verifies its answers.
 * Pure functions on top of node:crypto. No HTTP, cookies, storage or product names here: the app decides who may
 * register, keeps challenges and passkeys, and signs people in.
 *
 * This file is kept byte-identical in every app that uses it. Change all copies together.
 *
 * Policy, the same everywhere: attestation "none", discoverable credentials, user verification required, ES256, EdDSA
 * (Ed25519) and RS256 keys only, one exact origin, no cross-origin frames. Every failed check throws a WebAuthnError
 * whose `code` is safe to log; its message is for developers, not for the person signing in.
 */
import crypto from 'node:crypto';

export const ALG_ES256 = -7;
export const ALG_EDDSA = -8;
export const ALG_RS256 = -257;
export const ALGORITHMS = Object.freeze([ALG_ES256, ALG_EDDSA, ALG_RS256]);
export const CEREMONY_TIMEOUT_MS = 5 * 60 * 1000;

const CHALLENGE_BYTES = 32;
const USER_HANDLE_BYTES = 32;
const MAX_CLIENT_DATA = 8 * 1024;
const MAX_ATTESTATION = 8 * 1024;
const MAX_AUTH_DATA = 4 * 1024;
const MAX_SIGNATURE = 1024;
const MAX_CREDENTIAL_ID = 1023; // WebAuthn L3, 5.8.3
const MAX_CBOR_DEPTH = 6;
const MAX_CBOR_ITEMS = 64;
const MIN_RSA_BITS = 2048;
const MAX_RSA_BITS = 4096;
const TRANSPORTS = new Set(['ble', 'cable', 'hybrid', 'internal', 'nfc', 'smart-card', 'usb']);

const FLAG_UP = 0x01;
const FLAG_UV = 0x04;
const FLAG_BE = 0x08;
const FLAG_BS = 0x10;
const FLAG_AT = 0x40;
const FLAG_ED = 0x80;

export class WebAuthnError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'WebAuthnError';
    this.code = code;
  }
}

function refuse(code, message) {
  throw new WebAuthnError(code, message);
}

// ---------- base64url ----------

export function toBase64Url(bytes) {
  return Buffer.from(bytes).toString('base64url');
}

/** Strict: base64url without padding, no stray bits, at most `maxBytes` long, never empty. */
export function fromBase64Url(text, maxBytes, what = 'value') {
  if (typeof text !== 'string' || text.length === 0 || text.length > Math.ceil((maxBytes * 4) / 3) || !/^[A-Za-z0-9_-]+$/.test(text)) {
    refuse('malformed', `${what} is not base64url of at most ${maxBytes} bytes`);
  }
  const bytes = Buffer.from(text, 'base64url');
  if (bytes.length === 0 || bytes.length > maxBytes || bytes.toString('base64url') !== text) refuse('malformed', `${what} is not valid base64url`);
  return bytes;
}

function sameBytes(a, b) {
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest();
}

// ---------- CBOR (RFC 8949), only what authenticators send ----------

/**
 * Decodes one item at `offset`. Definite lengths only; integers, byte and text strings, arrays, maps (as Map) and
 * true, false, null. Refuses tags, floats, indefinite lengths, duplicate map keys, deep nesting and truncated data.
 * Returns { value, end }: the caller decides whether bytes may follow.
 */
export function decodeCbor(bytes, offset = 0) {
  let at = offset;
  let items = 0;

  function take(n) {
    if (n > bytes.length - at) refuse('malformed_cbor', 'CBOR is truncated');
    at += n;
    return bytes.subarray(at - n, at);
  }

  function argument(info) {
    if (info < 24) return info;
    if (info === 24) return take(1)[0];
    if (info === 25) return take(2).readUInt16BE();
    if (info === 26) return take(4).readUInt32BE();
    if (info === 27) {
      const big = take(8).readBigUInt64BE();
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) refuse('malformed_cbor', 'CBOR integer is too large');
      return Number(big);
    }
    return refuse('malformed_cbor', 'CBOR length is not definite');
  }

  function item(depth) {
    if (depth > MAX_CBOR_DEPTH) refuse('malformed_cbor', 'CBOR is nested too deeply');
    if ((items += 1) > MAX_CBOR_ITEMS) refuse('malformed_cbor', 'CBOR has too many items');
    const head = take(1)[0];
    const major = head >> 5;
    const info = head & 0x1f;
    if (major === 0) return argument(info);
    if (major === 1) return -1 - argument(info);
    if (major === 2) return Buffer.from(take(argument(info)));
    if (major === 3) {
      const text = take(argument(info));
      try {
        return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(text);
      } catch {
        return refuse('malformed_cbor', 'CBOR text is not UTF-8');
      }
    }
    if (major === 4) {
      const list = [];
      for (let n = argument(info); n > 0; n -= 1) list.push(item(depth + 1));
      return list;
    }
    if (major === 5) {
      const map = new Map();
      for (let n = argument(info); n > 0; n -= 1) {
        const key = item(depth + 1);
        if (typeof key !== 'number' && typeof key !== 'string') refuse('malformed_cbor', 'CBOR map key is not a number or text');
        if (map.has(key)) refuse('malformed_cbor', 'CBOR map has a key twice');
        map.set(key, item(depth + 1));
      }
      return map;
    }
    if (major === 7 && info === 20) return false;
    if (major === 7 && info === 21) return true;
    if (major === 7 && info === 22) return null;
    return refuse('malformed_cbor', 'CBOR has an unsupported type');
  }

  const value = item(0);
  return { value, end: at };
}

// ---------- COSE keys (RFC 9052) ----------

function fixedBytes(value, length, what) {
  if (!Buffer.isBuffer(value) || value.length !== length) refuse('malformed_key', `${what} must be ${length} bytes`);
  return toBase64Url(value);
}

function bitLength(bytes) {
  return bytes.length === 0 ? 0 : (bytes.length - 1) * 8 + (32 - Math.clz32(bytes[0]));
}

/** The KeyObject for a stored key, checked to be the kind its algorithm needs. */
function keyFor(alg, input) {
  let key;
  try {
    key = crypto.createPublicKey(input); // refuses a P-256 point that is not on the curve
  } catch {
    return refuse('malformed_key', 'The public key is not valid');
  }
  const type = key.asymmetricKeyType;
  const details = key.asymmetricKeyDetails || {};
  const ok = (alg === ALG_ES256 && type === 'ec' && details.namedCurve === 'prime256v1')
    || (alg === ALG_EDDSA && type === 'ed25519')
    || (alg === ALG_RS256 && type === 'rsa' && details.modulusLength >= MIN_RSA_BITS && details.modulusLength <= MAX_RSA_BITS);
  if (!ok) refuse('malformed_key', 'The public key does not fit its algorithm');
  return key;
}

/** A credential public key as { alg, key: KeyObject }. Only the three algorithms above, with exactly their fields. */
export function parseCoseKey(cose) {
  if (!(cose instanceof Map)) refuse('malformed_key', 'The public key is not a map');
  const alg = cose.get(3);
  if (!ALGORITHMS.includes(alg)) refuse('unsupported_algorithm', 'The public key uses an algorithm that was not asked for');
  const only = (...labels) => {
    if (cose.size !== labels.length || !labels.every((l) => cose.has(l))) refuse('malformed_key', 'The public key has missing or extra fields');
  };
  let jwk;
  if (alg === ALG_ES256) {
    only(1, 3, -1, -2, -3);
    if (cose.get(1) !== 2 || cose.get(-1) !== 1) refuse('malformed_key', 'ES256 needs a P-256 key');
    jwk = { kty: 'EC', crv: 'P-256', x: fixedBytes(cose.get(-2), 32, 'x'), y: fixedBytes(cose.get(-3), 32, 'y') };
  } else if (alg === ALG_EDDSA) {
    only(1, 3, -1, -2);
    if (cose.get(1) !== 1 || cose.get(-1) !== 6) refuse('malformed_key', 'EdDSA needs an Ed25519 key');
    jwk = { kty: 'OKP', crv: 'Ed25519', x: fixedBytes(cose.get(-2), 32, 'x') };
  } else {
    only(1, 3, -1, -2);
    const n = cose.get(-1);
    const e = cose.get(-2);
    if (cose.get(1) !== 3 || !Buffer.isBuffer(n) || !Buffer.isBuffer(e)) refuse('malformed_key', 'RS256 needs an RSA key');
    const bits = bitLength(n);
    if (n[0] === 0 || bits < MIN_RSA_BITS || bits > MAX_RSA_BITS) refuse('malformed_key', `RSA keys must be ${MIN_RSA_BITS} to ${MAX_RSA_BITS} bits`);
    if (e.length === 0 || e.length > 4 || e[0] === 0 || e[e.length - 1] % 2 === 0 || (e.length === 1 && e[0] < 3)) refuse('malformed_key', 'The RSA exponent is not valid');
    jwk = { kty: 'RSA', n: toBase64Url(n), e: toBase64Url(e) };
  }
  return { alg, key: keyFor(alg, { key: jwk, format: 'jwk' }) };
}

function signatureOk(alg, key, data, signature) {
  try {
    if (alg === ALG_ES256) return crypto.verify('sha256', data, { key, dsaEncoding: 'der' }, signature);
    if (alg === ALG_EDDSA) return crypto.verify(null, data, key, signature);
    if (alg === ALG_RS256) return crypto.verify('sha256', data, { key, padding: crypto.constants.RSA_PKCS1_PADDING }, signature);
  } catch {
    // a signature the library can't even read is a wrong one
  }
  return false;
}

// ---------- authenticator data ----------

/** Splits authenticator data. `attested`: a registration must carry a new credential, a sign-in must not. Nothing may be left over. */
export function parseAuthenticatorData(bytes, { attested }) {
  if (bytes.length < 37 || bytes.length > MAX_AUTH_DATA) refuse('malformed_auth_data', 'Authenticator data has a wrong size');
  const flags = bytes[32];
  const out = { rpIdHash: bytes.subarray(0, 32), flags, counter: bytes.readUInt32BE(33), credential: null };
  if (Boolean(flags & FLAG_AT) !== attested) refuse('malformed_auth_data', attested ? 'There is no new credential in the answer' : 'A sign-in must not carry a new credential');
  if ((flags & FLAG_BS) && !(flags & FLAG_BE)) refuse('malformed_auth_data', 'Backup flags contradict each other');
  let at = 37;
  if (attested) {
    if (bytes.length < at + 18) refuse('malformed_auth_data', 'Authenticator data is truncated');
    const aaguid = bytes.subarray(at, at + 16);
    const idLength = bytes.readUInt16BE(at + 16);
    at += 18;
    if (idLength === 0 || idLength > MAX_CREDENTIAL_ID || bytes.length < at + idLength) refuse('malformed_auth_data', 'The credential id has a wrong size');
    const id = Buffer.from(bytes.subarray(at, at + idLength));
    const cose = decodeCbor(bytes, at + idLength);
    at = cose.end;
    out.credential = { id, aaguid: Buffer.from(aaguid), ...parseCoseKey(cose.value) };
  }
  if (flags & FLAG_ED) {
    const extensions = decodeCbor(bytes, at);
    if (!(extensions.value instanceof Map)) refuse('malformed_auth_data', 'Extensions are not a map');
    at = extensions.end;
  }
  if (at !== bytes.length) refuse('malformed_auth_data', 'Authenticator data has bytes left over');
  return out;
}

// ---------- checks both answers share ----------

/**
 * The relying party id for an origin: its exact hostname. null when passkeys can't work there: not HTTPS (browsers only
 * make an exception for localhost), or an IP address.
 */
export function rpIdForOrigin(origin) {
  let url;
  try {
    url = new URL(String(origin));
  } catch {
    return null;
  }
  const host = url.hostname;
  const local = host === 'localhost' || host.endsWith('.localhost');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return null;
  if (!host || host.startsWith('[') || /^[\d.]+$/.test(host)) return null;
  return host;
}

function checkClientData(text, { type, challenge, origin }) {
  const raw = fromBase64Url(text, MAX_CLIENT_DATA, 'clientDataJSON');
  let data;
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  } catch {
    refuse('malformed_client_data', 'Client data is not JSON');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) refuse('malformed_client_data', 'Client data is not an object');
  if (data.type !== type) refuse('wrong_type', 'The answer is for another kind of request');
  const got = typeof data.challenge === 'string' ? Buffer.from(data.challenge, 'utf8') : Buffer.alloc(0);
  if (typeof challenge !== 'string' || challenge.length < 43 || !sameBytes(got, Buffer.from(challenge, 'utf8'))) refuse('wrong_challenge', 'The answer is for another challenge');
  if (typeof origin !== 'string' || !origin || data.origin !== origin) refuse('wrong_origin', 'The answer comes from another origin');
  if ((data.crossOrigin !== undefined && data.crossOrigin !== false) || data.topOrigin !== undefined) refuse('cross_origin', 'The answer comes from a frame on another site');
  return raw;
}

function checkAuthenticatorData(data, rpId) {
  if (typeof rpId !== 'string' || !rpId || !sameBytes(data.rpIdHash, sha256(Buffer.from(rpId, 'utf8')))) refuse('wrong_rp_id', 'The answer is for another site');
  if (!(data.flags & FLAG_UP)) refuse('user_not_present', 'Nobody confirmed the request');
  if (!(data.flags & FLAG_UV)) refuse('user_not_verified', 'The device did not check who is using it');
}

function checkEnvelope(credential) {
  if (!credential || typeof credential !== 'object' || credential.type !== 'public-key' || !credential.response || typeof credential.response !== 'object') {
    refuse('malformed', 'This is not a passkey answer');
  }
  const id = fromBase64Url(credential.id, MAX_CREDENTIAL_ID, 'id');
  if (credential.rawId !== undefined && credential.rawId !== credential.id) refuse('malformed', 'id and rawId differ');
  return { id, response: credential.response };
}

/**
 * The sign counter rule: an authenticator that counts must count up, so the same or a lower number means a copied
 * passkey or a replayed answer. Synced passkeys always send 0, which is fine as long as the stored number is 0 too.
 */
export function counterAdvanced(stored, next) {
  if (!Number.isInteger(next) || next < 0) return false;
  const before = Number.isInteger(stored) && stored >= 0 ? stored : Infinity;
  return (before === 0 && next === 0) || next > before;
}

// ---------- options for the browser ----------

export function newChallenge() {
  return toBase64Url(crypto.randomBytes(CHALLENGE_BYTES));
}

/** A random account handle. It ends up on people's devices, so it must never be an email address or a name. */
export function newUserHandle() {
  return toBase64Url(crypto.randomBytes(USER_HANDLE_BYTES));
}

function descriptors(list) {
  return (list || []).map((p) => ({ type: 'public-key', id: p.id, ...(p.transports?.length ? { transports: p.transports } : {}) }));
}

/** PublicKeyCredentialCreationOptionsJSON. `exclude`: this account's passkeys, so a device isn't registered twice. */
export function registrationOptions({ rpId, rpName, challenge, userHandle, userName, displayName, exclude = [] }) {
  return {
    rp: { id: rpId, name: rpName },
    user: { id: userHandle, name: userName, displayName: displayName || userName },
    challenge,
    pubKeyCredParams: ALGORITHMS.map((alg) => ({ type: 'public-key', alg })),
    timeout: CEREMONY_TIMEOUT_MS,
    excludeCredentials: descriptors(exclude),
    authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
    attestation: 'none',
    extensions: { credProps: true }
  };
}

/** PublicKeyCredentialRequestOptionsJSON. No list of credentials: the browser offers what it has, and nothing is given away. */
export function authenticationOptions({ rpId, challenge }) {
  return { rpId, challenge, timeout: CEREMONY_TIMEOUT_MS, userVerification: 'required', allowCredentials: [] };
}

// ---------- verifying the answers ----------

/**
 * Verifies a RegistrationResponseJSON against the challenge, origin and rpId the server expects. Returns what to store:
 * { id, publicKey (SPKI, base64url), alg, counter, transports, backupEligible, backedUp }.
 */
export function verifyRegistration({ credential, challenge, origin, rpId }) {
  const { id, response } = checkEnvelope(credential);
  const clientData = checkClientData(response.clientDataJSON, { type: 'webauthn.create', challenge, origin });
  const raw = fromBase64Url(response.attestationObject, MAX_ATTESTATION, 'attestationObject');
  const { value: attestation, end } = decodeCbor(raw);
  if (end !== raw.length) refuse('malformed_cbor', 'The attestation object has bytes left over');
  if (!(attestation instanceof Map) || attestation.size !== 3) refuse('malformed', 'The attestation object has missing or extra fields');
  const authData = attestation.get('authData');
  const statement = attestation.get('attStmt');
  if (!Buffer.isBuffer(authData) || !(statement instanceof Map)) refuse('malformed', 'The attestation object has missing or extra fields');
  const data = parseAuthenticatorData(authData, { attested: true });
  checkAuthenticatorData(data, rpId);
  const made = data.credential;
  if (!sameBytes(made.id, id)) refuse('malformed', 'The credential id does not match the answer');

  // "none" was asked for, so browsers send that, or a self-signed statement that names no device maker. Anything else
  // would be an identity claim nobody checks: refuse it.
  const fmt = attestation.get('fmt');
  if (fmt === 'packed' && statement.size === 2 && statement.get('alg') === made.alg && Buffer.isBuffer(statement.get('sig'))) {
    if (!signatureOk(made.alg, made.key, Buffer.concat([authData, sha256(clientData)]), statement.get('sig'))) refuse('bad_signature', 'The self attestation is not valid');
  } else if (fmt !== 'none' || statement.size !== 0) {
    refuse('unsupported_attestation', 'Only attestation "none" is accepted');
  }
  if (credential.clientExtensionResults?.credProps?.rk === false) refuse('not_discoverable', 'The device did not save a passkey');
  return {
    id: toBase64Url(made.id),
    publicKey: toBase64Url(made.key.export({ type: 'spki', format: 'der' })),
    alg: made.alg,
    counter: data.counter,
    transports: Array.isArray(response.transports) ? [...new Set(response.transports.filter((t) => TRANSPORTS.has(t)))] : [],
    backupEligible: Boolean(data.flags & FLAG_BE),
    backedUp: Boolean(data.flags & FLAG_BS)
  };
}

/** The credential id in an AuthenticationResponseJSON, to look the passkey up before verifying. */
export function credentialIdOf(credential) {
  return toBase64Url(checkEnvelope(credential).id);
}

/**
 * Verifies an AuthenticationResponseJSON with the stored passkey ({ id, publicKey, alg, counter, rpId, backupEligible }) of the account
 * whose user handle is `userHandle`. Returns { counter, backedUp }: store the counter before signing anyone in.
 */
export function verifyAuthentication({ credential, challenge, origin, rpId, passkey, userHandle }) {
  const { id, response } = checkEnvelope(credential);
  if (!passkey || passkey.id !== toBase64Url(id)) refuse('unknown_credential', 'This passkey is not known');
  if (passkey.rpId !== rpId) refuse('wrong_rp_id', 'This passkey was made for another hostname');
  const clientData = checkClientData(response.clientDataJSON, { type: 'webauthn.get', challenge, origin });
  const authData = fromBase64Url(response.authenticatorData, MAX_AUTH_DATA, 'authenticatorData');
  const data = parseAuthenticatorData(authData, { attested: false });
  checkAuthenticatorData(data, rpId);
  // No credential list was sent, so the authenticator must say whose passkey this is.
  const handle = fromBase64Url(response.userHandle, 64, 'userHandle');
  if (typeof userHandle !== 'string' || !sameBytes(handle, Buffer.from(userHandle, 'base64url'))) refuse('wrong_user', 'The passkey belongs to another account');
  if (!ALGORITHMS.includes(passkey.alg)) refuse('unsupported_algorithm', 'The stored passkey uses an unknown algorithm');
  const key = keyFor(passkey.alg, { key: fromBase64Url(passkey.publicKey, MAX_AUTH_DATA, 'publicKey'), format: 'der', type: 'spki' });
  const signature = fromBase64Url(response.signature, MAX_SIGNATURE, 'signature');
  if (!signatureOk(passkey.alg, key, Buffer.concat([authData, sha256(clientData)]), signature)) refuse('bad_signature', 'The signature is not valid');
  // Whether a passkey can be synced is fixed when it's made: a different answer is not the same passkey.
  if (Boolean(data.flags & FLAG_BE) !== passkey.backupEligible) refuse('backup_eligibility_changed', 'The passkey says something else about backups than when it was made');
  if (!counterAdvanced(passkey.counter, data.counter)) refuse('counter_not_advanced', 'The sign counter did not go up');
  return { counter: data.counter, backedUp: Boolean(data.flags & FLAG_BS) };
}
