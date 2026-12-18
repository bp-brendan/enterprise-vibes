import crypto from 'node:crypto';

/**
 * Limits on the routes anyone can call before signing in: launch links, invite links and passkey sign-in. Shared by
 * Clubhouse and Workplane (a test keeps the copies identical). In memory, per instance: a quiet app forgets, which is fine.
 *
 * Links are 256-bit secrets and a sign-in needs a signature, so no limit is what keeps them safe. These limits keep one
 * caller from making an app do a lot of storage reads and signature checks, and keep logs readable.
 *
 * Who a caller is: IBM doesn't document which hop of X-Forwarded-For Code Engine adds, so it's the whole header and the
 * connection's address. A caller can put more in front, but can't take out what the platform added, so nobody can use up
 * somebody else's allowance. They can get around their own by sending a different header each time: the overall ceiling
 * is for that, and it's set far above what a real team does, so a flood slows sign-in for a minute at most and never
 * touches anyone already signed in.
 *
 * `take(family, req)` → { ok: true } or { ok: false, retryAfterSec }. Families are separate allowances, for example
 * 'links' (opening and using a launch or invite link) and 'sign-in' (passkey sign-in, start and finish).
 */

export const SIGN_IN_LIMITS = Object.freeze({
  // Per caller and family, a minute: a sign-in is two requests, so this is about 15 tries, enough for a whole office
  // behind one address.
  perCaller: 30,
  // Per family for the whole instance, a minute.
  overall: 600,
  windowMs: 60_000,
  // Callers remembered at once; the oldest go first.
  maxCallers: 5000
});

export const TOO_MANY_SIGN_INS = 'Too many sign-in attempts just now. Wait a minute, then try again.';

/** A short, one-way name for whoever sent the request (see above). Never logged or stored. */
export function callerKey(req) {
  const forwarded = String(req?.headers?.['x-forwarded-for'] || '').slice(0, 1024);
  return crypto.createHash('sha256').update(`${forwarded}|${req?.socket?.remoteAddress || ''}`).digest('base64url').slice(0, 22);
}

export function createSignInLimiter({ now = () => Date.now(), limits = SIGN_IN_LIMITS } = {}) {
  const { perCaller, overall, windowMs, maxCallers } = { ...SIGN_IN_LIMITS, ...limits };
  const callers = new Map(); // `${family}:${key}` → times, oldest first
  const totals = new Map(); // family → times, oldest first

  const recent = (times, t) => {
    while (times.length && t - times[0] >= windowMs) times.shift();
    return times;
  };
  const wait = (times, t) => Math.max(1, Math.ceil((times[0] + windowMs - t) / 1000));

  function take(family, req) {
    const t = now();
    const id = `${family}:${callerKey(req)}`;
    const mine = recent(callers.get(id) || [], t);
    const all = recent(totals.get(family) || [], t);
    if (mine.length >= perCaller) return { ok: false, retryAfterSec: wait(mine, t), scope: 'caller' };
    if (all.length >= overall) return { ok: false, retryAfterSec: wait(all, t), scope: 'overall' };
    mine.push(t);
    all.push(t);
    callers.delete(id); // keeps the Map in order of last use, so the oldest caller is first
    callers.set(id, mine);
    totals.set(family, all);
    while (callers.size > maxCallers) callers.delete(callers.keys().next().value);
    return { ok: true };
  }

  return { take };
}
