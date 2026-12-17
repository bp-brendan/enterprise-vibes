import { httpError, logError } from '../errors.js';
import { keepUpstream, plainText, upstreamDetails, upstreamError } from '../upstream.js';
import { asOutage } from '../outage.js';
import { sanitizeState } from '../architecture.js';
import { SCHEMATICS_REGIONS } from './ibmClient.js';
import { isEmail, OWNER_EMAIL_KEY } from '../../public/ownerEmail.js';
import { declaredSensitivity, needsDeclaration, shownOutput } from '../outputs.js';
import { attentionText, runError } from './projectEvents.js';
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
      { key: 'api_url', value: 'https://api.shop.workplane.example', sensitive: false },
      { key: 'storefront_url', value: 'https://www.shop.workplane.example', sensitive: false },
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

/**
 * Undeployed: IBM Cloud then has no deployed version and no last deploy on record, and the last undeploy succeeded. The
 * configuration reads "approved", and its outputs are still listed although nothing is behind them.
 */
const isUndeployed = (c) => !c?.deployed_version && !c?.last_deployed && lastUndeploy(c) === 'succeeded' && !/ing$|fail/i.test(String(c?.state || ''));

/** What an undeploy that failed says: IBM Cloud's reason, what's left as far as it knows, and what to do. */
function undeployFailure(c) {
  const job = c?.last_undeployed?.job?.summary?.destroy_summary || {};
  const names = (Array.isArray(job.resources?.failed) ? job.resources.failed : []).map((n) => plainText(String(n), 120)).filter(Boolean);
  const count = Math.max(names.length, Number(job.failed) || 0);
  const reason = (runError({ ...c, config_error: undefined, needs_attention_state: [] }) || runError({ ...c, needs_attention_state: [] })).replace(/[.\s]+$/, '');
  const left = count ? `${count} ${count === 1 ? 'resource is' : 'resources are'} left${names.length ? ` (${names.slice(0, 2).join(', ')}${names.length > 2 ? '…' : ''})` : ''}` : 'Some resources may be left';
  return `Undeploying didn't finish${reason ? `: ${reason}` : ''}. ${left}. An Admin checks it in IBM Cloud Projects and undeploys it again there.`;
}

function classifyProjectState(configs = []) {
  const states = configs.map((c) => String(c?.state || '').toLowerCase());
  const attention = [];
  for (const c of configs) {
    if (Array.isArray(c?.needs_attention_state)) {
      for (const item of c.needs_attention_state) {
        const message = attentionText(item);
        if (message) attention.push({ configName: c.definition?.name || c.name || c.id, event_id: item.event_id || 'attention', message });
      }
    }
  }
  const failed = states.find((s) => ['deploy_failed', 'deploying_failed', 'validating_failed', 'installed_failed', 'deleting_failed', 'uninstalling_failed', 'undeploying_failed', 'undeploy_failed', 'apply_failed'].includes(s));
  if (/^un(deploy|install)/.test(failed || '')) {
    const c = configs.find((x) => String(x?.state || '').toLowerCase() === failed);
    return { status: failed, statusLabel: 'Undeploy failed', statusTone: 'red', needsAttentionState: [{ configName: c.definition?.name || c.name || c.id, event_id: 'undeploy-failed', message: undeployFailure(c) }] };
  }
  if (failed) {
    return { status: failed, statusLabel: stateLabel(failed), statusTone: 'red', needsAttentionState: attention };
  }
  // A validate or deploy running in IBM Cloud Projects (from Workplane or the console) shows as such, never as Draft.
  const running = ['deploying', 'undeploying', 'validating'].find((s) => states.includes(s));
  if (running) {
    return { status: running, statusLabel: `${stateLabel(running)}…`, statusTone: 'neutral', needsAttentionState: attention };
  }
  if (attention.length > 0) {
    return { status: 'needs_attention', statusLabel: 'Needs attention', statusTone: 'yellow', needsAttentionState: attention };
  }
  if (states.some((s) => s === 'deployed' || s === 'installed' || s === 'applied')) {
    return { status: 'deployed', statusLabel: 'Deployed', statusTone: 'green', needsAttentionState: [] };
  }
  if (configs.some(isUndeployed)) return { status: 'undeployed', statusLabel: 'Undeployed', statusTone: 'neutral', needsAttentionState: [] };
  return { status: 'draft', statusLabel: 'Draft', statusTone: 'neutral', needsAttentionState: [] };
}

const MAX_RESOURCE_CONFIGS = 5;
const MAX_RESOURCES_PER_CONFIG = 25;
const RESOURCE_CACHE_MS = 60 * 1000;
/** How the trust Workplane adds ends its description, so it can tell its own from what someone added. */
const TRUST_NOTE = '(Workplane one click deploy)';
const TRUST_ATTEMPTS = 4;
const TRUST_RETRY_MS = 3000;
const GONE_CHECK_MS = 60 * 1000;
const NEW_PROJECT_ATTEMPTS = 4;
const NEW_PROJECT_RETRY_MS = 2000;

/**
 * The state of an earlier version that may still hold resources under an edited draft or a failed validation: deployed,
 * partly deployed (a failed deploy leaves what it made), or on its way in or out. '' when there's none.
 */
const HOLDING_STATES = new Set(['deployed', 'applied', 'deploying_failed', 'deploy_failed', 'apply_failed', 'undeploying_failed', 'deploying', 'undeploying']);
function heldState(c) {
  const state = (v) => String(v?.state || '').toLowerCase();
  // Any deployed version counts, whatever its state says now: validating it again (Deploy again) makes it read
  // validating_failed, validated or superseded while its resources are still there.
  if (c?.deployed_version) return HOLDING_STATES.has(state(c.deployed_version)) ? state(c.deployed_version) : 'deployed';
  if (HOLDING_STATES.has(state(c?.approved_version))) return state(c.approved_version);
  // A deploy that failed partway and was validated again may leave no version marked: the last run still says so.
  return c?.last_deployed && lastUndeploy(c) !== 'succeeded' ? 'deployed' : '';
}
/** How the last undeploy ended ('succeeded', 'failed'), or '' when there was none or IBM Cloud didn't say. */
function lastUndeploy(c) {
  const r = String(c?.last_undeployed?.result || '').toLowerCase();
  return r === 'passed' ? 'succeeded' : r;
}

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
    const text = typeof msg === 'string' ? msg : msg?.message || '';
    // Some messages wrap another service's JSON: words only, never markup or JSON.
    return plainText(text, 200);
  } catch {
    return '';
  }
}

/** The regions IBM Cloud Projects keeps projects in (Projects API: create a project, `location`). */
export const PROJECT_LOCATIONS = ['us-south', 'us-east', 'eu-gb', 'eu-de', 'ca-tor'];
/** Where a project lives for a region Projects isn't in: the nearest one. Its resources still go to the region asked for. */
export function projectLocation(region) {
  const r = String(region || '').trim().toLowerCase();
  if (PROJECT_LOCATIONS.includes(r)) return r;
  return r.startsWith('eu-') ? 'eu-de' : r.startsWith('ca-') ? 'ca-tor' : 'us-south';
}

/**
 * A workspace's ID and region from a configuration's `schematics.workspace_crn`
 * (crn:v1:bluemix:public:schematics:<region>:a/<account>:<guid>:workspace:<workspace ID>), or null.
 */
export function workspaceFromCrn(crn) {
  const id = String(crn || '').match(/:workspace:([A-Za-z0-9._-]{1,128})$/)?.[1] || '';
  if (!id) return null;
  const region = [crnRegion(crn), id.split('.')[0]].find((r) => SCHEMATICS_REGIONS.includes(r)) || '';
  return { id, region };
}

/** A catalog version's locator: `<catalog ID>.<version ID>`. */
export const isVersionLocator = (v) => /^[\w-]+\.[\w.-]+$/.test(String(v || ''));

export function createProjectsService(config, { iamClient, fetchImpl = globalThis.fetch, sampleDataEnabled = async () => false, importedProjectIds = async () => [], now = () => new Date(), sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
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
      throw upstreamError('IBM Cloud Projects', res, { bodyText: detail, expose: false, message: `Projects API GET ${path} failed (${res.status}): ${plainText(detail)}` });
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

  /**
   * `alreadyOk`: a 304 or 409 ("the entity is already in the requested state") is an answer, not a failure. A 409 is
   * `busy` too: IBM Cloud also answers it while another run on the configuration hasn't finished.
   */
  async function apiSend(method, path, payload, { alreadyOk = false } = {}) {
    const token = await iamClient.getAccessToken();
    const res = await fetchImpl(`${config.projectsApiUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }),
        Accept: 'application/json'
      },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) })
    });
    const text = await res.text().catch(() => '');
    if (alreadyOk && (res.status === 304 || res.status === 409)) return { already: true, ...(res.status === 409 ? { busy: true } : {}) };
    if (!res.ok) {
      const err = upstreamError('IBM Cloud Projects', res, { bodyText: text, statusCode: res.status >= 400 && res.status < 500 ? res.status : 502 });
      err.ibmMessage = ibmErrorMessage(text);
      throw err;
    }
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      return {};
    }
  }
  const apiPost = (path, payload, opts) => apiSend('POST', path, payload, opts);

  /** Every page of a list (`limit` is at most 100; `next.href` carries the `token` for the next page). */
  /** `complete`: read now, and throw rather than return part of the list. */
  async function apiList(path, key, maxPages = 5, { complete = false } = {}) {
    const out = [];
    let token = '';
    for (let page = 0; page < maxPages; page += 1) {
      const resp = await (complete ? apiGetFresh : apiGet)(`${path}?limit=100${token ? `&token=${encodeURIComponent(token)}` : ''}`);
      if (complete && !Array.isArray(resp?.[key])) throw httpError(502, `IBM Cloud Projects did not return the project's ${key}.`);
      if (Array.isArray(resp?.[key])) out.push(...resp[key]);
      try {
        token = resp?.next?.href ? new URL(resp.next.href, config.projectsApiUrl).searchParams.get('token') || '' : '';
      } catch {
        token = '';
      }
      if (!token) return out;
    }
    if (complete) throw httpError(502, `IBM Cloud Projects returned more ${key} than Workplane reads.`);
    return out;
  }

  /**
   * A project's configurations. The list gives only a summary (name, state, versions); outputs, needs-attention items
   * and the workspace come with each configuration's own record, read for the ones that have run (`details`).
   */
  async function listConfigs(projectId, { details = false } = {}) {
    const base = `/v1/projects/${encodeURIComponent(projectId)}/configs`;
    const list = await apiList(base, 'configs');
    if (!details) return list;
    let budget = MAX_RESOURCE_CONFIGS;
    return Promise.all(
      list.map(async (c) => {
        const ran = !['', 'draft'].includes(String(c?.state || '').toLowerCase()) || c?.deployed_version || c?.approved_version;
        if (!c?.id || !ran || budget <= 0) return c;
        budget -= 1;
        const full = await apiGet(`${base}/${encodeURIComponent(c.id)}`).catch(() => null);
        if (!full) return { ...c, unread: true };
        const outputs = Array.isArray(full.outputs) && !isUndeployed({ ...c, ...full }) ? full.outputs : [];
        // IBM left the sensitive flag off some outputs: ask what the template declares before showing them.
        const declared = outputs.some(needsDeclaration) ? await outputDeclarations(full.schematics?.workspace_crn) : {};
        return { ...c, outputs, declared, inputs: full.definition?.inputs || {}, needs_attention_state: full.needs_attention_state, last_deployed: full.last_deployed, last_undeployed: full.last_undeployed, config_error: full.config_error };
      })
    );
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
      return [...live, ...withSamples];
    } catch (err) {
      // With sample data on, the samples still show when IBM Cloud Projects can't be reached.
      if (withSamples.length && err?.code === 'projects_unavailable') return withSamples;
      throw err;
    }
  }

  /**
   * The team's projects are those in Workplane's own resource group and the ones an Admin added, whatever else its access
   * lets it see. One whose group isn't known isn't the team's. Takes IBM Cloud's own project records.
   */
  const inOwnGroup = (p) => Boolean(config.resourceGroupId) && p?.resource_group_id === config.resourceGroupId;
  async function listSuggestions() {
    if (!config.projectDiscovery) return { enabled: false, suggestions: [] };
    if (config.demoMode) return { enabled: true, suggestions: [] };
    const live = await listLiveProjects({ others: true });
    return {
      enabled: true,
      suggestions: live
        .map((p) => ({ id: p.id, name: p.name, region: p.region, configCount: p.configCount, consoleUrl: p.consoleUrl }))
    };
  }

  /** The team's projects with their configurations, or (`others`) the ones it doesn't have. Only those are read further. */
  async function listLiveProjects({ others = false } = {}) {
    if (!iamClient?.isConfigured()) {
      throw projectsUnavailableError('IAM is not configured (no trusted profile or API key).');
    }
    try {
      const added = new Set(await importedProjectIds());
      const items = (await apiList('/v1/projects', 'projects')).filter((p) => (inOwnGroup(p) || added.has(p.id)) !== others);
      const results = [];
      const configsOf = await Promise.all(
        items.map((p) =>
          listConfigs(p.id, { details: true }).catch((err) => {
            logError(`Failed listing configs for project ${p.id}`, err);
            return null;
          })
        )
      );
      for (const [i, p] of items.entries()) {
        const configs = configsOf[i] || [];
        const classified = classifyProjectState(configs);
        const outputs = [];
        for (const c of configs) {
          if (Array.isArray(c?.outputs)) {
            for (const o of c.outputs) {
              if (o?.name) {
                outputs.push({ ...shownOutput(o, c.declared?.[o.name], c.inputs?.[OWNER_EMAIL_KEY]), configName: c.definition?.name || c.name || c.id });
              }
            }
          }
        }
        results.push({
          id: p.id,
          crn: String(p.crn || ''),
          configs: configs.filter((c) => c?.id).map((c) => ({ id: String(c.id), name: String(c.definition?.name || c.name || c.id), state: String(c.state || ''), ...(heldState(c) ? { heldState: heldState(c) } : {}), ...(lastUndeploy(c) ? { lastUndeploy: lastUndeploy(c) } : {}), ...(c.unread ? { unread: true } : {}) })),
          name: p.definition?.name || p.id,
          region: p.location || config.region,
          resourceGroupId: p.resource_group_id || '',
          ...(inOwnGroup(p) ? {} : { outsideGroup: true }),
          configCount: configs.length,
          // The teardown job must not take "couldn't read them" for "nothing left to undeploy".
          ...(configsOf[i] ? {} : { configsUnavailable: true }),
          status: classified.status,
          statusLabel: classified.statusLabel,
          statusTone: classified.statusTone,
          needsAttentionState: classified.needsAttentionState,
          consoleUrl: `https://cloud.ibm.com/projects/${encodeURIComponent(p.id)}`,
          // Whether the template was given its owner (never who), and how they sign in, for the first-visit note.
          ...(configs.some((c) => isEmail(c.inputs?.[OWNER_EMAIL_KEY])) ? { ownerSet: true, ownerSignIn: configs.map((c) => String(c.inputs?.owner_signin || '')).find((m) => ['google', 'password'].includes(m)) || 'both' } : {}),
          architectures: configs
            .filter((c) => c?.definition?.locator_id)
            .map((c) => ({ configName: c.definition?.name || c.name || c.id, locatorId: String(c.definition.locator_id) })),
          outputs
        });
      }
      if (!timersOn()) return results;
      // Self-destruct timers live only in each project's IBM Cloud tags.
      // Workplane runs them only in its own resource group: elsewhere a tag is another team's, and only noted.
      return await Promise.all(results.map(async (r) => {
        const timed = withSelfDestruct(r, r.crn ? await getTags(r.crn).catch(() => []) : []);
        return r.outsideGroup ? { ...r, ...(timed.selfDestruct ? { timerElsewhere: true } : {}) } : timed;
      }));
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

  async function taggingCall(path, { method = 'GET', body, fresh = false } = {}) {
    const token = await iamClient.getAccessToken();
    const res = await fetchImpl(`${config.taggingApiUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      ...(fresh ? { ibmFresh: true } : {})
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

  /** User tags on a resource (cached a minute, unless `fresh`). */
  async function getTags(crn, { fresh = false } = {}) {
    const hit = fresh ? null : tagCache.get(crn);
    if (hit && Date.now() - hit.at < 60_000) return hit.tags;
    const json = await taggingCall(`/v3/tags?tag_type=user&limit=100&attached_to=${encodeURIComponent(crn)}`, { fresh });
    const tags = (Array.isArray(json?.items) ? json.items : []).map((t) => String(t?.name || '')).filter(Boolean);
    tagCache.set(crn, { at: Date.now(), tags });
    return tags;
  }

  /** A project's tags as they are now, never from a cache. Throws when they can't be read: that isn't "no timer". */
  async function readTimerTags(projectId, { crn = '' } = {}) {
    if (config.demoMode) return [...(demoTags.get(projectId) || [])];
    if (!iamClient?.isConfigured()) throw projectsUnavailableError('IAM is not configured (no trusted profile or API key).');
    return getTags(crn || (await projectCrn(projectId)), { fresh: true });
  }
  /** The self-destruct timer those tags describe, or null when there is none. */
  const readTimer = async (projectId, opts) => selfDestructFromTags(await readTimerTags(projectId, opts));

  /**
   * Every configuration's own record, read now, for the teardown job: its state, what an earlier version may hold, and
   * which deploy and undeploy ran last (`deployRun`, `undeployRun`: the job's ID, '?' when IBM Cloud gives none, '' for
   * no run). `unread` marks one that couldn't be read; a project whose list can't be read throws.
   */
  async function readTeardownConfigs(projectId) {
    const base = `/v1/projects/${encodeURIComponent(projectId)}/configs`;
    const run = (r) => (r && typeof r === 'object' ? String(r.job?.id || '?') : '');
    const list = (await apiList(base, 'configs', 5, { complete: true })).filter((c) => c?.id);
    return Promise.all(
      list.map(async (c) => {
        const full = await apiGetFresh(`${base}/${encodeURIComponent(c.id)}`).catch(() => null);
        // No state in the answer is no answer.
        if (!full?.state) return { id: String(c.id), state: String(c.state || ''), unread: true };
        const now = { ...c, ...full };
        return { id: String(c.id), state: String(full.state), heldState: heldState(now), deployedVersion: Boolean(now.deployed_version), lastUndeploy: lastUndeploy(now), deployRun: run(now.last_deployed), undeployRun: run(now.last_undeployed) };
      })
    );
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
    // A project named "slow" takes longer than its estimate, to show that state.
    const age = (Date.now() - (d.at || 0)) / (/slow/i.test(demoState.find((p) => p.id === projectId)?.name || '') ? 10 : 1);
    if (d.state === 'validating' && age > DEMO_STEP_MS) {
      Object.assign(d, d.fail ? { state: 'validating_failed', last_validated: { result: 'failed', job: { id: `demo-job-validate-${d.runs}` } }, needs_attention_state: [{ event_id: 'validation_failed', message: 'Validation failed: the sample template asked for an input that has no value.' }] } : { state: 'validated', last_validated: { result: 'passed', job: { id: `demo-job-validate-${d.runs}` } } });
    }
    if (d.state === 'deploying' && age > DEMO_STEP_MS) {
      Object.assign(d, { state: 'deployed', last_deployed: { result: 'passed', job: { id: `demo-job-deploy-${d.runs}` } } });
      const proj = demoState.find((p) => p.id === projectId);
      if (proj) Object.assign(proj, { status: 'deployed', statusLabel: 'Deployed', statusTone: 'green' });
    }
    demoConfigs.set(projectId, d);
    return { id: `${projectId}-cfg`, ...structuredClone(d), __transactionId: '' };
  }
  function demoMove(projectId, state) {
    const d = demoConfigs.get(projectId) || { state: 'draft' };
    // Each run has its own jobs, as in IBM Cloud: Deploy again must not read the last run's result.
    demoConfigs.set(projectId, { ...d, state, at: Date.now(), runs: (d.runs || 0) + (state === 'validating' ? 1 : 0) });
    return { state };
  }
  const configPath = (projectId, configId) => `/v1/projects/${encodeURIComponent(projectId)}/configs/${encodeURIComponent(configId)}`;

  /** The configuration as IBM Cloud Projects has it now (GET …/configs/{id}, never from cache). */
  async function getConfigDetail(projectId, configId) {
    if (config.demoMode) return demoDetail(projectId);
    return apiGetFresh(configPath(projectId, configId));
  }
  /**
   * Set one input on a configuration that hasn't run yet (PATCH …/configs/{id}). IBM calls the body a change delta but
   * doesn't say whether `inputs` merges or replaces, so every current input is sent along, and the answer is checked:
   * false when anything else changed.
   */
  async function setConfigInput(projectId, configId, inputs, key, value) {
    const next = { ...inputs, [key]: value };
    const saved = await apiSend('PATCH', configPath(projectId, configId), { definition: { inputs: next } });
    const got = saved?.definition?.inputs || {};
    return Object.keys(next).every((k) => JSON.stringify(got[k]) === JSON.stringify(next[k]));
  }
  /** POST …/configs/{id}/validate: Projects runs the Schematics plan and Code Risk Analyzer checks. */
  async function validateConfig(projectId, configId) {
    if (config.demoMode) {
      const proj = demoState.find((p) => p.id === projectId);
      demoMove(projectId, 'validating');
      if (/fail/i.test(proj?.name || '')) demoConfigs.get(projectId).fail = true;
      return { state: 'validating' };
    }
    return apiPost(`${configPath(projectId, configId)}/validate`, undefined, { alreadyOk: true });
  }
  /** POST …/configs/{id}/approve, with a comment saying who approved it and why (it only takes a validated configuration). */
  async function approveConfig(projectId, configId, comment = '') {
    if (config.demoMode) return demoMove(projectId, 'approved');
    return apiPost(`${configPath(projectId, configId)}/approve`, { comment: String(comment || 'Approved in Workplane').slice(0, 256) }, { alreadyOk: true });
  }
  /** POST …/configs/{id}/deploy: Projects runs the Schematics apply for the approved version. */
  async function deployConfig(projectId, configId) {
    if (config.demoMode) return demoMove(projectId, 'deploying');
    return apiPost(`${configPath(projectId, configId)}/deploy`, undefined, { alreadyOk: true });
  }

  /**
   * Undeploy one configuration through IBM Cloud Projects (which runs the Schematics destroy for it). `already`: there's
   * nothing to undeploy. `busy`: it wasn't started, because another run is still going.
   */
  async function undeployConfig(projectId, configId) {
    if (config.demoMode) return { state: 'undeploying' };
    const answer = await apiPost(`${configPath(projectId, configId)}/undeploy`, undefined, { alreadyOk: true });
    return answer.busy ? { busy: true } : answer;
  }

  async function schematicsGet(region, path) {
    const token = await iamClient.getAccessToken();
    // A workspace answers at its own region's endpoint; an overridden URL (tests, private endpoints) is used as given.
    const base = region && /^https:\/\/schematics\.cloud\.ibm\.com$/.test(config.schematicsApiUrl || '') ? `https://${region}.schematics.cloud.ibm.com` : config.schematicsApiUrl;
    const res = await fetchImpl(`${base}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
    if (!res.ok) throw upstreamError('IBM Cloud Schematics', res, { bodyText: await res.text().catch(() => ''), expose: false });
    return res.json();
  }

  /**
   * Which of a workspace's outputs its template declares sensitive (GET /v2/workspaces/{id}/output_values): names and
   * flags only. {} when it can't be read, so the outputs IBM didn't mark stay hidden.
   */
  async function outputDeclarations(workspaceCrn) {
    const ws = workspaceFromCrn(workspaceCrn);
    if (!ws) return {};
    return schematicsGet(ws.region, `/v2/workspaces/${encodeURIComponent(ws.id)}/output_values`).then(declaredSensitivity, () => ({}));
  }

  /**
   * The Terraform state of a configuration's Schematics workspace (GET /v1/workspaces/{id}, then
   * …/runtime_data/{template ID}/state_store), or null before it has one. IBM marks state_store deprecated, without a
   * date; its replacement is GET /v2/jobs/{job_id}/files?file_type=state_file, with the job ID of the last deploy
   * (the configuration's last_deployed.job.id). Move to it once a live deploy has shown what that returns.
   */
  async function readState(projectId, configId) {
    const detail = await apiGet(configPath(projectId, configId));
    const ws = workspaceFromCrn(detail?.schematics?.workspace_crn);
    if (!ws) return null;
    const base = `/v1/workspaces/${encodeURIComponent(ws.id)}`;
    const tid = String((await schematicsGet(ws.region, base))?.template_data?.[0]?.id || '');
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(tid)) return null;
    return { workspaceId: ws.id, state: await schematicsGet(ws.region, `${base}/runtime_data/${encodeURIComponent(tid)}/state_store`) };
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
      for (const c of (await listConfigs(projectId)).slice(0, MAX_RESOURCE_CONFIGS)) {
        const read = await readState(projectId, c.id);
        if (read) out.push(...stickyResourcesFromState(read.state));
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
    for (const c of (await listConfigs(projectId)).slice(0, MAX_RESOURCE_CONFIGS)) {
      const name = String(c.definition?.name || c.name || c.id);
      try {
        const read = await readState(projectId, c.id);
        if (!read) continue;
        const serial = Number.isFinite(Number(read.state?.serial)) ? Number(read.state.serial) : null;
        configs.push({ id: String(c.id), name, workspaceId: read.workspaceId, serial, resources: sanitizeState(read.state) });
      } catch (err) {
        errors.push(`${name}: ${String(err?.message || err).slice(0, 120)}`);
      }
    }
    return { source: configs.length ? 'terraform-state' : 'none', configs, errors };
  }

  /**
   * What a project deployed, from IBM Cloud Projects: each configuration's state, last deploy result (`at` is its last change),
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
          ...(last ? { lastDeploy: { result: String(last.result || last.job?.result || ''), at: String(detail?.modified_at || '') } } : {}),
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

  const trustUrl = (tail = '') => `${config.iamUrl || 'https://iam.cloud.ibm.com'}/v1/profiles/${encodeURIComponent(config.projectDeployTrustedProfileId)}/identities/crn${tail}`;
  /**
   * One change to the deploy profile's trust. IAM answers 409 when the same profile is updated several times in quick
   * succession (it does not mean "already trusted"), and asks callers to leave a few seconds between updates.
   */
  async function changeTrust(url, init) {
    let res;
    for (let attempt = 1; ; attempt += 1) {
      const token = await iamClient.getAccessToken();
      res = await fetchImpl(url, { ...init, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(init.headers || {}) } });
      if (res.status !== 409 || attempt >= TRUST_ATTEMPTS) return res;
      await sleep(TRUST_RETRY_MS * attempt);
    }
  }

  /**
   * Add a project to the deploy trusted profile's trust (IAM Identity API: POST /v1/profiles/{id}/identities/crn with
   * the project's CRN), as IBM documents for authorizing a project to deploy with a trusted profile. Workplane's own
   * profile may update that one profile only. Returns { ok, reason }: on a refusal the project and configuration are
   * still created, and the reason is shown on the project's tile (an Admin can add the trust in IAM, or Deploy retries).
   */
  async function ensureDeployTrust(projectCrn, projectName = '') {
    if (config.demoMode) return { ok: true };
    if (!projectCrn || !config.projectDeployTrustedProfileId) return { ok: false, reason: 'Workplane has no deploy profile to add this project to.' };
    try {
      const res = await changeTrust(trustUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: projectCrn, type: 'crn', description: `IBM Cloud Projects project ${String(projectName).slice(0, 150)} ${TRUST_NOTE}` })
      });
      if (res.ok) return { ok: true };
      const said = ibmErrorMessage(await res.text().catch(() => ''));
      logError('Could not add the project to the deploy trusted profile', Object.assign(new Error(said || `IAM Identity returned ${res.status}`), { statusCode: res.status }));
      const { transactionId } = upstreamDetails('IBM Cloud IAM', res);
      const reason = res.status === 409 ? 'IAM was busy with another change to the deploy profile' : [401, 403].includes(res.status) ? 'IAM didn’t allow the change' : `IAM returned ${res.status}`;
      return { ok: false, reason, ...(transactionId ? { transactionId } : {}) };
    } catch (err) {
      logError('Could not add the project to the deploy trusted profile', err);
      return { ok: false, reason: "IAM couldn't be reached" };
    }
  }

  /**
   * Take a project off the deploy trusted profile's trust (DELETE …/identities/crn/{crn}) once Workplane has torn it
   * down, so the profile trusts only projects that may still deploy. Deploy adds it back if someone deploys the project
   * again. Best effort: true when it's gone.
   */
  async function removeDeployTrust(projectCrn) {
    if (config.demoMode) return true;
    if (!projectCrn || !config.projectDeployTrustedProfileId || !iamClient?.isConfigured?.()) return false;
    try {
      const res = await changeTrust(trustUrl(`/${encodeURIComponent(projectCrn)}`), { method: 'DELETE' });
      if (res.ok || res.status === 404) return true;
      logError('Could not remove the project from the deploy trusted profile', Object.assign(new Error(`IAM Identity returned ${res.status}`), { statusCode: res.status }));
    } catch (err) {
      logError('Could not remove the project from the deploy trusted profile', err);
    }
    return false;
  }

  /**
   * IBM Cloud checks the permission to create a project against the whole account, so access
   * to Workplane's resource group isn't enough. Says which permission is missing and the way on without it.
   */
  const createRefused = (name) =>
    `IBM Cloud didn't let Workplane create the project, so nothing was created. ${config.projectCreateRole
      ? `Creating projects takes permission for the whole account, and the custom role this Workplane has for it (${config.projectCreateRole}) didn't work. An Admin checks in IBM Cloud IAM that it still holds resource-controller.instance.create for IBM Cloud Projects; a new role can take a few minutes.`
      : 'Creating projects takes permission for the whole account, and this Workplane only has access to its own resource group. An Admin turns it on with the commands in the project_creation_note output of Workplane\'s own IBM Cloud project.'} To go on now, an Admin creates an empty project named “${name}” in the ${config.resourceGroupName} resource group in IBM Cloud Projects. Then try again, and Workplane uses it.`;

  /**
   * The empty project an Admin made for this one: the same name, in Workplane's own resource group, with no configuration
   * in it. Null when there is none, or when that can't be told for certain.
   */
  async function emptyProjectNamed(name) {
    const found = (await apiList('/v1/projects', 'projects', 5, { complete: true })).find((p) => inOwnGroup(p) && p.definition?.name === name && !/delet/i.test(String(p.state || '')));
    if (!found) return null;
    const configs = await apiList(`/v1/projects/${encodeURIComponent(found.id)}/configs`, 'configs', 5, { complete: true });
    return configs.length ? null : found;
  }

  /**
   * Take projects that no longer exist off the deploy profile's trust: deleting a project in IBM Cloud leaves its CRN
   * there. Only trust Workplane added itself (by its description) is looked at: what someone added by hand stays.
   *
   * A project counts as gone only when it's missing from a complete list read after the trust was, and a minute later (one
   * created this moment may not be listed yet) IBM Cloud answers 404 for it, right after the same identity could read
   * another project in the group. A 401 or 403 says nothing about the project: Workplane may have lost its access, and
   * would take the trust of every live project away. Returns how many.
   */
  async function pruneDeployTrust() {
    if (config.demoMode || !config.projectDeployTrustedProfileId || !config.resourceGroupId || !iamClient?.isConfigured?.()) return 0;
    const token = await iamClient.getAccessToken();
    const res = await fetchImpl(trustUrl().replace(/\/crn$/, ''), { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, ibmFresh: true });
    if (!res.ok) throw upstreamError('IBM Cloud IAM', res, { bodyText: await res.text().catch(() => ''), expose: false });
    const body = await res.json();
    const trusted = (Array.isArray(body?.identities) ? body.identities : []).filter((i) => String(i?.description || '').endsWith(TRUST_NOTE)).map((i) => String(i?.identifier || '')).filter((crn) => /^crn:v1:[^:]+:[^:]+:project:/.test(crn));
    if (!trusted.length) return 0;
    const projects = await apiList('/v1/projects', 'projects', 10, { complete: true });
    const listed = new Set(projects.map((p) => String(p.crn || '')));
    const known = projects.find((p) => p?.id && inOwnGroup(p));
    const missing = trusted.filter((crn) => !listed.has(crn));
    if (!missing.length || !known) return 0;
    const statusOf = (id) => apiGetFresh(`/v1/projects/${encodeURIComponent(id)}`).then(() => 200, (err) => err?.upstream?.status || 0);
    await sleep(GONE_CHECK_MS);
    let gone = 0;
    for (const crn of missing) {
      if ((await statusOf(known.id)) !== 200) return gone; // no proof of access: stop
      if ((await statusOf(crn.split(':')[7] || '-')) === 404 && (await removeDeployTrust(crn))) gone += 1;
    }
    return gone;
  }

  /** Why a create call failed, in words for everyone; the IDs stay on `err.upstream`. */
  function explainCreate(err, step) {
    const status = err?.upstream?.status;
    if (!status || err.friendly) return err;
    if (status === 401 || status === 403) {
      err.friendly = {
        code: 'projects_access',
        message: step === 'project'
          ? createRefused(err.projectName)
          : "IBM Cloud didn't let Workplane add this template to the project. Workplane needs Editor on IBM Cloud Projects in its resource group and Viewer on the team catalog: an Admin checks both in IBM Cloud IAM (its trusted profile), then you try again."
      };
      if (step === 'project') err.friendly.code = 'project_create_access';
    } else if (status === 409 || /already exist|unique|duplicate/i.test(err.ibmMessage || '')) {
      err.friendly = { code: 'project_name_taken', message: 'A project or configuration with this name already exists in the IBM Cloud account. Choose another name and try again.' };
    } else if (status === 400 || status === 422) {
      err.friendly = { code: 'projects_rejected', message: `IBM Cloud didn't accept the ${step === 'project' ? 'project' : "template's"} settings${err.ibmMessage ? `: ${err.ibmMessage.replace(/[.\s]+$/, '')}` : ''}. Check the name, region and inputs, then try again.` };
    }
    return err;
  }

  /**
   * Add the configuration to a new project. A project IBM Cloud just created can answer 404 for a few seconds. If the
   * configuration can't be added, the empty project is deleted again, so a retry with the same name works. One an Admin
   * made (`keep`) stays.
   */
  async function createFirstConfig(project, payload, { keep = false } = {}) {
    const path = `/v1/projects/${encodeURIComponent(project.id)}`;
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await apiPost(`${path}/configs`, payload);
      } catch (err) {
        if (err?.upstream?.status === 404 && attempt < NEW_PROJECT_ATTEMPTS) {
          await sleep(NEW_PROJECT_RETRY_MS * attempt);
          continue;
        }
        explainCreate(err, 'config');
        if (keep) throw err;
        // Only a project that is certainly empty: a refused or timed-out create may still have added the configuration.
        const gone = await apiGetFresh(`${path}/configs?limit=1`)
          .then((list) => Array.isArray(list?.configs) && list.configs.length === 0)
          .then((empty) => (empty ? apiSend('DELETE', path).then(() => true) : false))
          .catch((e) => (logError(`Could not delete the empty project ${project.id}`, e), false));
        if (gone) await removeDeployTrust(String(project.crn || ''));
        const left = gone ? 'The empty project was removed.' : 'The new project is still in IBM Cloud Projects; an Admin can check it and delete it there.';
        if (err.friendly) err.friendly = { ...err.friendly, message: `${err.friendly.message} ${left}` };
        throw err;
      }
    }
  }

  async function createProject({ name, description = '', region, offeringName, catalogId, offeringId, versionLocator = '', flavorName, inputs = {}, sendRegion = true, useDeployProfile = true }) {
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

    // The Projects API takes the resource group's name, not its ID (an ID answers "not authorized").
    if (!config.resourceGroupName) {
      throw Object.assign(httpError(503, "Workplane doesn't know its resource group's name, so it can't create projects. Ask an Admin to deploy Workplane again from its IBM Cloud project, which sets it.", { expose: true }), { code: 'resource_group_unknown' });
    }

    const projectPayload = {
      location: projectLocation(targetRegion),
      resource_group: config.resourceGroupName,
      definition: {
        name: cleanName,
        description: String(description || `Created from ${config.teamName}`).slice(0, 240),
        // Workplane deploys on purpose (One click deploy runs validate → approve → deploy itself), never on its own.
        auto_deploy: false,
        monitoring_enabled: true
      }
    };
    let madeByAdmin = false;
    const created = await apiPost('/v1/projects', projectPayload).catch(async (err) => {
      // Not allowed to create it: an Admin may have made it already, empty, for Workplane to fill.
      const ready = [401, 403].includes(err?.upstream?.status) ? await emptyProjectNamed(cleanName).catch((e) => (logError('Could not look for an empty project', e), null)) : null;
      if (!ready) throw explainCreate(Object.assign(err, { projectName: cleanName }), 'project');
      madeByAdmin = true;
      return ready;
    });

    let configId = '';
    let trust = null;
    if (catalogId && offeringId) {
      // IBM Cloud Projects may assume the deploy trusted profile only for projects it trusts by CRN, so add this one
      // before the configuration names the profile.
      if (profileId) trust = await ensureDeployTrust(String(created.crn || ''), cleanName);
      const cfg = await createFirstConfig(created, {
        definition: {
          name: `${cleanName.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}-config`,
          locator_id: versionLocator,
          // The trusted profile Projects deploys with, when the deployment names one (PROJECT_DEPLOY_TRUSTED_PROFILE_ID).
          // Without it, Projects uses the configuration's own authentication setting, and a missing one fails validation
          // with IBM Cloud's reason (shown on the tile).
          ...(profileId ? { authorizations: { method: 'trusted_profile', trusted_profile_id: profileId } } : {}),
          inputs: {
            // Only for templates with a region input (or whose inputs aren't known): others don't declare it.
            ...(sendRegion ? { region: targetRegion } : {}),
            ...(inputs && typeof inputs === 'object' ? inputs : {})
          }
        }
      }, { keep: madeByAdmin });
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
   * to. `own`: it's in Workplane's resource group, so it's on the team's list already; any other, an Admin adds.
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
      return { visible: true, own: true, name: proj.name };
    }
    if (!iamClient?.isConfigured()) throw projectsUnavailableError('IAM is not configured (no trusted profile or API key).');
    const token = await iamClient.getAccessToken();
    const res = await fetchImpl(`${config.projectsApiUrl}/v1/projects/${encodeURIComponent(projectId)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
    });
    // Projects answers 401 (ISB022E), not only 403, when an identity has no access.
    if ([401, 403, 404].includes(res.status)) return { visible: false };
    if (!res.ok) throw upstreamError('IBM Cloud Projects', res, { bodyText: await res.text().catch(() => '') });
    const body = await res.json().catch(() => ({}));
    return { visible: true, own: inOwnGroup(body), name: body?.definition?.name || body?.name || projectId };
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
    readTimer,
    readTimerTags,
    readTeardownConfigs,
    undeployConfig,
    pruneDeployTrust,
    getConfigDetail,
    setConfigInput,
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
