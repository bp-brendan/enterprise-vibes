import { OWNER_EMAIL_KEY } from '../public/ownerEmail.js';
import { NETWORK_RULE_KEY } from './deployProfileInputs.js';
import { httpError } from './errors.js';

/**
 * Allowed resource groups for team catalog deploys. Workplane fills and locks a template's resource group inputs
 * with an allowed group (Workplane's own by default, or a short list an Admin picks from the groups the deploy
 * trusted profile can reach), and refuses any other value before calling IBM Cloud Projects. Templates with no
 * resource group input Workplane can fill make their own group or use the account's Default group: Admins only.
 */

/** Resource group names as the Projects API takes them: up to 64 characters, no quotes, backticks or <>{}, no outer spaces. */
export const RESOURCE_GROUP_NAME_PATTERN = '^[^\\s\'"`<>{}](?:[^\'"`<>{}\\x00-\\x1F]{0,62}[^\\s\'"`<>{}])?$';
const NAME_RE = new RegExp(RESOURCE_GROUP_NAME_PATTERN);
export const MAX_ALLOWED_RESOURCE_GROUPS = 5;

/** Input keys that name the resource group a template deploys into (the common IBM Cloud deployable architecture names). */
export const RESOURCE_GROUP_NAME_KEYS = ['existing_resource_group_name', 'resource_group', 'resource_group_name'];
/** Input keys that take the resource group's ID instead of its name: Workplane fills them with the allowed group's ID. */
export const RESOURCE_GROUP_ID_KEYS = ['resource_group_id', 'existing_resource_group_id'];
/** Set to true where present, so the template uses the filled group rather than creating one. */
export const USE_EXISTING_KEY = 'use_existing_resource_group';

export const DEPLOY_TARGET_LABELS = {
  'your-group': 'Deploys to your group',
  // No input Workplane can fill: the template makes its own group or uses the account's Default group.
  'own-group': 'No team resource group input · Admins only',
  // Inputs not read from IBM Cloud yet (import pending or failed, a local run, a curated placeholder): checked at start.
  checking: 'Resource group checked at start'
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
 * Resource group IDs by lower-case name, for templates whose input takes an ID: Workplane's own group
 * (RESOURCE_GROUP_ID) and the extra groups Terraform resolved (DEPLOY_ALLOWED_RESOURCE_GROUP_IDS).
 */
export function resourceGroupIds(config = {}) {
  const out = {};
  for (const [name, id] of Object.entries(config.deployResourceGroupIds || {})) if (name && id) out[String(name).toLowerCase()] = String(id);
  if (config.resourceGroupName && config.resourceGroupId) out[String(config.resourceGroupName).toLowerCase()] = String(config.resourceGroupId);
  return out;
}

/** DEPLOY_ALLOWED_RESOURCE_GROUP_IDS: a JSON object of name → ID (Terraform's jsonencode); anything else is ignored. */
export function parseGroupIds(raw) {
  try {
    const obj = JSON.parse(String(raw ?? '').trim() || '{}');
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
    const out = {};
    for (const [name, id] of Object.entries(obj)) {
      if (NAME_RE.test(String(name).trim()) && /^[A-Za-z0-9-]{1,64}$/.test(String(id))) out[String(name).trim().toLowerCase()] = String(id);
    }
    return out;
  } catch {
    return {};
  }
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

/** True for a resource group input that takes the group's ID (by key, or Catalog Management's `rg_id` identifier). */
function takesId(v) {
  return RESOURCE_GROUP_ID_KEYS.includes(v.key) || v.resourceGroupIdentifier === 'rg_id';
}

/**
 * A template's resource group inputs Workplane can fill: the name inputs (by key, or marked `resource_group` in the
 * Catalog Management configuration's custom_config), the ID inputs (`resource_group_id`, `existing_resource_group_id`
 * or a `resource_group` picker with the `rg_id` identifier) and `use_existing_resource_group` when present. A
 * `resource_group_name` described as the name of a group to create only counts with `use_existing_resource_group`.
 * Inputs the catalog marks read-only can't be filled.
 */
export function resourceGroupInputs(variables) {
  const vars = (Array.isArray(variables) ? variables : []).filter((v) => v && v.key);
  const fillable = (v) => !v.readOnly || v.teamLocked || v.resourceGroupLocked;
  const useExisting = vars.find((v) => v.key === USE_EXISTING_KEY && fillable(v)) || null;
  const candidates = vars
    .filter((v) => !v.sensitive && fillable(v))
    .filter((v) => RESOURCE_GROUP_NAME_KEYS.includes(v.key) || RESOURCE_GROUP_ID_KEYS.includes(v.key) || v.resourceGroup === true)
    .filter((v) => useExisting || v.key !== 'resource_group_name' || v.resourceGroup === true || !looksLikeCreate(v));
  const nameKeys = candidates.filter((v) => !takesId(v)).map((v) => v.key);
  const idKeys = candidates.filter((v) => takesId(v)).map((v) => v.key);
  return { nameKeys, idKeys, useExistingKey: (nameKeys.length || idKeys.length) && useExisting ? useExisting.key : null };
}

/**
 * Where a template deploys: "your-group" when Workplane can fill a resource group input, "own-group" when it has none
 * (it makes its own group or uses the account's Default group: Admins only), and "checking" while its real inputs
 * aren't known (`inputsKnown: false`), so the start request reads them from IBM Cloud before deciding.
 */
export function deployTargetOf(item) {
  if (item?.inputsKnown === false) return 'checking';
  const { nameKeys, idKeys } = resourceGroupInputs(item?.variables);
  return nameKeys.length || idKeys.length ? 'your-group' : 'own-group';
}

/** The allowed groups Workplane can fill into this template: all of them, or only those with a known ID when every input takes an ID. */
function fillableGroups(item, allowed, ids) {
  const { nameKeys, idKeys } = resourceGroupInputs(item?.variables);
  if (nameKeys.length || !idKeys.length) return [...allowed];
  return allowed.filter((n) => ids[n.toLowerCase()]);
}

/**
 * A template's real resource group inputs (read from Catalog Management) added to its known ones, replacing any of
 * the same key: so a template shown with placeholder inputs can be filled and locked like any other. The network rule
 * input (src/deployProfileInputs.js) and the owner's email input (public/ownerEmail.js) come along too.
 */
export function mergeResourceGroupVars(variables, real) {
  const list = Array.isArray(variables) ? variables : [];
  const realList = (Array.isArray(real) ? real : []).filter((v) => v && v.key);
  const { nameKeys, idKeys, useExistingKey } = resourceGroupInputs(realList);
  const keys = new Set([...nameKeys, ...idKeys, ...(useExistingKey ? [useExistingKey] : []), NETWORK_RULE_KEY, OWNER_EMAIL_KEY]);
  const add = realList.filter((v) => keys.has(v.key));
  return [...list.filter((v) => !keys.has(v?.key)), ...add];
}

/**
 * A catalog item with its deploy target label and, when Workplane can fill one, its resource group inputs filled
 * with the first allowed group and locked (`resourceGroupLocked`); several allowed groups become the input's options.
 * ID inputs get the group's ID (`ids`: lower-case name → ID). "checking" items keep their inputs and list the allowed
 * groups, so the picker works; the start request reads the real inputs.
 */
export function withResourceGroupPolicy(item, allowed = [], ids = {}) {
  if (!item || typeof item !== 'object') return item;
  let deployTarget = deployTargetOf(item);
  const groups = deployTarget === 'your-group' ? fillableGroups(item, allowed, ids) : [...allowed];
  if (deployTarget === 'your-group' && allowed.length && !groups.length) deployTarget = 'own-group';
  const out = { ...item, deployTarget, deployTargetLabel: DEPLOY_TARGET_LABELS[deployTarget] };
  if (deployTarget === 'checking' && groups.length) out.allowedResourceGroups = groups;
  if (deployTarget !== 'your-group' || !groups.length) return out;
  const { nameKeys, idKeys, useExistingKey } = resourceGroupInputs(item.variables);
  out.allowedResourceGroups = groups;
  out.variables = item.variables.map((v) => {
    const isName = nameKeys.includes(v.key);
    if (isName || idKeys.includes(v.key)) {
      const { defaultTooLarge: _d, ...rest } = v;
      const value = (n) => (isName ? n : ids[n.toLowerCase()]);
      return {
        ...rest,
        default: value(groups[0]),
        hasDefault: true,
        readOnly: groups.length === 1,
        resourceGroupLocked: true,
        ...(groups.length > 1 ? { kind: 'select', options: groups.map((n) => ({ label: n, value: value(n) })) } : {})
      };
    }
    if (v.key === useExistingKey) return { ...v, default: true, hasDefault: true, readOnly: true, resourceGroupLocked: true };
    return v;
  });
  return out;
}

/** Words for "only these groups", e.g. "the team-rg resource group" or "these resource groups: a, b". */
function groupsText(allowed) {
  return allowed.length === 1 ? `the ${allowed[0]} resource group` : `these resource groups: ${allowed.join(', ')}`;
}

/** No allowed group is known (RESOURCE_GROUP_NAME unset outside demo mode): members are refused, Admins warned. */
export const NO_ALLOWED_GROUPS_MEMBER = "Workplane doesn't know which resource groups deploys may use (its resource group name isn't set), so only Admins can start or deploy templates. Ask an Admin to redeploy Workplane from its IBM Cloud project.";
export const NO_ALLOWED_GROUPS_ADMIN = "Workplane doesn't know which resource groups deploys may use (its resource group name isn't set), so it can't fill or check this template's resource group. Check where it puts resources before you deploy it.";

/**
 * Check a create request's resource group against the allowed groups and give the inputs to send. `chosen` is the
 * request's `resourceGroup` (the picker); a resource group input in `inputs` must match too. Returns the inputs with
 * the resource group keys removed (`rest`) and the values Workplane sends for them (`fill`). Fails closed:
 * - no team resource group input ("own-group"): members are refused; Admins may, with `warning`.
 * - inputs not known ("checking", after the caller couldn't read them): members are refused unless `unknownOk`
 *   (demo mode); Admins may, with `warning`.
 * - no allowed group known: members are refused; Admins may, with `warning`.
 */
export function enforceResourceGroup(item, { chosen, inputs, allowed = [], role = 'member', ids = {}, unknownOk = false } = {}) {
  const given = inputs && typeof inputs === 'object' && !Array.isArray(inputs) ? { ...inputs } : {};
  const target = item?.deployTarget === 'own-group' ? 'own-group' : deployTargetOf(item);
  const label = item?.label || item?.name || 'This template';
  const admin = role === 'admin';
  if (target === 'own-group') {
    if (!admin) {
      throw httpError(403, `${label} has no resource group input Workplane can fill (it makes its own group or uses the account's Default group), so only Admins can start it. Workplane deploys only into the resource groups your Admins allow.`);
    }
    return {
      rest: given,
      fill: {},
      adminsOnly: true,
      warning: `${label} has no resource group input Workplane can fill, so it makes its own resource group or uses the account's Default group, outside the groups your team deploys to. Workplane creates it as a draft without its deploy profile: finish in IBM Cloud Projects and deploy it with your own access.`
    };
  }
  if (target === 'checking') {
    if (unknownOk) return { rest: given, fill: {}, ...(allowed.length ? { group: allowed[0] } : {}) };
    if (!admin) throw httpError(503, `Workplane couldn't read ${label}'s inputs from IBM Cloud to check its resource group, so it can't start it for you right now. Try again in a minute, or ask an Admin.`, { expose: true });
    return { rest: given, fill: {}, warning: `Workplane couldn't read ${label}'s inputs from IBM Cloud, so it didn't fill or check its resource group. Check where it puts resources before you deploy it.` };
  }
  if (!allowed.length) {
    if (!admin) throw httpError(503, NO_ALLOWED_GROUPS_MEMBER, { expose: true });
    return { rest: given, fill: {}, warning: NO_ALLOWED_GROUPS_ADMIN };
  }
  const { nameKeys, idKeys, useExistingKey } = resourceGroupInputs(item.variables);
  const usable = fillableGroups(item, allowed, ids);
  const refuse = (value) => httpError(400, `Deploys can only go to ${groupsText(usable)}, set by your Admins. "${String(value).slice(0, 64)}" isn't allowed.`);
  const match = (value) => usable.find((n) => n.toLowerCase() === String(value ?? '').trim().toLowerCase());
  const matchId = (value) => usable.find((n) => ids[n.toLowerCase()] && ids[n.toLowerCase()] === String(value ?? '').trim());
  const hasChoice = chosen !== undefined && chosen !== null && String(chosen).trim() !== '';
  let group = usable[0];
  if (hasChoice) {
    group = match(chosen);
    if (!group) throw refuse(chosen);
  }
  for (const key of [...nameKeys, ...idKeys]) {
    if (!(key in given)) continue;
    const value = given[key];
    delete given[key];
    if (value === undefined || value === null || String(value).trim() === '') continue;
    const m = idKeys.includes(key) ? matchId(value) : match(value);
    if (!m) throw refuse(value);
    if (!hasChoice) group = m;
    else if (m !== group) throw refuse(value);
  }
  if (useExistingKey && useExistingKey in given) {
    const v = given[useExistingKey];
    delete given[useExistingKey];
    if (!(v === true || String(v).toLowerCase() === 'true')) throw httpError(400, `${label} must use an existing resource group: Workplane deploys only into the groups your Admins allow.`);
  }
  const fill = Object.fromEntries([...nameKeys.map((k) => [k, group]), ...idKeys.map((k) => [k, ids[group.toLowerCase()]])]);
  if (useExistingKey) fill[useExistingKey] = true;
  return { rest: given, fill, group };
}

/**
 * Check a configuration's saved inputs before Workplane deploys it for a member (Deploy / Deploy again): every
 * resource group input must name (or carry the ID of) an allowed group, `use_existing_resource_group` must be true,
 * and there must be at least one, so Workplane knows where it deploys. `item` is the team catalog entry the
 * configuration came from, when it's still there (its own resource group keys count too). Throws 403/409 otherwise.
 */
export function checkConfigResourceGroup(inputs, { item = null, allowed = [], ids = {}, label = 'This project' } = {}) {
  if (!allowed.length) throw httpError(503, NO_ALLOWED_GROUPS_MEMBER, { expose: true });
  if (item && deployTargetOf(item) === 'own-group') {
    throw httpError(403, `${label} comes from a template with no resource group input Workplane can fill, so only an Admin can deploy it.`);
  }
  const given = inputs && typeof inputs === 'object' && !Array.isArray(inputs) ? inputs : {};
  const fromItem = item ? resourceGroupInputs(item.variables) : { nameKeys: [], idKeys: [] };
  const nameKeys = new Set([...RESOURCE_GROUP_NAME_KEYS, ...fromItem.nameKeys]);
  const idKeys = new Set([...RESOURCE_GROUP_ID_KEYS, ...fromItem.idKeys]);
  let seen = 0;
  for (const [key, value] of Object.entries(given)) {
    const isName = nameKeys.has(key);
    if (!isName && !idKeys.has(key)) continue;
    const text = String(value ?? '').trim();
    if (!text) continue;
    seen += 1;
    const ok = isName
      ? allowed.some((n) => n.toLowerCase() === text.toLowerCase())
      : allowed.some((n) => ids[n.toLowerCase()] && ids[n.toLowerCase()] === text);
    if (!ok) throw httpError(403, `${label} deploys to a resource group your Admins don't allow now (allowed: ${allowed.join(', ')}). An Admin changes its configuration or deploys it.`);
  }
  if (USE_EXISTING_KEY in given && !(given[USE_EXISTING_KEY] === true || String(given[USE_EXISTING_KEY]).toLowerCase() === 'true')) {
    throw httpError(403, `${label} is set to create its own resource group, so only an Admin can deploy it.`);
  }
  if (!seen) throw httpError(403, `Workplane can't tell which resource group ${label} deploys to (its configuration names none), so only an Admin can deploy it.`);
}
