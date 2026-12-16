// The Connections view: each line needs a setting that names the other side, nothing ambiguous is drawn, and no value
// leaves the reader.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph, DEMO_STATES, sanitizeState } from '../src/architecture.js';
import { edgeSegments, layoutGraph } from '../public/architectureLayout.js';
import { connectionsGraph, connectionsText } from '../public/connections.js';

const G = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const crn = (svc, guid) => `crn:v1:bluemix:public:${svc}:us-south:a/demo:${guid}::`;
const res = (type, name, attributes = {}, dependencies = [], sensitive = []) => ({ mode: 'managed', type, name, instances: [{ attributes, dependencies, sensitive_attributes: sensitive }] });
const links = (resources, opts) => {
  const g = buildGraph(sanitizeState({ resources }));
  return connectionsGraph(g, opts).connections.map((c) => `${c.from}>${c.to}:${[...new Set(c.why.map((w) => w.how))]}`);
};
const env = (...values) => ({ project_id: 'p', name: 'web', run_env_variables: values.map((value) => ({ type: 'literal', name: 'X', value })) });
const DB = res('ibm_database', 'db', { crn: crn('databases-for-postgresql', G(1)), guid: G(1) });
const SECRET = (deps) => res('ibm_code_engine_secret', 's', { project_id: 'p', name: 'db-secret' }, deps);
const KEY = res('ibm_resource_key', 'k', { source_crn: crn('databases-for-postgresql', G(1)) });
const USES_SECRET = res('ibm_code_engine_app', 'web', { project_id: 'p', name: 'web', run_env_variables: [{ type: 'secret_full_reference', reference: 'db-secret' }] });

test('a dependency alone is never a connection', () => {
  assert.deepEqual(links([DB, res('ibm_code_engine_app', 'web', env('hello'), ['ibm_database.db'])]), []);
});

test('a setting that names the other side is one: CRN, GUID inside a host, bucket name, app URL', () => {
  assert.deepEqual(links([DB, res('ibm_code_engine_app', 'web', env(crn('databases-for-postgresql', G(1))))]), ['ibm_code_engine_app.web>ibm_database.db:setting']);
  assert.deepEqual(links([DB, res('ibm_code_engine_app', 'web', env(`https://user@${G(1)}-bluemix.db.example:443/x`))]), ['ibm_code_engine_app.web>ibm_database.db:setting']);
  const bucket = res('ibm_cos_bucket', 'b', { bucket_name: 'team-files' });
  assert.deepEqual(links([bucket, res('ibm_code_engine_app', 'web', env('team-files'))]), ['ibm_code_engine_app.web>ibm_cos_bucket.b:setting']);
  assert.deepEqual(links([bucket, res('ibm_code_engine_app', 'web', env('team-files-old', 'my-team-files'))]), [], 'part of a longer name is not a match');
  const api = res('ibm_code_engine_app', 'api', { project_id: 'p', name: 'api', endpoint: 'https://api.ce.example' });
  assert.deepEqual(links([api, res('ibm_code_engine_app', 'web', env('https://api.ce.example/v1'))]), ['ibm_code_engine_app.web>ibm_code_engine_app.api:setting']);
});

test('credentials: app → secret → key → service; an indirect key or an unused secret gives nothing', () => {
  assert.deepEqual(links([DB, KEY, SECRET(['ibm_resource_key.k']), USES_SECRET]), ['ibm_code_engine_app.web>ibm_database.db:credentials']);
  assert.deepEqual(links([DB, KEY, SECRET(['ibm_resource_key.k']), res('ibm_code_engine_app', 'web', env('x'))]), []);
  const other = res('ibm_code_engine_config_map', 'cm', {}, ['ibm_resource_key.k']);
  assert.deepEqual(links([DB, KEY, other, SECRET(['ibm_code_engine_config_map.cm', 'ibm_resource_key.k']), USES_SECRET]), [], 'the key came through something else');
});

test('two resources with the same identifier: no line rather than a guess', () => {
  const b = (n) => res('ibm_cos_bucket', n, { bucket_name: 'same-name' });
  assert.deepEqual(links([b('one'), b('two'), res('ibm_code_engine_app', 'web', env('same-name'))]), []);
});

test('a sensitive setting is not read, and no value ever leaves', () => {
  const secretValue = `postgres://admin:hunter2-marker@${G(1)}.db.example`; // pragma: allowlist secret
  const whole = [[{ type: 'get_attr', value: 'run_env_variables' }]];
  const item = [[{ type: 'get_attr', value: 'run_env_variables' }, { type: 'index', value: 0 }, { type: 'get_attr', value: 'value' }]];
  for (const s of [whole, item]) assert.deepEqual(links([DB, res('ibm_code_engine_app', 'web', env(secretValue), [], s)]), []);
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
  assert.ok(c.connections.length >= 12 && c.nodes.length < g().nodes.length);
  assert.match(connectionsText(c), /doesn’t show real traffic/);
  assert.ok(c.unconnected.some((n) => n.name === 'watsonx_governance'));
  assert.ok(connectionsGraph(g(), { everything: true }).connections.length > c.connections.length);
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
