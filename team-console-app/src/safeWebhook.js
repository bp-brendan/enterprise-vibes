import crypto from 'node:crypto';
import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';

/**
 * Outbound webhook delivery for notifications, safe against SSRF: https only, no credentials in the URL, the host is
 * resolved and every address checked (loopback, private RFC 1918, CGNAT, link-local and the cloud metadata address,
 * unique-local and other IPv6 equivalents are refused), the connection is pinned to the checked address (no DNS
 * rebinding), redirects are never followed, and the request has a timeout and size caps.
 */
export const MAX_BODY_BYTES = 24 * 1024; // Teams allows 28 KB; stay well under it for every channel
export const MAX_RESPONSE_BYTES = 16 * 1024;
export const TIMEOUT_MS = 10_000;
export const REPLAY_WINDOW_SECONDS = 300;

const V4_BLOCKS = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4]
];
const v4num = (ip) => ip.split('.').reduce((n, o) => (n << 8) + Number(o), 0) >>> 0;
const inV4 = (ip, [base, bits]) => (bits === 0 ? true : (v4num(ip) >>> (32 - bits)) === (v4num(base) >>> (32 - bits)));

/** True for any address a notification must never be sent to. */
export function isBlockedAddress(address) {
  const ip = String(address || '').replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  if (net.isIPv4(ip)) return V4_BLOCKS.some((b) => inV4(ip, b));
  if (!net.isIPv6(ip)) return true;
  if (ip === '::' || ip === '::1') return true;
  // IPv4-mapped or -compatible (::ffff:a.b.c.d, ::a.b.c.d) and NAT64 (64:ff9b::/96): check the embedded IPv4.
  const embedded = ip.match(/^(?:::ffff:|::|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/);
  if (embedded) return isBlockedAddress(embedded[1]);
  const mappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const n = (parseInt(mappedHex[1], 16) << 16) | parseInt(mappedHex[2], 16);
    return isBlockedAddress([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'));
  }
  const first = parseInt(ip.split(':')[0] || '0', 16);
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((first & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local (deprecated)
  if ((first & 0xff00) === 0xff00) return true; // multicast
  if (ip.startsWith('2001:db8:') || ip.startsWith('100::')) return true; // documentation, discard
  return false;
}

/** The URL problem in plain words, or '' when it may be used (before DNS: https, no credentials, no IP literal inside a blocked range). */
export function urlProblem(raw) {
  let u;
  try {
    u = new URL(String(raw || '').trim());
  } catch {
    return 'Enter a full https:// URL.';
  }
  if (u.protocol !== 'https:') return 'The URL must start with https://.';
  if (u.username || u.password) return "The URL can't contain a user name or password.";
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) return "That host isn't reachable from the internet.";
  if (net.isIP(host) && isBlockedAddress(host)) return 'That address is private or reserved.';
  if (String(raw).length > 2000) return 'The URL is too long.';
  return '';
}

/**
 * A dns.lookup replacement that refuses blocked addresses, so the socket only ever connects to a checked address.
 * `resolver(host, opts, cb)` is dns.lookup by default (tests pass a fake).
 */
export function guardedLookup(resolver = dns.lookup) {
  return (host, opts, cb) => {
    const options = typeof opts === 'function' ? {} : opts || {};
    const done = typeof opts === 'function' ? opts : cb;
    resolver(host, { ...options, all: true }, (err, addresses) => {
      if (err) return done(err);
      const list = (Array.isArray(addresses) ? addresses : [{ address: addresses, family: net.isIPv6(addresses) ? 6 : 4 }]).filter(Boolean);
      if (!list.length) return done(Object.assign(new Error(`No address for ${host}`), { code: 'ENOTFOUND' }));
      const bad = list.find((a) => isBlockedAddress(a.address));
      if (bad) return done(Object.assign(new Error(`Refused: ${host} resolves to a private or reserved address.`), { code: 'EBLOCKED' }));
      if (options.all) return done(null, list);
      return done(null, list[0].address, list[0].family);
    });
  };
}

/**
 * POST JSON over https with the guards above. Resolves { status, body } (body capped); a 3xx is returned as is,
 * never followed. Throws on network errors, timeouts and refused addresses.
 */
export function safePost(rawUrl, body, { headers = {}, resolver, timeoutMs = TIMEOUT_MS } = {}) {
  const problem = urlProblem(rawUrl);
  if (problem) return Promise.reject(Object.assign(new Error(problem), { code: 'EBADURL' }));
  const payload = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  if (payload.length > MAX_BODY_BYTES) return Promise.reject(Object.assign(new Error('Notification too large.'), { code: 'ETOOBIG' }));
  const u = new URL(rawUrl);
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        protocol: 'https:',
        hostname: u.hostname.replace(/^\[|\]$/g, ''),
        port: u.port || 443,
        path: `${u.pathname}${u.search}`,
        method: 'POST',
        lookup: guardedLookup(resolver),
        headers: { 'Content-Type': 'application/json', 'Content-Length': payload.length, 'User-Agent': 'Teamspace-Notifications/1', ...headers },
        timeout: timeoutMs
      },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (c) => {
          size += c.length;
          if (size <= MAX_RESPONSE_BYTES) chunks.push(c);
          else res.destroy();
        });
        res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8').slice(0, MAX_RESPONSE_BYTES) }));
        res.on('close', () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
        res.on('error', reject);
      }
    );
    // A literal IP host skips lookup, so check it here as well.
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host) && isBlockedAddress(host)) {
      req.destroy();
      return reject(Object.assign(new Error('That address is private or reserved.'), { code: 'EBLOCKED' }));
    }
    req.on('timeout', () => req.destroy(Object.assign(new Error('The webhook did not answer in time.'), { code: 'ETIMEDOUT' })));
    req.on('error', reject);
    req.end(payload);
  });
}

/**
 * Signature headers for the generic webhook: HMAC-SHA256 over `${timestamp}.${body}` with the shared secret.
 * Receivers recompute it, compare in constant time and reject timestamps older than REPLAY_WINDOW_SECONDS.
 */
export function signatureHeaders(secret, body, { timestamp = Math.floor(Date.now() / 1000) } = {}) {
  const sig = crypto.createHmac('sha256', String(secret)).update(`${timestamp}.${body}`).digest('hex');
  return { 'X-Teamspace-Timestamp': String(timestamp), 'X-Teamspace-Signature': `sha256=${sig}` };
}

/** Receiver-side check (used by tests and shown in the docs): true when the signature matches and is fresh. */
export function verifySignature(secret, body, headers, { now = Math.floor(Date.now() / 1000), windowSeconds = REPLAY_WINDOW_SECONDS } = {}) {
  const ts = Number(headers['x-teamspace-timestamp'] ?? headers['X-Teamspace-Timestamp']);
  const given = String(headers['x-teamspace-signature'] ?? headers['X-Teamspace-Signature'] ?? '');
  if (!Number.isFinite(ts) || Math.abs(now - ts) > windowSeconds) return false;
  const want = `sha256=${crypto.createHmac('sha256', String(secret)).update(`${ts}.${body}`).digest('hex')}`;
  return given.length === want.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(want));
}
