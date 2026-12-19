import crypto from 'node:crypto';
import { parseCookies } from './auth.js';
import { httpError, logError } from './errors.js';
import { sanitizeReturnPath } from './return-path.js';
import { createSeenList } from './seen-list.js';
import { sharedRead } from './sessionGuard.js';
import {
  CEREMONY_TIMEOUT_MS,
  WebAuthnError,
  authenticationOptions,
  counterAdvanced,
  credentialIdOf,
  newChallenge,
  newUserHandle,
  registrationOptions,
  rpIdForOrigin,
  verifyAuthentication,
  verifyRegistration
} from './webauthn.js';

/**
 * Passkey sign-in for the studio (SIGNIN_METHOD=passkey). webauthn.js checks the cryptography; this file decides who may
 * create a passkey and who a passkey signs in.
 *
 * Everything is in _meta/passkeys.json, changed only by conditional writes (storage.updatePasskeys):
 *   accounts    [{ handle, role: 'owner' | 'user', uid, email, gen, passkeys: [...] }]: one owner, and invited colleagues.
 *               The owner's `gen` goes up when a passkey is removed: their sessions carry it
 *   invites     [{ hash, uid, email, createdAt, expiresAt, pk }]: SHA-256 of the link's secret, at most one per person.
 *               `pk`: the owner's passkey it was made with; removing that one ends the link
 *   launchUsed  SHA-256 of the launch links already used
 *   answered    ids of the requests a sign-in or registration has used, until they expire (single use on every instance)
 * A colleague's `uid` is also in _meta/users.json (signInId). That list decides: a passkey whose uid isn't there any more
 * signs nobody in, also if the clean-up here failed.
 * Whoever changes something is looked up again inside the write (`actor`): of two changes at once, the one whose session
 * the other just ended is refused.
 */

export const PASSKEY_MAX = 10;
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const CEREMONY_COOKIE = 'ev_passkey';
export const ARRIVAL_COOKIE = 'ev_passkey_done';
const ARRIVAL_TTL_MS = 2 * 60 * 1000;
const CACHE_MS = 30 * 1000;
const MAX_NAME = 60;
const MAX_USED_LAUNCH_LINKS = 20;
const RP_NAME = 'Enterprise Vibes Clubhouse';
const SECRET_RE = /^[A-Za-z0-9_-]{43}$/;

const SIGN_IN_REFUSED = "That passkey can't be used to sign in here. Try another one, or ask for a new link if it was removed.";
const INVITE_GONE = 'This invite link no longer works: it was already used or replaced, is more than 7 days old, or was withdrawn. Ask the person who invited you for a new one.';

/** An error the sign-in page can act on: `code` goes to the browser with the message. */
function passkeyError(status, code, message) {
  const err = httpError(status, message);
  err.code = code;
  err.passkey = true;
  return err;
}

const startAgain = () => passkeyError(400, 'start_again', 'That took too long, or it was already finished. Please try again.');

function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

function cleanName(raw) {
  return String(raw ?? '').replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, ' ').trim().slice(0, MAX_NAME);
}

export const ownerAccountOf = (doc) => doc.accounts.find((a) => a.role === 'owner') || null;

export function createPasskeyManager(config, {
  storage,
  now = () => Date.now(),
  getOwnerEmail = async () => '',
  checkLaunchLink = async () => ({ ok: false, status: 404, code: 'disabled', reason: 'The launch link is not enabled.' }),
  audit = () => {},
  guard = () => null, // sessionGuard.js: signs, says whether a sign-in is recent, and forgets what it knew after a change
  onChange = () => {}
} = {}) {
  const enabled = config.signinMethod === 'passkey' && config.appRole !== 'site';
  const cacheMs = Number.isFinite(config.passkeysCacheMs) ? config.passkeysCacheMs : CACHE_MS;
  // Only for what the pages say, and to find a passkey that is then looked up again in the write: never for who is signed in.
  let cache = null; // { at, doc }
  // Requests answered here, right or wrong: a wrong answer uses its request up too. Right ones are also in storage.
  const attempted = createSeenList({ now });

  // ---------- where this studio is ----------

  function originOf(req) {
    if (config.passkeyOrigin) return config.passkeyOrigin;
    // Local development only. A deployment that doesn't know its own address never takes a request's word for it.
    if (config.storageMode !== 'local' || config.publicBaseUrl) return '';
    const proto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https' ? 'https' : 'http';
    const host = String(req?.headers?.host || '');
    return /^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(host) ? `${proto}://${host.toLowerCase()}` : '';
  }

  function place(req) {
    const origin = originOf(req);
    const rpId = rpIdForOrigin(origin);
    if (!rpId) throw passkeyError(400, 'no_passkeys_here', 'Passkeys need a secure address (https), or localhost when you run the studio on your own computer.');
    return { origin, rpId };
  }

  const isHttps = (req) => originOf(req).startsWith('https://');

  // ---------- cookies: signed, HttpOnly, and __Host- (Secure, this host only) on HTTPS ----------

  const sign = (purpose, payload) => guard().sign(`passkey-${purpose}`, payload);
  const open = (purpose, value) => guard().open(`passkey-${purpose}`, value);

  const cookieName = (req, name) => (isHttps(req) ? `__Host-${name}` : name);

  function cookie(req, name, value, maxAgeMs, sameSite) {
    return `${cookieName(req, name)}=${value}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${Math.floor(maxAgeMs / 1000)}${isHttps(req) ? '; Secure' : ''}`;
  }

  const clearCeremony = (req) => cookie(req, CEREMONY_COOKIE, '', 0, 'Strict');
  const clearArrival = (req) => cookie(req, ARRIVAL_COOKIE, '', 0, 'Lax');
  const readCookie = (req, name) => parseCookies(req.headers.cookie || '')[cookieName(req, name)];

  /** A fresh challenge for one purpose and, for a registration, one account and one way in. */
  function startCeremony(req, purpose, bound) {
    const challenge = newChallenge();
    const value = sign(purpose, { ...bound, c: challenge, id: crypto.randomBytes(12).toString('base64url'), exp: now() + CEREMONY_TIMEOUT_MS });
    return { challenge, cookie: cookie(req, CEREMONY_COOKIE, value, CEREMONY_TIMEOUT_MS, 'Strict') };
  }

  /** The request an answer belongs to. Uses it up, whatever comes of the answer. */
  function takeCeremony(req, purpose) {
    const state = open(purpose, readCookie(req, CEREMONY_COOKIE));
    if (!state || attempted.has(state.id)) throw startAgain();
    attempted.add(state.id, state.exp);
    return state;
  }

  /** In the write that saves the result: refuses a request another instance already took an answer for. */
  function markAnswered(doc, state) {
    if (doc.answered.some((a) => a.id === state.id)) throw startAgain();
    doc.answered = [...doc.answered.filter((a) => a.exp > now()), { id: state.id, exp: state.exp }];
  }

  // ---------- storage ----------

  const read = sharedRead(() => storage.getPasskeys()); // a flood of made-up links or passkeys costs few reads

  async function load({ fresh = false } = {}) {
    if (!fresh && cache && now() - cache.at < cacheMs) return cache.doc;
    const at = now();
    const doc = await read();
    cache = { at, doc };
    return doc;
  }

  async function change(mutator) {
    cache = null;
    const doc = await storage.updatePasskeys((current) => {
      current.invites = current.invites.filter((i) => Date.parse(i.expiresAt) > now());
      return mutator(current);
    }).finally(onChange);
    cache = { at: now(), doc };
    return doc;
  }

  const ownerOf = ownerAccountOf;

  /** In a write: the owner's account, while the session that makes the change is still good. */
  async function actor(doc, session) {
    const account = ownerOf(doc);
    if (!account || (account.gen ?? 0) !== (session?.gen ?? 0) || !account.passkeys.some((p) => p.recordId === session.pk) || !(await guard().notEnded(session))) {
      throw passkeyError(401, 'signed_out', "You've been signed out. Sign in again first.");
    }
    return account;
  }
  const iso = (ms) => new Date(ms).toISOString();

  /** The colleague behind a uid, from the list that decides (_meta/users.json). Throws when it can't be read. */
  async function invitedPerson(uid) {
    if (config.colleagueAccess !== 'invite' || !uid) return null;
    return (await storage.getUsers()).find((u) => u.signInId === uid) || null;
  }

  // ---------- creating a passkey: launch link, invite link, or a recent passkey sign-in ----------

  /** Who the holder of a link (or a signed-in owner) may create a passkey for. Reads only: looking never uses a link up. */
  async function authorize({ launch, invite, session } = {}) {
    if (launch !== undefined) {
      const check = await checkLaunchLink(String(launch || ''));
      if (!check.ok) {
        const text = {
          used: 'This launch link has already been used. Sign in with your passkey instead.',
          expired: 'This launch link has expired. Launch links work for 7 days.'
        }[check.code] || 'This launch link is not valid. Copy it again: open the launch_link_page output in IBM Cloud Projects and choose Show.';
        throw passkeyError(check.status || 403, `launch_${check.code || 'invalid'}`, text);
      }
      const hash = sha256Hex(launch);
      const doc = await load({ fresh: true });
      return { by: 'launch', hash, role: 'owner', email: await getOwnerEmail(), account: ownerOf(doc) };
    }
    if (invite !== undefined) {
      const gone = () => passkeyError(403, 'invite_gone', INVITE_GONE);
      if (!SECRET_RE.test(String(invite))) throw gone();
      const hash = sha256Hex(invite);
      const doc = await load({ fresh: true });
      const found = doc.invites.find((i) => i.hash === hash && Date.parse(i.expiresAt) > now());
      if (!found || !(await invitedPerson(found.uid))) throw gone();
      return { by: 'invite', hash, role: 'user', uid: found.uid, email: found.email, account: doc.accounts.find((a) => a.uid === found.uid) || null };
    }
    if (session?.method !== 'passkey') throw passkeyError(403, 'no_link', 'Open your link again to create a passkey.');
    guard().requireRecent(guard().assertFresh(session));
    const doc = await load({ fresh: true });
    const account = ownerOf(doc);
    if (!account?.passkeys.some((p) => p.recordId === session.pk)) throw passkeyError(403, 'confirm', "Confirm it's you with your passkey first.");
    return { by: 'session', hash: session.pk, role: 'owner', email: await getOwnerEmail(), account };
  }

  async function registerStart(req, proof) {
    const { rpId } = place(req);
    const who = await authorize(proof);
    const handle = who.account?.handle || newUserHandle();
    const here = (who.account?.passkeys || []).filter((p) => p.rpId === rpId);
    if (who.by !== 'launch' && who.account && who.account.passkeys.length >= PASSKEY_MAX) {
      throw passkeyError(409, 'too_many', who.role === 'owner'
        ? `You have ${PASSKEY_MAX} passkeys, the most there can be. Remove one first.`
        : `You already have ${PASSKEY_MAX} passkeys, the most there can be. Sign in with one of them, or ask the person who invited you for help.`);
    }
    const { challenge, cookie: setCookie } = startCeremony(req, 'register', { h: handle, by: who.by, k: who.hash });
    const label = who.email || 'Studio owner';
    return { options: registrationOptions({ rpId, rpName: RP_NAME, challenge, userHandle: handle, userName: label, displayName: label, exclude: here }), cookie: setCookie };
  }

  /**
   * Saves a new passkey and uses its link up, in one write: a link that didn't lead to a passkey still works, and of two
   * people with the same link only one gets in. Returns { by, role, uid, email, record }.
   */
  async function registerFinish(req, proof, { credential, name } = {}) {
    const { origin, rpId } = place(req);
    const state = takeCeremony(req, 'register');
    const who = await authorize(proof);
    if (who.by !== state.by || who.hash !== state.k) throw startAgain();
    let made;
    try {
      made = verifyRegistration({ credential, challenge: state.c, origin, rpId });
    } catch (err) {
      if (!(err instanceof WebAuthnError)) throw err;
      audit('passkey-refused', { reason: err.code, role: who.role });
      throw passkeyError(400, 'not_created', err.code === 'not_discoverable'
        ? "This device or security key can't keep a passkey. Try another one."
        : "That passkey couldn't be checked, so it wasn't saved. Your link still works: please try again.");
    }
    const record = {
      recordId: `pk_${crypto.randomBytes(9).toString('base64url')}`,
      id: made.id,
      publicKey: made.publicKey,
      alg: made.alg,
      counter: made.counter,
      backupEligible: made.backupEligible,
      rpId,
      transports: made.transports,
      name: cleanName(name) || 'Passkey',
      createdAt: iso(now()),
      lastUsedAt: iso(now())
    };
    let dropped = null;
    let gen = 0;
    await change(async (doc) => {
      dropped = null;
      markAnswered(doc, state);
      let account = who.role === 'owner' ? ownerOf(doc) : doc.accounts.find((a) => a.uid === who.uid);
      if (who.by === 'launch') {
        if (doc.launchUsed.includes(who.hash)) throw passkeyError(403, 'launch_used', 'This launch link has already been used. Sign in with your passkey instead.');
        doc.launchUsed = [who.hash, ...doc.launchUsed].slice(0, MAX_USED_LAUNCH_LINKS);
      } else if (who.by === 'invite') {
        const link = doc.invites.find((i) => i.hash === who.hash && i.uid === who.uid);
        if (!link || !ownerOf(doc)?.passkeys.some((p) => p.recordId === link.pk)) throw passkeyError(403, 'invite_gone', INVITE_GONE);
        doc.invites = doc.invites.filter((i) => i !== link);
      } else {
        await actor(doc, proof.session);
      }
      if (account && account.handle !== state.h) throw startAgain();
      if (!account) {
        account = { handle: state.h, role: who.role, passkeys: [], ...(who.role === 'user' ? { uid: who.uid, email: who.email } : {}) };
        doc.accounts.push(account);
      }
      if (doc.accounts.some((a) => a.passkeys.some((p) => p.id === record.id))) throw passkeyError(409, 'already_here', 'This device already has a passkey for this studio. Sign in with it.');
      if (account.passkeys.length >= PASSKEY_MAX) {
        // Only a launch link gets this far with a full list. It is the way back in, so it must never be refused for that:
        // the passkey that matters least makes room (one for an old address, else the one not used for longest).
        if (who.by !== 'launch') throw passkeyError(409, 'too_many', `There are already ${PASSKEY_MAX} passkeys, the most there can be.`);
        [dropped] = [...account.passkeys].sort((a, b) => Number(a.rpId === rpId) - Number(b.rpId === rpId) || String(a.lastUsedAt).localeCompare(String(b.lastUsedAt)));
        account.passkeys = account.passkeys.filter((p) => p !== dropped);
      }
      account.passkeys.push(record);
      gen = account.gen ?? 0;
      return doc;
    });
    audit('passkey-added', { role: who.role, by: who.by, passkey: record.recordId, ...(who.role === 'user' ? { email: who.email } : {}) });
    if (who.by === 'invite') audit('invite-used', { email: who.email });
    if (dropped) audit('passkey-removed', { role: who.role, passkey: dropped.recordId, reason: 'made room for a new one' });
    if (who.by === 'launch') {
      // Also in the marker the App ID sign-in and the posture read, in case the sign-in method changes back.
      await storage.consumeBootstrap((await getOwnerEmail()) || 'owner', who.hash, { legacyConsumed: !config.bootstrapTokenRotated })
        .catch((err) => logError('Marking the launch link as used failed (it is used up for passkeys)', err));
    }
    return { by: who.by, role: who.role, uid: who.uid || null, email: who.email || '', record, gen };
  }

  // ---------- signing in ----------

  /** `site` ({ h, ret }): the sign-in is for hosted tools and ends in a ticket for that site sign-in. */
  function signInStart(req, site = null) {
    const { rpId } = place(req);
    const { challenge, cookie: setCookie } = startCeremony(req, 'sign-in', site ? { site: { h: String(site.h), ret: sanitizeReturnPath(site.ret) } } : {});
    return { options: authenticationOptions({ rpId, challenge }), cookie: setCookie };
  }

  /** Verifies a sign-in. One answer for every refusal, so it says nothing about which passkeys or people exist. */
  async function signInFinish(req, { credential } = {}) {
    const { origin, rpId } = place(req);
    const state = takeCeremony(req, 'sign-in');
    const refused = (reason, extra = {}) => {
      audit('sign-in-refused', { reason, ...extra });
      return passkeyError(401, 'refused', SIGN_IN_REFUSED);
    };
    const find = (doc, id) => {
      for (const account of doc.accounts) {
        const passkey = account.passkeys.find((p) => p.id === id);
        if (passkey) return { account, passkey };
      }
      return null;
    };
    let found;
    let result;
    try {
      const id = credentialIdOf(credential);
      found = find(await load(), id) || find(await load({ fresh: true }), id);
      if (!found) throw refused('unknown_credential');
      result = verifyAuthentication({ credential, challenge: state.c, origin, rpId, passkey: found.passkey, userHandle: found.account.handle });
    } catch (err) {
      if (!(err instanceof WebAuthnError)) throw err;
      throw refused(err.code, found ? { role: found.account.role, passkey: found.passkey.recordId } : {});
    }
    const { role } = found.account;
    const who = { role, passkey: found.passkey.recordId };
    const person = role === 'user' ? await invitedPerson(found.account.uid) : null;
    if (role !== 'owner' && !person) throw refused('not_invited', who);
    let gen = 0;
    await change((doc) => {
      const current = find(doc, found.passkey.id);
      if (!current || current.account.handle !== found.account.handle) throw refused('unknown_credential', who);
      markAnswered(doc, state);
      if (!counterAdvanced(current.passkey.counter, result.counter)) throw refused('counter_not_advanced', who);
      current.passkey.counter = result.counter;
      current.passkey.lastUsedAt = iso(now());
      gen = current.account.gen ?? 0;
      return doc;
    });
    audit('passkey-sign-in', { ...who, for: state.site ? 'tools' : 'studio' });
    return { role, uid: found.account.uid || null, email: person?.email || '', recordId: found.passkey.recordId, gen, site: state.site || null };
  }

  /** What goes into the owner's studio session. `at` is when the passkey was used: adding another needs a recent one. */
  function sessionFor({ recordId, gen }) {
    return { method: 'passkey', pk: recordId, gen, at: now() };
  }

  // ---------- a colleague who has just created a passkey, on the way to the tools ----------
  // Not a studio session: it only saves them a second prompt when the site sends them back here a moment later.

  function arrivalCookie(req, uid) {
    return cookie(req, ARRIVAL_COOKIE, sign('arrival', { uid, exp: now() + ARRIVAL_TTL_MS }), ARRIVAL_TTL_MS, 'Lax');
  }

  async function readArrival(req) {
    const payload = open('arrival', readCookie(req, ARRIVAL_COOKIE));
    if (!payload) return null;
    const person = await invitedPerson(payload.uid);
    return person ? { uid: person.signInId, email: person.email } : null;
  }

  // ---------- the owner's passkeys ----------

  async function list(req, session) {
    const { rpId } = place(req);
    const passkeys = ownerOf(await load({ fresh: true }))?.passkeys || [];
    return {
      max: PASSKEY_MAX,
      passkeys: passkeys.map((p) => ({
        id: p.recordId, name: p.name, createdAt: p.createdAt, lastUsedAt: p.lastUsedAt, current: p.recordId === session?.pk, worksHere: p.rpId === rpId
      }))
    };
  }

  const notFound = () => passkeyError(404, 'not_found', 'That passkey is not in your list any more.');

  async function rename(session, recordId, rawName) {
    const name = cleanName(rawName);
    if (!name) throw passkeyError(400, 'name', 'Enter a name for this passkey.');
    await change(async (doc) => {
      const passkey = (await actor(doc, session)).passkeys.find((p) => p.recordId === recordId);
      if (!passkey) throw notFound();
      passkey.name = name;
      return doc;
    });
    audit('passkey-renamed', { role: 'owner', passkey: recordId });
    return { ok: true, name };
  }

  /**
   * Removes one of the owner's passkeys, never the last that works at this address, and the invite links made with it.
   * The caller ends the sessions; `gen` is what the one that goes on needs. Returns { gen, links }.
   */
  async function remove(req, session, recordId) {
    const { rpId } = place(req);
    guard().requireRecent(guard().assertFresh(session)); // as for adding one: a browser left open isn't enough
    let done = null;
    await change(async (doc) => {
      const account = await actor(doc, session);
      const passkey = account.passkeys.find((p) => p.recordId === recordId);
      if (!passkey) throw notFound();
      if (passkey.rpId === rpId && account.passkeys.filter((p) => p.rpId === rpId).length < 2) {
        throw passkeyError(409, 'last_passkey', "This is your only passkey, so it can't be removed: you would be locked out. Add another one first.");
      }
      account.passkeys = account.passkeys.filter((p) => p !== passkey);
      account.gen = (account.gen ?? 0) + 1;
      const kept = doc.invites.filter((i) => i.pk !== recordId);
      done = { gen: account.gen, links: doc.invites.length - kept.length };
      doc.invites = kept;
      return doc;
    });
    audit('passkey-removed', { role: 'owner', passkey: recordId });
    return done;
  }

  // ---------- invited colleagues ----------

  /** A new one-time link for someone on the invite list. It replaces their previous one; passkeys they have stay. */
  async function createInvite(req, session, { uid, email }) {
    const { origin } = place(req);
    const secret = crypto.randomBytes(32).toString('base64url');
    const expiresAt = iso(now() + INVITE_TTL_MS);
    await change(async (doc) => {
      await actor(doc, session);
      // What an earlier invitation of the same address left behind never comes back to life.
      doc.accounts = doc.accounts.filter((a) => a.role === 'owner' || a.email !== email || a.uid === uid);
      doc.invites = [...doc.invites.filter((i) => i.email !== email), { hash: sha256Hex(secret), uid, email, createdAt: iso(now()), expiresAt, pk: session.pk }];
      return doc;
    });
    audit('invite-created', { email });
    // The secret is after the "#", which browsers never send: it stays out of access logs and Referer.
    return { url: `${origin}/auth/passkey#invite=${secret}`, expiresAt };
  }

  async function forgetPerson(email) {
    audit('person-removed', { email });
    await change((doc) => {
      doc.accounts = doc.accounts.filter((a) => a.role === 'owner' || a.email !== email);
      doc.invites = doc.invites.filter((i) => i.email !== email);
      return doc;
    });
  }

  /** uid -> { passkeys, inviteExpiresAt } for the People panel. */
  async function peopleStatus() {
    const doc = await load({ fresh: true });
    const out = new Map();
    const entry = (uid) => out.get(uid) || out.set(uid, { passkeys: 0, inviteExpiresAt: null }).get(uid);
    for (const a of doc.accounts) if (a.role === 'user') entry(a.uid).passkeys = a.passkeys.length;
    for (const i of doc.invites) if (Date.parse(i.expiresAt) > now()) entry(i.uid).inviteExpiresAt = i.expiresAt;
    return out;
  }

  // ---------- what the sign-in page and the posture say ----------

  async function launchLinkUsed(hash) {
    return (await load({ fresh: true })).launchUsed.includes(hash);
  }

  /** 'ready', 'none' (nobody set this studio up yet) or 'moved' (the passkeys belong to an address it had before). */
  async function status(req) {
    const origin = originOf(req);
    const rpId = rpIdForOrigin(origin);
    const all = ownerOf(await load())?.passkeys || [];
    const here = all.filter((p) => p.rpId === rpId).length;
    return { origin, supportedHere: Boolean(rpId), hostname: rpId, state: here ? 'ready' : all.length ? 'moved' : 'none', count: all.length };
  }

  return {
    enabled,
    isHttps,
    originOf,
    authorize,
    registerStart,
    registerFinish,
    signInStart,
    signInFinish,
    sessionFor,
    arrivalCookie,
    clearArrival,
    clearCeremony,
    readArrival,
    list,
    rename,
    remove,
    createInvite,
    forgetPerson,
    peopleStatus,
    launchLinkUsed,
    status
  };
}
