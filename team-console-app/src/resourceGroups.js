import { httpError } from './errors.js';

/**
 * Allowed resource groups for team catalog deploys. Workplane fills and locks a template's resource group inputs
 * with an allowed group (Workplane's own by default, or a short list an Admin picks from the groups the deploy
 * trusted profile can reach), and refuses any other value before calling IBM Cloud Projects. Templates with no
 * resource group input Workplane can fill create their own group: Admins only.
 */

/** IBM Cloud resource group names: letters, digits, spaces, hyphens and underscores, at most 40 characters. */
export const RESOURCE_GROUP_NAME_PATTERN = '^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$';
const NAME_RE = new RegExp(RESOURCE_GROUP_NAME_PATTERN);
export const MAX_ALLOWED_RESOURCE_GROUPS = 5;

/** Input keys that name the resource group a template deploys into (the common IBM Cloud deployable architecture names). */
export const RESOURCE_GROUP_NAME_KEYS = ['existing_resource_group_name', 'resource_group', 'resource_group_name'];
/** Set to true where present, so the template uses the filled group rather than creating one. */
export const USE_EXISTING_KEY = 'use_existing_resource_group';

export const DEPLOY_TARGET_LABELS = {
  'your-group': 'Deploys to your group',
  'own-group': 'Creates its own resource group · Admins only'
};

/** A clean list of resource group names (deduplicated, case-insensitive, at most five). */
export function cleanGroupList(list) {
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const name = String(raw ?? '').trim();
    if (!NAME_RE.test(name) || out.some((n) => n.toLowerCase() === name.toLowerCase())) continue;
    out.push(name);
    if (out.length >= MAX_ALLOWED_RESOURCE_GROUPS) break;
  }
  return out;
}

/** DEPLOY_ALLOWED_RESOURCE_GROUPS: a JSON list (from Terraform's jsonencode) or comma-separated names. */
export function parseGroupList(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return [];
  if (text.startsWith('[')) {
    try {
      return cleanGroupList(JSON.parse(text));
    } catch {
      return [];
    }
  }
  return cleanGroupList(text.split(','));
}

/** Groups an Admin may allow: Workplane's own, then the extra ones the deploy trusted profile can reach (Terraform). */
export function availableResourceGroups(config = {}) {
  return cleanGroupList([config.resourceGroupName, ...(config.deployAllowedResourceGroups || [])]);
}

/**
 * The groups deploys may use, first one the default: the Admin setting (`deploy.allowedResourceGroups`) kept to the
 * available groups, else Workplane's own group. Empty only when Workplane doesn't know its group's name (local runs).
 */
export function allowedResourceGroups(consoleCfg = {}, config = {}) {
  const available = availableResourceGroups(config);
  const picked = cleanGroupList(consoleCfg?.deploy?.allowedResourceGroups)
    .map((n) => available.find((a) => a.toLowerCase() === n.toLowerCase()))
    .filter(Boolean);
  if (picked.length) return picked;
  return available.slice(0, 1);
}

/** Setting names that the deploy trusted profile can't reach (refused when an Admin saves them). */
export function unavailableGroups(list, config = {}) {
  const available = availableResourceGroups(config).map((n) => n.toLowerCase());
  return cleanGroupList(list).filter((n) => !available.includes(n.toLowerCase()));
}

function looksLikeCreate(v) {
  const text = `${v?.label || ''} ${v?.description || ''}`.toLowerCase();
  return /\b(create|creates|new)\b/.test(text) && !/\bexisting\b/.test(text);
}

/**
 * A template's resource group inputs Workplane can fill: the name inputs (by key, or marked `resource_group` in the
 * Catalog Management configuration's custom_config) and `use_existing_resource_group` when present. A
 * `resource_group_name` described as the name of a group to create only counts with `use_existing_resource_group`.
 * Inputs the catalog marks read-only can't be filled.
 */
export function resourceGroupInputs(variables) {
  const vars = (Array.isArray(variables) ? variables : []).filter((v) => v && v.key);
  const fillable = (v) => !v.readOnly || v.teamLocked || v.resourceGroupLocked;
  const useExisting = vars.find((v) => v.key === USE_EXISTING_KEY && fillable(v)) || null;
  const nameKeys = vars
    .filter((v) => !v.sensitive && fillable(v))
    .filter((v) => RESOURCE_GROUP_NAME_KEYS.includes(v.key) || v.resourceGroup === true)
    .filter((v) => useExisting || v.key !== 'resource_group_name' || v.resourceGroup === true || !looksLikeCreate(v))
    .map((v) => v.key);
  return { nameKeys, useExistingKey: nameKeys.length && useExisting ? useExisting.key : null };
}

/** "your-group" when Workplane can fill a resource group input, else "own-group" (Admins only). */
export function deployTargetOf(item) {
  return resourceGroupInputs(item?.variables).nameKeys.length ? 'your-group' : 'own-group';
}

/**
 * A catalog item with its deploy target label and, when Workplane can fill one, its resource group inputs filled
 * with the first allowed group and locked (`resourceGroupLocked`); several allowed groups become the input's options.
 */
export function withResourceGroupPolicy(item, allowed = []) {
  if (!item || typeof item !== 'object') return item;
  const deployTarget = deployTargetOf(item);
  const out = { ...item, deployTarget, deployTargetLabel: DEPLOY_TARGET_LABELS[deployTarget] };
  if (deployTarget !== 'your-group' || !allowed.length) return out;
  const { nameKeys, useExistingKey } = resourceGroupInputs(item.variables);
  out.allowedResourceGroups = [...allowed];
  out.variables = item.variables.map((v) => {
    if (nameKeys.includes(v.key)) {
      const { defaultTooLarge: _d, ...rest } = v;
      return {
        ...rest,
        default: allowed[0],
        hasDefault: true,
        readOnly: allowed.length === 1,
        resourceGroupLocked: true,
        ...(allowed.length > 1 ? { kind: 'select', options: allowed.map((n) => ({ label: n, value: n })) } : {})
      };
    }
    if (v.key === useExistingKey) return { ...v, default: true, hasDefault: true, readOnly: true, resourceGroupLocked: true };
    return v;
  });
  return out;
}

/**
 * Check a create request's resource group against the allowed groups and give the inputs to send. `chosen` is the
 * request's `resourceGroup` (the picker); a resource group input in `inputs` must match too. Returns the inputs with
 * the resource group keys removed (`rest`) and the values Workplane sends for them (`fill`). Members can't start a
 * template that creates its own group; Admins can, with `warning`.
 */
export function enforceResourceGroup(item, { chosen, inputs, allowed = [], role = 'member' } = {}) {
  const given = inputs && typeof inputs === 'object' && !Array.isArray(inputs) ? { ...inputs } : {};
  const target = deployTargetOf(item);
  const label = item?.label || item?.name || 'This template';
  if (target === 'own-group') {
    if (role !== 'admin') {
      throw httpError(403, `${label} creates its own resource group, so only Admins can start it. Workplane deploys only into the resource groups your Admins allow.`);
    }
    return { rest: given, fill: {}, warning: `${label} creates its own resource group, outside the groups your team deploys to. Check where it puts resources before you deploy it.` };
  }
  if (!allowed.length) return { rest: given, fill: {} };
  const { nameKeys, useExistingKey } = resourceGroupInputs(item.variables);
  const refuse = (value) =>
    httpError(400, `Deploys can only go to ${allowed.length === 1 ? `the ${allowed[0]} resource group` : `these resource groups: ${allowed.join(', ')}`}, set by your Admins. "${String(value).slice(0, 40)}" isn't allowed.`);
  const match = (value) => allowed.find((n) => n.toLowerCase() === String(value ?? '').trim().toLowerCase());
  let group = allowed[0];
  if (chosen !== undefined && chosen !== null && String(chosen).trim() !== '') {
    group = match(chosen);
    if (!group) throw refuse(chosen);
  }
  for (const key of nameKeys) {
    if (!(key in given)) continue;
    const value = given[key];
    delete given[key];
    if (value === undefined || value === null || String(value).trim() === '') continue;
    const m = match(value);
    if (!m) throw refuse(value);
    if (chosen === undefined || chosen === null || String(chosen).trim() === '') group = m;
    else if (m !== group) throw refuse(value);
  }
  if (useExistingKey && useExistingKey in given) {
    const v = given[useExistingKey];
    delete given[useExistingKey];
    if (!(v === true || String(v).toLowerCase() === 'true')) throw httpError(400, `${label} must use an existing resource group: Workplane deploys only into the groups your Admins allow.`);
  }
  const fill = Object.fromEntries(nameKeys.map((k) => [k, group]));
  if (useExistingKey) fill[useExistingKey] = true;
  return { rest: given, fill, group };
}
