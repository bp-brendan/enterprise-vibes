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
 * is for that. It's set far above what a real team does, but someone who keeps flooding can hold it for as long as they
 * keep going, and then nobody can sign in meanwhile. People already signed in are never affected, and the launch link,
 * the way back in when nobody can sign in, has no ceiling (`{ ceiling: false }`): only its own per-caller limit.
 *
 * `take(family, req, { times, ceiling })` → { ok: true } or { ok: false, retryAfterSec, scope }. Families are
 * separate allowances: 'links' (opening and using an invite link), 'launch' (the launch link) and 'sign-in' (passkey
 * sign-in, start and finish). `times`: a larger allowance for a family whose one try takes several requests.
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

/** How each family is taken: an invite link takes three requests (look, start, finish), so it gets twice the allowance. */
export const FAMILY_OPTIONS = Object.freeze({
  links: Object.freeze({ times: 2 }),
  launch: Object.freeze({ ceiling: false }),
  'sign-in': Object.freeze({})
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

  function take(family, req, { times = 1, ceiling = true } = FAMILY_OPTIONS[family] || {}) {
    const mineMax = perCaller * times;
    const t = now();
    const id = `${family}:${callerKey(req)}`;
    const mine = recent(callers.get(id) || [], t);
    const all = recent(totals.get(family) || [], t);
    if (mine.length >= mineMax) return { ok: false, retryAfterSec: wait(mine, t), scope: 'caller' };
    if (ceiling && all.length >= overall) return { ok: false, retryAfterSec: wait(all, t), scope: 'overall' };
    mine.push(t);
    if (ceiling) all.push(t);
    callers.delete(id); // keeps the Map in order of last use, so the oldest caller is first
    callers.set(id, mine);
    totals.set(family, all);
    while (callers.size > maxCallers) callers.delete(callers.keys().next().value);
    return { ok: true };
  }

  return { take };
}
