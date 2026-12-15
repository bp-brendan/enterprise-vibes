import crypto from 'node:crypto';
import { httpError } from './errors.js';
import { createMutex } from './mutex.js';
import { safePost, signatureHeaders, urlProblem } from './safeWebhook.js';
import { NOTIFICATION_CHANNELS, NOTIFICATION_EVENT_BY_ID, sanitizeNotifications } from '../public/notificationEvents.js';

/**
 * Outbound notifications (Customize → Notifications). Events from approvals, self-destruct timers, project notices
 * and the team go to the channels an Admin routed them to: direct Slack and Microsoft Teams (Workflows) webhooks,
 * a signed generic webhook, and Event Notifications when the deployment has it.
 *
 * Each payload is a one-line summary plus a deep link into Workplane: no secrets, no email addresses. Delivery is an
 * in-process queue: dedupe by event id (persisted), per-channel rate limit and spacing, retries with exponential
 * backoff on network errors, 429 (honouring Retry-After) and 5xx. A channel whose last delivery failed shows in the
 * Status pulse for Admins. Recent deliveries (status only) are kept for Customize.
 */
const STATE_KEY = '_meta/notifications-state.json';
const MAX_SEEN = 500;
const SEEN_TTL_MS = 14 * 24 * 3600_000;
const MAX_DELIVERIES = 40;
const PER_MINUTE = 20;
const SPACING_MS = 300; // Teams Workflows throttles past four requests a second

export const CHANNEL_LABELS = Object.fromEntries(NOTIFICATION_CHANNELS.map((c) => [c.id, c.label]));
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/** Summary text safe to send anywhere: one line, no email addresses, at most 300 characters. */
export function cleanSummary(text) {
  return String(text || '').replace(EMAIL_RE, 'a team member').replace(/\s+/g, ' ').trim().slice(0, 300);
}

/** Slack incoming webhooks (hooks.slack.com) and Workflow Builder webhooks. */
export function slackUrlProblem(raw) {
  const p = urlProblem(raw);
  if (p) return p;
  const u = new URL(raw);
  if (u.hostname !== 'hooks.slack.com' || !/^\/(services|workflows|triggers)\//.test(u.pathname)) return 'Use a Slack incoming webhook URL (https://hooks.slack.com/services/…).';
  return '';
}

/**
 * Microsoft Teams: Workflows (Power Automate) webhook URLs. Office 365 Connector webhooks (webhook.office.com) were
 * retired in May 2026, so those are refused with the way forward.
 */
const TEAMS_HOST_SUFFIXES = ['.logic.azure.com', '.api.powerplatform.com'];
export function teamsUrlProblem(raw) {
  const p = urlProblem(raw);
  if (p) return p;
  const host = new URL(raw).hostname.toLowerCase();
  if (host === 'outlook.office.com' || host.endsWith('.webhook.office.com') || host === 'webhook.office.com') {
    return 'Office 365 Connector webhooks were retired. In Teams, add the Workflows template "Send webhook alerts to a channel" and paste its URL.';
  }
  if (!TEAMS_HOST_SUFFIXES.some((s) => host.endsWith(s))) return 'Use a Teams Workflows webhook URL (a logic.azure.com or api.powerplatform.com address).';
  return '';
}

export function channelUrlProblem(kind, raw) {
  if (kind === 'slack') return slackUrlProblem(raw);
  if (kind === 'teams') return teamsUrlProblem(raw);
  return urlProblem(raw);
}

/** "https://hooks.slack.com/…/abcd": enough to recognise a URL, never enough to use it. */
export function maskUrl(raw) {
  try {
    const u = new URL(raw);
    const tail = u.pathname.replace(/\/+$/, '').slice(-4);
    return `${u.protocol}//${u.hostname}/…${tail ? `/${tail.replace(/^\//, '')}` : ''}`;
  } catch {
    return '';
  }
}

const escSlack = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function slackPayload(ev) {
  const text = ev.url ? `${escSlack(ev.summary)} <${ev.url}|Open in Workplane>` : escSlack(ev.summary);
  return { text };
}

/** Adaptive Card 1.5 in the message envelope Teams Workflows webhooks accept. */
export function teamsPayload(ev) {
  return {
    type: 'message',
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        contentUrl: null,
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
          type: 'AdaptiveCard',
          version: '1.5',
          body: [
            { type: 'TextBlock', text: ev.title, weight: 'Bolder', wrap: true, size: 'Medium' },
            { type: 'TextBlock', text: ev.summary, wrap: true }
          ],
          ...(ev.url ? { actions: [{ type: 'Action.OpenUrl', title: 'Open in Workplane', url: ev.url }] } : {})
        }
      }
    ]
  };
}

export function webhookPayload(ev) {
  return { id: ev.deliveryId, type: `workplane.${ev.type}`, group: ev.group, time: ev.time, severity: ev.severity, summary: ev.summary, url: ev.url || '', team: ev.team };
}

const retryable = (status) => status === 0 || status === 429 || status >= 500;

export function createNotifier({
  config,
  store,
  secrets,
  en = null,
  transport = safePost,
  now = () => Date.now(),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  maxAttempts = 4,
  baseDelayMs = 1000,
  logError = () => {}
}) {
  const lock = createMutex();
  const queue = [];
  let working = null;
  const sentAt = {}; // channel -> timestamps in the last minute
  const lastSend = {};

  async function readState() {
    const buf = await store.backend.getObject(STATE_KEY).catch(() => null);
    let s = {};
    try {
      s = buf ? JSON.parse(buf.toString('utf8')) : {};
    } catch {
      s = {};
    }
    return { seen: s.seen && typeof s.seen === 'object' ? s.seen : {}, deliveries: Array.isArray(s.deliveries) ? s.deliveries : [], health: s.health && typeof s.health === 'object' ? s.health : {} };
  }
  function updateState(fn) {
    return lock.run(async () => {
      const s = await readState();
      const out = fn(s);
      await store.backend.putObject(STATE_KEY, Buffer.from(JSON.stringify(s)), 'application/json');
      return out;
    });
  }

  async function routing() {
    const cfg = await store.getConfig();
    return sanitizeNotifications(cfg.notifications);
  }

  /** Which channels can deliver right now (URLs present, Event Notifications set up). */
  async function readyChannels() {
    const vals = await secrets.get();
    return { slack: Boolean(vals.slack.url), teams: Boolean(vals.teams.url), webhook: Boolean(vals.webhook.url && vals.webhook.secret), en: Boolean(en?.enabled) };
  }

  function deepLink(path) {
    const baseUrl = String(config.publicBaseUrl || '').replace(/\/+$/, '');
    if (!baseUrl) return '';
    return `${baseUrl}${path && path.startsWith('/') ? path : '/'}`;
  }

  function buildEvent(type, { key, summary, path = '/' }) {
    const meta = NOTIFICATION_EVENT_BY_ID[type];
    if (!meta) throw new Error(`Unknown notification event ${type}`);
    const id = crypto.createHash('sha256').update(`${type}|${key}`).digest('hex').slice(0, 24);
    return { deliveryId: id, type, group: meta.group, title: meta.label, severity: meta.severity, summary: cleanSummary(summary), url: deepLink(path), time: new Date(now()).toISOString(), team: config.teamName || 'Workplane' };
  }

  /**
   * Record an event and queue it for each routed, ready channel. `key` makes it unique (an event with the same type
   * and key is only ever sent once). Never throws: notifications must not break the action that caused them.
   */
  async function emit(type, data) {
    try {
      const r = await routing();
      if (!r.enabled) return { queued: 0 };
      const ready = await readyChannels();
      const channels = (r.routes[type] || []).filter((c) => ready[c]);
      if (!channels.length) return { queued: 0 };
      const ev = buildEvent(type, data);
      const fresh = await updateState((s) => {
        if (s.seen[ev.deliveryId]) return false;
        s.seen[ev.deliveryId] = now();
        const cutoff = now() - SEEN_TTL_MS;
        const keep = Object.entries(s.seen).filter(([, t]) => t > cutoff).sort((a, b) => b[1] - a[1]).slice(0, MAX_SEEN);
        s.seen = Object.fromEntries(keep);
        return true;
      });
      if (!fresh) return { queued: 0, duplicate: true };
      for (const ch of channels) queue.push({ ev, channel: ch });
      kick();
      return { queued: channels.length };
    } catch (err) {
      logError('Notification', err);
      return { queued: 0 };
    }
  }

  function kick() {
    if (!working) working = work().finally(() => { working = null; if (queue.length) kick(); });
    return working;
  }

  async function work() {
    while (queue.length) {
      const job = queue.shift();
      const result = await deliver(job.ev, job.channel);
      await record(job.ev, job.channel, result).catch((err) => logError('Notification record', err));
    }
  }

  function takeRateSlot(channel) {
    const t = now();
    sentAt[channel] = (sentAt[channel] || []).filter((x) => t - x < 60_000);
    if (sentAt[channel].length >= PER_MINUTE) return false;
    sentAt[channel].push(t);
    return true;
  }

  async function sendOnce(ev, channel, vals) {
    if (channel === 'en') {
      try {
        await en.publish(ev, { teamName: config.teamName });
        return { status: 202 };
      } catch (err) {
        return { status: err.enStatus || 0, error: err.message };
      }
    }
    const url = vals[channel]?.url;
    const body = JSON.stringify(channel === 'slack' ? slackPayload(ev) : channel === 'teams' ? teamsPayload(ev) : webhookPayload(ev));
    const headers = channel === 'webhook'
      ? { ...signatureHeaders(vals.webhook.secret, body, { timestamp: Math.floor(now() / 1000) }), 'X-Workplane-Event': `workplane.${ev.type}`, 'X-Workplane-Delivery': ev.deliveryId }
      : {};
    try {
      const res = await transport(url, body, { headers });
      return { status: res.status, retryAfter: res.headers?.['retry-after'] };
    } catch (err) {
      return { status: 0, error: err.code === 'EBLOCKED' || err.code === 'EBADURL' ? err.message : 'Could not reach the webhook.', fatal: err.code === 'EBLOCKED' || err.code === 'EBADURL' || err.code === 'ETOOBIG' };
    }
  }

  /** One delivery with retries. 200–299 (Slack 200, Teams Workflows 202) is success; 3xx is never followed. */
  async function deliver(ev, channel) {
    if (!takeRateSlot(channel)) return { ok: false, status: 0, error: 'Rate limited: too many notifications this minute.', attempts: 0 };
    const vals = channel === 'en' ? {} : await secrets.get();
    let last = { status: 0 };
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const wait = SPACING_MS - (now() - (lastSend[channel] || 0));
      if (wait > 0) await sleep(wait);
      lastSend[channel] = now();
      last = await sendOnce(ev, channel, vals);
      if (last.status >= 200 && last.status < 300) return { ok: true, status: last.status, attempts: attempt };
      if (last.fatal || !retryable(last.status) || attempt === maxAttempts) break;
      const ra = Number(last.retryAfter);
      await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 60_000) : baseDelayMs * 4 ** (attempt - 1));
    }
    const error = last.error || (last.status >= 300 && last.status < 400 ? `The webhook redirected (${last.status}); use the final URL.` : `The webhook answered ${last.status}.`);
    return { ok: false, status: last.status, error, attempts: maxAttempts };
  }

  function record(ev, channel, result) {
    return updateState((s) => {
      s.deliveries = [{ id: ev.deliveryId, type: ev.type, channel, ok: result.ok, status: result.status, error: result.ok ? '' : result.error, at: new Date(now()).toISOString(), summary: ev.summary }, ...s.deliveries].slice(0, MAX_DELIVERIES);
      s.health[channel] = result.ok ? { ok: true, at: new Date(now()).toISOString() } : { ok: false, at: new Date(now()).toISOString(), error: result.error, status: result.status };
    });
  }

  /** Send a test to one channel now and wait for the outcome (Customize → Send test). */
  async function sendTest(channel, actorName = 'An Admin') {
    const ready = await readyChannels();
    if (!ready[channel]) throw httpError(400, `${CHANNEL_LABELS[channel] || 'That channel'} isn't set up yet.`);
    const ev = { ...buildEvent('team.memberInvited', { key: `test-${now()}`, summary: '' }), type: 'test', group: 'test', title: 'Workplane test', severity: 'LOW', summary: cleanSummary(`Test notification from ${actorName}. Notifications from Workplane will arrive here.`) };
    const result = await deliver(ev, channel);
    await record(ev, channel, result);
    return result;
  }

  async function overview() {
    const s = await readState();
    return { deliveries: s.deliveries.slice(0, 20), health: s.health };
  }

  /** Status pulse blocks for Admins: a channel whose last delivery failed. */
  async function pulseBlocks(viewer) {
    if (viewer?.role !== 'admin') return [];
    const s = await readState();
    return Object.entries(s.health)
      .filter(([, h]) => h && h.ok === false)
      .map(([ch, h]) => ({ id: `notifications-${ch}`, tone: 'yellow', badge: `${CHANNEL_LABELS[ch] || ch} notifications failing`, text: String(h.error || 'The last delivery failed.').slice(0, 160), actionType: 'notifications' }));
  }

  /**
   * Derived events from the Status pulse and project list: self-destruct warnings, teardowns, failed deploys, drift
   * and matched IBM Cloud incidents. Each has a stable key, so a notice is sent once however often this runs.
   */
  async function scan({ projects = [], pulse = null, teardownMode = 'off' } = {}) {
    const t = now();
    for (const p of projects) {
      const sd = p.selfDestruct;
      if (!sd) continue;
      const path = `/#project=${encodeURIComponent(p.id)}`;
      if (sd.tornDownAt) await emit('selfDestruct.tornDown', { key: `${p.id}|${sd.tornDownAt}`, summary: `${p.name} was torn down by its self-destruct timer.`, path });
      else if (sd.teardownFailedAt) await emit('selfDestruct.failed', { key: `${p.id}|${sd.teardownFailedAt}`, summary: `Self-destruct teardown failed for ${p.name}${sd.teardownTransactionId ? ` (IBM transaction ID ${sd.teardownTransactionId})` : ''}. An Admin should look before it is retried.`, path });
      else if (teardownMode !== 'off' && sd.expiresAt) {
        const left = Date.parse(sd.expiresAt) - t;
        if (left > 0 && left <= 2 * 3600_000) await emit('selfDestruct.warning', { key: `${p.id}|${sd.expiresAt}`, summary: `${p.name} self-destructs in ${Math.max(1, Math.round(left / 60000))} minutes unless someone extends it.`, path });
      }
    }
    for (const b of pulse?.blocks || []) {
      const kind = String(b.noticeId || '').split(':')[0];
      const type = { failed: 'project.deployFailed', drift: 'project.drift', incident: 'project.incident' }[kind];
      if (!type || !b.projectId) continue;
      await emit(type, { key: `${b.projectId}|${b.noticeId}`, summary: b.text, path: `/#project=${encodeURIComponent(b.projectId)}` });
    }
  }

  return { emit, scan, sendTest, overview, pulseBlocks, readyChannels, idle: () => working || Promise.resolve(), _queue: queue };
}
