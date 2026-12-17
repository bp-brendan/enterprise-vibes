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
 *   accounts    [{ handle, email, gen, admitted, invitedBy, passkeys: [...] }]. `gen` goes up when a passkey is removed:
 *               sessions carry it. `admitted`: they were in the team, so leaving it takes the passkeys away. `invitedBy`:
 *               the Admin whose link they used, { email, name, chain }. `chain`: that Admin, whoever invited them, and so on,
 *               kept here so that taking away someone in between doesn't hide whom the first one let in
 *   invites     [{ hash, email, createdAt, expiresAt, by, acc, pk, inTeam }]: SHA-256 of the link's secret, at most one per
 *               person. `by`, `acc` and `pk`: the Admin who made it, who must still be one, with that passkey, when it's used
 *   notices     [{ id, email, kind, by, byName, at, pk, seenBy }]: an invite or a reset that person should know about
 *   holds       [{ id, email, until }]: someone is being removed or made a member right now, so their links do nothing
 *   left        [{ email, at }]: IBM Cloud said they aren't in the team any more. Counts once it says so again
 *   former      [{ email, at }]: no longer an Admin, as IBM Cloud said, while people they let in still get in
 *   launchUsed  SHA-256 of the launch links already used
 *   answered    ids of the requests a sign-in or registration has used, until they expire (single use on every instance)
 * None of it goes to AI, MCP, the team repo or members.
 *
 * Whoever changes something is looked up again inside the write (`actor`): of two changes at once, the one whose session
 * the other just ended is refused.
 */

export const PASSKEY_MAX = 10;
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const CEREMONY_COOKIE = 'tc_passkey';
const CACHE_MS = 30 * 1000;
const MAX_NAME = 60;
const MAX_USED_LAUNCH_LINKS = 20;
const MAX_INVITES = 200;
const NOTICE_TTL_MS = 180 * 24 * 60 * 60 * 1000;
const NOTICES_PER_PERSON = 20;
const MAX_NOTICES = 1000;
// Someone's passkeys go when IBM Cloud says twice that they left: one wrong answer must not cost anyone theirs.
const LEFT_AGAIN_MS = 5 * 60 * 1000;
const LEFT_FORGOTTEN_MS = 24 * 60 * 60 * 1000;
const MAX_LEFT = 200;
// Longer than IBM Cloud can take to change a role. Over by itself, for when Workplane stops halfway.
const HOLD_MS = 10 * 60 * 1000;
const CHECK_INVITERS_MS = 60 * 60 * 1000;
const RP_NAME = 'Workplane';
const SECRET_RE = /^[A-Za-z0-9_-]{43}$/;
const EMAIL_RE = /^[^\s@<>"',;]{1,64}@[a-z0-9](?:[a-z0-9.-]{0,120}[a-z0-9])?$/;

const SIGN_IN_REFUSED = "That passkey can't be used to sign in here. Try another one, or ask an Admin for a new invite link if it was removed.";
const INVITE_GONE = 'This invite link no longer works: it was already used or replaced, is more than 7 days old, or the Admin who made it can’t invite people any more. Ask an Admin for a new one.';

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

/** Everyone this account's way in goes back to, nearest first: the Admin whose link was used, whose link they used, … */
function chainOf(doc, account) {
  const by = account?.invitedBy;
  if (!by) return [];
  if (by.chain) return by.chain;
  // Saved before accounts kept the chain: what the accounts still there say.
  const chain = new Set();
  for (let next = by; next && !chain.has(next.email); next = doc.accounts.find((a) => a.email === next.email)?.invitedBy) {
    chain.add(next.email);
    for (const email of next.chain || []) chain.add(email);
  }
  return [...chain];
}

/** Takes away what someone signs in with, their invite link, and the links they made. Returns how many passkeys went. */
function forgetIn(doc, email) {
  for (const a of doc.accounts) if (a.invitedBy && !a.invitedBy.chain) a.invitedBy.chain = chainOf(doc, a);
  const removed = doc.accounts.find((a) => a.email === email)?.passkeys.length || 0;
  doc.accounts = doc.accounts.filter((a) => a.email !== email);
  doc.invites = doc.invites.filter((i) => i.email !== email && i.by !== email);
  return removed;
}

/** Who got in through this person's invite links, and through theirs in turn, nearest first: [{ email, by }]. */
function invitedThrough(doc, email) {
  return doc.accounts
    .filter((a) => a.email !== email && a.passkeys.length)
    .map((a) => ({ email: a.email, by: a.invitedBy?.email, far: chainOf(doc, a).indexOf(email) }))
    .filter((p) => p.far >= 0)
    .sort((a, b) => a.far - b.far)
    .map(({ email: who, by }) => ({ email: who, by }));
}

/** For someone removed while this Workplane signs people in with App ID: nothing is left for if passkeys are turned on again. */
export async function forgetPasskeys(store, rawEmail) {
  const email = normalEmail(rawEmail);
  const about = (doc) => doc.accounts.some((a) => a.email === email) || doc.invites.some((i) => i.email === email || i.by === email);
  if (email && about(await store.getPasskeys())) await store.updatePasskeys((doc) => (forgetIn(doc, email), doc));
}

export function createPasskeyManager(config, {
  store,
  now = () => Date.now(),
  checkLaunchLink = async () => ({ ok: false, code: 'disabled', status: 404 }),
  roleOf = async () => 'none', // 'admin', 'user' or 'none', as IBM Cloud says now; throws when it can't say
  hasLeft = async () => false, // true only when IBM Cloud is sure that this person isn't in the team
  guard = () => null, // sessionGuard.js: signs, says whether a sign-in is recent, and forgets what it knew after a change
  record = async () => {}, // Activity
  onFormerAdmin = async () => {} // tells Admins, once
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
    cache = doc && { at: now(), doc };
    return doc;
  }

  /** In a write: the account of whoever is making the change, while the session they do it with is still good. */
  async function actor(doc, session) {
    const account = accountOf(doc, session);
    if (!account || (account.gen ?? 0) !== (session.gen ?? 0) || !account.passkeys.some((p) => p.recordId === session.pk) || !(await guard().notEnded(session))) {
      throw passkeyError(401, 'signed_out', 'You’ve been signed out. Sign in again first.');
    }
    return account;
  }

  const held = (doc) => (doc.holds || []).filter((h) => h.until > now());

  /** In a write: refuses while `email` is being removed or made a member, or someone their own way in goes back to is. */
  function notHeld(doc, email, { itself = false } = {}) {
    const stopped = new Set(held(doc).map((h) => h.email));
    if (stopped.has(email) || (!itself && chainOf(doc, byEmail(doc, email)).some((e) => stopped.has(e)))) {
      throw passkeyError(409, 'role_changing', 'An Admin is changing who’s an Admin right now, so this has to wait. Try again in a few minutes.');
    }
  }

  /** In a write: tells someone, at their next sign-in and in their profile, what an Admin did to how they sign in. */
  function tell(doc, email, notice) {
    const recent = (doc.notices || []).filter((n) => now() - Date.parse(n.at) < NOTICE_TTL_MS);
    const theirs = [{ id: `n_${crypto.randomBytes(6).toString('base64url')}`, email, at: iso(now()), seenBy: [], ...notice }, ...recent.filter((n) => n.email === email)].slice(0, NOTICES_PER_PERSON);
    doc.notices = [...theirs, ...recent.filter((n) => n.email !== email)].slice(0, MAX_NOTICES);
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
    await record(action, { email: who.email, name: who.name || who.email }, detail).catch((err) => logError('Activity log', err));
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
      // For someone new: whoever has a passkey already needs Reset sign-in first, which ends what they had.
      if (!found || byEmail(doc, found.email)?.passkeys.length) throw gone();
      // Only for someone who is in the team by now. Else whoever made the link could keep a way in for a name that gets its
      // role later. Throws when IBM Cloud can't say: the link still works.
      notHeld(doc, found.by);
      if ((await roleOf(found.email)) === 'none') {
        if (found.inTeam && (await hasLeft(found.email))) await leftTeam(found.email);
        throw passkeyError(403, 'not_in_team_yet', 'You’re not in this Workplane’s team yet. If you got an email invitation from IBM Cloud, accept it first, then open this link again. Otherwise ask the Admin who sent you the link.');
      }
      await isInTeam(found.email);
      return { by: 'invite', link: found, hash, email: found.email, account: byEmail(doc, found.email) };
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
    let inviter = '';
    // Asked before the write, which others wait for. The write then uses the answer only if the link is still the same.
    const inviterOk = who.by === 'invite' && (await roleOf(who.link.by)) === 'admin';
    await change(async (doc) => {
      dropped = null;
      inviter = '';
      markAnswered(doc, state);
      account = byEmail(doc, who.email);
      if (who.by === 'launch') {
        if (doc.launchUsed.includes(who.hash)) throw passkeyError(403, 'launch_used', 'This launch link has already been used. Sign in with your passkey instead.');
        doc.launchUsed = [who.hash, ...doc.launchUsed].slice(0, MAX_USED_LAUNCH_LINKS);
      } else if (who.by === 'invite') {
        const link = doc.invites.find((i) => i.hash === who.hash && i.email === who.email && i.by === who.link.by);
        if (!link || account?.passkeys.length) throw passkeyError(403, 'invite_gone', INVITE_GONE);
        notHeld(doc, link.by);
        doc.invites = doc.invites.filter((i) => i !== link);
        // The Admin who made it may have left, lost the role or lost that passkey since. Then the link goes, unused.
        const from = accountOf(doc, link);
        if (!from?.passkeys.some((p) => p.recordId === link.pk) || !inviterOk) return doc;
        inviter = link.by;
        tell(doc, who.email, { kind: 'invite', by: link.by, byName: link.byName, pk: recordNew.recordId });
      } else {
        await actor(doc, proof.session);
      }
      if (who.by !== 'invite') doc.invites = doc.invites.filter((i) => i.email !== who.email);
      if (account && account.handle !== state.h) throw startAgain();
      if (!account) {
        account = { handle: state.h, email: who.email, gen: 0, passkeys: [] };
        doc.accounts.push(account);
      }
      if (who.by !== 'session') account.admitted = true; // both links are only for someone in the team
      if (who.by === 'invite') {
        const chain = [...new Set([who.link.by, ...chainOf(doc, byEmail(doc, who.link.by))])];
        account.invitedBy = { email: who.link.by, name: who.link.byName, chain };
      } else if (who.by === 'launch' && !account.passkeys.length) {
        account.invitedBy = null; // with a passkey there already, it may still be someone else's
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
    if (who.by === 'invite' && !inviter) {
      log('invite-refused', { email: who.email, reason: 'inviter' });
      throw passkeyError(403, 'invite_gone', INVITE_GONE);
    }
    const how = { launch: `for ${who.email} with the launch link`, invite: `for ${who.email} with the invite link from ${inviter}`, session: 'in their profile' }[who.by];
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

  /** They got in, so they are in the team: from now on, leaving it takes their passkeys away. */
  async function markAdmitted({ account }) {
    await isInTeam(account.email);
    if (account.admitted) return;
    await change((doc) => {
      const current = doc.accounts.find((a) => a.handle === account.handle);
      if (!current || current.admitted) return null;
      current.admitted = true;
      return doc;
    });
  }

  /** IBM Cloud says they are in the team. If it said before that they left, that doesn't count any more. Never throws. */
  async function isInTeam(rawEmail) {
    const email = normalEmail(rawEmail);
    const listed = (doc) => doc.left?.some((l) => l.email === email);
    try {
      if (listed(await load())) await change((doc) => (listed(doc) ? { ...doc, left: doc.left.filter((l) => l.email !== email) } : null));
    } catch (err) {
      logError('Noting that someone is in the team after all', err);
    }
  }

  /**
   * Someone who was in the team isn't any more, and it wasn't done in Manage team: what they sign in with goes, so that
   * being added again starts from nothing. Only when IBM Cloud says so a second time, at least 5 minutes after the first
   * and within a day: until then they are kept out and nothing is deleted.
   */
  async function leftTeam(rawEmail) {
    const email = normalEmail(rawEmail);
    let removed = null;
    await change((doc) => {
      removed = null;
      const account = byEmail(doc, email);
      if (!account?.admitted && !doc.invites.some((i) => i.inTeam && i.email === email)) return null;
      const others = (doc.left || []).filter((l) => l.email !== email && now() - Date.parse(l.at) < LEFT_FORGOTTEN_MS);
      const age = now() - Date.parse(doc.left?.find((l) => l.email === email)?.at);
      if (age < LEFT_AGAIN_MS) return null;
      if (age < LEFT_FORGOTTEN_MS) {
        removed = forgetIn(doc, email);
        doc.left = others;
      } else {
        doc.left = [{ email, at: iso(now()) }, ...others].slice(0, MAX_LEFT);
      }
      return doc;
    });
    if (removed !== null) log('passkeys-dropped', { email, removed, reason: 'left_team' });
  }

  // ---------- someone lost the Admin role, and it wasn't done in Manage team ----------

  /**
   * IBM Cloud just said what someone is ('none' only when it's sure). When people got in through their invite links and they
   * aren't an Admin any more, Admins are told: those people could be them. Nobody is reset without an Admin saying so. Never
   * throws.
   */
  async function roleSeen(rawEmail, role) {
    const email = normalEmail(rawEmail);
    const listed = (doc) => Boolean(doc.former?.some((f) => f.email === email));
    const counts = (doc) => role !== 'admin' && invitedThrough(doc, email).length > 0;
    // In the middle of a change in Manage team, which asks about them itself.
    const news = (doc) => listed(doc) !== counts(doc) && !held(doc).some((h) => h.email === email);
    let found = false;
    try {
      if (!news(await load())) return;
      await change((doc) => {
        found = false;
        if (!news(doc)) return null;
        found = counts(doc);
        doc.former = (doc.former || []).filter((f) => f.email !== email);
        if (found) doc.former.push({ email, at: iso(now()) });
        return doc;
      });
      if (found) {
        log('former-admin', { email });
        await onFormerAdmin(email);
      }
    } catch (err) {
      logError('Noting that someone isn’t an Admin any more', err);
    }
  }

  let invitersAsked = -Infinity;

  /** At most once an hour: asks IBM Cloud about everyone whose invite links people got in through, as they may never come back. */
  async function checkInviters() {
    if (now() - invitersAsked < CHECK_INVITERS_MS) return;
    invitersAsked = now();
    const doc = await load({ fresh: true });
    for (const email of new Set(doc.accounts.flatMap((a) => chainOf(doc, a)))) {
      const role = await roleOf(email).catch(() => null); // null: it couldn't say
      if (role && (role !== 'none' || (await hasLeft(email)))) await roleSeen(email, role);
    }
  }

  /** For an Admin's Home: [{ email, people }], how many people still get in through each former Admin's links, besides `session`. */
  async function formerAdmins(session) {
    await checkInviters().catch((err) => logError('Asking who is still an Admin', err));
    const doc = await load({ fresh: true });
    return (doc.former || [])
      .map(({ email }) => ({ email, people: invitedThrough(doc, email).filter((p) => p.email !== normalEmail(session.email)).length }))
      .filter((f) => f.people);
  }

  // ---------- someone's own passkeys ----------

  /** What an Admin did to this person's sign-in. The address is only theirs through the session, so never by request. */
  const noticesFor = (doc, email) => (doc.notices || []).filter((n) => n.email === email && now() - Date.parse(n.at) < NOTICE_TTL_MS);
  const publicNotice = ({ id, kind, by, byName, at }) => ({ id, kind, by, byName: byName || by, at });

  /**
   * To show when they come in: not the invite this very browser just used, and until they say they've seen it with the
   * passkey they're using. So someone else with a passkey of theirs can't put it away for them.
   */
  async function notices(session) {
    const doc = await load({ fresh: true });
    const justMade = (n) => n.pk === session.pk && session.at - Date.parse(n.at) < 60_000;
    return noticesFor(doc, normalEmail(session.email)).filter((n) => !n.seenBy.includes(session.pk) && !justMade(n)).map(publicNotice);
  }

  async function noticesSeen(session, ids) {
    const seen = new Set((Array.isArray(ids) ? ids : []).slice(0, NOTICES_PER_PERSON).map(String));
    await change(async (doc) => {
      const { email } = await actor(doc, session);
      const fresh = (doc.notices || []).filter((n) => n.email === email && seen.has(n.id) && !n.seenBy.includes(session.pk));
      for (const n of fresh) n.seenBy = [...n.seenBy, session.pk].slice(-PASSKEY_MAX);
      return fresh.length ? doc : null;
    });
    return { ok: true };
  }

  const notFound = () => passkeyError(404, 'not_found', 'That passkey is not in your list any more.');

  async function list(req, session) {
    const { rpId } = place(req);
    const doc = await load({ fresh: true });
    return {
      max: PASSKEY_MAX,
      passkeys: (accountOf(doc, session)?.passkeys || []).map((p) => ({
        id: p.recordId, name: p.name, createdAt: p.createdAt, lastUsedAt: p.lastUsedAt, current: p.recordId === session.pk, worksHere: p.rpId === rpId
      })),
      notices: noticesFor(doc, normalEmail(session.email)).map(publicNotice)
    };
  }

  async function rename(session, recordId, rawName) {
    const name = cleanName(rawName);
    if (!name) throw passkeyError(400, 'name', 'Enter a name for this passkey.');
    guard().assertFresh(session);
    await change(async (doc) => {
      const passkey = (await actor(doc, session)).passkeys.find((p) => p.recordId === recordId);
      if (!passkey) throw notFound();
      passkey.name = name;
      return doc;
    });
    return { ok: true, name };
  }

  /**
   * Removes one of someone's passkeys, never the last that works at this address, and ends their sessions and the invite
   * links made with it. `renewed`: the cookie value this session goes on with, or null when it was made with that passkey.
   */
  async function remove(req, session, recordId) {
    const { rpId } = place(req);
    guard().requireRecent(guard().assertFresh(session)); // as for adding one: a browser left open isn't enough
    let gen = 0;
    let name = '';
    let links = 0;
    await change(async (doc) => {
      const account = await actor(doc, session);
      const passkey = account.passkeys.find((p) => p.recordId === recordId);
      if (!passkey) throw notFound();
      if (passkey.rpId === rpId && account.passkeys.filter((p) => p.rpId === rpId).length < 2) {
        throw passkeyError(409, 'last_passkey', "This is your only passkey, so it can't be removed: you would be locked out. Add another one first.");
      }
      account.passkeys = account.passkeys.filter((p) => p !== passkey);
      account.gen = (account.gen ?? 0) + 1;
      gen = account.gen;
      name = passkey.name;
      const kept = doc.invites.filter((i) => i.pk !== recordId);
      links = doc.invites.length - kept.length;
      doc.invites = kept;
      return doc;
    });
    await note('passkey-remove', session, `Removed the passkey "${name}"; their other sessions ended${links ? `, and ${links === 1 ? 'an invite link' : `${links} invite links`} made with it` : ''}`);
    return { renewed: session.pk === recordId ? null : guard().renew(session, { gen }), links };
  }

  // ---------- people: Admins only (server.js) ----------

  /** The address an Admin with a recent sign-in wants to change something for: somebody else's. */
  function someoneElse(session, rawEmail, self) {
    guard().requireRecent(guard().assertFresh(session));
    const email = normalEmail(rawEmail);
    if (!EMAIL_RE.test(email)) throw passkeyError(400, 'email', 'Enter a full email address.');
    if (email === normalEmail(session.email)) throw passkeyError(409, 'yourself', self);
    return email;
  }

  /**
   * A one-time invite link for someone without a passkey. It replaces their previous one. Someone who has a passkey needs
   * Reset sign-in first: otherwise the link would quietly make another way in as them, next to their own.
   */
  async function createInvite(req, session, rawEmail) {
    const { origin } = place(req);
    const email = someoneElse(session, rawEmail, 'This is your own address. Add another passkey in your profile instead.');
    const secret = crypto.randomBytes(32).toString('base64url');
    const expiresAt = iso(now() + INVITE_TTL_MS);
    // null: IBM Cloud couldn't say just now.
    const inTeam = await roleOf(email).then((role) => role !== 'none', () => null);
    await change(async (doc) => {
      const me = await actor(doc, session);
      notHeld(doc, me.email);
      if (byEmail(doc, email)?.passkeys.length) throw passkeyError(409, 'has_passkey', `${email} already has a passkey. If they can’t use it any more, use Reset sign-in first, then create the link.`);
      const others = doc.invites.filter((i) => i.email !== email);
      if (others.length >= MAX_INVITES) throw passkeyError(409, 'too_many', `There are already ${MAX_INVITES} invite links waiting. Each works for 7 days.`);
      doc.invites = [...others, { hash: sha256Hex(secret), email, createdAt: iso(now()), expiresAt, by: me.email, byName: cleanName(session.name), acc: me.handle, pk: session.pk, inTeam: inTeam === true }];
      return doc;
    });
    await note('signin-link', session, `Created an invite link for ${email}`);
    // The secret is after the "#", which browsers never send: it stays out of access logs and Referer.
    return { email, url: `${origin}/auth/passkey#invite=${secret}`, expiresAt, inTeam };
  }

  /** Removes someone's passkeys, invite link and the links they made, which ends their sessions: a session needs its passkey. */
  async function reset(session, rawEmail, revokeKeys = async () => 0) {
    const email = someoneElse(session, rawEmail, "You can't reset your own sign-in. Remove a passkey in your profile, or ask another Admin.");
    let removed = 0;
    await change(async (doc) => {
      const me = await actor(doc, session);
      removed = forgetIn(doc, email);
      if (removed) tell(doc, email, { kind: 'reset', by: me.email, byName: cleanName(session.name) });
      return doc;
    });
    const revoked = await revokeKeys(email);
    await note('signin-reset', session, `Reset sign-in for ${email}: ${removed === 1 ? '1 passkey' : `${removed} passkeys`} removed, sessions ended${revoked ? `, ${revoked === 1 ? '1 agent key' : `${revoked} agent keys`} revoked` : ''}`);
    return { email, removed, revoked };
  }

  /**
   * Someone is about to stop being an Admin, or to be removed from the team (`gone`: what they sign in with goes now). Until
   * endInvited or letGo, neither they nor the people they let in can invite anyone, and links made by them can't be used:
   * they are an Admin until IBM Cloud has made the change. `keep`: the people the Admin doing this vouches for.
   */
  async function holdInvites(session, rawEmail, { gone = false, keep = [] } = {}) {
    const email = normalEmail(rawEmail);
    const vouchedFor = new Set((Array.isArray(keep) ? keep : []).map(normalEmail));
    const hold = { id: crypto.randomBytes(9).toString('base64url'), email, gone };
    await change(async (doc) => {
      const me = await actor(doc, session);
      notHeld(doc, me.email, { itself: true }); // of two Admins doing this to each other, the first one goes on
      const people = invitedThrough(doc, email).map((p) => byEmail(doc, p.email)).filter((a) => a !== me);
      if (people.some((a) => !vouchedFor.has(a.email))) guard().requireRecent(session);
      // By account: someone who takes one of these over meanwhile makes another account.
      hold.keep = people.filter((a) => vouchedFor.has(a.email)).map((a) => a.handle);
      hold.me = me.handle;
      if (gone) forgetIn(doc, email);
      doc.holds = [...held(doc), { id: hold.id, email, until: now() + HOLD_MS }];
      return doc;
    });
    return hold;
  }

  const withoutHold = (doc, hold) => ({ ...doc, holds: held(doc).filter((h) => h.id !== hold.id) });

  /** The change holdInvites was for didn't happen: everyone they let in stays as they were. */
  async function letGo(hold) {
    await change((doc) => withoutHold(doc, hold));
  }

  /**
   * They aren't an Admin any more. Their invite links end, and so does the sign-in of everyone who got in through those:
   * whoever opens a link becomes the person it's for, and that may have been the Admin. Doesn't ask again whether the Admin
   * doing this is still signed in: the one losing the role could have ended that. Returns the addresses that were reset.
   */
  async function endInvited(session, hold) {
    const { email } = hold;
    let reset = [];
    await change((doc) => {
      const people = invitedThrough(doc, email).map((p) => byEmail(doc, p.email)).filter((a) => a.handle !== hold.me);
      reset = [];
      for (const account of people) {
        if (hold.keep.includes(account.handle)) account.invitedBy = null;
        else {
          reset.push(account.email);
          forgetIn(doc, account.email);
          tell(doc, account.email, { kind: 'reset', by: normalEmail(session.email), byName: cleanName(session.name) });
        }
      }
      if (hold.gone) forgetIn(doc, email);
      else doc.invites = doc.invites.filter((i) => i.email !== email && i.by !== email);
      // Only the Admin doing this can be left, when their own way in goes back to this person: for the other Admins to see.
      doc.former = (doc.former || []).filter((f) => f.email !== email);
      if (invitedThrough(doc, email).length) doc.former.push({ email, at: iso(now()) });
      return withoutHold(doc, hold);
    });
    for (const whose of reset) await note('signin-reset', session, `Reset sign-in for ${whose}, who got in through an invite link from ${email}`);
    return reset;
  }

  /** The people with a passkey that works at this address. */
  async function canGetIn(req) {
    const { rpId } = place(req);
    return new Set((await load({ fresh: true })).accounts.filter((a) => a.passkeys.some((p) => p.rpId === rpId)).map((a) => a.email));
  }

  /**
   * [{ email, passkeys, inviteExpiresAt, invitedBy, invited }] for Manage team. `invitedBy`: whose link they used, and
   * whether that's still an Admin (`admins`: a Set of addresses); `via`: the nearest one further back who isn't. `invited`:
   * who got in through theirs. `former`: they did, and this isn't an Admin any more.
   */
  async function peopleStatus(admins = new Set()) {
    const doc = await load({ fresh: true });
    const row = (email, account = {}) => {
      const { passkeys = [], invitedBy = null } = account;
      const invited = invitedThrough(doc, email);
      const via = chainOf(doc, account).find((e) => !admins.has(e));
      return [email, {
        email,
        passkeys: passkeys.length,
        inviteExpiresAt: null,
        invitedBy: invitedBy && { email: invitedBy.email, name: invitedBy.name, admin: admins.has(invitedBy.email), ...(via && via !== invitedBy.email ? { via } : {}) },
        invited,
        ...(invited.length && !admins.has(email) ? { former: true } : {})
      }];
    };
    // Also Admins who have nothing to sign in with any more, but let people in who do.
    const inviters = doc.accounts.flatMap((a) => chainOf(doc, a)).filter((email) => !byEmail(doc, email));
    const out = new Map([...inviters.map((email) => row(email)), ...doc.accounts.map((a) => row(a.email, a))]);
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
    isHttps, originOf, authorize, registerStart, registerFinish, signInStart, signInFinish, sessionFor, clearCeremony, list, rename, remove, markAdmitted, isInTeam, leftTeam, roleSeen, checkInviters, formerAdmins, notices, noticesSeen, someoneElse, createInvite, reset, holdInvites, letGo, endInvited, canGetIn, peopleStatus, launchLinkUsed, status
  };
}
