import { httpError, logError } from '../errors.js';
import { upstreamError } from '../upstream.js';
import { withDeployProfileInputs } from '../deployProfileInputs.js';
import { allowedResourceGroups, mergeResourceGroupVars, resourceGroupIds, withResourceGroupPolicy } from '../resourceGroups.js';
import { classifyOffering, DEPLOYABLE_TYPE, offeringType, versionFlavorLabel } from '../offeringTypes.js';
import { parseCostEstimate } from '../costEstimate.js';
import { SAMPLE_COST_ESTIMATES, SAMPLE_DIAGRAMS } from '../sampleCostEstimates.js';

const CURATED_IBM_ARCHITECTURES = [
  {
    id: 'da-enterprise-vibes',
    catalogId: 'ibm-cloud-curated',
    name: 'enterprise-vibes',
    label: 'Enterprise Vibes Clubhouse',
    category: 'AI & Web Apps',
    description: 'AI-ready static website studio and hosted site on free Code Engine, COS Lite, and watsonx.ai Lite.',
    flavor: 'Quickstart ($0)',
    region: 'us-south',
    costTier: '$0 Lite',
    // Evidence for the cost badge: every service in the Quickstart is on a free plan (see ibm_catalog.json).
    pricing: 'free',
    consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deployable-architectures',
    // No version here: Clubhouse isn't in IBM's public catalog, so the import finds it in the Community catalog and
    // takes the newest version of the chosen flavor from there.
    variations: ['quickstart', 'carbon', 'internal-tools'],
    diagrams: [
      {
        caption: 'Enterprise Vibes Clubhouse Quickstart: what you get',
        url: 'https://raw.githubusercontent.com/bp-brendan/enterprise-vibes/main/reference-architectures/enterprise-vibes-quickstart.svg',
        description: 'A studio to build in, a site people can visit, every version kept, sign-in only you can use and an AI helper. All on free plans.'
      }
    ],
    variables: [
      { key: 'prefix', label: 'Deployment Prefix', default: 'evibes', required: false, hidden: true },
      { key: 'region', label: 'Region', default: 'us-south', required: false, hidden: true }
    ]
  },
  {
    id: 'da-vpc-landing-zone',
    catalogId: 'ibm-cloud-curated',
    name: 'deploy-arch-ibm-slz-vpc',
    label: 'VPC Landing Zone',
    category: 'Infrastructure',
    description: 'Secure multi-zone IBM Cloud VPC with subnets, security groups, and public gateway defaults.',
    flavor: 'Quickstart',
    region: 'us-south',
    costTier: 'Usage-based',
    consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deploy-arch-ibm-slz-vpc',
    variables: [
      { key: 'prefix', label: 'Resource Prefix', default: 'team-vpc', required: true },
      { key: 'region', label: 'Region', default: 'us-south', required: false }
    ]
  },
  {
    id: 'da-roks-quickstart',
    catalogId: 'ibm-cloud-curated',
    name: 'deploy-arch-ibm-slz-ocp',
    label: 'Red Hat OpenShift Landing Zone',
    category: 'Containers',
    description: 'Managed ROKS cluster foundation configured with IAM policies and VPC networking.',
    flavor: 'Quickstart',
    region: 'us-east',
    costTier: 'Paid cluster',
    consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deploy-arch-ibm-slz-ocp',
    variables: [
      { key: 'prefix', label: 'Cluster Prefix', default: 'team-ocp', required: true },
      { key: 'region', label: 'Region', default: 'us-east', required: false }
    ]
  },
  {
    id: 'da-watsonx-starter',
    catalogId: 'ibm-cloud-curated',
    name: 'deploy-arch-ibm-watsonx-ai',
    label: 'watsonx.ai Studio & Runtime',
    category: 'AI & ML',
    description: 'Deploy watsonx.ai Studio, Runtime, and a backed Cloud Object Storage project.',
    flavor: 'Lite / Free',
    region: 'us-south',
    costTier: '$0 Lite',
    consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deploy-arch-ibm-watsonx-ai',
    variables: [
      { key: 'prefix', label: 'Workspace Prefix', default: 'team-wx', required: true },
      { key: 'region', label: 'Region', default: 'us-south', required: false }
    ]
  },
  {
    id: 'da-cloud-logs',
    catalogId: 'ibm-cloud-curated',
    name: 'deploy-arch-ibm-cloud-logs',
    label: 'IBM Cloud Logs & Observability',
    category: 'Observability',
    description: 'Centralized log routing, COS archiving, and Cloud Monitoring agent foundation.',
    flavor: 'Standard',
    region: 'us-south',
    costTier: 'Usage-based',
    consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deploy-arch-ibm-cloud-logs',
    variables: [
      { key: 'prefix', label: 'Observability Prefix', default: 'team-obs', required: true },
      { key: 'region', label: 'Region', default: 'us-south', required: false }
    ]
  },
  {
    id: 'da-secrets-manager',
    catalogId: 'ibm-cloud-curated',
    name: 'deploy-arch-ibm-secrets-manager',
    label: 'Secrets Manager & Key Protect',
    category: 'Security',
    description: 'KMS root key hierarchy paired with Secrets Manager engines and IAM Trusted Profiles.',
    flavor: 'Standard',
    region: 'us-south',
    costTier: 'Usage-based',
    consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deploy-arch-ibm-secrets-manager',
    variables: [
      { key: 'prefix', label: 'Security Prefix', default: 'team-sec', required: true },
      { key: 'region', label: 'Region', default: 'us-south', required: false }
    ]
  },
  {
    id: 'da-powervs-landing-zone',
    catalogId: 'ibm-cloud-curated',
    name: 'deploy-arch-ibm-pvs-inf',
    label: 'PowerVS Infrastructure Landing Zone',
    category: 'Infrastructure',
    description: 'Full-stack IBM Power Virtual Server workspace with Transit Gateway and FalconStor/network automation.',
    flavor: 'Quickstart',
    region: 'us-south',
    costTier: 'Usage-based',
    consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deploy-arch-ibm-pvs-inf',
    variables: [
      { key: 'prefix', label: 'Power Prefix', default: 'team-pvs', required: true },
      { key: 'region', label: 'Region', default: 'us-south', required: false }
    ]
  },
  {
    id: 'da-code-engine-platform',
    catalogId: 'ibm-cloud-curated',
    name: 'deploy-arch-ibm-code-engine',
    label: 'Code Engine Serverless App Platform',
    category: 'Serverless',
    description: 'Serverless Code Engine project wired with private Container Registry and COS state.',
    flavor: 'Quickstart',
    region: 'us-south',
    costTier: 'Free tier available',
    consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deploy-arch-ibm-code-engine',
    variables: [
      { key: 'prefix', label: 'App Prefix', default: 'team-ce', required: true },
      { key: 'region', label: 'Region', default: 'us-south', required: false }
    ]
  }
];

const ARCH_CACHE_MS = 15 * 60 * 1000;
const SEARCH_CACHE_MS = 15 * 60 * 1000;
/**
 * IBM Cloud's public catalog in Catalog Management ("Public Catalog"). The IBM Cloud catalog tab lists the public
 * offerings list's deployable architectures (`product_kind: solution`) that are in this catalog or tagged
 * `ibm_created` (IBM's own, many published through the community registry). Read without a token.
 */
export const PUBLIC_CATALOG_ID = '1082e7d2-5e2f-0a11-a3bc-f88a8e1931fc';
const IBM_CATALOG_MAX = 1000;
const IBM_CATALOG_UNAVAILABLE = "Can't reach the IBM Cloud catalog right now. Try again in a minute.";
export const IBM_CATALOG_FALLBACK_NOTICE = 'Showing a curated list; IBM Cloud catalog search is unavailable right now';
const ESTIMATOR_URL = 'https://cloud.ibm.com/estimator';
const VERIFIED_TAGS = ['ibm_created', 'ibm_verified', 'ibm_certified', 'ibm_badge_verified', 'verified'];

/**
 * IBM Cloud's community registry: the public Catalog Management catalog for `ibm_community` approval type offerings
 * (label "Community registry"). Its offerings list is public, so no token is sent. `digest=true` keeps a page small.
 */
export const COMMUNITY_CATALOG_ID = '7a4d68b4-cf8b-40cd-a3d1-f49aff526eb3';
const COMMUNITY_CACHE_MS = 15 * 60 * 1000;
const COMMUNITY_RETRY_MS = 60 * 1000;
const COMMUNITY_MAX = 500;
const COMMUNITY_UNAVAILABLE = "Can't reach the IBM Cloud community registry right now. Try again in a minute.";
// Demo mode (no IBM Cloud calls): a few real community registry offerings, so the tab isn't empty.
const DEMO_COMMUNITY_OFFERINGS = [
  { id: '63641cec-6093-4b4f-b7b0-98d2f4185cd6-global', name: 'deploy-arch-ibm-account-infra-base', label: 'Cloud automation for account configuration', short_description: 'Creates and configures basic settings for an IBM Cloud account', flavors: ['Resource groups only', 'Resource groups with account settings'] },
  { id: 'c24ae512-8b25-43d7-8fb3-4173c7e94472-global', name: 'roks-rhoai', label: 'OpenShift AI on IBM Cloud', short_description: 'Deploys the Red Hat OpenShift AI add-on into an OpenShift on IBM Cloud cluster with GPU worker nodes.', flavors: ['Basic'] },
  { id: '137000f7-e552-464f-866c-a1b5a3bc8d56-global', name: 'roks-tryit', label: 'Red Hat OpenShift on IBM Cloud Starters', short_description: 'Deploys a Simple Red Hat OpenShift cluster.', flavors: ['Simple'] }
].map((o) => ({ ...o, kinds: [{ versions: o.flavors.map((label) => ({ flavor: { label } })) }] }));

/**
 * The Recommended set in the team catalog picker, resolved at runtime by name or ID (first candidate found
 * wins; an entry with none found is skipped). `categories` are the apps panel's role chips.
 */
export const RECOMMENDED_ARCHITECTURES = [
  { key: 'vpc-landing-zone', candidates: ['deploy-arch-ibm-slz-vpc', 'da-vpc-landing-zone'], categories: ['infra-ops'] },
  { key: 'code-engine', candidates: ['deploy-arch-ibm-code-engine', 'da-code-engine-platform'], categories: ['developer', 'infra-ops'] },
  { key: 'watsonx-ai', candidates: ['deploy-arch-ibm-watsonx-ai-saas', 'deploy-arch-ibm-watsonx-ai', 'da-watsonx-starter'], categories: ['ai-data'] },
  { key: 'secrets-manager', candidates: ['deploy-arch-ibm-secrets-manager', 'da-secrets-manager'], categories: ['security'] },
  { key: 'logs-monitoring', candidates: ['deploy-arch-ibm-observability', 'deploy-arch-ibm-cloud-logs', 'da-cloud-logs'], categories: ['infra-ops'] },
  { key: 'event-notifications', candidates: ['deploy-arch-ibm-event-notifications'], categories: ['developer', 'infra-ops'] },
  { key: 'openshift-vpc', candidates: ['deploy-arch-ibm-ocp-vpc', 'deploy-arch-ibm-slz-ocp', 'da-roks-quickstart'], categories: ['developer', 'infra-ops'] },
  { key: 'scc', candidates: ['deploy-arch-ibm-scc', 'deploy-arch-ibm-security-compliance-center'], categories: ['security'] },
  { key: 'enterprise-vibes', candidates: ['enterprise-vibes', 'da-enterprise-vibes'], categories: ['developer', 'ai-data'] }
];

function lowerTags(entry) {
  return (Array.isArray(entry?.tags) ? entry.tags : []).map((t) => String(t || '').trim().toLowerCase());
}

/**
 * The cost badge. "$0 on free plans" only with evidence: a `free` or `lite` pricing type, or a `free` or
 * `lite` catalog tag. Anything else has no label here: withCostTags adds "Cost: see estimate" when the version the tile
 * stands for publishes one. The link goes to the offering's estimate or the
 * IBM Cloud cost estimator.
 */
export function costBadge(entry) {
  const pricing = String(entry?.pricing || entry?.metadata?.pricing?.type || entry?.pricing_type || '').trim().toLowerCase();
  const tags = lowerTags(entry);
  const free = ['free', 'lite'].includes(pricing) || tags.includes('free') || tags.includes('lite');
  const estimate = [entry?.estimateUrl, entry?.metadata?.pricing?.url].find((u) => typeof u === 'string' && /^https:\/\//i.test(u));
  return free ? { free: true, label: '$0 on free plans' } : { free: false, label: '', url: estimate || ESTIMATOR_URL };
}

/** True when the catalog marks the offering as IBM's: provider IBM, or a verified badge or tag. */
export function isIbmVerified(entry) {
  const provider = String(entry?.provider?.name || entry?.provider || '').trim();
  if (/^IBM\b/i.test(provider)) return true;
  if (lowerTags(entry).some((t) => VERIFIED_TAGS.includes(t))) return true;
  const badges = Array.isArray(entry?.badges) ? entry.badges : [];
  return badges.some((b) => /verified|ibm/i.test(String(b?.label || b?.id || b || '')));
}

/** True when an item costs nothing on free plans: a free cost badge, a free or lite tag or pricing, or a $0 cost tier. */
export function isFreeItem(item) {
  if (item?.cost && typeof item.cost === 'object') return item.cost.free === true;
  return costBadge(item).free || /^(free|lite|\$0)/i.test(String(item?.costTier || '').trim());
}

/** Free items first, then the rest, each group keeping its order (a stable sort). */
export function freeFirst(items) {
  const list = Array.isArray(items) ? items : [];
  return [...list.filter(isFreeItem), ...list.filter((i) => !isFreeItem(i))];
}

/* ---------- One click: flavors that deploy with zero user inputs ---------- */

// IBM deployable architectures mark an input with no value as "__NOT_SET__".
const UNSET_VALUES = new Set(['', '__not_set__']);

function hasDefault(value) {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return !UNSET_VALUES.has(value.trim().toLowerCase());
  return true;
}

/** True when every required input in a configuration list has a default or prefilled value (same model as the form). */
function inputsPrefilled(list) {
  return list.map((i) => normalizeCatalogInput(i)).every((i) => !i || !i.required || i.hasDefault);
}

/* ---------- Catalog inputs: one normalized model for the Start a project form, One click and project creation ---------- */

export const MAX_CATALOG_INPUTS = 200;
export const MAX_DEFAULT_BYTES = 8192;

export function isSensitiveInput(v) {
  return v?.sensitive === true || v?.secure === true || /password|secure/i.test(String(v?.type || ''));
}
function isReadOnlyInput(v) {
  const cc = v?.custom_config || {};
  return v?.readOnly === true || v?.read_only === true || v?.readonly === true || cc.readonly === true || cc.read_only === true || cc.config_constraints?.readonly === true;
}
/** How the form shows an input: secret, boolean, number, select, json (arrays and objects) or string. */
function inputKind(type, options, def) {
  if (options.length) return 'select';
  const t = String(type || '').toLowerCase();
  if (/bool/.test(t) || (!t && typeof def === 'boolean')) return 'boolean';
  if (/^(int|integer|float|number|double)$/.test(t) || (!t && typeof def === 'number')) return 'number';
  if (/^(array|object|list|map|set|tuple)/.test(t) || (!t && def !== null && typeof def === 'object')) return 'json';
  return 'string';
}

/**
 * One catalog input (a Catalog Management or ibm_catalog.json `configuration` entry, or an already normalized one):
 * key, label, description, type, kind, required, hidden, readOnly, sensitive, options and the default.
 * - Sensitive inputs (password or secure types) never carry a value: `hasDefault` says whether the catalog has one.
 * - Defaults keep their type and full value up to MAX_DEFAULT_BYTES; a larger one is left out and flagged
 *   (`defaultTooLarge`), so the form doesn't offer it and the catalog's own default applies.
 */
export function normalizeCatalogInput(v) {
  const key = String(v?.key || v?.name || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (!key) return null;
  const sensitive = isSensitiveInput(v);
  const rawOptions = Array.isArray(v?.options) ? v.options : Array.isArray(v?.custom_config?.config_constraints?.options) ? v.custom_config.config_constraints.options : [];
  const options = rawOptions
    .map((o) => (o && typeof o === 'object' ? { label: String(o.displayname ?? o.label ?? o.value ?? '').slice(0, 80), value: o.value } : { label: String(o).slice(0, 80), value: o }))
    .filter((o) => o.value !== undefined && o.value !== null && typeof o.value !== 'object')
    .slice(0, 100);
  const raw = v?.default_value ?? v?.default ?? v?.value;
  const has = v?.hasDefault === true || hasDefault(raw);
  const type = String(v?.type || '').trim().toLowerCase().slice(0, 40);
  const out = {
    key,
    label: String(v?.display_name || v?.label || key).trim().slice(0, 80),
    ...(String(v?.description || '').trim() ? { description: String(v.description).trim().slice(0, 400) } : {}),
    ...(type ? { type } : {}),
    kind: sensitive ? 'secret' : inputKind(type, options, raw),
    required: Boolean(v?.required),
    hidden: Boolean(v?.hidden),
    ...(isReadOnlyInput(v) ? { readOnly: true } : {}),
    ...(sensitive ? { sensitive: true } : {}),
    ...(options.length ? { options } : {}),
    // Catalog Management marks resource group pickers with custom_config.type "resource_group".
    ...(v?.resourceGroup === true || String(v?.custom_config?.type || '').toLowerCase() === 'resource_group' ? { resourceGroup: true } : {}),
    // …and say whether the picker passes the group's name (rg_name, the default) or its ID (rg_id).
    ...(v?.resourceGroupIdentifier === 'rg_id' || String(v?.custom_config?.config_constraints?.identifier || '').toLowerCase() === 'rg_id' ? { resourceGroupIdentifier: 'rg_id' } : {}),
    hasDefault: has
  };
  if (sensitive) return out;
  if (!has) return { ...out, default: '' };
  const size = Buffer.byteLength(typeof raw === 'string' ? raw : JSON.stringify(raw) || '', 'utf8');
  if (size > MAX_DEFAULT_BYTES || v?.defaultTooLarge === true) return { ...out, defaultTooLarge: true };
  return { ...out, default: raw };
}

/** Same JSON for two input values ("3" and 3, "true" and true count as the same). */
function sameInputValue(a, b, kind) {
  if (kind === 'json') {
    const norm = (x) => { try { return JSON.stringify(typeof x === 'string' ? JSON.parse(x) : x); } catch { return String(x); } };
    return norm(a) === norm(b);
  }
  return String(a ?? '').trim() === String(b ?? '').trim();
}

/**
 * The inputs to send to IBM Cloud Projects for a new config: only the ones the person changed from the catalog's
 * default, so Catalog Management defaults stay authoritative. Values are checked and typed (number, boolean, JSON);
 * read-only inputs can't be changed (400); sensitive values pass through only when set, and are never echoed.
 * Inputs the template doesn't define are dropped.
 */
export function inputsToSend(variables, submitted) {
  const given = submitted && typeof submitted === 'object' && !Array.isArray(submitted) ? submitted : {};
  const out = {};
  for (const v of (Array.isArray(variables) ? variables : []).map(normalizeCatalogInput).filter(Boolean)) {
    if (!(v.key in given)) continue;
    const value = given[v.key];
    if (value === undefined || value === null) continue;
    if (v.sensitive) {
      if (String(value) !== '') out[v.key] = String(value);
      continue;
    }
    if (v.defaultTooLarge) continue;
    if (v.hasDefault ? sameInputValue(value, v.default, v.kind) : String(value).trim() === '') continue;
    const label = v.label || v.key;
    if (v.readOnly) throw httpError(400, `${label} is set by your catalog and can't be changed.`);
    if (v.kind === 'number') {
      const n = Number(value);
      if (String(value).trim() === '' || !Number.isFinite(n)) throw httpError(400, `${label} must be a number.`);
      out[v.key] = n;
    } else if (v.kind === 'boolean') {
      out[v.key] = value === true || String(value).toLowerCase() === 'true';
    } else if (v.kind === 'json') {
      try {
        out[v.key] = typeof value === 'string' ? JSON.parse(value) : value;
      } catch {
        throw httpError(400, `${label} must be valid JSON.`);
      }
    } else if (v.kind === 'select') {
      const opt = v.options.find((o) => String(o.value) === String(value));
      if (!opt) throw httpError(400, `${label} must be one of: ${v.options.map((o) => o.label).join(', ')}.`);
      out[v.key] = opt.value;
    } else {
      out[v.key] = String(value);
    }
  }
  return out;
}

/**
 * The flavors of an offering that deploy with zero user inputs: every required input in the flavor's configuration
 * has a default or prefilled value. Reads a Catalog Management offering (`kinds[].versions[].configuration`), an
 * ibm_catalog.json product (`flavors[].configuration`) or a curated entry (`variables`). Empty when there's no
 * configuration to go on, so "One click" is only ever shown with evidence.
 */
export function oneClickFlavors(holder) {
  const out = [];
  const versions = (Array.isArray(holder?.kinds) ? holder.kinds : []).flatMap((k) => (Array.isArray(k?.versions) ? k.versions : []));
  for (const v of versions) {
    if (Array.isArray(v?.configuration) && v.configuration.length && inputsPrefilled(v.configuration)) {
      out.push(String(v.flavor?.label || v.flavor?.name || holder.flavor || 'Default'));
    }
  }
  const flavors = Array.isArray(holder?.flavors) ? holder.flavors.filter((f) => f && typeof f === 'object') : [];
  for (const f of flavors) {
    if (Array.isArray(f.configuration) && f.configuration.length && inputsPrefilled(f.configuration)) out.push(String(f.label || f.name || 'Default'));
  }
  if (!versions.length && !flavors.length && Array.isArray(holder?.variables) && holder.variables.length && inputsPrefilled(holder.variables)) {
    out.push(String(holder.flavor || 'Default'));
  }
  return [...new Set(out)].slice(0, 10);
}

/** An item with its One click flag, from the catalog data in `holder` (the item itself by default). */
export function withOneClick(item, holder = item) {
  const flavors = oneClickFlavors(holder);
  return { ...item, oneClick: flavors.length > 0, oneClickFlavors: flavors };
}

function cleanQuery(raw) {
  return String(raw || '').replace(/[^\w\s.-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

/** Catalog text as plain text (publishers write <b> and <br> in captions and descriptions), at most `max` long. */
function plainText(v, max) {
  const t = String(v || '').slice(0, 8000).replace(/<\/?[a-z][^<>]{0,200}>/gi, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+([.,;:])/g, '$1').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).replace(/\s+\S*$/, '')}…` : t;
}

/** Diagrams (URL, caption, description) from a Catalog Management version or an ibm_catalog.json flavor: 3, or `max`. */
export function diagramsFrom(holder, max = 3) {
  const list = holder?.solution_info?.architecture?.diagrams || holder?.solution_info?.architecture_diagrams || holder?.architecture?.diagrams || [];
  return (Array.isArray(list) ? list : [])
    .map((d) => ({
      url: String(d?.diagram?.url || d?.diagram?.url_proxy?.url || d?.url || '').trim(),
      caption: plainText(d?.diagram?.caption || d?.caption, 200),
      description: plainText(d?.description, 400)
    }))
    .filter((d) => /^https:\/\//i.test(d.url))
    .slice(0, max);
}

/** Map Catalog Management / ibm_catalog.json configuration entries into normalized input variables. */
export function normalizeCatalogConfigVars(cfg) {
  const list = Array.isArray(cfg) ? cfg : [];
  return list.map(normalizeCatalogInput).filter(Boolean).slice(0, MAX_CATALOG_INPUTS);
}

/** Name, latest version, variations and diagrams of a Catalog Management offering. */
export function architectureFromOffering(o) {
  const versions = (o?.kinds || []).flatMap((k) => k?.versions || []);
  const latest = versions[versions.length - 1] || null;
  const variations = [...new Set(versions.map((v) => v?.flavor?.label || v?.flavor?.name).filter(Boolean))];
  const diagrams = latest ? diagramsFrom(latest) : [];
  const cfgVars = normalizeCatalogConfigVars(latest?.configuration);
  const variables = cfgVars.length ? cfgVars : undefined;
  return {
    name: o?.label || o?.name || '',
    version: latest?.version || '',
    variations,
    diagrams,
    ...(variables ? { variables } : {})
  };
}

/** Diagrams for each product and flavor in an ibm_catalog.json (repo-sourced offerings). */
export function architectureFromIbmCatalogJson(json, productName = '') {
  const products = Array.isArray(json?.products) ? json.products : [];
  const product = products.find((p) => p?.name === productName) || products[0];
  if (!product) return null;
  const flavors = Array.isArray(product.flavors) ? product.flavors : [];
  const cfgVars = normalizeCatalogConfigVars(flavors[0]?.configuration);
  const variables = cfgVars.length ? cfgVars : undefined;
  return {
    name: product.label || product.name,
    variations: flavors.map((f) => f.label || f.name).filter(Boolean),
    diagrams: flavors.flatMap((f) => diagramsFrom(f)).slice(0, 3),
    ...(variables ? { variables } : {}),
    oneClickFlavors: oneClickFlavors(product)
  };
}

/**
 * Where a team catalog item came from: `community` (added from the community registry), `ibm` (added from the
 * IBM Cloud catalog) or `custom` (the team's own Private Catalog or repo offerings).
 */
export function catalogSource(item, savedTeamDAs = []) {
  if (item?.source === 'community' || item?.catalogId === COMMUNITY_CATALOG_ID) return 'community';
  const key = (d) => String(d?.id || d?.name || '').toLowerCase();
  return savedTeamDAs.some((d) => key(d) === key(item)) ? 'ibm' : 'custom';
}

/* ---------- Team catalog import (a private copy of an IBM Cloud or community offering) ---------- */

/** Compare two version strings ("v1.2.3", "1.10.0-rc.1"): negative, 0 or positive. Pre-releases sort before releases. */
export function compareVersions(a, b) {
  const parse = (v) => {
    const [core, pre = ''] = String(v || '').trim().replace(/^v/i, '').split('-', 2);
    return { nums: core.split('.').map((n) => Number.parseInt(n, 10) || 0), pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length, 3); i += 1) {
    const d = (x.nums[i] || 0) - (y.nums[i] || 0);
    if (d) return d;
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

/** Every live (not deprecated) version of a Catalog Management offering. */
export function offeringVersions(offering) {
  return (Array.isArray(offering?.kinds) ? offering.kinds : [])
    .flatMap((k) => (Array.isArray(k?.versions) ? k.versions : []))
    .filter((v) => v && v.version && v.deprecated !== true);
}

/** The newest version string an offering has (of one flavor when given), or ''. */
export function latestVersionOf(offering, flavor = '') {
  return offeringVersions(offering).filter((v) => !flavor || flavorMatches(v, flavor)).map((v) => String(v.version)).sort(compareVersions).pop() || '';
}

/** A version that's ready to deploy: consumable or validated, and not deprecated. */
export function isReadyVersion(v) {
  return v?.deprecated !== true && ['consumable', 'validated'].includes(String(v?.state?.current || '').toLowerCase());
}

/** True when a version's own catalog record proves it passed validation there: its result, or a state that needs one. */
export function isValidatedVersion(v) {
  const result = String(v?.validation?.state || '').toLowerCase();
  if (result) return result === 'valid';
  return Boolean(v?.validation?.validated) || ['validated', 'consumable'].includes(String(v?.state?.current || '').toLowerCase());
}

/**
 * True when the record shows the validation happened in this catalog: it finished after the version was put here. IBM
 * doesn't say whether an import copies the source's validation record, so one without that proof claims nothing.
 */
export function validatedHere(v) {
  const done = Date.parse(v?.validation?.validated || '');
  const added = Date.parse(v?.created || '');
  return isValidatedVersion(v) && done > added;
}

/**
 * A version's est_deploy_time in ms, or 0. It's in nanoseconds in the version's `metadata`: the API reference doesn't
 * list that object's fields, and IBM's Terraform provider (ibm_cm_version) calls it "the estimated time validation
 * takes". Values outside 10 seconds to a day are ignored.
 */
export function estDeployMs(v) {
  const ms = Number(v?.metadata?.est_deploy_time) / 1e6;
  return ms >= 10_000 && ms <= 86_400_000 ? Math.round(ms) : 0;
}

/** What the publisher's record says about a version, kept with the team's copy of it. */
export function publisherFacts(v) {
  return { validated: isValidatedVersion(v), ...(estDeployMs(v) ? { estimateMs: estDeployMs(v) } : {}) };
}

/** The offering with only its ready versions (for the Community catalog: no drafts). */
export function readyVersionsOnly(offering) {
  if (!offering) return offering;
  return { ...offering, kinds: (Array.isArray(offering.kinds) ? offering.kinds : []).map((k) => ({ ...k, versions: (Array.isArray(k?.versions) ? k.versions : []).filter(isReadyVersion) })) };
}

/** True for one of our curated templates, by its offering name. */
export function isCuratedArchitecture(entry) {
  const name = String(entry?.name || '').trim().toLowerCase();
  return CURATED_IBM_ARCHITECTURES.some((c) => c.name.toLowerCase() === name);
}

/**
 * True when an entry's offering is looked up by name on import, so catalog and offering IDs aren't kept in the repo: a
 * curated template that came from the Community catalog (its ID means nothing in IBM's public catalog).
 */
export function isFoundByName(entry, catalogId) {
  return isCuratedArchitecture(entry) && !/^(ibm|cr)-/.test(String(entry?.id || '')) && String(catalogId || '') !== PUBLIC_CATALOG_ID;
}

/**
 * The newest version of each flavor, by flavor name, in the order the flavors first appear. Catalog Management doesn't
 * list versions in order, and a flavor may have had other labels over time: its newest version says what it's called.
 */
export function newestPerFlavor(versions) {
  const out = new Map();
  for (const v of Array.isArray(versions) ? versions : []) {
    const key = String(v?.flavor?.name || v?.flavor?.label || '').trim().toLowerCase();
    const best = out.get(key);
    if (!best || compareVersions(v?.version, best.version) > 0) out.set(key, v);
  }
  return [...out.values()];
}

/** True when a Catalog Management version is the named flavor (by name or label, case ignored). */
export function flavorMatches(version, flavor) {
  const want = String(flavor || '').trim().toLowerCase();
  if (!want) return true;
  return [version?.flavor?.name, version?.flavor?.label].some((f) => f && String(f).trim().toLowerCase() === want);
}

// "Best for" lines for our own products' flavors; anything else derives one from the flavor's catalog description.
const BEST_FOR = {
  quickstart: 'Best for: trying it out on free plans',
  'sso-cbr': 'Best for: teams that need SSO and network guardrails',
  demo: 'Best for: demos and trials',
  carbon: 'Best for: sites built with the Carbon Design System',
  'internal-tools': 'Best for: internal tools your colleagues sign in to',
  standard: 'Best for: most teams',
  full: 'Best for: teams that want every setting under their control',
  'fully-configurable': 'Best for: teams that want every setting under their control'
};

/** A short "Best for: …" line (at most ~70 characters) for a variation, from its catalog description or a curated map. */
export function bestForLine(name, description = '') {
  const slug = variationSlug(name);
  const desc = String(description || '').replace(/\s+/g, ' ').trim();
  if (desc) {
    const m = desc.match(/\b(?:best|ideal|suited|recommended|designed)\s+for\s+([^.;]+)/i);
    let text = (m ? m[1] : desc.split(/(?<=[.;])\s/)[0]).replace(/[.;:]+$/, '').trim();
    if (text) {
      if (text.length > 60) text = `${text.slice(0, 59).replace(/\s+\S*$/, '')}…`;
      return m ? `Best for: ${text}` : text;
    }
  }
  if (BEST_FOR[slug]) return BEST_FOR[slug];
  return /quick|basic|starter|lite|free/.test(slug) ? BEST_FOR.quickstart : /full|config|advanced|standard/.test(slug) ? BEST_FOR.full : '';
}

/** A variation's slug for entry IDs ("Fully configurable" → "fully-configurable"). */
export const variationSlug = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

/**
 * The flavors a team catalog entry covers: one variation for entries added one at a time, or every imported
 * flavor for multi-flavor entries added before that (kept as they were).
 */
export function entryFlavors(entry) {
  if (entry?.variation?.name) return [entry.variation.name, entry.variation.label].filter(Boolean);
  const imported = (Array.isArray(entry?.privateVersions) ? entry.privateVersions : []).flatMap((v) => [v.flavor, v.label]).filter(Boolean);
  return imported.length ? imported : [entry?.flavor].filter(Boolean);
}

/**
 * Where a team catalog item was imported from: the public offering in the IBM Cloud catalog or the community
 * registry (catalog ID and offering ID), worked out from the saved upstream, the item ID (`ibm-<id>`, `cr-<id>`) or
 * its catalog link. Null for the team's own offerings.
 */
export function upstreamOf(item) {
  if (item?.upstream?.offeringId && item.upstream.catalogId) return item.upstream;
  const id = String(item?.id || '');
  const m = id.match(/^(ibm|cr)-([A-Za-z0-9._-]+)$/);
  const community = item?.source === 'community' || id.startsWith('cr-');
  const fromUrl = String(item?.consoleUrl || '').match(/\/catalog\/([0-9a-f-]{20,})\/architecture\//i);
  if (!m && !item?.offeringId) return null;
  return {
    catalogId: fromUrl ? fromUrl[1] : community ? COMMUNITY_CATALOG_ID : PUBLIC_CATALOG_ID,
    offeringId: item?.offeringId || m[2],
    source: community ? 'community' : 'ibm'
  };
}

/** Why a team catalog entry with no imported version can't be deployed, by import state. */
const NO_VERSION_REASONS = {
  importing: "It's still being added to the team catalog.",
  failed: "Its import into the team catalog didn't finish.",
  shell: "Its import into the team catalog isn't finished. An Admin chooses Finish import."
};

/** The one input an entry gets before its import ("prefix", default "team"): a placeholder, not the template's inputs. */
export function isPlaceholderVars(vars) {
  const list = Array.isArray(vars) ? vars : [];
  return list.length === 1 && list[0]?.key === 'prefix' && String(list[0]?.default ?? '') === 'team';
}

/** Same input keys, in any order. */
function sameKeys(a, b) {
  const ka = (Array.isArray(a) ? a : []).map((v) => v?.key).sort().join('|');
  const kb = (Array.isArray(b) ? b : []).map((v) => v?.key).sort().join('|');
  return ka === kb;
}

const TEAM_INPUT_LIMIT = 100;

/** Clean an Admin's per-template team settings: input defaults, hidden and locked inputs, a note and One click. */
export function sanitizeTeamSettings(raw, variables = []) {
  const t = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const known = new Map((Array.isArray(variables) ? variables : []).filter((v) => v?.key).map((v) => [v.key, v]));
  const keyOk = (k) => /^[a-zA-Z0-9_-]{1,64}$/.test(k) && (!known.size || known.has(k));
  const defaults = {};
  for (const [k, v] of Object.entries(t.defaults && typeof t.defaults === 'object' ? t.defaults : {}).slice(0, TEAM_INPUT_LIMIT)) {
    if (!keyOk(k) || known.get(k)?.sensitive) continue;
    if (v === null || v === undefined) continue;
    const value = typeof v === 'object' ? v : typeof v === 'string' ? v.slice(0, 2000) : v;
    if (Buffer.byteLength(JSON.stringify(value) || '', 'utf8') > MAX_DEFAULT_BYTES) continue;
    defaults[k] = value;
  }
  const keys = (list) => [...new Set((Array.isArray(list) ? list : []).map((k) => String(k)).filter(keyOk))].slice(0, TEAM_INPUT_LIMIT);
  const out = { defaults, hidden: keys(t.hidden), locked: keys(t.locked) };
  const note = String(t.note || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, 500);
  if (note) out.note = note;
  if (typeof t.oneClick === 'boolean') out.oneClick = t.oneClick;
  return out;
}

export function hasTeamSettings(team) {
  return Boolean(team && (Object.keys(team.defaults || {}).length || team.hidden?.length || team.locked?.length || team.note || typeof team.oneClick === 'boolean'));
}

/**
 * A team catalog item as members see it: the Admin's input defaults replace the catalog's (the original stays in
 * `catalogDefault`), hidden inputs are hidden, locked ones read-only, plus the team note, One click choice and the
 * "From IBM Cloud catalog" source line.
 */
export function withTeamSettings(item) {
  const team = item?.team;
  const up = upstreamOf(item);
  const sourceInfo = up
    ? {
        kind: up.source === 'community' ? 'community' : 'ibm',
        offering: String(item.upstream?.label || item.label || item.name || ''),
        version: String(item.version || ''),
        url: String(item.upstream?.url || item.consoleUrl || '')
      }
    : null;
  const base = sourceInfo ? { ...item, sourceInfo } : { ...item };
  if (base.sync?.original) base.sync = (({ original: _o, ...rest }) => rest)(base.sync);
  if (!hasTeamSettings(team)) return base;
  const hidden = new Set(team.hidden || []);
  const locked = new Set(team.locked || []);
  const defaults = team.defaults || {};
  const variables = (Array.isArray(item.variables) ? item.variables : []).map((v) => {
    const out = { ...v };
    if (!v.sensitive && Object.prototype.hasOwnProperty.call(defaults, v.key)) {
      out.catalogDefault = v.default ?? '';
      out.default = defaults[v.key];
      out.hasDefault = true;
      out.teamDefault = true;
      delete out.defaultTooLarge;
    }
    if (hidden.has(v.key)) out.hidden = true;
    if (locked.has(v.key)) {
      out.readOnly = true;
      out.teamLocked = true;
    }
    return out;
  });
  const result = { ...base, variables, ...(team.note ? { teamNote: team.note } : {}) };
  if (team.oneClick === false) Object.assign(result, { oneClick: false, oneClickFlavors: [] });
  else if (team.oneClick === true) {
    const ready = variables.every((v) => !v.required || v.hasDefault);
    if (ready) Object.assign(result, { oneClick: true, oneClickFlavors: item.oneClickFlavors?.length ? item.oneClickFlavors : [item.flavor].filter(Boolean) });
  }
  return result;
}

/** The Admin's input defaults to send with a new project, so they apply even before the private catalog has them. */
export function teamDefaultsToSend(item) {
  const defaults = item?.team?.defaults || {};
  const out = {};
  for (const v of Array.isArray(item?.variables) ? item.variables : []) {
    if (!v?.key || v.sensitive || !Object.prototype.hasOwnProperty.call(defaults, v.key)) continue;
    out[v.key] = defaults[v.key];
  }
  return out;
}

export function createCatalogService(config, { iamClient, fetchImpl = globalThis.fetch } = {}) {
  function getTeamCatalogUrl() {
    return config.teamCatalogId
      ? `https://cloud.ibm.com/catalog#private_catalog?catalogId=${encodeURIComponent(config.teamCatalogId)}`
      : 'https://cloud.ibm.com/content-mgmt/catalogs';
  }

  const archCache = new Map();

  function curatedFor(key) {
    const k = String(key || '').toLowerCase();
    return CURATED_IBM_ARCHITECTURES.find((c) => c.id.toLowerCase() === k || c.name.toLowerCase() === k) || null;
  }

  /** A curated entry with its badges (IBM's own deploy-arch-ibm-* architectures are IBM-provided). */
  function withBadges(item) {
    const provider = item.provider || (String(item.name || '').startsWith('deploy-arch-ibm-') ? 'IBM' : '');
    const out = { ...item, provider };
    return withOneClick({ ...out, cost: costBadge(out), verified: isIbmVerified(out) });
  }

  function curatedArchitecture(c) {
    return c ? { name: c.label, version: c.version || '', variations: c.variations || [], diagrams: c.diagrams || [], catalogUrl: c.consoleUrl } : null;
  }

  /**
   * The deployable architecture behind a project configuration's `locator_id` (`<catalog>.<version>`)
   * or an offering ID: name, version, variations and diagrams. Cached 15 minutes; null when unknown.
   */
  async function getArchitecture(locatorId) {
    const key = String(locatorId || '').trim();
    if (!key) return null;
    const hit = archCache.get(key);
    if (hit && Date.now() - hit.at < ARCH_CACHE_MS) return hit.value;
    let value = null;
    const [catalogPart, ...rest] = key.split('.');
    const curated = curatedFor(rest.join('.')) || curatedFor(key);
    if (curated) {
      value = curatedArchitecture(curated);
    } else if (!config.demoMode && iamClient?.isConfigured?.()) {
      try {
        const token = await iamClient.getAccessToken();
        const res = await fetchImpl(`${config.catalogApiUrl}/api/v1-beta/versions/${encodeURIComponent(key)}`, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
        });
        if (res.ok) {
          const offering = await res.json();
          value = {
            ...architectureFromOffering(offering),
            catalogUrl: `https://cloud.ibm.com/catalog/${encodeURIComponent(catalogPart)}/architecture/${encodeURIComponent(offering?.name || '')}`
          };
        }
      } catch (err) {
        logError('Architecture lookup failed', err);
      }
    }
    archCache.set(key, { at: Date.now(), value });
    return value;
  }

  /** Projects with each configuration's deployable architecture (name, version, diagrams) resolved. */
  async function resolveProjectArchitectures(projects = []) {
    const out = [];
    for (const p of projects) {
      const archs = Array.isArray(p.architectures) ? p.architectures : [];
      if (!archs.length) {
        out.push(p);
        continue;
      }
      const resolved = [];
      for (const a of archs.slice(0, 10)) {
        const da = await getArchitecture(a.locatorId).catch(() => null);
        resolved.push(da ? { ...a, da } : a);
      }
      out.push({ ...p, architectures: resolved });
    }
    return out;
  }

  const PRIVATE_CATALOG_UNAVAILABLE = "Can't reach your team catalog in IBM Cloud right now.";
  let lastPrivateError = null;

  // Each live tile's full offering, for saved entries' One click data, and each version's type by locator.
  const liveSource = new WeakMap();
  let liveVersions = new Map();
  // The team catalog's offerings as last listed, by ID: each version's own record (validation, metadata).
  let liveRaw = new Map();

  /**
   * The private catalog's offerings as tiles. Only a Terraform deployable architecture with a ready version is
   * deployable (src/offeringTypes.js); its version, inputs, diagrams and locator all come from the newest ready
   * version of one flavor: `flavor` when the offering has it, else the first one click one, else the first.
   */
  async function listLivePrivateOfferings({ flavor = '', imported = [] } = {}) {
    lastPrivateError = null;
    if (config.demoMode || !config.teamCatalogId) return [];
    if (!iamClient?.isConfigured()) {
      lastPrivateError = PRIVATE_CATALOG_UNAVAILABLE;
      return [];
    }
    const teamCatalogUrl = getTeamCatalogUrl();
    try {
      const token = await iamClient.getAccessToken();
      const res = await fetchImpl(
        `${config.catalogApiUrl}/api/v1-beta/catalogs/${encodeURIComponent(config.teamCatalogId)}/offerings`,
        { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } }
      );
      if (!res.ok) {
        lastPrivateError = PRIVATE_CATALOG_UNAVAILABLE;
        return [];
      }
      const data = await res.json();
      const list = Array.isArray(data?.resources) ? data.resources : [];
      const statuses = new Map();
      liveRaw = new Map(list.map((o) => [String(o.id), o]));
      const items = list.map((o) => {
        const kind = classifyOffering(o, { imported });
        for (const [locator, st] of kind.statuses) statuses.set(locator, st);
        // A locator that names only the offering: refused when none of its versions is a deployable type.
        statuses.set(`${config.teamCatalogId}.${o.id}`, { deployableType: [...kind.statuses.values()].some((s) => s.deployableType), label: kind.label, known: kind.type !== 'unknown' });
        const oneClick = oneClickFlavors({ kinds: [{ versions: kind.versions }] });
        const chosen = (flavor && kind.versions.find((v) => flavorMatches(v, flavor))) || kind.versions.find((v) => oneClick.includes(versionFlavorLabel(v))) || kind.versions[0] || null;
        const arch = architectureFromOffering({ ...o, kinds: [{ versions: chosen ? [chosen] : [] }] });
        const item = {
          id: o.id,
          privateOfferingId: o.id,
          catalogId: config.teamCatalogId,
          name: o.name,
          label: o.label || o.name,
          category: 'Team Private Catalog',
          description: o.short_description || 'Private team catalog offering',
          flavor: chosen ? versionFlavorLabel(chosen) : '',
          region: config.region,
          consoleUrl: teamCatalogUrl,
          liveOffering: true,
          productType: kind.type,
          productTypeLabel: kind.label,
          deployable: kind.deployable,
          ...(kind.reason ? { deployReason: kind.reason } : {}),
          version: arch.version,
          variations: kind.versions.filter((v) => v.flavor?.label || v.flavor?.name).map(versionFlavorLabel),
          ...(kind.notReady.length ? { flavorsNotReady: kind.notReady.slice(0, 10) } : {}),
          // The version each flavor deploys, the chosen one first.
          privateVersions: [chosen, ...kind.versions.filter((v) => v !== chosen)].filter(Boolean).map((v) => ({ flavor: String(v.flavor?.name || ''), label: versionFlavorLabel(v), version: String(v.version), locator: v.version_locator })),
          diagrams: arch.diagrams,
          variables: arch.variables || (kind.deployable ? [{ key: 'prefix', label: 'Prefix', default: 'team', required: false }] : []),
          // A placeholder input until the version's configuration is readable: its resource group is checked at start.
          ...(arch.variables || !kind.deployable ? {} : { inputsKnown: false }),
          tags: (Array.isArray(o.tags) ? o.tags : []).map((t) => String(t || '').trim().toLowerCase()).filter(Boolean).slice(0, 30),
          oneClick: oneClick.length > 0,
          oneClickFlavors: oneClick
        };
        liveSource.set(item, o);
        return item;
      });
      liveVersions = statuses;
      return items;
    } catch (err) {
      logError('Private catalog lookup failed', err);
      lastPrivateError = PRIVATE_CATALOG_UNAVAILABLE;
      return [];
    }
  }

  /** The versions of a live offering that a saved entry imported (all of them when none is recorded). */
  function importedPart(offering, entry) {
    const mine = new Set((entry.privateVersions || []).map((v) => v.locator));
    const versions = (offering?.kinds || []).flatMap((k) => k?.versions || []).filter((v) => mine.has(v?.version_locator));
    return versions.length ? { kinds: [{ versions }] } : offering;
  }

  /**
   * The type of a version in the private catalog (or of an offering, by `<catalog>.<offering>`), from the last time
   * it was listed: `{ deployableType, label, known }`, or null when it isn't there.
   */
  function privateVersionType(locator) {
    return liveVersions.get(String(locator || '')) || null;
  }

  /**
   * What's known about each version a team catalog item can deploy, by locator: `validated` ('account': the team
   * catalog's record shows it was validated there; 'publisher': the record Workplane copied it from; 'no'; or left out
   * when there's no record to go by, or it doesn't say where the validation happened) and the publisher's `estimateMs`.
   */
  function withVersionFacts(item) {
    // Demo entries have no catalog record; sample facts so the confirm reads as it would.
    if (config.demoMode && !item.privateVersions?.length && item.importState !== 'importing') return { ...item, privateVersions: [{ flavor: String(item.flavor || ''), label: String(item.flavor || ''), locator: `demo.${String(item.id || item.name).replace(/[^\w.-]/g, '-')}`, validated: 'publisher', estimateMs: 6 * 60_000 }] };
    if (!item.privateVersions?.length) return item;
    const own = new Map([...liveRaw.values()].flatMap((o) => (o?.kinds || []).flatMap((k) => k?.versions || [])).map((v) => [v?.version_locator, v]));
    return {
      ...item,
      privateVersions: item.privateVersions.map((pv) => {
        const { publisher, ...rest } = pv;
        const v = own.get(pv.locator);
        const validated = v && validatedHere(v) ? 'account' : publisher?.validated ? 'publisher' : !(v && isValidatedVersion(v)) && (publisher || (v && !upstreamOf(item))) ? 'no' : '';
        const estimateMs = publisher?.estimateMs || estDeployMs(v);
        return { ...rest, ...(validated ? { validated } : {}), ...(estimateMs ? { estimateMs } : {}) };
      })
    };
  }

  function markInTeam(items, consoleConfig) {
    const savedList = Array.isArray(consoleConfig?.teamCatalogDAs) ? consoleConfig.teamCatalogDAs : [];
    const savedIds = new Set(savedList.map((d) => String(d.id || d.name || '').toLowerCase()));
    const savedNames = new Set(savedList.map((d) => String(d.name || '').toLowerCase()));
    return items.map((item) => {
      const mine = savedList.filter((d) => String(d.id || '').toLowerCase().startsWith(`${String(item.id || '').toLowerCase()}--`) || String(d.id || '').toLowerCase() === String(item.id || '').toLowerCase() || String(d.name || '').toLowerCase() === String(item.name || '').toLowerCase());
      // Which of its variations are already in the team catalog (each is its own tile).
      const teamVariations = [...new Set(mine.flatMap(entryFlavors).map((f) => String(f).toLowerCase()))].slice(0, 20);
      const variationInfo = item.variationInfo?.length
        ? item.variationInfo
        : (item.variations || []).slice(0, 10).map((v) => ({ name: String(v), label: variationLabel(v), bestFor: bestForLine(v) }));
      return {
        ...item,
        variationInfo,
        inTeamCatalog: savedIds.has(String(item.id || '').toLowerCase()) || savedNames.has(String(item.name || '').toLowerCase()) || mine.length > 0,
        teamVariations
      };
    });
  }

  /* ---------- IBM Cloud catalog (Catalog Management public offerings) ---------- */

  let ibmCache = null;
  const ibmItems = new Map();
  const ibmFlavorLocators = new Map();
  // Every live version a listed public or community template has: picker item ID → [{ version, locator, flavor, ready }].
  const publishedVersions = new Map();
  // From the Community catalog only ready versions count, as for an import (readUpstream in src/catalogImport.js).
  const notePublished = (id, versions, catalogId) => publishedVersions.set(id, versions.filter((v) => v?.version && v.deprecated !== true && (catalogId !== COMMUNITY_CATALOG_ID || isReadyVersion(v)) && /^[\w.-]{1,160}$/.test(String(v.version_locator || ''))).map((v) => ({ version: String(v.version), locator: v.version_locator, flavor: v.flavor })));
  /** Each variation once, by its newest version's name: { name, label, bestFor }. */
  const variationsOf = (versions) => newestPerFlavor(versions).filter((v) => v?.flavor?.label || v?.flavor?.name).slice(0, 10).map((v) => {
    const name = String(v.flavor.name || v.flavor.label).trim();
    const label = String(v.flavor.label || v.flavor.name).trim();
    return { name: name.slice(0, 48), label: label.slice(0, 48), bestFor: bestForLine(name, v.flavor.description || v.flavor.short_description || v.short_description || '').slice(0, 72) };
  });
  const versionCache = new Map();
  const VERSION_CACHE_MAX = 200;

  /** A public Catalog Management deployable architecture (digest) as a picker item. */
  function fromIbmOffering(o) {
    const versions = (Array.isArray(o?.kinds) ? o.kinds : []).flatMap((k) => (Array.isArray(k?.versions) ? k.versions : []));
    const live = versions.filter((v) => v?.deprecated !== true);
    // Each variation's name, label and "Best for" line, for the one-variation picker.
    const variationInfo = variationsOf(live);
    const variations = variationInfo.map((v) => v.label);
    const name = String(o.name).trim().slice(0, 80);
    const offeringId = String(o.id || name).replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 70);
    const catalogId = String(o.catalog_id || PUBLIC_CATALOG_ID).replace(/[^a-zA-Z0-9-]/g, '').slice(0, 60);
    const locatorOk = (l) => typeof l === 'string' && /^[\w.-]{1,160}$/.test(l);
    const latest = live[live.length - 1] || null;
    // The latest version of each flavor (up to 3): their configuration decides One click.
    const byFlavor = new Map();
    for (const v of newestPerFlavor(live.filter((x) => locatorOk(x?.version_locator)))) byFlavor.set(String(v?.flavor?.name || v?.flavor?.label || ''), v.version_locator);
    const id = `ibm-${offeringId}`;
    ibmFlavorLocators.set(id, [...byFlavor.values()].slice(-3));
    notePublished(id, live, catalogId);
    const provider = String(o?.provider_info?.name || (typeof o?.provider === 'string' ? o.provider : o?.provider?.name) || '').slice(0, 60);
    const item = {
      id,
      catalogId,
      source: 'ibm',
      variationInfo,
      name,
      label: String(o.label || name).slice(0, 90),
      category: String(o.product_kind_label || 'Deployable architecture').slice(0, 48),
      description: String(o.short_description || 'IBM Cloud deployable architecture.').slice(0, 220),
      flavor: variations[0] || '',
      variations,
      region: config.region || 'us-south',
      provider,
      consoleUrl: catalogId === PUBLIC_CATALOG_ID
        ? `https://cloud.ibm.com/catalog/architecture/${encodeURIComponent(name)}-${encodeURIComponent(offeringId)}`
        : `https://cloud.ibm.com/catalog/${catalogId}/architecture/${encodeURIComponent(name)}-${encodeURIComponent(offeringId)}`,
      ...(locatorOk(latest?.version_locator) ? { versionLocator: latest.version_locator } : {}),
      keywords: (Array.isArray(o.keywords) ? o.keywords : []).map((k) => String(k || '').toLowerCase().slice(0, 40)).slice(0, 20),
      variables: [
        { key: 'prefix', label: 'Prefix', default: 'team', required: false },
        { key: 'region', label: 'Region', default: config.region || 'us-south', required: false }
      ]
    };
    return { ...item, cost: costBadge(o), verified: isIbmVerified({ ...o, provider }), oneClick: false, oneClickFlavors: [] };
  }

  /** True for a public offering the IBM Cloud catalog tab lists: a live deployable architecture in IBM's catalog, or one IBM made. */
  function isIbmCatalogDA(o) {
    if (!o || !String(o.name || '').trim() || o.hidden === true) return false;
    if (o.product_kind !== 'solution' && o.product_kind_label !== 'Deployable architecture') return false;
    // A stack says it's a deployable architecture too, but Workplane can't deploy one.
    if (offeringType(o).type === 'stack') return false;
    const tags = lowerTags(o);
    if (tags.includes('ibm_deprecated')) return false;
    return o.catalog_id === PUBLIC_CATALOG_ID || tags.includes('ibm_created');
  }

  /**
   * Every IBM Cloud catalog deployable architecture: Catalog Management's public offerings list (no token, digest
   * pages), cached 15 minutes. A failure, or an empty list (the catalog always has some), is kept for a minute and
   * the last good list keeps serving; with none, `items` is null and `error` the upstream error.
   */
  async function ibmOfferings() {
    if (config.demoMode) return { items: null, error: null };
    if (ibmCache && Date.now() - ibmCache.at < (ibmCache.error ? COMMUNITY_RETRY_MS : SEARCH_CACHE_MS)) return ibmCache;
    let error = null;
    let items = null;
    try {
      const raw = [];
      let total = Infinity;
      while (raw.length < Math.min(total, IBM_CATALOG_MAX)) {
        const res = await fetchImpl(`${config.catalogApiUrl}/api/v1-beta/offerings?digest=true&limit=100&offset=${raw.length}`, { headers: { Accept: 'application/json' } });
        if (!res.ok) throw upstreamError('IBM Cloud Catalog Management', res, { bodyText: await res.text().catch(() => ''), message: IBM_CATALOG_UNAVAILABLE });
        const data = await res.json();
        const list = Array.isArray(data?.resources) ? data.resources : [];
        raw.push(...list);
        total = Number.isFinite(data?.total_count) ? data.total_count : raw.length;
        if (!list.length) break;
      }
      items = raw.filter(isIbmCatalogDA).map(fromIbmOffering).sort((a, b) => a.label.localeCompare(b.label));
      if (!items.length) throw httpError(502, IBM_CATALOG_UNAVAILABLE);
    } catch (err) {
      logError('IBM Cloud catalog lookup failed', err);
      error = err.upstream ? err : httpError(502, IBM_CATALOG_UNAVAILABLE);
      items = null;
    }
    if (items) {
      ibmItems.clear();
      for (const it of items) ibmItems.set(it.id, it);
      ibmCache = { at: Date.now(), items, error: null };
    } else {
      ibmCache = { at: Date.now(), items: ibmCache?.items || null, error };
    }
    return ibmCache;
  }

  /** One public catalog version (configuration, diagrams), cached 15 minutes; null when it can't be read. */
  async function publicVersion(locator) {
    const hit = versionCache.get(locator);
    if (hit && Date.now() - hit.at < ARCH_CACHE_MS) return hit.value;
    let value = null;
    try {
      const res = await fetchImpl(`${config.catalogApiUrl}/api/v1-beta/versions/${encodeURIComponent(locator)}`, { headers: { Accept: 'application/json' } });
      if (res.ok) value = await res.json();
    } catch (err) {
      logError('Public catalog version lookup failed', err);
    }
    if (versionCache.size >= VERSION_CACHE_MAX) versionCache.delete(versionCache.keys().next().value);
    versionCache.set(locator, { at: Date.now(), value });
    return value;
  }

  /** IBM Cloud catalog items with One click worked out from each flavor's latest version configuration. */
  async function withLiveOneClick(items) {
    const out = [];
    for (let i = 0; i < items.length; i += 8) {
      out.push(...(await Promise.all(items.slice(i, i + 8).map(async (item) => {
        const locators = ibmFlavorLocators.get(item.id) || [];
        if (!locators.length) return item;
        const offerings = await Promise.all(locators.map(publicVersion));
        const versions = offerings.flatMap((o) => (Array.isArray(o?.kinds) ? o.kinds : []).flatMap((k) => (Array.isArray(k?.versions) ? k.versions : [])));
        return versions.length ? withOneClick(item, { kinds: [{ versions }] }) : item;
      }))));
    }
    return out;
  }

  /**
   * Items with "Cost: see estimate" where the version a tile stands for (the newest of the variation it shows) really has
   * an estimate "What you'll get" can draw. Free badges stay as they are.
   */
  async function withCostTags(items) {
    const out = [];
    for (let i = 0; i < items.length; i += 8) {
      out.push(...(await Promise.all(items.slice(i, i + 8).map(async (item) => {
        if (item.cost?.free) return item;
        const { estimate } = await templatePreview({ id: item.id, flavor: item.variationInfo?.[0]?.name || item.variations?.[0] || '' });
        return { ...item, cost: { ...item.cost, label: estimate ? 'Cost: see estimate' : '' } };
      }))));
    }
    return out;
  }

  function matchesWords(text, words) {
    const t = text.toLowerCase();
    return words.every((w) => t.includes(w));
  }

  /**
   * Search IBM Cloud deployable architectures: `{ architectures, total, offset, limit, nextOffset, live, stale?,
   * notice? }`, filtered (label, name, description, keywords, flavors), sorted free first and paged here. When the
   * catalog can't be read, or comes back empty, it searches the curated set instead with a notice.
   */
  async function searchPublicDAs({ q = '', offset = 0, limit = 20, consoleConfig = null } = {}) {
    const query = cleanQuery(q);
    const off = Math.max(0, Math.min(5000, Number.parseInt(offset, 10) || 0));
    const lim = Math.max(1, Math.min(50, Number.parseInt(limit, 10) || 20));
    const words = query.toLowerCase().split(' ').filter(Boolean);
    const cache = await ibmOfferings();
    if (cache.items?.length) {
      const all = freeFirst(cache.items.filter((c) => matchesWords(`${c.label} ${c.name} ${c.description} ${c.variations.join(' ')} ${c.keywords.join(' ')}`, words)));
      const items = await withCostTags(await withLiveOneClick(all.slice(off, off + lim)));
      return {
        architectures: markInTeam(items, consoleConfig),
        total: all.length,
        offset: off,
        limit: lim,
        nextOffset: off + lim < all.length ? off + lim : null,
        live: true,
        ...(cache.error ? { stale: true } : {})
      };
    }
    const all = freeFirst(CURATED_IBM_ARCHITECTURES.map(withBadges).filter((c) => matchesWords(`${c.label} ${c.name} ${c.description} ${c.category}`, words)));
    const items = await withCostTags(all.slice(off, off + lim));
    return {
      architectures: markInTeam(items, consoleConfig),
      total: all.length,
      offset: off,
      limit: lim,
      nextOffset: off + lim < all.length ? off + lim : null,
      live: false,
      ...(config.demoMode ? {} : { notice: IBM_CATALOG_FALLBACK_NOTICE })
    };
  }

  let recommendedCache = null;

  /** The Recommended set, each resolved by name or ID (curated data, else the live catalog); misses are skipped. */
  async function recommendedDAs(consoleConfig = null) {
    if (!recommendedCache || Date.now() - recommendedCache.at >= SEARCH_CACHE_MS) {
      const out = [];
      for (const rec of RECOMMENDED_ARCHITECTURES) {
        let found = null;
        for (const candidate of rec.candidates) {
          const curated = curatedFor(candidate);
          if (curated) {
            found = withBadges(curated);
            break;
          }
          const entry = (await ibmOfferings()).items?.find((i) => i.name.toLowerCase() === candidate.toLowerCase());
          if (entry) {
            [found] = await withLiveOneClick([entry]);
            break;
          }
        }
        if (found && !out.some((o) => o.name === found.name)) out.push({ ...found, categories: rec.categories, recommended: true });
      }
      recommendedCache = { at: Date.now(), value: freeFirst(await withCostTags(out)) };
    }
    return markInTeam(recommendedCache.value, consoleConfig);
  }

  /* ---------- Community registry ---------- */

  let communityCache = null;
  const communityItems = new Map();

  /** A community registry offering (Catalog Management digest) as a picker item, tagged `source: 'community'`. */
  function fromCommunityOffering(o) {
    const versions = (Array.isArray(o?.kinds) ? o.kinds : []).flatMap((k) => (Array.isArray(k?.versions) ? k.versions : []));
    const live = versions.filter((v) => v?.deprecated !== true);
    const ready = live.filter(isReadyVersion);
    const variationInfo = variationsOf(ready.length ? ready : live);
    const variations = variationInfo.map((v) => v.label);
    const name = String(o.name).trim().slice(0, 80);
    const offeringId = String(o.id || name).replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 70);
    const latest = live[live.length - 1] || null;
    notePublished(`cr-${offeringId}`, versions, COMMUNITY_CATALOG_ID);
    const item = {
      id: `cr-${offeringId}`,
      catalogId: COMMUNITY_CATALOG_ID,
      source: 'community',
      variationInfo,
      name,
      label: String(o.label || name).slice(0, 90),
      category: 'Community',
      description: String(o.short_description || 'Community registry deployable architecture.').slice(0, 220),
      flavor: variations[0] || '',
      variations,
      region: config.region || 'us-south',
      provider: String(o?.provider_info?.name || '').slice(0, 60),
      consoleUrl: `https://cloud.ibm.com/catalog/${COMMUNITY_CATALOG_ID}/architecture/${encodeURIComponent(name)}-${encodeURIComponent(offeringId)}`,
      ...(typeof latest?.version_locator === 'string' && /^[\w.-]{1,160}$/.test(latest.version_locator) ? { versionLocator: latest.version_locator } : {}),
      keywords: (Array.isArray(o.keywords) ? o.keywords : []).map((k) => String(k || '').toLowerCase().slice(0, 40)).slice(0, 20),
      variables: [
        { key: 'prefix', label: 'Prefix', default: 'team', required: false },
        { key: 'region', label: 'Region', default: config.region || 'us-south', required: false }
      ]
    };
    return withOneClick({ ...item, cost: costBadge(o) }, o);
  }

  /**
   * Every deployable architecture in the community registry (cached 15 minutes). A failure is kept for a minute and
   * the last good list keeps serving; with none, `error` is the upstream error (src/upstream.js).
   */
  async function communityOfferings() {
    if (communityCache && Date.now() - communityCache.at < (communityCache.error ? COMMUNITY_RETRY_MS : COMMUNITY_CACHE_MS)) return communityCache;
    let raw = null;
    let error = null;
    if (config.demoMode) raw = DEMO_COMMUNITY_OFFERINGS;
    else {
      try {
        raw = [];
        let total = Infinity;
        while (raw.length < Math.min(total, COMMUNITY_MAX)) {
          const url = `${config.catalogApiUrl}/api/v1-beta/catalogs/${COMMUNITY_CATALOG_ID}/offerings?digest=true&limit=100&offset=${raw.length}`;
          const res = await fetchImpl(url, { headers: { Accept: 'application/json' } });
          if (!res.ok) {
            throw upstreamError('IBM Cloud Catalog Management', res, { bodyText: await res.text().catch(() => ''), message: COMMUNITY_UNAVAILABLE });
          }
          const data = await res.json();
          const list = Array.isArray(data?.resources) ? data.resources : [];
          raw.push(...list);
          total = Number.isFinite(data?.total_count) ? data.total_count : raw.length;
          if (!list.length) break;
        }
      } catch (err) {
        logError('Community registry lookup failed', err);
        error = err.upstream ? err : httpError(502, COMMUNITY_UNAVAILABLE);
        raw = null;
      }
    }
    if (raw) {
      const items = raw
        .filter((o) => o && String(o.name || '').trim() && o.hidden !== true && !lowerTags(o).includes('ibm_deprecated'))
        .filter((o) => (!o.product_kind || o.product_kind === 'solution') && offeringType(o).type !== 'stack')
        .map(fromCommunityOffering)
        .sort((a, b) => a.label.localeCompare(b.label));
      // The registry always has offerings: an empty list means the read went wrong, so keep the last good one.
      if (!items.length && !config.demoMode) {
        logError('Community registry lookup failed', new Error('empty offerings list'));
        communityCache = { at: Date.now(), items: communityCache?.items || null, error: httpError(502, COMMUNITY_UNAVAILABLE) };
        return communityCache;
      }
      communityItems.clear();
      for (const it of items) communityItems.set(it.id, it);
      communityCache = { at: Date.now(), items, error: null };
    } else {
      communityCache = { at: Date.now(), items: communityCache?.items || null, error };
    }
    return communityCache;
  }

  /**
   * Search the community registry's deployable architectures: `{ architectures, total, offset, limit, nextOffset,
   * live, stale? }`, filtered and paged here (the registry is small). Throws the upstream error when it can't be read.
   */
  async function searchCommunityDAs({ q = '', offset = 0, limit = 20, consoleConfig = null } = {}) {
    const query = cleanQuery(q);
    const off = Math.max(0, Math.min(5000, Number.parseInt(offset, 10) || 0));
    const lim = Math.max(1, Math.min(50, Number.parseInt(limit, 10) || 20));
    const cache = await communityOfferings();
    if (!cache.items) throw cache.error || httpError(502, COMMUNITY_UNAVAILABLE);
    const words = query.toLowerCase().split(' ').filter(Boolean);
    const all = freeFirst(cache.items.filter((c) => matchesWords(`${c.label} ${c.name} ${c.description} ${c.variations.join(' ')} ${c.keywords.join(' ')}`, words)));
    const items = await withCostTags(all.slice(off, off + lim));
    return {
      architectures: markInTeam(items, consoleConfig),
      total: all.length,
      offset: off,
      limit: lim,
      nextOffset: off + lim < all.length ? off + lim : null,
      live: !config.demoMode,
      ...(cache.error ? { stale: true } : {})
    };
  }

  /** A community registry or IBM Cloud catalog item's diagrams, from its latest version (the public version lookup needs no token). */
  async function communityArchitecture(item) {
    const fallback = { name: item.label, version: '', variations: item.variations, diagrams: [], catalogUrl: item.consoleUrl };
    if (config.demoMode || !item.versionLocator) return fallback;
    const key = `community:${item.versionLocator}`;
    const hit = archCache.get(key);
    if (hit && Date.now() - hit.at < ARCH_CACHE_MS) return hit.value;
    let value = fallback;
    try {
      const offering = await publicVersion(item.versionLocator);
      if (offering) {
        const arch = architectureFromOffering(offering);
        value = { ...arch, name: item.label, variations: item.variations, catalogUrl: item.consoleUrl };
      }
    } catch (err) {
      logError('Community registry version lookup failed', err);
    }
    archCache.set(key, { at: Date.now(), value });
    return value;
  }

  /** Diagrams for the picker preview: curated or catalog data first, then the shared architecture lookup. */
  async function previewArchitecture(id) {
    const key = String(id || '').trim();
    if (!key) return null;
    const curated = curatedFor(key);
    if (curated) return curatedArchitecture(curated);
    const community = communityItems.get(key);
    if (community) return communityArchitecture(community);
    const ibm = ibmItems.get(key);
    if (ibm) return communityArchitecture(ibm);
    return getArchitecture(key).catch(() => null);
  }

  /** The picker item (IBM Cloud catalog or community registry) a team catalog entry or picker ID stands for, or ''. */
  async function publishedIdOf(item, id) {
    const up = item ? upstreamOf(item) : null;
    // The team's own offering: a public one that happens to share its name says nothing about it.
    if (item?.liveOffering && !up) return '';
    const key = up ? (up.source === 'community' ? `cr-${up.offeringId}` : `ibm-${up.offeringId}`) : String(id || '');
    const name = String(item?.name || curatedFor(key)?.name || '').toLowerCase();
    if (key.startsWith('cr-')) await communityOfferings();
    else await ibmOfferings();
    if (publishedVersions.has(key)) return key;
    return [...ibmItems.values()].find((x) => name && String(x.name).toLowerCase() === name)?.id || '';
  }

  const PREVIEW_DIAGRAMS = 24;
  const PREVIEW_CACHE_MAX = 200;
  const previewCache = new Map();
  /** One version's document from the team catalog (Workplane's token), or null. */
  async function teamVersion(locator) {
    if (!iamClient?.isConfigured?.()) return null;
    const token = await iamClient.getAccessToken();
    const res = await fetchImpl(`${config.catalogApiUrl}/api/v1-beta/versions/${encodeURIComponent(locator)}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
    return res.ok ? res.json() : null;
  }
  const versionIn = (offering, locator) => {
    const all = (Array.isArray(offering?.kinds) ? offering.kinds : []).flatMap((k) => (Array.isArray(k?.versions) ? k.versions : [])).filter(Boolean);
    return all.find((v) => v.version_locator === locator) || all[0] || null;
  };

  /**
   * What a template's preview shows, for one variation and exactly the version it would deploy: { version, flavor,
   * diagrams (the publisher's), estimate (parseCostEstimate, or null) }.
   * - A team catalog entry (`item`): its imported version of that variation. Workplane's copy is made from the source
   *   package, so it may come without the publisher's estimate or diagrams; those then come from the published version
   *   with the same version number and variation, never from another one.
   * - A picker ID (`id`): the version an import would pick, the newest of that variation.
   * Cached 15 minutes (a failure for a minute).
   */
  async function templatePreview({ item = null, id = '', flavor = '' } = {}) {
    const key = JSON.stringify([item ? `team:${item.id}:${item.version || ''}:${(item.privateVersions || []).map((v) => v.locator).join()}` : `pub:${id}`, String(flavor).toLowerCase()]);
    const hit = previewCache.get(key);
    if (hit && Date.now() - hit.at < (hit.ok ? ARCH_CACHE_MS : COMMUNITY_RETRY_MS)) return hit.value;
    const curated = curatedFor(id) || curatedFor(item?.id) || curatedFor(item?.name);
    const want = String(flavor || item?.variation?.name || item?.flavor || '');
    let version = '';
    let label = want;
    let diagrams = [];
    let estimate = null;
    let ok = true;
    const take = (v) => {
      if (!v) return;
      if (!diagrams.length) diagrams = diagramsFrom(v, PREVIEW_DIAGRAMS);
      if (!estimate) estimate = parseCostEstimate(v.solution_info?.cost_estimate);
    };
    if (config.demoMode) {
      estimate = parseCostEstimate(SAMPLE_COST_ESTIMATES[curated?.name]);
      diagrams = SAMPLE_DIAGRAMS[curated?.name] || [];
    } else {
      try {
        const imported = item?.privateVersions || [];
        // The same choice a deploy makes (POST /api/projects): the variation asked for, else the first one.
        const mine = imported.find((v) => [v.flavor, v.label].some((f) => f && String(f).toLowerCase() === want.toLowerCase())) || imported[0] || null;
        if (mine) {
          const v = versionIn(await teamVersion(mine.locator), mine.locator);
          version = String(v?.version || mine.version || item.version || '');
          label = mine.label || mine.flavor || want;
          take(v);
        }
        if (!diagrams.length || !estimate) {
          const pubId = await publishedIdOf(item, id);
          const of = (f) => (publishedVersions.get(pubId) || []).filter((v) => flavorMatches(v, f));
          const pinned = version || (item && (item.version || item.targetVersion)) || '';
          const choices = of(mine?.flavor || want).filter((v) => (!pinned || compareVersions(v.version, pinned) === 0));
          const pick = choices.sort((a, b) => compareVersions(b.version, a.version))[0];
          if (pick) {
            const doc = await publicVersion(pick.locator);
            ok = Boolean(doc);
            take(versionIn(doc, pick.locator));
            version ||= pick.version;
            label = String(pick.flavor?.label || pick.flavor?.name || label);
          }
        }
      } catch (err) {
        logError('Template preview lookup failed', err);
        ok = false;
      }
    }
    if (!diagrams.length) diagrams = (item?.diagrams?.length ? item.diagrams : curated?.diagrams) || [];
    const value = { version: version.replace(/^v/i, ''), flavor: label, diagrams, estimate };
    if (previewCache.size >= PREVIEW_CACHE_MAX) previewCache.delete(previewCache.keys().next().value);
    previewCache.set(key, { at: Date.now(), ok, value });
    return value;
  }

  /** The curated set with badges (the picker's offline list and getTeamCatalog's curatedOfferings). */
  async function listPublicCatalogDAs(consoleConfig = null) {
    return markInTeam(freeFirst(CURATED_IBM_ARCHITECTURES.map(withBadges)), consoleConfig);
  }

  /* ---------- A template's real inputs, for resource group checks ---------- */

  const inputsCache = new Map();
  const inputsPending = new Map();
  const INPUTS_MISS_MS = 60 * 1000;
  const inputsKey = (item, flavor = '') => `${String(item?.id || item?.name || '').toLowerCase()}|${String(flavor || '').toLowerCase()}${item?.liveOffering ? `|${item.privateVersions?.[0]?.locator || ''}` : ''}`;

  /** The configuration of the catalog version (one of `offering`'s versions) that matches the flavor, else its latest. */
  function configurationOf(offering, flavor = '', locator = '') {
    const versions = (Array.isArray(offering?.kinds) ? offering.kinds : []).flatMap((k) => (Array.isArray(k?.versions) ? k.versions : []));
    const v = (locator && versions.find((x) => x?.version_locator === locator)) || [...versions].reverse().find((x) => flavorMatches(x, flavor)) || versions[versions.length - 1];
    return Array.isArray(v?.configuration) ? v.configuration : null;
  }

  /**
   * A team catalog item's real inputs, normalized, or null when they can't be read: the team catalog copy's version
   * (Catalog Management, Workplane's token) when it has one, else the public offering it came from (IBM Cloud catalog
   * or community registry, read without a token). Cached 15 minutes (a miss for a minute). Never in demo mode.
   */
  async function realInputsFor(item, flavor = '') {
    if (config.demoMode || !item) return null;
    const key = inputsKey(item, flavor);
    const hit = inputsCache.get(key);
    if (hit && Date.now() - hit.at < (hit.value ? ARCH_CACHE_MS : INPUTS_MISS_MS)) return hit.value;
    if (inputsPending.has(key)) return inputsPending.get(key);
    const job = (async () => {
      let configuration = null;
      try {
        const want = String(flavor || item.flavor || '').toLowerCase();
        const pv = (Array.isArray(item.privateVersions) ? item.privateVersions : []).find((v) => [v.flavor, v.label].some((f) => f && String(f).toLowerCase() === want)) || item.privateVersions?.[0];
        if (pv?.locator && iamClient?.isConfigured?.()) {
          const token = await iamClient.getAccessToken();
          const res = await fetchImpl(`${config.catalogApiUrl}/api/v1-beta/versions/${encodeURIComponent(pv.locator)}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
          if (res.ok) configuration = configurationOf(await res.json(), flavor, pv.locator);
        }
        // A private offering's inputs come only from the version it deploys, never a public offering with its name.
        if (!configuration && !item.liveOffering) {
          const up = upstreamOf(item);
          let locators = [];
          if (up?.source === 'community' || String(item.id || '').startsWith('cr-')) {
            await communityOfferings();
            const c = communityItems.get(String(item.id || '').replace(/--.*$/, '')) || [...communityItems.values()].find((x) => String(x.name).toLowerCase() === String(item.name || '').toLowerCase());
            if (c?.versionLocator) locators = [c.versionLocator];
          } else {
            const cache = await ibmOfferings();
            const pub = (up && ibmItems.get(`ibm-${up.offeringId}`)) || (cache.items || []).find((x) => String(x.name).toLowerCase() === String(item.name || '').toLowerCase());
            if (pub) locators = ibmFlavorLocators.get(pub.id) || (pub.versionLocator ? [pub.versionLocator] : []);
          }
          for (const l of [...locators].reverse()) {
            const offering = await publicVersion(l);
            const found = offering ? configurationOf(offering, flavor || item.variation?.name || item.flavor) : null;
            if (found) {
              configuration = found;
              break;
            }
          }
        }
      } catch (err) {
        logError(`Reading the inputs of ${item.name || item.id} failed`, err);
      }
      const value = configuration ? normalizeCatalogConfigVars(configuration) : null;
      inputsCache.set(key, { at: Date.now(), value });
      return value;
    })().finally(() => inputsPending.delete(key));
    inputsPending.set(key, job);
    return job;
  }

  /**
   * Whether a team catalog item's inputs are its real ones (so its resource group can be classified now):
   * - a live team catalog offering: when its version configuration was readable;
   * - a saved entry: once its import finished outside demo mode (the import copies the version's configuration),
   *   or when it was never imported (the team's own entries, inputs set by the team), unless they are a curated
   *   placeholder or the one-input placeholder an entry gets before its import.
   * Unknown while an import is pending, failed or local, or in demo mode for templates copied from IBM Cloud.
   */
  function inputsKnownFor(item, { isSaved, curated, vars, importState }) {
    if (!isSaved) return item.inputsKnown !== false;
    if (item.inputsSource === 'catalog') return true;
    if (item.inputsSource === 'unknown') return false;
    const fromIbm = Boolean(curated || upstreamOf(item));
    const placeholder = isPlaceholderVars(vars) || (Boolean(curated?.variables) && sameKeys(vars, curated.variables));
    if (['importing', 'failed', 'local', 'shell'].includes(importState)) return !fromIbm && !placeholder;
    if (importState === 'ready') return config.demoMode ? !fromIbm && !placeholder : true;
    return !placeholder;
  }

  /** Cached real inputs only (no network): for the catalog list, which never waits on IBM Cloud for them. */
  function cachedInputs(item, flavor = '') {
    const hit = inputsCache.get(inputsKey(item, flavor));
    return hit && hit.value && Date.now() - hit.at < ARCH_CACHE_MS ? hit.value : null;
  }

  /**
   * The team catalog. `flavor` picks which variation of a private offering its version and inputs are for; `imported`
   * is the catalog.json offerings Workplane imports itself (their versions stay drafts in Catalog Management).
   */
  async function getTeamCatalog(consoleConfig = null, { flavor = '', imported = [] } = {}) {
    const teamCatalogUrl = getTeamCatalogUrl();
    const livePrivate = await listLivePrivateOfferings({ flavor, imported });
    const privateOfferingsError = lastPrivateError;
    const savedTeamDAs = Array.isArray(consoleConfig?.teamCatalogDAs) ? consoleConfig.teamCatalogDAs : [];

    const mergedPrivate = [];
    const seen = new Set();
    // Deploys go only to allowed resource groups: fill and lock each template's resource group inputs, and label it.
    const allowedGroups = allowedResourceGroups(consoleConfig || {}, config);
    const groupIds = resourceGroupIds(config);
    const liveByName = new Map(livePrivate.map((o) => [String(o.name || '').toLowerCase(), o]));
    const liveById = new Map(livePrivate.map((o) => [String(o.id || ''), o]));
    const nameOf = (d) => String(d?.name || '').toLowerCase();
    // An entry with no imported version (its import failed, or it's from before imports) has nothing to deploy, so it
    // doesn't hide a ready offering with the same name, unless another variation's import worked (the offering is then
    // that one's). The team's settings and timer choice carry over.
    const noCopy = (d) => d.importState !== 'importing' && !d.privateVersions?.length;
    const replaced = new Set(savedTeamDAs.filter((d) => noCopy(d) && liveByName.get(nameOf(d))?.deployable && savedTeamDAs.every((x) => nameOf(x) !== nameOf(d) || noCopy(x))));
    const failedFor = new Map([...replaced].reverse().map((d) => [nameOf(d), d]));
    const shownSaved = savedTeamDAs.filter((d) => !replaced.has(d));
    const savedNameSet = new Set(shownSaved.map((d) => String(d.name || '').toLowerCase()));
    const savedOfferingIds = new Set(shownSaved.map((d) => String(d.privateOfferingId || '')).filter(Boolean));
    const liveShown = livePrivate.map((o) => {
      const failed = failedFor.get(nameOf(o));
      return failed ? { ...o, ...(failed.team ? { team: failed.team } : {}), ...(failed.ephemeral ? { ephemeral: true } : {}) } : o;
    });
    for (const item of [...shownSaved, ...liveShown]) {
      // Saved entries are keyed by ID (one tile per variation shares one private offering); a live private
      // offering only shows on its own when no saved entry stands for it.
      const isSaved = savedTeamDAs.includes(item);
      const key = isSaved ? `id:${String(item.id || item.name || '').toLowerCase()}` : `name:${String(item.name || item.id || '').toLowerCase()}`;
      if (!isSaved && (savedNameSet.has(String(item.name || '').toLowerCase()) || savedOfferingIds.has(String(item.id || '')))) continue;
      if (key.endsWith(':') || seen.has(key)) continue;
      seen.add(key);
      const curated = curatedFor(item.id) || curatedFor(item.name);
      const hasExplicitHidden = Array.isArray(item.variables) && item.variables.some((v) => typeof v?.hidden === 'boolean');
      const vars = hasExplicitHidden || !isSaved ? item.variables : (curated?.variables || item.variables);
      const live = liveByName.get(String(item.name || '').toLowerCase());
      // One click comes from catalog data only: the live offering's configuration, else the curated entry.
      let oneClick = !isSaved ? { oneClick: item.oneClick, oneClickFlavors: item.oneClickFlavors } : live ? withOneClick({}, importedPart(liveSource.get(live), item)) : curated ? withOneClick({}, curated) : { oneClick: false, oneClickFlavors: [] };
      if (item.variation?.name) {
        const mineOnly = (oneClick.oneClickFlavors || []).filter((f) => entryFlavors(item).some((x) => String(x).toLowerCase() === String(f).toLowerCase()));
        oneClick = { oneClick: mineOnly.length > 0, oneClickFlavors: mineOnly };
      }
      // Entries added before the real import only have an empty private offering: an Admin can finish the import.
      const shell = savedTeamDAs.includes(item) && !item.importState && Boolean(upstreamOf(item) || curated) ? { importState: 'shell' } : {};
      // Resource group checks use real inputs only: while they're unknown the item is "checking", and a cached read
      // of its catalog configuration (from an earlier start or the background read below) stands in.
      let known = inputsKnownFor(item, { isSaved, curated, vars, importState: shell.importState || item.importState });
      let variables = vars;
      if (!known) {
        const real = cachedInputs(item);
        if (real) {
          variables = mergeResourceGroupVars(vars, real);
          known = true;
        } else if (!config.demoMode) {
          realInputsFor(item).catch(() => null);
        }
      }
      // A saved entry was added as a deployable architecture and deploys the version Workplane imported. Only an offering
      // that is clearly another type, or an import that isn't done, stops it.
      const mine = isSaved ? liveById.get(String(item.privateOfferingId || '')) || live : null;
      const otherType = mine && mine.productType !== DEPLOYABLE_TYPE && mine.productType !== 'unknown';
      // No imported version: nothing IBM Cloud Projects could deploy.
      const noVersion = isSaved && !item.privateVersions?.length && !config.demoMode ? NO_VERSION_REASONS[shell.importState || item.importState] || '' : '';
      const productInfo = !isSaved
        ? {}
        : otherType
          ? { productType: mine.productType, productTypeLabel: mine.productTypeLabel, deployable: false, deployReason: mine.deployReason }
          : { productType: DEPLOYABLE_TYPE, productTypeLabel: 'Deployable architecture', deployable: !noVersion, ...(noVersion ? { deployReason: noVersion } : {}) };
      if ((isSaved ? otherType : !item.deployable)) {
        mergedPrivate.push({ ...withTeamSettings({ ...item, source: catalogSource(item, savedTeamDAs), inTeamCatalog: true }), ...productInfo, oneClick: false, oneClickFlavors: [] });
        continue;
      }
      mergedPrivate.push(withDeployProfileInputs(withResourceGroupPolicy(withTeamSettings({
        ...(curated ? { version: curated.version, variations: curated.variations, diagrams: curated.diagrams } : {}),
        ...item,
        source: catalogSource(item, savedTeamDAs),
        ...(variables ? { variables } : {}),
        ...oneClick,
        ...productInfo,
        ...(live?.tags?.length ? { tags: live.tags } : {}),
        ...shell,
        inputsKnown: known,
        inTeamCatalog: true
      }), allowedGroups, groupIds), config));
      mergedPrivate.push(withVersionFacts(mergedPrivate.pop()));
    }

    const publicDAs = await listPublicCatalogDAs(consoleConfig);

    return {
      teamCatalogId: config.teamCatalogId || null,
      teamCatalogUrl,
      // Catalog Management: where an Admin adds templates (Add product), versions and sharing.
      teamCatalogManageUrl: config.teamCatalogId
        ? `https://cloud.ibm.com/content-mgmt/catalogs/${encodeURIComponent(config.teamCatalogId)}`
        : 'https://cloud.ibm.com/content-mgmt/catalogs',
      privateOfferings: freeFirst(mergedPrivate),
      privateOfferingsError,
      curatedOfferings: publicDAs.map((d) => ({ ...d, source: 'ibm' }))
    };
  }

  async function addDaToTeamCatalog({ da: requested, consoleConfig, actorEmail }) {
    if (!requested || (!requested.id && !requested.name)) {
      throw httpError(400, 'Architecture id or name is required.');
    }
    // Where it comes from is worked out here, never taken from the caller. Files written before carry IDs that only
    // mean something in another catalog: a template found by name is looked up again instead.
    const { upstream: _upstream, ...da } = requested;
    if (isFoundByName(da, da.catalogId)) delete da.offeringId;
    const existing = Array.isArray(consoleConfig?.teamCatalogDAs) ? consoleConfig.teamCatalogDAs : [];
    // One variation at a time: each added variation is its own entry ("<Template> — <Variation>", ID
    // "<template id>--<variation>"), and every variation of a template shares one private offering.
    const rawVariation = da.variation && typeof da.variation === 'object' ? da.variation : da.variation ? { name: da.variation } : null;
    const variation = rawVariation && String(rawVariation.name || rawVariation.label || '').trim()
      ? { name: String(rawVariation.name || rawVariation.label).trim().slice(0, 48), label: String(rawVariation.label || rawVariation.name).replace(/\s*\((?:\$[\d.,]+|free|paid|no cost)\)\s*/gi, ' ').trim().slice(0, 48) }
      : null;
    const baseId = String(da.id || da.name).trim();
    const slug = variation ? variationSlug(variation.name) : '';
    const targetId = variation && !baseId.toLowerCase().endsWith(`--${slug}`) ? `${baseId}--${slug}`.slice(0, 80) : baseId;
    const sameName = (item) => String(item.name || '').toLowerCase() === String(da.name || '').toLowerCase();
    const match = existing.find((item) => String(item.id || '').toLowerCase() === targetId.toLowerCase())
      || (variation
        // A multi-flavor entry from before already covers this variation.
        ? existing.find((item) => sameName(item) && !item.variation && entryFlavors(item).some((f) => [variation.name, variation.label].some((v) => v.toLowerCase() === String(f).toLowerCase())))
        : existing.find((item) => sameName(item) && !item.variation));
    if (match) {
      return { item: match, alreadyPresent: true, synced: false };
    }

    const curated = CURATED_IBM_ARCHITECTURES.find(
      (c) =>
        c.id.toLowerCase() === baseId.toLowerCase() ||
        c.name.toLowerCase() === String(da.name || '').toLowerCase()
    );
    const source = curated ? { ...curated, ...da } : da;
    // The repo keeps a variation's label ("Internal tools"): a curated template's flavor name comes back from its list.
    const flavorName = variation && curated?.variations?.find((v) => variationSlug(v) === variationSlug(variation.name));
    if (flavorName) variation.name = flavorName;

    // No empty shell any more: the import job (src/catalogImport.js) copies the chosen version into the team catalog
    // in the background, and the entry shows "Importing…" until it's done.
    const up = upstreamOf({ ...source, id: baseId.replace(new RegExp(`--${slug}$`, 'i'), '') || source.id });
    const upstream = up
      ? {
          catalogId: String(up.catalogId).replace(/[^a-zA-Z0-9-]/g, '').slice(0, 60),
          offeringId: String(up.offeringId).replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 80),
          source: up.source,
          label: String(source.label || source.name || targetId).slice(0, 90),
          ...(typeof source.consoleUrl === 'string' && source.consoleUrl.startsWith('https://') ? { url: source.consoleUrl.slice(0, 500) } : {})
        }
      : null;
    const pinned = typeof source.version === 'string' && /^v?\d+\.\d+\.\d+/.test(source.version) ? source.version.replace(/^v/i, '') : '';
    const variables = Array.isArray(source.variables) && source.variables.length
      ? normalizeCatalogConfigVars(source.variables)
      : normalizeCatalogConfigVars([{ key: 'prefix', label: 'Prefix', default: 'team', required: false, hidden: false }]);
    const templateLabel = String(source.templateLabel || source.label || source.name || baseId).trim().slice(0, 60);
    const suffix = variation ? ` — ${variation.label}` : '';
    const sibling = variation ? existing.find((item) => sameName(item) && item.privateOfferingId) : null;
    const entry = {
      id: targetId.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 80),
      catalogId: config.teamCatalogId || source.catalogId || 'ibm-cloud-curated',
      name: String(source.name || baseId).trim().slice(0, 80),
      label: (variation && !String(source.label || '').endsWith(suffix) ? `${templateLabel}${suffix}` : String(source.label || source.name || baseId)).trim().slice(0, 90),
      ...(variation ? { variation, templateLabel } : {}),
      description: String(source.description || '').trim().slice(0, 220),
      category: String(source.category || 'Architecture').trim().slice(0, 48),
      flavor: String(variation?.label || source.flavor || 'Standard').trim().slice(0, 48),
      region: String(source.region || config.region || 'us-south').trim().slice(0, 32),
      costTier: String(source.costTier || 'Usage-based').trim().slice(0, 40),
      consoleUrl: source.consoleUrl || 'https://cloud.ibm.com/catalog/architecture/deployable-architectures',
      addedBy: String(actorEmail || 'Admin').slice(0, 120),
      addedAt: new Date().toISOString(),
      // Another variation of this template is already imported: reuse its private offering.
      privateOfferingId: String(sibling?.privateOfferingId || ''),
      ...(source.source === 'community' ? { source: 'community' } : {}),
      ...(source.ephemeral === true ? { ephemeral: true } : {}),
      ...(upstream ? { upstream } : {}),
      // Without a team catalog in IBM Cloud (a local run) the entry stays a Workplane entry.
      importState: config.demoMode || (iamClient?.isConfigured?.() && config.teamCatalogId) ? 'importing' : 'local',
      importStartedAt: new Date().toISOString(),
      ...(pinned ? { targetVersion: pinned } : {}),
      ...(source.team ? { team: sanitizeTeamSettings(source.team) } : {}),
      variables
    };

    return { item: entry, alreadyPresent: false, synced: false };
  }

  async function removeDaFromTeamCatalog({ id, consoleConfig }) {
    const cleanId = String(id || '').trim();
    if (!cleanId) throw httpError(400, 'Architecture ID is required.');
    const existing = Array.isArray(consoleConfig?.teamCatalogDAs) ? consoleConfig.teamCatalogDAs : [];
    const target = existing.find(
      (item) =>
        String(item.id || '').toLowerCase() === cleanId.toLowerCase() ||
        String(item.name || '').toLowerCase() === cleanId.toLowerCase()
    );
    if (!target) {
      throw httpError(404, `Deployable Architecture "${cleanId}" is not in team catalog.`);
    }

    let synced = false;
    // Other variations of the template still use its private offering: keep it.
    const shared = target.privateOfferingId && existing.some((item) => item !== target && item.privateOfferingId === target.privateOfferingId);
    if (shared) synced = true;
    else if (!config.demoMode && iamClient?.isConfigured() && config.teamCatalogId && target.privateOfferingId) {
      try {
        const token = await iamClient.getAccessToken();
        const resp = await fetchImpl(
          `${config.catalogApiUrl}/api/v1-beta/catalogs/${encodeURIComponent(config.teamCatalogId)}/offerings/${encodeURIComponent(target.privateOfferingId)}`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` }
          }
        );
        if (resp.ok || resp.status === 404) synced = true;
      } catch (err) {
        logError('Team catalog offering deletion failed', err);
      }
    }

    const remaining = existing.filter((item) => item.id !== target.id);
    return { removed: target, remaining, synced };
  }

  /**
   * Make the private team catalog match the repo's catalog.json offerings, using the trusted profile.
   * Additive by default: an offering missing from the file is only removed when `prune` is true
   * (offerings named in `keepNames`, such as IBM Cloud architectures added in the console, are always kept).
   * Returns { synced, skipped?, results: [{ name, action, error? }] }.
   */
  async function syncRepoOfferings({ offerings = [], prune = false, keepNames = [] } = {}) {
    if (config.demoMode || !config.teamCatalogId || !iamClient?.isConfigured()) {
      return {
        synced: false,
        skipped: config.demoMode ? 'demo' : 'not-configured',
        results: offerings.map((o) => ({ name: o.name, action: 'skipped' }))
      };
    }
    const cid = encodeURIComponent(config.teamCatalogId);
    const root = `${config.catalogApiUrl}/api/v1-beta/catalogs/${cid}`;
    const token = await iamClient.getAccessToken();
    const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
    const listRes = await fetchImpl(`${root}/offerings?limit=200`, { headers });
    if (!listRes.ok) {
      return { synced: false, error: "Can't read the team catalog right now.", results: offerings.map((o) => ({ name: o.name, action: 'failed' })) };
    }
    const listData = await listRes.json().catch(() => ({}));
    const existing = Array.isArray(listData?.resources) ? listData.resources : [];
    const byName = new Map(existing.map((o) => [String(o.name || '').toLowerCase(), o]));
    const results = [];

    async function importVersion(offeringId, o, flavor) {
      const qs = new URLSearchParams({ zipurl: o.source, targetVersion: String(o.version).replace(/^v/, '') });
      const body = {
        name: o.name,
        label: o.label,
        product_kind: 'solution',
        format_kind: 'terraform',
        install_type: 'fullstack',
        ...(flavor ? { flavor: { name: flavor, label: flavor } } : {})
      };
      const url = offeringId ? `${root}/offerings/${encodeURIComponent(offeringId)}/version?${qs}` : `${root}/import/offerings?${qs}`;
      const res = await fetchImpl(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!res.ok) throw upstreamError('IBM Cloud Catalog Management', res, { bodyText: await res.text().catch(() => ''), expose: false, message: `Catalog import returned ${res.status}` });
      return res.json().catch(() => ({}));
    }

    for (const o of offerings) {
      const version = String(o.version).replace(/^v/, '');
      const flavors = Array.isArray(o.flavors) && o.flavors.length ? o.flavors : [null];
      const found = byName.get(o.name.toLowerCase());
      /** Every flavor of this version, imported now or earlier, usable by the deploy profile (pre-release). */
      const publish = async (id) => {
        const full = id ? await cmGetOffering(config.teamCatalogId, id) : null;
        for (const v of (full?.kinds || []).flatMap((k) => k?.versions || [])) {
          if (compareVersions(v?.version, version) === 0 && (flavors[0] === null || flavors.some((f) => flavorMatches(v, f)))) await cmMakeUsable(full, v);
        }
      };
      try {
        if (!found) {
          const created = await importVersion(null, o, flavors[0]);
          for (const f of flavors.slice(1)) await importVersion(created?.id, o, f);
          await publish(created?.id);
          results.push({ name: o.name, action: 'created', version });
          continue;
        }
        const versions = (found.kinds || []).flatMap((k) => (k.versions || []).map((v) => `${v.version}|${v.flavor?.name || ''}`));
        let added = 0;
        for (const f of flavors) {
          const key = `${version}|${f || ''}`;
          const hasIt = versions.includes(key) || (!f && versions.some((v) => v.startsWith(`${version}|`)));
          if (!hasIt) {
            await importVersion(found.id, o, f);
            added += 1;
          }
        }
        await publish(found.id);
        results.push({ name: o.name, action: added ? 'version-added' : 'unchanged', version });
      } catch (err) {
        logError(`Team catalog sync failed for ${o.name}`, err);
        results.push({ name: o.name, action: 'failed', error: err?.statusCode === 422 && !err.upstream ? err.message : "IBM Cloud didn't accept this offering; check its source URL and version." });
      }
    }

    if (prune) {
      const wanted = new Set([...offerings.map((o) => o.name.toLowerCase()), ...keepNames.map((n) => String(n).toLowerCase())]);
      for (const o of existing) {
        if (wanted.has(String(o.name || '').toLowerCase())) continue;
        try {
          const res = await fetchImpl(`${root}/offerings/${encodeURIComponent(o.id)}`, { method: 'DELETE', headers });
          results.push({ name: o.name, action: res.ok || res.status === 404 ? 'removed' : 'failed' });
        } catch (err) {
          logError(`Team catalog prune failed for ${o.name}`, err);
          results.push({ name: o.name, action: 'failed' });
        }
      }
    }
    return { synced: true, results };
  }

  /* ---------- Catalog Management calls for the team catalog import (src/catalogImport.js) ---------- */

  const cmRoot = () => `${config.catalogApiUrl}/api/v1-beta`;
  const cmLive = () => !config.demoMode && Boolean(config.teamCatalogId) && Boolean(iamClient?.isConfigured?.());

  async function cmHeaders(json = false) {
    const token = await iamClient.getAccessToken();
    return { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(json ? { 'Content-Type': 'application/json' } : {}) };
  }

  async function cmJson(res, what) {
    if (!res.ok) throw upstreamError('IBM Cloud Catalog Management', res, { bodyText: await res.text().catch(() => ''), expose: false, message: `${what} returned ${res.status}` });
    return res.json().catch(() => ({}));
  }

  /**
   * Get offering: `GET /catalogs/{catalog_id}/offerings/{offering_id}`. Null on 404. Only from IBM's public catalog,
   * the Community catalog and the team catalog, whatever catalog an entry's link or IDs name.
   */
  async function cmGetOffering(catalogId, offeringId) {
    if (![PUBLIC_CATALOG_ID, COMMUNITY_CATALOG_ID, config.teamCatalogId].filter(Boolean).includes(String(catalogId))) {
      throw httpError(422, "Workplane copies templates only from IBM's public catalog and the Community catalog. An Admin can add templates from a private catalog directly to the team catalog in Catalog Management.");
    }
    const res = await fetchImpl(`${cmRoot()}/catalogs/${encodeURIComponent(catalogId)}/offerings/${encodeURIComponent(offeringId)}`, { headers: await cmHeaders() });
    if (res.status === 404) return null;
    return cmJson(res, 'Get offering');
  }

  /** The team catalog's offering with this name (list offerings), or null. */
  async function cmFindTeamOffering(name) {
    const res = await fetchImpl(`${cmRoot()}/catalogs/${encodeURIComponent(config.teamCatalogId)}/offerings?limit=200`, { headers: await cmHeaders() });
    const data = await cmJson(res, 'List offerings');
    const list = Array.isArray(data?.resources) ? data.resources : [];
    const hit = list.find((o) => String(o?.name || '').toLowerCase() === String(name || '').toLowerCase());
    return hit?.id ? cmGetOffering(config.teamCatalogId, hit.id) : null;
  }

  /**
   * The offerings in one catalog whose name is exactly `name` (case ignored), as full documents: list offerings
   * narrowed on the server, then Get offering for each match (at most 5). Never a full scan. Catalog Management's
   * `name` filter matches an offering's label, not its name, so it gets the template's label.
   */
  async function cmOfferingsNamed(catalogId, name, label) {
    const qs = new URLSearchParams({ name: String(label), limit: '100' });
    const res = await fetchImpl(`${cmRoot()}/catalogs/${encodeURIComponent(catalogId)}/offerings?${qs}`, { headers: await cmHeaders() });
    const data = await cmJson(res, 'List offerings');
    const want = String(name).trim().toLowerCase();
    const ids = (Array.isArray(data?.resources) ? data.resources : [])
      .filter((o) => o?.id && String(o.name || '').trim().toLowerCase() === want)
      .map((o) => String(o.id))
      .slice(0, 5);
    const full = [];
    for (const id of ids) {
      const o = await cmGetOffering(catalogId, id);
      if (o?.id) full.push(o);
    }
    return full;
  }

  /**
   * The best offering named `name` (case ignored) among full offering documents: it must have a ready version
   * (consumable or validated, not deprecated) of `flavor`. Shared offerings win, then the newest ready version.
   */
  function pickOffering(list, name, flavor) {
    const want = String(name || '').trim().toLowerCase();
    let best = null;
    for (const o of list) {
      if (!o?.id || String(o.name || '').trim().toLowerCase() !== want || o.hidden === true || lowerTags(o).includes('ibm_deprecated')) continue;
      const latest = latestVersionOf(readyVersionsOnly(o), flavor);
      if (!latest) continue;
      const shared = o.share_enabled === true || o.public_published === true ? 1 : 0;
      if (!best || shared - best.shared > 0 || (shared === best.shared && compareVersions(latest, best.latest) > 0)) best = { offering: o, shared, latest };
    }
    return best?.offering || null;
  }

  /**
   * Find one of our curated templates in the Community catalog, for when IBM's public catalog doesn't have it. Returns
   * `{ catalogId, offeringId, source }` or null.
   */
  async function cmFindInCommunity({ name, flavor = '' } = {}) {
    const curated = CURATED_IBM_ARCHITECTURES.find((c) => c.name.toLowerCase() === String(name || '').trim().toLowerCase());
    if (!curated) return null;
    const hit = pickOffering(await cmOfferingsNamed(COMMUNITY_CATALOG_ID, name, curated.label), name, flavor);
    return hit ? { catalogId: COMMUNITY_CATALOG_ID, offeringId: String(hit.id), source: 'community' } : null;
  }

  /**
   * Import one version (one flavor) of a public offering into the team catalog, from the same source package the
   * public version uses (its `tgz_url`, else `source_url` or `repo_url`), with its flavor and working directory.
   * New offering: `POST /catalogs/{catalog_id}/import/offerings`; another version or flavor of an existing one:
   * `POST /catalogs/{catalog_id}/offerings/{offering_id}/version`.
   */
  async function cmImportVersion({ offeringId = '', name, label, version }) {
    const zipurl = String(version?.tgz_url || version?.source_url || version?.repo_url || '');
    if (!/^https:\/\//i.test(zipurl)) throw httpError(422, "IBM Cloud doesn't publish a source package for this version, so it can't be copied into your team catalog.");
    const qs = new URLSearchParams({ zipurl, targetVersion: String(version.version).replace(/^v/i, ''), includeConfig: 'true' });
    const flavor = version.flavor?.name ? { name: version.flavor.name, label: version.flavor.label || version.flavor.name } : null;
    const body = {
      name: String(name).slice(0, 80),
      label: String(label || name).slice(0, 90),
      product_kind: 'solution',
      // The importer only copies Terraform deployable architectures (offeringType in runImport).
      format_kind: 'terraform',
      install_type: version.install_type || 'fullstack',
      target_kinds: ['terraform'],
      ...(flavor ? { flavor } : {}),
      ...(version.working_directory ? { working_directory: String(version.working_directory) } : {})
    };
    const root = `${cmRoot()}/catalogs/${encodeURIComponent(config.teamCatalogId)}`;
    const url = offeringId ? `${root}/offerings/${encodeURIComponent(offeringId)}/version?${qs}` : `${root}/import/offerings?${qs}`;
    const res = await fetchImpl(url, { method: 'POST', headers: await cmHeaders(true), body: JSON.stringify(body) });
    return cmJson(res, 'Catalog import');
  }

  /** Update offering: `PUT /catalogs/{catalog_id}/offerings/{offering_id}` with the whole offering (its `_rev` included). */
  async function cmReplaceOffering(offering) {
    const res = await fetchImpl(`${cmRoot()}/catalogs/${encodeURIComponent(config.teamCatalogId)}/offerings/${encodeURIComponent(offering.id)}`, {
      method: 'PUT',
      headers: await cmHeaders(true),
      body: JSON.stringify(offering)
    });
    return cmJson(res, 'Update offering');
  }

  /**
   * Make a version Workplane imported usable by people with Viewer on the team catalog (the deploy profile): an import
   * starts as `new` (a draft, for catalog editors only), and `POST /versions/{locator}/prerelease-publish` makes it a
   * pre-release, which IBM allows without validation. It changes no share settings. An offering someone shares outside
   * the account is refused instead, because a pre-release version is included in what's shared.
   */
  const usable = new Set();
  const SHARED_FLAGS = ['share_enabled', 'share_with_all', 'share_with_ibm', 'publish_approved', 'public_approved', 'ibm_approved', 'public_published'];
  async function cmMakeUsable(offering, version) {
    const locator = String(version?.version_locator || '');
    const state = String(version?.state?.current || '').toLowerCase();
    if (!locator || state !== 'new') return;
    const shared = [offering, offering?.publish].some((o) => o && SHARED_FLAGS.some((k) => o[k] === true));
    if (shared) throw httpError(422, `Version ${version.version} is still a draft, and this product is shared outside your account, so Workplane didn't make it available. An Admin reviews it in Catalog Management and chooses Ready to share.`);
    const res = await fetchImpl(`${cmRoot()}/versions/${encodeURIComponent(locator)}/prerelease-publish`, { method: 'POST', headers: await cmHeaders() });
    if (!res.ok) {
      logError(`Could not make ${locator} a pre-release`, upstreamError('IBM Cloud Catalog Management', res, { bodyText: await res.text().catch(() => ''), expose: false }));
      throw httpError(422, `Version ${version.version} is in your team catalog but still a draft, so it can't deploy yet: IBM Cloud didn't let Workplane make it available. An Admin opens it in Catalog Management and chooses Ready to share, or tries again.`);
    }
    usable.add(locator);
  }

  /** The same for an approved version by locator, before a project uses it (imports made by earlier Workplanes). */
  async function ensureVersionUsable(locator) {
    const loc = String(locator || '');
    if (!cmLive() || usable.has(loc) || !loc.startsWith(`${config.teamCatalogId}.`)) return;
    const res = await fetchImpl(`${cmRoot()}/versions/${encodeURIComponent(loc)}`, { headers: await cmHeaders() });
    if (!res.ok) return; // unreadable here: IBM Cloud Projects gives its own answer
    const offering = await res.json().catch(() => null);
    const version = (offering?.kinds || []).flatMap((k) => k?.versions || []).find((v) => v?.version_locator === loc);
    if (version) await cmMakeUsable(offering, version);
  }

  const catalogManagement = {
    isLive: cmLive,
    makeUsable: cmMakeUsable,
    teamCatalogId: () => config.teamCatalogId,
    getOffering: cmGetOffering,
    getTeamOffering: (id) => cmGetOffering(config.teamCatalogId, id),
    findTeamOffering: cmFindTeamOffering,
    findInCommunity: cmFindInCommunity,
    importVersion: cmImportVersion,
    replaceOffering: cmReplaceOffering
  };

  return {
    catalogManagement,
    getArchitecture,
    resolveProjectArchitectures,
    syncRepoOfferings,
    ensureVersionUsable,
    getTeamCatalog,
    privateVersionType,
    realInputsFor,
    listPublicCatalogDAs,
    searchPublicDAs,
    searchCommunityDAs,
    recommendedDAs,
    previewArchitecture,
    templatePreview,
    addDaToTeamCatalog,
    removeDaFromTeamCatalog
  };
}

/** "quickstart" → "Quickstart", "fully-configurable" → "Fully configurable". */
export function variationLabel(id) {
  const t = String(id || '').replace(/[-_]+/g, ' ').trim();
  return t ? t[0].toUpperCase() + t.slice(1) : '';
}
