import fs from 'node:fs/promises';

/**
 * Manages IBM Cloud IAM bearer tokens using:
 * 1. Code Engine Compute Resource Token + IAM Trusted Profile exchange (zero static secrets)
 * 2. Optional IAM API Key fallback for local/CLI testing
 */
export function createIamClient(config, { fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  let cachedToken = null;
  let expiresAtMs = 0;
  let lastAuthMethod = 'none';

  async function exchangeCrToken() {
    const crToken = (await fs.readFile(config.crTokenPath, 'utf8')).trim();
    if (!crToken) {
      throw new Error('Compute resource token file is empty');
    }

    const body = new URLSearchParams({
      grant_type: 'urn:ibm:params:oauth:grant-type:cr-token',
      cr_token: crToken,
      profile_id: config.trustedProfileId
    });

    const res = await fetchImpl(`${config.iamUrl}/identity/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json'
      },
      body: body.toString()
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`IAM CR-token exchange failed (${res.status}): ${text}`);
    }

    const data = await res.json();
    lastAuthMethod = 'trusted-profile-cr-token';
    return data;
  }

  async function exchangeApiKey() {
    const body = new URLSearchParams({
      grant_type: 'urn:ibm:params:oauth:grant-type:apikey',
      apikey: config.iamApiKey
    });

    const res = await fetchImpl(`${config.iamUrl}/identity/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json'
      },
      body: body.toString()
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`IAM API key exchange failed (${res.status}): ${text}`);
    }

    const data = await res.json();
    lastAuthMethod = 'iam-api-key';
    return data;
  }

  async function getAccessToken() {
    const currentMs = now();
    if (cachedToken && currentMs < expiresAtMs - 60_000) {
      return cachedToken;
    }

    let tokenResponse = null;
    if (config.trustedProfileId) {
      try {
        tokenResponse = await exchangeCrToken();
      } catch (err) {
        if (!config.iamApiKey) {
          throw err;
        }
      }
    }

    if (!tokenResponse && config.iamApiKey) {
      tokenResponse = await exchangeApiKey();
    }

    if (!tokenResponse?.access_token) {
      throw new Error('No IBM Cloud IAM credentials available (neither Trusted Profile CR token nor IAM_API_KEY)');
    }

    const ttlSeconds = Number(tokenResponse.expires_in) || 3600;
    cachedToken = tokenResponse.access_token;
    expiresAtMs = currentMs + ttlSeconds * 1000;
    return cachedToken;
  }

  async function isTrustedProfileReady() {
    if (!config.trustedProfileId) return false;
    try {
      const stat = await fs.stat(config.crTokenPath);
      return stat.isFile() && stat.size > 0;
    } catch {
      return false;
    }
  }

  function getAuthMethod() {
    if (lastAuthMethod !== 'none') return lastAuthMethod;
    if (config.trustedProfileId) return 'trusted-profile-configured';
    if (config.iamApiKey) return 'iam-api-key-configured';
    return 'none';
  }

  function clearCache() {
    cachedToken = null;
    expiresAtMs = 0;
  }

  return {
    getAccessToken,
    isTrustedProfileReady,
    getAuthMethod,
    clearCache
  };
}
