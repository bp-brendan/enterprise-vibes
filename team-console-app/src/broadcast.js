import crypto from 'node:crypto';
import { httpError } from './errors.js';
import { isHttpsUrl } from './repo/schemas.js';

/**
 * Broadcast banners: one team-wide message an Admin posts at the top of Home. Stored straight in the app's store
 * (_meta/broadcast.json), never through the team repo or a pull request, because an outage note can't wait for review.
 *
 * Severities: info (each member can dismiss it; it comes back when edited), warning (collapses to a slim strip),
 * red_alert (can't be dismissed). Expiry presets 1h, 4h, end of day, 24h, custom, or until cleared; an Admin gets a
 * nudge when an open-ended broadcast is 72 hours old. "Share with AI & MCP" feeds Ask and get_urgent_status.
 */
export const SEVERITIES = ['info', 'warning', 'red_alert'];
export const EXPIRY_PRESETS = ['1h', '4h', 'eod', '24h', 'custom', 'none'];
export const MAX_TEXT = 280;
export const STALE_AFTER_MS = 72 * 3600 * 1000;
const MAX_AHEAD_MS = 30 * 24 * 3600 * 1000;
const PRESET_MS = { '1h': 3600 * 1000, '4h': 4 * 3600 * 1000, '24h': 24 * 3600 * 1000 };
export const SEVERITY_LABELS = { info: 'Info', warning: 'Warning', red_alert: 'Red Alert' };
/** Where a broadcast sits in a Red / Yellow triage: Red Alert is Red, Warning is Yellow, Info is neither. */
export const SEVERITY_TONES = { info: '', warning: 'yellow', red_alert: 'red' };
export function broadcastTone(b) {
  return SEVERITY_TONES[b?.severity] || '';
}

export function broadcastsEnabled(cfg) {
  return cfg?.broadcastsEnabled !== false;
}

/** A clean broadcast from an Admin's request. `prev` keeps the id and original poster when editing. */
export function buildBroadcast(body, { actor, prev = null, now = new Date() } = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const severity = SEVERITIES.includes(b.severity) ? b.severity : null;
  if (!severity) throw httpError(400, 'Severity must be info, warning or red_alert.');
  const text = String(b.text ?? '').replace(/[\u0000-\u0009\u000b-\u001f]/g, '').trim();
  if (!text) throw httpError(400, 'Write the message to broadcast.');
  if (text.length > MAX_TEXT) throw httpError(400, `Keep the message to ${MAX_TEXT} characters.`);
  const runbookUrl = String(b.runbookUrl ?? '').trim();
  if (runbookUrl && (!isHttpsUrl(runbookUrl) || runbookUrl.length > 500)) throw httpError(400, 'The runbook link must be an https:// URL.');

  const expiry = EXPIRY_PRESETS.includes(b.expiry) ? b.expiry : 'none';
  let expiresAt = null;
  if (PRESET_MS[expiry]) {
    expiresAt = new Date(now.getTime() + PRESET_MS[expiry]).toISOString();
  } else if (expiry === 'eod' || expiry === 'custom') {
    // End of day is the poster's local midnight, so the browser sends it.
    const t = Date.parse(b.expiresAt);
    if (!Number.isFinite(t) || t <= now.getTime()) throw httpError(400, 'Pick an expiry time in the future.');
    if (t - now.getTime() > MAX_AHEAD_MS) throw httpError(400, 'A broadcast can run for at most 30 days; choose "Until cleared" for longer.');
    expiresAt = new Date(t).toISOString();
  }
  const shareWithAi = typeof b.shareWithAi === 'boolean' ? b.shareWithAi : true;
  const at = now.toISOString();
  return {
    id: prev?.id || crypto.randomUUID(),
    severity,
    text,
    runbookUrl,
    poster: prev?.poster || actor,
    postedAt: prev?.postedAt || at,
    updatedBy: actor,
    updatedAt: at,
    confirmedAt: at,
    expiry,
    expiresAt,
    shareWithAi
  };
}

export function isExpired(b, now = new Date()) {
  return Boolean(b?.expiresAt) && Date.parse(b.expiresAt) <= now.getTime();
}

/** Open-ended and not confirmed by an Admin for 72 hours. */
export function isStale(b, now = new Date()) {
  if (!b || b.expiresAt) return false;
  const since = Math.max(Date.parse(b.confirmedAt || 0) || 0, Date.parse(b.updatedAt || 0) || 0);
  return now.getTime() - since >= STALE_AFTER_MS;
}

/** Changes when the message does, so a dismissed Info banner comes back after an edit. */
export function broadcastVersion(b) {
  return b ? `${b.id}:${b.updatedAt}` : '';
}

/** What the browser gets. Members see the poster's name, not the audit trail or the staleness nudge. */
export function viewForMember(b, { isAdmin = false, dismissedVersion = '', now = new Date() } = {}) {
  if (!b) return null;
  const version = broadcastVersion(b);
  return {
    severity: b.severity,
    label: SEVERITY_LABELS[b.severity],
    text: b.text,
    runbookUrl: b.runbookUrl || '',
    poster: b.poster,
    postedAt: b.postedAt,
    updatedAt: b.updatedAt,
    expiresAt: b.expiresAt,
    expiry: b.expiry,
    shareWithAi: b.shareWithAi,
    version,
    dismissible: b.severity === 'info',
    dismissed: b.severity === 'info' && dismissedVersion === version,
    ...(isAdmin ? { stale: isStale(b, now), updatedBy: b.updatedBy } : {})
  };
}

/** For Ask and MCP: only when the Admin shared it, and without anything about who dismissed it. */
export function viewForAgents(b) {
  if (!b || !b.shareWithAi) return null;
  return {
    severity: b.severity,
    label: SEVERITY_LABELS[b.severity],
    tone: broadcastTone(b) || 'info',
    text: b.text,
    runbookUrl: b.runbookUrl || '',
    postedBy: b.poster,
    postedAt: b.postedAt,
    updatedAt: b.updatedAt,
    expiresAt: b.expiresAt
  };
}

/** The live broadcast, or null when none, expired, or broadcasts are off. */
export async function activeBroadcast(store, cfg = null, now = new Date()) {
  const consoleConfig = cfg || (await store.getConfig());
  if (!broadcastsEnabled(consoleConfig)) return null;
  const b = await store.getBroadcast();
  return b && !isExpired(b, now) ? b : null;
}
