import { httpError } from '../errors.js';
import { upstreamError } from '../upstream.js';

const MAX_LOGO_BYTES = 512 * 1024;
const ALLOWED_LOGO_RE = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/;

export function isValidHexColor(value) {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim());
}

export function sanitizeLoginUi(input = {}, fallback = {}, { strict = false } = {}) {
  const baseColor = isValidHexColor(fallback.headerColor) ? fallback.headerColor.trim().toLowerCase() : '#0f62fe';
  let headerColor = baseColor;
  if (input.headerColor !== undefined) {
    const rawColor = String(input.headerColor || '').trim().toLowerCase();
    if (!isValidHexColor(rawColor)) {
      if (strict) throw httpError(400, 'Header color must be a valid 6-digit hex color (e.g. #0f62fe).');
    } else {
      headerColor = rawColor;
    }
  }

  const tabTitle = typeof input.tabTitle === 'string'
    ? input.tabTitle.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 80)
    : (typeof fallback.tabTitle === 'string' ? fallback.tabTitle.slice(0, 80) : 'Workplane');

  const footnote = typeof input.footnote === 'string'
    ? input.footnote.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 240)
    : (typeof fallback.footnote === 'string' ? fallback.footnote.slice(0, 240) : '');

  let logoDataUrl = '';
  if (input.clearLogo === true) {
    logoDataUrl = '';
  } else if (typeof input.logoDataUrl === 'string' && input.logoDataUrl.trim()) {
    const trimmed = input.logoDataUrl.trim();
    const match = trimmed.match(ALLOWED_LOGO_RE);
    if (!match) {
      if (strict) throw httpError(400, 'Login logo must be a PNG or JPEG image.');
    } else {
      const approxBytes = Math.ceil((match[2].length * 3) / 4);
      if (approxBytes > MAX_LOGO_BYTES) {
        if (strict) throw httpError(400, 'Login logo must be 512 KB or smaller.');
      } else {
        logoDataUrl = trimmed;
      }
    }
  } else if (input.logoDataUrl === undefined && typeof fallback.logoDataUrl === 'string') {
    logoDataUrl = fallback.logoDataUrl;
  }

  return {
    headerColor,
    tabTitle: tabTitle || 'Workplane',
    footnote,
    logoDataUrl
  };
}

export const ACCENT_TOKEN = '--tc-accent-blue';

/** True for a PNG or JPEG data URL that App ID accepts as a sign-in logo (512 KB at most). */
export function isLoginLogo(value) {
  if (typeof value !== 'string') return false;
  const match = value.trim().match(ALLOWED_LOGO_RE);
  return Boolean(match) && Math.ceil((match[2].length * 3) / 4) <= MAX_LOGO_BYTES;
}

/** A sign-in logo small enough to be the console logo too (the console keeps uploads to 64K base64 characters). */
export function fitsConsoleLogo(value) {
  return isLoginLogo(value) && /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]{1,65536}$/.test(value.trim());
}

/**
 * The sign-in page look that follows the console's Customize settings: one logo and one accent color.
 * The accent (light-mode `--tc-accent-blue`) is the sign-in header color. The logo is `logoPng` (the
 * console logo drawn as a PNG by the browser) or the console's own PNG/JPEG upload; otherwise the
 * current sign-in logo stays. Tab title and footnote are kept from `loginText`, then the stored values.
 */
export function loginUiFromStyles(consoleConfig = {}, { logoPng, loginText } = {}) {
  const current = consoleConfig.loginUi || {};
  const accent = consoleConfig.tokens?.light?.[ACCENT_TOKEN];
  const headerColor = isValidHexColor(accent) ? accent.trim().toLowerCase() : current.headerColor;
  let logoDataUrl = current.logoDataUrl || '';
  if (isLoginLogo(logoPng)) logoDataUrl = logoPng.trim();
  else if (consoleConfig.brandIcon === 'custom' && isLoginLogo(consoleConfig.customBrandIconUrl)) logoDataUrl = consoleConfig.customBrandIconUrl.trim();
  const text = loginText && typeof loginText === 'object' ? loginText : {};
  return sanitizeLoginUi(
    {
      headerColor,
      tabTitle: typeof text.tabTitle === 'string' ? text.tabTitle : current.tabTitle,
      footnote: typeof text.footnote === 'string' ? text.footnote : current.footnote,
      logoDataUrl
    },
    current
  );
}

export function createAppIdUiService(config, { iamClient, fetchImpl = globalThis.fetch } = {}) {
  function getManagementBase() {
    if (config?.appIdManagementUrl) {
      return config.appIdManagementUrl.replace(/\/+$/, '');
    }
    if (config?.appIdTenantId) {
      return `https://${config.region || 'us-south'}.appid.cloud.ibm.com/management/v4/${encodeURIComponent(config.appIdTenantId)}`;
    }
    return '';
  }

  async function applyLoginUi({ headerColor, tabTitle, footnote, logoDataUrl, clearLogo = false }) {
    const clean = sanitizeLoginUi({ headerColor, tabTitle, footnote, logoDataUrl, clearLogo }, {}, { strict: true });
    const managementBase = getManagementBase();

    if (config?.demoMode) {
      return {
        synced: false,
        mode: 'demo',
        message: 'Saved locally in demo mode (syncs to App ID Management API in IBM Cloud).'
      };
    }
    // With passkeys the sign-in page is Workplane's own and reads these settings itself (src/signInPage.js).
    if (config?.passkeyMode) return { synced: true, mode: 'own', message: 'Saved.' };
    if (!managementBase || !iamClient?.isConfigured?.()) {
      return {
        synced: false,
        mode: 'not-configured',
        message: "Saved. The sign-in page wasn't updated: this deployment has no App ID management access configured."
      };
    }

    const token = iamClient.getAccessToken ? await iamClient.getAccessToken() : await iamClient.getToken();
    const headers = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    };

    const colorResp = await fetchImpl(`${managementBase}/config/ui/theme_color`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ headerColor: clean.headerColor })
    });
    if (!colorResp.ok) {
      const text = await colorResp.text();
      throw upstreamError('IBM Cloud App ID', colorResp, { bodyText: text, expose: false, message: `App ID theme_color update failed (${colorResp.status}): ${text.slice(0, 180)}` });
    }

    const textResp = await fetchImpl(`${managementBase}/config/ui/theme_text`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        tabTitle: clean.tabTitle,
        footnote: clean.footnote
      })
    });
    if (!textResp.ok) {
      const text = await textResp.text();
      throw upstreamError('IBM Cloud App ID', textResp, { bodyText: text, expose: false, message: `App ID theme_text update failed (${textResp.status}): ${text.slice(0, 180)}` });
    }

    if (clearLogo) {
      const delResp = await fetchImpl(`${managementBase}/config/ui/media?mediaType=logo`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!delResp.ok && delResp.status !== 404) {
        const text = await delResp.text();
        throw upstreamError('IBM Cloud App ID', delResp, { bodyText: text, expose: false, message: `App ID logo delete failed (${delResp.status}): ${text.slice(0, 180)}` });
      }
    } else if (clean.logoDataUrl) {
      const match = clean.logoDataUrl.match(ALLOWED_LOGO_RE);
      if (match) {
        const mimeType = match[1];
        const buffer = Buffer.from(match[2], 'base64');
        const form = new FormData();
        const ext = mimeType === 'image/jpeg' ? 'jpg' : 'png';
        form.append('file', new Blob([buffer], { type: mimeType }), `logo.${ext}`);
        const mediaResp = await fetchImpl(`${managementBase}/config/ui/media?mediaType=logo`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: form
        });
        if (!mediaResp.ok) {
          const text = await mediaResp.text();
          throw upstreamError('IBM Cloud App ID', mediaResp, { bodyText: text, expose: false, message: `App ID logo upload failed (${mediaResp.status}): ${text.slice(0, 180)}` });
        }
      }
    }

    return {
      synced: true,
      mode: 'live',
      message: 'Login view saved and synced to IBM Cloud App ID.'
    };
  }

  return {
    getManagementBase,
    applyLoginUi
  };
}
