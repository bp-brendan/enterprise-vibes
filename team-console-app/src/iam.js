// Managed by da-kit v0.1.0. Change it in the da-kit repo and run bin/sync-into.mjs; don't edit here.
import fs from 'node:fs/promises';
import { httpError, logError, upstreamError } from './errors.js';

const STARTUP_RETRY_WINDOW_MS = 30_000;

/**
 * Manages IBM Cloud IAM bearer tokens using:
 * 1. Code Engine Compute Resource Token + IAM Trusted Profile exchange (zero static secrets)
 * 2. Optional IAM API Key fallback for local/CLI testing
 *
 * Concurrent callers share a single in-flight refresh. Until the first successful exchange the
 * CR-token exchange is retried with backoff for ~30 s, because the trusted-profile link can be
 * created by Terraform a little after the app revision starts.
 */
export function createIamClient(
  config,
  {
    fetchImpl = globalThis.fetch,
    now = () => Date.now(),
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    retryWindowMs = STARTUP_RETRY_WINDOW_MS,
    // Who the "could not get credentials" message names, e.g. 'The studio' or 'Team Console'.
    productLabel = 'The app'
  } = {}
) {
  let cachedToken = null;
  let expiresAtMs = 0;
  let lastAuthMethod = 'none';
  let everSucceeded = false;
  let inFlight = null;

  async function postToken(body, label) {
    const res = await fetchImpl(`${config.iamUrl}/identity/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json'
      },
      body: body.toString()
    });

    if (!res.ok) {
      let detail = '';
      try {
        detail = (await res.text()).slice(0, 300);
      } catch {
        // ignore
      }
      const err = upstreamError('IBM Cloud IAM', res, { bodyText: detail, expose: false, message: `IAM ${label} exchange failed (${res.status})` });
      logError(`IAM ${label} exchange failed (${res.status})`, Object.assign(new Error(detail), { upstream: err.upstream }));
      throw err;
    }
    return res.json();
  }

  async function exchangeCrToken() {
    const crToken = (await fs.readFile(config.crTokenPath, 'utf8')).trim();
    if (!crToken) {
      throw new Error('Compute resource token file is empty');
    }
    const data = await postToken(
      new URLSearchParams({
        grant_type: 'urn:ibm:params:oauth:grant-type:cr-token',
        cr_token: crToken,
        profile_id: config.trustedProfileId
      }),
      'CR-token'
    );
    lastAuthMethod = 'trusted-profile-cr-token';
    return data;
  }

  async function exchangeCrTokenWithRetry() {
    if (everSucceeded) return exchangeCrToken();
    let waited = 0;
    let delay = 1000;
    for (;;) {
      try {
        return await exchangeCrToken();
      } catch (err) {
        if (waited + delay > retryWindowMs) throw err;
        await sleep(delay);
        waited += delay;
        delay = Math.min(delay * 2, 8000);
      }
    }
  }

  async function exchangeApiKey() {
    const data = await postToken(
      new URLSearchParams({
        grant_type: 'urn:ibm:params:oauth:grant-type:apikey',
        apikey: config.iamApiKey
      }),
      'API key'
    );
    lastAuthMethod = 'iam-api-key';
    return data;
  }

  async function refresh() {
    let tokenResponse = null;
    let lastErr = null;
    if (config.trustedProfileId) {
      try {
        tokenResponse = config.iamApiKey ? await exchangeCrToken() : await exchangeCrTokenWithRetry();
      } catch (err) {
        lastErr = err;
      }
    }

    if (!tokenResponse && config.iamApiKey) {
      try {
        tokenResponse = await exchangeApiKey();
      } catch (err) {
        lastErr = err;
      }
    }

    if (!tokenResponse?.access_token) {
      if (lastErr) logError('IBM Cloud IAM token unavailable', lastErr);
      throw httpError(
        503,
        `${productLabel} could not get IBM Cloud credentials yet. If you just deployed, wait a minute and try again.`,
        { expose: true }
      );
    }

    const ttlSeconds = Number(tokenResponse.expires_in) || 3600;
    cachedToken = tokenResponse.access_token;
    expiresAtMs = now() + ttlSeconds * 1000;
    everSucceeded = true;
    return cachedToken;
  }

  async function getAccessToken() {
    if (cachedToken && now() < expiresAtMs - 60_000) {
      return cachedToken;
    }
    if (!inFlight) {
      inFlight = refresh().finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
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

  function isConfigured() {
    return Boolean(config.trustedProfileId || config.iamApiKey);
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
    isConfigured,
    getAuthMethod,
    clearCache
  };
}
