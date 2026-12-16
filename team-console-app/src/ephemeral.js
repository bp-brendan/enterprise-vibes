import crypto from 'node:crypto';
import { humanDuration, projectNotices } from '../public/projectNotices.js';

/**
 * Self-destruct timer (code name: ephemeral TTL). Opt-in per team catalog template; the only record is a pair of IBM
 * Cloud tags on the project (no shadow database):
 *
 * - workplane-expires-at:<ISO UTC, minute precision>   e.g. workplane-expires-at:2026-12-14T10:00Z
 * - workplane-owner:<opaque hash of the member id>     never the email itself
 *
 * The teardown job (APP_ROLE=teardown, DA input ephemeral_teardown_mode) undeploys expired projects' configurations
 * and tags them workplane-torn-down:<ts>; it never touches a project without the expiry tag.
 */
export const EXPIRES_TAG = 'workplane-expires-at';
export const OWNER_TAG = 'workplane-owner';
export const TORN_DOWN_TAG = 'workplane-torn-down';
export const TEARDOWN_FAILED_TAG = 'workplane-teardown-failed';
export const TEARDOWN_TXN_TAG = 'workplane-teardown-txn';
/** The teardown job asked for a configuration's undeploy (src/teardown.js says what the value holds). */
export const TEARDOWN_ASKED_TAG = 'workplane-teardown-asked';
/** Private Catalog offering tag that marks a template as eligible. */
export const EPHEMERAL_READY_TAG = 'workplane:ephemeral_ready';
/** A project an Admin added from another resource group can carry a timer tag, for example from another Workplane. */
export const TIMER_ELSEWHERE = "This project has a self-destruct timer, but it's outside Workplane's resource group. Workplane doesn't run timers there, so it never undeploys something another team may rely on.";
export const TEARDOWN_MODES = ['off', 'warn-only', 'on'];

export const HOUR_MS = 60 * 60 * 1000;
export const WARN_BEFORE_MS = 2 * HOUR_MS;
export const EXTEND_HOURS = 24;
/** The picker's fixed choices, in hours. */
export const TTL_PRESETS = [
  { id: '24h', hours: 24, label: '24 hours' },
  { id: '72h', hours: 72, label: '72 hours' },
  { id: '7d', hours: 168, label: '7 days' }
];

export const DEFAULT_EPHEMERAL_POLICY = Object.freeze({ defaultTtlHours: 72, maxTtlHours: 168, allowNever: true, maxActivePerUser: 3 });

const clampInt = (v, min, max, fallback) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** The effective policy from the (locked) console config; max wins over default. */
export function ephemeralPolicy(cfg = {}) {
  const raw = cfg?.ephemeral || {};
  const maxTtlHours = clampInt(raw.maxTtlHours, 1, 2160, DEFAULT_EPHEMERAL_POLICY.maxTtlHours);
  return {
    defaultTtlHours: Math.min(maxTtlHours, clampInt(raw.defaultTtlHours, 1, 2160, DEFAULT_EPHEMERAL_POLICY.defaultTtlHours)),
    maxTtlHours,
    allowNever: typeof raw.allowNever === 'boolean' ? raw.allowNever : DEFAULT_EPHEMERAL_POLICY.allowNever,
    maxActivePerUser: clampInt(raw.maxActivePerUser, 0, 100, DEFAULT_EPHEMERAL_POLICY.maxActivePerUser)
  };
}

/** `2026-12-14T10:00Z`: ISO UTC at minute precision, rounded up so a timer is never shorter than chosen. */
export function formatExpiry(date) {
  const ms = Math.ceil(new Date(date).getTime() / 60000) * 60000;
  return new Date(ms).toISOString().slice(0, 16) + 'Z';
}

/** IBM Cloud stores tags in lower case; parse either. Null when missing or malformed. */
export function parseExpiry(value) {
  const m = String(value || '').trim().toUpperCase().match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})Z$/);
  if (!m) return null;
  const d = new Date(`${m[1]}T${m[2]}:${m[3]}:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function tagValue(tags, name) {
  const prefix = `${name}:`;
  const hit = (Array.isArray(tags) ? tags : []).map((t) => String(t || '').trim()).find((t) => t.toLowerCase().startsWith(prefix));
  return hit ? hit.slice(prefix.length) : '';
}

const tagValues = (tags, name) => (Array.isArray(tags) ? tags : []).map((t) => String(t || '').trim()).filter((t) => t.toLowerCase().startsWith(`${name}:`)).map((t) => t.slice(name.length + 1));

/** What a teardown round leaves on a project: a new or extended timer starts without them. */
export function teardownMarks(tags = []) {
  const names = [TORN_DOWN_TAG, TEARDOWN_FAILED_TAG, TEARDOWN_TXN_TAG, TEARDOWN_ASKED_TAG];
  return tags.filter((t) => names.some((n) => String(t).toLowerCase().startsWith(`${n}:`)));
}
/** Every expiry tag on a project: one, or two while a timer is being restarted. */
export const expiryTags = (tags = []) => tags.filter((t) => String(t).toLowerCase().startsWith(`${EXPIRES_TAG}:`));

/** What a project's tags say about its timer. With two expiry tags the later one counts: it never ends early. */
export function selfDestructFromTags(tags = []) {
  const [expiry] = tagValues(tags, EXPIRES_TAG).map((value) => ({ value, at: parseExpiry(value) })).filter((x) => x.at).sort((a, b) => b.at - a.at);
  if (!expiry) return null;
  const tornDown = tagValue(tags, TORN_DOWN_TAG);
  const failed = tagValue(tags, TEARDOWN_FAILED_TAG);
  const asks = tagValues(tags, TEARDOWN_ASKED_TAG);
  return {
    expiresAt: expiry.at.toISOString(),
    expiresTag: `${EXPIRES_TAG}:${expiry.value}`,
    owner: tagValue(tags, OWNER_TAG) || '',
    tornDownAt: tornDown ? parseExpiry(tornDown)?.toISOString() || tornDown : '',
    teardownFailedAt: failed ? parseExpiry(failed)?.toISOString() || failed : '',
    teardownTransactionId: tagValue(tags, TEARDOWN_TXN_TAG),
    ...(tornDown ? { tornDownTag: `${TORN_DOWN_TAG}:${tornDown}` } : {}),
    ...(asks.length ? { teardownAsks: asks } : {})
  };
}

/** An opaque, stable owner id: HMAC of the member's id (their sign-in email, lower-cased) with the deployment secret. */
export function ownerHash(secret, memberId) {
  return crypto
    .createHmac('sha256', String(secret || 'workplane-owner'))
    .update(String(memberId || '').trim().toLowerCase())
    .digest('hex')
    .slice(0, 20);
}

/** True when a team catalog item allows the timer: its Admin flag, or the Private Catalog offering tag. */
export function isEphemeralEligible(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.ephemeral === true) return true;
  return (Array.isArray(item.tags) ? item.tags : []).some((t) => String(t || '').trim().toLowerCase() === EPHEMERAL_READY_TAG);
}

/** The picker's choices under a policy: presets above the max are left out; Never only when allowed. */
export function ttlChoices(policy) {
  const out = TTL_PRESETS.filter((p) => p.hours <= policy.maxTtlHours).map((p) => ({ ...p }));
  out.push({ id: 'custom', hours: null, label: 'Custom' });
  if (policy.allowNever) out.push({ id: 'never', hours: null, label: 'Never' });
  return out;
}

/**
 * The timer a member gets: their choice, clamped by policy. Returns { hours } or { never: true }.
 * Policy supersedes the choice: Never falls back to the default when not allowed, and every value is capped at max.
 */
export function resolveTtl({ choice, customHours } = {}, policy) {
  const id = String(choice || '').trim().toLowerCase();
  if (id === 'never' && policy.allowNever) return { never: true, hours: null };
  let hours = policy.defaultTtlHours;
  const preset = TTL_PRESETS.find((p) => p.id === id);
  if (preset) hours = preset.hours;
  else if (id === 'custom') hours = clampInt(customHours, 1, 2160, policy.defaultTtlHours);
  return { never: false, hours: Math.min(policy.maxTtlHours, Math.max(1, hours)), clamped: hours > policy.maxTtlHours };
}

/** True while a project still counts against its owner's sandbox limit (timer set, not torn down). */
export function isActiveSandbox(project) {
  return Boolean(project?.selfDestruct && !project.selfDestruct.tornDownAt);
}

/** The new expiry for "Extend +24h": from the later of now and the current expiry, capped at now + max TTL. */
export function extendedExpiry(currentIso, policy, now = new Date()) {
  const current = new Date(currentIso || now).getTime();
  const base = Math.max(now.getTime(), Number.isFinite(current) ? current : now.getTime());
  const cap = now.getTime() + policy.maxTtlHours * HOUR_MS;
  return new Date(Math.min(base + EXTEND_HOURS * HOUR_MS, cap));
}

/** "1h 40m", "3d 2h", "25m" */
export { humanDuration };

/** Terraform state resource types that commonly outlive a destroy (or block it) unless force_delete is set. */
export const STICKY_TYPES = ['ibm_kms_key', 'ibm_is_vpc', 'ibm_cr_namespace', 'ibm_cos_bucket'];

/** Sticky resources in a Terraform state document: the types above without force_delete = true. Names only. */
export function stickyResourcesFromState(state) {
  const out = [];
  for (const r of Array.isArray(state?.resources) ? state.resources : []) {
    if (r?.mode && r.mode !== 'managed') continue;
    if (!STICKY_TYPES.includes(r?.type)) continue;
    const instances = Array.isArray(r.instances) && r.instances.length ? r.instances : [{}];
    for (const i of instances) {
      if (i?.attributes?.force_delete === true) continue;
      out.push({ type: r.type, name: String(r.name || '').slice(0, 80) });
    }
  }
  return out.slice(0, 20);
}

/**
 * Status pulse blocks for projects on a timer: the 2-hour warning (with Extend +24h), warn-only expiries,
 * failed teardowns (with the IBM transaction ID) and sticky resources found for a project about to self-destruct.
 */
export function selfDestructPulseBlocks({ projects = [], mode = 'off', now = new Date(), sticky = {}, viewerOwner = '', ownedIds = new Set(), admin = false, policy = null }) {
  if (mode === 'off') return [];
  const blocks = [];
  for (const p of projects) {
    const sd = p.selfDestruct;
    if (!sd || sd.tornDownAt) continue;
    const left = new Date(sd.expiresAt).getTime() - now.getTime();
    const canExtend = admin || Boolean(viewerOwner && sd.owner === viewerOwner) || ownedIds.has(p.id);
    // What Extend would add under the team's max TTL, so the button can say so (or say it's at the max) up front.
    const extend = canExtend && policy
      ? { extendHours: Math.max(0, Math.floor((extendedExpiry(sd.expiresAt, policy, now).getTime() - Math.max(now.getTime(), new Date(sd.expiresAt).getTime())) / HOUR_MS)), maxTtlHours: policy.maxTtlHours }
      : {};
    // The job runs hourly and tags torn-down once undeploying finishes, so allow a few passes before calling it stuck.
    const failed = sd.teardownFailedAt || (mode === 'on' && left < -3 * HOUR_MS);
    if (failed) {
      const txn = sd.teardownTransactionId ? ` Transaction ID: ${sd.teardownTransactionId}.` : '';
      blocks.push({
        id: `teardown-failed-${p.id}`,
        tone: 'red',
        projectId: p.id,
        projectName: p.name,
        badge: 'Teardown failed',
        text: `${p.name}: the self-destruct timer ran out, but it may still have resources: undeploying didn't finish, or it was deployed again. Check it in IBM Cloud Projects${canExtend ? ', or extend the timer to keep it' : ''}.${txn}`,
        actionType: canExtend ? 'extend' : 'external',
        url: p.consoleUrl,
        ...extend,
        ...(sd.teardownTransactionId ? { transactionId: sd.teardownTransactionId } : {})
      });
      continue;
    }
    if (left <= 0) {
      if (mode === 'warn-only') {
        blocks.push({
          id: `self-destruct-expired-${p.id}`,
          tone: 'yellow',
          projectId: p.id,
          projectName: p.name,
          badge: 'Timer ran out',
          text: `${p.name}: its self-destruct timer ran out. Teardown is in warn-only mode, so nothing was removed.`,
          actionType: canExtend ? 'extend' : 'outputs',
          url: p.consoleUrl,
          ...extend
        });
      }
      continue;
    }
    if (left <= WARN_BEFORE_MS) {
      // The project's notices model (public/projectNotices.js) gives the wording and severity, as in its panel.
      const notice = projectNotices({ ...p, needsAttentionState: [], status: '', statusLabel: '', statusTone: '' }, { now: now.getTime() }).find((n) => n.kind === 'self-destruct');
      blocks.push({
        id: `self-destruct-${p.id}`,
        noticeId: 'self-destruct',
        tone: notice?.severity || 'yellow',
        projectId: p.id,
        projectName: p.name,
        badge: notice?.title || `Self-destructs in ${humanDuration(left)}`,
        // Just the countdown; Extend shows only for people who may extend it.
        text: p.name,
        ariaLabel: `${p.name} self-destructs in ${humanDuration(left)}`,
        actionType: canExtend ? 'extend' : 'outputs',
        expiresAt: sd.expiresAt,
        ...extend,
        url: p.consoleUrl
      });
      const found = sticky[p.id];
      if (Array.isArray(found) && found.length) {
        const types = [...new Set(found.map((s) => s.type))].join(', ');
        blocks.push({
          id: `self-destruct-sticky-${p.id}`,
          tone: 'yellow',
          projectId: p.id,
          projectName: p.name,
          badge: 'May not delete cleanly',
          text: `${p.name}: ${found.length} resource${found.length === 1 ? '' : 's'} (${types}) without force_delete may block teardown or be left behind.`,
          actionType: 'external',
          url: p.consoleUrl
        });
      }
    }
  }
  return blocks;
}
