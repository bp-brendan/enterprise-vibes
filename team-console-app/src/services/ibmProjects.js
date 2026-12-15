import { httpError, logError } from '../errors.js';
import { keepUpstream, upstreamDetails, upstreamError } from '../upstream.js';
import { asOutage } from '../outage.js';
import { sanitizeState } from '../architecture.js';
import { EXPIRES_TAG, OWNER_TAG, formatExpiry, selfDestructFromTags, stickyResourcesFromState } from '../ephemeral.js';

const DEMO_PROJECTS = [
  {
    id: 'proj-radio',
    name: 'prod-internal-radio',
    region: 'us-south',
    configCount: 2,
    status: 'deploy_failed',
    statusLabel: 'Deploy failed',
    statusTone: 'red',
    needsAttentionState: [{ event_id: 'deploy_failed', message: 'Last deployment failed in us-south' }],
    consoleUrl: 'https://cloud.ibm.com/projects/proj-radio',
    architectures: [{ configName: 'radio-app', locatorId: 'ibm-cloud-curated.da-enterprise-vibes' }],
    outputs: [
      { key: 'app_url', value: 'radio.us-south.codeengine.app', sensitive: false },
      { key: 'catalog_id', value: '94f2-a10b-08c2', sensitive: false },
      { key: 'cos_bucket', value: 'prod-radio-media-us-south', sensitive: false },
      { key: 'ce_project_id', value: 'ce-94f2a10b-8821', sensitive: false },
      { key: 'trusted_profile_id', value: 'Profile-4a8e9102-cc11', sensitive: false },
      { key: 'vpc_id', value: 'r006-71c92a40-e11b', sensitive: false },
      { key: 'log_endpoint', value: 'logs.us-south.logging.cloud.ibm.com', sensitive: false },
      { key: 'metrics_url', value: 'https://us-south.monitoring.cloud.ibm.com/radio', sensitive: false }
    ]
  },
  {
    id: 'proj-sandbox',
    name: 'dev-sandbox-vpc',
    region: 'us-east',
    configCount: 1,
    status: 'needs_attention',
    statusLabel: 'Needs attention',
    statusTone: 'yellow',
    needsAttentionState: [{ event_id: 'drift_detected', message: 'drift detected on security group rule' }],
    consoleUrl: 'https://cloud.ibm.com/projects/proj-sandbox',
    outputs: [
      { key: 'vpc_id', value: 'r014-882a-41f2', sensitive: false },
      { key: 'subnet_cidr', value: '10.240.0.0/24', sensitive: false },
      { key: 'public_gateway_ip', value: '169.62.41.108', sensitive: false },
      { key: 'bastion_endpoint', value: 'bastion.dev-sandbox.us-east.internal', sensitive: false }
    ]
  },
  {
    id: 'proj-lake',
    name: 'stage-analytics-lake',
    region: 'eu-de',
    configCount: 3,
    status: 'deployed',
    statusLabel: 'Deployed',
    statusTone: 'green',
    needsAttentionState: [],
    consoleUrl: 'https://cloud.ibm.com/projects/proj-lake',
    outputs: [
      { key: 'cos_bucket', value: 'stage-data-lake', sensitive: false },
      { key: 'spark_cluster', value: 'spk-770x', sensitive: false },
      { key: 'metastore_uri', value: 'thrift://hms.eu-de.analytics.internal:9083', sensitive: false },
      { key: 'iceberg_warehouse', value: 's3a://stage-data-lake/warehouse', sensitive: false },
      { key: 'query_endpoint', value: 'https://eu-de.dataengine.cloud.ibm.com/v3/sql', sensitive: false },
      { key: 'iam_access_group', value: 'AccessGroupId-stage-lake-readers', sensitive: false }
    ]
  },
  {
    id: 'proj-ai-gateway',
    name: 'team-ai-gateway',
    region: 'us-south',
    configCount: 2,
    status: 'deployed',
    statusLabel: 'Deployed',
    statusTone: 'green',
    needsAttentionState: [],
    consoleUrl: 'https://cloud.ibm.com/projects/proj-ai-gateway',
    outputs: [
      { key: 'gateway_url', value: 'https://ai-gw.us-south.codeengine.app', sensitive: false },
      { key: 'watsonx_project_id', value: 'wx-91e4b2c0-7d12', sensitive: false },
      { key: 'model_id', value: 'ibm/granite-4-h-small', sensitive: false },
      { key: 'cos_audit_bucket', value: 'team-ai-gateway-audit', sensitive: false }
    ]
  },
  {
    id: 'proj-observe-hub',
    name: 'edge-observability-hub',
    region: 'eu-gb',
    configCount: 2,
    status: 'deployed',
    statusLabel: 'Deployed',
    statusTone: 'green',
    needsAttentionState: [],
    consoleUrl: 'https://cloud.ibm.com/projects/proj-observe-hub',
    outputs: [
      { key: 'logs_router_endpoint', value: 'logs.eu-gb.logging.cloud.ibm.com', sensitive: false },
      { key: 'metrics_url', value: 'https://eu-gb.monitoring.cloud.ibm.com/hub', sensitive: false },
      { key: 'trusted_profile_id', value: 'Profile-7c12d9e0-44ab', sensitive: false }
    ]
  },
  {
    id: 'proj-retail',
    name: 'retail-platform-prod',
    region: 'us-south',
    configCount: 1,
    status: 'needs_attention',
    statusLabel: 'Needs attention',
    statusTone: 'yellow',
    needsAttentionState: [{ event_id: 'drift_detected', message: 'Drift detected: security group rule bastion_ssh_in was changed outside Terraform (port 22 opened to 0.0.0.0/0)' }],
    consoleUrl: 'https://cloud.ibm.com/projects/proj-retail',
    architectures: [{ configName: 'retail-platform', locatorId: 'ibm-cloud-curated.da-retail-platform' }],
    outputs: [
      { key: 'api_url', value: 'https://api.shop.teamspace.example', sensitive: false },
      { key: 'storefront_url', value: 'https://www.shop.teamspace.example', sensitive: false },
      { key: 'cluster_ingress', value: 'retail-ocp-prod.us-south.containers.appdomain.example', sensitive: false },
      { key: 'event_streams_brokers', value: 'broker-0.retail-es.us-south.eventstreams.example:9093,broker-1.retail-es.us-south.eventstreams.example:9093', sensitive: false },
      { key: 'postgres_host', value: 'retail-pg.private.us-south.databases.example:31432', sensitive: false },
      { key: 'dr_region', value: 'us-east', sensitive: false },
      { key: 'transit_gateway_id', value: 'tg-0000-retail-demo', sensitive: false },
      { key: 'postgres_admin_password', value: '••••••••', sensitive: true }
    ]
  }
];

/** Who created each demo project (IAM IDs of the demo team; the gateway was created by automation, so it has no owner). */
const DEMO_CREATED_BY = {
  'proj-radio': 'IBMid-6620002MK',
  'proj-sandbox': 'IBMid-6620003PR',
  'proj-lake': 'IBMid-6620004MD',
  'proj-ai-gateway': 'iam-ServiceId-7f1c2b0e-demo',
  'proj-observe-hub': 'IBMid-6620001BF',
  'proj-retail': 'IBMid-6620005EV'
};

export const PROJECTS_UNAVAILABLE_MESSAGE = "Can't reach IBM Cloud Projects right now.";

/** Outside demo mode, a missing or failing Projects API is reported honestly instead of falling back to sample data. */
export function projectsUnavailableError(detail = '') {
  const err = httpError(503, PROJECTS_UNAVAILABLE_MESSAGE, { expose: true });
  err.code = 'projects_unavailable';
  if (detail) err.detail = detail;
  return err;
}

/**
 * For callers that should keep working without projects (status pulse, Ask, agent docs):
 * returns { projects, error } instead of throwing when Projects can't be reached.
 */
export async function safeListProjects(projectsService) {
  try {
    return { projects: await projectsService.listProjects(), error: null };
  } catch (err) {
    if (err?.code === 'projects_unavailable') return { projects: [], error: err.message };
    throw err;
  }
}

/** IBM Cloud Projects states in plain words ("deploy_failed" → "Deploy failed"), for every place people read them. */
const STATE_WORDS = {
  deploy_failed: 'Deploy failed',
  deploying_failed: 'Deploy failed',
  installed_failed: 'Install failed',
  deleting_failed: 'Delete failed',
  uninstalling_failed: 'Uninstall failed',
  undeploying_failed: 'Undeploy failed',
  undeploy_failed: 'Undeploy failed',
  validating_failed: 'Validation failed',
  validated: 'Validated',
  validating: 'Validating',
  deploying: 'Deploying',
  deployed: 'Deployed',
  installed: 'Installed',
  installing: 'Installing',
  approved: 'Approved',
  draft: 'Draft',
  deleted: 'Deleted',
  deleting: 'Deleting',
  undeploying: 'Undeploying',
  needs_attention: 'Needs attention',
  applied: 'Applied',
  apply_failed: 'Apply failed',
  superseded: 'Superseded'
};
export function stateLabel(state) {
  const k = String(state || '').trim().toLowerCase();
  if (!k) return 'Unknown';
  if (STATE_WORDS[k]) return STATE_WORDS[k];
  const words = k.replace(/[_-]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function classifyProjectState(configs = []) {
  const states = configs.map((c) => String(c?.state || '').toLowerCase());
  const attention = [];
  for (const c of configs) {
    if (Array.isArray(c?.needs_attention_state)) {
      for (const item of c.needs_attention_state) {
        attention.push({
          configName: c.name || c.id,
          event_id: item.event_id || 'attention',
          message: item.message || (item.event_id ? stateLabel(item.event_id) : 'Needs attention')
        });
      }
    }
  }
  const failed = states.find((s) => ['deploy_failed', 'deploying_failed', 'validating_failed', 'installed_failed', 'deleting_failed', 'uninstalling_failed'].includes(s));
  if (failed) {
    return { status: failed, statusLabel: stateLabel(failed), statusTone: 'red', needsAttentionState: attention };
  }
  // A validate or deploy running in IBM Cloud Projects (from Workplane or the console) shows as such, never as Draft.
  const running = ['deploying', 'validating'].find((s) => states.includes(s));
  if (running) {
    return { status: running, statusLabel: `${stateLabel(running)}…`, statusTone: 'neutral', needsAttentionState: attention };
  }
  if (attention.length > 0) {
    return { status: 'needs_attention', statusLabel: 'Needs attention', statusTone: 'yellow', needsAttentionState: attention };
  }
  if (states.some((s) => s === 'deployed' || s === 'installed')) {
    return { status: 'deployed', statusLabel: 'Deployed', statusTone: 'green', needsAttentionState: [] };
  }
  return { status: 'draft', statusLabel: 'Draft', statusTone: 'neutral', needsAttentionState: [] };
}

const MAX_RESOURCE_CONFIGS = 5;
const MAX_RESOURCES_PER_CONFIG = 25;
const RESOURCE_CACHE_MS = 60 * 1000;

/** Region from a CRN (crn:v1:bluemix:public:<service>:<region>:a/<account>:<instance>::). */
export function crnRegion(crn) {
  return String(crn || '').split(':')[5] || '';
}

/** Projects API resources, reduced to what agents need. */
export function resourceList(items = []) {
  return (Array.isArray(items) ? items : []).slice(0, MAX_RESOURCES_PER_CONFIG).map((r) => {
    const crn = String(r?.resource_crn || '');
    const type = String(r?.resource_type || crn.split(':')[4] || 'resource');
    return {
      type,
      name: String(r?.resource_name || crn.split(':').filter(Boolean).pop() || type),
      ...(crn ? { crn } : {}),
      region: crnRegion(crn) || 'global',
      status: r?.resource_tainted ? 'tainted' : String(r?.resource_status || 'active')
    };
  });
}

function demoResources(p) {
  const r = p.region || 'us-south';
  const crn = (svc, id) => `crn:v1:bluemix:public:${svc}:${r}:a/demo::${id}::`;
  const byProject = {
    'prod-internal-radio': [
      { type: 'ibm_code_engine_app', name: 'radio-app', crn: crn('codeengine', 'radio-app'), region: r, status: 'failed' },
      { type: 'ibm_cos_bucket', name: 'prod-radio-media-us-south', crn: crn('cloud-object-storage', 'bucket'), region: r, status: 'active' },
      { type: 'ibm_iam_trusted_profile', name: 'radio-profile', region: 'global', status: 'active' }
    ],
    'dev-sandbox-vpc': [
      { type: 'ibm_is_vpc', name: 'sandbox', crn: crn('is', 'vpc-sandbox'), region: r, status: 'active' },
      { type: 'ibm_is_subnet', name: 'sandbox-subnet-1', crn: crn('is', 'subnet-1'), region: r, status: 'tainted' }
    ],
    'retail-platform-prod': [
      { type: 'ibm_container_vpc_cluster', name: 'retail-ocp-prod', crn: crn('containers-kubernetes', 'retail-ocp'), region: r, status: 'active' },
      { type: 'ibm_resource_instance', name: 'retail-event-streams', crn: crn('messagehub', 'retail-es'), region: r, status: 'active' },
      { type: 'ibm_database', name: 'retail-postgres', crn: crn('databases-for-postgresql', 'retail-pg'), region: r, status: 'active' },
      { type: 'ibm_is_vpc', name: 'retail-dr-vpc', crn: crn('is', 'retail-dr-vpc').replace(`:${r}:`, ':us-east:'), region: 'us-east', status: 'active' }
    ]
  };
  const list = byProject[String(p.name).replace(/^sample-/, '')] || [];
  const archs = p.architectures?.length ? p.architectures : [{ configName: 'main' }];
  return archs.slice(0, 1).map((a) => ({
    id: `${p.id}-cfg`,
    name: a.configName || 'main',
    state: p.statusTone === 'red' ? 'deploy_failed' : list.length ? 'deployed' : 'draft',
    ...(list.length ? { lastDeploy: { result: p.statusTone === 'red' ? 'failed' : 'passed', at: '2026-12-13T16:20:00Z' } } : {}),
    ...(p.needsAttentionState?.length ? { needsAttention: p.needsAttentionState.map((n) => n.message) } : {}),
    resources: list,
    resourceCount: list.length
  }));
}

/** A project with its self-destruct timer (from its IBM Cloud tags), when it has one. */
function withSelfDestruct(project, tags) {
  const selfDestruct = selfDestructFromTags(tags);
  return selfDestruct ? { ...project, expiresAt: selfDestruct.expiresAt, selfDestruct } : project;
}

/** IBM Cloud's own words from an error body ({ errors: [{ message }] }), short and on one line; '' when none. */
export function ibmErrorMessage(bodyText) {
  try {
    const body = JSON.parse(bodyText || '{}');
    const msg = body?.errors?.[0]?.message || body?.message || '';
    return String(msg).replace(/\s+/g, ' ').trim().slice(0, 200);
  } catch {
    return '';
  }
}

/** A catalog version's locator: `<catalog ID>.<version ID>`. */
export const isVersionLocator = (v) => /^[\w-]+\.[\w.-]+$/.test(String(v || ''));

export function createProjectsService(config, { iamClient, fetchImpl = globalThis.fetch, sampleDataEnabled = async () => false, importedProjectIds = async () => [], now = () => new Date() } = {}) {
  const demoState = structuredClone(DEMO_PROJECTS);
  // Demo: the sandbox runs on a self-destruct timer that's 100 minutes from the start, so the warning shows.
  const demoTags = new Map([['proj-sandbox', [`${EXPIRES_TAG}:${formatExpiry(new Date(now().getTime() + 100 * 60 * 1000))}`, `${OWNER_TAG}:demo`]]]);
  const timersOn = () => config.ephemeralTeardownMode && config.ephemeralTeardownMode !== 'off';
  const tagCache = new Map();
  const demoImportSeen = new Set();
  const resourceCache = new Map();

  async function apiGet(path) {
    const token = await iamClient.getAccessToken();
    const res = await fetchImpl(`${config.projectsApiUrl}${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw upstreamError('IBM Cloud Projects', res, { bodyText: detail, expose: false, message: `Projects API GET ${path} failed (${res.status}): ${detail.slice(0, 200)}` });
    }
    return res.json();
  }

  /**
   * A read that must be current (one click deploy polling): `ibmFresh` asks the shared IBM client to skip its cache
   * (it keeps retries, Retry-After and the per-host limit). The response's transaction ID rides along for support.
   */
  async function apiGetFresh(path) {
    const token = await iamClient.getAccessToken();
    const res = await fetchImpl(`${config.projectsApiUrl}${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      ibmFresh: true
    });
    const text = await res.text().catch(() => '');
    if (!res.ok) throw upstreamError('IBM Cloud Projects', res, { bodyText: text, expose: false, message: `Projects API GET ${path} failed (${res.status})` });
    let body = {};
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      body = {};
    }
    const transactionId = upstreamDetails('IBM Cloud Projects', res).transactionId;
    return Object.defineProperty(body && typeof body === 'object' ? body : {}, '__transactionId', { value: transactionId, enumerable: false });
  }

  async function apiPost(path, payload) {
    const token = await iamClient.getAccessToken();
    const res = await fetchImpl(`${config.projectsApiUrl}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      const err = upstreamError('IBM Cloud Projects', res, { bodyText: detail, statusCode: res.status >= 400 && res.status < 500 ? res.status : 502, message: `IBM Cloud Projects API error (${res.status}): ${detail.slice(0, 200)}` });
      err.ibmMessage = ibmErrorMessage(detail);
      throw err;
    }
    return res.json();
  }

  /** Sample projects shown next to real ones when an Admin (or the DA) turns sample data on. Marked, never written. */
  function sampleProjects() {
    return structuredClone(DEMO_PROJECTS).map((p) => ({ ...p, id: `sample-${p.id}`, sample: true }));
  }

  async function listProjects() {
    if (config.demoMode) {
      const list = structuredClone(demoState);
      return timersOn() ? list.map((p) => withSelfDestruct(p, demoTags.get(p.id) || [])) : list;
    }
    const withSamples = (await sampleDataEnabled()) ? sampleProjects() : [];
    try {
      const live = await listLiveProjects();
      return [...(config.projectDiscovery ? await teamOnly(live) : live), ...withSamples];
    } catch (err) {
      // With sample data on, the samples still show when IBM Cloud Projects can't be reached.
      if (withSamples.length && err?.code === 'projects_unavailable') return withSamples;
      throw err;
    }
  }

  /**
   * With project discovery on, Workplane can see every project in the account. The team's list keeps to its own
   * resource group plus the projects an Admin added; the rest are suggestions (listSuggestions, Admins only).
   */
  async function teamOnly(live) {
    const added = new Set(await importedProjectIds());
    return live.filter((p) => isTeamProject(p, added));
  }
  function isTeamProject(p, added) {
    if (added.has(p.id)) return true;
    if (!p.resourceGroupId || !config.resourceGroupId) return true;
    return p.resourceGroupId === config.resourceGroupId;
  }
  async function listSuggestions() {
    if (!config.projectDiscovery) return { enabled: false, suggestions: [] };
    if (config.demoMode) return { enabled: true, suggestions: [] };
    const live = await listLiveProjects();
    const added = new Set(await importedProjectIds());
    return {
      enabled: true,
      suggestions: live
        .filter((p) => !isTeamProject(p, added))
        .map((p) => ({ id: p.id, name: p.name, region: p.region, configCount: p.configCount, consoleUrl: p.consoleUrl }))
    };
  }

  async function listLiveProjects() {
    if (!iamClient?.isConfigured()) {
      throw projectsUnavailableError('IAM is not configured (no trusted profile or API key).');
    }
    try {
      const list = await apiGet('/v1/projects?limit=50');
      const items = Array.isArray(list?.projects) ? list.projects : [];
      const results = [];
      for (const p of items) {
        let configs = [];
        try {
          const cfgResp = await apiGet(`/v1/projects/${encodeURIComponent(p.id)}/configs?limit=50`);
          configs = Array.isArray(cfgResp?.configs) ? cfgResp.configs : [];
        } catch (err) {
          logError(`Failed listing configs for project ${p.id}`, err);
        }
        const classified = classifyProjectState(configs);
        const outputs = [];
        for (const c of configs) {
          if (Array.isArray(c?.outputs)) {
            for (const o of c.outputs) {
              if (o?.name) {
                outputs.push({
                  key: String(o.name),
                  value: o.sensitive ? '••••••••' : String(o.value ?? ''),
                  sensitive: Boolean(o.sensitive),
                  configName: c.name || c.id
                });
              }
            }
          }
        }
        results.push({
          id: p.id,
          crn: String(p.crn || ''),
          configs: configs.filter((c) => c?.id).map((c) => ({ id: String(c.id), name: String(c.definition?.name || c.name || c.id), state: String(c.state || '') })),
          name: p.definition?.name || p.id,
          region: p.location || config.region,
          resourceGroupId: p.resource_group_id || '',
          configCount: configs.length,
          status: classified.status,
          statusLabel: classified.statusLabel,
          statusTone: classified.statusTone,
          needsAttentionState: classified.needsAttentionState,
          consoleUrl: `https://cloud.ibm.com/projects/${encodeURIComponent(p.id)}`,
          architectures: configs
            .filter((c) => c?.definition?.locator_id)
            .map((c) => ({ configName: c.definition?.name || c.name || c.id, locatorId: String(c.definition.locator_id) })),
          outputs
        });
      }
      if (!timersOn()) return results;
      // Self-destruct timers live only in each project's IBM Cloud tags.
      const tagged = await Promise.all(results.map(async (r) => withSelfDestruct(r, r.crn ? await getTags(r.crn).catch(() => []) : [])));
      return tagged;
    } catch (err) {
      logError('Projects API list failed', err);
      const unavailable = keepUpstream(projectsUnavailableError(err?.message || ''), err);
      // IBM Cloud itself is down (IAM or Projects 5xx, timeout): say so plainly.
      const outage = asOutage(err, 'Workplane');
      if (outage) Object.assign(unavailable, { message: outage.message, outage: outage.outage, upstream: outage.upstream });
      throw unavailable;
    }
  }

  /* ---------- IBM Cloud tags (Global Tagging) ---------- */

  async function taggingCall(path, { method = 'GET', body } = {}) {
    const token = await iamClient.getAccessToken();
    const res = await fetchImpl(`${config.taggingApiUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    const text = await res.text().catch(() => '');
    if (!res.ok) throw upstreamError('IBM Cloud Global Tagging', res, { bodyText: text, message: `IBM Cloud Global Tagging returned ${res.status}.` });
    let json = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = {};
    }
    const failed = (Array.isArray(json?.results) ? json.results : []).find((r) => r?.is_error);
    if (failed) throw upstreamError('IBM Cloud Global Tagging', res, { bodyText: text, message: 'IBM Cloud Global Tagging did not apply the tags.' });
    return json;
  }

  /** User tags on a resource (cached a minute). */
  async function getTags(crn) {
    const hit = tagCache.get(crn);
    if (hit && Date.now() - hit.at < 60_000) return hit.tags;
    const json = await taggingCall(`/v3/tags?tag_type=user&limit=100&attached_to=${encodeURIComponent(crn)}`);
    const tags = (Array.isArray(json?.items) ? json.items : []).map((t) => String(t?.name || '')).filter(Boolean);
    tagCache.set(crn, { at: Date.now(), tags });
    return tags;
  }

  async function projectCrn(projectId) {
    const p = await apiGet(`/v1/projects/${encodeURIComponent(projectId)}`);
    if (!p?.crn) throw httpError(502, 'IBM Cloud Projects did not return the project CRN.');
    return String(p.crn);
  }

  async function changeTags(projectId, tags, action, knownCrn = '') {
    const names = (Array.isArray(tags) ? tags : []).map((t) => String(t || '').trim()).filter(Boolean);
    if (!names.length) return;
    if (config.demoMode) {
      const cur = demoTags.get(projectId) || [];
      demoTags.set(projectId, action === 'attach' ? [...new Set([...cur, ...names])] : cur.filter((t) => !names.includes(t)));
      return;
    }
    if (!iamClient?.isConfigured()) throw projectsUnavailableError('IAM is not configured (no trusted profile or API key).');
    const crn = knownCrn || (await projectCrn(projectId));
    await taggingCall(`/v3/tags/${action}?tag_type=user`, { method: 'POST', body: { resources: [{ resource_id: crn }], tag_names: names } });
    tagCache.delete(crn);
  }

  const attachTags = (projectId, tags, { crn = '' } = {}) => changeTags(projectId, tags, 'attach', crn);
  const detachTags = (projectId, tags, { crn = '' } = {}) => changeTags(projectId, tags, 'detach', crn);

  /* ---------- One click deploy: validate → approve → deploy (src/services/deployPipeline.js drives it) ---------- */

  // Demo mode simulates IBM Cloud's stages in memory: validating for a few seconds, validated, approved, deploying,
  // deployed. A project whose name contains "fail" fails validation, to show the failure path.
  const demoConfigs = new Map();
  const DEMO_STEP_MS = 4000;
  function demoDetail(projectId) {
    const d = demoConfigs.get(projectId) || { state: 'draft' };
    const age = Date.now() - (d.at || 0);
    if (d.state === 'validating' && age > DEMO_STEP_MS) {
      Object.assign(d, d.fail ? { state: 'validating_failed', last_validated: { result: 'failed', job: { id: 'demo-job-validate' } }, needs_attention_state: [{ event_id: 'validation_failed', message: 'Validation failed: the sample template asked for an input that has no value.' }] } : { state: 'validated', last_validated: { result: 'passed' } });
    }
    if (d.state === 'deploying' && age > DEMO_STEP_MS) {
      Object.assign(d, { state: 'deployed', last_deployed: { result: 'passed' } });
      const proj = demoState.find((p) => p.id === projectId);
      if (proj) Object.assign(proj, { status: 'deployed', statusLabel: 'Deployed', statusTone: 'green' });
    }
    demoConfigs.set(projectId, d);
    return { id: `${projectId}-cfg`, ...structuredClone(d), __transactionId: '' };
  }
  function demoMove(projectId, state) {
    const d = demoConfigs.get(projectId) || { state: 'draft' };
    demoConfigs.set(projectId, { ...d, state, at: Date.now() });
    return { state };
  }
  const configPath = (projectId, configId) => `/v1/projects/${encodeURIComponent(projectId)}/configs/${encodeURIComponent(configId)}`;

  /** The configuration as IBM Cloud Projects has it now (GET …/configs/{id}, never from cache). */
  async function getConfigDetail(projectId, configId) {
    if (config.demoMode) return demoDetail(projectId);
    return apiGetFresh(configPath(projectId, configId));
  }
  /** POST …/configs/{id}/validate: Projects runs the Schematics plan and Code Risk Analyzer checks. */
  async function validateConfig(projectId, configId) {
    if (config.demoMode) {
      const proj = demoState.find((p) => p.id === projectId);
      demoMove(projectId, 'validating');
      if (/fail/i.test(proj?.name || '')) demoConfigs.get(projectId).fail = true;
      return { state: 'validating' };
    }
    return apiPost(`${configPath(projectId, configId)}/validate`, {});
  }
  /** POST …/configs/{id}/approve, with a comment saying who approved it and why. */
  async function approveConfig(projectId, configId, comment = '') {
    if (config.demoMode) return demoMove(projectId, 'approved');
    return apiPost(`${configPath(projectId, configId)}/approve`, { comment: String(comment).slice(0, 256) });
  }
  /** POST …/configs/{id}/deploy: Projects runs the Schematics apply for the approved version. */
  async function deployConfig(projectId, configId) {
    if (config.demoMode) return demoMove(projectId, 'deploying');
    return apiPost(`${configPath(projectId, configId)}/deploy`, {});
  }

  /** Undeploy one configuration through IBM Cloud Projects (which runs the Schematics destroy for it). */
  async function undeployConfig(projectId, configId) {
    if (config.demoMode) return { state: 'undeploying' };
    return apiPost(`/v1/projects/${encodeURIComponent(projectId)}/configs/${encodeURIComponent(configId)}/undeploy`, {});
  }

  async function schematicsGet(path) {
    const token = await iamClient.getAccessToken();
    const res = await fetchImpl(`${config.schematicsApiUrl}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
    if (!res.ok) throw upstreamError('IBM Cloud Schematics', res, { bodyText: await res.text().catch(() => ''), expose: false });
    return res.json();
  }

  /**
   * Resources in a project's Terraform state that may block teardown or be left behind (see STICKY_TYPES): read from
   * each configuration's Schematics workspace state, keeping only resource types and names. Empty when unreadable.
   */
  async function stickyResources(projectId) {
    if (config.demoMode) return projectId === 'proj-sandbox' ? [{ type: 'ibm_is_vpc', name: 'sandbox' }] : [];
    if (!iamClient?.isConfigured()) return [];
    const out = [];
    try {
      const resp = await apiGet(`/v1/projects/${encodeURIComponent(projectId)}/configs?limit=20`);
      for (const c of (Array.isArray(resp?.configs) ? resp.configs : []).slice(0, 5)) {
        const detail = await apiGet(`/v1/projects/${encodeURIComponent(projectId)}/configs/${encodeURIComponent(c.id)}`).catch(() => null);
        const wsCrn = String(detail?.schematics?.workspace_crn || '');
        const wid = wsCrn.split(':').filter(Boolean).pop();
        if (!wid || !/^[A-Za-z0-9._-]{1,128}$/.test(wid)) continue;
        const ws = await schematicsGet(`/v1/workspaces/${encodeURIComponent(wid)}`);
        const tid = ws?.template_data?.[0]?.id;
        if (!tid) continue;
        const state = await schematicsGet(`/v1/workspaces/${encodeURIComponent(wid)}/template_data/${encodeURIComponent(tid)}/state`);
        out.push(...stickyResourcesFromState(state));
      }
    } catch (err) {
      logError(`Sticky resource check failed for project ${projectId}`, err);
    }
    return out.slice(0, 20);
  }

  /**
   * Live architecture input: for each configuration (up to 5), its Schematics workspace (from the config's
   * schematics.workspace_crn), the state serial and the resources of its latest Terraform state, sanitized at once
   * (sanitizeState keeps type, name, module, id/CRN, region, dependencies, status; no attribute values). A config whose
   * state can't be read is listed in `errors`; the caller falls back to the Projects resource list.
   */
  async function readArchitectureStates(projectId) {
    if (!iamClient?.isConfigured()) return { source: 'none', configs: [], errors: ['IAM is not configured.'] };
    const configs = [];
    const errors = [];
    const resp = await apiGet(`/v1/projects/${encodeURIComponent(projectId)}/configs?limit=20`);
    for (const c of (Array.isArray(resp?.configs) ? resp.configs : []).slice(0, MAX_RESOURCE_CONFIGS)) {
      const name = String(c.definition?.name || c.name || c.id);
      try {
        const detail = await apiGet(`/v1/projects/${encodeURIComponent(projectId)}/configs/${encodeURIComponent(c.id)}`);
        const wid = String(detail?.schematics?.workspace_crn || '').split(':').filter(Boolean).pop();
        if (!wid || !/^[A-Za-z0-9._-]{1,128}$/.test(wid)) continue;
        const ws = await schematicsGet(`/v1/workspaces/${encodeURIComponent(wid)}`);
        const tid = ws?.template_data?.[0]?.id;
        if (!tid || !/^[A-Za-z0-9._-]{1,128}$/.test(String(tid))) continue;
        const state = await schematicsGet(`/v1/workspaces/${encodeURIComponent(wid)}/template_data/${encodeURIComponent(tid)}/state`);
        const serial = Number.isFinite(Number(state?.serial)) ? Number(state.serial) : null;
        configs.push({ id: String(c.id), name, workspaceId: wid, serial, resources: sanitizeState(state) });
      } catch (err) {
        errors.push(`${name}: ${String(err?.message || err).slice(0, 120)}`);
      }
    }
    return { source: configs.length ? 'terraform-state' : 'none', configs, errors };
  }

  /**
   * What a project deployed, from IBM Cloud Projects: each configuration's state, last deploy result and time,
   * attention items and resources (type, name, CRN, region, status). Cached a minute. Never throws: a config whose
   * resources can't be read is marked `resourcesUnavailable`, and an unreachable API gives `{ unavailable: true }`.
   */
  async function getProjectResources(projectId) {
    const key = String(projectId || '').trim();
    if (!key) throw httpError(400, 'project_id is required');
    const hit = resourceCache.get(key);
    if (hit && hit.expiresAt > Date.now()) return hit.value;
    let proj;
    try {
      proj = (await listProjects()).find((p) => p.id === key || p.name === key);
    } catch (err) {
      if (err?.code === 'projects_unavailable') return { id: key, unavailable: true, reason: PROJECTS_UNAVAILABLE_MESSAGE, configs: [] };
      throw err;
    }
    if (!proj) throw httpError(404, `Project not found: ${key}`);
    const head = { id: proj.id, name: proj.name, region: proj.region, status: proj.status, statusLabel: proj.statusLabel, ...(proj.expiresAt ? { expiresAt: proj.expiresAt } : {}) };
    let value;
    if (config.demoMode || proj.sample) {
      value = { ...head, configs: demoResources(proj) };
    } else {
      const configs = [];
      for (const c of (proj.configs || []).slice(0, MAX_RESOURCE_CONFIGS)) {
        const base = `/v1/projects/${encodeURIComponent(proj.id)}/configs/${encodeURIComponent(c.id)}`;
        const [detail, res] = await Promise.all([apiGet(base).catch(() => null), apiGet(`${base}/resources`).catch(() => null)]);
        const last = detail?.last_deployed || null;
        const attention = (proj.needsAttentionState || []).filter((n) => n.configName === c.name).map((n) => n.message);
        configs.push({
          id: c.id,
          name: c.name,
          state: String(detail?.state || c.state || ''),
          ...(last ? { lastDeploy: { result: String(last.result || last.job?.summary?.plan_status || ''), at: String(last.job?.updated_at || last.updated_at || last.created_at || detail?.modified_at || '') } } : {}),
          ...(attention.length ? { needsAttention: attention } : {}),
          ...(res ? { resources: resourceList(res.resources), resourceCount: Number(res.resources_count ?? res.resources?.length ?? 0) } : { resources: [], resourcesUnavailable: true })
        });
      }
      value = { ...head, configs };
    }
    resourceCache.set(key, { value, expiresAt: Date.now() + RESOURCE_CACHE_MS });
    return value;
  }

  async function getProjectOutputs(projectId) {
    const projects = await listProjects();
    const proj = projects.find((p) => p.id === projectId || p.name === projectId);
    if (!proj) throw httpError(404, `Project not found: ${projectId}`);
    return proj;
  }

  /**
   * Add a project to the deploy trusted profile's trust (IAM Identity API: POST /v1/profiles/{id}/identities/crn),
   * as IBM documents for authorizing a project to deploy with a trusted profile. Workplane's own profile may update
   * that one profile only. Returns { ok, reason }: on a refusal the project and configuration are still created, and
   * the reason is shown on the project's tile (an Admin can add the trust in IAM, or Deploy tries again).
   */
  async function ensureDeployTrust(projectCrn, projectName = '') {
    if (config.demoMode) return { ok: true };
    if (!projectCrn || !config.projectDeployTrustedProfileId) return { ok: false, reason: 'Workplane has no deploy profile to add this project to.' };
    try {
      const token = await iamClient.getAccessToken();
      const res = await fetchImpl(`${config.iamUrl || 'https://iam.cloud.ibm.com'}/v1/profiles/${encodeURIComponent(config.projectDeployTrustedProfileId)}/identities/crn`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ identifier: projectCrn, type: 'crn', description: `IBM Cloud Projects project ${projectName} (Workplane one click deploy)`.slice(0, 250) })
      });
      // 409: the project is already trusted.
      if (res.ok || res.status === 409) return { ok: true };
      const detail = await res.text().catch(() => '');
      const said = ibmErrorMessage(detail);
      logError('Could not add the project to the deploy trusted profile', Object.assign(new Error(said || `IAM Identity returned ${res.status}`), { statusCode: res.status }));
      const transactionId = String(res.headers?.get?.('transaction-id') || '').slice(0, 128);
      return { ok: false, reason: `IAM returned ${res.status}${said ? `: ${said}` : ''}`.slice(0, 240), ...(transactionId ? { transactionId } : {}) };
    } catch (err) {
      logError('Could not add the project to the deploy trusted profile', err);
      return { ok: false, reason: "IAM couldn't be reached." };
    }
  }

  /**
   * Take a project off the deploy trusted profile's trust (IAM Identity API: DELETE
   * /v1/profiles/{id}/identities/crn/{crn}) once Workplane has torn it down, so the profile trusts only projects that
   * may still deploy. Deploy adds it back if someone deploys the project again. Best effort: true when it's gone.
   */
  async function removeDeployTrust(projectCrn) {
    if (config.demoMode) return true;
    if (!projectCrn || !config.projectDeployTrustedProfileId || !iamClient?.isConfigured?.()) return false;
    try {
      const token = await iamClient.getAccessToken();
      const res = await fetchImpl(`${config.iamUrl || 'https://iam.cloud.ibm.com'}/v1/profiles/${encodeURIComponent(config.projectDeployTrustedProfileId)}/identities/crn/${encodeURIComponent(projectCrn)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
      });
      if (res.ok || res.status === 404) return true;
      logError('Could not remove the project from the deploy trusted profile', Object.assign(new Error(`IAM Identity returned ${res.status}`), { statusCode: res.status }));
    } catch (err) {
      logError('Could not remove the project from the deploy trusted profile', err);
    }
    return false;
  }

  async function createProject({ name, description = '', region, offeringName, catalogId, offeringId, versionLocator = '', flavorName, inputs = {}, useDeployProfile = true }) {
    // Admins-only templates (no team resource group input) never get the deploy profile: an Admin deploys them in
    // IBM Cloud Projects with their own access.
    const profileId = useDeployProfile ? config.projectDeployTrustedProfileId : '';
    const cleanName = String(name || '').trim().slice(0, 64);
    if (!cleanName || !/^[a-zA-Z0-9][a-zA-Z0-9 _-]{1,62}$/.test(cleanName)) {
      throw httpError(400, 'Project name must be 2–64 alphanumeric, space, underscore, or hyphen characters.');
    }
    const targetRegion = String(region || config.region || 'us-south').trim();

    if (!config.demoMode && !iamClient?.isConfigured()) {
      throw projectsUnavailableError('IAM is not configured (no trusted profile or API key).');
    }
    if (config.demoMode) {
      const id = `proj-${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)}-${Math.random().toString(36).slice(2, 6)}`;
      const created = {
        id,
        name: cleanName,
        region: targetRegion,
        configCount: 1,
        status: 'draft',
        statusLabel: 'Draft',
        statusTone: 'neutral',
        needsAttentionState: [],
        consoleUrl: `https://cloud.ibm.com/projects/${id}`,
        configId: `${id}-cfg`,
        outputs: [
          { key: 'project_id', value: id, sensitive: false },
          { key: 'template_offering', value: String(offeringName || flavorName || 'Team Starter'), sensitive: false },
          { key: 'target_region', value: targetRegion, sensitive: false }
        ]
      };
      demoState.unshift(created);
      return created;
    }

    // IBM Cloud Projects finds a template by its version locator (`<catalog ID>.<version ID>`); an offering ID doesn't
    // work there. Without one, refuse now, before an empty project exists.
    if (catalogId && offeringId && !isVersionLocator(versionLocator)) {
      throw httpError(409, `${offeringName || 'This template'} has no imported version to deploy yet, so no project was created. An Admin finishes its import into the team catalog, or adds it again.`);
    }

    const projectPayload = {
      location: targetRegion,
      resource_group: config.resourceGroupId || 'default',
      definition: {
        name: cleanName,
        description: String(description || `Created from ${config.teamName}`).slice(0, 240),
        // Workplane deploys on purpose (One click deploy runs validate → approve → deploy itself), never on its own.
        auto_deploy: false,
        monitoring_enabled: true
      }
    };
    const created = await apiPost('/v1/projects', projectPayload);

    let configId = '';
    let trust = null;
    if (catalogId && offeringId) {
      // IBM Cloud Projects may assume the deploy trusted profile only for projects it trusts by CRN, so add this one
      // before the configuration names the profile.
      if (profileId) trust = await ensureDeployTrust(String(created.crn || ''), cleanName);
      const cfg = await apiPost(`/v1/projects/${encodeURIComponent(created.id)}/configs`, {
        definition: {
          name: `${cleanName.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}-config`,
          locator_id: versionLocator,
          // The trusted profile Projects deploys with, when the deployment names one (PROJECT_DEPLOY_TRUSTED_PROFILE_ID).
          // Without it, Projects uses the configuration's own authentication setting, and a missing one fails validation
          // with IBM Cloud's reason (shown on the tile).
          ...(profileId ? { authorizations: { method: 'trusted_profile', trusted_profile_id: profileId } } : {}),
          inputs: {
            region: targetRegion,
            ...(inputs && typeof inputs === 'object' ? inputs : {})
          }
        }
      });
      configId = String(cfg?.id || '');
    }

    return {
      id: created.id,
      crn: String(created.crn || ''),
      name: created.definition?.name || cleanName,
      region: created.location || targetRegion,
      configCount: catalogId && offeringId ? 1 : 0,
      ...(configId ? { configId } : {}),
      // What the new configuration authorizes deploys with: Workplane's deploy profile (when set), and whether the
      // project made it onto that profile's trust (without it, IBM Cloud Projects can't use the profile).
      deployAuthorization: {
        trustedProfileId: configId && profileId ? profileId : '',
        trusted: Boolean(trust?.ok),
        ...(trust && !trust.ok ? { reason: trust.reason, ...(trust.transactionId ? { transactionId: trust.transactionId } : {}) } : {})
      },
      status: 'draft',
      statusLabel: 'Draft',
      statusTone: 'neutral',
      needsAttentionState: [],
      consoleUrl: `https://cloud.ibm.com/projects/${encodeURIComponent(created.id)}`,
      outputs: [{ key: 'project_id', value: created.id, sensitive: false }]
    };
  }

  /**
   * Whether this Workplane (its trusted profile) can see a project, for importing one the team was just given access
   * to. Projects the profile can read show up in listProjects on their own, wherever their resource group is.
   */
  async function checkProjectAccess(projectId) {
    if (config.demoMode) {
      // Demo: the first look finds no access (nothing granted yet); the next check succeeds and the project joins the list.
      let proj = demoState.find((p) => p.id === projectId);
      if (!proj && !demoImportSeen.has(projectId)) {
        demoImportSeen.add(projectId);
        return { visible: false };
      }
      if (!proj) {
        proj = {
          id: projectId,
          name: `imported-${projectId.slice(0, 6)}`,
          region: 'us-south',
          configCount: 1,
          status: 'deployed',
          statusLabel: 'Deployed',
          statusTone: 'green',
          needsAttentionState: [],
          consoleUrl: `https://cloud.ibm.com/projects/${encodeURIComponent(projectId)}`,
          architectures: [],
          outputs: [{ key: 'project_id', value: projectId, sensitive: false }]
        };
        demoState.push(proj);
      }
      return { visible: true, name: proj.name };
    }
    if (!iamClient?.isConfigured()) throw projectsUnavailableError('IAM is not configured (no trusted profile or API key).');
    const token = await iamClient.getAccessToken();
    const res = await fetchImpl(`${config.projectsApiUrl}/v1/projects/${encodeURIComponent(projectId)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
    });
    if (res.status === 403 || res.status === 404) return { visible: false };
    if (!res.ok) throw httpError(502, `IBM Cloud Projects API error (${res.status})`);
    const body = await res.json().catch(() => ({}));
    return { visible: true, name: body?.definition?.name || body?.name || projectId };
  }

  /**
   * The IAM ID that created a project, from IBM Cloud Resource Controller's resource instance record (`created_by`):
   * the Projects API itself doesn't say. '' when unknown. Throws when Resource Controller can't be asked, so the
   * caller can retry later rather than remember "no owner".
   */
  async function createdBy(project) {
    if (config.demoMode || project?.sample) return DEMO_CREATED_BY[String(project?.id || '').replace(/^sample-/, '')] || '';
    const crn = String(project?.crn || '');
    if (!crn) return '';
    const token = await iamClient.getAccessToken();
    const res = await fetchImpl(`https://resource-controller.cloud.ibm.com/v2/resource_instances/${encodeURIComponent(crn)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
    });
    if (res.status === 404 || res.status === 403) return '';
    if (!res.ok) throw upstreamError('IBM Cloud Resource Controller', res, { bodyText: await res.text().catch(() => ''), expose: false, message: `Resource Controller returned ${res.status}.` });
    const body = await res.json().catch(() => ({}));
    return String(body?.created_by || '').slice(0, 128);
  }

  return {
    listProjects,
    createdBy,
    getProjectOutputs,
    createProject,
    checkProjectAccess,
    listSuggestions,
    attachTags,
    detachTags,
    undeployConfig,
    getConfigDetail,
    ensureDeployTrust,
    removeDeployTrust,
    validateConfig,
    approveConfig,
    deployConfig,
    stickyResources,
    getProjectResources,
    readArchitectureStates
  };
}

/** A project ID from what a person pastes: the ID itself, a cloud.ibm.com/projects/<id>/… link or a project CRN. */
export function parseProjectRef(raw) {
  const text = String(raw || '').trim();
  const fromUrl = text.match(/\/projects\/([A-Za-z0-9-]{8,64})(?:[/?#]|$)/);
  const fromCrn = text.match(/^crn:v1:[^:]*:[^:]*:project:[^:]*:[^:]*:([A-Za-z0-9-]{8,64}):/);
  const id = fromUrl?.[1] || fromCrn?.[1] || (/^[A-Za-z0-9-]{8,64}$/.test(text) ? text : '');
  return id;
}

/** The access a project needs to join this Workplane, as IBM Cloud CLI commands and console links. */
export function projectImportSteps(config, projectId) {
  const users = config.usersAccessGroupId || '<WORKPLANE_USERS_GROUP_ID>';
  const admins = config.adminsAccessGroupId || '<WORKPLANE_ADMINS_GROUP_ID>';
  const profile = config.trustedProfileId || '<WORKPLANE_TRUSTED_PROFILE_ID>';
  const target = `--service-name project --service-instance ${projectId}`;
  return {
    grants: [
      { who: 'Workplane Users (everyone on the team)', roles: ['Viewer', 'Editor'] },
      { who: 'Workplane Admins', roles: ['Administrator'] },
      { who: 'Workplane itself, so it can list the project', roles: ['Viewer', 'Editor'] }
    ],
    commands: [
      `ibmcloud iam access-group-policy-create ${users} --roles Viewer,Editor ${target}`,
      `ibmcloud iam access-group-policy-create ${admins} --roles Administrator ${target}`,
      `ibmcloud iam trusted-profile-policy-create ${profile} --roles Viewer,Editor ${target}`
    ].join('\n'),
    consoleLinks: [
      { label: 'Workplane Users group access', url: `https://cloud.ibm.com/iam/groups/${encodeURIComponent(users)}?tab=access` },
      { label: 'Workplane Admins group access', url: `https://cloud.ibm.com/iam/groups/${encodeURIComponent(admins)}?tab=access` },
      { label: 'Workplane trusted profile access', url: `https://cloud.ibm.com/iam/trusted-profiles/${encodeURIComponent(profile)}?tab=access` }
    ]
  };
}
