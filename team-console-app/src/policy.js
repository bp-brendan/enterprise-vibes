import crypto from 'node:crypto';
import { httpError } from './errors.js';
import { ADMIN_SETTINGS, FLEET_POLICY_SCHEMA, validate } from './repo/schemas.js';
import { cleanPins, pinsWithoutChip } from '../public/cardTypes.js';
import { themeShared, themeTokens } from '../public/themes.js';

/**
 * Fleet policy: the Platform Team's defaults and locks for Admin settings, from the deployment's fleet_policy input
 * (FLEET_POLICY, JSON). Keys are console.json paths from ADMIN_SETTINGS, so the policy, Customize and the team repo
 * share one schema and one store: locks are applied over the stored console config, never kept anywhere else.
 *
 * - defaults: applied once each time the policy changes (like workplane_config), then Admins may change them.
 * - locked: always win over the stored value, the console API refuses to change them (403) and a repo import can't.
 */
export const LOCKED_BY = 'Platform Team';
const EMPTY = Object.freeze({ defaults: {}, locked: [], hash: '', errors: [] });

/** JSON with object keys sorted, so equal values compare equal whatever their key order. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  return JSON.stringify(value ?? null);
}

export function getPath(obj, dotted) {
  return dotted.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);
}

function setPath(obj, dotted, value) {
  const parts = dotted.split('.');
  let o = obj;
  for (const k of parts.slice(0, -1)) {
    if (!o[k] || typeof o[k] !== 'object') o[k] = {};
    o = o[k];
  }
  o[parts[parts.length - 1]] = value;
}

/** Parse and validate FLEET_POLICY. Invalid policies are ignored as a whole and reported in `errors`. */
export function parseFleetPolicy(raw) {
  const text = String(raw || '').trim();
  if (!text || text === '{}') return { ...EMPTY };
  let value;
  try {
    value = JSON.parse(text);
  } catch (err) {
    return { ...EMPTY, errors: [{ path: '/', message: `is not valid JSON (${err.message})` }] };
  }
  const errors = validate(FLEET_POLICY_SCHEMA, value);
  const defaults = value?.defaults || {};
  const locked = [...new Set(value?.locked || [])];
  if (!errors.length) {
    for (const key of locked) if (!(key in defaults)) errors.push({ path: '/locked', message: `locks ${key} but defaults has no value for it` });
  }
  if (errors.length) return { ...EMPTY, errors };
  return { defaults, locked, hash: crypto.createHash('sha256').update(JSON.stringify({ defaults, locked })).digest('hex'), errors: [] };
}

export function policyActive(policy) {
  return Boolean(policy && (policy.locked.length || Object.keys(policy.defaults).length));
}

/** Locked keys that are console settings (deploy-time keys such as orchestrate.autoRegister are Terraform's). */
const consoleLocked = (policy) => (policy?.locked || []).filter((k) => ADMIN_SETTINGS[k]);

/** Console config fields (e.g. aiEnabled) that the policy locks. A locked theme locks the colors with it. */
export function lockedFields(policy) {
  const fields = consoleLocked(policy).map((k) => ADMIN_SETTINGS[k].field);
  if (fields.includes('theme') && !fields.includes('tokens')) fields.push('tokens');
  return fields;
}

/** The effective config: locked values over the stored ones, plus a read-only summary for the UI and MCP. */
export function applyLocks(cfg, policy) {
  if (!policyActive(policy)) return cfg;
  const out = { ...cfg };
  // A locked theme fixes the colors to the theme's own (no per-color tweaks), unless the policy also sets them.
  if (policy.locked.includes('brand.theme') && !policy.locked.includes('brand.tokens')) {
    const id = policy.defaults['brand.theme'];
    out.tokens = { ...themeTokens(id), shared: { ...(cfg.tokens?.shared || {}), ...themeShared(id) } };
  }
  for (const key of consoleLocked(policy)) {
    const { field } = ADMIN_SETTINGS[key];
    if (key === 'brand.tokens') {
      // Colors merge over the current set per mode, so a policy may set only the tokens it cares about.
      const base = out.tokens || {};
      const want = policy.defaults[key] || {};
      out.tokens = Object.fromEntries(['light', 'dark', 'shared'].map((m) => [m, { ...(base[m] || {}), ...(want[m] || {}) }]));
      continue;
    }
    const top = field.split('.')[0];
    if (field.includes('.')) out[top] = structuredClone(out[top] || {});
    setPath(out, field, policy.defaults[key]);
  }
  out.fleetPolicy = describePolicy(policy);
  return out;
}

/** The effective policy, without anything secret (there is nothing secret in it), for /api/config and MCP. */
export function describePolicy(policy) {
  return {
    source: 'fleet_policy',
    lockedBy: LOCKED_BY,
    locked: [...policy.locked],
    lockedFields: lockedFields(policy),
    defaults: { ...policy.defaults }
  };
}

/** Refuse a console patch that would change a locked setting (unchanged values pass, as Customize sends every field). */
export function assertNotLocked(patch, effectiveCfg, policy) {
  if (!policy?.locked?.length || !patch || typeof patch !== 'object') return;
  const keys = consoleLocked(policy);
  if (keys.includes('brand.theme') && !keys.includes('brand.tokens')) keys.push('brand.tokens');
  for (const key of keys) {
    const { field, label } = ADMIN_SETTINGS[key];
    if (!(field.split('.')[0] in patch)) continue;
    const next = getPath(patch, field);
    if (next === undefined) continue;
    if (canonical(next) !== canonical(getPath(effectiveCfg, field))) {
      throw httpError(403, `${label} is locked by the ${LOCKED_BY} (the deployment's fleet_policy), so it can't be changed here. Ask the ${LOCKED_BY} to change fleet_policy.`);
    }
  }
}

/** A console patch that sets every default, merged into nested objects of `current`. */
export function defaultsPatch(policy, current = {}) {
  const patch = {};
  for (const [key, value] of Object.entries(policy.defaults)) {
    if (!ADMIN_SETTINGS[key]) continue;
    const { field } = ADMIN_SETTINGS[key];
    const top = field.split('.')[0];
    if (field.includes('.') && !(top in patch)) patch[top] = structuredClone(current[top] || {});
    setPath(patch, field, value);
  }
  return patch;
}

/**
 * Apply the policy's defaults when the policy changed since the last start (fingerprint in _meta). With a team repo
 * connected the repo is the source of truth for defaults, so only the locks apply.
 */
export async function applyFleetPolicy({ policy, config, store, now = () => new Date() }) {
  if (policy.errors.length) {
    const detail = policy.errors.slice(0, 4).map((e) => `${e.path} ${e.message}`).join('; ');
    await store.appendAudit({ action: 'fleet-policy', actor: 'Deployment', detail: `Not applied: fleet_policy ${detail}` });
    return { applied: false, reason: 'invalid', errors: policy.errors };
  }
  const state = await store.getFleetPolicyState();
  if ((state.hash || '') === policy.hash) return { applied: false, reason: 'unchanged' };
  if (!policyActive(policy)) {
    await store.saveFleetPolicyState({ hash: '', at: now().toISOString() });
    if (state.hash) await store.appendAudit({ action: 'fleet-policy', actor: 'Deployment', detail: 'Fleet policy removed: no settings are locked.' });
    return { applied: false, reason: 'none' };
  }
  const keys = Object.keys(policy.defaults);
  // Home shows chips only. A pin to a card without one is left out and named in Activity, so the rest of the policy applies.
  const pins = policy.defaults['cards.teamPins'];
  const noChip = pins ? pinsWithoutChip(pins, await store.getAllCards()).map((p) => p.card) : [];
  if (keys.length && !config.teamRepo) {
    const current = await store.getConfig();
    const patch = defaultsPatch(policy, current);
    if (noChip.length && !policy.locked.includes('cards.teamPins')) patch.cards.teamPins = cleanPins(pins).filter((p) => !noChip.includes(p.card));
    await store.updateConfig(patch);
  }
  await store.saveFleetPolicyState({ hash: policy.hash, at: now().toISOString() });
  const parts = [];
  if (keys.length) parts.push(config.teamRepo ? `defaults skipped (team repo connected): ${keys.join(', ')}` : `defaults ${keys.join(', ')}`);
  if (policy.locked.length) parts.push(`locked ${policy.locked.join(', ')}`);
  if (noChip.length) parts.push(`not shown on Home, as they have no chip: ${noChip.join(', ')}`);
  await store.appendAudit({ action: 'fleet-policy', actor: 'Deployment', detail: `Applied fleet policy: ${parts.join('; ')}` });
  return { applied: true };
}
