import crypto from 'node:crypto';
import { httpError, logError } from './errors.js';
import { createMutex } from './mutex.js';
import { asOutage } from './outage.js';
import { generateStrongPassword, normalizeEmail, resolveManagementBase } from './owner.js';

/**
 * Internal Tools: colleagues the owner invites by email (COLLEAGUE_ACCESS=invite).
 *
 * The allow-list lives in COS _meta/users.json and is the only source of truth for who may sign in to hosted
 * tools besides the owner. Sign-in is fail-closed: an unreadable list admits nobody but the owner.
 * Removing someone takes effect within USERS_CACHE_MS everywhere (both apps re-read the list at most that often).
 *
 * Invites use the App ID management API with the studio's trusted profile (App ID Writer, kept by Terraform while
 * colleague_access = "invite"):
 *   1. POST cloud_directory/sign_up?shouldCreateProfile=true  { status: CONFIRMED, emails, userName, password }
 *      The password is random and never shown to anyone. CONFIRMED is needed because forgot_password refuses
 *      unverified (PENDING) accounts with 409.
 *   2. POST cloud_directory/forgot_password  (form: user=<email>)
 *      App ID emails the colleague its reset-password link, so the colleague sets their own password. Proving
 *      control of the mailbox this way is why an App ID "email_verified: false" claim is accepted for users the
 *      studio created (see auth.js); everyone else must have a verified email.
 * Remove: the entry is dropped from the list first (access ends), then the App ID user the studio created is
 * deleted with DELETE cloud_directory/remove/{id} (best effort; a pre-existing App ID user is never deleted).
 *
 * With SIGNIN_METHOD=passkey App ID is not involved: an invite is a one-time link the owner sends (passkeys.js), and each
 * person has a random signInId here. Their passkeys and tool sessions carry it, so removing someone ends all of them,
 * and inviting the same address again starts from nothing.
 */

export const USERS_CACHE_MS = 30 * 1000;
export const MAX_USERS = 200;

const newSignInId = () => `person_${crypto.randomBytes(12).toString('base64url')}`;

function publicUser(u, passkeyInfo = null) {
  return {
    email: u.email,
    status: u.status === 'active' ? 'active' : 'invited',
    invitedAt: u.invitedAt || null,
    lastSignInAt: u.lastSignInAt || null,
    lastInviteSentAt: u.lastInviteSentAt || null,
    ...(passkeyInfo || { appIdAccount: u.appIdUserId ? 'created' : u.createdByStudio === false ? 'existing' : 'none' })
  };
}

/** Read side of the allow-list, used by both apps (the site app has read-only storage). */
export function createUserDirectory(config, { storage, now = () => Date.now(), ttlMs } = {}) {
  // config.usersCacheMs exists for tests; deployments always use USERS_CACHE_MS.
  const cacheMs = Number.isFinite(ttlMs) ? ttlMs : Number.isFinite(config.usersCacheMs) ? config.usersCacheMs : USERS_CACHE_MS;
  let cache = null; // { at, byEmail }

  async function load({ fresh = false } = {}) {
    if (!fresh && cache && now() - cache.at < cacheMs) return cache.byEmail;
    const list = storage?.getUsers ? await storage.getUsers() : [];
    const byEmail = new Map();
    for (const u of list) {
      const email = normalizeEmail(u.email);
      if (email) byEmail.set(email, { ...u, email });
    }
    cache = { at: now(), byEmail };
    return byEmail;
  }

  /**
   * The invited user's record, or null when the email is not on the list, colleague access is off, or the
   * list cannot be read (fail-closed). When IBM Cloud itself is down it throws the outage error instead: still no
   * access, but people read "IBM Cloud isn't responding", not "you don't have access".
   */
  async function lookup(rawEmail, { fresh = false } = {}) {
    if (config.colleagueAccess !== 'invite') return null;
    const email = normalizeEmail(rawEmail);
    if (!email) return null;
    try {
      return (await load({ fresh })).get(email) || null;
    } catch (err) {
      logError('Invited-user list unavailable; refusing colleague sign-in', err);
      cache = null;
      const outage = asOutage(err, 'the studio');
      if (outage) throw outage;
      return null;
    }
  }

  async function isAllowed(rawEmail, opts) {
    return Boolean(await lookup(rawEmail, opts));
  }

  function invalidate() {
    cache = null;
  }

  return { lookup, isAllowed, invalidate, load };
}

export function createUserManager(config, { storage, directory, auth, iamClient, passkeys = null, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  const passkeyMode = config.signinMethod === 'passkey';
  const enabled = config.colleagueAccess === 'invite';
  const managementBase = passkeyMode ? '' : resolveManagementBase(config.appIdManagementUrl, config.appIdTenantId);
  const appIdReady = Boolean(managementBase && iamClient);
  const lock = createMutex();

  function assertEnabled() {
    if (!enabled) {
      throw httpError(
        403,
        'Inviting colleagues is turned off for this studio. Set colleague_access = "invite" in IBM Cloud Projects (the Internal Tools flavor does this) and deploy.'
      );
    }
  }

  async function mgmt(pathAndQuery, init) {
    const token = await iamClient.getAccessToken();
    return fetchImpl(`${managementBase}${pathAndQuery}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(init.headers || {}) }
    });
  }

  async function detail(res) {
    try {
      return (await res.text()).slice(0, 300);
    } catch {
      return '';
    }
  }

  async function createAppIdUser(email) {
    let res;
    try {
      res = await mgmt('/cloud_directory/sign_up?shouldCreateProfile=true', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // mgmt.createNewUser: password is required; it is random and discarded (the colleague sets their own
        // through the reset email). CONFIRMED so forgot_password accepts the account.
        body: JSON.stringify({
          status: 'CONFIRMED',
          emails: [{ value: email, primary: true }],
          userName: email,
          password: generateStrongPassword(24)
        })
      });
    } catch (err) {
      logError('App ID sign_up (invite) request failed', err);
      return { ok: false, reason: 'unreachable' };
    }
    if (res.status === 201 || res.ok) {
      let id = null;
      try {
        const body = await res.json();
        id = typeof body?.id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(body.id) ? body.id : null;
      } catch {
        // id stays null: the user is still created, it just can't be deleted from here later
      }
      return { ok: true, id };
    }
    logError(`App ID sign_up (invite) failed (${res.status})`, new Error(await detail(res)));
    if (res.status === 409) return { ok: false, reason: 'exists' };
    if (res.status === 401 || res.status === 403) return { ok: false, reason: 'forbidden' };
    return { ok: false, reason: 'failed' };
  }

  async function sendSetPasswordEmail(email) {
    let res;
    try {
      res = await mgmt('/cloud_directory/forgot_password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ user: email }).toString()
      });
    } catch (err) {
      logError('App ID forgot_password (invite email) request failed', err);
      return false;
    }
    if (res.ok) return true;
    logError(`App ID forgot_password (invite email) failed (${res.status})`, new Error(await detail(res)));
    return false;
  }

  async function deleteAppIdUser(id) {
    try {
      const res = await mgmt(`/cloud_directory/remove/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (res.ok || res.status === 404) return true;
      logError(`App ID remove user failed (${res.status})`, new Error(await detail(res)));
    } catch (err) {
      logError('App ID remove user request failed', err);
    }
    return false;
  }

  async function list() {
    const users = enabled ? await storage.getUsers() : [];
    if (passkeyMode) {
      const status = enabled && passkeys ? await passkeys.peopleStatus() : new Map();
      return {
        enabled,
        signinMethod: 'passkey',
        maxUsers: MAX_USERS,
        cacheSeconds: Math.round(USERS_CACHE_MS / 1000),
        users: users.map((u) => publicUser(u, status.get(u.signInId) || { passkeys: 0, inviteExpiresAt: null })).sort((a, b) => a.email.localeCompare(b.email))
      };
    }
    return {
      enabled,
      appIdManaged: appIdReady,
      maxUsers: MAX_USERS,
      cacheSeconds: Math.round(USERS_CACHE_MS / 1000),
      users: users.map(publicUser).sort((a, b) => a.email.localeCompare(b.email))
    };
  }

  const INVITE_NOTE = 'It works once, for 7 days, and is shown only now. Send it to them yourself: no email goes out.';

  async function inviteWithPasskey(rawEmail, req, session) {
    const email = normalizeEmail(rawEmail);
    if (!email) throw httpError(400, 'Enter a valid email address.');
    const ownerEmail = await auth.getOwnerEmail();
    if (!ownerEmail) throw httpError(409, 'Add your own email address first, so your tools can tell you and your colleagues apart. Use "Add your email" at the top of the studio.');
    if (email === ownerEmail) throw httpError(400, "That's your own email: as the owner you already have access.");
    const record = { email, status: 'invited', invitedAt: new Date(now()).toISOString(), lastSignInAt: null, lastInviteSentAt: null, signInId: newSignInId() };
    await storage.updateUsers((users) => {
      if (users.some((u) => normalizeEmail(u.email) === email)) throw httpError(409, `${email} is already invited. Use "New link" if they need another one.`);
      if (users.length >= MAX_USERS) throw httpError(400, `You can invite up to ${MAX_USERS} people. Remove someone first.`);
      return [...users, record];
    });
    directory?.invalidate();
    const link = await passkeys.createInvite(req, session, { uid: record.signInId, email });
    return { ok: true, user: publicUser(record, { passkeys: 0, inviteExpiresAt: link.expiresAt }), inviteUrl: link.url, expiresAt: link.expiresAt, message: `Here is the invite link for ${email}. ${INVITE_NOTE}` };
  }

  /** Another link for someone on the list: a lost link, one more device, or someone who signed in with App ID before. */
  async function newInviteLink(rawEmail, req, session) {
    const email = normalizeEmail(rawEmail);
    let person = null;
    await storage.updateUsers((users) => {
      const idx = email ? users.findIndex((u) => normalizeEmail(u.email) === email) : -1;
      if (idx === -1) throw httpError(404, 'That person is not on your invite list.');
      person = users[idx];
      if (person.signInId) return null;
      person = users[idx] = { ...person, signInId: newSignInId() };
      return users;
    });
    directory?.invalidate();
    const link = await passkeys.createInvite(req, session, { uid: person.signInId, email });
    return { ok: true, inviteUrl: link.url, expiresAt: link.expiresAt, message: `Here is a new link for ${email}; the one before it stopped working. ${INVITE_NOTE}` };
  }

  async function invite(rawEmail, req, session) {
    assertEnabled();
    if (passkeyMode) return inviteWithPasskey(rawEmail, req, session);
    const email = normalizeEmail(rawEmail);
    if (!email) throw httpError(400, 'Enter a valid email address.');
    if (email === (await auth.getOwnerEmail())) throw httpError(400, "That's your own email: as the owner you already have access.");

    return lock.run(async () => {
      const existing = await storage.getUsers();
      if (existing.some((u) => normalizeEmail(u.email) === email)) {
        throw httpError(409, `${email} is already invited. Use "Resend invite" if they lost the email.`);
      }
      if (existing.length >= MAX_USERS) throw httpError(400, `You can invite up to ${MAX_USERS} people. Remove someone first.`);

      // App ID first, so a failure saves nothing and can be retried.
      let account = { ok: false, reason: 'not-configured' };
      if (appIdReady) {
        account = await createAppIdUser(email);
        if (!account.ok && account.reason !== 'exists') {
          const why = account.reason === 'forbidden'
            ? 'The studio is not allowed to manage App ID users (check that colleague_access is "invite" in IBM Cloud Projects so the App ID access policy is kept).'
            : 'IBM Cloud App ID could not create the account right now.';
          throw httpError(502, `${why} Nothing was saved; please try again.`, { expose: true });
        }
      }

      const record = {
        email,
        status: 'invited',
        invitedAt: new Date(now()).toISOString(),
        lastSignInAt: null,
        lastInviteSentAt: null,
        appIdUserId: account.ok ? account.id : null,
        // false: an App ID account already existed, so the studio did not create (and will not delete) it, and
        // its email must be verified in App ID before sign-in is accepted.
        createdByStudio: account.ok ? true : account.reason === 'exists' ? false : null
      };
      await storage.updateUsers((users) => [...users, record]);
      directory?.invalidate();

      let emailSent = false;
      if (appIdReady) {
        emailSent = await sendSetPasswordEmail(email);
        if (emailSent) {
          await storage.updateUsers((users) =>
            users.map((u) => (normalizeEmail(u.email) === email ? { ...u, lastInviteSentAt: new Date(now()).toISOString() } : u))
          );
        }
      }

      let message;
      if (!appIdReady) {
        message = `${email} can now sign in, but App ID is not managed by this studio: add them as a Cloud Directory user in your App ID instance yourself.`;
      } else if (emailSent) {
        message = account.ok
          ? `Invited ${email}. App ID emailed them a link to set their password (from IBM's sender, so ask them to check spam). Then they open your tool's address and sign in.`
          : `${email} already had an App ID account, so App ID emailed them a password reset link instead. Their email must be verified in App ID before they can sign in.`;
      } else {
        message = `Added ${email}, but App ID did not send the set-password email. Try "Resend invite" in a minute.`;
      }
      return { ok: true, user: publicUser({ ...record, lastInviteSentAt: emailSent ? new Date(now()).toISOString() : null }), emailSent, message };
    });
  }

  async function resend(rawEmail, req, session) {
    assertEnabled();
    if (passkeyMode) return newInviteLink(rawEmail, req, session);
    const email = normalizeEmail(rawEmail);
    const users = await storage.getUsers();
    const rec = email ? users.find((u) => normalizeEmail(u.email) === email) : null;
    if (!rec) throw httpError(404, 'That person is not on your invite list.');
    if (!appIdReady) throw httpError(400, 'App ID is not managed by this studio, so it cannot send emails.');
    const last = Date.parse(rec.lastInviteSentAt || '') || 0;
    if (now() - last < 60 * 1000) throw httpError(429, 'An invite email was sent less than a minute ago. Please wait a moment.');
    const sent = await sendSetPasswordEmail(email);
    if (!sent) throw httpError(502, 'App ID did not send the email. Please try again later.', { expose: true });
    await storage.updateUsers((list) =>
      list.map((u) => (normalizeEmail(u.email) === email ? { ...u, lastInviteSentAt: new Date(now()).toISOString() } : u))
    );
    return { ok: true, message: `App ID emailed ${email} a new set-password link.` };
  }

  async function remove(rawEmail) {
    assertEnabled();
    const email = normalizeEmail(rawEmail);
    if (!email) throw httpError(400, 'Enter a valid email address.');
    let removed = null;
    await storage.updateUsers((users) => {
      const idx = users.findIndex((u) => normalizeEmail(u.email) === email);
      if (idx === -1) return null;
      removed = users[idx];
      return users.filter((_, i) => i !== idx);
    });
    directory?.invalidate();
    if (!removed) throw httpError(404, 'That person is not on your invite list.');
    if (passkeyMode) {
      // Already shut out: no passkey counts without its signInId on the list. This only clears what is left of it.
      await passkeys.forgetPerson(email).catch((err) => logError("Clearing a removed person's passkeys failed (they can't be used)", err));
      return { ok: true, email, message: `${email} was removed. Their passkeys stopped working, and tools they have open close to them within ${Math.round(USERS_CACHE_MS / 1000)} seconds.` };
    }
    let appIdDeleted = false;
    if (appIdReady && removed.createdByStudio === true && removed.appIdUserId) {
      appIdDeleted = await deleteAppIdUser(removed.appIdUserId);
    }
    return {
      ok: true,
      email,
      appIdDeleted,
      message: `${email} was removed. Their sign-in stops working within ${Math.round(USERS_CACHE_MS / 1000)} seconds.` +
        (appIdDeleted ? ' Their App ID account was deleted.' : '')
    };
  }

  /** Records a successful colleague sign-in (best effort; never blocks sign-in). */
  async function markSignedIn(rawEmail) {
    if (!enabled) return;
    const email = normalizeEmail(rawEmail);
    try {
      await storage.updateUsers((users) => {
        const idx = users.findIndex((u) => normalizeEmail(u.email) === email);
        if (idx === -1) return null;
        users[idx] = { ...users[idx], status: 'active', lastSignInAt: new Date(now()).toISOString() };
        return users;
      });
    } catch (err) {
      logError('Recording a colleague sign-in failed', err);
    }
  }

  /** True when this Cloud Directory user id is one the studio created for an invited colleague. */
  async function isColleagueUserId(id) {
    if (!enabled || !id) return false;
    return (await storage.getUsers()).some((u) => u.appIdUserId === id);
  }

  return { enabled, list, invite, resend, remove, markSignedIn, isColleagueUserId };
}
