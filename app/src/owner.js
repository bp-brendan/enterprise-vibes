import crypto from 'node:crypto';
import { httpError, logError } from './errors.js';
import { createMutex } from './mutex.js';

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
export function createOwnerManager(config, { storage, auth, iamClient, fetchImpl = globalThis.fetch } = {}) {
  const claimLock = createMutex();
  const managementBase = resolveManagementBase(config.appIdManagementUrl, config.appIdTenantId);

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
        throw httpError(409, 'This studio already has an owner. Sign-in is already set up.');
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

  return { getStatus, claim, managementConfigured: Boolean(managementBase) };
}
