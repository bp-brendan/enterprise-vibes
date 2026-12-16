// Deploy governance: resource group classification from real inputs only, Deploy route checks, fail closed,
// Admins-only templates without the deploy profile, and the deploy profile's trust entries.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { loadConfig } from '../src/config.js';
import { ownerHash } from '../src/ephemeral.js';
import { checkConfigResourceGroup, deployTargetOf, enforceResourceGroup, mergeResourceGroupVars, parseGroupIds, resourceGroupIds, resourceGroupInputs, withResourceGroupPolicy } from '../src/resourceGroups.js';
import { createCatalogService, isPlaceholderVars, normalizeCatalogInput } from '../src/services/ibmCatalog.js';
import { createProjectsService } from '../src/services/ibmProjects.js';
import { AUTH_HINT, TRUST_HINT, withAuthHint } from '../src/services/deployPipeline.js';
import { runTeardown } from '../src/teardown.js';
import { PROD_ENV, TEST_SESSION_SECRET, fakeIamService, jsonResponse, startServer } from './helpers.js';

const ADMIN = 'admin@corp.example';
const USER = 'user@corp.example';
const PUBLIC_CATALOG_ID = '1082e7d2-5e2f-0a11-a3bc-f88a8e1931fc';
const CURATED = [
  ['da-enterprise-vibes', 'enterprise-vibes'],
  ['da-vpc-landing-zone', 'deploy-arch-ibm-slz-vpc'],
  ['da-roks-quickstart', 'deploy-arch-ibm-slz-ocp'],
  ['da-watsonx-starter', 'deploy-arch-ibm-watsonx-ai'],
  ['da-cloud-logs', 'deploy-arch-ibm-cloud-logs'],
  ['da-secrets-manager', 'deploy-arch-ibm-secrets-manager'],
  ['da-powervs-landing-zone', 'deploy-arch-ibm-pvs-inf'],
  ['da-code-engine-platform', 'deploy-arch-ibm-code-engine']
];
const RG_INPUT = { key: 'existing_resource_group_name', type: 'string', default_value: 'Default', custom_config: { type: 'resource_group' } };

/** A public Catalog Management that knows each curated template, with a real resource group input. */
function publicCatalogFetch({ configuration = [{ key: 'prefix', default_value: 'dev' }, RG_INPUT] } = {}) {
  return async (url) => {
    const u = String(url);
    if (u.includes('/api/v1-beta/offerings?digest=true')) {
      const resources = CURATED.map(([, name], i) => ({
        id: `off-${i}`,
        name,
        label: name,
        catalog_id: PUBLIC_CATALOG_ID,
        product_kind: 'solution',
        kinds: [{ versions: [{ version: '1.0.0', version_locator: `${PUBLIC_CATALOG_ID}.ver-${i}`, flavor: { name: 'standard', label: 'Standard' } }] }]
      }));
      return u.includes('offset=0') ? jsonResponse({ resources, total_count: resources.length }) : jsonResponse({ resources: [], total_count: resources.length });
    }
    const m = u.match(/\/api\/v1-beta\/versions\/([^?]+)/);
    if (m) return jsonResponse({ kinds: [{ versions: [{ version: '1.0.0', version_locator: decodeURIComponent(m[1]), flavor: { name: 'standard' }, configuration }] }] });
    return new Response('offline', { status: 503 });
  };
}

async function server(env = {}, overrides = {}) {
  const sent = [];
  const projectsService = overrides.projectsService || {
    listProjects: async () => [],
    createProject: async (body) => (sent.push(body), { id: `p${sent.length}`, name: body.name, consoleUrl: `https://cloud.ibm.com/projects/p${sent.length}`, outputs: [], configId: `c${sent.length}`, deployAuthorization: { trustedProfileId: body.useDeployProfile === false ? '' : 'Profile-deploy', trusted: true } })
  };
  const fullEnv = { ...PROD_ENV, ...env };
  const cfg = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: '/tmp/unused', PORT: '0', ...fullEnv });
  const catalogService = overrides.catalogFetch ? createCatalogService(cfg, { fetchImpl: overrides.catalogFetch, ...(overrides.iamClient ? { iamClient: overrides.iamClient } : {}) }) : undefined;
  const srv = await startServer(fullEnv, { iamService: fakeIamService(), projectsService, ...(catalogService ? { catalogService } : {}), ...(overrides.server || {}) });
  const call = async (who, method, pathname, body) => {
    const res = await fetch(`${srv.baseUrl}${pathname}`, { method, headers: { Cookie: srv.cookieFor(who, who === ADMIN ? 'admin' : 'user'), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  return { srv, call, sent };
}

/* ---------- 1. Classification from real inputs ---------- */

test('classification: placeholder inputs are "checking" (never Admins only); ID inputs and rg_id pickers are fillable', () => {
  const placeholder = [{ key: 'prefix', default: 'team' }];
  assert.equal(isPlaceholderVars(placeholder), true);
  assert.equal(deployTargetOf({ inputsKnown: false, variables: placeholder }), 'checking');
  assert.equal(deployTargetOf({ variables: [{ key: 'resource_group_id' }] }), 'your-group');
  assert.equal(deployTargetOf({ variables: [{ key: 'existing_resource_group_id' }] }), 'your-group');
  const picker = normalizeCatalogInput({ key: 'rg', type: 'string', custom_config: { type: 'resource_group', config_constraints: { identifier: 'rg_id' } } });
  assert.equal(picker.resourceGroupIdentifier, 'rg_id');
  assert.deepEqual(resourceGroupInputs([picker, { key: 'resource_group_name' }]), { nameKeys: ['resource_group_name'], idKeys: ['rg'], useExistingKey: null });
  // IDs come from Workplane's own group and Terraform's map; bad entries are dropped.
  assert.deepEqual(parseGroupIds('{"Sandbox":"abc123","bad<name>":"x","ok":"not an id!"}'), { sandbox: 'abc123' });
  const ids = resourceGroupIds({ resourceGroupName: 'team-rg', resourceGroupId: 'rgid1', deployResourceGroupIds: { sandbox: 'rgid2' } });
  assert.deepEqual(ids, { sandbox: 'rgid2', 'team-rg': 'rgid1' });
  const item = withResourceGroupPolicy({ label: 'Web', variables: [{ key: 'resource_group_id', default: '' }] }, ['team-rg', 'sandbox'], ids);
  assert.equal(item.deployTarget, 'your-group');
  assert.deepEqual(item.variables[0].options, [{ label: 'team-rg', value: 'rgid1' }, { label: 'sandbox', value: 'rgid2' }]);
  assert.deepEqual(enforceResourceGroup(item, { allowed: ['team-rg', 'sandbox'], ids, chosen: 'sandbox' }).fill, { resource_group_id: 'rgid2' });
  assert.throws(() => enforceResourceGroup(item, { allowed: ['team-rg'], ids, inputs: { resource_group_id: 'someone-elses' } }), (e) => e.statusCode === 400);
  // An ID input with no known ID for any allowed group can't be filled: Admins only.
  assert.equal(withResourceGroupPolicy({ variables: [{ key: 'resource_group_id' }] }, ['team-rg'], {}).deployTarget, 'own-group');
  // Real inputs merged into placeholders keep the other inputs.
  assert.deepEqual(mergeResourceGroupVars(placeholder, [{ key: 'prefix', default: 'x' }, { key: 'resource_group_name' }]).map((v) => v.key), ['prefix', 'resource_group_name']);
});

test('fail closed: checking and no-allowed-group refuse members; Admins get warnings; demo mode allows checking', () => {
  const checking = { label: 'T', inputsKnown: false, variables: [] };
  assert.throws(() => enforceResourceGroup(checking, { allowed: ['team-rg'] }), (e) => e.statusCode === 503 && e.expose === true && /couldn't read T's inputs/.test(e.message));
  assert.match(enforceResourceGroup(checking, { allowed: ['team-rg'], role: 'admin' }).warning, /didn't fill or check/);
  assert.equal(enforceResourceGroup(checking, { allowed: ['team-rg'], unknownOk: true }).group, 'team-rg');
  const web = { label: 'Web', variables: [{ key: 'resource_group_name' }] };
  assert.throws(() => enforceResourceGroup(web, { allowed: [] }), (e) => e.statusCode === 503 && /only Admins can start or deploy/.test(e.message));
  assert.match(enforceResourceGroup(web, { allowed: [], role: 'admin' }).warning, /resource group name isn't set/);
});

test('every curated template: members are never locked out by placeholders; the real inputs decide at start', async () => {
  // Offline catalog: inputs can't be read, so members get a clear "try again" (fail closed), never "Admins only".
  const { srv, call, sent } = await server();
  try {
    for (const [id, name] of CURATED) assert.equal((await call(ADMIN, 'POST', '/api/catalog/team-das', { id, name })).status, 201, id);
    const cat = (await call(USER, 'GET', '/api/catalog')).data;
    for (const [id] of CURATED) {
      const item = cat.privateOfferings.find((o) => o.id === id);
      assert.equal(item.deployTarget, 'checking', `${id}: curated placeholder inputs never classify`);
      assert.equal(item.deployTargetLabel, 'Resource group checked at start');
      assert.deepEqual(item.allowedResourceGroups, ['team-rg']);
      const res = await call(USER, 'POST', '/api/projects', { name: `${id.slice(3, 20)}-x`, offeringId: id });
      assert.equal(res.status, 503, `${id}: ${JSON.stringify(res.data)}`);
      assert.match(res.data.error, /couldn't read .* inputs from IBM Cloud/);
    }
    assert.equal(sent.length, 0);
  } finally {
    await srv.close();
  }

  // With the public catalog readable: each starts for a member, filled with the allowed group.
  const live = await server({}, { catalogFetch: publicCatalogFetch() });
  try {
    for (const [id, name] of CURATED) assert.equal((await live.call(ADMIN, 'POST', '/api/catalog/team-das', { id, name })).status, 201, id);
    for (const [id] of CURATED) {
      const res = await live.call(USER, 'POST', '/api/projects', { name: `${id.slice(3, 20)}-y`, offeringId: id });
      assert.equal(res.status, 201, `${id}: ${JSON.stringify(res.data)}`);
      assert.equal(live.sent.at(-1).inputs.existing_resource_group_name, 'team-rg', id);
      assert.notEqual(live.sent.at(-1).useDeployProfile, false);
    }
    // The reads are cached: the list now shows the real classification.
    const cat = (await live.call(USER, 'GET', '/api/catalog')).data;
    for (const [id] of CURATED) assert.equal(cat.privateOfferings.find((o) => o.id === id).deployTarget, 'your-group', id);
  } finally {
    await live.srv.close();
  }

  // A template whose real inputs have no resource group input: Admins only, decided from the catalog, not a guess.
  const none = await server({}, { catalogFetch: publicCatalogFetch({ configuration: [{ key: 'prefix', default_value: 'dev' }] }) });
  try {
    await none.call(ADMIN, 'POST', '/api/catalog/team-das', { id: 'da-vpc-landing-zone', name: 'deploy-arch-ibm-slz-vpc' });
    const res = await none.call(USER, 'POST', '/api/projects', { name: 'vpc-x', offeringId: 'da-vpc-landing-zone' });
    assert.equal(res.status, 403);
    assert.match(res.data.error, /no resource group input Workplane can fill/);
  } finally {
    await none.srv.close();
  }
});

test('demo flavor starters (live team catalog offerings) are "Deploys to your group" for members, through the real merge', async () => {
  const starters = [];
  for (const name of ['serverless-ai-starter', 'regulated-microservice']) {
    const json = JSON.parse(await fs.readFile(new URL(`../../starter-templates/${name}/ibm_catalog.json`, import.meta.url), 'utf8'));
    const flavor = json.products[0].flavors[0];
    starters.push({ id: `priv-${name}`, name, label: json.products[0].label, product_kind: 'solution', kinds: [{ format_kind: 'terraform', install_kind: 'terraform', versions: [{ version: '1.0.0', state: { current: 'new' }, version_locator: `teamcat.v-${name}`, flavor: { name: flavor.name, label: flavor.label }, configuration: flavor.configuration }] }] });
  }
  const iamClient = { isConfigured: () => true, getAccessToken: async () => 't' };
  const catalogFetch = async (url) => (String(url).includes('/catalogs/teamcat/offerings') ? jsonResponse({ resources: starters }) : new Response('offline', { status: 503 }));
  const { srv, call, sent } = await server({ TEAM_CATALOG_ID: 'teamcat' }, { catalogFetch, iamClient });
  try {
    // Workplane imports them from catalog.json and never validates them in Catalog Management: they still deploy.
    await srv.store.saveCatalogSpec({ offerings: starters.map((s) => ({ name: s.name, version: 'v1.0.0' })) });
    const cat = (await call(USER, 'GET', '/api/catalog')).data;
    for (const s of starters) {
      const item = cat.privateOfferings.find((o) => o.name === s.name);
      assert.ok(item, s.name);
      assert.equal(item.deployTarget, 'your-group', s.name);
      const res = await call(USER, 'POST', '/api/projects', { name: `${s.name.slice(0, 20)}-dev`, offeringId: item.id });
      assert.equal(res.status, 201, JSON.stringify(res.data));
      assert.equal(sent.at(-1).inputs.resource_group_name, 'team-rg');
      assert.equal(sent.at(-1).versionLocator, `teamcat.v-${s.name}`);
    }
  } finally {
    await srv.close();
  }
});

test('fail closed on the server: no RESOURCE_GROUP_NAME refuses members, Admins start with a warning', async () => {
  const WEB = { id: 'web', name: 'web', label: 'Web', variables: [{ key: 'resource_group_name', default: '' }] };
  const { srv, call } = await server({ RESOURCE_GROUP_NAME: '' });
  try {
    await srv.store.updateConfig({ teamCatalogDAs: [WEB] });
    let res = await call(USER, 'POST', '/api/projects', { name: 'web-a', offeringId: 'web' });
    assert.equal(res.status, 503);
    assert.match(res.data.error, /resource group name isn't set/);
    res = await call(ADMIN, 'POST', '/api/projects', { name: 'web-b', offeringId: 'web' });
    assert.equal(res.status, 201);
    assert.match(res.data.warning, /can't fill or check/);
  } finally {
    await srv.close();
  }
});

test('Admins-only templates: created without the deploy profile, never one click deployed, with a finish link', async () => {
  const LZ = { id: 'lz', name: 'lz', label: 'Landing zone', variables: [{ key: 'prefix', default: 'lz' }], team: { oneClick: true } };
  const { srv, call, sent } = await server();
  try {
    await srv.store.updateConfig({ teamCatalogDAs: [LZ] });
    const res = await call(ADMIN, 'POST', '/api/projects', { name: 'lz-a', offeringId: 'lz', deploy: true });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    assert.equal(sent[0].useDeployProfile, false);
    assert.equal(res.data.project.deployment, undefined, 'no one click deploy with the profile');
    assert.deepEqual(res.data.project.finishInProjects, { url: 'https://cloud.ibm.com/projects/p1', text: 'Finish in IBM Cloud Projects: deploy with your own access' });
    assert.match(JSON.stringify(await srv.store.getAuditLog(5)), /as a draft, no team resource group input/);
  } finally {
    await srv.close();
  }
  // The projects service leaves the authorization off (and the trust untouched) for these.
  const posts = [];
  const fetchImpl = async (url, opts = {}) => {
    posts.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
    if (url.endsWith('/configs')) return jsonResponse({ id: 'cfg-1' }, 201);
    return jsonResponse({ id: 'p1', crn: 'crn:p1', definition: { name: 'lz-a' } }, 201);
  };
  const svc = createProjectsService({ projectsApiUrl: 'https://p', demoMode: false, resourceGroupName: 'team-rg', projectDeployTrustedProfileId: 'Profile-deploy', teamName: 'Team' }, { iamClient: { isConfigured: () => true, getAccessToken: async () => 't' }, fetchImpl });
  const created = await svc.createProject({ name: 'lz-a', catalogId: 'cat', offeringId: 'off', versionLocator: 'cat.v1', inputs: {}, useDeployProfile: false });
  assert.equal(posts.some((p) => p.url.includes('/identities/')), false);
  assert.equal(posts.find((p) => p.url.endsWith('/configs')).body.definition.authorizations, undefined);
  assert.deepEqual(created.deployAuthorization, { trustedProfileId: '', trusted: false });
});

/* ---------- 2. Deploy / Deploy again ---------- */

function deployProjects({ authz = { method: 'trusted_profile', trusted_profile_id: 'Profile-deploy' }, inputs = { existing_resource_group_name: 'team-rg' }, locator = 'teamcat.v1', slow = null, owner = USER } = {}) {
  const calls = [];
  const proj = { id: 'proj-1', name: 'web-dev', crn: 'crn:proj-1', configs: [{ id: 'cfg-1', state: 'draft' }], consoleUrl: 'https://cloud.ibm.com/projects/proj-1', status: 'draft', selfDestruct: { owner: ownerHash(TEST_SESSION_SECRET, owner), expiresAt: new Date(Date.now() + 3600e3).toISOString(), expiresTag: 'x' } };
  return {
    calls,
    listProjects: async () => [proj],
    getConfigDetail: async (pid, cid) => {
      calls.push(['detail', pid, cid]);
      if (slow) await slow;
      return { state: 'draft', definition: { authorizations: authz, inputs, locator_id: locator } };
    },
    ensureDeployTrust: async (crn) => (calls.push(['trust', crn]), { ok: true }),
    validateConfig: async () => (calls.push(['validate']), { state: 'validating' }),
    approveConfig: async () => ({}),
    deployConfig: async () => ({})
  };
}

const DEPLOY_ENV = { PROJECT_DEPLOY_TRUSTED_PROFILE_ID: 'Profile-deploy' };

test('Deploy again: on the deploy profile, a template with a network rule input needs enable_cbr explicitly false, for Admins too', async () => {
  const RG = { existing_resource_group_name: 'team-rg' };
  const CLUB = { id: 'club', name: 'club', label: 'Clubhouse', catalogId: 'teamcat', privateOfferingId: 'off-club', importState: 'ready', privateVersions: [{ flavor: 'Standard', locator: 'teamcat.v1' }], variables: [{ key: 'existing_resource_group_name', default: '' }, { key: 'enable_cbr', type: 'boolean', default: true }] };
  const WEB = { ...CLUB, variables: CLUB.variables.slice(0, 1) };
  const profile = undefined; // the default: Workplane's deploy profile
  const own = { method: 'api_key' };
  for (const [name, who, item, inputs, authz, status] of [
    ['created before the input was filled', USER, CLUB, RG, profile, 409],
    ['the same, for an Admin', ADMIN, CLUB, RG, profile, 409],
    ['an Admin turned it on', ADMIN, CLUB, { ...RG, enable_cbr: true }, profile, 409],
    ['on, and the template is gone from the team catalog', ADMIN, null, { ...RG, enable_cbr: 'true' }, profile, 409],
    ['unset placeholder', ADMIN, CLUB, { ...RG, enable_cbr: '__NOT_SET__' }, profile, 409],
    ['explicitly off', USER, CLUB, { ...RG, enable_cbr: false }, profile, 200],
    ['explicitly off, as text', USER, CLUB, { ...RG, enable_cbr: 'false' }, profile, 200],
    ['a template without the input', USER, WEB, RG, profile, 200],
    ["an Admin's own authorization", ADMIN, CLUB, { ...RG, enable_cbr: true }, own, 200]
  ]) {
    const ps = deployProjects({ inputs, authz });
    const h = await server(DEPLOY_ENV, { projectsService: ps, server: { deployDelayMs: () => 60_000 } });
    try {
      if (item) await h.srv.store.updateConfig({ teamCatalogDAs: [item] });
      const res = await h.call(who, 'POST', '/api/projects/proj-1/deploy', {});
      assert.equal(res.status, status, `${name}: ${JSON.stringify(res.data)}`);
      if (status === 409) {
        assert.match(res.data.error, /set the input enable_cbr to false and save/, name);
        assert.match(res.data.error, /cloud\.ibm\.com\/projects\/proj-1/, name);
        assert.equal(ps.calls.some((c) => c[0] === 'trust' || c[0] === 'validate'), false, `${name}: nothing ran`);
      }
    } finally {
      await h.srv.close();
    }
  }
});

test('Deploy for members: needs Workplane’s deploy profile on the configuration and an allowed resource group', async () => {
  // Someone else's authorization (another profile or an API key): members are refused, Admins aren't.
  let ps = deployProjects({ authz: { method: 'api_key' } });
  let h = await server(DEPLOY_ENV, { projectsService: ps, server: { deployDelayMs: () => 60_000 } });
  try {
    let res = await h.call(USER, 'POST', '/api/projects/proj-1/deploy', {});
    assert.equal(res.status, 403);
    assert.match(res.data.error, /doesn't deploy with Workplane's deploy profile/);
    assert.equal(ps.calls.filter((c) => c[0] === 'detail').length, 1, 'one getConfigDetail call');
    res = await h.call(ADMIN, 'POST', '/api/projects/proj-1/deploy', {});
    assert.equal(res.status, 200, JSON.stringify(res.data));
  } finally {
    await h.srv.close();
  }

  // A group the Admins don't allow now: refused.
  ps = deployProjects({ inputs: { existing_resource_group_name: 'prod' } });
  h = await server(DEPLOY_ENV, { projectsService: ps, server: { deployDelayMs: () => 60_000 } });
  try {
    const res = await h.call(USER, 'POST', '/api/projects/proj-1/deploy', {});
    assert.equal(res.status, 403);
    assert.match(res.data.error, /resource group your Admins don't allow now/);
  } finally {
    await h.srv.close();
  }

  // No resource group input in the configuration: Workplane can't tell where it goes, so Admins only.
  ps = deployProjects({ inputs: { prefix: 'x' } });
  h = await server(DEPLOY_ENV, { projectsService: ps, server: { deployDelayMs: () => 60_000 } });
  try {
    const res = await h.call(USER, 'POST', '/api/projects/proj-1/deploy', {});
    assert.equal(res.status, 403);
    assert.match(res.data.error, /can't tell which resource group/);
  } finally {
    await h.srv.close();
  }

  // The deploy profile is off: members can't deploy at all.
  ps = deployProjects();
  h = await server({}, { projectsService: ps, server: { deployDelayMs: () => 60_000 } });
  try {
    const res = await h.call(USER, 'POST', '/api/projects/proj-1/deploy', {});
    assert.equal(res.status, 403);
    assert.match(res.data.error, /no deploy profile/);
  } finally {
    await h.srv.close();
  }

  // All good: it deploys, re-adds the trust, and the record knows the profile is set.
  ps = deployProjects();
  h = await server(DEPLOY_ENV, { projectsService: ps, server: { deployDelayMs: () => 60_000 } });
  try {
    const res = await h.call(USER, 'POST', '/api/projects/proj-1/deploy', {});
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.ok(ps.calls.some((c) => c[0] === 'trust' && c[1] === 'crn:proj-1'));
    assert.equal(res.data.project.deployment.stage, 'validating');
    const projects = (await h.call(USER, 'GET', '/api/projects')).data.projects;
    assert.equal(projects[0].canDeploy, true, 'the owner may deploy');
  } finally {
    await h.srv.close();
  }
});

test('Deploy refuses Admins-only templates for members, and two clicks at once start one deploy', async () => {
  const LZ = { id: 'lz', name: 'lz', label: 'Landing zone', catalogId: 'teamcat', privateVersions: [{ flavor: 'standard', label: 'Standard', locator: 'teamcat.lz1' }], importState: 'ready', inputsSource: 'catalog', variables: [{ key: 'prefix', default: 'lz' }] };
  let ps = deployProjects({ locator: 'teamcat.lz1', inputs: { resource_group_name: 'team-rg' } });
  let h = await server(DEPLOY_ENV, { projectsService: ps, server: { deployDelayMs: () => 60_000 } });
  try {
    await h.srv.store.updateConfig({ teamCatalogDAs: [LZ] });
    const res = await h.call(USER, 'POST', '/api/projects/proj-1/deploy', {});
    assert.equal(res.status, 403);
    assert.match(res.data.error, /no resource group input Workplane can fill, so only an Admin can deploy it/);
  } finally {
    await h.srv.close();
  }

  let release;
  const slow = new Promise((r) => { release = r; });
  ps = deployProjects({ slow });
  h = await server(DEPLOY_ENV, { projectsService: ps, server: { deployDelayMs: () => 60_000 } });
  try {
    const first = h.call(ADMIN, 'POST', '/api/projects/proj-1/deploy', {});
    await new Promise((r) => setTimeout(r, 50));
    const second = await h.call(ADMIN, 'POST', '/api/projects/proj-1/deploy', {});
    assert.equal(second.status, 409);
    assert.match(second.data.error, /already being deployed/);
    release();
    assert.equal((await first).status, 200);
  } finally {
    await h.srv.close();
  }

  // Another member (not the owner) never sees Deploy.
  ps = deployProjects({ owner: 'someone@corp.example' });
  h = await server(DEPLOY_ENV, { projectsService: ps });
  try {
    assert.equal((await h.call(USER, 'GET', '/api/projects')).data.projects[0].canDeploy, false);
    assert.equal((await h.call(ADMIN, 'GET', '/api/projects')).data.projects[0].canDeploy, true);
  } finally {
    await h.srv.close();
  }
});

test('config checks: checkConfigResourceGroup accepts allowed names and IDs, refuses the rest', () => {
  const ids = { 'team-rg': 'rgid1' };
  assert.doesNotThrow(() => checkConfigResourceGroup({ resource_group_id: 'rgid1' }, { allowed: ['team-rg'], ids }));
  assert.doesNotThrow(() => checkConfigResourceGroup({ resource_group: 'TEAM-RG', use_existing_resource_group: 'true' }, { allowed: ['team-rg'], ids }));
  assert.throws(() => checkConfigResourceGroup({ resource_group_id: 'other' }, { allowed: ['team-rg'], ids }), (e) => e.statusCode === 403);
  assert.throws(() => checkConfigResourceGroup({ resource_group_name: 'team-rg', use_existing_resource_group: false }, { allowed: ['team-rg'] }), /create its own resource group/);
  assert.throws(() => checkConfigResourceGroup({ resource_group_name: 'team-rg' }, { allowed: [] }), (e) => e.statusCode === 503);
});

test('hints: never an API key; a trust problem says so; the profile hint names what needs wider access', () => {
  assert.doesNotMatch(AUTH_HINT, /API key/i);
  assert.match(AUTH_HINT, /sets Workplane's deploy profile on this configuration/);
  assert.equal(withAuthHint('You are not authorized.', true, 'IAM returned 403'), `You are not authorized. ${TRUST_HINT}`);
  assert.match(withAuthHint('You are not authorized to create this resource.', true), /resource groups, account-level IAM policies or context-based restriction rules/);
});

/* ---------- 3. Trust entries ---------- */

test('trust: a failed add is shown on the tile and in the reply; teardown removes the entry; the DELETE is IBM’s documented one', async () => {
  const projectsService = {
    listProjects: async () => [{ id: 'p1', name: 'web-dev', configs: [{ id: 'c1', state: 'draft' }] }],
    createProject: async (body) => ({ id: 'p1', name: body.name, outputs: [], configId: 'c1', deployAuthorization: { trustedProfileId: 'Profile-deploy', trusted: false, reason: 'IAM returned 403: Forbidden', transactionId: 'txn-9' } })
  };
  const WEB = { id: 'web', name: 'web', label: 'Web', variables: [{ key: 'resource_group_name', default: '' }] };
  const { srv, call } = await server(DEPLOY_ENV, { projectsService });
  try {
    await srv.store.updateConfig({ teamCatalogDAs: [WEB] });
    const res = await call(USER, 'POST', '/api/projects', { name: 'web-dev', offeringId: 'web' });
    assert.equal(res.status, 201);
    assert.match(res.data.warning, /couldn't add it to its deploy profile's trust \(IAM returned 403: Forbidden\)/);
    const list = (await call(USER, 'GET', '/api/projects')).data.projects;
    assert.deepEqual(list[0].deployTrust, { ok: false, reason: 'IAM returned 403: Forbidden', transactionId: 'txn-9' });
  } finally {
    await srv.close();
  }

  const removed = [];
  const timer = { expiresAt: '2026-01-01T00:00:00Z', expiresTag: 'workplane-expires-at:2026-01-01t00:00z' };
  const summary = await runTeardown({
    config: { ephemeralTeardownMode: 'on' },
    projectsService: {
      listProjects: async () => [{ id: 'done', crn: 'crn:done', configs: [{ id: 'x', state: 'undeployed' }], selfDestruct: timer }],
      readTimer: async () => timer,
      readTeardownConfigs: async () => [{ id: 'x', state: 'undeployed', heldState: '', lastUndeploy: '', deployRun: '', undeployRun: '' }],
      attachTags: async (_, [tag]) => { if (tag.startsWith('workplane-torn-down')) timer.tornDownAt = '2026-01-01T01:00:00Z'; },
      removeDeployTrust: async (crn) => (removed.push(crn), true)
    },
    log: () => {}
  });
  assert.equal(summary.tornDown, 1);
  assert.deepEqual(removed, ['crn:done']);

  const calls = [];
  const fetchImpl = async (url, opts = {}) => (calls.push([opts.method, url]), new Response(null, { status: 204 }));
  const svc = createProjectsService({ projectsApiUrl: 'https://p', iamUrl: 'https://iam.test', demoMode: false, projectDeployTrustedProfileId: 'Profile-deploy' }, { iamClient: { isConfigured: () => true, getAccessToken: async () => 't' }, fetchImpl });
  assert.equal(await svc.removeDeployTrust('crn:v1:bluemix:public:project:us-south:a/1::project:p1::'), true);
  assert.deepEqual(calls[0], ['DELETE', 'https://iam.test/v1/profiles/Profile-deploy/identities/crn/crn%3Av1%3Abluemix%3Apublic%3Aproject%3Aus-south%3Aa%2F1%3A%3Aproject%3Ap1%3A%3A']);
});

/* ---------- 4. UI ---------- */

test('UI: why toggletips, Why links, the deploy line, Projects & deploys, owner-only Deploy, read-only group, trust line', async () => {
  const app = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  // Toggletip: a real button with aria-expanded/aria-controls and an accessible name; Escape closes it.
  const tip = app.slice(app.indexOf('function whyTag('), app.indexOf('function whyLink('));
  // The same toggletip, now an info icon (Carbon "information") named "Why: <label>" instead of a boxed "?".
  assert.match(tip, /ui\.toggleButton\(\{ labels: \[`Why: \$\{text\}`, `Why: \$\{text\}`\], icon: iconSpan\(CARBON_UI_ICONS\.information, 'tc-toggletip-icon'\), controls: id/);
  assert.doesNotMatch(tip, /labels: \['\?'/);
  assert.match(tip, /e\.key === 'Escape'/);
  assert.match(app, /const rg = deployTargetTag\(item\);\s*if \(rg\) out\.push\(whyTag\(rg\.text, rg\.why\)\)/);
  assert.match(app, /text: 'No team resource group input · Admins only', why: DEPLOY_TARGET_WHY\['own-group'\]/);
  assert.match(app, /so an Admin deploys it with their own access/);
  // Why? links open Manage team at the right line.
  assert.match(app, /openTeamDrawer\(\{ capability: topic \}\)/);
  assert.match(app, /'data-cap': capabilityTopic\(t\)/);
  assert.match(app, /whyLink\('groups'\)/);
  // Deploy confirmation: one line with the group and the self-destruct time.
  assert.match(app, /`Workplane deploys this to \$\{group\} under your team’s rules\$\{p\.selfDestruct \? `, and it self-destructs after \$\{timer\}` : ''\}\.`/);
  // Settings moved to their own tab; one available group is a read-only line.
  assert.match(app, /\{ key: 'projects', label: 'Projects & deploys' \}/);
  assert.match(app, /function renderProjectsTab\(\)/);
  assert.match(app, /settingsAccordion\('Deploys: resource groups'/);
  assert.doesNotMatch(app.slice(app.indexOf('async function renderWorkspaceTab'), app.indexOf('function renderPanel()')), /settingsAccordion\('Self-destruct timer'/);
  assert.match(app, /a read-only line, not a lone checkbox/);
  assert.match(app, /templates that create resource groups, account-level IAM policies or access groups, or context-based restriction rules will likely fail/i);
  // Deploy only for the owner or an Admin; trust problems show on the tile.
  assert.match(app, /if \(!isAdmin\(\) && proj\?\.canDeploy !== true\) return null;/);
  assert.match(app, /function projectTrustLine\(proj\)/);
  assert.match(app, /resp\.project\.finishInProjects/);
  // The Admin add-template flow says team catalog templates deploy with an account-wide IAM Identity role.
  assert.match(app, /Deploys run with access to Workplane’s own data and to account access settings\. Only add templates you trust\./);
  assert.match(app, /They use Workplane’s deploy profile, which holds an account-wide IAM Identity role/);
});

test('UI: tile resource group label: "Checking resource group…" while importing, none when unknown, real once known', async () => {
  const app = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const why = app.slice(app.indexOf('const DEPLOY_TARGET_WHY = {'), app.indexOf('let whySeq'));
  const deployTargetTag = new Function(`${why}; return deployTargetTag;`)();
  const tag = (item) => deployTargetTag(item)?.text ?? null;
  assert.equal(tag({ deployTarget: 'checking', importState: 'importing' }), 'Checking resource group…');
  assert.equal(tag({ deployTarget: 'checking', importState: 'ready', updating: { to: '1.2.0' } }), 'Checking resource group…', 'an update re-imports');
  assert.equal(tag({ deployTarget: 'checking', importState: 'ready', updating: { error: 'x' } }), null);
  assert.equal(tag({ deployTarget: 'checking', importState: 'failed' }), null, 'a failed import shows its error, not a label');
  assert.equal(tag({ deployTarget: 'checking' }), null, 'unknown inputs (local run, curated placeholder): no label');
  assert.equal(tag({ deployTarget: 'checking', importState: 'ready' }), null);
  assert.equal(tag({ deployTarget: 'your-group', allowedResourceGroups: ['team-rg'] }), 'Deploys to your group');
  assert.match(deployTargetTag({ deployTarget: 'your-group', allowedResourceGroups: ['team-rg'] }).why, /\(team-rg\)$/);
  assert.equal(tag({ deployTarget: 'own-group' }), 'No team resource group input · Admins only');
  assert.equal(tag({}), null);
  assert.doesNotMatch(app, /Resource group checked at start/, 'the old label never renders');
});
