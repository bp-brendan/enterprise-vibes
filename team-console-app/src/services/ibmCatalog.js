import { httpError, logError } from '../errors.js';
import { upstreamError } from '../upstream.js';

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
    // From this repo's ibm_catalog.json.
    version: 'v2.1.2',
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
const GLOBAL_CATALOG_API = 'https://globalcatalog.cloud.ibm.com/api/v1';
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
 * `lite` catalog tag. Anything else is "Paid, see estimate", linking to the offering's estimate or the
 * IBM Cloud cost estimator.
 */
export function costBadge(entry) {
  const pricing = String(entry?.pricing || entry?.metadata?.pricing?.type || entry?.pricing_type || '').trim().toLowerCase();
  const tags = lowerTags(entry);
  const free = ['free', 'lite'].includes(pricing) || tags.includes('free') || tags.includes('lite');
  const estimate = [entry?.estimateUrl, entry?.metadata?.pricing?.url].find((u) => typeof u === 'string' && /^https:\/\//i.test(u));
  return free ? { free: true, label: '$0 on free plans' } : { free: false, label: 'Paid, see estimate', url: estimate || ESTIMATOR_URL };
}

/** True when the catalog marks the offering as IBM's: provider IBM, or a verified badge or tag. */
export function isIbmVerified(entry) {
  const provider = String(entry?.provider?.name || entry?.provider || '').trim();
  if (/^IBM\b/i.test(provider)) return true;
  if (lowerTags(entry).some((t) => VERIFIED_TAGS.includes(t))) return true;
  const badges = Array.isArray(entry?.badges) ? entry.badges : [];
  return badges.some((b) => /verified|ibm/i.test(String(b?.label || b?.id || b || '')));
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

function isSensitiveInput(v) {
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

/** Diagrams (URL, caption, description) from a Catalog Management version or an ibm_catalog.json flavor. */
export function diagramsFrom(holder) {
  const list = holder?.solution_info?.architecture?.diagrams || holder?.solution_info?.architecture_diagrams || holder?.architecture?.diagrams || [];
  return (Array.isArray(list) ? list : [])
    .map((d) => ({
      url: String(d?.diagram?.url || d?.diagram?.url_proxy?.url || d?.url || '').trim(),
      caption: String(d?.diagram?.caption || d?.caption || '').trim().slice(0, 200),
      description: String(d?.description || '').trim().slice(0, 400)
    }))
    .filter((d) => /^https:\/\//i.test(d.url))
    .slice(0, 3);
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

  async function listLivePrivateOfferings() {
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
      return list.map((o) => {
        const arch = architectureFromOffering(o);
        return withOneClick({
          id: o.id,
          privateOfferingId: o.id,
          catalogId: config.teamCatalogId,
          name: o.name,
          label: o.label || o.name,
          category: 'Team Private Catalog',
          description: o.short_description || 'Private team catalog offering',
          flavor: o.kinds?.[0]?.flavors?.[0]?.label || 'Default',
          region: config.region,
          consoleUrl: teamCatalogUrl,
          version: arch.version,
          variations: arch.variations,
          diagrams: arch.diagrams,
          variables: arch.variables || [{ key: 'prefix', label: 'Prefix', default: 'team', required: false }],
          tags: (Array.isArray(o.tags) ? o.tags : []).map((t) => String(t || '').trim().toLowerCase()).filter(Boolean).slice(0, 30)
        }, o);
      });
    } catch (err) {
      logError('Private catalog lookup failed', err);
      lastPrivateError = PRIVATE_CATALOG_UNAVAILABLE;
      return [];
    }
  }

  function markInTeam(items, consoleConfig) {
    const savedList = Array.isArray(consoleConfig?.teamCatalogDAs) ? consoleConfig.teamCatalogDAs : [];
    const savedIds = new Set(savedList.map((d) => String(d.id || d.name || '').toLowerCase()));
    const savedNames = new Set(savedList.map((d) => String(d.name || '').toLowerCase()));
    return items.map((item) => ({
      ...item,
      inTeamCatalog: savedIds.has(String(item.id || '').toLowerCase()) || savedNames.has(String(item.name || '').toLowerCase())
    }));
  }

  /** A Global Catalog `kind:solution` entry as a picker item. */
  function fromGlobalCatalog(entry) {
    const name = String(entry?.name || '').trim();
    const en = entry?.overview_ui?.en || {};
    const item = {
      id: `gc-${String(entry.id || name).replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 60)}`,
      catalogId: 'ibm-cloud-public',
      name,
      label: String(en.display_name || name).slice(0, 90),
      category: Array.isArray(entry?.tags) && entry.tags.length ? String(entry.tags[0]).slice(0, 48) : 'Architecture',
      description: String(en.description || 'IBM Cloud deployable architecture.').slice(0, 220),
      flavor: 'Deployable Architecture',
      region: config.region || 'us-south',
      provider: String(entry?.provider?.name || '').slice(0, 60),
      consoleUrl: `https://cloud.ibm.com/catalog/architecture/${encodeURIComponent(name)}`,
      diagrams: diagramsFrom(entry?.metadata?.other?.solution || entry?.metadata || {}),
      variables: [
        { key: 'prefix', label: 'Prefix', default: 'team', required: false },
        { key: 'region', label: 'Region', default: config.region || 'us-south', required: false }
      ]
    };
    return withOneClick({ ...item, cost: costBadge(entry), verified: isIbmVerified(entry) }, entry);
  }

  const searchCache = new Map();
  const gcItems = new Map();

  /** One page of Global Catalog deployable architectures (cached 15 minutes; null when unreachable). */
  async function globalCatalogPage({ q = '', offset = 0, limit = 20 } = {}) {
    if (config.demoMode) return null;
    const query = `kind:solution active:true${q ? ` ${q}` : ''}`;
    const url = `${GLOBAL_CATALOG_API}?q=${encodeURIComponent(query)}&languages=en&_offset=${offset}&_limit=${limit}`;
    const hit = searchCache.get(url);
    if (hit && Date.now() - hit.at < SEARCH_CACHE_MS) return hit.value;
    let value = null;
    try {
      const res = await fetchImpl(url, { headers: { Accept: 'application/json' } });
      if (res.ok) {
        const data = await res.json();
        const resources = (Array.isArray(data?.resources) ? data.resources : []).filter((e) => String(e?.name || '').trim());
        const items = resources.map(fromGlobalCatalog);
        for (const it of items) gcItems.set(it.id, it);
        const total = Number.isFinite(data?.resource_count) ? data.resource_count : Number.isFinite(data?.count) ? data.count : offset + items.length;
        value = { items, total, entries: resources };
      }
    } catch (err) {
      logError('Public catalog search failed', err);
    }
    // Failures are cached too (briefly the same 15 minutes), so a slow catalog isn't hammered by typing.
    searchCache.set(url, { at: Date.now(), value });
    return value;
  }

  /**
   * Live search over public IBM Cloud deployable architectures: `{ architectures, total, offset, limit,
   * nextOffset, live }`. When the Global Catalog can't be reached (or in demo mode) it searches the curated
   * set instead, so the picker still works.
   */
  async function searchPublicDAs({ q = '', offset = 0, limit = 20, consoleConfig = null } = {}) {
    const query = cleanQuery(q);
    const off = Math.max(0, Math.min(5000, Number.parseInt(offset, 10) || 0));
    const lim = Math.max(1, Math.min(50, Number.parseInt(limit, 10) || 20));
    const page = await globalCatalogPage({ q: query, offset: off, limit: lim });
    if (page) {
      const nextOffset = off + page.items.length < page.total && page.items.length ? off + page.items.length : null;
      return { architectures: markInTeam(page.items, consoleConfig), total: page.total, offset: off, limit: lim, nextOffset, live: true };
    }
    const words = query.toLowerCase().split(' ').filter(Boolean);
    const all = CURATED_IBM_ARCHITECTURES.map(withBadges).filter((c) => {
      const text = `${c.label} ${c.name} ${c.description} ${c.category}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
    const items = all.slice(off, off + lim);
    return { architectures: markInTeam(items, consoleConfig), total: all.length, offset: off, limit: lim, nextOffset: off + lim < all.length ? off + lim : null, live: false };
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
          const page = await globalCatalogPage({ q: candidate, offset: 0, limit: 10 });
          const entry = page?.items.find((i) => i.name.toLowerCase() === candidate.toLowerCase() || i.id.toLowerCase() === `gc-${candidate}`.toLowerCase());
          if (entry) {
            found = entry;
            break;
          }
        }
        if (found && !out.some((o) => o.name === found.name)) out.push({ ...found, categories: rec.categories, recommended: true });
      }
      recommendedCache = { at: Date.now(), value: out };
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
    const variations = [...new Set(live.map((v) => String(v?.flavor?.label || v?.flavor?.name || '').trim()).filter(Boolean))].slice(0, 10);
    const name = String(o.name).trim().slice(0, 80);
    const offeringId = String(o.id || name).replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 70);
    const latest = live[live.length - 1] || null;
    const item = {
      id: `cr-${offeringId}`,
      catalogId: COMMUNITY_CATALOG_ID,
      source: 'community',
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
        .filter((o) => !o.product_kind || o.product_kind === 'solution')
        .map(fromCommunityOffering)
        .sort((a, b) => a.label.localeCompare(b.label));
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
    const all = cache.items.filter((c) => {
      const text = `${c.label} ${c.name} ${c.description} ${c.variations.join(' ')} ${c.keywords.join(' ')}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
    const items = all.slice(off, off + lim);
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

  /** A community registry item's diagrams, from its latest version (the public version lookup needs no token). */
  async function communityArchitecture(item) {
    const fallback = { name: item.label, version: '', variations: item.variations, diagrams: [], catalogUrl: item.consoleUrl };
    if (config.demoMode || !item.versionLocator) return fallback;
    const key = `community:${item.versionLocator}`;
    const hit = archCache.get(key);
    if (hit && Date.now() - hit.at < ARCH_CACHE_MS) return hit.value;
    let value = fallback;
    try {
      const res = await fetchImpl(`${config.catalogApiUrl}/api/v1-beta/versions/${encodeURIComponent(item.versionLocator)}`, { headers: { Accept: 'application/json' } });
      if (res.ok) {
        const arch = architectureFromOffering(await res.json());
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
    const gc = gcItems.get(key);
    if (gc?.diagrams?.length) return { name: gc.label, version: '', variations: [], diagrams: gc.diagrams, catalogUrl: gc.consoleUrl };
    const arch = await getArchitecture(key).catch(() => null);
    return arch || (gc ? { name: gc.label, version: '', variations: [], diagrams: [], catalogUrl: gc.consoleUrl } : null);
  }

  /** The curated set with badges (the picker's offline list and getTeamCatalog's curatedOfferings). */
  async function listPublicCatalogDAs(consoleConfig = null) {
    return markInTeam(CURATED_IBM_ARCHITECTURES.map(withBadges), consoleConfig);
  }

  async function getTeamCatalog(consoleConfig = null) {
    const teamCatalogUrl = getTeamCatalogUrl();
    const livePrivate = await listLivePrivateOfferings();
    const privateOfferingsError = lastPrivateError;
    const savedTeamDAs = Array.isArray(consoleConfig?.teamCatalogDAs) ? consoleConfig.teamCatalogDAs : [];

    const mergedPrivate = [];
    const seen = new Set();
    const liveByName = new Map(livePrivate.map((o) => [String(o.name || '').toLowerCase(), o]));
    for (const item of [...savedTeamDAs, ...livePrivate]) {
      const key = String(item.name || item.id || '').toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const curated = curatedFor(item.id) || curatedFor(item.name);
      const hasExplicitHidden = Array.isArray(item.variables) && item.variables.some((v) => typeof v?.hidden === 'boolean');
      const vars = hasExplicitHidden ? item.variables : (curated?.variables || item.variables);
      const live = liveByName.get(String(item.name || '').toLowerCase());
      // One click comes from catalog data only: the live offering's configuration, else the curated entry.
      const oneClick = live ? { oneClick: live.oneClick, oneClickFlavors: live.oneClickFlavors } : curated ? withOneClick({}, curated) : { oneClick: false, oneClickFlavors: [] };
      mergedPrivate.push({
        ...(curated ? { version: curated.version, variations: curated.variations, diagrams: curated.diagrams } : {}),
        ...item,
        source: catalogSource(item, savedTeamDAs),
        ...(vars ? { variables: vars } : {}),
        ...oneClick,
        ...(live?.tags?.length ? { tags: live.tags } : {}),
        inTeamCatalog: true
      });
    }

    const publicDAs = await listPublicCatalogDAs(consoleConfig);

    return {
      teamCatalogId: config.teamCatalogId || null,
      teamCatalogUrl,
      // Catalog Management: where an Admin adds templates (Add product), versions and sharing.
      teamCatalogManageUrl: config.teamCatalogId
        ? `https://cloud.ibm.com/content-mgmt/catalogs/${encodeURIComponent(config.teamCatalogId)}`
        : 'https://cloud.ibm.com/content-mgmt/catalogs',
      privateOfferings: mergedPrivate,
      privateOfferingsError,
      curatedOfferings: publicDAs.map((d) => ({ ...d, source: 'ibm' }))
    };
  }

  async function addDaToTeamCatalog({ da, consoleConfig, actorEmail }) {
    if (!da || (!da.id && !da.name)) {
      throw httpError(400, 'Architecture id or name is required.');
    }
    const existing = Array.isArray(consoleConfig?.teamCatalogDAs) ? consoleConfig.teamCatalogDAs : [];
    const targetId = String(da.id || da.name).trim();
    const match = existing.find(
      (item) =>
        String(item.id || '').toLowerCase() === targetId.toLowerCase() ||
        String(item.name || '').toLowerCase() === String(da.name || '').toLowerCase()
    );
    if (match) {
      return { item: match, alreadyPresent: true, synced: false };
    }

    const curated = CURATED_IBM_ARCHITECTURES.find(
      (c) =>
        c.id.toLowerCase() === targetId.toLowerCase() ||
        c.name.toLowerCase() === String(da.name || '').toLowerCase()
    );
    const source = curated ? { ...curated, ...da } : da;

    let privateOfferingId = '';
    let synced = false;
    if (!config.demoMode && iamClient?.isConfigured() && config.teamCatalogId) {
      try {
        const token = await iamClient.getAccessToken();
        const resp = await fetchImpl(
          `${config.catalogApiUrl}/api/v1-beta/catalogs/${encodeURIComponent(config.teamCatalogId)}/offerings`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
              Accept: 'application/json'
            },
            body: JSON.stringify({
              name: String(source.name || targetId).slice(0, 80),
              label: String(source.label || source.name || targetId).slice(0, 90),
              short_description: String(source.description || '').slice(0, 220),
              catalog_id: config.teamCatalogId,
              metadata: {
                source_url: source.consoleUrl || '',
                source_catalog_id: source.catalogId || 'ibm-cloud-public'
              }
            })
          }
        );
        if (resp.ok) {
          const created = await resp.json();
          privateOfferingId = String(created?.id || '');
          synced = true;
        }
      } catch (err) {
        logError('Team catalog offering creation failed (keeping workspace entry)', err);
      }
    }

    const variables = Array.isArray(source.variables) && source.variables.length
      ? normalizeCatalogConfigVars(source.variables)
      : normalizeCatalogConfigVars([{ key: 'prefix', label: 'Prefix', default: 'team', required: false, hidden: false }]);
    const entry = {
      id: String(source.id || targetId).replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 80),
      catalogId: config.teamCatalogId || source.catalogId || 'ibm-cloud-curated',
      name: String(source.name || targetId).trim().slice(0, 80),
      label: String(source.label || source.name || targetId).trim().slice(0, 90),
      description: String(source.description || '').trim().slice(0, 220),
      category: String(source.category || 'Architecture').trim().slice(0, 48),
      flavor: String(source.flavor || 'Standard').trim().slice(0, 48),
      region: String(source.region || config.region || 'us-south').trim().slice(0, 32),
      costTier: String(source.costTier || 'Usage-based').trim().slice(0, 40),
      consoleUrl: source.consoleUrl || 'https://cloud.ibm.com/catalog/architecture/deployable-architectures',
      addedBy: String(actorEmail || 'Admin').slice(0, 120),
      addedAt: new Date().toISOString(),
      privateOfferingId,
      ...(source.source === 'community' ? { source: 'community' } : {}),
      ...(source.ephemeral === true ? { ephemeral: true } : {}),
      variables
    };

    return { item: entry, alreadyPresent: false, synced };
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
    if (!config.demoMode && iamClient?.isConfigured() && config.teamCatalogId && target.privateOfferingId) {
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
      try {
        if (!found) {
          const created = await importVersion(null, o, flavors[0]);
          for (const f of flavors.slice(1)) await importVersion(created?.id, o, f);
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
        results.push({ name: o.name, action: added ? 'version-added' : 'unchanged', version });
      } catch (err) {
        logError(`Team catalog sync failed for ${o.name}`, err);
        results.push({ name: o.name, action: 'failed', error: "IBM Cloud didn't accept this offering; check its source URL and version." });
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

  return {
    getArchitecture,
    resolveProjectArchitectures,
    syncRepoOfferings,
    getTeamCatalog,
    listPublicCatalogDAs,
    searchPublicDAs,
    searchCommunityDAs,
    recommendedDAs,
    previewArchitecture,
    addDaToTeamCatalog,
    removeDaFromTeamCatalog
  };
}
