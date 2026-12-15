import crypto from 'node:crypto';
import { httpError } from './errors.js';

/**
 * Where notification webhook URLs and the signing secret live. They never go back to the browser after a save and
 * never reach logs, the AI, MCP or the team repo; only src/notifications.js reads them, to deliver.
 *
 * - Deploy inputs (slack_webhook_url, teams_webhook_url): the Code Engine secret mounted as env vars. Fixed until the
 *   next deploy.
 * - Saved in Customize → Notifications: on IBM Cloud, a separate Code Engine secret (<prefix>-notify) written and read
 *   through the public Code Engine API with the app's trusted profile, with a 60-second in-memory cache cleared on
 *   every save, so a saved URL works at once (env vars only change with a new revision). Locally (no Code Engine
 *   project), encrypted at rest in the config bucket with AES-256-GCM under a key derived from SESSION_SECRET.
 * A URL saved in Customize wins over the deploy input; clearing it falls back to the deploy input.
 */
export const SECRET_KEYS = {
  slack: { url: 'SLACK_WEBHOOK_URL' },
  teams: { url: 'TEAMS_WEBHOOK_URL' },
  webhook: { url: 'WEBHOOK_URL', secret: 'WEBHOOK_SECRET' } // pragma: allowlist secret
};
const LOCAL_KEY = '_meta/notification-secrets.json';
const CACHE_MS = 60_000;
// The Code Engine API wants a version date in its documented range (2021-03-31 to 2026-11-03).
const CE_API_VERSION = '2026-06-01';

function aesKey(sessionSecret) {
  return Buffer.from(crypto.hkdfSync('sha256', String(sessionSecret || 'teamspace-local-dev'), 'teamspace', 'notification-secrets', 32));
}
export function encryptJson(obj, sessionSecret) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', aesKey(sessionSecret), iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return { v: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
}
export function decryptJson(rec, sessionSecret) {
  const d = crypto.createDecipheriv('aes-256-gcm', aesKey(sessionSecret), Buffer.from(rec.iv, 'base64'));
  d.setAuthTag(Buffer.from(rec.tag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(rec.data, 'base64')), d.final()]).toString('utf8'));
}

export function ceSecretUrl(config) {
  if (!config.ceProjectId || !config.notifySecretName) return '';
  const region = config.ceRegion || config.region || 'us-south';
  return `https://api.${region}.codeengine.cloud.ibm.com/v2/projects/${encodeURIComponent(config.ceProjectId)}/secrets/${encodeURIComponent(config.notifySecretName)}?version=${CE_API_VERSION}`;
}

export function createNotifySecrets({ config, store, iamClient, fetchImpl = globalThis.fetch, now = () => Date.now() }) {
  const ceUrl = ceSecretUrl(config);
  const mode = ceUrl ? 'code-engine' : 'encrypted';
  let cache = null; // { at, data, etag }

  async function ceRead() {
    const token = await iamClient.getAccessToken();
    const res = await fetchImpl(ceUrl, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
    if (!res.ok) {
      await res.text().catch(() => '');
      throw httpError(502, `Code Engine answered ${res.status} when Teamspace read its notification secret.`);
    }
    const body = await res.json();
    return { data: body?.data && typeof body.data === 'object' ? body.data : {}, etag: body?.entity_tag || res.headers?.get?.('etag') || '*' };
  }

  async function ceWrite(data, etag) {
    const token = await iamClient.getAccessToken();
    const res = await fetchImpl(ceUrl, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', 'If-Match': etag || '*' },
      body: JSON.stringify({ format: 'generic', data })
    });
    if (!res.ok) {
      await res.text().catch(() => '');
      throw httpError(502, `Code Engine answered ${res.status} when Teamspace saved its notification secret.`);
    }
  }

  async function readSaved({ fresh = false } = {}) {
    if (!fresh && cache && now() - cache.at < CACHE_MS) return cache;
    if (mode === 'code-engine') {
      const r = await ceRead();
      cache = { at: now(), data: r.data, etag: r.etag };
    } else {
      const buf = await store.backend.getObject(LOCAL_KEY);
      let data = {};
      if (buf) {
        try {
          data = decryptJson(JSON.parse(buf.toString('utf8')), config.sessionSecret);
        } catch {
          data = {};
        }
      }
      cache = { at: now(), data, etag: '' };
    }
    return cache;
  }

  async function writeSaved(next, etag) {
    // Code Engine keeps at least one key in a generic secret; the placeholder carries no value.
    const clean = Object.fromEntries(Object.entries(next).filter(([, v]) => typeof v === 'string' && v));
    if (mode === 'code-engine') await ceWrite({ TEAMSPACE_NOTIFY: 'v1', ...clean }, etag);
    else await store.backend.putObject(LOCAL_KEY, Buffer.from(JSON.stringify(encryptJson(clean, config.sessionSecret))), 'application/json');
    cache = null;
  }

  const deployValue = (kind, field) => String((config.notifyDeploy || {})[`${kind}.${field}`] || '').trim();

  /** Every channel's current values (server-side only), with where each came from. */
  async function get() {
    const saved = (await readSaved().catch(() => ({ data: {} }))).data;
    const out = {};
    for (const [kind, keys] of Object.entries(SECRET_KEYS)) {
      const savedUrl = String(saved[keys.url] || '').trim();
      const url = savedUrl || deployValue(kind, 'url');
      out[kind] = { url, source: savedUrl ? 'customize' : url ? 'deploy' : '' };
      if (keys.secret) out[kind].secret = String(saved[keys.secret] || '').trim();
    }
    return out;
  }

  async function set(kind, values) {
    const keys = SECRET_KEYS[kind];
    if (!keys) throw httpError(400, 'Unknown channel.');
    const cur = await readSaved({ fresh: true });
    const next = { ...cur.data };
    delete next.TEAMSPACE_NOTIFY;
    next[keys.url] = values.url;
    if (keys.secret && values.secret) next[keys.secret] = values.secret;
    await writeSaved(next, cur.etag);
  }

  async function clear(kind) {
    const keys = SECRET_KEYS[kind];
    if (!keys) throw httpError(400, 'Unknown channel.');
    const cur = await readSaved({ fresh: true });
    const next = { ...cur.data };
    delete next.TEAMSPACE_NOTIFY;
    delete next[keys.url];
    if (keys.secret) delete next[keys.secret];
    await writeSaved(next, cur.etag);
  }

  return { mode, get, set, clear, invalidate: () => { cache = null; } };
}
