import crypto from 'node:crypto';
import { httpError, logError } from './errors.js';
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
 * Passkey sign-in for Workplane (SIGNIN_METHOD=passkey). webauthn.js checks the cryptography; this file decides who may
 * create a passkey and whose one it is. What a person may do is never decided here: their role comes from admin_emails
 * and the IAM access groups on every request (auth.js), so a passkey, or an invite, gives nobody access by itself.
 *
 * Everything is in _meta/passkeys.json, changed only by conditional writes (store.updatePasskeys):
 *   accounts    [{ handle, email, gen, passkeys: [...] }]. `gen` goes up when a passkey is removed: sessions carry it
 *   invites     [{ hash, email, createdAt, expiresAt, by }]: SHA-256 of the link's secret, at most one per person
 *   launchUsed  SHA-256 of the launch links already used
 *   answered    ids of the requests a sign-in or registration has used, until they expire (single use on every instance)
 * None of it goes to AI, MCP, the team repo or members.
 */

export const PASSKEY_MAX = 10;
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const CEREMONY_COOKIE = 'tc_passkey';
const CACHE_MS = 30 * 1000;
const MAX_NAME = 60;
const MAX_USED_LAUNCH_LINKS = 20;
const MAX_INVITES = 200;
const RP_NAME = 'Workplane';
const SECRET_RE = /^[A-Za-z0-9_-]{43}$/;
const EMAIL_RE = /^[^\s@<>"',;]{1,64}@[a-z0-9](?:[a-z0-9.-]{0,120}[a-z0-9])?$/;

const SIGN_IN_REFUSED = "That passkey can't be used to sign in here. Try another one, or ask an Admin for a new sign-in link if it was removed.";
const INVITE_GONE = 'This sign-in link no longer works: it was already used, replaced by a newer one, or is more than 7 days old. Ask an Admin for a new one.';

/** An error the page can act on: `code` goes to the browser with the message. */
export function passkeyError(status, code, message) {
  return Object.assign(httpError(status, message, { expose: true }), { code, passkey: true });
}

const startAgain = () => passkeyError(400, 'start_again', 'That took too long, or it was already finished. Please try again.');
const sha256Hex = (text) => crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
const cleanName = (raw) => String(raw ?? '').replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, ' ').trim().slice(0, MAX_NAME);
const normalEmail = (raw) => String(raw ?? '').trim().toLowerCase();

/** The account a passkey session belongs to (sessionGuard.js asks). */
export const accountOf = (doc, claims) => doc.accounts.find((a) => a.handle === claims.acc) || null;

export function createPasskeyManager(config, {
  store,
  now = () => Date.now(),
  checkLaunchLink = async () => ({ ok: false, code: 'disabled', status: 404 }),
  guard = () => null, // sessionGuard.js: signs, says whether a sign-in is recent, and forgets what it knew after a change
  record = async () => {} // Activity
} = {}) {
  // Only for what the sign-in page says, and to find a passkey that is then looked up again in the write.
  let cache = null; // { at, doc }
  // Requests answered here, right or wrong: a wrong answer uses its request up too. Right ones are also in storage.
  const attempted = createSeenList({ now });

  // ---------- where this Workplane is ----------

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
    if (!rpId) throw passkeyError(400, 'no_passkeys_here', 'Passkeys need a secure address (https), or localhost when you run Workplane on your own computer.');
    return { origin, rpId };
  }

  const isHttps = (req) => originOf(req).startsWith('https://');

  // ---------- one request, one answer ----------

  const cookieName = (req) => (isHttps(req) ? `__Host-${CEREMONY_COOKIE}` : CEREMONY_COOKIE);

  function cookie(req, value, maxAgeMs) {
    return `${cookieName(req)}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(maxAgeMs / 1000)}${isHttps(req) ? '; Secure' : ''}`;
  }

  const clearCeremony = (req) => cookie(req, '', 0);

  function readCookie(req) {
    const name = `${cookieName(req)}=`;
    return String(req.headers.cookie || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(name))?.slice(name.length) || '';
  }

  /** A fresh challenge for one purpose, one way in, one account and one page to go on to. */
  function startCeremony(req, purpose, bound) {
    const challenge = newChallenge();
    const value = guard().sign(`passkey-${purpose}`, { ...bound, c: challenge, id: crypto.randomBytes(12).toString('base64url'), exp: now() + CEREMONY_TIMEOUT_MS });
    return { challenge, cookie: cookie(req, value, CEREMONY_TIMEOUT_MS) };
  }

  /** The request an answer belongs to. Uses it up, whatever comes of the answer. */
  function takeCeremony(req, purpose) {
    const state = guard().open(`passkey-${purpose}`, readCookie(req));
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

  const read = sharedRead(() => store.getPasskeys()); // a flood of made-up links or passkeys costs few reads

  async function load({ fresh = false } = {}) {
    if (!fresh && cache && now() - cache.at < CACHE_MS) return cache.doc;
    const at = now();
    const doc = await read();
    cache = { at, doc };
    return doc;
  }

  async function change(mutator) {
    cache = null;
    const doc = await store.updatePasskeys((current) => {
      current.invites = current.invites.filter((i) => Date.parse(i.expiresAt) > now());
      return mutator(current);
    }).finally(() => guard().forget());
    cache = { at: now(), doc };
    return doc;
  }

  const byEmail = (doc, email) => doc.accounts.find((a) => a.email === email) || null;
  const iso = (ms) => new Date(ms).toISOString();

  /** To the app log (IBM Cloud Logs), without secrets: refusals too. Activity gets what an Admin should see. */
  function log(action, detail) {
    try {
      console.log(JSON.stringify({ level: 'info', msg: 'audit', action, detail, at: iso(now()) }));
    } catch {
      // never throw from logging
    }
  }

  async function note(action, who, detail) {
    log(action, { email: who.email, detail });
    await record(action, who, detail).catch((err) => logError('Activity log', err));
  }

  // ---------- creating a passkey: launch link, invite link, or a recent passkey sign-in ----------

  /**
   * Who the holder of a link (or someone signed in) may create a passkey for. Reads only: looking never uses a link up.
   * The launch link is for the Admins in admin_emails; with several, its holder says which one they are (`email`).
   */
  async function authorize({ launch, invite, session, email } = {}, { choosing = false } = {}) {
    if (launch !== undefined) {
      const check = await checkLaunchLink(String(launch || ''));
      if (!check.ok) {
        const text = {
          used: 'This launch link has already been used. Sign in with your passkey instead.',
          expired: 'This launch link has expired. Launch links work for 7 days.'
        }[check.code] || 'This launch link is not valid. Copy workplane_launch_url from IBM Cloud Projects again.';
        throw passkeyError(check.status || 403, `launch_${check.code || 'invalid'}`, text);
      }
      const admins = config.adminEmails;
      if (!admins.length) throw passkeyError(409, 'no_admin', "This link can't be used yet: no Admin is named. Set admin_emails in IBM Cloud Projects, deploy, and open the link again.");
      const doc = await load({ fresh: true });
      const chosen = normalEmail(email) || (admins.length === 1 ? admins[0] : '');
      if (chosen && !admins.includes(chosen)) throw passkeyError(403, 'not_admin', 'Choose one of the Admins named in admin_emails.');
      if (!chosen && !choosing) throw passkeyError(400, 'choose', 'Choose which Admin you are.');
      return { by: 'launch', hash: sha256Hex(launch), email: chosen, choices: admins, account: chosen ? byEmail(doc, chosen) : null };
    }
    if (invite !== undefined) {
      const gone = () => passkeyError(403, 'invite_gone', INVITE_GONE);
      if (!SECRET_RE.test(String(invite))) throw gone();
      const hash = sha256Hex(invite);
      const doc = await load({ fresh: true });
      const found = doc.invites.find((i) => i.hash === hash && Date.parse(i.expiresAt) > now());
      if (!found) throw gone();
      return { by: 'invite', hash, email: found.email, account: byEmail(doc, found.email) };
    }
    if (session?.method !== 'passkey') throw passkeyError(403, 'no_link', 'Open your link again to create a passkey.');
    guard().requireRecent(guard().assertFresh(session));
    const account = accountOf(await load({ fresh: true }), session);
    if (!account) throw passkeyError(403, 'no_link', 'Open your link again to create a passkey.');
    return { by: 'session', hash: session.pk, email: account.email, account };
  }

  async function registerStart(req, proof) {
    const { rpId } = place(req);
    const who = await authorize(proof);
    if (who.by !== 'launch' && who.account && who.account.passkeys.length >= PASSKEY_MAX) {
      throw passkeyError(409, 'too_many', who.by === 'session'
        ? `You have ${PASSKEY_MAX} passkeys, the most there can be. Remove one first.`
        : `You already have ${PASSKEY_MAX} passkeys, the most there can be. Sign in with one of them, or ask an Admin to reset your sign-in.`);
    }
    const handle = who.account?.handle || newUserHandle();
    const here = (who.account?.passkeys || []).filter((p) => p.rpId === rpId);
    const { challenge, cookie: setCookie } = startCeremony(req, 'register', { h: handle, by: who.by, k: who.hash, em: who.email });
    return { options: registrationOptions({ rpId, rpName: RP_NAME, challenge, userHandle: handle, userName: who.email, displayName: who.email, exclude: here }), cookie: setCookie };
  }

  /**
   * Saves a new passkey and uses its link up, in one write: a link that didn't lead to a passkey still works, and of two
   * people with the same link only one gets in. Returns { by, email, account, record }.
   */
  async function registerFinish(req, proof, { credential, name } = {}) {
    const { origin, rpId } = place(req);
    const state = takeCeremony(req, 'register');
    const who = await authorize(proof);
    if (who.by !== state.by || who.hash !== state.k || who.email !== state.em) throw startAgain();
    let made;
    try {
      made = verifyRegistration({ credential, challenge: state.c, origin, rpId });
    } catch (err) {
      if (!(err instanceof WebAuthnError)) throw err;
      log('passkey-refused', { reason: err.code });
      throw passkeyError(400, 'not_created', err.code === 'not_discoverable'
        ? "This device or security key can't keep a passkey. Try another one."
        : "That passkey couldn't be checked, so it wasn't saved. Your link still works: please try again.");
    }
    const recordNew = {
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
    let account = null;
    await change((doc) => {
      dropped = null;
      markAnswered(doc, state);
      account = byEmail(doc, who.email);
      if (who.by === 'launch') {
        if (doc.launchUsed.includes(who.hash)) throw passkeyError(403, 'launch_used', 'This launch link has already been used. Sign in with your passkey instead.');
        doc.launchUsed = [who.hash, ...doc.launchUsed].slice(0, MAX_USED_LAUNCH_LINKS);
      } else if (who.by === 'invite') {
        if (!doc.invites.some((i) => i.hash === who.hash && i.email === who.email)) throw passkeyError(403, 'invite_gone', INVITE_GONE);
        doc.invites = doc.invites.filter((i) => i.hash !== who.hash);
      } else if (!account?.passkeys.some((p) => p.recordId === who.hash)) {
        throw passkeyError(403, 'confirm', "Confirm it's you with your passkey first.");
      }
      if (account && account.handle !== state.h) throw startAgain();
      if (!account) {
        account = { handle: state.h, email: who.email, gen: 0, passkeys: [] };
        doc.accounts.push(account);
      }
      if (doc.accounts.some((a) => a.passkeys.some((p) => p.id === recordNew.id))) throw passkeyError(409, 'already_here', 'This device already has a passkey for this Workplane. Sign in with it.');
      if (account.passkeys.length >= PASSKEY_MAX) {
        // Only a launch link gets this far with a full list. It is the way back in, so it must never be refused for that:
        // the passkey that matters least makes room (one for an old address, else the one not used for longest).
        if (who.by !== 'launch') throw passkeyError(409, 'too_many', `There are already ${PASSKEY_MAX} passkeys, the most there can be.`);
        [dropped] = [...account.passkeys].sort((a, b) => Number(a.rpId === rpId) - Number(b.rpId === rpId) || String(a.lastUsedAt).localeCompare(String(b.lastUsedAt)));
        account.passkeys = account.passkeys.filter((p) => p !== dropped);
      }
      account.passkeys.push(recordNew);
      return doc;
    });
    const how = { launch: 'with the launch link', invite: 'with a sign-in link', session: 'in their profile' }[who.by];
    await note('passkey-add', who, `Added the passkey "${recordNew.name}" ${how}${dropped ? `, in place of "${dropped.name}"` : ''}`);
    if (who.by === 'launch') {
      // Also in the marker App ID sign-in reads, in case the sign-in method changes back.
      await store.consumeBootstrap(who.email, who.hash).catch((err) => logError('Marking the launch link as used failed (it is used up for passkeys)', err));
    }
    return { by: who.by, email: who.email, account, record: recordNew };
  }

  // ---------- signing in ----------

  /** `ret`: the page to go on to (auth.safeReturnTo). `person`: an account handle, when this only confirms it's still them. */
  function signInStart(req, { ret = '', person = '' } = {}) {
    const { rpId } = place(req);
    const { challenge, cookie: setCookie } = startCeremony(req, 'sign-in', { ...(ret ? { ret } : {}), ...(person ? { p: person } : {}) });
    return { options: authenticationOptions({ rpId, challenge }), cookie: setCookie };
  }

  /**
   * Verifies a sign-in. One answer for every refusal, so it says nothing about which passkeys or people exist. The caller
   * still has to ask whether this person may come in (auth.js).
   */
  async function signInFinish(req, { credential } = {}) {
    const { origin, rpId } = place(req);
    const state = takeCeremony(req, 'sign-in');
    const refused = (reason, extra = {}) => {
      log('sign-in-refused', { reason, ...extra });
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
      throw refused(err.code, found ? { passkey: found.passkey.recordId } : {});
    }
    const who = { passkey: found.passkey.recordId };
    if (state.p && state.p !== found.account.handle) {
      log('sign-in-refused', { reason: 'other_person', ...who });
      throw passkeyError(403, 'other_person', "That passkey is someone else's. Use one of your own to confirm it's you.");
    }
    let account = null;
    await change((doc) => {
      const current = find(doc, found.passkey.id);
      if (!current || current.account.handle !== found.account.handle) throw refused('unknown_credential', who);
      markAnswered(doc, state);
      if (!counterAdvanced(current.passkey.counter, result.counter)) throw refused('counter_not_advanced', who);
      current.passkey.counter = result.counter;
      current.passkey.lastUsedAt = iso(now());
      account = current.account;
      return doc;
    });
    log('passkey-sign-in', { email: account.email, ...who });
    return { email: account.email, account, record: found.passkey, ret: state.ret || '' };
  }

  /** What a session says about its passkey. `at` is when it was used: sensitive changes need a recent one. */
  function sessionFor({ account, record: { recordId } }) {
    return { method: 'passkey', pk: recordId, acc: account.handle, gen: account.gen ?? 0, at: now() };
  }

  // ---------- someone's own passkeys ----------

  const notFound = () => passkeyError(404, 'not_found', 'That passkey is not in your list any more.');

  async function list(req, session) {
    const { rpId } = place(req);
    return {
      max: PASSKEY_MAX,
      passkeys: (accountOf(await load({ fresh: true }), session)?.passkeys || []).map((p) => ({
        id: p.recordId, name: p.name, createdAt: p.createdAt, lastUsedAt: p.lastUsedAt, current: p.recordId === session.pk, worksHere: p.rpId === rpId
      }))
    };
  }

  async function rename(session, recordId, rawName) {
    const name = cleanName(rawName);
    if (!name) throw passkeyError(400, 'name', 'Enter a name for this passkey.');
    guard().assertFresh(session);
    await change((doc) => {
      const passkey = accountOf(doc, session)?.passkeys.find((p) => p.recordId === recordId);
      if (!passkey) throw notFound();
      passkey.name = name;
      return doc;
    });
    return { ok: true, name };
  }

  /**
   * Removes one of someone's passkeys, never the last that works at this address, and ends their sessions. Returns the
   * cookie value this session goes on with, or null when it was made with that passkey.
   */
  async function remove(req, session, recordId) {
    const { rpId } = place(req);
    guard().requireRecent(guard().assertFresh(session)); // as for adding one: a browser left open isn't enough
    let gen = 0;
    let name = '';
    await change((doc) => {
      const account = accountOf(doc, session);
      const passkey = account?.passkeys.find((p) => p.recordId === recordId);
      if (!passkey) throw notFound();
      if (passkey.rpId === rpId && account.passkeys.filter((p) => p.rpId === rpId).length < 2) {
        throw passkeyError(409, 'last_passkey', "This is your only passkey, so it can't be removed: you would be locked out. Add another one first.");
      }
      account.passkeys = account.passkeys.filter((p) => p !== passkey);
      account.gen = (account.gen ?? 0) + 1;
      gen = account.gen;
      name = passkey.name;
      return doc;
    });
    await note('passkey-remove', session, `Removed the passkey "${name}"; their other sessions ended`);
    return session.pk === recordId ? null : guard().renew(session, { gen });
  }

  // ---------- people: Admins only (server.js) ----------

  function someoneElse(session, rawEmail, self) {
    guard().requireRecent(guard().assertFresh(session));
    const email = normalEmail(rawEmail);
    if (!EMAIL_RE.test(email)) throw passkeyError(400, 'email', 'Enter a full email address.');
    if (email === normalEmail(session.email)) throw passkeyError(409, 'yourself', self);
    return email;
  }

  /** A new one-time sign-in link for someone. It replaces their previous one; passkeys they have stay. */
  async function createInvite(req, session, rawEmail) {
    const { origin } = place(req);
    const email = someoneElse(session, rawEmail, 'This is your own address. Add another passkey in your profile instead.');
    const secret = crypto.randomBytes(32).toString('base64url');
    const expiresAt = iso(now() + INVITE_TTL_MS);
    await change((doc) => {
      const others = doc.invites.filter((i) => i.email !== email);
      if (others.length >= MAX_INVITES) throw passkeyError(409, 'too_many', `There are already ${MAX_INVITES} sign-in links waiting. Each works for 7 days.`);
      doc.invites = [...others, { hash: sha256Hex(secret), email, createdAt: iso(now()), expiresAt, by: normalEmail(session.email) }];
      return doc;
    });
    await note('signin-link', session, `Created a sign-in link for ${email}`);
    // The secret is after the "#", which browsers never send: it stays out of access logs and Referer.
    return { email, url: `${origin}/auth/passkey#invite=${secret}`, expiresAt };
  }

  function forget(email) {
    let had = 0;
    return change((doc) => {
      had = byEmail(doc, email)?.passkeys.length || 0;
      const pending = doc.invites.some((i) => i.email === email);
      if (!byEmail(doc, email) && !pending) return doc;
      doc.accounts = doc.accounts.filter((a) => a.email !== email);
      doc.invites = doc.invites.filter((i) => i.email !== email);
      return doc;
    }).then(() => had);
  }

  /** Removes someone's passkeys and sign-in link, which ends their sessions: a session needs its passkey. */
  async function reset(session, rawEmail) {
    const email = someoneElse(session, rawEmail, "You can't reset your own sign-in. Remove a passkey in your profile, or ask another Admin.");
    const removed = await forget(email);
    await note('signin-reset', session, `Reset sign-in for ${email}: ${removed === 1 ? '1 passkey' : `${removed} passkeys`} removed, sessions ended`);
    return { email, removed };
  }

  /** Someone is removed from the team: what they signed in with goes too, so being added again starts from nothing. */
  async function removePerson(rawEmail) {
    const email = normalEmail(rawEmail);
    return email ? forget(email) : 0;
  }

  /** [{ email, passkeys, inviteExpiresAt }] for Manage team. */
  async function peopleStatus() {
    const doc = await load({ fresh: true });
    const out = new Map(doc.accounts.map((a) => [a.email, { email: a.email, passkeys: a.passkeys.length, inviteExpiresAt: null }]));
    for (const i of doc.invites) {
      if (Date.parse(i.expiresAt) > now()) out.set(i.email, { email: i.email, passkeys: 0, ...out.get(i.email), inviteExpiresAt: i.expiresAt });
    }
    return [...out.values()];
  }

  // ---------- what the sign-in page says ----------

  async function launchLinkUsed(hash) {
    return (await load({ fresh: true })).launchUsed.includes(hash);
  }

  /** 'ready', 'none' (nobody set this Workplane up yet) or 'moved' (the passkeys belong to an address it had before). */
  async function status(req) {
    const origin = originOf(req);
    const rpId = rpIdForOrigin(origin);
    const all = (await load()).accounts.flatMap((a) => a.passkeys);
    const state = all.some((p) => p.rpId === rpId) ? 'ready' : all.length ? 'moved' : 'none';
    return { origin, supportedHere: Boolean(rpId), state };
  }

  return {
    isHttps, originOf, authorize, registerStart, registerFinish, signInStart, signInFinish, sessionFor, clearCeremony, list, rename, remove, createInvite, reset, removePerson, peopleStatus, launchLinkUsed, status
  };
}
