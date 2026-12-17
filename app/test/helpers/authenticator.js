// A passkey authenticator in software, for tests: real key pairs from node:crypto, and the JSON a browser would send.
// Every part can be changed (`tweak`), so each server check can be seen to refuse.
import crypto from 'node:crypto';

const ALGS = {
  ES256: { alg: -7, pair: () => crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }) },
  EdDSA: { alg: -8, pair: () => crypto.generateKeyPairSync('ed25519') },
  RS256: { alg: -257, pair: (bits = 2048) => crypto.generateKeyPairSync('rsa', { modulusLength: bits }) }
};

export const sha256 = (data) => crypto.createHash('sha256').update(data).digest();
export const b64u = (data) => Buffer.from(data).toString('base64url');

function head(major, n) {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  return Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
}

/** CBOR for what passkeys use: whole numbers, text, bytes and maps (as a Map, in the order given). */
export function cbor(value) {
  if (Number.isInteger(value)) return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  if (typeof value === 'string') return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)]);
  if (value instanceof Map) return Buffer.concat([head(5, value.size), ...[...value].flatMap(([k, v]) => [cbor(k), cbor(v)])]);
  throw new Error('not supported in tests');
}

export function coseKey(publicKey) {
  const jwk = publicKey.export({ format: 'jwk' });
  const bytes = (s) => Buffer.from(s, 'base64url');
  if (jwk.kty === 'EC') return new Map([[1, 2], [3, -7], [-1, 1], [-2, bytes(jwk.x)], [-3, bytes(jwk.y)]]);
  if (jwk.kty === 'OKP') return new Map([[1, 1], [3, -8], [-1, 6], [-2, bytes(jwk.x)]]);
  return new Map([[1, 3], [3, -257], [-1, bytes(jwk.n)], [-2, bytes(jwk.e)]]);
}

export function createAuthenticator({ name = 'ES256', counts = true, rsaBits } = {}) {
  const { alg, pair } = ALGS[name];
  const keys = pair(rsaBits);
  const id = crypto.randomBytes(32);
  const device = { alg, id: b64u(id), keys, counter: 0, userHandle: null };

  const clientData = (type, challenge, origin, tweak) => Buffer.from(tweak.clientDataRaw ?? JSON.stringify({ type, challenge, origin, crossOrigin: false, ...tweak.clientData }));

  function authData(rpId, tweak, credential = Buffer.alloc(0)) {
    if (counts) device.counter += 1;
    const count = Buffer.alloc(4);
    count.writeUInt32BE(tweak.counter ?? device.counter);
    return Buffer.concat([sha256(tweak.rpId ?? rpId), Buffer.from([tweak.flags ?? (credential.length ? 0x45 : 0x05)]), count, credential, tweak.extra ?? Buffer.alloc(0)]);
  }

  const sign = (data) => (name === 'EdDSA' ? crypto.sign(null, data, keys.privateKey) : crypto.sign('sha256', data, keys.privateKey));

  /** RegistrationResponseJSON for PublicKeyCredentialCreationOptionsJSON. */
  device.create = (options, origin, tweak = {}) => {
    device.userHandle = options.user.id;
    const idLength = Buffer.from([0, id.length]);
    const key = tweak.keyBytes ?? cbor(tweak.cose ?? coseKey(keys.publicKey));
    const data = authData(options.rp.id, tweak, Buffer.concat([Buffer.alloc(16), idLength, id, key]));
    const json = clientData('webauthn.create', options.challenge, origin, tweak);
    const statement = tweak.selfAttested ? new Map([['alg', alg], ['sig', tweak.sig ?? sign(Buffer.concat([data, sha256(json)]))]]) : tweak.attStmt ?? new Map();
    const object = tweak.attestation ?? cbor(new Map([['fmt', tweak.fmt ?? (tweak.selfAttested ? 'packed' : 'none')], ['attStmt', statement], ['authData', data]]));
    return {
      id: device.id, rawId: device.id, type: 'public-key',
      response: { clientDataJSON: b64u(json), attestationObject: b64u(object), transports: ['internal', 'hybrid'] },
      clientExtensionResults: { credProps: { rk: tweak.rk ?? true } },
      ...tweak.credential
    };
  };

  /** AuthenticationResponseJSON for PublicKeyCredentialRequestOptionsJSON. */
  device.get = (options, origin, tweak = {}) => {
    const data = authData(options.rpId, tweak);
    const json = clientData('webauthn.get', options.challenge, origin, tweak);
    return {
      id: device.id, rawId: device.id, type: 'public-key',
      response: {
        clientDataJSON: b64u(json), authenticatorData: b64u(data), signature: b64u(tweak.sig ?? sign(Buffer.concat([data, sha256(json)]))),
        userHandle: tweak.userHandle === undefined ? device.userHandle : tweak.userHandle
      },
      ...tweak.credential
    };
  };
  return device;
}
