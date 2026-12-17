import crypto from 'node:crypto';
import { httpError, logError } from './errors.js';
import { createMutex } from './mutex.js';

// "Email me a link to set my password": at most one email every 2 minutes and 5 a day per studio instance.
export const PASSWORD_EMAIL_MIN_INTERVAL_MS = 2 * 60 * 1000;
export const PASSWORD_EMAIL_MAX_PER_DAY = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
// Our set-password page (App ID's on_reset_password action URL): at most 20 password submissions per 10 minutes.
export const SET_PASSWORD_MAX_ATTEMPTS = 20;
const SET_PASSWORD_WINDOW_MS = 10 * 60 * 1000;
// App ID's reset contexts are opaque strings; refuse anything implausible before calling App ID.
const RESET_CONTEXT_RE = /^[A-Za-z0-9._~+/=-]{8,4096}$/;
// v1's placeholder owner on upgraded deployments: not a real mailbox, so never emailed.
const V1_PLACEHOLDER_EMAIL = 'owner@enterprise-vibes.local';

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export function normalizeEmail(raw) {
  const email = String(raw || '').trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) return null;
  return email;
}

/** 20-char password with upper, lower, digit and symbol; no look-alike characters. */
export function generateStrongPassword(length = 20) {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!#%+-=?@_'];
  const all = sets.join('');
  const pick = (chars) => chars[crypto.randomInt(chars.length)];
  const out = sets.map(pick);
  while (out.length < length) out.push(pick(all));
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out.join('');
}

/**
 * Resolves the App ID management base:
 *   https://<region>.appid.cloud.ibm.com/management/v4/<tenantId>
 * APPID_MANAGEMENT_URL may be either that full URL (App ID's "managementUrl") or just the host.
 */
export function resolveManagementBase(managementUrl, tenantId) {
  const base = String(managementUrl || '').trim().replace(/\/+$/, '');
  if (!base) return '';
  if (/\/management\/v4\/[^/]+$/.test(base)) return base;
  if (!tenantId) return '';
  return `${base}/management/v4/${encodeURIComponent(tenantId)}`;
}

/**
 * First-run owner claim. The owner email of record is ADMIN_EMAIL when set, otherwise
 * _meta/owner.json. While neither exists, the signed-in launch-link owner may claim it once;
 * we then create the App ID Cloud Directory user and return its generated password ONCE.
 */
export function createOwnerManager(config, { storage, auth, iamClient, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  const claimLock = createMutex();
  const passkeyMode = config.signinMethod === 'passkey';
  // With passkeys nothing here talks to App ID, also when its settings are still around.
  const managementBase = passkeyMode ? '' : resolveManagementBase(config.appIdManagementUrl, config.appIdTenantId);
  const passwordEmailEnabled = config.ownerSignin !== 'google';
  let passwordEmailSends = []; // timestamps (ms) of attempts in the last day

  /**
   * Asks App ID to email the owner of record a link to set (reset) their Cloud Directory password.
   * Unauthenticated callers reach this, so it takes no address: it only ever emails the owner, at most
   * once every 2 minutes and 5 times a day. Callers must give the same answer whatever this returns.
   * Needs the studio's App ID Writer policy (Terraform grants it unless owner_signin is "google").
   */
  async function sendPasswordEmail() {
    if (!passwordEmailEnabled) return { sent: false, reason: 'disabled' };
    if (!managementBase || !iamClient) return { sent: false, reason: 'not-configured' };
    const at = now();
    passwordEmailSends = passwordEmailSends.filter((t) => at - t < DAY_MS);
    const last = passwordEmailSends[passwordEmailSends.length - 1];
    if (passwordEmailSends.length >= PASSWORD_EMAIL_MAX_PER_DAY || (last !== undefined && at - last < PASSWORD_EMAIL_MIN_INTERVAL_MS)) {
      return { sent: false, reason: 'rate-limited' };
    }
    // Reserve the slot before any await, so concurrent requests cannot slip past the limit.
    passwordEmailSends.push(at);

    const email = await auth.getOwnerEmail();
    if (!email || email === V1_PLACEHOLDER_EMAIL) return { sent: false, reason: 'no-owner' };
    let res;
    try {
      const token = await iamClient.getAccessToken();
      res = await fetchImpl(`${managementBase}/cloud_directory/forgot_password`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json'
        },
        body: new URLSearchParams({ user: email }).toString()
      });
    } catch (err) {
      logError('App ID forgot_password request failed', err);
      return { sent: false, reason: 'unreachable' };
    }
    if (res.ok) return { sent: true };
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 300);
    } catch {
      // ignore
    }
    logError(`App ID forgot_password failed (${res.status})`, new Error(detail));
    return { sent: false, reason: res.status === 401 || res.status === 403 ? 'forbidden' : 'failed' };
  }

  async function appIdPost(pathAndQuery, body) {
    const token = await iamClient.getAccessToken();
    const res = await fetchImpl(`${managementBase}${pathAndQuery}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body)
    });
    let json = null;
    let text = '';
    try {
      text = await res.text();
      json = text ? JSON.parse(text) : null;
    } catch {
      // not JSON
    }
    return { res, json, text };
  }

  /**
   * App ID's reset link lands on our set-password page with a `context`. Asks App ID whether it is still valid
   * and which Cloud Directory user it belongs to. The user's uuid never leaves the server.
   */
  async function checkResetContext(context) {
    if (!passwordEmailEnabled) return { ok: false, reason: 'disabled' };
    if (!managementBase || !iamClient) return { ok: false, reason: 'not-configured' };
    if (!RESET_CONTEXT_RE.test(String(context || ''))) return { ok: false, reason: 'invalid' };
    try {
      const { res, json, text } = await appIdPost('/cloud_directory/forgot_password/confirmation_result', { context });
      if (res.ok && json && json.success === true && typeof json.uuid === 'string' && json.uuid) {
        return { ok: true, uuid: json.uuid };
      }
      if (!res.ok && res.status !== 400 && res.status !== 404) {
        logError(`App ID forgot_password/confirmation_result failed (${res.status})`, new Error(text.slice(0, 300)));
        return { ok: false, reason: res.status === 401 || res.status === 403 ? 'forbidden' : 'failed' };
      }
      return { ok: false, reason: 'invalid' };
    } catch (err) {
      logError('App ID forgot_password/confirmation_result request failed', err);
      return { ok: false, reason: 'unreachable' };
    }
  }

  let setPasswordAttempts = [];

  /**
   * Sets a new Cloud Directory password for the user behind a still-valid reset context. Rechecks the context
   * with App ID on every submission (App ID's recommendation) and lets App ID enforce its password policy.
   */
  async function setPasswordWithContext(context, newPassword, { ipAddress } = {}) {
    const at = now();
    setPasswordAttempts = setPasswordAttempts.filter((t) => at - t < SET_PASSWORD_WINDOW_MS);
    if (setPasswordAttempts.length >= SET_PASSWORD_MAX_ATTEMPTS) return { ok: false, reason: 'rate-limited' };
    setPasswordAttempts.push(at);

    const password = String(newPassword || '');
    if (password.length < 8 || password.length > 256) return { ok: false, reason: 'weak' };
    const check = await checkResetContext(context);
    if (!check.ok) return check;
    try {
      const body = { uuid: check.uuid, newPassword: password };
      if (ipAddress) body.changedIpAddress = ipAddress;
      const { res, json, text } = await appIdPost('/cloud_directory/change_password?language=en', body);
      if (res.ok) return { ok: true, uuid: check.uuid };
      const detail = String((json && (json.detail || json.message || json.error)) || '').slice(0, 300);
      if (res.status === 400) return { ok: false, reason: 'rejected', detail };
      logError(`App ID change_password failed (${res.status})`, new Error(text.slice(0, 300)));
      return { ok: false, reason: res.status === 401 || res.status === 403 ? 'forbidden' : 'failed' };
    } catch (err) {
      logError('App ID change_password request failed', err);
      return { ok: false, reason: 'unreachable' };
    }
  }

  /** The email of a Cloud Directory user, or '' when App ID can't say. Used to send people on after they set a password. */
  async function emailOfUser(uuid) {
    if (!managementBase || !iamClient || !/^[A-Za-z0-9_-]{1,128}$/.test(String(uuid || ''))) return '';
    try {
      const token = await iamClient.getAccessToken();
      const res = await fetchImpl(`${managementBase}/cloud_directory/Users/${encodeURIComponent(uuid)}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
      });
      if (!res.ok) return '';
      const user = await res.json();
      const primary = (user?.emails || []).find((e) => e?.primary) || user?.emails?.[0];
      return normalizeEmail(primary?.value || user?.userName) || '';
    } catch (err) {
      logError('App ID user lookup failed', err);
      return '';
    }
  }

  async function getStatus() {
    const email = await auth.getOwnerEmail();
    return { email: email || null, claimable: !email };
  }

  async function createAppIdUser(email, password) {
    const token = await iamClient.getAccessToken();
    let res;
    try {
      res = await fetchImpl(`${managementBase}/cloud_directory/sign_up?shouldCreateProfile=true`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        // Body follows mgmt.createNewUser in App ID's management swagger. `status` defaults to PENDING,
        // which leaves the email unverified; the owner proved control of this studio with the launch link,
        // so the user is created CONFIRMED (as Terraform does for ibm_appid_cloud_directory_user.owner).
        body: JSON.stringify({
          status: 'CONFIRMED',
          emails: [{ value: email, primary: true }],
          userName: email,
          password
        })
      });
    } catch (err) {
      logError('App ID sign_up request failed', err);
      return { created: false, reason: 'unreachable' };
    }
    if (res.status === 201 || res.ok) return { created: true };
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 300);
    } catch {
      // ignore
    }
    logError(`App ID sign_up failed (${res.status})`, new Error(detail));
    if (res.status === 409) return { created: false, reason: 'exists' };
    if (res.status === 401 || res.status === 403) return { created: false, reason: 'forbidden' };
    return { created: false, reason: 'failed' };
  }

  async function claim(rawEmail) {
    const email = normalizeEmail(rawEmail);
    if (!email) throw httpError(400, 'Enter a valid email address.');

    return claimLock.run(async () => {
      if (await auth.getOwnerEmail()) {
        throw httpError(409, passkeyMode ? 'This studio already has an owner email.' : 'This studio already has an owner. Sign-in is already set up.');
      }
      if (passkeyMode && (await storage.getUsers()).some((u) => normalizeEmail(u.email) === email)) {
        throw httpError(409, 'That address belongs to someone you invited. Use your own, or remove them in People first.');
      }

      // Create the App ID user first so a failure leaves the studio claimable for a retry,
      // except for "already exists", which still completes the claim.
      let appId = { created: false, reason: 'not-configured' };
      let password = null;
      if (managementBase && iamClient) {
        password = generateStrongPassword();
        appId = await createAppIdUser(email, password);
        if (!appId.created && appId.reason !== 'exists') {
          const why = appId.reason === 'forbidden'
            ? 'The studio is not allowed to create App ID users (check the App ID access policy in IBM Cloud Projects).'
            : 'IBM Cloud App ID could not create the account right now.';
          throw httpError(502, `${why} Nothing was saved; please try again.`, { expose: true });
        }
      }

      const won = await storage.claimOwner(email);
      if (!won) {
        throw httpError(409, 'This studio already has an owner. Sign-in is already set up.');
      }
      auth.setOwnerCache(email);
      if (passkeyMode) {
        return { ok: true, email, appIdUserCreated: false, password: null, message: 'Your email is saved. You still sign in with your passkey; the address only says who you are in the tools you host.' };
      }

      if (appId.created) {
        return {
          ok: true,
          email,
          appIdUserCreated: true,
          password,
          message:
            'Sign-in is set up. Save this password now: it is shown only once. Use it with your email on the App ID sign-in page, ' +
            'then change it with App ID\'s "Forgot password?" reset flow.'
        };
      }
      if (appId.reason === 'exists') {
        return {
          ok: true,
          email,
          appIdUserCreated: false,
          password: null,
          message:
            'This email already has an App ID account, so no new password was created. Use "Forgot password?" on the App ID sign-in page if you need to reset it.'
        };
      }
      return {
        ok: true,
        email,
        appIdUserCreated: false,
        password: null,
        message:
          'Your email is saved as the studio owner. App ID sign-in has to be set up manually: add this email as a Cloud Directory user in your App ID instance.'
      };
    });
  }

  return {
    getStatus,
    claim,
    sendPasswordEmail,
    checkResetContext,
    setPasswordWithContext,
    emailOfUser,
    passwordEmailEnabled,
    managementConfigured: Boolean(managementBase)
  };
}
