// Keeps this app running while a deploy is under way. Code Engine stops the app when no request has come in for a while,
// and the deploy pipeline's timers stop with it: between "validated" and "approve" nobody would carry on until someone
// opened Workplane again. So while a deploy is active, the app keeps one request to its own address open. Code Engine
// counts it like anyone's. When the deploy ends, so does the request, and the app scales to zero as before.
//
// An app kept awake costs something, so this can't run on: a deploy keeps it awake for at most AWAKE_MAX_MS from when it
// started, whatever happens after, and not at all once several reads in a row of its state failed (worthStayingAwake).
import crypto from 'node:crypto';
import { logError } from './errors.js';
import { ACTIVE_STAGES, UNREAD_LIMIT } from './services/deployPipeline.js';

/** Where the app calls itself, and the header that proves it's the app. */
export const AWAKE_PATH = '/internal/awake';
export const AWAKE_HEADER = 'x-workplane-awake';
/** How long one request stays open: under the app's 120-second request timeout. */
const HOLD_MS = 90_000;
const CHECK_MS = 30_000;
/** Requests start at least this far apart, whatever the answer: a quick "ok" must not turn into a busy loop. */
const MIN_GAP_MS = 15_000;
/** The longest one deploy keeps the app awake, from its start. Later it carries on with the next visit. */
export const AWAKE_MAX_MS = 2 * 60 * 60 * 1000;

/** Whether a deploy record is a reason to stay awake. Nothing but a new deploy (a new `startedAt`) renews it. */
export function worthStayingAwake(record, nowMs = Date.now()) {
  if (!ACTIVE_STAGES.has(record?.stage) || (record.unread || 0) >= UNREAD_LIMIT) return false;
  const age = nowMs - Date.parse(record.startedAt || '');
  return age >= 0 && age < AWAKE_MAX_MS;
}

/**
 * This app's own address: PUBLIC_BASE_URL, else what Code Engine tells every app about itself. Never a request's Host
 * header, which a caller chooses: the proof goes to this address.
 */
export function ownAddress(config, env = process.env) {
  if (config.publicBaseUrl) return config.publicBaseUrl;
  const { CE_APP, CE_SUBDOMAIN, CE_DOMAIN } = env;
  return CE_APP && CE_SUBDOMAIN && CE_DOMAIN ? `https://${CE_APP}.${CE_SUBDOMAIN}.${CE_DOMAIN}` : '';
}

export function createStayAwake({ address, secret, records, resume = async () => {}, fetchImpl = globalThis.fetch, sleep = (ms) => new Promise((r) => { setTimeout(r, ms).unref?.(); }), holdMs = HOLD_MS, now = () => Date.now() }) {
  const proof = crypto.createHmac('sha256', String(secret)).update('workplane stay awake').digest('hex');
  let running = null;
  let stopped = false;
  /** Reads the deploy records. Unreadable counts as no: then nothing keeps the app awake. */
  const isActive = () => records().then((all) => Object.values(all || {}).some((r) => worthStayingAwake(r, now())), () => false);

  /** Holds requests open one after another until no deploy is active. Safe to call often. */
  function whileActive() {
    if (!address || stopped) return null;
    running ||= (async () => {
      let failed = false;
      while (!stopped && (await isActive())) {
        const began = now();
        await fetchImpl(`${address}${AWAKE_PATH}`, { method: 'POST', headers: { [AWAKE_HEADER]: proof }, signal: AbortSignal.timeout(holdMs + 20_000) })
          .then((res) => res.arrayBuffer())
          .catch((err) => { if (!failed) logError('Staying awake for a deploy', err); failed = true; }); // said once
        await sleep(Math.max(0, MIN_GAP_MS - (now() - began)));
      }
    })().finally(() => { running = null; });
    return running;
  }

  /**
   * The other end. Whichever instance gets the request carries on with due deploys and keeps itself awake too: the one
   * that sent it may be going away (a new revision).
   */
  async function hold() {
    await resume();
    whileActive();
    const until = now() + holdMs;
    while (!stopped && now() < until && (await isActive())) await sleep(Math.min(CHECK_MS, until - now()));
  }

  return { whileActive, hold, proof, stop: () => { stopped = true; } };
}
