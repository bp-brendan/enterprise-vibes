import { httpError } from './errors.js';

/**
 * What a request asks for, and all of what it sends, settled once for the router, the routes and sessionGuard.js. The
 * same file is in app/src and team-console-app/src; a test compares them.
 *
 * Three rules live here. Breaking one of the first two lets an ended session do something:
 *   - one path: the one the router uses is the one the session is checked for;
 *   - the body first: someone can send a request's headers, wait to be removed, and send the rest later. So whether a
 *     session is still good is only asked once everything has arrived (the guard refuses to answer before that);
 *   - strangers can't fill the memory: what arrives is copied into one buffer (kept as it comes, a body sent byte by byte
 *     takes a few hundred times its size), it's small until the sender is known, and together they get a fixed amount.
 */

/** The most taken from a request before asking who sends it: an item for a hosted page (64 KB) with what is around it. */
export const OPEN_BODY_BYTES = 72 * 1024;
/** How long a body may take to arrive. A little under the 120 seconds Code Engine gives a request, so the answer is ours. */
export const BODY_TIMEOUT_MS = 100 * 1000;
/** GitHub gives up on a delivery after 10 seconds. */
export const HOOK_TIMEOUT_MS = 10 * 1000;
/** Node keeps this much of a body that isn't being read. For http.createServer: the less, the fewer pieces. */
export const SERVER_OPTIONS = { highWaterMark: 16 * 1024 };

// What requests from nobody we know may take in all. Webhooks have their own share: those can only be checked whole, and
// a flood of them must not keep people out. The first is more than an instance's requests (100) can use with small bodies.
const SHARES = { open: 16 * 1024 * 1024, hook: 12 * 1024 * 1024 };
// What Node may hold of a body while we ask who sends it. Without a Content-Length it may come, and be held, byte by byte.
const WAITING_BYTES = { declared: 128 * 1024, unknown: 4 * 1024 * 1024 };
const LINGER_MS = 5 * 1000;
const RETRY_AFTER_SEC = 5;
const used = { open: 0, hook: 0 };

const urls = new WeakMap(); // request → URL
const bodies = new WeakMap(); // request → Promise<{ buffer } | { error }>
const answers = new WeakMap(); // request → its response
const settled = new WeakSet();

const tooLarge = (max) => httpError(413, `This is larger than the ${max < 1024 * 1024 ? `${Math.floor(max / 1024)} KB` : `${Math.floor(max / 1024 / 1024)} MB`} accepted here.`, { expose: true });
const isRead = (method) => ['GET', 'HEAD', 'OPTIONS'].includes(String(method || 'GET').toUpperCase());

/**
 * The address asked for, without ever trusting the Host header. URL reads "\" as "/" and stops at "#", so an address with
 * either could mean one thing to a check and another to the router: no browser sends one, and it's refused (400).
 */
export function requestUrl(req) {
  const known = urls.get(req);
  if (known) return known;
  const raw = String(req?.url || '/');
  let url = null;
  if (!/[\\#\s\p{Cc}]/u.test(raw)) {
    try {
      // Anything but a path is the absolute form proxies use.
      const { pathname, search } = raw.startsWith('/') ? { pathname: raw, search: '' } : new URL(raw);
      url = new URL(`http://localhost${pathname}${search}`);
    } catch {
      url = null;
    }
  }
  if (!url) throw httpError(400, 'That address is not valid.', { expose: true });
  urls.set(req, url);
  return url;
}

/**
 * First for every request. Nothing reads the body of one that only looks, so it goes at once. And one that's answered
 * before all of it arrived gets a moment to finish, then its connection is closed: kept open, it would go on sending, or
 * just sit there, and a server that's closing waits for it.
 */
export function beginRequest(req, res) {
  answers.set(req, res);
  if (isRead(req.method)) req.resume();
  res.once('close', () => {
    if (req.complete) return;
    req.resume();
    setTimeout(() => req.complete || req.socket.destroy(), LINGER_MS).unref();
  });
}

function tooBusy() {
  const error = httpError(503, 'Too much is arriving at once. Please try again in a moment.', { expose: true });
  return Object.assign(error, { code: 'busy', retryAfterSec: RETRY_AFTER_SEC });
}

/** One request's part of a share. `take(bytes)` is its new total; false when there isn't room. */
function shareOf(name) {
  let mine = 0;
  return {
    take(bytes) {
      if (bytes > mine && used[name] - mine + bytes > SHARES[name]) return false;
      used[name] += bytes - mine;
      mine = bytes;
      return true;
    }
  };
}

function receive(req, { limit, known, timeoutMs, share, declared }) {
  return new Promise((resolve) => {
    let buffer = Buffer.alloc(0);
    let size = 0;
    let trusted = false;
    let over = false;
    const stop = (result) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      req.off('data', onData).off('end', onEnd).off('error', onBroken).off('close', onBroken);
      if (result.error) {
        buffer = null;
        share.take(0);
        req.resume(); // whatever still comes is thrown away
      }
      resolve(result);
    };
    const refuse = (status, message) => stop({ error: httpError(status, message, { expose: true }) });
    const onEnd = () => stop({ buffer: buffer.subarray(0, size) });
    const onBroken = () => refuse(400, 'The request stopped before all of it arrived.');

    function add(chunk) {
      const needed = size + chunk.length;
      if (needed > buffer.length) {
        const most = trusted || !known ? limit : Math.min(limit, OPEN_BODY_BYTES);
        const room = trusted && declared ? declared : Math.min(most, Math.max(needed, buffer.length * 2, 4096));
        if (!trusted && !share.take(room)) return stop({ error: tooBusy() });
        const larger = Buffer.allocUnsafeSlow(Math.max(room, needed));
        buffer.copy(larger, 0, 0, size);
        buffer = larger;
      }
      chunk.copy(buffer, size);
      size = needed;
      return undefined;
    }

    /** Who sends this? Nothing more is read until that's clear. */
    async function identify(chunk) {
      req.pause();
      if (!share.take(buffer.length + (declared ? WAITING_BYTES.declared : WAITING_BYTES.unknown))) return stop({ error: tooBusy() });
      try {
        if (!(await known())) return refuse(401, 'Sign in first.');
      } catch (error) {
        return stop({ error });
      }
      if (over) return undefined; // it took too long, or they went away
      trusted = true;
      share.take(0);
      if (chunk) add(chunk);
      return req.resume();
    }

    const onData = (chunk) => {
      if (size + chunk.length > limit) return stop({ error: tooLarge(limit) });
      if (size + chunk.length > OPEN_BODY_BYTES && known && !trusted) return identify(chunk);
      return add(chunk);
    };
    const timer = setTimeout(() => refuse(408, 'The request took too long to arrive. Please try again.'), timeoutMs);
    timer.unref?.();
    req.on('end', onEnd).on('error', onBroken).on('close', onBroken);
    if (declared > OPEN_BODY_BYTES && known) identify().then(() => trusted && req.on('data', onData));
    else req.on('data', onData);
  });
}

/**
 * Waits until everything the request sends has arrived, or won't be accepted (too large, too slow, or a large one from
 * nobody we know: `known()` is asked first). Reading the body afterwards says which. Throws only when there's no room (503),
 * which is the answer whatever was asked for. What a stranger sends counts until it's answered.
 */
export async function settleBody(req, { limit, known = null, timeoutMs = BODY_TIMEOUT_MS, share: name = 'open' }) {
  if (!bodies.has(req)) {
    const declared = Number(req.headers['content-length']) || 0;
    const share = shareOf(name);
    const res = answers.get(req);
    if (declared > limit) req.resume();
    bodies.set(req, declared > limit
      ? Promise.resolve({ error: tooLarge(limit) })
      : receive(req, { limit, known, timeoutMs, share, declared }).finally(() => {
        if (!res || res.closed) share.take(0);
        else res.once('close', () => share.take(0));
      }));
  }
  const result = await bodies.get(req);
  settled.add(req);
  if (result.error?.code === 'busy') throw result.error;
  return result;
}

/** The whole body, at most `maxBytes`. Routes that check no session may be the first to ask for it. */
export async function readBody(req, maxBytes, options = {}) {
  const { buffer, error } = await settleBody(req, { limit: maxBytes, ...options });
  if (error) throw error;
  if (buffer.length > maxBytes) throw tooLarge(maxBytes);
  return buffer;
}

const SIGNATURE_RE = /^sha256=[0-9a-f]{64}$/i;

/** A GitHub delivery. Whether it's from GitHub only shows once all of it is here, so a large one must at least look like it. */
export const readHook = (req, maxBytes) => readBody(req, SIGNATURE_RE.test(String(req.headers['x-hub-signature-256'] || '').trim()) ? maxBytes : OPEN_BODY_BYTES, { share: 'hook', timeoutMs: HOOK_TIMEOUT_MS });

/** False while a request that changes something may still be arriving: too early to say whether its session is good. */
export const hasArrived = (req) => isRead(req?.method) || req?.complete !== false || settled.has(req);
