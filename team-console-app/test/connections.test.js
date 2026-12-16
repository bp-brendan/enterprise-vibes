// The Connections view: each line needs a setting that names the other side, nothing ambiguous is drawn, and no value
// leaves the reader.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph, createArchitectureService, DEMO_STATES, MAX_NODES, sanitizeState } from '../src/architecture.js';
import { edgeSegments, layoutGraph } from '../public/architectureLayout.js';
import { initArchitectureUi, openArchitecture } from '../public/architecture.js';
import { el } from '../public/components.js';
import * as ui from '../public/components.js';
import { connectionsGraph, connectionsText } from '../public/connections.js';
import { installDom } from './dom-shim.js';

const G = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const crn = (svc, guid) => `crn:v1:bluemix:public:${svc}:us-south:a/demo:${guid}::`;
const res = (type, name, attributes = {}, dependencies = [], sensitive = []) => ({ mode: 'managed', type, name, instances: [{ attributes, dependencies, sensitive_attributes: sensitive }] });
const links = (resources, opts) => {
  const g = buildGraph(sanitizeState({ resources }));
  return connectionsGraph(g, opts).connections.map((c) => `${c.from}>${c.to}:${[...new Set(c.why.map((w) => w.how))]}`);
};
const env = (...values) => ({ project_id: 'p', name: 'web', run_env_variables: values.map((value) => ({ type: 'literal', name: 'X', value })) });
const DB = res('ibm_database', 'db', { crn: crn('databases-for-postgresql', G(1)), guid: G(1) });
const COS = res('ibm_resource_instance', 'cos', { crn: crn('cloud-object-storage', G(3)), guid: G(3) });
const SECRET = (deps, more = {}) => res('ibm_code_engine_secret', 's', { project_id: 'p', name: 'db-secret', ...more }, deps);
const KEY = res('ibm_resource_key', 'k', { guid: G(7), source_crn: crn('databases-for-postgresql', G(1)) });
const ACCESS = { service_access: [{ resource_key: [{ id: G(7) }], service_instance: [{ id: G(1) }] }] };
/** One resource with several instances: { index_key: attributes }. */
const many = (type, name, byKey, dependencies = []) => ({ mode: 'managed', type, name, instances: Object.entries(byKey).map(([k, attributes]) => ({ index_key: /^\d+$/.test(k) ? Number(k) : k, attributes, dependencies, sensitive_attributes: [] })) });
const set = (name, value) => ({ project_id: 'p', name: 'web', run_env_variables: [{ type: 'literal', name, value }] });
const USES_SECRET = res('ibm_code_engine_app', 'web', { project_id: 'p', name: 'web', run_env_variables: [{ type: 'secret_full_reference', reference: 'db-secret' }] });

test('a dependency alone is never a connection', () => {
  assert.deepEqual(links([DB, res('ibm_code_engine_app', 'web', env('hello'), ['ibm_database.db'])]), []);
});

test('a setting that names the other side is one: CRN, GUID inside a host, bucket name, app URL', () => {
  assert.deepEqual(links([DB, res('ibm_code_engine_app', 'web', env(crn('databases-for-postgresql', G(1))))]), ['ibm_code_engine_app.web>ibm_database.db:setting']);
  assert.deepEqual(links([DB, res('ibm_code_engine_app', 'web', env(`https://user@${G(1)}-bluemix.db.example:443/x`))]), ['ibm_code_engine_app.web>ibm_database.db:setting']);
  const bucket = res('ibm_cos_bucket', 'b', { bucket_name: 'team-files' });
  assert.deepEqual(links([bucket, res('ibm_code_engine_app', 'web', set('FILES_BUCKET', 'team-files'))]), ['ibm_code_engine_app.web>ibm_cos_bucket.b:setting']);
  assert.deepEqual(links([bucket, res('ibm_code_engine_app', 'web', set('FILES_BUCKET', 'team-files-old my-team-files'))]), [], 'part of a longer name is not a match');
  const api = res('ibm_code_engine_app', 'api', { project_id: 'p', name: 'api', endpoint: 'https://api.ce.example' });
  assert.deepEqual(links([api, res('ibm_code_engine_app', 'web', env('https://api.ce.example/v1'))]), ['ibm_code_engine_app.web>ibm_code_engine_app.api:setting']);
});

test('credentials: app → secret → key → service; an indirect key or an unused secret gives nothing', () => {
  const line = ['ibm_code_engine_app.web>ibm_database.db:credentials'];
  assert.deepEqual(links([DB, KEY, SECRET(['ibm_resource_key.k'], ACCESS), USES_SECRET]), line);
  assert.deepEqual(links([DB, SECRET([], ACCESS), USES_SECRET]), line, 'the key is not in this state, the instance is');
  assert.deepEqual(links([DB, KEY, SECRET(['ibm_resource_key.k'], ACCESS), res('ibm_code_engine_app', 'web', env('x'))]), []);
  assert.deepEqual(links([DB, COS, KEY, SECRET([], { service_access: [{ resource_key: [{ id: G(7) }], service_instance: [{ id: G(3) }] }] }), USES_SECRET]), [], 'two answers');
  const keys = many('ibm_resource_key', 'k', { db: { source_crn: crn('databases-for-postgresql', G(1)) } });
  const other = res('ibm_code_engine_config_map', 'cm', {}, ['ibm_resource_key.k']);
  const secret = many('ibm_code_engine_secret', 's', { db: { project_id: 'p', name: 'db-secret' } }, ['ibm_code_engine_config_map.cm', 'ibm_resource_key.k']);
  assert.deepEqual(links([DB, keys, { ...secret, instances: secret.instances.map((i) => ({ ...i, dependencies: ['ibm_resource_key.k'] })) }, USES_SECRET]), line);
  assert.deepEqual(links([DB, keys, other, secret, USES_SECRET]), [], 'the key came through something else');
});

test('credentials: a secret that only depends on a key gives nothing, nor does a count of one on both sides', () => {
  assert.deepEqual(links([DB, KEY, SECRET(['ibm_resource_key.k']), USES_SECRET]), []);
  assert.deepEqual(links([DB, KEY, res('kubernetes_secret', 'k8s', {}, ['ibm_resource_key.k'])]), []);
  const key = many('ibm_resource_key', 'k', { 0: { source_crn: crn('databases-for-postgresql', G(1)) } });
  assert.deepEqual(links([DB, key, many('ibm_code_engine_secret', 's', { 0: { project_id: 'p', name: 'db-secret' } }, ['ibm_resource_key.k']), USES_SECRET]), []);
});

test('for_each: a secret, binding or cluster secret leads only to the key with its own for_each key', () => {
  const keys = many('ibm_resource_key', 'k', { db: { source_crn: crn('databases-for-postgresql', G(1)) }, cos: { source_crn: crn('cloud-object-storage', G(3)) } });
  const secrets = many('ibm_code_engine_secret', 's', { db: { project_id: 'p', name: 'db-secret' }, cos: { project_id: 'p', name: 'cos-secret' } }, ['ibm_resource_key.k']);
  assert.deepEqual(links([DB, COS, keys, secrets, USES_SECRET]), ['ibm_code_engine_app.web>ibm_database.db:credentials']);
  const elsewhere = many('ibm_code_engine_secret', 's', { one: { project_id: 'p', name: 'db-secret' }, two: { project_id: 'p', name: 'cos-secret' } }, ['ibm_resource_key.k']);
  assert.deepEqual(links([DB, COS, keys, elsewhere, USES_SECRET]), [], 'no shared key, no line');
  assert.deepEqual(links([DB, COS, keys, many('kubernetes_secret', 'k8s', { db: {} }, ['ibm_resource_key.k'])]), ['kubernetes_secret.k8s>ibm_database.db:cluster-secret']);

  const apps = ['web', 'worker'].map((name) => res('ibm_code_engine_app', name, { project_id: 'p', name }));
  const bound = (ks, names = {}) => many('ibm_code_engine_binding', 'b', Object.fromEntries(Object.entries(ks).map(([k, app]) => [k, { project_id: 'p', component: [{ name: app }], secret_name: names[k] }])), ['ibm_resource_key.k']);
  const pairs = ['ibm_code_engine_app.web>ibm_database.db:credentials', 'ibm_code_engine_app.worker>ibm_resource_instance.cos:credentials'];
  assert.deepEqual(links([DB, COS, keys, ...apps, bound({ db: 'web', cos: 'worker' })]), pairs);
  assert.deepEqual(links([DB, COS, keys, ...apps, bound({ web: 'web', worker: 'worker' })]), [], 'nothing says which is whose');
  assert.deepEqual(links([DB, COS, keys, secrets, ...apps, bound({ web: 'web', worker: 'worker' }, { web: 'db-secret', worker: 'cos-secret' })]), pairs, 'by secret name');
});

test('a bucket name is an ordinary word: equal text needs a setting about buckets or an Object Storage address', () => {
  const to = (name, value, bucket) => links([res('ibm_cos_bucket', 'b', { bucket_name: bucket }), res('ibm_code_engine_app', 'web', set(name, value))]);
  const yes = ['ibm_code_engine_app.web>ibm_cos_bucket.b:setting'];
  assert.deepEqual(to('REPO', 'https://github.com/acme/retail-assets', 'retail-assets'), []);
  assert.deepEqual(to('BUCKET_DOCS', 'https://github.com/acme/retail-assets', 'retail-assets'), []);
  assert.deepEqual(to('APP_ENV', 'production', 'production'), []);
  assert.deepEqual(to('cosBucketName', 'production', 'production'), yes);
  const cos = 's3.us-south.cloud-object-storage.appdomain.cloud';
  for (const v of [`https://${cos}/retail-assets/logo.png`, `https://retail-assets.${cos}/logo.png`, `retail-assets.${cos}`, 's3://retail-assets/x', 'cos://us-south/retail-assets/x']) assert.deepEqual(to('ASSETS', v, 'retail-assets'), yes, v);
  assert.deepEqual(to('ASSETS', `https://${cos}/other/retail-assets`, 'retail-assets'), []);
  // In s3:// the whole host is the bucket and the path is a file in it.
  assert.deepEqual(to('DATA', 's3://data-lake/production/2024', 'production'), []);
  assert.deepEqual(to('DATA', 's3://retail-assets.backup/x', 'retail-assets'), []);
  assert.deepEqual(to('DATA', 'cos://retail-assets.service/x', 'retail-assets'), yes);
  // A bucket of another cloud, or of a rate limiter.
  for (const name of ['RATE_LIMIT_BUCKET', 'AWS_BUCKET', 'awsBucketName', 'TOKEN_BUCKET']) assert.deepEqual(to(name, 'production', 'production'), [], name);
  assert.deepEqual(to('MIGRATED_BUCKET', 'production', 'production'), yes, 'whole words only');
});

test('a very long setting is read quickly', () => {
  const start = performance.now();
  assert.deepEqual(links([res('ibm_cos_bucket', 'b', { bucket_name: 'team-files' }), res('ibm_code_engine_app', 'web', set('X', 'a.s3.'.repeat(40000)))]), []);
  assert.ok(performance.now() - start < 1000);
});

test('an app that names its own custom domain gets no line for it; another app that names it does', () => {
  const app = (name, url) => res('ibm_code_engine_app', name, { ...set('PUBLIC_URL', url), name });
  const domain = res('ibm_code_engine_domain_mapping', 'd', { project_id: 'p', name: 'shop.example.com', component: [{ name: 'web' }] });
  const own = 'ibm_code_engine_domain_mapping.d>ibm_code_engine_app.web:address';
  assert.deepEqual(links([app('web', 'https://shop.example.com/'), domain]), [own]);
  assert.deepEqual(links([app('web', ''), app('api', 'https://shop.example.com/'), domain]), ['ibm_code_engine_app.api>ibm_code_engine_domain_mapping.d:setting', own]);
});

test('a deposed instance (replaced, not yet deleted) says nothing', () => {
  const app = res('ibm_code_engine_app', 'web', env(''));
  app.instances.push({ ...res('ibm_code_engine_app', 'web', env(crn('databases-for-postgresql', G(1)))).instances[0], deposed: 'a1b2c3d4' });
  assert.deepEqual(links([DB, app]), []);
});

test('two resources with the same identifier: no line rather than a guess', () => {
  const b = (n) => res('ibm_cos_bucket', n, { bucket_name: 'same-name' });
  assert.deepEqual(links([b('one'), b('two'), res('ibm_code_engine_app', 'web', set('FILES_BUCKET', 'same-name'))]), []);
});

test('a sensitive setting is not read, and no value ever leaves', () => {
  const secretValue = `postgres://admin:hunter2-marker@${G(1)}.db.example`; // pragma: allowlist secret
  const whole = [[{ type: 'get_attr', value: 'run_env_variables' }]];
  const item = [[{ type: 'get_attr', value: 'run_env_variables' }, { type: 'index', value: { value: 0, type: 'number' } }, { type: 'get_attr', value: 'value' }]];
  for (const s of [whole, item]) assert.deepEqual(links([DB, res('ibm_code_engine_app', 'web', env(secretValue), [], s)]), []);
  // One sensitive setting hides only itself.
  const second = [[{ type: 'get_attr', value: 'run_env_variables' }, { type: 'index', value: { value: 1, type: 'number' } }, { type: 'get_attr', value: 'value' }]];
  const two = env(`https://${G(1)}.db.example`, `https://${G(3)}.cos.example`);
  assert.deepEqual(links([DB, COS, res('ibm_code_engine_app', 'web', two, [], second)]), ['ibm_code_engine_app.web>ibm_database.db:setting']);
  const out = JSON.stringify(buildGraph(sanitizeState({ resources: [DB, res('ibm_code_engine_app', 'web', env(secretValue))] })));
  assert.match(out, /"how":"setting"/);
  assert.doesNotMatch(out, /hunter2|postgres:\/\//);
});

test('permissions show only under Everything, and a policy for part of a service is skipped', () => {
  const kms = res('ibm_resource_instance', 'kms', { crn: crn('kms', G(2)) });
  const policy = (more = {}) => res('ibm_iam_authorization_policy', 'p', { source_service_name: 'databases-for-postgresql', target_service_name: 'kms', ...more });
  assert.deepEqual(links([DB, kms, policy()]), []);
  assert.deepEqual(links([DB, kms, policy()], { everything: true }), ['ibm_database.db>ibm_resource_instance.kms:permission']);
  assert.deepEqual(links([DB, kms, policy({ source_resource_type: 'backup' })], { everything: true }), []);
});

test('a policy limited to another account or resource group, or to something unreadable, gives no line', () => {
  const kms = res('ibm_resource_instance', 'kms', { crn: crn('kms', G(2)), resource_group_id: 'rg-a' });
  const lines = (more, sensitive) => links([DB, kms, res('ibm_iam_authorization_policy', 'p', { source_service_name: 'databases-for-postgresql', target_service_name: 'kms', ...more }, [], sensitive)], { everything: true });
  const yes = ['ibm_database.db>ibm_resource_instance.kms:permission'];
  assert.deepEqual(lines({ source_service_account: 'demo', target_resource_group_id: 'rg-a' }), yes);
  assert.deepEqual(lines({ source_service_account: 'other' }), []);
  assert.deepEqual(lines({ target_resource_group_id: 'rg-b' }), []);
  assert.deepEqual(lines({ source_resource_group_id: 'rg-a' }), [], 'the group of the database isn’t known');
  assert.deepEqual(lines({ subject_attributes: [{ name: 'accountId', value: 'other' }] }), []);
  assert.deepEqual(lines({ target_service_name: '', resource_attributes: [{ name: 'serviceName', value: 'kms', operator: 'stringEquals' }] }), yes);
  assert.deepEqual(lines({ resource_attributes: [{ name: 'resource', value: 'x' }] }), []);
  assert.deepEqual(lines({ target_resource_instance_id: G(9) }, [[{ type: 'get_attr', value: 'target_resource_instance_id' }]]), []);
});

test('for_each trusted profiles: each app only gets what its own profile may reach', () => {
  const apps = [4, 5].map((n) => res('ibm_code_engine_app', `app${n}`, { crn: `crn:v1:bluemix:public:codeengine:us-south:a/demo:${G(6)}:app:${n}` }));
  const profile = many('ibm_iam_trusted_profile', 'p', { a: { profile_id: 'Profile-a' }, b: { profile_id: 'Profile-b' } });
  const link = many('ibm_iam_trusted_profile_link', 'l', { a: { profile_id: 'Profile-a', link: [{ crn: apps[0].instances[0].attributes.crn }] }, b: { profile_id: 'Profile-b', link: [{ crn: apps[1].instances[0].attributes.crn }] } });
  const policy = (limit = {}) => many('ibm_iam_trusted_profile_policy', 'pp', { a: { profile_id: 'Profile-a', resources: [{ service: 'databases-for-postgresql', ...limit }] }, b: { profile_id: 'Profile-b', resources: [{ resource_instance_id: G(3) }] } });
  const lines = (limit) => links([DB, COS, ...apps, profile, link, policy(limit)], { everything: true });
  const b = 'ibm_code_engine_app.app5>ibm_resource_instance.cos:profile';
  assert.deepEqual(lines(), ['ibm_code_engine_app.app4>ibm_database.db:profile', b]);
  assert.deepEqual(lines({ resource_group_id: 'rg-b' }), [b]);
});

test('state this reader can’t handle costs the connections, not the diagram, and logs no value', () => {
  const resources = () => [DB, res('ibm_code_engine_app', 'web', env('marker-value'), ['ibm_database.db'])];
  const plain = buildGraph(sanitizeState({ resources: resources() }));
  // Odd sensitive marks: read as "may be anything", so nothing is compared.
  for (const odd of ['x', { a: 1 }, [null], [{ path: 'run_env_variables' }], [[]], [7]]) {
    const g = buildGraph(sanitizeState({ resources: [DB, res('ibm_code_engine_app', 'web', env(crn('databases-for-postgresql', G(1))), ['ibm_database.db'], odd)] }));
    assert.deepEqual([g.connections, g.edges], [[], plain.edges], JSON.stringify(odd));
  }
  const broken = resources();
  Object.defineProperty(broken[1].instances[0].attributes, 'run_env_variables', { get() { throw new Error('marker-value'); } });
  const said = [];
  const original = console.error;
  console.error = (...a) => said.push(a.join(' '));
  try {
    assert.deepEqual(buildGraph(sanitizeState({ resources: broken })), plain);
  } finally {
    console.error = original;
  }
  assert.match(said.join(), /Connections/);
  assert.doesNotMatch(said.join(), /marker-value/);
});

test('load balancer: pool members by ID or address, with the port', () => {
  const vsi = res('ibm_is_instance', 'web', { id: '0717_vsi-a', primary_network_interface: [{ primary_ip: [{ address: '10.0.0.4' }] }] });
  const lb = res('ibm_is_lb', 'lb', { id: 'r006-lb' });
  const member = (m) => res('ibm_is_lb_pool_member', 'm', { lb: 'r006-lb', port: 8080, ...m });
  for (const m of [{ target_id: '0717_vsi-a' }, { target_address: '10.0.0.4' }]) {
    const g = connectionsGraph(buildGraph(sanitizeState({ resources: [vsi, lb, member(m)] })));
    assert.equal(g.connections[0].to, 'ibm_is_instance.web');
    assert.match(connectionsText(g), /on port 8080/);
  }
});

test('the retail sample: deterministic, says what it is, and lists what it could not place', () => {
  const g = () => buildGraph(sanitizeState(DEMO_STATES['retail-platform-prod']('us-south')));
  assert.deepEqual(g(), g());
  const c = connectionsGraph(g());
  assert.deepEqual(c.connections.map((x) => `${x.from.split('.').pop()}>${x.to.split('.').pop()}:${x.why[0].how}`), [
    'shop>checkout:address', 'shop>api:address', 'storefront>public:address',
    'checkout>postgres:credentials', 'checkout>event_streams:credentials',
    'storefront_api>catalog:setting', 'storefront_api>postgres:credentials', 'storefront_api>checkout:setting',
    'webhooks>event_streams:credentials', 'api>storefront_api:address',
    'nightly_export>postgres:credentials', 'nightly_export>cluster_backup:setting', 'search_reindex>watsonx_data:setting', 'search_reindex>catalog:setting'
  ]);
  assert.ok(c.nodes.length < g().nodes.length);
  assert.match(connectionsText(c), /doesn’t show real traffic/);
  assert.ok(c.unconnected.some((n) => n.name === 'watsonx_governance'));
  assert.equal(connectionsGraph(g(), { everything: true }).connections.length, 43);
});

/** The service's answer for a project with these states, one configuration each. */
const served = (states) => createArchitectureService({
  config: {},
  projectsService: {
    listProjects: async () => [{ id: 'p1', name: 'demo', outputs: [] }],
    getProjectResources: async () => ({ configs: [] }),
    readArchitectureStates: async () => ({ source: 'terraform-state', configs: states.map((resources, i) => ({ id: `c${i}`, name: `cfg${i}`, serial: 1, resources: sanitizeState({ resources }) })) })
  },
  store: { getSkill: async () => null }
}).getArchitecture('p1');

test('several configurations over the node limit: connections only between resources that are drawn', async () => {
  const filler = Array.from({ length: MAX_NODES - 1 }, (_, i) => res('ibm_is_vpc', `v${i}`));
  const a = await served([filler, [DB, res('ibm_code_engine_app', 'web', env(crn('databases-for-postgresql', G(1))))]]);
  assert.equal(a.nodes.length, MAX_NODES);
  assert.deepEqual(a.connections, []);
});

/** The viewer, opened on `data` in a tiny DOM. Returns its root and press(data-ctl). */
async function openViewer(data) {
  const doc = installDom();
  globalThis.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  globalThis.DOMParser = class { parseFromString() { return { documentElement: doc.createElement('svg') }; } };
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
  globalThis.MutationObserver ||= class { observe() {} disconnect() {} };
  globalThis.ResizeObserver ||= class { observe() {} disconnect() {} };
  doc.importNode = (n) => n;
  let opened;
  initArchitectureUi({
    el, ui: { ...ui, announce() {} }, api: async () => data, isAdmin: () => false, showToast() {}, createExternalLink: () => el('a'),
    skeletonLines: () => el('div'), getProject: () => null, drawerEl: () => doc.body, diagramIcon: () => null,
    openDrawer: (_id, _title, _sub, _w, fill) => { opened = fill(doc.body); }
  });
  openArchitecture('p1');
  await opened;
  return { root: doc.body, press: (ctl) => doc.body.querySelector(`[data-ctl="${ctl}"]`).click() };
}

test('the viewer: only permissions shows a plain empty state that leads to Everything', async () => {
  const kms = res('ibm_resource_instance', 'kms', { crn: crn('kms', G(2)) });
  const data = await served([[DB, kms, res('ibm_iam_authorization_policy', 'p', { source_service_name: 'databases-for-postgresql', target_service_name: 'kms' })]]);
  const { root, press } = await openViewer(data);
  press('mode:connections');
  const empty = root.querySelector('.tc-empty-state');
  assert.match(empty.textContent, /No connections between apps and data.*Choose Everything/);
  assert.equal(root.querySelector('.tc-arch-canvas'), null);
  empty.querySelector('button').click();
  assert.equal(root.querySelector('.tc-empty-state'), null);
  assert.ok(root.querySelector('.tc-arch-canvas'));
  assert.equal(root.querySelector('[data-ctl="perm:all"]').getAttribute('aria-pressed'), 'true');
});

test('the viewer: a saved picture with connections to resources it doesn’t hold', async () => {
  const data = await served([[DB, res('ibm_code_engine_app', 'web', env(crn('databases-for-postgresql', G(1))))]]);
  const gone = { from: 'ibm_code_engine_app.web', to: 'gone', why: [{ kind: 'uses', how: 'setting', from: { name: 'web' }, to: { name: 'gone' } }] };
  const c = connectionsGraph({ ...data, connections: [...data.connections, gone] });
  assert.deepEqual(c.connections.map((x) => x.to), ['ibm_database.db']);
  assert.doesNotMatch(connectionsText(c), /undefined/);
  const { root } = await openViewer({ ...data, connections: [gone] });
  assert.equal(root.querySelector('[data-ctl="mode:connections"]'), null, 'nothing to draw, no view');
});

/** Places where two connectors to different targets touch other than by crossing: overlapping, or one ending on the other. */
function misreadable(edges) {
  const bad = [];
  const on = ([x1, y1, x2, y2], [x, y]) => x >= x1 && x <= x2 && y >= y1 && y <= y2;
  for (let i = 0; i < edges.length; i += 1) {
    for (let j = i + 1; j < edges.length; j += 1) {
      const [a, b] = [edges[i], edges[j]];
      if (a.to === b.to) continue;
      const touch = (p, q) => p.points.some((pt) => edgeSegments(q).some((s) => on(s, pt)));
      if (touch(a, b) || touch(b, a)) bad.push(`${a.from}>${a.to} / ${b.from}>${b.to}`);
    }
  }
  return bad;
}

test('lines share a route only on the way to one resource, so a join can’t be misread', () => {
  for (const name of Object.keys(DEMO_STATES)) {
    for (const everything of [false, true]) {
      const g = connectionsGraph(buildGraph(sanitizeState(DEMO_STATES[name]('us-south'))), { everything });
      assert.deepEqual(misreadable(layoutGraph(g).edges), [], `${name}, ${everything ? 'everything' : 'apps and data'}`);
    }
  }
});

test('the check above would catch the shared lines the other views use', () => {
  const g = connectionsGraph(buildGraph(sanitizeState(DEMO_STATES['retail-platform-prod']('us-south'))));
  assert.ok(misreadable(layoutGraph({ ...g, apart: false }).edges).length);
});
