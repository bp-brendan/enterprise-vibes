import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { loadConfig } from '../src/config.js';
import { classifyOffering, offeringType } from '../src/offeringTypes.js';
import { createCatalogService } from '../src/services/ibmCatalog.js';
import { fakeIamService, jsonResponse, PROD_ENV, startServer } from './helpers.js';

const CAT = 'teamcat';
const ADMIN = 'admin@corp.example';
const USER = 'user@corp.example';
const iamClient = { isConfigured: () => true, getAccessToken: async () => 't' };
const RG = { key: 'resource_group_name', type: 'string', default_value: 'Default' };

/** A Catalog Management version; its one named input says which version the inputs came from. */
const ver = (id, version, flavor, state = 'validated', extra = {}) => ({
  id,
  version,
  version_locator: `${CAT}.${id}`,
  state: { current: state },
  deprecated: false,
  ...(flavor ? { flavor: { name: flavor.toLowerCase(), label: flavor } } : {}),
  configuration: [RG, { key: `from_${id}`, default_value: 'x' }],
  solution_info: { architecture: { diagrams: [{ diagram: { url: `https://diagrams.example/${id}.svg`, caption: id } }] } },
  ...extra
});
const da = (id, versions, extra = {}) => ({ id, name: id, label: id, product_kind: 'solution', kinds: [{ format_kind: 'terraform', install_kind: 'terraform', target_kind: 'terraform', versions }], ...extra });

const FLAVORS = da('flavors', [
  ver('q2', '1.10.0', 'Quickstart'),
  ver('q1', '1.9.0', 'Quickstart', 'consumable'),
  ver('q3', '2.0.0', 'Quickstart', 'new'),
  ver('s1', '1.4.0', 'Standard', 'consumable', { configuration: [RG, { key: 'from_s1', required: true }] }),
  ver('s2', '1.5.0', 'Standard', 'validated', { deprecated: true }),
  ver('p1', '0.1.0', 'Preview', 'prerelease')
]);
const DRAFTS = da('drafts', [ver('d1', '1.0.0', 'Standard', 'new')]);
const RETIRED = da('retired', [ver('r1', '1.0.0', 'Standard', 'consumable', { deprecated: true })]);
const HELM = { id: 'chart', name: 'chart', label: 'Chart', product_kind: '', product_kind_label: 'Software', kinds: [{ format_kind: 'helm', install_kind: 'helm', target_kind: 'iks', versions: [ver('h1', '1.0.0')] }] };
const STACK = { id: 'stacked', name: 'stacked', label: 'Stacked', product_kind: 'solution', kinds: [{ format_kind: 'stack', install_kind: 'terraform', target_kind: 'terraform', versions: [ver('st1', '1.0.0', 'Standard')] }] };
const ALL = [FLAVORS, DRAFTS, RETIRED, HELM, STACK];

const catalogFetch = (resources) => async (url) => (String(url).includes(`/catalogs/${CAT}/offerings`) ? jsonResponse({ resources }) : new Response('offline', { status: 503 }));

async function catalog(resources, cfg = { teamCatalogDAs: [] }, options) {
  const config = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: '/tmp/unused', DEMO_MODE: 'false', TEAM_CATALOG_ID: CAT, RESOURCE_GROUP_NAME: 'team-rg' });
  const out = await createCatalogService(config, { iamClient, fetchImpl: catalogFetch(resources) }).getTeamCatalog(cfg, options);
  return Object.fromEntries(out.privateOfferings.map((o) => [o.id, o]));
}

async function server(resources, projects = {}) {
  const env = { ...PROD_ENV, TEAM_CATALOG_ID: CAT };
  const sent = [];
  const config = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: '/tmp/unused', PORT: '0', ...env });
  const projectsService = {
    listProjects: async () => [],
    createProject: async (body) => (sent.push(body), { id: 'p1', name: body.name, consoleUrl: 'https://cloud.ibm.com/projects/p1', outputs: [], configId: 'c1', deployAuthorization: { trustedProfileId: 'Profile-deploy', trusted: true } }),
    ...projects
  };
  const srv = await startServer(env, { iamService: fakeIamService(), projectsService, catalogService: createCatalogService(config, { iamClient, fetchImpl: catalogFetch(resources) }) });
  const call = async (who, method, pathname, body) => {
    const res = await fetch(`${srv.baseUrl}${pathname}`, { method, headers: { Cookie: srv.cookieFor(who, who === ADMIN ? 'admin' : 'user'), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  return { srv, call, sent };
}

test('offering types come from documented Catalog Management fields; a missing or unclear one is never a guess', () => {
  const type = (o) => offeringType(o).type;
  const kind = (k, o = {}) => ({ ...o, kinds: [k] });
  const tf = { format_kind: 'terraform', install_kind: 'terraform', target_kind: 'terraform', versions: [{ version: '1.0.0' }] };
  assert.equal(type(kind(tf, { product_kind: 'solution' })), 'deployable-architecture');
  // Added by hand with fields missing: other evidence settles it.
  assert.equal(type(kind(tf, { product_kind_label: 'Deployable architecture' })), 'deployable-architecture');
  assert.equal(type(kind({ ...tf, versions: [{ flavor: { name: 'standard' } }] })), 'deployable-architecture', 'only solutions have flavors');
  assert.equal(type(kind({ install_kind: 'terraform', versions: [{}] }, { product_kind: 'solution' })), 'deployable-architecture');
  // An empty product kind is software; a virtual server image and a stack also install with Terraform.
  assert.equal(type(kind(tf, { product_kind: '', product_kind_label: 'Software' })), 'terraform-software');
  assert.equal(type(kind({ format_kind: 'vsi-image', install_kind: 'terraform', target_kind: 'terraform' })), 'vsi-image');
  assert.equal(type(kind({ install_kind: 'terraform', versions: [{ stack_definition: {} }] }, { product_kind: 'solution' })), 'unknown');
  assert.equal(type(STACK), 'stack');
  assert.equal(type(HELM), 'helm');
  assert.equal(type(kind(tf, { product_kind: 'module' })), 'module');
  assert.equal(type(kind({ format_kind: 'operator-bundle', install_kind: 'operator' })), 'operator');
  assert.deepEqual(offeringType(kind({ format_kind: 'cloud-pak', format_kind_label: 'Cloud Pak' })), { type: 'other', label: 'Cloud Pak' });
  assert.equal(type({ product_kind: 'solution' }), 'unknown');
  assert.equal(type({}), 'unknown');
});

test('a product with stack and Terraform kinds deploys only its Terraform versions', () => {
  const c = classifyOffering({ ...STACK, kinds: [{ format_kind: 'stack', versions: [ver('st9', '9.0.0', 'Standard')] }, { format_kind: 'terraform', versions: [ver('t1', '1.0.0', 'Standard')] }] });
  assert.equal(c.deployable, true);
  assert.deepEqual(c.versions.map((v) => v.id), ['t1']);
});

test('each flavor gets its newest ready version; inputs, diagram and locator all come from it', async () => {
  const item = (await catalog([FLAVORS])).flavors;
  assert.equal(item.deployable, true);
  assert.deepEqual([item.flavor, item.version], ['Quickstart', '1.10.0'], 'not the newer draft, nor the last in the list');
  assert.deepEqual(item.variations, ['Quickstart', 'Standard']);
  assert.deepEqual(item.flavorsNotReady, ['Preview']);
  assert.deepEqual(item.privateVersions.map((v) => [v.label, v.version, v.locator]), [['Quickstart', '1.10.0', `${CAT}.q2`], ['Standard', '1.4.0', `${CAT}.s1`]]);
  assert.ok(item.variables.some((v) => v.key === 'from_q2'));
  assert.equal(item.diagrams[0].caption, 'q2');
  assert.deepEqual(item.oneClickFlavors, ['Quickstart']);

  const std = (await catalog([FLAVORS], undefined, { flavor: 'standard' })).flavors;
  assert.deepEqual([std.flavor, std.version, std.privateVersions[0].locator, std.diagrams[0].caption], ['Standard', '1.4.0', `${CAT}.s1`, 's1']);
  assert.ok(std.variables.some((v) => v.key === 'from_s1') && !std.variables.some((v) => v.key === 'from_q2'));
});

test('other types and offerings with no ready version are listed with a label and a plain reason, without Deploy', async () => {
  const items = await catalog(ALL);
  for (const [id, label, reason] of [
    ['chart', 'Helm chart', /different type \(Helm chart\)/],
    ['stacked', 'Deployable architecture stack', /different type/],
    ['drafts', 'Deployable architecture', /No version is ready to deploy yet/],
    ['retired', 'Deployable architecture', /Every version is deprecated/]
  ]) {
    assert.equal(items[id].deployable, false, id);
    assert.equal(items[id].oneClick, false, id);
    assert.equal(items[id].productTypeLabel, label);
    assert.match(items[id].deployReason, reason);
    assert.match(items[id].consoleUrl, /^https:\/\/cloud\.ibm\.com\//);
    assert.equal(items[id].version, '');
  }
});

test('Workplane’s own catalog.json imports deploy as drafts, but not a newer draft someone else added', async () => {
  const o = da('from-repo', [ver('a1', '1.2.0', '', 'new'), ver('a2', '1.3.0', '', 'new')]);
  const item = (await catalog([o], undefined, { imported: [{ name: 'from-repo', version: 'v1.2.0' }] }))['from-repo'];
  assert.deepEqual([item.deployable, item.version, item.privateVersions[0].locator], [true, '1.2.0', `${CAT}.a1`]);
});

test('saved entries keep deploying the copy Workplane imported (a draft); one that is clearly another type stops', async () => {
  const saved = { id: 'ibm-x--standard', name: 'drafts', label: 'Saved', catalogId: CAT, privateOfferingId: 'drafts', importState: 'ready', version: '1.0.0', flavor: 'Standard', addedBy: ADMIN, variables: [{ key: 'resource_group_name' }], privateVersions: [{ flavor: 'standard', label: 'Standard', locator: `${CAT}.d1` }] };
  const items = await catalog(ALL, { teamCatalogDAs: [saved, { id: 'old-chart', name: 'chart', label: 'Old chart', catalogId: CAT }] });
  assert.equal(items['ibm-x--standard'].deployable, true);
  assert.equal(items['ibm-x--standard'].oneClick, true);
  assert.equal(items['ibm-x--standard'].productType, 'deployable-architecture');
  assert.equal(items['old-chart'].deployable, false);
  assert.equal(items['old-chart'].productTypeLabel, 'Helm chart');
});

test('the create-project route refuses other types and unready versions, for Admins too, and sends the chosen locator', async () => {
  const { srv, call, sent } = await server(ALL);
  try {
    for (const who of [USER, ADMIN]) {
      for (const [id, why] of [['chart', /Helm chart/], ['stacked', /stack/], ['drafts', /No version is ready/], ['retired', /deprecated/]]) {
        for (const deploy of [false, true]) {
          const res = await call(who, 'POST', '/api/projects', { name: 'nope', offeringId: id, flavorName: 'Standard', deploy });
          assert.equal(res.status, 409, `${id} ${JSON.stringify(res.data)}`);
          assert.match(res.data.error, why);
        }
      }
    }
    const preview = await call(USER, 'POST', '/api/projects', { name: 'nope', offeringId: 'flavors', flavorName: 'Preview' });
    assert.equal(preview.status, 409);
    assert.match(preview.data.error, /Preview variation of flavors has no version that's ready/);
    assert.equal((await call(USER, 'POST', '/api/projects', { name: 'nope', offeringId: 'flavors', flavorName: 'Nope' })).status, 400);
    assert.equal(sent.length, 0, 'nothing reached IBM Cloud Projects');

    for (const [flavorName, locator, key] of [[undefined, 'q2', 'from_q2'], ['Default', 'q2', 'from_q2'], ['Quickstart', 'q2', 'from_q2'], ['Standard', 's1', 'from_s1'], ['standard', 's1', 'from_s1']]) {
      const res = await call(USER, 'POST', '/api/projects', { name: 'web-dev', offeringId: 'flavors', ...(flavorName ? { flavorName } : {}), inputs: { [key]: 'mine', from_other: 'dropped' } });
      assert.equal(res.status, 201, JSON.stringify(res.data));
      assert.equal(sent.at(-1).versionLocator, `${CAT}.${locator}`);
      assert.deepEqual(sent.at(-1).inputs, { [key]: 'mine', resource_group_name: 'team-rg' });
    }
  } finally {
    await srv.close();
  }
});

test('Deploy on an existing project refuses another type or a draft version; deprecated and unknown versions keep working', async () => {
  let locator = '';
  const proj = { id: 'proj-1', name: 'web-dev', crn: 'crn:proj-1', configs: [{ id: 'cfg-1', state: 'draft' }], consoleUrl: 'https://cloud.ibm.com/projects/proj-1', status: 'draft' };
  const calls = [];
  const { srv, call } = await server(ALL, {
    listProjects: async () => [proj],
    getConfigDetail: async () => ({ state: 'draft', definition: { authorizations: { method: 'api_key' }, inputs: { resource_group_name: 'team-rg' }, locator_id: locator } }),
    validateConfig: async () => (calls.push(locator), { state: 'validating' }),
    approveConfig: async () => ({}),
    deployConfig: async () => ({})
  });
  try {
    for (const [loc, why] of [[`${CAT}.h1`, /another type \(Helm chart\)/], [`${CAT}.chart`, /Helm chart/], [`${CAT}.st1`, /stack/], [`${CAT}.q3`, /isn't ready to deploy/]]) {
      locator = loc;
      const res = await call(ADMIN, 'POST', '/api/projects/proj-1/deploy', {});
      assert.equal(res.status, 409, `${loc} ${JSON.stringify(res.data)}`);
      assert.match(res.data.error, why);
    }
    // The same kind of draft is fine when it's the copy Workplane imported for a saved entry.
    await srv.store.updateConfig({ teamCatalogDAs: [{ id: 'saved', name: 'drafts', label: 'Saved', catalogId: CAT, privateOfferingId: 'drafts' }] });
    locator = `${CAT}.d1`;
    assert.equal((await call(ADMIN, 'POST', '/api/projects/proj-1/deploy', {})).status, 200);
  } finally {
    await srv.close();
  }
  for (const loc of [`${CAT}.r1`, `${CAT}.gone`, `${CAT}.flavors`]) {
    locator = loc;
    const again = await server(ALL, { listProjects: async () => [proj], getConfigDetail: async () => ({ state: 'draft', definition: { authorizations: { method: 'api_key' }, inputs: {}, locator_id: loc } }), validateConfig: async () => ({}), approveConfig: async () => ({}), deployConfig: async () => ({}) });
    try {
      const res = await again.call(ADMIN, 'POST', '/api/projects/proj-1/deploy', {});
      assert.equal(res.status, 200, `${loc} ${JSON.stringify(res.data)}`);
    } finally {
      await again.srv.close();
    }
  }
});

test('MCP: list_team_catalog reports the type and whether it deploys', async () => {
  const { srv } = await server(ALL);
  try {
    const res = await srv.mcp.handlePayload({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_team_catalog', arguments: {} } });
    const items = Object.fromEntries(JSON.parse(res.result.content[0].text).privateOfferings.map((o) => [o.id, o]));
    assert.deepEqual([items.chart.productType, items.chart.deployable], ['helm', false]);
    assert.deepEqual([items.stacked.productType, items.stacked.deployable], ['stack', false]);
    assert.deepEqual([items.flavors.productType, items.flavors.deployable], ['deployable-architecture', true]);
  } finally {
    await srv.close();
  }
});

test('MCP: start_project_from_team_catalog refuses them before anyone is asked to approve', async () => {
  const { srv, call, sent } = await server(ALL);
  try {
    assert.equal((await call(ADMIN, 'PUT', '/api/config', { agents: { writeEnabled: true } })).status, 200);
    const { token } = (await call(ADMIN, 'POST', '/api/mcp-tokens', { label: 'Ops', ttlDays: 7, access: 'write' })).data;
    const start = async (args) => {
      const res = await fetch(`${srv.baseUrl}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'start_project_from_team_catalog', arguments: { name: 'web-dev', ...args } } }) });
      return (await res.json()).result;
    };
    for (const [id, why] of [['chart', /Helm chart/], ['stacked', /stack/], ['drafts', /No version is ready/]]) {
      const r = await start({ offering_id: id });
      assert.equal(r.isError, true, id);
      assert.match(r.content[0].text, why);
    }
    const ok = await start({ offering_id: 'flavors', flavor_name: 'Standard' });
    assert.ok(!ok.isError, ok.content[0].text);
    assert.equal(sent.length, 0, 'a deployable one waits for approval');
  } finally {
    await srv.close();
  }
});

test('the team catalog tile links to the IBM Cloud catalog instead of Deploy', async () => {
  const app = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const card = app.slice(app.indexOf('function daCard(item)'), app.indexOf('const variationSlugOf'));
  assert.match(card, /const blocked = onTeamTab && !notReady && item\.deployable === false/);
  assert.ok(card.indexOf('} else if (blocked) {') < card.indexOf("text: 'Deploy'"), 'checked before Deploy');
  assert.match(card, /!blocked && deployConfirm\.has/);
});
