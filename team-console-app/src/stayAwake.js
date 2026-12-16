// Keeps this app running while a deploy is under way. Code Engine stops the app when no request has come in for a while,
// and the deploy pipeline's timers stop with it: between "validated" and "approve" nobody would carry on until someone
// opened Workplane again. So while a deploy is active, the app keeps one request to its own address open. Code Engine
// counts it like anyone's, and it costs only the time the app is awake (inside the free tier). When the deploy ends, so
// does the request, and the app scales to zero as before.
import crypto from 'node:crypto';
import { logError } from './errors.js';

/** Where the app calls itself, and the header that proves it's the app. */
export const AWAKE_PATH = '/internal/awake';
export const AWAKE_HEADER = 'x-workplane-awake';
/** How long one request stays open: under the app's 120-second request timeout. */
const HOLD_MS = 90_000;
const CHECK_MS = 5_000;
const RETRY_MS = 15_000;

/**
 * This app's own address: PUBLIC_BASE_URL, else what Code Engine tells every app about itself. Never a request's Host
 * header, which a caller chooses: the proof goes to this address.
 */
export function ownAddress(config, env = process.env) {
  if (config.publicBaseUrl) return config.publicBaseUrl;
  const { CE_APP, CE_SUBDOMAIN, CE_DOMAIN } = env;
  return CE_APP && CE_SUBDOMAIN && CE_DOMAIN ? `https://${CE_APP}.${CE_SUBDOMAIN}.${CE_DOMAIN}` : '';
}

export function createStayAwake({ address, secret, isActive, resume = async () => {}, fetchImpl = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms).unref?.()), holdMs = HOLD_MS, now = () => Date.now() }) {
  const proof = crypto.createHmac('sha256', String(secret)).update('workplane stay awake').digest('hex');
  let running = null;
  let stopped = false;

  /** Holds requests open one after another until no deploy is active. Safe to call often. */
  function whileActive() {
    if (!address || stopped) return null;
    running ||= (async () => {
      while (!stopped && (await isActive().catch(() => false))) {
        const ok = await fetchImpl(`${address}${AWAKE_PATH}`, { method: 'POST', headers: { [AWAKE_HEADER]: proof }, signal: AbortSignal.timeout(holdMs + 20_000) })
          .then(async (res) => (await res.arrayBuffer().catch(() => {}), res.ok))
          .catch((err) => (logError('Staying awake for a deploy', err), false));
        if (!ok) await sleep(RETRY_MS);
      }
    })().finally(() => { running = null; });
    return running;
  }

  /** The other end: whichever instance gets the request carries on with due deploys, then holds it. */
  async function hold() {
    await resume();
    const until = now() + holdMs;
    while (!stopped && now() < until && (await isActive().catch(() => false))) await sleep(CHECK_MS);
  }

  return { whileActive, hold, proof, stop: () => { stopped = true; } };
}
