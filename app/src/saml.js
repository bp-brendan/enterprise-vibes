import { logError } from './errors.js';
import { resolveManagementBase } from './owner.js';

export const SAML_STATUS_CACHE_MS = 60 * 1000;
// A failed read is retried sooner than a successful one is refreshed, but never more than every 10 s.
const SAML_FAILURE_CACHE_MS = 10 * 1000;

/**
 * Company SSO (SAML) discovery. The studio reads App ID's SAML identity provider settings at runtime
 * (GET {management}/config/idps/saml, with the studio's trusted profile: App ID Reader or Writer) instead of
 * trusting a deploy-time flag, so SSO added or removed by either Terraform path (the sso_* inputs or the
 * separate "Company SSO (SAML)" product) takes effect within a minute.
 *
 * Fail-closed: if the settings can't be read (not configured, no IAM token, HTTP error, bad JSON), the
 * status is { active: false, error: true } and SAML sign-ins are refused.
 */
export function createSamlStatus(config, { iamClient, fetchImpl = globalThis.fetch, now = () => Date.now(), cacheMs = SAML_STATUS_CACHE_MS } = {}) {
  const managementBase = config.signinMethod === 'passkey' ? '' : resolveManagementBase(config.appIdManagementUrl, config.appIdTenantId);
  let cache = null; // { value, until }
  let inFlight = null;

  async function read() {
    if (!managementBase || !iamClient) return { active: false, displayName: null, error: true, reason: 'not-configured' };
    try {
      const token = await iamClient.getAccessToken();
      const res = await fetchImpl(`${managementBase}/config/idps/saml`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
      });
      if (!res.ok) {
        let detail = '';
        try {
          detail = (await res.text()).slice(0, 200);
        } catch {
          // ignore
        }
        logError(`App ID SAML settings could not be read (${res.status}); company SSO sign-ins are refused`, new Error(detail));
        return { active: false, displayName: null, error: true, reason: `http-${res.status}` };
      }
      const body = await res.json();
      const active = body?.isActive === true;
      const rawName = typeof body?.config?.displayName === 'string' ? body.config.displayName.trim() : '';
      return { active, displayName: active ? (rawName.slice(0, 50) || 'Company SSO') : null, error: false };
    } catch (err) {
      logError('App ID SAML settings could not be read; company SSO sign-ins are refused', err);
      return { active: false, displayName: null, error: true, reason: 'unreachable' };
    }
  }

  /** Current SAML status, cached for cacheMs (failures for at most 10 s). Never throws. */
  async function getStatus() {
    const at = now();
    if (cache && at < cache.until) return cache.value;
    if (!inFlight) {
      inFlight = read()
        .then((value) => {
          cache = { value, until: now() + (value.error ? Math.min(cacheMs, SAML_FAILURE_CACHE_MS) : cacheMs) };
          return value;
        })
        .finally(() => {
          inFlight = null;
        });
    }
    return inFlight;
  }

  return { getStatus, managementConfigured: Boolean(managementBase && iamClient) };
}
