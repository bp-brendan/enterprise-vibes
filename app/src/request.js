import { httpError } from './errors.js';

/**
 * What a request asks for, and all of what it sends, settled once for the router, the routes and sessionGuard.js. The
 * same file is in app/src and team-console-app/src; a test compares them.
 *
 * Two rules live here, because breaking either lets an ended session do something:
 *   - one path: the one the router uses is the one the session is checked for;
 *   - the body first: someone can send a request's headers, wait to be removed, and send the rest later. So whether a
 *     session is still good is only asked once everything has arrived (the guard refuses to answer before that).
 */

/** Up to here a body is read before anything is known about who sends it. More only for someone with a way in. */
export const OPEN_BODY_BYTES = 1024 * 1024;
export const BODY_TIMEOUT_MS = 60 * 1000;
export const UPLOAD_TIMEOUT_MS = 5 * 60 * 1000; // a 20 MB upload at under 1 Mbit/s

const urls = new WeakMap(); // request → URL
const bodies = new WeakMap(); // request → Promise<{ buffer } | { error }>
const settled = new WeakSet();

const tooLarge = (max) => httpError(413, `This is larger than the ${max < OPEN_BODY_BYTES ? `${Math.floor(max / 1024)} KB` : `${Math.floor(max / 1024 / 1024)} MB`} accepted here.`, { expose: true });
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

function receive(req, { limit, known, timeoutMs }) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let trusted = false;
    const stop = (result) => {
      clearTimeout(timer);
      req.off('data', onData).off('end', onEnd).off('error', onBroken).off('close', onBroken);
      if (result.error) req.resume(); // whatever still comes is thrown away
      resolve(result);
    };
    const refuse = (status, message) => stop({ error: httpError(status, message, { expose: true }) });
    const onEnd = () => stop({ buffer: Buffer.concat(chunks, size) });
    const onBroken = () => refuse(400, 'The request stopped before all of it arrived.');
    const onData = (chunk) => {
      size += chunk.length;
      if (size > limit) return stop({ error: tooLarge(limit) });
      chunks.push(chunk);
      if (size <= OPEN_BODY_BYTES || trusted || !known) return undefined;
      trusted = true;
      req.pause();
      return Promise.resolve().then(known).then((yes) => (yes ? req.resume() : refuse(401, 'Sign in first.')), (error) => stop({ error }));
    };
    const timer = setTimeout(() => refuse(408, 'The request took too long to arrive. Please try again.'), timeoutMs);
    timer.unref?.();
    req.on('data', onData).on('end', onEnd).on('error', onBroken).on('close', onBroken);
  });
}

/**
 * Waits until everything the request sends has arrived, or won't be accepted (too large, too slow, or a large one from
 * nobody we know: `known()` is asked then). Never throws: reading the body afterwards does.
 */
export async function settleBody(req, { limit, known = null, timeoutMs = limit > OPEN_BODY_BYTES ? UPLOAD_TIMEOUT_MS : BODY_TIMEOUT_MS }) {
  if (!bodies.has(req)) {
    const declared = Number(req.headers['content-length']);
    bodies.set(req, declared > limit
      ? Promise.resolve({ error: tooLarge(limit) })
      : receive(req, { limit, known, timeoutMs }));
  }
  const result = await bodies.get(req);
  settled.add(req);
  return result;
}

/** The whole body, at most `maxBytes`. Routes that check no session may be the first to ask for it. */
export async function readBody(req, maxBytes) {
  const { buffer, error } = await settleBody(req, { limit: maxBytes });
  if (error) throw error;
  if (buffer.length > maxBytes) throw tooLarge(maxBytes);
  return buffer;
}

/** False while a request that changes something may still be arriving: too early to say whether its session is good. */
export const hasArrived = (req) => isRead(req?.method) || req?.complete !== false || settled.has(req);
