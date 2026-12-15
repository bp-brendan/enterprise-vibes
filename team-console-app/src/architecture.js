// Live architecture: each project's deployed resources as a graph, read from the latest Terraform state of its
// configurations' Schematics workspaces (public Schematics API, through IBM Cloud Projects), or from the Projects
// API's resource list when the state can't be read. Only safe fields survive: type, name, module, id or CRN,
// region, dependencies and status. Attribute values, outputs and sensitive attributes never leave sanitizeState().
import { keywordsForResourceType } from './services/statusMatch.js';
import { DEFAULT_DIAGRAM_STYLE, laneOverride, layoutGraph, parseDiagramStyle, renderSvg, toMermaid, toText } from '../public/architectureLayout.js';
import { httpError, logError } from './errors.js';

export const DIAGRAM_SKILL = 'carbon-diagram-style';
export const MAX_NODES = 150;
export const DESCRIPTION_PREFIX = 'Live architecture:';
export const MAX_DESCRIPTION = 1024;

/**
 * IAM and policy plumbing: collapsed into one side group ("Access and policies") instead of drawn as nodes. Terraform
 * helpers (time, random, null…) join it as "Terraform helpers".
 */
const PLUMBING = [
  { re: /^ibm_iam_authorization_policy/, label: 'service authorizations' },
  { re: /^ibm_iam_(access_group|trusted_profile|service|user)_(policy|members|claim_rule|link|identity)|^ibm_iam_.*policy|^ibm_iam_access_group_(members|account_settings)/, label: 'IAM policies' },
  { re: /^ibm_resource_key$|^ibm_iam_(api_key|service_api_key|service_id)$/, label: 'credentials' },
  { re: /^ibm_resource_tag$|^ibm_.*_tag(s|_attachment)?$/, label: 'tags' },
  { re: /^ibm_cbr_/, label: 'context-based restrictions' },
  { re: /^(time|random|null|terraform_data|local|external|tls|http)_|^null_resource$|^terraform_data$/, label: 'Terraform helpers' }
];

/**
 * Curated Terraform type → function lane and icon, first match wins. Lanes are functions (never products); the
 * product name for a node comes from the status service map (keywordsForResourceType), so it stays one table.
 */
export const CLASSIFICATION = [
  { re: /^ibm_is_(security_group|network_acl)/, lane: 'Security', icon: 'security' },
  { re: /^ibm_is_(instance|bare_metal|dedicated_host|placement_group)/, lane: 'Compute', icon: 'infrastructure' },
  { re: /^ibm_is_(volume|share|snapshot|backup_policy)/, lane: 'Storage', icon: 'storage' },
  { re: /^ibm_is_/, lane: 'Networking', icon: 'network' },
  { re: /^ibm_(tg|dl|dns|cis|cdn|lb|network|subnet|vpn|private_dns|ipsec)_?/, lane: 'Networking', icon: 'network' },
  { re: /^ibm_code_engine_/, lane: 'Compute', icon: 'compute' },
  { re: /^ibm_container_|^ibm_satellite_|^kubernetes_|^helm_release$/, lane: 'Compute', icon: 'kubernetes' },
  { re: /^ibm_cr_/, lane: 'Compute', icon: 'registry' },
  { re: /^ibm_pi_|^ibm_function_|^ibm_compute_/, lane: 'Compute', icon: 'compute' },
  { re: /^ibm_cos_|^ibm_database|^ibm_cloudant|^ibm_storage_/, lane: 'Storage', icon: 'storage' },
  { re: /watsonx|machine_learning|^ibm_pm|^ibm_watson/, lane: 'AI', icon: 'ai' },
  { re: /^ibm_(kms|kp|hpcs|sm|secrets_manager|appid|scc|en_destination_smtp|iam_trusted_profile$|iam_access_group$|iam_custom_role)/, lane: 'Security', icon: 'security' },
  { re: /^ibm_(logs|atracker|ob_|metrics_router|logs_router)|monitoring|^ibm_cloud_logs/, lane: 'Observability', icon: 'observability' },
  { re: /^ibm_(event_streams|en_|mq|api_gateway|app_config|cd_|toolchain)/, lane: 'Integration', icon: 'integration' },
  { re: /^ibm_(schematics|project)/, lane: 'Integration', icon: 'automation' }
];

/** Catalog service names (CRN segment 4) for generic `ibm_resource_instance` resources. */
const SERVICE_LANES = [
  { re: /^cloud-object-storage$|^databases-for-|^cloudantnosqldb$|^dashdb|^messages-for/, lane: 'Storage', icon: 'storage' },
  { re: /^pm-20$|^data-science-experience$|watsonx|^conversation$|^natural-language|^speech-to-text$|^text-to-speech$|^lakehouse$/, lane: 'AI', icon: 'ai' },
  { re: /^kms$|^hs-crypto$|^secrets-manager$|^appid$|^compliance$/, lane: 'Security', icon: 'security' },
  { re: /^logs$|^logdna|^sysdig-|^atracker$|^logs-router$|^metrics-router$/, lane: 'Observability', icon: 'observability' },
  { re: /^messagehub$|^event-notifications$|^mqcloud$|^apiconnect$|^apprapp$|^continuous-delivery$/, lane: 'Integration', icon: 'integration' },
  { re: /^codeengine$|^containers-kubernetes$|^container-registry$/, lane: 'Compute', icon: 'compute' },
  { re: /^is$|^transit$|^dns-svcs$|^internet-svcs$|^directlink$/, lane: 'Networking', icon: 'network' }
];

/** Product names for common types the status map has no entry for. */
const EXTRA_PRODUCTS = { ibm_iam_trusted_profile: 'IAM trusted profile', ibm_iam_access_group: 'IAM access group', ibm_iam_custom_role: 'IAM custom role' };

export function crnService(crn) {
  return String(crn || '').split(':')[4] || '';
}

/** The side-group label when a type is IAM/policy plumbing, else ''. */
export function plumbingLabel(type) {
  const t = String(type || '').toLowerCase();
  return PLUMBING.find((p) => p.re.test(t))?.label || '';
}

/** Lane, icon and product name for a resource type (and its CRN's service), with the skill's overrides first. */
export function classifyResource(type, { crn = '', style = DEFAULT_DIAGRAM_STYLE } = {}) {
  const t = String(type || '').toLowerCase();
  const svc = crnService(crn).toLowerCase();
  const curated = keywordsForResourceType(t);
  const product = !curated.fuzzy && curated.label ? curated.label : (svc && !keywordsForResourceType(svc).fuzzy ? keywordsForResourceType(svc).label : EXTRA_PRODUCTS[t] || '');
  const hit = CLASSIFICATION.find((c) => c.re.test(t)) || (svc ? SERVICE_LANES.find((c) => c.re.test(svc)) : null);
  const override = laneOverride(t, style);
  const lane = override || hit?.lane || 'Other';
  const iconByLane = { Networking: 'network', Compute: 'compute', Storage: 'storage', AI: 'ai', Integration: 'integration', Security: 'security', Observability: 'observability', Other: 'other' };
  return { lane, icon: override ? iconByLane[lane] : hit?.icon || 'other', product };
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9:._/-]{0,199}$/;
const SAFE_CRN = /^crn:v1:[A-Za-z0-9:._/-]{1,300}$/;
const SAFE_REGION = /^[a-z]{2}-[a-z]+(-\d)?$|^global$/;
const SAFE_NAME = /^[A-Za-z0-9_.-]{1,128}$/;
const SAFE_MODULE = /^module\.[A-Za-z0-9_.\-[\]"]{1,300}$/;

/** True when an instance marks `attr` as sensitive (Terraform 0.15+ path lists, both encodings). */
function isSensitive(instance, attr) {
  for (const p of Array.isArray(instance?.sensitive_attributes) ? instance.sensitive_attributes : []) {
    const first = Array.isArray(p) ? p[0] : p?.path?.[0] || p;
    const v = typeof first === 'string' ? first : first?.value;
    if (v === attr) return true;
  }
  return false;
}

/** module.a["k"].module.b[0] → module.a.module.b: for_each keys and count indexes are values, so they go. */
function stripIndexes(address) {
  return String(address || '').replace(/\[[^\]]*\]/g, '');
}

/**
 * A Terraform state (v4 JSON) reduced to safe fields: one entry per managed resource with address, type, name,
 * module, instance count, id (IBM types only, never when sensitive), CRN, region, dependencies (addresses, indexes
 * stripped) and status (tainted). Data sources, outputs, attribute values and sensitive attributes are dropped.
 */
export function sanitizeState(state) {
  const out = [];
  const seen = new Set();
  for (const r of Array.isArray(state?.resources) ? state.resources : []) {
    if (!r || (r.mode && r.mode !== 'managed')) continue;
    const type = String(r.type || '');
    const name = String(r.name || '');
    if (!/^[a-z0-9_]{1,80}$/.test(type) || !SAFE_NAME.test(name)) continue;
    const module = typeof r.module === 'string' && SAFE_MODULE.test(r.module) ? stripIndexes(r.module) : '';
    const address = `${module ? `${module}.` : ''}${type}.${name}`;
    if (seen.has(address)) continue;
    seen.add(address);
    const instances = Array.isArray(r.instances) ? r.instances : [];
    const first = instances[0] || {};
    const attrs = first.attributes && typeof first.attributes === 'object' ? first.attributes : {};
    const crnRaw = [attrs.crn, attrs.resource_crn].find((v) => typeof v === 'string');
    const crn = crnRaw && SAFE_CRN.test(crnRaw) && !isSensitive(first, 'crn') && !isSensitive(first, 'resource_crn') ? crnRaw : '';
    const id = type.startsWith('ibm_') && typeof attrs.id === 'string' && SAFE_ID.test(attrs.id) && !isSensitive(first, 'id') ? attrs.id : '';
    const regionRaw = String(crn.split(':')[5] || (typeof attrs.region === 'string' ? attrs.region : '') || (typeof attrs.location === 'string' ? attrs.location : '')).toLowerCase();
    const deps = new Set();
    for (const inst of instances) {
      for (const d of Array.isArray(inst?.dependencies) ? inst.dependencies : []) {
        const dep = stripIndexes(d);
        if (typeof d === 'string' && !/(^|\.)data\./.test(dep) && dep !== address && dep.length <= 400) deps.add(dep);
      }
    }
    out.push({
      address,
      type,
      name,
      ...(module ? { module } : {}),
      count: Math.max(1, instances.length),
      ...(id ? { id } : {}),
      ...(crn ? { crn } : {}),
      ...(SAFE_REGION.test(regionRaw) ? { region: regionRaw } : {}),
      dependencies: [...deps].sort(),
      ...(instances.some((i) => i?.status === 'tainted') ? { status: 'tainted' } : {})
    });
  }
  return out;
}

/** A console link for a node: the service instance page for a CRN, else the project's configurations. */
export function nodeConsoleUrl(node, projectId) {
  const svc = crnService(node.crn);
  if (node.crn && svc && /^[a-z0-9-]{2,64}$/.test(svc)) return `https://cloud.ibm.com/services/${encodeURIComponent(svc)}/${encodeURIComponent(node.crn)}`;
  return `https://cloud.ibm.com/projects/${encodeURIComponent(projectId || '')}/configurations`;
}

/**
 * The graph from sanitized resources: drawable nodes with lane, icon and product, dependency edges (dependent →
 * dependency, bridged through collapsed plumbing), and the plumbing side group. Deterministic for the same input.
 */
export function buildGraph(resources, { style = DEFAULT_DIAGRAM_STYLE, projectId = '', configName = '' } = {}) {
  const list = (Array.isArray(resources) ? resources : []).slice().sort((a, b) => (a.address < b.address ? -1 : a.address > b.address ? 1 : 0));
  const nodes = [];
  const plumbing = new Map();
  const plumbingItems = [];
  const deps = new Map();
  for (const r of list) {
    const id = `${configName ? `${configName}:` : ''}${r.address}`;
    deps.set(id, (r.dependencies || []).map((d) => `${configName ? `${configName}:` : ''}${d}`));
    const label = plumbingLabel(r.type);
    if (label) {
      plumbing.set(label, (plumbing.get(label) || 0) + 1);
      plumbingItems.push({ id, type: r.type, name: r.name });
      continue;
    }
    const cls = classifyResource(r.type, { crn: r.crn, style });
    const node = {
      id,
      address: r.address,
      type: r.type,
      name: r.name,
      ...(r.module ? { module: r.module } : {}),
      ...(configName ? { config: configName } : {}),
      lane: cls.lane,
      icon: cls.icon,
      product: cls.product,
      region: r.region || 'global',
      ...(r.crn ? { crn: r.crn } : {}),
      ...(r.id ? { resourceId: r.id } : {}),
      count: r.count || 1,
      status: r.status || 'active'
    };
    node.consoleUrl = nodeConsoleUrl(node, projectId);
    nodes.push(node);
  }
  const drawn = new Set(nodes.map((n) => n.id));
  const plumbingIds = new Set(plumbingItems.map((p) => p.id));
  const edges = new Map();
  for (const n of nodes) {
    // Walk through plumbing (an app → its authorization policy → the bucket becomes app → bucket).
    const stack = [...(deps.get(n.id) || [])];
    const seen = new Set();
    while (stack.length) {
      const d = stack.pop();
      if (seen.has(d)) continue;
      seen.add(d);
      if (drawn.has(d) && d !== n.id) edges.set(`${n.id}>${d}`, { from: n.id, to: d });
      else if (plumbingIds.has(d)) stack.push(...(deps.get(d) || []));
    }
  }
  return {
    nodes: nodes.slice(0, MAX_NODES),
    edges: [...edges.values()].filter((e) => drawn.has(e.from) && drawn.has(e.to)).sort((a, b) => (`${a.from}>${a.to}` < `${b.from}>${b.to}` ? -1 : 1)),
    plumbing: { count: plumbingItems.length, groups: [...plumbing.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || (a.label < b.label ? -1 : 1)), items: plumbingItems.slice(0, 50).map(({ type, name }) => ({ type, name })) },
    ...(nodes.length > MAX_NODES ? { truncated: nodes.length - MAX_NODES } : {})
  };
}

/** Nodes from the Projects API resource list (no Terraform state): no dependencies, so no edges. */
export function resourcesFromProjects(resources = []) {
  return (Array.isArray(resources) ? resources : []).map((r, i) => {
    const name = SAFE_NAME.test(String(r.name || '')) ? String(r.name) : `resource-${i + 1}`;
    const type = /^[a-z0-9_-]{1,80}$/.test(String(r.type || '')) ? String(r.type) : 'resource';
    return {
      address: `${type}.${name}`,
      type,
      name,
      count: 1,
      ...(r.crn && SAFE_CRN.test(r.crn) ? { crn: r.crn } : {}),
      ...(SAFE_REGION.test(String(r.region || '')) ? { region: r.region } : {}),
      dependencies: [],
      ...(r.status && r.status !== 'active' ? { status: String(r.status).slice(0, 20) } : {})
    };
  });
}

/** Mark drift and incidents on nodes: drift from the project's attention items, incidents from IBM Cloud notices. */
export function annotate(graph, { needsAttention = [], notices = [] } = {}) {
  const drift = (needsAttention || []).map((n) => String(n?.message || n?.event_id || n || '')).filter((m) => /drift/i.test(m));
  const words = (t) => String(t || '').replace(/^ibm_(is_)?/, '').split('_').filter((w) => w.length > 2);
  // Each drift message marks its best match: a node named in it, else the most specific type phrase ("security group rule").
  const score = (n, m) => {
    const low = m.toLowerCase();
    if (String(n.name).length >= 4 && (low.includes(String(n.name).toLowerCase().replace(/_/g, ' ')) || low.includes(String(n.name).toLowerCase()))) return 1000;
    const phrase = words(n.type).join(' ');
    return phrase && low.includes(phrase) ? phrase.length : 0;
  };
  for (const m of drift) {
    const best = Math.max(0, ...graph.nodes.map((n) => score(n, m)));
    if (best) for (const n of graph.nodes) if (score(n, m) === best) n.drift = m.slice(0, 200);
  }
  for (const n of graph.nodes) {
    const kws = keywordsForResourceType(n.type).keywords.concat(n.crn ? keywordsForResourceType(crnService(n.crn)).keywords : []);
    const notice = (notices || []).find((x) => x?.matched && (x.tone === 'red' || x.kind === 'incident' || x.kind === 'degradation') && (x.services || []).some((s) => kws.includes(s)) && (!x.regions?.length || x.regions.includes('global') || x.regions.includes(n.region)));
    if (notice) n.incident = { title: String(notice.title || '').slice(0, 200), url: String(notice.url || '') };
  }
  return {
    ...graph,
    badges: {
      drift: drift.length ? { count: drift.length, messages: drift.slice(0, 5) } : null,
      incidents: graph.nodes.filter((n) => n.incident).length
    }
  };
}

/** A project description with one "Live architecture: <link>" line added or replaced; every other line kept. */
export function withArchitectureLine(description, link) {
  const line = `${DESCRIPTION_PREFIX} ${link}`;
  const lines = String(description || '').split('\n');
  const i = lines.findIndex((l) => l.trim().startsWith(DESCRIPTION_PREFIX));
  if (i >= 0) lines[i] = line;
  else if (String(description || '').trim()) lines.push(line);
  else return line;
  return lines.join('\n');
}

/* ---------- demo states (DEMO_MODE and sample projects): synthetic, no real values ---------- */

const st = (type, name, deps = [], extra = {}) => ({ mode: 'managed', type, name, ...(extra.module ? { module: extra.module } : {}), instances: [{ attributes: { id: `${name}-id`, ...(extra.crn ? { crn: extra.crn } : {}), ...(extra.region ? { region: extra.region } : {}), secret_value: 'demo-secret-never-shown' }, sensitive_attributes: [[{ type: 'get_attr', value: 'secret_value' }]], dependencies: deps, ...(extra.status ? { status: extra.status } : {}) }] });
const dcrn = (svc, region, id) => `crn:v1:bluemix:public:${svc}:${region}:a/demo::${id}::`;
export const DEMO_STATES = {
  'prod-internal-radio': (r) => ({
    serial: 42,
    resources: [
      st('ibm_resource_instance', 'cos', [], { crn: dcrn('cloud-object-storage', 'global', 'cos'), region: 'global' }),
      st('ibm_cos_bucket', 'media', ['ibm_resource_instance.cos'], { crn: dcrn('cloud-object-storage', r, 'bucket'), region: r }),
      st('ibm_code_engine_project', 'radio', [], { crn: dcrn('codeengine', r, 'proj'), region: r }),
      st('ibm_code_engine_app', 'radio_app', ['ibm_code_engine_project.radio', 'ibm_iam_authorization_policy.ce_to_cos', 'ibm_code_engine_secret.cos'], { region: r, status: 'tainted' }),
      st('ibm_code_engine_secret', 'cos', ['ibm_code_engine_project.radio', 'ibm_resource_key.cos']),
      st('ibm_resource_key', 'cos', ['ibm_resource_instance.cos']),
      st('ibm_iam_authorization_policy', 'ce_to_cos', ['ibm_code_engine_project.radio', 'ibm_cos_bucket.media']),
      st('ibm_iam_trusted_profile', 'radio', []),
      st('ibm_iam_trusted_profile_policy', 'radio_cos', ['ibm_iam_trusted_profile.radio', 'ibm_resource_instance.cos']),
      st('ibm_resource_instance', 'logs', [], { crn: dcrn('logs', r, 'logs'), region: r }),
      st('ibm_atracker_target', 'radio', ['ibm_cos_bucket.media']),
      st('ibm_resource_instance', 'watsonx', [], { crn: dcrn('pm-20', r, 'wx'), region: r }),
      st('ibm_kms_key', 'root', [], { module: 'module.kms' }),
      st('random_string', 'suffix', [])
    ]
  }),
  'dev-sandbox-vpc': (r) => ({
    serial: 7,
    resources: [
      st('ibm_is_vpc', 'sandbox', [], { crn: dcrn('is', r, 'vpc'), region: r }),
      st('ibm_is_subnet', 'sandbox_subnet_1', ['ibm_is_vpc.sandbox', 'ibm_is_public_gateway.gw'], { region: r, status: 'tainted' }),
      st('ibm_is_public_gateway', 'gw', ['ibm_is_vpc.sandbox'], { region: r }),
      st('ibm_is_security_group', 'bastion', ['ibm_is_vpc.sandbox']),
      st('ibm_is_security_group_rule', 'ssh_in', ['ibm_is_security_group.bastion']),
      st('ibm_is_instance', 'bastion', ['ibm_is_subnet.sandbox_subnet_1', 'ibm_is_security_group.bastion'], { region: r }),
      st('ibm_is_floating_ip', 'bastion', ['ibm_is_instance.bastion'], { region: r }),
      st('ibm_is_flow_log', 'vpc', ['ibm_is_vpc.sandbox'])
    ]
  }),
  'stage-analytics-lake': (r) => ({
    serial: 19,
    resources: [
      st('ibm_resource_instance', 'cos', [], { crn: dcrn('cloud-object-storage', 'global', 'lake') }),
      st('ibm_cos_bucket', 'lake', ['ibm_resource_instance.cos', 'ibm_kms_key.lake'], { region: r }),
      st('ibm_kms_key', 'lake', ['ibm_resource_instance.kms']),
      st('ibm_resource_instance', 'kms', [], { crn: dcrn('kms', r, 'kms'), region: r }),
      st('ibm_resource_instance', 'lakehouse', ['ibm_cos_bucket.lake'], { crn: dcrn('lakehouse', r, 'lh'), region: r }),
      st('ibm_iam_access_group', 'readers', []),
      st('ibm_iam_access_group_policy', 'readers_cos', ['ibm_iam_access_group.readers', 'ibm_cos_bucket.lake'])
    ]
  }),
  'team-ai-gateway': (r) => ({
    serial: 11,
    resources: [
      st('ibm_code_engine_project', 'gw', [], { region: r }),
      st('ibm_code_engine_app', 'gateway', ['ibm_code_engine_project.gw', 'ibm_resource_instance.watsonx'], { region: r }),
      st('ibm_resource_instance', 'watsonx', [], { crn: dcrn('pm-20', r, 'wx'), region: r }),
      st('ibm_cos_bucket', 'audit', [], { region: r }),
      st('ibm_atracker_route', 'audit', ['ibm_cos_bucket.audit'])
    ]
  }),
  'edge-observability-hub': (r) => ({
    serial: 5,
    resources: [
      st('ibm_resource_instance', 'logs', [], { crn: dcrn('logs', r, 'logs'), region: r }),
      st('ibm_resource_instance', 'monitoring', [], { crn: dcrn('sysdig-monitor', r, 'mon'), region: r }),
      st('ibm_logs_router_tenant', 'hub', ['ibm_resource_instance.logs']),
      st('ibm_iam_trusted_profile', 'hub', [])
    ]
  })
};

/* ---------- service ---------- */

const CACHE_MS = 10 * 60 * 1000;

/**
 * Architecture for a project, cached per project and keyed by its configurations' state serials. The cache is
 * re-checked after a new deploy (the last-deploy time moved) or on demand (refresh). A new deploy also stores a
 * snapshot (SVG + JSON) in Teamspace's bucket (last 10 per project).
 */
export function createArchitectureService({ config, projectsService, store, statusService = null, now = () => Date.now() }) {
  const cache = new Map();

  async function diagramStyle() {
    try {
      const skill = await store.getSkill(DIAGRAM_SKILL);
      if (skill?.enabled) return parseDiagramStyle(skill.content);
      return { style: parseDiagramStyle('').style, warnings: [], source: skill ? 'disabled' : 'default' };
    } catch {
      return { style: parseDiagramStyle('').style, warnings: [], source: 'default' };
    }
  }

  async function readStates(proj) {
    if (config.demoMode || proj.sample) {
      const make = DEMO_STATES[String(proj.name).replace(/^sample-/, '')];
      if (!make) return { source: 'none', configs: [] };
      const s = make(proj.region || 'us-south');
      return { source: 'terraform-state', configs: [{ id: `${proj.id}-cfg`, name: 'main', workspaceId: `demo-${proj.id}`, serial: s.serial, resources: sanitizeState(s) }] };
    }
    if (!projectsService.readArchitectureStates) return { source: 'none', configs: [] };
    return projectsService.readArchitectureStates(proj.id);
  }

  async function snapshot(projectId, value, style) {
    if (!store.saveArchitectureSnapshot) return;
    const layout = layoutGraph(value, style);
    const svg = renderSvg(layout, style, { title: `${value.project.name} architecture`, description: toText(value, style).split('\n')[0] });
    await store.saveArchitectureSnapshot(projectId, { stateKey: value.stateKey, at: value.generatedAt, json: JSON.stringify(publicView(value), null, 2), svg }).catch((err) => logError('Architecture snapshot', err));
  }

  /** The member view: no workspace IDs, serials or snapshot list. */
  function publicView(v) {
    const { admin, stateKey, ...rest } = v;
    return rest;
  }

  async function build(proj, resources, style) {
    const states = await readStates(proj).catch((err) => (logError(`Architecture state for ${proj.id}`, err), { source: 'none', configs: [] }));
    const usable = (states.configs || []).filter((c) => Array.isArray(c.resources));
    let graph;
    let source;
    const multi = usable.length > 1;
    if (usable.length) {
      const parts = usable.map((c) => buildGraph(c.resources, { style, projectId: proj.id, configName: multi ? c.name : '' }));
      graph = {
        nodes: parts.flatMap((p) => p.nodes).slice(0, MAX_NODES),
        edges: parts.flatMap((p) => p.edges),
        plumbing: {
          count: parts.reduce((a, p) => a + p.plumbing.count, 0),
          groups: Object.entries(parts.flatMap((p) => p.plumbing.groups).reduce((m, g) => ({ ...m, [g.label]: (m[g.label] || 0) + g.count }), {})).map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || (a.label < b.label ? -1 : 1)),
          items: parts.flatMap((p) => p.plumbing.items).slice(0, 50)
        }
      };
      source = 'terraform-state';
    } else {
      const fromProjects = (resources?.configs || []).flatMap((c) => resourcesFromProjects(c.resources || []));
      graph = buildGraph(fromProjects, { style, projectId: proj.id });
      source = fromProjects.length ? 'projects-resources' : 'none';
    }
    // Live status from the Projects resource list where the CRN matches.
    const statusByCrn = new Map((resources?.configs || []).flatMap((c) => c.resources || []).filter((r) => r.crn).map((r) => [r.crn, r.status]));
    for (const n of graph.nodes) if (n.crn && statusByCrn.get(n.crn) && n.status === 'active') n.status = statusByCrn.get(n.crn);
    let notices = [];
    if (statusService?.getIbmCloudStatus) {
      const st2 = await statusService.getIbmCloudStatus({ projects: [proj], resourcesByProject: resources ? { [proj.id]: resources } : {} }).catch(() => null);
      notices = (st2?.notices || []).filter((n) => !n.affects?.length || n.affects.some((a) => a.project === proj.name));
    }
    const annotated = annotate(graph, { needsAttention: proj.needsAttentionState, notices });
    const stateKey = usable.map((c) => `${c.id}:${c.serial ?? '?'}`).join(',') || `resources:${graph.nodes.length}`;
    return {
      project: { id: proj.id, name: proj.name, region: proj.region, status: proj.status, statusLabel: proj.statusLabel, consoleUrl: proj.consoleUrl || `https://cloud.ibm.com/projects/${encodeURIComponent(proj.id)}` },
      source,
      generatedAt: new Date(now()).toISOString(),
      configs: (resources?.configs || []).map((c) => ({ name: c.name, state: c.state, ...(c.lastDeploy ? { lastDeploy: c.lastDeploy } : {}) })),
      ...annotated,
      stateKey,
      admin: {
        workspaces: (states.configs || []).filter((c) => c.workspaceId).map((c) => ({ config: c.name, workspaceId: c.workspaceId, serial: c.serial ?? null, url: `https://cloud.ibm.com/schematics/workspaces/${encodeURIComponent(c.workspaceId)}` })),
        stateKey,
        ...(states.errors?.length ? { errors: states.errors.slice(0, 5) } : {})
      }
    };
  }

  /** The graph for a project. `admin` adds workspace links, serials and snapshots; `refresh` re-reads the state. */
  async function getArchitecture(projectId, { admin = false, refresh = false } = {}) {
    const key = String(projectId || '').trim();
    let projects;
    try {
      projects = await projectsService.listProjects();
    } catch (err) {
      if (err?.code === 'projects_unavailable') throw httpError(503, err.message, { expose: true });
      throw err;
    }
    const proj = projects.find((p) => p.id === key || p.name === key);
    if (!proj) throw httpError(404, `Project not found: ${key}`);
    const [resources, styleInfo] = await Promise.all([
      projectsService.getProjectResources ? projectsService.getProjectResources(proj.id).catch(() => null) : null,
      diagramStyle()
    ]);
    const deployKey = JSON.stringify((resources?.configs || []).map((c) => [c.id, c.state, c.lastDeploy?.at || '']));
    const styleKey = JSON.stringify(styleInfo.style);
    const hit = cache.get(proj.id);
    let value;
    if (hit && !refresh && hit.deployKey === deployKey && hit.styleKey === styleKey && now() - hit.at < CACHE_MS) {
      value = hit.value;
    } else {
      const built = await build(proj, resources, styleInfo.style);
      // Same state serials: keep the cached graph (the picture didn't change), just note the check.
      value = hit && hit.value.stateKey === built.stateKey && hit.styleKey === styleKey ? { ...built, generatedAt: hit.value.generatedAt } : built;
      const newDeploy = !hit || hit.deployKey !== deployKey || hit.value.stateKey !== built.stateKey;
      cache.set(proj.id, { value, deployKey, styleKey, at: now() });
      if (newDeploy && value.source !== 'none') await snapshot(proj.id, value, styleInfo.style);
    }
    const out = { ...publicView(value), style: styleInfo.style, styleSource: styleInfo.source, ...(styleInfo.warnings.length ? { styleWarnings: styleInfo.warnings } : {}) };
    if (admin) {
      const snapshots = store.listArchitectureSnapshots ? await store.listArchitectureSnapshots(proj.id).catch(() => []) : [];
      out.admin = { ...value.admin, snapshots };
    }
    return out;
  }

  return { getArchitecture, diagramStyle, invalidate: (id) => cache.delete(id) };
}

export { toMermaid, toText, layoutGraph, renderSvg };
