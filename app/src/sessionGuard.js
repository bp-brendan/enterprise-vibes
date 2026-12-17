import crypto from 'node:crypto';
import { httpError } from './errors.js';
import { hasArrived, requestUrl } from './request.js';

/**
 * The one place that decides whether a session is still good, and the only one that signs one. The same file is in
 * app/src and team-console-app/src; a test compares them.
 *
 * A session is a signed cookie. Being signed isn't enough: it also has to belong to the current sign-in epoch ("sign
 * everyone out" starts a new one), not be signed out itself, and, with passkeys, still have its passkey. Those facts are
 * in storage, shared by every running copy of the app, so a copy that remembers them can be behind.
 *
 *   check(req)       for looking at things: may use what this copy remembers, for up to CACHE_MS
 *   checkFresh(req)  reads storage now: for anything that changes something, or hands out a session, ticket, key or link
 *
 * check() is checkFresh() by itself on every request `needsFresh` says so (session-policy.js: everything that isn't a
 * read, unless it's on a short list), so a new route is safe without anyone thinking of it.
 *
 * Two things about the request itself come from request.js: the path, which is the router's own, and that all of it has
 * arrived. Someone can hold a request open while they are removed, so a session is never checked for a change before that.
 *
 * What a session hands out carries that session's own epoch, never one read just now: what a signed-out session got in
 * the last moment is dead too. Storage, roles and the passkey list's owner rules are passed in; nothing here knows the app.
 */

export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const CACHE_MS = 30 * 1000;
export const RECENT_SIGN_IN_MS = 10 * 60 * 1000;
const CLOCK_SKEW_MS = 60 * 1000;

const FRESH = Symbol('checked against storage for this request');
const CLAIMS = Symbol('what the cookie says');

const b64u = (data) => Buffer.from(data).toString('base64url');

/**
 * `load`, run once at a time however many ask. Everyone gets a read that started after they asked (one that was already
 * running may have looked too early), so a burst costs two reads, not one each.
 */
export function sharedRead(load) {
  let running = null;
  let next = null;
  const start = () => {
    const mine = Promise.resolve(load()).finally(() => {
      if (running === mine) running = null;
    });
    running = mine;
    return mine;
  };
  return () => {
    if (!running) return start();
    next ??= running.catch(() => {}).then(() => {
      next = null;
      return running || start();
    });
    return next;
  };
}

/**
 * @param storage      getSessionEpoch(), bumpSessionEpoch({ from }), and, where the app has them, getRevokedSessions(),
 *                     revokeSession(sid, exp) and getPasskeys()
 * @param cookieName   (isHttps) => name
 * @param isHttps      (req) => boolean
 * @param passkeyAccount  with passkeys only: (doc, claims) => the account a session belongs to, or null
 * @param needsFresh   (method, pathname) => whether a request must not use remembered facts
 * @param admit        (claims) => the session as the app sees it (roles and so on), or null to refuse
 * @param unreadable   (err) => what to throw when storage can't be read
 */
export function createSessionGuard({
  secret,
  storage,
  cookieName,
  isHttps = () => false,
  passkeyAccount = null,
  needsFresh = (method) => !['GET', 'HEAD', 'OPTIONS'].includes(method),
  admit = (claims) => claims,
  unreadable = (err) => err,
  now = () => Date.now(),
  cacheMs = CACHE_MS
}) {
  const signingSecret = secret || crypto.randomBytes(32).toString('hex');

  // ---------- signed values ----------

  const mac = (purpose, body) => crypto.createHmac('sha256', signingSecret).update(`${purpose}.${body}`).digest();

  function seal(purpose, payload) {
    const body = b64u(JSON.stringify(payload));
    return `${body}.${b64u(mac(purpose, body))}`;
  }

  function unseal(purpose, value) {
    const [body, sig, more] = typeof value === 'string' ? value.split('.') : [];
    if (!body || !sig || more !== undefined) return null;
    const got = Buffer.from(sig, 'base64url');
    const want = mac(purpose, body);
    if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
    try {
      const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      return payload && typeof payload.exp === 'number' && now() <= payload.exp ? payload : null;
    } catch {
      return null;
    }
  }

  /** Other short-lived signed values (a sign-in on its way, a consent form). Never a session: those come from issue(). */
  function sign(purpose, payload) {
    if (purpose === 'session') throw new Error('Sessions are signed by sessionGuard.issue() only');
    return seal(purpose, payload);
  }

  // ---------- the facts ----------

  let cache = null; // { at, epoch, revoked, passkeys }
  let generation = 0; // goes up when this copy changes the facts: a read from before that is never remembered

  const readFacts = sharedRead(async () => {
    const from = generation;
    const at = now();
    try {
      const [epoch, revoked, passkeys] = await Promise.all([
        storage?.getSessionEpoch ? storage.getSessionEpoch() : 0,
        storage?.getRevokedSessions ? storage.getRevokedSessions() : [],
        passkeyAccount ? storage.getPasskeys() : null
      ]);
      const facts = { at, epoch, revoked: new Set(revoked.map((r) => r.sid)), passkeys };
      if (from === generation) cache = facts;
      return facts;
    } catch (err) {
      throw unreadable(err);
    }
  });

  function forget() {
    generation += 1;
    cache = null;
  }

  const epochOf = (from) => (Number.isInteger(from?.ep) ? from.ep : 0);
  const passkeyOf = (claims, facts) => {
    const account = passkeyAccount(facts.passkeys, claims);
    return Boolean(account) && (account.gen ?? 0) === (claims.gen ?? 0) && account.passkeys.some((p) => p.recordId === claims.pk);
  };

  function holds(claims, facts, withPasskey = Boolean(passkeyAccount)) {
    if (epochOf(claims) !== facts.epoch) return false;
    if (claims.sid && facts.revoked.has(claims.sid)) return false;
    return !withPasskey || passkeyOf(claims, facts);
  }

  /**
   * Whether a newer look at storage could still let this one in: it's from an epoch, or has a passkey, this copy can't
   * have heard of. The epoch only goes up and nothing is ever un-revoked, so any other no is final.
   */
  function mayBeNewer(claims, facts) {
    if (epochOf(claims) !== facts.epoch) return epochOf(claims) > facts.epoch;
    if (!passkeyAccount || (claims.sid && facts.revoked.has(claims.sid))) return false;
    const gen = passkeyAccount(facts.passkeys, claims)?.gen ?? 0;
    if ((claims.gen ?? 0) !== gen) return (claims.gen ?? 0) > gen;
    return Number(claims.at) > facts.at - CLOCK_SKEW_MS; // signed in since this copy looked, so the passkey may be new too
  }

  async function factsFor(claims, fresh, ok) {
    if (!fresh && cache && now() - cache.at < cacheMs) {
      // Only something this app signed gets here, so a made-up cookie can't cause a second look.
      if (ok(cache) || !mayBeNewer(claims, cache)) return cache;
    }
    return readFacts();
  }

  // ---------- checking ----------

  function cookieValue(req) {
    const name = cookieName(isHttps(req));
    for (const part of String(req?.headers?.cookie || '').split(';')) {
      const at = part.indexOf('=');
      if (at === -1 || part.slice(0, at).trim() !== name) continue;
      try {
        return decodeURIComponent(part.slice(at + 1).trim());
      } catch {
        return '';
      }
    }
    return '';
  }

  async function verify(req, fresh) {
    if (fresh && !hasArrived(req)) throw new Error('A session was checked before the whole request arrived: settleBody() comes first');
    const claims = unseal('session', cookieValue(req));
    // A passkey session is only for an app that signs in with passkeys, and the other way round.
    if (!claims || (claims.method === 'passkey') !== Boolean(passkeyAccount)) return null;
    const facts = await factsFor(claims, fresh, (f) => holds(claims, f));
    if (!holds(claims, facts)) return null;
    const session = await admit({ ...claims });
    if (!session) return null;
    return { ...session, [CLAIMS]: claims, ...(fresh ? { [FRESH]: true } : {}) };
  }

  const check = (req) => verify(req, Boolean(needsFresh(String(req?.method || 'GET').toUpperCase(), requestUrl(req).pathname)));

  /** Whether this looks like someone who is signed in, to accept a large upload from. Never a reason to let them do anything. */
  const seemsSignedIn = async (req) => Boolean(await verify(req, false));

  /** `recent`: also that the passkey was used in the last 10 minutes; throws (code 'confirm') when it wasn't. */
  async function checkFresh(req, { recent = false } = {}) {
    const session = await verify(req, true);
    if (session && recent) requireRecent(session);
    return session;
  }

  function requireRecent(session) {
    const age = now() - Number(session?.at);
    if (age < RECENT_SIGN_IN_MS && age > -CLOCK_SKEW_MS) return;
    throw Object.assign(httpError(403, "Confirm it's you with your passkey first."), { code: 'confirm', passkey: true });
  }

  /** For code that hands something out: a route that got here with a remembered answer is a bug, not a visitor's mistake. */
  function assertFresh(from) {
    if (!from?.[FRESH]) throw new Error('Not checked against storage: use sessionGuard.checkFresh(), or list the route in session-policy.js');
    return from;
  }

  // ---------- handing out ----------

  /** The start of a sign-in, before anything about it is checked or saved: if everyone is signed out meanwhile, so is it. */
  async function begin() {
    try {
      return { ep: storage?.getSessionEpoch ? await storage.getSessionEpoch() : 0, [FRESH]: true };
    } catch (err) {
      throw unreadable(err);
    }
  }

  /** A session cookie's value, in the epoch of `from`: a sign-in's begin(), or a session. */
  function issue(from, claims, { exp = now() + SESSION_TTL_MS } = {}) {
    return seal('session', { ...claims, ep: epochOf(from), exp });
  }

  /** What ties something handed out elsewhere (a tools sign-in, an agent's one-time code) to the session `from`. */
  function stamp(from) {
    const { sid, pk, acc, gen } = assertFresh(from)[CLAIMS] || {};
    return { e: epochOf(from), ...Object.fromEntries(Object.entries({ sid, pk, acc, gen }).filter(([, v]) => v !== undefined)) };
  }

  /** Whether the session a stamp came from is still good. One that was cut down to `e` is judged by the epoch alone. */
  async function stampHolds(bound, { fresh = false } = {}) {
    if (!Number.isInteger(bound?.e)) return false;
    const claims = { ...bound, ep: bound.e };
    const good = (facts) => holds(claims, facts, Boolean(passkeyAccount && bound.pk));
    return good(await factsFor(claims, fresh, good));
  }

  /**
   * In a write, about the session that asked for it: whether everyone, or this session, was signed out since it was
   * checked. Always read now; its passkey is in the document being written, so the caller looks at that.
   */
  async function notEnded(session) {
    const [epoch, revoked] = await Promise.all([storage?.getSessionEpoch ? storage.getSessionEpoch() : 0, storage?.getRevokedSessions ? storage.getRevokedSessions() : []]).catch((err) => { throw unreadable(err); });
    return epochOf(session) === epoch && !(session.sid && revoked.some((r) => r.sid === session.sid));
  }

  /** The same session with something about it changed, and the time it had left. */
  function renew(session, changes) {
    const claims = { ...assertFresh(session)[CLAIMS], ...changes };
    return { value: issue(claims, claims, { exp: claims.exp }), maxAgeMs: Math.max(0, claims.exp - now()) };
  }

  // ---------- ending ----------

  async function endAll() {
    if (storage?.bumpSessionEpoch) await storage.bumpSessionEpoch();
    forget();
  }

  /**
   * Ends every session but `session`, and returns its new cookie value (with `changes`) and the time it had left. Null when it had ended
   * itself: the new epoch is written only over the session's own, so it can't come back to life this way.
   */
  async function endOthers(session, changes = {}) {
    const ep = await storage.bumpSessionEpoch({ from: epochOf(assertFresh(session)) });
    forget();
    return ep === null ? null : renew(session, { ...changes, ep });
  }

  /** Ends the session in this request only. False when there is none. */
  async function endOne(req) {
    const claims = unseal('session', cookieValue(req));
    if (!claims) return false;
    if (claims.sid && storage?.revokeSession) {
      await storage.revokeSession(claims.sid, claims.exp);
      forget();
    }
    return true;
  }

  return { check, checkFresh, seemsSignedIn, requireRecent, assertFresh, begin, issue, stamp, stampHolds, notEnded, renew, endAll, endOthers, endOne, forget, sign, open: unseal };
}
